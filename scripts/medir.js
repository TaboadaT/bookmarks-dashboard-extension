#!/usr/bin/env node
/*
 * Medición reproducible de Bookmarks Dashboard (sin dependencias).
 *
 * Dos bloques:
 *   1. Tamaños de los ficheros de producción y del último paquete de dist/.
 *   2. Carga real en Chrome for Testing con la extensión cargada (--load-extension):
 *      FCP, DOMContentLoaded, load, heap tras el idle, nodos del DOM y cuándo
 *      termina cada script (eventos Network del protocolo DevTools).
 *
 * Se hacen varias rondas (3 por defecto) y se publica la mediana: los números
 * absolutos dependen de la máquina, pero repetir la medición en el mismo equipo
 * permite comparar cambios. Uso:
 *
 *   node scripts/medir.js [--rondas N] [--json] [--chrome <ruta>]
 *
 * Requiere Chrome for Testing (scripts/instalar-chrome-for-testing.ps1) y Node 22+.
 * Salida: 0 si mide; 2 si no hay Chrome for Testing.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {
  RAIZ,
  buscarChromeForTesting,
  lanzarChromeForTesting,
  esperarServiceWorker,
  abrirPagina,
  esperarA,
  esperar,
  Cdp,
  erroresDe,
  cerrarSesion,
} = require('./smoke-extension.js');

const LIGEROS = ['paleta.js', 'enfoque.js', 'captura.js', 'tema.js', 'cuentas.js'];
const PESADOS = [
  'apariencia.js', 'ajustes.js', 'papelera.js', 'salud.js', 'ayudante.js',
  'importacion.js', 'enlaces.js', 'extensiones.js', 'importacion-worker.js',
];

function kb(n) {
  return (n / 1024).toFixed(1) + ' KB';
}

function mediana(valores) {
  const v = valores.filter((x) => typeof x === 'number' && isFinite(x)).slice().sort((a, b) => a - b);
  if (v.length === 0) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function redondear(n, decimales = 1) {
  if (n === null || n === undefined) return null;
  const p = Math.pow(10, decimales);
  return Math.round(n * p) / p;
}

function tamanos() {
  // Los .json de la raíz que no sean manifest.json no son de producción.
  const produccion = fs.readdirSync(RAIZ).filter((f) =>
    (f.endsWith('.js') && fs.statSync(path.join(RAIZ, f)).isFile()) ||
    f === 'styles.css' || f === 'popup.css' || f === 'index.html' ||
    f === 'popup.html' || f === 'manifest.json'
  );
  const detalle = produccion.map((f) => ({ nombre: f, bytes: fs.statSync(path.join(RAIZ, f)).size }));
  detalle.sort((a, b) => b.bytes - a.bytes);
  const porNombre = Object.fromEntries(detalle.map((d) => [d.nombre, d.bytes]));
  const estaticos = ['theme-init.js', 'bookmarks-import.js', 'link-check.js', 'deshacer.js', 'utilidades.js', 'app.js'];
  const suma = (lista) => lista.reduce((t, n) => t + (porNombre[n] || 0), 0);
  const totalJs = detalle.filter((d) => d.nombre.endsWith('.js')).reduce((t, d) => t + d.bytes, 0);
  const totalCssHtml = detalle
    .filter((d) => /\.(css|html)$/.test(d.nombre) || d.nombre === 'manifest.json')
    .reduce((t, d) => t + d.bytes, 0);
  const distDir = path.join(RAIZ, 'dist');
  let zip = null;
  if (fs.existsSync(distDir)) {
    const zips = fs.readdirSync(distDir).filter((f) => f.endsWith('.zip'))
      .map((f) => ({ nombre: f, bytes: fs.statSync(path.join(distDir, f)).size, mtime: fs.statSync(path.join(distDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (zips.length) zip = zips[0];
  }
  return {
    detalle,
    totalBytes: totalJs + totalCssHtml,
    totalJs,
    totalCssHtml,
    nucleoEstatico: suma(estaticos) + porNombre['index.html'] + porNombre['styles.css'] + porNombre['background.js'] +
      porNombre['popup.js'] + porNombre['popup.html'] + porNombre['popup.css'] + porNombre['manifest.json'],
    ligeros: suma(LIGEROS),
    pesados: suma(PESADOS),
    zip,
  };
}

async function crearPaginaMedida(puerto) {
  const target = await abrirPagina(puerto, 'about:blank');
  const cdp = await new Cdp(target.webSocketDebuggerUrl).abrir();
  await cdp.enviar('Runtime.enable');
  await cdp.enviar('Page.enable');
  await cdp.enviar('Network.enable');
  await cdp.enviar('Log.enable');
  try { await cdp.enviar('Performance.enable'); } catch (_) { /* opcional */ }
  try { await cdp.enviar('Page.bringToFront'); } catch (_) { /* opcional */ }
  return cdp;
}

