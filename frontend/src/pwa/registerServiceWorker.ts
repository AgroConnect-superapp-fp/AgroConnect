import { registerSW } from 'virtual:pwa-register';
import { devLog } from '../utils/devLog';

/** Cada cuánto se busca una versión nueva con la app abierta (una hora). */
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Registra el service worker con `registerType: 'prompt'`.
 *
 * Delgada capa sobre el módulo virtual de vite-plugin-pwa (solo existe dentro
 * del build de Vite): `usePwaUpdate` la importa de forma diferida y las pruebas
 * la sustituyen. Devuelve la función que activa la versión nueva y recarga.
 */
export function registerServiceWorker(
  onNeedRefresh: () => void
): (reloadPage?: boolean) => Promise<void> {
  return registerSW({
    onNeedRefresh,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;

      // Una pestaña abierta durante días no navega, así que el navegador no
      // volvería a comparar `sw.js`: se pide la comparación cada hora.
      setInterval(() => {
        if (!navigator.onLine) return;
        registration
          .update()
          .catch((error: unknown) =>
            devLog('[PWA] No se pudo buscar una versión nueva:', error)
          );
      }, UPDATE_CHECK_INTERVAL_MS);
    },
    onRegisterError(error: unknown) {
      devLog('[PWA] No se pudo registrar el service worker:', error);
    },
  });
}
