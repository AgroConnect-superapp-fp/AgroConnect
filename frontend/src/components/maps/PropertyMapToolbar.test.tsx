// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import type { Map as LeafletMap } from 'leaflet';
import { useEffect } from 'react';
import { MapContainer, useMap } from 'react-leaflet';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Property } from '../../types/property';
import { PropertyMapToolbar } from './PropertyMapToolbar';

const fetchMock = vi.fn<typeof fetch>();

const property: Property = {
  id: 'prop-1',
  name: 'Finca La Esperanza',
  owner: 'Carlos Martínez',
  department: 'Cundinamarca',
  municipality: 'La Mesa',
  crop: 'coffee',
  area: 50,
  productivity: 85,
  lat: 4.6249,
  lng: -74.0679,
};

/** Entrega la instancia de Leaflet a la prueba para observar el efecto de la búsqueda. */
function MapSpy({ onMap }: { onMap: (map: LeafletMap) => void }): null {
  const map = useMap();
  useEffect(() => {
    onMap(map);
  }, [map, onMap]);
  return null;
}

function nominatimResponse(): Response {
  return new Response(
    JSON.stringify([
      { lat: '4.5339', lon: '-75.6811', display_name: 'Armenia, Quindío', type: 'city' },
    ]),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 65, bubbles: true }));
}

function pressEnter(input: HTMLInputElement): void {
  input.dispatchEvent(
    new KeyboardEvent('keypress', { keyCode: 13, bubbles: true, cancelable: true })
  );
}

async function renderToolbar(
  onMap: (map: LeafletMap) => void = () => undefined
): Promise<HTMLInputElement> {
  const { container } = render(
    <MapContainer center={[4.5, -75.6]} zoom={8} style={{ height: 300, width: 400 }}>
      <MapSpy onMap={onMap} />
      <PropertyMapToolbar
        properties={[property]}
        isSearchOpen
        onOpenSearch={vi.fn()}
        onCloseSearch={vi.fn()}
        onPopupOpen={vi.fn()}
      />
    </MapContainer>
  );

  // La librería se importa de forma diferida: el control aparece después.
  await waitFor(() =>
    expect(container.querySelector('.leaflet-control-geosearch input')).not.toBeNull()
  );
  return container.querySelector<HTMLInputElement>(
    '.leaflet-control-geosearch input'
  ) as HTMLInputElement;
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => nominatimResponse());
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Pruebas de contrato con la librería real (leaflet-geosearch 4.4.0): la
// política de Nominatim prohíbe el autocompletado desde el cliente.
describe('buscador del mapa (leaflet-geosearch)', () => {
  it('no consulta a Nominatim mientras se escribe', async () => {
    const input = await renderToolbar();

    type(input, 'armen');
    type(input, 'armeni');
    type(input, 'armenia');
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.querySelector('.leaflet-control-geosearch .results')).toBeNull();
  });

  it('con Enter hace una sola consulta explícita y lleva el mapa al lugar encontrado', async () => {
    const holder: { map?: LeafletMap } = {};
    const input = await renderToolbar((instance) => {
      holder.map = instance;
    });

    type(input, 'armenia');
    pressEnter(input);

    // Sin el doble de `resultList`, `onSubmit` de la librería lanza un TypeError
    // y el mapa no se mueve.
    await waitFor(() => expect(holder.map?.getCenter().lat).toBeCloseTo(4.5339, 3));
    expect(holder.map?.getCenter().lng).toBeCloseTo(-75.6811, 3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      'https://nominatim.openstreetmap.org/search'
    );
  });
});
