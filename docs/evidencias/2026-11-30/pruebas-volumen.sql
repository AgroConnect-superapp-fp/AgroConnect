-- H11 · Carga del volumen esperado para el primer año y medición ANTES de la
-- actualización 001 (índices de la línea base).
-- Supuestos de carga: 2.000 productores con 20 publicaciones cada uno, 8.000
-- compradores, 150.000 pedidos (el 10 % de los compradores hace casi la mitad),
-- 80.000 lotes y 300 operadores logísticos con 5 zonas de cobertura.
-- Meta acordada para el MVP comercial: p95 <= 50 ms en cada consulta prioritaria.

\pset tuples_only on
\pset format unaligned
\set VERBOSITY terse

CREATE SCHEMA verificacion;

-- Corre la consulta 30 veces y devuelve el plan usado, p50 y p95.
CREATE FUNCTION verificacion.medir(etiqueta text, consulta text, veces int DEFAULT 30)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  t0 timestamptz;
  tiempos float8[] := '{}';
  linea text;
  nodos text[] := '{}';
  p50 float8;
  p95 float8;
BEGIN
  FOR linea IN EXECUTE 'EXPLAIN (COSTS OFF) ' || consulta LOOP
    IF linea ~ 'Scan' AND cardinality(nodos) < 2 THEN
      nodos := nodos || trim(regexp_replace(linea, '^[ ]*(->)?[ ]*', ''));
    END IF;
  END LOOP;
  FOR i IN 1..veces LOOP
    t0 := clock_timestamp();
    EXECUTE consulta;
    tiempos := tiempos || (extract(epoch FROM clock_timestamp() - t0) * 1000);
  END LOOP;
  SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY x), percentile_cont(0.95) WITHIN GROUP (ORDER BY x)
  INTO p50, p95 FROM unnest(tiempos) AS x;
  RETURN CASE WHEN p95 <= 50 THEN 'OK    ' ELSE 'FALLA ' END || etiqueta
         || ' · p50 ' || to_char(p50, 'FM990.000') || ' ms · p95 ' || to_char(p95, 'FM990.000') || ' ms'
         || E'\n         plan: ' || array_to_string(nodos, ' + ');
END $$;

-- Mide cuánto tarda insertar n publicaciones (se deshace al final).
CREATE FUNCTION verificacion.medir_insercion(n int)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  t0 timestamptz;
  ms numeric;
BEGIN
  t0 := clock_timestamp();
  BEGIN
    INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible)
    SELECT (SELECT min(id_usuario) FROM usuarios), (SELECT min(id_producto) FROM productos), 1000, 10
    FROM generate_series(1, n);
    ms := round((extract(epoch FROM clock_timestamp() - t0) * 1000)::numeric, 1);
    RAISE EXCEPTION 'deshacer';
  EXCEPTION WHEN raise_exception THEN
    RETURN '   insertar ' || n || ' publicaciones: ' || ms || ' ms';
  END;
END $$;

SELECT setseed(0.42);

-- Usuarios --------------------------------------------------------------------
INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena, consentimiento_datos)
SELECT (SELECT id_rol FROM roles WHERE nombre_rol = 'Productor'), 'Productor', g::text,
       'prod-' || g || '@volumen.local', 'x', TRUE
FROM generate_series(1, 2000) AS g;
-- Las fincas quedan repartidas en el Eje Cafetero (latitud 4,0 a 5,5; longitud -76,2 a -75,2).
UPDATE usuarios SET latitud = round((4.0 + 1.5 * random())::numeric, 6), longitud = round((-76.2 + random())::numeric, 6)
WHERE email LIKE 'prod-%';
INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena, consentimiento_datos)
SELECT (SELECT id_rol FROM roles WHERE nombre_rol = CASE WHEN g % 4 = 0 THEN 'Comprador B2B' ELSE 'Comprador B2C' END),
       'Comprador', g::text, 'comp-' || g || '@volumen.local', 'x', TRUE
