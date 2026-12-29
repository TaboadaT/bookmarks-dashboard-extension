/*
 * Worker de parseo de la importación de Bookmarks Dashboard.
 *
 * El parseo de un Bookmarks o de un HTML exportado grande es síncrono y
 * bloquearía el hilo de la página; aquí se hace fuera y se devuelve
 * { ok, leido } con `leido = { arbol, formato }` (o null). Reutiliza urls.js,
 * comun.js y bookmarks-import.js con importScripts: los parsers son exactamente
 * los mismos que en el hilo principal. La CSP permite `worker-src 'self'`.
 */
importScripts('urls.js');
importScripts('comun.js');
importScripts('bookmarks-import.js');

self.onmessage = (e) => {
  const datos = e && e.data;
  try {
    const leido = parseBookmarkConFormato(datos ? datos.texto : '');
    self.postMessage({ ok: !!leido, leido });
  } catch (_) {
    self.postMessage({ ok: false, leido: null });
  }
};
