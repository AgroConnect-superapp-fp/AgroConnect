// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/apiClient';
import { createAuthValue } from '../../test/authFixtures';
import { authApi } from '../api/authClient';
import { AuthContext } from '../context/authContext';
import { LoginScreen } from './LoginScreen';

vi.mock('../api/authClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/authClient')>()),
  authApi: { resendVerification: vi.fn() },
}));

const mockedResend = vi.mocked(authApi.resendVerification);

const onBack = vi.fn();
const onGoToRegister = vi.fn();
const onGoToForgotPassword = vi.fn();
const onSuccess = vi.fn();

function renderLogin(
  login: (payload: { correo: string; password: string }) => Promise<void>
) {
  render(
    <AuthContext.Provider value={createAuthValue({ login })}>
      <LoginScreen
        onBack={onBack}
        onGoToRegister={onGoToRegister}
        onGoToForgotPassword={onGoToForgotPassword}
        onSuccess={onSuccess}
      />
    </AuthContext.Provider>
  );
}

function fill(correo: string, password = 'Agro2026*'): void {
  fireEvent.change(screen.getByTestId('login-correo'), { target: { value: correo } });
  fireEvent.change(screen.getByTestId('login-password'), { target: { value: password } });
}

async function submit(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Iniciar sesión|Ingresando/ })
    ).toBeInTheDocument()
  );
}

const unverified = () =>
  new ApiError(
    403,
    'EMAIL_NOT_VERIFIED',
    'Debes verificar tu correo antes de iniciar sesión'
  );

const RESEND_BUTTON = 'Reenviar enlace de verificación';

describe('LoginScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('entra y avisa con onSuccess cuando las credenciales son válidas', async () => {
    const login = vi.fn().mockResolvedValue(undefined);
    renderLogin(login);
    fill('maria.lopez@example.com');

    await submit();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(login).toHaveBeenCalledWith({
      correo: 'maria.lopez@example.com',
      password: 'Agro2026*',
    });
  });

  it('valida el formulario antes de llamar al servidor', async () => {
    const login = vi.fn();
    renderLogin(login);
    fill('correo-invalido', '');

    await submit();

    expect(
      await screen.findByText('El correo no tiene un formato válido')
    ).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError(401, 'INVALID_CREDENTIALS', 'x'), 'Correo o contraseña incorrectos'],
    [
      new ApiError(429, 'RATE_LIMITED', 'x'),
      'Demasiados intentos. Espera unos minutos e intenta de nuevo.',
    ],
    [new ApiError(500, 'INTERNAL_ERROR', 'Error del servidor'), 'Error del servidor'],
    [new Error('boom'), 'Ocurrió un error inesperado. Intenta de nuevo.'],
  ])('muestra el mensaje adecuado para %s', async (error, message) => {
    renderLogin(vi.fn().mockRejectedValue(error));
    fill('maria.lopez@example.com');

    await submit();

    expect(await screen.findByTestId('login-error')).toHaveTextContent(message);
    expect(screen.queryByRole('button', { name: RESEND_BUTTON })).toBeNull();
  });

  it('reparte los errores 422 por campo', async () => {
    renderLogin(
      vi
        .fn()
        .mockRejectedValue(
          new ApiError(422, 'VALIDATION_ERROR', 'x', [
            'correo: Correo inválido para el API',
          ])
        )
    );
    fill('maria.lopez@example.com');

    await submit();

    expect(await screen.findByText('Correo inválido para el API')).toBeInTheDocument();
  });

  describe('correo sin verificar (EMAIL_NOT_VERIFIED)', () => {
    async function renderUnverified(): Promise<void> {
      renderLogin(vi.fn().mockRejectedValue(unverified()));
      fill('Maria.Lopez@Example.com');
      await submit();
      await screen.findByRole('button', { name: RESEND_BUTTON });
    }

    it('explica el motivo y ofrece reenviar el enlace de verificación', async () => {
      await renderUnverified();

      expect(screen.getByTestId('login-error')).toHaveTextContent(
        'Aún no has verificado tu correo'
      );
      expect(screen.getByRole('button', { name: RESEND_BUTTON })).toBeEnabled();
    });

    it('reenvía el enlace al correo ya escrito y confirma sin revelar si la cuenta existe', async () => {
      mockedResend.mockResolvedValue(null);
      await renderUnverified();

      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      const confirmation = await screen.findByTestId('login-resent');
      expect(confirmation).toHaveAttribute('role', 'status');
      expect(confirmation).toHaveTextContent(
        'Si el correo está registrado y sin verificar, recibirás un nuevo enlace.'
      );
      // El API envía un correo por minuto y cuenta: se avisa de la espera.
      expect(confirmation).toHaveTextContent('espera un minuto');
      // El correo se normaliza igual que en el login.
      expect(mockedResend).toHaveBeenCalledExactlyOnceWith('maria.lopez@example.com');
      expect(screen.queryByRole('button', { name: RESEND_BUTTON })).toBeNull();
    });

    it('maneja RATE_LIMITED con un mensaje claro y deja volver a intentar', async () => {
      mockedResend.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'x'));
      await renderUnverified();

      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      expect(await screen.findByTestId('login-resend-error')).toHaveTextContent(
        'Demasiados intentos. Espera unos minutos e intenta de nuevo.'
      );
      expect(screen.getByRole('button', { name: RESEND_BUTTON })).toBeEnabled();
      expect(screen.queryByTestId('login-resent')).toBeNull();
    });

    it('muestra el mensaje de conexión si no hay red', async () => {
      mockedResend.mockRejectedValue(
        new ApiError(0, 'NETWORK_ERROR', 'No fue posible conectar con el servidor.')
      );
      await renderUnverified();

      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      expect(await screen.findByTestId('login-resend-error')).toHaveTextContent(
        'No fue posible conectar con el servidor.'
      );
    });

    it('usa el correo que hay en el campo en ese momento', async () => {
      mockedResend.mockResolvedValue(null);
      await renderUnverified();

      fireEvent.change(screen.getByTestId('login-correo'), {
        target: { value: 'otro.correo@example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      await screen.findByTestId('login-resent');
      expect(mockedResend).toHaveBeenCalledWith('otro.correo@example.com');
    });

    it('no llama al servidor si el correo del campo no es válido', async () => {
      await renderUnverified();

      fireEvent.change(screen.getByTestId('login-correo'), {
        target: { value: 'sin-arroba' },
      });
      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      expect(
        await screen.findByText('El correo no tiene un formato válido')
      ).toBeInTheDocument();
      expect(mockedResend).not.toHaveBeenCalled();
    });

    it('bloquea el botón mientras se envía', async () => {
      let finish: (value: null) => void = () => undefined;
      mockedResend.mockReturnValue(
        new Promise<null>((resolve) => {
          finish = resolve;
        })
      );
      await renderUnverified();

      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      const sending = await screen.findByRole('button', { name: 'Enviando…' });
      expect(sending).toBeDisabled();
      finish(null);
      await screen.findByTestId('login-resent');
    });

    it('un nuevo intento de inicio de sesión descarta la acción anterior', async () => {
      const login = vi
        .fn()
        .mockRejectedValueOnce(unverified())
        .mockRejectedValueOnce(new ApiError(401, 'INVALID_CREDENTIALS', 'x'));
      renderLogin(login);
      fill('maria.lopez@example.com');
      await submit();
      await screen.findByRole('button', { name: RESEND_BUTTON });

      await submit();

      expect(
        await screen.findByText('Correo o contraseña incorrectos')
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: RESEND_BUTTON })).toBeNull();
    });
  });
});
