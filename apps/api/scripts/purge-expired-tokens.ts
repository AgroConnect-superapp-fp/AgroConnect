/**
 * Purga por lotes los tokens vencidos (E4): refresh tokens, tokens de
 * recuperación de contraseña y tokens de verificación de correo.
 *
 * Uso:
 *   DATABASE_URL=... DATABASE_SCHEMA=agroconnect \
 *     npm run purge:tokens -w @agroconnect/api
 *
 * No se programa dentro de la aplicación: lo agenda un planificador externo
 * (cron del host, tarea programada de la plataforma). Es idempotente y seguro
 * de repetir o de ejecutar dos veces a la vez. Registra con Pino cuántas filas
 * borró de cada tabla y termina con código 1 si falla, para que el planificador
 * lo marque como fallido. No imprime tokens ni datos personales.
 *
 * Es autónomo a propósito: solo necesita `DATABASE_URL` (y, opcionalmente,
 * `DATABASE_SCHEMA` y `LOG_LEVEL`). No importa `env` de la API, que valida y
 * exige los secretos JWT, SMTP y CORS: un proceso que solo borra filas vencidas
 * no debe recibir secretos que firman sesiones (mínimo privilegio).
 */
import 'dotenv/config';
import pino from 'pino';
import { PurgeExpiredTokensUseCase } from '../src/modules/identity/application/use-cases/PurgeExpiredTokensUseCase';
import { PrismaExpiredTokenPurger } from '../src/modules/identity/infrastructure/repositories/PrismaExpiredTokenPurger';
import { createPrismaContext } from './lib/prisma';

const LOG_LEVELS: ReadonlySet<string> = new Set([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
]);

const requestedLevel = process.env['LOG_LEVEL'];

const logger = pino({
  level: requestedLevel !== undefined && LOG_LEVELS.has(requestedLevel) ? requestedLevel : 'info',
  base: { service: 'agroconnect-purge-tokens' },
  timestamp: pino.stdTimeFunctions.isoTime,
});

async function main(): Promise<void> {
  const connectionString = process.env['DATABASE_URL'];
  if (!connectionString) {
    throw new Error('DATABASE_URL es obligatoria para purgar los tokens vencidos.');
  }
  const schema = process.env['DATABASE_SCHEMA'] ?? 'public';

  const startedAt = Date.now();
  const context = createPrismaContext(connectionString, schema);

  try {
    const useCase = new PurgeExpiredTokensUseCase(
      new PrismaExpiredTokenPurger(context.prisma, schema),
    );
    const report = await useCase.execute();

    logger.info(
      {
        refreshTokens: report.refreshTokens,
        passwordResetTokens: report.passwordResetTokens,
        emailVerificationTokens: report.emailVerificationTokens,
        total: report.total,
        batches: report.batches,
        durationMs: Date.now() - startedAt,
      },
      'Purga de tokens vencidos completada',
    );

    if (report.truncated) {
      logger.warn(
        { batches: report.batches },
        'La purga alcanzó el máximo de lotes: pueden quedar tokens vencidos; ejecútala de nuevo',
      );
    }
  } finally {
    await context.close();
  }
}

main().catch((error: unknown) => {
  // El mensaje del error no lleva datos personales: la purga solo maneja
  // instantes y contadores. Se registra el tipo y el motivo, nunca el objeto.
  logger.error(
    {
      errorType: error instanceof Error ? error.name : 'Unknown',
      reason: error instanceof Error ? error.message : 'Error desconocido',
    },
    'La purga de tokens vencidos falló',
  );
  process.exitCode = 1;
});
