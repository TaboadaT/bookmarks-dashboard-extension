#!/usr/bin/env node
/*
 * Auditoría estática de compatibilidad con la versión mínima de Chrome (105).
 *
 * No sustituye a probar con un Chrome 105 real, pero evita que se cuele una
 * API, una extensión de Chrome o una característica CSS posterior a la 105
 * sin respaldo. Las características que sí se usan con guarda (hoy solo
 * `scheduler.yield`, Chrome 129, protegido con `typeof ... === 'function'`)
 * se aceptan y se listan como "guardadas".
 *
 * Uso: node scripts/compatibilidad.js [--json]
 * Salida: 0 si no hay incidencias; 1 si hay alguna.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const CHROME_MINIMO = 105;

/*
 * Cada característica lleva desde qué versión de Chrome existe y, si se usa
 * con una guarda válida, el patrón de esa guarda. Las de `tipo: 'css'` solo se
 * buscan en hojas de estilo; las demás, en JavaScript de producción.
 */
const CARACTERISTICAS = [
  // APIs web / JavaScript posteriores a Chrome 105.
  {
    id: 'scheduler.yield',
    desde: 129,
    regex: /\bscheduler\.yield\b/g,
    guarda: /typeof\s+scheduler(?:\s*!==\s*['"]undefined['"])?[\s\S]{0,80}?typeof\s+scheduler\.yield\s*===\s*['"]function['"]/,
    guardaVentana: 10,
  },
  { id: 'Promise.withResolvers', desde: 119, regex: /\bPromise\.withResolvers\b/g },
  { id: 'Promise.try', desde: 128, regex: /\bPromise\.try\b/g },
  { id: 'Array.fromAsync', desde: 121, regex: /\bArray\.fromAsync\b/g },
  { id: 'Object.groupBy', desde: 117, regex: /\bObject\.groupBy\b/g },
  { id: 'Map.groupBy', desde: 117, regex: /\bMap\.groupBy\b/g },
  { id: 'URL.canParse', desde: 120, regex: /\bURL\.canParse\b/g },
  { id: 'URL.parse', desde: 126, regex: /\bURL\.parse\b/g },
  { id: 'AbortSignal.any', desde: 116, regex: /\bAbortSignal\.any\b/g },
  { id: 'Set.prototype.union/intersection/difference', desde: 122, regex: /\bSet\.prototype\.(?:union|intersection|difference|symmetricDifference)\b/g },
  { id: 'Array.prototype.toSorted/toReversed/toSpliced', desde: 110, regex: /\.(?:toSorted|toReversed|toSpliced)\s*\(/g },
  { id: 'String.prototype.isWellFormed/toWellFormed', desde: 111, regex: /\.(?:isWellFormed|toWellFormed)\s*\(/g },
  { id: 'RegExp.escape', desde: 136, regex: /\bRegExp\.escape\b/g },
  { id: 'Error.isError', desde: 134, regex: /\bError\.isError\b/g },

  // APIs de extensión de Chrome posteriores a Chrome 105.
  { id: 'chrome.sidePanel', desde: 114, regex: /\bchrome\.sidePanel\b/g },
  { id: 'chrome.offscreen', desde: 109, regex: /\bchrome\.offscreen\b/g },
  { id: 'chrome.userScripts', desde: 120, regex: /\bchrome\.userScripts\b/g },
  { id: 'chrome.documentPictureInPicture', desde: 116, regex: /\bchrome\.documentPictureInPicture\b/g },
  { id: 'chrome.readingList', desde: 120, regex: /\bchrome\.readingList\b/g },
  { id: 'chrome.runtime.getContexts', desde: 116, regex: /\bchrome\.runtime\.getContexts\b/g },
  { id: 'chrome.systemLog', desde: 125, regex: /\bchrome\.systemLog\b/g },

  // CSS posterior a Chrome 105.
  { id: 'color-mix()', desde: 111, tipo: 'css', regex: /\bcolor-mix\s*\(/g },
  { id: 'oklch()/oklab()/lab()/lch()', desde: 111, tipo: 'css', regex: /\b(?:oklch|oklab|lab|lch)\s*\(/g },
  { id: 'text-wrap: balance/pretty', desde: 114, tipo: 'css', regex: /\btext-wrap\s*:\s*(?:balance|pretty)\b/g },
  { id: 'unidades dvh/svh/lvh', desde: 108, tipo: 'css', regex: /\b\d+(?:\.\d+)?(?:dvh|svh|lvh)\b/g },
  { id: 'subgrid', desde: 117, tipo: 'css', regex: /\bsubgrid\b/g },
  { id: ':user-invalid/:user-valid', desde: 119, tipo: 'css', regex: /:user-(?:invalid|valid)\b/g },
  { id: 'light-dark()', desde: 123, tipo: 'css', regex: /\blight-dark\s*\(/g },
  { id: 'field-sizing', desde: 123, tipo: 'css', regex: /\bfield-sizing\s*:/g },
  { id: 'interpolate-size', desde: 129, tipo: 'css', regex: /\binterpolate-size\s*:/g },
  { id: 'anchor-name/position-anchor', desde: 125, tipo: 'css', regex: /\b(?:anchor-name|position-anchor)\s*:/g },
  { id: 'view-transition-name/@view-transition', desde: 111, tipo: 'css', regex: /(?:view-transition-name\s*:|@view-transition\b)/g },
  { id: '@starting-style', desde: 117, tipo: 'css', regex: /@starting-style\b/g },
  { id: '@scope', desde: 118, tipo: 'css', regex: /@scope\b/g },
  { id: 'anidamiento CSS (&)', desde: 112, tipo: 'css', regex: /^\s*&[\s:.#\[]/gm },
];

function escaparRegex(texto) {
  return String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function listarFuentes(raiz) {
  const archivos = [];
  for (const nombre of fs.readdirSync(raiz)) {
    if (!nombre.endsWith('.js') && !nombre.endsWith('.css')) continue;
    if (nombre.endsWith('.test.js')) continue;
    const ruta = path.join(raiz, nombre);
    if (fs.statSync(ruta).isFile()) archivos.push(nombre);
  }
  return archivos.sort();
}

/**
 * Analiza un texto como si fuera un fichero de producción. Devuelve las
 * características encontradas, separando incidencias (posteriores a 105 sin
 * guarda) de las guardadas o permitidas.
 */
function analizarCodigo(codigo, archivo = 'prueba.js', opciones = {}) {
  const esCss = /\.css$/i.test(archivo);
  const incidencias = [];
  const guardadas = [];
  const lineas = String(codigo).split(/\r?\n/);

  for (const f of CARACTERISTICAS) {
    if (f.tipo === 'css' && !esCss) continue;
    if (f.tipo !== 'css' && esCss) continue;
    if (opciones.soloPosteriores && f.desde <= CHROME_MINIMO) continue;

    for (let i = 0; i < lineas.length; i++) {
      const regex = new RegExp(f.regex.source, f.regex.flags.includes('g') ? f.regex.flags : f.regex.flags + 'g');
      if (!regex.test(lineas[i])) continue;

      const registro = {
        id: f.id,
        desde: f.desde,
        archivo,
        linea: i + 1,
      };
      if (f.permitido || f.desde <= CHROME_MINIMO) {
        guardadas.push({ ...registro, motivo: f.guarda ? 'permitida con guarda' : `disponible en Chrome ${f.desde}` });
        continue;
      }
      if (f.guarda) {
        const ventana = Math.max(0, f.guardaVentana || 6);
        const contexto = lineas.slice(Math.max(0, i - ventana), i + ventana + 1).join('\n');
        if (f.guarda.test(contexto)) {
          guardadas.push({ ...registro, motivo: 'guardada con typeof' });
          continue;
        }
      }
      incidencias.push(registro);
    }
  }
  return { incidencias, guardadas };
}

function auditarCompatibilidad(opciones = {}) {
  const raiz = opciones.raiz ? path.resolve(opciones.raiz) : RAIZ;
  const incidencias = [];
  const guardadas = [];
  const archivos = listarFuentes(raiz);

  let manifiesto = null;
  try {
    manifiesto = JSON.parse(fs.readFileSync(path.join(raiz, 'manifest.json'), 'utf8'));
  } catch (e) {
    incidencias.push({ id: 'manifest.json ilegible', desde: 0, archivo: 'manifest.json', linea: 0, detalle: e.message });
  }

  let minimo = null;
  if (manifiesto) {
    minimo = Number(manifiesto.minimum_chrome_version);
    if (!Number.isInteger(minimo) || minimo !== CHROME_MINIMO) {
      incidencias.push({
        id: `minimum_chrome_version debe ser ${CHROME_MINIMO}`,
        desde: 0,
        archivo: 'manifest.json',
        linea: 0,
        detalle: String(manifiesto.minimum_chrome_version),
      });
    }
    if (manifiesto.manifest_version !== 3) {
      incidencias.push({ id: 'manifest_version debe ser 3', desde: 0, archivo: 'manifest.json', linea: 0 });
    }
  }

  for (const nombre of archivos) {
    const codigo = fs.readFileSync(path.join(raiz, nombre), 'utf8');
    const res = analizarCodigo(codigo, nombre);
    incidencias.push(...res.incidencias);
    guardadas.push(...res.guardadas);
  }

  return {
    ok: incidencias.length === 0,
    minimo: CHROME_MINIMO,
    manifiesto: minimo,
    archivos,
    incidencias,
    guardadas: guardadas.sort((a, b) => a.archivo.localeCompare(b.archivo) || a.linea - b.linea),
  };
}

function formatearLinea(r) {
  const donde = r.archivo + (r.linea ? ':' + r.linea : '');
  const version = r.desde ? ` (Chrome ${r.desde}+)` : '';
  return `${donde}  ${r.id}${version}${r.detalle ? '  [' + r.detalle + ']' : ''}`;
}

function main() {
  const argv = process.argv.slice(2);
  const comoJson = argv.includes('--json');
  const res = auditarCompatibilidad();
  if (comoJson) {
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  }
  console.log(`Compatibilidad con Chrome ${res.minimo} (manifest: ${res.manifiesto ?? 'ausente'}): ${res.archivos.length} ficheros JS/CSS revisados`);
  for (const g of res.guardadas) {
    console.log('  OK    ' + formatearLinea(g) + ' — ' + g.motivo);
  }
  if (res.incidencias.length > 0) {
    for (const i of res.incidencias) console.log('  FALLO ' + formatearLinea(i));
    console.log(`COMPATIBILIDAD: ${res.incidencias.length} INCIDENCIA(S)`);
    process.exit(1);
  }
  console.log('COMPATIBILIDAD: OK (ninguna característica posterior a Chrome 105 sin guarda)');
}

if (require.main === module) main();

module.exports = {
  CHROME_MINIMO,
  CARACTERISTICAS,
  analizarCodigo,
  auditarCompatibilidad,
  listarFuentes,
};
