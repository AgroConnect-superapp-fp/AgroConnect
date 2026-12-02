-- Pruebas del esquema comercial (H02, H04 a H08, H10 y H12).
-- Corren después de datos-prueba.sql, sobre una base creada con la línea base
-- y la actualización 001. Cada resultado empieza por OK, FALLA o ERROR; las
-- líneas con sangría son informativas.

\pset tuples_only on
\pset format unaligned
\set VERBOSITY terse

-- Funciones de apoyo en un esquema aparte, para no alterar el inventario de public.
CREATE SCHEMA verificacion;
GRANT USAGE ON SCHEMA verificacion TO agroconnect_app, agroconnect_admin;

-- Ejecuta una consulta de conteo y la compara con el valor esperado.
CREATE FUNCTION verificacion.esperar(etiqueta text, consulta text, esperado bigint)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE consulta INTO n;
  RETURN CASE WHEN n = esperado THEN 'OK    ' ELSE 'FALLA ' END
         || etiqueta || ': ' || n || ' (esperado ' || esperado || ')';
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR ' || etiqueta || ' -> ' || SQLERRM;
END $$;

-- Ejecuta una sentencia que la base debe rechazar. Si la acepta, la deshace.
CREATE FUNCTION verificacion.debe_fallar(etiqueta text, sentencia text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sentencia;
  RAISE EXCEPTION USING MESSAGE = '__aceptada__';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM = '__aceptada__' THEN
    RETURN 'FALLA ' || etiqueta || ': la base aceptó la operación';
  END IF;
  RETURN 'OK    ' || etiqueta || ' -> rechazado: ' || SQLERRM;
END $$;

-- Intenta reservar unidades de una publicación (la usa la prueba de H09).
CREATE FUNCTION verificacion.reservar(p_pedido bigint, p_publicacion bigint, p_cantidad numeric)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
  VALUES (p_pedido, p_publicacion, p_cantidad, 4500);
  RETURN to_char(clock_timestamp(), 'HH24:MI:SS.MS') || ' reserva aceptada';
EXCEPTION WHEN OTHERS THEN
  RETURN to_char(clock_timestamp(), 'HH24:MI:SS.MS') || ' reserva rechazada: ' || SQLERRM;
END $$;

-- ---------------------------------------------------------------------------
\echo
\echo '-- H02 · Relaciones R19 y R21 en el catálogo'
SELECT '   FK ' || c.conrelid::regclass || '.' || a.attname || ' -> ' || c.confrelid::regclass
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
WHERE c.contype = 'f' AND c.conrelid IN ('zonas_cobertura'::regclass, 'lotes_perecederos'::regclass)
ORDER BY 1;
SELECT verificacion.esperar('R19 zonas_cobertura depende de transportistas',
  $q$SELECT count(*) FROM pg_constraint WHERE contype = 'f'
     AND conrelid = 'zonas_cobertura'::regclass AND confrelid = 'transportistas'::regclass$q$, 1);
SELECT verificacion.esperar('R19 zonas_cobertura no tiene FK directa a usuarios',
  $q$SELECT count(*) FROM pg_constraint WHERE contype = 'f'
     AND conrelid = 'zonas_cobertura'::regclass AND confrelid = 'usuarios'::regclass$q$, 0);
SELECT verificacion.esperar('R21 lotes_perecederos depende de publicaciones',
  $q$SELECT count(*) FROM pg_constraint WHERE contype = 'f'
     AND conrelid = 'lotes_perecederos'::regclass AND confrelid = 'publicaciones'::regclass$q$, 1);
SELECT verificacion.esperar('R21 lotes_perecederos no tiene FK directa a productos',
  $q$SELECT count(*) FROM pg_constraint WHERE contype = 'f'
     AND conrelid = 'lotes_perecederos'::regclass AND confrelid = 'productos'::regclass$q$, 0);

-- ---------------------------------------------------------------------------
\echo
\echo '-- H04 · Ubicación y consentimiento en la tabla usuarios'
SELECT verificacion.esperar('usuarios tiene latitud, longitud y los 4 campos de consentimiento',
  $q$SELECT count(*) FROM information_schema.columns WHERE table_name = 'usuarios'
     AND column_name IN ('latitud', 'longitud', 'consentimiento_datos', 'fecha_consentimiento',
                         'version_politica_aceptada', 'consentimiento_marketing')$q$, 6);
SELECT verificacion.esperar('usuarios ya no usa la columna ubicacion_geo',
  $q$SELECT count(*) FROM information_schema.columns
     WHERE table_name = 'usuarios' AND column_name = 'ubicacion_geo'$q$, 0);
SELECT verificacion.debe_fallar('registro sin consentimiento de datos',
  $q$INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena, consentimiento_datos)
     VALUES (3, 'Sin', 'Consentimiento', 'sin.consentimiento@prueba.local', 'x', FALSE)$q$);

