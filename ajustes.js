/*
 * Copia de ajustes y sincronización opcional de Bookmarks Dashboard.
 *
 * Script clásico compartido: se carga ANTES que app.js y usa en tiempo de
 * ejecución sus globales (validadores de apariencia, guardar*, estado de
 * colores/notas/preferencias y descargarArchivo). La sincronización pide el
 * permiso storage sólo en el clic del botón; sin él no se lee ni se escribe.
 */

/* ------------------------------------------------- Copia de ajustes */

/*
 * Respaldo completo de lo local (apariencia, preferencias, colores, notas y
 * búsquedas guardadas) en un JSON. Importar_REEMPLAZA notas/colores/búsquedas
 * (no fusiona: un respaldo debe dejar el equipo como estaba) y sana cada campo
 * con los mismos validadores que el arranque, así que un fichero a mano no
 * puede colar un tema inexistente, una imagen fuera de la lista blanca ni
 * notas por encima de los topes.
 */
const AJUSTES_TIPO = 'bookmarks-dashboard-ajustes';
const AJUSTES_VERSION = 1;

function construirCopiaAjustes() {
  const colores = {};
  coloresCarpetas.forEach((color, id) => {
    colores[id] = color;
  });

  const notas = {};
  metadatosMarcadores.forEach((dato, id) => {
    notas[id] = {
      etiquetas: (dato.etiquetas || []).slice(),
      nota: dato.nota || '',
      t: dato.t || 0,
    };
  });

  return {
    tipo: AJUSTES_TIPO,
    version: AJUSTES_VERSION,
    generado: new Date().toISOString(),
    apariencia: {
      tema: apariencia.tema,
      acento: apariencia.acento,
      fondo: apariencia.fondo,
      imagen: apariencia.imagen || '',
      velo: apariencia.velo,
    },
    preferenciasUi: { ...preferenciasUi },
    vista: {
      raiz: { ...estadoVista.raiz },
      carpeta: { ...estadoVista.carpeta },
    },
    colores,
    notas,
    busquedasGuardadas: leerBusquedasGuardadas().slice(),
  };
}

