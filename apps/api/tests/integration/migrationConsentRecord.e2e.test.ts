import { randomUUID } from 'node:crypto';
import { MigrationSandbox } from '../helpers/migrationSandbox';

/**
 * B12: la migración de la constancia de consentimiento sobre cuentas que ya
 * existen. Cada cuenta antigua queda con la versión 'v0-sin-registro' y la
 * fecha de su registro, al milisegundo, sin importar la zona de la sesión ni
 * si `fecha_registro` es todavía `timestamp` o ya `timestamptz`.
 */
const MIGRATION = '20261206160000_add_user_consent_record';

/** Instantes UTC con milisegundos (29 de febrero y fin de año incluidos). */
const REGISTERED = [
  ['ana@example.com', '2026-03-01T12:34:56.789Z'],
  ['beto@example.com', '2024-02-29T23:59:59.999Z'],
  ['carla@example.com', '2026-12-31T23:59:59.999Z'],
] as const;

const naive = (iso: string): string => iso.replace('T', ' ').replace('Z', '');

describe.each(['UTC', 'Asia/Tokyo'])(
  'B12: migración del consentimiento con la sesión en %s',
  (zone) => {
    let sandbox: MigrationSandbox;
    let roleId: string;

    /**
     * Deja `users.fecha_registro` como `timestamp` (UTC sin zona), el tipo de las
     * cuentas antiguas. `applyBefore` ya aplica `convert_timestamps_to_timestamptz`
     * (su número es menor) y la columna llega como `timestamptz`; con la tabla vacía
     * la conversión inversa no depende de la zona de la sesión. Así cada caso fija
     * el tipo con el que llega la migración, en lugar de heredar el de las previas.
     */
    async function restoreLegacyRegisteredType(): Promise<void> {
      const column = await sandbox.client.query<{ data_type: string }>(
        `SELECT data_type FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'users'
            AND column_name = 'fecha_registro'`,
      );
      if (column.rows[0]?.data_type === 'timestamp with time zone') {
        await sandbox.client.query(
          `ALTER TABLE users ALTER COLUMN fecha_registro TYPE TIMESTAMP(3)
           USING fecha_registro AT TIME ZONE 'UTC'`,
        );
      }
    }

    async function insertLegacyUsers(): Promise<void> {
      // `$7::timestamp` en las dos columnas: `actualizado_en` ya es `timestamptz` tras
      // `convert_timestamps_to_timestamptz` y un mismo parámetro no puede deducir dos tipos.
      for (const [index, [email, iso]] of REGISTERED.entries()) {
        await sandbox.client.query(
          `INSERT INTO users (id, nombre_completo, documento, correo, celular, password_hash, rol_id,
                            acepta_tratamiento_datos, fecha_registro, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, 'hash', $6, true, $7::timestamp, $7::timestamp)`,
          [
            randomUUID(),
            `Cuenta ${index}`,
            `DOC-${index}`,
            email,
            `300000000${index}`,
            roleId,
            naive(iso),
          ],
        );
      }
    }

    async function consentRows(): Promise<
      Array<{ correo: string; version: string; consent_utc: string; same_instant: boolean }>
    > {
      const result = await sandbox.client.query<{
        correo: string;
        version: string;
        consent_utc: string;
        same_instant: boolean;
      }>(
        `SELECT correo,
              consentimiento_version AS version,
              to_char(consentimiento_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS consent_utc,
              (consentimiento_en = fecha_registro) AS same_instant
       FROM users ORDER BY correo`,
      );
      return result.rows;
    }

    const expected = REGISTERED.map(([correo, iso]) => ({
      correo,
      version: 'v0-sin-registro',
      consent_utc: iso,
    }));

    beforeEach(async () => {
      sandbox = await MigrationSandbox.create(zone);
      await sandbox.applyBefore(MIGRATION);
      const role = await sandbox.client.query<{ id: string }>(
        `SELECT id FROM roles WHERE nombre = 'productor'`,
      );
      roleId = role.rows[0]?.id ?? '';
      await restoreLegacyRegisteredType();
      await insertLegacyUsers();
    });

    afterEach(async () => {
      await sandbox.dispose();
    });

    it('las cuentas existentes quedan con v0-sin-registro y su fecha de registro exacta', async () => {
      await sandbox.apply(MIGRATION);

      const rows = await consentRows();

      expect(
        rows.map(({ correo, version, consent_utc }) => ({ correo, version, consent_utc })),
      ).toEqual(expected);
    });

    it('da el mismo resultado si fecha_registro ya es timestamptz (migración de zonas aplicada antes)', async () => {
      // Lo que hace `convert_timestamps_to_timestamptz` con la columna.
      await sandbox.client.query(
        `ALTER TABLE users ALTER COLUMN fecha_registro TYPE TIMESTAMPTZ(3)
         USING fecha_registro AT TIME ZONE 'UTC'`,
      );

      await sandbox.apply(MIGRATION);

      const rows = await consentRows();
      expect(
        rows.map(({ correo, version, consent_utc }) => ({ correo, version, consent_utc })),
      ).toEqual(expected);
      expect(rows.every((row) => row.same_instant)).toBe(true);
    });

    it('las cuentas nuevas sin versión toman los valores por defecto y la restricción NOT NULL aplica', async () => {
      await sandbox.apply(MIGRATION);
      const { client } = sandbox;
      const id = randomUUID();

      await client.query(
        `INSERT INTO users (id, nombre_completo, documento, correo, celular, password_hash, rol_id,
                          acepta_tratamiento_datos, actualizado_en)
       VALUES ($1, 'Sin formulario', 'DOC-X', 'x@example.com', '3009999999', 'hash', $2, true, now())`,
        [id, roleId],
      );
      const created = await client.query<{ version: string; drift: string }>(
        `SELECT consentimiento_version AS version,
              abs(extract(epoch FROM consentimiento_en) - extract(epoch FROM now()))::text AS drift
       FROM users WHERE id = $1`,
        [id],
      );
      expect(created.rows[0]?.version).toBe('v0-sin-registro');
      expect(Number(created.rows[0]?.drift)).toBeLessThan(5);

      await client.query(
        `INSERT INTO users (id, nombre_completo, documento, correo, celular, password_hash, rol_id,
                          acepta_tratamiento_datos, actualizado_en, consentimiento_version, consentimiento_en)
       VALUES ($1, 'Con formulario', 'DOC-Y', 'y@example.com', '3008888888', 'hash', $2, true, now(), 'v1', '2026-12-06T15:00:00Z')`,
        [randomUUID(), roleId],
      );
      await expect(
        client.query(
          `UPDATE users SET consentimiento_version = NULL WHERE correo = 'y@example.com'`,
        ),
      ).rejects.toThrow(/null value/);
      await expect(
        client.query(`UPDATE users SET consentimiento_en = NULL WHERE correo = 'y@example.com'`),
      ).rejects.toThrow(/null value/);
    });
  },
);

describe('B12: migración sin cuentas', () => {
  it('se aplica sobre una tabla vacía', async () => {
    const sandbox = await MigrationSandbox.create();
    try {
      await sandbox.applyBefore(MIGRATION);
      await expect(sandbox.apply(MIGRATION)).resolves.toBeUndefined();
    } finally {
      await sandbox.dispose();
    }
  });
});
