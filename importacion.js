/*
 * Importación desde otros navegadores de Bookmarks Dashboard (UI).
 *
 * Script clásico DIFERIDO: se pide al usar la sección Other Browsers (primer
 * gesto o botones), desde la paleta o al pulsar el importador de Chrome. Usa
 * en tiempo de ejecución ayudante.js y papelera.js junto con los parsers de
 * bookmarks-import.js y los helpers de IndexedDB del núcleo (utilidades.js).
 * Aquí viven el estado del importador, la detección automática y el
 * explorador de fuentes.
 */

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
 * A partir de este tamaño el parseo va a un Web Worker. Por debajo el coste
 * de arrancar el worker supera al del parseo directo.
 */
const IMPORT_WORKER_UMBRAL_BYTES = 512 * 1024;
const IMPORT_WORKER_TIMEOUT_MS = 30000;
let workerImportacion = null;

/**
 * Parsea el texto en un Web Worker (importacion-worker.js). Devuelve
 * `{ arbol, formato }` o null si no hay Worker, si falla o si tarda más que
 * el tope: el llamador cae entonces al parseo síncrono.
 */
function parsearConWorkerImportacion(texto) {
  return new Promise((resolver) => {
    if (typeof Worker !== 'function') {
      resolver(null);
      return;
    }
    let terminado = false;
    let temporizador = null;
    const acabar = (valor) => {
      if (terminado) return;
      terminado = true;
      if (temporizador) clearTimeout(temporizador);
      if (workerImportacion) {
        workerImportacion.onmessage = null;
        workerImportacion.onerror = null;
      }
      resolver(valor || null);
    };
    try {
      if (!workerImportacion) {
        workerImportacion = new Worker('importacion-worker.js');
      }
      temporizador = setTimeout(() => acabar(null), IMPORT_WORKER_TIMEOUT_MS);
      if (temporizador && temporizador.unref) temporizador.unref();
      workerImportacion.onmessage = (e) => {
        const datos = e && e.data;
        acabar(datos && datos.ok ? datos.leido : null);
      };
      workerImportacion.onerror = () => {
        // Worker roto o script sin cargar: se descarta para que la próxima
        // importación grande cree uno nuevo; esta cae al parseo síncrono.
        try {
          workerImportacion.terminate();
        } catch (_) {
          // Ya terminado.
        }
        workerImportacion = null;
        acabar(null);
      };
      workerImportacion.postMessage({ texto });
    } catch (_) {
      if (workerImportacion) {
        try {
          workerImportacion.terminate();
        } catch (_) {
          // Ya terminado.
        }
        workerImportacion = null;
      }
      acabar(null);
    }
  });
}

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

  /*
   * Clasificación de cada enlace de la fuente abierta al abrir el explorador:
   * 'nuevo', 'duplicado-chrome', 'duplicado-fuente', 'muerto' o
   * 'no-importable'. Lo que no es 'nuevo' se excluye POR DEFECTO: marcar una
   * carpeta no lo selecciona, y el resumen y el plan lo vuelven a descartar
   * por si acaso. Se rehace en cada apertura (el catálogo de Chrome cambia).
   */
  clasificacion: new Map(),

  /*
   * Cuántos descendientes «contables» tiene cada carpeta para su casilla:
   * subcarpetas + enlaces nuevos. Con los excluidos fuera del denominador,
   * marcar una carpeta con duplicados o muertos dentro la deja marcada del
   * todo (todo lo importable está marcado), no a medias para siempre.
   */
  elegiblesPorNodo: new Map(),

  // URLs normalizadas que la última comprobación marcó como rotas (≤7 días).
  urlsMuertas: new Set(),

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
 * La caché de IndexedDB (IMPORT_BD_*, abrirBdImportacion, leer/escribir/
 * borrar/vaciarEnAlmacen) vive en utilidades.js, en el núcleo: también la usa
 * papelera.js sin cargar este módulo. Aquí se sigue usando en tiempo de
 * ejecución.
 */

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
  cablearDialogo(modal, {
    alCerrar: cerrarExploradorImportacion,
    cerrarIds: ['import-modal-cerrar', 'import-cancelar'],
    estaAbierto: () => !!modal && !modal.classList.contains('is-hidden'),
  });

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
  // ayudante.js puede no haber llegado aún (carga diferida en carrera con el
  // gesto): sin él no se marca despertada, que el siguiente gesto reintenta.
  if (typeof comprobarAyudante !== 'function') return;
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
    /*
     * Los textos grandes se parsean en un Web Worker para no congelar la
     * página (JSON.parse y los regex de HTML son síncronos y pesados). Si no
     * hay Worker, falla o tarda demasiado, se cae al parseo en el hilo
     * principal, que es el camino único para los ficheros pequeños.
     */
    let leido = null;
    if (texto.length > IMPORT_WORKER_UMBRAL_BYTES) {
      leido = await parsearConWorkerImportacion(texto);
    }
    if (!leido) leido = parseBookmarkConFormato(texto);
    const arbol = leido ? leido.arbol : null;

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
    if (arbol.truncado) {
      avisos.push({
        navegador: file.name,
        perfil: '',
        mensaje:
          'That file is too large to import whole; only its first part was loaded.',
      });
    }

    /*
     * El rótulo depende del FORMATO, no del nombre del fichero: una copia de
     * Firefox se llama "bookmarks-2026-04-10_846_<hash>=.jsonlz4" y a nadie le
     * sirve ese nombre; lo que importa es saber de qué navegador es.
     */
    const formato = leido.formato;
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

    // Cede el hilo entre fichero y fichero: si se sueltan varios a la vez, la
    // interfaz puede repintar en lugar de quedarse congelada hasta el final.
    await new Promise((resolver) => setTimeout(resolver, 0));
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

