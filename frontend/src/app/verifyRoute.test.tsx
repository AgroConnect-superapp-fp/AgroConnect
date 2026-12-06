// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../auth/api/authClient';
import { SuspenseGate, VerifyRoute } from './screenRoutes';

vi.mock('../auth/api/authClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth/api/authClient')>()),
  authApi: { verifyEmail: vi.fn(), resendVerification: vi.fn() },
}));

const mockedVerify = vi.mocked(authApi.verifyEmail);
const mockedResend = vi.mocked(authApi.resendVerification);

function renderAt(initialEntry: string) {
  const router = createMemoryRouter(
    [
      {
        element: <SuspenseGate />,
        children: [
          { path: '/verificar', element: <VerifyRoute /> },
          { path: '/login', element: <p>pantalla de login</p> },
        ],
      },
    ],
    { initialEntries: [initialEntry] }
  );
  render(<RouterProvider router={router} />);

  return router;
}

describe('VerifyRoute', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('/verificar sin token NO redirige al login: muestra el formulario de reenvío', async () => {
    const router = renderAt('/verificar');

    expect(await screen.findByTestId('verify-correo')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/verificar');
    expect(screen.queryByText('pantalla de login')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Reenviar enlace de verificación' })
    ).toBeInTheDocument();
  });

  it('un token vacío (?token=) se trata como un enlace sin token', async () => {
    renderAt('/verificar?token=');

    expect(await screen.findByTestId('verify-correo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmar verificación' })).toBeNull();
  });

  it('reenvía desde la pantalla sin token y confirma de forma neutra', async () => {
    mockedResend.mockResolvedValue(null);
    renderAt('/verificar');

    fireEvent.change(await screen.findByTestId('verify-correo'), {
      target: { value: 'maria.lopez@example.com' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Reenviar enlace de verificación' })
    );

    expect(await screen.findByTestId('verify-resent')).toBeInTheDocument();
    expect(mockedResend).toHaveBeenCalledExactlyOnceWith('maria.lopez@example.com');
  });

  it('con token ofrece confirmar y limpia el token de la barra de direcciones', async () => {
    mockedVerify.mockResolvedValue(null);
    const router = renderAt('/verificar?token=abc123');

    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirmar verificación' })
    );

    expect(await screen.findByTestId('verify-success')).toBeInTheDocument();
    expect(mockedVerify).toHaveBeenCalledExactlyOnceWith('abc123');
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('«Ir a iniciar sesión» y «Volver al inicio de sesión» llevan al login', async () => {
    mockedVerify.mockResolvedValue(null);
    const router = renderAt('/verificar?token=abc123');

    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirmar verificación' })
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Ir a iniciar sesión' }));
    expect(router.state.location.pathname).toBe('/login');

    await router.navigate('/verificar');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Volver al inicio de sesión' })
    );
    expect(router.state.location.pathname).toBe('/login');
  });
});
