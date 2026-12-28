'use strict';
/*
 * Bookmarks Dashboard — bookmarks-import.js
 *
 * Lógica de importación de favoritos desde OTROS navegadores.
 *
 * Este fichero es PURO: ni DOM ni API de Chrome. Así se puede probar solo
 * (el arnés de test lo carga en el mismo contexto vm que app.js).
 *
 * ------------------------------------------------------------------------
 * POR QUÉ HAY QUE LEER FICHEROS Y NO HAY UNA API
 *
 * Una extensión de Chrome no tiene acceso al sistema de ficheros: no hay
 * fs, ni chrome.fileSystem, ni lectura arbitraria de rutas. Tampoco existe
 * ninguna API que devuelva los marcadores de otro navegador. Por eso la
 * lectura se hace con un <input type="file">: el usuario elige con el
 * diálogo NATIVO del sistema y el navegador le entrega esos ficheros. No
 * hace falta ningún permiso nuevo, y el usuario ve exactamente qué va a
 * leer.
 *
 * DÓNDE VIVE CADA COSA:
 *
 *  - Chromium (Chrome, Edge, Brave, Opera, Vivaldi, Yandex): un fichero
 *    JSON llamado "Bookmarks" en el perfil del navegador. Se lee entero.
 *  - Firefox: los marcadores vivos están en "places.sqlite", que es una
 *    base de datos binaria y NO se puede leer en el navegador. Pero el
 *    propio Firefox guarda una copia JSON en "bookmarkbackups/", y esa sí
 *    se puede leer. También vale la exportación HTML de cualquier
 *    navegador.
 *  - Cualquiera: exportar a HTML (formato Netscape) es el formato
 *    universal y lo accepts todos los navegadores.
 *
 * Formatos que se parsean:
 *  1. HTML exportado (Netscape Bookmark File Format).
 *  2. JSON de Chromium (el fichero "Bookmarks").
 *  3. JSON de copia de seguridad de Firefox (about:backups).
 */

const IMPORT_FORMATO_HTML = 'html';
const IMPORT_FORMATO_CHROMIUM = 'chromium';
const IMPORT_FORMATO_FIREFOX = 'firefox';

/* Protocolos que se pueden crear en Chrome (misma lista blanca que app.js). */
const PROTOCOLOS_IMPORTABLES = new Set([
  'http:', 'https:', 'chrome:', 'chrome-extension:',
]);

/* Parámetros que identifican la MISMA página con distinto código de seguimiento. */
const PARAMETROS_SEGUIMIENTO = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|igshid$|ref$)/i;

// ------------------------------------------------------------------- URLs

/**
 * URL canónica para COMPARAR dos marcadores.
 *
 * Dos enlaces que apuntan a lo mismo se normalizan al mismo texto:
 *  - minúsculas en protocolo y host,
 *  - sin fragmento (#seccion),
 *  - sin "/" final,
 *  - sin parámetros de seguimiento (utm_*, fbclid, ...).
 *
 * Se usa para descartar duplicados, no para abrir: la URL original es la
 * que se importa.
 */