/*
 * Adaptador del explorador al molde común de diálogos: «abierto» es que haya
 * fuente activa (no hay un flag propio) y el foco de origen se comparte con
 * estadoImportacion para no duplicar el dato.
 */
const estadoExploradorImportacion = {
  get abierto() {
    return !!estadoImportacion.fuenteActiva;
  },
  set abierto(valor) {
    if (!valor) estadoImportacion.fuenteActiva = null;
  },
  focoOrigen: null,
};

/** Abre el explorador de una fuente. */
function abrirExploradorImportacion(fuente) {
  if (!fuente || !fuente.arbol) return;

  // Para devolver el foco al cerrar: quien abrió el modal fue una fila.
  estadoExploradorImportacion.focoOrigen = document.activeElement || null;
  estadoImportacion.focoOrigen = estadoExploradorImportacion.focoOrigen;

  estadoImportacion.fuenteActiva = fuente;
  estadoImportacion.seleccion = new Set();
  estadoImportacion.expandidos = new Set();
  // Recuentos y filas: son de esta fuente, se rehacen desde cero.
  estadoImportacion.marcadosPorNodo = new Map();
  estadoImportacion.filasImportacion = new Map();
  // Índice id -> nodo: permite subir por los ancestros sin recorrer el árbol.
  estadoImportacion.nodosPorId = indexarPorId(fuente.arbol);
  // Clasificación por defecto (duplicados y muertos conocidos: fuera).
  const clasificacion = clasificarNodosImportacion(fuente);
  estadoImportacion.clasificacion = clasificacion.mapa;
  estadoImportacion.elegiblesPorNodo = clasificacion.elegibles;
  estadoImportacion.urlsMuertas = clasificacion.muertos;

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

  abrirDialogo(
    document.getElementById('import-modal'),
    estadoExploradorImportacion,
    document.getElementById('import-modal-cerrar')
  );
}

