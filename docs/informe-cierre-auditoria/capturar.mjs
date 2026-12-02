// Toma las capturas de pantalla del informe de cierre.
//   - Adminer conectado al PostgreSQL de staging (por TLS), con el staging arriba.
//   - GitHub (repositorio público): pull request, diff y checks.
// Uso, desde la raíz del repositorio y con el staging levantado:
//   node docs/informe-cierre-auditoria/capturar.mjs [numero_pr] [commit] [id_ejecucion_actions]
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(DIR, '..', '..');
const SALIDA = join(DIR, 'capturas');
mkdirSync(SALIDA, { recursive: true });

const [pr = '121', commit = '', ejecucion = ''] = process.argv.slice(2);
const entorno = Object.fromEntries(
  readFileSync(join(RAIZ, '.env.staging'), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);

const ADMINER = 'http://127.0.0.1:8085/';
const BASE = `${ADMINER}?pgsql=staging-db&username=${entorno.POSTGRES_USER}&db=agroconnect&ns=public`;

const consultas = [
  ['05-politicas-rls', `SELECT tablename AS tabla, policyname AS politica, cmd AS operacion, array_to_string(roles, ', ') AS rol
FROM pg_policies ORDER BY tablename, policyname;`],
  ['06-restricciones', `SELECT conrelid::regclass AS tabla, conname AS restriccion,
       CASE contype WHEN 'p' THEN 'PK' WHEN 'f' THEN 'FK' WHEN 'u' THEN 'UNIQUE' ELSE 'CHECK' END AS tipo
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
  AND conrelid::regclass::text IN ('detalle_pedido', 'lotes_perecederos', 'transacciones_pago', 'zonas_cobertura')
ORDER BY 1, 3, 2;`],
  ['07-conexiones-tls', `SELECT a.usename AS usuario, a.application_name AS aplicacion, s.ssl AS cifrada, s.version AS tls, s.cipher AS cifrado
FROM pg_stat_ssl s JOIN pg_stat_activity a USING (pid)
WHERE a.usename IS NOT NULL ORDER BY a.usename;`],
  ['08-version-y-eventos', `SELECT 'esquema' AS registro, version::text AS valor, descripcion AS detalle, aplicada_en::text AS fecha FROM esquema_version
UNION ALL
SELECT 'evento ' || entity_type, status, uuid_local::text, coalesce(mongo_synced_at::text, 'pendiente de MongoDB')
FROM sync_events ORDER BY 1, 4;`],
];

const browser = await chromium.launch();
try {
  const contexto = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, locale: 'es-CO' });
  const page = await contexto.newPage();

  // --- Adminer ---------------------------------------------------------------
  await page.goto(ADMINER);
  await page.selectOption('select[name="auth[driver]"]', 'pgsql');
  await page.fill('input[name="auth[server]"]', 'staging-db');
  await page.fill('input[name="auth[username]"]', entorno.POSTGRES_USER);
  await page.fill('input[name="auth[password]"]', entorno.POSTGRES_PASSWORD);
  await page.fill('input[name="auth[db]"]', 'agroconnect');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('input[type="submit"]')]);

  // La vista de la base también lista las funciones de PostGIS; se captura solo la tabla de tablas.
  await page.goto(BASE);
  await page.locator('#content table').first().screenshot({ path: join(SALIDA, '03-tablas.png') });

  await page.goto(`${BASE}&table=usuarios`);
  await page.locator('#content').screenshot({ path: join(SALIDA, '04-usuarios.png') });

  for (const [nombre, sql] of consultas) {
    await page.goto(`${BASE}&sql=`);
    // El editor de Adminer oculta el textarea: se llena y se envía el formulario por script.
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle' }),
      page.evaluate((consulta) => {
        const area = document.querySelector('textarea[name="query"]');
        area.value = consulta;
        area.form.submit();
      }, sql),
    ]);
    // Se recorta hasta el resultado; el editor vacío de abajo no aporta nada.
    const caja = await page.evaluate(() => {
      const contenido = document.querySelector('#content').getBoundingClientRect();
      const formulario = document.querySelector('#content form');
      const fin = formulario ? formulario.getBoundingClientRect().top : contenido.bottom;
      return { x: contenido.left + window.scrollX, y: contenido.top + window.scrollY,
               width: contenido.width, height: fin - contenido.top };
    });
    await page.screenshot({ path: join(SALIDA, `${nombre}.png`), clip: caja, fullPage: true });
  }

  // --- GitHub ----------------------------------------------------------------
  const gh = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5, locale: 'es-CO' });
  const g = await gh.newPage();
  // GitHub mantiene conexiones abiertas: se espera el documento y un margen corto.
  await g.goto(`https://github.com/AgroConnect-superapp-fp/AgroConnect/pull/${pr}`, { waitUntil: 'domcontentloaded' });
  await g.waitForTimeout(3000);
  await g.screenshot({ path: join(SALIDA, '01-pull-request.png') });
  // Con el id de la ejecución se muestra cada trabajo de la CI; sin él, la pestaña de checks del PR.
  const checks = ejecucion
    ? `https://github.com/AgroConnect-superapp-fp/AgroConnect/actions/runs/${ejecucion}`
    : `https://github.com/AgroConnect-superapp-fp/AgroConnect/pull/${pr}/checks`;
  await g.goto(checks, { waitUntil: 'domcontentloaded' });
  await g.waitForTimeout(4000);
  await g.screenshot({ path: join(SALIDA, '02-checks.png') });
  if (commit) {
    await g.goto(`https://github.com/AgroConnect-superapp-fp/AgroConnect/commit/${commit}`, { waitUntil: 'domcontentloaded' });
    await g.waitForTimeout(3000);
    await g.screenshot({ path: join(SALIDA, '09-commit.png') });
  }
} finally {
  await browser.close();
}
console.log(`capturas guardadas en ${SALIDA}`);
