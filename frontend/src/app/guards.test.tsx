// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../auth/context/authContext';
import { createAuthenticatedValue, createAuthValue } from '../test/authFixtures';

// Se stubean solo las pantallas pesadas: las guardas y `WelcomeRoute` se
// prueban contra el árbol de rutas real que usa la aplicación.
vi.mock('./screenRoutes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./screenRoutes')>();

  return {
    ...actual,
    RolesRoute: () => <p>roles</p>,
    RegisterRoute: () => <p>registro</p>,
    LoginRoute: () => <p>login</p>,
    ForgotPasswordRoute: () => <p>recuperar</p>,
    ResetRoute: () => <p>reset</p>,
    VerifyRoute: () => <p>verificar</p>,
    MarketplaceRoute: () => <p>marketplace</p>,
    DashboardRoute: () => <p>panel</p>,
    ProfileRoute: () => <p>perfil</p>,
    ModerationRoute: () => <p>moderacion</p>,
    PublishRoute: () => <p>publicar</p>,
  };
});

import { routes } from './routes';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function authenticated(
  rol: Parameters<typeof createAuthenticatedValue>[0],
  overrides: Partial<AuthContextValue> = {}
) {
  return createAuthenticatedValue(rol, overrides);
}

function renderAt(initialEntry: string, auth: AuthContextValue) {
  const router = createMemoryRouter(routes, { initialEntries: [initialEntry] });
  const view = render(
    <AuthContext.Provider value={auth}>
      <RouterProvider router={router} />
    </AuthContext.Provider>
  );

  /** Cambia el valor del contexto sin recrear el router (la sesión cambió de estado). */
  const setAuth = (next: AuthContextValue): void =>
    view.rerender(
      <AuthContext.Provider value={next}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    );

  return { router, setAuth };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const SPINNER = 'Cargando AgroConnect…';

describe('SessionGate', () => {
  it.each([
    ['/login', 'login'],
    ['/registro', 'registro'],
    ['/roles', 'roles'],
    ['/recuperar', 'recuperar'],
    ['/reset', 'reset'],
    ['/verificar', 'verificar'],
    ['/marketplace', 'marketplace'],
  ])('no bloquea %s mientras se confirma la sesión', (path, text) => {
    renderAt(path, createAuthValue({ status: 'loading' }));

    // Síncrono: sin pantalla de carga ni espera de la renovación.
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(SPINNER)).toBeNull();
    expect(screen.queryByTestId('session-notice')).toBeNull();
  });

  it('muestra la portada sin esperar la confirmación de la sesión', async () => {
    renderAt('/', createAuthValue({ status: 'loading' }));

    expect(await screen.findByText(/Bienvenido a AgroConnect/i)).toBeInTheDocument();
    expect(screen.queryByText(SPINNER)).toBeNull();
  });

  it('muestra el 404 sin esperar la confirmación de la sesión', async () => {
    renderAt('/ruta-inexistente', createAuthValue({ status: 'loading' }));

    expect(await screen.findByText('Esta página no existe')).toBeInTheDocument();
  });

  it.each(['loading', 'anonymous', 'authenticated'] as const)(
    'no muestra el aviso de conexión con la sesión en «%s»',
    (status) => {
      renderAt('/marketplace', createAuthValue({ status }));

      expect(screen.queryByTestId('session-notice')).toBeNull();
    }
  );

  it('con la sesión incierta muestra las rutas públicas y un aviso de conexión', () => {
    renderAt('/marketplace', createAuthValue({ status: 'uncertain' }));

    expect(screen.getByText('marketplace')).toBeInTheDocument();
    const notice = screen.getByTestId('session-notice');
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveTextContent('Sin conexión con el servidor');
    expect(notice).toHaveTextContent('sigue guardada');
  });

  it('el aviso permite reintentar de inmediato', () => {
    const retrySession = vi.fn();
    renderAt('/marketplace', createAuthValue({ status: 'uncertain', retrySession }));

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar ahora' }));

    expect(retrySession).toHaveBeenCalledTimes(1);
  });

  it('el aviso desaparece cuando la sesión se confirma', () => {
    const { setAuth } = renderAt(
      '/marketplace',
      createAuthValue({ status: 'uncertain' })
    );
    expect(screen.getByTestId('session-notice')).toBeInTheDocument();

    setAuth(authenticated('productor'));

    expect(screen.queryByTestId('session-notice')).toBeNull();
  });
});

