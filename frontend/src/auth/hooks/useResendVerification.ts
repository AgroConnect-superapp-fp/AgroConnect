import { useCallback, useRef, useState } from 'react';
import { ApiError, authApi } from '../api/authClient';

/**
 * Respuesta neutra: no revela si el correo existe ni si ya estaba verificado.
 * El API envía como máximo un correo por minuto y por cuenta (responde igual de
 * neutro dentro de ese minuto), por eso se avisa de la espera.
 */
export const RESEND_SENT_MESSAGE =
  'Si el correo está registrado y sin verificar, recibirás un nuevo enlace. Revisa también la carpeta de spam; si acabas de pedir uno, espera un minuto antes de volver a intentar.';

export const RESEND_RATE_LIMITED_MESSAGE =
  'Demasiados intentos. Espera unos minutos e intenta de nuevo.';

const RESEND_GENERIC_ERROR = 'Ocurrió un error inesperado. Intenta de nuevo.';

/** Mensaje de error del reenvío; el API nunca confirma si la cuenta existe. */
export function describeResendError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'RATE_LIMITED') {
      return RESEND_RATE_LIMITED_MESSAGE;
    }

    // Sin conexión o tiempo agotado: el mensaje del cliente ya lo explica.
    if (error.code === 'NETWORK_ERROR') {
      return error.message;
    }
  }

  return RESEND_GENERIC_ERROR;
}

export type ResendStatus = 'idle' | 'sending' | 'sent' | 'error';

export interface ResendVerification {
  status: ResendStatus;
  /** Mensaje de error del último intento; `null` si no falló. */
  error: string | null;
  resend: (correo: string) => Promise<void>;
  reset: () => void;
}

/**
 * Reenvío del enlace de verificación del correo (hallazgo C2). Lo comparten el
 * login (cuando el API responde `EMAIL_NOT_VERIFIED`) y la pantalla de
 * verificación (enlace vencido o sin token).
 */
export function useResendVerification(): ResendVerification {
  const [status, setStatus] = useState<ResendStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  // Evita dos envíos simultáneos aunque el botón se pulse dos veces seguidas.
  const sending = useRef(false);

  const resend = useCallback(async (correo: string): Promise<void> => {
    if (sending.current) {
      return;
    }

    sending.current = true;
    setStatus('sending');
    setError(null);

    try {
      await authApi.resendVerification(correo);
      setStatus('sent');
    } catch (caught) {
      setStatus('error');
      setError(describeResendError(caught));
    } finally {
      sending.current = false;
    }
  }, []);

  const reset = useCallback(() => {
    setStatus('idle');
    setError(null);
  }, []);

  return { status, error, resend, reset };
}
