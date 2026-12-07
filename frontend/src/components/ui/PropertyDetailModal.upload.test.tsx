// @vitest-environment jsdom
import type { Product } from '@agroconnect/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../../auth/context/authContext';
import type { PublicUser, RoleName } from '../../auth/types';
import type { Property, PropertyImage } from '../../types/property';

const newImage = vi.hoisted((): PropertyImage => ({
  publicId: 'agroconnect/properties/nueva',
  alt: 'Foto nueva',
}));

// La subida real a Cloudinary necesita decodificar imágenes y XHR, algo que
// jsdom no hace: se sustituye solo el selector de archivos. El guardado en el
// producto (PATCH) sí es real, con `fetch` simulado en la frontera.
vi.mock('./ImageUpload', () => ({
  ImageUpload: ({
    onImagesUploaded,
    maxFiles,
  }: {
    onImagesUploaded?: (images: PropertyImage[]) => void;
    maxFiles?: number;
  }) => (
    <div>
      <p>Cupos: {maxFiles}</p>
      <button type="button" onClick={() => onImagesUploaded?.([newImage])}>
        Simular subida
      </button>
      <button
        type="button"
        onClick={() => onImagesUploaded?.([newImage, newImage, newImage])}
      >
        Simular subida de tres
      </button>
    </div>
  ),
}));

import { PropertyDetailModal } from './PropertyDetailModal';

const fetchMock = vi.fn<typeof fetch>();

function image(index: number): PropertyImage {
  return { publicId: `agroconnect/properties/foto-${index}`, alt: `Foto ${index}` };
}

function property(overrides: Partial<Property> = {}): Property {
  return {
    id: 'prop-1',
    name: 'Finca La Esperanza',
    owner: 'Carlos Martínez',
    description: 'Finca cafetera de montaña',
    department: 'Cundinamarca',
    municipality: 'La Mesa',
    crop: 'coffee',
    area: 50,
    productivity: 85,
    certification: 'organic',
    lat: 4.62,
    lng: -74.06,
    contact: '+57 300 000 00 00',
    images: [],
    ...overrides,
  };
}

function productResponse(images: PropertyImage[]): Response {
  const product: Product = {
    id: 'prop-1',
    name: 'Finca La Esperanza',
    owner: 'Carlos Martínez',
    department: 'Cundinamarca',
    municipality: 'La Mesa',
    crop: 'coffee',
    area: 50,
    productivity: 85,
    moderationStatus: 'pending',
    lat: 4.62,
    lng: -74.06,
    images,
    coordinates: [],
  };
  return new Response(JSON.stringify({ success: true, data: product, message: 'ok' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function failure(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ success: false, error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function user(rol: RoleName): PublicUser {
  return {
    id: 'usuario-1',
    nombre: 'Productor de prueba',
    correo: 'productor@example.com',
    rol,
    estado: 'ACTIVO',
    verificado: true,
    fechaRegistro: '2026-01-01T00:00:00.000Z',
  };
}

function renderModal(prop: Property, onPropertyUpdated = vi.fn()) {
  const auth: AuthContextValue = {
    status: 'authenticated',
    restored: false,
    isDemo: false,
    usuario: user('productor'),
    login: vi.fn(async () => undefined),
    register: vi.fn(async () => undefined),
    loginDemo: vi.fn(),
    logout: vi.fn(async () => undefined),
  };
  render(
    <AuthContext.Provider value={auth}>
      <PropertyDetailModal
        property={prop}
        onClose={vi.fn()}
        onPropertyUpdated={onPropertyUpdated}
      />
    </AuthContext.Provider>
  );
  return { onPropertyUpdated };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  // La galería de imágenes usa estas dos APIs del navegador que jsdom no trae.
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PropertyDetailModal: guardado de fotos', () => {
  it('guarda la foto subida en el producto y avisa a la pantalla', async () => {
    const existing = [image(1)];
    let release: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        })
    );
    const { onPropertyUpdated } = renderModal(property({ images: existing }));

    fireEvent.click(screen.getByRole('button', { name: 'Simular subida' }));

    expect(
      await screen.findByText(/Guardando imágenes en el producto/)
    ).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toContain('/api/v1/products/prop-1');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(String(init?.body))).toEqual({ images: [...existing, newImage] });

    release(productResponse([...existing, newImage]));

    await waitFor(() => expect(onPropertyUpdated).toHaveBeenCalledTimes(1));
    expect(onPropertyUpdated.mock.calls[0]?.[0]).toMatchObject({
      id: 'prop-1',
      images: [...existing, newImage],
    });
    await waitFor(() =>
      expect(
        screen.queryByText(/Guardando imágenes en el producto/)
      ).not.toBeInTheDocument()
    );
  });

  it('rechaza pasar de 6 imágenes sin llamar al API', async () => {
    const existing = [1, 2, 3, 4, 5].map(image);
    renderModal(property({ images: existing }));

    fireEvent.click(screen.getByRole('button', { name: 'Simular subida de tres' }));

    expect(await screen.findByTestId('modal-images-error')).toHaveTextContent(
      'Solo puedes tener 6 imágenes por producto'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('muestra el mensaje del servidor si el producto no se puede modificar', async () => {
    fetchMock.mockImplementation(async () =>
      failure(403, 'FORBIDDEN', 'Solo el propietario puede editar este producto')
    );
    const { onPropertyUpdated } = renderModal(property());

    fireEvent.click(screen.getByRole('button', { name: 'Simular subida' }));

    expect(await screen.findByTestId('modal-images-error')).toHaveTextContent(
      'Solo el propietario puede editar este producto'
    );
    expect(onPropertyUpdated).not.toHaveBeenCalled();
  });

  it('con 6 imágenes ya no ofrece subir más', () => {
    renderModal(property({ images: [1, 2, 3, 4, 5, 6].map(image) }));

    expect(
      screen.getByText('Este producto ya tiene el máximo de 6 imágenes.')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Simular subida' })
    ).not.toBeInTheDocument();
  });

  it('calcula los cupos que quedan', () => {
    renderModal(property({ images: [image(1), image(2)] }));

    expect(screen.getByText('Cupos: 4')).toBeInTheDocument();
  });
});

describe('PropertyDetailModal: detalle', () => {
  it('titula la galería según el género de la palabra inicial del nombre', () => {
    renderModal(property({ name: 'Terreno El Sol' }));
    expect(
      screen.getByRole('heading', { name: /Galería del Terreno/ })
    ).toBeInTheDocument();

    cleanup();
    renderModal(property({ name: 'Finca La Esperanza' }));
    expect(
      screen.getByRole('heading', { name: /Galería de la Finca/ })
    ).toBeInTheDocument();
  });

  it('indica «Sin Certificación» cuando no hay y la certificación cuando sí', () => {
    renderModal(property({ certification: undefined }));
    expect(screen.getByText(/Sin Certificación/)).toBeInTheDocument();

    cleanup();
    renderModal(property({ certification: 'fair_trade' }));
    expect(screen.getByText(/Comercio Justo/)).toBeInTheDocument();
  });

  it.each([
    [85, 'text-green-700'],
    [55, 'text-yellow-700'],
    [20, 'text-red-600'],
  ])('colorea la productividad %i%% con %s', (productivity, expectedClass) => {
    renderModal(property({ productivity }));

    expect(screen.getByText(`📈 ${productivity}%`).className).toContain(expectedClass);
  });

  it('bloquea el scroll de la página mientras está abierto y restaura el valor previo al cerrar', () => {
    renderModal(property());
    expect(document.body.style.overflow).toBe('hidden');

    cleanup();
    expect(document.body.style.overflow).toBe('');
  });
});
