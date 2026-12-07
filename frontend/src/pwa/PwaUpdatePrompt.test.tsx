// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PwaUpdatePrompt } from './PwaUpdatePrompt';
import type { RegisterServiceWorker } from './usePwaUpdate';

const registerSW = vi.hoisted(() => vi.fn());

// Módulo virtual de vite-plugin-pwa: solo el registro por defecto lo usa.
vi.mock('virtual:pwa-register', () => ({ registerSW }));

function simulateServiceWorkerSupport(supported: boolean): void {
  if (supported) {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
  } else {
    Reflect.deleteProperty(navigator, 'serviceWorker');
  }
}

/** Doble del registro: el service worker «avisa» cuando la prueba llama a `announceUpdate`. */
function createRegistration() {
  let announce: (() => void) | null = null;
  const applyUpdate = vi.fn(async () => undefined);
  const register: RegisterServiceWorker = vi.fn(async (onNeedRefresh) => {
    announce = onNeedRefresh;
    return applyUpdate;
  });

  return {
    register,
    applyUpdate,
    announceUpdate: () => act(() => announce?.()),
  };
}

beforeEach(() => {
  simulateServiceWorkerSupport(true);
});

afterEach(() => {
  cleanup();
  simulateServiceWorkerSupport(false);
});

describe('PwaUpdatePrompt', () => {
  it('no muestra nada mientras no hay una versión nueva', async () => {
    const { register } = createRegistration();

    render(<PwaUpdatePrompt register={register} />);

    await act(async () => undefined);
    expect(register).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument();
  });

  it('avisa de la versión nueva y «Recargar» la activa', async () => {
    const { register, applyUpdate, announceUpdate } = createRegistration();
    render(<PwaUpdatePrompt register={register} />);
    await act(async () => undefined);

    announceUpdate();

    expect(screen.getByRole('status')).toHaveTextContent(
      'Hay una nueva versión, recarga para actualizar.'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Recargar' }));
    expect(applyUpdate).toHaveBeenCalledWith(true);
  });

  it('«Más tarde» oculta el aviso sin activar la versión', async () => {
    const { register, applyUpdate, announceUpdate } = createRegistration();
    render(<PwaUpdatePrompt register={register} />);
    await act(async () => undefined);
    announceUpdate();

    fireEvent.click(screen.getByRole('button', { name: 'Más tarde' }));

    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument();
    expect(applyUpdate).not.toHaveBeenCalled();
  });

  it('en un navegador sin service workers no intenta registrarse', () => {
    simulateServiceWorkerSupport(false);
    const { register } = createRegistration();

    render(<PwaUpdatePrompt register={register} />);

    expect(register).not.toHaveBeenCalled();
    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument();
  });

  it('si el registro falla no rompe la pantalla ni muestra el aviso', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const register: RegisterServiceWorker = vi.fn(async () => {
      throw new Error('registro rechazado');
    });

    render(<PwaUpdatePrompt register={register} />);
    await act(async () => undefined);

    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument();
    expect(logSpy).toHaveBeenCalled();
    logSpy.mockRestore();
  });
});

describe('PwaUpdatePrompt con el registro por defecto (vite-plugin-pwa)', () => {
  it('registra el service worker y muestra el aviso cuando la versión nueva espera', async () => {
    const applyUpdate = vi.fn(async () => undefined);
    registerSW.mockImplementation((options: { onNeedRefresh: () => void }) => {
      queueMicrotask(options.onNeedRefresh);
      return applyUpdate;
    });

    render(<PwaUpdatePrompt />);

    expect(await screen.findByTestId('pwa-update-prompt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Recargar' }));
    expect(applyUpdate).toHaveBeenCalledWith(true);
  });
});
