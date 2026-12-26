/*
 * Motor de comprobación de enlaces de Bookmarks Dashboard.
 *
 * Script clásico DIFERIDO: no se carga al abrir la pestaña; lo trae
 * app.js en idle o al primer uso (programarCargaDiferida / botones de
 * salud). Aquí viven el estado de la comprobación, el permiso de red,
 * el ejecutor con su cola, el explorador de problemas y el borrado de
 * resultados (con su entrada en la papelera). Usa en tiempo de ejecución
 * los globales de app.js y de link-check.js (cargado en cabeza).
 */

/** Los resultados duran 7 días; después se vuelven a pedir. */
/** Número con separador de miles, para leerlo de un vistazo. */
function formatearCantidad(n) {
  return Number(n || 0).toLocaleString('en-US');
}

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

/**
 * ¿El permiso de red está concedido?
 *
 * Si no hay ningún origen público que pedir devuelve false sin consultar ni
 * pedir nada (y sin tocar el comodín).
 */
async function comprobarPermisoDeRed() {
  if (!apiPermisosDisponible()) {
    estadoComprobacion.permisoRed = false;
    return false;
  }
  const origenes = origenesDeRed();
  if (origenes.length === 0) {
    estadoComprobacion.permisoRed = false;
    return false;
  }
  estadoComprobacion.permisoRed = await tienePermisosOpcionales({ origins: origenes });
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

  const origenes = origenesDeRed();
  if (origenes.length === 0) {
    // No hay ningún enlace público que comprobar: no se pide permiso de red.
    estadoComprobacion.aviso = null;
    return true;
  }

  // pedirPermisosOpcionales entra en la API de forma síncrona: el gesto del
  // clic sigue vivo aunque esta función sea async.
  const concedido = !!(await pedirPermisosOpcionales({ origins: origenes }));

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
        /*
         * No basta con mirar content-length (puede faltar con chunked o
         * mentir): leerTextoConTope corta en streaming al llegar al tope y
         * cancela el resto, así una página hostil no agota la memoria.
         */
        salida.texto = await leerTextoConTope(respuesta, COMPROBACION_TOPE_TEXTO);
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

/*
 * obtenerArbolDeMarcadores() vive en app.js (núcleo): la usan también
 * utilidades.js (script en cabeza), salud.js (duplicados) y el respaldo de
 * capturarSubarbol, que deben funcionar aunque este módulo no haya cargado.
 */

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

  /*
   * El permiso de red sólo hace falta si hay algún enlace público que
   * comprobar. Con la biblioteca de solo locales (o vacía) no se pide nada y
   * la pasada sigue: todo acabará como `red-local` / «no hay enlaces».
   */
  const necesitaRed = origenesDeRed().length > 0;
  if (necesitaRed && !estadoComprobacion.permisoRed) await comprobarPermisoDeRed();

  if (necesitaRed && !estadoComprobacion.permisoRed) {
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
    } else if (!estadoComprobacion.permisoRed && origenesDeRed().length > 0) {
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
  if (!estadoComprobacion.permisoRed && origenesDeRed().length > 0) {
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

  const marcaMotivo = crearElemento(
    'span',
    'imp-marca is-duplicado',
    etiquetaDeMotivo(resultado.motivo)
  );
  // La explicación del motivo (p. ej. por qué un 200 puede ser un vídeo
  // borrado) ya estaba en la tabla de motivos; se enseña como ayuda.
  const explicacion =
    typeof descripcionDeMotivo === 'function' ? descripcionDeMotivo(resultado.motivo) : '';
  if (explicacion) marcaMotivo.title = explicacion;
  fila.appendChild(marcaMotivo);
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
  estadoComprobacion.seleccion = new Set();
  estadoComprobacion.expandidos = new Set();

  const selector = document.getElementById('link-agrupar');
  if (selector) selector.value = estadoComprobacion.agrupar;

  estadoComprobacion.aviso = null;
  pintarCabeceraDelExploradorDeEnlaces();
  pintarExploradorDeEnlaces();
  pintarAccionDeBorrado();

  abrirDialogo(modal, estadoComprobacion, document.getElementById('link-modal-cerrar'));
}

function cerrarExploradorDeEnlaces() {
  const modal = document.getElementById('link-modal');
  if (!modal) return;

  estadoComprobacion.seleccion = new Set();
  estadoComprobacion.expandidos = new Set();

  cerrarDialogo(modal, estadoComprobacion);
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
  await cargarModuloPapelera();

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

  const quitadosRotos = descriptores.filter(
    (d) => d && d.parentId && idsBorrados.includes(String(d.id))
  );
  const idPapeleraRotos =
    typeof registrarPapeleraDeMarcadores === 'function'
      ? await registrarPapeleraDeMarcadores(quitadosRotos)
      : '';

  if (borrados > 0 && descriptores.length > 0) {
    ofrecerDeshacer(
      'Removed ' + formatearCantidad(borrados) + ' bookmark' + (borrados === 1 ? '' : 's') + '.',
      typeof accionDeshacerConPapelera === 'function' &&
      typeof registrarPapeleraDeMarcadores === 'function'
        ? accionDeshacerConPapelera(idPapeleraRotos, descriptores)
        : () => restaurarMarcadores(descriptores)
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
  cablearDialogo(modal, {
    alCerrar: cerrarExploradorDeEnlaces,
    cerrarIds: ['link-modal-cerrar', 'link-cancelar'],
    estaAbierto: () => !!modal && !modal.classList.contains('is-hidden'),
  });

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

  // Estado y resultados guardados: la pestaña nueva se recarga entera.
  comprobarPermisoDeRed()
    .then(recuperarComprobacionGuardada)
    .then(() => pintarEstadoDeLaComprobacion());
}

