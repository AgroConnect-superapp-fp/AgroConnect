// Genera docs/Informe_Cierre_Auditoria_AgroConnect_2026-11-30.pdf
//
// 1. Renderiza la portada y el cuerpo con Chromium (Playwright).
// 2. Rellena los bloques de evidencia con el registro real de la verificación.
// 3. Numera el índice en dos pasadas usando los marcadores del PDF.
// 4. Une portada y cuerpo con pypdf y escribe los metadatos.
//
// Uso, desde la raíz del repositorio:  node docs/informe-cierre-auditoria/generar.mjs
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(DIR, '..', '..');
const TMP = join(DIR, '.build');
const SALIDA = join(RAIZ, 'docs', 'Informe_Cierre_Auditoria_AgroConnect_2026-11-30.pdf');
const LOG = join(RAIZ, 'docs', 'evidencias', '2026-11-30', 'verificacion-2026-11-30.log');
const LOG_ANTES = join(RAIZ, 'docs', 'evidencias', '2026-11-30', 'verificacion-2026-11-30-antes-de-corregir.log');
mkdirSync(TMP, { recursive: true });

const VERSION = '2.0';
const FECHA = '30/11/2026';

const estiloPlantilla = 'width:100%;box-sizing:border-box;padding:0 18mm;font-family:Inter,sans-serif;font-size:7.3pt;';
const ENCABEZADO = `
<div style="${estiloPlantilla}color:#5e7667;">
  <div style="display:flex;justify-content:space-between;border-bottom:0.6pt solid #cfe3d6;padding:0 0 2.4mm;">
    <span><b style="color:#1d5e2a;font-weight:700;">AgroConnect</b> · Informe de cierre de auditoría</span>
    <span>SENA ADSO · Ficha 3292136</span>
  </div>
</div>`;
const PIE = `
<div style="${estiloPlantilla}color:#60756a;">
  <div style="display:flex;justify-content:space-between;border-top:0.6pt solid #cfe0d4;padding:2.4mm 0 0;">
    <span>Documento verificado al ${FECHA} · Versión ${VERSION}</span>
    <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
  </div>
</div>`;

// ---------------------------------------------------------------------------
// Registro de la verificación: bloques por encabezado ("== ..." o "-- ...").
function bloques(texto) {
  const mapa = new Map();
  let actual = null;
  for (const linea of texto.split('\n')) {
    if (/^(==|--) /.test(linea)) {
      actual = linea.replace(/^(==|--) /, '').replace(/ ==$/, '').trim();
      mapa.set(actual, [linea]);
    } else if (actual) {
      mapa.get(actual).push(linea);
    }
  }
  for (const [clave, lineas] of mapa) {
    while (lineas.length && lineas[lineas.length - 1].trim() === '') lineas.pop();
    mapa.set(clave, lineas);
  }
  return mapa;
}

const textoLog = readFileSync(LOG, 'utf8');
const textoAntes = readFileSync(LOG_ANTES, 'utf8');
const registro = {
  completo: textoLog.trimEnd().split('\n'),
  bloques: bloques(textoLog),
  antes: textoAntes.trimEnd().split('\n'),
};

// Cifras que el texto toma del registro para no desfasarse de la evidencia.
const extraer = (texto, re, nombre) => {
  const m = texto.match(re);
  if (!m) throw new Error('No se encontró en el registro: ' + nombre);
  return m;
};
const resumenFinal = extraer(textoLog, /comprobaciones OK: (\d+) · FALLA: (\d+) · ERROR: (\d+)/, 'resumen');
const resumenAntes = extraer(textoAntes, /comprobaciones OK: (\d+) · FALLA: (\d+) · ERROR: (\d+)/, 'resumen inicial');
const resumen = {
  ok: resumenFinal[1],
  falla: resumenFinal[2],
  error: resumenFinal[3],
  'ok-antes': resumenAntes[1],
  'error-antes': resumenAntes[3],
  fecha: extraer(textoLog, /^Fecha: (\S+ \S+)/m, 'fecha')[1].slice(0, 16),
  commit: extraer(textoLog, /^Commit probado: (\w+)/m, 'commit')[1],
  pruebas: extraer(textoLog, /Tests: +(\d+) passed/, 'pruebas de la API')[1],
  suites: extraer(textoLog, /Test Suites: +(\d+) passed/, 'suites de la API')[1],
};
if (resumen.falla !== '0' || resumen.error !== '0') {
  throw new Error(`El registro final tiene fallas (${resumen.falla}) o errores (${resumen.error}); revisar antes de generar.`);
}

