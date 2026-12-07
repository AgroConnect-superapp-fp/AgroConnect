/**
 * Reglas del service worker compartidas por `vite.config.ts` (SW que genera
 * vite-plugin-pwa) y por `generate-sw.mjs` (SW final con el precache real).
 * Una sola fuente evita que las dos configuraciones se separen.
 *
 * IMPORTANTE: Workbox serializa las funciones de `urlPattern` y de los plugins
 * con `toString()` dentro de `sw.js`. Por eso cada función debe ser autónoma: no
 * puede usar constantes del módulo ni importaciones (en el SW no existen).
 */

/** Nombre de la caché con la última lista pública de productos. */
export const PRODUCTS_CACHE_NAME = 'api-products';

/** Vigencia máxima de la lista de productos guardada: 24 horas. */
export const PRODUCTS_MAX_AGE_SECONDS = 60 * 60 * 24;

/**
 * Espera de red antes de responder con lo guardado. Debe ser menor que el
 * tiempo límite del cliente (`PRODUCTS_TIMEOUT_MS` = 5 s en productsApi.ts): si
 * no, la pantalla ya mostraría el error cuando el respaldo por fin respondiera.
 */
export const PRODUCTS_NETWORK_TIMEOUT_SECONDS = 4;

/**
 * Ciclo de vida del SW. `skipWaiting: false` hace que el SW generado escuche el
 * mensaje `SKIP_WAITING` que envía el botón «Recargar» (la versión nueva espera
 * a que la persona acepte); `clientsClaim` deja que la primera instalación
 * controle la pestaña actual, sin esperar otra visita.
 */
export const SW_LIFECYCLE = { skipWaiting: false, clientsClaim: true };

/**
 * Solo la lista pública `GET /api/v1/products` se guarda para leerla sin red.
 * Nunca /auth, /profile, /plots ni /admin (llevan `Cache-Control: no-store`), ni
 * `/products/pending` (cola de moderación) ni `/products/:id`: la coincidencia
 * es exacta sobre la ruta, sin importar el origen de la API.
 */
export const isCatalogRequest = ({ url }) => url.pathname === '/api/v1/products';

/**
 * Garantiza el máximo de 24 h sin depender de cabeceras y avisa a la página de
 * cuándo lo que recibe sale de la caché.
 *
 * `ExpirationPlugin` mide la edad con la cabecera `Date`, que el navegador no
 * expone en respuestas CORS (la API solo expone `x-correlation-id`), y renueva su
 * marca interna cada vez que se lee una entrada: leída sin red a diario, una
 * respuesta no vencería nunca. Aquí se sella la hora en que se guardó y no se usa
 * una respuesta más vieja de 24 h (ni una sin sello).
 *
 * Con `NetworkFirst` el respaldo también responde cuando la red tarda más de
 * `PRODUCTS_NETWORK_TIMEOUT_SECONDS`, aunque `navigator.onLine` sea `true`: la
 * página recibiría un 200 indistinguible de una respuesta actual. Por eso lo que
 * sale de la caché viaja en una `Response` nueva con `x-agroconnect-from-cache: 1`,
 * que se expone a la página (una `Response` construida en el SW expone todas sus
 * cabeceras y, por si el navegador aplica el filtro CORS, se añade a
 * `Access-Control-Expose-Headers`). La respuesta de la red nunca pasa por aquí y
 * llega sin la marca.
 */
export const catalogFreshnessPlugin = {
  // Propiedades con función de flecha (no métodos): `toString()` de un método
  // abreviado no es una expresión válida al serializarlo dentro de `sw.js`.
  cacheWillUpdate: async ({ response }) => {
    if (!response || response.status !== 200) {
      return null;
    }

    const headers = new Headers(response.headers);
    headers.set('x-agroconnect-cached-at', String(Date.now()));

    return new Response(await response.blob(), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },

  cachedResponseWillBeUsed: async ({ cachedResponse }) => {
    if (!cachedResponse) {
      return null;
    }

    const cachedAt = Number(cachedResponse.headers.get('x-agroconnect-cached-at'));
    const maxAgeMs = 24 * 60 * 60 * 1000; // = PRODUCTS_MAX_AGE_SECONDS

    if (!Number.isFinite(cachedAt) || cachedAt <= 0 || Date.now() - cachedAt > maxAgeMs) {
      return null;
    }

    const headers = new Headers(cachedResponse.headers);
    headers.set('x-agroconnect-from-cache', '1');
    // Fetch aplica el filtro CORS a una respuesta construida con `new Response`
    // según sus propias `Access-Control-Expose-Headers` cuando la API es de otro
    // origen. Algunos navegadores no la filtran; exponer la marca cubre a los que sí.
    headers.append('Access-Control-Expose-Headers', 'x-agroconnect-from-cache');

    return new Response(await cachedResponse.blob(), {
      status: cachedResponse.status,
      statusText: cachedResponse.statusText,
      headers,
    });
  },
};

export const RUNTIME_CACHING = [
  {
    // Lista pública de productos: red primero y, si falla o tarda, lo último
    // guardado (F1, primera etapa: solo lectura; sin cola de escritura).
    urlPattern: isCatalogRequest,
    method: 'GET',
    handler: 'NetworkFirst',
    options: {
      cacheName: PRODUCTS_CACHE_NAME,
      networkTimeoutSeconds: PRODUCTS_NETWORK_TIMEOUT_SECONDS,
      cacheableResponse: { statuses: [200] },
      plugins: [catalogFreshnessPlugin],
      expiration: { maxEntries: 20, maxAgeSeconds: PRODUCTS_MAX_AGE_SECONDS },
    },
  },
  {
    // Imágenes del marketplace: se cachean tras la primera visita.
    urlPattern: /^https:\/\/res\.cloudinary\.com\/.*/i,
    handler: 'CacheFirst',
    options: {
      cacheName: 'cloudinary-images',
      expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
      cacheableResponse: { statuses: [0, 200] },
    },
  },
  {
    // Tiles del mapa: caché de una semana para conectividad rural.
    urlPattern:
      /^https:\/\/([a-d]\.)?(tile\.openstreetmap\.org|tile\.opentopomap\.org|basemaps\.cartocdn\.com)\/.*/i,
    handler: 'CacheFirst',
    options: {
      cacheName: 'map-tiles',
      expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 7 },
      cacheableResponse: { statuses: [0, 200] },
    },
  },
];
