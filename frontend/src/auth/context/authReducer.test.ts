import { describe, expect, it } from 'vitest';
import type { AuthSession } from '../types';
import {
  DEMO_USER_ID,
  authReducer,
  createInitialAuthState,
  type AuthState,
} from './authReducer';

function sessionOf(id: string): AuthSession {
  return {
    usuario: {
      id,
      nombre: `Usuario ${id}`,
      correo: `${id}@example.com`,
      rol: 'productor',
      estado: 'ACTIVO',
      verificado: true,
      fechaRegistro: '2026-01-01T00:00:00.000Z',
    },
  };
}

const real = sessionOf('u-1');
const demo = sessionOf(DEMO_USER_ID);

const loading = createInitialAuthState(true);
const anonymous = createInitialAuthState(false);
const uncertain = authReducer(loading, { type: 'restore-uncertain' });
const authenticated = authReducer(anonymous, { type: 'session-started', session: real });
const demoState = authReducer(anonymous, { type: 'session-started', session: demo });

describe('createInitialAuthState', () => {
  it('sin pista de sesión arranca anónimo, sin esperar al servidor', () => {
    expect(anonymous).toEqual({ status: 'anonymous', usuario: null, restored: false });
  });

  it('con pista de sesión arranca cargando', () => {
    expect(loading).toEqual({ status: 'loading', usuario: null, restored: false });
  });
});

describe('authReducer', () => {
  it('un inicio de sesión autentica sin marcar la sesión como restaurada', () => {
    expect(authenticated).toEqual({
      status: 'authenticated',
      usuario: real.usuario,
      restored: false,
    });
  });

  it('un inicio de sesión sustituye una sesión incierta', () => {
    expect(authReducer(uncertain, { type: 'session-started', session: real })).toEqual(
      authenticated
    );
  });

  it('una restauración exitosa autentica y marca la sesión como restaurada', () => {
    for (const from of [loading, uncertain]) {
      expect(authReducer(from, { type: 'session-restored', session: real })).toEqual({
        status: 'authenticated',
        usuario: real.usuario,
        restored: true,
      });
    }
  });

  it('una restauración tardía reemplaza la demo pero no pisa una sesión real', () => {
    const restored = authReducer(demoState, { type: 'session-restored', session: real });
    expect(restored.usuario).toBe(real.usuario);
    expect(restored.restored).toBe(true);

    const other = sessionOf('u-2');
    expect(authReducer(authenticated, { type: 'session-restored', session: other })).toBe(
      authenticated
    );
  });

  it('un rechazo del servidor deja anónimo a quien esperaba la confirmación', () => {
    for (const from of [loading, uncertain]) {
      expect(authReducer(from, { type: 'restore-rejected' })).toEqual(anonymous);
    }
  });

  it('un rechazo tardío no cierra una sesión real ni la demo', () => {
    expect(authReducer(authenticated, { type: 'restore-rejected' })).toBe(authenticated);
    expect(authReducer(demoState, { type: 'restore-rejected' })).toBe(demoState);
    expect(authReducer(anonymous, { type: 'restore-rejected' })).toBe(anonymous);
  });

  it('un fallo transitorio pasa de «cargando» a «incierta» sin perder el contexto', () => {
    expect(authReducer(loading, { type: 'restore-uncertain' })).toEqual({
      status: 'uncertain',
      usuario: null,
      restored: false,
    });
  });

  it('un fallo transitorio repetido conserva el mismo estado (sin renders de más)', () => {
    expect(authReducer(uncertain, { type: 'restore-uncertain' })).toBe(uncertain);
  });

  it('un fallo transitorio tardío no toca una sesión activa ni a un anónimo', () => {
    expect(authReducer(authenticated, { type: 'restore-uncertain' })).toBe(authenticated);
    expect(authReducer(demoState, { type: 'restore-uncertain' })).toBe(demoState);
    expect(authReducer(anonymous, { type: 'restore-uncertain' })).toBe(anonymous);
  });

  it('cerrar sesión o expirar deja anónimo desde cualquier estado', () => {
    for (const from of [loading, uncertain, authenticated, demoState, anonymous]) {
      const next: AuthState = authReducer(from, { type: 'signed-out' });

      expect(next).toEqual({ status: 'anonymous', usuario: null, restored: false });
    }
  });
});
