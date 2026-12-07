import type { PrismaClient } from '../../../src/generated/prisma/client';
import { PrismaExpiredTokenPurger } from '../../../src/modules/identity/infrastructure/repositories/PrismaExpiredTokenPurger';

/**
 * El schema se interpola entre comillas en el SQL de la purga (los
 * identificadores no admiten parámetros), así que se valida al construir.
 * El comportamiento contra la base está en
 * `tests/integration/purgeExpiredTokens.e2e.test.ts`.
 */
describe('PrismaExpiredTokenPurger: validación del schema', () => {
  const prisma = {} as PrismaClient;

  it.each(['public', 'agroconnect', '_privado', 'Esquema_1', 'a'.repeat(63)])(
    'acepta el schema %p',
    (schema) => {
      expect(() => new PrismaExpiredTokenPurger(prisma, schema)).not.toThrow();
    },
  );

  it('usa public cuando no se informa schema', () => {
    expect(() => new PrismaExpiredTokenPurger(prisma)).not.toThrow();
  });

  it.each(['', '1abc', 'a-b', 'a b', 'a"b', 'public; DROP TABLE users', 'a'.repeat(64), 'ñandú'])(
    'rechaza el schema %p antes de armar cualquier SQL',
    (schema) => {
      expect(() => new PrismaExpiredTokenPurger(prisma, schema)).toThrow(
        'El schema de la base de datos no es un identificador válido',
      );
    },
  );
});
