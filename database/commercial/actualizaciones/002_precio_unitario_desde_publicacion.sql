-- =============================================================================
-- Actualización 002 del esquema comercial de AgroConnect
--
-- E3(a) · El precio de una línea de pedido lo fija el servidor.
--
-- Hasta ahora ningún disparador relacionaba detalle_pedido.precio_unitario con
-- publicaciones.precio: el comprador inserta sus propias líneas (política
-- comprador_detalle_insertar, actualización 001) y escogía el precio. Con el rol
-- real de la aplicación se comprobó que una línea con precio 1 o -5000 se
-- guardaba tal cual y arrastraba el subtotal y el total del pedido.
--
-- Se aplica sobre la línea base y la actualización 001, y conserva los datos
-- existentes (no reescribe líneas que ya existen). Debe correr en una sola
-- transacción: si algo falla, la base queda como estaba.
--
--   psql -v ON_ERROR_STOP=1 --single-transaction -f 002_precio_unitario_desde_publicacion.sql
--
-- Decisión: el servidor SOBRESCRIBE el precio que mande el cliente; no lo rechaza.
--   * No cambia el contrato de la inserción: los clientes actuales (y los que
--     trabajan sin conexión con un precio ya viejo) siguen funcionando, y pueden
--     omitir el precio.
--   * Es determinista: el resultado no depende de qué tan bien se porte el cliente.
--   * El comprador ve el importe real en pedidos.total, que se deriva de las líneas.
--   Rechazar la diferencia exigiría definir qué hace la aplicación con un precio
--   desactualizado, y esa decisión de producto todavía no existe.
--
-- Precio pactado (ADR-030 §1: precio_unitario «no cambia»): al crear la línea se
-- copia el precio vigente de la publicación. Si después se actualiza la línea sin
-- cambiar de publicación, se conserva el precio pactado: ni el cliente ni un
-- cambio de cantidad lo reescriben. Si la línea pasa a otra publicación, toma el
-- precio vigente de la nueva.
-- =============================================================================

DO $$
BEGIN
  -- Dos IF: PL/pgSQL planifica la consulta de un IF al llegar a él, no antes.
  IF to_regclass('esquema_version') IS NULL THEN
    RAISE EXCEPTION 'La actualización 002 requiere la 001 aplicada antes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM esquema_version WHERE version = 1) THEN
    RAISE EXCEPTION 'La actualización 002 requiere la 001 aplicada antes';
  END IF;
  IF EXISTS (SELECT 1 FROM esquema_version WHERE version = 2) THEN
    RAISE EXCEPTION 'La actualización 002 ya está aplicada en esta base';
  END IF;
END $$;

-- SECURITY DEFINER con search_path fijo (ADR-030 §2): el comprador solo ve las
-- publicaciones activas por RLS, y el precio se lee sin depender de eso.
CREATE OR REPLACE FUNCTION fn_fijar_precio_detalle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_precio NUMERIC(12,2);
BEGIN
  -- Sin publicación no hay precio que tomar: lo rechaza NOT NULL con su mensaje.
  IF NEW.id_publicacion IS NULL THEN
    RETURN NEW;
  END IF;

  -- La misma publicación: el precio pactado de la línea no se reescribe.
  IF TG_OP = 'UPDATE' AND NEW.id_publicacion = OLD.id_publicacion THEN
    NEW.precio_unitario := OLD.precio_unitario;
    RETURN NEW;
  END IF;

  SELECT precio INTO v_precio
  FROM publicaciones
  WHERE id_publicacion = NEW.id_publicacion;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La publicación % no existe', NEW.id_publicacion
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  NEW.precio_unitario := v_precio;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION fn_fijar_precio_detalle() IS
  'E3(a): fija detalle_pedido.precio_unitario desde publicaciones.precio y conserva el precio pactado en las actualizaciones.';

-- Corre antes que tg_validar_stock (orden alfabético de los BEFORE INSERT); el
-- subtotal es una columna generada y se calcula después, con el precio ya fijado.
DROP TRIGGER IF EXISTS tg_fijar_precio_detalle ON detalle_pedido;
CREATE TRIGGER tg_fijar_precio_detalle
BEFORE INSERT OR UPDATE OF precio_unitario, cantidad, id_publicacion ON detalle_pedido
FOR EACH ROW EXECUTE FUNCTION fn_fijar_precio_detalle();

INSERT INTO esquema_version (version, descripcion)
VALUES (2, 'E3(a): el precio de cada línea de pedido lo fija el servidor desde la publicación');
