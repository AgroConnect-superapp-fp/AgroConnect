// @vitest-environment jsdom
import type { Product } from '@agroconnect/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from './auth/context/authContext';
import MarketplacePrototype from './MarketplacePrototype';
import { MOCK_PROPERTIES } from './data/mockProperties';
import { queryKeys } from './shared/api/queryKeys';
import type { Property, PropertyImage } from './types/property';

// La subida real a Cloudinary necesita decodificar imágenes y XHR, algo que
// jsdom no hace: solo se sustituye el selector de archivos. El PATCH al
// producto y el resto del flujo son reales, con `fetch` simulado.
vi.mock('./components/ui/ImageUpload', () => ({
  ImageUpload: ({
    onImagesUploaded,
  }: {
    onImagesUploaded?: (images: PropertyImage[]) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onImagesUploaded?.([{ publicId: 'agroconnect/nueva', alt: 'Foto nueva' }])
      }
    >
      Simular subida
    </button>
  ),
}));

const fetchMock = vi.fn<typeof fetch>();

function apiProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'real-1',
    name: 'Finca El Cedro',
    owner: 'Marta Gómez',
    department: 'Quindío',
    municipality: 'Salento',
    crop: 'coffee',
    area: 10,
    productivity: 80,
    certification: 'organic',
    moderationStatus: 'approved',
    lat: 4.63,
    lng: -75.57,
    images: [],
    coordinates: [],
    description: 'Café de altura',
    contact: '+57 300 111 22 33',
    ...overrides,
  };
}

function savedProperty(overrides: Partial<Property> = {}): Property {
  return {
    id: 'saved-1',
    name: 'Finca Guardada',
    owner: 'Luis Pérez',
    department: 'Quindío',
    municipality: 'Armenia',
    crop: 'coffee',
    area: 7,
    productivity: 90,
    certification: 'organic',
    lat: 4.53,
    lng: -75.68,
    description: 'Finca ya consultada',
    contact: '+57 300 000 00 00',
    ...overrides,
  };
}

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, message: 'ok' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function serviceUnavailable(): Response {
  return new Response(
    JSON.stringify({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Servicio no disponible' },
    }),
    { status: 503, headers: { 'Content-Type': 'application/json' } }
  );
}

function createAuth(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    status: 'anonymous',
    restored: false,
    isDemo: false,
    usuario: null,
    login: vi.fn(async () => undefined),
    register: vi.fn(async () => undefined),
    loginDemo: vi.fn(),
    logout: vi.fn(async () => undefined),
    ...overrides,
  };
}

function producerAuth(): AuthContextValue {
  return createAuth({
    status: 'authenticated',
    usuario: {
      id: 'productor-1',
      nombre: 'Marta Gómez',
      correo: 'marta@example.com',
      rol: 'productor',
      estado: 'ACTIVO',
      verificado: true,
      fechaRegistro: '2026-01-01T00:00:00.000Z',
    },
  });
}

/** Tarjeta de un cultivo dentro de la sección «Distribución por Tipo de Cultivo». */
function cropCard(section: HTMLElement, cropName: string): HTMLElement {
  const card = within(section).getByText(cropName).closest('.group');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`No hay tarjeta del cultivo ${cropName}`);
  }
  return card;
}

async function findCropDistribution(): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', {
    name: /Distribución por Tipo de Cultivo/,
  });
  const section = heading.closest('section');
  if (!section) {
    throw new Error('La distribución por cultivo no está en una sección');
  }
  return section;
}