describe('RequireAuth', () => {
  it('redirige al login conservando la ruta original en returnTo', async () => {
    const { router } = renderAt('/moderacion?limit=10', createAuthValue());

    expect(await screen.findByText('login')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?returnTo=%2Fmoderacion%3Flimit%3D10');
  });

  it('permite el paso a un usuario autenticado', async () => {
    renderAt('/panel', authenticated('productor'));

    expect(await screen.findByText('panel')).toBeTruthy();
  });

  describe('mientras se confirma la sesión', () => {
    it('muestra la pantalla de carga', () => {
      renderAt('/panel', createAuthValue({ status: 'loading' }));

      expect(screen.getByText(SPINNER)).toBeInTheDocument();
      expect(screen.queryByText('panel')).toBeNull();
    });

    it('espera 8 s y entonces explica la demora sin cerrar la sesión', async () => {
      vi.useFakeTimers();
      const { router } = renderAt('/panel', createAuthValue({ status: 'loading' }));

      await advance(7_999);
      expect(screen.getByText(SPINNER)).toBeInTheDocument();
      expect(screen.queryByTestId('session-pending')).toBeNull();

      await advance(1);
      expect(screen.queryByText(SPINNER)).toBeNull();
      expect(screen.getByTestId('session-pending')).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Confirmando tu sesión…' })
      ).toBeInTheDocument();
      expect(screen.getByText(/tu sesión no se ha cerrado/)).toBeInTheDocument();
      // No se redirige: la sesión puede seguir siendo válida.
      expect(router.state.location.pathname).toBe('/panel');
    });

    it('abre la ruta en cuanto la sesión se confirma, también tras la demora', async () => {
      vi.useFakeTimers();
      const { setAuth } = renderAt('/panel', createAuthValue({ status: 'loading' }));
      await advance(9_000);
      expect(screen.getByTestId('session-pending')).toBeInTheDocument();

      setAuth(authenticated('productor', { restored: true }));
      await advance(0);

      expect(screen.getByText('panel')).toBeInTheDocument();
      expect(screen.queryByTestId('session-pending')).toBeNull();
    });

    it('no muestra la demora si la sesión se resuelve antes de 8 s', async () => {
      vi.useFakeTimers();
      const { setAuth } = renderAt('/panel', createAuthValue({ status: 'loading' }));
      await advance(5_000);

      setAuth(authenticated('productor'));
      await advance(10_000);

      expect(screen.getByText('panel')).toBeInTheDocument();
      expect(screen.queryByTestId('session-pending')).toBeNull();
    });

    it('redirige al login si el servidor rechaza la sesión', async () => {
      vi.useFakeTimers();
      const { router, setAuth } = renderAt(
        '/panel',
        createAuthValue({ status: 'loading' })
      );
      await advance(2_000);

      setAuth(createAuthValue({ status: 'anonymous' }));
      await advance(0);

      expect(screen.getByText('login')).toBeInTheDocument();
      expect(router.state.location.search).toBe('?returnTo=%2Fpanel');
    });
  });

  describe('con la sesión incierta', () => {
    it('explica que no hay conexión sin redirigir ni cerrar la sesión', () => {
      const { router } = renderAt('/panel', createAuthValue({ status: 'uncertain' }));

      expect(screen.getByTestId('session-pending')).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'No pudimos confirmar tu sesión' })
      ).toBeInTheDocument();
      expect(screen.getByText(/Tu sesión sigue guardada/)).toBeInTheDocument();
      expect(screen.queryByText('panel')).toBeNull();
      expect(router.state.location.pathname).toBe('/panel');
      // El aviso con «Reintentar ahora» acompaña a la pantalla.
      expect(
        screen.getByRole('button', { name: 'Reintentar ahora' })
      ).toBeInTheDocument();
    });

    it('ofrece iniciar sesión de nuevo conservando la ruta pedida', () => {
      const { router } = renderAt(
        '/moderacion?limit=10',
        createAuthValue({ status: 'uncertain' })
      );

      fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión de nuevo' }));

      expect(router.state.location.pathname).toBe('/login');
      expect(router.state.location.search).toBe('?returnTo=%2Fmoderacion%3Flimit%3D10');
    });

    it('ofrece volver al inicio', async () => {
      const { router } = renderAt('/panel', createAuthValue({ status: 'uncertain' }));

      fireEvent.click(screen.getByRole('button', { name: 'Ir al inicio' }));

      expect(router.state.location.pathname).toBe('/');
      expect(await screen.findByText(/Bienvenido a AgroConnect/i)).toBeInTheDocument();
    });

    it('abre la ruta cuando la sesión se confirma', () => {
      const { setAuth } = renderAt('/panel', createAuthValue({ status: 'uncertain' }));

      setAuth(authenticated('productor', { restored: true }));

      expect(screen.getByText('panel')).toBeInTheDocument();
      expect(screen.queryByTestId('session-pending')).toBeNull();
      expect(screen.queryByTestId('session-notice')).toBeNull();
    });
  });
});

