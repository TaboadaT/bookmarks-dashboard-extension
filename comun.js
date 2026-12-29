/*
 * comun.js - Helpers mínimos compartidos por el camino crítico.
 *
 * Script clásico (en cabeza, antes que app.js): reúne los helpers pequeños que
 * necesitan app.js, enfoque.js y el Worker de importación sin cargar los
 * módulos grandes. normalizarUrl/urlImportable viven aparte en urls.js para
 * que el service worker y el popup no carguen este fichero:
 *
 *  - limpieza de texto/atributos HTML (limpiarTexto, atributo);
 *  - detección de hosts locales/LAN (esDominioLocal);
 *  - lectura de respuestas con tope (leerTextoConTope);
 *  - orígenes de red para el permiso opcional (origenDeRed, origenesDeRed);
 *  - la clave de localStorage donde enlaces.js guarda su copia.
 *
 * Los parsers de marcadores siguen en bookmarks-import.js y el motor de
 * comprobación en link-check.js: ambos se piden en diferido cuando hacen falta.
 */

/* ------------------------------------------------------------ URLs y texto */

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

/* ------------------------------------------------ Red: hosts y lectura con tope */

/* Techo del cuerpo que se lee para la heurística de página de error. */
const COMPROBACION_TOPE_TEXTO = 200000;

/*
 * Clave de localStorage donde se guardan los problemas detectados. Vive aquí
 * (script en cabeza, siempre cargado) porque la usan dos módulos diferidos
 * por separado —enlaces.js la lee al guardar/restaurar y importacion.js al
 * buscar muertos conocidos— y ninguno puede depender de que el otro haya
 * cargado antes.
 */
const CLAVE_ALMACEN_COMPROBACION = 'enlacesComprobados';

/** localhost y direcciones privadas: el servidor puede existir en la LAN. */
function esDominioLocal(dominio) {
  /*
   * Se quitan los puntos finales del nombre: `localhost.` y `nas.local.` son
   * el mismo host que sin punto (el punto es la raíz DNS) y antes se colaban
   * como dominios públicos. `new URL('http://localhost./').hostname` devuelve
   * `localhost.` tal cual.
   */
  const host = String(dominio || '')
    .toLowerCase()
    .replace(/\.+$/, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;

  /*
   * IPv6 tal y como lo devuelve URL.hostname: con corchetes.
   *   - ::1 y :: son el bucle y el comodín locales;
   *   - fc00::/7 es ULA (la "red de casa" IPv6);
   *   - fe80::/10 es link-local;
   *   - ::ffff:192.168.1.1 (y su forma comprimida ::ffff:c0a8:101) es una
   *     IPv4 privada mapeada.
   * Antes sólo se miraba ::1, así que un enlace a [fd00::1] se trataba como
   * web pública y se le leía el HTML.
   */
  if (/^\[.*\]$/.test(host)) {
    const ip = host.slice(1, -1);
    if (ip === '::1' || ip === '::') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
    // Multicast IPv6 (ff00::/8) y el rango de documentación (2001:db8::/32):
    // no son destinos públicos que un comprobador deba sondear.
    if (/^ff[0-9a-f]{2}:/.test(ip)) return true;
    if (/^2001:db8:/.test(ip)) return true;
    if (/^::ffff:/.test(ip)) {
      const v4 = ip.slice('::ffff:'.length);
      if (/^[0-9.]+$/.test(v4)) return esDominioLocal(v4);
      const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v4);
      if (m) {
        const alto = parseInt(m[1], 16);
        const bajo = parseInt(m[2], 16);
        const cuad = [(alto >> 8) & 255, alto & 255, (bajo >> 8) & 255, bajo & 255];
        return esDominioLocal(cuad.join('.'));
      }
    }
    return false;
  }

  // IPv6 sin corchetes (algunos llamadores pasan el host a pelo).
  if (host.indexOf(':') !== -1) {
    if (host === '::1' || host === '::') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
    if (/^ff[0-9a-f]{2}:/.test(host)) return true;
    if (/^2001:db8:/.test(host)) return true;
    return false;
  }

  if (/^[0-9.]+$/.test(host)) {
    /*
     * Rangos que no son una web pública: 0/8 (este equipo), 10/8, 127/8,
     * 169.254/16 (link-local), 172.16/12, 192.168/16, CGNAT 100.64/10,
     * 192.0.0/24, documentación 192.0.2/24, 198.51.100/24 y 203.0.113/24,
     * 6to4 relay 192.88.99/24, bancos de pruebas 198.18/15 y multicast o
     * reservadas 224/4 y 240/4 (incluye el broadcast 255.255.255.255).
     */
    return /^(0\.|10\.|127\.|169\.254\.|192\.168\.|192\.0\.(?:0|2)\.|192\.88\.99\.|198\.(?:1[89]|51\.100)\.|203\.0\.113\.|22[4-9]\.|23\d\.|24\d\.|25[0-5]\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host);
  }

  /*
   * Los nombres ".local" son los que usan el mDNS de casa (nas.local,
   * servidor.local), los ".internal"/".lan"/".home" de algunas redes y
   * ".home.arpa" (dominio reservado para redes locales). Un equipo apagado
   * deja el nombre sin resolver, que NO significa que el marcador esté roto.
   */
  if (/\.(local|internal|lan|home\.arpa|home)$/.test(host)) return true;

  return /^[a-z0-9-]+$/.test(host); // un nombre sin puntos: red de casa
}

