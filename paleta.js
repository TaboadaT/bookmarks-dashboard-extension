/*
 * Paleta de comandos (Ctrl/Cmd+K) y panel de atajos de Bookmarks Dashboard.
 *
 * Script clásico compartido: se carga ANTES que app.js y usa en tiempo de
 * ejecución sus globales (comandos sobre apariencia, salud, duplicados,
 * exportación, papeleras; aislarFondo, trampaDeFoco, sinAcentos). El
 * bloque de atajos va al final del fichero, tras la paleta.
 */

/* ------------------------------------------------------- Paleta (Ctrl/Cmd+K) */

const PALETA_MAX_MARCADORES = 8;
const PALETA_DEBOUNCE_MS = 120;

const estadoPaleta = {
  abierto: false,
  indice: -1,
  resultados: [],
  marcadores: [],
  token: 0,
  temporizador: null,
  focoOrigen: null,
};

/*
 * esCampoEditable() vive en app.js (núcleo): la usan también el despertador
 * de la paleta ("/") y el Delete de la selección antes de que este módulo
 * cargue, y no puede depender de que paleta.js esté ya presente.
 */

/*
 * Ejecuta una función de captura.js (diferido). Si el módulo ya está cargado,
 * la función pide su permiso dentro del gesto actual. Si no, delega en
 * ejecutarCapturaConPermiso (app.js), que pide el permiso en ESTE gesto antes
 * de cargar el módulo: pedirlo en el .then de la carga ya sería fuera del gesto
 * y Chrome lo rechazaría.
 */
function ejecutarConCaptura(nombre) {
  if (typeof ejecutarCapturaConPermiso === 'function') {
    ejecutarCapturaConPermiso(nombre);
    return;
  }
  const lanzar = () => {
    const fn = typeof globalThis !== 'undefined' ? globalThis[nombre] : null;
    if (typeof fn === 'function') fn();
  };
  if (typeof globalThis !== 'undefined' && typeof globalThis[nombre] === 'function') {
    lanzar();
    return;
  }
  if (typeof cargarModuloCaptura === 'function') {
    void cargarModuloCaptura().then((ok) => {
      if (ok) lanzar();
    });
  }
}

