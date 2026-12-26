/*
 * Cliente del ayudante nativo (ping/detect) de Bookmarks Dashboard.
 *
 * Script clásico DIFERIDO: se pide junto con importacion.js (al usar la
 * sección Other Browsers, desde la paleta o al pulsar Find browsers). Usa en
 * tiempo de ejecución los parsers de bookmarks-import.js y los globales de
 * importacion.js/app.js (estadoImportacion, pintar*, mezclarFuentesImportacion,
 * guardarCacheFuentes). Aquí vive el protocolo: conectar, montar los trozos
 * con su presupuesto total y convertir cada fuente en un árbol listo.
 */

/* ------------------------------------------------ Ayudante nativo (opcional) */

/*
 * Un ayudante nativo convierte la detección en UN clic: un pequeño programa
 * local lee los ficheros "Bookmarks" de cada navegador y los entrega por
 * "native messaging". Sin él, Chrome no deja leer AppData desde la extensión
 * (su selector bloquea esa carpeta) y hay que elegir la carpeta de cada
 * navegador a mano.
 *
 * El ayudante es de SÓLO LECTURA y no acepta rutas: la extensión sólo manda
 * "ping" y "detect". El host busca en su propia lista de rutas conocidas y
 * contesta con los ficheros troceados (Chrome limita cada mensaje del host a
 * 1 MB). Aquí se vuelven a montar los trozos y se parsean con el mismo código
 * que un fichero arrastrado.
 */
const AYUDANTE_ID = 'com.auga.bookmarks_detector';
const AYUDANTE_VERSION_ESPERADA = '1.1.0';
const AYUDANTE_TIMEOUT_MS = 30000;
const AYUDANTE_PING_MS = 4000;
const AYUDANTE_TROZO_MAX = 4 * 1024 * 1024;

/*
 * Presupuesto total de lo que se acepta del ayudante. Los topes por mensaje y
 * por número de trozos no acotan la suma (4 096 × 4 MB por fuente); éste sí.
 */
const AYUDANTE_LIMITES = {
  bytesFuente: 64 * 1024 * 1024,
  bytesTotal: 128 * 1024 * 1024,
};

function ayudanteDisponible() {
  return (
    typeof chrome !== 'undefined' &&
    chrome &&
    chrome.runtime &&
    typeof chrome.runtime.connectNative === 'function'
  );
}

/** Id de la propia extensión (para el comando de instalación). */
function idDeLaExtension() {
  try {
    return chrome && chrome.runtime && chrome.runtime.id ? chrome.runtime.id : '';
  } catch (_) {
    return '';
  }
}

/**
 * Base64 → bytes.
 *
 * Se usa `atob` cuando existe (es el camino nativo y el rápido): medido con un
 * payload de 1,5 MB, 19,8 ms con el decodificador propio frente a 2,5 ms con
 * el nativo. El decodificador propio queda como reserva para los contextos en
 * los que no hay `atob` (y para el arnés de pruebas, que debe poder ejercitar
 * los dos caminos).
 */
function base64ABytes(texto) {
  const bruto = String(texto || '');

  if (typeof atob === 'function') {
    try {
      const binario = atob(bruto);
      const bytes = new Uint8Array(binario.length);
      for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
      return bytes;
    } catch (_) {
      // Base64 inválido: se cae al decodificador propio, que es tolerante.
    }
  }

  const limpio = bruto.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.floor((limpio.length * 3) / 4) + 3);
  const alfabeto =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  let salida = 0;
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < limpio.length; i++) {
    const valor = alfabeto.indexOf(limpio[i]);
    if (valor < 0) continue;
    buffer = (buffer << 6) | valor;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[salida++] = (buffer >> bits) & 0xff;
    }
  }

  return bytes.subarray(0, salida);
}

/**
 * Marca local «el ayudante ya respondió bien una vez».
 *
 * Con esa marca, al abrir la pestaña se reanuda el escaneo en segundo plano
 * (caché de 6 h de por medio) sin esperar al primer gesto: la detección es
 * automática de verdad. Sin la marca no se despierta nada — en una
 * instalación sin ayudante, cada pestaña nueva no debe lanzar ni un ping.
 */
const CLAVE_AYUDANTE_OK = 'ayudanteDetectadoOk';

function ayudanteFuncionadoAlgunaVez() {
  try {
    return localStorage.getItem(CLAVE_AYUDANTE_OK) === '1';
  } catch (_) {
    return false;
  }
}

