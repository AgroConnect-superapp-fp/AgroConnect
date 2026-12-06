// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import L from 'leaflet';
import { describe, expect, it, vi } from 'vitest';

const fakeMap = vi.hoisted(() => ({
  addLayer: vi.fn(),
  addControl: vi.fn(),
  removeLayer: vi.fn(),
  removeControl: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
}));

vi.mock('react-leaflet', () => ({ useMap: () => fakeMap }));
// leaflet-draw se carga por efecto secundario sobre `L`; aquí se sustituye por
// un doble que registra las opciones con las que se crea el control.
vi.mock('leaflet-draw', () => ({}));

import { useLeafletDraw } from './useLeafletDraw';

interface DrawOptions {
  draw: { polygon: { showArea?: boolean; allowIntersection?: boolean } };
}

describe('useLeafletDraw', () => {
  it('no calcula áreas en el navegador: el polígono se crea con showArea desactivado', async () => {
    const created: DrawOptions[] = [];
    class FakeDrawControl {
      constructor(options: DrawOptions) {
        created.push(options);
      }
    }
    (L.Control as unknown as Record<string, unknown>)['Draw'] = FakeDrawControl;
    (L as unknown as Record<string, unknown>)['Draw'] = {
      Event: { CREATED: 'draw:created' },
    };

    renderHook(() => useLeafletDraw({ enabled: true }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]?.draw.polygon.showArea).toBe(false);
    expect(created[0]?.draw.polygon.allowIntersection).toBe(false);
    expect(fakeMap.addControl).toHaveBeenCalledTimes(1);
  });
});
