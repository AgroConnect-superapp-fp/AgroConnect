-- =============================================================================
-- Prueba de la actualización 004 · E3(c): liberación de stock idempotente
--
-- Falla sin la actualización 004 y pasa con ella. Todo corre dentro de una
-- transacción que termina en ROLLBACK, con datos ficticios.
--
-- El hallazgo: la guarda anti doble liberación de integrity.sql exigía
-- movimientos_inventario.id_inventario IS NULL, y esa columna es NOT NULL, así
-- que la guarda nunca se cumplía. Cancelar, reabrir y volver a cancelar sumaba
-- las unidades otra vez. Desde la actualización 003 un pedido cancelado no se
-- reabre por las vías normales; esta prueba apaga ese disparador dentro de su
-- transacción para llegar a la reapertura (la puede hacer el dueño de las tablas,
-- una restauración o una carga) y comprobar que el stock no se duplica.
--
-- Cada escenario usa su propia publicación para que un fallo no arrastre a los
-- demás.
--
-- Uso, desde la raíz del repositorio, sobre una base con la línea base y las
-- actualizaciones 001 a 003 (o con ejecutar.sh, que arma la base y corre todo):
--   docker exec -i agroconnect-postgres psql -X -q -At -v ON_ERROR_STOP=1 \
--     -U agroconnect -d <base_de_pruebas> < database/commercial/pruebas/004_liberacion_idempotente_de_stock.sql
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

-- La sentencia debe funcionar. Si falla, se informa como ERROR y la prueba sigue
-- (la subtransacción de EXCEPTION deshace solo esa sentencia).
CREATE FUNCTION pg_temp.debe_funcionar(etiqueta text, sentencia text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sentencia;
  RETURN 'OK    ' || etiqueta;
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR ' || etiqueta || ' -> ' || SQLERRM;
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
  ('Productor',     'Productor', 'productor.e3c@prueba.local'),
  ('Comprador B2C', 'Comprador', 'comprador.e3c@prueba.local')
) AS d(rol, nombre, email)
JOIN roles r ON r.nombre_rol = d.rol;
SELECT id_usuario AS prod FROM usuarios WHERE email = 'productor.e3c@prueba.local' \gset
SELECT id_usuario AS comp FROM usuarios WHERE email = 'comprador.e3c@prueba.local' \gset

INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT id_categoria, 'Café ficticio E3c', 'kg' FROM categorias WHERE nombre_categoria = 'Café';
SELECT id_producto AS cafe FROM productos WHERE nombre = 'Café ficticio E3c' \gset

INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, descripcion) VALUES
  (:prod, :cafe, 18000, 10, 'E3c A: cancelar, reabrir y cancelar'),
  (:prod, :cafe, 17000, 20, 'E3c B: función, línea 1'),
  (:prod, :cafe, 16000, 20, 'E3c C: función, línea 2'),
  (:prod, :cafe, 15000, 20, 'E3c D: línea borrada'),
  (:prod, :cafe, 14000, 20, 'E3c E: línea que queda');
SELECT id_publicacion AS pub_a FROM publicaciones WHERE descripcion LIKE 'E3c A:%' \gset
SELECT id_publicacion AS pub_b FROM publicaciones WHERE descripcion LIKE 'E3c B:%' \gset
SELECT id_publicacion AS pub_c FROM publicaciones WHERE descripcion LIKE 'E3c C:%' \gset
SELECT id_publicacion AS pub_d FROM publicaciones WHERE descripcion LIKE 'E3c D:%' \gset
SELECT id_publicacion AS pub_e FROM publicaciones WHERE descripcion LIKE 'E3c E:%' \gset

INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES
  (:comp, 'E3C-001'), (:comp, 'E3C-002'), (:comp, 'E3C-003');
