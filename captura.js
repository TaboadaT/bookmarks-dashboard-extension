/*
 * Captura rápida: guardar pestañas abiertas, pegar un enlace, archivar en
 * Wayback y activar el menú contextual.
 *
 * Script clásico DIFERIDO: lo trae app.js en idle o al primer uso
 * (initCapturaBootstrap / cargarModuloCaptura). Usa en tiempo de ejecución
 * globales del núcleo (estado, nivel, anunciar, ofrecerDeshacer,
 * pedirPermisosOpcionales, …).
 */

/* ---------------------------------------------------------- Captura rápida */

/** Carpeta destino por defecto: la recordada del importador o la segunda raíz. */
function destinoPorDefectoParaCaptura() {
  const lista =
    (typeof estado !== 'undefined' && estado && estado.foldersList) || [];
  const recordado =
    typeof estadoImportacion !== 'undefined' && estadoImportacion
      ? estadoImportacion.destinoId
      : null;
  if (recordado && lista.some((c) => String(c.id) === String(recordado))) {
    return recordado;
  }
  const raices = lista.filter((c) => c.padreId === null || c.padreId === undefined);
  const elegida = raices[1] || raices[0] || lista[0];
  return elegida ? elegida.id : null;
}

/**
 * Guarda las pestañas abiertas (http/https nuevas) en una carpeta nueva.
 *
 * El permiso `tabs` es OPCIONAL y se pide aquí, con el gesto (el clic en la
 * paleta): sin él no se lee ninguna pestaña. Se descartan las que no son
 * http/https, las que ya están en Chrome y las repetidas entre ellas.
 * Deshacer retira la carpeta creada entera.
 */
