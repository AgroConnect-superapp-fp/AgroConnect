-- =============================================================================
-- Prueba de la actualización 003 · E3(b): máquina de estados de pedidos y publicaciones
--
-- Falla sin la actualización 003 y pasa con ella. Todo corre dentro de una
-- transacción que termina en ROLLBACK, con datos ficticios.
--
-- Uso, desde la raíz del repositorio, sobre una base con la línea base y las
-- actualizaciones 001 y 002 (o con ejecutar.sh, que arma la base y corre todo):
--   docker exec -i agroconnect-postgres psql -X -q -At -v ON_ERROR_STOP=1 \
--     -U agroconnect -d <base_de_pruebas> < database/commercial/pruebas/003_maquina_de_estados.sql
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
  ('Productor',     'ProductorP', 'productor.p.e3b@prueba.local'),
  ('Productor',     'ProductorQ', 'productor.q.e3b@prueba.local'),
  ('Comprador B2C', 'Comprador',  'comprador.e3b@prueba.local')
) AS d(rol, nombre, email)
JOIN roles r ON r.nombre_rol = d.rol;
SELECT id_usuario AS prod_p FROM usuarios WHERE email = 'productor.p.e3b@prueba.local' \gset
SELECT id_usuario AS prod_q FROM usuarios WHERE email = 'productor.q.e3b@prueba.local' \gset
SELECT id_usuario AS comp   FROM usuarios WHERE email = 'comprador.e3b@prueba.local' \gset

INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT id_categoria, 'Café ficticio E3b', 'kg' FROM categorias WHERE nombre_categoria = 'Café';
SELECT id_producto AS cafe FROM productos WHERE nombre = 'Café ficticio E3b' \gset

INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, descripcion) VALUES
  (:prod_p, :cafe, 18000, 1000, 'E3b publicación P1'),
  (:prod_p, :cafe, 17000, 1000, 'E3b publicación P2'),
  (:prod_q, :cafe, 16000, 1000, 'E3b publicación de Q');
SELECT id_publicacion AS pub_p1 FROM publicaciones WHERE descripcion = 'E3b publicación P1' \gset
SELECT id_publicacion AS pub_p2 FROM publicaciones WHERE descripcion = 'E3b publicación P2' \gset
SELECT id_publicacion AS pub_q  FROM publicaciones WHERE descripcion = 'E3b publicación de Q' \gset

-- Ocho pedidos con una línea cada uno (la regla «un pedido aceptado tiene ítems» ya existe).
INSERT INTO pedidos (id_comprador, codigo_pedido)
SELECT :comp, 'E3B-00' || g FROM generate_series(1, 8) g;
INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
SELECT id_pedido, :pub_p1, 1, 18000 FROM pedidos WHERE codigo_pedido LIKE 'E3B-%';
SELECT id_pedido AS p1 FROM pedidos WHERE codigo_pedido = 'E3B-001' \gset
SELECT id_pedido AS p2 FROM pedidos WHERE codigo_pedido = 'E3B-002' \gset
SELECT id_pedido AS p3 FROM pedidos WHERE codigo_pedido = 'E3B-003' \gset
SELECT id_pedido AS p4 FROM pedidos WHERE codigo_pedido = 'E3B-004' \gset
SELECT id_pedido AS p5 FROM pedidos WHERE codigo_pedido = 'E3B-005' \gset
SELECT id_pedido AS p6 FROM pedidos WHERE codigo_pedido = 'E3B-006' \gset
SELECT id_pedido AS p7 FROM pedidos WHERE codigo_pedido = 'E3B-007' \gset
SELECT id_pedido AS p8 FROM pedidos WHERE codigo_pedido = 'E3B-008' \gset

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(b) · La tabla de transiciones válidas (función fn_transicion_estado_valida)'
SELECT pg_temp.esperar('pedido: pares (desde, hacia) válidos de los 25 posibles, contando quedarse igual',
  $q$SELECT count(*) FROM unnest(enum_range(NULL::estado_pedido_enum)) d(desde)
     CROSS JOIN unnest(enum_range(NULL::estado_pedido_enum)) h(hacia)
     WHERE fn_transicion_estado_valida('pedido', d.desde::text, h.hacia::text)$q$, 10);
