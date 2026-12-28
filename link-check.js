/*
 * link-check.js — Comprobación de enlaces guardados.
 *
 * Este módulo es LÓGICA PURA: no toca el DOM y no llama a `fetch`. La red se
 * le pasa por parámetros (`solicitar`), así que el arnés de pruebas puede
 * simularla sin navegador. Lo único que hace es:
 *
 *  1. Reunir los enlaces del árbol de marcadores de Chrome (con su carpeta y
 *     su id, que son los datos que hacen falta para poder borrarlos).
 *  2. Decir qué se puede comprobar y qué no (un `chrome://` o un `file://` no
 *     se pueden pedir por red: marcarlos como "no comprobable" es mejor que
 *     fingir que están sanos o que están rotos).
 *  3. Traducir lo que devuelve el servidor a una severidad honesta
 *     (roto / aviso / no comprobable) con un motivo legible.
 *  4. Agrupar los problemas por dominio, carpeta o tipo de problema, para que
 *     la interfaz pueda ofrecer selección individual Y por grupos.
 *
 * La regla de oro de este archivo: NUNCA se declara "roto" nada que no se haya
 * comprobado de verdad. Un 403 puede ser el sitio bloqueando al bot; un 5xx,
 * el servidor caído ayer; un 200 con un título raro, una página de error. Por
 * eso hay severidades distintas y el usuario decide con ellas qué se borra.
 */

/*
 * Protocolos que se pueden pedir por red. El resto (chrome://, file://,
 * javascript:, data:, about:, chrome-extension:) no tienen respuesta HTTP:
 * preguntar por ellos es siempre un fallo falso.
 */
const PROTOCOLOS_COMPROBABLES = new Set(['http:', 'https:']);

/* Límite de enlaces que se comprueban de golpe (ver el tope de importación). */
const COMPROBACION_TOPE_ENLACES = 3000;

/* Peticiones simultáneas. Más de seis es quedarse sin ancho de banda propio. */
const COMPROBACION_CONCURRENCIA = 6;

/* Cuánto se espera la respuesta de un enlace concreto. */
const COMPROBACION_TEMPORIZADOR_MS = 12000;

/* Techo del cuerpo que se lee para la heurística de página de error. */
const COMPROBACION_TOPE_TEXTO = 200000;

/*
 * Techo de los textos explicativos (`Now at …`, el título de una página de
 * error, el mensaje del navegador). Sin él, una URL reenviada kilométrica o un
 * mensaje largo de Chrome se colarían en la copia guardada y en el `title` de
 * la fila: 500 problemas con detalles sin medida pueden pesar megas.
 */
const COMPROBACION_TOPE_DETALLE = 200;

/* Cuánto se busca el `<title>` dentro del cuerpo (los títulos reales son cortos). */
const COMPROBACION_TOPE_BUSQUEDA_TITULO = 4096;

/*
 * Clave de localStorage donde se guardan los problemas detectados. Vive aquí
 * (script en cabeza, siempre cargado) porque la usan dos módulos diferidos
 * por separado —enlaces.js la lee al guardar/restaurar y importacion.js al
 * buscar muertos conocidos— y ninguno puede depender de que el otro haya
 * cargado antes.
 */
const CLAVE_ALMACEN_COMPROBACION = 'enlacesComprobados';

/* Severidades: lo que la interfaz agrupa y lo que se puede borrar. */
const SEVERIDAD_SANO = 'sano';
const SEVERIDAD_AVISO = 'aviso';
const SEVERIDAD_ROTO = 'roto';
const SEVERIDAD_NO_COMPROBABLE = 'no-comprobable';

/*
 * Motivos con su severidad y su etiqueta para la interfaz. La etiqueta va en
 * inglés porque el resto de la aplicación también va en inglés.
 */
