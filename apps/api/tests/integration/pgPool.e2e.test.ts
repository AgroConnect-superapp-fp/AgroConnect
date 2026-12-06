import { Pool } from 'pg';
import { attachPoolHandlers, buildPoolConfig } from '../../src/prisma/poolConfig';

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
