/*
 * Salud de la biblioteca y duplicados de Bookmarks Dashboard.
 *
 * Script clásico compartido: se carga ANTES que app.js y usa en tiempo de
 * ejecución sus globales (estadoComprobacion, papelera, deshacer, pintar*).
 * El bloque de duplicados va al final del fichero, tras la salud.
 */

/* ------------------------------------------------ Salud de la biblioteca */

const estadoSalud = {
  abierto: false,
  escaneando: false,
  datos: null,
  focoOrigen: null,
};

/** Cuenta marcadores, carpetas y marcadores sin título de un árbol. */
function contarBiblioteca(raiz) {
  const cuenta = { marcadores: 0, carpetas: 0, sinTitulo: 0 };
  const pila = [raiz];

  while (pila.length > 0) {
    const nodo = pila.pop();
    if (!nodo) continue;

    const esRaizTecnica = nodo.id === undefined || nodo.id === ID_RAIZ;
    if (!esRaizTecnica) {
      if (nodo.url) {
        cuenta.marcadores++;
        if (!String(nodo.title || '').trim()) cuenta.sinTitulo++;
      } else {
        cuenta.carpetas++;
      }
    }

    (nodo.children || []).forEach((hijo) => pila.push(hijo));
  }

  return cuenta;
}

async function abrirSalud() {
  const modal = document.getElementById('salud-modal');
  if (!modal || estadoSalud.abierto) return;

  // El resumen cuenta problemas del motor de enlaces: se carga antes de leerlos.
  if (typeof cargarModuloEnlaces === 'function') await cargarModuloEnlaces();

  estadoSalud.escaneando = true;
  estadoSalud.datos = null;

  pintarSalud();
  abrirDialogo(modal, estadoSalud, null);

  const cerrar = document.getElementById('salud-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus({ preventScroll: true });

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!estadoSalud.abierto) return;

  if (!arbol || !arbol[0]) {
    estadoSalud.escaneando = false;
    pintarSalud();
    return;
  }

  const cuenta = contarBiblioteca(arbol[0]);
  const grupos = await agruparDuplicados(arbol[0]);
  if (!estadoSalud.abierto) return;

  const problemas =
    typeof listaDeProblemas === 'function'
      ? listaDeProblemas(estadoComprobacion.resultados).length
      : 0;

  estadoSalud.datos = {
    marcadores: cuenta.marcadores,
    carpetas: cuenta.carpetas,
    sinTitulo: cuenta.sinTitulo,
    grupos: grupos.length,
    copiasExtra: grupos.reduce((suma, g) => suma + g.length - 1, 0),
    problemas,
    comprobado: estadoComprobacion.resultados.length > 0,
  };
  estadoSalud.escaneando = false;
  pintarSalud();
}

function tarjetaDeSalud(etiqueta, valor, detalle) {
  const caja = crearElemento('div', 'salud-card');
  caja.appendChild(crearElemento('span', 'salud-valor', String(valor)));
  caja.appendChild(crearElemento('span', 'salud-etiqueta', etiqueta));
  if (detalle) caja.appendChild(crearElemento('span', 'salud-detalle', detalle));
  return caja;
}

