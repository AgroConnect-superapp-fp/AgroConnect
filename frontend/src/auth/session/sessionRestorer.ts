import { ApiError } from '../../services/apiClient';
import type { AuthSession } from '../types';
import { classifyRefreshStatus, refreshRetryDelayMs } from './refreshPolicy';

/**
 * Restaura la sesión de quien ya había iniciado sesión (hallazgo C4).
 *
 * - Un fallo transitorio (red, tiempo agotado, 5xx, 429) NO cierra la sesión:
 *   avisa «incierta» y reintenta con retroceso exponencial.
 * - Un rechazo del servidor (401, 403, sin cookie) termina el proceso.
 * - Solo hay una petición en vuelo a la vez: dos renovaciones concurrentes con la
 *   misma cookie rotarían el token dos veces y la segunda dispararía la
 *   revocación de la familia.
 *
 * Es TypeScript puro (sin React) para poder probarlo con temporizadores falsos.
 */
export interface SessionRestorerOptions {
  /** Pide la sesión con la cookie httpOnly. Debe ser una única petición. */
  refresh: () => Promise<AuthSession>;
  onRestored: (session: AuthSession) => void;
  /** El servidor confirmó que no hay sesión: terminar y pedir login. */
  onRejected: () => void;
  /** No se pudo confirmar la sesión; se reintentará sola. */
  onUncertain: () => void;
  /** Inyectable para pruebas deterministas del jitter. */
  random?: () => number;
}

export interface SessionRestorer {
  /**
   * Activa el proceso e inicia el primer intento. Es idempotente: si ya hay un
   * intento en vuelo o uno programado, no hace nada. React StrictMode ejecuta
   * `start → stop → start` al montar; el segundo `start` reanuda el intento que
   * sigue en vuelo en lugar de lanzar otra petición.
   */
  start: () => void;
  /** Reintenta ya, sin esperar el retroceso. No hace nada si no está activo. */
  retryNow: () => void;
  /**
   * Cancela los reintentos programados y descarta el resultado de un intento en
   * vuelo, salvo que `start` se vuelva a llamar antes de que termine.
   */
  stop: () => void;
}

function isSessionRejection(error: unknown): boolean {
  return error instanceof ApiError && classifyRefreshStatus(error.status) === 'rejected';
}

export function createSessionRestorer(options: SessionRestorerOptions): SessionRestorer {
  let active = false;
  let inFlight = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  async function attempt(): Promise<void> {
    inFlight = true;
    let session: AuthSession | null = null;
    let failure: unknown = null;

    try {
      session = await options.refresh();
    } catch (error) {
      failure = error;
    }

    inFlight = false;

    if (!active) {
      return;
    }

    if (session !== null) {
      failures = 0;
      options.onRestored(session);
      return;
    }

    if (isSessionRejection(failure)) {
      failures = 0;
      options.onRejected();
      return;
    }

    failures += 1;
    options.onUncertain();
    timer = setTimeout(
      () => {
        timer = null;
        void attempt();
      },
      refreshRetryDelayMs(failures, options.random)
    );
  }

  return {
    start() {
      active = true;

      if (inFlight || timer !== null) {
        return;
      }

      void attempt();
    },

    retryNow() {
      if (!active || inFlight) {
        return;
      }

      clearTimer();
      void attempt();
    },

    stop() {
      active = false;
      failures = 0;
      clearTimer();
    },
  };
}
