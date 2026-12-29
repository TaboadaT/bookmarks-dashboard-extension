/*
 * Panel de Apariencia de Bookmarks Dashboard: temas, acentos, fondos, velo,
 * imagen de fondo propia y restablecer.
 *
 * Script clásico DIFERIDO: se pide al abrir el panel (botón de la cabecera o
 * paleta). Necesita tema.js cargado antes (lo encadena cargarModuloApariencia)
 * para el estado y los validadores de apariencia. initApariencia se ejecuta al
 * cargar el módulo (ver alCargarApariencia en app.js).
 */

// ---------------------------------------------------- Panel de la apariencia

// Última pulsación: al cerrar el diálogo el foco tiene que volver al botón de
// la cabecera (lo contrario dejaría el foco en un elemento oculto).
let ultimoFocoDelPanelDeApariencia = null;

function abrirPanelDeApariencia() {
  const modal = document.getElementById('appearance-modal');
  if (!modal) return;

  pintarControlesDeApariencia();
  // El modal incluye Export/Import/Sync settings (ajustes.js, ~16 KB): se
  // pide al abrir el panel, no en el arranque. Al llegar corren initAjustes e
  // initSincronizacion, que pintan el estado real del botón Sync.
  if (typeof cargarModuloAjustes === 'function') void cargarModuloAjustes();
  modal.classList.remove('is-hidden');
  aislarFondo();

  const boton = document.getElementById('appearance-btn');
  if (boton) {
    boton.setAttribute('aria-expanded', 'true');
    ultimoFocoDelPanelDeApariencia = boton;
  }

  // El foco entra en el diálogo (y Escape lo devuelve de donde venía).
  const cerrar = document.getElementById('appearance-modal-cerrar');
  if (cerrar && typeof cerrar.focus === 'function') cerrar.focus();
}

function cerrarPanelDeApariencia() {
  const modal = document.getElementById('appearance-modal');
  if (!modal) return;

  modal.classList.add('is-hidden');
  aislarFondo();

  const boton = document.getElementById('appearance-btn');
  if (boton) boton.setAttribute('aria-expanded', 'false');

  if (ultimoFocoDelPanelDeApariencia && typeof ultimoFocoDelPanelDeApariencia.focus === 'function') {
    ultimoFocoDelPanelDeApariencia.focus();
  }
  ultimoFocoDelPanelDeApariencia = null;
}

function panelDeAparienciaAbierto() {
  const modal = document.getElementById('appearance-modal');
  return !!modal && !modal.classList.contains('is-hidden');
}

function avisoDeApariencia(mensaje, esError) {
  const aviso = document.getElementById('appearance-aviso');
  if (!aviso) return;

  if (!mensaje) {
    aviso.classList.add('is-hidden');
    aviso.textContent = '';
    return;
  }

  aviso.classList.remove('is-hidden');
  aviso.classList.toggle('is-error', !!esError);
  aviso.textContent = String(mensaje);
}

/** Etiqueta de estado del diálogo: tema, acento y fondo de una ojeada. */
function etiquetaDeApariencia() {
  const fondo = nombreDeFondo(apariencia.fondo);
  return `${nombreDeTema(apariencia.tema)} · ${nombreDeAcento(apariencia.acento)} · ${fondo}`;
}

/** Pinta las tres hileras de opciones y el estado de los mandos. */
function pintarControlesDeApariencia() {
  const subTitulo = document.getElementById('appearance-modal-sub');
  if (subTitulo) subTitulo.textContent = etiquetaDeApariencia();

  pintarOpcionesDeTema();
  pintarOpcionesDeAcento();
  pintarOpcionesDeFondo();
  pintarMandoDeVelo();
}

/*
 * Las tres hileras de opciones se MONTAN una vez y después se actualizan en sitio
 * (aria-pressed y los tokens de las muestras). Reconstruirlas en cada clic tenía
 * dos costes: 12,8 ms por clic de tema medidos en Chrome, y el foco perdido — al
 * sustituir el botón pulsado por otro nuevo, document.activeElement se quedaba
 * en <body> dentro de un diálogo con aria-modal, de modo que quien navega con
 * teclado perdía el sitio.
 *
 * `rejillasMontadas` guarda los botones ya montados por caja. Si cambia la lista
 * de opciones se vuelve a montar: sólo pasa al subir o quitar una foto (la opción
 * "own picture" aparece y desaparece), no al elegir tema, acento o fondo.
 */
