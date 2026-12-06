import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@agroconnect/contracts';

vi.mock('./apiClient', () => ({
  apiRequest: vi.fn(),
}));
vi.mock('../utils/devLog', () => ({ devLog: vi.fn() }));

import { devLog } from '../utils/devLog';
import { apiRequest } from './apiClient';
import {
  fetchPendingProducts,
  fetchProducts,
  moderateProduct,
  publishProduct,
  searchProducts,
} from './productsApi';

const mockedRequest = vi.mocked(apiRequest);

const product: Product = {
  id: 'product-1',
  name: 'Finca La Esperanza',
  owner: 'Carlos Martínez',
  department: 'Cundinamarca',
  municipality: 'La Mesa',
  crop: 'coffee',
  area: 50,
  productivity: 85,
  certification: 'organic',
  moderationStatus: 'approved',
  lat: 4.6249,
  lng: -74.0679,
  images: [{ publicId: 'cld-sample-4', alt: 'Café' }],
  coordinates: [
    [4.62, -74.06],
    [4.63, -74.05],
  ],
  description: 'Finca cafetera',
  contact: '+57 300 000 00 00',
};

describe('productsApi', () => {
  beforeEach(() => {
    mockedRequest.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('mapea el contrato de la API al modelo Property del frontend', async () => {
    mockedRequest.mockResolvedValue([product]);

    const properties = await fetchProducts();

    expect(mockedRequest).toHaveBeenCalledWith(
      '/api/v1/products?limit=100&offset=0',
      {},
      5_000
    );
    expect(properties).toEqual([
      expect.objectContaining({
        id: 'product-1',
        name: 'Finca La Esperanza',
        crop: 'coffee',
        area: 50,
        certification: 'organic',
        images: [{ publicId: 'cld-sample-4', alt: 'Café' }],
      }),
    ]);
  });

  it('envía búsqueda y filtros codificados en la query', async () => {
    mockedRequest.mockResolvedValue([]);

    await searchProducts('café del Quindío');

    expect(mockedRequest).toHaveBeenCalledWith(
      expect.stringContaining('search=caf%C3%A9+del+Quind%C3%ADo'),
      {},
      5_000
    );
  });

  it('registra el fallo y lo propaga para que la UI muestre el estado de error', async () => {
    const failure = new Error('backend down');
    mockedRequest.mockRejectedValue(failure);

    await expect(fetchProducts()).rejects.toThrow('backend down');
    expect(devLog).toHaveBeenCalledWith(expect.stringContaining('Products API'), failure);
  });
});

describe('moderación de productos', () => {
  it('lista pendientes y envía la decisión administrativa', async () => {
    mockedRequest.mockResolvedValueOnce([product]).mockResolvedValueOnce({
      ...product,
      moderationStatus: 'approved',
    });

    await expect(fetchPendingProducts()).resolves.toEqual([product]);
    expect(mockedRequest).toHaveBeenNthCalledWith(
      1,
      '/api/v1/products/pending?limit=100',
      {},
      15_000
    );

    await expect(moderateProduct(product.id, 'approved')).resolves.toMatchObject({
      moderationStatus: 'approved',
    });
    expect(mockedRequest).toHaveBeenNthCalledWith(
      2,
      `/api/v1/products/${product.id}/moderation`,
      { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) },
      15_000
    );
  });
});

describe('publishProduct', () => {
  it('envía el contrato por POST y mapea la respuesta', async () => {
    mockedRequest.mockResolvedValue(product);
    const payload = {
      name: 'Finca La Esperanza',
      department: 'Cundinamarca',
      municipality: 'La Mesa',
      crop: 'coffee' as const,
      area: 50,
      productivity: 85,
      certification: 'organic' as const,
      lat: 4.6249,
      lng: -74.0679,
      images: [],
      coordinates: [],
    };

    const published = await publishProduct(payload);

    expect(mockedRequest).toHaveBeenCalledWith(
      '/api/v1/products',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      15_000
    );
    expect(published).toEqual(
      expect.objectContaining({ id: 'product-1', name: 'Finca La Esperanza' })
    );
  });
});