SELECT pg_temp.esperar('pedido: transiciones válidas que cambian de estado (pendiente→aceptado|cancelado, aceptado→enviado|cancelado, enviado→entregado)',
  $q$SELECT count(*) FROM unnest(enum_range(NULL::estado_pedido_enum)) d(desde)
     CROSS JOIN unnest(enum_range(NULL::estado_pedido_enum)) h(hacia)
     WHERE d.desde <> h.hacia AND fn_transicion_estado_valida('pedido', d.desde::text, h.hacia::text)$q$, 5);
SELECT pg_temp.esperar('pedido: ninguna transición válida sale de entregado ni de cancelado',
  $q$SELECT count(*) FROM unnest(enum_range(NULL::estado_pedido_enum)) d(desde)
     CROSS JOIN unnest(enum_range(NULL::estado_pedido_enum)) h(hacia)
     WHERE d.desde IN ('entregado', 'cancelado') AND d.desde <> h.hacia
       AND fn_transicion_estado_valida('pedido', d.desde::text, h.hacia::text)$q$, 0);
SELECT pg_temp.esperar('publicación: transiciones válidas que cambian de estado (de 12 posibles)',
  $q$SELECT count(*) FROM unnest(enum_range(NULL::estado_publicacion_enum)) d(desde)
     CROSS JOIN unnest(enum_range(NULL::estado_publicacion_enum)) h(hacia)
     WHERE d.desde <> h.hacia AND fn_transicion_estado_valida('publicacion', d.desde::text, h.hacia::text)$q$, 9);
SELECT pg_temp.esperar('publicación: ninguna transición válida sale de eliminado',
  $q$SELECT count(*) FROM unnest(enum_range(NULL::estado_publicacion_enum)) h(hacia)
     WHERE h.hacia <> 'eliminado' AND fn_transicion_estado_valida('publicacion', 'eliminado', h.hacia::text)$q$, 0);
SELECT pg_temp.esperar('entrada: un pedido solo nace pendiente (1 de 5 estados)',
  $q$SELECT count(*) FROM unnest(enum_range(NULL::estado_pedido_enum)) h(hacia)
     WHERE fn_transicion_estado_valida('pedido', NULL, h.hacia::text)$q$, 1);
SELECT pg_temp.esperar('entrada: una publicación nace activa, pausada o agotada, no eliminada (3 de 4)',
  $q$SELECT count(*) FROM unnest(enum_range(NULL::estado_publicacion_enum)) h(hacia)
     WHERE fn_transicion_estado_valida('publicacion', NULL, h.hacia::text)$q$, 3);
