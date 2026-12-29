/*
 * Tema y apariencia de Bookmarks Dashboard: estado, validadores y aplicación.
 *
 * Script clásico DIFERIDO: se pide en idle (initTheme aplica la apariencia,
 * engancha el interruptor de la cabecera y sigue la preferencia del sistema)
 * o al primer uso (panel de Apariencia, Ajustes). La UI del panel y la imagen
 * de fondo propia viven en apariencia.js, que se carga DESPUÉS de este módulo.
 * Usa en tiempo de ejecución los globales del núcleo (document, localStorage,
 * theme-init.js / APARIENCIA_LIMITES, programarSyncAjustes...).
 */

// ---------------------------------------------------------------------- Tema
/*
 * El interruptor rápido de la cabecera (dark/light) y el panel de apariencia
 * (temas, color de adorno y fondo de pantalla) comparten estado: el objeto
 * `apariencia`. El interruptor NO es otro sistema de tema, es un atajo que
 * cambia el tema por su equivalente de modo, y por eso guarda además el último
 * tema oscuro y el último claro (themeModeDark / themeModeLight).
 */
function initTheme() {
  const toggle = document.getElementById('checkbox');

  leerAparienciaGuardada();
  // Con preview, el primer pintado ya salió con la copia pequeña que puso
  // theme-init.js: aquí se vuelve a aplicar esa misma y la foto completa se
  // programa para después de `load` + dos frames, fuera del primer pintado.
  // La foto completa puede estar en localStorage (versiones anteriores o
  // navegadores sin IndexedDB) o en IndexedDB (se lee de forma asíncrona).
  const hayPreview = !!(apariencia.fondo === 'personal' && apariencia.imagenPreview &&
    (apariencia.imagen || imagenPendienteDeBd));
  aplicarSoloPreview = hayPreview;
  aplicarApariencia();
  if (imagenPendienteDeBd) {
    cargarImagenCompletaDeFondo().then((ok) => {
      if (!ok) return;
      if (hayPreview) programarFondoCompleto();
      else aplicarApariencia();
    }).catch(() => {});
  } else if (apariencia.fondo === 'personal' && apariencia.imagen) {
    if (hayPreview) programarFondoCompleto();
    // Fotos guardadas en localStorage (versiones anteriores o sin IndexedDB):
    // se genera el preview si falta y se migra la copia completa a IndexedDB.
    programarMigracionFondoALaBd();
  }

  if (!toggle) return;

  // theme-init.js ya dejó data-theme en el <html> antes del pintado; aquí sólo
  // se sincroniza el interruptor con el tema que hay puesto.
  actualizarInterruptorDeTema();

  toggle.addEventListener('change', (e) => {
    const modo = e.target.checked ? 'dark' : 'light';
    cambiarDeModo(modo);
  });

  // Si el usuario nunca eligió manualmente, seguir la preferencia del sistema.
  // matchMedia puede no existir en entornos recortados (theme-init.js ya lo
  // contempla): sin él, el interruptor sigue funcionando y no se cae.
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  if (!mq) return;
  const alCambiarPreferencia = (e) => {
    if (aparienciaLeer(APARIENCIA.claves.tema)) return; // hay elección explícita

    elegirTema(e.matches ? 'dark' : 'light', { delSistema: true });
    actualizarInterruptorDeTema();
  };

  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', alCambiarPreferencia);
  else if (typeof mq.addListener === 'function') mq.addListener(alCambiarPreferencia);
}

// ------------------------------------------------------------- Apariencia

/*
 * Temas, colores de adorno y fondo de pantalla.
 *
 * theme-init.js es quien tiene las listas válidas y los topes (las necesita él
 * solo para poder pintar el fondo ANTES del primer pintado) y las expone en
 * APARIENCIA_LIMITES. Aquí se lee ese objeto: sin él, app.js sigue funcionando
 * con los dos temas de siempre y sin opción de imagen propia. Así no hay dos
 * listas de opciones que puedan descuadrarse.
 */
const APARIENCIA_SIN_TEMA_INICIAL = {
  claves: {
    tema: 'theme',
    acento: 'themeAccent',
    fondo: 'themeWallpaper',
    imagen: 'themeWallpaperImage',
    imagenPreview: 'themeWallpaperPreview',
    velo: 'themeWallpaperVeil',
    temaModoOscuro: 'themeModeDark',
    temaModoClaro: 'themeModeLight',
  },
  opciones: { tema: ['dark', 'light'], acento: [], fondo: ['ninguno'] },
  modo: { dark: 'dark', light: 'light' },
  topes: {
    pesoDeFicheroBytes: 2 * 1024 * 1024,
    caracteresDeImagen: 200000,
    caracteresDePreview: 200000,
    ladoPreview: 480,
    calidadPreview: 0.55,
    ladoMaximoAlRecomprimir: 1200,
    calidadAlRecomprimir: 0.8,
    veloMinimo: 0.1,
    veloMaximo: 0.9,
    veloPorDefecto: 0.55,
  },
};

