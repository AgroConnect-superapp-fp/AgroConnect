/**
 * Smoke test del build de producción.
 *
 * `vite dev` y `vite preview` no comparten el grafo de chunks: un plugin UMD
 * puede ejecutarse antes de `window.L` en producción aunque en desarrollo
 * funcione. Este script sirve `dist/`, navega las rutas críticas y falla si la
 * app queda en blanco o lanza un error de página.
 *
 * Sin API, `/marketplace` muestra el estado de error (nunca datos ficticios), así
 * que ya no carga el mapa. Por eso el recorrido de la demostración, que no
 * depende de la API, es el que comprueba que Leaflet y sus plugins UMD cargan en
 * el orden correcto en producción.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const PORT = 4174;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ROUTES = ['/', '/marketplace'];

const require = createRequire(import.meta.url);
const viteBin = join(dirname(require.resolve('vite/package.json')), 'bin/vite.js');

const server = spawn(
  process.execPath,
  [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: 'inherit' }
);

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(BASE_URL);
      if (response.ok) return;
    } catch {
      // El servidor aún no levantó.
    }
    await delay(250);
  }
  throw new Error('vite preview no respondió a tiempo');
}

/** Portada → «Explorar la demo» → mapa con Leaflet, el dibujo (UMD) y el catálogo de ejemplo. */
async function checkDemoMap(browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Explorar la demo/ }).click();
  await page.waitForSelector('.leaflet-container', { timeout: 20_000 });
  await page
    .getByText('Datos de demostración, no son reales.')
    .waitFor({ timeout: 10_000 });

  if (errors.length > 0) {
    throw new Error(`La demo lanzó errores de página: ${errors.join(' | ')}`);
  }

  console.log(
    '✓ demo: el mapa de producción carga con el aviso de datos de demostración'
  );
  await page.close();
}

async function main() {
  await waitForServer();
  const browser = await chromium.launch({ headless: true });

  try {
    for (const route of ROUTES) {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' });
      await page.waitForFunction(
        () => (document.querySelector('#root')?.textContent ?? '').trim().length > 0,
        undefined,
        { timeout: 10_000 }
      );

      if (errors.length > 0) {
        throw new Error(`${route} lanzó errores de página: ${errors.join(' | ')}`);
      }

      // `/marketplace` sin API termina en el estado de error, que usa un h2; la
      // portada y la carga del catálogo usan un h1.
      const heading = await page
        .locator('h1, h2')
        .first()
        .textContent({ timeout: 10_000 });
      console.log(`✓ ${route} renderiza "${heading?.trim() ?? 'sin título'}"`);
      await page.close();
    }

    await checkDemoMap(browser);
  } finally {
    await browser.close();
    server.kill('SIGTERM');
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  server.kill('SIGTERM');
  process.exitCode = 1;
});