const rejillasMontadas = Object.create(null);

function montarRejilla(id, claves, montar, refrescar) {
  const caja = document.getElementById(id);
  if (!caja) return;

  const firma = claves.join('|');
  const montada = rejillasMontadas[id];
  if (montada && montada.firma === firma) {
    montada.botones.forEach((boton, i) => refrescar(boton, claves[i]));
    return;
  }

  const botones = claves.map((clave) => {
    const boton = montar(clave);
    refrescar(boton, clave);
    return boton;
  });
  caja.replaceChildren(...botones);
  rejillasMontadas[id] = { firma, botones };
}

function pintarOpcionesDeTema() {
  const lista = (APARIENCIA.opciones || {}).tema || [];

  montarRejilla('ap-temas', lista, (clave) => {
    const boton = crearElemento('button', 'ap-opcion');
    boton.type = 'button';
    const muestra = crearElemento('div', 'ap-muestra');
    muestra.appendChild(crearElemento('div', 'ap-muestra-panel'));
    muestra.appendChild(crearElemento('div', 'ap-muestra-acento'));
    boton.appendChild(muestra);
    boton.appendChild(crearElemento('span', 'ap-nombre', nombreDeTema(clave)));
    boton.addEventListener('click', () => {
      elegirTema(clave);
    });
    return boton;
  }, (boton, clave) => {
    // El botón lleva SUS tokens (data-theme y data-accent: son los selectores de
    // la hoja). Así la muestra se pinta con los colores del tema que se está
    // ofreciendo y el resto del panel sigue con los colores de verdad.
    boton.setAttribute('data-theme', clave);
    if (acentoValido(apariencia.acento)) boton.setAttribute('data-accent', apariencia.acento);
    else boton.removeAttribute('data-accent');
    boton.setAttribute('aria-pressed', clave === apariencia.tema ? 'true' : 'false');
    boton.setAttribute('aria-label', `Use ${nombreDeTema(clave)} theme`);
  });
}

function pintarOpcionesDeAcento() {
  const lista = (APARIENCIA.opciones || {}).acento || [];

  montarRejilla('ap-acentos', lista, (clave) => {
    const boton = crearElemento('button', 'ap-opcion');
    boton.type = 'button';
    boton.appendChild(crearElemento('span', 'ap-muestra-acento'));
    boton.appendChild(crearElemento('span', 'ap-nombre', nombreDeAcento(clave)));
    boton.addEventListener('click', () => {
      if (!acentoValido(clave)) return;
      apariencia.acento = clave;
      aplicarApariencia();
      guardarApariencia();
      pintarControlesDeApariencia();
    });
    return boton;
  }, (boton, clave) => {
    // Mismo truco que con los temas: el color del botón sale del propio token de
    // acento, y para que en tema claro se vea su par oscuro lleva también el tema
    // activo (los pares claros viven en [data-theme="…"][data-accent="…"]).
    boton.setAttribute('data-accent', clave);
    boton.setAttribute('data-theme', apariencia.tema);
    boton.setAttribute('aria-pressed', clave === apariencia.acento ? 'true' : 'false');
    boton.setAttribute('aria-label', `Use ${nombreDeAcento(clave)} accent`);
  });
}

function pintarOpcionesDeFondo() {
  const presets = ((APARIENCIA.opciones || {}).fondo || []).filter((clave) => clave !== 'personal');
  // La opción "own picture" sólo existe si hay imagen guardada (o en esta
  // sesión): sin imagen no hay nada que elegir, y el sitio de subirla es el
  // campo de fichero de más abajo.
  if (apariencia.imagen) presets.push('personal');

  montarRejilla('ap-fondos', presets, (clave) => {
    const boton = crearElemento('button', 'ap-opcion');
    boton.type = 'button';
    const muestra = crearElemento('span', 'ap-muestra-fondo');
    muestra.setAttribute('data-muestra', clave);
    boton.appendChild(muestra);
    boton.appendChild(crearElemento('span', 'ap-nombre', nombreDeFondo(clave)));
    boton.addEventListener('click', () => {
      if (!fondoValido(clave)) return;
      elegirFondo(clave);
    });
    return boton;
  }, (boton, clave) => {
    // El botón de la opción lleva puesto SU atributo de fondo: la hoja pinta con
    // él el degradado del preset y la muestra es ése, no un color suelto.
    boton.setAttribute('data-fondo', clave);
    boton.setAttribute('aria-pressed', clave === apariencia.fondo ? 'true' : 'false');
    boton.setAttribute('aria-label', `Use ${nombreDeFondo(clave)} background`);

    if (clave === 'personal') {
      // La muestra de la foto propia tampoco puede heredar el fondo de verdad
      // (si hubiera un preset puesto): se escribe SU token, con la imagen ya
      // saneada por la lista blanca. La CSP deja fijar la propiedad por CSSOM.
      const foto = imagenSegura(apariencia.imagen);
      if (foto && typeof boton.style.setProperty === 'function') {
        boton.style.setProperty('--fondo-image', 'url(' + JSON.stringify(foto) + ')');
      }
    }
  });
}

