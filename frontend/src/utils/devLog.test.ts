import { afterEach, describe, expect, it, vi } from 'vitest';
import { devLog } from './devLog';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('devLog', () => {
  it('en desarrollo escribe en la consola', () => {
    vi.stubEnv('DEV', true);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    devLog('[AgroConnect] mensaje', { id: 1 });

    expect(log).toHaveBeenCalledWith('[AgroConnect] mensaje', { id: 1 });
  });

  it('en producción no escribe nada: ni nombres de fincas ni coordenadas llegan a la consola', () => {
    vi.stubEnv('DEV', false);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    devLog('[Products API] Error:', new Error('Finca La Esperanza 4.62,-74.06'));

    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});
