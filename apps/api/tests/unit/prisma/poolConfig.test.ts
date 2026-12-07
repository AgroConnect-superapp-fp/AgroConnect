import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client, Pool, type ClientBase } from 'pg';
import {
  POOL_CONNECTION_TIMEOUT_MS,
  POOL_IDLE_TIMEOUT_MS,
  POOL_STATEMENT_TIMEOUT_MS,
  SESSION_TIME_ZONE_STATEMENT,
  attachPoolHandlers,
  buildPoolConfig,
  scriptPoolConfig,
  searchPathStatement,
  setSessionTimeZone,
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

describe('buildPoolConfig: search_path y zona horaria en cada conexión nueva (A6)', () => {
  it('onConnect ejecuta SET search_path y SET TIME ZONE antes de entregar la conexión', async () => {
    const config = buildPoolConfig({ connectionString: URL_DE_PRUEBA, schema: 'agroconnect' });
    let terminadas = 0;
    const query = jest.fn().mockImplementation(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      terminadas += 1;
    });

    await config.onConnect?.(clienteFalso(query));

    expect(query.mock.calls).toEqual([
      ['SET search_path TO "agroconnect", public'],
      ["SET TIME ZONE 'UTC'"],
    ]);
    // Las dos sentencias terminaron antes de que `onConnect` devolviera.
    expect(terminadas).toBe(2);
  });

  it('la zona horaria es UTC y no depende de la zona del servidor', () => {
    expect(SESSION_TIME_ZONE_STATEMENT).toBe("SET TIME ZONE 'UTC'");
  });

  it('si fijar la zona horaria falla, el error llega a quien pidió la conexión', async () => {
    const config = buildPoolConfig({ connectionString: URL_DE_PRUEBA, schema: 'agroconnect' });
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('zona rechazada'));

    await expect(config.onConnect?.(clienteFalso(query))).rejects.toThrow('zona rechazada');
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

    for (const query of [primera, segunda]) {
      expect(query).toHaveBeenCalledWith('SET search_path TO "agroconnect", public');
      expect(query).toHaveBeenCalledWith("SET TIME ZONE 'UTC'");
    }
  });
});

describe('scriptPoolConfig (scripts y seed)', () => {
  it('solo agrega la conexión y la zona horaria: sin límites de tiempo ni search_path', async () => {
    const config = scriptPoolConfig(URL_DE_PRUEBA);
    const query = jest.fn().mockResolvedValue({ rows: [] });

    expect(config).toEqual({ connectionString: URL_DE_PRUEBA, onConnect: setSessionTimeZone });
    await config.onConnect?.(clienteFalso(query));
    expect(query.mock.calls).toEqual([["SET TIME ZONE 'UTC'"]]);
  });
});

