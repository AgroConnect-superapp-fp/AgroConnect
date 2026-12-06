// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { devLog } from '../utils/devLog';

const registerSW = vi.hoisted(() => vi.fn());

// El módulo virtual solo existe dentro del build de Vite.
vi.mock('virtual:pwa-register', () => ({ registerSW }));
vi.mock('../utils/devLog', () => ({ devLog: vi.fn() }));

import { registerServiceWorker } from './registerServiceWorker';

interface FakeRegistration {
  update: ReturnType<typeof vi.fn>;
}

beforeEach(() => {
  vi.useFakeTimers();
  registerSW.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('registerServiceWorker', () => {
  it('pasa el aviso de versión nueva a vite-plugin-pwa y devuelve su función de actualización', () => {
    const applyUpdate = vi.fn(async () => undefined);
    registerSW.mockReturnValue(applyUpdate);
    const onNeedRefresh = vi.fn();

    const result = registerServiceWorker(onNeedRefresh);

    expect(result).toBe(applyUpdate);
    expect(registerSW).toHaveBeenCalledWith(expect.objectContaining({ onNeedRefresh }));
  });

  it('busca una versión nueva cada hora mientras hay conexión', () => {
    registerServiceWorker(vi.fn());
    const options = registerSW.mock.calls[0]?.[0] as {
      onRegisteredSW: (url: string, registration: FakeRegistration) => void;
    };
    const registration: FakeRegistration = {
      update: vi.fn(async () => undefined),
    };

    options.onRegisteredSW('/sw.js', registration);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(registration.update).toHaveBeenCalledTimes(1);

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('no programa la búsqueda si el navegador no entrega el registro', () => {
    registerServiceWorker(vi.fn());
    const options = registerSW.mock.calls[0]?.[0] as {
      onRegisteredSW: (url: string, registration: FakeRegistration | undefined) => void;
    };
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    options.onRegisteredSW('/sw.js', undefined);

    expect(setIntervalSpy).not.toHaveBeenCalled();
  });

  it('registra los fallos del registro y de la búsqueda sin romper la app', async () => {
    registerServiceWorker(vi.fn());
    const options = registerSW.mock.calls[0]?.[0] as {
      onRegisteredSW: (url: string, registration: FakeRegistration) => void;
      onRegisterError: (error: unknown) => void;
    };
    const failure = new Error('sin red');
    const registration: FakeRegistration = {
      update: vi.fn(async () => {
        throw failure;
      }),
    };

    options.onRegisterError(new Error('registro rechazado'));
    expect(devLog).toHaveBeenCalledWith(
      expect.stringContaining('registrar el service worker'),
      expect.any(Error)
    );

    options.onRegisteredSW('/sw.js', registration);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(devLog).toHaveBeenCalledWith(
      expect.stringContaining('versión nueva'),
      failure
    );
  });
});
