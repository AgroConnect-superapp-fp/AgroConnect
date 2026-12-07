-- =============================================================================
-- Prueba de la actualización 005 · escritura acotada de pedidos y de sus líneas
--
-- Falla sin la actualización 005 y pasa con ella. Todo corre dentro de una
-- transacción que termina en ROLLBACK, con datos ficticios.
--
-- Rutas que la 005 cierra (reproducidas con el rol real agroconnect_app):
--   (a) el comprador borra un pedido «entregado» y el ON DELETE CASCADE devuelve
--       el stock de sus líneas;
--   (b) el comprador agrega líneas a un pedido que no está «pendiente» (en uno
--       cancelado la reserva queda huérfana);
--   (c) el comprador escribe pedidos.total con UPDATE (R1 del ADR-033).
-- Y lo que debe seguir funcionando: el comprador crea su pedido, agrega líneas,
-- cambia la dirección y cancela con UPDATE de estado; apply_entity_sync; el dueño
-- de las tablas borra un pedido pendiente (la cascada devuelve su reserva) y limpia
-- líneas ya liberadas de un pedido cancelado.
--
-- Cada escenario usa su propia publicación para que un fallo no arrastre a los
-- demás. Una sentencia que debe fallar y la base acepta se deshace en el acto
-- (debe_fallar), así los resultados siguientes no dependen de ella.
--
-- Uso, desde la raíz del repositorio, sobre una base con la línea base y las
-- actualizaciones 001 a 004 (o con ejecutar.sh, que arma la base y corre todo):
--   docker exec -i agroconnect-postgres psql -X -q -At -v ON_ERROR_STOP=1 \
--     -U agroconnect -d <base_de_pruebas> < database/commercial/pruebas/005_escritura_acotada_de_pedidos.sql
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

-- La sentencia debe fallar y por el motivo indicado (SQLSTATE). Si la base la
-- acepta, se deshace.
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

-- Saldo vendible de una publicación.
CREATE FUNCTION pg_temp.saldo(p_publicacion bigint)
RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT cantidad_disponible FROM publicaciones WHERE id_publicacion = %s', p_publicacion);
$$;

-- Datos ficticios -------------------------------------------------------------
INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena,
                      consentimiento_datos, fecha_consentimiento, version_politica_aceptada)
SELECT r.id_rol, d.nombre, 'Ficticio', d.email, 'sin-hash-prueba', TRUE, now(), '1.0'
FROM (VALUES
  ('Productor',     'Productor', 'productor.act5@prueba.local'),
  ('Comprador B2C', 'Comprador', 'comprador.act5@prueba.local')
) AS d(rol, nombre, email)
JOIN roles r ON r.nombre_rol = d.rol;
SELECT id_usuario AS prod FROM usuarios WHERE email = 'productor.act5@prueba.local' \gset
SELECT id_usuario AS comp FROM usuarios WHERE email = 'comprador.act5@prueba.local' \gset

INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT id_categoria, 'Café ficticio act. 005', 'kg' FROM categorias WHERE nombre_categoria = 'Café';
SELECT id_producto AS cafe FROM productos WHERE nombre = 'Café ficticio act. 005' \gset

INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, descripcion) VALUES
  (:prod, :cafe, 18000, 100, 'act5 A: pedido entregado'),
  (:prod, :cafe, 17000, 100, 'act5 B: pedido cancelado'),
  (:prod, :cafe, 16000, 100, 'act5 C: pedidos aceptado y enviado'),
  (:prod, :cafe, 15000, 100, 'act5 D: pedido pendiente'),
  (:prod, :cafe, 14000, 100, 'act5 E: pedido cancelado que se libera'),
  (:prod, :cafe, 13000, 100, 'act5 F: destino de las líneas rechazadas'),
  (:prod, :cafe, 12000, 100, 'act5 G: borrado del pedido por el dueño'),
  (:prod, :cafe, 11000, 100, 'act5 H: flujo completo del comprador');
SELECT id_publicacion AS pub_a FROM publicaciones WHERE descripcion LIKE 'act5 A:%' \gset
SELECT id_publicacion AS pub_b FROM publicaciones WHERE descripcion LIKE 'act5 B:%' \gset
SELECT id_publicacion AS pub_c FROM publicaciones WHERE descripcion LIKE 'act5 C:%' \gset
SELECT id_publicacion AS pub_d FROM publicaciones WHERE descripcion LIKE 'act5 D:%' \gset
SELECT id_publicacion AS pub_e FROM publicaciones WHERE descripcion LIKE 'act5 E:%' \gset
SELECT id_publicacion AS pub_f FROM publicaciones WHERE descripcion LIKE 'act5 F:%' \gset
SELECT id_publicacion AS pub_g FROM publicaciones WHERE descripcion LIKE 'act5 G:%' \gset
SELECT id_publicacion AS pub_h FROM publicaciones WHERE descripcion LIKE 'act5 H:%' \gset

INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES
  (:comp, 'ACT5-ENT'), (:comp, 'ACT5-CAN'), (:comp, 'ACT5-ACE'), (:comp, 'ACT5-ENV'),
  (:comp, 'ACT5-PEN'), (:comp, 'ACT5-CA2'), (:comp, 'ACT5-PE2'), (:comp, 'ACT5-PE3');
SELECT id_pedido AS ped_ent FROM pedidos WHERE codigo_pedido = 'ACT5-ENT' \gset
SELECT id_pedido AS ped_can FROM pedidos WHERE codigo_pedido = 'ACT5-CAN' \gset
SELECT id_pedido AS ped_ace FROM pedidos WHERE codigo_pedido = 'ACT5-ACE' \gset
SELECT id_pedido AS ped_env FROM pedidos WHERE codigo_pedido = 'ACT5-ENV' \gset
SELECT id_pedido AS ped_pen FROM pedidos WHERE codigo_pedido = 'ACT5-PEN' \gset
SELECT id_pedido AS ped_ca2 FROM pedidos WHERE codigo_pedido = 'ACT5-CA2' \gset
SELECT id_pedido AS ped_pe2 FROM pedidos WHERE codigo_pedido = 'ACT5-PE2' \gset
SELECT id_pedido AS ped_pe3 FROM pedidos WHERE codigo_pedido = 'ACT5-PE3' \gset

-- Líneas mientras todos los pedidos están pendientes; después cada uno avanza a su estado.
INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES
  (:ped_ent, :pub_a, 4),
  (:ped_can, :pub_b, 5),
  (:ped_ace, :pub_c, 1),
  (:ped_env, :pub_c, 1),
  (:ped_pen, :pub_d, 2),
  (:ped_ca2, :pub_e, 3),
  (:ped_pe2, :pub_g, 6),
  (:ped_pe3, :pub_d, 1);
UPDATE pedidos SET estado = 'aceptado'  WHERE id_pedido IN (:ped_ent, :ped_ace, :ped_env);
UPDATE pedidos SET estado = 'enviado'   WHERE id_pedido IN (:ped_ent, :ped_env);
UPDATE pedidos SET estado = 'entregado' WHERE id_pedido = :ped_ent;
UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido IN (:ped_can, :ped_ca2);

\echo
\echo '-- Punto de partida (el dueño de las tablas preparó los pedidos)'
SELECT pg_temp.esperar_texto('ENT está entregado',  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :ped_ent), 'entregado');
SELECT pg_temp.esperar_texto('CAN está cancelado',  format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :ped_can), 'cancelado');
SELECT pg_temp.esperar_texto('ENV está enviado',    format('SELECT estado::text FROM pedidos WHERE id_pedido = %s', :ped_env), 'enviado');
SELECT pg_temp.esperar('A: 4 reservadas de 100 (el pedido entregado)', pg_temp.saldo(:pub_a), 96);
SELECT pg_temp.esperar('B: la cancelación devolvió las 5 (100)', pg_temp.saldo(:pub_b), 100);
SELECT pg_temp.esperar('F: sin movimientos (100)', pg_temp.saldo(:pub_f), 100);

SELECT '   sesión como comprador (id ' || set_config('app.current_user_id', :'comp', true) || ')';

-- ---------------------------------------------------------------------------
\echo
\echo '-- (a) El comprador no borra pedidos: cancela con UPDATE de estado'
SET LOCAL ROLE agroconnect_app;
SELECT pg_temp.debe_fallar('comprador: DELETE de un pedido entregado',
  format('DELETE FROM pedidos WHERE id_pedido = %s', :ped_ent), '42501');
SELECT pg_temp.debe_fallar('comprador: DELETE de un pedido pendiente',
  format('DELETE FROM pedidos WHERE id_pedido = %s', :ped_pen), '42501');
SELECT pg_temp.debe_fallar('comprador: DELETE de un pedido cancelado',
  format('DELETE FROM pedidos WHERE id_pedido = %s', :ped_can), '42501');