const MOTIVOS = {
  sano: { severidad: SEVERIDAD_SANO, etiqueta: 'Works' },
  'no-encontrado': { severidad: SEVERIDAD_ROTO, etiqueta: 'Not found (404)' },
  borrado: { severidad: SEVERIDAD_ROTO, etiqueta: 'Gone (410)' },
  'bloqueado-legal': { severidad: SEVERIDAD_ROTO, etiqueta: 'Blocked by law (451)' },
  'contenido-eliminado': {
    severidad: SEVERIDAD_ROTO,
    etiqueta: 'Item no longer there',
    descripcion: 'The page answers 200, but the host reports the video or post is gone',
  },
  'sin-conexion': { severidad: SEVERIDAD_ROTO, etiqueta: 'Cannot open' },
  'acceso-denegado': { severidad: SEVERIDAD_AVISO, etiqueta: 'Needs sign-in (401/403)' },
  'error-4xx': { severidad: SEVERIDAD_AVISO, etiqueta: 'Client error' },
  servidor: { severidad: SEVERIDAD_AVISO, etiqueta: 'Server error' },
  'tiempo-limite': { severidad: SEVERIDAD_AVISO, etiqueta: 'No answer in time' },
  'pagina-de-error': { severidad: SEVERIDAD_AVISO, etiqueta: 'Looks like an error page' },
  'red-privada': {
    severidad: SEVERIDAD_AVISO,
    etiqueta: 'Not answering on the network',
    descripcion:
      'A local or home-network address did not answer; the device may simply be offline',
  },
  'red-local': {
    severidad: SEVERIDAD_NO_COMPROBABLE,
    etiqueta: 'Local address (not checked)',
    descripcion:
      'This points to your own computer or your local network; the checker does not send requests there',
  },
  'no-comprobable': { severidad: SEVERIDAD_NO_COMPROBABLE, etiqueta: 'Cannot be checked' },
};

/** Severidad de un motivo (sano si el motivo no está en la tabla). */
function severidadDeMotivo(motivo) {
  return (MOTIVOS[motivo] && MOTIVOS[motivo].severidad) || SEVERIDAD_SANO;
}

/** Etiqueta legible del motivo, para listados y resúmenes. */
function etiquetaDeMotivo(motivo) {
  return (MOTIVOS[motivo] && MOTIVOS[motivo].etiqueta) || String(motivo || '');
}

/** Explicación opcional del motivo (la heurística merece texto). */
function descripcionDeMotivo(motivo) {
  return (MOTIVOS[motivo] && MOTIVOS[motivo].descripcion) || '';
}

/**
 * Texto explicativo con medida.
 *
 * Vale para `Now at …`, para el título de una página de error y para el mensaje
 * que suelta el navegador: una URL reenviada kilométrica o un error largo de
 * Chrome no pueden dejar la copia guardada y el `title` de la fila a megas.
 */
function recortarDetalle(texto, tope) {
  const bruto = String(texto === undefined || texto === null ? '' : texto)
    .replace(/\s+/g, ' ')
    .trim();
  const limite = Math.max(8, Number(tope) || COMPROBACION_TOPE_DETALLE);
  if (bruto.length <= limite) return bruto;
  return bruto.slice(0, limite - 1) + '\u2026';
}

/*
 * Memo de dominios: `dominioDe` se llama varias veces por enlace y por unidad
 * (grupos, clasificación, comprobación de redirects) y siempre con las mismas
 * cadenas. El memo se corta a 5.000 entradas para no crecer sin límite.
 */
const CACHE_DE_DOMINIOS = new Map();

/** Dominio sin `www`, en minúsculas; cadena vacía si la URL no es válida. */
function dominioDe(url) {
  const clave = String(url || '');
  if (CACHE_DE_DOMINIOS.has(clave)) return CACHE_DE_DOMINIOS.get(clave);

  let dominio = '';
  try {
    dominio = String(new URL(clave).hostname).toLowerCase().replace(/^www\./, '');
  } catch (_) {
    dominio = '';
  }

  if (CACHE_DE_DOMINIOS.size >= 5000) CACHE_DE_DOMINIOS.clear();
  CACHE_DE_DOMINIOS.set(clave, dominio);
  return dominio;
}

/** ¿Se le puede pedir por red a este enlace? */
function esEnlaceComprobable(url) {
  try {
    return PROTOCOLOS_COMPROBABLES.has(new URL(String(url || '')).protocol);
  } catch (_) {
    return false;
  }
}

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
    return false;
  }

  if (/^[0-9.]+$/.test(host)) {
    /*
     * 0.0.0.0, 10/8, 127/8, link-local, 192.168/16, CGNAT (100.64/10),
     * 172.16/12 y el 198.18/15 de los bancos de pruebas.
     */
    return /^(0\.|10\.|127\.|169\.254\.|192\.168\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|198\.(1[89])\.)/.test(host);
  }

  /*
   * Los nombres ".local" son los que usan el mDNS de casa (nas.local,
   * servidor.local) y los ".internal"/".lan"/".home" de algunas redes. Un
   * equipo apagado deja el nombre sin resolver, que NO significa que el
   * marcador esté roto.
   */
  if (/\.(local|internal|lan|home)$/.test(host)) return true;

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

/** Clave para no pedir la misma URL dos veces al comprobar. */
function claveDeComprobacion(url) {
  return String(url || '').trim();
}