/** Cierra el explorador. */
function cerrarExploradorImportacion() {
  estadoImportacion.seleccion = new Set();
  estadoImportacion.expandidos = new Set();
  estadoImportacion.marcadosPorNodo = new Map();
  estadoImportacion.filasImportacion = new Map();
  estadoImportacion.nodosPorId = new Map();
  estadoImportacion.clasificacion = new Map();
  estadoImportacion.elegiblesPorNodo = new Map();
  estadoImportacion.urlsMuertas = new Set();
  estadoImportacion.importando = false;

  /*
   * Al ocultar el modal, el elemento enfocado desaparece y el foco se cae al
   * <body>: quien navega con el teclado vuelve al principio de la página. Se
   * devuelve a la fila del navegador que abrió el explorador (lo hace el
   * helper, que también pone fuenteActiva a null vía el adaptador).
   */
  cerrarDialogo(document.getElementById('import-modal'), estadoExploradorImportacion);
  estadoImportacion.focoOrigen = null;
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
    // El tope de 50 es por tamaño del desplegable; si se corta, se dice.
    if (primeros.length > 50) {
      const mas = crearElemento(
        'option',
        null,
        '… and ' + (primeros.length - 50) + ' more folders (not listed)'
      );
      mas.value = '';
      mas.disabled = true;
      grupo.appendChild(mas);
    }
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

    /*
     * Marca según la clasificación al abrir: lo que lleva «is-duplicado»
     * (en Chrome, repetido en la fuente o muerto conocido) viene excluido
     * por defecto y marcar su carpeta no lo selecciona.
     */
    if (!esCarpeta && nodo.url) {
      if (!urlImportable(nodo.url)) {
        // javascript:, file:, ftp:... no se pueden crear en Chrome.
        fila.appendChild(
          crearElemento('span', 'imp-marca is-duplicado', 'unsupported')
        );
      } else {
        const clase =
          estadoImportacion.clasificacion &&
          estadoImportacion.clasificacion.get(nodo.id);
        const marcas = {
          'duplicado-chrome': 'in Chrome',
          'duplicado-fuente': 'repeated',
          muerto: 'not found',
        };
        if (clase && marcas[clase]) {
          fila.appendChild(crearElemento('span', 'imp-marca is-duplicado', marcas[clase]));
        } else if (clase === 'nuevo') {
          fila.appendChild(crearElemento('span', 'imp-marca is-nuevo', 'new'));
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

/**
 * URLs (normalizadas) que se sabe que ya no existen.
 *
 * No se comprueba nada en vivo al importar (sin red ni permiso nuevo de
 * golpe): se usa lo que la última comprobación de enlaces dejó —en memoria
 * si el motor está cargado, o en la copia guardada, que vale 7 días igual
 * que en el explorador de problemas— y solo con severidad `roto` (404, 410,
 * 451, contenido eliminado o no poder abrirlo). Un aviso (403, 5xx, tiempo
 * agotado) NO excluye: puede ser el sitio cerrando la puerta o un momento
 * malo, y el enlace puede existir perfectamente.
 */
function urlsMuertasConocidas() {
  const salida = new Set();
  const anadir = (resultados) => {
    (resultados || []).forEach((r) => {
      if (!r || r.severidad !== 'roto' || !r.url) return;
      const norm = normalizarUrl(r.url);
      if (norm) salida.add(norm);
    });
  };

  // En memoria, si el motor de enlaces ya se cargó en esta pestaña.
  try {
    if (
      typeof estadoComprobacion !== 'undefined' &&
      estadoComprobacion &&
      Array.isArray(estadoComprobacion.resultados) &&
      estadoComprobacion.resultados.length > 0 &&
      (!estadoComprobacion.momento ||
        Date.now() - estadoComprobacion.momento <= 7 * 24 * 60 * 60 * 1000)
    ) {
      anadir(estadoComprobacion.resultados);
    }
  } catch (_) {
    // Sin motor cargado: manda la copia guardada.
  }

  try {
    const bruto = localStorage.getItem(CLAVE_ALMACEN_COMPROBACION);
    if (!bruto) return salida;
    const guardado = JSON.parse(bruto);
    const momento = Number(guardado && guardado.momento) || 0;
    if (!momento || Date.now() - momento > 7 * 24 * 60 * 60 * 1000) return salida;
    const problemas =
      typeof sanearProblemasGuardados === 'function'
        ? sanearProblemasGuardados(guardado && guardado.problemas, 500)
        : guardado && guardado.problemas;
    anadir(problemas);
  } catch (_) {
    // Copia ilegible: sin muertos conocidos, como si nunca se comprobó.
  }
  return salida;
}

/**
 * Clasifica cada enlace de la fuente ANTES de pintar: qué entra por defecto
 * y qué se excluye (y por qué, para su marca en la fila).
 *
 * Orden de motivos: no importable → ya en Chrome → repetido en la fuente →
 * muerto conocido → nuevo. El primero que aparece en el árbol (en
 * profundidad) gana la repetición dentro de la fuente, igual que en el
 * plan. También cuenta los descendientes «contables» de cada carpeta
 * (subcarpetas + enlaces nuevos) para el estado de su casilla.
 */
function clasificarNodosImportacion(fuente) {
  const mapa = new Map();
  const elegibles = new Map();
  const muertos = urlsMuertasConocidas();
  const enChrome = catalogoUrlsChrome();
  const vistos = new Set();

  (function rec(nodos) {
    (nodos || []).forEach((nodo) => {
      if (!nodo) return;
      if (!nodo.url) {
        if (nodo.hijos && nodo.hijos.length) rec(nodo.hijos);
        return;
      }
      if (!urlImportable(nodo.url)) {
        mapa.set(nodo.id, 'no-importable');
        return;
      }
      const norm = normUrlDeNodo(nodo);
      if (enChrome.has(norm)) {
        mapa.set(nodo.id, 'duplicado-chrome');
        return;
      }
      if (vistos.has(norm)) {
        mapa.set(nodo.id, 'duplicado-fuente');
        return;
      }
      vistos.add(norm);
      mapa.set(nodo.id, muertos.has(norm) ? 'muerto' : 'nuevo');
    });
  })(fuente && fuente.arbol ? fuente.arbol.children : []);

  (function contar(nodo) {
    let total = 0;
    (nodo.hijos || []).forEach((hijo) => {
      if (!hijo) return;
      if (hijo.url) {
        if (mapa.get(hijo.id) === 'nuevo') total++;
      } else {
        total += 1 + contar(hijo);
      }
    });
    elegibles.set(nodo.id, total);
    return total;
  })(fuente.arbol);

  return { mapa, elegibles, muertos };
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

  let ids = [nodo.id].concat(idsDescendientes(nodo));

  /*
   * Al MARCAR, lo excluido por defecto ni se selecciona: duplicados (ya en
   * Chrome o repetidos en la fuente), muertos conocidos y no importables
   * quedan fuera aunque se marque la carpeta entera. Desmarcar, en cambio,
   * retira todo como siempre. Sin clasificación (árbol no abierto con
   * `abrirExploradorImportacion`), comportamiento de siempre.
   */
  if (marcado && estadoImportacion.clasificacion && estadoImportacion.clasificacion.size > 0) {
    const indice = estadoImportacion.nodosPorId;
    ids = ids.filter((id) => {
      const n = (indice && indice.get(id)) || (id === nodo.id ? nodo : null);
      if (!n || !n.url) return true;
      const clase = estadoImportacion.clasificacion.get(id);
      return !clase || clase === 'nuevo';
    });
  }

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
     * El recuento de cada carpeta del subárbol sube con los descendientes
     * que han cambiado DENTRO de ella (si sólo se ajustan el nodo y sus
     * ancestros, una subcarpeta marcada en bloque se queda a cero: su
     * casilla se pinta vacía y el plan la salta entera). Se recorre el
     * subárbol de abajo arriba contando cambios por rama —el mismo orden
     * de magnitud que `idsDescendientes`, ya pagado— y cada ancestro del
     * nodo recibe el total, como siempre. Al desmarcar, en negativo.
     */
    const signo = marcado ? 1 : -1;
    const cambiadosSet = new Set(cambiados);
    (function ajustarSubarbol(n) {
      let enDescendientes = 0;
      (n.hijos || []).forEach((hijo) => {
        enDescendientes += ajustarSubarbol(hijo);
      });
      if (enDescendientes !== 0) ajustarContador(n.id, enDescendientes * signo);
      return enDescendientes + (cambiadosSet.has(n.id) ? 1 : 0);
    })(nodo);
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

  /*
   * Con clasificación, el denominador son los descendientes contables
   * (subcarpetas + enlaces nuevos): una carpeta cuyos duplicados o muertos
   * vienen excluidos puede quedar «marcada del todo» al marcarla, porque
   * todo lo importable dentro está marcado. Sin nada importable dentro,
   * la casilla no se marca.
   */
  const elegibles = estadoImportacion.elegiblesPorNodo;
  if (elegibles && elegibles.has(nodo.id)) {
    const totalElegible = elegibles.get(nodo.id);
    if (totalElegible === 0) return 'nada';
    const marcadosElegibles = estadoImportacion.marcadosPorNodo.get(nodo.id) || 0;
    if (marcadosElegibles <= 0) return 'nada';
    if (marcadosElegibles >= totalElegible) return 'todo';
    return 'parte';
  }

  const total = totalDescendientesDe(nodo);
  if (total === 0) {
    return estadoImportacion.seleccion.has(nodo.id) ? 'todo' : 'nada';
  }

  const marcados = estadoImportacion.marcadosPorNodo.get(nodo.id) || 0;
  if (marcados <= 0) return 'nada';
  if (marcados >= total) return 'todo';
  return 'parte';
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
  const resumen = { seleccionadas: 0, nuevas: 0, duplicadas: 0, invalidas: 0, muertas: 0 };
  const fuente = estadoImportacion.fuenteActiva;
  if (!fuente || !fuente.arbol) return resumen;

  /*
   * El resumen cuenta el ALCANCE de lo marcado (el nodo o cualquier
   * ancestro marcado), no solo los ids en la selección: como lo excluido
   * por defecto ni se marca, sin alcance los descartes saldrían siempre a
   * cero y el pie no diría cuántos se van a saltar. Con clasificación se
   * lee el motivo de cada enlace; sin ella, se recalcula como siempre
   * (duplicados contra Chrome y dentro de la fuente, más los muertos).
   *
   * El catálogo de Chrome se CONSULTA, no se copia: antes se hacía
   * `new Set(catalogo)` en cada actualización del resumen, y con 10 000
   * marcadores en Chrome eso son 10 000 inserciones por cada clic en una
   * casilla.
   */
  const clasificacion = estadoImportacion.clasificacion;
  const conClasificacion = clasificacion && clasificacion.size > 0;
  const enChrome = conClasificacion ? null : catalogoUrlsChrome();
  const muertos =
    estadoImportacion.urlsMuertas && estadoImportacion.urlsMuertas.size > 0
      ? estadoImportacion.urlsMuertas
      : null;
  const vistos = new Set();

  (function rec(nodos, enAlcance) {
    (nodos || []).forEach((nodo) => {
      if (!nodo) return;
      const alcance = enAlcance || estadoImportacion.seleccion.has(nodo.id);

      /*
       * Carpeta = el nodo sin url, tenga o no hijos. Con el criterio anterior
       * una carpeta vacía se colaba como un marcador y acababa contando entre
       * las descartadas del resumen.
       */
      if (!nodo.url) {
        if (nodo.hijos && nodo.hijos.length) rec(nodo.hijos, alcance);
        return;
      }

      if (!alcance) return;
      resumen.seleccionadas++;

      if (conClasificacion) {
        const clase = clasificacion.get(nodo.id);
        if (clase === 'nuevo') resumen.nuevas++;
        else if (clase === 'muerto') resumen.muertas++;
        else if (clase === 'no-importable') resumen.invalidas++;
        else if (clase === 'duplicado-chrome' || clase === 'duplicado-fuente') {
          resumen.duplicadas++;
        } else {
          resumen.nuevas++;
        }
        return;
      }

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
      if (muertos && muertos.has(norm)) {
        resumen.muertas++;
        return;
      }
      resumen.nuevas++;
    });
  })(fuente.arbol.children, false);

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
    if (resumen.muertas > 0) {
      cont.appendChild(
        document.createTextNode(' · ' + resumen.muertas + ' not found')
      );
    }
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
function planDeImportacion(nodos, existentes, muertos) {
  const plan = { marcadores: [], carpetas: [] };
  const urlsMuertas =
    muertos instanceof Set
      ? muertos
      : estadoImportacion.urlsMuertas && estadoImportacion.urlsMuertas.size > 0
        ? estadoImportacion.urlsMuertas
        : null;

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

        // Si dentro no va a entrar nada (todo duplicado, muerto o no
        // importable), la carpeta sobra: no se crea.
        if (sub.marcadores.length === 0 && sub.carpetas.length === 0) return;

        destino.carpetas.push(sub);
        return;
      }

      if (!marcado) return;
      if (!urlImportable(nodo.url)) return;

      const norm = normUrlDeNodo(nodo);
      if (existentes.has(norm)) return; // ya existe: se descarta

      existentes.add(norm);
      // Muerto conocido: tampoco entra, aunque alguien lo marcara a mano.
      if (urlsMuertas && urlsMuertas.has(norm)) return;
      destino.marcadores.push({ url: nodo.url, titulo: nodo.title || norm });
    });
  })(nodos, plan);

  return plan;
}

