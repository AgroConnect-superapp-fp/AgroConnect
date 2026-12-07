-- E6: la caja de Colombia también en las ubicaciones que aún no la exigían.
--
-- Estado anterior:
--   - producer_profiles.coordenadas (geography Point): sin CHECK. El contrato
--     de registro admite latitud ±90 y longitud ±180.
--   - products.lat / products.lng: solo el rango global de
--     products_coordinates_check (±90 / ±180).
--   - plots: plots_centroid_colombia_check valida el CENTROIDE, no el polígono:
--     una parcela larga puede tener el centroide dentro y vértices fuera.
--
-- Caja de Colombia (SPEC): latitud -4.2 a 13.3, longitud -79 a -66.8, SRID 4326.
-- Se usa ST_MakeEnvelope(-79, -4.2, -66.8, 13.3, 4326) con ST_Covers para las
-- columnas geography/geometry y BETWEEN para lat/lng. ST_Covers y no ST_Within:
-- el borde de la caja cuenta como dentro, igual que BETWEEN y que la validación
-- de la API (>= y <=); ST_Within rechazaría un punto justo sobre el borde.
--
-- NOT VALID: cada restricción se aplica a toda fila nueva y a cada UPDATE, pero
-- no revisa las filas que ya existen, así que la migración no puede fallar por
-- datos viejos. El CHECK se evalúa sobre la fila nueva completa: una fila
-- antigua fuera de Colombia no se podrá modificar (tampoco otro campo suyo)
-- hasta que se corrija su ubicación.
--
-- Validar las filas existentes cuando se hayan corregido (no bloquea lecturas
-- ni escrituras; toma SHARE UPDATE EXCLUSIVE):
--   Filas que hoy incumplen:
--     SELECT id FROM producer_profiles
--      WHERE coordenadas IS NOT NULL
--        AND NOT ST_Covers(ST_MakeEnvelope(-79, -4.2, -66.8, 13.3, 4326), coordenadas::geometry);
--     SELECT id FROM products
--      WHERE NOT (lat BETWEEN -4.2 AND 13.3 AND lng BETWEEN -79 AND -66.8);
--     SELECT id FROM plots
--      WHERE geom IS NOT NULL
--        AND NOT ST_Covers(ST_MakeEnvelope(-79, -4.2, -66.8, 13.3, 4326), geom);
--   Después:
--     ALTER TABLE producer_profiles VALIDATE CONSTRAINT producer_profiles_coordenadas_colombia_check;
--     ALTER TABLE products VALIDATE CONSTRAINT products_coordinates_colombia_check;
--     ALTER TABLE plots VALIDATE CONSTRAINT plots_geom_colombia_check;

ALTER TABLE "producer_profiles"
    ADD CONSTRAINT "producer_profiles_coordenadas_colombia_check"
    CHECK (
        "coordenadas" IS NULL
        OR ST_Covers(
            ST_MakeEnvelope(-79, -4.2, -66.8, 13.3, 4326),
            "coordenadas"::geometry
        )
    ) NOT VALID;

ALTER TABLE "products"
    ADD CONSTRAINT "products_coordinates_colombia_check"
    CHECK (
        "lat" BETWEEN -4.2 AND 13.3
        AND "lng" BETWEEN -79 AND -66.8
    ) NOT VALID;

ALTER TABLE "plots"
    ADD CONSTRAINT "plots_geom_colombia_check"
    CHECK (
        "geom" IS NULL
        OR ST_Covers(
            ST_MakeEnvelope(-79, -4.2, -66.8, 13.3, 4326),
            "geom"
        )
    ) NOT VALID;