/**
 * Lee el cuerpo de una respuesta con tope de bytes: una página o un feed
 * desbocado no puede comerse la memoria entera de la pestaña. Con
 * `body.getReader` se corta al llegar al tope (y se cancela el resto); sin
 * él, se recorta el texto completo. Compartida por el comprobador de enlaces
 * y el lector de RSS.
 */
async function leerTextoConTope(respuesta, topeBytes) {
  const max = Math.max(1024, Number(topeBytes) || 1024 * 1024);
  try {
    if (
      respuesta &&
      respuesta.body &&
      typeof respuesta.body.getReader === 'function' &&
      typeof TextDecoder === 'function'
    ) {
      const lector = respuesta.body.getReader();
      const decodificador = new TextDecoder();
      let texto = '';
      let total = 0;
      while (total < max) {
        const paso = await lector.read();
        if (!paso || paso.done) break;
        total += paso.value ? paso.value.length : 0;
        texto += decodificador.decode(paso.value, { stream: true });
      }
      try {
        await lector.cancel();
      } catch (_) {
        // Ya terminada o cortada: no pasa nada.
      }
      return texto.slice(0, max);
    }
  } catch (_) {
    // Se cae al camino entero recortado.
  }
  /*
   * Sin streams (Chrome 105 ya los tiene): única vía de reserva. Si el
   * servidor declara un content-length mayor que el tope, ni se pide el
   * cuerpo; si no lo declara, se lee y se recorta (no hay otra forma sin
   * getReader).
   */
  let declarado = 0;
  try {
    const cabeceras = respuesta && respuesta.headers;
    if (cabeceras && typeof cabeceras.get === 'function') {
      declarado = Number(cabeceras.get('content-length')) || 0;
    }
  } catch (_) {
    declarado = 0;
  }
  if (declarado > max) return '';

  const completo =
    respuesta && typeof respuesta.text === 'function' ? await respuesta.text() : '';
  return String(completo || '').slice(0, max);
}

/* ------------------------------------------- Orígenes de red (permiso opcional) */

/*
 * Viven en comun.js (script en cabeza) y no en enlaces.js ni en link-check.js:
 * el bootstrap de app.js calcula los orígenes dentro del gesto del clic para
 * pedir el permiso de red aunque enlaces.js todavía no haya cargado. Usan en
 * tiempo de ejecución `estado.urlsChromeCrudas` (app.js) y `esDominioLocal`
 * (este mismo fichero).
 */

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
  if (origenes.size === 0) {
    /*
     * Sin orígenes públicos puede ser que el árbol aún no haya cargado (no
     * se sabe qué hará falta: comodín) o que la biblioteca ya esté cargada y
     * no tenga ningún enlace que comprobar por red (solo locales, chrome://,
     * javascript: o vacía): en ese caso no se pide permiso ninguno.
     */
    const arbolCargado = (estado.foldersList || []).length > 0;
    return arbolCargado ? [] : [origenDeRed()];
  }
  return Array.from(origenes);
}
