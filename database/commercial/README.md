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
| `actualizaciones/002_precio_unitario_desde_publicacion.sql` | el servidor fija el precio de cada línea de pedido desde la publicación (E3a) |
| `actualizaciones/003_maquina_de_estados.sql` | transiciones válidas de pedidos y publicaciones, también en la sincronización (E3b) |
| `actualizaciones/004_liberacion_idempotente_de_stock.sql` | el stock de un pedido cancelado se devuelve una sola vez (E3c) |
| `actualizaciones/005_escritura_acotada_de_pedidos.sql` | el comprador no borra pedidos ni escribe el total, y las líneas solo cambian con el pedido pendiente |
| `actualizaciones/006_sincronizacion_de_pedidos_sin_lineas.sql` | `apply_entity_sync` rechaza con `INVALID_TRANSITION` un pedido sin líneas que pasa a aceptado, enviado o entregado |
| `mongo-init.js` | 6 colecciones con validadores, índices, TTL y deduplicación de mensajes |
| `reconciliar-sync.sh` | concilia `sync_events` (PostgreSQL) con `eventos_sincronizacion` (MongoDB) |
| `verify.sql` | conteos de aceptación |
| `pruebas/` | una prueba SQL por actualización (con `ROLLBACK` y datos ficticios) y `ejecutar.sh`, que instala todo en una base nueva y las corre |

## Instalación

El orden importa: primero la línea base y después las actualizaciones en orden numérico. Cada actualización corre en una sola transacción y registra su número en `esquema_version`; si falla, la base queda como estaba.

```bash
docker exec agroconnect-postgres createdb -U agroconnect agroconnect_commercial
for s in schema security security-rls-fix security-finance integrity sync; do
  docker exec -i agroconnect-postgres psql -v ON_ERROR_STOP=1 -U agroconnect \
    -d agroconnect_commercial < database/commercial/$s.sql
done
for u in database/commercial/actualizaciones/[0-9][0-9][0-9]_*.sql; do   # en orden numérico: 001 a 006
  docker exec -i agroconnect-postgres psql -v ON_ERROR_STOP=1 --single-transaction -U agroconnect \
    -d agroconnect_commercial < "$u"
done

docker run -d --name agroconnect-mongo -p 127.0.0.1:27018:27017 mongo:8.2
docker cp database/commercial/mongo-init.js agroconnect-mongo:/tmp/mongo-init.js
docker exec agroconnect-mongo mongosh --quiet --file /tmp/mongo-init.js
```

## Sincronización

1. El cliente manda cada cambio con un `uuid_local` y la versión que conoce: `apply_entity_sync` para publicación, lote y pedido, y `apply_inventory_movement_sync` para movimientos de bodega.
2. PostgreSQL guarda el cambio y su evento en la misma transacción. Responde `APPLIED`, `DUPLICATE`, `CONFLICT`, `NOT_FOUND` o `INVALID_TRANSITION` (el estado pedido no es una transición válida, o deja un pedido sin líneas como aceptado, enviado o entregado: el evento queda con `status = 'error'` y no se aplica, y reenviarlo responde `DUPLICATE`); el reloj del dispositivo no decide el orden.
3. `reconciliar-sync.sh` copia los eventos a MongoDB (upsert por `uuid_local`). Con `--completo` revisa todos, por ejemplo después de restaurar respaldos tomados en momentos distintos.

```bash
PG_BASE=agroconnect_commercial MONGO_BASE=agroconnect_nosql database/commercial/reconciliar-sync.sh
```

## Reglas de integridad de pedidos

- **Precio.** `detalle_pedido.precio_unitario` lo fija el servidor con el precio vigente de la publicación; el que mande el cliente se sobrescribe y puede omitirse. Una línea ya creada conserva su precio pactado aunque la publicación cambie de precio.
- **Estados.** El pedido solo avanza: `pendiente` → `aceptado` → `enviado` → `entregado`. Se cancela desde `pendiente` o `aceptado`. `entregado` y `cancelado` son finales. La publicación alterna entre `activo`, `pausado` y `agotado`, y `eliminado` es final. La tabla de transiciones vive en `fn_transicion_estado_valida`. Para importar historial con estados finales hay que apagar `tg_validar_transicion_pedido` solo durante la carga.
- **Stock.** Cancelar un pedido devuelve el stock una sola vez: la marca `stock_liberado` de cada línea es la guarda y `fn_liberar_stock_pedido` es idempotente.
- **Escritura del comprador (005).** El rol `agroconnect_app` no tiene `DELETE` sobre `pedidos` (se cancela con `UPDATE` de `estado`) y solo puede actualizar `estado` y `direccion_entrega`: el total lo calcula el servidor. Agregar, cambiar o quitar líneas de `detalle_pedido` exige que el pedido esté `pendiente` (`tg_exigir_pedido_pendiente`); borrar una línea ya liberada no mueve stock y se permite. El dueño de las tablas y `agroconnect_admin` conservan `DELETE`: el contrato de roles del ADR-033 §5.2 es lo que lo cierra del todo.

### Cargas de historial y correcciones

Las reglas anteriores rechazan lo que una carga de historial necesita, y cada una se apaga solo durante la carga, con el dueño de las tablas:

- `docs/evidencias/2026-11-30/pruebas-volumen.sql` carga pedidos `enviado`, `entregado` y `cancelado` apagando solo `tg_validar_pedido_con_items`; por eso solo vale hasta la actualización 001. Desde la 003 la máquina de estados rechaza un pedido que nace en un estado distinto de `pendiente` (y con la 005 un pedido que no está pendiente tampoco admite líneas).
- Importar historial o corregir un precio exige `ALTER TABLE detalle_pedido DISABLE TRIGGER tg_fijar_precio_detalle` y volver a activarlo (`ENABLE TRIGGER`) al terminar: sin eso el servidor reescribe el precio de cada línea con el vigente de la publicación, y un `UPDATE` de `precio_unitario` no cambia nada. Es el mismo procedimiento que la 003 indica para `tg_validar_transicion_pedido`. Para cargar líneas en pedidos que ya no están pendientes también hay que apagar `tg_exigir_pedido_pendiente`.

## Pruebas de las actualizaciones

Cada archivo `pruebas/NNN_*.sql` prueba la actualización con su mismo número y falla si esa actualización no está aplicada. Instalan sus datos ficticios y terminan con `ROLLBACK`.

```bash
# Instala todo en una base nueva y corre las pruebas (borra la base al terminar)
database/commercial/pruebas/ejecutar.sh

# Además demuestra cada prueba en rojo sin su corrección y en verde con ella
database/commercial/pruebas/ejecutar.sh --antes-y-despues
```

Para usar una base propia: `PG_BASE=scratch_mi_base`. El script solo acepta nombres `scratch_*` o `agroconnect_pruebas_*`, porque borra y crea esa base de nuevo. Una actualización nueva lleva el siguiente número en `actualizaciones/` y su prueba con el mismo número en `pruebas/`.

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

`verificar-cierre.sh` aplica solo la actualización 001 y conserva su fecha. Las actualizaciones 002 a 006 se verifican con `pruebas/ejecutar.sh`, que además repite las pruebas de PostgreSQL de esa verificación sobre el esquema completo.
