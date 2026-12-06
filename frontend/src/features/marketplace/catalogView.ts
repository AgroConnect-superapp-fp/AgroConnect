import type { Property } from '../../types/property';

/**
 * Qué muestra el marketplace según el origen de los datos.
 *
 * - `live`: respuesta actual de `GET /api/v1/products`.
 * - `saved`: datos reales que ya estaban en la caché del navegador y no se
 *   pudieron actualizar (la API falló o no hay conexión).
 * - `demo`: catálogo ficticio. Solo con la sesión de demostración explícita.
 */
export type CatalogSource = 'live' | 'saved' | 'demo';

export type CatalogView =
  | { kind: 'demo' }
  | { kind: 'loading' }
  /** Sin datos que mostrar. `offline` indica que la consulta quedó en pausa por falta de red. */
  | { kind: 'error'; offline: boolean }
  | { kind: 'empty' }
  | { kind: 'catalog'; source: 'live' | 'saved' };

interface CatalogViewInput {
  /** Sesión de demostración o indicador de desarrollo. */
  demo: boolean;
  data: Property[] | undefined;
  isError: boolean;
  /** `fetchStatus === 'paused'`: TanStack Query quiso consultar pero no hay red. */
  isPaused: boolean;
  /** El navegador reporta que no hay conexión (`navigator.onLine`). */
  offline: boolean;
}

/**
 * Decide la vista del marketplace. Es una función pura: el catálogo ficticio
 * solo sale de aquí con `demo` activo y un error de la API NUNCA lo activa.
 */
export function resolveCatalogView({
  demo,
  data,
  isError,
  isPaused,
  offline,
}: CatalogViewInput): CatalogView {
  if (demo) {
    return { kind: 'demo' };
  }

  if (data !== undefined) {
    if (data.length === 0) {
      // Una lista vacía vieja no demuestra que el catálogo siga vacío.
      return isError || offline ? { kind: 'error', offline } : { kind: 'empty' };
    }

    // Sin red no hay forma de saber si lo guardado sigue vigente: se marca igual.
    return { kind: 'catalog', source: isError || offline ? 'saved' : 'live' };
  }

  if (isError) {
    return { kind: 'error', offline };
  }

  if (isPaused) {
    return { kind: 'error', offline: true };
  }

  return { kind: 'loading' };
}

export interface CatalogKpis {
  propertyCount: number;
  totalArea: number;
  avgProductivity: number;
  organicCount: number;
}

/** Cifras de la cabecera. Solo se calculan sobre datos reales, nunca sobre el catálogo demo. */
export function summarizeCatalog(properties: readonly Property[]): CatalogKpis {
  const totalArea = properties.reduce((acc, property) => acc + property.area, 0);
  const avgProductivity =
    properties.length > 0
      ? Math.round(
          properties.reduce((acc, property) => acc + property.productivity, 0) /
            properties.length
        )
      : 0;

  return {
    propertyCount: properties.length,
    totalArea,
    avgProductivity,
    organicCount: properties.filter((property) => property.certification === 'organic')
      .length,
  };
}

/**
 * Indicador de desarrollo para trabajar sin API: `VITE_ENABLE_DEMO_DATA=true`.
 *
 * Vite sustituye `import.meta.env.DEV` por `false` al compilar para
 * producción, así que allí el indicador se ignora siempre, sin importar el
 * valor de la variable.
 */
export function isDemoDataForcedByEnv(): boolean {
  return import.meta.env.DEV && import.meta.env['VITE_ENABLE_DEMO_DATA'] === 'true';
}
