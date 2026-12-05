// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/context/AuthProvider';
import {
  clearSessionHint,
  hasSessionHint,
  markSessionHint,
} from '../auth/session/sessionHint';
import { queryClient } from '../shared/api/queryClient';

// Se stubean solo las pantallas pesadas; AuthProvider, apiClient, guardas y
// rutas son los reales y `fetch` es la única frontera simulada.
vi.mock('./screenRoutes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./screenRoutes')>();

  return {
    ...actual,
    RegisterRoute: () => <p>registro</p>,
    LoginRoute: () => <p>login</p>,
    MarketplaceRoute: () => <p>marketplace</p>,
    DashboardRoute: () => <p>panel</p>,
  };
});

import { routes } from './routes';

const API = 'http://localhost:4000';

const sessionBody = {
  success: true,
  message: 'Token renovado',
  data: {
    usuario: {
      id: 'u-1',
      nombre: 'María Fernanda López',
      correo: 'maria.lopez@example.com',
      rol: 'productor',
      estado: 'ACTIVO',
      verificado: true,
      fechaRegistro: '2026-01-01T00:00:00.000Z',
    },
  },
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const failure = (status: number, code: string): Response =>
  json({ success: false, error: { code, message: code } }, status);

type RefreshHandler = (init: RequestInit | undefined) => Response | Promise<Response>;

/** Simula el API: solo conoce `/auth/refresh`; cualquier otra llamada es un fallo de la prueba. */
function stubApi(refresh: RefreshHandler): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === `${API}/api/v1/auth/refresh`) {
      return refresh(init);
    }

    throw new Error(`fetch inesperado: ${input}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

function refreshCalls(fetchMock: ReturnType<typeof vi.fn>): number {
  return fetchMock.mock.calls.filter(([url]) => url === `${API}/api/v1/auth/refresh`)
    .length;
}

function renderApp(initialEntry: string) {
  const router = createMemoryRouter(routes, { initialEntries: [initialEntry] });
  render(
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );

  return router;
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const SPINNER = 'Cargando AgroConnect…';

describe('recorrido de la sesión: AuthProvider + apiClient + guardas con fetch simulado', () => {
  beforeEach(() => {
    clearSessionHint();
    localStorage.clear();
    queryClient.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearSessionHint();
  });

  describe('visitante anónimo (sin pista de sesión)', () => {
    it.each(['/login', '/registro', '/marketplace'])(
      'abre %s al instante y sin una sola llamada al API',
      async (path) => {
        const fetchMock = stubApi(() => failure(422, 'VALIDATION_ERROR'));

        renderApp(path);
        await act(async () => undefined);

        expect(screen.queryByText(SPINNER)).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
      }
    );

    it('la portada se muestra sin llamar a /auth/refresh', async () => {
      const fetchMock = stubApi(() => failure(422, 'VALIDATION_ERROR'));

      renderApp('/');

      expect(await screen.findByText(/Bienvenido a AgroConnect/i)).toBeInTheDocument();
      expect(refreshCalls(fetchMock)).toBe(0);
    });

    it('una ruta protegida redirige al login sin consultar al servidor', async () => {
      const fetchMock = stubApi(() => failure(422, 'VALIDATION_ERROR'));

      const router = renderApp('/panel');

      expect(await screen.findByText('login')).toBeInTheDocument();
      expect(router.state.location.search).toBe('?returnTo=%2Fpanel');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('con pista de sesión', () => {
    beforeEach(() => {
      markSessionHint();
    });

    it('restaura la sesión con la cookie y abre la ruta protegida', async () => {
      const fetchMock = stubApi(() => json(sessionBody));

      renderApp('/panel');
      expect(screen.getByText(SPINNER)).toBeInTheDocument();

      expect(await screen.findByText('panel')).toBeInTheDocument();
      expect(refreshCalls(fetchMock)).toBe(1);
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
        method: 'POST',
        credentials: 'include',
      });
      expect(hasSessionHint()).toBe(true);
    });

    it('el login es público: se ve de inmediato aunque la restauración siga en curso', async () => {
      stubApi(() => new Promise<Response>(() => undefined));

      renderApp('/login');

      expect(screen.getByText('login')).toBeInTheDocument();
      expect(screen.queryByText(SPINNER)).toBeNull();
    });

    it.each([
      [401, 'TOKEN_INVALID'],
      [422, 'VALIDATION_ERROR'],
    ])(
      'si el servidor responde %d la ruta protegida lleva al login y se borra la pista',
      async (status, code) => {
        const fetchMock = stubApi(() => failure(status, code));

        const router = renderApp('/panel');

        expect(await screen.findByText('login')).toBeInTheDocument();
        expect(router.state.location.search).toBe('?returnTo=%2Fpanel');
        expect(hasSessionHint()).toBe(false);
        expect(refreshCalls(fetchMock)).toBe(1);
      }
    );

    it('con la red caída NO manda al login: avisa, conserva la pista y se recupera sola', async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, 'random').mockReturnValue(1);
      let online = false;
      const fetchMock = stubApi(() => {
        if (!online) {
          throw new TypeError('Failed to fetch');
        }

        return json(sessionBody);
      });

      const router = renderApp('/panel');
      await advance(0);

      expect(screen.getByTestId('session-pending')).toBeInTheDocument();
      expect(screen.getByTestId('session-notice')).toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/panel');
      expect(hasSessionHint()).toBe(true);

      await advance(2_000);
      expect(refreshCalls(fetchMock)).toBe(2);
      expect(screen.getByTestId('session-pending')).toBeInTheDocument();

      online = true;
      await advance(4_000);

      expect(refreshCalls(fetchMock)).toBe(3);
      expect(screen.getByText('panel')).toBeInTheDocument();
      expect(screen.queryByTestId('session-notice')).toBeNull();
      expect(hasSessionHint()).toBe(true);
    });

    it('con el servidor caído (503) las rutas públicas siguen abiertas con el aviso', async () => {
      vi.useFakeTimers();
      stubApi(() => failure(503, 'SERVICE_UNAVAILABLE'));

      renderApp('/marketplace');
      await advance(0);

      expect(screen.getByText('marketplace')).toBeInTheDocument();
      expect(screen.getByTestId('session-notice')).toHaveTextContent(
        'Sin conexión con el servidor'
      );
      expect(hasSessionHint()).toBe(true);
    });

    it('«Reintentar ahora» confirma la sesión sin esperar el retroceso', async () => {
      vi.useFakeTimers();
      let online = false;
      const fetchMock = stubApi(() => {
        if (!online) {
          throw new TypeError('Failed to fetch');
        }

        return json(sessionBody);
      });

      renderApp('/panel');
      await advance(0);
      expect(screen.getByTestId('session-notice')).toBeInTheDocument();

      online = true;
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar ahora' }));
      await advance(0);

      expect(refreshCalls(fetchMock)).toBe(2);
      expect(screen.getByText('panel')).toBeInTheDocument();
    });

    it('si el servidor no responde, a los 8 s explica la demora y a los 20 s lo trata como fallo de red', async () => {
      vi.useFakeTimers();
      const fetchMock = stubApi(
        (init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            );
          })
      );

      renderApp('/panel');
      await advance(7_999);
      expect(screen.getByText(SPINNER)).toBeInTheDocument();

      await advance(1);
      expect(
        screen.getByRole('heading', { name: 'Confirmando tu sesión…' })
      ).toBeInTheDocument();
      expect(screen.queryByTestId('session-notice')).toBeNull();

      await advance(12_000);
      expect(
        screen.getByRole('heading', { name: 'No pudimos confirmar tu sesión' })
      ).toBeInTheDocument();
      expect(screen.getByTestId('session-notice')).toBeInTheDocument();
      expect(hasSessionHint()).toBe(true);
      expect(refreshCalls(fetchMock)).toBe(1);
    });
  });
});