function pintarSalud() {
  const grid = document.getElementById('salud-grid');
  const sub = document.getElementById('salud-modal-sub');
  const resumen = document.getElementById('salud-resumen');
  if (!grid) return;

  grid.replaceChildren();

  if (estadoSalud.escaneando) {
    if (sub) sub.textContent = 'Scanning your library…';
    if (resumen) resumen.textContent = '';
    const titulos = document.getElementById('salud-titulos');
    if (titulos) {
      titulos.disabled = true;
      titulos.textContent = 'Fix untitled';
    }
    grid.appendChild(
      crearElemento('p', 'imp-vacio', 'Counting bookmarks, duplicates and broken links…')
    );
    return;
  }

  const d = estadoSalud.datos || {
    marcadores: 0, carpetas: 0, sinTitulo: 0, grupos: 0, copiasExtra: 0,
    problemas: 0, comprobado: false,
  };

  if (sub) sub.textContent = d.marcadores + ' bookmarks · ' + d.carpetas + ' folders';

  grid.appendChild(tarjetaDeSalud('Bookmarks', d.marcadores, 'in this browser'));
  grid.appendChild(tarjetaDeSalud('Folders', d.carpetas, 'including subfolders'));
  grid.appendChild(
    tarjetaDeSalud(
      'Untitled',
      d.sinTitulo,
      d.sinTitulo === 0 ? 'all have a name' : 'bookmarks without a name'
    )
  );
  grid.appendChild(
    tarjetaDeSalud(
      'Duplicates',
      d.copiasExtra,
      d.grupos === 0 ? 'no repeated addresses' : d.grupos + ' group' + (d.grupos === 1 ? '' : 's')
    )
  );
  grid.appendChild(
    tarjetaDeSalud(
      'Broken links',
      d.comprobado ? d.problemas : '—',
      d.comprobado ? 'from the last check' : 'not checked yet'
    )
  );

  if (resumen) {
    resumen.textContent =
      d.sinTitulo + d.copiasExtra + d.problemas === 0
        ? 'Nothing obvious to clean up.'
        : 'Review the cards and use the shortcuts below.';
  }

  const titulos = document.getElementById('salud-titulos');
  if (titulos) {
    titulos.disabled = d.sinTitulo === 0;
    titulos.textContent = d.sinTitulo
      ? 'Fix ' + d.sinTitulo + ' untitled'
      : 'Fix untitled';
  }
}

function cerrarSalud() {
  const modal = document.getElementById('salud-modal');
  if (!modal) return;

  estadoSalud.escaneando = false;
  cerrarDialogo(modal, estadoSalud);
}

function initSalud() {
  const abrir = document.getElementById('salud-scan');
  if (abrir) abrir.addEventListener('click', () => void abrirSalud());

  const modal = document.getElementById('salud-modal');
  cablearDialogo(modal, {
    alCerrar: cerrarSalud,
    cerrarIds: ['salud-modal-cerrar', 'salud-cancelar'],
    estaAbierto: () => estadoSalud.abierto,
  });

  const duplicados = document.getElementById('salud-duplicados');
  if (duplicados) {
    duplicados.addEventListener('click', () => {
      cerrarSalud();
      void abrirDuplicados();
    });
  }

  const titulos = document.getElementById('salud-titulos');
  if (titulos) {
    titulos.addEventListener('click', () => void arreglarTitulosSinTitulo());
  }

  const enlaces = document.getElementById('salud-enlaces');
  if (enlaces) {
    enlaces.addEventListener('click', () => {
      cerrarSalud();
      const boton = document.getElementById('link-check-start');
      if (boton) boton.click();
    });
  }
}


/* --------------------------------------------------------------- Duplicados */

const DUP_MAX_GRUPOS = 300;
const DUP_MAX_POR_GRUPO = 50;

const estadoDuplicados = {
  grupos: [],
  seleccion: new Set(),
  abierto: false,
  escaneando: false,
  focoOrigen: null,
};

