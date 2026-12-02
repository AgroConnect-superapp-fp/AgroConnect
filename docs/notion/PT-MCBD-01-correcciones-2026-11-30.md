# PT-MCBD-01 · Texto corregido para pegar en el manual (Notion)

Cada bloque indica la sección del manual que reemplaza. El mismo texto está en el anexo C del informe de cierre de la auditoría de datos.

---

## Sección 3.1 · Cardinalidades R19 y R21

| Relación | Origen | Destino | FK | Ruta indirecta |
| --- | --- | --- | --- | --- |
| R19 | `transportistas` (1) | `zonas_cobertura` (N) | `zonas_cobertura.id_transportista` | `usuarios` 1:1 `transportistas` 1:N `zonas_cobertura` |
| R21 | `publicaciones` (1) | `lotes_perecederos` (N) | `lotes_perecederos.id_publicacion` | `productos` 1:N `publicaciones` 1:N `lotes_perecederos` |

En el MER las rutas indirectas se dibujan con línea punteada y no como claves foráneas. El producto es la ficha del catálogo y la publicación es la oferta concreta de un productor; el lote pertenece a la oferta.

## Sección 3.2 · Normalización de `detalle_pedido` (2FN)

- Llave sustituta: `id_detalle` (PK).
- Llave candidata: `(id_pedido, id_publicacion)`, declarada como `UNIQUE` (`uq_detalle_pedido_publicacion`). Un pedido tiene una sola línea por publicación; si el comprador quiere más unidades, se cambia la cantidad de esa línea.
- Atributos no clave: `cantidad`, `precio_unitario`, `subtotal` y `stock_liberado`. Todos dependen de la llave completa. Ninguno depende solo de `id_pedido` (la fecha y el comprador están en `pedidos`) ni solo de `id_publicacion` (el productor y la descripción están en `publicaciones`). Por eso la tabla cumple la 2FN.
- `subtotal` es una columna generada (`cantidad × precio_unitario`). `precio_unitario` se guarda a propósito: es el precio pactado al comprar y no cambia si después cambia el precio de la publicación.

Ejemplos de JSONB en PostgreSQL: `productos.metadatos`, `transacciones_pago.metadatos_pasarela` y `sync_events.payload`. Los documentos de MongoDB (mensajes, notificaciones y eventos de sincronización) se describen en la sección 8.2 y no son ejemplos de JSONB.

## Sección 4 · Datos derivados: fuente y regla de mantenimiento

| Dato | Fuente | Regla |
| --- | --- | --- |
| Cobertura del transportista | `zonas_cobertura` | Única fuente. Se eliminó el JSONB `transportistas.zona_cobertura`. |
| `pedidos.total` | `detalle_pedido.subtotal` | Disparador `tg_recalcular_total_pedido` |
| `detalle_pedido.subtotal` | `cantidad × precio_unitario` | Columna generada |
| `inventario.stock_actual` | `movimientos_inventario` | Disparador `tg_aplicar_movimiento_inventario`; los movimientos no se editan ni se borran |
| `publicaciones.cantidad_disponible` | Reservas y cancelaciones | Saldo canónico de venta: reserva atómica al crear la línea y liberación al cancelar |
| `sync_version` | Cada actualización del registro | Disparador `fn_bump_sync_version` |
| `eventos_sincronizacion` (MongoDB) | `sync_events` (PostgreSQL) | `reconciliar-sync.sh` |

## Sección 4.2 · Diccionario de `usuarios`

| Concepto (MER) | Columna física | Tipo | Regla |
| --- | --- | --- | --- |
| Ubicación (`ubicacion_geo`) | `latitud`, `longitud` | NUMERIC(9,6) | Opcionales; índice `idx_usuarios_geo` para el mapa |
| Consentimiento de datos | `consentimiento_datos` | BOOLEAN | Obligatorio en TRUE (`chk_consentimiento`) |
| Fecha del consentimiento | `fecha_consentimiento` | TIMESTAMPTZ | La registra la aplicación al aceptar |
| Versión de la política | `version_politica_aceptada` | VARCHAR(10) | Versión aceptada por la persona |
| Consentimiento comercial | `consentimiento_marketing` | BOOLEAN | Opcional, FALSE por defecto |

Los cinco campos están dentro de `CREATE TABLE usuarios`; la sección 6.5 ya no lleva un `ALTER` aparte.

## Secciones 6.4 y 9.5 · Sincronización

- Publicación, lote y pedido: el cliente envía `uuid_local` y la versión (`sync_version`) que conoce. El servidor responde `APPLIED`, `DUPLICATE` (el uuid ya se procesó), `CONFLICT` (la versión cambió) o `NOT_FOUND` (registro ajeno o inexistente). El reloj del dispositivo no decide el orden.
- Inventario: se sincronizan movimientos (entrada, salida, ajuste) y no el saldo. El mismo `uuid_local` no se aplica dos veces.
- Orden de confirmación: PostgreSQL guarda el cambio y su evento en la misma transacción; después `reconciliar-sync.sh` copia el evento a `eventos_sincronizacion` en MongoDB. Si los motores no coinciden, manda PostgreSQL.

## Sección 8.2 · MongoDB

- `mensajes`: índice único `(conversacion_id, uuid_local)`; el mismo uuid puede repetirse en otra conversación.
- `conversaciones`: no guarda mensajes adentro; el validador rechaza el campo `mensajes`.
- `notificaciones`: índice TTL sobre `fecha_expiracion` (tipo `date`).
- `logs_actividad`: serie temporal con 365 días de retención. MongoDB no acepta validador en series temporales; la evidencia de auditoría está en `audit_events` (PostgreSQL), que no admite cambios ni borrados.

## Sección 10 · Respaldos y recuperación

- Respaldo diario de PostgreSQL (base y roles) y de MongoDB, con 30 días de retención y SHA-256.
- RPO 24 h y RTO 4 h. Simulacro en ambiente aislado: restauración de los dos motores, comparación de filas tabla por tabla y conciliación de eventos (ver el acta en el informe de cierre).
