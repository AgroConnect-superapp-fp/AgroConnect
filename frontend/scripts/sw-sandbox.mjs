/**
 * Contexto aislado para probar las funciones que Workbox copia a `sw.js`.
 *
 * Workbox serializa cada función con `toString()`, sin el módulo que la define. Un
 * contexto de `node:vm` que solo conoce los globales de un service worker reproduce
 * esa situación: una referencia a una constante o importación del módulo falla con
 * `ReferenceError`, como en el SW real. Solo lo usan las pruebas; vive aquí, junto a
 * `sw-runtime-caching.mjs`, para que el código de Node no entre en los tipos de la
 * aplicación (`tsconfig.app.json` no incluye `@types/node`).
 */
import { createContext, Script } from 'node:vm';

/**
 * Evalúa `String(fn)` en un contexto que expone SOLO `Headers`, `Response`, `Date`,
 * `Number`, `String` y `URL` (más los intrínsecos de JavaScript y la `console` de V8)
 * y devuelve la función resultante.
 *
 * Los globales se leen en cada llamada: con `vi.useFakeTimers()` activo, `Date` es
 * el simulado.
 */
export function inServiceWorkerScope(fn) {
  const scope = createContext({ Headers, Response, Date, Number, String, URL });

  return new Script(`(${String(fn)})`, { filename: 'sw.js' }).runInContext(scope);
}
