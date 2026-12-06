import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { env } from './shared/config/env';
import { logger } from './shared/logger/logger';
import { PinoNestLogger } from './shared/logger/nest-logger.service';

/**
 * Punto de entrada de @agroconnect/api.
 *
 * `dotenv/config` va PRIMERO: el entorno debe estar cargado antes de que se
 * valide (`shared/config/env.ts` se evalúa al importarse).
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });

  app.useLogger(app.get(PinoNestLogger));

  // Cierre ordenado: ante SIGTERM (cada despliegue en Render) Nest deja de
  // aceptar conexiones, espera a las peticiones en curso y recién entonces
  // ejecuta `onApplicationShutdown` (PrismaService cierra el pool), en lugar de
  // cortar las peticiones a mitad.
  app.enableShutdownHooks();

  // `/health`, `/health/ready` y `/docs` viven en la raíz (como en el backend
  // legacy); el resto de la API queda bajo `/api/v1`.
  //
  // La documentación se expone en `/docs` (no en `/api/v1/docs`) porque es la
  // ruta convencional para Swagger UI y porque el contrato se consume desde
  // herramientas externas que no conocen el versionado de la API.
  app.setGlobalPrefix('api/v1', {
    exclude: ['health', 'health/ready', 'docs', 'docs/openapi.json'],
  });

  configureApp(app);

  await app.listen(env.PORT);

  logger.info(
    { port: env.PORT, environment: env.NODE_ENV },
    'AgroConnect API (NestJS) escuchando',
  );
}

bootstrap().catch((error: unknown) => {
  logger.fatal({ err: error }, 'No fue posible iniciar la API');
  process.exit(1);
});
