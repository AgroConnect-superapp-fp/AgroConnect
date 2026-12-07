import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { MigrationSandbox } from '../helpers/migrationSandbox';

/**
 * E5: `timestamp` → `timestamptz` sobre datos existentes.
 *
 * Se aplican las migraciones ANTERIORES en un schema desechable, se insertan
 * filas con instantes conocidos (como las escribe Prisma: texto UTC sin zona) y
 * después se aplica la migración nueva. Cada instante debe conservarse al
 * milisegundo, sin importar la zona de la sesión que ejecuta la migración.
 */
const MIGRATION = '20261206120000_convert_timestamps_to_timestamptz';

/** Instantes UTC con milisegundos: 29 de febrero, fin de año, cambio de siglo, 2038. */
const INSTANT = {
  a: '2026-03-01T12:34:56.789Z',
  b: '2024-02-29T23:59:59.999Z',
  c: '2026-12-31T23:59:59.999Z',
  d: '1999-12-31T23:59:59.000Z',
  e: '2038-01-19T03:14:08.001Z',
  f: '2026-06-15T00:00:00.000Z',
  g: '2026-11-01T05:30:00.123Z',
  h: '2026-07-04T18:45:10.456Z',
} as const;

/** Lo que escribe Prisma en una columna sin zona: el instante UTC como texto. */
const naive = (iso: string | null): string | null =>
  iso === null ? null : iso.replace('T', ' ').replace('Z', '');

const POLYGON_SALENTO =
  'POLYGON((-75.488 4.643, -75.486 4.643, -75.486 4.645, -75.488 4.645, -75.488 4.643))';

/** Las 17 columnas que debe convertir la migración, por tabla. */
const CONVERTED_COLUMNS: Record<string, string[]> = {
  users: ['fecha_registro', 'actualizado_en', 'correo_verificado_en'],
  refresh_tokens: ['expira_en', 'rotated_at', 'creado_en'],
  password_reset_tokens: ['expira_en', 'usado_en', 'creado_en'],
  email_verification_tokens: ['expira_en', 'usado_en', 'creado_en'],
  products: ['created_at', 'updated_at'],
  plots: ['created_at', 'updated_at', 'deleted_at'],
};

interface Tracked {
  table: string;
  id: string;
  column: string;
  iso: string | null;
}

