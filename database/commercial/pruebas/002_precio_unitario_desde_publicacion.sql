-- =============================================================================
-- Prueba de la actualización 002 · E3(a): el precio de la línea lo fija el servidor
--
-- Falla sin la actualización 002 y pasa con ella. Todo corre dentro de una
-- transacción que termina en ROLLBACK, con datos ficticios.
--
-- Uso, desde la raíz del repositorio, sobre una base con la línea base y 001
-- (o con ejecutar.sh, que arma la base y corre todas las pruebas):
--   docker exec -i agroconnect-postgres psql -X -q -At -v ON_ERROR_STOP=1 \
--     -U agroconnect -d <base_de_pruebas> < database/commercial/pruebas/002_precio_unitario_desde_publicacion.sql
-- Cada resultado empieza por OK, FALLA o ERROR; las líneas con sangría informan.
-- =============================================================================
\pset tuples_only on
\pset format unaligned
\set VERBOSITY terse

BEGIN;

-- Ayudantes: viven en pg_temp y desaparecen con el ROLLBACK.
CREATE FUNCTION pg_temp.esperar(etiqueta text, consulta text, esperado numeric)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE n numeric;
BEGIN
  EXECUTE consulta INTO n;
  RETURN CASE WHEN n IS NOT DISTINCT FROM esperado THEN 'OK    ' ELSE 'FALLA ' END
         || etiqueta || ': ' || coalesce(n::text, 'NULL') || ' (esperado ' || esperado || ')';
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR ' || etiqueta || ' -> ' || SQLERRM;
END $$;

-- Ejecuta una sentencia que debería funcionar. Si falla, lo informa como ERROR y
-- la prueba sigue (la subtransacción de EXCEPTION deshace solo esa sentencia).
CREATE FUNCTION pg_temp.ejecutar(etiqueta text, sentencia text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sentencia;
  RETURN '   ejecutado: ' || etiqueta;
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR ' || etiqueta || ' -> ' || SQLERRM;
END $$;

-- La sentencia debe fallar y por el motivo indicado (SQLSTATE).
CREATE FUNCTION pg_temp.debe_fallar(etiqueta text, sentencia text, sqlstate_esperado text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sentencia;
  RAISE EXCEPTION 'aceptada' USING ERRCODE = 'AC999';
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE = 'AC999' THEN
    RETURN 'FALLA ' || etiqueta || ': la base aceptó la operación';
  END IF;
  IF SQLSTATE <> sqlstate_esperado THEN
    RETURN 'FALLA ' || etiqueta || ': falló por otro motivo (' || SQLSTATE || ') ' || SQLERRM;
  END IF;
  RETURN 'OK    ' || etiqueta || ' -> rechazado (' || SQLSTATE || '): ' || SQLERRM;
END $$;

-- Datos ficticios -------------------------------------------------------------
INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena,
                      consentimiento_datos, fecha_consentimiento, version_politica_aceptada)
SELECT r.id_rol, d.nombre, 'Ficticio', d.email, 'sin-hash-prueba', TRUE, now(), '1.0'
FROM (VALUES
  ('Productor',     'Productor', 'productor.e3a@prueba.local'),
  ('Comprador B2C', 'Comprador', 'comprador.e3a@prueba.local')
) AS d(rol, nombre, email)
JOIN roles r ON r.nombre_rol = d.rol;
SELECT id_usuario AS prod FROM usuarios WHERE email = 'productor.e3a@prueba.local' \gset
SELECT id_usuario AS comp FROM usuarios WHERE email = 'comprador.e3a@prueba.local' \gset

INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT id_categoria, 'Café ficticio E3a', 'kg' FROM categorias WHERE nombre_categoria = 'Café';
INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT id_categoria, 'Plátano ficticio E3a', 'kg' FROM categorias WHERE nombre_categoria = 'Plátano';
SELECT id_producto AS cafe    FROM productos WHERE nombre = 'Café ficticio E3a' \gset
SELECT id_producto AS platano FROM productos WHERE nombre = 'Plátano ficticio E3a' \gset

INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, descripcion) VALUES
  (:prod, :cafe,    18000, 100, 'E3a café'),
  (:prod, :platano,  2500, 100, 'E3a plátano');
