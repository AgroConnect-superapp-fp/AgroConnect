import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRODUCTS_CACHE_NAME,
  PRODUCTS_MAX_AGE_SECONDS,
  PRODUCTS_NETWORK_TIMEOUT_SECONDS,
  RUNTIME_CACHING,
  SW_LIFECYCLE,
  catalogFreshnessPlugin,
  isCatalogRequest,
} from '../../scripts/sw-runtime-caching.mjs';

const API = 'https://api.agroconnect.test';
const CLIENT_TIMEOUT_MS = 5_000; // PRODUCTS_TIMEOUT_MS de productsApi.ts

function match(path: string, origin = API): boolean {
  return isCatalogRequest({ url: new URL(path, origin) });
}

function productsResponse(status = 200): Response {
  return new Response(JSON.stringify({ success: true, data: [{ id: 'p1' }] }), {
    status,
    statusText: 'OK',
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ruta de caché del catálogo', () => {
  it('guarda solo la lista pública GET /api/v1/products, en cualquier origen', () => {
    expect(match('/api/v1/products?limit=100&offset=0')).toBe(true);
    expect(match('/api/v1/products')).toBe(true);
    expect(match('/api/v1/products?crop=coffee', 'http://localhost:4000')).toBe(true);
  });

  it.each([
    '/api/v1/auth/refresh',
    '/api/v1/auth/login',
    '/api/v1/profile/me',
    '/api/v1/plots',
    '/api/v1/plots/nearby?lat=4.5&lng=-75.6',
    '/api/v1/admin/users',
    '/api/v1/uploads/signature',
    '/api/v1/products/pending?limit=20',
    '/api/v1/products/0b9d6f1e-2b0f-4d8d-9b1e-1a2b3c4d5e6f',
    '/api/v1/products/0b9d6f1e-2b0f-4d8d-9b1e-1a2b3c4d5e6f/moderation',
    '/api/v1/productsx',
    '/assets/js/index-abc.js',
  ])('nunca guarda %s', (path) => {
    expect(match(path)).toBe(false);
  });

  it('ninguna otra regla de caché alcanza las rutas privadas del API', () => {
    const privateUrls = [
      `${API}/api/v1/auth/refresh`,
      `${API}/api/v1/profile/me`,
      `${API}/api/v1/plots`,
      `${API}/api/v1/admin/users`,
      `${API}/api/v1/products/pending`,
    ];

    for (const entry of RUNTIME_CACHING) {
      for (const href of privateUrls) {
        const url = new URL(href);
        const pattern = entry.urlPattern;
        const matched =
          pattern instanceof RegExp
            ? pattern.test(href)
            : typeof pattern === 'function'
              ? Boolean((pattern as (context: { url: URL }) => boolean)({ url }))
              : false;

        expect(matched, `${entry.options?.cacheName} no debe cubrir ${href}`).toBe(false);
      }
    }
  });

  it('usa NetworkFirst con respaldo que responde antes del tiempo límite del cliente', () => {
    const route = RUNTIME_CACHING.find(
      (entry) => entry.options?.cacheName === PRODUCTS_CACHE_NAME
    );

    expect(route?.handler).toBe('NetworkFirst');
    expect(route?.method).toBe('GET');
    expect(route?.options?.networkTimeoutSeconds).toBe(PRODUCTS_NETWORK_TIMEOUT_SECONDS);
    expect(PRODUCTS_NETWORK_TIMEOUT_SECONDS * 1_000).toBeLessThan(CLIENT_TIMEOUT_MS);
    expect(route?.options?.cacheableResponse).toEqual({ statuses: [200] });
    expect(route?.options?.expiration?.maxAgeSeconds).toBe(PRODUCTS_MAX_AGE_SECONDS);
    expect(PRODUCTS_MAX_AGE_SECONDS).toBe(24 * 60 * 60);
  });
});

describe('ciclo de vida del service worker', () => {
  it('la versión nueva espera a que la persona pulse «Recargar»', () => {
    expect(SW_LIFECYCLE).toEqual({ skipWaiting: false, clientsClaim: true });
  });
});

describe('vigencia máxima de 24 h del catálogo guardado', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function store(): Promise<Response> {
    const stamped = await catalogFreshnessPlugin.cacheWillUpdate({
      response: productsResponse(),
    });
    expect(stamped).not.toBeNull();
    return stamped as Response;
  }

  it('sella la hora de guardado y conserva el cuerpo, el estado y las cabeceras', async () => {
    const stamped = await store();

    expect(stamped.status).toBe(200);
    expect(stamped.headers.get('Content-Type')).toBe('application/json');
    expect(stamped.headers.get('x-agroconnect-cached-at')).toBe(String(Date.now()));
    await expect(stamped.json()).resolves.toEqual({
      success: true,
      data: [{ id: 'p1' }],
    });
  });

  it('no guarda respuestas que no sean 200', async () => {
    await expect(
      catalogFreshnessPlugin.cacheWillUpdate({ response: productsResponse(503) })
    ).resolves.toBeNull();
    await expect(
      catalogFreshnessPlugin.cacheWillUpdate({ response: undefined })
    ).resolves.toBeNull();
  });

  it('usa la respuesta guardada dentro de las 24 h', async () => {
    const cachedResponse = await store();

    vi.advanceTimersByTime(23 * 60 * 60 * 1000 + 59 * 60 * 1000);

    const served = await catalogFreshnessPlugin.cachedResponseWillBeUsed({
      cachedResponse,
    });

    expect(served?.status).toBe(200);
    await expect(served?.json()).resolves.toEqual({
      success: true,
      data: [{ id: 'p1' }],
    });
  });

  it('descarta la respuesta guardada pasadas las 24 h, aunque se haya leído a diario', async () => {
    const cachedResponse = await store();

    // Lecturas diarias sin red no renuevan la vigencia: el sello no cambia.
    vi.advanceTimersByTime(23 * 60 * 60 * 1000);
    expect(
      await catalogFreshnessPlugin.cachedResponseWillBeUsed({
        cachedResponse: cachedResponse.clone(),
      })
    ).not.toBeNull();

    vi.advanceTimersByTime(2 * 60 * 60 * 1000);
    await expect(
      catalogFreshnessPlugin.cachedResponseWillBeUsed({ cachedResponse })
    ).resolves.toBeNull();
  });

  it('marca con x-agroconnect-from-cache la respuesta que sale de la caché y conserva todo lo demás', async () => {
    const cachedResponse = await store();

    const served = await catalogFreshnessPlugin.cachedResponseWillBeUsed({
      cachedResponse,
    });

    // Una Response construida en el SW expone todas sus cabeceras a la página: así
    // el cliente distingue lo guardado de una respuesta actual de la API.
    expect(served?.headers.get('x-agroconnect-from-cache')).toBe('1');
    expect(served).not.toBe(cachedResponse);
    expect(served?.status).toBe(200);
    expect(served?.statusText).toBe('OK');
    expect(served?.headers.get('Content-Type')).toBe('application/json');
    expect(served?.headers.get('x-agroconnect-cached-at')).toBe(String(Date.now()));
    await expect(served?.json()).resolves.toEqual({
      success: true,
      data: [{ id: 'p1' }],
    });
  });

  it('la copia que se guarda no lleva la marca: solo lo que sale de la caché', async () => {
    const stamped = await store();

    expect(stamped.headers.get('x-agroconnect-from-cache')).toBeNull();
  });

  it('descarta una respuesta sin sello y no inventa una cuando no hay nada guardado', async () => {
    await expect(
      catalogFreshnessPlugin.cachedResponseWillBeUsed({
        cachedResponse: productsResponse(),
      })
    ).resolves.toBeNull();
    await expect(
      catalogFreshnessPlugin.cachedResponseWillBeUsed({ cachedResponse: undefined })
    ).resolves.toBeNull();
  });
});
