// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../auth/context/authContext';

const CHUNK_ERROR =
  'Failed to fetch dynamically imported module: /assets/js/Marketplace-abc123.js';

// El árbol de rutas es el real; solo la pantalla del marketplace se sustituye
// por una que falla igual que un `import()` perdido.
vi.mock('./screenRoutes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./screenRoutes')>();

  return {
    ...actual,
    MarketplaceRoute: () => {
      throw new Error(
        'Failed to fetch dynamically imported module: /assets/js/Marketplace-abc123.js'
      );
    },
  };
});

vi.mock('../shared/observability/reportClientError', () => ({
  reportClientError: vi.fn(),
}));

import { reportClientError } from '../shared/observability/reportClientError';
import { routes } from './routes';
import { RouteErrorScreen } from './RouteErrorScreen';

const anonymous: AuthContextValue = {
  status: 'anonymous',
  restored: false,
  isDemo: false,
  usuario: null,
  login: vi.fn(async () => undefined),
  register: vi.fn(async () => undefined),
  loginDemo: vi.fn(),
  logout: vi.fn(async () => undefined),
};

beforeEach(() => {
  // React y React Router registran el error capturado: se silencia el ruido.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('errorElement de las rutas', () => {
  it('un import() fallido muestra una pantalla en español con «Recargar» y sin stack', () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/marketplace'] });
    render(
      <AuthContext.Provider value={anonymous}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    );

    expect(
      screen.getByRole('heading', { name: 'No pudimos cargar esta pantalla' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Recargar' })).toBeInTheDocument();
    expect(screen.queryByText(/Unexpected Application Error/)).not.toBeInTheDocument();
    // Ni el mensaje ni el stack del error llegan a la pantalla.
    expect(document.body.textContent).not.toContain('dynamically imported');
    expect(document.body.textContent).not.toMatch(/\bat\s+\S+\s+\(/);
  });

  it('reporta el error original cuando hay un endpoint configurado', () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/marketplace'] });
    render(
      <AuthContext.Provider value={anonymous}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    );

    expect(reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({ message: CHUNK_ERROR })
    );
  });

  it('«Recargar» vuelve a cargar la página', () => {
    const onReload = vi.fn();
    function Broken(): React.ReactElement {
      throw new Error('fallo al renderizar');
    }
    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: <Broken />,
          errorElement: <RouteErrorScreen onReload={onReload} />,
        },
      ],
      { initialEntries: ['/'] }
    );
    render(<RouterProvider router={router} />);

    fireEvent.click(screen.getByRole('button', { name: 'Recargar' }));

    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('sin `onReload` recarga la ventana del navegador', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    function Broken(): React.ReactElement {
      throw new Error('fallo al renderizar');
    }
    const router = createMemoryRouter(
      [{ path: '/', element: <Broken />, errorElement: <RouteErrorScreen /> }],
      { initialEntries: ['/'] }
    );
    render(<RouterProvider router={router} />);

    fireEvent.click(screen.getByRole('button', { name: 'Recargar' }));

    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('las rutas sanas siguen funcionando', () => {
    const router = createMemoryRouter(routes, {
      initialEntries: ['/ruta-que-no-existe'],
    });
    render(
      <AuthContext.Provider value={anonymous}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    );

    expect(
      screen.getByRole('heading', { name: 'Esta página no existe' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recargar' })).not.toBeInTheDocument();
  });
});
