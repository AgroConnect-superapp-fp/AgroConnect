import { Pool } from 'pg';
import {
  POOL_CONNECTION_TIMEOUT_MS,
  POOL_IDLE_TIMEOUT_MS,
  POOL_STATEMENT_TIMEOUT_MS,
  attachPoolHandlers,
  buildPoolConfig,
} from '../../../src/prisma/poolConfig';

const URL_DE_PRUEBA = 'postgresql://agroconnect:clave-de-prueba@localhost:5432/agroconnect_test';

describe('buildPoolConfig (B10)', () => {
  it('acota la espera de conexión, el tiempo por sentencia y la inactividad', () => {
    expect(buildPoolConfig({ connectionString: URL_DE_PRUEBA })).toEqual({
      connectionString: URL_DE_PRUEBA,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
    });
    expect(POOL_CONNECTION_TIMEOUT_MS).toBe(5_000);
    expect(POOL_STATEMENT_TIMEOUT_MS).toBe(10_000);
    expect(POOL_IDLE_TIMEOUT_MS).toBe(30_000);
  });

  it('el Pool de pg conserva las opciones (sin abrir ninguna conexión)', () => {
    const pool = new Pool(buildPoolConfig({ connectionString: URL_DE_PRUEBA }));

    expect(pool.options).toMatchObject({
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
    });
    expect(pool.totalCount).toBe(0);
  });
});

describe('attachPoolHandlers (B10)', () => {
  it('registra el error de una conexión inactiva en lugar de tumbar el proceso', () => {
    const pool = new Pool({ connectionString: URL_DE_PRUEBA });
    const log = { error: jest.fn() };
    attachPoolHandlers(pool, log);

    const error = Object.assign(new Error('terminating connection due to administrator command'), {
      code: '57P01',
      // pg adjunta el cliente al error: lleva los parámetros de conexión y la CA.
      client: { connectionParameters: { ssl: { ca: 'CONTENIDO-DE-LA-CA' } } },
    });

    expect(() => pool.emit('error', error, {} as never)).not.toThrow();

    expect(log.error).toHaveBeenCalledTimes(1);
    const [context, message] = log.error.mock.calls[0] as [Record<string, unknown>, string];
    expect(message).toBe('Error en una conexión inactiva del pool de PostgreSQL');
    expect(context).toEqual({
      error: { name: 'Error', code: '57P01' },
      reason: 'terminating connection due to administrator command',
    });
    expect(JSON.stringify(context)).not.toContain('CONTENIDO-DE-LA-CA');
  });

  it('sin el manejador, Node trataría el error del pool como excepción no capturada', () => {
    const pool = new Pool({ connectionString: URL_DE_PRUEBA });

    expect(() => pool.emit('error', new Error('conexión cortada'), {} as never)).toThrow(
      'conexión cortada',
    );
  });
});
