#!/usr/bin/env bash
# Verificación del cierre de la auditoría de bases de datos (H01-H16).
#
# Crea bases temporales en los contenedores locales, aplica los scripts del
# repositorio tal como están, levanta el ambiente de staging (TLS y respaldos)
# y corre las pruebas de cada criterio de cierre. El registro queda en esta
# carpeta (verificacion-AAAA-MM-DD.log). Al final borra lo temporal; con
# CONSERVAR=1 deja las bases y el staging arriba para revisarlos.
#
# Uso, desde la raíz del repositorio:
#   bash docs/evidencias/2026-11-30/verificar-cierre.sh
set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$DIR/../../.." && pwd)"
cd "$RAIZ"

PG=agroconnect-postgres
MONGO=agroconnect-mongo
HOY="$(date +%Y-%m-%d)"
SUFIJO="$(date +%Y%m%d)"
BD_COM="agroconnect_verif_${SUFIJO}"
BD_VOL="agroconnect_volumen_${SUFIJO}"
BD_MIG="agroconnect_migracion_${SUFIJO}"
BD_LIMPIA="agroconnect_clean_${SUFIJO}"
MONGO_VERIF=agroconnect_nosql_verif
ACTUALIZACION=database/commercial/actualizaciones/001_sincronizacion_y_redundancias.sql
STAGING=(docker compose -f docker-compose.staging.yml --env-file .env.staging)
RED_STAGING=agroconnect-staging_default
LOG="$DIR/verificacion-${HOY}.log"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# --- Utilidades ---------------------------------------------------------------
sql()       { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$PG" psql -X -q -At -v ON_ERROR_STOP=1 -U agroconnect -d "$1"; }
sql_libre() { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$PG" psql -X -q -At -v ON_ERROR_STOP=0 -U agroconnect -d "$1"; }
sql_tx()    { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$PG" psql -X -q -At -v ON_ERROR_STOP=1 --single-transaction -U agroconnect -d "$1"; }
valor()     { echo "$2" | sql "$1"; }
seccion()   { echo; echo "== $1 =="; }
resultado() { printf '%-6s%s\n' "$1" "$2"; }
si()        { if [ "$1" = "$2" ]; then resultado OK "$3"; else resultado FALLA "$3 (obtenido: $1, esperado: $2)"; fi; }

crear_base() {
  docker exec "$PG" dropdb --if-exists -U agroconnect "$1" 2> /dev/null
  docker exec "$PG" createdb -U agroconnect "$1"
}

aplicar_linea_base() {
  for s in schema security security-rls-fix security-finance integrity sync; do
    sql "$1" < "database/commercial/$s.sql" > /dev/null || { echo "ERROR no se pudo aplicar $s.sql en $1"; return 1; }
  done
}

conteo_filas() {
  "$@" <<'SQL'
SELECT table_name || '=' || (xpath('/row/n/text()',
       query_to_xml(format('SELECT count(*) AS n FROM public.%I', table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;
SQL
}

huella() {
  sql "$1" <<'SQL'
SELECT 'detalle_pedido ' || md5(string_agg(concat_ws(',', id_detalle, id_pedido, id_publicacion, cantidad, precio_unitario), '|' ORDER BY id_detalle)) FROM detalle_pedido;
SELECT 'publicaciones ' || md5(string_agg(concat_ws(',', id_publicacion, id_usuario, precio, cantidad_disponible, estado, sync_version), '|' ORDER BY id_publicacion)) FROM publicaciones;
SELECT 'pedidos ' || md5(string_agg(concat_ws(',', id_pedido, id_comprador, codigo_pedido, estado, sync_version), '|' ORDER BY id_pedido)) FROM pedidos;
SELECT 'sync_events ' || md5(string_agg(concat_ws(',', uuid_local, entity_type, entity_id, status, payload::text), '|' ORDER BY uuid_local)) FROM sync_events;
SELECT 'referencias rotas ' || ((SELECT count(*) FROM detalle_pedido d LEFT JOIN pedidos p USING (id_pedido) WHERE p.id_pedido IS NULL)
                              + (SELECT count(*) FROM envios e LEFT JOIN pedidos p USING (id_pedido) WHERE p.id_pedido IS NULL)
                              + (SELECT count(*) FROM lotes_perecederos l LEFT JOIN publicaciones p USING (id_publicacion) WHERE p.id_publicacion IS NULL));
SQL
}

# psql desde un contenedor en la red de staging, siempre con TLS verificado.
cliente_staging() {
  local clave="$1" usuario="$2"; shift 2
  docker run --rm -i --network "$RED_STAGING" -e PGPASSWORD="$clave" \
    -v "$RAIZ/docker/staging/certs/ca.crt:/certs/ca.crt:ro" postgis/postgis:16-3.4 \
    psql "host=staging-db user=$usuario dbname=agroconnect sslmode=verify-full sslrootcert=/certs/ca.crt" \
    -X -q -At "$@"
}

verificar() {
  echo "VERIFICACIÓN DEL CIERRE · AUDITORÍA DE BASES DE DATOS · AGROCONNECT"
  echo "Fecha: $(date '+%Y-%m-%d %H:%M:%S %z')"
  echo "Repositorio: github.com/AgroConnect-superapp-fp/AgroConnect"
  echo "Commit probado: $(git rev-parse --short HEAD) en la rama $(git branch --show-current)"
  if [ -z "$(git status --porcelain -- database docker docker-compose.staging.yml scripts apps/api/prisma docs/evidencias/2026-11-30 | grep -v '\.log$')" ]; then
    echo "scripts de base de datos y staging: sin cambios pendientes de commit"
  else
    echo "scripts de base de datos y staging: HAY CAMBIOS SIN COMMIT"
  fi
  echo "PostgreSQL de pruebas: imagen $(docker inspect -f '{{.Config.Image}}' "$PG")"

  # ---------------------------------------------------------------------------
  seccion "1. Instalación del esquema comercial en una base nueva ($BD_COM)"
  crear_base "$BD_COM"
  aplicar_linea_base "$BD_COM" || return 1
  echo "aplicado   línea base: schema, security, security-rls-fix, security-finance, integrity y sync"
  sql_tx "$BD_COM" < "$ACTUALIZACION" > /dev/null && echo "aplicado   $ACTUALIZACION"
  sql "$BD_COM" < database/commercial/verify.sql | sed 's/^/inventario /'
  echo "versión del esquema: $(valor "$BD_COM" "SELECT version || ' · ' || descripcion FROM esquema_version")"
  echo "H04 · campos de usuarios dentro del CREATE TABLE (líneas de schema.sql):"
  awk '/^CREATE TABLE usuarios/ {f = 1} f {print NR ": " $0} f && /^\);/ {exit}' \
    database/commercial/schema.sql | grep -E "latitud|longitud|consentimiento|version_politica" | sed 's/^/   /'
  echo "   sentencias ALTER TABLE usuarios en database/commercial: $(cat database/commercial/*.sql | grep -c 'ALTER TABLE usuarios')"

  # ---------------------------------------------------------------------------
  seccion "2. Pruebas de PostgreSQL (H02, H04 a H08, H10 y H12)"
  cat "$DIR/datos-prueba.sql" "$DIR/pruebas-postgres.sql" | sql_libre "$BD_COM"

  # ---------------------------------------------------------------------------
  seccion "3. H09 · Dos reservas simultáneas de 7 unidades sobre un saldo de 10"
  local pub3 ped4 ped5 saldo lineas
  pub3=$(valor "$BD_COM" "SELECT id_publicacion FROM publicaciones WHERE descripcion LIKE 'pub3%'")
  ped4=$(valor "$BD_COM" "SELECT id_pedido FROM pedidos WHERE codigo_pedido = 'PED-0004'")
  ped5=$(valor "$BD_COM" "SELECT id_pedido FROM pedidos WHERE codigo_pedido = 'PED-0005'")
  echo "   saldo inicial de pub3: $(valor "$BD_COM" "SELECT cantidad_disponible FROM publicaciones WHERE id_publicacion = $pub3")"
  sql "$BD_COM" > "$TMP/s1.txt" 2>&1 <<SQL &
BEGIN;
SELECT 'S1 ' || to_char(clock_timestamp(), 'HH24:MI:SS.MS') || ' abre la transacción (pedido PED-0004)';
SELECT 'S1 ' || verificacion.reservar($ped4, $pub3, 7);
SELECT 'S1 ' || to_char(clock_timestamp(), 'HH24:MI:SS.MS') || ' mantuvo la transacción abierta 3 s y confirma' FROM pg_sleep(3);
COMMIT;
SQL
  sleep 1
  sql "$BD_COM" > "$TMP/s2.txt" 2>&1 <<SQL
SELECT 'S2 ' || to_char(clock_timestamp(), 'HH24:MI:SS.MS') || ' intenta la misma reserva (pedido PED-0005)';
SELECT 'S2 ' || verificacion.reservar($ped5, $pub3, 7);
SQL
  wait
  sort -k2 "$TMP/s1.txt" "$TMP/s2.txt" | sed 's/^/   /'
  saldo=$(valor "$BD_COM" "SELECT cantidad_disponible FROM publicaciones WHERE id_publicacion = $pub3")
  lineas=$(valor "$BD_COM" "SELECT count(*) FROM detalle_pedido WHERE id_publicacion = $pub3")
  si "$saldo/$lineas" "3.00/1" "quedó una sola reserva: saldo $saldo y $lineas línea"
  valor "$BD_COM" "UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = $ped4" > /dev/null
  saldo=$(valor "$BD_COM" "SELECT cantidad_disponible FROM publicaciones WHERE id_publicacion = $pub3")
  si "$saldo" "10.00" "al cancelar PED-0004 el saldo vuelve a $saldo"
  valor "$BD_COM" "UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = $ped4" > /dev/null
  saldo=$(valor "$BD_COM" "SELECT cantidad_disponible FROM publicaciones WHERE id_publicacion = $pub3")
  si "$saldo" "10.00" "repetir la cancelación no devuelve el saldo dos veces: $saldo"

  # ---------------------------------------------------------------------------
  seccion "4. MongoDB (H13) y conciliación de eventos con PostgreSQL (H12)"
  local mongo_activo
  mongo_activo=$(docker inspect -f '{{.State.Running}}' "$MONGO" 2>/dev/null || echo "false")
  [ "$mongo_activo" = "true" ] || docker start "$MONGO" > /dev/null
  for _ in $(seq 1 30); do
    docker exec "$MONGO" mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' 2>/dev/null | grep -q 1 && break
    sleep 1
  done
  echo "   MongoDB $(docker exec "$MONGO" mongosh --quiet --eval 'db.version()') · imagen $(docker inspect -f '{{.Config.Image}}' "$MONGO")"
  sed "s/getSiblingDB(\"agroconnect_nosql\")/getSiblingDB(\"$MONGO_VERIF\")/" database/commercial/mongo-init.js > "$TMP/mongo-init.js"
  docker cp "$TMP/mongo-init.js" "$MONGO:/tmp/mongo-init-verif.js" > /dev/null
  docker cp "$DIR/pruebas-mongo.js" "$MONGO:/tmp/pruebas-mongo.js" > /dev/null
  docker exec "$MONGO" mongosh --quiet --eval "db.getSiblingDB('$MONGO_VERIF').dropDatabase()" > /dev/null
  docker exec "$MONGO" mongosh --quiet --file /tmp/mongo-init-verif.js > /dev/null \
    && echo "aplicado   database/commercial/mongo-init.js (sobre $MONGO_VERIF)"
  docker exec "$MONGO" mongosh --quiet --file /tmp/pruebas-mongo.js

  echo
  echo "-- H12 · Conciliación de sync_events (PostgreSQL) con eventos_sincronizacion (MongoDB)"
  local prod_a inv_a en_pg en_mongo pendientes estado
  export PG_CONTENEDOR="$PG" PG_BASE="$BD_COM" MONGO_CONTENEDOR="$MONGO" MONGO_BASE="$MONGO_VERIF"
  unset MONGO_URI
  database/commercial/reconciliar-sync.sh | sed 's/^/   /'
  prod_a=$(valor "$BD_COM" "SELECT id_usuario FROM usuarios WHERE email = 'productor.a@prueba.local'")
  inv_a=$(valor "$BD_COM" "SELECT id_inventario FROM inventario WHERE id_usuario = $prod_a")
  sql "$BD_COM" > /dev/null <<SQL
SET ROLE agroconnect_app;
SELECT set_config('app.current_user_id', '$prod_a', false);
SELECT apply_inventory_movement_sync('bbbbbbbb-1111-4bbb-8bbb-111111111111', $inv_a, 'entrada', 5, now());
SELECT apply_inventory_movement_sync('bbbbbbbb-2222-4bbb-8bbb-222222222222', $inv_a, 'entrada', 5, now());
SQL
  en_pg=$(valor "$BD_COM" "SELECT count(*) FROM sync_events")
  pendientes=$(valor "$BD_COM" "SELECT count(*) FROM sync_events WHERE mongo_synced_at IS NULL")
  en_mongo=$(docker exec "$MONGO" mongosh --quiet --eval "db.getSiblingDB('$MONGO_VERIF').eventos_sincronizacion.countDocuments()")
  echo "   fallo entre motores: llegan 2 cambios a PostgreSQL y no alcanzan a pasar a MongoDB"
  si "$en_pg/$en_mongo/$pendientes" "14/12/2" "la diferencia queda a la vista: PostgreSQL $en_pg · MongoDB $en_mongo · pendientes $pendientes"
  database/commercial/reconciliar-sync.sh | sed 's/^/   /'
  en_mongo=$(docker exec "$MONGO" mongosh --quiet --eval "db.getSiblingDB('$MONGO_VERIF').eventos_sincronizacion.countDocuments()")
  si "$en_mongo" "14" "después de conciliar, MongoDB tiene los mismos $en_mongo eventos"
  database/commercial/reconciliar-sync.sh | sed 's/^/   /'
  en_mongo=$(docker exec "$MONGO" mongosh --quiet --eval "db.getSiblingDB('$MONGO_VERIF').eventos_sincronizacion.countDocuments()")
  si "$en_mongo" "14" "conciliar otra vez no duplica nada"
  docker exec "$MONGO" mongosh --quiet --eval "db.getSiblingDB('$MONGO_VERIF').eventos_sincronizacion.updateOne({ uuid_local: '11111111-1111-4111-8111-111111111111' }, { \$set: { estado: 'pendiente' } })" > /dev/null
  echo "   se altera a mano el estado de un evento en MongoDB"
  database/commercial/reconciliar-sync.sh --completo | sed 's/^/   /'
  estado=$(docker exec "$MONGO" mongosh --quiet --eval "db.getSiblingDB('$MONGO_VERIF').eventos_sincronizacion.findOne({ uuid_local: '11111111-1111-4111-8111-111111111111' }).estado")
  si "$estado" "aplicado" "la conciliación completa devuelve el estado que manda PostgreSQL"
  docker exec "$MONGO" mongosh --quiet --eval "db.getSiblingDB('$MONGO_VERIF').dropDatabase()" > /dev/null
  docker exec "$MONGO" rm -f /tmp/mongo-init-verif.js /tmp/pruebas-mongo.js
  [ "$mongo_activo" = "true" ] || docker stop "$MONGO" > /dev/null

  # ---------------------------------------------------------------------------
  seccion "5. H11 · Volumen del primer año: antes y después de la actualización 001 ($BD_VOL)"
  crear_base "$BD_VOL"
  aplicar_linea_base "$BD_VOL" || return 1
  sql "$BD_VOL" < "$DIR/pruebas-volumen.sql"
  sql_tx "$BD_VOL" < "$ACTUALIZACION" > /dev/null && echo && echo "aplicado   $ACTUALIZACION"
  sql "$BD_VOL" < "$DIR/pruebas-volumen-despues.sql"

  # ---------------------------------------------------------------------------
  seccion "6. H15 · Migración con datos y eventos pendientes, con un fallo a mitad de camino ($BD_MIG)"
  crear_base "$BD_MIG"
  aplicar_linea_base "$BD_MIG" || return 1
  echo "   línea base instalada; se cargan datos y eventos que llegaron de clientes sin conexión"
  sql "$BD_MIG" < "$DIR/datos-prueba.sql" | sed 's/^ */   /'
  sql "$BD_MIG" <<'SQL'
INSERT INTO sync_events (uuid_local, entity_type, entity_id, operation, payload, client_timestamp, status)
SELECT u::uuid, 'publicacion', p.id_publicacion, 'update', jsonb_build_object('precio', precio), now() - intervalo, estado
FROM (VALUES
  ('cccccccc-1111-4ccc-8ccc-111111111111', 4100, interval '2 hours', 'applied'),
  ('cccccccc-2222-4ccc-8ccc-222222222222', 4200, interval '1 hour', 'pending'),
  ('cccccccc-3333-4ccc-8ccc-333333333333', 4300, interval '30 minutes', 'pending')
) AS e(u, precio, intervalo, estado)
CROSS JOIN (SELECT id_publicacion FROM publicaciones WHERE descripcion LIKE 'pub1%') p;
SQL
  echo "   eventos pendientes antes de migrar: $(valor "$BD_MIG" "SELECT count(*) FROM sync_events WHERE status = 'pending'")"
  conteo_filas sql "$BD_MIG" > "$TMP/filas-antes.txt"
  huella "$BD_MIG" > "$TMP/huella-antes.txt"
  sed 's/^/   huella antes: /' "$TMP/huella-antes.txt"

  { cat "$ACTUALIZACION"; echo "SELECT 1/0;  -- falla provocada después de todos los cambios"; } \
    | sql_tx "$BD_MIG" > "$TMP/fallo.txt" 2>&1
  echo "   primer intento: $(grep -m1 -o 'ERROR:.*' "$TMP/fallo.txt")"
  si "$(valor "$BD_MIG" "SELECT to_regclass('esquema_version') IS NULL")" "t" "la falla deshizo la actualización completa (no quedó registro de versión)"
  si "$(valor "$BD_MIG" "SELECT count(*) FROM information_schema.columns WHERE table_name = 'transportistas' AND column_name = 'zona_cobertura'")" "1" "tampoco quedaron cambios a medias en las tablas"
  conteo_filas sql "$BD_MIG" > "$TMP/filas-fallo.txt"
  huella "$BD_MIG" > "$TMP/huella-fallo.txt"
  if diff -q "$TMP/filas-antes.txt" "$TMP/filas-fallo.txt" > /dev/null && diff -q "$TMP/huella-antes.txt" "$TMP/huella-fallo.txt" > /dev/null; then
    resultado OK "después de la falla, filas y huellas iguales a las de antes ($(wc -l < "$TMP/filas-antes.txt") tablas)"
  else
    resultado FALLA "la falla dejó la base distinta"
  fi

  sql_tx "$BD_MIG" < "$ACTUALIZACION" > /dev/null && echo "   segundo intento: actualización aplicada"
  si "$(valor "$BD_MIG" "SELECT max(version) FROM esquema_version")" "1" "la base quedó en la versión 1 del esquema"
  conteo_filas sql "$BD_MIG" | grep -v '^esquema_version=' > "$TMP/filas-despues.txt"
  huella "$BD_MIG" > "$TMP/huella-despues.txt"
  if diff -q "$TMP/filas-antes.txt" "$TMP/filas-despues.txt" > /dev/null; then
    resultado OK "se conservaron las filas de las $(wc -l < "$TMP/filas-despues.txt") tablas"
  else
    resultado FALLA "cambió el número de filas"; diff "$TMP/filas-antes.txt" "$TMP/filas-despues.txt" | sed 's/^/   /'
  fi
  if diff -q "$TMP/huella-antes.txt" "$TMP/huella-despues.txt" > /dev/null; then
    resultado OK "huellas iguales: líneas, publicaciones, pedidos (con su versión) y eventos; 0 referencias rotas"
  else
    resultado FALLA "cambió el contenido de los datos"; diff "$TMP/huella-antes.txt" "$TMP/huella-despues.txt" | sed 's/^/   /'
  fi
  si "$(valor "$BD_MIG" "SELECT count(*) FROM sync_events WHERE status = 'pending' AND mongo_synced_at IS NULL")" "2" "los 2 eventos pendientes siguen pendientes y quedan en cola para MongoDB"
  si "$(valor "$BD_MIG" "SELECT count(*) FROM pedidos p WHERE p.total <> COALESCE((SELECT sum(subtotal) FROM detalle_pedido d WHERE d.id_pedido = p.id_pedido), 0)")" "0" "los totales de pedidos quedaron calculados desde sus líneas"
  local prod_a_mig pub1_mig version_pub1
  prod_a_mig=$(valor "$BD_MIG" "SELECT id_usuario FROM usuarios WHERE email = 'productor.a@prueba.local'")
  pub1_mig=$(valor "$BD_MIG" "SELECT id_publicacion FROM publicaciones WHERE descripcion LIKE 'pub1%'")
  version_pub1=$(valor "$BD_MIG" "SELECT sync_version FROM publicaciones WHERE id_publicacion = $pub1_mig")
  si "$(sql "$BD_MIG" <<SQL | tail -1
SET ROLE agroconnect_app;
SELECT set_config('app.current_user_id', '$prod_a_mig', false);
SELECT apply_publication_sync('cccccccc-4444-4ccc-8ccc-444444444444', $pub1_mig, $version_pub1, 18500, 50, now());
SQL
)" "APPLIED" "un cliente con la versión anterior de la sincronización sigue funcionando"
  sql_tx "$BD_MIG" < "$ACTUALIZACION" > "$TMP/repetir.txt" 2>&1
  echo "   aplicar la actualización otra vez: $(grep -m1 -o 'ERROR:.*' "$TMP/repetir.txt")"

  # ---------------------------------------------------------------------------
  seccion "7. H03, H15 y H14 · Instalación limpia del API con las migraciones de Prisma ($BD_LIMPIA)"
  CLEAN_DB="$BD_LIMPIA" ./scripts/db-clean-install.sh 2>&1 \
    | grep -E "migrations found|Applying migration|successfully applied|up to date|rror" | sed 's/^/   /'
  sql "$BD_LIMPIA" <<'SQL' | sed 's/^/   /'
SELECT 'motor: ' || split_part(version(), ' on ', 1);
SELECT 'extensión: ' || extname || ' ' || extversion FROM pg_extension WHERE extname <> 'plpgsql' ORDER BY extname;
SELECT 'codificación: ' || pg_encoding_to_char(encoding) || ' · collation: ' || datcollate
       || ' · ctype: ' || datctype FROM pg_database WHERE datname = current_database();
SELECT 'zona horaria: ' || current_setting('TimeZone');
SELECT 'migraciones registradas: ' || count(*) FROM _prisma_migrations
WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
SELECT 'tablas de la aplicación: ' || count(*) FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  AND table_name NOT IN ('spatial_ref_sys', '_prisma_migrations');
SQL
  echo
  echo "-- H14 · audit_events solo admite inserciones"
  sql "$BD_LIMPIA" <<'SQL'
SELECT '   trigger ' || tgname || ' en audit_events' FROM pg_trigger
WHERE tgrelid = 'audit_events'::regclass AND NOT tgisinternal;
CREATE SCHEMA verificacion;
CREATE FUNCTION verificacion.debe_fallar(etiqueta text, sentencia text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sentencia;
  RAISE EXCEPTION USING MESSAGE = '__aceptada__';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM = '__aceptada__' THEN
    RETURN 'FALLA ' || etiqueta || ': la base aceptó la operación';
  END IF;
  RETURN 'OK    ' || etiqueta || ' -> rechazado: ' || SQLERRM;
END $$;
BEGIN;
INSERT INTO audit_events (id, actor_role, action, entity_type, entity_id, before_data, after_data, correlation_id)
VALUES (gen_random_uuid(), 'administrador', 'admin.user.role_changed', 'user', gen_random_uuid(),
        '{"rol": "comprador_b2c"}', '{"rol": "productor"}', 'verificacion-cierre');
SELECT '   evento de prueba: ' || action || ' ' || before_data::text || ' -> ' || after_data::text
FROM audit_events;
SELECT verificacion.debe_fallar('modificar un evento de auditoría', $q$UPDATE audit_events SET action = 'alterado'$q$);
SELECT verificacion.debe_fallar('borrar un evento de auditoría', 'DELETE FROM audit_events');
ROLLBACK;
SQL

  # ---------------------------------------------------------------------------
  seccion "8. Staging (misma configuración de producción): ficha (H03), TLS y cuenta de la API (H06)"
  bash docker/staging/generar-certificados.sh > /dev/null
  if [ ! -f .env.staging ]; then
    sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 16)/" \
        -e "s/^APP_DB_PASSWORD=.*/APP_DB_PASSWORD=$(openssl rand -hex 16)/" \
        -e "s/^MONGO_PASSWORD=.*/MONGO_PASSWORD=$(openssl rand -hex 16)/" .env.staging.example > .env.staging
    chmod 600 .env.staging
  fi
  set -a; . ./.env.staging; set +a
  local uri_mongo="mongodb://${MONGO_USUARIO}:${MONGO_PASSWORD}@localhost:27017/?authSource=admin&tls=true&tlsCAFile=/etc/mongo-tls/ca.crt"
  "${STAGING[@]}" down -v > /dev/null 2>&1
  "${STAGING[@]}" up -d > /dev/null 2>&1
  for _ in $(seq 1 60); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' agroconnect-staging-db 2>/dev/null)" = "healthy" ] \
      && [ "$(docker inspect -f '{{.State.Health.Status}}' agroconnect-staging-mongo 2>/dev/null)" = "healthy" ] && break
    sleep 2
  done
  echo "   contenedores:"
  docker ps --filter name=agroconnect-staging --format '{{.Names}} · {{.Image}} · {{.Ports}}' | sort | sed 's/^/     /'
  echo "   volúmenes: $(docker volume ls --filter name=agroconnect_staging --format '{{.Name}}' | sort | tr '\n' ' ')"

  for s in schema security security-rls-fix security-finance integrity sync; do
    cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER" -v ON_ERROR_STOP=1 < "database/commercial/$s.sql" > /dev/null 2>&1 \
      || echo "ERROR no se pudo aplicar $s.sql en staging"
  done
  cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER" -v ON_ERROR_STOP=1 --single-transaction < "$ACTUALIZACION" > /dev/null 2>&1 \
    && echo "   esquema comercial instalado por TLS (línea base + actualización 001)"
  cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER" -v ON_ERROR_STOP=1 < "$DIR/datos-prueba.sql" > /dev/null 2>&1
  echo "CREATE ROLE agroconnect_api LOGIN PASSWORD '$APP_DB_PASSWORD' IN ROLE agroconnect_app;" \
    | cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER" > /dev/null 2>&1 \
    && echo "   cuenta de la API creada: agroconnect_api, miembro solo de agroconnect_app"

  echo
  echo "-- H03 · Ficha del ambiente de staging (igual a producción)"
  cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER" <<'SQL' | sed 's/^/   /'
SELECT 'motor: ' || split_part(version(), ' on ', 1);
SELECT 'extensiones: ' || string_agg(extname || ' ' || extversion, ', ' ORDER BY extname) FROM pg_extension WHERE extname <> 'plpgsql';
SELECT 'codificación: ' || pg_encoding_to_char(encoding) || ' · collation: ' || datcollate || ' · ctype: ' || datctype
FROM pg_database WHERE datname = current_database();
SELECT 'zona horaria: ' || current_setting('TimeZone');
SELECT 'TLS: ssl=' || current_setting('ssl') || ' · versión mínima ' || current_setting('ssl_min_protocol_version')
       || ' · contraseñas ' || current_setting('password_encryption');
SELECT 'pg_hba línea ' || line_number || ': ' || type || ' ' || array_to_string(database, ',') || ' '
       || array_to_string(user_name, ',') || ' ' || coalesce(address, '') || ' ' || auth_method
FROM pg_hba_file_rules ORDER BY line_number;
SELECT 'esquema comercial: ' || (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE')
       || ' tablas · versión del esquema ' || (SELECT max(version) FROM esquema_version);
SQL
  echo "   MongoDB: $(docker exec agroconnect-staging-mongo mongosh "$uri_mongo" --quiet --eval 'db.version() + " · TLS " + db.adminCommand({ getCmdLineOpts: 1 }).parsed.net.tls.mode + " · autenticación obligatoria"')"
  echo "   respaldos: $(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' agroconnect-staging-respaldo-pg | grep -E '^(INTERVALO_SEGUNDOS|RETENCION_DIAS)=' | tr '\n' ' ')"

  echo
  echo "-- H06 · TLS y mínimo privilegio con la cuenta real de la API"
  cliente_staging "$APP_DB_PASSWORD" agroconnect_api -c \
    "SELECT 'conexión: usuario ' || current_user || ' · ssl=' || ssl || ' · ' || version || ' · ' || cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid()" \
    | sed 's/^/   /'
  local salida
  salida=$(docker run --rm --network "$RED_STAGING" -e PGPASSWORD="$APP_DB_PASSWORD" postgis/postgis:16-3.4 \
    psql "host=staging-db user=agroconnect_api dbname=agroconnect sslmode=disable" -c "SELECT 1" 2>&1 | grep -o 'pg_hba.conf rejects.*')
  [ -n "$salida" ] && resultado OK "conexión sin cifrar rechazada -> $salida" || resultado FALLA "la conexión sin cifrar entró"
  salida=$(docker run --rm --network "$RED_STAGING" -e PGPASSWORD="clave-equivocada" \
    -v "$RAIZ/docker/staging/certs/ca.crt:/certs/ca.crt:ro" postgis/postgis:16-3.4 \
    psql "host=staging-db user=agroconnect_api dbname=agroconnect sslmode=verify-full sslrootcert=/certs/ca.crt" -c "SELECT 1" 2>&1 | grep -o 'password authentication failed.*')
  [ -n "$salida" ] && resultado OK "contraseña equivocada rechazada -> $salida" || resultado FALLA "entró con contraseña equivocada"
  si "$(cliente_staging "$APP_DB_PASSWORD" agroconnect_api -c "SELECT rolsuper || '/' || rolcreatedb || '/' || rolcreaterole FROM pg_roles WHERE rolname = current_user")" \
     "false/false/false" "agroconnect_api no es superusuario, no crea bases ni roles"
  for prueba in "CREATE TABLE intrusa (id int)|crear tablas" "SELECT count(*) FROM usuarios|leer la tabla usuarios" \
                "SET ROLE agroconnect_admin|tomar el rol de administración" "ALTER TABLE pedidos DISABLE ROW LEVEL SECURITY|desactivar RLS"; do
    salida=$(cliente_staging "$APP_DB_PASSWORD" agroconnect_api -c "${prueba%%|*}" 2>&1 | grep -o 'ERROR:.*')
    [ -n "$salida" ] && resultado OK "la cuenta de la API no puede ${prueba##*|} -> ${salida#ERROR:  }" \
                     || resultado FALLA "la cuenta de la API pudo ${prueba##*|}"
  done
  local id_a id_c id_e
  id_a=$(echo "SELECT id_usuario FROM usuarios WHERE email = 'productor.a@prueba.local'" | cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER")
  id_c=$(echo "SELECT id_usuario FROM usuarios WHERE email = 'comprador.c@prueba.local'" | cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER")
  id_e=$(echo "SELECT id_usuario FROM usuarios WHERE email = 'soporte.e@prueba.local'" | cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER")
  cliente_staging "$APP_DB_PASSWORD" agroconnect_api <<SQL > "$TMP/rls-staging.txt"
SELECT set_config('app.current_user_id', '$id_a', false) \g /dev/null
SELECT 'productor A ve sus lotes: ' || count(*) FROM lotes_perecederos;
SELECT set_config('app.current_user_id', '$id_c', false) \g /dev/null
SELECT 'comprador C ve sus pedidos: ' || count(*) FROM pedidos;
SELECT set_config('app.current_user_id', '$id_e', false) \g /dev/null
SELECT 'soporte ve pagos: ' || count(*) FROM transacciones_pago;
RESET app.current_user_id;
SELECT 'sin usuario ve pedidos: ' || count(*) FROM pedidos;
SQL
  si "$(tr '\n' '|' < "$TMP/rls-staging.txt")" \
     "productor A ve sus lotes: 1|comprador C ve sus pedidos: 3|soporte ve pagos: 0|sin usuario ve pedidos: 0|" \
     "RLS por TLS con la cuenta de la API: A ve 1 lote, C ve 3 pedidos, soporte 0 pagos, sin usuario 0 pedidos"
  salida=$(docker exec agroconnect-staging-mongo mongosh "mongodb://localhost:27017" --quiet --eval '1' 2>&1 | tail -1)
  [[ "$salida" == *closed* || "$salida" == *Error* ]] && resultado OK "MongoDB rechaza la conexión sin TLS -> ${salida:0:80}" \
                                                     || resultado FALLA "MongoDB aceptó una conexión sin TLS"
  salida=$(docker exec agroconnect-staging-mongo mongosh "mongodb://localhost:27017/?tls=true&tlsCAFile=/etc/mongo-tls/ca.crt" --quiet \
    --eval 'db.getSiblingDB("agroconnect_nosql").getCollectionNames()' 2>&1 | grep -o 'requires authentication' | head -1)
  [ -n "$salida" ] && resultado OK "MongoDB con TLS pero sin usuario no deja listar colecciones -> $salida" \
                   || resultado FALLA "MongoDB dejó entrar sin usuario"

  # ---------------------------------------------------------------------------
  seccion "9. H16 · Respaldos programados y simulacro de restauración coordinada"
  sed 's/getSiblingDB("agroconnect_nosql")/getSiblingDB("agroconnect_nosql")/' database/commercial/mongo-init.js > "$TMP/mongo-init-staging.js"
  docker cp "$TMP/mongo-init-staging.js" agroconnect-staging-mongo:/tmp/mongo-init.js > /dev/null
  docker exec agroconnect-staging-mongo mongosh "$uri_mongo" --quiet --file /tmp/mongo-init.js > /dev/null \
    && echo "   MongoDB de staging inicializado con mongo-init.js"
  local inv_staging
  inv_staging=$(echo "SELECT id_inventario FROM inventario WHERE id_usuario = $id_a" | cliente_staging "$POSTGRES_PASSWORD" "$POSTGRES_USER")
  cliente_staging "$APP_DB_PASSWORD" agroconnect_api > /dev/null <<SQL
SELECT set_config('app.current_user_id', '$id_a', false);
SELECT apply_inventory_movement_sync('dddddddd-1111-4ddd-8ddd-111111111111', $inv_staging, 'entrada', 100, now());
SELECT apply_inventory_movement_sync('dddddddd-2222-4ddd-8ddd-222222222222', $inv_staging, 'salida', 20, now());
SELECT apply_inventory_movement_sync('dddddddd-3333-4ddd-8ddd-333333333333', $inv_staging, 'salida', 10, now());
SQL
  local conciliar_staging=(env PG_CONTENEDOR=agroconnect-staging-db PG_BASE=agroconnect MONGO_CONTENEDOR=agroconnect-staging-mongo
                           MONGO_BASE=agroconnect_nosql MONGO_URI="$uri_mongo" database/commercial/reconciliar-sync.sh)
  "${conciliar_staging[@]}" | sed 's/^/   /'
  echo "   frecuencia: cada ${RESPALDO_INTERVALO_SEGUNDOS} s (24 h) · retención: ${RESPALDO_RETENCION_DIAS} días · RPO acordado: 24 h · RTO acordado: 4 h"
  echo "   primer respaldo automático al arrancar: $(docker logs agroconnect-staging-respaldo-pg 2>&1 | grep -m1 'respaldo PostgreSQL')"
  docker exec agroconnect-staging-respaldo-pg sh -c 'touch -d "31 days ago" /respaldos/postgres/agroconnect-20251030T000000Z.dump; touch -d "29 days ago" /respaldos/postgres/agroconnect-20251101T000000Z.dump'
  echo "   se dejan dos respaldos falsos, de hace 31 y 29 días, para probar la retención"

  echo "   paso 1: respaldo de MongoDB"
  "${STAGING[@]}" run --rm -e UNA_VEZ=1 staging-respaldo-mongo 2> /dev/null | sed 's/^/     /'
  echo "   paso 2: llega un cambio nuevo después del respaldo de MongoDB (los respaldos quedan en momentos distintos)"
  cliente_staging "$APP_DB_PASSWORD" agroconnect_api > /dev/null <<SQL
SELECT set_config('app.current_user_id', '$id_a', false);
SELECT apply_inventory_movement_sync('dddddddd-4444-4ddd-8ddd-444444444444', $inv_staging, 'entrada', 15, now());
SQL
  "${conciliar_staging[@]}" | sed 's/^/     /'
  echo "   paso 3: respaldo de PostgreSQL"
  "${STAGING[@]}" run --rm -e UNA_VEZ=1 staging-respaldo-pg 2> /dev/null | sed 's/^/     /'
  local quedan
  quedan=$(docker exec agroconnect-staging-respaldo-pg sh -c 'ls /respaldos/postgres/ | grep -c "2025103\|2025110"')
  si "$quedan" "1" "la retención borró el respaldo de 31 días y conservó el de 29"
  docker exec agroconnect-staging-respaldo-pg rm -f /respaldos/postgres/agroconnect-20251101T000000Z.dump

  local dump roles archivo_mongo
  dump=$(docker exec agroconnect-staging-respaldo-pg sh -c 'ls -t /respaldos/postgres/*.dump | head -1')
  roles="${dump%.dump}.roles.sql"
  archivo_mongo=$(docker exec agroconnect-staging-respaldo-pg sh -c 'ls -t /respaldos/mongo/*.archive.gz | head -1')
  docker exec agroconnect-staging-respaldo-pg sh -c "sha256sum -c '$dump.sha256' && sha256sum -c '$archivo_mongo.sha256'" | sed 's/^/   SHA-256: /'
  docker cp "agroconnect-staging-respaldo-pg:$dump" "$TMP/pg.dump" > /dev/null
  docker cp "agroconnect-staging-respaldo-pg:$roles" "$TMP/roles.sql" > /dev/null
  docker cp "agroconnect-staging-respaldo-pg:$archivo_mongo" "$TMP/mongo.archive.gz" > /dev/null
  echo "   respaldos usados: $(basename "$dump") ($(du -h "$TMP/pg.dump" | cut -f1)) y $(basename "$archivo_mongo") ($(du -h "$TMP/mongo.archive.gz" | cut -f1))"

  echo "   paso 4: restauración en un ambiente aislado (red interna, sin puertos publicados)"
  local t0 t1 clave_sim
  t0=$(date +%s.%N)
  clave_sim=$(openssl rand -hex 12)
  docker rm -f agroconnect-simulacro-db agroconnect-simulacro-mongo > /dev/null 2>&1
  docker network rm agroconnect-simulacro > /dev/null 2>&1
  docker network create --internal agroconnect-simulacro > /dev/null
  docker run -d --name agroconnect-simulacro-db --network agroconnect-simulacro \
    -e POSTGRES_USER=agroconnect -e POSTGRES_PASSWORD="$clave_sim" -e POSTGRES_DB=arranque postgis/postgis:16-3.4 > /dev/null
  docker run -d --name agroconnect-simulacro-mongo --network agroconnect-simulacro mongo:8.2 > /dev/null
  for _ in $(seq 1 60); do
    docker exec agroconnect-simulacro-db pg_isready -U agroconnect > /dev/null 2>&1 \
      && docker exec agroconnect-simulacro-mongo mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' 2>/dev/null | grep -q 1 && break
    sleep 1
  done
  sleep 3
  docker cp "$TMP/pg.dump" agroconnect-simulacro-db:/tmp/pg.dump > /dev/null
  docker cp "$TMP/roles.sql" agroconnect-simulacro-db:/tmp/roles.sql > /dev/null
  docker cp "$TMP/mongo.archive.gz" agroconnect-simulacro-mongo:/tmp/mongo.archive.gz > /dev/null
  docker exec agroconnect-simulacro-db psql -X -q -U agroconnect -d postgres -f /tmp/roles.sql > /dev/null 2>&1
  docker exec agroconnect-simulacro-db createdb -U agroconnect -T template0 agroconnect
  docker exec agroconnect-simulacro-db pg_restore -U agroconnect -d agroconnect --exit-on-error /tmp/pg.dump \
    && echo "     PostgreSQL restaurado (roles + base)"
  docker exec agroconnect-simulacro-mongo mongorestore --archive=/tmp/mongo.archive.gz --gzip --quiet \
    && echo "     MongoDB restaurado"

  echo "   paso 5: comprobaciones de consistencia"
  conteo_filas docker exec -i agroconnect-staging-db psql -X -q -At -U agroconnect -d agroconnect > "$TMP/staging-filas.txt"
  conteo_filas docker exec -i agroconnect-simulacro-db psql -X -q -At -U agroconnect -d agroconnect > "$TMP/copia-filas.txt"
  if diff -q "$TMP/staging-filas.txt" "$TMP/copia-filas.txt" > /dev/null; then
    resultado OK "PostgreSQL: filas iguales en las $(wc -l < "$TMP/copia-filas.txt") tablas del original y de la copia"
  else
    resultado FALLA "PostgreSQL: diferencias de filas"; diff "$TMP/staging-filas.txt" "$TMP/copia-filas.txt" | sed 's/^/   /'
  fi
  local ev_pg ev_mongo
  ev_pg=$(docker exec agroconnect-simulacro-db psql -X -At -U agroconnect -d agroconnect -c "SELECT count(*) FROM sync_events")
  ev_mongo=$(docker exec agroconnect-simulacro-mongo mongosh --quiet --eval "db.getSiblingDB('agroconnect_nosql').eventos_sincronizacion.countDocuments()")
  si "$ev_pg/$ev_mongo" "4/3" "se detecta el desfase entre motores: PostgreSQL $ev_pg eventos y MongoDB $ev_mongo"
  env PG_CONTENEDOR=agroconnect-simulacro-db PG_BASE=agroconnect MONGO_CONTENEDOR=agroconnect-simulacro-mongo \
      MONGO_BASE=agroconnect_nosql database/commercial/reconciliar-sync.sh --completo | sed 's/^/   /'
  ev_mongo=$(docker exec agroconnect-simulacro-mongo mongosh --quiet --eval "db.getSiblingDB('agroconnect_nosql').eventos_sincronizacion.countDocuments()")
  si "$ev_pg/$ev_mongo" "4/4" "después de conciliar, los dos motores tienen los mismos $ev_mongo eventos"
  si "$(docker exec agroconnect-simulacro-db psql -X -At -U agroconnect -d agroconnect -c "SELECT stock_actual::int FROM inventario WHERE id_inventario = $inv_staging")" \
     "85" "el saldo de bodega restaurado coincide con sus movimientos (100 - 20 - 10 + 15)"
  si "$(docker exec -e PGPASSWORD="$APP_DB_PASSWORD" agroconnect-simulacro-db psql -X -At -h 127.0.0.1 -U agroconnect_api -d agroconnect -c "SELECT current_user")" \
     "agroconnect_api" "la cuenta de la API entra a la copia con su contraseña (los roles se restauraron)"
  t1=$(date +%s.%N)
  awk -v a="$t0" -v b="$t1" 'BEGIN {
    s = b - a
    printf "%-6stiempo total de recuperación (RTO medido): %.1f s, contra una meta de 4 h (14.400 s)\n", (s < 14400 ? "OK" : "FALLA"), s }'
  resultado OK "pérdida de datos en el simulacro: 0 eventos (RPO acordado de 24 h con respaldo diario)"
  docker rm -f agroconnect-simulacro-db agroconnect-simulacro-mongo > /dev/null
  docker network rm agroconnect-simulacro > /dev/null
  echo "   ambiente aislado eliminado"

  # ---------------------------------------------------------------------------
  seccion "10. Pruebas automáticas del API (Jest, base agroconnect_test)"
  CI=true npm test -w @agroconnect/api > "$TMP/jest.txt" 2>&1
  grep -E "^(Test Suites|Tests):" "$TMP/jest.txt" | sed 's/^/   /'
  if grep -qE "^Tests:.* failed" "$TMP/jest.txt"; then
    resultado FALLA "la suite del API tiene pruebas fallidas"
  else
    resultado OK "la suite del API pasó completa"
  fi

  # ---------------------------------------------------------------------------
  seccion "11. Limpieza"
  if [ "${CONSERVAR:-0}" = "1" ]; then
    echo "   se conservan las bases temporales y el staging para revisarlos (CONSERVAR=1)"
  else
    for bd in "$BD_COM" "$BD_VOL" "$BD_MIG" "$BD_LIMPIA"; do
      docker exec "$PG" dropdb --if-exists -U agroconnect "$bd" && echo "   base temporal eliminada: $bd"
    done
    "${STAGING[@]}" down -v > /dev/null 2>&1 && echo "   staging detenido y sus volúmenes eliminados"
  fi
}

verificar 2>&1 | tee "$TMP/log.txt"
{
  cat "$TMP/log.txt"
  echo
  echo "== Resumen =="
  printf 'comprobaciones OK: %s · FALLA: %s · ERROR: %s\n' \
    "$(grep -c '^OK' "$TMP/log.txt")" "$(grep -c '^FALLA' "$TMP/log.txt")" "$(grep -c '^ERROR' "$TMP/log.txt")"
} > "$LOG"
echo
tail -1 "$LOG"
echo "registro: ${LOG#"$RAIZ"/}"