const APARIENCIA = (typeof APARIENCIA_LIMITES === 'object' && APARIENCIA_LIMITES)
  ? APARIENCIA_LIMITES
  : APARIENCIA_SIN_TEMA_INICIAL;

/** Nombres legibles (en inglés, como el resto de la interfaz). */
const NOMBRES_DE_TEMA = {
  dark: 'Midnight',
  light: 'Paper',
  pitch: 'Pitch black',
  slate: 'Slate',
  sepia: 'Sepia',
  forest: 'Forest',
};

const NOMBRES_DE_ACENTO = {
  blue: 'Blue',
  teal: 'Teal',
  green: 'Green',
  purple: 'Purple',
  pink: 'Pink',
  amber: 'Amber',
};

const NOMBRES_DE_FONDO = {
  ninguno: 'No background',
  wave: 'Wave',
  aurora: 'Aurora',
  ember: 'Ember',
  mesh: 'Mesh',
  personal: 'Own picture',
};

const ACENTO_SIN_ACENTO = 'blue';

/** Estado de apariencia: es LO QUE HAY EN PANTALLA, no un inventario guardado. */
const apariencia = {
  tema: 'dark',
  acento: ACENTO_SIN_ACENTO,
  fondo: 'ninguno',
  imagen: '',
  imagenPreview: '',
  velo: 0.55,
};

// --- Acceso al almacenamiento, con guarda: sin localStorage la UI sigue vale.

function aparienciaLeer(clave) {
  try {
    return localStorage.getItem(clave);
  } catch (_) {
    return null;
  }
}

/*
 * Memoria de lo que YA está escrito: la última foto dejada en el almacén y la
 * última dejada puesta en la variable --fondo-image del <html>. Sirve para no
 * reescribir dos veces la misma cadena.
 *
 * No es un detalle pequeño: la foto propia puede llegar a 1.500.000 caracteres y
 * el mando de intensidad dispara entre 30 y 60 eventos por segundo de arrastre.
 * Medido en Chrome real: 8,7 ms por evento con foto puesta frente a 0,06 ms sin
 * ella, todo el coste en volver a serializar y guardar la foto entera.
 */
let ultimaImagenGuardada = null;
let ultimaImagenAplicada = null;
let ultimaPreviewGuardada = null;
// Verdadero solo entre initTheme y el momento de aplicar la foto completa:
// aplicarApariencia usa entonces el preview y no la imagen de 1,5 MB.
let aplicarSoloPreview = false;
// La foto completa vive en IndexedDB (clave propia del origen de la extensión)
// cuando hay preview; localStorage solo guarda el preview pequeño. Sin
// IndexedDB (tests, navegadores limitados) se cae a localStorage como antes.
let imagenEnBd = false;
let imagenPendienteDeBd = false;
let temporizadorMigracionFondo = null;

const BD_APARIENCIA_NOMBRE = 'bookmarks-dashboard-apariencia';
const BD_APARIENCIA_VERSION = 1;
const BD_APARIENCIA_ALMACEN = 'fondo';
const BD_APARIENCIA_CLAVE = 'imagen';

/** Devuelve false si escribir es imposible (sin almacenamiento o sin cuota). */
function aparienciaEscribir(clave, valor) {
  try {
    localStorage.setItem(clave, String(valor));
    return true;
  } catch (_) {
    return false;
  }
}

function aparienciaQuitar(clave) {
  // Borrar la foto del almacén invalida la memoria: si no, la próxima vez que la
  // misma cadena vuelva a estar en el estado se daría por escrita y no se guardaría.
  // Pasa de verdad al restablecer la apariencia y volver a subir la misma foto.
  if (APARIENCIA.claves && clave === APARIENCIA.claves.imagen) ultimaImagenGuardada = null;
  if (APARIENCIA.claves && clave === APARIENCIA.claves.imagenPreview) ultimaPreviewGuardada = null;
  try {
    if (typeof localStorage.removeItem === 'function') localStorage.removeItem(clave);
    else localStorage.setItem(clave, '');
  } catch (_) {
    /* sin almacenamiento: da igual, el atributo ya se ha quitado del DOM */
  }
}

// --- Validación: TODO lo que entra por clave pasa por las listas de theme-init.

function temaValido(clave) {
  return esOpcionDe('tema', clave);
}

function acentoValido(clave) {
  return esOpcionDe('acento', clave);
}

function fondoValido(clave) {
  return esOpcionDe('fondo', clave);
}