/** Agrupa por URL normalizada; devuelve sólo los grupos con más de una copia. */
async function agruparDuplicados(raiz) {
  const mapa = new Map();
  const pendientes = [{ nodos: (raiz && raiz.children) || [], ruta: [] }];
  let procesados = 0;

  while (pendientes.length > 0) {
    const actual = pendientes.pop();

    for (const nodo of actual.nodos) {
      if (!nodo) continue;

      if (nodo.url) {
        const url = urlSegura(nodo.url);
        if (!url) continue;
        const norm = normalizarUrl(url);

        if (norm) {
          if (!mapa.has(norm)) mapa.set(norm, []);
          const grupo = mapa.get(norm);
          if (grupo.length < DUP_MAX_POR_GRUPO) {
            grupo.push({
              id: nodo.id,
              url,
              titulo: nodo.title || '',
              parentId: nodo.parentId,
              index: Number.isFinite(Number(nodo.index)) ? Number(nodo.index) : null,
              ruta: actual.ruta.join(' / '),
            });
          }
        }
      } else if (nodo.children && nodo.children.length) {
        pendientes.push({
          nodos: nodo.children,
          ruta: actual.ruta.concat(nodo.title || '(untitled)'),
        });
      }

      procesados++;
      /*
       * Cede el hilo cada 1.000 nodos: con una biblioteca de 400.000, normalizar
       * todas las URLs de golpe congelaba la página varios segundos.
       */
      if (procesados % 1000 === 0) {
        await new Promise((resolver) => setTimeout(resolver, 0));
      }
    }
  }

  return Array.from(mapa.values()).filter((g) => g.length > 1).slice(0, DUP_MAX_GRUPOS);
}

async function abrirDuplicados() {
  const modal = document.getElementById('dup-modal');
  if (!modal || estadoDuplicados.abierto) return;

  estadoDuplicados.escaneando = true;
  estadoDuplicados.grupos = [];
  estadoDuplicados.seleccion = new Set();

  pintarDuplicados();
  abrirDialogo(modal, estadoDuplicados, null);

  const cerrar = document.getElementById('dup-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus({ preventScroll: true });

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!estadoDuplicados.abierto) return;

  if (!arbol || !arbol[0]) {
    estadoDuplicados.escaneando = false;
    pintarDuplicados();
    return;
  }

  const grupos = await agruparDuplicados(arbol[0]);
  if (!estadoDuplicados.abierto) return;

  estadoDuplicados.grupos = grupos;
  // Por defecto se conserva la primera copia y se marcan las demás.
  grupos.forEach((grupo) => {
    grupo.slice(1).forEach((item) => estadoDuplicados.seleccion.add(item.id));
  });
  estadoDuplicados.escaneando = false;
  pintarDuplicados();
}

function pintarDuplicados() {
  const cont = document.getElementById('dup-list');
  const sub = document.getElementById('dup-modal-sub');
  if (!cont) return;

  cont.replaceChildren();

  if (estadoDuplicados.escaneando) {
    if (sub) sub.textContent = 'Scanning your bookmarks…';
    cont.appendChild(crearElemento('p', 'imp-vacio', 'Looking for repeated addresses…'));
    pintarResumenDuplicados();
    return;
  }

  const grupos = estadoDuplicados.grupos;
  const total = grupos.reduce((suma, g) => suma + g.length, 0);

  if (sub) {
    sub.textContent =
      grupos.length === 0
        ? 'No duplicate bookmarks found.'
        : grupos.length + ' group' + (grupos.length === 1 ? '' : 's') + ' · ' +
          (total - grupos.length) + ' extra cop' + (total - grupos.length === 1 ? 'y' : 'ies');
  }

  if (grupos.length === 0) {
    cont.appendChild(crearElemento('p', 'imp-vacio', 'Every bookmark points to a different address.'));
  }

  grupos.forEach((grupo) => {
    const caja = crearElemento('div', 'dup-grupo');
    const cabecera = crearElemento('div', 'dup-cabecera');
    cabecera.appendChild(crearElemento('span', 'dup-url', grupo[0].url));
    cabecera.appendChild(crearElemento('span', 'dup-mantener', grupo.length + ' copies'));
    caja.appendChild(cabecera);

    grupo.forEach((item, i) => {
      const fila = crearElemento('div', 'imp-nodo');

      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'imp-check';
      check.checked = estadoDuplicados.seleccion.has(item.id);
      check.setAttribute('aria-label', 'Remove duplicate ' + (item.titulo || item.url));
      check.addEventListener('change', () => {
        if (check.checked) estadoDuplicados.seleccion.add(item.id);
        else estadoDuplicados.seleccion.delete(item.id);
        pintarResumenDuplicados();
      });
      fila.appendChild(check);

      const etiqueta = crearElemento('span', 'imp-etiqueta', item.titulo || item.url || '(untitled)');
      etiqueta.title = item.url;
      fila.appendChild(etiqueta);

      if (i === 0) fila.appendChild(crearElemento('span', 'dup-mantener', 'keep'));
      fila.appendChild(crearElemento('span', 'dup-ruta', item.ruta || ''));
      caja.appendChild(fila);
    });

    cont.appendChild(caja);
  });

  pintarResumenDuplicados();
}

