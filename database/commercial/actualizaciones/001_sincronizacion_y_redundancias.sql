-- =============================================================================
-- Actualización 001 del esquema comercial de AgroConnect
--
-- Se aplica sobre la línea base (schema, security, security-rls-fix,
-- security-finance, integrity y sync) y conserva los datos existentes.
-- Debe correr en una sola transacción: si algo falla, la base queda como estaba.
--
--   psql -v ON_ERROR_STOP=1 --single-transaction -f 001_sincronizacion_y_redundancias.sql
--
-- Contenido:
--   H05/H09  escritura con el rol de la aplicación: políticas que faltaban y
--            disparadores que deben ignorar RLS para mover stock.
--   H08      una sola fuente por dato: cobertura, total del pedido y saldo de bodega.
--   H11      índices justificados por las consultas medidas.
--   H12      sincronización por entidad y bandeja de salida hacia MongoDB.
-- =============================================================================

CREATE TABLE IF NOT EXISTS esquema_version (
  version      INT PRIMARY KEY,
  descripcion  TEXT NOT NULL,
  aplicada_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM esquema_version WHERE version = 1) THEN
    RAISE EXCEPTION 'La actualización 001 ya está aplicada en esta base';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- H05/H09 · Disparadores que mueven stock o crean alertas.
-- Corren con los permisos del dueño del esquema (SECURITY DEFINER). Si corrieran
-- con los del comprador, RLS les ocultaría la publicación del productor y la
-- reserva fallaría como "stock insuficiente".
-- -----------------------------------------------------------------------------
ALTER FUNCTION fn_validar_stock_pedido()            SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION fn_liberar_stock_detalle()           SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION fn_liberar_stock_pedido_cancelado()  SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION fn_validar_pedido_con_items()        SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION fn_generar_alertas_vencimiento()     SECURITY DEFINER SET search_path = public, pg_temp;

-- El comprador agrega líneas solo a sus propios pedidos.
CREATE POLICY comprador_detalle_insertar ON detalle_pedido
  FOR INSERT TO agroconnect_app
  WITH CHECK (rls_owns_order(id_pedido));

-- El catálogo es público: cualquiera ve las publicaciones activas, pero solo el
-- dueño las modifica (política productor_publicaciones).
CREATE POLICY catalogo_publicaciones_activas ON publicaciones
  FOR SELECT TO agroconnect_app
  USING (estado = 'activo');

-- Alertas de vencimiento: el productor ve las de sus lotes.
ALTER TABLE alertas_vencimiento ENABLE ROW LEVEL SECURITY;
CREATE POLICY productor_alertas ON alertas_vencimiento
  FOR SELECT TO agroconnect_app
  USING (id_lote IN (SELECT id_lote FROM lotes_perecederos));
CREATE POLICY admin_alertas ON alertas_vencimiento FOR ALL TO agroconnect_admin USING (true);
GRANT SELECT ON alertas_vencimiento TO agroconnect_app;

-- -----------------------------------------------------------------------------
-- H08 · Cobertura: zonas_cobertura (polígono PostGIS + FK) es la única fuente.
-- El JSONB transportistas.zona_cobertura repetía el dato sin regla que lo
-- mantuviera sincronizado.
-- -----------------------------------------------------------------------------
DROP INDEX IF EXISTS idx_transportistas_zona;
ALTER TABLE transportistas DROP COLUMN IF EXISTS zona_cobertura;

-- -----------------------------------------------------------------------------
-- H08 · pedidos.total se deriva de las líneas (subtotal ya es columna generada).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_recalcular_total_pedido()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE pedidos
    SET total = COALESCE((SELECT sum(subtotal) FROM detalle_pedido WHERE id_pedido = NEW.id_pedido), 0)
    WHERE id_pedido = NEW.id_pedido;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND (TG_OP = 'DELETE' OR OLD.id_pedido IS DISTINCT FROM NEW.id_pedido) THEN
    UPDATE pedidos
    SET total = COALESCE((SELECT sum(subtotal) FROM detalle_pedido WHERE id_pedido = OLD.id_pedido), 0)
    WHERE id_pedido = OLD.id_pedido;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER tg_recalcular_total_pedido
