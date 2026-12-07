import { randomUUID } from 'node:crypto';
import { MigrationSandbox } from '../helpers/migrationSandbox';

/**
 * E4: los índices por `expira_en` sobre tablas de tokens que YA tienen filas.
 *
 * Comprueba que la migración no toca ninguna fila, que crea los tres índices,
 * que el planificador puede usarlos para localizar lo vencido y que se puede
 * repetir sin error.
 */
const MIGRATION = '20261205140000_add_token_expiry_indexes';

const INDEXES = {
  refresh_tokens: 'refresh_tokens_expira_en_idx',
  password_reset_tokens: 'password_reset_tokens_expira_en_idx',
  email_verification_tokens: 'email_verification_tokens_expira_en_idx',
} as const;

describe('E4: migración de índices de vencimiento sobre tokens existentes', () => {
  let sandbox: MigrationSandbox;
  const userId = randomUUID();

  const count = async (table: string): Promise<number> => {
    const result = await sandbox.client.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM ${table}`,
    );
    return Number(result.rows[0]?.total);
  };

  const fingerprint = async (): Promise<string> => {
    const result = await sandbox.client.query<{ digest: string }>(
      `SELECT md5(
         (SELECT coalesce(string_agg(token_hash || expira_en::text || revocado::text, '|' ORDER BY token_hash), '') FROM refresh_tokens) ||
         (SELECT coalesce(string_agg(token_hash || expira_en::text, '|' ORDER BY token_hash), '') FROM password_reset_tokens) ||
         (SELECT coalesce(string_agg(token_hash || expira_en::text, '|' ORDER BY token_hash), '') FROM email_verification_tokens)
       ) AS digest`,
    );
    return result.rows[0]?.digest ?? '';
  };

  beforeEach(async () => {
    sandbox = await MigrationSandbox.create();
    await sandbox.applyBefore(MIGRATION);
    const { client } = sandbox;

    const role = await client.query<{ id: string }>(
      `SELECT id FROM roles WHERE nombre = 'productor'`,
    );
    await client.query(
      `INSERT INTO users (id, nombre_completo, documento, correo, celular, password_hash, rol_id,
                          acepta_tratamiento_datos, actualizado_en)
       VALUES ($1, 'Tokens existentes', 'DOC-E4', 'e4@example.com', '3000000004', 'hash', $2, true, now())`,
      [userId, role.rows[0]?.id],
    );

    // Tokens vencidos, vigentes y revocados: lo que ya hay en producción.
    for (let index = 0; index < 6; index += 1) {
      const familyId = randomUUID();
      await client.query(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expira_en, revocado)
         VALUES ($1, $2, $3, $4, now() + ($5 || ' days')::interval, $6)`,
        [randomUUID(), userId, `rt-${index}`, familyId, String(index - 3), index % 2 === 0],
      );
    }
    for (const table of ['password_reset_tokens', 'email_verification_tokens']) {
      for (let index = 0; index < 4; index += 1) {
        await client.query(
          `INSERT INTO ${table} (id, user_id, token_hash, expira_en)
           VALUES ($1, $2, $3, now() + ($4 || ' hours')::interval)`,
          [randomUUID(), userId, `${table}-${index}`, String(index - 2)],
        );
      }
    }
  });

  afterEach(async () => {
    await sandbox.dispose();
  });

  it('no toca ninguna fila existente', async () => {
    const before = {
      refresh: await count('refresh_tokens'),
      reset: await count('password_reset_tokens'),
      verification: await count('email_verification_tokens'),
      digest: await fingerprint(),
    };
    expect(before).toMatchObject({ refresh: 6, reset: 4, verification: 4 });

    await expect(sandbox.apply(MIGRATION)).resolves.toBeUndefined();

    expect({
      refresh: await count('refresh_tokens'),
      reset: await count('password_reset_tokens'),
      verification: await count('email_verification_tokens'),
      digest: await fingerprint(),
    }).toEqual(before);
  });

  it('crea los tres índices y el planificador puede usarlos para localizar lo vencido', async () => {
    await sandbox.apply(MIGRATION);
    const { client } = sandbox;

    const indexes = await client.query<{ tablename: string; indexname: string; indexdef: string }>(
      `SELECT tablename, indexname, indexdef FROM pg_indexes
       WHERE schemaname = $1 AND indexname = ANY($2::text[]) ORDER BY tablename`,
      [sandbox.schema, Object.values(INDEXES)],
    );
    expect(indexes.rows.map((row) => [row.tablename, row.indexname])).toEqual(
      Object.entries(INDEXES).sort(([left], [right]) => (left < right ? -1 : 1)),
    );
    for (const row of indexes.rows) {
      expect(row.indexdef).toContain('(expira_en)');
    }

    await client.query('SET enable_seqscan = off');
    for (const [table, index] of Object.entries(INDEXES)) {
      const plan = await client.query<Record<string, string>>(
        `EXPLAIN SELECT id FROM ${table} WHERE expira_en < now() ORDER BY expira_en LIMIT 10`,
      );
      const text = plan.rows.map((row) => Object.values(row)[0]).join('\n');
      expect({ table, usesIndex: text.includes(index) }).toEqual({ table, usesIndex: true });
    }
  });

  it('se puede repetir sin error (IF NOT EXISTS)', async () => {
    await sandbox.apply(MIGRATION);

    await expect(sandbox.reapply(MIGRATION)).resolves.toBeUndefined();
    expect(await count('refresh_tokens')).toBe(6);
  });
});
