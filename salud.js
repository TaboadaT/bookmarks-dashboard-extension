/*
 * Salud de la biblioteca y duplicados de Bookmarks Dashboard.
 *
 * Script clásico DIFERIDO: se pide al pulsar Salud/Duplicados (o desde la
 * paleta) y usa en tiempo de ejecución los globales del núcleo
 * (estadoComprobacion, papelera, deshacer, pintar*). El bloque de duplicados
 * va al final del fichero, tras la salud.
 */

/* ------------------------------------------------ Salud de la biblioteca */

const estadoSalud = {
  abierto: false,
  escaneando: false,
  datos: null,
  focoOrigen: null,
  // Selecciones de las listas de limpieza (viejos y similares van aparte:
  // cada botón borra sólo lo marcado en su sección).
  seleccionViejos: new Set(),
  seleccionSimilares: new Set(),
  seleccionHttps: new Set(),
  seleccionVacias: new Set(),
};

/* -------------------------------------------------- Limpieza de la salud */

/* Tope de filas que se guardan/pintan por sección (el total se cuenta entero). */
const SALUD_MAX_LISTA = 100;
const SALUD_MAX_VIEJOS = 1000;

/* «Viejo» = añadido hace más de 3 años (por fecha de alta, no de visita). */
const SALUD_EDAD_VIEJO_MS = 3 * 365.25 * 24 * 60 * 60 * 1000;

/**
 * Una sola pasada (asíncrona) sobre el árbol para TODO el resumen de salud:
 *  - totales (marcadores, carpetas, sin título),
 *  - grupos de duplicados por URL normalizada,
 *  - carpetas vacías de fuera (sin ningún marcador debajo; nunca las raíces
 *    permanentes de Chrome),
 *  - marcadores añadidos hace más de 3 años,
 *  - títulos parecidos: mismo título normalizado con URLs distintas,
 *  - candidatos http→https, carpeta más grande y más profunda y conteo por raíz.
 *
 * Antes eran tres recorridos (contarBiblioteca, agruparDuplicados y
 * analizarLimpiezaSalud) y el último no cedía el hilo: con bibliotecas
 * grandes eso congela la pestaña. Ahora es una pasada que cede cada 1.000
 * nodos, como el explorador de duplicados.
 */
