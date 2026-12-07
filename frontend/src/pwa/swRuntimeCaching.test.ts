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
import { inServiceWorkerScope } from '../../scripts/sw-sandbox.mjs';

const API = 'https://api.agroconnect.test';
const CLIENT_TIMEOUT_MS = 5_000; // PRODUCTS_TIMEOUT_MS de productsApi.ts
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Las tres funciones que Workbox copia a `sw.js` para la ruta del catálogo. */
interface CatalogFunctions {
  isCatalogRequest: (context: { url: URL }) => boolean;
  cacheWillUpdate: (context: { response?: Response }) => Promise<Response | null>;
  cachedResponseWillBeUsed: (context: {
    cachedResponse?: Response;
  }) => Promise<Response | null>;
}

/** Las funciones tal como se importan: con el módulo y Node completos a la vista. */
function fromModule(): CatalogFunctions {
  return {
    isCatalogRequest,
    cacheWillUpdate: catalogFreshnessPlugin.cacheWillUpdate,
    cachedResponseWillBeUsed: catalogFreshnessPlugin.cachedResponseWillBeUsed,
  };
}

/**
 * Las mismas funciones tal como quedan en `sw.js`: Workbox copia `String(fn)` sin el
 * módulo, así que se evalúan en un contexto de `node:vm` con SOLO los globales de un
 * service worker. Se llama después de `vi.useFakeTimers()` para que `Date` sea el
 * simulado.
 */
function fromServiceWorker(): CatalogFunctions {
  return {
    isCatalogRequest: inServiceWorkerScope(isCatalogRequest),
    cacheWillUpdate: inServiceWorkerScope(catalogFreshnessPlugin.cacheWillUpdate),
    cachedResponseWillBeUsed: inServiceWorkerScope(
      catalogFreshnessPlugin.cachedResponseWillBeUsed
    ),
  };
}

const VARIANTS: Array<[string, () => CatalogFunctions]> = [
  ['en el módulo', fromModule],
  ['aisladas como en sw.js (String(fn) en node:vm)', fromServiceWorker],
];

function productsResponse(status = 200): Response {
  return new Response(JSON.stringify({ success: true, data: [{ id: 'p1' }] }), {
    status,
    statusText: 'OK',
    headers: { 'Content-Type': 'application/json' },
  });
}

describe.each(VARIANTS)('funciones del catálogo %s', (_variant, load) => {
  describe('qué rutas se guardan', () => {
    function match(path: string, origin = API): boolean {
      return load().isCatalogRequest({ url: new URL(path, origin) });
    }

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
  });

  describe('vigencia máxima de 24 h del catálogo guardado', () => {
    let fns: CatalogFunctions;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
      fns = load();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    async function store(): Promise<Response> {
      const stamped = await fns.cacheWillUpdate({ response: productsResponse() });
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

    it('solo guarda respuestas 200', async () => {
      expect(await fns.cacheWillUpdate({ response: productsResponse(503) })).toBeNull();
      expect(await fns.cacheWillUpdate({ response: productsResponse(404) })).toBeNull();
      expect(await fns.cacheWillUpdate({ response: undefined })).toBeNull();
    });

    it('la copia que se guarda no lleva la marca: solo lo que sale de la caché', async () => {
      const stamped = await store();

      expect(stamped.headers.get('x-agroconnect-from-cache')).toBeNull();
    });

    it('usa la respuesta guardada dentro de las 24 h', async () => {
      const cachedResponse = await store();

      vi.advanceTimersByTime(23 * HOUR_MS + 59 * 60 * 1000);

      const served = await fns.cachedResponseWillBeUsed({ cachedResponse });

      expect(served?.status).toBe(200);
      await expect(served?.json()).resolves.toEqual({
        success: true,
        data: [{ id: 'p1' }],
      });
    });

    it('la sirve justo a las 24 h y la descarta un milisegundo después', async () => {
      const cachedResponse = await store();

      vi.advanceTimersByTime(DAY_MS);
      expect(
        await fns.cachedResponseWillBeUsed({ cachedResponse: cachedResponse.clone() })
      ).not.toBeNull();

      vi.advanceTimersByTime(1);
      expect(await fns.cachedResponseWillBeUsed({ cachedResponse })).toBeNull();
    });

    it('descarta la respuesta guardada pasadas las 24 h, aunque se haya leído a diario', async () => {
      const cachedResponse = await store();

      // Lecturas diarias sin red no renuevan la vigencia: el sello no cambia.
      vi.advanceTimersByTime(23 * HOUR_MS);
      expect(
        await fns.cachedResponseWillBeUsed({ cachedResponse: cachedResponse.clone() })
      ).not.toBeNull();

      vi.advanceTimersByTime(2 * HOUR_MS);
      expect(await fns.cachedResponseWillBeUsed({ cachedResponse })).toBeNull();
    });

    it('descarta una respuesta sin sello y no inventa una cuando no hay nada guardado', async () => {
      expect(
        await fns.cachedResponseWillBeUsed({ cachedResponse: productsResponse() })
      ).toBeNull();
      expect(
        await fns.cachedResponseWillBeUsed({ cachedResponse: undefined })
      ).toBeNull();
    });

    it.each(['abc', '0', '-86400000'])(
      'descarta una respuesta con un sello inválido (%s)',
      async (stamp) => {
        const cachedResponse = new Response('{}', {
          status: 200,
          headers: { 'x-agroconnect-cached-at': stamp },
        });

        expect(await fns.cachedResponseWillBeUsed({ cachedResponse })).toBeNull();
      }
    );

    it('marca con x-agroconnect-from-cache la respuesta que sale de la caché y conserva todo lo demás', async () => {
      const cachedResponse = await store();

      const served = await fns.cachedResponseWillBeUsed({ cachedResponse });

      // Una Response construida en el SW expone todas sus cabeceras a la página: así
      // el cliente distingue lo guardado de una respuesta actual de la API.
      expect(served?.headers.get('x-agroconnect-from-cache')).toBe('1');
      expect(served?.headers.get('Access-Control-Expose-Headers')).toBe(
        'x-agroconnect-from-cache'
      );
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

    it('suma la marca a lo que la respuesta guardada ya exponía por CORS', async () => {
      const stamped = await fns.cacheWillUpdate({
        response: new Response('{}', {
          status: 200,
          headers: { 'Access-Control-Expose-Headers': 'x-correlation-id' },
        }),
      });

      const served = await fns.cachedResponseWillBeUsed({
        cachedResponse: stamped as Response,
      });

      expect(served?.headers.get('Access-Control-Expose-Headers')).toBe(
        'x-correlation-id, x-agroconnect-from-cache'
      );
    });

    it('no marca lo que descarta: sin respuesta no hay cabecera que inventar', async () => {
      const cachedResponse = await store();

      vi.advanceTimersByTime(DAY_MS + 1);

      expect(await fns.cachedResponseWillBeUsed({ cachedResponse })).toBeNull();
    });
  });
});

describe('ruta de caché del catálogo', () => {
  const route = RUNTIME_CACHING.find(
    (entry) => entry.options?.cacheName === PRODUCTS_CACHE_NAME
  );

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

interface SerializedFunction {
  path: string;
  fn: unknown;
}

/** Cada función de una configuración, con su ruta: es lo que Workbox copia a `sw.js`. */
function functionsIn(value: unknown, path: string): SerializedFunction[] {
  if (typeof value === 'function') {
    return [{ path, fn: value }];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item, index) => functionsIn(item, `${path}[${index}]`));
  }

  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) =>
      functionsIn(item, `${path}.${key}`)
    );
  }

  return [];
}

