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
  'herramientas.js', 'link-check.js', 'bookmarks-import.js',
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

/**
 * Siembra la biblioteca real de Chrome con un perfil sintético reproducible:
 * una carpeta Bench con carpetas de 100 marcadores (hasta `total` marcadores).
 * Se hace por la API de bookmarks desde popup.html para no depender del
 * formato interno del fichero Bookmarks del perfil.
 */
async function sembrarBibliotecaSintetica(puerto, id, total) {
  const target = await abrirPagina(puerto, 'chrome-extension://' + id + '/popup.html');
  const cdp = await new Cdp(target.webSocketDebuggerUrl).abrir();
  try {
    await cdp.enviar('Runtime.enable');
    await esperarA(async () => (await cdp.evaluar('document.readyState')) === 'complete', 10000);
    const datos = await cdp.evaluar(`(async () => {
      const total = ${Number(total)};
      const porCarpeta = 100;
      const nCarpetas = Math.max(1, Math.ceil(total / porCarpeta));
      const crear = (obj) => new Promise((resolver, rechazar) => {
        chrome.bookmarks.create(obj, (r) => {
          if (chrome.runtime.lastError) rechazar(new Error(chrome.runtime.lastError.message));
          else resolver(r);
        });
      });
      const arbol = await new Promise((resolver) => chrome.bookmarks.getTree(resolver));
      const raiz = arbol && arbol[0];
      const bar = raiz && raiz.children && (raiz.children[0] || raiz);
      if (!bar) return { error: 'sin raiz' };
      const bench = await crear({ parentId: bar.id, title: 'Bench' });
      const carpetaIds = [];
      for (let i = 0; i < nCarpetas; i++) {
        const c = await crear({ parentId: bench.id, title: 'Bench folder ' + (i + 1) });
        carpetaIds.push(c.id);
      }
      let creados = 0;
      for (let c = 0; c < carpetaIds.length; c++) {
        const cuantos = Math.min(porCarpeta, total - c * porCarpeta);
        for (let base = 0; base < cuantos; base += 40) {
          const tanda = [];
          const fin = Math.min(cuantos, base + 40);
          for (let i = base; i < fin; i++) {
            const n = c * porCarpeta + i;
            tanda.push(crear({
              parentId: carpetaIds[c],
              title: 'Benchmark ' + n + ' doc ',
              url: 'https://bench.example.com/' + n + '/pagina',
            }));
          }
          await Promise.all(tanda);
          creados += tanda.length;
        }
      }
      try { localStorage.removeItem('ultimaNavegacion'); } catch (_) {}
      return { benchId: bench.id, carpetaIds, total: creados };
    })()`);
    if (datos && datos.error) throw new Error('No se pudo sembrar el perfil: ' + datos.error);
    return datos;
  } finally {
    cdp.cerrar();
    try {
      await fetch('http://127.0.0.1:' + puerto + '/json/close/' + encodeURIComponent(target.id));
    } catch (_) { /* el target se cierra al matar Chrome */ }
  }
}

/**
 * Ronda sobre la biblioteca sintética: carga inicial con todos los marcadores,
 * abrir la carpeta Bench, abrir una carpeta de 100 marcadores, pintar el árbol
 * lateral, construir el índice de búsqueda local y buscar.
 */
