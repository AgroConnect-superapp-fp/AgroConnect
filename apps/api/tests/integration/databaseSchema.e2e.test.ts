import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import type { HealthController } from '../../src/health/health.controller';
import type { PlotRepository } from '../../src/modules/geography/domain/interfaces/PlotRepository';
import type { PrismaService } from '../../src/prisma/prisma.service';

/**
 * `DATABASE_SCHEMA` distinto de `public` contra PostgreSQL real (A6).
 *
 * Prisma califica con el schema las consultas que genera, pero el SQL crudo de
 * los repositorios (`$queryRaw` con `FROM plots`, `ST_*`) no: sin un
 * `search_path` fijado en la conexión, apuntaba siempre a `public`.
 *
 * La prueba crea un schema propio (nombre aleatorio, para no chocar con nada),
 * le aplica las migraciones reales del repositorio con PostGIS en `public`
 * (la disposición del runbook) y comprueba, con la clase `PrismaService` real,
 * que una consulta cruda de `PrismaPlotRepository` lee y escribe en ese
 * schema y no en `public`. Al terminar elimina el schema.
 */
const SCHEMA = `ac_it_${randomBytes(4).toString('hex')}`;
const MIGRATIONS_DIR = path.resolve(__dirname, '../../prisma/migrations');

const SALENTO_POLIGONO = {
  type: 'Polygon',
  coordinates: [
    [
      [-75.488, 4.643],
      [-75.486, 4.643],
      [-75.486, 4.645],
      [-75.488, 4.645],
      [-75.488, 4.643],
    ],
  ],
} as const;

describe('DATABASE_SCHEMA distinto de public (A6)', () => {
  let admin: Pool;
  let prisma: PrismaService;
  let plots: PlotRepository;
  let health: HealthController;
  let plotId = '';
  const farmerId = randomUUID();
  const entornoOriginal = process.env['DATABASE_SCHEMA'];

  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env['DATABASE_URL'], max: 2 });

    // `DROP SCHEMA ... CASCADE` arrastraría PostGIS si viviera en el schema de
    // la prueba. La disposición esperada es la del runbook: extensión en public.
    const extension = await admin.query<{ schema: string }>(
      "SELECT extnamespace::regnamespace::text AS schema FROM pg_extension WHERE extname = 'postgis'",
    );
    if (extension.rows[0]?.schema !== 'public') {
      throw new Error('Esta prueba exige PostGIS instalado en el schema public');
    }

    await admin.query(`CREATE SCHEMA "${SCHEMA}"`);
    const client = await admin.connect();
    try {
      await client.query(`SET search_path TO "${SCHEMA}", public`);
      const migraciones = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      for (const migracion of migraciones) {
        await client.query(
          readFileSync(path.join(MIGRATIONS_DIR, migracion, 'migration.sql'), 'utf8'),
        );
      }
    } finally {
      // Se destruye la conexión: tiene un search_path propio de esta prueba.
      client.release(true);
    }

    // `env` se evalúa al importar: el schema debe estar en el entorno antes.
    process.env['DATABASE_SCHEMA'] = SCHEMA;
    await jest.isolateModulesAsync(async () => {
      const { PrismaService: Servicio } = await import('../../src/prisma/prisma.service');
      const { PrismaPlotRepository } =
        await import('../../src/modules/geography/infrastructure/repositories/PrismaPlotRepository');
      const { HealthController: Sonda } = await import('../../src/health/health.controller');
      prisma = new Servicio();
      plots = new PrismaPlotRepository(prisma);
      health = new Sonda(prisma);
    });
    await prisma.onModuleInit();

    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'productor' } });
    const sufijo = randomBytes(4).toString('hex');
    await prisma.user.create({
      data: {
        id: farmerId,
        fullName: 'Agricultor de Schema',
        document: `S${sufijo}`,
        email: `schema.${sufijo}@example.com`,
        phone: `30${Date.now().toString().slice(-8)}`,
        passwordHash: 'hash',
        roleId: role.id,
        status: 'ACTIVO',
        acceptsDataProcessing: true,
        emailVerifiedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    try {
      await prisma?.onApplicationShutdown();
    } finally {
      await admin.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
      await admin.end();
      if (entornoOriginal === undefined) {
        delete process.env['DATABASE_SCHEMA'];
      } else {
        process.env['DATABASE_SCHEMA'] = entornoOriginal;
      }
    }
  });

  it('cada conexión del pool arranca con el search_path del schema configurado', async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ search_path: string }>>('SHOW search_path');

    // PostgreSQL solo entrecomilla los identificadores que lo necesitan.
    expect(rows[0]?.search_path).toBe(`${SCHEMA}, public`);
  });

  it('una consulta cruda de PrismaPlotRepository escribe y lee en el schema configurado', async () => {
    const created = await plots.create({
      name: 'Parcela del schema propio',
      municipality: 'Salento',
      department: 'Quindío',
      farmerId,
      boundary: SALENTO_POLIGONO,
    });
    plotId = created.id;

    const byId = await plots.findById(plotId);
    expect(byId?.farmerId).toBe(farmerId);

    const mine = await plots.findByFarmer(farmerId, { limit: 10, offset: 0 });
    expect(mine.map((plot) => plot.id)).toEqual([plotId]);

    const nearby = await plots.findNearby(4.644, -75.487, 2);
    expect(nearby.map((plot) => plot.id)).toContain(plotId);
  });

  it('la parcela existe en el schema configurado y NO en public', async () => {
    const enSchema = await admin.query(`SELECT 1 FROM "${SCHEMA}".plots WHERE id = $1`, [plotId]);
    const enPublic = await admin.query('SELECT 1 FROM public.plots WHERE id = $1', [plotId]);

    expect(enSchema.rowCount).toBe(1);
    expect(enPublic.rowCount).toBe(0);
  });

  it('control: sin el search_path, la misma consulta cruda no ve la parcela (el defecto de A6)', async () => {
    // El pool de administración no fija el search_path: resuelve `plots` en public.
    const sinSearchPath = await admin.query('SELECT id FROM plots WHERE id = $1', [plotId]);

    expect(sinSearchPath.rowCount).toBe(0);
  });

  it('la readiness pasa: plots se resuelve sin calificar y PostGIS responde', async () => {
    const respuesta = { status: jest.fn() };

    const resultado = await health.ready(respuesta as never);

    expect(resultado).toEqual({ status: 'ok', service: 'agroconnect-api', database: 'up' });
    expect(respuesta.status).not.toHaveBeenCalled();
  });
});