function marcarAyudanteOk() {
  try {
    localStorage.setItem(CLAVE_AYUDANTE_OK, '1');
  } catch (_) {
    // Sin almacenamiento la marca vale sólo para esta pestaña (no se guarda).
  }
}

/** ¿Responde el ayudante con una versión distinta de la esperada? */
function ayudanteDesactualizado(info) {
  return !!(
    info &&
    info.estado === 'ok' &&
    info.version &&
    String(info.version) !== AYUDANTE_VERSION_ESPERADA
  );
}

/**
 * Comprueba si el ayudante está instalado y responde.
 *
 * Se guarda la promesa: `init` y la reanudación del escaneo la comparten, así
 * que sólo se lanza un "ping" por carga.
 */
function comprobarAyudante(forzar) {
  if (!forzar && estadoImportacion.promesaAyudante) {
    return estadoImportacion.promesaAyudante;
  }

  const promesa = new Promise((resolver) => {
    if (!ayudanteDisponible()) {
      estadoImportacion.ayudante = {
        estado: 'ausente',
        version: '',
        motivo: 'no-api',
      };
      pintarAyudante();
      resolver(false);
      return;
    }

    estadoImportacion.ayudante = {
      estado: 'comprobando',
      version: '',
      motivo: '',
    };
    pintarAyudante();

    let puerto = null;
    let terminado = false;
    let temporizador = null;

    const acabar = (ok, motivo, version) => {
      if (terminado) return;
      terminado = true;
      if (temporizador) clearTimeout(temporizador);
      if (puerto) {
        try {
          puerto.disconnect();
        } catch (_) {
          // El puerto ya estaba cerrado.
        }
      }

      if (ok) {
        estadoImportacion.ayudante = {
          estado: 'ok',
          version: version || '',
          motivo: '',
        };
        marcarAyudanteOk();
      } else {
        /*
         * "Specified native messaging host not found" es lo normal cuando no
         * está instalado; cualquier otro motivo es un fallo que merece decirlo.
         */
        const noInstalado =
          !motivo ||
          motivo === 'no-helper' ||
          motivo === 'no-api' ||
          /not found|not installed|specified native messaging host/i.test(motivo);

        estadoImportacion.ayudante = {
          estado: noInstalado ? 'ausente' : 'error',
          version: '',
          motivo: noInstalado ? '' : motivo,
        };
      }

      pintarAyudante();
      resolver(ok);
    };

    try {
      puerto = chrome.runtime.connectNative(AYUDANTE_ID);
    } catch (e) {
      acabar(false, 'no-helper');
      return;
    }

    puerto.onMessage.addListener((msg) => {
      if (msg && msg.evento === 'pong') acabar(true, '', msg.version);
    });

    puerto.onDisconnect.addListener(() => {
      let motivo = 'no-helper';
      try {
        const error = chrome.runtime.lastError;
        if (error && error.message) motivo = error.message;
      } catch (_) {
        // Sin lastError no hay nada más que decir.
      }
      acabar(false, motivo);
    });

    try {
      puerto.postMessage({ cmd: 'ping' });
    } catch (e) {
      acabar(false, 'no-helper');
      return;
    }

    temporizador = setTimeout(() => acabar(false, 'timeout'), AYUDANTE_PING_MS);
  });

  estadoImportacion.promesaAyudante = promesa;
  return promesa;
}

/**
 * Pide al ayudante la lista de navegadores.
 *
 * Devuelve { fuentes, avisos, buscados, version }. Los trozos se montan por
 * `id` y se parsean con `parseBookmarkText`, igual que un fichero elegido a
 * mano, así que el resto del panel no cambia.
 */
