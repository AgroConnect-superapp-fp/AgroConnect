import { vi } from 'vitest';
import type { AuthContextValue } from '../auth/context/authContext';

/**
 * Valor de `AuthContext` para las pruebas: sesión anónima y un `vi.fn()` en cada
 * acción. Es el ÚNICO sitio donde se arma un `AuthContextValue` completo a mano;
 * cada prueba sobrescribe solo lo que necesita.
 *
 * Al fusionar #144 (`fix/frontend-sesion-y-verificacion`) el tipo gana el miembro
 * obligatorio `retrySession`: hay que añadir `retrySession: vi.fn(),` AQUÍ (y
 * cualquier otro campo obligatorio que llegue después), en ningún otro archivo.
 */
export function buildAuthValue(
  overrides: Partial<AuthContextValue> = {}
): AuthContextValue {
  return {
    status: 'anonymous',
    restored: false,
    isDemo: false,
    usuario: null,
    login: vi.fn(async () => undefined),
    register: vi.fn(async () => undefined),
    loginDemo: vi.fn(),
    logout: vi.fn(async () => undefined),
    ...overrides,
  };
}
