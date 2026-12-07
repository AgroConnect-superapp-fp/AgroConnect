-- =============================================================================
-- Prueba de la actualización 006 · sincronización de pedidos sin líneas
--
-- Falla sin la actualización 006 y pasa con ella. Todo corre dentro de una
-- transacción que termina en ROLLBACK, con datos ficticios.
--
-- El hallazgo: apply_entity_sync aplicaba pendiente -> aceptado sobre un pedido sin
-- líneas, y tg_validar_pedido_con_items lanzaba la excepción DENTRO de la función.
-- PostgreSQL deshacía también el evento recién guardado y el cliente reintentaba sin
-- fin con el mismo uuid_local, en lugar de recibir un código.
--
-- Uso, desde la raíz del repositorio, sobre una base con la línea base y las
-- actualizaciones 001 a 005 (o con ejecutar.sh, que arma la base y corre todo):
--   docker exec -i agroconnect-postgres psql -X -q -At -v ON_ERROR_STOP=1 \
--     -U agroconnect -d <base_de_pruebas> < database/commercial/pruebas/006_sincronizacion_de_pedidos_sin_lineas.sql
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

CREATE FUNCTION pg_temp.esperar_texto(etiqueta text, consulta text, esperado text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE t text;
BEGIN
  EXECUTE consulta INTO t;
  RETURN CASE WHEN t IS NOT DISTINCT FROM esperado THEN 'OK    ' ELSE 'FALLA ' END
         || etiqueta || ': ' || coalesce(t, 'NULL') || ' (esperado ' || coalesce(esperado, 'NULL') || ')';
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR ' || etiqueta || ' -> ' || SQLERRM;
END $$;

-- Ejecuta una sentencia que debería funcionar. Si falla, lo informa como ERROR y
-- la prueba sigue (la subtransacción de EXCEPTION deshace solo esa sentencia).
CREATE FUNCTION pg_temp.debe_funcionar(etiqueta text, sentencia text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sentencia;
  RETURN 'OK    ' || etiqueta;
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR ' || etiqueta || ' -> ' || SQLERRM;
END $$;

-- Datos ficticios -------------------------------------------------------------
INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena,
                      consentimiento_datos, fecha_consentimiento, version_politica_aceptada)
SELECT r.id_rol, d.nombre, 'Ficticio', d.email, 'sin-hash-prueba', TRUE, now(), '1.0'
FROM (VALUES
  ('Productor',     'Productor', 'productor.act6@prueba.local'),
  ('Comprador B2C', 'Comprador', 'comprador.act6@prueba.local')
) AS d(rol, nombre, email)
JOIN roles r ON r.nombre_rol = d.rol;
SELECT id_usuario AS prod FROM usuarios WHERE email = 'productor.act6@prueba.local' \gset
SELECT id_usuario AS comp FROM usuarios WHERE email = 'comprador.act6@prueba.local' \gset

INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT id_categoria, 'Café ficticio act. 006', 'kg' FROM categorias WHERE nombre_categoria = 'Café';
SELECT id_producto AS cafe FROM productos WHERE nombre = 'Café ficticio act. 006' \gset
INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, descripcion)
VALUES (:prod, :cafe, 18000, 100, 'act6 publicación');
SELECT id_publicacion AS pub FROM publicaciones WHERE descripcion = 'act6 publicación' \gset

INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES
  (:comp, 'ACT6-VACIO'), (:comp, 'ACT6-LINEA'), (:comp, 'ACT6-CANCEL'), (:comp, 'ACT6-DIR'), (:comp, 'ACT6-SALTO');
SELECT id_pedido AS p_vacio  FROM pedidos WHERE codigo_pedido = 'ACT6-VACIO' \gset
SELECT id_pedido AS p_linea  FROM pedidos WHERE codigo_pedido = 'ACT6-LINEA' \gset
SELECT id_pedido AS p_cancel FROM pedidos WHERE codigo_pedido = 'ACT6-CANCEL' \gset
SELECT id_pedido AS p_dir    FROM pedidos WHERE codigo_pedido = 'ACT6-DIR' \gset
SELECT id_pedido AS p_salto  FROM pedidos WHERE codigo_pedido = 'ACT6-SALTO' \gset
INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (:p_linea, :pub, 2);

-- Un pedido heredado: aceptado y sin líneas, como el que deja una carga de historial
-- con las reglas apagadas (pruebas-volumen.sql). Se apagan solo durante esta sentencia.
SELECT pg_temp.debe_funcionar('se prepara un pedido heredado aceptado y sin líneas (reglas apagadas solo en esta sentencia)',
  format($q$ALTER TABLE pedidos DISABLE TRIGGER tg_validar_pedido_con_items;
            ALTER TABLE pedidos DISABLE TRIGGER tg_validar_transicion_pedido;
            INSERT INTO pedidos (id_comprador, codigo_pedido, estado) VALUES (%s, 'ACT6-LEGADO', 'aceptado');
            ALTER TABLE pedidos ENABLE TRIGGER tg_validar_pedido_con_items;
            ALTER TABLE pedidos ENABLE TRIGGER tg_validar_transicion_pedido$q$, :comp));
SELECT id_pedido AS p_legado FROM pedidos WHERE codigo_pedido = 'ACT6-LEGADO' \gset

