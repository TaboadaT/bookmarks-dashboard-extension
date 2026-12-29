/*
 * Enfoque local (reloj, foco del día, Pomodoro) y RSS manual.
 *
 * Script clásico DIFERIDO: lo trae app.js en idle o al primer uso
 * (initEnfoqueBootstrap). Usa en tiempo de ejecución globales del núcleo
 * (crearElemento, anunciar, fechaDeHoy, pedirPermisosOpcionales, …).
 */

/* ------------------------------------------------------------ Enfoque local */

const CLAVE_FOCO_DIA = 'focoDia';
const POMODORO_FOCO_S = 25 * 60;
const POMODORO_DESCANSO_S = 5 * 60;

const estadoPomodoro = {
  fase: 'foco',
  restante: POMODORO_FOCO_S,
  corriendo: false,
  finEn: 0,
  intervalo: null,
};

function saludoSegunHora(hora) {
  if (hora < 6) return 'Good night';
  if (hora < 13) return 'Good morning';
  if (hora < 21) return 'Good afternoon';
  return 'Good evening';
}

function actualizarReloj() {
  const hora = document.getElementById('reloj-hora');
  const saludo = document.getElementById('reloj-saludo');
  const ahora = new Date();
  if (hora) {
    hora.textContent = ahora.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (saludo) saludo.textContent = saludoSegunHora(ahora.getHours());
}

let temporizadorReloj = null;

/**
 * Programa el reloj para el próximo cambio de minuto (antes un setInterval de
 * 20 s podía ir hasta 19 s por detrás). Con unref en las pruebas para que no
 * mantenga vivo el proceso.
 */
function programarReloj() {
  const ahora = new Date();
  const espera = Math.max(250, (60 - ahora.getSeconds()) * 1000 - ahora.getMilliseconds() + 30);
  temporizadorReloj = setTimeout(() => {
    actualizarReloj();
    programarReloj();
  }, espera);
  if (temporizadorReloj && temporizadorReloj.unref) temporizadorReloj.unref();
}

function leerFocoDia() {
  try {
    const dato = JSON.parse(localStorage.getItem(CLAVE_FOCO_DIA) || 'null');
    if (dato && dato.fecha === fechaDeHoy() && typeof dato.texto === 'string') {
      return dato.texto;
    }
  } catch (_) {
    // Sin foco guardado se empieza en blanco.
  }
  return '';
}

function guardarFocoDia(texto) {
  try {
    localStorage.setItem(
      CLAVE_FOCO_DIA,
      JSON.stringify({ texto: String(texto || '').slice(0, 120), fecha: fechaDeHoy() })
    );
  } catch (_) {
    // Sin almacenamiento el foco vale sólo para esta pestaña.
  }
}

function pintarPomodoro() {
  const tiempo = document.getElementById('pomodoro-tiempo');
  const fase = document.getElementById('pomodoro-fase');
  const iniciar = document.getElementById('pomodoro-iniciar');
  const pausar = document.getElementById('pomodoro-pausar');
  if (tiempo) {
    const s = Math.max(0, Math.floor(estadoPomodoro.restante));
    tiempo.textContent =
      String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  if (fase) fase.textContent = estadoPomodoro.fase === 'foco' ? 'Focus' : 'Break';
  if (iniciar) iniciar.classList.toggle('is-hidden', estadoPomodoro.corriendo);
  if (pausar) pausar.classList.toggle('is-hidden', !estadoPomodoro.corriendo);
}

function detenerPomodoro() {
  if (estadoPomodoro.intervalo) clearTimeout(estadoPomodoro.intervalo);
  estadoPomodoro.intervalo = null;
  estadoPomodoro.corriendo = false;
}

function terminarFasePomodoro() {
  detenerPomodoro();
  estadoPomodoro.fase = estadoPomodoro.fase === 'foco' ? 'descanso' : 'foco';
  estadoPomodoro.restante =
    estadoPomodoro.fase === 'foco' ? POMODORO_FOCO_S : POMODORO_DESCANSO_S;
  pintarPomodoro();
  anunciar(
    'copiar-live',
    estadoPomodoro.fase === 'descanso' ? 'Focus done. Take a break.' : 'Break over. Back to focus.'
  );
}

function tickPomodoro() {
  if (!estadoPomodoro.corriendo) return;
  estadoPomodoro.restante = Math.ceil((estadoPomodoro.finEn - Date.now()) / 1000);
  if (estadoPomodoro.restante <= 0) {
    terminarFasePomodoro();
    return;
  }
  pintarPomodoro();
}

/*
 * Programa el próximo tick del Pomodoro justo cuando cambia el segundo que se
 * ve (antes un setInterval de 250 ms repintaba cuatro veces por segundo aunque
 * el texto no cambiase). Con la pestaña oculta no se programan ticks: el
 * tiempo sigue corriendo por `finEn` y al volver se pone al día.
 */
function programarTickPomodoro() {
  if (estadoPomodoro.intervalo) {
    clearTimeout(estadoPomodoro.intervalo);
    estadoPomodoro.intervalo = null;
  }
  if (!estadoPomodoro.corriendo) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const restante = estadoPomodoro.finEn - Date.now();
  let espera = restante % 1000;
  if (espera < 20) espera += 1000;
  estadoPomodoro.intervalo = setTimeout(() => {
    estadoPomodoro.intervalo = null;
    tickPomodoro();
    if (estadoPomodoro.corriendo) programarTickPomodoro();
  }, Math.max(50, espera + 15));
  if (estadoPomodoro.intervalo && estadoPomodoro.intervalo.unref) {
    estadoPomodoro.intervalo.unref();
  }
}

function alternarPomodoro() {
  if (estadoPomodoro.corriendo) {
    estadoPomodoro.restante = Math.max(
      0,
      Math.ceil((estadoPomodoro.finEn - Date.now()) / 1000)
    );
    detenerPomodoro();
    pintarPomodoro();
    return;
  }
  if (estadoPomodoro.restante <= 0) {
    estadoPomodoro.restante =
      estadoPomodoro.fase === 'foco' ? POMODORO_FOCO_S : POMODORO_DESCANSO_S;
  }
  estadoPomodoro.finEn = Date.now() + estadoPomodoro.restante * 1000;
  estadoPomodoro.corriendo = true;
  programarTickPomodoro();
  pintarPomodoro();
}

function reiniciarPomodoro() {
  detenerPomodoro();
  estadoPomodoro.fase = 'foco';
  estadoPomodoro.restante = POMODORO_FOCO_S;
  pintarPomodoro();
}

function initEnfoque() {
  const foco = document.getElementById('foco-dia');
  if (foco) {
    foco.value = leerFocoDia();
    foco.addEventListener('change', () => guardarFocoDia(foco.value));
    foco.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        guardarFocoDia(foco.value);
        if (typeof foco.blur === 'function') foco.blur();
      }
    });
  }

  actualizarReloj();
  programarReloj();

  pintarPomodoro();
  const iniciar = document.getElementById('pomodoro-iniciar');
  const pausar = document.getElementById('pomodoro-pausar');
  const reiniciar = document.getElementById('pomodoro-reiniciar');
  if (iniciar) iniciar.addEventListener('click', alternarPomodoro);
  if (pausar) pausar.addEventListener('click', alternarPomodoro);
  if (reiniciar) reiniciar.addEventListener('click', reiniciarPomodoro);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (estadoPomodoro.intervalo) {
          clearTimeout(estadoPomodoro.intervalo);
          estadoPomodoro.intervalo = null;
        }
        return;
      }
      if (estadoPomodoro.corriendo) {
        tickPomodoro();
        if (estadoPomodoro.corriendo) programarTickPomodoro();
      }
    });
  }

  // RSS: pinta la caché guardada (sin red) y deja los botones manuales.
  pintarFeedsRss();
  const rssAnadir = document.getElementById('rss-anadir');
  const rssRefrescar = document.getElementById('rss-refrescar');
  if (rssAnadir) rssAnadir.addEventListener('click', () => void anadirFuenteRss());
  if (rssRefrescar) rssRefrescar.addEventListener('click', () => void refrescarFeedsRss());
  const rssUrl = document.getElementById('rss-url');
  if (rssUrl) {
    rssUrl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void anadirFuenteRss();
    });
  }
}


