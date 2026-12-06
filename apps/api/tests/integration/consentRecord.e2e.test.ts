import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/prisma/prisma.service';

/**
 * B12: el registro por la API deja constancia de qué versión de la autorización
 * de tratamiento de datos aceptó la persona y cuándo.
 */
describe('Constancia de consentimiento al registrarse (integración)', () => {
  let app: NestExpressApplication;
  let server: Server;
  let prisma: PrismaService;
  const suffix = randomUUID().replace(/-/g, '').slice(0, 10);
  const emails: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
    await app.init();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it('el registro guarda la versión vigente y el instante de la aceptación', async () => {
    const email = `consentimiento.${suffix}@agroconnect.co`;
    emails.push(email);
    const before = Date.now();

    const response = await request(server)
      .post('/api/v1/auth/register')
      .send({
        nombre: 'Ana Consentimiento',
        documento: `10${Math.floor(1000000 + Math.random() * 8999999)}`,
        correo: email,
        celular: `3${Math.floor(100000000 + Math.random() * 899999999)}`,
        password: 'ClaveSegura1',
        rol: 'productor',
        finca: { nombre: 'Finca La Esperanza', municipio: 'Armenia', vereda: 'El Progreso' },
        aceptaTratamientoDatos: true,
      });
    expect(response.status).toBe(201);

    const stored = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(stored.consentVersion).toBe('v1');
    expect(stored.consentAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(stored.consentAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(stored.acceptsDataProcessing).toBe(true);
  });

  it('una cuenta creada fuera del formulario queda como v0-sin-registro', async () => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'productor' } });
    const email = `sin.formulario.${suffix}@example.com`;
    emails.push(email);

    const created = await prisma.user.create({
      data: {
        fullName: 'Cuenta de apoyo',
        document: `SF${suffix}`,
        email,
        phone: `3${suffix}`,
        passwordHash: 'hash',
        roleId: role.id,
        acceptsDataProcessing: true,
      },
    });

    expect(created.consentVersion).toBe('v0-sin-registro');
    expect(Math.abs(created.consentAt.getTime() - Date.now())).toBeLessThan(10_000);
  });

  it('el formulario sin autorización sigue rechazándose y no deja constancia', async () => {
    const email = `sin.autorizacion.${suffix}@agroconnect.co`;
    emails.push(email);

    const response = await request(server)
      .post('/api/v1/auth/register')
      .send({
        nombre: 'Sin Autorización',
        documento: `10${Math.floor(1000000 + Math.random() * 8999999)}`,
        correo: email,
        celular: `3${Math.floor(100000000 + Math.random() * 899999999)}`,
        password: 'ClaveSegura1',
        rol: 'comprador_b2c',
        aceptaTratamientoDatos: false,
      });

    expect(response.status).toBe(422);
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });
});