SELECT pg_temp.esperar('un estado, una entidad o un destino desconocidos o nulos nunca son válidos',
  $q$SELECT count(*) FROM (VALUES
       ('pedido', 'pendiente', 'inventado'), ('pedido', 'inventado', 'inventado'), ('pedido', 'pendiente', NULL),
       ('pedido', NULL, NULL), ('lote', 'pendiente', 'aceptado'), ('lote', NULL, 'pendiente'),
       (NULL, 'pendiente', 'aceptado'), ('pedido', 'activo', 'pausado')
     ) v(e, d, h) WHERE fn_transicion_estado_valida(v.e, v.d, v.h)$q$, 0);

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(b) · Pedidos: el estado solo avanza (pendiente → aceptado → enviado → entregado)'
SELECT pg_temp.debe_fallar('pendiente → enviado (se salta aceptado)',
  format($q$UPDATE pedidos SET estado = 'enviado' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_fallar('pendiente → entregado (se salta dos pasos)',
  format($q$UPDATE pedidos SET estado = 'entregado' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_funcionar('pendiente → aceptado',
  format($q$UPDATE pedidos SET estado = 'aceptado' WHERE id_pedido = %s$q$, :p1));
SELECT pg_temp.esperar_texto('el pedido quedó aceptado',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p1), 'aceptado');
SELECT pg_temp.debe_funcionar('aceptado → aceptado (quedarse igual no es una transición)',
  format($q$UPDATE pedidos SET estado = 'aceptado' WHERE id_pedido = %s$q$, :p1));
SELECT pg_temp.debe_fallar('aceptado → pendiente (hacia atrás)',
  format($q$UPDATE pedidos SET estado = 'pendiente' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_fallar('aceptado → entregado (se salta enviado)',
  format($q$UPDATE pedidos SET estado = 'entregado' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_funcionar('aceptado → enviado',
  format($q$UPDATE pedidos SET estado = 'enviado' WHERE id_pedido = %s$q$, :p1));
SELECT pg_temp.debe_fallar('enviado → pendiente (hacia atrás)',
  format($q$UPDATE pedidos SET estado = 'pendiente' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_fallar('enviado → aceptado (hacia atrás)',
  format($q$UPDATE pedidos SET estado = 'aceptado' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_fallar('enviado → cancelado (RF-07: lo enviado ya no se cancela)',
  format($q$UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_funcionar('enviado → entregado',
  format($q$UPDATE pedidos SET estado = 'entregado' WHERE id_pedido = %s$q$, :p1));
SELECT pg_temp.debe_fallar('entregado → pendiente',
  format($q$UPDATE pedidos SET estado = 'pendiente' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_fallar('entregado → enviado',
  format($q$UPDATE pedidos SET estado = 'enviado' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.debe_fallar('entregado → cancelado',
  format($q$UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = %s$q$, :p1), '23514');
SELECT pg_temp.esperar_texto('el pedido terminó en entregado',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p1), 'entregado');

\echo
\echo '-- E3(b) · Cancelaciones permitidas (RF-07) y cancelado como estado final'
SELECT pg_temp.debe_funcionar('pendiente → cancelado',
  format($q$UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = %s$q$, :p2));
SELECT pg_temp.debe_funcionar('cancelado → cancelado (quedarse igual)',
  format($q$UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = %s$q$, :p2));
SELECT pg_temp.debe_fallar('cancelado → pendiente (reabrir)',
  format($q$UPDATE pedidos SET estado = 'pendiente' WHERE id_pedido = %s$q$, :p2), '23514');
SELECT pg_temp.debe_fallar('cancelado → aceptado',
  format($q$UPDATE pedidos SET estado = 'aceptado' WHERE id_pedido = %s$q$, :p2), '23514');
SELECT pg_temp.debe_fallar('cancelado → enviado',
  format($q$UPDATE pedidos SET estado = 'enviado' WHERE id_pedido = %s$q$, :p2), '23514');
SELECT pg_temp.debe_fallar('cancelado → entregado',
  format($q$UPDATE pedidos SET estado = 'entregado' WHERE id_pedido = %s$q$, :p2), '23514');
SELECT pg_temp.esperar_texto('el pedido cancelado sigue cancelado',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p2), 'cancelado');
SELECT pg_temp.debe_funcionar('pendiente → aceptado → cancelado (aceptado todavía se cancela)',
  format($q$UPDATE pedidos SET estado = 'aceptado' WHERE id_pedido = %s; UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = %s$q$, :p3, :p3));
SELECT pg_temp.esperar_texto('el pedido aceptado y cancelado quedó cancelado',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p3), 'cancelado');

\echo
\echo '-- E3(b) · Reglas de entrada: estado inicial y nulos'
SELECT pg_temp.debe_fallar('un pedido nuevo nace cancelado',
  format($q$INSERT INTO pedidos (id_comprador, codigo_pedido, estado) VALUES (%s, 'E3B-X01', 'cancelado')$q$, :comp), '23514');
SELECT pg_temp.debe_fallar('un pedido nuevo con estado nulo',
  format($q$INSERT INTO pedidos (id_comprador, codigo_pedido, estado) VALUES (%s, 'E3B-X02', NULL)$q$, :comp), '23514');
SELECT pg_temp.debe_funcionar('un pedido nuevo sin indicar estado nace pendiente',
  format($q$INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES (%s, 'E3B-X03')$q$, :comp));
SELECT pg_temp.debe_fallar('poner el estado de un pedido en nulo',
  format('UPDATE pedidos SET estado = NULL WHERE id_pedido = %s', :p4), '23514');
SELECT pg_temp.debe_fallar('una publicación nueva eliminada',
  format($q$INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, estado) VALUES (%s, %s, 1000, 1, 'eliminado')$q$, :prod_p, :cafe), '23514');
SELECT pg_temp.debe_fallar('una publicación nueva con estado nulo',
  format($q$INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, estado) VALUES (%s, %s, 1000, 1, NULL)$q$, :prod_p, :cafe), '23514');
SELECT pg_temp.debe_fallar('poner el estado de una publicación en nulo',
  format('UPDATE publicaciones SET estado = NULL WHERE id_publicacion = %s', :pub_p1), '23514');

-- Una fila heredada con estado nulo (la columna lo admite) solo puede entrar a la máquina por su estado inicial.
SELECT pg_temp.debe_funcionar('se prepara la fila heredada (estado nulo, con el disparador apagado solo en esta sentencia)',
  format($q$ALTER TABLE pedidos DISABLE TRIGGER tg_validar_transicion_pedido;
            UPDATE pedidos SET estado = NULL WHERE id_pedido = %s;
            ALTER TABLE pedidos ENABLE TRIGGER tg_validar_transicion_pedido$q$, :p8));
SELECT pg_temp.debe_fallar('fila heredada con estado nulo → entregado',
  format($q$UPDATE pedidos SET estado = 'entregado' WHERE id_pedido = %s$q$, :p8), '23514');
SELECT pg_temp.debe_funcionar('fila heredada con estado nulo → pendiente (reparación)',
  format($q$UPDATE pedidos SET estado = 'pendiente' WHERE id_pedido = %s$q$, :p8));

\echo
\echo '-- E3(b) · Con el rol real de la aplicación el comprador tampoco se salta pasos'
SET LOCAL ROLE agroconnect_app;
SELECT '   sesión como comprador (id ' || set_config('app.current_user_id', :'comp', true) || ')';
SELECT pg_temp.debe_fallar('comprador: pendiente → entregado',
  format($q$UPDATE pedidos SET estado = 'entregado' WHERE id_pedido = %s$q$, :p4), '23514');
SELECT pg_temp.esperar_texto('el pedido del comprador sigue pendiente',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p4), 'pendiente');
SELECT pg_temp.debe_funcionar('comprador: pendiente → cancelado (RF-07)',
  format($q$UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = %s$q$, :p4));
SELECT pg_temp.debe_fallar('comprador: reabre su pedido cancelado',
  format($q$UPDATE pedidos SET estado = 'pendiente' WHERE id_pedido = %s$q$, :p4), '23514');
RESET ROLE;

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(b) · Sincronización de pedidos: una transición inválida no se aplica y queda registrada'
SET LOCAL ROLE agroconnect_app;
SELECT '   sesión como comprador (id ' || set_config('app.current_user_id', :'comp', true) || ')';
SELECT pg_temp.esperar_texto('sync: pendiente → entregado',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000001', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "entregado"}', now())$q$, :p5, :p5),
  'INVALID_TRANSITION');
SELECT pg_temp.esperar_texto('el pedido sigue pendiente',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p5), 'pendiente');
SELECT pg_temp.esperar_texto('el evento quedó registrado como error',
  $q$SELECT status FROM sync_events WHERE uuid_local = 'e3b00000-0000-4000-8000-000000000001'$q$, 'error');
SELECT pg_temp.esperar_texto('el motivo del rechazo nombra la transición',
  $q$SELECT error_message FROM sync_events WHERE uuid_local = 'e3b00000-0000-4000-8000-000000000001'$q$,
  'transicion de estado invalida: pendiente -> entregado');
SELECT pg_temp.esperar_texto('reenviar el mismo evento responde DUPLICATE',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000001', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "entregado"}', now())$q$, :p5, :p5),
  'DUPLICATE');
SELECT pg_temp.esperar_texto('sync: un estado que no existe se rechaza con el mismo código',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000002', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "inventado"}', now())$q$, :p6, :p6),
  'INVALID_TRANSITION');
SELECT pg_temp.esperar_texto('sync: pendiente → cancelado',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000003', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "cancelado"}', now())$q$, :p7, :p7),
  'APPLIED');
SELECT pg_temp.esperar_texto('el pedido quedó cancelado',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p7), 'cancelado');
SELECT pg_temp.esperar_texto('sync: cancelado → pendiente (reabrir desde el celular)',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000004', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "pendiente"}', now())$q$, :p7, :p7),
  'INVALID_TRANSITION');
