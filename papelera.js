/*
 * Papelera histórica de Bookmarks Dashboard (30 días).
 *
 * Script clásico compartido: se carga ANTES que app.js (como deshacer.js)
 * y usa en tiempo de ejecución los globales de app.js (restaurarMarcadores,
 * restaurarSubarbol, guardarColoresCarpetas, guardarMetadatosDeMarcadores,
 * metadatosMarcadores, coloresCarpetas y los helpers de IndexedDB). Su
 * propio estado (estadoPapelera, papeleraMemoria) vive aquí.
 */

/* ------------------------------------------------------- Papelera histórica */

/*
 * El Undo dura 10 s; la papelera, 30 días. Cada borrado deja una entrada en
 * IndexedDB (marcadores, o el subárbol completo de una carpeta) con una foto
 * de sus notas/colores: la limpieza diferida puede retirar las claves vivas a
 * los 12 s, y la foto permite devolverlas al restaurar desde aquí. Si se usa
 * el Undo del aviso, la entrada se retira (no hay nada que recuperar dos veces).
 */
const PAPELERA_MAX_MS = 30 * 24 * 60 * 60 * 1000;
const PAPELERA_MAX_ENTRADAS = 50;
let papeleraMemoria = [];
let contadorPapelera = 0;

const estadoPapelera = {
  abierto: false,
  focoOrigen: null,
  entradas: [],
};

function idNuevaEntradaPapelera() {
  return (
    'papelera:' +
    Date.now().toString(36) +
    '-' +
    ++contadorPapelera +
    '-' +
    Math.random().toString(36).slice(2, 7)
  );
}

async function leerEntradasCrudas() {
  if (typeof indexedDB === 'undefined') return papeleraMemoria.slice();
  try {
    const todas = await leerTodasDeAlmacen(IMPORT_BD_PAPELERA);
    const deIdb = Array.isArray(todas) ? todas : [];
    // Respaldo en memoria (escrituras que fallaron en IDB a mitad): se fusiona
    // por id para que una entrada recién guardada no quede invisible.
    const idsIdb = new Set(deIdb.map((e) => e && e.id));
    return deIdb.concat(
      papeleraMemoria.filter((e) => e && !idsIdb.has(e.id))
    );
  } catch (_) {
    return papeleraMemoria.slice();
  }
}

async function quitarEntradaDeAlmacen(id) {
  papeleraMemoria = papeleraMemoria.filter((e) => e.id !== id);
  if (typeof indexedDB === 'undefined') return;
  try {
    await borrarDeAlmacen(IMPORT_BD_PAPELERA, id);
  } catch (_) {
    // Sin IndexedDB la memoria ya quedó limpia.
  }
}

/** Entradas vigentes (las expiradas se purgan al listar), más recientes primero. */
async function listarPapelera() {
  const crudas = await leerEntradasCrudas();
  const ahora = Date.now();
  const vigentes = [];
  for (const entrada of crudas) {
    if (!entrada) continue;
    if (entrada.fecha && ahora - entrada.fecha > PAPELERA_MAX_MS) {
      void quitarEntradaDeAlmacen(entrada.id);
      continue;
    }
    vigentes.push(entrada);
  }
  vigentes.sort((a, b) => (b.fecha || 0) - (a.fecha || 0));
  return vigentes;
}

async function registrarEnPapelera(entrada) {
  if (!entrada) return '';
  entrada.id = entrada.id || idNuevaEntradaPapelera();
  entrada.fecha = entrada.fecha || Date.now();

  if (typeof indexedDB === 'undefined') {
    papeleraMemoria.push(entrada);
  } else {
    try {
      await escribirEnAlmacen(IMPORT_BD_PAPELERA, entrada.id, entrada);
    } catch (_) {
      papeleraMemoria.push(entrada);
    }
  }

  // Tope de entradas: fuera las más viejas.
  try {
    const crudas = await leerEntradasCrudas();
    if (crudas.length > PAPELERA_MAX_ENTRADAS) {
      const ordenadas = [...crudas].sort((a, b) => (a.fecha || 0) - (b.fecha || 0));
      for (const vieja of ordenadas.slice(0, crudas.length - PAPELERA_MAX_ENTRADAS)) {
        await quitarEntradaDeAlmacen(vieja.id);
      }
    }
  } catch (_) {
    // El tope es higiene, no condición para guardar la entrada nueva.
  }

  return entrada.id;
}

async function borrarDePapelera(id) {
  if (!id) return;
  await quitarEntradaDeAlmacen(id);
}

async function vaciarPapelera() {
  papeleraMemoria = [];
  if (typeof indexedDB === 'undefined') return;
  try {
    await vaciarAlmacen(IMPORT_BD_PAPELERA);
  } catch (_) {
    // Sin IndexedDB la memoria ya quedó vacía.
  }
}

/** Foto de las notas de unos ids (para devolverlas al restaurar desde aquí). */
function copiarMetadatosDe(ids) {
  const salida = {};
  for (const id of ids || []) {
    const meta = metadatosMarcadores.get(String(id));
    if (meta) {
      salida[String(id)] = {
        etiquetas: (meta.etiquetas || []).slice(),
        nota: meta.nota || '',
        t: meta.t || 0,
      };
    }
  }
  return salida;
}