FROM generate_series(1, 8000) AS g;
INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena, consentimiento_datos)
SELECT (SELECT id_rol FROM roles WHERE nombre_rol = 'Operador Logístico'), 'Operador', g::text,
       'oper-' || g || '@volumen.local', 'x', TRUE
FROM generate_series(1, 300) AS g;

INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT 1 + (g % 8), 'Producto ' || g, 'kg' FROM generate_series(1, 40) AS g;

CREATE TEMP TABLE ids AS
SELECT (SELECT array_agg(id_usuario ORDER BY id_usuario) FROM usuarios WHERE email LIKE 'prod-%') AS productores,
       (SELECT array_agg(id_usuario ORDER BY id_usuario) FROM usuarios WHERE email LIKE 'comp-%') AS compradores,
       (SELECT array_agg(id_usuario ORDER BY id_usuario) FROM usuarios WHERE email LIKE 'oper-%') AS operadores,
       (SELECT array_agg(id_producto ORDER BY id_producto) FROM productos) AS productos;

-- Publicaciones, pedidos y lotes ----------------------------------------------
INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, estado, fecha_publicacion)
SELECT ids.productores[1 + (g % 2000)], ids.productos[1 + ((g * 7) % 40)], 1000 + (g % 50000), 100,
       (CASE WHEN g % 100 < 90 THEN 'activo' WHEN g % 100 < 97 THEN 'pausado' ELSE 'agotado' END)::estado_publicacion_enum,
       now() - make_interval(mins => (g * 13) % 525600)
FROM generate_series(1, 40000) AS g, ids;

-- El historial se carga con estados finales; la regla de ítems se apaga solo durante la carga.
ALTER TABLE pedidos DISABLE TRIGGER tg_validar_pedido_con_items;
INSERT INTO pedidos (id_comprador, codigo_pedido, estado, fecha_pedido)
SELECT ids.compradores[1 + floor(8000 * power(random(), 3))::int], 'V' || g,
       (CASE WHEN g % 100 < 20 THEN 'pendiente' WHEN g % 100 < 35 THEN 'aceptado'
             WHEN g % 100 < 45 THEN 'enviado' WHEN g % 100 < 95 THEN 'entregado' ELSE 'cancelado' END)::estado_pedido_enum,
       now() - make_interval(mins => (g * 7) % 525600)
FROM generate_series(1, 150000) AS g, ids;
ALTER TABLE pedidos ENABLE TRIGGER tg_validar_pedido_con_items;

CREATE TEMP TABLE pubs AS SELECT array_agg(id_publicacion ORDER BY id_publicacion) AS ids FROM publicaciones;
ALTER TABLE lotes_perecederos DISABLE TRIGGER tg_alertas_vencimiento;
INSERT INTO lotes_perecederos (id_publicacion, codigo_lote, fecha_cosecha, fecha_vencimiento,
                               vida_util_dias, cantidad_inicial, cantidad_disponible)
SELECT pubs.ids[1 + (g % 40000)], 'VL-' || g, current_date - 10, current_date + 1 + (g % 90), 30, 100, 100
FROM generate_series(1, 80000) AS g, pubs;
ALTER TABLE lotes_perecederos ENABLE TRIGGER tg_alertas_vencimiento;

INSERT INTO transportistas (id_usuario, vehiculo, capacidad_kg)
SELECT unnest(operadores), 'Camión', 3000 FROM ids;
INSERT INTO zonas_cobertura (id_transportista, nombre_zona, departamento, poligono_cobertura, radio_km)
SELECT t.id_transportista, 'Zona ' || z, 'Quindío',
       ST_Buffer(ST_SetSRID(ST_MakePoint(-76.2 + random(), 4.0 + 1.5 * random()), 4326)::geography,
                 5000 + 25000 * random())::geography,
       5 + 25 * random()
FROM transportistas t, generate_series(1, 5) AS z;

ANALYZE;