async function analizarSaludCompleta(raiz) {
  const ahora = Date.now();
  const cuenta = { marcadores: 0, carpetas: 0, sinTitulo: 0 };
  const duplicados = new Map();
  const vacias = [];
  const viejos = [];
  let viejosTotal = 0;
  const porTitulo = new Map();
  const http = [];
  let httpTotal = 0;
  let mayorCarpeta = null;
  let carpetaMasProfunda = null;
  const conteos = new Map();
  let procesados = 0;

  const enChrome = catalogoUrlsChrome();
  const permanentes = new Set();
  ((raiz && raiz.children) || []).forEach((hija) => {
    if (hija && hija.id !== undefined && hija.id !== null) permanentes.add(String(hija.id));
  });

  function tituloParaAgrupar(titulo) {
    const base =
      typeof sinAcentos === 'function' ? sinAcentos(titulo || '') : String(titulo || '').toLowerCase();
    return base.trim().replace(/\s+/g, ' ');
  }

  async function rec(nodo, ruta, profundidad) {
    let total = 0;
    for (const hijo of nodo.children || []) {
      if (!hijo) continue;
      procesados++;
      if (hijo.url) {
        total++;
        cuenta.marcadores++;
        if (!String(hijo.title || '').trim()) cuenta.sinTitulo++;

        const item = {
          id: String(hijo.id),
          url: hijo.url,
          titulo: hijo.title || '',
          parentId: hijo.parentId,
          index: Number.isFinite(Number(hijo.index)) ? Number(hijo.index) : null,
          ruta: ruta.join(' / '),
          dateAdded: Number(hijo.dateAdded) || 0,
        };

        // Grupo de duplicados (sólo URLs mostrables, como el explorador).
        const urlLimpia = typeof urlSegura === 'function' ? urlSegura(hijo.url) : hijo.url;
        if (urlLimpia) {
          const norm = normalizarUrl(urlLimpia);
          if (norm) {
            if (!duplicados.has(norm)) duplicados.set(norm, []);
            const grupo = duplicados.get(norm);
            if (grupo.length < DUP_MAX_POR_GRUPO) {
              grupo.push({ ...item, url: urlLimpia });
            }
          }
        }

        if (item.dateAdded > 0 && ahora - item.dateAdded > SALUD_EDAD_VIEJO_MS) {
          viejosTotal++;
          if (viejos.length < SALUD_MAX_VIEJOS) viejos.push(item);
        }
        const claveTitulo = tituloParaAgrupar(hijo.title);
        if (claveTitulo.length >= 3) {
          if (!porTitulo.has(claveTitulo)) porTitulo.set(claveTitulo, []);
          const grupoTitulo = porTitulo.get(claveTitulo);
          if (grupoTitulo.length < 50) grupoTitulo.push(item);
        }
        /*
         * Candidato a https: http público cuya versión https no está ya en
         * Chrome. Si la https ya existe como marcador, subir éste crearía
         * un duplicado exacto (eso ya lo cazan similares/duplicados).
         */
        if (/^http:\/\//i.test(String(hijo.url))) {
          let urlHttps = '';
          try {
            const u = new URL(hijo.url);
            if (!esDominioLocal(u.hostname)) {
              u.protocol = 'https:';
              urlHttps = u.toString();
            }
          } catch (_) {
            urlHttps = '';
          }
          if (urlHttps && !enChrome.has(normalizarUrl(urlHttps))) {
            httpTotal++;
            if (http.length < SALUD_MAX_VIEJOS) {
              http.push({ ...item, urlHttps });
            }
          }
        }
      } else {
        cuenta.carpetas++;
        total += await rec(hijo, ruta.concat(hijo.title || '(untitled)'), profundidad + 1);
      }
      if (procesados % 1000 === 0) {
        await new Promise((resolver) => setTimeout(resolver, 0));
      }
    }

    conteos.set(String(nodo.id), total);
    const esRaizTecnica = nodo.id === undefined || nodo.id === ID_RAIZ;
    if (!esRaizTecnica && (!mayorCarpeta || total > mayorCarpeta.recuento)) {
      mayorCarpeta = { titulo: nodo.title || '(untitled)', recuento: total };
    }
    if (
      !esRaizTecnica &&
      (!carpetaMasProfunda || profundidad > carpetaMasProfunda.profundidad)
    ) {
      carpetaMasProfunda = { titulo: nodo.title || '(untitled)', profundidad };
    }
    return total;
  }

  if (raiz) {
    await rec(raiz, [], 0);
    // Segunda pasada (barata, en memoria): sólo las vacías de FUERA (borrar
    // una ya retira las de dentro). Las raíces permanentes nunca se listan.
    (function listar(nodo, ruta, ancestroVacio) {
      (nodo.children || []).forEach((hijo) => {
        if (!hijo || hijo.url) return;
        const rutaHijo = ruta.concat(hijo.title || '(untitled)');
        const esPermanente =
          permanentes.has(String(hijo.id)) || String(hijo.parentId) === '0';
        const esVacia =
          conteos.get(String(hijo.id)) === 0 && !ancestroVacio && !esPermanente;
        if (esVacia) {
          vacias.push({
            id: String(hijo.id),
            titulo: hijo.title || '(untitled)',
            ruta: rutaHijo.join(' / '),
          });
        }
        listar(hijo, rutaHijo, ancestroVacio || esVacia);
      });
    })(raiz, [], false);
  }

  const similares = [];
  let similaresCopias = 0;
  porTitulo.forEach((items) => {
    const urls = new Set(items.map((i) => normalizarUrl(i.url)));
    if (urls.size > 1) {
      similares.push({ titulo: items[0].titulo || '', items });
      similaresCopias += items.length;
    }
  });
  similares.sort((a, b) => b.items.length - a.items.length);

  const grupos = Array.from(duplicados.values())
    .filter((g) => g.length > 1)
    .slice(0, DUP_MAX_GRUPOS);

  const porRaiz = ((raiz && raiz.children) || []).map((hija) => ({
    titulo: (hija && hija.title) || '(untitled)',
    recuento: conteos.get(String(hija && hija.id)) || 0,
  }));

  return {
    cuenta,
    grupos,
    limpieza: {
      vacias,
      viejos,
      viejosTotal,
      similares: similares.slice(0, SALUD_MAX_LISTA),
      similaresTotal: similares.length,
      similaresCopias,
      mayorCarpeta,
      carpetaMasProfunda,
      porRaiz,
      http,
      httpTotal,
    },
  };
}

