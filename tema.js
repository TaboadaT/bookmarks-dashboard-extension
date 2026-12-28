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
  aplicarApariencia();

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
    velo: 'themeWallpaperVeil',
    temaModoOscuro: 'themeModeDark',
    temaModoClaro: 'themeModeLight',
  },
  opciones: { tema: ['dark', 'light'], acento: [], fondo: ['ninguno'] },
  modo: { dark: 'dark', light: 'light' },
  topes: {
    pesoDeFicheroBytes: 2 * 1024 * 1024,
    caracteresDeImagen: 200000,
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

  // Lo leído viene del almacén, así que ya está escrito ahí: la memoria arranca
  // diciéndolo, y el primer guardado no vuelve a escribir 1.500.000 de caracteres.
  ultimaImagenGuardada = apariencia.imagen || null;

  const fondoGuardado = aparienciaLeer(claves.fondo);
  apariencia.fondo = fondoValido(fondoGuardado) && fondoGuardado !== 'ninguno' ? fondoGuardado : 'ninguno';
  if (apariencia.fondo === 'personal' && !apariencia.imagen) apariencia.fondo = 'ninguno';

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
  } else {
    aparienciaEscribir(claves.fondo, apariencia.fondo);
    if (apariencia.fondo === 'personal') {
      // Techo extra aquí, además del regex: la data URL entra justita en el
      // techo de la hoja de caracteres y localStorage ronda 5 MB por origen.
      const largo = (apariencia.imagen || '').length;
      const tope = topes.caracteresDeImagen || 0;
      const yaEscrita = !!apariencia.imagen && apariencia.imagen === ultimaImagenGuardada;
      if (!apariencia.imagen || largo > tope) {
        cupo = false;
      } else if (!yaEscrita && !aparienciaEscribir(claves.imagen, apariencia.imagen)) {
        cupo = false;
      }
      if (cupo) ultimaImagenGuardada = apariencia.imagen;
      if (!cupo) {
        aparienciaQuitar(claves.imagen);
        aparienciaQuitar(claves.fondo);
      }
    } else {
      aparienciaQuitar(claves.imagen);
    }
  }

  // El interruptor de la cabecera necesita saber a qué tema volver en cada modo.
  const ultimoDelModo = modoDeTema(apariencia.tema) === 'dark' ? claves.temaModoOscuro : claves.temaModoClaro;
  aparienciaEscribir(ultimoDelModo, apariencia.tema);

  if (typeof programarSyncAjustes === 'function') programarSyncAjustes();
  return cupo;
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
  if (apariencia.fondo === 'personal' && imagenSegura(apariencia.imagen)) {
    // Con la foto puesta, el mando de intensidad vuelve a pasar por aquí decenas
    // de veces por segundo: si la variable ya tiene ESA imagen, no se vuelve a
    // serializar ni a escribir (son hasta 1.500.000 caracteres por pasada).
    if (apariencia.imagen !== ultimaImagenAplicada) {
      raiz.style.setProperty('--fondo-image', 'url(' + JSON.stringify(apariencia.imagen) + ')');
      ultimaImagenAplicada = apariencia.imagen;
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
