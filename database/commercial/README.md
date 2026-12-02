# Esquema comercial — AgroConnect

Modelo comercial auditado (24 tablas en PostgreSQL 16 con PostGIS y 6 colecciones en MongoDB 8). No es el esquema del MVP que usa el API con Prisma.

Verificación completa: `docs/evidencias/2026-11-30/` (bases nuevas, rol real de la aplicación, staging con TLS, respaldos y simulacro de restauración).

## Contenido

| Archivo | Uso |
| --- | --- |
| `schema.sql` | 24 tablas, enums, restricciones e índices |
| `security.sql` | roles `agroconnect_app` y `agroconnect_admin`, RLS por actor y GRANT mínimos |
| `security-rls-fix.sql` | funciones `SECURITY DEFINER` para que las políticas consulten otras tablas sin recursión |
| `security-finance.sql` | RLS de pagos y conciliaciones DIAN |
| `integrity.sql` | pedido con ítems, reserva atómica de stock y liberación al cancelar |
| `sync.sql` | versión por entidad y tabla `sync_events` |
| `actualizaciones/001_sincronizacion_y_redundancias.sql` | escritura con el rol de la aplicación, datos derivados con una sola fuente, índices medidos y sincronización por entidad |
| `mongo-init.js` | 6 colecciones con validadores, índices, TTL y deduplicación de mensajes |
| `reconciliar-sync.sh` | concilia `sync_events` (PostgreSQL) con `eventos_sincronizacion` (MongoDB) |
| `verify.sql` | conteos de aceptación |

## Instalación

El orden importa: primero la línea base y después las actualizaciones en orden numérico. Cada actualización corre en una sola transacción y registra su número en `esquema_version`; si falla, la base queda como estaba.

```bash
docker exec agroconnect-postgres createdb -U agroconnect agroconnect_commercial
for s in schema security security-rls-fix security-finance integrity sync; do
  docker exec -i agroconnect-postgres psql -v ON_ERROR_STOP=1 -U agroconnect \
    -d agroconnect_commercial < database/commercial/$s.sql
done
docker exec -i agroconnect-postgres psql -v ON_ERROR_STOP=1 --single-transaction -U agroconnect \
  -d agroconnect_commercial < database/commercial/actualizaciones/001_sincronizacion_y_redundancias.sql

docker run -d --name agroconnect-mongo -p 127.0.0.1:27018:27017 mongo:8.2
docker cp database/commercial/mongo-init.js agroconnect-mongo:/tmp/mongo-init.js
docker exec agroconnect-mongo mongosh --quiet --file /tmp/mongo-init.js
```

## Sincronización

1. El cliente manda cada cambio con un `uuid_local` y la versión que conoce: `apply_entity_sync` para publicación, lote y pedido, y `apply_inventory_movement_sync` para movimientos de bodega.
2. PostgreSQL guarda el cambio y su evento en la misma transacción. Responde `APPLIED`, `DUPLICATE`, `CONFLICT` o `NOT_FOUND`; el reloj del dispositivo no decide el orden.
3. `reconciliar-sync.sh` copia los eventos a MongoDB (upsert por `uuid_local`). Con `--completo` revisa todos, por ejemplo después de restaurar respaldos tomados en momentos distintos.

```bash
PG_BASE=agroconnect_commercial MONGO_BASE=agroconnect_nosql database/commercial/reconciliar-sync.sh
```

## Staging y respaldos

`docker-compose.staging.yml` levanta la misma configuración de producción en Docker: PostgreSQL con TLS obligatorio (`pg_hba.conf` solo acepta `hostssl` con SCRAM), MongoDB con TLS y usuario, respaldos diarios de los dos motores con 30 días de retención y Adminer publicado solo en `127.0.0.1`.

```bash
bash docker/staging/generar-certificados.sh
cp .env.staging.example .env.staging   # cambiar las contraseñas
docker compose -f docker-compose.staging.yml --env-file .env.staging up -d
```

## Verificación

```bash
bash docs/evidencias/2026-11-30/verificar-cierre.sh
```
