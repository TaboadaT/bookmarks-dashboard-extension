/*
 * precarga-arbol.js - Lanza chrome.bookmarks.getTree desde el <head>.
 *
 * La lectura del árbol de Chrome es la fase más lenta del arranque con
 * bibliotecas grandes (decenas de ms de espera en la API). Lanzarla aquí,
 * antes de que el parser termine el body y se carguen urls.js/comun.js/...
 * permite solapar esa espera con el resto del arranque. app.js consume el
 * resultado UNA sola vez en loadBookmarks (el árbol viene clonado por Chrome,
 * no se reutiliza para refrescos posteriores).
 *
 * Solo actúa en páginas chrome-extension:// con chrome.bookmarks disponible:
 * en file://, en el popup/SW y en el arnés de pruebas no hace nada.
 */
(function () {
  try {
    const esExtension = typeof window !== 'undefined' && window.location &&
      /^chrome-extension:$/i.test(String(window.location.protocol || ''));
    if (!esExtension) return;
    if (typeof chrome === 'undefined' || !chrome.bookmarks ||
        typeof chrome.bookmarks.getTree !== 'function') return;

    const cache = { listo: false, error: null, arbol: null, oyentes: [] };
    globalThis.__arbolPrecargado = cache;

    const avisar = () => {
      const oyentes = cache.oyentes.slice();
      cache.oyentes.length = 0;
      oyentes.forEach((fn) => {
        try { fn(); } catch (_) { /* el consumidor gestiona sus errores */ }
      });
    };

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
      cache.error = error;
      cache.arbol = Array.isArray(tree) ? tree : null;
      cache.listo = true;
      avisar();
    });
  } catch (_) {
    const cache = globalThis.__arbolPrecargado;
    if (cache) {
      cache.error = 'precarga fallida';
      cache.listo = true;
      const oyentes = cache.oyentes.slice();
      cache.oyentes.length = 0;
      oyentes.forEach((fn) => {
        try { fn(); } catch (__) { /* nada que hacer */ }
      });
    }
  }
})();
