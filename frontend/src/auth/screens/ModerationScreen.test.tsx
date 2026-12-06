// @vitest-environment jsdom
import type { Product } from '@agroconnect/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../context/authContext';
import type { PublicUser, RoleName } from '../types';
import { ModerationScreen } from './ModerationScreen';

const fetchMock = vi.fn<typeof fetch>();

function pendingProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'p1',
    name: 'Finca El Cedro',
    owner: 'Marta Gómez',
    department: 'Quindío',
    municipality: 'Salento',
    crop: 'coffee',
    area: 10,
    productivity: 80,
    moderationStatus: 'pending',
    lat: 4.63,
    lng: -75.57,
    images: [],
    coordinates: [],
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, message: 'ok' }), {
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
    nombre: 'Administradora',
    correo: 'admin@example.com',
    rol,
    estado: 'ACTIVO',
    verificado: true,
    fechaRegistro: '2026-01-01T00:00:00.000Z',
  };
}

function renderModeration(rol: RoleName = 'administrador') {
  const onBack = vi.fn();
  const auth: AuthContextValue = {
    status: 'authenticated',
    restored: false,
    isDemo: false,
    usuario: user(rol),
    login: vi.fn(async () => undefined),
    register: vi.fn(async () => undefined),
    loginDemo: vi.fn(),
    logout: vi.fn(async () => undefined),
  };
  render(
    <AuthContext.Provider value={auth}>
      <ModerationScreen onBack={onBack} />
    </AuthContext.Provider>
  );
  return { onBack };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ModerationScreen: acceso', () => {
  it('un usuario que no es administrador ve el aviso y no consulta la API', () => {
    const { onBack } = renderModeration('productor');

    expect(
      screen.getByText('Solo un administrador puede moderar publicaciones.')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Volver al panel' }));

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('ModerationScreen: cola de pendientes', () => {
  it('lista los productos pendientes con su cuenta en el subtítulo', async () => {
    fetchMock.mockImplementation(async () =>
      envelope([
        pendingProduct(),
        pendingProduct({ id: 'p2', name: 'Finca Los Naranjos' }),
      ])
    );

    renderModeration();

    expect(await screen.findByTestId('moderation-item-p1')).toHaveTextContent(
      'Finca El Cedro'
    );
    expect(screen.getByTestId('moderation-item-p2')).toBeInTheDocument();
    expect(screen.getByText('2 pendientes de revisión')).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/v1/products/pending');
  });

  it('muestra la foto del producto, su cultivo, el área y la fecha de publicación', async () => {
    fetchMock.mockImplementation(async () =>
      envelope([
        pendingProduct({
          images: [{ publicId: 'agroconnect/foto-1', alt: 'Cafetal al amanecer' }],
        }),
      ])
    );

    renderModeration();

    const item = await screen.findByTestId('moderation-item-p1');
    const photo = within(item).getByRole('img', { name: 'Cafetal al amanecer' });
    expect(photo.getAttribute('src')).toContain('agroconnect/foto-1');
    expect(item).toHaveTextContent('Marta Gómez · Salento, Quindío');
    expect(item).toHaveTextContent('Café · 10 ha · productividad 80%');
    expect(item).toHaveTextContent(
      new Date('2026-12-01T10:00:00.000Z').toLocaleDateString('es-CO')
    );
  });

  it('sin foto ni fecha muestra el marcador y no inventa datos; un cultivo desconocido va tal cual', async () => {
    fetchMock.mockImplementation(async () =>
      envelope([
        pendingProduct({
          createdAt: undefined,
          crop: 'quinoa' as Product['crop'],
          images: [],
        }),
      ])
    );

    renderModeration();

    const item = await screen.findByTestId('moderation-item-p1');
    expect(within(item).queryByRole('img')).not.toBeInTheDocument();
    expect(item).toHaveTextContent('quinoa · 10 ha · productividad 80%');
    expect(item).not.toHaveTextContent('/');
  });

  it('con la cola vacía lo dice', async () => {
    fetchMock.mockImplementation(async () => envelope([]));

    renderModeration();

    expect(await screen.findByTestId('moderation-empty')).toHaveTextContent(
      'No hay publicaciones pendientes'
    );
    expect(screen.getByText('0 pendientes de revisión')).toBeInTheDocument();
  });

  it('aprueba un producto: lo saca de la cola y lo confirma', async () => {
    fetchMock.mockImplementationOnce(async () => envelope([pendingProduct()]));
    renderModeration();
    const approve = await screen.findByTestId('moderation-approve-p1');

    fetchMock.mockImplementationOnce(async () =>
      envelope(pendingProduct({ moderationStatus: 'approved' }))
    );
    fireEvent.click(approve);

    expect(await screen.findByTestId('moderation-success')).toHaveTextContent(
      '"Finca El Cedro" fue aprobado.'
    );
    expect(screen.queryByTestId('moderation-item-p1')).not.toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[1] ?? [];
    expect(String(url)).toContain('/api/v1/products/p1/moderation');
    expect(init?.method).toBe('PATCH');
    expect(init?.body).toBe(JSON.stringify({ status: 'approved' }));
  });

  it('rechaza un producto', async () => {
    fetchMock.mockImplementationOnce(async () => envelope([pendingProduct()]));
    renderModeration();
    const reject = await screen.findByTestId('moderation-reject-p1');

    fetchMock.mockImplementationOnce(async () =>
      envelope(pendingProduct({ moderationStatus: 'rejected' }))
    );
    fireEvent.click(reject);

    expect(await screen.findByTestId('moderation-success')).toHaveTextContent(
      'fue rechazado.'
    );
  });

  it('si la moderación falla muestra el mensaje del servidor y conserva el producto', async () => {
    fetchMock.mockImplementationOnce(async () => envelope([pendingProduct()]));
    renderModeration();
    const approve = await screen.findByTestId('moderation-approve-p1');

    fetchMock.mockImplementationOnce(async () =>
      failure(403, 'FORBIDDEN', 'No tienes permiso para moderar')
    );
    fireEvent.click(approve);

    expect(await screen.findByTestId('moderation-error')).toHaveTextContent(
      'No tienes permiso para moderar'
    );
    expect(screen.getByTestId('moderation-item-p1')).toBeInTheDocument();
  });
});

describe('ModerationScreen: error al cargar', () => {
  it('ofrece «Reintentar» (48 px) y recarga la cola al pulsarlo', async () => {
    fetchMock.mockImplementationOnce(async () =>
      failure(503, 'SERVICE_UNAVAILABLE', 'Servicio no disponible')
    );
    renderModeration();

    const alert = await screen.findByTestId('moderation-error');
    expect(alert).toHaveTextContent('Servicio no disponible');
    const retry = within(alert).getByRole('button', { name: 'Reintentar' });
    // SPEC §3: objetivos táctiles de 48 px (antes min-h-10).
    expect(retry.className).toContain('min-h-12');
    expect(retry.className).not.toContain('min-h-10');

    fetchMock.mockImplementationOnce(async () => envelope([pendingProduct()]));
    fireEvent.click(retry);

    expect(await screen.findByTestId('moderation-item-p1')).toBeInTheDocument();
    expect(screen.queryByTestId('moderation-error')).not.toBeInTheDocument();
  });
});