async function medirRondaSintetica(puerto, id, datos) {
  const target = await abrirPagina(puerto, 'chrome-extension://' + id + '/index.html');
  const cdp = await new Cdp(target.webSocketDebuggerUrl).abrir();
  try {
    await cdp.enviar('Runtime.enable');
    await cdp.enviar('Page.enable');
    await cdp.enviar('Network.enable');
    await cdp.enviar('Log.enable');
    try { await cdp.enviar('Performance.enable'); } catch (_) { /* opcional */ }
    try { await cdp.enviar('Page.bringToFront'); } catch (_) { /* opcional */ }
    const completa = await esperarA(async () => (await cdp.evaluar('document.readyState')) === 'complete', 20000);
    if (!completa) throw new Error('index.html no terminó de cargar (sintético)');
    const listo = await esperarA(async () => {
      return await cdp.evaluar(
        "typeof abrirCarpeta === 'function' && document.querySelectorAll('#main-content-grid .folder-card').length > 0"
      );
    }, 20000, 100);
    if (!listo) {
      let diagnostico = '';
      try {
        diagnostico = await cdp.evaluar(
          "JSON.stringify({ready:document.readyState,url:location.href,cards:document.querySelectorAll('#main-content-grid .folder-card').length,html:document.getElementById('main-content-grid') ? document.getElementById('main-content-grid').textContent.slice(0,80) : 'sin grid'})"
        );
      } catch (_) { /* sin diagnóstico */ }
      throw new Error('La rejilla raíz no pintó tarjetas (sintético): ' + diagnostico +
        ' | ' + erroresDe(cdp).slice(0, 3).join(' ; '));
    }
    // Da tiempo al precalentamiento del índice (350 ms tras el callback idle).
    await esperar(500);

    const datosRonda = await cdp.evaluar(`(async () => {
      const info = ${JSON.stringify(datos)};
      const ahora = () => performance.now();
      const hasta = async (desde, fn, ms = 15000) => {
        while (ahora() - desde < ms) {
          try { if (fn()) return ahora() - desde; } catch (_) {}
          await new Promise((r) => setTimeout(r, 1));
        }
        return null;
      };
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const paints = {};
      performance.getEntriesByType('paint').forEach((p) => { paints[p.name] = Math.round(p.startTime * 10) / 10; });
      const base = {
        dclMs: Math.round((nav.domContentLoadedEventEnd || 0) * 10) / 10,
        loadMs: Math.round((nav.loadEventEnd || 0) * 10) / 10,
        fcpMs: paints['first-contentful-paint'] ?? null,
        msTarjetas: (typeof msPrimerasTarjetas === 'number' ? Math.round(msPrimerasTarjetas * 10) / 10 : null),
        msFrescoAplicado: (typeof msArbolFrescoAplicado === 'number' ? Math.round(msArbolFrescoAplicado * 10) / 10 : null),
        desdeCache: Array.isArray(marcasRendimientoCarga) &&
          marcasRendimientoCarga.some((marca) => marca && marca[0] === 'primer pintado desde cache'),
        nodosIniciales: document.getElementsByTagName('*').length,
        tarjetasRaiz: document.querySelectorAll('#main-content-grid .folder-card').length,
      };

      // 0) Índice precalentado en segundo plano tras el arranque.
      const precalentado = !!(indiceMarcadoresCache && indiceMarcadoresVersion === versionContenido);
      let msBusquedaPrecalentada = null;
      if (precalentado) {
        const tp = ahora();
        await buscarTokensLocales('benchmark pagina', { texto: 'benchmark pagina' }, new Set());
        msBusquedaPrecalentada = ahora() - tp;
      }

      // 1) Abrir Bench (carpetas de 100 marcadores).
      const tBench = ahora();
      abrirCarpeta(info.benchId, 'Bench');
      const esperadas = Math.min(info.carpetaIds.length, 60);
      const msBench = await hasta(tBench, () =>
        document.querySelectorAll('#main-content-grid .folder-card').length >= esperadas);
      const tarjetasBench = document.querySelectorAll('#main-content-grid .folder-card').length;

      // 2) Abrir la primera carpeta (100 marcadores).
      const primera = document.querySelector('#main-content-grid .folder-card');
      const tCarpeta = ahora();
      if (primera) primera.click();
      const msCarpeta = await hasta(tCarpeta, () =>
        document.querySelectorAll('#main-content-grid .bookmark-card').length >= 100);
      const tarjetasCarpeta = document.querySelectorAll('#main-content-grid .bookmark-card').length;
      const nodosCarpeta = document.getElementsByTagName('*').length;

      // 3) Árbol lateral.
      const tArbol = ahora();
      pintarArbolCarpetas();
      const msArbol = ahora() - tArbol;

      // 4) Índice local y búsqueda por dos tokens (usa el índice normalizado).
      let msIndice = null;
      let msBusquedaLocal = null;
      let resultadosLocales = 0;
      try {
        indiceMarcadoresCache = null;
        indiceMarcadoresVersion = -1;
        const tIndice = ahora();
        const indice = indiceMarcadores();
        msIndice = ahora() - tIndice;
        const tBusqueda = ahora();
        const res = await buscarTokensLocales('benchmark pagina', { texto: 'benchmark pagina' }, new Set());
        msBusquedaLocal = ahora() - tBusqueda;
        resultadosLocales = Array.isArray(res) ? res.length : 0;
      } catch (_) { /* si el índice no está disponible se reporta n/d */ }

      let heapMB = null;
      try {
        if (performance.memory && typeof performance.memory.usedJSHeapSize === 'number') {
          heapMB = performance.memory.usedJSHeapSize / (1024 * 1024);
        }
      } catch (_) { /* sin performance.memory */ }

      const redondear = (n) => (n === null || n === undefined ? null : Math.round(n * 10) / 10);
      return {
        ...base,
        msBench: redondear(msBench),
        tarjetasBench,
        msCarpeta: redondear(msCarpeta),
        tarjetasCarpeta,
        nodosCarpeta,
        msArbol: redondear(msArbol),
        precalentado,
        msBusquedaPrecalentada: redondear(msBusquedaPrecalentada),
        msIndice: redondear(msIndice),
        msBusquedaLocal: redondear(msBusquedaLocal),
        resultadosLocales,
        heapMB: redondear(heapMB),
      };
    })()`);

    let metricas = null;
    try {
      const m = await cdp.enviar('Performance.getMetrics');
      const mapa = Object.fromEntries((m.metrics || []).map((x) => [x.name, x.value]));
      metricas = {
        layoutMs: redondear((mapa.LayoutDuration || 0) * 1000, 1),
        recalcStyleMs: redondear((mapa.RecalcStyleDuration || 0) * 1000, 1),
        scriptMs: redondear((mapa.ScriptDuration || 0) * 1000, 1),
        tareaMs: redondear((mapa.TaskDuration || 0) * 1000, 1),
        recalcStyleCount: mapa.RecalcStyleCount ?? null,
        layoutCount: mapa.LayoutCount ?? null,
      };
    } catch (_) { /* sin Performance.getMetrics */ }
    const errores = erroresDe(cdp);
    return { ...datosRonda, metricas, errores };
  } finally {
    // La ronda deja navegación recordada: se borra para que la siguiente
    // empiece en la raíz (si no, la página restaura la última carpeta abierta).
    try {
      await cdp.evaluar("try { localStorage.removeItem('ultimaNavegacion'); } catch (_) {}");
    } catch (_) { /* página ya cerrada */ }
    cdp.cerrar();
    try {
      await fetch('http://127.0.0.1:' + puerto + '/json/close/' + encodeURIComponent(target.id));
    } catch (_) { /* el target se cierra al matar Chrome */ }
  }
}