AFTER INSERT OR UPDATE OR DELETE ON detalle_pedido
FOR EACH ROW EXECUTE FUNCTION fn_recalcular_total_pedido();

-- Se corrige el total de los pedidos que ya existen sin cambiar su versión de
-- sincronización: un cliente sin conexión no debe ver un conflicto por esto.
ALTER TABLE pedidos DISABLE TRIGGER tg_sync_version_pedidos;
UPDATE pedidos p
SET total = COALESCE((SELECT sum(d.subtotal) FROM detalle_pedido d WHERE d.id_pedido = p.id_pedido), 0);
ALTER TABLE pedidos ENABLE TRIGGER tg_sync_version_pedidos;

-- -----------------------------------------------------------------------------
-- H08 · inventario.stock_actual se deriva de movimientos_inventario.
-- Los movimientos no se editan ni se borran: un error se corrige con un ajuste.
-- -----------------------------------------------------------------------------
ALTER TABLE movimientos_inventario
  ADD CONSTRAINT chk_movimiento_cantidad CHECK (tipo = 'ajuste' OR cantidad > 0);

CREATE OR REPLACE FUNCTION fn_aplicar_movimiento_inventario()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_saldo NUMERIC;
BEGIN
  UPDATE inventario
  SET stock_actual = stock_actual + CASE NEW.tipo WHEN 'salida' THEN -NEW.cantidad ELSE NEW.cantidad END
  WHERE id_inventario = NEW.id_inventario
  RETURNING stock_actual INTO v_saldo;

  IF v_saldo < 0 THEN
    RAISE EXCEPTION 'El movimiento deja el inventario % en negativo (%)', NEW.id_inventario, v_saldo;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tg_aplicar_movimiento_inventario
AFTER INSERT ON movimientos_inventario
FOR EACH ROW EXECUTE FUNCTION fn_aplicar_movimiento_inventario();

CREATE OR REPLACE FUNCTION fn_bloquear_cambio_movimiento()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Los movimientos de inventario no se modifican: registre un ajuste';
END;
$$;

CREATE TRIGGER tg_bloquear_cambio_movimiento
BEFORE UPDATE OR DELETE ON movimientos_inventario
FOR EACH ROW EXECUTE FUNCTION fn_bloquear_cambio_movimiento();

CREATE OR REPLACE FUNCTION rls_owns_inventory(p_inventario BIGINT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM inventario
    WHERE id_inventario = p_inventario
      AND id_usuario = rls_current_user()
  );
$$;

ALTER TABLE movimientos_inventario ENABLE ROW LEVEL SECURITY;
CREATE POLICY productor_movimientos ON movimientos_inventario
  FOR ALL TO agroconnect_app
  USING (rls_owns_inventory(id_inventario))
  WITH CHECK (rls_owns_inventory(id_inventario));
CREATE POLICY admin_movimientos ON movimientos_inventario FOR ALL TO agroconnect_admin USING (true);
GRANT SELECT, INSERT ON movimientos_inventario TO agroconnect_app;
GRANT EXECUTE ON FUNCTION rls_owns_inventory(BIGINT) TO agroconnect_app, agroconnect_admin;

-- -----------------------------------------------------------------------------
-- H11 · Índices. Se agrega el del catálogo por producto y se quitan los que
-- repetían el prefijo de otro índice compuesto (el compuesto ya los cubre).
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_publicaciones_producto_activas
  ON publicaciones (id_producto, fecha_publicacion DESC)
  WHERE estado = 'activo';
DROP INDEX IF EXISTS idx_publicaciones_estado;        -- 'activo' es casi todo el catálogo
DROP INDEX IF EXISTS idx_publicaciones_usuario;       -- prefijo de idx_publicaciones_actor_estado_fecha
DROP INDEX IF EXISTS idx_lotes_publicacion;           -- prefijo de idx_lotes_publicacion_vencimiento
DROP INDEX IF EXISTS idx_detalle_pedido;              -- prefijo de uq_detalle_pedido_publicacion
-- Cola de despacho: pedidos de un estado, los más antiguos primero.
CREATE INDEX IF NOT EXISTS idx_pedidos_estado_fecha ON pedidos (estado, fecha_pedido);
DROP INDEX IF EXISTS idx_pedidos_estado;             -- prefijo de idx_pedidos_estado_fecha