-- ---------------------------------------------------------------------------
\echo
\echo '-- H05 · Lectura por fila según el actor (rol agroconnect_app)'
SELECT '   ' || relname || ': RLS ' || CASE WHEN relrowsecurity THEN 'activo' ELSE 'INACTIVO' END
       || ', ' || (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname) || ' políticas'
FROM pg_class c
WHERE relname IN ('publicaciones', 'inventario', 'movimientos_inventario', 'pedidos', 'detalle_pedido',
                  'envios', 'lotes_perecederos', 'alertas_vencimiento', 'transacciones_pago',
                  'conciliaciones_dian', 'sync_events')
ORDER BY relname;

SET ROLE agroconnect_app;

SELECT '   sesión como productor A (id ' || set_config('app.current_user_id', :'prod_a', false) || ')';
SELECT verificacion.esperar('productor A ve los lotes de sus publicaciones',
  'SELECT count(*) FROM lotes_perecederos', 1);
SELECT verificacion.esperar('productor A ve los pedidos que recibió',
  'SELECT count(*) FROM pedidos', 1);
SELECT verificacion.esperar('productor A ve solo sus líneas del pedido PED-0001',
  'SELECT count(*) FROM detalle_pedido WHERE id_pedido = ' || :ped1, 1);
SELECT verificacion.esperar('productor A actualiza su propio lote (filas afectadas)',
  $q$WITH u AS (UPDATE lotes_perecederos SET cantidad_disponible = 48
     WHERE codigo_lote = 'L-A-001' RETURNING 1) SELECT count(*) FROM u$q$, 1);
SELECT verificacion.esperar('productor A intenta modificar el lote de B (filas afectadas)',
  $q$WITH u AS (UPDATE lotes_perecederos SET cantidad_disponible = 0
     WHERE codigo_lote = 'L-B-001' RETURNING 1) SELECT count(*) FROM u$q$, 0);

SELECT '   sesión como productor B (id ' || set_config('app.current_user_id', :'prod_b', false) || ')';
SELECT verificacion.esperar('productor B ve los pedidos que recibió',
  'SELECT count(*) FROM pedidos', 2);
SELECT verificacion.esperar('productor B ve los lotes de sus publicaciones',
  'SELECT count(*) FROM lotes_perecederos', 1);

SELECT '   sesión como comprador C (id ' || set_config('app.current_user_id', :'comp_c', false) || ')';
SELECT verificacion.esperar('comprador C ve sus pedidos',
  'SELECT count(*) FROM pedidos', 3);
SELECT verificacion.esperar('comprador C ve las 2 líneas de su pedido PED-0001',
  'SELECT count(*) FROM detalle_pedido WHERE id_pedido = ' || :ped1, 2);
SELECT verificacion.esperar('comprador C ve las 4 publicaciones activas del catálogo',
  $q$SELECT count(*) FROM publicaciones WHERE estado = 'activo'$q$, 4);
