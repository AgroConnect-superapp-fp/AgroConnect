import { Prisma, PrismaClient } from '../../../../generated/prisma/client';
import type {
  ExpiredTokenPurger,
  PurgeableTokenKind,
  TokenPurgePolicy,
} from '../../domain/interfaces/ExpiredTokenPurger';

/** Identificador de PostgreSQL sin comillas ni espacios (el schema se interpola entre comillas). */
const SCHEMA_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

/** Tablas de las que se purgan los tokens de un solo uso (no tienen familias). */
const ONE_TIME_TOKEN_TABLES = {
  password_reset: 'password_reset_tokens',
  email_verification: 'email_verification_tokens',
} as const;

/**
 * Purga de tokens vencidos sobre Prisma + SQL crudo (E4).
 *
 * Cada lote es UNA sentencia `WITH lote AS MATERIALIZED (SELECT ... LIMIT n
 * FOR UPDATE SKIP LOCKED) DELETE ... USING lote`: es atómica, no mantiene
 * transacciones largas y, gracias al índice por `expira_en`, recorre solo el
 * rango vencido. `FOR UPDATE SKIP LOCKED` hace que dos purgas simultáneas (o una
 * fila que otro proceso está tocando) no se bloqueen entre sí: cada una toma
 * filas distintas.
 *
 * El lote se elige en una CTE `MATERIALIZED` a propósito. Con la forma
 * `DELETE ... WHERE id IN (SELECT ... LIMIT n FOR UPDATE)`, si las estadísticas
 * de la tabla están desactualizadas PostgreSQL puede planificar un Nested Loop
 * que vuelve a ejecutar la subconsulta por cada fila de la tabla; las filas que
 * el mismo DELETE ya borró se saltan al bloquear de nuevo, cada reejecución trae
 * otras `n` filas y el lote termina borrando muchas más de `n` (todas las
 * vencidas en el peor caso), justo lo que el lote quiere evitar. `MATERIALIZED`
 * obliga a calcular la selección una sola vez; sin la palabra, PostgreSQL puede
 * fusionar la CTE con la sentencia principal. Lo cubre la prueba «el lote
 * respeta su tamaño aunque las estadísticas estén desactualizadas».
 *
 * El SQL crudo de Prisma no hereda el schema de `DATABASE_SCHEMA` (el adapter
 * solo lo usa para las consultas que genera), así que las tablas se califican
 * aquí. El schema se valida como identificador antes de interpolarlo; los
 * demás valores viajan como parámetros vinculados.
 *
 * Los instantes se envían como texto ISO-8601 con `Z` y se convierten con
 * `::timestamptz`. Las columnas `expira_en` son `timestamptz` (E5), así que
 * cada comparación es entre instantes absolutos y no depende de la zona de la
 * sesión.
 */
export class PrismaExpiredTokenPurger implements ExpiredTokenPurger {
  private readonly schema: string;

  constructor(
    private readonly prisma: PrismaClient,
    schema = 'public',
  ) {
    if (!SCHEMA_IDENTIFIER.test(schema)) {
      throw new Error('El schema de la base de datos no es un identificador válido');
    }
    this.schema = schema;
  }

  async purgeBatch(
    kind: PurgeableTokenKind,
    policy: TokenPurgePolicy,
    limit: number,
  ): Promise<number> {
    if (kind === 'refresh') {
      return this.purgeRefreshTokens(policy, limit);
    }
    return this.purgeOneTimeTokens(ONE_TIME_TOKEN_TABLES[kind], policy, limit);
  }

  /** Tablas propias calificadas con el schema; el nombre sale de una lista fija. */
  private table(name: string): Prisma.Sql {
    return Prisma.raw(`"${this.schema}"."${name}"`);
  }

  private async purgeOneTimeTokens(
    tableName: string,
    policy: TokenPurgePolicy,
    limit: number,
  ): Promise<number> {
    const table = this.table(tableName);
    const now = policy.now.toISOString();

    return this.prisma.$executeRaw`
      WITH lote AS MATERIALIZED (
        SELECT id
        FROM ${table}
        WHERE expira_en < ${now}::timestamptz
        ORDER BY expira_en
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM ${table} AS purgable
      USING lote
      WHERE purgable.id = lote.id
    `;
  }

  /**
   * Un refresh token se borra cuando se cumple CUALQUIERA de estas reglas:
   * - Se rotó hace más que la ventana de retención (`rotated_at` anterior al
   *   corte), aunque su familia siga viva: cada refresh de una sesión activa deja
   *   una fila rotada y, sin esta regla, la cadena crecería sin límite.
   * - Venció y NO está revocado (sesión abandonada), o venció hace más que la
   *   ventana de retención y SÍ está revocado (se conserva ese tiempo como
   *   evidencia de reuso), y además ningún token de su familia sigue vigente.
   *
   * Un token vigente, o rotado dentro de la ventana, se conserva siempre.
   */
  private async purgeRefreshTokens(policy: TokenPurgePolicy, limit: number): Promise<number> {
    const table = this.table('refresh_tokens');
    const now = policy.now.toISOString();
    const retentionCutoff = new Date(
      policy.now.getTime() - policy.revokedRetentionMs,
    ).toISOString();

    return this.prisma.$executeRaw`
      WITH lote AS MATERIALIZED (
        SELECT token.id
        FROM ${table} token
        WHERE token.rotated_at < ${retentionCutoff}::timestamptz
          OR (
            token.expira_en < ${now}::timestamptz
            AND (token.revocado = false OR token.expira_en < ${retentionCutoff}::timestamptz)
            AND NOT EXISTS (
              SELECT 1
              FROM ${table} live
              WHERE live.family_id = token.family_id
                AND live.revocado = false
                AND live.expira_en >= ${now}::timestamptz
            )
          )
        ORDER BY token.expira_en
        LIMIT ${limit}
        FOR UPDATE OF token SKIP LOCKED
      )
      DELETE FROM ${table} AS purgable
      USING lote
      WHERE purgable.id = lote.id
    `;
  }
}
