/*
 * Gestión de extensiones de Bookmarks Dashboard (sección de la columna
 * lateral y modal de detalle).
 *
 * Script clásico DIFERIDO: se pide al tocar la sección Extensiones o al usar
 * sus botones (refrescar, buscador de la tienda, página chrome://extensions).
 * Usa helpers del núcleo que viven en app.js (apiPermisosDisponible,
 * comoPromesa, pedir/tiene/quitarPermisosOpcionales, abrirEnChrome,
 * cablearDialogo...). El permiso "management" sigue siendo opcional.
 */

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
  cablearDialogo(modal, {
    alCerrar: cerrarDetalleExtension,
    cerrarIds: ['ext-modal-cerrar'],
    estaAbierto: () => !!modal && !modal.classList.contains('is-hidden'),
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

  estadoExtensiones.permiso = await tienePermisosOpcionales({
    permissions: [PERMISO_GESTION],
  });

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

  const concedido = await pedirPermisosOpcionales({
    permissions: [PERMISO_GESTION],
  });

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

/** Estado del modal de detalle de extensión (lo usa el helper de diálogos). */
const estadoExtModal = { abierto: false, focoOrigen: null };

/** Abre el modal con el detalle de una extensión. */
function abrirDetalleExtension(id) {
  const ext = estadoExtensiones.lista.find((e) => e.id === id);
  if (!ext) return;

  estadoExtensiones.seleccionada = ext;
  pintarDetalleExtension(ext);

  abrirDialogo(
    document.getElementById('ext-modal'),
    estadoExtModal,
    document.getElementById('ext-modal-cerrar')
  );

  cargarAvisosPermiso(ext);
}

/** Cierra el modal de detalle. */
function cerrarDetalleExtension() {
  estadoExtensiones.seleccionada = null;

  const cuerpo = document.getElementById('ext-modal-body');
  if (cuerpo) cuerpo.replaceChildren();
  const acciones = document.getElementById('ext-modal-acciones');
  if (acciones) acciones.replaceChildren();

  // El botón de cerrar acaba de desaparecer: el foco vuelve a la ficha.
  cerrarDialogo(document.getElementById('ext-modal'), estadoExtModal);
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