-- Parámetros de las consultas: los casos más pesados de cada tipo.
CREATE TABLE verificacion.parametros AS
SELECT (SELECT id_producto FROM publicaciones WHERE estado = 'activo' GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) AS producto,
       (SELECT ids.productores[1] FROM ids) AS productor,
       (SELECT id_comprador FROM pedidos GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) AS comprador,
       (SELECT id_publicacion FROM lotes_perecederos GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) AS publicacion;

SELECT '   volumen: ' || (SELECT count(*) FROM usuarios) || ' usuarios, '
       || (SELECT count(*) FROM publicaciones) || ' publicaciones, '
       || (SELECT count(*) FROM pedidos) || ' pedidos, '
       || (SELECT count(*) FROM lotes_perecederos) || ' lotes, '
       || (SELECT count(*) FROM zonas_cobertura) || ' zonas de cobertura';
SELECT '   el comprador con más pedidos tiene ' || count(*) || ' (para Q3 y Q4)'
FROM pedidos WHERE id_comprador = (SELECT comprador FROM verificacion.parametros);

-- Consultas prioritarias (las mismas se repiten después de la actualización).
CREATE TABLE verificacion.consultas (orden int, etiqueta text, sql text);
INSERT INTO verificacion.consultas
SELECT 1, 'Q1 catálogo: publicaciones activas de un producto', format(
  $q$SELECT id_publicacion, precio FROM publicaciones WHERE estado = 'activo' AND id_producto = %s
     ORDER BY fecha_publicacion DESC LIMIT 20$q$, producto) FROM verificacion.parametros
UNION ALL
SELECT 2, 'Q2 panel del productor: sus publicaciones activas', format(
  $q$SELECT id_publicacion, precio FROM publicaciones WHERE id_usuario = %s AND estado = 'activo'
     ORDER BY fecha_publicacion DESC LIMIT 20$q$, productor) FROM verificacion.parametros
UNION ALL
SELECT 3, 'Q3 historial de pedidos de un comprador', format(
  $q$SELECT id_pedido, estado, total FROM pedidos WHERE id_comprador = %s
     ORDER BY fecha_pedido DESC LIMIT 20$q$, comprador) FROM verificacion.parametros
UNION ALL
SELECT 4, 'Q4 pedidos pendientes de un comprador', format(
  $q$SELECT id_pedido, total FROM pedidos WHERE id_comprador = %s AND estado = 'pendiente'
     ORDER BY fecha_pedido DESC LIMIT 20$q$, comprador) FROM verificacion.parametros
UNION ALL
SELECT 5, 'Q5 lotes de una publicación por fecha de vencimiento', format(
  $q$SELECT id_lote, fecha_vencimiento FROM lotes_perecederos WHERE id_publicacion = %s
     ORDER BY fecha_vencimiento LIMIT 20$q$, publicacion) FROM verificacion.parametros
UNION ALL
SELECT 6, 'Q6 cobertura: zonas que atienden un punto de Armenia',
  $q$SELECT id_zona, id_transportista FROM zonas_cobertura
     WHERE activa AND ST_Covers(poligono_cobertura, 'SRID=4326;POINT(-75.6811 4.5339)'::geography)$q$
UNION ALL
SELECT 7, 'Q7 mapa: productores dentro de un recuadro cerca de Armenia',
  $q$SELECT id_usuario, latitud, longitud FROM usuarios
     WHERE latitud BETWEEN 4.50 AND 4.58 AND longitud BETWEEN -75.75 AND -75.62 LIMIT 50$q$
UNION ALL
SELECT 8, 'Q8 cola de despacho: pedidos aceptados más antiguos',
  $q$SELECT id_pedido, fecha_pedido FROM pedidos WHERE estado = 'aceptado'
     ORDER BY fecha_pedido LIMIT 50$q$;

\echo
\echo '-- H11 · ANTES: índices de la línea base'
SELECT verificacion.medir(etiqueta, sql) FROM verificacion.consultas ORDER BY orden;
SELECT verificacion.medir_insercion(5000);
