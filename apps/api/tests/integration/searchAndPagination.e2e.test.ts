import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaPlotRepository } from '../../src/modules/geography/infrastructure/repositories/PrismaPlotRepository';
import { PrismaProductRepository } from '../../src/modules/marketplace/infrastructure/repositories/PrismaProductRepository';
import { PrismaService } from '../../src/prisma/prisma.service';
import { closePrismaService } from '../helpers/closePrismaService';

/**
 * E8: paginación con desempate por `id` y búsqueda `ILIKE '%x%'` con índices
 * trigram, contra PostgreSQL real.
 */
const TIE = new Date('2026-05-05T10:00:00.000Z');
const POLYGON = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-75.488, 4.643],
      [-75.486, 4.643],
      [-75.486, 4.645],
      [-75.488, 4.645],
      [-75.488, 4.643],
    ] as [number, number][],
  ],
};

const descending = (ids: string[]): string[] => [...ids].sort().reverse();

/** Marca el error con el que la prueba revierte su transacción a propósito. */
const ROLLBACK_MARKER = 'rollback-intencional-de-la-prueba';

/** Cliente con el log de consultas como evento (PrismaService solo registra avisos y errores). */
function createLoggedClient(pool: Pool) {
  return new PrismaClient({
    adapter: new PrismaPg(pool, { schema: 'public' }),
    log: [{ emit: 'event', level: 'query' }],
  });
}

describe('E8: paginación estable y búsqueda indexada (integración)', () => {
  let prisma: PrismaService;
  let farmerId: string;
  const suffix = randomUUID().replace(/-/g, '').slice(0, 10);
  const email = `paginacion.${suffix}@example.com`;
  const marker = `pag-${suffix}`;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.onModuleInit();

    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'productor' } });
    const farmer = await prisma.user.create({
      data: {
        fullName: 'Prueba Paginación',
        document: `G${suffix}`,
        email,
        phone: `3${suffix}`,
        passwordHash: 'hash-de-prueba',
        roleId: role.id,
        acceptsDataProcessing: true,
      },
    });
    farmerId = farmer.id;
  });

  afterAll(async () => {
    await prisma.product.deleteMany({ where: { owner: marker } });
    await prisma.$executeRaw`DELETE FROM plots WHERE farmer_id = ${farmerId}::uuid`;
    await prisma.user.deleteMany({ where: { email } });
    await closePrismaService(prisma);
  });

  describe('productos', () => {
    it('pagina sin repetir ni omitir filas con el mismo created_at', async () => {
      const ids = Array.from({ length: 7 }, () => randomUUID());
      await prisma.product.createMany({
        data: ids.map((id, index) => ({
          id,
          name: `Producto ${index}`,
          owner: marker,
          department: 'Quindío',
          municipality: 'Salento',
          crop: 'coffee' as const,
          areaHectares: 2,
          productivity: 80,
          lat: 4.64,
          lng: -75.48,
          moderationStatus: 'approved' as const,
          createdAt: TIE,
        })),
      });
      const repository = new PrismaProductRepository(prisma);

      const pages: string[][] = [];
      for (const offset of [0, 3, 6]) {
        const page = await repository.findAll({ search: marker, limit: 3, offset });
        pages.push(page.map((product) => product.id));
      }

      expect(pages.map((page) => page.length)).toEqual([3, 3, 1]);
      expect(pages.flat()).toEqual(descending(ids));
      expect(new Set(pages.flat()).size).toBe(7);
    });
  });

  describe('parcelas', () => {
    it('pagina sin repetir ni omitir filas con el mismo created_at', async () => {
      const repository = new PrismaPlotRepository(prisma);
      const ids: string[] = [];
      for (let index = 0; index < 5; index += 1) {
        const plot = await repository.create({
          name: `Lote ${index}`,
          municipality: 'Salento',
          department: 'Quindío',
          farmerId,
          boundary: POLYGON,
        });
        ids.push(plot.id);
      }
      await prisma.$executeRaw`
        UPDATE plots SET created_at = ${TIE.toISOString()}::timestamptz
        WHERE farmer_id = ${farmerId}::uuid
      `;

      const pages: string[][] = [];
      for (const offset of [0, 2, 4]) {
        const page = await repository.findByFarmer(farmerId, { limit: 2, offset });
        pages.push(page.map((plot) => plot.id));
      }

      expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
      expect(pages.flat()).toEqual(descending(ids));
    });
  });

  describe('búsqueda de productos con pg_trgm', () => {
    let logged: ReturnType<typeof createLoggedClient>;
    let pool: Pool;
    const queries: Array<{ query: string; params: string }> = [];

    beforeAll(() => {
      // Hace falta el SQL que Prisma genera de verdad para el repositorio.
      pool = new Pool({ connectionString: process.env['DATABASE_URL'] });
      logged = createLoggedClient(pool);
      logged.$on('query', (event) => {
        queries.push({ query: event.query, params: event.params });
      });
    });

    afterAll(async () => {
      await logged.$disconnect();
      await pool.end();
    });

    it('el SQL del repositorio usa los cuatro índices trigram', async () => {
      await new PrismaProductRepository(logged as unknown as PrismaClient).findAll({
        search: 'cafe',
        limit: 5,
        offset: 0,
      });
      const captured = queries.find((item) => item.query.includes('ILIKE'));
      expect(captured).toBeDefined();
      const params = JSON.parse(captured?.params ?? '[]') as unknown[];

      // Con pocas filas el planificador prefiere recorrer la tabla o usar el
      // índice de `moderation_status`. Solo dentro de una transacción que se
      // revierte, se desactivan el recorrido secuencial y el de índice simple y
      // se quita el índice de moderación: así el único camino que queda para la
      // consulta EXACTA que genera Prisma son los índices trigram. Si falta
      // alguna columna indexada, el plan vuelve a recorrer la tabla.
      let planText = '';
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
          await tx.$executeRawUnsafe('SET LOCAL enable_indexscan = off');
          await tx.$executeRawUnsafe('DROP INDEX products_moderation_status_idx');
          const plan = await tx.$queryRawUnsafe<Array<Record<string, string>>>(
            `EXPLAIN ${captured?.query ?? ''}`,
            ...params,
          );
          planText = plan.map((row) => Object.values(row)[0]).join('\n');
          throw new Error(ROLLBACK_MARKER);
        }),
      ).rejects.toThrow(ROLLBACK_MARKER);

      expect(planText).toContain('BitmapOr');
      for (const index of [
        'products_name_trgm_idx',
        'products_owner_trgm_idx',
        'products_municipality_trgm_idx',
        'products_department_trgm_idx',
      ]) {
        expect(planText).toContain(index);
      }
      expect(planText).not.toMatch(/Seq Scan on products/);

      // La transacción se revirtió: el índice de moderación sigue en su sitio.
      const remaining = await prisma.$queryRaw<Array<{ indexname: string }>>`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND indexname = 'products_moderation_status_idx'
      `;
      expect(remaining).toHaveLength(1);
    });
  });
});
