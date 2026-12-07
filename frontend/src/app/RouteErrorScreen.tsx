import { useEffect } from 'react';
import { useRouteError } from 'react-router';
import { reportClientError } from '../shared/observability/reportClientError';
import { Button } from '../shared/ui/Button';

interface RouteErrorScreenProps {
  /** Recarga la página. Se inyecta en las pruebas; por defecto recarga la ventana. */
  onReload?: () => void;
}

function reloadWindow(): void {
  window.location.reload();
}

/**
 * Pantalla de error de rutas (`errorElement`).
 *
 * Sustituye al «Unexpected Application Error!» de React Router, que muestra el
 * stack. Un `import()` de pantalla que falla (conexión inestable o una versión
 * nueva desplegada mientras la pestaña seguía abierta) se resuelve recargando.
 * Nunca se muestra el mensaje ni el stack del error; solo se reporta, si hay un
 * endpoint de reporte configurado.
 */
export function RouteErrorScreen({
  onReload = reloadWindow,
}: RouteErrorScreenProps): React.ReactElement {
  const error = useRouteError();

  useEffect(() => {
    if (error instanceof Error) {
      reportClientError(error);
    }
  }, [error]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-emerald-50 px-6 text-center">
      <div
        role="alert"
        className="flex max-w-md flex-col items-center gap-4 rounded-2xl border border-emerald-100 bg-white p-8 shadow-sm"
      >
        <span aria-hidden="true" className="text-5xl">
          🌱
        </span>
        <h1 className="text-2xl font-bold text-gray-900">
          No pudimos cargar esta pantalla
        </h1>
        <p className="text-sm leading-relaxed text-gray-600">
          Puede deberse a una conexión inestable o a que hay una versión nueva de
          AgroConnect. Recarga la página para continuar.
        </p>
        <Button onClick={onReload}>Recargar</Button>
      </div>
    </main>
  );
}