-- ---------------------------------------------------------------------------
\echo
\echo '-- Un pedido sin líneas no pasa a aceptado por la sincronización: se rechaza con un código'
SET LOCAL ROLE agroconnect_app;
SELECT '   sesión como comprador (id ' || set_config('app.current_user_id', :'comp', true) || ')';
SELECT pg_temp.esperar_texto('sync: pendiente → aceptado sin líneas',
  format($q$SELECT apply_entity_sync('a6000000-0000-4000-8000-000000000001', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "aceptado"}', now())$q$, :p_vacio, :p_vacio),
  'INVALID_TRANSITION');
SELECT pg_temp.esperar_texto('el pedido sigue pendiente',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p_vacio), 'pendiente');
SELECT pg_temp.esperar_texto('el evento quedó guardado con status error (no se perdió con la excepción)',
  $q$SELECT status FROM sync_events WHERE uuid_local = 'a6000000-0000-4000-8000-000000000001'$q$, 'error');
SELECT pg_temp.esperar_texto('el motivo del rechazo explica que no hay líneas',
  $q$SELECT error_message FROM sync_events WHERE uuid_local = 'a6000000-0000-4000-8000-000000000001'$q$,
  'transicion de estado invalida: el pedido no tiene lineas y no puede quedar aceptado');
SELECT pg_temp.esperar_texto('reenviar el mismo evento responde DUPLICATE (el cliente no reintenta sin fin)',
  format($q$SELECT apply_entity_sync('a6000000-0000-4000-8000-000000000001', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "aceptado"}', now())$q$, :p_vacio, :p_vacio),
  'DUPLICATE');
SELECT pg_temp.esperar('solo hay un evento de pedido en error: el rechazado',
  $q$SELECT count(*) FROM sync_events WHERE entity_type = 'pedido' AND status = 'error'$q$, 1);

\echo
\echo '-- Lo que la corrección no toca'
SELECT pg_temp.esperar_texto('sync: pendiente → aceptado con líneas se aplica',
  format($q$SELECT apply_entity_sync('a6000000-0000-4000-8000-000000000002', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "aceptado"}', now())$q$, :p_linea, :p_linea),
  'APPLIED');
SELECT pg_temp.esperar_texto('el pedido con líneas quedó aceptado',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p_linea), 'aceptado');
SELECT pg_temp.esperar_texto('sync: cancelar un pedido sin líneas se aplica (cancelar no exige líneas)',
  format($q$SELECT apply_entity_sync('a6000000-0000-4000-8000-000000000003', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "cancelado"}', now())$q$, :p_cancel, :p_cancel),
  'APPLIED');
SELECT pg_temp.esperar_texto('sync: cambiar solo la dirección de un pedido pendiente sin líneas se aplica',
  format($q$SELECT apply_entity_sync('a6000000-0000-4000-8000-000000000004', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"direccion_entrega": "Vereda ficticia 6"}', now())$q$, :p_dir, :p_dir),
  'APPLIED');
SELECT pg_temp.esperar_texto('sync: pendiente → entregado sigue rechazado por la máquina de estados (003), con su propio motivo',
  format($q$SELECT apply_entity_sync('a6000000-0000-4000-8000-000000000005', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "entregado"}', now())$q$, :p_salto, :p_salto),
  'INVALID_TRANSITION');
SELECT pg_temp.esperar_texto('el motivo es la transición, no las líneas',
  $q$SELECT error_message FROM sync_events WHERE uuid_local = 'a6000000-0000-4000-8000-000000000005'$q$,
  'transicion de estado invalida: pendiente -> entregado');

\echo
\echo '-- Un pedido heredado aceptado y sin líneas: ni siquiera un cambio de dirección lanza una excepción'
SELECT pg_temp.esperar_texto('sync: cambiar la dirección de un pedido aceptado sin líneas',
  format($q$SELECT apply_entity_sync('a6000000-0000-4000-8000-000000000006', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"direccion_entrega": "Vereda ficticia 7"}', now())$q$, :p_legado, :p_legado),
  'INVALID_TRANSITION');
SELECT pg_temp.esperar_texto('el evento quedó guardado con status error',
  $q$SELECT status FROM sync_events WHERE uuid_local = 'a6000000-0000-4000-8000-000000000006'$q$, 'error');
RESET ROLE;

-- ---------------------------------------------------------------------------
\echo
\echo '-- Lo que no cambia con la actualización'
SELECT pg_temp.esperar('apply_entity_sync sigue corriendo con los permisos de quien llama (no es SECURITY DEFINER)',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'apply_entity_sync' AND NOT prosecdef$q$, 1);
SELECT pg_temp.esperar('el rol de la aplicación sigue pudiendo ejecutar apply_entity_sync',
  $q$SELECT has_function_privilege('agroconnect_app', 'apply_entity_sync(uuid,text,bigint,bigint,jsonb,timestamptz)', 'EXECUTE')::int$q$, 1);
SELECT pg_temp.esperar('la administración también',
  $q$SELECT has_function_privilege('agroconnect_admin', 'apply_entity_sync(uuid,text,bigint,bigint,jsonb,timestamptz)', 'EXECUTE')::int$q$, 1);
SELECT pg_temp.esperar('existe una sola definición de apply_entity_sync',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'apply_entity_sync'$q$, 1);
SELECT pg_temp.esperar('la actualización 006 quedó registrada en esquema_version',
  'SELECT count(*) FROM esquema_version WHERE version = 6', 1);

ROLLBACK;
