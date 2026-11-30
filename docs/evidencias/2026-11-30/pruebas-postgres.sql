-- Pruebas de cierre de la auditoría de datos (H02, H04-H08, H10-H12).
-- Se ejecutan sobre una base nueva creada con database/commercial/*.sql.
-- Cada resultado empieza por OK, FALLA o ERROR. Las líneas con sangría
-- son informativas.

\pset tuples_only on
\pset format unaligned
\set VERBOSITY terse

-- Funciones de apoyo. Van en un esquema aparte para no alterar el inventario
-- del esquema public.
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

-- Devuelve el plan real de una consulta (sin costos estimados).
CREATE FUNCTION verificacion.plan(etiqueta text, consulta text)
RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE linea text;
BEGIN
  RETURN NEXT etiqueta;
  FOR linea IN EXECUTE 'EXPLAIN (ANALYZE, COSTS OFF) ' || consulta LOOP
    IF linea NOT LIKE 'Planning Time%' THEN
      RETURN NEXT '   ' || linea;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Datos de prueba
-- ---------------------------------------------------------------------------
INSERT INTO usuarios (id_rol, nombre, apellido, email, contrasena,
                      consentimiento_datos, fecha_consentimiento, version_politica_aceptada)
SELECT r.id_rol, d.nombre, d.apellido, d.email, 'sin-hash-prueba', TRUE, now(), '1.0'
FROM (VALUES
  ('Productor',          'Productor', 'A', 'productor.a@prueba.local'),
  ('Productor',          'Productor', 'B', 'productor.b@prueba.local'),
  ('Comprador B2C',      'Comprador', 'C', 'comprador.c@prueba.local'),
  ('Comprador B2B',      'Comprador', 'D', 'comprador.d@prueba.local'),
  ('Soporte',            'Soporte',   'E', 'soporte.e@prueba.local'),
  ('Operador Logístico', 'Operador',  'F', 'operador.f@prueba.local')
) AS d(rol, nombre, apellido, email)
JOIN roles r ON r.nombre_rol = d.rol;

SELECT id_usuario AS prod_a  FROM usuarios WHERE email = 'productor.a@prueba.local' \gset
SELECT id_usuario AS prod_b  FROM usuarios WHERE email = 'productor.b@prueba.local' \gset
SELECT id_usuario AS comp_c  FROM usuarios WHERE email = 'comprador.c@prueba.local' \gset
SELECT id_usuario AS comp_d  FROM usuarios WHERE email = 'comprador.d@prueba.local' \gset
SELECT id_usuario AS sop_e   FROM usuarios WHERE email = 'soporte.e@prueba.local' \gset
SELECT id_usuario AS trans_f FROM usuarios WHERE email = 'operador.f@prueba.local' \gset

INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT id_categoria, 'Café pergamino', 'kg' FROM categorias WHERE nombre_categoria = 'Café';
INSERT INTO productos (id_categoria, nombre, unidad_medida)
SELECT id_categoria, 'Plátano hartón', 'kg' FROM categorias WHERE nombre_categoria = 'Plátano';
SELECT id_producto AS cafe    FROM productos WHERE nombre = 'Café pergamino' \gset
SELECT id_producto AS platano FROM productos WHERE nombre = 'Plátano hartón' \gset

INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, descripcion) VALUES
  (:prod_a, :cafe,    18000, 50, 'pub1 café de A'),
  (:prod_b, :platano,  2500, 80, 'pub2 plátano de B'),
  (:prod_a, :cafe,     4500, 10, 'pub3 saldo 10 para la prueba de concurrencia'),
  (:prod_a, :cafe,     4000, 10, 'pub4 prueba de sincronización');
SELECT id_publicacion AS pub1 FROM publicaciones WHERE descripcion = 'pub1 café de A' \gset
SELECT id_publicacion AS pub2 FROM publicaciones WHERE descripcion = 'pub2 plátano de B' \gset
SELECT id_publicacion AS pub4 FROM publicaciones WHERE descripcion = 'pub4 prueba de sincronización' \gset

INSERT INTO transportistas (id_usuario, vehiculo, capacidad_kg) VALUES (:trans_f, 'Camión NHR', 3000);
SELECT id_transportista AS tr_f FROM transportistas WHERE id_usuario = :trans_f \gset
INSERT INTO zonas_cobertura (id_transportista, nombre_zona, departamento, municipios, radio_km)
VALUES (:tr_f, 'Quindío centro', 'Quindío', ARRAY['Armenia', 'Calarcá', 'Circasia'], 25);

INSERT INTO lotes_perecederos (id_publicacion, codigo_lote, fecha_cosecha, fecha_vencimiento,
                               vida_util_dias, cantidad_inicial, cantidad_disponible) VALUES
  (:pub1, 'L-A-001', current_date - 5, current_date + 25, 30, 50, 50),
  (:pub2, 'L-B-001', current_date - 2, current_date + 8, 10, 80, 80);

INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES
  (:comp_c, 'PED-0001'),   -- ítems de dos productores
  (:comp_d, 'PED-0002'),   -- un ítem del productor B
  (:comp_c, 'PED-0003'),   -- pedido vacío
  (:comp_c, 'PED-0004'),   -- concurrencia, sesión 1
  (:comp_d, 'PED-0005');   -- concurrencia, sesión 2
SELECT id_pedido AS ped1 FROM pedidos WHERE codigo_pedido = 'PED-0001' \gset
SELECT id_pedido AS ped2 FROM pedidos WHERE codigo_pedido = 'PED-0002' \gset

INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario) VALUES
  (:ped1, :pub1,  2, 18000),
  (:ped1, :pub2, 10,  2500),
  (:ped2, :pub2,  5,  2500);
INSERT INTO transacciones_pago (id_pedido, metodo_pago, monto, estado_transaccion)
VALUES (:ped1, 'Nequi', 61000, 'aprobada');

SELECT '   datos: ' || (SELECT count(*) FROM usuarios) || ' usuarios, '
       || (SELECT count(*) FROM publicaciones) || ' publicaciones, '
       || (SELECT count(*) FROM pedidos) || ' pedidos, '
       || (SELECT count(*) FROM detalle_pedido) || ' líneas de pedido, '
       || (SELECT count(*) FROM lotes_perecederos) || ' lotes, '
       || (SELECT count(*) FROM transacciones_pago) || ' pago';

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
\echo '-- H05 · Acceso por fila según el actor (rol agroconnect_app)'
SELECT '   ' || relname || ': RLS ' || CASE WHEN relrowsecurity THEN 'activo' ELSE 'INACTIVO' END
       || ', ' || (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname) || ' políticas'
FROM pg_class c
WHERE relname IN ('publicaciones', 'inventario', 'pedidos', 'detalle_pedido', 'envios',
                  'lotes_perecederos', 'transacciones_pago', 'conciliaciones_dian')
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
SELECT verificacion.esperar('comprador C no ve lotes de los productores',
  'SELECT count(*) FROM lotes_perecederos', 0);

SELECT '   sesión como operador F (id ' || set_config('app.current_user_id', :'trans_f', false) || ')';
SELECT verificacion.esperar('operador F no ve pedidos ajenos',
  'SELECT count(*) FROM pedidos', 0);

RESET ROLE;
-- Los envíos se crean como administrador de la base, antes de probar al operador.
INSERT INTO envios (id_pedido, id_transportista, observaciones) VALUES
  (:ped1, :tr_f, 'Despacho desde la finca de A'),
  (:ped1, :tr_f, 'Despacho desde la finca de B');
SET ROLE agroconnect_app;
SELECT '   sesión como operador F (id ' || set_config('app.current_user_id', :'trans_f', false) || ')';
SELECT verificacion.esperar('operador F ve los envíos que tiene asignados',
  'SELECT count(*) FROM envios', 2);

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
SELECT verificacion.esperar('sin usuario: publicaciones visibles', 'SELECT count(*) FROM publicaciones', 0);
SELECT verificacion.esperar('sin usuario: envíos visibles', 'SELECT count(*) FROM envios', 0);

RESET ROLE;
SET ROLE agroconnect_admin;
SELECT verificacion.esperar('administrador ve los pagos',
  'SELECT count(*) FROM transacciones_pago', 1);
RESET ROLE;
SELECT '   TLS en este servidor local: ssl = ' || current_setting('ssl');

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
\echo '-- H08 · Una línea por publicación dentro de un pedido'
SELECT verificacion.debe_fallar('línea repetida (mismo pedido y misma publicación)',
  format('INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario)
          VALUES (%s, %s, 1, 18000)', :ped1, :pub1));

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
\echo '-- H11 · Planes de ejecución con 5.000 filas por tabla'
INSERT INTO publicaciones (id_usuario, id_producto, precio, cantidad_disponible, estado, fecha_publicacion)
SELECT CASE WHEN g % 2 = 0 THEN :prod_a ELSE :prod_b END, :cafe, 1000 + g, 100,
       (CASE WHEN g % 10 = 0 THEN 'pausado' ELSE 'activo' END)::estado_publicacion_enum,
       now() - make_interval(mins => g)
FROM generate_series(1, 5000) AS g;

INSERT INTO pedidos (id_comprador, codigo_pedido, estado, fecha_pedido)
SELECT CASE WHEN g % 2 = 0 THEN :comp_c ELSE :comp_d END, 'VOL-' || g,
       (CASE WHEN g % 5 = 0 THEN 'cancelado' ELSE 'pendiente' END)::estado_pedido_enum,
       now() - make_interval(mins => g)
FROM generate_series(1, 5000) AS g;

WITH pubs AS (
  SELECT array_agg(id_publicacion ORDER BY id_publicacion) AS ids
  FROM (SELECT id_publicacion FROM publicaciones WHERE descripcion IS NULL
        ORDER BY id_publicacion LIMIT 50) s
)
INSERT INTO lotes_perecederos (id_publicacion, codigo_lote, fecha_cosecha, fecha_vencimiento,
                               vida_util_dias, cantidad_inicial, cantidad_disponible)
SELECT pubs.ids[1 + g % 50], 'VOL-L-' || g, current_date - 10, current_date + (g % 60) + 1, 30, 100, 100
FROM generate_series(1, 5000) AS g, pubs;

ANALYZE;
SELECT '   volumen: ' || (SELECT count(*) FROM publicaciones) || ' publicaciones, '
       || (SELECT count(*) FROM pedidos) || ' pedidos, '
       || (SELECT count(*) FROM lotes_perecederos) || ' lotes';
SELECT min(id_publicacion) AS pub_vol FROM publicaciones WHERE descripcion IS NULL \gset

SELECT verificacion.plan('Q1 publicaciones activas de un productor, más recientes primero',
  format($q$SELECT id_publicacion, precio FROM publicaciones
            WHERE id_usuario = %s AND estado = 'activo'
            ORDER BY fecha_publicacion DESC LIMIT 20$q$, :prod_b));
SELECT verificacion.plan('Q2 pedidos pendientes de un comprador, más recientes primero',
  format($q$SELECT id_pedido, codigo_pedido FROM pedidos
            WHERE id_comprador = %s AND estado = 'pendiente'
            ORDER BY fecha_pedido DESC LIMIT 20$q$, :comp_d));

DROP INDEX idx_lotes_publicacion_vencimiento;
DROP INDEX idx_lotes_publicacion;
ANALYZE lotes_perecederos;
SELECT verificacion.plan('Q3 lotes de una publicación por vencimiento · ANTES (sin índices de lotes)',
  format($q$SELECT id_lote, fecha_vencimiento FROM lotes_perecederos
            WHERE id_publicacion = %s ORDER BY fecha_vencimiento LIMIT 20$q$, :pub_vol));
CREATE INDEX idx_lotes_publicacion ON lotes_perecederos(id_publicacion);
CREATE INDEX idx_lotes_publicacion_vencimiento ON lotes_perecederos(id_publicacion, fecha_vencimiento);
ANALYZE lotes_perecederos;
SELECT verificacion.plan('Q3 lotes de una publicación por vencimiento · DESPUÉS (índice compuesto)',
  format($q$SELECT id_lote, fecha_vencimiento FROM lotes_perecederos
            WHERE id_publicacion = %s ORDER BY fecha_vencimiento LIMIT 20$q$, :pub_vol));

SELECT '   índices sobre usuarios(email): ' || string_agg(indexname, ', ' ORDER BY indexname)
FROM pg_indexes WHERE tablename = 'usuarios' AND indexdef LIKE '%(email)%';
SELECT verificacion.esperar('usuarios(email) queda con un solo índice, el de la restricción UNIQUE',
  $q$SELECT count(*) FROM pg_indexes WHERE tablename = 'usuarios' AND indexdef LIKE '%(email)%'$q$, 1);

-- ---------------------------------------------------------------------------
\echo
\echo '-- H12 · Sincronización: versión del servidor, reintentos y fallos'
SELECT '   publicación pub4 antes: versión ' || sync_version || ', precio ' || precio
       || ', cantidad ' || cantidad_disponible
FROM publicaciones WHERE id_publicacion = :pub4;
SELECT 'caso 1 · evento nuevo con la versión correcta: '
       || apply_publication_sync('11111111-1111-4111-8111-111111111111', :pub4, 0, 4500, 9, now());
SELECT 'caso 2 · el mismo evento llega otra vez: '
       || apply_publication_sync('11111111-1111-4111-8111-111111111111', :pub4, 0, 4500, 9, now());
SELECT 'caso 3 · evento atrasado que conoce la versión 0: '
       || apply_publication_sync('22222222-2222-4222-8222-222222222222', :pub4, 0, 4700, 8, now());
SELECT 'caso 4 · reloj del celular 3 días atrás, versión correcta: '
       || apply_publication_sync('33333333-3333-4333-8333-333333333333', :pub4, 1, 5000, 6, now() - interval '3 days');
SELECT 'caso 5 · reloj del celular 3 días adelante, versión vieja: '
       || apply_publication_sync('44444444-4444-4444-8444-444444444444', :pub4, 1, 5200, 5, now() + interval '3 days');
BEGIN;
SELECT 'caso 6 · escritura interrumpida (ROLLBACK): '
       || apply_publication_sync('55555555-5555-4555-8555-555555555555', :pub4, 2, 9999, 1, now());
ROLLBACK;
SELECT 'caso 7 · reintento del evento interrumpido: '
       || apply_publication_sync('55555555-5555-4555-8555-555555555555', :pub4, 2, 5100, 6, now());
SELECT '   publicación pub4 después: versión ' || sync_version || ', precio ' || precio
       || ', cantidad ' || cantidad_disponible
FROM publicaciones WHERE id_publicacion = :pub4;
SELECT '   evento ' || left(uuid_local::text, 8) || ' -> ' || status
       || coalesce(' · ' || error_message, '')
FROM sync_events ORDER BY server_timestamp, uuid_local;
SELECT verificacion.esperar('eventos guardados (el interrumpido no dejó rastro antes del reintento)',
  'SELECT count(*) FROM sync_events', 5);
