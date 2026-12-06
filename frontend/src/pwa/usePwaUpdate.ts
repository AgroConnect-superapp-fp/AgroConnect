import { useCallback, useEffect, useRef, useState } from 'react';
import { devLog } from '../utils/devLog';

type ApplyUpdate = (reloadPage?: boolean) => Promise<void>;

/** Registra el service worker y avisa con `onNeedRefresh` cuando hay una versión nueva esperando. */
export type RegisterServiceWorker = (onNeedRefresh: () => void) => Promise<ApplyUpdate>;

/**
 * El módulo de registro se importa de forma diferida: arrastra `workbox-window`
 * y no debe sumar al bundle de arranque ni competir con el LCP.
 */
const registerWithVitePwa: RegisterServiceWorker = async (onNeedRefresh) => {
  const { registerServiceWorker } = await import('./registerServiceWorker');
  return registerServiceWorker(onNeedRefresh);
};

interface PwaUpdate {
  /** Hay una versión nueva instalada y esperando. */
  needRefresh: boolean;
  /** Activa la versión nueva y recarga la página. */
  applyUpdate: () => void;
  /** Oculta el aviso hasta la próxima carga. */
  dismiss: () => void;
}

export function usePwaUpdate(
  register: RegisterServiceWorker = registerWithVitePwa
): PwaUpdate {
  const [needRefresh, setNeedRefresh] = useState(false);
  const applyRef = useRef<ApplyUpdate | null>(null);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    let active = true;
    register(() => {
      if (active) setNeedRefresh(true);
    })
      .then((apply) => {
        applyRef.current = apply;
      })
      .catch((error: unknown) => {
        devLog('[PWA] No se pudo registrar el service worker:', error);
      });

    return () => {
      active = false;
    };
  }, [register]);

  const applyUpdate = useCallback((): void => {
    void applyRef.current?.(true);
  }, []);

  const dismiss = useCallback((): void => {
    setNeedRefresh(false);
  }, []);

  return { needRefresh, applyUpdate, dismiss };
}
