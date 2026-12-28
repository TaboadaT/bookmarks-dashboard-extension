'use strict';

// El dashboard ya es la página de nueva pestaña (chrome_url_overrides.newtab).
// Este service worker aporta: el omnibox "bm", el atajo de teclado global
// (commands) y el menú contextual «Guardar…» (sólo existe si el usuario
// concede el permiso opcional contextMenus desde el panel; sin él, la
// creación de menús se salta entera).
//
// El icono de la barra abre popup.html (default_popup en el manifest), así
// que action.onClicked ya no se usa: con popup, Chrome ni lo dispara.
// Se usa chrome.runtime.getURL() porque chrome.tabs.create() espera URLs
// completamente cualificadas y la resolución de rutas relativas no está documentada.

/* ---------------------------------------------------- Guardar desde el SW */

/*
 * El normalizador canónico (normalizarUrl) vive en comun.js, el
 * módulo mínimo que comparten el importador, el popup y la página. El service
 * worker carga solo ese fichero (no los parsers de bookmarks-import.js) para
 * deduplicar EXACTAMENTE igual que ellos
 * (incluidos los parámetros de seguimiento utm_*, fbclid…). Si no se puede
 * cargar (contextos de prueba sin importScripts), se usa un respaldo mínimo.
 */
if (typeof importScripts === 'function') {
  try {
    importScripts('comun.js');
  } catch (_) {
    // Sin el módulo puro queda el respaldo de abajo (menos estricto).
  }
}

/** Normalización para comparar duplicados desde el service worker. */
function normalizarParaComparar(url) {
  if (typeof normalizarUrl === 'function') return normalizarUrl(String(url || ''));
  try {
    const u = new URL(String(url || ''));
    u.protocol = u.protocol.toLowerCase();
    u.hostname = u.hostname.toLowerCase();
    u.hash = '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch (_) {
    return String(url || '').toLowerCase();
  }
}

/** Guarda un enlace en la primera raíz de Chrome si no está ya. */
async function guardarUrlDesdeMenu(url, titulo) {
  const limpia = String(url || '').trim();
  if (!/^https?:\/\//i.test(limpia)) return false;
  try {
    const arbol = await chrome.bookmarks.getTree();
    const norm = normalizarParaComparar(limpia);
    let duplicado = false;
    (function rec(nodos) {
      (nodos || []).forEach((n) => {
        if (!n) return;
        if (n.url && normalizarParaComparar(n.url) === norm) duplicado = true;
        rec(n.children);
      });
    })(arbol && arbol[0] ? arbol[0].children : arbol);
    if (duplicado) return false;

    const raices = (arbol && arbol[0] && arbol[0].children) || [];
    const raizId = raices[0] && raices[0].id;
    if (!raizId) return false;
    await chrome.bookmarks.create({
      parentId: raizId,
      title: String(titulo || '').trim() || limpia,
      url: limpia,
    });
    return true;
  } catch (_) {
    return false;
  }
}

/* ------------------------------------------------------- Atajo de teclado */

if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(async (comando) => {
    if (comando === 'abrir-panel') {
      chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
      return;
    }
    if (comando === 'guardar-pagina-actual') {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const actual = tabs && tabs[0];
        if (actual && actual.url) {
          await guardarUrlDesdeMenu(actual.url, actual.title);
        } else {
          // Sin el permiso `tabs` la pestaña llega sin url: en silencio el
          // atajo parecería roto. Se abre el panel, desde donde se concede
          // («Save open tabs»), en vez de no hacer nada.
          chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
        }
      } catch (_) {
        // Sin pestaña legible se abre el panel, que es lo útil que se puede hacer.
        try {
          chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
        } catch (_) {
          // Ni abrir se pudo.
        }
      }
    }
  });
}

/* ---------------------------------------------------------- Menú contextual */

/*
 * Único dueño de los ítems del botón derecho. El panel (captura.js) sólo
 * pide el permiso opcional y manda el mensaje «recrear-menus»; antes la
 * definición de los menús estaba duplicada en los dos ficheros.
 */
/*
 * Clic de los menús contextuales. Se registra una sola vez, y no sólo al
 * evaluar el service worker: si el permiso opcional contextMenus se concede
 * después, los ítems se crean con `asegurarMenusContextuales` y este mismo
 * registro (idempotente) engancha el oyente si el API acaba de aparecer.
 */
let oyenteMenusRegistrado = false;

function registrarOyenteMenus() {
  if (oyenteMenusRegistrado) return;
  if (!chrome.contextMenus || !chrome.contextMenus.onClicked) return;
  oyenteMenusRegistrado = true;
  chrome.contextMenus.onClicked.addListener((info) => {
    if (!info) return;
    if (info.menuItemId === 'bd-guardar-pagina') {
      void guardarUrlDesdeMenu(info.pageUrl, info.pageUrl);
    } else if (info.menuItemId === 'bd-guardar-enlace') {
      void guardarUrlDesdeMenu(info.linkUrl, info.linkUrl);
    }
  });
}