SELECT verificacion.esperar('comprador C no ve lotes de los productores',
  'SELECT count(*) FROM lotes_perecederos', 0);

SELECT '   sesión como operador F (id ' || set_config('app.current_user_id', :'trans_f', false) || ')';
SELECT verificacion.esperar('operador F no ve pedidos ajenos',
  'SELECT count(*) FROM pedidos', 0);
SELECT verificacion.esperar('operador F ve los envíos que tiene asignados',
  'SELECT count(*) FROM envios', 2);

-- ---------------------------------------------------------------------------
\echo
\echo '-- H05 · Escritura con el rol de la aplicación'
SELECT '   sesión como productor A (id ' || set_config('app.current_user_id', :'prod_a', false) || ')';
SELECT verificacion.esperar('productor A registra un lote nuevo de su publicación (filas creadas)',
  format($q$WITH n AS (INSERT INTO lotes_perecederos (id_publicacion, codigo_lote, fecha_cosecha,
            fecha_vencimiento, vida_util_dias, cantidad_inicial, cantidad_disponible)
            VALUES (%s, 'L-A-002', current_date, current_date + 20, 20, 30, 30) RETURNING 1)
            SELECT count(*) FROM n$q$, :pub1), 1);
SELECT verificacion.esperar('el lote nuevo genera sus 3 alertas de vencimiento',
  $q$SELECT count(*) FROM alertas_vencimiento a JOIN lotes_perecederos l USING (id_lote)
     WHERE l.codigo_lote = 'L-A-002'$q$, 3);
SELECT verificacion.debe_fallar('productor A registra un lote en la publicación de B',
  format($q$INSERT INTO lotes_perecederos (id_publicacion, codigo_lote, fecha_cosecha, fecha_vencimiento,
            vida_util_dias, cantidad_inicial, cantidad_disponible)
            VALUES (%s, 'L-A-003', current_date, current_date + 20, 20, 30, 30)$q$, :pub2));
SELECT verificacion.esperar('productor A registra una entrada de 100 kg en su bodega (filas creadas)',
  format($q$WITH n AS (INSERT INTO movimientos_inventario (id_inventario, tipo, cantidad)
            VALUES (%s, 'entrada', 100) RETURNING 1) SELECT count(*) FROM n$q$, :inv_a), 1);

SELECT '   sesión como comprador C (id ' || set_config('app.current_user_id', :'comp_c', false) || ')';
SELECT verificacion.esperar('comprador C crea su pedido PED-0010 (filas creadas)',
  format($q$WITH n AS (INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES (%s, 'PED-0010')
            RETURNING 1) SELECT count(*) FROM n$q$, :comp_c), 1);
SELECT id_pedido AS ped10 FROM pedidos WHERE codigo_pedido = 'PED-0010' \gset
SELECT verificacion.esperar('comprador C agrega 3 kg del café de A a PED-0010 (filas creadas)',
  format($q$WITH n AS (INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
            VALUES (%s, %s, 3, 18000) RETURNING 1) SELECT count(*) FROM n$q$, :ped10, :pub1), 1);
SELECT verificacion.esperar('la reserva bajó el saldo del café de A de 48 a 45',
  'SELECT cantidad_disponible::bigint FROM publicaciones WHERE id_publicacion = ' || :pub1, 45);
SELECT verificacion.esperar('el total de PED-0010 se calculó solo (3 x 18.000)',
  'SELECT total::bigint FROM pedidos WHERE id_pedido = ' || :ped10, 54000);
SELECT verificacion.debe_fallar('comprador C agrega una línea al pedido de D',
  format($q$INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
            VALUES (%s, %s, 1, 2500)$q$, :ped2, :pub2));
SELECT verificacion.esperar('comprador C cancela PED-0010 (filas afectadas)',
  format($q$WITH u AS (UPDATE pedidos SET estado = 'cancelado' WHERE id_pedido = %s RETURNING 1)
            SELECT count(*) FROM u$q$, :ped10), 1);
