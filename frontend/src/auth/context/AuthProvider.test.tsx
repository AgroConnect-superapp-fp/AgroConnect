// @vitest-environment jsdom
import { StrictMode, type ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/apiClient';
import { queryClient } from '../../shared/api/queryClient';
import { queryKeys } from '../../shared/api/queryKeys';
import { authApi } from '../api/authClient';
import {
  SESSION_HINT_KEY,
  clearSessionHint,
  hasSessionHint,
  markSessionHint,
} from '../session/sessionHint';
import type { AuthSession } from '../types';
import { AuthProvider } from './AuthProvider';
import { useAuth } from './useAuth';

vi.mock('../api/authClient', () => ({
  authApi: {
    refresh: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  },
}));

const mockedRefresh = vi.mocked(authApi.refresh);
const mockedLogin = vi.mocked(authApi.login);
const mockedLogout = vi.mocked(authApi.logout);

// Espías sobre el prototipo de Storage: cualquier uso de localStorage por
// parte del provider (leer, escribir o borrar) queda registrado aquí. El
// contrato de la migración cookie-only es que NINGÚN token ni dato del usuario
// toca el almacenamiento del navegador: solo la pista de sesión (la bandera
// «1» bajo SESSION_HINT_KEY, sin datos).
function spyOnStorage() {
  return {
    getItem: vi.spyOn(Storage.prototype, 'getItem'),
    setItem: vi.spyOn(Storage.prototype, 'setItem'),
    removeItem: vi.spyOn(Storage.prototype, 'removeItem'),
  };
}

let storageSpies = spyOnStorage();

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

/** Solo se leyó, escribió o borró la pista de sesión, y solo con la bandera «1». */
function expectOnlySessionHintPersisted(): void {
  const touchedKeys = [
    ...storageSpies.getItem.mock.calls,
    ...storageSpies.setItem.mock.calls,
    ...storageSpies.removeItem.mock.calls,
  ].map(([key]) => key);

  expect(touchedKeys.every((key) => key === SESSION_HINT_KEY)).toBe(true);
  expect(storageSpies.setItem.mock.calls.every(([, value]) => value === '1')).toBe(true);
}

function AuthProbe(): ReactElement {
  const { status, restored, isDemo, usuario, login, loginDemo, logout, retrySession } =
    useAuth();

  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="restored">{String(restored)}</span>
      <span data-testid="demo">{String(isDemo)}</span>
      <span data-testid="usuario">{usuario?.nombre ?? 'sin-sesion'}</span>
      <button
        onClick={() =>
          login({ correo: 'maria.lopez@example.com', password: 'Agro2026*' }).catch(
            () => undefined
          )
        }
      >
        login
      </button>
      <button onClick={loginDemo}>demo</button>
      <button onClick={() => logout().catch(() => undefined)}>logout</button>
      <button onClick={retrySession}>reintentar</button>
    </div>
  );
}

function mountAuth(withStrictMode = false): void {
  const tree = (
    <AuthProvider>
      <AuthProbe />
    </AuthProvider>
  );
  render(withStrictMode ? <StrictMode>{tree}</StrictMode> : tree);
}