RESET ROLE;
SELECT pg_temp.esperar('el pedido entregado sigue existiendo',
  format('SELECT count(*) FROM pedidos WHERE id_pedido = %s', :ped_ent), 1);
SELECT pg_temp.esperar('el pedido entregado conserva su línea',
  format('SELECT count(*) FROM detalle_pedido WHERE id_pedido = %s', :ped_ent), 1);
SELECT pg_temp.esperar('el saldo de A no cambió: la línea no devolvió stock (96)', pg_temp.saldo(:pub_a), 96);
SELECT pg_temp.esperar('el rol de la aplicación no tiene DELETE sobre pedidos',
  $q$SELECT has_table_privilege('agroconnect_app', 'pedidos', 'DELETE')::int$q$, 0);
SELECT pg_temp.esperar('la administración conserva DELETE sobre pedidos',
  $q$SELECT has_table_privilege('agroconnect_admin', 'pedidos', 'DELETE')::int$q$, 1);

-- ---------------------------------------------------------------------------
\echo
\echo '-- (c) El comprador solo actualiza estado y direccion_entrega'
SELECT pg_temp.esperar('el rol de la aplicación no tiene UPDATE a nivel de tabla sobre pedidos',
  $q$SELECT has_table_privilege('agroconnect_app', 'pedidos', 'UPDATE')::int$q$, 0);
SELECT pg_temp.esperar('columnas de pedidos con UPDATE para el rol de la aplicación (estado y direccion_entrega)',
  $q$SELECT count(*) FROM pg_attribute a
     WHERE a.attrelid = 'pedidos'::regclass AND a.attnum > 0 AND NOT a.attisdropped
       AND has_column_privilege('agroconnect_app', 'pedidos', a.attname, 'UPDATE')$q$, 2);
SELECT pg_temp.esperar_texto('las dos columnas son estado y direccion_entrega',
  $q$SELECT string_agg(a.attname, ', ' ORDER BY a.attname) FROM pg_attribute a
     WHERE a.attrelid = 'pedidos'::regclass AND a.attnum > 0 AND NOT a.attisdropped
       AND has_column_privilege('agroconnect_app', 'pedidos', a.attname, 'UPDATE')$q$,
  'direccion_entrega, estado');
SELECT total AS total_antes FROM pedidos WHERE id_pedido = :ped_pen \gset
SELECT sync_version AS version_antes FROM pedidos WHERE id_pedido = :ped_pen \gset
SET LOCAL ROLE agroconnect_app;
SELECT pg_temp.debe_fallar('comprador: UPDATE pedidos SET total = 1',
  format('UPDATE pedidos SET total = 1 WHERE id_pedido = %s', :ped_pen), '42501');
SELECT pg_temp.debe_fallar('comprador: UPDATE de codigo_pedido',
  format($q$UPDATE pedidos SET codigo_pedido = 'ACT5-XXX' WHERE id_pedido = %s$q$, :ped_pen), '42501');
SELECT pg_temp.debe_fallar('comprador: UPDATE de fecha_pedido',
  format($q$UPDATE pedidos SET fecha_pedido = now() - interval '1 year' WHERE id_pedido = %s$q$, :ped_pen), '42501');
SELECT pg_temp.debe_funcionar('comprador: cambia la dirección de entrega de su pedido pendiente',
  format($q$UPDATE pedidos SET direccion_entrega = 'Vereda ficticia 5' WHERE id_pedido = %s$q$, :ped_pen));
RESET ROLE;
SELECT pg_temp.esperar('el total del pedido no cambió', format('SELECT total FROM pedidos WHERE id_pedido = %s', :ped_pen), :total_antes);
SELECT pg_temp.esperar_texto('la dirección sí cambió',
  format('SELECT direccion_entrega FROM pedidos WHERE id_pedido = %s', :ped_pen), 'Vereda ficticia 5');
SELECT pg_temp.esperar('el disparador de versión sigue subiendo sync_version aunque el rol no tenga ese privilegio',
  format('SELECT sync_version FROM pedidos WHERE id_pedido = %s', :ped_pen), :version_antes + 1);

