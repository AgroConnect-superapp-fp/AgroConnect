import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../generated/prisma/client';
import { env } from '../shared/config/env';
import { summarizeError } from '../shared/errors/errorSummary';
import { logger } from '../shared/logger/logger';
import { attachPoolHandlers, buildPoolConfig } from './poolConfig';

/**
 * Cliente Prisma 7 con driver adapter `@prisma/adapter-pg`.
 *
 * Réplica exacta de la configuración del backend legacy
 * (`backend/src/shared/infrastructure/prisma.ts`): mismo adapter, mismo schema
 * (`DATABASE_SCHEMA`) y mismos niveles de log.
 *
 * El esquema Prisma es ÚNICO en el monorepo: `apps/api/prisma/schema.prisma`
 * es `apps/api/prisma/schema.prisma`, y el cliente
 * generado para esta aplicación vive en `apps/api/src/generated/prisma`.
 *
 * El pool de `pg` va acotado (ver `poolConfig.ts`): espera máxima de conexión,
 * tiempo máximo por sentencia, manejador de errores de las conexiones
 * inactivas y `search_path` fijado en cada conexión nueva (el SQL crudo de los
 * repositorios no califica las tablas con el schema). El cierre ordenado
 * (`onModuleDestroy`) se activa en `main.ts` con `app.enableShutdownHooks()`,
 * que reacciona a SIGTERM.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool;

  constructor() {
    const pool = new Pool(
      buildPoolConfig({
        connectionString: env.DATABASE_URL,
        schema: env.DATABASE_SCHEMA,
        sslCaPath: env.DATABASE_SSL_CA,
      }),
    );
    attachPoolHandlers(pool, logger);

    super({
      adapter: new PrismaPg(pool, {
        schema: env.DATABASE_SCHEMA,
      }),
      log: ['warn', 'error'],
    });

    this.pool = pool;
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    logger.info({ schema: env.DATABASE_SCHEMA }, 'Prisma conectado');
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.$disconnect();
    } finally {
      // El adapter puede haber cerrado ya el pool; `end()` debe ser idempotente
      // y no impedir el apagado ordenado si eso ocurre.
      await this.pool.end().catch((error: unknown) => {
        logger.debug({ error: summarizeError(error) }, 'El pool de PostgreSQL ya estaba cerrado');
      });
    }
  }
}
