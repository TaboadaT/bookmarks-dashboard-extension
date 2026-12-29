#!/usr/bin/env node
/*
 * Auditoría de accesibilidad y casos reales en Chrome for Testing.
 *
 * Comprueba sobre la extensión cargada de verdad (no sobre el mini-DOM):
 *   - nombres accesibles de todos los controles visibles (árbol AX de CDP);
 *   - ids duplicados, referencias ARIA rotas, imágenes sin alt, un solo h1/main
 *     y regiones vivas;
 *   - foco de teclado con anillo visible y trampa de foco real del editor
 *     (Tab no se escapa; Escape cierra y devuelve el foco al botón);
 *   - zoom 200 % (viewport CSS 640×360): sin scroll horizontal y con el editor
 *     dentro de la pantalla;
 *   - alto contraste (forced-colors: active): la selección conserva un borde
 *     visible;
 *   - movimiento reducido (prefers-reduced-motion: reduce): transiciones
 *     prácticamente instantáneas;
 *   - sin errores de consola durante la pasada.
 *
 * Uso: node scripts/auditoria-accesibilidad.js [--chrome <ruta>] [--headful] [--verbose]
 * Salida: 0 si todo pasa, 1 si algo falla, 2 si no hay Chrome for Testing.
 */
'use strict';

const {
  RAIZ,
  esperar,
  buscarChromeForTesting,
  lanzarChromeForTesting,
  esperarServiceWorker,
  abrirPagina,
  prepararPagina,
  esperarA,
  cerrarSesion,
  Cdp,
  erroresDe,
} = require('./smoke-extension.js');

async function pulsarTecla(cdp, key, code, vk, modifiers = 0) {
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await cdp.enviar('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await cdp.enviar('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await esperar(30);
}

async function hasta(fn, ms = 5000, paso = 50) {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    try {
      if (await fn()) return true;
    } catch (_) { /* aún no */ }
    await esperar(paso);
  }
  return false;
}

function nombresAx(ax) {
  const roles = new Set([
    'button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox',
    'radio', 'slider', 'switch', 'menuitem', 'separator',
  ]);
  const salida = [];
  for (const n of (ax && ax.nodes) || []) {
    if (n.ignored || !n.role || !roles.has(n.role.value)) continue;
    const nombre = n.name && n.name.value !== undefined ? String(n.name.value).trim() : '';
    if (!nombre) salida.push(n.role.value);
  }
  return salida;
}