SELECT verificacion.esperar('al cancelar, el saldo del café de A vuelve a 48',
  'SELECT cantidad_disponible::bigint FROM publicaciones WHERE id_publicacion = ' || :pub1, 48);

SELECT '   sesión como operador F (id ' || set_config('app.current_user_id', :'trans_f', false) || ')';
SELECT verificacion.esperar('operador F marca en tránsito un envío suyo (filas afectadas)',
  format($q$WITH u AS (UPDATE envios SET estado = 'en_transito', fecha_envio = now()
            WHERE id_pedido = %s AND observaciones LIKE '%%finca de A' RETURNING 1)
            SELECT count(*) FROM u$q$, :ped1), 1);

-- ---------------------------------------------------------------------------
\echo
\echo '-- H06 · Pagos, sesión sin usuario y cambio de usuario en la misma conexión'
SELECT '   sesión como comprador C (id ' || set_config('app.current_user_id', :'comp_c', false) || ')';
SELECT verificacion.esperar('comprador C ve el pago de su pedido',
  'SELECT count(*) FROM transacciones_pago', 1);
SELECT '   misma conexión, ahora como comprador D (id ' || set_config('app.current_user_id', :'comp_d', false) || ')';
SELECT verificacion.esperar('comprador D no ve el pago de C',
  'SELECT count(*) FROM transacciones_pago', 0);
SELECT verificacion.esperar('comprador D ve solo sus 2 pedidos',
  'SELECT count(*) FROM pedidos', 2);
SELECT verificacion.esperar('pedidos de otros compradores que alcanza a ver D',
  'SELECT count(*) FROM pedidos WHERE id_comprador <> ' || :comp_d, 0);
SELECT '   sesión como soporte E (id ' || set_config('app.current_user_id', :'sop_e', false) || ')';
SELECT verificacion.esperar('soporte no ve pagos',
  'SELECT count(*) FROM transacciones_pago', 0);
SELECT verificacion.esperar('soporte no ve conciliaciones DIAN',
  'SELECT count(*) FROM conciliaciones_dian', 0);
SELECT verificacion.esperar('soporte no ve pedidos',
  'SELECT count(*) FROM pedidos', 0);

RESET app.current_user_id;
SELECT '   sesión sin usuario (app.current_user_id vacío)';
SELECT verificacion.esperar('sin usuario: pedidos visibles', 'SELECT count(*) FROM pedidos', 0);
SELECT verificacion.esperar('sin usuario: pagos visibles', 'SELECT count(*) FROM transacciones_pago', 0);
SELECT verificacion.esperar('sin usuario: lotes visibles', 'SELECT count(*) FROM lotes_perecederos', 0);
SELECT verificacion.esperar('sin usuario: envíos visibles', 'SELECT count(*) FROM envios', 0);
SELECT verificacion.esperar('sin usuario: movimientos de bodega visibles', 'SELECT count(*) FROM movimientos_inventario', 0);
SELECT verificacion.esperar('sin usuario: solo el catálogo público (publicaciones activas)',
  'SELECT count(*) FROM publicaciones', 4);

RESET ROLE;
SET ROLE agroconnect_admin;
SELECT verificacion.esperar('administrador ve los pagos',
  'SELECT count(*) FROM transacciones_pago', 1);
RESET ROLE;

-- ---------------------------------------------------------------------------
\echo
\echo '-- H07 · Pedido vacío, pedido con dos productores y número de envíos'
SELECT verificacion.debe_fallar('el pedido vacío PED-0003 pasa a aceptado',
  $q$UPDATE pedidos SET estado = 'aceptado' WHERE codigo_pedido = 'PED-0003'$q$);
SELECT verificacion.debe_fallar('un pedido nuevo se crea directamente como aceptado',
  format($q$INSERT INTO pedidos (id_comprador, codigo_pedido, estado)
            VALUES (%s, 'PED-0099', 'aceptado')$q$, :comp_c));
