import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Los scripts operativos y el seed crean su propio `Pool` de `pg` y no se pueden
 * ejecutar en una prueba (borran o siembran datos). Esta prueba comprueba que cada
 * `new Pool(` de esos archivos fija la zona horaria (UTC) con `scriptPoolConfig`:
 * el adaptador de Prisma supone una sesión en UTC al leer y escribir `timestamptz`.
 * El comportamiento de `scriptPoolConfig` está en `poolConfig.test.ts` y contra
 * PostgreSQL real en `tests/integration/pgPool.e2e.test.ts`.
 */
const API_DIR = path.resolve(__dirname, '../../..');
const FILES_WITH_OWN_POOL = ['scripts/lib/prisma.ts', 'scripts/reset-test-db.ts', 'prisma/seed.ts'];

describe('pools propios de los scripts y del seed', () => {
  it.each(FILES_WITH_OWN_POOL)('%s fija la zona horaria con scriptPoolConfig', (file) => {
    const source = readFileSync(path.join(API_DIR, file), 'utf8');
    const pools = source.match(/new Pool\(/g) ?? [];
    const configured = source.match(/new Pool\(scriptPoolConfig\(|\.\.\.scriptPoolConfig\(/g) ?? [];

    expect(pools.length).toBeGreaterThan(0);
    expect(source).toMatch(
      /import \{ scriptPoolConfig \} from '[./]+\/(src\/)?prisma\/poolConfig'/,
    );
    expect(configured).toHaveLength(pools.length);
  });
});