SELECT id_pedido AS ped1 FROM pedidos WHERE codigo_pedido = 'E3C-001' \gset
SELECT id_pedido AS ped2 FROM pedidos WHERE codigo_pedido = 'E3C-002' \gset
SELECT id_pedido AS ped3 FROM pedidos WHERE codigo_pedido = 'E3C-003' \gset

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(c) · Cancelar devuelve el stock una sola vez (comportamiento que debe conservarse)'
SET LOCAL ROLE agroconnect_app;
SELECT '   sesión como comprador (id ' || set_config('app.current_user_id', :'comp', true) || ')';
INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario) VALUES (:ped1, :pub_a, 7, 18000);
SELECT pg_temp.esperar('reservar 7 de 10 deja el saldo de A en 3', pg_temp.saldo(:pub_a), 3);
UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = :ped1;
SELECT pg_temp.esperar('al cancelar, el saldo de A vuelve a 10', pg_temp.saldo(:pub_a), 10);
SELECT pg_temp.esperar('la línea queda marcada como liberada',
  format('SELECT count(*) FROM detalle_pedido WHERE id_pedido = %s AND stock_liberado', :ped1), 1);
UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = :ped1;
SELECT pg_temp.esperar('cancelar otra vez lo ya cancelado no devuelve nada más (A sigue en 10)', pg_temp.saldo(:pub_a), 10);
RESET ROLE;

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(c) · Cancelar, reabrir y volver a cancelar no duplica el stock'
SELECT pg_temp.debe_funcionar('se apaga tg_validar_transicion_pedido dentro de la prueba (si existe)',
  $q$DO $x$
     BEGIN
       IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'pedidos'::regclass AND tgname = 'tg_validar_transicion_pedido') THEN
         ALTER TABLE pedidos DISABLE TRIGGER tg_validar_transicion_pedido;
       END IF;
     END $x$$q$);

SET LOCAL ROLE agroconnect_app;
SELECT '   sesión como comprador (id ' || set_config('app.current_user_id', :'comp', true) || ')';
UPDATE pedidos SET estado = 'pendiente' WHERE id_pedido = :ped1;
SELECT pg_temp.esperar('el pedido se reabrió (estado pendiente)',
  format($q$SELECT count(*) FROM pedidos WHERE id_pedido = %s AND estado = 'pendiente'$q$, :ped1), 1);
SELECT pg_temp.esperar('reabrir no toca el saldo (A sigue en 10)', pg_temp.saldo(:pub_a), 10);
UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = :ped1;
SELECT pg_temp.esperar('2.ª cancelación: el saldo de A no sube de 10', pg_temp.saldo(:pub_a), 10);
UPDATE pedidos SET estado = 'pendiente' WHERE id_pedido = :ped1;
UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = :ped1;
SELECT pg_temp.esperar('3.ª cancelación: el saldo de A sigue en 10', pg_temp.saldo(:pub_a), 10);
RESET ROLE;

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(c) · La función de liberación es idempotente y solo actúa sobre pedidos cancelados'
INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
VALUES (:ped2, :pub_b, 2, 17000), (:ped2, :pub_c, 3, 16000);
SELECT pg_temp.esperar('E3C-002 reserva 2 de B y 3 de C (B en 18)', pg_temp.saldo(:pub_b), 18);
SELECT pg_temp.esperar('sobre un pedido vivo la función no libera nada', format('SELECT fn_liberar_stock_pedido(%s)', :ped2), 0);
SELECT pg_temp.esperar('el pedido vivo conserva su reserva (B sigue en 18)', pg_temp.saldo(:pub_b), 18);
UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = :ped2;
SELECT pg_temp.esperar('al cancelar, B vuelve a 20', pg_temp.saldo(:pub_b), 20);
SELECT pg_temp.esperar('al cancelar, C vuelve a 20', pg_temp.saldo(:pub_c), 20);
SELECT pg_temp.esperar('llamar a la función después de cancelar no libera ninguna línea',
  format('SELECT fn_liberar_stock_pedido(%s)', :ped2), 0);
SELECT pg_temp.esperar('llamarla otra vez tampoco (B sigue en 20)', pg_temp.saldo(:pub_b), 20);
-- Marca inconsistente (por ejemplo, de una carga): la bandera manda y la liberación ocurre una sola vez.
UPDATE detalle_pedido SET stock_liberado = FALSE WHERE id_pedido = :ped2 AND id_publicacion = :pub_b;
SELECT pg_temp.esperar('con una línea marcada sin liberar, la función libera exactamente 1 línea',
  format('SELECT fn_liberar_stock_pedido(%s)', :ped2), 1);