function esOpcionDe(familia, valor) {
  const listas = APARIENCIA.opciones || {};
  return typeof valor === 'string' && Array.isArray(listas[familia]) && listas[familia].indexOf(valor) !== -1;
}

function modoDeTema(clave) {
  const mapa = APARIENCIA.modo || {};
  return mapa[clave] === 'light' ? 'light' : 'dark';
}

function nombreDeTema(clave) { return NOMBRES_DE_TEMA[clave] || clave; }
function nombreDeAcento(clave) { return NOMBRES_DE_ACENTO[clave] || clave; }
function nombreDeFondo(clave) { return NOMBRES_DE_FONDO[clave] || clave; }

/** La data URL saneada (o cadena vacía si no es una imagen admitida). */
function imagenSegura(valor) {
  if (typeof APARIENCIA.sanearImagen !== 'function') return '';
  const sana = APARIENCIA.sanearImagen(valor);
  return typeof sana === 'string' ? sana : '';
}

/** Preview de arranque saneado (lista blanca + tope pequeño). */
function imagenPreviewSegura(valor) {
  if (typeof valor !== 'string') return '';
  const recortada = valor.trim();
  if (!recortada) return '';
  if (typeof APARIENCIA.sanearImagenPreview === 'function') {
    const sana = APARIENCIA.sanearImagenPreview(recortada);
    return typeof sana === 'string' ? sana : '';
  }
  const tope = Number((APARIENCIA.topes || {}).caracteresDePreview) || 0;
  if (tope && recortada.length > tope) return '';
  if (!/^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(recortada)) return '';
  return recortada;
}

function veloDeAjuste(valor) {
  if (typeof APARIENCIA.veloValido !== 'function') return 0.55;
  const velo = APARIENCIA.veloValido(valor);
  /*
   * Se queda en centésimas: el mando de intensidad va de 10 en 10 (fuerza), así
   * que el velo nunca necesita más precisión. Sin el redondeo, la vuelta de un
   * valor del slider da colas de coma flotante (1 - 70/100 = 0.30000000000000004)
   * y entonces lo guardado en localStorage y el --fondo-veil-alpha pintado por
   * CSSOM no cuadran con lo que se comprueba en las pruebas.
   */
  return Math.round(velo * 100) / 100;
}

// --- Lectura y escritura de lo guardado.

function leerAparienciaGuardada() {
  const claves = APARIENCIA.claves;

  const temaGuardado = aparienciaLeer(claves.tema);
  apariencia.tema = temaValido(temaGuardado) ? temaGuardado : 'dark';

  const acentoGuardado = aparienciaLeer(claves.acento);
  apariencia.acento = acentoValido(acentoGuardado) ? acentoGuardado : ACENTO_SIN_ACENTO;

  // La imagen se sanea SIEMPRE al recuperar: quien escriba a mano en
  // localStorage tampoco se salta la lista blanca de imágenes.
  apariencia.imagen = imagenSegura(aparienciaLeer(claves.imagen));
  apariencia.imagenPreview = imagenPreviewSegura(aparienciaLeer(claves.imagenPreview));

  // Lo leído viene del almacén, así que ya está escrito ahí: la memoria arranca
  // diciéndolo, y el primer guardado no vuelve a escribir 1.500.000 de caracteres.
  ultimaImagenGuardada = apariencia.imagen || null;
  ultimaPreviewGuardada = apariencia.imagenPreview || null;
  // Si solo hay preview en localStorage, la copia completa está en IndexedDB y
  // se leerá en initTheme sin bloquear el primer pintado.
  imagenEnBd = !apariencia.imagen && !!apariencia.imagenPreview;
  imagenPendienteDeBd = imagenEnBd;

  const fondoGuardado = aparienciaLeer(claves.fondo);
  apariencia.fondo = fondoValido(fondoGuardado) && fondoGuardado !== 'ninguno' ? fondoGuardado : 'ninguno';
  if (apariencia.fondo === 'personal' && !apariencia.imagen && !apariencia.imagenPreview) {
    apariencia.fondo = 'ninguno';
  }

  apariencia.velo = veloDeAjuste(aparienciaLeer(claves.velo));
}

/**
 * Escribe el estado actual. Devuelve false si la imagen no cabía en el almacén.
 *
 * La foto NO se reescribe si ya está guardada tal cual (vease la memoria de
 * arriba): es lo que costaba 8,7 ms en cada evento del arrastre del mando de
 * intensidad.
 */