/** Foto de los colores de unas carpetas. */
function copiarColoresDe(ids) {
  const salida = {};
  for (const id of ids || []) {
    const color = coloresCarpetas.get(String(id));
    if (color) salida[String(id)] = color;
  }
  return salida;
}

/** Guarda en la papelera los marcadores recién borrados. Devuelve el id. */
async function registrarPapeleraDeMarcadores(descriptoresQuitados) {
  const lista = (descriptoresQuitados || []).filter((d) => d && d.parentId);
  if (lista.length === 0) return '';

  const metadatos = copiarMetadatosDe(lista.map((d) => d.id));
  const titulos = lista.map((d) => d.title || d.url || '').filter(Boolean);

  return registrarEnPapelera({
    tipo: 'marcadores',
    titulo:
      lista.length === 1
        ? titulos[0] || 'Bookmark'
        : lista.length + ' bookmarks',
    detalle:
      lista.length === 1
        ? lista[0].url || ''
        : titulos.slice(0, 3).join(', ') + (titulos.length > 3 ? '…' : ''),
    descriptores: lista.map((d) => ({
      id: String(d.id),
      parentId: d.parentId,
      index: d.index === undefined ? null : d.index,
      title: d.title || '',
      url: d.url || '',
    })),
    metadatos: Object.keys(metadatos).length > 0 ? metadatos : undefined,
  });
}

/** Acción de Undo que, al restaurar, retira la entrada de la papelera. */
function accionDeshacerConPapelera(idEntrada, descriptores) {
  return async () => {
    const creados = await restaurarMarcadores(descriptores);
    if (idEntrada && creados && creados.length > 0) {
      await borrarDePapelera(idEntrada);
    }
  };
}

/** ¿Sigue viva una carpeta (para decidir si restaurar ahí o en la raíz)? */
async function carpetaSigueViva(id) {
  try {
    const crudo = await comoPromesa(() => chrome.bookmarks.get(id));
    const nodo = Array.isArray(crudo) ? crudo[0] : crudo;
    return !!nodo && !nodo.url;
  } catch (_) {
    return false;
  }
}

/** Id de una carpeta de primer nivel (Bookmarks bar en Chrome). */
function idCarpetaRaiz() {
  const raiz = (estado.foldersList || []).find((c) => !c.padreId);
  return raiz ? String(raiz.id) : null;
}

/**
 * Restaura una entrada de la papelera.
 *
 * Si la carpeta original ya no existe, cae a la carpeta raíz en vez de
 * fallar: se devuelve 'raiz' para avisar de dónde aterrizó; 'ok' si volvió
 * a su sitio; false si no volvió nada (la entrada se conserva).
 */
async function restaurarDesdePapelera(entrada) {
  if (!entrada) return false;

  if (entrada.tipo === 'carpeta') {
    // Se resiembran foto de colores/notas: la limpieza diferida pudo retirar
    // las claves vivas a los 12 s, y restaurarlas necesita las entradas viejas.
    const coloresSembrados = [];
    if (entrada.colores) {
      for (const [viejo, color] of Object.entries(entrada.colores)) {
        coloresCarpetas.set(viejo, color);
        coloresSembrados.push(viejo);
      }
    }
    const metadatosSembrados = [];
    if (entrada.metadatos) {
      for (const [viejo, meta] of Object.entries(entrada.metadatos)) {
        metadatosMarcadores.set(viejo, {
          etiquetas: (meta.etiquetas || []).slice(),
          nota: meta.nota || '',
          t: meta.t || 0,
        });
        metadatosSembrados.push(viejo);
      }
    }

    const padreVivo =
      entrada.parentId && (await carpetaSigueViva(entrada.parentId));
    const parentIdFinal = padreVivo ? entrada.parentId : idCarpetaRaiz();
    const indiceFinal = padreVivo ? entrada.index : null;

    let ok = false;
    if (parentIdFinal) {
      ok = await restaurarSubarbol(entrada.subarbol, parentIdFinal, indiceFinal);
    }
    if (ok) {
      await borrarDePapelera(entrada.id);
      return padreVivo ? 'ok' : 'raiz';
    }

    let tocado = false;
    for (const viejo of coloresSembrados) {
      if (coloresCarpetas.delete(viejo)) tocado = true;
    }
    for (const viejo of metadatosSembrados) {
      if (metadatosMarcadores.delete(viejo)) tocado = true;
    }
    if (tocado) {
      guardarColoresCarpetas();
      guardarMetadatosDeMarcadores();
    }
    return false;
  }

  const descriptores = entrada.descriptores || [];
  const raizId = idCarpetaRaiz();
  const vivosCache = new Map();
  const efectivos = [];
  let usoRaiz = false;

  for (const d of descriptores) {
    let destino = d.parentId;
    if (destino) {
      const clave = String(destino);
      if (!vivosCache.has(clave)) vivosCache.set(clave, await carpetaSigueViva(clave));
      if (!vivosCache.get(clave)) destino = raizId;
    } else {
      destino = raizId;
    }
    if (!destino) continue;
    if (String(destino) !== String(d.parentId)) usoRaiz = true;
    efectivos.push(
      String(destino) === String(d.parentId) ? d : { ...d, parentId: destino, index: null }
    );
  }

  if (efectivos.length === 0) {
    anunciar('copiar-live', 'Could not restore: the original folder no longer exists');
    return false;
  }

  const creados = await restaurarMarcadores(efectivos);
  if (!creados || creados.length === 0) {
    anunciar('copiar-live', 'Could not restore: the original folder no longer exists');
    return false;
  }

  let aplicados = 0;
  if (entrada.metadatos) {
    for (const par of creados) {
      const meta = entrada.metadatos[String(par.idViejo)];
      if (meta) {
        metadatosMarcadores.set(par.idNuevo, {
          etiquetas: (meta.etiquetas || []).slice(),
          nota: meta.nota || '',
          t: meta.t || 0,
        });
        aplicados++;
      }
    }
  }
  if (aplicados > 0) guardarMetadatosDeMarcadores();

  await borrarDePapelera(entrada.id);
  return usoRaiz ? 'raiz' : 'ok';
}

