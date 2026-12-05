import net from 'node:net';
import { PrismaPg } from '@prisma/adapter-pg';
import nodemailer from 'nodemailer';
import { Pool } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client';
import { isDatabaseUnavailable } from '../../src/shared/infrastructure/prismaErrors';

/**
 * `isDatabaseUnavailable` contra errores REALES de pg, Prisma 7 y nodemailer
 * (C5): ninguna forma de error está escrita a mano.
 *
 * Los fallos de red se provocan contra un puerto local que se abre y se cierra
 * al instante (ECONNREFUSED garantizado, sin depender de DNS ni de la red).
 * Los fallos del servidor usan la base de pruebas (`DATABASE_URL`).
 */
const connectionString = process.env['DATABASE_URL'] as string;

/** Un puerto de loopback en el que no escucha nadie. */
async function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

async function captureError(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error('La acción debía fallar y no falló');
}

describe('isDatabaseUnavailable con errores reales (C5)', () => {
  it('pg: una base que rechaza la conexión (ECONNREFUSED) es indisponibilidad', async () => {
    const port = await closedPort();
    const pool = new Pool({
      connectionString: `postgresql://u:p@127.0.0.1:${port}/db`,
      connectionTimeoutMillis: 2_000,
    });
    pool.on('error', () => undefined);

    try {
      const error = await captureError(() => pool.query('SELECT 1'));

      expect((error as { code?: string }).code).toBe('ECONNREFUSED');
      expect(isDatabaseUnavailable(error)).toBe(true);
    } finally {
      await pool.end();
    }
  });

  it('nodemailer: un SMTP que rechaza la conexión NO es indisponibilidad de la base', async () => {
    const port = await closedPort();
    const transport = nodemailer.createTransport({
      host: '127.0.0.1',
      port,
      connectionTimeout: 2_000,
    });

    const error = await captureError(() =>
      transport.sendMail({ from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't' }),
    );

    // El mensaje sí dice ECONNREFUSED (el clasificador anterior lo daba por 503)...
    expect((error as Error).message).toMatch(/ECONNREFUSED/);
    // ...pero es un fallo de SMTP: 500 con log, no «base de datos caída».
    expect(isDatabaseUnavailable(error)).toBe(false);
  });

  it('Prisma: SQL crudo con la base inalcanzable (P2010, DatabaseNotReachable) es indisponibilidad', async () => {
    const port = await closedPort();
    const pool = new Pool({
      connectionString: `postgresql://u:p@127.0.0.1:${port}/db`,
      connectionTimeoutMillis: 2_000,
    });
    pool.on('error', () => undefined);
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

    try {
      const raw = await captureError(() => prisma.$queryRaw`SELECT 1`);
      const model = await captureError(() => prisma.user.findFirst());

      expect((raw as { code?: string }).code).toBe('P2010');
      expect(isDatabaseUnavailable(raw)).toBe(true);
      expect((model as { code?: string }).code).toBe('P1001');
      expect(isDatabaseUnavailable(model)).toBe(true);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('Prisma: el pool agotado (connectionTimeoutMillis) es indisponibilidad', async () => {
    const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 300 });
    pool.on('error', () => undefined);
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    let agotado: unknown;

    try {
      // La transacción retiene la única conexión mientras otra consulta la espera.
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1`;
        agotado = await captureError(() => prisma.$queryRaw`SELECT 2`);
      });

      expect((agotado as Error).message).toBe('timeout exceeded when trying to connect');
      expect(isDatabaseUnavailable(agotado)).toBe(true);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('pg: una conexión cortada por el servidor en pleno uso (57P01) es indisponibilidad', async () => {
    const victim = new Pool({ connectionString, max: 1 });
    victim.on('error', () => undefined);
    const admin = new Pool({ connectionString, max: 1 });

    try {
      // Con max: 1 la sesión de `pid` es la misma que ejecutará la consulta lenta.
      const { rows } = await victim.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const slow = captureError(() => victim.query('SELECT pg_sleep(5)'));
      await new Promise((resolve) => setTimeout(resolve, 150));
      await admin.query('SELECT pg_terminate_backend($1)', [rows[0]?.pid]);

      const error = await slow;

      expect((error as { code?: string }).code).toBe('57P01');
      expect(isDatabaseUnavailable(error)).toBe(true);
    } finally {
      await victim.end().catch(() => undefined);
      await admin.end();
    }
  });

  it('Prisma: un error de la consulta (SQL inválido, statement_timeout) NO es indisponibilidad', async () => {
    const pool = new Pool({ connectionString, statement_timeout: 100 });
    pool.on('error', () => undefined);
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

    try {
      const division = await captureError(() => prisma.$queryRaw`SELECT 1 / 0`);
      const lenta = await captureError(() => prisma.$queryRaw`SELECT pg_sleep(1)`);

      expect((division as { code?: string }).code).toBe('P2010');
      expect(isDatabaseUnavailable(division)).toBe(false);
      expect((lenta as Error).message).toMatch(/statement timeout/);
      expect(isDatabaseUnavailable(lenta)).toBe(false);
    } finally {
      await prisma.$disconnect();
    }
  });
});
