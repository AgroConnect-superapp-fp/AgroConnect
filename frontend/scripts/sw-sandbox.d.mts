/**
 * Evalúa `String(fn)` (lo que Workbox copia a `sw.js`) en un contexto de `node:vm`
 * que solo tiene los globales de un service worker: `Headers`, `Response`, `Date`,
 * `Number`, `String` y `URL`. Una referencia a una constante o importación del módulo
 * falla con `ReferenceError` al ejecutar la función.
 */
export function inServiceWorkerScope<T>(fn: unknown): T;