/*
 * Reúne los enlaces del árbol de Chrome.
 *
 * `arbol` son las raíces que devuelve `chrome.bookmarks.getTree()`. Cada
 * enlace lleva su id real de marcador (es lo que se usará para borrarlo) y la
 * ruta de carpetas legible, para agrupar y para que el usuario sepa de qué
 * carpeta está hablando.
 */
function prepararEnlacesDelArbol(arbol, opciones = {}) {
  const tope = opciones.tope || COMPROBACION_TOPE_ENLACES;
  const raices = Array.isArray(arbol) ? arbol : [arbol].filter(Boolean);

  const enlaces = [];
  const noComprobables = [];
  let totalDeEnlaces = 0;

  const visitar = (nodo, ruta) => {
    if (!nodo) return;

    // Carpeta es el nodo sin url (mismo criterio que en la importación).
    if (!nodo.url) {
      const nombre = nodo.title || '(untitled)';
      (nodo.children || []).forEach((hija) => visitar(hija, ruta.concat([nombre])));
      return;
    }

    totalDeEnlaces++;
    const dominio = dominioDe(nodo.url);

    if (esEnlaceComprobable(nodo.url)) {
      if (enlaces.length >= tope) return;
      enlaces.push({
        id: String(nodo.id),
        titulo: nodo.title || '',
        url: String(nodo.url),
        dominio,
        local: esDominioLocal(dominio),
        ruta: ruta.join(' / '),
      });
    } else {
      noComprobables.push({
        id: String(nodo.id),
        titulo: nodo.title || '',
        url: String(nodo.url),
        dominio,
        motivo: 'no-comprobable',
        severidad: SEVERIDAD_NO_COMPROBABLE,
        ruta: ruta.join(' / '),
      });
    }
  };

  raices.forEach((raiz) => {
    // La raíz de chrome.bookmarks.getTree() es un nodo técnico sin título; sus
    // hijos son las verdaderas carpetas raíz (Barra/otros). No se muestran.
    (raiz && raiz.children ? raiz.children : []).forEach((hija) => visitar(hija, []));
  });

  return {
    enlaces,
    noComprobables,
    totalDeEnlaces,
    // "Recortado" es que habia MAS enlaces comprobables de los que se han
    // pedido por el tope; los no comprobables no cuentan para recortar.
    recortado: totalDeEnlaces > enlaces.length + noComprobables.length,
  };
}

/*
 * Comprobación del id de los vídeos de YouTube.
 *
 * El guion y el subrayado van AL FINAL de la clase, no en medio: lo que V8 lee
 * en `[0-9A-Za_-]` es un rango de "z" a "_", así que con ese patrón ningún id
 * real de YouTube casaba y el endpoint oEmbed no se llegaba a usar nunca.
 */
const ID_DE_VIDEO = /^[0-9A-Za-z_-]{11}$/;

/**
 * URL canónica para el endpoint de verificación.
 *
 * Se descartan la consulta y el fragmento: en ellos viajan rastreadores (`utm`,
 * `si`, `t`, `rel=`) y, a veces, tokens de sesión. Al anfitrión de vídeo le
 * basta el camino para localizar la pieza, así que el resto no se manda.
 */
function urlLimpiaDeVerificacion(url) {
  try {
    const u = new URL(String(url || ''));
    return u.origin + String(u.pathname || '').replace(/\/+$/, '');
  } catch (_) {
    return '';
  }
}

/**
 * Punto de verificación para anfitriones de vídeo.
 *
 * Un `watch?v=` que ya no existe sigue devolviendo 200: YouTube contesta una
 * página con un reproductor de error. Lo que SÍ responde con la verdad es su
 * endpoint oEmbed, que da 404 si el vídeo no está. Por eso se pide ahí, en vez
 * de confiar en el estado de la página.
 *
 * Devuelve null cuando la URL no apunta a un elemento concreto (un canal, una
 * búsqueda, una lista de reproducción), que es justo donde el endpoint FALLA
 * por diseño y por tanto no se puede decir nada.
 */