function guardarApariencia() {
  const claves = APARIENCIA.claves;
  const topes = APARIENCIA.topes || {};

  // `tema` es la clave de siempre: no se borra ni se le cambia el formato.
  aparienciaEscribir(claves.tema, apariencia.tema);
  aparienciaEscribir(claves.acento, apariencia.acento);
  aparienciaEscribir(claves.velo, String(apariencia.velo));

  let cupo = true;
  if (apariencia.fondo === 'ninguno') {
    aparienciaQuitar(claves.fondo);
    aparienciaQuitar(claves.imagen);
    aparienciaQuitar(claves.imagenPreview);
    if (imagenEnBd || imagenPendienteDeBd) {
      imagenEnBd = false;
      imagenPendienteDeBd = false;
      if (typeof indexedDB !== 'undefined') void borrarImagenFondoEnBd();
    }
  } else {
    aparienciaEscribir(claves.fondo, apariencia.fondo);
    if (apariencia.fondo === 'personal') {
      // Techo extra aquí, además del regex: la data URL entra justita en el
      // techo de la hoja de caracteres y localStorage ronda 5 MB por origen.
      const largo = (apariencia.imagen || '').length;
      const tope = topes.caracteresDeImagen || 0;
      if (imagenPendienteDeBd && !apariencia.imagen) {
        // La copia completa aún se está leyendo de IndexedDB: no se toca.
        cupo = true;
      } else if (!apariencia.imagen || largo > tope) {
        cupo = false;
      } else if (imagenEnBd) {
        // La copia completa vive en IndexedDB; en localStorage solo el preview.
        if (ultimaImagenGuardada !== null) aparienciaQuitar(claves.imagen);
        ultimaImagenGuardada = null;
      } else {
        const yaEscrita = !!apariencia.imagen && apariencia.imagen === ultimaImagenGuardada;
        if (!yaEscrita && !aparienciaEscribir(claves.imagen, apariencia.imagen)) {
          cupo = false;
        }
        if (cupo) ultimaImagenGuardada = apariencia.imagen;
      }
      if (!cupo) {
        aparienciaQuitar(claves.imagen);
        aparienciaQuitar(claves.imagenPreview);
        aparienciaQuitar(claves.fondo);
        if (imagenEnBd || imagenPendienteDeBd) {
          imagenEnBd = false;
          imagenPendienteDeBd = false;
          if (typeof indexedDB !== 'undefined') void borrarImagenFondoEnBd();
        }
      } else if (claves.imagenPreview) {
        // El preview es opcional: si no se puede escribir, la foto sigue
        // funcionando (se leerá la completa en el arranque siguiente).
        const preview = apariencia.imagenPreview || '';
        if (preview !== (ultimaPreviewGuardada || '')) {
          if (!preview) {
            aparienciaQuitar(claves.imagenPreview);
          } else if (aparienciaEscribir(claves.imagenPreview, preview)) {
            ultimaPreviewGuardada = preview;
          }
        }
      }
    } else {
      aparienciaQuitar(claves.imagen);
      aparienciaQuitar(claves.imagenPreview);
      if (imagenEnBd || imagenPendienteDeBd) {
        imagenEnBd = false;
        imagenPendienteDeBd = false;
        if (typeof indexedDB !== 'undefined') void borrarImagenFondoEnBd();
      }
    }
  }

  // El interruptor de la cabecera necesita saber a qué tema volver en cada modo.
  const ultimoDelModo = modoDeTema(apariencia.tema) === 'dark' ? claves.temaModoOscuro : claves.temaModoClaro;
  aparienciaEscribir(ultimoDelModo, apariencia.tema);

  if (typeof programarSyncAjustes === 'function') programarSyncAjustes();
  return cupo;
}

/**
 * Aplica la foto completa cuando el primer pintado ya salió con el preview:
 * espera a `load` y a dos frames (el primero aún puede caer antes del primer
 * paint; el segundo ya no). Si la página no está completa se engancha a load.
 */
function programarFondoCompleto() {
  const aplicar = () => {
    aplicarSoloPreview = false;
    if (apariencia.fondo === 'personal') aplicarApariencia();
  };
  const enFrames = () => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(aplicar));
    } else {
      setTimeout(aplicar, 60);
    }
  };
  if (typeof document !== 'undefined' && document.readyState === 'complete') {
    enFrames();
  } else if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('load', enFrames, { once: true });
  } else {
    enFrames();
  }
}

/**
 * Ejecuta una tarea de imagen en fondo-worker.js. Devuelve null si no hay
 * Worker, si el worker falla o si tarda más que el tope; el llamador cae
 * entonces al canvas del hilo principal.
 */
