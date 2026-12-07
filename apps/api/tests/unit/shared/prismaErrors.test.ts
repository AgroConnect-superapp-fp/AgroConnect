import { DatabaseError } from 'pg';
import { isDatabaseUnavailable } from '../../../src/shared/infrastructure/prismaErrors';

/**
 * Formas de error capturadas de las librerías reales (pg 8.23, Prisma 7.10 con
 * `@prisma/adapter-pg`, nodemailer 10.6); las pruebas de integración con
 * errores reales viven en `tests/integration/databaseErrors.e2e.test.ts`.
 */
function socketError(code: string, syscall: string, message: string): Error {
  return Object.assign(new Error(message), { errno: -111, code, syscall });
}

function databaseError(code: string, message: string): DatabaseError {
  const error = new DatabaseError(message, message.length, 'error');
  error.code = code;
  return error;
}

describe('isDatabaseUnavailable (C5)', () => {
  describe('errores de Prisma', () => {
    it.each(['P1001', 'P1002', 'P1008', 'P1017', 'P2021', 'P2022'])(
      'reconoce el código %s',
      (code) => {
        expect(isDatabaseUnavailable({ code, message: 'cualquier texto' })).toBe(true);
      },
    );

    it.each([
      ['DatabaseNotReachable', true],
      ['SocketTimeout', true],
      ['ConnectionClosed', true],
      ['postgres', false],
      ['UniqueConstraintViolation', false],
    ])('en SQL crudo (P2010) la causa %s %s es indisponibilidad', (kind, esperado) => {
      const error = {
        code: 'P2010',
        message: 'Raw query failed',
        meta: { driverAdapterError: { name: 'DriverAdapterError', cause: { kind } } },
      };

      expect(isDatabaseUnavailable(error)).toBe(esperado);
    });

    it.each([
      ['sin meta', { code: 'P2010', message: 'Raw query failed' }],
      ['con meta vacío', { code: 'P2010', message: 'x', meta: {} }],
      ['con una causa sin tipo', { code: 'P2010', message: 'x', meta: { driverAdapterError: {} } }],
      [
        'con un tipo que no es texto',
        { code: 'P2010', message: 'x', meta: { driverAdapterError: { cause: { kind: 7 } } } },
      ],
    ])('P2010 %s no es indisponibilidad', (_caso, error) => {
      expect(isDatabaseUnavailable(error)).toBe(false);
    });

    it.each(['P2002', 'P2025', 'P2003'])('el código %s no es indisponibilidad', (code) => {
      expect(isDatabaseUnavailable({ code, message: "Can't reach database server" })).toBe(false);
    });
  });

  describe('errores del driver pg', () => {
    it.each([
      ['ECONNREFUSED', 'connect', 'connect ECONNREFUSED 127.0.0.1:5432'],
      ['ENOTFOUND', 'getaddrinfo', 'getaddrinfo ENOTFOUND db.interna'],
      ['ETIMEDOUT', 'connect', 'connect ETIMEDOUT 10.0.0.5:5432'],
      ['ECONNRESET', 'read', 'read ECONNRESET'],
    ])('reconoce el error de socket %s', (code, syscall, message) => {
      expect(isDatabaseUnavailable(socketError(code, syscall, message))).toBe(true);
    });

    it.each(['08006', '08001', '57P01', '57P02', '57P03', '53300'])(
      'reconoce el DatabaseError con SQLSTATE %s',
      (code) => {
        expect(isDatabaseUnavailable(databaseError(code, 'conexión perdida'))).toBe(true);
      },
    );

    it.each(['22012', '23505', '42P01', '57014'])(
      'el DatabaseError con SQLSTATE %s es un error de la consulta, no de disponibilidad',
      (code) => {
        expect(isDatabaseUnavailable(databaseError(code, 'error de la consulta'))).toBe(false);
      },
    );

    it('un objeto con SQLSTATE de conexión pero que no es DatabaseError no cuenta', () => {
      expect(isDatabaseUnavailable({ code: '08006', message: 'conexión perdida' })).toBe(false);
    });

    it.each([
      'Connection terminated',
      'Connection terminated unexpectedly',
      'Connection terminated due to connection timeout',
      'timeout exceeded when trying to connect',
    ])('reconoce el mensaje propio de pg: %j', (message) => {
      expect(isDatabaseUnavailable(new Error(message))).toBe(true);
    });
  });

  describe('SMTP y red hacia terceros siguen siendo errores inesperados (500)', () => {
    it.each([
      [
        'nodemailer ESOCKET',
        Object.assign(socketError('ESOCKET', 'connect', 'connect ECONNREFUSED 127.0.0.1:587'), {
          originalCode: 'ECONNREFUSED',
          command: 'CONN',
        }),
      ],
      [
        'nodemailer EDNS',
        Object.assign(
          socketError('EDNS', 'getaddrinfo', 'getaddrinfo ENOTFOUND smtp.example.com'),
          { originalCode: 'ENOTFOUND', command: 'CONN' },
        ),
      ],
      [
        'nodemailer ETIMEDOUT',
        Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT', command: 'CONN' }),
      ],
      [
        'socket con el código ECONNREFUSED pero con comando SMTP',
        Object.assign(socketError('ECONNREFUSED', 'connect', 'connect ECONNREFUSED :587'), {
          command: 'CONN',
        }),
      ],
      ['mensaje con ECONNREFUSED y sin código', new Error('connect ECONNREFUSED 127.0.0.1:587')],
      ['mensaje con ENOTFOUND y sin código', new Error('getaddrinfo ENOTFOUND smtp.example.com')],
      ['mensaje con ETIMEDOUT y sin código', new Error('connect ETIMEDOUT 10.0.0.9:587')],
      ['código de red sin syscall', Object.assign(new Error('x'), { code: 'ECONNREFUSED' })],
      ['"Connection timeout" de nodemailer', new Error('Connection timeout')],
      ['error cualquiera', new Error('fallo interno')],
    ])('%s', (_caso, error) => {
      expect(isDatabaseUnavailable(error)).toBe(false);
    });

    it.each([undefined, null, 'ECONNREFUSED', 503, true])(
      'un valor que no es un error (%p) no cuenta',
      (valor) => {
        expect(isDatabaseUnavailable(valor)).toBe(false);
      },
    );
  });
});
