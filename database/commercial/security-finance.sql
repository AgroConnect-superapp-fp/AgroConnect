-- H06: datos financieros. Solo el comprador propietario y el administrador.
-- Ejecutar después de security-rls-fix.sql: usa rls_owns_order(), que devuelve
-- falso cuando la sesión no tiene usuario en vez de lanzar un error de
-- conversión a BIGINT.
ALTER TABLE transacciones_pago ENABLE ROW LEVEL SECURITY;
ALTER TABLE conciliaciones_dian ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS comprador_transacciones ON transacciones_pago;
CREATE POLICY comprador_transacciones ON transacciones_pago
  FOR SELECT TO agroconnect_app
  USING (rls_owns_order(id_pedido));

DROP POLICY IF EXISTS admin_transacciones ON transacciones_pago;
CREATE POLICY admin_transacciones ON transacciones_pago
  FOR ALL TO agroconnect_admin USING (true);

DROP POLICY IF EXISTS admin_conciliaciones ON conciliaciones_dian;
CREATE POLICY admin_conciliaciones ON conciliaciones_dian
  FOR ALL TO agroconnect_admin USING (true);

GRANT SELECT, INSERT, UPDATE ON transacciones_pago TO agroconnect_app;
GRANT SELECT ON conciliaciones_dian TO agroconnect_app;
