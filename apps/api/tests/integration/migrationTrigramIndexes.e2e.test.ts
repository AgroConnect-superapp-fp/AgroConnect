import { randomUUID } from 'node:crypto';
import { MigrationSandbox } from '../helpers/migrationSandbox';

/**
 * E8: la migración de índices trigram sobre filas que ya existen.
 *
 * Comprueba que no toca los datos, que las búsquedas devuelven lo mismo antes y
 * después, que los cuatro índices usan `gin_trgm_ops` y que se puede crear
 * aunque `pg_trgm` viva en otro schema (por ejemplo `extensions` en Supabase).
 */
const MIGRATION = '20261206130000_add_product_search_trigram_indexes';

const TRIGRAM_INDEXES: Record<string, string> = {
  products_name_trgm_idx: 'name',
  products_owner_trgm_idx: 'owner',
  products_municipality_trgm_idx: 'municipality',
  products_department_trgm_idx: 'department',
};

const SEARCH = `
  SELECT id FROM products
  WHERE name ILIKE ('%' || $1 || '%') OR owner ILIKE ('%' || $1 || '%')
     OR municipality ILIKE ('%' || $1 || '%') OR department ILIKE ('%' || $1 || '%')
  ORDER BY id`;

const PRODUCTS = [
  ['Café Especial', 'Finca La Esperanza', 'Quindío', 'Salento'],
  ['Cacao Fino', 'Hacienda El Roble', 'Huila', 'Pitalito'],
  ['Banano Orgánico', 'Cooperativa Cafetera', 'Magdalena', 'Zona Bananera'],
  ['Arroz Premium', 'Finca Los Cafetos', 'Tolima', 'Espinal'],
] as const;

async function seedProducts(sandbox: MigrationSandbox): Promise<string[]> {
  const ids: string[] = [];
  for (const [name, owner, department, municipality] of PRODUCTS) {
    const id = randomUUID();
    ids.push(id);
    await sandbox.client.query(
      `INSERT INTO products (id, name, owner, department, municipality, crop, area_hectares,
                             productivity, lat, lng, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'coffee', 2, 80, 4.64, -75.48, now())`,
      [id, name, owner, department, municipality],
    );
  }
  return ids;
}

async function searchIds(sandbox: MigrationSandbox, term: string): Promise<string[]> {
  const result = await sandbox.client.query<{ id: string }>(SEARCH, [term]);
  return result.rows.map((row) => row.id);
}

describe('E8: migración de índices trigram sobre datos existentes', () => {
  let sandbox: MigrationSandbox;

  beforeEach(async () => {
    sandbox = await MigrationSandbox.create();
    // En una base nueva la extensión la instala la propia migración; aquí ya
    // debe existir en `public` para que `DROP SCHEMA` del banco no la arrastre.
    await sandbox.client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public');
    await sandbox.applyBefore(MIGRATION);
  });

  afterEach(async () => {
    await sandbox.dispose();
  });

  it('no toca las filas y las búsquedas devuelven lo mismo antes y después', async () => {
    const ids = await seedProducts(sandbox);
    const before = {
      caf: await searchIds(sandbox, 'caf'),
      finca: await searchIds(sandbox, 'finca'),
      nada: await searchIds(sandbox, 'zzzz'),
    };
    expect(before.caf).toHaveLength(3);

    await sandbox.apply(MIGRATION);

    const count = await sandbox.client.query<{ total: string }>(
      'SELECT count(*)::text AS total FROM products',
    );
    expect(Number(count.rows[0]?.total)).toBe(ids.length);
    expect(await searchIds(sandbox, 'caf')).toEqual(before.caf);
    expect(await searchIds(sandbox, 'finca')).toEqual(before.finca);
    expect(await searchIds(sandbox, 'zzzz')).toEqual(before.nada);
  });

  it('crea los cuatro índices GIN con gin_trgm_ops y el planificador puede usarlos', async () => {
    await seedProducts(sandbox);
    await sandbox.apply(MIGRATION);

    const indexes = await sandbox.client.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE schemaname = $1 AND indexname LIKE 'products\\_%\\_trgm\\_idx'
       ORDER BY indexname`,
      [sandbox.schema],
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(Object.keys(TRIGRAM_INDEXES).sort());
    for (const row of indexes.rows) {
      expect(row.indexdef).toMatch(
        new RegExp(`USING gin \\(${TRIGRAM_INDEXES[row.indexname]} (\\w+\\.)?gin_trgm_ops\\)`),
      );
    }

    await sandbox.client.query('SET enable_seqscan = off');
    const plan = await sandbox.client.query<Record<string, string>>(
      `EXPLAIN SELECT id FROM products
       WHERE name ILIKE '%caf%' OR owner ILIKE '%caf%' OR municipality ILIKE '%caf%'
          OR department ILIKE '%caf%'`,
    );
    const text = plan.rows.map((row) => Object.values(row)[0]).join('\n');
    expect(text).toContain('BitmapOr');
    for (const index of Object.keys(TRIGRAM_INDEXES)) {
      expect(text).toContain(index);
    }
  });

  it('se puede repetir sin error (IF NOT EXISTS)', async () => {
    await sandbox.apply(MIGRATION);

    await expect(sandbox.reapply(MIGRATION)).resolves.toBeUndefined();

    const total = await sandbox.client.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM pg_indexes
       WHERE schemaname = $1 AND indexname LIKE 'products\\_%\\_trgm\\_idx'`,
      [sandbox.schema],
    );
    expect(Number(total.rows[0]?.total)).toBe(4);
  });

  it('funciona con pg_trgm instalada en un schema que no está en el search_path', async () => {
    const extensionSchema = `ext_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const { client } = sandbox;
    await seedProducts(sandbox);

    await client.query(`CREATE SCHEMA "${extensionSchema}"`);
    // La mudanza de la extensión es transaccional: se revierte al terminar, de
    // modo que la base de pruebas queda como estaba.
    await client.query('BEGIN');
    try {
      await client.query(`ALTER EXTENSION pg_trgm SET SCHEMA "${extensionSchema}"`);
      await sandbox.apply(MIGRATION);

      const indexes = await client.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes
         WHERE schemaname = $1 AND indexname = 'products_name_trgm_idx'`,
        [sandbox.schema],
      );
      expect(indexes.rows[0]?.indexdef).toContain(`${extensionSchema}.gin_trgm_ops`);
    } finally {
      await client.query('ROLLBACK');
      await client.query(`DROP SCHEMA IF EXISTS "${extensionSchema}" CASCADE`);
    }

    const location = await client.query<{ nspname: string }>(
      `SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
       WHERE e.extname = 'pg_trgm'`,
    );
    expect(location.rows[0]?.nspname).toBe('public');
  });
});
