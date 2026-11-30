# Esquema comercial objetivo — AgroConnect

**Estado:** implementado y validado en bases temporales locales. Última verificación completa: 30/11/2026 (`docs/evidencias/2026-11-30/`): 24 tablas del modelo comercial más `sync_events`, 17 políticas RLS, 10 triggers y 6 colecciones MongoDB. No es el esquema del MVP (`public` en Prisma); es el modelo comercial auditado.

## Contenido

| Archivo | Uso |
| --- | --- |
| `schema.sql` | 24 tablas PostgreSQL 16, enums, restricciones e índices |
| `security.sql` | roles mínimos, RLS y políticas por actor, GRANT |
| `security-rls-fix.sql` | funciones SECURITY DEFINER y políticas sin recursión |
| `security-finance.sql` | RLS financiero: comprador propietario y administrador |
| `integrity.sql` | H07–H09: pedido con ítems, stock atómico y liberación al cancelar |
| `mongo-init.js` | 6 colecciones MongoDB con validadores, índices, TTL y deduplicación |
| `verify.sql` | conteos y verificaciones de aceptación |
| `sync.sql` | H12: versión por entidad, idempotencia y conflictos |

## Aplicación local

El orden importa: `security-rls-fix.sql` reemplaza políticas de `security.sql` y `security-finance.sql` usa sus funciones.

```bash
docker exec agroconnect-postgres createdb -U agroconnect agroconnect_commercial
for s in schema security security-rls-fix security-finance integrity sync; do
  docker exec -i agroconnect-postgres psql -v ON_ERROR_STOP=1 -U agroconnect \
    -d agroconnect_commercial < database/commercial/$s.sql
done

docker run -d --name agroconnect-mongo -p 127.0.0.1:27018:27017 mongo:8.2
docker cp database/commercial/mongo-init.js agroconnect-mongo:/tmp/mongo-init.js
docker exec agroconnect-mongo mongosh --quiet --file /tmp/mongo-init.js
```

Para repetir toda la verificación de la auditoría en bases temporales:

```bash
bash docs/evidencias/2026-11-30/verificar-cierre.sh
```

## Evidencia

- `docs/evidencias/sql/commercial-schema-2026-11-27.txt`
- `docs/evidencias/sql/commercial-integrity-2026-11-27.txt`
- `docs/evidencias/mongo/commercial-mongo-2026-11-27.txt`
- `docs/evidencias/sql/commercial-sync-2026-11-27.txt`
- `docs/evidencias/sql/commercial-explain-2026-11-27.txt`

## Límites

- El API NestJS sigue usando el esquema MVP de Prisma; la integración del esquema comercial con el API es una fase posterior.
- La sincronización offline (H12) y la migración con datos (H15) siguen pendientes.
- RLS se probó con `SET ROLE agroconnect_app` y `app.current_user_id`; falta la integración de sesión de aplicación.