SELECT verificacion.esperar('PED-0001 (ítems de A y de B) pasa a aceptado (filas afectadas)',
  $q$WITH u AS (UPDATE pedidos SET estado = 'aceptado'
     WHERE codigo_pedido = 'PED-0001' RETURNING 1) SELECT count(*) FROM u$q$, 1);
SELECT verificacion.esperar('PED-0001 queda con un envío por productor',
  'SELECT count(*) FROM envios WHERE id_pedido = ' || :ped1, 2);

-- ---------------------------------------------------------------------------
\echo
\echo '-- H08 · Una línea por publicación y una sola fuente para cada dato derivado'
SELECT verificacion.debe_fallar('línea repetida (mismo pedido y misma publicación)',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
          VALUES (%s, %s, 1, 18000)', :ped1, :pub1));
SELECT verificacion.esperar('transportistas ya no repite la cobertura en un JSONB',
  $q$SELECT count(*) FROM information_schema.columns
     WHERE table_name = 'transportistas' AND column_name = 'zona_cobertura'$q$, 0);
SELECT verificacion.esperar('el total de PED-0001 es la suma de sus líneas (2 x 18.000 + 10 x 2.500)',
  'SELECT total::bigint FROM pedidos WHERE id_pedido = ' || :ped1, 61000);
SELECT verificacion.esperar('pedidos cuyo total no coincide con sus líneas',
  $q$SELECT count(*) FROM pedidos p WHERE p.total <>
     COALESCE((SELECT sum(d.subtotal) FROM detalle_pedido d WHERE d.id_pedido = p.id_pedido), 0)$q$, 0);
INSERT INTO movimientos_inventario (id_inventario, tipo, cantidad) VALUES (:inv_a, 'salida', 30);
SELECT verificacion.esperar('la bodega de A queda en entradas menos salidas (100 - 30)',
  'SELECT stock_actual::bigint FROM inventario WHERE id_inventario = ' || :inv_a, 70);
SELECT verificacion.debe_fallar('una salida mayor que el saldo de la bodega',
  format($q$INSERT INTO movimientos_inventario (id_inventario, tipo, cantidad) VALUES (%s, 'salida', 500)$q$, :inv_a));
SELECT verificacion.debe_fallar('editar un movimiento ya registrado',
  'UPDATE movimientos_inventario SET cantidad = 1');

-- ---------------------------------------------------------------------------
\echo
\echo '-- H10 · Catálogo de restricciones y casos negativos'
SELECT '   restricciones en public: ' || count(*)
       || ' (PK ' || count(*) FILTER (WHERE contype = 'p')
       || ', FK ' || count(*) FILTER (WHERE contype = 'f')
       || ', UNIQUE ' || count(*) FILTER (WHERE contype = 'u')
       || ', CHECK ' || count(*) FILTER (WHERE contype = 'c') || ')'
FROM pg_constraint WHERE connamespace = 'public'::regnamespace;
SELECT verificacion.debe_fallar('PK repetida en roles',
  $q$INSERT INTO roles (id_rol, nombre_rol) VALUES (1, 'Rol repetido')$q$);
SELECT verificacion.debe_fallar('FK hacia un pedido que no existe',
  $q$INSERT INTO envios (id_pedido) VALUES (999999)$q$);
SELECT verificacion.debe_fallar('correo repetido',
  $q$INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena, consentimiento_datos)
     VALUES (2, 'Otro', 'Productor', 'productor.a@prueba.local', 'x', TRUE)$q$);
SELECT verificacion.debe_fallar('producto sin unidad de medida (NOT NULL)',
  $q$INSERT INTO productos (id_categoria, nombre) VALUES (1, 'Sin unidad')$q$);
