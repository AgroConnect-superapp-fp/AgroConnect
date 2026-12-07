#!/usr/bin/env node
/**
 * Gate del presupuesto de rendimiento (SPEC §10): el peso gzip del arranque no
 * puede superar 200 kB. Se ejecuta después de `npm run build` y no usa
 * dependencias: solo `node:zlib` y `node:fs`.
 *
 * "Arranque" es lo que el navegador descarga para pintar la primera pantalla:
 *   - dist/index.html;
 *   - cada <script src> (módulo de entrada y, si el build lo emite, registerSW.js);
 *   - cada <link rel="modulepreload"> (chunks que la entrada importa de forma
 *     estática);
 *   - cada <link rel="stylesheet"> y <link rel="preload" as="script|style">;
 *   - como red de seguridad, los chunks que esos JS importan de forma estática
 *     aunque index.html no los declare (por ejemplo, con modulepreload apagado).
 * Los chunks lazy (`import()` de las rutas) no cuentan; se resumen al final.
 * Imágenes y fuentes tampoco: el presupuesto es de HTML + JS + CSS.
 *
 * kB = 1000 bytes, la misma unidad que imprime Vite (127,05 kB gzip al abrir
 * el barrido), y gzip con el nivel por defecto de zlib, como Vite.
 *
 * Uso:  node scripts/check-bundle-size.mjs [--dist <carpeta>] [--limit-kb <n>]
 * Sale con 0 si cumple, 1 si supera el presupuesto y 2 ante un error de uso o
 * de lectura (dist inexistente, archivo referenciado que no está).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

const DEFAULT_LIMIT_KB = 200;
const BYTES_PER_KB = 1000;

const TAG_RE = /<(script|link)\b([^>]*)>/gi;
const ATTRIBUTE_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
// `import a from './x.js'`, `import './x.js'` y `export * from './x.js'`. No
// coincide con `import('./x.js')` (carga lazy): tras `import` exige una comilla
// o una cláusula seguida de `from`.
const STATIC_IMPORT_RE =
  /(?:^|[;}\s])(?:import|export)\s*(?:[\w$*{},\s]+?\s*from\s*)?(["'])(\.{1,2}\/[^"']+\.m?js)\1/g;
// El service worker se registra tras el evento `load`: no es parte del arranque.
const SERVICE_WORKER_RE = /(^|\/)(sw\.js|workbox-[^/]+\.js)$/;

const kb = (bytes) => `${(bytes / BYTES_PER_KB).toFixed(2)} kB`;
const toPosix = (path) => path.split(sep).join('/');

function parseAttributes(source) {
  const attributes = {};
  for (const [, name, doubleQuoted, singleQuoted, bare] of source.matchAll(
    ATTRIBUTE_RE
  )) {
    attributes[name.toLowerCase()] = doubleQuoted ?? singleQuoted ?? bare ?? '';
  }
  return attributes;
}

/**
 * Quita los comentarios HTML repitiendo hasta que el texto deje de cambiar: una
 * sola pasada puede dejar un `<!--` nuevo formado por el texto que rodeaba al
 * comentario (`<!<!-- x -->--`), y entonces una etiqueta comentada se contaría.
 */
function stripHtmlComments(html) {
  let previous;
  let current = html;
  do {
    previous = current;
    current = current.replace(/<!--[\s\S]*?-->/g, '');
  } while (current !== previous);
  return current;
}

/** Referencias que index.html carga de inmediato, sin contar comentarios HTML. */
function findInitialReferences(html) {
  const references = [];
  const withoutComments = stripHtmlComments(html);

  for (const [, tag, rawAttributes] of withoutComments.matchAll(TAG_RE)) {
    const attributes = parseAttributes(rawAttributes);

    if (tag.toLowerCase() === 'script' && attributes.src) {
      references.push({
        url: attributes.src,
        role: attributes.type === 'module' ? 'entrada' : 'script',
      });
      continue;
    }

    const href = attributes.href;
    if (tag.toLowerCase() !== 'link' || !href) continue;
    const rel = (attributes.rel ?? '').toLowerCase().split(/\s+/);
    const as = (attributes.as ?? '').toLowerCase();

    if (rel.includes('modulepreload')) {
      references.push({ url: href, role: 'modulepreload' });
    } else if (rel.includes('stylesheet')) {
      references.push({ url: href, role: 'stylesheet' });
    } else if (rel.includes('preload') && (as === 'script' || as === 'style')) {
      references.push({ url: href, role: 'preload' });
    }
  }

  return references;
}

const isExternal = (url) => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url);
const isInside = (directory, path) => !relative(directory, path).startsWith('..');

function listFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

function measure(path, role) {
  const content = readFileSync(path);
  return { path, role, bytes: content.length, gzip: gzipSync(content).length };
}