/**
 * Resultados de la última comprobación de enlaces, o lista vacía si el motor
 * (enlaces.js, diferido) no está cargado o falló al cargar. La salud no puede
 * depender de él para abrirse: antes, sin enlaces.js, lanzaba ReferenceError
 * y el modal se quedaba en «Scanning your library…» para siempre.
 */
function resultadosDeComprobacionSeguros() {
  try {
    if (
      typeof estadoComprobacion !== 'undefined' &&
      estadoComprobacion &&
      Array.isArray(estadoComprobacion.resultados)
    ) {
      return estadoComprobacion.resultados;
    }
  } catch (_) {
    // Referencia no disponible: como si nunca se hubiera comprobado.
  }
  return [];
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

  // Una sola pasada (cede el hilo cada 1.000 nodos): totales, duplicados y limpieza.
  const analisis = await analizarSaludCompleta(arbol[0]);
  if (!estadoSalud.abierto) return;

  const resultadosComprobacion = resultadosDeComprobacionSeguros();
  const problemas =
    typeof listaDeProblemas === 'function'
      ? listaDeProblemas(resultadosComprobacion).length
      : 0;

  const cuenta = analisis.cuenta;
  const grupos = analisis.grupos;
  const limpieza = analisis.limpieza;
  estadoSalud.seleccionViejos = new Set();
  estadoSalud.seleccionSimilares = new Set();
  estadoSalud.seleccionHttps = new Set();
  estadoSalud.seleccionVacias = new Set(limpieza.vacias.map((v) => v.id));

  estadoSalud.datos = {
    marcadores: cuenta.marcadores,
    carpetas: cuenta.carpetas,
    sinTitulo: cuenta.sinTitulo,
    grupos: grupos.length,
    copiasExtra: grupos.reduce((suma, g) => suma + g.length - 1, 0),
    problemas,
    comprobado: resultadosComprobacion.length > 0,
    vacias: limpieza.vacias.length,
    viejosTotal: limpieza.viejosTotal,
    similaresGrupos: limpieza.similaresTotal,
    similaresCopias: limpieza.similaresCopias,
    mayorCarpeta: limpieza.mayorCarpeta,
    carpetaMasProfunda: limpieza.carpetaMasProfunda,
    porRaiz: limpieza.porRaiz,
    httpTotal: limpieza.httpTotal,
    httpsComprobado: false,
    httpsListos: [],
    limpieza,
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
    const limpiezaEscaneando = document.getElementById('salud-limpieza');
    if (limpiezaEscaneando) limpiezaEscaneando.replaceChildren();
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
    problemas: 0, comprobado: false, vacias: 0, viejosTotal: 0,
    similaresGrupos: 0, similaresCopias: 0, mayorCarpeta: null,
    carpetaMasProfunda: null, porRaiz: [], httpTotal: 0,
    httpsComprobado: false, httpsListos: [], limpieza: null,
  };

  if (sub) sub.textContent = d.marcadores + ' bookmarks · ' + d.carpetas + ' folders';

  grid.appendChild(tarjetaDeSalud('Bookmarks', d.marcadores, 'in this browser'));
  grid.appendChild(
    tarjetaDeSalud(
      'Folders',
      d.carpetas,
      d.porRaiz && d.porRaiz.length > 0
        ? d.porRaiz.map((r) => r.titulo + ': ' + r.recuento).join(' · ')
        : 'including subfolders'
    )
  );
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
  grid.appendChild(
    tarjetaDeSalud(
      'Empty folders',
      d.vacias,
      d.vacias === 0 ? 'no empty folders' : 'with no bookmarks inside'
    )
  );
  grid.appendChild(
    tarjetaDeSalud(
      'Old bookmarks',
      d.viejosTotal,
      d.viejosTotal === 0 ? 'nothing over 3 years old' : 'added over 3 years ago'
    )
  );
  grid.appendChild(
    tarjetaDeSalud(
      'Similar titles',
      d.similaresGrupos,
      d.similaresGrupos === 0
        ? 'no repeated titles'
        : d.similaresGrupos + ' group' + (d.similaresGrupos === 1 ? '' : 's') +
            ' · ' + d.similaresCopias + ' bookmarks'
    )
  );
  if (d.mayorCarpeta) {
    grid.appendChild(
      tarjetaDeSalud(
        'Largest folder',
        d.mayorCarpeta.recuento,
        d.mayorCarpeta.titulo
      )
    );
  }
  if (d.carpetaMasProfunda) {
    grid.appendChild(
      tarjetaDeSalud(
        'Deepest folder',
        d.carpetaMasProfunda.profundidad,
        d.carpetaMasProfunda.titulo
      )
    );
  }
  grid.appendChild(
    tarjetaDeSalud(
      'http bookmarks',
      d.httpTotal,
      d.httpTotal === 0 ? 'everything is already https' : 'could be https (see below)'
    )
  );

  if (resumen) {
    resumen.textContent =
      d.sinTitulo + d.copiasExtra + d.problemas + d.vacias + d.viejosTotal +
        d.similaresCopias ===
      0
        ? 'Nothing obvious to clean up.'
        : 'Review the cards and use the shortcuts below.';
  }

  pintarLimpiezaSalud(d);

  const titulos = document.getElementById('salud-titulos');
  if (titulos) {
    titulos.disabled = d.sinTitulo === 0;
    titulos.textContent = d.sinTitulo
      ? 'Fix ' + d.sinTitulo + ' untitled'
      : 'Fix untitled';
  }
}