SELECT verificacion.debe_fallar('línea de pedido con cantidad 0',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
          VALUES (%s, %s, 0, 2500)', :ped2, :pub1));
SELECT verificacion.debe_fallar('lote que vence antes de la cosecha',
  format($q$INSERT INTO lotes_perecederos (id_publicacion, codigo_lote, fecha_cosecha, fecha_vencimiento,
            vida_util_dias, cantidad_inicial, cantidad_disponible)
            VALUES (%s, 'L-MAL-1', current_date, current_date - 1, 5, 10, 10)$q$, :pub1));
SELECT verificacion.debe_fallar('lote con más disponible que lo cosechado',
  format($q$INSERT INTO lotes_perecederos (id_publicacion, codigo_lote, fecha_cosecha, fecha_vencimiento,
            vida_util_dias, cantidad_inicial, cantidad_disponible)
            VALUES (%s, 'L-MAL-2', current_date, current_date + 5, 5, 10, 12)$q$, :pub1));
SELECT verificacion.debe_fallar('pago confirmado antes de iniciarse',
  format($q$INSERT INTO transacciones_pago (id_pedido, metodo_pago, monto, fecha_iniciacion, fecha_confirmacion)
            VALUES (%s, 'PSE', 1000, now(), now() - interval '1 day')$q$, :ped2));
SELECT verificacion.debe_fallar('pago con monto 0',
  format($q$INSERT INTO transacciones_pago (id_pedido, metodo_pago, monto) VALUES (%s, 'PSE', 0)$q$, :ped2));
SELECT verificacion.debe_fallar('pago con un estado que no existe',
  format($q$INSERT INTO transacciones_pago (id_pedido, metodo_pago, monto, estado_transaccion)
            VALUES (%s, 'PSE', 1000, 'pagada')$q$, :ped2));
SELECT '   antes de borrar PED-0002: ' || (SELECT count(*) FROM detalle_pedido WHERE id_pedido = :ped2)
       || ' línea, saldo de pub2 = ' || (SELECT cantidad_disponible FROM publicaciones WHERE id_publicacion = :pub2);
DELETE FROM pedidos WHERE id_pedido = :ped2;
SELECT verificacion.esperar('al borrar PED-0002 su línea se borra en cascada',
  'SELECT count(*) FROM detalle_pedido WHERE id_pedido = ' || :ped2, 0);
SELECT verificacion.esperar('el saldo de pub2 recupera las 5 unidades (80 - 10 - 5 + 5)',
  'SELECT cantidad_disponible::bigint FROM publicaciones WHERE id_publicacion = ' || :pub2, 70);

-- ---------------------------------------------------------------------------
\echo
\echo '-- H12 · Sincronización por entidad con el rol de la aplicación'
SET ROLE agroconnect_app;
SELECT '   sesión como productor A (id ' || set_config('app.current_user_id', :'prod_a', false) || ')';
SELECT '   publicación pub4 antes: versión ' || sync_version || ', precio ' || precio
       || ', cantidad ' || cantidad_disponible
FROM publicaciones WHERE id_publicacion = :pub4;
SELECT 'caso 1 · evento nuevo con la versión correcta: ' || apply_entity_sync(
  '11111111-1111-4111-8111-111111111111', 'publicacion', :pub4, 0,
  '{"precio": 4500, "cantidad_disponible": 9}', now());
SELECT 'caso 2 · el mismo evento llega otra vez: ' || apply_entity_sync(
  '11111111-1111-4111-8111-111111111111', 'publicacion', :pub4, 0,
  '{"precio": 4500, "cantidad_disponible": 9}', now());
SELECT 'caso 3 · evento atrasado que conoce la versión 0: ' || apply_entity_sync(
  '22222222-2222-4222-8222-222222222222', 'publicacion', :pub4, 0,
  '{"precio": 4700, "cantidad_disponible": 8}', now());
SELECT 'caso 4 · reloj del celular 3 días atrás, versión correcta: ' || apply_entity_sync(
  '33333333-3333-4333-8333-333333333333', 'publicacion', :pub4, 1,
  '{"precio": 5000, "cantidad_disponible": 6}', now() - interval '3 days');
SELECT 'caso 5 · reloj del celular 3 días adelante, versión vieja: ' || apply_entity_sync(
  '44444444-4444-4444-8444-444444444444', 'publicacion', :pub4, 1,
  '{"precio": 5200, "cantidad_disponible": 5}', now() + interval '3 days');
BEGIN;
SELECT 'caso 6 · escritura interrumpida (ROLLBACK): ' || apply_entity_sync(
  '55555555-5555-4555-8555-555555555555', 'publicacion', :pub4, 2,
  '{"precio": 9999, "cantidad_disponible": 1}', now());
ROLLBACK;
SELECT 'caso 7 · reintento del evento interrumpido: ' || apply_entity_sync(
  '55555555-5555-4555-8555-555555555555', 'publicacion', :pub4, 2,
  '{"precio": 5100, "cantidad_disponible": 6}', now());
SELECT 'caso 8 · cliente con la función anterior (apply_publication_sync): ' || apply_publication_sync(
  '66666666-6666-4666-8666-666666666666', :pub4, 3, 5300, 6, now());
SELECT '   publicación pub4 después: versión ' || sync_version || ', precio ' || precio
       || ', cantidad ' || cantidad_disponible
FROM publicaciones WHERE id_publicacion = :pub4;
SELECT 'lote · cambio con la versión correcta: ' || apply_entity_sync(
  'aaaaaaaa-1111-4aaa-8aaa-111111111111', 'lote', :lote_a1, 1, '{"cantidad_disponible": 45}', now());
SELECT 'lote · cambio con una versión vieja: ' || apply_entity_sync(
  'aaaaaaaa-2222-4aaa-8aaa-222222222222', 'lote', :lote_a1, 1, '{"cantidad_disponible": 40}', now());
SELECT 'inventario · movimiento de entrada de 20 kg: ' || apply_inventory_movement_sync(
  '77777777-7777-4777-8777-777777777777', :inv_a, 'entrada', 20, now());
SELECT 'inventario · el mismo movimiento llega otra vez: ' || apply_inventory_movement_sync(
  '77777777-7777-4777-8777-777777777777', :inv_a, 'entrada', 20, now());
SELECT verificacion.esperar('la bodega de A sumó la entrada una sola vez (70 + 20)',
  'SELECT stock_actual::bigint FROM inventario WHERE id_inventario = ' || :inv_a, 90);
SELECT 'ajeno · productor A intenta sincronizar la publicación de B: ' || apply_entity_sync(
  '88888888-8888-4888-8888-888888888888', 'publicacion', :pub2, 0, '{"precio": 1}', now());
SELECT '   sesión como comprador C (id ' || set_config('app.current_user_id', :'comp_c', false) || ')';
SELECT 'pedido · C cancela PED-0003 desde el celular: ' || apply_entity_sync(
  '99999999-9999-4999-8999-999999999999', 'pedido', :ped3, 0, '{"estado": "cancelado"}', now());
SELECT 'pedido · el mismo evento llega otra vez: ' || apply_entity_sync(
  '99999999-9999-4999-8999-999999999999', 'pedido', :ped3, 0, '{"estado": "cancelado"}', now());
SELECT 'pedido · otro cambio basado en la versión 0: ' || apply_entity_sync(
  '99999999-aaaa-4999-8999-aaaaaaaaaaaa', 'pedido', :ped3, 0, '{"direccion_entrega": "Calle 1"}', now());
RESET ROLE;
SELECT '   evento ' || left(uuid_local::text, 8) || ' · ' || entity_type || ' -> ' || status
       || coalesce(' · ' || error_message, '')
FROM sync_events ORDER BY server_timestamp, uuid_local;
SELECT verificacion.esperar('eventos guardados (el interrumpido no dejó rastro antes del reintento)',
  'SELECT count(*) FROM sync_events', 12);