function collectInitialAssets(distDir) {
  const indexPath = join(distDir, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(`No existe ${indexPath}. Ejecuta primero "npm run build".`);
  }

  const assets = new Map([[indexPath, measure(indexPath, 'html')]]);
  const external = [];
  const queue = [];

  for (const { url, role } of findInitialReferences(readFileSync(indexPath, 'utf8'))) {
    if (isExternal(url)) {
      external.push(url);
      continue;
    }
    const path = resolve(
      distDir,
      decodeURIComponent(url.split(/[?#]/, 1)[0]).replace(/^\/+/, '')
    );
    if (!isInside(distDir, path) || !existsSync(path)) {
      throw new Error(
        `index.html referencia "${url}", pero ese archivo no está en ${distDir}.`
      );
    }
    if (!assets.has(path)) {
      assets.set(path, measure(path, role));
      queue.push(path);
    }
  }

  // Red de seguridad: lo que un JS inicial importa de forma estática se
  // descarga antes de que él se ejecute, aunque index.html no lo declare.
  while (queue.length > 0) {
    const current = queue.shift();
    if (!/\.m?js$/.test(current)) continue;

    for (const [, , specifier] of readFileSync(current, 'utf8').matchAll(
      STATIC_IMPORT_RE
    )) {
      const target = resolve(dirname(current), specifier);
      if (assets.has(target) || !isInside(distDir, target) || !existsSync(target))
        continue;
      assets.set(target, measure(target, 'import estático'));
      queue.push(target);
    }
  }

  return { assets: [...assets.values()], external };
}

function summarizeDeferred(distDir, initial) {
  const counted = new Set(initial.map((asset) => asset.path));
  const deferred = listFiles(distDir)
    .filter((path) => /\.(m?js|css)$/.test(path))
    .filter((path) => !counted.has(path) && !SERVICE_WORKER_RE.test(toPosix(path)))
    .map((path) => measure(path, 'diferido'));

  return {
    files: deferred.length,
    gzip: deferred.reduce((sum, asset) => sum + asset.gzip, 0),
  };
}

function printReport({ distDir, assets, external, deferred, limitBytes }) {
  const total = assets.reduce((sum, asset) => sum + asset.gzip, 0);
  const byKind = { html: 0, js: 0, css: 0 };
  for (const asset of assets) {
    const kind =
      asset.role === 'html' ? 'html' : /\.css$/.test(asset.path) ? 'css' : 'js';
    byKind[kind] += asset.gzip;
  }

  const rows = assets.map((asset) => ({
    name: toPosix(relative(distDir, asset.path)),
    role: asset.role,
    raw: kb(asset.bytes),
    gzip: kb(asset.gzip),
  }));
  const nameWidth = Math.max(7, ...rows.map((row) => row.name.length));
  const roleWidth = Math.max(6, ...rows.map((row) => row.role.length));
  const rawWidth = Math.max(5, ...rows.map((row) => row.raw.length));
  const gzipWidth = Math.max(8, kb(total).length);

  console.log('Presupuesto de rendimiento (SPEC §10): peso gzip del arranque\n');
  console.log(
    `  ${'Archivo'.padEnd(nameWidth)}  ${'Origen'.padEnd(roleWidth)}  ${'Bruto'.padStart(rawWidth)}  ${'gzip'.padStart(gzipWidth)}`
  );
  for (const row of rows) {
    console.log(
      `  ${row.name.padEnd(nameWidth)}  ${row.role.padEnd(roleWidth)}  ${row.raw.padStart(rawWidth)}  ${row.gzip.padStart(gzipWidth)}`
    );
  }
  console.log(`\n  Total del arranque: ${kb(total)} gzip`);
  console.log(
    `  Por tipo: HTML ${kb(byKind.html)} · JS ${kb(byKind.js)} · CSS ${kb(byKind.css)}`
  );
  console.log(
    `  Presupuesto: ${kb(limitBytes)} gzip · uso ${((total / limitBytes) * 100).toFixed(1)} % · margen ${kb(limitBytes - total)}`
  );
  console.log(
    `  Fuera del presupuesto (carga diferida): ${deferred.files} archivos JS/CSS, ${kb(deferred.gzip)} gzip`
  );
  for (const url of external) {
    console.log(`  Aviso: ${url} es externo y no se mide.`);
  }

  if (total > limitBytes) {
    console.error(
      `\nFALLA: el arranque pesa ${kb(total)} gzip y supera el presupuesto de ${kb(limitBytes)} por ${kb(total - limitBytes)}.`
    );
    console.error(
      'Busca qué módulo pasó al chunk de entrada o a un modulepreload y cárgalo con React.lazy() o import().'
    );
    return 1;
  }

  console.log('\nOK: el arranque cumple el presupuesto.');
  return 0;
}

function main() {
  const { values } = parseArgs({
    options: { dist: { type: 'string' }, 'limit-kb': { type: 'string' } },
  });

  const limitKb = Number(values['limit-kb'] ?? DEFAULT_LIMIT_KB);
  if (!Number.isFinite(limitKb) || limitKb <= 0) {
    throw new Error(
      `--limit-kb debe ser un número positivo (recibido: "${values['limit-kb']}").`
    );
  }

  const distDir = resolve(
    values.dist ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
  );
  const { assets, external } = collectInitialAssets(distDir);

  if (assets.length < 2) {
    throw new Error('index.html no carga ningún JS ni CSS: el build parece vacío.');
  }

  process.exitCode = printReport({
    distDir,
    assets,
    external,
    deferred: summarizeDeferred(distDir, assets),
    limitBytes: limitKb * BYTES_PER_KB,
  });
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