function detectarConAyudante() {
  return new Promise((resolver, rechazar) => {
    if (!ayudanteDisponible()) {
      rechazar(new Error('no-api'));
      return;
    }

    let puerto = null;
    let terminado = false;
    let temporizador = null;
    let version = '';
    const pendientes = new Map();
    const orden = [];
    const avisos = [];
    let bytesTotales = 0;

    const cerrar = () => {
      if (temporizador) clearTimeout(temporizador);
      if (puerto) {
        try {
          puerto.disconnect();
        } catch (_) {
          // Ya estaba cerrado.
        }
      }
    };

    const fallar = (motivo) => {
      if (terminado) return;
      terminado = true;
      cerrar();
      rechazar(new Error(motivo));
    };

    try {
      puerto = chrome.runtime.connectNative(AYUDANTE_ID);
    } catch (e) {
      rechazar(e);
      return;
    }

    puerto.onMessage.addListener((msg) => {
      if (!msg) return;

      /*
       * Un aviso es un mensaje con "evento": "aviso". Pero el host es un
       * programa aparte: si una versión suya se olvidara de la etiqueta, el
       * aviso se perdería en silencio (y con él la explicación de por qué un
       * navegador no aparecía). Por eso, un mensaje sin "evento" pero con
       * "mensaje" se acepta como aviso: perder la explicación es peor que
       * aceptar un mensaje de más.
       */
      if (!msg.evento) {
        if (typeof msg.mensaje === 'string' && msg.mensaje) {
          avisos.push({
            navegador: msg.navegador || '',
            perfil: msg.perfil || '',
            mensaje: msg.mensaje,
          });
        }
        return;
      }

      if (msg.evento === 'inicio') {
        version = msg.version || '';
        return;
      }

      if (msg.evento === 'fuente') {
        if (pendientes.size >= 300) {
          fallar('too-many-sources');
          return;
        }
        const total = Math.max(1, Number(msg.total) || 1);
        if (total > 4096) {
          fallar('bad-chunk-count');
          return;
        }
        pendientes.set(msg.id, {
          meta: msg,
          trozos: new Array(total),
          total,
          traidos: new Set(),
          bytes: 0,
        });
        orden.push(msg.id);
        return;
      }

      if (msg.evento === 'trozo') {
        const entrada = pendientes.get(msg.id);
        if (!entrada) return;
        const trozo = String(msg.base64 || '');
        if (trozo.length > AYUDANTE_TROZO_MAX) {
          fallar('bad-chunk');
          return;
        }
        const n = Number(msg.n) || 0;
        if (n < 0 || n >= entrada.trozos.length) return;

        /*
         * Presupuesto de bytes: los topes por mensaje, por fuente y por número
         * de fuentes no acotan el TOTAL (4 096 trozos de 4 MB por fuente). Un
         * host con un fallo podía llenar la memoria de la pestaña con trozos
         * válidos; aquí se corta en cuanto una fuente o el conjunto se pasa.
         */
        const anterior = typeof entrada.trozos[n] === 'string' ? entrada.trozos[n].length : 0;
        const delta = trozo.length - anterior;
        entrada.bytes += delta;
        bytesTotales += delta;
        if (entrada.bytes > AYUDANTE_LIMITES.bytesFuente ||
            bytesTotales > AYUDANTE_LIMITES.bytesTotal) {
          fallar('too-big');
          return;
        }

        /*
         * Se apunta el índice que ha llegado de verdad: un `n` repetido o un
         * mensaje perdido por el camino dejan el array con huecos, y un
         * `join('')` sobre un array con huecos se traga el hueco en silencio
         * (llegaría un fichero truncado, parseable a medias o basura).
         */
        entrada.traidos.add(n);
        entrada.trozos[n] = trozo;
        return;
      }

      if (msg.evento === 'aviso') {
        avisos.push({
          navegador: msg.navegador || '',
          perfil: msg.perfil || '',
          mensaje: msg.mensaje || '',
        });
        return;
      }

      if (msg.evento === 'error') {
        fallar(msg.codigo || 'host-error');
        return;
      }

      if (msg.evento === 'fin') {
        if (terminado) return;
        terminado = true;
        cerrar();

        const fuentes = [];
        orden.forEach((id) => {
          const entrada = pendientes.get(id);
          if (!entrada) return;
          /*
           * Antes de unir se comprueba que han llegado TODOS los trozos que el
           * ayudante prometió. Si falta alguno se avisa y esa fuente no se
           * añade: es un fichero a medias y no se puede importar sin saberlo.
           */
          if (entrada.traidos.size !== entrada.total) {
            avisos.push({
              navegador: entrada.meta.navegador || '',
              perfil: entrada.meta.perfil || '',
              mensaje:
                'The ' +
                (entrada.meta.archivo || 'file') +
                ' came incomplete from the scanner: ' +
                entrada.traidos.size +
                ' of ' +
                entrada.total +
                ' pieces. Try again, or import that file by hand with ' +
                '\u201cImport a file\u2026\u201d.',
            });
            return;
          }
          const fuente = fuenteDesdeAyudante(
            entrada.meta,
            entrada.trozos.join('')
          );
          if (fuente) fuentes.push(fuente);
        });

        resolver({
          fuentes,
          avisos,
          buscados: Array.isArray(msg.buscados) ? msg.buscados : [],
          version,
        });
      }
    });

    puerto.onDisconnect.addListener(() => {
      let motivo = 'disconnected';
      try {
        const error = chrome.runtime.lastError;
        if (error && error.message) motivo = error.message;
      } catch (_) {
        // Sin lastError, el motivo genérico.
      }
      fallar(motivo);
    });

    try {
      puerto.postMessage({ cmd: 'detect' });
    } catch (e) {
      fallar('post-failed');
      return;
    }

    temporizador = setTimeout(
      () => fallar('timeout'),
      AYUDANTE_TIMEOUT_MS
    );
  });
}

