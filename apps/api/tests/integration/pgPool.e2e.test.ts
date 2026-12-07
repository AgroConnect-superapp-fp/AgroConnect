import { Pool } from 'pg';
import { PrismaService } from '../../src/prisma/prisma.service';
import { attachPoolHandlers, buildPoolConfig } from '../../src/prisma/poolConfig';
import { createPrismaContext } from '../../scripts/lib/prisma';

/**
 * Pool de `pg` contra PostgreSQL real, con las opciones que usa la API.
 *
 * Comprueba lo que una prueba unitaria no puede: que el servidor recibe el
 * `statement_timeout` y que un corte de la conexión inactiva llega al
 * manejador del pool con la forma real del error de `pg`.
 *
 * `DATABASE_URL` la fija `tests/setup.ts` a partir de `TEST_DATABASE_URL`.
 */
const connectionString = process.env['DATABASE_URL'] as string;
// `SET search_path` admite un schema que no existe: no hace falta crearlo.
const schema = 'ac_pool_check';

async function waitUntil(condition: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('La condición no se cumplió a tiempo');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('pool de pg contra PostgreSQL real (B10)', () => {
  let admin: Pool;

  beforeAll(() => {
    admin = new Pool({ connectionString, max: 1 });
  });

  afterAll(async () => {
    await admin.end();
  });

  it('envía el statement_timeout al servidor en cada sesión', async () => {
    const pool = new Pool(buildPoolConfig({ connectionString, schema }));
    try {
      const { rows } = await pool.query<{ statement_timeout: string }>('SHOW statement_timeout');

      expect(rows[0]?.statement_timeout).toBe('10s');
    } finally {
      await pool.end();
    }
  });

  it('fija el search_path en TODAS las conexiones que abre el pool (A6)', async () => {
    const pool = new Pool({ ...buildPoolConfig({ connectionString, schema }), max: 2 });
    try {
      // Dos clientes a la vez obligan al pool a abrir dos conexiones nuevas.
      const [primero, segundo] = await Promise.all([pool.connect(), pool.connect()]);
      try {
        for (const client of [primero, segundo]) {
          const { rows } = await client.query<{ search_path: string }>('SHOW search_path');
          expect(rows[0]?.search_path).toBe(`${schema}, public`);
        }
        expect(pool.totalCount).toBe(2);
      } finally {
        primero.release();
        segundo.release();
      }
    } finally {
      await pool.end();
    }
  });

  it('registra el corte de una conexión inactiva y sigue operativo', async () => {
    const pool = new Pool({ ...buildPoolConfig({ connectionString, schema }), max: 1 });
    const log = { error: jest.fn() };
    attachPoolHandlers(pool, log);

    try {
      const { rows } = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      await admin.query('SELECT pg_terminate_backend($1)', [rows[0]?.pid]);

      await waitUntil(() => log.error.mock.calls.length > 0);

      const [context, message] = log.error.mock.calls[0] as [Record<string, unknown>, string];
      expect(message).toBe('Error en una conexión inactiva del pool de PostgreSQL');
      expect(context).toEqual({
        // 57P01 = admin_shutdown. `pg` lo entrega como `DatabaseError` (su `name` es 'error').
        error: { name: 'DatabaseError', code: '57P01' },
        reason: 'terminating connection due to administrator command',
      });
      // El error real de pg lleva `client`; el registro nunca debe incluirlo.
      expect(Object.keys(context).sort()).toEqual(['error', 'reason']);

      // El pool retiró la conexión muerta y abre otra al siguiente uso.
      const next = await pool.query<{ ok: number }>('SELECT 1 AS ok');
      expect(next.rows[0]?.ok).toBe(1);
    } finally {
      await pool.end();
    }
  });
});

describe('zona horaria de la sesión contra PostgreSQL real (UTC en cada conexión)', () => {
  let admin: Pool;
  let database: string;

  /** La base declara una zona distinta de UTC, como podría hacerlo un proveedor o un DBA. */
  const SERVER_ZONE = 'America/Bogota';

  beforeAll(async () => {
    admin = new Pool({ connectionString, max: 1 });
    const { rows } = await admin.query<{ name: string }>('SELECT current_database() AS name');
    database = (rows[0]?.name ?? '').replace(/"/g, '""');
    await admin.query(`ALTER DATABASE "${database}" SET timezone TO '${SERVER_ZONE}'`);
  });

  afterAll(async () => {
    try {
      await admin.query(`ALTER DATABASE "${database}" RESET timezone`);
    } finally {
      await admin.end();
    }
  });

  async function showTimezone(client: {
    query: (text: string) => Promise<{ rows: Array<Record<string, string>> }>;
  }): Promise<string | undefined> {
    const { rows } = await client.query('SHOW timezone');
    return rows[0]?.['TimeZone'];
  }

  it('control: una conexión sin la configuración hereda la zona de la base', async () => {
    const pool = new Pool({ connectionString, max: 1 });
    try {
      expect(await showTimezone(pool)).toBe(SERVER_ZONE);
    } finally {
      await pool.end();
    }
  });

  it('el pool de la API devuelve UTC aunque la base use otra zona', async () => {
    const pool = new Pool({ ...buildPoolConfig({ connectionString, schema }), max: 2 });
    try {
      // Dos clientes a la vez obligan al pool a abrir dos conexiones nuevas.
      const [primero, segundo] = await Promise.all([pool.connect(), pool.connect()]);
      try {
        expect(await showTimezone(primero)).toBe('UTC');
        expect(await showTimezone(segundo)).toBe('UTC');
      } finally {
        primero.release();
        segundo.release();
      }
    } finally {
      await pool.end();
    }
  });

  it('PrismaService (el cliente de la API) trabaja en UTC con la base en otra zona', async () => {
    const service = new PrismaService();
    try {
      await service.onModuleInit();
      const rows = await service.$queryRaw<Array<{ TimeZone: string }>>`SHOW timezone`;

      expect(rows[0]?.TimeZone).toBe('UTC');
    } finally {
      await service.onApplicationShutdown();
    }
  });

  it('el pool de los scripts (createPrismaContext) trabaja en UTC con la base en otra zona', async () => {
    const context = createPrismaContext(connectionString, 'public');
    try {
      expect(await showTimezone(context.pool)).toBe('UTC');
    } finally {
      await context.close();
    }
  });
});
