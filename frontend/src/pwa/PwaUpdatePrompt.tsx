import { Button } from '../shared/ui/Button';
import { usePwaUpdate, type RegisterServiceWorker } from './usePwaUpdate';

interface PwaUpdatePromptProps {
  /** Solo para pruebas: sustituye el registro real del service worker. */
  register?: RegisterServiceWorker;
}

/**
 * Aviso de versión nueva de la PWA.
 *
 * La versión nueva espera hasta que la persona pulsa «Recargar»: así no se
 * cambia el código a mitad de una pantalla (por ejemplo, un formulario a medias).
 */
export function PwaUpdatePrompt({
  register,
}: PwaUpdatePromptProps): React.ReactElement | null {
  const { needRefresh, applyUpdate, dismiss } = usePwaUpdate(register);

  if (!needRefresh) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="pwa-update-prompt"
      className="pointer-events-auto flex w-full max-w-md flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-white px-4 py-3 text-sm text-gray-900 shadow-lg"
    >
      <p className="font-medium">Hay una nueva versión, recarga para actualizar.</p>
      <div className="flex gap-2">
        <Button onClick={applyUpdate} className="px-4 py-2 text-sm">
          Recargar
        </Button>
        <Button variant="ghost" onClick={dismiss} className="px-4 py-2 text-sm">
          Más tarde
        </Button>
      </div>
    </div>
  );
}
