import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);

  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function getSnapshot(): boolean {
  return navigator.onLine;
}

/** Sin navegador (render en servidor) se asume conexión: el aviso solo aparece al perderla. */
function getServerSnapshot(): boolean {
  return true;
}

/**
 * Estado de conexión del navegador (`navigator.onLine` y los eventos
 * `online`/`offline`).
 *
 * `false` es fiable (no hay red). `true` solo indica que hay una interfaz de red
 * activa: no garantiza que el servidor responda.
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