function resumirRondasSinteticas(rondas) {
  const claves = ['dclMs', 'loadMs', 'fcpMs', 'msTarjetas', 'msFrescoAplicado', 'msBench', 'msCarpeta', 'msArbol', 'msIndice',
    'msBusquedaLocal', 'msBusquedaPrecalentada', 'nodosIniciales', 'nodosCarpeta', 'heapMB',
    'layoutMs', 'recalcStyleMs', 'scriptMs', 'tareaMs'];
  const resumen = {};
  for (const k of claves) {
    const vals = rondas.map((r) => {
      if (k in r) return r[k];
      if (r.metricas && k in r.metricas) return r.metricas[k];
      return null;
    }).filter((v) => typeof v === 'number');
    resumen[k] = { mediana: redondear(mediana(vals), 2), valores: vals };
  }
  resumen.errores = Array.from(new Set(rondas.flatMap((r) => r.errores || [])));
  resumen.tarjetasBench = rondas[0].tarjetasBench;
  resumen.tarjetasCarpeta = rondas[0].tarjetasCarpeta;
  resumen.resultadosLocales = rondas[0].resultadosLocales;
  resumen.precalentado = rondas[0].precalentado;
  resumen.desdeCache = rondas.every((r) => r.desdeCache === true);
  return resumen;
}

