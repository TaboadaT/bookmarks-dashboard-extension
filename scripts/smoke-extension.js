#!/usr/bin/env node
/*
 * Smoke REAL de la extensión: la carga en Chrome for Testing con
 * --load-extension y comprueba, con el protocolo DevTools (CDP), que:
 *   - el service worker arranca y carga bookmarks-import.js con importScripts;
 *   - index.html abre con su CSP real, pinta tarjetas, aplica el tema, y en
 *     idle solo pide los cinco módulos ligeros (ninguno de los pesados);
 *   - el popup abre con sus destinos;
 *   - no hay errores de consola.
 *
 * Chrome estable bloquea --load-extension desde la versión 137: para esto hace
 * falta Chrome for Testing (scripts/instalar-chrome-for-testing.ps1). La ruta
 * se puede pasar con --chrome <exe> o la variable CHROME_FOR_TESTING.
 *
 * Uso: node scripts/smoke-extension.js [--chrome <ruta>] [--dir <carpeta>] [--headful] [--verbose]
 *   --dir carga la extensión desde otra carpeta (p. ej. el zip descomprimido).
 *   --headful quita --headless=new: hace falta para Chromium 105 o anterior,
 *   cuyo headless clásico no carga extensiones.
 * Salida: 0 si todo pasa, 1 si algo falla, 2 si no hay Chrome for Testing.
 * También exporta utilidades para scripts/medir.js.
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const RAIZ = path.resolve(__dirname, '..');

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

function buscarChromeForTesting(rutaExplicita) {
  const candidatos = [];
  if (rutaExplicita) candidatos.push(rutaExplicita);
  if (process.env.CHROME_FOR_TESTING) candidatos.push(process.env.CHROME_FOR_TESTING);
  if (process.env.LOCALAPPDATA) {
    candidatos.push(path.join(process.env.LOCALAPPDATA, 'chrome-for-testing', 'chrome-win64', 'chrome.exe'));
  }
  if (process.env.HOME) {
    candidatos.push(path.join(process.env.HOME, '.cache', 'chrome-for-testing', 'chrome-linux64', 'chrome'));
    candidatos.push('/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
  }
  return candidatos.find((p) => p && fs.existsSync(p)) || null;
}

function puertoLibre() {
  return new Promise((resolver, rechazar) => {
    const srv = net.createServer();
    srv.once('error', rechazar);
    srv.listen(0, '127.0.0.1', () => {
      const puerto = srv.address().port;
      srv.close(() => resolver(puerto));
    });
  });
}

/** Cliente CDP mínimo sobre el WebSocket nativo de Node (v22+). */
class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pendientes = new Map();
    this.eventos = [];
    this.ws = null;
  }

  abrir() {
    return new Promise((resolver, rechazar) => {
      if (typeof WebSocket !== 'function') {
        rechazar(new Error('Este Node no trae WebSocket (hace falta Node 22+).'));
        return;
      }
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolver(this));
      ws.addEventListener('error', () => rechazar(new Error('No se pudo abrir el WebSocket CDP.')));
      ws.addEventListener('message', (ev) => {
        let msg = null;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }
        if (msg.id && this.pendientes.has(msg.id)) {
          const p = this.pendientes.get(msg.id);
          this.pendientes.delete(msg.id);
          if (msg.error) p.rechazar(new Error(msg.error.message || 'Error CDP'));
          else p.resolver(msg.result);
        } else if (msg.method) {
          this.eventos.push(msg);
        }
      });
    });
  }

  enviar(metodo, params = {}) {
    const id = ++this.id;
    return new Promise((resolver, rechazar) => {
      this.pendientes.set(id, { resolver, rechazar });
      this.ws.send(JSON.stringify({ id, method: metodo, params }));
    });
  }

  async evaluar(expression) {
    const r = await this.enviar('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(
        (d.exception && (d.exception.description || d.exception.value)) || d.text || 'excepción en evaluate'
      );
    }
    return r.result ? r.result.value : undefined;
  }

  cerrar() {
    try { this.ws.close(); } catch (_) { /* ya cerrado */ }
  }
}

