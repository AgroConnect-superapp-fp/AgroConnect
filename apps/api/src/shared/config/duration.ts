/**
 * Formato de duración de los JWT: `<número><unidad>` con unidad `s`, `m`, `h`
 * o `d` (por ejemplo `30s`, `15m`, `2h`, `7d`).
 *
 * Es la ÚNICA definición del formato: `env.ts` la usa para rechazar un valor
 * inválido al arrancar y `JwtTokenService` para convertirlo a segundos. Así un
 * valor como `15min` no puede pasar el arranque y fallar recién en el primer
 * login.
 */
export const DURATION_PATTERN = /^(\d+)([smhd])$/;
