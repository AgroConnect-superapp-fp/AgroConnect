import { vi } from 'vitest';
import type { AuthContextValue } from '../auth/context/authContext';
import type { PublicUser, RoleName } from '../auth/types';

/** Usuario público de prueba con el rol indicado. */
export function createUser(
  rol: RoleName = 'productor',
  overrides: Partial<PublicUser> = {}
): PublicUser {
  return {
    id: 'usuario-1',
    nombre: 'Usuario de prueba',
    correo: 'prueba@example.com',
    rol,
    estado: 'ACTIVO',
    verificado: true,
    fechaRegistro: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

/** Valor de `AuthContext` anónimo, con espías en todas las acciones. */
export function createAuthValue(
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
    retrySession: vi.fn(),
    ...overrides,
  };
}

/** Valor de `AuthContext` con una sesión autenticada del rol indicado. */
export function createAuthenticatedValue(
  rol: RoleName = 'productor',
  overrides: Partial<AuthContextValue> = {}
): AuthContextValue {
  return createAuthValue({
    status: 'authenticated',
    usuario: createUser(rol),
    ...overrides,
  });
}