async function medirRonda(puerto, id) {
  const cdp = await crearPaginaMedida(puerto);
  try {
    const url = 'chrome-extension://' + id + '/index.html';
    await cdp.enviar('Page.navigate', { url });
    const completa = await esperarA(async () => (await cdp.evaluar('document.readyState')) === 'complete', 15000);
    if (!completa) throw new Error('index.html no terminó de cargar');
    // Espera al idle (timeout 2500 ms en app.js) y a que estén los cinco ligeros.
    const idle = await esperarA(async () => {
      return await cdp.evaluar(
        "['paleta.js','enfoque.js','captura.js','tema.js','cuentas.js'].every((n) => " +
        "Array.from(document.querySelectorAll('script[src]')).some((s) => s.getAttribute('src') === n))"
      );
    }, 10000, 100);
    if (!idle) throw new Error('No llegaron los módulos diferidos');
    await esperar(400);

    const datos = await cdp.evaluar(`(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const paints = {};
      performance.getEntriesByType('paint').forEach((p) => {
        paints[p.name] = Math.round(p.startTime * 10) / 10;
      });
      return {
        dclMs: nav.domContentLoadedEventEnd || 0,
        loadMs: nav.loadEventEnd || 0,
        paints,
        nodosDom: document.getElementsByTagName('*').length,
        tarjetas: document.querySelectorAll('.folder-card').length,
        scripts: Array.from(document.querySelectorAll('script[src]')).map((s) => s.getAttribute('src')),
        tema: document.documentElement.getAttribute('data-theme'),
        modulosListos: {
          paleta: typeof initPaleta,
          enfoque: typeof initEnfoque,
          captura: typeof initPegadoDeEnlaces,
          tema: typeof initTheme,
          cuentas: typeof initCuentasGoogle,
        },
      };
    })()`);

    let heapMB = null;
    try {
      const m = await cdp.enviar('Performance.getMetrics');
      const metricas = Object.fromEntries((m.metrics || []).map((x) => [x.name, x.value]));
      if (typeof metricas.JSHeapUsedSize === 'number') heapMB = metricas.JSHeapUsedSize / (1024 * 1024);
    } catch (_) { /* sin Performance.getMetrics */ }

    // Eventos Network: inicio de la navegación y fin de cada script.
    const peticiones = new Map();
    let navTs = null;
    for (const ev of cdp.eventos) {
      if (ev.method === 'Network.requestWillBeSent') {
        const req = ev.params.request;
        peticiones.set(ev.params.requestId, { url: req.url, ts: ev.params.timestamp, tipo: ev.params.type });
        if (navTs === null && req.url === url) navTs = ev.params.timestamp;
      } else if (ev.method === 'Network.loadingFinished') {
        const p = peticiones.get(ev.params.requestId);
        if (p) p.fin = ev.params.timestamp;
      } else if (ev.method === 'Network.loadingFailed') {
        const p = peticiones.get(ev.params.requestId);
        if (p) p.fallo = ev.params.errorText || 'error';
      }
    }
    const scripts = [];
    for (const p of peticiones.values()) {
      const m = /^chrome-extension:\/\/[a-p]+\/(.+\.js)(?:\?.*)?$/.exec(p.url);
      if (!m || p.tipo !== 'Script') continue;
      const nombre = m[1];
      const finMs = p.fin && navTs ? (p.fin - navTs) * 1000 : null;
      const durMs = p.fin ? (p.fin - p.ts) * 1000 : null;
      scripts.push({ nombre, finMs: redondear(finMs, 1), durMs: redondear(durMs, 2), fallo: p.fallo || null });
    }
    scripts.sort((a, b) => (a.finMs || 0) - (b.finMs || 0));

    const errores = erroresDe(cdp).filter((e) => !/favicon\.ico/.test(e));
    return {
      dclMs: redondear(datos.dclMs, 1),
      loadMs: redondear(datos.loadMs, 1),
      fcpMs: datos.paints['first-contentful-paint'] ?? null,
      fpMs: datos.paints['first-paint'] ?? null,
      heapMB: redondear(heapMB, 2),
      nodosDom: datos.nodosDom,
      tarjetas: datos.tarjetas,
      scriptsCargados: datos.scripts.map((s) => String(s).split('/').pop().split('?')[0]),
      scriptsRed: scripts,
      modulosListos: datos.modulosListos,
      errores,
    };
  } finally {
    cdp.cerrar();
  }
}