describe('setSessionTimeZone (scripts y seed)', () => {
  it('solo fija la zona horaria: no cambia el search_path ni los límites de tiempo', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [] });

    await setSessionTimeZone(clienteFalso(query));

    expect(query.mock.calls).toEqual([["SET TIME ZONE 'UTC'"]]);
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

describe('buildPoolConfig: CA privada de PostgreSQL (B14)', () => {
  const PEM = '-----BEGIN CERTIFICATE-----\nMIIBcaDePrueba\n-----END CERTIFICATE-----\n';
  let directorio: string;
  let rutaCa: string;

  beforeAll(() => {
    directorio = mkdtempSync(path.join(os.tmpdir(), 'agroconnect-pool-ca-'));
    rutaCa = path.join(directorio, 'ca.crt');
    writeFileSync(rutaCa, PEM);
  });

  afterAll(() => {
    rmSync(directorio, { recursive: true, force: true });
  });

  /**
   * Lo que `pg` usaría de verdad al conectar, sin abrir ninguna conexión.
   * `connectionParameters` no está en los tipos de `@types/pg` (es interno,
   * pero estable): es donde `pg` combina la URL con las opciones.
   */
  function tlsEfectivo(config: ConstructorParameters<typeof Client>[0]): unknown {
    const client = new Client(config) as unknown as { connectionParameters: { ssl: unknown } };
    return client.connectionParameters.ssl;
  }

  it('sin DATABASE_SSL_CA nada cambia: ni `ssl` ni la cadena de conexión', () => {
    const url = `${URL_DE_PRUEBA}?sslmode=verify-full&application_name=agroconnect`;

    const config = buildPoolConfig({ connectionString: url, schema: 'public' });

    expect(config.connectionString).toBe(url);
    expect(config).not.toHaveProperty('ssl');
  });

  it('con la CA arma ssl: { ca } con verificación completa del servidor', () => {
    const config = buildPoolConfig({
      connectionString: URL_DE_PRUEBA,
      schema: 'public',
      sslCaPath: rutaCa,
    });

    expect(config.ssl).toEqual({ ca: PEM, rejectUnauthorized: true });
    expect(config.connectionString).toBe(URL_DE_PRUEBA);
    expect(tlsEfectivo(config)).toEqual({ ca: PEM, rejectUnauthorized: true });
  });

  it('la CA llega al cliente aunque la URL traiga sslmode (pg la aplicaría por encima)', () => {
    const url = `${URL_DE_PRUEBA}?sslmode=verify-full&application_name=agroconnect`;

    // Caracterización de pg: con ssl* en la URL, un `ssl` explícito se pierde.
    expect(tlsEfectivo({ connectionString: url, ssl: { ca: PEM } })).toEqual({});

    const config = buildPoolConfig({ connectionString: url, schema: 'public', sslCaPath: rutaCa });

    expect(tlsEfectivo(config)).toEqual({ ca: PEM, rejectUnauthorized: true });
    // Solo se quitan los parámetros de TLS: el resto de la URL se conserva.
    expect(config.connectionString).toBe(`${URL_DE_PRUEBA}?application_name=agroconnect`);
  });

  it.each(['sslmode=disable', 'ssl=false', 'sslmode=no-verify', 'sslrootcert=/otra/ca.crt'])(
    'DATABASE_SSL_CA tiene prioridad sobre %s de la URL',
    (parametro) => {
      const config = buildPoolConfig({
        connectionString: `${URL_DE_PRUEBA}?${parametro}`,
        schema: 'public',
        sslCaPath: rutaCa,
      });

      expect(config.connectionString).toBe(URL_DE_PRUEBA);
      expect(tlsEfectivo(config)).toEqual({ ca: PEM, rejectUnauthorized: true });
    },
  );

  it('conserva usuario, contraseña y base de la URL', () => {
    const url = 'postgresql://usuario:cl%40ve@db.interna:5432/agroconnect?sslmode=verify-full';

    const config = buildPoolConfig({ connectionString: url, schema: 'public', sslCaPath: rutaCa });

    expect(config.connectionString).toBe(
      'postgresql://usuario:cl%40ve@db.interna:5432/agroconnect',
    );
  });

  it('falla sin revelar la URL (lleva la contraseña) si no es una URL válida', () => {
    const invalida = 'esto no es una url con clave-secreta';

    let mensaje = '';
    try {
      buildPoolConfig({ connectionString: invalida, schema: 'public', sslCaPath: rutaCa });
    } catch (error) {
      mensaje = error instanceof Error ? error.message : '';
    }

    expect(mensaje).toBe('DATABASE_URL no es una URL válida: no se puede aplicar DATABASE_SSL_CA');
    expect(mensaje).not.toContain('clave-secreta');
  });

  it('falla al armar el pool si el archivo de la CA ya no existe', () => {
    expect(() =>
      buildPoolConfig({
        connectionString: URL_DE_PRUEBA,
        schema: 'public',
        sslCaPath: path.join(directorio, 'falta.crt'),
      }),
    ).toThrow(/no existe/);
  });
});