async function main() {
  const argv = process.argv.slice(2);
  let rutaChrome = null;
  const iChrome = argv.indexOf('--chrome');
  if (iChrome !== -1) rutaChrome = argv[iChrome + 1] || null;
  const headless = !argv.includes('--headful');
  const verbose = argv.includes('--verbose');

  const exe = buscarChromeForTesting(rutaChrome);
  if (!exe) {
    console.error('No se encontró Chrome for Testing. Pasa --chrome <ruta> o define CHROME_FOR_TESTING.');
    process.exit(2);
  }

  let ok = true;
  let total = 0;
  const fallos = [];
  const comprobar = (cond, msg, detalle = '') => {
    total++;
    if (cond) {
      console.log('  OK   ' + msg);
      return;
    }
    ok = false;
    fallos.push(msg);
    console.log('  FALLO ' + msg + (detalle ? ' — ' + detalle : ''));
  };

  let sesion = null;
  let cdp = null;
  let idAuditoria = null;
  try {
    sesion = await lanzarChromeForTesting(exe, [], RAIZ, headless);
    const encontrado = await esperarServiceWorker(sesion.puerto);
    if (!encontrado) throw new Error('No apareció el service worker de Bookmarks Dashboard.');
    const target = await abrirPagina(sesion.puerto, 'chrome-extension://' + encontrado.id + '/index.html');
    cdp = await prepararPagina(target);
    const lista = await esperarA(
      async () => await cdp.evaluar("document.querySelectorAll('#main-content-grid .folder-card').length > 0"),
      15000
    );
    if (!lista) throw new Error('La página no pintó las carpetas iniciales.');
    await esperar(900); // idle: módulos ligeros enganchados
    await cdp.enviar('Accessibility.enable');

    // 1) Estructura, ids, ARIA e imágenes.
    const base = await cdp.evaluar(`(() => {
      const ids = Array.from(document.querySelectorAll('[id]')).map((e) => e.id);
      const vistos = new Set();
      const duplicados = [];
      for (const id of ids) {
        if (vistos.has(id)) duplicados.push(id);
        vistos.add(id);
      }
      const refsRotas = [];
      for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-activedescendant']) {
        for (const el of document.querySelectorAll('[' + attr + ']')) {
          const valor = el.getAttribute(attr) || '';
          for (const parte of valor.trim().split(/\\s+/).filter(Boolean)) {
            if (!document.getElementById(parte)) refsRotas.push(attr + '=' + parte);
          }
        }
      }
      const imgsSinAlt = Array.from(document.querySelectorAll('img'))
        .filter((img) => !img.hasAttribute('alt')).length;
      return {
        duplicados,
        refsRotas,
        imgsSinAlt,
        h1: document.querySelectorAll('h1').length,
        main: document.querySelectorAll('main').length,
        vivas: ['total-bookmarks-live', 'seleccion-live', 'copiar-live']
          .filter((id) => {
            const el = document.getElementById(id);
            return el && (el.getAttribute('role') === 'status' || el.hasAttribute('aria-live'));
          }).length,
        idioma: document.documentElement.getAttribute('lang') || '',
      };
    })()`);
    comprobar(base.duplicados.length === 0, 'no hay id duplicados en la página', base.duplicados.join(', '));
    comprobar(base.refsRotas.length === 0, 'todas las referencias ARIA apuntan a ids existentes', base.refsRotas.join(', '));
    comprobar(base.imgsSinAlt === 0, 'todas las imágenes tienen atributo alt', String(base.imgsSinAlt));
    comprobar(base.h1 === 1 && base.main === 1, 'hay un solo h1 y un solo main', 'h1=' + base.h1 + ' main=' + base.main);
    comprobar(base.vivas === 3, 'las tres regiones vivas principales son role=status o aria-live', 'vivas=' + base.vivas);
    comprobar(!!base.idioma, 'el documento declara su idioma', 'lang="' + base.idioma + '"');

    const axBase = await cdp.enviar('Accessibility.getFullAXTree');
    const sinNombreBase = nombresAx(axBase);
    comprobar(sinNombreBase.length === 0, 'todos los controles visibles tienen nombre accesible',
      sinNombreBase.join(', '));

    // 2) Foco de teclado real y anillo visible.
    await cdp.evaluar("document.getElementById('search-input').focus(); true");
    await pulsarTecla(cdp, 'Tab', 'Tab', 9);
    const foco = await cdp.evaluar(`(() => {
      const a = document.activeElement;
      const s = getComputedStyle(a);
      return {
        tag: a ? a.tagName : '',
        id: a ? a.id : '',
        outlineStyle: s.outlineStyle,
        outlineWidth: parseFloat(s.outlineWidth) || 0,
      };
    })()`);
    comprobar(!!foco && foco.tag !== 'BODY' && foco.id !== 'search-input',
      'Tab mueve el foco desde el buscador al siguiente control', JSON.stringify(foco));
    comprobar(foco.outlineStyle !== 'none' && foco.outlineWidth >= 2,
      'el foco de teclado tiene un anillo visible de al menos 2 px', JSON.stringify(foco));

    // 3) Editor de marcador real: etiquetas, trampa de foco y Escape.
    idAuditoria = await cdp.evaluar(`new Promise((resolve, reject) => {
      chrome.bookmarks.create({ parentId: '1', title: 'A11y audit', url: 'https://a11y-audit.example/' }, (n) => {
        const e = chrome.runtime.lastError;
        if (e) reject(new Error(e.message)); else resolve(String(n.id));
      });
    })`);
    await cdp.evaluar("abrirCarpeta('1', 'Bookmarks bar'); true");
    const apparecio = await hasta(async () => await cdp.evaluar(
      "Array.from(document.querySelectorAll('#main-content-grid .bookmark-card')).some((a) => a.getAttribute('data-marcador-id') === " +
      JSON.stringify(idAuditoria) + ")"
    ), 5000);
    comprobar(apparecio, 'el marcador de prueba aparece en Bookmarks bar');
    await cdp.evaluar(`(() => {
      const a = Array.from(document.querySelectorAll('#main-content-grid .bookmark-card'))
        .find((x) => x.getAttribute('data-marcador-id') === ${JSON.stringify(idAuditoria)});
      a.parentNode.querySelector('.bookmark-edit').click();
      return true;
    })()`);
    const editorAbierto = await hasta(async () => await cdp.evaluar(
      "!document.getElementById('edit-modal').classList.contains('is-hidden')"), 3000);
    comprobar(editorAbierto, 'el botón de editar abre el diálogo en Chrome real');

    const etiquetas = await cdp.evaluar(`(() => {
      const t = document.getElementById('edit-titulo');
      const u = document.getElementById('edit-url');
      const nombre = (el) => (el.labels && el.labels[0] ? el.labels[0].textContent.trim() : '');
      return { titulo: nombre(t), url: nombre(u), activo: document.activeElement.id };
    })()`);
    comprobar(etiquetas.titulo === 'Title' && etiquetas.url === 'URL',
      'los campos del editor tienen etiqueta asociada (Title y URL)', JSON.stringify(etiquetas));
    comprobar(etiquetas.activo === 'edit-titulo', 'el foco entra en el campo Title', JSON.stringify(etiquetas));

    const axEditor = await cdp.enviar('Accessibility.getFullAXTree');
    const sinNombreEditor = nombresAx(axEditor);
    comprobar(sinNombreEditor.length === 0, 'con el editor abierto todos los controles tienen nombre accesible',
      sinNombreEditor.join(', '));

    const secuencia = [];
    for (let i = 0; i < 7; i++) {
      await pulsarTecla(cdp, 'Tab', 'Tab', 9);
      secuencia.push(await cdp.evaluar(`(() => {
        const a = document.activeElement;
        return { id: a ? a.id : '', dentro: !!(a && a.closest && a.closest('#edit-modal')) };
      })()`));
    }
    comprobar(secuencia.every((x) => x.dentro), 'Tab no se escapa del diálogo de edición',
      JSON.stringify(secuencia));
    const idsVisitados = new Set(secuencia.map((x) => x.id));
    comprobar(idsVisitados.has('edit-url') && idsVisitados.has('edit-cancelar') &&
       idsVisitados.has('edit-guardar') && idsVisitados.has('edit-cerrar'),
      'Tab recorre todos los controles del editor y vuelve a empezar', [...idsVisitados].join(', '));

    await pulsarTecla(cdp, 'Escape', 'Escape', 27);
    await esperar(80);
    const trasEscape = await cdp.evaluar(`(() => {
      const m = document.getElementById('edit-modal');
      const a = document.activeElement;
      return {
        cerrado: m.classList.contains('is-hidden'),
        focoEditar: !!(a && a.classList && a.classList.contains('bookmark-edit')),
        activo: a ? { tag: a.tagName, id: a.id || '', clase: String(a.className || '') } : null,
      };
    })()`);
    comprobar(trasEscape.cerrado && trasEscape.focoEditar,
      'Escape cierra el editor y devuelve el foco al botón de editar', JSON.stringify(trasEscape));

    // 4) Zoom 200 %: viewport CSS 640×360 (como 1280×720 al 200 %).
    await cdp.enviar('Emulation.setDeviceMetricsOverride', {
      width: 640, height: 360, deviceScaleFactor: 1, mobile: false,
    });
    await esperar(200);
    const zoom = await cdp.evaluar(`(() => ({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScroll: document.body.scrollWidth,
    }))()`);
    comprobar(zoom.innerWidth === 640 && zoom.scrollWidth <= zoom.innerWidth + 1 &&
       zoom.bodyScroll <= zoom.innerWidth + 1,
      'al 200 % (640×360) no hay scroll horizontal en la página', JSON.stringify(zoom));

    await cdp.evaluar(`(() => {
      const a = Array.from(document.querySelectorAll('#main-content-grid .bookmark-card'))
        .find((x) => x.getAttribute('data-marcador-id') === ${JSON.stringify(idAuditoria)});
      if (a) a.parentNode.querySelector('.bookmark-edit').click();
      return !!a;
    })()`);
    await esperar(120);
    const rectEditor = await cdp.evaluar(`(() => {
      const m = document.getElementById('edit-modal');
      const caja = m.querySelector('.edit-modal');
      const r = caja.getBoundingClientRect();
      return {
        visible: !m.classList.contains('is-hidden'),
        left: Math.round(r.left), right: Math.round(r.right),
        top: Math.round(r.top), bottom: Math.round(r.bottom),
        innerWidth: window.innerWidth, innerHeight: window.innerHeight,
        overflowY: getComputedStyle(caja).overflowY,
      };
    })()`);
    comprobar(rectEditor.visible && rectEditor.left >= 0 && rectEditor.right <= rectEditor.innerWidth + 1 &&
       rectEditor.top >= 0 && rectEditor.bottom <= rectEditor.innerHeight + 1,
      'al 200 % el editor cabe dentro de la pantalla', JSON.stringify(rectEditor));
    await pulsarTecla(cdp, 'Escape', 'Escape', 27);
    await esperar(80);

    // Panel de apariencia al 200 %: cabe o hace scroll interno sin salirse.
    await cdp.evaluar("document.getElementById('appearance-btn').click(); true");
    const apAbierto = await hasta(async () => await cdp.evaluar(
      "!document.getElementById('appearance-modal').classList.contains('is-hidden')"), 6000);
    comprobar(apAbierto, 'el panel de apariencia abre también al 200 %');
    const rectAp = await cdp.evaluar(`(() => {
      const m = document.getElementById('appearance-modal');
      const caja = m.querySelector('.ap-modal');
      const r = caja.getBoundingClientRect();
      return {
        left: Math.round(r.left), right: Math.round(r.right),
        top: Math.round(r.top), bottom: Math.round(r.bottom),
        innerWidth: window.innerWidth, innerHeight: window.innerHeight,
        overflowY: getComputedStyle(caja).overflowY,
        scrollable: caja.scrollHeight > caja.clientHeight,
      };
    })()`);
    comprobar(rectAp.left >= 0 && rectAp.right <= rectAp.innerWidth + 1 &&
       rectAp.top >= 0 && rectAp.bottom <= rectAp.innerHeight + 1,
      'al 200 % el panel de apariencia cabe en pantalla (con scroll interno si hace falta)',
      JSON.stringify(rectAp));
    await pulsarTecla(cdp, 'Escape', 'Escape', 27);
    await esperar(80);
    await cdp.enviar('Emulation.clearDeviceMetricsOverride');
    await esperar(150);

    // 5) Alto contraste: la selección conserva un contorno visible.
    await cdp.enviar('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    });
    await esperar(100);
    const altoContraste = await cdp.evaluar(`(() => {
      const activo = matchMedia('(forced-colors: active)').matches;
      document.getElementById('seleccion-btn').click();
      const card = Array.from(document.querySelectorAll('#main-content-grid .bookmark-card'))
        .find((x) => x.getAttribute('data-marcador-id') === ${JSON.stringify(idAuditoria)});
      if (card) card.click();
      const s = card ? getComputedStyle(card) : null;
      return {
        activo,
        marcada: !!(card && card.classList.contains('is-seleccionado')),
        outlineStyle: s ? s.outlineStyle : '',
        outlineWidth: s ? (parseFloat(s.outlineWidth) || 0) : 0,
      };
    })()`);
    comprobar(altoContraste.activo, 'el navegador aplica forced-colors: active');
    comprobar(altoContraste.marcada && altoContraste.outlineStyle !== 'none' &&
       altoContraste.outlineWidth >= 2,
      'en alto contraste la tarjeta seleccionada conserva un contorno visible de 2 px',
      JSON.stringify(altoContraste));
    await cdp.evaluar("document.getElementById('seleccion-cancelar').click(); true");
    await esperar(80);
    await cdp.enviar('Emulation.setEmulatedMedia', { features: [] });
    await esperar(100);

    // 6) Movimiento reducido: transiciones casi instantáneas.
    await cdp.enviar('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await esperar(100);
    const movimiento = await cdp.evaluar(`(() => {
      const activo = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const card = document.querySelector('.bookmark-card') || document.querySelector('.folder-card');
      if (!card) return { activo, dur: '', ms: NaN };
      const s = getComputedStyle(card);
      const dur = s.transitionDuration.split(',')[0].trim();
      const ms = dur.endsWith('ms') ? parseFloat(dur) : parseFloat(dur) * 1000;
      return { activo, dur, ms, transform: s.transform };
    })()`);
    comprobar(movimiento.activo, 'el navegador aplica prefers-reduced-motion: reduce');
    comprobar(Number.isFinite(movimiento.ms) && movimiento.ms <= 0.02,
      'con movimiento reducido las transiciones duran 0,01 ms o menos', JSON.stringify(movimiento));
    await cdp.enviar('Emulation.setEmulatedMedia', { features: [] });

    const errores = erroresDe(cdp);
    comprobar(errores.length === 0, 'sin errores de consola durante la auditoría', errores.join(' | '));
    if (verbose) console.log('  detalle:', JSON.stringify({ base, foco, etiquetas, zoom, rectEditor, rectAp, altoContraste, movimiento }));

    if (idAuditoria) {
      try {
        await cdp.evaluar("new Promise((resolve) => chrome.bookmarks.remove(" +
          JSON.stringify(idAuditoria) + ", () => resolve(true)))");
      } catch (_) { /* el perfil es temporal */ }
      idAuditoria = null;
    }
    cdp.cerrar();
  } catch (e) {
    ok = false;
    fallos.push(String((e && e.message) || e));
    console.error('  FALLO ' + String((e && e.message) || e));
  } finally {
    if (idAuditoria && cdp) {
      try {
        await cdp.evaluar("new Promise((resolve) => chrome.bookmarks.remove(" +
          JSON.stringify(idAuditoria) + ", () => resolve(true)))");
      } catch (_) { /* se va con el perfil temporal */ }
    }
    if (cdp) cdp.cerrar();
    if (sesion) await cerrarSesion(sesion);
  }

  console.log(ok ? `AUDITORÍA ACCESIBILIDAD: OK (${total} comprobaciones)` :
    `AUDITORÍA ACCESIBILIDAD: ${fallos.length} FALLO(S) de ${total}`);
  process.exit(ok ? 0 : 1);
}

if (require.main === module) main();

module.exports = { main, nombresAx };