function status(): string | null {
  return screen.getByTestId('status').textContent;
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

/** Avanza el reloj falso y deja resolver las promesas pendientes. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('AuthProvider (sesión cookie-only)', () => {
  // Sin `globals: true` en vitest, testing-library no auto-desmonta: sin este
  // cleanup los renders se acumulan y los queries encuentran duplicados.
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    // Sin implementaciones ni llamadas heredadas de la prueba anterior.
    vi.restoreAllMocks();
    vi.resetAllMocks();
    clearSessionHint();
    localStorage.clear();
    queryClient.clear();
    // Los espías se crean después de limpiar para no contar la propia limpieza.
    storageSpies = spyOnStorage();
  });

  describe('sin pista de sesión (visitante anónimo)', () => {
    it('es anónimo desde el primer render y no llama a refresh ni toca el almacenamiento más que para leer la pista', async () => {
      mountAuth();

      // Sin esperar nada: no hay estado «loading» ni petición.
      expect(status()).toBe('anonymous');
      expect(screen.getByTestId('usuario').textContent).toBe('sin-sesion');

      await act(async () => undefined);

      expect(mockedRefresh).not.toHaveBeenCalled();
      expect(storageSpies.setItem).not.toHaveBeenCalled();
      expect(storageSpies.removeItem).not.toHaveBeenCalled();
      expect(localStorage).toHaveLength(0);
      expectOnlySessionHintPersisted();
    });

    it('tampoco llama a refresh en StrictMode ni pasado el tiempo', async () => {
      vi.useFakeTimers();

      mountAuth(true);
      await advance(10 * 60_000);

      expect(mockedRefresh).not.toHaveBeenCalled();
      expect(status()).toBe('anonymous');
    });

    it('el login deja la sesión en memoria y escribe solo la pista', async () => {
      mockedLogin.mockResolvedValue(session);
      mountAuth();

      await click('login');

      await waitFor(() => expect(status()).toBe('authenticated'));
      expect(screen.getByTestId('usuario').textContent).toBe('María Fernanda López');
      expect(screen.getByTestId('restored').textContent).toBe('false');
      expect(hasSessionHint()).toBe(true);
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('1');
      expectOnlySessionHintPersisted();
    });

    it('un login fallido no deja pista', async () => {
      mockedLogin.mockRejectedValue(new ApiError(401, 'INVALID_CREDENTIALS', 'x'));
      mountAuth();

      await click('login');

      expect(status()).toBe('anonymous');
      expect(hasSessionHint()).toBe(false);
      expect(storageSpies.setItem).not.toHaveBeenCalled();
    });
  });

  describe('con pista de sesión', () => {
    beforeEach(() => {
      markSessionHint();
    });

    it('confirma la sesión con el servidor y conserva la pista', async () => {
      mockedRefresh.mockResolvedValue(session);

      mountAuth();
      expect(status()).toBe('loading');

      await waitFor(() => expect(status()).toBe('authenticated'));
      expect(screen.getByTestId('usuario').textContent).toBe('María Fernanda López');
      expect(screen.getByTestId('restored').textContent).toBe('true');
      expect(mockedRefresh).toHaveBeenCalledTimes(1);
      // Cada intento lleva su propio tiempo límite: el servidor puede no responder.
      expect(mockedRefresh).toHaveBeenCalledWith(20_000);
      expect(hasSessionHint()).toBe(true);
      expectOnlySessionHintPersisted();
    });

    it('si el servidor responde 401 borra la pista y queda anónimo sin reintentos', async () => {
      vi.useFakeTimers();
      mockedRefresh.mockRejectedValue(
        new ApiError(401, 'TOKEN_INVALID', 'Token inválido')
      );

      mountAuth();
      await advance(0);

      expect(status()).toBe('anonymous');
      expect(hasSessionHint()).toBe(false);
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBeNull();

      await advance(10 * 60_000);
      expect(mockedRefresh).toHaveBeenCalledTimes(1);
    });

    it.each([
      [403, 'EMAIL_NOT_VERIFIED'],
      [422, 'VALIDATION_ERROR'],
    ])(
      'si el servidor responde %d (%s) también cierra la sesión y borra la pista',
      async (httpStatus, code) => {
        mockedRefresh.mockRejectedValue(new ApiError(httpStatus, code, 'x'));

        mountAuth();

        await waitFor(() => expect(status()).toBe('anonymous'));
        expect(hasSessionHint()).toBe(false);
      }
    );

    it.each([
      ['la red cae', networkError()],
      ['el servidor responde 503', new ApiError(503, 'SERVICE_UNAVAILABLE', 'x')],
      ['el límite de intentos responde 429', new ApiError(429, 'RATE_LIMITED', 'x')],
    ])(
      'cuando %s NO degrada a anónimo: queda incierta, conserva la pista y reintenta',
      async (_caso, error) => {
        vi.useFakeTimers();
        vi.spyOn(Math, 'random').mockReturnValue(1);
        mockedRefresh.mockRejectedValue(error);

        mountAuth();
        await advance(0);

        expect(status()).toBe('uncertain');
        expect(hasSessionHint()).toBe(true);
        expect(mockedRefresh).toHaveBeenCalledTimes(1);

        await advance(2_000);
        expect(mockedRefresh).toHaveBeenCalledTimes(2);
        await advance(4_000);
        expect(mockedRefresh).toHaveBeenCalledTimes(3);
        expect(status()).toBe('uncertain');
        expect(hasSessionHint()).toBe(true);
      }
    );

    it('recupera la sesión sola cuando vuelve la conexión', async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, 'random').mockReturnValue(1);
      mockedRefresh.mockRejectedValueOnce(networkError()).mockResolvedValue(session);

      mountAuth();
      await advance(0);
      expect(status()).toBe('uncertain');

      await advance(2_000);

      expect(status()).toBe('authenticated');
      expect(screen.getByTestId('restored').textContent).toBe('true');
      expect(hasSessionHint()).toBe(true);

      await advance(10 * 60_000);
      expect(mockedRefresh).toHaveBeenCalledTimes(2);
    });

    it('si tras los reintentos el servidor la rechaza, borra la pista y queda anónimo', async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, 'random').mockReturnValue(1);
      mockedRefresh
        .mockRejectedValueOnce(networkError())
        .mockRejectedValue(new ApiError(401, 'TOKEN_INVALID', 'x'));

      mountAuth();
      await advance(0);
      await advance(2_000);

      expect(status()).toBe('anonymous');
      expect(hasSessionHint()).toBe(false);
    });

    it('«reintentar» confirma la sesión de inmediato, sin esperar el retroceso', async () => {
      vi.useFakeTimers();
      mockedRefresh.mockRejectedValueOnce(networkError()).mockResolvedValue(session);

      mountAuth();
      await advance(0);
      expect(status()).toBe('uncertain');

      await click('reintentar');
      await advance(0);

      expect(mockedRefresh).toHaveBeenCalledTimes(2);
      expect(status()).toBe('authenticated');
    });

    it('al volver la conexión (evento online) reintenta de inmediato', async () => {
      vi.useFakeTimers();
      mockedRefresh.mockRejectedValueOnce(networkError()).mockResolvedValue(session);

      mountAuth();
      await advance(0);
      expect(status()).toBe('uncertain');

      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      await advance(0);

      expect(mockedRefresh).toHaveBeenCalledTimes(2);
      expect(status()).toBe('authenticated');
    });

    it('ignora el evento online cuando la sesión no está incierta', async () => {
      mockedRefresh.mockResolvedValue(session);
      mountAuth();
      await waitFor(() => expect(status()).toBe('authenticated'));

      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });

      expect(mockedRefresh).toHaveBeenCalledTimes(1);
    });

    it('iniciar sesión durante la incertidumbre cancela los reintentos', async () => {
      vi.useFakeTimers();
      mockedRefresh.mockRejectedValue(networkError());
      mockedLogin.mockResolvedValue(session);

      mountAuth();
      await advance(0);
      expect(status()).toBe('uncertain');

      await click('login');
      await advance(10 * 60_000);

      expect(status()).toBe('authenticated');
      expect(screen.getByTestId('restored').textContent).toBe('false');
      expect(hasSessionHint()).toBe(true);
      expect(mockedRefresh).toHaveBeenCalledTimes(1);
    });

    it('un rechazo que llega después de iniciar sesión no borra la pista nueva', async () => {
      let rejectRefresh: (error: unknown) => void = () => undefined;
      mockedRefresh.mockReturnValue(
        new Promise<AuthSession>((_resolve, reject) => {
          rejectRefresh = reject;
        })
      );
      mockedLogin.mockResolvedValue(session);

      mountAuth();
      await click('login');
      await act(async () => {
        rejectRefresh(new ApiError(401, 'TOKEN_INVALID', 'x'));
      });

      expect(status()).toBe('authenticated');
      expect(hasSessionHint()).toBe(true);
    });

    it('al desmontar el proveedor se cancelan los reintentos', async () => {
      vi.useFakeTimers();
      mockedRefresh.mockRejectedValue(networkError());

      mountAuth();
      await advance(0);
      cleanup();
      await advance(10 * 60_000);

      expect(mockedRefresh).toHaveBeenCalledTimes(1);
    });

    it('en StrictMode el refresh del montaje se ejecuta una sola vez', async () => {
      mockedRefresh.mockResolvedValue(session);

      mountAuth(true);

      await waitFor(() => expect(status()).toBe('authenticated'));
      expect(mockedRefresh).toHaveBeenCalledTimes(1);
      expectOnlySessionHintPersisted();
    });

    it('una sesión expirada borra la pista y vacía la caché de datos', async () => {
      mockedRefresh.mockResolvedValue(session);

      mountAuth();
      await waitFor(() => expect(status()).toBe('authenticated'));

      queryClient.setQueryData(queryKeys.profile.me(), { usuario: session.usuario });
      await act(async () => {
        window.dispatchEvent(new Event('agroconnect:session-expired'));
      });

      await waitFor(() => expect(status()).toBe('anonymous'));
      expect(queryClient.getQueryData(queryKeys.profile.me())).toBeUndefined();
      expect(hasSessionHint()).toBe(false);
    });
  });

  describe('cierre de sesión', () => {
    it('limpia el estado, borra la pista y revoca la cookie', async () => {
      mockedLogin.mockResolvedValue(session);
      mockedLogout.mockResolvedValue(undefined);
      mountAuth();
      await click('login');
      await waitFor(() => expect(status()).toBe('authenticated'));
      expect(hasSessionHint()).toBe(true);

      await click('logout');

      await waitFor(() => expect(status()).toBe('anonymous'));
      expect(mockedLogout).toHaveBeenCalledTimes(1);
      expect(hasSessionHint()).toBe(false);
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBeNull();
      expectOnlySessionHintPersisted();
    });

    it('vacía la caché de datos del usuario anterior', async () => {
      mockedLogin.mockResolvedValue(session);
      mockedLogout.mockResolvedValue(undefined);
      mountAuth();
      await click('login');
      await waitFor(() => expect(status()).toBe('authenticated'));

      queryClient.setQueryData(queryKeys.profile.me(), { usuario: session.usuario });
      await click('logout');

      await waitFor(() => expect(status()).toBe('anonymous'));
      expect(queryClient.getQueryData(queryKeys.profile.me())).toBeUndefined();
    });

    it('si el servidor falla conserva la sesión y la pista (la cookie sigue viva)', async () => {
      mockedLogin.mockResolvedValue(session);
      mockedLogout.mockRejectedValue(networkError());
      mountAuth();
      await click('login');
      await waitFor(() => expect(status()).toBe('authenticated'));

      await click('logout');

      expect(status()).toBe('authenticated');
      expect(hasSessionHint()).toBe(true);
    });
  });

  describe('sesión demo', () => {
    it('vive solo en memoria: no escribe la pista y su cierre revoca una cookie real residual', async () => {
      // Aunque la revocación falle, la demo debe poder cerrarse localmente.
      mockedLogout.mockRejectedValue(networkError());
      mountAuth();

      await click('demo');
      await waitFor(() => expect(status()).toBe('authenticated'));
      expect(screen.getByTestId('usuario').textContent).toBe('Visitante Demo');
      expect(screen.getByTestId('demo').textContent).toBe('true');
      expect(hasSessionHint()).toBe(false);
      expect(storageSpies.setItem).not.toHaveBeenCalled();

      await click('logout');
      await waitFor(() => expect(status()).toBe('anonymous'));
      expect(mockedLogout).toHaveBeenCalledTimes(1);
      expect(storageSpies.setItem).not.toHaveBeenCalled();
    });

    it('no permite reemplazar una sesión real por la demo', async () => {
      mockedLogin.mockResolvedValue(session);
      mountAuth();

      await click('login');
      await waitFor(() => expect(status()).toBe('authenticated'));
      expect(screen.getByTestId('usuario').textContent).toBe('María Fernanda López');

      await click('demo');

      expect(status()).toBe('authenticated');
      expect(screen.getByTestId('usuario').textContent).toBe('María Fernanda López');
      expect(mockedLogout).not.toHaveBeenCalled();
    });

    it('abrir la demo mientras se confirma la sesión cancela los reintentos y no pisa la demo', async () => {
      vi.useFakeTimers();
      markSessionHint();
      mockedRefresh.mockRejectedValue(networkError());

      mountAuth();
      await advance(0);
      expect(status()).toBe('uncertain');

      await click('demo');
      await advance(10 * 60_000);

      expect(status()).toBe('authenticated');
      expect(screen.getByTestId('demo').textContent).toBe('true');
      expect(mockedRefresh).toHaveBeenCalledTimes(1);
      // La pista real se conserva: la próxima visita volverá a intentarlo.
      expect(hasSessionHint()).toBe(true);
    });
  });

  it('sin tocar la pista, ninguna operación guarda tokens ni datos del usuario', async () => {
    mockedLogin.mockResolvedValue(session);
    mountAuth();
    await click('login');
    await waitFor(() => expect(status()).toBe('authenticated'));

    const serialized = JSON.stringify(Object.entries(localStorage));

    expect(serialized).not.toContain(session.usuario.correo);
    expect(serialized).not.toContain(session.usuario.nombre);
    expect(serialized).not.toContain(session.usuario.id);
    expect(localStorage).toHaveLength(1);
  });
});
