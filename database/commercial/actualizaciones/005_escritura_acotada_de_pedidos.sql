-- =============================================================================
-- Actualización 005 del esquema comercial de AgroConnect
--
-- Escritura acotada de pedidos y de sus líneas con el rol de la aplicación.
--
-- La revisión independiente de seguridad de esta rama reportó (a) y (b), dos escrituras
-- que las actualizaciones 002 a 004 no cierran; se reprodujeron con el rol real
-- agroconnect_app sobre el esquema con 001 a 004. La (c) ya figuraba como R1 en el
-- ADR-033 y se cierra en el mismo lugar, que es donde se conceden los privilegios:
--
--   (a) El comprador borra un pedido «entregado». comprador_pedidos es FOR ALL y el
--       rol tiene DELETE sobre pedidos; el ON DELETE CASCADE hacia detalle_pedido
--       dispara tg_liberar_stock_detalle (integrity.sql:8-23), que devuelve el stock
--       de las líneas con stock_liberado = FALSE. La máquina de estados de la 003
--       solo cubre INSERT OR UPDATE OF estado, así que borrar no pasa por ella. Solo
--       lo frenan los pagos o los envíos por clave foránea. Saldo medido: de 6 a 10
--       con un pedido entregado de 4 unidades.
--   (b) El comprador agrega líneas a un pedido que no está «pendiente». La política
--       comprador_detalle_insertar (001) solo comprueba que el pedido sea suyo. En un
--       pedido «cancelado» la línea reserva stock y nadie lo libera (la cancelación
--       ya ocurrió); en uno «entregado» cambia el total de un pedido cerrado. Saldo
--       medido: de 10 a 7 y línea con stock_liberado = FALSE; total de 18.000 a 54.000.
--   (c) El comprador escribe pedidos.total con UPDATE (R1 del ADR-033): el rol tiene
--       UPDATE sobre toda la fila y el total derivado (ADR-030) no está protegido.
--
-- Se aplica sobre la línea base y las actualizaciones 001 a 004, y conserva los
-- datos existentes (no reescribe ninguna fila). Debe correr en una sola
-- transacción: si algo falla, la base queda como estaba.
--
--   psql -v ON_ERROR_STOP=1 --single-transaction -f 005_escritura_acotada_de_pedidos.sql
--
-- Decisiones (corrección conservadora):
--   1. DELETE sobre pedidos: se quita al rol de la aplicación. Cancelar es un UPDATE
--      de estado (RF-07), no un borrado. No existe una política solo de DELETE:
--      comprador_pedidos es FOR ALL y la necesitan SELECT, INSERT y UPDATE; sin el
--      privilegio, PostgreSQL rechaza la orden antes de evaluar políticas. El
--      dueño de las tablas y agroconnect_admin siguen pudiendo borrar (cargas,
--      restauraciones): el cierre completo es el contrato de roles del ADR-033 §5.2.
--   2. UPDATE sobre pedidos: se reemplaza por UPDATE (estado, direccion_entrega).
--      Son las dos columnas que cambia apply_entity_sync para un pedido y las que el
--      comprador necesita (cancelar, corregir la dirección). total y sync_version no
--      las escribe la aplicación: el total lo calcula fn_recalcular_total_pedido
--      (SECURITY DEFINER) y la versión, tg_sync_version_pedidos; ninguno de los dos
--      depende del privilegio del rol que escribe. Los privilegios por columna no
--      se comprueban sobre lo que un disparador deja en NEW.
--   3. Líneas de pedido: solo un pedido «pendiente» admite agregar, cambiar o quitar
--      líneas. Un pedido aceptado, enviado o entregado ya comprometió su reserva y
--      uno cancelado ya devolvió la suya. Va en un disparador propio y no en
--      fn_validar_stock_pedido: esa función solo corre al insertar y cambiarla
--      obligaría a repetir sus atributos (CREATE OR REPLACE los reinicia).
--      Alcance exacto del disparador:
--        INSERT                          siempre exige pedido pendiente (incluso con
--                                        stock_liberado = TRUE: la reserva igual baja
--                                        el saldo).
--        UPDATE OF id_pedido, id_publicacion, cantidad, precio_unitario
--                                        exige pendiente el pedido anterior y el nuevo.
--                                        stock_liberado queda fuera: lo marca la
--                                        cancelación (fn_liberar_stock_pedido, 004) cuando
--                                        el pedido ya está cancelado.
--        DELETE                          exige pendiente salvo que la línea ya esté
--                                        liberada: borrarla no mueve stock
--                                        (fn_liberar_stock_detalle solo devuelve las que
--                                        siguen reservadas). Así sigue siendo posible
--                                        limpiar líneas de pedidos cancelados, y la
--                                        prueba 004 sigue comprobando que no devuelven nada.
--      Si el pedido no está a la vista: en un DELETE es la cascada de borrar el pedido
--      y pasa (el borrado del pedido lo decide el privilegio de la decisión 1); en un
--      INSERT o UPDATE se rechaza con el mismo código de la clave foránea, de modo que
--      la guarda falla cerrada si su dueño no ve el pedido (FORCE ROW LEVEL SECURITY con
--      un dueño sin BYPASSRLS, ADR-033 §5.2) y no abierta.
--      El disparador bloquea la fila del pedido (FOR NO KEY UPDATE) mientras decide:
--      sin eso, una cancelación concurrente podría liberar el stock sin ver una línea
--      que otra sesión acaba de agregar, y quedaría una reserva huérfana. El bloqueo
--      es el mismo que la línea ya tomaba después, al recalcular el total.
--
-- Cargas históricas o correcciones con el dueño de las tablas: apague
-- tg_exigir_pedido_pendiente solo durante la carga (ALTER TABLE detalle_pedido
-- DISABLE TRIGGER ... y vuelva a activarlo), como ya se hace con
-- tg_validar_pedido_con_items y tg_validar_transicion_pedido.
--
-- Datos existentes: la actualización no los corrige, avisa. Una línea agregada por la
-- ruta (b) a un pedido cancelado antes de esta actualización sigue reservando stock;
-- la 004 avisa de ellas y fn_liberar_stock_pedido(id_pedido) las devuelve.
-- =============================================================================