function renderPapelera(entradas) {
  const lista = document.getElementById('papelera-lista');
  if (!lista) return;

  lista.replaceChildren();

  if (!entradas || entradas.length === 0) {
    lista.appendChild(
      crearElemento(
        'p',
        'imp-vacio',
        'Trash is empty. Deleted bookmarks and folders stay here for 30 days.'
      )
    );
    return;
  }

  for (const entrada of entradas) {
    const fila = crearElemento('div', 'papelera-fila');
    const info = crearElemento('div', 'papelera-info');
    info.appendChild(
      crearElemento('div', 'papelera-titulo', entrada.titulo || 'Deleted item')
    );

    const partes = [];
    if (entrada.detalle) partes.push(entrada.detalle);
    if (entrada.fecha) {
      const fecha = new Date(entrada.fecha);
      partes.push(
        fecha.toLocaleDateString('en-US') +
          ' ' +
          String(fecha.getHours()).padStart(2, '0') +
          ':' +
          String(fecha.getMinutes()).padStart(2, '0')
      );
    }
    if (partes.length > 0) {
      info.appendChild(crearElemento('div', 'papelera-detalle', partes.join(' · ')));
    }
    fila.appendChild(info);

    const restaurar = crearElemento('button', 'ext-accion papelera-restaurar', 'Restore');
    restaurar.type = 'button';
    restaurar.addEventListener('click', async () => {
      restaurar.disabled = true;
      const resultado = await restaurarDesdePapelera(entrada);
      if (resultado) {
        anunciar(
          'copiar-live',
          resultado === 'raiz' ? 'Restored to the bookmarks bar' : 'Restored'
        );
      }
      await refrescarPapeleraModal();
    });
    fila.appendChild(restaurar);

    const borrar = crearElemento('button', 'ext-accion papelera-borrar', 'Delete');
    borrar.type = 'button';
    borrar.addEventListener('click', async () => {
      await borrarDePapelera(entrada.id);
      await refrescarPapeleraModal();
    });
    fila.appendChild(borrar);

    lista.appendChild(fila);
  }
}

async function refrescarPapeleraModal() {
  const entradas = await listarPapelera();
  estadoPapelera.entradas = entradas;
  renderPapelera(entradas);
}

async function abrirPapelera() {
  const modal = document.getElementById('papelera-modal');
  if (!modal) return;

  abrirDialogo(modal, estadoPapelera, document.getElementById('papelera-cerrar'));

  await refrescarPapeleraModal();
}

function cerrarPapelera() {
  const modal = document.getElementById('papelera-modal');
  if (!modal) return;
  cerrarDialogo(modal, estadoPapelera);
}

function initPapeleraHistorial() {
  const modal = document.getElementById('papelera-modal');
  if (!modal) return;

  cablearDialogo(modal, {
    alCerrar: cerrarPapelera,
    cerrarIds: ['papelera-cerrar'],
    estaAbierto: () => estadoPapelera.abierto,
  });

  const abrir = document.getElementById('papelera-abrir');
  if (abrir) abrir.addEventListener('click', () => void abrirPapelera());

  // Vaciar en dos clics: es borrar para siempre, y un clic accidental no debe bastar.
  const vaciar = document.getElementById('papelera-vaciar');
  if (vaciar) {
    let seguro = false;
    let temporizador = null;
    vaciar.addEventListener('click', async () => {
      if (!seguro) {
        seguro = true;
        vaciar.textContent = 'Click again to empty';
        temporizador = setTimeout(() => {
          seguro = false;
          vaciar.textContent = 'Empty trash';
        }, 3000);
        return;
      }
      clearTimeout(temporizador);
      seguro = false;
      vaciar.textContent = 'Empty trash';
      await vaciarPapelera();
      anunciar('copiar-live', 'Trash emptied');
      await refrescarPapeleraModal();
    });
  }

  // Purga silenciosa de lo caducado nada más arrancar.
  void listarPapelera();
}

