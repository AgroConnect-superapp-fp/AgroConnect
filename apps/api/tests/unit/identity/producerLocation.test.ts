import { InMemoryUserRepository } from '../../fakes/InMemoryUserRepository';
import { FakePasswordHasher } from '../../fakes/FakePasswordHasher';
import { RegisterUserUseCase } from '../../../src/modules/identity/application/use-cases/RegisterUserUseCase';
import { UpdateProfileUseCase } from '../../../src/modules/identity/application/use-cases/UpdateProfileUseCase';
import type { RegisterUserInput } from '../../../src/modules/identity/application/dtos/authDtos';
import { ProducerProfile } from '../../../src/modules/identity/domain/entities/ProducerProfile';
import { InvalidDataError } from '../../../src/modules/identity/domain/errors/AuthErrors';

/**
 * E6: la finca del productor debe estar en Colombia. El contrato Zod sigue
 * admitiendo ±90/±180, así que la regla se aplica en el dominio y responde 422
 * ANTES de llegar a la base (que la repite con un CHECK).
 */
const farm = (overrides: Partial<NonNullable<RegisterUserInput['finca']>> = {}) => ({
  nombre: 'El Mirador',
  municipio: 'Salento',
  vereda: 'Boquía',
  latitud: 4.6371,
  longitud: -75.5703,
  ...overrides,
});

const producerInput = (finca: RegisterUserInput['finca']): RegisterUserInput => ({
  nombre: 'María Fernanda López',
  documento: '1098765432',
  correo: 'maria.lopez@example.com',
  celular: '3105557788',
  password: 'Agro2026*',
  rol: 'productor',
  finca,
  aceptaTratamientoDatos: true,
});

describe('ProducerProfile: ubicación de la finca', () => {
  const create = (latitude?: number, longitude?: number) =>
    ProducerProfile.create({
      id: 'profile',
      userId: 'user',
      farmName: 'El Mirador',
      municipality: 'Salento',
      village: 'Boquía',
      latitude,
      longitude,
    });

  it('acepta una finca sin coordenadas', () => {
    expect(() => create(undefined, undefined)).not.toThrow();
  });

  it.each([
    [4.6371, -75.5703],
    [-4.2, -79],
    [13.3, -66.8],
  ])('acepta la finca en (%p, %p)', (latitude, longitude) => {
    expect(create(latitude, longitude)).toBeInstanceOf(ProducerProfile);
  });

  it.each([
    ['París', 48.85, 2.35],
    ['Buenos Aires', -34.6, -58.4],
    ['apenas al norte de la caja', 13.3001, -70],
    ['apenas al este de la caja', 4, -66.79],
  ])('rechaza %s con un 422 que nombra a Colombia', (_name, latitude, longitude) => {
    let caught: unknown;
    try {
      create(latitude, longitude);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(InvalidDataError);
    expect(caught).toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 422,
      message: expect.stringContaining('dentro de Colombia'),
    });
  });

  it.each([
    ['solo latitud', 4.6, undefined],
    ['solo longitud', undefined, -75.5],
    ['fuera del rango mundial', 95, -75.5],
    ['longitud fuera del rango mundial', 4.6, -190],
  ])('rechaza coordenadas no válidas: %s', (_name, latitude, longitude) => {
    expect(() => create(latitude, longitude)).toThrow('Las coordenadas de la finca no son válidas');
  });
});

describe('RegisterUserUseCase: la finca fuera de Colombia no llega a la base', () => {
  const buildSut = () => {
    const repository = new InMemoryUserRepository();
    return { repository, register: new RegisterUserUseCase(repository, new FakePasswordHasher()) };
  };

  it('rechaza una finca en París con 422 y no crea el usuario', async () => {
    const sut = buildSut();
    const registerSpy = jest.spyOn(sut.repository, 'register');

    await expect(
      sut.register.execute(producerInput(farm({ latitud: 48.85, longitud: 2.35 }))),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });

    expect(registerSpy).not.toHaveBeenCalled();
    expect(sut.repository.users).toHaveLength(0);
  });

  it('registra la finca en Colombia y la finca sin coordenadas', async () => {
    const sut = buildSut();

    await expect(sut.register.execute(producerInput(farm()))).resolves.toBeDefined();
    await expect(
      sut.register.execute({
        ...producerInput(farm({ latitud: undefined, longitud: undefined })),
        documento: '1098765433',
        correo: 'otra@example.com',
        celular: '3105557789',
      }),
    ).resolves.toBeDefined();

    expect(sut.repository.users).toHaveLength(2);
  });

  it('no valida finca para los roles que no la usan', async () => {
    const sut = buildSut();

    await expect(
      sut.register.execute({
        ...producerInput(undefined),
        rol: 'comprador_b2c',
        finca: farm({ latitud: 48.85, longitud: 2.35 }),
      }),
    ).resolves.toBeDefined();
  });
});

describe('UpdateProfileUseCase: la finca fuera de Colombia no llega a la base', () => {
  const buildSut = () => {
    const repository = new InMemoryUserRepository();
    const user = repository.seedUser({ email: 'productor-colombia@example.com' });
    repository.producerProfiles.set(user.id, {
      farmName: 'El Mirador',
      municipality: 'Salento',
      village: 'Boquía',
      latitude: 4.6371,
      longitude: -75.5703,
    });
    return { repository, user, update: new UpdateProfileUseCase(repository) };
  };

  it('rechaza mover la finca fuera de Colombia', async () => {
    const sut = buildSut();

    await expect(
      sut.update.execute(
        { id: sut.user.id, role: 'productor' },
        { producer: { latitude: 48.85, longitude: 2.35 } },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });

    expect(sut.repository.producerProfiles.get(sut.user.id)).toMatchObject({
      latitude: 4.6371,
      longitude: -75.5703,
    });
  });

  it('una finca antigua fuera de Colombia obliga a corregir las coordenadas al editarla', async () => {
    const sut = buildSut();
    sut.repository.producerProfiles.set(sut.user.id, {
      farmName: 'Finca antigua',
      municipality: 'Madrid',
      village: 'Centro',
      latitude: 40.4,
      longitude: -3.7,
    });

    await expect(
      sut.update.execute(
        { id: sut.user.id, role: 'productor' },
        { producer: { farmName: 'Finca renombrada' } },
      ),
    ).rejects.toMatchObject({ statusCode: 422 });

    const fixed = await sut.update.execute(
      { id: sut.user.id, role: 'productor' },
      { producer: { farmName: 'Finca renombrada', latitude: 4.64, longitude: -75.57 } },
    );
    expect(fixed.producer).toMatchObject({ farmName: 'Finca renombrada', latitude: 4.64 });
  });
});
