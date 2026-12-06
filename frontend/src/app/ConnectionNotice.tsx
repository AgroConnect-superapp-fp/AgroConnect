import { useOnlineStatus } from '../hooks/useOnlineStatus';

/**
 * Aviso discreto de pérdida de conexión.
 *
 * La región `status` existe siempre y solo cambia su contenido: así los lectores
 * de pantalla anuncian el aviso cuando aparece.
 */
export function ConnectionNotice(): React.ReactElement {
  const online = useOnlineStatus();

  return (
    <div role="status" aria-live="polite">
      {!online && (
        <p
          data-testid="connection-notice"
          className="pointer-events-auto rounded-full bg-gray-900 px-4 py-2 text-xs font-semibold text-white shadow-lg"
        >
          Sin conexión
        </p>
      )}
    </div>
  );
}
