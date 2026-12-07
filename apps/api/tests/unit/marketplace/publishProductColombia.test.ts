import { PublishProductUseCase } from '../../../src/modules/marketplace/application/use-cases/PublishProductUseCase';
import { InMemoryProductRepository } from '../../fakes/InMemoryProductRepository';

/**
 * E6: el producto debe estar en Colombia. El contrato admite ±90/±180; la regla
 * se aplica aquí (422) antes de llegar a la base, que la repite con un CHECK.
 */
describe('PublishProductUseCase: ubicación del producto', () => {
  const actor = { id: 'user-productor-1', fullName: 'María Productora', role: 'productor' };
  const command = {
    name: 'Café del Quindío',
    department: 'Quindío',
    municipality: 'Salento',
    crop: 'coffee' as const,
    area: 10,
    productivity: 90,
    lat: 4.5339,
    lng: -75.6811,
    images: [],
    coordinates: [],
  };

  const buildSut = () => {
    const repository = new InMemoryProductRepository();
    return { repository, useCase: new PublishProductUseCase(repository) };
  };

  it.each([
    ['Madrid', 40.4, -3.7],
    ['Buenos Aires', -34.6, -58.4],
    ['apenas al norte de la caja', 13.3001, -70],
    ['latitud y longitud intercambiadas', -75.6811, 4.5339],
  ])('rechaza %s con un 422 y no crea el producto', async (_name, lat, lng) => {
    const sut = buildSut();

    await expect(sut.useCase.execute(actor, { ...command, lat, lng })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 422,
      message: 'Las coordenadas del producto deben estar dentro de Colombia',
    });
    expect(sut.repository.products).toHaveLength(0);
  });

  it.each([
    [-4.2, -79],
    [13.3, -66.8],
  ])('acepta los bordes de la caja (%p, %p)', async (lat, lng) => {
    const sut = buildSut();

    await expect(sut.useCase.execute(actor, { ...command, lat, lng })).resolves.toBeDefined();
    expect(sut.repository.products).toHaveLength(1);
  });

  it('sigue rechazando coordenadas fuera del rango mundial con el mensaje anterior', async () => {
    const sut = buildSut();

    await expect(sut.useCase.execute(actor, { ...command, lat: 95 })).rejects.toMatchObject({
      statusCode: 422,
      message: 'Coordenadas inválidas',
    });
  });
});
