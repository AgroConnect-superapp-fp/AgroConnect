import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { env } from '../../src/shared/config/env';
import { createTestApp, unique } from '../helpers/identityE2E';

/**
 * Límite de intentos en la recuperación de contraseña.
 *
 * `tests/env.setup.ts` fija un límite bajo (5) a propósito. Cada ruta lleva su
 * propio contador por IP: se agotan los intentos permitidos y la siguiente
 * petición debe recibir el 429 del filtro global con el código `RATE_LIMITED`.
 */
describe('Límite de intentos de recuperación de contraseña (e2e)', () => {
  let app: NestExpressApplication;
  let server: Server;

  // App nueva por prueba: los contadores del throttler viven en memoria con la app.
  beforeEach(async () => {
    ({ app, server } = await createTestApp());
  });

  afterEach(async () => {
    await app.close();
  });

  const rutas = [
    {
      ruta: '/api/v1/auth/forgot-password',
      cuerpo: () => ({ correo: `nadie.${unique()}@agroconnect.co` }),
      estadoPermitido: 202,
    },
    {
      ruta: '/api/v1/auth/reset-password',
      cuerpo: () => ({ token: 'token-inexistente', password: 'NuevaClaveSegura1' }),
      estadoPermitido: 401,
    },
  ];

  it.each(rutas)(
    'responde 429 RATE_LIMITED en POST $ruta al superar el límite de intentos',
    async ({ ruta, cuerpo, estadoPermitido }) => {
      // Los intentos dentro del límite se procesan con normalidad (sin 429).
      for (let intento = 1; intento <= env.RATE_LIMIT_MAX_ATTEMPTS; intento += 1) {
        const permitido = await request(server).post(ruta).send(cuerpo());
        expect(permitido.status).toBe(estadoPermitido);
      }

      // El siguiente intento supera el límite.
      const bloqueado = await request(server).post(ruta).send(cuerpo());

      expect(bloqueado.status).toBe(429);
      // El contrato publica Retry-After: segundos hasta que se libere la ruta.
      expect(Number(bloqueado.headers['retry-after'])).toBeGreaterThan(0);
      expect(bloqueado.body).toMatchObject({
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Demasiados intentos. Intente de nuevo más tarde.',
        },
      });
    },
  );
});
