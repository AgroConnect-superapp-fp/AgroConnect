import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { SessionNotice } from '../auth/components/SessionNotice';
import { SessionPendingScreen } from '../auth/components/SessionPendingScreen';
import { useAuth } from '../auth/context/useAuth';
import type { RoleName } from '../auth/types';
import { LoadingScreen } from './LoadingScreen';

/**
 * Tiempo que una ruta protegida espera la confirmación de la sesión antes de
 * explicar la demora en lugar de seguir mostrando solo una rueda (hallazgo C3).
 */
const SESSION_WAIT_LIMIT_MS = 8_000;

/** `true` cuando se lleva más de `limitMs` esperando; vuelve a `false` al dejar de esperar. */
function useWaitLimit(waiting: boolean, limitMs: number): boolean {
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (!waiting) {
      return;
    }

    const timer = setTimeout(() => setExpired(true), limitMs);

    return () => clearTimeout(timer);
  }, [waiting, limitMs]);

  return waiting && expired;
}

/**
 * Marco de todas las rutas. NO espera la restauración de la sesión: las
 * pantallas públicas (portada, login, registro, marketplace) se muestran de
 * inmediato y solo las rutas que dependen de la sesión esperan (`RequireAuth`).
 *
 * Si la sesión está incierta (el servidor no respondió), muestra un aviso de
 * conexión con la opción de reintentar.
 */
export function SessionGate(): React.ReactElement {
  const { status, retrySession } = useAuth();

  return (
    <>
      <Outlet />
      {status === 'uncertain' && <SessionNotice onRetry={retrySession} />}
    </>
  );
}

/**
 * Exige sesión activa. Conserva la ruta original en `returnTo` para volver
 * tras autenticarse (deep links del panel, la moderación o la publicación).
 *
 * Mientras se confirma la sesión muestra la pantalla de carga; pasados 8 s, o si
 * la confirmación falló por la conexión, explica la situación sin cerrar la sesión.
 */
export function RequireAuth(): React.ReactElement {
  const { status } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const waitedTooLong = useWaitLimit(status === 'loading', SESSION_WAIT_LIMIT_MS);

  if (status === 'loading' && !waitedTooLong) {
    return <LoadingScreen />;
  }

  const returnTo = encodeURIComponent(
    `${location.pathname}${location.search}${location.hash}`
  );

  if (status === 'loading' || status === 'uncertain') {
    return (
      <SessionPendingScreen
        slow={status === 'loading'}
        onLogin={() => navigate(`/login?returnTo=${returnTo}`)}
        onHome={() => navigate('/')}
      />
    );
  }

  if (status === 'anonymous') {
    return <Navigate to={`/login?returnTo=${returnTo}`} replace />;
  }

  return <Outlet />;
}

/**
 * Restringe una ruta a los roles indicados. Se usa dentro de `RequireAuth`,
 * por lo que el único caso posible es un usuario autenticado con otro rol.
 */
export function RequireRole({
  roles,
  children,
}: {
  roles: readonly RoleName[];
  children: React.ReactNode;
}): React.ReactElement {
  const { usuario } = useAuth();

  if (!usuario || !roles.includes(usuario.rol)) {
    return <Navigate to="/panel" replace />;
  }

  return <>{children}</>;
}

/**
 * Evita que un usuario autenticado vuelva al formulario de login. El resto de
 * pantallas públicas (registro, recuperación, verificación) siguen accesibles
 * porque sus enlaces llegan por correo y deben funcionar con sesión activa.
 *
 * No espera la confirmación de la sesión: el formulario se muestra de inmediato
 * y, si la sesión se confirma, la persona pasa al panel.
 */
export function PublicOnly(): React.ReactElement {
  const { status } = useAuth();

  if (status === 'authenticated') {
    return <Navigate to="/panel" replace />;
  }

  return <Outlet />;
}