function renderMarketplace(
  auth: AuthContextValue = createAuth(),
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
): QueryClient {
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <MarketplacePrototype />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  return client;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
  // En móvil el mapa espera a que la persona lo pida: no se carga Leaflet.
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('MarketplacePrototype con la API disponible', () => {
  it('muestra el catálogo real con sus cifras y sin ningún aviso de demostración', async () => {
    fetchMock.mockImplementation(async () =>
      envelope([
        apiProduct(),
        apiProduct({
          id: 'real-2',
          name: 'Finca Los Naranjos',
          area: 5.5,
          productivity: 60,
          certification: 'fair_trade',
        }),
      ])
    );

    renderMarketplace();

    expect((await screen.findAllByText('Finca El Cedro')).length).toBeGreaterThan(0);
    const header = screen.getByRole('banner');
    expect(within(header).getByText('2')).toBeInTheDocument();
    expect(within(header).getByText('15.5')).toBeInTheDocument();
    expect(within(header).getByText('70%')).toBeInTheDocument();
    expect(within(header).getByText('1')).toBeInTheDocument();
    expect(screen.queryByTestId('catalog-notice-demo')).not.toBeInTheDocument();
    expect(screen.queryByTestId('catalog-notice-saved')).not.toBeInTheDocument();
    expect(screen.queryByText(MOCK_PROPERTIES[0]!.name)).not.toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/v1/products');
  });
});

describe('MarketplacePrototype: carga y detalle', () => {
  it('mientras llega el catálogo muestra esqueletos y luego los datos', async () => {
    let release: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        })
    );

    renderMarketplace();

    expect(screen.getByText('Cargando mapa y propiedades')).toBeInTheDocument();
    expect(screen.queryByText('Finca El Cedro')).not.toBeInTheDocument();

    release(envelope([apiProduct()]));

    expect((await screen.findAllByText('Finca El Cedro')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Cargando mapa y propiedades')).not.toBeInTheDocument();
  });

  it('abre el detalle de una finca y lo cierra con Escape', async () => {
    fetchMock.mockImplementation(async () => envelope([apiProduct()]));
    renderMarketplace();

    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Ver Detalles y Fotos' }))[0]!
    );

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { name: 'Finca El Cedro' })
    ).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('una foto nueva guardada por el productor actualiza la tarjeta y la caché', async () => {
    const original = apiProduct({
      images: [{ publicId: 'agroconnect/foto-1', alt: 'Foto 1' }],
    });
    fetchMock.mockImplementationOnce(async () => envelope([original]));
    const client = renderMarketplace(producerAuth());
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Ver Detalles y Fotos' }))[0]!
    );
    const dialog = await screen.findByRole('dialog');
    expect(screen.queryByText('📷 2 fotos')).not.toBeInTheDocument();

    fetchMock.mockImplementationOnce(async () =>
      envelope({
        ...original,
        images: [
          ...(original.images ?? []),
          { publicId: 'agroconnect/nueva', alt: 'Foto nueva' },
        ],
      })
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simular subida' }));

    expect(await screen.findByText('📷 2 fotos')).toBeInTheDocument();
    const cached = client.getQueryData<Property[]>(queryKeys.products.list({}));
    expect(cached?.[0]?.images).toHaveLength(2);
    // El detalle sigue abierto con la propiedad actualizada.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('tras editar una finca, lo que el servidor devuelva después no queda tapado', async () => {
    const first = { publicId: 'agroconnect/foto-1', alt: 'Foto 1' };
    const second = { publicId: 'agroconnect/nueva', alt: 'Foto nueva' };
    const third = { publicId: 'agroconnect/otra', alt: 'Otra foto' };
    const original = apiProduct({ images: [first] });
    fetchMock.mockImplementationOnce(async () => envelope([original]));
    const client = renderMarketplace(producerAuth());
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Ver Detalles y Fotos' }))[0]!
    );
    const dialog = await screen.findByRole('dialog');

    fetchMock.mockImplementationOnce(async () =>
      envelope({ ...original, images: [first, second] })
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simular subida' }));
    expect(await screen.findByText('📷 2 fotos')).toBeInTheDocument();

    // Otra persona agrega una foto y el catálogo se vuelve a consultar: la edición
    // local ya vive en la caché y no debe quedar por encima de lo más nuevo.
    fetchMock.mockImplementationOnce(async () =>
      envelope([{ ...original, images: [first, second, third] }])
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.products.all });
    });

    expect(await screen.findByText('📷 3 fotos')).toBeInTheDocument();
    expect(screen.queryByText('📷 2 fotos')).not.toBeInTheDocument();
  });
});

