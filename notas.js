/*
 * Notas, exportación, búsquedas guardadas, títulos y colores.
 *
 * Script clásico compartido (en cabeza, como deshacer.js): se usa al pintar
 * tarjetas, así que va ANTES que app.js como <script> fijo, no diferido.
 * Sus estados (metadatosMarcadores, coloresCarpetas) viven aquí y el resto
 * de la aplicación los usa en tiempo de ejecución.
 */

/* ------------------------------------------------ Notas y etiquetas */

const CLAVE_METADATOS = 'notasMarcadores';
const MAX_NOTA = 1000;
const MAX_ETIQUETAS = 10;
const MAX_ETIQUETA_LARGO = 40;
const MAX_METADATOS = 2000;

let metadatosMarcadores = leerMetadatosDeMarcadores();

function leerMetadatosDeMarcadores() {
  const mapa = new Map();
  try {
    const bruto = localStorage.getItem(CLAVE_METADATOS);
    if (!bruto) return mapa;
    const guardado = JSON.parse(bruto);
    if (!guardado || typeof guardado !== 'object') return mapa;

    Object.keys(guardado).slice(0, MAX_METADATOS).forEach((id) => {
      const dato = guardado[id];
      if (!dato || typeof dato !== 'object') return;

      const etiquetas = Array.isArray(dato.etiquetas)
        ? dato.etiquetas
            .filter((e) => typeof e === 'string' && e.trim())
            .map((e) => e.trim().slice(0, MAX_ETIQUETA_LARGO))
            .slice(0, MAX_ETIQUETAS)
        : [];
      const nota = typeof dato.nota === 'string' ? dato.nota.slice(0, MAX_NOTA) : '';
      if (etiquetas.length === 0 && !nota) return;

      mapa.set(String(id), { etiquetas, nota, t: Number(dato.t) || 0 });
    });
  } catch (_) {
    // Sin notas guardadas, la biblioteca se ve igual.
  }
  return mapa;
}

function guardarMetadatosDeMarcadores() {
  try {
    const salida = {};
    metadatosMarcadores.forEach((dato, id) => {
      salida[id] = { etiquetas: dato.etiquetas, nota: dato.nota, t: dato.t };
    });
    localStorage.setItem(CLAVE_METADATOS, JSON.stringify(salida));
  } catch (_) {
    // Sin almacenamiento la nota vale para esta pestaña.
  }
  if (typeof programarSyncAjustes === 'function') programarSyncAjustes();
}

function metadatosDeMarcador(id) {
  return metadatosMarcadores.get(String(id)) || null;
}

/**
 * Mueve la nota/etiquetas de un marcador recreado al id NUEVO que le dio
 * Chrome. Sin esto, deshacer un borrado devolvería el marcador sin su nota.
 * Devuelve true si había algo que migrar (y por tanto que persistir).
 */
function migrarMetadatosDeMarcador(idViejo, idNuevo) {
  const viejo = idViejo === undefined || idViejo === null ? '' : String(idViejo);
  const nuevo = idNuevo === undefined || idNuevo === null ? '' : String(idNuevo);
  if (!viejo || !nuevo || viejo === nuevo) return false;

  const meta = metadatosMarcadores.get(viejo);
  if (!meta) return false;

  metadatosMarcadores.delete(viejo);
  metadatosMarcadores.set(nuevo, {
    etiquetas: meta.etiquetas,
    nota: meta.nota,
    t: meta.t,
  });
  return true;
}

/** Guarda etiquetas/nota; sin nada, borra la entrada. */
function guardarMetadatosDeMarcador(id, etiquetas, nota) {
  const clave = String(id);
  const unicas = [];
  const vistos = new Set();

  (etiquetas || []).forEach((etiqueta) => {
    const limpia = String(etiqueta || '').trim().slice(0, MAX_ETIQUETA_LARGO);
    if (!limpia) return;
    const normal = limpia.toLowerCase();
    if (vistos.has(normal)) return;
    vistos.add(normal);
    unicas.push(limpia);
  });

  const texto = String(nota || '').slice(0, MAX_NOTA).trim();

  if (unicas.length === 0 && !texto) {
    metadatosMarcadores.delete(clave);
  } else {
    metadatosMarcadores.set(clave, {
      etiquetas: unicas.slice(0, MAX_ETIQUETAS),
      nota: texto,
      t: Date.now(),
    });
  }

  if (metadatosMarcadores.size > MAX_METADATOS) {
    const masViejo = Array.from(metadatosMarcadores.entries())
      .sort((a, b) => a[1].t - b[1].t)[0];
    if (masViejo) metadatosMarcadores.delete(masViejo[0]);
  }

  guardarMetadatosDeMarcadores();
}

/** Pinta/repinta las etiquetas y la marca de nota dentro de la tarjeta. */
function rellenarMetadatosDeTarjeta(tarjeta, id) {
  const info = tarjeta.querySelector('.bookmark-card-info');
  if (!info) return;

  const previos = info.querySelectorAll('.bookmark-tags, .bookmark-note-dot');
  for (const previo of previos) {
    if (previo.parentNode) previo.parentNode.removeChild(previo);
  }

  const meta = metadatosDeMarcador(id);

  if (meta && meta.etiquetas.length > 0) {
    const caja = crearElemento('div', 'bookmark-tags');
    meta.etiquetas.slice(0, 3).forEach((etiqueta) => {
      caja.appendChild(crearElemento('span', 'bookmark-tag', etiqueta));
    });
    if (meta.etiquetas.length > 3) {
      caja.appendChild(crearElemento('span', 'bookmark-tag', '+' + (meta.etiquetas.length - 3)));
    }
    info.appendChild(caja);
  }

  if (meta && meta.nota) {
    const punto = crearElemento('span', 'bookmark-note-dot', '✎');
    punto.title = meta.nota.slice(0, 160);
    info.appendChild(punto);
  }

  const envoltorio = tarjeta.parentNode;
  const boton = envoltorio && envoltorio.querySelector
    ? envoltorio.querySelector('.bookmark-note-btn')
    : null;
  if (boton) boton.classList.toggle('tiene-nota', !!meta);
}

