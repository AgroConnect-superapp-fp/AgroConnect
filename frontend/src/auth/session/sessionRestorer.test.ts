import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/apiClient';
import type { AuthSession } from '../types';
import { createSessionRestorer } from './sessionRestorer';

const session: AuthSession = {
  usuario: {
    id: 'u-1',
    nombre: 'María Fernanda López',
    correo: 'maria.lopez@example.com',
    rol: 'productor',
    estado: 'ACTIVO',
    verificado: true,
    fechaRegistro: '2026-01-01T00:00:00.000Z',
  },
};

const networkError = () =>
  new ApiError(0, 'NETWORK_ERROR', 'No fue posible conectar con el servidor.');

function setup(refresh: () => Promise<AuthSession>, random: () => number = () => 1) {
  const onRestored = vi.fn();
  const onRejected = vi.fn();
  const onUncertain = vi.fn();
  const restorer = createSessionRestorer({
    refresh,
    onRestored,
    onRejected,
    onUncertain,
    random,
  });

  return { restorer, onRestored, onRejected, onUncertain };
}

/** Deja correr las promesas pendientes sin avanzar el reloj. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe('createSessionRestorer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('resultado del primer intento', () => {
    it('restaura la sesión y no deja temporizadores', async () => {
      const refresh = vi.fn().mockResolvedValue(session);
      const { restorer, onRestored, onRejected, onUncertain } = setup(refresh);

      restorer.start();
      await flush();

      expect(onRestored).toHaveBeenCalledExactlyOnceWith(session);
      expect(onRejected).not.toHaveBeenCalled();
      expect(onUncertain).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each([400, 401, 403, 422])(
      'el estado %d termina el proceso como rechazo, sin reintentos',
      async (status) => {
        const refresh = vi
          .fn()
          .mockRejectedValue(new ApiError(status, 'TOKEN_INVALID', 'x'));
        const { restorer, onRejected, onUncertain } = setup(refresh);

        restorer.start();
        await flush();
        await vi.advanceTimersByTimeAsync(10 * 60_000);

        expect(onRejected).toHaveBeenCalledTimes(1);
        expect(onUncertain).not.toHaveBeenCalled();
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
      }
    );

    it.each([
      ['la red cae', networkError()],
      ['el servidor responde 503', new ApiError(503, 'SERVICE_UNAVAILABLE', 'x')],
      ['el servidor responde 500', new ApiError(500, 'INTERNAL_ERROR', 'x')],
      ['el límite de intentos responde 429', new ApiError(429, 'RATE_LIMITED', 'x')],
      ['un proxy responde 404', new ApiError(404, 'NOT_FOUND', 'x')],
      [
        'un portal cautivo devuelve 200 sin sobre',
        new ApiError(200, 'INTERNAL_ERROR', 'x'),
      ],
      ['falla algo que no es del API', new TypeError('Failed to fetch')],
    ])('queda incierta y reintenta cuando %s', async (_caso, error) => {
      const refresh = vi.fn().mockRejectedValue(error);
      const { restorer, onRejected, onUncertain } = setup(refresh);

      restorer.start();
      await flush();

      expect(onUncertain).toHaveBeenCalledTimes(1);
      expect(onRejected).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(1);
    });
  });

  describe('retroceso exponencial', () => {
    it('espera 2 s, 4 s, 8 s… entre intentos y respeta el tope de 60 s', async () => {
      const refresh = vi.fn().mockRejectedValue(networkError());
      const { restorer } = setup(refresh);
      const waits = [2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000];

      restorer.start();
      await flush();
      expect(refresh).toHaveBeenCalledTimes(1);

      for (const [index, wait] of waits.entries()) {
        await vi.advanceTimersByTimeAsync(wait - 1);
        expect(refresh).toHaveBeenCalledTimes(index + 1);

        await vi.advanceTimersByTimeAsync(1);
        expect(refresh).toHaveBeenCalledTimes(index + 2);
      }
    });

    it('reduce la espera con el jitter y usa Math.random por defecto', async () => {
      const random = vi.spyOn(Math, 'random').mockReturnValue(0);
      const refresh = vi.fn().mockRejectedValue(networkError());
      const onRestored = vi.fn();
      const restorer = createSessionRestorer({
        refresh,
        onRestored,
        onRejected: vi.fn(),
        onUncertain: vi.fn(),
      });

      restorer.start();
      await flush();
      await vi.advanceTimersByTimeAsync(999);
      expect(refresh).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);

      expect(refresh).toHaveBeenCalledTimes(2);
      random.mockRestore();
    });

    it('restaura la sesión cuando vuelve la conexión y deja de reintentar', async () => {
      const refresh = vi
        .fn()
        .mockRejectedValueOnce(networkError())
        .mockRejectedValueOnce(networkError())
        .mockResolvedValue(session);
      const { restorer, onRestored, onUncertain } = setup(refresh);

      restorer.start();
      await flush();
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.advanceTimersByTimeAsync(4_000);

      expect(onUncertain).toHaveBeenCalledTimes(2);
      expect(onRestored).toHaveBeenCalledExactlyOnceWith(session);
      expect(vi.getTimerCount()).toBe(0);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(refresh).toHaveBeenCalledTimes(3);
    });

    it('un rechazo tras fallos transitorios cierra el proceso', async () => {
      const refresh = vi
        .fn()
        .mockRejectedValueOnce(networkError())
        .mockRejectedValue(new ApiError(401, 'TOKEN_INVALID', 'x'));
      const { restorer, onRejected, onRestored } = setup(refresh);

      restorer.start();
      await flush();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(onRejected).toHaveBeenCalledTimes(1);
      expect(onRestored).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('tras un éxito, el siguiente proceso vuelve a la espera inicial', async () => {
      const refresh = vi
        .fn()
        .mockRejectedValueOnce(networkError())
        .mockRejectedValueOnce(networkError())
        .mockResolvedValueOnce(session)
        .mockRejectedValueOnce(networkError())
        .mockResolvedValue(session);
      const { restorer } = setup(refresh);

      restorer.start();
      await flush();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(refresh).toHaveBeenCalledTimes(3);

      restorer.stop();
      restorer.start();
      await flush();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(refresh).toHaveBeenCalledTimes(5);
    });
  });

  describe('un solo intento a la vez', () => {
    it('start es idempotente mientras hay un intento en vuelo', async () => {
      const refresh = vi.fn().mockResolvedValue(session);
      const { restorer, onRestored } = setup(refresh);

      restorer.start();
      restorer.start();
      await flush();

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(onRestored).toHaveBeenCalledTimes(1);
    });

    it('start no lanza otro intento mientras hay uno programado', async () => {
      const refresh = vi.fn().mockRejectedValue(networkError());
      const { restorer } = setup(refresh);

      restorer.start();
      await flush();
      restorer.start();
      await flush();

      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('soporta la secuencia start, stop, start de StrictMode con una sola petición', async () => {
      let resolveRefresh: (value: AuthSession) => void = () => undefined;
      const refresh = vi.fn(
        () =>
          new Promise<AuthSession>((resolve) => {
            resolveRefresh = resolve;
          })
      );
      const { restorer, onRestored } = setup(refresh);

      restorer.start();
      restorer.stop();
      restorer.start();
      resolveRefresh(session);
      await flush();

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(onRestored).toHaveBeenCalledExactlyOnceWith(session);
    });
  });

  describe('stop', () => {
    it('cancela los reintentos programados', async () => {
      const refresh = vi.fn().mockRejectedValue(networkError());
      const { restorer } = setup(refresh);

      restorer.start();
      await flush();
      restorer.stop();
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('descarta el resultado de un intento en vuelo', async () => {
      let resolveRefresh: (value: AuthSession) => void = () => undefined;
      const refresh = vi.fn(
        () =>
          new Promise<AuthSession>((resolve) => {
            resolveRefresh = resolve;
          })
      );
      const { restorer, onRestored, onRejected, onUncertain } = setup(refresh);

      restorer.start();
      restorer.stop();
      resolveRefresh(session);
      await flush();

      expect(onRestored).not.toHaveBeenCalled();
      expect(onRejected).not.toHaveBeenCalled();
      expect(onUncertain).not.toHaveBeenCalled();
    });

    it('descarta también un fallo en vuelo y no programa reintentos', async () => {
      let rejectRefresh: (error: unknown) => void = () => undefined;
      const refresh = vi.fn(
        () =>
          new Promise<AuthSession>((_resolve, reject) => {
            rejectRefresh = reject;
          })
      );
      const { restorer, onUncertain } = setup(refresh);

      restorer.start();
      restorer.stop();
      rejectRefresh(networkError());
      await flush();

      expect(onUncertain).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('permite arrancar de nuevo desde cero', async () => {
      const refresh = vi.fn().mockResolvedValue(session);
      const { restorer, onRestored } = setup(refresh);

      restorer.start();
      await flush();
      restorer.stop();
      restorer.start();
      await flush();

      expect(refresh).toHaveBeenCalledTimes(2);
      expect(onRestored).toHaveBeenCalledTimes(2);
    });
  });

  describe('retryNow', () => {
    it('reintenta de inmediato y cancela la espera programada', async () => {
      const refresh = vi
        .fn()
        .mockRejectedValueOnce(networkError())
        .mockResolvedValue(session);
      const { restorer, onRestored } = setup(refresh);

      restorer.start();
      await flush();
      expect(vi.getTimerCount()).toBe(1);

      restorer.retryNow();
      await flush();

      expect(refresh).toHaveBeenCalledTimes(2);
      expect(onRestored).toHaveBeenCalledExactlyOnceWith(session);
      expect(vi.getTimerCount()).toBe(0);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('no hace nada mientras hay un intento en vuelo', async () => {
      const refresh = vi.fn(() => new Promise<AuthSession>(() => undefined));
      const { restorer } = setup(refresh);

      restorer.start();
      restorer.retryNow();
      await flush();

      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('no hace nada si el proceso no está activo', async () => {
      const refresh = vi.fn().mockResolvedValue(session);
      const { restorer } = setup(refresh);

      restorer.retryNow();
      restorer.start();
      restorer.stop();
      restorer.retryNow();
      await flush();

      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('un nuevo fallo tras retryNow sigue creciendo el retroceso', async () => {
      const refresh = vi.fn().mockRejectedValue(networkError());
      const { restorer } = setup(refresh);

      restorer.start();
      await flush();
      restorer.retryNow();
      await flush();
      expect(refresh).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(3_999);
      expect(refresh).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(refresh).toHaveBeenCalledTimes(3);
    });
  });
});