SELECT pg_temp.esperar_texto('el pedido cancelado sigue cancelado',
  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :p7), 'cancelado');
SELECT pg_temp.esperar_texto('sync: cambiar solo la dirección de entrega sigue funcionando',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000005', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"direccion_entrega": "Vereda ficticia 1"}', now())$q$, :p8, :p8),
  'APPLIED');
SELECT pg_temp.esperar_texto('la dirección cambió y el estado no',
  format('SELECT direccion_entrega || '' / '' || estado FROM pedidos WHERE id_pedido = %s', :p8), 'Vereda ficticia 1 / pendiente');
RESET ROLE;

\echo
\echo '-- E3(b) · Publicaciones: activo, pausado y agotado se alternan; eliminado es final'
SELECT pg_temp.debe_funcionar('pausar y reactivar directamente',
  format($q$UPDATE publicaciones SET estado = 'pausado' WHERE id_publicacion = %s; UPDATE publicaciones SET estado = 'activo' WHERE id_publicacion = %s$q$, :pub_p2, :pub_p2));
SELECT pg_temp.debe_funcionar('activo → agotado → activo',
  format($q$UPDATE publicaciones SET estado = 'agotado' WHERE id_publicacion = %s; UPDATE publicaciones SET estado = 'activo' WHERE id_publicacion = %s$q$, :pub_p2, :pub_p2));
