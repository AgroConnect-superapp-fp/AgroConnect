interface PrismaKnownError {
  code: string;
  meta?: unknown;
  message: string;
}

function isPrismaKnownError(error: unknown): error is PrismaKnownError {
  return (
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
  );
}

/**
 * Devuelve el texto que identifica la restricción única violada (P2002), o `null` si el error
 * no es una violación de unicidad. Con driver adapters el detalle puede venir en `meta.target`
 * o en `meta.driverAdapterError`, así que se inspecciona el `meta` completo y el mensaje.
 */
export function uniqueViolationTarget(error: unknown): string | null {
  if (!isPrismaKnownError(error) || error.code !== 'P2002') {
    return null;
  }
  return `${JSON.stringify(error.meta ?? {})} ${error.message}`.toLowerCase();
}

const DATABASE_UNAVAILABLE_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2021', 'P2022']);

/**
 * Causas de conectividad (`meta.driverAdapterError.cause.kind`) que Prisma
 * reporta con el código genérico P2010 ("Raw query failed") cuando la consulta
 * es SQL crudo. Con un modelo, esas mismas causas llegan como P1001, P1008 y
 * P1017 (ya incluidos arriba); con `$queryRaw` solo se distinguen por la causa.
 */
const RAW_QUERY_CONNECTIVITY_KINDS = new Set([
  'DatabaseNotReachable',
  'SocketTimeout',
  'ConnectionClosed',
]);

/**
 * Códigos de los errores de socket de Node que `pg` propaga sin envolver. Es la
 * misma lista que usa `@prisma/adapter-pg` para reconocerlos.
 */
const SOCKET_ERROR_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET']);

/**
 * SQLSTATE de un error del servidor que equivale a "la base no está
 * disponible": clase 08 (excepción de conexión), 57P01 a 57P03 (apagado
 * administrativo, caída o inicio en curso) y 53300 (demasiadas conexiones).
 */
const CONNECTION_SQLSTATE = /^(?:08[0-9A-Z]{3}|57P0[123]|53300)$/;

/** Mensajes propios de `pg` y `pg-pool` cuando una conexión se cae o no se obtiene a tiempo. */
const PG_CONNECTION_MESSAGE =
  /^(?:connection terminated(?: unexpectedly| due to connection timeout)?|timeout exceeded when trying to connect)$/i;

function readRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/** `meta.driverAdapterError.cause.kind` de un error de Prisma (driver adapters). */
function driverAdapterCauseKind(meta: unknown): string | null {
  const cause = readRecord(readRecord(readRecord(meta)?.['driverAdapterError'])?.['cause']);
  const kind = cause?.['kind'];
  return typeof kind === 'string' ? kind : null;
}

function isPrismaConnectivityError(error: unknown): boolean {
  if (!isPrismaKnownError(error)) {
    return false;
  }
  if (DATABASE_UNAVAILABLE_CODES.has(error.code)) {
    return true;
  }
  if (error.code !== 'P2010') {
    return false;
  }
  const kind = driverAdapterCauseKind(error.meta);
  return kind !== null && RAW_QUERY_CONNECTIVITY_KINDS.has(kind);
}

/** Error del servidor PostgreSQL que `pg` entrega como `DatabaseError`. */
function isConnectionDatabaseError(error: object, code: unknown): boolean {
  return (
    error.constructor?.name === 'DatabaseError' &&
    typeof code === 'string' &&
    CONNECTION_SQLSTATE.test(code)
  );
}

/**
 * Errores que `pg` lanza por sí mismo (sin pasar por Prisma). Se reconocen por
 * su código y su nombre, nunca por el texto del mensaje de cualquier error:
 *
 * - Socket de Node (`ECONNREFUSED`, `ENOTFOUND`, `ETIMEDOUT`, `ECONNRESET`):
 *   se exige además `syscall` (la comprobación que hace `@prisma/adapter-pg`).
 *   nodemailer reescribe el código de sus fallos de conexión (`ESOCKET`,
 *   `EDNS`, `ECONNECTION`) y les añade `command`, de modo que un SMTP caído ya
 *   no se confunde con una base caída; el `ETIMEDOUT` propio de nodemailer
 *   tampoco coincide porque lleva `command` y no `syscall`.
 * - `DatabaseError` con un SQLSTATE de conexión.
 * - Los mensajes propios de `pg` y `pg-pool` (`Connection terminated ...`,
 *   `timeout exceeded when trying to connect`), que no traen código.
 */
function isPgDriverConnectivityError(error: unknown): boolean {
  const record = readRecord(error);
  if (!record) {
    return false;
  }

  const { code, syscall, command, message } = record;
  if (
    typeof code === 'string' &&
    SOCKET_ERROR_CODES.has(code) &&
    typeof syscall === 'string' &&
    typeof command !== 'string'
  ) {
    return true;
  }

  if (isConnectionDatabaseError(record, code)) {
    return true;
  }

  return typeof message === 'string' && PG_CONNECTION_MESSAGE.test(message);
}

/**
 * Detecta errores de infraestructura de base de datos que deben responder 503
 * (servicio temporalmente no disponible), no 500.
 *
 * Solo reconoce errores de Prisma y del driver `pg`. Un fallo de SMTP o de red
 * hacia un tercero (aunque su mensaje diga ECONNREFUSED o ENOTFOUND) sigue
 * siendo un error inesperado: 500 con log.
 */
export function isDatabaseUnavailable(error: unknown): boolean {
  return isPrismaConnectivityError(error) || isPgDriverConnectivityError(error);
}

/** Detecta P2025 (registro no encontrado durante update/delete). */
export function isPrismaNotFound(error: unknown): boolean {
  return isPrismaKnownError(error) && error.code === 'P2025';
}

/** SQLSTATE de PostgreSQL para la violación de una restricción CHECK. */
const CHECK_VIOLATION_SQLSTATE = '23514';

/**
 * Lee el SQLSTATE del `meta` de un error de Prisma.
 *
 * Con driver adapters, el error de Postgres viaja en `meta.code` (p. ej.
 * `23514` para un CHECK violado) y el detalle en `meta.message`.
 */
function readMetaCode(meta: unknown): string | null {
  if (typeof meta !== 'object' || meta === null) {
    return null;
  }

  const record = meta as Record<string, unknown>;
  const code = record['code'];
  return typeof code === 'string' ? code : null;
}

/**
 * Detecta la violación de un CHECK de PostgreSQL (SQLSTATE 23514).
 *
 * Es el caso de una geometría inválida (polígono auto-intersectado o
 * degenerado): el error debe traducirse a un 422 de dominio, nunca a un 500.
 */
export function isCheckConstraintViolation(error: unknown): boolean {
  if (!isPrismaKnownError(error)) {
    return false;
  }

  if (readMetaCode(error.meta) === CHECK_VIOLATION_SQLSTATE) {
    return true;
  }

  return /violates check constraint|check constraint/i.test(error.message);
}

/**
 * Extrae el nombre de la restricción CHECK violada (o `null` si no se puede
 * determinar). Permite responder con un mensaje específico para cada CHECK.
 */
export function checkConstraintName(error: unknown): string | null {
  if (!isPrismaKnownError(error)) {
    return null;
  }

  const match = /constraint "([^"]+)"/i.exec(error.message);
  return match?.[1] ?? null;
}