/** Fila con casilla de una lista de limpieza (marca/desmarca en su conjunto). */
function filaConCasillaDeSalud(item, conjunto, detalle) {
  const fila = crearElemento('div', 'imp-nodo');
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.className = 'imp-check';
  check.checked = conjunto.has(item.id);
  check.setAttribute('aria-label', item.titulo || item.url || 'bookmark');
  check.addEventListener('change', () => {
    if (check.checked) conjunto.add(item.id);
    else conjunto.delete(item.id);
  });
  fila.appendChild(check);
  const etiqueta = crearElemento('span', 'imp-etiqueta', item.titulo || item.url || '(untitled)');
  etiqueta.title = item.url || '';
  fila.appendChild(etiqueta);
  if (detalle) fila.appendChild(crearElemento('span', 'dup-ruta', detalle));
  return fila;
}

/** Caja de sección con su título; devuelve { seccion, cuerpo }. */
function seccionDeSalud(titulo) {
  const seccion = crearElemento('div', 'salud-seccion');
  seccion.appendChild(crearElemento('h3', 'salud-seccion-titulo', titulo));
  return seccion;
}

function botonDeSalud(texto, clases, alPulsar) {
  const boton = crearElemento('button', 'ext-accion' + (clases ? ' ' + clases : ''), texto);
  boton.type = 'button';
  boton.addEventListener('click', alPulsar);
  return boton;
}

