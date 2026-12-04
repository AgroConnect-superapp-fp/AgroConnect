import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Request, Response } from 'express';
import request from 'supertest';
import type { SessionCookieService } from '../../../src/modules/identity/presentation/http/SessionCookieService';
import { cookieAttributes, findSetCookie } from '../../helpers/cookies';

/**
 * Atributos de las cookies de sesión según el entorno.
 *
 * `SessionCookieService` no recibe su configuración por constructor: decide
 * `Secure`/`SameSite` al construirse a partir del singleton `env`, que se valida
 * al importar el módulo. Para probar el modo producción sin tocar `src`, la
 * clase se importa en un registro de módulos aislado con el entorno que se
 * quiere simular (y el entorno de proceso se restaura de inmediato). Los
 * atributos se leen de las cabeceras `Set-Cookie` reales que emite Express.
 */

type SessionCookieServiceConstructor = new () => SessionCookieService;

const TOKENS = {
  accessToken: 'access-token-de-prueba',
  refreshToken: 'refresh-token-de-prueba',
  expiresIn: 900,
};

/** `JWT_REFRESH_EXPIRES_IN` de `tests/env.setup.ts` (7d) en segundos. */
const REFRESH_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/** Variables que el modo producción exige además de NODE_ENV (ver `envSchema`). */
const PRODUCTION_ENV = {
  NODE_ENV: 'production',
  SMTP_HOST: 'smtp.example.com',
  CORS_ORIGIN: 'https://app.example.com',
};

/**
 * `SessionCookieService` lee el singleton de entorno al cargarse, por eso cada variante se carga
 * en un registro de módulos aislado. Si el servicio pasa a recibir su configuración por
 * constructor, este aislamiento sobra y la prueba puede instanciarlo directamente.
 */
async function loadSessionCookieService(
  overrides: Record<string, string>,
): Promise<SessionCookieServiceConstructor> {
  const previous = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
  Object.assign(process.env, overrides);

  try {
    const loaded: { serviceClass?: SessionCookieServiceConstructor } = {};
    await jest.isolateModulesAsync(async () => {
      const module =
        await import('../../../src/modules/identity/presentation/http/SessionCookieService');
      loaded.serviceClass = module.SessionCookieService;
    });

    if (!loaded.serviceClass) {
      throw new Error('No se pudo cargar SessionCookieService en el registro aislado');
    }
    return loaded.serviceClass;
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

/** App mínima: dos rutas que delegan en el servicio con una respuesta real de Express. */
async function createCookieApp(
  ServiceClass: SessionCookieServiceConstructor,
): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({}).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  const service = new ServiceClass();

  app.use('/emitir', (_request: Request, response: Response) => {
    service.setSessionCookies(response, TOKENS);
    response.status(204).end();
  });
  app.use('/revocar', (_request: Request, response: Response) => {
    service.clearSessionCookies(response);
    response.status(204).end();
  });

  await app.init();
  return app;
}

describe('SessionCookieService', () => {
  describe('en producción', () => {
    let app: NestExpressApplication;

    beforeAll(async () => {
      app = await createCookieApp(await loadSessionCookieService(PRODUCTION_ENV));
    });

    afterAll(async () => {
      await app.close();
    });

    it('emite access y refresh con HttpOnly, Secure, SameSite=None y su Path', async () => {
      const response = await request(app.getHttpServer()).get('/emitir');

      const access = findSetCookie(response, 'access_token');
      const refresh = findSetCookie(response, 'refresh_token');
      expect(access).toMatch(/^access_token=access-token-de-prueba;/);
      expect(refresh).toMatch(/^refresh_token=refresh-token-de-prueba;/);

      expect(cookieAttributes(access as string)).toEqual(
        expect.arrayContaining([
          'HttpOnly',
          'Secure',
          'SameSite=None',
          'Path=/api/v1',
          `Max-Age=${TOKENS.expiresIn}`,
        ]),
      );
      expect(cookieAttributes(refresh as string)).toEqual(
        expect.arrayContaining([
          'HttpOnly',
          'Secure',
          'SameSite=None',
          'Path=/api/v1/auth',
          `Max-Age=${REFRESH_MAX_AGE_SECONDS}`,
        ]),
      );
    });

    it('revoca ambas cookies con los mismos Path, Secure y SameSite con que se emitieron', async () => {
      const response = await request(app.getHttpServer()).get('/revocar');

      const access = findSetCookie(response, 'access_token');
      const refresh = findSetCookie(response, 'refresh_token');

      expect(cookieAttributes(access as string)).toEqual(
        expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=None', 'Path=/api/v1']),
      );
      expect(cookieAttributes(refresh as string)).toEqual(
        expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=None', 'Path=/api/v1/auth']),
      );
      expect(access).toContain('Expires=Thu, 01 Jan 1970');
      expect(refresh).toContain('Expires=Thu, 01 Jan 1970');
    });
  });

  describe('fuera de producción (control)', () => {
    let app: NestExpressApplication;

    beforeAll(async () => {
      app = await createCookieApp(await loadSessionCookieService({ NODE_ENV: 'test' }));
    });

    afterAll(async () => {
      await app.close();
    });

    it('emite SameSite=Lax y sin Secure, conservando HttpOnly y el Path', async () => {
      const response = await request(app.getHttpServer()).get('/emitir');

      const access = cookieAttributes(findSetCookie(response, 'access_token') as string);
      const refresh = cookieAttributes(findSetCookie(response, 'refresh_token') as string);

      expect(access).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/v1']));
      expect(refresh).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/v1/auth']),
      );
      expect(access).not.toContain('Secure');
      expect(refresh).not.toContain('Secure');
    });
  });
});