function comandosDeLaPaleta() {
  const comandos = [
    {
      tipo: 'Command',
      etiqueta: 'Appearance…',
      palabras: 'apariencia tema color fondo wallpaper',
      ejecutar: () => {
        // El panel (apariencia.js) y el estado del tema (tema.js) son
        // diferidos: si aún no están, se piden y se abre al llegar.
        const abrir = () => {
          if (typeof abrirPanelDeApariencia === 'function') abrirPanelDeApariencia();
        };
        if (typeof abrirPanelDeApariencia === 'function') {
          abrir();
          return;
        }
        if (typeof cargarModuloApariencia === 'function') {
          void cargarModuloApariencia().then((ok) => {
            if (ok) abrir();
          });
        }
      },
    },
    {
      tipo: 'Command',
      etiqueta: 'Toggle dark / light',
      palabras: 'tema oscuro claro dark light',
      ejecutar: () => {
        const alternar = () => {
          if (typeof apariencia === 'undefined' || typeof modoDeTema !== 'function') return;
          if (typeof cambiarDeModo !== 'function') return;
          cambiarDeModo(modoDeTema(apariencia.tema) === 'dark' ? 'light' : 'dark');
        };
        if (typeof cambiarDeModo === 'function') {
          alternar();
          return;
        }
        if (typeof cargarModuloTema === 'function') {
          void cargarModuloTema().then((ok) => {
            if (ok) alternar();
          });
        }
      },
    },
    {
      tipo: 'Command',
      etiqueta: 'Go to folders overview',
      palabras: 'raiz carpetas inicio home',
      ejecutar: () => irANivel(0),
    },
    {
      tipo: 'Command',
      etiqueta: 'Find duplicate bookmarks',
      palabras: 'duplicados repetidos limpiar',
      ejecutar: () =>
        void cargarModuloSalud().then(() => {
          if (typeof abrirDuplicados === 'function') void abrirDuplicados();
        }),
    },
    {
      tipo: 'Command',
      etiqueta: 'Library health…',
      palabras: 'salud biblioteca sin titulo rotos duplicados resumen',
      ejecutar: () =>
        void cargarModuloSalud().then(() => {
          if (typeof abrirSalud === 'function') void abrirSalud();
        }),
    },
    {
      tipo: 'Command',
      etiqueta: 'Check links now',
      palabras: 'enlaces rotos comprobar links',
      ejecutar: () => {
        const boton = document.getElementById('link-check-start');
        if (boton) boton.click();
      },
    },
    {
      tipo: 'Command',
      etiqueta: 'Import bookmarks from another browser',
      palabras: 'importar navegadores edge firefox chrome',
      ejecutar: () => {
        if (typeof cargarModuloImportacion === 'function') void cargarModuloImportacion();
        if (typeof cargarModuloAyudante === 'function') void cargarModuloAyudante();
        const zona = document.getElementById('import-deteccion');
        if (zona && typeof zona.scrollIntoView === 'function') zona.scrollIntoView({ block: 'center' });
        const boton = document.getElementById('import-scan');
        if (boton && typeof boton.focus === 'function') boton.focus();
      },
    },
    {
      tipo: 'Command',
      etiqueta: 'Clear quick access history',
      palabras: 'accesos rapidos historial borrar',
      ejecutar: () => limpiarAccesosRapidos(),
    },
    {
      tipo: 'Command',
      etiqueta: 'Trash…',
      palabras: 'papelera borrar eliminados recuperar deshacer historial',
      ejecutar: () =>
        void cargarModuloPapelera().then(() => {
          if (typeof abrirPapelera === 'function') void abrirPapelera();
        }),
    },
    {
      tipo: 'Command',
      etiqueta: 'Keyboard shortcuts…',
      palabras: 'atajos teclado shortcuts keys ayuda',
      ejecutar: () => abrirAtajos(),
    },
    {
      tipo: 'Command',
      etiqueta: 'Export this view as CSV',
      palabras: 'exportar csv hoja calculo descargar',
      ejecutar: () => void exportarConModulo('csv'),
    },
    {
      tipo: 'Command',
      etiqueta: 'Export this view as Markdown',
      palabras: 'exportar markdown md descargar',
      ejecutar: () => void exportarConModulo('md'),
    },
    {
      tipo: 'Command',
      etiqueta: 'Export full library as HTML',
      palabras: 'exportar html netscape biblioteca completa descargar importar otro navegador',
      ejecutar: () => void exportarConModulo('html'),
    },
    {
      tipo: 'Command',
      etiqueta: 'Export full library as JSON',
      palabras: 'exportar json biblioteca completa descargar respaldo',
      ejecutar: () => void exportarConModulo('json'),
    },
    {
      tipo: 'Command',
      etiqueta: 'Save open tabs',
      palabras: 'guardar pestanas abiertas tabs sesion',
      ejecutar: () => ejecutarConCaptura('guardarPestanasAbiertas'),
    },
    {
      tipo: 'Command',
      etiqueta: 'Archive selected on Wayback',
      palabras: 'wayback archivar guardar copia internet archive',
      ejecutar: () => ejecutarConCaptura('archivarSeleccionEnWayback'),
    },
    {
      tipo: 'Command',
      etiqueta: 'Enable right-click save menu…',
      palabras: 'menu contextual boton derecho guardar pagina enlace context menu',
      ejecutar: () => ejecutarConCaptura('habilitarMenuContextual'),
    },
  ];

  const guardadas = leerBusquedasGuardadas();
  guardadas.forEach((consulta) => {
    comandos.push({
      tipo: 'Saved',
      etiqueta: 'Search: ' + consulta,
      palabras: 'busqueda guardada ' + consulta,
      ejecutar: () => ejecutarBusquedaGuardada(consulta),
    });
  });

  if (guardadas.length > 0) {
    comandos.push({
      tipo: 'Command',
      etiqueta: 'Clear saved searches',
      palabras: 'borrar busquedas guardadas',
      ejecutar: () => limpiarBusquedasGuardadas(),
    });
  }

  return comandos;
}

function marcadorParaPaleta(bm) {
  const url = urlSegura(bm.url);
  return {
    tipo: 'Bookmark',
    etiqueta: tituloLegible(url, bm.title),
    url,
    titulo: bm.title || '',
    ejecutar: () => abrirUrl(url),
  };
}

function accesosParaPaleta() {
  return usosPrincipales().slice(0, 5).map(([url, dato]) => ({
    tipo: 'Recent',
    etiqueta: dato.titulo || tituloLegible(url, ''),
    url,
    titulo: dato.titulo || '',
    ejecutar: () => abrirUrl(url),
  }));
}