/** Errores de consola/excepción registrados por CDP en una página. */
function erroresDe(cdp, opciones = {}) {
  const salida = [];
  for (const ev of cdp.eventos) {
    if (ev.method === 'Runtime.exceptionThrown') {
      const d = ev.params && ev.params.exceptionDetails;
      salida.push('excepción: ' + ((d && d.exception && (d.exception.description || d.exception.value)) || (d && d.text) || 'desconocida'));
    } else if (ev.method === 'Runtime.consoleAPICalled' && ev.params && ev.params.type === 'error') {
      const texto = (ev.params.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || '')).join(' ');
      salida.push('console.error: ' + texto);
    } else if (ev.method === 'Log.entryAdded' && ev.params && ev.params.entry && ev.params.entry.level === 'error') {
      const texto = String(ev.params.entry.text || '');
      // El favicon.ico del propio origen no existe y no es un error de la app.
      if (/favicon\.ico/.test(texto)) continue;
      salida.push('log: ' + texto);
    }
  }
  if (opciones.ignorar) {
    return salida.filter((t) => !opciones.ignorar.test(t));
  }
  return salida;
}

/**
 * Lanza Chrome for Testing con la extensión cargada y un perfil limpio.
 * `headless` se puede desactivar (--headful) para navegadores antiguos que no
 * traen el modo headless nuevo (Chromium 105 y anteriores): el headless
 * clásico no carga extensiones.
 */
async function lanzarChromeForTesting(exe, extraArgs = [], directorioExtension = RAIZ, headless = true) {
  const puerto = await puertoLibre();
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-cft-'));
  const args = [
    ...(headless ? ['--headless=new'] : []),
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--load-extension=' + directorioExtension,
    '--remote-debugging-port=' + puerto,
    '--user-data-dir=' + perfil,
    'about:blank',
    ...extraArgs,
  ];
  const hijo = spawn(exe, args, { stdio: 'ignore', windowsHide: true });
  let listo = false;
  for (let i = 0; i < 120 && !listo; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + puerto + '/json/version');
      listo = r.ok;
    } catch (_) {
      // aún arrancando
    }
    if (!listo) await esperar(150);
  }
  if (!listo) {
    try { hijo.kill(); } catch (_) {}
    throw new Error('Chrome for Testing no abrió el puerto CDP.');
  }
  return { hijo, puerto, perfil };
}

async function listarTargets(puerto) {
  const r = await fetch('http://127.0.0.1:' + puerto + '/json/list');
  if (!r.ok) return [];
  return r.json();
}

/** ¿Este service worker es el de Bookmarks Dashboard? (Chrome carga otros suyos). */
async function esNuestroServiceWorker(sw) {
  let cdp = null;
  try {
    cdp = await new Cdp(sw.webSocketDebuggerUrl).abrir();
    await cdp.enviar('Runtime.enable');
    const nombre = await cdp.evaluar(
      "typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest().name : ''"
    );
    return nombre === 'Bookmarks Dashboard';
  } catch (_) {
    return false;
  } finally {
    if (cdp) cdp.cerrar();
  }
}

/** Espera al service worker de la extensión (background.js) y devuelve id + target. */
async function esperarServiceWorker(puerto, ms = 20000) {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    const lista = await listarTargets(puerto);
    const candidatos = lista.filter(
      (t) => t.type === 'service_worker' && /^chrome-extension:\/\/[a-p]+\/background\.js$/.test(t.url)
    );
    for (const sw of candidatos) {
      if (await esNuestroServiceWorker(sw)) {
        const m = /^chrome-extension:\/\/([a-p]+)\//.exec(sw.url);
        return { sw, id: m[1] };
      }
    }
    await esperar(300);
  }
  return null;
}

async function abrirPagina(puerto, url) {
  const r = await fetch('http://127.0.0.1:' + puerto + '/json/new?' + encodeURIComponent(url), {
    method: 'PUT',
  });
  if (!r.ok) throw new Error('No se pudo abrir ' + url + ' (' + r.status + ')');
  return r.json();
}