/** Sanea una copia externa. Devuelve { ok, ajustes, errores }. */
function sanearCopiaAjustes(crudo) {
  const errores = [];
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) {
    return { ok: false, ajustes: null, errores: ['Not a settings file.'] };
  }
  if (crudo.tipo !== AJUSTES_TIPO) {
    return { ok: false, ajustes: null, errores: ['Not a Bookmarks Dashboard settings file.'] };
  }
  const version = Number(crudo.version) || 0;
  if (version > AJUSTES_VERSION) {
    return {
      ok: false,
      ajustes: null,
      errores: ['This file was made by a newer version of the extension.'],
    };
  }

  const ajustes = {};

  if (crudo.apariencia && typeof crudo.apariencia === 'object') {
    const origen = crudo.apariencia;
    const saneada = {};
    if (temaValido(origen.tema)) saneada.tema = origen.tema;
    if (acentoValido(origen.acento)) saneada.acento = origen.acento;
    const imagen = imagenSegura(typeof origen.imagen === 'string' ? origen.imagen : '');
    if (fondoValido(origen.fondo) && origen.fondo !== 'personal') {
      saneada.fondo = origen.fondo;
    } else if (origen.fondo === 'personal' && imagen) {
      saneada.fondo = 'personal';
    }
    if (imagen) saneada.imagen = imagen;
    if (origen.velo !== undefined) saneada.velo = veloDeAjuste(origen.velo);
    if (Object.keys(saneada).length > 0) ajustes.apariencia = saneada;
  }

  if (crudo.preferenciasUi && typeof crudo.preferenciasUi === 'object') {
    const origen = crudo.preferenciasUi;
    const saneada = {};
    if (DENSIDADES_UI.indexOf(origen.densidad) !== -1) saneada.densidad = origen.densidad;
    if (REJILLAS_UI.indexOf(origen.rejilla) !== -1) saneada.rejilla = origen.rejilla;
    if (origen.enlaces === 'nueva' || origen.enlaces === 'actual') {
      saneada.enlaces = origen.enlaces;
    }
    if (Object.keys(saneada).length > 0) ajustes.preferenciasUi = saneada;
  }

  if (crudo.vista && typeof crudo.vista === 'object') {
    const saneada = {};
    ['raiz', 'carpeta'].forEach((ambito) => {
      const dato = crudo.vista[ambito];
      if (!dato || typeof dato !== 'object') return;
      const limpio = {};
      if (ORDENES_DE_VISTA.indexOf(dato.orden) !== -1) limpio.orden = dato.orden;
      if (FILTROS_DE_VISTA.indexOf(dato.filtro) !== -1) limpio.filtro = dato.filtro;
      if (Object.keys(limpio).length > 0) saneada[ambito] = limpio;
    });
    if (Object.keys(saneada).length > 0) ajustes.vista = saneada;
  }

  if (crudo.colores && typeof crudo.colores === 'object' && !Array.isArray(crudo.colores)) {
    const saneados = {};
    let cuenta = 0;
    for (const id of Object.keys(crudo.colores)) {
      if (cuenta >= 5000) break;
      const color = crudo.colores[id];
      if (!id || id.length > 64 || COLORES_CARPETA.indexOf(color) === -1) continue;
      saneados[String(id)] = color;
      cuenta++;
    }
    ajustes.colores = saneados;
  }

  if (crudo.notas && typeof crudo.notas === 'object' && !Array.isArray(crudo.notas)) {
    const candidatas = [];
    for (const id of Object.keys(crudo.notas)) {
      if (!id || id.length > 64) continue;
      const dato = crudo.notas[id];
      if (!dato || typeof dato !== 'object') continue;

      const etiquetas = [];
      const vistos = new Set();
      if (Array.isArray(dato.etiquetas)) {
        for (const etiqueta of dato.etiquetas) {
          const limpia = String(etiqueta || '').trim().slice(0, MAX_ETIQUETA_LARGO);
          if (!limpia || vistos.has(limpia.toLowerCase())) continue;
          vistos.add(limpia.toLowerCase());
          etiquetas.push(limpia);
          if (etiquetas.length >= MAX_ETIQUETAS) break;
        }
      }

      const nota = String(dato.nota || '').slice(0, MAX_NOTA).trim();
      if (etiquetas.length === 0 && !nota) continue;

      candidatas.push({
        id: String(id),
        etiquetas,
        nota,
        t: Number.isFinite(Number(dato.t)) ? Number(dato.t) : 0,
      });
    }
    candidatas.sort((a, b) => b.t - a.t);
    const saneadas = {};
    for (const candidata of candidatas.slice(0, MAX_METADATOS)) {
      saneadas[candidata.id] = {
        etiquetas: candidata.etiquetas,
        nota: candidata.nota,
        t: candidata.t,
      };
    }
    ajustes.notas = saneadas;
  }

  if (Array.isArray(crudo.busquedasGuardadas)) {
    ajustes.busquedasGuardadas = crudo.busquedasGuardadas
      .filter((q) => typeof q === 'string' && q.trim().length >= BUSQUEDA_MIN_CARACTERES)
      .map((q) => q.trim().slice(0, 200))
      .slice(0, MAX_BUSQUEDAS_GUARDADAS);
  }

  return { ok: true, ajustes, errores };
}

