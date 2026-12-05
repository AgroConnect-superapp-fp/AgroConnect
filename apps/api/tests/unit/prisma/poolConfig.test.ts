import { Pool, type ClientBase } from 'pg';
import {
  POOL_CONNECTION_TIMEOUT_MS,
  POOL_IDLE_TIMEOUT_MS,
  POOL_STATEMENT_TIMEOUT_MS,
  attachPoolHandlers,
  buildPoolConfig,
  searchPathStatement,
} from '../../../src/prisma/poolConfig';

const URL_DE_PRUEBA = 'postgresql://agroconnect:clave-de-prueba@localhost:5432/agroconnect_test';

function clienteFalso(query: jest.Mock): ClientBase {
  return { query } as unknown as ClientBase;
}

describe('buildPoolConfig (B10)', () => {
  it('acota la espera de conexión, el tiempo por sentencia y la inactividad', () => {
    expect(buildPoolConfig({ connectionString: URL_DE_PRUEBA, schema: 'public' })).toEqual({
      connectionString: URL_DE_PRUEBA,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
      onConnect: expect.any(Function),
    });
    expect(POOL_CONNECTION_TIMEOUT_MS).toBe(5_000);
    expect(POOL_STATEMENT_TIMEOUT_MS).toBe(10_000);
    expect(POOL_IDLE_TIMEOUT_MS).toBe(30_000);
  });

  it('el Pool de pg conserva las opciones (sin abrir ninguna conexión)', () => {
    const pool = new Pool(buildPoolConfig({ connectionString: URL_DE_PRUEBA, schema: 'public' }));

    expect(pool.options).toMatchObject({
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
    });
    expect(pool.totalCount).toBe(0);
  });
});

describe('searchPathStatement (A6)', () => {
  it('fija el schema configurado y deja public para que PostGIS siga resolviéndose', () => {
    expect(searchPathStatement('agroconnect')).toBe('SET search_path TO "agroconnect", public');
    expect(searchPathStatement('_privado_2')).toBe('SET search_path TO "_privado_2", public');
  });

  it.each([
    '',
    'Agroconnect',
    'agro-connect',
    '1agro',
    'agro connect',
    'agro.connect',
    'public, pg_temp',
    'agro"; DROP SCHEMA public CASCADE; --',
    'a'.repeat(64),
  ])('rechaza el identificador %j (se interpola entre comillas)', (schema) => {
    expect(() => searchPathStatement(schema)).toThrow(/identificador válido/);
  });

  it('buildPoolConfig rechaza un schema inválido antes de crear el pool', () => {
    expect(() => buildPoolConfig({ connectionString: URL_DE_PRUEBA, schema: 'x"; --' })).toThrow(
      /identificador válido/,
    );
  });
});

describe('buildPoolConfig: search_path en cada conexión nueva (A6)', () => {
  it('onConnect ejecuta SET search_path y la conexión no se entrega hasta que termina', async () => {
    const config = buildPoolConfig({ connectionString: URL_DE_PRUEBA, schema: 'agroconnect' });
    let terminada = false;
    const query = jest.fn().mockImplementation(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      terminada = true;
    });

    await config.onConnect?.(clienteFalso(query));

    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('SET search_path TO "agroconnect", public');
    expect(terminada).toBe(true);
  });

  it('si el SET falla, el error llega a quien pidió la conexión (pg-pool la descarta)', async () => {
    const config = buildPoolConfig({ connectionString: URL_DE_PRUEBA, schema: 'agroconnect' });
    const query = jest.fn().mockRejectedValue(new Error('conexión rota'));

    await expect(config.onConnect?.(clienteFalso(query))).rejects.toThrow('conexión rota');
  });

  it('cada conexión nueva repite la sentencia', async () => {
    const config = buildPoolConfig({ connectionString: URL_DE_PRUEBA, schema: 'agroconnect' });
    const primera = jest.fn().mockResolvedValue({ rows: [] });
    const segunda = jest.fn().mockResolvedValue({ rows: [] });

    await config.onConnect?.(clienteFalso(primera));
    await config.onConnect?.(clienteFalso(segunda));

    expect(primera).toHaveBeenCalledWith('SET search_path TO "agroconnect", public');
    expect(segunda).toHaveBeenCalledWith('SET search_path TO "agroconnect", public');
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
