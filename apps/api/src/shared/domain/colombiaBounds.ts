/**
 * Bounding box de Colombia (regla compartida entre módulos).
 *
 * Es la misma caja que aplican los CHECK de la base de datos:
 * `ST_MakeEnvelope(-79, -4.2, -66.8, 13.3, 4326)` para las columnas
 * `geography`/`geometry` (`producer_profiles.coordenadas`, `plots.geom` y
 * `plots.centroid`) y `lat BETWEEN -4.2 AND 13.3 AND lng BETWEEN -79 AND -66.8`
 * para `products`. Validarla aquí devuelve un 422 claro antes de llegar a la
 * base; el CHECK queda como red de seguridad si algún camino se salta la
 * validación.
 */
export const COLOMBIA_GEO_BOUNDS = {
  minLat: -4.2,
  maxLat: 13.3,
  minLng: -79,
  maxLng: -66.8,
} as const;

/**
 * `true` si el punto cae dentro de la caja de Colombia. Los bordes cuentan como
 * dentro, igual que `BETWEEN` y `ST_Covers` en la base. Un valor que no sea un
 * número finito nunca está dentro.
 */
export function isWithinColombiaBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= COLOMBIA_GEO_BOUNDS.minLat &&
    lat <= COLOMBIA_GEO_BOUNDS.maxLat &&
    lng >= COLOMBIA_GEO_BOUNDS.minLng &&
    lng <= COLOMBIA_GEO_BOUNDS.maxLng
  );
}
