// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../context/authContext';
import type { PublicUser, RoleName } from '../types';
import { DashboardScreen } from './DashboardScreen';

function user(rol: RoleName, nombre = 'María Fernanda López'): PublicUser {
  return {
    id: 'usuario-1',
    nombre,
    correo: 'maria@example.com',
    rol,
    estado: 'ACTIVO',
    verificado: true,
    fechaRegistro: '2026-01-01T00:00:00.000Z',
  };
}

function createAuth(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    status: 'authenticated',
    restored: false,
    isDemo: false,
    usuario: user('productor'),
    login: vi.fn(async () => undefined),
    register: vi.fn(async () => undefined),
    loginDemo: vi.fn(),
    logout: vi.fn(async () => undefined),
    ...overrides,
  };
}

function renderDashboard(
  auth: AuthContextValue = createAuth(),
  props: Partial<React.ComponentProps<typeof DashboardScreen>> = {}
) {
  const handlers = {
    onOpenMarketplace: vi.fn(),
    onPublishProduct: vi.fn(),
    onOpenProfile: vi.fn(),
    onOpenModeration: vi.fn(),
  };
  render(
    <AuthContext.Provider value={auth}>
      <DashboardScreen {...handlers} {...props} />
    </AuthContext.Provider>
  );
  return handlers;
}

afterEach(cleanup);

describe('DashboardScreen', () => {
  it('sin usuario muestra el mensaje de carga', () => {
    renderDashboard(createAuth({ status: 'loading', usuario: null }));

    expect(screen.getByText('Cargando tu panel…')).toBeInTheDocument();
  });

  it('saluda por el primer nombre y presenta el panel del rol', () => {
    renderDashboard(createAuth({ usuario: user('comprador_b2c') }));

    expect(screen.getByRole('heading', { name: '¡Hola, María!' })).toBeInTheDocument();
    expect(screen.getByText('Panel de Comprador')).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-usuario')).toHaveTextContent(
      'María Fernanda López'
    );
  });

  it('el productor puede publicar; los demás roles no ven esa acción', () => {
    const { onPublishProduct } = renderDashboard(
      createAuth({ usuario: user('productor') })
    );
    fireEvent.click(screen.getByTestId('dashboard-publish'));
    expect(onPublishProduct).toHaveBeenCalledTimes(1);

    cleanup();
    renderDashboard(createAuth({ usuario: user('comprador_b2b') }));
    expect(screen.queryByTestId('dashboard-publish')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-moderation')).not.toBeInTheDocument();
  });

  it('el administrador accede a la moderación y no a publicar', () => {
    const { onOpenModeration } = renderDashboard(
      createAuth({ usuario: user('administrador') })
    );

    fireEvent.click(screen.getByTestId('dashboard-moderation'));

    expect(onOpenModeration).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('dashboard-publish')).not.toBeInTheDocument();
  });

  it('abre el perfil y el prototipo del mercado', () => {
    const { onOpenProfile, onOpenMarketplace } = renderDashboard();

    fireEvent.click(screen.getByTestId('dashboard-profile'));
    fireEvent.click(screen.getByTestId('dashboard-marketplace'));

    expect(onOpenProfile).toHaveBeenCalledTimes(1);
    expect(onOpenMarketplace).toHaveBeenCalledTimes(1);
  });

  it('cierra la sesión y, si el servidor falla, lo informa', async () => {
    const logout = vi.fn(async () => {
      throw new Error('sin red');
    });
    renderDashboard(createAuth({ logout }));

    fireEvent.click(screen.getByTestId('dashboard-logout'));

    expect(await screen.findByTestId('logout-error')).toHaveTextContent(
      'No fue posible cerrar la sesión en el servidor'
    );
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('el banner de registro exitoso se puede cerrar', () => {
    const onDismissSuccessBanner = vi.fn();
    renderDashboard(createAuth({ usuario: user('transportista') }), {
      showSuccessBanner: true,
      onDismissSuccessBanner,
    });

    expect(screen.getByTestId('register-success')).toHaveTextContent('Transportista');
    expect(screen.getByTestId('register-success')).toHaveTextContent('maria@example.com');

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar mensaje' }));
    expect(onDismissSuccessBanner).toHaveBeenCalledTimes(1);
  });
});

describe('DashboardScreen: objetivos táctiles de 48 px (SPEC §3)', () => {
  it('«Mi perfil» y «Cerrar sesión» ya no fuerzan 40 px', () => {
    renderDashboard();

    for (const testId of ['dashboard-profile', 'dashboard-logout']) {
      const className = screen.getByTestId(testId).className;
      expect(className).toContain('min-h-12');
      expect(className).not.toContain('min-h-10');
    }
  });

  it('el botón de cerrar el banner mide 48×48, no 32', () => {
    renderDashboard(createAuth(), { showSuccessBanner: true });

    const className = screen.getByRole('button', { name: 'Cerrar mensaje' }).className;

    expect(className).toContain('min-h-12');
    expect(className).toContain('min-w-12');
    expect(className).not.toMatch(/min-(h|w)-8/);
  });
});
