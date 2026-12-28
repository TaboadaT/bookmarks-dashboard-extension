/*
 * herramientas.js - Exportación de marcadores (CSV, Markdown, HTML y JSON).
 *
 * Módulo diferido: se pide al abrir el menú de exportar, al lanzar una
 * exportación desde la paleta o al usar Export en ajustes/atajos. Antes vivía
 * en utilidades.js (en cabeza) y cargaba en cada pestaña nueva aunque nadie
 * exportara nada; ahora utilidades.js conserva solo los helpers pequeños
 * (fechaDeHoy, descargarArchivo, búsquedas, colores e IndexedDB).
 *
 * Usa en tiempo de ejecución globals del núcleo (estado, nivel, estadoVista,
 * obtenerArbolDeMarcadores, anunciar, urlSegura, etc.) y descargarArchivo de
 * utilidades.js. No se ejecuta nada al cargar: solo define funciones.
 */

/** Fila de exportación: título, URL y carpeta. */
function filaDeExportacion(bm, folder) {
  return {
    title: (bm && bm.title) || '',
    url: (bm && bm.url) || '',
    folder: folder || '',
  };
}

/** Lo que se exporta: la búsqueda abierta, la carpeta actual o toda la biblioteca. */
async function datosParaExportar() {
  const dropdown = document.getElementById('search-results');
  if (
    dropdown &&
    dropdown.classList.contains('active') &&
    Array.isArray(estado.resultados) &&
    estado.resultados.length > 0
  ) {
    return estado.resultados.map((bm) =>
      filaDeExportacion(bm, rutaDeCarpetaDelMarcador(bm))
    );
  }

  if (nivel.tipo === 'carpeta' && nivel.folderId !== null) {
    const ruta = estado.pila.map((n) => n.title || '').filter(Boolean).join(' / ');
    return (nivel.bookmarks || []).map((bm) => filaDeExportacion(bm, ruta));
  }

  const arbol = await obtenerArbolDeMarcadores({ cache: true });
  if (!arbol || !arbol[0]) return [];
  return marcadoresDelArbol(arbol[0]).map((bm) =>
    filaDeExportacion(bm, rutaDeCarpetaDelMarcador(bm))
  );
}