function pintarSeccionVaciasSalud(cont, limpieza) {
  if (limpieza.vacias.length === 0) return;
  const seccion = seccionDeSalud('Empty folders (' + limpieza.vacias.length + ')');
  limpieza.vacias.slice(0, SALUD_MAX_LISTA).forEach((vacia) => {
    seccion.appendChild(
      filaConCasillaDeSalud(vacia, estadoSalud.seleccionVacias, vacia.ruta || '')
    );
  });
  if (limpieza.vacias.length > SALUD_MAX_LISTA) {
    seccion.appendChild(
      crearElemento(
        'p',
        'salud-seccion-nota',
        'Showing the first ' + SALUD_MAX_LISTA + ' of ' + limpieza.vacias.length + '.'
      )
    );
  }
  seccion.appendChild(
    botonDeSalud('Remove selected empty folders', 'is-peligro', () =>
      void borrarCarpetasVaciasSeleccionadas()
    )
  );
  cont.appendChild(seccion);
}

function pintarSeccionViejosSalud(cont, limpieza) {
  if (limpieza.viejosTotal <= 0) return;
  const seccion = seccionDeSalud(
    'Added over 3 years ago (' + limpieza.viejosTotal + ')'
  );
  limpieza.viejos.slice(0, SALUD_MAX_LISTA).forEach((viejo) => {
    const anio = viejo.dateAdded ? String(new Date(viejo.dateAdded).getFullYear()) : '';
    seccion.appendChild(
      filaConCasillaDeSalud(
        viejo,
        estadoSalud.seleccionViejos,
        (viejo.ruta ? viejo.ruta + ' · ' : '') + anio
      )
    );
  });
  if (limpieza.viejosTotal > Math.min(limpieza.viejos.length, SALUD_MAX_LISTA)) {
    seccion.appendChild(
      crearElemento(
        'p',
        'salud-seccion-nota',
        'Showing the first ' + Math.min(limpieza.viejos.length, SALUD_MAX_LISTA) +
          ' of ' + limpieza.viejosTotal + '.'
      )
    );
  }
  seccion.appendChild(
    botonDeSalud('Remove selected old bookmarks', 'is-peligro', () =>
      void borrarMarcadoresDeSalud(
        Array.from(estadoSalud.seleccionViejos),
        'old bookmark',
        cerrarSalud
      )
    )
  );
  cont.appendChild(seccion);
}

function pintarSeccionSimilaresSalud(cont, limpieza) {
  if (limpieza.similares.length === 0) return;
  const seccion = seccionDeSalud(
    'Similar titles (' + limpieza.similaresTotal + ' groups)'
  );
  limpieza.similares.forEach((grupo) => {
    seccion.appendChild(
      crearElemento(
        'p',
        'salud-grupo-titulo',
        (grupo.titulo || '(untitled)') + ' · ' + grupo.items.length + ' addresses'
      )
    );
    grupo.items.forEach((item) => {
      seccion.appendChild(
        filaConCasillaDeSalud(item, estadoSalud.seleccionSimilares, item.url || '')
      );
    });
  });
  seccion.appendChild(
    botonDeSalud('Remove selected similar-title bookmarks', 'is-peligro', () =>
      void borrarMarcadoresDeSalud(
        Array.from(estadoSalud.seleccionSimilares),
        'bookmark',
        cerrarSalud
      )
    )
  );
  cont.appendChild(seccion);
}

function pintarSeccionHttpsSalud(cont, d, limpieza) {
  if (limpieza.httpTotal <= 0) return;
  const seccion = seccionDeSalud(
    'http → https (' + limpieza.httpTotal + ' candidates)'
  );

  if (!d.httpsComprobado) {
    seccion.appendChild(
      crearElemento(
        'p',
        'salud-seccion-nota',
        'Checks whether the https version of each http bookmark answers, then offers to switch the ones that do.'
      )
    );
    seccion.appendChild(
      botonDeSalud('Check https versions', '', () => {
        // El permiso se pide SIN await por delante, dentro del gesto del clic.
        void pedirPermisoHttpsDeSalud(limpieza.http).then((concedido) => {
          if (!concedido) {
            anunciar('copiar-live', 'Web access was not granted');
            return;
          }
          void ejecutarComprobacionHttps();
        });
      })
    );
  } else if ((d.httpsListos || []).length === 0) {
    seccion.appendChild(
      crearElemento('p', 'salud-seccion-nota', 'No https version answered OK.')
    );
  } else {
    d.httpsListos.forEach((item) => {
      seccion.appendChild(
        filaConCasillaDeSalud(item, estadoSalud.seleccionHttps, item.urlHttps || '')
      );
    });
    seccion.appendChild(
      botonDeSalud('Upgrade selected to https', 'is-peligro', () =>
        void subirHttpsSeleccionados()
      )
    );
  }
  cont.appendChild(seccion);
}

