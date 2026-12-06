import { InMemoryUserRepository } from '../../fakes/InMemoryUserRepository';
import { FakePasswordHasher } from '../../fakes/FakePasswordHasher';
import { RegisterUserUseCase } from '../../../src/modules/identity/application/use-cases/RegisterUserUseCase';
import type { RegisterUserInput } from '../../../src/modules/identity/application/dtos/authDtos';
import {
  CONSENT_VERSION_UNRECORDED,
  DATA_CONSENT_VERSION,
} from '../../../src/modules/identity/domain/consent';

/** B12: el caso de uso de registro envía al repositorio la versión vigente del consentimiento. */
const input: RegisterUserInput = {
  nombre: 'María Fernanda López',
  documento: '1098765432',
  correo: 'maria.lopez@example.com',
  celular: '3105557788',
  password: 'Agro2026*',
  rol: 'comprador_b2c',
  aceptaTratamientoDatos: true,
};

describe('consentimiento de tratamiento de datos', () => {
  it('el registro envía la versión vigente del texto aceptado', async () => {
    const repository = new InMemoryUserRepository();
    const register = jest.spyOn(repository, 'register');

    await new RegisterUserUseCase(repository, new FakePasswordHasher()).execute(input);

    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]?.[0].user).toMatchObject({
      acceptsDataProcessing: true,
      consentVersion: DATA_CONSENT_VERSION,
    });
  });

  it('sin autorización no se registra nada', async () => {
    const repository = new InMemoryUserRepository();
    const register = jest.spyOn(repository, 'register');

    await expect(
      new RegisterUserUseCase(repository, new FakePasswordHasher()).execute({
        ...input,
        aceptaTratamientoDatos: false,
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(register).not.toHaveBeenCalled();
  });

  it('la versión vigente no se confunde con la de las cuentas sin registro', () => {
    expect(DATA_CONSENT_VERSION).toBe('v1');
    expect(CONSENT_VERSION_UNRECORDED).toBe('v0-sin-registro');
    expect(DATA_CONSENT_VERSION).not.toBe(CONSENT_VERSION_UNRECORDED);
  });
});