function elegirFondo(clave) {
  if (!fondoValido(clave)) return false;

  if (clave === 'personal' && !imagenSegura(apariencia.imagen)) return false;

  apariencia.fondo = clave;
  aplicarApariencia();
  const cupo = guardarApariencia();
  if (!cupo) {
    apariencia.fondo = 'ninguno';
    apariencia.imagen = '';
    aplicarApariencia();
    guardarApariencia();
    avisoDeApariencia('That picture is too heavy to keep on this computer. Try a smaller one.', true);
  } else {
    avisoDeApariencia('');
  }

  pintarControlesDeApariencia();
  return cupo;
}

/** El mando de intensidad: cuanta más fuerza, menos velo encima del dibujo. */
function pintarMandoDeVelo() {
  const fila = document.getElementById('appearance-vela-fila');
  const mando = document.getElementById('appearance-vela');
  const valor = document.getElementById('appearance-vela-valor');
  const topes = APARIENCIA.topes || {};

  const hayFondo = apariencia.fondo !== 'ninguno';
  if (fila) fila.classList.toggle('is-hidden', !hayFondo);
  if (!mando) return;

  // El rango del HTML (10..90) es la FUERZA que ve el usuario; lo que se guarda
  // es la opacidad del velo, que es su vuelta. Los topes los pone la lista
  // compartida con theme-init.js (veloMinimo 0.1 y veloMaximo 0.9 dan 10 y 90).
  const minimo = Number(topes.veloMinimo);
  const maximo = Number(topes.veloMaximo);
  if (Number.isFinite(minimo)) mando.min = String(Math.round((1 - maximo) * 100));
  if (Number.isFinite(maximo)) mando.max = String(Math.round((1 - minimo) * 100));

  const fuerza = Math.round((1 - apariencia.velo) * 100);
  mando.value = String(fuerza);
  if (valor) valor.textContent = `${fuerza}%`;
  if (mando.setAttribute) mando.setAttribute('aria-valuetext', `Background strength ${fuerza}%`);
}

// -------------------------------------------------- Imagen de fondo propia

/** Lee el fichero como data URL (solo con el lector nativo del navegador). */
function leerFicheroComoDataURL(fichero) {
  return new Promise((resolver) => {
    if (typeof FileReader !== 'function') {
      resolver('');
      return;
    }
    try {
      const lector = new FileReader();
      lector.onload = () => resolver(typeof lector.result === 'string' ? lector.result : '');
      lector.onerror = () => resolver('');
      lector.readAsDataURL(fichero);
    } catch (_) {
      resolver('');
    }
  });
}

/*
 * Recomprimir con canvas: baja la foto a 1920 px y la pasa a JPEG. Es MEJORA
 * de rendimiento y de cuota (una foto de móvil de 4 MB no cabe en localStorage),
 * no un arreglo. Por eso la guarda: sin canvas (o sin cargador de imagen) se
 * deja la data URL de entrada y arriba decide si cabe.
 */