function normalizarUrl(url) {
  if (typeof url !== 'string') return '';
  const bruto = url.trim();
  if (!bruto) return '';

  try {
    const u = new URL(bruto);
    u.protocol = u.protocol.toLowerCase();
    u.hostname = u.hostname.toLowerCase();
    u.hash = '';

    // Se quitan los parámetros de seguimiento sólo si hay alguno de ellos:
    // así una URL con "?id=3" conserva su query intacta.
    if (/[?&](utm_[^=&#]*|fbclid|gclid|mc_cid|mc_eid|igshid|ref)=/i.test(u.search)) {
      const params = new URLSearchParams(u.search);
      for (const clave of Array.from(params.keys())) {
        if (PARAMETROS_SEGUIMIENTO.test(clave)) params.delete(clave);
      }
      u.search = params.toString();
    }

    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch (_) {
    // No es una URL absoluta: se comparan las cadenas tal cual.
    return bruto.toLowerCase();
  }
}

/** ¿Se puede crear un marcador con esta URL en Chrome? */
function urlImportable(url) {
  if (typeof url !== 'string' || url.trim() === '') return false;
  try {
    return PROTOCOLOS_IMPORTABLES.has(new URL(url.trim()).protocol);
  } catch (_) {
    return false;
  }
}

// -------------------------------------------------------------- Utilidades

/** Quita entidades HTML y colapsa los espacios. */
function limpiarTexto(texto) {
  if (typeof texto !== 'string') return '';
  return texto
    /*
     * Controles bidireccionales (y marcas invisibles): un HTML de marcadores
     * ajeno puede meter U+202E en un título para que la tarjeta enseñe un
     * dominio falso. No son XSS (todo va por textContent), pero sí suplantación
     * visual, así que se descartan al importar.
     */
    .replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    /*
     * Entidades numéricas (&#39;, &#x27;, &#8217;…): los exportadores HTML
     * las usan para apóstrofos, comillas tipográficas y símbolos, y antes se
     * veían literales. Se descartan valores fuera de rango y sustitutos.
     */
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)
        ? String.fromCodePoint(n)
        : '';
    })
    .replace(/&#([0-9]{1,7});/g, (_, dec) => {
      const n = parseInt(dec, 10);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)
        ? String.fromCodePoint(n)
        : '';
    })
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lee el valor de un atributo dentro del texto de una etiqueta. */
function atributo(attrs, nombre) {
  if (!attrs) return '';
  const re = new RegExp(nombre + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const m = re.exec(attrs);
  if (!m) return '';
  const valor = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || '';
  return limpiarTexto(valor);
}

/** Ruta normalizada en minúsculas y con "/" como separador. */
function normalizarRuta(ruta) {
  return String(ruta || '').replace(/\\/g, '/').toLowerCase();
}

// --------------------------------------------------------------- Parseo

/**
 * Parsea un HTML exportado (formato Netscape).
 *
 * Estructura típica:
 *
 *   <DL><p>
 *     <DT><H3 ADD_DATE="...">Carpeta</H3>
 *     <DL><p>
 *       <DT><A HREF="https://ejemplo.com/">Título</A>
 *       <DD>Descripción
 *     </DL><p>
 *   </DL><p>
 *
 * El <DL> es el que define la jerarquía: se apila al abrir y se desapila al
 * cerrar. La carpeta a la que pertenece un <DL> es el último <H3> visto.
 */
function parseBookmarksHtml(texto) {
  const raiz = { title: '', url: '', children: [] };
  const pila = [raiz];
  let pendiente = null; // carpeta de un <H3> a la espera de su <DL>
  let modo = null;      // 'h3' | 'a': etiqueta abierta cuyo texto se acumula
  let buffer = '';
  let href = '';

  const re = /<\s*(\/?)\s*([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  let m;

  while ((m = re.exec(texto)) !== null) {
    const cierre = m[1] === '/';
    const etiqueta = (m[2] || '').toLowerCase();
    const attrs = m[3] || '';

    if (m[4] !== undefined) {
      // Texto suelto: sólo interesa dentro de un <H3> o un <A>.
      if (modo) buffer += m[4];
      continue;
    }

    if (etiqueta === 'h3') {
      if (!cierre) {
        modo = 'h3';
        buffer = '';
      } else {
        const carpeta = { title: limpiarTexto(buffer), url: '', children: [] };
        pila[pila.length - 1].children.push(carpeta);
        pendiente = carpeta;
        modo = null;
        buffer = '';
      }
      continue;
    }

    if (etiqueta === 'a') {
      if (!cierre) {
        modo = 'a';
        buffer = '';
        href = atributo(attrs, 'href');
        // Un <A> significa que el <DL> que venía después era de otra cosa.
        pendiente = null;
      } else {
        pila[pila.length - 1].children.push({
          title: limpiarTexto(buffer),
          url: href,
          children: [],
        });
        modo = null;
        buffer = '';
        href = '';
      }
      continue;
    }

    if (etiqueta === 'dl') {
      if (!cierre) {
        if (pendiente) {
          // El <DL> es el de la carpeta que acaba de anunciar su <H3>.
          pila.push(pendiente);
          pendiente = null;
        } else if (pila.length > 1) {
          // Un <DL> sin <H3> detrás: es una carpeta sin título.
          pila.push({ title: '', url: '', children: [] });
        }
        // Si estamos en la raíz, este <DL> es la lista raíz: ya se está
        // dentro, así que no se apila nada. (Si se apilase, TODO el contenido
        // acabaría dentro de una carpeta fantasma.)
      } else if (pila.length > 1) {
        pila.pop();
      }
      continue;
    }
  }

  return raiz;
}

/** Convierte un nodo del JSON de Chromium al modelo común. */
function nodoChromium(nodo) {
  if (!nodo || typeof nodo !== 'object') return null;
  if (nodo.type === 'url') {
    return { title: String(nodo.name || ''), url: String(nodo.url || ''), children: [] };
  }
  return {
    title: String(nodo.name || ''),
    url: '',
    children: Array.isArray(nodo.children)
      ? nodo.children.map(nodoChromium).filter(Boolean)
      : [],
  };
}

/** Parsea el JSON "Bookmarks" de un navegador basado en Chromium. */
function parseCromiumBookmarks(obj) {
  if (!obj || typeof obj !== 'object' || !obj.roots) return null;

  const raiz = { title: '', url: '', children: [] };
  // Orden en el que aparecen las carpetas raíz en la interfaz de Chromium.
  const orden = ['bookmark_bar', 'other', 'synced'];
  const claves = Object.keys(obj.roots);

  const enOrden = orden.filter((c) => claves.includes(c)).concat(
    claves.filter((c) => !orden.includes(c))
  );

  enOrden.forEach((clave) => {
    const nodo = nodoChromium(obj.roots[clave]);
    if (nodo) raiz.children.push(nodo);
  });

  return raiz;
}

/** Convierte un nodo de la copia JSON de Firefox al modelo común. */
function nodoFirefox(nodo) {
  if (!nodo || typeof nodo !== 'object') return null;
  /*
   * Separadores y nodos sin contenido: no son ni marcador ni carpeta. Antes
   * caían como `{ title: '', url: '', children: [] }` y aparecían como
   * carpetas vacías sin título en el explorador y en los recuentos.
   */
  if (nodo.type === 'text/x-moz-place-separator') return null;
  const url = String(nodo.uri || nodo.url || '');
  // Un nodo con URL es marcador aunque traiga `children: []`.
  if (url) return { title: String(nodo.title || ''), url, children: [] };
  const esCarpeta = Array.isArray(nodo.children);
  if (!esCarpeta) return null;
  return {
    title: String(nodo.title || ''),
    url: '',
    children: nodo.children.map(nodoFirefox).filter(Boolean),
  };
}

/*
 * Las cuatro ramas raíz de Firefox se llaman por su nombre interno
 * ("menu", "toolbar", "unfiled", "mobile"). Se muestran con el nombre que
 * el usuario ve en Firefox.
 */
const RAIZES_FIREFOX = {
  menu: 'Bookmarks Menu',
  toolbar: 'Bookmarks Toolbar',
  unfiled: 'Other Bookmarks',
  mobile: 'Mobile Bookmarks',
};

/** Parsea la copia de seguridad JSON de Firefox (about:backups). */
function parseFirefoxBackup(obj) {
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.children)) return null;
  return {
    title: String(obj.title || ''),
    url: '',
    children: obj.children
      .map(nodoFirefox)
      .filter(Boolean)
      .map((nodo) => {
        const nombre = RAIZES_FIREFOX[nodo.title];
        if (nombre) nodo.title = nombre;
        return nodo;
      }),
  };
}

/**
 * Parsea un fichero de marcadores sea del formato que sea.
 *
 * El formato se deduce del CONTENIDO, no de la extensión: un HTML
 * exportado puede llamarse "bookmarks.html" o "Bookmarks" y un JSON de
 * Chromium puede venir con cualquier nombre.
 */
function parseBookmarkText(texto, nombreArchivo) {
  const leido = parseBookmarkConFormato(texto);
  return leido ? leido.arbol : null;
}

/**
 * Igual que parseBookmarkText, pero devuelve también el formato detectado
 * ({ arbol, formato }). El JSON se parsea UNA sola vez: antes alElegirArchivo
 * llamaba a parseBookmarkText y luego a formatoDeTexto, que volvía a hacer
 * JSON.parse del mismo texto (doble coste en ficheros grandes).
 */
function parseBookmarkConFormato(texto) {
  if (typeof texto !== 'string') return null;
  const recortado = texto.trim();
  if (!recortado) return null;

  if (recortado.startsWith('{')) {
    let obj;
    try {
      obj = JSON.parse(recortado);
    } catch (_) {
      return null;
    }
    if (obj && obj.roots) {
      const arbol = parseCromiumBookmarks(obj);
      return arbol ? { arbol, formato: IMPORT_FORMATO_CHROMIUM } : null;
    }
    if (obj && Array.isArray(obj.children)) {
      const arbol = parseFirefoxBackup(obj);
      return arbol ? { arbol, formato: IMPORT_FORMATO_FIREFOX } : null;
    }
    return null;
  }

  if (recortado.startsWith('<')) {
    return { arbol: parseBookmarksHtml(recortado), formato: IMPORT_FORMATO_HTML };
  }
  return null;
}

/** Formato que se ha detectado en un texto (para mostrarlo en la interfaz). */
function formatoDeTexto(texto) {
  const leido = parseBookmarkConFormato(texto);
  return leido ? leido.formato : null;
}

/* --------------------------------------------------------- Descompresión LZ4 */

/*
 * Firefox guarda sus copias de seguridad de marcadores COMPRIMIDAS con LZ4,
 * en ficheros ".jsonlz4" (ni .json ni .gz). El formato es propio de Firefox:
 *
 *   "mozLz40\0"  (8 bytes)
 *   uint32 LE    (tamaño del texto sin comprimir)
 *   bloque LZ4   (el resto del fichero)
 *
 * No hay ninguna API del navegador para descomprimir LZ4, así que va
 * implementada aquí. El formato de bloque de LZ4 es sencillo: cada token
 * lleva en el nibble alto la longitud de los literales y en el bajo la de
 * la coincidencia (4 bits cada uno, con 15 = "seguir leyendo bytes").
 */
const MAGIC_FIREFOX_LZ4 = 'mozLz40';

/**
 * Tope de lo que LZ4 puede devolver. Un fichero malformado declara un tamaño
 * uint32 de varios GB en la cabecera, y el descompresor acababa llenando la
 * memoria de la pestaña con un array de bytes. Con 32 MB va de sobra: un JSON
 * de marcadores ni lo roza.
 */
const LZ4_TOPE_SALIDA = 32 * 1024 * 1024;

/**
 * Descomprime un bloque LZ4.
 *
 * La salida se escribe en un `Uint8Array` preasignado, no en un `Array` de JS:
 * un `Array` con un número por byte ocupa ~8 bytes por elemento (15 MB por
 * cada 2 MB de datos), mientras que el `Uint8Array` ocupa lo mismo que el
 * dato. Medido con 2 MB de salida: 14,3 ms y ~15 MB con `push`, frente a
 * 1,7 ms y 2 MB con el buffer preasignado.
 *
 * El buffer se dimensiona con el tamaño declarado en la cabecera cuando es
 * creíble; si no, con un tope razonable, y si aun así no cabe se devuelve
 * null (fichero malformado) en vez de dejar que crezca sin control.
 */
function descomprimirLz4(bytes, inicio, tope = LZ4_TOPE_SALIDA) {
  const largo = bytes.length;
  let i = inicio;

  /*
   * Tamaño de partida: el que el propio bloque sugiere no se conoce aquí, así
   * que se empieza con un buffer razonable y se amplía una sola vez si hace
   * falta (los bloques de Firefox van de unos pocos KB a unos pocos MB).
   */
  const inicial = Math.min(
    tope > 0 ? tope : 4 * 1024 * 1024,
    Math.max(64 * 1024, Math.min(largo * 4, 4 * 1024 * 1024))
  );
  let salida = new Uint8Array(inicial);
  let escritos = 0;

  const asegurar = (mas) => {
    if (escritos + mas <= salida.length) return true;
    if (tope > 0 && escritos + mas > tope) return false;
    let nuevo = salida.length * 2 || 1024;
    while (nuevo < escritos + mas) nuevo *= 2;
    if (tope > 0 && nuevo > tope) nuevo = tope;
    const ampliado = new Uint8Array(nuevo);
    ampliado.set(salida.subarray(0, escritos));
    salida = ampliado;
    return true;
  };

  while (i < largo) {
    const token = bytes[i++];
    if (token === undefined) break;
    let literales = token >> 4;
    let coincidencia = token & 0x0f;

    if (literales === 15) {
      let b;
      do {
        if (i >= largo) return null;
        b = bytes[i++];
        literales += b;
      } while (b === 255);
    }

    if (i + literales > largo) return null;
    /*
     * El tamaño declarado en la cabecera puede ser mentira: si la salida se
     * pasa del tope, el fichero está malformado y se corta ahí mismo, en vez
     * de dejar que el buffer crezca sin control.
     */
    if (!asegurar(literales)) return null;
    for (let k = 0; k < literales; k++) salida[escritos++] = bytes[i++];

    // Al final del último literal no hay coincidencia que leer.
    if (i >= largo) break;

    if (i + 2 > largo) return null;
    const desplazamiento = bytes[i] | (bytes[i + 1] << 8);
    i += 2;

    if (coincidencia === 15) {
      let b;
      do {
        if (i >= largo) return null;
        b = bytes[i++];
        coincidencia += b;
      } while (b === 255);
    }
    coincidencia += 4;

    /*
     * Un desplazamiento de 0 (o mayor que lo ya descomprimido) es un fichero
     * corrupto. Antes se seguía adelante y la salida se llenaba de `undefined`
     * (que acababan siendo bytes 0): basura en vez de un error.
     */
    if (desplazamiento <= 0 || desplazamiento > escritos) return null;

    if (!asegurar(coincidencia)) return null;

    // La copia puede solaparse consigo misma (offset menor que la
    // coincidencia), así que va byte a byte.
    let desde = escritos - desplazamiento;
    for (let k = 0; k < coincidencia; k++) salida[escritos++] = salida[desde++];
  }

  return salida.subarray(0, escritos);
}

/**
 * Descomprime una copia de seguridad de Firefox (.jsonlz4).
 *
 * Devuelve el texto, o null si el fichero no está en ese formato.
 */
function descomprimirFirefoxLz4(entrada) {
  try {
    const bytes = new Uint8Array(entrada);
    if (bytes.length < 13) return null;

    let cabecera = '';
    for (let i = 0; i < 8; i++) cabecera += String.fromCharCode(bytes[i]);
    if (cabecera.indexOf(MAGIC_FIREFOX_LZ4) !== 0) return null;

    /*
     * El tamaño declarado en la cabecera (uint32 LE) manda como tope, pero
     * recortado: un 0xFFFFFFFF en un fichero corrupto declararía 4 GB, y el
     * descompresor se comía la memoria de la pestaña antes de poder avisar.
     */
    const previsto =
      (bytes[8] | (bytes[9] << 8) | (bytes[10] << 16) | (bytes[11] << 24)) >>> 0;
    const tope =
      previsto > 0 && previsto < LZ4_TOPE_SALIDA ? previsto : LZ4_TOPE_SALIDA;

    const bytesSalida = descomprimirLz4(bytes, 12, tope);
    if (!bytesSalida) return null;
    return new TextDecoder().decode(new Uint8Array(bytesSalida));
  } catch (_) {
    return null;
  }
}

// ------------------------------------------------------- Recuento y útil

/** Cuenta carpetas y enlaces de un árbol de nodos. */
function contarNodos(nodos) {
  let carpetas = 0;
  let enlaces = 0;

  (function rec(lista) {
    (lista || []).forEach((nodo) => {
      if (!nodo) return;
      /*
       * Carpeta = el nodo que NO tiene url, y no "el que tiene hijos": al
       * exportar o al elegir carpetas sueltas es muy normal encontrarse una
       * carpeta vacía, y contarla como enlace hacía que el recuento de la
       * fuente dijera otra cosa (y que el explorador la pintara mal).
       */
      if (nodo.url) {
        enlaces++;
      } else {
        carpetas++;
        rec(nodo.children);
      }
    });
  })(nodos);

  return { carpetas, enlaces, total: carpetas + enlaces };
}

/**
 * Asigna un id único a cada nodo y guarda la relación padre/hijo.
 *
 * Los ids se usan para la selección: marcar una carpeta marca todo su
 * contenido sin tener que guardar rutas de texto.
 *
 * De paso se cuenta cuántos descendientes tiene cada nodo
 * (`totalDescendientes`). Con ese número el explorador puede saber si una
 * carpeta está marcada del todo, a medias o sin marcar con UNA comparación,
 * en vez de recorrer su subárbol cada vez que se pinta una fila.
 */
const IMPORT_MAX_NODOS_ARBOL = 200000;
const IMPORT_MAX_PROFUNDIDAD = 100;

function prepararArbol(arbol) {
  let contador = 0;
  let truncado = false;

  (function rec(nodo, padreId, profundidad) {
    if (!nodo) return;
    nodo.id = 'n' + contador++;
    nodo.padreId = padreId || null;
    const teniaHijos = Array.isArray(nodo.children);
    const hijosOriginales = teniaHijos ? nodo.children.slice() : [];
    nodo.hijos = [];

    if (profundidad >= IMPORT_MAX_PROFUNDIDAD) {
      truncado = true;
      if (teniaHijos) nodo.children = [];
      nodo.totalDescendientes = 0;
      return;
    }

    let total = 0;
    for (const hijo of hijosOriginales) {
      if (!hijo) continue;
      if (contador >= IMPORT_MAX_NODOS_ARBOL) {
        truncado = true;
        break;
      }
      nodo.hijos.push(hijo);
      rec(hijo, nodo.id, profundidad + 1);
      total += 1 + (hijo.totalDescendientes || 0);
    }
    // children y hijos quedan coherentes aunque se haya recortado el árbol.
    if (teniaHijos) nodo.children = nodo.hijos.slice();
    nodo.totalDescendientes = total;
  })(arbol, null, 0);

  if (arbol) arbol.truncado = truncado;
  return arbol;
}

/** Ids de todos los descendientes de un nodo (él excluido). */
function idsDescendientes(nodo) {
  const ids = [];
  if (!nodo) return ids;
  (function rec(n) {
    // Sólo `n.hijos`. Antes caía a `nodo.children` (la raíz del recorrido) y
    // un nodo sin el campo hacía que se volviera a recorrer el árbol entero.
    (n.hijos || []).forEach((hijo) => {
      if (!hijo) return;
      ids.push(hijo.id);
      rec(hijo);
    });
  })(nodo);
  return ids;
}

/**
 * Índice id -> nodo de un árbol ya preparado.
 *
 * Permite subir de un nodo a su padre (y al padre de su padre) sin recorrer el
 * árbol entero: lo usa el explorador para saber cómo cambia el estado de las
 * casillas de los ancestros al marcar o desmarcar una carpeta.
 */
function indexarPorId(arbol) {
  const mapa = new Map();
  (function rec(nodo) {
    if (!nodo) return;
    if (nodo.id) mapa.set(nodo.id, nodo);
    (nodo.hijos || []).forEach(rec);
  })(arbol);
  return mapa;
}

/** Encuentra un nodo por id en un árbol. */
function buscarPorId(nodos, id) {
  for (const nodo of nodos || []) {
    if (!nodo) continue;
    if (nodo.id === id) return nodo;
    if (nodo.hijos && nodo.hijos.length) {
      const encontrado = buscarPorId(nodo.hijos, id);
      if (encontrado) return encontrado;
    }
  }
  return null;
}

/**
 * URLs de un árbol de marcadores de Chrome, ya normalizadas.
 *
 * Se usa como conjunto de "ya existentes" para descartar duplicados.
 */
function urlsDeArbol(nodos, conjunto) {
  const set = conjunto || new Set();
  (nodos || []).forEach((nodo) => {
    if (!nodo) return;
    if (nodo.url) {
      const norm = normalizarUrl(nodo.url);
      if (norm) set.add(norm);
    }
    if (nodo.children && nodo.children.length) urlsDeArbol(nodo.children, set);
  });
  return set;
}
