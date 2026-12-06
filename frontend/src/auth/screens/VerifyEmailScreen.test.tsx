// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/apiClient';
import { authApi } from '../api/authClient';
import { VerifyEmailScreen } from './VerifyEmailScreen';

vi.mock('../api/authClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/authClient')>()),
  authApi: { verifyEmail: vi.fn(), resendVerification: vi.fn() },
}));

const mockedVerify = vi.mocked(authApi.verifyEmail);
const mockedResend = vi.mocked(authApi.resendVerification);

const onSuccess = vi.fn();
const onRequestNewLink = vi.fn();

function renderScreen(token: string | null): void {
  render(
    <VerifyEmailScreen
      token={token}
      onSuccess={onSuccess}
      onRequestNewLink={onRequestNewLink}
    />
  );
}

function typeEmail(value: string): void {
  fireEvent.change(screen.getByTestId('verify-correo'), { target: { value } });
}

const RESEND_BUTTON = 'Reenviar enlace de verificación';

describe('VerifyEmailScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  describe('con token', () => {
    it('ofrece confirmar la verificación y todavía no el reenvío', () => {
      renderScreen('token-del-correo');

      expect(
        screen.getByRole('button', { name: 'Confirmar verificación' })
      ).toBeInTheDocument();
      expect(screen.queryByTestId('verify-correo')).toBeNull();
    });

    it('confirma el correo con el token y lleva al inicio de sesión', async () => {
      mockedVerify.mockResolvedValue(null);
      renderScreen('token-del-correo');

      fireEvent.click(screen.getByRole('button', { name: 'Confirmar verificación' }));

      expect(await screen.findByTestId('verify-success')).toBeInTheDocument();
      expect(mockedVerify).toHaveBeenCalledExactlyOnceWith('token-del-correo');
      fireEvent.click(screen.getByRole('button', { name: 'Ir a iniciar sesión' }));
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    it('si el enlace es inválido o venció, explica y ofrece el reenvío', async () => {
      mockedVerify.mockRejectedValue(new ApiError(401, 'TOKEN_INVALID', 'x'));
      renderScreen('token-vencido');

      fireEvent.click(screen.getByRole('button', { name: 'Confirmar verificación' }));

      expect(await screen.findByTestId('verify-error')).toHaveTextContent(
        'El enlace de verificación es inválido o expiró'
      );
      expect(screen.getByTestId('verify-correo')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: RESEND_BUTTON })).toBeInTheDocument();
    });
  });

  describe('sin token (/verificar a secas)', () => {
    it('ofrece pedir un enlace nuevo de inmediato, sin mostrar un error ni la confirmación', () => {
      renderScreen(null);

      expect(
        screen.getByRole('heading', { name: 'Verifica tu correo' })
      ).toBeInTheDocument();
      expect(
        screen.getByText(/No encontramos un enlace de verificación/)
      ).toBeInTheDocument();
      expect(screen.getByTestId('verify-correo')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: RESEND_BUTTON })).toBeInTheDocument();
      expect(screen.queryByTestId('verify-error')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Confirmar verificación' })).toBeNull();
      expect(mockedVerify).not.toHaveBeenCalled();
    });

    it('reenvía el enlace y confirma sin revelar si la cuenta existe', async () => {
      mockedResend.mockResolvedValue(null);
      renderScreen(null);
      typeEmail(' Maria.Lopez@Example.com ');

      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      const confirmation = await screen.findByTestId('verify-resent');
      expect(confirmation).toHaveTextContent(
        'Si el correo está registrado y sin verificar, recibirás un nuevo enlace.'
      );
      expect(mockedResend).toHaveBeenCalledExactlyOnceWith('maria.lopez@example.com');
      expect(screen.queryByTestId('verify-correo')).toBeNull();
    });

    it('maneja RATE_LIMITED como error del campo y deja reintentar', async () => {
      mockedResend.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'x'));
      renderScreen(null);
      typeEmail('maria.lopez@example.com');

      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      expect(
        await screen.findByText(
          'Demasiados intentos. Espera unos minutos e intenta de nuevo.'
        )
      ).toBeInTheDocument();
      expect(screen.getByTestId('verify-correo')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('button', { name: RESEND_BUTTON })).toBeEnabled();
    });

    it('usa un mensaje genérico ante un error inesperado', async () => {
      mockedResend.mockRejectedValue(
        new ApiError(500, 'INTERNAL_ERROR', 'detalle interno')
      );
      renderScreen(null);
      typeEmail('maria.lopez@example.com');

      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      expect(
        await screen.findByText('Ocurrió un error inesperado. Intenta de nuevo.')
      ).toBeInTheDocument();
      expect(screen.queryByText('detalle interno')).toBeNull();
    });

    it('no llama al servidor con un correo inválido', async () => {
      renderScreen(null);
      typeEmail('sin-arroba');

      fireEvent.click(screen.getByRole('button', { name: RESEND_BUTTON }));

      expect(
        await screen.findByText('El correo no tiene un formato válido')
      ).toBeInTheDocument();
      expect(mockedResend).not.toHaveBeenCalled();
    });

    it('permite volver al inicio de sesión', () => {
      renderScreen(null);

      fireEvent.click(screen.getByRole('button', { name: 'Volver al inicio de sesión' }));

      expect(onRequestNewLink).toHaveBeenCalledTimes(1);
    });
  });
});