function actualizarMetadatosDeTarjetas() {
  const grid = document.getElementById('main-content-grid');
  if (!grid) return;

  const tarjetas = grid.querySelectorAll('.bookmark-card');
  for (const tarjeta of tarjetas) {
    rellenarMetadatosDeTarjeta(tarjeta, tarjeta.getAttribute('data-marcador-id'));
  }
}

const estadoNota = { abierto: false, id: null, url: '', titulo: '', focoOrigen: null };

function abrirNotaDeMarcador(item) {
  const modal = document.getElementById('nota-modal');
  if (!modal || !item || item.id === undefined || item.id === null) return;

  estadoNota.id = String(item.id);
  estadoNota.url = urlSegura(item.url) || '';
  estadoNota.titulo = item.title || '';

  const meta = metadatosDeMarcador(estadoNota.id);
  const titulo = document.getElementById('nota-marcador-titulo');
  const url = document.getElementById('nota-marcador-url');
  const etiquetas = document.getElementById('nota-etiquetas');
  const texto = document.getElementById('nota-texto');
  const aviso = document.getElementById('nota-aviso');

  if (titulo) titulo.textContent = estadoNota.titulo || estadoNota.url;
  if (url) url.textContent = estadoNota.url;
  if (etiquetas) etiquetas.value = meta ? meta.etiquetas.join(', ') : '';
  if (texto) texto.value = meta ? meta.nota : '';
  if (aviso) {
    aviso.classList.add('is-hidden');
    aviso.textContent = '';
  }

  abrirDialogo(modal, estadoNota, etiquetas);
}

function cerrarNota() {
  const modal = document.getElementById('nota-modal');
  if (!modal) return;
  cerrarDialogo(modal, estadoNota);
}

function guardarNotaDesdeElEditor() {
  if (!estadoNota.abierto) return;

  const etiquetas = document.getElementById('nota-etiquetas');
  const texto = document.getElementById('nota-texto');
  const lista = String(etiquetas ? etiquetas.value : '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);

  guardarMetadatosDeMarcador(estadoNota.id, lista, texto ? texto.value : '');
  actualizarMetadatosDeTarjetas();
  cerrarNota();
  anunciar('copiar-live', 'Note saved');
}

function borrarNotaDelEditor() {
  if (!estadoNota.abierto) return;

  guardarMetadatosDeMarcador(estadoNota.id, [], '');
  actualizarMetadatosDeTarjetas();
  cerrarNota();
  anunciar('copiar-live', 'Note removed');
}

function initNotas() {
  const modal = document.getElementById('nota-modal');
  if (!modal) return;

  cablearDialogo(modal, {
    alCerrar: cerrarNota,
    cerrarIds: ['nota-modal-cerrar', 'nota-cancelar'],
    estaAbierto: () => estadoNota.abierto,
  });

  const guardar = document.getElementById('nota-guardar');
  if (guardar) guardar.addEventListener('click', guardarNotaDesdeElEditor);

  const borrar = document.getElementById('nota-borrar');
  if (borrar) borrar.addEventListener('click', borrarNotaDelEditor);
}

/* Atajos de teclado: ver paleta.js (al final). */

/* Copia de ajustes y sincronización: ver ajustes.js. */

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

/** Fila de exportación con los metadatos locales del marcador. */
function filaDeExportacion(bm, folder) {
  const meta = metadatosDeMarcador(bm && bm.id);
  return {
    title: (bm && bm.title) || '',
    url: (bm && bm.url) || '',
    folder: folder || '',
    tags: meta ? meta.etiquetas.join(' ') : '',
    note: meta ? meta.nota : '',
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

  const lineas = ['"title","url","folder","tags","note"'];
  (filas || []).forEach((f) => {
    lineas.push(
      [
        escapar(f.title),
        escapar(f.url),
        escapar(f.folder),
        escapar(f.tags),
        escapar(f.note),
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
      const extra = [];
      if (f.tags) {
        extra.push(
          String(f.tags)
            .split(/\s+/)
            .filter(Boolean)
            .map((t) => '#' + t)
            .join(' ')
        );
      }
      if (f.note) extra.push('_' + String(f.note).replace(/\n/g, ' ') + '_');

      return '- [' + escaparTitulo(f.title || f.url) + '](' + url + ')' +
        (f.folder ? ' — ' + f.folder : '') +
        (extra.length > 0 ? ' · ' + extra.join(' · ') : '');
    })
    .join('\n');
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
function limpiarMetadatosHuerfanos(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;

  let retirados = 0;
  for (const id of ids) {
    if (metadatosMarcadores.delete(String(id))) retirados++;
  }
  if (retirados > 0) guardarMetadatosDeMarcadores();
}

/** Limpieza diferida de notas: mismo margen que la de colores. */
function programarLimpiezaDeMetadatos(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;

  const pasar = () => {
    if (restaurandoSubarbolEnCurso) {
      // Una restauración en vuelo puede estar migrando estos ids: se espera.
      setTimeout(pasar, MARGEN_LIMPIEZA_COLORES_MS);
      return;
    }
    limpiarMetadatosHuerfanos(ids);
  };

  setTimeout(pasar, DESHACER_MS + MARGEN_LIMPIEZA_COLORES_MS);
}

/** Al arrancar no hay Undo pendiente: fuera los colores de ids muertos. */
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

/* Salud de la biblioteca: ver salud.js. */