/**
 * Siembra un fondo propio sintético pesado (JPEG ~1,2 MB) y su preview (JPEG
 * ~40 KB) en localStorage para medir cuánto pesa el fondo en el primer pintado
 * y comprobar que se aplica la imagen completa tras el arranque.
 */
async function sembrarFondoSintetico(puerto, id) {
  const target = await abrirPagina(puerto, 'chrome-extension://' + id + '/popup.html');
  const cdp = await new Cdp(target.webSocketDebuggerUrl).abrir();
  try {
    await cdp.enviar('Runtime.enable');
    await esperarA(async () => (await cdp.evaluar('document.readyState')) === 'complete', 10000);
    const datos = await cdp.evaluar(`(() => {
      const c = document.createElement('canvas');
      c.width = 1920;
      c.height = 1080;
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(1920, 1080);
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = Math.floor(Math.random() * 255);
        img.data[i + 1] = Math.floor(Math.random() * 255);
        img.data[i + 2] = Math.floor(Math.random() * 255);
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      let full = '';
      for (const q of [0.7, 0.6, 0.5, 0.4]) {
        const u = c.toDataURL('image/jpeg', q);
        if (u.length <= 1400000) { full = u; break; }
      }
      const p = document.createElement('canvas');
      p.width = 480;
      p.height = 270;
      p.getContext('2d').drawImage(c, 0, 0, 480, 270);
      const preview = p.toDataURL('image/jpeg', 0.55);
      localStorage.setItem('themeWallpaper', 'personal');
      localStorage.setItem('themeWallpaperImage', full);
      localStorage.setItem('themeWallpaperPreview', preview);
      localStorage.setItem('themeWallpaperVeil', '0.55');
      localStorage.removeItem('ultimaNavegacion');
      return { full: full.length, preview: preview.length };
    })()`);
    return datos;
  } finally {
    cdp.cerrar();
    try {
      await fetch('http://127.0.0.1:' + puerto + '/json/close/' + encodeURIComponent(target.id));
    } catch (_) { /* el target se cierra al matar Chrome */ }
  }
}

/**
 * Primera pestaña sobre un perfil recién sembrado: mide la carga sin caché y
 * espera a que se escriba la caché del árbol para lanzar después las rondas
 * con caché (--cache-arbol).
 */