describe('RequireRole', () => {
  it('permite el paso al rol autorizado', async () => {
    renderAt('/moderacion', authenticated('administrador'));

    expect(await screen.findByText('moderacion')).toBeTruthy();
  });

  it('devuelve al panel a un usuario con otro rol', async () => {
    renderAt('/moderacion', authenticated('productor'));

    expect(await screen.findByText('panel')).toBeTruthy();
  });

  it('reserva la publicación para productores', async () => {
    renderAt('/publicar', authenticated('administrador'));

    expect(await screen.findByText('panel')).toBeTruthy();
  });
});

describe('PublicOnly', () => {
  it('expulsa del login a un usuario con sesión', async () => {
    renderAt('/login', authenticated('comprador_b2c'));

    expect(await screen.findByText('panel')).toBeTruthy();
  });

  it('deja entrar al login sin sesión', async () => {
    renderAt('/login', createAuthValue());

    expect(await screen.findByText('login')).toBeTruthy();
  });

  it.each(['loading', 'uncertain'] as const)(
    'muestra el login de inmediato con la sesión en «%s»',
    (status) => {
      renderAt('/login', createAuthValue({ status }));

      expect(screen.getByText('login')).toBeInTheDocument();
      expect(screen.queryByText(SPINNER)).toBeNull();
    }
  );

  it('pasa al panel si la sesión se confirma mientras se ve el login', () => {
    const { setAuth } = renderAt('/login', createAuthValue({ status: 'loading' }));
    expect(screen.getByText('login')).toBeInTheDocument();

    setAuth(authenticated('productor', { restored: true }));

    expect(screen.getByText('panel')).toBeInTheDocument();
  });
});

describe('árbol de rutas real', () => {
  it('solo redirige la portada a /panel cuando la sesión se restauró', async () => {
    const { router } = renderAt('/', authenticated('productor', { restored: true }));

    expect(await screen.findByText('panel')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/panel');
  });

  it('mantiene la portada pública para login/demo recientes', async () => {
    renderAt('/', authenticated('productor'));

    expect(await screen.findByText(/Bienvenido a AgroConnect/i)).toBeTruthy();
  });

  it('traduce el enlace heredado ?resetToken= a /reset', async () => {
    const { router } = renderAt('/?resetToken=abc123', createAuthValue());

    expect(await screen.findByText('reset')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/reset');
  });

  it('traduce el enlace heredado ?verifyToken= a /verificar', async () => {
    const { router } = renderAt('/?verifyToken=xyz789', createAuthValue());

    expect(await screen.findByText('verificar')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/verificar');
  });

  it('muestra el 404 y devuelve al inicio a un visitante', async () => {
    renderAt('/ruta-inexistente', createAuthValue());

    expect(await screen.findByText('Esta página no existe')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Volver al inicio' })).toBeTruthy();
  });

  it('devuelve al panel a un usuario autenticado desde el 404', async () => {
    renderAt('/ruta-inexistente', authenticated('productor'));

    expect(await screen.findByText('Esta página no existe')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Volver al panel' })).toBeTruthy();
  });
});
