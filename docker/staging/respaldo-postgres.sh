#!/bin/sh
# Respaldo programado de PostgreSQL: cada INTERVALO_SEGUNDOS (24 h por defecto)
# y borra los respaldos con más de RETENCION_DIAS días (30 por defecto).
# Guarda la base completa (con dueños y permisos) y los roles del servidor, que
# hacen falta para restaurar las políticas RLS.
# Con UNA_VEZ=1 hace un solo respaldo y termina (simulacros y pruebas).
set -eu
DESTINO=/respaldos/postgres
mkdir -p "$DESTINO"
while true; do
  SELLO=$(date -u +%Y%m%dT%H%M%SZ)
  ARCHIVO="$DESTINO/agroconnect-$SELLO.dump"
  pg_dumpall --globals-only -f "$DESTINO/agroconnect-$SELLO.roles.sql"
  pg_dump --format=custom -f "$ARCHIVO"
  sha256sum "$ARCHIVO" "$DESTINO/agroconnect-$SELLO.roles.sql" > "$ARCHIVO.sha256"
  find "$DESTINO" -name 'agroconnect-*' -mtime +"${RETENCION_DIAS:-30}" -print -delete | sed 's/^/eliminado por retención: /'
  echo "respaldo PostgreSQL $SELLO listo ($(du -h "$ARCHIVO" | cut -f1)); respaldos guardados: $(ls "$DESTINO"/*.dump | wc -l)"
  [ "${UNA_VEZ:-0}" = "1" ] && exit 0
  sleep "${INTERVALO_SEGUNDOS:-86400}"
done