// ---------------------------------------------------------------------------
async function abrir(browser, archivo) {
  const page = await browser.newPage();
  await page.goto('file://' + join(DIR, archivo), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function prepararCuerpo(page, paginas) {
  await page.evaluate(({ registro, paginas }) => {
    const escapar = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const colorear = (linea) => {
      const l = escapar(linea);
      if (/^OK {2,}/.test(linea)) return l.replace(/^OK/, '<span class="ok">OK</span>');
      if (/^(ERROR|FALLA)/.test(linea)) return l.replace(/^(ERROR|FALLA)/, '<span class="error">$1</span>');
      if (/MongoServerError/.test(linea)) return '<span class="error">' + l + '</span>';
      if (/^(==|--) /.test(linea)) return '<span class="tit">' + l + '</span>';
      return l;
    };
    const bloquesMapa = new Map(registro.bloques);

    document.querySelectorAll('pre[data-log]').forEach((pre) => {
      const clave = pre.dataset.log;
      let lineas;
      if (clave === '*') {
        lineas = registro.completo;
      } else if (clave === 'cabecera') {
        lineas = registro.completo.slice(0, registro.completo.findIndex((l) => l.startsWith('== 1.')) - 1);
      } else if (clave === 'antes-errores') {
        lineas = registro.antes.filter((l) =>
          /^(Fecha|Commit local)|^ERROR|MongoServerError|^comprobaciones|colecciones:|^ {5}[a-z]/.test(l));
      } else {
        // Varias claves separadas por "|" se unen en una sola caja.
        lineas = clave.split('|').flatMap((c, i) => {
          const encontrado = [...bloquesMapa.entries()].find(([k]) => k.startsWith(c));
          if (!encontrado) throw new Error('No hay bloque en el registro para: ' + c);
          return i === 0 ? encontrado[1] : ['', ...encontrado[1]];
        });
      }
      if (pre.dataset.filtro) {
        const re = new RegExp(pre.dataset.filtro);
        lineas = lineas.filter((l) => re.test(l));
      }
      if (pre.dataset.quitar) {
        const re = new RegExp(pre.dataset.quitar);
        lineas = lineas.filter((l) => !re.test(l));
      }
      pre.innerHTML = lineas.map(colorear).join('\n');
    });

    document.querySelectorAll('[data-resumen]').forEach((el) => {
      const valor = registro.resumen[el.dataset.resumen];
      if (valor === undefined) throw new Error('Cifra desconocida: ' + el.dataset.resumen);
      el.textContent = valor;
    });

    // Título limpio para los marcadores del PDF: «H05 · Título (Crítica · Cerrado)».
    document.querySelectorAll('.hallazgo h2').forEach((h2) => {
      const copia = h2.cloneNode(true);
      const marca = copia.querySelector('.marca');
      const estado = marca ? marca.textContent.trim() : '';
      if (marca) marca.remove();
      const base = copia.textContent.replace(/\s+/g, ' ').trim();
      h2.setAttribute('aria-label', estado ? `${base} (${estado})` : base);
    });

    // Números de página del índice y de la tabla resumen.
    const normal = (s) => s.replace(/\s+/g, ' ').trim();
    document.querySelectorAll('[data-pag]').forEach((el) => {
      const destino = document.getElementById(el.dataset.pag);
      if (!destino) throw new Error('Referencia sin destino: ' + el.dataset.pag);
      const titulo = normal(destino.getAttribute('aria-label') || destino.textContent);
      const item = paginas.find((p) => normal(p.titulo) === titulo)
        || paginas.find((p) => normal(p.titulo).startsWith(titulo.slice(0, 14)));
      el.textContent = item ? String(item.pagina) : '00';
    });
  }, { registro: { ...registro, bloques: [...registro.bloques.entries()], resumen }, paginas });
}

function leerMarcadores(pdf) {
  const py = `
import json, sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
salida = []
def recorrer(items):
    for it in items:
        if isinstance(it, list):
            recorrer(it)
        else:
            salida.append({"titulo": it.title, "pagina": r.get_destination_page_number(it) + 1})
recorrer(r.outline)
print(json.dumps(salida, ensure_ascii=False))
`;
  return JSON.parse(execFileSync('python3', ['-I', '-c', py, pdf], { encoding: 'utf8' }));
}

async function renderizarCuerpo(browser, paginas, destino) {
  const page = await abrir(browser, 'informe.html');
  await prepararCuerpo(page, paginas);
  await page.pdf({
    path: destino,
    format: 'A4',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: ENCABEZADO,
    footerTemplate: PIE,
    margin: { top: '22mm', bottom: '19mm', left: '18mm', right: '18mm' },
    outline: true,
    tagged: true,
  });
  await page.close();
}

const browser = await chromium.launch();
try {
  const portada = await abrir(browser, 'portada.html');
  await portada.pdf({ path: join(TMP, 'portada.pdf'), format: 'A4', printBackground: true, margin: { top: 0, bottom: 0, left: 0, right: 0 } });
  await portada.close();

  // Primera pasada: sin números; segunda: con los números leídos de los marcadores.
  await renderizarCuerpo(browser, [], join(TMP, 'cuerpo-1.pdf'));
  let paginas = leerMarcadores(join(TMP, 'cuerpo-1.pdf'));
  await renderizarCuerpo(browser, paginas, join(TMP, 'cuerpo.pdf'));
  const comprobacion = leerMarcadores(join(TMP, 'cuerpo.pdf'));
  if (JSON.stringify(comprobacion) !== JSON.stringify(paginas)) {
    paginas = comprobacion;
    await renderizarCuerpo(browser, paginas, join(TMP, 'cuerpo.pdf'));
  }
} finally {
  await browser.close();
}

const unir = `
import sys
from pypdf import PdfReader, PdfWriter
portada, cuerpo, salida, version = sys.argv[1:5]
import re
w = PdfWriter()
w.append(PdfReader(portada), import_outline=False)
lector = PdfReader(cuerpo)
w.append(lector, import_outline=False)
w.add_outline_item("Portada", 0)

# Chromium pega el estado al título del hallazgo; se reescribe como «H05 · Título (Crítica · Cerrado)».
def titulo(t):
    m = re.match(r"^(H[0-9][0-9] · .*?)(Crítica|Alta|Media) · (Cerrado|Parcial)$", t)
    return f"{m.group(1)} ({m.group(2)} · {m.group(3)})" if m else t

def copiar(items, padre=None):
    ultimo = None
    for it in items:
        if isinstance(it, list):
            copiar(it, ultimo)
        else:
            ultimo = w.add_outline_item(titulo(it.title), lector.get_destination_page_number(it) + 1, parent=padre)

copiar(lector.outline)
w.add_metadata({
    "/Title": "AgroConnect — Informe de cierre de auditoría H01–H16",
    "/Subject": "Respuesta a los hallazgos de la auditoría documental de bases de datos, con evidencias — v" + version,
    "/Keywords": "AgroConnect, auditoría, H01-H16, PostgreSQL, MongoDB, RLS, SENA",
    "/Author": "Equipo AgroConnect · SENA ADSO Ficha 3292136",
    "/Creator": "AgroConnect · Informe de cierre de auditoría v" + version,
    "/Producer": "Chromium + pypdf",
})
w.page_mode = "/UseOutlines"
with open(salida, "wb") as f:
    w.write(f)
print(len(w.pages))
`;
const total = execFileSync('python3', ['-I', '-c', unir, join(TMP, 'portada.pdf'), join(TMP, 'cuerpo.pdf'), SALIDA, VERSION], { encoding: 'utf8' }).trim();
console.log(`PDF generado: docs/Informe_Cierre_Auditoria_AgroConnect_2026-11-30.pdf (${total} páginas)`);
