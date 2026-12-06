import { Button } from './Button';

interface SessionNoticeProps {
  onRetry: () => void;
}

/**
 * Aviso de conexión mientras la sesión está «incierta» (hallazgo C4).
 *
 * El servidor no respondió al confirmar la sesión guardada. No se cierra la
 * sesión: se reintenta sola con retroceso exponencial y aquí se ofrece forzar el
 * reintento. Es un `status` cortés (no interrumpe a quien lee) y queda fijo abajo
 * para no tapar la cabecera ni el botón de volver del marketplace.
 */
export function SessionNotice({ onRetry }: SessionNoticeProps): React.ReactElement {
  return (
    <div
      role="status"
      data-testid="session-notice"
      className="fixed inset-x-0 bottom-0 z-[1300] border-t border-amber-300 bg-amber-50 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-amber-950">
          <strong className="font-semibold">Sin conexión con el servidor.</strong> No
          pudimos confirmar tu sesión, pero sigue guardada. Reintentamos automáticamente.
        </p>
        <Button type="button" variant="ghost" className="shrink-0" onClick={onRetry}>
          Reintentar ahora
        </Button>
      </div>
    </div>
  );
}