function exportarACSV(filas) {
  const escapar = (valor) => {
    const texto = String(valor === undefined || valor === null ? '' : valor);
    /*
     * Inyección de fórmulas: una celda que empieza por =, +, -, @ (o con
     * tabuladores delante) se ejecuta como fórmula al abrir el CSV en una
     * hoja de cálculo. Un título importado de un HTML ajeno puede traerla.
     * El prefijo ' la muestra como texto sin alterar el resto.
     */
    const seguro = /^[=+\-@\t\r]/.test(texto) ? "'" + texto : texto;
    return '"' + seguro.replace(/"/g, '""') + '"';
  };

  const lineas = ['"title","url","folder"'];
  (filas || []).forEach((f) => {
    lineas.push(
      [
        escapar(f.title),
        escapar(f.url),
        escapar(f.folder),
      ].join(',')
    );
  });

  // BOM: Excel abre el UTF-8 con acentos sin preguntar.
  return '\ufeff' + lineas.join('\r\n');
}

function exportarAMarkdown(filas) {
  const sinSaltos = (texto) => String(texto || '').replace(/[\r\n]+/g, ' ');
  const escaparTitulo = (texto) => sinSaltos(texto).replace(/([\[\]])/g, '\\$1');
  return (filas || [])
    .map((f) => {
      // En Markdown también rompen el enlace los paréntesis sin escapar.
      const url = String(f.url || '').replace(/[\r\n]+/g, '').replace(/[()]/g, '\\$&');
      return '- [' + escaparTitulo(f.title || f.url) + '](' + url + ')' +
        (f.folder ? ' - ' + sinSaltos(f.folder) : '');
    })
    .join('\n');
}

/*
 * Exportación HTML (formato Netscape): la que cualquier navegador sabe
 * importar, con la jerarquía de carpetas. Es de la biblioteca ENTERA (el
 * árbol), no de la vista: un HTML de la vista pelaría las carpetas.
 */
function escaparHtmlExport(texto) {
  return String(texto === undefined || texto === null ? '' : texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function exportarAHTML(arbol) {
  const fecha = (ms) => {
    const s = Math.floor(Number(ms) / 1000);
    return Number.isFinite(s) && s > 0 ? ' ADD_DATE="' + s + '"' : '';
  };
  const lineas = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks Dashboard export</TITLE>',
    '<H1>Bookmarks Dashboard export</H1>',
    '<DL><p>',
  ];
  (function rec(nodos) {
    (nodos || []).forEach((nodo) => {
      if (!nodo) return;
      if (nodo.url) {
        lineas.push(
          '    <DT><A HREF="' + escaparHtmlExport(nodo.url) + '"' + fecha(nodo.dateAdded) + '>' +
            escaparHtmlExport(nodo.title || nodo.url) + '</A>'
        );
      } else {
        lineas.push(
          '    <DT><H3' + fecha(nodo.dateAdded) + '>' +
            escaparHtmlExport(nodo.title || '(untitled folder)') + '</H3>'
        );
        lineas.push('    <DL><p>');
        rec(nodo.children);
        lineas.push('    </DL><p>');
      }
    });
  })(arbol);
  lineas.push('</DL><p>');
  return lineas.join('\n');
}

/** Árbol mínimo para JSON: sin ids de Chrome (no son portables). */
function arbolAJSON(nodos) {
  return (nodos || [])
    .filter((n) => n)
    .map((nodo) => {
      const salida = { title: nodo.title || '' };
      if (nodo.url) {
        salida.url = nodo.url;
        if (Number(nodo.dateAdded) > 0) salida.dateAdded = nodo.dateAdded;
      } else {
        salida.children = arbolAJSON(nodo.children);
      }
      return salida;
    });
}

function exportarAJSON(arbol) {
  return JSON.stringify(arbolAJSON(arbol), null, 2);
}

async function exportarVistaActual(formato) {
  // HTML y JSON son de la biblioteca entera (con carpetas), no de la vista.
  if (formato === 'html' || formato === 'json') {
    const arbol = await obtenerArbolDeMarcadores({ cache: true });
    const raices =
      arbol && arbol[0] && arbol[0].children ? arbol[0].children : arbol;
    if (!raices || raices.length === 0) {
      anunciar('copiar-live', 'Nothing to export');
      return false;
    }
    const total = arbol && arbol[0] ? marcadoresDelArbol(arbol[0]).length : 0;
    const texto = formato === 'html' ? exportarAHTML(raices) : exportarAJSON(raices);
    const ok = descargarArchivo(
      'bookmarks-' + fechaDeHoy() + (formato === 'html' ? '.html' : '.json'),
      texto,
      formato === 'html' ? 'text/html;charset=utf-8' : 'application/json;charset=utf-8'
    );
    anunciar('copiar-live', ok ? total + ' bookmarks exported' : 'Could not export');
    return ok;
  }

  const filas = await datosParaExportar();
  if (!filas || filas.length === 0) {
    anunciar('copiar-live', 'Nothing to export');
    return false;
  }

  const esCSV = formato === 'csv';
  const texto = esCSV ? exportarACSV(filas) : exportarAMarkdown(filas);
  const nombre = 'bookmarks-' + fechaDeHoy() + (esCSV ? '.csv' : '.md');
  const ok = descargarArchivo(
    nombre,
    texto,
    esCSV ? 'text/csv;charset=utf-8' : 'text/markdown;charset=utf-8'
  );

  anunciar('copiar-live', ok ? filas.length + ' bookmarks exported' : 'Could not export');
  return ok;
}

function initExportar() {
  const boton = document.getElementById('exportar-btn');
  const menu = document.getElementById('exportar-menu');
  if (!boton || !menu) return;

  const cerrar = () => {
    menu.classList.add('is-hidden');
    boton.setAttribute('aria-expanded', 'false');
  };

  boton.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu.classList.contains('is-hidden')) {
      cerrar();
      return;
    }
    menu.classList.remove('is-hidden');
    boton.setAttribute('aria-expanded', 'true');
  });

  menu.addEventListener('click', (e) => {
    const item = e.target && e.target.closest ? e.target.closest('[data-exportar]') : null;
    if (!item) return;
    const formato = item.getAttribute('data-exportar');
    cerrar();
    void exportarVistaActual(formato);
  });

  document.addEventListener('click', (e) => {
    if (menu.classList.contains('is-hidden')) return;
    if (e.target === boton || menu.contains(e.target)) return;
    cerrar();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menu.classList.contains('is-hidden')) return;
    e.preventDefault();
    cerrar();
    if (typeof boton.focus === 'function') boton.focus();
  });
}
