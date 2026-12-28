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
  const sinSaltos = (texto) => String(texto || '').replace(/[\r\n]+/g, ' ');
  const escaparTitulo = (texto) => sinSaltos(texto).replace(/([\[\]])/g, '\\$1');
  return (filas || [])
    .map((f) => {
      // En Markdown también rompen el enlace los paréntesis sin escapar.
      const url = String(f.url || '').replace(/[\r\n]+/g, '').replace(/[()]/g, '\\$&');
      return '- [' + escaparTitulo(f.title || f.url) + '](' + url + ')' +
        (f.folder ? ' - ' + sinSaltos(f.folder) : '');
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
/*
 * Revisión de colores: la usa el árbol lateral para saber si tiene que
 * repintar los puntos de color (cambian sin que cambie foldersVersion).
 */
let coloresRevision = 0;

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
  if (retirados > 0) {
    guardarColoresCarpetas();
    coloresRevision++;
  }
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
  coloresRevision++;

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

/* ------------------------------------- Almacén IndexedDB (compartido) */

/*
 * En IndexedDB se guardan las fuentes ya parseadas de la importación y las
 * entradas de la papelera histórica, para que sobrevivan a las recargas.
 *
 * Vive en el núcleo (utilidades.js, en cabeza) y no en importacion.js: la
 * papelera.js se pide sola al primer borrado, sin tener que cargar el módulo
 * de importación entero (~75 KB) sólo para abrir la base de datos.
 */
const IMPORT_BD = 'bookmarks-dashboard';
const IMPORT_BD_VERSION = 3;
const IMPORT_BD_FUENTES = 'fuentes';
const IMPORT_BD_PAPELERA = 'papelera';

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


/* Captura, enfoque, Wayback y RSS viven en captura.js y enfoque.js (diferidos). */
