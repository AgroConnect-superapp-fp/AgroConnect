// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const registerSW = vi.hoisted(() => vi.fn());

// El módulo virtual solo existe dentro del build de Vite.
vi.mock('virtual:pwa-register', () => ({ registerSW }));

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
});
