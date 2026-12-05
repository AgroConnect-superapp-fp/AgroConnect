import { AuthShell } from './AuthShell';
import { Button } from './Button';

interface SessionPendingScreenProps {
  /**
   * `true`: la confirmación sigue en curso y el servidor tarda en responder.
   * `false`: la confirmación falló y se reintenta en segundo plano.
   */
  slow: boolean;
  onLogin: () => void;
  onHome: () => void;
}

/**
 * Pantalla de una ruta protegida cuya sesión aún no se puede confirmar.
 *
 * Una ruta que depende de la sesión no puede mostrarse sin saber quién es la
 * persona, pero tampoco debe dejar una rueda girando sin explicación ni mandarla
 * al login cuando la sesión puede seguir siendo válida (hallazgos C3 y C4).
 */
export function SessionPendingScreen({
  slow,
  onLogin,
  onHome,
}: SessionPendingScreenProps): React.ReactElement {
  return (
    <AuthShell
      title={slow ? 'Confirmando tu sesión…' : 'No pudimos confirmar tu sesión'}
      subtitle={
        slow
          ? 'El servidor está tardando en responder. Seguimos intentándolo.'
          : 'Parece que no hay conexión con el servidor.'
      }
    >
      <div data-testid="session-pending" className="flex flex-col gap-4">
        <p className="text-sm leading-relaxed text-gray-700">
          {slow
            ? 'Si tu conexión es lenta, espera unos segundos: tu sesión no se ha cerrado y esta página se abrirá sola cuando el servidor responda.'
            : 'Tu sesión sigue guardada. Volveremos a intentarlo solos, o puedes tocar «Reintentar ahora» en el aviso de abajo.'}
        </p>
        <Button type="button" fullWidth onClick={onLogin}>
          Iniciar sesión de nuevo
        </Button>
        <Button type="button" variant="ghost" fullWidth onClick={onHome}>
          Ir al inicio
        </Button>
      </div>
    </AuthShell>
  );
}
