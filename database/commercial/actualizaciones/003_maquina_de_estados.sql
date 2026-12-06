-- =============================================================================
-- Actualización 003 del esquema comercial de AgroConnect
--
-- E3(b) · Máquina de estados de pedidos y publicaciones.
--
-- Hasta ahora cualquier escritura podía poner cualquier estado: con el rol real
-- de la aplicación un comprador llevaba su pedido de «pendiente» a «entregado»
-- o reabría uno cancelado, y apply_entity_sync aplicaba el estado que mandara el
-- cliente (una publicación eliminada volvía a «activo» por sincronización).
--
-- Se aplica sobre la línea base y las actualizaciones 001 y 002, y conserva los
-- datos existentes (solo valida escrituras nuevas). Debe correr en una sola
-- transacción: si algo falla, la base queda como estaba.
--
--   psql -v ON_ERROR_STOP=1 --single-transaction -f 003_maquina_de_estados.sql
--
-- Entidades con estado que se sincronizan: pedido (estado_pedido_enum) y
-- publicación (estado_publicacion_enum). El lote y el inventario no tienen
-- columna de estado. Envíos y pagos tienen estado pero no se sincronizan por
-- apply_entity_sync: quedan fuera de esta actualización.
--
-- PEDIDO (el estado solo avanza; la cancelación es el único desvío)
--   (nuevo)   -> pendiente
--   pendiente -> aceptado | cancelado
--   aceptado  -> enviado  | cancelado
--   enviado   -> entregado
--   entregado y cancelado son finales: no se reabren; un pedido nuevo es otro pedido.
--   Respaldo: RF-07 y CU-07 (docs/actividades/entregables/02-rf-ecommerce.md:157-176 y
--   03-cu-ecommerce.md:222-248): se cancela «pendiente o confirmado» y no lo ya
--   enviado o entregado. «Confirmado» de los documentos es «aceptado» en el enum.
--   Un pedido cancelado no se reabre porque su stock ya volvió a la publicación y
--   reabrirlo no lo vuelve a reservar.
--
-- PUBLICACIÓN (activo, pausado y agotado se alternan; eliminado es final)
--   (nueva)  -> activo | pausado | agotado
--   activo, pausado y agotado pasan entre sí y a eliminado
--   eliminado es final: otras tablas la referencian (líneas de pedido, lotes) y un
--   cliente atrasado no debe poder revivirla. Los documentos no describen el ciclo
--   de la publicación; esta es una decisión de diseño y se ajusta en un solo lugar
--   (fn_transicion_estado_valida).
--
-- Una escritura que deja el estado igual no es una transición y se acepta.
--
-- Cargas históricas: un pedido solo nace «pendiente». Si se importa historial con
-- estados finales, apague tg_validar_transicion_pedido solo durante la carga, como
-- ya se hace con tg_validar_pedido_con_items (docs/evidencias/2026-11-30/pruebas-volumen.sql).
--
-- Sincronización: apply_entity_sync rechaza una transición inválida con el código
-- INVALID_TRANSITION. El evento queda guardado con status 'error' (el conciliador
-- lo copia a MongoDB como «descartado») y reenviarlo responde DUPLICATE: el cliente
-- no reintenta sin fin ni pierde el rastro. Los demás caminos de escritura quedan
-- cubiertos por los disparadores.
-- =============================================================================

DO $$
BEGIN
  -- Dos IF: PL/pgSQL planifica la consulta de un IF al llegar a él, no antes.
  IF to_regclass('esquema_version') IS NULL THEN
    RAISE EXCEPTION 'La actualización 003 requiere la 002 aplicada antes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM esquema_version WHERE version = 2) THEN
    RAISE EXCEPTION 'La actualización 003 requiere la 002 aplicada antes';
  END IF;
  IF EXISTS (SELECT 1 FROM esquema_version WHERE version = 3) THEN
    RAISE EXCEPTION 'La actualización 003 ya está aplicada en esta base';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- Única fuente de las transiciones válidas. Pura e inmutable: no lee tablas.
