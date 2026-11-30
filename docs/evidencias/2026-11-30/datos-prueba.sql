-- Datos mínimos para las pruebas del esquema comercial.
-- Dos productores, dos compradores, soporte y un operador logístico, con
-- publicaciones, lotes, pedidos, un pago, envíos y una bodega.
-- Se cargan como administrador de la base; las pruebas de permisos usan después
-- el rol real de la aplicación.

\pset tuples_only on
\pset format unaligned
\set VERBOSITY terse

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

INSERT INTO inventario (id_usuario, id_producto, stock_actual, stock_minimo) VALUES (:prod_a, :cafe, 0, 10);
SELECT id_inventario AS inv_a FROM inventario WHERE id_usuario = :prod_a \gset

INSERT INTO transportistas (id_usuario, vehiculo, capacidad_kg) VALUES (:trans_f, 'Camión NHR', 3000);
SELECT id_transportista AS tr_f FROM transportistas WHERE id_usuario = :trans_f \gset
INSERT INTO zonas_cobertura (id_transportista, nombre_zona, departamento, municipios, radio_km)
VALUES (:tr_f, 'Quindío centro', 'Quindío', ARRAY['Armenia', 'Calarcá', 'Circasia'], 25);

INSERT INTO lotes_perecederos (id_publicacion, codigo_lote, fecha_cosecha, fecha_vencimiento,
                               vida_util_dias, cantidad_inicial, cantidad_disponible) VALUES
  (:pub1, 'L-A-001', current_date - 5, current_date + 25, 30, 50, 50),
  (:pub2, 'L-B-001', current_date - 2, current_date + 8, 10, 80, 80);
SELECT id_lote AS lote_a1 FROM lotes_perecederos WHERE codigo_lote = 'L-A-001' \gset

INSERT INTO pedidos (id_comprador, codigo_pedido) VALUES
  (:comp_c, 'PED-0001'),   -- ítems de dos productores
  (:comp_d, 'PED-0002'),   -- un ítem del productor B
  (:comp_c, 'PED-0003'),   -- pedido vacío
  (:comp_c, 'PED-0004'),   -- concurrencia, sesión 1
  (:comp_d, 'PED-0005');   -- concurrencia, sesión 2
SELECT id_pedido AS ped1 FROM pedidos WHERE codigo_pedido = 'PED-0001' \gset
SELECT id_pedido AS ped2 FROM pedidos WHERE codigo_pedido = 'PED-0002' \gset
SELECT id_pedido AS ped3 FROM pedidos WHERE codigo_pedido = 'PED-0003' \gset

INSERT INTO detalle_pedido (id_pedido, id_publicacion, cantidad, precio_unitario) VALUES
  (:ped1, :pub1,  2, 18000),
  (:ped1, :pub2, 10,  2500),
  (:ped2, :pub2,  5,  2500);
INSERT INTO transacciones_pago (id_pedido, metodo_pago, monto, estado_transaccion)
VALUES (:ped1, 'Nequi', 61000, 'aprobada');
INSERT INTO envios (id_pedido, id_transportista, observaciones) VALUES
  (:ped1, :tr_f, 'Despacho desde la finca de A'),
  (:ped1, :tr_f, 'Despacho desde la finca de B');

SELECT '   datos: ' || (SELECT count(*) FROM usuarios) || ' usuarios, '
       || (SELECT count(*) FROM publicaciones) || ' publicaciones, '
       || (SELECT count(*) FROM pedidos) || ' pedidos, '
       || (SELECT count(*) FROM detalle_pedido) || ' líneas, '
       || (SELECT count(*) FROM lotes_perecederos) || ' lotes, '
       || (SELECT count(*) FROM envios) || ' envíos, '
       || (SELECT count(*) FROM transacciones_pago) || ' pago';
