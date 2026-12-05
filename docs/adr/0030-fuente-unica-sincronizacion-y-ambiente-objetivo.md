# ADR-030 — Fuente única de datos derivados, sincronización por entidad y ambiente objetivo en Docker

- **Estado:** Aceptada
- **Fecha:** 2026-11-30
- **Decisores:** Scrum Master / Arquitectura, Product Owner, Desarrollo
- **Relacionado:** auditoría de datos H03, H05, H06, H08, H09, H11, H12, H15 y H16; ADR-027, ADR-028, ADR-029
- **Modifica parcialmente:** ADR-006 (UUID local + Last-Write-Wins; vive en PT-AR-ARQ-01 §10, en Notion). El §4 reemplaza la resolución de conflictos *Last-Write-Wins* por la versión del servidor (`sync_version`) y por movimientos idempotentes de inventario; el UUID local por entidad sigue vigente.

## Contexto

La auditoría de bases de datos pidió definir la fuente de los datos que aparecen más de una vez (H08), el saldo canónico del stock (H09), la justificación de cada índice (H11), la versión y el orden de confirmación de la sincronización (H12) y un ambiente objetivo con TLS, respaldos y restauración probada (H03, H06 y H16). Además, al probar las escrituras con el rol real de la aplicación (`agroconnect_app`) se vio que el comprador no podía agregar líneas a su pedido y que los disparadores de stock chocaban con RLS (H05).

## Decisión

1. **Una sola fuente por dato derivado.**
   - Cobertura de transportistas: `zonas_cobertura` (polígono PostGIS + FK). Se elimina el JSONB `transportistas.zona_cobertura`.
   - `pedidos.total` se calcula con un disparador a partir de `detalle_pedido.subtotal`, que ya es columna generada.
   - `inventario.stock_actual` se deriva de `movimientos_inventario`. Los movimientos no se editan ni se borran; un error se corrige con un ajuste.
   - Saldo canónico de venta: `publicaciones.cantidad_disponible`. Solo lo cambian la reserva atómica y su liberación al cancelar. `lotes_perecederos.cantidad_disponible` es el saldo por lote (trazabilidad) y `detalle_pedido.precio_unitario` es el precio pactado al comprar, que no cambia.
2. **Escritura con el rol de la aplicación.** Las funciones de los disparadores que mueven stock, recalculan totales o crean alertas corren como `SECURITY DEFINER` con `search_path` fijo. Se agregan las políticas que faltaban: el comprador inserta líneas solo en sus pedidos, el catálogo activo es público para lectura y el productor ve las alertas de sus lotes.
3. **Índices justificados por consulta.** Se crean `idx_publicaciones_producto_activas` (catálogo) e `idx_pedidos_estado_fecha` (cola de despacho). Se quitan los índices que repetían el prefijo de otro compuesto: `idx_publicaciones_usuario`, `idx_lotes_publicacion`, `idx_detalle_pedido` e `idx_pedidos_estado`. También `idx_publicaciones_estado`, porque «activo» es casi todo el catálogo. Meta: p95 de 50 ms o menos por consulta prioritaria con el volumen del primer año.
4. **Sincronización por entidad.** Publicación, lote y pedido usan la versión del servidor (`sync_version`); el inventario se sincroniza como movimientos idempotentes por `uuid_local`. Orden de confirmación: PostgreSQL guarda el cambio y su evento en la misma transacción y después `reconciliar-sync.sh` lo copia a MongoDB. PostgreSQL es la fuente cuando los motores no coinciden.
5. **Actualizaciones versionadas del esquema.** Los cambios sobre la línea base van en `database/commercial/actualizaciones/NNN_*.sql`. Corren en una transacción, registran su número en `esquema_version` y no cambian la versión de sincronización de los registros existentes.
6. **Ambiente objetivo en Docker.** Producción pasa de Supabase a PostgreSQL y MongoDB en Docker, según el plan de migración del 27/11. `docker-compose.staging.yml` fija esa configuración: TLS obligatorio con `hostssl` y SCRAM, cuenta de la API sin privilegios de administración, respaldos diarios de los dos motores con 30 días de retención y Adminer solo en loopback.

## Alternativas consideradas

- **Mantener el JSONB de cobertura como copia de lectura.** Exigía un disparador más para mantenerlo igual a `zonas_cobertura`, sin una consulta que lo necesitara.
- **LWW por fecha del cliente.** Un reloj desfasado decide mal; la versión del servidor no depende del dispositivo.
- **Sincronizar el saldo de inventario como valor absoluto.** Dos dispositivos sin conexión se pisan; los movimientos se suman sin conflicto.
- **Seguir en Supabase.** El equipo decidió dejarlo el 27/11; el staging en Docker permite probar TLS, respaldos y restauración con la misma configuración que tendrá producción.

## Consecuencias

- Los datos derivados no pueden quedar desalineados: si cambia la fuente, el disparador recalcula.
- Las funciones `SECURITY DEFINER` deben tener `search_path` fijo y no armar SQL dinámico con datos del usuario.
- MongoDB puede quedar atrás de PostgreSQL por un tiempo; la conciliación lo pone al día y se puede repetir sin duplicar.
- La conexión de Render con Supabase sigue siendo temporal hasta el cambio a Docker.

## Evidencia

- `database/commercial/actualizaciones/001_sincronizacion_y_redundancias.sql`
- `docs/evidencias/2026-11-30/verificacion-2026-11-30.log`
