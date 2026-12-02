#!/bin/bash
# PostgreSQL exige que la llave privada y pg_hba.conf los pueda leer el usuario
# postgres; se copian dentro del contenedor con ese dueño y la llave en 600.
set -euo pipefail
mkdir -p /var/lib/postgresql/certs /var/lib/postgresql/conf
cp /certs/server.crt /certs/server.key /var/lib/postgresql/certs/
cp /opt/agroconnect/pg_hba.conf /var/lib/postgresql/conf/pg_hba.conf
chown -R postgres:postgres /var/lib/postgresql/certs /var/lib/postgresql/conf
chmod 600 /var/lib/postgresql/certs/server.key
exec docker-entrypoint.sh "$@"