-- p_desde nulo significa «entrada» (la fila todavía no tiene estado).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_transicion_estado_valida(p_entidad TEXT, p_desde TEXT, p_hacia TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  WITH t(entidad, desde, hacia) AS (VALUES
    ('pedido',      NULL,        'pendiente'),
    ('pedido',      'pendiente', 'aceptado'),
    ('pedido',      'pendiente', 'cancelado'),
    ('pedido',      'aceptado',  'enviado'),
    ('pedido',      'aceptado',  'cancelado'),
    ('pedido',      'enviado',   'entregado'),

    ('publicacion', NULL,        'activo'),
    ('publicacion', NULL,        'pausado'),
    ('publicacion', NULL,        'agotado'),
    ('publicacion', 'activo',    'pausado'),
    ('publicacion', 'activo',    'agotado'),
    ('publicacion', 'activo',    'eliminado'),
    ('publicacion', 'pausado',   'activo'),
    ('publicacion', 'pausado',   'agotado'),
    ('publicacion', 'pausado',   'eliminado'),
    ('publicacion', 'agotado',   'activo'),
    ('publicacion', 'agotado',   'pausado'),
    ('publicacion', 'agotado',   'eliminado')
  )
  SELECT COALESCE(
    EXISTS (SELECT 1 FROM t
            WHERE t.entidad = p_entidad
              AND t.desde IS NOT DISTINCT FROM p_desde
              AND t.hacia = p_hacia)
    -- Quedarse igual vale solo para un estado que la entidad conoce.
    OR (p_desde IS NOT NULL AND p_desde = p_hacia
        AND EXISTS (SELECT 1 FROM t WHERE t.entidad = p_entidad AND t.hacia = p_hacia)),
    FALSE);
$$;

COMMENT ON FUNCTION fn_transicion_estado_valida(TEXT, TEXT, TEXT) IS
  'E3(b): única fuente de las transiciones de estado válidas de pedido y publicación (desde nulo = entrada).';

GRANT EXECUTE ON FUNCTION fn_transicion_estado_valida(TEXT, TEXT, TEXT)
TO agroconnect_app, agroconnect_admin;

-- -----------------------------------------------------------------------------
-- Disparador genérico: TG_ARGV[0] es la entidad y TG_ARGV[1] su columna de
-- identificador (solo se usa para el mensaje). SECURITY DEFINER con search_path
-- fijo, como el resto de los disparadores (ADR-030 §2): no depende de qué puede
-- ejecutar quien escribe.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_validar_transicion_estado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_desde TEXT;
  v_hacia TEXT := NEW.estado::text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_desde := OLD.estado::text;
    -- Sin cambio de estado (UPDATE OF estado también dispara con el mismo valor,
    -- por ejemplo cuando la sincronización solo cambia la dirección de entrega).
    IF v_hacia IS NOT DISTINCT FROM v_desde THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NOT fn_transicion_estado_valida(TG_ARGV[0], v_desde, v_hacia) THEN
    RAISE EXCEPTION 'Transición de estado no permitida en % %: % -> %',
      TG_ARGV[0], to_jsonb(NEW) ->> TG_ARGV[1],
      coalesce(v_desde, CASE TG_OP WHEN 'INSERT' THEN '(nuevo)' ELSE '(sin estado)' END), coalesce(v_hacia, 'NULL')
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION fn_validar_transicion_estado() IS
  'E3(b): rechaza transiciones de estado inválidas; usa fn_transicion_estado_valida.';

-- Corre después de tg_validar_pedido_con_items (orden alfabético), que conserva su
-- mensaje cuando un pedido sin ítems intenta quedar aceptado.
DROP TRIGGER IF EXISTS tg_validar_transicion_pedido ON pedidos;
CREATE TRIGGER tg_validar_transicion_pedido
BEFORE INSERT OR UPDATE OF estado ON pedidos
FOR EACH ROW EXECUTE FUNCTION fn_validar_transicion_estado('pedido', 'id_pedido');

DROP TRIGGER IF EXISTS tg_validar_transicion_publicacion ON publicaciones;
CREATE TRIGGER tg_validar_transicion_publicacion
BEFORE INSERT OR UPDATE OF estado ON publicaciones
FOR EACH ROW EXECUTE FUNCTION fn_validar_transicion_estado('publicacion', 'id_publicacion');

-- -----------------------------------------------------------------------------
-- Sincronización: se valida la transición antes de aplicar y se responde con un
-- código, en lugar de dejar que el disparador aborte la llamada y se pierda el
-- evento. Es la definición de la actualización 001 más la validación del estado;
-- sigue corriendo con los permisos de quien llama (RLS aplica) y conserva sus
-- permisos de ejecución.
-- Devuelve: APPLIED, DUPLICATE, CONFLICT, NOT_FOUND o INVALID_TRANSITION.
-- -----------------------------------------------------------------------------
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
  v_actual        BIGINT;
  v_estado_actual TEXT;
  v_estado_nuevo  TEXT;
  v_insertado     INTEGER;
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
      SELECT sync_version, estado::text INTO v_actual, v_estado_actual
      FROM publicaciones WHERE id_publicacion = p_id FOR UPDATE;
    WHEN 'lote' THEN
      SELECT sync_version INTO v_actual FROM lotes_perecederos WHERE id_lote = p_id FOR UPDATE;
    ELSE
      SELECT sync_version, estado::text INTO v_actual, v_estado_actual
      FROM pedidos WHERE id_pedido = p_id FOR UPDATE;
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

  -- El lote no tiene estado. Para pedido y publicación, la transición debe existir.
  v_estado_nuevo := p_cambios ->> 'estado';
  IF p_entidad <> 'lote' AND v_estado_nuevo IS NOT NULL
     AND NOT fn_transicion_estado_valida(p_entidad, v_estado_actual, v_estado_nuevo) THEN
    UPDATE sync_events
    SET status = 'error', server_version = v_actual,
        error_message = 'transicion de estado invalida: ' || coalesce(v_estado_actual, 'NULL') || ' -> ' || v_estado_nuevo
    WHERE uuid_local = p_uuid_local;
    RETURN 'INVALID_TRANSITION';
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

INSERT INTO esquema_version (version, descripcion)
VALUES (3, 'E3(b): máquina de estados de pedidos y publicaciones, también en la sincronización por entidad');