function buscarEnLaPaleta(consulta) {
  const q = String(consulta || '').trim();
  const token = ++estadoPaleta.token;

  if (q.length < BUSQUEDA_MIN_CARACTERES) {
    estadoPaleta.marcadores = accesosParaPaleta();
    pintarPaleta(q);
    return;
  }

  if (!apiDisponible()) {
    estadoPaleta.marcadores = (datosDeEjemploDeBusqueda(q) || [])
      .filter((bm) => urlSegura(bm.url))
      .slice(0, PALETA_MAX_MARCADORES)
      .map(marcadorParaPaleta);
    pintarPaleta(q);
    return;
  }

  chrome.bookmarks.search(q, (resultados) => {
    if (token !== estadoPaleta.token || !estadoPaleta.abierto) return;
    const err = ultimoError();
    estadoPaleta.marcadores = (err ? [] : resultados || [])
      .filter((bm) => urlSegura(bm.url))
      .slice(0, PALETA_MAX_MARCADORES)
      .map(marcadorParaPaleta);
    pintarPaleta(q);
  });
}

function resultadosDeLaPaleta(consulta) {
  const q = sinAcentos(consulta).trim();
  const salida = comandosDeLaPaleta()
    .filter((c) => !q || sinAcentos(c.etiqueta + ' ' + c.palabras).includes(q))
    .map((c) => ({ tipo: c.tipo, etiqueta: c.etiqueta, ejecutar: c.ejecutar }));

  return salida.concat(estadoPaleta.marcadores);
}