/* ------------------------------------------------------------------- RSS */

const CLAVE_RSS_FUENTES = 'rssFuentes';
const CLAVE_RSS_ENTRADAS = 'rssEntradas';
const RSS_MAX_FUENTES = 10;
const RSS_MAX_ITEMS = 5;

function leerFuentesRss() {
  try {
    const lista = JSON.parse(localStorage.getItem(CLAVE_RSS_FUENTES) || '[]');
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
      .map((u) => u.trim())
      .slice(0, RSS_MAX_FUENTES);
  } catch (_) {
    return [];
  }
}

function guardarFuentesRss(lista) {
  try {
    localStorage.setItem(CLAVE_RSS_FUENTES, JSON.stringify((lista || []).slice(0, RSS_MAX_FUENTES)));
  } catch (_) {
    // Sin almacenamiento las fuentes valen sólo para esta pestaña.
  }
}

function leerEntradasRss() {
  try {
    const dato = JSON.parse(localStorage.getItem(CLAVE_RSS_ENTRADAS) || '{}');
    if (dato && typeof dato === 'object' && !Array.isArray(dato)) return dato;
  } catch (_) {
    // Caché ilegible: se refresca de cero.
  }
  return {};
}

function guardarEntradasRss(mapa) {
  try {
    localStorage.setItem(CLAVE_RSS_ENTRADAS, JSON.stringify(mapa));
  } catch (_) {
    // Sin almacenamiento, los titulares no sobreviven a la recarga.
  }
}