SELECT id_publicacion AS pub_cafe    FROM publicaciones WHERE descripcion = 'E3a café' \gset
SELECT id_publicacion AS pub_platano FROM publicaciones WHERE descripcion = 'E3a plátano' \gset

INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES
  (:comp, 'E3A-001'), (:comp, 'E3A-002'), (:comp, 'E3A-003'), (:comp, 'E3A-004');
SELECT id_pedido AS ped1 FROM pedidos WHERE codigo_pedido = 'E3A-001' \gset
SELECT id_pedido AS ped2 FROM pedidos WHERE codigo_pedido = 'E3A-002' \gset
SELECT id_pedido AS ped3 FROM pedidos WHERE codigo_pedido = 'E3A-003' \gset
SELECT id_pedido AS ped4 FROM pedidos WHERE codigo_pedido = 'E3A-004' \gset

\echo
\echo '-- E3(a) · El comprador, con el rol real de la aplicación, no fija el precio'
SELECT '   publicado: café a ' || (SELECT precio FROM publicaciones WHERE id_publicacion = :pub_cafe)
       || ' y plátano a ' || (SELECT precio FROM publicaciones WHERE id_publicacion = :pub_platano);

SET LOCAL ROLE agroconnect_app;
SELECT '   sesión como comprador (id ' || set_config('app.current_user_id', :'comp', true) || ')';

SELECT pg_temp.ejecutar('el comprador agrega 3 kg de café con precio 1',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario) VALUES (%s, %s, 3, 1)', :ped1, :pub_cafe));
SELECT pg_temp.esperar('línea con precio 1: queda el precio publicado',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped1), 18000);
SELECT pg_temp.esperar('el subtotal sale del precio publicado (3 x 18.000)',
  format('SELECT subtotal FROM detalle_pedido WHERE id_pedido = %s', :ped1), 54000);
SELECT pg_temp.esperar('el total del pedido sale del precio publicado',
  format('SELECT total FROM pedidos WHERE id_pedido = %s', :ped1), 54000);

SELECT pg_temp.ejecutar('el comprador agrega 2 kg de café con precio negativo',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario) VALUES (%s, %s, 2, -5000)', :ped2, :pub_cafe));
SELECT pg_temp.esperar('línea con precio negativo: queda el precio publicado',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped2), 18000);
SELECT pg_temp.esperar('el total del pedido no queda negativo (2 x 18.000)',
  format('SELECT total FROM pedidos WHERE id_pedido = %s', :ped2), 36000);

SELECT pg_temp.ejecutar('el comprador agrega 4 kg de plátano sin mandar precio',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (%s, %s, 4)', :ped3, :pub_platano));
SELECT pg_temp.esperar('línea sin precio: se completa con el publicado',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped3), 2500);

SELECT pg_temp.debe_fallar('línea sobre una publicación que no existe',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario) VALUES (%s, 999999999, 1, 10)', :ped4),
  '23503');

-- Esto no cambia con la corrección: el comprador no tiene política de UPDATE sobre las líneas.
SELECT pg_temp.esperar('el comprador no modifica el precio de una línea ya creada (filas afectadas)',
  format('WITH u AS (UPDATE detalle_pedido SET precio_unitario = 7 WHERE id_pedido = %s RETURNING 1) SELECT count(*) FROM u', :ped1), 0);
RESET ROLE;

\echo
\echo '-- E3(a) · El precio pactado es una instantánea: los cambios posteriores no lo reescriben'
UPDATE publicaciones SET precio = 20000 WHERE id_publicacion = :pub_cafe;
SELECT pg_temp.esperar('el productor sube el café a 20.000',
  format('SELECT precio FROM publicaciones WHERE id_publicacion = %s', :pub_cafe), 20000);