function pintarPaleta(consulta) {
  const lista = document.getElementById('palette-results');
  if (!lista) return;

  const resultados = resultadosDeLaPaleta(consulta);
  estadoPaleta.resultados = resultados;
  estadoPaleta.indice = resultados.length > 0 ? 0 : -1;

  lista.replaceChildren();

  if (resultados.length === 0) {
    lista.appendChild(crearElemento('li', 'palette-vacio', 'No results found'));
  } else {
    resultados.forEach((r, i) => {
      const li = document.createElement('li');
      li.id = 'palette-option-' + i;
      li.className = 'palette-opcion' + (i === estadoPaleta.indice ? ' is-selected' : '');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', i === estadoPaleta.indice ? 'true' : 'false');

      if (r.url) li.appendChild(crearIcono(r.url, 16, 'favicon'));
      li.appendChild(crearElemento('span', 'palette-etiqueta', r.etiqueta));
      li.appendChild(crearElemento('span', 'palette-tipo', r.tipo));
      li.addEventListener('click', () => ejecutarOpcionDeLaPaleta(i));
      lista.appendChild(li);
    });
  }

  const input = document.getElementById('palette-input');
  if (input) {
    if (estadoPaleta.indice >= 0) {
      input.setAttribute('aria-activedescendant', 'palette-option-' + estadoPaleta.indice);
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  anunciar('palette-status', resultados.length === 0 ? 'No results' : resultados.length + ' results');
}

function moverSeleccionDeLaPaleta(delta) {
  const total = estadoPaleta.resultados.length;
  if (total === 0) return;

  estadoPaleta.indice = (estadoPaleta.indice + delta + total) % total;

  const lista = document.getElementById('palette-results');
  const opciones = lista ? lista.children : [];
  for (let i = 0; i < opciones.length; i++) {
    const activa = i === estadoPaleta.indice;
    opciones[i].classList.toggle('is-selected', activa);
    opciones[i].setAttribute('aria-selected', String(activa));
  }

  const input = document.getElementById('palette-input');
  if (input) input.setAttribute('aria-activedescendant', 'palette-option-' + estadoPaleta.indice);
}

function ejecutarOpcionDeLaPaleta(i) {
  const r = estadoPaleta.resultados[i];
  if (!r) return;

  cerrarPaleta(false);
  if (r.url) registrarUso(r.url, r.titulo || '');
  try {
    r.ejecutar();
  } catch (_) {
    // Un comando que falle no puede tumbar la página.
  }
}

function abrirPaleta() {
  const modal = document.getElementById('palette-modal');
  const input = document.getElementById('palette-input');
  if (!modal || !input || estadoPaleta.abierto) return;

  estadoPaleta.abierto = true;
  estadoPaleta.focoOrigen = document.activeElement || null;
  estadoPaleta.token++;
  modal.classList.remove('is-hidden');
  aislarFondo();

  input.value = '';
  buscarEnLaPaleta('');
  input.focus();
}

function cerrarPaleta(devolverFoco = true) {
  const modal = document.getElementById('palette-modal');
  if (!modal || !estadoPaleta.abierto) return;

  estadoPaleta.abierto = false;
  estadoPaleta.token++;
  clearTimeout(estadoPaleta.temporizador);
  estadoPaleta.temporizador = null;
  modal.classList.add('is-hidden');
  aislarFondo();

  const origen = estadoPaleta.focoOrigen;
  estadoPaleta.focoOrigen = null;
  if (devolverFoco && origen && typeof origen.focus === 'function' && document.contains(origen)) {
    origen.focus({ preventScroll: true });
  }
}

function initPaleta() {
  const modal = document.getElementById('palette-modal');
  const input = document.getElementById('palette-input');
  if (!modal || !input) return;

  trampaDeFoco(modal);

  const cerrar = document.getElementById('palette-cerrar');
  if (cerrar) cerrar.addEventListener('click', () => cerrarPaleta());

  modal.addEventListener('click', (e) => {
    if (e.target === modal) cerrarPaleta();
  });

  input.addEventListener('input', () => {
    clearTimeout(estadoPaleta.temporizador);
    const consulta = input.value;
    estadoPaleta.temporizador = setTimeout(() => {
      estadoPaleta.temporizador = null;
      buscarEnLaPaleta(consulta);
    }, PALETA_DEBOUNCE_MS);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cerrarPaleta();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moverSeleccionDeLaPaleta(1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      moverSeleccionDeLaPaleta(-1);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (estadoPaleta.indice >= 0) ejecutarOpcionDeLaPaleta(estadoPaleta.indice);
    }
  });

  document.addEventListener('keydown', (e) => {
    const tecla = String(e.key || '').toLowerCase();

    if ((e.ctrlKey || e.metaKey) && !e.altKey && tecla === 'k') {
      e.preventDefault();
      if (estadoPaleta.abierto) cerrarPaleta();
      else abrirPaleta();
      return;
    }

    if (tecla === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !esCampoEditable(e.target)) {
      e.preventDefault();
      abrirPaleta();
    }
  });
}


/* ------------------------------------------------------ Atajos de teclado */

/*
 * La lista vive junto a los manejadores que la cumplen: si cambia un atajo,
 * cambia también esta tabla. Se pinta al abrir el panel, no en el HTML.
 */
const ATAJOS = [
  { teclas: 'Ctrl/Cmd + K', desc: 'Open or close the command palette' },
  { teclas: '/', desc: 'Open the command palette' },
  { teclas: '↑ / ↓ + Enter', desc: 'Move through search and palette results, then open' },
  { teclas: 'Esc', desc: 'Close panels, the palette and search' },
  { teclas: 'Space', desc: 'Mark or unmark in selection mode' },
  { teclas: 'E', desc: 'Edit the focused bookmark (title and URL)' },
  { teclas: 'M', desc: 'Move the focused bookmark or folder (opens the destination list)' },
  { teclas: 'Alt + ↑ / ↓', desc: 'Reorder the focused bookmark in its folder' },
  {
    teclas: 'Delete',
    desc: 'Remove the focused bookmark or folder — or the whole selection',
  },
];

const estadoAtajos = { abierto: false, focoOrigen: null };

function abrirAtajos() {
  const modal = document.getElementById('atajos-modal');
  const lista = document.getElementById('atajos-lista');
  if (!modal || !lista) return;

  lista.replaceChildren();
  for (const atajo of ATAJOS) {
    const fila = crearElemento('div', 'atajos-fila');
    fila.appendChild(crearElemento('span', 'atajos-teclas', atajo.teclas));
    fila.appendChild(crearElemento('span', 'atajos-desc', atajo.desc));
    lista.appendChild(fila);
  }

  abrirDialogo(modal, estadoAtajos, document.getElementById('atajos-cerrar'));
}

function cerrarAtajos() {
  const modal = document.getElementById('atajos-modal');
  if (!modal) return;
  cerrarDialogo(modal, estadoAtajos);
}

function initAtajos() {
  const modal = document.getElementById('atajos-modal');
  if (!modal) return;

  cablearDialogo(modal, {
    alCerrar: cerrarAtajos,
    cerrarIds: ['atajos-cerrar'],
    estaAbierto: () => estadoAtajos.abierto,
  });
}

