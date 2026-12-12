/*
 * Exportación, búsquedas guardadas, títulos vacíos y colores de carpeta.
 *
 * Script clásico compartido (en cabeza, como deshacer.js): se usa al pintar
 * tarjetas (colores), así que va ANTES que app.js como <script> fijo, no
 * diferido. Su estado (coloresCarpetas) vive aquí y el resto de la
 * aplicación lo usa en tiempo de ejecución.
 */

/*
 * La función de notas y etiquetas se retiró: su clave localStorage se borra
 * al cargar para que no quede ocupando espacio sin uso.
 */
try {
  localStorage.removeItem('notasMarcadores');
} catch (_) {
  // Sin almacenamiento no hay nada que purgar.
}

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

/** Fila de exportación: título, URL y carpeta. */
function filaDeExportacion(bm, folder) {
  return {
    title: (bm && bm.title) || '',
    url: (bm && bm.url) || '',
    folder: folder || '',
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
  const escapar = (valor) => {
    const texto = String(valor === undefined || valor === null ? '' : valor);
    /*
     * Inyección de fórmulas: una celda que empieza por =, +, -, @ (o con
     * tabuladores delante) se ejecuta como fórmula al abrir el CSV en una
     * hoja de cálculo. Un título importado de un HTML ajeno puede traerla.
     * El prefijo ' la muestra como texto sin alterar el resto.
     */
    const seguro = /^[=+\-@\t\r]/.test(texto) ? "'" + texto : texto;
    return '"' + seguro.replace(/"/g, '""') + '"';
  };

  const lineas = ['"title","url","folder"'];
  (filas || []).forEach((f) => {
    lineas.push(
      [
        escapar(f.title),
        escapar(f.url),
        escapar(f.folder),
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
      return '- [' + escaparTitulo(f.title || f.url) + '](' + url + ')' +
        (f.folder ? ' — ' + f.folder : '');
    })
    .join('\n');
}

/*
 * Exportación HTML (formato Netscape): la que cualquier navegador sabe
 * importar, con la jerarquía de carpetas. Es de la biblioteca ENTERA (el
 * árbol), no de la vista: un HTML de la vista pelaría las carpetas.
 */
function escaparHtmlExport(texto) {
  return String(texto === undefined || texto === null ? '' : texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function exportarAHTML(arbol) {
  const fecha = (ms) => {
    const s = Math.floor(Number(ms) / 1000);
    return Number.isFinite(s) && s > 0 ? ' ADD_DATE="' + s + '"' : '';
  };
  const lineas = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks Dashboard export</TITLE>',
    '<H1>Bookmarks Dashboard export</H1>',
    '<DL><p>',
  ];
  (function rec(nodos) {
    (nodos || []).forEach((nodo) => {
      if (!nodo) return;
      if (nodo.url) {
        lineas.push(
          '    <DT><A HREF="' + escaparHtmlExport(nodo.url) + '"' + fecha(nodo.dateAdded) + '>' +
            escaparHtmlExport(nodo.title || nodo.url) + '</A>'
        );
      } else {
        lineas.push(
          '    <DT><H3' + fecha(nodo.dateAdded) + '>' +
            escaparHtmlExport(nodo.title || '(untitled folder)') + '</H3>'
        );
        lineas.push('    <DL><p>');
        rec(nodo.children);
        lineas.push('    </DL><p>');
      }
    });
  })(arbol);
  lineas.push('</DL><p>');
  return lineas.join('\n');
}

/** Árbol mínimo para JSON: sin ids de Chrome (no son portables). */
function arbolAJSON(nodos) {
  return (nodos || [])
    .filter((n) => n)
    .map((nodo) => {
      const salida = { title: nodo.title || '' };
      if (nodo.url) {
        salida.url = nodo.url;
        if (Number(nodo.dateAdded) > 0) salida.dateAdded = nodo.dateAdded;
      } else {
        salida.children = arbolAJSON(nodo.children);
      }
      return salida;
    });
}

function exportarAJSON(arbol) {
  return JSON.stringify(arbolAJSON(arbol), null, 2);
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
  // HTML y JSON son de la biblioteca entera (con carpetas), no de la vista.
  if (formato === 'html' || formato === 'json') {
    const arbol = await obtenerArbolDeMarcadores({ cache: true });
    const raices =
      arbol && arbol[0] && arbol[0].children ? arbol[0].children : arbol;
    if (!raices || raices.length === 0) {
      anunciar('copiar-live', 'Nothing to export');
      return false;
    }
    const total = arbol && arbol[0] ? marcadoresDelArbol(arbol[0]).length : 0;
    const texto = formato === 'html' ? exportarAHTML(raices) : exportarAJSON(raices);
    const ok = descargarArchivo(
      'bookmarks-' + fechaDeHoy() + (formato === 'html' ? '.html' : '.json'),
      texto,
      formato === 'html' ? 'text/html;charset=utf-8' : 'application/json;charset=utf-8'
    );
    anunciar('copiar-live', ok ? total + ' bookmarks exported' : 'Could not export');
    return ok;
  }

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
  if (typeof programarSyncAjustes === 'function') programarSyncAjustes();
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
async function guardarPestanasAbiertas() {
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

  const concedido = await new Promise((resolver) => {
    try {
      const r = chrome.permissions.request({ permissions: ['tabs'] }, (ok) =>
        resolver(!!ok)
      );
      if (r && typeof r.then === 'function') {
        r.then((ok) => resolver(!!ok), () => resolver(false));
      }
    } catch (_) {
      resolver(false);
    }
  });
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

/** ¿El evento nació dentro de un campo editable? (ahí manda el pegado normal) */
function esDestinoEditable(nodo) {
  let actual = nodo;
  while (actual) {
    const tag = actual.tagName ? String(actual.tagName).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (actual.isContentEditable) return true;
    actual = actual.parentNode;
  }
  return false;
}

/**
 * Pegar un enlace: Ctrl+V fuera de un campo guarda ese enlace en la carpeta
 * actual. Una sola URL http/https, sin espacios; si ya está en Chrome se
 * dice y no se crea otro. Deshacer retira el recién creado.
 */
async function pegarEnlaceDelPortapapeles(e) {
  try {
    if (!e || e.defaultPrevented) return false;
    if (esDestinoEditable(e.target)) return false;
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

/* ------------------------------------------------------------ Enfoque local */

const CLAVE_FOCO_DIA = 'focoDia';
const POMODORO_FOCO_S = 25 * 60;
const POMODORO_DESCANSO_S = 5 * 60;

const estadoPomodoro = {
  fase: 'foco',
  restante: POMODORO_FOCO_S,
  corriendo: false,
  finEn: 0,
  intervalo: null,
};

function saludoSegunHora(hora) {
  if (hora < 6) return 'Good night';
  if (hora < 13) return 'Good morning';
  if (hora < 21) return 'Good afternoon';
  return 'Good evening';
}

function actualizarReloj() {
  const hora = document.getElementById('reloj-hora');
  const saludo = document.getElementById('reloj-saludo');
  const ahora = new Date();
  if (hora) {
    hora.textContent = ahora.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (saludo) saludo.textContent = saludoSegunHora(ahora.getHours());
}

function leerFocoDia() {
  try {
    const dato = JSON.parse(localStorage.getItem(CLAVE_FOCO_DIA) || 'null');
    if (dato && dato.fecha === fechaDeHoy() && typeof dato.texto === 'string') {
      return dato.texto;
    }
  } catch (_) {
    // Sin foco guardado se empieza en blanco.
  }
  return '';
}

function guardarFocoDia(texto) {
  try {
    localStorage.setItem(
      CLAVE_FOCO_DIA,
      JSON.stringify({ texto: String(texto || '').slice(0, 120), fecha: fechaDeHoy() })
    );
  } catch (_) {
    // Sin almacenamiento el foco vale sólo para esta pestaña.
  }
}

function pintarPomodoro() {
  const tiempo = document.getElementById('pomodoro-tiempo');
  const fase = document.getElementById('pomodoro-fase');
  const iniciar = document.getElementById('pomodoro-iniciar');
  const pausar = document.getElementById('pomodoro-pausar');
  if (tiempo) {
    const s = Math.max(0, Math.floor(estadoPomodoro.restante));
    tiempo.textContent =
      String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  if (fase) fase.textContent = estadoPomodoro.fase === 'foco' ? 'Focus' : 'Break';
  if (iniciar) iniciar.classList.toggle('is-hidden', estadoPomodoro.corriendo);
  if (pausar) pausar.classList.toggle('is-hidden', !estadoPomodoro.corriendo);
}

function detenerPomodoro() {
  if (estadoPomodoro.intervalo) clearInterval(estadoPomodoro.intervalo);
  estadoPomodoro.intervalo = null;
  estadoPomodoro.corriendo = false;
}

function terminarFasePomodoro() {
  detenerPomodoro();
  estadoPomodoro.fase = estadoPomodoro.fase === 'foco' ? 'descanso' : 'foco';
  estadoPomodoro.restante =
    estadoPomodoro.fase === 'foco' ? POMODORO_FOCO_S : POMODORO_DESCANSO_S;
  pintarPomodoro();
  anunciar(
    'copiar-live',
    estadoPomodoro.fase === 'descanso' ? 'Focus done. Take a break.' : 'Break over. Back to focus.'
  );
}

function tickPomodoro() {
  if (!estadoPomodoro.corriendo) return;
  estadoPomodoro.restante = Math.ceil((estadoPomodoro.finEn - Date.now()) / 1000);
  if (estadoPomodoro.restante <= 0) {
    terminarFasePomodoro();
    return;
  }
  pintarPomodoro();
}

function alternarPomodoro() {
  if (estadoPomodoro.corriendo) {
    estadoPomodoro.restante = Math.max(
      0,
      Math.ceil((estadoPomodoro.finEn - Date.now()) / 1000)
    );
    detenerPomodoro();
    pintarPomodoro();
    return;
  }
  if (estadoPomodoro.restante <= 0) {
    estadoPomodoro.restante =
      estadoPomodoro.fase === 'foco' ? POMODORO_FOCO_S : POMODORO_DESCANSO_S;
  }
  estadoPomodoro.finEn = Date.now() + estadoPomodoro.restante * 1000;
  estadoPomodoro.corriendo = true;
  estadoPomodoro.intervalo = setInterval(tickPomodoro, 250);
  if (estadoPomodoro.intervalo && estadoPomodoro.intervalo.unref) {
    estadoPomodoro.intervalo.unref();
  }
  pintarPomodoro();
}

function reiniciarPomodoro() {
  detenerPomodoro();
  estadoPomodoro.fase = 'foco';
  estadoPomodoro.restante = POMODORO_FOCO_S;
  pintarPomodoro();
}

function initEnfoque() {
  const foco = document.getElementById('foco-dia');
  if (foco) {
    foco.value = leerFocoDia();
    foco.addEventListener('change', () => guardarFocoDia(foco.value));
    foco.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        guardarFocoDia(foco.value);
        if (typeof foco.blur === 'function') foco.blur();
      }
    });
  }

  actualizarReloj();
  const temporizadorReloj = setInterval(actualizarReloj, 20000);
  if (temporizadorReloj && temporizadorReloj.unref) temporizadorReloj.unref();

  pintarPomodoro();
  const iniciar = document.getElementById('pomodoro-iniciar');
  const pausar = document.getElementById('pomodoro-pausar');
  const reiniciar = document.getElementById('pomodoro-reiniciar');
  if (iniciar) iniciar.addEventListener('click', alternarPomodoro);
  if (pausar) pausar.addEventListener('click', alternarPomodoro);
  if (reiniciar) reiniciar.addEventListener('click', reiniciarPomodoro);
}

/* Salud de la biblioteca: ver salud.js. */