describe.each(['UTC', 'America/Bogota', 'Asia/Tokyo'])(
  'E5: migración a timestamptz con la sesión en %s',
  (timeZone) => {
    let sandbox: MigrationSandbox;
    const tracked: Tracked[] = [];
    const ids = {
      user: randomUUID(),
      plotA: randomUUID(),
      plotB: randomUUID(),
    };
    const expectedRows: Record<string, number> = {
      users: 1,
      refresh_tokens: 2,
      password_reset_tokens: 2,
      email_verification_tokens: 2,
      products: 1,
      plots: 2,
    };

    const track = (table: string, id: string, values: Record<string, string | null>): void => {
      for (const [column, iso] of Object.entries(values)) {
        tracked.push({ table, id, column, iso });
      }
    };

    beforeAll(async () => {
      sandbox = await MigrationSandbox.create(timeZone);
      const { client } = sandbox;
      await sandbox.applyBefore(MIGRATION);

      const role = await client.query<{ id: string }>(
        `SELECT id FROM roles WHERE nombre = 'productor'`,
      );
      const roleId = role.rows[0]?.id;
      if (!roleId) {
        throw new Error('La migración inicial no sembró el rol productor');
      }

      // --- Filas «antiguas», con los 17 instantes (y los NULL) ---
      const user = {
        fecha_registro: INSTANT.a,
        actualizado_en: INSTANT.b,
        correo_verificado_en: INSTANT.c,
      };
      await client.query(
        `INSERT INTO users (id, nombre_completo, documento, correo, celular, password_hash, rol_id,
                            acepta_tratamiento_datos, fecha_registro, actualizado_en, correo_verificado_en)
         VALUES ($1, 'Instantes E5', 'DOC-E5', 'e5@example.com', '3000000005', 'hash', $2, true, $3, $4, $5)`,
        [
          ids.user,
          roleId,
          naive(user.fecha_registro),
          naive(user.actualizado_en),
          naive(user.correo_verificado_en),
        ],
      );
      track('users', ids.user, user);

      const refreshWithRotation = randomUUID();
      const refreshWithoutRotation = randomUUID();
      await client.query(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expira_en, rotated_at, creado_en)
         VALUES ($1, $2, 'rt-e5-1', $3, $4, $5, $6), ($7, $2, 'rt-e5-2', $8, $9, NULL, $10)`,
        [
          refreshWithRotation,
          ids.user,
          randomUUID(),
          naive(INSTANT.d),
          naive(INSTANT.e),
          naive(INSTANT.f),
          refreshWithoutRotation,
          randomUUID(),
          naive(INSTANT.g),
          naive(INSTANT.h),
        ],
      );
      track('refresh_tokens', refreshWithRotation, {
        expira_en: INSTANT.d,
        rotated_at: INSTANT.e,
        creado_en: INSTANT.f,
      });
      track('refresh_tokens', refreshWithoutRotation, {
        expira_en: INSTANT.g,
        rotated_at: null,
        creado_en: INSTANT.h,
      });

      for (const [table, prefix] of [
        ['password_reset_tokens', 'pr'],
        ['email_verification_tokens', 'ev'],
      ] as const) {
        const used = randomUUID();
        const unused = randomUUID();
        await client.query(
          `INSERT INTO ${table} (id, user_id, token_hash, expira_en, usado_en, creado_en)
           VALUES ($1, $2, '${prefix}-e5-1', $3, $4, $5), ($6, $2, '${prefix}-e5-2', $7, NULL, $8)`,
          [
            used,
            ids.user,
            naive(INSTANT.a),
            naive(INSTANT.b),
            naive(INSTANT.c),
            unused,
            naive(INSTANT.d),
            naive(INSTANT.e),
          ],
        );
        track(table, used, { expira_en: INSTANT.a, usado_en: INSTANT.b, creado_en: INSTANT.c });
        track(table, unused, { expira_en: INSTANT.d, usado_en: null, creado_en: INSTANT.e });
      }

      const productId = randomUUID();
      await client.query(
        `INSERT INTO products (id, name, owner, department, municipality, crop, area_hectares,
                               productivity, lat, lng, created_at, updated_at)
         VALUES ($1, 'Café E5', 'Finca E5', 'Quindío', 'Salento', 'coffee', 2.5, 80, 4.64, -75.48, $2, $3)`,
        [productId, naive(INSTANT.f), naive(INSTANT.g)],
      );
      track('products', productId, { created_at: INSTANT.f, updated_at: INSTANT.g });

      await client.query(
        `INSERT INTO plots (id, name, municipality, department, farmer_id, geom, created_at, updated_at, deleted_at)
         VALUES ($1, 'Lote activo', 'Salento', 'Quindío', $3, ST_GeomFromText($4, 4326), $5, $6, NULL),
                ($2, 'Lote borrado', 'Salento', 'Quindío', $3, ST_GeomFromText($4, 4326), $7, $8, $9)`,
        [
          ids.plotA,
          ids.plotB,
          ids.user,
          POLYGON_SALENTO,
          naive(INSTANT.a),
          naive(INSTANT.b),
          naive(INSTANT.c),
          naive(INSTANT.d),
          naive(INSTANT.e),
        ],
      );
      track('plots', ids.plotA, { created_at: INSTANT.a, updated_at: INSTANT.b, deleted_at: null });
      track('plots', ids.plotB, {
        created_at: INSTANT.c,
        updated_at: INSTANT.d,
        deleted_at: INSTANT.e,
      });

      // --- La migración que se prueba ---
      await sandbox.apply(MIGRATION);
    });

    afterAll(async () => {
      await sandbox.dispose();
    });

    it('prepara los 17 instantes (más NULL) que debe conservar', () => {
      const withValue = tracked.filter((item) => item.iso !== null);
      const nulls = tracked.filter((item) => item.iso === null);
      expect(new Set(tracked.map((item) => `${item.table}.${item.column}`)).size).toBe(17);
      expect(withValue.length).toBeGreaterThanOrEqual(17);
      expect(nulls.length).toBe(4);
    });

    it('conserva cada instante exactamente (milisegundos incluidos)', async () => {
      const { client } = sandbox;

      for (const { table, id, column, iso } of tracked) {
        const result = await client.query<{
          utc: string | null;
          epoch_ms: string | null;
          is_null: boolean;
          same_instant: boolean | null;
        }>(
          `SELECT to_char("${column}" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS utc,
                  (extract(epoch FROM "${column}") * 1000)::bigint AS epoch_ms,
                  "${column}" IS NULL AS is_null,
                  ("${column}" = $2::timestamptz) AS same_instant
           FROM "${table}" WHERE id = $1`,
          [id, iso ?? '1970-01-01T00:00:00.000Z'],
        );
        const row = result.rows[0];
        const label = `${table}.${column}`;
        expect({ label, row: row ? 'existe' : 'falta' }).toEqual({ label, row: 'existe' });

        if (iso === null) {
          expect({ label, isNull: row?.is_null }).toEqual({ label, isNull: true });
        } else {
          expect({ label, utc: row?.utc }).toEqual({ label, utc: iso });
          expect({ label, epochMs: Number(row?.epoch_ms) }).toEqual({
            label,
            epochMs: Date.parse(iso),
          });
          expect({ label, same: row?.same_instant }).toEqual({ label, same: true });
        }
      }
    });

    it('las 17 columnas quedan en timestamptz(3) y no sobra ninguna columna sin zona', async () => {
      const result = await sandbox.client.query<{
        table_name: string;
        column_name: string;
        data_type: string;
        datetime_precision: number;
      }>(
        `SELECT table_name, column_name, data_type, datetime_precision
         FROM information_schema.columns
         WHERE table_schema = $1 AND data_type LIKE 'timestamp%'
         ORDER BY table_name, column_name`,
        [sandbox.schema],
      );

      const converted = result.rows.filter((row) => row.table_name in CONVERTED_COLUMNS);
      expect(converted).toHaveLength(17);
      for (const row of converted) {
        expect(CONVERTED_COLUMNS[row.table_name]).toContain(row.column_name);
        expect({ ...row, data_type: row.data_type }).toMatchObject({
          data_type: 'timestamp with time zone',
          datetime_precision: 3,
        });
      }
      expect(result.rows.filter((row) => row.data_type === 'timestamp without time zone')).toEqual(
        [],
      );
    });

    it('no pierde filas y conserva los índices, los defaults y los triggers', async () => {
      const { client, schema } = sandbox;

      for (const [table, expected] of Object.entries(expectedRows)) {
        const count = await client.query<{ total: string }>(
          `SELECT count(*)::text AS total FROM "${table}"`,
        );
        expect({ table, total: Number(count.rows[0]?.total) }).toEqual({ table, total: expected });
      }

      const indexes = await client.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE schemaname = $1`,
        [schema],
      );
      expect(indexes.rows.map((row) => row.indexname)).toEqual(
        expect.arrayContaining([
          'products_created_at_idx',
          'plots_deleted_at_idx',
          'refresh_tokens_expira_en_idx',
          'password_reset_tokens_expira_en_idx',
          'email_verification_tokens_expira_en_idx',
        ]),
      );

      const defaults = await client.query<{ table_name: string; column_default: string }>(
        `SELECT table_name, column_default FROM information_schema.columns
         WHERE table_schema = $1 AND column_default IS NOT NULL
           AND column_name IN ('fecha_registro', 'creado_en', 'created_at', 'updated_at')
           AND data_type = 'timestamp with time zone'`,
        [schema],
      );
      expect(defaults.rows.every((row) => row.column_default === 'CURRENT_TIMESTAMP')).toBe(true);
      expect(defaults.rows.map((row) => row.table_name).sort()).toEqual(
        [
          'email_verification_tokens',
          'password_reset_tokens',
          'plots',
          'plots',
          'products',
          'refresh_tokens',
          'users',
        ].sort(),
      );

      const triggers = await client.query<{ tgname: string }>(
        `SELECT t.tgname FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = $1 AND NOT t.tgisinternal`,
        [schema],
      );
      expect(triggers.rows.map((row) => row.tgname)).toEqual(
        expect.arrayContaining(['plots_sync_geometry_trigger', 'audit_events_append_only']),
      );
    });

    it('el valor por defecto es el instante actual aunque la sesión no esté en UTC', async () => {
      const plotId = randomUUID();
      const { client } = sandbox;

      await client.query(
        `INSERT INTO plots (id, name, municipality, department, farmer_id, geom)
         VALUES ($1, 'Lote por defecto', 'Salento', 'Quindío', $2, ST_GeomFromText($3, 4326))`,
        [plotId, ids.user, POLYGON_SALENTO],
      );
      await client.query(`UPDATE plots SET updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [plotId]);

      const drift = await client.query<{ created: string; updated: string }>(
        `SELECT abs(extract(epoch FROM created_at) - extract(epoch FROM now()))::text AS created,
                abs(extract(epoch FROM updated_at) - extract(epoch FROM now()))::text AS updated
         FROM plots WHERE id = $1`,
        [plotId],
      );
      expect(Number(drift.rows[0]?.created)).toBeLessThan(5);
      expect(Number(drift.rows[0]?.updated)).toBeLessThan(5);

      const centroid = await client.query<{ has_centroid: boolean }>(
        `SELECT centroid IS NOT NULL AS has_centroid FROM plots WHERE id = $1`,
        [plotId],
      );
      expect(centroid.rows[0]?.has_centroid).toBe(true);
    });
  },
);

describe('E5: estado final del esquema', () => {
  it('ninguna columna de instante de las migraciones queda sin zona', async () => {
    const sandbox = await MigrationSandbox.create();
    try {
      await sandbox.applyAll();

      const naiveColumns = await sandbox.client.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns
         WHERE table_schema = $1 AND data_type = 'timestamp without time zone'`,
        [sandbox.schema],
      );
      expect(naiveColumns.rows).toEqual([]);
    } finally {
      await sandbox.dispose();
    }
  });
});

