import type { RuntimeCaching } from 'workbox-build';

export const PRODUCTS_CACHE_NAME: string;
export const PRODUCTS_MAX_AGE_SECONDS: number;
export const PRODUCTS_NETWORK_TIMEOUT_SECONDS: number;
export const SW_LIFECYCLE: { skipWaiting: boolean; clientsClaim: boolean };

/** Coincide solo con `GET /api/v1/products` (lista pública), en cualquier origen. */
export function isCatalogRequest(context: { url: URL }): boolean;

interface CatalogFreshnessPlugin {
  /** Sella la hora de guardado; devuelve `null` si la respuesta no debe guardarse. */
  cacheWillUpdate(context: { response?: Response }): Promise<Response | null>;
  /**
   * Devuelve `null` si la respuesta guardada tiene más de 24 h o no tiene sello. Si
   * sirve, devuelve una `Response` nueva (mismo cuerpo, estado y cabeceras) con
   * `x-agroconnect-from-cache: 1`, para que la página sepa que no es una respuesta
   * actual de la API.
   */
  cachedResponseWillBeUsed(context: {
    cachedResponse?: Response;
  }): Promise<Response | null>;
}

export const catalogFreshnessPlugin: CatalogFreshnessPlugin;
export const RUNTIME_CACHING: RuntimeCaching[];
