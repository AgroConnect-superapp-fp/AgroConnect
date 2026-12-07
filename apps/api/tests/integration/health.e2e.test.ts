import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/prisma/prisma.service';
import { logger } from '../../src/shared/logger/logger';

/**
 * Prueba e2e del endpoint de salud.
 *
 * `PrismaService` se sustituye por un doble: este endpoint NO toca la base de
 * datos, así que la prueba no necesita un PostGIS levantado.
 */
describe('Health (e2e)', () => {
  let app: NestExpressApplication;
  let server: Server;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        onModuleInit: jest.fn(),
        onModuleDestroy: jest.fn(),
        $connect: jest.fn(),
        $disconnect: jest.fn(),
        $queryRaw: jest.fn().mockResolvedValue([{ ok: 1 }]),
      })
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
    await app.init();
    server = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde 200 en GET /health con el contrato del backend legacy', async () => {
    const response = await request(server).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', service: 'agroconnect-api' });
  });

  it('responde 200 en GET /health/ready con la base disponible', async () => {
    const response = await request(server).get('/health/ready');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'ok',
      service: 'agroconnect-api',
      database: 'up',
    });
  });

  it('responde 503 en GET /health/ready si la base falla', async () => {
    const prisma = app.get(PrismaService) as unknown as { $queryRaw: jest.Mock };
    prisma.$queryRaw.mockRejectedValueOnce(new Error('database down'));

    const response = await request(server).get('/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: 'error',
      service: 'agroconnect-api',
      database: 'down',
    });
  });

  it('comprueba que plots se resuelve sin calificar y que PostGIS responde (A6)', async () => {
    const prisma = app.get(PrismaService) as unknown as { $queryRaw: jest.Mock };

    const response = await request(server).get('/health/ready');

    expect(response.status).toBe(200);
    const sentencias = prisma.$queryRaw.mock.calls.map(([partes]) =>
      (partes as TemplateStringsArray).join('?').replace(/\s+/g, ' ').trim(),
    );
    expect(sentencias).toEqual([
      'SELECT 1',
      "SELECT to_regclass('plots') IS NOT NULL AS ok",
      'SELECT PostGIS_Version()',
    ]);
  });

  it.each([
    [
      'la tabla plots no se resuelve (DATABASE_SCHEMA o search_path mal)',
      (prisma: { $queryRaw: jest.Mock }) =>
        prisma.$queryRaw.mockResolvedValueOnce([{ ok: 1 }]).mockResolvedValueOnce([{ ok: false }]),
      /plots.*search_path/,
    ],
    [
      'PostGIS no responde',
      (prisma: { $queryRaw: jest.Mock }) =>
        prisma.$queryRaw
          .mockResolvedValueOnce([{ ok: 1 }])
          .mockResolvedValueOnce([{ ok: true }])
          .mockRejectedValueOnce(new Error('function postgis_version() does not exist')),
      /postgis_version/,
    ],
  ])(
    'responde 503 con el cuerpo genérico y deja el motivo solo en el log si %s',
    async (_caso, preparar, motivo) => {
      const prisma = app.get(PrismaService) as unknown as { $queryRaw: jest.Mock };
      preparar(prisma);
      const registro = jest.spyOn(logger, 'error').mockImplementation(() => undefined);

      const response = await request(server).get('/health/ready');

      expect(response.status).toBe(503);
      expect(response.body).toEqual({
        status: 'error',
        service: 'agroconnect-api',
        database: 'down',
      });
      expect(JSON.stringify(response.body)).not.toMatch(/plots|postgis|search_path/i);

      expect(registro).toHaveBeenCalledTimes(1);
      const [contexto, mensaje] = registro.mock.calls[0] as unknown as [{ err: Error }, string];
      expect(mensaje).toBe('Readiness: la base de datos no está lista');
      expect(contexto.err.message).toMatch(motivo);
      registro.mockRestore();
    },
  );

  it('registra el motivo cuando la base no responde (antes el catch no dejaba rastro)', async () => {
    const prisma = app.get(PrismaService) as unknown as { $queryRaw: jest.Mock };
    prisma.$queryRaw.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const registro = jest.spyOn(logger, 'error').mockImplementation(() => undefined);

    const response = await request(server).get('/health/ready');

    expect(response.status).toBe(503);
    expect(registro).toHaveBeenCalledTimes(1);
    registro.mockRestore();
  });

  it('devuelve el correlation ID en la cabecera x-correlation-id', async () => {
    const response = await request(server).get('/health');

    expect(response.headers['x-correlation-id']).toBeDefined();
  });

  it('respeta el correlation ID entrante', async () => {
    const response = await request(server)
      .get('/health')
      .set('x-correlation-id', 'test-correlation-1');

    expect(response.headers['x-correlation-id']).toBe('test-correlation-1');
  });

  it('no expone /health bajo el prefijo /api/v1 (falla con 404)', async () => {
    const response = await request(server).get('/api/v1/health');

    expect(response.status).toBe(404);
  });
});