describe('funciones que Workbox copia a sw.js', () => {
  const serialized = functionsIn(RUNTIME_CACHING, 'RUNTIME_CACHING');

  it('solo viajan el urlPattern y los dos hooks del plugin, y son las que se prueban', () => {
    expect(serialized.map(({ path }) => path)).toEqual([
      'RUNTIME_CACHING[0].urlPattern',
      'RUNTIME_CACHING[0].options.plugins[0].cacheWillUpdate',
      'RUNTIME_CACHING[0].options.plugins[0].cachedResponseWillBeUsed',
    ]);
    expect(serialized.map(({ fn }) => fn)).toEqual([
      isCatalogRequest,
      catalogFreshnessPlugin.cacheWillUpdate,
      catalogFreshnessPlugin.cachedResponseWillBeUsed,
    ]);
  });

  it.each(serialized.map(({ path, fn }) => [path, fn] as const))(
    '%s es una expresión válida dentro de sw.js',
    (_path, fn) => {
      // Un método abreviado (`async hook() {}`) no lo es: rompería el SW al serializarlo.
      expect(typeof inServiceWorkerScope(fn)).toBe('function');
    }
  );

  it('el contexto aislado solo expone los globales del service worker', () => {
    const available = inServiceWorkerScope<(names: string[]) => string[]>(
      (names: string[]) =>
        names.filter(
          (name) => typeof (globalThis as Record<string, unknown>)[name] !== 'undefined'
        )
    );

    expect(
      available([
        'Headers',
        'Response',
        'Date',
        'Number',
        'String',
        'URL',
        'fetch',
        'process',
        'Buffer',
        'setTimeout',
        'PRODUCTS_MAX_AGE_SECONDS',
      ])
    ).toEqual(['Headers', 'Response', 'Date', 'Number', 'String', 'URL']);
  });

  it('una función que usa una constante del módulo falla con ReferenceError al ejecutarse', async () => {
    const PRODUCTS_MAX_AGE_MS = DAY_MS;
    const leaky = async (): Promise<number> => PRODUCTS_MAX_AGE_MS;

    // Con el módulo a la vista funcionaría; aislada, como en sw.js, no.
    expect(await leaky()).toBe(DAY_MS);
    await expect(inServiceWorkerScope<typeof leaky>(leaky)()).rejects.toThrow(
      'PRODUCTS_MAX_AGE_MS is not defined'
    );
  });
});