registrarOyenteMenus();

function asegurarMenusContextuales() {
  if (!chrome.contextMenus || typeof chrome.contextMenus.create !== 'function') return;
  registrarOyenteMenus();
  const crearAhora = () => {
    try {
      chrome.contextMenus.create({
        id: 'bd-guardar-pagina',
        title: 'Save page to Bookmarks Dashboard',
        contexts: ['page'],
      });
    } catch (_) {
      // Ya existía (arranque del service worker): no pasa nada.
    }
    try {
      chrome.contextMenus.create({
        id: 'bd-guardar-enlace',
        title: 'Save link to Bookmarks Dashboard',
        contexts: ['link'],
      });
    } catch (_) {
      // Igual que arriba.
    }
  };
  try {
    if (typeof chrome.contextMenus.removeAll === 'function') {
      chrome.contextMenus.removeAll(() => crearAhora());
    } else {
      crearAhora();
    }
  } catch (_) {
    // Sin permiso el API ni existe.
  }
}

if (chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
    // Sólo páginas de esta extensión: sin comprobar el remitente, cualquier
    // otro emisor que llegara a onMessage podría tocar los menús.
    if (!remitente || !chrome.runtime.id || remitente.id !== chrome.runtime.id) return;
    if (!mensaje || mensaje.cmd !== 'recrear-menus') return;
    asegurarMenusContextuales();
    if (typeof responder === 'function') responder(true);
  });
}

// Los menús sólo existen si el permiso opcional está concedido. Se (re)crean
// al arrancar el service worker y al instalarse/actualizarse la extensión.
function crearMenusSiHayPermiso() {
  try {
    if (chrome.permissions && typeof chrome.permissions.contains === 'function') {
      let pedido = false;
      const alTener = (ok) => {
        if (pedido) return;
        pedido = true;
        if (ok) asegurarMenusContextuales();
      };
      const r = chrome.permissions.contains({ permissions: ['contextMenus'] }, alTener);
      if (r && typeof r.then === 'function') {
        r.then(alTener).catch(() => {});
      }
    }
  } catch (_) {
    // Sin permisos legibles no hay menús que crear todavía.
  }
}

crearMenusSiHayPermiso();

if (chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => crearMenusSiHayPermiso());
}

/* ---------------------------------------------------------- Omnibox "bm" */

/**
 * Descripción de una sugerencia del omnibox.
 *
 * Chrome interpreta la descripción como XML (admite <match>, <dim>…), así que
 * el título y la URL se escapan: un `&` o un `<` en un marcador no puede romper
 * la sugerencia ni colar etiquetas.
 */
function escaparOmnibox(texto) {
  return String(texto || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Sugerencias a partir de los resultados de chrome.bookmarks.search. */
function sugerenciasDeMarcadores(resultados, maximo) {
  const max = Math.max(1, Number(maximo) || 6);
  const vistos = new Set();
  const salida = [];

  (resultados || []).forEach((bm) => {
    if (!bm || !bm.url || salida.length >= max) return;
    // chrome:// y chrome-extension:// no se abren desde el omnibox de una página web.
    if (!/^https?:/i.test(bm.url)) return;
    if (vistos.has(bm.url)) return;

    vistos.add(bm.url);
    salida.push({
      content: bm.url,
      description:
        escaparOmnibox(bm.title || bm.url) +
        ' — <dim>' +
        escaparOmnibox(bm.url) +
        '</dim>',
    });
  });

  return salida;
}

if (chrome.omnibox && chrome.omnibox.onInputChanged) {
  // Turno de la última consulta: una respuesta lenta de una consulta anterior
  // no puede pisar las sugerencias de la que el usuario está escribiendo.
  let turnoOmnibox = 0;
  chrome.omnibox.onInputChanged.addListener((texto, sugerir) => {
    const consulta = String(texto || '').trim();
    const turno = ++turnoOmnibox;
    if (!consulta) {
      sugerir([]);
      return;
    }

    chrome.bookmarks.search(consulta, (resultados) => {
      if (turno !== turnoOmnibox) return;
      if (chrome.runtime.lastError) {
        sugerir([]);
        return;
      }
      sugerir(sugerenciasDeMarcadores(resultados));
    });
  });

  chrome.omnibox.onInputEntered.addListener((texto) => {
    const valor = String(texto || '').trim();
    if (!valor) return;

    if (/^https?:\/\//i.test(valor)) {
      chrome.tabs.create({ url: valor });
      return;
    }

    chrome.bookmarks.search(valor, (resultados) => {
      const primero = (resultados || []).find(
        (bm) => bm && /^https?:/i.test(bm.url || '')
      );
      if (primero) chrome.tabs.create({ url: primero.url });
      else chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
    });
  });
}
