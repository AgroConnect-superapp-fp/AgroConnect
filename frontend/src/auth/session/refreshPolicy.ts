/**
 * Política de renovación de la sesión (hallazgos C3 y C4 del barrido).
 *
 * `POST /auth/refresh` puede fallar por dos causas muy distintas y el cliente
 * debe tratarlas distinto:
 *
 * - `rejected`: el servidor respondió y no hay sesión que renovar (cookie
 *   vencida, revocada o ausente). La sesión terminó y hay que pedir login.
 * - `unavailable`: no se pudo consultar (sin red, tiempo agotado, 5xx, límite de
 *   intentos). La cookie puede seguir siendo válida: no se degrada a anónimo,
 *   se espera y se reintenta.
 */
export type RefreshFailureKind = 'rejected' | 'unavailable';

/**
 * Estados con los que el API contesta «no hay sesión»:
 * - 401: token inválido, vencido o ya rotado.
 * - 403: correo sin verificar (`EMAIL_NOT_VERIFIED`).
 * - 400 y 422: sin cookie de refresco. El interceptor del API copia la cookie al
 *   cuerpo y el esquema falla con 422 `VALIDATION_ERROR` si no hay ninguna.
 *
 * Todo lo demás (429, 5xx, 404 de un proxy mal configurado, estado 0 de red) es
 * transitorio. Tratar un 422 como transitorio dejaría para siempre en
 * «sesión incierta» a quien vuelve después de que la cookie venció.
 */
const SESSION_REJECTED_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 422]);

export function classifyRefreshStatus(status: number): RefreshFailureKind {
  return SESSION_REJECTED_STATUSES.has(status) ? 'rejected' : 'unavailable';
}

/** Espera antes del primer reintento; se duplica en cada fallo consecutivo. */
export const REFRESH_RETRY_BASE_MS = 2_000;
/** Tope de la espera entre reintentos: en 3G una caída suele durar segundos o minutos. */
export const REFRESH_RETRY_MAX_MS = 60_000;

/**
 * Retroceso exponencial con jitter para el reintento número `retry` (1, 2, 3…).
 *
 * La espera es `base × 2^(retry-1)` con tope, multiplicada por un factor entre
 * 0,5 y 1: sin jitter, todos los clientes que perdieron la conexión juntos
 * reintentarían a la vez cuando el servidor se recupera.
 */
export function refreshRetryDelayMs(
  retry: number,
  random: () => number = Math.random
): number {
  const exponential = Math.min(
    REFRESH_RETRY_MAX_MS,
    REFRESH_RETRY_BASE_MS * 2 ** Math.max(0, retry - 1)
  );

  return Math.round(exponential * (0.5 + random() * 0.5));
}
