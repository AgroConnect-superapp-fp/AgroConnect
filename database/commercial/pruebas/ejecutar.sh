#!/usr/bin/env bash
# Instala el esquema comercial en una base NUEVA y corre las pruebas de esta carpeta.
#
# Orden de instalación (el mismo de docs/evidencias/2026-11-30/verificar-cierre.sh):
#   schema, security, security-rls-fix, security-finance, integrity, sync
#   y después cada actualización de database/commercial/actualizaciones/, en orden
#   numérico y con --single-transaction.
#
# Cada archivo NNN_*.sql de esta carpeta prueba la actualización con el mismo
# número. Corre dentro de una transacción con ROLLBACK y usa datos ficticios.
# Una prueba cuenta como superada si imprime al menos una línea OK y ninguna
# FALLA ni ERROR: una prueba que no imprime nada (vacía, o que se cae antes de
# comprobar) no demuestra nada y se rechaza.
#
# Uso, desde cualquier carpeta del repositorio:
#   database/commercial/pruebas/ejecutar.sh                    # instalación completa y todas las pruebas
#   database/commercial/pruebas/ejecutar.sh --antes-y-despues  # además, cada prueba en rojo sin su corrección y en verde con ella
#
# Variables:
#   PG_CONTENEDOR  contenedor de PostgreSQL con PostGIS      (por defecto agroconnect-postgres)
#   PG_USUARIO     usuario con permiso para crear bases y roles (por defecto agroconnect)
#   PG_BASE        base que se BORRA y se crea de nuevo. Debe llamarse scratch_* o
#                  agroconnect_pruebas_*; así este script no puede tocar una base de trabajo.
#                  Por defecto agroconnect_pruebas_<fecha>_<pid>.
#   CONSERVAR=1    deja la base al terminar (por defecto se borra).
#
# Salida: 0 todo en verde, 1 alguna prueba falló, 2 error de uso o de instalación.
set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COM="$(cd "$DIR/.." && pwd)"
RAIZ="$(cd "$COM/../.." && pwd)"

PG="${PG_CONTENEDOR:-agroconnect-postgres}"
PG_USUARIO="${PG_USUARIO:-agroconnect}"
PG_BASE="${PG_BASE:-agroconnect_pruebas_$(date +%Y%m%d)_$$}"
ANTES_Y_DESPUES=0
LINEA_BASE=(schema security security-rls-fix security-finance integrity sync)
EVIDENCIA="$RAIZ/docs/evidencias/2026-11-30"
TMP="$(mktemp -d)"

for argumento in "$@"; do
  case "$argumento" in
    --antes-y-despues) ANTES_Y_DESPUES=1 ;;
    -h|--help) sed -n '2,/^set -uo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Opción desconocida: $argumento (use --help)" >&2; exit 2 ;;
  esac
done

if [[ ! "$PG_BASE" =~ ^(scratch_|agroconnect_pruebas_)[a-z0-9_]+$ ]]; then
  echo "PG_BASE='$PG_BASE' no es válida: debe empezar por scratch_ o agroconnect_pruebas_ (solo minúsculas, números y _)." >&2
  echo "Este script borra y crea de nuevo esa base; no se usa con bases de trabajo." >&2
  exit 2
fi

limpiar() {
  rm -rf "$TMP"
  if [ "${CONSERVAR:-0}" = "1" ]; then
    echo "se conserva la base $PG_BASE (CONSERVAR=1)"
  else
    docker exec "$PG" dropdb --if-exists -U "$PG_USUARIO" "$PG_BASE" > /dev/null 2>&1 && echo "base temporal eliminada: $PG_BASE"
  fi
}
trap limpiar EXIT