function tareaEnWorkerFondo(mensaje, timeoutMs = 15000) {
  return new Promise((resolver) => {
    if (typeof Worker !== 'function') {
      resolver(null);
      return;
    }
    let trabajador = null;
    let terminado = false;
    let temporizador = null;
    const acabar = (valor) => {
      if (terminado) return;
      terminado = true;
      if (temporizador) clearTimeout(temporizador);
      if (trabajador) {
        try { trabajador.terminate(); } catch (_) { /* ya terminado */ }
      }
      resolver(valor || null);
    };
    try {
      trabajador = new Worker('fondo-worker.js');
      trabajador.onmessage = (e) => {
        const datos = e && e.data;
        acabar(datos && datos.ok ? datos : null);
      };
      trabajador.onerror = () => acabar(null);
      const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : 15000;
      temporizador = setTimeout(() => acabar(null), ms);
      if (temporizador && temporizador.unref) temporizador.unref();
      trabajador.postMessage(mensaje);
    } catch (_) {
      acabar(null);
    }
  });
}

/**
 * Recompresión completa + preview en el Worker (una sola carga de la imagen).
 * Devuelve { recortada, preview } o null si el Worker no está disponible/falla.
 */
function procesarFondoEnWorker(dataUrl) {
  if (typeof Worker !== 'function' || typeof dataUrl !== 'string' || !dataUrl) {
    return Promise.resolve(null);
  }
  const topes = APARIENCIA.topes || {};
  return tareaEnWorkerFondo({
    dataUrl,
    hacerCompleta: true,
    ladoMaximo: Number(topes.ladoMaximoAlRecomprimir) || 1920,
    calidad: Number(topes.calidadAlRecomprimir) || 0.82,
    ladoPreview: Number(topes.ladoPreview) || 480,
    calidadPreview: Number(topes.calidadPreview) || 0.55,
    caracteresPreview: Number(topes.caracteresDePreview) || 200000,
  }, 15000).then((res) => (res ? {
    recortada: typeof res.recortada === 'string' ? res.recortada : '',
    preview: typeof res.preview === 'string' ? res.preview : '',
  } : null));
}

/**
 * Genera una miniatura JPEG de la foto para el arranque. Intenta primero el
 * Worker (preview), luego el canvas del hilo principal; si no hay Image/canvas
 * (tests, navegadores limitados) devuelve '' y el arranque seguirá usando la
 * imagen completa como antes.
 */
function crearPreviewDeFondo(dataUrl, usarWorker = true) {
  if (usarWorker !== false && typeof Worker === 'function' &&
      typeof dataUrl === 'string' && dataUrl) {
    const topes = APARIENCIA.topes || {};
    return tareaEnWorkerFondo({
      dataUrl,
      hacerCompleta: false,
      ladoPreview: Number(topes.ladoPreview) || 480,
      calidadPreview: Number(topes.calidadPreview) || 0.55,
      caracteresPreview: Number(topes.caracteresDePreview) || 200000,
    }, 8000).then((res) => {
      const previa = res && typeof res.preview === 'string'
        ? imagenPreviewSegura(res.preview)
        : '';
      if (previa) return previa;
      return crearPreviewDeFondo(dataUrl, false);
    });
  }
  return new Promise((resolver) => {
    try {
      if (typeof Image !== 'function' || typeof document === 'undefined' ||
          typeof document.createElement !== 'function' || !dataUrl) {
        resolver('');
        return;
      }
      const topes = APARIENCIA.topes || {};
      const tope = Number(topes.caracteresDePreview) || 200000;
      const intentos = [
        [Number(topes.ladoPreview) || 480, Number(topes.calidadPreview) || 0.55],
        [320, 0.45],
        [240, 0.35],
      ];
      const imagen = new Image();
      imagen.onload = () => {
        try {
          const ancho = Number(imagen.naturalWidth) || Number(imagen.width) || 0;
          const alto = Number(imagen.naturalHeight) || Number(imagen.height) || 0;
          if (ancho <= 0 || alto <= 0) {
            resolver('');
            return;
          }
          const lienzo = document.createElement('canvas');
          if (!lienzo || typeof lienzo.getContext !== 'function' ||
              typeof lienzo.toDataURL !== 'function') {
            resolver('');
            return;
          }
          const contexto = lienzo.getContext('2d');
          if (!contexto || typeof contexto.drawImage !== 'function') {
            resolver('');
            return;
          }
          let elegido = '';
          for (const [lado, calidad] of intentos) {
            const factor = Math.min(1, lado / Math.max(ancho, alto));
            lienzo.width = Math.max(1, Math.round(ancho * factor));
            lienzo.height = Math.max(1, Math.round(alto * factor));
            contexto.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
            const salida = lienzo.toDataURL('image/jpeg', calidad);
            if (typeof salida === 'string' && /^data:image\/jpeg;base64,/.test(salida) &&
                salida.length <= tope && salida.length < String(dataUrl).length) {
              elegido = salida;
              break;
            }
          }
          resolver(elegido);
        } catch (_) {
          resolver('');
        }
      };
      imagen.onerror = () => resolver('');
      imagen.src = dataUrl;
    } catch (_) {
      resolver('');
    }
  });
}

