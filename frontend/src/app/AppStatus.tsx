import { PwaUpdatePrompt } from '../pwa/PwaUpdatePrompt';
import { ConnectionNotice } from './ConnectionNotice';

/**
 * Avisos globales de la aplicación (PWA y conexión), fijos al pie de la ventana.
 *
 * El contenedor no captura clics: solo los avisos que contiene son interactivos.
 * Va por encima del modal de detalle (`z-[9999]`) para que un aviso nunca quede oculto.
 */
export function AppStatus(): React.ReactElement {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[10000] flex flex-col items-center gap-2 p-3">
      <PwaUpdatePrompt />
      <ConnectionNotice />
    </div>
  );
}