SELECT pg_temp.debe_funcionar('activo → eliminado',
  format($q$UPDATE publicaciones SET estado = 'eliminado' WHERE id_publicacion = %s$q$, :pub_p2));
SELECT pg_temp.debe_fallar('eliminado → activo',
  format($q$UPDATE publicaciones SET estado = 'activo' WHERE id_publicacion = %s$q$, :pub_p2), '23514');
SELECT pg_temp.debe_fallar('eliminado → pausado',
  format($q$UPDATE publicaciones SET estado = 'pausado' WHERE id_publicacion = %s$q$, :pub_p2), '23514');
SELECT pg_temp.debe_fallar('eliminado → agotado',
  format($q$UPDATE publicaciones SET estado = 'agotado' WHERE id_publicacion = %s$q$, :pub_p2), '23514');

SET LOCAL ROLE agroconnect_app;
SELECT '   sesión como productor P (id ' || set_config('app.current_user_id', :'prod_p', true) || ')';
SELECT pg_temp.esperar_texto('sync: activo → pausado',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000011', 'publicacion', %s,
            (SELECT sync_version FROM publicaciones WHERE id_publicacion = %s), '{"estado": "pausado"}', now())$q$, :pub_p1, :pub_p1),
  'APPLIED');
SELECT pg_temp.esperar_texto('sync: pausado → activo',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000012', 'publicacion', %s,
            (SELECT sync_version FROM publicaciones WHERE id_publicacion = %s), '{"estado": "activo"}', now())$q$, :pub_p1, :pub_p1),
  'APPLIED');
SELECT pg_temp.esperar_texto('sync: revivir una publicación eliminada',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000013', 'publicacion', %s,
            (SELECT sync_version FROM publicaciones WHERE id_publicacion = %s), '{"estado": "activo"}', now())$q$, :pub_p2, :pub_p2),
  'INVALID_TRANSITION');
SELECT pg_temp.esperar_texto('la publicación eliminada sigue eliminada',
  format('SELECT estado::text FROM publicaciones WHERE id_publicacion = %s', :pub_p2), 'eliminado');
SELECT pg_temp.esperar_texto('sync de precio y cantidad sin tocar el estado sigue funcionando',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000014', 'publicacion', %s,
            (SELECT sync_version FROM publicaciones WHERE id_publicacion = %s), '{"precio": 18500, "cantidad_disponible": 900}', now())$q$, :pub_p1, :pub_p1),
  'APPLIED');
SELECT pg_temp.esperar_texto('sync de la publicación de otro productor: no la ve (RLS)',
  format($q$SELECT apply_entity_sync('e3b00000-0000-4000-8000-000000000015', 'publicacion', %s, 0, '{"estado": "pausado"}', now())$q$, :pub_q),
  'NOT_FOUND');
RESET ROLE;

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(b) · Lo que no cambia con la actualización'
SELECT pg_temp.esperar('apply_entity_sync sigue corriendo con los permisos de quien llama (no es SECURITY DEFINER)',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'apply_entity_sync' AND NOT prosecdef$q$, 1);
SELECT pg_temp.esperar('el rol de la aplicación sigue pudiendo ejecutar apply_entity_sync',
  $q$SELECT has_function_privilege('agroconnect_app', 'apply_entity_sync(uuid,text,bigint,bigint,jsonb,timestamptz)', 'EXECUTE')::int$q$, 1);
SELECT pg_temp.esperar('los dos disparadores de transición existen: BEFORE INSERT OR UPDATE OF estado',
  $q$SELECT count(*) FROM pg_trigger t
     WHERE t.tgname IN ('tg_validar_transicion_pedido', 'tg_validar_transicion_publicacion') AND NOT t.tgisinternal
       AND pg_get_triggerdef(t.oid) ~ 'BEFORE INSERT OR UPDATE OF estado ON'$q$, 2);
SELECT pg_temp.esperar('la actualización 003 quedó registrada en esquema_version',
  'SELECT count(*) FROM esquema_version WHERE version = 3', 1);

ROLLBACK;