function recomprimirImagenDeFondo(dataUrl) {
  return new Promise((resolver) => {
    const topes = APARIENCIA.topes || {};
    try {
      if (typeof Image !== 'function') {
        resolver('');
        return;
      }
      if (typeof document.createElement !== 'function') {
        resolver('');
        return;
      }
      // Sin canvas (arnés, navegadores muy limitados): se deja la entrada y
      // arriba se comprueba si cabe en el almacén.
      if (typeof document.createElement('canvas').getContext !== 'function') {
        resolver('');
        return;
      }

      const imagen = new Image();
      imagen.onload = () => {
        try {
          const ancho = Number(imagen.naturalWidth) || Number(imagen.width) || 0;
          const alto = Number(imagen.naturalHeight) || Number(imagen.height) || 0;
          if (ancho <= 0 || alto <= 0) {
            resolver('');
            return;
          }

          const lado = Number(topes.ladoMaximoAlRecomprimir) || 1920;
          const factor = Math.min(1, lado / Math.max(ancho, alto));
          const lienzo = document.createElement('canvas');
          lienzo.width = Math.max(1, Math.round(ancho * factor));
          lienzo.height = Math.max(1, Math.round(alto * factor));

          const contexto = lienzo.getContext('2d');
          if (!contexto || typeof lienzo.toDataURL !== 'function') {
            resolver('');
            return;
          }

          contexto.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
          const recortada = lienzo.toDataURL('image/jpeg', topes.calidadAlRecomprimir);
          const sirve = typeof recortada === 'string' && recortada.length < dataUrl.length && /^data:image\/jpeg;base64,/.test(recortada);
          resolver(sirve ? recortada : '');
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

/*
 * Carrera de ficheros: si se eligen dos fotos casi a la vez, la lectura de la
 * primera (más lenta, más grande) puede terminar después y pisar la segunda. Cada
 * intento se queda con un turno; los turnos viejos se retiran sin tocar nada
 * —ni el estado, ni el almacén, ni la pantalla.
 */
let turnoDeFoto = 0;

/** Acepta la subida del usuario y deja el fondo puesto (con avisos claros). */
async function recibirFicheroDeFondo(fichero) {
  const topes = APARIENCIA.topes || {};
  const turno = ++turnoDeFoto;

  if (!fichero) {
    avisoDeApariencia('No picture was chosen.', true);
    return false;
  }

  const tipo = String(fichero.type || '');
  if (!/^(?:image\/(?:png|jpeg|jpg|webp))$/.test(tipo)) {
    avisoDeApariencia('Only PNG, JPEG and WebP pictures work as a background.', true);
    return false;
  }

  const topeDePeso = Number(topes.pesoDeFicheroBytes) || 0;
  if (topeDePeso && Number(fichero.size) > topeDePeso) {
    avisoDeApariencia(`That picture is too heavy (${Math.round(topeDePeso / (1024 * 1024))} MB at most).`, true);
    return false;
  }

  const bruto = await leerFicheroComoDataURL(fichero);
  if (turno !== turnoDeFoto) return false; // ya hay otra foto elegida después
  if (!bruto) {
    avisoDeApariencia('That picture could not be read.', true);
    return false;
  }

  /*
   * Recompresión y preview en el Worker (OffscreenCanvas) en una sola carga de
   * la imagen. Si no hay Worker, falla o tarda, se cae al canvas del hilo
   * principal de siempre (recomprimirImagenDeFondo + crearPreviewDeFondo).
   */
  let optimizada = '';
  let previewBruto = '';
  const enWorker = typeof procesarFondoEnWorker === 'function'
    ? await procesarFondoEnWorker(bruto)
    : null;
  if (turno !== turnoDeFoto) return false;
  if (enWorker) {
    optimizada = enWorker.recortada || '';
    previewBruto = enWorker.preview || '';
  }
  if (!optimizada) {
    optimizada = await recomprimirImagenDeFondo(bruto);
    if (turno !== turnoDeFoto) return false;
  }
  const sana = imagenSegura(optimizada || bruto);
  if (!sana) {
    avisoDeApariencia('That picture is too heavy to keep on this computer. Try a smaller one.', true);
    return false;
  }

  // Preview pequeño para el primer pintado de las próximas pestañas.
  let preview = typeof imagenPreviewSegura === 'function'
    ? imagenPreviewSegura(previewBruto)
    : '';
  if (!preview && typeof crearPreviewDeFondo === 'function') {
    const previewResto = await crearPreviewDeFondo(sana, false);
    if (turno !== turnoDeFoto) return false;
    preview = typeof imagenPreviewSegura === 'function'
      ? imagenPreviewSegura(previewResto)
      : '';
  }

  // Todo sano: la copia entra en el almacén (IndexedDB si hay preview y el
  // navegador lo permite; si no, localStorage) y el fondo se pone en pantalla.
  const guardado = typeof guardarImagenFondoEnAlmacen === 'function'
    ? await guardarImagenFondoEnAlmacen(sana, preview)
    : { ok: false, enBd: false };
  if (turno !== turnoDeFoto) return false;
  if (!guardado || !guardado.ok) {
    avisoDeApariencia('That picture is too heavy to keep on this computer. Try a smaller one.', true);
    return false;
  }
  apariencia.imagen = sana;
  apariencia.imagenPreview = preview;
  if (typeof usarFondoCompletoAhora === 'function') usarFondoCompletoAhora();
  avisoDeApariencia('');
  elegirFondo('personal');
  return true;
}

function quitarFondoDePantalla() {
  apariencia.fondo = 'ninguno';
  apariencia.imagen = '';
  apariencia.imagenPreview = '';
  aparienciaQuitar(APARIENCIA.claves.imagen);
  if (APARIENCIA.claves.imagenPreview) aparienciaQuitar(APARIENCIA.claves.imagenPreview);
  aparienciaQuitar(APARIENCIA.claves.fondo);
  if (typeof olvidarImagenFondoEnBd === 'function') void olvidarImagenFondoEnBd();
  aplicarApariencia();
  guardarApariencia();
  avisoDeApariencia('');
  pintarControlesDeApariencia();
}

function restablecerApariencia() {
  const claves = APARIENCIA.claves;

  /*
   * Las teclas nuevas se borran todas (acento, fondo, imagen, velo y los temas
   * de modo del interruptor). `theme` es la del tema de toda la vida: en vez de
   * borrarla se vuelve a escribir con su valor de siempre, que es el formato que
   * ya sabía leer lo que estaba fuera de este bloque de apariencia.
   */
  Object.values(claves).forEach((clave) => {
    if (clave !== claves.tema) aparienciaQuitar(clave);
  });
  if (typeof olvidarImagenFondoEnBd === 'function') void olvidarImagenFondoEnBd();
  aparienciaEscribir(claves.tema, 'dark');

  apariencia.tema = 'dark';
  apariencia.acento = ACENTO_SIN_ACENTO;
  apariencia.fondo = 'ninguno';
  apariencia.imagen = '';
  apariencia.imagenPreview = '';
  apariencia.velo = (APARIENCIA.topes || {}).veloPorDefecto || 0.55;

  aplicarApariencia();
  actualizarInterruptorDeTema();
  avisoDeApariencia('Appearance restored to the default theme.');
  pintarControlesDeApariencia();
}

function initApariencia() {
  const boton = document.getElementById('appearance-btn');
  const modal = document.getElementById('appearance-modal');
  if (!boton || !modal) return;

  boton.addEventListener('click', () => {
    if (panelDeAparienciaAbierto()) cerrarPanelDeApariencia();
    else abrirPanelDeApariencia();
  });

  cablearDialogo(modal, {
    alCerrar: cerrarPanelDeApariencia,
    cerrarIds: ['appearance-modal-cerrar'],
    estaAbierto: panelDeAparienciaAbierto,
    fondoCierra: false,
  });

  const mandoDeVelo = document.getElementById('appearance-vela');
  if (mandoDeVelo) {
    mandoDeVelo.addEventListener('input', () => {
      const fuerza = Number(mandoDeVelo.value);
      if (!Number.isFinite(fuerza)) return;
      // La fuerza es lo que ve el usuario (de 10 en 10); lo guardado es la
      // opacidad del velo, que es su vuelta. Se resta en enteros antes de dividir
      // para no arrastrar colas de coma flotante (70 -> 30 -> 0.3).
      apariencia.velo = veloDeAjuste((100 - fuerza) / 100);
      aplicarApariencia();
      guardarApariencia();
      pintarMandoDeVelo();
    });
  }

  const campoDeFichero = document.getElementById('appearance-file');
  if (campoDeFichero) {
    campoDeFichero.addEventListener('change', (e) => {
      const fichero = e.target && e.target.files ? e.target.files[0] : null;
      void recibirFicheroDeFondo(fichero).then(() => {
        // El campo se vacía a sí mismo: volver a subir la MISMA foto sirve.
        if (e.target && typeof e.target.value === 'string') e.target.value = '';
      });
    });
  }

  const quitar = document.getElementById('appearance-quitar');
  if (quitar) quitar.addEventListener('click', quitarFondoDePantalla);

  const restablecer = document.getElementById('appearance-restablecer');
  if (restablecer) restablecer.addEventListener('click', restablecerApariencia);
  // Los controles del modal (temas, acentos, fondos, velo) se montan al abrirlo
  // (abrirPanelDeApariencia → pintarControlesDeApariencia): no hace falta
  // construirlos en el arranque para un diálogo que aún está oculto.
}
