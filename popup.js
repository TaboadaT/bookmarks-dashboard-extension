/*
 * Popup del icono: «Guardar esta página».
 *
 * Script clásico propio del popup (no comparte DOM con el panel). La
 * pestaña actual llega por el permiso activeTab, concedido al pulsar el
 * icono; los permisos `tabs`/`activeTab` son OPCIONALES —la instalación no
 * avisa de nada— y sin ellos el popup simplemente dice que se abra desde
 * una pestaña web. La carpeta destino se recuerda entre usos.
 */
(function () {
  function porId(id) {
    return document.getElementById(id);
  }

  /*
   * Envuelve una API de Chrome (callback o promesa) en promesa. En el
   * camino de callback se comprueba `chrome.runtime.lastError`: sin esto,
   * un alta fallida (p. ej. la carpeta destino ya no existe) resolvía con
   * `undefined` y el popup decía «Saved» sin haber guardado nada.
   */
  function promesaDe(fn) {
    return new Promise((resolver, rechazar) => {
      try {
        const r = fn((v) => {
          const err = chrome.runtime && chrome.runtime.lastError;
          if (err) rechazar(new Error(err.message || 'Chrome API error'));
          else resolver(v);
        });
        if (r && typeof r.then === 'function') r.then(resolver, rechazar);
      } catch (e) {
        rechazar(e);
      }
    });
  }

  async function initPopupGuardarPagina() {
    const tituloEl = porId('popup-titulo');
    const urlEl = porId('popup-url');
    const destinoEl = porId('popup-destino');
    const guardarBtn = porId('popup-guardar');
    const avisoEl = porId('popup-aviso');
    if (!tituloEl || !destinoEl || !guardarBtn) return;

    const avisar = (texto) => {
      if (avisoEl) avisoEl.textContent = texto;
    };

    let pestana = null;

    // Destinos: raíces de Chrome y carpetas de primer nivel, como el importador.
    try {
      const arbol = await promesaDe((cb) => chrome.bookmarks.getTree(cb));
      const raices = (arbol && arbol[0] && arbol[0].children) || [];
      destinoEl.replaceChildren();

      const grupo = document.createElement('optgroup');
      grupo.label = 'Chrome folders';
      raices.forEach((raiz) => {
        const opcion = document.createElement('option');
        opcion.value = String(raiz.id);
        opcion.textContent = raiz.title || '(untitled)';
        grupo.appendChild(opcion);
      });
      destinoEl.appendChild(grupo);

      /*
       * Mismo tope que el desplegable de importación: un perfil con cientos de
       * carpetas de primer nivel no llena el <select>; si se corta, se avisa.
       */
      let totalHijos = 0;
      raices.forEach((raiz) => {
        (raiz.children || []).forEach((carpeta) => {
          if (carpeta && !carpeta.url) totalHijos++;
        });
      });
      let puestas = 0;
      raices.forEach((raiz) => {
        (raiz.children || []).forEach((carpeta) => {
          if (!carpeta || carpeta.url || puestas >= 50) return;
          puestas++;
          const opcion = document.createElement('option');
          opcion.value = String(carpeta.id);
          opcion.textContent = carpeta.title || '(untitled)';
          destinoEl.appendChild(opcion);
        });
      });
      if (totalHijos > 50) {
        const mas = document.createElement('option');
        mas.value = '';
        mas.disabled = true;
        mas.textContent = '… and ' + (totalHijos - 50) + ' more folders (not listed)';
        destinoEl.appendChild(mas);
      }

      let recordado = '';
      try {
        recordado = localStorage.getItem('popupDestinoId') || '';
      } catch (_) {
        recordado = '';
      }
      const opciones = Array.from(destinoEl.querySelectorAll('option'));
      const elegida =
        opciones.find((o) => !o.disabled && String(o.value) === recordado) ||
        opciones[1] ||
        opciones[0];
      if (elegida) elegida.selected = true;
    } catch (_) {
      // Sin árbol no hay destinos: el aviso de guardar lo dirá.
    }

    try {
      const tabs = await promesaDe((cb) =>
        chrome.tabs.query({ active: true, currentWindow: true }, cb)
      );
      pestana = tabs && tabs[0] ? tabs[0] : null;
    } catch (_) {
      pestana = null;
    }

    if (urlEl) urlEl.textContent = pestana ? pestana.url || '' : '';
    if (pestana && tituloEl) tituloEl.value = pestana.title || '';

    /*
     * Un doble clic (o dos activaciones seguidas con el teclado) no puede
     * lanzar dos altas: `guardarBtn.disabled` sólo se ponía al final, después
     * de getTree y create, y los dos clics pasaban la comprobación de
     * duplicado antes de que el primero terminara. El guard se activa antes
     * del primer await y sólo se levanta si no se llegó a guardar.
     */
    let guardando = false;
    guardarBtn.addEventListener('click', async () => {
      if (guardando) return;
      if (!pestana || !pestana.url) {
        avisar('Open this from a web page tab');
        return;
      }
      const url = String(pestana.url);
      if (!/^https?:\/\//i.test(url) && !/^chrome:\/\//i.test(url)) {
        avisar('This page cannot be bookmarked');
        return;
      }
      if (typeof urlImportable === 'function' && !urlImportable(url)) {
        avisar('This page cannot be bookmarked');
        return;
      }

      const destinoId =
        destinoEl.value ||
        (destinoEl.querySelectorAll('option')[0] || {}).value ||
        '';
      if (!destinoId) {
        avisar('No folder available');
        return;
      }

      guardando = true;
      guardarBtn.disabled = true;
      let guardado = false;
      try {
        const arbol = await promesaDe((cb) => chrome.bookmarks.getTree(cb));
        const norm = typeof normalizarUrl === 'function' ? normalizarUrl(url) : url;
        let duplicado = false;
        (function rec(nodos) {
          (nodos || []).forEach((n) => {
            if (!n) return;
            if (
              n.url &&
              typeof normalizarUrl === 'function' &&
              normalizarUrl(n.url) === norm
            ) {
              duplicado = true;
            }
            rec(n.children);
          });
        })(arbol && arbol[0] ? arbol[0].children : arbol);
        if (duplicado) {
          avisar('Already bookmarked');
          return;
        }

        await promesaDe((cb) =>
          chrome.bookmarks.create(
            { parentId: String(destinoId), title: tituloEl.value || url, url },
            cb
          )
        );
        try {
          localStorage.setItem('popupDestinoId', String(destinoId));
        } catch (_) {
          // Sin almacenamiento el destino no se recuerda; nada más.
        }
        guardado = true;
        avisar('Saved');
      } catch (_) {
        avisar('Could not save the bookmark');
      } finally {
        guardando = false;
        if (!guardado) guardarBtn.disabled = false;
      }
    });
  }

  if (document.getElementById('popup-guardar')) void initPopupGuardarPagina();
})();
