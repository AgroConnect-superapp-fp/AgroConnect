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
 * lo marque como fallido. No imprime tokens, datos personales ni el mensaje de un
 * error del driver (puede traer usuario, host o base de la conexión): solo su tipo
 * y su código.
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

/**
 * Resumen de un error apto para el log: su tipo y su código, nunca su mensaje.
 *
 * El mensaje de un error de `pg` o de Prisma puede incluir datos de conexión
 * (usuario, host, base) o valores de la consulta (SPEC §8). Es una función local
 * y mínima a propósito: el script es autónomo y no importa módulos de la API.
 */
function summarizeError(error: unknown): { name: string; code?: string } {
  if (typeof error !== 'object' || error === null) {
    return { name: typeof error };
  }

  const constructorName = error.constructor?.name;
  const name =
    typeof constructorName === 'string' && constructorName !== '' && constructorName !== 'Object'
      ? constructorName
      : 'Error';

  if ('code' in error && (typeof error.code === 'string' || typeof error.code === 'number')) {
    return { name, code: String(error.code) };
  }
  return { name };
}

async function main(): Promise<void> {
  const connectionString = process.env['DATABASE_URL'];
  if (!connectionString) {
    logger.error('DATABASE_URL es obligatoria para purgar los tokens vencidos');
    process.exitCode = 1;
    return;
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
  // Solo el tipo y el código: ni el mensaje ni el objeto del error (ver `summarizeError`).
  logger.error({ error: summarizeError(error) }, 'La purga de tokens vencidos falló');
  process.exitCode = 1;
});