function pintarResumenDuplicados() {
  const resumen = document.getElementById('dup-resumen');
  const boton = document.getElementById('dup-borrar');
  const n = estadoDuplicados.seleccion.size;

  if (resumen) resumen.textContent = n === 0 ? 'Select duplicates to remove' : n + ' selected';
  if (boton) {
    boton.disabled = n === 0;
    boton.textContent = n === 0 ? 'Remove duplicates' : 'Remove ' + n;
  }
}

async function borrarDuplicadosSeleccionados() {
  if (typeof cargarModuloPapelera === 'function') await cargarModuloPapelera();

  const ids = Array.from(estadoDuplicados.seleccion);
  if (ids.length === 0) return;

  const descriptores = await describirMarcadores(ids);
  let borrados = 0;
  const idsBorrados = [];

  for (let inicio = 0; inicio < ids.length; inicio += TOPE_BORADO_PARALELO) {
    const tanda = ids.slice(inicio, inicio + TOPE_BORADO_PARALELO);
    const salidas = await Promise.all(
      tanda.map(
        (id) =>
          new Promise((resolver) => {
            try {
              Promise.resolve(comoPromesa(() => chrome.bookmarks.remove(id))).then(
                () => resolver(id),
                () => resolver(null)
              );
            } catch (_) {
              resolver(null);
            }
          })
      )
    );
    salidas.forEach((idBorrado) => {
      if (idBorrado) {
        borrados++;
        idsBorrados.push(idBorrado);
      }
    });
  }

  cerrarDuplicados();
  refrescarVistaActual();

  if (borrados > 0) {
    // Sin Undo, las notas de estos marcadores se retiran pasado el margen.
    programarLimpiezaDeMetadatos(
      idsBorrados.filter((id) => metadatosMarcadores.has(id))
    );
    const quitadosDup = descriptores.filter(
      (d) => d && d.parentId && idsBorrados.includes(String(d.id))
    );
    const idPapeleraDup =
      typeof registrarPapeleraDeMarcadores === 'function'
        ? await registrarPapeleraDeMarcadores(quitadosDup)
        : '';
    ofrecerDeshacer(
      'Removed ' + borrados + ' duplicate' + (borrados === 1 ? '' : 's') + '.',
      typeof accionDeshacerConPapelera === 'function' &&
      typeof registrarPapeleraDeMarcadores === 'function'
        ? accionDeshacerConPapelera(idPapeleraDup, descriptores)
        : () => restaurarMarcadores(descriptores)
    );
  }
}

function cerrarDuplicados() {
  const modal = document.getElementById('dup-modal');
  if (!modal) return;

  estadoDuplicados.escaneando = false;
  cerrarDialogo(modal, estadoDuplicados);

  estadoDuplicados.grupos = [];
  estadoDuplicados.seleccion = new Set();
}

function initDuplicados() {
  const abrir = document.getElementById('dup-scan');
  if (abrir) abrir.addEventListener('click', () => void abrirDuplicados());

  const modal = document.getElementById('dup-modal');
  cablearDialogo(modal, {
    alCerrar: cerrarDuplicados,
    cerrarIds: ['dup-modal-cerrar', 'dup-cancelar'],
    estaAbierto: () => estadoDuplicados.abierto,
  });

  const borrar = document.getElementById('dup-borrar');
  if (borrar) borrar.addEventListener('click', () => void borrarDuplicadosSeleccionados());
}

