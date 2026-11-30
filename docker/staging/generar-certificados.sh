#!/usr/bin/env bash
# Genera una autoridad certificadora propia y el certificado del servidor de
# staging (PostgreSQL y MongoDB). En producción se usa el certificado del dominio.
# Los archivos quedan en docker/staging/certs/ y no se versionan.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/certs"
mkdir -p "$DIR"
cd "$DIR"
if [ -f server.crt ] && [ "${1:-}" != "--forzar" ]; then
  echo "Los certificados ya existen en $DIR (use --forzar para regenerarlos)"
  exit 0
fi
openssl req -x509 -newkey rsa:3072 -nodes -days 825 -subj "/CN=AgroConnect Staging CA" \
  -keyout ca.key -out ca.crt 2> /dev/null
openssl req -newkey rsa:3072 -nodes -subj "/CN=staging-db" \
  -keyout server.key -out server.csr 2> /dev/null
cat > san.cnf <<CNF
subjectAltName = DNS:staging-db, DNS:staging-mongo, DNS:localhost, IP:127.0.0.1
extendedKeyUsage = serverAuth
CNF
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 825 \
  -extfile san.cnf -out server.crt 2> /dev/null
cat server.key server.crt > server.pem
rm -f server.csr san.cnf ca.srl
chmod 600 ca.key server.key server.pem
chmod 644 ca.crt server.crt
echo "Certificados generados en $DIR"
