import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/prisma/prisma.service';
import { JwtTokenService } from '../../src/modules/identity/infrastructure/services/JwtTokenService';
import { env } from '../../src/shared/config/env';

/**
 * Utilidades compartidas por las pruebas e2e del módulo de identidad.
 *
 * Los generadores de datos (`unique`, `registerPayload`) son los mismos que
 * usaba `identity.e2e.test.ts`: se movieron aquí para reutilizarlos sin copiarlos.
 */

/** Sufijo aleatorio corto para correos únicos. */
export const unique = (): string => Math.random().toString(36).slice(2, 10);

/** Cuerpo válido de `POST /auth/register` con documento, correo y celular únicos. */
export const registerPayload = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  nombre: 'Ana Rodríguez',
  documento: `10${Math.floor(1000000 + Math.random() * 8999999)}`,
  correo: `ana.${unique()}@agroconnect.co`,
  celular: `3${Math.floor(100000000 + Math.random() * 899999999)}`,
  password: 'ClaveSegura1',
  rol: 'productor',
  finca: {
    nombre: 'Finca La Esperanza',
    municipio: 'Armenia',
    vereda: 'El Progreso',
  },
  aceptaTratamientoDatos: true,
  ...overrides,
});

export interface TestApp {
  app: NestExpressApplication;
  server: Server;
}

/**
 * Levanta la API completa con el mismo montaje que el resto de las e2e.
 *
 * `customize` permite sustituir proveedores (p. ej. `PrismaService`) antes de
 * compilar el módulo. Se levanta una app por prueba cuando el caso depende del
 * límite de intentos: el almacenamiento del throttler es en memoria y vive con
 * la app, así que cada prueba parte con los contadores en cero.
 */
export async function createTestApp(
  customize: (builder: TestingModuleBuilder) => TestingModuleBuilder = (builder) => builder,
): Promise<TestApp> {
  const moduleRef = await customize(Test.createTestingModule({ imports: [AppModule] })).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
  await app.init();

  return { app, server: app.getHttpServer() as Server };
}

/** Servicio JWT con la misma configuración que la API, para firmar cookies de prueba. */
export function createTokenService(): JwtTokenService {
  return new JwtTokenService(
    env.JWT_ACCESS_SECRET,
    env.JWT_REFRESH_SECRET,
    env.JWT_ACCESS_EXPIRES_IN,
    env.JWT_REFRESH_EXPIRES_IN,
    env.JWT_ISSUER,
    env.JWT_AUDIENCE,
  );
}

/** D5: el registro no emite sesión; las pruebas marcan el correo como verificado. */
export async function markEmailVerified(prisma: PrismaService, email: string): Promise<void> {
  await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
}
