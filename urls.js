/*
 * urls.js - Normalización y validación de URLs (módulo mínimo).
 *
 * Lo cargan el service worker, el popup, la página y el Worker sin arrastrar
 * el resto de comun.js: normalizarUrl y urlImportable pesan ~2 KB y son lo
 * único que necesitan el omnibox, el menú contextual y el popup. La página lo
 * carga en cabeza antes que comun.js, que ya no las duplica.
 */

/* Protocolos que se pueden crear en Chrome (misma lista blanca que app.js). */
const PROTOCOLOS_IMPORTABLES = new Set([
  'http:', 'https:', 'chrome:', 'chrome-extension:',
]);

/* Parámetros que identifican la MISMA página con distinto código de seguimiento. */
const PARAMETROS_SEGUIMIENTO = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|igshid$|ref$)/i;

// ------------------------------------------------------------------- URLs

/**
 * URL canónica para COMPARAR dos marcadores.
 *
 * Dos enlaces que apuntan a lo mismo se normalizan al mismo texto:
 *  - minúsculas en protocolo y host,
 *  - sin fragmento (#seccion),
 *  - sin "/" final,
 *  - sin parámetros de seguimiento (utm_*, fbclid, ...).
 *
 * Se usa para descartar duplicados, no para abrir: la URL original es la
 * que se importa.
 */
function normalizarUrl(url) {
  if (typeof url !== 'string') return '';
  const bruto = url.trim();
  if (!bruto) return '';

  try {
    const u = new URL(bruto);
    u.protocol = u.protocol.toLowerCase();
    u.hostname = u.hostname.toLowerCase();
    u.hash = '';

    // Se quitan los parámetros de seguimiento sólo si hay alguno de ellos:
    // así una URL con "?id=3" conserva su query intacta.
    if (/[?&](utm_[^=&#]*|fbclid|gclid|mc_cid|mc_eid|igshid|ref)=/i.test(u.search)) {
      const params = new URLSearchParams(u.search);
      for (const clave of Array.from(params.keys())) {
        if (PARAMETROS_SEGUIMIENTO.test(clave)) params.delete(clave);
      }
      u.search = params.toString();
    }

    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch (_) {
    // No es una URL absoluta: se comparan las cadenas tal cual.
    return bruto.toLowerCase();
  }
}

/** ¿Se puede crear un marcador con esta URL en Chrome? */
function urlImportable(url) {
  if (typeof url !== 'string' || url.trim() === '') return false;
  try {
    return PROTOCOLOS_IMPORTABLES.has(new URL(url.trim()).protocol);
  } catch (_) {
    return false;
  }
}
