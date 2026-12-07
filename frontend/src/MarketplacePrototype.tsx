/**
 * Composición del marketplace público.
 *
 * La navegación, el catálogo y la presentación viven separados: los datos
 * remotos pasan por TanStack Query (`useProducts`), el marco visual por
 * `MarketplaceShell` y cada sección por su componente en
 * `features/marketplace/components`.
 *
 * El catálogo de demostración (`MOCK_PROPERTIES`) solo se muestra con la sesión
 * de demostración explícita (o `VITE_ENABLE_DEMO_DATA` en desarrollo). Si la API
 * falla fuera de ese modo hay un estado de error con «Reintentar» y, si ya había
 * datos reales en la caché, se muestran marcados como guardados.
 */

import { lazy, Suspense, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth/context/useAuth';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useProducts } from './shared/api/hooks/useProducts';
import { queryKeys } from './shared/api/queryKeys';
import { devLog } from './utils/devLog';
import { MOCK_PROPERTIES } from './data/mockProperties';
import { EmptyState } from './shared/ui/EmptyState';
import { ErrorState } from './shared/ui/ErrorState';
import { Button } from './shared/ui/Button';
import { Skeleton } from './shared/ui/Skeleton';
import type { Property } from './types/property';
import { MarketplaceShell } from './features/marketplace/components/MarketplaceShell';
import {
  isDemoDataForcedByEnv,
  resolveCatalogView,
  summarizeCatalog,
  type CatalogSource,
} from './features/marketplace/catalogView';

// Secciones bajo el fold: se cargan después de la cabecera para no retrasar el LCP.
const MapPanel = lazy(() =>
  import('./features/marketplace/components/MapPanel').then((module) => ({
    default: module.MapPanel,
  }))
);
const CropDistribution = lazy(() =>
  import('./features/marketplace/components/CropDistribution').then((module) => ({
    default: module.CropDistribution,
  }))
);
const ResultsList = lazy(() =>
  import('./features/marketplace/components/ResultsList').then((module) => ({
    default: module.ResultsList,
  }))
);

function SectionFallback({
  label,
  height,
}: {
  label: string;
  height: string;
}): React.ReactElement {
  return (
    <div className="mb-6 rounded-2xl bg-white p-4 shadow-sm">
      <Skeleton variant="rect" className={height} label={label} />
    </div>
  );
}

function MarketplaceLoading(): React.ReactElement {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <div className="rounded-2xl bg-white p-6 shadow-md">
        <Skeleton
          variant="rect"
          className="h-[600px]"
          label="Cargando mapa y propiedades"
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="rounded-2xl bg-white p-4 shadow-sm">
            <Skeleton variant="rect" className="mb-4 h-40" />
            <Skeleton className="mb-2 h-5 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}

function App(): React.ReactElement {
  const { isDemo } = useAuth();
  const online = useOnlineStatus();
  const demo = isDemo || isDemoDataForcedByEnv();
  const { data, isError, fetchStatus, refetch } = useProducts({}, { enabled: !demo });
  const queryClient = useQueryClient();

  const [showProductiveZones, setShowProductiveZones] = useState(true);
  const [enableDrawing, setEnableDrawing] = useState(true);
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);
  // Ediciones sobre el catálogo de demostración: ese catálogo no vive en la caché de
  // consultas, así que no hay dónde guardarlas. Con datos reales no se usa.
  const [overrides, setOverrides] = useState<Record<string, Property>>({});

  const view = resolveCatalogView({
    demo,
    data,
    isError,
    isPaused: fetchStatus === 'paused',
    offline: !online,
  });
  const viewKind = view.kind;

  const properties = useMemo(() => {
    if (viewKind === 'demo') {
      return MOCK_PROPERTIES.map((property) => overrides[property.id] ?? property);
    }

    // Con datos reales manda la caché: `setQueryData` ya recibe las ediciones y una
    // superposición taparía lo más nuevo que devuelva el servidor.
    return viewKind === 'catalog' ? (data ?? []) : [];
  }, [data, overrides, viewKind]);

  // Las cifras de la cabecera solo existen para datos reales: con el catálogo
  // de demostración quedan como «no disponible».
  const kpis = useMemo(
    () => (viewKind === 'catalog' ? summarizeCatalog(properties) : null),
    [properties, viewKind]
  );

  const handlePropertyUpdated = (updated: Property): void => {
    if (viewKind === 'demo') {
      setOverrides((current) => ({ ...current, [updated.id]: updated }));
    } else {
      queryClient.setQueryData<Property[]>(queryKeys.products.list({}), (current) =>
        current?.map((property) => (property.id === updated.id ? updated : property))
      );
    }
    setSelectedProperty(updated);
  };

  if (view.kind === 'loading') {
    return (
      <MarketplaceShell
        source="live"
        kpis={null}
        loading
        onRetry={() => void refetch()}
        selectedProperty={null}
        onCloseProperty={() => undefined}
        onPropertyUpdated={handlePropertyUpdated}
      >
        <MarketplaceLoading />
      </MarketplaceShell>
    );
  }

  if (view.kind === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-gray-50 to-green-50 p-6">
        <div className="w-full max-w-md">
          <ErrorState
            title="No pudimos cargar el catálogo"
            description={
              view.offline
                ? 'Sin conexión y sin datos guardados en este dispositivo. Conéctate a internet para ver las fincas.'
                : 'El servicio de productos no responde en este momento. Revisa tu conexión e inténtalo de nuevo.'
            }
            onRetry={() => void refetch()}
          />
        </div>
      </div>
    );
  }

  if (view.kind === 'empty') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-gray-50 to-green-50 p-6">
        <div className="w-full max-w-md">
          <EmptyState
            title="No hay propiedades registradas"
            description="Todavía no hay fincas publicadas en el marketplace. Vuelve a consultar en unos minutos."
            action={<Button onClick={() => void refetch()}>🔄 Recargar datos</Button>}
          />
        </div>
      </div>
    );
  }

  const source: CatalogSource = view.kind === 'demo' ? 'demo' : view.source;

  return (
    <MarketplaceShell
      source={source}
      kpis={kpis}
      onRetry={() => void refetch()}
      selectedProperty={selectedProperty}
      onCloseProperty={() => setSelectedProperty(null)}
      onPropertyUpdated={handlePropertyUpdated}
    >
      <Suspense fallback={<SectionFallback label="Cargando mapa" height="h-[600px]" />}>
        <MapPanel
          properties={properties}
          showProductiveZones={showProductiveZones}
          enableDrawing={enableDrawing}
          drawingAvailable={view.kind === 'demo'}
          onToggleProductiveZones={() => setShowProductiveZones((value) => !value)}
          onToggleDrawing={() => setEnableDrawing((value) => !value)}
          onPolygonCreated={(coordinates) => {
            devLog('[Marketplace] Nueva parcela dibujada:', coordinates);
          }}
        />
      </Suspense>
      <Suspense
        fallback={<SectionFallback label="Cargando distribución" height="h-48" />}
      >
        <CropDistribution properties={properties} />
      </Suspense>
      <Suspense fallback={<SectionFallback label="Cargando productores" height="h-64" />}>
        <ResultsList properties={properties} onSelect={setSelectedProperty} />
      </Suspense>
    </MarketplaceShell>
  );
}

export default App;