psql_base()  { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$PG" psql -X -q -At -v ON_ERROR_STOP=1 -U "$PG_USUARIO" -d "$PG_BASE" "$@"; }
psql_libre() { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$PG" psql -X -q -At -v ON_ERROR_STOP=0 -U "$PG_USUARIO" -d "$PG_BASE"; }

crear_base() {
  docker exec "$PG" dropdb --if-exists -U "$PG_USUARIO" "$PG_BASE" > /dev/null 2>&1
  docker exec "$PG" createdb -U "$PG_USUARIO" "$PG_BASE" || { echo "No se pudo crear $PG_BASE" >&2; return 1; }
}

aplicar_linea_base() {
  local s
  for s in "${LINEA_BASE[@]}"; do
    psql_base < "$COM/$s.sql" > /dev/null || { echo "ERROR no se pudo aplicar $s.sql" >&2; return 1; }
  done
}

aplicar_actualizacion() {
  psql_base --single-transaction < "$1" > "$TMP/actualizacion.txt" 2>&1 \
    || { echo "ERROR no se pudo aplicar $(basename "$1"): $(grep -m1 'ERROR' "$TMP/actualizacion.txt")" >&2; return 1; }
}

# Actualizaciones con número menor que $1 (o todas si no se pasa), en orden numérico.
actualizaciones_antes_de() {
  local limite="${1:-999}" f numero
  for f in "$COM"/actualizaciones/[0-9][0-9][0-9]_*.sql; do
    numero="$(basename "$f" | cut -c1-3)"
    [ "$((10#$numero))" -lt "$((10#$limite))" ] && echo "$f"
  done
}

instalar_hasta() {
  local f
  crear_base && aplicar_linea_base || return 1
  while IFS= read -r f; do aplicar_actualizacion "$f" || return 1; done < <(actualizaciones_antes_de "${1:-999}")
}

version_actual() { psql_base -c "SELECT coalesce(max(version), 0) FROM esquema_version" 2> /dev/null || echo 0; }

# Corre una prueba y deja su salida en $TMP/<nombre>.out. Devuelve OK, FALLA y ERROR.
correr_prueba() {
  local archivo="$1" salida
  salida="$TMP/$(basename "$archivo" .sql).out"
  psql_base < "$archivo" > "$salida" 2>&1
  ULTIMO_PSQL=$?
  P_OK=$(grep -c '^OK' "$salida"); P_FALLA=$(grep -c '^FALLA' "$salida"); P_ERROR=$(grep -c '^ERROR' "$salida")
  if [ "$ULTIMO_PSQL" -ne 0 ]; then P_ERROR=$((P_ERROR + 1)); fi
}

mostrar_fallas() {
  grep -E '^(FALLA|ERROR)|^psql:|^ERROR:' "$TMP/$(basename "$1" .sql).out" | cut -c1-200 | sed 's/^/      /'
  if [ "$P_OK" -eq 0 ] && [ "$P_FALLA" -eq 0 ] && [ "$P_ERROR" -eq 0 ]; then
    echo "      la prueba no imprimió ninguna línea OK: sin comprobaciones no cuenta como superada"
  fi
}

TOTAL_FALLAS=0
pruebas=("$DIR"/[0-9][0-9][0-9]_*.sql)

# -----------------------------------------------------------------------------
echo "== 1. Instalación completa en una base nueva ($PG_BASE) y todas las pruebas =="
instalar_hasta 999 || exit 2
echo "   línea base: ${LINEA_BASE[*]}"
while IFS= read -r f; do echo "   actualización aplicada: $(basename "$f")"; done < <(actualizaciones_antes_de 999)
echo "   versión del esquema: $(version_actual)"
echo "   tablas: $(psql_base -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")"

for archivo in "${pruebas[@]}"; do
  correr_prueba "$archivo"
  if [ "$P_FALLA" -eq 0 ] && [ "$P_ERROR" -eq 0 ] && [ "$P_OK" -gt 0 ]; then
    printf '%-6s%s: OK %s · FALLA %s · ERROR %s\n' OK "$(basename "$archivo")" "$P_OK" "$P_FALLA" "$P_ERROR"
  else
    printf '%-6s%s: OK %s · FALLA %s · ERROR %s\n' FALLA "$(basename "$archivo")" "$P_OK" "$P_FALLA" "$P_ERROR"
    mostrar_fallas "$archivo"
    TOTAL_FALLAS=$((TOTAL_FALLAS + 1))
  fi
done

# Las pruebas de la verificación del 2026-11-30 (H02 a H12) deben seguir pasando
# con las actualizaciones nuevas. Si la carpeta de evidencia ya no está, se omite.
if [ -f "$EVIDENCIA/datos-prueba.sql" ] && [ -f "$EVIDENCIA/pruebas-postgres.sql" ]; then
  cat "$EVIDENCIA/datos-prueba.sql" "$EVIDENCIA/pruebas-postgres.sql" | psql_libre > "$TMP/historica.out" 2>&1
  H_OK=$(grep -c '^OK' "$TMP/historica.out"); H_FALLA=$(grep -c '^FALLA' "$TMP/historica.out"); H_ERROR=$(grep -c '^ERROR' "$TMP/historica.out")
  if [ "$H_FALLA" -eq 0 ] && [ "$H_ERROR" -eq 0 ] && [ "$H_OK" -gt 0 ]; then
    printf '%-6s%s: OK %s · FALLA %s · ERROR %s\n' OK "regresión de docs/evidencias/2026-11-30/pruebas-postgres.sql" "$H_OK" "$H_FALLA" "$H_ERROR"
  else
    printf '%-6s%s: OK %s · FALLA %s · ERROR %s\n' FALLA "regresión de docs/evidencias/2026-11-30/pruebas-postgres.sql" "$H_OK" "$H_FALLA" "$H_ERROR"
    grep -E '^(FALLA|ERROR)' "$TMP/historica.out" | cut -c1-200 | sed 's/^/      /'
    TOTAL_FALLAS=$((TOTAL_FALLAS + 1))
  fi
else
  echo "       (se omite la regresión histórica: no está $EVIDENCIA)"
fi

# -----------------------------------------------------------------------------
# Las actualizaciones se aplican en orden y una sola vez: una fuera de orden o repetida
# falla con un mensaje claro y, al correr en una transacción, no deja nada a medias.
echo
echo "== 2. Orden de las actualizaciones: fuera de orden o repetidas se rechazan =="
intentar() {   # intentar <número> <texto que debe aparecer en el rechazo> <descripción>
  local archivo salida
  archivo="$(ls "$COM"/actualizaciones/"$1"_*.sql | head -1)"
  salida="$(psql_base --single-transaction < "$archivo" 2>&1)"
  if [ $? -ne 0 ] && grep -q "$2" <<< "$salida"; then
    printf '%-6s%s\n' OK "$3"
  else
    printf '%-6s%s (respuesta: %s)\n' FALLA "$3" "$(head -1 <<< "$salida" | cut -c1-120)"
    TOTAL_FALLAS=$((TOTAL_FALLAS + 1))
  fi
}
aplicar_numero() { aplicar_actualizacion "$(ls "$COM"/actualizaciones/"$1"_*.sql | head -1)" || exit 2; }

crear_base && aplicar_linea_base || exit 2
intentar 002 "requiere la 001" "sin la 001, la 002 se rechaza"
intentar 003 "requiere la 002" "sin la 001 ni la 002, la 003 se rechaza"
intentar 004 "requiere la 003" "sin la 001 ni la 003, la 004 se rechaza"
intentar 005 "requiere la 004" "sin ninguna actualización, la 005 se rechaza"
intentar 006 "requiere la 005" "sin ninguna actualización, la 006 se rechaza"
aplicar_numero 001
intentar 001 "ya está aplicada" "la 001 repetida se rechaza"
intentar 003 "requiere la 002" "sin la 002, la 003 se rechaza"
intentar 004 "requiere la 003" "sin la 003, la 004 se rechaza"
intentar 005 "requiere la 004" "con solo la 001, la 005 se rechaza"
aplicar_numero 002
intentar 002 "ya está aplicada" "la 002 repetida se rechaza"
intentar 004 "requiere la 003" "con la 002 pero sin la 003, la 004 se rechaza"
aplicar_numero 003
intentar 005 "requiere la 004" "con la 003 pero sin la 004, la 005 se rechaza"
aplicar_numero 004
intentar 006 "requiere la 005" "con la 004 pero sin la 005, la 006 se rechaza"
aplicar_numero 005
aplicar_numero 006
for n in 001 002 003 004 005 006; do intentar "$n" "ya está aplicada" "la $n repetida se rechaza con todas aplicadas"; done
if [ "$(version_actual)" -eq 6 ]; then
  printf '%-6s%s\n' OK "los intentos rechazados no cambiaron la base (sigue en la versión 6)"
else
  printf '%-6s%s\n' FALLA "la base quedó en la versión $(version_actual) tras los rechazos"
  TOTAL_FALLAS=$((TOTAL_FALLAS + 1))
fi

# -----------------------------------------------------------------------------
if [ "$ANTES_Y_DESPUES" -eq 1 ]; then
  echo
  echo "== 3. Cada prueba en rojo sin su corrección y en verde con ella =="
  # Se parte de la línea base y la actualización 001; cada vuelta aplica la
  # actualización de la prueba que acaba de pasar, así la base llega a la vuelta
  # siguiente en la versión anterior a su corrección.
  crear_base && aplicar_linea_base || exit 2
  while IFS= read -r f; do aplicar_actualizacion "$f" || exit 2; done < <(actualizaciones_antes_de 002)
  for archivo in "${pruebas[@]}"; do
    numero="$(basename "$archivo" | cut -c1-3)"
    actualizacion="$(ls "$COM"/actualizaciones/"$numero"_*.sql 2> /dev/null | head -1)"
    if [ -z "$actualizacion" ]; then
      printf '%-6s%s: no hay una actualización %s para esta prueba\n' FALLA "$(basename "$archivo")" "$numero"
      TOTAL_FALLAS=$((TOTAL_FALLAS + 1)); continue
    fi
    antes_version="$(version_actual)"
    if [ "$antes_version" -ne "$((10#$numero - 1))" ]; then
      echo "ERROR la base está en la versión $antes_version y la prueba $numero espera la $((10#$numero - 1))" >&2
      exit 2
    fi
    correr_prueba "$archivo"; A_OK=$P_OK; A_FALLA=$P_FALLA; A_ERROR=$P_ERROR
    aplicar_actualizacion "$actualizacion" || exit 2
    despues_version="$(version_actual)"
    correr_prueba "$archivo"; D_OK=$P_OK; D_FALLA=$P_FALLA; D_ERROR=$P_ERROR
    en_rojo=0; en_verde=0
    [ $((A_FALLA + A_ERROR)) -gt 0 ] && en_rojo=1
    [ $((D_FALLA + D_ERROR)) -eq 0 ] && [ "$D_OK" -gt 0 ] && en_verde=1
    echo "   $(basename "$archivo" .sql)"
    printf '      sin la corrección (esquema v%s): OK %s · FALLA %s · ERROR %s  -> %s\n' "$antes_version" "$A_OK" "$A_FALLA" "$A_ERROR" "$([ "$en_rojo" -eq 1 ] && echo ROJO || echo 'SIN ROJO')"
    printf '      con la corrección (esquema v%s): OK %s · FALLA %s · ERROR %s  -> %s\n' "$despues_version" "$D_OK" "$D_FALLA" "$D_ERROR" "$([ "$en_verde" -eq 1 ] && echo VERDE || echo 'NO PASA')"
    if [ "$en_rojo" -ne 1 ] || [ "$en_verde" -ne 1 ]; then
      printf '%-6s%s no demuestra rojo antes y verde después\n' FALLA "$(basename "$archivo")"
      [ "$en_verde" -ne 1 ] && mostrar_fallas "$archivo"
      TOTAL_FALLAS=$((TOTAL_FALLAS + 1))
    fi
  done
fi

# -----------------------------------------------------------------------------
echo
if [ "$TOTAL_FALLAS" -eq 0 ]; then
  echo "RESULTADO: todas las pruebas en verde"
  exit 0
fi
echo "RESULTADO: $TOTAL_FALLAS comprobación(es) con fallas"
exit 1