function decodificarEntidadesXml(texto) {
  return String(texto || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const n = parseInt(dec, 10);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function textoDeEtiquetaXml(bloque, etiqueta) {
  const m = new RegExp('<' + etiqueta + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + etiqueta + '>', 'i').exec(
    bloque
  );
  if (!m) return '';
  // OJO al orden: primero se desenvuelve el CDATA (si no, al quitar
  // etiquetas `<![CDATA[...]]>` se lee como una etiqueta más y se lo come
  // entero); las entidades se decodifican al final para que un &lt; no se
  // convierta en etiqueta de verdad.
  const sinCdata = m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decodificarEntidadesXml(sinCdata.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrae los últimos titulares de un RSS/Atom con expresiones regulares.
 * Sin DOMParser: suficiente para titulares y sin superficie de XXE.
 */
function extraerTitularesRss(xml) {
  const items = [];
  const reBloques = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let m = null;
  while ((m = reBloques.exec(String(xml || ''))) !== null && items.length < RSS_MAX_ITEMS) {
    const bloque = m[1];
    const titulo = textoDeEtiquetaXml(bloque, 'title');
    let enlace = textoDeEtiquetaXml(bloque, 'link');
    if (!enlace) {
      const lm = /<link[^>]*\bhref="([^"]+)"/i.exec(bloque);
      if (lm) enlace = decodificarEntidadesXml(lm[1]).trim();
    }
    const fecha =
      textoDeEtiquetaXml(bloque, 'pubDate') ||
      textoDeEtiquetaXml(bloque, 'updated') ||
      textoDeEtiquetaXml(bloque, 'published');
    if (titulo || enlace) {
      items.push({ titulo: titulo || enlace, enlace: enlace || '', fecha });
    }
  }
  return items;
}

/*
 * leerTextoConTope vive en link-check.js (script en cabeza): lo comparten el
 * comprobador de enlaces y el lector de RSS.
 */

/**
 * ¿La URL del feed apunta a este equipo o a la red local? Mismo criterio que
 * el comprobador de enlaces: la extensión no sondea la LAN. `esDominioLocal`
 * vive en link-check.js y ya normaliza puntos finales (`localhost.`).
 */
function esFuenteRssLocal(url) {
  try {
    const host = new URL(String(url)).hostname;
    return typeof esDominioLocal === 'function' && esDominioLocal(host);
  } catch (_) {
    return false;
  }
}

/** Pide acceso a los orígenes de las fuentes (sin await previo: es un gesto). */
function pedirPermisoRss(fuentes) {
  if (
    typeof chrome === 'undefined' ||
    !chrome.permissions ||
    typeof chrome.permissions.request !== 'function'
  ) {
    return Promise.resolve(false);
  }
  const origenesSet = new Set();
  (fuentes || []).forEach((u) => {
    try {
      const parsed = new URL(u);
      // Sólo http/https: una fuente con otro esquema editada a mano en
      // localStorage no debe colar un origen raro en la petición de permiso.
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
      // Nunca se pide permiso para hosts locales/LAN (aunque estuvieran en
      // localStorage por edición manual).
      if (esFuenteRssLocal(u)) return;
      origenesSet.add(parsed.protocol + '//' + parsed.host + '/*');
      // La variante del esquema contrario también: un feed http que
      // redirige a https (mismo host) necesita ese origen concedido.
      origenesSet.add(
        (parsed.protocol === 'https:' ? 'http://' : 'https://') + parsed.host + '/*'
      );
    } catch (_) {
      // Fuente rara: no aporta origen.
    }
  });
  const origenes = origenesSet.size > 20 ? ['*://*/*'] : Array.from(origenesSet);
  if (origenes.length === 0) return Promise.resolve(false);
  // El helper llama a chrome.permissions.request en este mismo tick (gesto).
  return pedirPermisosOpcionales({ origins: origenes });
}

function pintarFeedsRss() {
  const lista = document.getElementById('rss-lista');
  if (!lista) return;
  lista.replaceChildren();

  const fuentes = leerFuentesRss();
  const entradas = leerEntradasRss();

  if (fuentes.length === 0) {
    lista.appendChild(crearElemento('p', 'salud-seccion-nota', 'No feeds yet. Add one above.'));
    return;
  }

  fuentes.forEach((urlFuente) => {
    const caja = crearElemento('div', 'rss-fuente');
    let dominio = urlFuente;
    try {
      dominio = new URL(urlFuente).hostname;
    } catch (_) {
      // Se enseña la URL tal cual.
    }
    caja.appendChild(crearElemento('span', 'rss-fuente-titulo', dominio));

    const quitar = crearElemento('button', 'ext-pie-btn', '×');
    quitar.type = 'button';
    quitar.title = 'Remove feed';
    quitar.setAttribute('aria-label', 'Remove feed ' + dominio);
    quitar.addEventListener('click', () => {
      guardarFuentesRss(leerFuentesRss().filter((u) => u !== urlFuente));
      const entradas2 = leerEntradasRss();
      delete entradas2[urlFuente];
      guardarEntradasRss(entradas2);
      pintarFeedsRss();
    });
    caja.appendChild(quitar);

    const datos = entradas[urlFuente];
    if (!datos || !datos.items || datos.items.length === 0) {
      caja.appendChild(crearElemento('p', 'salud-seccion-nota', 'Not refreshed yet'));
    } else {
      datos.items.forEach((item) => {
        const fila = crearElemento('div', 'rss-item');
        if (item.enlace && /^https?:\/\//i.test(item.enlace)) {
          const a = document.createElement('a');
          a.setAttribute('href', item.enlace);
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener noreferrer');
          a.textContent = item.titulo;
          fila.appendChild(a);
        } else {
          fila.appendChild(crearElemento('span', null, item.titulo));
        }
        caja.appendChild(fila);
      });
    }
    lista.appendChild(caja);
  });
}

/** Un feed que no contesta no puede dejar el refresco colgado para siempre. */
const RSS_TIMEOUT_MS = 15000;
let refrescoRssEnCurso = false;

/**
 * Refresca las fuentes a mano (nunca al abrir: ni red ni permiso de golpe).
 * El permiso se pide al entrar, todavía dentro del gesto del clic.
 *
 * Cada feed tiene su cuenta atrás (AbortController): antes no había ninguna y
 * un servidor que aceptaba la conexión y no respondía dejaba el bucle parado y
 * el botón sin volver. `temporizadorMs` sólo lo usan las pruebas.
 */
async function refrescarFeedsRss(opciones = {}) {
  if (refrescoRssEnCurso) return false;

  // `opciones.fuentes` permite refrescar solo el feed recién añadido; si no
  // viene, se refrescan todas las guardadas. Se filtran locales/LAN también
  // aquí: con localStorage editado a mano no se sondea la red de casa.
  const lista = Array.isArray(opciones.fuentes) ? opciones.fuentes : leerFuentesRss();
  const fuentes = lista.filter(
    (u) => typeof u === 'string' && /^https?:\/\//i.test(u) && !esFuenteRssLocal(u)
  );
  if (fuentes.length === 0) {
    pintarFeedsRss();
    return false;
  }

  const esperaMaxima =
    Number(opciones.temporizadorMs) > 0 ? Number(opciones.temporizadorMs) : RSS_TIMEOUT_MS;
  refrescoRssEnCurso = true;
  try {
    // Al añadir un feed el permiso ya se pidió en el gesto: no se repite.
    const concedido =
      opciones.permisoConcedido === true ? true : await pedirPermisoRss(fuentes);
    if (!concedido) {
      anunciar('copiar-live', 'Feed access was not granted');
      return false;
    }

    const mapa = leerEntradasRss();
    let actualizados = 0;
    let redirigidos = 0;
    for (const urlFuente of fuentes) {
      let control = null;
      let temporizador = null;
      if (typeof AbortController === 'function') {
        control = new AbortController();
        temporizador = setTimeout(() => {
          try {
            control.abort();
          } catch (_) {
            // Ya terminó.
          }
        }, esperaMaxima);
        if (temporizador && temporizador.unref) temporizador.unref();
      }
      try {
        const r = await fetch(urlFuente, {
          // Los redirects no se siguen: `manual` + `no-cors` convierte un 3xx
          // en `opaqueredirect` sin destino legible y evita que un feed público
          // rebote a un servicio de la LAN. Un feed que redirige se salta.
          mode: 'no-cors',
          redirect: 'manual',
          credentials: 'omit',
          cache: 'no-store',
          // Igual que el comprobador de enlaces: no se filtra el origen
          // chrome-extension:// de la extensión al servidor del feed.
          referrerPolicy: 'no-referrer',
          signal: control ? control.signal : undefined,
        });
        if (r && r.type === 'opaqueredirect') {
          redirigidos++;
          continue;
        }
        if (!r || !r.ok) continue;
        // Defensa en profundidad por si un navegador antiguo siguiera el salto.
        const finalFeed = String((r && r.url) || '');
        if (finalFeed && esFuenteRssLocal(finalFeed)) continue;
        const items = extraerTitularesRss(await leerTextoConTope(r, 1024 * 1024));
        if (items.length > 0) {
          mapa[urlFuente] = { actualizado: Date.now(), items };
          actualizados++;
        }
      } catch (_) {
        // Una fuente caída o que agota el tiempo no tumba el resto.
      } finally {
        if (temporizador) clearTimeout(temporizador);
      }
    }
    guardarEntradasRss(mapa);
    pintarFeedsRss();
    anunciar(
      'copiar-live',
      actualizados > 0
        ? 'Feeds refreshed'
        : redirigidos > 0
          ? 'Feed redirected: not followed for safety'
          : 'Could not refresh any feed'
    );
    return actualizados > 0;
  } finally {
    refrescoRssEnCurso = false;
  }
}

async function anadirFuenteRss() {
  const input = document.getElementById('rss-url');
  const url = input ? String(input.value || '').trim() : '';
  let valida = false;
  try {
    const u = new URL(url);
    valida = u.protocol === 'http:' || u.protocol === 'https:';
  } catch (_) {
    valida = false;
  }
  if (!valida) {
    anunciar('copiar-live', 'Enter a valid feed URL');
    return false;
  }
  if (esFuenteRssLocal(url)) {
    anunciar('copiar-live', 'Local or private feed addresses are not allowed');
    return false;
  }
  const fuentes = leerFuentesRss();
  if (fuentes.includes(url)) {
    anunciar('copiar-live', 'That feed is already added');
    return false;
  }
  if (fuentes.length >= RSS_MAX_FUENTES) {
    anunciar('copiar-live', 'Feed list is full');
    return false;
  }
  const concedido = await pedirPermisoRss([url]);
  if (!concedido) {
    anunciar('copiar-live', 'Feed access was not granted');
    return false;
  }
  fuentes.push(url);
  guardarFuentesRss(fuentes);
  if (input) input.value = '';
  pintarFeedsRss();
  /*
   * Se refresca solo el feed recién añadido: el permiso de su host ya se pidió
   * arriba, dentro de este mismo gesto. Si el refresco no trae titulares (feed
   * caído o formato raro), el aviso del refresco lo dice.
   */
  anunciar('copiar-live', 'Feed added');
  await refrescarFeedsRss({ fuentes: [url], permisoConcedido: true });
  return true;
}