SELECT pg_temp.esperar('la línea ya creada conserva 18.000',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped1), 18000);

SET LOCAL ROLE agroconnect_app;
SELECT '   sesión como comprador (id ' || set_config('app.current_user_id', :'comp', true) || ')';
SELECT pg_temp.ejecutar('el comprador agrega 1 kg de café y manda el precio anterior (18.000)',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario) VALUES (%s, %s, 1, 18000)', :ped4, :pub_cafe));
RESET ROLE;
SELECT pg_temp.esperar('una línea nueva toma el precio vigente (20.000), no el que manda el cliente',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped4), 20000);

\echo
\echo '-- E3(a) · Quien actualiza una línea (administración) tampoco reescribe el precio pactado'
SET LOCAL ROLE agroconnect_admin;
SELECT pg_temp.ejecutar('administración pone precio 1 a la línea del pedido E3A-001',
  format('UPDATE detalle_pedido SET precio_unitario = 1 WHERE id_pedido = %s', :ped1));
SELECT pg_temp.esperar('UPDATE del precio: queda el pactado (18.000)',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped1), 18000);
SELECT pg_temp.ejecutar('administración cambia la cantidad de esa línea a 5',
  format('UPDATE detalle_pedido SET cantidad = 5 WHERE id_pedido = %s', :ped1));
SELECT pg_temp.esperar('UPDATE de la cantidad: el precio pactado no pasa al vigente (20.000)',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped1), 18000);
SELECT pg_temp.esperar('UPDATE de la cantidad: el total sigue al cambio (5 x 18.000)',
  format('SELECT total FROM pedidos WHERE id_pedido = %s', :ped1), 90000);
SELECT pg_temp.ejecutar('administración nombra la misma publicación y manda precio 1',
  format('UPDATE detalle_pedido SET id_publicacion = %s, precio_unitario = 1 WHERE id_pedido = %s', :pub_platano, :ped3));
SELECT pg_temp.esperar('misma publicación y otro precio: queda el pactado (2.500)',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped3), 2500);
SELECT pg_temp.ejecutar('administración pasa la línea del pedido E3A-004 a otra publicación',
  format('UPDATE detalle_pedido SET id_publicacion = %s, precio_unitario = 1 WHERE id_pedido = %s', :pub_platano, :ped4));
SELECT pg_temp.esperar('al cambiar de publicación toma el precio de la nueva (2.500)',
  format('SELECT precio_unitario FROM detalle_pedido WHERE id_pedido = %s', :ped4), 2500);
RESET ROLE;

\echo
\echo '-- E3(a) · El disparador está instalado con permisos del dueño y search_path fijo'
SELECT pg_temp.esperar('fn_fijar_precio_detalle es SECURITY DEFINER',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'fn_fijar_precio_detalle' AND prosecdef$q$, 1);
SELECT pg_temp.esperar('fn_fijar_precio_detalle fija search_path = public, pg_temp',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'fn_fijar_precio_detalle'
     AND proconfig @> ARRAY['search_path=public, pg_temp']$q$, 1);
SELECT pg_temp.esperar('tg_fijar_precio_detalle es BEFORE INSERT OR UPDATE OF precio_unitario, cantidad, id_publicacion',
  $q$SELECT count(*) FROM pg_trigger t
     WHERE t.tgname = 'tg_fijar_precio_detalle' AND t.tgrelid = 'detalle_pedido'::regclass AND NOT t.tgisinternal
       AND pg_get_triggerdef(t.oid) ~ 'BEFORE INSERT OR UPDATE OF .*precio_unitario'
       AND pg_get_triggerdef(t.oid) ~ 'BEFORE INSERT OR UPDATE OF .*cantidad'
       AND pg_get_triggerdef(t.oid) ~ 'BEFORE INSERT OR UPDATE OF .*id_publicacion'$q$, 1);
SELECT pg_temp.esperar('la actualización 002 quedó registrada en esquema_version',
  'SELECT count(*) FROM esquema_version WHERE version = 2', 1);

ROLLBACK;
