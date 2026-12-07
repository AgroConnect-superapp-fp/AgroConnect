import net from 'node:net';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../../../src/app.setup';
import { AllExceptionsFilter } from '../../../src/shared/errors/all-exceptions.filter';
import { logger } from '../../../src/shared/logger/logger';

/**
 * Regresión del límite de cuerpo JSON.
 *
 * El parser de body-parser rechaza con 413 antes de que la petición llegue al
 * router. Esta prueba demuestra dos cosas en una app Nest real:
 *  - el 413 conserva el contrato de errores de la API;
 *  - CORS se ejecutó antes del parser, así que el navegador puede leer la
 *    respuesta de error en lugar de reportar un fallo CORS.
 */
describe('configureApp — cuerpo JSON y CORS', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({}).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde 413 con contrato de errores y cabeceras CORS para un JSON > 32kb', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', 'http://localhost:5173')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ x: 'a'.repeat(40_000) }));

    expect(response.status).toBe(413);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-expose-headers']).toBe('x-correlation-id');
    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'El cuerpo de la petición supera el límite de 32kb.',
      },
      correlationId: expect.any(String),
    });
  });
});

/**
 * Petición abortada (C12).
 *
 * Con una conexión móvil que se corta a mitad del cuerpo, body-parser falla con
 * `request.aborted`. Esa condición llegaba al filtro global como «Error no
 * controlado» (500 con log de nivel error). El cliente ya no está para leer una
 * respuesta, así que debe terminar en silencio: debug, sin 500 y sin error.
 *
 * La app lleva el filtro global real (`APP_FILTER`), como en producción.
 */
describe('configureApp — petición abortada por el cliente', () => {
  let app: NestExpressApplication;
  let port: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
  });

  /** Envía las cabeceras y la mitad del cuerpo, y corta la conexión. */
  async function abortarPeticion(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1', () => {
        socket.write(
          'POST /api/v1/auth/login HTTP/1.1\r\n' +
            'Host: localhost\r\n' +
            'Content-Type: application/json\r\n' +
            'Content-Length: 1000\r\n' +
            '\r\n' +
            '{"correo":"a@exam',
        );
        setTimeout(() => {
          socket.destroy();
          resolve();
        }, 100);
      });
      socket.on('error', reject);
    });
  }

  async function esperar(condicion: () => boolean, tiempoMs = 3_000): Promise<void> {
    const limite = Date.now() + tiempoMs;
    while (!condicion()) {
      if (Date.now() > limite) {
        throw new Error('La condición no se cumplió a tiempo');
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it('termina sin 500 ni log de error: solo constancia a nivel debug', async () => {
    const debug = jest.spyOn(logger, 'debug').mockImplementation(() => undefined);
    const error = jest.spyOn(logger, 'error').mockImplementation(() => undefined);

    await abortarPeticion();
    await esperar(() => debug.mock.calls.length > 0);

    const [contexto, mensaje] = debug.mock.calls[0] as unknown as [Record<string, unknown>, string];
    expect(mensaje).toBe('La petición fue abortada por el cliente antes de enviar todo el cuerpo');
    expect(contexto).toMatchObject({ correlationId: expect.any(String) });
    expect(error).not.toHaveBeenCalled();

    debug.mockRestore();
    error.mockRestore();
  });

  it('el servidor sigue atendiendo peticiones después de una abortada', async () => {
    await abortarPeticion();

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ x: 'a'.repeat(40_000) }));

    expect(response.status).toBe(413);
  });
});