function puntoDeVerificacion(url) {
  const bruto = String(url || '');
  if (!bruto) return null;

  let u;
  try {
    u = new URL(bruto);
  } catch (_) {
    return null;
  }

  const host = String(u.hostname).toLowerCase();

  if (host === 'youtu.be') {
    const id = u.pathname.split('/').filter(Boolean)[0];
    if (id && ID_DE_VIDEO.test(id)) {
      return {
        verificar: 'https://www.youtube.com/oembed?url=' +
          encodeURIComponent('https://www.youtube.com/watch?v=' + id) + '&format=json',
      };
    }
    return null;
  }

  if (/(^|\.)youtube\.com$/.test(host)) {
    const tramo = u.pathname.split('/').filter(Boolean);
    let id = null;
    if (tramo[0] === 'watch') id = u.searchParams.get('v');
    else if (['embed', 'shorts', 'live', 'v'].indexOf(tramo[0]) >= 0) id = tramo[1];
    if (id && ID_DE_VIDEO.test(id)) {
      return {
        verificar: 'https://www.youtube.com/oembed?url=' +
          encodeURIComponent('https://www.youtube.com/watch?v=' + id) + '&format=json',
      };
    }
    return null;
  }

  if (/(^|\.)vimeo\.com$/.test(host)) {
    const tramo = u.pathname.split('/').filter(Boolean);
    const numero = tramo[tramo.length - 1];
    if (/^[0-9]{6,}$/.test(numero || '')) {
      return {
        verificar:
 'https://vimeo.com/api/oembed.json?url=' +
          encodeURIComponent('https://vimeo.com/' + numero),
      };
    }
    return null;
  }

  if (/(^|\.)dailymotion\.com$/.test(host)) {
    const tramo = u.pathname.split('/').filter(Boolean);
    if (tramo[0] === 'video' && tramo[1]) {
      return {
        verificar:
 'https://www.dailymotion.com/oembed?url=' +
          encodeURIComponent('https://www.dailymotion.com/video/' + tramo[1]),
      };
    }
    return null;
  }

  if (host === 'dai.ly') {
    const id = u.pathname.split('/').filter(Boolean)[0];
    if (id) {
      return {
        verificar:
 'https://www.dailymotion.com/oembed?url=' +
          encodeURIComponent('https://www.dailymotion.com/video/' + id),
      };
    }
    return null;
  }

  if (/(^|\.)soundcloud\.com$/.test(host)) {
    const tramo = u.pathname.split('/').filter(Boolean);
    // Sólo /usuario/pista: las carpetas y listas de reproducción no tienen
    // elemento que comprobar por oEmbed.
    if (tramo.length === 2 && ['discover', 'playlists', 'sets', 'app'].indexOf(tramo[0]) < 0) {
      return {
        verificar:
 'https://soundcloud.com/oembed?url=' +
          encodeURIComponent(urlLimpiaDeVerificacion(bruto)) +
          '&format=json',
      };
    }
    return null;
  }

  if (/(^|\.)tiktok\.com$/.test(host)) {
    if (/\/video\/[0-9]+/.test(u.pathname)) {
      return {
        verificar:
 'https://www.tiktok.com/oembed?url=' + encodeURIComponent(urlLimpiaDeVerificacion(bruto)),
      };
    }
    return null;
  }

  return null;
}

/*
 * Marcadores de error en el TÍTULO de la página. Sólo se mira el título: la
 * página entera está llena de texto suelto ("404" aparece en cualquier parte
 * de un blog normal) y eso daría falsos positivos a montones.
 */
