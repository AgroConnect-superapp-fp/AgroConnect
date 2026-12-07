-- B12: constancia de la autorización de tratamiento de datos (Ley 1581 de 2012).
--
-- `users.acepta_tratamiento_datos` es un booleano: prueba que la persona aceptó,
-- pero no CUÁNDO ni QUÉ versión del texto. Se agregan dos columnas:
--   consentimiento_version  versión del texto que aceptó (texto)
--   consentimiento_en       instante de la aceptación (timestamptz)
--
-- Filas existentes: version 'v0-sin-registro' (no se sabe qué versión aceptaron) y
-- fecha = `fecha_registro` (el instante en que se creó la cuenta y se aceptó el
-- formulario). Las cuentas creadas fuera del formulario (seed, administradores)
-- reciben el mismo valor por defecto: no hubo pantalla de consentimiento.
--
-- El registro por la API escribe la versión vigente (constante del servidor) y el
-- instante de la aceptación; este archivo NO define el texto de la política ni su
-- contenido.
--
-- Dos detalles de la conversión de la fecha:
--   - `ADD COLUMN ... DEFAULT CURRENT_TIMESTAMP` deja TODAS las filas con la hora de
--     la migración (el valor por defecto se evalúa una vez), así que se reescribe
--     con la fecha de registro de cada cuenta.
--   - `fecha_registro` es `timestamp` (UTC sin zona) hasta que se aplique
--     `convert_timestamps_to_timestamptz`, y `timestamptz` después. Se mira el tipo
--     real de la columna: para `timestamp` se declara que es UTC
--     (`AT TIME ZONE 'UTC'`, igual que esa migración); para `timestamptz` se copia
--     tal cual. Así el resultado no depende del orden en que se apliquen ni de la
--     zona horaria de la sesión.
--
-- Solo agrega columnas con valor por defecto y reescribe un campo nuevo: no puede
-- fallar con datos existentes.
--
-- Propuesta, NO implementada (decisión de producto): la baja o anonimización de
-- usuarios. Hoy `products.owner` y `products.contact` son texto libre que persiste
-- al borrar la cuenta y no existe un flujo de baja. Habría que decidir qué se
-- conserva (auditoría, pedidos), qué se anonimiza y en qué plazo.

ALTER TABLE "users"
    ADD COLUMN "consentimiento_version" TEXT NOT NULL DEFAULT 'v0-sin-registro',
    ADD COLUMN "consentimiento_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

DO $$
DECLARE
    registered_type text;
BEGIN
    SELECT data_type
    INTO registered_type
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'users'
      AND column_name = 'fecha_registro';

    IF registered_type = 'timestamp without time zone' THEN
        UPDATE "users" SET "consentimiento_en" = "fecha_registro" AT TIME ZONE 'UTC';
    ELSE
        UPDATE "users" SET "consentimiento_en" = "fecha_registro";
    END IF;
END
$$;