describe('MarketplacePrototype: distribución por cultivo', () => {
  it('con datos reales cuenta las fincas de cada cultivo y marca el más frecuente', async () => {
    fetchMock.mockImplementation(async () =>
      envelope([
        apiProduct({ id: 'real-1', crop: 'coffee' }),
        apiProduct({ id: 'real-2', crop: 'coffee' }),
        apiProduct({ id: 'real-3', crop: 'banana' }),
      ])
    );

    renderMarketplace();

    const section = await findCropDistribution();
    expect(cropCard(section, 'Café')).toHaveTextContent('2 fincas');
    expect(cropCard(section, 'Café')).toHaveTextContent('⭐ Top');
    expect(cropCard(section, 'Banano')).toHaveTextContent('1 finca');
    expect(cropCard(section, 'Banano')).not.toHaveTextContent('Top');
    expect(within(section).queryByText('Cacao')).not.toBeInTheDocument();
  });

  it('en la sesión de demostración la calcula sobre el catálogo ficticio y marca los empates', async () => {
    renderMarketplace(createAuth({ status: 'authenticated', isDemo: true }));

    const section = await findCropDistribution();
    // Café y cacao tienen dos fincas cada uno en el catálogo ficticio.
    expect(cropCard(section, 'Café')).toHaveTextContent('2 fincas');
    expect(cropCard(section, 'Café')).toHaveTextContent('⭐ Top');
    expect(cropCard(section, 'Cacao')).toHaveTextContent('2 fincas');
    expect(cropCard(section, 'Cacao')).toHaveTextContent('⭐ Top');
    expect(cropCard(section, 'Arroz')).toHaveTextContent('1 finca');
    expect(cropCard(section, 'Arroz')).not.toHaveTextContent('Top');
  });
});