const TITULOS_DE_PAGINA_ROTA = [
  /^(error\s?404|404(\s|:|$))/i,
  /^(page|site|user|profile) not found/i,
  /^not found\b/i,
  /^p[áa]gina no encontrada/i,
  /^no existe la p[áa]gina/i,
  /^(video|photo|post) unavailable/i,
  /^this video is (no longer )?available/i,
  /^v[íi]reo no disponible/i,
  /^can't find (this )?(page|user)/i,
  /^sorry, page (.*)not found/i,
  /^i don['’]t exist/i,
  /^site not found/i,
  /^hostname not found/i,
];

/**
 * Título del HTML (la primera `<title>` con su cierre a la vista).
 *
 * Búsqueda LINEAL y acotada, y no una expresión con `[\s\S]*?`: con un cuerpo
 * de 200 000 caracteres repleto de `<title` sin cerrar, el motor de regular
 * expresiones reescanciaba el patrón en cada posición y el trabajo se volvía
 * cuadrático (segundos de bloqueo por página). Aquí se recorre el texto de
 * principio a fin, con una ventana de búsqueda fija y un tope de intentos.
 */
function tituloDePagina(texto) {
  const bruto = String(texto || '');
  if (!bruto) return '';

  const minusculo = bruto.toLowerCase();
  let cursor = 0;
  let intentos = 0;

  while (intentos < 40) {
    const abierto = minusculo.indexOf('<title', cursor);
    if (abierto < 0) break;
    intentos++;

    const finDeEtiqueta = minusculo.indexOf('>', abierto);
    const cierre = finDeEtiqueta < 0 ? -1 : minusculo.indexOf('</title', finDeEtiqueta + 1);

    /*
     * Sin cierre cercano se pasa al siguiente `<title`: un documento sucio con
     * etiquetas sueltas no puede quedarse aquí el rato que cuesta leerlas todas.
     */
    if (
      finDeEtiqueta < 0 ||
      cierre < 0 ||
      cierre - finDeEtiqueta > COMPROBACION_TOPE_BUSQUEDA_TITULO
    ) {
      cursor = abierto + 6;
      continue;
    }

    const contenido = bruto
      .slice(finDeEtiqueta + 1, cierre)
      .replace(/&[a-z]+;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return contenido.length > 240 ? contenido.slice(0, 240) + '\u2026' : contenido;
  }

  return '';
}

/** ¿El título parece una página de error? */
function tituloPareceDeError(texto) {
  const titulo = tituloDePagina(texto);
  if (!titulo) return false;
  return TITULOS_DE_PAGINA_ROTA.some((patron) => patron.test(titulo));
}

/** Convierte el estado HTTP en un motivo (roto o aviso). */
function motivoPorEstado(estado) {
  const codigo = Number(estado) || 0;

  if (codigo >= 200 && codigo < 300) return 'sano';

  if (codigo === 404) return 'no-encontrado';
  if (codigo === 410) return 'borrado';
  if (codigo === 451) return 'bloqueado-legal';
  if (codigo === 401 || codigo === 403 || codigo === 407) return 'acceso-denegado';
  if (codigo === 408) return 'tiempo-limite';
  if (codigo >= 400 && codigo < 500) return 'error-4xx';
  if (codigo >= 500) return 'servidor';

  // 3xx sueltos: el fetch sigue los reenvíos, así que aquí sólo llegan cosas
  // raras. No son un enlace roto, pero merecen explicarse.
  return 'error-4xx';
}

/**
 * Lo que dice el anfitrión de vídeo sobre su propio contenido.
 *
 * `verificacion` es la respuesta cruda al endpoint oEmbed. Devuelve el motivo
 * cuando el anfitrión se moja (`200` = el vídeo está; `404`/`410` = ya no
 * está) y null cuando no dice nada útil: ahí no se inventa nada, se deja que
 * se compruebe la página por otro camino.
 */
function motivoDeVerificacionDeContenido(verificacion) {
  if (!verificacion || verificacion.error) return null;
  const codigo = Number(verificacion.estado) || 0;
  if (codigo >= 200 && codigo < 300) return 'sano';
  if (codigo === 404 || codigo === 410) return 'contenido-eliminado';
  // 401/403: el vídeo existe pero está privado o borrado por el autor; un 5xx
  // es el endpoint caído. Con eso no se puede afirmar nada.
  return null;
}

/**
 * Decide la severidad de un enlace a partir de lo que respondió su página.
 *
 * `respuesta` es lo que devolvió `solicitar`:
 *    { error: 'sin-conexion' | 'tiempo-limite' | 'sin-red', detalle }  -> fallo
 *    { estado, tipoContenido, texto, urlFinal }                       -> HTTP
 *
 * La heurística de "página de error" sólo se aplica con `texto` a la mano, que
 * es cuando el estado fue 200 y el anfitrión no tenía endpoint de verificación.
 * Se mira el TÍTULO, no el cuerpo entero: es lo único que no se puede colar en
 * una página normal.
 */
function clasificarRespuesta(url, respuesta, opciones = {}) {
  const estado = Number(respuesta && respuesta.estado) || 0;
  const decision = { severidad: SEVERIDAD_SANO, motivo: 'sano', detalle: '', codigo: null, verificado: null };

  if (!esEnlaceComprobable(url)) {
    decision.severidad = SEVERIDAD_NO_COMPROBABLE;
    decision.motivo = 'no-comprobable';
    decision.detalle = 'Not a web address';
    return decision;
  }

  // 1) Fallo de red del enlace en sí.
  if (respuesta && respuesta.error) {
    if (respuesta.error === 'tiempo-limite') {
      decision.severidad = SEVERIDAD_AVISO;
      decision.motivo = 'tiempo-limite';
      decision.detalle =
        'No answer within ' + Math.round((Number(opciones.temporizadorMs) || 0) / 1000) + 's';
      return decision;
    }
    if (respuesta.error === 'sin-red') {
      decision.severidad = SEVERIDAD_NO_COMPROBABLE;
      decision.motivo = 'no-comprobable';
      decision.detalle = 'This browser cannot send web requests';
      return decision;
    }
    /*
     * Un redirect que acaba en una dirección local/privada no se declara sano
     * ni roto: es la red de casa y no se ha leído nada de allí.
     */
    if (respuesta.error === 'redireccion-local') {
      decision.severidad = SEVERIDAD_NO_COMPROBABLE;
      decision.motivo = 'red-local';
      decision.detalle = 'Redirected to a local or private address: not checked';
      return decision;
    }
    /*
     * Un http:// que no contesta es un enlace roto. La petición de la extensión
     * NO se sube a https: `upgrade-insecure-requests` no toca `fetch` (probado
     * con el CSP real, tanto en cabecera como en <meta>). Antes se marcaba como
     * aviso «sin-https», así que un sitio que sólo habla HTTP y está caído no
     * aparecía como roto.
     */

    /*
     * Dirección local o de la red de casa: que no conteste suele significar que
     * el dispositivo estaba apagado, fuera de la WiFi o el VPN sin tirar. Declarar
     * el marcador "roto" ahí es invitar a borrar algo que funciona, así que se
     * queda en aviso y se explica la duda.
     */
    if (opciones.local) {
      decision.severidad = SEVERIDAD_AVISO;
      decision.motivo = 'red-privada';
      decision.detalle = recortarDetalle('Local address did not answer: ' + (respuesta.detalle || ''));
      return decision;
    }

    decision.severidad = SEVERIDAD_ROTO;
    decision.motivo = 'sin-conexion';
    decision.detalle = recortarDetalle(respuesta.detalle);
    return decision;
  }

  decision.codigo = estado;

  // 2) La heurística del título, sólo con el cuerpo a la mano.
  if (estado >= 200 && estado < 300 && opciones.texto && tituloPareceDeError(opciones.texto)) {
    decision.severidad = SEVERIDAD_AVISO;
    decision.motivo = 'pagina-de-error';
    decision.detalle = recortarDetalle('HTTP 200 with title “' + tituloDePagina(opciones.texto) + '”');
    return decision;
  }

  // 3) Lo que dice el estado.
  decision.motivo = motivoPorEstado(estado);
  decision.severidad = severidadDeMotivo(decision.motivo);
  const final = String((respuesta && respuesta.urlFinal) || '');
  if (estado >= 200 && estado < 300 && final && dominioDe(final) && dominioDe(final) !== dominioDe(url)) {
    decision.detalle = recortarDetalle('Now at ' + final);
  }
  return decision;
}

/** Los problemas que merecen listarse y poder borrarse (no lo "no comprobable"). */
function listaDeProblemas(resultados) {
  return (resultados || []).filter(
    (r) => r && r.severidad !== SEVERIDAD_SANO && r.severidad !== SEVERIDAD_NO_COMPROBABLE
  );
}

/*
 * Repaso de la copia guardada en `localStorage`.
 *
 * La copia puede llegar tocada (la escribe un usuario con las manos, o la dejó
 * aquí una versión anterior del programa). Sin este repaso una entrada rara
 * cuela `undefined` en la lista, le roba el dominio al grupo y, en el peor
 * caso, acaba siendo el id que `chrome.bookmarks.remove` intenta borrar.
 */

/** Un problema de la copia guardada; null si no se puede usar. */
function sanearProblemaGuardado(entrada) {
  if (!entrada || typeof entrada !== 'object') return null;

  let severidad =
    entrada.severidad === SEVERIDAD_ROTO || entrada.severidad === SEVERIDAD_AVISO
      ? entrada.severidad
      : null;
  if (!severidad) return null;

  const id = String(entrada.id === undefined || entrada.id === null ? '' : entrada.id).trim();
  const url = String(entrada.url === undefined || entrada.url === null ? '' : entrada.url).trim();
  if (!id || !url) return null;

  /*
   * `sin-https` era el motivo de las versiones anteriores para un http:// que no
   * contestaba (se creía que Chrome subía la petición a https). Hoy se sabe que
   * no la sube, así que esas entradas guardadas se reclassifican como roto.
   */
  const heredado = entrada.motivo === 'sin-https';
  if (heredado) severidad = SEVERIDAD_ROTO;

  return {
    id: id.slice(0, 60),
    url: url.slice(0, 2048),
    titulo: String(entrada.titulo || '').slice(0, 300),
    // El dominio se vuelve a sacar de la URL: fiarse del campo guardado dejaría
    // un grupo raro en la columna si alguien lo escribió a mano.
    dominio: dominioDe(url),
    ruta: String(entrada.ruta || '').slice(0, 300),
    motivo: heredado ? 'sin-conexion' : String(entrada.motivo || '').slice(0, 60),
    severidad,
    detalle: recortarDetalle(entrada.detalle),
    codigo: Number(entrada.codigo) || null,
  };
}

/** Lista saneada, con el tope de la copia guardada aplicado. */
function sanearProblemasGuardados(lista, tope) {
  const limite = Math.max(0, Number(tope) || 0);
  const salida = [];
  const vistos = new Set();
  (Array.isArray(lista) ? lista : []).forEach((entrada) => {
    if (limite && salida.length >= limite) return;
    const limpio = sanearProblemaGuardado(entrada);
    if (!limpio || vistos.has(limpio.id)) return;
    vistos.add(limpio.id);
    salida.push(limpio);
  });
  return salida;
}

/** Un recuento por severidad, para la línea de estado. */
function resumenDeComprobacion(resultados) {
  const resumen = { total: 0, sanos: 0, rotos: 0, avisos: 0, noComprobables: 0 };
  (resultados || []).forEach((r) => {
    resumen.total++;
    if (r.severidad === SEVERIDAD_SANO) resumen.sanos++;
    else if (r.severidad === SEVERIDAD_ROTO) resumen.rotos++;
    else if (r.severidad === SEVERIDAD_AVISO) resumen.avisos++;
    else resumen.noComprobables++;
  });
  return resumen;
}

/**
 * Agrupa resultados para la lista.
 *
 * `modo`: 'dominio' (por defecto), 'carpeta' o 'problema'. El orden siempre es
 * el mismo: más problemas primero y luego el rotulo, para que la lista no
 * cambie de sitio sola.
 */
function agruparResultados(resultados, modo) {
  const claveDe = {
    dominio: (r) => r.dominio || '(unknown host)',
    carpeta: (r) => r.ruta || '(no folder)',
    problema: (r) => etiquetaDeMotivo(r.motivo),
  };
  const clave = claveDe[modo] || claveDe.dominio;

  const mapa = new Map();
  (resultados || []).forEach((r) => {
    const rotulo = clave(r);
    if (!mapa.has(rotulo)) {
      mapa.set(rotulo, { id: String(rotulo).toLowerCase(), rotulo, resultados: [] });
    }
    mapa.get(rotulo).resultados.push(r);
  });

  return Array.from(mapa.values()).sort((a, b) => {
    if (b.resultados.length !== a.resultados.length) return b.resultados.length - a.resultados.length;
    return a.rotulo < b.rotulo ? -1 : a.rotulo > b.rotulo ? 1 : 0;
  });
}

/** ids de todos los resultados que cuelgan de un grupo. */
function idsDelGrupo(grupo) {
  return (grupo && grupo.resultados ? grupo.resultados : []).map((r) => r.id);
}

/*
 * La comprobación en sí.
 *
 * `enlaces` es lo que salió de `prepararEnlacesDelArbol().enlaces`, y
 * `solicitar` es la función de red (en la aplicación real, `solicitarDeRed`):
 * devuelve la respuesta cruda o un objeto `{ error }`. Trabaja en tandas de
 * `concurrencia` peticiones y avisa con `alAvanzar` después de cada unidad,
 * que es una URL DISTINTA: la misma URL en dos carpetas se pide una vez y
 * llena los dos resultados.
 *
 * `senal` es un objeto plano `{ cancelado: false }` que la interfaz pone a
 * `true` cuando se pulsa "Stop": se dejan de lanzar peticiones nuevas y se
 * devuelve lo conseguido hasta el momento.
 */
async function comprobarEnlaces(enlaces, opciones = {}) {
  const bruto = (enlaces || []).filter((e) => e && e.url && esEnlaceComprobable(e.url));
  const solicitar = opciones.solicitar || null;
  const concurrencia = Math.max(1, Number(opciones.concurrencia) || COMPROBACION_CONCURRENCIA);
  const temporizadorMs =
    opciones.temporizadorMs === undefined ? COMPROBACION_TEMPORIZADOR_MS : Number(opciones.temporizadorMs);
  const senal = opciones.senal || null;

  const unidades = new Map();
  bruto.forEach((enlace) => {
    const clave = claveDeComprobacion(enlace.url);
    if (!unidades.has(clave)) {
      unidades.set(clave, { url: clave, enlaces: [], punto: puntoDeVerificacion(clave) });
    }
    unidades.get(clave).enlaces.push(enlace);
  });

  const trabajos = Array.from(unidades.values());
  const resultados = [];

  if (!solicitar) {
    // Sin funcion de red no hay comprobacion posible: se dice, no se finge.
    bruto.forEach((enlace) => {
      resultados.push({
        id: enlace.id,
        url: enlace.url,
        titulo: enlace.titulo,
        dominio: enlace.dominio,
        ruta: enlace.ruta,
        severidad: SEVERIDAD_NO_COMPROBABLE,
        motivo: 'no-comprobable',
        detalle: 'No network function given',
        codigo: null,
      });
    });
    // La misma forma que el camino normal: quien llama usa `resultados`.
    return { resultados, cancelado: false, unidades: trabajos.length };
  }

  const pedirUna = async (url, opciones) => {
    try {
      return await solicitar(url, opciones);
    } catch (error) {
      return { error: 'sin-conexion', detalle: recortarDetalle((error && error.message) || '') };
    }
  };

  /*
   * Se pide PRIMERO el endpoint de verificación del anfitrión (si lo hay): es
   * el que dice la verdad del contenido y además no hay que bajarse la página
   * entera. Si ese anfitrión no se moja, entonces se comprueba la página.
   */
  const resultadoDeEnlace = (e, decision) => ({
    id: e.id,
    url: e.url,
    titulo: e.titulo,
    dominio: e.dominio || dominioDe(e.url),
    ruta: e.ruta,
    severidad: decision.severidad,
    motivo: decision.motivo,
    detalle: decision.detalle,
    codigo: decision.codigo,
    verificado: decision.verificado,
  });

  const pedir = async (unidad) => {
    const enlace = unidad.enlaces[0];
    const local = !!enlace.local;
    let decision = null;

    /*
     * Dirección local o privada: no se le pide NADA por red. Antes se le hacía
     * un GET y sólo se evitaba leer el cuerpo; un marcador manipulado (o
     * importado de un HTML ajeno) podía usar el comprobador para sondear la LAN
     * o quedarse con el título de un dispositivo interno.
     */
    if (local) {
      const localSinRed = {
        severidad: SEVERIDAD_NO_COMPROBABLE,
        motivo: 'red-local',
        detalle: 'Local or private address: not checked over the network',
        codigo: null,
        verificado: null,
      };
      return unidad.enlaces.map((e) => resultadoDeEnlace(e, localSinRed));
    }

    if (unidad.punto && unidad.punto.verificar) {
      const verificacion = await pedirUna(unidad.punto.verificar, {
        pedirTexto: false,
        temporizadorMs,
      });
      const motivo = motivoDeVerificacionDeContenido(verificacion);
      if (motivo === 'sano') {
        decision = {
          severidad: SEVERIDAD_SANO,
          motivo: 'sano',
          detalle: '',
          codigo: Number(verificacion.estado) || null,
          verificado: 'oembed',
        };
      } else if (motivo === 'contenido-eliminado') {
        decision = {
          severidad: SEVERIDAD_ROTO,
          motivo: 'contenido-eliminado',
          detalle: 'The host says the item is gone (' + (Number(verificacion.estado) || '') + ')',
          codigo: Number(verificacion.estado) || null,
          verificado: 'oembed',
        };
      }
      // Sin motivo claro (`null`): el anfitrión no se moja y se comprueba la
      // página por el camino de siempre.
    }

    if (!decision) {
      const respuesta = await pedirUna(unidad.url, {
        // El estado de la página basta si no hay oEmbed; con él, el estado
        // manda. Y a un anfitrión de red local o privada nunca se le baja su
        // HTML: el contenido de un dispositivo interno no se lee aquí.
        pedirTexto: !unidad.punto && !local,
        temporizadorMs,
      });
      decision = clasificarRespuesta(enlace.url, respuesta, {
        texto: respuesta && !respuesta.error ? respuesta.texto : '',
        temporizadorMs,
        local,
      });
    }

    return unidad.enlaces.map((e) => resultadoDeEnlace(e, decision));
  };

  // Cola de trabajo: en hilos, como hace la importación, pero en tandas.
  let siguiente = 0;
  let cancelado = false;
  let unidadesHechas = 0;

  const lanzar = async () => {
    while (siguiente < trabajos.length) {
      if (senal && senal.cancelado) {
        cancelado = true;
        return;
      }
      const unidad = trabajos[siguiente++];
      const parciales = await pedir(unidad);
      resultados.push.apply(resultados, parciales);
      unidadesHechas++;
      if (typeof opciones.alAvanzar === 'function') {
        opciones.alAvanzar({
          hechos: unidadesHechas,
          total: trabajos.length,
          resueltos: resultados.length,
        });
      }
    }
  };

  const hilos = [];
  for (let i = 0; i < Math.min(concurrencia, trabajos.length); i++) hilos.push(lanzar());
  await Promise.all(hilos);

  return { resultados, cancelado, unidades: trabajos.length };
}

/* ------------------------------------------- Orígenes de red (permiso opcional) */

/*
 * Viven aquí (link-check.js va en cabeza) y no en enlaces.js: el bootstrap de
 * app.js calcula los orígenes dentro del gesto del clic para pedir el permiso
 * de red aunque enlaces.js todavía no haya cargado. Usan en tiempo de
 * ejecución `estado.urlsChromeCrudas` (app.js) y `esDominioLocal` (este mismo
 * fichero).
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