async function guardarPestanasAbiertas(permisoConcedido) {
  if (typeof apiDisponible === 'function' && !apiDisponible()) {
    anunciar('copiar-live', 'Tabs are not available here');
    return false;
  }
  if (
    typeof chrome === 'undefined' ||
    !chrome.permissions ||
    typeof chrome.permissions.request !== 'function' ||
    !chrome.tabs ||
    typeof chrome.tabs.query !== 'function'
  ) {
    anunciar('copiar-live', 'Tabs permission is not available in this browser');
    return false;
  }

  // El helper solicita el permiso de forma síncrona (gesto del clic vivo),
  // salvo que el bootstrap ya lo pidiera en el gesto y lo pase concedido.
  let concedido = permisoConcedido === true;
  if (!concedido) concedido = await pedirPermisosOpcionales({ permissions: ['tabs'] });
  if (!concedido) {
    anunciar('copiar-live', 'Tabs permission was not granted');
    return false;
  }

  let pestanas = [];
  try {
    pestanas = await comoPromesa(() => chrome.tabs.query({}));
  } catch (_) {
    anunciar('copiar-live', 'Could not read the open tabs');
    return false;
  }

  const enChrome = catalogoUrlsChrome();
  const vistos = new Set();
  const aGuardar = [];
  (pestanas || []).forEach((t) => {
    const url = t && t.url ? String(t.url) : '';
    if (!/^https?:\/\//i.test(url)) return;
    const norm = normalizarUrl(url);
    if (!norm || enChrome.has(norm) || vistos.has(norm)) return;
    vistos.add(norm);
    aGuardar.push({ url, titulo: t.title || url });
  });

  if (aGuardar.length === 0) {
    anunciar('copiar-live', 'No new tabs to save');
    return false;
  }

  const destinoId = destinoPorDefectoParaCaptura();
  if (!destinoId) {
    anunciar('copiar-live', 'No folder to save into');
    return false;
  }

  let carpeta = null;
  try {
    carpeta = await comoPromesa(() =>
      chrome.bookmarks.create({ parentId: destinoId, title: 'Tabs saved ' + fechaDeHoy() })
    );
  } catch (_) {
    anunciar('copiar-live', 'Could not create the folder');
    return false;
  }

  let creadas = 0;
  for (let i = 0; i < aGuardar.length; i += 8) {
    const tanda = aGuardar.slice(i, i + 8);
    const salidas = await Promise.all(
      tanda.map(
        (m) =>
          new Promise((resolver) => {
            try {
              Promise.resolve(
                comoPromesa(() =>
                  chrome.bookmarks.create({ parentId: carpeta.id, title: m.titulo, url: m.url })
                )
              ).then(
                () => resolver(true),
                () => resolver(false)
              );
            } catch (_) {
              resolver(false);
            }
          })
      )
    );
    salidas.forEach((ok) => {
      if (ok) creadas++;
    });
  }

  if (creadas === 0) {
    // Sin ningún alta buena, la carpeta recién creada no se queda vacía.
    try {
      await comoPromesa(() => chrome.bookmarks.removeTree(carpeta.id));
    } catch (_) {
      // Ya no está; no hay nada que retirar.
    }
  }

  if (typeof refrescarVistaActual === 'function') refrescarVistaActual();
  if (creadas > 0 && typeof ofrecerDeshacer === 'function') {
    ofrecerDeshacer(
      'Saved ' + creadas + ' tab' + (creadas === 1 ? '' : 's') + ' in “' + (carpeta.title || '') + '”.',
      async () => {
        try {
          await comoPromesa(() => chrome.bookmarks.removeTree(carpeta.id));
        } catch (_) {
          // La carpeta ya no está; no hay nada que retirar.
        }
        if (typeof refrescarVistaActual === 'function') refrescarVistaActual();
      }
    );
  } else {
    anunciar('copiar-live', creadas > 0 ? 'Saved ' + creadas + ' tabs' : 'Nothing was saved');
  }
  return creadas > 0;
}

/**
 * Pegar un enlace: Ctrl+V fuera de un campo guarda ese enlace en la carpeta
 * actual. Una sola URL http/https, sin espacios; si ya está en Chrome se
 * dice y no se crea otro. Deshacer retira el recién creado.
 */
async function pegarEnlaceDelPortapapeles(e) {
  try {
    if (!e || e.defaultPrevented) return false;
    // Misma regla que el resto de atajos: dentro de un campo manda el pegado
    // normal (esCampoEditable vive en el núcleo).
    if (esCampoEditable(e.target)) return false;
    const texto =
      e.clipboardData && typeof e.clipboardData.getData === 'function'
        ? String(e.clipboardData.getData('text') || '').trim()
        : '';
    if (!texto || /\s/.test(texto) || !/^https?:\/\//i.test(texto)) return false;

    let urlObj = null;
    try {
      urlObj = new URL(texto);
    } catch (_) {
      return false;
    }

    if (catalogoUrlsChrome().has(normalizarUrl(texto))) {
      anunciar('copiar-live', 'That link is already bookmarked');
      return false;
    }

    const destinoId =
      typeof nivel !== 'undefined' && nivel && nivel.tipo === 'carpeta' && nivel.folderId
        ? nivel.folderId
        : destinoPorDefectoParaCaptura();
    if (!destinoId) return false;
    if (typeof apiDisponible === 'function' && !apiDisponible()) return false;

    const creado = await comoPromesa(() =>
      chrome.bookmarks.create({
        parentId: String(destinoId),
        title: urlObj.hostname.replace(/^www\./, '') || texto,
        url: texto,
      })
    );
    if (typeof refrescarVistaActual === 'function') refrescarVistaActual();
    if (creado && creado.id && typeof ofrecerDeshacer === 'function') {
      const idCreado = creado.id;
      ofrecerDeshacer('Bookmark saved.', async () => {
        try {
          await comoPromesa(() => chrome.bookmarks.remove(idCreado));
        } catch (_) {
          // Ya no está; no hay nada que retirar.
        }
        if (typeof refrescarVistaActual === 'function') refrescarVistaActual();
      });
    }
    return true;
  } catch (_) {
    return false;
  }
}

function initPegadoDeEnlaces() {
  document.addEventListener('paste', (e) => {
    void pegarEnlaceDelPortapapeles(e);
  });
}


/* ------------------------------------------------------------ Wayback */

/*
 * Guardar copias en la Wayback Machine (web.archive.org/save): un GET que
 * dispara la captura. El permiso de host se pide con el gesto del primer
 * uso, como el del comprobador. Qué se archivó (y cuándo) queda en una
 * clave propia —un dato del sistema, no una nota del usuario— para no
 * volver a archivar lo mismo.
 */
const CLAVE_WAYBACK = 'waybackArchivados';
const WAYBACK_MAX = 2000;
const WAYBACK_MAX_LOTE = 50;

function leerMapaWayback() {
  try {
    const dato = JSON.parse(localStorage.getItem(CLAVE_WAYBACK) || '{}');
    if (dato && typeof dato === 'object' && !Array.isArray(dato)) return dato;
  } catch (_) {
    // Mapa ilegible: se empieza de cero.
  }
  return {};
}

function guardarMapaWayback(mapa) {
  try {
    const claves = Object.keys(mapa);
    if (claves.length > WAYBACK_MAX) {
      claves.sort((a, b) => (mapa[a] || 0) - (mapa[b] || 0));
      claves.slice(0, claves.length - WAYBACK_MAX).forEach((k) => delete mapa[k]);
    }
    localStorage.setItem(CLAVE_WAYBACK, JSON.stringify(mapa));
  } catch (_) {
    // Sin almacenamiento, la marca vale sólo para esta pestaña.
  }
}

/** Pide el acceso a web.archive.org; la llamada sale sincrónica del gesto. */
function pedirPermisoWayback() {
  return pedirPermisosOpcionales({ origins: ['https://web.archive.org/*'] });
}

async function guardarUrlsEnWayback(urls, opciones) {
  const conPermiso =
    opciones && opciones.permisoConcedido ? true : await pedirPermisoWayback();
  const unicas = [];
  const vistas = new Set();
  (urls || []).forEach((u) => {
    const url = String(u || '');
    if (!/^https?:\/\//i.test(url)) return;
    const norm = normalizarUrl(url);
    if (vistas.has(norm)) return;
    vistas.add(norm);
    if (unicas.length < WAYBACK_MAX_LOTE) unicas.push(url);
  });

  if (unicas.length === 0) {
    anunciar('copiar-live', 'Nothing to archive');
    return 0;
  }
  if (!conPermiso) {
    anunciar('copiar-live', 'Web archive access was not granted');
    return 0;
  }

  const mapa = leerMapaWayback();
  let archivadas = 0;
  let yaEstaban = 0;

  for (const url of unicas) {
    const clave = normalizarUrl(url);
    if (mapa[clave]) {
      yaEstaban++;
      continue;
    }
    let senalWayback = undefined;
    let temporizadorWayback = null;
    if (typeof AbortController === 'function') {
      const controlWayback = new AbortController();
      senalWayback = controlWayback.signal;
      temporizadorWayback = setTimeout(() => {
        try {
          controlWayback.abort();
        } catch (_) {
          // Ya terminada: no pasa nada.
        }
      }, 15000);
      if (temporizadorWayback && temporizadorWayback.unref) temporizadorWayback.unref();
    }
    try {
      // encodeURIComponent, no encodeURI: la query de la URL guardada
      // (?a=1&b=2) no debe pasar a ser la query del endpoint save/.
      const r = await fetch('https://web.archive.org/save/' + encodeURIComponent(url), {
        method: 'GET',
        credentials: 'omit',
        redirect: 'follow',
        // No se manda el origen chrome-extension:// de la extensión.
        referrerPolicy: 'no-referrer',
        signal: senalWayback,
      });
      const final = String((r && r.url) || '');
      /*
       * Solo cuenta como archivado si la respuesta viene de web.archive.org:
       * antes bastaba con r.ok, así que un redirect que acabara en otro sitio
       * con un 200 se daba por archivado.
       */
      let deWayback = false;
      if (final) {
        try {
          deWayback = new URL(final).hostname === 'web.archive.org';
        } catch (_) {
          deWayback = false;
        }
      }
      if (r && (deWayback || /web\.archive\.org\/web\//.test(final))) {
        mapa[clave] = Date.now();
        guardarMapaWayback(mapa);
        archivadas++;
      }
    } catch (_) {
      // Uno que falla (o que agota el tiempo) no tumba el lote.
    } finally {
      if (temporizadorWayback) clearTimeout(temporizadorWayback);
    }
  }

  anunciar(
    'copiar-live',
    archivadas > 0
      ? 'Archived ' + archivadas + ' on Wayback' +
          (yaEstaban > 0 ? ' · ' + yaEstaban + ' already archived' : '')
      : yaEstaban > 0
        ? 'Already archived'
        : 'Nothing was archived'
  );
  return archivadas;
}

/**
 * Archiva los marcadores seleccionados en la barra de selección.
 *
 * `permisoConcedido` llega a true cuando el bootstrap de app.js ya pidió el
 * permiso dentro del gesto (captura.js aún no había cargado); en ese caso no
 * se vuelve a pedir, porque el .then de la carga ya no tiene gesto.
 */
function archivarSeleccionEnWayback(permisoConcedido) {
  const urls =
    typeof estadoSeleccion !== 'undefined' && estadoSeleccion && estadoSeleccion.marcadores
      ? Array.from(estadoSeleccion.marcadores.values())
          .map((m) => m && m.url)
          .filter(Boolean)
      : [];
  if (urls.length === 0) {
    anunciar('copiar-live', 'Select bookmarks first');
    return false;
  }
  if (permisoConcedido === true) {
    void guardarUrlsEnWayback(urls, { permisoConcedido: true });
    return true;
  }
  // El permiso se pide sincrónicamente desde este gesto (ver pedirPermisoWayback).
  const promesaPermiso = pedirPermisoWayback();
  void promesaPermiso.then((concedido) => {
    if (concedido) void guardarUrlsEnWayback(urls, { permisoConcedido: true });
  });
  return true;
}


/* ------------------------------------------------------- Menú contextual */

/*
 * Los ítems del botón derecho tienen un único dueño: background.js (el
 * service worker los crea al arrancar con permiso y al recibir el mensaje
 * «recrear-menus»). Aquí sólo se pide el permiso y se le avisa; antes la
 * definición estaba duplicada en los dos ficheros.
 */
async function habilitarMenuContextual(permisoConcedido) {
  if (
    typeof chrome === 'undefined' ||
    !chrome.permissions ||
    typeof chrome.permissions.request !== 'function'
  ) {
    anunciar('copiar-live', 'Context menu is not available in this browser');
    return false;
  }
  // Si el bootstrap ya pidió el permiso en el gesto, no se vuelve a pedir.
  let concedido = permisoConcedido === true;
  if (!concedido) concedido = await pedirPermisosOpcionales({ permissions: ['contextMenus'] });
  if (!concedido) {
    anunciar('copiar-live', 'Context menu permission was not granted');
    return false;
  }
  try {
    if (chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
      chrome.runtime.sendMessage({ cmd: 'recrear-menus' }, () => {
        // Leer lastError evita el aviso de «Unchecked runtime.lastError» si
        // el service worker aún no está escuchando.
        void (chrome.runtime && chrome.runtime.lastError);
      });
    }
  } catch (_) {
    // Sin mensajería (contextos de prueba), el permiso ya quedó concedido.
  }
  anunciar('copiar-live', 'Right-click menu enabled');
  return true;
}

