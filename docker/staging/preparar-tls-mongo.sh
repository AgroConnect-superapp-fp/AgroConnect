#!/bin/bash
# mongod lee la llave como usuario mongodb; se copia con permisos 600.
set -euo pipefail
mkdir -p /etc/mongo-tls
cp /certs/server.pem /certs/ca.crt /etc/mongo-tls/
chown -R mongodb:mongodb /etc/mongo-tls
chmod 600 /etc/mongo-tls/server.pem
exec docker-entrypoint.sh "$@"
