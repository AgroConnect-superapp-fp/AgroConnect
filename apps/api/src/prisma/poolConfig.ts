import type { Pool, PoolConfig } from 'pg';
import { summarizeError } from '../shared/errors/errorSummary';

/**
 * Espera máxima para obtener una conexión del pool. Con el valor por defecto
 * de `pg` (0, sin límite) las peticiones se encolan sin fin si la base no
 * responde o el pool está agotado; con límite, fallan a los 5 s.
 */
export const POOL_CONNECTION_TIMEOUT_MS = 5_000;

/**
 * Tiempo máximo de una sentencia en el servidor (`statement_timeout`).
 *
 * `pg` lo recibe como opción del cliente (`Config.statement_timeout`, también
 * válida en el `Pool`) y lo envía en el arranque de cada sesión; el servidor
 * cancela la sentencia que lo supere (SQLSTATE 57014).
 */
export const POOL_STATEMENT_TIMEOUT_MS = 10_000;

/** Una conexión inactiva se cierra pasado este tiempo (por defecto de `pg`: 10 s). */
export const POOL_IDLE_TIMEOUT_MS = 30_000;

export interface PoolSettings {
  readonly connectionString: string;
}

/**
 * Opciones del `Pool` de `pg` que usa Prisma (driver adapter).
 *
 * Es una función pura (sin conexión) para poder comprobar las opciones en
 * pruebas unitarias.
 */
export function buildPoolConfig(settings: PoolSettings): PoolConfig {
  return {
    connectionString: settings.connectionString,
    connectionTimeoutMillis: POOL_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: POOL_IDLE_TIMEOUT_MS,
    statement_timeout: POOL_STATEMENT_TIMEOUT_MS,
  };
}

/** Parte del logger que necesita el pool (Pino la cumple). */
export interface PoolLogger {
  error(context: Record<string, unknown>, message: string): void;
}

/**
 * Registra los manejadores del pool.
 *
 * - `error`: una conexión inactiva puede fallar (reinicio o corte de red del
 *   servidor). El pool re-emite el error y, sin manejador, Node lo trata como
 *   excepción no capturada y termina el proceso. El pool retira la conexión
 *   por su cuenta; aquí solo se deja constancia.
 *
 * Nunca se registra el error completo: `pg` adjunta el cliente (`err.client`)
 * con los parámetros de conexión, así que se registra solo su resumen y el
 * mensaje del driver.
 */
export function attachPoolHandlers(pool: Pick<Pool, 'on'>, log: PoolLogger): void {
  pool.on('error', (error: Error) => {
    log.error(
      { error: summarizeError(error), reason: error.message },
      'Error en una conexión inactiva del pool de PostgreSQL',
    );
  });
}
