/**
 * Sustituto de `virtual:pwa-register` para Vitest.
 *
 * El módulo real lo genera vite-plugin-pwa durante el build y no existe fuera
 * de él. Vitest resuelve el alias de `vitest.config.ts` a este archivo; las
 * pruebas que necesitan observar el registro lo reemplazan con `vi.mock`.
 */
export function registerSW(): (reloadPage?: boolean) => Promise<void> {
  return async () => undefined;
}
