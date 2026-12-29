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

  // Cuentas de Google configuradas por el usuario (ver cuentas.js, diferido).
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
   * Cuántas veces existe cada URL normalizada (sólo cuando el catálogo está
   * construido). Con duplicados en Chrome la URL debe seguir en el catálogo
   * mientras quede al menos una copia: un booleano no basta.
   */
  conteoUrlsChrome: new Map(),

  /*
   * Cambios en las URLs de Chrome que han llegado por evento (onCreated /
   * onRemoved) DESPUÉS de la última lectura del árbol.
   *
   * El Set sólo puede construirse cuando hace falta, y para entonces puede
   * que el árbol sea más viejo que los eventos. Este mapa guarda el delta
   * como CUENTA NETA: URL normalizada -> cuántas copias se han sumado (+1
   * por alta, -1 por baja) desde la foto del árbol. Así, si había dos copias
   * y se borra una, el total queda en 1 y la URL no desaparece del catálogo.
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
/* Fases asíncronas de la carga inicial de marcadores (getTree, procesar...). */
const marcasRendimientoCarga = [];
/* performance.now() cuando la primera rejilla de carpetas quedó pintada. */
let msPrimerasTarjetas = null;
/* performance.now() cuando el árbol fresco de Chrome quedó aplicado. */
let msArbolFrescoAplicado = null;
let perfActivo = false;

/*
 * Caché especulativa del árbol de Chrome en IndexedDB. En bibliotecas grandes
 * leer el árbol de la BD tarda ~10 ms frente a ~90 ms de chrome.bookmarks.getTree:
 * al abrir una pestaña se pinta el último árbol conocido y, cuando llega el
 * árbol fresco, se reprocesa y se repinta la vista actual sin sacar al usuario
 * de donde esté. La caché caduca a las 24 h y nunca se usa como snapshot para
 * operaciones que necesiten datos frescos (solo para el primer pintado).
 */
const ARBOL_CACHE_BD = 'bookmarks-dashboard-arbol-cache';
const ARBOL_CACHE_VERSION = 1;
const ARBOL_CACHE_ALMACEN = 'arbol';
const ARBOL_CACHE_CLAVE = 'ultimo';
const ARBOL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ARBOL_CACHE_MAX_NODOS = 60000;
const ARBOL_CACHE_MAX_PROFUNDIDAD = 100;
let temporizadorCacheArbol = null;
let arbolParaCachear = null;
let temporizadorCacheEvento = null;
// Firma del último árbol que sabemos que está en la caché (leído o escrito):
// si el árbol fresco tiene la misma, no se reescribe IndexedDB.
let firmaArbolEnCache = null;

function abrirBdArbol() {
  return new Promise((resolver, rechazar) => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        rechazar(new Error('IndexedDB no disponible'));
        return;
      }
      const peticion = indexedDB.open(ARBOL_CACHE_BD, ARBOL_CACHE_VERSION);
      peticion.onupgradeneeded = () => {
        try {
          const bd = peticion.result;
          if (!bd.objectStoreNames.contains(ARBOL_CACHE_ALMACEN)) {
            bd.createObjectStore(ARBOL_CACHE_ALMACEN);
          }
        } catch (_) { /* sin almacén la apertura fallará y no se cachea */ }
      };
      peticion.onsuccess = () => resolver(peticion.result);
      peticion.onerror = () => rechazar(peticion.error || new Error('IndexedDB error'));
      peticion.onblocked = () => rechazar(new Error('IndexedDB bloqueada'));
    } catch (e) {
      rechazar(e);
    }
  });
}

/** Valida forma, tamaño y profundidad de un árbol cacheado (sin recursión). */
function validarArbolDeCache(arbol) {
  if (!arbol || typeof arbol !== 'object' || !Array.isArray(arbol.children)) return false;
  let nodos = 0;
  const pila = [[arbol, 0]];
  while (pila.length > 0) {
    const [nodo, profundidad] = pila.pop();
    if (!nodo || typeof nodo !== 'object') continue;
    nodos++;
    if (nodos > ARBOL_CACHE_MAX_NODOS || profundidad > ARBOL_CACHE_MAX_PROFUNDIDAD) return false;
    if (!Array.isArray(nodo.children)) continue;
    for (const hijo of nodo.children) pila.push([hijo, profundidad + 1]);
  }
  return nodos > 0;
}

/**
 * Firma barata y determinista del árbol (FNV-1a de 32 bits + nº de nodos) para
 * no reescribir la caché cuando el árbol fresco es el mismo. Valida también
 * forma, tamaño y profundidad; devuelve '' si el árbol no es cacheable.
 */
function firmaDeArbol(raiz) {
  if (!raiz || typeof raiz !== 'object' || !Array.isArray(raiz.children)) return '';
  let h = 2166136261;
  const mezclar = (valor) => {
    const s = valor === null || valor === undefined ? '' : String(valor);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= 0x1f;
    h = Math.imul(h, 16777619);
  };
  let nodos = 0;
  const pila = [[raiz, 0]];
  while (pila.length > 0) {
    const [nodo, profundidad] = pila.pop();
    if (!nodo || typeof nodo !== 'object') continue;
    nodos++;
    if (nodos > ARBOL_CACHE_MAX_NODOS || profundidad > ARBOL_CACHE_MAX_PROFUNDIDAD) return '';
    mezclar(nodo.id);
    mezclar(nodo.parentId);
    mezclar(nodo.index);
    mezclar(nodo.title);
    mezclar(nodo.url);
    mezclar(nodo.dateAdded);
    if (!Array.isArray(nodo.children)) continue;
    for (const hijo of nodo.children) pila.push([hijo, profundidad + 1]);
  }
  if (nodos === 0) return '';
  return (h >>> 0).toString(16) + ':' + nodos;
}

function validarRegistroCache(registro) {
  if (!registro || typeof registro !== 'object') return null;
  const guardadoEn = Number(registro.guardadoEn) || 0;
  const edad = Date.now() - guardadoEn;
  if (edad < 0 || edad > ARBOL_CACHE_TTL_MS) return null;
  if (!validarArbolDeCache(registro.arbol)) return null;
  return {
    arbol: registro.arbol,
    guardadoEn,
    firma: typeof registro.firma === 'string' && registro.firma ? registro.firma : null,
  };
}

function consumirRegistroCache(registro) {
  const valido = validarRegistroCache(registro);
  firmaArbolEnCache = valido && valido.firma ? valido.firma : null;
  return valido;
}

function leerArbolDeCache() {
  // En chrome-extension:// la precarga del <head> ya trae la lectura hecha
  // (se consume una vez); si no existe, se lee directamente de IndexedDB.
  const pre = typeof globalThis !== 'undefined' ? globalThis.__arbolCachePrecargada : null;
  if (pre && typeof pre === 'object' && !pre.consumido) {
    return new Promise((resolver) => {
      const entregar = () => {
        pre.consumido = true;
        const registro = pre.registro;
        pre.registro = null;
        resolver(consumirRegistroCache(registro));
      };
      if (pre.listo) entregar();
      else pre.oyentes.push(entregar);
    });
  }
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return abrirBdArbol().then((bd) => new Promise((resolver) => {
    let cerrada = false;
    const cerrar = () => {
      if (cerrada) return;
      cerrada = true;
      try { bd.close(); } catch (_) { /* ya cerrada */ }
    };
    try {
      const tx = bd.transaction(ARBOL_CACHE_ALMACEN, 'readonly');
      const peticion = tx.objectStore(ARBOL_CACHE_ALMACEN).get(ARBOL_CACHE_CLAVE);
      peticion.onsuccess = () => {
        cerrar();
        try { resolver(consumirRegistroCache(peticion.result)); } catch (_) { resolver(null); }
      };
      peticion.onerror = () => { cerrar(); resolver(null); };
    } catch (_) {
      cerrar();
      resolver(null);
    }
  })).catch(() => null);
}

function guardarArbolDeCache(raiz, firma) {
  if (typeof indexedDB === 'undefined' || !raiz) return Promise.resolve(false);
  const firmaFinal = typeof firma === 'string' && firma ? firma : firmaDeArbol(raiz);
  if (!firmaFinal) return Promise.resolve(false);
  return abrirBdArbol().then((bd) => new Promise((resolver) => {
    let cerrada = false;
    const cerrar = () => {
      if (cerrada) return;
      cerrada = true;
      try { bd.close(); } catch (_) { /* ya cerrada */ }
    };
    try {
      const tx = bd.transaction(ARBOL_CACHE_ALMACEN, 'readwrite');
      tx.objectStore(ARBOL_CACHE_ALMACEN).put(
        { guardadoEn: Date.now(), arbol: raiz, firma: firmaFinal },
        ARBOL_CACHE_CLAVE
      );
      tx.oncomplete = () => {
        cerrar();
        firmaArbolEnCache = firmaFinal;
        resolver(true);
      };
      tx.onerror = () => { cerrar(); resolver(false); };
      tx.onabort = () => { cerrar(); resolver(false); };
    } catch (_) {
      cerrar();
      resolver(false);
    }
  })).catch(() => false);
}

/**
 * Programa el guardado del árbol en la caché tras un margen (para no competir
 * con el primer pintado). Varias cargas seguidas escriben solo el último árbol;
 * si la firma coincide con lo ya cacheado, no se toca IndexedDB.
 */
function programarGuardadoArbolEnCache(raiz, esperaMs = 1200) {
  if (typeof indexedDB === 'undefined' || !raiz) return;
  arbolParaCachear = raiz;
  if (temporizadorCacheArbol !== null) return;
  const guardar = () => {
    temporizadorCacheArbol = null;
    const arbol = arbolParaCachear;
    arbolParaCachear = null;
    if (!arbol) return;
    const firma = firmaDeArbol(arbol);
    if (!firma || firma === firmaArbolEnCache) return;
    guardarArbolDeCache(arbol, firma);
  };
  const espera = Number(esperaMs);
  temporizadorCacheArbol = setTimeout(guardar, Number.isFinite(espera) && espera >= 0 ? espera : 1200);
  if (temporizadorCacheArbol && temporizadorCacheArbol.unref) temporizadorCacheArbol.unref();
}

/**
 * Tras un evento de bookmarks (que puede llegar por cambios en otra ventana) se
 * actualiza la caché con un árbol fresco, con debounce. Si el evento acaba en
 * refresco completo, programarRefresco() cancela este temporizador y la caché se
 * guarda desde refrescarVistaActual().
 */
function programarCacheTrasEvento(esperaMs = 700) {
  if (typeof indexedDB === 'undefined') return;
  if (temporizadorCacheEvento !== null) clearTimeout(temporizadorCacheEvento);
  const ejecutar = () => {
    temporizadorCacheEvento = null;
    if (!apiDisponible() || importando || importandoPropio) return;
    chrome.bookmarks.getTree((tree) => {
      const err = ultimoError();
      if (err || !Array.isArray(tree) || tree.length === 0) return;
      programarGuardadoArbolEnCache(tree[0], 0);
    });
  };
  const espera = Number(esperaMs);
  temporizadorCacheEvento = setTimeout(ejecutar, Number.isFinite(espera) && espera >= 0 ? espera : 700);
  if (temporizadorCacheEvento && temporizadorCacheEvento.unref) temporizadorCacheEvento.unref();
}

function ahoraPerf() {
  return typeof performance !== 'undefined' && performance &&
    typeof performance.now === 'function'
    ? performance.now()
    : 0;
}

/*
 * Carga diferida de módulos por sección (paleta.js, tema.js, apariencia.js,
 * cuentas.js, ajustes.js, salud.js, papelera.js, ayudante.js, importacion.js,
 * enlaces.js, extensiones.js, enfoque.js y captura.js): no se cargan al abrir
 * la pestaña. En idle solo entran los ligeros que se usan sin gesto previo
 * (paleta, enfoque, captura, tema y cuentas de Google; además ajustes.js si
 * Sync settings está activado); el resto se pide en el primer uso con los
 * bootstrap de abajo. Cada módulo se detecta por una global que define
 * (señal): si ya está (el arnés lo precarga), no se inyecta nada.
 */
const promesasModulos = {};

function promesaDeModulo(nombre) {
  if (!promesasModulos[nombre]) {
    let resolverInterno = null;
    const promesa = new Promise((resolver) => {
      resolverInterno = resolver;
    });
    promesasModulos[nombre] = { promesa, resolver: resolverInterno, iniciado: false };
  }
  return promesasModulos[nombre];
}

/*
 * Inyecta un módulo una sola vez. Si falla (onerror), se retira el <script>,
 * se olvida la entrada y la promesa resuelve false: los que esperaban al
 * módulo siguen sin él, pero el siguiente uso (cargarModuloX) vuelve a pedirlo
 * y, al llegar, ejecuta su inicialización encadenada. Antes el fallo dejaba la
 * entrada `iniciado` para siempre y el módulo no se recuperaba en esa pestaña.
 */
function cargarScriptUnaVez(nombre) {
  const entrada = promesaDeModulo(nombre);
  if (entrada.iniciado) return entrada.promesa;
  entrada.iniciado = true;

  let script = null;
  const alFallar = () => {
    try {
      if (script && script.parentNode) script.parentNode.removeChild(script);
    } catch (_) {
      // El nodo ya no está o el DOM de prueba no lo soporta.
    }
    if (promesasModulos[nombre] === entrada) delete promesasModulos[nombre];
    entrada.resolver(false);
    // Que el fallo no sea silencioso: el módulo no se podrá usar en esta página.
    if (typeof anunciar === 'function') {
      anunciar('copiar-live', 'Could not load part of the interface. Reload the page.');
    }
  };
  try {
    script = document.createElement('script');
    script.src = nombre;
    script.onload = () => entrada.resolver(true);
    script.onerror = alFallar;
    (document.head || document.documentElement || document.body).appendChild(script);
  } catch (_) {
    alFallar();
  }
  return entrada.promesa;
}

