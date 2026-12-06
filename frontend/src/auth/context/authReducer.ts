import type { AuthSession, PublicUser } from '../types';

/** Identificador de la sesión demo: vive solo en memoria y no tiene cookie. */
export const DEMO_USER_ID = 'demo-visitante';

/**
 * Estados de la sesión:
 * - `loading`: el navegador tiene pista de sesión y se está confirmando con el
 *   servidor (primer intento en vuelo).
 * - `uncertain`: la confirmación falló por red, tiempo agotado, 429 o 5xx. La
 *   sesión NO se da por perdida: se reintenta sola con retroceso exponencial.
 * - `anonymous`: no hay sesión (sin pista, rechazada por el servidor o cerrada).
 * - `authenticated`: sesión real o demo activa.
 */
export type AuthStatus = 'loading' | 'anonymous' | 'authenticated' | 'uncertain';

export interface AuthState {
  status: AuthStatus;
  usuario: PublicUser | null;
  /** La sesión vino de una cookie restaurada al arrancar (no de login/demo). */
  restored: boolean;
}

export type AuthAction =
  /** Inicio de sesión (credenciales o demo). */
  | { type: 'session-started'; session: AuthSession }
  /** La confirmación con el servidor encontró una sesión válida. */
  | { type: 'session-restored'; session: AuthSession }
  /** El servidor confirmó que no hay sesión. */
  | { type: 'restore-rejected' }
  /** No se pudo consultar al servidor; la sesión queda por confirmar. */
  | { type: 'restore-uncertain' }
  /** Cierre de sesión o sesión expirada. */
  | { type: 'signed-out' };

const SIGNED_OUT: AuthState = { status: 'anonymous', usuario: null, restored: false };

export function createInitialAuthState(hasSessionHint: boolean): AuthState {
  return hasSessionHint
    ? { status: 'loading', usuario: null, restored: false }
    : SIGNED_OUT;
}

/** Aún no se sabe si hay sesión: la confirmación está pendiente. */
function isUnresolved(status: AuthStatus): boolean {
  return status === 'loading' || status === 'uncertain';
}

function hasRealSession(state: AuthState): boolean {
  return state.status === 'authenticated' && state.usuario?.id !== DEMO_USER_ID;
}

/**
 * Las acciones de la restauración (`session-restored`, `restore-rejected`,
 * `restore-uncertain`) llegan de forma asíncrona. Si mientras tanto la persona
 * inició sesión o abrió la demo, no deben pisar esa decisión.
 */
export function authReducer(state: AuthState, action: AuthAction): AuthState {
  switch (action.type) {
    case 'session-started':
      return {
        status: 'authenticated',
        usuario: action.session.usuario,
        restored: false,
      };

    case 'session-restored':
      return hasRealSession(state)
        ? state
        : { status: 'authenticated', usuario: action.session.usuario, restored: true };

    case 'restore-rejected':
      return isUnresolved(state.status) ? SIGNED_OUT : state;

    case 'restore-uncertain':
      return isUnresolved(state.status) && state.status !== 'uncertain'
        ? { ...state, status: 'uncertain' }
        : state;

    case 'signed-out':
      return SIGNED_OUT;
  }
}