-- -----------------------------------------------------------------------------
-- H12 · Sincronización por entidad.
-- Orden de confirmación: 1) PostgreSQL guarda el cambio y su evento en la misma
-- transacción; 2) el evento pasa después a MongoDB (eventos_sincronizacion) con
-- reconciliar-sync.sh, que marca mongo_synced_at. PostgreSQL es la fuente.
-- -----------------------------------------------------------------------------
ALTER TABLE sync_events ADD COLUMN IF NOT EXISTS id_usuario BIGINT;
ALTER TABLE sync_events ADD COLUMN IF NOT EXISTS mongo_synced_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS sync_events_pendientes_mongo_idx
  ON sync_events (server_timestamp) WHERE mongo_synced_at IS NULL;

ALTER TABLE sync_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY usuario_sync_events ON sync_events
  FOR ALL TO agroconnect_app
  USING (id_usuario = rls_current_user())
  WITH CHECK (id_usuario = rls_current_user());
CREATE POLICY admin_sync_events ON sync_events FOR ALL TO agroconnect_admin USING (true);
GRANT SELECT, INSERT, UPDATE ON sync_events TO agroconnect_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sync_events, esquema_version TO agroconnect_admin;

-- Cambios con versión: publicación, lote y pedido. El cliente manda la versión
-- que conoce; el reloj del celular no decide nada.
CREATE OR REPLACE FUNCTION apply_entity_sync(
  p_uuid_local        UUID,
  p_entidad           TEXT,
  p_id                BIGINT,
  p_version_esperada  BIGINT,
  p_cambios           JSONB,
  p_client_timestamp  TIMESTAMPTZ
)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_actual    BIGINT;
  v_insertado INTEGER;
BEGIN
  IF p_entidad NOT IN ('publicacion', 'lote', 'pedido') THEN
    RAISE EXCEPTION 'Entidad no sincronizable por versión: %', p_entidad;
  END IF;

  INSERT INTO sync_events (uuid_local, entity_type, entity_id, operation, payload, client_timestamp, id_usuario)
  VALUES (p_uuid_local, p_entidad, p_id, 'update', p_cambios, p_client_timestamp, rls_current_user())
  ON CONFLICT (uuid_local) DO NOTHING;
  GET DIAGNOSTICS v_insertado = ROW_COUNT;
  IF v_insertado = 0 THEN
    RETURN 'DUPLICATE';
  END IF;

  -- Bloquea la fila. Con RLS, una fila ajena no aparece y se responde NOT_FOUND.
  CASE p_entidad
    WHEN 'publicacion' THEN
      SELECT sync_version INTO v_actual FROM publicaciones WHERE id_publicacion = p_id FOR UPDATE;
    WHEN 'lote' THEN
      SELECT sync_version INTO v_actual FROM lotes_perecederos WHERE id_lote = p_id FOR UPDATE;
    ELSE
      SELECT sync_version INTO v_actual FROM pedidos WHERE id_pedido = p_id FOR UPDATE;
  END CASE;

  IF v_actual IS NULL THEN
    UPDATE sync_events SET status = 'error', error_message = 'registro inexistente o ajeno'
    WHERE uuid_local = p_uuid_local;
    RETURN 'NOT_FOUND';
  END IF;

  IF v_actual <> p_version_esperada THEN
    UPDATE sync_events
    SET status = 'conflict', server_version = v_actual,
        error_message = 'version esperada ' || p_version_esperada || ', actual ' || v_actual
    WHERE uuid_local = p_uuid_local;
    RETURN 'CONFLICT';
  END IF;

  CASE p_entidad
    WHEN 'publicacion' THEN
      UPDATE publicaciones SET
        precio              = COALESCE((p_cambios->>'precio')::NUMERIC, precio),
        cantidad_disponible = COALESCE((p_cambios->>'cantidad_disponible')::NUMERIC, cantidad_disponible),
        estado              = COALESCE((p_cambios->>'estado')::estado_publicacion_enum, estado)
      WHERE id_publicacion = p_id;
    WHEN 'lote' THEN
      UPDATE lotes_perecederos SET
        cantidad_disponible = COALESCE((p_cambios->>'cantidad_disponible')::NUMERIC, cantidad_disponible)
      WHERE id_lote = p_id;
    ELSE
      UPDATE pedidos SET
        estado            = COALESCE((p_cambios->>'estado')::estado_pedido_enum, estado),
        direccion_entrega = COALESCE(p_cambios->>'direccion_entrega', direccion_entrega)
      WHERE id_pedido = p_id;
  END CASE;

  UPDATE sync_events SET status = 'applied', server_version = v_actual + 1
  WHERE uuid_local = p_uuid_local;
  RETURN 'APPLIED';
