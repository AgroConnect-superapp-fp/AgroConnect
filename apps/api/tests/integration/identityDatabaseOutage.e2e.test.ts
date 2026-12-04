import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { Prisma } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp, createTokenService } from '../helpers/identityE2E';

/**
 * Identity con la base de datos inaccesible.
 *
 * Igual que `health.e2e.test.ts`, `PrismaService` se sustituye por un doble: no
 * hace falta tocar la base real para simular que se cae. El doble rechaza la
 * consulta de usuarios con un `PrismaClientKnownRequestError` P1001 (servidor
 * inalcanzable) y la API debe responder 503 con el código del filtro global,
 * sin filtrar detalles internos al cliente (SPEC §9).
 */
describe('Identity con la base de datos inaccesible (e2e)', () => {
  let app: NestExpressApplication;
  let server: Server;

  const prismaStub = {
    onModuleInit: jest.fn(),
    onModuleDestroy: jest.fn(),
    $connect: jest.fn(),
    $disconnect: jest.fn(),
    $queryRaw: jest.fn(),
    user: { findUnique: jest.fn() },
  };

  /** Error real de Prisma cuando el servidor de base de datos no responde. */
  const connectionError = (): Prisma.PrismaClientKnownRequestError =>
    new Prisma.PrismaClientKnownRequestError("Can't reach database server at `localhost:5434`", {
      code: 'P1001',
      clientVersion: 'test',
    });

  beforeAll(async () => {
    ({ app, server } = await createTestApp((builder) =>
      builder.overrideProvider(PrismaService).useValue(prismaStub),
    ));
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde 503 SERVICE_UNAVAILABLE en el login cuando la base no es alcanzable (P1001)', async () => {
    prismaStub.user.findUnique.mockRejectedValue(connectionError());

    const response = await request(server)
      .post('/api/v1/auth/login')
      .send({ correo: 'cualquiera@agroconnect.co', password: 'ClaveSegura1' });

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'El servicio de datos no está disponible. Intente de nuevo más tarde.',
      },
    });

    // El fallo nace en el acceso a la base y el cliente no recibe detalles internos.
    expect(prismaStub.user.findUnique).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain('P1001');
    expect(serialized).not.toContain('localhost');
    expect(serialized).not.toContain('5434');
  });

  it('responde 503 SERVICE_UNAVAILABLE en una ruta protegida cuando el guard no puede consultar la base', async () => {
    prismaStub.user.findUnique.mockRejectedValue(connectionError());
    const { accessToken } = createTokenService().generateTokens({
      userId: randomUUID(),
      role: 'productor',
    });

    const response = await request(server)
      .get('/api/v1/profile/me')
      .set('Cookie', `access_token=${accessToken}`);

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE' },
    });
    expect(prismaStub.user.findUnique).toHaveBeenCalledTimes(1);
  });

  it('responde 500 INTERNAL_ERROR ante un fallo inesperado que no es de conexión', async () => {
    prismaStub.user.findUnique.mockRejectedValue(new Error('fallo inesperado de prueba'));

    const response = await request(server)
      .post('/api/v1/auth/login')
      .send({ correo: 'cualquiera@agroconnect.co', password: 'ClaveSegura1' });

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({
      success: false,
      error: { code: 'INTERNAL_ERROR' },
    });
    expect(JSON.stringify(response.body)).not.toContain('fallo inesperado de prueba');
  });
});