function resumirRondas(rondas) {
  const claves = ['dclMs', 'loadMs', 'fcpMs', 'fpMs', 'heapMB', 'nodosDom'];
  const resumen = {};
  for (const k of claves) {
    const vals = rondas.map((r) => r[k]).filter((v) => typeof v === 'number');
    resumen[k] = { mediana: redondear(mediana(vals), 2), valores: vals };
  }
  const porScript = {};
  for (const r of rondas) {
    for (const s of r.scriptsRed) {
      if (!porScript[s.nombre]) porScript[s.nombre] = { finMs: [], durMs: [] };
      if (typeof s.finMs === 'number') porScript[s.nombre].finMs.push(s.finMs);
      if (typeof s.durMs === 'number') porScript[s.nombre].durMs.push(s.durMs);
    }
  }
  const scripts = Object.entries(porScript).map(([nombre, d]) => ({
    nombre,
    finMs: redondear(mediana(d.finMs), 1),
    durMs: redondear(mediana(d.durMs), 2),
    rondas: d.finMs.length,
  })).sort((a, b) => (a.finMs ?? 99999) - (b.finMs ?? 99999));
  return {
    ...resumen,
    scripts,
    errores: Array.from(new Set(rondas.flatMap((r) => r.errores))),
  };
}

async function main() {
  const argv = process.argv.slice(2);
  let rutaChrome = null;
  const iChrome = argv.indexOf('--chrome');
  if (iChrome !== -1) rutaChrome = argv[iChrome + 1] || null;
  const iRondas = argv.indexOf('--rondas');
  let nRondas = 3;
  if (iRondas !== -1) {
    const n = parseInt(argv[iRondas + 1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 20) nRondas = n;
  }
  const comoJson = argv.includes('--json');

  const t = tamanos();
  const exe = buscarChromeForTesting(rutaChrome);
  if (!exe) {
    console.error('No se encontró Chrome for Testing. Instálalo con scripts/instalar-chrome-for-testing.ps1');
    console.error('o pasa --chrome <ruta> / define CHROME_FOR_TESTING.');
    process.exit(2);
  }
  const manifiesto = JSON.parse(fs.readFileSync(path.join(RAIZ, 'manifest.json'), 'utf8'));

  const rondas = [];
  let sesion = null;
  try {
    sesion = await lanzarChromeForTesting(exe);
    const sw = await esperarServiceWorker(sesion.puerto);
    if (!sw) throw new Error('No apareció el service worker de Bookmarks Dashboard.');
    for (let i = 0; i < nRondas; i++) {
      rondas.push(await medirRonda(sesion.puerto, sw.id));
    }
  } finally {
    if (sesion) await cerrarSesion(sesion);
  }
  const resumen = resumirRondas(rondas);

  if (comoJson) {
    console.log(JSON.stringify({
      version: manifiesto.version,
      chromeForTesting: exe,
      rondas: nRondas,
      tamanos: {
        totalBytes: t.totalBytes,
        totalJs: t.totalJs,
        totalCssHtml: t.totalCssHtml,
        nucleoEstatico: t.nucleoEstatico,
        ligeros: t.ligeros,
        pesados: t.pesados,
        zip: t.zip ? { nombre: t.zip.nombre, bytes: t.zip.bytes } : null,
        detalle: t.detalle,
      },
      resumen,
      mediciones: rondas,
    }, null, 2));
    return;
  }

  console.log('Bookmarks Dashboard ' + manifiesto.version + ' — medición reproducible');
  console.log('\n== Tamaños de producción (fuente) ==');
  for (const d of t.detalle) {
    console.log('  ' + d.nombre.padEnd(24) + kb(d.bytes).padStart(10));
  }
  console.log('  ' + '—'.repeat(34));
  console.log('  ' + 'Total JS'.padEnd(24) + kb(t.totalJs).padStart(10));
  console.log('  ' + 'Total CSS+HTML+manifest'.padEnd(24) + kb(t.totalCssHtml).padStart(10));
  console.log('  ' + 'Total producción'.padEnd(24) + kb(t.totalBytes).padStart(10));
  console.log('  Núcleo estático + SW + popup: ' + kb(t.nucleoEstatico));
  console.log('  Módulos ligeros (idle): ' + kb(t.ligeros));
  console.log('  Módulos pesados (bajo demanda): ' + kb(t.pesados));
  if (t.zip) console.log('  Último paquete: ' + t.zip.nombre + ' (' + kb(t.zip.bytes) + ')');

  console.log('\n== Chrome for Testing real — ' + nRondas + (nRondas === 1 ? ' ronda' : ' rondas') +
    ' (mediana; ' + path.basename(exe) + ') ==');
  const fmt = (x) => (x === null || x === undefined ? 'n/d' : String(x));
  console.log('  first-paint:          ' + fmt(resumen.fpMs.mediana) + ' ms   [' + resumen.fpMs.valores.join(', ') + ']');
  console.log('  FCP:                  ' + fmt(resumen.fcpMs.mediana) + ' ms   [' + resumen.fcpMs.valores.join(', ') + ']');
  console.log('  DOMContentLoaded:     ' + fmt(resumen.dclMs.mediana) + ' ms   [' + resumen.dclMs.valores.join(', ') + ']');
  console.log('  load:                 ' + fmt(resumen.loadMs.mediana) + ' ms   [' + resumen.loadMs.valores.join(', ') + ']');
  console.log('  Heap JS tras idle:    ' + fmt(resumen.heapMB.mediana) + ' MB');
  console.log('  Nodos del DOM:        ' + fmt(resumen.nodosDom.mediana));
  console.log('  Tarjetas de carpeta:  ' + rondas[0].tarjetas);
  const cargados = rondas[0].scriptsCargados;
  console.log('  Scripts en la página: ' + cargados.length + ' (' + cargados.join(', ') + ')');
  const okLigeros = LIGEROS.every((s) => cargados.includes(s));
  const okPesados = !PESADOS.some((s) => cargados.includes(s));
  console.log('  Ligeros en idle: ' + (okLigeros ? 'sí (5/5)' : 'NO') +
    ' — pesados cargados en idle: ' + (okPesados ? 'ninguno' : 'SÍ'));
  console.log('\n  Scripts (fin desde el inicio de la navegación, mediana de ' + nRondas + '):');
  for (const s of resumen.scripts) {
    console.log('    ' + s.nombre.padEnd(22) + String(fmt(s.finMs)).padStart(7) + ' ms   (carga ' +
      fmt(s.durMs) + ' ms)');
  }
  if (resumen.errores.length) {
    console.log('\n  Errores de consola: ' + resumen.errores.join(' | '));
  } else {
    console.log('\n  Sin errores de consola.');
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Error midiendo:', e && e.message ? e.message : e);
    process.exit(1);
  });
}

module.exports = { tamanos, medirRonda, resumirRondas, mediana };
