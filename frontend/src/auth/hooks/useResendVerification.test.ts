// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/apiClient';
import { authApi } from '../api/authClient';
import {
  RESEND_RATE_LIMITED_MESSAGE,
  describeResendError,
  useResendVerification,
} from './useResendVerification';

vi.mock('../api/authClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/authClient')>()),
  authApi: { resendVerification: vi.fn() },
}));

const mockedResend = vi.mocked(authApi.resendVerification);

describe('describeResendError', () => {
  it('explica el límite de intentos', () => {
    expect(describeResendError(new ApiError(429, 'RATE_LIMITED', 'x'))).toBe(
      RESEND_RATE_LIMITED_MESSAGE
    );
  });

  it('conserva el mensaje del cliente cuando no hay conexión', () => {
    expect(
      describeResendError(new ApiError(0, 'NETWORK_ERROR', 'Verifica tu conexión.'))
    ).toBe('Verifica tu conexión.');
  });

  it.each([
    new ApiError(500, 'INTERNAL_ERROR', 'detalle interno del servidor'),
    new ApiError(422, 'VALIDATION_ERROR', 'x'),
    new Error('boom'),
    'texto',
  ])('usa un mensaje genérico, sin detalles internos, para %s', (error) => {
    expect(describeResendError(error)).toBe(
      'Ocurrió un error inesperado. Intenta de nuevo.'
    );
  });
});

describe('useResendVerification', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('empieza en reposo y sin error', () => {
    const { result } = renderHook(() => useResendVerification());

    expect(result.current.status).toBe('idle');
    expect(result.current.error).toBeNull();
  });

  it('envía el correo y confirma sin más datos', async () => {
    mockedResend.mockResolvedValue(null);
    const { result } = renderHook(() => useResendVerification());

    await act(async () => {
      await result.current.resend('maria.lopez@example.com');
    });

    expect(mockedResend).toHaveBeenCalledExactlyOnceWith('maria.lopez@example.com');
    expect(result.current.status).toBe('sent');
    expect(result.current.error).toBeNull();
  });

  it('informa «enviando» mientras espera al servidor', async () => {
    let finish: (value: null) => void = () => undefined;
    mockedResend.mockReturnValue(
      new Promise<null>((resolve) => {
        finish = resolve;
      })
    );
    const { result } = renderHook(() => useResendVerification());

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.resend('maria.lopez@example.com');
    });
    expect(result.current.status).toBe('sending');

    await act(async () => {
      finish(null);
      await pending;
    });
    expect(result.current.status).toBe('sent');
  });

  it('maneja RATE_LIMITED con un mensaje claro y permite reintentar', async () => {
    mockedResend
      .mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'Demasiados intentos.'))
      .mockResolvedValueOnce(null);
    const { result } = renderHook(() => useResendVerification());

    await act(async () => {
      await result.current.resend('maria.lopez@example.com');
    });
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe(RESEND_RATE_LIMITED_MESSAGE);

    await act(async () => {
      await result.current.resend('maria.lopez@example.com');
    });
    expect(result.current.status).toBe('sent');
    expect(result.current.error).toBeNull();
  });

  it('muestra el mensaje de conexión cuando falla la red', async () => {
    mockedResend.mockRejectedValue(
      new ApiError(0, 'NETWORK_ERROR', 'No fue posible conectar con el servidor.')
    );
    const { result } = renderHook(() => useResendVerification());

    await act(async () => {
      await result.current.resend('maria.lopez@example.com');
    });

    expect(result.current.error).toBe('No fue posible conectar con el servidor.');
  });

  it('ignora un segundo envío mientras el primero sigue en curso', async () => {
    let finish: (value: null) => void = () => undefined;
    mockedResend.mockReturnValue(
      new Promise<null>((resolve) => {
        finish = resolve;
      })
    );
    const { result } = renderHook(() => useResendVerification());

    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.resend('maria.lopez@example.com');
    });
    await act(async () => {
      await result.current.resend('maria.lopez@example.com');
    });
    await act(async () => {
      finish(null);
      await first;
    });

    expect(mockedResend).toHaveBeenCalledTimes(1);
  });

  it('reset vuelve al reposo', async () => {
    mockedResend.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'x'));
    const { result } = renderHook(() => useResendVerification());
    await act(async () => {
      await result.current.resend('maria.lopez@example.com');
    });

    act(() => result.current.reset());

    expect(result.current.status).toBe('idle');
    expect(result.current.error).toBeNull();
  });
});