async function esperarA(condicion, ms = 15000, paso = 120) {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    try {
      if (await condicion()) return true;
    } catch (_) {
      // la página aún no está lista
    }
    await esperar(paso);
  }
  return false;
}

/** Espera a que la página esté cargada y a que pase el idle de los ligeros. */
async function prepararPagina(target) {
  const cdp = await new Cdp(target.webSocketDebuggerUrl).abrir();
  await cdp.enviar('Runtime.enable');
  await cdp.enviar('Log.enable');
  await cdp.enviar('Page.enable');
  try {
    await cdp.enviar('Page.bringToFront');
  } catch (_) {
    // No crítico: la página sigue cargando aunque no se pueda activar.
  }
  await esperarA(async () => (await cdp.evaluar('document.readyState')) === 'complete', 15000);
  return cdp;
}

async function cerrarSesion(sesion) {
  try { sesion.hijo.kill(); } catch (_) {}
  await esperar(400);
  try { fs.rmSync(sesion.perfil, { recursive: true, force: true }); } catch (_) {}
}

async function main() {
  const argv = process.argv.slice(2);
  let rutaChrome = null;
  const iChrome = argv.indexOf('--chrome');
  if (iChrome !== -1) rutaChrome = argv[iChrome + 1] || null;
  let directorioExtension = RAIZ;
  const iDir = argv.indexOf('--dir');
  if (iDir !== -1) {
    const valor = argv[iDir + 1] || '';
    if (!valor || valor.startsWith('--')) {
      console.error('Falta la carpeta después de --dir.');
      process.exit(2);
    }
    directorioExtension = path.resolve(valor);
  }
  const verbose = argv.includes('--verbose');
  const headless = !argv.includes('--headful');

  if (!fs.existsSync(path.join(directorioExtension, 'manifest.json'))) {
    console.error('No hay manifest.json en la carpeta de extensión: ' + directorioExtension);
    process.exit(2);
  }
  const exe = buscarChromeForTesting(rutaChrome);
  if (!exe) {
    console.error('No se encontró Chrome for Testing. Instálalo con scripts/instalar-chrome-for-testing.ps1');
    console.error('o pasa --chrome <ruta> / define CHROME_FOR_TESTING. Chrome estable bloquea --load-extension.');
    process.exit(2);
  }
  console.log('Chrome for Testing:', exe);
  console.log('Extensión:', directorioExtension);
  const manifiesto = JSON.parse(fs.readFileSync(path.join(directorioExtension, 'manifest.json'), 'utf8'));

  let ok = true;
  let sesion = null;
  const comprobar = (cond, msg) => {
    console.log((cond ? '  OK   ' : '  FALLO ') + msg);
    if (!cond) ok = false;
  };

  try {
    sesion = await lanzarChromeForTesting(exe, [], directorioExtension, headless);
    const encontrado = await esperarServiceWorker(sesion.puerto);
    if (!encontrado) throw new Error('No apareció el service worker background.js de la extensión.');
    const { sw, id } = encontrado;
    console.log('Extensión cargada:', id);

    // 1) Service worker: importScripts y normalizador canónico.
    const swCdp = await new Cdp(sw.webSocketDebuggerUrl).abrir();
    await swCdp.enviar('Runtime.enable');
    const norm = await swCdp.evaluar(
      "typeof normalizarUrl === 'function' ? normalizarUrl('https://x.test/a/?utm_source=b') : 'sin-normalizador'"
    );
    comprobar(norm === 'https://x.test/a', 'el SW carga urls.js y normaliza (obtuvo: ' + norm + ')');
    const swVersion = await swCdp.evaluar('chrome.runtime.getManifest().version');
    comprobar(swVersion === manifiesto.version, 'el SW ve la versión ' + manifiesto.version);
    swCdp.cerrar();

    // 2) index.html con su CSP real.
    const pagina = await abrirPagina(sesion.puerto, 'chrome-extension://' + id + '/index.html');
    const cdp = await prepararPagina(pagina);
    await esperar(3000); // idle: carga de los cinco ligeros
    const datos = await cdp.evaluar(`(() => {
      const manif = chrome.runtime.getManifest();
      const recursos = performance.getEntriesByType('resource').map((r) => String(r.name).split('/').pop().split('?')[0]);
      const pinturas = {};
      performance.getEntriesByType('paint').forEach((p) => { pinturas[p.name] = Math.round(p.startTime); });
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const etiquetas = Array.from(document.querySelectorAll('script[src]')).map((s) => s.getAttribute('src'));
      return {
        version: manif.version,
        tema: document.documentElement.getAttribute('data-theme'),
        tarjetas: document.querySelectorAll('.folder-card').length,
        title: document.title,
        scripts: etiquetas.map((s) => String(s).split('/').pop().split('?')[0]),
        recursos: recursos.filter((n) => /\.js$/.test(n)),
        paleta: typeof initPaleta,
        enfoque: typeof initEnfoque,
        temaMod: typeof initTheme,
        visibilidad: document.visibilityState,
        pinturas,
        domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
        load: Math.round(nav.loadEventEnd || 0),
        csp: !!manif.content_security_policy,
        cspTexto: (manif.content_security_policy && manif.content_security_policy.extension_pages) || '',
      };
    })()`);
    if (verbose) console.log(JSON.stringify(datos, null, 2));
    comprobar(datos.version === manifiesto.version, 'index.html arranca con la versión del manifest (' + datos.version + ')');
    const precargaOk = await cdp.evaluar("typeof __arbolPrecargado === 'object' && __arbolPrecargado !== null");
    comprobar(precargaOk, 'precarga-arbol.js lanza getTree desde el <head> (cache presente)');
    comprobar(datos.csp && /script-src 'self'/.test(datos.cspTexto) &&
      /worker-src 'self'/.test(datos.cspTexto) &&
      !/unsafe-inline|unsafe-eval/.test(datos.cspTexto),
      'la CSP real de extension_pages es estricta y permite el Worker propio');
    comprobar(datos.tarjetas > 0, 'pinta tarjetas de carpeta (' + datos.tarjetas + ')');
    comprobar(!!datos.tema, 'aplica data-theme (' + datos.tema + ')');
    const ligeros = ['paleta.js', 'enfoque.js', 'captura.js', 'tema.js', 'cuentas.js'];
    const pesados = ['apariencia.js', 'ajustes.js', 'papelera.js', 'salud.js', 'ayudante.js',
      'importacion.js', 'enlaces.js', 'extensiones.js', 'importacion-worker.js',
      'herramientas.js', 'link-check.js', 'bookmarks-import.js'];
    comprobar(ligeros.every((s) => datos.scripts.includes(s)),
      'en idle se cargan los 5 módulos ligeros (' +
      datos.scripts.filter((s) => ligeros.includes(s)).join(', ') + ')');
    comprobar(!pesados.some((s) => datos.scripts.includes(s)),
      'y ninguno de los pesados (bajo demanda)');
    // Worker real de importación: la CSP worker-src 'self' y el importScripts
    // de bookmarks-import.js tienen que funcionar en Chrome de verdad.
    const worker = await cdp.evaluar(`new Promise((resolve) => {
      let hecho = false;
      const fin = (v) => { if (!hecho) { hecho = true; resolve(v); } };
      setTimeout(() => fin({ ok: false, error: 'timeout' }), 8000);
      try {
        const w = new Worker('importacion-worker.js');
        w.onmessage = (e) => {
          const d = (e && e.data) || {};
          const arbol = d.leido && d.leido.arbol;
          const primero = arbol && arbol.children && arbol.children[0];
          fin({ ok: !!d.ok, formato: d.leido && d.leido.formato, url: primero && primero.url });
          w.terminate();
        };
        w.onerror = (e) => fin({ ok: false, error: String((e && e.message) || 'error') });
        w.postMessage({ texto: '<DL><p><DT><A HREF="https://worker.test/a">A</A></DL><p>' });
      } catch (e) {
        fin({ ok: false, error: String((e && e.message) || e) });
      }
    })`);
    comprobar(worker.ok && worker.formato === 'html' && worker.url === 'https://worker.test/a',
      'el Worker de importación carga con la CSP real y parsea HTML' +
      (worker.ok ? '' : ' (' + worker.error + ')'));
    if (verbose) console.log('  worker:', JSON.stringify(worker));

    // Carga en diferido real: exportar pide herramientas.js y Clear results
    // pide link-check.js y luego enlaces.js, sin errores de CSP.
    const perezosos = await cdp.evaluar(`(async () => {
      const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
      const hayScript = (n) => Array.from(document.querySelectorAll('script[src]'))
        .some((s) => s.getAttribute('src') === n);
      const hasta = async (fn, ms) => {
        const t = Date.now();
        while (Date.now() - t < ms) {
          try { if (fn()) return true; } catch (_) {}
          await dormir(40);
        }
        return false;
      };
      const boton = document.getElementById('exportar-btn');
      boton.click();
      const cargoTools = await hasta(() => hayScript('herramientas.js') &&
        typeof datosParaExportar === 'function' && !document.getElementById('exportar-menu').classList.contains('is-hidden'), 6000);
      if (boton && !document.getElementById('exportar-menu').classList.contains('is-hidden')) boton.click();
      document.getElementById('link-refresh').click();
      const cargoEnlaces = await hasta(() => typeof comprobarEnlaces === 'function' &&
        typeof initComprobacionEnlaces === 'function', 8000);
      return { cargoTools, cargoEnlaces };
    })()`);
    comprobar(perezosos.cargoTools, 'Exportar carga herramientas.js en diferido y abre el menú (sin CSP rota)');
    comprobar(perezosos.cargoEnlaces, 'Clear results carga link-check.js y después enlaces.js en diferido');

    // Rendimiento real: content-visibility en las tarjetas y preview JPEG del fondo.
    const extras = await cdp.evaluar(`(async () => {
      const tarjeta = document.querySelector('.folder-card');
      const cv = tarjeta ? getComputedStyle(tarjeta).contentVisibility : '';
      let preview = { ok: false, error: 'sin funcion' };
      try {
        if (typeof crearPreviewDeFondo === 'function') {
          const c = document.createElement('canvas');
          c.width = 640;
          c.height = 360;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#345678';
          ctx.fillRect(0, 0, 640, 360);
          const full = c.toDataURL('image/png');
          const prev = await crearPreviewDeFondo(full);
          preview = {
            ok: /^data:image\\/jpeg;base64,/.test(prev) && prev.length > 0 && prev.length < full.length,
            full: full.length,
            prev: prev.length,
          };
        }
      } catch (e) { preview = { ok: false, error: String((e && e.message) || e) }; }
      return { cv, preview };
    })()`);
    comprobar(extras.cv === 'auto',
      'content-visibility: auto está aplicado en las tarjetas reales (obtuvo: ' + extras.cv + ')');
    comprobar(extras.preview.ok === true,
      'crearPreviewDeFondo genera un JPEG más pequeño en Chrome real (' +
      (extras.preview.ok ? extras.preview.full + ' → ' + extras.preview.prev + ' chars' : extras.preview.error) + ')');

    const idbFondo = await cdp.evaluar(`(async () => {
      try {
        if (typeof guardarImagenFondoEnBd !== 'function') return { ok: false, error: 'sin funciones' };
        const full = 'data:image/jpeg;base64,' + 'A'.repeat(2000);
        const guardado = await guardarImagenFondoEnBd(full);
        const leido = await leerImagenFondoDeBd();
        const borrado = await borrarImagenFondoEnBd();
        const tras = await leerImagenFondoDeBd();
        const ok = guardado === true && leido === full && borrado === true && tras === '';
        return { ok, error: ok ? '' : JSON.stringify({ guardado, leido: leido.length, borrado, tras: tras.length }) };
      } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    })()`);
    comprobar(idbFondo.ok === true,
      'la foto completa se guarda, lee y borra en IndexedDB real' +
      (idbFondo.ok ? '' : ' (' + idbFondo.error + ')'));

    const fondoWorker = await cdp.evaluar(`(async () => {
      try {
        if (typeof procesarFondoEnWorker !== 'function') return { ok: false, error: 'sin funcion' };
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 360;
        const ctx = c.getContext('2d');
        const img = ctx.createImageData(640, 360);
        for (let i = 0; i < img.data.length; i += 4) {
          img.data[i] = Math.floor(Math.random() * 255);
          img.data[i + 1] = Math.floor(Math.random() * 255);
          img.data[i + 2] = Math.floor(Math.random() * 255);
          img.data[i + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        const full = c.toDataURL('image/png');
        const res = await procesarFondoEnWorker(full);
        if (!res) return { ok: false, error: 'worker devolvio null' };
        const ok = /^data:image\\/jpeg;base64,/.test(res.preview) &&
          res.preview.length > 0 && res.preview.length < full.length &&
          res.recortada.length > 0 && /^data:image\\/jpeg;base64,/.test(res.recortada);
        return { ok, error: ok ? '' : JSON.stringify({ full: full.length, prev: res.preview.length, rec: res.recortada.length }) };
      } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    })()`);
    comprobar(fondoWorker.ok === true,
      'el Worker de fondo recompresa y genera el preview con OffscreenCanvas' +
      (fondoWorker.ok ? '' : ' (' + fondoWorker.error + ')'));

    const cacheArbol = await cdp.evaluar(`(async () => {
      try {
        if (typeof leerArbolDeCache !== 'function') return { ok: false, error: 'sin funcion' };
        const c = await leerArbolDeCache();
        return { ok: !!(c && c.arbol && Array.isArray(c.arbol.children)), error: c ? '' : 'sin registro' };
      } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    })()`);
    comprobar(cacheArbol.ok === true,
      'la caché especulativa del árbol se escribe en IndexedDB real' +
      (cacheArbol.ok ? '' : ' (' + cacheArbol.error + ')'));

    // Editar un marcador de verdad: crear, cambiar título y URL desde el
    // diálogo, comprobar chrome.bookmarks y deshacer.
    const edicion = await cdp.evaluar(`(async () => {
      const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
      const hasta = async (fn, ms) => {
        const t = Date.now();
        while (Date.now() - t < ms) {
          try { if (fn()) return true; } catch (_) { /* aún no */ }
          await dormir(40);
        }
        return false;
      };
      try {
        if (typeof abrirEditorMarcador !== 'function') return { ok: false, error: 'sin editor' };
        const creado = await new Promise((resolve, reject) => {
          chrome.bookmarks.create({
            parentId: '1', title: 'Smoke edit', url: 'https://smoke-edit.example/antes',
          }, (nodo) => {
            const e = chrome.runtime.lastError;
            if (e) reject(new Error(e.message)); else resolve(nodo);
          });
        });
        abrirCarpeta('1', 'Bookmarks bar');
        const tarjetaDe = () => Array.from(document.querySelectorAll('#main-content-grid .bookmark-card'))
          .find((a) => a.getAttribute('data-marcador-id') === String(creado.id));
        const aparece = await hasta(() => !!tarjetaDe(), 5000);
        if (!aparece) return { ok: false, error: 'no aparece el marcador creado' };
        const boton = tarjetaDe().parentNode.querySelector('.bookmark-edit');
        if (!boton) return { ok: false, error: 'sin botón de editar' };
        boton.click();
        const modal = document.getElementById('edit-modal');
        if (modal.classList.contains('is-hidden')) return { ok: false, error: 'no abre el editor' };
        const titulo = document.getElementById('edit-titulo');
        const url = document.getElementById('edit-url');
        const focoEnTitulo = document.activeElement === titulo;
        titulo.value = 'Smoke editado';
        url.value = 'https://smoke-editado.example/despues';
        document.getElementById('edit-form').dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true })
        );
        const cerro = await hasta(() => modal.classList.contains('is-hidden'), 5000);
        const cambio = await hasta(() => {
          const a = tarjetaDe();
          return !!a &&
            a.querySelector('.bookmark-card-title').textContent === 'Smoke editado' &&
            a.href === 'https://smoke-editado.example/despues';
        }, 5000);
        const nodo = await new Promise((resolve) => chrome.bookmarks.get(String(creado.id), (arr) => {
          resolve(arr && arr[0] || null);
        }));
        const undoVisible = !document.getElementById('undo-toast').classList.contains('is-hidden');
        document.getElementById('undo-boton').click();
        const deshecho = await hasta(() => {
          const a = tarjetaDe();
          return !!a &&
            a.querySelector('.bookmark-card-title').textContent === 'Smoke edit' &&
            a.href === 'https://smoke-edit.example/antes';
        }, 6000);
        const nodoDeshecho = await new Promise((resolve) => chrome.bookmarks.get(String(creado.id), (arr) => {
          resolve(arr && arr[0] || null);
        }));
        await new Promise((resolve) => chrome.bookmarks.remove(String(creado.id), resolve));
        const ok = focoEnTitulo && cerro && cambio && !!nodo &&
          nodo.title === 'Smoke editado' && nodo.url === 'https://smoke-editado.example/despues' &&
          undoVisible && deshecho && !!nodoDeshecho &&
          nodoDeshecho.title === 'Smoke edit' && nodoDeshecho.url === 'https://smoke-edit.example/antes';
        return {
          ok,
          error: ok ? '' : JSON.stringify({ focoEnTitulo, cerro, cambio, nodo, undoVisible, deshecho, nodoDeshecho }),
        };
      } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    })()`);
    comprobar(edicion.ok === true,
      'crear, editar y deshacer un marcador desde la interfaz real' +
      (edicion.ok ? '' : ' (' + edicion.error + ')'));

    const erroresPagina = erroresDe(cdp);
    comprobar(erroresPagina.length === 0,
      'sin errores de consola en index.html' + (erroresPagina.length ? ': ' + erroresPagina.join(' | ') : ''));
    if (verbose) {
      console.log('  tiempos: DCL=' + datos.domContentLoaded + ' ms, load=' + datos.load + ' ms, ' +
        JSON.stringify(datos.pinturas));
    }
    cdp.cerrar();

    // 3) popup.html
    const popupTarget = await abrirPagina(sesion.puerto, 'chrome-extension://' + id + '/popup.html');
    const popupCdp = await prepararPagina(popupTarget);
    await esperar(500);
    const popup = await popupCdp.evaluar(`(() => {
      const sel = document.getElementById('popup-destino');
      return {
        guardar: !!document.getElementById('popup-guardar'),
        opciones: sel ? sel.querySelectorAll('option').length : -1,
        deshabilitadas: sel ? Array.from(sel.querySelectorAll('option')).filter((o) => o.disabled).length : -1,
      };
    })()`);
    comprobar(popup.guardar, 'el popup abre con su botón de guardar');
    comprobar(popup.opciones >= 2, 'y con los destinos de Chrome (' + popup.opciones + ' opciones)');
    const erroresPopup = erroresDe(popupCdp);
    comprobar(erroresPopup.length === 0,
      'sin errores de consola en popup.html' + (erroresPopup.length ? ': ' + erroresPopup.join(' | ') : ''));
    popupCdp.cerrar();
  } catch (e) {
    ok = false;
    console.error('  FALLO ' + (e && e.message ? e.message : e));
  } finally {
    if (sesion) await cerrarSesion(sesion);
  }

  console.log(ok ? 'SMOKE EXTENSIÓN: OK' : 'SMOKE EXTENSIÓN: CON FALLOS');
  process.exit(ok ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = {
  RAIZ,
  esperar,
  buscarChromeForTesting,
  lanzarChromeForTesting,
  listarTargets,
  esperarServiceWorker,
  abrirPagina,
  prepararPagina,
  esperarA,
  cerrarSesion,
  Cdp,
  erroresDe,
};