/*
 * Tope GLOBAL de creaciones en vuelo (marcadores y carpetas): antes las
 * carpetas hermanas iban en paralelo y cada una lanzaba su propia tanda de 8,
 * así que el tope real era 8 × nº de carpetas hermanas.
 */
let creacionesEnVuelo = 0;
const colaDeCreaciones = [];

function conLimiteDeCreacion(tarea) {
  return new Promise((resolver) => {
    const lanzar = () => {
      creacionesEnVuelo++;
      Promise.resolve()
        .then(tarea)
        .then(
          (valor) => resolver({ ok: true, valor }),
          () => resolver({ ok: false, valor: null })
        )
        .finally(() => {
          creacionesEnVuelo = Math.max(0, creacionesEnVuelo - 1);
          const siguiente = colaDeCreaciones.shift();
          if (siguiente) siguiente();
        });
    };
    if (creacionesEnVuelo < TOPE_CREACION_PARALELA) lanzar();
    else colaDeCreaciones.push(lanzar);
  });
}

/** Crea un marcador y devuelve si ha funcionado. */
function crearMarcador(marcador, parentId) {
  return conLimiteDeCreacion(() =>
    comoPromesa(() =>
      chrome.bookmarks.create({
        parentId,
        title: marcador.titulo,
        url: marcador.url,
      })
    )
  ).then((resultado) => resultado.ok);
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

  // Las carpetas hermanas se crean en paralelo, pero cada creación pasa por
  // el tope GLOBAL de 8 en vuelo (marcadores y carpetas comparten el cupo).
  await Promise.all(
    plan.carpetas.map(async (sub) => {
      const resultado = await conLimiteDeCreacion(() =>
        comoPromesa(() =>
          chrome.bookmarks.create({ parentId, title: sub.titulo })
        )
      );
      if (!resultado.ok || !resultado.valor) {
        contador.fallos++;
        return;
      }
      await ejecutarPlan(sub, resultado.valor.id, setTexto, contador);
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
 * lo que se acaba de crear). Y los muertos conocidos, una tercera: el plan
 * los salta igual que un duplicado.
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

  const contador = { creadas: 0, fallos: 0 };
  let carpeta = null;

  try {
    const existentes = new Set(catalogoUrlsChrome());
    const plan = planDeImportacion(fuente.arbol.children, existentes);
    carpeta = await chrome.bookmarks.create({
      parentId: destinoId,
      title: 'Imported from ' + (fuente.navegador || 'other browser'),
    });
    await ejecutarPlan(plan, carpeta.id, setTexto, contador);
  } catch (_) {
    contador.fallos++;
  } finally {
    // Pase lo que pase, los eventos vuelven a escucharse y el botón se libera.
    estadoImportacion.importando = false;
    importandoPropio = false;
    programarRefresco();
  }

  const creadas = contador.creadas;
  const fallos = contador.fallos;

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
        : 'Nothing was imported: everything selected was already in Chrome, repeated, or no longer exists.'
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
 * La comprobación de enlaces vive en enlaces.js (motor) y link-check.js
 * (lógica pura); la clave de su copia guardada, CLAVE_ALMACEN_COMPROBACION,
 * se define en link-check.js, que va en cabeza siempre. Aquí sólo se lee
 * (urlsMuertasConocidas), sin depender del orden de los diferidos.
 */
