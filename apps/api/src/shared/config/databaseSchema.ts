/**
 * Nombre de schema de PostgreSQL admitido por la API: minúsculas, dígitos y
 * guion bajo, sin empezar por un dígito. Es una lista corta a propósito: el
 * nombre se interpola entre comillas en `SET search_path` (no admite
 * parámetros) y no debe poder cerrar esas comillas.
 */
export const DATABASE_SCHEMA_PATTERN = /^[a-z_][a-z0-9_]*$/;

/** PostgreSQL trunca en silencio los identificadores de más de 63 bytes. */
export const DATABASE_SCHEMA_MAX_LENGTH = 63;

export function isValidDatabaseSchema(value: string): boolean {
  return value.length <= DATABASE_SCHEMA_MAX_LENGTH && DATABASE_SCHEMA_PATTERN.test(value);
}
