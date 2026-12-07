-- =============================================================================
-- Actualización 006 del esquema comercial de AgroConnect
--
-- Sincronización de pedidos: un pedido sin líneas no se aplica, se rechaza con un código.
--
-- El problema: apply_entity_sync valida la transición de estado (003) y después hace
-- el UPDATE de pedidos. Ese UPDATE dispara tg_validar_pedido_con_items
-- (integrity.sql:56-65), que lanza una excepción si el pedido queda aceptado, enviado
-- o entregado sin líneas. La transición pendiente -> aceptado es válida, así que la
-- excepción salta DENTRO de la función: PostgreSQL deshace toda la llamada, también el
-- evento que la función acababa de guardar en sync_events, y el cliente no recibe un
-- código sino un error. Reintenta con el mismo uuid_local y recibe el mismo error, sin
-- fin: justo lo que la 003 quiere evitar para las transiciones inválidas (su cabecera:
-- «el evento queda guardado con status error y reenviarlo responde DUPLICATE»).
-- Reproducido con el rol real agroconnect_app sobre el esquema con 001 a 005: la
-- excepción P0001 «El pedido N no puede quedar en estado aceptado sin ítems», 0 eventos
-- guardados y la misma excepción en el reintento.
--
-- La corrección: antes del UPDATE, si el estado con el que quedaría el pedido exige
-- líneas y no las tiene, el evento se marca con status 'error' y se responde
-- INVALID_TRANSITION. Se comprueba el estado resultante (el nuevo, o el actual si el
-- cambio solo trae otros campos) porque el disparador corre con UPDATE OF estado y
-- apply_entity_sync siempre asigna estado: una carga histórica con pedidos aceptados
-- sin líneas (docs/evidencias/2026-11-30/pruebas-volumen.sql) haría fallar también un
-- cambio solo de la dirección. La lista de estados repite la de la regla de integridad:
-- si esa regla cambia, cambia aquí.
--
-- Se mantiene todo lo demás de la definición de la 003: corre con los permisos de quien
-- llama (RLS aplica), conserva sus permisos de ejecución y devuelve APPLIED, DUPLICATE,
-- CONFLICT, NOT_FOUND o INVALID_TRANSITION.
--
-- No cubre otras violaciones de restricciones dentro de la función (por ejemplo un
-- precio negativo en una publicación, que lanza publicaciones_precio_check y se
-- comporta igual): quedan como riesgo abierto del ADR-033.
--
-- Se aplica sobre la línea base y las actualizaciones 001 a 005, y conserva los datos
-- existentes. Debe correr en una sola transacción: si algo falla, la base queda como
-- estaba.
--
--   psql -v ON_ERROR_STOP=1 --single-transaction -f 006_sincronizacion_de_pedidos_sin_lineas.sql
-- =============================================================================

DO $$
BEGIN
  -- Dos IF: PL/pgSQL planifica la consulta de un IF al llegar a él, no antes.
  IF to_regclass('esquema_version') IS NULL THEN
    RAISE EXCEPTION 'La actualización 006 requiere la 005 aplicada antes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM esquema_version WHERE version = 5) THEN
    RAISE EXCEPTION 'La actualización 006 requiere la 005 aplicada antes';
  END IF;
  IF EXISTS (SELECT 1 FROM esquema_version WHERE version = 6) THEN
    RAISE EXCEPTION 'La actualización 006 ya está aplicada en esta base';
  END IF;
END $$;

-- Es la definición de la actualización 003 más la comprobación de líneas.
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

  -- Un pedido sin líneas no puede quedar aceptado, enviado ni entregado
  -- (fn_validar_pedido_con_items). Se responde con un código aquí: la excepción del
  -- disparador desharía también el evento y el cliente reintentaría sin fin.
  IF p_entidad = 'pedido'
     AND coalesce(v_estado_nuevo, v_estado_actual) IN ('aceptado', 'enviado', 'entregado')
     AND NOT EXISTS (SELECT 1 FROM detalle_pedido WHERE id_pedido = p_id) THEN
    UPDATE sync_events
    SET status = 'error', server_version = v_actual,
        error_message = 'transicion de estado invalida: el pedido no tiene lineas y no puede quedar '
                        || coalesce(v_estado_nuevo, v_estado_actual)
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
VALUES (6, 'Sincronización de pedidos: un pedido sin líneas que pasa a aceptado, enviado o entregado se rechaza con INVALID_TRANSITION');
