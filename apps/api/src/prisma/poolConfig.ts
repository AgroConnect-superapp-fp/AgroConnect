import type { ClientBase, Pool, PoolConfig } from 'pg';
import { isValidDatabaseSchema } from '../shared/config/databaseSchema';
import { readCaCertificate } from '../shared/config/sslCa';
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

/**
 * Sentencia que fija el `search_path` de una conexión.
 *
 * Prisma califica con el schema las consultas que genera, pero el SQL crudo
 * (`$queryRaw` con `FROM plots`, `ST_*`) no: el adapter solo informa el
 * `schemaName` y no toca el `search_path`. Con `DATABASE_SCHEMA` distinto de
 * `public` ese SQL no encuentra las tablas. `public` se deja como segundo
 * elemento para que las funciones y tipos de PostGIS sigan resolviéndose.
 *
 * El identificador va entre comillas porque `SET` no admite parámetros; por
 * eso se vuelve a validar aquí (defensa en profundidad: `env.ts` ya lo valida).
 */
export function searchPathStatement(schema: string): string {
  if (!isValidDatabaseSchema(schema)) {
    throw new Error('DATABASE_SCHEMA no es un identificador válido para search_path');
  }
  return `SET search_path TO "${schema}", public`;
}

/**
 * Sentencia que fija la zona horaria de la sesión en UTC.
 *
 * El adaptador de Prisma (`@prisma/adapter-pg`) escribe cada `Date` como texto UTC
 * y lee cada `timestamptz` suponiendo que la sesión está en UTC: reemplaza el
 * desfase del texto por `+00:00`. Si la sesión usa otra zona (la zona del
 * servidor, `ALTER DATABASE ... SET timezone`, `ALTER ROLE ...`, `PGTZ`), los
 * instantes de las columnas `timestamptz` (`audit_events.occurred_at` y las demás
 * columnas de instante) se leen desplazados esas horas, sin ningún error. Nada
 * impedía esa configuración; ahora cada conexión la fija.
 *
 * Mismo mecanismo y mismo supuesto que `search_path`: un `SET` de sesión en
 * `onConnect`, no el parámetro de arranque `options=-c timezone=UTC`, que algunos
 * poolers rechazan. Supone conexiones de sesión: un pooler en modo transacción
 * (PgBouncer en `transaction`) no conserva los `SET` entre transacciones.
 */
export const SESSION_TIME_ZONE_STATEMENT = "SET TIME ZONE 'UTC'";

/**
 * `onConnect` mínimo para los scripts operativos y el seed: solo fija la zona
 * horaria. No usan `buildPoolConfig` porque este también acota las sentencias a
 * 10 s (`statement_timeout`), un límite pensado para peticiones HTTP que cambiaría
 * el comportamiento de una purga o de un seed.
 */
export async function setSessionTimeZone(client: ClientBase): Promise<void> {
  await client.query(SESSION_TIME_ZONE_STATEMENT);
}

export interface PoolSettings {
  readonly connectionString: string;
  /** Schema de la aplicación (`DATABASE_SCHEMA`); ya validado por `env.ts`. */
  readonly schema: string;
  /** Ruta al PEM de la CA que firma el certificado del servidor (`DATABASE_SSL_CA`). */
  readonly sslCaPath?: string;
}

/** Parámetros de TLS que `pg` lee de la cadena de conexión (libpq). */
const SSL_URL_PARAMS = ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert'] as const;

/**
 * TLS con una CA privada.
 *
 * `ssl: { ca }` por sí solo NO basta: `pg` aplica los parámetros ssl* de la
 * cadena de conexión por encima de la opción `ssl` (con `?sslmode=require` el
 * `ssl` explícito queda en `{}` y la CA se pierde; con `sslmode=disable` queda
 * en `false`). Por eso se quitan de la URL y la conexión usa solo la CA dada,
 * con verificación completa del servidor (certificado y nombre de host).
 * Documentado: `DATABASE_SSL_CA` tiene prioridad sobre los parámetros ssl* de
 * `DATABASE_URL`.
 *
 * El contenido del PEM solo viaja dentro de `ssl.ca`; no se registra nunca.
 */
function privateCaOptions(
  connectionString: string,
  caPath: string,
): Pick<PoolConfig, 'connectionString' | 'ssl'> {
  const ca = readCaCertificate(caPath);

  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    // Sin eco de la cadena: lleva la contraseña.
    throw new Error('DATABASE_URL no es una URL válida: no se puede aplicar DATABASE_SSL_CA');
  }
  for (const param of SSL_URL_PARAMS) {
    url.searchParams.delete(param);
  }

  return { connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true } };
}

/**
 * Opciones del `Pool`: `PoolConfig` con `onConnect` tipado como asíncrono.
 * `@types/pg` lo declara `void`, pero `pg-pool` (3.14) espera la promesa que
 * devuelve antes de entregar la conexión.
 */
export type PoolOptions = Omit<PoolConfig, 'onConnect'> & {
  onConnect?: (client: ClientBase) => Promise<void>;
};

/**
 * Opciones del `Pool` de un script operativo o del seed: la conexión y la zona
 * horaria en UTC (`setSessionTimeZone`). Se devuelve como `PoolOptions` porque
 * `@types/pg` declara `onConnect` como `void` aunque `pg-pool` espera la promesa.
 */
export function scriptPoolConfig(connectionString: string): PoolOptions {
  return { connectionString, onConnect: setSessionTimeZone };
}

/**
 * Opciones del `Pool` de `pg` que usa Prisma (driver adapter).
 *
 * Es una función pura (sin conexión) para poder comprobar las opciones en
 * pruebas unitarias.
 *
 * `onConnect` fija el `search_path` y la zona horaria (UTC, ver
 * `SESSION_TIME_ZONE_STATEMENT`) de CADA conexión nueva ANTES de que el
 * pool la entregue, así que ninguna consulta puede ejecutarse sin él. Se usa
 * en lugar de `pool.on('connect', ...)`: ese evento no espera al `SET`, la
 * primera consulta de la aplicación llega con el cliente ya ocupado (`pg` 8.23
 * lo marca obsoleto y `pg@9` lo hará fallar) y un error del `SET` se perdería.
 * Con `onConnect`, si la sentencia falla el pool descarta la conexión y le
 * devuelve el error a quien la pidió.
 *
 * Sin `sslCaPath` la cadena de conexión se usa tal cual. Con él, ver
 * `privateCaOptions`.
 */
export function buildPoolConfig(settings: PoolSettings): PoolOptions {
  const searchPath = searchPathStatement(settings.schema);
  const connection = settings.sslCaPath
    ? privateCaOptions(settings.connectionString, settings.sslCaPath)
    : { connectionString: settings.connectionString };

  return {
    ...connection,
    connectionTimeoutMillis: POOL_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: POOL_IDLE_TIMEOUT_MS,
    statement_timeout: POOL_STATEMENT_TIMEOUT_MS,
    onConnect: async (client) => {
      await client.query(searchPath);
      await setSessionTimeZone(client);
    },
  };
}

/** Parte del logger que necesita el pool (Pino la cumple). */
export interface PoolLogger {
  error(context: Record<string, unknown>, message: string): void;
}

/**
 * Registra el manejador de errores del pool.
 *
 * Una conexión inactiva puede fallar (reinicio o corte de red del servidor).
 * El pool re-emite el error y, sin manejador, Node lo trata como excepción no
 * capturada y termina el proceso. El pool retira la conexión por su cuenta;
 * aquí solo se deja constancia.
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