/* ------------------------------------------- Foto completa en IndexedDB */

function abrirBdApariencia() {
  return new Promise((resolver, rechazar) => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        rechazar(new Error('IndexedDB no disponible'));
        return;
      }
      const peticion = indexedDB.open(BD_APARIENCIA_NOMBRE, BD_APARIENCIA_VERSION);
      peticion.onupgradeneeded = () => {
        try {
          const bd = peticion.result;
          if (!bd.objectStoreNames.contains(BD_APARIENCIA_ALMACEN)) {
            bd.createObjectStore(BD_APARIENCIA_ALMACEN);
          }
        } catch (_) { /* sin almacén la apertura fallará y se cae a localStorage */ }
      };
      peticion.onsuccess = () => resolver(peticion.result);
      peticion.onerror = () => rechazar(peticion.error || new Error('IndexedDB error'));
      peticion.onblocked = () => rechazar(new Error('IndexedDB bloqueada'));
    } catch (e) {
      rechazar(e);
    }
  });
}

function guardarImagenFondoEnBd(dataUrl) {
  return abrirBdApariencia().then((bd) => new Promise((resolver) => {
    let cerrada = false;
    const cerrar = () => {
      if (cerrada) return;
      cerrada = true;
      try { bd.close(); } catch (_) { /* ya cerrada */ }
    };
    try {
      const tx = bd.transaction(BD_APARIENCIA_ALMACEN, 'readwrite');
      tx.objectStore(BD_APARIENCIA_ALMACEN).put(dataUrl, BD_APARIENCIA_CLAVE);
      tx.oncomplete = () => { cerrar(); resolver(true); };
      tx.onerror = () => { cerrar(); resolver(false); };
      tx.onabort = () => { cerrar(); resolver(false); };
    } catch (_) {
      cerrar();
      resolver(false);
    }
  })).catch(() => false);
}

function leerImagenFondoDeBd() {
  return abrirBdApariencia().then((bd) => new Promise((resolver) => {
    let cerrada = false;
    const cerrar = () => {
      if (cerrada) return;
      cerrada = true;
      try { bd.close(); } catch (_) { /* ya cerrada */ }
    };
    try {
      const tx = bd.transaction(BD_APARIENCIA_ALMACEN, 'readonly');
      const peticion = tx.objectStore(BD_APARIENCIA_ALMACEN).get(BD_APARIENCIA_CLAVE);
      peticion.onsuccess = () => {
        cerrar();
        resolver(typeof peticion.result === 'string' ? peticion.result : '');
      };
      peticion.onerror = () => { cerrar(); resolver(''); };
    } catch (_) {
      cerrar();
      resolver('');
    }
  })).catch(() => '');
}

function borrarImagenFondoEnBd() {
  return abrirBdApariencia().then((bd) => new Promise((resolver) => {
    let cerrada = false;
    const cerrar = () => {
      if (cerrada) return;
      cerrada = true;
      try { bd.close(); } catch (_) { /* ya cerrada */ }
    };
    try {
      const tx = bd.transaction(BD_APARIENCIA_ALMACEN, 'readwrite');
      tx.objectStore(BD_APARIENCIA_ALMACEN).delete(BD_APARIENCIA_CLAVE);
      tx.oncomplete = () => { cerrar(); resolver(true); };
      tx.onerror = () => { cerrar(); resolver(false); };
      tx.onabort = () => { cerrar(); resolver(false); };
    } catch (_) {
      cerrar();
      resolver(false);
    }
  })).catch(() => false);
}

/** Olvida la copia de IndexedDB y las banderas (al quitar/restablecer el fondo). */
function olvidarImagenFondoEnBd() {
  imagenEnBd = false;
  imagenPendienteDeBd = false;
  if (typeof indexedDB === 'undefined') return Promise.resolve(true);
  return borrarImagenFondoEnBd();
}

/** Fuerza que aplicarApariencia use ya la foto completa (subida/importación). */
function usarFondoCompletoAhora() {
  aplicarSoloPreview = false;
}

/**
 * Guarda la foto propia y su preview en el almacén adecuado. Con IndexedDB y
 * preview, la copia completa va a IndexedDB y en localStorage solo queda el
 * preview; sin IndexedDB (o sin preview) se mantiene el camino de siempre en
 * localStorage. Devuelve { ok, enBd }.
 */