SELECT pg_temp.esperar('esa línea (2 kg) suma una vez: B en 22', pg_temp.saldo(:pub_b), 22);
SELECT pg_temp.esperar('la línea de C no se tocó: C sigue en 20', pg_temp.saldo(:pub_c), 20);
SELECT pg_temp.esperar('repetir la llamada no libera nada más (B sigue en 22)',
  format('SELECT fn_liberar_stock_pedido(%s)', :ped2), 0);

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(c) · Una línea borrada antes de cancelar no se devuelve dos veces'
INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
VALUES (:ped3, :pub_d, 2, 15000), (:ped3, :pub_e, 3, 14000);
SELECT pg_temp.esperar('E3C-003 reserva 2 de D y 3 de E (D en 18)', pg_temp.saldo(:pub_d), 18);
DELETE FROM detalle_pedido WHERE id_pedido = :ped3 AND id_publicacion = :pub_d;
SELECT pg_temp.esperar('borrar la línea de D la devuelve una vez (D en 20)', pg_temp.saldo(:pub_d), 20);
UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = :ped3;
SELECT pg_temp.esperar('cancelar devuelve solo la línea que quedaba: D sigue en 20', pg_temp.saldo(:pub_d), 20);
SELECT pg_temp.esperar('cancelar devuelve la línea de E: E en 20', pg_temp.saldo(:pub_e), 20);
DELETE FROM detalle_pedido WHERE id_pedido = :ped3;
SELECT pg_temp.esperar('borrar las líneas de un pedido ya cancelado no devuelve nada (E sigue en 20)', pg_temp.saldo(:pub_e), 20);

-- ---------------------------------------------------------------------------
\echo
\echo '-- E3(c) · Invariantes y permisos'
SELECT pg_temp.esperar('el stock de A, C, D y E quedó como al inicio (10 + 20 + 20 + 20)',
  format('SELECT sum(cantidad_disponible) FROM publicaciones WHERE id_publicacion IN (%s, %s, %s, %s)', :pub_a, :pub_c, :pub_d, :pub_e), 70);
SELECT pg_temp.esperar('ningún pedido cancelado conserva líneas sin liberar',
  format('SELECT count(*) FROM detalle_pedido d JOIN pedidos p USING (id_pedido) WHERE p.estado = ''cancelado'' AND NOT d.stock_liberado AND p.id_pedido IN (%s, %s, %s)', :ped1, :ped2, :ped3), 0);
SELECT pg_temp.esperar('fn_liberar_stock_pedido es SECURITY DEFINER con search_path fijo',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'fn_liberar_stock_pedido' AND prosecdef
     AND proconfig @> ARRAY['search_path=public, pg_temp']$q$, 1);
SELECT pg_temp.esperar('fn_liberar_stock_pedido_cancelado conserva SECURITY DEFINER y search_path fijo',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'fn_liberar_stock_pedido_cancelado' AND prosecdef
     AND proconfig @> ARRAY['search_path=public, pg_temp']$q$, 1);
SELECT pg_temp.esperar('el rol de la aplicación no ejecuta fn_liberar_stock_pedido',
  $q$SELECT has_function_privilege('agroconnect_app', 'fn_liberar_stock_pedido(bigint)', 'EXECUTE')::int$q$, 0);
SELECT pg_temp.esperar('la administración sí la ejecuta',
  $q$SELECT has_function_privilege('agroconnect_admin', 'fn_liberar_stock_pedido(bigint)', 'EXECUTE')::int$q$, 1);
SELECT pg_temp.esperar('la guarda imposible (id_inventario IS NULL) ya no está en fn_liberar_stock_pedido_cancelado',
  $q$SELECT count(*) FROM pg_proc WHERE proname = 'fn_liberar_stock_pedido_cancelado' AND prosrc ~ 'id_inventario IS NULL'$q$, 0);
SELECT pg_temp.esperar('la actualización 004 quedó registrada en esquema_version',
  'SELECT count(*) FROM esquema_version WHERE version = 4', 1);

ROLLBACK;
