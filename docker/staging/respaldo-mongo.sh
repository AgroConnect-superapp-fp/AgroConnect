#!/bin/sh
# Respaldo programado de MongoDB con la misma frecuencia y retención que PostgreSQL.
set -eu
DESTINO=/respaldos/mongo
mkdir -p "$DESTINO"
while true; do
  SELLO=$(date -u +%Y%m%dT%H%M%SZ)
  ARCHIVO="$DESTINO/agroconnect-$SELLO.archive.gz"
  mongodump --uri "$MONGO_URI" --db "$MONGO_BASE" --archive="$ARCHIVO" --gzip --quiet
  sha256sum "$ARCHIVO" > "$ARCHIVO.sha256"
  find "$DESTINO" -name 'agroconnect-*' -mtime +"${RETENCION_DIAS:-30}" -print -delete | sed 's/^/eliminado por retención: /'
  echo "respaldo MongoDB $SELLO listo ($(du -h "$ARCHIVO" | cut -f1)); archivos guardados: $(ls "$DESTINO"/*.archive.gz | wc -l)"
  [ "${UNA_VEZ:-0}" = "1" ] && exit 0
  sleep "${INTERVALO_SEGUNDOS:-86400}"
done