DO $$
BEGIN
  -- Dos IF: PL/pgSQL planifica la consulta de un IF al llegar a él, no antes.
  IF to_regclass('esquema_version') IS NULL THEN
    RAISE EXCEPTION 'La actualización 005 requiere la 004 aplicada antes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM esquema_version WHERE version = 4) THEN
    RAISE EXCEPTION 'La actualización 005 requiere la 004 aplicada antes';
  END IF;
  IF EXISTS (SELECT 1 FROM esquema_version WHERE version = 5) THEN
    RAISE EXCEPTION 'La actualización 005 ya está aplicada en esta base';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- Privilegios del rol de la aplicación sobre pedidos.
-- -----------------------------------------------------------------------------
REVOKE DELETE ON pedidos FROM agroconnect_app;
REVOKE UPDATE ON pedidos FROM agroconnect_app;
GRANT UPDATE (estado, direccion_entrega) ON pedidos TO agroconnect_app;

-- -----------------------------------------------------------------------------
-- Las líneas de un pedido solo cambian mientras el pedido está pendiente.
-- SECURITY DEFINER con search_path fijo (ADR-030 §2): lee pedidos sin depender de
-- lo que RLS deje ver a quien escribe.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_exigir_pedido_pendiente()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido BIGINT;
  v_estado TEXT;
BEGIN
  -- Borrar una línea ya liberada no mueve stock: se permite en cualquier estado.
  IF TG_OP = 'DELETE' AND OLD.stock_liberado THEN
    RETURN OLD;
  END IF;

  -- Pedidos que toca la operación: el de la fila anterior y, si la línea cambia de
  -- pedido, el de la nueva. Se recorren en orden de id para no cruzar bloqueos.
  FOR v_pedido IN
    SELECT DISTINCT t.id
    FROM unnest(ARRAY[
      CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN OLD.id_pedido END,
      CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN NEW.id_pedido END
    ]) AS t(id)
    WHERE t.id IS NOT NULL
    ORDER BY t.id
  LOOP
    SELECT estado::text INTO v_estado
    FROM pedidos
    WHERE id_pedido = v_pedido
    FOR NO KEY UPDATE;

    IF NOT FOUND THEN
      -- DELETE: el pedido se está borrando y esta es la cascada.
      IF TG_OP = 'DELETE' THEN
        CONTINUE;
      END IF;
      -- INSERT o UPDATE: sin pedido a la vista no hay con qué comprobar. Se rechaza
      -- igual que la clave foránea, así que si quien ejecuta la función no ve el pedido
      -- (RLS, con FORCE y un dueño sin BYPASSRLS) la guarda falla cerrada y no abierta.
      RAISE EXCEPTION 'El pedido % no existe o la guarda de líneas no lo ve', v_pedido
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF v_estado IS DISTINCT FROM 'pendiente' THEN
      RAISE EXCEPTION 'No se pueden agregar, cambiar ni quitar líneas del pedido %: está % y solo un pedido pendiente las admite',
        v_pedido, coalesce(v_estado, 'sin estado')
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;

  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

COMMENT ON FUNCTION fn_exigir_pedido_pendiente() IS
  'Actualización 005: agregar, cambiar o quitar líneas de detalle_pedido exige que el pedido esté pendiente (borrar una línea ya liberada no mueve stock y se permite).';

-- Corre antes que tg_fijar_precio_detalle y tg_validar_stock (orden alfabético de
-- los BEFORE INSERT): un pedido que no admite líneas se rechaza antes de reservar.
DROP TRIGGER IF EXISTS tg_exigir_pedido_pendiente ON detalle_pedido;
CREATE TRIGGER tg_exigir_pedido_pendiente
BEFORE INSERT OR DELETE OR UPDATE OF id_pedido, id_publicacion, cantidad, precio_unitario ON detalle_pedido
FOR EACH ROW EXECUTE FUNCTION fn_exigir_pedido_pendiente();

INSERT INTO esquema_version (version, descripcion)
VALUES (5, 'Escritura acotada de pedidos: el comprador no borra pedidos ni escribe el total, y las líneas solo cambian con el pedido pendiente');