/** Aplica una copia ya saneada y repinta lo que muestra esos datos. */
function aplicarAjustesNormalizados(ajustes) {
  if (!ajustes) return false;
  let tocado = false;

  if (ajustes.apariencia) {
    Object.assign(apariencia, ajustes.apariencia);
    guardarApariencia();
    aplicarApariencia();
    tocado = true;
  }

  if (ajustes.preferenciasUi) {
    Object.assign(preferenciasUi, ajustes.preferenciasUi);
    guardarPreferenciasUi();
    aplicarPreferenciasUi();
    tocado = true;
  }

  if (ajustes.vista) {
    ['raiz', 'carpeta'].forEach((ambito) => {
      if (ajustes.vista[ambito]) Object.assign(estadoVista[ambito], ajustes.vista[ambito]);
    });
    guardarPreferenciasDeVista();
    if (typeof sincronizarControlesDeVista === 'function') sincronizarControlesDeVista();
    tocado = true;
  }

  if (ajustes.colores) {
    coloresCarpetas = new Map(Object.entries(ajustes.colores));
    guardarColoresCarpetas();
    pintarArbolCarpetas();
    actualizarColoresDeTarjetas();
    tocado = true;
  }

  if (ajustes.notas) {
    metadatosMarcadores = new Map(
      Object.entries(ajustes.notas).map(([id, dato]) => [
        id,
        { etiquetas: dato.etiquetas, nota: dato.nota, t: dato.t },
      ])
    );
    guardarMetadatosDeMarcadores();
    actualizarMetadatosDeTarjetas();
    tocado = true;
  }

  if (ajustes.busquedasGuardadas) {
    guardarBusquedasGuardadas(ajustes.busquedasGuardadas);
    tocado = true;
  }

  return tocado;
}

function exportarAjustes() {
  const texto = JSON.stringify(construirCopiaAjustes(), null, 2);
  const ok = descargarArchivo('bookmarks-dashboard-settings.json', texto, 'application/json');
  anunciar('copiar-live', ok ? 'Settings exported' : 'Export is not available in this browser');
  return ok;
}

async function importarAjustesDesdeArchivo(file) {
  if (!file) return false;

  let texto = '';
  try {
    texto = await file.text();
  } catch (_) {
    anunciar('copiar-live', 'That file could not be read');
    return false;
  }

  let crudo;
  try {
    crudo = JSON.parse(texto);
  } catch (_) {
    anunciar('copiar-live', 'That settings file is not valid JSON');
    return false;
  }

  const resultado = sanearCopiaAjustes(crudo);
  if (!resultado.ok) {
    anunciar('copiar-live', resultado.errores[0] || 'Invalid settings file');
    return false;
  }

  aplicarAjustesNormalizados(resultado.ajustes);
  anunciar('copiar-live', 'Settings imported');
  return true;
}

function initAjustes() {
  const exportar = document.getElementById('ajustes-exportar');
  if (exportar) exportar.addEventListener('click', () => exportarAjustes());

  const importar = document.getElementById('ajustes-importar');
  const input = document.getElementById('ajustes-input');
  if (importar && input) {
    importar.addEventListener('click', () => input.click());
  }

  if (input) {
    input.addEventListener('change', () => {
      const elegido = input.files && input.files[0] ? input.files[0] : null;
      input.value = '';
      if (elegido) void importarAjustesDesdeArchivo(elegido);
    });
  }

  const sync = document.getElementById('sync-activar');
  if (sync) sync.addEventListener('click', () => void alternarSincronizacion());
  pintarBotonSync();
}

/*
 * Sincronización opcional entre equipos (chrome.storage.sync).
 *
 * El permiso `storage` es OPCIONAL: la extensión se instala sin él (sin
 * aviso en la ficha) y sólo se pide con el botón Sync, en el gesto del clic.
 * Se sincroniza lo pequeño —apariencia sin foto, preferencias, vista y
 * colores— porque la cuota es de 100 KB totales; las notas viajan troceadas
 * en claves aparte (ajustesSyncNotas0..N, ver trocearNotasSync). Gana lo más
 * reciente (guardadoEn): cada equipo recuerda la marca que ya aplicó o subió
 * y no reaplica lo mismo ni entra en bucle al aplicar.
 */
const CLAVE_SYNC_TS = 'ajustesSyncLocalTs';
let sincronizacionActiva = false;
let sincronizandoAplicando = false;
let temporizadorSync = null;
/* Notas que la última subida dejó fuera por cuota (para que se vea, no se calle). */
let ultimasNotasSinSincronizar = 0;

function storageSyncDisponible() {
  try {
    return !!(
      typeof chrome !== 'undefined' &&
      chrome.storage &&
      chrome.storage.sync &&
      typeof chrome.storage.sync.set === 'function' &&
      typeof chrome.storage.sync.get === 'function'
    );
  } catch (_) {
    return false;
  }
}