/*
 * Cargadores de módulos diferidos. Todos encadenan la inicialización del
 * módulo (alCargarX) al terminar la carga: así el módulo se inicializa igual
 * si la carga la pidió un botón, la paleta, el idle o un reintento tras un
 * fallo anterior. alCargarX son idempotentes (iniciarModuloUnaVez /
 * quitarOyentesBootstrap).
 */
function cargarModuloPaleta() {
  if (typeof abrirPaleta === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('paleta.js').then((ok) => {
    if (ok) alCargarPaleta(true);
    return ok;
  });
}

function cargarModuloEnfoque() {
  if (typeof initEnfoque === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('enfoque.js').then((ok) => {
    if (ok) alCargarEnfoque(true);
    return ok;
  });
}

function cargarModuloTema() {
  if (typeof initTheme === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('tema.js').then((ok) => {
    if (ok) alCargarTema(true);
    return ok;
  });
}

function cargarModuloApariencia() {
  if (typeof abrirPanelDeApariencia === 'function') return Promise.resolve(true);
  // El panel usa el estado y los validadores de tema.js: primero ese módulo.
  return cargarModuloTema().then((okTema) => {
    if (!okTema) return false;
    return cargarScriptUnaVez('apariencia.js').then((ok) => {
      if (ok) alCargarApariencia(true);
      return ok;
    });
  });
}

function cargarModuloCuentas() {
  if (typeof initCuentasGoogle === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('cuentas.js').then((ok) => {
    if (ok) alCargarCuentas(true);
    return ok;
  });
}

function cargarModuloExtensiones() {
  if (typeof initExtensiones === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('extensiones.js').then((ok) => {
    if (ok) alCargarExtensiones(true);
    return ok;
  });
}

function cargarModuloAjustes() {
  if (typeof construirCopiaAjustes === 'function') return Promise.resolve(true);
  // Guardar/aplicar ajustes usa la apariencia y sus validadores (tema.js).
  return cargarModuloTema().then((okTema) => {
    if (!okTema) return false;
    return cargarScriptUnaVez('ajustes.js').then((ok) => {
      if (ok) alCargarAjustes(true);
      return ok;
    });
  });
}

function cargarModuloLinkCheck() {
  if (typeof comprobarEnlaces === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('link-check.js');
}

function cargarModuloSalud() {
  if (typeof abrirSalud === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('salud.js').then((ok) => {
    if (ok) alCargarSalud(true);
    return ok;
  });
}

function cargarModuloHerramientas() {
  if (typeof exportarVistaActual === 'function' && typeof initExportar === 'function') {
    return Promise.resolve(true);
  }
  return cargarScriptUnaVez('herramientas.js').then((ok) => {
    if (ok) alCargarHerramientas(true);
    return ok;
  });
}

/*
 * Los parsers de marcadores (bookmarks-import.js) ya no van en cabeza: solo
 * se piden cuando se usan el ayudante, la importación o el Worker. El
 * normalizador y el resto de helpers mínimos viven en comun.js.
 */
function cargarModuloParser() {
  if (typeof parseBookmarkConFormato === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('bookmarks-import.js');
}

function cargarModuloPapelera() {
  if (typeof registrarEnPapelera === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('papelera.js').then((ok) => {
    if (ok) alCargarPapelera(true);
    return ok;
  });
}

function cargarModuloAyudante() {
  if (typeof detectarConAyudante === 'function') return cargarModuloParser();
  return cargarModuloParser().then((okParser) => {
    if (!okParser) return false;
    return cargarScriptUnaVez('ayudante.js');
  });
}

function cargarModuloImportacion() {
  if (typeof initImportacion === 'function') return cargarModuloParser();
  return cargarModuloParser().then((okParser) => {
    if (!okParser) return false;
    return cargarScriptUnaVez('importacion.js').then((ok) => {
      if (ok) void alCargarImportacion(true);
      return ok;
    });
  });
}

function cargarModuloCaptura() {
  if (typeof initPegadoDeEnlaces === 'function') return Promise.resolve(true);
  return cargarScriptUnaVez('captura.js').then((ok) => {
    if (ok) alCargarCaptura(true);
    return ok;
  });
}

/*
 * Permisos de las acciones de captura rápida. Si captura.js aún no ha cargado,
 * hay que pedirlos DENTRO del gesto del clic: pedirlos en el .then de la carga
 * sería fuera del gesto y Chrome los rechazaría. `listo` evita pedir permiso
 * en balde cuando la acción no tiene nada que hacer (p. ej. archivar sin
 * selección).
 */
const PERMISOS_DE_CAPTURA = {
  guardarPestanasAbiertas: {
    consulta: { permissions: ['tabs'] },
    denegado: 'Tabs permission was not granted',
  },
  archivarSeleccionEnWayback: {
    consulta: { origins: ['https://web.archive.org/*'] },
    denegado: 'Web archive access was not granted',
    listo: () =>
      typeof estadoSeleccion !== 'undefined' &&
      !!estadoSeleccion &&
      !!estadoSeleccion.marcadores &&
      estadoSeleccion.marcadores.size > 0,
  },
  habilitarMenuContextual: {
    consulta: { permissions: ['contextMenus'] },
    denegado: 'Context menu permission was not granted',
  },
};

/**
 * Ejecuta una acción de captura con su permiso pedido en el gesto.
 *
 * - Con captura.js ya cargado: la acción pide su permiso por su cuenta en este
 *   mismo gesto (se le pasa `false`).
 * - Sin el módulo: la petición de permiso sale aquí, síncronamente, y cuando
 *   llega el módulo se le pasa `true` para que no vuelva a pedirla.
 */
function ejecutarCapturaConPermiso(nombre) {
  const accion = typeof globalThis !== 'undefined' ? globalThis[nombre] : null;
  if (typeof accion === 'function') {
    accion(false);
    return;
  }

  const entrada = PERMISOS_DE_CAPTURA[nombre];
  const lanzar = (concedido) => {
    const fn = typeof globalThis !== 'undefined' ? globalThis[nombre] : null;
    if (typeof fn === 'function') fn(concedido === true);
  };
  const cargarYEjecutar = (concedido) => {
    void cargarModuloCaptura().then((ok) => {
      if (ok) lanzar(concedido === true);
    });
  };

  if (!entrada || !entrada.consulta || typeof pedirPermisosOpcionales !== 'function') {
    cargarYEjecutar(false);
    return;
  }
  if (typeof entrada.listo === 'function' && !entrada.listo()) {
    // No hay nada que hacer: se carga el módulo para que dé su aviso sin pedir
    // permiso (p. ej. archivar sin selección).
    cargarYEjecutar(false);
    return;
  }

  // Síncrono dentro del gesto del clic: la petición sale antes de cualquier await.
  const peticion = pedirPermisosOpcionales(entrada.consulta);
  void peticion.then((concedido) => {
    if (!concedido) {
      anunciar('copiar-live', entrada.denegado || 'Permission was not granted');
      return;
    }
    cargarYEjecutar(true);
  });
}

const modulosIniciados = new Set();

function iniciarModuloUnaVez(clave, fnInit) {
  if (modulosIniciados.has(clave)) return;
  modulosIniciados.add(clave);
  try {
    fnInit();
  } catch (e) {
    console.error('[Bookmarks Dashboard] no se pudo iniciar el módulo ' + clave + ':', e);
  }
}

/*
 * Oyentes de bootstrap (los que esperan a que cargue un módulo): al cargar,
 * se retiran para que no compitan con los oyentes reales del módulo (un
 * segundo clic no debe ejecutar la acción dos veces).
 */
const oyentesBootstrap = {};

function escucharBootstrap(modulo, elemento, tipo, fn) {
  if (!elemento) return;
  elemento.addEventListener(tipo, fn);
  if (!oyentesBootstrap[modulo]) oyentesBootstrap[modulo] = [];
  oyentesBootstrap[modulo].push([elemento, tipo, fn]);
}

function quitarOyentesBootstrap(modulo) {
  const lista = oyentesBootstrap[modulo] || [];
  for (const [elemento, tipo, fn] of lista) {
    try {
      elemento.removeEventListener(tipo, fn);
    } catch (_) {
      // Elmock del arnés tiene removeEventListener; si no, nada que retirar.
    }
  }
  oyentesBootstrap[modulo] = [];
}

/**
 * ¿El foco está en un sitio donde se escribe? (para no robar la "/" ni
 * llevarse el Delete de un campo).
 *
 * Vive en el núcleo porque la usan el despertador de la paleta y el Delete
 * del modo selección antes de que paleta.js (diferido) haya cargado.
 */
function esCampoEditable(el) {
  if (!el) return false;
  const tag = String(el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el.isContentEditable) return true;
  return !!(el.getAttribute && el.getAttribute('contenteditable') === 'true');
}

/* --- Bootstrap de herramientas (exportar): se pide al abrir el menú. */
function alCargarHerramientas(ok) {
  if (ok === false || typeof initExportar !== 'function') return;
  quitarOyentesBootstrap('herramientas');
  iniciarModuloUnaVez('herramientas', initExportar);
}

function initHerramientasBootstrap() {
  if (typeof initExportar === 'function') {
    alCargarHerramientas();
    return;
  }
  const boton = document.getElementById('exportar-btn');
  escucharBootstrap('herramientas', boton, 'click', () => {
    void cargarModuloHerramientas().then((ok) => {
      if (ok && boton) boton.click();
    });
  });
}

/** Exportación pedida desde la paleta o desde el menú: carga el módulo si hace falta. */
function exportarConModulo(formato) {
  return cargarModuloHerramientas().then((ok) => {
    if (!ok || typeof exportarVistaActual !== 'function') return false;
    return exportarVistaActual(formato);
  });
}

/* --- Bootstrap de la paleta: Ctrl+K y / hasta que paleta.js esté cargado. */
let paletaSolicitada = false;

function despertarPaleta(e) {
  const tecla = String(e.key || '').toLowerCase();
  const esCtrlK = (e.ctrlKey || e.metaKey) && !e.altKey && tecla === 'k';
  const esBarra =
    tecla === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !esCampoEditable(e.target);
  if (!esCtrlK && !esBarra) return;
  e.preventDefault();
  paletaSolicitada = true;
  void cargarModuloPaleta();
}

function alCargarPaleta(ok) {
  if (ok === false || typeof initPaleta !== 'function') return;
  document.removeEventListener('keydown', despertarPaleta);
  iniciarModuloUnaVez('paleta', initPaleta);
  // Los atajos viven en paleta.js: se inician en la misma carga.
  if (typeof initAtajos === 'function') iniciarModuloUnaVez('atajos', initAtajos);
  if (paletaSolicitada && typeof abrirPaleta === 'function') abrirPaleta();
}

/* --- Bootstrap de atajos: viven en paleta.js; alCargarPaleta los inicia. */
function initAtajosBootstrap() {
  if (typeof initAtajos === 'function') iniciarModuloUnaVez('atajos', initAtajos);
}

function initPaletaBootstrap() {
  if (typeof abrirPaleta === 'function') {
    initPaleta();
    if (typeof initAtajos === 'function') iniciarModuloUnaVez('atajos', initAtajos);
    return;
  }
  document.addEventListener('keydown', despertarPaleta);
}

/* --- Bootstrap del enfoque/RSS (enfoque.js): en idle. */
function alCargarEnfoque(ok) {
  if (ok === false || typeof initEnfoque !== 'function') return;
  iniciarModuloUnaVez('enfoque', initEnfoque);
}

function initEnfoqueBootstrap() {
  if (typeof initEnfoque === 'function') alCargarEnfoque(true);
}

/* --- Bootstrap de la captura (captura.js): pega enlaces y carga al uso. */
function iniciarPegadoUnaVez() {
  if (typeof initPegadoDeEnlaces === 'function') {
    iniciarModuloUnaVez('captura-pegar', initPegadoDeEnlaces);
  }
}

function alCargarCaptura(ok) {
  if (ok === false || typeof initPegadoDeEnlaces !== 'function') return;
  quitarOyentesBootstrap('captura');
  iniciarPegadoUnaVez();
}

function initCapturaBootstrap() {
  if (typeof initPegadoDeEnlaces === 'function') iniciarPegadoUnaVez();
}

/* --- Bootstrap del tema (cabecera): tema.js llega en idle o al primer gesto. */
function alCargarTema(ok) {
  if (ok === false || typeof initTheme !== 'function') return;
  quitarOyentesBootstrap('tema');
  iniciarModuloUnaVez('tema', initTheme);
}

function initTemaBootstrap() {
  if (typeof initTheme === 'function') {
    alCargarTema();
    return;
  }

  // Si se pulsa el interruptor antes de que llegue el módulo, se pide y se
  // aplica la elección cuando cargue (initTheme ya sincronizó el checked).
  const toggle = document.getElementById('checkbox');
  escucharBootstrap('tema', toggle, 'change', (e) => {
    const modo = e && e.target && e.target.checked ? 'dark' : 'light';
    void cargarModuloTema().then((ok) => {
      if (ok && typeof cambiarDeModo === 'function') cambiarDeModo(modo);
    });
  });
}

/* --- Bootstrap del panel de Apariencia: el botón de la cabecera espera. */
function alCargarApariencia(ok) {
  if (ok === false || typeof initApariencia !== 'function') return;
  quitarOyentesBootstrap('apariencia');
  iniciarModuloUnaVez('apariencia', initApariencia);
}

function initAparienciaBootstrap() {
  if (typeof initApariencia === 'function') {
    alCargarApariencia();
    return;
  }

  const boton = document.getElementById('appearance-btn');
  escucharBootstrap('apariencia', boton, 'click', () => {
    void cargarModuloApariencia().then((ok) => {
      if (ok && boton) boton.click();
    });
  });
}

/* --- Bootstrap de cuentas de Google (cuentas.js): en idle o al abrir. */
function alCargarCuentas(ok) {
  if (ok === false || typeof initCuentasGoogle !== 'function') return;
  quitarOyentesBootstrap('cuentas');
  iniciarModuloUnaVez('cuentas', initCuentasGoogle);
}

function initCuentasGoogleBootstrap() {
  if (typeof initCuentasGoogle === 'function') {
    alCargarCuentas();
    return;
  }

  // Clic en el avatar antes de que llegue el módulo: se pide y se reenvía.
  const boton = document.getElementById('google-accounts-btn');
  escucharBootstrap('cuentas', boton, 'click', () => {
    void cargarModuloCuentas().then((ok) => {
      if (ok && boton) boton.click();
    });
  });
}

/* --- Bootstrap de extensiones (extensiones.js): se pide bajo demanda. */
function alCargarExtensiones(ok) {
  if (ok === false || typeof initExtensiones !== 'function') return;
  quitarOyentesBootstrap('extensiones');
  iniciarModuloUnaVez('extensiones', initExtensiones);
}

function initExtensionesBootstrap() {
  if (typeof initExtensiones === 'function') {
    alCargarExtensiones();
    return;
  }

  // Tocar la sección la pide sin esperar a un botón (como enlaces/importación).
  const zona = document.getElementById('panel-extensiones');
  if (zona) {
    escucharBootstrap('extensiones', zona, 'pointerdown', () => void cargarModuloExtensiones());
    escucharBootstrap('extensiones', zona, 'focusin', () => void cargarModuloExtensiones());
  }

  const refrescar = document.getElementById('extensions-refresh');
  escucharBootstrap('extensiones', refrescar, 'click', () => {
    void cargarModuloExtensiones().then((ok) => {
      if (ok && refrescar) refrescar.click();
    });
  });

  const pagina = document.getElementById('extensions-page');
  escucharBootstrap('extensiones', pagina, 'click', () => {
    void cargarModuloExtensiones().then((ok) => {
      if (ok) abrirEnChrome(URL_PAGINA_EXTENSIONS);
    });
  });

  // Buscar en la Chrome Web Store desde el formulario de la sección.
  const form = document.getElementById('extensions-store-form');
  if (form) {
    escucharBootstrap('extensiones', form, 'submit', (e) => {
      if (e && e.preventDefault) e.preventDefault();
      const consulta = document.getElementById('extensions-store-query');
      const q = consulta ? String(consulta.value || '').trim() : '';
      void cargarModuloExtensiones().then((ok) => {
        if (!ok) return;
        abrirUrl(q ? URL_TIENDA + 'search/' + encodeURIComponent(q) : URL_TIENDA);
      });
    });
  }
}

/* --- Bootstrap de ajustes/sync: los botones esperan a que cargue ajustes.js. */
function alCargarAjustes(ok) {
  if (ok === false || typeof initAjustes !== 'function') return;
  quitarOyentesBootstrap('ajustes');
  iniciarModuloUnaVez('ajustes', initAjustes);
  iniciarModuloUnaVez('ajustes-sync', () => {
    if (typeof initSincronizacion === 'function') void initSincronizacion();
  });
}

function initAjustesBootstrap() {
  if (typeof construirCopiaAjustes === 'function') {
    alCargarAjustes();
    return;
  }

  ['ajustes-exportar', 'ajustes-importar', 'sync-activar'].forEach((id) => {
    const boton = document.getElementById(id);
    escucharBootstrap('ajustes', boton, 'click', () => {
      void cargarModuloAjustes().then((ok) => {
        if (ok && boton) boton.click();
      });
    });
  });
}

/* --- Bootstrap de salud/duplicados: los botones de la columna esperan. */
function alCargarSalud(ok) {
  if (ok === false || typeof initSalud !== 'function') return;
  quitarOyentesBootstrap('salud');
  iniciarModuloUnaVez('salud', initSalud);
  iniciarModuloUnaVez('duplicados', initDuplicados);
}

function initSaludBootstrap() {
  if (typeof abrirSalud === 'function') {
    alCargarSalud();
    return;
  }

  ['salud-scan', 'dup-scan'].forEach((id) => {
    const boton = document.getElementById(id);
    escucharBootstrap('salud', boton, 'click', () => {
      void cargarModuloSalud().then((ok) => {
        if (ok && boton) boton.click();
      });
    });
  });
}

function cargarModuloEnlaces() {
  if (typeof initComprobacionEnlaces === 'function') return cargarModuloLinkCheck();
  return cargarModuloLinkCheck().then((okMotor) => {
    if (!okMotor) return false;
    return cargarScriptUnaVez('enlaces.js').then((ok) => {
      if (ok) alCargarEnlaces(true);
      return ok;
    });
  });
}

/*
 * El permiso de red solo se concede si `permissions.request()` sale dentro
 * del gesto del clic. Si enlaces.js aún no ha cargado, el clic se reenvía al
 * botón cuando llega el módulo —ya sin gesto—, así que la petición se lanza
 * aquí, en el propio manejador, y solicitarPermisoDeRed() aprovecha el
 * resultado en vez de volver a pedirlo.
 */
let permisoRedEnGesto = null;

function pedirPermisoDeRedEnElGesto() {
  if (typeof origenesDeRed !== 'function' || typeof pedirPermisosOpcionales !== 'function') {
    return Promise.resolve(false);
  }
  let origenes = [];
  try {
    origenes = origenesDeRed();
  } catch (_) {
    return Promise.resolve(false);
  }
  if (origenes.length === 0) return Promise.resolve(true);
  const peticion = pedirPermisosOpcionales({ origins: origenes });
  permisoRedEnGesto = peticion;
  return peticion;
}

/** Recoge (y consume) la petición de permiso lanzada en el gesto del clic. */
function tomarPermisoDeRedEnElGesto() {
  const peticion = permisoRedEnGesto;
  permisoRedEnGesto = null;
  return peticion;
}

/* --- Bootstrap del motor de enlaces: su botón espera a enlaces.js. */
function alCargarEnlaces(ok) {
  if (ok === false || typeof initComprobacionEnlaces !== 'function') return;
  quitarOyentesBootstrap('enlaces');
  iniciarModuloUnaVez('enlaces', initComprobacionEnlaces);
}

function initComprobacionBootstrap() {
  if (typeof initComprobacionEnlaces === 'function') {
    alCargarEnlaces();
    return;
  }

  // Tocar la sección (o enfocarla con el teclado) pide el módulo sin esperar
  // al botón: así se pinta la ayuda y se restauran los resultados guardados.
  const zona = document.getElementById('panel-enlaces');
  if (zona) {
    escucharBootstrap('enlaces', zona, 'pointerdown', () => void cargarModuloEnlaces());
    escucharBootstrap('enlaces', zona, 'focusin', () => void cargarModuloEnlaces());
  }

  const boton = document.getElementById('link-check-start');
  escucharBootstrap('enlaces', boton, 'click', () => {
    void pedirPermisoDeRedEnElGesto();
    void cargarModuloEnlaces().then((ok) => {
      if (ok && boton) boton.click();
    });
  });
  const refresco = document.getElementById('link-refresh');
  escucharBootstrap('enlaces', refresco, 'click', () => {
    void cargarModuloEnlaces().then((ok) => {
      if (ok && refresco) refresco.click();
    });
  });
}

/* --- Bootstrap de la papelera histórica: su botón espera a papelera.js. */
function alCargarPapelera(ok) {
  if (ok === false || typeof initPapeleraHistorial !== 'function') return;
  quitarOyentesBootstrap('papelera');
  iniciarModuloUnaVez('papelera-historica', initPapeleraHistorial);
}

function initPapeleraBootstrap() {
  if (typeof initPapeleraHistorial === 'function') {
    alCargarPapelera();
    return;
  }

  escucharBootstrap('papelera', document.getElementById('papelera-abrir'), 'click', () => {
    void cargarModuloPapelera().then((ok) => {
      if (ok && typeof abrirPapelera === 'function') void abrirPapelera();
    });
  });
}

/* --- Bootstrap de la importación: botones, soltar y primer gesto esperan. */
async function alCargarImportacion(ok) {
  if (ok === false || typeof initImportacion !== 'function') return;
  quitarOyentesBootstrap('importacion');
  // La paleta pide importación y ayudante a la vez: la importación lo usa en
  // cuanto se despierta, así que se espera primero a que esté.
  await cargarModuloAyudante();
  iniciarModuloUnaVez('importacion', initImportacion);
}

async function asegurarImportacion() {
  await cargarModuloAyudante();
  const ok = await cargarModuloImportacion();
  if (ok) alCargarImportacion();
  return ok;
}

function initImportacionBootstrap() {
  if (typeof initImportacion === 'function') {
    initImportacion();
    return;
  }

  const recargar = (idBoton, accion) => {
    const boton = document.getElementById(idBoton);
    escucharBootstrap('importacion', boton, 'click', () => {
      void asegurarImportacion().then((ok) => {
        if (ok && accion) accion();
      });
    });
  };
  recargar('import-scan', () => {
    if (typeof detectarNavegadoresAutomaticamente === 'function') {
      void detectarNavegadoresAutomaticamente();
    }
  });
  recargar('import-file', () => {
    const input = document.getElementById('import-file-input');
    if (input) input.click();
  });
  recargar('import-refresh', () => {
    const boton = document.getElementById('import-refresh');
    if (boton) boton.click();
  });

  // El importador nativo de Chrome solo necesita importacion.js (no el
  // ayudante): sin bootstrap, el primer clic se perdería mientras carga.
  escucharBootstrap('importacion', document.getElementById('import-chrome'), 'click', () => {
    void cargarModuloImportacion().then((ok) => {
      if (ok && typeof abrirEnChrome === 'function') {
        abrirEnChrome('chrome://settings/importData');
      }
    });
  });

  const zona = document.getElementById('panel-navegadores');
  if (zona) {
    escucharBootstrap('importacion', zona, 'pointerdown', () => void asegurarImportacion());
    escucharBootstrap('importacion', zona, 'focusin', () => void asegurarImportacion());
    escucharBootstrap('importacion', zona, 'dragover', (e) => {
      if (e.preventDefault) e.preventDefault();
    });
    escucharBootstrap('importacion', zona, 'drop', (e) => {
      if (e.preventDefault) e.preventDefault();
      const files =
        e.dataTransfer && e.dataTransfer.files
          ? Array.from(e.dataTransfer.files)
          : [];
      if (files.length === 0) return;
      void asegurarImportacion().then((ok) => {
        if (ok && typeof alElegirArchivo === 'function') void alElegirArchivo(files);
      });
    });
  }
}

/**
 * En idle (o a los 1,2 s) se cargan SOLO los módulos ligeros que se usan sin
 * un gesto previo: la paleta (Ctrl+K y atajos), enfoque (reloj/Pomodoro),
 * captura (pegado de enlaces), tema (el tema guardado y el interruptor de la
 * cabecera) y cuentas de Google (el avatar y su panel). Los módulos pesados
 * —apariencia (el panel), ajustes, papelera, salud, ayudante, importación,
 * enlaces y extensiones— no se piden hasta su primer uso real, mediante los
 * bootstrap de arriba.
 *
 * Excepción: si el permiso opcional `storage` ya está concedido (el usuario
 * activó Sync settings), se carga también ajustes.js (16,0 KB) para aplicar
 * los ajustes remotos y pintar el estado de Sync como antes.
 */
let temporizadorPrecalentamientoIndice = null;

/**
 * Calienta el índice normalizado unos cientos de ms después del arranque:
 * la primera búsqueda local (varios tokens u operadores) ya no paga su
 * construcción síncrona. Si el árbol cambia antes, se construye la versión
 * vigente; si no hay snapshot, no hace nada y la búsqueda lo pedirá al usarse.
 */
function programarPrecalentamientoDeIndice() {
  if (temporizadorPrecalentamientoIndice !== null) return;
  const construir = () => {
    temporizadorPrecalentamientoIndice = null;
    if (!apiDisponible()) return;
    if (indiceMarcadoresCache && indiceMarcadoresVersion === versionContenido) return;
    try {
      indiceMarcadores();
    } catch (_) {
      // Se reconstruirá cuando haga falta buscar.
    }
  };
  temporizadorPrecalentamientoIndice = setTimeout(construir, 350);
  if (temporizadorPrecalentamientoIndice && temporizadorPrecalentamientoIndice.unref) {
    temporizadorPrecalentamientoIndice.unref();
  }
}

function programarCargaDiferida() {
  const cargarTodo = () => {
    // Los cargadores encadenan la inicialización del módulo (alCargarX).
    void cargarModuloPaleta();
    void cargarModuloEnfoque();
    void cargarModuloCaptura();
    void cargarModuloTema();
    void cargarModuloCuentas();
    // El índice de búsqueda se calienta fuera del primer pintado.
    programarPrecalentamientoDeIndice();

    // Sync activo: comprobar el permiso no pide nada al usuario (contains).
    try {
      if (typeof apiPermisosDisponible === 'function' && apiPermisosDisponible()) {
        tienePermisosOpcionales({ permissions: ['storage'] })
          .then((concedido) => {
            if (concedido && typeof construirCopiaAjustes !== 'function') {
              void cargarModuloAjustes();
            }
          })
          .catch(() => {});
      }
    } catch (_) {
      // Sin API de permisos no hay Sync activo que comprobar.
    }
  };

  try {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(cargarTodo, { timeout: 2500 });
      return;
    }
  } catch (_) {
    // Sin idle: tira al temporizador de abajo.
  }
  setTimeout(cargarTodo, 1200);
}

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
    ['tema (diferido)', initTemaBootstrap],
    ['apariencia (diferida)', initAparienciaBootstrap],
    ['botones del ratón', initBotonesRaton],
    ['delegación de la rejilla', initDelegacionRejilla],
    ['delegación del árbol', initDelegacionArbol],
    ['buscador', initSearch],
    ['búsquedas guardadas', initBuscadorGuardado],
    ['exportar (diferido)', initHerramientasBootstrap],
    ['captura (diferida)', initCapturaBootstrap],
    ['enfoque (diferido)', initEnfoqueBootstrap],
    ['orden y filtros', initVista],
    ['multiselección', initSeleccion],
    ['editor de marcadores', initEditorMarcador],
    ['colores de carpeta', initColoresDeCarpeta],
    ['salud y duplicados (diferido)', initSaludBootstrap],
    ['atajos (diferido)', initAtajosBootstrap],
    ['ajustes (diferido)', initAjustesBootstrap],
    ['papelera', initPapelera],
    ['papelera histórica (diferida)', initPapeleraBootstrap],
    ['navegación recordada', initNavegacion],
    ['accesos rápidos', initAccesosRapidos],
    ['paleta (diferida)', initPaletaBootstrap],
    ['deshacer', initDeshacer],
    ['botón atrás', initBackButton],
    ['columna lateral', initSidebar],
    ['cuentas de Google (diferidas)', initCuentasGoogleBootstrap],
    ['extensiones (diferidas)', initExtensionesBootstrap],
    ['importación (diferida)', initImportacionBootstrap],
    ['comprobación de enlaces (diferida)', initComprobacionBootstrap],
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

  programarCargaDiferida();

  try {
    const parametros = new URLSearchParams(
      (typeof window !== 'undefined' && window.location && window.location.search) || ''
    );
    perfActivo = parametros.get('perf') === '1';
    if (perfActivo) {
      console.table(marcasRendimientoInit);
      if (marcasRendimientoCarga.length) console.table(marcasRendimientoCarga);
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

// --------------------------------------------------- Tema y apariencia
/*
 * El estado, los validadores y la aplicación de la apariencia viven en
 * tema.js (diferido en idle); la UI del panel y la imagen de fondo propia, en
 * apariencia.js (diferido: se pide al abrir el panel). Aquí quedan los
 * bootstraps y la carga (cargarModuloTema / cargarModuloApariencia).
 */

// ---------------------------------------------------------------- Bookmarks

function mostrarCargando() {
  const grid = document.getElementById('main-content-grid');
  if (grid && grid.childElementCount === 0) grid.replaceChildren(pintarVacio('Loading bookmarks…'));

  const lista = document.getElementById('recent-bookmarks');
  if (lista && lista.childElementCount === 0) lista.replaceChildren(pintarVacio('Loading…', 'li'));
}

/**
 * Entrega el árbol inicial una sola vez: usa la precarga del <head> si existe
 * (y espera su callback si aún no llegó) o llama a chrome.bookmarks.getTree.
 * Los refrescos posteriores no pasan por aquí y leen el árbol fresco.
 */
function pedirArbolInicial(callback) {
  const cache = typeof globalThis !== 'undefined' ? globalThis.__arbolPrecargado : null;
  if (!cache || typeof cache !== 'object') {
    chrome.bookmarks.getTree((tree) => callback(tree, ultimoError()));
    return;
  }
  let atendido = false;
  const entregar = () => {
    if (atendido) return;
    atendido = true;
    const arbol = cache.arbol;
    const error = cache.error;
    cache.arbol = null;
    cache.error = null;
    cache.listo = false;
    callback(arbol, error);
  };
  if (cache.listo) entregar();
  else cache.oyentes.push(entregar);
}

function loadBookmarks() {
  if (!apiDisponible()) {
    console.warn('[Bookmarks Dashboard] chrome.bookmarks no disponible: mostrando datos de ejemplo.');
    cargarDatosDeEjemplo();
    return;
  }

  mostrarCargando();

  const inicioCarga = ahoraPerf();
  let cargaFrescaAplicada = false;
  let pintadoDesdeCache = false;

  const registrarMarcaCache = (nombre, ms) => {
    marcasRendimientoCarga.push([nombre, Math.round(ms * 10) / 10]);
    if (perfActivo) {
      try { console.table(marcasRendimientoCarga); } catch (_) { /* consola sin table */ }
    }
  };

  const aplicarArbolFresco = (tree, errorPrecarga) => {
    const tRecibido = ahoraPerf();
    const err = errorPrecarga || null;
    if (err || !Array.isArray(tree) || tree.length === 0) {
      console.error('[Bookmarks Dashboard] getTree:', err || 'árbol vacío');
      if (pintadoDesdeCache) {
        // Se mantiene el árbol cacheado en pantalla; el error no lo borra.
        cargaFrescaAplicada = true;
        return;
      }
      const grid = document.getElementById('main-content-grid');
      if (grid) grid.replaceChildren(pintarVacio('Could not read your bookmarks.'));
      cargaFrescaAplicada = true;
      return;
    }

    if (pintadoDesdeCache) {
      // Ya se pintó el árbol cacheado: se actualiza el estado con el fresco y
      // se repinta la vista actual sin sacar al usuario de donde esté.
      procesarArbol(tree[0]);
      limpiezaInicialDeColores();
      updateStats();
      pintarNivelActual({ silencioso: true });
      const tFinCache = ahoraPerf();
      if (msArbolFrescoAplicado === null) msArbolFrescoAplicado = Math.round(tFinCache * 10) / 10;
      programarGuardadoArbolEnCache(tree[0]);
      cargaFrescaAplicada = true;
      if (inicioCarga) registrarMarcaCache('actualizacion tras cache', tFinCache - tRecibido);
      return;
    }

    procesarArbol(tree[0]);
    const tProcesar = ahoraPerf();
    // Colores de carpetas que ya no existen (p. ej. de una página cerrada).
    limpiezaInicialDeColores();
    const tLimpieza = ahoraPerf();
    updateStats();
    const tStats = ahoraPerf();
    restaurarNavegacionGuardada();
    const tNav = ahoraPerf();
    pintarNivelActual();
    const tFin = ahoraPerf();
    if (msPrimerasTarjetas === null) msPrimerasTarjetas = Math.round(tFin * 10) / 10;
    if (msArbolFrescoAplicado === null) msArbolFrescoAplicado = Math.round(tFin * 10) / 10;
    programarGuardadoArbolEnCache(tree[0]);
    cargaFrescaAplicada = true;
    if (inicioCarga) {
      const r1 = (n) => Math.round(n * 10) / 10;
      marcasRendimientoCarga.push(
        ['getTree (espera)', r1(tRecibido - inicioCarga)],
        ['procesarArbol', r1(tProcesar - tRecibido)],
        ['limpieza de colores', r1(tLimpieza - tProcesar)],
        ['updateStats', r1(tStats - tLimpieza)],
        ['restaurar navegacion', r1(tNav - tStats)],
        ['pintarNivelActual', r1(tFin - tNav)],
        ['total loadBookmarks', r1(tFin - inicioCarga)]
      );
      if (perfActivo) {
        try { console.table(marcasRendimientoCarga); } catch (_) { /* consola sin table */ }
      }
    }
  };

  /*
   * Primer pintado especulativo desde la caché de IndexedDB (~10 ms con 20.000
   * marcadores) en paralelo al árbol fresco de Chrome (~90 ms). El árbol
   * cacheado NO se guarda como snapshot: cualquier operación que necesite
   * frescura sigue pidiendo el árbol real. Si el fresco llega antes, se ignora.
   */
  const tCacheInicio = ahoraPerf();
  leerArbolDeCache().then((cache) => {
    if (inicioCarga) registrarMarcaCache('lectura cache', ahoraPerf() - tCacheInicio);
    if (!cache || cargaFrescaAplicada || pintadoDesdeCache) return;
    pintadoDesdeCache = true;
    try {
      const tCache = ahoraPerf();
      procesarArbol(cache.arbol, { noSnapshot: true });
      limpiezaInicialDeColores();
      updateStats();
      restaurarNavegacionGuardada();
      pintarNivelActual();
      if (msPrimerasTarjetas === null) msPrimerasTarjetas = Math.round(ahoraPerf() * 10) / 10;
      if (inicioCarga) registrarMarcaCache('primer pintado desde cache', ahoraPerf() - tCache);
    } catch (e) {
      console.error('[Bookmarks Dashboard] cache de árbol:', e);
      pintadoDesdeCache = false;
    }
  });
  pedirArbolInicial(aplicarArbolFresco);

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
    programarGuardadoArbolEnCache(tree[0]);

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
  // El refresco completo ya lee un árbol fresco y guarda la caché: no hace
  // falta además la lectura específica de la caché tras evento.
  if (temporizadorCacheEvento !== null) {
    clearTimeout(temporizadorCacheEvento);
    temporizadorCacheEvento = null;
  }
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

  // Si el marcador estaba seleccionado (borrado aquí o en otra ventana), sale
  // de la selección: antes la barra seguía contando un id que ya no existe.
  if (estadoSeleccion.activo && id !== undefined && id !== null &&
      estadoSeleccion.marcadores.delete(String(id))) {
    if (estadoSeleccion.marcadores.size === 0 && !estadoSeleccion.moverCarpetaId) {
      salirDeSeleccion();
    } else {
      sincronizarBarraDeSeleccion();
    }
  }

  if (urlSegura(nodo.url)) {
    estado.totalBookmarks = Math.max(0, estado.totalBookmarks - 1);
    const parent = removeInfo.parentId ? estado.foldersMap.get(removeInfo.parentId) : null;
    if (parent) parent.count = Math.max(0, parent.count - 1);
  }

  /*
   * Se anota la baja en el catálogo. Con duplicados, la URL sólo sale si
   * era la última copia: el catálogo lleva la cuenta de copias vivas
   * (conteoUrlsChrome), no un simple sí/no.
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

  const paso = presente ? 1 : -1;
  estado.deltaUrlsChrome.set(norm, (estado.deltaUrlsChrome.get(norm) || 0) + paso);
  if (estado.urlsChromeListo) {
    const total = (estado.conteoUrlsChrome.get(norm) || 0) + paso;
    if (total > 0) {
      estado.conteoUrlsChrome.set(norm, total);
      estado.urlsChrome.add(norm);
    } else {
      estado.conteoUrlsChrome.delete(norm);
      estado.urlsChrome.delete(norm);
    }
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

  const conteo = new Map();
  for (const url of estado.urlsChromeCrudas) {
    const norm = normalizarUrl(url);
    if (norm) conteo.set(norm, (conteo.get(norm) || 0) + 1);
  }
  for (const [norm, delta] of estado.deltaUrlsChrome) {
    const total = (conteo.get(norm) || 0) + delta;
    if (total > 0) conteo.set(norm, total);
    else conteo.delete(norm);
  }

  estado.conteoUrlsChrome = conteo;
  estado.urlsChrome = new Set(conteo.keys());
  estado.urlsChromeListo = true;
  return estado.urlsChrome;
}

/** onChanged(id, changeInfo) */
function eventoCambiado(id, changeInfo) {
  if (!changeInfo) return false;

  const cambioTitulo = typeof changeInfo.title === 'string';
  const cambioUrl = typeof changeInfo.url === 'string';
  // Sólo el título se puede aplicar de forma dirigida. Un cambio de URL
  // afecta a la tarjeta, al icono, a la búsqueda y a la caché: se pide un
  // refresco completo (devolviendo false).
  if (!cambioTitulo && !cambioUrl) return false;

  if (cambioTitulo) {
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
  }
  // Si el marcador está seleccionado, la copia de la selección también se
  // actualiza (se usa al abrir o archivar la selección).
  if (estadoSeleccion.activo) {
    const seleccionado = estadoSeleccion.marcadores.get(String(id));
    if (seleccionado) {
      if (cambioTitulo) seleccionado.titulo = changeInfo.title;
      if (cambioUrl) {
        const urlNueva = urlSegura(changeInfo.url);
        if (urlNueva) seleccionado.url = urlNueva;
      }
    }
  }
  if (cambioUrl) return false;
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
  // La caché especulativa también se mantiene al día con cambios externos;
  // si el evento acaba en refresco completo, programarRefresco() lo cancela.
  programarCacheTrasEvento();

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

/**
 * Árbol de marcadores en promesa (el formato de callbacks de Chrome importa).
 *
 * Con { cache: true } reutiliza el snapshot del último getTree mientras no
 * haya eventos que lo invaliden (ver snapshotArbolVigente). Sin esa opción
 * pide el árbol nuevo, como siempre.
 *
 * Vive en el núcleo (no en enlaces.js) porque la usan módulos que pueden
 * cargar sin el motor de enlaces: exportar (script en cabeza), duplicados
 * (salud.js) y el respaldo de capturarSubarbol. Solo depende de variables
 * de este fichero (ultimoError, ultimoArbolRaiz, versionContenido).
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

/** Lista plana con título/URL ya normalizados, cacheada por versión del árbol. */
function indiceMarcadores() {
  const raiz = snapshotArbolVigente();
  if (!raiz) return null;
  if (indiceMarcadoresCache && indiceMarcadoresVersion === versionContenido) {
    return indiceMarcadoresCache;
  }
  // Se enriquece el mismo objeto que devuelve marcadoresDelArbol en vez de
  // copiarlo con spread: con 20.000 marcadores se ahorra un objeto y dos
  // propiedades duplicadas por entrada (memoria y GC). Solo entran URLs seguras.
  indiceMarcadoresCache = marcadoresDelArbol(raiz).filter((bm) => urlSegura(bm.url));
  for (const bm of indiceMarcadoresCache) {
    bm.tituloNorm = sinAcentos(bm.title || '');
    bm.urlNorm = sinAcentos(bm.url || '');
  }
  indiceMarcadoresVersion = versionContenido;
  return indiceMarcadoresCache;
}

/** Índice normalizado, leyéndose el árbol (cacheado) si aún no lo hay. */
async function asegurarIndiceMarcadores() {
  const enCache = indiceMarcadores();
  if (enCache) return enCache;
  // El árbol ya lo lee el núcleo (obtenerArbolDeMarcadores), pero la búsqueda
  // por operadores también mira el estado del motor de enlaces (has:broken):
  // si la búsqueda llega antes de que cargue, se pide primero.
  if (typeof estadoComprobacion === 'undefined' && typeof cargarModuloEnlaces === 'function') {
    await cargarModuloEnlaces();
  }
  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!arbol || !arbol[0]) return null;
  return indiceMarcadores();
}

function procesarArbol(raiz, opciones) {
  estado.totalBookmarks = 0;
  estado.totalFolders = 0;
  estado.urlsChromeCrudas = [];
  estado.urlsChrome = new Set();
  estado.urlsChromeListo = false;
  estado.conteoUrlsChrome = new Map();
  estado.deltaUrlsChrome = new Map();
  fijarCarpetas([]);
  if (!raiz) return;

  // El snapshot queda guardado antes de recorrer: es el árbol tal cual llegó.
  // El árbol cacheado del primer pintado no se guarda como snapshot (noSnapshot).
  if (!opciones || !opciones.noSnapshot) {
    ultimoArbolRaiz = raiz;
    ultimoArbolVersion = versionContenido;
  }

  /*
   * La raíz de getTree() se salta ESTRUCTURALMENTE: se recorren sólo sus hijos.
   * Así ningún detalle de implementación de Chrome (el id "0") puede colar la
   * raíz como carpeta ni perderse ninguna.
   */
  const hijos = Array.isArray(raiz.children) ? raiz.children : [];
  // Ojo: forEach pasa (valor, indice, array). Con Arrow para que el segundo
  // argumento no acabe siendo el índice en lugar del padre.
  hijos.forEach((hijo) => recorrerNodo(hijo, null));
  depurarSeleccionConArbol(raiz);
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
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('a')) return;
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

  /*
   * El tramo se monta en un DocumentFragment y entra en la rejilla de una sola
   * inserción: antes se hacía un insertBefore por tarjeta (100+ mutaciones
   * sobre el DOM vivo). Si el entorno no trae fragment (algún mock mínimo), se
   * cae a la inserción directa de siempre.
   */
  const fragmento = typeof document.createDocumentFragment === 'function'
    ? document.createDocumentFragment()
    : null;
  const contenedor = fragmento || grid;
  const insertar = (nodo) => {
    if (!nodo) return;
    if (fragmento) contenedor.appendChild(nodo);
    else grid.insertBefore(nodo, nivel.aviso);
  };

  if (nivel.tipo === 'raiz') {
    const desde = nivel.carpetasPintadas;
    const hasta = Math.min(desde + PAGINA_CARPETAS, nivel.carpetas.length);
    for (let i = desde; i < hasta; i++) {
      insertar(crearTarjetaCarpeta(nivel.carpetas[i]));
    }
    nivel.carpetasPintadas = hasta;
    total = nivel.carpetas.length;
    mostrados = hasta;
  } else {
    const desdeSub = nivel.subcarpetasPintadas;
    const hastaSub = Math.min(desdeSub + PAGINA_SUBCARPETAS, nivel.subcarpetas.length);
    for (let i = desdeSub; i < hastaSub; i++) {
      insertar(crearTarjetaSubcarpeta(nivel.subcarpetas[i]));
    }
    nivel.subcarpetasPintadas = hastaSub;

    const desdeBm = nivel.bookmarksPintados;
    const hastaBm = Math.min(desdeBm + PAGINA_BOOKMARKS, nivel.bookmarks.length);
    for (let i = desdeBm; i < hastaBm; i++) {
      insertar(crearTarjetaBookmark(nivel.bookmarks[i]));
    }
    nivel.bookmarksPintados = hastaBm;

    total = nivel.subcarpetas.length + nivel.bookmarks.length;
    mostrados = hastaSub + hastaBm;
  }

  if (fragmento) grid.insertBefore(fragmento, nivel.aviso);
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

  // Los clics, teclas y el arrastre los atiende la delegación de la rejilla
  // (initDelegacionRejilla): una tarjeta no registra listeners propios.
  // Las carpetas permanentes de primer nivel no se arrastran.
  const conocida = estado.foldersMap.get(String(carpeta.id));
  if (!(conocida && conocida.padreId === null)) card.setAttribute('draggable', 'true');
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
  if (estadoSeleccion.activo) {
    a.classList.add('is-seleccionable');
    a.setAttribute('role', 'button');
    const marcada = estadoSeleccion.marcadores.has(String(item.id));
    a.classList.toggle('is-seleccionado', marcada);
    a.setAttribute('aria-pressed', marcada ? 'true' : 'false');
  }

  a.appendChild(crearIcono(url, 32, 'bookmark-card-icon'));

  const info = crearElemento('div', 'bookmark-card-info');
  info.appendChild(crearElemento('div', 'bookmark-card-title', tituloLegible(url, item.title)));
  info.appendChild(crearElemento('div', 'bookmark-card-url', url));
  a.appendChild(info);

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
  copiar.setAttribute('data-marcador-id', String(item.id));
  copiar.setAttribute('data-nodo-rol', 'marcador-copiar');
  wrap.appendChild(copiar);

  const editar = crearElemento('button', 'bookmark-edit', '✎');
  editar.type = 'button';
  editar.setAttribute('aria-label', 'Edit bookmark');
  editar.title = 'Edit bookmark';
  editar.setAttribute('data-marcador-id', String(item.id));
  editar.setAttribute('data-nodo-rol', 'marcador-editar');
  wrap.appendChild(editar);

  /*
   * Arrastrar la tarjeta a una carpeta la mueve. En modo selección no se
   * arrastra: el clic ya sirve para marcar. Los listeners viven en la rejilla
   * (delegación): así 100 tarjetas no crean 600+ closures por navegación.
   */
  a.setAttribute(
    'draggable',
    estadoSeleccion.activo && !estadoSeleccion.marcadores.has(String(item.id))
      ? 'false'
      : 'true'
  );

  return wrap;
}

/* -------------------------------------------- Edición de marcadores */

const EDITAR_TITULO_MAX = 500;
const EDITAR_URL_MAX = 2048;

const estadoEditorMarcador = {
  abierto: false,
  focoOrigen: null,
  id: '',
  tituloOriginal: '',
  urlOriginal: '',
  guardando: false,
};

/**
 * Valida los campos del editor y calcula sólo lo que cambió. Función pura:
 * la usan el diálogo y las pruebas sin tocar el DOM ni Chrome.
 */
function validarEdicionDeMarcador(titulo, url, original) {
  const t = String(titulo === undefined || titulo === null ? '' : titulo).trim();
  const u = String(url === undefined || url === null ? '' : url).trim();

  if (!t) return { ok: false, campo: 'titulo', error: 'Title cannot be empty.' };
  if (t.length > EDITAR_TITULO_MAX) {
    return { ok: false, campo: 'titulo', error: `Title is too long (${EDITAR_TITULO_MAX} characters max).` };
  }
  if (!u) return { ok: false, campo: 'url', error: 'URL cannot be empty.' };
  if (u.length > EDITAR_URL_MAX) {
    return { ok: false, campo: 'url', error: `URL is too long (${EDITAR_URL_MAX} characters max).` };
  }
  if (!urlSegura(u) || !urlImportable(u)) {
    return {
      ok: false,
      campo: 'url',
      error: 'Enter a valid http(s), chrome:// or chrome-extension:// URL.',
    };
  }

  const orig = original || {};
  const tituloOriginal = String(orig.titulo === undefined || orig.titulo === null ? '' : orig.titulo).trim();
  const urlOriginal = String(orig.url === undefined || orig.url === null ? '' : orig.url).trim();
  const cambios = {};
  if (t !== tituloOriginal) cambios.title = t;
  if (u !== urlOriginal) cambios.url = u;

  return {
    ok: true,
    campo: '',
    error: '',
    titulo: t,
    url: u,
    cambios,
    sinCambios: Object.keys(cambios).length === 0,
  };
}

function mostrarAvisoEditor(texto, campo) {
  const aviso = document.getElementById('edit-aviso');
  if (aviso) {
    aviso.textContent = texto ? String(texto) : '';
    aviso.classList.toggle('is-hidden', !texto);
  }
  const marcar = (el, malo) => {
    if (!el) return;
    if (malo) el.setAttribute('aria-invalid', 'true');
    else el.removeAttribute('aria-invalid');
  };
  marcar(document.getElementById('edit-titulo'), campo === 'titulo');
  marcar(document.getElementById('edit-url'), campo === 'url');
}

/**
 * Abre el diálogo de edición con los datos del marcador. `origen` es el
 * control que abrió el diálogo (botón de lápiz o tarjeta): el foco vuelve a
 * él al cerrar o cancelar.
 */
function abrirEditorMarcador(item, origen) {
  if (!apiDisponible() || typeof chrome.bookmarks.update !== 'function') {
    anunciar('copiar-live', 'Editing bookmarks is only available in the extension');
    return false;
  }
  const id = item && item.id !== undefined && item.id !== null ? String(item.id) : '';
  const url = item ? urlSegura(item.url) : null;
  const modal = document.getElementById('edit-modal');
  const inputTitulo = document.getElementById('edit-titulo');
  const inputUrl = document.getElementById('edit-url');
  if (!id || !url || !modal || !inputTitulo || !inputUrl) return false;
  if (estadoEditorMarcador.abierto) return false;

  estadoEditorMarcador.id = id;
  estadoEditorMarcador.tituloOriginal = String(item.title || '');
  estadoEditorMarcador.urlOriginal = String(item.url || '');
  estadoEditorMarcador.guardando = false;
  inputTitulo.value = estadoEditorMarcador.tituloOriginal;
  inputUrl.value = estadoEditorMarcador.urlOriginal;
  mostrarAvisoEditor('');
  const guardar = document.getElementById('edit-guardar');
  if (guardar) guardar.disabled = false;

  abrirDialogo(modal, estadoEditorMarcador, inputTitulo);
  estadoEditorMarcador.focoOrigen =
    origen && typeof origen.focus === 'function' ? origen : document.activeElement || null;
  if (typeof inputTitulo.select === 'function') inputTitulo.select();
  return true;
}

function cerrarEditorMarcador() {
  if (estadoEditorMarcador.guardando) return;
  const modal = document.getElementById('edit-modal');
  if (modal) {
    /*
     * Si un repintado (por ejemplo por un evento de bookmarks de otra ventana)
     * reemplazó la tarjeta mientras el diálogo estaba abierto, el botón que lo
     * abrió ya no está en el DOM. Se busca el control equivalente por el id
     * estable del marcador para no dejar el foco en <body>.
     */
    const origen = estadoEditorMarcador.focoOrigen;
    if (origen && !document.contains(origen) && estadoEditorMarcador.id) {
      const grid = document.getElementById('main-content-grid');
      const rol = origen.getAttribute ? origen.getAttribute('data-nodo-rol') : '';
      const reemplazo = buscarControlDeMarcador(
        grid, estadoEditorMarcador.id, rol || 'marcador-editar'
      );
      if (reemplazo) estadoEditorMarcador.focoOrigen = reemplazo;
    }
    cerrarDialogo(modal, estadoEditorMarcador);
  }
  estadoEditorMarcador.id = '';
  estadoEditorMarcador.tituloOriginal = '';
  estadoEditorMarcador.urlOriginal = '';
  mostrarAvisoEditor('');
}

function actualizarMarcadorEnChrome(id, cambios) {
  if (!apiDisponible() || typeof chrome.bookmarks.update !== 'function') {
    return Promise.reject(new Error('chrome.bookmarks.update no disponible'));
  }
  return comoPromesa(() => chrome.bookmarks.update(id, cambios));
}

async function guardarCambiosDeMarcador() {
  if (!estadoEditorMarcador.abierto || estadoEditorMarcador.guardando) return false;
  const inputTitulo = document.getElementById('edit-titulo');
  const inputUrl = document.getElementById('edit-url');
  const validacion = validarEdicionDeMarcador(
    inputTitulo ? inputTitulo.value : '',
    inputUrl ? inputUrl.value : '',
    { titulo: estadoEditorMarcador.tituloOriginal, url: estadoEditorMarcador.urlOriginal }
  );

  if (!validacion.ok) {
    mostrarAvisoEditor(validacion.error, validacion.campo);
    const campo = validacion.campo === 'url' ? inputUrl : inputTitulo;
    if (campo && typeof campo.focus === 'function') campo.focus();
    return false;
  }
  if (validacion.sinCambios) {
    mostrarAvisoEditor('');
    cerrarEditorMarcador();
    anunciar('copiar-live', 'No changes');
    return true;
  }

  const id = estadoEditorMarcador.id;
  const original = {
    titulo: estadoEditorMarcador.tituloOriginal,
    url: estadoEditorMarcador.urlOriginal,
  };
  estadoEditorMarcador.guardando = true;
  const guardar = document.getElementById('edit-guardar');
  if (guardar) guardar.disabled = true;
  try {
    await actualizarMarcadorEnChrome(id, validacion.cambios);
  } catch (_) {
    estadoEditorMarcador.guardando = false;
    if (guardar) guardar.disabled = false;
    mostrarAvisoEditor('Could not save the bookmark. It may have been deleted.');
    return false;
  }
  estadoEditorMarcador.guardando = false;
  if (guardar) guardar.disabled = false;
  cerrarEditorMarcador();
  refrescarVistaActual();
  ofrecerDeshacer(
    'Updated bookmark.',
    () => deshacerEdicionDeMarcador(id, original, validacion.cambios)
  );
  return true;
}

/** Undo de una edición: restaura sólo los campos que cambiaron. */
async function deshacerEdicionDeMarcador(id, original, cambios) {
  const restauracion = {};
  if (cambios && Object.prototype.hasOwnProperty.call(cambios, 'title')) {
    restauracion.title = original && original.titulo !== undefined ? original.titulo : '';
  }
  if (cambios && Object.prototype.hasOwnProperty.call(cambios, 'url')) {
    restauracion.url = original && original.url !== undefined ? original.url : '';
  }
  if (Object.keys(restauracion).length === 0) return false;
  try {
    await actualizarMarcadorEnChrome(String(id), restauracion);
  } catch (_) {
    anunciar('copiar-live', 'Could not undo the bookmark change');
    return false;
  }
  refrescarVistaActual();
  return true;
}

function initEditorMarcador() {
  const modal = document.getElementById('edit-modal');
  if (!modal) return;
  cablearDialogo(modal, {
    alCerrar: cerrarEditorMarcador,
    cerrarIds: ['edit-cerrar', 'edit-cancelar'],
    estaAbierto: () => estadoEditorMarcador.abierto,
  });
  const form = document.getElementById('edit-form');
  if (form) {
    form.addEventListener('submit', (e) => {
      if (e.preventDefault) e.preventDefault();
      void guardarCambiosDeMarcador();
    });
  }
}

/* -------------------------------------------- Delegación de eventos de la rejilla */

let delegacionRejillaIniciada = false;

/** Item de marcador de una tarjeta de la rejilla actual (o uno mínimo de reserva). */
function itemDeMarcadorEnRejilla(a) {
  const id = a && a.getAttribute ? String(a.getAttribute('data-marcador-id') || '') : '';
  if (id && nivel && Array.isArray(nivel.bookmarks)) {
    const encontrado = nivel.bookmarks.find((b) => b && String(b.id) === id);
    if (encontrado) return encontrado;
  }
  const href = a ? a.href || (a.getAttribute ? a.getAttribute('href') : '') || '' : '';
  const url = urlSegura(href);
  if (!url) return null;
  const tituloEl = a.querySelector ? a.querySelector('.bookmark-card-title') : null;
  return {
    id: id || url,
    url,
    title: (tituloEl && tituloEl.textContent) || '',
    parentId: nivel && nivel.folderId ? nivel.folderId : null,
  };
}

/** Carpeta (con conteo si se conoce) de una tarjeta de la rejilla. */
function carpetaDeTarjetaEnRejilla(card) {
  const id = card && card.getAttribute ? String(card.getAttribute('data-carpeta-id') || '') : '';
  if (!id) return null;
  const conocida = estado && estado.foldersMap ? estado.foldersMap.get(id) : null;
  if (conocida) return conocida;
  const listas = [];
  if (nivel) {
    if (Array.isArray(nivel.carpetas)) listas.push(...nivel.carpetas);
    if (Array.isArray(nivel.subcarpetas)) listas.push(...nivel.subcarpetas);
  }
  for (const c of listas) if (c && String(c.id) === id) return c;
  return { id, title: '', count: null, subfolders: null };
}

/**
 * Un solo juego de oyentes en #main-content-grid para clics, teclado y
 * arrastre de tarjetas de carpeta y marcador. Sustituye a los ~6 listeners y
 * closures por tarjeta de marcador (más los de arrastre de carpeta).
 */
function initDelegacionRejilla() {
  const grid = document.getElementById('main-content-grid');
  if (!grid || delegacionRejillaIniciada) return;
  delegacionRejillaIniciada = true;

  const objetivoDe = (e) =>
    e && e.target && typeof e.target.closest === 'function' ? e.target : null;

  grid.addEventListener('click', (e) => {
    const t = objetivoDe(e);
    if (!t) return;

    const editar = t.closest('.bookmark-edit');
    if (editar) {
      if (estadoSeleccion.activo) return;
      const wrap = editar.closest('.bookmark-card-wrap') || editar.parentNode;
      const a = wrap && wrap.querySelector ? wrap.querySelector('.bookmark-card') : null;
      const item = a ? itemDeMarcadorEnRejilla(a) : null;
      if (!item) return;
      if (e.preventDefault) e.preventDefault();
      if (e.stopPropagation) e.stopPropagation();
      abrirEditorMarcador(item, editar);
      return;
    }

    const copiar = t.closest('.bookmark-copy');
    if (copiar) {
      const wrap = copiar.closest('.bookmark-card-wrap') || copiar.parentNode;
      const a = wrap && wrap.querySelector ? wrap.querySelector('.bookmark-card') : null;
      const url = a ? urlSegura(a.href || (a.getAttribute && a.getAttribute('href')) || '') : '';
      if (!url) return;
      if (e.preventDefault) e.preventDefault();
      if (e.stopPropagation) e.stopPropagation();
      void copiarAlPortapapeles(url, 'Link');
      copiar.textContent = '✓';
      copiar.classList.add('is-copiado');
      setTimeout(() => {
        copiar.textContent = '⧉';
        copiar.classList.remove('is-copiado');
      }, 1200);
      return;
    }

    const carpetaCard = t.closest('.folder-card');
    if (carpetaCard) {
      const carpeta = carpetaDeTarjetaEnRejilla(carpetaCard);
      if (carpeta) abrirCarpeta(carpeta.id, tituloMostrable(carpeta.title));
      return;
    }

    const a = t.closest('.bookmark-card');
    if (!a) return;
    const item = itemDeMarcadorEnRejilla(a);
    if (!item) return;
    if (estadoSeleccion.activo) {
      if (e.preventDefault) e.preventDefault();
      alternarSeleccionDeMarcador(item);
      return;
    }
    const url = urlSegura(item.url);
    if (!url) return;
    const abierto = abrirMarcadorConPreferencia(e, url, item.title);
    if (!abierto && !/^https?:/i.test(url)) {
      if (e.preventDefault) e.preventDefault();
      abrirUrl(url, !(e.ctrlKey || e.metaKey));
    }
  });

  grid.addEventListener('auxclick', (e) => {
    if (!e || e.button !== 1 || estadoSeleccion.activo) return;
    const t = objetivoDe(e);
    if (!t) return;
    const a = t.closest('.bookmark-card');
    if (!a) return;
    const item = itemDeMarcadorEnRejilla(a);
    if (!item) return;
    const url = urlSegura(item.url);
    if (!url) return;
    registrarUso(url, item.title);
    if (!/^https?:/i.test(url)) {
      if (e.preventDefault) e.preventDefault();
      abrirUrl(url, !(e.ctrlKey || e.metaKey));
    }
  });

  grid.addEventListener('keydown', (e) => {
    const t = objetivoDe(e);
    if (!t) return;

    const a = t.closest('.bookmark-card');
    if (a) {
      const item = itemDeMarcadorEnRejilla(a);
      if (!item) return;
      const url = urlSegura(item.url);
      if (!url) return;
      // Chrome bloquea href chrome:// y chrome-extension://: Enter los abre.
      if (e.key === 'Enter' && !/^https?:/i.test(url)) {
        if (e.preventDefault) e.preventDefault();
        abrirUrl(url);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey &&
          (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (estadoSeleccion.activo) return;
        if (e.preventDefault) e.preventDefault();
        void moverMarcadorConFlechas(item, e.key === 'ArrowUp' ? -1 : 1);
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (estadoSeleccion.activo) {
        if (e.key === ' ') {
          if (e.preventDefault) e.preventDefault();
          alternarSeleccionDeMarcador(item);
        }
        return;
      }
      const tecla = String(e.key || '').toLowerCase();
      if (tecla === 'e') {
        if (e.preventDefault) e.preventDefault();
        abrirEditorMarcador(item, a);
        return;
      }
      if (tecla === 'm') {
        if (e.preventDefault) e.preventDefault();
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
        if (e.preventDefault) e.preventDefault();
        void borrarMarcadoresConUndo([String(item.id)]);
      }
      return;
    }

    const carpetaCard = t.closest('.folder-card');
    if (!carpetaCard) return;
    const carpeta = carpetaDeTarjetaEnRejilla(carpetaCard);
    if (!carpeta) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (estadoSeleccion.activo) return;
    if (e.key === 'Delete') {
      if (e.preventDefault) e.preventDefault();
      void borrarCarpetaConUndo(carpeta.id);
      return;
    }
    if (String(e.key || '').toLowerCase() === 'm') {
      if (e.preventDefault) e.preventDefault();
      iniciarTrasladoDeCarpeta(carpeta);
    }
  });

  grid.addEventListener('dragstart', (e) => {
    const t = objetivoDe(e);
    if (!t) return;
    const a = t.closest('.bookmark-card');
    if (a) {
      const item = itemDeMarcadorEnRejilla(a);
      if (!item) return;
      const url = urlSegura(item.url);
      if (!url) return;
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
      return;
    }
    const card = t.closest('.folder-card');
    if (!card || card.getAttribute('draggable') !== 'true') return;
    const carpeta = carpetaDeTarjetaEnRejilla(card);
    if (!carpeta) return;
    const titulo = tituloMostrable(carpeta.title);
    arrastreCarpeta = {
      id: String(carpeta.id),
      parentId: carpeta.padreId === undefined ? null : carpeta.padreId,
      titulo,
    };
    card.classList.add('is-arrastrando');
    limpiarResaltadosDeArrastre();
    if (e.dataTransfer) {
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', titulo);
      } catch (_) {
        // Sin dataTransfer real.
      }
    }
  });

  grid.addEventListener('dragend', (e) => {
    const t = objetivoDe(e);
    if (!t) return;
    const a = t.closest('.bookmark-card');
    if (a) {
      a.classList.remove('is-arrastrando');
      arrastreMarcador = null;
      limpiarResaltadosDeArrastre();
      return;
    }
    const card = t.closest('.folder-card');
    if (card) {
      card.classList.remove('is-arrastrando');
      arrastreCarpeta = null;
      limpiarResaltadosDeArrastre();
    }
  });

  grid.addEventListener('dragover', (e) => {
    const t = objetivoDe(e);
    if (!t) return;
    const a = t.closest('.bookmark-card');
    if (a) {
      const item = itemDeMarcadorEnRejilla(a);
      if (!item || !puedeReordenarEn(item)) return;
      if (e.preventDefault) e.preventDefault();
      if (e.dataTransfer) {
        try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* sin dataTransfer */ }
      }
      const despues = ladoDeCaidaEnTarjeta(e, a);
      a.classList.toggle('is-reorden-despues', despues);
      a.classList.toggle('is-reorden-antes', !despues);
      return;
    }
    const card = t.closest('.folder-card');
    if (!card) return;
    const parentId = String(card.getAttribute('data-carpeta-id') || '');
    if (!parentId || !puedeSoltarEn(parentId)) return;
    if (e.preventDefault) e.preventDefault();
    if (e.dataTransfer) {
      try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* sin dataTransfer */ }
    }
    card.classList.add('is-drop');
  });

  grid.addEventListener('dragleave', (e) => {
    const t = objetivoDe(e);
    if (!t) return;
    const a = t.closest('.bookmark-card');
    if (a) {
      limpiarReordenDe(a);
      return;
    }
    const card = t.closest('.folder-card');
    if (card) card.classList.remove('is-drop');
  });

  grid.addEventListener('drop', async (e) => {
    const t = objetivoDe(e);
    if (!t) return;
    const a = t.closest('.bookmark-card');
    if (a) {
      const item = itemDeMarcadorEnRejilla(a);
      if (!item || !puedeReordenarEn(item)) return;
      if (e.preventDefault) e.preventDefault();
      const despues = ladoDeCaidaEnTarjeta(e, a);
      limpiarReordenDe(a);
      const idOrigen = String(arrastreMarcador.ids[0]);
      arrastreMarcador = null;
      await reordenarMarcador(idOrigen, String(nivel.folderId), String(item.id), despues);
      return;
    }
    const card = t.closest('.folder-card');
    if (!card) return;
    const parentId = String(card.getAttribute('data-carpeta-id') || '');
    if (!parentId || !puedeSoltarEn(parentId)) return;
    if (e.preventDefault) e.preventDefault();
    card.classList.remove('is-drop');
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

let delegacionArbolIniciada = false;

/**
 * Delegación de eventos de #folder-tree: un solo juego de oyentes para todas
 * las filas visibles (hasta 600), en vez de ~5–7 por fila. Conserva el
 * comportamiento del antiguo registro por nodo: twisty despliega, nombre
 * navega, M inicia traslado, Delete borra y el arrastre mueve/suelta.
 */
function initDelegacionArbol() {
  const arbol = document.getElementById('folder-tree');
  if (!arbol || delegacionArbolIniciada) return;
  delegacionArbolIniciada = true;

  const objetivoDe = (e) =>
    e && e.target && typeof e.target.closest === 'function' ? e.target : null;
  const nombreDe = (e) => {
    const t = objetivoDe(e);
    return t ? t.closest('.tree-name') : null;
  };
  const idDe = (elemento) => String(elemento.getAttribute('data-nodo-id') || '');
  const carpetaDe = (id, nombre) =>
    estado.foldersMap.get(String(id)) || { id, title: (nombre && nombre.textContent) || '' };

  arbol.addEventListener('click', (e) => {
    const t = objetivoDe(e);
    if (!t) return;
    const twisty = t.closest('.tree-twisty');
    if (twisty) {
      if (twisty.disabled) return;
      if (e.stopPropagation) e.stopPropagation();
      const id = idDe(twisty);
      if (id) alternarExpandido(id);
      return;
    }
    const nombre = t.closest('.tree-name');
    if (!nombre) return;
    const id = idDe(nombre);
    if (!id) return;
    const carpeta = carpetaDe(id, nombre);
    irACarpeta(id, carpeta.title || '');
  });

  arbol.addEventListener('keydown', (e) => {
    const nombre = nombreDe(e);
    if (!nombre) return;
    const id = idDe(nombre);
    if (!id) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (estadoSeleccion.activo) return;
    if (e.key === 'Delete') {
      if (e.preventDefault) e.preventDefault();
      void borrarCarpetaConUndo(id);
      return;
    }
    if (String(e.key || '').toLowerCase() === 'm') {
      if (e.preventDefault) e.preventDefault();
      iniciarTrasladoDeCarpeta(carpetaDe(id, nombre));
    }
  });

  arbol.addEventListener('dragstart', (e) => {
    const nombre = nombreDe(e);
    if (!nombre || nombre.getAttribute('draggable') !== 'true') return;
    const id = idDe(nombre);
    if (!id) return;
    const conocida = estado.foldersMap.get(String(id)) || null;
    const titulo = (conocida ? conocida.title : nombre.textContent) || '';
    arrastreCarpeta = {
      id: String(id),
      parentId: conocida ? conocida.padreId : null,
      titulo,
    };
    nombre.classList.add('is-arrastrando');
    limpiarResaltadosDeArrastre();
    if (e.dataTransfer) {
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', titulo);
      } catch (_) {
        // Sin dataTransfer real.
      }
    }
  });

  arbol.addEventListener('dragend', (e) => {
    const nombre = nombreDe(e);
    if (!nombre) return;
    nombre.classList.remove('is-arrastrando');
    arrastreCarpeta = null;
    limpiarResaltadosDeArrastre();
  });

  arbol.addEventListener('dragover', (e) => {
    const nombre = nombreDe(e);
    if (!nombre) return;
    const parentId = idDe(nombre);
    if (!parentId || !puedeSoltarEn(parentId)) return;
    if (e.preventDefault) e.preventDefault();
    if (e.dataTransfer) {
      try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* sin dataTransfer */ }
    }
    nombre.classList.add('is-drop');
  });

  arbol.addEventListener('dragleave', (e) => {
    const nombre = nombreDe(e);
    if (nombre) nombre.classList.remove('is-drop');
  });

  arbol.addEventListener('drop', (e) => {
    const nombre = nombreDe(e);
    if (!nombre) return;
    const parentId = idDe(nombre);
    if (!parentId || !puedeSoltarEn(parentId)) return;
    if (e.preventDefault) e.preventDefault();
    nombre.classList.remove('is-drop');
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

// ----------------------------------------------------------------- Búsqueda

function initSearch() {
  const input = document.getElementById('search-input');
  const dropdown = document.getElementById('search-results');
  if (!input || !dropdown) return;

  // Cerrar al hacer clic fuera.
  document.addEventListener('click', (e) => {
    const dentro =
      e.target && typeof e.target.closest === 'function' &&
      e.target.closest('.header-search-wrapper');
    if (!dentro) cerrarBuscador();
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
    sinTitulo: false,
    rotos: false,
  };
  const libres = [];

  String(bruta || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .forEach((parte) => {
      const m = /^(site|dominio|folder|carpeta|is|has):(.*)$/i.exec(parte);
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

  return lista;
}

/**
 * Sin acentos ni mayúsculas (normalización NFD sin marcas combinantes).
 * Vive en el núcleo porque la búsqueda y el índice la usan al momento,
 * también con la paleta aún sin cargar.
 */
function sinAcentos(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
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

  const f = filtros || {};
  const soloTexto = !f.site && !f.folder && !f.sinTitulo && !f.rotos;
  let seleccion;
  if (soloTexto) {
    // Camino común (solo texto): el bucle ya comprobó todos los tokens y el
    // índice solo contiene URLs seguras; no hace falta otro filtro ni un Map
    // de puntos para miles de coincidencias.
    seleccion = coincidencias;
  } else {
    const filtradas = aplicarFiltrosDeBusqueda(
      coincidencias.map((c) => c.bm),
      f
    );
    const puntosPorId = new Map();
    for (const c of coincidencias) puntosPorId.set(String(c.bm.id), c.puntos);
    seleccion = filtradas.map((bm) => ({ bm, puntos: puntosPorId.get(String(bm.id)) || 0 }));
  }

  seleccion.sort((a, b) => {
    if (b.puntos !== a.puntos) return b.puntos - a.puntos;
    return compararTexto(a.bm.title || a.bm.url || '', b.bm.title || b.bm.url || '');
  });
  return seleccion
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

/**
 * Cableado común de un diálogo: trampa de foco, botones de cierre, clic en el
 * fondo y Escape. Antes cada modal repetía este bloque a mano (con pequeñas
 * diferencias de memoria: a alguno le faltaba el clic en el fondo o el
 * preventDefault). Las opciones:
 *  - alCerrar:      función de cierre del modal.
 *  - cerrarIds:     ids de botones que cierran (la × y, si lo hay, Cancelar).
 *  - estaAbierto:   predicado para el Escape (por defecto, siempre true: el
 *                   cierre de cada modal ya guarda si estaba abierto).
 *  - fondoCierra:   false para diálogos sin cierre por clic fuera (defecto true).
 */
function cablearDialogo(modal, opciones) {
  if (!modal || typeof modal.addEventListener !== 'function') return;
  const opts = opciones || {};
  const alCerrar = typeof opts.alCerrar === 'function' ? opts.alCerrar : () => {};

  trampaDeFoco(modal);

  (opts.cerrarIds || []).forEach((id) => {
    const boton = document.getElementById(id);
    if (boton) boton.addEventListener('click', alCerrar);
  });

  if (opts.fondoCierra !== false) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) alCerrar();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (typeof opts.estaAbierto === 'function' && !opts.estaAbierto()) return;
    e.preventDefault();
    alCerrar();
  });
}

/**
 * Apertura común para diálogos con estado { abierto, focoOrigen }: marca,
 * muestra, aísla el fondo y enfoca lo indicado.
 */
function abrirDialogo(modal, estado, elementoFoco) {
  if (!modal) return;
  if (estado) {
    estado.abierto = true;
    estado.focoOrigen = document.activeElement || null;
  }
  modal.classList.remove('is-hidden');
  aislarFondo();
  if (elementoFoco && typeof elementoFoco.focus === 'function') {
    elementoFoco.focus();
  }
}

/**
 * Cierre común: oculta, desaisla y devuelve el foco a quien abrió. Sin
 * estado (o sin abrir) simplemente oculta si hacía falta; con estado,
 * respeta su guarda de «ya estaba abierto».
 */
function cerrarDialogo(modal, estado) {
  if (!modal) return;
  if (estado && !estado.abierto) return;
  if (estado) estado.abierto = false;
  modal.classList.add('is-hidden');
  aislarFondo();

  const origen = estado ? estado.focoOrigen : null;
  if (estado) estado.focoOrigen = null;
  if (origen && typeof origen.focus === 'function' && document.contains(origen)) {
    origen.focus({ preventScroll: true });
  }
}

/* Diálogos que tapan la página entera; el resto del body es «fondo». */
const MODALES_CON_FONDO = ['appearance-modal', 'ext-modal', 'import-modal', 'link-modal', 'palette-modal', 'dup-modal', 'salud-modal', 'atajos-modal', 'papelera-modal', 'edit-modal'];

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
  const id = activo.getAttribute('data-nodo-id') || '';
  const marcadorId = activo.getAttribute('data-marcador-id') || '';
  if (!id && !marcadorId) return null;
  return { id, rol: activo.getAttribute('data-nodo-rol') || '', marcadorId };
}

/** Busca un control de marcador (enlace, copiar o editar) por su id estable. */
function buscarControlDeMarcador(contenedor, marcadorId, rol) {
  if (!contenedor || !marcadorId) return null;
  const pila = [contenedor];
  while (pila.length > 0) {
    const actual = pila.pop();
    for (const hijo of actual.children || []) {
      if (typeof hijo.getAttribute === 'function' &&
          hijo.getAttribute('data-marcador-id') === marcadorId &&
          (!rol || hijo.getAttribute('data-nodo-rol') === rol)) {
        return hijo;
      }
      pila.push(hijo);
    }
  }
  return null;
}

/** Vuelve a enfocar el nodo equivalente tras reconstruir el árbol. */
function restaurarFocoArbol(contenedor, foco) {
  if (!contenedor || !foco) return;
  let encontrado = null;
  if (foco.id) encontrado = buscarNodoPintado(contenedor, foco.id, foco.rol);
  // Si la URL cambió, el data-nodo-id viejo ya no existe: el id del marcador
  // (estable) devuelve el foco al mismo enlace o botón.
  if (!encontrado && foco.marcadorId) {
    encontrado = buscarControlDeMarcador(contenedor, foco.marcadorId, foco.rol);
  }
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
    fila.setAttribute('data-carpeta-id', String(hijo.id));
    if (actualId !== null && String(hijo.id) === String(actualId)) fila.classList.add('is-actual');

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
    // Los clics, teclas y el arrastre los atiende la delegación de #folder-tree
    // (initDelegacionArbol): una fila no registra listeners propios. Sólo se
    // marca `draggable` en las carpetas que no son permanentes de primer nivel.
    const conocida = estado.foldersMap.get(String(hijo.id));
    if (!(conocida && conocida.padreId === null)) nombre.setAttribute('draggable', 'true');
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

/* Última estructura pintada del árbol lateral y sus filas por id de carpeta. */
let arbolPintadoClave = '';
let arbolPintadoFilas = new Map();

/** Pinta el árbol de carpetas de la columna lateral. */
function pintarArbolCarpetas() {
  const cont = document.getElementById('folder-tree');
  if (!cont) return;

  const jerarquia = construirJerarquia();
  const ancestros = idsAncestrosDeActual();
  const actualId = (estado.pila[estado.pila.length - 1] || {}).id || null;
  const clave =
    estado.foldersVersion +
    '|' + (typeof coloresRevision === 'number' ? coloresRevision : 0) +
    '|' + nodosArbolVisibles +
    '|' + Array.from(estado.expandidos).sort().join(',');

  /*
   * Navegar (abrir, atrás, adelante, breadcrumb) sólo cambia la fila marcada
   * con `is-actual`: si la estructura pintada no cambió y la carpeta destino
   * ya tiene fila, se mueve la clase sin destruir ni recrear hasta 600 nodos
   * (con sus botones y listeners). Si el destino está en una rama plegada que
   * no se pintó, no está en el mapa y se reconstruye para desplegar su camino.
   */
  if (
    arbolPintadoClave === clave &&
    arbolPintadoFilas.size > 0 &&
    cont.children.length > 0 &&
    (actualId === null || arbolPintadoFilas.has(String(actualId)))
  ) {
    const destino = actualId === null ? null : String(actualId);
    arbolPintadoFilas.forEach((fila, id) => {
      fila.classList.toggle('is-actual', id === destino);
    });
    return;
  }

  const presupuesto = { n: nodosArbolVisibles };

  // Se guarda el foco ANTES de destruir los nodos: después ya no existe.
  const foco = recordarFocoArbol(cont);

  cont.replaceChildren();
  arbolPintadoFilas = new Map();
  arbolPintadoClave = '';

  if (jerarquia.hijos.length === 0) {
    cont.appendChild(crearElemento('p', 'tree-vacio', 'No folders yet.'));
    return;
  }

  cont.appendChild(construirListaArbol(jerarquia.hijos, ancestros, presupuesto, actualId));
  cont.querySelectorAll('.tree-row').forEach((fila) => {
    const id = fila.getAttribute('data-carpeta-id');
    if (id !== null) arbolPintadoFilas.set(id, fila);
  });
  arbolPintadoClave = clave;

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
    // Un movimiento por frame: los pointermove de alta frecuencia se acumulan
    // en yPendiente y solo se aplican al pintar (o al soltar, para no perder
    // el último tramo).
    let yPendiente = null;
    let rafPendiente = null;
    const puedeRaf = typeof requestAnimationFrame === 'function';

    const aplicarPendiente = () => {
      if (!arrastrando || yPendiente === null) return;
      const y = yPendiente;
      yPendiente = null;
      mover(indice, y - ultimoY, altoDeArrastre);
      ultimoY = y;
    };

    const soltar = () => {
      if (!arrastrando) return;
      if (rafPendiente !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafPendiente);
      }
      rafPendiente = null;
      aplicarPendiente();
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
      yPendiente = Number(e && e.clientY) || 0;
      if (e && e.preventDefault) e.preventDefault();
      if (!puedeRaf) {
        aplicarPendiente();
        return;
      }
      if (rafPendiente !== null) return;
      rafPendiente = requestAnimationFrame(() => {
        rafPendiente = null;
        aplicarPendiente();
      });
    };

    divisor.addEventListener('pointerdown', (e) => {
      if (e && e.button !== undefined && e.button !== 0) return;
      arrastrando = true;
      yPendiente = null;
      rafPendiente = null;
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

/* Cuentas y aplicaciones de Google: ver cuentas.js (diferido en idle). */

// ------------------------------------- Permisos opcionales compartidos

/*
 * Puentes y helpers de permisos que usan el núcleo y varios módulos
 * diferidos (ajustes, enlaces, salud, captura, enfoque, papelera...). Vivían
 * junto a la gestión de extensiones; se quedan aquí porque no dependen de
 * ella.
 */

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

/**
 * Puente callback/promesa para los métodos de chrome.permissions.
 *
 * En MV3 los tres (request/contains/remove) devuelven promesa, pero el
 * arnés y navegadores viejos usan callback: se acepta cualquiera de los dos
 * y se resuelve una sola vez con un booleano.
 */
function llamarAPermisos(metodo, consulta) {
  if (
    typeof chrome === 'undefined' ||
    !chrome.permissions ||
    typeof chrome.permissions[metodo] !== 'function' ||
    !consulta
  ) {
    return Promise.resolve(false);
  }
  return new Promise((resolver) => {
    let resuelto = false;
    const acabar = (ok) => {
      if (resuelto) return;
      resuelto = true;
      resolver(!!ok);
    };
    try {
      const r = chrome.permissions[metodo](consulta, (ok) => acabar(ok));
      if (r && typeof r.then === 'function') r.then((ok) => acabar(ok), () => acabar(false));
    } catch (_) {
      acabar(false);
    }
  });
}

function consultaDePermisosValida(consulta) {
  return !!(
    consulta &&
    (Array.isArray(consulta.permissions) || Array.isArray(consulta.origins))
  );
}

/**
 * Pide permisos opcionales (permisos y/o orígenes) y resuelve true/false.
 *
 * IMPORTANTE: chrome.permissions.request exige un gesto del usuario, así que
 * debe llamarse de forma síncrona dentro del manejador del clic (sin await
 * por delante): la petición sale en el primer tick de esta función.
 */
function pedirPermisosOpcionales(consulta) {
  if (!consultaDePermisosValida(consulta)) return Promise.resolve(false);
  return llamarAPermisos('request', consulta);
}

/** ¿Están concedidos ya esos permisos/orígenes? */
function tienePermisosOpcionales(consulta) {
  if (!consultaDePermisosValida(consulta)) return Promise.resolve(false);
  return llamarAPermisos('contains', consulta);
}

/** Retira permisos opcionales concedidos. */
function quitarPermisosOpcionales(consulta) {
  if (!consultaDePermisosValida(consulta)) return Promise.resolve(false);
  return llamarAPermisos('remove', consulta);
}

const URL_TIENDA = 'https://chromewebstore.google.com/';
const URL_PAGINA_EXTENSIONS = 'chrome://extensions/';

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

/* Gestión de extensiones: ver extensiones.js (diferido). */

/* Importación desde otros navegadores: ver importacion.js. */

/* Motor de comprobación de enlaces (devuelto desde importacion.js: vivía
 * tras el bloque de importación y no pertenece a esa sección). */

/* Motor de comprobación de enlaces: ver enlaces.js (diferido). */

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

  // Garantiza siempre el valor final exacto. matchMedia puede no existir en
  // entornos recortados: sin él se anima igual que antes.
  const reducirMovimiento =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
 * Reordena con Alt+↑/↓: mueve el marcador una posición dentro de su carpeta
 * reutilizando reordenarMarcador (verificación y Undo incluidos), y devuelve
 * el foco a la tarjeta ya recolocada para poder seguir subiendo/bajando.
 */
async function moverMarcadorConFlechas(item, delta) {
  if (!item || item.id === undefined || item.id === null) return false;
  const parentId =
    item.parentId ||
    (nivel.tipo === 'carpeta' && nivel.folderId ? nivel.folderId : null);
  if (!parentId) return false;

  const hijos = await obtenerHijosDeCarpeta(parentId);
  if (!hijos) return false;

  const ids = hijos.map((h) => String(h.id));
  const indice = ids.indexOf(String(item.id));
  const destinoIdx = indice + delta;
  if (indice === -1 || destinoIdx < 0 || destinoIdx >= ids.length) return false;

  const hecho = await reordenarMarcador(
    String(item.id),
    String(parentId),
    ids[destinoIdx],
    delta > 0
  );
  if (!hecho) return false;

  const devolverFoco = () => {
    const grid = document.getElementById('main-content-grid');
    if (!grid || typeof grid.querySelectorAll !== 'function') return;
    const tarjeta = grid
      .querySelectorAll('.bookmark-card')
      .find((b) => b.getAttribute('data-marcador-id') === String(item.id));
    if (tarjeta && typeof tarjeta.focus === 'function') {
      tarjeta.focus({ preventScroll: true });
    }
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => requestAnimationFrame(devolverFoco));
  } else {
    setTimeout(devolverFoco, 60);
  }
  return true;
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
  await cargarModuloPapelera();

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

  const quitados = descriptores.filter(
    (d) => d && d.parentId && idsBorrados.includes(String(d.id))
  );
  const idPapelera =
    typeof registrarPapeleraDeMarcadores === 'function'
      ? await registrarPapeleraDeMarcadores(quitados)
      : '';

  const restaurables = descriptores.filter((d) => d && d.parentId);
  if (restaurables.length > 0) {
    ofrecerDeshacer(
      'Removed ' + borrados + ' bookmark' + (borrados === 1 ? '' : 's') + '.',
      typeof accionDeshacerConPapelera === 'function' &&
      typeof registrarPapeleraDeMarcadores === 'function'
        ? accionDeshacerConPapelera(idPapelera, restaurables)
        : () => restaurarMarcadores(restaurables)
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
    await cargarModuloPapelera();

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
     * Los colores de las carpetas borradas se limpian pasados el margen del
     * Undo (mejora 1): antes no, porque la restauración necesita la entrada
     * vieja para migrarla al id nuevo. Sólo entra lo que de verdad tiene
     * entrada guardada.
     */
    if (subarbol) {
      programarLimpiezaDeColores(
        idsDeCarpetasEnSubarbol(subarbol).filter((id) => coloresCarpetas.has(id))
      );
    }

    refrescarVistaActual();

    let idPapeleraCarpeta = '';
    if (nodo && subarbol && nodo.parentId && typeof registrarEnPapelera === 'function') {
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
            if (ok && idPapeleraCarpeta && typeof borrarDePapelera === 'function') {
              await borrarDePapelera(idPapeleraCarpeta);
            }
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
         * Chrome asigna ids NUEVOS al recrear, y los colores viven en
         * localStorage keyed por id: sin migrarlos al id nuevo, el Undo
         * devolvería carpetas sin su color (y la entrada vieja quedaría
         * huérfana para siempre).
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

/* Exportar/colores: ver utilidades.js. */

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
  if (typeof programarSyncAjustes === 'function') programarSyncAjustes();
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
  }, { passive: true });
}

/* ------------------------------------------------------ Multiselección */

const MAX_ABRIR_SELECCION = 30;

const estadoSeleccion = {
  activo: false,
  marcadores: new Map(),
  ambito: null,
  // Carpeta pendiente de mover con M (teclado): la barra la mueve como si
  // fuera la selección, pero no es un marcador (no se abre ni se borra con ella).
  moverCarpetaId: null,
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
  if (cuenta) {
    cuenta.textContent = estadoSeleccion.moverCarpetaId
      ? '1 folder selected'
      : n === 1
        ? '1 selected'
        : n + ' selected';
  }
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

  // El desplegable de destinos sólo hace falta con la barra visible: en el
  // arranque (barra oculta) no se crean miles de <option> por nada.
  if (estadoSeleccion.activo) poblarDestinosDeSeleccion();

  const mover = document.getElementById('seleccion-mover');
  const destino = document.getElementById('seleccion-destino');
  if (mover) {
    mover.disabled =
      (n === 0 && !estadoSeleccion.moverCarpetaId) || !destino || !destino.value;
  }

  const borrar = document.getElementById('seleccion-borrar');
  if (borrar) borrar.disabled = n === 0;

  const archivar = document.getElementById('seleccion-archivar');
  if (archivar) archivar.disabled = n === 0;

  actualizarTarjetasSeleccionables();
}

/*
 * Lista ordenada de destinos para "Move to…", cacheada por versión de
 * carpetas: antes se ordenaba toda la lista y se unía una firma enorme en
 * cada sincronización de la barra (dos veces por navegación).
 */
let destinosDeSeleccionCache = { version: -1, lista: [] };

function carpetasParaMover() {
  if (destinosDeSeleccionCache.version !== estado.foldersVersion) {
    destinosDeSeleccionCache = {
      version: estado.foldersVersion,
      lista: [...estado.foldersList].sort(compararCarpetas),
    };
  }
  return destinosDeSeleccionCache.lista;
}

/** Rellena el desplegable de "mover a carpeta" sin pisar la elección actual. */
function poblarDestinosDeSeleccion() {
  const select = document.getElementById('seleccion-destino');
  if (!select) return;

  const firma = String(estado.foldersVersion);
  if (select.getAttribute('data-firma') === firma && select.children.length > 0) return;
  const carpetas = carpetasParaMover();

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

  // Copiar y editar estorban cuando la tarjeta se selecciona.
  const acciones = grid.querySelectorAll('.bookmark-copy, .bookmark-edit');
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

/**
 * Tecla M sobre una carpeta enfocada: entra en selección con la carpeta
 * pendiente de mover y lleva el foco al desplegable de destino, igual que
 * hace M sobre un marcador (que además se marca a sí mismo).
 */
function iniciarTrasladoDeCarpeta(carpeta) {
  if (!carpeta || carpeta.id === undefined || carpeta.id === null) return;
  entrarEnSeleccion();
  estadoSeleccion.moverCarpetaId = String(carpeta.id);
  sincronizarBarraDeSeleccion();

  const select = document.getElementById('seleccion-destino');
  if (select && typeof select.focus === 'function') select.focus();
}

function salirDeSeleccion() {
  estadoSeleccion.activo = false;
  estadoSeleccion.marcadores = new Map();
  estadoSeleccion.ambito = null;
  estadoSeleccion.moverCarpetaId = null;
  sincronizarBarraDeSeleccion();
}

/** Cambiar de carpeta no arrastra la selección de la anterior. */
function asegurarAmbitoDeSeleccion() {
  if (!estadoSeleccion.activo) return;
  if (estadoSeleccion.ambito !== ambitoActual()) salirDeSeleccion();
}

/**
 * Quita de la selección los marcadores que ya no están en el árbol (borrado
 * en otra ventana o refresco completo) y sale de selección si no queda
 * ninguno. Se llama al final de procesarArbol().
 */
function depurarSeleccionConArbol(raiz) {
  if (!estadoSeleccion.activo || estadoSeleccion.marcadores.size === 0) return;

  const vivos = new Set();
  const visitar = (nodo) => {
    if (!nodo) return;
    if (nodo.url) {
      const id = String(nodo.id);
      const guardado = estadoSeleccion.marcadores.get(id);
      if (guardado) {
        vivos.add(id);
        // Un cambio externo de título o URL también se refleja en la copia
        // que usa la barra de selección (abrir, archivar, copiar).
        const urlNueva = urlSegura(nodo.url);
        if (urlNueva) guardado.url = urlNueva;
        guardado.titulo = nodo.title || '';
      }
      return;
    }
    (nodo.children || []).forEach(visitar);
  };
  (raiz && raiz.children ? raiz.children : []).forEach(visitar);

  let cambiado = false;
  for (const id of Array.from(estadoSeleccion.marcadores.keys())) {
    if (!vivos.has(id)) {
      estadoSeleccion.marcadores.delete(id);
      cambiado = true;
    }
  }
  if (!cambiado) return;
  if (estadoSeleccion.marcadores.size === 0 && !estadoSeleccion.moverCarpetaId) {
    salirDeSeleccion();
  } else {
    sincronizarBarraDeSeleccion();
  }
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
      if (!parentId) return;

      if (estadoSeleccion.moverCarpetaId) {
        const idCarpeta = estadoSeleccion.moverCarpetaId;
        void moverCarpeta(idCarpeta, parentId).then((hecho) => {
          if (hecho) salirDeSeleccion();
        });
        return;
      }

      const ids = Array.from(estadoSeleccion.marcadores.keys());
      if (ids.length === 0) return;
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

  const archivar = document.getElementById('seleccion-archivar');
  if (archivar) {
    archivar.addEventListener('click', () => {
      // Pide el permiso de Wayback dentro de este gesto aunque captura.js aún
      // no haya cargado (el .then de la carga ya no tendría gesto).
      ejecutarCapturaConPermiso('archivarSeleccionEnWayback');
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
  if (typeof programarSyncAjustes === 'function') programarSyncAjustes();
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
/* Versión del histórico (para no repintar los accesos rápidos en balde) y
 * guardado diferido: escribir hasta 200 entradas no debe ir en el clic. */
let usosVersion = 0;
let accesosPintadosVersion = -1;
let temporizadorGuardarUsos = null;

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

/** Programa el guardado del histórico (400 ms); varios clics = una escritura. */
function programarGuardadoDeUsos() {
  if (temporizadorGuardarUsos !== null) return;
  temporizadorGuardarUsos = setTimeout(() => {
    temporizadorGuardarUsos = null;
    guardarUsosDeMarcadores();
  }, 400);
  if (temporizadorGuardarUsos && temporizadorGuardarUsos.unref) {
    temporizadorGuardarUsos.unref();
  }
}

/** Vuelca ya el histórico si quedaba un guardado aplazado (pagehide / Clear). */
function volcarUsosPendientes() {
  if (temporizadorGuardarUsos === null) return;
  clearTimeout(temporizadorGuardarUsos);
  temporizadorGuardarUsos = null;
  guardarUsosDeMarcadores();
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

  usosVersion++;
  programarGuardadoDeUsos();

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

  /*
   * En la raíz se ve el acceso rápido; dentro de una carpeta manda el
   * contenido de esa carpeta. Además, un repintado no debe robar el foco.
   * Dentro de una carpeta ni se ordena ni se toca la lista.
   */
  if (nivel.tipo !== 'raiz') {
    caja.classList.add('is-hidden');
    return;
  }

  // Mismo histórico y tarjetas ya montadas: sólo asegurarse de que se ve.
  if (accesosPintadosVersion === usosVersion && lista.children.length > 0) {
    caja.classList.remove('is-hidden');
    return;
  }

  lista.replaceChildren();
  const usos = usosPrincipales();
  if (usos.length === 0) {
    caja.classList.add('is-hidden');
    accesosPintadosVersion = usosVersion;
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
  accesosPintadosVersion = usosVersion;
}

function limpiarAccesosRapidos() {
  usosDeMarcadores = new Map();
  usosVersion++;
  if (temporizadorGuardarUsos !== null) {
    clearTimeout(temporizadorGuardarUsos);
    temporizadorGuardarUsos = null;
  }
  guardarUsosDeMarcadores();
  refrescarAccesosRapidos();
}

function initAccesosRapidos() {
  const limpiar = document.getElementById('quick-access-clear');
  if (limpiar) limpiar.addEventListener('click', limpiarAccesosRapidos);
  // Si la pestaña se cierra antes del debounce, se vuelca lo pendiente.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', volcarUsosPendientes);
  }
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
  // Le dice a la limpieza aplazada de colores que espere (mejora 1).
  restaurandoSubarbolEnCurso = true;
  try {
    const ordenados = [...(descriptores || [])].sort(
      (a, b) => (a.index === null ? 0 : a.index) - (b.index === null ? 0 : b.index)
    );

    const creados = [];
    for (const d of ordenados) {
      try {
        const datos = { parentId: d.parentId, title: d.title, url: d.url };
        if (d.index !== null) datos.index = d.index;
        const creado = await comoPromesa(() => chrome.bookmarks.create(datos));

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

    refrescarVistaActual();
    return creados;
  } finally {
    restaurandoSubarbolEnCurso = false;
  }
}

/* Paleta de comandos y atajos: ver paleta.js. */

/* Duplicados: ver salud.js (al final). */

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