describe('MarketplacePrototype con el catálogo vacío', () => {
  it('muestra un estado vacío claro, sin instrucciones de desarrollo', async () => {
    fetchMock.mockImplementation(async () => envelope([]));

    renderMarketplace();

    expect(await screen.findByText('No hay propiedades registradas')).toBeInTheDocument();
    expect(screen.getByText(/Todavía no hay fincas publicadas/)).toBeInTheDocument();
    expect(screen.queryByText(/seed/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('catalog-notice-demo')).not.toBeInTheDocument();
  });
});

describe('MarketplacePrototype cuando la API falla', () => {
  it('fuera de la demo muestra el error con «Reintentar» y nunca el catálogo ficticio', async () => {
    fetchMock.mockImplementationOnce(async () => serviceUnavailable());

    renderMarketplace();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No pudimos cargar el catálogo');
    expect(screen.queryByText(MOCK_PROPERTIES[0]!.name)).not.toBeInTheDocument();
    expect(screen.queryByTestId('catalog-notice-demo')).not.toBeInTheDocument();
    expect(screen.queryByText(/893/)).not.toBeInTheDocument();

    fetchMock.mockImplementationOnce(async () => envelope([apiProduct()]));
    fireEvent.click(within(alert).getByRole('button', { name: 'Reintentar' }));

    expect((await screen.findAllByText('Finca El Cedro')).length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('con datos reales en caché los muestra marcados como guardados', async () => {
    fetchMock.mockImplementation(async () => serviceUnavailable());
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    // La consulta ya tenía una respuesta real, pero está vencida: se reintenta.
    client.setQueryData(queryKeys.products.list({}), [savedProperty()], {
      updatedAt: Date.now() - 120_000,
    });

    renderMarketplace(createAuth(), client);

    const notice = await screen.findByTestId('catalog-notice-saved');
    expect(notice).toHaveTextContent('datos guardados');
    expect(
      within(notice).getByRole('button', { name: 'Reintentar' })
    ).toBeInTheDocument();
    expect((await screen.findAllByText('Finca Guardada')).length).toBeGreaterThan(0);
    // Las cifras salen de los datos reales guardados, no del catálogo ficticio.
    expect(within(screen.getByRole('banner')).getByText('7.0')).toBeInTheDocument();
    expect(screen.queryByTestId('catalog-notice-demo')).not.toBeInTheDocument();
    expect(screen.queryByText(MOCK_PROPERTIES[0]!.name)).not.toBeInTheDocument();
  });
});

describe('MarketplacePrototype sin conexión', () => {
  it('con datos en la caché los muestra marcados como guardados', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    client.setQueryData(queryKeys.products.list({}), [savedProperty()]);

    renderMarketplace(createAuth(), client);

    expect(await screen.findByTestId('catalog-notice-saved')).toHaveTextContent(
      'datos guardados'
    );
    expect((await screen.findAllByText('Finca Guardada')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('catalog-notice-demo')).not.toBeInTheDocument();
  });

  it('sin datos guardados lo dice en lugar de mostrar un error genérico', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fetchMock.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });

    renderMarketplace();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Sin conexión y sin datos guardados');
    expect(screen.queryByTestId('catalog-notice-demo')).not.toBeInTheDocument();
  });
});

describe('MarketplacePrototype en la sesión de demostración', () => {
  it('muestra el catálogo ficticio con aviso fijo, sin cifras y sin consultar la API', async () => {
    renderMarketplace(createAuth({ status: 'authenticated', isDemo: true }));

    const notice = await screen.findByTestId('catalog-notice-demo');
    expect(notice).toHaveTextContent('Datos de demostración, no son reales.');
    expect((await screen.findAllByText(MOCK_PROPERTIES[0]!.name)).length).toBeGreaterThan(
      0
    );

    // Los KPIs nunca se calculan con datos ficticios.
    const header = screen.getByRole('banner');
    expect(within(header).getAllByText('No disponible')).toHaveLength(4);
    expect(within(header).queryByText(/893/)).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('el indicador de desarrollo VITE_ENABLE_DEMO_DATA activa el catálogo ficticio', async () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_ENABLE_DEMO_DATA', 'true');

    renderMarketplace();

    expect(await screen.findByTestId('catalog-notice-demo')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('el indicador se ignora en producción: se consulta la API y no hay demo', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_ENABLE_DEMO_DATA', 'true');
    fetchMock.mockImplementation(async () => envelope([apiProduct()]));

    renderMarketplace();

    expect((await screen.findAllByText('Finca El Cedro')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('catalog-notice-demo')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('MarketplacePrototype: edición con el catálogo de demostración', () => {
  it('la foto nueva se superpone a la finca ficticia, que no vive en la caché de consultas', async () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_ENABLE_DEMO_DATA', 'true');
    const demoProperty = MOCK_PROPERTIES[0]!;
    renderMarketplace(producerAuth());
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Ver Detalles y Fotos' }))[0]!
    );
    const dialog = await screen.findByRole('dialog');
    expect(screen.queryByText('📷 3 fotos')).not.toBeInTheDocument();

    fetchMock.mockImplementationOnce(async () =>
      envelope(
        apiProduct({
          id: demoProperty.id,
          name: demoProperty.name,
          images: [
            { publicId: 'agroconnect/uno', alt: 'Uno' },
            { publicId: 'agroconnect/dos', alt: 'Dos' },
            { publicId: 'agroconnect/tres', alt: 'Tres' },
          ],
        })
      )
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simular subida' }));

    expect(await screen.findByText('📷 3 fotos')).toBeInTheDocument();
    expect(screen.getByTestId('catalog-notice-demo')).toBeInTheDocument();
  });
});

describe('MarketplacePrototype: dibujo de parcelas', () => {
  it('no ofrece dibujar parcelas con datos reales: POST /plots aún no está conectado', async () => {
    fetchMock.mockImplementation(async () => envelope([apiProduct()]));

    renderMarketplace();

    expect((await screen.findAllByText('Finca El Cedro')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Zonas Productivas/ })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Dibujar Parcelas/ })
    ).not.toBeInTheDocument();
  });

  it('en la sesión de demostración lo ofrece y se puede apagar', async () => {
    renderMarketplace(createAuth({ status: 'authenticated', isDemo: true }));

    const toggle = await screen.findByRole('button', { name: /Dibujar Parcelas ON/ });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(toggle);

    expect(screen.getByRole('button', { name: /Dibujar Parcelas OFF/ })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });
});