function permisoStorageSync() {
  return new Promise((resolver) => {
    try {
      if (
        typeof chrome === 'undefined' ||
        !chrome.permissions ||
        typeof chrome.permissions.contains !== 'function'
      ) {
        resolver(false);
        return;
      }
      const r = chrome.permissions.contains({ permissions: ['storage'] }, (ok) =>
        resolver(!!ok)
      );
      if (r && typeof r.then === 'function') r.then((ok) => resolver(!!ok), () => resolver(false));
    } catch (_) {
      resolver(false);
    }
  });
}

function pedirPermisoStorageSync() {
  return new Promise((resolver) => {
    try {
      if (
        typeof chrome === 'undefined' ||
        !chrome.permissions ||
        typeof chrome.permissions.request !== 'function'
      ) {
        resolver(false);
        return;
      }
      const r = chrome.permissions.request({ permissions: ['storage'] }, (ok) =>
        resolver(!!ok)
      );
      if (r && typeof r.then === 'function') r.then((ok) => resolver(!!ok), () => resolver(false));
    } catch (_) {
      resolver(false);
    }
  });
}

function quitarPermisoStorageSync() {
  return new Promise((resolver) => {
    try {
      if (
        typeof chrome === 'undefined' ||
        !chrome.permissions ||
        typeof chrome.permissions.remove !== 'function'
      ) {
        resolver(false);
        return;
      }
      const r = chrome.permissions.remove({ permissions: ['storage'] }, (ok) =>
        resolver(!!ok)
      );
      if (r && typeof r.then === 'function') r.then((ok) => resolver(!!ok), () => resolver(false));
    } catch (_) {
      resolver(false);
    }
  });
}

function leerAjustesRemotos() {
  return new Promise((resolver) => {
    if (!storageSyncDisponible()) {
      resolver(null);
      return;
    }
    const alLeer = (datos) => {
      if (!datos || !datos.ajustesSync) {
        resolver(null);
        return;
      }
      const payload = datos.ajustesSync;
      const n = payload.notasSync ? Number(payload.notasSync.trozos) || 0 : 0;
      if (n > 0) {
        // Solo se adjuntan si están TODOS los trozos declarados: aplicar un
        // subconjunto reemplazaría las notas locales por la parte que llegó.
        // Cada trozo puede venir en formato denso (array de tuplas
        // [id, etiquetas, nota, t]) o en el formato objeto anterior.
        const notas = {};
        let encontrados = 0;
        for (let i = 0; i < n; i++) {
          const trozo = datos['ajustesSyncNotas' + i];
          if (!trozo || typeof trozo !== 'object') continue;
          encontrados++;
          if (Array.isArray(trozo)) {
            for (const tupla of trozo) {
              if (Array.isArray(tupla) && tupla.length >= 4) {
                notas[String(tupla[0])] = {
                  etiquetas: Array.isArray(tupla[1]) ? tupla[1] : [],
                  nota: String(tupla[2] || ''),
                  t: Number(tupla[3]) || 0,
                };
              }
            }
          } else {
            Object.assign(notas, trozo);
          }
        }
        if (encontrados === n) payload.notas = notas;
      }
      resolver(payload);
    };
    try {
      const r = chrome.storage.sync.get(null, alLeer);
      if (r && typeof r.then === 'function') r.then(alLeer, () => resolver(null));
    } catch (_) {
      resolver(null);
    }
  });
}

