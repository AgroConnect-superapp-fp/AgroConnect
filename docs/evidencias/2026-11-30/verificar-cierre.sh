#!/usr/bin/env bash
# Verificación de cierre de la auditoría de bases de datos (H01-H16).
#
# Crea bases temporales en los contenedores locales, aplica los scripts del
# repositorio tal como están en main, corre las pruebas y guarda el registro
# en esta misma carpeta (verificacion-AAAA-MM-DD.log). Al final borra las
# bases temporales; con CONSERVAR=1 las deja para revisarlas.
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
BD_LIMPIA="agroconnect_clean_${SUFIJO}"
BD_REST="agroconnect_restore_${SUFIJO}"
LOG="$DIR/verificacion-${HOY}.log"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# psql dentro del contenedor, sin avisos informativos y con salida simple.
sql() {
  docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$PG" \
    psql -X -q -At -v ON_ERROR_STOP=1 -U agroconnect -d "$1"
}
valor() { echo "$2" | sql "$1"; }
seccion() { echo; echo "== $1 =="; }
resultado() { printf '%-6s%s\n' "$1" "$2"; }

conteo_filas() {
  sql "$1" <<'SQL'
SELECT table_name || '=' || (xpath('/row/n/text()',
       query_to_xml(format('SELECT count(*) AS n FROM public.%I', table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;
SQL
}

verificar() {
  echo "VERIFICACIÓN DE CIERRE · AUDITORÍA DE BASES DE DATOS · AGROCONNECT"
  echo "Fecha: $(date '+%Y-%m-%d %H:%M:%S %z')"
  echo "Repositorio: github.com/AgroConnect-superapp-fp/AgroConnect"
  echo "Commit probado: $(git rev-parse --short HEAD) en la rama $(git branch --show-current) · main publicado: $(git rev-parse --short origin/main)"
  # Se compara el directorio de trabajo: lo que se prueba es lo que hay en disco.
  if git diff --quiet HEAD -- database scripts apps/api/prisma; then
    echo "database/, scripts/ y migraciones: sin cambios pendientes de commit"
  else
    echo "database/, scripts/ y migraciones: HAY CAMBIOS SIN COMMIT"
  fi
  local cambios
  cambios=$(git diff --name-only origin/main -- database scripts apps/api/prisma | tr '\n' ' ')
  echo "archivos que cambian frente a main: ${cambios:-ninguno}"
  echo "PostgreSQL: imagen $(docker inspect -f '{{.Config.Image}}' "$PG")"

  # -------------------------------------------------------------------------
  seccion "1. Esquema comercial en una base nueva ($BD_COM)"
  docker exec "$PG" dropdb --if-exists -U agroconnect "$BD_COM" 2> /dev/null
  docker exec "$PG" createdb -U agroconnect "$BD_COM"
  for s in schema security security-rls-fix security-finance integrity sync; do
    if sql "$BD_COM" < "database/commercial/$s.sql" > /dev/null; then
      echo "aplicado   database/commercial/$s.sql"
    else
      echo "ERROR no se pudo aplicar database/commercial/$s.sql"
      return 1
    fi
  done
  sql "$BD_COM" < database/commercial/verify.sql | sed 's/^/inventario /'
  echo "H04 · campos de usuarios dentro del CREATE TABLE (líneas de schema.sql):"
  awk '/^CREATE TABLE usuarios/ {f = 1} f {print NR ": " $0} f && /^\);/ {exit}' \
    database/commercial/schema.sql | grep -E "latitud|longitud|consentimiento|version_politica" | sed 's/^/   /'
  echo "   sentencias ALTER TABLE usuarios en database/commercial: $(cat database/commercial/*.sql | grep -c 'ALTER TABLE usuarios')"

  # -------------------------------------------------------------------------
  seccion "2. Pruebas de PostgreSQL (H02, H04-H08, H10-H12)"
  docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$PG" \
    psql -X -q -At -v ON_ERROR_STOP=0 -U agroconnect -d "$BD_COM" < "$DIR/pruebas-postgres.sql"

  # -------------------------------------------------------------------------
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
  if [ "$saldo" = "3.00" ] && [ "$lineas" = "1" ]; then r=OK; else r=FALLA; fi
  resultado "$r" "quedó una sola reserva: saldo $saldo y $lineas línea (esperado 3.00 y 1)"
  valor "$BD_COM" "UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = $ped4" > /dev/null
  saldo=$(valor "$BD_COM" "SELECT cantidad_disponible FROM publicaciones WHERE id_publicacion = $pub3")
  if [ "$saldo" = "10.00" ]; then r=OK; else r=FALLA; fi
  resultado "$r" "al cancelar PED-0004 el saldo vuelve a $saldo (esperado 10.00)"
  valor "$BD_COM" "UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = $ped4" > /dev/null
  saldo=$(valor "$BD_COM" "SELECT cantidad_disponible FROM publicaciones WHERE id_publicacion = $pub3")
  if [ "$saldo" = "10.00" ]; then r=OK; else r=FALLA; fi
  resultado "$r" "repetir la cancelación no devuelve el saldo dos veces: $saldo (esperado 10.00)"

  # -------------------------------------------------------------------------
  seccion "4. H13 · MongoDB (base temporal agroconnect_nosql_verif)"
  local mongo_activo
  mongo_activo=$(docker inspect -f '{{.State.Running}}' "$MONGO" 2>/dev/null || echo "false")
  [ "$mongo_activo" = "true" ] || docker start "$MONGO" > /dev/null
  for _ in $(seq 1 30); do
    docker exec "$MONGO" mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' 2>/dev/null | grep -q 1 && break
    sleep 1
  done
  echo "   MongoDB $(docker exec "$MONGO" mongosh --quiet --eval 'db.version()') · imagen $(docker inspect -f '{{.Config.Image}}' "$MONGO")"
  sed 's/getSiblingDB("agroconnect_nosql")/getSiblingDB("agroconnect_nosql_verif")/' \
    database/commercial/mongo-init.js > "$TMP/mongo-init-verif.js"
  docker cp "$TMP/mongo-init-verif.js" "$MONGO:/tmp/mongo-init-verif.js" > /dev/null
  docker cp "$DIR/pruebas-mongo.js" "$MONGO:/tmp/pruebas-mongo.js" > /dev/null
  docker exec "$MONGO" mongosh --quiet --eval 'db.getSiblingDB("agroconnect_nosql_verif").dropDatabase()' > /dev/null
  if docker exec "$MONGO" mongosh --quiet --file /tmp/mongo-init-verif.js > /dev/null; then
    echo "aplicado   database/commercial/mongo-init.js (sobre agroconnect_nosql_verif)"
  fi
  docker exec "$MONGO" mongosh --quiet --file /tmp/pruebas-mongo.js
  docker exec "$MONGO" mongosh --quiet --eval 'db.getSiblingDB("agroconnect_nosql_verif").dropDatabase()' > /dev/null
  docker exec "$MONGO" rm -f /tmp/mongo-init-verif.js /tmp/pruebas-mongo.js
  [ "$mongo_activo" = "true" ] || docker stop "$MONGO" > /dev/null

  # -------------------------------------------------------------------------
  seccion "5. H03 y H15 · Instalación limpia con las migraciones de Prisma ($BD_LIMPIA)"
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

  # -------------------------------------------------------------------------
  seccion "6. H14 · audit_events solo admite inserciones (base $BD_LIMPIA)"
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

  # -------------------------------------------------------------------------
  seccion "7. H16 · Respaldo y restauración medidos"
  local t0 t1 t2 salida dump
  t0=$(date +%s.%N)
  salida=$(./scripts/db-backup.sh)
  t1=$(date +%s.%N)
  dump=$(echo "$salida" | sed -n 's/^Backup: //p')
  echo "$salida" | sed 's/^/   /'
  echo "   tamaño del respaldo: $(du -h "$dump" | cut -f1)"
  sha256sum -c "$dump.sha256" 2>&1 | sed 's/^/   verificación SHA-256: /'
  RESTORE_DB="$BD_REST" ./scripts/db-restore.sh "$dump" 2>&1 | sed 's/^/   /'
  t2=$(date +%s.%N)
  awk -v a="$t0" -v b="$t1" -v c="$t2" 'BEGIN {
    printf "   tiempo de respaldo: %.1f s · tiempo de restauración: %.1f s · meta de RTO: 4 h\n", b - a, c - b }'
  conteo_filas agroconnect_dev > "$TMP/origen.txt"
  conteo_filas "$BD_REST" > "$TMP/copia.txt"
  if diff -q "$TMP/origen.txt" "$TMP/copia.txt" > /dev/null; then
    resultado OK "filas por tabla iguales en origen (agroconnect_dev) y copia: $(wc -l < "$TMP/copia.txt") tablas"
  else
    resultado FALLA "hay diferencias de filas entre origen y copia:"
    diff "$TMP/origen.txt" "$TMP/copia.txt" | sed 's/^/   /'
  fi
  echo "   muestra de la copia: $(grep -E '^(users|products|plots|audit_events|_prisma_migrations)=' "$TMP/copia.txt" | tr '\n' ' ')"

  # -------------------------------------------------------------------------
  seccion "8. Pruebas automáticas de la API (Jest, base agroconnect_test)"
  CI=true npm test -w @agroconnect/api > "$TMP/jest.txt" 2>&1
  grep -E "^(Test Suites|Tests):" "$TMP/jest.txt" | sed 's/^/   /'
  grep -E "(PASS|FAIL) .*(dataConstraints|adminUsers)" "$TMP/jest.txt" | sed 's/^/   /'
  if grep -qE "^Tests:.* failed" "$TMP/jest.txt"; then
    resultado FALLA "la suite de la API tiene pruebas fallidas"
  else
    resultado OK "la suite de la API pasó completa"
  fi

  # -------------------------------------------------------------------------
  seccion "9. Limpieza"
  if [ "${CONSERVAR:-0}" = "1" ]; then
    echo "   se conservan $BD_COM, $BD_LIMPIA y $BD_REST"
  else
    for bd in "$BD_COM" "$BD_LIMPIA" "$BD_REST"; do
      docker exec "$PG" dropdb --if-exists -U agroconnect "$bd" && echo "   base temporal eliminada: $bd"
    done
  fi
  echo "   el respaldo $dump queda en backups/ (carpeta ignorada por git)"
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
