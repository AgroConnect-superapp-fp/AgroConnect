import { randomUUID } from 'node:crypto';
import { MigrationSandbox } from '../helpers/migrationSandbox';

/**
 * E6: la migración de los CHECK de Colombia (NOT VALID) sobre datos que ya
 * existen y que están FUERA de Colombia.
 *
 * Debe poder aplicarse sin fallar, dejar esas filas legibles y sin validar, y
 * bloquear las filas nuevas fuera de rango. VALIDATE CONSTRAINT solo pasa
 * cuando se corrigen las filas antiguas.
 */
const MIGRATION = '20261206140000_add_colombia_range_checks';

const CHECKS = {
  producer_profiles: 'producer_profiles_coordenadas_colombia_check',
  products: 'products_coordinates_colombia_check',
  plots: 'plots_geom_colombia_check',
} as const;

const BORDER_POLYGON = 'POLYGON((-79.5 4, -75 4, -75 5, -79.5 5, -79.5 4))';
const SALENTO_POLYGON =
  'POLYGON((-75.488 4.643, -75.486 4.643, -75.486 4.645, -75.488 4.645, -75.488 4.643))';

describe('E6: migración de los CHECK de Colombia sobre datos existentes', () => {
  let sandbox: MigrationSandbox;
  const ids = {
    user: randomUUID(),
    legacyProfile: randomUUID(),
    legacyProduct: randomUUID(),
    legacyPlot: randomUUID(),
  };

  /** Ejecuta y devuelve el nombre del CHECK violado (o null si la sentencia pasó). */
  const violated = async (sql: string, params: unknown[] = []): Promise<string | null> => {
    try {
      // Sin transacción explícita: cada sentencia es la suya y un fallo no arrastra a las demás.
      await sandbox.client.query(sql, params);
      return null;
    } catch (error) {
      const match = /constraint "([^"]+)"/.exec(error instanceof Error ? error.message : '');
      if (!match) {
        throw error;
      }
      return match[1] ?? null;
    }
  };

  const point = (lat: number, lng: number): string =>
    `ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;

  beforeEach(async () => {
    sandbox = await MigrationSandbox.create();
    const { client } = sandbox;
    await sandbox.applyBefore(MIGRATION);

    const role = await client.query<{ id: string }>(
      `SELECT id FROM roles WHERE nombre = 'productor'`,
    );
    await client.query(
      `INSERT INTO users (id, nombre_completo, documento, correo, celular, password_hash, rol_id,
                          acepta_tratamiento_datos, actualizado_en)
       VALUES ($1, 'Datos antiguos', 'DOC-E6', 'e6@example.com', '3000000006', 'hash', $2, true, now())`,
      [ids.user, role.rows[0]?.id],
    );

    // Filas antiguas FUERA de Colombia: antes de la migración nada lo impedía.
    await client.query(
      `INSERT INTO producer_profiles (id, user_id, nombre_finca, municipio, vereda, coordenadas)
       VALUES ($1, $2, 'Finca antigua', 'París', 'Centro', ${point(48.85, 2.35)})`,
      [ids.legacyProfile, ids.user],
    );
    await client.query(
      `INSERT INTO products (id, name, owner, department, municipality, crop, area_hectares,
                             productivity, lat, lng, updated_at)
       VALUES ($1, 'Producto antiguo', 'Dueño', 'Madrid', 'Madrid', 'coffee', 2, 80, 40.4, -3.7, now())`,
      [ids.legacyProduct],
    );
    await client.query(
      `INSERT INTO plots (id, name, municipality, department, farmer_id, geom)
       VALUES ($1, 'Lote antiguo', 'Chocó', 'Chocó', $2, ST_GeomFromText($3, 4326))`,
      [ids.legacyPlot, ids.user, BORDER_POLYGON],
    );
  });

  afterEach(async () => {
    await sandbox.dispose();
  });

  it('se aplica sin fallar con filas fuera de Colombia y las deja sin validar', async () => {
    await expect(sandbox.apply(MIGRATION)).resolves.toBeUndefined();

    const constraints = await sandbox.client.query<{ conname: string; convalidated: boolean }>(
      `SELECT c.conname, c.convalidated FROM pg_constraint c
       JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE n.nspname = $1 AND c.conname = ANY($2::text[])
       ORDER BY c.conname`,
      [sandbox.schema, Object.values(CHECKS)],
    );
    expect(constraints.rows).toEqual(
      Object.values(CHECKS)
        .sort()
        .map((conname) => ({ conname, convalidated: false })),
    );

    // Las filas antiguas siguen ahí y se leen igual.
    for (const table of Object.keys(CHECKS)) {
      const count = await sandbox.client.query<{ total: string }>(
        `SELECT count(*)::text AS total FROM ${table}`,
      );
      expect({ table, total: Number(count.rows[0]?.total) }).toEqual({ table, total: 1 });
    }
  });

  it('bloquea las filas nuevas fuera de Colombia y acepta las de dentro, bordes incluidos', async () => {
    await sandbox.apply(MIGRATION);
    const role = await sandbox.client.query<{ id: string }>(
      `SELECT id FROM roles WHERE nombre = 'productor'`,
    );

    // `producer_profiles.user_id` es único: cada finca nueva necesita su propio usuario.
    let sequence = 0;
    const insertProfile = async (lat: number, lng: number): Promise<string | null> => {
      sequence += 1;
      const userId = randomUUID();
      await sandbox.client.query(
        `INSERT INTO users (id, nombre_completo, documento, correo, celular, password_hash, rol_id,
                            acepta_tratamiento_datos, actualizado_en)
         VALUES ($1, 'Nuevo', $2, $3, $4, 'hash', $5, true, now())`,
        [
          userId,
          `DOC-E6-${sequence}`,
          `e6-${sequence}@example.com`,
          `30000001${sequence}0`,
          role.rows[0]?.id,
        ],
      );
      return violated(
        `INSERT INTO producer_profiles (id, user_id, nombre_finca, municipio, vereda, coordenadas)
         VALUES ($1, $2, 'Finca', 'Municipio', 'Vereda', ${point(lat, lng)})`,
        [randomUUID(), userId],
      );
    };
    const insertProduct = (lat: number, lng: number) =>
      violated(
        `INSERT INTO products (id, name, owner, department, municipality, crop, area_hectares,
                               productivity, lat, lng, updated_at)
         VALUES ($1, 'P', 'D', 'Q', 'S', 'coffee', 2, 80, $2, $3, now())`,
        [randomUUID(), lat, lng],
      );
    const insertPlot = (wkt: string) =>
      violated(
        `INSERT INTO plots (id, name, municipality, department, farmer_id, geom)
         VALUES ($1, 'L', 'M', 'D', $2, ST_GeomFromText($3, 4326))`,
        [randomUUID(), ids.user, wkt],
      );

    expect(await insertProfile(48.85, 2.35)).toBe(CHECKS.producer_profiles);
    expect(await insertProduct(48.85, 2.35)).toBe(CHECKS.products);
    expect(await insertPlot(BORDER_POLYGON)).toBe(CHECKS.plots);

    expect(await insertProfile(4.6371, -75.5703)).toBeNull();
    expect(await insertProfile(13.3, -66.8)).toBeNull();
    expect(await insertProduct(-4.2, -79)).toBeNull();
    expect(await insertProduct(13.3, -66.8)).toBeNull();
    expect(await insertPlot(SALENTO_POLYGON)).toBeNull();
  });

  it('una fila antigua fuera de rango no se puede modificar hasta corregirla', async () => {
    await sandbox.apply(MIGRATION);

    expect(
      await violated(`UPDATE producer_profiles SET nombre_finca = 'Renombrada' WHERE id = $1`, [
        ids.legacyProfile,
      ]),
    ).toBe(CHECKS.producer_profiles);
    expect(
      await violated(
        `UPDATE producer_profiles SET nombre_finca = 'Corregida', coordenadas = ${point(4.6, -75.5)}
         WHERE id = $1`,
        [ids.legacyProfile],
      ),
    ).toBeNull();
  });

  it('VALIDATE CONSTRAINT falla mientras haya filas antiguas fuera de rango y pasa al corregirlas', async () => {
    await sandbox.apply(MIGRATION);
    const { client } = sandbox;

    for (const [table, constraint] of Object.entries(CHECKS)) {
      await expect(
        client.query(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${constraint}`),
      ).rejects.toThrow(/violated by some row/);
      // El intento fallido no deja la restricción a medias: sigue sin validar.
      const state = await client.query<{ convalidated: boolean }>(
        `SELECT c.convalidated FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
         WHERE n.nspname = $1 AND c.conname = $2`,
        [sandbox.schema, constraint],
      );
      expect(state.rows[0]?.convalidated).toBe(false);
    }

    // Se corrigen las filas antiguas y la validación pasa.
    await client.query(
      `UPDATE producer_profiles SET coordenadas = ${point(4.6, -75.5)} WHERE id = $1`,
      [ids.legacyProfile],
    );
    await client.query(`UPDATE products SET lat = 4.6, lng = -75.5 WHERE id = $1`, [
      ids.legacyProduct,
    ]);
    await client.query(`UPDATE plots SET geom = ST_GeomFromText($2, 4326) WHERE id = $1`, [
      ids.legacyPlot,
      SALENTO_POLYGON,
    ]);

    for (const [table, constraint] of Object.entries(CHECKS)) {
      await client.query(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${constraint}`);
    }
    const validated = await client.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM pg_constraint c
       JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE n.nspname = $1 AND c.conname = ANY($2::text[]) AND c.convalidated`,
      [sandbox.schema, Object.values(CHECKS)],
    );
    expect(Number(validated.rows[0]?.total)).toBe(3);
  });
});