function pintarLimpiezaSalud(d) {
  const cont = document.getElementById('salud-limpieza');
  if (!cont) return;
  cont.replaceChildren();

  const limpieza = d && d.limpieza;
  if (!limpieza) return;

  pintarSeccionVaciasSalud(cont, limpieza);
  pintarSeccionViejosSalud(cont, limpieza);
  pintarSeccionSimilaresSalud(cont, limpieza);
  pintarSeccionHttpsSalud(cont, d, limpieza);
}

/**
 * Pide permiso de red para los orígenes https de los candidatos, SIN await
 * previo: la llamada debe salir dentro del gesto del clic. Devuelve promesa.
 */
function pedirPermisoHttpsDeSalud(candidatos) {
  if (
    typeof chrome === 'undefined' ||
    !chrome.permissions ||
    typeof chrome.permissions.request !== 'function'
  ) {
    return Promise.resolve(false);
  }
  const origenesSet = new Set();
  (candidatos || []).forEach((c) => {
    try {
      origenesSet.add('https://' + new URL(c.urlHttps).host + '/*');
    } catch (_) {
      // Candidato raro: no aporta origen.
    }
  });
  const origenes =
    origenesSet.size > 20 ? ['*://*/*'] : Array.from(origenesSet);
  if (origenes.length === 0) return Promise.resolve(false);
  // El helper llama a chrome.permissions.request en este mismo tick (gesto).
  return pedirPermisosOpcionales({ origins: origenes });
}

/** Comprueba las versiones https candidatas y deja la lista lista para subir. */
let comprobandoHttps = false;

async function ejecutarComprobacionHttps() {
  // Un doble clic no lanza dos pasadas de red en paralelo; si ya se comprobó,
  // no se repite hasta que la salud vuelva a analizar.
  if (comprobandoHttps) return;
  const d = estadoSalud.datos;
  if (!d || !d.limpieza || d.httpsComprobado) return;
  comprobandoHttps = true;
  try {
  const porUrlHttps = new Map();
  (d.limpieza.http || []).forEach((c) => {
    if (!porUrlHttps.has(c.urlHttps)) porUrlHttps.set(c.urlHttps, c);
  });
  const enlaces = Array.from(porUrlHttps.keys()).map((urlHttps) => ({
    id: urlHttps,
    titulo: '',
    url: urlHttps,
    dominio: typeof dominioDe === 'function' ? dominioDe(urlHttps) : '',
    local: false,
    ruta: '',
  }));

  let salida = null;
  try {
    salida = await comprobarEnlaces(enlaces, { solicitar: solicitarDeRed });
  } catch (_) {
    anunciar('copiar-live', 'Could not check the https versions');
    return;
  }

  const sanas = new Set(
    ((salida && salida.resultados) || [])
      .filter((r) => r && r.severidad === 'sano')
      .map((r) => normalizarUrl(r.url))
  );
  // Sin duplicar por urlHttps: dos http iguales en carpetas distintas se
  // subirían ambos a la misma https creando un duplicado exacto.
  const httpsVistos = new Set();
  d.httpsListos = (d.limpieza.http || []).filter((c) => {
    const normHttps = normalizarUrl(c.urlHttps);
    if (!sanas.has(normHttps) || httpsVistos.has(normHttps)) return false;
    httpsVistos.add(normHttps);
    return true;
  });
  d.httpsComprobado = true;
  estadoSalud.seleccionHttps = new Set(d.httpsListos.map((i) => i.id));
  pintarSalud();
  } finally {
    comprobandoHttps = false;
  }
}

