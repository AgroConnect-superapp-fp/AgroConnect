import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from 'react';
import { queryClient } from '../../shared/api/queryClient';
import { authApi } from '../api/authClient';
import {
  clearSessionHint,
  hasSessionHint,
  markSessionHint,
} from '../session/sessionHint';
import { createSessionRestorer } from '../session/sessionRestorer';
import type { LoginPayload, RegisterPayload } from '../types';
import { AuthContext } from './authContext';
import { DEMO_USER_ID, authReducer, createInitialAuthState } from './authReducer';

/**
 * Tiempo máximo de cada intento de confirmar la sesión. Un arranque en frío de
 * Render puede tardar casi un minuto: los reintentos con retroceso cubren ese
 * margen sin dejar una petición colgada para siempre.
 */
const RESTORE_ATTEMPT_TIMEOUT_MS = 20_000;

export function AuthProvider({ children }: { children: ReactNode }): React.ReactElement {
  // Cookie-only puro: NINGÚN token vive en JavaScript. apps/api emite las
  // cookies httpOnly `access_token` (corta vida) y `refresh_token` (7 días),
  // y el navegador las adjunta a cada request vía `credentials: 'include'`.
  // Guardar el access token en memoria duplicaría la cookie y reabriría la
  // vía de lectura por XSS que esta migración cierra.
  //
  // La cookie no se puede leer desde JavaScript, así que el cliente se apoya en
  // una «pista de sesión» no sensible (ver `sessionHint`): sin pista el
  // visitante es anónimo desde el primer render y NO se llama a refresh (C3).
  // Con pista, el estado es `loading` hasta confirmar la sesión con el servidor.
  const [restoring] = useState(hasSessionHint);
  const [state, dispatch] = useReducer(authReducer, restoring, createInitialAuthState);

  // Un fallo de red o un 5xx NO degrada a anónimo (C4): el restaurador deja la
  // sesión `uncertain` y reintenta con retroceso exponencial. Solo un rechazo
  // del servidor (401/403/sin cookie) la cierra y borra la pista.
  const [restorer] = useState(() =>
    createSessionRestorer({
      refresh: () => authApi.refresh(RESTORE_ATTEMPT_TIMEOUT_MS),
      onRestored: (session) => {
        markSessionHint();
        dispatch({ type: 'session-restored', session });
      },
      onRejected: () => {
        clearSessionHint();
        dispatch({ type: 'restore-rejected' });
      },
      onUncertain: () => dispatch({ type: 'restore-uncertain' }),
    })
  );

  // StrictMode monta dos veces (start, stop, start): el restaurador garantiza
  // UNA sola petición de refresh. Dos renovaciones concurrentes con la misma
  // cookie rotarían el token dos veces y la segunda fallaría.
  useEffect(() => {
    if (restoring) {
      restorer.start();
    }

    return () => restorer.stop();
  }, [restoring, restorer]);

  // Al volver la conexión no tiene sentido esperar el resto del retroceso.
  const uncertain = state.status === 'uncertain';
  useEffect(() => {
    if (!uncertain) {
      return;
    }

    const retry = (): void => restorer.retryNow();
    window.addEventListener('online', retry);

    return () => window.removeEventListener('online', retry);
  }, [uncertain, restorer]);

  const isDemo = state.usuario?.id === DEMO_USER_ID;

  const login = useCallback(
    async (payload: LoginPayload) => {
      const session = await authApi.login(payload);
      // La sesión nueva manda: un resultado tardío de la restauración no debe
      // pisarla ni borrar la pista recién escrita.
      restorer.stop();
      markSessionHint();
      dispatch({ type: 'session-started', session });
    },
    [restorer]
  );

  const register = useCallback(async (payload: RegisterPayload) => {
    // D5: el registro no emite sesión. La cuenta debe verificar el correo
    // antes de poder iniciar sesión.
    await authApi.register(payload);
  }, []);

  const loginDemo = useCallback(() => {
    // Nunca se reemplaza una sesión real por la demo: la cookie httpOnly
    // seguiría viva y el logout posterior podría no revocarla.
    if (state.status === 'authenticated' && !isDemo) {
      return;
    }

    // Sesión demo SOLO en memoria: no toca la API, no escribe la pista y no
    // persiste nada.
    restorer.stop();
    dispatch({
      type: 'session-started',
      session: {
        usuario: {
          id: DEMO_USER_ID,
          nombre: 'Visitante Demo',
          correo: 'demo@agroconnect.local',
          rol: 'comprador_b2c',
          estado: 'ACTIVO',
          verificado: true,
          fechaRegistro: new Date().toISOString(),
        },
      },
    });
  }, [restorer, state.status, isDemo]);

  const endSession = useCallback(() => {
    restorer.stop();
    clearSessionHint();
    // Sin esto, el perfil o las parcelas del usuario anterior quedarían en
    // caché y podrían mostrarse a la siguiente sesión en la misma pestaña.
    queryClient.clear();
    dispatch({ type: 'signed-out' });
  }, [restorer]);

  useEffect(() => {
    window.addEventListener('agroconnect:session-expired', endSession);

    return () => window.removeEventListener('agroconnect:session-expired', endSession);
  }, [endSession]);

  const logout = useCallback(async () => {
    if (isDemo) {
      // Puede existir una cookie real si el usuario entró a la demo antes de
      // esta sesión: se intenta revocar en el servidor y, pase lo que pase, se
      // limpia el estado local (la demo no tiene sesión que conservar).
      await authApi.logout().catch(() => undefined);
      endSession();
      return;
    }

    // Sesión real: si el servidor falla, NO limpiamos el estado local ni la
    // pista porque la cookie httpOnly seguiría viva y un reload volvería a
    // autenticar.
    await authApi.logout();
    endSession();
  }, [isDemo, endSession]);

  const retrySession = useCallback(() => restorer.retryNow(), [restorer]);

  const value = useMemo(
    () => ({
      status: state.status,
      restored: state.restored,
      isDemo,
      usuario: state.usuario,
      login,
      register,
      loginDemo,
      logout,
      retrySession,
    }),
    [
      state.status,
      state.restored,
      state.usuario,
      isDemo,
      login,
      register,
      loginDemo,
      logout,
      retrySession,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
