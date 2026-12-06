-- =============================================================================
-- Actualización 004 del esquema comercial de AgroConnect
--
-- E3(c) · Liberación de stock idempotente al cancelar un pedido.
--
-- El problema (integrity.sql:25-46): al cancelar, fn_liberar_stock_pedido_cancelado
-- marcaba las líneas con stock_liberado = TRUE y después sumaba la cantidad de
-- TODAS las líneas marcadas, protegida solo por
--   NOT EXISTS (SELECT 1 FROM movimientos_inventario m WHERE m.id_inventario IS NULL ...)
-- y movimientos_inventario.id_inventario es NOT NULL (schema.sql:160): la condición
-- nunca se cumple y la guarda no protege nada. Cancelar, reabrir y volver a cancelar
-- sumaba las unidades otra vez (saldo 10 -> 17 -> 24 con un pedido de 7 unidades).
-- Con el rol de la aplicación el comprador podía hacerlo solo, porque
-- comprador_pedidos le permite cambiar el estado de sus pedidos.
--
-- La corrección: la marca stock_liberado (ya existe en detalle_pedido) pasa a ser
-- la guarda, y marcar y devolver ocurren en una sola sentencia. Solo se devuelve
-- lo que esa sentencia acaba de marcar, así que repetir la llamada, o que dos
-- sesiones cancelen a la vez, no devuelve nada dos veces.
--
-- Esta actualización va después de la 003: la máquina de estados ya impide reabrir
-- un pedido cancelado por las vías normales. La idempotencia no depende de eso: la
-- reapertura sigue siendo posible para el dueño de las tablas, en una restauración
-- o en una carga, y la función se puede llamar más de una vez (por ejemplo, desde
-- un proceso que venza pedidos sin pago).
--
-- Se aplica sobre la línea base y las actualizaciones 001 a 003, y conserva los
-- datos existentes. Debe correr en una sola transacción: si algo falla, la base
-- queda como estaba.
--
--   psql -v ON_ERROR_STOP=1 --single-transaction -f 004_liberacion_idempotente_de_stock.sql
--
-- Datos existentes: la actualización no los corrige, avisa. Si hubo reaperturas
-- antes de esta actualización, hay líneas de pedidos vivos con el stock ya liberado
-- (el pedido volvió a «pendiente» sin reservar de nuevo) y el saldo de esa
-- publicación pudo quedar inflado. Para repasarlas:
--   SELECT d.id_pedido, d.id_publicacion, d.cantidad
--   FROM detalle_pedido d JOIN pedidos p USING (id_pedido)
--   WHERE d.stock_liberado AND p.estado IS DISTINCT FROM 'cancelado';
-- y para devolver el stock que un pedido cancelado dejó reservado:
--   SELECT fn_liberar_stock_pedido(id_pedido) FROM pedidos WHERE estado = 'cancelado'
--     AND EXISTS (SELECT 1 FROM detalle_pedido d WHERE d.id_pedido = pedidos.id_pedido AND NOT d.stock_liberado);
-- =============================================================================

DO $$
BEGIN
  -- Dos IF: PL/pgSQL planifica la consulta de un IF al llegar a él, no antes.
  IF to_regclass('esquema_version') IS NULL THEN
    RAISE EXCEPTION 'La actualización 004 requiere la 003 aplicada antes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM esquema_version WHERE version = 3) THEN
    RAISE EXCEPTION 'La actualización 004 requiere la 003 aplicada antes';
  END IF;
  IF EXISTS (SELECT 1 FROM esquema_version WHERE version = 4) THEN
    RAISE EXCEPTION 'La actualización 004 ya está aplicada en esta base';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- Libera el stock de un pedido cancelado y devuelve cuántas líneas liberó.
-- Idempotente: una línea ya liberada no se vuelve a sumar. Un pedido que no está
-- cancelado no se toca, de modo que stock_liberado = TRUE implica pedido cancelado.
--
-- Solo la ejecutan el disparador de cancelación (que corre como dueño) y la
-- administración. El rol de la aplicación no: liberar es una decisión del servidor
-- y esta función no sabe de quién es el pedido.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_liberar_stock_pedido(p_pedido BIGINT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lineas INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pedidos WHERE id_pedido = p_pedido AND estado = 'cancelado') THEN
    RETURN 0;
  END IF;

  -- «liberadas» marca solo las líneas que seguían sin liberar y devuelve esas
  -- filas; la segunda sentencia suma únicamente lo que acaba de marcarse. Dos
  -- sesiones simultáneas no marcan la misma línea: la segunda espera el bloqueo,
  -- vuelve a evaluar NOT stock_liberado y ya no la encuentra.
  WITH liberadas AS (
    UPDATE detalle_pedido
    SET stock_liberado = TRUE
    WHERE id_pedido = p_pedido AND NOT stock_liberado
    RETURNING id_publicacion, cantidad
  ), repuestas AS (
    UPDATE publicaciones p
    SET cantidad_disponible = p.cantidad_disponible + l.cantidad
    FROM (SELECT id_publicacion, sum(cantidad) AS cantidad
          FROM liberadas
          GROUP BY id_publicacion) l
    WHERE p.id_publicacion = l.id_publicacion
    RETURNING p.id_publicacion
  )
  SELECT count(*) INTO v_lineas FROM liberadas;

  RETURN v_lineas;
END;
$$;

COMMENT ON FUNCTION fn_liberar_stock_pedido(BIGINT) IS
  'E3(c): devuelve a las publicaciones el stock reservado por un pedido cancelado, una sola vez por línea (marca stock_liberado).';

REVOKE ALL ON FUNCTION fn_liberar_stock_pedido(BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fn_liberar_stock_pedido(BIGINT) TO agroconnect_admin;

-- -----------------------------------------------------------------------------
-- El disparador de cancelación solo decide cuándo liberar; el trabajo y la guarda
-- viven en fn_liberar_stock_pedido. CREATE OR REPLACE reinicia los atributos, por
-- eso se repiten SECURITY DEFINER y search_path (ADR-030 §2). El disparador
-- tg_liberar_stock_pedido_cancelado (AFTER UPDATE OF estado) no cambia.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_liberar_stock_pedido_cancelado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.estado = 'cancelado' AND OLD.estado IS DISTINCT FROM 'cancelado' THEN
    PERFORM fn_liberar_stock_pedido(NEW.id_pedido);
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- Aviso sobre datos anteriores (no modifica nada).
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_reabiertas BIGINT;
  v_pendientes BIGINT;
BEGIN
  SELECT count(*) INTO v_reabiertas
  FROM detalle_pedido d JOIN pedidos p USING (id_pedido)
  WHERE d.stock_liberado AND p.estado IS DISTINCT FROM 'cancelado';

  SELECT count(*) INTO v_pendientes
  FROM detalle_pedido d JOIN pedidos p USING (id_pedido)
  WHERE NOT d.stock_liberado AND p.estado = 'cancelado';

  IF v_reabiertas > 0 THEN
    RAISE WARNING '% línea(s) de pedidos no cancelados tienen el stock liberado (reapertura anterior a la 004): revise el saldo de sus publicaciones', v_reabiertas;
  END IF;
  IF v_pendientes > 0 THEN
    RAISE WARNING '% línea(s) de pedidos cancelados siguen con el stock reservado: se devuelve con fn_liberar_stock_pedido(id_pedido)', v_pendientes;
  END IF;
END $$;

INSERT INTO esquema_version (version, descripcion)
VALUES (4, 'E3(c): liberación de stock idempotente (marca stock_liberado y fn_liberar_stock_pedido)');
