import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaPlotRepository } from '../../src/modules/geography/infrastructure/repositories/PrismaPlotRepository';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  checkConstraintName,
  isCheckConstraintViolation,
} from '../../src/shared/infrastructure/prismaErrors';

/**
 * E6: la caja de Colombia, de punta a punta.
 *
 * 1. Por HTTP, una finca fuera de Colombia se rechaza con 422 ANTES de llegar a
 *    la base (si la rechazara la base, la respuesta sería un 500 y el usuario
 *    existiría a medias).
 * 2. Saltándose esa validación (SQL directo), la base la rechaza con el CHECK.
 */
const PARIS = { lat: 48.85, lng: 2.35 };
const CORNER = { lat: 13.3, lng: -66.8 };

/** Polígono largo: el centroide cae en Colombia pero un vértice queda al oeste de la caja. */
const POLYGON_CROSSING_THE_BORDER = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-79.5, 4],
      [-75, 4],
      [-75, 5],
      [-79.5, 5],
      [-79.5, 4],
    ] as [number, number][],
  ],
};

const POLYGON_SALENTO = {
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

/** Ejecuta la sentencia y devuelve el nombre del CHECK violado (o null si pasó). */
async function violatedCheck(statement: () => Promise<unknown>): Promise<string | null> {
  try {
    await statement();
    return null;
  } catch (error) {
    if (!isCheckConstraintViolation(error)) {
      throw error;
    }
    return checkConstraintName(error);
  }
}

describe('E6: la caja de Colombia (integración)', () => {
  let app: NestExpressApplication;
  let server: Server;
  let prisma: PrismaService;
  let farmerId: string;
  const suffix = randomUUID().replace(/-/g, '').slice(0, 10);
  const marker = `e6-${suffix}`;
  const emails: string[] = [];

  const registerPayload = (finca: Record<string, unknown>): Record<string, unknown> => {
    const email = `e6.${randomUUID().slice(0, 8)}@agroconnect.co`;
    emails.push(email);
    return {
      nombre: 'Ana Rodríguez',
      documento: `10${Math.floor(1000000 + Math.random() * 8999999)}`,
      correo: email,
      celular: `3${Math.floor(100000000 + Math.random() * 899999999)}`,
      password: 'ClaveSegura1',
      rol: 'productor',
      finca: {
        nombre: 'Finca La Esperanza',
        municipio: 'Armenia',
        vereda: 'El Progreso',
        ...finca,
      },
      aceptaTratamientoDatos: true,
    };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
    await app.init();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'productor' } });
    const farmer = await prisma.user.create({
      data: {
        fullName: 'Prueba Colombia',
        document: `E${suffix}`,
        email: `e6.farmer.${suffix}@example.com`,
        phone: `3${suffix}`,
        passwordHash: 'hash-de-prueba',
        roleId: role.id,
        acceptsDataProcessing: true,
      },
    });
    farmerId = farmer.id;
    emails.push(farmer.email);
  });

  afterAll(async () => {
    await prisma.product.deleteMany({ where: { owner: marker } });
    await prisma.$executeRaw`DELETE FROM plots WHERE farmer_id = ${farmerId}::uuid`;
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  describe('por HTTP: se rechaza antes de llegar a la base', () => {
    it('una finca en París responde 422 y no crea el usuario', async () => {
      const payload = registerPayload({ latitud: PARIS.lat, longitud: PARIS.lng });

      const response = await request(server).post('/api/v1/auth/register').send(payload);

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: expect.stringContaining('dentro de Colombia') },
      });
      expect(
        await prisma.user.findUnique({ where: { email: payload.correo as string } }),
      ).toBeNull();
    });

    it('una finca en Salento y otra justo en la esquina de la caja se registran', async () => {
      const inland = registerPayload({ latitud: 4.6371, longitud: -75.5703 });
      const corner = registerPayload({ latitud: CORNER.lat, longitud: CORNER.lng });

      expect((await request(server).post('/api/v1/auth/register').send(inland)).status).toBe(201);
      expect((await request(server).post('/api/v1/auth/register').send(corner)).status).toBe(201);

      // La base acepta lo mismo que el dominio: el borde cuenta como dentro.
      const stored = await prisma.$queryRaw<Array<{ lat: number; lng: number }>>`
        SELECT ST_Y(p.coordenadas::geometry) AS lat, ST_X(p.coordenadas::geometry) AS lng
        FROM producer_profiles p JOIN users u ON u.id = p.user_id
        WHERE u.correo = ${corner.correo as string}
      `;
      expect(stored).toEqual([{ lat: CORNER.lat, lng: CORNER.lng }]);
    });
  });

  describe('si se salta la validación, la base la rechaza', () => {
    const insertProducer = (userId: string, lat: number, lng: number) => () =>
      prisma.$executeRaw`
        INSERT INTO producer_profiles (id, user_id, nombre_finca, municipio, vereda, coordenadas)
        VALUES (${randomUUID()}::uuid, ${userId}::uuid, 'Finca', 'Municipio', 'Vereda',
                ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography)
      `;

    const insertProduct = (lat: number, lng: number) => () =>
      prisma.$executeRaw`
        INSERT INTO products (id, name, owner, department, municipality, crop, area_hectares,
                              productivity, lat, lng, updated_at)
        VALUES (${randomUUID()}::uuid, 'Producto', ${marker}, 'Quindío', 'Salento', 'coffee', 2, 80,
                ${lat}, ${lng}, now())
      `;

    it('producer_profiles.coordenadas fuera de Colombia viola el CHECK', async () => {
      const otherUser = await prisma.user.create({
        data: {
          fullName: 'Otra finca',
          document: `F${suffix}`,
          email: `e6.other.${suffix}@example.com`,
          phone: `3${suffix.split('').reverse().join('')}`,
          passwordHash: 'hash-de-prueba',
          roleId: (await prisma.role.findUniqueOrThrow({ where: { name: 'productor' } })).id,
          acceptsDataProcessing: true,
        },
      });
      emails.push(otherUser.email);

      expect(await violatedCheck(insertProducer(otherUser.id, PARIS.lat, PARIS.lng))).toBe(
        'producer_profiles_coordenadas_colombia_check',
      );
      expect(await violatedCheck(insertProducer(otherUser.id, CORNER.lat, CORNER.lng))).toBeNull();
    });

    it('products.lat/lng fuera de Colombia viola el CHECK, aunque cumpla el rango mundial', async () => {
      expect(await violatedCheck(insertProduct(PARIS.lat, PARIS.lng))).toBe(
        'products_coordinates_colombia_check',
      );
      expect(await violatedCheck(insertProduct(CORNER.lat, CORNER.lng))).toBeNull();
      expect(await violatedCheck(insertProduct(-4.2, -79))).toBeNull();
    });

    it('plots.geom con un vértice fuera viola el CHECK aunque el centroide esté dentro', async () => {
      const repository = new PrismaPlotRepository(prisma);

      // El repositorio traduce el CHECK a un 422 de dominio.
      await expect(
        repository.create({
          name: 'Lote que cruza la frontera',
          municipality: 'Chocó',
          department: 'Chocó',
          farmerId,
          boundary: POLYGON_CROSSING_THE_BORDER,
        }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        statusCode: 422,
        message: 'El polígono de la parcela debe estar dentro del territorio colombiano',
      });

      // En SQL directo se ve el CHECK concreto (y que el del centroide no era el que fallaba).
      expect(
        await violatedCheck(
          () => prisma.$executeRaw`
            INSERT INTO plots (id, name, municipality, department, farmer_id, geom)
            VALUES (${randomUUID()}::uuid, 'Lote', 'Chocó', 'Chocó', ${farmerId}::uuid,
                    ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(POLYGON_CROSSING_THE_BORDER)}::text), 4326))
          `,
        ),
      ).toBe('plots_geom_colombia_check');

      await expect(
        repository.create({
          name: 'Lote en Salento',
          municipality: 'Salento',
          department: 'Quindío',
          farmerId,
          boundary: POLYGON_SALENTO,
        }),
      ).resolves.toMatchObject({ name: 'Lote en Salento' });
    });
  });
});