END;
$$;

-- Inventario: no se sobrescribe el saldo; el cliente manda movimientos. El mismo
-- uuid_local no se aplica dos veces, así que reintentar es seguro.
CREATE OR REPLACE FUNCTION apply_inventory_movement_sync(
  p_uuid_local        UUID,
  p_inventario        BIGINT,
  p_tipo              tipo_movimiento_enum,
  p_cantidad          NUMERIC,
  p_client_timestamp  TIMESTAMPTZ
)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_insertado INTEGER;
BEGIN
  INSERT INTO sync_events (uuid_local, entity_type, entity_id, operation, payload, client_timestamp, id_usuario)
  VALUES (p_uuid_local, 'inventario', p_inventario, 'movimiento',
          jsonb_build_object('tipo', p_tipo, 'cantidad', p_cantidad), p_client_timestamp, rls_current_user())
  ON CONFLICT (uuid_local) DO NOTHING;
  GET DIAGNOSTICS v_insertado = ROW_COUNT;
  IF v_insertado = 0 THEN
    RETURN 'DUPLICATE';
  END IF;

  IF NOT rls_owns_inventory(p_inventario) THEN
    UPDATE sync_events SET status = 'error', error_message = 'inventario inexistente o ajeno'
    WHERE uuid_local = p_uuid_local;
    RETURN 'NOT_FOUND';
  END IF;

  INSERT INTO movimientos_inventario (id_inventario, tipo, cantidad, descripcion, origen, uuid_local)
  VALUES (p_inventario, p_tipo, p_cantidad, 'sincronización', 'local', p_uuid_local);

  UPDATE sync_events SET status = 'applied' WHERE uuid_local = p_uuid_local;
  RETURN 'APPLIED';
END;
$$;

-- Compatibilidad: los clientes que ya usan apply_publication_sync siguen funcionando.
CREATE OR REPLACE FUNCTION apply_publication_sync(
  p_uuid_local        UUID,
  p_publicacion       BIGINT,
  p_expected_version  BIGINT,
  p_precio            NUMERIC,
  p_cantidad          NUMERIC,
  p_client_timestamp  TIMESTAMPTZ
)
RETURNS TEXT
LANGUAGE sql
AS $$
  SELECT apply_entity_sync(p_uuid_local, 'publicacion', p_publicacion, p_expected_version,
                           jsonb_build_object('precio', p_precio, 'cantidad_disponible', p_cantidad),
                           p_client_timestamp);
$$;

GRANT EXECUTE ON FUNCTION
  apply_entity_sync(UUID, TEXT, BIGINT, BIGINT, JSONB, TIMESTAMPTZ),
  apply_inventory_movement_sync(UUID, BIGINT, tipo_movimiento_enum, NUMERIC, TIMESTAMPTZ),
  apply_publication_sync(UUID, BIGINT, BIGINT, NUMERIC, NUMERIC, TIMESTAMPTZ)
TO agroconnect_app, agroconnect_admin;

INSERT INTO esquema_version (version, descripcion)
VALUES (1, 'Sincronización por entidad, fuente única de datos derivados, índices medidos y escritura con el rol de la aplicación');
