import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Property } from '../../types/property';
import {
  isDemoDataForcedByEnv,
  resolveCatalogView,
  summarizeCatalog,
} from './catalogView';

function createProperty(overrides: Partial<Property> = {}): Property {
  return {
    id: 'p1',
    name: 'Finca La Esperanza',
    owner: 'Carlos Martínez',
    description: 'Finca cafetera',
    lat: 4.6249,
    lng: -74.0679,
    municipality: 'La Mesa',
    area: 50,
    crop: 'coffee',
    department: 'Cundinamarca',
    productivity: 85,
    certification: 'organic',
    contact: '+57 300 000 00 00',
    coordinates: [],
    ...overrides,
  };
}

describe('resolveCatalogView', () => {
  const base = {
    demo: false,
    data: undefined,
    isError: false,
    isPaused: false,
    offline: false,
  };

  it('muestra el catálogo de demostración solo con la sesión demo', () => {
    expect(resolveCatalogView({ ...base, demo: true })).toEqual({ kind: 'demo' });
    // La demo manda aunque la API hubiera fallado: no la consulta.
    expect(
      resolveCatalogView({ ...base, demo: true, isError: true, data: [createProperty()] })
    ).toEqual({ kind: 'demo' });
  });

  it('un error de la API fuera de la demo NUNCA activa el catálogo ficticio', () => {
    expect(resolveCatalogView({ ...base, isError: true })).toEqual({
      kind: 'error',
      offline: false,
    });
  });

  it('indica la carga inicial mientras no hay datos ni error', () => {
    expect(resolveCatalogView(base)).toEqual({ kind: 'loading' });
  });

  it('distingue la falta de conexión sin datos guardados', () => {
    expect(resolveCatalogView({ ...base, isPaused: true })).toEqual({
      kind: 'error',
      offline: true,
    });
  });

  it('marca como guardados los datos reales cuando la actualización falla', () => {
    expect(
      resolveCatalogView({ ...base, isError: true, data: [createProperty()] })
    ).toEqual({ kind: 'catalog', source: 'saved' });
  });

  it('sin conexión, marca como guardados los datos que sí hay', () => {
    expect(
      resolveCatalogView({ ...base, offline: true, data: [createProperty()] })
    ).toEqual({
      kind: 'catalog',
      source: 'saved',
    });
  });

  it('sin conexión y mientras la primera consulta sigue en curso, espera en vez de fallar', () => {
    expect(resolveCatalogView({ ...base, offline: true })).toEqual({ kind: 'loading' });
  });

  it('un error sin conexión lo dice en el mensaje', () => {
    expect(resolveCatalogView({ ...base, offline: true, isError: true })).toEqual({
      kind: 'error',
      offline: true,
    });
  });

  it('sin conexión, una lista vacía guardada no se presenta como catálogo vacío', () => {
    expect(resolveCatalogView({ ...base, offline: true, data: [] })).toEqual({
      kind: 'error',
      offline: true,
    });
  });

  it('muestra los datos reales vigentes sin aviso', () => {
    expect(resolveCatalogView({ ...base, data: [createProperty()] })).toEqual({
      kind: 'catalog',
      source: 'live',
    });
  });

  it('un catálogo vacío es un estado vacío, salvo que la actualización haya fallado', () => {
    expect(resolveCatalogView({ ...base, data: [] })).toEqual({ kind: 'empty' });
    expect(resolveCatalogView({ ...base, data: [], isError: true })).toEqual({
      kind: 'error',
      offline: false,
    });
  });
});

describe('summarizeCatalog', () => {
  it('calcula propiedades, hectáreas, productividad media y producción orgánica', () => {
    const kpis = summarizeCatalog([
      createProperty({ id: 'a', area: 10.5, productivity: 80, certification: 'organic' }),
      createProperty({
        id: 'b',
        area: 4.5,
        productivity: 61,
        certification: 'fair_trade',
      }),
    ]);

    expect(kpis).toEqual({
      propertyCount: 2,
      totalArea: 15,
      avgProductivity: 71,
      organicCount: 1,
    });
  });

  it('devuelve ceros sin propiedades', () => {
    expect(summarizeCatalog([])).toEqual({
      propertyCount: 0,
      totalArea: 0,
      avgProductivity: 0,
      organicCount: 0,
    });
  });
});

describe('isDemoDataForcedByEnv', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('está apagado por defecto', () => {
    vi.stubEnv('VITE_ENABLE_DEMO_DATA', undefined);
    expect(isDemoDataForcedByEnv()).toBe(false);
  });

  it('se activa en desarrollo con VITE_ENABLE_DEMO_DATA=true', () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_ENABLE_DEMO_DATA', 'true');
    expect(isDemoDataForcedByEnv()).toBe(true);
  });

  it('solo acepta el valor exacto "true"', () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_ENABLE_DEMO_DATA', '1');
    expect(isDemoDataForcedByEnv()).toBe(false);
  });

  it('se ignora siempre en el build de producción', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_ENABLE_DEMO_DATA', 'true');
    expect(isDemoDataForcedByEnv()).toBe(false);
  });
});