-- ---------------------------------------------------------------------------
\echo
\echo '-- (b) Las líneas solo se agregan a un pedido pendiente'
SET LOCAL ROLE agroconnect_app;
SELECT pg_temp.debe_fallar('comprador: línea nueva en un pedido cancelado',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (%s, %s, 3)', :ped_can, :pub_f), '23514');
SELECT pg_temp.debe_fallar('comprador: línea nueva en un pedido cancelado, marcada como ya liberada',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, stock_liberado) VALUES (%s, %s, 3, TRUE)', :ped_can, :pub_f), '23514');
SELECT pg_temp.debe_fallar('comprador: línea nueva en un pedido entregado',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (%s, %s, 2)', :ped_ent, :pub_f), '23514');
SELECT pg_temp.debe_fallar('comprador: línea nueva en un pedido aceptado',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (%s, %s, 2)', :ped_ace, :pub_f), '23514');
SELECT pg_temp.debe_fallar('comprador: línea nueva en un pedido enviado',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (%s, %s, 2)', :ped_env, :pub_f), '23514');
RESET ROLE;
SELECT pg_temp.esperar('F sigue en 100: ninguna reserva huérfana', pg_temp.saldo(:pub_f), 100);
SELECT pg_temp.esperar('el pedido cancelado sigue sin líneas nuevas (1 línea, la original)',
  format('SELECT count(*) FROM detalle_pedido WHERE id_pedido = %s', :ped_can), 1);
SELECT pg_temp.esperar('el pedido cancelado no tiene líneas sin liberar',
  format('SELECT count(*) FROM detalle_pedido WHERE id_pedido = %s AND NOT stock_liberado', :ped_can), 0);
SELECT pg_temp.esperar('el total del pedido entregado sigue en 72.000 (4 x 18.000)',
  format('SELECT total FROM pedidos WHERE id_pedido = %s', :ped_ent), 72000);
SET LOCAL ROLE agroconnect_app;
SELECT pg_temp.debe_funcionar('comprador: línea nueva en su pedido pendiente',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (%s, %s, 3)', :ped_pen, :pub_f));
RESET ROLE;
SELECT pg_temp.esperar('la línea del pedido pendiente reservó 3 de F (97)', pg_temp.saldo(:pub_f), 97);
SELECT pg_temp.esperar('el total del pedido pendiente se recalculó (2 x 15.000 + 3 x 13.000)',
  format('SELECT total FROM pedidos WHERE id_pedido = %s', :ped_pen), 69000);

SELECT pg_temp.debe_fallar('una línea para un pedido que no existe sigue rechazada como clave foránea',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (999999999, %s, 1)', :pub_f), '23503');

-- La prueba histórica H08 comprobaba la restricción de unicidad con un pedido aceptado; con la
-- 005 ese caso lo rechaza antes la regla del estado, así que la restricción se prueba aquí.
SELECT pg_temp.debe_fallar('una línea repetida (mismo pedido pendiente y misma publicación) sigue rechazada por la restricción de unicidad',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (%s, %s, 1)', :ped_pen, :pub_d), '23505');

-- ---------------------------------------------------------------------------
\echo
\echo '-- Modificar líneas: solo con el pedido pendiente (lo prueba el dueño de las tablas)'
SELECT pg_temp.debe_fallar('cambiar la cantidad de la línea de un pedido aceptado',
  format('UPDATE detalle_pedido SET cantidad = 9 WHERE id_pedido = %s', :ped_ace), '23514');
SELECT pg_temp.debe_fallar('cambiar la cantidad de la línea de un pedido entregado',
  format('UPDATE detalle_pedido SET cantidad = 9 WHERE id_pedido = %s', :ped_ent), '23514');
SELECT pg_temp.debe_fallar('cambiar la publicación de la línea de un pedido cancelado',
  format('UPDATE detalle_pedido SET id_publicacion = %s WHERE id_pedido = %s', :pub_f, :ped_can), '23514');
SELECT pg_temp.debe_fallar('mover una línea de un pedido pendiente a uno entregado',
  format('UPDATE detalle_pedido SET id_pedido = %s WHERE id_pedido = %s AND id_publicacion = %s', :ped_ent, :ped_pen, :pub_f), '23514');
SELECT pg_temp.debe_fallar('mover una línea de un pedido entregado a uno pendiente',
  format('UPDATE detalle_pedido SET id_pedido = %s WHERE id_pedido = %s', :ped_pe3, :ped_ent), '23514');
SELECT pg_temp.debe_funcionar('cambiar la cantidad de la línea de un pedido pendiente',
  format('UPDATE detalle_pedido SET cantidad = 4 WHERE id_pedido = %s AND id_publicacion = %s', :ped_pen, :pub_d));
SELECT pg_temp.esperar('el pedido aceptado conserva la cantidad original (1)',
  format('SELECT cantidad FROM detalle_pedido WHERE id_pedido = %s', :ped_ace), 1);
-- La liberación al cancelar marca stock_liberado con el pedido ya cancelado: no se bloquea.
SELECT pg_temp.debe_funcionar('marcar stock_liberado en un pedido cancelado sigue permitido (lo hace la cancelación)',
  format('UPDATE detalle_pedido SET stock_liberado = FALSE WHERE id_pedido = %s', :ped_ca2));
SELECT pg_temp.esperar('fn_liberar_stock_pedido libera esa línea del pedido cancelado',
  format('SELECT fn_liberar_stock_pedido(%s)', :ped_ca2), 1);
SELECT pg_temp.esperar('y la suma una sola vez (E: 100 + 3 = 103)', pg_temp.saldo(:pub_e), 103);

-- ---------------------------------------------------------------------------
\echo
\echo '-- Borrar líneas: solo con el pedido pendiente, salvo las ya liberadas'
SELECT pg_temp.debe_fallar('borrar la línea de un pedido entregado',
  format('DELETE FROM detalle_pedido WHERE id_pedido = %s', :ped_ent), '23514');
SELECT pg_temp.debe_fallar('borrar la línea de un pedido aceptado',
  format('DELETE FROM detalle_pedido WHERE id_pedido = %s', :ped_ace), '23514');
SELECT pg_temp.debe_fallar('borrar la línea de un pedido enviado',
  format('DELETE FROM detalle_pedido WHERE id_pedido = %s', :ped_env), '23514');
SELECT pg_temp.esperar('A sigue en 96: borrar la línea del entregado no devolvió stock', pg_temp.saldo(:pub_a), 96);
SELECT pg_temp.esperar('C sigue en 98 (las líneas de aceptado y enviado)', pg_temp.saldo(:pub_c), 98);
SELECT pg_temp.debe_funcionar('borrar la línea de un pedido pendiente',
  format('DELETE FROM detalle_pedido WHERE id_pedido = %s AND id_publicacion = %s', :ped_pen, :pub_f));
SELECT pg_temp.esperar('borrar la línea del pendiente devolvió su reserva: F vuelve a 100', pg_temp.saldo(:pub_f), 100);
SELECT pg_temp.debe_funcionar('borrar las líneas ya liberadas de un pedido cancelado (no mueve stock)',
  format('DELETE FROM detalle_pedido WHERE id_pedido = %s', :ped_can));
SELECT pg_temp.esperar('B sigue en 100: borrar líneas liberadas no devuelve nada otra vez', pg_temp.saldo(:pub_b), 100);

-- ---------------------------------------------------------------------------
\echo
\echo '-- El dueño de las tablas conserva el mantenimiento: borrar un pedido pendiente'
SELECT pg_temp.esperar('G: 6 reservadas por ACT5-PE2 (94)', pg_temp.saldo(:pub_g), 94);
SELECT pg_temp.debe_funcionar('el dueño borra un pedido pendiente (la cascada borra sus líneas)',
  format('DELETE FROM pedidos WHERE id_pedido = %s', :ped_pe2));
SELECT pg_temp.esperar('la cascada devolvió la reserva una vez: G vuelve a 100', pg_temp.saldo(:pub_g), 100);
SELECT pg_temp.esperar('el pedido borrado ya no tiene líneas',
  format('SELECT count(*) FROM detalle_pedido WHERE id_pedido = %s', :ped_pe2), 0);

-- ---------------------------------------------------------------------------
\echo
\echo '-- El flujo legítimo del comprador sigue funcionando con el rol real'
SET LOCAL ROLE agroconnect_app;
SELECT pg_temp.debe_funcionar('comprador: crea su pedido',
  format($q$INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES (%s, 'ACT5-FLU')$q$, :comp));
SELECT pg_temp.debe_funcionar('comprador: agrega una línea de 5 a su pedido nuevo',
  $q$INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad)
     SELECT id_pedido, (SELECT id_publicacion FROM publicaciones WHERE descripcion LIKE 'act5 H:%'), 5
     FROM pedidos WHERE codigo_pedido = 'ACT5-FLU'$q$);
SELECT pg_temp.esperar('H: reservó 5 (95)', pg_temp.saldo(:pub_h), 95);
SELECT pg_temp.debe_funcionar('comprador: cancela su pedido con UPDATE de estado',
  $q$UPDATE pedidos SET estado = 'cancelado' WHERE codigo_pedido = 'ACT5-FLU'$q$);
SELECT pg_temp.esperar('al cancelar, H vuelve a 100', pg_temp.saldo(:pub_h), 100);
SELECT pg_temp.debe_fallar('comprador: después de cancelar no agrega más líneas',
  $q$INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad)
     SELECT id_pedido, (SELECT id_publicacion FROM publicaciones WHERE descripcion LIKE 'act5 F:%'), 1
     FROM pedidos WHERE codigo_pedido = 'ACT5-FLU'$q$, '23514');
SELECT pg_temp.esperar('F sigue en 100: sin reserva huérfana', pg_temp.saldo(:pub_f), 100);
SELECT pg_temp.esperar_texto('sync: cambiar solo la dirección del pedido sigue aplicándose con el rol de la aplicación',
  format($q$SELECT apply_entity_sync('a5000000-0000-4000-8000-000000000001', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"direccion_entrega": "Vereda ficticia 9"}', now())$q$, :ped_pe3, :ped_pe3),
  'APPLIED');
SELECT pg_temp.esperar_texto('sync: cancelar el pedido sigue aplicándose y devuelve el stock',
  format($q$SELECT apply_entity_sync('a5000000-0000-4000-8000-000000000002', 'pedido', %s,
            (SELECT sync_version FROM pedidos WHERE id_pedido = %s), '{"estado": "cancelado"}', now())$q$, :ped_pe3, :ped_pe3),
  'APPLIED');
RESET ROLE;
SELECT pg_temp.esperar('D: PEN reservó 2 y PE3 1 (97); cancelar PE3 devolvió su línea (98)', pg_temp.saldo(:pub_d), 98);

-- ---------------------------------------------------------------------------
\echo
\echo '-- La guarda falla cerrada: si su dueño no ve el pedido (FORCE RLS sin BYPASSRLS), rechaza'
SELECT pg_temp.debe_funcionar('rol temporal sin BYPASSRLS ni políticas como dueño de la función (se deshace con el ROLLBACK)',
  $q$CREATE ROLE tmp_act5_definer NOLOGIN;
     GRANT SELECT, UPDATE ON pedidos TO tmp_act5_definer;
     ALTER FUNCTION fn_exigir_pedido_pendiente() OWNER TO tmp_act5_definer$q$);
SET LOCAL ROLE agroconnect_app;
SELECT pg_temp.debe_fallar('guarda sin ver el pedido: línea nueva en un pedido cancelado se rechaza en lugar de dejarla pasar',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad) VALUES (%s, %s, 1)', :ped_can, :pub_f), '23503');
RESET ROLE;
SELECT pg_temp.esperar('F sigue en 100: la guarda no dejó una reserva huérfana', pg_temp.saldo(:pub_f), 100);

-- ---------------------------------------------------------------------------
\echo
\echo '-- Lo que la actualización agrega'
SELECT pg_temp.esperar('fn_exigir_pedido_pendiente es SECURITY DEFINER con search_path fijo',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'fn_exigir_pedido_pendiente' AND prosecdef
     AND proconfig @> ARRAY['search_path=public, pg_temp']$q$, 1);
SELECT pg_temp.esperar('tg_exigir_pedido_pendiente corre antes de la reserva: BEFORE INSERT OR DELETE OR UPDATE OF id_pedido, id_publicacion, cantidad, precio_unitario',
  $q$SELECT count(*) FROM pg_trigger t
     WHERE t.tgrelid = 'detalle_pedido'::regclass AND t.tgname = 'tg_exigir_pedido_pendiente' AND NOT t.tgisinternal AND t.tgenabled = 'O'
       AND pg_get_triggerdef(t.oid) ~ 'BEFORE INSERT OR DELETE OR UPDATE OF id_pedido, id_publicacion, cantidad, precio_unitario ON (public\.)?detalle_pedido'$q$, 1);
SELECT pg_temp.esperar('el disparador no vigila stock_liberado (lo marca la cancelación)',
  $q$SELECT count(*) FROM pg_trigger t
     WHERE t.tgname = 'tg_exigir_pedido_pendiente' AND pg_get_triggerdef(t.oid) ~ 'stock_liberado'$q$, 0);
SELECT pg_temp.esperar('la actualización 005 quedó registrada en esquema_version',
  'SELECT count(*) FROM esquema_version WHERE version = 5', 1);

ROLLBACK;
