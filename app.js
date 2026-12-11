'use strict';

/*
 * Bookmarks Dashboard — app.js
 *
 * Notas de diseño relevantes para el mantenimiento:
 *  - La CSP por defecto de MV3 es `script-src 'self'`, así que NO se pueden usar
 *    atributos de evento inline (onclick/onerror) dentro de innerHTML: se rechazan
 *    en tiempo de ejecución. Todos los manejadores se registran con addEventListener.
 *  - No se usa innerHTML con datos de bookmarks (títulos y URLs los controla la
 *    página guardada). Todo el contenido dinámico se construye con createElement +
 *    textContent y las URLs se validan con urlSegura().
 *  - La UI está en inglés (igual que antes); los comentarios están en español.
 */

// ---------------------------------------------------------------- Constantes

// Icono de respaldo cuando no hay favicon disponible.
//
// Es un SVG en base64. OJO: tiene que ser XML bien formado. Un atributo
// duplicado (por ejemplo "y1" dos veces en vez de "y1" y "y2") hace que el
// navegador rechace la imagen ENTERA y quede un icono de imagen rota en
// pantalla. El test 27 lo comprueba.
const FALLBACK_ICON =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNiIgaGVpZ2h0PSIxNiIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9IiM4ZTk5YTQiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48Y2lyY2xlIGN4PSIxMiIgY3k9IjEyIiByPSIxMCI+PC9jaXJjbGU+PGxpbmUgeDE9IjIiIHkxPSIxMiIgeDI9IjIyIiB5Mj0iMTIiPjwvbGluZT48cGF0aCBkPSJNMTIgMmExNS4zIDE1LjMgMCAwIDEgNCAxMGMwIDUuNS0xLjggMTAtNCAxMHMtNC00LjUtNC0xMGExNS4zIDE1LjMgMCAwIDEgNC0xMHoiPjwvcGF0aD48L3N2Zz4=';

/*
 * Lista blanca de protocolos que pueden acabar en un href o en chrome.tabs.create.
 * Una lista blanca es más segura que una negra: bloquea también blob:, filesystem:, etc.
 *
 * Sólo se admiten los protocolos razonables en un marcador. ftp:, file: y about:
 * se ignoran a propósito: los dos primeros son vectores de fuga hacia el sistema
 * de archivos del usuario y about: no se guarda como favorito de verdad.
 */
const PROTOCOLOS_PERMITIDOS = new Set([
  'http:', 'https:', 'chrome:', 'chrome-extension:',
]);

/*
 * La raíz de getTree() es el único nodo del árbol que no es una carpeta del
 * usuario. NO se filtra por este id al recorrer: eso convierte un detalle de
 * implementación de Chrome en una regla de negocio, y si algún día cambia el id
 * la raíz se contaría como carpeta. Se salta estructuralmente en procesarArbol().
 * Aquí sólo queda como defensa en los manejadores de eventos.
 */
const ID_RAIZ = '0';

const BUSQUEDA_MIN_CARACTERES = 2;
const BUSQUEDA_DEBOUNCE_MS = 200;
const BUSQUEDA_MAX_RESULTADOS = 15;

// Refresco completo (getTree) tras una ráfaga de eventos.
const ACTUALIZACION_DEBOUNCE_MS = 400;

/*
 * Repintado tras una actualización dirigida (sin releer el árbol).
 *
 * Más corto que el refresco completo porque la sensación debe ser inmediata,
 * pero sigue siendo un debounce a propósito: una sincronización que crea
 * cientos de marcadores, o renombrar uno letra a letra, disparan un evento por
 * cambio. Sin esto, cada evento lanzaba su propio getChildren + getRecent.
 */
const REPINTADO_DEBOUNCE_MS = 120;

// Techo de seguridad para `importando`: si onImportEnded no llega (importación
// cancelada o fallida), el flag se quedaría en true para siempre y el panel
// dejaría de actualizarse hasta recargar la pestaña.
const IMPORTAR_TIMEOUT_MS = 10000;

// Marcadores del panel "Recently Added".
const RECIENTES_MAX = 15;

/*
 * Techos de nodos pintados de una vez. Un usuario con miles de carpetas, o con
 * una carpeta muy grande, sufriría un bloqueo del hilo principal al crear miles
 * de elementos; se pinta una página y se ofrece el siguiente tramo.
 *
 * Presupuestos INDEPENDIENTES para subcarpetas y bookmarks. Antes compartían un
 * único `limiteItems`: las subcarpetas lo agotaban primero, así que una carpeta
 * con 200+ subcarpetas no mostraba NI UN bookmark hasta pulsar "mostrar más".
 */
const PAGINA_CARPETAS = 100;
const PAGINA_SUBCARPETAS = 60;
const PAGINA_BOOKMARKS = 100;

/*
 * Mínimo entre dos auto-cargas del IntersectionObserver.
 *
 * El observer se dispara sólo cuando el botón entra en el viewport, pero tras
 * ampliar se crea un botón nuevo que vuelve a intersectar. Sin este guardia la
 * lista se recorría entera de golpe en frames consecutivos, que es exactamente
 * el bloqueo del hilo principal que la paginación existe para evitar.
 */
const AUTO_CARGA_MIN_MS = 250;

const SVG_NS = 'http://www.w3.org/2000/svg';
const TITULO_RAIZ = 'Folders Overview';

// ------------------------------------------------------------------- Estado

const estado = {
  totalBookmarks: 0,
  totalFolders: 0,
  foldersList: [],
  foldersMap: new Map(), // id -> carpeta (búsqueda O(1))

  // Pila de navegación: el primer elemento es siempre el nivel raíz.
  pila: [{ id: null, title: TITULO_RAIZ }],

  // Niveles de los que se ha salido con "atrás". Los consume "adelante". Se
  // vacía en cuanto se abre una carpeta o se salta por el breadcrumb, porque
  // eso abre otra rama y ya no hay nada a lo que volver "adelante".
  futuro: [],

  // Búsqueda
  resultados: [],
  indiceSeleccionado: -1,
  tokenBusqueda: 0,

  // Cuentas de Google configuradas por el usuario (ver initCuentasGoogle).
  cuentas: [],

  // Carpetas que el usuario ha desplegado en el árbol de la columna lateral.
  expandidos: new Set(),

  /*
   * Versión de la lista de carpetas.
   *
   * Sube cada vez que `foldersList` cambia (altas, bajas, renombrados, refresco
   * completo). La usa la caché de la jerarquía del árbol lateral para saber si
   * lo que tiene guardado sigue siendo válido.
   */
  foldersVersion: 0,

  /*
   * URLs de TODOS los marcadores de Chrome, ya normalizadas.
   *
   * Sirve para descartar duplicados al importar marcadores de otro navegador:
   * dos enlaces que apuntan a lo mismo se normalizan al mismo texto.
   *
   * OJO: el catálogo se construye LAZILY (ver `catalogoUrlsChrome()`). Antes
   * se rellenaba en la misma pasada que contaba los marcadores, y eso costaba
   * un `normalizarUrl()` (un `new URL()` + una regex) por cada marcador en
   * CADA arranque y en CADA refresco del árbol, aunque el usuario no llegara a
   * abrir el importador nunca. Con 10 000 marcadores son unos 15 ms y 10 000
   * cadenas normalizadas en cada arranque, tirados a la basura acto seguido.
   *
   * Ahora `urlsChromeCrudas` guarda las URLs SIN normalizar (un `push` por
   * marcador: gratis) y el Set normalizado se construye sólo cuando algo lo
   * pide, que es únicamente el importador.
   */
  urlsChrome: new Set(),

  // URLs sin normalizar del último árbol recorrido (se normalizan bajo demanda).
  urlsChromeCrudas: [],

  // ¿El Set de arriba ya está construido? Si no, `catalogoUrlsChrome()` lo hace.
  urlsChromeListo: false,

  /*
   * Cambios en las URLs de Chrome que han llegado por evento (onCreated /
   * onRemoved) DESPUÉS de la última lectura del árbol.
   *
   * El Set sólo puede construirse cuando hace falta, y para entonces puede
   * que el árbol sea más viejo que los eventos. Este mapa guarda el delta:
   * URL normalizada -> ¿está presente? Al construir el catálogo se aplica
   * encima de la foto del árbol.
   */
  deltaUrlsChrome: new Map(),
};

/*
 * Estado del nivel abierto (la raíz o una carpeta concreta).
 *
 * `carpetas` / `subcarpetas` / `bookmarks` son los datos YA ordenados del
 * nivel. "Mostrar más" rebana sobre esa copia: ampliar nunca reordena la vista
 * ni puede duplicar tarjetas.
 *
 * El aviso y su botón se crean UNA sola vez por nivel y a partir de ahí sólo se
 * actualizan (texto y etiqueta). No se destruyen al ampliar, así que el foco de
 * teclado que hubiera sobre el botón sobrevive al repintado.
 */
const nivel = {
  tipo: null, // 'raiz' | 'carpeta'
  folderId: null,
  carpetas: [],
  subcarpetas: [],
  bookmarks: [],
  carpetasPintadas: 0,
  subcarpetasPintadas: 0,
  bookmarksPintados: 0,

  // Versión del contenido con el que se pintó este nivel. La compara `ampliar`
  // contra `versionContenido` para detectar datos obsoletos.
  version: 0,

  aviso: null,
  avisoTexto: null,
  avisoBoton: null,
  observer: null,
  ultimaCargaAuto: 0,
};

// ------------------------------------------------------- Temporizadores / flags

// Temporizador de debounce de la búsqueda. Vive fuera de initSearch() para que
// cerrarBuscador() pueda cancelarlo: si no, una búsqueda programada se dispara
// después de Escape y vuelve a abrir el desplegable.
let temporizadorBusqueda = null;

// Temporizador de recarga completa por cambios de bookmarks.
let temporizadorActualizacion = null;

// Temporizador del repintado tras una actualización dirigida.
let temporizadorRepintado = null;

// Temporizador del refresco de la lista de "recientes". Va aparte del anterior
// a propósito: si compartieran reloj, un repintado de nivel cancelaría el
// refresco de los recientes (y la lista se quedaría con datos viejos).
let temporizadorRecientes = null;

// Temporizador del watchdog de importación.
let temporizadorImportacion = null;

// Temporizador del re-observado del botón "mostrar más" (ver armarObserver).
let temporizadorReobservacion = null;

// true mientras Chrome importa marcadores: los eventos no programan refrescos.
let importando = false;

/*
 * Lo mismo, pero para la importación que hace la propia extensión. Es un flag
 * aparte a propósito: `onImportBegan/Ended` son de Chrome y no deben pisarse
 * con el nuestro (ni al revés).
 */
let importandoPropio = false;

// Identifica la última carga de carpeta; descarta respuestas de getChildren obsoletas.
let tokenCarpeta = 0;

/*
 * Versión del contenido del nivel abierto. La incrementa cualquier evento de
 * bookmarks que pueda haber cambiado los hijos, de modo que "mostrar más" sepa
 * si el array que pintó sigue siendo válido o hay que releer la carpeta.
 */
let versionContenido = 0;

// requestAnimationFrame en curso por contador, para cancelar animaciones solapadas.
const animaciones = new Map();

// Región viva que anuncia el número de resultados de búsqueda.
let regionVivaBusqueda = null;

// ------------------------------------------------------- Entorno / utilidades

/** true cuando la API de bookmarks está realmente disponible (contexto de extensión). */
function apiDisponible() {
  return (
    typeof chrome !== 'undefined' &&
    chrome.bookmarks &&
    chrome.runtime &&
    chrome.runtime.id
  );
}

/** Mensaje del último error de la API de Chrome, o null. */
function ultimoError() {
  if (typeof chrome === 'undefined' || !chrome.runtime) return null;
  return chrome.runtime.lastError ? chrome.runtime.lastError.message : null;
}

/**
 * Devuelve la URL sólo si su protocolo está en la lista blanca; si no, null.
 *
 * El protocolo se mira por PREFIJO y no con `new URL()`: el arranque recorre
 * todos los marcadores y parsear la URL entera dos veces por marcador
 * (aquí y en `normalizarUrl`) era la parte más cara del arranque. Medido con
 * 20 000 URLs: 8,4 ms con `new URL()` frente a 0,9 ms mirando el prefijo.
 *
 * El prefijo es más rápido pero menos exacto: "http://" minúscula o con
 * espacios no casaría. Por eso, si el prefijo no casa se cae al `new URL()`
 * de siempre: la vía rápida es sólo una vía rápida, no una vía menos exacta.
 */
function urlSegura(url) {
  if (typeof url !== 'string' || url.trim() === '') return null;

  const t = url.trim();
  const minuscula = t.toLowerCase();

  let esquema = null;
  if (minuscula.startsWith('http://')) esquema = 7;
  else if (minuscula.startsWith('https://')) esquema = 8;
  else if (minuscula.startsWith('chrome://')) esquema = 8;
  else if (minuscula.startsWith('chrome-extension://')) esquema = 18;

  if (esquema) {
    /*
     * Tiene que quedar algo detrás del esquema: "http://" a secas no es una
     * URL (el constructor la rechaza) y no debe contar como marcador.
     */
    const resto = t.slice(esquema);
    if (resto && !resto.startsWith('/')) return t;
  }

  try {
    return PROTOCOLOS_PERMITIDOS.has(new URL(t).protocol) ? t : null;
  } catch (_) {
    return null;
  }
}

/** Atajo para crear un elemento con clase y texto (siempre vía textContent). */
function crearElemento(tag, clase, texto) {
  const el = document.createElement(tag);
  if (clase) el.className = clase;
  if (texto !== undefined && texto !== null) el.textContent = String(texto);
  return el;
}

/**
 * Nombre legible de un bookmark.
 *
 * Muchos marcadores se guardan sin título; mostrar la URL entera en la tarjeta
 * es ilegible, así que se cae al dominio. La URL completa sigue estando debajo
 * como subtítulo y en el `title`, así que no se pierde información.
 */
function tituloLegible(url, titulo) {
  if (typeof titulo === 'string' && titulo.trim() !== '') return titulo.trim();

  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return host !== '' ? host : url;
  } catch (_) {
    return url;
  }
}

/** Placeholder reutilizable para estados vacíos y de carga. */
function pintarVacio(mensaje, tag = 'div') {
  return crearElemento(tag, 'empty-state', mensaje);
}

/*
 * URL de favicon según la forma documentada:
 * chrome-extension://<id>/_favicon/?pageUrl=<url>&size=<n>
 * Requiere el permiso "favicon" en el manifest.
 *
 * La URL base se calcula una sola vez: chrome.runtime.getURL() no cambia durante
 * la vida de la extensión, y new URL()/searchParams.set() es trabajo gratis.
 */
let _faviconBaseUrl = null;
function faviconBaseUrl() {
  if (_faviconBaseUrl === null) {
    if (!apiDisponible()) {
      _faviconBaseUrl = '';
    } else {
      try {
        _faviconBaseUrl = chrome.runtime.getURL('/_favicon/');
      } catch (_) {
        _faviconBaseUrl = '';
      }
    }
  }
  return _faviconBaseUrl || null;
}

/*
 * Memo de faviconUrl: la misma tarjeta se repinta en cada refresco y cada marcador
 * pide dos veces su icono (rejilla y "recientes"). Con cientos de marcadores son
 * cientos de `new URL` + searchParams por repintado, todos para devolver
 * exactamente la misma cadena. La memo se corta a 2.000 entradas para no crecer
 * sin límite.
 */
let _faviconUrls = null;

function faviconUrl(url, size) {
  if (!url) return FALLBACK_ICON;
  const base = faviconBaseUrl();
  if (!base) return FALLBACK_ICON;

  if (!_faviconUrls) _faviconUrls = new Map();
  const clave = size + '|' + url;
  const guardada = _faviconUrls.get(clave);
  if (guardada !== undefined) return guardada;

  let resultado = FALLBACK_ICON;
  try {
    const u = new URL(base);
    u.searchParams.set('pageUrl', url);
    u.searchParams.set('size', String(size));
    resultado = u.toString();
  } catch (_) {
    resultado = FALLBACK_ICON;
  }

  // El corte va antes de añadir: una lista de URL que sólo crece acaba siendo
  // una fuga de memoria en una pestaña que se queda abierta días.
  if (_faviconUrls.size >= 2000) _faviconUrls.clear();
  _faviconUrls.set(clave, resultado);
  return resultado;
}

/**
 * Crea el <img> del favicon con respaldo gestionado por addEventListener.
 *
 * El listener de error se desregistra en `load` (imagen correcta) o salta una
 * vez en `error` (imagen rota). Sin esa desregistración, cada imagen exitosa
 * arrastraría su listener hasta que la recogiera el GC, y son cientos por
 * repintado.
 *
 * `loading="lazy"` + `decoding="async"`: una página pinta hasta 100 tarjetas y
 * cada una pide su favicon a `_favicon/`. Sin carga diferida se disparan todas
 * de golpe, incluso las que quedan fuera de pantalla.
 */
function crearIcono(url, size, clase) {
  const img = document.createElement('img');
  img.className = clase;
  img.alt = '';
  img.width = size;
  img.height = size;
  img.loading = 'lazy';
  img.decoding = 'async';

  const onError = () => {
    img.src = FALLBACK_ICON;
  };
  const onLoad = () => {
    img.removeEventListener('error', onError);
  };

  // `{ once: true }` en error evita el bucle si el propio FALLBACK_ICON falla.
  img.addEventListener('error', onError, { once: true });
  img.addEventListener('load', onLoad, { once: true });
  img.src = faviconUrl(url, size);
  return img;
}

/** Icono de carpeta construido con createElementNS (sin innerHTML). */
function iconoCarpeta(size) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'var(--text-secondary)');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z');
  svg.appendChild(path);
  return svg;
}

/**
 * Abre una URL. `active: false` la abre en segundo plano (Ctrl/Cmd+clic).
 *
 * Sólo se llega aquí con URLs validadas por urlSegura().
 */
/** Navega la pestaña actual (preferencia "Same tab"). */
function abrirEnPestanaActual(url) {
  const destino = urlSegura(url);
  if (!destino) return;

  const enLaVentana = () => {
    if (
      typeof window !== 'undefined' &&
      window.location &&
      typeof window.location.assign === 'function'
    ) {
      window.location.assign(destino);
    }
  };

  /*
   * `chrome.tabs.getCurrent` no pide permisos: devuelve la pestaña de esta
   * página de extensión. Con su id, `tabs.update` navega incluso a chrome://
   * (donde location.assign está bloqueado).
   */
  if (
    typeof chrome !== 'undefined' &&
    chrome.tabs &&
    typeof chrome.tabs.getCurrent === 'function' &&
    typeof chrome.tabs.update === 'function'
  ) {
    try {
      chrome.tabs.getCurrent((tab) => {
        if (tab && tab.id !== undefined) chrome.tabs.update(tab.id, { url: destino });
        else enLaVentana();
      });
      return;
    } catch (_) {
      // Se cae a location.assign.
    }
  }

  enLaVentana();
}

/**
 * Clic en una tarjeta de marcador. Devuelve true si ya se abrió en la pestaña
 * actual (y por tanto hay que evitar la navegación nativa del enlace).
 */
function abrirMarcadorConPreferencia(e, url, titulo) {
  const enMisma =
    preferenciasUi.enlaces === 'actual' &&
    e &&
    e.button === 0 &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    !e.altKey;

  if (enMisma) {
    e.preventDefault();
    e.__abierto = true;
    registrarUso(url, titulo);
    abrirEnPestanaActual(url);
    return true;
  }

  registrarUso(url, titulo);
  return false;
}

function abrirUrl(url, active = true, enMismaPestana = preferenciasUi.enlaces === 'actual') {
  const destino = urlSegura(url);
  if (!destino) return;

  if (enMismaPestana) {
    abrirEnPestanaActual(destino);
    return;
  }

  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
    chrome.tabs.create({ url: destino, active });
  } else {
    window.open(destino, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Chrome bloquea la navegación <a href> hacia chrome:// y chrome-extension://
 * desde páginas de extensión. Y la bloquea IGUAL con modificadores: Ctrl+clic,
 * Cmd+clic y clic medio no abren nada (o abren una pestaña vacía), así que no
 * se pueden usar para "abrir en segundo plano".
 *
 * Por eso se interceptan siempre, no sólo el clic izquierdo simple, y el
 * modificador se traduce a `active: false`. El href se mantiene con la URL real
 * para que el menú contextual y "copiar enlace" sigan funcionando.
 */
function reforzarApertura(a, url) {
  if (/^https?:/i.test(url)) return; // http(s) se abre tal cual con target=_blank

  const abrir = (e) => {
    if (estadoSeleccion.activo) return; // en selección, el clic selecciona
    if (e && e.__abierto) return; // ya lo abrió el manejador de la tarjeta
    e.preventDefault();
    abrirUrl(url, !(e.ctrlKey || e.metaKey));
  };

  a.addEventListener('click', (e) => {
    if (e.button !== 0) return;
    abrir(e);
  });

  // El clic medio no dispara `click` sino `auxclick`. Sin esto, el navegador
  // intentaba navegar al href (bloqueado) y dejaba una pestaña en blanco.
  a.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    abrir(e);
  });

  // Enter sobre el enlace enfocado activa el href nativo, que Chrome bloquea.
  a.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      abrirUrl(url);
    }
  });
}

// ------------------------------------------------------------------- Arranque

// Defiende contra un init() duplicado: en el camino normal se ejecuta una sola
// vez (al cargar el script o en DOMContentLoaded), pero si el módulo se volviera
// a importar por error duplicaría todos los addEventListener.
let inicializado = false;

/* Tiempos por paso de init() (ms). Con ?perf=1 se vuelcan por consola. */
const marcasRendimientoInit = [];

function init() {
  if (inicializado) return;
  inicializado = true;

  /*
   * Cada paso va aislado: antes, una excepción en cualquiera de ellos dejaba a
   * los siguientes sin ejecutar (incluido loadBookmarks) y la página se quedaba
   * en blanco sin más pista que un error en la consola. El orden importa:
   * initTheme lee y aplica lo guardado antes de que initApariencia enganche los
   * controles, y loadBookmarks pinta al final.
   */
  const pasos = [
    ['regiones vivas', initRegionesVivas],
    ['preferencias de interfaz', initPreferenciasUi],
    ['tema', initTheme],
    ['sincronización', initSincronizacion],
    ['apariencia', initApariencia],
    ['botones del ratón', initBotonesRaton],
    ['buscador', initSearch],
    ['búsquedas guardadas', initBuscadorGuardado],
    ['exportar', initExportar],
    ['orden y filtros', initVista],
    ['multiselección', initSeleccion],
    ['colores de carpeta', initColoresDeCarpeta],
    ['salud de la biblioteca', initSalud],
    ['notas y etiquetas', initNotas],
    ['atajos', initAtajos],
    ['ajustes', initAjustes],
    ['papelera', initPapelera],
    ['papelera histórica', initPapeleraHistorial],
    ['navegación recordada', initNavegacion],
    ['accesos rápidos', initAccesosRapidos],
    ['paleta de comandos', initPaleta],
    ['deshacer', initDeshacer],
    ['duplicados', initDuplicados],
    ['botón atrás', initBackButton],
    ['columna lateral', initSidebar],
    ['cuentas de Google', initCuentasGoogle],
    ['extensiones', initExtensiones],
    ['importación', initImportacion],
    ['comprobación de enlaces', initComprobacionEnlaces],
    ['eventos de bookmarks', initEscuchaBookmarks],
    ['versión', pintarVersion],
    ['marcadores', loadBookmarks],
  ];

  for (const [nombre, paso] of pasos) {
    const t0 =
      typeof performance !== 'undefined' &&
      performance &&
      typeof performance.now === 'function'
        ? performance.now()
        : 0;
    try {
      paso();
    } catch (e) {
      console.error('[Bookmarks Dashboard] no se pudo arrancar ' + nombre + ':', e);
    }
    if (t0) marcasRendimientoInit.push([nombre, Math.round(performance.now() - t0)]);
  }

  try {
    const parametros = new URLSearchParams(
      (typeof window !== 'undefined' && window.location && window.location.search) || ''
    );
    if (parametros.get('perf') === '1') {
      console.table(marcasRendimientoInit);
    }
  } catch (_) {
    // Sin URL legible no hay nada que volcar.
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  /*
   * El script va al final del body, pero si se cargara después de DOMContentLoaded
   * (recarga dinámica, pruebas), init() no puede ejecutarse dentro de la
   * evaluación del propio script: las preferencias y estados que usa se declaran
   * más abajo. Un tick después ya está todo inicializado.
   */
  setTimeout(init, 0);
}

// ---------------------------------------------------- Botones del ratón

/*
 * Botones laterales del ratón: atrás (button 3) y adelante (button 4).
 *
 * Esta página es la nueva pestaña, o index.html abierta por el icono de la
 * barra, y TODA la navegación del panel es estado interno: la URL de la pestaña
 * nunca cambia. El historial del navegador está por tanto vacío, así que el
 * botón atrás es un no-op garantizado —y eso es justo lo que permite
 * aprovecharlo sin pelearse con el navegador: sólo hay que detectar la
 * pulsación y aplicarla a nuestra propia pila.
 *
 * Chrome emite estos botones con `button === 3` / `button === 4`. Según la
 * versión y el botón, el mismo clic llega por `auxclick`, por `mouseup`, o por
 * los dos, así que se escuchan ambos eventos y se descarta el duplicado.
 */
const BOTON_ATRAS = 3;
const BOTON_ADELANTE = 4;

// Ventana para considerar que dos eventos son el mismo clic físico. Los dos
// eventos de un mismo clic van separados por menos de un milisegundo, mientras
// que dos pulsaciones intencionadas distintas van separadas por más de 100 ms.
const VENTANA_ANTIRREPETICION_MS = 50;
let ultimaPulsacionLateral = { boton: 0, cuando: 0 };

function initBotonesRaton() {
  const alPulsar = (e) => {
    if (e.button !== BOTON_ATRAS && e.button !== BOTON_ADELANTE) return;

    const cuando = typeof e.timeStamp === 'number' ? e.timeStamp : Date.now();
    if (
      ultimaPulsacionLateral.boton === e.button &&
      Math.abs(cuando - ultimaPulsacionLateral.cuando) < VENTANA_ANTIRREPETICION_MS
    ) {
      return;
    }
    ultimaPulsacionLateral = { boton: e.button, cuando };

    if (typeof e.preventDefault === 'function') e.preventDefault();

    // Con el buscador abierto, el botón atrás hace lo que haría en cualquier
    // otra página: cerrarlo, no navegar.
    const dropdown = document.getElementById('search-results');
    if (dropdown && dropdown.classList.contains('active')) {
      cerrarBuscador();
      return;
    }

    if (e.button === BOTON_ATRAS) volverNivel();
    else avanzarNivel();
  };

  document.addEventListener('auxclick', alPulsar);
  document.addEventListener('mouseup', alPulsar);
}

/**
 * Prepara las regiones vivas que anuncian cambios sin mover el foco.
 *
 * Los contadores se animan fotograma a fotograma, así que NO se les pone
 * aria-live directamente: anunciarían cada valor intermedio. Se anuncian una
 * vez, desde updateStats(), con el valor final.
 */
function initRegionesVivas() {
  const titulo = document.getElementById('main-panel-title');
  if (titulo) titulo.setAttribute('aria-live', 'polite');

  const buscador = document.getElementById('search-status');
  if (buscador) regionVivaBusqueda = buscador;
}

// -------------------------------------------------------------------- Versión

/**
 * Escribe la versión de la extensión en la esquina inferior izquierda.
 *
 * manifest.json es la ÚNICA fuente de verdad: el número se lee en tiempo de
 * ejecución con chrome.runtime.getManifest().version. No hay una constante
 * duplicada en el código, así que no puede quedar desincronizada del manifest
 * (que es el número que Chrome muestra en la ficha de la extensión).
 *
 * Subir la versión = cambiar un campo en manifest.json. Nada más.
 */
function pintarVersion() {
  const destino = document.getElementById('app-version');
  if (!destino) return;

  let version = null;
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
      const manifest = chrome.runtime.getManifest();
      if (manifest && manifest.version) version = String(manifest.version);
    }
  } catch (_) {
    // Sin contexto de extensión (modo demo): no hay manifest que leer.
  }

  if (!version) {
    // Fuera de la extensión no hay versión que mostrar: se oculta el badge en
    // vez de dejar un hueco vacío o un "undefined".
    const pie = destino.closest('.app-footer');
    if (pie) pie.classList.add('is-hidden');
    return;
  }

  destino.textContent = version;
  destino.title = `Bookmarks Dashboard ${version}`;
}

// ---------------------------------------------------------------------- Tema
/*
 * El interruptor rápido de la cabecera (dark/light) y el panel de apariencia
 * (temas, color de adorno y fondo de pantalla) comparten estado: el objeto
 * `apariencia`. El interruptor NO es otro sistema de tema, es un atajo que
 * cambia el tema por su equivalente de modo, y por eso guarda además el último
 * tema oscuro y el último claro (themeModeDark / themeModeLight).
 */
function initTheme() {
  const toggle = document.getElementById('checkbox');

  leerAparienciaGuardada();
  aplicarApariencia();

  if (!toggle) return;

  // theme-init.js ya dejó data-theme en el <html> antes del pintado; aquí sólo
  // se sincroniza el interruptor con el tema que hay puesto.
  actualizarInterruptorDeTema();

  toggle.addEventListener('change', (e) => {
    const modo = e.target.checked ? 'dark' : 'light';
    cambiarDeModo(modo);
  });

  // Si el usuario nunca eligió manualmente, seguir la preferencia del sistema.
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const alCambiarPreferencia = (e) => {
    if (aparienciaLeer(APARIENCIA.claves.tema)) return; // hay elección explícita

    elegirTema(e.matches ? 'dark' : 'light', { delSistema: true });
    actualizarInterruptorDeTema();
  };

  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', alCambiarPreferencia);
  else if (typeof mq.addListener === 'function') mq.addListener(alCambiarPreferencia);
}

// ------------------------------------------------------------- Apariencia

/*
 * Temas, colores de adorno y fondo de pantalla.
 *
 * theme-init.js es quien tiene las listas válidas y los topes (las necesita él
 * solo para poder pintar el fondo ANTES del primer pintado) y las expone en
 * APARIENCIA_LIMITES. Aquí se lee ese objeto: sin él, app.js sigue funcionando
 * con los dos temas de siempre y sin opción de imagen propia. Así no hay dos
 * listas de opciones que puedan descuadrarse.
 */
const APARIENCIA_SIN_TEMA_INICIAL = {
  claves: {
    tema: 'theme',
    acento: 'themeAccent',
    fondo: 'themeWallpaper',
    imagen: 'themeWallpaperImage',
    velo: 'themeWallpaperVeil',
    temaModoOscuro: 'themeModeDark',
    temaModoClaro: 'themeModeLight',
  },
  opciones: { tema: ['dark', 'light'], acento: [], fondo: ['ninguno'] },
  modo: { dark: 'dark', light: 'light' },
  topes: {
    pesoDeFicheroBytes: 2 * 1024 * 1024,
    caracteresDeImagen: 200000,
    ladoMaximoAlRecomprimir: 1200,
    calidadAlRecomprimir: 0.8,
    veloMinimo: 0.1,
    veloMaximo: 0.9,
    veloPorDefecto: 0.55,
  },
};

const APARIENCIA = (typeof APARIENCIA_LIMITES === 'object' && APARIENCIA_LIMITES)
  ? APARIENCIA_LIMITES
  : APARIENCIA_SIN_TEMA_INICIAL;

/** Nombres legibles (en inglés, como el resto de la interfaz). */
const NOMBRES_DE_TEMA = {
  dark: 'Midnight',
  light: 'Paper',
  pitch: 'Pitch black',
  slate: 'Slate',
  sepia: 'Sepia',
  forest: 'Forest',
};

const NOMBRES_DE_ACENTO = {
  blue: 'Blue',
  teal: 'Teal',
  green: 'Green',
  purple: 'Purple',
  pink: 'Pink',
  amber: 'Amber',
};

const NOMBRES_DE_FONDO = {
  ninguno: 'No background',
  wave: 'Wave',
  aurora: 'Aurora',
  ember: 'Ember',
  mesh: 'Mesh',
  personal: 'Own picture',
};

const ACENTO_SIN_ACENTO = 'blue';

/** Estado de apariencia: es LO QUE HAY EN PANTALLA, no un inventario guardado. */
const apariencia = {
  tema: 'dark',
  acento: ACENTO_SIN_ACENTO,
  fondo: 'ninguno',
  imagen: '',
  velo: 0.55,
};

// --- Acceso al almacenamiento, con guarda: sin localStorage la UI sigue vale.

function aparienciaLeer(clave) {
  try {
    return localStorage.getItem(clave);
  } catch (_) {
    return null;
  }
}

/*
 * Memoria de lo que YA está escrito: la última foto dejada en el almacén y la
 * última dejada puesta en la variable --fondo-image del <html>. Sirve para no
 * reescribir dos veces la misma cadena.
 *
 * No es un detalle pequeño: la foto propia puede llegar a 1.500.000 caracteres y
 * el mando de intensidad dispara entre 30 y 60 eventos por segundo de arrastre.
 * Medido en Chrome real: 8,7 ms por evento con foto puesta frente a 0,06 ms sin
 * ella, todo el coste en volver a serializar y guardar la foto entera.
 */
let ultimaImagenGuardada = null;
let ultimaImagenAplicada = null;

/** Devuelve false si escribir es imposible (sin almacenamiento o sin cuota). */
function aparienciaEscribir(clave, valor) {
  try {
    localStorage.setItem(clave, String(valor));
    return true;
  } catch (_) {
    return false;
  }
}

function aparienciaQuitar(clave) {
  // Borrar la foto del almacén invalida la memoria: si no, la próxima vez que la
  // misma cadena vuelva a estar en el estado se daría por escrita y no se guardaría.
  // Pasa de verdad al restablecer la apariencia y volver a subir la misma foto.
  if (APARIENCIA.claves && clave === APARIENCIA.claves.imagen) ultimaImagenGuardada = null;
  try {
    if (typeof localStorage.removeItem === 'function') localStorage.removeItem(clave);
    else localStorage.setItem(clave, '');
  } catch (_) {
    /* sin almacenamiento: da igual, el atributo ya se ha quitado del DOM */
  }
}

// --- Validación: TODO lo que entra por clave pasa por las listas de theme-init.

function temaValido(clave) {
  return esOpcionDe('tema', clave);
}

function acentoValido(clave) {
  return esOpcionDe('acento', clave);
}

function fondoValido(clave) {
  return esOpcionDe('fondo', clave);
}

function esOpcionDe(familia, valor) {
  const listas = APARIENCIA.opciones || {};
  return typeof valor === 'string' && Array.isArray(listas[familia]) && listas[familia].indexOf(valor) !== -1;
}

function modoDeTema(clave) {
  const mapa = APARIENCIA.modo || {};
  return mapa[clave] === 'light' ? 'light' : 'dark';
}

function nombreDeTema(clave) { return NOMBRES_DE_TEMA[clave] || clave; }
function nombreDeAcento(clave) { return NOMBRES_DE_ACENTO[clave] || clave; }
function nombreDeFondo(clave) { return NOMBRES_DE_FONDO[clave] || clave; }

/** La data URL saneada (o cadena vacía si no es una imagen admitida). */
function imagenSegura(valor) {
  if (typeof APARIENCIA.sanearImagen !== 'function') return '';
  const sana = APARIENCIA.sanearImagen(valor);
  return typeof sana === 'string' ? sana : '';
}

function veloDeAjuste(valor) {
  if (typeof APARIENCIA.veloValido !== 'function') return 0.55;
  const velo = APARIENCIA.veloValido(valor);
  /*
   * Se queda en centésimas: el mando de intensidad va de 10 en 10 (fuerza), así
   * que el velo nunca necesita más precisión. Sin el redondeo, la vuelta de un
   * valor del slider da colas de coma flotante (1 - 70/100 = 0.30000000000000004)
   * y entonces lo guardado en localStorage y el --fondo-veil-alpha pintado por
   * CSSOM no cuadran con lo que se comprueba en las pruebas.
   */
  return Math.round(velo * 100) / 100;
}

// --- Lectura y escritura de lo guardado.

function leerAparienciaGuardada() {
  const claves = APARIENCIA.claves;

  const temaGuardado = aparienciaLeer(claves.tema);
  apariencia.tema = temaValido(temaGuardado) ? temaGuardado : 'dark';

  const acentoGuardado = aparienciaLeer(claves.acento);
  apariencia.acento = acentoValido(acentoGuardado) ? acentoGuardado : ACENTO_SIN_ACENTO;

  // La imagen se sanea SIEMPRE al recuperar: quien escriba a mano en
  // localStorage tampoco se salta la lista blanca de imágenes.
  apariencia.imagen = imagenSegura(aparienciaLeer(claves.imagen));

  // Lo leído viene del almacén, así que ya está escrito ahí: la memoria arranca
  // diciéndolo, y el primer guardado no vuelve a escribir 1.500.000 de caracteres.
  ultimaImagenGuardada = apariencia.imagen || null;

  const fondoGuardado = aparienciaLeer(claves.fondo);
  apariencia.fondo = fondoValido(fondoGuardado) && fondoGuardado !== 'ninguno' ? fondoGuardado : 'ninguno';
  if (apariencia.fondo === 'personal' && !apariencia.imagen) apariencia.fondo = 'ninguno';

  apariencia.velo = veloDeAjuste(aparienciaLeer(claves.velo));
}

/**
 * Escribe el estado actual. Devuelve false si la imagen no cabía en el almacén.
 *
 * La foto NO se reescribe si ya está guardada tal cual (vease la memoria de
 * arriba): es lo que costaba 8,7 ms en cada evento del arrastre del mando de
 * intensidad.
 */
function guardarApariencia() {
  const claves = APARIENCIA.claves;
  const topes = APARIENCIA.topes || {};

  // `tema` es la clave de siempre: no se borra ni se le cambia el formato.
  aparienciaEscribir(claves.tema, apariencia.tema);
  aparienciaEscribir(claves.acento, apariencia.acento);
  aparienciaEscribir(claves.velo, String(apariencia.velo));

  let cupo = true;
  if (apariencia.fondo === 'ninguno') {
    aparienciaQuitar(claves.fondo);
    aparienciaQuitar(claves.imagen);
  } else {
    aparienciaEscribir(claves.fondo, apariencia.fondo);
    if (apariencia.fondo === 'personal') {
      // Techo extra aquí, además del regex: la data URL entra justita en el
      // techo de la hoja de caracteres y localStorage ronda 5 MB por origen.
      const largo = (apariencia.imagen || '').length;
      const tope = topes.caracteresDeImagen || 0;
      const yaEscrita = !!apariencia.imagen && apariencia.imagen === ultimaImagenGuardada;
      if (!apariencia.imagen || largo > tope) {
        cupo = false;
      } else if (!yaEscrita && !aparienciaEscribir(claves.imagen, apariencia.imagen)) {
        cupo = false;
      }
      if (cupo) ultimaImagenGuardada = apariencia.imagen;
      if (!cupo) {
        aparienciaQuitar(claves.imagen);
        aparienciaQuitar(claves.fondo);
      }
    } else {
      aparienciaQuitar(claves.imagen);
    }
  }

  // El interruptor de la cabecera necesita saber a qué tema volver en cada modo.
  const ultimoDelModo = modoDeTema(apariencia.tema) === 'dark' ? claves.temaModoOscuro : claves.temaModoClaro;
  aparienciaEscribir(ultimoDelModo, apariencia.tema);

  programarSyncAjustes();
  return cupo;
}

/** Aplica el estado en el <html> (atributos y variables, todo por CSSOM). */
function aplicarApariencia() {
  const raiz = document.documentElement;
  if (!raiz) return;

  raiz.setAttribute('data-theme', apariencia.tema);

  if (acentoValido(apariencia.acento)) raiz.setAttribute('data-accent', apariencia.acento);
  else raiz.removeAttribute('data-accent');

  if (apariencia.fondo === 'ninguno' || !fondoValido(apariencia.fondo)) {
    raiz.removeAttribute('data-fondo');
    if (ultimaImagenAplicada !== null) {
      raiz.style.removeProperty('--fondo-image');
      ultimaImagenAplicada = null;
    }
    raiz.style.removeProperty('--fondo-veil-alpha');
    return;
  }

  raiz.setAttribute('data-fondo', apariencia.fondo);

  // La imagen propia se escribe por CSSOM: la CSP no permite style="…" en el
  // HTML ni <style> inline, y JSON.stringify deja el url("…") sin poder colar
  // otra propiedad (la URL ya viene validada por la lista blanca de imágenes).
  if (apariencia.fondo === 'personal' && imagenSegura(apariencia.imagen)) {
    // Con la foto puesta, el mando de intensidad vuelve a pasar por aquí decenas
    // de veces por segundo: si la variable ya tiene ESA imagen, no se vuelve a
    // serializar ni a escribir (son hasta 1.500.000 caracteres por pasada).
    if (apariencia.imagen !== ultimaImagenAplicada) {
      raiz.style.setProperty('--fondo-image', 'url(' + JSON.stringify(apariencia.imagen) + ')');
      ultimaImagenAplicada = apariencia.imagen;
    }
  } else if (ultimaImagenAplicada !== null) {
    // Cambiar de la imagen propia a un preset: sin quitar la variable en línea,
    // la regla del preset no puede con ella y el fondo viejo se quedaría puesto.
    raiz.style.removeProperty('--fondo-image');
    ultimaImagenAplicada = null;
  }

  raiz.style.setProperty('--fondo-veil-alpha', String(apariencia.velo));
}

function actualizarInterruptorDeTema() {
  const toggle = document.getElementById('checkbox');
  if (!toggle) return;
  toggle.checked = modoDeTema(apariencia.tema) === 'dark';
}

/** Elige tema y lo deja como tema del modo que corresponda. */
function elegirTema(clave, opcionesParticulares = {}) {
  if (!temaValido(clave)) return false;
  apariencia.tema = clave;

  const claves = APARIENCIA.claves;
  if (!opcionesParticulares.delSistema) {
    // El usuario tocó un tema concreto: ese pasa a ser el de su modo, y así el
    // interruptor rápido de la cabecera puede volver a él más tarde.
    const claveDelModo = modoDeTema(clave) === 'dark' ? claves.temaModoOscuro : claves.temaModoClaro;
    aparienciaEscribir(claveDelModo, clave);
  }

  aplicarApariencia();
  guardarApariencia();
  actualizarInterruptorDeTema();
  pintarControlesDeApariencia();
  return true;
}

/** Atajo del interruptor: oscuro/claro sin cambiar el resto de la apariencia. */
function cambiarDeModo(modo) {
  const claves = APARIENCIA.claves;
  const guardadoDelModo = aparienciaLeer(modo === 'dark' ? claves.temaModoOscuro : claves.temaModoClaro);
  const destino = temaValido(guardadoDelModo) && modoDeTema(guardadoDelModo) === modo
    ? guardadoDelModo
    : modo;

  return elegirTema(temaValido(destino) ? destino : (modo === 'dark' ? 'dark' : 'light'));
}

// ---------------------------------------------------- Panel de la apariencia

// Última pulsación: al cerrar el diálogo el foco tiene que volver al botón de
// la cabecera (lo contrario dejaría el foco en un elemento oculto).
let ultimoFocoDelPanelDeApariencia = null;

function abrirPanelDeApariencia() {
  const modal = document.getElementById('appearance-modal');
  if (!modal) return;

  pintarControlesDeApariencia();
  modal.classList.remove('is-hidden');
  aislarFondo();

  const boton = document.getElementById('appearance-btn');
  if (boton) {
    boton.setAttribute('aria-expanded', 'true');
    ultimoFocoDelPanelDeApariencia = boton;
  }

  // El foco entra en el diálogo (y Escape lo devuelve de donde venía).
  const cerrar = document.getElementById('appearance-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus();
}

function cerrarPanelDeApariencia() {
  const modal = document.getElementById('appearance-modal');
  if (!modal) return;

  modal.classList.add('is-hidden');
  aislarFondo();

  const boton = document.getElementById('appearance-btn');
  if (boton) boton.setAttribute('aria-expanded', 'false');

  if (ultimoFocoDelPanelDeApariencia && typeof ultimoFocoDelPanelDeApariencia.focus === 'function') {
    ultimoFocoDelPanelDeApariencia.focus();
  }
  ultimoFocoDelPanelDeApariencia = null;
}

function panelDeAparienciaAbierto() {
  const modal = document.getElementById('appearance-modal');
  return !!modal && !modal.classList.contains('is-hidden');
}

function avisoDeApariencia(mensaje, esError) {
  const aviso = document.getElementById('appearance-aviso');
  if (!aviso) return;

  if (!mensaje) {
    aviso.classList.add('is-hidden');
    aviso.textContent = '';
    return;
  }

  aviso.classList.remove('is-hidden');
  aviso.classList.toggle('is-error', !!esError);
  aviso.textContent = String(mensaje);
}

/** Etiqueta de estado del diálogo: tema, acento y fondo de una ojeada. */
function etiquetaDeApariencia() {
  const fondo = nombreDeFondo(apariencia.fondo);
  return `${nombreDeTema(apariencia.tema)} · ${nombreDeAcento(apariencia.acento)} · ${fondo}`;
}

/** Pinta las tres hileras de opciones y el estado de los mandos. */
function pintarControlesDeApariencia() {
  const subTitulo = document.getElementById('appearance-modal-sub');
  if (subTitulo) subTitulo.textContent = etiquetaDeApariencia();

  pintarOpcionesDeTema();
  pintarOpcionesDeAcento();
  pintarOpcionesDeFondo();
  pintarMandoDeVelo();
}

/*
 * Las tres hileras de opciones se MONTAN una vez y después se actualizan en sitio
 * (aria-pressed y los tokens de las muestras). Reconstruirlas en cada clic tenía
 * dos costes: 12,8 ms por clic de tema medidos en Chrome, y el foco perdido — al
 * sustituir el botón pulsado por otro nuevo, document.activeElement se quedaba
 * en <body> dentro de un diálogo con aria-modal, de modo que quien navega con
 * teclado perdía el sitio.
 *
 * `rejillasMontadas` guarda los botones ya montados por caja. Si cambia la lista
 * de opciones se vuelve a montar: sólo pasa al subir o quitar una foto (la opción
 * "own picture" aparece y desaparece), no al elegir tema, acento o fondo.
 */
const rejillasMontadas = Object.create(null);

function montarRejilla(id, claves, montar, refrescar) {
  const caja = document.getElementById(id);
  if (!caja) return;

  const firma = claves.join('|');
  const montada = rejillasMontadas[id];
  if (montada && montada.firma === firma) {
    montada.botones.forEach((boton, i) => refrescar(boton, claves[i]));
    return;
  }

  const botones = claves.map((clave) => {
    const boton = montar(clave);
    refrescar(boton, clave);
    return boton;
  });
  caja.replaceChildren(...botones);
  rejillasMontadas[id] = { firma, botones };
}

function pintarOpcionesDeTema() {
  const lista = (APARIENCIA.opciones || {}).tema || [];

  montarRejilla('ap-temas', lista, (clave) => {
    const boton = crearElemento('button', 'ap-opcion');
    boton.type = 'button';
    const muestra = crearElemento('div', 'ap-muestra');
    muestra.appendChild(crearElemento('div', 'ap-muestra-panel'));
    muestra.appendChild(crearElemento('div', 'ap-muestra-acento'));
    boton.appendChild(muestra);
    boton.appendChild(crearElemento('span', 'ap-nombre', nombreDeTema(clave)));
    boton.addEventListener('click', () => {
      elegirTema(clave);
    });
    return boton;
  }, (boton, clave) => {
    // El botón lleva SUS tokens (data-theme y data-accent: son los selectores de
    // la hoja). Así la muestra se pinta con los colores del tema que se está
    // ofreciendo y el resto del panel sigue con los colores de verdad.
    boton.setAttribute('data-theme', clave);
    if (acentoValido(apariencia.acento)) boton.setAttribute('data-accent', apariencia.acento);
    else boton.removeAttribute('data-accent');
    boton.setAttribute('aria-pressed', clave === apariencia.tema ? 'true' : 'false');
    boton.setAttribute('aria-label', `Use ${nombreDeTema(clave)} theme`);
  });
}

function pintarOpcionesDeAcento() {
  const lista = (APARIENCIA.opciones || {}).acento || [];

  montarRejilla('ap-acentos', lista, (clave) => {
    const boton = crearElemento('button', 'ap-opcion');
    boton.type = 'button';
    boton.appendChild(crearElemento('span', 'ap-muestra-acento'));
    boton.appendChild(crearElemento('span', 'ap-nombre', nombreDeAcento(clave)));
    boton.addEventListener('click', () => {
      if (!acentoValido(clave)) return;
      apariencia.acento = clave;
      aplicarApariencia();
      guardarApariencia();
      pintarControlesDeApariencia();
    });
    return boton;
  }, (boton, clave) => {
    // Mismo truco que con los temas: el color del botón sale del propio token de
    // acento, y para que en tema claro se vea su par oscuro lleva también el tema
    // activo (los pares claros viven en [data-theme="…"][data-accent="…"]).
    boton.setAttribute('data-accent', clave);
    boton.setAttribute('data-theme', apariencia.tema);
    boton.setAttribute('aria-pressed', clave === apariencia.acento ? 'true' : 'false');
    boton.setAttribute('aria-label', `Use ${nombreDeAcento(clave)} accent`);
  });
}

function pintarOpcionesDeFondo() {
  const presets = ((APARIENCIA.opciones || {}).fondo || []).filter((clave) => clave !== 'personal');
  // La opción "own picture" sólo existe si hay imagen guardada (o en esta
  // sesión): sin imagen no hay nada que elegir, y el sitio de subirla es el
  // campo de fichero de más abajo.
  if (apariencia.imagen) presets.push('personal');

  montarRejilla('ap-fondos', presets, (clave) => {
    const boton = crearElemento('button', 'ap-opcion');
    boton.type = 'button';
    const muestra = crearElemento('span', 'ap-muestra-fondo');
    muestra.setAttribute('data-muestra', clave);
    boton.appendChild(muestra);
    boton.appendChild(crearElemento('span', 'ap-nombre', nombreDeFondo(clave)));
    boton.addEventListener('click', () => {
      if (!fondoValido(clave)) return;
      elegirFondo(clave);
    });
    return boton;
  }, (boton, clave) => {
    // El botón de la opción lleva puesto SU atributo de fondo: la hoja pinta con
    // él el degradado del preset y la muestra es ése, no un color suelto.
    boton.setAttribute('data-fondo', clave);
    boton.setAttribute('aria-pressed', clave === apariencia.fondo ? 'true' : 'false');
    boton.setAttribute('aria-label', `Use ${nombreDeFondo(clave)} background`);

    if (clave === 'personal') {
      // La muestra de la foto propia tampoco puede heredar el fondo de verdad
      // (si hubiera un preset puesto): se escribe SU token, con la imagen ya
      // saneada por la lista blanca. La CSP deja fijar la propiedad por CSSOM.
      const foto = imagenSegura(apariencia.imagen);
      if (foto && typeof boton.style.setProperty === 'function') {
        boton.style.setProperty('--fondo-image', 'url(' + JSON.stringify(foto) + ')');
      }
    }
  });
}

function elegirFondo(clave) {
  if (!fondoValido(clave)) return false;

  if (clave === 'personal' && !imagenSegura(apariencia.imagen)) return false;

  apariencia.fondo = clave;
  aplicarApariencia();
  const cupo = guardarApariencia();
  if (!cupo) {
    apariencia.fondo = 'ninguno';
    apariencia.imagen = '';
    aplicarApariencia();
    guardarApariencia();
    avisoDeApariencia('That picture is too heavy to keep on this computer. Try a smaller one.', true);
  } else {
    avisoDeApariencia('');
  }

  pintarControlesDeApariencia();
  return cupo;
}

/** El mando de intensidad: cuanta más fuerza, menos velo encima del dibujo. */
function pintarMandoDeVelo() {
  const fila = document.getElementById('appearance-vela-fila');
  const mando = document.getElementById('appearance-vela');
  const valor = document.getElementById('appearance-vela-valor');
  const topes = APARIENCIA.topes || {};

  const hayFondo = apariencia.fondo !== 'ninguno';
  if (fila) fila.classList.toggle('is-hidden', !hayFondo);
  if (!mando) return;

  // El rango del HTML (10..90) es la FUERZA que ve el usuario; lo que se guarda
  // es la opacidad del velo, que es su vuelta. Los topes los pone la lista
  // compartida con theme-init.js (veloMinimo 0.1 y veloMaximo 0.9 dan 10 y 90).
  const minimo = Number(topes.veloMinimo);
  const maximo = Number(topes.veloMaximo);
  if (Number.isFinite(minimo)) mando.min = String(Math.round((1 - maximo) * 100));
  if (Number.isFinite(maximo)) mando.max = String(Math.round((1 - minimo) * 100));

  const fuerza = Math.round((1 - apariencia.velo) * 100);
  mando.value = String(fuerza);
  if (valor) valor.textContent = `${fuerza}%`;
  if (mando.setAttribute) mando.setAttribute('aria-valuetext', `Background strength ${fuerza}%`);
}

// -------------------------------------------------- Imagen de fondo propia

/** Lee el fichero como data URL (solo con el lector nativo del navegador). */
function leerFicheroComoDataURL(fichero) {
  return new Promise((resolver) => {
    if (typeof FileReader !== 'function') {
      resolver('');
      return;
    }
    try {
      const lector = new FileReader();
      lector.onload = () => resolver(typeof lector.result === 'string' ? lector.result : '');
      lector.onerror = () => resolver('');
      lector.readAsDataURL(fichero);
    } catch (_) {
      resolver('');
    }
  });
}

/*
 * Recomprimir con canvas: baja la foto a 1920 px y la pasa a JPEG. Es MEJORA
 * de rendimiento y de cuota (una foto de móvil de 4 MB no cabe en localStorage),
 * no un arreglo. Por eso la guarda: sin canvas (o sin cargador de imagen) se
 * deja la data URL de entrada y arriba decide si cabe.
 */
function recomprimirImagenDeFondo(dataUrl) {
  return new Promise((resolver) => {
    const topes = APARIENCIA.topes || {};
    try {
      if (typeof Image !== 'function') {
        resolver('');
        return;
      }
      if (typeof document.createElement !== 'function') {
        resolver('');
        return;
      }
      // Sin canvas (arnés, navegadores muy limitados): se deja la entrada y
      // arriba se comprueba si cabe en el almacén.
      if (typeof document.createElement('canvas').getContext !== 'function') {
        resolver('');
        return;
      }

      const imagen = new Image();
      imagen.onload = () => {
        try {
          const ancho = Number(imagen.naturalWidth) || Number(imagen.width) || 0;
          const alto = Number(imagen.naturalHeight) || Number(imagen.height) || 0;
          if (ancho <= 0 || alto <= 0) {
            resolver('');
            return;
          }

          const lado = Number(topes.ladoMaximoAlRecomprimir) || 1920;
          const factor = Math.min(1, lado / Math.max(ancho, alto));
          const lienzo = document.createElement('canvas');
          lienzo.width = Math.max(1, Math.round(ancho * factor));
          lienzo.height = Math.max(1, Math.round(alto * factor));

          const contexto = lienzo.getContext('2d');
          if (!contexto || typeof lienzo.toDataURL !== 'function') {
            resolver('');
            return;
          }

          contexto.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
          const recortada = lienzo.toDataURL('image/jpeg', topes.calidadAlRecomprimir);
          const sirve = typeof recortada === 'string' && recortada.length < dataUrl.length && /^data:image\/jpeg;base64,/.test(recortada);
          resolver(sirve ? recortada : '');
        } catch (_) {
          resolver('');
        }
      };
      imagen.onerror = () => resolver('');
      imagen.src = dataUrl;
    } catch (_) {
      resolver('');
    }
  });
}

/*
 * Carrera de ficheros: si se eligen dos fotos casi a la vez, la lectura de la
 * primera (más lenta, más grande) puede terminar después y pisar la segunda. Cada
 * intento se queda con un turno; los turnos viejos se retiran sin tocar nada
 * —ni el estado, ni el almacén, ni la pantalla.
 */
let turnoDeFoto = 0;

/** Acepta la subida del usuario y deja el fondo puesto (con avisos claros). */
async function recibirFicheroDeFondo(fichero) {
  const topes = APARIENCIA.topes || {};
  const turno = ++turnoDeFoto;

  if (!fichero) {
    avisoDeApariencia('No picture was chosen.', true);
    return false;
  }

  const tipo = String(fichero.type || '');
  if (!/^(?:image\/(?:png|jpeg|jpg|webp))$/.test(tipo)) {
    avisoDeApariencia('Only PNG, JPEG and WebP pictures work as a background.', true);
    return false;
  }

  const topeDePeso = Number(topes.pesoDeFicheroBytes) || 0;
  if (topeDePeso && Number(fichero.size) > topeDePeso) {
    avisoDeApariencia(`That picture is too heavy (${Math.round(topeDePeso / (1024 * 1024))} MB at most).`, true);
    return false;
  }

  const bruto = await leerFicheroComoDataURL(fichero);
  if (turno !== turnoDeFoto) return false; // ya hay otra foto elegida después
  if (!bruto) {
    avisoDeApariencia('That picture could not be read.', true);
    return false;
  }

  const optimizada = await recomprimirImagenDeFondo(bruto);
  if (turno !== turnoDeFoto) return false;
  const sana = imagenSegura(optimizada || bruto);
  if (!sana) {
    avisoDeApariencia('That picture is too heavy to keep on this computer. Try a smaller one.', true);
    return false;
  }

  // Todo sano: la copia entra en el almacén y el fondo se pone en pantalla.
  const cupo = aparienciaEscribir(APARIENCIA.claves.imagen, sana);
  const topeDeCaracteres = Number(topes.caracteresDeImagen) || 0;
  if (!cupo || sana.length > topeDeCaracteres) {
    aparienciaQuitar(APARIENCIA.claves.imagen);
    avisoDeApariencia('That picture is too heavy to keep on this computer. Try a smaller one.', true);
    return false;
  }

  apariencia.imagen = sana;
  ultimaImagenGuardada = sana; // ya está escrita: guardarApariencia no la repite
  avisoDeApariencia('');
  elegirFondo('personal');
  return true;
}

function quitarFondoDePantalla() {
  apariencia.fondo = 'ninguno';
  apariencia.imagen = '';
  aparienciaQuitar(APARIENCIA.claves.imagen);
  aparienciaQuitar(APARIENCIA.claves.fondo);
  aplicarApariencia();
  guardarApariencia();
  avisoDeApariencia('');
  pintarControlesDeApariencia();
}

function restablecerApariencia() {
  const claves = APARIENCIA.claves;

  /*
   * Las teclas nuevas se borran todas (acento, fondo, imagen, velo y los temas
   * de modo del interruptor). `theme` es la del tema de toda la vida: en vez de
   * borrarla se vuelve a escribir con su valor de siempre, que es el formato que
   * ya sabía leer lo que estaba fuera de este bloque de apariencia.
   */
  Object.values(claves).forEach((clave) => {
    if (clave !== claves.tema) aparienciaQuitar(clave);
  });
  aparienciaEscribir(claves.tema, 'dark');

  apariencia.tema = 'dark';
  apariencia.acento = ACENTO_SIN_ACENTO;
  apariencia.fondo = 'ninguno';
  apariencia.imagen = '';
  apariencia.velo = (APARIENCIA.topes || {}).veloPorDefecto || 0.55;

  aplicarApariencia();
  actualizarInterruptorDeTema();
  avisoDeApariencia('Appearance restored to the default theme.');
  pintarControlesDeApariencia();
}

function initApariencia() {
  const boton = document.getElementById('appearance-btn');
  const modal = document.getElementById('appearance-modal');
  if (!boton || !modal) return;

  boton.addEventListener('click', () => {
    if (panelDeAparienciaAbierto()) cerrarPanelDeApariencia();
    else abrirPanelDeApariencia();
  });

  const cerrar = document.getElementById('appearance-modal-cerrar');
  if (cerrar) cerrar.addEventListener('click', cerrarPanelDeApariencia);

  const cancelarPulsacion = (e) => {
    // Escape dentro del diálogo: lo cierra y devuelve el foco al botón.
    if (e.key !== 'Escape' || !panelDeAparienciaAbierto()) return;
    e.preventDefault();
    cerrarPanelDeApariencia();
  };
  document.addEventListener('keydown', cancelarPulsacion);

  // `aria-modal="true"` obliga a que el Tab no se escape a la página de detrás.
  // Sin esta trampa, Tab desde el último control del panel aterrizaba en el
  // interruptor de tema de la cabecera (comprobado en Chrome real).
  trampaDeFoco(modal);

  const mandoDeVelo = document.getElementById('appearance-vela');
  if (mandoDeVelo) {
    mandoDeVelo.addEventListener('input', () => {
      const fuerza = Number(mandoDeVelo.value);
      if (!Number.isFinite(fuerza)) return;
      // La fuerza es lo que ve el usuario (de 10 en 10); lo guardado es la
      // opacidad del velo, que es su vuelta. Se resta en enteros antes de dividir
      // para no arrastrar colas de coma flotante (70 -> 30 -> 0.3).
      apariencia.velo = veloDeAjuste((100 - fuerza) / 100);
      aplicarApariencia();
      guardarApariencia();
      pintarMandoDeVelo();
    });
  }

  const campoDeFichero = document.getElementById('appearance-file');
  if (campoDeFichero) {
    campoDeFichero.addEventListener('change', (e) => {
      const fichero = e.target && e.target.files ? e.target.files[0] : null;
      void recibirFicheroDeFondo(fichero).then(() => {
        // El campo se vacía a sí mismo: volver a subir la MISMA foto sirve.
        if (e.target && typeof e.target.value === 'string') e.target.value = '';
      });
    });
  }

  const quitar = document.getElementById('appearance-quitar');
  if (quitar) quitar.addEventListener('click', quitarFondoDePantalla);

  const restablecer = document.getElementById('appearance-restablecer');
  if (restablecer) restablecer.addEventListener('click', restablecerApariencia);

  pintarControlesDeApariencia();
}

// ---------------------------------------------------------------- Bookmarks

function mostrarCargando() {
  const grid = document.getElementById('main-content-grid');
  if (grid && grid.childElementCount === 0) grid.replaceChildren(pintarVacio('Loading bookmarks…'));

  const lista = document.getElementById('recent-bookmarks');
  if (lista && lista.childElementCount === 0) lista.replaceChildren(pintarVacio('Loading…', 'li'));
}

function loadBookmarks() {
  if (!apiDisponible()) {
    console.warn('[Bookmarks Dashboard] chrome.bookmarks no disponible: mostrando datos de ejemplo.');
    cargarDatosDeEjemplo();
    return;
  }

  mostrarCargando();

  chrome.bookmarks.getTree((tree) => {
    const err = ultimoError();
    if (err || !Array.isArray(tree) || tree.length === 0) {
      console.error('[Bookmarks Dashboard] getTree:', err || 'árbol vacío');
      const grid = document.getElementById('main-content-grid');
      if (grid) grid.replaceChildren(pintarVacio('Could not read your bookmarks.'));
      return;
    }

    procesarArbol(tree[0]);
    // Colores de carpetas que ya no existen (p. ej. de una página cerrada).
    limpiezaInicialDeColores();
    updateStats();
    restaurarNavegacionGuardada();
    pintarNivelActual();
  });

  chrome.bookmarks.getRecent(RECIENTES_MAX, (recientes) => {
    const err = ultimoError();
    if (err) {
      console.error('[Bookmarks Dashboard] getRecent:', err);
      const lista = document.getElementById('recent-bookmarks');
      if (lista) lista.replaceChildren(pintarVacio('Could not load recent bookmarks.', 'li'));
      return;
    }
    renderRecent(recientes);
  });
}

/**
 * Refresca la vista que hay abierta sin sacar al usuario de donde está.
 *
 * No reutiliza loadBookmarks() a propósito: esa función siempre repinta el
 * panel raíz, así que dejaría la cuadrícula mostrando el resumen mientras el
 * título y el breadcrumb siguen diciendo que estamos dentro de una carpeta.
 */
function refrescarVistaActual() {
  if (!apiDisponible()) return;

  chrome.bookmarks.getTree((tree) => {
    const err = ultimoError();
    if (err || !Array.isArray(tree) || tree.length === 0) {
      console.error('[Bookmarks Dashboard] refresco getTree:', err || 'árbol vacío');
      return;
    }

    // procesarArbol() sólo actualiza el estado; todavía no repinta nada.
    procesarArbol(tree[0]);
    updateStats();

    // Si la carpeta abierta (o cualquiera de sus ancestros) se borró en otra
    // ventana, retrocede hasta una que siga viva. getChildren de un id muerto
    // devuelve un array vacío sin error, así que esta es la única forma fiable
    // de detectarlo. Funciona porque foldersMap llega fresco de procesarArbol():
    // los eventos que borran carpetas no hacen actualización dirigida.
    let huboBajas = false;
    while (estado.pila.length > 1) {
      const cima = estado.pila[estado.pila.length - 1];
      if (cima.id === null || estado.foldersMap.has(cima.id)) break;
      estado.pila = estado.pila.slice(0, -1);
      huboBajas = true;
    }
    if (huboBajas) estado.futuro = []; // esos niveles ya no existen

    // Sincroniza el título de la carpeta abierta (pudo haberse renombrado).
    const cima = estado.pila[estado.pila.length - 1];
    if (cima.id !== null) {
      const conocida = estado.foldersMap.get(cima.id);
      if (conocida) cima.title = conocida.title || '(untitled)';
    }

    pintarNivelActual({ silencioso: true });

    chrome.bookmarks.getRecent(RECIENTES_MAX, (recientes) => {
      if (ultimoError()) return;
      renderRecent(recientes || []);
    });
  });
}

/** Colapsa en una sola recarga una ráfaga de eventos de bookmarks. */
function programarRefresco() {
  clearTimeout(temporizadorActualizacion);
  temporizadorActualizacion = setTimeout(refrescarVistaActual, ACTUALIZACION_DEBOUNCE_MS);
}

/**
 * Repintado tras una actualización dirigida: NO relee el árbol.
 *
 * Lleva debounce aunque el estado ya esté corregido en memoria. Sin él, una
 * sincronización que crea cientos de marcadores dispara un getChildren y un
 * getRecent por cada uno.
 */
function programarRepintado() {
  clearTimeout(temporizadorRepintado);
  temporizadorRepintado = setTimeout(() => {
    temporizadorRepintado = null;
    pintarNivelActual({ silencioso: true });
  }, REPINTADO_DEBOUNCE_MS);

  // Los recientes van con su propio temporizador. Con uno compartido,
  // programarRepintadoNivel() cancelaba el refresco de la lista de recientes y
  // el panel se quedaba con datos viejos: un onChildrenReordered que llegaba
  // detrás de un onCreated se comía el getRecent.
  clearTimeout(temporizadorRecientes);
  temporizadorRecientes = setTimeout(() => {
    temporizadorRecientes = null;
    refrescarRecientes();
  }, REPINTADO_DEBOUNCE_MS);
}

/**
 * Igual que programarRepintado(), pero sólo repinta el nivel abierto.
 *
 * Lo usa onChildrenReordered: no cambia ningún total ni ningún título, sólo el
 * orden de los hijos. Un getChildren basta; un getTree entero sería gasto
 * innecesario. Antes este evento era un no-op y el reordenado manual no se
 * veía en el panel hasta que pasara otra cosa.
 */
function programarRepintadoNivel() {
  clearTimeout(temporizadorRepintado);
  temporizadorRepintado = setTimeout(() => {
    temporizadorRepintado = null;
    const cima = estado.pila[estado.pila.length - 1];
    if (cima.id === null) {
      pintarNivelRaiz();
    } else {
      cargarCarpeta(cima.id, { silencioso: true });
    }
  }, REPINTADO_DEBOUNCE_MS);
}

/*
 * ---------------------------------------------------------------------------
 * Actualizaciones dirigidas
 *
 * Cada manejador aplica al estado sólo lo que su evento demuestra, y devuelve
 * true si la vista puede repintarse sin releer el árbol. Devuelve false en
 * cuanto la payload no basta o el caso no es seguro: entonces alCambiar() cae
 * al refresco completo con getTree, que siempre es correcto.
 * ---------------------------------------------------------------------------
 */

/** onCreated(id, bookmark) */
function eventoCreado(bookmark) {
  if (!bookmark) return false;

  if (bookmark.url) {
    if (urlSegura(bookmark.url)) estado.totalBookmarks++;
    /*
     * El catálogo de URLs que ya hay en Chrome también se actualiza aquí: si
     * no, un marcador creado hace un rato seguiría apareciendo como "new" en
     * el importador y al importarlo se crearía otro ejemplar encima del que ya
     * existe.
     *
     * El catálogo es perezoso, así que el cambio se guarda como delta (por si
     * el catálogo todavía no se ha construido) y se aplica directamente si ya
     * estaba construido.
     */
    anotarCambioUrlChrome(bookmark.url, true);
  } else if (bookmark.id !== ID_RAIZ) {
    // Carpeta nueva. Se añade con recuentos cero; se corregirán cuando el
    // usuario navegue a ella (o con un refresco posterior).
    estado.totalFolders++;
    // El padre es el que lleva la relación en el árbol lateral. La raíz de
    // Chrome (id "0") no es una carpeta del usuario, así que cuelga del nivel
    // superior del árbol.
    const padreId =
      bookmark.parentId && bookmark.parentId !== ID_RAIZ ? bookmark.parentId : null;
    const carpeta = {
      id: bookmark.id,
      title: bookmark.title || '',
      count: 0,
      subfolders: 0,
      padreId,
    };
    estado.foldersList.push(carpeta);
    estado.foldersMap.set(carpeta.id, carpeta);
    // Carpeta nueva: la jerarquía del árbol lateral tiene que rehacerse.
    estado.foldersVersion++;
  }

  if (bookmark.parentId) {
    const parent = estado.foldersMap.get(bookmark.parentId);
    if (parent) {
      if (bookmark.url) {
        if (urlSegura(bookmark.url)) parent.count++;
      } else {
        parent.subfolders++;
      }
    }
  }
  return true;
}

/** onRemoved(id, removeInfo) */
function eventoEliminado(id, removeInfo) {
  if (!removeInfo || !removeInfo.node) return false;

  const nodo = removeInfo.node;

  /*
   * Borrar una carpeta borra también TODO su subárbol. Restar sólo la carpeta
   * dejaría los contadores inflados y, peor, sus descendentes seguirían en
   * foldersMap como fantasmas. Eso inutilizaría el while de
   * refrescarVistaActual(), que usa foldersMap justo para detectar carpetas
   * muertas. No se puede actualizar dirigido: se cae al refresco completo.
   */
  if (!nodo.url) return false;

  if (urlSegura(nodo.url)) {
    estado.totalBookmarks = Math.max(0, estado.totalBookmarks - 1);
    const parent = removeInfo.parentId ? estado.foldersMap.get(removeInfo.parentId) : null;
    if (parent) parent.count = Math.max(0, parent.count - 1);
  }

  /*
   * La URL deja de estar en Chrome: se quita del catálogo para que el
   * importador la vuelva a ofrecer. Si el marcador estaba duplicado, el
   * catálogo queda de menos; refrescar el árbol completo (getTree) es lo que
   * lo vuelve a reconstruir entero, que es el único camino fiable.
   */
  if (nodo.url) anotarCambioUrlChrome(nodo.url, false);
  return true;
}

/**
 * Anota un cambio en las URLs de Chrome (alta o baja de un marcador).
 *
 * El catálogo es perezoso: se guarda el cambio como delta y, si el catálogo
 * ya estaba construido, se aplica directamente. Así el importador nunca
 * ofrece como "nuevo" algo que ya está en Chrome, llegue el evento antes o
 * después de que el catálogo se construyera.
 */
function anotarCambioUrlChrome(url, presente) {
  if (typeof url !== 'string' || !url) return;
  const norm = normalizarUrl(url);
  if (!norm) return;

  estado.deltaUrlsChrome.set(norm, presente);
  if (estado.urlsChromeListo) {
    if (presente) estado.urlsChrome.add(norm);
    else estado.urlsChrome.delete(norm);
  }
}

/**
 * Catálogo de las URLs que ya hay en Chrome, listo para consultar.
 *
 * Se construye la PRIMERA VEZ que algo lo necesita (el importador) y a
 * partir de ahí se reutiliza. Antes se construía en cada arranque y en cada
 * refresco del árbol, normalizando un URL por marcador, para que casi nadie
 * lo llegara a mirar.
 *
 * El contenido es la foto del último árbol recorrido (`urlsChromeCrudas`) más
 * los cambios que hayan llegado por evento después (`deltaUrlsChrome`).
 */
function catalogoUrlsChrome() {
  if (estado.urlsChromeListo) return estado.urlsChrome;

  const set = new Set();
  for (const url of estado.urlsChromeCrudas) {
    const norm = normalizarUrl(url);
    if (norm) set.add(norm);
  }
  for (const [norm, presente] of estado.deltaUrlsChrome) {
    if (presente) set.add(norm);
    else set.delete(norm);
  }

  estado.urlsChrome = set;
  estado.urlsChromeListo = true;
  return set;
}

/** onChanged(id, changeInfo) */
function eventoCambiado(id, changeInfo) {
  if (!changeInfo) return false;

  // Sólo el cambio de título afecta a lo que se pinta: las URLs no cambian
  // ningún recuento, y el renombre no altera la estructura.
  if (typeof changeInfo.title !== 'string') return false;

  const carpeta = estado.foldersMap.get(id);
  if (carpeta) {
    carpeta.title = changeInfo.title;
    // El nombre ordena el árbol lateral: si cambia, hay que reordenar.
    estado.foldersVersion++;
    // Se sincronizan TODOS los niveles de la pila que apunten a esta carpeta,
    // no sólo la cima: la misma carpeta puede aparecer varias veces en su ruta.
    estado.pila.forEach((n) => {
      if (n.id === id) n.title = changeInfo.title || '(untitled)';
    });
  }
  // Sea carpeta o bookmark, el repintado de recientes traerá el título nuevo.
  return true;
}

/*
 * onMoved en árboles grandes: dirigido con UN get() en vez del árbol entero.
 *
 * moveInfo no dice si lo movido es carpeta o marcador, así que hace falta
 * clasificarlo (un get(id) frente a un getTree de miles de nodos). Devuelve
 * false si algo no cuadra y alCambiar() cae al refresco completo, que siempre
 * es correcto. Por debajo del umbral ni se intenta: ahí el refresco completo
 * es barato y es el camino probado.
 */
const UMBRAL_MOVIDO_DIRIGIDO = 3000;

async function eventoMovidoEnArbolGrande(id, moveInfo) {
  if (!moveInfo || !apiDisponible() || typeof chrome.bookmarks.get !== 'function') {
    return false;
  }

  let nodo = null;
  try {
    const crudo = await comoPromesa(() => chrome.bookmarks.get(id));
    nodo = Array.isArray(crudo) ? crudo[0] : crudo;
  } catch (_) {
    return false;
  }
  if (!nodo) return false;

  const vieja = moveInfo.oldParentId
    ? estado.foldersMap.get(String(moveInfo.oldParentId))
    : null;
  const nueva = moveInfo.parentId
    ? estado.foldersMap.get(String(moveInfo.parentId))
    : null;
  const mismaCarpeta = String(moveInfo.oldParentId) === String(moveInfo.parentId);
  let tocoContadores = false;

  if (nodo.url) {
    // Marcador: cambian los recuentos de hijos directos de ambas carpetas.
    if (!mismaCarpeta && urlSegura(nodo.url)) {
      if (vieja) {
        vieja.count = Math.max(0, (vieja.count || 0) - 1);
        tocoContadores = true;
      }
      if (nueva) {
        nueva.count = (nueva.count || 0) + 1;
        tocoContadores = true;
      }
    }
  } else {
    // Carpeta: cambian las subcarpetas de ambas y su padre en el árbol lateral.
    if (!mismaCarpeta) {
      if (vieja) {
        vieja.subfolders = Math.max(0, (vieja.subfolders || 0) - 1);
        tocoContadores = true;
      }
      if (nueva) {
        nueva.subfolders = (nueva.subfolders || 0) + 1;
        tocoContadores = true;
      }
    }
    const movida = estado.foldersMap.get(String(id));
    if (movida) {
      movida.padreId =
        moveInfo.parentId && moveInfo.parentId !== ID_RAIZ ? moveInfo.parentId : null;
      estado.foldersVersion++;
      tocoContadores = true;
    }
  }

  if (tocoContadores) pintarArbolCarpetas();

  const cima = estado.pila[estado.pila.length - 1];
  if (
    cima &&
    (String(cima.id) === String(moveInfo.oldParentId) ||
      String(cima.id) === String(moveInfo.parentId))
  ) {
    programarRepintadoNivel();
  }
  return true;
}

/** Repide getRecent y repinta. */
function refrescarRecientes() {
  chrome.bookmarks.getRecent(RECIENTES_MAX, (recientes) => {
    if (ultimoError()) return;
    renderRecent(recientes || []);
  });
}

/**
 * Punto de entrada para los eventos de bookmarks.
 *
 * Siempre invalida la copia de contenido pintada, incluso cuando el repintado
 * se difiere: así "mostrar más" nunca amplía sobre datos que ya cambiaron.
 */
function alCambiar(evento, ...args) {
  if (importando || importandoPropio) return;

  versionContenido++;

  switch (evento) {
    case 'onCreated':
      if (eventoCreado(args[1])) {
        programarRepintado();
        return;
      }
      break;

    case 'onRemoved':
      if (eventoEliminado(args[0], args[1])) {
        programarRepintado();
        return;
      }
      break;

    case 'onChanged':
      if (eventoCambiado(args[0], args[1])) {
        programarRepintado();
        return;
      }
      break;

    case 'onChildrenReordered':
      programarRepintadoNivel();
      return;

    case 'onMoved':
      if (estado.totalBookmarks > UMBRAL_MOVIDO_DIRIGIDO) {
        void eventoMovidoEnArbolGrande(args[0], args[1]).then((hecho) => {
          if (!hecho) programarRefresco();
        });
        return;
      }
      // moveInfo no incluye el nodo movido: sin el camino dirigido de arriba
      // se cae al refresco completo, que siempre es correcto.
      break;
  }

  // Sin actualización dirigida fiable (o evento no soportado): refresco completo.
  programarRefresco();
}

/**
 * Mantiene el panel al día sin recargar la página.
 *
 * Sin esto, cualquier cambio hecho en otra ventana (o en el gestor de
 * marcadores) sólo se ve al reabrir la pestaña nueva.
 */
function initEscuchaBookmarks() {
  if (!apiDisponible()) return;

  ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered'].forEach((evento) => {
    const fuente = chrome.bookmarks[evento];
    if (fuente && typeof fuente.addListener === 'function') fuente.addListener((...args) => alCambiar(evento, ...args));
  });

  // Importar un HTML con cientos de marcadores dispara un evento por cada uno:
  // mientras dura la importación se descartan, y al terminar se refresca una vez.
  if (chrome.bookmarks.onImportBegan) {
    chrome.bookmarks.onImportBegan.addListener(() => {
      importando = true;
      clearTimeout(temporizadorActualizacion);
      clearTimeout(temporizadorRepintado);
      clearTimeout(temporizadorRecientes);

      // Watchdog: si onImportEnded no llega (importación cancelada o fallida),
      // importando se quedaría en true y el panel congelado para siempre.
      clearTimeout(temporizadorImportacion);
      temporizadorImportacion = setTimeout(() => {
        temporizadorImportacion = null;
        importando = false;
        programarRefresco();
      }, IMPORTAR_TIMEOUT_MS);
    });
  }
  if (chrome.bookmarks.onImportEnded) {
    chrome.bookmarks.onImportEnded.addListener(() => {
      clearTimeout(temporizadorImportacion);
      temporizadorImportacion = null;
      importando = false;
      programarRefresco();
    });
  }
}

/**
 * Fija la lista de carpetas y deriva el índice id -> carpeta.
 *
 * Existe para que carpetas y mapa se construyan SIEMPRE juntos y en un solo
 * sitio. El modo demo escribía foldersList a mano y dejaba el mapa vacío, así
 * que cualquier consulta de recuento caía al "?" en lugar del número real.
 */
function fijarCarpetas(lista) {
  estado.foldersList = lista;
  estado.foldersMap = new Map();
  for (const carpeta of lista) estado.foldersMap.set(carpeta.id, carpeta);
  // La lista cambió: la jerarquía cacheada ya no vale.
  estado.foldersVersion++;
}

/** Recorre el árbol acumulando totales y la lista de carpetas. */
/*
 * Snapshot del último árbol leído (getTree), reutilizable mientras no haya
 * eventos que lo invaliden: `versionContenido` sube en cada evento de
 * bookmarks (alCambiar), y los cambios propios también disparan esos eventos.
 * Con él, búsquedas y exploradores no chaplean el árbol entero a Chrome en
 * cada uso. Lo que necesita frescura absoluta (idsDeMarcadoresVivos, que
 * decide qué se puede borrar) sigue pidiendo el árbol nuevo.
 */
let ultimoArbolRaiz = null;
let ultimoArbolVersion = -1;
let indiceMarcadoresCache = null;
let indiceMarcadoresVersion = -1;

function snapshotArbolVigente() {
  return ultimoArbolRaiz && ultimoArbolVersion === versionContenido
    ? ultimoArbolRaiz
    : null;
}

/** Lista plana con título/URL ya normalizados, cacheada por versión del árbol. */
function indiceMarcadores() {
  const raiz = snapshotArbolVigente();
  if (!raiz) return null;
  if (indiceMarcadoresCache && indiceMarcadoresVersion === versionContenido) {
    return indiceMarcadoresCache;
  }
  indiceMarcadoresCache = marcadoresDelArbol(raiz).map((bm) => ({
    ...bm,
    tituloNorm: sinAcentos(bm.title || ''),
    urlNorm: sinAcentos(bm.url || ''),
  }));
  indiceMarcadoresVersion = versionContenido;
  return indiceMarcadoresCache;
}

/** Índice normalizado, leyéndose el árbol (cacheado) si aún no lo hay. */
async function asegurarIndiceMarcadores() {
  const enCache = indiceMarcadores();
  if (enCache) return enCache;
  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!arbol || !arbol[0]) return null;
  return indiceMarcadores();
}

function procesarArbol(raiz) {
  estado.totalBookmarks = 0;
  estado.totalFolders = 0;
  estado.urlsChromeCrudas = [];
  estado.urlsChrome = new Set();
  estado.urlsChromeListo = false;
  estado.deltaUrlsChrome = new Map();
  fijarCarpetas([]);
  if (!raiz) return;

  // El snapshot queda guardado antes de recorrer: es el árbol tal cual llegó.
  ultimoArbolRaiz = raiz;
  ultimoArbolVersion = versionContenido;

  /*
   * La raíz de getTree() se salta ESTRUCTURALMENTE: se recorren sólo sus hijos.
   * Así ningún detalle de implementación de Chrome (el id "0") puede colar la
   * raíz como carpeta ni perderse ninguna.
   */
  const hijos = Array.isArray(raiz.children) ? raiz.children : [];
  // Ojo: forEach pasa (valor, indice, array). Con Arrow para que el segundo
  // argumento no acabe siendo el índice en lugar del padre.
  hijos.forEach((hijo) => recorrerNodo(hijo, null));
}

/**
 * Recorre el árbol y acumula totales, lista plana y relación padre-hijo.
 *
 * `padreId` es el id de la carpeta que contiene a ésta (null si cuelga de la
 * raíz). Con esa información el árbol de la columna lateral se puede
 * reconstruir desde `foldersList` sin volver a pedir getTree().
 */
function recorrerNodo(nodo, padreId = null) {
  if (!nodo) return;

  // Sin `children` es un bookmark; con `children` es una carpeta.
  // Sólo cuentan los marcadores mostrables, para que el total coincida con lo que
  // se ve en las carpetas (los bookmarklets javascript: quedan fuera).
  if (!Array.isArray(nodo.children)) {
    if (urlSegura(nodo.url)) estado.totalBookmarks++;
    /*
     * Se apuntan también los que no son "mostrables" (javascript:, file:):
     * para la deduplicación da igual, y así no se cuela ningún duplicado.
     *
     * Se guarda la URL CRUDA, sin normalizar: normalizar aquí costaba un
     * `new URL()` por marcador en cada arranque, y el catálogo normalizado
     * sólo hace falta si el usuario abre el importador.
     */
    if (nodo.url) estado.urlsChromeCrudas.push(nodo.url);
    return;
  }

  // Se listan todas las carpetas del usuario, se llamen como se llamen.
  //
  // El criterio NO puede ser `nodo.title`: una carpeta creada sin nombre llega
  // con title === '' y quedaría fuera de la lista, con sus marcadores contados
  // pero inaccesibles.
  //
  // Los hijos directos se cuentan aquí mismo, en la misma pasada. La
  // discriminación es por `url` (las carpetas nunca tienen `url`), no por
  // `Array.isArray(hijo.children)`: getChildren() no rellena ese campo y una
  // carpeta se clasificaría mal.
  let count = 0;
  let subfolders = 0;
  for (const hijo of nodo.children) {
    if (!hijo) continue;
    if (hijo.url) {
      if (urlSegura(hijo.url)) count++;
    } else {
      subfolders++;
    }
  }

  estado.totalFolders++;
  const carpeta = { id: nodo.id, title: nodo.title, count, subfolders, padreId };
  estado.foldersList.push(carpeta);
  estado.foldersMap.set(carpeta.id, carpeta);

  nodo.children.forEach((hijo) => recorrerNodo(hijo, nodo.id));
}

/**
 * Ordena texto como lo haría `localeCompare(x, 'en', { sensitivity: 'base' })`,
 * pero sin crear un `Intl.Collator` nuevo en cada comparación.
 *
 * `localeCompare` está definida por la especificación como
 * `new Intl.Collator(locales, options).compare`, así que el resultado es
 * EXACTAMENTE el mismo; lo que cambia es que el Collator se construye una vez
 * y se reutiliza. Medido con 5 000 carpetas: 112 ms con `localeCompare` frente
 * a 3,4 ms con el Collator cacheado, y el orden resultante es idéntico.
 */
const COLADOR = new Intl.Collator('en', { sensitivity: 'base' });

/** Ordena texto como `localeCompare(x, 'en', { sensitivity: 'base' })`. */
function compararTexto(a, b) {
  return COLADOR.compare(String(a || ''), String(b || ''));
}

/** Orden de las carpetas en la vista raíz: más contenido primero, luego alfabético. */
function compararCarpetas(a, b) {
  const porConteo = b.count - a.count;
  if (porConteo !== 0) return porConteo;
  return compararTexto(a.title, b.title);
}

function updateStats() {
  // Se anima desde el valor mostrado, no desde 0: así un refresco por cambio de
  // marcadores no hace saltar el contador a cero cada vez.
  const actual = (id) => Number(document.getElementById(id)?.textContent) || 0;
  animateValue('total-bookmarks', actual('total-bookmarks'), estado.totalBookmarks, 1000);
  animateValue('total-folders', actual('total-folders'), estado.totalFolders, 800);

  // Anuncio para lectores de pantalla. Se hace aquí y no con aria-live sobre el
  // número porque la animación escribiría cada valor intermedio.
  anunciar('total-bookmarks-live', `Total bookmarks: ${estado.totalBookmarks}`);
  anunciar('total-folders-live', `Folders: ${estado.totalFolders}`);
}

/** Escribe un texto en una región viva, si existe. */
function anunciar(id, texto) {
  const region = document.getElementById(id);
  if (region) region.textContent = texto;
}

/**
 * getRecent no documenta el orden de sus resultados. Se ordena explícitamente
 * por dateAdded descendente para que el panel sea determinista entre versiones
 * de Chrome en lugar de depender de un detalle no garantizado.
 */
function ordenarRecientes(recientes) {
  return [...(recientes || [])].sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0));
}

function renderRecent(recientes) {
  const lista = document.getElementById('recent-bookmarks');
  if (!lista) return;

  const validos = ordenarRecientes(recientes).filter((bm) => urlSegura(bm.url));
  lista.replaceChildren();

  if (validos.length === 0) {
    lista.appendChild(pintarVacio('No recent bookmarks.', 'li'));
    return;
  }

  validos.forEach((bm) => {
    const li = document.createElement('li');
    li.appendChild(crearIcono(bm.url, 16, 'favicon'));

    const a = document.createElement('a');
    a.href = bm.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = bm.url;
    a.textContent = tituloLegible(bm.url, bm.title);
    a.addEventListener('click', (e) => abrirMarcadorConPreferencia(e, bm.url, bm.title));
    a.addEventListener('auxclick', (e) => {
      if (e.button === 1) registrarUso(bm.url, bm.title);
    });
    reforzarApertura(a, bm.url);
    li.appendChild(a);

    // Clic en el relleno de la fila (el enlace ya se encarga de sí mismo).
    li.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      abrirUrl(bm.url, !(e.ctrlKey || e.metaKey));
    });

    lista.appendChild(li);
  });
}

// ---------------------------------------------------- Paginación de un nivel

/**
 * Crea el aviso de renderizado parcial y su botón.
 *
 * Se crean UNA vez por nivel. Ampliar sólo los actualiza y los mueve al final
 * de la rejilla, así que el botón nunca se destruye: el foco de teclado que
 * hubiera sobre él sobrevive al repintado (antes se recreaba y el foco caía al
 * body).
 */
function crearAviso() {
  const aviso = document.createElement('div');
  aviso.className = 'grid-truncation';

  const texto = crearElemento('span', 'grid-truncation-text', '');

  const mas = document.createElement('button');
  mas.type = 'button';
  mas.className = 'load-more-button';
  mas.textContent = 'Show more';
  mas.setAttribute('data-nodo-id', 'mas');
  mas.setAttribute('data-nodo-rol', 'mas');
  mas.addEventListener('click', ampliar);

  aviso.appendChild(texto);
  aviso.appendChild(mas);

  nivel.aviso = aviso;
  nivel.avisoTexto = texto;
  nivel.avisoBoton = mas;
  nivel.observer = null;
  return aviso;
}

/**
 * Refresca el texto y la etiqueta del botón.
 *
 * `siguiente` es el número REAL de elementos que añadirá el próximo tramo, para
 * que la etiqueta no mienta (antes mostraba siempre PAGINA_CARPETAS, incluso en
 * el contenido de una carpeta, donde la página es otra).
 */
function actualizarAviso(mostrados, total, siguiente) {
  if (!nivel.aviso) return;

  if (mostrados >= total) {
    nivel.aviso.classList.add('is-hidden');
    desarmarObserver();
    return;
  }

  nivel.aviso.classList.remove('is-hidden');
  nivel.avisoTexto.textContent =
    `Showing ${mostrados} of ${total}. Large lists are paginated to keep the dashboard responsive.`;
  nivel.avisoBoton.textContent = siguiente > 0 ? `Show ${siguiente} more` : 'Show more';
  armarObserver();
}

function desarmarObserver() {
  if (nivel.observer) {
    nivel.observer.disconnect();
    nivel.observer = null;
  }
  // El re-observado pendiente pertenece al botón anterior. Si no se cancela, su
  // callback puede llegar cuando ya estamos en otro nivel y desconectar el
  // observer de ese nivel.
  if (temporizadorReobservacion !== null) {
    clearTimeout(temporizadorReobservacion);
    temporizadorReobservacion = null;
  }
}

/**
 * Auto-carga cuando el botón entra en el viewport.
 *
 * Dos protecciones, porque el botón se re-arma solo tras cada ampliación y sin
 * ellas la lista se recorría entera de golpe en frames consecutivos —justo el
 * bloqueo del hilo principal que la paginación existe para evitar—:
 *
 *  1. Como máximo una carga cada AUTO_CARGA_MIN_MS.
 *  2. Si aún estamos dentro de la ventana, no dispara pero no pierde la
 *     auto-carga: re-observa pasado el tiempo restante.
 */
function armarObserver() {
  if (!nivel.avisoBoton || !('IntersectionObserver' in window)) return;
  if (nivel.observer) return; // ya armado sobre el mismo botón

  const boton = nivel.avisoBoton;
  nivel.observer = new IntersectionObserver(
    (entries) => {
      if (!entries[0].isIntersecting) return;

      const ahora = Date.now();
      if (ahora - nivel.ultimaCargaAuto < AUTO_CARGA_MIN_MS) {
        // Dentro de la ventana mínima: no se dispara, pero tampoco se pierde la
        // auto-carga. Se re-observa pasado el tiempo restante (re-observar
        // fuerza un callback nuevo con el estado actual).
        const restante = AUTO_CARGA_MIN_MS - (ahora - nivel.ultimaCargaAuto);
        if (temporizadorReobservacion !== null) clearTimeout(temporizadorReobservacion);
        temporizadorReobservacion = setTimeout(() => {
          temporizadorReobservacion = null;
          desarmarObserver();
          armarObserver();
        }, restante);
        return;
      }

      desarmarObserver();
      nivel.ultimaCargaAuto = ahora;
      boton.click();
    },
    { rootMargin: '100px' }
  );
  nivel.observer.observe(boton);
}

/** Clic en "mostrar más" (o auto-carga del observer). */
function ampliar() {
  const grid = document.getElementById('main-content-grid');
  if (!grid || !nivel.aviso) return;
  // El aviso puede haberse quedado atrás si la rejilla se vació (p. ej. al
  // navegar a otra carpeta): sin esto, insertBefore() lanzaría NotFoundError.
  if (!grid.contains(nivel.aviso)) return;

  /*
   * El contenido de esta carpeta cambió desde que se pintó: ampliar sobre el
   * array viejo mostraría elementos que ya no existen y omitiría los nuevos.
   * Se relee en vez de rebajar.
   *
   * En la raíz lo mismo: la lista de carpetas pudo cambiar por un alta o una baja
   * desde otra ventana, y ampliar sobre el array viejo mostraría de más.
   */
  if (nivel.version !== versionContenido) {
    if (nivel.tipo === 'carpeta') {
      cargarCarpeta(nivel.folderId, { silencioso: true });
    } else {
      pintarNivelRaiz();
    }
    return;
  }

  ampliarNivel(grid);
}

/**
 * Número REAL de elementos que añadirá el PRÓXIMO tramo.
 *
 * Se calcula después de haber actualizado los contadores, no con lo que se acaba
 * de pintar. Es la misma información que usa la etiqueta del botón, así que
 * viene de aquí en lugar de repetir la aritmética.
 */
function siguienteTramo() {
  if (nivel.tipo === 'raiz') {
    const hasta = Math.min(nivel.carpetasPintadas + PAGINA_CARPETAS, nivel.carpetas.length);
    return hasta - nivel.carpetasPintadas;
  }
  const hastaSub = Math.min(nivel.subcarpetasPintadas + PAGINA_SUBCARPETAS, nivel.subcarpetas.length);
  const hastaBm = Math.min(nivel.bookmarksPintados + PAGINA_BOOKMARKS, nivel.bookmarks.length);
  return hastaSub - nivel.subcarpetasPintadas + (hastaBm - nivel.bookmarksPintados);
}

/**
 * Añade UN tramo de elementos delante del aviso.
 *
 * Inserta sólo nodos nuevos: no recrea lo ya pintado. Repintar todo en cada
 * "mostrar más" era O(n²) —diez pulsaciones en una carpeta de 2000 elementos
 * significaban diez repintados crecientes.
 */
function ampliarNivel(grid) {
  if (!grid || !nivel.aviso) return;
  // El aviso tiene que seguir siendo hijo de la rejilla: insertBefore() lanza
  // NotFoundError si la referencia ya no está en ella.
  if (!grid.contains(nivel.aviso)) return;

  let total;
  let mostrados;

  if (nivel.tipo === 'raiz') {
    const desde = nivel.carpetasPintadas;
    const hasta = Math.min(desde + PAGINA_CARPETAS, nivel.carpetas.length);
    for (let i = desde; i < hasta; i++) {
      grid.insertBefore(crearTarjetaCarpeta(nivel.carpetas[i]), nivel.aviso);
    }
    nivel.carpetasPintadas = hasta;
    total = nivel.carpetas.length;
    mostrados = hasta;
  } else {
    const desdeSub = nivel.subcarpetasPintadas;
    const hastaSub = Math.min(desdeSub + PAGINA_SUBCARPETAS, nivel.subcarpetas.length);
    for (let i = desdeSub; i < hastaSub; i++) {
      grid.insertBefore(crearTarjetaSubcarpeta(nivel.subcarpetas[i]), nivel.aviso);
    }
    nivel.subcarpetasPintadas = hastaSub;

    const desdeBm = nivel.bookmarksPintados;
    const hastaBm = Math.min(desdeBm + PAGINA_BOOKMARKS, nivel.bookmarks.length);
    for (let i = desdeBm; i < hastaBm; i++) {
      const card = crearTarjetaBookmark(nivel.bookmarks[i]);
      if (card) grid.insertBefore(card, nivel.aviso);
    }
    nivel.bookmarksPintados = hastaBm;

    total = nivel.subcarpetas.length + nivel.bookmarks.length;
    mostrados = hastaSub + hastaBm;
  }

  actualizarAviso(mostrados, total, siguienteTramo());
}

/** Pinta el nivel raíz (resumen de carpetas). */
function pintarNivelRaiz() {
  const grid = document.getElementById('main-content-grid');
  if (!grid) return;

  desarmarObserver();

  // Si ya estábamos en la raíz, se respeta cuántas carpetas tenía desplegadas
  // el usuario: un refresco por un cambio en otra ventana no debe cerrarle la
  // lista en la cara.
  const previasDeNav =
    navegacionPrevista && navegacionPrevista.tipo === 'raiz' ? navegacionPrevista.carpetas : 0;
  const previas = Math.max(nivel.tipo === 'raiz' ? nivel.carpetasPintadas : 0, previasDeNav);

  /*
   * El repintado destruye las tarjetas: si el foco estaba en una (o en "Show
   * more"), hay que devolverlo a la equivalente. El árbol lateral ya lo hacía;
   * la rejilla no, y un evento de otra ventana mandaba el foco a <body>.
   */
  const foco = recordarFocoArbol(grid);

  nivel.tipo = 'raiz';
  nivel.folderId = null;
  nivel.version = versionContenido;
  asegurarAmbitoDeSeleccion();
  sincronizarBarraDeSeleccion();
  sincronizarFilaDeColor();
  refrescarAccesosRapidos();
  nivel.carpetas = aplicarOrdenYFiltroARaiz([...estado.foldersList]);
  nivel.carpetasPintadas = 0;
  nivel.subcarpetas = [];
  nivel.bookmarks = [];
  nivel.subcarpetasPintadas = 0;
  nivel.bookmarksPintados = 0;

  sincronizarControlesDeVista();
  grid.replaceChildren();

  if (nivel.carpetas.length === 0) {
    const vacioPorFiltro = estado.foldersList.length > 0 && estadoVista.raiz.filtro !== 'todos';
    grid.appendChild(
      pintarVacio(
        vacioPorFiltro
          ? 'No folders match this filter.'
          : 'You do not have any bookmark folders yet.'
      )
    );
    nivel.aviso = null;
    nivel.avisoTexto = null;
    nivel.avisoBoton = null;
    restaurarFocoArbol(grid, foco);
    sincronizarBarraDeSeleccion();
    consumirNavegacionPrevista('raiz', null);
    guardarNavegacion();
    return;
  }

  grid.appendChild(crearAviso());

  if (previas > 0) {
    let progreso = true;
    while (nivel.carpetasPintadas < previas && progreso) {
      const antes = nivel.carpetasPintadas;
      ampliarNivel(grid);
      progreso = nivel.carpetasPintadas > antes;
    }
  } else {
    ampliarNivel(grid);
  }

  restaurarFocoArbol(grid, foco);
  sincronizarBarraDeSeleccion();
  consumirNavegacionPrevista('raiz', null);
  guardarNavegacion();
}

/** Pinta el contenido de una carpeta. */
function pintarContenidoCarpeta(folderId, children) {
  const grid = document.getElementById('main-content-grid');
  if (!grid) return;

  desarmarObserver();

  // Se conserva cuántos elementos tenía desplegados el usuario si se repinta el
  // mismo nivel (refresco por eventos), por la misma razón que en la raíz.
  const mismoNivel = nivel.tipo === 'carpeta' && nivel.folderId === folderId;
  const navDelNivel =
    navegacionPrevista &&
    navegacionPrevista.tipo === 'carpeta' &&
    String(navegacionPrevista.folderId) === String(folderId)
      ? navegacionPrevista
      : null;
  const previasSub = Math.max(
    mismoNivel ? nivel.subcarpetasPintadas : 0,
    navDelNivel ? navDelNivel.subcarpetas : 0
  );
  const previasBm = Math.max(
    mismoNivel ? nivel.bookmarksPintados : 0,
    navDelNivel ? navDelNivel.bookmarks : 0
  );

  // Foco en una tarjeta de esta carpeta: se recupera tras el repintado.
  const foco = recordarFocoArbol(grid);

  const lista = Array.isArray(children) ? children : [];

  // Subcarpetas primero, luego los bookmarks.
  // Las carpetas se identifican porque NO tienen `url` (getChildren no rellena `children`).
  nivel.tipo = 'carpeta';
  nivel.folderId = folderId;
  nivel.version = versionContenido;
  asegurarAmbitoDeSeleccion();
  sincronizarBarraDeSeleccion();
  sincronizarFilaDeColor();
  refrescarAccesosRapidos();
  const subcarpetasCrudas = lista.filter((item) => item && !item.url);
  const marcadoresCrudos = lista.filter((item) => urlSegura(item.url));
  const vistas = aplicarOrdenYFiltroACarpeta(subcarpetasCrudas, marcadoresCrudos);
  nivel.subcarpetas = vistas.subcarpetas;
  nivel.bookmarks = vistas.marcadores;
  nivel.subcarpetasPintadas = 0;
  nivel.bookmarksPintados = 0;
  nivel.carpetas = [];
  nivel.carpetasPintadas = 0;

  sincronizarControlesDeVista();
  grid.replaceChildren();

  if (nivel.subcarpetas.length + nivel.bookmarks.length === 0) {
    // Se distingue "carpeta vacía" de "carpeta con sólo elementos no mostrables"
    // (marcadores con protocolo fuera de la lista blanca) y de "el filtro no deja nada".
    const vacioPorFiltro = lista.length > 0 && estadoVista.carpeta.filtro !== 'todos';
    grid.appendChild(
      pintarVacio(
        vacioPorFiltro
          ? 'No bookmarks match this filter.'
          : lista.length === 0
            ? 'This folder is empty.'
            : 'This folder has no displayable items.'
      )
    );
    nivel.aviso = null;
    nivel.avisoTexto = null;
    nivel.avisoBoton = null;
    restaurarFocoArbol(grid, foco);
    sincronizarBarraDeSeleccion();
    consumirNavegacionPrevista('carpeta', folderId);
    guardarNavegacion();
    return;
  }

  grid.appendChild(crearAviso());

  if (previasSub > 0 || previasBm > 0) {
    let progreso = true;
    while (
      (nivel.subcarpetasPintadas < previasSub || nivel.bookmarksPintados < previasBm) &&
      progreso
    ) {
      const antes = nivel.subcarpetasPintadas + nivel.bookmarksPintados;
      ampliarNivel(grid);
      progreso = nivel.subcarpetasPintadas + nivel.bookmarksPintados > antes;
    }
  } else {
    ampliarNivel(grid);
  }

  restaurarFocoArbol(grid, foco);
  sincronizarBarraDeSeleccion();
  consumirNavegacionPrevista('carpeta', folderId);
  guardarNavegacion();
}

function describirContenido(carpeta) {
  const partes = [];
  if (carpeta.count > 0) partes.push(carpeta.count === 1 ? '1 bookmark' : `${carpeta.count} bookmarks`);
  if (carpeta.subfolders > 0) {
    partes.push(carpeta.subfolders === 1 ? '1 subfolder' : `${carpeta.subfolders} subfolders`);
  }
  return partes.length ? partes.join(' · ') : 'empty';
}

function crearTarjetaCarpeta(carpeta) {
  const titulo = tituloMostrable(carpeta.title);
  const tieneConteo = Number.isFinite(carpeta.count);
  const subcarpetas = Number.isFinite(carpeta.subfolders) ? carpeta.subfolders : 0;

  // <button> en lugar de <div onclick>: enfocable y activable con teclado.
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'folder-card';
  card.setAttribute('aria-label', `Open folder ${titulo}`);
  // Para devolver el foco a la misma tarjeta tras un repintado (ver
  // recordarFocoArbol/restaurarFocoArbol). El árbol lateral usa las mismas
  // marcas, pero cada contenedor busca dentro de sí mismo.
  card.setAttribute('data-nodo-id', 'carpeta:' + carpeta.id);
  card.setAttribute('data-nodo-rol', 'carpeta');
  card.setAttribute('data-carpeta-id', String(carpeta.id));
  const colorDeLaCarpeta = colorDeCarpeta(carpeta.id);
  if (colorDeLaCarpeta) card.setAttribute('data-color', colorDeLaCarpeta);

  const nombre = crearElemento('span', 'folder-name');
  nombre.appendChild(iconoCarpeta(16));
  nombre.appendChild(crearElemento('span', 'folder-name-text', titulo));

  card.appendChild(nombre);
  card.appendChild(crearElemento('span', 'folder-count', tieneConteo ? carpeta.count : '?'));

  const meta = tieneConteo
    ? describirContenido({ count: carpeta.count, subfolders: subcarpetas })
    : 'open to view contents';
  card.appendChild(crearElemento('span', 'folder-meta', meta));

  card.addEventListener('click', () => abrirCarpeta(carpeta.id, titulo));
  prepararDestinoDeArrastre(card, String(carpeta.id));
  prepararArrastreDeCarpeta(card, carpeta.id, titulo);
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Delete') return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // En modo selección manda la barra: el Delete del documento borra lo
    // marcado, y sin este guard la carpeta saldría borrada también.
    if (estadoSeleccion.activo) return;
    e.preventDefault();
    void borrarCarpetaConUndo(carpeta.id);
  });
  return card;
}

/**
 * Tarjeta de una subcarpeta dentro de una carpeta abierta.
 *
 * El recuento real vive en estado.foldersMap (construido desde getTree). Si no
 * hay dato fiable se muestra "?" en vez de un 0 engañoso.
 */
function crearTarjetaSubcarpeta(item) {
  const conocida = estado.foldersMap.get(item.id);
  return crearTarjetaCarpeta(
    conocida || { id: item.id, title: item.title, count: null, subfolders: null }
  );
}

/**
 * Texto que se enseña en la cabecera del panel y en el breadcrumb. Una carpeta
 * creada sin nombre llega con `title === ''`: sin este apoyo la cabecera se
 * queda vacía y no se sabe en qué carpeta se está mirando.
 */
function tituloMostrable(title) {
  return title || '(untitled)';
}

function abrirCarpeta(id, title) {
  estado.pila = [...estado.pila, { id, title }];
  estado.futuro = []; // rama nueva: no hay nada a lo que ir "adelante"
  pintarNivelActual();
}

function volverNivel() {
  if (estado.pila.length <= 1) return; // ya en la raíz
  estado.futuro = [...estado.futuro, estado.pila[estado.pila.length - 1]];
  estado.pila = estado.pila.slice(0, -1);
  pintarNivelActual();
}

/** "Adelante": deshace el último "atrás". */
function avanzarNivel() {
  if (estado.futuro.length === 0) return;
  estado.pila = [...estado.pila, estado.futuro[estado.futuro.length - 1]];
  estado.futuro = estado.futuro.slice(0, -1);
  pintarNivelActual();
}

function irANivel(indice) {
  if (indice < 0 || indice >= estado.pila.length) return;
  // Saltar por el breadcrumb abre otra rama: el "adelante" pierde sentido.
  estado.pila = estado.pila.slice(0, indice + 1);
  estado.futuro = [];
  pintarNivelActual();
}

function pintarNivelActual({ silencioso = false } = {}) {
  const actual = estado.pila[estado.pila.length - 1];

  // La columna lateral acompaña a la navegación: se repinta para marcar la
  // carpeta abierta y desplegar su camino.
  pintarArbolCarpetas();

  const titulo = document.getElementById('main-panel-title');
  if (titulo) titulo.textContent = tituloMostrable(actual.title);

  const botonVolver = document.getElementById('back-to-folders');
  if (botonVolver) botonVolver.classList.toggle('is-hidden', estado.pila.length < 2);

  pintarBreadcrumb();

  if (actual.id === null) {
    tokenCarpeta++; // invalida cualquier getChildren en vuelo
    pintarNivelRaiz();
  } else {
    cargarCarpeta(actual.id, { silencioso });
  }
}

function pintarBreadcrumb() {
  const cont = document.getElementById('breadcrumb');
  if (!cont) return;

  cont.replaceChildren();
  if (estado.pila.length < 2) return;

  estado.pila.forEach((nivelItem, i) => {
    if (i > 0) cont.appendChild(crearElemento('span', 'breadcrumb-sep', '/'));

    const esActual = i === estado.pila.length - 1;
    const btn = crearElemento(
      'button',
      'breadcrumb-item',
      tituloMostrable(nivelItem.title)
    );
    btn.type = 'button';

    if (esActual) {
      btn.classList.add('is-current');
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.addEventListener('click', () => irANivel(i));
    }

    cont.appendChild(btn);
  });
}

function cargarCarpeta(folderId, { silencioso = false } = {}) {
  const token = ++tokenCarpeta;
  const grid = document.getElementById('main-content-grid');
  // En un refresco se mantiene lo pintado hasta que llegue el dato nuevo.
  if (grid && !silencioso) {
    // La rejilla se vacía, así que el aviso y su observer quedan sin sentido:
    // hay que soltarlos ANTES de reemplazar el contenido.
    //
    // Si no se sueltan, el observer puede disparar sobre un botón que ya no está
    // en el DOM y "mostrar más" acabaría haciendo insertBefore() con un nodo que
    // ya no es hijo de la rejilla (lanza NotFoundError). Además, el aviso
    // huérfano haría que actualizarAviso escribiera en un elemento invisible.
    desarmarObserver();
    nivel.aviso = null;
    nivel.avisoTexto = null;
    nivel.avisoBoton = null;
    grid.replaceChildren(pintarVacio('Loading…'));
  }

  if (!apiDisponible()) {
    pintarContenidoCarpeta(folderId, datosDeEjemploDeCarpeta());
    return;
  }

  chrome.bookmarks.getChildren(folderId, (children) => {
    // Respuesta obsoleta: el usuario ya navegó a otra parte (o llegó un refresco).
    if (token !== tokenCarpeta) return;

    const err = ultimoError();
    if (err) {
      console.error('[Bookmarks Dashboard] getChildren:', err);

      // La carpeta abierta puede haberse borrado desde otra ventana: en ese caso
      // se retrocede un nivel en lugar de dejar un panel muerto. Cada retroceso
      // reduce la pila, así que el caso no puede entrar en bucle.
      if (estado.pila.length > 1) {
        estado.pila = estado.pila.slice(0, -1);
        estado.futuro = []; // el nivel caído ya no existe
        pintarNivelActual();
        return;
      }

      if (grid) grid.replaceChildren(pintarVacio('Could not open this folder. It may have been deleted.'));
      return;
    }

    pintarContenidoCarpeta(folderId, children || []);
  });
}

function crearTarjetaBookmark(item) {
  const url = urlSegura(item.url);
  if (!url) return null;

  const a = document.createElement('a');
  a.className = 'bookmark-card';
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = url;
  a.setAttribute('data-nodo-id', 'marcador:' + url);
  a.setAttribute('data-nodo-rol', 'marcador');
  a.setAttribute('data-marcador-id', String(item.id));
  a.addEventListener('click', (e) => {
    if (estadoSeleccion.activo) {
      e.preventDefault();
      alternarSeleccionDeMarcador(item);
      return;
    }
    abrirMarcadorConPreferencia(e, url, item.title);
  });
  a.addEventListener('auxclick', (e) => {
    if (e.button === 1 && !estadoSeleccion.activo) registrarUso(url, item.title);
  });
  if (estadoSeleccion.activo) {
    a.classList.add('is-seleccionable');
    a.setAttribute('role', 'button');
    const marcada = estadoSeleccion.marcadores.has(String(item.id));
    a.classList.toggle('is-seleccionado', marcada);
    a.setAttribute('aria-pressed', marcada ? 'true' : 'false');
  }
  reforzarApertura(a, url);

  a.appendChild(crearIcono(url, 32, 'bookmark-card-icon'));

  const info = crearElemento('div', 'bookmark-card-info');
  info.appendChild(crearElemento('div', 'bookmark-card-title', tituloLegible(url, item.title)));
  info.appendChild(crearElemento('div', 'bookmark-card-url', url));
  a.appendChild(info);
  rellenarMetadatosDeTarjeta(a, item.id);

  /*
   * El botón de copiar va AL LADO del enlace, no dentro: un <button> dentro de
   * un <a> es HTML inválido y el lector de pantalla lo anuncia mal.
   */
  const wrap = crearElemento('div', 'bookmark-card-wrap');
  wrap.appendChild(a);

  const copiar = crearElemento('button', 'bookmark-copy', '⧉');
  copiar.type = 'button';
  copiar.setAttribute('aria-label', 'Copy link');
  copiar.title = 'Copy link';
  copiar.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void copiarAlPortapapeles(url, 'Link');
    copiar.textContent = '✓';
    copiar.classList.add('is-copiado');
    setTimeout(() => {
      copiar.textContent = '⧉';
      copiar.classList.remove('is-copiado');
    }, 1200);
  });
  wrap.appendChild(copiar);

  const nota = crearElemento('button', 'bookmark-note-btn', '✎');
  nota.type = 'button';
  nota.setAttribute('aria-label', 'Note and tags');
  nota.title = 'Note and tags';
  if (metadatosDeMarcador(item.id)) nota.classList.add('tiene-nota');
  nota.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    abrirNotaDeMarcador(item);
  });
  wrap.appendChild(nota);

  /*
   * Arrastrar la tarjeta a una carpeta la mueve. En modo selección no se
   * arrastra: el clic ya sirve para marcar.
   */
  a.setAttribute(
    'draggable',
    estadoSeleccion.activo && !estadoSeleccion.marcadores.has(String(item.id))
      ? 'false'
      : 'true'
  );

  a.addEventListener('dragstart', (e) => {
    if (estadoSeleccion.activo && !estadoSeleccion.marcadores.has(String(item.id))) {
      if (e.preventDefault) e.preventDefault();
      return;
    }

    const seleccionados = estadoSeleccion.activo
      ? Array.from(estadoSeleccion.marcadores.keys())
      : [];
    const ids = seleccionados.length > 0 && estadoSeleccion.marcadores.has(String(item.id))
      ? seleccionados
      : [String(item.id)];

    arrastreMarcador = {
      ids,
      titulo: item.title || '',
      parentId: ids.length === 1 ? item.parentId || null : null,
    };
    a.classList.add('is-arrastrando');
    limpiarResaltadosDeArrastre();

    if (e.dataTransfer) {
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', url);
      } catch (_) {
        // Sin dataTransfer real (pruebas o navegadores raros).
      }
    }
  });

  a.addEventListener('dragend', () => {
    a.classList.remove('is-arrastrando');
    arrastreMarcador = null;
    limpiarResaltadosDeArrastre();
  });

  // Soltar OTRA tarjeta encima reordena dentro de la carpeta abierta.
  prepararDestinoDeReorden(a, item);

  /*
   * Atajos de la tarjeta enfocada: N nota, M mover (abre el desplegable de la
   * barra de selección) y Delete borrar con Undo. No se activan en modo
   * selección: allí manda la barra.
   */
  a.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (estadoSeleccion.activo) return;

    const tecla = String(e.key || '').toLowerCase();

    if (tecla === 'n') {
      e.preventDefault();
      abrirNotaDeMarcador(item);
      return;
    }

    if (tecla === 'm') {
      e.preventDefault();
      entrarEnSeleccion();
      estadoSeleccion.marcadores.set(String(item.id), {
        url,
        titulo: item.title || '',
      });
      sincronizarBarraDeSeleccion();
      const select = document.getElementById('seleccion-destino');
      if (select && typeof select.focus === 'function') select.focus();
      return;
    }

    if (e.key === 'Delete') {
      e.preventDefault();
      void borrarMarcadoresConUndo([String(item.id)]);
    }
  });

  return wrap;
}

// ----------------------------------------------------------------- Búsqueda

function initSearch() {
  const input = document.getElementById('search-input');
  const dropdown = document.getElementById('search-results');
  if (!input || !dropdown) return;

  // Cerrar al hacer clic fuera.
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.header-search-wrapper')) cerrarBuscador();
  });

  input.addEventListener('input', () => {
    clearTimeout(temporizadorBusqueda);
    const query = input.value.trim();

    if (query.length < BUSQUEDA_MIN_CARACTERES) {
      estado.resultados = [];
      cerrarBuscador();
      return;
    }

    temporizadorBusqueda = setTimeout(() => {
      temporizadorBusqueda = null;
      buscar(query);
    }, BUSQUEDA_DEBOUNCE_MS);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      cerrarBuscador();
      input.blur();
      return;
    }

    // Enter antes de que salga el debounce: se lanza ya la búsqueda actual en lugar
    // de abrir un resultado de la búsqueda anterior.
    if (e.key === 'Enter' && temporizadorBusqueda !== null) {
      e.preventDefault();
      clearTimeout(temporizadorBusqueda);
      temporizadorBusqueda = null;
      const query = input.value.trim();
      if (query.length >= BUSQUEDA_MIN_CARACTERES) {
        anotarBusqueda(query);
        buscar(query);
      }
      return;
    }

    if (estado.resultados.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moverSeleccion(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moverSeleccion(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const seleccionado =
        estado.indiceSeleccionado >= 0 ? estado.resultados[estado.indiceSeleccionado] : estado.resultados[0];
      if (seleccionado) {
        anotarBusqueda(input.value);
        registrarUso(seleccionado.url, seleccionado.title);
        abrirUrl(seleccionado.url);
        cerrarBuscador();
        input.select();
      }
    }
  });

  input.addEventListener('focus', () => {
    if (estado.resultados.length > 0) {
      dropdown.classList.add('active');
      input.setAttribute('aria-expanded', 'true');
    }
  });

  // Cierra el desplegable cuando el foco sale del wrapper. Se difiere un tick
  // porque, justo en el `focusout`, `document.activeElement` aún apunta al
  // input; al siguiente tick ya refleja el nuevo destino.
  const wrapper = input.closest('.header-search-wrapper');
  if (wrapper) {
    input.addEventListener('focusout', () => {
      setTimeout(() => {
        if (document.activeElement && wrapper.contains(document.activeElement)) return;
        cerrarBuscador();
      }, 0);
    });
  }

  pintarDatalistDeBusquedas();
}

/* -------------------------------------- Operadores y búsquedas recientes */

const CLAVE_BUSQUEDAS_RECIENTES = 'busquedasRecientes';
const MAX_BUSQUEDAS_RECIENTES = 8;

function leerBusquedasRecientes() {
  try {
    const bruto = localStorage.getItem(CLAVE_BUSQUEDAS_RECIENTES);
    if (!bruto) return [];
    const lista = JSON.parse(bruto);
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((q) => typeof q === 'string' && q.trim().length >= BUSQUEDA_MIN_CARACTERES)
      .slice(0, MAX_BUSQUEDAS_RECIENTES);
  } catch (_) {
    return [];
  }
}

function guardarBusquedasRecientes(lista) {
  try {
    localStorage.setItem(CLAVE_BUSQUEDAS_RECIENTES, JSON.stringify(lista));
  } catch (_) {
    // Sin almacenamiento no hay sugerencias; la búsqueda sigue valiendo.
  }
}

function pintarDatalistDeBusquedas() {
  const datalist = document.getElementById('search-recientes');
  if (!datalist) return;

  datalist.replaceChildren();
  leerBusquedasRecientes().forEach((consulta) => {
    const opcion = document.createElement('option');
    opcion.value = consulta;
    datalist.appendChild(opcion);
  });
}

function anotarBusqueda(consulta) {
  const limpia = String(consulta || '').trim();
  if (limpia.length < BUSQUEDA_MIN_CARACTERES) return;

  const lista = leerBusquedasRecientes().filter(
    (q) => q.toLowerCase() !== limpia.toLowerCase()
  );
  lista.unshift(limpia);
  guardarBusquedasRecientes(lista.slice(0, MAX_BUSQUEDAS_RECIENTES));
  pintarDatalistDeBusquedas();
}

/**
 * Separa los operadores del texto libre.
 *
 *   site:ejemplo.com   sólo ese dominio (y sus subdominios)
 *   folder:nombre      cuya ruta de carpetas contenga "nombre"
 *   is:untitled        sólo marcadores sin título
 *   has:broken         sólo los que dieron problema en la última comprobación
 *
 * Un operador desconocido se busca como texto normal: no se pierde la consulta.
 */
function interpretarConsulta(bruta) {
  const filtros = {
    texto: '',
    site: '',
    folder: '',
    etiqueta: '',
    nota: '',
    sinTitulo: false,
    rotos: false,
  };
  const libres = [];

  String(bruta || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .forEach((parte) => {
      const m = /^(site|dominio|folder|carpeta|tag|etiqueta|note|nota|is|has):(.*)$/i.exec(parte);
      if (!m) {
        libres.push(parte);
        return;
      }

      const clave = m[1].toLowerCase();
      const valor = String(m[2] || '').trim();
      if (!valor) {
        libres.push(parte);
        return;
      }

      if (clave === 'site' || clave === 'dominio') {
        filtros.site = valor.toLowerCase().replace(/^www\./, '');
      } else if (clave === 'folder' || clave === 'carpeta') {
        filtros.folder = valor.toLowerCase();
      } else if (clave === 'tag' || clave === 'etiqueta') {
        filtros.etiqueta = valor.toLowerCase();
      } else if (clave === 'note' || clave === 'nota') {
        filtros.nota = valor.toLowerCase();
      } else if (clave === 'is' && valor.toLowerCase() === 'untitled') {
        filtros.sinTitulo = true;
      } else if (clave === 'has' && valor.toLowerCase() === 'broken') {
        filtros.rotos = true;
      } else {
        libres.push(parte);
      }
    });

  filtros.texto = libres.join(' ').trim();
  return filtros;
}

function rutaDeCarpetaDelMarcador(bm) {
  const titulos = [];
  const vistos = new Set();
  let actual = estado.foldersMap.get(String((bm && bm.parentId) || ''));

  while (actual && !vistos.has(actual.id)) {
    vistos.add(actual.id);
    titulos.unshift(actual.title || '');
    actual = actual.padreId ? estado.foldersMap.get(actual.padreId) : null;
  }

  return titulos.join(' / ');
}

function aplicarFiltrosDeBusqueda(resultados, filtros) {
  let lista = (resultados || []).filter((bm) => bm && urlSegura(bm.url));
  const f = filtros || {};

  if (f.site) {
    lista = lista.filter((bm) => {
      try {
        const host = new URL(bm.url).hostname.toLowerCase().replace(/^www\./, '');
        return host === f.site || host.endsWith('.' + f.site) || host.includes(f.site);
      } catch (_) {
        return false;
      }
    });
  }

  if (f.sinTitulo) {
    lista = lista.filter((bm) => !String(bm.title || '').trim());
  }

  if (f.rotos) {
    const ids = idsConProblemasDeEnlaces();
    lista = lista.filter((bm) => ids.has(String(bm.id)));
  }

  if (f.folder) {
    lista = lista.filter((bm) =>
      rutaDeCarpetaDelMarcador(bm).toLowerCase().includes(f.folder)
    );
  }

  if (f.etiqueta || f.nota) {
    lista = lista.filter((bm) => {
      const meta = metadatosDeMarcador(bm.id);
      if (!meta) return false;
      if (f.etiqueta) {
        const coincide = meta.etiquetas.some((e) => e.toLowerCase().includes(f.etiqueta));
        if (!coincide) return false;
      }
      if (f.nota && !meta.nota.toLowerCase().includes(f.nota)) return false;
      return true;
    });
  }

  return lista;
}

function marcadoresDelArbol(raiz) {
  const lista = [];
  const pila = [raiz];

  while (pila.length > 0 && lista.length < 20000) {
    const nodo = pila.pop();
    if (!nodo) continue;
    if (nodo.url) {
      lista.push({
        id: nodo.id,
        title: nodo.title || '',
        url: nodo.url,
        parentId: nodo.parentId,
      });
    } else {
      (nodo.children || []).forEach((hijo) => pila.push(hijo));
    }
  }

  return lista;
}

async function buscarSoloConOperadores(filtros, token) {
  if (!apiDisponible()) {
    pintarResultados(
      aplicarFiltrosDeBusqueda(datosDeEjemploDeBusqueda(''), filtros),
      token
    );
    return;
  }

  const indice = await asegurarIndiceMarcadores();
  if (!indice || token !== estado.tokenBusqueda) return;
  pintarResultados(aplicarFiltrosDeBusqueda(indice, filtros), token);
}

/**
 * Complemento local de chrome.bookmarks.search.
 *
 * La búsqueda de Chrome acierta por título/url pero no puntúa ni cubre bien
 * consultas de varios tokens («doc a» no es un texto que exista). Aquí se usa
 * el índice normalizado cacheado del árbol (tituloNorm/urlNorm por versión),
 * se exige CADA token en título o URL sin distinguir acentos/mayúsculas, y se
 * ordena: token en el título vale más que en la URL, y empezar por el token
 * vale más que contenerlo. Lo que Chrome ya devolvió no se repite.
 */
async function buscarTokensLocales(texto, filtros, excluirIds) {
  if (!apiDisponible()) return [];

  const tokens = sinAcentos(texto).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const indice = await asegurarIndiceMarcadores();
  if (!indice) return [];

  const coincidencias = [];
  for (const bm of indice) {
    if (excluirIds && excluirIds.has(String(bm.id))) continue;

    const titulo = bm.tituloNorm;
    const url = bm.urlNorm;
    let puntos = 0;
    let completo = true;
    for (const token of tokens) {
      const enTitulo = titulo.includes(token);
      const enUrl = url.includes(token);
      if (!enTitulo && !enUrl) {
        completo = false;
        break;
      }
      if (enTitulo) puntos += 4;
      if (enTitulo && titulo.startsWith(token)) puntos += 2;
      if (enUrl) puntos += 1;
    }
    if (completo) coincidencias.push({ bm, puntos });
  }

  const filtradas = aplicarFiltrosDeBusqueda(
    coincidencias.map((c) => c.bm),
    filtros
  );
  const puntosPorId = new Map(coincidencias.map((c) => [String(c.bm.id), c.puntos]));

  return filtradas
    .map((bm) => ({ bm, puntos: puntosPorId.get(String(bm.id)) || 0 }))
    .sort((a, b) => {
      if (b.puntos !== a.puntos) return b.puntos - a.puntos;
      return compararTexto(a.bm.title || a.bm.url || '', b.bm.title || b.bm.url || '');
    })
    .slice(0, BUSQUEDA_MAX_RESULTADOS)
    .map((c) => c.bm);
}

function buscar(query) {
  const token = ++estado.tokenBusqueda;
  const filtros = interpretarConsulta(query);
  // Para resaltar coincidencias en los resultados (ver crearResultadoBusqueda).
  estado.textoBusquedaActual = filtros.texto || '';

  // Sólo operadores (por ejemplo "is:untitled"): se recorren todos los
  // marcadores del árbol en lugar de pedirle a Chrome un texto que no existe.
  if (!filtros.texto) {
    void buscarSoloConOperadores(filtros, token);
    return;
  }

  if (!apiDisponible()) {
    pintarResultados(
      aplicarFiltrosDeBusqueda(datosDeEjemploDeBusqueda(filtros.texto), filtros),
      token
    );
    return;
  }

  chrome.bookmarks.search(filtros.texto, (resultados) => {
    const err = ultimoError();
    if (err) {
      console.error('[Bookmarks Dashboard] search:', err);
      pintarResultados([], token);
      return;
    }
    const base = aplicarFiltrosDeBusqueda(resultados, filtros);
    void (async () => {
      let extra = [];
      // Puerta de rendimiento: el complemento solo corre cuando puede aportar
      // algo distinto —varios tokens (Chrome no puntúa «doc a») o ningún
      // resultado de Chrome—. Con un token ya acertado, el índice ni se toca.
      const nTokens = sinAcentos(filtros.texto).split(/\s+/).filter(Boolean).length;
      if (nTokens > 1 || base.length === 0) {
        try {
          extra = await buscarTokensLocales(
            filtros.texto,
            filtros,
            new Set(base.map((bm) => String(bm.id)))
          );
        } catch (_) {
          extra = [];
        }
      }
      if (token !== estado.tokenBusqueda) return;
      pintarResultados(base.concat(extra), token);
    })();
  });
}

function pintarResultados(resultados, token) {
  // Descarta respuestas de búsquedas anteriores que lleguen fuera de orden.
  if (token !== estado.tokenBusqueda) return;

  const dropdown = document.getElementById('search-results');
  const input = document.getElementById('search-input');
  if (!dropdown) return;

  estado.resultados = (resultados || [])
    .filter((item) => urlSegura(item.url))
    .slice(0, BUSQUEDA_MAX_RESULTADOS);
  estado.indiceSeleccionado = -1;

  // La selección se reinicia, así que la referencia al elemento activo también:
  // si no, aria-activedescendant apuntaría al resultado número N de la búsqueda
  // anterior, que ahora es otro marcador distinto (o ya no existe).
  if (input) input.removeAttribute('aria-activedescendant');

  dropdown.replaceChildren();

  if (estado.resultados.length === 0) {
    dropdown.appendChild(crearElemento('li', 'search-empty', 'No results found'));
  } else {
    estado.resultados.forEach((bm, i) => dropdown.appendChild(crearResultadoBusqueda(bm, i)));
  }

  dropdown.classList.add('active');
  if (input) input.setAttribute('aria-expanded', 'true');

  // Anuncio para lectores de pantalla. Con el patrón combobox +
  // aria-activedescendant el foco no se mueve, así que sin esto el usuario ciego
  // no sabe ni cuántos resultados llegaron.
  if (regionVivaBusqueda) {
    regionVivaBusqueda.textContent =
      estado.resultados.length === 0
        ? 'No results found'
        : `${estado.resultados.length} result${estado.resultados.length === 1 ? '' : 's'}`;
  }
}

/**
 * Un resultado de la búsqueda.
 *
 * role="option" NO puede tener descendientes interactivos: un <a> dentro es
 * ARIA inválido y el lector de pantalla se comporta de forma impredecible. Por
 * eso la etiqueta es un <span> y la activación se gestiona en el <li>.
 */
/**
 * Pinta `texto` marcando los tokens con <mark> (nunca innerHTML: cada trozo
 * va con createTextNode/createElement). La comparación va sin acentos ni
 * mayúsculas; si la forma normalizada cambia de longitud (ligaduras exóticas)
 * se renuncia al resaltado en vez de desalinear los cortes.
 */
function rellenarConResaltado(elemento, texto, tokens) {
  const limpio = String(texto || '');
  const usable = (tokens || []).filter((t) => t && t.length >= 1);
  if (!elemento || usable.length === 0) {
    if (elemento) elemento.appendChild(document.createTextNode(limpio));
    return;
  }

  const normal = sinAcentos(limpio);
  if (normal.length !== limpio.length) {
    elemento.appendChild(document.createTextNode(limpio));
    return;
  }

  const intervalos = [];
  for (const token of usable) {
    let desde = 0;
    for (;;) {
      const idx = normal.indexOf(token, desde);
      if (idx === -1) break;
      intervalos.push([idx, idx + token.length]);
      desde = idx + Math.max(1, token.length);
    }
  }
  if (intervalos.length === 0) {
    elemento.appendChild(document.createTextNode(limpio));
    return;
  }

  intervalos.sort((a, b) => a[0] - b[0]);
  let cursor = 0;
  for (const [inicio, fin] of intervalos) {
    const desde = Math.max(inicio, cursor);
    if (desde >= fin) continue;
    if (desde > cursor) {
      elemento.appendChild(document.createTextNode(limpio.slice(cursor, desde)));
    }
    const marca = document.createElement('mark');
    marca.className = 'resultado-marca';
    marca.textContent = limpio.slice(desde, fin);
    elemento.appendChild(marca);
    cursor = fin;
  }
  if (cursor < limpio.length) {
    elemento.appendChild(document.createTextNode(limpio.slice(cursor)));
  }
}

function crearResultadoBusqueda(bm, indice) {
  const url = urlSegura(bm.url);

  const li = document.createElement('li');
  li.id = `search-option-${indice}`;
  li.className = 'search-option';
  li.setAttribute('role', 'option');
  li.setAttribute('aria-selected', 'false');
  li.title = url;

  li.appendChild(crearIcono(url, 16, 'favicon'));
  const etiqueta = crearElemento('span', 'search-option-label');
  const tokensBusqueda = sinAcentos(estado.textoBusquedaActual || '')
    .split(/\s+/)
    .filter(Boolean);
  rellenarConResaltado(etiqueta, tituloLegible(url, bm.title), tokensBusqueda);
  li.appendChild(etiqueta);

  const abrir = () => {
    const input = document.getElementById('search-input');
    if (input) anotarBusqueda(input.value);
    registrarUso(url, bm.title);
    abrirUrl(url);
    cerrarBuscador();
  };

  li.addEventListener('click', abrir);
  // Activable también desde el teclado si alguien enfoca la opción directamente.
  li.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      abrir();
    }
  });

  return li;
}

function moverSeleccion(delta) {
  const dropdown = document.getElementById('search-results');
  const input = document.getElementById('search-input');
  if (!dropdown) return;

  const opciones = Array.from(dropdown.querySelectorAll('li[role="option"]'));
  if (opciones.length === 0) return;

  estado.indiceSeleccionado = (estado.indiceSeleccionado + delta + opciones.length) % opciones.length;

  opciones.forEach((opcion, i) => {
    const activa = i === estado.indiceSeleccionado;
    opcion.classList.toggle('is-selected', activa);
    opcion.setAttribute('aria-selected', String(activa));
  });

  const activa = opciones[estado.indiceSeleccionado];
  if (input) input.setAttribute('aria-activedescendant', activa.id);
  activa.scrollIntoView({ block: 'nearest' });
}

function cerrarBuscador() {
  const dropdown = document.getElementById('search-results');
  const input = document.getElementById('search-input');

  // 1) Cancelar una búsqueda programada que aún no ha salido: si se dispara
  //    después de Escape, su token sería válido y reabriría el desplegable.
  clearTimeout(temporizadorBusqueda);
  temporizadorBusqueda = null;

  // 2) Invalidar cualquier respuesta en vuelo: sin esto, una búsqueda lanzada
  //    antes de cerrar llega igual a pintarResultados() y vuelve a abrir el
  //    desplegable justo después de que el usuario pulse Escape.
  estado.tokenBusqueda++;
  estado.resultados = [];

  if (dropdown) {
    dropdown.classList.remove('active');
    // 3) Limpiar el resaltado visible: sin esto el ítem que estaba seleccionado
    //    conserva `is-selected` y `aria-selected="true"`, así que al reabrir se
    //    ve seleccionado un resultado distinto del que Enter abriría
    //    (indiceSeleccionado vuelve a -1 → resultados[0]).
    dropdown.querySelectorAll('li[role="option"]').forEach((opcion) => {
      opcion.classList.remove('is-selected');
      opcion.setAttribute('aria-selected', 'false');
    });
  }

  if (input) {
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  estado.indiceSeleccionado = -1;
}

// ------------------------------------------- Columna lateral: árbol de carpetas

/*
 * El árbol se construye a partir de `estado.foldersList` (que ya tiene el
 * `padreId` de cada carpeta) en vez de con otro getTree(): el panel principal
 * ya paga esa llamada y no hay que duplicarla.
 *
 * Sólo se pinta lo que el usuario ha desplegado: una cuenta con 5000 carpetas
 * no puede renderizar 5000 filas de golpe. El camino hasta la carpeta abierta
 * se despliega siempre solo.
 */

const ARBOL_MAX_NODOS = 600;

/*
 * Nodos que se pintan ahora mismo en el árbol lateral.
 *
 * Es un presupuesto ACUMULATIVO: "Show more folders" lo sube en otro tramo en
 * vez de repintar. Sin esto, un árbol con más de 600 nodos se cortaba en
 * silencio y las carpetas del final no se podían alcanzar desde la columna
 * lateral (la rejilla principal sí pagina, el árbol no paginaba).
 */
let nodosArbolVisibles = ARBOL_MAX_NODOS;

/**
 * Encierra el foco dentro de un diálogo modal.
 *
 * `aria-modal="true"` sólo se lo cuenta a los lectores de pantalla: el
 * navegador no impide tabular fuera del diálogo. Sin esto, con el modal
 * abierto se puede acabar en los controles de detrás, que siguen visibles.
 */
function trampaDeFoco(modal) {
  if (!modal || typeof modal.addEventListener !== 'function') return;
  modal.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;

    const focos = [];
    /*
     * No sólo los controles «clásicos»: un elemento con tabindex="0" o
     * editable también entra en el orden de tabulación y, si no se cuenta,
     * la trampa deja huecos por los que el foco se escapa.
     */
    const candidatos = modal.querySelectorAll(
      'button, input, select, textarea, a[href], [tabindex="0"], [contenteditable="true"]'
    );
    for (const el of candidatos) {
      if (!el) continue;
      if (el.disabled) continue;
      if (el.classList && el.classList.contains('is-hidden')) continue;
      focos.push(el);
    }
    if (focos.length === 0) return;

    const primero = focos[0];
    const ultimo = focos[focos.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === primero) {
        e.preventDefault();
        ultimo.focus();
      }
    } else if (document.activeElement === ultimo) {
      e.preventDefault();
      primero.focus();
    }
  });
}

/* Diálogos que tapan la página entera; el resto del body es «fondo». */
const MODALES_CON_FONDO = ['appearance-modal', 'ext-modal', 'import-modal', 'link-modal', 'palette-modal', 'dup-modal', 'salud-modal', 'nota-modal', 'atajos-modal', 'papelera-modal'];

/**
 * Aparta el fondo mientras hay un diálogo abierto.
 *
 * `aria-modal` no lo respetan igual todos los lectores y el ratón/teclado ya lo
 * frena la trampa, pero `inert` es la única forma de que un lector de pantalla
 * no siga recorriendo la cabecera o la rejilla de detrás. Se salta la capa de
 * fondo (es decorativa) y cualquier nodo que contenga el propio diálogo.
 */
function aislarFondo() {
  if (!document || !document.body || typeof document.getElementById !== 'function') return;

  const abiertos = [];
  MODALES_CON_FONDO.forEach((id) => {
    const modal = document.getElementById(id);
    if (modal && !modal.classList.contains('is-hidden')) abiertos.push(modal);
  });

  const hay = abiertos.length > 0;
  const hijos = Array.from(document.body.children || []);
  hijos.forEach((hijo) => {
    /*
     * La capa de fondo es decorativa. El aviso de Undo tampoco se aísla: puede
     * haber un diálogo abierto cuando se borra (el explorador de enlaces sigue
     * abierto) y su botón tiene que poder pulsarse.
     */
    if (!hijo || hijo.id === 'fondo-capa' || hijo.id === 'undo-toast') return;
    const esElDialogo = abiertos.some(
      (m) => hijo === m || (typeof hijo.contains === 'function' && hijo.contains(m))
    );
    if (esElDialogo || !hay) hijo.removeAttribute('inert');
    else hijo.setAttribute('inert', '');
  });
}

/**
 * Recuerda qué nodo del árbol tiene el foco.
 *
 * El árbol se reconstruye entero en cada navegación y en cada repintado
 * diferido. Sin esto, destruir el nodo enfocado manda el foco al <body> y
 * quien navega con el teclado pierde el sitio constantemente.
 */
function recordarFocoArbol(contenedor) {
  const activo = document.activeElement;
  if (!contenedor || !activo || !contenedor.contains(activo)) return null;
  if (typeof activo.getAttribute !== 'function') return null;
  const id = activo.getAttribute('data-nodo-id');
  if (!id) return null;
  return { id, rol: activo.getAttribute('data-nodo-rol') || '' };
}

/** Vuelve a enfocar el nodo equivalente tras reconstruir el árbol. */
function restaurarFocoArbol(contenedor, foco) {
  if (!contenedor || !foco) return;
  const encontrado = buscarNodoPintado(contenedor, foco.id, foco.rol);
  if (encontrado && typeof encontrado.focus === 'function') {
    encontrado.focus({ preventScroll: true });
  }
}

/**
 * Busca un nodo pintado por su `data-nodo-id`.
 *
 * Se recorre a mano en vez de usar querySelector para no depender de
 * `CSS.escape` (los ids pueden llevar caracteres raros) y porque el árbol es
 * pequeño: 600 nodos como mucho.
 */
function buscarNodoPintado(contenedor, id, rol) {
  if (!contenedor) return null;
  const pila = [contenedor];
  while (pila.length > 0) {
    const actual = pila.pop();
    for (const hijo of actual.children || []) {
      if (typeof hijo.getAttribute === 'function' && hijo.getAttribute('data-nodo-id') === id) {
        if (!rol || hijo.getAttribute('data-nodo-rol') === rol) return hijo;
      }
      pila.push(hijo);
    }
  }
  return null;
}

/*
 * Jerarquía de carpetas ya construida y ordenada.
 *
 * `pintarArbolCarpetas()` se llama en cada navegación (abrir carpeta, atrás,
 * adelante, breadcrumb) y en cada repintado diferido, y antes reconstruía y
 * reordenaba TODA la jerarquía desde cero: con 5 000 carpetas son 5 000 objetos
 * nuevos y una ordenación entera por cada navegación, para pintar el mismo
 * árbol de siempre.
 *
 * Ahora se reutiliza la jerarquía anterior mientras la lista de carpetas no
 * haya cambiado. El objeto cacheado sólo se LEE al pintar (no se muta), así
 * que compartirlo entre repintados es seguro.
 */
let jerarquiaCache = null;
let jerarquiaCacheVersion = -1;

/** Reconstruye la jerarquía de carpetas a partir de la lista plana. */
function construirJerarquia() {
  if (jerarquiaCache && jerarquiaCacheVersion === estado.foldersVersion) {
    return jerarquiaCache;
  }

  const raiz = { id: null, title: TITULO_RAIZ, hijos: [] };
  const porId = new Map();

  for (const c of estado.foldersList) {
    porId.set(c.id, {
      id: c.id,
      title: c.title,
      count: c.count,
      subfolders: c.subfolders,
      padreId: c.padreId || null,
      hijos: [],
    });
  }

  for (const nodo of porId.values()) {
    const padre = nodo.padreId ? porId.get(nodo.padreId) : null;
    if (padre) padre.hijos.push(nodo);
    else raiz.hijos.push(nodo);
  }

  // En un árbol se ordena por nombre, no por cantidad de marcadores.
  const ordenar = (nodos) => {
    nodos.sort((a, b) => compararTexto(a.title, b.title));
    nodos.forEach((n) => ordenar(n.hijos));
  };
  ordenar(raiz.hijos);

  jerarquiaCache = raiz;
  jerarquiaCacheVersion = estado.foldersVersion;
  return raiz;
}

/** Ids de las carpetas que son ancestros de la carpeta abierta. */
function idsAncestrosDeActual() {
  const ids = new Set();
  const cima = estado.pila[estado.pila.length - 1];
  if (!cima || cima.id === null) return ids;

  let actual = estado.foldersMap.get(cima.id);
  const vistos = new Set();
  while (actual && actual.padreId && !vistos.has(actual.padreId)) {
    vistos.add(actual.padreId);
    ids.add(actual.padreId);
    actual = estado.foldersMap.get(actual.padreId);
  }
  return ids;
}

/** Camino desde la raíz hasta una carpeta, para navegar a ella de un salto. */
function caminoHastaCarpeta(id) {
  const camino = [];
  const vistos = new Set();
  let actual = estado.foldersMap.get(id);

  while (actual && !vistos.has(actual.id)) {
    vistos.add(actual.id);
    camino.unshift({ id: actual.id, title: actual.title });
    actual = actual.padreId ? estado.foldersMap.get(actual.padreId) : null;
  }

  if (camino.length === 0) return null;
  return [{ id: null, title: TITULO_RAIZ }, ...camino];
}

/**
 * Construye la lista (y sublistas) del árbol.
 *
 * `presupuesto` es un contador compartido: al agotarse se deja de crear nodos,
 * así que un árbol enorme no puede tumbar el hilo principal.
 */
function construirListaArbol(hijos, ancestros, presupuesto, actualId) {
  const ul = document.createElement('ul');
  ul.className = 'tree-list';

  for (const hijo of hijos) {
    if (presupuesto.n <= 0) break;
    presupuesto.n--;

    const li = document.createElement('li');
    li.className = 'tree-item';

    const fila = document.createElement('div');
    fila.className = 'tree-row';
    if (hijo.id === actualId) fila.classList.add('is-actual');

    const tieneHijos = hijo.hijos.length > 0;
    const expandido = tieneHijos && (estado.expandidos.has(hijo.id) || ancestros.has(hijo.id));

    // El triángulo despliega; el nombre navega. Separados, como en cualquier
    // explorador de archivos.
    const twisty = document.createElement('button');
    twisty.type = 'button';
    twisty.className = 'tree-twisty' + (expandido ? ' is-expandido' : '');
    twisty.textContent = '▸';
    twisty.disabled = !tieneHijos;
    twisty.setAttribute('data-nodo-id', hijo.id);
    twisty.setAttribute('data-nodo-rol', 'twisty');
    twisty.setAttribute('aria-expanded', expandido ? 'true' : 'false');
    twisty.setAttribute('aria-label', `${expandido ? 'Collapse' : 'Expand'} ${hijo.title || 'folder'}`);
    twisty.addEventListener('click', (e) => {
      e.stopPropagation();
      alternarExpandido(hijo.id);
    });
    fila.appendChild(twisty);

    const colorCarpeta = colorDeCarpeta(hijo.id);
    if (colorCarpeta) {
      const punto = crearElemento('span', 'tree-color-dot');
      punto.setAttribute('data-color', colorCarpeta);
      punto.setAttribute('aria-hidden', 'true');
      fila.appendChild(punto);
    }

    const nombre = document.createElement('button');
    nombre.type = 'button';
    nombre.className = 'tree-name';
    nombre.textContent = hijo.title || '(untitled)';
    nombre.title = hijo.title || '(untitled)';
    nombre.setAttribute('data-nodo-id', hijo.id);
    nombre.setAttribute('data-nodo-rol', 'nombre');
    nombre.addEventListener('click', () => irACarpeta(hijo.id, hijo.title));
    nombre.addEventListener('keydown', (e) => {
      if (e.key !== 'Delete') return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // Igual que las tarjetas: en selección, Delete borra lo marcado.
      if (estadoSeleccion.activo) return;
      e.preventDefault();
      void borrarCarpetaConUndo(hijo.id);
    });
    prepararDestinoDeArrastre(nombre, String(hijo.id));
    prepararArrastreDeCarpeta(nombre, hijo.id, hijo.title || '');
    fila.appendChild(nombre);

    if (hijo.count) fila.appendChild(crearElemento('span', 'tree-count', String(hijo.count)));

    li.appendChild(fila);

    if (expandido) {
      li.appendChild(construirListaArbol(hijo.hijos, ancestros, presupuesto, actualId));
    }

    ul.appendChild(li);
  }

  return ul;
}

/** Pinta el árbol de carpetas de la columna lateral. */
function pintarArbolCarpetas() {
  const cont = document.getElementById('folder-tree');
  if (!cont) return;

  const jerarquia = construirJerarquia();
  const ancestros = idsAncestrosDeActual();
  const actualId = (estado.pila[estado.pila.length - 1] || {}).id || null;
  const presupuesto = { n: nodosArbolVisibles };

  // Se guarda el foco ANTES de destruir los nodos: después ya no existe.
  const foco = recordarFocoArbol(cont);

  cont.replaceChildren();

  if (jerarquia.hijos.length === 0) {
    cont.appendChild(crearElemento('p', 'tree-vacio', 'No folders yet.'));
    return;
  }

  cont.appendChild(construirListaArbol(jerarquia.hijos, ancestros, presupuesto, actualId));

  if (presupuesto.n <= 0) {
    /*
     * Antes sólo se avisaba de que había más carpetas, sin forma de llegar a
     * ellas. Ahora se puede ampliar por tramos, como en la rejilla principal.
     */
    const mas = crearElemento('button', 'tree-mas', 'Show more folders');
    mas.type = 'button';
    mas.setAttribute('data-nodo-rol', 'mas');
    mas.addEventListener('click', () => {
      nodosArbolVisibles += ARBOL_MAX_NODOS;
      pintarArbolCarpetas();
      const nuevo = cont.querySelector('.tree-mas');
      if (nuevo && typeof nuevo.focus === 'function') nuevo.focus({ preventScroll: true });
    });
    cont.appendChild(mas);
  }

  restaurarFocoArbol(cont, foco);
}

/** Despliega o repliega una carpeta del árbol. */
function alternarExpandido(id) {
  if (estado.expandidos.has(id)) estado.expandidos.delete(id);
  else estado.expandidos.add(id);
  pintarArbolCarpetas();
}

/**
 * Navega a una carpeta desde el árbol lateral.
 *
 * Es una navegación ABSOLUTA (no un nivel más): se construye el camino
 * completo hasta la carpeta y se sustituye la pila. Pulsar una carpeta del
 * árbol va allí directamente, en vez de obligar a bajar nivel a nivel.
 */
function irACarpeta(id, titulo) {
  const camino = caminoHastaCarpeta(id);
  if (!camino) return;

  estado.pila = camino;
  estado.futuro = []; // es otra rama: el "adelante" deja de tener sentido
  pintarNivelActual();
}

/** Clave de localStorage donde se recuerda si la columna está plegada. */
const CLAVE_SIDEBAR = 'sidebarColapsada';

function initSidebar() {
  const toggle = document.getElementById('sidebar-toggle');
  const contenedor = document.querySelector('.dashboard-body');

  // Las zonas se reparten antes de pintar el árbol: si no, el primer pintado
  // se hace con el reparto de fábrica y la columna parpadea.
  initPanelesDeLaColumna();

  if (toggle && contenedor) {
    /*
     * El plegado se recuerda: esta página ES la pestaña nueva, así que si no
     * se guardara, quien prefiere la columna recogida tendría que plegarla en
     * cada pestaña.
     */
    let colapsada = false;
    try {
      colapsada = localStorage.getItem(CLAVE_SIDEBAR) === '1';
    } catch (_) {
      colapsada = false;
    }

    const aplicar = (valor) => {
      contenedor.classList.toggle('is-sidebar-colapsada', valor);
      toggle.setAttribute('aria-expanded', valor ? 'false' : 'true');
      toggle.setAttribute('aria-label', valor ? 'Expand folder tree' : 'Collapse folder tree');
    };

    aplicar(colapsada);

    toggle.addEventListener('click', () => {
      colapsada = !contenedor.classList.contains('is-sidebar-colapsada');
      aplicar(colapsada);
      try {
        localStorage.setItem(CLAVE_SIDEBAR, colapsada ? '1' : '0');
      } catch (_) {
        // Sin almacenamiento el plegado vive sólo en esta pestaña.
      }
    });
  }

  pintarArbolCarpetas();
}

/* ------------------------------------------------- Paneles de la columna */

/*
 * La columna lleva cuatro zonas: carpetas, extensiones, otros navegadores y
 * enlaces. Cada una se lleva con el divisor que tiene encima.
 *
 * Antes el árbol de carpetas era el ÚNICO que podía encogerse (`min-height: 0`),
 * así que en cuanto las otras tres secciones crecieron se quedó en un dedo de
 * alto: la columna no cabía y Chrome recortaba justo por donde más falta hacía.
 *
 * Los altos NO se guardan en píxeles: se guardan como pesos (fracciones que
 * suman 1) y cada panel los aplica a `flex-grow`. Así, al cambiar el alto de la
 * ventana, las cuatro zonas se reparten solas y ninguna se queda fuera.
 */
const CLAVE_PANELES = 'sidebarPaneles';
const ALTO_MINIMO_PANEL = 64;
const PESOS_PANELES = [2.4, 1, 1.2, 1.2];

/** Pesos que suman 1; con datos rotos vuelve a los de fábrica. */
function normalizarPesosDePaneles(pesos, cuantos) {
  const n = Math.max(1, Math.floor(Number(cuantos) || 0));
  const entrada =
    Array.isArray(pesos) && pesos.length === n ? pesos.map((p) => Number(p)) : null;
  const validos =
    entrada && entrada.every((p) => Number.isFinite(p) && p > 0)
      ? entrada
      : PESOS_PANELES.length === n
        ? PESOS_PANELES.slice()
        : Array.from({ length: n }, () => 1);
  const total = validos.reduce((suma, p) => suma + p, 0);
  return validos.map((p) => p / total);
}

/** Alto útil de la columna: lo que queda para los paneles tras los divisores. */
function altoUtilDeLaColumna(sidebar, divisores) {
  const total = Number(sidebar && sidebar.clientHeight) || 0;
  const gastado = (divisores || []).reduce(
    (suma, d) => suma + (Number(d && d.offsetHeight) || 0),
    0
  );
  return Math.max(0, total - gastado);
}

/** Reparte `deltaPx` entre dos paneles vecinos y devuelve los pesos nuevos. */
function repartirArrastreDePaneles(pesos, indice, deltaPx, altoPx) {
  const alto = Number(altoPx) || 0;
  const lista = normalizarPesosDePaneles(pesos, Array.isArray(pesos) ? pesos.length : 0);
  if (alto <= 0 || !Number.isInteger(indice) || indice < 0 || indice >= lista.length - 1) {
    return null;
  }

  const arribaPx = lista[indice] * alto;
  const abajoPx = lista[indice + 1] * alto;
  let movido = Number(deltaPx) || 0;

  // Ninguno de los dos puede bajar del mínimo: si el arrastre se pasa, se corta.
  if (movido > 0) movido = Math.min(movido, Math.max(0, abajoPx - ALTO_MINIMO_PANEL));
  else movido = Math.max(movido, -Math.max(0, arribaPx - ALTO_MINIMO_PANEL));

  const salida = lista.slice();
  salida[indice] = (arribaPx + movido) / alto;
  salida[indice + 1] = (abajoPx - movido) / alto;
  const total = salida.reduce((suma, p) => suma + p, 0) || 1;
  return { pesos: salida.map((p) => p / total), movido };
}

/** Aplica los pesos a `flex-grow`; devuelve los pesos normalizados. */
function aplicarPesosDePaneles(paneles, pesos) {
  const lista = normalizarPesosDePaneles(pesos, (paneles || []).length);
  (paneles || []).forEach((panel, i) => {
    if (panel && panel.style) panel.style.flexGrow = String(lista[i]);
  });
  return lista;
}

/** El divisor anuncia el porcentaje de la zona que tiene encima. */
function actualizarAriaDeDivisores(divisores, pesos) {
  (divisores || []).forEach((divisor, i) => {
    divisor.setAttribute('aria-valuenow', String(Math.round((pesos[i] || 0) * 100)));
    divisor.setAttribute('aria-valuemin', '0');
    divisor.setAttribute('aria-valuemax', '100');
  });
}

/** Pesos guardados; null si no hay copia o está rota. */
function leerPesosDePaneles(cuantos) {
  try {
    const bruto = localStorage.getItem(CLAVE_PANELES);
    if (!bruto) return null;
    const guardado = JSON.parse(bruto);
    const pesos = Array.isArray(guardado) ? guardado : guardado && guardado.pesos;
    return Array.isArray(pesos) && pesos.length === cuantos ? pesos : null;
  } catch (_) {
    return null;
  }
}

/**
 * Cablea los divisores.
 *
 * El arrastre vive en `document` y no en el divisor: el tirador mide 8 px y, si
 * el puntero se sale (que es lo normal al arrastrar), el gesto se cortaría a
 * media faena. También se puede afinar con las flechas y se restablece con
 * doble clic, que es la vía de teclado y la de ratón cansado.
 */
function initPanelesDeLaColumna() {
  const sidebar = document.getElementById('sidebar');
  const paneles = Array.from(document.querySelectorAll('.sidebar-panel'));
  const divisores = Array.from(document.querySelectorAll('.sidebar-divisor'));
  if (!sidebar || paneles.length < 2 || divisores.length === 0) return;

  let pesos = normalizarPesosDePaneles(leerPesosDePaneles(paneles.length), paneles.length);
  pesos = aplicarPesosDePaneles(paneles, pesos);
  actualizarAriaDeDivisores(divisores, pesos);

  const guardar = () => {
    try {
      localStorage.setItem(CLAVE_PANELES, JSON.stringify({ pesos }));
    } catch (_) {
      // Sin almacenamiento el reparto vive sólo en esta pestaña.
    }
  };

  const mover = (indice, deltaPx, altoPrecalculado) => {
    // El alto precalculado viene del arrastre: medir el layout en cada
    // movimiento del puntero obligaba al navegador a reorganizar la columna
    // (reflow) 60 veces por segundo.
    const alto =
      altoPrecalculado === undefined ? altoUtilDeLaColumna(sidebar, divisores) : altoPrecalculado;
    const salida = repartirArrastreDePaneles(pesos, indice, deltaPx, alto);
    if (!salida || salida.movido === 0) return 0;
    pesos = salida.pesos;
    aplicarPesosDePaneles(paneles, pesos);
    actualizarAriaDeDivisores(divisores, pesos);
    return salida.movido;
  };

  const restablecer = () => {
    pesos = normalizarPesosDePaneles(null, paneles.length);
    aplicarPesosDePaneles(paneles, pesos);
    actualizarAriaDeDivisores(divisores, pesos);
    guardar();
  };

  divisores.forEach((divisor, indice) => {
    let arrastrando = false;
    let ultimoY = 0;
    let altoDeArrastre = 0;

    const soltar = () => {
      if (!arrastrando) return;
      arrastrando = false;
      altoDeArrastre = 0;
      divisor.classList.remove('is-arrastrando');
      document.removeEventListener('pointermove', alMover);
      document.removeEventListener('pointerup', soltar);
      document.removeEventListener('pointercancel', soltar);
      guardar();
    };

    const alMover = (e) => {
      if (!arrastrando) return;
      const y = Number(e && e.clientY) || 0;
      mover(indice, y - ultimoY, altoDeArrastre);
      ultimoY = y;
      if (e && e.preventDefault) e.preventDefault();
    };

    divisor.addEventListener('pointerdown', (e) => {
      if (e && e.button !== undefined && e.button !== 0) return;
      arrastrando = true;
      ultimoY = Number(e && e.clientY) || 0;
      // El alto útil de la columna se mide UNA vez por arrastre: es lo que
      // permite mover las zonas sin medir el layout en cada movimiento.
      altoDeArrastre = altoUtilDeLaColumna(sidebar, divisores);
      divisor.classList.add('is-arrastrando');
      if (e && e.pointerId !== undefined && typeof divisor.setPointerCapture === 'function') {
        try {
          divisor.setPointerCapture(e.pointerId);
        } catch (_) {
          // Sin captura el gesto sigue funcionando por los oyentes de document.
        }
      }
      if (e && e.preventDefault) e.preventDefault();
      document.addEventListener('pointermove', alMover);
      document.addEventListener('pointerup', soltar);
      document.addEventListener('pointercancel', soltar);
    });

    divisor.addEventListener('keydown', (e) => {
      const paso = e && e.shiftKey ? 32 : 16;
      let delta = 0;
      if (e && e.key === 'ArrowUp') delta = -paso;
      else if (e && e.key === 'ArrowDown') delta = paso;
      else return;
      if (e.preventDefault) e.preventDefault();
      mover(indice, delta);
      guardar();
    });

    divisor.addEventListener('dblclick', restablecer);
  });

  // Al cambiar el tamaño de la ventana los pesos ya reparten solos; sólo se
  // actualiza el porcentaje que anuncian los divisores.
  const ventana = typeof window !== 'undefined' ? window : null;
  if (ventana && typeof ventana.addEventListener === 'function') {
    ventana.addEventListener('resize', () => actualizarAriaDeDivisores(divisores, pesos));
  }
}

// ------------------------------------- Cuentas y aplicaciones de Google

/*
 * Chrome enseña su selector de cuenta en la esquina superior derecha de la
 * página nueva, pero es INTERFAZ DEL NAVEGADOR: la dibuja el WebUI interno de
 * chrome://newtab. Una extensión que reemplaza la NTP no puede dibujarla, y no
 * existe ninguna API pública que devuelva la lista de cuentas del perfil.
 *
 * `chrome.identity.getProfileUserInfo()` sí existe, pero exige el permiso
 * "identity.email", sólo devuelve la cuenta PRINCIPAL y ni siquiera da el
 * avatar. Además, una cuenta secundaria no se puede ni detectar.
 *
 * Lo que sí se puede -y es lo que hace este panel- es:
 *   1) Que el usuario configure sus cuentas (con su correo, para que los
 *      enlaces apunten a la cuenta correcta aunque se reordene el inicio de
 *      sesión en el navegador).
 *   2) Abrir cada aplicación de Google con la cuenta seleccionada.
 *
 * Formas que acepta Google para elegir cuenta:
 *   - "/u/N/"   (ruta): Gmail, Drive, Calendar, Photos. N es el índice de la
 *     cuenta: 0 para la primera con la que se inició sesión.
 *   - "?authuser=X" (query): el resto. X admite un índice o un CORREO, y el
 *     correo es más robusto porque no cambia si el orden de las cuentas cambia.
 */

const CLAVE_CUENTAS = 'googleCuentas';
const CUENTAS_MAX = 6;

const APLICACIONES_GOOGLE = [
  { id: 'gmail', nombre: 'Gmail', base: 'https://mail.google.com/', ruta: 'mail/u/{n}/', color: '#ea4335', icono: 'gmail' },
  { id: 'drive', nombre: 'Drive', base: 'https://drive.google.com/', ruta: 'drive/u/{n}/', color: '#4285f4', icono: 'drive' },
  { id: 'calendar', nombre: 'Calendar', base: 'https://calendar.google.com/', ruta: 'calendar/u/{n}/', color: '#4285f4', icono: 'calendar' },
  { id: 'photos', nombre: 'Photos', base: 'https://photos.google.com/', ruta: 'u/{n}/', color: '#fbbc04', icono: 'photos' },
  { id: 'chat', nombre: 'Chat', base: 'https://chat.google.com/', color: '#34a853', icono: 'chat' },
  { id: 'meet', nombre: 'Meet', base: 'https://meet.google.com/', color: '#00832d', icono: 'meet' },
  { id: 'keep', nombre: 'Keep', base: 'https://keep.google.com/', color: '#f4b400', icono: 'keep' },
  { id: 'tasks', nombre: 'Tasks', base: 'https://tasks.google.com/', color: '#4285f4', icono: 'tasks' },
  { id: 'contacts', nombre: 'Contacts', base: 'https://contacts.google.com/', color: '#4285f4', icono: 'contacts' },
  { id: 'maps', nombre: 'Maps', base: 'https://maps.google.com/', color: '#34a853', icono: 'maps' },
  { id: 'youtube', nombre: 'YouTube', base: 'https://www.youtube.com/', color: '#ff0000', icono: 'youtube' },
  { id: 'classroom', nombre: 'Classroom', base: 'https://classroom.google.com/', color: '#0f9d58', icono: 'classroom' },
  { id: 'translate', nombre: 'Translate', base: 'https://translate.google.com/', color: '#4285f4', icono: 'translate' },
  { id: 'news', nombre: 'News', base: 'https://news.google.com/', color: '#4285f4', icono: 'news' },
  { id: 'books', nombre: 'Books', base: 'https://books.google.com/', color: '#4285f4', icono: 'books' },
  { id: 'cloud', nombre: 'Cloud', base: 'https://console.cloud.google.com/', color: '#4285f4', icono: 'cloud' },
];

/* Iconos de trazo, viewBox 0 0 24 24. */
const ICONOS_APP = {
  gmail: 'M3 5h18v14H3V5zM3 5l9 7 9-7',
  drive: 'M12 3 22 20H2L12 3zM7.5 11.5h9',
  calendar: 'M5 5h14v15H5V5zM5 10h14M9 3v4M15 3v4',
  photos: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11zM9.5 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0z',
  chat: 'M4 4h16v11H10l-6 4V4z',
  meet: 'M3 6h12v12H3V6zM15 10l6-3v10l-6-3z',
  keep: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z',
  tasks: 'M4 12.5l5 5L20 6.5M4 20h16',
  contacts: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  maps: 'M12 22s7-7.1 7-12a7 7 0 1 0-14 0c0 4.9 7 12 7 12zM9.5 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0z',
  youtube: 'M21 8s-.2-1.4-.8-2c-.8-.8-1.6-.8-2-.9C16 5 12 5 12 5s-4 0-6.2.1c-.4.1-1.2.1-2 .9-.6.6-.8 2-.8 2S3 9.5 3 11v2c0 1.5.2 3 .2 3s.2 1.4.8 2c.8.8 1.8.8 2.2.9 1.6.1 6.2.1 6.2.1s4 0 6.2-.1c.4-.1 1.2-.1 2-.9.6-.6.8-2 .8-2s.2-1.5.2-3v-2c0-1.5-.2-3-.2-3zM10 9l5 3-5 3V9z',
  classroom: 'M12 4 2 9l10 5 10-5-10-5zM6 11.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5',
  translate: 'M3 6h9M7.5 4v2M6 6c0 4-2 7-4 8M9 6c0 3 .8 5 2.5 6M13 21l4-10 4 10M15 17h4',
  news: 'M4 4h13v16H4V4zM17 8h3v9a2 2 0 0 1-3 0zM7 8h7M7 12h7M7 16h4',
  books: 'M4 5h6a3 3 0 0 1 3 3v12a3 3 0 0 0-3-2H4V5zM20 5h-4a3 3 0 0 0-3 3v12a3 3 0 0 1 3-2h4V5z',
  cloud: 'M7 18a4.5 4.5 0 0 1 .5-9A6 6 0 0 1 18 10.5 3.8 3.8 0 0 1 17.5 18H7z',
};

/** Icono SVG de una aplicación, con el color de marca. */
function iconoApp(clave, color, size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', color);
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONOS_APP[clave] || 'M4 4h16v16H4z');
  svg.appendChild(path);
  return svg;
}

/** Cuentas por defecto: una ranura, con el índice 0 de Google. */
function cuentasPorDefecto() {
  return [{ id: 'c0', etiqueta: 'Account 1', email: '', indice: 0, activa: true }];
}

function cargarCuentas() {
  let guardadas = null;
  try {
    const bruto = localStorage.getItem(CLAVE_CUENTAS);
    if (bruto) guardadas = JSON.parse(bruto);
  } catch (_) {
    // localStorage puede no estar disponible; se usan las cuentas por defecto.
  }

  if (!Array.isArray(guardadas) || guardadas.length === 0) return cuentasPorDefecto();

  const validas = guardadas
    .filter((c) => c && typeof c === 'object')
    .slice(0, CUENTAS_MAX)
    .map((c, i) => ({
      id: typeof c.id === 'string' ? c.id : `c${i}`,
      etiqueta:
        typeof c.etiqueta === 'string' && c.etiqueta.trim() ? c.etiqueta.trim() : `Account ${i + 1}`,
      email: typeof c.email === 'string' ? c.email.trim() : '',
      indice: Number.isFinite(c.indice) ? c.indice : i,
      activa: c.activa === true,
    }));

  if (validas.length === 0) return cuentasPorDefecto();
  if (!validas.some((c) => c.activa)) validas[0].activa = true;
  return validas;
}

function guardarCuentas() {
  try {
    localStorage.setItem(CLAVE_CUENTAS, JSON.stringify(estado.cuentas));
  } catch (_) {
    // Sin almacenamiento persistente: las cuentas viven sólo en esta sesión.
  }
}

/**
 * URL de una aplicación de Google para una cuenta concreta.
 *
 * Si la cuenta tiene correo se usa `?authuser=correo`: es la forma robusta,
 * porque sobrevive a que el usuario reordene sus cuentas en el navegador (el
 * índice /u/N/ no sobrevive). Sin correo se cae al índice, que es como Google
 * numera las cuentas: 0 es la primera con la que se inició sesión.
 */
function urlAppGoogle(app, cuenta) {
  if (!app) return null;
  if (!cuenta) return app.base;

  if (cuenta.email) {
    const sep = app.base.includes('?') ? '&' : '?';
    return `${app.base}${sep}authuser=${encodeURIComponent(cuenta.email)}`;
  }

  if (app.ruta) return app.base + app.ruta.replace('{n}', String(cuenta.indice));
  return `${app.base}?authuser=${encodeURIComponent(String(cuenta.indice))}`;
}

/** La cuenta activa, o la primera si no hubiera ninguna marcada. */
function cuentaActiva() {
  const lista = estado.cuentas || [];
  return lista.find((c) => c.activa) || lista[0] || null;
}

function initCuentasGoogle() {
  estado.cuentas = cargarCuentas();

  const boton = document.getElementById('google-accounts-btn');
  const panel = document.getElementById('google-panel');
  if (!boton || !panel) return;

  boton.addEventListener('click', (e) => {
    e.stopPropagation();
    if (panel.classList.contains('is-hidden')) abrirPanelGoogle();
    else cerrarPanelGoogle();
  });

  // Clic fuera del panel: lo cierra.
  document.addEventListener('click', (e) => {
    if (panel.classList.contains('is-hidden')) return;
    if (!e.target.closest('.google-panel-wrap')) cerrarPanelGoogle();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.classList.contains('is-hidden')) {
      cerrarPanelGoogle();
      boton.focus();
    }
  });

  const add = document.getElementById('google-add-cuenta');
  if (add) {
    add.addEventListener('click', () => {
      if (estado.cuentas.length >= CUENTAS_MAX) return;
      const nueva = {
        id: `c${Date.now().toString(36)}`,
        etiqueta: `Account ${estado.cuentas.length + 1}`,
        email: '',
        indice: estado.cuentas.length,
        activa: estado.cuentas.length === 0,
      };
      estado.cuentas.push(nueva);
      guardarCuentas();
      pintarCuentasGoogle();
    });
  }

  const gestionar = document.getElementById('google-gestionar');
  if (gestionar) {
    // El selector de cuentas real de Google, con las cuentas y los avatares de
    // verdad, es esta página. Se abre con un destino para que "continue" sirva.
    gestionar.addEventListener('click', () => {
      const destino = encodeURIComponent('https://www.google.com/');
      abrirUrl(`https://accounts.google.com/AccountChooser?continue=${destino}`);
    });
  }

  pintarCuentasGoogle();
}

function abrirPanelGoogle() {
  const panel = document.getElementById('google-panel');
  const boton = document.getElementById('google-accounts-btn');
  if (!panel) return;
  pintarCuentasGoogle();
  panel.classList.remove('is-hidden');
  if (boton) boton.setAttribute('aria-expanded', 'true');
}

function cerrarPanelGoogle() {
  const panel = document.getElementById('google-panel');
  const boton = document.getElementById('google-accounts-btn');
  if (!panel) return;
  panel.classList.add('is-hidden');
  if (boton) boton.setAttribute('aria-expanded', 'false');
}

/** Pinta la lista de cuentas y la rejilla de aplicaciones. */
function pintarCuentasGoogle() {
  pintarListaCuentas();
  pintarAppsGoogle();
  pintarAvatarCabecera();
}

function pintarListaCuentas() {
  const lista = document.getElementById('google-cuentas');
  if (!lista) return;

  lista.replaceChildren();

  (estado.cuentas || []).forEach((cuenta) => {
    const fila = document.createElement('li');
    fila.className = 'google-cuenta' + (cuenta.activa ? ' is-active' : '');

    // Botón del avatar: selecciona la cuenta con la que se abrirán las apps.
    const sel = document.createElement('button');
    sel.type = 'button';
    sel.className = 'google-cuenta-sel';
    sel.setAttribute('aria-pressed', cuenta.activa ? 'true' : 'false');
    sel.setAttribute('aria-label', `Use ${cuenta.etiqueta} for Google apps`);

    const inicial = crearElemento('span', 'google-cuenta-inicial', inicialCuenta(cuenta));
    sel.appendChild(inicial);
    sel.addEventListener('click', () => {
      (estado.cuentas || []).forEach((c) => {
        c.activa = c.id === cuenta.id;
      });
      guardarCuentas();
      pintarCuentasGoogle();
    });
    fila.appendChild(sel);

    const datos = document.createElement('div');
    datos.className = 'google-cuenta-datos';

    const etiqueta = document.createElement('input');
    etiqueta.type = 'text';
    etiqueta.className = 'google-cuenta-etiqueta';
    etiqueta.value = cuenta.etiqueta;
    etiqueta.setAttribute('aria-label', 'Account name');
    etiqueta.addEventListener('input', () => {
      cuenta.etiqueta = etiqueta.value;
      inicial.textContent = inicialCuenta(cuenta);
      guardarCuentas();
      pintarAvatarCabecera();
    });
    datos.appendChild(etiqueta);

    const email = document.createElement('input');
    email.type = 'email';
    email.className = 'google-cuenta-email';
    email.value = cuenta.email;
    email.placeholder = 'email (optional)';
    email.setAttribute('aria-label', 'Account email');
    email.addEventListener('input', () => {
      cuenta.email = email.value.trim();
      guardarCuentas();
    });
    datos.appendChild(email);

    fila.appendChild(datos);

    // Quitar: nunca se deja la lista vacía (haría falta al menos una ranura).
    if ((estado.cuentas || []).length > 1) {
      const quitar = document.createElement('button');
      quitar.type = 'button';
      quitar.className = 'google-cuenta-quitar';
      quitar.textContent = '×';
      quitar.setAttribute('aria-label', `Remove ${cuenta.etiqueta}`);
      quitar.addEventListener('click', () => {
        estado.cuentas = estado.cuentas.filter((c) => c.id !== cuenta.id);
        if (!estado.cuentas.some((c) => c.activa)) {
          estado.cuentas[0].activa = true;
        }
        guardarCuentas();
        pintarCuentasGoogle();
      });
      fila.appendChild(quitar);
    }

    lista.appendChild(fila);
  });
}

function inicialCuenta(cuenta) {
  const letra = (cuenta.etiqueta || '').trim().charAt(0);
  if (letra) return letra.toUpperCase();

  // Sin nombre, la inicial del correo dice más que un número de índice.
  const correo = (cuenta.email || '').trim().charAt(0);
  if (correo) return correo.toUpperCase();

  return String(Number.isFinite(cuenta.indice) ? cuenta.indice : '?');
}

function pintarAppsGoogle() {
  const contenedor = document.getElementById('google-apps');
  if (!contenedor) return;

  contenedor.replaceChildren();
  const cuenta = cuentaActiva();

  APLICACIONES_GOOGLE.forEach((app) => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'google-app';
    boton.title = cuenta ? `${app.nombre} — ${cuenta.etiqueta}` : app.nombre;

    const icono = document.createElement('span');
    icono.className = 'google-app-icon';
    icono.appendChild(iconoApp(app.icono, app.color));
    boton.appendChild(icono);

    boton.appendChild(crearElemento('span', 'google-app-nombre', app.nombre));

    boton.addEventListener('click', () => {
      const url = urlAppGoogle(app, cuentaActiva());
      if (url) abrirUrl(url);
    });

    contenedor.appendChild(boton);
  });
}

/** Inicial del avatar de la cabecera: la de la cuenta activa. */
function pintarAvatarCabecera() {
  const avatar = document.getElementById('google-avatar');
  if (!avatar) return;
  const cuenta = cuentaActiva();
  avatar.textContent = cuenta ? inicialCuenta(cuenta) : 'G';
}

// --------------------------------------------------- Gestión de extensiones

/*
 * Sección de la columna lateral que lista y gestiona las extensiones del
 * navegador. Equivale, en lo que la API permite, al menú de extensiones de
 * Chrome (chrome://extensions).
 *
 * LÍMITES REALES DE LA API (documentados por Chrome; no son carencias de esta
 * implementación, así que no se simulan ni se promising):
 *
 *  - NO existe ninguna API para INSTALAR una extensión. "Añadir" se resuelve
 *    abriendo la Chrome Web Store: el usuario busca y pulsa "Add to Chrome".
 *  - NO existe ninguna API para FIJAR una extensión en la barra de
 *    herramientas, ni para RECARGAR ("reparar") otra extensión.
 *    chrome.runtime.reload() sólo recarga ESTA extensión.
 *  - Los permisos, el acceso a sitios y el modo incógnito de otra extensión
 *    son de SÓLO LECTURA (ExtensionInfo.permissions / hostPermissions /
 *    incognito). Cambiarlos exige ir a la página de Detalles de Chrome.
 *  - chrome.management.setEnabled() debe llamarse desde un gesto del usuario
 *    y Chrome puede enseñar su propia confirmación.
 *  - chrome.management.uninstall() enseña el diálogo nativo de Chrome; si el
 *    usuario lo cancela, la promesa resuelve con false.
 *  - El iconUrl de otra extensión apunta a recursos chrome:// o
 *    chrome-extension:// de OTRO origen: nuestra CSP (img-src 'self' data:)
 *    no deja cargarlos. Por eso el icono es una pieza de puzzle propia.
 *
 * El permiso "management" es OPCIONAL a propósito: así la extensión se
 * instala sin el aviso "Manage your apps, extensions, and themes" y Chrome
 * pregunta sólo en el momento en que el usuario pulsa "Grant access…".
 */

const PERMISO_GESTION = 'management';
const URL_TIENDA = 'https://chromewebstore.google.com/';
const URL_PAGINA_EXTENSIONS = 'chrome://extensions/';

const estadoExtensiones = {
  // ¿Existe chrome.management en este contexto? Sólo dentro de Chrome, y
  // sólo con el permiso concedido.
  soportado: false,

  // ¿Está concedido el permiso "management"?
  permiso: false,

  // Extensiones que devuelve chrome.management.getAll().
  lista: [],

  // Extensión abierta en el modal de detalle.
  seleccionada: null,

  // ¿Ya están registrados los listeners de chrome.management?
  escuchando: false,
};

/** ¿Existe la API de gestión? (sólo dentro de Chrome y con el permiso). */
function apiGestionDisponible() {
  return (
    typeof chrome !== 'undefined' &&
    !!chrome.management &&
    typeof chrome.management.getAll === 'function'
  );
}

/** ¿Existe la API de permisos? (siempre presente dentro de una extensión). */
function apiPermisosDisponible() {
  return (
    typeof chrome !== 'undefined' &&
    !!chrome.permissions &&
    typeof chrome.permissions.contains === 'function'
  );
}

/**
 * Normaliza una llamada a la API de Chrome a promesa.
 *
 * En MV3 estas APIs ya devuelven promesas, pero se envuelven para que un
 * error sincrónico (o un API que aún no devuelva promesa) no reviente el
 * manejador del clic.
 */
function comoPromesa(fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') return r;
    return Promise.resolve(r);
  } catch (e) {
    return Promise.reject(e);
  }
}

/** ¿Es esta la propia extensión (la que está pintando la página)? */
function esPropiaExtension(ext) {
  if (!ext || !ext.id) return false;
  try {
    return !!(chrome.runtime && chrome.runtime.id && ext.id === chrome.runtime.id);
  } catch (_) {
    return false;
  }
}

/** Icono de pieza de puzzle (createElementNS; nada de imágenes externas). */
function iconoPuzzle(size) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute(
    'd',
    'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-2 .9-2 2v3.8h1.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7s2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11zM13 3.5c.28 0 .5.22.5.5V5h-1V4c0-.28.22-.5.5-.5z'
  );
  svg.appendChild(path);
  return svg;
}

function initExtensiones() {
  const refrescar = document.getElementById('extensions-refresh');
  if (refrescar) refrescar.addEventListener('click', () => comprobarPermisoExtension());

  const modal = document.getElementById('ext-modal');
  const cerrar = document.getElementById('ext-modal-cerrar');
  if (cerrar) cerrar.addEventListener('click', () => cerrarDetalleExtension());

  if (modal) {
    trampaDeFoco(modal);

    // Clic en el fondo (fuera de la caja) cierra el modal.
    modal.addEventListener('click', (e) => {
      if (e.target === modal) cerrarDetalleExtension();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (modal && !modal.classList.contains('is-hidden')) cerrarDetalleExtension();
  });

  const pagina = document.getElementById('extensions-page');
  if (pagina) pagina.addEventListener('click', () => abrirEnChrome(URL_PAGINA_EXTENSIONS));

  const form = document.getElementById('extensions-store-form');
  const consulta = document.getElementById('extensions-store-query');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = consulta ? String(consulta.value || '').trim() : '';
      // No hay API para instalar: se abre la Web Store para que el usuario
      // pulse "Add to Chrome" (Chrome pone el botón, no la extensión).
      abrirUrl(q ? `${URL_TIENDA}search/${encodeURIComponent(q)}` : URL_TIENDA);
    });
  }

  comprobarPermisoExtension();
}

/**
 * Comprueba si el permiso "management" está concedido y repinta en consecuencia.
 *
 * Se relee en cada refresco porque el usuario puede haberlo concedido o
 * revocado desde chrome://extensions sin recargar la página.
 */
async function comprobarPermisoExtension() {
  estadoExtensiones.soportado = apiGestionDisponible();

  if (!apiPermisosDisponible()) {
    // Fuera de la extensión (modo demo) no hay nada que conceder ni que leer.
    estadoExtensiones.permiso = false;
    pintarExtensiones();
    return;
  }

  try {
    estadoExtensiones.permiso = await comoPromesa(() =>
      chrome.permissions.contains({ permissions: [PERMISO_GESTION] })
    );
  } catch (_) {
    estadoExtensiones.permiso = false;
  }

  if (estadoExtensiones.permiso || apiGestionDisponible()) {
    // Si la API ya está expuesta, el permiso está concedido aunque contains()
    // no lo confirme: se listan las extensiones igualmente.
    estadoExtensiones.permiso = true;
    await cargarExtensiones();
    return;
  }

  pintarExtensiones();
}

/**
 * Pide el permiso "management" desde un clic del usuario.
 *
 * chrome.permissions.request() EXIGE un gesto del usuario: por eso la
 * llamada se hace de forma SÍNCRONA dentro del manejador del clic (no
 * después de ningún await). El diálogo de Chrome es nativo.
 */
async function solicitarPermisoGestion() {
  if (!apiPermisosDisponible()) return;

  let concedido = false;
  try {
    concedido = await comoPromesa(() =>
      chrome.permissions.request({ permissions: [PERMISO_GESTION] })
    );
  } catch (_) {
    concedido = false;
  }

  estadoExtensiones.permiso = !!concedido;

  if (estadoExtensiones.permiso && apiGestionDisponible()) {
    await cargarExtensiones();
  } else {
    pintarExtensiones();
  }
}

/** Aviso: falta el permiso "management". */
function avisoPermisoExtension() {
  const caja = crearElemento('div', 'ext-aviso');
  caja.appendChild(crearElemento('p', 'ext-aviso-titulo', 'Manage your extensions'));
  caja.appendChild(
    crearElemento(
      'p',
      'ext-aviso-texto',
      'Chrome asks for access before an extension can list and manage the others.'
    )
  );

  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'ext-aviso-boton';
  boton.textContent = 'Grant access…';
  boton.addEventListener('click', () => solicitarPermisoGestion());
  caja.appendChild(boton);
  return caja;
}

/** Aviso: el permiso está concedido pero la API aún no está expuesta. */
function avisoRecargaExtension() {
  const caja = crearElemento('div', 'ext-aviso');
  caja.appendChild(crearElemento('p', 'ext-aviso-titulo', 'Access granted'));
  caja.appendChild(
    crearElemento(
      'p',
      'ext-aviso-texto',
      'Reload the extension to finish activating extension management.'
    )
  );

  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'ext-aviso-boton is-neutro';
  boton.textContent = 'Reload';
  boton.addEventListener('click', () => {
    try {
      if (chrome.runtime && chrome.runtime.reload) chrome.runtime.reload();
    } catch (_) {
      // Sin runtime.reload no hay nada que recargar.
    }
  });
  caja.appendChild(boton);
  return caja;
}

/** Pinta la lista de extensiones (o el aviso que toque). */
function pintarExtensiones() {
  const cont = document.getElementById('extensions-list');
  if (!cont) return;

  cont.replaceChildren();

  if (!apiPermisosDisponible() && !apiGestionDisponible()) {
    cont.appendChild(
      crearElemento(
        'p',
        'ext-aviso-texto',
        'Extension management is only available inside Chrome.'
      )
    );
    return;
  }

  if (!estadoExtensiones.permiso) {
    cont.appendChild(avisoPermisoExtension());
    return;
  }

  if (!apiGestionDisponible()) {
    cont.appendChild(avisoRecargaExtension());
    return;
  }

  if (estadoExtensiones.lista.length === 0) {
    cont.appendChild(crearElemento('p', 'ext-aviso-texto', 'No extensions found.'));
    return;
  }

  estadoExtensiones.lista.forEach((ext) => cont.appendChild(crearFilaExtension(ext)));
}

/** Una fila: icono, nombre (abre el detalle) e interruptor. */
function crearFilaExtension(ext) {
  const fila = document.createElement('div');
  fila.className = 'ext-fila ' + (ext.enabled ? 'is-habilitada' : 'is-deshabilitada');

  const icono = document.createElement('span');
  icono.className = 'ext-icon';
  icono.appendChild(iconoPuzzle(16));
  fila.appendChild(icono);

  const nombre = document.createElement('button');
  nombre.type = 'button';
  nombre.className = 'ext-nombre';
  nombre.textContent = ext.name || ext.id;
  nombre.title = (ext.name || ext.id) + (ext.version ? ` · v${ext.version}` : '');
  nombre.addEventListener('click', () => abrirDetalleExtension(ext.id));
  fila.appendChild(nombre);

  if (esPropiaExtension(ext)) {
    fila.appendChild(crearElemento('span', 'ext-etiqueta', 'this'));
  }

  fila.appendChild(crearInterruptorExtension(ext));
  return fila;
}

/**
 * Interruptor de activar/desactivar.
 *
 * setEnabled() exige un gesto del usuario: por eso se atiende el 'click' (que
 * ya lleva el estado nuevo puesto) y no el 'change' (que ya no cuenta como
 * gesto). Si la API falla, el interruptor vuelve a su estado anterior.
 */
function crearInterruptorExtension(ext) {
  const etiqueta = document.createElement('label');
  etiqueta.className = 'ext-switch';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.checked = !!ext.enabled;
  input.setAttribute(
    'aria-label',
    `${ext.enabled ? 'Disable' : 'Enable'} ${ext.name || ext.id}`
  );

  if (esPropiaExtension(ext)) {
    // Una extensión no puede desactivarse a sí misma.
    input.disabled = true;
    input.title = 'This extension cannot turn itself off.';
  } else {
    input.addEventListener('click', () => {
      alternarEstadoExtension(ext, !!input.checked, input);
    });
  }

  etiqueta.appendChild(input);
  etiqueta.appendChild(crearElemento('span', 'ext-slider'));
  return etiqueta;
}

/** Activa o desactiva una extensión. */
async function alternarEstadoExtension(ext, habilitado, input) {
  if (!apiGestionDisponible()) return;

  try {
    await comoPromesa(() => chrome.management.setEnabled(ext.id, !!habilitado));
  } catch (_) {
    // La API ha fallado (o el usuario ha cancelado la confirmación nativa):
    // el interruptor vuelve a como estaba.
    if (input) input.checked = !habilitado;
    return;
  }

  await cargarExtensiones();
}

/** Lee la lista de extensiones y la pinta. */
async function cargarExtensiones() {
  if (!apiGestionDisponible()) {
    estadoExtensiones.lista = [];
    pintarExtensiones();
    return;
  }

  initEscuchaExtensiones();

  let lista = [];
  try {
    lista = await comoPromesa(() => chrome.management.getAll());
  } catch (_) {
    lista = [];
  }

  estadoExtensiones.lista = Array.isArray(lista) ? ordenarExtensiones(lista) : [];
  pintarExtensiones();

  // El modal de detalle, si estaba abierto, también se refresca.
  reconciliarModalExtension();
}

/**
 * El modal de detalle de una extensión estaba abierto y la lista acaba de
 * cambiar: hay que repintar los datos o cerrar el modal si la extensión ha
 * dejado de existir. Sin esto, desactivar una extensión desde el propio modal
 * dejaba el interruptor y los botones de antes, y al desinstalarla el detalle
 * seguía enseñando una extensión que ya no está.
 */
function reconciliarModalExtension() {
  const seleccionada = estadoExtensiones.seleccionada;
  if (!seleccionada) return;

  const fresca = estadoExtensiones.lista.find((e) => e && e.id === seleccionada.id);
  if (!fresca) {
    cerrarDetalleExtension();
    return;
  }

  estadoExtensiones.seleccionada = fresca;
  pintarDetalleExtension(fresca);
}

/** Esta extensión primero; el resto, por nombre. */
function ordenarExtensiones(lista) {
  return [...lista].sort((a, b) => {
    const propiaA = esPropiaExtension(a) ? 0 : 1;
    const propiaB = esPropiaExtension(b) ? 0 : 1;
    if (propiaA !== propiaB) return propiaA - propiaB;
    return compararTexto(a.name, b.name);
  });
}

/**
 * Escucha los eventos de instalación/desinstalación/activación.
 *
 * Sólo existen con el permiso concedido, así que se registran en el momento
 * de tenerlo (y sólo una vez).
 */
function initEscuchaExtensiones() {
  if (!apiGestionDisponible() || estadoExtensiones.escuchando) return;
  estadoExtensiones.escuchando = true;

  const recargar = () => {
    cargarExtensiones();
  };

  const m = chrome.management;
  if (m.onInstalled) m.onInstalled.addListener(recargar);
  if (m.onUninstalled) m.onUninstalled.addListener(recargar);
  if (m.onEnabled) m.onEnabled.addListener(recargar);
  if (m.onDisabled) m.onDisabled.addListener(recargar);
}

/** Quién tenía el foco al abrir el modal de una extensión. */
let focoModalExtensiones = null;

/** Abre el modal con el detalle de una extensión. */
function abrirDetalleExtension(id) {
  const ext = estadoExtensiones.lista.find((e) => e.id === id);
  if (!ext) return;

  focoModalExtensiones = document.activeElement || null;

  estadoExtensiones.seleccionada = ext;
  pintarDetalleExtension(ext);

  const modal = document.getElementById('ext-modal');
  if (modal) modal.classList.remove('is-hidden');
  aislarFondo();

  const cerrar = document.getElementById('ext-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus({ preventScroll: true });

  cargarAvisosPermiso(ext);
}

/** Cierra el modal de detalle. */
function cerrarDetalleExtension() {
  const modal = document.getElementById('ext-modal');
  const estabaAbierto = !!modal && !modal.classList.contains('is-hidden');
  if (modal) modal.classList.add('is-hidden');
  aislarFondo();
  estadoExtensiones.seleccionada = null;

  const cuerpo = document.getElementById('ext-modal-body');
  if (cuerpo) cuerpo.replaceChildren();
  const acciones = document.getElementById('ext-modal-acciones');
  if (acciones) acciones.replaceChildren();

  // El botón de cerrar acaba de desaparecer: el foco vuelve a la ficha.
  const origen = focoModalExtensiones;
  focoModalExtensiones = null;
  if (estabaAbierto && origen && typeof origen.focus === 'function' && document.contains(origen)) {
    origen.focus({ preventScroll: true });
  }
}

/** Rellena el modal con los datos de la extensión. */
function pintarDetalleExtension(ext) {
  const icono = document.getElementById('ext-modal-icon');
  if (icono) {
    icono.replaceChildren(iconoPuzzle(28));
  }

  const titulo = document.getElementById('ext-modal-title');
  if (titulo) titulo.textContent = ext.name || ext.id;

  const sub = document.getElementById('ext-modal-sub');
  if (sub) {
    const partes = [];
    if (ext.version) partes.push(`Version ${ext.version}`);
    if (ext.author) partes.push(ext.author);
    if (esPropiaExtension(ext)) partes.push('This extension');
    sub.textContent = partes.join(' · ');
  }

  const cuerpo = document.getElementById('ext-modal-body');
  if (cuerpo) {
    cuerpo.replaceChildren();
    cuerpo.appendChild(crearDato('Status', ext.enabled ? 'Enabled' : 'Disabled'));
    cuerpo.appendChild(crearDato('Type', tipoExtension(ext.type)));
    if (ext.version) cuerpo.appendChild(crearDato('Version', ext.version));
    if (ext.author) cuerpo.appendChild(crearDato('Author', ext.author));
    cuerpo.appendChild(crearDato('ID', ext.id, true));
    cuerpo.appendChild(
      crearDato('Incognito access', ext.incognito ? 'Allowed' : 'Not allowed')
    );
    cuerpo.appendChild(
      crearDato('Offline access', ext.offlineEnabled ? 'Yes' : 'No')
    );
    cuerpo.appendChild(
      crearDato(
        'Installed by default',
        ext.installedByDefault ? 'Yes' : 'No'
      )
    );
    if (ext.description) {
      cuerpo.appendChild(crearDato('Description', ext.description));
    }

    cuerpo.appendChild(crearElemento('p', 'ext-modal-seccion', 'Site access'));
    cuerpo.appendChild(crearListaEtiquetas(ext.hostPermissions));

    cuerpo.appendChild(crearElemento('p', 'ext-modal-seccion', 'Permissions'));
    cuerpo.appendChild(crearListaEtiquetas(ext.permissions));

    if (ext.optionalPermissions && ext.optionalPermissions.length > 0) {
      cuerpo.appendChild(
        crearElemento('p', 'ext-modal-seccion', 'Optional permissions')
      );
      cuerpo.appendChild(crearListaEtiquetas(ext.optionalPermissions));
    }
  }

  pintarAccionesExtension(ext);
}

/** Nombre legible del tipo de extensión. */
function tipoExtension(tipo) {
  if (tipo === 'app') return 'App';
  if (tipo === 'hosted_app') return 'Hosted app';
  if (tipo === 'theme') return 'Theme';
  return 'Extension';
}

/** Una fila "clave: valor" del modal. */
function crearDato(clave, valor, mono) {
  const fila = document.createElement('div');
  fila.className = 'ext-dato';
  fila.appendChild(crearElemento('span', 'ext-dato-clave', clave));
  fila.appendChild(
    crearElemento('span', 'ext-dato-valor' + (mono ? ' is-mono' : ''), valor)
  );
  return fila;
}

/** Lista de etiquetas (permisos, sitios); "None" si está vacía. */
function crearListaEtiquetas(valores) {
  const cont = document.createElement('div');
  cont.className = 'ext-dato-valor';

  if (!valores || valores.length === 0) {
    cont.classList.add('is-apagado');
    cont.textContent = 'None';
    return cont;
  }

  const tags = document.createElement('div');
  tags.className = 'ext-tags';
  valores.forEach((v) => tags.appendChild(crearElemento('span', 'ext-tag', v)));
  cont.appendChild(tags);
  return cont;
}

/**
 * Añade los avisos de permisos de Chrome (si los hay).
 *
 * Vienen de getPermissionWarningsById(), que es asíncrono: el modal ya está
 * abierto con el resto de datos y esta sección se engancha al final.
 */
async function cargarAvisosPermiso(ext) {
  if (!apiGestionDisponible() || !chrome.management.getPermissionWarningsById) return;

  let avisos = [];
  try {
    avisos = await comoPromesa(() => chrome.management.getPermissionWarningsById(ext.id));
  } catch (_) {
    avisos = [];
  }

  if (!avisos || avisos.length === 0) return;
  if (!estadoExtensiones.seleccionada || estadoExtensiones.seleccionada.id !== ext.id) {
    return; // el modal ya muestra otra extensión
  }

  const cuerpo = document.getElementById('ext-modal-body');
  if (!cuerpo) return;

  cuerpo.appendChild(crearElemento('p', 'ext-modal-seccion', 'Warnings'));
  cuerpo.appendChild(crearListaEtiquetas(Array.isArray(avisos) ? avisos : [avisos]));
}

/** Botón de acción del modal. */
function crearAccion(texto, clase, alPulsar) {
  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'ext-accion' + (clase ? ' ' + clase : '');
  boton.textContent = texto;
  boton.addEventListener('click', alPulsar);
  return boton;
}

/**
 * Acciones del modal: las del menú de extensiones de Chrome que la API
 * permite. Lo que Chrome hace a mano y la API no expone (fijar en la barra,
 * reparar, cambiar permisos) se llega desde "Details in Chrome".
 */
function pintarAccionesExtension(ext) {
  const cont = document.getElementById('ext-modal-acciones');
  if (!cont) return;
  cont.replaceChildren();

  if (!esPropiaExtension(ext)) {
    cont.appendChild(
      crearAccion(ext.enabled ? 'Disable' : 'Enable', 'is-principal', () =>
        alternarEstadoExtension(ext, !ext.enabled, null)
      )
    );
  }

  if (ext.optionsUrl) {
    cont.appendChild(
      crearAccion('Options', '', () => abrirPaginaOpciones(ext.id))
    );
  }

  cont.appendChild(
    crearAccion('Details in Chrome', '', () =>
      abrirEnChrome(`${URL_PAGINA_EXTENSIONS}?id=${encodeURIComponent(ext.id)}`)
    )
  );

  if (ext.homepageUrl) {
    cont.appendChild(
      crearAccion('Visit website', '', () => abrirUrl(ext.homepageUrl))
    );
  }

  if (ext.type === 'app' || ext.type === 'hosted_app') {
    cont.appendChild(
      crearAccion('Launch app', '', () => lanzarAppExtension(ext.id))
    );
  }

  if (!esPropiaExtension(ext)) {
    cont.appendChild(
      crearAccion('Remove', 'is-peligro', () => desinstalarExtension(ext))
    );
  }
}

/** Abre la página de opciones de una extensión (si la tiene). */
async function abrirPaginaOpciones(id) {
  if (!apiGestionDisponible() || !chrome.management.openExtensionOptionsPage) return;
  try {
    await comoPromesa(() => chrome.management.openExtensionOptionsPage(id));
  } catch (_) {
    // Sin página de opciones, o el navegador lo ha bloqueado.
  }
}

/**
 * Quita una extensión.
 *
 * showConfirmDialog: true → Chrome enseña SU diálogo nativo de confirmación.
 * Si el usuario lo cancela, la promesa resuelve con false y no se toca nada.
 */
async function desinstalarExtension(ext) {
  if (!apiGestionDisponible()) return;

  let quitada = false;
  try {
    quitada = await comoPromesa(() =>
      chrome.management.uninstall(ext.id, { showConfirmDialog: true })
    );
  } catch (_) {
    quitada = false;
  }

  if (!quitada) return; // el usuario ha cancelado

  cerrarDetalleExtension();
  await cargarExtensiones();
}

/** Lanza una app instalada (sólo las de tipo app/hosted_app). */
async function lanzarAppExtension(id) {
  if (!apiGestionDisponible() || !chrome.management.launchApp) return;
  try {
    await comoPromesa(() => chrome.management.launchApp(id));
  } catch (_) {
    // La app no se pudo lanzar.
  }
}

/**
 * Abre una URL interna de Chrome (chrome://extensions/...).
 *
 * Las páginas chrome:// no se pueden abrir con window.open desde una
 * extensión, pero sí con chrome.tabs.create. Si el navegador lo bloquea, se
 * devuelve false en lugar de fingir que se abrió.
 */
function abrirEnChrome(url) {
  const destino = urlSegura(url);
  if (!destino) return false;

  try {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url: destino, active: true });
      return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

// ------------------------------------------------- Marcadores de otros navegadores

/*
 * Sección de la columna izquierda que permite explorar e importar los
 * marcadores que el usuario tiene en OTROS navegadores instalados en el
 * equipo.
 *
 * ------------------------------------------------------------------------
 * POR QUÉ SE LEEN FICHEROS Y NO HAY UNA API
 *
 * Una extensión de Chrome no tiene acceso al disco: no hay `fs`, ni
 * `chrome.fileSystem`, ni ninguna API que devuelva los marcadores de otro
 * navegador. Chrome tiene su propio importador (chrome://settings/importData),
 * pero una extensión no puede dispararlo ni decidir qué se duplica.
 *
 * La lectura automática la hace el AYUDANTE NATIVO (native-host), un
 * programa de sólo lectura que conoce las rutas fijas de cada navegador y
 * habla con la extensión por native messaging: sin permisos nuevos en el
 * manifest. Como alternativa sin ayudante quedan un <input type="file">
 * para exportaciones (el usuario elige ese único fichero con el diálogo
 * nativo) y arrastrar el fichero encima del panel. Ya no se pide buscar
 * ninguna carpeta de perfil a mano.
 *
 * Formatos que se aceptan (ver bookmarks-import.js):
 *  - El fichero JSON "Bookmarks" de los navegadores basados en Chromium
 *    (Chrome, Edge, Brave, Opera, Vivaldi, Yandex).
 *  - La copia JSON de Firefox (bookmarkbackups/). Los marcadores vivos de
 *    Firefox están en places.sqlite, que es una base de datos binaria: NO
 *    se puede leer desde una extensión, así que se le dice al usuario que
 *    exporte a HTML en lugar de fingir que no hay nada.
 *  - Cualquier exportación HTML (formato Netscape), que es el universal.
 */

const IMPORT_MAX_NODOS = 2000;

/*
 * Tope de tamaño de un fichero que se lee entero en memoria.
 *
 * Un "Bookmarks" exportado ronda unos pocos MB; un fichero de 2 GB (elegido a
 * mano o soltado encima del panel) dejaba la pestaña sin memoria antes de poder
 * decir nada. El tope también se aplica a lo que sale de un .gz, que se
 * descomprime en flujo y podría crecer sin límite.
 */
const IMPORT_MAX_BYTES_FICHERO = 64 * 1024 * 1024;
const IMPORT_MAX_BYTES_DESCOMPRIMIDO = 128 * 1024 * 1024;

/* Cuántos ficheros se aceptan de una vez al soltarlos encima del panel. */
const IMPORT_MAX_FICHEROS_SOLTADOS = 20;

/*
 * Cuánto dura la lista de navegadores detectados sin volver a mirar el disco.
 *
 * Antes se reescaneaba en CADA pestaña nueva (esta página es la pestaña
 * nueva), aunque la caché fuera de hace un segundo: decenas de lecturas de
 * disco en el arranque, en segundo plano y sin indicador. Con la caché
 * fresca se usa tal cual, y "Rescan" siempre fuerza el escaneo.
 */
const IMPORT_TTL_ESCANEO_MS = 6 * 60 * 60 * 1000; // 6 h

/**
 * Estado del importador.
 *
 * `fuentes` son los navegadores detectados automáticamente (con su árbol ya
 * parseado) y `avisos` los que se detectaron pero no se pueden leer.
 * `ayudante` es el estado del ayudante nativo: 'ok' (instalado y respondiendo),
 * 'ausente' (no instalado), 'error' (instalado pero no contesta) o
 * 'comprobando'.
 */
const estadoImportacion = {
  // Fuentes detectadas (con su árbol ya parseado).
  fuentes: [],

  // Navegadores detectados pero sin fuente legible (Firefox sin copia, etc.).
  avisos: [],

  // Aviso del último escaneo (por qué falló, si falló).
  avisoEscaneo: null,

  // Momento del último escaneo con éxito.
  momentoEscaneo: null,

  // Qué se buscó en el último escaneo (para el diagnóstico).
  buscados: [],

  // Fuente abierta en el explorador.
  fuenteActiva: null,

  // Ids de los nodos marcados para importar.
  seleccion: new Set(),

  /*
   * Cuántos descendientes marcados hay bajo cada nodo.
   *
   * Antes, el estado de cada casilla se calculaba contando los descendientes
   * marcados del nodo, y eso se hacía al PINTAR cada fila: con 2 000 nodos
   * eran 2 000 recorridos del subárbol en cada clic (O(n·subárbol)).
   *
   * Ahora se lleva la cuenta al día: al marcar o desmarcar un nodo sólo se
   * tocan sus descendientes (que acaban de cambiar de estado) y sus
   * ancestros (cuyo recuento cambia). Con eso el estado de una casilla es un
   * `Map.get()`.
   */
  marcadosPorNodo: new Map(),

  /*
   * Filas pintadas del explorador: id del nodo -> su casilla.
   *
   * Permite actualizar las casillas EN SITIO al marcar o desmarcar, en vez de
   * reconstruir las 2 000 filas del árbol en cada clic.
   */
  filasImportacion: new Map(),

  // Índice id -> nodo de la fuente abierta (para subir por los ancestros).
  nodosPorId: new Map(),

  // Carpetas del árbol desplegadas en el explorador.
  expandidos: new Set(),

  /*
   * Carpeta de Chrome elegida como destino. Se recuerda para que reabrir el
   * explorador (para importar otro navegador) no devuelva el destino a la
   * opción por defecto y obligue a elegirlo otra vez.
   */
  destinoId: null,

  // Elemento que tenía el foco al abrir el explorador: se le devuelve al cerrar.
  focoOrigen: null,

  // Un escaneo de disco está en curso (para decirlo en la interfaz).
  escaneando: false,

  /*
   * Ayudante nativo opcional: { estado: 'ok'|'ausente'|'error'|'comprobando',
   * version, motivo }. Con él, la detección es de un clic.
   */
  ayudante: null,

  // Ping en curso (se comparte entre init y la reanudación).
  promesaAyudante: null,

  // ¿Están desplegadas las instrucciones de instalación del ayudante?
  ayudanteAyuda: false,

  importando: false,
};

/*
 * En IndexedDB se guardan las fuentes ya parseadas, para que la lista
 * sobreviva a las recargas.
 *
 * Esto es importante: la página de nueva pestaña se recarga en cada
 * pestaña nueva, así que si las fuentes vivieran sólo en memoria, el usuario
 * vería la lista vacía cada vez que abría una pestaña. Con la caché, la
 * lista está ahí al instante y el escaneo sólo hace falta para refrescarla.
 */
const IMPORT_BD = 'bookmarks-dashboard';
const IMPORT_BD_VERSION = 3;
const IMPORT_BD_FUENTES = 'fuentes';
const IMPORT_BD_PAPELERA = 'papelera';

/* --------------------------------------------------- Caché de fuentes (IndexedDB) */

function abrirBdImportacion() {
  return new Promise((resolver, rechazar) => {
    if (typeof indexedDB === 'undefined') {
      rechazar(new Error('IndexedDB no disponible'));
      return;
    }
    const peticion = indexedDB.open(IMPORT_BD, IMPORT_BD_VERSION);
    peticion.onupgradeneeded = () => {
      const bd = peticion.result;
      if (!bd.objectStoreNames.contains(IMPORT_BD_FUENTES)) {
        bd.createObjectStore(IMPORT_BD_FUENTES);
      }
      if (!bd.objectStoreNames.contains(IMPORT_BD_PAPELERA)) {
        bd.createObjectStore(IMPORT_BD_PAPELERA);
      }
    };
    peticion.onsuccess = () => resolver(peticion.result);
    peticion.onerror = () => rechazar(peticion.error);
  });
}

function leerDeAlmacen(almacen, clave) {
  return abrirBdImportacion().then(
    (bd) =>
      new Promise((resolver, rechazar) => {
        const tx = bd.transaction(almacen, 'readonly');
        const peticion = tx.objectStore(almacen).get(clave);
        peticion.onsuccess = () => resolver(peticion.result || null);
        peticion.onerror = () => rechazar(peticion.error);
      })
  );
}

function escribirEnAlmacen(almacen, clave, valor) {
  return abrirBdImportacion().then(
    (bd) =>
      new Promise((resolver, rechazar) => {
        const tx = bd.transaction(almacen, 'readwrite');
        tx.objectStore(almacen).put(valor, clave);
        tx.oncomplete = () => resolver();
        tx.onerror = () => rechazar(tx.error);
      })
  );
}

/** Todas las entradas de un almacén (para la papelera histórica). */
function leerTodasDeAlmacen(almacen) {
  return abrirBdImportacion().then(
    (bd) =>
      new Promise((resolver, rechazar) => {
        const tx = bd.transaction(almacen, 'readonly');
        const peticion = tx.objectStore(almacen).getAll();
        peticion.onsuccess = () => resolver(peticion.result || []);
        peticion.onerror = () => rechazar(peticion.error);
      })
  );
}

function borrarDeAlmacen(almacen, clave) {
  return abrirBdImportacion().then(
    (bd) =>
      new Promise((resolver, rechazar) => {
        const tx = bd.transaction(almacen, 'readwrite');
        tx.objectStore(almacen).delete(clave);
        tx.oncomplete = () => resolver();
        tx.onerror = () => rechazar(tx.error);
      })
  );
}

function vaciarAlmacen(almacen) {
  return abrirBdImportacion().then(
    (bd) =>
      new Promise((resolver, rechazar) => {
        const tx = bd.transaction(almacen, 'readwrite');
        tx.objectStore(almacen).clear();
        tx.oncomplete = () => resolver();
        tx.onerror = () => rechazar(tx.error);
      })
  );
}

/**
 * Guarda las fuentes parseadas para que la lista no desaparezca al recargar.
 *
 * El árbol de marcadores es JSON plano, así que se serializa sin problema.
 * El fichero original NO se guarda (es un objeto de la plataforma): sólo
 * sus datos ya interpretados.
 */
/**
 * El árbol que se guarda en la caché: SIN los campos derivados (`hijos` y
 * `padreId`). Los añade prepararArbol() al parsear, y su tamaño es el del
 * propio árbol: guardarlos duplicaba el almacenamiento en IndexedDB. Al
 * restaurar se vuelven a calcular, otra vez con prepararArbol().
 */
function podarArbolCache(nodo) {
  if (!nodo) return null;
  return {
    title: String(nodo.title || ''),
    url: String(nodo.url || ''),
    children: (Array.isArray(nodo.children) ? nodo.children : [])
      .map((hijo) => podarArbolCache(hijo))
      .filter(Boolean),
  };
}

async function guardarCacheFuentes(fuentes) {
  try {
    const serializables = fuentes.map((fuente) => ({
      id: fuente.id,
      formato: fuente.formato,
      navegador: fuente.navegador,
      clave: fuente.clave,
      perfil: fuente.perfil,
      etiqueta: fuente.etiqueta,
      detalle: fuente.detalle,
      ruta: fuente.ruta,
      cuentas: fuente.cuentas,
      arbol: podarArbolCache(fuente.arbol),
    }));
    await escribirEnAlmacen(IMPORT_BD_FUENTES, 'lista', {
      momento: Date.now(),
      fuentes: serializables,
    });
  } catch (_) {
    // Sin caché la lista sólo vivirá en memoria: no es grave.
  }
}

/** Recupera las fuentes de la última sesión. */
async function leerCacheFuentes() {
  try {
    const cache = await leerDeAlmacen(IMPORT_BD_FUENTES, 'lista');
    if (!cache || !Array.isArray(cache.fuentes)) return null;
    return cache;
  } catch (_) {
    return null;
  }
}

/** Borra la lista guardada (botón "Clear"). */
async function borrarCacheFuentes() {
  try {
    await escribirEnAlmacen(IMPORT_BD_FUENTES, 'lista', {
      momento: null,
      fuentes: [],
    });
  } catch (_) {
    // Sin caché no hay nada que borrar.
  }
}

/* Cliente del ayudante: ver ayudante.js (script clásico cargado antes que este). */

/** Estado del ayudante en la sección, con las instrucciones de instalación. */
function pintarAyudante() {
  const caja = document.getElementById('import-ayudante');
  if (!caja) return;

  const info =
    estadoImportacion.ayudante || { estado: 'sin-comprobar', version: '', motivo: '' };

  caja.replaceChildren();

  const texto = document.createElement('span');
  texto.className = 'imp-ayudante-estado';

  const desactualizado = ayudanteDesactualizado(info);

  if (info.estado === 'ok' && !desactualizado) {
    texto.textContent =
      'Helper active' +
      (info.version ? ' (v' + info.version + ')' : '') +
      ' — browsers are detected automatically.';
    caja.appendChild(texto);
    return;
  }

  if (info.estado === 'comprobando') {
    texto.textContent = 'Checking the helper…';
    caja.appendChild(texto);
    return;
  }

  /*
   * Antes de tocar la sección no se ha comprobado nada: decirlo es más honesto
   * que enseñar "not installed" (que era lo que pasaba al llegar aquí con el
   * estado vacío).
   */
  if (info.estado === 'sin-comprobar' || info.estado === 'desconocido') {
    texto.textContent = 'Helper status is checked the first time you use this section.';
    caja.appendChild(texto);
    return;
  }

  if (info.estado === 'ok') {
    texto.textContent =
      'Helper v' + info.version + ' is older than expected (v' +
      AYUDANTE_VERSION_ESPERADA + '). Update it with Setup below; ' +
      'detection still works for now.';
  } else if (info.estado === 'error') {
    texto.textContent =
      'The helper is installed but did not answer (' + (info.motivo || 'error') + ').';
  } else if (info.motivo === 'no-api') {
    texto.textContent =
      'This browser does not support the helper; use the two buttons below.';
  } else {
    texto.textContent =
      'Helper not installed. One-time setup makes detection automatic.';
  }
  caja.appendChild(texto);

  const acciones = document.createElement('div');
  acciones.className = 'imp-ayudante-acciones';

  // Sin ayudante, la instalación se enseña directamente: es lo único que hay
  // que hacer una vez, y esconderla tras un botón no ahorra ningún paso.
  if (info.estado !== 'ausente') {
    const alternar = document.createElement('button');
    alternar.type = 'button';
    alternar.className = 'imp-ayudante-btn';
    alternar.textContent = estadoImportacion.ayudanteAyuda ? 'Hide setup' : 'Setup';
    alternar.addEventListener('click', () => {
      estadoImportacion.ayudanteAyuda = !estadoImportacion.ayudanteAyuda;
      pintarAyudante();
    });
    acciones.appendChild(alternar);
  }

  if (info.estado === 'error') {
    const revisar = document.createElement('button');
    revisar.type = 'button';
    revisar.className = 'imp-ayudante-btn';
    revisar.textContent = 'Check again';
    revisar.addEventListener('click', () => {
      comprobarAyudante(true);
    });
    acciones.appendChild(revisar);
  }

  caja.appendChild(acciones);

  if (info.estado !== 'ausente' && !desactualizado && !estadoImportacion.ayudanteAyuda) return;

  const pasos = document.createElement('p');
  pasos.className = 'imp-ayudante-pasos';
  pasos.textContent =
    'In the extension folder, run this once (no admin needed). Then reload ' +
    'the extension in chrome://extensions.';
  caja.appendChild(pasos);

  const id = idDeLaExtension();
  const comando =
    'powershell -ExecutionPolicy Bypass -File .\\native-host\\install.ps1' +
    (id ? ' -ExtensionId ' + id : '');
  const pre = document.createElement('pre');
  pre.className = 'imp-ayudante-cmd';
  pre.textContent = comando;
  caja.appendChild(pre);

  const copiar = document.createElement('button');
  copiar.type = 'button';
  copiar.className = 'imp-ayudante-btn';
  copiar.textContent = 'Copy command';
  copiar.addEventListener('click', async () => {
    const copiado = await copiarTextoAyudante(comando);
    copiar.textContent = copiado ? 'Copied' : 'Select the command and copy it';
  });
  caja.appendChild(copiar);
}

/** Copia al portapapeles si el navegador lo permite (sin romper nada si no). */
async function copiarTextoAyudante(texto) {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch (_) {
    // Sin permiso de portapapeles: el usuario puede seleccionar el texto.
  }
  return false;
}

/* --------------------------------------------------------- Escaneo y permisos */

/**
 * Detecta los navegadores de este equipo, sin pedir ninguna carpeta.
 *
 * El único camino automático es el ayudante nativo: conoce las rutas fijas
 * de cada navegador y las lee sin diálogos. Si no está instalado NO se abre
 * ningún selector (buscar la carpeta de cada perfil era justo el paso a
 * eliminar): la sección enseña la instalación única en Setup, y quedan
 * “Import a file…” y el importador de Chrome como alternativas.
 */
async function detectarNavegadoresAutomaticamente() {
  if (await escanearConAyudante()) return true;

  // Si el ayudante está instalado pero ha fallado, escanearConAyudante ya ha
  // avisado del fallo concreto: no pisarlo con el aviso de instalación.
  const estadoAyudante =
    estadoImportacion.ayudante && estadoImportacion.ayudante.estado;
  if (estadoAyudante === 'error') {
    pintarAyudante();
    return false;
  }

  estadoImportacion.ayudanteAyuda = true;
  pintarAyudante();
  mostrarAvisoEscaneo(
    'Automatic detection needs the one-time helper setup below. After ' +
    'that, your browsers are found on their own — no folder picking.'
  );
  return false;
}

/** Aviso persistente sobre el último escaneo (éxito o problema). */
function mostrarAvisoEscaneo(texto) {
  estadoImportacion.avisoEscaneo = texto || null;
  pintarEstadoImportacion();
}

/**
 * Reanuda el escaneo.
 *
 * `soloCache` restaura la lista de la última sesión y se para ahí: es lo que se
 * hace al abrir la pestaña, para no despertar al ayudante ni recorrer discos sin
 * que el usuario haya tocado el importador. Sin esa opción (primer gesto o
 * "Rescan") sí se comprueba el ayudante y se reescanea si la caché no es fresca.
 */
async function reanudarEscaneo(opciones = {}) {
  const soloCache = !!opciones.soloCache;

  // 1) La lista de la última sesión, al instante.
  const cache = await leerCacheFuentes();
  let reciente = false;
  if (cache && cache.fuentes.length > 0) {
    /*
     * La caché guarda el árbol sin los campos derivados, así que al restaurar
     * se vuelven a calcular con prepararArbol(). Sin `hijos`/`padreId` el
     * explorador de la fuente no veía contenido y el árbol salía vacío, y los
     * recuentos de la fila quedaban obsoletos.
     */
    estadoImportacion.fuentes = cache.fuentes.map((fuente) => {
      if (fuente && fuente.arbol) {
        prepararArbol(fuente.arbol);
        fuente.cuentas = contarNodos(fuente.arbol.children);
      }
      return fuente;
    });
    estadoImportacion.momentoEscaneo = cache.momento || null;
    pintarFuentesImportacion();
    reciente = !!(cache.momento &&
      Date.now() - cache.momento < IMPORT_TTL_ESCANEO_MS);
  }

  // Sólo la caché: nada de procesos ni de discos hasta que haya un gesto.
  if (soloCache) {
    pintarEstadoImportacion();
    return;
  }

  /*
   * 2) Ayudante nativo: si está instalado y la caché ya no es fresca, se
   *    reescanea solo. Sin ayudante no hay nada más que escanear: la
   *    detección automática no puede leer el disco sin él, y abrir un
   *    selector de carpetas era justo lo que se quería eliminar.
   */
  if (!reciente && (await comprobarAyudante())) {
    if (await escanearConAyudante()) return;
  }

  pintarEstadoImportacion();
}

function initImportacion() {
  /*
   * El botón principal reescanea este equipo con el ayudante. Sin ayudante no
   * abre ningún selector: enseña la instalación única (ver
   * detectarNavegadoresAutomaticamente).
   */
  const scan = document.getElementById('import-scan');
  if (scan) scan.addEventListener('click', () => detectarNavegadoresAutomaticamente());

  const botonArchivo = document.getElementById('import-file');
  const archivo = document.getElementById('import-file-input');
  if (botonArchivo && archivo) botonArchivo.addEventListener('click', () => archivo.click());

  /*
   * El importador NATIVO de Chrome sí lista los navegadores instalados y sí
   * puede leer la base de datos de Firefox (places.sqlite), porque es código
   * nativo. Una extensión no puede hacerlo, pero sí puede abrir esa página
   * para el usuario. No deduplica y no deja explorar antes: es el plan B
   * para el caso de Firefox.
   */
  const nativo = document.getElementById('import-chrome');
  if (nativo) {
    nativo.addEventListener('click', () => {
      abrirEnChrome('chrome://settings/importData');
    });
  }

  if (archivo) {
    archivo.addEventListener('change', () => {
      const elegidos = archivo.files ? Array.from(archivo.files) : [];
      archivo.value = '';
      alElegirArchivo(elegidos).catch((e) => {
        estadoImportacion.avisos = [
          {
            navegador: '',
            perfil: '',
            mensaje:
              'That file could not be read (' +
              (e && e.message ? e.message : 'error') + ').',
          },
        ];
        pintarFuentesImportacion();
      });
    });
  }

  const refrescar = document.getElementById('import-refresh');
  if (refrescar) {
    refrescar.addEventListener('click', async () => {
      // "Clear" borra también la caché: si no, la lista volvería a aparecer
      // en la siguiente pestaña y el botón parecería no hacer nada.
      estadoImportacion.fuentes = [];
      estadoImportacion.avisos = [];
      estadoImportacion.fuenteActiva = null;
      estadoImportacion.momentoEscaneo = null;
      estadoImportacion.buscados = [];
      estadoImportacion.avisoEscaneo = null;
      await borrarCacheFuentes();
      pintarFuentesImportacion();
    });
  }

  const modal = document.getElementById('import-modal');
  const cerrar = document.getElementById('import-modal-cerrar');
  if (cerrar) cerrar.addEventListener('click', () => cerrarExploradorImportacion());

  const cancelar = document.getElementById('import-cancelar');
  if (cancelar) cancelar.addEventListener('click', () => cerrarExploradorImportacion());

  const ejecutar = document.getElementById('import-ejecutar');
  if (ejecutar) ejecutar.addEventListener('click', () => ejecutarImportacion());

  /*
   * La carpeta de destino se recuerda entre aperturas: importar de dos
   * navegadores seguidos es lo normal, y antes había que volver a elegirla.
   */
  const destino = document.getElementById('import-destino');
  if (destino) {
    destino.addEventListener('change', () => {
      estadoImportacion.destinoId = destino.value || null;
    });
  }

  if (modal) {
    trampaDeFoco(modal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) cerrarExploradorImportacion();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (modal && !modal.classList.contains('is-hidden')) cerrarExploradorImportacion();
  });

  /*
   * Arrastrar y soltar un fichero sobre la sección.
   *
   * Es la alternativa que siempre funciona sin ayudante: soltar la
   * exportación de un navegador (HTML, "Bookmarks" o la copia ".jsonlz4")
   * encima del panel.
   *
   * Se cuelga en la lista y en el bloque de detección, que es donde el usuario
   * está mirando.
   */
  const soltar = (destino) => {
    if (!destino) return;
    destino.addEventListener('dragover', (e) => {
      if (e.preventDefault) e.preventDefault();
    });
    destino.addEventListener('drop', (e) => {
      if (e.preventDefault) e.preventDefault();
      const files = e.dataTransfer ? e.dataTransfer.files : null;
      if (files && files.length) alElegirArchivo(files);
    });
  };

  const lista = document.getElementById('import-list');
  soltar(lista);
  soltar(document.getElementById('import-deteccion'));

  pintarFuentesImportacion();
  pintarAyudante();

  /*
   * El ayudante y el escaneo automático se despiertan con el PRIMER GESTO sobre
   * la sección, no al abrir la pestaña. Esta página es la pestaña nueva: antes,
   * cada pestaña arrancaba un proceso nativo (y, con la caché vieja, leía los
   * marcadores de todos los navegadores) aunque el usuario no fuera a importar
   * nada.
   *
   * Excepción: si el ayudante ya funcionó alguna vez en este equipo
   * (ayudanteDetectadoOk), el escaneo se reanuda solo al abrir la pestaña —
   * la caché de 6 horas sigue haciendo de cortafuegos, así que en la práctica
   * es una comprobación cada varias horas, no una por pestaña. Sin esa marca
   * no se despierta nada: en una instalación sin ayudante no tiene sentido
   * lanzar un ping en cada pestaña nueva.
   *
   * La caché sí se restaura al instante para que la lista aparezca sin esperar.
   */
  const zona =
    document.getElementById('panel-navegadores') ||
    document.getElementById('import-deteccion') ||
    document.getElementById('import-list');
  if (zona) {
    const despertar = () => {
      zona.removeEventListener('pointerdown', despertar);
      zona.removeEventListener('focusin', despertar);
      despertarImportacion();
    };
    zona.addEventListener('pointerdown', despertar);
    zona.addEventListener('focusin', despertar);
  }

  // La caché, al instante. El escaneo completo, sólo si el ayudante ya
  // funcionó aquí alguna vez (o con el primer gesto, vía despertarImportacion).
  reanudarEscaneo(ayudanteFuncionadoAlgunaVez() ? {} : { soloCache: true }).catch(() => {
    // Sin caché legible se queda el estado vacío; no hay nada que romper.
  });
}

/** Comprueba el ayudante y reanuda el escaneo: sólo con un gesto del usuario. */
let importacionDespertada = false;
function despertarImportacion() {
  if (importacionDespertada) return;
  importacionDespertada = true;
  comprobarAyudante()
    .then(() => reanudarEscaneo())
    .catch(() => {
      // Un fallo del escaneo ya se cuenta dentro; aquí sólo se evita la
      // promesa rechazada sin dueño.
    });
}

/**
 * Lee un fichero elegido por el usuario.
 *
 * Si viene comprimido (.gz) se descomprime con DecompressionStream, que es
 * lo que usa Firefox para algunas copias de seguridad.
 */
async function leerTextoArchivo(file) {
  if (!file) return '';

  /*
   * Antes de leer nada: un fichero enorme no se carga en memoria. El aviso
   * concreto lo da el camino que lo eligió (mensaje claro en la interfaz);
   * aquí se corta para que ningún camino pueda saltárselo.
   */
  if (Number(file.size) > IMPORT_MAX_BYTES_FICHERO) return '';

  const nombre = String(file.name || '').toLowerCase();

  /*
   * Firefox guarda sus copias de seguridad comprimidas con LZ4 en ficheros
   * ".jsonlz4": no es gzip ni el formato LZ4 estándar, sino el propio de
   * Firefox ("mozLz40"). Se descomprime aquí.
   */
  if (nombre.endsWith('.jsonlz4')) {
    try {
      const buffer = await file.arrayBuffer();
      return descomprimirFirefoxLz4(buffer) || '';
    } catch (_) {
      return '';
    }
  }

  if (nombre.endsWith('.gz')) {
    try {
      if (typeof DecompressionStream === 'undefined') return '';
      const flujo = file.stream().pipeThrough(new DecompressionStream('gzip'));
      const lector = flujo.getReader();
      const trozos = [];
      const decodificador = new TextDecoder();
      let bytes = 0;
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        /*
         * Un .gz pequeño puede expandirse a gigabytes (una "bomba"). Se corta
         * al pasar del tope en vez de esperar a que el navegador se quede sin
         * memoria; el lector se cancela para no seguir descomprimiendo.
         */
        bytes += value ? value.length : 0;
        if (bytes > IMPORT_MAX_BYTES_DESCOMPRIMIDO) {
          try { await lector.cancel(); } catch (_) { /* ya estaba cerrado */ }
          return '';
        }
        trozos.push(decodificador.decode(value, { stream: true }));
      }
      trozos.push(decodificador.decode());
      return trozos.join('');
    } catch (_) {
      return '';
    }
  }

  try {
    return await file.text();
  } catch (_) {
    return '';
  }
}

/**
 * Firma de una fuente: sus cuentas y sus primeras URLs.
 *
 * Sirve para saber si dos fuentes son EN REALIDAD el mismo navegador
 * importado por dos caminos distintos (por ejemplo, Edge con su botón y
 * Edge arrastrado desde el Explorador). Sin esto, la lista lo repetiría.
 */
function firmaFuente(fuente) {
  if (!fuente || !fuente.arbol) return '';

  const cuentas = fuente.cuentas || contarNodos(fuente.arbol.children);
  const urls = [];
  (function recorrer(nodos) {
    (nodos || []).forEach((nodo) => {
      if (!nodo) return;
      if (nodo.url && urls.length < 4) urls.push(nodo.url);
      if (nodo.children && nodo.children.length) recorrer(nodo.children);
    });
  })(fuente.arbol.children);

  if (!urls.length) return '';
  return cuentas.enlaces + '|' + cuentas.carpetas + '|' + urls.join('|');
}

/**
 * Añade fuentes nuevas a la lista sin perder las que ya había.
 *
 * Importar un navegador NO puede reemplazar a los demás: el objetivo es
 * verlos todos juntos, y el usuario va eligiendo uno detrás de otro. Si una
 * fuente ya estaba (mismo id), se sustituye por la nueva (más reciente).
 */
function mezclarFuentesImportacion(nuevas) {
  const porId = new Map();
  estadoImportacion.fuentes.forEach((f) => porId.set(f.id, f));

  (nuevas || []).forEach((f) => {
    const firma = firmaFuente(f);

    if (firma) {
      /*
       * ¿Es el mismo navegador que ya estaba, pero importado de otra forma?
       * Se actualiza el que había (conservando su nombre) y se quitan
       * todas las demás copias del mismo: si no, la lista lo repetiría.
       */
      let guardado = null;
      for (const [id, existente] of porId) {
        if (firmaFuente(existente) !== firma) continue;
        if (!guardado) {
          guardado = { id, existente };
        }
        porId.delete(id);
      }

      if (guardado) {
        porId.set(guardado.id, Object.assign({}, guardado.existente, f, {
          id: guardado.id,
          etiqueta: guardado.existente.etiqueta,
          navegador: guardado.existente.navegador,
          clave: guardado.existente.clave,
        }));
        return;
      }
    }

    porId.set(f.id, f);
  });

  estadoImportacion.fuentes = Array.from(porId.values());
}

/**
 * El usuario ha elegido una carpeta a mano: se buscan perfiles de navegadores.
 *
 * Cualquier final se DICE: antes, una carpeta que Chrome entregaba vacía
 * (o demasiado grande) dejaba la sección muda y parecía que el botón no
 * hacía nada. Ahora siempre hay un texto que explica qué se miró.
 */
/** Número con separador de miles, para leerlo de un vistazo. */
function formatearCantidad(n) {
  return Number(n || 0).toLocaleString('en-US');
}

/** El usuario ha elegido uno o varios ficheros exportados (o los ha soltado). */
async function alElegirArchivo(files) {
  const total = files && files.length ? files.length : 0;
  if (total === 0) return;

  const fuentes = [];
  const avisos = [];
  const hasta = Math.min(total, IMPORT_MAX_FICHEROS_SOLTADOS);

  /*
   * Se aceptan varios ficheros de una vez (soltar la exportación de Chrome y la
   * de Firefox encima del panel es lo natural). Antes sólo entraba `files[0]`
   * y el resto se perdía en silencio.
   */
  for (let i = 0; i < hasta; i++) {
    const file = files[i];
    if (!file) continue;

    if (Number(file.size) > IMPORT_MAX_BYTES_FICHERO) {
      avisos.push({
        navegador: file.name,
        perfil: '',
        mensaje:
          'That file is too large to import (' +
          Math.round(IMPORT_MAX_BYTES_FICHERO / (1024 * 1024)) +
          ' MB at most).',
      });
      continue;
    }

    const texto = await leerTextoArchivo(file);
    const arbol = parseBookmarkText(texto, file.name);

    if (!arbol) {
      avisos.push({
        navegador: file.name,
        perfil: '',
        mensaje:
          'That file is not a bookmarks export. Every browser can export to HTML; ' +
          'the Chromium-based ones also keep a JSON file called "Bookmarks".',
      });
      continue;
    }

    prepararArbol(arbol);

    /*
     * El rótulo depende del FORMATO, no del nombre del fichero: una copia de
     * Firefox se llama "bookmarks-2026-04-10_846_<hash>=.jsonlz4" y a nadie le
     * sirve ese nombre; lo que importa es saber de qué navegador es.
     */
    const formato = formatoDeTexto(texto);
    const nombreFuente =
      formato === IMPORT_FORMATO_FIREFOX
        ? 'Firefox'
        : formato === IMPORT_FORMATO_CHROMIUM
          ? 'Chromium profile'
          : file.name;

    fuentes.push({
      id: 'archivo:' + file.name,
      formato,
      navegador: nombreFuente,
      clave: 'archivo',
      perfil: '',
      etiqueta: nombreFuente,
      detalle: formato === IMPORT_FORMATO_HTML ? 'Imported file' : file.name,
      ruta: file.name,
      archivo: file,
      arbol,
      cuentas: contarNodos(arbol.children),
    });
  }

  if (total > hasta) {
    avisos.push({
      navegador: '',
      perfil: '',
      mensaje: 'Only the first ' + hasta + ' files of ' + total + ' were imported.',
    });
  }

  if (fuentes.length === 0) {
    estadoImportacion.avisos = avisos;
    pintarFuentesImportacion();
    return;
  }

  mezclarFuentesImportacion(fuentes);
  estadoImportacion.avisos = avisos;
  estadoImportacion.avisoEscaneo = null;
  estadoImportacion.momentoEscaneo = Date.now();
  await guardarCacheFuentes(estadoImportacion.fuentes);
  pintarFuentesImportacion();
}

/** Pinta las fuentes detectadas (o el texto que explica cómo hacerlo). */
function pintarFuentesImportacion() {
  const cont = document.getElementById('import-list');
  if (!cont) return;
  cont.replaceChildren();

  pintarEstadoImportacion();

  if (estadoImportacion.fuentes.length === 0) {
    if (estadoImportacion.momentoEscaneo !== null || estadoImportacion.avisoEscaneo) {
      // Se escaneó (o se intentó) y no salió nada: hay que decirlo, porque si
      // no el usuario no sabe si el botón falló o es que no hay nada que leer.
      cont.appendChild(crearDiagnosticoImportacion());
    } else {
      const texto = document.createElement('p');
      texto.className = 'imp-vacio';
      texto.appendChild(
        document.createTextNode(
          'No browsers yet. Install the helper (Setup below) and they are ' +
            'found automatically, or use “Import a file…” with an exported ' +
            'bookmarks file.'
        )
      );
      cont.appendChild(texto);
    }
  } else {
    estadoImportacion.fuentes.forEach((fuente) => {
      cont.appendChild(crearFilaFuente(fuente));
    });
  }

  (estadoImportacion.avisos || []).forEach((aviso) => {
    cont.appendChild(crearElemento('p', 'imp-aviso', aviso.mensaje));
  });
}

/**
 * Línea de estado de la sección.
 *
 * Dice siempre en qué punto está: si no se ha escaneado nunca, si se
 * detectaron navegadores y cuándo, si hay carpeta autorizada y se detectan
 * solos, o si el último intento falló (y por qué).
 */
function pintarEstadoImportacion() {
  const cont = document.getElementById('import-estado');
  if (!cont) return;

  const hayFuentes = estadoImportacion.fuentes.length > 0;
  const escaneando = !!estadoImportacion.escaneando;

  /*
   * El botón grande es la acción principal mientras no haya una detección
   * automática funcionando. Con el ayudante y fuentes ya detectadas, queda
   * sólo el "Rescan" de la línea de estado.
   */
  const ayudanteOk = !!(
    estadoImportacion.ayudante && estadoImportacion.ayudante.estado === 'ok'
  );

  const cta = document.getElementById('import-deteccion');
  if (cta) {
    cta.classList.toggle(
      'is-hidden',
      escaneando || (ayudanteOk && hayFuentes)
    );
  }

  const botonCta = document.getElementById('import-scan');
  if (botonCta) {
    botonCta.textContent = escaneando
      ? 'Scanning…'
      : 'Find browsers on this computer';
    botonCta.disabled = escaneando;
    botonCta.setAttribute('aria-busy', escaneando ? 'true' : 'false');
  }

  cont.replaceChildren();

  if (estadoImportacion.avisoEscaneo) {
    cont.classList.remove('is-hidden');
    cont.appendChild(
      crearElemento('span', 'imp-estado-texto', estadoImportacion.avisoEscaneo)
    );
    return;
  }

  if (!hayFuentes && estadoImportacion.momentoEscaneo === null && !escaneando) {
    cont.classList.add('is-hidden');
    return;
  }

  cont.classList.remove('is-hidden');

  let texto;
  if (escaneando) {
    texto = 'Scanning your browsers…';
  } else if (hayFuentes) {
    texto = estadoImportacion.fuentes.length + ' browser' +
      (estadoImportacion.fuentes.length === 1 ? '' : 's') + ' found' +
      (ayudanteOk ? ' · automatic' : '');
  } else {
    texto = 'No browsers found yet';
  }
  cont.appendChild(crearElemento('span', 'imp-estado-texto', texto));

  if (estadoImportacion.momentoEscaneo) {
    const fecha = new Date(estadoImportacion.momentoEscaneo);
    const hh = String(fecha.getHours()).padStart(2, '0');
    const mm = String(fecha.getMinutes()).padStart(2, '0');
    cont.appendChild(
      crearElemento('span', 'imp-estado-cuando', 'last scan ' + hh + ':' + mm)
    );
  }

  // Con el ayudante, el reescaneo va aquí.
  if (ayudanteOk && !escaneando) {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'imp-estado-btn';
    boton.textContent = 'Rescan';
    boton.addEventListener('click', () => detectarNavegadoresAutomaticamente());
    cont.appendChild(boton);
  }
}

/**
 * Explicación de un escaneo que no ha encontrado nada.
 *
 * Dice qué se ha buscado (rutas conocidas del ayudante) y reintenta la
 * detección automática. Sin ayudante, Setup enseña la instalación única;
 * ningún camino pide buscar una carpeta.
 */
function crearDiagnosticoImportacion() {
  const caja = document.createElement('div');
  caja.className = 'imp-vacio';

  caja.appendChild(
    document.createTextNode(
      'Nothing found. Looked for Edge, Brave, Opera, Vivaldi, Yandex, Chrome ' +
        'and Firefox in their usual profile folders. If the helper is not ' +
        'installed yet, the one-time Setup below makes this automatic; you ' +
        'can also import an exported file.'
    )
  );

  const buscados = estadoImportacion.buscados || [];
  if (buscados.length > 0) {
    const lista = document.createElement('p');
    lista.className = 'imp-estado-cuando';
    lista.textContent = buscados
      .map((b) => b.navegador + ' (' + b.ruta + ')')
      .join(' · ');
    caja.appendChild(lista);
  }

  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'imp-estado-btn';
  boton.textContent = 'Find browsers on this computer';
  boton.addEventListener('click', () => detectarNavegadoresAutomaticamente());
  caja.appendChild(boton);

  return caja;
}

/** Una fuente detectable: avatar, nombre, perfil y número de enlaces. */
function crearFilaFuente(fuente) {
  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'imp-fila';

  boton.appendChild(crearElemento('span', 'imp-avatar', inicialesFuente(fuente)));

  const datos = crearElemento('div', 'imp-datos');
  datos.appendChild(
    crearElemento('span', 'imp-nombre', fuente.etiqueta || fuente.navegador)
  );
  if (fuente.detalle) {
    datos.appendChild(crearElemento('span', 'imp-detalle', fuente.detalle));
  }
  boton.appendChild(datos);

  if (fuente.cuentas) {
    boton.appendChild(crearElemento('span', 'imp-count', String(fuente.cuentas.enlaces)));
  }

  boton.addEventListener('click', () => abrirExploradorImportacion(fuente));
  return boton;
}

/** Iniciales del navegador, para el avatar. */
function inicialesFuente(fuente) {
  const palabras = String(fuente.navegador || '?')
    .split(/[\s-]+/)
    .filter(Boolean);
  if (palabras.length === 0) return '?';
  if (palabras.length === 1) return palabras[0].slice(0, 2).toUpperCase();
  return (palabras[0][0] + palabras[1][0]).toUpperCase();
}

/** Abre el explorador de una fuente. */
function abrirExploradorImportacion(fuente) {
  if (!fuente || !fuente.arbol) return;

  // Para devolver el foco al cerrar: quien abrió el modal fue una fila.
  estadoImportacion.focoOrigen = document.activeElement || null;

  estadoImportacion.fuenteActiva = fuente;
  estadoImportacion.seleccion = new Set();
  estadoImportacion.expandidos = new Set();
  // Recuentos y filas: son de esta fuente, se rehacen desde cero.
  estadoImportacion.marcadosPorNodo = new Map();
  estadoImportacion.filasImportacion = new Map();
  // Índice id -> nodo: permite subir por los ancestros sin recorrer el árbol.
  estadoImportacion.nodosPorId = indexarPorId(fuente.arbol);

  const titulo = document.getElementById('import-modal-title');
  if (titulo) titulo.textContent = fuente.etiqueta || fuente.navegador;

  const sub = document.getElementById('import-modal-sub');
  if (sub) {
    const cuentas = fuente.cuentas || contarNodos(fuente.arbol.children);
    sub.textContent =
      cuentas.enlaces + ' bookmarks · ' + cuentas.carpetas + ' folders · ' +
      (fuente.ruta || '');
  }

  poblarDestinosImportacion();
  pintarArbolImportacion();
  actualizarResumenImportacion();

  const modal = document.getElementById('import-modal');
  if (modal) modal.classList.remove('is-hidden');
  aislarFondo();

  const cerrar = document.getElementById('import-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus({ preventScroll: true });
}

/** Cierra el explorador. */
function cerrarExploradorImportacion() {
  const modal = document.getElementById('import-modal');
  const estabaAbierto = !!modal && !modal.classList.contains('is-hidden');
  if (modal) modal.classList.add('is-hidden');
  aislarFondo();

  estadoImportacion.fuenteActiva = null;
  estadoImportacion.seleccion = new Set();
  estadoImportacion.expandidos = new Set();
  estadoImportacion.marcadosPorNodo = new Map();
  estadoImportacion.filasImportacion = new Map();
  estadoImportacion.nodosPorId = new Map();
  estadoImportacion.importando = false;

  /*
   * Al ocultar el modal, el elemento enfocado desaparece y el foco se cae al
   * <body>: quien navega con el teclado vuelve al principio de la página. Se
   * devuelve a la fila del navegador que abrió el explorador.
   */
  const origen = estadoImportacion.focoOrigen;
  estadoImportacion.focoOrigen = null;
  if (estabaAbierto && origen && typeof origen.focus === 'function' && document.contains(origen)) {
    origen.focus({ preventScroll: true });
  }
}

/**
 * Destinos posibles dentro de Chrome.
 *
 * Se sacan de la lista de carpetas que el panel ya tiene (padreId === null
 * son las carpetas raíz de Chrome; las de padreId apuntando a una raíz son
 * las de primer nivel del usuario). No hace falta volver a pedir el árbol.
 */
function poblarDestinosImportacion() {
  const select = document.getElementById('import-destino');
  if (!select) return;

  select.replaceChildren();

  /*
   * Las carpetas raíz de Chrome son las que NO cuelgan de otra carpeta. El
   * id del padre puede venir como null o no venir (los datos de ejemplo del
   * modo demo no lo llevan), así que se comprueban las dos formas.
   */
  const esRaiz = (c) => c.padreId === null || c.padreId === undefined;
  const raices = estado.foldersList.filter(esRaiz);
  const idsRaiz = new Set(raices.map((c) => c.id));
  const primeros = estado.foldersList.filter(
    (c) => c.padreId && idsRaiz.has(c.padreId)
  );

  if (raices.length > 0) {
    const grupo = document.createElement('optgroup');
    grupo.label = 'Chrome folders';
    raices.forEach((c) => {
      const opcion = crearElemento('option', null, c.title || '(untitled)');
      opcion.value = c.id;
      grupo.appendChild(opcion);
    });
    select.appendChild(grupo);
  }

  if (primeros.length > 0) {
    const grupo = document.createElement('optgroup');
    grupo.label = 'Folders';
    primeros.slice(0, 50).forEach((c) => {
      const opcion = crearElemento('option', null, c.title || '(untitled)');
      opcion.value = c.id;
      grupo.appendChild(opcion);
    });
    select.appendChild(grupo);
  }

  /*
   * Se respeta el destino que el usuario ya había elegido (importar de varios
   * navegadores seguidos es lo normal). Sólo se cae al valor por defecto la
   * primera vez o si esa carpeta ya no existe.
   *
   * Ojo: NO se usa el atributo `selected`. En HTML ese atributo se evalúa por
   * PRESENCIA, así que `selected="false"` seleccionaría la opción. Se fija la
   * propiedad, que es la que manda.
   */
  const opciones = Array.from(select.querySelectorAll('option'));
  if (opciones.length === 0) return;

  const recordada = opciones.find((o) => o.value === estadoImportacion.destinoId);
  // Por defecto, la segunda carpeta raíz (suele ser "Other bookmarks").
  const elegida = recordada || opciones[Math.min(1, opciones.length - 1)];

  elegida.selected = true;
  estadoImportacion.destinoId = elegida.value;
}

/**
 * Carpeta de destino elegida.
 *
 * En el navegador se lee `select.value`; recorrer las opciones marcadas es
 * el respaldo para cuando el elemento no implementa el getter (así el
 * arnés de test puede ejercitar la importación entera).
 */
function destinoImportacionSeleccionado(select) {
  if (!select) return null;
  if (select.value) return select.value;

  const opciones = select.querySelectorAll('option');
  for (const opcion of opciones) {
    if (opcion.selected) return opcion.value;
  }
  return opciones.length > 0 ? opciones[0].value : null;
}

/** Pinta el árbol de la fuente con sus casillas. */
function pintarArbolImportacion() {
  const cont = document.getElementById('import-tree');
  if (!cont) return;

  // Igual que en la columna lateral: el árbol se reconstruye en cada cambio,
  // así que el foco se guarda antes y se devuelve después.
  const foco = recordarFocoArbol(cont);

  cont.replaceChildren();
  // Las filas pintadas cambian: el registro se rehace con ellas.
  estadoImportacion.filasImportacion = new Map();

  const fuente = estadoImportacion.fuenteActiva;
  if (!fuente || !fuente.arbol) return;

  const presupuesto = { n: IMPORT_MAX_NODOS };
  cont.appendChild(construirNodosImportacion(fuente.arbol.children, presupuesto));

  if (presupuesto.n <= 0) {
    cont.appendChild(
      crearElemento('p', 'imp-vacio', 'Showing the first items only.')
    );
  }

  restaurarFocoArbol(cont, foco);
}

/** Construye recursivamente las filas del árbol de importación. */
function construirNodosImportacion(nodos, presupuesto) {
  const cont = document.createElement('div');
  cont.className = 'imp-hijos';

  for (const nodo of nodos || []) {
    if (!nodo) continue;
    if (presupuesto.n <= 0) break;
    presupuesto.n--;

    /*
     * Carpeta es el nodo que NO tiene url, no el que tiene hijos: el criterio
     * anterior pintaba una carpeta vacía como un marcador (con su etiqueta de
     * "unsupported" o de "in Chrome") y el resumen la contaba como un enlace
     * inválido más.
     */
    const esCarpeta = !nodo.url;
    const tieneHijos = !!(nodo.hijos && nodo.hijos.length > 0);
    const seleccion = estadoSeleccionNodo(nodo);

    const fila = crearElemento('div', 'imp-nodo' + (esCarpeta ? ' is-padre' : ''));

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'imp-check';
    /*
     * El estado sale de lo que cuelga del nodo, no de su propio id: así una
     * carpeta con todos los hijos desmarcados aparece vacía y una marcada a
     * medias aparece indeterminada, sin quedarse `checked` a la vez.
     */
    check.checked = seleccion === 'todo';
    check.indeterminate = seleccion === 'parte';
    check.setAttribute('data-nodo-id', nodo.id);
    check.setAttribute('data-nodo-rol', 'check');
    check.setAttribute('aria-label', nodo.title || nodo.url || 'bookmark');
    check.addEventListener('change', () => alternarNodoImportacion(nodo, check.checked));
    fila.appendChild(check);

    // Registro de la fila: para poder actualizarla en sitio al marcar.
    estadoImportacion.filasImportacion.set(nodo.id, { check, nodo });

    const twisty = document.createElement('button');
    twisty.type = 'button';
    twisty.className =
      'imp-twisty' + (estadoImportacion.expandidos.has(nodo.id) ? ' is-expandido' : '');
    twisty.textContent = '▸';
    twisty.disabled = !tieneHijos;
    twisty.setAttribute('data-nodo-id', nodo.id);
    twisty.setAttribute('data-nodo-rol', 'twisty');
    twisty.setAttribute(
      'aria-expanded',
      estadoImportacion.expandidos.has(nodo.id) ? 'true' : 'false'
    );
    twisty.setAttribute(
      'aria-label',
      (estadoImportacion.expandidos.has(nodo.id) ? 'Collapse ' : 'Expand ') +
        (nodo.title || 'folder')
    );
    twisty.addEventListener('click', () => alternarExpandidoImportacion(nodo.id));
    fila.appendChild(twisty);

    /*
     * El título de un marcador es un ENLACE de verdad: se puede abrir en una
     * pestaña nueva mientras se miran los favoritos del otro navegador. Antes
     * era un span que sólo marcaba/desmarcaba, así que pulsar «no abría nada»
     * y parecía que el clic estaba roto. La casilla sigue siendo lo que
     * selecciona para importar.
     */
    const textoDeNodo = nodo.title || nodo.url || '(untitled)';
    if (!esCarpeta && nodo.url && urlImportable(nodo.url)) {
      const enlace = document.createElement('a');
      enlace.className = 'imp-etiqueta imp-etiqueta-enlace';
      enlace.setAttribute('href', nodo.url);
      enlace.setAttribute('target', '_blank');
      enlace.setAttribute('rel', 'noopener noreferrer');
      enlace.textContent = textoDeNodo;
      enlace.title = nodo.url;
      reforzarApertura(enlace, nodo.url);
      fila.appendChild(enlace);
    } else {
      const etiqueta = crearElemento('span', 'imp-etiqueta', textoDeNodo);
      etiqueta.title = nodo.url || nodo.title || '';
      etiqueta.addEventListener('click', () => {
        const nuevo = !estadoImportacion.seleccion.has(nodo.id);
        alternarNodoImportacion(nodo, nuevo);
      });
      fila.appendChild(etiqueta);
    }

    // Marca de duplicado: se compara contra lo que YA hay en Chrome.
    if (!esCarpeta && nodo.url) {
      if (!urlImportable(nodo.url)) {
        // javascript:, file:, ftp:... no se pueden crear en Chrome.
        fila.appendChild(
          crearElemento('span', 'imp-marca is-duplicado', 'unsupported')
        );
      } else {
        const duplicado = catalogoUrlsChrome().has(normUrlDeNodo(nodo));
        fila.appendChild(
          crearElemento(
            'span',
            'imp-marca ' + (duplicado ? 'is-duplicado' : 'is-nuevo'),
            duplicado ? 'in Chrome' : 'new'
          )
        );
      }
    }

    cont.appendChild(fila);

    if (tieneHijos && estadoImportacion.expandidos.has(nodo.id)) {
      cont.appendChild(construirNodosImportacion(nodo.hijos, presupuesto));
    }
  }

  return cont;
}

/**
 * URL normalizada de un nodo, calculada una sola vez.
 *
 * La normalización hace un `new URL()`, que no es gratis: el explorador la
 * necesita al pintar cada fila (marca de duplicado) y otra vez al calcular el
 * resumen, así que se cachea en el propio nodo.
 */
function normUrlDeNodo(nodo) {
  if (!nodo) return '';
  if (typeof nodo.normUrl === 'string') return nodo.normUrl;
  nodo.normUrl = normalizarUrl(nodo.url);
  return nodo.normUrl;
}

/** Cuántos descendientes tiene un nodo (0 si no se sabe). */
function totalDescendientesDe(nodo) {
  if (!nodo) return 0;
  if (typeof nodo.totalDescendientes === 'number') return nodo.totalDescendientes;
  // Árboles que no pasaron por prepararArbol(): se cuenta sobre la marcha.
  return idsDescendientes(nodo).length;
}

/** Ids de los ancestros de un nodo, del más cercano a la raíz. */
function idsAncestrosDeNodo(nodo) {
  const ids = [];
  if (!nodo) return ids;
  const indice = estadoImportacion.nodosPorId;
  if (!indice) return ids;

  let actual = nodo;
  const vistos = new Set();
  while (actual && actual.padreId && !vistos.has(actual.padreId)) {
    vistos.add(actual.padreId);
    ids.push(actual.padreId);
    actual = indice.get(actual.padreId);
  }
  return ids;
}

/**
 * Marca o desmarca un nodo (y, si es una carpeta, todo su contenido).
 *
 * Se actualizan tres cosas:
 *  - el conjunto de ids marcados,
 *  - el recuento de descendientes marcados de cada nodo afectado,
 *  - las casillas ya pintadas (en sitio, sin reconstruir el árbol).
 */
function alternarNodoImportacion(nodo, marcado) {
  if (!nodo) return;

  const ids = [nodo.id].concat(idsDescendientes(nodo));

  /*
   * Sólo cuentan los nodos que CAMBIAN de estado: si un hijo ya estaba
   * marcado, marcar la carpeta no lo vuelve a marcar y su padre no tiene que
   * sumar ese nodo otra vez.
   */
  let cambios = 0;
  const cambiados = [];
  ids.forEach((id) => {
    const estaba = estadoImportacion.seleccion.has(id);
    if (marcado === estaba) return;
    if (marcado) estadoImportacion.seleccion.add(id);
    else estadoImportacion.seleccion.delete(id);
    cambiados.push(id);
    cambios++;
  });

  if (cambios > 0) {
    /*
     * El recuento del propio nodo sube con los descendientes que han cambiado
     * (él mismo no es descendiente suyo); el de cada ancestro sube con todos.
     * Al desmarcar, los mismos números van en negativo.
     */
    const signo = marcado ? 1 : -1;
    const propios = cambiados.filter((id) => id !== nodo.id).length;
    ajustarContador(nodo.id, propios * signo);
    idsAncestrosDeNodo(nodo).forEach((id) => ajustarContador(id, cambios * signo));
  }

  actualizarCasillasImportacion(cambiados, nodo);
  actualizarResumenImportacion();
}

/** Suma (o resta) una cantidad al recuento de descendientes marcados. */
function ajustarContador(id, delta) {
  const actual = estadoImportacion.marcadosPorNodo.get(id) || 0;
  const nuevo = actual + delta;
  if (nuevo > 0) estadoImportacion.marcadosPorNodo.set(id, nuevo);
  else estadoImportacion.marcadosPorNodo.delete(id);
}

/**
 * Refleja en las casillas pintadas el cambio de selección.
 *
 * Antes se reconstruía el árbol entero (hasta 2 000 filas) en cada clic. Ahora
 * sólo se tocan las filas afectadas: las del nodo y sus descendientes (que
 * acaban de cambiar de estado) y las de sus ancestros (cuyo resumen cambia).
 */
function actualizarCasillasImportacion(cambiados, nodo) {
  const ids = new Set(cambiados || []);
  if (nodo) {
    ids.add(nodo.id);
    idsAncestrosDeNodo(nodo).forEach((id) => ids.add(id));
  }

  ids.forEach((id) => {
    const fila = estadoImportacion.filasImportacion.get(id);
    if (!fila || !fila.check) return;
    const estado = estadoSeleccionNodo(fila.nodo);
    fila.check.checked = estado === 'todo';
    fila.check.indeterminate = estado === 'parte';
  });
}

/** Despliega o repliega una carpeta del explorador. */
function alternarExpandidoImportacion(id) {
  if (estadoImportacion.expandidos.has(id)) estadoImportacion.expandidos.delete(id);
  else estadoImportacion.expandidos.add(id);
  pintarArbolImportacion();
}

/**
 * Estado de selección de un nodo, contando lo que cuelga de él.
 *
 * Devuelve 'todo', 'nada' o 'parte'. Se calcula desde el RECUENTO de
 * descendientes marcados (no desde el id del propio nodo) porque es lo único
 * que no se queda obsoleto cuando el usuario marca y desmarca hijos sueltos.
 *
 * El recuento se lleva al día al marcar o desmarcar (ver `alternarNodoImportacion`),
 * así que aquí no hay que recorrer el subárbol: antes se hacía, y con 2 000
 * nodos eso son 2 000 recorridos por cada fila pintada.
 */
function estadoSeleccionNodo(nodo) {
  if (!nodo) return 'nada';

  const total = totalDescendientesDe(nodo);
  if (total === 0) {
    return estadoImportacion.seleccion.has(nodo.id) ? 'todo' : 'nada';
  }

  const marcados = estadoImportacion.marcadosPorNodo.get(nodo.id) || 0;
  if (marcados <= 0) return 'nada';
  if (marcados >= total) return 'todo';
  return 'parte';
}

/** ¿Está la carpeta marcada a medias? */
function estadoIndeterminado(nodo) {
  return estadoSeleccionNodo(nodo) === 'parte';
}

/** ¿Hay algo marcado dentro de esta carpeta? */
function tieneSeleccionados(nodo) {
  if (!nodo) return false;
  return (estadoImportacion.marcadosPorNodo.get(nodo.id) || 0) > 0;
}

/**
 * Cuenta lo que se va a importar y lo que se va a descartar.
 *
 * "Lo que ya existe en el navegador actual" se descarta comparando la URL
 * normalizada, así que https://ejemplo.com/ y https://ejemplo.com?utm_source=x
 * cuentan como el mismo marcador.
 */
function calcularResumenImportacion() {
  const resumen = { seleccionadas: 0, nuevas: 0, duplicadas: 0, invalidas: 0 };
  const fuente = estadoImportacion.fuenteActiva;
  if (!fuente || !fuente.arbol) return resumen;

  /*
   * Los duplicados se cuentan DOS veces: los que ya estaban en Chrome y los
   * que se repiten dentro de la propia fuente.
   *
   * El catálogo de Chrome se CONSULTA, no se copia: antes se hacía
   * `new Set(catalogo)` en cada actualización del resumen, y con 10 000
   * marcadores en Chrome eso son 10 000 inserciones por cada clic en una
   * casilla.
   */
  const enChrome = catalogoUrlsChrome();
  const vistos = new Set();

  (function rec(nodos) {
    (nodos || []).forEach((nodo) => {
      if (!nodo) return;
      const marcado = estadoImportacion.seleccion.has(nodo.id);

      /*
       * Carpeta = el nodo sin url, tenga o no hijos. Con el criterio anterior
       * una carpeta vacía se colaba como un marcador y acababa contando entre
       * las descartadas del resumen.
       */
      if (!nodo.url) {
        if (nodo.hijos && nodo.hijos.length) rec(nodo.hijos);
        return;
      }

      if (!marcado) return;
      resumen.seleccionadas++;

      if (!urlImportable(nodo.url)) {
        resumen.invalidas++;
        return;
      }

      const norm = normUrlDeNodo(nodo);
      if (enChrome.has(norm) || vistos.has(norm)) {
        resumen.duplicadas++;
        return;
      }
      vistos.add(norm);
      resumen.nuevas++;
    });
  })(fuente.arbol.children);

  return resumen;
}

/** Actualiza el pie del explorador: cuántos se importan y cuántos se saltan. */
function actualizarResumenImportacion() {
  const cont = document.getElementById('import-resumen');
  if (!cont) return;

  const resumen = calcularResumenImportacion();
  cont.replaceChildren();

  if (resumen.seleccionadas === 0) {
    cont.appendChild(crearElemento('span', null, 'Nothing selected yet.'));
  } else {
    cont.appendChild(crearElemento('strong', null, String(resumen.nuevas)));
    cont.appendChild(
      document.createTextNode(
        ' new of ' + resumen.seleccionadas + ' selected · ' +
          resumen.duplicadas + ' skipped (already in Chrome or repeated)'
      )
    );
    if (resumen.invalidas > 0) {
      cont.appendChild(
        document.createTextNode(' · ' + resumen.invalidas + ' unsupported')
      );
    }
  }

  const boton = document.getElementById('import-ejecutar');
  if (boton) {
    boton.disabled = resumen.nuevas === 0;
    boton.textContent = resumen.nuevas > 0 ? 'Import ' + resumen.nuevas : 'Import';
  }
}

/*
 * Cuántos marcadores se crean a la vez.
 *
 * `chrome.bookmarks.create` es una llamada asíncrona por marcador: esperarlas
 * de una en una hacía que importar 2 000 enlaces tardara 2 000 rondas. Se
 * lanzan en tandas, igual que el borrado (que ya lo hacía así).
 */
const TOPE_CREACION_PARALELA = 8;

/**
 * Calcula qué se va a crear, en qué orden y dentro de qué carpeta.
 *
 * Se hace ANTES de crear nada, y es lo que permite lanzar las creaciones en
 * paralelo sin perder la deduplicación: el primero que aparece gana, y ese
 * orden es el del árbol (en profundidad, como antes).
 *
 * Una carpeta que se queda vacía no se crea: antes se creaba y luego se
 * borraba, con dos llamadas por carpeta inútil.
 */
function planDeImportacion(nodos, existentes) {
  const plan = { marcadores: [], carpetas: [] };

  (function rec(lista, destino) {
    (lista || []).forEach((nodo) => {
      if (!nodo) return;
      const marcado = estadoImportacion.seleccion.has(nodo.id);

      if (nodo.hijos && nodo.hijos.length) {
        /*
         * Una carpeta se crea si cuelga algo seleccionado de ella, NO si ella
         * misma está marcada. Marcar un enlace suelto o una subcarpeta no
         * marca a sus ancestros, así que exigir `marcado` aquí hacía que la
         * importación no creara absolutamente nada en el caso más normal.
         */
        if (!tieneSeleccionados(nodo)) return;

        const sub = { titulo: nodo.title || '(untitled)', marcadores: [], carpetas: [] };
        rec(nodo.hijos, sub);

        // Si dentro no va a entrar nada (todo duplicado o no importable), la
        // carpeta sobra: no se crea.
        if (sub.marcadores.length === 0 && sub.carpetas.length === 0) return;

        destino.carpetas.push(sub);
        return;
      }

      if (!marcado) return;
      if (!urlImportable(nodo.url)) return;

      const norm = normalizarUrl(nodo.url);
      if (existentes.has(norm)) return; // ya existe: se descarta

      existentes.add(norm);
      destino.marcadores.push({ url: nodo.url, titulo: nodo.title || norm });
    });
  })(nodos, plan);

  return plan;
}

/** Crea un marcador y devuelve si ha funcionado. */
function crearMarcador(marcador, parentId) {
  return new Promise((resolver) => {
    try {
      Promise.resolve(
        comoPromesa(() =>
          chrome.bookmarks.create({
            parentId,
            title: marcador.titulo,
            url: marcador.url,
          })
        )
      ).then(
        () => resolver(true),
        () => resolver(false)
      );
    } catch (_) {
      resolver(false);
    }
  });
}

/**
 * Ejecuta el plan: crea las carpetas y sus marcadores.
 *
 * Los marcadores de una misma carpeta van en tandas; las carpetas se crean una
 * detrás de otra (cada una con sus marcadores en tandas). Así el número de
 * llamadas en vuelo está acotado y una carpeta profunda no dispara mil
 * peticiones a la vez.
 */
async function ejecutarPlan(plan, parentId, setTexto, contador) {
  for (let inicio = 0; inicio < plan.marcadores.length; inicio += TOPE_CREACION_PARALELA) {
    const tanda = plan.marcadores.slice(inicio, inicio + TOPE_CREACION_PARALELA);
    const salidas = await Promise.all(tanda.map((m) => crearMarcador(m, parentId)));
    salidas.forEach((exito) => {
      if (exito) contador.creadas++;
      else contador.fallos++;
    });
    setTexto('Importing… ' + contador.creadas);
  }

  // Las carpetas hermanas se crean en paralelo (cada una espera a su propia
  // creación antes de recursar dentro): el orden de llegada lo da Chrome, el
  // contenido de cada una no depende de las demás.
  await Promise.all(
    plan.carpetas.map(async (sub) => {
      let nueva = null;
      try {
        nueva = await chrome.bookmarks.create({ parentId, title: sub.titulo });
      } catch (_) {
        contador.fallos++;
        return;
      }
      await ejecutarPlan(sub, nueva.id, setTexto, contador);
    })
  );
}

/**
 * Importa lo seleccionado.
 *
 * Todo lo importado cae en una carpeta nueva ("Imported from <navegador>")
 * dentro del destino elegido: así queda ordenado y se puede borrar de una
 * vez si no era lo que se quería.
 *
 * Los duplicados se descartan DOS veces: los que ya estaban en Chrome y los
 * que se repiten dentro de la propia fuente (el conjunto se va llenando con
 * lo que se acaba de crear).
 */
async function ejecutarImportacion() {
  if (estadoImportacion.importando) return;

  const fuente = estadoImportacion.fuenteActiva;
  if (!fuente || !fuente.arbol) return;

  const resumen = calcularResumenImportacion();
  if (resumen.nuevas === 0) return;

  const select = document.getElementById('import-destino');
  const destinoId = destinoImportacionSeleccionado(select);
  if (!destinoId) return;

  estadoImportacion.importando = true;

  /*
   * Mientras creamos marcadores, sus eventos no aportan nada: el estado no
   * conoce los nodos nuevos y cada uno reprogramaba repintados. Se acalla la
   * misma vía que usa la importación de Chrome y al final se refresca UNA vez.
   */
  importandoPropio = true;

  const boton = document.getElementById('import-ejecutar');
  const setTexto = (texto) => {
    if (boton) boton.textContent = texto;
  };
  setTexto('Importing…');

  const existentes = new Set(catalogoUrlsChrome());
  const plan = planDeImportacion(fuente.arbol.children, existentes);

  const contador = { creadas: 0, fallos: 0 };
  let carpeta = null;

  try {
    carpeta = await chrome.bookmarks.create({
      parentId: destinoId,
      title: 'Imported from ' + (fuente.navegador || 'other browser'),
    });
    await ejecutarPlan(plan, carpeta.id, setTexto, contador);
  } catch (_) {
    contador.fallos++;
  }

  const creadas = contador.creadas;
  const fallos = contador.fallos;

  estadoImportacion.importando = false;
  importandoPropio = false;
  programarRefresco();

  /*
   * Si no ha entrado nada, la carpeta destino no puede quedarse ahí vacía y
   * el usuario tiene que saberlo: antes el modal se cerraba igual y parecía
   * que todo había ido bien.
   */
  if (creadas === 0) {
    if (carpeta) {
      try {
        await chrome.bookmarks.remove(carpeta.id);
      } catch (_) {
        // Nada que hacer: se queda vacía, pero se avisa igualmente.
      }
    }
    setTexto('Import');
    mostrarResultadoImportacion(
      fallos > 0
        ? 'Nothing was imported: the browser refused to create the bookmarks (' +
            fallos + ' errors). Your bookmarks have not been modified.'
        : 'Nothing was imported: everything selected was already in Chrome.'
    );
    return;
  }

  cerrarExploradorImportacion();

  /*
   * El aviso dice DÓNDE ha caído lo importado. El panel no mueve al usuario a
   * otra carpeta (a propósito), así que sin este dato parece que no se ha
   * importado nada cuando el destino no es la carpeta que se está viendo.
   */
  const destino = (estado.foldersList || []).find((c) => c.id === destinoId);
  mostrarAvisoEscaneo(
    'Imported ' + creadas + ' bookmark' + (creadas === 1 ? '' : 's') +
      (fallos > 0 ? ' · ' + fallos + ' skipped' : '') +
      (carpeta && carpeta.title ? ' into “' + carpeta.title + '”' : '') +
      (destino && destino.title ? ' · ' + destino.title : '')
  );

  // El árbol de Chrome ha cambiado: se relee SIN sacar al usuario de la
  // carpeta en la que estaba (loadBookmarks() siempre volvía a la raíz y
  // dejaba el título y el breadcrumb apuntando a otro sitio).
  refrescarVistaActual();
}

/** Muestra un mensaje dentro del explorador de importación (sustituye al pie). */
function mostrarResultadoImportacion(texto) {
  const cont = document.getElementById('import-resumen');
  if (!cont) return;
  cont.replaceChildren();
  cont.appendChild(crearElemento('strong', null, 'Nothing imported.'));
  cont.appendChild(document.createTextNode(' ' + String(texto || '')));
}

/*
 * ---------------------------------------------------------------- Comprobación
 * de enlaces guardados.
 *
 * Lista los marcadores que apuntan a algo que ya no existe: un vídeo borrado,
 * una página que contesta 404, un perfil cerrado. Se pueden borrar de uno en
 * uno o por grupos (por dominio, por carpeta o por tipo de problema).
 *
 * La lógica está en link-check.js (lógica pura, sin DOM ni red); aquí va el
 * cableado: el botón, el modal con sus casillas y el `fetch` de verdad.
 *
 * Dos cosas que conviene no pasar por alto:
 *
 *  - El permiso de red es Opcional y se pide CON EL GESTO DEL USUARIO: el
 *    manifest no añade permisos de base. Sin gesto, `permissions.request`
 *    falla y aquí no se consulta nada.
 *
 *  - Nada que no se haya comprobado se declara "roto". Un 403 puede ser el
 *    sitio cerrándonos la puerta a nosotros, y un `chrome://` no tiene
 *    respuesta HTTP: se lista como aviso o como "no comprobable".
 */

/** Clave de localStorage donde se guardan los problemas detectados. */
const CLAVE_ALMACEN_COMPROBACION = 'enlacesComprobados';

/** Los resultados duran 7 días; después se vuelven a pedir. */
const VIDA_COMPROBACION_DIAS = 7;

/** Máximo de problemas guardados (la lista no puede crecer indefinidamente). */
const TOPE_ALMACEN_COMPROBACION = 500;

const estadoComprobacion = {
  // ¿El permiso de red está concedido? Se relee en cada refresco.
  permisoRed: false,

  // ¿Se está comprobando ahora mismo?
  activa: false,

  // Bandera de "Stop": la cola de link-check.js la consulta entre tanda y tanda.
  senal: null,

  // Resultados de la última comprobación (incluidos los sanos, para el recuento).
  resultados: [],

  // URLs distintas que se pidieron en el último intento.
  unidades: 0,

  // Progreso: unidades terminadas y total.
  hechos: 0,
  totalUnidades: 0,

  // Motivo del último fallo o aviso (sin permiso, sin árbol, tope alcanzado…).
  aviso: null,

  // Momento del último intento, para la línea de estado.
  momento: null,

  // Modal abierto con la lista de problemas.
  abierto: false,
  focoOrigen: null,

  // Agrupación de la lista: 'dominio' | 'carpeta' | 'problema'.
  agrupar: 'dominio',

  // ids de marcador seleccionados (un mismo problema puede estar en dos ids).
  seleccion: new Set(),

  // Grupos desplegados en el modal.
  expandidos: new Set(),

  // Recuento de la última pasada.
  resumen: { total: 0, sanos: 0, rotos: 0, avisos: 0, noComprobables: 0 },
};

/** ¿Están disponibles las funciones de comprobación (link-check.js bien)? */
function moduloDeComprobacionDisponible() {
  return typeof prepararEnlacesDelArbol === 'function' &&
    typeof comprobarEnlaces === 'function';
}

/** ¿Se puede pedir por red? (fetch y temporizador, necesarios para la red) */
function redDisponible() {
  return typeof fetch === 'function' && typeof AbortController === 'function';
}

/** Origen que hace falta para poder pedir una URL cualquiera. */
function origenDeRed() {
  const manifiesto = chrome.runtime.getManifest();
  const opcional = (manifiesto && manifiesto.optional_host_permissions) || [];
  return opcional.length > 0 ? opcional[0] : '<all_urls>';
}

/* Más hosts que esto en un solo diálogo es peor que pedir el comodín. */
const RED_MAX_ORIGENES = 20;

/**
 * Orígenes concretos de los marcadores guardados, para pedir lo justo.
 *
 * El comodín de todos los sitios concede acceso a TODAS las webs. Con una
 * biblioteca normal basta con los hosts que el usuario ya tiene: se pide
 * `https://host/*` (y `http://` si el marcador es http). Si hay demasiados
 * orígenes, o el árbol aún no está cargado, se cae al comodín: un diálogo con
 * 50 hosts es peor que uno solo.
 */
function origenesDeRed() {
  const origenes = new Set();
  const urls = estado.urlsChromeCrudas || [];
  for (const url of urls) {
    try {
      const u = new URL(String(url));
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      /*
       * Un host local no se comprueba (se marca `red-local`), así que tampoco
       * hay por qué pedir permiso para él: el diálogo no debe nombrar la LAN.
       */
      if (typeof esDominioLocal === 'function' && esDominioLocal(u.hostname)) continue;
      origenes.add(u.protocol + '//' + u.host + '/*');
      if (origenes.size > RED_MAX_ORIGENES) return [origenDeRed()];
    } catch (_) {
      // URL rara: no aporta origen.
    }
  }
  if (origenes.size === 0) return [origenDeRed()];
  return Array.from(origenes);
}

/** ¿El permiso de red está concedido? */
async function comprobarPermisoDeRed() {
  if (!apiPermisosDisponible()) {
    estadoComprobacion.permisoRed = false;
    return false;
  }
  try {
    estadoComprobacion.permisoRed = !!(await comoPromesa(() =>
      chrome.permissions.contains({ origins: origenesDeRed() })
    ));
  } catch (_) {
    estadoComprobacion.permisoRed = false;
  }
  return estadoComprobacion.permisoRed;
}

/**
 * Pide el permiso de red desde un clic del usuario.
 *
 * Igual que `solicitarPermisoGestion`: la llamada va SIN NINGÚN await por
 * delante, dentro del propio manejador del clic, porque Chrome sólo admite
 * `permissions.request()` si el pedido viene de un gesto del usuario.
 */
async function solicitarPermisoDeRed() {
  if (!apiPermisosDisponible()) return false;

  let concedido = false;
  try {
    concedido = !!(await comoPromesa(() =>
      chrome.permissions.request({ origins: origenesDeRed() })
    ));
  } catch (_) {
    concedido = false;
  }

  estadoComprobacion.permisoRed = !!concedido;
  estadoComprobacion.aviso = concedido
    ? null
    : 'Chrome did not allow web access, so nothing was checked.';
  pintarEstadoDeLaComprobacion();
  return estadoComprobacion.permisoRed;
}

/**
 * Petición real.
 *
 * `fetch` a pelo, sin cabeceras propias: cualquier cabecera rara fuerza un
 * preflight CORS y el sitio se niega. `credentials: 'omit'` (no tenemos porqué
 * mandar cookies) y `cache: 'no-store'` para que conteste el servidor, no la
 * copia que guardó Chrome.
 *
 * Devuelve siempre un objeto plano: la página entera no cabe en memoria si no
 * se pidió el cuerpo (`pedirTexto`).
 */
async function solicitarDeRed(url, opciones = {}) {
  if (!redDisponible()) return { error: 'sin-red' };

  const temporizadorMs = Number(opciones.temporizadorMs) || 0;
  let senalDeCorte = null;
  let cuentaAtras = null;

  if (temporizadorMs > 0) {
    const control = new AbortController();
    senalDeCorte = control.signal;
    cuentaAtras = setTimeout(() => control.abort(), temporizadorMs);
  }

  try {
    const respuesta = await fetch(String(url), {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      signal: senalDeCorte || undefined,
    });

    const cabeceras = respuesta && respuesta.headers;
    const tipoContenido = String(
      (cabeceras && typeof cabeceras.get === 'function' && cabeceras.get('content-type')) || ''
    );

    const salida = {
      estado: Number(respuesta.status) || 0,
      tipoContenido,
      urlFinal: String((respuesta && respuesta.url) || url),
      texto: '',
    };

    /*
     * El cuerpo sólo se lee si hace falta y si parece una página: los vídeos
     * pesan gigabytes y no aportan nada. `COMPROBACION_TOPE_TEXTO` vive en
     * link-check.js y protege de una respuesta de tamaño imposible.
     */
    /*
     * El redirect puede acabar en una dirección privada aunque la URL pedida no
     * lo fuera: un marcador manipulado (o importado de un HTML ajeno) puede
     * apuntar a un router de la LAN. El estado se informa, pero su HTML no se
     * lee como si fuera una página pública.
     */
    const finalEsLocal =
      typeof esDominioLocal === 'function' &&
      typeof dominioDe === 'function' &&
      esDominioLocal(dominioDe(salida.urlFinal));

    if (opciones.pedirTexto && !finalEsLocal && /text\/html|application\/xml|text\/plain/i.test(tipoContenido)) {
      const longitud = Number(cabeceras && cabeceras.get('content-length')) || 0;
      if (longitud <= COMPROBACION_TOPE_TEXTO) {
        const bruto = typeof respuesta.text === 'function' ? await respuesta.text() : '';
        salida.texto = String(bruto || '').slice(0, COMPROBACION_TOPE_TEXTO);
      }
    }
    return salida;
  } catch (error) {
    if (error && String(error.name) === 'AbortError') return { error: 'tiempo-limite' };
    return { error: 'sin-conexion', detalle: String((error && error.message) || '') };
  } finally {
    if (cuentaAtras !== null) clearTimeout(cuentaAtras);
  }
}

/**
 * Árbol de marcadores en promesa (el formato de callbacks de Chrome importa).
 *
 * Con { cache: true } reutiliza el snapshot del último getTree mientras no
 * haya eventos que lo invaliden (ver snapshotArbolVigente). Sin esa opción
 * pide el árbol nuevo, como siempre.
 */
function obtenerArbolDeMarcadores(opciones) {
  if (opciones && opciones.cache) {
    const vigente = snapshotArbolVigente();
    if (vigente) return Promise.resolve([vigente]);
  }

  return new Promise((resolver) => {
    chrome.bookmarks.getTree((tree) => {
      const err = ultimoError();
      if (err || !Array.isArray(tree) || tree.length === 0) resolver(null);
      else {
        ultimoArbolRaiz = tree[0];
        ultimoArbolVersion = versionContenido;
        resolver(tree);
      }
    });
  });
}

/** ids de todos los marcadores que existen ahora mismo en Chrome. */
async function idsDeMarcadoresVivos() {
  if (!apiDisponible()) return null;
  // Sin caché a propósito: esta lista decide qué se puede borrar.
  const arbol = await obtenerArbolDeMarcadores();
  if (!arbol) return null;

  const vivos = new Set();
  /*
   * Sin tope: esta lista es la que decide qué problemas siguen sirviendo. Si se
   * quedara en los COMPROBACION_TOPE_ENLACES de la comprobación, el marcador que
   * pasa del tope aparecería como "ya no existe" y su resultado guardado se
   * tiraría de la lista sin avisar, aunque el marcador siga en Chrome.
   */
  const preparado = prepararEnlacesDelArbol(arbol, { tope: Number.MAX_SAFE_INTEGER });
  (preparado.enlaces || []).forEach((e) => vivos.add(e.id));
  (preparado.noComprobables || []).forEach((e) => vivos.add(e.id));
  return vivos;
}

/* ------------------------------------------------------ Arranque y cancelación */

/*
 * Refresco de progreso acoplado.
 *
 * `alAvanzar` se oye una vez por dirección distinta ( hasta 3 000) y cada
 * repintado vuelve a agrupar la lista entera y a rehacer la columna: con la
 * pasada en marcha el trabajo total se iba de las manos y la interfaz se
 * quedaba sin responder. Se pinta como mucho cada REFRESCO_PROGRESO_MS; el
 * último aviso, si queda en cola, se cancela al terminar la pasada, que es el
 * punto donde se pinta el resultado final de verdad.
 */
const REFRESCO_PROGRESO_MS = 150;

const refrescoDeProgreso = {
  pendiente: null, // temporizador en cola (null: no hay nada esperado)
  ultimo: 0, // momento del último pintado
  llamadas: 0, // avisos de progreso recibidos (pruebas mediante)
  pintados: 0, // repintados hechos
};

/** Pinta el progreso, como mucho una vez cada REFRESCO_PROGRESO_MS. */
function programarPintadoDeLaComprobacion() {
  refrescoDeProgreso.llamadas++;
  if (refrescoDeProgreso.pendiente !== null) return;

  const ahora = Date.now();
  const espera = REFRESCO_PROGRESO_MS - (ahora - refrescoDeProgreso.ultimo);
  if (espera <= 0) {
    refrescoDeProgreso.ultimo = ahora;
    refrescoDeProgreso.pintados++;
    pintarEstadoDeLaComprobacion();
    return;
  }

  refrescoDeProgreso.pendiente = setTimeout(() => {
    refrescoDeProgreso.pendiente = null;
    refrescoDeProgreso.ultimo = Date.now();
    refrescoDeProgreso.pintados++;
    pintarEstadoDeLaComprobacion();
  }, espera);
}

/** Descarta el repintado en cola: lo que venga ahora se pinta de una vez. */
function cancelarPintadoDeLaComprobacion() {
  if (refrescoDeProgreso.pendiente !== null) {
    clearTimeout(refrescoDeProgreso.pendiente);
    refrescoDeProgreso.pendiente = null;
  }
}

/** Lanza la comprobación (la la manda el botón del modal). */
async function lanzarComprobacionDeEnlaces() {
  if (estadoComprobacion.activa) return;

  if (!moduloDeComprobacionDisponible()) {
    estadoComprobacion.aviso = 'The link checker did not load.';
    pintarEstadoDeLaComprobacion();
    return;
  }

  // El permiso es opcional: sin gesto previo no se pide nada y se avisa.
  if (!estadoComprobacion.permisoRed) await comprobarPermisoDeRed();

  if (!estadoComprobacion.permisoRed) {
    estadoComprobacion.aviso = 'Web access is not allowed yet: Chrome will ask again when you check.';
    pintarEstadoDeLaComprobacion();
    return;
  }

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!arbol) {
    estadoComprobacion.aviso = 'Your bookmarks could not be read.';
    pintarEstadoDeLaComprobacion();
    return;
  }

  const preparado = prepararEnlacesDelArbol(arbol, { tope: COMPROBACION_TOPE_ENLACES });
  if (preparado.enlaces.length === 0) {
    estadoComprobacion.resultados = preparado.noComprobables.slice();
    estadoComprobacion.resumen = resumenDeComprobacion(estadoComprobacion.resultados);
    estadoComprobacion.momento = Date.now();
    estadoComprobacion.aviso = 'There are no web links to check.';
    guardarComprobacion();
    pintarEstadoDeLaComprobacion();
    return;
  }

  estadoComprobacion.activa = true;
  estadoComprobacion.senal = { cancelado: false };
  refrescoDeProgreso.ultimo = 0;
  refrescoDeProgreso.llamadas = 0;
  refrescoDeProgreso.pintados = 0;
  estadoComprobacion.aviso = null;
  estadoComprobacion.hechos = 0;
  estadoComprobacion.totalUnidades = 0;
  estadoComprobacion.resultados = [];
  estadoComprobacion.seleccion = new Set();
  estadoComprobacion.expandidos = new Set();
  estadoComprobacion.momento = Date.now();
  pintarEstadoDeLaComprobacion();

  let salida;
  try {
    salida = await comprobarEnlaces(preparado.enlaces, {
      solicitar: solicitarDeRed,
      concurrencia: COMPROBACION_CONCURRENCIA,
      temporizadorMs: COMPROBACION_TEMPORIZADOR_MS,
      senal: estadoComprobacion.senal,
      alAvanzar: (progreso) => {
        estadoComprobacion.hechos = progreso.hechos;
        estadoComprobacion.totalUnidades = progreso.total;
        programarPintadoDeLaComprobacion();
      },
    });
  } catch (error) {
    // Un fallo inesperado no puede dejar la sección colgada ni a medias.
    estadoComprobacion.aviso =
      'The check stopped unexpectedly (' + (error && error.name ? error.name : 'error') + ').';
    estadoComprobacion.activa = false;
    estadoComprobacion.senal = null;
    cancelarPintadoDeLaComprobacion();
    pintarEstadoDeLaComprobacion();
    return;
  }

  estadoComprobacion.activa = false;
  estadoComprobacion.senal = null;
  estadoComprobacion.unidades = salida.unidades;
  estadoComprobacion.resultados = salida.resultados.concat(preparado.noComprobables);
  estadoComprobacion.resumen = resumenDeComprobacion(estadoComprobacion.resultados);
  estadoComprobacion.momento = Date.now();

  if (preparado.recortado) {
    estadoComprobacion.aviso =
      'Checked the first ' + formatearCantidad(preparado.enlaces.length) + ' links of ' +
      formatearCantidad(preparado.totalDeEnlaces) + ' (the limit).';
  } else if (salida.cancelado) {
    /*
     * Se cuenta lo comprobado, no lo que había por comprobar: "unidades" es el
     * total de la pasada y usarlo solo daría un aviso que miente, con un
     * "Stopped after 6 addresses." cuando solo se llegaron a pedir 2.
     */
    estadoComprobacion.aviso =
      'Stopped after ' + formatearCantidad(estadoComprobacion.hechos) + ' of ' +
      formatearCantidad(salida.unidades) + ' addresses.';
  }

  // Los problemas se guardan: esta página es la pestaña nueva y una recarga la
  // borra toda, así que la lista no puede depender sólo de la memoria.
  cancelarPintadoDeLaComprobacion();
  guardarComprobacion();
  pintarEstadoDeLaComprobacion();
}

/** Cancela la comprobación en curso (deja lo conseguido hasta el momento). */
function detenerComprobacion() {
  if (estadoComprobacion.senal) estadoComprobacion.senal.cancelado = true;
}

/* ---------------------------------------------------------------- Persistencia */

/** Guarda SÓLO los problemas, con su fecha, para sobrevivir a la recarga. */
function guardarComprobacion() {
  try {
    const problemas = listaDeProblemas(estadoComprobacion.resultados)
      .slice(0, TOPE_ALMACEN_COMPROBACION);
    localStorage.setItem(
      CLAVE_ALMACEN_COMPROBACION,
      JSON.stringify({ momento: estadoComprobacion.momento, problemas })
    );
  } catch (_) {
    // localStorage puede estar lleno o no existir (modo demo). No es un error.
  }
}

/** Recoge los problemas guardados si la copia sigue valiendo. */
function restaurarComprobacion() {
  const nada = { momento: 0, problemas: [] };

  let bruto = null;
  try {
    bruto = localStorage.getItem(CLAVE_ALMACEN_COMPROBACION);
  } catch (_) {
    return nada;
  }
  if (!bruto) return nada;

  try {
    const guardado = JSON.parse(bruto);
    const momento = Number(guardado && guardado.momento) || 0;
    if (momento === 0) return nada;
    if (Date.now() - momento > VIDA_COMPROBACION_DIAS * 24 * 60 * 60 * 1000) return nada;
    if (typeof sanearProblemasGuardados !== 'function') return nada;
    const problemas = sanearProblemasGuardados(
      guardado && guardado.problemas,
      TOPE_ALMACEN_COMPROBACION
    );
    return { momento, problemas };
  } catch (_) {
    return nada;
  }
}

/** Trae la copia guardada al estado, descartando lo que ya no existe. */
async function recuperarComprobacionGuardada() {
  if (estadoComprobacion.resultados.length === 0) {
    const copia = restaurarComprobacion();
    if (copia.problemas.length === 0) return;
    estadoComprobacion.resultados = copia.problemas;
    /*
     * La fecha que se muestra es la de la comprobación, no la de ahora: decir
     * "just now" de una lista guardada hace seis días sería inventarse el
     * estado de los enlaces.
     */
    estadoComprobacion.momento = copia.momento;
  }
  await descartarResultadosDescartados();
  estadoComprobacion.resumen = resumenDeComprobacion(estadoComprobacion.resultados);
}

/** Quita los resultados que apuntan a un marcador que ya no está. */
async function descartarResultadosDescartados() {
  const vivos = await idsDeMarcadoresVivos();
  if (!vivos) return;

  estadoComprobacion.resultados = estadoComprobacion.resultados.filter(
    (r) => r && vivos.has(r.id)
  );
  const ids = new Set(estadoComprobacion.resultados.map((r) => r.id));
  estadoComprobacion.seleccion = new Set(
    Array.from(estadoComprobacion.seleccion).filter((id) => ids.has(id))
  );
}

/* -------------------------------------------------------------------- Pintado */

/** Los problemas de la última comprobación, con la agrupación elegida. */
function gruposDeLaComprobacion() {
  return agruparResultados(
    listaDeProblemas(estadoComprobacion.resultados),
    estadoComprobacion.agrupar
  );
}

/**
 * Cabecera de la sección.
 *
 * Dice siempre en qué punto está: si no se ha comprobado nunca, si falta el
 * permiso de red, cuántos problemas hay y qué se está pidiendo ahora mismo.
 */
function pintarEstadoDeLaComprobacion() {
  const cta = document.getElementById('link-deteccion');
  const boton = document.getElementById('link-check-start');
  const ayuda = document.getElementById('link-ayudante');
  const bloque = document.getElementById('link-estado');

  const problemas = listaDeProblemas(estadoComprobacion.resultados);
  const hayResultados = estadoComprobacion.resultados.length > 0;

  /*
   * El bloque de arranque NO se oculta nunca: dentro está el único botón que
   * comprueba y el único que vuelve a abrir la lista. Ocultarlo en cuanto el
   * permiso queda concedido dejaba la sección sin mando, porque el botón de la
   * cabecera sólo borra resultados.
   */
  if (cta) cta.classList.remove('is-hidden');

  if (boton) {
    if (estadoComprobacion.activa) boton.textContent = 'Stop checking';
    else if (problemas.length > 0) {
      boton.textContent = 'Review ' + formatearCantidad(problemas.length) + ' problems';
    } else if (hayResultados) boton.textContent = 'Check links again';
    else boton.textContent = 'Check links now';
    boton.disabled = false;
    boton.setAttribute('aria-busy', estadoComprobacion.activa ? 'true' : 'false');
  }

  if (ayuda) ayuda.textContent = textoDeAyudaDeLaComprobacion();

  if (bloque) {
    bloque.replaceChildren();
    if (estadoComprobacion.aviso) {
      bloque.classList.remove('is-hidden');
      bloque.appendChild(crearElemento('span', 'link-mensaje', estadoComprobacion.aviso));
    } else if (!estadoComprobacion.permisoRed) {
      bloque.classList.remove('is-hidden');
      bloque.appendChild(
        crearElemento(
          'span',
          'link-mensaje',
          'Chrome asks for web access before a link can be checked.'
        )
      );
    } else if (!hayResultados && !estadoComprobacion.activa) {
      bloque.classList.add('is-hidden');
    } else {
      bloque.classList.remove('is-hidden');
      bloque.appendChild(
        crearElemento('span', 'link-mensaje', textoDeResumenDeLaComprobacion(estadoComprobacion.resumen))
      );
      if (estadoComprobacion.activa) {
        bloque.appendChild(
          crearElemento(
            'span',
            'link-progreso',
            formatearCantidad(estadoComprobacion.hechos) + ' / ' +
              formatearCantidad(estadoComprobacion.totalUnidades)
          )
        );
      }
    }
  }

  pintarListaDeLaComprobacion();
  anunciar('link-estado-live', textoDeResumenDeLaComprobacion(estadoComprobacion.resumen));
}

/** Frase de ayuda (debajo del botón): permiso, progreso o recuento. */
function textoDeAyudaDeLaComprobacion() {
  if (estadoComprobacion.activa) {
    return 'Checking ' + formatearCantidad(estadoComprobacion.totalUnidades) + ' addresses…';
  }
  if (!estadoComprobacion.permisoRed) {
    return 'Checking links needs Chrome’s permission to make web requests.';
  }
  if (listaDeProblemas(estadoComprobacion.resultados).length > 0) {
    return 'Broken and suspect links are listed with the folder they live in.';
  }
  if (estadoComprobacion.resultados.length > 0) return 'Everything answered normally.';
  return 'Nothing checked yet.';
}

function textoDeResumenDeLaComprobacion(resumen) {
  const partes = [];
  if (resumen.rotos > 0) partes.push(formatearCantidad(resumen.rotos) + ' broken');
  if (resumen.avisos > 0) partes.push(formatearCantidad(resumen.avisos) + ' suspect');
  if (resumen.sanos > 0) partes.push(formatearCantidad(resumen.sanos) + ' ok');
  if (resumen.noComprobables > 0) partes.push(formatearCantidad(resumen.noComprobables) + ' skipped');

  const recuento = partes.join(' · ') || 'nothing to report';
  const cuando = estadoComprobacion.momento
    ? ' · ' + cuandoRelativo(estadoComprobacion.momento)
    : '';
  return 'Checked ' + formatearCantidad(resumen.total) + ' bookmarks: ' + recuento + cuando;
}

/** Etiqueta de hace cuánto (la importación usa el mismo criterio). */
function cuandoRelativo(momento) {
  const segundos = Math.max(1, Math.round((Date.now() - Number(momento)) / 1000));
  if (segundos < 60) return 'just now';
  if (segundos < 3600) return Math.round(segundos / 60) + ' min ago';
  if (segundos < 86400) return Math.round(segundos / 3600) + ' h ago';
  return Math.round(segundos / 86400) + ' d ago';
}

/** Lista corta de la columna lateral: un resumen por grupo, no el detalle. */
function pintarListaDeLaComprobacion() {
  const cont = document.getElementById('link-list');
  if (!cont) return;

  const grupos = gruposDeLaComprobacion();
  cont.replaceChildren();

  if (grupos.length === 0) {
    if (estadoComprobacion.resultados.length > 0) {
      cont.appendChild(crearElemento('p', 'imp-vacio', 'No broken links found.'));
    }
    return;
  }

  grupos.slice(0, 12).forEach((grupo) => {
    const fila = document.createElement('button');
    fila.type = 'button';
    fila.className = 'imp-fila link-fila';
    fila.appendChild(crearElemento('span', 'imp-etiqueta', grupo.rotulo));
    fila.appendChild(crearElemento('span', 'imp-marca is-duplicado', String(grupo.resultados.length)));
    fila.setAttribute('aria-label', 'Review problems in ' + grupo.rotulo);
    fila.addEventListener('click', () => abrirExploradorDeEnlaces());
    cont.appendChild(fila);
  });

  if (grupos.length > 12) {
    cont.appendChild(
      crearElemento('p', 'imp-vacio', 'plus ' + (grupos.length - 12) + ' more groups')
    );
  }
}

/** Cabecera del modal: cuántos problemas hay y en cuántos dominios. */
function pintarCabeceraDelExploradorDeEnlaces() {
  const titulo = document.getElementById('link-modal-title');
  if (titulo) titulo.textContent = 'Broken links';

  const sub = document.getElementById('link-modal-sub');
  if (sub) {
    const problemas = listaDeProblemas(estadoComprobacion.resultados);
    const grupos = agruparResultados(problemas, 'dominio');
    sub.textContent = problemas.length + ' problem' + (problemas.length === 1 ? '' : 's') +
      ' across ' + grupos.length + ' host' + (grupos.length === 1 ? '' : 's');
  }
}

/**
 * Lista del modal, con casillas en cascada.
 *
 * La casilla del grupo marca o desmarca a todo lo que cuelga de él, y queda
 * indeterminada si sólo una parte está marcada. Es el mismo patrón del
 * explorador de importación, que ya está en la página y la gente sabe usar.
 *
 * Los nodos de casilla se guardan en `casillasDeEnlaces` para poder marcar sin
 * reconstruir la lista: con 3 000 problemas, cada clic volvía a crear 3 000
 * filas (y se caía el foco al suelo). Reconstruir sigue siendo lo que pasa al
 * agrupar, borrar o desplegar, que son cambios de estructura.
 */
const casillasDeEnlaces = { grupos: new Map(), filas: new Map() };

function pintarExploradorDeEnlaces() {
  const cont = document.getElementById('link-tree');
  if (!cont) return;

  casillasDeEnlaces.grupos.clear();
  casillasDeEnlaces.filas.clear();

  const foco = recordarFocoArbol(cont);
  cont.replaceChildren();

  const grupos = gruposDeLaComprobacion();
  if (grupos.length === 0) {
    cont.appendChild(
      crearElemento('p', 'imp-vacio', 'Nothing to remove: every link answered normally.')
    );
    restaurarFocoArbol(cont, foco);
    actualizarResumenDeLaComprobacion();
    pintarAccionDeBorrado();
    return;
  }

  for (const grupo of grupos) {
    cont.appendChild(construirGrupoDeEnlaces(grupo));
    // Con un solo grupo la lista se ve vacía si no va desplegado.
    if (estadoComprobacion.expandidos.has(grupo.id) || grupos.length === 1) {
      const hijos = document.createElement('div');
      hijos.className = 'imp-hijos';
      for (const resultado of grupo.resultados) hijos.appendChild(construirFilaDeResultado(resultado));
      cont.appendChild(hijos);
    }
  }

  restaurarFocoArbol(cont, foco);
  /*
   * El resumen del pie y el botón del pie son parte del pintado de la lista:
   * dejarlos fuera dejaba el botón con la cuenta de una selección ya vieja
   * (y con 3 000 problemas la cuenta equivocada es un error grave).
   */
  actualizarResumenDeLaComprobacion();
  pintarAccionDeBorrado();
}

function construirGrupoDeEnlaces(grupo) {
  const fila = crearElemento('div', 'imp-nodo is-padre');
  const estadoDelGrupo = estadoSeleccionDelGrupo(grupo);

  const check = document.createElement('input');
  check.type = 'checkbox';
  check.className = 'imp-check';
  check.checked = estadoDelGrupo === 'todo';
  check.indeterminate = estadoDelGrupo === 'parte';
  check.setAttribute('data-nodo-id', grupo.id);
  check.setAttribute('data-nodo-rol', 'check');
  check.setAttribute('aria-label', 'Group: ' + grupo.rotulo);
  check.addEventListener('change', () => {
    alternarGrupoDeEnlaces(grupo, check.checked);
  });
  casillasDeEnlaces.grupos.set(grupo.id, { casilla: check, grupo });
  fila.appendChild(check);

  const twisty = document.createElement('button');
  twisty.type = 'button';
  twisty.className =
    'imp-twisty' + (estadoComprobacion.expandidos.has(grupo.id) ? ' is-expandido' : '');
  twisty.textContent = '▸';
  twisty.setAttribute('data-nodo-id', grupo.id);
  twisty.setAttribute('data-nodo-rol', 'twisty');
  twisty.setAttribute(
    'aria-expanded',
    estadoComprobacion.expandidos.has(grupo.id) ? 'true' : 'false'
  );
  twisty.setAttribute(
    'aria-label',
    (estadoComprobacion.expandidos.has(grupo.id) ? 'Collapse ' : 'Expand ') + grupo.rotulo
  );
  twisty.addEventListener('click', () => alternarExpandidoDeEnlaces(grupo.id));
  fila.appendChild(twisty);

  fila.appendChild(crearElemento('span', 'imp-etiqueta', grupo.rotulo));
  fila.appendChild(crearElemento('span', 'imp-marca is-duplicado', String(grupo.resultados.length)));
  return fila;
}

function construirFilaDeResultado(resultado) {
  const fila = crearElemento('div', 'imp-nodo');

  const check = document.createElement('input');
  check.type = 'checkbox';
  check.className = 'imp-check';
  check.checked = estadoComprobacion.seleccion.has(resultado.id);
  check.setAttribute('data-nodo-id', resultado.id);
  check.setAttribute('data-nodo-rol', 'check');
  check.setAttribute('aria-label', resultado.titulo || resultado.url);
  check.addEventListener('change', () => {
    alternarResulto(resultado.id, check.checked);
  });
  casillasDeEnlaces.filas.set(resultado.id, check);
  fila.appendChild(check);

  // Triángulo deshabilitado en la hoja: mantiene el sangrado de los hijos sin
  // añadir botones que enfocar, que es lo que molesta al marcar casilla a
  // casilla con el teclado.
  const twisty = document.createElement('button');
  twisty.type = 'button';
  twisty.className = 'imp-twisty';
  twisty.disabled = true;
  twisty.textContent = '▸';
  twisty.setAttribute('aria-hidden', 'true');
  fila.appendChild(twisty);

  const etiqueta = crearElemento('span', 'imp-etiqueta', tituloLegible(resultado.url, resultado.titulo));
  etiqueta.title = resultado.url + (resultado.detalle ? ' — ' + resultado.detalle : '');
  etiqueta.addEventListener('click', () => {
    alternarResulto(resultado.id, !estadoComprobacion.seleccion.has(resultado.id));
  });
  fila.appendChild(etiqueta);

  fila.appendChild(crearElemento('span', 'imp-marca is-duplicado', etiquetaDeMotivo(resultado.motivo)));
  return fila;
}

/** 'todo' / 'parte' / 'nada' según lo que cuelga del grupo. */
function estadoSeleccionDelGrupo(grupo) {
  const ids = idsDelGrupo(grupo);
  if (ids.length === 0) return 'nada';
  let marcados = 0;
  for (const id of ids) if (estadoComprobacion.seleccion.has(id)) marcados++;
  if (marcados === 0) return 'nada';
  return marcados === ids.length ? 'todo' : 'parte';
}

/**
 * Pone al día lo que ya está en el DOM: casillas, resumen y botón.
 *
 * Marcar una casilla no cambia la estructura de la lista, así que reconstruir
 * 3 000 filas por clic era un derroche (y además perdía el foco). Sólo se
 * reconstruye cuando cambia la estructura: agrupar, plegar, borrar.
 */
function sincronizarCasillasDeEnlaces() {
  casillasDeEnlaces.filas.forEach((casilla, id) => {
    casilla.checked = estadoComprobacion.seleccion.has(id);
    casilla.indeterminate = false;
  });

  casillasDeEnlaces.grupos.forEach((registro, id) => {
    const estado = estadoSeleccionDelGrupo(registro.grupo);
    registro.casilla.checked = estado === 'todo';
    registro.casilla.indeterminate = estado === 'parte';
  });

  actualizarResumenDeLaComprobacion();
  pintarAccionDeBorrado();
}

function alternarResulto(id, marcado) {
  if (marcado) estadoComprobacion.seleccion.add(id);
  else estadoComprobacion.seleccion.delete(id);
  sincronizarCasillasDeEnlaces();
}

function alternarGrupoDeEnlaces(grupo, marcado) {
  idsDelGrupo(grupo).forEach((id) => {
    if (marcado) estadoComprobacion.seleccion.add(id);
    else estadoComprobacion.seleccion.delete(id);
  });

  /*
   * Al marcar el grupo se despliegan sus filas: si no estaban en el DOM hay que
   * reconstruir la lista (cambio de estructura). Si ya estaban visibles, con
   * sincronizar basta.
   */
  const filasYaVisibles = estadoComprobacion.expandidos.has(grupo.id);
  estadoComprobacion.expandidos.add(grupo.id);
  // Si las filas del grupo no estaban en el DOM, hay que crearlas: eso es un
  // cambio de estructura (y al reconstruir la casilla nueva ya nace marcada).
  if (!filasYaVisibles) {
    pintarExploradorDeEnlaces();
    return;
  }
  sincronizarCasillasDeEnlaces();
}

function alternarExpandidoDeEnlaces(id) {
  if (estadoComprobacion.expandidos.has(id)) estadoComprobacion.expandidos.delete(id);
  else estadoComprobacion.expandidos.add(id);
  pintarExploradorDeEnlaces();
}

/** Marca o desmarca todos los problemas de golpe. */
function seleccionarTodosLosEnlaces() {
  const ids = listaDeProblemas(estadoComprobacion.resultados).map((r) => r.id);
  const todosMarcados = ids.length > 0 && ids.every((id) => estadoComprobacion.seleccion.has(id));
  estadoComprobacion.seleccion = new Set(todosMarcados ? [] : ids);
}

/** Línea del pie del modal: cuántos se van a borrar. */
function actualizarResumenDeLaComprobacion() {
  const cont = document.getElementById('link-resumen');
  if (!cont) return;

  const problemas = listaDeProblemas(estadoComprobacion.resultados);
  const seleccionados = estadoComprobacion.seleccion.size;
  const rotos = problemas.filter((r) => r.severidad === SEVERIDAD_ROTO).length;

  cont.replaceChildren();
  if (problemas.length === 0) {
    cont.appendChild(crearElemento('strong', null, 'Nothing found.'));
    return;
  }

  cont.appendChild(crearElemento('strong', null, 'Remove ' + formatearCantidad(seleccionados) + '.'));
  cont.appendChild(
    document.createTextNode(
      ' ' + formatearCantidad(problemas.length) + ' listed (' +
        formatearCantidad(rotos) + ' broken' +
        (problemas.length - rotos > 0
          ? ', ' + formatearCantidad(problemas.length - rotos) + ' suspect'
          : '') +
        '). Nothing is removed until you press Remove.'
    )
  );
}

/** Botón del pie: dice cuántos se van a borrar y se desactiva si no hay nada. */
function pintarAccionDeBorrado() {
  const boton = document.getElementById('link-borrar');
  if (!boton) return;
  const seleccionados = estadoComprobacion.seleccion.size;
  boton.textContent = seleccionados > 0 ? 'Remove ' + formatearCantidad(seleccionados) : 'Remove';
  boton.disabled = seleccionados === 0 || estadoComprobacion.activa;
}

/* --------------------------------------------------------------------- Modal */

function abrirExploradorDeEnlaces() {
  const modal = document.getElementById('link-modal');
  if (!modal) return;

  // Para devolver el foco al cerrar: quien abrió el modal fue una fila.
  estadoComprobacion.focoOrigen = document.activeElement || null;
  estadoComprobacion.abierto = true;
  estadoComprobacion.seleccion = new Set();
  estadoComprobacion.expandidos = new Set();

  const selector = document.getElementById('link-agrupar');
  if (selector) selector.value = estadoComprobacion.agrupar;

  estadoComprobacion.aviso = null;
  pintarCabeceraDelExploradorDeEnlaces();
  pintarExploradorDeEnlaces();
  pintarAccionDeBorrado();

  modal.classList.remove('is-hidden');
  aislarFondo();

  const cerrar = document.getElementById('link-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus({ preventScroll: true });
}

function cerrarExploradorDeEnlaces() {
  const modal = document.getElementById('link-modal');
  const estabaAbierto = !!modal && !modal.classList.contains('is-hidden');
  if (modal) modal.classList.add('is-hidden');
  aislarFondo();

  estadoComprobacion.abierto = false;
  estadoComprobacion.seleccion = new Set();
  estadoComprobacion.expandidos = new Set();

  /*
   * Al ocultar el modal el elemento enfocado desaparece y el foco se cae al
   * <body>: se devuelve a la fila de la columna que abrió el diálogo.
   */
  const origen = estadoComprobacion.focoOrigen;
  estadoComprobacion.focoOrigen = null;
  if (estabaAbierto && origen && typeof origen.focus === 'function' && document.contains(origen)) {
    origen.focus({ preventScroll: true });
  }
}

/* -------------------------------------------------------------------- Borrado */

/* Cuántos borradores a la vez. Chrome admite pocas llamadas a la vez por API. */
const TOPE_BORADO_PARALELO = 8;

/**
 * Borra los marcadores seleccionados.
 *
 * Antes de borrar se comprueba que el marcador sigue ahí: si alguien lo movió
 * o lo borró en otra ventana, ese resultado se descarta en vez de borrar lo
 * que el usuario no veía. `chrome.bookmarks.remove` no admite confirmación: la
 * selección explícita, individual o de grupo, es lo único que dice qué se
 * quiere borrar.
 */
async function borrarResultadosSeleccionados() {
  if (!apiDisponible()) return;

  const problemas = new Map(
    listaDeProblemas(estadoComprobacion.resultados).map((r) => [r.id, r])
  );
  const ids = Array.from(estadoComprobacion.seleccion).filter((id) => problemas.has(id));
  if (ids.length === 0) return;

  // Antes de borrar, se guarda lo justo para poder recrearlos con Undo.
  const descriptores = await describirMarcadores(ids);

  const vivos = await idsDeMarcadoresVivos();
  let borrados = 0;
  let fallidos = 0;
  const idsBorrados = [];

  /*
   * En tandas de TOPE_BORADO_PARALELO, no de una en una. `chrome.bookmarks.remove`
   * es una llamada asíncona por marcador: esperar de uno en uno hacía que borrar
   * 500 resultados tardara 500 rondas. Las tandas mantienen el orden (los ids se
   * lanzan en el orden de la selección) y el recuento de "ya no estaba" sale igual.
   */
  const lanzarBorrado = (id) =>
    new Promise((resolver) => {
      try {
        Promise.resolve(comoPromesa(() => chrome.bookmarks.remove(id))).then(
          () => resolver(id),
          () => resolver(null)
        );
      } catch (_) {
        resolver(null);
      }
    });

  for (let inicio = 0; inicio < ids.length; inicio += TOPE_BORADO_PARALELO) {
    const tanda = ids.slice(inicio, inicio + TOPE_BORADO_PARALELO);
    const pendientes = [];
    for (const id of tanda) {
      if (vivos && !vivos.has(id)) {
        fallidos++;
        continue;
      }
      pendientes.push(lanzarBorrado(id));
    }
    const salidas = await Promise.all(pendientes);
    salidas.forEach((idBorrado) => {
      if (idBorrado) {
        borrados++;
        idsBorrados.push(idBorrado);
      } else {
        fallidos++;
      }
    });
  }

  // El árbol de Chrome cambió: se relee sin sacar al usuario de su carpeta.
  refrescarVistaActual();

  await descartarResultadosDescartados();
  estadoComprobacion.resumen = resumenDeComprobacion(estadoComprobacion.resultados);
  guardarComprobacion();

  estadoComprobacion.aviso =
    'Removed ' + formatearCantidad(borrados) + ' bookmark' + (borrados === 1 ? '' : 's') +
    (fallidos > 0 ? ' · ' + formatearCantidad(fallidos) + ' already gone' : '') +
    '.';

  pintarEstadoDeLaComprobacion();
  if (estadoComprobacion.abierto) {
    pintarCabeceraDelExploradorDeEnlaces();
    pintarExploradorDeEnlaces();
    pintarAccionDeBorrado();
  }

  // Sin Undo, las notas de estos marcadores se retiran pasado el margen.
  programarLimpiezaDeMetadatos(
    idsBorrados.filter((id) => metadatosMarcadores.has(id))
  );

  const quitadosRotos = descriptores.filter(
    (d) => d && d.parentId && idsBorrados.includes(String(d.id))
  );
  const idPapeleraRotos = await registrarPapeleraDeMarcadores(quitadosRotos);

  if (borrados > 0 && descriptores.length > 0) {
    ofrecerDeshacer(
      'Removed ' + formatearCantidad(borrados) + ' bookmark' + (borrados === 1 ? '' : 's') + '.',
      accionDeshacerConPapelera(idPapeleraRotos, descriptores)
    );
  }
}

/* ------------------------------------------------------------------ Cableado */

function initComprobacionEnlaces() {
  const empezar = document.getElementById('link-check-start');
  if (empezar) {
    empezar.addEventListener('click', () => {
      if (estadoComprobacion.activa) {
        detenerComprobacion();
        return;
      }
      if (!estadoComprobacion.permisoRed) {
        // Llamada SÍNCRONA dentro del gesto: Chrome solo admite el diálogo de
        // permisos si el pedido llega directamente del clic.
        solicitarPermisoDeRed().then((concedido) => {
          if (concedido) lanzarComprobacionDeEnlaces();
        });
        return;
      }
      /*
       * Con la lista de problemas en la mano, el botón abre el explorador en vez
       * de volver a pedir todas las URLs: el usuario ya eligió comprobar una vez.
       * Si no hay problemas, la comprobación se vuelve a lanzar.
       */
      if (listaDeProblemas(estadoComprobacion.resultados).length > 0) {
        abrirExploradorDeEnlaces();
        return;
      }
      lanzarComprobacionDeEnlaces();
    });
  }

  const refresco = document.getElementById('link-refresh');
  if (refresco) {
    refresco.addEventListener('click', () => {
      estadoComprobacion.resultados = [];
      estadoComprobacion.resumen = { total: 0, sanos: 0, rotos: 0, avisos: 0, noComprobables: 0 };
      estadoComprobacion.aviso = null;
      estadoComprobacion.momento = null;
      estadoComprobacion.seleccion = new Set();
      estadoComprobacion.expandidos = new Set();
      try {
        localStorage.removeItem(CLAVE_ALMACEN_COMPROBACION);
      } catch (_) {}
      pintarEstadoDeLaComprobacion();
      /*
       * Si el explorador estaba abierto, su lista también se tira: sin esto
       * quedarían colando filas y casillas de una comprobación ya borrada.
       */
      if (estadoComprobacion.abierto) pintarExploradorDeEnlaces();
    });
  }

  const modal = document.getElementById('link-modal');
  const cerrar = document.getElementById('link-modal-cerrar');
  if (cerrar) cerrar.addEventListener('click', () => cerrarExploradorDeEnlaces());

  const cancelar = document.getElementById('link-cancelar');
  if (cancelar) cancelar.addEventListener('click', () => cerrarExploradorDeEnlaces());

  const borrar = document.getElementById('link-borrar');
  if (borrar) {
    borrar.addEventListener('click', () => {
      borrarResultadosSeleccionados().then(pintarAccionDeBorrado);
    });
  }

  const seleccionar = document.getElementById('link-seleccionar-todo');
  if (seleccionar) {
    seleccionar.addEventListener('click', () => {
      seleccionarTodosLosEnlaces();
      sincronizarCasillasDeEnlaces();
    });
  }

  const agrupar = document.getElementById('link-agrupar');
  if (agrupar) {
    agrupar.addEventListener('change', () => {
      estadoComprobacion.agrupar = agrupar.value || 'dominio';
      estadoComprobacion.expandidos = new Set();
      pintarExploradorDeEnlaces();
    });
  }

  if (modal) {
    trampaDeFoco(modal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) cerrarExploradorDeEnlaces();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (modal && !modal.classList.contains('is-hidden')) cerrarExploradorDeEnlaces();
  });

  // Estado y resultados guardados: la pestaña nueva se recarga entera.
  comprobarPermisoDeRed()
    .then(recuperarComprobacionGuardada)
    .then(() => pintarEstadoDeLaComprobacion());
}

// ------------------------------------------------------------- Botón "Back"

function initBackButton() {
  const boton = document.getElementById('back-to-folders');
  if (!boton) return;
  boton.addEventListener('click', volverNivel);
}

// -------------------------------------------------------------- Animaciones

function animateValue(id, start, end, duration) {
  const obj = document.getElementById(id);
  if (!obj) return;

  // Cancela una animación anterior sobre el mismo elemento (evita que peleen).
  if (animaciones.has(id)) {
    window.cancelAnimationFrame(animaciones.get(id));
    animaciones.delete(id);
  }

  // Garantiza siempre el valor final exacto.
  const reducirMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (start === end || reducirMovimiento || document.hidden) {
    obj.textContent = String(end);
    return;
  }

  let marcaInicial = null;

  const step = (timestamp) => {
    if (marcaInicial === null) marcaInicial = timestamp;

    const progreso = Math.min((timestamp - marcaInicial) / duration, 1);
    const easeOutQuart = 1 - Math.pow(1 - progreso, 4);

    obj.textContent = String(Math.floor(easeOutQuart * (end - start) + start));

    if (progreso < 1) {
      animaciones.set(id, window.requestAnimationFrame(step));
    } else {
      obj.textContent = String(end);
      animaciones.delete(id);
    }
  };

  animaciones.set(id, window.requestAnimationFrame(step));
}

/* ------------------------------------------------ Arrastrar marcadores */

let arrastreMarcador = null; // { ids: string[], parentId, titulo }
let arrastreCarpeta = null;  // { id, parentId, titulo }

/** ¿`descendienteId` está dentro de `ancestroId`? (evita mover una carpeta a su hijo). */
function esDescendienteDeCarpeta(descendienteId, ancestroId) {
  let actual = estado.foldersMap.get(String(descendienteId));
  const vistos = new Set();

  while (actual && !vistos.has(actual.id)) {
    if (String(actual.id) === String(ancestroId)) return true;
    vistos.add(actual.id);
    actual = actual.padreId ? estado.foldersMap.get(String(actual.padreId)) : null;
  }

  return false;
}

function puedeSoltarEn(parentId) {
  if (arrastreMarcador) {
    if (arrastreMarcador.ids.length === 0) return false;
    if (
      arrastreMarcador.ids.length === 1 &&
      String(arrastreMarcador.parentId || '') === String(parentId)
    ) {
      return false;
    }
    return true;
  }

  if (arrastreCarpeta) {
    const id = String(arrastreCarpeta.id);
    const destino = String(parentId);
    if (id === destino) return false;
    if (String(arrastreCarpeta.parentId || '') === destino) return false;
    return !esDescendienteDeCarpeta(destino, id);
  }

  return false;
}

/** Hijos actuales de una carpeta, en promesa (para reordenar con datos frescos). */
function obtenerHijosDeCarpeta(id) {
  return new Promise((resolver) => {
    if (!apiDisponible() || typeof chrome.bookmarks.getChildren !== 'function') {
      resolver(null);
      return;
    }
    try {
      const r = chrome.bookmarks.getChildren(id, (hijos) => {
        resolver(ultimoError() ? null : hijos || []);
      });
      if (r && typeof r.then === 'function') {
        r.then((hijos) => resolver(hijos || []), () => resolver(null));
      }
    } catch (_) {
      resolver(null);
    }
  });
}

/**
 * ¿Se puede reordenar soltando sobre esta tarjeta?
 *
 * Sólo un marcador (la selección múltiple se mueve de carpeta, no se ordena:
 * su orden relativo ya lo fija la vista) y sólo dentro de la carpeta abierta,
 * que es donde las tarjetas significan «posición entre hermanos».
 */
function puedeReordenarEn(item) {
  if (!arrastreMarcador || arrastreMarcador.ids.length !== 1) return false;
  if (String(arrastreMarcador.ids[0]) === String(item.id)) return false;
  if (nivel.tipo !== 'carpeta' || !nivel.folderId) return false;
  if (item.parentId && String(item.parentId) !== String(nivel.folderId)) return false;
  return true;
}

/** true si la caída es en la mitad baja de la tarjeta (después del objetivo). */
function ladoDeCaidaEnTarjeta(e, elemento) {
  try {
    if (elemento && typeof elemento.getBoundingClientRect === 'function') {
      const rect = elemento.getBoundingClientRect();
      if (rect && rect.height > 0) {
        if (e && typeof e.offsetY === 'number') return e.offsetY > rect.height / 2;
        if (e && typeof e.clientY === 'number') return e.clientY > rect.top + rect.height / 2;
      }
    }
  } catch (_) {
    // Sin métricas fiables se suelta «antes»: es el caso por defecto al teclear.
  }
  return false;
}

function limpiarReordenDe(elemento) {
  if (!elemento || !elemento.classList) return;
  elemento.classList.remove('is-reorden-antes');
  elemento.classList.remove('is-reorden-despues');
}

/**
 * Mueve UN marcador a la posición destinoFinal dentro de su misma carpeta.
 *
 * El índice se calcula sobre la lista ya sin el marcador (posición final
 * deseada) y después se verifica una vez contra el árbol real: si Chrome
 * hubiera interpretado el índice de otra manera, hay una única corrección
 * igual al desplazamiento observado, sin bucles.
 */
async function reordenarMarcador(id, parentId, idDestino, despues) {
  if (!apiDisponible() || typeof chrome.bookmarks.move !== 'function') return false;

  const hijos = await obtenerHijosDeCarpeta(parentId);
  if (!hijos) return false;

  const ids = hijos.map((h) => String(h.id));
  const srcIdx = ids.indexOf(String(id));
  const tgtIdx = ids.indexOf(String(idDestino));
  if (srcIdx === -1 || tgtIdx === -1 || srcIdx === tgtIdx) return false;

  const posTrasQuitar = tgtIdx - (srcIdx < tgtIdx ? 1 : 0);
  let destinoFinal = despues ? posTrasQuitar + 1 : posTrasQuitar;
  destinoFinal = Math.max(0, Math.min(destinoFinal, hijos.length - 1));

  const previo = { id: String(id), parentId, index: srcIdx };

  try {
    await comoPromesa(() => chrome.bookmarks.move(id, { parentId, index: destinoFinal }));
  } catch (_) {
    anunciar('copiar-live', 'Could not reorder the bookmark');
    limpiarResaltadosDeArrastre();
    return false;
  }

  try {
    const tras = await obtenerHijosDeCarpeta(parentId);
    if (tras) {
      const ahora = tras.map((h) => String(h.id)).indexOf(String(id));
      if (ahora !== -1 && ahora !== destinoFinal) {
        const ajustado = Math.max(
          0,
          Math.min(destinoFinal + (destinoFinal - ahora), tras.length - 1)
        );
        if (ajustado !== ahora) {
          await comoPromesa(() =>
            chrome.bookmarks.move(id, { parentId, index: ajustado })
          );
        }
      }
    }
  } catch (_) {
    // El primer movimiento ya ocurrió; el orden queda como Chrome lo aplicó.
  }

  refrescarVistaActual();
  ofrecerDeshacer('Reordered 1 bookmark.', () => restaurarMovimientos([previo]));
  return true;
}

/** Convierte una tarjeta de marcador en destino de reordenación. */
function prepararDestinoDeReorden(elemento, item) {
  if (!elemento || typeof elemento.addEventListener !== 'function') return;

  elemento.addEventListener('dragover', (e) => {
    if (!puedeReordenarEn(item)) return;
    if (e.preventDefault) e.preventDefault();
    if (e.dataTransfer) {
      try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* sin dataTransfer real */ }
    }
    const despues = ladoDeCaidaEnTarjeta(e, elemento);
    elemento.classList.toggle('is-reorden-despues', despues);
    elemento.classList.toggle('is-reorden-antes', !despues);
  });

  elemento.addEventListener('dragleave', () => limpiarReordenDe(elemento));

  elemento.addEventListener('drop', async (e) => {
    if (!puedeReordenarEn(item)) return;
    if (e.preventDefault) e.preventDefault();
    const despues = ladoDeCaidaEnTarjeta(e, elemento);
    limpiarReordenDe(elemento);

    const idOrigen = String(arrastreMarcador.ids[0]);
    arrastreMarcador = null;
    await reordenarMarcador(idOrigen, String(nivel.folderId), String(item.id), despues);
  });
}

/** Convierte una carpeta (tarjeta o nodo del árbol) en destino de arrastre. */
function prepararDestinoDeArrastre(elemento, parentId) {
  if (!elemento || typeof elemento.addEventListener !== 'function') return;

  elemento.addEventListener('dragover', (e) => {
    if (!puedeSoltarEn(parentId)) return;

    if (e.preventDefault) e.preventDefault();
    if (e.dataTransfer) {
      try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* sin dataTransfer real */ }
    }
    elemento.classList.add('is-drop');
  });

  elemento.addEventListener('dragleave', () => {
    elemento.classList.remove('is-drop');
  });

  elemento.addEventListener('drop', (e) => {
    if (!puedeSoltarEn(parentId)) return;
    if (e.preventDefault) e.preventDefault();
    elemento.classList.remove('is-drop');

    if (arrastreMarcador) {
      const ids = arrastreMarcador.ids.slice();
      arrastreMarcador = null;
      void moverMarcadores(ids, parentId, { limpiarSeleccion: true });
      return;
    }

    if (arrastreCarpeta) {
      const id = arrastreCarpeta.id;
      arrastreCarpeta = null;
      void moverCarpeta(id, parentId);
    }
  });
}

function limpiarResaltadosDeArrastre() {
  ['main-content-grid', 'folder-tree'].forEach((id) => {
    const cont = document.getElementById(id);
    if (!cont || typeof cont.querySelectorAll !== 'function') return;
    const marcados = cont.querySelectorAll('.is-drop');
    for (const marcado of marcados) marcado.classList.remove('is-drop');
    const deReorden = cont.querySelectorAll('.is-reorden-antes');
    for (const marcado of deReorden) marcado.classList.remove('is-reorden-antes');
    const deReorden2 = cont.querySelectorAll('.is-reorden-despues');
    for (const marcado of deReorden2) marcado.classList.remove('is-reorden-despues');
  });

  const papelera = document.getElementById('papelera');
  if (papelera) papelera.classList.remove('is-drop');
}

/** Hace arrastrable una carpeta (tarjeta o nodo del árbol). */
function prepararArrastreDeCarpeta(elemento, id, titulo) {
  if (!elemento || typeof elemento.addEventListener !== 'function') return;

  /*
   * Las carpetas de primer nivel son las permanentes de Chrome (Bookmarks
   * bar, Other bookmarks): no se pueden mover, así que ni siquiera arrastran.
   * Si el arrastre empezase, soltar acabaría en el rechazo de bookmarks.move.
   */
  const conocida = estado.foldersMap.get(String(id));
  if (conocida && conocida.padreId === null) return;

  elemento.setAttribute('draggable', 'true');

  elemento.addEventListener('dragstart', (e) => {
    const carpeta = estado.foldersMap.get(String(id));
    arrastreCarpeta = {
      id: String(id),
      parentId: carpeta ? carpeta.padreId : null,
      titulo: titulo || '',
    };

    elemento.classList.add('is-arrastrando');
    limpiarResaltadosDeArrastre();

    if (e.dataTransfer) {
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', titulo || '');
      } catch (_) {
        // Sin dataTransfer real.
      }
    }
  });

  elemento.addEventListener('dragend', () => {
    elemento.classList.remove('is-arrastrando');
    arrastreCarpeta = null;
    limpiarResaltadosDeArrastre();
  });
}

/** Posiciones originales de los ids que se pueden deshacer. */
async function describirMovimientos(ids) {
  const descriptores = await describirMarcadores(ids);
  return (descriptores || []).filter((d) => d && d.id && d.parentId);
}

async function moverMarcadores(ids, parentId, opciones = {}) {
  if (!apiDisponible() || typeof chrome.bookmarks.move !== 'function') return false;

  const lista = (ids || []).map(String).filter(Boolean);
  if (lista.length === 0 || !parentId) return false;

  const previos = await describirMovimientos(lista);
  const previosPorId = new Map(previos.map((d) => [String(d.id), d]));

  const movidos = [];
  const tanda = 8;
  for (let inicio = 0; inicio < lista.length; inicio += tanda) {
    const grupo = lista.slice(inicio, inicio + tanda);
    const salidas = await Promise.all(
      grupo.map(
        (id) =>
          new Promise((resolver) => {
            try {
              Promise.resolve(comoPromesa(() => chrome.bookmarks.move(id, { parentId }))).then(
                () => resolver(id),
                () => resolver(null)
              );
            } catch (_) {
              resolver(null);
            }
          })
      )
    );
    salidas.forEach((id) => {
      if (id) movidos.push(id);
    });
  }

  if (opciones.limpiarSeleccion && estadoSeleccion.activo) salirDeSeleccion();
  refrescarVistaActual();

  if (movidos.length === 0) {
    anunciar('copiar-live', 'Could not move the bookmarks');
    return false;
  }

  const restaurables = movidos
    .map((id) => previosPorId.get(String(id)))
    .filter(Boolean);

  if (restaurables.length > 0) {
    ofrecerDeshacer(
      'Moved ' + movidos.length + ' bookmark' + (movidos.length === 1 ? '' : 's') + '.',
      () => restaurarMovimientos(restaurables)
    );
  } else {
    anunciar('copiar-live', 'Bookmark moved');
  }

  return true;
}

/** Borra marcadores y ofrece Undo con su carpeta e índice originales. */
async function borrarMarcadoresConUndo(ids) {
  if (!apiDisponible() || typeof chrome.bookmarks.remove !== 'function') return false;

  const lista = (ids || []).map(String).filter(Boolean);
  if (lista.length === 0) return false;

  const descriptores = await describirMarcadores(lista);

  let borrados = 0;
  const idsBorrados = [];
  const tanda = 8;
  for (let inicio = 0; inicio < lista.length; inicio += tanda) {
    const grupo = lista.slice(inicio, inicio + tanda);
    const salidas = await Promise.all(
      grupo.map(
        (id) =>
          new Promise((resolver) => {
            try {
              Promise.resolve(comoPromesa(() => chrome.bookmarks.remove(id))).then(
                () => resolver(id),
                () => resolver(null)
              );
            } catch (_) {
              resolver(null);
            }
          })
      )
    );
    salidas.forEach((id) => {
      if (id) {
        borrados++;
        idsBorrados.push(id);
      }
    });
  }

  if (estadoSeleccion.activo) salirDeSeleccion();
  refrescarVistaActual();

  if (borrados === 0) {
    anunciar('copiar-live', 'Could not remove the bookmarks');
    return false;
  }

  // Sin Undo, las notas de estos marcadores se retiran pasado el margen.
  programarLimpiezaDeMetadatos(
    idsBorrados.filter((id) => metadatosMarcadores.has(id))
  );

  const quitados = descriptores.filter(
    (d) => d && d.parentId && idsBorrados.includes(String(d.id))
  );
  const idPapelera = await registrarPapeleraDeMarcadores(quitados);

  const restaurables = descriptores.filter((d) => d && d.parentId);
  if (restaurables.length > 0) {
    ofrecerDeshacer(
      'Removed ' + borrados + ' bookmark' + (borrados === 1 ? '' : 's') + '.',
      accionDeshacerConPapelera(idPapelera, restaurables)
    );
  } else {
    anunciar('copiar-live', 'Bookmark removed');
  }

  return true;
}

/** Copia el subárbol de una carpeta (para recrearlo con Undo). */
async function capturarSubarbol(id) {
  if (!apiDisponible()) return null;

  if (typeof chrome.bookmarks.getSubTree === 'function') {
    try {
      const crudo = await comoPromesa(() => chrome.bookmarks.getSubTree(id));
      return Array.isArray(crudo) ? crudo[0] : crudo;
    } catch (_) {
      // Se intenta con el árbol completo.
    }
  }

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!arbol || !arbol[0]) return null;

  let encontrado = null;
  (function rec(nodo) {
    if (!nodo) return;
    if (String(nodo.id) === String(id)) {
      encontrado = nodo;
      return;
    }
    (nodo.children || []).forEach(rec);
  })(arbol[0]);

  return encontrado ? JSON.parse(JSON.stringify(encontrado)) : null;
}

/** Cuenta los marcadores que cuelgan de un nodo (incluido él mismo). */
function contarMarcadoresEnSubarbol(nodo) {
  if (!nodo) return 0;
  if (nodo.url) return 1;
  return (nodo.children || []).reduce(
    (total, hijo) => total + contarMarcadoresEnSubarbol(hijo),
    0
  );
}

/** ids de las carpetas de un subárbol (los marcadores no llevan color). */
function idsDeCarpetasEnSubarbol(nodo, salida = []) {
  if (!nodo || nodo.url) return salida;
  if (nodo.id !== undefined && nodo.id !== null) salida.push(String(nodo.id));
  (nodo.children || []).forEach((hijo) => idsDeCarpetasEnSubarbol(hijo, salida));
  return salida;
}

/** ids de los marcadores de un subárbol (para limpiar sus notas si no se deshace). */
function idsDeMarcadoresEnSubarbol(nodo, salida = []) {
  if (!nodo) return salida;
  if (nodo.url) {
    if (nodo.id !== undefined && nodo.id !== null) salida.push(String(nodo.id));
    return salida;
  }
  (nodo.children || []).forEach((hijo) => idsDeMarcadoresEnSubarbol(hijo, salida));
  return salida;
}

/*
 * Un Delete rápido y repetido lanzaría dos borrados en carrera: el segundo
 * removeTree fallaría ("ya no existe") y avisaría de un fallo que no lo es.
 * Mientras uno está en vuelo, no entra otro.
 */
let borrandoSubarbolEnCurso = false;

/** Borra una carpeta con todo su subárbol y ofrece Undo. */
async function borrarCarpetaConUndo(id) {
  if (borrandoSubarbolEnCurso) return false;
  if (!apiDisponible() || typeof chrome.bookmarks.removeTree !== 'function') return false;
  if (!id) return false;

  borrandoSubarbolEnCurso = true;
  try {
    let nodo = null;
    try {
      const crudo = await comoPromesa(() => chrome.bookmarks.get(id));
      nodo = Array.isArray(crudo) ? crudo[0] : crudo;
    } catch (_) {
      // Sin el nodo se borra igual; simplemente no habrá Undo.
    }

    /*
     * Las carpetas permanentes (Bookmarks bar, Other bookmarks…) cuelgan de la
     * raíz "0" y Chrome no permite borrarlas. Se avisa sin llamar a removeTree:
     * un error de la API dejaría un mensaje menos claro.
     */
    if (nodo && (!nodo.parentId || String(nodo.parentId) === '0')) {
      anunciar('copiar-live', 'This folder cannot be removed');
      return false;
    }

    const subarbol = await capturarSubarbol(id);
    const marcadores = contarMarcadoresEnSubarbol(subarbol);

    try {
      await comoPromesa(() => chrome.bookmarks.removeTree(id));
    } catch (_) {
      anunciar('copiar-live', 'Could not remove the folder');
      return false;
    }

    /*
     * Los colores de las carpetas borradas y las notas de sus marcadores se
     * limpian pasados el margen del Undo (mejoras 1 y 1.30.1): antes no,
     * porque la restauración necesita las entradas viejas para migrarlas al
     * id nuevo. Sólo entra lo que de verdad tiene entrada guardada.
     */
    if (subarbol) {
      programarLimpiezaDeColores(
        idsDeCarpetasEnSubarbol(subarbol).filter((id) => coloresCarpetas.has(id))
      );
      programarLimpiezaDeMetadatos(
        idsDeMarcadoresEnSubarbol(subarbol).filter((id) => metadatosMarcadores.has(id))
      );
    }

    refrescarVistaActual();

    let idPapeleraCarpeta = '';
    if (nodo && subarbol && nodo.parentId) {
      idPapeleraCarpeta = await registrarEnPapelera({
        tipo: 'carpeta',
        titulo: nodo.title || 'Folder',
        detalle:
          marcadores === 0
            ? ''
            : marcadores + (marcadores === 1 ? ' bookmark' : ' bookmarks'),
        subarbol,
        parentId: nodo.parentId,
        index: Number.isFinite(nodo.index) ? nodo.index : null,
        metadatos: copiarMetadatosDe(idsDeMarcadoresEnSubarbol(subarbol)),
        colores: copiarColoresDe(idsDeCarpetasEnSubarbol(subarbol)),
      });
    }

    if (nodo && subarbol && nodo.parentId) {
      const nombre = nodo.title ? ' “' + nodo.title + '”' : '';
      const contenido = marcadores === 0
        ? ''
        : ' and its ' + marcadores + (marcadores === 1 ? ' bookmark' : ' bookmarks');
      ofrecerDeshacer(
        'Removed folder' + nombre + contenido + '.',
        () =>
          restaurarSubarbol(subarbol, nodo.parentId, nodo.index).then(async (ok) => {
            if (ok && idPapeleraCarpeta) await borrarDePapelera(idPapeleraCarpeta);
          })
      );
    } else {
      anunciar('copiar-live', 'Folder removed');
    }

    return true;
  } finally {
    borrandoSubarbolEnCurso = false;
  }
}

async function restaurarSubarbol(raiz, parentId, index) {
  // Le dice a la limpieza aplazada de colores que espere (mejora 1).
  restaurandoSubarbolEnCurso = true;
  try {
    const crear = async (nodo, padre, posicion) => {
      try {
        const datos = { parentId: padre, title: nodo.title || '' };
        if (nodo.url) datos.url = nodo.url;
        if (Number.isFinite(posicion)) datos.index = posicion;

        const creado = await comoPromesa(() => chrome.bookmarks.create(datos));

        /*
         * Chrome asigna ids NUEVOS al recrear, y colores y notas viven en
         * localStorage keyed por id: sin migrarlos al id nuevo, el Undo
         * devolvería carpetas sin su color y marcadores sin su nota (y la
         * entrada vieja quedaría huérfana para siempre).
         */
        const idViejo = nodo.id === undefined || nodo.id === null ? '' : String(nodo.id);
        const idNuevo = creado && creado.id !== undefined && creado.id !== null
          ? String(creado.id)
          : '';
        if (idViejo && idNuevo) {
          const colorViejo = coloresCarpetas.get(idViejo);
          if (colorViejo) {
            coloresCarpetas.delete(idViejo);
            coloresCarpetas.set(idNuevo, colorViejo);
          }

          migrarMetadatosDeMarcador(idViejo, idNuevo);
        }

        if (!nodo.url) {
          const hijos = nodo.children || [];
          for (let i = 0; i < hijos.length; i++) {
            await crear(hijos[i], creado.id, i);
          }
        }
        return creado;
      } catch (_) {
        // Un nodo que falle no impide recuperar los demás.
        return null;
      }
    };

    const raizCreada = await crear(raiz, parentId, index);

    if (raizCreada) {
      // Sólo se persiste si hubo migración que guardar.
      guardarColoresCarpetas();
      guardarMetadatosDeMarcadores();
    } else {
      /*
       * La carpeta original pudo desaparecer entre el borrado y el Undo
       * (borrada en otra ventana): sin esto el subárbol se perdería sin
       * decir nada.
       */
      anunciar('copiar-live', 'Could not restore: the original folder no longer exists');
    }

    refrescarVistaActual();
    return !!raizCreada;
  } finally {
    restaurandoSubarbolEnCurso = false;
  }
}

/* Papelera histórica: ver papelera.js (script clásico cargado antes que este). */

function initPapelera() {
  const zona = document.getElementById('papelera');
  if (!zona) return;

  zona.addEventListener('dragover', (e) => {
    if (!arrastreMarcador && !arrastreCarpeta) return;
    if (e.preventDefault) e.preventDefault();
    if (e.dataTransfer) {
      try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* sin dataTransfer real */ }
    }
    zona.classList.add('is-drop');
  });

  zona.addEventListener('dragleave', () => zona.classList.remove('is-drop'));

  /*
   * Con teclado no se puede "soltar": la tecla Delete sobre una tarjeta
   * enfocada hace el mismo trabajo. Activar la papelera lo explica en vez de
   * quedarse muda (mejora de accesibilidad).
   */
  zona.addEventListener('keydown', (e) => {
    const tecla = String(e.key || '');
    if (tecla !== 'Enter' && tecla !== ' ' && tecla !== 'Delete') return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // En selección manda la barra: el Delete del documento borra lo marcado.
    if (tecla === 'Delete' && estadoSeleccion.activo) return;
    e.preventDefault();
    anunciar('copiar-live', 'Focus a bookmark or folder and press Delete to remove it');
  });

  zona.addEventListener('drop', (e) => {
    if (!arrastreMarcador && !arrastreCarpeta) return;
    if (e.preventDefault) e.preventDefault();
    zona.classList.remove('is-drop');

    if (arrastreMarcador) {
      const ids = arrastreMarcador.ids.slice();
      arrastreMarcador = null;
      void borrarMarcadoresConUndo(ids);
      return;
    }

    const id = arrastreCarpeta.id;
    arrastreCarpeta = null;
    void borrarCarpetaConUndo(id);
  });
}

async function moverCarpeta(id, parentId) {
  if (!apiDisponible() || typeof chrome.bookmarks.move !== 'function') return false;
  if (!id || !parentId) return false;
  if (String(id) === String(parentId)) return false;

  if (esDescendienteDeCarpeta(parentId, id)) {
    anunciar('copiar-live', 'Cannot move a folder into its own subfolder');
    return false;
  }

  let previo = null;
  try {
    const crudo = await comoPromesa(() => chrome.bookmarks.get(id));
    const nodo = Array.isArray(crudo) ? crudo[0] : crudo;
    if (nodo) {
      previo = {
        id: String(nodo.id),
        parentId: nodo.parentId,
        index: Number.isFinite(Number(nodo.index)) ? Number(nodo.index) : null,
      };
    }
  } catch (_) {
    // Sin posición original se mueve igual; no habrá Undo exacto.
  }

  /*
   * Las carpetas permanentes (hijas de la raíz "0") no se pueden mover: Chrome
   * rechazaría el move con un error genérico. Se avisa antes, como al borrar.
   */
  if (previo && (!previo.parentId || String(previo.parentId) === '0')) {
    anunciar('copiar-live', 'This folder cannot be moved');
    return false;
  }

  try {
    await comoPromesa(() => chrome.bookmarks.move(id, { parentId }));
  } catch (_) {
    anunciar('copiar-live', 'Could not move the folder');
    return false;
  }

  refrescarVistaActual();

  if (previo && previo.parentId) {
    ofrecerDeshacer('Moved 1 folder.', () => restaurarMovimientos([previo]));
  } else {
    anunciar('copiar-live', 'Folder moved');
  }

  return true;
}

async function restaurarMovimientos(descriptores) {
  const ordenados = [...(descriptores || [])].sort(
    (a, b) => (a.index === null ? 0 : a.index) - (b.index === null ? 0 : b.index)
  );

  for (const d of ordenados) {
    try {
      const destino = { parentId: d.parentId };
      if (d.index !== null && d.index !== undefined) destino.index = d.index;
      await comoPromesa(() => chrome.bookmarks.move(d.id, destino));
    } catch (_) {
      // La carpeta original pudo desaparecer; no hay nada más que hacer.
    }
  }

  refrescarVistaActual();
}

/* ------------------------------------------------ Notas y etiquetas */

const CLAVE_METADATOS = 'notasMarcadores';
const MAX_NOTA = 1000;
const MAX_ETIQUETAS = 10;
const MAX_ETIQUETA_LARGO = 40;
const MAX_METADATOS = 2000;

let metadatosMarcadores = leerMetadatosDeMarcadores();

function leerMetadatosDeMarcadores() {
  const mapa = new Map();
  try {
    const bruto = localStorage.getItem(CLAVE_METADATOS);
    if (!bruto) return mapa;
    const guardado = JSON.parse(bruto);
    if (!guardado || typeof guardado !== 'object') return mapa;

    Object.keys(guardado).slice(0, MAX_METADATOS).forEach((id) => {
      const dato = guardado[id];
      if (!dato || typeof dato !== 'object') return;

      const etiquetas = Array.isArray(dato.etiquetas)
        ? dato.etiquetas
            .filter((e) => typeof e === 'string' && e.trim())
            .map((e) => e.trim().slice(0, MAX_ETIQUETA_LARGO))
            .slice(0, MAX_ETIQUETAS)
        : [];
      const nota = typeof dato.nota === 'string' ? dato.nota.slice(0, MAX_NOTA) : '';
      if (etiquetas.length === 0 && !nota) return;

      mapa.set(String(id), { etiquetas, nota, t: Number(dato.t) || 0 });
    });
  } catch (_) {
    // Sin notas guardadas, la biblioteca se ve igual.
  }
  return mapa;
}

function guardarMetadatosDeMarcadores() {
  try {
    const salida = {};
    metadatosMarcadores.forEach((dato, id) => {
      salida[id] = { etiquetas: dato.etiquetas, nota: dato.nota, t: dato.t };
    });
    localStorage.setItem(CLAVE_METADATOS, JSON.stringify(salida));
  } catch (_) {
    // Sin almacenamiento la nota vale para esta pestaña.
  }
}

function metadatosDeMarcador(id) {
  return metadatosMarcadores.get(String(id)) || null;
}

/**
 * Mueve la nota/etiquetas de un marcador recreado al id NUEVO que le dio
 * Chrome. Sin esto, deshacer un borrado devolvería el marcador sin su nota.
 * Devuelve true si había algo que migrar (y por tanto que persistir).
 */
function migrarMetadatosDeMarcador(idViejo, idNuevo) {
  const viejo = idViejo === undefined || idViejo === null ? '' : String(idViejo);
  const nuevo = idNuevo === undefined || idNuevo === null ? '' : String(idNuevo);
  if (!viejo || !nuevo || viejo === nuevo) return false;

  const meta = metadatosMarcadores.get(viejo);
  if (!meta) return false;

  metadatosMarcadores.delete(viejo);
  metadatosMarcadores.set(nuevo, {
    etiquetas: meta.etiquetas,
    nota: meta.nota,
    t: meta.t,
  });
  return true;
}

/** Guarda etiquetas/nota; sin nada, borra la entrada. */
function guardarMetadatosDeMarcador(id, etiquetas, nota) {
  const clave = String(id);
  const unicas = [];
  const vistos = new Set();

  (etiquetas || []).forEach((etiqueta) => {
    const limpia = String(etiqueta || '').trim().slice(0, MAX_ETIQUETA_LARGO);
    if (!limpia) return;
    const normal = limpia.toLowerCase();
    if (vistos.has(normal)) return;
    vistos.add(normal);
    unicas.push(limpia);
  });

  const texto = String(nota || '').slice(0, MAX_NOTA).trim();

  if (unicas.length === 0 && !texto) {
    metadatosMarcadores.delete(clave);
  } else {
    metadatosMarcadores.set(clave, {
      etiquetas: unicas.slice(0, MAX_ETIQUETAS),
      nota: texto,
      t: Date.now(),
    });
  }

  if (metadatosMarcadores.size > MAX_METADATOS) {
    const masViejo = Array.from(metadatosMarcadores.entries())
      .sort((a, b) => a[1].t - b[1].t)[0];
    if (masViejo) metadatosMarcadores.delete(masViejo[0]);
  }

  guardarMetadatosDeMarcadores();
}

/** Pinta/repinta las etiquetas y la marca de nota dentro de la tarjeta. */
function rellenarMetadatosDeTarjeta(tarjeta, id) {
  const info = tarjeta.querySelector('.bookmark-card-info');
  if (!info) return;

  const previos = info.querySelectorAll('.bookmark-tags, .bookmark-note-dot');
  for (const previo of previos) {
    if (previo.parentNode) previo.parentNode.removeChild(previo);
  }

  const meta = metadatosDeMarcador(id);

  if (meta && meta.etiquetas.length > 0) {
    const caja = crearElemento('div', 'bookmark-tags');
    meta.etiquetas.slice(0, 3).forEach((etiqueta) => {
      caja.appendChild(crearElemento('span', 'bookmark-tag', etiqueta));
    });
    if (meta.etiquetas.length > 3) {
      caja.appendChild(crearElemento('span', 'bookmark-tag', '+' + (meta.etiquetas.length - 3)));
    }
    info.appendChild(caja);
  }

  if (meta && meta.nota) {
    const punto = crearElemento('span', 'bookmark-note-dot', '✎');
    punto.title = meta.nota.slice(0, 160);
    info.appendChild(punto);
  }

  const envoltorio = tarjeta.parentNode;
  const boton = envoltorio && envoltorio.querySelector
    ? envoltorio.querySelector('.bookmark-note-btn')
    : null;
  if (boton) boton.classList.toggle('tiene-nota', !!meta);
}

function actualizarMetadatosDeTarjetas() {
  const grid = document.getElementById('main-content-grid');
  if (!grid) return;

  const tarjetas = grid.querySelectorAll('.bookmark-card');
  for (const tarjeta of tarjetas) {
    rellenarMetadatosDeTarjeta(tarjeta, tarjeta.getAttribute('data-marcador-id'));
  }
}

const estadoNota = { abierto: false, id: null, url: '', titulo: '', focoOrigen: null };

function abrirNotaDeMarcador(item) {
  const modal = document.getElementById('nota-modal');
  if (!modal || !item || item.id === undefined || item.id === null) return;

  estadoNota.abierto = true;
  estadoNota.id = String(item.id);
  estadoNota.url = urlSegura(item.url) || '';
  estadoNota.titulo = item.title || '';
  estadoNota.focoOrigen = document.activeElement || null;

  const meta = metadatosDeMarcador(estadoNota.id);
  const titulo = document.getElementById('nota-marcador-titulo');
  const url = document.getElementById('nota-marcador-url');
  const etiquetas = document.getElementById('nota-etiquetas');
  const texto = document.getElementById('nota-texto');
  const aviso = document.getElementById('nota-aviso');

  if (titulo) titulo.textContent = estadoNota.titulo || estadoNota.url;
  if (url) url.textContent = estadoNota.url;
  if (etiquetas) etiquetas.value = meta ? meta.etiquetas.join(', ') : '';
  if (texto) texto.value = meta ? meta.nota : '';
  if (aviso) {
    aviso.classList.add('is-hidden');
    aviso.textContent = '';
  }

  modal.classList.remove('is-hidden');
  aislarFondo();
  if (etiquetas && typeof etiquetas.focus === 'function') etiquetas.focus();
}

function cerrarNota() {
  const modal = document.getElementById('nota-modal');
  if (!modal || !estadoNota.abierto) return;

  estadoNota.abierto = false;
  modal.classList.add('is-hidden');
  aislarFondo();

  const origen = estadoNota.focoOrigen;
  estadoNota.focoOrigen = null;
  if (origen && typeof origen.focus === 'function' && document.contains(origen)) {
    origen.focus({ preventScroll: true });
  }
}

function guardarNotaDesdeElEditor() {
  if (!estadoNota.abierto) return;

  const etiquetas = document.getElementById('nota-etiquetas');
  const texto = document.getElementById('nota-texto');
  const lista = String(etiquetas ? etiquetas.value : '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);

  guardarMetadatosDeMarcador(estadoNota.id, lista, texto ? texto.value : '');
  actualizarMetadatosDeTarjetas();
  cerrarNota();
  anunciar('copiar-live', 'Note saved');
}

function borrarNotaDelEditor() {
  if (!estadoNota.abierto) return;

  guardarMetadatosDeMarcador(estadoNota.id, [], '');
  actualizarMetadatosDeTarjetas();
  cerrarNota();
  anunciar('copiar-live', 'Note removed');
}

function initNotas() {
  const modal = document.getElementById('nota-modal');
  if (!modal) return;

  trampaDeFoco(modal);

  const cerrar = document.getElementById('nota-modal-cerrar');
  if (cerrar) cerrar.addEventListener('click', cerrarNota);

  const cancelar = document.getElementById('nota-cancelar');
  if (cancelar) cancelar.addEventListener('click', cerrarNota);

  const guardar = document.getElementById('nota-guardar');
  if (guardar) guardar.addEventListener('click', guardarNotaDesdeElEditor);

  const borrar = document.getElementById('nota-borrar');
  if (borrar) borrar.addEventListener('click', borrarNotaDelEditor);

  modal.addEventListener('click', (e) => {
    if (e.target === modal) cerrarNota();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !estadoNota.abierto) return;
    e.preventDefault();
    cerrarNota();
  });
}

/* Atajos de teclado: ver paleta.js (al final). */

/* Copia de ajustes y sincronización: ver ajustes.js. */

/* ------------------------------------------------------ Exportar */

function fechaDeHoy() {
  const d = new Date();
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}

/** Fila de exportación con los metadatos locales del marcador. */
function filaDeExportacion(bm, folder) {
  const meta = metadatosDeMarcador(bm && bm.id);
  return {
    title: (bm && bm.title) || '',
    url: (bm && bm.url) || '',
    folder: folder || '',
    tags: meta ? meta.etiquetas.join(' ') : '',
    note: meta ? meta.nota : '',
  };
}

/** Lo que se exporta: la búsqueda abierta, la carpeta actual o toda la biblioteca. */
async function datosParaExportar() {
  const dropdown = document.getElementById('search-results');
  if (
    dropdown &&
    dropdown.classList.contains('active') &&
    Array.isArray(estado.resultados) &&
    estado.resultados.length > 0
  ) {
    return estado.resultados.map((bm) =>
      filaDeExportacion(bm, rutaDeCarpetaDelMarcador(bm))
    );
  }

  if (nivel.tipo === 'carpeta' && nivel.folderId !== null) {
    const ruta = estado.pila.map((n) => n.title || '').filter(Boolean).join(' / ');
    return (nivel.bookmarks || []).map((bm) => filaDeExportacion(bm, ruta));
  }

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!arbol || !arbol[0]) return [];
  return marcadoresDelArbol(arbol[0]).map((bm) =>
    filaDeExportacion(bm, rutaDeCarpetaDelMarcador(bm))
  );
}

function exportarACSV(filas) {
  const escapar = (valor) =>
    '"' + String(valor === undefined || valor === null ? '' : valor).replace(/"/g, '""') + '"';

  const lineas = ['"title","url","folder","tags","note"'];
  (filas || []).forEach((f) => {
    lineas.push(
      [
        escapar(f.title),
        escapar(f.url),
        escapar(f.folder),
        escapar(f.tags),
        escapar(f.note),
      ].join(',')
    );
  });

  // BOM: Excel abre el UTF-8 con acentos sin preguntar.
  return '\ufeff' + lineas.join('\r\n');
}

function exportarAMarkdown(filas) {
  const escaparTitulo = (texto) => String(texto || '').replace(/([\[\]])/g, '\\$1');
  return (filas || [])
    .map((f) => {
      const url = String(f.url || '').replace(/\)/g, '\\)');
      const extra = [];
      if (f.tags) {
        extra.push(
          String(f.tags)
            .split(/\s+/)
            .filter(Boolean)
            .map((t) => '#' + t)
            .join(' ')
        );
      }
      if (f.note) extra.push('_' + String(f.note).replace(/\n/g, ' ') + '_');

      return '- [' + escaparTitulo(f.title || f.url) + '](' + url + ')' +
        (f.folder ? ' — ' + f.folder : '') +
        (extra.length > 0 ? ' · ' + extra.join(' · ') : '');
    })
    .join('\n');
}

function descargarArchivo(nombre, texto, tipo) {
  try {
    if (
      typeof Blob !== 'function' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return false;
    }

    const blob = new Blob([texto], { type: tipo });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    a.className = 'sr-only';
    document.body.appendChild(a);
    a.click();
    if (a.parentNode) a.parentNode.removeChild(a);
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch (_) { /* ya revocada */ }
    }, 1000);
    return true;
  } catch (_) {
    return false;
  }
}

async function exportarVistaActual(formato) {
  const filas = await datosParaExportar();
  if (!filas || filas.length === 0) {
    anunciar('copiar-live', 'Nothing to export');
    return false;
  }

  const esCSV = formato === 'csv';
  const texto = esCSV ? exportarACSV(filas) : exportarAMarkdown(filas);
  const nombre = 'bookmarks-' + fechaDeHoy() + (esCSV ? '.csv' : '.md');
  const ok = descargarArchivo(
    nombre,
    texto,
    esCSV ? 'text/csv;charset=utf-8' : 'text/markdown;charset=utf-8'
  );

  anunciar('copiar-live', ok ? filas.length + ' bookmarks exported' : 'Could not export');
  return ok;
}

function initExportar() {
  const boton = document.getElementById('exportar-btn');
  const menu = document.getElementById('exportar-menu');
  if (!boton || !menu) return;

  const cerrar = () => {
    menu.classList.add('is-hidden');
    boton.setAttribute('aria-expanded', 'false');
  };

  boton.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu.classList.contains('is-hidden')) {
      cerrar();
      return;
    }
    menu.classList.remove('is-hidden');
    boton.setAttribute('aria-expanded', 'true');
  });

  menu.addEventListener('click', (e) => {
    const item = e.target && e.target.closest ? e.target.closest('[data-exportar]') : null;
    if (!item) return;
    const formato = item.getAttribute('data-exportar');
    cerrar();
    void exportarVistaActual(formato);
  });

  document.addEventListener('click', (e) => {
    if (menu.classList.contains('is-hidden')) return;
    if (e.target === boton || menu.contains(e.target)) return;
    cerrar();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menu.classList.contains('is-hidden')) return;
    e.preventDefault();
    cerrar();
    if (typeof boton.focus === 'function') boton.focus();
  });
}

/* ------------------------------------------------ Búsquedas guardadas */

const CLAVE_BUSQUEDAS_GUARDADAS = 'busquedasGuardadas';
const MAX_BUSQUEDAS_GUARDADAS = 10;

function leerBusquedasGuardadas() {
  try {
    const bruto = localStorage.getItem(CLAVE_BUSQUEDAS_GUARDADAS);
    if (!bruto) return [];
    const lista = JSON.parse(bruto);
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((q) => typeof q === 'string' && q.trim().length >= BUSQUEDA_MIN_CARACTERES)
      .slice(0, MAX_BUSQUEDAS_GUARDADAS);
  } catch (_) {
    return [];
  }
}

function guardarBusquedasGuardadas(lista) {
  try {
    localStorage.setItem(CLAVE_BUSQUEDAS_GUARDADAS, JSON.stringify(lista));
  } catch (_) {
    // Sin almacenamiento se pierden al cerrar; no es grave.
  }
}

function guardarBusquedaActual() {
  const input = document.getElementById('search-input');
  if (!input) return false;

  const consulta = String(input.value || '').trim();
  if (consulta.length < BUSQUEDA_MIN_CARACTERES) return false;

  const lista = leerBusquedasGuardadas().filter(
    (q) => q.toLowerCase() !== consulta.toLowerCase()
  );
  lista.unshift(consulta);
  guardarBusquedasGuardadas(lista.slice(0, MAX_BUSQUEDAS_GUARDADAS));
  anunciar('copiar-live', 'Search saved');

  const boton = document.getElementById('search-save');
  if (boton) {
    boton.textContent = '★';
    setTimeout(() => { boton.textContent = '☆'; }, 1200);
  }
  return true;
}

function limpiarBusquedasGuardadas() {
  guardarBusquedasGuardadas([]);
  anunciar('copiar-live', 'Saved searches cleared');
}

function ejecutarBusquedaGuardada(consulta) {
  const input = document.getElementById('search-input');
  if (input) {
    input.value = consulta;
    if (typeof input.focus === 'function') input.focus();
  }
  anotarBusqueda(consulta);
  buscar(consulta);
}

function initBuscadorGuardado() {
  const boton = document.getElementById('search-save');
  const input = document.getElementById('search-input');
  if (!boton) return;

  const sincronizar = () => {
    const listo = !!input && String(input.value || '').trim().length >= BUSQUEDA_MIN_CARACTERES;
    boton.disabled = !listo;
    boton.title = listo ? 'Save this search' : 'Type something to save it';
  };

  boton.addEventListener('click', () => {
    guardarBusquedaActual();
  });

  if (input) {
    input.addEventListener('input', sincronizar);
    input.addEventListener('change', sincronizar);
  }
  sincronizar();
}

/* -------------------------------------------------- Títulos vacíos */

function tituloParaUrlSinTitulo(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return host || String(url || '');
  } catch (_) {
    return String(url || '');
  }
}

async function arreglarTitulosSinTitulo() {
  if (!apiDisponible() || typeof chrome.bookmarks.update !== 'function') return;

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!arbol || !arbol[0]) return;

  const sinTitulo = marcadoresDelArbol(arbol[0]).filter(
    (bm) => !String(bm.title || '').trim() && urlSegura(bm.url)
  );
  if (sinTitulo.length === 0) return;

  const cambios = [];
  const tanda = 8;
  for (let i = 0; i < sinTitulo.length && cambios.length < 500; i += tanda) {
    const grupo = sinTitulo.slice(i, i + tanda);
    const salidas = await Promise.all(
      grupo.map(async (bm) => {
        try {
          await comoPromesa(() =>
            chrome.bookmarks.update(bm.id, { title: tituloParaUrlSinTitulo(bm.url) })
          );
          return { id: bm.id, titulo: bm.title || '' };
        } catch (_) {
          return null;
        }
      })
    );
    salidas.forEach((salida) => {
      if (salida) cambios.push(salida);
    });
  }

  if (cambios.length > 0) {
    ofrecerDeshacer(
      'Updated ' + cambios.length + ' title' + (cambios.length === 1 ? '' : 's') + '.',
      () => restaurarTitulosSinTitulo(cambios)
    );
    cerrarSalud();
    refrescarVistaActual();
  }
}

async function restaurarTitulosSinTitulo(cambios) {
  for (const cambio of cambios) {
    try {
      await comoPromesa(() => chrome.bookmarks.update(cambio.id, { title: cambio.titulo }));
    } catch (_) {
      // El marcador pudo desaparecer; no hay nada más que hacer.
    }
  }
  refrescarVistaActual();
}

/* ------------------------------------------------ Colores de carpeta */

const CLAVE_COLORES = 'coloresCarpetas';
const COLORES_CARPETA = ['blue', 'teal', 'green', 'purple', 'pink', 'amber'];

let coloresCarpetas = leerColoresCarpetas();

function leerColoresCarpetas() {
  const mapa = new Map();
  try {
    const bruto = localStorage.getItem(CLAVE_COLORES);
    if (!bruto) return mapa;
    const guardado = JSON.parse(bruto);
    if (!guardado || typeof guardado !== 'object') return mapa;
    Object.keys(guardado).forEach((id) => {
      const color = guardado[id];
      if (!id || COLORES_CARPETA.indexOf(color) === -1) return;
      mapa.set(String(id), color);
    });
  } catch (_) {
    // Sin colores guardados se queda todo como siempre.
  }
  return mapa;
}

function guardarColoresCarpetas() {
  try {
    const salida = {};
    coloresCarpetas.forEach((color, id) => {
      salida[id] = color;
    });
    localStorage.setItem(CLAVE_COLORES, JSON.stringify(salida));
  } catch (_) {
    // Sin almacenamiento el color vale para esta pestaña.
  }
  programarSyncAjustes();
}

/*
 * Un borrado sin Undo deja el color keyed por un id que ya no existe. Se
 * limpia en dos momentos: al arrancar (lo que dejó una página cerrada) y
 * pasado el margen del Undo (lo que no se deshizo). Nunca antes: la
 * restauración necesita la entrada vieja para migrarla al id nuevo.
 */
const MARGEN_LIMPIEZA_COLORES_MS = 2000;
let limpiezaInicialDeColoresHecha = false;
let restaurandoSubarbolEnCurso = false;

/** Retira los colores cuyo id ya no existe (deja intactos los vivos). */
function limpiarColoresHuerfanos(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;

  let retirados = 0;
  for (const id of ids) {
    const clave = String(id);
    if (estado.foldersMap.has(clave)) continue; // existe: no es huérfana
    if (coloresCarpetas.delete(clave)) retirados++;
  }
  if (retirados > 0) guardarColoresCarpetas();
}

/** Limpieza diferida: cada borrado respeta su propia ventana de Undo. */
function programarLimpiezaDeColores(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;

  const pasar = () => {
    if (restaurandoSubarbolEnCurso) {
      // Una restauración en vuelo puede estar migrando estos ids: se espera.
      setTimeout(pasar, MARGEN_LIMPIEZA_COLORES_MS);
      return;
    }
    limpiarColoresHuerfanos(ids);
  };

  setTimeout(pasar, DESHACER_MS + MARGEN_LIMPIEZA_COLORES_MS);
}

/*
 * Gemela de la limpieza de colores, para notas y etiquetas. Los ids que
 * llegan son los que ESTE borrado ha retirado de verdad: Chrome no reutiliza
 * ids, así que si al pasar el margen la entrada sigue bajo el id viejo es
 * huérfana. Si se deshizo, la restauración ya la migró al id nuevo y borrar
 * el viejo no toca nada.
 */
function limpiarMetadatosHuerfanos(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;

  let retirados = 0;
  for (const id of ids) {
    if (metadatosMarcadores.delete(String(id))) retirados++;
  }
  if (retirados > 0) guardarMetadatosDeMarcadores();
}

/** Limpieza diferida de notas: mismo margen que la de colores. */
function programarLimpiezaDeMetadatos(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;

  const pasar = () => {
    if (restaurandoSubarbolEnCurso) {
      // Una restauración en vuelo puede estar migrando estos ids: se espera.
      setTimeout(pasar, MARGEN_LIMPIEZA_COLORES_MS);
      return;
    }
    limpiarMetadatosHuerfanos(ids);
  };

  setTimeout(pasar, DESHACER_MS + MARGEN_LIMPIEZA_COLORES_MS);
}

/** Al arrancar no hay Undo pendiente: fuera los colores de ids muertos. */
function limpiezaInicialDeColores() {
  if (limpiezaInicialDeColoresHecha) return;
  limpiezaInicialDeColoresHecha = true;
  limpiarColoresHuerfanos(Array.from(coloresCarpetas.keys()));
}

function colorDeCarpeta(id) {
  return coloresCarpetas.get(String(id)) || '';
}

function ponerColorDeCarpeta(id, color) {
  const clave = String(id);
  if (!clave) return;

  if (COLORES_CARPETA.indexOf(color) === -1) coloresCarpetas.delete(clave);
  else coloresCarpetas.set(clave, color);

  guardarColoresCarpetas();
  sincronizarFilaDeColor();
  pintarArbolCarpetas();
  actualizarColoresDeTarjetas();
}

/** Recolorea las tarjetas ya pintadas sin reconstruirlas. */
function actualizarColoresDeTarjetas() {
  const grid = document.getElementById('main-content-grid');
  if (!grid) return;

  const tarjetas = grid.querySelectorAll('.folder-card');
  for (const tarjeta of tarjetas) {
    const id = tarjeta.getAttribute('data-carpeta-id');
    if (!id) continue;
    const color = colorDeCarpeta(id);
    if (color) tarjeta.setAttribute('data-color', color);
    else tarjeta.removeAttribute('data-color');
  }
}

function sincronizarFilaDeColor() {
  const fila = document.getElementById('carpeta-color-fila');
  if (!fila) return;

  const esCarpeta = nivel.tipo === 'carpeta' && nivel.folderId !== null;
  fila.classList.toggle('is-hidden', !esCarpeta);
  if (!esCarpeta) return;

  const actual = colorDeCarpeta(nivel.folderId);
  const botones = fila.querySelectorAll('.color-swatch');
  for (const boton of botones) {
    const color = boton.getAttribute('data-color') || '';
    boton.setAttribute('aria-pressed', color === actual ? 'true' : 'false');
  }
}

function initColoresDeCarpeta() {
  const fila = document.getElementById('carpeta-color-fila');
  if (!fila) return;

  const botones = fila.querySelectorAll('.color-swatch');
  for (const boton of botones) {
    boton.addEventListener('click', () => {
      if (nivel.tipo !== 'carpeta' || nivel.folderId === null) return;
      ponerColorDeCarpeta(nivel.folderId, boton.getAttribute('data-color') || '');
    });
  }

  sincronizarFilaDeColor();
}

/* ------------------------------------------------ Salud de la biblioteca */

const estadoSalud = {
  abierto: false,
  escaneando: false,
  datos: null,
  focoOrigen: null,
};

/** Cuenta marcadores, carpetas y marcadores sin título de un árbol. */
function contarBiblioteca(raiz) {
  const cuenta = { marcadores: 0, carpetas: 0, sinTitulo: 0 };
  const pila = [raiz];

  while (pila.length > 0) {
    const nodo = pila.pop();
    if (!nodo) continue;

    const esRaizTecnica = nodo.id === undefined || nodo.id === ID_RAIZ;
    if (!esRaizTecnica) {
      if (nodo.url) {
        cuenta.marcadores++;
        if (!String(nodo.title || '').trim()) cuenta.sinTitulo++;
      } else {
        cuenta.carpetas++;
      }
    }

    (nodo.children || []).forEach((hijo) => pila.push(hijo));
  }

  return cuenta;
}

async function abrirSalud() {
  const modal = document.getElementById('salud-modal');
  if (!modal || estadoSalud.abierto) return;

  estadoSalud.abierto = true;
  estadoSalud.escaneando = true;
  estadoSalud.datos = null;
  estadoSalud.focoOrigen = document.activeElement || null;

  pintarSalud();
  modal.classList.remove('is-hidden');
  aislarFondo();

  const cerrar = document.getElementById('salud-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus({ preventScroll: true });

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!estadoSalud.abierto) return;

  if (!arbol || !arbol[0]) {
    estadoSalud.escaneando = false;
    pintarSalud();
    return;
  }

  const cuenta = contarBiblioteca(arbol[0]);
  const grupos = await agruparDuplicados(arbol[0]);
  if (!estadoSalud.abierto) return;

  const problemas =
    typeof listaDeProblemas === 'function'
      ? listaDeProblemas(estadoComprobacion.resultados).length
      : 0;

  estadoSalud.datos = {
    marcadores: cuenta.marcadores,
    carpetas: cuenta.carpetas,
    sinTitulo: cuenta.sinTitulo,
    grupos: grupos.length,
    copiasExtra: grupos.reduce((suma, g) => suma + g.length - 1, 0),
    problemas,
    comprobado: estadoComprobacion.resultados.length > 0,
  };
  estadoSalud.escaneando = false;
  pintarSalud();
}

function tarjetaDeSalud(etiqueta, valor, detalle) {
  const caja = crearElemento('div', 'salud-card');
  caja.appendChild(crearElemento('span', 'salud-valor', String(valor)));
  caja.appendChild(crearElemento('span', 'salud-etiqueta', etiqueta));
  if (detalle) caja.appendChild(crearElemento('span', 'salud-detalle', detalle));
  return caja;
}

function pintarSalud() {
  const grid = document.getElementById('salud-grid');
  const sub = document.getElementById('salud-modal-sub');
  const resumen = document.getElementById('salud-resumen');
  if (!grid) return;

  grid.replaceChildren();

  if (estadoSalud.escaneando) {
    if (sub) sub.textContent = 'Scanning your library…';
    if (resumen) resumen.textContent = '';
    const titulos = document.getElementById('salud-titulos');
    if (titulos) {
      titulos.disabled = true;
      titulos.textContent = 'Fix untitled';
    }
    grid.appendChild(
      crearElemento('p', 'imp-vacio', 'Counting bookmarks, duplicates and broken links…')
    );
    return;
  }

  const d = estadoSalud.datos || {
    marcadores: 0, carpetas: 0, sinTitulo: 0, grupos: 0, copiasExtra: 0,
    problemas: 0, comprobado: false,
  };

  if (sub) sub.textContent = d.marcadores + ' bookmarks · ' + d.carpetas + ' folders';

  grid.appendChild(tarjetaDeSalud('Bookmarks', d.marcadores, 'in this browser'));
  grid.appendChild(tarjetaDeSalud('Folders', d.carpetas, 'including subfolders'));
  grid.appendChild(
    tarjetaDeSalud(
      'Untitled',
      d.sinTitulo,
      d.sinTitulo === 0 ? 'all have a name' : 'bookmarks without a name'
    )
  );
  grid.appendChild(
    tarjetaDeSalud(
      'Duplicates',
      d.copiasExtra,
      d.grupos === 0 ? 'no repeated addresses' : d.grupos + ' group' + (d.grupos === 1 ? '' : 's')
    )
  );
  grid.appendChild(
    tarjetaDeSalud(
      'Broken links',
      d.comprobado ? d.problemas : '—',
      d.comprobado ? 'from the last check' : 'not checked yet'
    )
  );

  if (resumen) {
    resumen.textContent =
      d.sinTitulo + d.copiasExtra + d.problemas === 0
        ? 'Nothing obvious to clean up.'
        : 'Review the cards and use the shortcuts below.';
  }

  const titulos = document.getElementById('salud-titulos');
  if (titulos) {
    titulos.disabled = d.sinTitulo === 0;
    titulos.textContent = d.sinTitulo
      ? 'Fix ' + d.sinTitulo + ' untitled'
      : 'Fix untitled';
  }
}

function cerrarSalud() {
  const modal = document.getElementById('salud-modal');
  if (!modal || !estadoSalud.abierto) return;

  estadoSalud.abierto = false;
  estadoSalud.escaneando = false;
  modal.classList.add('is-hidden');
  aislarFondo();

  const origen = estadoSalud.focoOrigen;
  estadoSalud.focoOrigen = null;
  if (origen && typeof origen.focus === 'function' && document.contains(origen)) {
    origen.focus({ preventScroll: true });
  }
}

function initSalud() {
  const abrir = document.getElementById('salud-scan');
  if (abrir) abrir.addEventListener('click', () => void abrirSalud());

  const modal = document.getElementById('salud-modal');
  const cerrar = document.getElementById('salud-modal-cerrar');
  if (cerrar) cerrar.addEventListener('click', cerrarSalud);

  const cancelar = document.getElementById('salud-cancelar');
  if (cancelar) cancelar.addEventListener('click', cerrarSalud);

  const duplicados = document.getElementById('salud-duplicados');
  if (duplicados) {
    duplicados.addEventListener('click', () => {
      cerrarSalud();
      void abrirDuplicados();
    });
  }

  const titulos = document.getElementById('salud-titulos');
  if (titulos) {
    titulos.addEventListener('click', () => void arreglarTitulosSinTitulo());
  }

  const enlaces = document.getElementById('salud-enlaces');
  if (enlaces) {
    enlaces.addEventListener('click', () => {
      cerrarSalud();
      const boton = document.getElementById('link-check-start');
      if (boton) boton.click();
    });
  }

  if (modal) {
    trampaDeFoco(modal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) cerrarSalud();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && estadoSalud.abierto) cerrarSalud();
    });
  }
}

/* ------------------------------------------------ Preferencias de interfaz */

const CLAVE_UI = 'preferenciasUi';
const DENSIDADES_UI = ['comoda', 'compacta'];
const REJILLAS_UI = ['pequena', 'normal', 'grande'];

let preferenciasUi = leerPreferenciasUi();

function leerPreferenciasUi() {
  const base = { densidad: 'comoda', rejilla: 'normal', enlaces: 'nueva' };
  try {
    const bruto = localStorage.getItem(CLAVE_UI);
    if (!bruto) return base;
    const guardado = JSON.parse(bruto);
    if (guardado && DENSIDADES_UI.indexOf(guardado.densidad) !== -1) {
      base.densidad = guardado.densidad;
    }
    if (guardado && REJILLAS_UI.indexOf(guardado.rejilla) !== -1) {
      base.rejilla = guardado.rejilla;
    }
    if (guardado && (guardado.enlaces === 'nueva' || guardado.enlaces === 'actual')) {
      base.enlaces = guardado.enlaces;
    }
  } catch (_) {
    // Preferencias corruptas: se queda con los valores de siempre.
  }
  return base;
}

function guardarPreferenciasUi() {
  try {
    localStorage.setItem(CLAVE_UI, JSON.stringify(preferenciasUi));
  } catch (_) {
    // Sin almacenamiento la densidad vale para esta pestaña.
  }
  programarSyncAjustes();
}

function aplicarPreferenciasUi() {
  const raiz = document.documentElement;
  if (raiz) {
    raiz.setAttribute('data-densidad', preferenciasUi.densidad);
    raiz.setAttribute('data-rejilla', preferenciasUi.rejilla);
  }

  const botones = document.querySelectorAll('[data-densidad], [data-rejilla], [data-enlaces]');
  for (const boton of botones) {
    const densidad = boton.getAttribute('data-densidad');
    const rejilla = boton.getAttribute('data-rejilla');
    const enlaces = boton.getAttribute('data-enlaces');
    if (densidad) {
      boton.setAttribute('aria-pressed', densidad === preferenciasUi.densidad ? 'true' : 'false');
    }
    if (rejilla) {
      boton.setAttribute('aria-pressed', rejilla === preferenciasUi.rejilla ? 'true' : 'false');
    }
    if (enlaces) {
      boton.setAttribute('aria-pressed', enlaces === preferenciasUi.enlaces ? 'true' : 'false');
    }
  }
}

function initPreferenciasUi() {
  const botones = document.querySelectorAll('[data-densidad], [data-rejilla], [data-enlaces]');
  for (const boton of botones) {
    boton.addEventListener('click', () => {
      const densidad = boton.getAttribute('data-densidad');
      const rejilla = boton.getAttribute('data-rejilla');
      const enlaces = boton.getAttribute('data-enlaces');
      if (densidad && DENSIDADES_UI.indexOf(densidad) !== -1) preferenciasUi.densidad = densidad;
      if (rejilla && REJILLAS_UI.indexOf(rejilla) !== -1) preferenciasUi.rejilla = rejilla;
      if (enlaces === 'nueva' || enlaces === 'actual') preferenciasUi.enlaces = enlaces;
      guardarPreferenciasUi();
      aplicarPreferenciasUi();
    });
  }
  aplicarPreferenciasUi();
}

/* ------------------------------------------------ Portapapeles */

async function copiarAlPortapapeles(texto, etiqueta) {
  const valor = String(texto || '');
  if (!valor) return false;

  let copiado = false;

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(valor);
      copiado = true;
    } catch (_) {
      // La API existe pero el navegador la deniega: se prueba la reserva.
      copiado = false;
    }
  }

  if (!copiado) {
    try {
      const area = document.createElement('textarea');
      area.value = valor;
      area.setAttribute('readonly', '');
      area.className = 'sr-only';
      document.body.appendChild(area);
      if (typeof area.select === 'function') area.select();
      copiado = typeof document.execCommand === 'function' && document.execCommand('copy');
      if (area.parentNode) area.parentNode.removeChild(area);
    } catch (_) {
      copiado = false;
    }
  }

  anunciar('copiar-live', copiado ? (etiqueta || 'Link') + ' copied' : 'Could not copy');
  return copiado;
}

/* ------------------------------------------------ Última navegación */

const CLAVE_NAVEGACION = 'ultimaNavegacion';
let navegacionPrevista = null;
let temporizadorNavegacion = null;

function leerNavegacionGuardada() {
  try {
    const bruto = localStorage.getItem(CLAVE_NAVEGACION);
    if (!bruto) return null;
    const dato = JSON.parse(bruto);
    if (!dato || !Array.isArray(dato.pila) || dato.pila.length === 0) return null;

    const pila = dato.pila.map((n) => ({
      id: n && n.id !== undefined ? n.id : null,
      title: String((n && n.title) || ''),
    }));
    if (pila[0].id !== null) return null;

    return {
      pila,
      tipo: dato.tipo === 'carpeta' ? 'carpeta' : 'raiz',
      folderId: dato.folderId === undefined ? null : dato.folderId,
      carpetas: Math.max(0, Number(dato.carpetas) || 0),
      subcarpetas: Math.max(0, Number(dato.subcarpetas) || 0),
      bookmarks: Math.max(0, Number(dato.bookmarks) || 0),
      scrollY: Math.max(0, Number(dato.scrollY) || 0),
    };
  } catch (_) {
    return null;
  }
}

function guardarNavegacion() {
  try {
    localStorage.setItem(
      CLAVE_NAVEGACION,
      JSON.stringify({
        pila: estado.pila.map((n) => ({
          id: n.id === undefined ? null : n.id,
          title: n.title || '',
        })),
        tipo: nivel.tipo,
        folderId: nivel.folderId,
        carpetas: nivel.carpetasPintadas,
        subcarpetas: nivel.subcarpetasPintadas,
        bookmarks: nivel.bookmarksPintados,
        scrollY:
          typeof window !== 'undefined' && Number(window.scrollY) > 0
            ? Number(window.scrollY)
            : 0,
      })
    );
  } catch (_) {
    // Sin almacenamiento se abre siempre en la raíz; no es grave.
  }
}

/** Deja la pila guardada (si sigue siendo válida) y prepara su restauración. */
function restaurarNavegacionGuardada() {
  const nav = leerNavegacionGuardada();

  if (nav && nav.pila.length > 1) {
    const valida = nav.pila.every((n) => n.id === null || estado.foldersMap.has(n.id));
    if (valida) {
      estado.pila = nav.pila.map((n) => ({ id: n.id, title: n.title || TITULO_RAIZ }));
      navegacionPrevista = nav;
      return;
    }
  }

  estado.pila = [{ id: null, title: TITULO_RAIZ }];
  navegacionPrevista = null;
}

/** Al terminar de pintar el nivel restaurado, devuelve el scroll. */
function consumirNavegacionPrevista(tipo, folderId) {
  if (!navegacionPrevista) return;
  if (navegacionPrevista.tipo !== tipo) return;
  if (tipo === 'carpeta' && String(navegacionPrevista.folderId) !== String(folderId)) return;

  const y = navegacionPrevista.scrollY;
  navegacionPrevista = null;
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo(0, y);
  }
}

function initNavegacion() {
  // Guarda el scroll con un pequeño retardo: el evento salta decenas de veces.
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  window.addEventListener('scroll', () => {
    clearTimeout(temporizadorNavegacion);
    temporizadorNavegacion = setTimeout(guardarNavegacion, 200);
  });
}

/* ------------------------------------------------------ Multiselección */

const MAX_ABRIR_SELECCION = 30;

const estadoSeleccion = {
  activo: false,
  marcadores: new Map(),
  ambito: null,
};

function ambitoActual() {
  return nivel.tipo + ':' + (nivel.folderId || '');
}

function sincronizarBarraDeSeleccion() {
  const barra = document.getElementById('seleccion-barra');
  const cuenta = document.getElementById('seleccion-cuenta');
  const abrir = document.getElementById('seleccion-abrir');
  const boton = document.getElementById('seleccion-btn');
  const n = estadoSeleccion.marcadores.size;

  if (barra) barra.classList.toggle('is-hidden', !estadoSeleccion.activo);
  if (cuenta) cuenta.textContent = n === 1 ? '1 selected' : n + ' selected';
  if (abrir) {
    abrir.disabled = n === 0;
    abrir.textContent = n > 0 ? 'Open ' + Math.min(n, MAX_ABRIR_SELECCION) : 'Open';
  }

  if (boton) {
    // Seleccionar sólo tiene sentido donde hay marcadores.
    boton.classList.toggle('is-hidden', nivel.tipo !== 'carpeta');
    boton.setAttribute('aria-pressed', estadoSeleccion.activo ? 'true' : 'false');
    boton.textContent = estadoSeleccion.activo ? 'Done' : 'Select';
  }

  poblarDestinosDeSeleccion();

  const mover = document.getElementById('seleccion-mover');
  const destino = document.getElementById('seleccion-destino');
  if (mover) mover.disabled = n === 0 || !destino || !destino.value;

  const borrar = document.getElementById('seleccion-borrar');
  if (borrar) borrar.disabled = n === 0;

  actualizarTarjetasSeleccionables();
}

/** Rellena el desplegable de "mover a carpeta" sin pisar la elección actual. */
function poblarDestinosDeSeleccion() {
  const select = document.getElementById('seleccion-destino');
  if (!select) return;

  const carpetas = [...estado.foldersList].sort(compararCarpetas);
  const firma = carpetas.map((c) => String(c.id)).join('|');
  if (select.getAttribute('data-firma') === firma) return;

  const valor = select.value || '';
  select.replaceChildren();

  const vacio = document.createElement('option');
  vacio.value = '';
  vacio.textContent = 'Move to…';
  select.appendChild(vacio);

  carpetas.forEach((carpeta) => {
    const opcion = document.createElement('option');
    opcion.value = String(carpeta.id);
    opcion.textContent = carpeta.title || '(untitled)';
    select.appendChild(opcion);
  });

  select.setAttribute('data-firma', firma);
  if (valor) select.value = valor;
}

function actualizarTarjetasSeleccionables() {
  const grid = document.getElementById('main-content-grid');
  if (!grid) return;

  const tarjetas = grid.querySelectorAll('.bookmark-card');
  for (const tarjeta of tarjetas) {
    const id = tarjeta.getAttribute('data-marcador-id');
    const marcada = !!id && estadoSeleccion.marcadores.has(String(id));

    tarjeta.classList.toggle('is-seleccionable', estadoSeleccion.activo);
    tarjeta.classList.toggle('is-seleccionado', marcada);
    tarjeta.setAttribute(
      'draggable',
      estadoSeleccion.activo && !marcada ? 'false' : 'true'
    );

    if (estadoSeleccion.activo) {
      tarjeta.setAttribute('role', 'button');
      tarjeta.setAttribute('aria-pressed', marcada ? 'true' : 'false');
    } else {
      tarjeta.removeAttribute('role');
      tarjeta.removeAttribute('aria-pressed');
    }
  }

  // Los botones de copiar y nota estorban cuando la tarjeta se selecciona.
  const acciones = grid.querySelectorAll('.bookmark-copy, .bookmark-note-btn');
  for (const accion of acciones) accion.classList.toggle('is-hidden', estadoSeleccion.activo);
}

function alternarSeleccionDeMarcador(item) {
  if (!item || item.id === undefined || item.id === null) return;

  const id = String(item.id);
  if (estadoSeleccion.marcadores.has(id)) {
    estadoSeleccion.marcadores.delete(id);
  } else {
    const url = urlSegura(item.url);
    if (!url) return;
    estadoSeleccion.marcadores.set(id, { url, titulo: item.title || '' });
  }

  sincronizarBarraDeSeleccion();
}

function entrarEnSeleccion() {
  if (!estadoSeleccion.activo) {
    estadoSeleccion.marcadores = new Map();
    estadoSeleccion.activo = true;
    estadoSeleccion.ambito = ambitoActual();
  }
  sincronizarBarraDeSeleccion();
}

function salirDeSeleccion() {
  estadoSeleccion.activo = false;
  estadoSeleccion.marcadores = new Map();
  estadoSeleccion.ambito = null;
  sincronizarBarraDeSeleccion();
}

/** Cambiar de carpeta no arrastra la selección de la anterior. */
function asegurarAmbitoDeSeleccion() {
  if (!estadoSeleccion.activo) return;
  if (estadoSeleccion.ambito !== ambitoActual()) salirDeSeleccion();
}

function seleccionarTodosLosMarcadores() {
  if (!estadoSeleccion.activo) entrarEnSeleccion();

  (nivel.bookmarks || []).forEach((bm) => {
    const id = String(bm.id);
    if (estadoSeleccion.marcadores.has(id)) return;
    const url = urlSegura(bm.url);
    if (!url) return;
    estadoSeleccion.marcadores.set(id, { url, titulo: bm.title || '' });
  });

  sincronizarBarraDeSeleccion();
}

function abrirMarcadoresSeleccionados() {
  const seleccionados = Array.from(estadoSeleccion.marcadores.values())
    .slice(0, MAX_ABRIR_SELECCION);

  let abiertos = 0;
  seleccionados.forEach((m) => {
    if (!m.url) return;
    abrirUrl(m.url, false, false); // en segundo plano y siempre en pestaña nueva
    abiertos++;
  });

  salirDeSeleccion();
  if (abiertos > 0) {
    anunciar('seleccion-live', abiertos + ' bookmarks opened in new tabs');
  }
}

function initSeleccion() {
  const boton = document.getElementById('seleccion-btn');
  if (boton) {
    boton.addEventListener('click', () => {
      if (estadoSeleccion.activo) salirDeSeleccion();
      else entrarEnSeleccion();
    });
  }

  const todos = document.getElementById('seleccion-todos');
  if (todos) todos.addEventListener('click', seleccionarTodosLosMarcadores);

  const abrir = document.getElementById('seleccion-abrir');
  if (abrir) abrir.addEventListener('click', abrirMarcadoresSeleccionados);

  const destino = document.getElementById('seleccion-destino');
  if (destino) destino.addEventListener('change', sincronizarBarraDeSeleccion);

  const mover = document.getElementById('seleccion-mover');
  if (mover) {
    mover.addEventListener('click', () => {
      const select = document.getElementById('seleccion-destino');
      const parentId = select ? select.value : '';
      const ids = Array.from(estadoSeleccion.marcadores.keys());
      if (!parentId || ids.length === 0) return;
      void moverMarcadores(ids, parentId, { limpiarSeleccion: true });
    });
  }

  const borrar = document.getElementById('seleccion-borrar');
  if (borrar) {
    borrar.addEventListener('click', () => {
      const ids = Array.from(estadoSeleccion.marcadores.keys());
      if (ids.length === 0) return;
      void borrarMarcadoresConUndo(ids);
    });
  }

  document.addEventListener('keydown', (e) => {
    if (!estadoSeleccion.activo || e.key !== 'Delete') return;
    if (esCampoEditable(e.target)) return;
    e.preventDefault();
    const ids = Array.from(estadoSeleccion.marcadores.keys());
    if (ids.length > 0) void borrarMarcadoresConUndo(ids);
  });

  const cancelar = document.getElementById('seleccion-cancelar');
  if (cancelar) cancelar.addEventListener('click', salirDeSeleccion);

  sincronizarBarraDeSeleccion();
}

/* ------------------------------------------------------ Orden y filtros */

const CLAVE_VISTA = 'vistaPreferencias';
const ORDENES_DE_VISTA = ['defecto', 'az', 'za', 'recientes'];
const FILTROS_DE_VISTA = ['todos', 'sin-titulo', 'rotos'];

const estadoVista = leerPreferenciasDeVista();

function leerPreferenciasDeVista() {
  const base = {
    raiz: { orden: 'defecto', filtro: 'todos' },
    carpeta: { orden: 'defecto', filtro: 'todos' },
  };

  try {
    const bruto = localStorage.getItem(CLAVE_VISTA);
    if (!bruto) return base;
    const guardado = JSON.parse(bruto);
    ['raiz', 'carpeta'].forEach((ambito) => {
      const dato = guardado && guardado[ambito];
      if (!dato) return;
      if (ORDENES_DE_VISTA.indexOf(dato.orden) !== -1) base[ambito].orden = dato.orden;
      if (FILTROS_DE_VISTA.indexOf(dato.filtro) !== -1) base[ambito].filtro = dato.filtro;
    });
  } catch (_) {
    // Preferencias corruptas: se queda el orden de siempre.
  }

  return base;
}

function guardarPreferenciasDeVista() {
  try {
    localStorage.setItem(CLAVE_VISTA, JSON.stringify(estadoVista));
  } catch (_) {
    // Sin almacenamiento la vista sigue valiendo para esta pestaña.
  }
  programarSyncAjustes();
}

function vistaDelNivel() {
  return nivel.tipo === 'carpeta' ? estadoVista.carpeta : estadoVista.raiz;
}

/** Ids de marcadores con problema (rotos o en duda) de la última comprobación. */
function idsConProblemasDeEnlaces() {
  const ids = new Set();
  const resultados =
    (typeof estadoComprobacion !== 'undefined' && estadoComprobacion.resultados) || [];
  resultados.forEach((r) => {
    if (r && r.id && (r.severidad === 'roto' || r.severidad === 'aviso')) ids.add(String(r.id));
  });
  return ids;
}

function filtrarCarpetasDeVista(lista, filtro) {
  if (filtro !== 'sin-titulo') return lista;
  return lista.filter((c) => !String((c && c.title) || '').trim());
}

function filtrarMarcadoresDeVista(lista, filtro) {
  if (filtro === 'sin-titulo') {
    return lista.filter((b) => !String((b && b.title) || '').trim());
  }
  if (filtro === 'rotos') {
    const ids = idsConProblemasDeEnlaces();
    return lista.filter((b) => ids.has(String(b && b.id)));
  }
  return lista;
}

function ordenarDeVista(lista, orden, campo) {
  const copia = [...lista];
  if (orden === 'az') {
    copia.sort((a, b) => compararTexto(String((a && a[campo]) || ''), String((b && b[campo]) || '')));
  } else if (orden === 'za') {
    copia.sort((a, b) => compararTexto(String((b && b[campo]) || ''), String((a && a[campo]) || '')));
  } else if (orden === 'recientes') {
    copia.sort((a, b) => (Number(b && b.dateAdded) || 0) - (Number(a && a.dateAdded) || 0));
  }
  return copia;
}

function aplicarOrdenYFiltroARaiz(lista) {
  const vista = estadoVista.raiz;
  const filtradas = filtrarCarpetasDeVista(lista, vista.filtro);
  // El orden de siempre de la raíz es por nombre (A-Z); "defecto" lo conserva.
  if (vista.orden === 'defecto') return [...filtradas].sort(compararCarpetas);
  return ordenarDeVista(filtradas, vista.orden, 'title');
}

function aplicarOrdenYFiltroACarpeta(subcarpetas, marcadores) {
  const vista = estadoVista.carpeta;
  return {
    subcarpetas: ordenarDeVista(
      filtrarCarpetasDeVista(subcarpetas, vista.filtro),
      vista.orden,
      'title'
    ),
    marcadores: ordenarDeVista(
      filtrarMarcadoresDeVista(marcadores, vista.filtro),
      vista.orden,
      vista.orden === 'recientes' ? 'dateAdded' : 'title'
    ),
  };
}

function sincronizarControlesDeVista() {
  const vista = vistaDelNivel();
  const select = document.getElementById('vista-orden');
  if (select && select.value !== vista.orden) select.value = vista.orden;

  const botones = document.querySelectorAll('.vista-filtro');
  for (const boton of botones) {
    const filtro = boton.getAttribute('data-filtro');
    boton.setAttribute('aria-pressed', filtro === vista.filtro ? 'true' : 'false');
  }
}

function initVista() {
  const select = document.getElementById('vista-orden');
  if (select) {
    select.addEventListener('change', () => {
      vistaDelNivel().orden = ORDENES_DE_VISTA.indexOf(select.value) !== -1 ? select.value : 'defecto';
      guardarPreferenciasDeVista();
      pintarNivelActual({ silencioso: true });
    });
  }

  const botones = document.querySelectorAll('.vista-filtro');
  for (const boton of botones) {
    boton.addEventListener('click', () => {
      const filtro = boton.getAttribute('data-filtro');
      if (FILTROS_DE_VISTA.indexOf(filtro) === -1) return;
      vistaDelNivel().filtro = filtro;
      guardarPreferenciasDeVista();
      pintarNivelActual({ silencioso: true });
    });
  }

  sincronizarControlesDeVista();
}

/* ------------------------------------------- Accesos rápidos y deshacer */

const CLAVE_USO = 'accesosRapidos';
const MAX_USOS_GUARDADOS = 200;
const MAX_ACCESOS_RAPIDOS = 8;

let usosDeMarcadores = leerUsosDeMarcadores();

/** Histórico local de aperturas: url -> { n, t, titulo }. */
function leerUsosDeMarcadores() {
  const mapa = new Map();
  try {
    const bruto = localStorage.getItem(CLAVE_USO);
    if (!bruto) return mapa;
    const guardado = JSON.parse(bruto);
    if (!guardado || typeof guardado !== 'object') return mapa;
    Object.keys(guardado).forEach((url) => {
      const dato = guardado[url];
      if (!dato || typeof dato !== 'object') return;
      const n = Number(dato.n);
      const t = Number(dato.t);
      if (!Number.isFinite(n) || n <= 0 || !Number.isFinite(t) || t <= 0) return;
      if (!urlSegura(url)) return;
      mapa.set(url, {
        n,
        t,
        titulo: typeof dato.titulo === 'string' ? dato.titulo.slice(0, 300) : '',
      });
    });
  } catch (_) {
    // Sin almacenamiento no hay histórico: la página sigue valiendo.
  }
  return mapa;
}

function guardarUsosDeMarcadores() {
  try {
    const salida = {};
    usosDeMarcadores.forEach((dato, url) => {
      salida[url] = dato;
    });
    localStorage.setItem(CLAVE_USO, JSON.stringify(salida));
  } catch (_) {
    // Cuota o modo restringido: se pierde el histórico, no la página.
  }
}

/** Cuenta una apertura. No guarda nada del contenido: sólo url, título y hora. */
function registrarUso(url, titulo) {
  const segura = urlSegura(url);
  if (!segura) return;

  const previo = usosDeMarcadores.get(segura);
  usosDeMarcadores.set(segura, {
    n: (previo ? previo.n : 0) + 1,
    t: Date.now(),
    titulo: typeof titulo === 'string' && titulo ? titulo : previo ? previo.titulo : '',
  });

  if (usosDeMarcadores.size > MAX_USOS_GUARDADOS) {
    const masViejo = Array.from(usosDeMarcadores.entries())
      .sort((a, b) => a[1].t - b[1].t)[0];
    if (masViejo) usosDeMarcadores.delete(masViejo[0]);
  }

  guardarUsosDeMarcadores();

  /*
   * El repintado va después del clic: si la tarjeta pulsada desaparece a mitad
   * del evento, la navegación de esa misma tarjeta puede cortarse. En las
   * tarjetas de la rejilla no importa, pero en la fila de accesos rápidos sí.
   */
  if (typeof setTimeout === 'function') setTimeout(refrescarAccesosRapidos, 0);
  else refrescarAccesosRapidos();
}

function usosPrincipales() {
  return Array.from(usosDeMarcadores.entries())
    .filter(([url]) => !!urlSegura(url))
    .sort((a, b) => b[1].n - a[1].n || b[1].t - a[1].t)
    .slice(0, MAX_ACCESOS_RAPIDOS);
}

function refrescarAccesosRapidos() {
  const caja = document.getElementById('quick-access');
  const lista = document.getElementById('quick-access-list');
  if (!caja || !lista) return;

  lista.replaceChildren();
  const usos = usosPrincipales();

  /*
   * En la raíz se ve el acceso rápido; dentro de una carpeta manda el
   * contenido de esa carpeta. Además, un repintado no debe robar el foco.
   */
  if (nivel.tipo !== 'raiz' || usos.length === 0) {
    caja.classList.add('is-hidden');
    return;
  }

  caja.classList.remove('is-hidden');

  usos.forEach(([url, dato]) => {
    const a = document.createElement('a');
    a.className = 'quick-card';
    a.setAttribute('href', url);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    a.title = url;
    a.appendChild(crearIcono(url, 14, 'favicon'));
    a.appendChild(
      crearElemento('span', 'quick-card-text', dato.titulo || tituloLegible(url, ''))
    );
    a.addEventListener('click', (e) => abrirMarcadorConPreferencia(e, url, dato.titulo));
    a.addEventListener('auxclick', (e) => {
      if (e.button === 1) registrarUso(url, dato.titulo);
    });
    reforzarApertura(a, url);
    lista.appendChild(a);
  });
}

function limpiarAccesosRapidos() {
  usosDeMarcadores = new Map();
  guardarUsosDeMarcadores();
  refrescarAccesosRapidos();
}

function initAccesosRapidos() {
  const limpiar = document.getElementById('quick-access-clear');
  if (limpiar) limpiar.addEventListener('click', limpiarAccesosRapidos);
  refrescarAccesosRapidos();
}

/* Deshacer: ver deshacer.js (script clásico cargado antes que este). */

/** Datos mínimos para recrear un marcador borrado. */
async function describirMarcadores(ids) {
  const lista = (ids || []).filter(Boolean).map(String);
  if (!apiDisponible() || !chrome.bookmarks.get || lista.length === 0) return [];

  const convertir = (crudo) =>
    (Array.isArray(crudo) ? crudo : [crudo])
      .filter((nodo) => nodo && nodo.url)
      .map((nodo) => ({
        id: String(nodo.id),
        parentId: nodo.parentId,
        index: Number.isFinite(Number(nodo.index)) ? Number(nodo.index) : null,
        title: nodo.title || '',
        url: nodo.url,
      }));

  /*
   * Una sola llamada para toda la tanda. Chrome rechaza la petición entera si
   * UN id ya no existe, así que en ese caso se reintenta uno a uno para no
   * perder el Undo de los que sí seguían ahí.
   */
  try {
    return convertir(await comoPromesa(() => chrome.bookmarks.get(lista)));
  } catch (_) {
    // Se cae al camino individual.
  }

  const salida = [];
  for (const id of lista) {
    try {
      salida.push(...convertir(await comoPromesa(() => chrome.bookmarks.get(id))));
    } catch (_) {
      // Ese id ya no existía: no hay nada que deshacer para él.
    }
  }
  return salida;
}

async function restaurarMarcadores(descriptores) {
  // Le dice a las limpiezas aplazadas que esperen (colores y metadatos).
  restaurandoSubarbolEnCurso = true;
  try {
    const ordenados = [...(descriptores || [])].sort(
      (a, b) => (a.index === null ? 0 : a.index) - (b.index === null ? 0 : b.index)
    );

    let migrados = false;
    const creados = [];
    for (const d of ordenados) {
      try {
        const datos = { parentId: d.parentId, title: d.title, url: d.url };
        if (d.index !== null) datos.index = d.index;
        const creado = await comoPromesa(() => chrome.bookmarks.create(datos));

        // Igual que en el subárbol: la nota sigue al id nuevo, no se pierde.
        if (creado && migrarMetadatosDeMarcador(d.id, creado.id)) migrados = true;
        if (creado) {
          creados.push({
            idViejo: d.id === undefined || d.id === null ? '' : String(d.id),
            idNuevo:
              creado.id === undefined || creado.id === null ? '' : String(creado.id),
          });
        }
      } catch (_) {
        // La carpeta original pudo desaparecer; no se puede hacer más.
      }
    }

    if (migrados) guardarMetadatosDeMarcadores();

    refrescarVistaActual();
    return creados;
  } finally {
    restaurandoSubarbolEnCurso = false;
  }
}

/* Paleta de comandos y atajos: ver paleta.js. */

/* --------------------------------------------------------------- Duplicados */

const DUP_MAX_GRUPOS = 300;
const DUP_MAX_POR_GRUPO = 50;

const estadoDuplicados = {
  grupos: [],
  seleccion: new Set(),
  abierto: false,
  escaneando: false,
  focoOrigen: null,
};

/** Agrupa por URL normalizada; devuelve sólo los grupos con más de una copia. */
async function agruparDuplicados(raiz) {
  const mapa = new Map();
  const pendientes = [{ nodos: (raiz && raiz.children) || [], ruta: [] }];
  let procesados = 0;

  while (pendientes.length > 0) {
    const actual = pendientes.pop();

    for (const nodo of actual.nodos) {
      if (!nodo) continue;

      if (nodo.url) {
        const url = urlSegura(nodo.url);
        if (!url) continue;
        const norm = normalizarUrl(url);

        if (norm) {
          if (!mapa.has(norm)) mapa.set(norm, []);
          const grupo = mapa.get(norm);
          if (grupo.length < DUP_MAX_POR_GRUPO) {
            grupo.push({
              id: nodo.id,
              url,
              titulo: nodo.title || '',
              parentId: nodo.parentId,
              index: Number.isFinite(Number(nodo.index)) ? Number(nodo.index) : null,
              ruta: actual.ruta.join(' / '),
            });
          }
        }
      } else if (nodo.children && nodo.children.length) {
        pendientes.push({
          nodos: nodo.children,
          ruta: actual.ruta.concat(nodo.title || '(untitled)'),
        });
      }

      procesados++;
      /*
       * Cede el hilo cada 1.000 nodos: con una biblioteca de 400.000, normalizar
       * todas las URLs de golpe congelaba la página varios segundos.
       */
      if (procesados % 1000 === 0) {
        await new Promise((resolver) => setTimeout(resolver, 0));
      }
    }
  }

  return Array.from(mapa.values()).filter((g) => g.length > 1).slice(0, DUP_MAX_GRUPOS);
}

async function abrirDuplicados() {
  const modal = document.getElementById('dup-modal');
  if (!modal || estadoDuplicados.abierto) return;

  estadoDuplicados.abierto = true;
  estadoDuplicados.escaneando = true;
  estadoDuplicados.focoOrigen = document.activeElement || null;
  estadoDuplicados.grupos = [];
  estadoDuplicados.seleccion = new Set();

  pintarDuplicados();
  modal.classList.remove('is-hidden');
  aislarFondo();

  const cerrar = document.getElementById('dup-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus({ preventScroll: true });

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!estadoDuplicados.abierto) return;

  if (!arbol || !arbol[0]) {
    estadoDuplicados.escaneando = false;
    pintarDuplicados();
    return;
  }

  const grupos = await agruparDuplicados(arbol[0]);
  if (!estadoDuplicados.abierto) return;

  estadoDuplicados.grupos = grupos;
  // Por defecto se conserva la primera copia y se marcan las demás.
  grupos.forEach((grupo) => {
    grupo.slice(1).forEach((item) => estadoDuplicados.seleccion.add(item.id));
  });
  estadoDuplicados.escaneando = false;
  pintarDuplicados();
}

function pintarDuplicados() {
  const cont = document.getElementById('dup-list');
  const sub = document.getElementById('dup-modal-sub');
  if (!cont) return;

  cont.replaceChildren();

  if (estadoDuplicados.escaneando) {
    if (sub) sub.textContent = 'Scanning your bookmarks…';
    cont.appendChild(crearElemento('p', 'imp-vacio', 'Looking for repeated addresses…'));
    pintarResumenDuplicados();
    return;
  }

  const grupos = estadoDuplicados.grupos;
  const total = grupos.reduce((suma, g) => suma + g.length, 0);

  if (sub) {
    sub.textContent =
      grupos.length === 0
        ? 'No duplicate bookmarks found.'
        : grupos.length + ' group' + (grupos.length === 1 ? '' : 's') + ' · ' +
          (total - grupos.length) + ' extra cop' + (total - grupos.length === 1 ? 'y' : 'ies');
  }

  if (grupos.length === 0) {
    cont.appendChild(crearElemento('p', 'imp-vacio', 'Every bookmark points to a different address.'));
  }

  grupos.forEach((grupo) => {
    const caja = crearElemento('div', 'dup-grupo');
    const cabecera = crearElemento('div', 'dup-cabecera');
    cabecera.appendChild(crearElemento('span', 'dup-url', grupo[0].url));
    cabecera.appendChild(crearElemento('span', 'dup-mantener', grupo.length + ' copies'));
    caja.appendChild(cabecera);

    grupo.forEach((item, i) => {
      const fila = crearElemento('div', 'imp-nodo');

      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'imp-check';
      check.checked = estadoDuplicados.seleccion.has(item.id);
      check.setAttribute('aria-label', 'Remove duplicate ' + (item.titulo || item.url));
      check.addEventListener('change', () => {
        if (check.checked) estadoDuplicados.seleccion.add(item.id);
        else estadoDuplicados.seleccion.delete(item.id);
        pintarResumenDuplicados();
      });
      fila.appendChild(check);

      const etiqueta = crearElemento('span', 'imp-etiqueta', item.titulo || item.url || '(untitled)');
      etiqueta.title = item.url;
      fila.appendChild(etiqueta);

      if (i === 0) fila.appendChild(crearElemento('span', 'dup-mantener', 'keep'));
      fila.appendChild(crearElemento('span', 'dup-ruta', item.ruta || ''));
      caja.appendChild(fila);
    });

    cont.appendChild(caja);
  });

  pintarResumenDuplicados();
}

function pintarResumenDuplicados() {
  const resumen = document.getElementById('dup-resumen');
  const boton = document.getElementById('dup-borrar');
  const n = estadoDuplicados.seleccion.size;

  if (resumen) resumen.textContent = n === 0 ? 'Select duplicates to remove' : n + ' selected';
  if (boton) {
    boton.disabled = n === 0;
    boton.textContent = n === 0 ? 'Remove duplicates' : 'Remove ' + n;
  }
}

async function borrarDuplicadosSeleccionados() {
  const ids = Array.from(estadoDuplicados.seleccion);
  if (ids.length === 0) return;

  const descriptores = await describirMarcadores(ids);
  let borrados = 0;
  const idsBorrados = [];

  for (let inicio = 0; inicio < ids.length; inicio += TOPE_BORADO_PARALELO) {
    const tanda = ids.slice(inicio, inicio + TOPE_BORADO_PARALELO);
    const salidas = await Promise.all(
      tanda.map(
        (id) =>
          new Promise((resolver) => {
            try {
              Promise.resolve(comoPromesa(() => chrome.bookmarks.remove(id))).then(
                () => resolver(id),
                () => resolver(null)
              );
            } catch (_) {
              resolver(null);
            }
          })
      )
    );
    salidas.forEach((idBorrado) => {
      if (idBorrado) {
        borrados++;
        idsBorrados.push(idBorrado);
      }
    });
  }

  cerrarDuplicados();
  refrescarVistaActual();

  if (borrados > 0) {
    // Sin Undo, las notas de estos marcadores se retiran pasado el margen.
    programarLimpiezaDeMetadatos(
      idsBorrados.filter((id) => metadatosMarcadores.has(id))
    );
    const quitadosDup = descriptores.filter(
      (d) => d && d.parentId && idsBorrados.includes(String(d.id))
    );
    const idPapeleraDup = await registrarPapeleraDeMarcadores(quitadosDup);
    ofrecerDeshacer(
      'Removed ' + borrados + ' duplicate' + (borrados === 1 ? '' : 's') + '.',
      accionDeshacerConPapelera(idPapeleraDup, descriptores)
    );
  }
}

function cerrarDuplicados() {
  const modal = document.getElementById('dup-modal');
  if (!modal || !estadoDuplicados.abierto) return;

  estadoDuplicados.abierto = false;
  estadoDuplicados.escaneando = false;
  modal.classList.add('is-hidden');
  aislarFondo();

  const origen = estadoDuplicados.focoOrigen;
  estadoDuplicados.focoOrigen = null;
  if (origen && typeof origen.focus === 'function' && document.contains(origen)) {
    origen.focus({ preventScroll: true });
  }

  estadoDuplicados.grupos = [];
  estadoDuplicados.seleccion = new Set();
}

function initDuplicados() {
  const abrir = document.getElementById('dup-scan');
  if (abrir) abrir.addEventListener('click', () => void abrirDuplicados());

  const modal = document.getElementById('dup-modal');
  const cerrar = document.getElementById('dup-modal-cerrar');
  if (cerrar) cerrar.addEventListener('click', cerrarDuplicados);

  const cancelar = document.getElementById('dup-cancelar');
  if (cancelar) cancelar.addEventListener('click', cerrarDuplicados);

  const borrar = document.getElementById('dup-borrar');
  if (borrar) borrar.addEventListener('click', () => void borrarDuplicadosSeleccionados());

  if (modal) {
    trampaDeFoco(modal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) cerrarDuplicados();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && estadoDuplicados.abierto) cerrarDuplicados();
    });
  }
}

// ------------------------------------------------------- Datos de ejemplo
// Sólo se usan al abrir index.html fuera de Chrome (sin chrome.bookmarks),
// y sólo si el navegador expone el objeto `chrome` (o no lo expone en absoluto).

function cargarDatosDeEjemplo() {
  estado.totalBookmarks = 1337;
  estado.totalFolders = 5;
  // Por fijarCarpetas(), que es la única forma de pobrar foldersList y
  // foldersMap juntos.
  fijarCarpetas([
    { id: '1', title: 'Work', count: 120, subfolders: 2, padreId: null },
    { id: '2', title: 'Design Inspiration', count: 450, subfolders: 0, padreId: null },
    { id: '3', title: 'Dev Tools', count: 85, subfolders: 1, padreId: null },
    { id: '4', title: 'Reading List', count: 23, subfolders: 0, padreId: null },
    { id: '5', title: 'Recipes', count: 14, subfolders: 0, padreId: null },
  ]);

  updateStats();
  pintarNivelRaiz();

  renderRecent(
    Array.from({ length: RECIENTES_MAX }, (_, i) => ({
      id: `r${i}`,
      title: `Example Bookmark ${i + 1}`,
      url: `https://example.com/${i}`,
      dateAdded: Date.now() - i * 10000000,
    }))
  );
}

function datosDeEjemploDeCarpeta() {
  return [
    { id: 'c1', title: 'Mock Bookmark 1', url: 'https://example.com/1' },
    { id: 'c2', title: 'Mock Bookmark 2', url: 'https://example.com/2' },
  ];
}

function datosDeEjemploDeBusqueda(query) {
  return [
    { title: `Mock Result 1 for "${query}"`, url: 'https://example.com/1' },
    { title: `Mock Result 2 for "${query}"`, url: 'https://example.com/2' },
  ];
}
