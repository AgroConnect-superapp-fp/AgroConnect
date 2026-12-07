-- E8: índices trigram para la búsqueda de productos.
--
-- `GET /products?search=` filtra con
--   name ILIKE '%x%' OR owner ILIKE '%x%' OR municipality ILIKE '%x%' OR department ILIKE '%x%'
-- (Prisma `contains` con `mode: 'insensitive'`). Un patrón con comodín al inicio
-- no puede usar un índice btree, así que cada búsqueda recorría la tabla
-- completa. Un índice GIN con `gin_trgm_ops` (extensión pg_trgm) sí acelera
-- `LIKE` e `ILIKE '%x%'`. Los cuatro predicados van unidos por OR: PostgreSQL
-- solo combina los índices (BitmapOr) si CADA columna tiene el suyo.
--
-- Privilegios de `CREATE EXTENSION`: pg_trgm es una extensión «de confianza»
-- desde PostgreSQL 13 (`trusted = true` en `pg_available_extension_versions`),
-- de modo que la instala cualquier rol con CREATE sobre la base de datos; no
-- exige superusuario. Si la plataforma restringiera `CREATE EXTENSION`, pide al
-- administrador `CREATE EXTENSION pg_trgm;` una vez y vuelve a correr la
-- migración: todo lo demás usa IF NOT EXISTS.
--
-- Dónde queda la clase de operadores: en el schema de la extensión, que puede no
-- estar en el `search_path` de la migración (por ejemplo `extensions` en
-- Supabase, o `public` cuando la app usa `DATABASE_SCHEMA=agroconnect`). Por eso
-- el índice se crea con SQL dinámico que consulta ese schema en lugar de
-- suponer `gin_trgm_ops` sin calificar.
--
-- Límites: un patrón de menos de 3 caracteres no puede usar el índice (el
-- planificador recorre la tabla). Con las filas actuales el planificador puede
-- preferir el recorrido secuencial; el índice empieza a importar al crecer el
-- catálogo. CREATE INDEX (no CONCURRENTLY: Prisma ejecuta cada migración en una
-- transacción) bloquea las escrituras de `products` mientras se construye.
--
-- No cambia filas ni restricciones: no puede fallar con datos existentes.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$
DECLARE
    trgm_schema text;
    target record;
BEGIN
    SELECT n.nspname
    INTO trgm_schema
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pg_trgm';

    IF trgm_schema IS NULL THEN
        RAISE EXCEPTION 'La extensión pg_trgm no está instalada: ejecuta CREATE EXTENSION pg_trgm con un rol autorizado y repite la migración';
    END IF;

    FOR target IN
        SELECT index_name, column_name
        FROM (VALUES
            ('products_name_trgm_idx', 'name'),
            ('products_owner_trgm_idx', 'owner'),
            ('products_municipality_trgm_idx', 'municipality'),
            ('products_department_trgm_idx', 'department')
        ) AS indexes(index_name, column_name)
    LOOP
        EXECUTE format(
            'CREATE INDEX IF NOT EXISTS %I ON %I USING gin (%I %I.gin_trgm_ops)',
            target.index_name,
            'products',
            target.column_name,
            trgm_schema
        );
    END LOOP;
END
$$;