function escribirAjustesRemotos(datos, trozos, anterior) {
  return new Promise((resolver) => {
    if (!storageSyncDisponible()) {
      resolver(false);
      return;
    }

    const objeto = { ajustesSync: datos };
    (trozos || []).forEach((trozo, i) => {
      objeto['ajustesSyncNotas' + i] = trozo;
    });

    const acabar = (ok) => {
      if (!ok) {
        resolver(false);
        return;
      }
      // Trozo que sobren de una subida anterior: se retiran tras escribir.
      const viejos =
        anterior && anterior.notasSync ? Number(anterior.notasSync.trozos) || 0 : 0;
      const nuevos = (trozos || []).length;
      if (viejos > nuevos && typeof chrome.storage.sync.remove === 'function') {
        const sobrantes = [];
        for (let i = nuevos; i < viejos; i++) sobrantes.push('ajustesSyncNotas' + i);
        try {
          const r = chrome.storage.sync.remove(sobrantes, () => resolver(true));
          if (r && typeof r.then === 'function') {
            r.then(() => resolver(true), () => resolver(true));
          }
        } catch (_) {
          resolver(true);
        }
        return;
      }
      resolver(true);
    };

    try {
      const r = chrome.storage.sync.set(objeto, () => acabar(true));
      if (r && typeof r.then === 'function') r.then(() => acabar(true), () => acabar(false));
    } catch (_) {
      resolver(false);
    }
  });
}

function marcaLocalSync() {
  try {
    return Number(localStorage.getItem(CLAVE_SYNC_TS)) || 0;
  } catch (_) {
    return 0;
  }
}

function guardarMarcaSync(ts) {
  try {
    localStorage.setItem(CLAVE_SYNC_TS, String(ts));
  } catch (_) {
    // Sin almacenamiento la marca vale sólo para esta pestaña.
  }
}

/*
 * Notas sincronizadas por trozos: la cuota es de 8 KB por ítem y 100 KB en
 * total, así que el mapa de notas viaja partido en claves
 * ajustesSyncNotas0..N (cada una <= 6000 bytes) y el pago principal solo
 * lleva el manifiesto { trozos }. Van las más recientes primero; lo que no
 * cabe no se sincroniza (sigue local y en la copia exportable).
 */
const SYNC_NOTAS_MAX_TROZOS = 12;
const SYNC_NOTAS_MAX_BYTES_TROZO = 6000;
const SYNC_NOTAS_MAX_BYTES_TOTAL = 90000;

function longitudEnBytes(texto) {
  try {
    return unescape(encodeURIComponent(String(texto))).length;
  } catch (_) {
    return String(texto).length;
  }
}

function trocearNotasSync() {
  const ordenadas = [...metadatosMarcadores.entries()].sort(
    (a, b) => (b[1].t || 0) - (a[1].t || 0)
  );

  // Formato denso: cada nota es [id, etiquetas, nota, t] en vez de un objeto
  // {"id":{"etiquetas":…,"nota":…,"t":…}} — ahorra ~30-40 % por nota y caben
  // más en la misma cuota. Al leer se acepta también el formato objeto viejo.
  const trozosTodos = [];
  let actual = [];
  for (const [id, dato] of ordenadas) {
    const tupla = [
      String(id),
      (dato.etiquetas || []).slice(),
      dato.nota || '',
      dato.t || 0,
    ];
    const prueba = actual.concat([tupla]);
    if (longitudEnBytes(JSON.stringify(prueba)) > SYNC_NOTAS_MAX_BYTES_TROZO) {
      if (actual.length > 0) trozosTodos.push(actual);
      actual = [];
      if (longitudEnBytes(JSON.stringify([tupla])) > SYNC_NOTAS_MAX_BYTES_TROZO) {
        continue;
      }
    }
    actual.push(tupla);
  }
  if (actual.length > 0) trozosTodos.push(actual);

  const trozos = [];
  let total = 0;
  for (const trozo of trozosTodos) {
    if (trozos.length >= SYNC_NOTAS_MAX_TROZOS) break;
    const bytes = longitudEnBytes(JSON.stringify(trozo));
    if (total + bytes > SYNC_NOTAS_MAX_BYTES_TOTAL) break;
    trozos.push(trozo);
    total += bytes;
  }

  const incluidos = trozos.reduce((n, trozo) => n + trozo.length, 0);
  ultimasNotasSinSincronizar = Math.max(0, ordenadas.length - incluidos);
  return trozos;
}