async function guardarImagenFondoEnAlmacen(dataUrl, preview) {
  const claves = APARIENCIA.claves;
  const topes = APARIENCIA.topes || {};
  const tope = Number(topes.caracteresDeImagen) || 0;
  if (typeof dataUrl !== 'string' || !dataUrl || (tope && dataUrl.length > tope)) {
    return { ok: false, enBd: false };
  }
  const previa = imagenPreviewSegura(preview);
  let enBd = false;
  if (previa && typeof indexedDB !== 'undefined') {
    enBd = await guardarImagenFondoEnBd(dataUrl);
  }
  if (enBd) {
    // La copia completa vive en IndexedDB: se retira cualquier copia vieja de
    // localStorage y se guarda el preview pequeño para el arranque síncrono.
    if (claves.imagen) aparienciaQuitar(claves.imagen);
    ultimaImagenGuardada = null;
    imagenEnBd = true;
    imagenPendienteDeBd = false;
    if (claves.imagenPreview) {
      if (aparienciaEscribir(claves.imagenPreview, previa)) ultimaPreviewGuardada = previa;
      else aparienciaQuitar(claves.imagenPreview);
    }
    return { ok: true, enBd: true };
  }
  // Reserva: localStorage como antes (navegadores sin IndexedDB, tests).
  const cupo = aparienciaEscribir(claves.imagen, dataUrl);
  if (!cupo) {
    if (claves.imagen) aparienciaQuitar(claves.imagen);
    if (claves.imagenPreview) aparienciaQuitar(claves.imagenPreview);
    imagenEnBd = false;
    imagenPendienteDeBd = false;
    return { ok: false, enBd: false };
  }
  if (typeof indexedDB !== 'undefined') void borrarImagenFondoEnBd();
  imagenEnBd = false;
  imagenPendienteDeBd = false;
  ultimaImagenGuardada = dataUrl;
  if (claves.imagenPreview) {
    if (previa && aparienciaEscribir(claves.imagenPreview, previa)) ultimaPreviewGuardada = previa;
    else aparienciaQuitar(claves.imagenPreview);
  }
  return { ok: true, enBd: false };
}

/** Lee la foto completa de IndexedDB cuando en localStorage solo había preview. */
function cargarImagenCompletaDeFondo() {
  if (!imagenPendienteDeBd) return Promise.resolve(false);
  if (typeof indexedDB === 'undefined') {
    imagenPendienteDeBd = false;
    return Promise.resolve(false);
  }
  return leerImagenFondoDeBd().then((valor) => {
    if (!imagenPendienteDeBd) return false;
    const sana = imagenSegura(valor);
    if (!sana) {
      imagenPendienteDeBd = false;
      imagenEnBd = false;
      aplicarSoloPreview = false;
      if (apariencia.fondo === 'personal' && !apariencia.imagen) {
        apariencia.fondo = 'ninguno';
        aplicarApariencia();
      }
      return false;
    }
    if (apariencia.fondo !== 'personal' || apariencia.imagen) return false;
    apariencia.imagen = sana;
    imagenPendienteDeBd = false;
    imagenEnBd = true;
    ultimaImagenGuardada = null;
    return true;
  });
}

/**
 * Migración diferida de fotos guardadas en localStorage: genera el preview si
 * falta y mueve la copia completa a IndexedDB. Solo retira la clave de
 * localStorage cuando la copia en IndexedDB y el preview están confirmados.
 */
function programarMigracionFondoALaBd(esperaMs = 900) {
  if (temporizadorMigracionFondo !== null) return;
  if (typeof indexedDB === 'undefined') return;
  const imagen = apariencia.imagen;
  if (!imagen || imagenEnBd) return;
  const ejecutar = () => {
    temporizadorMigracionFondo = null;
    if (!imagen || apariencia.imagen !== imagen || imagenEnBd) return;
    if (apariencia.fondo !== 'personal') return;
    const claves = APARIENCIA.claves;
    const asegurarPreview = apariencia.imagenPreview
      ? Promise.resolve(apariencia.imagenPreview)
      : crearPreviewDeFondo(imagen).then((p) => {
          const sana = imagenPreviewSegura(p);
          if (!sana) return '';
          apariencia.imagenPreview = sana;
          if (claves.imagenPreview && aparienciaEscribir(claves.imagenPreview, sana)) {
            ultimaPreviewGuardada = sana;
          }
          return sana;
        });
    asegurarPreview.then((previa) => {
      if (!previa || apariencia.imagen !== imagen || imagenEnBd || apariencia.fondo !== 'personal') return;
      return guardarImagenFondoEnBd(imagen).then((ok) => {
        if (!ok || apariencia.imagen !== imagen) return;
        // No quitar la copia local hasta comprobar que el preview sigue guardado.
        if (claves.imagenPreview && aparienciaLeer(claves.imagenPreview) !== previa) return;
        if (claves.imagen && aparienciaLeer(claves.imagen) === imagen) {
          aparienciaQuitar(claves.imagen);
        }
        ultimaImagenGuardada = null;
        imagenEnBd = true;
        imagenPendienteDeBd = false;
      });
    }).catch(() => {});
  };
  if (typeof setTimeout !== 'function') {
    ejecutar();
    return;
  }
  temporizadorMigracionFondo = setTimeout(ejecutar, esperaMs);
  if (temporizadorMigracionFondo && temporizadorMigracionFondo.unref) {
    temporizadorMigracionFondo.unref();
  }
}

