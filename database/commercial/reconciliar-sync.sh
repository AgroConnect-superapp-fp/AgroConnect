#!/usr/bin/env bash
# Concilia los eventos de sincronización de PostgreSQL (fuente de verdad) con la
# colección eventos_sincronizacion de MongoDB.
#
#   1. Lee de sync_events los eventos que todavía no están en MongoDB.
#      Con --completo los lee todos (sirve después de restaurar los dos motores
#      desde respaldos tomados en momentos distintos).
#   2. Los escribe en MongoDB con upsert por uuid_local: repetir no duplica.
#   3. Marca mongo_synced_at en PostgreSQL para los que quedaron copiados.
#
# Uso:
#   PG_BASE=agroconnect MONGO_BASE=agroconnect_nosql database/commercial/reconciliar-sync.sh [--completo]
#
# Variables opcionales: PG_CONTENEDOR, PG_USUARIO, MONGO_CONTENEDOR y MONGO_URI
# (por ejemplo, con usuario y TLS en staging).
set -euo pipefail

MODO="${1:-pendientes}"
PG_CONTENEDOR="${PG_CONTENEDOR:-agroconnect-postgres}"
PG_USUARIO="${PG_USUARIO:-agroconnect}"
PG_BASE="${PG_BASE:?Defina PG_BASE}"
MONGO_CONTENEDOR="${MONGO_CONTENEDOR:-agroconnect-mongo}"
MONGO_URI="${MONGO_URI:-mongodb://localhost:27017}"
MONGO_BASE="${MONGO_BASE:?Defina MONGO_BASE}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

pg() {
  docker exec -i "$PG_CONTENEDOR" psql -X -q -At -v ON_ERROR_STOP=1 -U "$PG_USUARIO" -d "$PG_BASE"
}

filtro="WHERE mongo_synced_at IS NULL"
[ "$MODO" = "--completo" ] && filtro=""

pg > "$TMP/eventos.jsonl" <<SQL
SELECT json_build_object(
  'uuid_local',       uuid_local::text,
  'id_usuario',       COALESCE(id_usuario, 0),
  'entidad',          entity_type,
  'id_entidad',       entity_id,
  'operacion',        operation,
  'payload',          payload,
  'fecha_cliente',    COALESCE(client_timestamp, server_timestamp),
  'fecha_recepcion',  server_timestamp,
  'estado',           CASE status WHEN 'applied' THEN 'aplicado'
                                  WHEN 'conflict' THEN 'conflicto'
                                  WHEN 'error' THEN 'descartado'
                                  ELSE 'pendiente' END,
  'version_servidor', server_version,
  'motivo',           error_message)
FROM sync_events $filtro
ORDER BY server_timestamp, uuid_local;
SQL

cat > "$TMP/reconciliar.js" <<'JS'
const fs = require("fs");
const destino = db.getSiblingDB("__BASE__");
const lineas = fs.readFileSync("/tmp/agroconnect-eventos.jsonl", "utf8").split("\n").filter(Boolean);
const copiados = [];
for (const linea of lineas) {
  const e = JSON.parse(linea);
  const documento = {
    uuid_local: e.uuid_local,
    id_usuario: NumberLong(String(e.id_usuario)),
    entidad: e.entidad,
    id_entidad: NumberLong(String(e.id_entidad)),
    operacion: e.operacion,
    payload: e.payload,
    fecha_cliente: new Date(e.fecha_cliente),
    fecha_recepcion: new Date(e.fecha_recepcion),
    estado: e.estado,
  };
  if (e.estado === "conflicto") {
    documento.resolucion_conflicto = { version_servidor: e.version_servidor, motivo: e.motivo };
  }
  destino.eventos_sincronizacion.updateOne({ uuid_local: e.uuid_local }, { $set: documento }, { upsert: true });
  copiados.push(e.uuid_local);
}
fs.writeFileSync("/tmp/agroconnect-copiados.txt", copiados.join("\n") + (copiados.length ? "\n" : ""));
print(copiados.length);
JS
sed -i "s/__BASE__/$MONGO_BASE/" "$TMP/reconciliar.js"

docker cp "$TMP/eventos.jsonl" "$MONGO_CONTENEDOR:/tmp/agroconnect-eventos.jsonl" > /dev/null
docker cp "$TMP/reconciliar.js" "$MONGO_CONTENEDOR:/tmp/agroconnect-reconciliar.js" > /dev/null
copiados=$(docker exec "$MONGO_CONTENEDOR" mongosh "$MONGO_URI" --quiet --file /tmp/agroconnect-reconciliar.js | tail -1)
docker cp "$MONGO_CONTENEDOR:/tmp/agroconnect-copiados.txt" "$TMP/copiados.txt" > /dev/null
docker exec "$MONGO_CONTENEDOR" rm -f /tmp/agroconnect-eventos.jsonl /tmp/agroconnect-reconciliar.js /tmp/agroconnect-copiados.txt

{
  echo "CREATE TEMP TABLE copiados (uuid_local UUID);"
  echo "COPY copiados FROM STDIN;"
  cat "$TMP/copiados.txt"
  echo '\.'
  echo "UPDATE sync_events s SET mongo_synced_at = now() FROM copiados c"
  echo " WHERE s.uuid_local = c.uuid_local AND s.mongo_synced_at IS NULL;"
} | pg > /dev/null

en_pg=$(echo "SELECT count(*) FROM sync_events" | pg)
pendientes=$(echo "SELECT count(*) FROM sync_events WHERE mongo_synced_at IS NULL" | pg)
en_mongo=$(docker exec "$MONGO_CONTENEDOR" mongosh "$MONGO_URI" --quiet --eval \
  "db.getSiblingDB('$MONGO_BASE').eventos_sincronizacion.countDocuments()" | tail -1)
echo "conciliación ($MODO): copiados $copiados · eventos en PostgreSQL $en_pg · en MongoDB $en_mongo · pendientes $pendientes"
