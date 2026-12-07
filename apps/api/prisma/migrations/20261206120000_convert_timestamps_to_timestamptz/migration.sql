-- E5: las 17 columnas `timestamp` sin zona pasan a `timestamptz(3)`.
--
-- Las tablas de la aplicación guardaban sus instantes en `TIMESTAMP(3)` (sin
-- zona) y solo `audit_events.occurred_at` usaba `TIMESTAMPTZ`. Con `timestamp`,
-- `CURRENT_TIMESTAMP` y `NOW()` guardan la hora local de la sesión y la fila
-- no dice a qué zona pertenece; con `timestamptz` el valor es siempre un
-- instante absoluto y la zona de la sesión solo afecta a cómo se muestra.
--
-- Tablas y columnas (6 tablas, 17 columnas):
--   users                     fecha_registro, actualizado_en, correo_verificado_en
--   refresh_tokens            expira_en, rotated_at, creado_en
--   password_reset_tokens     expira_en, usado_en, creado_en
--   email_verification_tokens expira_en, usado_en, creado_en
--   products                  created_at, updated_at
--   plots                     created_at, updated_at, deleted_at
-- (`transporter_profiles.soat_vence` y `licencia_vence` son `DATE`: no cambian.)
--
-- Por qué `USING <col> AT TIME ZONE 'UTC'`: todas las filas existentes se
-- escribieron en UTC.
--   - Prisma con `@prisma/adapter-pg` escribe cada `Date` como texto UTC sin
--     zona (`formatDateTime` usa getUTC*) y lee cada `timestamp` como UTC
--     (`normalize_timestamp` agrega `+00:00`).
--   - Los valores por defecto del servidor (`CURRENT_TIMESTAMP`, `NOW()`; solo
--     el SQL crudo de `plots` y el seed los usan) guardan la hora de la sesión,
--     y nada en el repositorio fija una zona de sesión: es la del servidor
--     (`Etc/UTC` en la imagen `postgis/postgis` del proyecto).
-- La expresión no depende de la zona de la sesión que aplica la migración.
--
-- Antes de aplicarla en un entorno nuevo, comprueba que `SHOW timezone` sea UTC.
-- Si el servidor usara otra zona, las filas de `plots` creadas con el valor por
-- defecto estarían en hora local y habría que corregirlas aparte.
--
-- Efectos:
--   - El valor por defecto `CURRENT_TIMESTAMP` y los índices se conservan (los
--     índices se reconstruyen).
--   - ALTER ... TYPE reescribe cada tabla y la bloquea (ACCESS EXCLUSIVE) lo
--     que dura la reescritura: milisegundos con las cantidades actuales. Se
--     hace una sola sentencia por tabla para reescribirla una vez.
--   - Los triggers de `plots` dependen de `geom`, no de estas columnas, y las
--     restricciones CHECK no las usan: nada más cambia.
--   - Reversa manual (si hiciera falta): `ALTER COLUMN c TYPE timestamp(3)
--     USING c AT TIME ZONE 'UTC'`, columna por columna.
--
-- Requisito de ejecución: la sesión de la API debe estar en UTC. El adaptador
-- de Prisma lee y escribe `timestamptz` como UTC sin zona y reemplaza el
-- desfase del texto por `+00:00`; con otra zona de sesión los instantes se
-- desplazarían. `audit_events.occurred_at` ya dependía de lo mismo.
--
-- Espera máxima por los bloqueos: cada ALTER pide ACCESS EXCLUSIVE sobre su
-- tabla y, mientras espera, las consultas nuevas sobre esa tabla hacen cola
-- detrás de él. Sin límite, una transacción larga abierta en la base (un
-- reporte, una sesión olvidada) congelaría la API hasta que terminara. Con
-- `lock_timeout` de 5 s la migración falla rápido en lugar de esperar para
-- siempre y se reintenta cuando haya calma.
--   - `prisma migrate deploy` no ejecuta este archivo dentro de una transacción:
--     aplica cada sentencia por separado en la misma sesión y cada una se
--     confirma sola (comprobado con sondas; un archivo con un bloque `DO $$` sí
--     se ejecuta entero, y este no lo tiene). Por eso se usa `SET` de sesión con
--     su `RESET` al final y no `SET LOCAL`, que fuera de una transacción no
--     tendría efecto. Si se agregara un bloque `DO $$` al archivo, el
--     comportamiento cambia: vuelve a comprobarlo.
--   - Como cada ALTER se confirma solo, un fallo por `lock_timeout` deja
--     convertidas las tablas anteriores a la que falló. Para reintentar:
--     `prisma migrate resolve --rolled-back 20261206120000_convert_timestamps_to_timestamptz`
--     y `prisma migrate deploy`, con la sesión en UTC (el requisito de arriba).
--     Volver a convertir una columna que ya es `timestamptz` no cambia el
--     instante con la sesión en UTC, así que el reintento es seguro.

SET lock_timeout = '5s';

ALTER TABLE "users"
    ALTER COLUMN "fecha_registro" TYPE TIMESTAMPTZ(3) USING "fecha_registro" AT TIME ZONE 'UTC',
    ALTER COLUMN "actualizado_en" TYPE TIMESTAMPTZ(3) USING "actualizado_en" AT TIME ZONE 'UTC',
    ALTER COLUMN "correo_verificado_en" TYPE TIMESTAMPTZ(3) USING "correo_verificado_en" AT TIME ZONE 'UTC';

ALTER TABLE "refresh_tokens"
    ALTER COLUMN "expira_en" TYPE TIMESTAMPTZ(3) USING "expira_en" AT TIME ZONE 'UTC',
    ALTER COLUMN "rotated_at" TYPE TIMESTAMPTZ(3) USING "rotated_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "creado_en" TYPE TIMESTAMPTZ(3) USING "creado_en" AT TIME ZONE 'UTC';

ALTER TABLE "password_reset_tokens"
    ALTER COLUMN "expira_en" TYPE TIMESTAMPTZ(3) USING "expira_en" AT TIME ZONE 'UTC',
    ALTER COLUMN "usado_en" TYPE TIMESTAMPTZ(3) USING "usado_en" AT TIME ZONE 'UTC',
    ALTER COLUMN "creado_en" TYPE TIMESTAMPTZ(3) USING "creado_en" AT TIME ZONE 'UTC';

ALTER TABLE "email_verification_tokens"
    ALTER COLUMN "expira_en" TYPE TIMESTAMPTZ(3) USING "expira_en" AT TIME ZONE 'UTC',
    ALTER COLUMN "usado_en" TYPE TIMESTAMPTZ(3) USING "usado_en" AT TIME ZONE 'UTC',
    ALTER COLUMN "creado_en" TYPE TIMESTAMPTZ(3) USING "creado_en" AT TIME ZONE 'UTC';

ALTER TABLE "products"
    ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

ALTER TABLE "plots"
    ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "deleted_at" TYPE TIMESTAMPTZ(3) USING "deleted_at" AT TIME ZONE 'UTC';

RESET lock_timeout;