describe('E5: espera máxima por los bloqueos', () => {
  /** Segundos de espera que fija la migración (`lock_timeout`) más un margen de arranque. */
  const GRACE_MS = 12_000;

  it('falla en unos 5 s si otra sesión retiene una tabla, en lugar de esperar para siempre', async () => {
    const sandbox = await MigrationSandbox.create();
    const blocker = new Client({ connectionString: process.env['DATABASE_URL'] });
    let timer: NodeJS.Timeout | undefined;
    try {
      await sandbox.applyBefore(MIGRATION);
      await blocker.connect();
      await blocker.query(`SET search_path TO "${sandbox.schema}", public`);
      // Otra sesión lee `plots` dentro de una transacción abierta: bloquea el ACCESS EXCLUSIVE.
      await blocker.query('BEGIN');
      await blocker.query('LOCK TABLE plots IN ACCESS SHARE MODE');

      const started = Date.now();
      const outcome = await Promise.race([
        sandbox.apply(MIGRATION).then(
          () => 'aplicada sin esperar',
          (error: unknown) => error,
        ),
        new Promise<string>((resolve) => {
          timer = setTimeout(() => resolve('sigue esperando'), GRACE_MS);
        }),
      ]);
      const elapsed = Date.now() - started;

      // 55P03 = lock_not_available: «canceling statement due to lock timeout».
      expect(outcome).toMatchObject({ code: '55P03' });
      expect(elapsed).toBeGreaterThanOrEqual(4_500);
      expect(elapsed).toBeLessThan(GRACE_MS);
    } finally {
      clearTimeout(timer);
      // Cerrar la sesión bloqueadora suelta el bloqueo y deja limpiar el schema.
      await blocker.end();
      await sandbox.dispose();
    }
  }, 40_000);

  it('sin bloqueos aplica igual que antes y deja la sesión sin límite de espera', async () => {
    const sandbox = await MigrationSandbox.create();
    try {
      await sandbox.applyBefore(MIGRATION);
      await sandbox.apply(MIGRATION);

      const setting = await sandbox.client.query<{ lock_timeout: string }>(
        `SELECT current_setting('lock_timeout') AS lock_timeout`,
      );
      // El RESET del final devuelve el valor de la sesión (0 = sin límite).
      expect(setting.rows[0]?.lock_timeout).toBe('0');
    } finally {
      await sandbox.dispose();
    }
  });
});