function construirPayloadSync() {
  const colores = {};
  coloresCarpetas.forEach((color, id) => {
    colores[id] = color;
  });

  const payload = {
    version: 1,
    guardadoEn: Date.now(),
    apariencia: {
      tema: apariencia.tema,
      acento: apariencia.acento,
      fondo: apariencia.fondo === 'personal' ? 'ninguno' : apariencia.fondo,
      velo: apariencia.velo,
    },
    preferenciasUi: { ...preferenciasUi },
    vista: {
      raiz: { ...estadoVista.raiz },
      carpeta: { ...estadoVista.carpeta },
    },
    colores,
  };

  const trozos = trocearNotasSync();
  if (trozos.length > 0) payload.notasSync = { trozos: trozos.length };

  try {
    if (JSON.stringify(payload).length > 90000) return null;
  } catch (_) {
    return null;
  }
  return { payload, trozos };
}

function programarSyncAjustes() {
  if (!sincronizacionActiva || sincronizandoAplicando) return;
  clearTimeout(temporizadorSync);
  temporizadorSync = setTimeout(() => {
    void sincronizarAjustesAhora();
  }, 500);
}

async function sincronizarAjustesAhora() {
  if (!sincronizacionActiva) return false;
  const paquete = construirPayloadSync();
  if (!paquete || !paquete.payload) return false;
  const anterior = await leerAjustesRemotos();
  const ok = await escribirAjustesRemotos(paquete.payload, paquete.trozos, anterior);
  if (ok) guardarMarcaSync(paquete.payload.guardadoEn);
  pintarBotonSync();
  return ok;
}

async function aplicarAjustesRemotos(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const ts = Number(payload.guardadoEn) || 0;
  if (ts <= marcaLocalSync()) return false;

  const copia = {
    tipo: AJUSTES_TIPO,
    version: 1,
    apariencia: payload.apariencia,
    preferenciasUi: payload.preferenciasUi,
    vista: payload.vista,
    colores: payload.colores,
    notas: payload.notas,
  };
  const resultado = sanearCopiaAjustes(copia);
  if (!resultado.ok) return false;

  sincronizandoAplicando = true;
  try {
    aplicarAjustesNormalizados(resultado.ajustes);
  } finally {
    sincronizandoAplicando = false;
  }
  guardarMarcaSync(ts);
  return true;
}

function pintarBotonSync() {
  const boton = document.getElementById('sync-activar');
  if (!boton) return;
  const fuera = sincronizacionActiva ? ultimasNotasSinSincronizar : 0;
  boton.textContent = sincronizacionActiva
    ? 'Sync settings: On' +
      (fuera > 0 ? ` (${fuera} ${fuera === 1 ? 'note' : 'notes'} not synced)` : '')
    : 'Sync settings: Off';
  boton.setAttribute('aria-pressed', sincronizacionActiva ? 'true' : 'false');
  boton.title =
    fuera > 0
      ? fuera +
        (fuera === 1 ? ' note does' : ' notes do') +
        ' not fit the sync quota and stays only on this device'
      : '';
}

async function alternarSincronizacion() {
  if (sincronizacionActiva) {
    sincronizacionActiva = false;
    await quitarPermisoStorageSync();
    pintarBotonSync();
    anunciar('copiar-live', 'Settings sync off on this device');
    return;
  }

  if (!storageSyncDisponible()) {
    anunciar('copiar-live', 'Settings sync is not available in this browser');
    return;
  }

  const concedido = await pedirPermisoStorageSync();
  if (!concedido) {
    anunciar('copiar-live', 'Storage permission was not granted');
    return;
  }

  sincronizacionActiva = true;
  pintarBotonSync();
  const subido = await sincronizarAjustesAhora();
  anunciar(
    'copiar-live',
    subido ? 'Settings sync on: this device now uploads its settings' : 'Settings sync on'
  );
}

async function initSincronizacion() {
  if (!storageSyncDisponible()) {
    sincronizacionActiva = false;
    pintarBotonSync();
    return;
  }

  sincronizacionActiva = await permisoStorageSync();
  pintarBotonSync();
  if (!sincronizacionActiva) return;

  const remoto = await leerAjustesRemotos();
  await aplicarAjustesRemotos(remoto);
}