/** Aplica el estado en el <html> (atributos y variables, todo por CSSOM). */
function aplicarApariencia() {
  const raiz = document.documentElement;
  if (!raiz) return;

  raiz.setAttribute('data-theme', apariencia.tema);

  if (acentoValido(apariencia.acento)) raiz.setAttribute('data-accent', apariencia.acento);
  else raiz.removeAttribute('data-accent');

  if (apariencia.fondo === 'ninguno' || !fondoValido(apariencia.fondo)) {
    raiz.removeAttribute('data-fondo');
    if (ultimaImagenAplicada !== null) {
      raiz.style.removeProperty('--fondo-image');
      ultimaImagenAplicada = null;
    }
    raiz.style.removeProperty('--fondo-veil-alpha');
    return;
  }

  raiz.setAttribute('data-fondo', apariencia.fondo);

  // La imagen propia se escribe por CSSOM: la CSP no permite style="…" en el
  // HTML ni <style> inline, y JSON.stringify deja el url("…") sin poder colar
  // otra propiedad (la URL ya viene validada por la lista blanca de imágenes).
  if (apariencia.fondo === 'personal') {
    const completa = imagenSegura(apariencia.imagen);
    const previa = aplicarSoloPreview ? imagenPreviewSegura(apariencia.imagenPreview) : '';
    const activa = previa || completa || imagenPreviewSegura(apariencia.imagenPreview);
    if (activa) {
      // Con la foto puesta, el mando de intensidad vuelve a pasar por aquí decenas
      // de veces por segundo: si la variable ya tiene ESA imagen, no se vuelve a
      // serializar ni a escribir (son hasta 1.500.000 caracteres por pasada).
      if (activa !== ultimaImagenAplicada) {
        raiz.style.setProperty('--fondo-image', 'url(' + JSON.stringify(activa) + ')');
        ultimaImagenAplicada = activa;
      }
    } else if (ultimaImagenAplicada !== null) {
      raiz.style.removeProperty('--fondo-image');
      ultimaImagenAplicada = null;
    }
  } else if (ultimaImagenAplicada !== null) {
    // Cambiar de la imagen propia a un preset: sin quitar la variable en línea,
    // la regla del preset no puede con ella y el fondo viejo se quedaría puesto.
    raiz.style.removeProperty('--fondo-image');
    ultimaImagenAplicada = null;
  }

  raiz.style.setProperty('--fondo-veil-alpha', String(apariencia.velo));
}

function actualizarInterruptorDeTema() {
  const toggle = document.getElementById('checkbox');
  if (!toggle) return;
  toggle.checked = modoDeTema(apariencia.tema) === 'dark';
}

/** Elige tema y lo deja como tema del modo que corresponda. */
function elegirTema(clave, opcionesParticulares = {}) {
  if (!temaValido(clave)) return false;
  apariencia.tema = clave;

  const claves = APARIENCIA.claves;
  if (!opcionesParticulares.delSistema) {
    // El usuario tocó un tema concreto: ese pasa a ser el de su modo, y así el
    // interruptor rápido de la cabecera puede volver a él más tarde.
    const claveDelModo = modoDeTema(clave) === 'dark' ? claves.temaModoOscuro : claves.temaModoClaro;
    aparienciaEscribir(claveDelModo, clave);
  }

  aplicarApariencia();
  guardarApariencia();
  actualizarInterruptorDeTema();
  // El panel es diferido: si aún no cargó, no hay controles que repintar.
  if (typeof pintarControlesDeApariencia === 'function') pintarControlesDeApariencia();
  return true;
}

/** Atajo del interruptor: oscuro/claro sin cambiar el resto de la apariencia. */
function cambiarDeModo(modo) {
  const claves = APARIENCIA.claves;
  const guardadoDelModo = aparienciaLeer(modo === 'dark' ? claves.temaModoOscuro : claves.temaModoClaro);
  const destino = temaValido(guardadoDelModo) && modoDeTema(guardadoDelModo) === modo
    ? guardadoDelModo
    : modo;

  return elegirTema(temaValido(destino) ? destino : (modo === 'dark' ? 'dark' : 'light'));
}
