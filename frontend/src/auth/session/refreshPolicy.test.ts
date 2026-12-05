import { describe, expect, it } from 'vitest';
import {
  REFRESH_RETRY_BASE_MS,
  REFRESH_RETRY_MAX_MS,
  classifyRefreshStatus,
  refreshRetryDelayMs,
} from './refreshPolicy';

describe('classifyRefreshStatus', () => {
  it.each([400, 401, 403, 422])(
    'el estado %d significa que no hay sesión que renovar',
    (status) => {
      expect(classifyRefreshStatus(status)).toBe('rejected');
    }
  );

  it.each([
    [0, 'sin red o tiempo agotado'],
    [408, 'tiempo de espera del servidor'],
    [404, 'proxy mal configurado'],
    [429, 'límite de intentos'],
    [500, 'error interno'],
    [502, 'puerta de enlace'],
    [503, 'servicio no disponible'],
    [504, 'tiempo de la puerta de enlace'],
    [200, 'respuesta 200 con cuerpo inválido (portal cautivo)'],
  ])('el estado %d (%s) es transitorio', (status) => {
    expect(classifyRefreshStatus(status)).toBe('unavailable');
  });
});

describe('refreshRetryDelayMs', () => {
  const max = () => 1;
  const min = () => 0;

  it('duplica la espera máxima en cada reintento', () => {
    expect([1, 2, 3, 4, 5].map((retry) => refreshRetryDelayMs(retry, max))).toEqual([
      2_000, 4_000, 8_000, 16_000, 32_000,
    ]);
  });

  it('nunca supera el tope', () => {
    expect(refreshRetryDelayMs(6, max)).toBe(REFRESH_RETRY_MAX_MS);
    expect(refreshRetryDelayMs(7, max)).toBe(REFRESH_RETRY_MAX_MS);
    expect(refreshRetryDelayMs(10_000, max)).toBe(REFRESH_RETRY_MAX_MS);
  });

  it('aplica un jitter de entre el 50 % y el 100 % de la espera', () => {
    expect(refreshRetryDelayMs(1, min)).toBe(REFRESH_RETRY_BASE_MS / 2);
    expect(refreshRetryDelayMs(3, min)).toBe(4_000);
    expect(refreshRetryDelayMs(10, min)).toBe(REFRESH_RETRY_MAX_MS / 2);
    expect(refreshRetryDelayMs(2, () => 0.5)).toBe(3_000);
  });

  it('usa Math.random por defecto y queda dentro del rango', () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const delay = refreshRetryDelayMs(3);

      expect(delay).toBeGreaterThanOrEqual(4_000);
      expect(delay).toBeLessThanOrEqual(8_000);
    }
  });

  it('trata un número de reintento menor que 1 como el primero', () => {
    expect(refreshRetryDelayMs(0, max)).toBe(REFRESH_RETRY_BASE_MS);
    expect(refreshRetryDelayMs(-3, max)).toBe(REFRESH_RETRY_BASE_MS);
  });
});
