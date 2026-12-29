/*
 * precarga-arbol.js - Arranque temprano del árbol y de su caché en el <head>.
 *
 * Dos lecturas al principio, antes de que se carguen los scripts del cuerpo:
 *
 *  1. La caché especulativa del árbol en IndexedDB (~10 ms con 20.000
 *     marcadores). Se pide PRIMERO y se espera como mucho 60 ms: así no compite
 *     con la serialización del árbol de Chrome y app.js puede pintar la rejilla
 *     al instante mientras llega el árbol fresco.
 *  2. chrome.bookmarks.getTree (~90 ms con 20.000 marcadores), en cuanto
 *     termina (o vence) la lectura de la caché. app.js consume ambos resultados
 *     una sola vez en loadBookmarks.
 *
 * Solo actúa en páginas chrome-extension://: en file://, popup, SW y en el
 * arnés de pruebas no hace nada.
 */
(function () {
  try {
    const esExtension = typeof window !== 'undefined' && window.location &&
      /^chrome-extension:$/i.test(String(window.location.protocol || ''));
    if (!esExtension) return;
    if (typeof chrome === 'undefined' || !chrome.bookmarks ||
        typeof chrome.bookmarks.getTree !== 'function') return;

    /* ------------------------------------------------ Caché del árbol (IDB) */
    const cacheArbol = { listo: false, registro: null, error: null, consumido: false, oyentes: [] };
    globalThis.__arbolCachePrecargada = cacheArbol;

    const avisarCache = () => {
      const oyentes = cacheArbol.oyentes.slice();
      cacheArbol.oyentes.length = 0;
      oyentes.forEach((fn) => {
        try { fn(); } catch (_) { /* el consumidor gestiona sus errores */ }
      });
    };

    /* ------------------------------------------- getTree (árbol fresco) */
    const precargado = { listo: false, error: null, arbol: null, oyentes: [] };
    globalThis.__arbolPrecargado = precargado;

    let getTreeLanzado = false;
    const lanzarGetTree = () => {
      if (getTreeLanzado) return;
      getTreeLanzado = true;
      try {
        chrome.bookmarks.getTree((tree) => {
          let error = null;
          try {
            if (chrome.runtime && chrome.runtime.lastError) {
              // Leer lastError lo limpia; se guarda solo el mensaje.
              error = chrome.runtime.lastError.message || 'error';
            }
          } catch (_) {
            error = null;
          }
          precargado.error = error;
          precargado.arbol = Array.isArray(tree) ? tree : null;
          precargado.listo = true;
          const oyentes = precargado.oyentes.slice();
          precargado.oyentes.length = 0;
          oyentes.forEach((fn) => {
            try { fn(); } catch (_) { /* nada que hacer */ }
          });
        });
      } catch (e) {
        precargado.error = (e && e.message) || 'precarga fallida';
        precargado.arbol = null;
        precargado.listo = true;
        const oyentes = precargado.oyentes.slice();
        precargado.oyentes.length = 0;
        oyentes.forEach((fn) => {
          try { fn(); } catch (_) { /* nada que hacer */ }
        });
      }
    };

    const acabarCache = (registro, error) => {
      if (cacheArbol.listo) return;
      cacheArbol.registro = registro || null;
      cacheArbol.error = error || null;
      cacheArbol.listo = true;
      avisarCache();
      // getTree arranca en cuanto la caché está resuelta (o al vencer el tope).
      lanzarGetTree();
    };

    if (typeof indexedDB === 'undefined') {
      acabarCache(null, 'sin IndexedDB');
    } else {
      try {
        const peticion = indexedDB.open('bookmarks-dashboard-arbol-cache', 1);
        peticion.onupgradeneeded = () => {
          try {
            const bd = peticion.result;
            if (!bd.objectStoreNames.contains('arbol')) bd.createObjectStore('arbol');
          } catch (_) { /* sin almacén no hay caché */ }
        };
        peticion.onerror = () => acabarCache(null, 'error al abrir');
        peticion.onblocked = () => acabarCache(null, 'base bloqueada');
        peticion.onsuccess = () => {
          const bd = peticion.result;
          try {
            const tx = bd.transaction('arbol', 'readonly');
            const lectura = tx.objectStore('arbol').get('ultimo');
            lectura.onsuccess = () => {
              try { bd.close(); } catch (_) { /* ya cerrada */ }
              acabarCache(lectura.result || null, null);
            };
            lectura.onerror = () => {
              try { bd.close(); } catch (_) { /* ya cerrada */ }
              acabarCache(null, 'error de lectura');
            };
          } catch (e) {
            try { bd.close(); } catch (_) { /* ya cerrada */ }
            acabarCache(null, 'transacción fallida');
          }
        };
      } catch (_) {
        acabarCache(null, 'apertura fallida');
      }
    }

    // Tope: si IndexedDB no contesta (raro), getTree no puede quedarse esperando.
    setTimeout(() => {
      acabarCache(null, 'tiempo de espera');
      lanzarGetTree();
    }, 60);
  } catch (_) {
    /* Sin precarga: app.js usará chrome.bookmarks.getTree y leerá la caché. */
  }
})();
