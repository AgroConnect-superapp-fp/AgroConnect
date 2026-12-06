#!/usr/bin/env node
/**
 * Genera el service worker final DESPUÉS de que Vite escribe `dist`.
 *
 * Workbox usa glob@11 internamente y ese glob no resuelve correctamente los
 * assets en este entorno (solo encuentra los iconos de public/). En vez de
 * depender del glob, enumeramos los archivos con Node y pasamos
 * `additionalManifestEntries` explícitos.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { generateSW } from 'workbox-build';
import {
  PRODUCTS_CACHE_NAME,
  RUNTIME_CACHING,
  SW_LIFECYCLE,
} from './sw-runtime-caching.mjs';

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const CACHEABLE_EXTENSIONS = /\.(js|css|html|svg|png|ico|woff2?)$/i;
const IGNORED = /(^|\/)(sw(-[^/]+)?\.js|workbox-[^/]+\.js)$/;

/**
 * Fuentes que debe emitir el build (src/fonts.css): solo el subconjunto latino y
 * solo en woff2. Cualquier otra (cirílico, griego, un .woff de respaldo…) llegaría
 * al precache del service worker sin que nadie la use.
 */
const EXPECTED_FONTS = [
  'inter-latin-wght-normal',
  'merriweather-latin-400-normal',
  'merriweather-latin-700-normal',
];

function verifyFonts(manifestUrls) {
  const fonts = manifestUrls.filter((url) => /\.woff2?$/i.test(url));
  const missing = EXPECTED_FONTS.filter(
    (name) => !fonts.some((url) => url.includes(name) && url.endsWith('.woff2'))
  );
  const unexpected = fonts.filter(
    (url) => !url.endsWith('.woff2') || !EXPECTED_FONTS.some((name) => url.includes(name))
  );

  if (missing.length > 0 || unexpected.length > 0) {
    throw new Error(
      `Fuentes del build inesperadas. Faltan: [${missing.join(', ')}]. Sobran: [${unexpected.join(', ')}].`
    );
  }
}

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files;
}

/**
 * Comprueba el `sw.js` generado: que sea JavaScript válido (las funciones de los
 * plugins se serializan con `toString()`) y que conserve lo que la app necesita.
 * Si falta algo, el build falla en vez de publicar un SW que no actualiza o no
 * guarda el catálogo.
 */
async function verifyServiceWorker(swPath) {
  const source = await readFile(swPath, 'utf8');

  new Script(source, { filename: 'sw.js' });

  const required = [
    ['el listener de SKIP_WAITING (botón «Recargar»)', 'SKIP_WAITING'],
    ['clientsClaim', 'clientsClaim'],
    [`la caché ${PRODUCTS_CACHE_NAME} del catálogo`, PRODUCTS_CACHE_NAME],
    ['la estrategia NetworkFirst', 'NetworkFirst'],
  ];
  for (const [label, needle] of required) {
    if (!source.includes(needle)) {
      throw new Error(`El service worker generado no incluye ${label}.`);
    }
  }

  // Solo la lista pública de productos se guarda para leerla sin red.
  for (const forbidden of [
    '/api/v1/auth',
    '/api/v1/profile',
    '/api/v1/plots',
    '/api/v1/admin',
  ]) {
    if (source.includes(forbidden)) {
      throw new Error(
        `El service worker generado menciona ${forbidden}: no debe cachearse.`
      );
    }
  }
}

async function main() {
  const files = (await listFiles(DIST)).filter(
    (file) => CACHEABLE_EXTENSIONS.test(file) && !IGNORED.test(file)
  );

  const manifestEntries = await Promise.all(
    files.map(async (file) => {
      const content = await readFile(file);
      const fileStat = await stat(file);
      return {
        bytes: fileStat.size,
        entry: {
          url: `/${relative(DIST, file).split(sep).join('/')}`,
          revision: `${fileStat.size}-${createHash('sha256').update(content).digest('hex').slice(0, 16)}`,
        },
      };
    })
  );
  const additionalManifestEntries = manifestEntries.map(({ entry }) => entry);
  const totalBytes = manifestEntries.reduce((sum, { bytes }) => sum + bytes, 0);

  verifyFonts(additionalManifestEntries.map((entry) => entry.url));

  if (!additionalManifestEntries.some((entry) => entry.url === '/index.html')) {
    throw new Error(
      'No se encontró index.html en dist; el SW no puede precachear el shell.'
    );
  }

  const result = await generateSW({
    globDirectory: DIST,
    globPatterns: [],
    additionalManifestEntries,
    swDest: join(DIST, 'sw.js'),
    navigateFallback: '/index.html',
    // Ciclo de vida y rutas de caché: mismos valores que `workbox` en
    // vite.config.ts (ver scripts/sw-runtime-caching.mjs).
    ...SW_LIFECYCLE,
    cleanupOutdatedCaches: true,
    runtimeCaching: RUNTIME_CACHING,
  });

  await verifyServiceWorker(join(DIST, 'sw.js'));

  console.log(
    `PWA final: ${result.count} entradas precacheadas (${(totalBytes / 1024).toFixed(1)} KiB).`
  );
  for (const warning of result.warnings) {
    console.warn(`Workbox warning: ${warning}`);
  }
}

main().catch((error) => {
  console.error('No fue posible generar el service worker final:', error);
  process.exitCode = 1;
});