/** Cambia las URLs http elegidas a https, con Undo que devuelve las viejas. */
async function subirHttpsSeleccionados() {
  const d = estadoSalud.datos;
  if (!d) return;
  const lista = (d.httpsListos || []).filter((i) =>
    estadoSalud.seleccionHttps.has(i.id)
  );
  if (lista.length === 0) {
    anunciar('copiar-live', 'Nothing selected');
    return;
  }

  const cambios = [];
  for (let i = 0; i < lista.length; i += TOPE_BORADO_PARALELO) {
    const tanda = lista.slice(i, i + TOPE_BORADO_PARALELO);
    const salidas = await Promise.all(
      tanda.map(async (item) => {
        try {
          await comoPromesa(() =>
            chrome.bookmarks.update(item.id, { url: item.urlHttps })
          );
          return item;
        } catch (_) {
          return null;
        }
      })
    );
    salidas.forEach((item) => {
      if (item) cambios.push(item);
    });
  }

  cerrarSalud();
  refrescarVistaActual();

  if (cambios.length > 0) {
    ofrecerDeshacer(
      'Upgraded ' + cambios.length + ' bookmark' + (cambios.length === 1 ? '' : 's') + ' to https.',
      async () => {
        for (let i = 0; i < cambios.length; i += TOPE_BORADO_PARALELO) {
          const tanda = cambios.slice(i, i + TOPE_BORADO_PARALELO);
          await Promise.all(
            tanda.map(async (item) => {
              try {
                await comoPromesa(() =>
                  chrome.bookmarks.update(item.id, { url: item.url })
                );
              } catch (_) {
                // El marcador pudo desaparecer; no hay nada más que hacer.
              }
            })
          );
        }
        refrescarVistaActual();
      }
    );
  }
}

/**
 * Borra marcadores con papelera y Undo (el mismo camino que los duplicados).
 * `etiqueta` es el sustantivo del aviso («duplicate», «old bookmark»…).
 */
async function borrarMarcadoresDeSalud(ids, etiqueta, alCerrar) {
  if (typeof cargarModuloPapelera === 'function') await cargarModuloPapelera();

  if (!ids || ids.length === 0) {
    anunciar('copiar-live', 'Nothing selected');
    return false;
  }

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

  if (typeof alCerrar === 'function') alCerrar();
  refrescarVistaActual();

  if (borrados > 0) {
    const quitados = descriptores.filter(
      (d) => d && d.parentId && idsBorrados.includes(String(d.id))
    );
    const idPapelera =
      typeof registrarPapeleraDeMarcadores === 'function'
        ? await registrarPapeleraDeMarcadores(quitados)
        : '';
    ofrecerDeshacer(
      'Removed ' + borrados + ' ' + etiqueta + (borrados === 1 ? '' : 's') + '.',
      typeof accionDeshacerConPapelera === 'function' &&
      typeof registrarPapeleraDeMarcadores === 'function'
        ? accionDeshacerConPapelera(idPapelera, descriptores)
        : () => restaurarMarcadores(descriptores)
    );
  }
  return borrados > 0;
}

/** Borra las carpetas vacías marcadas, una a una y con su Undo/papelera. */
async function borrarCarpetasVaciasSeleccionadas() {
  const ids = Array.from(estadoSalud.seleccionVacias || []);
  if (ids.length === 0) {
    anunciar('copiar-live', 'Nothing selected');
    return false;
  }
  cerrarSalud();
  let borradas = 0;
  for (const id of ids) {
    if (await borrarCarpetaConUndo(id)) borradas++;
  }
  return borradas > 0;
}

function cerrarSalud() {
  const modal = document.getElementById('salud-modal');
  if (!modal) return;

  estadoSalud.escaneando = false;
  estadoSalud.seleccionViejos = new Set();
  estadoSalud.seleccionSimilares = new Set();
  estadoSalud.seleccionHttps = new Set();
  estadoSalud.seleccionVacias = new Set();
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
  await borrarMarcadoresDeSalud(
    Array.from(estadoDuplicados.seleccion),
    'duplicate',
    cerrarDuplicados
  );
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

