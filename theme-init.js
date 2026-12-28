'use strict';

/*
 * Arranque de apariencia: tema, acento y fondo de pantalla.
 *
 * Aplica lo guardado ANTES del primer pintado, para evitar el flash:
 *   - con el tema claro activo se vería un latigazo oscuro al abrir la pestaña;
 *   - con un fondo de pantalla se vería el latigazo del color plano, y la
 *     imagen entraría además a destiempo (un salto de layout cada apertura).
 *
 * Tiene que ser un archivo externo cargado de forma síncrona en el <head>:
 * la CSP por defecto de MV3 (script-src 'self') bloquea los scripts inline,
 * así que el <html> tampoco puede llevar un style="…" de arranque.
 *
 * Además de aplicar, este archivo es LA FUENTE DE LAS OPCIONES VALIDAS y de los
 * topes: app.js se los lee (APARIENCIA_LIMITES mas abajo) para pintar sus
 * controles. Asi no hay dos listas que puedan descuadrarse: si una opcion no
 * esta aqui, no se aplica ni aunque este escrita en localStorage.
 */
(() => {
  /** Claves de localStorage. `theme` es la de siempre: no se toca. */
  const CLAVES = {
    tema: 'theme',
    acento: 'themeAccent',
    fondo: 'themeWallpaper',
    imagen: 'themeWallpaperImage',
    // Copia pequeña (máx. 480 px) de la imagen propia para el primer pintado.
    // `imagen` sigue siendo la copia completa: el preview evita leer y decodificar
    // hasta 1,5 MB de base64 de forma síncrona antes del primer frame.
    imagenPreview: 'themeWallpaperPreview',
    velo: 'themeWallpaperVeil',
    // Tema que pone el interruptor rapido de la cabecera en cada modo. Guardan
    // el ultimo tema oscuro y el ultimo claro elegidos: al volver del modo
    // claro a oscuro no se pierde el Pitch o el Slate que se estaba usando.
    temaModoOscuro: 'themeModeDark',
    temaModoClaro: 'themeModeLight',
  };

  /** Opciones admitidas. Cualquier otro valor se descarta. */
  const OPCIONES = {
    tema: ['dark', 'light', 'pitch', 'slate', 'sepia', 'forest'],
    acento: ['blue', 'teal', 'green', 'purple', 'pink', 'amber'],
    // `personal` es la imagen que sube el usuario; `ninguno` no escribe atributo.
    fondo: ['ninguno', 'wave', 'aurora', 'ember', 'mesh', 'personal'],
  };

  /** Cuanto modo oscuro hay en cada tema (para el interruptor de la cabecera). */
  const MODO = {
    dark: 'dark',
    pitch: 'dark',
    slate: 'dark',
    forest: 'dark',
    light: 'light',
    sepia: 'light',
  };

  const TOPES = {
    // Peso del fichero que se sube (antes de tocarlo). Con uno de 40 MB no hay
    // localStorage que valga, y recomprimir una foto enorme cuesta un pico.
    pesoDeFicheroBytes: 8 * 1024 * 1024,
    // Largo maximo de la data URL guardada. localStorage ronda los 5 MB por
    // origen y aqui se guardan caracteres sueltos: mejor no apurar el borde.
    caracteresDeImagen: 1500000,
    // Preview de arranque: se pinta antes del primer frame y la imagen completa
    // se aplica despues (load + dos frames). Pequeña de verdad para que su
    // lectura y decodificacion no retrasen la primera pintura.
    caracteresDePreview: 200000,
    ladoPreview: 480,
    calidadPreview: 0.55,
    // Recompresion: 1920 px de lado basta para una pantalla y deja la foto en
    // un par de cientos de KB. Con la calidad 0.82 no se nota el salto.
    ladoMaximoAlRecomprimir: 1920,
    calidadAlRecomprimir: 0.82,
    // Opacidad del velo de legibilidad (el mando "Strength" la ajusta).
    veloMinimo: 0.1,
    veloMaximo: 0.9,
    veloPorDefecto: 0.55,
  };

  /*
   * data URL de imagen admitida. Lista BLANCA, y estrecha a proposito:
   *   - png, jpeg y webp. `svg` NO entra: un SVG puede llevar <script> y
   *     foreignObject, y eso es codigo ejecutable en la pagina nueva.
   *   - base64 del alfabeto estandar (mayusculas y minusculas incluidas), con
   *     el relleno solo al final. Ojo con las MAYUSCULAS: un PNG de verdad casi
   *     siempre las lleva, y si el rango fuera solo a-z se rechazaria cualquier
   *     foto del usuario (ahi estuvo el primer fallo gordo de esta lista).
   * Al no caber comillas, parentesis, espacios ni punto y coma, es imposible
   * cerrar el url("…") y colar otra propiedad CSS. Por eso no hace falta
   * escapar nada: lo que no pasa por el regex simplemente no se escribe.
   */
  const URL_DE_IMAGEN = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

  /** Descarta lo que no sea una data URL de imagen sana (incluido el largo). */
  function sanearImagen(valor) {
    if (typeof valor !== 'string') return '';
    const recortada = valor.trim();
    if (recortada.length > TOPES.caracteresDeImagen) return '';
    if (!URL_DE_IMAGEN.test(recortada)) return '';
    return recortada;
  }

  /** Igual que sanearImagen, con el tope pequeño del preview de arranque. */
  function sanearImagenPreview(valor) {
    if (typeof valor !== 'string') return '';
    const recortada = valor.trim();
    if (recortada.length > TOPES.caracteresDePreview) return '';
    if (!URL_DE_IMAGEN.test(recortada)) return '';
    return recortada;
  }

  function leerDeAlmacen(clave) {
    try {
      return localStorage.getItem(clave);
    } catch (_) {
      // localStorage puede no estar disponible (modo restringido).
      return null;
    }
  }

  function esOpcionDe(familia, valor) {
    return typeof valor === 'string' && OPCIONES[familia].indexOf(valor) !== -1;
  }

  function claveGuardada(familia) {
    const guardado = leerDeAlmacen(CLAVES[familia]);
    return esOpcionDe(familia, guardado) ? guardado : null;
  }

  /** El tema de arranque: lo guardado, o la preferencia del sistema. */
  function temaDeArranque() {
    const guardado = claveGuardada('tema');
    if (guardado) return guardado;

    // matchMedia puede no existir (navegadores recortados, comprobaciones sin
    // ventana): sin él no hay preferencia que leer, y aquí hay que quedarse en
    // oscuro, que es el tema con el que la extensión ha funcionado siempre.
    let prefiereOscuro = true;
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        const preferencia = window.matchMedia('(prefers-color-scheme: dark)');
        prefiereOscuro = preferencia ? preferencia.matches !== false : true;
      }
    } catch (_) {
      prefiereOscuro = true;
    }
    return prefiereOscuro ? 'dark' : 'light';
  }

  /** Velo dentro del rango; lo que no sea numero se queda en el valor propio. */
  function veloValido(valor) {
    /*
     * Ojo con el `null` de localStorage: la clave ausente llega como null, y
     * `Number(null)` es 0 (un numero finito), de modo que el rango lo colaba en
     * el extremo inferior. Con el velo al minimo, la foto se veia sin capa de
     * legibilidad y el texto del panel quedaba ilegible. Nada guardado es el
     * valor propio, no el extremo del rango.
     */
    if (valor === null || valor === undefined || valor === '') return TOPES.veloPorDefecto;
    const numero = Number(valor);
    if (!Number.isFinite(numero)) return TOPES.veloPorDefecto;
    if (numero < TOPES.veloMinimo) return TOPES.veloMinimo;
    if (numero > TOPES.veloMaximo) return TOPES.veloMaximo;
    return numero;
  }

  function modoDe(temaElegido) {
    return MODO[temaElegido] || 'dark';
  }

  /*
   * Las listas y los topes se publican ANTES de aplicar nada y fuera del
   * try/catch: app.js los necesita aunque el arranque de la apariencia falle
   * (sin matchMedia, sin CSSOM en el <html>…). Si la publicación quedara detrás
   * de la aplicación y ésta reventara, app.js se quedaría sólo con los dos temas
   * de siempre: las opciones del panel y las listas de validación se reducirían
   * solas, sin avisar.
   */
  globalThis.APARIENCIA_LIMITES = {
    claves: CLAVES,
    opciones: OPCIONES,
    modo: MODO,
    topes: TOPES,
    esOpcionDe,
    sanearImagen,
    sanearImagenPreview,
    veloValido,
    modoDe,
  };

  // Aplicar es lo último, y es lo que menos importa: si falla, la página arranca
  // con el tema de siempre y app.js vuelve a aplicar en su init(). Mejor sin
  // apariencia de arranque que una página rota por un error en el <head>.
  try {
    const raiz = document.documentElement;

    const tema = temaDeArranque();
    raiz.setAttribute('data-theme', tema);

    const acento = claveGuardada('acento');
    if (acento) raiz.setAttribute('data-accent', acento);

    // Imagen de arranque: si hay preview pequeno se usa ESE y no se lee la
    // copia completa (hasta 1,5 MB) antes del primer pintado. Sin preview (foto
    // guardada por una version anterior) se cae a la imagen completa saneada.
    // Todo pasa por la lista blanca tambien si viene escrito a mano en localStorage.
    const preview = sanearImagenPreview(leerDeAlmacen(CLAVES.imagenPreview));
    const imagen = preview ? '' : sanearImagen(leerDeAlmacen(CLAVES.imagen));
    const imagenDeArranque = preview || imagen;
    const fondoGuardado = claveGuardada('fondo');

    let fondo = null;
    if (fondoGuardado && fondoGuardado !== 'ninguno') {
      // `personal` sin imagen no deja un fondo roto: se queda sin atributo.
      fondo = fondoGuardado === 'personal' && !imagenDeArranque ? null : fondoGuardado;
    }

    if (fondo) {
      raiz.setAttribute('data-fondo', fondo);
      if (fondo === 'personal') {
        // La CSP no permite <style> inline ni atributos style en el HTML, pero si
        // escribe la propiedad por CSSOM: es lo unico que hace falta aqui.
        raiz.style.setProperty('--fondo-image', 'url(' + JSON.stringify(imagenDeArranque) + ')');
      }
      raiz.style.setProperty('--fondo-veil-alpha', String(veloValido(leerDeAlmacen(CLAVES.velo))));
    }
  } catch (_) {
    /* sin apariencia de arranque: app.js la rehace en su init() */
  }
})();