async function medirPrimeraCargaSinCache(puerto, id) {
  const target = await abrirPagina(puerto, 'chrome-extension://' + id + '/index.html');
  const cdp = await new Cdp(target.webSocketDebuggerUrl).abrir();
  try {
    await cdp.enviar('Runtime.enable');
    await cdp.enviar('Page.enable');
    await cdp.enviar('Log.enable');
    const completa = await esperarA(async () => (await cdp.evaluar('document.readyState')) === 'complete', 20000);
    if (!completa) throw new Error('La primera página no terminó de cargar');
    const listo = await esperarA(async () =>
      await cdp.evaluar("document.querySelectorAll('#main-content-grid .folder-card').length > 0"), 20000, 50);
    if (!listo) throw new Error('La primera página no pintó tarjetas');
    await esperar(150);
    const datos = await cdp.evaluar(`(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const paints = {};
      performance.getEntriesByType('paint').forEach((p) => { paints[p.name] = Math.round(p.startTime * 10) / 10; });
      return {
        dclMs: Math.round((nav.domContentLoadedEventEnd || 0) * 10) / 10,
        loadMs: Math.round((nav.loadEventEnd || 0) * 10) / 10,
        fcpMs: paints['first-contentful-paint'] ?? null,
        msTarjetas: (typeof msPrimerasTarjetas === 'number' ? Math.round(msPrimerasTarjetas * 10) / 10 : null),
        msFrescoAplicado: (typeof msArbolFrescoAplicado === 'number' ? Math.round(msArbolFrescoAplicado * 10) / 10 : null),
        desdeCache: Array.isArray(marcasRendimientoCarga) &&
          marcasRendimientoCarga.some((marca) => marca && marca[0] === 'primer pintado desde cache'),
      };
    })()`);
    let cacheOk = false;
    const limite = Date.now() + 4000;
    while (Date.now() < limite) {
      cacheOk = await cdp.evaluar('leerArbolDeCache().then((c) => !!(c && c.arbol))');
      if (cacheOk) break;
      await esperar(150);
    }
    return { ...datos, cacheOk };
  } finally {
    cdp.cerrar();
    try {
      await fetch('http://127.0.0.1:' + puerto + '/json/close/' + encodeURIComponent(target.id));
    } catch (_) { /* el target se cierra al matar Chrome */ }
  }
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
        fondoLargo: document.documentElement.style.getPropertyValue('--fondo-image').length,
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
      fondoLargo: datos.fondoLargo ?? null,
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
  let sintetico = 0;
  const iSint = argv.findIndex((a) => a === '--sintetico' || a.startsWith('--sintetico='));
  if (iSint !== -1) {
    const arg = argv[iSint];
    if (arg.includes('=')) {
      sintetico = parseInt(arg.split('=')[1], 10) || 2000;
    } else {
      const sig = argv[iSint + 1];
      sintetico = sig && /^\d+$/.test(sig) ? parseInt(sig, 10) : 2000;
    }
    if (!Number.isFinite(sintetico) || sintetico < 100) sintetico = 100;
    if (sintetico > 50000) sintetico = 50000;
  }
  const conFondo = argv.includes('--fondo');
  const conCacheArbol = argv.includes('--cache-arbol');
  if (conCacheArbol && sintetico === 0) sintetico = 20000;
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
  let datosSinteticos = null;
  let datosFondo = null;
  let datosCacheArbol = null;
  try {
    sesion = await lanzarChromeForTesting(exe);
    const sw = await esperarServiceWorker(sesion.puerto);
    if (!sw) throw new Error('No apareció el service worker de Bookmarks Dashboard.');
    if (sintetico > 0) {
      datosSinteticos = await sembrarBibliotecaSintetica(sesion.puerto, sw.id, sintetico);
      if (conCacheArbol) {
        datosCacheArbol = await medirPrimeraCargaSinCache(sesion.puerto, sw.id);
        if (!datosCacheArbol.cacheOk) {
          throw new Error('La caché del árbol no se escribió en IndexedDB (--cache-arbol)');
        }
      }
      for (let i = 0; i < nRondas; i++) {
        rondas.push(await medirRondaSintetica(sesion.puerto, sw.id, datosSinteticos));
      }
    } else {
      if (conFondo) datosFondo = await sembrarFondoSintetico(sesion.puerto, sw.id);
      for (let i = 0; i < nRondas; i++) {
        rondas.push(await medirRonda(sesion.puerto, sw.id));
      }
    }
  } finally {
    if (sesion) await cerrarSesion(sesion);
  }
  const resumen = sintetico > 0 ? resumirRondasSinteticas(rondas) : resumirRondas(rondas);

  if (comoJson) {
    console.log(JSON.stringify({
      version: manifiesto.version,
      chromeForTesting: exe,
      rondas: nRondas,
      sintetico: sintetico > 0 ? { marcadores: sintetico, datos: datosSinteticos } : null,
      cacheArbol: datosCacheArbol ? { primeraSinCache: datosCacheArbol, resumen: { desdeCache: resumen.desdeCache } } : null,
      fondo: datosFondo,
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

  const fmt = (x) => (x === null || x === undefined ? 'n/d' : String(x));
  if (sintetico > 0) {
    console.log('\n== Chrome for Testing real - perfil sintético de ' + sintetico +
      ' marcadores (' + nRondas + (nRondas === 1 ? ' ronda' : ' rondas') + '; ' +
      path.basename(exe) + ') ==');
    console.log('  Carpetas de 100 marcadores: ' + (datosSinteticos.carpetaIds.length));
    console.log('  Carga inicial:        DCL ' + fmt(resumen.dclMs.mediana) + ' ms | load ' +
      fmt(resumen.loadMs.mediana) + ' ms | FCP ' + fmt(resumen.fcpMs.mediana) + ' ms');
    console.log('  Tarjetas raíz:        ' + fmt(resumen.msTarjetas.mediana) +
      ' ms desde el inicio de la navegación' +
      (datosCacheArbol ? ' (desde caché: ' + (resumen.desdeCache ? 'sí' : 'NO') + ')' : ''));
    if (datosCacheArbol) {
      console.log('  Primera pestaña sin caché: DCL ' + fmt(datosCacheArbol.dclMs) + ' ms | load ' +
        fmt(datosCacheArbol.loadMs) + ' ms | FCP ' + fmt(datosCacheArbol.fcpMs) + ' ms | tarjetas ' +
        fmt(datosCacheArbol.msTarjetas) + ' ms');
      console.log('  Con caché: árbol fresco aplicado a los ' + fmt(resumen.msFrescoAplicado.mediana) + ' ms');
    }
    console.log('  Nodos DOM inicial:    ' + fmt(resumen.nodosIniciales.mediana) +
      ' (tarjetas raíz: ' + resumen.tarjetasBench + ')');
    console.log('  Abrir Bench:          ' + fmt(resumen.msBench.mediana) + ' ms (' +
      resumen.tarjetasBench + ' carpetas)');
    console.log('  Abrir carpeta 100:    ' + fmt(resumen.msCarpeta.mediana) + ' ms (' +
      resumen.tarjetasCarpeta + ' marcadores; nodos DOM ' +
      fmt(resumen.nodosCarpeta.mediana) + ')');
    console.log('  Repintar árbol:       ' + fmt(resumen.msArbol.mediana) + ' ms');
    console.log('  Índice precalentado:  ' + (resumen.precalentado ? 'sí' : 'no') +
      ' | 1ª búsqueda sobre él: ' + fmt(resumen.msBusquedaPrecalentada.mediana) + ' ms');
    console.log('  Índice local (frío):  ' + fmt(resumen.msIndice.mediana) + ' ms');
    console.log('  Búsqueda local 2 tok: ' + fmt(resumen.msBusquedaLocal.mediana) + ' ms (' +
      resumen.resultadosLocales + ' resultados)');
    console.log('  Heap tras la ronda:   ' + fmt(resumen.heapMB.mediana) + ' MB');
    console.log('  Layout:               ' + fmt(resumen.layoutMs.mediana) +
      ' ms | RecalcStyle ' + fmt(resumen.recalcStyleMs.mediana) +
      ' ms | Script ' + fmt(resumen.scriptMs.mediana) +
      ' ms | Tarea ' + fmt(resumen.tareaMs.mediana) + ' ms');
    if (resumen.errores.length) {
      console.log('\n  Errores de consola: ' + resumen.errores.join(' | '));
    } else {
      console.log('\n  Sin errores de consola.');
    }
    return;
  }

  console.log('\n== Chrome for Testing real - ' + nRondas + (nRondas === 1 ? ' ronda' : ' rondas') +
    ' (mediana; ' + path.basename(exe) + ') ==');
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
    ' - pesados cargados en idle: ' + (okPesados ? 'ninguno' : 'SÍ'));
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
  if (datosFondo) {
    console.log('\n  Fondo propio sintético: ' + kb(datosFondo.full) + ' completos + ' +
      kb(datosFondo.preview) + ' de preview; --fondo-image aplicado: ' +
      fmt(rondas[0].fondoLargo) + ' caracteres');
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Error midiendo:', e && e.message ? e.message : e);
    process.exit(1);
  });
}

module.exports = {
  tamanos,
  medirRonda,
  resumirRondas,
  resumirRondasSinteticas,
  sembrarBibliotecaSintetica,
  medirRondaSintetica,
  medirPrimeraCargaSinCache,
  sembrarFondoSintetico,
  mediana,
};
