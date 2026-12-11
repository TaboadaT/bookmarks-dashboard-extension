'use strict';

// El dashboard ya es la página de nueva pestaña (chrome_url_overrides.newtab),
// así que este service worker solo aporta el atajo del icono de la barra.
//
// Nota: si algún día se añade "default_popup" a la clave "action" del manifest,
// el evento onClicked deja de dispararse en silencio.
// Se usa chrome.runtime.getURL() porque chrome.tabs.create() espera URLs
// completamente cualificadas y la resolución de rutas relativas no está documentada.
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
});

/* ---------------------------------------------------------- Omnibox "bm" */

/**
 * Descripción de una sugerencia del omnibox.
 *
 * Chrome interpreta la descripción como XML (admite <match>, <dim>…), así que
 * el título y la URL se escapan: un `&` o un `<` en un marcador no puede romper
 * la sugerencia ni colar etiquetas.
 */
function escaparOmnibox(texto) {
  return String(texto || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Sugerencias a partir de los resultados de chrome.bookmarks.search. */
function sugerenciasDeMarcadores(resultados, maximo) {
  const max = Math.max(1, Number(maximo) || 6);
  const vistos = new Set();
  const salida = [];

  (resultados || []).forEach((bm) => {
    if (!bm || !bm.url || salida.length >= max) return;
    // chrome:// y chrome-extension:// no se abren desde el omnibox de una página web.
    if (!/^https?:/i.test(bm.url)) return;
    if (vistos.has(bm.url)) return;

    vistos.add(bm.url);
    salida.push({
      content: bm.url,
      description:
        escaparOmnibox(bm.title || bm.url) +
        ' — <dim>' +
        escaparOmnibox(bm.url) +
        '</dim>',
    });
  });

  return salida;
}

if (chrome.omnibox && chrome.omnibox.onInputChanged) {
  chrome.omnibox.onInputChanged.addListener((texto, sugerir) => {
    const consulta = String(texto || '').trim();
    if (!consulta) {
      sugerir([]);
      return;
    }

    chrome.bookmarks.search(consulta, (resultados) => {
      if (chrome.runtime.lastError) {
        sugerir([]);
        return;
      }
      sugerir(sugerenciasDeMarcadores(resultados));
    });
  });

  chrome.omnibox.onInputEntered.addListener((texto) => {
    const valor = String(texto || '').trim();
    if (!valor) return;

    if (/^https?:\/\//i.test(valor)) {
      chrome.tabs.create({ url: valor });
      return;
    }

    chrome.bookmarks.search(valor, (resultados) => {
      const primero = (resultados || []).find(
        (bm) => bm && /^https?:/i.test(bm.url || '')
      );
      if (primero) chrome.tabs.create({ url: primero.url });
      else chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
    });
  });
}
