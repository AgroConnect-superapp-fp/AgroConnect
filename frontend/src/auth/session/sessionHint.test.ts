// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SESSION_HINT_KEY,
  clearSessionHint,
  hasSessionHint,
  markSessionHint,
} from './sessionHint';

function blockedStorage(): Storage {
  const fail = (): never => {
    throw new DOMException('bloqueado', 'SecurityError');
  };

  return { getItem: fail, setItem: fail, removeItem: fail } as unknown as Storage;
}

describe('pista de sesión', () => {
  beforeEach(() => {
    clearSessionHint();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearSessionHint();
  });

  it('empieza sin pista', () => {
    expect(hasSessionHint()).toBe(false);
  });

  it('se marca con una bandera sin datos del usuario', () => {
    markSessionHint();

    expect(hasSessionHint()).toBe(true);
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('1');
    expect(localStorage).toHaveLength(1);
  });

  it('sobrevive a una recarga porque vive en localStorage', () => {
    localStorage.setItem(SESSION_HINT_KEY, '1');

    expect(hasSessionHint()).toBe(true);
  });

  it('solo reconoce el valor exacto', () => {
    localStorage.setItem(SESSION_HINT_KEY, 'true');

    expect(hasSessionHint()).toBe(false);
  });

  it('se borra al limpiarla', () => {
    markSessionHint();

    clearSessionHint();

    expect(hasSessionHint()).toBe(false);
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBeNull();
  });

  it('el almacenamiento es la fuente de verdad: otra pestaña que la borra se nota', () => {
    markSessionHint();
    localStorage.removeItem(SESSION_HINT_KEY);

    expect(hasSessionHint()).toBe(false);
  });

  describe('sin almacenamiento utilizable', () => {
    it('guarda la pista solo en memoria si localStorage no existe', () => {
      vi.stubGlobal('localStorage', undefined);

      expect(hasSessionHint()).toBe(false);
      markSessionHint();
      expect(hasSessionHint()).toBe(true);
      clearSessionHint();
      expect(hasSessionHint()).toBe(false);
    });

    it('guarda la pista en memoria si escribir en localStorage falla', () => {
      vi.stubGlobal('localStorage', blockedStorage());

      markSessionHint();

      expect(hasSessionHint()).toBe(true);
    });

    it('no lanza al borrar si el almacenamiento está bloqueado y deja sin pista', () => {
      vi.stubGlobal('localStorage', blockedStorage());
      markSessionHint();

      expect(() => clearSessionHint()).not.toThrow();
      expect(hasSessionHint()).toBe(false);
    });

    it('trata como ausente el acceso que lanza SecurityError', () => {
      vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new DOMException('bloqueado', 'SecurityError');
      });

      expect(hasSessionHint()).toBe(false);
      expect(() => markSessionHint()).not.toThrow();
      expect(hasSessionHint()).toBe(true);
      expect(() => clearSessionHint()).not.toThrow();
    });
  });
});