/** Convierte una entrada del ayudante en una fuente del panel. */
function fuenteDesdeAyudante(meta, base64) {
  if (!meta) return null;

  let bytes;
  try {
    bytes = base64ABytes(base64);
  } catch (_) {
    return null;
  }
  if (!bytes.length) return null;

  const esFirefox = String(meta.formato || '').toLowerCase() === 'firefox';
  const nombre = meta.archivo || 'Bookmarks';

  let texto = '';
  if (esFirefox) {
    // Puede ser .jsonlz4 (LZ4 de Firefox) o ya JSON plano.
    texto = descomprimirFirefoxLz4(bytes) || '';
    if (!texto) {
      try {
        texto = new TextDecoder().decode(bytes);
      } catch (_) {
        return null;
      }
    }
  } else {
    try {
      texto = new TextDecoder().decode(bytes);
    } catch (_) {
      return null;
    }
  }

  const arbol = parseBookmarkText(texto, nombre);
  if (!arbol) return null;

  prepararArbol(arbol);

  const perfil = meta.perfil || '';
  return {
    /*
     * El id lleva la ruta completa: dos perfiles del mismo navegador se
     * llaman igual ("Default") y uno pisaría al otro.
     */
    id:
      'nativo:' +
      (meta.clave || 'nav') +
      ':' +
      normalizarRuta(meta.ruta || perfil || nombre),
    formato: esFirefox ? IMPORT_FORMATO_FIREFOX : IMPORT_FORMATO_CHROMIUM,
    navegador: meta.navegador || 'Browser',
    clave: meta.clave || 'chromium',
    perfil,
    etiqueta: meta.navegador || 'Browser',
    detalle: (perfil ? 'Profile ' + perfil + ' · ' : '') + nombre,
    ruta: meta.ruta || '',
    arbol,
    cuentas: contarNodos(arbol.children),
  };
}

/**
 * Escanea con el ayudante y pinta el resultado.
 *
 * Devuelve true si el ayudante respondió (aunque no encontrara nada): en ese
 * caso la detección está completa. Devuelve false si no está instalado o
 * falló; el llamante enseña la instalación única, sin abrir ningún selector.
 */
async function escanearConAyudante() {
  if (!ayudanteDisponible()) return false;

  const estado = estadoImportacion.ayudante && estadoImportacion.ayudante.estado;
  if (estado !== 'ok') {
    /*
     * Si aún no se ha comprobado (o el ping está en vuelo), se espera: el
     * usuario acaba de instalar el ayudante y no debería tener que recargar.
     * Si la última vez falló, un clic explícito lo reintenta. Si ya se
     * comprobó y no está instalado, no se pierde tiempo en cada clic.
     */
    if (!estado || estado === 'comprobando' || estado === 'error') {
      if (!(await comprobarAyudante(estado === 'error'))) return false;
    } else {
      return false;
    }
  }

  estadoImportacion.escaneando = true;
  estadoImportacion.avisoEscaneo = null;
  pintarEstadoImportacion();

  let deteccion;
  try {
    deteccion = await detectarConAyudante();
  } catch (e) {
    estadoImportacion.ayudante = {
      estado: 'error',
      version: '',
      motivo: (e && e.message) || 'error',
    };
    pintarAyudante();
    mostrarAvisoEscaneo(
      'The helper failed (' +
        estadoImportacion.ayudante.motivo +
        '). Open Setup below, or use “Import a file…” instead.'
    );
    return false;
  } finally {
    estadoImportacion.escaneando = false;
  }

  estadoImportacion.ayudante = {
    estado: 'ok',
    version: deteccion.version || '',
    motivo: '',
  };
  marcarAyudanteOk();
  estadoImportacion.avisos = deteccion.avisos || [];
  estadoImportacion.buscados = deteccion.buscados || [];
  estadoImportacion.avisoEscaneo = null;

  mezclarFuentesImportacion(deteccion.fuentes);
  estadoImportacion.momentoEscaneo = Date.now();
  await guardarCacheFuentes(estadoImportacion.fuentes);
  pintarFuentesImportacion();
  pintarEstadoImportacion();
  pintarAyudante();
  return true;
}