describe('E5: reintento tras un fallo parcial (sesión en UTC)', () => {
  it('reaplicar la migración sobre columnas ya convertidas conserva los instantes', async () => {
    const sandbox = await MigrationSandbox.create('UTC');
    try {
      await sandbox.applyBefore(MIGRATION);
      const role = await sandbox.client.query<{ id: string }>(
        `SELECT id FROM roles WHERE nombre = 'productor'`,
      );
      await sandbox.client.query(
        `INSERT INTO users (id, nombre_completo, documento, correo, celular, password_hash, rol_id,
                            acepta_tratamiento_datos, fecha_registro, actualizado_en, correo_verificado_en)
         VALUES ($1, 'Reintento E5', 'DOC-E5R', 'e5r@example.com', '3000000006', 'hash', $2, true,
                 '2026-03-01 12:34:56.789', '2024-02-29 23:59:59.999', NULL)`,
        [randomUUID(), role.rows[0]?.id],
      );

      // Fallo parcial: las tablas anteriores ya están convertidas y el reintento
      // vuelve a ejecutar el archivo completo.
      await sandbox.apply(MIGRATION);
      await sandbox.reapply(MIGRATION);

      const row = await sandbox.client.query<{ registro: string; actualizado: string }>(
        `SELECT (extract(epoch FROM fecha_registro) * 1000)::bigint::text AS registro,
                (extract(epoch FROM actualizado_en) * 1000)::bigint::text AS actualizado
         FROM users WHERE documento = 'DOC-E5R'`,
      );
      expect(Number(row.rows[0]?.registro)).toBe(Date.parse('2026-03-01T12:34:56.789Z'));
      expect(Number(row.rows[0]?.actualizado)).toBe(Date.parse('2024-02-29T23:59:59.999Z'));
    } finally {
      await sandbox.dispose();
    }
  });
});
