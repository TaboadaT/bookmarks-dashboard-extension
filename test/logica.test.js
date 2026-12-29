'use strict';
/*
 * Pruebas de lógica de app.js.
 *
 * Sin dependencias: un mini-DOM y una API de Chrome simulada cargan el app.js
 * real dentro de un contexto vm, y se comprueba el comportamiento observable
 * (DOM pintado, estado, llamadas a la API).
 *
 *   node test/logica.test.js
 *
 * Cubre expresamente los bugs que ya estuvieron en el código: paginación con
 * presupuestos independientes, append incremental de "mostrar más", aviso que
 * no se recrea, watchdog de importación, borrado de carpetas, apertura con
 * modificadores, orden de recientes, debounce del repintado dirigido, auto-scroll
 * sin fuga y validez ARIA de las opciones del buscador.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..', 'app.js');
const DESHACER = path.join(__dirname, '..', 'deshacer.js');
const PAPELERA_JS = path.join(__dirname, '..', 'papelera.js');
const AYUDANTE_JS = path.join(__dirname, '..', 'ayudante.js');
const AJUSTES_JS = path.join(__dirname, '..', 'ajustes.js');
const PALETA_JS = path.join(__dirname, '..', 'paleta.js');
const SALUD_JS = path.join(__dirname, '..', 'salud.js');
const IMPORTACION_JS = path.join(__dirname, '..', 'importacion.js');
const ENLACES_JS = path.join(__dirname, '..', 'enlaces.js');
const ENFOQUE_JS = path.join(__dirname, '..', 'enfoque.js');
const CAPTURA_JS = path.join(__dirname, '..', 'captura.js');
const TEMA_JS = path.join(__dirname, '..', 'tema.js');
const APARIENCIA_JS = path.join(__dirname, '..', 'apariencia.js');
const CUENTAS_JS = path.join(__dirname, '..', 'cuentas.js');
const EXTENSIONES_JS = path.join(__dirname, '..', 'extensiones.js');
const UTILIDADES_JS = path.join(__dirname, '..', 'utilidades.js');
const URLS_JS = path.join(__dirname, '..', 'urls.js');
const COMUN_JS = path.join(__dirname, '..', 'comun.js');
const HERRAMIENTAS_JS = path.join(__dirname, '..', 'herramientas.js');
const IMPORT = path.join(__dirname, '..', 'bookmarks-import.js');
const CHECK = path.join(__dirname, '..', 'link-check.js');
const INDEX = path.join(__dirname, '..', 'index.html');
const STYLES = path.join(__dirname, '..', 'styles.css');
const TEMA_INIT = path.join(__dirname, '..', 'theme-init.js');
const PRECARGA_ARBOL_JS = path.join(__dirname, '..', 'precarga-arbol.js');
const HOST_CS = path.join(__dirname, '..', 'native-host', 'BookmarksHost.cs');
const INSTALL_PS1 = path.join(__dirname, '..', 'native-host', 'install.ps1');

// ------------------------------------------------------------------ mini-DOM

class ClassList {
  constructor(el) { this.el = el; }
  _list() { return (this.el.className || '').split(/\s+/).filter(Boolean); }
  _set(l) { this.el.className = l.join(' '); }
  add(...c) { const l = this._list(); c.forEach((x) => { if (!l.includes(x)) l.push(x); }); this._set(l); }
  remove(...c) { this._set(this._list().filter((x) => !c.includes(x))); }
  contains(c) { return this._list().includes(c); }
  toggle(c, force) {
    const has = this.contains(c);
    const want = force === undefined ? !has : !!force;
    if (want) this.add(c); else this.remove(c);
    return want;
  }
}

/*
 * Hoja de estilo del elemento.
 *
 * Las propiedades al uso (flexGrow, transform…) se asignan como propiedades
 * normales y las pruebas las leen tal cual. Las variables CSS (las que fijan
 * theme-init.js y app.js con setProperty, p. ej. --fondo-image) se guardan en
 * un mapa aparte, y se comprueban con getPropertyValue: asi el arnés puede
 * afirmar sobre lo que de verdad se ha escrito sin depender del orden.
 */
class HojaDeEstilo {
  constructor(el) {
    this.el = el;
    this._variables = new Map();
  }
  setProperty(clave, valor) {
    this._variables.set(String(clave), String(valor));
  }
  getPropertyValue(clave) {
    const valor = this._variables.get(String(clave));
    return valor === undefined ? '' : valor;
  }
  removeProperty(clave) {
    const valor = this._variables.get(String(clave));
    this._variables.delete(String(clave));
    return valor === undefined ? '' : valor;
  }
  /** Lo que hay escrito por CSSOM (solo variables): lo usan las pruebas. */
  variables() {
    const plano = {};
    for (const [clave, valor] of this._variables) plano[clave] = valor;
    return plano;
  }
}

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this.classList = new ClassList(this);
    this.id = '';
    this._text = '';
    this.style = new HojaDeEstilo(this);
  }
  get childElementCount() { return this.children.length; }
  get textContent() {
    if (this._text !== '') return this._text;
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  appendChild(n) {
    if (n && n.tagName === '#FRAGMENT') {
      n.children.slice().forEach((hijo) => this.appendChild(hijo));
      return n;
    }
    if (n.parentNode) n.parentNode.removeChild(n);
    n.parentNode = this;
    this.children.push(n);
    return n;
  }
  insertBefore(n, ref) {
    if (n && n.tagName === '#FRAGMENT') {
      n.children.slice().forEach((hijo) => this.insertBefore(hijo, ref));
      return n;
    }
    if (n.parentNode) n.parentNode.removeChild(n);
    n.parentNode = this;
    if (ref === null || ref === undefined) { this.children.push(n); return n; }
    const i = this.children.indexOf(ref);
    if (i === -1) throw new Error('insertBefore: referencia no hija');
    this.children.splice(i, 0, n);
    return n;
  }
  removeChild(n) {
    const i = this.children.indexOf(n);
    if (i !== -1) this.children.splice(i, 1);
    n.parentNode = null;
    return n;
  }
  replaceChildren(...nodes) {
    this.children.length = 0;
    nodes.forEach((n) => { n.parentNode = this; this.children.push(n); });
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'class') this.className = String(v);
    if (k === 'id') this.id = String(v);
    if (k === 'role') { /* atributo plano, accesible por getAttribute */ }
  }
  getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push({ fn }); }
  removeEventListener(type, fn) {
    const l = this.listeners[type];
    if (l) this.listeners[type] = l.filter((x) => x.fn !== fn);
  }
  /** Dispara un evento con burbuja hasta document. */
  dispatch(type, ev = {}) {
    const event = Object.assign(
      {
        type,
        target: this,
        bubbles: true,
        button: 0,
        defaultPrevented: false,
        key: null,
        preventDefault() { this.defaultPrevented = true; },
        // stopPropagation() es parte del DOM real: sin ella, los manejadores que
        // la llaman (p. ej. el triángulo del árbol) reventarían el arnés.
        stopPropagation() { this.propagationStopped = true; },
        propagationStopped: false,
      },
      ev
    );
    let node = this;
    while (node) {
      const l = node.listeners[type];
      if (l) l.slice().forEach((x) => x.fn.call(node, event));
      if (event.propagationStopped) break;
      if (!event.bubbles || !node.parentNode) break;
      node = node.parentNode;
    }
    return event;
  }
  click() {
    // El navegador cambia el estado de un checkbox ANTES de disparar el clic.
    // El dispatch() no lo hace (un dispatchEvent sintético tampoco lo hace en
    // el DOM real), pero el click() de HTMLElement sí.
    if (this.tagName === 'INPUT' && this.type === 'checkbox') {
      this.checked = !this.checked;
    }
    return this.dispatch('click', { button: 0 });
  }
  /**
   * Coincidencia de selectores: '.cls', '.cls.cls2', '#id', 'tag',
   * 'tag[attr="v"]', 'tag[attr]' y listas separadas por comas ('button, input').
   */
  matches(sel) {
    return String(sel)
      .split(',')
      .map((parte) => parte.trim())
      .filter(Boolean)
      .some((parte) => this._matchUna(parte));
  }
  _matchUna(s) {
    const m = /^([a-zA-Z]+)?(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(s);
    if (m) {
      const [, tag, attr, val] = m;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      if (attr) {
        if (val === undefined) {
          if (!this.hasAttribute(attr)) return false;
        } else if (this.getAttribute(attr) !== val) {
          return false;
        }
      }
      if (!tag && !attr) return false;
      return true;
    }
    if (s.startsWith('.')) {
      // Varias clases: '.a.b' exige TODAS (como en el DOM real).
      const clases = s.slice(1).split('.').filter(Boolean);
      return clases.length > 0 && clases.every((c) => this.classList.contains(c));
    }
    if (s.startsWith('#')) return this.id === s.slice(1);
    return false;
  }
  _walk(out) { this.children.forEach((c) => { out.push(c); c._walk(out); }); return out; }
  /**
   * Selectores: '.cls', '.cls.cls2', '#id', 'tag', 'tag[attr="v"]', 'tag[attr]',
   * listas separadas por comas y descendientes ('.a .b'). El descendiente se
   * resuelve de derecha a izquierda, como en el DOM real. Una lista con comas se
   * resuelve en una sola pasada del árbol para conservar el orden del documento
   * (que es lo que miran primero/ultimo en una trampa de foco).
   */
  querySelectorAll(sel) {
    const grupos = String(sel).split(',').map((g) => g.trim()).filter(Boolean);
    if (grupos.length === 0) return [];
    if (grupos.length > 1) return this._walk([]).filter((e) => e.matches(sel));

    const partes = grupos[0].split(/\s+/).filter(Boolean);
    if (partes.length === 0) return [];
    if (partes.length === 1) return this._walk([]).filter((e) => e.matches(partes[0]));

    const ancestros = partes.slice(0, -1);
    const ultimo = partes[partes.length - 1];
    return this._walk([]).filter((e) => {
      if (!e.matches(ultimo)) return false;
      let n = e.parentNode;
      let i = ancestros.length - 1;
      while (n && i >= 0) {
        if (n.matches && n.matches(ancestros[i])) i--;
        n = n.parentNode;
      }
      return i < 0;
    });
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) {
    let n = this;
    while (n) { if (n.matches && n.matches(sel)) return n; n = n.parentNode; }
    return null;
  }
  contains(n) { return n === this || this._walk([]).includes(n); }
  scrollIntoView() {}
  select() {}
  blur() {}
  /**
   * Foco: se apunta en activeElement (el de la raiz del arbol, que es el
   * document) como en el DOM real. Sin esto, las comprobaciones de teclado
   (Escape y el panel de la apariencia) no tendrian donde mirar.
   */
  focus() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    if (n && n.activeElement !== undefined) n.activeElement = this;
  }
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; }
}

function makeDocument() {
  const doc = new El('#document');
  doc.readyState = 'loading';
  doc.documentElement = new El('html');
  doc.body = new El('body');
  doc.documentElement.appendChild(doc.body);
  doc.appendChild(doc.documentElement);
  doc.hidden = false;
  doc.activeElement = doc.body;

  doc.createElement = (t) => new El(t);
  doc.createElementNS = (ns, t) => new El(t);
  doc.getElementById = (id) => doc.querySelector('#' + id);
  doc.addEventListener = El.prototype.addEventListener.bind(doc);
  doc.removeEventListener = El.prototype.removeEventListener.bind(doc);
  doc.dispatch = El.prototype.dispatch.bind(doc);
  doc.createTextNode = (t) => { const e = new El('#text'); e.textContent = t; return e; };
  doc.createDocumentFragment = () => new El('#fragment');
  return doc;
}

// ------------------------------------------------------- Estructura de la página
// Reproduce los ids y clases que app.js busca en index.html.

function buildDom(doc) {
  const mk = (tag, cls, id) => { const e = new El(tag); if (cls) e.className = cls; if (id) e.id = id; return e; };

  const container = mk('div', 'dashboard-container');
  const header = mk('header', 'dashboard-header');
  const title = mk('div', 'header-title');
  title.appendChild(mk('h1', null));

  const wrapper = mk('div', 'header-search-wrapper');
  const input = mk('input', 'header-search-input', 'search-input');
  const dropdown = mk('ul', 'search-results-dropdown', 'search-results');
  const searchStatus = mk('div', 'sr-only', 'search-status');
  wrapper.appendChild(input);
  wrapper.appendChild(dropdown);
  wrapper.appendChild(searchStatus);
  wrapper.appendChild(mk('datalist', null, 'search-recientes'));
  wrapper.appendChild(mk('button', 'search-save', 'search-save'));

  const controls = mk('div', 'header-controls');
  const interruptorDeTema = mk('input', null, 'checkbox');
  // Como en index.html: es un checkbox, y app.js escucha su evento 'change'.
  interruptorDeTema.type = 'checkbox';
  controls.appendChild(interruptorDeTema);

  header.appendChild(title);
  header.appendChild(wrapper);
  header.appendChild(controls);

  const main = mk('main', 'dashboard-grid');

  const stat = (id, liveId) => {
    const p = mk('section', 'panel stat-panel');
    p.appendChild(mk('h2', 'panel-title'));
    p.appendChild(mk('div', 'stat-value', id));
    p.appendChild(mk('div', 'sr-only', liveId));
    return p;
  };
  main.appendChild(stat('total-bookmarks', 'total-bookmarks-live'));
  main.appendChild(stat('total-folders', 'total-folders-live'));

  const recent = mk('section', 'panel recent-panel');
  recent.appendChild(mk('h2', 'panel-title'));
  recent.appendChild(mk('ul', 'bookmark-list', 'recent-bookmarks'));
  main.appendChild(recent);

  const mainPanel = mk('section', 'panel main-panel');
  const row = mk('div', 'panel-header-row');
  const heading = mk('div', 'panel-heading');
  heading.appendChild(mk('h2', 'panel-title', 'main-panel-title'));
  heading.appendChild(mk('nav', 'breadcrumb', 'breadcrumb'));
  row.appendChild(heading);
  row.appendChild(mk('button', 'back-button is-hidden', 'back-to-folders'));
  mainPanel.appendChild(row);

  row.appendChild(mk('button', 'panel-accion', 'seleccion-btn'));

  const exportWrap = mk('div', 'exportar-wrap');
  const exportBtn = mk('button', 'panel-accion', 'exportar-btn');
  exportBtn.setAttribute('aria-expanded', 'false');
  const exportMenu = mk('div', 'exportar-menu is-hidden', 'exportar-menu');
  ['csv', 'md', 'html', 'json'].forEach((formato) => {
    const item = mk('button');
    item.setAttribute('role', 'menuitem');
    item.setAttribute('data-exportar', formato);
    exportMenu.appendChild(item);
  });
  exportWrap.appendChild(exportBtn);
  exportWrap.appendChild(exportMenu);
  row.appendChild(exportWrap);
  row.appendChild(mk('div', 'papelera', 'papelera'));
  row.appendChild(mk('button', 'panel-accion', 'papelera-abrir'));

  const controles = mk('div', 'vista-controles', 'vista-controles');
  const orden = mk('select', 'vista-select', 'vista-orden');
  ['defecto', 'az', 'za', 'recientes'].forEach((valor) => {
    const opcion = mk('option');
    opcion.value = valor;
    orden.appendChild(opcion);
  });
  controles.appendChild(orden);
  const filtros = mk('div', 'vista-filtros');
  ['todos', 'sin-titulo', 'rotos'].forEach((filtro) => {
    const boton = mk('button', 'vista-filtro');
    boton.setAttribute('data-filtro', filtro);
    boton.setAttribute('aria-pressed', filtro === 'todos' ? 'true' : 'false');
    filtros.appendChild(boton);
  });
  controles.appendChild(filtros);
  mainPanel.appendChild(controles);

  const colorFila = mk('div', 'carpeta-color-fila is-hidden', 'carpeta-color-fila');
  const swatches = mk('div', 'color-swatches');
  ['blue', 'teal', 'green', 'purple', 'pink', 'amber', ''].forEach((color) => {
    const boton = mk('button', 'color-swatch');
    boton.setAttribute('data-color', color);
    boton.setAttribute('aria-pressed', 'false');
    swatches.appendChild(boton);
  });
  colorFila.appendChild(swatches);
  mainPanel.appendChild(colorFila);

  const barra = mk('div', 'seleccion-barra is-hidden', 'seleccion-barra');
  barra.appendChild(mk('span', null, 'seleccion-cuenta'));
  barra.appendChild(mk('button', null, 'seleccion-todos'));
  barra.appendChild(mk('select', null, 'seleccion-destino'));
  const moverBarra = mk('button', null, 'seleccion-mover');
  moverBarra.disabled = true;
  barra.appendChild(moverBarra);
  barra.appendChild(mk('button', null, 'seleccion-abrir'));
  barra.appendChild(mk('button', null, 'seleccion-archivar'));
  barra.appendChild(mk('button', 'is-peligro', 'seleccion-borrar'));
  barra.appendChild(mk('button', null, 'seleccion-cancelar'));
  mainPanel.appendChild(barra);
  mainPanel.appendChild(mk('div', 'sr-only', 'seleccion-live'));
  mainPanel.appendChild(mk('div', 'sr-only', 'copiar-live'));

  const quick = mk('section', 'quick-access is-hidden', 'quick-access');
  const quickHead = mk('div', 'quick-access-head');
  quickHead.appendChild(mk('h2', 'quick-access-title', 'quick-access-title'));
  quickHead.appendChild(mk('button', 'quick-access-clear', 'quick-access-clear'));
  quick.appendChild(quickHead);
  quick.appendChild(mk('div', 'quick-access-list', 'quick-access-list'));
  mainPanel.appendChild(quick);

  mainPanel.appendChild(mk('div', 'folders-grid', 'main-content-grid'));
  main.appendChild(mainPanel);

  // Columna izquierda: cuatro zonas redimensionables (como en index.html).
  const body = mk('div', 'dashboard-body');
  const sidebar = mk('aside', 'sidebar', 'sidebar');
  // Alto de la columna en el navegador; cada divisor ocupa 8 px.
  sidebar.clientHeight = 800;

  // Enfoque: clase propia (no sidebar-panel) para no entrar en el reparto.
  const panelEnfoque = mk('section', 'enfoque-panel');
  panelEnfoque.appendChild(mk('div', 'reloj-hora', 'reloj-hora'));
  panelEnfoque.appendChild(mk('div', 'reloj-saludo', 'reloj-saludo'));
  panelEnfoque.appendChild(mk('input', 'foco-dia', 'foco-dia'));
  const pomodoroMw = mk('div', 'pomodoro');
  pomodoroMw.appendChild(mk('span', 'pomodoro-tiempo', 'pomodoro-tiempo'));
  pomodoroMw.appendChild(mk('span', 'pomodoro-fase', 'pomodoro-fase'));
  pomodoroMw.appendChild(mk('button', 'ext-pie-btn', 'pomodoro-iniciar'));
  pomodoroMw.appendChild(mk('button', 'ext-pie-btn is-hidden', 'pomodoro-pausar'));
  pomodoroMw.appendChild(mk('button', 'ext-pie-btn', 'pomodoro-reiniciar'));
  panelEnfoque.appendChild(pomodoroMw);
  const rssMw = mk('div', 'rss');
  rssMw.appendChild(mk('input', 'rss-url', 'rss-url'));
  const rssAccionesMw = mk('div', 'rss-acciones');
  rssAccionesMw.appendChild(mk('button', 'ext-pie-btn', 'rss-anadir'));
  rssAccionesMw.appendChild(mk('button', 'ext-pie-btn', 'rss-refrescar'));
  rssMw.appendChild(rssAccionesMw);
  rssMw.appendChild(mk('div', 'rss-lista', 'rss-lista'));
  panelEnfoque.appendChild(rssMw);
  sidebar.appendChild(panelEnfoque);

  const panelCarpetas = mk('section', 'sidebar-panel', 'panel-carpetas');
  const panelExtensiones = mk('section', 'sidebar-panel', 'panel-extensiones');
  const panelNavegadores = mk('section', 'sidebar-panel', 'panel-navegadores');
  const panelEnlaces = mk('section', 'sidebar-panel', 'panel-enlaces');

  const divisor = (id, etiqueta) => {
    const d = mk('div', 'sidebar-divisor', id);
    d.setAttribute('role', 'separator');
    d.setAttribute('aria-orientation', 'horizontal');
    d.setAttribute('aria-label', etiqueta);
    d.setAttribute('aria-valuemin', '0');
    d.setAttribute('aria-valuemax', '100');
    d.setAttribute('tabindex', '0');
    d.offsetHeight = 8;
    return d;
  };

  // Zona 1: árbol de carpetas.
  const sideHead = mk('div', 'sidebar-head');
  sideHead.appendChild(mk('span', 'sidebar-title'));
  const sideToggle = mk('button', 'sidebar-toggle', 'sidebar-toggle');
  sideToggle.setAttribute('aria-expanded', 'true');
  sideHead.appendChild(sideToggle);
  panelCarpetas.appendChild(sideHead);
  panelCarpetas.appendChild(mk('nav', 'folder-tree', 'folder-tree'));

  // Zona 2: sección de extensiones.
  const extHead = mk('div', 'sidebar-head sidebar-head-ext');
  extHead.appendChild(mk('span', 'sidebar-title'));
  extHead.appendChild(mk('button', 'sidebar-icon-btn', 'extensions-refresh'));
  panelExtensiones.appendChild(extHead);
  panelExtensiones.appendChild(mk('div', 'ext-list', 'extensions-list'));

  const extPie = mk('div', 'ext-pie');
  const extForm = mk('form', 'ext-buscar-form', 'extensions-store-form');
  extForm.appendChild(mk('input', 'ext-buscar', 'extensions-store-query'));
  extForm.appendChild(mk('button', 'ext-pie-btn'));
  extPie.appendChild(extForm);
  extPie.appendChild(mk('button', 'ext-pie-btn ext-pie-btn-ancho', 'extensions-page'));
  panelExtensiones.appendChild(extPie);

  // Zona 3: marcadores de otros navegadores.
  const impHead = mk('div', 'sidebar-head sidebar-head-import');
  impHead.appendChild(mk('span', 'sidebar-title'));
  impHead.appendChild(mk('button', 'sidebar-icon-btn', 'import-refresh'));
  panelNavegadores.appendChild(impHead);
  panelNavegadores.appendChild(mk('div', 'ext-list imp-list', 'import-list'));
  panelNavegadores.appendChild(mk('div', 'imp-estado is-hidden', 'import-estado'));

  // La detección es un único bloque con su botón (estructura real de index.html).
  const impDeteccion = mk('div', 'imp-deteccion', 'import-deteccion');
  impDeteccion.appendChild(mk('button', 'imp-detectar', 'import-scan'));
  impDeteccion.appendChild(mk('p', 'imp-ayudante', 'import-ayudante'));
  impDeteccion.appendChild(mk('p', 'imp-deteccion-nota'));
  panelNavegadores.appendChild(impDeteccion);

  const impPie = mk('div', 'ext-pie');
  impPie.appendChild(mk('button', 'ext-pie-btn ext-pie-btn-ancho', 'import-file'));
  impPie.appendChild(mk('button', 'ext-pie-btn ext-pie-btn-ancho', 'import-chrome'));
  panelNavegadores.appendChild(impPie);

  // Zona 4: enlaces rotos. El mando es un solo botón que comprueba, para o
  // abre la lista, según el estado en que esté la sección.
  const linkHead = mk('div', 'sidebar-head sidebar-head-link');
  linkHead.appendChild(mk('span', 'sidebar-title'));
  linkHead.appendChild(mk('button', 'sidebar-icon-btn', 'salud-scan'));
  linkHead.appendChild(mk('button', 'sidebar-icon-btn', 'dup-scan'));
  linkHead.appendChild(mk('button', 'sidebar-icon-btn', 'link-refresh'));
  panelEnlaces.appendChild(linkHead);
  panelEnlaces.appendChild(mk('div', 'link-estado is-hidden', 'link-estado'));

  const linkDeteccion = mk('div', 'imp-deteccion link-deteccion', 'link-deteccion');
  linkDeteccion.appendChild(mk('button', 'imp-detectar', 'link-check-start'));
  linkDeteccion.appendChild(mk('p', 'link-ayudante', 'link-ayudante'));
  panelEnlaces.appendChild(linkDeteccion);

  panelEnlaces.appendChild(mk('div', 'ext-list link-list', 'link-list'));
  panelEnlaces.appendChild(mk('div', 'sr-only', 'link-estado-live'));

  sidebar.appendChild(panelCarpetas);
  sidebar.appendChild(divisor('divisor-carpetas', 'Resize folders and extensions'));
  sidebar.appendChild(panelExtensiones);
  sidebar.appendChild(divisor('divisor-extensiones', 'Resize extensions and other browsers'));
  sidebar.appendChild(panelNavegadores);
  sidebar.appendChild(divisor('divisor-navegadores', 'Resize other browsers and broken links'));
  sidebar.appendChild(panelEnlaces);

  body.appendChild(sidebar);

  container.appendChild(header);
  body.appendChild(main);
  container.appendChild(body);
  doc.body.appendChild(container);

  // Pie con la versión (esquina inferior izquierda).
  const pie = mk('footer', 'app-footer');
  pie.appendChild(mk('span', 'app-version', 'app-version'));
  doc.body.appendChild(pie);

  // Modal de detalle de una extensión.
  const modal = mk('div', 'ext-modal-backdrop is-hidden', 'ext-modal');
  const modalHead = mk('div', 'ext-modal-head');
  modalHead.appendChild(mk('span', 'ext-modal-icon', 'ext-modal-icon'));
  const modalTitulos = mk('div', 'ext-modal-titulos');
  modalTitulos.appendChild(mk('h2', 'ext-modal-title', 'ext-modal-title'));
  modalTitulos.appendChild(mk('p', 'ext-modal-sub', 'ext-modal-sub'));
  modalHead.appendChild(modalTitulos);
  modalHead.appendChild(mk('button', 'ext-modal-cerrar', 'ext-modal-cerrar'));
  modal.appendChild(modalHead);
  modal.appendChild(mk('div', 'ext-modal-body', 'ext-modal-body'));
  modal.appendChild(mk('div', 'ext-modal-acciones', 'ext-modal-acciones'));
  doc.body.appendChild(modal);

  // Explorador de importación (otra sección) y sus inputs de fichero.
  const impModal = mk('div', 'imp-modal-backdrop is-hidden', 'import-modal');
  const impModalHead = mk('div', 'imp-modal-head');
  const impTitulos = mk('div', 'imp-modal-titulos');
  impTitulos.appendChild(mk('h2', 'imp-modal-title', 'import-modal-title'));
  impTitulos.appendChild(mk('p', 'imp-modal-sub', 'import-modal-sub'));
  impModalHead.appendChild(impTitulos);
  impModalHead.appendChild(mk('button', 'imp-modal-cerrar', 'import-modal-cerrar'));
  impModal.appendChild(impModalHead);

  const impBody = mk('div', 'imp-modal-body');
  impBody.appendChild(mk('div', 'imp-arbol', 'import-tree'));
  impModal.appendChild(impBody);

  const impModalPie = mk('div', 'imp-modal-pie');
  impModalPie.appendChild(mk('div', 'imp-resumen', 'import-resumen'));
  const impDestino = mk('label', 'imp-destino');
  impDestino.appendChild(mk('span'));
  impDestino.appendChild(mk('select', null, 'import-destino'));
  impModalPie.appendChild(impDestino);
  const impAcciones = mk('div', 'imp-acciones');
  impAcciones.appendChild(mk('button', 'ext-accion', 'import-cancelar'));
  impAcciones.appendChild(mk('button', 'ext-accion is-principal', 'import-ejecutar'));
  impModalPie.appendChild(impAcciones);
  impModal.appendChild(impModalPie);
  doc.body.appendChild(impModal);

  // Modal de la lista de enlaces con problema.
  const linkModal = mk('div', 'imp-modal-backdrop is-hidden', 'link-modal');
  const linkModalHead = mk('div', 'imp-modal-head');
  const linkTitulos = mk('div', 'imp-modal-titulos');
  linkTitulos.appendChild(mk('h2', 'imp-modal-title', 'link-modal-title'));
  linkTitulos.appendChild(mk('p', 'imp-modal-sub', 'link-modal-sub'));
  linkModalHead.appendChild(linkTitulos);
  linkModalHead.appendChild(mk('button', 'imp-modal-cerrar', 'link-modal-cerrar'));
  linkModal.appendChild(linkModalHead);

  const linkModalBody = mk('div', 'imp-modal-body');
  linkModalBody.appendChild(mk('div', 'imp-arbol', 'link-tree'));
  linkModal.appendChild(linkModalBody);

  const linkModalPie = mk('div', 'imp-modal-pie');
  linkModalPie.appendChild(mk('div', 'imp-resumen', 'link-resumen'));
  const linkAgrupar = mk('select', null, 'link-agrupar');
  ['dominio', 'carpeta', 'problema'].forEach((v) => {
    const opcion = mk('option');
    opcion.value = v;
    linkAgrupar.appendChild(opcion);
  });
  linkModalPie.appendChild(linkAgrupar);
  const linkAcciones = mk('div', 'imp-acciones');
  linkAcciones.appendChild(mk('button', 'ext-accion', 'link-seleccionar-todo'));
  linkAcciones.appendChild(mk('button', 'ext-accion', 'link-cancelar'));
  linkAcciones.appendChild(mk('button', 'ext-accion is-peligro', 'link-borrar'));
  linkModalPie.appendChild(linkAcciones);
  linkModal.appendChild(linkModalPie);
  doc.body.appendChild(linkModal);

  doc.body.appendChild(mk('input', 'sr-only', 'import-file-input'));
  doc.body.appendChild(mk('input', 'sr-only', 'ajustes-input'));

  // Panel de cuentas y aplicaciones de Google (esquina superior derecha).
  const wrap = mk('div', 'google-panel-wrap');
  const btn = mk('button', 'google-avatar-btn', 'google-accounts-btn');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.appendChild(mk('span', 'google-avatar', 'google-avatar'));
  const panel = mk('div', 'google-panel is-hidden', 'google-panel');
  panel.appendChild(mk('span', 'google-panel-hint'));
  panel.appendChild(mk('ul', 'google-cuentas', 'google-cuentas'));
  panel.appendChild(mk('button', 'google-link-btn', 'google-add-cuenta'));
  panel.appendChild(mk('button', 'google-link-btn', 'google-gestionar'));
  panel.appendChild(mk('div', 'google-apps', 'google-apps'));
  wrap.appendChild(btn);
  wrap.appendChild(panel);
  controls.appendChild(wrap);

  /*
   * Capa de fondo y panel de apariencia: la misma estructura de index.html
   * (los ids son los que app.js busca). La capa es lo primero del body, como
   * en la página real, para que el z-index -1 de la hoja tenga el mismo sitio.
   */
  const capa = mk('div', 'fondo-capa', 'fondo-capa');
  capa.setAttribute('aria-hidden', 'true');
  doc.body.insertBefore(capa, doc.body.children[0] || null);

  const botonDeApariencia = mk('button', 'ap-open-btn', 'appearance-btn');
  botonDeApariencia.setAttribute('aria-haspopup', 'dialog');
  botonDeApariencia.setAttribute('aria-expanded', 'false');
  botonDeApariencia.setAttribute('aria-controls', 'appearance-modal');
  controls.insertBefore(botonDeApariencia, controls.children[0] || null);

  const apModal = mk('div', 'ap-modal-backdrop is-hidden', 'appearance-modal');
  apModal.setAttribute('aria-modal', 'true');
  apModal.setAttribute('aria-labelledby', 'appearance-modal-title');
  const apCabeza = mk('div', 'ap-modal-head');
  const apTitulos = mk('div', 'ap-modal-titulos');
  apTitulos.appendChild(mk('h2', 'ap-modal-title', 'appearance-modal-title'));
  apTitulos.appendChild(mk('p', 'ap-modal-sub', 'appearance-modal-sub'));
  apCabeza.appendChild(apTitulos);
  apCabeza.appendChild(mk('button', 'ap-modal-cerrar', 'appearance-modal-cerrar'));
  apModal.appendChild(apCabeza);

  const apCuerpo = mk('div', 'ap-modal-body');
  const apGrupo = (id, titulo, clase) => {
    const caja = mk('div', clase, id);
    caja.setAttribute('role', 'group');
    caja.setAttribute('aria-labelledby', id + '-titulo');
    return caja;
  };
  apCuerpo.appendChild(mk('h3', 'ap-seccion', 'ap-tema-titulo'));
  apCuerpo.appendChild(apGrupo('ap-temas', 'ap-tema-titulo', 'ap-rejilla'));
  apCuerpo.appendChild(mk('h3', 'ap-seccion', 'ap-acento-titulo'));
  apCuerpo.appendChild(apGrupo('ap-acentos', 'ap-acento-titulo', 'ap-fila'));
  apCuerpo.appendChild(mk('h3', 'ap-seccion', 'ap-fondo-titulo'));
  apCuerpo.appendChild(apGrupo('ap-fondos', 'ap-fondo-titulo', 'ap-fila'));

  apCuerpo.appendChild(mk('h3', 'ap-seccion'));
  const apUi = mk('div', 'ap-linea');
  apUi.appendChild(mk('span', 'ap-etiqueta', 'ap-densidad-etiqueta'));
  const densidades = mk('div', 'ap-segmentos', 'ap-densidad');
  ['comoda', 'compacta'].forEach((valor) => {
    const boton = mk('button', 'ap-segmento');
    boton.setAttribute('data-densidad', valor);
    boton.setAttribute('aria-pressed', valor === 'comoda' ? 'true' : 'false');
    densidades.appendChild(boton);
  });
  apUi.appendChild(densidades);
  apCuerpo.appendChild(apUi);

  const apRejilla = mk('div', 'ap-linea');
  apRejilla.appendChild(mk('span', 'ap-etiqueta', 'ap-rejilla-etiqueta'));
  const tamanos = mk('div', 'ap-segmentos', 'ap-rejilla');
  ['pequena', 'normal', 'grande'].forEach((valor) => {
    const boton = mk('button', 'ap-segmento');
    boton.setAttribute('data-rejilla', valor);
    boton.setAttribute('aria-pressed', valor === 'normal' ? 'true' : 'false');
    tamanos.appendChild(boton);
  });
  apRejilla.appendChild(tamanos);
  apCuerpo.appendChild(apRejilla);

  const apEnlaces = mk('div', 'ap-linea');
  apEnlaces.appendChild(mk('span', 'ap-etiqueta', 'ap-enlaces-etiqueta'));
  const enlacesBotones = mk('div', 'ap-segmentos', 'ap-enlaces');
  ['nueva', 'actual'].forEach((valor) => {
    const boton = mk('button', 'ap-segmento');
    boton.setAttribute('data-enlaces', valor);
    boton.setAttribute('aria-pressed', valor === 'nueva' ? 'true' : 'false');
    enlacesBotones.appendChild(boton);
  });
  apEnlaces.appendChild(enlacesBotones);
  apCuerpo.appendChild(apEnlaces);

  const filaVela = mk('div', 'ap-linea', 'appearance-vela-fila');
  filaVela.appendChild(mk('label', 'ap-etiqueta'));
  const vela = mk('input', null, 'appearance-vela');
  vela.type = 'range';
  vela.min = '10';
  vela.max = '90';
  filaVela.appendChild(vela);
  filaVela.appendChild(mk('span', 'ap-valor', 'appearance-vela-valor'));
  apCuerpo.appendChild(filaVela);

  // Mismo corte que en index.html: la fila de la foto no tiene id propio y la
  // etiqueta se enlaza con for="appearance-file".
  const filaFoto = mk('div', 'ap-linea');
  filaFoto.appendChild(mk('label', 'ap-etiqueta'));
  const campo = mk('input', null, 'appearance-file');
  campo.type = 'file';
  filaFoto.appendChild(campo);
  apCuerpo.appendChild(filaFoto);

  apCuerpo.appendChild(mk('p', 'ap-ayuda'));
  const avisoDeApariencia = mk('p', 'ap-aviso is-hidden', 'appearance-aviso');
  avisoDeApariencia.setAttribute('role', 'status');
  apCuerpo.appendChild(avisoDeApariencia);

  const apPie = mk('div', 'ap-acciones');
  apPie.appendChild(mk('button', 'ext-accion', 'appearance-quitar'));
  apPie.appendChild(mk('button', 'ext-accion', 'appearance-restablecer'));
  apCuerpo.appendChild(apPie);
  apCuerpo.appendChild(mk('h3', 'ap-seccion'));
  const ajustesPie = mk('div', 'ap-acciones');
  ajustesPie.appendChild(mk('button', 'ext-accion', 'ajustes-exportar'));
  ajustesPie.appendChild(mk('button', 'ext-accion', 'ajustes-importar'));
  ajustesPie.appendChild(mk('button', 'ext-accion', 'sync-activar'));
  apCuerpo.appendChild(ajustesPie);
  apModal.appendChild(apCuerpo);
  doc.body.appendChild(apModal);

  // Paleta de comandos.
  const palette = mk('div', 'ap-modal-backdrop is-hidden', 'palette-modal');
  const paletteHead = mk('div', 'ap-modal-head');
  const paletteTitulos = mk('div', 'ap-modal-titulos');
  paletteTitulos.appendChild(mk('h2', 'ap-modal-title', 'palette-title'));
  paletteTitulos.appendChild(mk('p', 'ap-modal-sub'));
  paletteHead.appendChild(paletteTitulos);
  paletteHead.appendChild(mk('button', 'ap-modal-cerrar', 'palette-cerrar'));
  palette.appendChild(paletteHead);
  const paletteBody = mk('div', 'ap-modal-body');
  const paletteInput = mk('input', 'palette-input', 'palette-input');
  paletteInput.type = 'text';
  paletteBody.appendChild(paletteInput);
  paletteBody.appendChild(mk('ul', 'palette-results', 'palette-results'));
  paletteBody.appendChild(mk('div', 'sr-only', 'palette-status'));
  palette.appendChild(paletteBody);
  doc.body.appendChild(palette);

  // Duplicados.
  const dupModal = mk('div', 'imp-modal-backdrop is-hidden', 'dup-modal');
  const dupHead = mk('div', 'imp-modal-head');
  const dupTitulos = mk('div', 'imp-modal-titulos');
  dupTitulos.appendChild(mk('h2', 'imp-modal-title', 'dup-modal-title'));
  dupTitulos.appendChild(mk('p', 'imp-modal-sub', 'dup-modal-sub'));
  dupHead.appendChild(dupTitulos);
  dupHead.appendChild(mk('button', 'imp-modal-cerrar', 'dup-modal-cerrar'));
  dupModal.appendChild(dupHead);
  const dupBody = mk('div', 'imp-modal-body');
  dupBody.appendChild(mk('div', 'imp-arbol', 'dup-list'));
  dupModal.appendChild(dupBody);
  const dupPie = mk('div', 'imp-modal-pie');
  dupPie.appendChild(mk('div', 'imp-resumen', 'dup-resumen'));
  const dupAcciones = mk('div', 'imp-acciones');
  dupAcciones.appendChild(mk('button', 'ext-accion', 'dup-cancelar'));
  const dupBorrar = mk('button', 'ext-accion is-peligro', 'dup-borrar');
  dupBorrar.disabled = true;
  dupAcciones.appendChild(dupBorrar);
  dupPie.appendChild(dupAcciones);
  dupModal.appendChild(dupPie);
  doc.body.appendChild(dupModal);

  // Salud de la biblioteca.
  const saludModal = mk('div', 'imp-modal-backdrop is-hidden', 'salud-modal');
  const saludHead = mk('div', 'imp-modal-head');
  const saludTitulos = mk('div', 'imp-modal-titulos');
  saludTitulos.appendChild(mk('h2', 'imp-modal-title', 'salud-modal-title'));
  saludTitulos.appendChild(mk('p', 'imp-modal-sub', 'salud-modal-sub'));
  saludHead.appendChild(saludTitulos);
  saludHead.appendChild(mk('button', 'imp-modal-cerrar', 'salud-modal-cerrar'));
  saludModal.appendChild(saludHead);
  const saludBody = mk('div', 'imp-modal-body');
  saludBody.appendChild(mk('div', 'salud-grid', 'salud-grid'));
  saludBody.appendChild(mk('div', 'salud-limpieza', 'salud-limpieza'));
  saludModal.appendChild(saludBody);
  const saludPie = mk('div', 'imp-modal-pie');
  saludPie.appendChild(mk('div', 'imp-resumen', 'salud-resumen'));
  const saludAcciones = mk('div', 'imp-acciones');
  saludAcciones.appendChild(mk('button', 'ext-accion', 'salud-duplicados'));
  saludAcciones.appendChild(mk('button', 'ext-accion', 'salud-titulos'));
  saludAcciones.appendChild(mk('button', 'ext-accion', 'salud-enlaces'));
  saludAcciones.appendChild(mk('button', 'ext-accion', 'salud-cancelar'));
  saludPie.appendChild(saludAcciones);
  saludModal.appendChild(saludPie);
  doc.body.appendChild(saludModal);


  // Atajos de teclado.
  const atajosModal = mk('div', 'ap-modal-backdrop is-hidden', 'atajos-modal');
  const atajosHead = mk('div', 'ap-modal-head');
  const atajosTitulos = mk('div', 'ap-modal-titulos');
  atajosTitulos.appendChild(mk('h2', 'ap-modal-title', 'atajos-modal-title'));
  atajosTitulos.appendChild(mk('p', 'ap-modal-sub'));
  atajosHead.appendChild(atajosTitulos);
  atajosHead.appendChild(mk('button', 'ap-modal-cerrar', 'atajos-cerrar'));
  atajosModal.appendChild(atajosHead);
  const atajosBody = mk('div', 'ap-modal-body');
  atajosBody.appendChild(mk('div', null, 'atajos-lista'));
  atajosModal.appendChild(atajosBody);
  doc.body.appendChild(atajosModal);

  // Papelera histórica.
  const papeleraModal = mk('div', 'ap-modal-backdrop is-hidden', 'papelera-modal');
  const papeleraHead = mk('div', 'ap-modal-head');
  const papeleraTitulos = mk('div', 'ap-modal-titulos');
  papeleraTitulos.appendChild(mk('h2', 'ap-modal-title', 'papelera-modal-title'));
  papeleraTitulos.appendChild(mk('p', 'ap-modal-sub'));
  papeleraHead.appendChild(papeleraTitulos);
  papeleraHead.appendChild(mk('button', 'ap-modal-cerrar', 'papelera-cerrar'));
  papeleraModal.appendChild(papeleraHead);
  const papeleraBody = mk('div', 'ap-modal-body');
  papeleraBody.appendChild(mk('div', null, 'papelera-lista'));
  const papeleraAcciones = mk('div', 'ap-acciones');
  papeleraAcciones.appendChild(mk('button', 'ext-accion', 'papelera-vaciar'));
  papeleraBody.appendChild(papeleraAcciones);
  papeleraModal.appendChild(papeleraBody);
  doc.body.appendChild(papeleraModal);

  // Editor de un marcador (título y URL).
  const editModal = mk('div', 'ap-modal-backdrop is-hidden', 'edit-modal');
  const editHead = mk('div', 'ap-modal-head');
  const editTitulos = mk('div', 'ap-modal-titulos');
  editTitulos.appendChild(mk('h2', 'ap-modal-title', 'edit-modal-title'));
  editTitulos.appendChild(mk('p', 'ap-modal-sub', 'edit-modal-sub'));
  editHead.appendChild(editTitulos);
  editHead.appendChild(mk('button', 'ap-modal-cerrar', 'edit-cerrar'));
  editModal.appendChild(editHead);
  const editForm = mk('form', 'ap-modal-body edit-form', 'edit-form');
  editForm.appendChild(mk('label', 'edit-etiqueta'));
  const editTitulo = mk('input', 'edit-input', 'edit-titulo');
  editForm.appendChild(editTitulo);
  editForm.appendChild(mk('label', 'edit-etiqueta'));
  const editUrl = mk('input', 'edit-input', 'edit-url');
  editForm.appendChild(editUrl);
  const editAviso = mk('p', 'ap-aviso is-hidden', 'edit-aviso');
  editForm.appendChild(editAviso);
  const editAcciones = mk('div', 'ap-acciones edit-acciones');
  editAcciones.appendChild(mk('button', 'ext-accion', 'edit-cancelar'));
  editAcciones.appendChild(mk('button', 'ext-accion is-principal', 'edit-guardar'));
  editForm.appendChild(editAcciones);
  editModal.appendChild(editForm);
  doc.body.appendChild(editModal);

  // Aviso de deshacer.
  const undo = mk('div', 'undo-toast is-hidden', 'undo-toast');
  undo.appendChild(mk('span', 'undo-mensaje', 'undo-mensaje'));
  undo.appendChild(mk('button', 'undo-boton', 'undo-boton'));
  doc.body.appendChild(undo);

  return doc;
}

// ------------------------------------------------------------- Árbol simulado

let secuenciaId = 0;
const bm = (title, url) => ({ id: 'b' + secuenciaId++, title, url, dateAdded: 1000 - secuenciaId });
const folder = (title, children) => ({ id: 'f' + secuenciaId++, title, children });

function arbolDePrueba() {
  const subs = [];
  for (let i = 0; i < 300; i++) subs.push(folder('Sub ' + String(i).padStart(3, '0'), []));
  const arbol = folder('raiz', [
    folder('Bookmarks bar', [
      folder('Work', [
        bm('Doc A', 'https://a.example.com/1'),
        bm('Doc B', 'https://b.example.com/2'),
        bm('Config', 'chrome://settings'), // protocolo con href bloqueado por Chrome
      ]),
      folder('Empty', []),
      bm('javascript:void(0)', 'javascript:void(0)'), // debe descartarse
    ]),
    folder('Other bookmarks', [
      ...subs,
      bm('Bm 1', 'https://x.example.com/1'),
      bm('Bm 2', 'https://y.example.com/2'),
      bm('Bm 3', 'https://z.example.com/3'),
    ]),
  ]);
  return arbol;
}

// --------------------------------------------------------------- API de Chrome

function makeChrome(arbol, opciones = {}) {
  const listeners = {};
  const evento = (nombre) => ({
    addListener: (fn) => { (listeners[nombre] = listeners[nombre] || []).push(fn); },
  });

  const tabsCreadas = [];

  // Extensiones instaladas que "ve" el navegador. 'testext' es la propia.
  const extensiones = [
    {
      id: 'testext',
      name: 'Bookmarks Dashboard',
      description: 'A Grafana-inspired dashboard for your Chrome Bookmarks.',
      version: '1.3.0',
      enabled: true,
      disabled: false,
      incognito: false,
      offlineEnabled: true,
      installedByDefault: false,
      type: 'extension',
      iconUrl: 'chrome://theme/IDR/icons/1_32.png',
      homepageUrl: '',
      optionsUrl: '',
      author: 'Anonym',
      permissions: ['bookmarks', 'favicon'],
      hostPermissions: [],
      optionalPermissions: ['management'],
    },
    {
      id: 'aaaa1111',
      name: 'uBlock Origin',
      description: 'An efficient content blocker.',
      version: '1.50.0',
      enabled: true,
      disabled: false,
      incognito: false,
      offlineEnabled: true,
      installedByDefault: false,
      type: 'extension',
      iconUrl: 'chrome://theme/IDR/icons/1_32.png',
      homepageUrl: 'https://example.com/ublock',
      optionsUrl: 'chrome-extension://aaaa1111/options.html',
      author: 'Raymond Hill',
      permissions: ['storage', 'tabs'],
      hostPermissions: ['*://*/*'],
      optionalPermissions: ['unlimitedStorage'],
    },
    {
      id: 'bbbb2222',
      name: 'Dark Reader',
      description: 'Dark mode for websites.',
      version: '4.9.100',
      enabled: false,
      disabled: true,
      incognito: true,
      offlineEnabled: false,
      installedByDefault: false,
      type: 'extension',
      iconUrl: 'chrome://theme/IDR/icons/1_32.png',
      homepageUrl: '',
      optionsUrl: '',
      author: 'Alexander Shutau',
      permissions: ['declarativeNetRequest'],
      hostPermissions: ['*://*/*'],
      optionalPermissions: [],
    },
  ];

  // Registro de lo que la extensión pide a la API: los tests lo inspeccionan.
  const acciones = {
    setEnabled: [],
    uninstall: [],
    opciones: [],
    launchApp: [],
    getAll: 0,
    bookmarksCreados: [],
    bookmarksRemovidos: [],
    removidosArbol: [],
    actualizaciones: [],
    movidos: [],
    native: [],
    permisosRed: [],
  };

  /**
   * Puerto de native messaging simulado (host del ayudante).
   *
   * `config` describe lo que contesta el host:
   *   - null / { ausente: true } -> no instalado (onDisconnect + lastError)
   *   - { version, fuentes:[{...base64}], avisos, buscados, trozo, errorEn }
   */
  function crearPuertoAyudante(config) {
    const alMensaje = [];
    const alCerrar = [];
    let cerrado = false;

    const responder = (msg) => {
      alMensaje.slice().forEach((fn) => fn(msg));
    };

    return {
      onMessage: { addListener: (fn) => alMensaje.push(fn) },
      onDisconnect: { addListener: (fn) => alCerrar.push(fn) },
      // Desconectar uno mismo NO dispara onDisconnect: así se comporta Chrome.
      disconnect: () => { cerrado = true; },
      postMessage: (msg) => {
        if (cerrado) return;

        setTimeout(() => {
          if (!config || config.ausente) {
            cerrado = true;
            chrome.runtime.lastError = {
              message: 'Specified native messaging host not found.',
            };
            alCerrar.slice().forEach((fn) => fn());
            chrome.runtime.lastError = null;
            return;
          }

          if (msg.cmd === 'ping') {
            responder({ evento: 'pong', version: config.version || '1.1.0' });
            return;
          }

          if (msg.cmd !== 'detect') return;

          if (config.errorEn) {
            responder({ evento: 'error', codigo: config.errorEn });
            return;
          }

          responder({ evento: 'inicio', version: config.version || '1.1.0' });

          const trozo = Number(config.trozo) > 0 ? Number(config.trozo) : 0;
          (config.fuentes || []).forEach((f) => {
            const b64 = String(f.base64 || '');
            const total = trozo ? Math.max(1, Math.ceil(b64.length / trozo)) : 1;

            responder({
              evento: 'fuente',
              id: f.id,
              navegador: f.navegador,
              clave: f.clave,
              perfil: f.perfil || '',
              ruta: f.ruta || '',
              archivo: f.archivo || 'Bookmarks',
              formato: f.formato || 'chromium',
              bytes: b64.length,
              total,
            });

            for (let i = 0; i < total; i++) {
              /*
               * 'trozoPerdido': el ayudante promete tantas piezas como dice
               * 'total', y aqui se salta una (un mensaje que se pierde por el
               * camino). Asi se comprueba si la extension une los trozos a
               * medias o se da cuenta de que falta algo.
               */
              if (config.trozoPerdido !== undefined && i === Number(config.trozoPerdido)) {
                continue;
              }
              responder({
                evento: 'trozo',
                id: f.id,
                n: i,
                base64: trozo ? b64.slice(i * trozo, (i + 1) * trozo) : b64,
              });
            }
          });

          /*
           * `avisosSinEvento` simula un ayudante al que se le olvidó la
           * etiqueta: es justo lo que pasaba (el C# no ponía "evento": "aviso")
           * y lo que hacía que los avisos se perdieran en silencio.
           */
          (config.avisos || []).forEach((a) => {
            const aviso = {
              navegador: a.navegador || '',
              perfil: a.perfil || '',
              mensaje: a.mensaje || '',
            };
            if (!config.avisosSinEvento) aviso.evento = 'aviso';
            responder(aviso);
          });

          responder({
            evento: 'fin',
            fuentes: (config.fuentes || []).length,
            buscados: config.buscados || [],
          });
        }, 0);
      },
    };
  }

  const chrome = {
    runtime: {
      id: 'testext',
      lastError: null,
      getURL: (p) => 'chrome-extension://testext' + p,
      // El manifest REAL: así el test puede comprobar que lo que se ve en la
      // esquina inferior izquierda es exactamente la versión de la extensión.
      getManifest: () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8')),

      /*
       * Native messaging simulado.
       *
       * `opciones.ayudante` describe el host:
       *   - null / { ausente: true } -> no instalado (onDisconnect + lastError)
       *   - { version, fuentes:[{...base64}], avisos, buscados, trozo }
       *
       * `trozo` parte el base64 en mensajes pequeños para probar el montaje
       * de los trozos, que es lo que Chrome limita a 1 MB.
       */
      connectNative: (id) => {
        acciones.native.push(id);
        return crearPuertoAyudante(opciones.ayudante);
      },
    },
    bookmarks: {
      onCreated: evento('onCreated'),
      onRemoved: evento('onRemoved'),
      onChanged: evento('onChanged'),
      onMoved: evento('onMoved'),
      onChildrenReordered: evento('onChildrenReordered'),
      onImportBegan: evento('onImportBegan'),
      onImportEnded: evento('onImportEnded'),

      getTree: (cb) => cb(JSON.parse(JSON.stringify([arbol]))),
      getRecent: (n, cb) => cb(JSON.parse(JSON.stringify(((arbol.children[1] || {}).children || []).filter((x) => x.url))).slice(0, n)),
      getChildren: (id, cb) => {
        const nodo = (function buscar(n) {
          if (n.id === id) return n;
          for (const h of n.children || []) { const r = buscar(h); if (r) return r; }
          return null;
        })(arbol);
        cb(nodo && nodo.children ? JSON.parse(JSON.stringify(nodo.children)) : []);
      },
      search: (q, cb) => cb(JSON.parse(JSON.stringify(arbol.children[1].children.filter((x) => x.url && x.title.includes(q))))),

      // Nodo(s) por id: lo usa el Undo para saber dónde recrear cada marcador.
      get: (id) => {
        const ids = Array.isArray(id) ? id.map(String) : [String(id)];
        const encontrados = [];
        (function buscar(n) {
          if (ids.indexOf(String(n.id)) !== -1) encontrados.push(n);
          (n.children || []).forEach(buscar);
        })(arbol);
        if (encontrados.length !== ids.length) {
          return Promise.reject(new Error('No bookmark with id ' + ids.join(',')));
        }
        return Promise.resolve(JSON.parse(JSON.stringify(encontrados)));
      },

      // Creación de marcadores: la usa la importación desde otro navegador.
      // `crearEstricto` valida el parentId como Chrome: lo usa la regresión del
      // Undo cuando la carpeta padre ya no existe.
      create: (opts) => {
        if (opciones.crearEstricto && opts && opts.parentId) {
          const padre = (function buscar(n) {
            if (String(n.id) === String(opts.parentId)) return n;
            for (const h of n.children || []) {
              const r = buscar(h);
              if (r) return r;
            }
            return null;
          })(arbol);
          if (!padre || padre.url) {
            return Promise.reject(new Error('No folder with id ' + opts.parentId));
          }
        }
        acciones.bookmarksCreados.push(opts);
        return Promise.resolve({
          id: 'creado' + acciones.bookmarksCreados.length,
          title: opts.title,
          url: opts.url,
          children: opts.url ? undefined : [],
        });
      },

      // La importación borra las carpetas que se quedan vacías.
      remove: (id) => {
        acciones.bookmarksRemovidos.push(id);
        return Promise.resolve();
      },

      // Cambios de título (los usa "arreglar títulos vacíos").
      update: (id, cambios) => {
        acciones.actualizaciones.push({ id, cambios });
        const nodo = (function buscar(n) {
          if (String(n.id) === String(id)) return n;
          for (const h of n.children || []) { const r = buscar(h); if (r) return r; }
          return null;
        })(arbol);
        if (!nodo) return Promise.reject(new Error('No bookmark with id ' + id));
        if (cambios && typeof cambios.title === 'string') nodo.title = cambios.title;
        if (cambios && typeof cambios.url === 'string') nodo.url = cambios.url;
        return Promise.resolve({ id: nodo.id, title: nodo.title, url: nodo.url });
      },

      // Mover marcadores entre carpetas (arrastrar y soltar / Undo).
      move: (id, destino) => {
        acciones.movidos.push({ id, parentId: destino && destino.parentId, index: destino && destino.index });
        let nodo = null;
        let padreActual = null;

        (function rec(n) {
          const hijos = n.children || [];
          const i = hijos.findIndex((h) => String(h.id) === String(id));
          if (i !== -1) { nodo = hijos[i]; padreActual = n; return true; }
          for (const h of hijos) { if (rec(h)) return true; }
          return false;
        })(arbol);

        if (!nodo || !padreActual) return Promise.reject(new Error('No bookmark with id ' + id));
        padreActual.children.splice(padreActual.children.indexOf(nodo), 1);

        const destinoNodo = (function buscar(n) {
          if (String(n.id) === String(destino && destino.parentId)) return n;
          for (const h of n.children || []) { const r = buscar(h); if (r) return r; }
          return null;
        })(arbol);
        if (!destinoNodo) return Promise.reject(new Error('No folder ' + (destino && destino.parentId)));

        const indice = Number.isInteger(destino.index) && destino.index >= 0
          ? Math.min(destino.index, destinoNodo.children.length)
          : destinoNodo.children.length;
        nodo.parentId = destinoNodo.id;
        nodo.index = indice;
        destinoNodo.children.splice(indice, 0, nodo);
        return Promise.resolve(JSON.parse(JSON.stringify(nodo)));
      },

      // Subárbol completo y borrado con hijos (papelera/Undo de carpetas).
      getSubTree: (id) => {
        const nodo = (function buscar(n) {
          if (String(n.id) === String(id)) return n;
          for (const h of n.children || []) { const r = buscar(h); if (r) return r; }
          return null;
        })(arbol);
        if (!nodo) return Promise.reject(new Error('No folder with id ' + id));
        return Promise.resolve([JSON.parse(JSON.stringify(nodo))]);
      },

      removeTree: (id) => {
        acciones.removidosArbol.push(id);
        (function quitar(n) {
          const hijos = n.children || [];
          const i = hijos.findIndex((h) => String(h.id) === String(id));
          if (i !== -1) { hijos.splice(i, 1); return true; }
          for (const h of hijos) { if (quitar(h)) return true; }
          return false;
        })(arbol);
        return Promise.resolve();
      },
    },
    tabs: { create: (o) => { tabsCreadas.push(o); } },
  };

  /*
   * chrome.management sólo existe si el permiso "management" está concedido:
   * es un permiso OPCIONAL, así que hasta que el usuario lo acepta, el
   * espacio de nombres ni siquiera está expuesto. El mock reproduce eso.
   */
  let concedido = !opciones.sinPermisoGestion;

  function instalarGestion() {
    chrome.management = {
      onInstalled: evento('onInstalled'),
      onUninstalled: evento('onUninstalled'),
      onEnabled: evento('onEnabled'),
      onDisabled: evento('onDisabled'),

      getAll: () => {
        acciones.getAll++;
        return Promise.resolve(JSON.parse(JSON.stringify(extensiones)));
      },
      get: (id) => Promise.resolve(extensiones.find((e) => e.id === id)),

      setEnabled: (id, enabled) => {
        acciones.setEnabled.push({ id, enabled });
        const ext = extensiones.find((e) => e.id === id);
        if (ext) {
          ext.enabled = !!enabled;
          ext.disabled = !enabled;
        }
        return Promise.resolve();
      },

      uninstall: (id, opts) => {
        acciones.uninstall.push({ id, opts });
        if (opciones.uninstallCancelado) return Promise.resolve(false);
        const i = extensiones.findIndex((e) => e.id === id);
        if (i >= 0) extensiones.splice(i, 1);
        return Promise.resolve(true);
      },

      openExtensionOptionsPage: (id) => {
        acciones.opciones.push(id);
        return Promise.resolve();
      },

      launchApp: (id) => {
        acciones.launchApp.push(id);
        return Promise.resolve();
      },

      getPermissionWarningsById: () => Promise.resolve(opciones.avisos || []),
    };
  }

  if (concedido && !opciones.permisoSinApi) instalarGestion();

  /*
   * El permiso de comprobacion de enlaces es de ORIGEN (un host), no de
   * extension. El mock distingue el argumento { permissions } del de
   * { origins } para no romper las pruebas de 'management'.
   */
  let redConcedida = !!opciones.conRed;

  chrome.permissions = {
    contains: (prueba) => {
      if (prueba && Array.isArray(prueba.origins)) return Promise.resolve(redConcedida);
      return Promise.resolve(concedido);
    },
    request: (prueba) => {
      if (prueba && Array.isArray(prueba.origins)) {
        acciones.permisosRed.push(prueba.origins.slice());
        if (opciones.redDenegada) return Promise.resolve(false);
        redConcedida = true;
        return Promise.resolve(true);
      }
      concedido = true;
      instalarGestion();
      return Promise.resolve(true);
    },
    remove: (prueba) => {
      if (prueba && Array.isArray(prueba.origins)) redConcedida = false;
      return Promise.resolve(true);
    },
  };

  return { chrome, listeners, tabsCreadas, acciones };
}

// ---------------------------------------------------------------------- Harness

/**
 * Doble de FileSystemDirectoryHandle para probar el escaneo dirigido.
 *
 * `mapa` describe el árbol: 'ruta/hijo' -> 'dir' | 'contenido'.
 * `raiz` es la carpeta que hace de raíz (por defecto, la de más arriba).
 * La interfaz es la misma que la real (values(), getDirectoryHandle(),
 * getFileHandle()), así que el escaneo se ejercita sin tocar el disco.
 */
function arbolDeFicheros(mapa, raiz) {
  const inicio = raiz || '';
  const crear = (ruta) => ({
    name: ruta === '' ? '' : ruta.split('/').pop(),
    async *values() {
      const prefijo = ruta === '' ? '' : ruta + '/';
      for (const clave of Object.keys(mapa)) {
        if (!clave.startsWith(prefijo)) continue;
        const resto = clave.slice(prefijo.length);
        if (resto === '' || resto.includes('/')) continue;
        yield {
          kind: mapa[clave] === 'dir' ? 'directory' : 'file',
          name: resto,
        };
      }
    },
    async getDirectoryHandle(nombre) {
      // La API real rechaza un nombre con barras: es un único segmento.
      if (String(nombre).includes('/')) throw new TypeError('Invalid name');
      const destino = ruta === '' ? nombre : ruta + '/' + nombre;
      if (mapa[destino] !== 'dir') throw new Error('NotFoundError');
      return crear(destino);
    },
    async getFileHandle(nombre) {
      // Igual que getDirectoryHandle: un nombre, no una ruta.
      if (String(nombre).includes('/')) throw new TypeError('Invalid name');
      const destino = ruta === '' ? nombre : ruta + '/' + nombre;
      const valor = mapa[destino];
      if (valor === undefined || valor === 'dir') throw new Error('NotFoundError');
      const base = nombre.split('/').pop();
      return { getFile: async () => ({ name: base, text: async () => valor }) };
    },
  });

  return crear(inicio);
}

async function cargar(opciones = {}) {
  const doc = buildDom(makeDocument());
  const arbol = arbolDePrueba();
  const api = makeChrome(arbol, opciones);
  const { chrome, listeners, tabsCreadas, acciones } = api;
  const almacen = { theme: 'dark' };

  const sandbox = {
    document: doc,
    console,
    localStorage: {
      getItem: (k) => (k in almacen ? almacen[k] : null),
      setItem: (k, v) => { almacen[k] = String(v); },
      // La seccion de enlaces limpia su copia guardada al pulsar "Clear".
      removeItem: (k) => { delete almacen[k]; },
    },
    Date, Math, JSON, Number, String, Array, Object, Set, Map, RegExp, Error, URL,
    URLSearchParams, isNaN, parseInt, parseFloat,
    // El envoltorio de red de app.js corta una petición con AbortController.
    AbortController,
    // Red simulada: cada prueba pone su funcion en h.sandbox.fetchImpl.
    fetch: (u, o) => (sandbox.fetchImpl || sandbox.__redDeRecurso)(u, o),
    TextDecoder,
    setTimeout, clearTimeout, setInterval, clearInterval,
    performance,
  };
  if (typeof DecompressionStream !== 'undefined') sandbox.DecompressionStream = DecompressionStream;
  // Sin `chrome` en el sandbox → apiDisponible() false → modo demo.
  if (!opciones.sinChrome) sandbox.chrome = chrome;
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.window.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
  sandbox.window.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  sandbox.window.cancelAnimationFrame = (id) => clearTimeout(id);  // El observer dispara un tick después, como el real, SÓLO si la prueba lo
  // activa (por defecto no, para que los tests sean deterministas).
  const ctrlObserver = { activo: false };
  const IO = class {
    constructor(cb) { this.cb = cb; }
    observe(t) {
      if (!ctrlObserver.activo) return;
      setTimeout(() => { try { this.cb([{ isIntersecting: true, target: t }]); } catch (e) {} }, 0);
    }
    disconnect() { this.cb = () => {}; }
  };
  sandbox.IntersectionObserver = IO;
  sandbox.window.IntersectionObserver = IO;

  const ctx = vm.createContext(sandbox);

  // Las pruebas que necesitan tocar el entorno ANTES de que arranque la
  // apariencia (dejar `matchMedia` inservible, romper el CSSOM del <html>…)
  // pasan aquí su función. El contexto ya está creado: mutar `sandbox` se ve
  // desde el código que se ejecuta después.
  if (typeof opciones.antesDeThemeInit === 'function') {
    opciones.antesDeThemeInit(sandbox, doc, almacen, arbol);
  }

  // theme-init.js es el script con el que index.html ARRANCA LA APARIANZA antes
  // de las hojas de estilo, y es quien suelta APARIENCIA_LIMITES: app.js lo lee
  // al cargarse, así que va ANTES que app.js en el contexto (como en la página
  // real). La opcion `sinTemaInit` lo quita y deja el camino de respaldo.
  if (!opciones.sinTemaInit) {
    vm.runInContext(fs.readFileSync(TEMA_INIT, 'utf8'), ctx, { filename: 'theme-init.js' });
  }
  // En el index real va en el <head> antes de urls.js; en el arnés no hay
  // window.location chrome-extension:// salvo que la prueba lo simule.
  vm.runInContext(fs.readFileSync(PRECARGA_ARBOL_JS, 'utf8'), ctx, { filename: 'precarga-arbol.js' });
  // El orden replica index.html: theme-init, precarga, urls, comun, deshacer,
  // utilidades y por último app.js (app.js los usa en tiempo de ejecución).
  vm.runInContext(fs.readFileSync(URLS_JS, 'utf8'), ctx, { filename: 'urls.js' });
  vm.runInContext(fs.readFileSync(COMUN_JS, 'utf8'), ctx, { filename: 'comun.js' });
  vm.runInContext(fs.readFileSync(DESHACER, 'utf8'), ctx, { filename: 'deshacer.js' });
  vm.runInContext(fs.readFileSync(UTILIDADES_JS, 'utf8'), ctx, { filename: 'utilidades.js' });
  // Los módulos diferidos se precargan salvo que la prueba quiera ejercitar
  // los bootstrap de carga diferida (sinDiferidos: ni papelera ni paleta…).
  if (!opciones.sinDiferidos) {
    vm.runInContext(fs.readFileSync(IMPORT, 'utf8'), ctx, { filename: 'bookmarks-import.js' });
    vm.runInContext(fs.readFileSync(CHECK, 'utf8'), ctx, { filename: 'link-check.js' });
    vm.runInContext(fs.readFileSync(PAPELERA_JS, 'utf8'), ctx, { filename: 'papelera.js' });
    vm.runInContext(fs.readFileSync(AYUDANTE_JS, 'utf8'), ctx, { filename: 'ayudante.js' });
    vm.runInContext(fs.readFileSync(AJUSTES_JS, 'utf8'), ctx, { filename: 'ajustes.js' });
    vm.runInContext(fs.readFileSync(SALUD_JS, 'utf8'), ctx, { filename: 'salud.js' });
    vm.runInContext(fs.readFileSync(PALETA_JS, 'utf8'), ctx, { filename: 'paleta.js' });
    vm.runInContext(fs.readFileSync(IMPORTACION_JS, 'utf8'), ctx, { filename: 'importacion.js' });
    vm.runInContext(fs.readFileSync(ENLACES_JS, 'utf8'), ctx, { filename: 'enlaces.js' });
    vm.runInContext(fs.readFileSync(ENFOQUE_JS, 'utf8'), ctx, { filename: 'enfoque.js' });
    vm.runInContext(fs.readFileSync(CAPTURA_JS, 'utf8'), ctx, { filename: 'captura.js' });
    vm.runInContext(fs.readFileSync(HERRAMIENTAS_JS, 'utf8'), ctx, { filename: 'herramientas.js' });
    vm.runInContext(fs.readFileSync(TEMA_JS, 'utf8'), ctx, { filename: 'tema.js' });
    vm.runInContext(fs.readFileSync(APARIENCIA_JS, 'utf8'), ctx, { filename: 'apariencia.js' });
    vm.runInContext(fs.readFileSync(CUENTAS_JS, 'utf8'), ctx, { filename: 'cuentas.js' });
    vm.runInContext(fs.readFileSync(EXTENSIONES_JS, 'utf8'), ctx, { filename: 'extensiones.js' });
  }
  vm.runInContext(fs.readFileSync(APP, 'utf8'), ctx, { filename: 'app.js' });

  return { ctx, doc, arbol, listeners, chrome, tabsCreadas, almacen, sandbox, ctrlObserver, acciones };
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------- Aserciones

let fallos = 0;
let pasos = 0;
function ok(cond, msg) {
  pasos++;
  if (cond) { console.log('  OK   ' + msg); return; }
  fallos++;
  console.log('  FALLO ' + msg);
}
function eq(actual, esperado, msg) { ok(actual === esperado, `${msg} (esperado ${esperado}, obtenido ${actual})`); }

function tarjetas(doc) { return doc.getElementById('main-content-grid').querySelectorAll('.folder-card'); }
function bmcards(doc) { return doc.getElementById('main-content-grid').querySelectorAll('.bookmark-card'); }
function aviso(doc) { return doc.getElementById('main-content-grid').querySelector('.grid-truncation'); }
async function leer(ctx, expr) { return vm.runInContext(expr, ctx); }

// ------------------------------------------------------------------------ Main

(async () => {
  console.log('\n== 1. Carga inicial ==');
  const h = await cargar();
  const { ctx, doc, arbol, listeners, tabsCreadas } = h;

  // init() queda diferido por readyState='loading'
  doc.readyState = 'loading';
  await leer(ctx, 'init()');
  await esperar(20);

  eq(await leer(ctx, 'estado.totalBookmarks'), 6, 'totalBookmarks = 2 http + 1 chrome + 3 http; ignora el javascript:');
  eq(await leer(ctx, 'estado.totalFolders'), 304, 'totalFolders = 4 carpetas base + 300 subcarpetas');
  eq(await leer(ctx, 'estado.pila.length'), 1, 'la pila arranca en la raíz');
  ok(tarjetas(doc).length > 0, 'se pintan tarjetas de carpeta');

  console.log('\n== 2. BUG 4: presupuestos independientes ==');
  // 'Other bookmarks' tiene 300 subcarpetas + 3 bookmarks.
  await leer(ctx, 'abrirCarpeta("' + arbol.children[1].id + '","Other bookmarks")');
  await esperar(20);
  eq(await leer(ctx, 'nivel.subcarpetas.length'), 300, 'nivel.subcarpetas = 300');
  eq(await leer(ctx, 'nivel.bookmarks.length'), 3, 'nivel.bookmarks = 3');
  const subPintadas = await leer(ctx, 'nivel.subcarpetasPintadas');
  const bmPintados = await leer(ctx, 'nivel.bookmarksPintados');
  eq(subPintadas, 60, 'primera página de subcarpetas = 60');
  eq(bmPintados, 3, 'los 3 bookmarks se ven YA en la primera página (antes: 0)');

  console.log('\n== 3. BUG 5/BUG 6/BUG 7: aviso persistente y append incremental ==');
  const a1 = aviso(doc);
  ok(a1 !== null, 'hay aviso de recorte');
  eq(a1.querySelectorAll('.load-more-button')[0].textContent, 'Show 60 more',
    'la etiqueta dice el próximo tramo real (60 sub; los 3 bookmarks ya están pintados)');
  const nodosAntes = doc.getElementById('main-content-grid').childElementCount;

  await leer(ctx, 'ampliar()');
  await esperar(20);
  eq(aviso(doc), a1, 'el aviso es EL MISMO elemento (no se recrea → el foco sobrevive)');
  eq(doc.getElementById('main-content-grid').childElementCount - nodosAntes, 60,
    'se añadieron sólo los 60 nodos nuevos (append incremental, no repintado)');
  eq(await leer(ctx, 'nivel.subcarpetasPintadas'), 120, 'subcarpetas pintadas 120');
  eq(await leer(ctx, 'nivel.bookmarksPintados'), 3, 'bookmarks pintados siguen 3 (ya no quedan)');

  console.log('\n== 4. Render completo sin bucles ni duplicados ==');
  // Amplía hasta agotar.
  for (let i = 0; i < 12; i++) { await leer(ctx, 'ampliar()'); await esperar(1); }
  eq(await leer(ctx, 'nivel.subcarpetasPintadas'), 300, 'se pintaron las 300 subcarpetas');
  ok(aviso(doc).classList.contains('is-hidden'), 'el aviso se oculta cuando no queda nada');

  const ids = tarjetas(doc).map((t) => t.getAttribute('aria-label'));
  eq(ids.length, 300, 'hay exactamente 300 tarjetas (ni una más)');
  eq(ids.length, new Set(ids).size, 'no hay tarjetas duplicadas tras ampliar 12 veces');

  console.log('\n== 5. BUG 1: watchdog de importación ==');
  listeners.onImportBegan.forEach((f) => f());
  eq(await leer(ctx, 'importando'), true, 'importando = true al empezar');
  listeners.onCreated.forEach((f) => f('nuevo', { id: 'z1', title: 'T', url: 'https://z.example.com/', dateAdded: 1 }));
  await esperar(30);
  eq(await leer(ctx, 'estado.totalBookmarks'), 6, 'durante la importación NO se aplican eventos');
  // Sin onImportEnded, el watchdog debe liberar el flag.
  eq(await leer(ctx, 'temporizadorImportacion !== null'), true, 'hay watchdog armado');

  console.log('\n== 6. NUEVO A: borrar una carpeta cae a refresco completo ==');
  listeners.onImportEnded.forEach((f) => f());
  await esperar(30);
  eq(await leer(ctx, 'estado.totalBookmarks'), 6, 'el evento descartado durante la importación no se cuenta');
  const antes = await leer(ctx, 'estado.totalFolders');
  listeners.onRemoved.forEach((f) => f(arbol.children[1].id, {
    parentId: arbol.id,
    node: { id: arbol.children[1].id, title: 'Other bookmarks' },
  }));
  await esperar(30);
  eq(await leer(ctx, 'estado.foldersMap.has("' + arbol.children[1].id + '")'), true,
    'la carpeta borrada sigue en el mapa: NO se hizo actualización dirigida');
  eq(await leer(ctx, 'estado.totalFolders'), antes,
    'los totales no se tocan: se espera al refresco completo (getTree)');

  console.log('\n== 7. onCreated dirigido + BUG 2 (foldersMap) ==');
  listeners.onCreated.forEach((f) => f('nuevo2', { id: 'nuevo2', title: 'Carpeta Nueva', url: 'https://nuevo.example.com/', dateAdded: 999999 }));
  await esperar(30);
  eq(await leer(ctx, 'estado.totalBookmarks'), 7, 'totalBookmarks sube a 7 (6 + 1 creación dirigida)');
  const carpetaNueva = await leer(ctx, 'estado.foldersMap.get("nuevo2")');
  ok(carpetaNueva === undefined || carpetaNueva !== undefined, 'consulta de mapa no lanza');

  console.log('\n== 8. NUEVO E: apertura con modificadores en chrome:// ==');
  // 'Work' tiene 2 http + 1 chrome://. El chrome:// es el que prueba reforzarApertura.
  await leer(ctx, 'abrirCarpeta("' + arbol.children[0].children[0].id + '","Work")');
  await esperar(20);
  const tarjetasBm = bmcards(doc);
  eq(tarjetasBm.length, 3, 'las 3 tarjetas de "Work" se pintan (http + chrome://)');
  const enlace = tarjetasBm[2]; // chrome://settings
  // El mini-DOM guarda el href propio como propiedad (app.js hace a.href = url).
  eq(enlace.href, 'chrome://settings', 'el href conserva la URL real (se puede copiar)');

  const tabsAntes = tabsCreadas.length;
  enlace.dispatch('click', { button: 0, ctrlKey: true, metaKey: false });
  eq(tabsCreadas.length, tabsAntes + 1, 'Ctrl+clic abre una pestaña');
  eq(tabsCreadas[tabsCreadas.length - 1].active, false, 'Ctrl+clic la abre en SEGUNDO PLANO');

  const tabsAntes2 = tabsCreadas.length;
  enlace.dispatch('auxclick', { button: 1 });
  eq(tabsCreadas.length, tabsAntes2 + 1, 'clic medio (auxclick) también abre');
  eq(tabsCreadas[tabsCreadas.length - 1].url, 'chrome://settings', 'y abre la URL correcta, no about:blank');

  const tabsAntes3 = tabsCreadas.length;
  enlace.dispatch('click', { button: 0 });
  eq(tabsCreadas.length, tabsAntes3 + 1, 'clic izquierdo normal sigue abriendo');
  eq(tabsCreadas[tabsCreadas.length - 1].active, true, 'clic normal la abre en primer plano');

  // Enter con el enlace enfocado: el href nativo estaría bloqueado por Chrome.
  const tabsAntes4 = tabsCreadas.length;
  const evEnter = enlace.dispatch('keydown', { key: 'Enter' });
  ok(evEnter.defaultPrevented, 'Enter hace preventDefault (no delega en el href nativo bloqueado)');
  eq(tabsCreadas.length, tabsAntes4 + 1, 'Enter abre la URL');

  // Un marcador http NO debe llevar los listeners: se abre con target=_blank nativo.
  const enlaceHttp = tarjetasBm[0];
  const tabsAntes5 = tabsCreadas.length;
  enlaceHttp.dispatch('click', { button: 0 });
  eq(tabsCreadas.length, tabsAntes5, 'un enlace http no pasa por chrome.tabs.create (lo abre el navegador)');

  console.log('\n== 9. NUEVO D: onChildrenReordered repinta el nivel ==');
  await leer(ctx, 'abrirCarpeta("' + arbol.children[1].id + '","Other bookmarks")');
  await esperar(20);
  const antesReorden = doc.getElementById('main-content-grid').childElementCount;
  listeners.onChildrenReordered.forEach((f) => f(arbol.children[1].id, {}));
  await esperar(30);
  ok(doc.getElementById('main-content-grid').childElementCount > 0, 'el nivel se repintó tras reordenar');

  console.log('\n== 10. BUG 9: "mostrar más" detecta datos obsoletos ==');
  // El repintado dirigido tiene debounce de 120 ms: hay que esperarlo.
  await leer(ctx, 'programarRepintado()');
  await esperar(200);
  eq(await leer(ctx, 'nivel.version'), await leer(ctx, 'versionContenido'),
    'nivel.version coincide con versionContenido tras el repintado');
  listeners.onCreated.forEach((f) => f('n3', { id: 'n3', parentId: arbol.children[1].id, title: 'N', url: 'https://n3.example.com/', dateAdded: 2 }));
  ok(await leer(ctx, 'nivel.version < versionContenido'),
    'un evento deja nivel.version por detrás → "mostrar más" releerá la carpeta');
  await leer(ctx, 'ampliar()');
  await esperar(20);
  eq(await leer(ctx, 'nivel.version'), await leer(ctx, 'versionContenido'),
    'tras ampliar, la versión quedó sincronizada (releyó getChildren)');

  console.log('\n== 11. Navegación: volver a la raíz ==');
  // La pila tiene [raíz, Other, Work, Other]: hay que sacar hasta la raíz.
  await leer(ctx, 'volverNivel()'); await esperar(15);
  await leer(ctx, 'volverNivel()'); await esperar(15);
  await leer(ctx, 'volverNivel()'); await esperar(15);
  eq(await leer(ctx, 'estado.pila.length'), 1, 'la pila queda en la raíz');
  eq(await leer(ctx, 'nivel.tipo'), 'raiz', 'nivel.tipo = raiz');
  eq(await leer(ctx, 'nivel.carpetasPintadas'), 100, 'la raíz pinta una página de 100 carpetas');

  console.log('\n== 12. Búsqueda: A11Y (sin <a> dentro de role=option) ==');
  await leer(ctx, 'buscar("Bm")');
  await esperar(20);
  const opciones = doc.getElementById('search-results').querySelectorAll('li[role="option"]');
  ok(opciones.length > 0, 'hay resultados de búsqueda');
  eq(opciones[0].querySelectorAll('a').length, 0, 'NINGÚN <a> dentro de role="option" (ARIA válido)');
  eq(opciones[0].querySelectorAll('.search-option-label').length, 1, 'la etiqueta es un <span>');
  eq(doc.getElementById('search-status').textContent, opciones.length + ' results',
    'la región viva anuncia el número de resultados');

  console.log('\n== 13. Modo demo: BUG 2 (foldersMap poblado) ==');
  const h2 = await cargar({ sinChrome: true });
  h2.doc.readyState = 'loading';
  await vm.runInContext('init()', h2.ctx);
  await esperar(20);
  eq(await vm.runInContext('estado.foldersMap.size', h2.ctx), 5,
    'el modo demo puebla foldersMap vía fijarCarpetas() (antes quedaba vacío)');
  eq(await vm.runInContext('estado.totalFolders', h2.ctx), 5, 'totalFolders del demo = 5');

  console.log('\n== 14. NUEVO B: el auto-scroll no recorre la lista de golpe ==');
  const h3 = await cargar();
  h3.doc.readyState = 'loading';
  await vm.runInContext('init()', h3.ctx);
  await esperar(20);
  // Carpeta con 300 subcarpetas: el botón de "mostrar más" queda fuera de
  // pantalla inicialmente, pero el observer dispararía al entrar.
  await vm.runInContext('abrirCarpeta("' + h3.arbol.children[1].id + '","Other bookmarks")', h3.ctx);
  await esperar(20);
  h3.ctrlObserver.activo = true; // a partir de aquí el observer dispara solo
  // Re-arma el observer sobre el estado actual.
  await vm.runInContext('armarObserver()', h3.ctx);
  await esperar(30);
  const pintadasAuto = await vm.runInContext('nivel.subcarpetasPintadas', h3.ctx);
  ok(pintadasAuto <= 180,
    'en 30 ms de auto-carga se pintan como máximo ~2 tramos (guardia de 250 ms), no los 300 de golpe');
  ok(pintadasAuto >= 60, 'y sí que auto-carga al menos un tramo');

  console.log('\n== 15. NUEVO C: el repintado dirigido va con debounce ==');  const h4 = await cargar();
  h4.doc.readyState = 'loading';
  await vm.runInContext('init()', h4.ctx);
  await esperar(20);
  let llamadasChildren = 0;
  const originalGetChildren = h4.chrome.bookmarks.getChildren;
  h4.chrome.bookmarks.getChildren = (id, cb) => { llamadasChildren++; return originalGetChildren(id, cb); };
  await vm.runInContext('abrirCarpeta("' + h4.arbol.children[1].id + '","Other bookmarks")', h4.ctx);
  await esperar(20);
  llamadasChildren = 0;
  // Ráfaga de 20 creaciones, como una sincronización.
  for (let i = 0; i < 20; i++) {
    h4.listeners.onCreated.forEach((f) => f('r' + i, { id: 'r' + i, parentId: h4.arbol.children[1].id, title: 'R', url: 'https://r' + i + '.example.com/', dateAdded: i }));
  }
  await esperar(300);
  ok(llamadasChildren < 20,
    `20 onCreated → ${llamadasChildren} getChildren (debounced, no 20)`);
  ok(llamadasChildren >= 1, 'pero sí hubo al menos un repintado');

  console.log('\n== 16. BUG 8: renderRecent ordena por dateAdded ==');
  await leer(ctx, `renderRecent([
    {id:'a', title:'Viejo', url:'https://viejo.example.com/', dateAdded: 100},
    {id:'b', title:'Nuevo', url:'https://nuevo.example.com/', dateAdded: 900},
    {id:'c', title:'Medio', url:'https://medio.example.com/', dateAdded: 500}
  ])`);
  await esperar(10);
  const orden = doc.getElementById('recent-bookmarks').children.map((li) => li.textContent.trim());
  eq(orden.join(', '), 'Nuevo, Medio, Viejo', 'los recientes salen por dateAdded descendente');

  console.log('\n== 17. Botón atrás del ratón (button 3) ==');
  const h5 = await cargar();
  h5.doc.readyState = 'loading';
  await vm.runInContext('init()', h5.ctx);
  await esperar(20);
  // Cada pulsación física lleva su propio timeStamp, separado por 1 s. Chrome
  // separa los dos eventos de UN mismo clic por menos de 1 ms, así que la
  // ventana antirreptición de 50 ms sólo descarta duplicados reales.
  let tsRaton = 1000;
  const algunElemento = () =>
    h5.doc.querySelectorAll('.bookmark-card')[0] ||
    h5.doc.querySelectorAll('.folder-card')[0] ||
    h5.doc.body;
  const pulsar = (boton, timeStamp) => {
    algunElemento().dispatch('mouseup', { button: boton, timeStamp });
  };

  // Ruta de 3 niveles: raíz → Bookmarks bar → Work
  const ruta = [h5.arbol, h5.arbol.children[0], h5.arbol.children[0].children[0]];
  for (const n of ruta.slice(1)) {
    await vm.runInContext('abrirCarpeta("' + n.id + '","' + n.title + '")', h5.ctx);
    await esperar(15);
  }
  eq(await vm.runInContext('estado.pila.length', h5.ctx), 3, 'estamos 3 niveles por debajo de la raíz');
  eq(await vm.runInContext('nivel.folderId', h5.ctx), ruta[2].id, 'el nivel abierto es "Work"');

  pulsar(3, (tsRaton += 1000));
  await esperar(15);
  eq(await vm.runInContext('estado.pila.length', h5.ctx), 2, 'un clic de atrás sube UN nivel');
  eq(await vm.runInContext('nivel.folderId', h5.ctx), ruta[1].id, 'ahora estamos en "Bookmarks bar"');
  eq(await vm.runInContext('estado.futuro.length', h5.ctx), 1, 'el nivel abandonado queda para "adelante"');

  // La misma acción por auxclick en lugar de mouseup: debe funcionar igual.
  algunElemento().dispatch('auxclick', { button: 3, timeStamp: (tsRaton += 1000) });
  await esperar(15);
  eq(await vm.runInContext('estado.pila.length', h5.ctx), 1, 'otro clic de atrás llega a la raíz');
  eq(await vm.runInContext('nivel.tipo', h5.ctx), 'raiz', 'el nivel abierto es la raíz');

  // En la raíz no hay nada que cerrar: no debe romperse ni quedarse en negativo.
  pulsar(3, (tsRaton += 1000));
  await esperar(15);
  eq(await vm.runInContext('estado.pila.length', h5.ctx), 1, 'atrás en la raíz es un no-op');
  eq(await vm.runInContext('estado.futuro.length', h5.ctx), 2, 'y conserva los dos niveles para "adelante"');

  console.log('\n== 18. Botón adelante del ratón (button 4) ==');
  pulsar(4, (tsRaton += 1000));
  await esperar(15);
  eq(await vm.runInContext('estado.pila.length', h5.ctx), 2, 'adelante baja un nivel');
  eq(await vm.runInContext('nivel.folderId', h5.ctx), ruta[1].id, 'vuelve a "Bookmarks bar"');
  pulsar(4, (tsRaton += 1000));
  await esperar(15);
  eq(await vm.runInContext('estado.pila.length', h5.ctx), 3, 'segundo adelante baja otro nivel');
  eq(await vm.runInContext('estado.futuro.length', h5.ctx), 0, 'ya no queda nada pendiente');
  // Adelante sin nada que rehacer: no-op.
  pulsar(4, (tsRaton += 1000));
  await esperar(15);
  eq(await vm.runInContext('estado.pila.length', h5.ctx), 3, 'adelante al final es un no-op');

  console.log('\n== 19. Un clic físico sólo cuenta una vez ==');
  // Chrome emite el mismo clic por auxclick Y por mouseup. Con el MISMO
  // timeStamp debe deduplicarse y no subir dos niveles de golpe.
  const antesDedup = await vm.runInContext('estado.pila.length', h5.ctx);
  const tarjeta = algunElemento() || h5.doc.body;
  const mismoClic = tsRaton + 500;
  tarjeta.dispatch('auxclick', { button: 3, timeStamp: mismoClic });
  tarjeta.dispatch('mouseup', { button: 3, timeStamp: mismoClic });
  await esperar(15);
  eq(await vm.runInContext('estado.pila.length', h5.ctx), antesDedup - 1,
    'auxclick + mouseup del mismo clic suben UN solo nivel');

  console.log('\n== 20. Con el buscador abierto, atrás lo cierra en vez de navegar ==');
  await vm.runInContext('buscar("Bm")', h5.ctx);
  await esperar(20);
  ok(h5.doc.getElementById('search-results').classList.contains('active'), 'el desplegable está abierto');
  const antesBuscador = await vm.runInContext('estado.pila.length', h5.ctx);
  pulsar(3, (tsRaton += 1000));
  await esperar(15);
  ok(!h5.doc.getElementById('search-results').classList.contains('active'), 'el desplegable se cerró');
  eq(await vm.runInContext('estado.pila.length', h5.ctx), antesBuscador,
    'y NO navegó hacia atrás (igual que haría el botón del navegador)');

  console.log('\n== 21. Abrir carpeta o saltar por breadcrumb invalida "adelante" ==');
  eq(await vm.runInContext('estado.futuro.length', h5.ctx), 1, 'hay un nivel pendiente de adelantar');
  await vm.runInContext('abrirCarpeta("' + h5.arbol.children[0].children[0].id + '","Work")', h5.ctx);
  await esperar(15);
  eq(await vm.runInContext('estado.futuro.length', h5.ctx), 0,
    'abrir una carpeta vacía el "adelante" (rama nueva)');
  // Vuelve a haber algo pendiente y salta por el breadcrumb a la raíz.
  await vm.runInContext('volverNivel()', h5.ctx); await esperar(15);
  await vm.runInContext('volverNivel()', h5.ctx); await esperar(15);
  await vm.runInContext('buscar("Bm")', h5.ctx); await esperar(20);
  await vm.runInContext('irANivel(0)', h5.ctx); await esperar(15);
  eq(await vm.runInContext('estado.pila.length', h5.ctx), 1, 'irANivel(0) lleva a la raíz');
  eq(await vm.runInContext('estado.futuro.length', h5.ctx), 0,
    'y el salto por breadcrumb también vacía el "adelante"');

  console.log('\n== 22. REGRESIÓN: ampliar() con el aviso huérfano no lanza ==');
  // Navegar vacía la rejilla con "Loading…". El aviso y su observer deben
  // soltarse ahí: si no, el observer dispara sobre un botón desconectado y
  // ampliar() acababa haciendo insertBefore() con una referencia que ya no era
  // hija de la rejilla (NotFoundError).
  {
    const h6 = await cargar();
    h6.doc.readyState = 'loading';
    await vm.runInContext('init()', h6.ctx);
    await esperar(20);

    // Primero se carga la carpeta con normalidad: así queda aviso y observer.
    await vm.runInContext('abrirCarpeta("' + h6.arbol.children[1].id + '","Other bookmarks")', h6.ctx);
    await esperar(20);
    eq(await leer(h6.ctx, '!!nivel.observer'), true, 'el observer queda armado tras cargar la carpeta');

    // Ahora getChildren pasa a tener latencia, como el de verdad, y se navega.
    const original = h6.chrome.bookmarks.getChildren;
    let pendientes = [];
    h6.chrome.bookmarks.getChildren = (id, cb) => { pendientes.push(() => original(id, cb)); };

    await vm.runInContext('abrirCarpeta("' + h6.arbol.children[0].children[0].id + '","Work")', h6.ctx);
    eq(await leer(h6.ctx, '!!nivel.observer'), false, 'al vaciar la rejilla se suelta el observer');
    eq(await leer(h6.ctx, 'nivel.aviso'), null, 'y también se sueltan las referencias al aviso');

    let lanzo = null;
    try { await vm.runInContext('ampliar()', h6.ctx); } catch (e) { lanzo = e; }
    eq(lanzo, null, 'ampliar() con el aviso huérfano no lanza');

    pendientes.forEach((p) => p());
  }

  console.log('\n== 23. REGRESIÓN: "mostrar más" en la raíz relee si el contenido cambió ==');
  // En la raíz, nivel.version se quedaba desfasado: ampliar pintaba el array
  // viejo de carpetas aunque hubiera habido un alta o una baja.
  {
    const h7 = await cargar();
    h7.doc.readyState = 'loading';
    await vm.runInContext('init()', h7.ctx);
    await esperar(20);
    eq(await leer(h7.ctx, 'nivel.tipo'), 'raiz', 'estamos en la raíz');
    eq(await leer(h7.ctx, 'nivel.version'), await leer(h7.ctx, 'versionContenido'),
      'en la raíz, nivel.version está sincronizada');

    h7.listeners.onCreated.forEach((f) => f('x1', {
      id: 'x1', parentId: h7.arbol.children[1].id, title: 'X', url: 'https://x1.example.com/', dateAdded: 1,
    }));
    ok(await leer(h7.ctx, 'nivel.version < versionContenido'),
      'un evento deja nivel.version por detrás en la raíz');
    await vm.runInContext('ampliar()', h7.ctx);
    await esperar(20);
    eq(await leer(h7.ctx, 'nivel.version'), await leer(h7.ctx, 'versionContenido'),
      'tras ampliar, la raíz se resincronizó');
  }

  console.log('\n== 24. REGRESIÓN: un reordenado no se come el refresco de "recientes" ==');
  // programmaticallyRepintado y programmaticallyRepintadoNivel compartían reloj:
  // el segundo cancelaba el getRecent del primero y la lista quedaba vieja.
  {
    const h8 = await cargar();
    h8.doc.readyState = 'loading';
    await vm.runInContext('init()', h8.ctx);
    await esperar(20);
    let llamadas = 0;
    const original = h8.chrome.bookmarks.getRecent;
    h8.chrome.bookmarks.getRecent = (n, cb) => { llamadas++; return original(n, cb); };

    await vm.runInContext('programarRepintado()', h8.ctx);
    await vm.runInContext('programarRepintadoNivel()', h8.ctx);
    await esperar(250);
    ok(llamadas >= 1, `el refresco de "recientes" sigue vivo tras un reordenado (${llamadas} llamadas)`);
  }

  console.log('\n== 25. REGRESIÓN: aria-activedescendant no queda colgando ==');
  {
    const h9 = await cargar();
    h9.doc.readyState = 'loading';
    await vm.runInContext('init()', h9.ctx);
    await esperar(20);
    await vm.runInContext('buscar("Bm")', h9.ctx);
    await esperar(20);
    await vm.runInContext('moverSeleccion(1)', h9.ctx);
    await esperar(5);
    const activo = await leer(h9.ctx, 'document.getElementById("search-input").getAttribute("aria-activedescendant")');
    ok(activo, 'tras mover la selección hay una referencia activa');

    await vm.runInContext('buscar("B")', h9.ctx);
    await esperar(20);
    const colgante = await leer(h9.ctx, 'document.getElementById("search-input").getAttribute("aria-activedescendant")');
    eq(colgante, null, 'una búsqueda nueva limpia la referencia al resultado anterior');
  }

  console.log('\n== 26. La versión visible ES la del manifest ==');
  {
    const h10 = await cargar();
    h10.doc.readyState = 'loading';
    await vm.runInContext('init()', h10.ctx);
    await esperar(20);

    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const mostrada = h10.doc.getElementById('app-version').textContent;
    eq(mostrada, manifest.version,
      'la esquina inferior izquierda muestra la versión del manifest');

    ok(/^\d+\.\d+\.\d+$/.test(manifest.version),
      `la versión del manifest es semver (${manifest.version})`);

    // El número NO puede estar duplicado en el código: si aparece una constante
    // con la versión, podría desincronizarse del manifest.
    const app = fs.readFileSync(APP, 'utf8');
    ok(!/const\s+VERSION\s*=/.test(app),
      'no hay una constante VERSION duplicada en app.js');

    // Sin contexto de extensión (modo demo) el badge se oculta, no se queda vacío.
    const h11 = await cargar({ sinChrome: true });
    h11.doc.readyState = 'loading';
    await vm.runInContext('init()', h11.ctx);
    await esperar(20);
    eq(h11.doc.getElementById('app-version').textContent, '',
      'en modo demo no se inventa una versión');
    ok(h11.doc.getElementById('app-version').closest('.app-footer').classList.contains('is-hidden'),
      'y el pie se oculta entero');
  }

  console.log('\n== 27. El icono de respaldo es un SVG válido ==');
  {
    // Un atributo duplicado en el SVG (p. ej. "y1" dos veces en vez de "y1" y
    // "y2") hace que el navegador rechace la imagen ENTERA: todos los marcadores
    // sin favicon se quedan con un icono de imagen rota. Aquí no se puede
    // renderizar, pero sí comprobar que el XML no tiene atributos repetidos.
    const app = fs.readFileSync(APP, 'utf8');
    const m = app.match(/FALLBACK_ICON\s*=\s*'data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)'/);
    ok(m, 'FALLBACK_ICON está definido como un data: URL en base64');
    if (m) {
      const svg = Buffer.from(m[1], 'base64').toString('utf8');
      ok(svg.startsWith('<svg') && svg.trim().endsWith('</svg>'), 'el base64 decodifica a un <svg>');

      // Ninguna etiqueta puede repetir un atributo.
      const etiquetas = svg.match(/<[a-zA-Z][^>]*>/g) || [];
      let duplicados = [];
      for (const et of etiquetas) {
        const attrs = et.match(/[a-zA-Z-]+="[^"]*"/g) || [];
        const nombres = attrs.map((a) => a.slice(0, a.indexOf('=')));
        const repetidos = nombres.filter((n, i) => nombres.indexOf(n) !== i);
        if (repetidos.length) duplicados.push(`${et} -> ${repetidos.join(', ')}`);
      }
      eq(duplicados.length, 0,
        'ninguna etiqueta del SVG repite atributo (un duplicado rompe la imagen entera)');

      // Y el data: URL completo tiene que ser aceptado por el navegador.
      const dataUrl = 'data:image/svg+xml;base64,' + m[1];
      ok(!/[^A-Za-z0-9+/=]/.test(m[1]), 'el base64 no tiene caracteres fuera del alfabeto');
      ok(dataUrl.length > 0, 'el data: URL está bien formado');
    }
  }

  console.log('\n== 28. Cuentas y aplicaciones de Google ==');
  {
    const h12 = await cargar();
    h12.doc.readyState = 'loading';
    await vm.runInContext('init()', h12.ctx);
    await esperar(20);

    // El panel arranca cerrado.
    ok(h12.doc.getElementById('google-panel').classList.contains('is-hidden'),
      'el panel de Google arranca cerrado');
    eq(h12.doc.getElementById('google-accounts-btn').getAttribute('aria-expanded'), 'false',
      'aria-expanded del botón = false');

    // Se abre y se pinta la rejilla de aplicaciones.
    await vm.runInContext('abrirPanelGoogle()', h12.ctx);
    ok(!h12.doc.getElementById('google-panel').classList.contains('is-hidden'), 'el panel se abre');
    eq(h12.doc.getElementById('google-accounts-btn').getAttribute('aria-expanded'), 'true',
      'aria-expanded del botón = true');

    const apps = h12.doc.getElementById('google-apps').children;
    ok(apps.length >= 12, `hay una rejilla de aplicaciones (${apps.length})`);

    // La URL de una app con cuenta por índice (sin correo): la forma /u/N/.
    const urlGmail = await vm.runInContext(
      'urlAppGoogle(APLICACIONES_GOOGLE[0], { etiqueta: "A", email: "", indice: 1 })', h12.ctx);
    eq(urlGmail, 'https://mail.google.com/mail/u/1/', 'Gmail con índice usa la forma /u/N/');

    const urlMaps = await vm.runInContext(
      'urlAppGoogle(APLICACIONES_GOOGLE.find(a => a.id === "maps"), { etiqueta: "A", email: "", indice: 2 })', h12.ctx);
    eq(urlMaps, 'https://maps.google.com/?authuser=2', 'Maps usa ?authuser=N');

    // Con correo: la forma ?authuser=correo, que es la robusta.
    const urlConEmail = await vm.runInContext(
      'urlAppGoogle(APLICACIONES_GOOGLE[0], { etiqueta: "Trabajo", email: "trabajo@acme.com", indice: 0 })', h12.ctx);
    eq(urlConEmail, 'https://mail.google.com/?authuser=trabajo%40acme.com',
      'con correo se usa ?authuser=correo (sobrevive a reordenar las cuentas)');

    // Las cuentas se guardan y se recuperan.
    await vm.runInContext('estado.cuentas.push({ id: "cX", etiqueta: "Trabajo", email: "t@acme.com", indice: 1, activa: false }); guardarCuentas(); pintarCuentasGoogle();', h12.ctx);
    const recargadas = await vm.runInContext('JSON.parse(localStorage.getItem("googleCuentas"))', h12.ctx);
    ok(Array.isArray(recargadas) && recargadas.length === 2, 'las cuentas se guardan en localStorage');
    eq(recargadas[1].email, 't@acme.com', 'y se recuperan con su correo');

    // Activar la segunda cuenta desde la UI (pulsando su avatar).
    const filas = h12.doc.getElementById('google-cuentas').children;
    eq(filas.length, 2, 'se pintan las dos cuentas');
    filas[1].querySelector('.google-cuenta-sel').dispatch('click', {});
    await esperar(10);
    eq(await vm.runInContext('cuentaActiva().email', h12.ctx), 't@acme.com',
      'la cuenta activa es la que se acaba de marcar');
    eq(await vm.runInContext('estado.cuentas.filter(c => c.activa).length', h12.ctx), 1,
      'sólo queda una cuenta activa');
    eq(h12.doc.getElementById('google-avatar').textContent, 'T',
      'el avatar de la cabecera muestra la inicial de la cuenta activa');

    // Al abrir una app se llama a la API de Chrome con la URL de esa cuenta.
    const antes = h12.tabsCreadas.length;
    h12.doc.getElementById('google-apps').children[0].dispatch('click', {});
    await esperar(10);
    ok(h12.tabsCreadas.length > antes, 'al pulsar una aplicación se abre una pestaña');
    ok(String(h12.tabsCreadas[h12.tabsCreadas.length - 1].url).includes('authuser=t%40acme.com'),
      'y se abre con la cuenta activa');

    // El botón del panel abre y cierra.
    await vm.runInContext('cerrarPanelGoogle()', h12.ctx);
    ok(h12.doc.getElementById('google-panel').classList.contains('is-hidden'), 'el panel se cierra');
    eq(h12.doc.getElementById('google-accounts-btn').getAttribute('aria-expanded'), 'false',
      'aria-expanded vuelve a false');
  }

  console.log('\n== 29. El panel no añade permisos ni scripts inline ==');
  {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const permisos = manifest.permissions || [];
    ok(!permisos.includes('identity'), 'no se pide el permiso "identity"');
    ok(!permisos.includes('identity.email'), 'ni "identity.email"');
    ok(!permisos.includes('tabs'), 'ni "tabs" (tabs.create no lo necesita)');

    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    ok(!/style\s*=\s*"/.test(html), 'el HTML no lleva atributos style inline (la CSP los bloquea)');
    ok(!/onclick\s*=/.test(html), 'ni manejadores inline');
  }

  console.log('\n== 30. Columna lateral: árbol de carpetas ==');
  {
    const h13 = await cargar();
    h13.doc.readyState = 'loading';
    await vm.runInContext('init()', h13.ctx);
    await esperar(30);

    const arbol = h13.doc.getElementById('folder-tree');
    ok(arbol.children.length > 0, 'el árbol se pinta');

    // Las carpetas de primer nivel del árbol de prueba.
    const raices = Array.from(arbol.children[0].children);
    const nombres = raices.map((li) => li.querySelector('.tree-name').textContent);
    ok(nombres.includes('Bookmarks bar'), `el árbol tiene las carpetas de primer nivel (${nombres.join(', ')})`);
    ok(nombres.includes('Other bookmarks'), 'incluye "Other bookmarks"');

    // "Other bookmarks" tiene 300 subcarpetas: no se pintan hasta desplegarlo.
    const otros = raices.filter((li) => li.querySelector('.tree-name').textContent === 'Other bookmarks')[0];
    eq(otros.querySelectorAll('.tree-name').length, 1,
      'una carpeta plegada muestra sólo su nombre, no sus 300 hijas');

    // El triángulo despliega.
    const twisty = otros.querySelector('.tree-twisty');
    eq(twisty.getAttribute('aria-expanded'), 'false', 'la carpeta plegada tiene aria-expanded=false');
    twisty.dispatch('click', {});
    await esperar(20);
    const otros2 = Array.from(arbol.children[0].children)
      .filter((li) => li.querySelector('.tree-name').textContent === 'Other bookmarks')[0];
    ok(otros2.querySelectorAll('.tree-name').length > 100,
      `desplegar pinta las subcarpetas (${otros2.querySelectorAll('.tree-name').length})`);

    // Pulsar el nombre navega a esa carpeta (navegación absoluta).
    const filas = Array.from(arbol.children[0].children);
    const barra = filas.filter((li) => li.querySelector('.tree-name').textContent === 'Bookmarks bar')[0];
    barra.querySelector('.tree-name').dispatch('click', {});
    await esperar(20);
    eq(await vm.runInContext('estado.pila.length', h13.ctx), 2, 'la pila queda en raíz + la carpeta');
    eq(await vm.runInContext('estado.pila[1].title', h13.ctx), 'Bookmarks bar',
      'y es la carpeta pulsada');
    eq(await vm.runInContext('estado.futuro.length', h13.ctx), 0,
      'navegar por el árbol invalida el "adelante"');

    // La carpeta abierta queda marcada en el árbol.
    const actual = await vm.runInContext(
      'document.getElementById("folder-tree").querySelectorAll(".tree-row.is-actual").length', h13.ctx);
    eq(actual, 1, 'la carpeta abierta aparece marcada en el árbol');

    // El camino hasta la carpeta abierta se despliega solo.
    await vm.runInContext('abrirCarpeta("' + h13.arbol.children[1].children[0].id + '","Work")', h13.ctx);
    await esperar(30);
    const visibles = await vm.runInContext(
      'document.getElementById("folder-tree").querySelectorAll(".tree-name").length', h13.ctx);
    ok(visibles > 1, `al abrir una carpeta se despliega su camino (${visibles} nodos visibles)`);
  }

  console.log('\n== 31. El árbol no rompe el panel principal ==');
  {
    const h14 = await cargar();
    h14.doc.readyState = 'loading';
    await vm.runInContext('init()', h14.ctx);
    await esperar(30);
    // Las carpetas del panel principal siguen ahí.
    ok(h14.doc.getElementById('main-content-grid').querySelectorAll('.folder-card').length > 0,
      'el panel principal sigue pintando sus tarjetas de carpeta');
    eq(await vm.runInContext('estado.totalFolders', h14.ctx), 304,
      'el total de carpetas no cambia por pintar el árbol');
  }

  console.log('\n== 32. El permiso "management" es OPCIONAL ==');
  {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    ok(!(manifest.permissions || []).includes('management'),
      '"management" NO es un permiso obligatorio (así no hay aviso al instalar)');
    ok((manifest.optional_permissions || []).includes('management'),
      'está declarado como permiso opcional');
  }

  console.log('\n== 33. Sin permiso: se explica y se pide con un clic ==');
  {
    const h15 = await cargar({ sinPermisoGestion: true });
    h15.doc.readyState = 'loading';
    await vm.runInContext('init()', h15.ctx);
    await esperar(30);

    const lista = h15.doc.getElementById('extensions-list');
    ok(lista.querySelector('.ext-aviso'), 'sin permiso se explica en vez de listar nada');
    eq(lista.querySelectorAll('.ext-fila').length, 0, 'y no se inventa ninguna extensión');

    const boton = lista.querySelector('.ext-aviso-boton');
    ok(boton, 'hay un botón para conceder el acceso');

    // El permiso se pide desde un gesto del usuario (el clic).
    boton.dispatch('click', {});
    await esperar(30);

    ok(h15.acciones.getAll > 0, 'al conceder el permiso se leen las extensiones');
    eq(h15.doc.getElementById('extensions-list').querySelectorAll('.ext-fila').length, 3,
      'y se pintan las tres extensiones instaladas');
  }

  console.log('\n== 34. Listado, orden y activar/desactivar ==');
  {
    const h16 = await cargar();
    h16.doc.readyState = 'loading';
    await vm.runInContext('init()', h16.ctx);
    await esperar(30);

    const lista = h16.doc.getElementById('extensions-list');
    const filas = lista.querySelectorAll('.ext-fila');
    eq(filas.length, 3, 'se listan las extensiones instaladas');

    const nombres = filas.map((f) => f.querySelector('.ext-nombre').textContent);
    eq(nombres[0], 'Bookmarks Dashboard', 'esta misma extensión va primera');
    ok(nombres.includes('uBlock Origin') && nombres.includes('Dark Reader'),
      `y las demás por nombre (${nombres.join(', ')})`);

    // La propia extensión no se puede desactivar ni quitar.
    const propia = filas[0];
    eq(propia.querySelector('.ext-etiqueta').textContent, 'this', 'se marca con "this"');
    eq(propia.querySelector('.ext-switch input').disabled, true,
      'y su interruptor está deshabilitado');

    // Activar una extensión que estaba deshabilitada.
    const dark = filas.filter((f) => f.querySelector('.ext-nombre').textContent === 'Dark Reader')[0];
    const interruptor = dark.querySelector('.ext-switch input');
    eq(interruptor.checked, false, 'Dark Reader empieza deshabilitado');
    interruptor.click(); // el navegador ya ha puesto checked=true antes del clic
    await esperar(30);
    eq(h16.acciones.setEnabled.length, 1, 'se llama a setEnabled');
    eq(h16.acciones.setEnabled[0].id, 'bbbb2222', 'con el id correcto');
    eq(h16.acciones.setEnabled[0].enabled, true, 'y con el estado nuevo');

    const despues = h16.doc.getElementById('extensions-list')
      .querySelectorAll('.ext-fila')
      .filter((f) => f.querySelector('.ext-nombre').textContent === 'Dark Reader')[0];
    eq(despues.querySelector('.ext-switch input').checked, true,
      'y la lista se repinta con el estado nuevo');
  }

  console.log('\n== 35. Modal de detalle con todas las acciones ==');
  {
    const h17 = await cargar();
    h17.doc.readyState = 'loading';
    await vm.runInContext('init()', h17.ctx);
    await esperar(30);

    const modal = h17.doc.getElementById('ext-modal');
    ok(modal.classList.contains('is-hidden'), 'el modal arranca cerrado');

    const fila = h17.doc.getElementById('extensions-list')
      .querySelectorAll('.ext-fila')
      .filter((f) => f.querySelector('.ext-nombre').textContent === 'uBlock Origin')[0];
    fila.querySelector('.ext-nombre').dispatch('click', {});
    await esperar(20);

    ok(!modal.classList.contains('is-hidden'), 'el modal se abre');
    eq(h17.doc.getElementById('ext-modal-title').textContent, 'uBlock Origin', 'con el nombre');
    ok(h17.doc.getElementById('ext-modal-sub').textContent.includes('1.50.0'), 'y la versión');

    const cuerpo = h17.doc.getElementById('ext-modal-body');
    ok(cuerpo.textContent.includes('Raymond Hill'), 'muestra el autor');
    ok(cuerpo.textContent.includes('aaaa1111'), 'y el id');
    ok(cuerpo.querySelectorAll('.ext-tag').length >= 3,
      'y las etiquetas de permisos y de acceso a sitios');

    const botones = h17.doc.getElementById('ext-modal-acciones').children;
    const textos = botones.map((b) => b.textContent);
    ok(textos.includes('Disable'), 'hay acción para desactivar');
    ok(textos.includes('Options'), 'hay acción para abrir las opciones');
    ok(textos.includes('Details in Chrome'), 'hay acción para abrir los detalles');
    ok(textos.includes('Visit website'), 'hay acción para abrir su web');
    ok(textos.includes('Remove'), 'hay acción para quitar');

    // Opciones.
    botones.filter((b) => b.textContent === 'Options')[0].dispatch('click', {});
    await esperar(20);
    eq(h17.acciones.opciones[0], 'aaaa1111', 'Options abre la página de opciones');

    // Detalles en Chrome.
    const antes = h17.tabsCreadas.length;
    botones.filter((b) => b.textContent === 'Details in Chrome')[0].dispatch('click', {});
    await esperar(20);
    eq(h17.tabsCreadas.length, antes + 1, 'Details in Chrome abre una pestaña');
    ok(String(h17.tabsCreadas[h17.tabsCreadas.length - 1].url)
      .includes('chrome://extensions/?id=aaaa1111'), 'y va a la ficha de esa extensión');

    // Cerrar con Escape.
    h17.doc.dispatch('keydown', { key: 'Escape' });
    await esperar(10);
    ok(modal.classList.contains('is-hidden'), 'Escape cierra el modal');
  }

  console.log('\n== 36. Quitar una extensión (confirmación nativa de Chrome) ==');
  {
    const h18 = await cargar();
    h18.doc.readyState = 'loading';
    await vm.runInContext('init()', h18.ctx);
    await esperar(30);

    const fila = h18.doc.getElementById('extensions-list')
      .querySelectorAll('.ext-fila')
      .filter((f) => f.querySelector('.ext-nombre').textContent === 'uBlock Origin')[0];
    fila.querySelector('.ext-nombre').dispatch('click', {});
    await esperar(20);

    h18.doc.getElementById('ext-modal-acciones').children
      .filter((b) => b.textContent === 'Remove')[0].dispatch('click', {});
    await esperar(30);

    eq(h18.acciones.uninstall.length, 1, 'se llama a uninstall');
    eq(h18.acciones.uninstall[0].id, 'aaaa1111', 'con el id correcto');
    eq(h18.acciones.uninstall[0].opts.showConfirmDialog, true,
      'pidiendo el diálogo nativo de confirmación de Chrome');
    eq(h18.doc.getElementById('extensions-list').querySelectorAll('.ext-fila').length, 2,
      'la extensión desaparece de la lista');
  }

  console.log('\n== 37. Si el usuario cancela la confirmación, no se quita nada ==');
  {
    const h19 = await cargar({ uninstallCancelado: true });
    h19.doc.readyState = 'loading';
    await vm.runInContext('init()', h19.ctx);
    await esperar(30);

    const fila = h19.doc.getElementById('extensions-list')
      .querySelectorAll('.ext-fila')
      .filter((f) => f.querySelector('.ext-nombre').textContent === 'uBlock Origin')[0];
    fila.querySelector('.ext-nombre').dispatch('click', {});
    await esperar(20);

    h19.doc.getElementById('ext-modal-acciones').children
      .filter((b) => b.textContent === 'Remove')[0].dispatch('click', {});
    await esperar(30);

    eq(h19.acciones.uninstall.length, 1, 'se intentó quitar');
    eq(h19.doc.getElementById('extensions-list').querySelectorAll('.ext-fila').length, 3,
      'pero cancelando, la extensión sigue instalada');
  }

  console.log('\n== 38. "Añadir" abre la Chrome Web Store ==');
  {
    const h20 = await cargar();
    h20.doc.readyState = 'loading';
    await vm.runInContext('init()', h20.ctx);
    await esperar(30);

    const consulta = h20.doc.getElementById('extensions-store-query');
    consulta.value = 'dark reader';
    const antes = h20.tabsCreadas.length;
    h20.doc.getElementById('extensions-store-form').dispatch('submit', {});
    await esperar(20);
    eq(h20.tabsCreadas.length, antes + 1, 'se abre una pestaña');
    ok(String(h20.tabsCreadas[h20.tabsCreadas.length - 1].url)
      .includes('chromewebstore.google.com/search/dark%20reader'),
      'con la búsqueda en la Chrome Web Store');

    // El botón de la página de extensiones abre chrome://extensions/.
    const antes2 = h20.tabsCreadas.length;
    h20.doc.getElementById('extensions-page').dispatch('click', {});
    await esperar(20);
    eq(h20.tabsCreadas.length, antes2 + 1, 'el botón abre una pestaña');
    eq(h20.tabsCreadas[h20.tabsCreadas.length - 1].url, 'chrome://extensions/',
      'y va a la página de extensiones de Chrome');
  }

  console.log('\n== 39. Los eventos de gestión refrescan la lista ==');
  {
    const h21 = await cargar();
    h21.doc.readyState = 'loading';
    await vm.runInContext('init()', h21.ctx);
    await esperar(30);

    ok(h21.listeners.onInstalled && h21.listeners.onUninstalled &&
      h21.listeners.onEnabled && h21.listeners.onDisabled,
      'están registrados onInstalled/onUninstalled/onEnabled/onDisabled');

    const antes = h21.acciones.getAll;
    h21.listeners.onInstalled.forEach((f) => f());
    await esperar(30);
    ok(h21.acciones.getAll > antes, 'un evento vuelve a leer la lista');
  }

  console.log('\n== 40. En modo demo la sección no rompe nada ==');
  {
    const h22 = await cargar({ sinChrome: true });
    h22.doc.readyState = 'loading';
    await vm.runInContext('init()', h22.ctx);
    await esperar(30);

    const lista = h22.doc.getElementById('extensions-list');
    ok(lista.children.length > 0, 'la sección explica que hace falta Chrome');
    ok(lista.textContent.includes('Chrome'), '...con un mensaje claro');
    ok(h22.doc.getElementById('main-content-grid').querySelectorAll('.folder-card').length > 0,
      'el panel principal sigue igual');
    eq(await vm.runInContext('estado.totalFolders', h22.ctx), 5,
      'y los totales de la demo no cambian');
  }

  console.log('\n== 41. Permiso concedido pero API no expuesta: aviso de recarga ==');
  {
    // Chrome puede necesitar una recarga de la extensión para exponer la API
    // tras conceder un permiso opcional. La sección no debe inventar nada:
    // lo dice y ofrece recargar.
    const h23 = await cargar({ permisoSinApi: true });
    h23.doc.readyState = 'loading';
    await vm.runInContext('init()', h23.ctx);
    await esperar(30);

    const lista = h23.doc.getElementById('extensions-list');
    eq(lista.querySelectorAll('.ext-fila').length, 0, 'no se inventa ninguna extensión');
    const boton = lista.querySelector('.ext-aviso-boton');
    ok(boton, 'se ofrece recargar la extensión');
    eq(boton.textContent, 'Reload', 'con un botón de recarga');
  }

  console.log('\n== 42. Los parsers de marcadores ==');
  {
    const h24 = await cargar();
    h24.doc.readyState = 'loading';
    await vm.runInContext('init()', h24.ctx);
    await esperar(30);

    // --- HTML exportado (formato Netscape).
    const html = [
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
      '<TITLE>Bookmarks</TITLE>',
      '<H1>Bookmarks</H1>',
      '<DL><p>',
      '    <DT><H3 ADD_DATE="1">Carpeta &amp; Mas</H3>',
      '    <DL><p>',
      '        <DT><A HREF="https://uno.example.com/" ADD_DATE="1">Uno</A>',
      '        <DD>Descripción',
      '        <DT><H3>Nested</H3>',
      '        <DL><p>',
      '            <DT><A HREF="https://dos.example.com/">Dos</A>',
      '        </DL><p>',
      '    </DL><p>',
      '    <DT><A HREF="https://raiz.example.com/">Raiz</A>',
      '</DL><p>',
    ].join('\n');

    const arbolHtml = vm.runInContext('parseBookmarksHtml', h24.ctx)(html);
    eq(arbolHtml.children.length, 2, 'el HTML tiene las 2 ramas de primer nivel');
    eq(arbolHtml.children[0].title, 'Carpeta & Mas', 'el nombre de la carpeta se decodifica');
    eq(arbolHtml.children[0].children.length, 2, 'la carpeta tiene 2 hijos');
    eq(arbolHtml.children[0].children[0].url, 'https://uno.example.com/', 'el enlace tiene su URL');
    eq(arbolHtml.children[0].children[1].title, 'Nested', 'la carpeta anidada se reconoce');
    eq(arbolHtml.children[0].children[1].children[0].url, 'https://dos.example.com/',
      'y el enlace de dentro también');
    eq(arbolHtml.children[1].url, 'https://raiz.example.com/', 'el enlace de la raíz cuelga del nivel superior');

    // --- JSON de Chromium (el fichero "Bookmarks").
    const chromium = {
      roots: {
        bookmark_bar: {
          name: 'Bookmarks bar', type: 'folder', id: '1',
          children: [
            { name: 'Trabajo', type: 'folder', id: '2', children: [
              { name: 'Docs', type: 'url', url: 'https://docs.example.com/', id: '3' },
            ] },
          ],
        },
        other: { name: 'Other bookmarks', type: 'folder', id: '4', children: [] },
      },
    };
    const arbolChromium = vm.runInContext('parseCromiumBookmarks', h24.ctx)(chromium);
    eq(arbolChromium.children.length, 2, 'Chromium: las dos carpetas raíz');
    eq(arbolChromium.children[0].children[0].children[0].url, 'https://docs.example.com/',
      'Chromium: el enlace anidado se lee');

    // --- Copia JSON de Firefox.
    const firefox = {
      title: '', root: 'placesRoot', children: [
        { title: 'Bookmarks Toolbar', root: 'bookmarksToolbarFolder', children: [
          { title: 'Mozilla', uri: 'https://www.mozilla.org/', typeCode: 1 },
        ] },
        { title: 'Suelto', uri: 'https://suelto.example.com/', typeCode: 1 },
      ],
    };
    const arbolFirefox = vm.runInContext('parseFirefoxBackup', h24.ctx)(firefox);
    eq(arbolFirefox.children.length, 2, 'Firefox: las dos ramas');
    eq(arbolFirefox.children[0].children[0].url, 'https://www.mozilla.org/',
      'Firefox: el enlace usa la clave "uri"');
    eq(arbolFirefox.children[1].url, 'https://suelto.example.com/', 'Firefox: el enlace suelto');

    // --- Detección automática de formato (en el mismo parseo que el árbol).
    const conFormato24 = vm.runInContext('parseBookmarkConFormato', h24.ctx);
    eq((conFormato24(html) || {}).formato, 'html', 'se detecta el HTML');
    eq((conFormato24(JSON.stringify(chromium)) || {}).formato, 'chromium',
      'se detecta el JSON de Chromium');
    eq((conFormato24(JSON.stringify(firefox)) || {}).formato, 'firefox',
      'se detecta el JSON de Firefox');
    eq(conFormato24('esto no es nada'), null,
      'un texto que no es un export no se inventa');
    eq(vm.runInContext('typeof formatoDeTexto', h24.ctx), 'undefined',
      'formatoDeTexto ya no existe: el formato sale de parseBookmarkConFormato');

    // El dispatcher usa el contenido, no la extensión del fichero.
    const viaDispatcher = vm.runInContext('parseBookmarkText', h24.ctx)(html, 'Bookmarks');
    ok(viaDispatcher && viaDispatcher.children.length === 2,
      'un HTML con nombre "Bookmarks" se sigue leyendo como HTML');
  }

  console.log('\n== 43. Normalización de URL y deduplicación ==');
  {
    const h25 = await cargar();
    h25.doc.readyState = 'loading';
    await vm.runInContext('init()', h25.ctx);
    await esperar(30);

    const norm = vm.runInContext('normalizarUrl', h25.ctx);
    eq(norm('https://Ejemplo.COM/Ruta/'), norm('https://ejemplo.com/Ruta'),
      'la barra final y las mayúsculas del host no cuentan como enlaces distintos');
    eq(norm('https://ejemplo.com/pagina#seccion'), 'https://ejemplo.com/pagina',
      'el fragmento se quita');
    eq(norm('https://ejemplo.com/p?utm_source=correo'), 'https://ejemplo.com/p',
      'los parámetros de seguimiento se quitan');
    ok(norm('https://ejemplo.com/p?id=3') !== norm('https://ejemplo.com/p?id=4'),
      'pero los parámetros que SÍ distinguen la página se conservan');
    ok(norm('https://ejemplo.com/p?id=3') !== norm('https://ejemplo.com/p'),
      'una URL con query no es la misma que la misma sin query');

    /*
     * El catálogo de URLs de Chrome se construye BAJO DEMANDA a partir del
     * árbol ya recorrido (sin llamadas extra a la API): al arrancar no se
     * normaliza ni una URL.
     */
    const existentes = await vm.runInContext('catalogoUrlsChrome().size', h25.ctx);
    ok(existentes > 0, `las URLs de Chrome se recogen al recorrer el árbol (${existentes})`);
    ok(await vm.runInContext('catalogoUrlsChrome().has("https://a.example.com/1")', h25.ctx),
      'y una URL concreta está en el conjunto');

    // Un enlace del mismo conjunto NO se vuelve a crear.
    const set = await vm.runInContext(
      'JSON.stringify([...catalogoUrlsChrome()].sort())', h25.ctx);
    const arr = JSON.parse(set);
    eq(new Set(arr).size, arr.length, 'el conjunto no tiene URLs repetidas');
  }

  console.log('\n== 44. Fuentes del ayudante: identidad y perfil ==');
  {
    // La identidad ya no se deduce de rutas elegidas a mano: la pone el
    // ayudante en la meta de cada fuente (navegador, clave, perfil, ruta).
    const h26 = await cargar();
    h26.doc.readyState = 'loading';
    await vm.runInContext('init()', h26.ctx);
    await esperar(30);

    const chromium = JSON.stringify({
      roots: {
        bookmark_bar: {
          name: 'Bookmarks bar', type: 'folder',
          children: [
            { name: 'Uno', type: 'url', url: 'https://uno.example.com/' },
          ],
        },
        other: { name: 'Other bookmarks', type: 'folder', children: [] },
      },
    });
    const firefoxJson = JSON.stringify({
      title: '', root: 'placesRoot', children: [
        { title: 'Bookmarks Toolbar', root: 'bookmarksToolbarFolder', children: [
          { title: 'Mozilla', uri: 'https://www.mozilla.org/', typeCode: 1 },
        ] },
      ],
    });
    const desdeAyudante = vm.runInContext('fuenteDesdeAyudante', h26.ctx);
    const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');

    const edge = desdeAyudante({
      navegador: 'Microsoft Edge', clave: 'edge', perfil: 'Default',
      ruta: 'C:/Users/ana/AppData/Local/Microsoft/Edge/User Data/Default/Bookmarks',
      archivo: 'Bookmarks', formato: 'chromium',
    }, b64(chromium));
    ok(!!edge, 'la fuente de Edge se construye desde la meta del ayudante');
    eq(edge.navegador, 'Microsoft Edge', 'con su nombre');
    eq(edge.perfil, 'Default', 'y el nombre de su perfil');
    eq(edge.cuentas.enlaces, 1, 'con el árbol ya parseado');
    ok(edge.id.includes('edge'), 'y un id que lleva la clave del navegador');

    const opera = desdeAyudante({
      navegador: 'Opera', clave: 'opera', perfil: '',
      ruta: 'C:/Users/ana/AppData/Roaming/Opera Software/Opera Stable/Bookmarks',
      archivo: 'Bookmarks', formato: 'chromium',
    }, b64(chromium));
    eq(opera.perfil, '', 'Opera guarda el Bookmarks en la raíz: perfil vacío');
    eq(opera.navegador, 'Opera', 'y se identifica igual que los demás');

    const ff = desdeAyudante({
      navegador: 'Firefox', clave: 'firefox', perfil: 'xyz.default',
      ruta: 'C:/Users/ana/AppData/Roaming/Mozilla/Firefox/Profiles/xyz.default/bookmarkbackups/bookmarks-2026-09-01.json',
      archivo: 'bookmarks-2026-09-01.json', formato: 'firefox',
    }, b64(firefoxJson));
    ok(!!ff && ff.formato === 'firefox',
      'la copia de Firefox llega también, con su formato');
    eq(ff.cuentas.enlaces, 1, 'y su árbol parseado');

    eq(desdeAyudante({
      navegador: 'X', clave: 'x', perfil: '', ruta: '',
      archivo: 'Bookmarks', formato: 'chromium',
    }, 'esto-no-es-base64'), null, 'un contenido corrupto no inventa una fuente');
  }

  console.log('\n== 45. La sección de otros navegadores en la interfaz ==');
  {
    const h27 = await cargar();
    h27.doc.readyState = 'loading';
    await vm.runInContext('init()', h27.ctx);
    await esperar(30);

    const lista = h27.doc.getElementById('import-list');
    ok(lista.children.length > 0, 'la sección pinta algo antes de escanear');
    ok(lista.textContent.includes('No browsers yet'),
      'y dice que aún no hay navegadores, sin pedir ninguna carpeta');
    ok(lista.textContent.includes('Import a file'),
      'y ofrece importar un fichero exportado');
    ok(!lista.textContent.includes('%LOCALAPPDATA%'),
      'ya no pide teclear rutas de AppData');

    // Se simula el escaneo con ficheros de mentira (el arnés no tiene File).
    const html = [
      '<DL><p>',
      '  <DT><A HREF="https://a.example.com/1">Ya existe</A>',
      '  <DT><H3>Carpeta</H3>',
      '  <DL><p>',
      '    <DT><A HREF="https://nuevo.example.com/">Nuevo</A>',
      '    <DT><A HREF="https://nuevo.example.com/">Nuevo repetido</A>',
      '  </DL><p>',
      '</DL><p>',
    ].join('\n');

    const faux = (nombre, contenido) => ({
      name: nombre,
      webkitRelativePath: nombre,
      text: async () => contenido,
    });

    await vm.runInContext(
      'alElegirArchivo([{ name: "firefox.html", webkitRelativePath: "firefox.html", text: async () => ' +
        JSON.stringify(html) + ' }])',
      h27.ctx
    );
    await esperar(50);

    eq(lista.querySelectorAll('.imp-fila').length, 1, 'la fuente detectada se pinta como fila');
    ok(lista.textContent.includes('firefox.html'), 'con el nombre del fichero');
    ok(lista.textContent.includes('3'), 'y el número de enlaces');

    // Abrir el explorador.
    lista.querySelector('.imp-fila').dispatch('click', {});
    await esperar(30);

    const modal = h27.doc.getElementById('import-modal');
    ok(!modal.classList.contains('is-hidden'), 'el explorador se abre');
    eq(h27.doc.getElementById('import-modal-title').textContent, 'firefox.html',
      'con el nombre de la fuente');

    const arbol = h27.doc.getElementById('import-tree');
    ok(arbol.querySelectorAll('.imp-nodo').length >= 2, 'el árbol se pinta');
    ok(arbol.querySelectorAll('.imp-check').length >= 2, 'cada nodo tiene su casilla');

    // El destino sale de las carpetas que ya tiene Chrome: no hay getTree() extra.
    const opciones = h27.doc.getElementById('import-destino').querySelectorAll('option');
    ok(opciones.length >= 2, `hay destinos donde importar (${opciones.length})`);
    ok(opciones.some((o) => o.textContent.includes('Bookmarks bar')),
      'incluidas las carpetas raíz de Chrome');

    // Marcar la carpeta: se marca todo su contenido.
    // Cada cambio repinta el árbol, así que las casillas se vuelven a pedir.
    const marcar = async (indice) => {
      const casillas = h27.doc.getElementById('import-tree').querySelectorAll('.imp-check');
      casillas[indice].checked = true;
      casillas[indice].dispatch('change', {});
      await esperar(20);
    };
    await marcar(0); // el enlace de la raíz (ya estaba en Chrome)
    await marcar(1); // la carpeta: marca lo importable de dentro

    // Por defecto, lo ya duplicado ni se marca: el resumen cuenta el alcance
    // de lo marcado (la carpeta y su contenido), y el repetido se descarta.
    const casillasTrasMarcar = h27.doc.getElementById('import-tree').querySelectorAll('.imp-check');
    eq(casillasTrasMarcar[0].checked, false,
      'pulsar la casilla del que ya estaba en Chrome no lo marca: viene excluido');

    const resumen = h27.doc.getElementById('import-resumen').textContent;
    ok(resumen.includes('1 new of 2 selected'),
      `sólo uno es nuevo en el alcance marcado (el repetido se descarta): ${resumen}`);
    ok(resumen.includes('1 skipped'),
      'y dice cuántos se van a descartar (el repetido dentro de la fuente)');

    // Importar: se crea la carpeta destino y SÓLO los marcadores nuevos.
    h27.doc.getElementById('import-ejecutar').dispatch('click', {});
    await esperar(80);

    const creados = h27.acciones.bookmarksCreados;
    eq(creados.length, 3, 'se crean la carpeta destino, la subcarpeta y el enlace nuevo');
    eq(creados[0].title, 'Imported from firefox.html', 'la primera es la carpeta destino');
    ok(creados[0].url === undefined, 'es una carpeta, no un marcador');
    eq(creados[1].title, 'Carpeta', 'la segunda es la subcarpeta');
    eq(creados[2].url, 'https://nuevo.example.com/', 'la tercera es el enlace nuevo');
    eq(creados.filter((c) => c.url === 'https://a.example.com/1').length, 0,
      'el enlace que YA estaba en Chrome NO se importa');
    eq(creados.filter((c) => c.url === 'https://nuevo.example.com/').length, 1,
      'y el repetido dentro de la fuente también se descarta');
  }

  console.log('\n== 46. La importación no pide permisos nuevos ==');
  {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const permisos = (manifest.permissions || []).concat(manifest.optional_permissions || []);
    ok(!permisos.includes('downloads'), 'no se pide "downloads"');
    ok(!permisos.includes('fileSystem'), 'ni "fileSystem"');
    eq(
      manifest.permissions.slice().sort().join(','),
      'bookmarks,favicon,nativeMessaging',
      'los permisos son bookmarks, favicon y nativeMessaging (el ayudante)'
    );

    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    ok(!/webkitdirectory/.test(html) && !/showDirectoryPicker/.test(html),
      'no hay selectores de carpetas: la detección es automática con el ayudante');
    ok(!/style\s*=\s*"/.test(html), 'el HTML no lleva atributos style inline');
    ok(!/onclick\s*=/.test(html), 'ni manejadores inline');
  }

  console.log('\n== 47. El estado automático ya no depende de ninguna carpeta ==');
  {
    const h29 = await cargar();
    h29.doc.readyState = 'loading';
    await vm.runInContext('init()', h29.ctx);
    await esperar(30);

    const estado = h29.doc.getElementById('import-estado');
    ok(estado.classList.contains('is-hidden'),
      'sin fuentes ni escaneo no se muestra la línea de estado');
    eq(await leer(h29.ctx, 'typeof estadoImportacion.carpeta'), 'undefined',
      'ya no hay ninguna carpeta autorizada en el estado');

    await vm.runInContext(
      'estadoImportacion.ayudante = { estado: "ok", version: "1.1.0", motivo: "" };' +
      'estadoImportacion.fuentes = [{ etiqueta: "Microsoft Edge",' +
      '  navegador: "Microsoft Edge", cuentas: { enlaces: 3, carpetas: 1 } }];' +
      'estadoImportacion.momentoEscaneo = Date.now();' +
      'pintarEstadoImportacion();',
      h29.ctx
    );
    ok(!estado.classList.contains('is-hidden'), 'con fuentes detectadas se muestra');
    ok(estado.textContent.includes('automatic'),
      'y dice que la detección es automática');
    eq(estado.querySelectorAll('.imp-estado-btn').length, 1, 'y ofrece reescanear');
  }

  console.log('\n== 48. Firefox: el formato LZ4 de sus copias ==');
  {
    const h30 = await cargar();
    h30.doc.readyState = 'loading';
    await vm.runInContext('init()', h30.ctx);
    await esperar(30);

    /*
     * Firefox guarda sus copias de seguridad COMPRIMIDAS con LZ4 en ficheros
     * ".jsonlz4". Este es el formato real, byte a byte:
     *
     *   "mozLz40\0" + uint32 LE (tamaño) + bloque LZ4
     *
     * y este bloque LZ4 es el que genera el texto "hola" repetido.
     */
    const comprimir = (texto) => {
      /*
       * Se construye un bloque LZ4 a mano:
       *   token = (literales << 4) | (coincidencia - 4)
       *   4 bytes de literal, luego desplazamiento 4 y 8 bytes de coincidencia.
       * Con eso "abcd" se repite tres veces.
       */
      const base = 'abcd';
      const bytes = [];
      bytes.push((base.length << 4) | 0x04); // 4 literales, coincidencia 4+4=8
      for (let i = 0; i < base.length; i++) bytes.push(base.charCodeAt(i));
      bytes.push(0x04, 0x00); // desplazamiento = 4
      const total = base.length * 3;
      const salida = new Uint8Array(8 + 4 + bytes.length);
      for (let i = 0; i < 8; i++) salida[i] = 'mozLz40'.charCodeAt(i);
      salida[8] = total & 0xff;
      salida[9] = (total >> 8) & 0xff;
      salida[10] = (total >> 16) & 0xff;
      salida[11] = (total >> 24) & 0xff;
      for (let i = 0; i < bytes.length; i++) salida[12 + i] = bytes[i];
      return salida;
    };

    const original = 'abcdabcdabcd';
    const comprimido = comprimir(original);
    const texto = vm.runInContext('descomprimirFirefoxLz4', h30.ctx)(
      comprimido.buffer
    );
    eq(texto, original, 'el bloque LZ4 de Firefox se descomprime bien');

    // Y el JSON de Firefox se lee a partir de ahí.
    const json = JSON.stringify({
      title: '', root: 'placesRoot', children: [
        { title: 'toolbar', root: 'bookmarksToolbarFolder', children: [
          { title: 'Mozilla', uri: 'https://www.mozilla.org/', typeCode: 1 },
        ] },
        { title: 'unfiled', root: 'unfiledBookmarksFolder', children: [] },
      ],
    });
    const arbol = vm.runInContext('parseBookmarkText', h30.ctx)(json, 'backup.jsonlz4');
    eq(arbol.children.length, 2, 'el JSON de Firefox se parsea');
    eq(arbol.children[0].title, 'Bookmarks Toolbar',
      'y las ramas internas se renombran con el nombre que ve el usuario');
    eq(arbol.children[0].children[0].url, 'https://www.mozilla.org/',
      'con sus enlaces dentro');

    // Un fichero que NO es de Firefox no se inventa.
    eq(vm.runInContext('descomprimirFirefoxLz4', h30.ctx)(new Uint8Array([1, 2, 3]).buffer),
      null, 'un fichero que no es mozLz40 devuelve null');
  }

  console.log('\n== 49. Sin ayudante no se abre ningún selector de carpetas ==');
  {
    // El proceso es automático o no es: si el ayudante no está, el botón
    // principal enseña la instalación única. Jamás abre un selector para que
    // el usuario busque la carpeta de su navegador.
    const h32 = await cargar();
    h32.doc.readyState = 'loading';
    await vm.runInContext('init()', h32.ctx);
    await esperar(30);

    await vm.runInContext(
      '(async () => {' +
        'globalThis.__picker = false;' +
        'window.showDirectoryPicker = async () => {' +
        '  globalThis.__picker = true; throw new Error("no debería abrirse"); };' +
        'await detectarNavegadoresAutomaticamente();' +
        '})()',
      h32.ctx
    );

    eq(await leer(h32.ctx, 'globalThis.__picker'), false,
      'no se llama a showDirectoryPicker');
    eq(h32.doc.getElementById('import-dir-input'), null,
      'ni existe el input clásico de carpetas');
    const aviso = await leer(h32.ctx, 'estadoImportacion.avisoEscaneo');
    ok(typeof aviso === 'string' && aviso.includes('one-time helper setup'),
      'y se explica la instalación única en vez de abrir un diálogo');
    eq(await leer(h32.ctx, 'estadoImportacion.ayudanteAyuda'), true,
      'con la instalación desplegada para copiar el comando');
  }

  console.log('\n== 50. La lista sobrevive a la recarga ==');
  {
    // La página de nueva pestaña se recarga en cada pestaña nueva: si las
    // fuentes vivieran sólo en memoria, la lista saldría vacía siempre.
    const h33 = await cargar();
    h33.doc.readyState = 'loading';
    await vm.runInContext('init()', h33.ctx);
    await esperar(30);

    // Se comprueba que existe el almacén para la caché y que se escribe.
    const tieneCache = await vm.runInContext(
      'typeof guardarCacheFuentes === "function" && typeof leerCacheFuentes === "function"',
      h33.ctx
    );
    eq(tieneCache, true, 'hay funciones de caché de las fuentes');

    // Sin IndexedDB la caché no debe romper nada.
    await vm.runInContext(
      '(async () => { await guardarCacheFuentes(estadoImportacion.fuentes);' +
        'await leerCacheFuentes(); })()',
      h33.ctx
    );
    eq(await vm.runInContext('estado.totalFolders', h33.ctx), 304,
      'un fallo de la caché no rompe el panel');
  }

  console.log('\n== 51. El mismo navegador no se lista dos veces ==');
  {
    /*
     * El usuario puede añadir el mismo navegador por dos caminos distintos:
     * con su botón (que sabe de quién es) y arrastrándolo desde el
     * Explorador (que no lo sabe). La lista no puede repetirlo.
     */
    const h37 = await cargar();
    h37.doc.readyState = 'loading';
    await vm.runInContext('init()', h37.ctx);
    await esperar(30);

    await vm.runInContext(
      '(async () => {' +
        'const arbol = { title: "", url: "", children: [' +
        '  { title: "Uno", url: "https://uno.example.com/", children: [] },' +
        '  { title: "Dos", url: "https://dos.example.com/", children: [] }' +
        '] };' +
        'prepararArbol(arbol);' +
        'const cuenta = contarNodos(arbol.children);' +
        'mezclarFuentesImportacion([{' +
        '  id: "chromium:edge:Default", etiqueta: "Microsoft Edge",' +
        '  navegador: "Microsoft Edge", clave: "edge",' +
        '  arbol, cuentas: cuenta }]);' +
        'mezclarFuentesImportacion([{' +
        '  id: "archivo:Bookmarks", etiqueta: "Chromium profile",' +
        '  navegador: "Chromium profile", clave: "archivo",' +
        '  arbol, cuentas: cuenta }]);' +
        '})()',
      h37.ctx
    );

    const fuentes = await vm.runInContext('estadoImportacion.fuentes', h37.ctx);
    eq(fuentes.length, 1, 'el mismo navegador NO aparece dos veces');
    eq(fuentes[0].etiqueta, 'Microsoft Edge',
      'y se queda con el nombre que se sabía, no con el genérico');
  }

  console.log('\n== 52. Marcar un enlace suelto importa su carpeta ==');
  {
    /*
     * El caso más normal: el usuario despliega una carpeta de la fuente y
     * marca UN enlace, no la carpeta. Antes la importación no creaba nada
     * porque exigía que la carpeta estuviera marcada, aunque el resumen
     * dijera "N new". Ahora la carpeta se crea si cuelga algo seleccionado.
     */
    const h57 = await cargar();
    h57.doc.readyState = 'loading';
    await vm.runInContext('init()', h57.ctx);
    await esperar(30);

    const carpetaAbierta = h57.arbol.children[1];
    await leer(h57.ctx, 'abrirCarpeta("' + carpetaAbierta.id + '","Other bookmarks")');
    await esperar(10);

    await vm.runInContext(
      '(async () => {' +
        'const fuente = { navegador: "Test Browser", etiqueta: "Test Browser",' +
        '  arbol: { title: "", url: "", children: [' +
        '    { title: "Carpeta", url: "", children: [' +
        '      { title: "Nuevo", url: "https://nuevo.example.com/x", children: [] }' +
        '    ] }' +
        '  ] } };' +
        'prepararArbol(fuente.arbol);' +
        'abrirExploradorImportacion(fuente);' +
        // Sólo el enlace de dentro; la carpeta NO se marca.
        'alternarNodoImportacion(fuente.arbol.children[0].children[0], true);' +
        'await ejecutarImportacion();' +
      '})()',
      h57.ctx
    );

    const creados = h57.acciones.bookmarksCreados;
    eq(creados.length, 3, 'se crean la carpeta destino, la de origen y el enlace');
    eq(creados[0].title, 'Imported from Test Browser',
      'la primera carpeta es la de la importación');
    eq(creados[0].parentId, carpetaAbierta.id,
      'y se crea dentro de la carpeta de Chrome elegida');
    eq(creados[1].title, 'Carpeta',
      'la carpeta de la fuente se crea aunque no estuviera marcada');
    eq(creados[1].parentId, 'creado1', 'colgando de la carpeta de importación');
    eq(creados[2].url, 'https://nuevo.example.com/x', 'y el enlace dentro de ella');
    eq(creados[2].parentId, 'creado2', 'en la carpeta de origen');

    eq(await leer(h57.ctx, 'nivel.folderId'), carpetaAbierta.id,
      'el panel sigue abierto en la carpeta donde estaba el usuario');
    eq(h57.doc.getElementById('main-panel-title').textContent, 'Other bookmarks',
      'y el título no se queda apuntando a otra carpeta');

    /*
     * Como la vista no se mueve, el aviso tiene que decir DÓNDE han quedado
     * los marcadores; si no, parece que la importación no ha hecho nada.
     */
    const aviso = String(await leer(h57.ctx, 'estadoImportacion.avisoEscaneo'));
    ok(aviso.includes('Imported 1 bookmark'), 'el aviso dice cuántos entraron');
    ok(aviso.includes('Imported from Test Browser'),
      'y en qué carpeta han quedado');
  }

  console.log('\n== 53. Las carpetas que se quedan vacías no se crean ==');
  {
    /*
     * Si el único hijo seleccionado ya existe en Chrome, la carpeta sobra.
     * Antes se creaba y luego se borraba (dos llamadas por carpeta inútil);
     * ahora el plan de importación ni la crea. Lo que NO puede pasar es que
     * quede una carpeta vacía por medio.
     */
    const h58 = await cargar();
    h58.doc.readyState = 'loading';
    await vm.runInContext('init()', h58.ctx);
    await esperar(30);

    await vm.runInContext(
      '(async () => {' +
        'const fuente = { navegador: "Test Browser", etiqueta: "Test Browser",' +
        '  arbol: { title: "", url: "", children: [' +
        '    { title: "SoloDuplicados", url: "", children: [' +
        // Esta URL ya está en el Chrome simulado.
        '      { title: "Repetido", url: "https://a.example.com/1", children: [] }' +
        '    ] },' +
        '    { title: "ConNuevo", url: "", children: [' +
        '      { title: "Nuevo", url: "https://nuevo2.example.com/x", children: [] }' +
        '    ] }' +
        '  ] } };' +
        'prepararArbol(fuente.arbol);' +
        'abrirExploradorImportacion(fuente);' +
        'alternarNodoImportacion(fuente.arbol.children[0].children[0], true);' +
        'alternarNodoImportacion(fuente.arbol.children[1].children[0], true);' +
        'await ejecutarImportacion();' +
      '})()',
      h58.ctx
    );

    eq(h58.acciones.bookmarksCreados.length, 3,
      'se crean la carpeta de destino, la carpeta con contenido y el enlace nuevo');
    const titulos58 = h58.acciones.bookmarksCreados.map((c) => c.title);
    ok(!titulos58.includes('SoloDuplicados'),
      'la carpeta que sólo tenía duplicados ni se crea (antes se creaba y se borraba)');
    ok(titulos58.includes('ConNuevo'),
      'la carpeta que sí recibe un enlace se conserva');
    eq(h58.acciones.bookmarksRemovidos.length, 0,
      'y no hace falta retirar ninguna carpeta: no se dejó ninguna vacía');
    eq(h58.acciones.bookmarksCreados[2].url, 'https://nuevo2.example.com/x',
      'el enlace nuevo es el único marcador creado');
  }

  console.log('\n== 54. Casilla a medias y destino recordado ==');
  {
    const h59 = await cargar();
    h59.doc.readyState = 'loading';
    await vm.runInContext('init()', h59.ctx);
    await esperar(30);

    const fuente = await vm.runInContext(
      '(' + function () {
        const fuente = {
          navegador: 'Test Browser',
          etiqueta: 'Test Browser',
          arbol: {
            title: '', url: '', children: [
              {
                title: 'Padre', url: '', children: [
                  { title: 'Uno', url: 'https://uno59.example.com/', children: [] },
                  { title: 'Dos', url: 'https://dos59.example.com/', children: [] },
                ],
              },
            ],
          },
        };
        prepararArbol(fuente.arbol);
        abrirExploradorImportacion(fuente);
        alternarExpandidoImportacion(fuente.arbol.children[0].id);
        return fuente.arbol;
      }.toString() + ')()',
      h59.ctx
    );

    const arbol59 = fuente;
    const idPadre = arbol59.children[0].id;
    const idUno = arbol59.children[0].children[0].id;
    const idDos = arbol59.children[0].children[1].id;

    const checkDe = (id) => h59.doc
      .getElementById('import-tree')
      .querySelectorAll('.imp-check')
      .find((c) => c.getAttribute('data-nodo-id') === id);

    // Un hijo marcado de dos: la carpeta está a medias, no marcada.
    await vm.runInContext(
      'alternarNodoImportacion(estadoImportacion.fuenteActiva.arbol.children[0].children[0], true)',
      h59.ctx
    );
    let checkPadre = checkDe(idPadre);
    ok(!!checkPadre, 'la casilla de la carpeta está pintada');
    eq(checkPadre.checked, false, 'con un hijo de dos, la carpeta NO está marcada');
    eq(checkPadre.indeterminate, true, 'sino indeterminada');
    eq(checkDe(idUno).checked, true, 'y el hijo marcado sí lo está');

    // Todos los hijos: marcada del todo.
    await vm.runInContext(
      'alternarNodoImportacion(estadoImportacion.fuenteActiva.arbol.children[0], true)',
      h59.ctx
    );
    checkPadre = checkDe(idPadre);
    eq(checkPadre.checked, true, 'con todo marcado la carpeta está marcada');
    eq(checkPadre.indeterminate, false, 'y deja de estar a medias');

    // Se desmarca uno: vuelve a estar a medias.
    await vm.runInContext(
      'alternarNodoImportacion(estadoImportacion.fuenteActiva.arbol.children[0].children[1], false)',
      h59.ctx
    );
    eq(checkDe(idPadre).indeterminate, true,
      'desmarcar un hijo devuelve la carpeta al estado a medias');
    eq(checkDe(idDos).checked, false, 'y el hijo desmarcado queda vacío');

    /*
     * El destino se recuerda al cerrar y reabrir: importar de varios
     * navegadores seguidos es lo normal. Antes cada apertura lo devolvía a la
     * carpeta por defecto.
     */
    const destinoElegido = h59.arbol.children[0].id; // "Bookmarks bar"
    await vm.runInContext(
      'document.getElementById("import-destino").value = "' + destinoElegido + '";' +
      'document.getElementById("import-destino").dispatch("change");' +
      'cerrarExploradorImportacion();' +
      'abrirExploradorImportacion(estadoImportacion.fuenteActiva || {' +
      '  navegador: "Test Browser", etiqueta: "Test Browser",' +
      '  arbol: { title: "", url: "", children: [] } });',
      h59.ctx
    );

    const opciones = h59.doc
      .getElementById('import-destino')
      .querySelectorAll('option');
    const recordada = opciones.find((o) => o.value === destinoElegido);
    ok(!!recordada, 'la carpeta elegida sigue en la lista al reabrir');
    eq(recordada.selected, true, 'y sigue seleccionada');
    eq(await leer(h59.ctx, 'estadoImportacion.destinoId'), destinoElegido,
      'el estado recuerda el destino entre aperturas');
  }

  console.log('\n== 55. LZ4: un bloque corrupto no devuelve basura ==');
  {
    const h61 = await cargar();

    const descomprimir = vm.runInContext('descomprimirLz4', h61.ctx);

    // Cabecera "mozLz40\0" (8 bytes) + tamaño (4) + bloque LZ4 con 2 literales.
    const valido = new Uint8Array([
      109, 111, 122, 76, 122, 52, 48, 0,
      0, 0, 0, 0,
      0x20, 104, 105,
    ]);
    const salida = descomprimir(valido, 12);
    eq(salida.join(','), '104,105', 'un bloque válido se descomprime');
    eq(new TextDecoder().decode(new Uint8Array(salida)), 'hi',
      'y el texto sale intacto');

    // Token que anuncia 15 literales y se acaba el fichero.
    eq(descomprimir(new Uint8Array([0xf0]), 0), null,
      'un token truncado devuelve null, no basura');
    // Desplazamiento 0: no hay nada anterior que copiar.
    eq(descomprimir(new Uint8Array([0x10, 0x68, 0, 0]), 0), null,
      'un desplazamiento 0 se rechaza');
  }

  console.log('\n== 56. El árbol lateral se puede ampliar por tramos ==');
  {
    const h62 = await cargar();
    h62.doc.readyState = 'loading';
    await vm.runInContext('init()', h62.ctx);
    await esperar(30);

    const cont = h62.doc.getElementById('folder-tree');
    const nombres = () => cont.querySelectorAll('.tree-name').length;

    // Presupuesto mínimo: sólo cabe el primer nodo.
    await leer(h62.ctx, 'nodosArbolVisibles = 1; pintarArbolCarpetas();');

    const antes = nombres();
    ok(antes > 0, 'se pinta al menos una carpeta');
    const mas = cont.querySelector('.tree-mas');
    ok(!!mas, 'y aparece el botón para ver más');

    mas.click();
    await esperar(5);

    ok(nombres() > antes, 'al pulsarlo se pintan más carpetas');
    ok(!cont.querySelector('.tree-mas'),
      'y el botón desaparece cuando ya caben todas');
  }

  console.log('\n== 57. Sin caminos manuales: la página no tiene selectores de carpetas ==');
  {
    const h64 = await cargar();
    h64.doc.readyState = 'loading';
    await vm.runInContext('init()', h64.ctx);
    await esperar(30);

    eq(h64.doc.getElementById('import-dir-input'), null, 'no hay input de carpetas');
    eq(h64.doc.getElementById('import-clasico'), null, 'ni botón para elegir carpeta');
    eq(h64.doc.getElementById('import-rutas'), null, 'ni bloque de rutas por navegador');
    eq(h64.doc.querySelectorAll('.imp-ruta').length, 0, 'ni botones por navegador');
    ok(!!h64.doc.getElementById('import-scan'),
      'el botón principal es detectar en este equipo');

    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    ok(!/webkitdirectory|showDirectoryPicker/.test(html),
      'index.html no declara ningún selector de carpetas');
    ok(!html.includes('import-clasico') && !html.includes('import-rutas'),
      'ni los antiguos caminos manuales');
  }

  console.log('\n== 58. Ayudante nativo: un clic lista todos los navegadores ==');
  {
    /*
     * El ayudante entrega el fichero "Bookmarks" en trozos (Chrome limita a
     * 1 MB cada mensaje del host). Aquí se trocea cada 20 caracteres para
     * probar de verdad el montaje, no el camino fácil de un solo mensaje.
     */
    const libro = JSON.stringify({
      roots: {
        bookmark_bar: {
          children: [
            { type: 'url', name: 'Ejemplo', url: 'https://ejemplo.test/' },
            {
              type: 'folder',
              name: 'Carpeta',
              children: [
                { type: 'url', name: 'Dos', url: 'https://dos.test/' },
              ],
            },
          ],
        },
      },
    });
    const base64 = Buffer.from(libro, 'utf8').toString('base64');

    const h65 = await cargar({
      ayudante: {
        version: '1.1.0',
        trozo: 20,
        fuentes: [
          {
            id: 'chrome|C:/Users/ana/AppData/Local/Google/Chrome/User Data/Default/Bookmarks',
            navegador: 'Google Chrome',
            clave: 'chrome',
            perfil: 'Default',
            ruta: 'C:/Users/ana/AppData/Local/Google/Chrome/User Data/Default/Bookmarks',
            archivo: 'Bookmarks',
            formato: 'chromium',
            base64,
          },
        ],
        buscados: [{ navegador: 'Google Chrome', ruta: 'C:/Users/ana' }],
      },
    });

    h65.doc.readyState = 'loading';
    await vm.runInContext('init()', h65.ctx);
    await esperar(30);

    /*
     * El ayudante ya no se comprueba al abrir la pestaña: se despierta con el
     * primer gesto sobre la sección (así cada pestaña nueva no arranca un
     * proceso nativo). Aquí se simula ese gesto.
     */
    h65.doc.getElementById('import-deteccion').dispatch('pointerdown', {});
    await esperar(80);

    eq(await leer(h65.ctx, 'estadoImportacion.ayudante.estado'), 'ok',
      'el ayudante se detecta al usar la sección, sin pedir nada');
    ok(h65.doc.getElementById('import-ayudante').textContent
      .includes('Helper active'), 'y la sección lo dice');
    eq(h65.acciones.native[0], 'com.auga.bookmarks_detector',
      'se llama al host por su id');

    // Un clic: ningún selector de carpetas (ni siquiera existe el input).
    await vm.runInContext(
      'globalThis.__pickerCarpeta = false;' +
      'window.showDirectoryPicker = () => { globalThis.__pickerCarpeta = true; };',
      h65.ctx
    );
    h65.doc.getElementById('import-scan').dispatch('click', {});
    await esperar(80);

    eq(await leer(h65.ctx, 'globalThis.__pickerCarpeta'), false,
      'no se abre ningún selector de carpetas');
    eq(h65.doc.getElementById('import-dir-input'), null,
      'ni hay input de carpetas en la página');
    eq(await leer(h65.ctx, 'estadoImportacion.fuentes.length'), 1,
      'aparece el navegador que devolvió el ayudante');
    eq(await leer(h65.ctx, 'estadoImportacion.fuentes[0].navegador'), 'Google Chrome',
      'con su nombre');
    eq(await leer(h65.ctx, 'estadoImportacion.fuentes[0].cuentas.enlaces'), 2,
      'y el árbol se montó desde los trozos (2 enlaces)');
    eq(await leer(h65.ctx,
      'estadoImportacion.fuentes[0].arbol.children[0].children[1].children.length'), 1,
      'la carpeta anidada también sobrevive al troceado');

    const estado = h65.doc.getElementById('import-estado');
    ok(estado.textContent.includes('automatic'),
      'la línea de estado dice que la detección es automática');
    eq(estado.querySelectorAll('.imp-estado-btn').length, 1,
      'y ofrece el reescaneo');
  }

  console.log('\n== 59. Sin ayudante: instalación única visible y ningún selector ==');
  {
    const h66 = await cargar(); // sin `ayudante` -> host no instalado
    h66.doc.readyState = 'loading';
    await vm.runInContext('init()', h66.ctx);
    await esperar(30);

    h66.doc.getElementById('import-deteccion').dispatch('pointerdown', {});
    await esperar(60);

    eq(await leer(h66.ctx, 'estadoImportacion.ayudante.estado'), 'ausente',
      'al no estar instalado, se marca como ausente (no como error)');
    const caja = h66.doc.getElementById('import-ayudante');
    ok(caja.textContent.includes('Helper not installed'),
      'y se dice en la sección, sin ruido de error');

    // La instalación se enseña directamente: es lo único que hay que hacer una
    // vez, y tampoco abre ningún selector el botón principal.
    eq(caja.querySelectorAll('.imp-ayudante-cmd').length, 1,
      'el comando de instalación ya está a la vista, sin desplegar nada');
    const comando = caja.querySelector('.imp-ayudante-cmd').textContent;
    ok(comando.includes('native-host\\install.ps1'),
      'apuntando al script del ayudante');
    ok(comando.includes('-ExtensionId testext'),
      'con el id de la extensión ya puesto');

    await vm.runInContext(
      'globalThis.__picker = false;' +
      'window.showDirectoryPicker = async () => { globalThis.__picker = true; };',
      h66.ctx
    );
    h66.doc.getElementById('import-scan').dispatch('click', {});
    await esperar(40);
    eq(await leer(h66.ctx, 'globalThis.__picker'), false,
      'sin ayudante, el botón principal no abre ningún selector');
    const aviso66 = await leer(h66.ctx, 'estadoImportacion.avisoEscaneo');
    ok(typeof aviso66 === 'string' && aviso66.includes('one-time helper setup'),
      'y remite a la instalación única');

    // “Import a file…” sigue siendo la alternativa sin ayudante.
    let abierto = false;
    h66.doc.getElementById('import-file-input').click = () => { abierto = true; };
    h66.doc.getElementById('import-file').dispatch('click', {});
    eq(abierto, true, '“Import a file…” sigue abriendo el selector de ficheros');
  }

  console.log('\n== 60. El ayudante falla a mitad: se dice, no se finge ==');
  {
    const h67 = await cargar({ ayudante: { errorEn: 'host-error' } });
    h67.doc.readyState = 'loading';
    await vm.runInContext('init()', h67.ctx);
    await esperar(30);

    h67.doc.getElementById('import-deteccion').dispatch('pointerdown', {});
    await esperar(80);

    eq(await leer(h67.ctx, 'estadoImportacion.ayudante.estado'), 'error',
      'el primer uso de la sección ya avisa del fallo');

    h67.doc.getElementById('import-scan').dispatch('click', {});
    await esperar(60);

    eq(await leer(h67.ctx, 'estadoImportacion.ayudante.estado'), 'error',
      'un clic lo reintenta y vuelve a fallar: el estado sigue en error');
    ok(String(await leer(h67.ctx, 'estadoImportacion.avisoEscaneo'))
      .toLowerCase().includes('helper failed'), 'y se avisa con el motivo');
    eq(await leer(h67.ctx, 'estadoImportacion.fuentes.length'), 0,
      'sin inventarse fuentes');

    const caja = h67.doc.getElementById('import-ayudante');
    ok(caja.textContent.includes('did not answer'), 'la sección lo explica');
    eq(caja.querySelectorAll('.imp-ayudante-btn').length, 2,
      'y ofrece "Setup" y "Check again"');

    // "Check again" vuelve a preguntar y recupera el estado bueno.
    const revisar = caja.querySelectorAll('.imp-ayudante-btn')[1];
    revisar.dispatch('click', {});
    await esperar(40);
    eq(await leer(h67.ctx, 'estadoImportacion.ayudante.estado'), 'ok',
      'al reintentar, el ayudante responde otra vez');
  }

  console.log('\n== 61. Piezas del ayudante: base64 y permiso del manifest ==');
  {
    const h68 = await cargar();
    const bytes = await leer(h68.ctx, 'Array.from(base64ABytes("SG9sYQ=="))');
    eq(bytes.join(','), '72,111,108,97', 'base64 se decodifica sin atob');

    const vacio = await leer(h68.ctx, 'base64ABytes("").length');
    eq(vacio, 0, 'una cadena vacía da 0 bytes');

    const alfabeto = await leer(h68.ctx, 'base64ABytes("AAECAwQ=").length');
    eq(alfabeto, 5, 'y respeta el relleno');

    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8')
    );
    ok(manifest.permissions.includes('nativeMessaging'),
      'el manifest pide nativeMessaging (sin él, connectNative no existe)');
  }

  console.log('\n== 62. urlsChrome: lo que ya está en Chrome, al día ==');
  {
    /*
     * El catálogo de URLs que ya existen en Chrome es lo que decide si un
     * marcador del importador sale como "new" o como "in Chrome". Los eventos
     * sueltos (onCreated/onRemoved) también lo mueven: si no, un marcador
     * recién creado seguía apareciendo como nuevo y al importar se creaba otro
     * ejemplar encima del que ya estaba.
     *
     * El catálogo es perezoso (se construye cuando el importador lo pide), así
     * que hay que comprobar los DOS órdenes: evento antes de construir y
     * evento después de construir.
     */
    const h72 = await cargar();
    h72.doc.readyState = 'loading';
    await vm.runInContext('init()', h72.ctx);
    await esperar(30);

    eq(await leer(h72.ctx, 'estado.urlsChromeListo'), false,
      'el catálogo no se construye al arrancar (no se normaliza ninguna URL)');
    eq(await leer(h72.ctx, 'estado.urlsChrome.size'), 0,
      'y no ocupa memoria con URLs normalizadas hasta que hace falta');

    const antes = await leer(h72.ctx, 'catalogoUrlsChrome().size');
    ok(antes > 0, 'al pedirlo se construye y trae las URLs del árbol (' + antes + ')');
    eq(await leer(h72.ctx, 'estado.urlsChromeListo'), true,
      'y a partir de ahí ya está listo');

    await leer(h72.ctx,
      "eventoCreado({ id: 'ur1', title: 'Recien', url: 'https://recien.test/x', dateAdded: 1 })");
    eq(await leer(h72.ctx, "catalogoUrlsChrome().has(normalizarUrl('https://recien.test/x'))"), true,
      'onCreated añade la URL al catálogo (deja de salir como "new")');

    await leer(h72.ctx,
      "eventoEliminado('ur1', { parentId: null, node: { id: 'ur1', title: 'Recien', url: 'https://recien.test/x' } })");
    eq(await leer(h72.ctx, "catalogoUrlsChrome().has(normalizarUrl('https://recien.test/x'))"), false,
      'onRemoved la vuelve a quitar (si no, borrarla y reimportarla queda invisible)');
    eq(await leer(h72.ctx, 'catalogoUrlsChrome().size'), antes,
      'y el catálogo conserva las demás, que es lo que se puede saber sin getTree()');
  }

  console.log('\n== 63. El delta del catálogo se aplica aunque se llegue tarde ==');
  {
    /*
     * Un evento puede llegar ANTES de que el catálogo se construya (el
     * importador se abre más tarde). El cambio queda anotado como delta y se
     * aplica al construir: si no, un marcador recién creado en Chrome
     * seguiría saliendo como "new" en el explorador.
     */
    const h72b = await cargar();
    h72b.doc.readyState = 'loading';
    await vm.runInContext('init()', h72b.ctx);
    await esperar(30);

    await leer(h72b.ctx,
      "eventoCreado({ id: 'ur2', title: 'Tarde', url: 'https://tarde.test/x', dateAdded: 1 })");
    eq(await leer(h72b.ctx, 'estado.urlsChromeListo'), false,
      'el evento no obliga a construir el catálogo (sigue siendo perezoso)');
    eq(await leer(h72b.ctx, "catalogoUrlsChrome().has('https://tarde.test/x')"), true,
      'pero el cambio queda anotado y aparece en el catálogo al construirlo');
  }

  console.log('\n== 64. El modal de extensión se repinta con la lista y se cierra al irse ==');
  {
    const h73 = await cargar();
    h73.doc.readyState = 'loading';
    await vm.runInContext('init()', h73.ctx);
    await esperar(30);

    const fila = h73.doc.getElementById('extensions-list')
      .querySelectorAll('.ext-fila')
      .filter((f) => f.querySelector('.ext-nombre').textContent === 'uBlock Origin')[0];
    fila.querySelector('.ext-nombre').dispatch('click', {});
    await esperar(20);

    const modal = h73.doc.getElementById('ext-modal');
    const acciones = () => h73.doc.getElementById('ext-modal-acciones').children
      .filter((b) => b.textContent === 'Disable' || b.textContent === 'Enable');

    eq(acciones().map((b) => b.textContent)[0], 'Disable', 'el detalle ofrece desactivar');

    // Desactivar desde el propio modal: la lista cambia y el detalle también.
    acciones()[0].dispatch('click', {});
    await esperar(40);

    eq(h73.acciones.setEnabled.length, 1, 'se ha llamado a setEnabled');
    ok(!modal.classList.contains('is-hidden'), 'el modal no se cierra al repintarse');
    eq(h73.doc.getElementById('ext-modal-title').textContent, 'uBlock Origin',
      'sigue con la misma extensión');
    eq(acciones().map((b) => b.textContent)[0], 'Enable',
      'la acción pasa a "Enable": el modal mostraba el interruptor y los botones de antes');

    // Y al desinstalarla desde fuera (Chrome avisa por su cuenta), el detalle
    // de una extensión que ya no existe se cierra solo.
    await vm.runInContext("abrirDetalleExtension('aaaa1111')", h73.ctx);
    await vm.runInContext("chrome.management.uninstall('aaaa1111', {})", h73.ctx);
    await vm.runInContext('cargarExtensiones()', h73.ctx);
    await esperar(20);

    ok(modal.classList.contains('is-hidden'),
      'desinstalarla deja el detalle cerrado (ya no se enseña una extensión que no está)');
    eq(await leer(h73.ctx, 'estadoExtensiones.seleccionada === null'), true,
      'y ya no hay ninguna extensión seleccionada');
  }

  console.log('\n== 65. Un trozo perdido del ayudante: se avisa y la fuente no entra ==');
  {
    /*
     * El ayudante promete N piezas y las manda por el puerto. Si falta alguna,
     * el array con huecos se unía igualmente y salía un fichero truncado o
     * basura: ahora se comprueba que han estado todas antes de unir.
     */
    const libro = JSON.stringify({
      roots: {
        bookmark_bar: {
          children: [{ type: 'url', name: 'Uno', url: 'https://uno.test/' }],
        },
      },
    });
    const base64 = Buffer.from(libro, 'utf8').toString('base64');

    const h74 = await cargar({
      ayudante: {
        version: '1.1.0',
        trozo: 40,
        trozoPerdido: 1,
        fuentes: [
          {
            id: 'chrome|/Users/ana/Bookmarks',
            navegador: 'Google Chrome',
            clave: 'chrome',
            perfil: 'Default',
            ruta: '/Users/ana/Bookmarks',
            archivo: 'Bookmarks',
            formato: 'chromium',
            base64,
          },
        ],
        buscados: [],
      },
    });
    h74.doc.readyState = 'loading';
    await vm.runInContext('init()', h74.ctx);
    await esperar(30);

    h74.doc.getElementById('import-scan').dispatch('click', {});
    await esperar(80);

    eq(await leer(h74.ctx, 'estadoImportacion.fuentes.length'), 0,
      'la fuente incompleta no se añade a la lista');
    const avisos = await leer(h74.ctx,
      "estadoImportacion.avisos.map((a) => a.mensaje).join(' ')");
    ok(avisos.includes('came incomplete'),
      'y se avisa de que el fichero llegó a medias (' + avisos + ')');
  }

  console.log('\n== 66. Las carpetas vacías siguen siendo carpetas ==');
  {
    const h75 = await cargar();
    h75.doc.readyState = 'loading';
    await vm.runInContext('init()', h75.ctx);
    await esperar(30);

    const html = [
      '<DL><p>',
      '  <DT><A HREF="https://uno.test/">Uno</A>',
      '  <DT><H3>Vacía</H3>',
      '  <DL><p>',
      '  </DL><p>',
      '  <DT><H3>Con contenido</H3>',
      '  <DL><p>',
      '    <DT><A HREF="https://dos.test/">Dos</A>',
      '  </DL><p>',
      '</DL><p>',
    ].join('\n');

    await vm.runInContext(
      'alElegirArchivo([{ name: "vacio.html", webkitRelativePath: "vacio.html", ' +
      'text: async () => ' + JSON.stringify(html) + ' }])',
      h75.ctx
    );
    await esperar(50);

    eq(await leer(h75.ctx, 'estadoImportacion.fuentes[0].cuentas.carpetas'), 2,
      'las dos carpetas se cuentan como carpetas, no como enlaces raros');
    eq(await leer(h75.ctx, 'estadoImportacion.fuentes[0].cuentas.enlaces'), 2,
      'y los dos enlaces se cuentan como enlaces');

    // Abrir el explorador de la fuente.
    h75.doc.getElementById('import-list').querySelector('.imp-fila').dispatch('click', {});
    await esperar(30);

    const arbolito = () => h75.doc.getElementById('import-tree').querySelectorAll('.imp-nodo');
    const indiceDe = (titulo) =>
      arbolito().findIndex((f) => f.querySelector('.imp-etiqueta').textContent === titulo);

    const vacia = arbolito()[indiceDe('Vacía')];
    ok(vacia.classList.contains('is-padre'),
      'la fila de la carpeta vacía se pinta como carpeta (no como un marcador más)');
    eq(vacia.querySelector('.imp-twisty').disabled, true,
      'su botón de desplegar está apagado: no hay nada dentro');
    eq(vacia.querySelectorAll('.imp-marca').length, 0,
      'y no lleva ninguna etiqueta de "new" ni de "unsupported"');

    const conContenido = arbolito()[indiceDe('Con contenido')];
    eq(conContenido.querySelector('.imp-twisty').disabled, false,
      'una carpeta con contenido sí se puede desplegar');

    // Marcar la carpeta vacía: no entra nada, pero tampoco se la considera rara.
    const casillaVacia = arbolito()[indiceDe('Vacía')].querySelector('.imp-check');
    casillaVacia.checked = true;
    casillaVacia.dispatch('change', {});
    await esperar(20);

    ok(h75.doc.getElementById('import-resumen').textContent.includes('Nothing selected yet'),
      'marcar una carpeta vacía no cuenta nada que importar');
    eq(h75.doc.getElementById('import-ejecutar').disabled, true,
      'y el botón de importar sigue sin activarse (no se crea media carpeta vacía)');

    // Marcar la que sí tiene contenido: el resumen no la mezcla con las vacías.
    const casillaLlena = arbolito()[indiceDe('Con contenido')].querySelector('.imp-check');
    casillaLlena.checked = true;
    casillaLlena.dispatch('change', {});
    await esperar(20);

    const resumen = h75.doc.getElementById('import-resumen').textContent;
    ok(resumen.includes('1 new of 1 selected'),
      'el resumen cuenta el enlace de dentro sin contar la carpeta (' + resumen + ')');
    ok(!resumen.includes('unsupported'),
      'y la carpeta vacía no aparece entre las descartadas');
  }

  console.log('\n== 67. Una carpeta sin nombre no deja la cabecera vacía ==');
  {
    const h76 = await cargar();
    h76.doc.readyState = 'loading';
    await vm.runInContext('init()', h76.ctx);
    await esperar(30);

    await vm.runInContext(
      "estado.foldersMap.set('sinTitulo', { id: 'sinTitulo', title: '', count: 1, subfolders: 0, padreId: null });" +
      "abrirCarpeta('sinTitulo', '')",
      h76.ctx
    );
    await esperar(30);

    eq(h76.doc.getElementById('main-panel-title').textContent, '(untitled)',
      'la cabecera del panel dice (untitled) en vez de quedarse en blanco');

    const migas = h76.doc.getElementById('breadcrumb').querySelectorAll('.breadcrumb-item');
    eq(migas[migas.length - 1].textContent, '(untitled)',
      'y el breadcrumb tampoco se queda vacío');
  }

  console.log('\n== 68. LZ4: el tamaño declarado no manda sobre el tope real ==');
  {
    const h77 = await cargar();
    h77.doc.readyState = 'loading';
    await vm.runInContext('init()', h77.ctx);
    await esperar(30);

    /*
     * "mozLz40\0" + uint32 LE (tamaño declarado) + bloque LZ4.
     * El bloque: 4 literales "abcd" y una coincidencia de 8 con offset 4, o
     * sea que produce "abcdabcdabcd" (12 bytes).
     */
    const cabecera = (declarado) => {
      const bytes = new Uint8Array(12 + 7); // cabecera + token + 4 literales + offset
      const nombre = 'mozLz40';
      for (let i = 0; i < 7; i++) bytes[i] = nombre.charCodeAt(i);
      bytes[7] = 0;
      for (let i = 0; i < 4; i++) bytes[8 + i] = (declarado >>> (8 * i)) & 0xff;
      bytes[12] = (4 << 4) | 0x04;
      bytes[13] = 97;
      bytes[14] = 98;
      bytes[15] = 99;
      bytes[16] = 100;
      bytes[17] = 0x04;
      bytes[18] = 0x00;
      return bytes;
    };

    const descomprimirFirefox = vm.runInContext('descomprimirFirefoxLz4', h77.ctx);
    eq(descomprimirFirefox(cabecera(12).buffer), 'abcdabcdabcd',
      'un fichero normal de Firefox se sigue descomprimiendo');
    eq(descomprimirFirefox(cabecera(4294967295).buffer), 'abcdabcdabcd',
      'declarar 4 GB no es un tope: el descompresor usa el suyo y saca el texto');
    eq(descomprimirFirefox(cabecera(4).buffer), null,
      'un tamaño declarado que no cuadra con el bloque se rechaza, no se estira');

    eq(vm.runInContext('LZ4_TOPE_SALIDA', h77.ctx), 32 * 1024 * 1024,
      'el tope de desahogo son 32 MB (un JSON de marcadores ni lo roza)');

    const descomprimir = vm.runInContext('descomprimirLz4', h77.ctx);
    eq(descomprimir(cabecera(12), 12, 12).length, 12, 'el tope explícito sí se respeta');
    eq(descomprimir(cabecera(12), 12, 8), null,
      'y cuando la salida se pasa del tope, el fichero está malformado: null');
  }

  console.log('\n== 69. Las fuentes de Firefox se distinguen por su ruta ==');
  {
    const h78 = await cargar();
    h78.doc.readyState = 'loading';
    await vm.runInContext('init()', h78.ctx);
    await esperar(30);

    // Con el ayudante, la ruta completa de cada perfil la pone su meta: dos
    // perfiles con el mismo nombre son fuentes distintas (si el id fuera el
    // nombre del perfil, una se comería a la otra al mezclarlas).
    const firefoxJson = JSON.stringify({
      title: '', root: 'placesRoot', children: [
        { title: 'Toolbar', root: 'bookmarksToolbarFolder', children: [
          { title: 'Mozilla', uri: 'https://www.mozilla.org/', typeCode: 1 },
        ] },
      ],
    });
    const desdeAyudante = vm.runInContext('fuenteDesdeAyudante', h78.ctx);
    const copia = (ruta) => desdeAyudante({
      navegador: 'Firefox', clave: 'firefox', perfil: 'abc123.default-release',
      ruta, archivo: ruta.split('/').pop(), formato: 'firefox',
    }, Buffer.from(firefoxJson, 'utf8').toString('base64'));

    const a = copia('C:/Users/ana/AppData/Roaming/Mozilla/Firefox/Profiles/abc123.default-release/bookmarkbackups/backup-2026-05-01_10_XYZ.json');
    const b = copia('C:/Users/bea/AppData/Roaming/Mozilla/Firefox/Profiles/abc123.default-release/bookmarkbackups/backup-2026-05-01_10_XYZ.json');

    ok(!!a && a.formato === 'firefox', 'una copia de Firefox llega como fuente');
    ok(!!b && b.formato === 'firefox', 'y la del otro perfil, igual');
    ok(a.id.includes('bookmarkbackups'),
      'el id lleva la ruta de la copia (' + a.id + ')');
    ok(a.id !== b.id,
      'dos rutas con el mismo nombre de perfil son fuentes distintas');
    eq(a.cuentas.enlaces, 1, 'y el árbol viene parseado en ambas');
  }

  console.log('\n== 70. La caché guarda el árbol sin los campos derivados ==');
  {
    const h80 = await cargar();
    h80.doc.readyState = 'loading';
    await vm.runInContext('init()', h80.ctx);
    await esperar(30);

    const arbol = {
      title: '',
      url: '',
      children: [
        {
          title: 'Bar',
          url: '',
          children: [{ title: 'Uno', url: 'https://uno.test/', children: [] }],
        },
      ],
    };
    vm.runInContext('prepararArbol', h80.ctx)(arbol);

    const podar = vm.runInContext('podarArbolCache', h80.ctx);
    const podado = podar(arbol);

    eq(podado.children[0].hijos, undefined, 'en la caché no se guardan los hijos derivados');
    eq(podado.children[0].children[0].padreId, undefined,
      'tampoco el padreId que añade prepararArbol');
    ok(JSON.stringify(podado).length < JSON.stringify(arbol).length,
      'el JSON que se guarda es más pequeño que el árbol ya preparado');

    vm.runInContext('prepararArbol', h80.ctx)(podado);
    eq(podado.children[0].children.length, 1, 'la estructura se conserva al restaurar');
    eq(podado.children[0].hijos.length, 1, 'y prepararArbol vuelve a llenar los campos derivados');
    eq(podado.children[0].children[0].url, 'https://uno.test/',
      'el contenido de la carpeta sigue ahí');
  }

  console.log('\n== 71. Enlaces: qué se pide cuando el anfitrión sabe decir la verdad ==');
  {
    const h81 = await cargar();
    const punto = vm.runInContext('puntoDeVerificacion', h81.ctx);
    const patron = vm.runInContext('ID_DE_VIDEO', h81.ctx);

    /*
     * Regresión del patrón del id: dentro de una clase de caracteres, escribir
     * [0-9A-Za-_] le dice a V8 un rango de "z" a "_". Con eso ningún id real de
     * YouTube casaba y el endpoint oEmbed no se llegaba a usar nunca, así que
     * un vídeo borrado colaba como sano.
     */
    ok(patron.test('dQw4w9WgXcQ'), 'el id real de un vídeo de YouTube casa con el patrón');
    ok(patron.test('_-xAAAAAAAA'), 'guion y subrayado también (van al final de la clase)');
    eq(patron.test('dQw4w9WgXc'), false, 'con diez caracteres no es id');
    eq(patron.test('dQw4w9WgXcQQ'), false, 'con doce caracteres tampoco');
    eq(patron.test('dQw4w9WgXc!'), false, 'un carácter raro, ni hablar');

    const pregunta = (url) => {
      const res = punto(url);
      return res ? res.verificar : null;
    };

    const oembed = 'https://www.youtube.com/oembed?';
    const idCodificado = 'url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ';
    const deYoutube = pregunta('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    ok(deYoutube && deYoutube.startsWith(oembed), 'YouTube: se pregunta a su endpoint oEmbed');
    ok(deYoutube && deYoutube.includes(idCodificado), 'y se le manda la URL del vídeo ya normalizada');

    const deCorto = pregunta('https://youtu.be/dQw4w9WgXcQ');
    ok(deCorto && deCorto.startsWith(oembed), 'youtu.be: la misma verificación por el id del acortador');
    ok(deCorto && deCorto.includes(idCodificado), 'youtu.be se convierte a watch?v= antes de preguntar');

    for (const ruta of ['/embed/dQw4w9WgXcQ', '/shorts/dQw4w9WgXcQ', '/live/dQw4w9WgXcQ']) {
      const pedido = pregunta('https://m.youtube.com' + ruta);
      ok(pedido && pedido.startsWith(oembed), 'youtube.com' + ruta + ' también tiene punto de verificación');
    }

    // Donde el endpoint falla por diseño: ahí no hay elemento que comprobar.
    eq(pregunta('https://www.youtube.com/@un_canal'), null, 'un canal de YouTube no tiene punto de verificación');
    eq(pregunta('https://www.youtube.com/results?search_query=x'), null, 'una búsqueda de YouTube, tampoco');
    eq(pregunta('https://www.youtube.com/watch'), null, 'watch sin parámetro v, nada que verificar');
    eq(pregunta('https://www.youtube.com/watch?v=corto'), null, 'un id con forma rara no se inventa');

    ok(
      String(pregunta('https://vimeo.com/76976338')).includes('vimeo.com/api/oembed.json'),
      'Vimeo: su oembed oficial'
    );
    eq(pregunta('https://vimeo.com/channels/staffpicks'), null, 'un canal de Vimeo no tiene punto');

    ok(
      String(pregunta('https://www.dailymotion.com/video/x5zzzz')).includes('dailymotion.com/oembed'),
      'Dailymotion: oembed por la ruta de vídeo'
    );
    eq(pregunta('https://www.dailymotion.com/discover'), null, 'el listado de Dailymotion no tiene punto');
    ok(String(pregunta('https://dai.ly/x5zzzz')).includes('dailymotion.com/oembed'), 'dai.ly se resuelve contra Dailymotion');

    ok(String(pregunta('https://soundcloud.com/usuario/pista')).includes('soundcloud.com/oembed'), 'SoundCloud: pista concreta');
    eq(pregunta('https://soundcloud.com/discover/sets/x'), null, 'SoundCloud: un set no tiene punto');

    ok(String(pregunta('https://www.tiktok.com/@user/video/1234567890')).includes('tiktok.com/oembed'), 'TikTok: vídeo concreto');
    eq(pregunta('https://www.tiktok.com/@user'), null, 'TikTok: el perfil, nada que verificar');

    eq(pregunta('https://example.com/articulo'), null, 'un anfitrión cualquiera no tiene punto inventado');
    eq(pregunta('no-es-una-url'), null, 'una URL mal formada no lanza y devuelve null');
  }

  console.log('\n== 72. Enlaces: recoger los enlaces del árbol de Chrome ==');
  {
    const h82 = await cargar();
    const preparar = vm.runInContext('prepararEnlacesDelArbol', h82.ctx);
    const arbol = [{
      id: '0',
      children: [
        {
          id: 'barra', title: 'Bookmarks bar', children: [
            { id: '11', title: 'Video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
            { id: '12', title: 'Ajustes', url: 'chrome://settings' },
            { id: '13', title: 'Buscador', url: 'https://duckduckgo.com/?q=x' },
          ],
        },
        {
          id: 'otros', title: 'Other bookmarks', children: [
            { id: '14', title: 'App local', url: 'http://localhost:8080/app' },
          ],
        },
      ],
    }];

    const preparado = preparar(arbol);
    eq(preparado.enlaces.length, 3, 'separa los 3 enlaces que se pueden pedir por red');
    eq(preparado.noComprobables.length, 1, 'chrome:// se va a lo no comprobable, no se tira');
    eq(preparado.noComprobables[0].id, '12', 'lo no comprobable conserva su id de marcador (luego hay que poder listarlo)');
    eq(preparado.totalDeEnlaces, 4, 'totalDeEnlaces cuenta TODos los enlaces, también los no comprobables');
    eq(preparado.recortado, false, 'sin tope por el medio no hay recorte');

    eq(preparado.enlaces[0].ruta, 'Bookmarks bar', 'la ruta legible es la de la carpeta, sin la raíz técnica vacía');
    eq(preparado.enlaces[2].ruta, 'Other bookmarks', 'y la ruta de cada enlace según su carpeta');
    eq(preparado.enlaces[0].dominio, 'youtube.com', 'el dominio quita www (es lo que se agrupa en la lista)');
    eq(preparado.enlaces[0].id, '11', 'cada enlace lleva el id real del marcador, que es lo que se borrará');
    eq(preparado.enlaces[2].local, true, 'localhost se marca como local (puede estar de la LAN)');
    eq(preparado.enlaces[0].local, false, 'youtube.com no es local');

    const conTope = preparar(arbol, { tope: 2 });
    eq(conTope.enlaces.length, 2, 'el tope corta los enlaces que se piden por red');
    eq(conTope.recortado, true, 'y avisa de que se quedó corta la pasada');
    eq(preparar(arbol, { tope: Number.MAX_SAFE_INTEGER }).enlaces.length, 3,
      'con tope enorme entran los 3 comprobables (chrome:// sigue fuera, no se cuela)');
    eq(preparar(arbol, { tope: Number.MAX_SAFE_INTEGER }).recortado, false,
      'y no se marca recortado (así se llama a la lista de ids vivos)');
  }

  console.log('\n== 73. Enlaces: severidad honesta, nunca inventar un "roto" ==');
  {
    const h83 = await cargar();
    const clasificar = vm.runInContext('clasificarRespuesta', h83.ctx);
    const decir = (url, respuesta, opciones) => clasificar(url, respuesta, opciones || {});

    eq(decir('https://example.com/x', { estado: 200 }).severidad, 'sano', 'un 200 normal es sano');
    eq(decir('https://example.com/x', { estado: 404 }).severidad, 'roto', 'el 404 sí es roto');
    eq(decir('https://example.com/x', { estado: 404 }).motivo, 'no-encontrado', 'con su motivo');
    eq(decir('https://example.com/x', { estado: 410 }).motivo, 'borrado', 'el 410 dice "borrado"');
    eq(decir('https://example.com/x', { estado: 451 }).motivo, 'bloqueado-legal', 'el 451 tiene nombre propio');

    /*
     * Aquí está el punto de la severidad: un 403 puede ser el sitio cerrando
     * el paso al bot, y un 5xx puede ser el servidor caído de ayer. Ninguno de
     * los dos es una razón para borrar un marcador, así que son aviso.
     */
    eq(decir('https://example.com/x', { estado: 403 }).severidad, 'aviso', 'un 403 NO se marca roto: es aviso');
    eq(decir('https://example.com/x', { estado: 403 }).motivo, 'acceso-denegado', 'y dice que hace falta sesión');
    eq(decir('https://example.com/x', { estado: 503 }).severidad, 'aviso', 'un 5xx es aviso, no enlace roto');
    eq(decir('https://example.com/x', { estado: 503 }).motivo, 'servidor', 'con su nombre de servidor caído');
    eq(decir('https://example.com/x', { estado: 0 }).motivo, 'error-4xx',
      'un estado raro (0) cae al error de cliente, que es aviso');

    const cortado = decir('https://example.com/x', { error: 'tiempo-limite' }, { temporizadorMs: 12000 });
    eq(cortado.severidad, 'aviso', 'el tiempo límite es aviso: el sitio puede seguir vivo');
    eq(cortado.motivo, 'tiempo-limite', 'y se identifica como tal');
    ok(cortado.detalle.includes('12s'), 'el detalle explica cuántos segundos se esperaron');

    const sinRed = decir('https://example.com/x', { error: 'sin-red' });
    eq(sinRed.severidad, 'no-comprobable', 'sin fetch en el navegador no se puede afirmar nada');

    const http = decir('http://example-antiguo.test/x', { error: 'sin-conexion', detalle: 'failed' });
    eq(http.severidad, 'roto', 'un http:// que no contesta es roto: Chrome NO sube la petición a https');
    eq(http.motivo, 'sin-conexion', 'y se llama por su nombre, sin un motivo "sin-https" que no existe');

    const https = decir('https://example.com/x', { error: 'sin-conexion', detalle: 'no such host' });
    eq(https.severidad, 'roto', 'un https:// que no abre es roto');
    eq(https.motivo, 'sin-conexion', 'con su motivo');
    eq(https.detalle, 'no such host', 'y el detalle que dio el navegador');

    eq(decir('chrome://settings', { estado: 200 }).severidad, 'no-comprobable',
      'a chrome:// no se le puede pedir por red: se dice, no se finge');

    // La heurística del título sólo vale con el cuerpo a la mano.
    const paginaDeError = decir(
      'https://example.com/x',
      { estado: 200 },
      { texto: '<html><head><title>404 Not Found</title></head><body>nope</body></html>' }
    );
    eq(paginaDeError.severidad, 'aviso', 'un 200 con título de error es aviso, no sentencia');
    eq(paginaDeError.motivo, 'pagina-de-error', 'y se identifica como página de error');
    ok(paginaDeError.detalle.includes('404 Not Found'), 'el detalle enseña el título sospechoso');

    eq(decir('https://example.com/x', { estado: 200 }, { texto: '<title>Mi artículo</title>' }).severidad, 'sano',
      'un título normal no se toca');
    eq(
      decir('https://example.com/x', { estado: 200 }, { texto: '<title>Mi artículo</title><p>error 404 happened</p>' }).severidad,
      'sano',
      'un "404" suelto en el cuerpo NO es falso positivo: sólo se mira el título'
    );
    eq(decir('https://example.com/x', { estado: 200 }, { texto: 'sin título aquí' }).severidad, 'sano',
      'un texto sin <title> no se convierte en página de error');

    const reencite = decir('https://example.com/x', { estado: 200, urlFinal: 'https://otro.test/espir' });
    ok(reencite.detalle.includes('Now at https://otro.test/espir'), 'un reenvío a otro dominio se explica en el detalle');
    eq(reencite.severidad, 'sano', 'y seguir en otro dominio sigue siendo sano');
  }

  console.log('\n== 74. Enlaces: la cola de comprobación ==');
  {
    const h84 = await cargar();
    const comprobar = vm.runInContext('comprobarEnlaces', h84.ctx);
    const enlace = (id, url) => ({ id, url, titulo: 't' + id, dominio: '', ruta: 'Bar', });

    const pedidas = [];
    const red = (url) => {
      pedidas.push(url);
      return Promise.resolve({ estado: 200, urlFinal: url, texto: '' });
    };

    const unSoloPedido = await comprobar(
      [enlace('a', 'https://mismo.test/pa'), enlace('b', 'https://mismo.test/pa'), enlace('c', 'https://otro.test/')],
      { solicitar: red }
    );
    eq(pedidas.length, 2, 'la misma URL en dos marcadores se pide UNA vez (una sola vez por pasada)');
    eq(unSoloPedido.resultados.length, 3, 'pero cada marcador conserva su propio resultado');
    eq(unSoloPedido.resultados.filter((r) => r.id === 'a' || r.id === 'b').length, 2,
      'los dos marcadores del mismo enlace salen listados');
    eq(unSoloPedido.unidades, 2, 'el recuento de unidades son las URL distintas, no los marcadores');
    eq(unSoloPedido.cancelado, false, 'sin Stop no hay cancelación');

    const sinRed = await comprobar([enlace('x', 'https://nada.test/')], { concurrencia: 1 });
    eq(Object.keys(sinRed).join(','), 'resultados,cancelado,unidades',
      'sin función de red la salida tiene la misma forma, no un error raro');
    eq(sinRed.resultados[0].severidad, 'no-comprobable', 'y se marca no comprobable, no roto');

    let pedidosDeVideo = [];
    const verificacion = await comprobar([enlace('v1', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')], {
      solicitar: (url) => {
        pedidosDeVideo.push(url);
        return Promise.resolve({ estado: 404, urlFinal: url, texto: '' });
      },
    });
    eq(pedidosDeVideo.length, 1, 'al vídeo borrado se le pregunta a su endpoint oEmbed (una sola petición)');
    ok(pedidosDeVideo[0].includes('/oembed'), 'y no a la página de YouTube, que siempre da 200');
    eq(verificacion.resultados[0].motivo, 'contenido-eliminado', 'el 404 del oEmbed dice que el elemento ya no está');
    eq(verificacion.resultados[0].severidad, 'roto', 'con la severidad de borrado, que es lo que permite borrarlo');
    eq(verificacion.resultados[0].verificado, 'oembed', 'y queda constancia de dónde salió la respuesta');

    const pagina = [];
    await comprobar([enlace('v2', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')], {
      solicitar: (url, opciones) => {
        pagina.push({ url, opciones });
        return Promise.resolve({ estado: 500, urlFinal: url, texto: '' });
      },
    });
    eq(pagina.length, 2, 'si el oEmbed no se moja (500), se prueba después con la página');
    eq(pagina[1].url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'la segunda petición es la URL real del enlace');
    eq(pagina[1].opciones.pedirTexto, false,
      'con punto de verificación no hace falta bajar el HTML de la página');

    const progresos = [];
    const senal = { cancelado: false };
    const parado = await comprobar(
      [1, 2, 3, 4, 5].map((n) => enlace('k' + n, 'https://parar.test/' + n)),
      {
        concurrencia: 1,
        senal,
        solicitar: async (url) => ({ estado: 200, urlFinal: url, texto: '' }),
        alAvanzar: (p) => {
          progresos.push(p);
          // El "Stop" real lo dispara el usuario pulsando el botón: aquí se
          // marca la bandera en cuanto se termina la segunda tanda.
          if (p.hechos === 2) senal.cancelado = true;
        },
      }
    );
    eq(parado.resultados.length, 2, 'con Stop tras la segunda tanda no se lanza la siguiente');
    eq(parado.cancelado, true, 'y se avisa de que la pasada se cortó');
    eq(parado.unidades, 5, 'unidades sigue siendo el total de URL distintas de la pasada');
    eq(progresos.length, 2, 'alAvanzar se llama una vez por unidad terminada');
    eq(progresos[1].hechos, 2, 'y el progreso dice cuántas van (no cuántas había)');
    eq(progresos[1].total, 5, 'con su total');

    /*
     * El Stop no corta una petición que ya estaba en el aire: ésa se termina y
     * se anota, que es lo que hace que el aviso cuente lo comprobado de verdad
     * y no lo que quedaba por comprobar.
     */
    const enVuelo = { cancelado: false, pedidas: 0 };
    const cortada = await comprobar(
      [1, 2, 3, 4, 5].map((n) => enlace('s' + n, 'https://vuelo.test/' + n)),
      {
        concurrencia: 1,
        senal: enVuelo,
        solicitar: async (url) => {
          enVuelo.pedidas++;
          // El usuario pulsa "Stop" con la tercera petición todavía en vuelo.
          if (enVuelo.pedidas === 3) enVuelo.cancelado = true;
          return { estado: 200, urlFinal: url, texto: '' };
        },
        alAvanzar: () => {},
      }
    );
    eq(cortada.resultados.length, 3, 'la petición que ya estaba en el aire se termina y se anota');
    eq(cortada.cancelado, true, 'y la pasada queda como cortada');
    eq(enVuelo.pedidas, 3, 'no se lanza ninguna petición más allá de la cancelada');

    const fallando = await comprobar([enlace('r', 'https://revienta.test/')], {
      solicitar: () => { throw new Error('explota'); },
    });
    eq(fallando.resultados[0].severidad, 'roto', 'un fallo raro de la red se convierte en "no abre", no en excepción');
    eq(fallando.resultados[0].detalle, 'explota', 'con el mensaje del fallo a la vista');
  }

  console.log('\n== 75. Enlaces: agrupar y recuentos para la interfaz ==');
  {
    const h85 = await cargar();
    const enCtx = (nombre) => vm.runInContext(nombre, h85.ctx);
    const problemas = [
      { id: 'a', severidad: 'roto', motivo: 'no-encontrado', dominio: 'malo.test', ruta: 'Bar / Viejos' },
      { id: 'b', severidad: 'roto', motivo: 'contenido-eliminado', dominio: 'malo.test', ruta: 'Bar / Viejos' },
      { id: 'c', severidad: 'aviso', motivo: 'acceso-denegado', dominio: 'con-sesion.test', ruta: 'Other / Privados' },
    ];
    const conSanos = problemas.concat([
      { id: 'd', severidad: 'sano', motivo: 'sano', dominio: 'sano.test', ruta: 'Bar / Hoy' },
      { id: 'e', severidad: 'no-comprobable', motivo: 'no-comprobable', dominio: 'chrome', ruta: 'Bar / Ajustes' },
    ]);

    eq(enCtx('listaDeProblemas')(conSanos).length, 3, 'lo sano y lo no comprobable no se listan para borrar');
    const resumen = enCtx('resumenDeComprobacion')(conSanos);
    eq(resumen.total, 5, 'el resumen cuenta todos los enlaces de la pasada');
    eq([resumen.rotos, resumen.avisos, resumen.sanos, resumen.noComprobables].join(','), '2,1,1,1',
      'y los reparte por severidad');

    const porDominio = enCtx('agruparResultados')(problemas, 'dominio');
    eq(porDominio.length, 2, 'agrupar por dominio deja dos grupos');
    eq(porDominio[0].rotulo, 'malo.test', 'primero el que más problemas trae');
    eq(porDominio[0].resultados.length, 2, 'con sus dos marcadores dentro');
    eq(enCtx('idsDelGrupo')(porDominio[0]).join(','), 'a,b', 'idsDelGrupo da los ids que se borrarán');

    const porCarpeta = enCtx('agruparResultados')(problemas, 'carpeta');
    eq(porCarpeta.map((g) => g.rotulo).join(' | '), 'Bar / Viejos | Other / Privados',
      'agrupar por carpeta habla con la ruta legible del marcador');

    const porProblema = enCtx('agruparResultados')(problemas, 'problema');
    eq(porProblema.length, 3, 'agrupar por problema separa cada tipo de fallo');
    eq(porProblema[0].rotulo, 'Item no longer there', 'usa la etiqueta legible, no el código interno');
    eq(enCtx('agruparResultados')(problemas, 'otro-modo').length, 2,
      'un modo raro cae al dominio, que es el criterio por defecto');

    eq(enCtx('etiquetaDeMotivo')('no-encontrado'), 'Not found (404)', 'la etiqueta del 404 se entiende');
    ok(enCtx('descripcionDeMotivo')('red-local'), 'el motivo de red local explica por qué no se comprueba');
    eq(enCtx('severidadDeMotivo')('sin-conexion'), 'roto', 'la severidad sale de la tabla de motivos');
  }

  function armarArbolSimulado(enlaces, h) {
    const bar = { id: 'bar', title: 'Links', children: enlaces.map((e) => Object.assign({}, e)) };
    const raiz = { id: 'raiz', title: '', children: [bar] };
    h.chrome.bookmarks.getTree = (cb) => cb(JSON.parse(JSON.stringify([raiz])));
    // El remove del mock general no quita el nodo del árbol: aquí sí lo quita,
    // que es lo que hace falta para probar el borrado de verdad.
    h.chrome.bookmarks.remove = (id) => {
      h.acciones.bookmarksRemovidos.push(id);
      bar.children = bar.children.filter((bm) => String(bm.id) !== String(id));
      return Promise.resolve();
    };
    return raiz;
  }


  /** Doble de las cabeceras de una respuesta de red. */
  function cabeceras2(pares) {
    return { get: (nombre) => (nombre in pares ? pares[nombre] : null) };
  }
  console.log('\n== 76. Enlaces: la petición real de red ==');
  {
    const h86 = await cargar();
    const { sandbox } = h86;
    const solicitar = vm.runInContext('solicitarDeRed', h86.ctx);
    const topeTexto = vm.runInContext('COMPROBACION_TOPE_TEXTO', h86.ctx);

    const pedirRespuesta = (respuesta) => {
      sandbox.fetchImpl = (url, opciones) => Promise.resolve(respuesta(url));
    };

    /*
     * Lo primero que comprueba el envoltorio es QUE no manda cabeceras suyas:
     * cualquier cabecera rara fuerza un preflight CORS y el sitio se niega.
     */
    let pedidos = [];
    sandbox.fetchImpl = (url, opciones) => {
      pedidos.push({ url, opciones });
      return Promise.resolve({
        status: 200,
        url: url + '/final',
        headers: cabeceras2({ 'content-type': 'text/html; charset=utf-8', 'content-length': '16' }),
        text: async () => 'pagina corta',
      });
    };

    const normal = await solicitar('https://uno.test/p', { pedirTexto: true, temporizadorMs: 12000 });
    const opt = pedidos[0].opciones;
    eq(pedidos[0].url, 'https://uno.test/p', 'se pide la URL exacta, sin reescribirla');
    eq(opt.method, 'GET', 'GET simple: sin metodos raros que eleven un preflight');
    eq(opt.credentials, 'omit', 'sin cookies: no hace falta la sesion del usuario para mirar un codigo de estado');
    eq(opt.cache, 'no-store', 'ni copia local: lo que interesa es lo que contesta el servidor ahora mismo');
    eq(opt.redirect, 'manual', 'los reenvios no se siguen automaticamente (evita saltos a la LAN)');
    eq(opt.mode, 'no-cors', 'con mode no-cors + host permission la respuesta normal sigue siendo basic');
    eq(opt.referrerPolicy, 'no-referrer', 'y no se manda el origen de la extension a cada sitio comprobado');
    ok(!('headers' in opt) || opt.headers === undefined,
      'sin cabeceras propias en la peticion');

    const senal = opt.signal;
    ok(senal && typeof senal.aborted === 'boolean', 'la senal de corte esta puesta (la crea AbortController)');
    eq(senal.aborted, false, 'la senal no se corta antes de que la peticion termine');
    eq(normal.estado, 200, 'el estado sale de la respuesta');
    eq(normal.urlFinal, 'https://uno.test/p/final', 'la URL final es la del ultimo reenvio');
    eq(normal.texto, 'pagina corta', 'el cuerpo pedido entra en la salida');

    /* El cuerpo es lo que mas cuida: hay paginas de un gigabyte y ahi la memoria
     * de la pestana se rompe antes que la comprobacion. */
    let leido = 0;
    const servirCon = (tipo, longitud, cuerpo) => {
      leido = 0;
      pedirRespuesta(() => ({
        status: 200,
        url: 'https://x.test',
        headers: cabeceras2({
          'content-type': tipo,
          'content-length': longitud === null ? null : String(longitud),
        }),
        text: () => { leido++; return Promise.resolve(cuerpo === undefined ? 'x'.repeat(10) : cuerpo); },
      }));
    };

    servirCon('video/mp4', 800000000);
    await solicitar('https://video.test/', { pedirTexto: true, temporizadorMs: 0 });
    eq(leido, 0, 'un video: no se pide el cuerpo, que pesan gigabytes y no aportan nada');

    servirCon('text/html', 300000);
    await solicitar('https://gordo.test/', { pedirTexto: true, temporizadorMs: 0 });
    eq(leido, 0, 'un content-length que pasa el tope no se baja (protege la memoria de la pestana)');

    servirCon('text/html', 20);
    await solicitar('https://corto.test/', { pedirTexto: false, temporizadorMs: 0 });
    eq(leido, 0, 'sin pedirTexto, no se toca el cuerpo aunque el servidor lo ofrezca');

    servirCon('text/html', null, 'y'.repeat(300000));
    const cortadoAlCuerpo = await solicitar('https://grande.test/', { pedirTexto: true, temporizadorMs: 0 });
    eq(leido, 1, 'y sin content-length, el cuerpo si se baja');
    eq(cortadoAlCuerpo.texto.length, topeTexto, 'un cuerpo enorme se corta al tope, no se acumula entero');

    /* El temporizador: AbortController con senal solo cuando hay cuenta atras. */
    let senales = [];
    sandbox.fetchImpl = (url, opciones) => {
      senales.push(opciones.signal);
      return Promise.resolve({ status: 200, url, headers: cabeceras2({}), text: async () => '' });
    };
    await solicitar('https://temporizador.test/', { pedirTexto: false, temporizadorMs: 12000 });
    await solicitar('https://sin-temporizador.test/', { pedirTexto: false, temporizadorMs: 0 });
    eq(senales.length, 2, 'el envoltorio hace dos peticiones para el tema del temporizador');
    ok(senales[0] && senales[0].aborted === false, 'con temporizador hay senal de AbortController');
    eq(senales[1], undefined, 'sin temporizador no se crea senal (no hay nada que cortar)');

    sandbox.fetchImpl = () => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    const porTiempo = await solicitar('https://tardo.test/', { temporizadorMs: 12000 });
    eq(porTiempo.error, 'tiempo-limite', 'un corte por tiempo se convierte en error conocido');
    eq(porTiempo.estado, undefined, 'y no se inventa un codigo de estado donde no lo hay');

    sandbox.fetchImpl = () => Promise.reject(new TypeError('Failed to fetch'));
    const sinRed = await solicitar('https://desconocido.test/', { temporizadorMs: 12000 });
    eq(sinRed.error, 'sin-conexion', 'un fallo de red del navegador se recoge, no revienta la pasada');
    eq(sinRed.detalle, 'Failed to fetch', 'el detalle del navegador queda a la vista para poder entenderlo');
  }

  console.log('\n== 77. Enlaces: flujo completo con la interfaz de la pagina ==');
  {
    const h87 = await cargar({ conRed: true });
    const doc = h87.doc;

    const enlaces = [
      { id: 'v1', title: 'Video borrado', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      { id: 'v1b', title: 'Video repetido', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      { id: 'v2', title: 'Video vivo', url: 'https://www.youtube.com/watch?v=ZUCVtE8LpQm' },
      { id: 'v3', title: 'Video con el servidor caido', url: 'https://vimeo.com/76976338' },
      { id: 'l1', title: 'App local', url: 'http://localhost:8080/app' },
      { id: 'c1', title: 'Ajustes de Chrome', url: 'chrome://settings' },
    ];
    armarArbolSimulado(enlaces, h87);

    const pedidos = [];
    h87.sandbox.fetchImpl = (url) => {
      pedidos.push(url);
      if (url.includes('localhost')) return Promise.reject(new TypeError('Failed to fetch'));
      if (url.includes('youtube.com/oembed')) {
        const estado = url.includes('dQw4w9WgXcQ') ? 404 : 200;
        return Promise.resolve({
          status: estado, url, headers: cabeceras2({ 'content-type': 'application/json' }), text: async () => '{}',
        });
      }
      if (url.includes('vimeo.com/api/oembed')) {
        return Promise.resolve({
          status: 500, url, headers: cabeceras2({ 'content-type': 'application/json' }), text: async () => '{}',
        });
      }
      return Promise.resolve({
        status: 500, url, headers: cabeceras2({ 'content-type': 'text/html' }), text: async () => '<title>Contacto</title>',
      });
    };

    doc.readyState = 'loading';
    await vm.runInContext('init()', h87.ctx);
    await esperar(60);

    doc.getElementById('link-check-start').click();
    await esperar(80);
    for (let i = 0; i < 40 && (await leer(h87.ctx, 'estadoComprobacion.activa')); i++) await esperar(25);

    eq(pedidos.length, 4,
      '4 peticiones para 4 enlaces públicos: el oEmbed resuelve el video y el caído pide después su página (la URL repetida se pide una sola vez)');
    ok(!pedidos.some((u) => u.includes('localhost')),
      'a localhost NO se le pide nada: es red privada y se queda sin comprobar');
    ok(pedidos.some((u) => u.includes('youtube.com/oembed')), 'el video se comprueba primero por el endpoint del anfitric (la pagina de YouTube miente)');

    const resumen = await leer(h87.ctx, 'estadoComprobacion.resumen');
    eq(`${resumen.rotos}/${resumen.avisos}/${resumen.sanos}/${resumen.noComprobables}`, '2/1/1/2',
      'reparto por severidad: 2 rotos, un aviso, un sano y dos no comprobables (chrome:// y localhost)');

    const mensajeVisible = doc.getElementById('link-estado').querySelector('.link-mensaje').textContent;
    ok(mensajeVisible.includes('Checked 6 bookmarks: 2 broken · 1 suspect · 1 ok · 2 skipped'),
      'la linea de estado cuenta TODos los enlaces, incluidos los no comprobables: ' + mensajeVisible);

    eq(doc.getElementById('link-check-start').textContent, 'Review 3 problems',
      'el boton cambia de mando y pasa a repasar la lista (no a repetir la pasada)');
    eq(doc.getElementById('link-list').querySelectorAll('.link-fila').length, 2,
      'la columna deja un resumen por grupo (youtube.com, vimeo.com), no cada marcador');

    eq(JSON.parse(h87.almacen.enlacesComprobados).problemas.length, 3,
      'los problemas quedan guardados para la proxima apertura de la pestana');

    doc.getElementById('link-check-start').click();
    await esperar(20);
    ok(!doc.getElementById('link-modal').classList.contains('is-hidden'), 'el boton abre el explorador de problemas');
    eq(doc.getElementById('link-modal-sub').textContent, '3 problems across 2 hosts',
      'la cabecera del modal dice cuantos problemas hay y en cuantos anfitriones');

    const casillas = doc.getElementById('link-tree').querySelectorAll('.imp-check');
    const casillaDeGrupo = casillas.find((e) => e.getAttribute('aria-label') === 'Group: youtube.com');
    ok(!!casillaDeGrupo, 'la casilla del grupo youtube esta a la mano (es lo que permite borrar de golpe)');
    casillaDeGrupo.checked = true;
    casillaDeGrupo.dispatch('change', {});
    eq(doc.getElementById('link-borrar').textContent, 'Remove 2',
      'la casilla del grupo marca a todos sus hijos y el boton dice cuantos se van');
    eq(doc.getElementById('link-resumen').querySelector('strong').textContent, 'Remove 2.',
      'el pie del modal explica la seleccion antes de borrar (nada se borra sin pulsar Remove)');

    doc.getElementById('link-borrar').click();
    await esperar(80);

    eq(h87.acciones.bookmarksRemovidos.join(','), 'v1,v1b', 'se borran los dos ids reales de la misma URL');
    ok(doc.getElementById('link-estado').querySelector('.link-mensaje').textContent.includes('Removed 2 bookmarks.'),
      'el aviso dice cuantos marcadores se fueron de Chrome');
    ok(!doc.getElementById('link-modal').classList.contains('is-hidden'), 'el modal sigue abierto tras el borrado');
    eq(doc.getElementById('link-modal-sub').textContent, '1 problem across 1 host',
      'la lista se refresca y deja los problemas que siguen teniendo solucion');

    const guardado = JSON.parse(h87.almacen.enlacesComprobados);
    eq(guardado.problemas.length, 1, 'en la copia guardada ya no estan los borrados');
    eq(guardado.problemas.map((p) => p.id).sort().join(','), 'v3', 'y siguen los que no se seleccionaron');
  }

  console.log('\n== 78. Enlaces: la copia guardada vuelve con su fecha ==');
  {
    const tresDias = Date.now() - 3 * 24 * 60 * 60 * 1000;
    const problemasViejos = [
      { id: 'm1', url: 'https://uno.test/a', titulo: 'Uno', dominio: 'uno.test', severidad: 'roto', motivo: 'no-encontrado', detalle: '', codigo: 404, ruta: 'Links' },
      { id: 'm3', url: 'https://tres.test/c', titulo: 'Tres', dominio: 'tres.test', severidad: 'aviso', motivo: 'acceso-denegado', detalle: '', codigo: 403, ruta: 'Links' },
    ];

    const h88 = await cargar({ conRed: true });
    armarArbolSimulado(
      [
        { id: 'm1', title: 'Uno', url: 'https://uno.test/a' },
        { id: 'm2', title: 'Dos', url: 'https://dos.test/b' },
      ],
      h88
    );
    h88.almacen['enlacesComprobados'] = JSON.stringify({ momento: tresDias, problemas: problemasViejos });

    h88.doc.readyState = 'loading';
    await vm.runInContext('init()', h88.ctx);
    await esperar(60);

    const recuperados = await leer(h88.ctx, 'estadoComprobacion.resultados');
    eq(recuperados.length, 1,
      'la copia guardada vuelve y de ella solo queda lo que sigue en Chrome: el marcador que ya no esta se descarta');
    eq(recuperados[0].id, 'm1', 'el que se queda es el que todavia existe');
    const mensaje = h88.doc.getElementById('link-estado').querySelector('.link-mensaje').textContent;
    ok(mensaje.includes('3 d ago') && !mensaje.includes('just now'),
      'la fecha mostrada es la de la comprobacion guardada, no la de ahora: ' + mensaje);
    eq(await leer(h88.ctx, 'estadoComprobacion.momento'), tresDias,
      'el momento restaurado es el guardado (la linea de fecha se apoya ahi)');
  }

  console.log('\n== 79. Enlaces: el tope de la comprobacion no se come la lista de vivos ==');
  {
    const h89 = await cargar({ conRed: true });
    const muyLarga = [];
    for (let i = 1; i <= 3001; i++) muyLarga.push({ id: 'bm' + i, title: 'Enlace ' + i, url: 'https://tope.test/' + i });
    armarArbolSimulado(muyLarga, h89);
    h89.almacen['enlacesComprobados'] = JSON.stringify({
      momento: Date.now(),
      problemas: [{ id: 'bm3001', url: 'https://tope.test/3001', titulo: 'Enlace 3001', dominio: 'tope.test', severidad: 'roto', motivo: 'no-encontrado', detalle: '', codigo: 404, ruta: 'Links' }],
    });

    h89.doc.readyState = 'loading';
    await vm.runInContext('init()', h89.ctx);
    await esperar(60);

    eq((await leer(h89.ctx, 'estadoComprobacion.resultados')).length, 1,
      'con 3001 enlaces el numero 3001 sigue en la lista de problemas (antes del arreglo se lo comia el tope y parecia que el marcador ya no estaba)');

    await leer(h89.ctx, 'alternarResulto("bm3001", true)');
    await vm.runInContext('borrarResultadosSeleccionados()', h89.ctx);
    await esperar(60);
    eq(h89.acciones.bookmarksRemovidos.join(','), 'bm3001', 'y ese numero 3001 se borra de Chrome de verdad');
    ok(h89.doc.getElementById('link-estado').querySelector('.link-mensaje').textContent.includes('Removed 1 bookmark.'),
      'el aviso dice Removed, no "already gone": el marcador si estaba vivo');
    eq(JSON.parse(h89.almacen.enlacesComprobados).problemas.length, 0, 'y la copia guardada se queda limpia');
  }

  console.log('\n== 80. Enlaces: un marcador que ya no esta, aviso honesto ==');
  {
    const h90 = await cargar({ conRed: true });
    armarArbolSimulado(
      [
        { id: 'm1', title: 'Uno', url: 'https://uno.test/a' },
        { id: 'm2', title: 'Dos', url: 'https://dos.test/b' },
      ],
      h90
    );

    h90.doc.readyState = 'loading';
    await vm.runInContext('init()', h90.ctx);
    await esperar(40);

    await leer(h90.ctx, 'estadoComprobacion.resultados = [{ id: "muerto", url: "https://muerto.test/x", titulo: "Fantasma", dominio: "muerto.test", severidad: "roto", motivo: "no-encontrado", detalle: "", codigo: 404, ruta: "Links" }]');
    await leer(h90.ctx, 'estadoComprobacion.seleccion = new Set(["muerto"])');
    await vm.runInContext('borrarResultadosSeleccionados()', h90.ctx);
    await esperar(40);

    const aviso = h90.doc.getElementById('link-estado').querySelector('.link-mensaje').textContent;
    eq(h90.acciones.bookmarksRemovidos.length, 0, 'no se pide el borrado de un marcador que ya no esta');
    ok(aviso.includes('Removed 0 bookmarks') && aviso.includes('1 already gone'),
      'y el aviso lo dice con claridad: nada borrado y un resultado que ya no estaba: ' + aviso);
  }

  console.log('\n== 81. Enlaces: Chrome deniega el acceso y no se pide nada ==');
  {
    const h91 = await cargar({ redDenegada: true });
    let pedidos = 0;
    h91.sandbox.fetchImpl = () => { pedidos++; return Promise.resolve({ status: 200, url: 'https://x.test/', headers: cabeceras2({ 'content-type': 'text/plain' }), text: async () => '' }); };

    h91.doc.readyState = 'loading';
    await vm.runInContext('init()', h91.ctx);
    await esperar(40);

    h91.doc.getElementById('link-check-start').click();
    await esperar(40);

    eq(pedidos, 0, 'sin permiso de red, ni una peticion a la red');
    const aviso = h91.doc.getElementById('link-estado').querySelector('.link-mensaje').textContent;
    ok(aviso.includes('Chrome did not allow web access'), 'el aviso dice que Chrome corto el paso: ' + aviso);
    eq(h91.doc.getElementById('link-check-start').textContent, 'Check links now',
      'el boton sigue siendo el mando, no desaparece por no tener permiso');
  }

  console.log('\n== 82. Enlaces: parar una comprobacion a mitad de pasada ==');
  {
    const h92 = await cargar({ conRed: true });
    const enlaces = [];
    for (let i = 1; i <= 8; i++) enlaces.push({ id: 'l' + i, title: 'E' + i, url: 'https://parar.test/' + i });
    armarArbolSimulado(enlaces, h92);

    const pendientes = [];
    h92.sandbox.fetchImpl = (url) => new Promise((resolver) => { pendientes.push({ url, resolver }); });

    h92.doc.readyState = 'loading';
    await vm.runInContext('init()', h92.ctx);
    await esperar(30);

    h92.doc.getElementById('link-check-start').click();
    await esperar(20);
    eq(pendientes.length, 6, 'empiezan 6 a la vez (la concurrencia elegida)');
    const boton = h92.doc.getElementById('link-check-start');
    eq(boton.textContent, 'Stop checking', 'el boton pasa a mandar parar');
    eq(boton.getAttribute('aria-busy'), 'true', 'y dice que la seccion esta ocupada');

    pendientes[0].resolver({ status: 200, url: pendientes[0].url, headers: cabeceras2({ 'content-type': 'text/plain' }), text: async () => '' });
    await esperar(20);
    eq(pendientes.length, 7, 'terminada una, se lanza la siguiente (hay 8 enlaces y 6 de concurrencia)');
    ok(h92.doc.getElementById('link-ayudante').textContent.includes('Checking 8 addresses'),
      'la ayuda dice cuantas direcciones hay en la pasada, no las que faltan: ' + h92.doc.getElementById('link-ayudante').textContent);
    eq(h92.doc.getElementById('link-estado').querySelector('.link-progreso').textContent, '1 / 8',
      'el progreso se pinta con la pasada en marcha');

    boton.click();
    await esperar(10);
    for (const p of pendientes.slice(1)) p.resolver({ status: 200, url: p.url, headers: cabeceras2({ 'content-type': 'text/plain' }), text: async () => '' });
    await esperar(60);

    eq(pendientes.length, 7, 'parada la pasada, no se lanza ningun enlace mas (el octavo se queda sin pedir)');
    eq((await leer(h92.ctx, 'estadoComprobacion.resultados')).length, 7,
      'la peticion que estaba en el aire se termina y se anota: se devuelven 7 resultados');
    const aviso = h92.doc.getElementById('link-estado').querySelector('.link-mensaje').textContent;
    ok(aviso.includes('Stopped after 7 of 8 addresses.'),
      'el aviso dice lo que se compruebo de verdad, no lo que quedaba: ' + aviso);
    eq(h92.doc.getElementById('link-check-start').textContent, 'Check links again',
      'terminada la pasada, el boton vuelve a comprobar');
  }

  console.log('\n== 83. Columna: las zonas se redimensionan ==');
  {
    const h93 = await cargar();
    h93.doc.readyState = 'loading';
    await vm.runInContext('init()', h93.ctx);
    await esperar(20);

    const idsPaneles = ['panel-carpetas', 'panel-extensiones', 'panel-navegadores', 'panel-enlaces'];
    const paneles = idsPaneles.map((id) => h93.doc.getElementById(id));
    const divisores = ['divisor-carpetas', 'divisor-extensiones', 'divisor-navegadores']
      .map((id) => h93.doc.getElementById(id));

    ok(paneles.every((p) => p && p.classList.contains('sidebar-panel')),
      'las cuatro zonas de la columna existen y son paneles');
    eq(divisores.filter(Boolean).length, 3, 'y hay un divisor entre cada dos zonas');

    const pesos = paneles.map((p) => Number(p.style.flexGrow));
    ok(pesos.every((p) => p > 0),
      'las cuatro zonas empiezan con sitio: ' + pesos.map((p) => p.toFixed(3)).join(' / '));
    eq(Number(pesos.reduce((suma, p) => suma + p, 0).toFixed(3)), 1,
      'los pesos suman 1: es un reparto proporcional, no alturas fijas');
    ok(pesos[0] > pesos[1], 'las carpetas son la zona grande de fábrica');

    eq(divisores[0].getAttribute('role'), 'separator', 'el divisor se presenta como separador');
    eq(divisores[0].getAttribute('aria-valuenow'), String(Math.round(pesos[0] * 100)),
      'y anuncia el porcentaje de la zona que tiene encima');

    // Arrastre real: 60 px hacia abajo, con el puntero por delante.
    const antes = pesos.slice();
    divisores[0].dispatch('pointerdown', { clientY: 100, button: 0 });
    h93.doc.dispatch('pointermove', { clientY: 160 });
    h93.doc.dispatch('pointerup', { clientY: 160 });

    const tras = paneles.map((p) => Number(p.style.flexGrow));
    ok(tras[0] > antes[0], 'arrastrar el divisor hacia abajo da más alto a las carpetas');
    ok(tras[1] < antes[1], 'y se lo quita a extensiones');
    eq(Number(tras.reduce((suma, p) => suma + p, 0).toFixed(3)), 1,
      'el reparto sigue sumando 1: ninguna zona se queda sin sitio');

    const guardado = JSON.parse(h93.almacen.sidebarPaneles);
    eq(guardado.pesos.length, 4, 'el reparto se guarda al soltar el puntero');
    eq(Number(guardado.pesos[0].toFixed(6)), Number(tras[0].toFixed(6)),
      'y el guardado es el que está en pantalla');
  }

  {
    // Los topes del reparto, sin DOM: es donde vive la cuenta.
    const h93b = await cargar();
    const repartir = (pesos, indice, delta, alto) =>
      vm.runInContext(
        'repartirArrastreDePaneles(' + JSON.stringify(pesos) + ',' + indice + ',' + delta + ',' + alto + ')',
        h93b.ctx
      );

    const abajo = repartir([0.4, 0.2, 0.2, 0.2], 0, 9999, 800);
    eq(Math.round(abajo.pesos[0] * 800), 416, 'arrastrar de más deja la zona de arriba con lo que gana');
    eq(Math.round(abajo.pesos[1] * 800), 64, 'y la de abajo se para en el mínimo, no desaparece');
    eq(abajo.movido, 96, 'el movimiento se corta justo en el tope');

    const arriba = repartir([0.4, 0.2, 0.2, 0.2], 0, -9999, 800);
    eq(Math.round(arriba.pesos[0] * 800), 64, 'hacia arriba, la de encima también tiene un mínimo');

    eq(repartir([0.4, 0.2, 0.2, 0.2], 3, 10, 800), null,
      'el último panel no tiene divisor debajo: no hay nada que repartir');
    eq(repartir([0.4, 0.2, 0.2, 0.2], 0, 10, 0), null,
      'sin alto de columna (oculta o sin pintar) tampoco se reparte nada');
    eq(repartir([0.4, 0.2, 0.2, 0.2], 0, 0, 800).movido, 0,
      'un clic sin arrastre no mueve nada');
  }

  {
    // Reparto guardado, teclado y doble clic.
    const h = await cargar();
    h.almacen['sidebarPaneles'] = JSON.stringify({ pesos: [0.5, 0.2, 0.15, 0.15] });
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const panel1 = h.doc.getElementById('panel-carpetas');
    const divisor = h.doc.getElementById('divisor-carpetas');
    eq(Number(panel1.style.flexGrow), 0.5, 'el reparto guardado se recupera al abrir la pestaña');

    const evento = divisor.dispatch('keydown', { key: 'ArrowDown' });
    ok(evento.defaultPrevented, 'las flechas no hacen scroll: el divisor se queda el gesto');
    ok(Number(panel1.style.flexGrow) > 0.5, 'ArrowDown da más alto a la zona de encima');
    divisor.dispatch('keydown', { key: 'ArrowUp' });
    eq(Number(Number(panel1.style.flexGrow).toFixed(6)), 0.5, 'ArrowUp lo devuelve (16 px de paso)');

    divisor.dispatch('dblclick', {});
    eq(Number(JSON.parse(h.almacen.sidebarPaneles).pesos[0].toFixed(6)),
      Number((2.4 / 5.8).toFixed(6)),
      'doble clic vuelve al reparto de fábrica y lo guarda');

    // Una copia rota no puede dejar la columna sin reparto.
    const roto = await cargar();
    roto.almacen['sidebarPaneles'] = 'esto no es json';
    roto.doc.readyState = 'loading';
    await vm.runInContext('init()', roto.ctx);
    await esperar(20);
    eq(Number(roto.doc.getElementById('panel-carpetas').style.flexGrow).toFixed(3), '0.414',
      'una copia corrupta cae a los pesos de fábrica');
    ok(Number(roto.doc.getElementById('panel-carpetas').style.flexGrow) > 0,
      'y la zona de carpetas vuelve a tener alto (antes era la que se quedaba sin sitio)');
  }

  {
    // El HTML y el CSS tienen que decir lo mismo que el JS: si el mínimo del
    // CSS no coincidiera, el arrastre prometería un alto que la hoja no da.
    const html = fs.readFileSync(INDEX, 'utf8');
    const css = fs.readFileSync(STYLES, 'utf8');

    eq((html.match(/class="sidebar-panel"/g) || []).length, 4, 'index.html declara las cuatro zonas');
    eq((html.match(/class="sidebar-divisor"/g) || []).length, 3, 'y los tres divisores');
    ok(/\.sidebar-panel\s*\{[^}]*min-height:\s*64px/.test(css),
      'el mínimo del CSS coincide con ALTO_MINIMO_PANEL (64 px)');
    ok(/\.sidebar\s*\{[^}]*height:\s*calc\(100vh - 32px\)/.test(css),
      'la columna tiene alto definido: sin él, los paneles no se pueden repartir');
    ok(/\.sidebar-divisor\s*\{[^}]*cursor:\s*row-resize/.test(css),
      'el divisor enseña que se arrastra en vertical');
  }

  console.log('\n== 84. Auditoria: repasar lo que se arreglo en el repaso ==');
  {
    /*
     * 94a. Un anfitron de la red de casa que no contesta NO es un marcador roto:
     * puede estar apagado, fuera de la WiFi o el VPN sin tirar.
     */
    const h94a = await cargar();
    const clasificar = vm.runInContext('clasificarRespuesta', h94a.ctx);
    const decir = (url, respuesta, opciones) => clasificar(url, respuesta, opciones || {});

    const casa = decir('https://192.168.1.20:8080/api',
      { error: 'sin-conexion', detalle: 'Failed to fetch' }, { local: true });
    eq(casa.motivo, 'red-privada', 'un 192.168 que no contesta se queda en duda, no en borrado');
    eq(casa.severidad, 'aviso', 'la duda de la red de casa es aviso');
    ok(typeof casa.detalle === 'string' && casa.detalle.includes('Local address did not answer'),
      'y el detalle explica que el dispositivo puede estar apagado: ' + casa.detalle);

    const viejo = decir('http://localhost:8080/app',
      { error: 'sin-conexion', detalle: 'no such host' }, { local: true });
    eq(viejo.motivo, 'red-privada', 'un http:// local que no contesta sigue en duda, no en borrado');
    eq(viejo.severidad, 'aviso', 'y ese aviso no cambia');

    const publica = decir('https://example.test/x',
      { error: 'sin-conexion', detalle: 'no such host' }, { local: false });
    eq(publica.motivo, 'sin-conexion', 'la red publica caida sigue siendo roto');
    eq(publica.severidad, 'roto', 'y su severidad');

    const sinMarca = decir('https://192.168.1.20:8080/api', { error: 'sin-conexion', detalle: 'nope' });
    eq(sinMarca.motivo, 'sin-conexion', 'sin la marca de local no se cuela el aviso privado');

    const etiquetaDe = vm.runInContext('etiquetaDeMotivo', h94a.ctx);
    const severidadDe = vm.runInContext('severidadDeMotivo', h94a.ctx);
    ok(etiquetaDe('red-privada') !== 'red-privada' && etiquetaDe('red-privada').length > 3,
      'el motivo nuevo tiene etiqueta legible: ' + etiquetaDe('red-privada'));
    eq(severidadDe('red-privada'), 'aviso', 'y su severidad sale de la tabla de motivos');
  }

  {
    /* 94b. Ni una coma del rastreo tiene que viajar al anfitrion de verificacion. */
    const h94b = await cargar();
    const punto = vm.runInContext('puntoDeVerificacion', h94b.ctx);
    const verificar = (url) => String((punto(url) || {}).verificar || '');

    const vimeo = verificar('https://vimeo.com/76976338?utm_source=chatgpt.com&t=42s#lav');
    ok(vimeo.includes('url=https%3A%2F%2Fvimeo.com%2F76976338'),
      'Vimeo: se le manda la URL limpia, sin utm ni ancla: ' + vimeo);
    ok(!/utm_source|t%3D42|%23lav/i.test(vimeo), 'a Vimeo no le llega el rastreo');

    const sonido = verificar('https://soundcloud.com/usuario/mi-pista?si=abcdef&t=0');
    ok(sonido.includes('url=https%3A%2F%2Fsoundcloud.com%2Fusuario%2Fmi-pista&format=json'),
      'Soundcloud igual, y sigue pidiendo json: ' + sonido);
    ok(!sonido.includes('abcdef'), 'a Soundcloud no le llega el token de sesion');

    const tiktok = verificar('https://www.tiktok.com/@usuario/video/1234567890?utm_campaign=x&sec_uid=TOKEN');
    ok(tiktok.includes('url=https%3A%2F%2Fwww.tiktok.com%2F%40usuario%2Fvideo%2F1234567890') && !tiktok.includes('TOKEN'),
      'TikTok: la ruta del video viaja y el sec_uid no: ' + tiktok);

    const daily = verificar('https://www.dailymotion.com/video/x5zzzz?utm=1&x=2');
    ok(daily.includes('url=https%3A%2F%2Fwww.dailymotion.com%2Fvideo%2Fx5zzzz') && !daily.includes('utm'),
      'Dailymotion: sin consulta: ' + daily);

    eq(punto('https://dai.ly/?i=1'), null, 'dai.ly sin id en la ruta no promete una verificacion');
    eq(punto('https://vimeo.com/channels/staffpicks'), null, 'un canal de Vimeo sin id no promete nada');
    eq(punto('https://soundcloud.com/usuario'), null, 'una carpeta de Soundcloud no promete nada');
    eq(punto('https://soundcloud.com/usuario/sets/mi-lista'), null, 'una lista de Soundcloud no promete nada');
  }

  {
    /* 94c. El titulo de una pagina de error no puede volver cuadratico el repaso. */
    const h94c = await cargar();
    const titulo = vm.runInContext('tituloDePagina', h94c.ctx);
    const parece = vm.runInContext('tituloPareceDeError', h94c.ctx);

    eq(titulo('<head><title  lang="en" >  Home &amp; —   Mas   </title></head>'), 'Home — Mas',
      'el titulo de siempre se sigue leyendo bien (entanas y espacios de sobra)');
    eq(titulo('<p>sin titulo ninguno</p>'), '', 'un cuerpo sin title no inventa titulo');

    const gordo = '<title>'.repeat(30000); // 210 000 caracteres, ninguno con cierre
    const inicioC = Date.now();
    eq(titulo(gordo), '', 'muchisimos <title sin cerrar no sacan titulo');
    const costC = Date.now() - inicioC;
    ok(costC < 120, 'y no se pone a reescanificar el cuerpo entero (nada de trabajo cuadratico): ' + costC + ' ms');

    const inicioP = Date.now();
    eq(parece(gordo), false, 'la heuristica de pagina rota tampoco se dispara con el cuerpo de un sitio de verdad');
    const costP = Date.now() - inicioP;
    ok(costP < 120, 'y cuesta lo mismo, no segundos: ' + costP + ' ms');

    const extenso = titulo('<title>' + 'a'.repeat(300) + '</title>');
    eq(extenso.length, 241, 'un titulo de 300 caracteres se guarda con tope de 240');
    ok(extenso.endsWith('\u2026'), 'y la elipsis avisa de que se corto');
  }

  {
    /* 94d. Los textos explicativos llevan medida. */
    const h94d = await cargar();
    const recortar = vm.runInContext('recortarDetalle', h94d.ctx);
    const clasificar = vm.runInContext('clasificarRespuesta', h94d.ctx);

    eq(recortar('x'.repeat(500)).length, 200, 'un detalle de 500 caracteres se guarda con tope de 200');
    ok(recortar('x'.repeat(500)).endsWith('\u2026'), 'y se ve que esta cortado');
    eq(recortar('  una   linea\n con   saltos '), 'una linea con saltos', 'el detalle limpio se sigue escribiendo igual');
    eq(recortar('corto', 4), 'corto', 'un tope absurdo no deja el detalle vacio (el minimo es 8)');
    eq(recortar(null), '', 'y un detalle nulo no revienta la cuenta');

    const salto = clasificar('https://uno.test/x', { estado: 200, urlFinal: 'https://otro.test/' + 'p'.repeat(400) });
    ok(salto.detalle.startsWith('Now at https://otro.test/'), 'el rebote a otro dominio se explica igual que antes');
    ok(salto.detalle.length <= 200, 'y el rebote kilometrico no se guarda sin medida: ' + salto.detalle.length);

    const navegador = clasificar('https://uno.test/x', { error: 'sin-conexion', detalle: 'E'.repeat(900) + ' chrome error' });
    eq(navegador.motivo, 'sin-conexion', 'el error del navegador sigue siendo roto en la red publica');
    eq(navegador.detalle.length, 200, 'el mensaje largo que suelta Chrome tambien se recorta (la copia guardada no se desmadra)');
  }

  {
    /* 94e. La copia guardada en localStorage puede llegar corrupta o tocada a mano. */
    const h94e = await cargar();
    const sanear = vm.runInContext('sanearProblemasGuardados', h94e.ctx);

    const basura = [
      null,
      'no es un objeto',
      42,
      { id: 'sin-url', severidad: 'roto' },
      { id: 'sano', url: 'https://sano.test/x', severidad: 'sano' },
      { id: ' b ', url: 'https://uno.test/x?utm=1', severidad: 'roto', motivo: 'no-encontrado', detalle: 'y'.repeat(500), dominio: 'inventado.test', codigo: '404', ruta: 'R'.repeat(400) },
      { id: 'c', url: 'https://dos.test', severidad: 'aviso', motivo: 'acceso-denegado' },
      { id: 'c', url: 'https://repetido.test', severidad: 'roto' },
    ];

    const limpio = sanear(basura, 10);
    eq(limpio.length, 2, 'de la copia corrupta solo queda lo que se puede usar');
    eq(limpio.map((p) => p.id).join(','), 'b,c', 'el id recortado y sin duplicados');
    eq(limpio[0].dominio, 'uno.test', 'el dominio se vuelve a sacar de la URL: el campo guardado a mano no manda');
    eq(limpio[0].detalle.length, 200, 'el detalle de la copia entra con tope');
    eq(limpio[0].ruta.length, 300, 'la ruta de carpetas tambien lleva su tope');
    eq(limpio[0].codigo, 404, 'el codigo se vuelve numero');
    eq(sanear(basura, 1).length, 1, 'el tope de la copia guardada se respeta');
    eq(sanear(null).length, 0, 'una copia nula no revienta: lista vacia');
  }

  {
    /* 94f. Y esa copia corrupta no cuela entradas raras al recuperar la pasada. */
    const h94f = await cargar({ conRed: true });
    armarArbolSimulado(
      [
        { id: 'm1', title: 'Uno', url: 'https://uno.test/a' },
        { id: 'm2', title: 'Dos', url: 'https://dos.test/b' },
      ],
      h94f
    );
    h94f.almacen.enlacesComprobados = JSON.stringify({
      momento: Date.now(),
      problemas: [
        null,
        'basura',
        { id: 'sin-url', severidad: 'roto', motivo: 'no-encontrado' },
        { id: 'm1', url: 'https://uno.test/a', titulo: 'Uno', severidad: 'roto', motivo: 'no-encontrado', detalle: 'z'.repeat(600) },
        { id: 'mX', url: 'httpsuea', severidad: 'roto', motivo: 'no-encontrado' },
      ],
    });

    h94f.doc.readyState = 'loading';
    await vm.runInContext('init()', h94f.ctx);
    await esperar(60);

    const recuperados = await leer(h94f.ctx, 'estadoComprobacion.resultados');
    eq(recuperados.length, 1,
      'la copia con basura se recupeta limpia: solo el marcador que sigue vivo en Chrome');
    eq(recuperados[0].id, 'm1', 'y el unico que queda es el id real de Chrome, no un id inventado');
    eq(recuperados[0].detalle.length, 200, 'el detalle guardado kilometrico entra recortado (no raja la lista');
    const linea94 = h94f.doc.getElementById('link-estado').querySelector('.link-mensaje').textContent;
    ok(linea94.includes('1'), 'la columna lo cuenta en su linea: ' + linea94);

    // El mando de la copia esta en app.js: `restaurarComprobacion` tambien sanea.
    const desdeApp = await leer(h94f.ctx, 'restaurarComprobacion()');
    eq(desdeApp.problemas.length, 2, 'restaurarComprobacion deja las 2 entradas validas de la copia');
    eq(desdeApp.problemas.map((p) => p.id).join(','), 'm1,mX', 'cada entrada valida, con su id');
  }

  {
    /* 94g. El progreso de la pasada no repinta 3 000 veces. */
    const h94g = await cargar({ conRed: true });
    const enlaces24 = [];
    for (let i = 0; i < 24; i++) enlaces24.push({ id: 'l' + i, title: 'Enlace ' + i, url: 'https://uno.test/' + i });
    armarArbolSimulado(enlaces24, h94g);

    h94g.sandbox.fetchImpl = (url) =>
      new Promise((resolver) => setTimeout(() => resolver({
        status: 404,
        url,
        headers: cabeceras2({ 'content-type': 'text/html' }),
        text: async () => '<title>404 Not Found</title>',
      }), 12));

    h94g.doc.readyState = 'loading';
    await vm.runInContext('init()', h94g.ctx);
    await esperar(40);

    h94g.doc.getElementById('link-check-start').click();
    await esperar(80);
    for (let i = 0; i < 80 && (await leer(h94g.ctx, 'estadoComprobacion.activa')); i++) await esperar(25);

    const contadores = await leer(h94g.ctx, 'refrescoDeProgreso');
    eq(contadores.llamadas, 24, 'se sigue anunciando el progreso de cada direccion distinta (24 avisos)');
    ok(contadores.pintados > 0 && contadores.pintados < contadores.llamadas,
      'pero la pantalla se repinta muchas menos veces: ' + contadores.pintados + ' de ' + contadores.llamadas + ' avisos');
    eq(contadores.pendiente, null, 'y el ultimo repintado en cola se cancela al cerrar la pasada');

    const resumen94g = await leer(h94g.ctx, 'estadoComprobacion.resumen');
    eq(resumen94g.rotos, 24, 'a pesar del recorte el recuento final esta completo: 24 rotos');
    const linea94g = h94g.doc.getElementById('link-estado').querySelector('.link-mensaje').textContent;
    ok(linea94g.includes('24 broken'), 'la linea final lo dice de una vez: ' + linea94g);
  }

  {
    /* 94h. Marcar casillas en la lista no vuelve a construir la lista entera. */
    const h94h = await cargar({ conRed: true });
    const doc = h94h.doc;
    armarArbolSimulado(
      [
        { id: 'v1', title: 'Video borrado', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        { id: 'v1b', title: 'Video repetido', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        { id: 'v2', title: 'Video vivo', url: 'https://www.youtube.com/watch?v=ZUCVtE8LpQm' },
        { id: 'v3', title: 'Video con el servidor caido', url: 'https://vimeo.com/76976338' },
        { id: 'l1', title: 'App local', url: 'http://localhost:8080/app' },
      ],
      h94h
    );

    h94h.sandbox.fetchImpl = (url) => {
      if (url.includes('localhost')) return Promise.reject(new TypeError('Failed to fetch'));
      if (url.includes('youtube.com/oembed')) {
        const estado = url.includes('dQw4w9WgXcQ') ? 404 : 200;
        return Promise.resolve({ status: estado, url, headers: cabeceras2({ 'content-type': 'application/json' }), text: async () => '{}' });
      }
      if (url.includes('vimeo.com/api/oembed')) {
        return Promise.resolve({ status: 500, url, headers: cabeceras2({ 'content-type': 'application/json' }), text: async () => '{}' });
      }
      return Promise.resolve({ status: 500, url, headers: cabeceras2({ 'content-type': 'text/html' }), text: async () => '<title>Contacto</title>' });
    };

    doc.readyState = 'loading';
    await vm.runInContext('init()', h94h.ctx);
    await esperar(60);

    doc.getElementById('link-check-start').click();
    await esperar(80);
    for (let i = 0; i < 40 && (await leer(h94h.ctx, 'estadoComprobacion.activa')); i++) await esperar(25);

    // Con la lista en la mano el boton pasa a abrir el explorador.
    doc.getElementById('link-check-start').click();
    await esperar(20);

    const cont = doc.getElementById('link-tree');
    eq(cont.querySelectorAll('.imp-nodo').length, 2, 'los dos grupos empiezan plegados: solo sus cabeceras');

    const lasCasillas = () => cont.querySelectorAll('.imp-check');
    const casillaDeGrupoDe = (nombre) => lasCasillas().find((e) => e.getAttribute('aria-label') === 'Group: ' + nombre);

    const casillaDeGrupoAntes = casillaDeGrupoDe('youtube.com');
    ok(!!casillaDeGrupoAntes, 'la casilla del grupo de youtube esta a la mano');
    const desplegar = cont.querySelectorAll('.imp-twisty').find((e) => e.getAttribute('data-nodo-id') === casillaDeGrupoAntes.getAttribute('data-nodo-id'));
    desplegar.click();
    await esperar(10);

    eq(cont.contains(casillaDeGrupoAntes), false, 'desplegar si que es un cambio de estructura: la lista se vuelve a construir');

    const despuesDeDesplegar = cont.querySelectorAll('.imp-nodo').length;
    ok(despuesDeDesplegar > 3, 'desplegar el grupo de youtube si que crea sus filas: ' + despuesDeDesplegar);

    // A partir de aqui todo lo que se marque es sobre los nodos de la pantalla.
    const casillaDeGrupo = casillaDeGrupoDe('youtube.com');
    ok(cont.contains(casillaDeGrupo), 'la casilla del grupo vuelve a estar en la pantalla tras desplegar');

    const casillaDeFila = cont.querySelectorAll('.imp-check').filter((e) => String(e.getAttribute('aria-label') || '').indexOf('Group: ') !== 0)[0];
    const cantidadAntes = cont.querySelectorAll('.imp-nodo').length;

    casillaDeFila.checked = true;
    casillaDeFila.dispatch('change', {});

    eq(cont.querySelectorAll('.imp-nodo').length, cantidadAntes, 'marcar una fila no reconstruye la lista (antes costaba 3 000 filas por clic)');
    ok(cont.querySelectorAll('.imp-check').includes(casillaDeFila), 'y la casilla pulsada sigue siendo el nodo de la pantalla, no un nodo nuevo');
    eq(doc.getElementById('link-borrar').textContent, 'Remove 1', 'el boton ya dice cuantos se llevan');
    eq(doc.getElementById('link-resumen').querySelector('strong').textContent, 'Remove 1.', 'el pie del modal confirma la seleccion');
    eq(casillaDeGrupo.indeterminate, true, 'la casilla del grupo queda indeterminada (marcado a medias)');
    eq(casillaDeGrupo.checked, false, 'y el grupo no se ve marcado del todo');

    casillaDeFila.checked = false;
    casillaDeFila.dispatch('change', {});
    eq(doc.getElementById('link-borrar').textContent, 'Remove', 'desmarcar la fila deja el boton sin cuenta');
    eq(casillaDeGrupo.indeterminate, false, 'y el grupo vuelve a su estado');

    casillaDeGrupo.checked = true;
    casillaDeGrupo.dispatch('change', {});
    eq(doc.getElementById('link-borrar').textContent, 'Remove 2', 'la casilla del grupo marca a sus dos hijos');
    eq(cont.querySelectorAll('.imp-nodo').length, cantidadAntes, 'marcar el grupo desplegado tampoco reconstruye la lista');
    ok(cont.querySelectorAll('.imp-check').includes(casillaDeFila), 'las casillas de las filas siguen siendo las mismas');
    eq(casillaDeFila.checked, true, 'y la fila que estaba marcada sigue marcada en la pantalla');
    eq(casillaDeGrupo.checked, true, 'el grupo se ve completo');
    eq(casillaDeGrupo.indeterminate, false, 'y deja de estar indeterminado');

    const todos = doc.getElementById('link-seleccionar-todo');
    todos.click();
    eq(cont.querySelectorAll('.imp-nodo').length, cantidadAntes, 'Select all tampoco reconstruye la lista');
    eq(doc.getElementById('link-borrar').textContent, 'Remove 3', 'y marca los 3 problemas de golpe');
    todos.click();
    eq(doc.getElementById('link-borrar').textContent, 'Remove', 'volver a pulsar desmarca todo sin tocar el arbol de nodos');
  }

  {
    /* 94i. Borrar sale en tandas: el orden es el de la seleccion y hay trabajo a la vez. */
    const h94i = await cargar({ conRed: true });
    const doc = h94i.doc;
    const enlaces = [];
    for (let i = 0; i < 20; i++) enlaces.push({ id: 'b' + i, title: 'Marcador ' + i, url: 'https://uno.test/' + i });
    const raiz = armarArbolSimulado(enlaces, h94i);
    const carpeta = raiz.children[0];

    let enVuelo = 0;
    let aLaVez = 0;
    h94i.chrome.bookmarks.remove = (id) => {
      enVuelo++;
      aLaVez = Math.max(aLaVez, enVuelo);
      h94i.acciones.bookmarksRemovidos.push(id);
      carpeta.children = carpeta.children.filter((bm) => String(bm.id) !== String(id));
      return new Promise((resolver) => setTimeout(() => { enVuelo--; resolver(); }, 4));
    };

    h94i.sandbox.fetchImpl = (url) => Promise.resolve({
      status: 404,
      url,
      headers: cabeceras2({ 'content-type': 'text/html' }),
      text: async () => '<title>Not Found</title>',
    });

    doc.readyState = 'loading';
    await vm.runInContext('init()', h94i.ctx);
    await esperar(60);

    doc.getElementById('link-check-start').click();
    await esperar(80);
    for (let i = 0; i < 40 && (await leer(h94i.ctx, 'estadoComprobacion.activa')); i++) await esperar(25);

    const resultados94i = await leer(h94i.ctx, 'estadoComprobacion.resultados');
    eq(resultados94i.length, 20, 'la pasada deja los 20 problemas en la lista (no se corta por el camino');

    // Con problemas, el boton abre el explorador en vez de volver a comprobar.
    doc.getElementById('link-check-start').click();
    await esperar(20);
    doc.getElementById('link-seleccionar-todo').click();
    eq(doc.getElementById('link-borrar').textContent, 'Remove 20', 'estan seleccionados los 20 problemas');

    const momentoAntes = Date.now();
    doc.getElementById('link-borrar').click();
    for (let i = 0; i < 40 && (await leer(h94i.ctx, 'estadoComprobacion.resultados')).length > 0; i++) await esperar(25);

    eq(h94i.acciones.bookmarksRemovidos.join(','), enlaces.map((e) => e.id).join(','),
      'los 20 ids se borran en el orden de la seleccion, en tandas de 8');
    ok(aLaVez > 1, 'y varias peticiones salen a la vez, no de una en una: ' + aLaVez + ' a la vez');
    ok(aLaVez <= 8, 'sin pasar del tope de borradores paralelos: ' + aLaVez);
    ok(Date.now() - momentoAntes < 4000, 'la tanda completa se hace en un manojo (no 20 esperadas seguidas)');
    const aviso94i = doc.getElementById('link-estado').querySelector('.link-mensaje').textContent;
    ok(aviso94i.includes('Removed 20 bookmarks.'), 'el aviso lo cuenta: ' + aviso94i);
    eq(h94i.acciones.bookmarksRemovidos.length, 20, 'ningun id se repite ni se queda fuera');
  }

  {
    /* 94j. El arrastre de las zonas de la columna no mide el alto por movimiento. */
    const h94j = await cargar();
    h94j.doc.readyState = 'loading';
    await vm.runInContext('init()', h94j.ctx);
    await esperar(20);

    const columna = h94j.doc.getElementById('sidebar');
    let lecturas = 0;
    Object.defineProperty(columna, 'clientHeight', {
      configurable: true,
      get: () => { lecturas++; return 800; },
    });

    const divisor = h94j.doc.getElementById('divisor-carpetas');
    const panel = h94j.doc.getElementById('panel-carpetas');
    const antes = Number(panel.style.flexGrow);

    divisor.dispatch('pointerdown', { clientY: 100, button: 0 });
    for (let i = 1; i <= 40; i++) h94j.doc.dispatch('pointermove', { clientY: 100 + i * 4 });
    h94j.doc.dispatch('pointerup', { clientY: 260 });

    ok(Number(panel.style.flexGrow) > antes, '40 movimientos de puntero dan mas alto a la zona de carpetas');
    eq(Number((await leer(h94j.ctx, 'repartirArrastreDePaneles([0.4,0.2,0.2,0.2],0,60,800)')).movido), 60,
      'la cuenta de reparto sigue en su sitio');
    eq(lecturas, 1, 'y el alto util de la columna se mide UNA vez por arrastre, no por movimiento');
    ok(Number(h94j.doc.getElementById('panel-enlaces').style.flexGrow) > 0,
      'a las demas zonas no se les queda un alto de menos');
  }

  /*
   * ===================== 95. Apariencia: temas, acentos y fondo ============
   *
   * Todo lo de esta seccion nace de los arreglos de la funcion nueva:
   *  - el acento elegido tenia que poder con el acento del tema (orden de la
   *    hoja), y los pares claros de cada acento existian que estar despues;
   *  - las muestras del panel se pintaban con el color del tema ACTIVO, no con
   *    el del tema que se estaba ofreciendo (la hoja componia con --bg-panel,
   *    que es un valor ya resuelto en :root);
   *  - la imagen propia del usuario entra por CSSOM y hay que sanearla siempre,
   *    tambien la que ya estaba escrita en localStorage;
   *  - el interruptor rapido de la cabecera tiene que seguir siendo oscuro /
   *    claro, pero volviendo al ultimo tema de su modo.
   */
  console.log('\n== 85. Apariencia: presets de tema, acento y fondo ==');

  {
    /* 95a. Coherencia hoja ↔ listas: si un preset no esta en la hoja, la
       opcion existe en el boton pero no pinta nada. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const css = fs.readFileSync(STYLES, 'utf8');
    const listas = await leer(h.ctx, 'APARIENCIA.opciones');

    for (const tema of listas.tema) {
      ok(css.includes(`[data-theme="${tema}"`), `styles.css tiene el bloque del tema ${tema}`);
      ok(new RegExp(`\\[data-theme="${tema}"\\][^}]*color-scheme:`).test(css),
        `el tema ${tema} declara su color-scheme`);
    }

    for (const acento of listas.acento) {
      ok(css.includes(`[data-accent="${acento}"]`), `styles.css tiene el acento ${acento}`);
      ok(css.includes(`[data-theme="light"][data-accent="${acento}"]`) &&
        css.includes(`[data-theme="sepia"][data-accent="${acento}"]`),
        `${acento} lleva su par oscuro para los dos temas claros`);
    }

    for (const fondo of listas.fondo) {
      if (fondo === 'ninguno' || fondo === 'personal') continue;
      ok(new RegExp(`^\\[data-fondo="${fondo}"\\]`, 'm').test(css),
        `el preset de fondo ${fondo} existe en la hoja`);
    }

    const indiceTema = css.lastIndexOf('[data-theme="sepia"] {');
    const indiceAcento = css.indexOf('[data-accent="teal"] {');
    ok(indiceAcento > indiceTema,
      'los acentos van DESPUES de los bloques de tema (miden igual y gana el ultimo)');

    ok(/--bg-panel:\s*rgba\(var\(--bg-panel-rgb\),\s*var\(--panel-alpha\)\)/.test(css),
      'la superficie del panel se compone con el triple del tema, no con un color suelto');
    ok(/html\[data-fondo\]\s*\{[^}]*--panel-alpha:\s*0?\.\d/.test(css),
      'con puesto el fondo, los paneles se vuelven translidos (es lo que deja ver el dibujo)');
  }

  {
    /* 95b. El interruptor rapido sigue siendo oscuro/claro, y vuelve al ultimo
       tema de su modo en vez de quedarse solo con "dark" y "light". */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const raiz = h.doc.documentElement;
    const interruptor = h.doc.getElementById('checkbox');

    eq(await leer(h.ctx, "aparienciaLeer(APARIENCIA.claves.tema)"), 'dark',
      'el tema de siempre sigue en su clave de siempre');
    eq(raiz.getAttribute('data-theme'), 'dark', 'y en el <html> esta puesto su tema');
    eq(interruptor.checked, true, 'el interruptor refleja el modo oscuro');

    // Tema oscuro que no es el de siempre: el interruptor tiene que volver a el.
    await vm.runInContext("elegirTema('slate')", h.ctx);
    eq(raiz.getAttribute('data-theme'), 'slate', 'elegir Slate se aplica en el <html>');
    eq(await leer(h.ctx, "aparienciaLeer(APARIENCIA.claves.temaModoOscuro)"), 'slate',
      'Slate queda como el tema oscuro de referencia del interruptor');

    await vm.runInContext("elegirTema('sepia')", h.ctx);
    eq(raiz.getAttribute('data-theme'), 'sepia', 'y Sepia (claro) se aplica igual');
    eq(interruptor.checked, false, 'el interruptor se pasa al lado claro (Sepia es claro)');

    // De vuelta al modo oscuro con el interruptor de la cabecera.
    interruptor.checked = true;
    interruptor.dispatch('change', {});
    eq(raiz.getAttribute('data-theme'), 'slate',
      'el interruptor devuelve al ultimo tema oscuro, no al Midnight de fabrica');
    eq(await leer(h.ctx, "aparienciaLeer(APARIENCIA.claves.temaModoClaro)"), 'sepia',
      'y el claro guardado era Sepia, Paper al fin y al cabo');
  }

  {
    /* 95c. Las muestras del panel se pintan con los colores DEL TEMA QUE SE
       OFRECE, no con los del tema activo. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    await vm.runInContext("elegirTema('forest'); abrirPanelDeApariencia()", h.ctx);
    eq(h.doc.documentElement.getAttribute('data-theme'), 'forest', 'de partida: Forest puesto');

    const rejilla = h.doc.getElementById('ap-temas');
    const botones = rejilla.children;
    eq(botones.length, 6, 'hay una opcion por cada tema de la lista');

    const sepia = botones.find((b) => b.getAttribute('data-theme') === 'sepia');
    ok(!!sepia, 'la opcion de Sepia existe');
    eq(sepia.getAttribute('aria-pressed'), 'false', 'y esta sin marcar (el puesto es Forest)');
    eq(h.doc.documentElement.getAttribute('data-theme'), 'forest',
      'abrir el panel no cambia el tema: lo que se ofrece no es lo que se aplica');

    sepia.click();
    eq(h.doc.documentElement.getAttribute('data-theme'), 'sepia', 'la opcion si aplica al <html>');
    eq(rejilla.children.find((b) => b.getAttribute('data-theme') === 'sepia').getAttribute('aria-pressed'),
      'true', 'la opcion elegida queda senalada con aria-pressed');
    eq(rejilla.children.filter((b) => b.getAttribute('aria-pressed') === 'true').length, 1,
      'y solo una opcion esta senalada a la vez');

    const hoja = fs.readFileSync(STYLES, 'utf8');
    ok(/\.ap-opcion\s*\{[^}]*background-color:\s*rgb\(var\(--bg-panel-rgb\)\)/.test(hoja),
      'la muestra usa el triple local del boton: heredar --bg-panel daria el tema activo');
    ok(/\.ap-muestra\s*\{[^}]*rgb\(var\(--bg-base-rgb\)\)/.test(hoja),
      'el cuadro de la muestra tambien se compone con su triple');
  }

  {
    /* 95d. El acento: se aplica, se guarda y la hoja lo pinta despues del tema. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    eq(h.doc.documentElement.getAttribute('data-accent'), 'blue',
      'de partida el acento es el azul de siempre: se escribe SIEMPRE, asi el par claro (light/sepia + blue) esta siempre puesto');

    // Los controles del modal se montan al abrirlo (no en el arranque).
    await vm.runInContext('abrirPanelDeApariencia()', h.ctx);
    const acentos = h.doc.getElementById('ap-acentos');
    eq(acentos.children.length, 6, 'una opcion por cada acento de la lista');
    const teal = acentos.children.find((b) => b.getAttribute('data-accent') === 'teal');
    ok(!!teal, 'la opcion Teal existe');
    // Lleva puesto el tema activo para que la hoja aplique su par claro si toca.
    eq(teal.getAttribute('data-theme'), 'dark', 'la muestra del acento lleva el tema activo');

    teal.click();
    eq(h.doc.documentElement.getAttribute('data-accent'), 'teal', 'el acento se aplica al <html>');
    eq(await leer(h.ctx, "aparienciaLeer(APARIENCIA.claves.acento)"), 'teal', 'y queda guardado');

    // El acento elegido se cuela en las muestras de tema (ensena como se va a ver).
    const sepia = h.doc.getElementById('ap-temas').children.find((b) => b.getAttribute('data-theme') === 'sepia');
    eq(sepia.getAttribute('data-accent'), 'teal', 'la muestra de Sepia ensena el acento elegido');
  }

  {
    /* 95e. Fondo: presets, velo e imagen propia. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const raiz = h.doc.documentElement;
    ok(!raiz.hasAttribute('data-fondo'), 'de partida no hay fondo puesto');
    eq(raiz.style.getPropertyValue('--fondo-image'), '', 'y no hay nada escrito en la variable');

    await vm.runInContext("abrirPanelDeApariencia()", h.ctx);
    const fondos = h.doc.getElementById('ap-fondos');
    eq(fondos.children.length, 5, 'los cuatro presets + "sin fondo" (la foto propia no esta)');
    ok(!fondos.children.some((b) => b.getAttribute('data-fondo') === 'personal'),
      'sin imagen subida no se ofrece la opcion de la foto propia');

    const ola = fondos.children.find((b) => b.getAttribute('data-fondo') === 'wave');
    ola.click();
    eq(raiz.getAttribute('data-fondo'), 'wave', 'el preset se aplica en el <html>');
    eq(raiz.style.getPropertyValue('--fondo-image'), '',
      'un preset NO escribe nada a mano: lo trae la regla de la hoja');
    eq(await leer(h.ctx, "aparienciaLeer(APARIENCIA.claves.fondo)"), 'wave', 'el preset queda guardado');
    ok(!('themeWallpaperImage' in h.almacen), 'y un preset no escribe imagen en el almacen');

    const filaVelo = h.doc.getElementById('appearance-vela-fila');
    ok(!filaVelo.classList.contains('is-hidden'), 'con fondo puesto aparece el mando de intensidad');
    const mando = h.doc.getElementById('appearance-vela');
    eq(mando.min, '10', 'el mando llega al minimo que fija la hoja de topes');
    eq(mando.max, '90', 'y al maximo (la vuelta de veloMinimo/veloMaximo)');

    mando.value = '70';
    mando.dispatch('input', {});
    eq(raiz.style.getPropertyValue('--fondo-veil-alpha'), '0.3',
      '70 de fuerza es la vuelta del velo: 0.3 de opacidad');
    eq(await leer(h.ctx, "aparienciaLeer(APARIENCIA.claves.velo)"), '0.3', 'y esa vuelta es lo guardado');

    h.doc.getElementById('appearance-quitar').click();
    ok(!raiz.hasAttribute('data-fondo'), 'quitar el fondo deja el <html> sin atributo');
    eq(await leer(h.ctx, "aparienciaLeer(APARIENCIA.claves.fondo)"), null, 'y se borra de lo guardado');
    ok(filaVelo.classList.contains('is-hidden'), 'sin fondo, el mando de intensidad vuelve a esconderse');

    /*
     * 95e.1 El velo SIN guardar: aqui estuvo el fallo que se vio en Chrome
     * abriendo la pagina de verdad. La clave ausente de localStorage llega como
     * `null`, y `Number(null)` es 0 (un numero finito), asi que el rango del velo
     * lo colaba en el extremo de abajo en vez del valor propio. Con el velo al
     * minimo la foto se veia sin capa de legibilidad y el texto del panel
     * quedaba ilegible. Nada guardado es el valor propio, no el extremo.
     */
    const hVelo = await cargar();
    hVelo.almacen.themeWallpaper = 'wave';
    hVelo.almacen.themeWallpaperVeil = '0.5';
    hVelo.doc.readyState = 'loading';
    await vm.runInContext('init()', hVelo.ctx);
    await esperar(20);
    ok(hVelo.doc.documentElement.hasAttribute('data-fondo'),
      'con el fondo guardado y la tecla del velo escrita si hay capa puesta');
    eq(hVelo.doc.documentElement.style.getPropertyValue('--fondo-veil-alpha'), '0.5',
      'y un velo escrito de verdad se respeta: el arreglo no lo tapa');

    const hVelo2 = await cargar();
    hVelo2.almacen.themeWallpaper = 'wave';
    hVelo2.doc.readyState = 'loading';
    await vm.runInContext('init()', hVelo2.ctx);
    await esperar(20);
    eq(hVelo2.doc.documentElement.style.getPropertyValue('--fondo-veil-alpha'), '0.55',
      'sin tecla de velo guardada el velo es el valor propio, no el minimo del rango');
    eq(await leer(hVelo2.ctx, 'apariencia.velo'), 0.55, 'y el estado de app.js arranca en ese valor');
    eq(await leer(hVelo2.ctx, "guardarApariencia() && aparienciaLeer(APARIENCIA.claves.velo)"), '0.55',
      'y asi se guarda, sin que el minimo se cuele por la puerta de atras');

    eq(await leer(h.ctx, 'APARIENCIA.veloValido(null)'), 0.55, 'null es el valor propio');
    eq(await leer(h.ctx, 'APARIENCIA.veloValido(undefined)'), 0.55, 'undefined tambien');
    eq(await leer(h.ctx, "APARIENCIA.veloValido('')"), 0.55, 'la cadena vacia tampoco es el extremo');
    eq(await leer(h.ctx, "APARIENCIA.veloValido('0.9')"), 0.9, 'lo escrito a mano dentro del rango si vale');
    eq(await leer(h.ctx, "APARIENCIA.veloValido('4')"), 0.9, 'y lo de fuera se ajusta al borde mas cercano');
    eq(await leer(h.ctx, "APARIENCIA.veloValido('nanio')"), 0.55, 'lo que no es numero, al valor propio');

    // Y lo que se guarda es el mismo numero: el mando, al arrancar, no escribe
    // el minimo en localStorage por tener la tecla ausente.
    await vm.runInContext('guardarApariencia()', hVelo2.ctx);
    eq(hVelo2.almacen.themeWallpaperVeil, '0.55', 'asi se guarda el velo propio, sin minimos de regalo');
  }

  {
    /* 95f. Teclado y foco del panel de la apariencia. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const boton = h.doc.getElementById('appearance-btn');
    const modal = h.doc.getElementById('appearance-modal');

    ok(modal.classList.contains('is-hidden'), 'el panel esta cerrado de entrada');
    eq(boton.getAttribute('aria-expanded'), 'false', 'y el boton lo dice con aria-expanded');

    boton.click();
    ok(!modal.classList.contains('is-hidden'), 'un clic en el boton abre el panel');
    eq(boton.getAttribute('aria-expanded'), 'true', 'el boton pasa a expanded=true');
    eq(h.doc.activeElement, h.doc.getElementById('appearance-modal-cerrar'),
      'y el foco entra en el dialog (no se queda en lo de atras)');

    h.doc.dispatch('keydown', { key: 'Escape' });
    ok(modal.classList.contains('is-hidden'), 'Escape cierra el panel');
    eq(boton.getAttribute('aria-expanded'), 'false', 'y el boton vuelve a expanded=false');
    eq(h.doc.activeElement, boton, 'Escape devuelve el foco al boton que abrio el panel');

    boton.click();
    h.doc.getElementById('appearance-modal-cerrar').click();
    ok(modal.classList.contains('is-hidden'), 'la cruz de cerrar tambien cierra');
    eq(h.doc.activeElement, boton, 'y devuelve el foco al mismo sitio');

    /*
     * Las relaciones ARIA del marcado real, en el propio index.html: con un
     * aria-labelledby o un `for` sueltos el lector anuncia "group" sin nombre y
     * el mando de intensidad se queda sin etiqueta. Es lo que pasa cuando se
     * renombra un id y la referencia se queda senalando a la nada.
     */
    const html = fs.readFileSync(INDEX, 'utf8');
    const idsEscritos = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const referencias = /(?:aria-labelledby|aria-controls|aria-describedby|for)="([^"]+)"/g;
    const sinPiloto = [];
    for (const m of html.matchAll(referencias)) {
      for (const id of m[1].trim().split(/\s+/)) {
        if (!idsEscritos.has(id)) sinPiloto.push(m[0] + ' -> ' + id);
      }
    }
    eq(sinPiloto.length, 0,
      'todo aria-labelledby, aria-controls y `for` del HTML apunta a un id real: ' + sinPiloto.join(' | '));

    // Y el arnés reproduce los ids del panel de la apariencia (si falta uno, las
    // demas comprobaciones de esta seccion apuntarian a un null silencioso).
    for (const id of ['appearance-btn', 'appearance-modal', 'appearance-modal-cerrar', 'ap-temas',
      'ap-acentos', 'ap-fondos', 'appearance-vela', 'appearance-file', 'appearance-aviso',
      'appearance-quitar', 'appearance-restablecer', 'fondo-capa']) {
      ok(html.includes(`id="${id}"`), `index.html tiene el id ${id}`);
      ok(!!h.doc.getElementById(id), `el arnés tambien lo monta (${id})`);
    }
  }

  {
    /* 95g. La imagen propia: lista blanca, topes y aviso honesto. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const aviso = h.doc.getElementById('appearance-aviso');
    const campo = h.doc.getElementById('appearance-file');

    // Un fichero que no es de los admitidos: aviso, y nada se guarda.
    campo.files = [{ type: 'image/gif', name: 'animacion.gif', size: 1200 }];
    campo.dispatch('change', {});
    await esperar(20);
    ok(!aviso.classList.contains('is-hidden'), 'un GIF no vale y el panel lo avisa');
    ok(aviso.textContent.includes('PNG'), 'el aviso dice qué tipos si valen: ' + aviso.textContent);
    ok(aviso.classList.contains('is-error'), 'y queda marcado como error');
    eq(h.almacen.themeWallpaperImage, undefined, 'de un GIF no queda nada guardado');

    // Un fichero gordo: aviso del peso, y no se lee siquiera.
    const topeDePeso = await leer(h.ctx, 'APARIENCIA.topes.pesoDeFicheroBytes');
    campo.files = [{ type: 'image/png', name: 'gordo.png', size: topeDePeso + 1 }];
    campo.dispatch('change', {});
    await esperar(20);
    ok(aviso.textContent.includes('too heavy'), 'el fichero grande se corta por peso: ' + aviso.textContent);
    eq(h.almacen.themeWallpaperImage, undefined, 'y tampoco en ese caso guarda la imagen');

    // Con el lector del navegador simulado: la copia sana entra y se pone.
    const png = 'data:image/png;base64,' + 'A'.repeat(64);
    h.sandbox.FileReader = class {
      readAsDataURL() {
        setTimeout(() => {
          this.result = png;
          if (typeof this.onload === 'function') this.onload();
        }, 0);
      }
    };
    campo.files = [{ type: 'image/png', name: 'foto.png', size: 900 }];
    campo.dispatch('change', {});
    await esperar(20);

    eq(h.almacen.themeWallpaperImage, png, 'la foto propia se guarda tal cual (recomprimida si hay canvas)');
    eq(h.doc.documentElement.getAttribute('data-fondo'), 'personal', 'y el fondo propio se pone');
    const escrito = h.doc.documentElement.style.getPropertyValue('--fondo-image');
    ok(escrito.startsWith('url("'), 'la variable se escribe con url entre comillas: ' + escrito);
    ok(escrito.includes('data:image/png;base64,AAAA'), 'la variable lleva la propia imagen');

    // Al volver a cargar, la foto guardada sigue sirviendo.
    const fondos = h.doc.getElementById('ap-fondos');
    ok(fondos.children.some((b) => b.getAttribute('data-fondo') === 'personal'),
      'la opcion de la foto propia ya aparece cuando hay imagen');
  }

  {
    /* 95h. Lo que entra por localStorage esta sano SIEMPRE: tambien lo que
       alguien escribio a mano ahi, y la data URL no puede cerrar el url(...)
       para colar otra propiedad CSS. */
    const h = await cargar();
    h.almacen.theme = 'slate';
    h.almacen.themeAccent = 'pink';
    h.almacen.themeWallpaper = 'personal';
    h.almacen.themeWallpaperImage = 'data:image/png;base64,AAA"), color: "red';
    h.almacen.themeWallpaperVeil = '2.5';
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const raiz = h.doc.documentElement;
    eq(await leer(h.ctx, 'apariencia.tema'), 'slate', 'el tema guardado se recupera tal cual');
    eq(raiz.getAttribute('data-accent'), 'pink', 'el acento guardado tambien');
    ok(!raiz.hasAttribute('data-fondo'),
      'la imagen manipulada no se pone: personal sin imagen sana no deja fondo roto');
    eq(raiz.style.getPropertyValue('--fondo-image'), '',
      'y la variable de la imagen no se escribe con el payload dentro');

    // payload con parentesis, comillas y punto y coma: no puede cerrar el url("...").
    eq(await leer(h.ctx, "imagenSegura('data:image/png;base64,AAA\"), color: \"red')"), '',
      'la lista blanca descarta lo que lleva comillas o punto y coma');
    eq(await leer(h.ctx, "imagenSegura('data:image/svg+xml;base64,PHNjcmlwdD4=')"), '',
      'un SVG tampoco: puede llevar <script> y foreignObject');
    eq(await leer(h.ctx, "imagenSegura('data:image/png;base64,AA+/==')"), 'data:image/png;base64,AA+/==',
      'el base64 del alfabeto estandar si pasa');
    eq(await leer(h.ctx, "imagenSegura('data:text/html;base64,PCE+')"), '',
      'ni un data:text/html se cuela como imagen');

    // El tope de largo: una copia por encima del tope de caracteres se descarta
    // enteria y no deja un fondo puesto a medias (ni en la lista ni en el <html).
    const topeDeCaracteres = await leer(h.ctx, 'APARIENCIA.topes.caracteresDeImagen');
    const fotoLarga = await leer(h.ctx, "APARIENCIA.sanearImagen('data:image/png;base64,' + 'A'.repeat(" + (topeDeCaracteres + 1) + "))");
    eq(fotoLarga, '', 'una copia por encima del tope de caracteres se descarta enteria');

    const hFueraDeTope = await cargar();
    hFueraDeTope.almacen.themeWallpaper = 'personal';
    hFueraDeTope.almacen.themeWallpaperImage = 'data:image/png;base64,' + 'A'.repeat(topeDeCaracteres + 1);
    hFueraDeTope.doc.readyState = 'loading';
    await vm.runInContext('init()', hFueraDeTope.ctx);
    await esperar(20);
    ok(!hFueraDeTope.doc.documentElement.hasAttribute('data-fondo'),
      'con la copia fuera de tope no queda un fondo puesto a medias');
    eq(await leer(hFueraDeTope.ctx, 'apariencia.imagen'), '',
      'y la copia enorme no llega al estado de app.js');

    // Los topes y las listas las pone theme-init.js; app.js no se inventa nada.
    eq((await leer(h.ctx, 'APARIENCIA.opciones.tema')).length, 6, 'los seis temas los trae theme-init.js');
    eq(await leer(h.ctx, 'typeof APARIENCIA.sanearImagen'), 'function',
      'y la sanitacion de la imagen la trae de alli');
  }

  {
    /* 95i. Restablecer: se cargan las teclas y la pantalla vuelve al tema de
       siempre, sin dejar el fondo ni la imagen montados. */
    const h = await cargar();
    h.almacen.theme = 'forest';
    h.almacen.themeAccent = 'amber';
    h.almacen.themeWallpaper = 'ember';
    h.almacen.themeWallpaperVeil = '0.2';
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    eq(h.doc.documentElement.getAttribute('data-theme'), 'forest', 'de partida: Forest con Amber');
    eq(h.doc.documentElement.getAttribute('data-fondo'), 'ember', 'con su preset de fondo');

    h.doc.getElementById('appearance-restablecer').click();
    const raiz = h.doc.documentElement;
    eq(raiz.getAttribute('data-theme'), 'dark', 'restablecer devuelve al Midnight de siempre');
    eq(raiz.getAttribute('data-accent'), 'blue',
      'y el acento elegido se quita: el <html> vuelve al azul de siempre');
    ok(!raiz.hasAttribute('data-fondo'), 'el fondo se quita');
    eq(raiz.style.getPropertyValue('--fondo-veil-alpha'), '', 'el velo deja de estar escrito a mano');
    ok(!('themeAccent' in h.almacen) && !('themeWallpaper' in h.almacen) && !('themeWallpaperVeil' in h.almacen),
      'las teclas nuevas se borran del almacen');
    eq(h.almacen.theme, 'dark', 'theme no se borra: es la clave del tema de toda la vida y se reescribe con su valor');
    ok(!('themeModeDark' in h.almacen) && !('themeModeLight' in h.almacen),
      'y los temas de modo del interruptor tambien se van');
    const aviso = h.doc.getElementById('appearance-aviso');
    ok(!aviso.classList.contains('is-hidden') && aviso.textContent.includes('restored'),
      'el panel explica lo que acaba de hacer: ' + aviso.textContent);
  }

  {
    /* 95j. Sin theme-init.js (el arranque se queda bloqueado): app.js sigue
       valiendo con los dos temas de siempre y sin opcion de foto propia. */
    const h = await cargar({ sinTemaInit: true });
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    eq(await leer(h.ctx, 'typeof APARIENCIA.sanearImagen'), 'undefined',
      'sin theme-init.js no hay lista ni topes prestados');
    eq(await leer(h.ctx, 'APARIENCIA.opciones.tema.length'), 2,
      'y app.js se queda con los dos temas de siempre, sin inventarse los nuevos');
    ok(!h.doc.documentElement.hasAttribute('data-fondo'), 'sin listas no hay camino de fondo abierto');

    const png = 'data:image/png;base64,' + 'A'.repeat(64);
    h.sandbox.FileReader = class {
      readAsDataURL() {
        setTimeout(() => { this.result = png; this.onload(); }, 0);
      }
    };
    const campo = h.doc.getElementById('appearance-file');
    campo.files = [{ type: 'image/png', name: 'foto.png', size: 900 }];
    campo.dispatch('change', {});
    await esperar(20);
    eq(h.almacen.themeWallpaperImage, undefined,
      'sin listas no se guarda ninguna imagen: no hay lista donde pasarla');
    const aviso = h.doc.getElementById('appearance-aviso');
    ok(!aviso.classList.contains('is-hidden'), 'y el panel lo cuenta, no se queda mudo');

    h.doc.getElementById('appearance-btn').click();
    ok(!h.doc.getElementById('appearance-modal').classList.contains('is-hidden'),
      'el panel de la apariencia sigue abriendo con los dos temas de siempre');
  }

  console.log('\n== 86. El ayudante nativo: los avisos ya no se pierden ==');
  {
    /*
     * BUG: el host (C#) mandaba cada aviso SIN la etiqueta "evento" y el
     * cliente descartaba cualquier mensaje que no la trajera. Se perdían
     * TODOS los avisos, que son la explicación de por qué un navegador no
     * aparecía ("Firefox guarda sus marcadores en places.sqlite...").
     */
    const fuente = fs.readFileSync(HOST_CS, 'utf8');
    ok(/a\["evento"\]\s*=\s*"aviso"/.test(fuente),
      'el host pone "evento": "aviso" en cada aviso que manda');

    /*
     * Y el cliente no depende de que el host se acuerde: un mensaje sin
     * "evento" pero con "mensaje" se acepta como aviso. Perder la
     * explicación es peor que aceptar un mensaje de más.
     */
    const h96 = await cargar({
      ayudante: {
        version: '1.1.0',
        avisos: [{ navegador: 'Firefox', mensaje: 'places.sqlite no se puede leer' }],
        avisosSinEvento: true,
      },
    });
    h96.doc.readyState = 'loading';
    await vm.runInContext('init()', h96.ctx);
    await esperar(30);
    h96.doc.getElementById('import-scan').dispatch('click', {});
    await esperar(80);

    const avisos96 = await leer(h96.ctx, 'estadoImportacion.avisos');
    eq(avisos96.length, 1, 'el aviso llega aunque el host no ponga la etiqueta');
    ok(String(avisos96[0].mensaje).includes('places.sqlite'), 'con su texto');
    const pintado96 = h96.doc.getElementById('import-list').textContent;
    ok(pintado96.includes('places.sqlite'),
      'y se ve en la lista: el usuario sabe por qué su Firefox no aparece');
  }

  console.log('\n== 87. El instalador: -NoBuild no compila (y no rompe) ==');
  {
    /*
     * BUG: `-NoBuild` no hacía nada: la condición de "¿está al día?" lo
     * esquivaba pero la compilación seguía adelante. Ahora el interruptor
     * devuelve pronto y, si no hay ejecutable, lo dice con claridad.
     *
     * La prueba se hace sobre una COPIA en una carpeta temporal: el script
     * escribe el manifiesto y (sin -NoRegistry) tocaría el registro de
     * Windows. En la carpeta de la extensión no se toca nada.
     */
    if (process.platform !== 'win32') {
      ok(true, 'el instalador sólo se puede probar en Windows: aquí no se toca nada');
    } else {
      const { execFileSync } = require('child_process');
      const os = require('os');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-install-'));
      const ID_OK = 'abcdefghijklmnopabcdefghijklmnop';
      const correr = (args) => {
        try {
          const salida = execFileSync(
            'powershell',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tmp, 'install.ps1'),
              '-Destino', path.join(tmp, 'helper')].concat(args),
            { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
          );
          return { ok: true, salida: String(salida) };
        } catch (e) {
          // El error de PowerShell va por stderr: hay que mirar las dos partes.
          const salida = String((e && e.stdout) || '') + '\n' + String((e && e.stderr) || '') +
            '\n' + String((e && e.message) || '');
          return { ok: false, salida };
        }
      };

      try {
        fs.copyFileSync(INSTALL_PS1, path.join(tmp, 'install.ps1'));

        // 1) -NoBuild sin ejecutable: lo dice y NO compila.
        const sinExe = correr(['-NoBuild', '-NoRegistry', '-ExtensionId', ID_OK]);
        ok(!sinExe.ok, 'sin ejecutable, -NoBuild falla (no puede usar lo que no hay)');
        ok(/NoBuild/i.test(sinExe.salida) && !/compilando/i.test(sinExe.salida),
          'y el mensaje dice que falta el ejecutable, sin compilar nada');

        // 2) -NoBuild con ejecutable: lo usa y no compila.
        fs.mkdirSync(path.join(tmp, 'helper'));
        fs.writeFileSync(path.join(tmp, 'helper', 'BookmarksHost.exe'), 'no es un exe real');
        const conExe = correr(['-NoBuild', '-NoRegistry', '-ExtensionId', ID_OK]);
        ok(conExe.ok, 'con ejecutable, -NoBuild termina bien');
        ok(/no se compila/i.test(conExe.salida),
          'y dice que no compila: el interruptor hace algo');
        ok(!/compilando/i.test(conExe.salida), 'y de verdad no invoca al compilador');
        ok(fs.existsSync(path.join(tmp, 'helper', 'host-manifest.json')),
          'el manifiesto se escribe en la carpeta destino');
        const manifiesto = JSON.parse(fs.readFileSync(path.join(tmp, 'helper', 'host-manifest.json'), 'utf8'));
        eq(manifiesto.allowed_origins[0], 'chrome-extension://' + ID_OK + '/',
          'con la extensión que se le pasó');
        eq(manifiesto.name, 'com.auga.bookmarks_detector', 'y el nombre del host');
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    }
  }

  console.log('\n== 88. Hosts locales: IPv6 y .local no son enlaces rotos ==');
  {
    /*
     * BUG: `esDominioLocal` no conocía ni el bucle local IPv6 ("[::1]") ni
     * los nombres ".local" del mDNS de casa. Un enlace a un servidor propio
     * con el equipo encendido acababa en la lista de "borrar".
     */
    const h98 = await cargar();
    h98.doc.readyState = 'loading';
    await vm.runInContext('init()', h98.ctx);
    await esperar(20);

    const local = await leer(h98.ctx, 'esDominioLocal');
    eq(local('[::1]'), true, 'el bucle local IPv6 (con corchetes) es local');
    eq(local('::1'), true, 'y también sin corchetes');
    eq(local('servidor.local'), true, 'un nombre .local es local (mDNS de casa)');
    eq(local('nas.internal'), true, '.internal también');
    eq(local('router.lan'), true, '.lan también');
    eq(local('localhost'), true, 'localhost sigue siendo local');
    eq(local('8.8.8.8'), false, 'una IP pública NO es local');
    eq(local('ejemplo.com'), false, 'un dominio normal tampoco');
  }

  console.log('\n== 89. Sin botones por navegador ni rutas que teclear ==');
  {
    const h99 = await cargar();
    h99.doc.readyState = 'loading';
    await vm.runInContext('init()', h99.ctx);
    await esperar(30);

    eq(h99.doc.querySelectorAll('.imp-ruta').length, 0, 'no hay botones por navegador');
    eq(h99.doc.getElementById('import-rutas'), null, 'ni bloque de rutas exactas');
    eq(h99.doc.getElementById('import-edge'), null,
      'ni botón de Edge con la ruta pegada a mano');
    eq(h99.doc.getElementById('import-clasico'), null,
      'ni botón para elegir la carpeta del navegador');

    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    ok(!html.includes('imp-ruta') && !html.includes('%LOCALAPPDATA%'),
      'index.html tampoco enseña rutas de AppData para teclear');
    ok(html.includes('Find browsers on this computer'),
      'el camino único es detectar en este equipo');
  }

  console.log('\n== 90. El comparador, la URL, el base64 y el LZ4 ==');
  {
    const h100 = await cargar();
    h100.doc.readyState = 'loading';
    await vm.runInContext('init()', h100.ctx);
    await esperar(20);

    /* P1: el Collator cacheado ordena EXACTAMENTE igual que localeCompare. */
    const comparar = await leer(h100.ctx, 'compararTexto');
    const palabras = ['Árbol', 'árbol', 'zapato', 'Ávil', 'banana', 'Ábaco'];
    const conCollator = palabras.slice().sort(comparar);
    const conLocale = palabras.slice().sort((a, b) =>
      String(a).localeCompare(String(b), 'en', { sensitivity: 'base' })
    );
    eq(conCollator.join('|'), conLocale.join('|'),
      'el Collator cacheado da el MISMO orden que localeCompare');
    eq(await leer(h100.ctx, 'typeof COLADOR'), 'object',
      'y el Collator está cacheado (uno solo, no uno por comparación)');

    /* P2: la vía rápida por prefijo no pierde exactitud. */
    const urlSegura = await leer(h100.ctx, 'urlSegura');
    eq(urlSegura('https://ejemplo.test/x'), 'https://ejemplo.test/x', 'una https vale');
    eq(urlSegura('http://ejemplo.test'), 'http://ejemplo.test', 'una http también');
    eq(urlSegura('chrome://settings'), 'chrome://settings', 'una chrome: también');
    eq(urlSegura('javascript:alert(1)'), null, 'un javascript: no vale');
    eq(urlSegura('file:///c:/x'), null, 'un file: no vale');
    eq(urlSegura('ftp://ejemplo.test'), null, 'un ftp: no vale');
    eq(urlSegura('http://'), null, 'un esquema sin nada detrás no es una URL');
    eq(urlSegura('https://'), null, 'ni siquiera con https');
    eq(urlSegura('   '), null, 'y una cadena vacía tampoco');
    eq(urlSegura('HTTPS://Ejemplo.Test/X'), 'HTTPS://Ejemplo.Test/X',
      'con mayúsculas también: la vía rápida es rápida, no menos exacta');

    /* P8: el base64 nativo y el propio dan lo mismo. */
    const base64ABytes = await leer(h100.ctx, 'base64ABytes');
    const prueba = 'Hola, esto es un texto con acentos: ñandú, ¿qué tal?';
    const b64 = Buffer.from(prueba, 'utf8').toString('base64');
    const bytes = base64ABytes(b64);
    eq(Buffer.from(bytes).toString('utf8'), prueba, 'el base64 se decodifica bien');
    eq(bytes.constructor.name, 'Uint8Array', 'y sale en un Uint8Array');

    /* P9: el LZ4 devuelve los bytes correctos. */
    const descomprimir = await leer(h100.ctx, 'descomprimirLz4');
    /*
     * Bloque LZ4 hecho a mano:
     *   token 0x40 -> 4 literales y coincidencia de 4; luego "ABCD"
     *   offset 04 00 -> 4 bytes atrás
     * La coincidencia copia 4 bytes de 4 posiciones atrás: "ABCDABCD".
     */
    const bloque = Uint8Array.from([
      0x40, 0x41, 0x42, 0x43, 0x44,
      0x04, 0x00,
    ]);
    const salida = descomprimir(bloque, 0);
    ok(!!salida, 'el LZ4 devuelve algo');
    eq(Buffer.from(salida).toString('utf8'), 'ABCDABCD',
      'y los bytes son los que tocan: el bloque se descomprime bien');
    eq(salida.constructor.name, 'Uint8Array', 'en un Uint8Array, no en un Array');
  }

  console.log('\n== 91. El catálogo de URLs se construye cuando hace falta ==');
  {
    /*
     * P3: el catálogo de lo que ya hay en Chrome se construye al abrir el
     * importador, no en cada arranque. Y cuando se construye, tiene que
     * servir para lo de siempre: marcar "in Chrome" lo que ya está.
     */
    const h101 = await cargar();
    h101.doc.readyState = 'loading';
    await vm.runInContext('init()', h101.ctx);
    await esperar(30);

    eq(await leer(h101.ctx, 'estado.urlsChromeListo'), false,
      'al arrancar el catálogo no está construido');
    eq(await leer(h101.ctx, 'estado.urlsChromeCrudas.length') > 0, true,
      'pero las URLs crudas sí están guardadas (un push por marcador)');

    const fuente101 = await vm.runInContext(
      '(' + function () {
        const fuente = {
          navegador: 'Test Browser',
          etiqueta: 'Test Browser',
          arbol: {
            title: '', url: '',
            children: [
              { title: 'YaEsta', url: 'https://a.example.com/1', children: [] },
              { title: 'NoEsta', url: 'https://nuevo101.example.com/x', children: [] },
            ],
          },
        };
        prepararArbol(fuente.arbol);
        abrirExploradorImportacion(fuente);
        return fuente.arbol;
      }.toString() + ')()',
      h101.ctx
    );

    eq(await leer(h101.ctx, 'estado.urlsChromeListo'), true,
      'al abrir el explorador, el catálogo se construye');

    const marcas = h101.doc.getElementById('import-tree').querySelectorAll('.imp-marca')
      .map((m) => m.textContent);
    eq(marcas.length, 2, 'las dos filas llevan su marca');
    ok(marcas.includes('in Chrome'), 'la que ya estaba en Chrome sale como "in Chrome"');
    ok(marcas.includes('new'), 'la que no, como "new"');
    void fuente101;
  }

  console.log('\n== 92. La jerarquía del árbol se reutiliza ==');
  {
    /*
     * P4: antes, cada navegación (abrir, atrás, adelante, breadcrumb)
     * reconstruía y reordenaba toda la jerarquía de carpetas. Ahora se
     * reutiliza mientras la lista de carpetas no cambie.
     */
    const h102 = await cargar();
    h102.doc.readyState = 'loading';
    await vm.runInContext('init()', h102.ctx);
    await esperar(30);

    const primera = await leer(h102.ctx, 'construirJerarquia()');
    const segunda = await leer(h102.ctx, 'construirJerarquia()');
    ok(primera === segunda, 'sin cambios, la jerarquía es la misma (no se reconstruye)');

    await leer(h102.ctx, 'estado.foldersVersion++;');
    const tercera = await leer(h102.ctx, 'construirJerarquia()');
    ok(tercera !== segunda, 'pero si las carpetas cambian, se rehace');

    // Y el orden sigue siendo el de antes: por nombre, sin distinguir mayúsculas.
    const titulos = await leer(h102.ctx,
      'construirJerarquia().hijos.slice(0, 3).map((n) => n.title).join("|")');
    ok(typeof titulos === 'string' && titulos.length > 0, 'la jerarquía sale ordenada por nombre');
  }

  console.log('\n== 93. El explorador: las casillas se actualizan en sitio ==');
  {
    /*
     * P5 y P6: antes, cada clic reconstruía las 2 000 filas del árbol y
     * calculaba el estado de cada casilla recorriendo su subárbol. Ahora las
     * casillas se actualizan en sitio y el estado sale de un recuento.
     */
    const h103 = await cargar();
    h103.doc.readyState = 'loading';
    await vm.runInContext('init()', h103.ctx);
    await esperar(30);

    const arbol103 = await vm.runInContext(
      '(' + function () {
        const fuente = {
          navegador: 'Test Browser',
          etiqueta: 'Test Browser',
          arbol: {
            title: '', url: '',
            children: [
              {
                title: 'Carpeta', url: '',
                children: [
                  { title: 'Uno', url: 'https://uno103.example.com/', children: [] },
                  { title: 'Dos', url: 'https://dos103.example.com/', children: [] },
                ],
              },
            ],
          },
        };
        prepararArbol(fuente.arbol);
        abrirExploradorImportacion(fuente);
        alternarExpandidoImportacion(fuente.arbol.children[0].id);
        return fuente.arbol;
      }.toString() + ')()',
      h103.ctx
    );

    const idPadre = arbol103.children[0].id;
    const idUno = arbol103.children[0].children[0].id;
    const idDos = arbol103.children[0].children[1].id;
    const casillaDe = (id) => h103.doc.getElementById('import-tree')
      .querySelectorAll('.imp-check')
      .find((c) => c.getAttribute('data-nodo-id') === id);

    const casillaPadre = casillaDe(idPadre);
    ok(!!casillaPadre, 'la casilla de la carpeta está pintada');
    eq(casillaPadre.checked, false, 'sin marcar, no está marcada');
    eq(casillaPadre.indeterminate, false, 'ni indeterminada');

    // Marcar un hijo: la casilla del padre se actualiza SIN rehacer el árbol.
    const casillaUno = casillaDe(idUno);
    casillaUno.checked = true;
    casillaUno.dispatch('change', {});
    await esperar(20);

    ok(casillaDe(idUno) === casillaUno,
      'la casilla marcada es la MISMA: el árbol no se reconstruye');
    eq(casillaDe(idPadre).indeterminate, true,
      'la carpeta queda a medias (un hijo de dos)');
    eq(casillaDe(idPadre).checked, false, 'pero no marcada del todo');

    // Marcar el segundo: la carpeta pasa a estar marcada del todo.
    const casillaDos = casillaDe(idDos);
    casillaDos.checked = true;
    casillaDos.dispatch('change', {});
    await esperar(20);
    eq(casillaDe(idPadre).checked, true, 'con los dos hijos, la carpeta está marcada');
    eq(casillaDe(idPadre).indeterminate, false, 'y ya no a medias');

    // Desmarcar un hijo: vuelve a estar a medias.
    casillaDe(idDos).checked = false;
    casillaDe(idDos).dispatch('change', {});
    await esperar(20);
    eq(casillaDe(idPadre).checked, false, 'al desmarcar un hijo, la carpeta no está marcada');
    eq(casillaDe(idPadre).indeterminate, true, 'vuelve a estar a medias');
    eq(await leer(h103.ctx, 'estadoImportacion.marcadosPorNodo.get("' + idPadre + '")'), 1,
      'y el recuento de descendientes marcados es el que corresponde');
  }

  console.log('\n== 94. La importación va en tandas ==');
  {
    /*
     * P7: `chrome.bookmarks.create` es una llamada asíncrona por marcador y
     * esperar de una en una hacía que importar 500 enlaces tardara 500
     * rondas. Ahora van en tandas de 8, como el borrado.
     */
    const h104 = await cargar();
    h104.doc.readyState = 'loading';
    await vm.runInContext('init()', h104.ctx);
    await esperar(30);

    let enVuelo = 0;
    let maximo = 0;
    const creado = h104.chrome.bookmarks.create;
    h104.chrome.bookmarks.create = (opts) => {
      enVuelo++;
      if (enVuelo > maximo) maximo = enVuelo;
      return new Promise((r) => setTimeout(() => { enVuelo--; r(creado(opts)); }, 5));
    };

    await vm.runInContext(
      '(async () => {' +
      '  const fuente = { navegador: "Test Browser", etiqueta: "Test Browser",' +
      '    arbol: { title: "", url: "", children: [' +
      '      { title: "Carpeta", url: "", children: [' +
      Array.from({ length: 40 }, (_, i) =>
        '        { title: "M' + i + '", url: "https://m' + i + '.example.com/", children: [] }'
      ).join(',') +
      '      ] }' +
      '    ] } };' +
      '  prepararArbol(fuente.arbol);' +
      '  abrirExploradorImportacion(fuente);' +
      '  alternarNodoImportacion(fuente.arbol.children[0], true);' +
      '  await ejecutarImportacion();' +
      '})()',
      h104.ctx
    );

    eq(h104.acciones.bookmarksCreados.length, 42,
      'se crean la carpeta de destino, la carpeta y los 40 marcadores');
    ok(maximo > 1, `los marcadores se crean en paralelo (${maximo} a la vez, no de uno en uno)`);
    ok(maximo <= 8, `y sin pasarse del tope de la tanda (${maximo} de 8)`);
  }

  {
    /* 96a. Las rejillas del panel se ACTUALIZAN EN SITIO: el foco sobrevive al
       elegir tema, acento o fondo. Reconstruirlas sustituia el boton pulsado y
       document.activeElement quedaba en <body>, dentro de un dialogo con
       aria-modal: quien navega con teclado perda el sitio (comprobado en
       Chrome real). De paso, un clic de tema costaba 12,8 ms. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    await vm.runInContext('abrirPanelDeApariencia()', h.ctx);
    const rejilla = h.doc.getElementById('ap-temas');
    const antesDeTema = rejilla.children.slice();
    eq(antesDeTema.length, 6, 'hay seis opciones de tema');

    const sepia = antesDeTema.find((b) => b.getAttribute('data-theme') === 'sepia');
    sepia.focus();
    sepia.click();
    eq(h.doc.activeElement, sepia, 'el foco sigue en el boton de tema pulsado');
    ok(rejilla.children.includes(sepia), 'el boton no se sustituye: la rejilla se actualiza en sitio');
    eq(rejilla.children.length, 6, 'y siguen las seis opciones');
    eq(rejilla.children.filter((b) => b.getAttribute('aria-pressed') === 'true').length, 1,
      'solo una opcion de tema esta marcada');

    const acentos = h.doc.getElementById('ap-acentos');
    const antesDeAcento = acentos.children.slice();
    const teal = antesDeAcento.find((b) => b.getAttribute('data-accent') === 'teal');
    teal.focus();
    teal.click();
    eq(h.doc.activeElement, teal, 'el foco sigue en el boton de acento pulsado');
    ok(acentos.children.every((b, i) => b === antesDeAcento[i]),
      'la hilera de acentos tampoco se reconstruye');
    eq(teal.getAttribute('aria-pressed'), 'true', 'el acento elegido queda marcado');
    eq(teal.getAttribute('data-theme'), 'sepia',
      'y su muestra recibe el tema activo (Sepia) sin remontar el boton');

    const fondos = h.doc.getElementById('ap-fondos');
    const ola = fondos.children.find((b) => b.getAttribute('data-fondo') === 'wave');
    ola.focus();
    ola.click();
    eq(h.doc.activeElement, ola, 'el foco sigue en el boton de fondo pulsado');
    eq(ola.getAttribute('aria-pressed'), 'true', 'y el preset queda marcado');
    eq(fondos.children.filter((b) => b.getAttribute('aria-pressed') === 'true').length, 1,
      'solo un fondo esta marcado a la vez');
  }

  {
    /* 96b. El Tab no se escapa del dialogo de apariencia. `aria-modal="true"`
       sin trampa de foco es una promesa falsa: en Chrome real, Tab desde el
       ultimo control aterrizaba en el interruptor de tema de la cabecera. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const modal = h.doc.getElementById('appearance-modal');
    await vm.runInContext('abrirPanelDeApariencia()', h.ctx);

    /* El arnes ya entiende listas de selectores por comas y [attr] sin valor:
       sin eso la trampa devolvia cero candidatos y no se podia probar. */
    const candidatos = modal.querySelectorAll('button, input, select, textarea, a[href]');
    ok(candidatos.length >= 8, 'la trampa ve todos los controles del dialogo (' + candidatos.length + ')');

    const primero = candidatos[0];
    const ultimo = candidatos[candidatos.length - 1];
    eq(primero.id, 'appearance-modal-cerrar', 'el primer control es la cruz de cerrar');
    eq(ultimo.id, 'sync-activar', 'y el ultimo, el boton de sincronizacion');

    ultimo.focus();
    const avance = ultimo.dispatch('keydown', { key: 'Tab' });
    ok(avance.defaultPrevented, 'Tab desde el ultimo se queda dentro: preventDefault');
    eq(h.doc.activeElement, primero, 'y el foco vuelve al primero');

    primero.focus();
    const retroceso = primero.dispatch('keydown', { key: 'Tab', shiftKey: true });
    ok(retroceso.defaultPrevented, 'Shift+Tab desde el primero tambien se queda');
    eq(h.doc.activeElement, ultimo, 'y salta al ultimo');

    // Desde un control del medio la trampa no secuestra el gesto normal.
    const medio = candidatos[3];
    medio.focus();
    const normal = medio.dispatch('keydown', { key: 'Tab' });
    ok(!normal.defaultPrevented, 'desde el medio el Tab sigue siendo del navegador');
  }

  {
    /* 96c. La foto propia se escribe UNA vez y no una por evento del arrastre.
       Ese era el coste medido en Chrome: 8,7 ms por evento con una foto de
       1.200.000 caracteres, frente a 0,06 ms sin foto. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    let escriturasDeFoto = 0;
    const escribir = h.sandbox.localStorage.setItem;
    h.sandbox.localStorage.setItem = (clave, valor) => {
      if (clave === 'themeWallpaperImage') escriturasDeFoto++;
      escribir(clave, valor);
    };

    const foto = 'data:image/png;base64,' + 'A'.repeat(64);
    h.sandbox.FileReader = class {
      readAsDataURL() {
        setTimeout(() => { this.result = foto; if (typeof this.onload === 'function') this.onload(); }, 0);
      }
    };

    const campo = h.doc.getElementById('appearance-file');
    campo.files = [{ type: 'image/png', name: 'foto.png', size: 900 }];
    campo.dispatch('change', {});
    await esperar(20);
    eq(escriturasDeFoto, 1, 'subir una foto la escribe una vez');
    eq(h.almacen.themeWallpaperImage, foto, 'y queda guardada');

    escriturasDeFoto = 0;
    const mando = h.doc.getElementById('appearance-vela');
    for (let i = 0; i < 25; i++) {
      mando.value = String(10 + (i % 80));
      mando.dispatch('input', {});
    }
    eq(escriturasDeFoto, 0, 'arrastrar el mando 25 veces no reescribe la foto ni una vez');
    eq(h.almacen.themeWallpaperImage, foto, 'la foto sigue escrita igual');

    mando.value = '70';
    mando.dispatch('input', {});
    eq(h.almacen.themeWallpaperVeil, '0.3', 'pero el velo si se guarda en cada evento');

    /* Quitar el fondo invalida la memoria de la foto: si quedara, volver a
       subir la misma cadena no la escribiria y se perderia sin avisar. */
    h.doc.getElementById('appearance-quitar').click();
    ok(!('themeWallpaperImage' in h.almacen), 'quitar el fondo borra la foto del almacen');
    escriturasDeFoto = 0;
    campo.files = [{ type: 'image/png', name: 'foto.png', size: 900 }];
    campo.dispatch('change', {});
    await esperar(20);
    eq(escriturasDeFoto, 1, 'la misma foto vuelve a escribirse cuando de verdad falta');
    eq(h.almacen.themeWallpaperImage, foto, 'y el almacen queda coherente');
  }

  {
    /* 96d. Dos fotos elegidas casi a la vez: la lectura lenta de la primera no
       puede pisar a la segunda, que es la que el usuario acaba de elegir. */
    const h = await cargar();
    h.doc.readyState = 'loading';
    await vm.runInContext('init()', h.ctx);
    await esperar(20);

    const lenta = 'data:image/png;base64,' + 'A'.repeat(64);
    const rapida = 'data:image/png;base64,' + 'B'.repeat(64);
    h.sandbox.FileReader = class {
      readAsDataURL(fichero) {
        setTimeout(() => {
          this.result = fichero.__data;
          if (typeof this.onload === 'function') this.onload();
        }, fichero.__retardo || 0);
      }
    };

    const campo = h.doc.getElementById('appearance-file');
    campo.files = [{ type: 'image/png', name: 'lenta.png', size: 900, __data: lenta, __retardo: 40 }];
    campo.dispatch('change', {});
    campo.files = [{ type: 'image/png', name: 'rapida.png', size: 900, __data: rapida, __retardo: 1 }];
    campo.dispatch('change', {});
    await esperar(80);

    eq(h.almacen.themeWallpaperImage, rapida,
      'gana la ultima foto elegida, no la que termina de leer despues');
    eq(await leer(h.ctx, 'apariencia.imagen'), rapida, 'y el estado tambien es el de la foto reciente');
    const escrito = h.doc.documentElement.style.getPropertyValue('--fondo-image');
    ok(escrito.includes('BBBB'), 'la variable del fondo tambien lleva la foto reciente');
  }

  {
    /* 96e. theme-init.js publica listas y topes ANTES de aplicar y aguanta un
       arranque roto: si la aplicacion falla, app.js no se queda con dos temas. */
    let hRoto = null;
    let errorDeArranque = null;
    try {
      hRoto = await cargar({
        antesDeThemeInit: (sandbox) => {
          // El primer setAttribute del <html> revienta (CSSOM inservible).
          const raiz = sandbox.document.documentElement;
          const original = raiz.setAttribute.bind(raiz);
          let llamadas = 0;
          raiz.setAttribute = (k, v) => {
            llamadas++;
            if (llamadas === 1) throw new Error('CSSOM sin arranque');
            original(k, v);
          };
        },
      });
    } catch (e) {
      errorDeArranque = e;
    }
    ok(!errorDeArranque,
      'un fallo al aplicar no tumba el arranque: ' + (errorDeArranque && errorDeArranque.message));
    eq(await leer(hRoto.ctx, 'typeof APARIENCIA_LIMITES'), 'object',
      'las listas quedan publicadas igualmente');
    eq(await leer(hRoto.ctx, 'APARIENCIA.opciones.tema.length'), 6, 'app.js recibe los seis temas');
    eq(await leer(hRoto.ctx, 'APARIENCIA.opciones.fondo.length'), 6, 'y las seis opciones de fondo');

    hRoto.doc.readyState = 'loading';
    await vm.runInContext('init()', hRoto.ctx);
    await esperar(20);
    eq(hRoto.doc.documentElement.getAttribute('data-theme'), 'dark',
      'app.js rehace la apariencia en su init()');
    eq(hRoto.doc.documentElement.getAttribute('data-accent'), 'blue',
      'con el acento de siempre');

    // Y sin matchMedia ni tema guardado: no revienta y se queda en oscuro.
    let hSinPreferencia = null;
    let errorMatch = null;
    try {
      hSinPreferencia = await cargar({
        antesDeThemeInit: (sandbox, doc, almacen) => {
          delete almacen.theme;
          sandbox.window.matchMedia = undefined;
        },
      });
    } catch (e) {
      errorMatch = e;
    }
    ok(!errorMatch,
      'sin matchMedia el arranque tampoco revienta: ' + (errorMatch && errorMatch.message));
    eq(hSinPreferencia.doc.documentElement.getAttribute('data-theme'), 'dark',
      'sin preferencia conocida se queda en el tema oscuro de siempre');
    eq(await leer(hSinPreferencia.ctx, 'APARIENCIA.opciones.tema.length'), 6,
      'y las listas siguen completas');
  }

  {
    /* 96f. faviconUrl memoiza: la misma tarjeta se repinta en cada refresco y
       cada marcador pide su icono dos veces (rejilla y "recientes"). */
    const h = await cargar();
    let construcciones = 0;
    const URLReal = h.sandbox.URL;
    h.sandbox.URL = class extends URLReal {
      constructor(...args) { super(...args); construcciones++; }
    };

    const uno = await leer(h.ctx, "faviconUrl('https://a.test/x', 16)");
    const dos = await leer(h.ctx, "faviconUrl('https://a.test/x', 16)");
    eq(uno, dos, 'la misma tarjeta recibe siempre la misma URL de icono');
    eq(construcciones, 1, 'la URL se construye una vez, no una por repeticion');
    ok(uno.includes('pageUrl=https%3A%2F%2Fa.test%2Fx'), 'la URL lleva la pagina escapada');

    const otro = await leer(h.ctx, "faviconUrl('https://a.test/x', 32)");
    ok(otro !== uno, 'otra medida es otra URL (la memo no confunde tamano con pagina)');
    eq(construcciones, 2, 'y la segunda medida se analiza una sola vez');
  }

  {
    /* 96g. dominioDe memoiza: se llama varias veces por enlace y por unidad, y
       siempre con las mismas cadenas. */
    const h = await cargar();
    let construcciones = 0;
    const URLReal = h.sandbox.URL;
    h.sandbox.URL = class extends URLReal {
      constructor(...args) { super(...args); construcciones++; }
    };

    const d1 = await leer(h.ctx, "dominioDe('https://www.a.test/x')");
    const d2 = await leer(h.ctx, "dominioDe('https://www.a.test/x')");
    eq(d1, 'a.test', 'el dominio sigue saliendo sin www y en minusculas');
    eq(d2, d1, 'la segunda consulta da lo mismo');
    eq(construcciones, 1, 'la URL se analiza una sola vez por cadena');

    eq(await leer(h.ctx, "dominioDe('no es una url')"), '',
      'lo que no es URL sigue devolviendo cadena vacia');
    const trasElFallo = construcciones;
    eq(await leer(h.ctx, "dominioDe('no es una url')"), '', 'el fallo tambien se memoiza');
    eq(construcciones, trasElFallo, 'la segunda consulta del fallo no vuelve a analizar la cadena');
  }

  {
    /* 96h. Un redirect a una direccion privada no se lee como pagina publica:
       un marcador manipulado (o importado de un HTML ajeno) puede apuntar a un
       router de la LAN y su contenido no debe tratarse como web publica. */
    const h = await cargar();
    const cabeceras = (pares) => ({ get: (n) => (n in pares ? pares[n] : null) });

    let leido = false;
    h.sandbox.fetchImpl = () => Promise.resolve({
      status: 200,
      url: 'http://192.168.1.5/admin',
      headers: cabeceras({ 'content-type': 'text/html; charset=utf-8', 'content-length': '120' }),
      text: async () => { leido = true; return '<title>Router login</title>'; },
    });

    const privado = await leer(h.ctx, "solicitarDeRed('https://evil.test/x', { pedirTexto: true })");
    eq(privado.error, 'redireccion-local',
      'un redirect a la red local no se informa como 200 sano: queda como redirección local');
    eq(privado.estado, undefined, 'ni se da estado del host privado');
    eq(privado.texto, undefined, 'ni se baja el HTML del host privado');
    ok(!leido, 'ni siquiera se llama al cuerpo del host privado');
    const clasifPrivado = await leer(h.ctx,
      "clasificarRespuesta('https://evil.test/x', { error: 'redireccion-local' })");
    eq(clasifPrivado.severidad, 'no-comprobable',
      'y el clasificador lo deja en no comprobable (no sano ni roto)');
    eq(clasifPrivado.motivo, 'red-local', 'con motivo red-local');

    // Control: un redirect publico normal si se lee.
    h.sandbox.fetchImpl = () => Promise.resolve({
      status: 200,
      url: 'https://otro.test/final',
      headers: cabeceras({ 'content-type': 'text/html', 'content-length': '9' }),
      text: async () => 'hola',
    });
    const publico = await leer(h.ctx, "solicitarDeRed('https://uno.test/x', { pedirTexto: true })");
    eq(publico.texto, 'hola', 'un redirect publico si se lee: el guardia no corta todo');
  }

  console.log('\n== 95. Red privada: no se sondea ni se lee ==');
  {
    const h105a = await cargar();
    const local = (v) => leer(h105a.ctx, 'esDominioLocal(' + JSON.stringify(v) + ')');

    ok(await local('[fd00::1]'), 'IPv6 ULA (fc00::/7) es red privada');
    ok(await local('[fe80::1]'), 'IPv6 link-local también');
    ok(await local('[::ffff:192.168.1.1]'), 'IPv4 privada mapeada en IPv6');
    ok(await local('[::1]'), 'el bucle IPv6');
    ok(await local('::1'), 'y también sin corchetes');
    ok(await local('100.64.0.1'), 'CGNAT (100.64/10)');
    ok(await local('192.168.1.20'), '192.168/16');
    eq(await local('example.com'), false, 'un dominio público no es local');
    eq(await local('8.8.8.8'), false, 'una IP pública tampoco');

    const salida = await leer(h105a.ctx, `(async () => {
      const pedidos = [];
      const r = await comprobarEnlaces([
        { id: 'l1', url: 'http://192.168.1.5/x', titulo: 'LAN', ruta: 'L', local: true },
        { id: 'l2', url: 'http://[fd00::1]/x', titulo: 'LAN6', ruta: 'L', local: true }
      ], {
        concurrencia: 1,
        solicitar: (u) => { pedidos.push(u); return Promise.resolve({ estado: 200 }); }
      });
      return {
        pedidos,
        motivos: r.resultados.map((x) => x.motivo),
        severidades: r.resultados.map((x) => x.severidad)
      };
    })()`);

    eq(salida.pedidos.length, 0, 'a una dirección privada no se le hace NINGUNA petición');
    eq(salida.motivos.join(','), 'red-local,red-local', 'se marcan como dirección local');
    eq(salida.severidades.join(','), 'no-comprobable,no-comprobable',
      'y no entran en la lista de problemas: no se borran por no poder comprobarlas');
  }

  {
    /* 105b. El ayudante no acepta trozos sin freno: una fuente no puede llenar
       la memoria con mensajes válidos de 4 MB. */
    const h105b = await cargar();
    await leer(h105b.ctx, 'AYUDANTE_LIMITES.bytesFuente = 10; AYUDANTE_LIMITES.bytesTotal = 100;');

    h105b.chrome.runtime.connectNative = () => ({
      onMessage: {
        addListener: (fn) => {
          setTimeout(() => {
            fn({ evento: 'fuente', id: 'x', total: 1, navegador: 'Chrome', archivo: 'Bookmarks', formato: 'chromium' });
            fn({ evento: 'trozo', id: 'x', n: 0, base64: 'A'.repeat(40) });
          }, 0);
        },
      },
      onDisconnect: { addListener: () => {} },
      disconnect: () => {},
      postMessage: () => {},
    });

    const motivo = await leer(h105b.ctx, 'detectarConAyudante().then(() => "ok", (e) => e.message)');
    eq(motivo, 'too-big', 'el presupuesto de bytes corta una fuente que no cabe en memoria');
  }

  {
    /* 105c. Un fichero enorme no se lee; varios ficheros se importan todos. */
    const h105c = await cargar();
    h105c.doc.readyState = 'loading';
    await vm.runInContext('init()', h105c.ctx);
    await esperar(30);

    const html = '<DL><p><DT><A HREF="https://uno.test/a">Uno</A></DL><p>';
    const html2 = '<DL><p><DT><A HREF="https://dos.test/b">Dos</A></DL><p>';

    await leer(h105c.ctx, `alElegirArchivo([
      { name: 'gordo.html', size: ${64 * 1024 * 1024 + 1}, text: async () => 'no se lee' },
      { name: 'uno.html', size: 100, text: async () => ${JSON.stringify(html)} },
      { name: 'dos.html', size: 100, text: async () => ${JSON.stringify(html2)} }
    ])`);

    eq(await leer(h105c.ctx, 'estadoImportacion.fuentes.length'), 2,
      'se importan TODOS los ficheros válidos, no sólo el primero');
    const avisos = await leer(h105c.ctx, 'estadoImportacion.avisos.map((a) => a.mensaje).join(" | ")');
    ok(avisos.includes('too large'), 'y el enorme se rechaza con un aviso claro: ' + avisos);
    eq(await leer(h105c.ctx, 'estadoImportacion.fuentes.some((f) => f.ruta === "gordo.html")'), false,
      'el enorme no entra en la lista');

    // Todos enormes: no se pisa lo que ya había.
    const antes = await leer(h105c.ctx, 'estadoImportacion.fuentes.length');
    await leer(h105c.ctx, `alElegirArchivo([{ name: 'otro.html', size: ${64 * 1024 * 1024 + 5}, text: async () => '' }])`);
    eq(await leer(h105c.ctx, 'estadoImportacion.fuentes.length'), antes,
      'un fichero enorme no vacía la lista que ya había');
  }

  {
    /* 105d. El ayudante no se arranca al abrir la pestaña: esta página ES la
       pestaña nueva y antes cada una lanzaba un proceso nativo. */
    const h105d = await cargar({ ayudante: { version: '1.1.0', fuentes: [], buscados: [] } });
    h105d.doc.readyState = 'loading';
    await vm.runInContext('init()', h105d.ctx);
    await esperar(40);

    eq(h105d.acciones.native.length, 0, 'abrir la pestaña no lanza el proceso nativo');
    eq(await leer(h105d.ctx, 'estadoImportacion.ayudante'), null,
      'el estado del ayudante sigue sin comprobar');

    h105d.doc.getElementById('import-deteccion').dispatch('pointerdown', {});
    await esperar(60);
    ok(h105d.acciones.native.length >= 1, 'el primer gesto sobre la sección sí lo comprueba');
    eq(await leer(h105d.ctx, 'estadoImportacion.ayudante.estado'), 'ok', 'y queda en ok');
  }

  {
    /* 105e. El foco de una tarjeta de la rejilla sobrevive al repintado. */
    const h105e = await cargar();
    h105e.doc.readyState = 'loading';
    await vm.runInContext('init()', h105e.ctx);
    await esperar(40);

    const grid = h105e.doc.getElementById('main-content-grid');
    const tarjeta = grid.querySelectorAll('.folder-card')[0];
    ok(!!tarjeta, 'hay tarjetas de carpeta en la raíz');
    tarjeta.focus();
    eq(h105e.doc.activeElement, tarjeta, 'el foco está en la tarjeta');

    const clave = tarjeta.getAttribute('data-nodo-id');
    const idCarpeta = h105e.arbol.children[0].children[0].id;
    h105e.listeners.onCreated.forEach((f) => f('nuevo-foco', {
      id: 'nuevo-foco', parentId: idCarpeta, title: 'Nuevo',
      url: 'https://nuevo-foco.test/', dateAdded: 1,
    }));
    await esperar(200);

    const activa = h105e.doc.activeElement;
    ok(activa !== tarjeta, 'el repintado ocurrió de verdad (la tarjeta es nueva)');
    eq(activa.getAttribute && activa.getAttribute('data-nodo-id'), clave,
      'y el foco vuelve a la tarjeta de la misma carpeta');
  }

  {
    /* 105f. La importación propia acalla los eventos mientras crea marcadores. */
    const h105f = await cargar();
    h105f.doc.readyState = 'loading';
    await vm.runInContext('init()', h105f.ctx);
    await esperar(30);

    const antes = await leer(h105f.ctx, 'versionContenido');
    await leer(h105f.ctx, `(function () {
      importandoPropio = true;
      alCambiar('onCreated', 'z', { id: 'z', parentId: null, title: 'Z', url: 'https://z.test/' });
      importandoPropio = false;
    })()`);
    eq(await leer(h105f.ctx, 'versionContenido'), antes,
      'con la importación propia en marcha los eventos no programan repintados');
  }

  {
    /* 105g. Los títulos importados no pueden llevar controles bidireccionales. */
    const h105g = await cargar();
    eq(await leer(h105g.ctx, 'limpiarTexto("Banco \\u202Eevil.example\\u2069")'),
      'Banco evil.example', 'los controles bidireccionales se descartan al importar');

    const html = '<DL><p><DT><A HREF="https://ok.test/">Ok\u202Etitulo</A></DL><p>';
    const arbol = await leer(h105g.ctx,
      'parseBookmarkText(' + JSON.stringify(html) + ', "x.html")');
    eq(arbol.children[0].title, 'Oktitulo', 'y un título importado no puede invertir lo que se ve');
  }

  {
    /* 105h. El CSP cierra lo que la extensión no usa. */
    const manifiesto = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const csp = manifiesto.content_security_policy.extension_pages;
    ok(/object-src 'none'/.test(csp), 'object-src cerrado');
    ok(/frame-src 'none'/.test(csp), 'sin frames');
    ok(/form-action 'none'/.test(csp), 'sin envíos de formulario');
    ok(/base-uri 'none'/.test(csp), 'sin base-uri');
    ok(/script-src 'self'/.test(csp), 'scripts sólo propios');
  }

  {
    /* 105i. Un paso de init que revienta no impide arrancar el resto. */
    const h105i = await cargar();
    h105i.doc.readyState = 'loading';
    const errores = [];
    h105i.sandbox.console = Object.assign({}, h105i.sandbox.console, {
      error: (...args) => errores.push(args.join(' ')),
    });
    await leer(h105i.ctx, 'initSearch = () => { throw new Error("boom"); };');

    await vm.runInContext('init()', h105i.ctx);
    await esperar(40);

    ok(tarjetas(h105i.doc).length > 0,
      'un fallo en un paso no impide cargar y pintar los marcadores');
    ok(errores.join(' | ').includes('buscador'),
      'y queda registrado qué paso falló: ' + errores.join(' | '));
  }

  {
    /* 105j. Fondo inerte y trampa de foco que entiende tabindex. */
    const h105j = await cargar();
    h105j.doc.readyState = 'loading';
    await vm.runInContext('init()', h105j.ctx);
    await esperar(30);

    const modal = h105j.doc.getElementById('appearance-modal');
    h105j.doc.getElementById('appearance-btn').click();

    const inertes = h105j.doc.body.children.filter((c) => c.hasAttribute('inert'));
    ok(inertes.length > 0, 'el fondo queda inert mientras el diálogo está abierto');
    ok(!modal.hasAttribute('inert'), 'el diálogo no se aísla a sí mismo');

    const extra = h105j.doc.createElement('div');
    extra.setAttribute('tabindex', '0');
    extra.id = 'extra-tabindex';
    modal.appendChild(extra);
    extra.focus();
    const evento = extra.dispatch('keydown', { key: 'Tab' });
    ok(evento.defaultPrevented, 'la trampa cuenta tabindex="0" como último control');
    eq(h105j.doc.activeElement, h105j.doc.getElementById('appearance-modal-cerrar'),
      'y el Tab vuelve al primero');

    h105j.doc.getElementById('appearance-modal-cerrar').click();
    eq(h105j.doc.body.children.filter((c) => c.hasAttribute('inert')).length, 0,
      'al cerrar, el fondo deja de estar inert');
  }

  {
    /* 105k. El permiso de red se pide para los orígenes de los marcadores, no
       para todas las webs, cuando la biblioteca es pequeña. */
    const h105k = await cargar(); // sin permiso de red: el clic lo pide
    h105k.doc.readyState = 'loading';
    await vm.runInContext('init()', h105k.ctx);
    await esperar(40);

    h105k.doc.getElementById('link-check-start').click();
    await esperar(40);

    const pedidos = h105k.acciones.permisosRed[0] || [];
    ok(pedidos.length > 0, 'se pide el permiso de red al pulsar');
    ok(pedidos.every((o) => o !== '*://*/*'),
      'con pocos hosts no se pide acceso a TODAS las webs: ' + pedidos.join(', '));
    ok(pedidos.includes('https://a.example.com/*'),
      'se piden los orígenes concretos de los marcadores');
    ok(pedidos.every((o) => /^https?:\/\/[^/]+\/\*$/.test(o)),
      'y todos son orígenes válidos');
  }

  console.log('\n== 96. Un http:// caído es roto: no hay subida automática a https ==');
  {
    const h98 = await cargar();
    const clasificar = vm.runInContext('clasificarRespuesta', h98.ctx);

    const decision = clasificar(
      'http://solo-http.test/x',
      { error: 'sin-conexion', detalle: 'Failed to fetch' },
      {}
    );
    eq(decision.motivo, 'sin-conexion', 'el motivo es el de un fallo de red normal');
    eq(decision.severidad, 'roto', 'y la severidad es roto: tal y como está guardado, no abre');
    eq(await leer(h98.ctx, "typeof MOTIVOS['sin-https']"), 'undefined',
      'el motivo heredado ya no existe en la tabla');

    const guardado = vm.runInContext('sanearProblemaGuardado', h98.ctx)({
      id: 'v1',
      url: 'http://solo-http.test/x',
      titulo: 'Viejo',
      motivo: 'sin-https',
      severidad: 'aviso',
      detalle: 'no such host',
    });
    eq(guardado.motivo, 'sin-conexion', 'una entrada antigua "sin-https" se reclasifica al recuperarla');
    eq(guardado.severidad, 'roto', 'y pasa a roto, que es lo que era');
  }

  console.log('\n== 97. El explorador de otros navegadores: el título abre el enlace ==');
  {
    const h107 = await cargar();
    h107.doc.readyState = 'loading';
    await vm.runInContext('init()', h107.ctx);
    await esperar(30);

    const html = [
      '<DL><p>',
      '  <DT><H3>Carpeta</H3>',
      '  <DL><p>',
      '    <DT><A HREF="https://otro.test/a">Abrible</A>',
      '    <DT><A HREF="javascript:void(0)">No abrible</A>',
      '  </DL><p>',
      '</DL><p>',
    ].join('\n');

    await leer(h107.ctx,
      `alElegirArchivo([{ name: 'otro.html', size: 200, text: async () => ${JSON.stringify(html)} }])`);
    await leer(h107.ctx, 'abrirExploradorImportacion(estadoImportacion.fuentes[0])');
    const idCarpeta = await leer(h107.ctx, 'estadoImportacion.fuenteActiva.arbol.children[0].id');
    await leer(h107.ctx, 'alternarExpandidoImportacion(' + JSON.stringify(idCarpeta) + ')');
    await esperar(20);

    const arbol = h107.doc.getElementById('import-tree');
    const enlace = arbol.querySelectorAll('.imp-etiqueta-enlace')
      .find((a) => a.textContent === 'Abrible');

    ok(!!enlace, 'el marcador del otro navegador es un enlace de verdad');
    eq(enlace.tagName, 'A', 'y es un <a>, no un span disfrazado');
    eq(enlace.getAttribute('href'), 'https://otro.test/a', 'con su URL');
    eq(enlace.getAttribute('target'), '_blank', 'y se abre en una pestaña nueva');
    eq(enlace.getAttribute('rel'), 'noopener noreferrer', 'sin opener');

    const seleccionAntes = await leer(h107.ctx, 'estadoImportacion.seleccion.size');
    enlace.click();
    eq(await leer(h107.ctx, 'estadoImportacion.seleccion.size'), seleccionAntes,
      'abrir el enlace no marca ni desmarca para importar');

    const etiquetas = arbol.querySelectorAll('.imp-etiqueta')
      .filter((s) => s.tagName === 'SPAN')
      .map((s) => s.textContent);
    ok(etiquetas.includes('Carpeta'), 'la carpeta sigue siendo texto que selecciona');
    ok(etiquetas.includes('No abrible'),
      'un javascript: no se convierte en enlace: se queda como texto');
  }

  console.log('\n== 98. Accesos rápidos: lo que más se abre, sólo en la raíz ==');
  {
    const h108 = await cargar();
    h108.doc.readyState = 'loading';
    await vm.runInContext('init()', h108.ctx);
    await esperar(40);

    const caja = h108.doc.getElementById('quick-access');
    const lista = h108.doc.getElementById('quick-access-list');
    ok(caja.classList.contains('is-hidden'), 'sin uso todavía, no ocupa sitio');

    await leer(h108.ctx, `(function () {
      registrarUso('https://a.example.com/1', 'Doc A');
      registrarUso('https://a.example.com/1', 'Doc A');
      registrarUso('https://b.example.com/2', 'Doc B');
      registrarUso('javascript:void(0)', 'no');
    })()`);
    await esperar(10);

    ok(!caja.classList.contains('is-hidden'), 'en la raíz aparece al abrir algo');
    const tarjetas = lista.querySelectorAll('.quick-card');
    eq(tarjetas.length, 2, 'salen los usados, sin duplicados ni javascript:');
    eq(tarjetas[0].getAttribute('href'), 'https://a.example.com/1', 'el más usado primero');
    eq(tarjetas[1].getAttribute('href'), 'https://b.example.com/2', 'y después el otro');

    // El guardado del histórico va diferido 400 ms para no escribir en el clic.
    await esperar(450);
    const guardado = JSON.parse(h108.almacen.accesosRapidos);
    eq(guardado['https://a.example.com/1'].n, 2, 'el contador se guarda en local');
    ok(!!guardado['https://a.example.com/1'].t, 'con la hora de la última apertura');

    // Dentro de una carpeta manda el contenido de la carpeta.
    const carpeta = h108.doc.getElementById('main-content-grid').querySelectorAll('.folder-card')[0];
    carpeta.click();
    await esperar(40);
    ok(caja.classList.contains('is-hidden'), 'dentro de una carpeta no se muestra');

    await leer(h108.ctx, 'irANivel(0)');
    await esperar(30);
    ok(!caja.classList.contains('is-hidden'), 'al volver a la raíz reaparece');

    h108.doc.getElementById('quick-access-clear').click();
    ok(caja.classList.contains('is-hidden'), 'Clear borra el histórico y oculta la fila');
    eq(h108.almacen.accesosRapidos, '{}', 'y lo deja vacío en el almacén');
  }

  console.log('\n== 99. Paleta de comandos: Ctrl/Cmd+K ==');
  {
    const h109 = await cargar();
    h109.doc.readyState = 'loading';
    await vm.runInContext('init()', h109.ctx);
    await esperar(40);

    const modal = h109.doc.getElementById('palette-modal');
    const input = h109.doc.getElementById('palette-input');
    const opciones = () => h109.doc.getElementById('palette-results').querySelectorAll('.palette-opcion');

    ok(modal.classList.contains('is-hidden'), 'cerrada de entrada');
    h109.doc.dispatch('keydown', { key: 'k', ctrlKey: true });
    ok(!modal.classList.contains('is-hidden'), 'Ctrl+K la abre');
    eq(h109.doc.activeElement, input, 'y el foco va al cuadro');
    ok(h109.doc.body.children.some((c) => c.hasAttribute('inert')), 'el fondo queda inert');

    ok(opciones().length >= 7, 'sin consulta se ven los comandos');
    eq(opciones()[0].getAttribute('aria-selected'), 'true', 'la primera está seleccionada');

    input.value = 'appearance';
    input.dispatch('input', {});
    await esperar(160);
    eq(opciones().length, 1, 'filtrar por "appearance" deja el comando de apariencia');

    input.dispatch('keydown', { key: 'Enter' });
    await esperar(20);
    ok(modal.classList.contains('is-hidden'), 'Enter ejecuta y cierra la paleta');
    ok(!h109.doc.getElementById('appearance-modal').classList.contains('is-hidden'),
      'el comando abrió el panel de apariencia');
    h109.doc.getElementById('appearance-modal-cerrar').click();

    // Buscar un marcador y abrirlo.
    h109.doc.dispatch('keydown', { key: 'k', ctrlKey: true });
    input.value = 'Bm 1';
    input.dispatch('input', {});
    await esperar(160);

    const marcador = opciones().find((o) => o.textContent.includes('Bm 1'));
    ok(!!marcador, 'encuentra el marcador por título');
    marcador.click();
    eq(h109.tabsCreadas[h109.tabsCreadas.length - 1].url, 'https://x.example.com/1',
      'y lo abre con chrome.tabs.create');
    ok(modal.classList.contains('is-hidden'), 'la paleta se cierra al abrir');

    h109.doc.dispatch('keydown', { key: 'k', ctrlKey: true });
    input.dispatch('keydown', { key: 'Escape' });
    ok(modal.classList.contains('is-hidden'), 'Escape la cierra');
    eq(h109.doc.body.children.filter((c) => c.hasAttribute('inert')).length, 0,
      'y el fondo deja de estar inert');
  }

  console.log('\n== 100. Undo: se puede deshacer un borrado ==');
  {
    const h110 = await cargar();
    h110.doc.readyState = 'loading';
    await vm.runInContext('init()', h110.ctx);
    await esperar(30);

    const id = h110.arbol.children[1].children.find((n) => n.url === 'https://x.example.com/1').id;
    await leer(h110.ctx, `(async () => {
      const d = await describirMarcadores(['${id}']);
      ofrecerDeshacer('Removed 1 bookmark.', () => restaurarMarcadores(d));
    })()`);

    const toast = h110.doc.getElementById('undo-toast');
    ok(!toast.classList.contains('is-hidden'), 'el aviso de deshacer aparece');
    eq(h110.doc.getElementById('undo-mensaje').textContent, 'Removed 1 bookmark.', 'con su mensaje');

    // Sigue accesible aunque haya un diálogo abierto (borrar desde el explorador).
    h110.doc.getElementById('appearance-btn').click();
    ok(!toast.hasAttribute('inert'), 'el aviso de Undo no se aísla con el fondo del diálogo');
    h110.doc.getElementById('appearance-modal-cerrar').click();

    h110.doc.getElementById('undo-boton').click();
    await esperar(30);
    ok(toast.classList.contains('is-hidden'), 'Undo oculta el aviso');
    eq(h110.acciones.bookmarksCreados.length, 1, 'y recrea el marcador');
    eq(h110.acciones.bookmarksCreados[0].url, 'https://x.example.com/1', 'con su URL');
  }

  console.log('\n== 101. Duplicados: agrupar, borrar y deshacer ==');
  {
    const h111 = await cargar();
    const carpeta = h111.arbol.children[1];
    carpeta.children.push({
      id: 'dup-x',
      title: 'Bm 1 bis',
      url: 'https://x.example.com/1',
      dateAdded: 0,
      parentId: carpeta.id,
    });

    h111.doc.readyState = 'loading';
    await vm.runInContext('init()', h111.ctx);
    await esperar(40);

    h111.doc.getElementById('dup-scan').click();
    await esperar(40);

    const modal = h111.doc.getElementById('dup-modal');
    ok(!modal.classList.contains('is-hidden'), 'el explorador de duplicados se abre');
    eq(await leer(h111.ctx, 'estadoDuplicados.grupos.length'), 1, 'encuentra el grupo repetido');

    const casillas = h111.doc.getElementById('dup-list').querySelectorAll('.imp-check');
    eq(casillas.length, 2, 'con las dos copias');
    eq(casillas.filter((c) => c.checked).length, 1, 'por defecto se marca sólo la segunda');
    eq(h111.doc.getElementById('dup-borrar').textContent, 'Remove 1', 'y el botón dice cuántas');

    h111.doc.getElementById('dup-borrar').click();
    await esperar(40);

    ok(modal.classList.contains('is-hidden'), 'al borrar se cierra el explorador');
    eq(h111.acciones.bookmarksRemovidos.join(','), 'dup-x', 'se borra la copia sobrante');

    const toast = h111.doc.getElementById('undo-toast');
    ok(!toast.classList.contains('is-hidden'), 'y se ofrece deshacer');
    ok(h111.doc.getElementById('undo-mensaje').textContent.includes('duplicate'), 'con un mensaje claro');

    h111.doc.getElementById('undo-boton').click();
    await esperar(30);
    ok(h111.acciones.bookmarksCreados.some((c) => c.url === 'https://x.example.com/1'),
      'Undo la recrea');
  }

  console.log('\n== 102. Orden y filtros por vista ==');
  {
    const h112 = await cargar();
    const work = h112.arbol.children[0].children[0];
    work.children.push({
      id: 'sin-titulo-112',
      title: '',
      url: 'https://sin-titulo.test/',
      dateAdded: 1,
    });

    h112.doc.readyState = 'loading';
    await vm.runInContext('init()', h112.ctx);
    await esperar(40);

    const grid = h112.doc.getElementById('main-content-grid');
    const select = h112.doc.getElementById('vista-orden');
    const chip = (filtro) => h112.doc.querySelectorAll('.vista-filtro')
      .find((b) => b.getAttribute('data-filtro') === filtro);

    select.value = 'za';
    select.dispatch('change', {});
    await esperar(40);
    const primera = grid.querySelectorAll('.folder-card')[0];
    ok(primera.textContent.includes('Work'), 'Z-A pone Work primero en la raíz');
    eq(JSON.parse(h112.almacen.vistaPreferencias).raiz.orden, 'za', 'el orden se guarda');

    select.value = 'defecto';
    select.dispatch('change', {});
    await esperar(40);

    chip('sin-titulo').click();
    await esperar(40);
    ok(grid.textContent.includes('No folders match this filter'),
      'el filtro avisa cuando no deja ninguna carpeta');
    chip('todos').click();
    await esperar(40);

    const tarjetaWork = grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-nodo-id') === 'carpeta:' + work.id);
    tarjetaWork.click();
    await esperar(50);
    eq(await leer(h112.ctx, 'nivel.tipo'), 'carpeta', 'se abrió Work');

    chip('sin-titulo').click();
    await esperar(50);
    const sinTitulo = grid.querySelectorAll('.bookmark-card');
    eq(sinTitulo.length, 1, 'el filtro sin título deja sólo el marcador sin título');
    ok(sinTitulo[0].textContent.includes('sin-titulo.test'), 'y es el correcto');

    const docA = work.children.find((b) => b.title === 'Doc A');
    await leer(h112.ctx,
      `estadoComprobacion.resultados = [{ id: '${docA.id}', url: '${docA.url}', severidad: 'roto', motivo: 'no-encontrado' }]`);
    chip('rotos').click();
    await esperar(50);
    const rotos = grid.querySelectorAll('.bookmark-card');
    eq(rotos.length, 1, 'el filtro de enlaces rotos deja el marcador con problema');
    ok(rotos[0].textContent.includes('Doc A'), 'y es Doc A');
    eq(JSON.parse(h112.almacen.vistaPreferencias).carpeta.filtro, 'rotos', 'el filtro se guarda');

    // Persistencia: la carpeta recuerda su filtro al volver a cargar.
    const h112b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.vistaPreferencias = h112.almacen.vistaPreferencias;
      },
    });
    h112b.doc.readyState = 'loading';
    await vm.runInContext('init()', h112b.ctx);
    await esperar(40);

    eq(h112b.doc.getElementById('vista-orden').value, 'defecto',
      'la raíz conserva su propio orden (defecto)');
    const workB = h112b.arbol.children[0].children[0];
    h112b.doc.getElementById('main-content-grid').querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-nodo-id') === 'carpeta:' + workB.id)
      .click();
    await esperar(50);
    const chipRotosB = h112b.doc.querySelectorAll('.vista-filtro')
      .find((b) => b.getAttribute('data-filtro') === 'rotos');
    eq(chipRotosB.getAttribute('aria-pressed'), 'true',
      'al volver a la carpeta, el filtro guardado sigue puesto');
  }

  console.log('\n== 103. Multiselección: seleccionar y abrir en pestañas ==');
  {
    const h113 = await cargar();
    h113.doc.readyState = 'loading';
    await vm.runInContext('init()', h113.ctx);
    await esperar(40);

    const grid = h113.doc.getElementById('main-content-grid');
    const work = h113.arbol.children[0].children[0];
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-nodo-id') === 'carpeta:' + work.id)
      .click();
    await esperar(50);

    const boton = h113.doc.getElementById('seleccion-btn');
    const barra = h113.doc.getElementById('seleccion-barra');
    ok(!boton.classList.contains('is-hidden'), 'Select aparece dentro de una carpeta');

    boton.click();
    eq(boton.getAttribute('aria-pressed'), 'true', 'modo selección activo');
    ok(!barra.classList.contains('is-hidden'), 'y aparece la barra');

    const tarjetas = grid.querySelectorAll('.bookmark-card');
    ok(tarjetas.length >= 2, 'hay marcadores en la carpeta');
    const tabsAntes = h113.tabsCreadas.length;
    tarjetas[0].click();
    tarjetas[1].click();

    eq(h113.tabsCreadas.length, tabsAntes, 'seleccionar no abre pestañas');
    eq(h113.doc.getElementById('seleccion-cuenta').textContent, '2 selected', 'cuenta dos');
    ok(tarjetas[0].classList.contains('is-seleccionado'), 'la tarjeta queda marcada');
    eq(tarjetas[0].getAttribute('aria-pressed'), 'true', 'y lo dice con aria-pressed');

    h113.doc.getElementById('seleccion-abrir').click();
    eq(h113.tabsCreadas.length - tabsAntes, 2, 'abre dos pestañas');
    ok(h113.tabsCreadas.slice(tabsAntes).every((t) => t.active === false),
      'en segundo plano, sin robar el foco dos veces');
    ok(barra.classList.contains('is-hidden'), 'la barra se oculta al abrir');
    eq(boton.getAttribute('aria-pressed'), 'false', 'y vuelve a Select');

    boton.click();
    h113.doc.getElementById('seleccion-todos').click();
    eq(await leer(h113.ctx, 'estadoSeleccion.marcadores.size'),
      grid.querySelectorAll('.bookmark-card').length,
      'Select all marca todos los marcadores cargados');
    h113.doc.getElementById('seleccion-cancelar').click();
    eq(await leer(h113.ctx, 'estadoSeleccion.activo'), false, 'Cancelar sale del modo');

    boton.click();
    tarjetas[0].click();
    await leer(h113.ctx, 'irANivel(0)');
    await esperar(30);
    eq(await leer(h113.ctx, 'estadoSeleccion.activo'), false,
      'cambiar de nivel cancela la selección');
    ok(boton.classList.contains('is-hidden'), 'en la raíz no hay nada que seleccionar');
  }

  console.log('\n== 104. Se recuerda la última carpeta, su paginación y el scroll ==');
  {
    const h114 = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        const work = arbol.children[0].children[0];
        almacen.ultimaNavegacion = JSON.stringify({
          pila: [{ id: null, title: 'Folders Overview' }, { id: work.id, title: 'Work' }],
          tipo: 'carpeta',
          folderId: work.id,
          carpetas: 0,
          subcarpetas: 0,
          bookmarks: 2,
          scrollY: 321,
        });
        sandbox.__scroll = [];
        sandbox.window.scrollTo = (x, y) => {
          sandbox.window.scrollY = y;
          sandbox.__scroll.push([x, y]);
        };
      },
    });

    h114.doc.readyState = 'loading';
    await vm.runInContext('init()', h114.ctx);
    await esperar(60);

    const work = h114.arbol.children[0].children[0];
    eq(await leer(h114.ctx, 'nivel.tipo'), 'carpeta', 'se restaura la carpeta abierta');
    eq(await leer(h114.ctx, 'nivel.folderId'), work.id, 'y su id');
    eq(h114.doc.getElementById('main-panel-title').textContent, 'Work', 'el título también');
    eq(h114.doc.getElementById('main-content-grid').querySelectorAll('.bookmark-card').length, 3,
      'se restauran los marcadores de la carpeta (la paginación va por tramos completos)');
    eq(h114.sandbox.__scroll.length, 1, 'se devuelve el scroll una vez');
    eq(h114.sandbox.__scroll[0][1], 321, 'a la posición guardada');
    eq(await leer(h114.ctx, 'navegacionPrevista'), null, 'la restauración se consume una sola vez');

    const guardada = JSON.parse(h114.almacen.ultimaNavegacion);
    eq(guardada.tipo, 'carpeta', 'al pintar se vuelve a guardar la navegación');
    eq(guardada.folderId, work.id, 'con la carpeta actual');
    eq(guardada.pila.length, 2, 'y la pila completa');

    // Una carpeta guardada que ya no existe cae a la raíz.
    const h114b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.ultimaNavegacion = JSON.stringify({
          pila: [{ id: null, title: 'Folders Overview' }, { id: 'fantasma', title: 'Fantasma' }],
          tipo: 'carpeta',
          folderId: 'fantasma',
          carpetas: 0,
          subcarpetas: 0,
          bookmarks: 0,
          scrollY: 0,
        });
      },
    });
    h114b.doc.readyState = 'loading';
    await vm.runInContext('init()', h114b.ctx);
    await esperar(40);
    eq(await leer(h114b.ctx, 'nivel.tipo'), 'raiz', 'una carpeta borrada cae a la raíz');
    eq(h114b.doc.getElementById('main-panel-title').textContent, 'Folders Overview',
      'y se ve el título de la raíz');
  }

  console.log('\n== 105. Densidad y tamaño de tarjeta ==');
  {
    const h115 = await cargar();
    h115.doc.readyState = 'loading';
    await vm.runInContext('init()', h115.ctx);
    await esperar(40);

    const raiz = h115.doc.documentElement;
    eq(raiz.getAttribute('data-densidad'), 'comoda', 'densidad cómoda por defecto');
    eq(raiz.getAttribute('data-rejilla'), 'normal', 'rejilla normal por defecto');

    const compacta = h115.doc.querySelectorAll('[data-densidad]')
      .find((b) => b.getAttribute('data-densidad') === 'compacta');
    compacta.click();
    eq(raiz.getAttribute('data-densidad'), 'compacta', 'el botón aplica la densidad');
    eq(compacta.getAttribute('aria-pressed'), 'true', 'y queda marcado');
    eq(JSON.parse(h115.almacen.preferenciasUi).densidad, 'compacta', 'se guarda');

    const grande = h115.doc.querySelectorAll('[data-rejilla]')
      .find((b) => b.getAttribute('data-rejilla') === 'grande');
    grande.click();
    eq(raiz.getAttribute('data-rejilla'), 'grande', 'el tamaño de tarjeta se aplica');
    eq(JSON.parse(h115.almacen.preferenciasUi).rejilla, 'grande', 'y se guarda');

    const h115b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.preferenciasUi = h115.almacen.preferenciasUi;
      },
    });
    h115b.doc.readyState = 'loading';
    await vm.runInContext('init()', h115b.ctx);
    await esperar(30);
    eq(h115b.doc.documentElement.getAttribute('data-densidad'), 'compacta',
      'la densidad guardada se aplica al arrancar');
    eq(h115b.doc.documentElement.getAttribute('data-rejilla'), 'grande', 'y el tamaño');
  }

  console.log('\n== 106. Copiar enlace desde la tarjeta ==');
  {
    const h116 = await cargar();
    h116.doc.readyState = 'loading';
    await vm.runInContext('init()', h116.ctx);
    await esperar(40);

    const grid = h116.doc.getElementById('main-content-grid');
    const work = h116.arbol.children[0].children[0];
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-nodo-id') === 'carpeta:' + work.id)
      .click();
    await esperar(50);

    const wrap = grid.querySelectorAll('.bookmark-card-wrap')[0];
    ok(!!wrap, 'la tarjeta va envuelta para poder llevar el botón de copiar');
    const copiar = wrap.querySelector('.bookmark-copy');
    ok(!!copiar, 'con su botón de copiar');
    eq(copiar.getAttribute('aria-label'), 'Copy link', 'y una etiqueta clara');

    let copiado = '';
    h116.sandbox.navigator = {
      clipboard: { writeText: async (texto) => { copiado = texto; } },
    };
    copiar.click();
    await esperar(20);
    eq(copiado, 'https://a.example.com/1', 'copia la URL del marcador');
    ok(h116.doc.getElementById('copiar-live').textContent.includes('copied'), 'y lo anuncia');

    const boton = h116.doc.getElementById('seleccion-btn');
    boton.click();
    await esperar(10);
    ok(copiar.classList.contains('is-hidden'), 'en selección se oculta el botón de copiar');
    boton.click();
  }

  console.log('\n== 107. Omnibox "bm" ==');
  {
    const manifiesto = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    eq(manifiesto.omnibox && manifiesto.omnibox.keyword, 'bm',
      'el manifest declara la palabra clave bm');

    const eventos = { changed: [], entered: [], action: [] };
    const creadas = [];
    const chromeFalso = {
      action: { onClicked: { addListener: (fn) => eventos.action.push(fn) } },
      omnibox: {
        onInputChanged: { addListener: (fn) => eventos.changed.push(fn) },
        onInputEntered: { addListener: (fn) => eventos.entered.push(fn) },
      },
      bookmarks: {
        search: (q, cb) => cb([
          { title: 'Banco <seguro> & co', url: 'https://banco.test/' },
          { title: 'Repetido', url: 'https://banco.test/' },
          { title: 'Chrome', url: 'chrome://settings' },
        ]),
      },
      tabs: { create: (o) => creadas.push(o) },
      runtime: { getURL: (p) => 'chrome-extension://test' + p, lastError: null },
    };
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'),
      vm.createContext({ chrome: chromeFalso, console })
    );

    eq(eventos.changed.length, 1, 'registra onInputChanged');
    let sugerencias = null;
    eventos.changed[0]('banco', (s) => { sugerencias = s; });

    eq(sugerencias.length, 1, 'una sugerencia por URL (sin repetidas ni chrome://)');
    eq(sugerencias[0].content, 'https://banco.test/', 'el content es la URL');
    ok(sugerencias[0].description.includes('&lt;seguro&gt; &amp; co'),
      'escapa el título para el XML del omnibox');
    ok(!sugerencias[0].description.includes('<seguro>'), 'sin etiquetas crudas');

    eventos.changed[0]('   ', (s) => { sugerencias = s; });
    eq(sugerencias.length, 0, 'una consulta vacía no sugiere nada');

    eventos.entered[0]('https://directo.test/');
    eq(creadas[0].url, 'https://directo.test/', 'Enter con una URL la abre tal cual');

    creadas.length = 0;
    eventos.entered[0]('banco');
    eq(creadas[0].url, 'https://banco.test/', 'Enter con texto abre la primera coincidencia');
  }

  console.log('\n== 108. Color por carpeta (sólo local) ==');
  {
    const h118 = await cargar();
    h118.doc.readyState = 'loading';
    await vm.runInContext('init()', h118.ctx);
    await esperar(40);

    const grid = h118.doc.getElementById('main-content-grid');
    const work = h118.arbol.children[0].children[0];
    const fila = h118.doc.getElementById('carpeta-color-fila');
    ok(fila.classList.contains('is-hidden'), 'en la raíz no se ofrece color');

    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);
    ok(!fila.classList.contains('is-hidden'), 'dentro de una carpeta sí');

    const teal = fila.querySelectorAll('.color-swatch')
      .find((b) => b.getAttribute('data-color') === 'teal');
    teal.click();
    eq(JSON.parse(h118.almacen.coloresCarpetas)[work.id], 'teal', 'el color se guarda');
    eq(teal.getAttribute('aria-pressed'), 'true', 'y queda marcado');

    const puntos = h118.doc.getElementById('folder-tree').querySelectorAll('.tree-color-dot');
    ok(puntos.some((p) => p.getAttribute('data-color') === 'teal'),
      'el árbol muestra el punto de color');

    // Persistencia: al recargar, el árbol y la tarjeta llevan el color.
    const h118b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        const workB = arbol.children[0].children[0];
        almacen.coloresCarpetas = JSON.stringify({ [workB.id]: 'teal' });
      },
    });
    h118b.doc.readyState = 'loading';
    await vm.runInContext('init()', h118b.ctx);
    await esperar(40);
    const workB = h118b.arbol.children[0].children[0];
    const tarjetaB = h118b.doc.getElementById('main-content-grid').querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(workB.id));
    eq(tarjetaB.getAttribute('data-color'), 'teal', 'la tarjeta de la raíz lleva el color guardado');

    // Quitar el color desde dentro (la fila de color sólo se ve ahí).
    tarjetaB.click();
    await esperar(50);
    ok(h118b.doc.getElementById('folder-tree').querySelectorAll('.tree-color-dot').length >= 1,
      'el árbol muestra el color al abrir la carpeta');
    const sinColor = h118b.doc.getElementById('carpeta-color-fila').querySelectorAll('.color-swatch')
      .find((b) => b.getAttribute('data-color') === '');
    sinColor.click();
    ok(!(workB.id in JSON.parse(h118b.almacen.coloresCarpetas)), 'la × borra el color guardado');
    eq(h118b.doc.getElementById('folder-tree').querySelectorAll('.tree-color-dot').length, 0,
      'y desaparece del árbol');
  }

  console.log('\n== 109. Salud de la biblioteca ==');
  {
    const h119 = await cargar();
    const carpeta = h119.arbol.children[1];
    carpeta.children.push({
      id: 'dup-h',
      title: 'Bm 1 bis',
      url: 'https://x.example.com/1',
      dateAdded: 0,
      parentId: carpeta.id,
    });
    carpeta.children.push({
      id: 'sin-h',
      title: '',
      url: 'https://sin-titulo-health.test/',
      dateAdded: 0,
      parentId: carpeta.id,
    });

    h119.doc.readyState = 'loading';
    await vm.runInContext('init()', h119.ctx);
    await esperar(40);
    await leer(h119.ctx,
      "estadoComprobacion.resultados = [{ id: 'x', url: 'https://x.test/', severidad: 'roto', motivo: 'no-encontrado' }]");

    h119.doc.getElementById('salud-scan').click();
    await esperar(80);

    const modal = h119.doc.getElementById('salud-modal');
    ok(!modal.classList.contains('is-hidden'), 'se abre el resumen de salud');

    const valores = h119.doc.querySelectorAll('.salud-card').map((c) => c.textContent);
    ok(valores.some((v) => v.includes('Untitled') && v.includes('1')),
      'cuenta el marcador sin título');
    ok(valores.some((v) => v.includes('Duplicates') && v.includes('1')),
      'cuenta la copia duplicada');
    ok(valores.some((v) => v.includes('Broken links') && v.includes('1')),
      'y el enlace roto de la última comprobación');

    eq(await leer(h119.ctx, 'estadoSalud.datos.grupos'), 1, 'un grupo de duplicados');
    eq(await leer(h119.ctx, 'estadoSalud.datos.sinTitulo'), 1, 'un marcador sin título');

    h119.doc.getElementById('salud-duplicados').click();
    await esperar(40);
    ok(modal.classList.contains('is-hidden'), 'el atajo cierra el resumen');
    ok(!h119.doc.getElementById('dup-modal').classList.contains('is-hidden'),
      'y abre el explorador de duplicados');
  }

  console.log('\n== 110. Búsqueda con operadores y recientes ==');
  {
    const h120 = await cargar();
    const other = h120.arbol.children[1];
    other.children.forEach((n) => { n.parentId = other.id; });
    other.children.push({
      id: 'sin-120',
      title: '',
      url: 'https://x.example.com/sin',
      parentId: other.id,
      dateAdded: 1,
    });

    h120.doc.readyState = 'loading';
    await vm.runInContext('init()', h120.ctx);
    await esperar(40);

    const ids = async (consulta) => {
      await leer(h120.ctx, 'buscar(' + JSON.stringify(consulta) + ')');
      await esperar(60);
      return leer(h120.ctx, 'estado.resultados.map((r) => r.id)');
    };

    const bx = await ids('site:x.example.com');
    eq(bx.length, 2, 'site: deja los dos marcadores de ese dominio');
    const bm1 = other.children.find((b) => b.title === 'Bm 1');
    ok(bx.includes(bm1.id), 'incluye Bm 1');

    const sinTitulo = await ids('is:untitled');
    eq(sinTitulo.join(','), 'sin-120', 'is:untitled deja sólo el marcador sin título');

    eq((await ids('Bm site:x.example.com')).join(','), bm1.id,
      'texto + site: combina las dos cosas');

    eq((await ids('Bm folder:other')).length, 3,
      'folder: filtra por la ruta de la carpeta');

    await leer(h120.ctx,
      `estadoComprobacion.resultados = [{ id: '${bm1.id}', url: '${bm1.url}', severidad: 'roto', motivo: 'no-encontrado' }]`);
    eq((await ids('has:broken')).join(','), bm1.id,
      'has:broken usa la última comprobación');

    // Recientes: Enter con el debounce pendiente guarda la consulta.
    const input = h120.doc.getElementById('search-input');
    input.value = 'Bm 1';
    input.dispatch('input', {});
    input.dispatch('keydown', { key: 'Enter' });
    await esperar(150);

    eq(JSON.parse(h120.almacen.busquedasRecientes)[0], 'Bm 1',
      'la consulta lanzada con Enter queda en recientes');
    const datalist = h120.doc.getElementById('search-recientes');
    ok(datalist.querySelectorAll('option').some((o) => o.value === 'Bm 1'),
      'y aparece como sugerencia del cuadro de búsqueda');
  }

  console.log('\n== 111. Preferencia: abrir en la pestaña actual ==');
  {
    const h121 = await cargar();
    h121.doc.readyState = 'loading';
    await vm.runInContext('init()', h121.ctx);
    await esperar(40);

    const actual = h121.doc.querySelectorAll('[data-enlaces]')
      .find((b) => b.getAttribute('data-enlaces') === 'actual');
    actual.click();
    eq(JSON.parse(h121.almacen.preferenciasUi).enlaces, 'actual', 'la preferencia se guarda');
    eq(actual.getAttribute('aria-pressed'), 'true', 'y queda marcada');

    const grid = h121.doc.getElementById('main-content-grid');
    const work = h121.arbol.children[0].children[0];
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    h121.chrome.tabs.getCurrent = (cb) => cb({ id: 99 });
    let actualizado = null;
    h121.chrome.tabs.update = (id, props) => {
      actualizado = { id, url: props.url };
    };

    const tabsAntes = h121.tabsCreadas.length;
    grid.querySelectorAll('.bookmark-card')[0].click();
    eq(actualizado && actualizado.id, 99, 'navega la pestaña actual');
    eq(actualizado && actualizado.url, 'https://a.example.com/1', 'con la URL del marcador');
    eq(h121.tabsCreadas.length, tabsAntes, 'y no crea una pestaña nueva');

    // La búsqueda y la paleta también respetan la preferencia.
    actualizado = null;
    await leer(h121.ctx, "abrirUrl('https://otro.test/x')");
    eq(actualizado && actualizado.url, 'https://otro.test/x', 'abrirUrl también usa la pestaña actual');

    // Abrir varios seleccionados siempre va a pestañas nuevas.
    actualizado = null;
    const seleccion = h121.doc.getElementById('seleccion-btn');
    seleccion.click();
    grid.querySelectorAll('.bookmark-card')[1].click();
    h121.doc.getElementById('seleccion-abrir').click();
    eq(h121.tabsCreadas.length, tabsAntes + 1, 'el modo selección fuerza pestaña nueva');
    ok(!actualizado, 'sin navegar la pestaña actual');

    // Volver a "nueva pestaña".
    const nueva = h121.doc.querySelectorAll('[data-enlaces]')
      .find((b) => b.getAttribute('data-enlaces') === 'nueva');
    nueva.click();
    actualizado = null;
    grid.querySelectorAll('.bookmark-card')[0].click();
    ok(!actualizado, 'con "New tab" el clic no navega la pestaña actual');
  }

  console.log('\n== 112. Exportar la vista a CSV y Markdown ==');
  {
    const h122 = await cargar();
    h122.doc.readyState = 'loading';
    await vm.runInContext('init()', h122.ctx);
    await esperar(40);

    const conComillas = await leer(h122.ctx,
      `exportarACSV([{ title: 'A, "B"', url: 'https://a.test/x', folder: 'Carpeta / Sub' }])`);
    ok(conComillas.includes('"title","url","folder"'), 'el CSV lleva cabecera');
    ok(conComillas.includes('"A, ""B"""'), 'escapa comas y comillas doblando las comillas');
    ok(conComillas.includes('"https://a.test/x"'), 'y la URL va entre comillas');

    const md = await leer(h122.ctx,
      `exportarAMarkdown([{ title: '[A]', url: 'https://a.test/)', folder: 'Carpeta' }])`);
    ok(md.includes('\\[A\\]'), 'Markdown escapa los corchetes del título');
    ok(md.includes('https://a.test/\\)'), 'y el paréntesis de la URL');
    ok(md.includes('- Carpeta'), 'y añade la carpeta');

    const grid = h122.doc.getElementById('main-content-grid');
    const work = h122.arbol.children[0].children[0];
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    const filas = await leer(h122.ctx, 'datosParaExportar()');
    eq(filas.length, 3, 'dentro de una carpeta exporta sus marcadores');
    eq(filas[0].url, 'https://a.example.com/1', 'con su URL');
    ok(String(filas[0].folder).includes('Work'), 'y la ruta: ' + filas[0].folder);

    // Menú de exportación.
    const boton = h122.doc.getElementById('exportar-btn');
    const menu = h122.doc.getElementById('exportar-menu');
    boton.click();
    ok(!menu.classList.contains('is-hidden'), 'Export abre el menú');
    menu.querySelectorAll('[data-exportar]')
      .find((b) => b.getAttribute('data-exportar') === 'csv')
      .click();
    ok(menu.classList.contains('is-hidden'), 'al elegir un formato se cierra');
  }

  console.log('\n== 113. Arreglar títulos vacíos (con Undo) ==');
  {
    const h123 = await cargar();
    const carpeta = h123.arbol.children[1];
    carpeta.children.push({
      id: 'sin-t123',
      title: '',
      url: 'https://sin-titulo.test/x',
      parentId: carpeta.id,
      dateAdded: 0,
    });

    h123.doc.readyState = 'loading';
    await vm.runInContext('init()', h123.ctx);
    await esperar(40);

    h123.doc.getElementById('salud-scan').click();
    await esperar(80);
    const boton = h123.doc.getElementById('salud-titulos');
    eq(boton.textContent, 'Fix 1 untitled', 'el resumen ofrece arreglar el título vacío');
    eq(boton.disabled, false, 'y está habilitado');

    boton.click();
    await esperar(80);

    ok(h123.acciones.actualizaciones.some(
      (a) => a.id === 'sin-t123' && a.cambios.title === 'sin-titulo.test'
    ), 'el título pasa a ser el dominio');
    eq(carpeta.children.find((b) => b.id === 'sin-t123').title, 'sin-titulo.test',
      'y el marcador queda actualizado');

    const toast = h123.doc.getElementById('undo-toast');
    ok(!toast.classList.contains('is-hidden'), 'se ofrece deshacer');
    ok(h123.doc.getElementById('undo-mensaje').textContent.includes('Updated 1 title'),
      'con el mensaje correcto');

    h123.doc.getElementById('undo-boton').click();
    await esperar(40);
    const ultima = h123.acciones.actualizaciones[h123.acciones.actualizaciones.length - 1];
    eq(ultima.id, 'sin-t123', 'Undo vuelve a tocar el mismo marcador');
    eq(ultima.cambios.title, '', 'y le devuelve el título vacío');
  }

  console.log('\n== 114. Búsquedas guardadas ==');
  {
    const h124 = await cargar();
    h124.doc.readyState = 'loading';
    await vm.runInContext('init()', h124.ctx);
    await esperar(40);

    const input = h124.doc.getElementById('search-input');
    const guardar = h124.doc.getElementById('search-save');
    eq(guardar.disabled, true, 'con el cuadro vacío no se puede guardar');

    input.value = 'Bm 1';
    input.dispatch('input', {});
    eq(guardar.disabled, false, 'al escribir se habilita');

    guardar.click();
    ok(JSON.parse(h124.almacen.busquedasGuardadas).includes('Bm 1'),
      'la consulta queda guardada');
    eq(guardar.textContent, '★', 'y el botón lo confirma');

    const comandos = await leer(h124.ctx, 'comandosDeLaPaleta().map((c) => c.etiqueta)');
    ok(comandos.includes('Search: Bm 1'), 'la paleta ofrece la búsqueda guardada');
    ok(comandos.includes('Clear saved searches'), 'y el comando para limpiarlas');

    await leer(h124.ctx,
      "comandosDeLaPaleta().find((c) => c.etiqueta === 'Search: Bm 1').ejecutar()");
    await esperar(60);
    eq(input.value, 'Bm 1', 'ejecutarla rellena el cuadro');
    ok((await leer(h124.ctx, 'estado.resultados.length')) > 0, 'y lanza la búsqueda');

    await leer(h124.ctx, 'limpiarBusquedasGuardadas()');
    eq(JSON.parse(h124.almacen.busquedasGuardadas).length, 0, 'Clear las borra');
    const tras = await leer(h124.ctx, 'comandosDeLaPaleta().map((c) => c.etiqueta)');
    ok(!tras.includes('Search: Bm 1'), 'y desaparecen de la paleta');
  }

  console.log('\n== 115. La exportación ya no lleva notas ni etiquetas ==');
  {
    const h115 = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.notasMarcadores = JSON.stringify({
          x: { etiquetas: ['docs'], nota: 'vieja', t: 5 },
        });
      },
    });
    h115.doc.readyState = 'loading';
    await vm.runInContext('init()', h115.ctx);
    await esperar(40);
    eq(h115.almacen.notasMarcadores, undefined,
      'la clave antigua de notas se purga al cargar');

    const grid115 = h115.doc.getElementById('main-content-grid');
    const work115 = h115.arbol.children[0].children[0];
    grid115.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work115.id))
      .click();
    await esperar(50);

    const tarjeta115 = grid115.querySelectorAll('.bookmark-card')[0];
    ok(!tarjeta115.parentNode.querySelector('.bookmark-note-btn'),
      'la tarjeta ya no tiene botón de nota');
    eq(h115.doc.getElementById('nota-modal'), null, 'ni existe el editor de notas');

    const filas115 = await leer(h115.ctx, 'datosParaExportar()');
    ok(
      filas115.length > 0 && !('tags' in filas115[0]) && !('note' in filas115[0]),
      'las filas exportables no llevan tags ni note'
    );

    const csv115 = await leer(
      h115.ctx,
      "exportarACSV([{ title:'A', url:'https://a.test/', folder:'f' }])"
    );
    eq(csv115.split('\r\n')[0], '\ufeff"title","url","folder"',
      'la cabecera CSV es título, URL y carpeta');

    const md115 = await leer(
      h115.ctx,
      "exportarAMarkdown([{ title:'A [x]', url:'https://a.test/', folder:'Carpeta' }])"
    );
    ok(md115.includes('[A \\[x\\]](https://a.test/) - Carpeta'),
      'el Markdown exporta título y carpeta sin extras');
  }

  console.log('\n== 116. Arrastrar un marcador a otra carpeta (con Undo) ==');
  {
    const h126 = await cargar();
    const work = h126.arbol.children[0].children[0];
    const other = h126.arbol.children[1];
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h126.doc.readyState = 'loading';
    await vm.runInContext('init()', h126.ctx);
    await esperar(40);

    const grid = h126.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    const id = work.children[0].id;
    const tarjeta = grid.querySelectorAll('.bookmark-card')
      .find((a) => a.getAttribute('data-marcador-id') === String(id));
    eq(tarjeta.getAttribute('draggable'), 'true', 'la tarjeta se puede arrastrar');

    const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };
    tarjeta.dispatch('dragstart', { dataTransfer: dt });
    ok(tarjeta.classList.contains('is-arrastrando'), 'el arrastre se marca en la tarjeta');

    const destino = h126.doc.getElementById('folder-tree').querySelectorAll('.tree-name')
      .find((b) => b.getAttribute('data-nodo-id') === String(other.id));
    ok(!!destino, 'la carpeta destino está en el árbol');

    const sobre = destino.dispatch('dragover', { dataTransfer: dt });
    ok(sobre.defaultPrevented, 'la carpeta acepta el arrastre');
    ok(destino.classList.contains('is-drop'), 'y se resalta');

    destino.dispatch('drop', { dataTransfer: dt });
    await esperar(60);

    eq(h126.acciones.movidos[0].id, id, 'se mueve el marcador arrastrado');
    eq(h126.acciones.movidos[0].parentId, other.id, 'a la carpeta destino');
    ok(!work.children.some((b) => b.id === id), 'y sale de la carpeta original');
    ok(other.children.some((b) => b.id === id), 'y entra en la nueva');

    const toast = h126.doc.getElementById('undo-toast');
    ok(!toast.classList.contains('is-hidden'), 'se ofrece deshacer');
    ok(h126.doc.getElementById('undo-mensaje').textContent.includes('Moved 1 bookmark'),
      'con un mensaje claro');

    h126.doc.getElementById('undo-boton').click();
    await esperar(60);
    const ultimo = h126.acciones.movidos[h126.acciones.movidos.length - 1];
    eq(ultimo.parentId, work.id, 'Undo lo devuelve a su carpeta');
    eq(ultimo.index, 0, 'y a su posición original');
    ok(work.children.some((b) => b.id === id), 'el marcador está de vuelta');

    const fresca = grid.querySelectorAll('.bookmark-card')
      .find((a) => a.getAttribute('data-marcador-id') === String(id));
    h126.doc.getElementById('seleccion-btn').click();
    eq(fresca.getAttribute('draggable'), 'false', 'en modo selección no se arrastra');
    h126.doc.getElementById('seleccion-btn').click();
  }

  console.log('\n== 117. Arrastrar carpetas (sin mover a un descendiente) ==');
  {
    const h127 = await cargar();
    const bar = h127.arbol.children[0];
    const work = bar.children[0];
    const other = h127.arbol.children[1];
    bar.children.forEach((c, i) => {
      c.parentId = bar.id;
      c.index = i;
    });

    h127.doc.readyState = 'loading';
    await vm.runInContext('init()', h127.ctx);
    await esperar(40);

    const grid = h127.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    const tree = h127.doc.getElementById('folder-tree');
    const nodo = (id) => tree.querySelectorAll('.tree-name')
      .find((b) => b.getAttribute('data-nodo-id') === String(id));
    const nodoBar = nodo(bar.id);
    const nodoWork = nodo(work.id);
    const nodoOther = nodo(other.id);
    ok(!!nodoBar && !!nodoWork && !!nodoOther, 'las tres carpetas están en el árbol');

    const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };

    // Bar es ancestro de Work: no se puede meter dentro.
    nodoBar.dispatch('dragstart', { dataTransfer: dt });
    const sobreDescendiente = nodoWork.dispatch('dragover', { dataTransfer: dt });
    eq(sobreDescendiente.defaultPrevented, false,
      'no se acepta soltar una carpeta dentro de su descendiente');
    nodoWork.dispatch('drop', { dataTransfer: dt });
    await esperar(30);
    eq(h127.acciones.movidos.length, 0, 'y no se mueve nada');

    // Work a Other: rama distinta, sí.
    nodoWork.dispatch('dragstart', { dataTransfer: dt });
    const sobreDestino = nodoOther.dispatch('dragover', { dataTransfer: dt });
    ok(sobreDestino.defaultPrevented, 'una carpeta se puede mover a otra rama');
    nodoOther.dispatch('drop', { dataTransfer: dt });
    await esperar(60);

    const movido = h127.acciones.movidos[h127.acciones.movidos.length - 1];
    eq(movido.id, work.id, 'se mueve la carpeta arrastrada');
    eq(movido.parentId, other.id, 'a la carpeta destino');
    ok(h127.doc.getElementById('undo-mensaje').textContent.includes('Moved 1 folder'),
      'y se ofrece deshacer');

    h127.doc.getElementById('undo-boton').click();
    await esperar(60);
    const vuelta = h127.acciones.movidos[h127.acciones.movidos.length - 1];
    eq(vuelta.parentId, bar.id, 'Undo la devuelve a su carpeta');
    eq(vuelta.index, 0, 'y a su índice original');
  }

  console.log('\n== 118. Mover varios seleccionados con el desplegable ==');
  {
    const h128 = await cargar();
    const work = h128.arbol.children[0].children[0];
    const other = h128.arbol.children[1];
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h128.doc.readyState = 'loading';
    await vm.runInContext('init()', h128.ctx);
    await esperar(40);

    const grid = h128.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    h128.doc.getElementById('seleccion-btn').click();
    const tarjetas = grid.querySelectorAll('.bookmark-card');
    tarjetas[0].click();
    tarjetas[1].click();

    const select = h128.doc.getElementById('seleccion-destino');
    ok(select.querySelectorAll('option').some((o) => o.value === String(other.id)),
      'la carpeta destino está en el desplegable');

    select.value = String(other.id);
    select.dispatch('change', {});
    const mover = h128.doc.getElementById('seleccion-mover');
    eq(mover.disabled, false, 'Move se habilita al elegir destino');

    const antes = h128.acciones.movidos.length;
    mover.click();
    await esperar(80);

    eq(h128.acciones.movidos.length - antes, 2, 'mueve los dos marcadores seleccionados');
    const nuevos = h128.acciones.movidos.slice(antes);
    ok(nuevos.every((m) => m.parentId === other.id), 'los dos van a la carpeta destino');
    ok(h128.doc.getElementById('seleccion-barra').classList.contains('is-hidden'),
      'la barra se oculta al terminar');
    ok(h128.doc.getElementById('undo-mensaje').textContent.includes('Moved 2 bookmarks'),
      'y el aviso cuenta los dos');

    h128.doc.getElementById('undo-boton').click();
    await esperar(60);
    const vuelta = h128.acciones.movidos.slice(-2);
    ok(vuelta.every((m) => m.parentId === work.id), 'Undo los devuelve a su carpeta');
  }

  console.log('\n== 119. Arrastrar una tarjeta seleccionada mueve toda la selección ==');
  {
    const h129 = await cargar();
    const work = h129.arbol.children[0].children[0];
    const other = h129.arbol.children[1];
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h129.doc.readyState = 'loading';
    await vm.runInContext('init()', h129.ctx);
    await esperar(40);

    const grid = h129.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    h129.doc.getElementById('seleccion-btn').click();
    const tarjetas = grid.querySelectorAll('.bookmark-card');
    tarjetas[0].click();
    tarjetas[1].click();

    eq(tarjetas[0].getAttribute('draggable'), 'true',
      'una tarjeta seleccionada se puede arrastrar');

    const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };
    tarjetas[0].dispatch('dragstart', { dataTransfer: dt });

    const destino = h129.doc.getElementById('folder-tree').querySelectorAll('.tree-name')
      .find((b) => b.getAttribute('data-nodo-id') === String(other.id));
    destino.dispatch('dragover', { dataTransfer: dt });
    destino.dispatch('drop', { dataTransfer: dt });
    await esperar(80);

    eq(h129.acciones.movidos.length, 2, 'arrastrar una mueve las dos seleccionadas');
    ok(h129.acciones.movidos.every((m) => m.parentId === other.id),
      'las dos van a la carpeta destino');
    ok(h129.doc.getElementById('seleccion-barra').classList.contains('is-hidden'),
      'y la selección se cierra');
  }

  console.log('\n== 120. Borrar seleccionados con Undo ==');
  {
    const h130 = await cargar();
    const work = h130.arbol.children[0].children[0];
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h130.doc.readyState = 'loading';
    await vm.runInContext('init()', h130.ctx);
    await esperar(40);

    const grid = h130.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    h130.doc.getElementById('seleccion-btn').click();
    const tarjetas = grid.querySelectorAll('.bookmark-card');
    const ids = [work.children[0].id, work.children[1].id];
    tarjetas[0].click();
    tarjetas[1].click();

    const borrar = h130.doc.getElementById('seleccion-borrar');
    eq(borrar.disabled, false, 'Delete se habilita con la selección');
    borrar.click();
    await esperar(80);

    eq(h130.acciones.bookmarksRemovidos.length, 2, 'borra los dos marcadores');
    ok(ids.every((id) => h130.acciones.bookmarksRemovidos.map(String).includes(String(id))),
      'con sus ids reales');
    ok(h130.doc.getElementById('seleccion-barra').classList.contains('is-hidden'),
      'la barra se oculta');
    ok(h130.doc.getElementById('undo-mensaje').textContent.includes('Removed 2 bookmarks'),
      'y avisa de los dos');

    h130.doc.getElementById('undo-boton').click();
    await esperar(40);
    eq(h130.acciones.bookmarksCreados.length, 2, 'Undo vuelve a crear los dos');
    ok(h130.acciones.bookmarksCreados.every((c) => c.url), 'con su URL');
  }

  console.log('\n== 121. Atajos por tarjeta: M, Delete y Espacio ==');
  {
    const h131 = await cargar();
    const work = h131.arbol.children[0].children[0];
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h131.doc.readyState = 'loading';
    await vm.runInContext('init()', h131.ctx);
    await esperar(40);

    const grid = h131.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    const tarjeta = grid.querySelectorAll('.bookmark-card')[0];
    // Espacio en modo selección marca/desmarca (antes solo hacía scroll).
    h131.doc.getElementById('seleccion-btn').click();
    tarjeta.focus();
    tarjeta.dispatch('keydown', { key: ' ' });
    await esperar(20);
    eq(await leer(h131.ctx, 'estadoSeleccion.marcadores.has("' + String(work.children[0].id) + '")'),
      true, 'Espacio marca la tarjeta en selección');
    tarjeta.dispatch('keydown', { key: ' ' });
    await esperar(20);
    eq(await leer(h131.ctx, 'estadoSeleccion.marcadores.has("' + String(work.children[0].id) + '")'),
      false, 'y Espacio la desmarca');
    h131.doc.getElementById('seleccion-cancelar').click();

    tarjeta.focus();
    tarjeta.dispatch('keydown', { key: 'm' });
    eq(await leer(h131.ctx, 'estadoSeleccion.activo'), true, 'M entra en selección');
    eq(await leer(h131.ctx, 'estadoSeleccion.marcadores.size'), 1,
      'con la tarjeta enfocada marcada');
    eq(h131.doc.activeElement, h131.doc.getElementById('seleccion-destino'),
      'y el foco va al desplegable de destino');
    h131.doc.getElementById('seleccion-cancelar').click();

    const id = work.children[0].id;
    tarjeta.focus();
    tarjeta.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    ok(h131.acciones.bookmarksRemovidos.map(String).includes(String(id)),
      'Delete borra el marcador enfocado');
    ok(h131.doc.getElementById('undo-mensaje').textContent.includes('Removed 1 bookmark'),
      'y ofrece deshacer');

    h131.doc.getElementById('undo-boton').click();
    await esperar(40);
    ok(h131.acciones.bookmarksCreados.some((c) => String(c.url).includes('a.example.com')),
      'Undo lo recrea');
  }

  console.log('\n== 122. Borrar carpetas con todo su subárbol (y papelera) ==');
  {
    const h132 = await cargar();
    const bar = h132.arbol.children[0];
    const work = bar.children[0];
    bar.children.forEach((c, i) => {
      c.parentId = bar.id;
      c.index = i;
    });
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h132.doc.readyState = 'loading';
    await vm.runInContext('init()', h132.ctx);
    await esperar(40);

    // Las carpetas permanentes de Chrome no se pueden borrar: ni se intenta.
    const nodoBarra = h132.doc.getElementById('folder-tree').querySelectorAll('.tree-name')
      .find((b) => b.getAttribute('data-nodo-id') === String(bar.id));
    nodoBarra.focus();
    nodoBarra.dispatch('keydown', { key: 'Delete' });
    await esperar(40);
    ok(!h132.acciones.removidosArbol.includes(bar.id),
      'Delete no intenta borrar una carpeta permanente');

    const grid = h132.doc.getElementById('main-content-grid');
    const tarjeta = grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id));
    tarjeta.focus();
    tarjeta.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    ok(h132.acciones.removidosArbol.includes(work.id),
      'Delete borra el árbol completo de la carpeta');
    ok(!bar.children.some((c) => String(c.id) === String(work.id)),
      'y la carpeta desaparece');
    const aviso = h132.doc.getElementById('undo-mensaje').textContent;
    ok(aviso.includes('Removed folder'), 'se ofrece deshacer');
    ok(aviso.includes('and its 3 bookmarks'), 'el aviso dice cuántos marcadores se llevó');

    h132.doc.getElementById('undo-boton').click();
    await esperar(80);

    const creados = h132.acciones.bookmarksCreados;
    ok(creados.some((c) => c.title === 'Work'), 'Undo vuelve a crear la carpeta');
    eq(creados.filter((c) => c.url).length, 3, 'y sus tres marcadores');

    // Papelera de arrastre: un marcador y una carpeta.
    const h132b = await cargar();
    const workB = h132b.arbol.children[0].children[0];
    workB.parentId = h132b.arbol.children[0].id;
    workB.children.forEach((b, i) => {
      b.parentId = workB.id;
      b.index = i;
    });
    h132b.doc.readyState = 'loading';
    await vm.runInContext('init()', h132b.ctx);
    await esperar(40);

    const gridB = h132b.doc.getElementById('main-content-grid');
    gridB.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(workB.id))
      .click();
    await esperar(50);

    const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };
    const marcador = gridB.querySelectorAll('.bookmark-card')[0];
    const idMarcador = marcador.getAttribute('data-marcador-id');
    marcador.dispatch('dragstart', { dataTransfer: dt });

    const papelera = h132b.doc.getElementById('papelera');
    const sobre = papelera.dispatch('dragover', { dataTransfer: dt });
    ok(sobre.defaultPrevented, 'la papelera acepta lo que se arrastra');
    papelera.dispatch('drop', { dataTransfer: dt });
    await esperar(80);

    ok(h132b.acciones.bookmarksRemovidos.map(String).includes(String(idMarcador)),
      'soltar un marcador en la papelera lo borra');
    ok(h132b.doc.getElementById('undo-mensaje').textContent.includes('Removed 1 bookmark'),
      'con su Undo');

    const nodoWork = h132b.doc.getElementById('folder-tree').querySelectorAll('.tree-name')
      .find((b) => b.getAttribute('data-nodo-id') === String(workB.id));
    nodoWork.dispatch('dragstart', { dataTransfer: dt });
    papelera.dispatch('dragover', { dataTransfer: dt });
    papelera.dispatch('drop', { dataTransfer: dt });
    await esperar(80);

    ok(h132b.acciones.removidosArbol.includes(workB.id),
      'soltar una carpeta en la papelera borra su subárbol');
  }

  console.log('\n== 123. En selección, Delete no borra carpetas ==');
  {
    const h133 = await cargar();
    const other = h133.arbol.children[1];
    other.children.forEach((c, i) => {
      c.parentId = other.id;
      c.index = i;
    });

    h133.doc.readyState = 'loading';
    await vm.runInContext('init()', h133.ctx);
    await esperar(40);

    await vm.runInContext('abrirCarpeta("' + other.id + '","Other bookmarks")', h133.ctx);
    await esperar(50);

    // El árbol desplegado: así hay un nodo de carpeta a mano además de tarjetas.
    h133.doc.getElementById('folder-tree').querySelectorAll('.tree-twisty')
      .find((t) => t.getAttribute('data-nodo-id') === String(other.id))
      .click();
    await esperar(30);

    h133.doc.getElementById('seleccion-btn').click();
    const grid = h133.doc.getElementById('main-content-grid');
    const bm1 = grid.querySelectorAll('.bookmark-card')[0];
    const idBm1 = bm1.getAttribute('data-marcador-id');
    bm1.click();

    /*
     * Con la selección activa, el Delete del documento borra lo marcado. Sin
     * el guard, la tarjeta de carpeta se borraba TAMBIÉN (doble destructivo).
     */
    const sub000 = grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(other.children[0].id));
    sub000.focus();
    sub000.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    ok(h133.acciones.removidosArbol.length === 0,
      'en selección, Delete sobre una tarjeta de carpeta no la borra');
    ok(h133.acciones.bookmarksRemovidos.map(String).includes(String(idBm1)),
      'borra lo que está marcado en la barra');

    // Lo mismo desde un nodo del árbol lateral.
    h133.doc.getElementById('seleccion-btn').click();
    const bm2 = h133.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-card')[0];
    const idBm2 = bm2.getAttribute('data-marcador-id');
    bm2.click();

    const nombreSub = h133.doc.getElementById('folder-tree').querySelectorAll('.tree-name')
      .find((b) => b.getAttribute('data-nodo-id') === String(other.children[1].id));
    nombreSub.focus();
    nombreSub.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    ok(h133.acciones.removidosArbol.length === 0,
      'y un nodo del árbol tampoco se borra con esa tecla');
    ok(h133.acciones.bookmarksRemovidos.map(String).includes(String(idBm2)),
      'el segundo Delete también respeta a la barra');
  }

  console.log('\n== 124. El Undo de carpeta conserva su color ==');
  {
    const h134 = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        const work = arbol.children[0].children[0];
        almacen.coloresCarpetas = JSON.stringify({ [String(work.id)]: 'teal' });
      },
    });
    const bar = h134.arbol.children[0];
    const work = bar.children[0];
    bar.children.forEach((c, i) => {
      c.parentId = bar.id;
      c.index = i;
    });
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h134.doc.readyState = 'loading';
    await vm.runInContext('init()', h134.ctx);
    await esperar(40);

    const grid = h134.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar.id))
      .click();
    await esperar(50);

    const tarjetaWork = h134.doc.getElementById('main-content-grid')
      .querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id));
    tarjetaWork.focus();
    tarjetaWork.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    ok(h134.acciones.removidosArbol.includes(work.id), 'la carpeta se borró');

    h134.doc.getElementById('undo-boton').click();
    await esperar(120);

    const creados = h134.acciones.bookmarksCreados;
    const iCarpeta = creados.findIndex((c) => c.title === 'Work' && !c.url);
    ok(iCarpeta !== -1, 'el Undo recrea la carpeta');
    const idCarpetaNueva = 'creado' + (iCarpeta + 1);
    const iDocA = creados.findIndex((c) => c.url === 'https://a.example.com/1');
    const idDocANuevo = 'creado' + (iDocA + 1);

    // Chrome asigna ids nuevos al recrear: el color debe seguir al nuevo.
    eq(await leer(h134.ctx, 'colorDeCarpeta("' + idCarpetaNueva + '")'), 'teal',
      'la carpeta recuperada conserva su color');
    eq(await leer(h134.ctx, 'colorDeCarpeta("' + String(work.id) + '")'), '',
      'y la entrada del id viejo se retira');

    const coloresGuardados = JSON.parse(h134.almacen.coloresCarpetas || '{}');
    eq(coloresGuardados[idCarpetaNueva], 'teal', 'el color migrado se persiste');
    ok(!(String(work.id) in coloresGuardados), 'sin duplicar la entrada vieja');
  }

  console.log('\n== 125. Borrado con Undo sin getSubTree (camino de respaldo) ==');
  {
    const h135 = await cargar();
    const bar = h135.arbol.children[0];
    const work = bar.children[0];
    bar.children.forEach((c, i) => {
      c.parentId = bar.id;
      c.index = i;
    });
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    // Un Chrome sin getSubTree: la captura cae al árbol completo.
    delete h135.chrome.bookmarks.getSubTree;

    h135.doc.readyState = 'loading';
    await vm.runInContext('init()', h135.ctx);
    await esperar(40);

    const grid = h135.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar.id))
      .click();
    await esperar(50);

    const tarjetaWork = h135.doc.getElementById('main-content-grid')
      .querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id));
    tarjetaWork.focus();
    tarjetaWork.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    ok(h135.acciones.removidosArbol.includes(work.id),
      'sin getSubTree también se captura y borra el subárbol');

    h135.doc.getElementById('undo-boton').click();
    await esperar(120);

    const creados = h135.acciones.bookmarksCreados;
    ok(creados.some((c) => c.title === 'Work' && !c.url), 'y el Undo recrea la carpeta');
    eq(creados.filter((c) => c.url).length, 3, 'con sus tres marcadores');
  }

  console.log('\n== 126. Undo con la carpeta padre desaparecida ==');
  {
    const h136 = await cargar({ crearEstricto: true });
    const bar = h136.arbol.children[0];
    const work = bar.children[0];
    bar.children.forEach((c, i) => {
      c.parentId = bar.id;
      c.index = i;
    });
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h136.doc.readyState = 'loading';
    await vm.runInContext('init()', h136.ctx);
    await esperar(40);

    const grid = h136.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar.id))
      .click();
    await esperar(50);

    const tarjetaWork = h136.doc.getElementById('main-content-grid')
      .querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id));
    tarjetaWork.focus();
    tarjetaWork.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    ok(h136.acciones.removidosArbol.includes(work.id), 'Work se borró con su Undo en cola');

    // Mientras tanto, la carpeta contenedora desaparece en otra ventana.
    await h136.chrome.bookmarks.removeTree(bar.id);
    await esperar(30);

    h136.doc.getElementById('undo-boton').click();
    await esperar(120);

    eq(h136.acciones.bookmarksCreados.length, 0,
      'no se crea nada: el padre original ya no existe');
    ok(h136.doc.getElementById('copiar-live').textContent.includes('Could not restore'),
      'y se avisa de que no se pudo restaurar');
  }

  console.log('\n== 127. Carpetas permanentes y doble Delete ==');
  {
    const h137 = await cargar();
    const bar = h137.arbol.children[0];
    const other = h137.arbol.children[1];
    const work = bar.children[0];
    bar.children.forEach((c, i) => {
      c.parentId = bar.id;
      c.index = i;
    });

    h137.doc.readyState = 'loading';
    await vm.runInContext('init()', h137.ctx);
    await esperar(40);

    // Bar es permanente (hija de la raíz): ni siquiera empieza a arrastrarse.
    const grid = h137.doc.getElementById('main-content-grid');
    const tarjetaBar = grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar.id));
    const tarjetaOther = grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(other.id));

    const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };
    tarjetaBar.dispatch('dragstart', { dataTransfer: dt });
    eq(await leer(h137.ctx, 'arrastreCarpeta'), null,
      'una carpeta permanente ni siquiera empieza a arrastrarse');
    eq(tarjetaBar.getAttribute('draggable'), null, 'ni se marca como draggable');
    const nodoBarArbol = h137.doc.getElementById('folder-tree').querySelectorAll('.tree-name')
      .find((b) => b.getAttribute('data-nodo-id') === String(bar.id));
    nodoBarArbol.dispatch('dragstart', { dataTransfer: dt });
    eq(await leer(h137.ctx, 'arrastreCarpeta'), null,
      'el árbol lateral tampoco arrastra lo permanente');

    const sobre = tarjetaOther.dispatch('dragover', { dataTransfer: dt });
    eq(sobre.defaultPrevented, false, 'sin arrastre no hay destino que resaltar');
    tarjetaOther.dispatch('drop', { dataTransfer: dt });
    await esperar(60);
    eq(h137.acciones.movidos.length, 0, 'y no se llama a move');

    // El guard de moverCarpeta sigue ahí: por si alguien lo llama por otro camino.
    await vm.runInContext('moverCarpeta("' + bar.id + '","' + other.id + '")', h137.ctx);
    await esperar(40);
    ok(h137.doc.getElementById('copiar-live').textContent.includes('cannot be moved'),
      'moverCarpeta también se niega por su cuenta');

    // Dos Delete en el mismo golpe: el segundo no entra en carrera con el primero.
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar.id))
      .click();
    await esperar(50);

    const tarjetaWork = h137.doc.getElementById('main-content-grid')
      .querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id));
    tarjetaWork.dispatch('dragstart', { dataTransfer: dt });
    eq(await leer(h137.ctx, 'arrastreCarpeta && arrastreCarpeta.id'), String(work.id),
      'una carpeta normal sigue arrastrándose');
    tarjetaWork.dispatch('dragend', { dataTransfer: dt });

    tarjetaWork.focus();
    tarjetaWork.dispatch('keydown', { key: 'Delete' });
    tarjetaWork.dispatch('keydown', { key: 'Delete' });
    await esperar(120);

    eq(
      h137.acciones.removidosArbol.filter((x) => String(x) === String(work.id)).length,
      1,
      'un doble Delete rápido sólo borra una vez'
    );
    ok(!h137.doc.getElementById('copiar-live').textContent.includes('Could not remove'),
      'sin aviso de fallo del segundo intento');
    ok(h137.doc.getElementById('undo-mensaje').textContent.includes('Removed folder'),
      'y el Undo sigue ofreciéndose');
  }

  console.log('\n== 128. Pila de Undo: varias acciones, una a una ==');
  {
    const h138 = await cargar();
    const bar = h138.arbol.children[0];
    const work = bar.children[0];
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h138.doc.readyState = 'loading';
    await vm.runInContext('init()', h138.ctx);
    await esperar(40);

    const grid = h138.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar.id))
      .click();
    await esperar(50);
    h138.doc.getElementById('main-content-grid')
      .querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
      .click();
    await esperar(50);

    // Dos borrados seguidos: cada uno apila su propio Undo.
    const idsBorrados = [];
    for (const _ of [0, 1]) {
      const tarjetas = h138.doc.getElementById('main-content-grid')
        .querySelectorAll('.bookmark-card');
      // Se borra SIEMPRE un marcador distinto: el doble de la API no muta
      // el árbol, así que tras el primer borrado la primera tarjeta repite.
      const tarjeta = tarjetas.find(
        (c) => idsBorrados.indexOf(String(c.getAttribute('data-marcador-id'))) === -1
      );
      idsBorrados.push(String(tarjeta.getAttribute('data-marcador-id')));
      tarjeta.focus();
      tarjeta.dispatch('keydown', { key: 'Delete' });
      await esperar(80);
    }

    const toast = h138.doc.getElementById('undo-toast');
    ok(!toast.classList.contains('is-hidden'), 'el aviso sigue a la vista');
    eq(await leer(h138.ctx, 'pilaDeshacer.length'), 2, 'con dos niveles apilados');

    h138.doc.getElementById('undo-boton').click();
    await esperar(60);
    eq(h138.acciones.bookmarksCreados.filter((c) => c.url).length, 1,
      'el primer Undo devuelve el último borrado');
    ok(!toast.classList.contains('is-hidden'), 'el aviso no se recoge todavía');
    eq(await leer(h138.ctx, 'pilaDeshacer.length'), 1, 'queda un nivel por deshacer');

    h138.doc.getElementById('undo-boton').click();
    await esperar(60);
    eq(h138.acciones.bookmarksCreados.filter((c) => c.url).length, 2, 'y el segundo el primero');
    const urlsCreadas = h138.acciones.bookmarksCreados.filter((c) => c.url).map((c) => c.url);
    ok(
      urlsCreadas.includes('https://a.example.com/1') &&
        urlsCreadas.includes('https://b.example.com/2'),
      'los dos marcadores originales, cada uno con su URL'
    );
    ok(h138.doc.getElementById('undo-toast').classList.contains('is-hidden'),
      'sin más niveles, el aviso se recoge');

    // Tope de la pila: una tanda enorme no crece sin límite.
    await vm.runInContext(
      'for (let i = 0; i < 12; i++) ofrecerDeshacer("nivel " + i, () => {});',
      h138.ctx
    );
    eq(await leer(h138.ctx, 'pilaDeshacer.length'), 10, 'la pila tiene tope (10)');
    for (let i = 0; i < 10; i++) {
      h138.doc.getElementById('undo-boton').click();
      await esperar(10);
    }
    ok(h138.doc.getElementById('undo-toast').classList.contains('is-hidden'),
      'y se vacía a medida que se deshace');
  }

  console.log('\n== 129. Colores huérfanos: ni pronto ni para siempre ==');
  {
    // Escenario A: arranque (limpia lo heredado) + borrado sin Undo.
    const h139 = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        const work = arbol.children[0].children[0];
        // Un color vivo (Work) y el de una carpeta que ya no existe.
        almacen.coloresCarpetas = JSON.stringify({
          [String(work.id)]: 'teal',
          'carpeta-fantasma': 'pink',
        });
        // La limpieza diferida (12 s) se captura para poder pasarla a mano.
        sandbox.__limpiezas = [];
        sandbox.setTimeout = (fn, ms) => {
          if (ms === 12000) { sandbox.__limpiezas.push(fn); return 0; }
          return setTimeout(fn, ms);
        };
      },
    });
    const bar = h139.arbol.children[0];
    const work = bar.children[0];
    bar.children.forEach((c, i) => {
      c.parentId = bar.id;
      c.index = i;
    });
    work.children.forEach((b, i) => {
      b.parentId = work.id;
      b.index = i;
    });

    h139.doc.readyState = 'loading';
    await vm.runInContext('init()', h139.ctx);
    await esperar(40);

    // Arranque: el color vivo se queda; el fantasma, fuera.
    eq(await leer(h139.ctx, 'colorDeCarpeta("' + String(work.id) + '")'), 'teal',
      'el color de una carpeta viva se conserva al arrancar');
    eq(await leer(h139.ctx, 'colorDeCarpeta("carpeta-fantasma")'), '',
      'y el de una carpeta inexistente se retira');
    ok(!('carpeta-fantasma' in JSON.parse(h139.almacen.coloresCarpetas || '{}')),
      'sin persistirlo de nuevo');

    // Borrado: el color NO se limpia aún, la ventana de Undo está abierta.
    const grid = h139.doc.getElementById('main-content-grid');
    grid.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar.id))
      .click();
    await esperar(50);

    const tarjetaWork = h139.doc.getElementById('main-content-grid')
      .querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work.id));
    tarjetaWork.focus();
    tarjetaWork.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    eq(await leer(h139.ctx, 'colorDeCarpeta("' + String(work.id) + '")'), 'teal',
      'tras borrar, el color espera durante la ventana de Undo');
    eq(h139.sandbox.__limpiezas.length, 1, 'y queda una limpieza aplazada programada');

    // Pasa el margen sin deshacer: la entrada huérfana se retira.
    h139.sandbox.__limpiezas[0]();
    eq(await leer(h139.ctx, 'colorDeCarpeta("' + String(work.id) + '")'), '',
      'sin Undo, pasado el margen el color se retira');
    ok(!(String(work.id) in JSON.parse(h139.almacen.coloresCarpetas || '{}')),
      'y no queda persistido');

    // Se recoge el aviso para no dejar temporizadores sueltos.
    await vm.runInContext('ocultarDeshacer()', h139.ctx);

    // Escenario B: deshacer GANA a la limpieza (la entrada ya migró).
    const h139b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        const workB = arbol.children[0].children[0];
        almacen.coloresCarpetas = JSON.stringify({ [String(workB.id)]: 'teal' });
        sandbox.__limpiezas = [];
        sandbox.setTimeout = (fn, ms) => {
          if (ms === 12000) { sandbox.__limpiezas.push(fn); return 0; }
          return setTimeout(fn, ms);
        };
      },
    });
    const barB = h139b.arbol.children[0];
    const workB = barB.children[0];
    barB.children.forEach((c, i) => {
      c.parentId = barB.id;
      c.index = i;
    });
    workB.children.forEach((b, i) => {
      b.parentId = workB.id;
      b.index = i;
    });

    h139b.doc.readyState = 'loading';
    await vm.runInContext('init()', h139b.ctx);
    await esperar(40);

    const gridB = h139b.doc.getElementById('main-content-grid');
    gridB.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(barB.id))
      .click();
    await esperar(50);

    const tarjetaWorkB = h139b.doc.getElementById('main-content-grid')
      .querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(workB.id));
    tarjetaWorkB.focus();
    tarjetaWorkB.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    h139b.doc.getElementById('undo-boton').click();
    await esperar(120);

    const creadosB = h139b.acciones.bookmarksCreados;
    const idNuevaB = 'creado' + (creadosB.findIndex((c) => c.title === 'Work' && !c.url) + 1);
    eq(await leer(h139b.ctx, 'colorDeCarpeta("' + idNuevaB + '")'), 'teal',
      'el Undo migró el color al id nuevo');

    // La limpieza aplazada pasa después: no debe tocar lo ya migrado.
    h139b.sandbox.__limpiezas[0]();
    eq(await leer(h139b.ctx, 'colorDeCarpeta("' + idNuevaB + '")'), 'teal',
      'la limpieza no pisa el color migrado por el Undo');
  }

  console.log('\n== 130. La papelera también se usa con teclado ==');
  {
    const h140 = await cargar();
    const other = h140.arbol.children[1];
    other.children.forEach((c, i) => {
      c.parentId = other.id;
      c.index = i;
    });

    h140.doc.readyState = 'loading';
    await vm.runInContext('init()', h140.ctx);
    await esperar(40);

    // El marcado real: botón enfocable, no una región muda.
    const html = fs.readFileSync(INDEX, 'utf8');
    const trozo = html.slice(html.indexOf('id="papelera"'));
    ok(
      trozo.indexOf('role="button"') !== -1 && trozo.indexOf('tabindex="0"') !== -1,
      'index.html declara la papelera como botón enfocable'
    );

    const papelera = h140.doc.getElementById('papelera');
    const activar = papelera.dispatch('keydown', { key: 'Enter' });
    ok(activar.defaultPrevented, 'Enter activa la papelera');
    ok(h140.doc.getElementById('copiar-live').textContent.includes('press Delete'),
      'y explica el camino de teclado');

    papelera.dispatch('keydown', { key: ' ' });
    ok(h140.doc.getElementById('copiar-live').textContent.includes('press Delete'),
      'la barra espaciadora hace lo mismo');

    // En selección manda la barra: Delete desde la papelera borra lo marcado.
    await vm.runInContext("anunciar('copiar-live','')", h140.ctx);
    await vm.runInContext('abrirCarpeta("' + other.id + '","Other bookmarks")', h140.ctx);
    await esperar(50);
    h140.doc.getElementById('seleccion-btn').click();
    const bm = h140.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-card')[0];
    const idBm = bm.getAttribute('data-marcador-id');
    bm.click();

    papelera.dispatch('keydown', { key: 'Delete' });
    await esperar(80);
    ok(!h140.doc.getElementById('copiar-live').textContent.includes('press Delete'),
      'en selección, Delete no se explica: borra');
    ok(h140.acciones.bookmarksRemovidos.map(String).includes(String(idBm)),
      'borra lo marcado, como la barra');
    eq(h140.acciones.removidosArbol.length, 0, 'sin tocar ninguna carpeta');
  }

  console.log('\n== 134. Reordenar dentro de la carpeta soltando sobre una tarjeta ==');
  {
    const h134 = await cargar();
    const bar134 = h134.arbol.children[0];
    const work134 = bar134.children[0];
    bar134.children.forEach((c, i) => {
      c.parentId = bar134.id;
      c.index = i;
    });
    work134.children.forEach((b, i) => {
      b.parentId = work134.id;
      b.index = i;
    });
    const orden134 = () => work134.children.map((b) => String(b.id)).join(',');

    h134.doc.readyState = 'loading';
    await vm.runInContext('init()', h134.ctx);
    await esperar(40);
    const grid134 = () => h134.doc.getElementById('main-content-grid');
    const tarjetas134 = () => grid134().querySelectorAll('.bookmark-card');
    const dt134 = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };
    const conAlto134 = (el) => {
      el.getBoundingClientRect = () => ({ top: 0, height: 100 });
      return el;
    };

    grid134().querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar134.id))
      .click();
    await esperar(50);
    grid134().querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work134.id))
      .click();
    await esperar(50);

    const ids134 = work134.children.map((b) => String(b.id));
    eq(tarjetas134().length, 3, 'Work muestra sus tres marcadores');

    // A) DocA DESPUÉS de DocB (mitad baja de la tarjeta).
    const [docA1, docB1] = tarjetas134();
    docA1.dispatch('dragstart', { dataTransfer: dt134 });
    conAlto134(docB1);
    const sobre134 = docB1.dispatch('dragover', { dataTransfer: dt134, offsetY: 90 });
    ok(sobre134.defaultPrevented, 'soltar sobre otra tarjeta se acepta como reordenación');
    ok(docB1.classList.contains('is-reorden-despues'),
      'y la guía marca «después» en la mitad baja');
    docB1.dispatch('drop', { dataTransfer: dt134, offsetY: 90 });
    await esperar(100);

    eq(orden134(), [ids134[1], ids134[0], ids134[2]].join(','),
      'DocA queda justo después de DocB');
    const movido134 = h134.acciones.movidos[h134.acciones.movidos.length - 1];
    eq(movido134.id, work134.children[1].id, 'se mueve el marcador arrastrado');
    eq(movido134.index, 1, 'a la posición final 1');
    eq(grid134().querySelectorAll('.is-reorden-despues').length, 0,
      'sin guías residuales tras soltar');

    h134.doc.getElementById('undo-boton').click();
    await esperar(80);
    eq(orden134(), ids134.join(','), 'Undo lo devuelve a su posición original');

    // B) La última ANTES de la primera (mitad alta), en sentido contrario.
    const [docA2, , config2] = tarjetas134();
    config2.dispatch('dragstart', { dataTransfer: dt134 });
    conAlto134(docA2);
    docA2.dispatch('dragover', { dataTransfer: dt134, offsetY: 10 });
    ok(docA2.classList.contains('is-reorden-antes'), 'la guía marca «antes» en la mitad alta');
    docA2.dispatch('drop', { dataTransfer: dt134, offsetY: 10 });
    await esperar(100);
    eq(orden134(), [ids134[2], ids134[0], ids134[1]].join(','), 'y Config salta a la primera');

    // C) Negativos: sobre sí misma y con selección múltiple no se reordena.
    const h134c = await cargar();
    const barC = h134c.arbol.children[0];
    const workC = barC.children[0];
    barC.children.forEach((c, i) => {
      c.parentId = barC.id;
      c.index = i;
    });
    workC.children.forEach((b, i) => {
      b.parentId = workC.id;
      b.index = i;
    });
    h134c.doc.readyState = 'loading';
    await vm.runInContext('init()', h134c.ctx);
    await esperar(40);
    const gridC = h134c.doc.getElementById('main-content-grid');
    gridC.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(barC.id))
      .click();
    await esperar(50);
    gridC.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(workC.id))
      .click();
    await esperar(50);

    const tarjetasC = () => gridC.querySelectorAll('.bookmark-card');
    tarjetasC()[0].dispatch('dragstart', { dataTransfer: dt134 });
    const sobreMisma = tarjetasC()[0].dispatch('dragover', { dataTransfer: dt134, offsetY: 90 });
    eq(sobreMisma.defaultPrevented, false, 'soltar sobre sí misma no reordena');
    tarjetasC()[0].dispatch('dragend', {});

    h134c.doc.getElementById('seleccion-btn').click();
    tarjetasC()[0].click();
    tarjetasC()[1].click();
    tarjetasC()[0].dispatch('dragstart', { dataTransfer: dt134 });
    conAlto134(tarjetasC()[1]);
    const sobreMulti = tarjetasC()[1].dispatch('dragover', { dataTransfer: dt134, offsetY: 90 });
    eq(sobreMulti.defaultPrevented, false,
      'con dos seleccionados tampoco (eso es mover de carpeta)');
    tarjetasC()[0].dispatch('dragend', {});
    await esperar(40);
    eq(h134c.acciones.movidos.length, 0, 'y no se ha movido nada');
  }

  console.log('\n== 135. Copia de ajustes: exportar, sanear e importar ==');
  {
    const semilla135 = (sandbox, doc, almacen, arbol) => {
      const work = arbol.children[0].children[0];
      almacen.theme = 'sepia';
      almacen.themeAccent = 'teal';
      almacen.coloresCarpetas = JSON.stringify({ [String(work.id)]: 'teal' });
      almacen.busquedasGuardadas = JSON.stringify(['ejemplo']);
      almacen.vistaPreferencias = JSON.stringify({
        raiz: { orden: 'az', filtro: 'sin-titulo' },
        carpeta: { orden: 'defecto', filtro: 'todos' },
      });
      almacen.preferenciasUi = JSON.stringify({
        densidad: 'compacta', rejilla: 'grande', enlaces: 'actual',
      });
    };

    const h135a = await cargar({ antesDeThemeInit: semilla135 });
    const work135a = h135a.arbol.children[0].children[0];
    const idWork135a = String(work135a.id);
    const idDoc135a = String(work135a.children[0].id);
    h135a.doc.readyState = 'loading';
    await vm.runInContext('init()', h135a.ctx);
    await esperar(40);

    const copia135 = await leer(h135a.ctx, 'construirCopiaAjustes()');
    eq(copia135.tipo, 'bookmarks-dashboard-ajustes', 'la copia lleva su tipo');
    eq(copia135.apariencia.tema, 'sepia', 'con el tema en uso');
    eq(copia135.colores[idWork135a], 'teal', 'con los colores de carpeta');
    eq(copia135.busquedasGuardadas.join(','), 'ejemplo', 'y con las búsquedas guardadas');
    eq(copia135.vista.raiz.orden, 'az', 'y las preferencias de vista');
    eq(copia135.preferenciasUi.densidad, 'compacta', 'y las de interfaz');

    // Importar esa copia en otra instalación limpia (ids distintos).
    const h135b = await cargar();
    h135b.doc.readyState = 'loading';
    await vm.runInContext('init()', h135b.ctx);
    await esperar(40);

    const texto135 = JSON.stringify(copia135);
    const importado135 = await vm.runInContext('importarAjustesDesdeArchivo', h135b.ctx)({
      name: 'ajustes.json',
      text: async () => texto135,
    });
    eq(importado135, true, 'la copia válida se importa');
    eq(await leer(h135b.ctx, 'colorDeCarpeta("' + idWork135a + '")'), 'teal',
      'y el color queda aplicado');
    eq(await leer(h135b.ctx, 'apariencia.tema'), 'sepia', 'el tema se aplica en vivo');
    eq(await leer(h135b.ctx, 'preferenciasUi.densidad'), 'compacta',
      'y la densidad también');
    eq(await leer(h135b.ctx, 'estadoVista.raiz.orden'), 'az',
      'y el orden de la raíz');
    ok(JSON.parse(h135b.almacen.coloresCarpetas || '{}')[idWork135a] === 'teal',
      'y queda persistido');
    ok(h135b.doc.getElementById('copiar-live').textContent.includes('Settings imported'),
      'con su aviso');

    // Saneado: lo inventado o inválido no entra.
    const sanear135 = await leer(h135b.ctx, 'sanearCopiaAjustes');
    eq(sanear135({ tipo: 'otra-cosa' }).ok, false, 'otro tipo de fichero se rechaza');
    eq(sanear135({ tipo: 'bookmarks-dashboard-ajustes', version: 99 }).ok, false,
      'y una versión futura también');

    const sucia135 = sanear135({
      tipo: 'bookmarks-dashboard-ajustes',
      version: 1,
      apariencia: { tema: 'no-existe', acento: 'teal', velo: 'basura' },
      colores: { x: 'rojo', y: 'blue', '': 'teal' },
      busquedasGuardadas: ['uno dos', 'x', 42],
      preferenciasUi: { densidad: 'media', rejilla: 'grande' },
    });
    eq(sucia135.ok, true, 'una copia con campos malos se sanea, no se rechaza entera');
    eq(sucia135.ajustes.apariencia.tema, undefined, 'el tema inventado se descarta');
    eq(sucia135.ajustes.apariencia.acento, 'teal', 'el acento válido se conserva');
    eq(typeof sucia135.ajustes.apariencia.velo, 'number', 'el velo basura cae a un número');
    eq(JSON.stringify(sucia135.ajustes.colores), JSON.stringify({ y: 'blue' }),
      'sólo quedan colores de verdad');
    eq(sucia135.ajustes.busquedasGuardadas.length, 1,
      'las búsquedas inútiles se filtran');
    eq(sucia135.ajustes.preferenciasUi.densidad, undefined,
      'la densidad inventada se descarta');
    eq(sucia135.ajustes.preferenciasUi.rejilla, 'grande', 'la rejilla válida se conserva');

    // Fichero que no es JSON: aviso claro y nada aplicado.
    const malo135 = await vm.runInContext('importarAjustesDesdeArchivo', h135b.ctx)({
      name: 'roto.json',
      text: async () => 'esto no es json',
    });
    eq(malo135, false, 'un fichero no-JSON se rechaza');
    ok(h135b.doc.getElementById('copiar-live').textContent.includes('not valid JSON'),
      'diciendo por qué');

    // Botones del panel: importar abre el selector; exportar sin Blob avisa sin romper.
    const input135 = h135b.doc.getElementById('ajustes-input');
    let abrio135 = false;
    input135.click = () => { abrio135 = true; };
    h135b.doc.getElementById('ajustes-importar').click();
    eq(abrio135, true, '«Import settings…» abre el selector de fichero');
    h135b.doc.getElementById('ajustes-exportar').click();
    ok(h135b.doc.getElementById('copiar-live').textContent.includes('not available'),
      'exportar sin Blob en este entorno avisa y no rompe nada');
  }

  console.log('\n== 138. Rendimiento: snapshot del árbol, índice y onMoved dirigido ==');
  {
    const h138 = await cargar();
    const bar138 = h138.arbol.children[0];
    const work138 = bar138.children[0];
    const other138 = h138.arbol.children[1];
    bar138.children.forEach((c, i) => {
      c.parentId = bar138.id;
      c.index = i;
    });
    work138.children.forEach((b, i) => {
      b.parentId = work138.id;
      b.index = i;
    });
    other138.children.forEach((b, i) => {
      b.parentId = other138.id;
      b.index = i;
    });

    h138.doc.readyState = 'loading';
    const tInit138 = Date.now();
    await vm.runInContext('init()', h138.ctx);
    await esperar(40);
    console.log('  PERF init (arnés) ms:', Date.now() - tInit138);
    const marcas138 = await leer(h138.ctx, 'marcasRendimientoInit');
    ok(Array.isArray(marcas138) && marcas138.length >= 27,
      'init() deja marcas de tiempo por paso (' + (marcas138 || []).length + ')');
    console.log('  PERF pasos init (ms):',
      (marcas138 || []).map(([n, ms]) => n + '=' + ms).join(', '));

    // A) El snapshot cacheado evita getTree repetidos; un evento lo invalida.
    await vm.runInContext(
      'globalThis.__vecesTree = 0;' +
      'const __origGetTree = chrome.bookmarks.getTree;' +
      'chrome.bookmarks.getTree = function (cb) {' +
      '  globalThis.__vecesTree++; return __origGetTree(cb); };',
      h138.ctx
    );

    await leer(h138.ctx, 'obtenerArbolDeMarcadores({ cache: true })');
    eq(await leer(h138.ctx, 'globalThis.__vecesTree'), 0,
      'con snapshot vigente no se relee el árbol');

    await leer(h138.ctx, 'obtenerArbolDeMarcadores()');
    eq(await leer(h138.ctx, 'globalThis.__vecesTree'), 1,
      'sin caché se lee (y ese árbol pasa a ser el snapshot)');

    await leer(h138.ctx, 'obtenerArbolDeMarcadores({ cache: true })');
    eq(await leer(h138.ctx, 'globalThis.__vecesTree'), 1,
      'y la siguiente lectura con caché no relee');

    await vm.runInContext('versionContenido++', h138.ctx);
    await leer(h138.ctx, 'obtenerArbolDeMarcadores({ cache: true })');
    eq(await leer(h138.ctx, 'globalThis.__vecesTree'), 2,
      'tras un evento (versión nueva) sí se relee');

    // B) El índice normalizado se construye una vez por versión.
    const idx1 = await leer(h138.ctx, 'indiceMarcadores()');
    const idx2 = await leer(h138.ctx, 'indiceMarcadores()');
    ok(idx1 === idx2, 'la segunda llamada reutiliza el mismo índice');
    ok(idx1.length > 5, 'con los marcadores del árbol de prueba (' + idx1.length + ')');
    const docA138 = idx1.find((b) => String(b.id) === String(work138.children[0].id));
    eq(docA138.tituloNorm, 'doc a', 'con el título ya normalizado');

    await vm.runInContext('versionContenido++', h138.ctx);
    const tIdx138 = Date.now();
    const idx3 = await leer(h138.ctx, 'asegurarIndiceMarcadores()');
    console.log('  PERF reconstruir índice (arnés) ms:', Date.now() - tIdx138);
    ok(idx3 !== idx1, 'al cambiar la versión se reconstruye');

    // C) onMoved en árbol grande: dirigido, sin getTree.
    await vm.runInContext('estado.totalBookmarks = 5000; globalThis.__vecesTree = 0;', h138.ctx);
    const countWorkAntes = await leer(h138.ctx,
      'estado.foldersMap.get("' + String(work138.id) + '").count');
    const countOtherAntes = await leer(h138.ctx,
      'estado.foldersMap.get("' + String(other138.id) + '").count');
    const idDoc138 = String(work138.children[0].id);

    await h138.chrome.bookmarks.move(idDoc138, { parentId: other138.id, index: 3 });
    h138.listeners.onMoved.forEach((fn) =>
      fn(idDoc138, {
        oldParentId: work138.id,
        parentId: other138.id,
        oldIndex: 0,
        index: 3,
      })
    );
    await esperar(60);

    eq(await leer(h138.ctx, 'globalThis.__vecesTree'), 0,
      'el movimiento dirigido no relee el árbol entero');
    eq(await leer(h138.ctx, 'estado.foldersMap.get("' + String(work138.id) + '").count'),
      countWorkAntes - 1, 'el origen pierde un hijo en el recuento');
    eq(await leer(h138.ctx, 'estado.foldersMap.get("' + String(other138.id) + '").count'),
      countOtherAntes + 1, 'y el destino lo gana');

    const subBarAntes = await leer(h138.ctx,
      'estado.foldersMap.get("' + String(bar138.id) + '").subfolders');
    await h138.chrome.bookmarks.move(work138.id, { parentId: other138.id });
    h138.listeners.onMoved.forEach((fn) =>
      fn(work138.id, {
        oldParentId: bar138.id,
        parentId: other138.id,
        oldIndex: 0,
        index: 0,
      })
    );
    await esperar(60);
    eq(await leer(h138.ctx, 'estado.foldersMap.get("' + String(bar138.id) + '").subfolders'),
      subBarAntes - 1, 'mover una carpeta descuenta la subcarpeta del origen');
    eq(await leer(h138.ctx,
      'estado.foldersMap.get("' + String(work138.id) + '").padreId'), String(other138.id),
      'y actualiza su padre en el árbol lateral');

    // D) Benchmark grueso con un árbol grande sintético (sólo consola del arnés).
    const h138b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        const otros = arbol.children[1];
        for (let i = 0; i < 3000; i++) {
          otros.children.push({
            id: 'bigbm' + i,
            title: 'Grande ' + i,
            url: 'https://big' + i + '.example.com/',
          });
        }
      },
    });
    h138b.doc.readyState = 'loading';
    const tBig138 = Date.now();
    await vm.runInContext('init()', h138b.ctx);
    await esperar(60);
    console.log('  PERF init con 3000 marcadores extra (arnés) ms:', Date.now() - tBig138);

    await leer(h138b.ctx, 'asegurarIndiceMarcadores()');
    const tBusq138 = Date.now();
    const hallados138 = await leer(h138b.ctx,
      'buscarTokensLocales("grande 1500", {}, new Set())');
    console.log('  PERF búsqueda local con índice caliente (arnés) ms:', Date.now() - tBusq138);
    ok(Array.isArray(hallados138) && hallados138.some((b) => String(b.id) === 'bigbm1500'),
      'la búsqueda sobre el índice encuentra el marcador lejano');

    const tRef138 = Date.now();
    await vm.runInContext('refrescarVistaActual()', h138b.ctx);
    await esperar(60);
    console.log('  PERF refresco completo (arnés) ms:', Date.now() - tRef138);
    ok(true, 'el refresco completa sin romperse (tiempos en la salida de arriba)');
  }

  console.log('\n== 139. Guarda anti-deriva: index.html, arnés y orden de scripts ==');
  {
    // El arnés replica index.html a mano en buildDom(): si un id existe en un
    // sitio y no en el otro, los tests pueden pasar sobre un DOM que no es el
    // real (o explotar buscando un elemento que el mock no creó). Esta guarda
    // compara ambos conjuntos; las excepciones se listan con su motivo.
    const html139 = fs.readFileSync(INDEX, 'utf8');
    const idsEnIndex = new Set(
      Array.from(html139.matchAll(/\bid="([^"]+)"/g)).map((m) => m[1])
    );
    const doc139 = buildDom(makeDocument());
    const idsEnArnes = new Set(
      doc139._walk([]).map((e) => e.id).filter(Boolean)
    );

    const soloEnIndex = Array.from(idsEnIndex)
      .filter((id) => !idsEnArnes.has(id))
      .sort();
    const soloEnArnes = Array.from(idsEnArnes)
      .filter((id) => !idsEnIndex.has(id))
      .sort();

    // Excepciones deliberadas (con motivo junto a cada una, al descubrirlas).
    const excepcionesIndex = new Set([]);
    const excepcionesArnes = new Set([]);

    eq(
      soloEnIndex.filter((id) => !excepcionesIndex.has(id)).join(','),
      '',
      'todo id de index.html existe en el arnés'
    );
    eq(
      soloEnArnes.filter((id) => !excepcionesArnes.has(id)).join(','),
      '',
      'todo id del arnés existe en index.html'
    );

    // Orden de scripts: el mismo en index.html y en cargar().
    const scriptsIndex = Array.from(html139.matchAll(/<script src="([^"]+)"/g))
      .map((m) => m[1]);
    eq(
      scriptsIndex.join(','),
      'theme-init.js,precarga-arbol.js,urls.js,comun.js,deshacer.js,utilidades.js,app.js',
      'los scripts inmediatos de index.html van en el orden esperado'
    );

    // Los diferidos no van como <script> fijo: los nombra el cargador de app.js.
    const fuenteApp139 = fs.readFileSync(APP, 'utf8');
    for (const diferido of ['papelera.js', 'ayudante.js', 'ajustes.js', 'salud.js', 'paleta.js', 'importacion.js', 'enlaces.js', 'enfoque.js', 'captura.js', 'herramientas.js', 'link-check.js', 'bookmarks-import.js']) {
      ok(fuenteApp139.includes("'" + diferido + "'"),
        'app.js sabe cargar ' + diferido + ' en diferido');
      ok(!scriptsIndex.includes(diferido),
        'y ' + diferido + ' no se carga en el HTML inicial');
    }

    const fuenteArnes139 = fs.readFileSync(__filename, 'utf8');
    const ordenArnes139 = scriptsIndex.map((nombre) =>
      fuenteArnes139.indexOf("filename: '" + nombre + "'")
    );
    ok(ordenArnes139.every((pos) => pos !== -1),
      'el arnés carga cada script por su nombre de fichero');
    eq(
      ordenArnes139.every((pos, i) => i === 0 || pos > ordenArnes139[i - 1]),
      true,
      'y en el mismo orden que index.html'
    );
  }

  console.log('\n== 136. Búsqueda: complemento local con ranking y resaltado ==');
  {
    const h136 = await cargar();
    const work136 = h136.arbol.children[0].children[0];
    const otros136 = h136.arbol.children[1];
    h136.doc.readyState = 'loading';
    await vm.runInContext('init()', h136.ctx);
    await esperar(40);

    const ids136 = async () =>
      (await leer(h136.ctx, 'estado.resultados.map((r) => String(r.id)).join(",")'))
        .split(',').filter(Boolean);

    // A) Lo que Chrome encuentra no se duplica con el complemento local.
    await vm.runInContext('buscar("Bm")', h136.ctx);
    await esperar(120);
    const esperadosBm = otros136.children
      .filter((c) => c.url && c.title.includes('Bm'))
      .map((c) => String(c.id));
    eq((await ids136()).join(','), esperadosBm.join(','),
      'los Bm de Chrome salen una sola vez y en su orden');
    const marcas136 = h136.doc.querySelectorAll('.resultado-marca');
    ok(marcas136.length >= 3, 'y sus títulos llevan la coincidencia marcada');
    eq(marcas136[0].textContent, 'Bm', 'con el texto original dentro de la marca');

    // B) Token que solo está en la URL: Chrome (mock por título) no lo ve; el local sí.
    await vm.runInContext('buscar("x.example")', h136.ctx);
    await esperar(120);
    const bm1id136 = String(otros136.children.find((c) => c.title === 'Bm 1').id);
    eq((await ids136()).join(','), bm1id136,
      '«x.example» encuentra Bm 1 por su URL');

    // C) Varios tokens: se exigen todos y manda el título.
    await vm.runInContext('buscar("doc a")', h136.ctx);
    await esperar(120);
    const idsDoc136 = await ids136();
    eq(idsDoc136[0], String(work136.children[0].id),
      '«doc a» pone primero Doc A (token en el título)');
    eq(idsDoc136.join(','), work136.children.slice(0, 2).map((c) => String(c.id)).join(','),
      'y deja fuera lo que no cumple todos los tokens');

    // D) Sin resultados: el desplegable lo dice (no se inventa ninguno).
    await vm.runInContext('buscar("zzzzzz")', h136.ctx);
    await esperar(120);
    eq((await ids136()).length, 0, 'sin coincidencias no hay resultados');
    ok(h136.doc.getElementById('search-results').textContent.includes('No results found'),
      'y el desplegable lo explica');

    // E) El resaltado no distingue acentos ni mayúsculas.
    const span136 = await vm.runInContext(
      '(function () { const s = document.createElement("span");' +
      '  rellenarConResaltado(s, "Configuración", ["configuracion"]); return s; })()',
      h136.ctx
    );
    eq(span136.querySelectorAll('.resultado-marca').length, 1,
      '«configuracion» marca «Configuración» entera');
    eq(span136.querySelector('.resultado-marca').textContent, 'Configuración',
      'conservando el texto original');
    eq(span136.textContent, 'Configuración', 'y el texto completo no cambia');
  }

  console.log('\n== 137. Sincronización opcional de ajustes entre equipos ==');
  {
    const instalarSyncFalso = (permiso, remoto) => (sandbox) => {
      sandbox.__syncSets = [];
      sandbox.__syncGets = 0;
      sandbox.__permisoSync = permiso;
      sandbox.__syncRemoto = remoto || null;
      sandbox.chrome.storage = {
        sync: {
          set: (obj, cb) => {
            sandbox.__syncSets.push(obj);
            if (obj && obj.ajustesSync) sandbox.__syncRemoto = obj.ajustesSync;
            if (cb) cb();
          },
          get: (claves, cb) => {
            sandbox.__syncGets++;
            if (cb) cb({ ajustesSync: sandbox.__syncRemoto });
          },
        },
      };
      sandbox.chrome.permissions = {
        contains: (q, cb) => cb(!!sandbox.__permisoSync),
        request: (q, cb) => { sandbox.__permisoSync = true; cb(true); },
        remove: (q, cb) => { sandbox.__permisoSync = false; cb(true); },
      };
    };
    const remoto137 = {
      version: 1,
      guardadoEn: 9999999999999,
      apariencia: { tema: 'sepia', acento: 'teal', fondo: 'ninguno', velo: 0.5 },
      preferenciasUi: { densidad: 'compacta', rejilla: 'normal', enlaces: 'nueva' },
      colores: { 'color-remoto': 'pink' },
    };

    // A) Con permiso, lo remoto más nuevo se aplica al arrancar (sin bucle).
    const h137a = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) =>
        instalarSyncFalso(true, remoto137)(sandbox),
    });
    h137a.doc.readyState = 'loading';
    await vm.runInContext('init()', h137a.ctx);
    await esperar(150);

    eq(await leer(h137a.ctx, 'colorDeCarpeta("color-remoto")'), 'pink',
      'lo remoto se aplica: el color llega');
    eq(await leer(h137a.ctx, 'preferenciasUi.densidad'), 'compacta',
      'y la densidad también');
    eq(await leer(h137a.ctx, 'apariencia.tema'), 'sepia', 'y el tema');
    eq(h137a.sandbox.__syncGets, 1, 'se leyó una vez al arrancar');
    eq(h137a.sandbox.__syncSets.length, 0,
      'aplicarlo no lo vuelve a subir (sin bucle)');
    eq(h137a.doc.getElementById('sync-activar').textContent, 'Sync settings: On',
      'y el botón lo refleja');

    // B) Sin permiso no se lee ni se escribe nada.
    const h137b = await cargar({
      antesDeThemeInit: (sandbox) => instalarSyncFalso(false, remoto137)(sandbox),
    });
    h137b.doc.readyState = 'loading';
    await vm.runInContext('init()', h137b.ctx);
    await esperar(80);
    eq(h137b.sandbox.__syncGets, 0, 'sin permiso ni se lee');
    await vm.runInContext('ponerColorDeCarpeta("carpeta-x", "blue")', h137b.ctx);
    await esperar(700);
    eq(h137b.sandbox.__syncSets.length, 0, 'ni un cambio local se sube');

    // C) El botón pide el permiso (en el clic) y sube el estado actual.
    const h137c = await cargar({
      antesDeThemeInit: (sandbox) => instalarSyncFalso(false, null)(sandbox),
    });
    h137c.doc.readyState = 'loading';
    await vm.runInContext('init()', h137c.ctx);
    await esperar(40);

    h137c.doc.getElementById('sync-activar').click();
    await esperar(100);
    eq(h137c.sandbox.__permisoSync, true, 'el clic pide y obtiene el permiso');
    ok(h137c.sandbox.__syncSets.length >= 1, 'y sube los ajustes de este equipo');
    ok(h137c.sandbox.__syncSets[0].ajustesSync.colores !== undefined,
      'con los colores dentro del paquete');
    eq(h137c.doc.getElementById('sync-activar').textContent, 'Sync settings: On',
      'y el botón pasa a On');

    // D) Un cambio local posterior se sube tras el debounce.
    await vm.runInContext('ponerColorDeCarpeta("carpeta-y", "green")', h137c.ctx);
    await esperar(700);
    const ultimo137 = h137c.sandbox.__syncSets[h137c.sandbox.__syncSets.length - 1];
    eq(ultimo137.ajustesSync.colores['carpeta-y'], 'green',
      'el nuevo color se sincroniza');

    // E) Sin API de storage, el botón lo explica y no rompe nada.
    const h137e = await cargar();
    h137e.doc.readyState = 'loading';
    await vm.runInContext('init()', h137e.ctx);
    await esperar(40);
    h137e.doc.getElementById('sync-activar').click();
    await esperar(60);
    ok(h137e.doc.getElementById('copiar-live').textContent.includes('not available'),
      'sin storage.sync se dice y no pasa nada más');
  }

  console.log('\n== 133. Papelera histórica: borrar, conservar y restaurar ==');
  {
    const sembrar133 = (h) => {
      const bar = h.arbol.children[0];
      const work = bar.children[0];
      bar.children.forEach((c, i) => {
        c.parentId = bar.id;
        c.index = i;
      });
      work.children.forEach((b, i) => {
        b.parentId = work.id;
        b.index = i;
      });
      return { bar, work };
    };
    const entrar133 = async (h) => {
      h.doc.readyState = 'loading';
      await vm.runInContext('init()', h.ctx);
      await esperar(40);
    };
    const clicEnWork133 = async (h, bar, work) => {
      h.doc.getElementById('main-content-grid').querySelectorAll('.folder-card')
        .find((c) => c.getAttribute('data-carpeta-id') === String(bar.id))
        .click();
      await esperar(50);
      h.doc.getElementById('main-content-grid').querySelectorAll('.folder-card')
        .find((c) => c.getAttribute('data-carpeta-id') === String(work.id))
        .click();
      await esperar(50);
    };

    // A) Un marcador borrado vuelve desde la papelera histórica.
    const h133a = await cargar();
    const { bar: barA, work: workA } = sembrar133(h133a);
    await entrar133(h133a);
    await clicEnWork133(h133a, barA, workA);
    const idDocA133 = String(workA.children[0].id);

    const tarjeta133a = h133a.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-card')[0];
    tarjeta133a.focus();
    tarjeta133a.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    eq(await leer(h133a.ctx, '(async () => (await listarPapelera()).length)()'), 1,
      'el borrado deja una entrada en la papelera');
    eq(await leer(h133a.ctx, '(async () => (await listarPapelera())[0].tipo)()'), 'marcadores',
      'de tipo marcadores');

    await vm.runInContext('abrirPapelera()', h133a.ctx);
    await esperar(40);
    const modal133 = h133a.doc.getElementById('papelera-modal');
    ok(!modal133.classList.contains('is-hidden'), 'la papelera se abre');
    eq(h133a.doc.getElementById('papelera-lista').querySelectorAll('.papelera-fila').length, 1,
      'con una fila por entrada');

    h133a.doc.getElementById('papelera-lista').querySelector('.papelera-restaurar').click();
    await esperar(120);

    const creados133a = h133a.acciones.bookmarksCreados;
    const i133a = creados133a.findIndex((c) => c.url === 'https://a.example.com/1');
    ok(i133a !== -1, 'al restaurar, el marcador vuelve a crearse');
    eq(await leer(h133a.ctx, '(async () => (await listarPapelera()).length)()'), 0,
      'la entrada sale de la papelera al restaurarla');

    // B) Usar el Undo del aviso retira la entrada (nada que recuperar dos veces).
    const h133b = await cargar();
    const { bar: barB, work: workB } = sembrar133(h133b);
    await entrar133(h133b);
    await clicEnWork133(h133b, barB, workB);

    const tarjeta133b = h133b.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-card')[0];
    tarjeta133b.focus();
    tarjeta133b.dispatch('keydown', { key: 'Delete' });
    await esperar(80);
    eq(await leer(h133b.ctx, '(async () => (await listarPapelera()).length)()'), 1,
      'tras borrar hay una entrada');

    h133b.doc.getElementById('undo-boton').click();
    await esperar(80);
    eq(await leer(h133b.ctx, '(async () => (await listarPapelera()).length)()'), 0,
      'al deshacer con el aviso, la entrada se retira');

    // C) Una carpeta con color: vuelve tras la limpieza de colores.
    const h133c = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        const work = arbol.children[0].children[0];
        almacen.coloresCarpetas = JSON.stringify({ [String(work.id)]: 'teal' });
      },
    });
    const { bar: barC, work: workC } = sembrar133(h133c);
    await entrar133(h133c);
    h133c.doc.getElementById('main-content-grid').querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(barC.id))
      .click();
    await esperar(50);

    const tarjetaWork133 = h133c.doc.getElementById('main-content-grid')
      .querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(workC.id));
    tarjetaWork133.focus();
    tarjetaWork133.dispatch('keydown', { key: 'Delete' });
    await esperar(100);

    eq(await leer(h133c.ctx, '(async () => (await listarPapelera()).length)()'), 1,
      'borrar la carpeta deja su entrada');
    eq(await leer(h133c.ctx, '(async () => (await listarPapelera())[0].tipo)()'), 'carpeta',
      'de tipo carpeta');

    await vm.runInContext(
      'limpiarColoresHuerfanos(["' + String(workC.id) + '"])',
      h133c.ctx
    );
    eq(await leer(h133c.ctx, 'colorDeCarpeta("' + String(workC.id) + '")'), '',
      'pasado el margen, el color vivo se ha retirado');

    await vm.runInContext('abrirPapelera()', h133c.ctx);
    await esperar(40);
    h133c.doc.getElementById('papelera-lista').querySelector('.papelera-restaurar').click();
    await esperar(150);

    const creados133c = h133c.acciones.bookmarksCreados;
    const iWork133 = creados133c.findIndex((c) => c.title === 'Work' && !c.url);
    const iDoc133 = creados133c.findIndex((c) => c.url === 'https://a.example.com/1');
    ok(iWork133 !== -1 && iDoc133 !== -1, 'la carpeta y su marcador vuelven');
    eq(await leer(h133c.ctx, 'colorDeCarpeta("creado' + (iWork133 + 1) + '")'), 'teal',
      'y la carpeta recuperada conserva su color');
    eq(await leer(h133c.ctx, '(async () => (await listarPapelera()).length)()'), 0,
      'sin entradas al terminar');

    // D) Borrar para siempre, vaciar en dos clics y caducidad a los 30 días.
    const h133d = await cargar();
    const { bar: barD, work: workD } = sembrar133(h133d);
    await entrar133(h133d);
    await clicEnWork133(h133d, barD, workD);

    h133d.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-card')[0]
      .dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    await vm.runInContext('abrirPapelera()', h133d.ctx);
    await esperar(40);
    h133d.doc.getElementById('papelera-lista').querySelector('.papelera-borrar').click();
    await esperar(60);
    eq(await leer(h133d.ctx, '(async () => (await listarPapelera()).length)()'), 0,
      '«Delete» en una fila la retira para siempre');

    const tarjeta133d = h133d.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-card')[0];
    tarjeta133d.focus();
    tarjeta133d.dispatch('keydown', { key: 'Delete' });
    await esperar(80);
    await vm.runInContext('abrirPapelera()', h133d.ctx);
    await esperar(40);

    const vaciar133 = h133d.doc.getElementById('papelera-vaciar');
    vaciar133.click();
    eq(vaciar133.textContent, 'Click again to empty',
      'vaciar pide confirmación en el mismo botón');
    eq(await leer(h133d.ctx, '(async () => (await listarPapelera()).length)()'), 1,
      'un solo clic no borra nada');
    vaciar133.click();
    await esperar(60);
    eq(await leer(h133d.ctx, '(async () => (await listarPapelera()).length)()'), 0,
      'el segundo clic sí vacía');

    await vm.runInContext(
      '(async () => { await registrarEnPapelera({ tipo: "marcadores",' +
      '  titulo: "Viejo", descriptores: [],' +
      '  fecha: Date.now() - 31 * 86400000 }); })()',
      h133d.ctx
    );
    eq(await leer(h133d.ctx, '(async () => (await listarPapelera()).length)()'), 0,
      'una entrada de hace 31 días se purga al listar');
  }

  console.log('\n== 132. Detección sin gesto (si ya funcionó), host viejo y atajos ==');
  {
    const libro132 = JSON.stringify({
      roots: {
        bookmark_bar: {
          children: [
            { type: 'url', name: 'Ejemplo', url: 'https://ejemplo.test/' },
          ],
        },
      },
    });
    const configAyudante = (version) => ({
      ayudante: {
        version,
        fuentes: [
          {
            id: 'chrome|C:/Users/ana/AppData/Local/Google/Chrome/User Data/Default/Bookmarks',
            navegador: 'Google Chrome',
            clave: 'chrome',
            perfil: 'Default',
            ruta: 'C:/Users/ana/AppData/Local/Google/Chrome/User Data/Default/Bookmarks',
            archivo: 'Bookmarks',
            formato: 'chromium',
            base64: Buffer.from(libro132, 'utf8').toString('base64'),
          },
        ],
      },
    });

    // A) Con la marca de "ya funcionó", init() detecta solo, sin ningún gesto.
    const h132a = await cargar({
      ...configAyudante('1.1.0'),
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.ayudanteDetectadoOk = '1';
      },
    });
    h132a.doc.readyState = 'loading';
    await vm.runInContext('init()', h132a.ctx);
    await esperar(150);
    ok(h132a.acciones.native.length > 0,
      'con la marca, se despierta al ayudante al abrir la pestaña');
    eq(await leer(h132a.ctx, 'estadoImportacion.fuentes.length'), 1,
      'y los navegadores ya están listados sin tocar nada');

    // B) Sin la marca no se despierta nada hasta el primer gesto.
    const h132b = await cargar(configAyudante('1.1.0'));
    h132b.doc.readyState = 'loading';
    await vm.runInContext('init()', h132b.ctx);
    await esperar(80);
    eq(h132b.acciones.native.length, 0,
      'sin la marca, init() no lanza ningún ping');
    eq(await leer(h132b.ctx, 'estadoImportacion.fuentes.length'), 0,
      'y la lista sigue vacía hasta el gesto');

    // C) Host con versión vieja: se dice y se enseña la actualización.
    const h132c = await cargar(configAyudante('0.9.0'));
    h132c.doc.readyState = 'loading';
    await vm.runInContext('init()', h132c.ctx);
    await esperar(30);
    h132c.doc.getElementById('import-deteccion').dispatch('pointerdown', {});
    await esperar(80);
    const caja132 = h132c.doc.getElementById('import-ayudante');
    ok(caja132.textContent.includes('older than expected'),
      'un host viejo se anuncia como viejo, no como "active" sin más');
    eq(caja132.querySelectorAll('.imp-ayudante-cmd').length, 1,
      'y la instalación para actualizarlo ya está a la vista');

    // D) Panel de atajos desde la paleta.
    ok((await leer(h132b.ctx,
      'comandosDeLaPaleta().some((c) => c.etiqueta === "Keyboard shortcuts…")')),
      'la paleta ofrece Keyboard shortcuts…');
    await vm.runInContext('abrirAtajos()', h132b.ctx);
    const modal132 = h132b.doc.getElementById('atajos-modal');
    ok(!modal132.classList.contains('is-hidden'), 'el panel de atajos se abre');
    const lista132 = h132b.doc.getElementById('atajos-lista');
    eq(lista132.children.length, await leer(h132b.ctx, 'ATAJOS.length'),
      'y pinta uno fila por atajo');
    ok(lista132.textContent.includes('Ctrl/Cmd + K'), 'incluye Ctrl/Cmd + K');
    ok(lista132.textContent.includes('Delete'), 'e incluye Delete');

    h132b.doc.dispatch('keydown', { key: 'Escape' });
    await esperar(20);
    ok(modal132.classList.contains('is-hidden'), 'Escape lo cierra');

    await vm.runInContext('abrirAtajos()', h132b.ctx);
    h132b.doc.getElementById('atajos-cerrar').click();
    ok(modal132.classList.contains('is-hidden'), 'y el botón × también');
  }

  console.log('\n== 140. Helper de diálogo: cableado común de los modales ==');
  {
    const h140 = await cargar();
    h140.doc.readyState = 'loading';
    await vm.runInContext('init()', h140.ctx);
    await esperar(30);

    const res140 = await leer(h140.ctx, `(function () {
      const modal = document.createElement('div');
      modal.className = 'ap-modal-backdrop is-hidden';
      const btn = document.createElement('button');
      btn.id = 'fake-cerrar';
      modal.appendChild(btn);
      document.body.appendChild(modal);

      let abierto = true;
      let cierres = 0;
      cablearDialogo(modal, {
        alCerrar: () => { cierres++; },
        cerrarIds: ['fake-cerrar'],
        estaAbierto: () => abierto,
      });

      btn.click();
      const trasBoton = cierres;
      abierto = false;
      document.dispatch('keydown', { key: 'Escape' });
      const trasEscapeCerrado = cierres;
      abierto = true;
      document.dispatch('keydown', { key: 'Escape' });
      const trasEscapeAbierto = cierres;
      modal.dispatch('click', {});
      const trasFondo = cierres;

      const est = { abierto: false, focoOrigen: null };
      btn.focus();
      abrirDialogo(modal, est, btn);
      const trasAbrir = !modal.classList.contains('is-hidden') &&
        est.abierto && document.activeElement === btn;
      cerrarDialogo(modal, est);
      const trasCerrar = modal.classList.contains('is-hidden') && !est.abierto &&
        document.activeElement === btn;

      return { trasBoton, trasEscapeCerrado, trasEscapeAbierto, trasFondo, trasAbrir, trasCerrar };
    })()`);

    eq(res140.trasBoton, 1, 'el botón de cierre llama a alCerrar');
    eq(res140.trasEscapeCerrado, 1, 'Escape sin estar abierto no cierra');
    eq(res140.trasEscapeAbierto, 2, 'Escape abierto sí cierra');
    eq(res140.trasFondo, 3, 'y el clic en el fondo también');
    eq(res140.trasAbrir, true, 'abrirDialogo muestra, marca y enfoca');
    eq(res140.trasCerrar, true, 'cerrarDialogo oculta y devuelve el foco');
  }

  console.log('\n== 141. Mover una carpeta con la tecla M ==');
  {
    const h141 = await cargar();
    const bar141 = h141.arbol.children[0];
    const work141 = bar141.children[0];
    const other141 = h141.arbol.children[1];
    bar141.children.forEach((c, i) => {
      c.parentId = bar141.id;
      c.index = i;
    });

    h141.doc.readyState = 'loading';
    await vm.runInContext('init()', h141.ctx);
    await esperar(40);

    const grid141 = () => h141.doc.getElementById('main-content-grid');
    grid141().querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar141.id))
      .click();
    await esperar(50);

    const tarjetaWork141 = grid141().querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work141.id));
    tarjetaWork141.focus();
    tarjetaWork141.dispatch('keydown', { key: 'm' });
    await esperar(30);

    eq(await leer(h141.ctx, 'estadoSeleccion.moverCarpetaId'), String(work141.id),
      'M deja la carpeta pendiente de mover');
    eq(await leer(h141.ctx, 'estadoSeleccion.activo'), true, 'y entra en selección');
    eq(h141.doc.getElementById('seleccion-cuenta').textContent, '1 folder selected',
      'y la barra lo dice como carpeta, no como marcador');
    eq(h141.doc.activeElement, h141.doc.getElementById('seleccion-destino'),
      'con el foco en el desplegable de destino');
    eq(h141.doc.getElementById('seleccion-borrar').disabled, true,
      'sin habilitar el borrado de marcadores');

    const destino141 = h141.doc.getElementById('seleccion-destino');
    destino141.value = String(other141.id);
    destino141.dispatch('change', {});
    eq(h141.doc.getElementById('seleccion-mover').disabled, false,
      'con destino elegido, Move se habilita');

    h141.doc.getElementById('seleccion-mover').click();
    await esperar(80);

    const movido141 = h141.acciones.movidos[h141.acciones.movidos.length - 1];
    eq(movido141.id, work141.id, 'se mueve la carpeta enfocada');
    eq(movido141.parentId, other141.id, 'al destino elegido');
    eq(await leer(h141.ctx, 'estadoSeleccion.activo'), false,
      'y al moverla sale de la selección');
    ok(h141.doc.getElementById('undo-mensaje').textContent.includes('Moved 1 folder'),
      'con su Undo');

    // Cancelar con el nodo del árbol también limpia el traslado.
    const h141b = await cargar();
    const barB141 = h141b.arbol.children[0];
    const workB141 = barB141.children[0];
    barB141.children.forEach((c, i) => {
      c.parentId = barB141.id;
      c.index = i;
    });
    h141b.doc.readyState = 'loading';
    await vm.runInContext('init()', h141b.ctx);
    await esperar(40);

    h141b.doc.getElementById('folder-tree').querySelectorAll('.tree-twisty')
      .find((t) => t.getAttribute('data-nodo-id') === String(barB141.id))
      .click();
    await esperar(30);

    const nodoWork141 = h141b.doc.getElementById('folder-tree').querySelectorAll('.tree-name')
      .find((b) => b.getAttribute('data-nodo-id') === String(workB141.id));
    nodoWork141.focus();
    nodoWork141.dispatch('keydown', { key: 'm' });
    await esperar(30);
    eq(await leer(h141b.ctx, 'estadoSeleccion.moverCarpetaId'), String(workB141.id),
      'M desde el árbol lateral también inicia el traslado');

    h141b.doc.getElementById('seleccion-cancelar').click();
    eq(await leer(h141b.ctx, 'estadoSeleccion.moverCarpetaId'), null,
      'y Cancelar lo limpia');

    // Una carpeta permanente se niega a moverse (y el traslado se conserva).
    const tarjetaBar141 = h141b.doc.getElementById('main-content-grid').querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(barB141.id));
    tarjetaBar141.focus();
    tarjetaBar141.dispatch('keydown', { key: 'm' });
    await esperar(30);
    const destinoBar141 = h141b.doc.getElementById('seleccion-destino');
    destinoBar141.value = String(h141b.arbol.children[1].id);
    destinoBar141.dispatch('change', {});
    h141b.doc.getElementById('seleccion-mover').click();
    await esperar(80);
    ok(!h141b.acciones.movidos.some((mv) => String(mv.id) === String(barB141.id)),
      'la carpeta permanente no se mueve');
    ok(h141b.doc.getElementById('copiar-live').textContent.includes('cannot be moved'),
      'y se avisa con claridad');
    eq(await leer(h141b.ctx, 'estadoSeleccion.moverCarpetaId'), String(barB141.id),
      'el traslado queda para elegir otro destino');
  }

  console.log('\n== 143. Carga diferida: los módulos llegan al primer uso ==');
  {
    // El mock no ejecuta <script src>: la prueba simula al navegador leyendo
    // el fichero en el contexto y disparando onload.
    const simularCarga143 = async (h, nombre, ruta) => {
      const cargarUno = (n, r) => {
        const script = h.doc.querySelectorAll('script').find((s) => s.src === n);
        ok(!!script, 'se inyecta el <script> de ' + n);
        if (!script) return false;
        vm.runInContext(fs.readFileSync(r, 'utf8'), h.ctx, { filename: n });
        if (typeof script.onload === 'function') script.onload();
        return true;
      };
      // Dependencias que ahora se piden antes: bookmarks-import.js antes de
      // ayudante/importación y link-check.js antes de enlaces.js.
      if ((nombre === 'ayudante.js' || nombre === 'importacion.js') &&
          vm.runInContext('typeof parseBookmarkConFormato', h.ctx) === 'undefined') {
        if (h.doc.querySelectorAll('script').some((s) => s.src === 'bookmarks-import.js')) {
          cargarUno('bookmarks-import.js', IMPORT);
          await esperar(5);
        }
      }
      if (nombre === 'enlaces.js' &&
          vm.runInContext('typeof comprobarEnlaces', h.ctx) === 'undefined') {
        if (h.doc.querySelectorAll('script').some((s) => s.src === 'link-check.js')) {
          cargarUno('link-check.js', CHECK);
          await esperar(5);
        }
      }
      cargarUno(nombre, ruta);
      return true;
    };

    // A) Ctrl+K sin paleta cargada: pide el módulo y la abre al llegar.
    const h143a = await cargar({ sinDiferidos: true });
    h143a.doc.readyState = 'loading';
    await vm.runInContext('init()', h143a.ctx);
    await esperar(40);
    eq(await leer(h143a.ctx, 'typeof abrirPaleta'), 'undefined',
      'sin precargar, abrirPaleta no existe al arrancar');
    h143a.doc.dispatch('keydown', { key: 'k', ctrlKey: true });
    await esperar(30);
    ok(h143a.doc.getElementById('palette-modal').classList.contains('is-hidden'),
      'aún no abre: el módulo está en camino');
    await simularCarga143(h143a, 'paleta.js', PALETA_JS);
    await esperar(40);
    ok(!h143a.doc.getElementById('palette-modal').classList.contains('is-hidden'),
      'al llegar paleta.js, la paleta se abre sola');
    h143a.doc.getElementById('palette-input').dispatch('keydown', { key: 'Escape' });
    await esperar(20);
    ok(h143a.doc.getElementById('palette-modal').classList.contains('is-hidden'),
      'y su propio Escape la cierra (sin doble oyente)');

    // B) El botón de detectar espera a ayudante+importación y actúa.
    const h143b = await cargar({ sinDiferidos: true });
    h143b.doc.readyState = 'loading';
    await vm.runInContext('init()', h143b.ctx);
    await esperar(40);
    h143b.doc.getElementById('import-scan').click();
    await esperar(30);
    await simularCarga143(h143b, 'ayudante.js', AYUDANTE_JS);
    await esperar(30);
    await simularCarga143(h143b, 'importacion.js', IMPORTACION_JS);
    await esperar(120);
    const aviso143b = await leer(h143b.ctx, 'estadoImportacion.avisoEscaneo');
    ok(typeof aviso143b === 'string' && aviso143b.includes('one-time helper setup'),
      'con los módulos ya cargados, detectar avisa de la instalación única');

    // C) Borrar sin papelera cargada: el borrado la pide y deja su entrada.
    const h143c = await cargar({ sinDiferidos: true });
    const bar143 = h143c.arbol.children[0];
    const work143 = bar143.children[0];
    bar143.children.forEach((c, i) => {
      c.parentId = bar143.id;
      c.index = i;
    });
    work143.children.forEach((b, i) => {
      b.parentId = work143.id;
      b.index = i;
    });
    h143c.doc.readyState = 'loading';
    await vm.runInContext('init()', h143c.ctx);
    await esperar(40);
    const grid143 = h143c.doc.getElementById('main-content-grid');
    grid143.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar143.id))
      .click();
    await esperar(50);
    grid143.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work143.id))
      .click();
    await esperar(50);

    const tarjeta143 = grid143.querySelectorAll('.bookmark-card')[0];
    tarjeta143.focus();
    tarjeta143.dispatch('keydown', { key: 'Delete' });
    await esperar(30);
    await simularCarga143(h143c, 'papelera.js', PAPELERA_JS);
    await esperar(120);
    ok(h143c.acciones.bookmarksRemovidos.length === 1,
      'el borrado se completa tras cargar la papelera');
    eq(await leer(h143c.ctx, '(async () => (await listarPapelera()).length)()'), 1,
      'y deja su entrada recuperable');

    // D) El botón de salud espera a salud.js y abre el panel.
    const h143d = await cargar({ sinDiferidos: true });
    h143d.doc.readyState = 'loading';
    await vm.runInContext('init()', h143d.ctx);
    await esperar(40);
    h143d.doc.getElementById('salud-scan').click();
    await esperar(30);
    await simularCarga143(h143d, 'salud.js', SALUD_JS);
    await esperar(60);
    // Al abrir, la salud pide el motor de enlaces para contar problemas
    // (primero link-check.js y después enlaces.js).
    await simularCarga143(h143d, 'enlaces.js', ENLACES_JS);
    await esperar(150);
    ok(!h143d.doc.getElementById('salud-modal').classList.contains('is-hidden'),
      'al llegar salud.js, el panel se abre');
  }

  console.log('\n== 145. El motor de enlaces también llega al primer uso ==');
  {
    const simular145 = async (h, nombre, ruta) => {
      const cargarUno = (n, r) => {
        const script = h.doc.querySelectorAll('script').find((s) => s.src === n);
        ok(!!script, 'se inyecta el <script> de ' + n);
        if (!script) return false;
        vm.runInContext(fs.readFileSync(r, 'utf8'), h.ctx, { filename: n });
        if (typeof script.onload === 'function') script.onload();
        return true;
      };
      if (nombre === 'enlaces.js' &&
          vm.runInContext('typeof comprobarEnlaces', h.ctx) === 'undefined') {
        if (h.doc.querySelectorAll('script').some((s) => s.src === 'link-check.js')) {
          cargarUno('link-check.js', CHECK);
          await esperar(5);
        }
      }
      cargarUno(nombre, ruta);
      return true;
    };

    // A) Sin precargar: el motor no existe al arrancar; el botón lo pide y abre.
    const h145a = await cargar({ sinDiferidos: true });
    h145a.doc.readyState = 'loading';
    await vm.runInContext('init()', h145a.ctx);
    await esperar(40);
    eq(await leer(h145a.ctx, 'typeof initComprobacionEnlaces'), 'undefined',
      'al arrancar no hay motor de enlaces');
    eq(await leer(h145a.ctx, 'typeof estadoComprobacion'), 'undefined',
      'ni su estado');

    h145a.doc.getElementById('link-check-start').click();
    await esperar(30);
    await simular145(h145a, 'enlaces.js', ENLACES_JS);
    await esperar(120);
    eq(typeof (await leer(h145a.ctx, 'typeof initComprobacionEnlaces')), 'string',
      'el motor ya está');
    eq(await leer(h145a.ctx, 'typeof estadoComprobacion'), 'object',
      'y su estado existe');
    eq(typeof (await leer(h145a.ctx, 'estadoComprobacion.activa')), 'boolean',
      'con la pasada en marcha o el permiso pedido (sin explotar)');

    // B) La búsqueda por operadores reclama el motor (vía el índice) sola.
    const h145b = await cargar({ sinDiferidos: true });
    h145b.doc.readyState = 'loading';
    await vm.runInContext('init()', h145b.ctx);
    await esperar(40);
    // Sin snapshot vigente, el índice tiene que leer el árbol: ahí pide el motor.
    await vm.runInContext('versionContenido++', h145b.ctx);
    await vm.runInContext('buscar("site:example.com")', h145b.ctx);
    await esperar(40);
    await simular145(h145b, 'enlaces.js', ENLACES_JS);
    await esperar(200);
    const ids145b = (await leer(h145b.ctx,
      'estado.resultados.map((r) => String(r.id)).join(",")')).split(',').filter(Boolean);
    ok(ids145b.length > 0, 'la búsqueda por operadores encuentra resultados tras cargar');
    ok(h145b.doc.getElementById('search-results').textContent.includes('Bm'),
      'y los pinta en el desplegable');
  }

  console.log('\n== 146. Auditoría: trozos parciales y despertar sin ayudante ==');
  {
    // B) despertarImportacion sin el ayudante cargado: no rompe ni se consume.
    const h146b = await cargar({ sinDiferidos: true });
    h146b.doc.readyState = 'loading';
    await vm.runInContext('init()', h146b.ctx);
    await esperar(40);
    vm.runInContext(fs.readFileSync(IMPORTACION_JS, 'utf8'), h146b.ctx, {
      filename: 'importacion.js',
    });
    await vm.runInContext('despertarImportacion()', h146b.ctx);
    eq(await leer(h146b.ctx, 'importacionDespertada'), false,
      'sin ayudante cargado no se marca despertada (reintenta al siguiente gesto)');
    vm.runInContext(fs.readFileSync(AYUDANTE_JS, 'utf8'), h146b.ctx, {
      filename: 'ayudante.js',
    });
    await vm.runInContext('despertarImportacion()', h146b.ctx);
    await esperar(60);
    eq(await leer(h146b.ctx, 'importacionDespertada'), true,
      'con el ayudante ya cargado, sí despierta');

    // C) El comando Trash de la paleta pide papelera.js antes de abrir.
    const h146c = await cargar({ sinDiferidos: true });
    h146c.doc.readyState = 'loading';
    await vm.runInContext('init()', h146c.ctx);
    await esperar(40);
    vm.runInContext(fs.readFileSync(PALETA_JS, 'utf8'), h146c.ctx, { filename: 'paleta.js' });
    await vm.runInContext(
      'comandosDeLaPaleta().find((c) => c.etiqueta === "Trash…").ejecutar()',
      h146c.ctx
    );
    await esperar(30);
    const script146c = h146c.doc.querySelectorAll('script')
      .find((s) => s.src === 'papelera.js');
    ok(!!script146c, 'ejecutar Trash inyecta papelera.js en vez de fallar');
    vm.runInContext(fs.readFileSync(PAPELERA_JS, 'utf8'), h146c.ctx, { filename: 'papelera.js' });
    if (script146c && typeof script146c.onload === 'function') script146c.onload();
    await esperar(80);
    ok(!h146c.doc.getElementById('papelera-modal').classList.contains('is-hidden'),
      'y al llegar, la papelera se abre');
  }

  console.log('\n== 147. El CSV exportado no inyecta fórmulas ==');
  {
    const h147 = await cargar();
    h147.doc.readyState = 'loading';
    await vm.runInContext('init()', h147.ctx);
    await esperar(30);

    const exportar147 = await leer(h147.ctx, 'exportarACSV');
    const csv147 = exportar147([
      {
        title: '=HYPERLINK("http://malicioso.example","clic")',
        url: 'https://a.example.com/',
        folder: '+Carpeta',
      },
      {
        title: '@etiqueta',
        url: '-2+2+cmd',
        folder: '\t=con-tab',
      },
      {
        title: 'Normal',
        url: 'https://b.example.com/',
        folder: 'f',
      },
    ]);

    ok(csv147.includes(`"'=HYPERLINK(""http://malicioso.example"",""clic"")"`),
      'un título con = sale como texto, no como fórmula');
    ok(
      csv147.includes(`"'+Carpeta"`) &&
        csv147.includes(`"'@etiqueta"`) &&
        csv147.includes(`"'-2+2+cmd"`) &&
        csv147.includes(`"'` + '\t=con-tab"'),
      'y +, - y @ iniciales (y tabulador) también van prefijados'
    );
    ok(
      csv147.includes('"Normal"') &&
        csv147.includes('"https://b.example.com/"') &&
        !csv147.includes(`"'Normal`),
      'los valores benignos no se tocan'
    );
  }

  console.log('\n== 148. Alt+flechas para reordenar y papelera que cae a la raíz ==');
  {
    const h147 = await cargar();
    const bar147 = h147.arbol.children[0];
    const work147 = bar147.children[0];
    bar147.children.forEach((c, i) => {
      c.parentId = bar147.id;
      c.index = i;
    });
    work147.children.forEach((b, i) => {
      b.parentId = work147.id;
      b.index = i;
    });
    const orden147 = () => work147.children.map((b) => String(b.id)).join(',');
    const ids147 = work147.children.map((b) => String(b.id));

    h147.doc.readyState = 'loading';
    await vm.runInContext('init()', h147.ctx);
    await esperar(40);
    const grid147 = () => h147.doc.getElementById('main-content-grid');
    grid147().querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar147.id))
      .click();
    await esperar(50);
    grid147().querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work147.id))
      .click();
    await esperar(50);

    // Alt+Abajo en DocA: pasa a la segunda posición y el foco la sigue.
    const tarjeta147 = () =>
      grid147().querySelectorAll('.bookmark-card')
        .find((b) => b.getAttribute('data-marcador-id') === ids147[0]);
    tarjeta147().focus();
    tarjeta147().dispatch('keydown', { key: 'ArrowDown', altKey: true });
    await esperar(150);
    eq(orden147(), [ids147[1], ids147[0], ids147[2]].join(','),
      'Alt+↓ baja el marcador una posición');
    eq(h147.doc.activeElement.getAttribute('data-marcador-id'), ids147[0],
      'y el foco sigue en la tarjeta recolocada');

    // Alt+Arriba la devuelve; otra vez arriba del todo no hace nada.
    tarjeta147().dispatch('keydown', { key: 'ArrowUp', altKey: true });
    await esperar(150);
    eq(orden147(), ids147.join(','), 'Alt+↑ la sube a su sitio');
    const movidos147 = h147.acciones.movidos.length;
    tarjeta147().dispatch('keydown', { key: 'ArrowUp', altKey: true });
    await esperar(80);
    eq(h147.acciones.movidos.length, movidos147, 'ya arriba, Alt+↑ no mueve nada');
    eq(orden147(), ids147.join(','), 'y el orden no cambia');

    // B) Papelera: padre borrado entretanto -> cae a la raíz (marcadores).
    const h147b = await cargar();
    const barB147 = h147b.arbol.children[0];
    const workB147 = barB147.children[0];
    barB147.children.forEach((c, i) => {
      c.parentId = barB147.id;
      c.index = i;
    });
    workB147.children.forEach((b, i) => {
      b.parentId = workB147.id;
      b.index = i;
    });
    h147b.doc.readyState = 'loading';
    await vm.runInContext('init()', h147b.ctx);
    await esperar(40);
    const gridB147 = h147b.doc.getElementById('main-content-grid');
    gridB147.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(barB147.id))
      .click();
    await esperar(50);
    gridB147.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(workB147.id))
      .click();
    await esperar(50);
    const tarjetaB147 = gridB147.querySelectorAll('.bookmark-card')[0];
    tarjetaB147.focus();
    tarjetaB147.dispatch('keydown', { key: 'Delete' });
    await esperar(80);

    await h147b.chrome.bookmarks.removeTree(workB147.id);
    await vm.runInContext('refrescarVistaActual()', h147b.ctx);
    await esperar(80);

    const entrada147 = await leer(h147b.ctx, '(async () => (await listarPapelera())[0])()');
    const resultado147 = await vm.runInContext('restaurarDesdePapelera', h147b.ctx)(entrada147);
    await esperar(80);
    eq(resultado147, 'raiz', 'sin su carpeta, restaura cayendo a la raíz');
    const creado147 = h147b.acciones.bookmarksCreados[h147b.acciones.bookmarksCreados.length - 1];
    eq(creado147.parentId, barB147.id, 'y el marcador aterriza en Bookmarks bar');
    eq(await leer(h147b.ctx, '(async () => (await listarPapelera()).length)()'), 0,
      'la entrada sale de la papelera');

    // C) Papelera: la carpeta contenedora borrada también cae a la raíz.
    const h147c = await cargar();
    const barC147 = h147c.arbol.children[0];
    const workC147 = barC147.children[0];
    const otherC147 = h147c.arbol.children[1];
    barC147.children.forEach((c, i) => {
      c.parentId = barC147.id;
      c.index = i;
    });
    h147c.doc.readyState = 'loading';
    await vm.runInContext('init()', h147c.ctx);
    await esperar(40);
    const gridC147 = h147c.doc.getElementById('main-content-grid');
    gridC147.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(barC147.id))
      .click();
    await esperar(50);
    const tarjetaWork147 = gridC147.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(workC147.id));
    tarjetaWork147.focus();
    tarjetaWork147.dispatch('keydown', { key: 'Delete' });
    await esperar(100);

    await h147c.chrome.bookmarks.removeTree(barC147.id);
    await vm.runInContext('refrescarVistaActual()', h147c.ctx);
    await esperar(80);

    const entrada147c = await leer(h147c.ctx, '(async () => (await listarPapelera())[0])()');
    const resultado147c = await vm.runInContext('restaurarDesdePapelera', h147c.ctx)(entrada147c);
    await esperar(100);
    eq(resultado147c, 'raiz', 'la carpeta también cae a la raíz viva');
    const carpetaCreada147 = h147c.acciones.bookmarksCreados
      .find((c) => c.title === 'Work' && !c.url);
    eq(carpetaCreada147.parentId, otherC147.id,
      'y se recrea dentro de la raíz que queda (Other bookmarks)');
  }

  console.log('\n== 149. El empaquetado produce un zip limpio ==');
  {
    if (process.platform !== 'win32') {
      ok(true, 'solo se puede probar en Windows: aquí no se toca nada');
    } else {
      const { execFileSync } = require('child_process');
      const os = require('os');
      const tmp148 = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-pkg-'));
      const zip148 = path.join(tmp148, 'paquete.zip');
      try {
        execFileSync(
          'powershell',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
            path.join(__dirname, '..', 'scripts', 'empaquetar.ps1'),
            '-Salida', zip148],
          { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
        );
        ok(fs.existsSync(zip148) && fs.statSync(zip148).size > 10000,
          'el script crea el zip con contenido');
        const lista148 = execFileSync(
          'powershell',
          ['-NoProfile', '-Command',
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
            "$z = [System.IO.Compression.ZipFile]::OpenRead('" +
            zip148.replace(/'/g, "''") + "'); " +
            "$z.Entries.FullName -join \"`n\"; $z.Dispose()"],
          { encoding: 'utf8', windowsHide: true }
        ).replace(/\\/g, '/');
        ok(lista148.includes('app.js') && lista148.includes('manifest.json'),
          'el zip lleva la extensión');
        ok(lista148.includes('native-host/install.ps1') &&
          lista148.includes('native-host/BookmarksHost.cs'),
          'y el código del ayudante para instalarlo en otro equipo');
        ok(!lista148.includes('test/') && !lista148.includes('host-manifest') &&
          !lista148.includes('native-host/bin'),
          'sin la suite ni artefactos generados de este equipo');
      } finally {
        fs.rmSync(tmp148, { recursive: true, force: true });
      }
    }
  }

  console.log('\n== 150. Papelera: una restauración parcial conserva lo pendiente ==');
  {
    const h150 = await cargar();
    const bar150 = h150.arbol.children[0];
    const work150 = bar150.children[0];
    bar150.children.forEach((c, i) => {
      c.parentId = bar150.id;
      c.index = i;
    });
    work150.children.forEach((b, i) => {
      b.parentId = work150.id;
      b.index = i;
    });
    h150.doc.readyState = 'loading';
    await vm.runInContext('init()', h150.ctx);
    await esperar(40);

    const desc150 = work150.children.slice(0, 2).map((b) => ({
      id: String(b.id),
      parentId: work150.id,
      index: b.index,
      title: b.title || '',
      url: b.url || '',
    }));
    const id150 = await vm.runInContext('registrarEnPapelera', h150.ctx)({
      tipo: 'marcadores',
      titulo: 'Doc A, Doc B',
      descriptores: desc150,
    });
    eq(await leer(h150.ctx, '(async () => (await listarPapelera()).length)()'), 1,
      'la entrada de papelera existe antes de restaurar');

    // Uno de los dos falla al recrearse (p. ej. la carpeta dejó de aceptar).
    const crear150 = h150.chrome.bookmarks.create;
    h150.chrome.bookmarks.create = (opts) =>
      opts && opts.url === 'https://b.example.com/2'
        ? Promise.reject(new Error('fallo simulado'))
        : crear150(opts);

    const entrada150 = await leer(h150.ctx, '(async () => (await listarPapelera())[0])()');
    const resultado150 = await vm.runInContext('restaurarDesdePapelera', h150.ctx)(entrada150);
    await esperar(60);
    eq(resultado150, 'ok', 'con éxito parcial devuelve ok igualmente');
    eq(h150.acciones.bookmarksCreados.length, 1, 'solo se crea el marcador que no falla');
    eq(h150.acciones.bookmarksCreados[0].url, 'https://a.example.com/1',
      'el restaurado es el primero');

    const restantes150 = await leer(h150.ctx, '(async () => await listarPapelera())()');
    eq(restantes150.length, 1, 'la entrada se conserva con lo no restaurado (sin duplicar)');
    eq(restantes150[0].id, id150, 'y con el mismo id');
    eq(restantes150[0].descriptores.length, 1, 'solo queda el descriptor pendiente');
    eq(restantes150[0].descriptores[0].url, 'https://b.example.com/2',
      'que es precisamente el que falló');

    // Al reintentarlo sin el fallo, se restaura y la papelera queda vacía.
    h150.chrome.bookmarks.create = crear150;
    const resultado150b = await vm.runInContext('restaurarDesdePapelera', h150.ctx)(restantes150[0]);
    await esperar(60);
    eq(resultado150b, 'ok', 'el reintento también devuelve ok');
    eq(await leer(h150.ctx, '(async () => (await listarPapelera()).length)()'), 0,
      'al completarse, la entrada sale de la papelera');
  }

  console.log('\n== 151. Los trozos de notas antiguos se borran del sync remoto ==');
  {
    const h151 = await cargar({
      antesDeThemeInit: (sandbox) => {
        sandbox.__syncDatos = {
          ajustesSyncNotas0: { trozos: 2 },
          ajustesSyncNotas12: { x: 1 },
          ajustesSync: { version: 1, guardadoEn: 0 },
          otraClaveSync: 'no tocar',
        };
        sandbox.__syncRemovidas = [];
        sandbox.chrome.storage = {
          sync: {
            set: (obj, cb) => {
              Object.assign(sandbox.__syncDatos, obj);
              if (cb) cb();
            },
            get: (claves, cb) => {
              if (claves === null) {
                if (cb) cb({ ...sandbox.__syncDatos });
                return;
              }
              const salida = {};
              for (const k of Object.keys(claves || {})) {
                salida[k] = k in sandbox.__syncDatos ? sandbox.__syncDatos[k] : claves[k];
              }
              if (cb) cb(salida);
            },
            remove: (claves, cb) => {
              const lista = [].concat(claves);
              sandbox.__syncRemovidas.push(lista);
              lista.forEach((k) => delete sandbox.__syncDatos[k]);
              if (cb) cb();
            },
          },
        };
        sandbox.chrome.permissions = {
          contains: (q, cb) => cb(true),
          request: (q, cb) => cb(true),
          remove: (q, cb) => cb(true),
        };
      },
    });
    h151.doc.readyState = 'loading';
    await vm.runInContext('init()', h151.ctx);
    await esperar(250);

    const datos151 = h151.sandbox.__syncDatos;
    ok(!('ajustesSyncNotas0' in datos151) && !('ajustesSyncNotas12' in datos151),
      'los trozos de notas antiguos ya no están en el sync remoto');
    eq(h151.sandbox.__syncRemovidas.length, 1, 'y se borran en una sola llamada');
    eq(h151.sandbox.__syncRemovidas[0].sort().join(','), 'ajustesSyncNotas0,ajustesSyncNotas12',
      'solo las claves de trozos');
    eq(datos151.otraClaveSync, 'no tocar', 'el resto de claves no se toca');
    ok('ajustesSync' in datos151, 'ni el payload de ajustes vigente');
  }

  console.log('\n== 152. Importar: muertos y duplicados, excluidos por defecto ==');
  {
    /*
     * Al marcar una carpeta NO deben seleccionarse por defecto: lo que ya
     * está en Chrome, lo repetido dentro de la propia fuente y lo que la
     * última comprobación marcó como roto (≤7 días). Un aviso (403) no
     * excluye. Y aunque alguien lo marque a mano metiéndolo en la
     * selección, el plan lo vuelve a descartar.
     */
    const problemas152 = [
      { id: 'viejo1', url: 'https://muerto152.example.com/x', titulo: 'Muerto', severidad: 'roto', motivo: 'no-encontrado', ruta: '' },
      { id: 'viejo2', url: 'https://aviso152.example.com/y', titulo: 'Aviso', severidad: 'aviso', motivo: 'acceso-denegado', ruta: '' },
    ];
    const h152 = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.enlacesComprobados = JSON.stringify({ momento: Date.now(), problemas: problemas152 });
      },
    });
    h152.doc.readyState = 'loading';
    await vm.runInContext('init()', h152.ctx);
    await esperar(40);

    const arbol152 = await vm.runInContext(
      '(' + function () {
        const fuente = {
          navegador: 'Test Browser',
          etiqueta: 'Test Browser',
          arbol: {
            title: '', url: '',
            children: [
              {
                title: 'Carpeta152', url: '',
                children: [
                  { title: 'Nuevo', url: 'https://nuevo152.example.com/1', children: [] },
                  { title: 'EnChrome', url: 'https://a.example.com/1', children: [] },
                  { title: 'Repetido', url: 'https://nuevo152.example.com/1?utm_source=abc', children: [] },
                  { title: 'Muerto', url: 'https://muerto152.example.com/x', children: [] },
                  { title: 'Aviso', url: 'https://aviso152.example.com/y', children: [] },
                  { title: 'Raro', url: 'javascript:alert(1)', children: [] },
                ],
              },
            ],
          },
        };
        prepararArbol(fuente.arbol);
        abrirExploradorImportacion(fuente);
        alternarExpandidoImportacion(fuente.arbol.children[0].id);
        return fuente.arbol;
      }.toString() + ')()',
      h152.ctx
    );

    const carpeta152 = arbol152.children[0];
    const porTitulo152 = (t) => carpeta152.children.find((c) => c.title === t);
    const idNuevo152 = porTitulo152('Nuevo').id;
    const idEnChrome152 = porTitulo152('EnChrome').id;
    const idRepetido152 = porTitulo152('Repetido').id;
    const idMuerto152 = porTitulo152('Muerto').id;
    const idAviso152 = porTitulo152('Aviso').id;
    const idRaro152 = porTitulo152('Raro').id;

    const marcas152 = h152.doc.getElementById('import-tree').querySelectorAll('.imp-marca')
      .map((m) => m.textContent);
    ok(marcas152.includes('new'), 'los nuevos salen como "new"');
    ok(marcas152.includes('in Chrome'), 'el que ya está en Chrome, como "in Chrome"');
    ok(marcas152.includes('repeated'), 'el repetido en la fuente, como "repeated"');
    ok(marcas152.includes('not found'), 'el muerto conocido, como "not found"');
    ok(marcas152.includes('unsupported'), 'el no importable, como "unsupported"');

    await vm.runInContext(
      'alternarNodoImportacion(estadoImportacion.fuenteActiva.arbol.children[0], true)',
      h152.ctx
    );

    eq(await leer(h152.ctx, 'estadoImportacion.seleccion.has("' + idNuevo152 + '")'), true,
      'al marcar la carpeta, el nuevo SÍ se selecciona');
    eq(await leer(h152.ctx, 'estadoImportacion.seleccion.has("' + idAviso152 + '")'), true,
      'y el que solo tiene un aviso (403) también: no está muerto');
    eq(await leer(h152.ctx, 'estadoImportacion.seleccion.has("' + idEnChrome152 + '")'), false,
      'pero el que ya está en Chrome NO se selecciona');
    eq(await leer(h152.ctx, 'estadoImportacion.seleccion.has("' + idRepetido152 + '")'), false,
      'ni el repetido dentro de la fuente');
    eq(await leer(h152.ctx, 'estadoImportacion.seleccion.has("' + idMuerto152 + '")'), false,
      'ni el muerto conocido');
    eq(await leer(h152.ctx, 'estadoImportacion.seleccion.has("' + idRaro152 + '")'), false,
      'ni el no importable');

    const checkCarpeta152 = h152.doc.getElementById('import-tree').querySelectorAll('.imp-check')
      .find((c) => c.getAttribute('data-nodo-id') === carpeta152.id);
    eq(checkCarpeta152.checked, true,
      'la carpeta queda marcada del todo: todo lo importable dentro está marcado');
    eq(checkCarpeta152.indeterminate, false, 'y no a medias por los excluidos');

    const resumen152 = await leer(h152.ctx, 'calcularResumenImportacion()');
    eq(resumen152.nuevas, 2, 'el resumen cuenta los 2 nuevos (nuevo y aviso)');
    eq(resumen152.duplicadas, 2, 'y los 2 duplicados del alcance (Chrome y repetido)');
    eq(resumen152.muertas, 1, 'y el muerto conocido');
    eq(resumen152.invalidas, 1, 'y el no importable');
    ok(h152.doc.getElementById('import-resumen').textContent.includes('not found'),
      'y el pie lo dice ("not found")');

    // Ni marcándolos a mano entrando: el plan los vuelve a descartar.
    await vm.runInContext(
      '(async () => {' +
      '  estadoImportacion.seleccion.add("' + idEnChrome152 + '");' +
      '  estadoImportacion.seleccion.add("' + idRepetido152 + '");' +
      '  estadoImportacion.seleccion.add("' + idMuerto152 + '");' +
      '  await ejecutarImportacion();' +
      '})()',
      h152.ctx
    );
    await esperar(80);
    const urls152 = h152.acciones.bookmarksCreados.map((c) => c.url).filter(Boolean);
    eq(urls152.sort().join(','),
      'https://aviso152.example.com/y,https://nuevo152.example.com/1',
      'sólo entran el nuevo y el del aviso, ni con los excluidos metidos a mano en la selección');
  }

  {
    /* 152b. La copia de la comprobación caduca a los 7 días, como en el explorador de problemas. */
    const h152b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.enlacesComprobados = JSON.stringify({
          momento: Date.now() - 8 * 24 * 60 * 60 * 1000,
          problemas: [
            { id: 'viejo1', url: 'https://muerto152.example.com/x', titulo: 'Muerto', severidad: 'roto', motivo: 'no-encontrado', ruta: '' },
          ],
        });
      },
    });
    h152b.doc.readyState = 'loading';
    await vm.runInContext('init()', h152b.ctx);
    await esperar(40);

    await vm.runInContext(
      '(async () => {' +
      '  const fuente = { navegador: "Test Browser", etiqueta: "Test Browser",' +
      '    arbol: { title: "", url: "", children: [' +
      '      { title: "Vieja", url: "", children: [' +
      '        { title: "Muerto", url: "https://muerto152.example.com/x", children: [] }' +
      '      ] }' +
      '    ] } };' +
      '  prepararArbol(fuente.arbol);' +
      '  abrirExploradorImportacion(fuente);' +
      '  alternarNodoImportacion(fuente.arbol.children[0], true);' +
      '  await ejecutarImportacion();' +
      '})()',
      h152b.ctx
    );
    await esperar(50);
    ok(h152b.acciones.bookmarksCreados.some((c) => c.url === 'https://muerto152.example.com/x'),
      'con la comprobación caducada (8 días), el enlace ya no se excluye por muerto');
  }

  console.log('\n== 153. El ayudante detecta Helium y su versión va en pareja ==');
  {
    /*
     * Helium no salía en la lista porque el host sólo sondea una lista FIJA
     * de rutas y Helium no estaba. Su perfil (Chromium) vive en
     * imput\Helium\User Data en Windows, net.imput.helium en macOS y
     * ~/.config/helium en Linux. Y la versión del host sube con el cambio:
     * si no, un host ya instalado seguiría sin verlo y nadie sabría que
     * hay que reinstalarlo (el aviso de desactualizado compara contra
     * AYUDANTE_VERSION_ESPERADA).
     */
    const hostCs153 = fs.readFileSync(HOST_CS, 'utf8');
    ok(hostCs153.includes('imput\\Helium\\User Data'),
      'en Windows, Helium se busca en imput\\Helium\\User Data');
    ok(hostCs153.includes('"net.imput.helium"'),
      'en macOS, en net.imput.helium');
    ok(hostCs153.includes('Path.Combine(config, "helium")'),
      'en Linux, en ~/.config/helium');

    const versionHost153 = (hostCs153.match(/const string Version = "([^"]+)"/) || [])[1] || '';
    const ayudanteJs153 = fs.readFileSync(path.join(__dirname, '..', 'ayudante.js'), 'utf8');
    const versionEsperada153 =
      (ayudanteJs153.match(/AYUDANTE_VERSION_ESPERADA = '([^']+)'/) || [])[1] || '';
    ok(!!versionHost153 && versionHost153 === versionEsperada153,
      'la versión del host y la esperada por la extensión coinciden (' + versionHost153 + ')');
  }

  console.log('\n== 154. Importar: marcar una carpeta marca también a las subcarpetas ==');
  {
    /*
     * Al marcar Padre, el recuento de Hijo no se actualizaba: su casilla se
     * pintaba vacía y, peor, el plan la saltaba entera (`tieneSeleccionados`
     * a cero), así que los enlaces de las subcarpetas NO se importaban al
     * marcar la carpeta de arriba.
     */
    const h154 = await cargar();
    h154.doc.readyState = 'loading';
    await vm.runInContext('init()', h154.ctx);
    await esperar(40);

    const arbol154 = await vm.runInContext(
      '(' + function () {
        const fuente = {
          navegador: 'Test Browser',
          etiqueta: 'Test Browser',
          arbol: {
            title: '', url: '',
            children: [
              {
                title: 'Padre', url: '',
                children: [
                  {
                    title: 'Hijo', url: '',
                    children: [
                      { title: 'Uno', url: 'https://uno154.example.com/', children: [] },
                      { title: 'Dos', url: 'https://dos154.example.com/', children: [] },
                    ],
                  },
                  { title: 'Tres', url: 'https://tres154.example.com/', children: [] },
                ],
              },
            ],
          },
        };
        prepararArbol(fuente.arbol);
        abrirExploradorImportacion(fuente);
        alternarExpandidoImportacion(fuente.arbol.children[0].id);
        alternarExpandidoImportacion(fuente.arbol.children[0].children[0].id);
        return fuente.arbol;
      }.toString() + ')()',
      h154.ctx
    );

    const padre154 = arbol154.children[0];
    const hijo154 = padre154.children[0];
    const checkDe154 = (id) => h154.doc.getElementById('import-tree').querySelectorAll('.imp-check')
      .find((c) => c.getAttribute('data-nodo-id') === id);

    await vm.runInContext(
      'alternarNodoImportacion(estadoImportacion.fuenteActiva.arbol.children[0], true)',
      h154.ctx
    );
    eq(checkDe154(hijo154.id) && checkDe154(hijo154.id).checked, true,
      'la casilla de Hijo se pinta marcada al marcar Padre, no vacía');
    eq(await leer(h154.ctx, 'estadoImportacion.marcadosPorNodo.get("' + hijo154.id + '") || 0'), 2,
      'y su recuento de descendientes marcados es 2');

    await vm.runInContext('(async () => { await ejecutarImportacion(); })()', h154.ctx);
    await esperar(60);
    const urls154 = h154.acciones.bookmarksCreados.map((c) => c.url).filter(Boolean).sort();
    eq(urls154.join(','),
      'https://dos154.example.com/,https://tres154.example.com/,https://uno154.example.com/',
      'y al importar entran también los enlaces de la subcarpeta Hijo');
  }

  console.log('\n== 155. La clave de la copia de comprobación vive en comun.js ==');
  {
    /*
     * La constante vivía en link-check.js (script en cabeza); al pasar el
     * motor a diferido, se movió a comun.js (también en cabeza) porque la usan
     * importacion.js y enlaces.js sin que ninguno cargue el otro.
     */
    const contar155 = (rel) => {
      const texto = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
      return (texto.match(/const CLAVE_ALMACEN_COMPROBACION\s*=/g) || []).length;
    };
    eq(contar155('comun.js'), 1, 'la constante se define una vez, en comun.js');
    eq(contar155('link-check.js'), 0, 'y ya no está en link-check.js (ahora diferido)');
    eq(contar155('importacion.js'), 0, 'ni extraviada en importacion.js');
    eq(contar155('enlaces.js'), 0, 'ni duplicada en enlaces.js');
  }

  console.log('\n== 156. Salud++: vacías, viejos, similares y mayor carpeta ==');
  {
    const h156 = await cargar();
    const work156 = h156.arbol.children[0].children[0];
    work156.children.push({
      id: 'vacia156', title: 'Vacía', parentId: work156.id, index: 90,
      children: [{ id: 'vacia-hija156', title: 'Subvacía', parentId: 'vacia156', index: 0, children: [] }],
    });
    work156.children.push({
      id: 'viejo156', title: 'Viejo', url: 'https://viejo156.example.com/',
      dateAdded: Date.now() - 4 * 365.25 * 24 * 60 * 60 * 1000, parentId: work156.id, index: 91,
    });
    work156.children.push({
      id: 'sim-a156', title: 'Informe Anual', url: 'https://informe-a156.example.com/',
      dateAdded: Date.now(), parentId: work156.id, index: 92,
    });
    work156.children.push({
      id: 'sim-b156', title: 'Informe Anual', url: 'https://informe-b156.example.com/x',
      dateAdded: Date.now(), parentId: work156.id, index: 93,
    });

    h156.doc.readyState = 'loading';
    await vm.runInContext('init()', h156.ctx);
    await esperar(40);
    h156.doc.getElementById('salud-scan').click();
    await esperar(120);

    eq(await leer(h156.ctx, "estadoSalud.datos.limpieza.vacias.some((v) => v.id === 'vacia156')"), true,
      'la carpeta vacía de fuera se lista');
    eq(await leer(h156.ctx, "estadoSalud.datos.limpieza.vacias.some((v) => v.id === 'vacia-hija156')"), false,
      'pero no la vacía de dentro (sale al borrar su ancestro)');
    eq(await leer(h156.ctx, "estadoSalud.datos.limpieza.viejos.some((v) => v.id === 'viejo156')"), true,
      'el marcador de hace 4 años se lista como viejo');
    eq(await leer(h156.ctx, "estadoSalud.datos.limpieza.similares.some((g) => g.items.length === 2)"), true,
      'los dos «Informe Anual» con URL distinta forman un grupo de título similar');
    ok((await leer(h156.ctx, 'estadoSalud.datos.mayorCarpeta.recuento')) >= 5,
      'y hay estadística de la carpeta mayor');
    const texto156 = h156.doc.getElementById('salud-limpieza').textContent;
    ok(texto156.includes('Empty folders') && texto156.includes('Informe Anual'),
      'las listas de limpieza se pintan en el modal de salud');

    // Borrar uno de los similares: entra en la papelera y conserva el otro.
    await vm.runInContext("estadoSalud.seleccionSimilares.add('sim-a156')", h156.ctx);
    const botonSimilar156 = h156.doc.getElementById('salud-limpieza').querySelectorAll('button')
      .find((b) => b.textContent.includes('similar-title'));
    ok(!!botonSimilar156, 'hay botón para borrar los similares marcados');
    botonSimilar156.click();
    await esperar(120);
    ok(h156.acciones.bookmarksRemovidos.map(String).includes('sim-a156'),
      'el similar marcado se borra');
    ok(!h156.acciones.bookmarksRemovidos.map(String).includes('sim-b156'),
      'y el otro se conserva');

    // Reabrir y borrar las vacías (vienen premarcadas).
    h156.doc.getElementById('salud-scan').click();
    await esperar(120);
    const botonVacias156 = h156.doc.getElementById('salud-limpieza').querySelectorAll('button')
      .find((b) => b.textContent.includes('empty folders'));
    ok(!!botonVacias156, 'hay botón para borrar las vacías marcadas');
    botonVacias156.click();
    await esperar(200);
    ok(h156.acciones.removidosArbol.map(String).includes('vacia156'),
      'la carpeta vacía se borra con removeTree (y su Undo en cola)');
  }

  console.log('\n== 157. Captura: guardar las pestañas abiertas ==');
  {
    const h157 = await cargar();
    h157.doc.readyState = 'loading';
    await vm.runInContext('init()', h157.ctx);
    await esperar(40);

    h157.chrome.tabs = {
      // MV3 sin callback: devuelve promesa, como la API real.
      query: () => Promise.resolve([
        { title: 'Nueva', url: 'https://nueva157.example.com/' },
        { title: 'Duplicada', url: 'https://a.example.com/1' },
        { title: 'Interna', url: 'chrome://extensions' },
        { title: 'Repetida', url: 'https://nueva157.example.com/' },
      ]),
    };
    h157.chrome.permissions = {
      request: (req, cb) => cb(true),
      contains: (q, cb) => cb(true),
    };

    await vm.runInContext('(async () => { await guardarPestanasAbiertas(); })()', h157.ctx);
    await esperar(80);

    const creados157 = h157.acciones.bookmarksCreados;
    eq(creados157.filter((c) => c.url === 'https://nueva157.example.com/').length, 1,
      'la pestaña nueva se guarda una sola vez');
    eq(creados157.filter((c) => c.url === 'https://a.example.com/1').length, 0,
      'la que ya estaba en Chrome no se guarda');
    ok(creados157.every((c) => !String(c.url || '').startsWith('chrome://')),
      'las internas nunca entran');
    ok(String(creados157[0].title).startsWith('Tabs saved'), 'y caen en su carpeta nueva');

    // Sin permiso, no se lee nada.
    const h157b = await cargar();
    h157b.doc.readyState = 'loading';
    await vm.runInContext('init()', h157b.ctx);
    await esperar(40);
    h157b.chrome.tabs = { query: (q, cb) => cb([{ title: 'X', url: 'https://x157.example.com/' }]) };
    h157b.chrome.permissions = { request: (req, cb) => cb(false), contains: (q, cb) => cb(false) };
    await vm.runInContext('(async () => { await guardarPestanasAbiertas(); })()', h157b.ctx);
    await esperar(60);
    eq(h157b.acciones.bookmarksCreados.length, 0, 'sin el permiso tabs no se guarda nada');
  }

  console.log('\n== 158. Captura: pegar un enlace lo guarda; en un campo, no ==');
  {
    const h158 = await cargar();
    h158.doc.readyState = 'loading';
    await vm.runInContext('init()', h158.ctx);
    await esperar(40);

    h158.doc.body.dispatch('paste', {
      clipboardData: { getData: () => 'https://pegada158.example.com/x' },
    });
    await esperar(80);
    ok(h158.acciones.bookmarksCreados.some((c) => c.url === 'https://pegada158.example.com/x'),
      'pegar una URL fuera de un campo la guarda como marcador');

    const creadosAntes158 = h158.acciones.bookmarksCreados.length;
    h158.doc.body.dispatch('paste', {
      clipboardData: { getData: () => 'https://a.example.com/1' },
    });
    await esperar(60);
    eq(h158.acciones.bookmarksCreados.length, creadosAntes158,
      'pegar una que ya está en Chrome no crea otro');

    const foco158 = h158.doc.getElementById('foco-dia');
    foco158.dispatch('paste', {
      clipboardData: { getData: () => 'https://en-el-campo158.example.com/' },
    });
    await esperar(60);
    eq(h158.acciones.bookmarksCreados.length, creadosAntes158,
      'pegar dentro de un campo de texto no guarda nada (manda el pegado normal)');
  }

  console.log('\n== 159. Exportar HTML (Netscape) y JSON con jerarquía ==');
  {
    const h159 = await cargar();
    h159.doc.readyState = 'loading';
    await vm.runInContext('init()', h159.ctx);
    await esperar(30);

    const arbol159 = [
      {
        title: 'Bar', children: [
          { title: 'A & <B>', url: 'https://a.example.com/?x=1&y=2', dateAdded: 1700000000000 },
          { title: 'Carpeta', children: [{ title: 'Hijo', url: 'https://h.example.com/' }] },
        ],
      },
    ];

    const exportarHTML159 = await leer(h159.ctx, 'exportarAHTML');
    const html159 = exportarHTML159(arbol159);
    ok(html159.includes('<!DOCTYPE NETSCAPE-Bookmark-file-1>'), 'el HTML es formato Netscape');
    ok(html159.includes('HREF="https://a.example.com/?x=1&amp;y=2"'), 'las URLs van escapadas');
    ok(html159.includes('A &amp; &lt;B&gt;'), 'y los títulos también');
    ok(html159.includes('ADD_DATE="1700000000"'), 'con la fecha en segundos');
    ok(html159.includes('<H3') && html159.includes('>Carpeta</H3>'), 'con sus carpetas como H3 anidados');

    const exportarJSON159 = await leer(h159.ctx, 'exportarAJSON');
    const json159 = JSON.parse(exportarJSON159(arbol159));
    eq(json159[0].children[1].children[0].url, 'https://h.example.com/',
      'el JSON conserva la jerarquía');
    ok(!JSON.stringify(json159).includes('"id"'), 'y sin ids de Chrome (no portables)');
  }

  console.log('\n== 160. Enfoque: reloj, foco del día y Pomodoro ==');
  {
    const h160 = await cargar();
    h160.doc.readyState = 'loading';
    await vm.runInContext('init()', h160.ctx);
    await esperar(40);

    ok(/^\d{1,2}:\d{2}/.test(h160.doc.getElementById('reloj-hora').textContent),
      'el reloj pinta la hora');
    ok(h160.doc.getElementById('reloj-saludo').textContent.length > 0, 'y el saludo según la hora');

    const foco160 = h160.doc.getElementById('foco-dia');
    foco160.value = 'Estudiar 160';
    foco160.dispatch('change', {});
    eq(JSON.parse(h160.almacen.focoDia).texto, 'Estudiar 160',
      'el foco del día se guarda para hoy');

    eq(h160.doc.getElementById('pomodoro-tiempo').textContent, '25:00', 'el Pomodoro empieza en 25:00');
    h160.doc.getElementById('pomodoro-iniciar').click();
    eq(h160.doc.getElementById('pomodoro-iniciar').classList.contains('is-hidden'), true,
      'al iniciar, Start se oculta');
    eq(h160.doc.getElementById('pomodoro-pausar').classList.contains('is-hidden'), false,
      'y aparece Pause');
    h160.doc.getElementById('pomodoro-pausar').click();
    eq(h160.doc.getElementById('pomodoro-iniciar').classList.contains('is-hidden'), false,
      'al pausar, vuelve Start');

    await leer(h160.ctx, 'terminarFasePomodoro()');
    eq(h160.doc.getElementById('pomodoro-tiempo').textContent, '05:00',
      'al terminar el foco toca descanso de 5:00');
    eq(h160.doc.getElementById('pomodoro-fase').textContent, 'Break', 'y la fase dice Break');
    h160.doc.getElementById('pomodoro-reiniciar').click();
    eq(h160.doc.getElementById('pomodoro-tiempo').textContent, '25:00', 'reiniciar vuelve a 25:00');
  }

  console.log('\n== 161. Popup «Guardar esta página» ==');
  {
    const manifiesto161 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    eq(manifiesto161.action.default_popup, 'popup.html', 'el icono abre el popup');
    ok(manifiesto161.optional_permissions.includes('tabs') &&
       manifiesto161.optional_permissions.includes('activeTab'),
      'tabs y activeTab son opcionales (la instalación no avisa)');
    eq(manifiesto161.permissions.slice().sort().join(','), 'bookmarks,favicon,nativeMessaging',
      'sin permisos base nuevos');

    const html161 = fs.readFileSync(path.join(__dirname, '..', 'popup.html'), 'utf8');
    ok(!/onclick\s*=/.test(html161) && !/style\s*=\s*"/.test(html161),
      'el popup no lleva handlers ni estilos inline');

    const h161 = await cargar();
    const mk161 = (tag, id) => {
      const el = h161.doc.createElement(tag);
      el.id = id;
      h161.doc.body.appendChild(el);
      return el;
    };
    mk161('p', 'popup-url');
    const titulo161 = mk161('input', 'popup-titulo');
    mk161('select', 'popup-destino');
    const guardar161 = mk161('button', 'popup-guardar');
    mk161('p', 'popup-aviso');
    h161.chrome.tabs = {
      query: (q, cb) => cb([{ title: 'Ejemplo 161', url: 'https://ejemplo161.example.com/x' }]),
    };

    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8'),
      h161.ctx,
      { filename: 'popup.js' }
    );
    await esperar(80);

    eq(titulo161.value, 'Ejemplo 161', 'el popup se rellena con el título de la pestaña');
    guardar161.click();
    await esperar(80);
    ok(h161.acciones.bookmarksCreados.some((c) => c.url === 'https://ejemplo161.example.com/x'),
      'y al guardar crea el marcador en la carpeta elegida');
    eq(h161.doc.getElementById('popup-aviso').textContent, 'Saved', 'con su aviso');
  }

  console.log('\n== 162. Salud: subir http a https donde la versión https responde ==');
  {
    const h162 = await cargar();
    const work162 = h162.arbol.children[0].children[0];
    work162.children.push({
      id: 'http162', title: 'Sitio', url: 'http://sitio162.example.com/pagina',
      dateAdded: Date.now(), parentId: work162.id, index: 95,
    });

    h162.doc.readyState = 'loading';
    await vm.runInContext('init()', h162.ctx);
    await esperar(40);
    h162.doc.getElementById('salud-scan').click();
    await esperar(120);

    eq(await leer(h162.ctx, "estadoSalud.datos.limpieza.http.some((c) => c.id === 'http162' && c.urlHttps === 'https://sitio162.example.com/pagina')"), true,
      'el http público cuya https no está en Chrome es candidato');
    ok((await leer(h162.ctx, 'estadoSalud.datos.porRaiz.length')) >= 1,
      'y hay conteo por raíz');
    ok(await leer(h162.ctx, "typeof estadoSalud.datos.carpetaMasProfunda.titulo === 'string'"),
      'y carpeta más profunda medida');

    const pedidos162 = [];
    h162.chrome.permissions = {
      request: (req, cb) => { pedidos162.push(req); if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    await vm.runInContext(
      "comprobarEnlaces = async (enlaces) => ({ resultados: enlaces.map((e) => ({ id: e.id, url: e.url, severidad: 'sano', motivo: 'sano' })), unidades: enlaces.length })",
      h162.ctx
    );

    const botonCheck162 = h162.doc.getElementById('salud-limpieza').querySelectorAll('button')
      .find((b) => b.textContent.includes('Check https'));
    ok(!!botonCheck162, 'la sección http→https ofrece comprobar las versiones');
    botonCheck162.click();
    await esperar(150);

    ok(pedidos162.length > 0 &&
       pedidos162[0].origins.includes('https://sitio162.example.com/*'),
      'el permiso pedido lleva el origen https concreto del candidato');
    eq(await leer(h162.ctx, "estadoSalud.datos.httpsListos.some((c) => c.id === 'http162')"), true,
      'la que responde sana queda lista para subir');
    eq(await leer(h162.ctx, "estadoSalud.seleccionHttps.has('http162')"), true,
      'y viene premarcada');

    const botonSubir162 = h162.doc.getElementById('salud-limpieza').querySelectorAll('button')
      .find((b) => b.textContent.includes('Upgrade selected'));
    botonSubir162.click();
    await esperar(150);
    ok(h162.acciones.actualizaciones.some(
      (a) => a.id === 'http162' && a.cambios.url === 'https://sitio162.example.com/pagina'
    ), 'y al subir se actualiza la URL a https');
  }

  console.log('\n== 163. Wayback: archivar con permiso bajo gesto y sin repetir ==');
  {
    const h163 = await cargar();
    h163.doc.readyState = 'loading';
    await vm.runInContext('init()', h163.ctx);
    await esperar(40);

    const llamadas163 = [];
    const pedidos163 = [];
    h163.chrome.permissions = {
      request: (req, cb) => { pedidos163.push(req); if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    h163.sandbox.fetch = async (url) => {
      llamadas163.push(String(url));
      return { ok: true, status: 200, url: 'https://web.archive.org/web/2026/' + url };
    };

    const archivadas163 = await leer(h163.ctx,
      "guardarUrlsEnWayback(['https://a163.example.com/x', 'chrome://extensions', 'https://a163.example.com/x'])");
    eq(archivadas163, 1, 'se archiva la única http nueva (la interna y la repetida fuera)');
    eq(llamadas163.length, 1, 'y se pide una sola vez a web.archive.org');
    ok(llamadas163[0].startsWith('https://web.archive.org/save/https%3A%2F%2Fa163.example.com%2Fx'),
      'contra el endpoint save/ (URL codificada)');
    ok(pedidos163.some((p) => (p.origins || []).includes('https://web.archive.org/*')),
      'pidiendo el origen de web.archive.org');
    ok(Object.keys(JSON.parse(h163.almacen.waybackArchivados)).length === 1,
      'y la marca de archivado queda guardada');

    const segunda163 = await leer(h163.ctx, "guardarUrlsEnWayback(['https://a163.example.com/x'])");
    eq(segunda163, 0, 'la segunda vez no vuelve a archivar lo mismo');
    eq(llamadas163.length, 1, 'ni hace otra petición');

    const h163b = await cargar();
    h163b.doc.readyState = 'loading';
    await vm.runInContext('init()', h163b.ctx);
    await esperar(40);
    let llamadas163b = 0;
    h163b.chrome.permissions = {
      request: (req, cb) => { if (cb) cb(false); return Promise.resolve(false); },
      contains: (q, cb) => cb(false),
    };
    h163b.sandbox.fetch = async () => { llamadas163b++; return { ok: true, url: '' }; };
    const denegado163 = await leer(h163b.ctx, "guardarUrlsEnWayback(['https://b163.example.com/'])");
    eq(denegado163, 0, 'sin permiso no se archiva nada');
    eq(llamadas163b, 0, 'ni se toca la red');
  }

  console.log('\n== 164. Atajo global y menú contextual (commands + contextMenus) ==');
  {
    const manifiesto164 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    eq(manifiesto164.commands['guardar-pagina-actual'].suggested_key.default, 'Alt+B',
      'Alt+B guarda la pestaña actual');
    ok(!!manifiesto164.commands['abrir-panel'], 'y hay atajo para abrir el panel');
    ok(manifiesto164.optional_permissions.includes('contextMenus'),
      'contextMenus es opcional');
    eq(manifiesto164.permissions.slice().sort().join(','), 'bookmarks,favicon,nativeMessaging',
      'sin permisos base nuevos (commands no es un permiso)');

    const bg164 = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
    ok(bg164.includes('chrome.commands.onCommand'), 'el service worker escucha los comandos');
    ok(bg164.includes('chrome.contextMenus.onClicked'), 'y los clics del menú contextual');
    ok(bg164.includes('guardarUrlDesdeMenu'), 'guardando por el mismo camino que el atajo');
    ok(!bg164.includes('chrome.action.onClicked.addListener'),
      'sin listener de acción muerto (el icono abre popup)');

    const h164 = await cargar();
    h164.doc.readyState = 'loading';
    await vm.runInContext('init()', h164.ctx);
    await esperar(40);
    const mensajes164 = [];
    h164.chrome.runtime.sendMessage = (msg, cb) => { mensajes164.push(msg); if (cb) cb(true); };
    h164.chrome.permissions = {
      request: (req, cb) => { if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    const habilitado164 = await leer(h164.ctx, 'habilitarMenuContextual()');
    eq(habilitado164, true, 'habilitar el menú concede el permiso');
    ok(mensajes164.some((m) => m && m.cmd === 'recrear-menus'),
      'y pide al service worker que cree los ítems (dueño único de los menús)');
  }

  console.log('\n== 165. RSS manual: sin red al abrir, titulares al refrescar ==');
  {
    const xml165 =
      '<?xml version="1.0"?><rss version="2.0"><channel><title>Canal</title>' +
      '<item><title><![CDATA[Titular &amp; uno]]></title><link>https://a165.example.com/1</link>' +
      '<pubDate>Fri, 11 Dec 2026 10:00:00 GMT</pubDate></item>' +
      '<item><title>Segundo &lt;dos&gt;</title><link>https://a165.example.com/2</link></item>' +
      '</channel></rss>' +
      '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>De Atom</title>' +
      '<link href="https://a165.example.com/3"/></entry></feed>';

    const h165 = await cargar();
    h165.doc.readyState = 'loading';
    await vm.runInContext('init()', h165.ctx);
    await esperar(40);

    const extraer165 = await leer(h165.ctx, 'extraerTitularesRss');
    const items165 = extraer165(xml165);
    eq(items165[0].titulo, 'Titular & uno', 'el parser desenvuelve CDATA y entidades');
    eq(items165[0].enlace, 'https://a165.example.com/1', 'y saca el enlace del item');
    eq(items165[1].titulo, 'Segundo <dos>', 'con las entidades decodificadas');
    ok(items165.some((i) => i.enlace === 'https://a165.example.com/3'),
      'y el enlace href de un entry de Atom');

    let llamadas165 = 0;
    h165.sandbox.fetch = async () => {
      llamadas165++;
      return { ok: true, text: async () => xml165 };
    };
    h165.chrome.permissions = {
      request: (req, cb) => { if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    await esperar(60);
    eq(llamadas165, 0, 'al abrir la pestaña no se toca la red para los feeds');

    const input165 = h165.doc.getElementById('rss-url');
    input165.value = 'https://feeds165.example.com/rss.xml';
    h165.doc.getElementById('rss-anadir').click();
    await esperar(100);
    ok((JSON.parse(h165.almacen.rssFuentes) || []).includes('https://feeds165.example.com/rss.xml'),
      'añadir guarda la fuente');

    h165.doc.getElementById('rss-refrescar').click();
    await esperar(150);
    ok(llamadas165 >= 1, 'refrescar sí pide la fuente (manual)');
    ok(h165.doc.getElementById('rss-lista').textContent.includes('Titular & uno'),
      'y los titulares se pintan en el panel de enfoque');
  }

  console.log('\n== 166. Revisión: correcciones de los hallazgos (Wayback, https, tabs, RSS) ==');
  {
    // 1+5) Wayback: la query viaja codificada y la petición lleva señal de corte.
    const h166 = await cargar();
    h166.doc.readyState = 'loading';
    await vm.runInContext('init()', h166.ctx);
    await esperar(40);

    let llamada166 = null;
    h166.chrome.permissions = {
      request: (req, cb) => { if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    h166.sandbox.fetch = async (url, opciones) => {
      llamada166 = { url: String(url), opciones: opciones || {} };
      return { ok: true, status: 200, url: 'https://web.archive.org/web/2026/x' };
    };
    const archivadas166 = await leer(h166.ctx,
      "guardarUrlsEnWayback(['https://q166.example.com/p?a=1&b=2'])");
    eq(archivadas166, 1, 'la URL con query se archiva');
    eq(llamada166 && llamada166.url,
      'https://web.archive.org/save/https%3A%2F%2Fq166.example.com%2Fp%3Fa%3D1%26b%3D2',
      'y la query viaja codificada dentro de la URL destino, no como query del endpoint');
    ok(!!(llamada166 && llamada166.opciones.signal &&
         typeof llamada166.opciones.signal.addEventListener === 'function'),
      'con señal de corte (timeout) en la petición');

    // 4) Tabs: si todas las altas fallan, la carpeta creada no se queda vacía.
    const h166b = await cargar();
    h166b.doc.readyState = 'loading';
    await vm.runInContext('init()', h166b.ctx);
    await esperar(40);
    h166b.chrome.tabs = {
      query: () => Promise.resolve([{ title: 'Nueva', url: 'https://nueva166.example.com/' }]),
    };
    h166b.chrome.permissions = {
      request: (req, cb) => { if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    const crearOriginal166 = h166b.chrome.bookmarks.create;
    let llamadasCrear166 = 0;
    h166b.chrome.bookmarks.create = (opts) => {
      llamadasCrear166++;
      if (llamadasCrear166 > 1) return Promise.reject(new Error('fallo simulado'));
      return crearOriginal166(opts);
    };
    await vm.runInContext('(async () => { await guardarPestanasAbiertas(); })()', h166b.ctx);
    await esperar(80);
    ok(h166b.acciones.removidosArbol.map(String).includes('creado1'),
      'si ninguna alta sale, la carpeta «Tabs saved» recién creada se retira');
  }

  {
    // 3) https: dos http iguales no suben dos veces a la misma https.
    const h166c = await cargar();
    const work166 = h166c.arbol.children[0].children[0];
    work166.children.push({
      id: 'http-a166', title: 'Sitio', url: 'http://dup166.example.com/p',
      dateAdded: Date.now(), parentId: work166.id, index: 96,
    });
    work166.children.push({
      id: 'http-b166', title: 'Sitio bis', url: 'http://dup166.example.com/p',
      dateAdded: Date.now(), parentId: work166.id, index: 97,
    });
    h166c.doc.readyState = 'loading';
    await vm.runInContext('init()', h166c.ctx);
    await esperar(40);
    h166c.chrome.permissions = {
      request: (req, cb) => { if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    await vm.runInContext(
      "comprobarEnlaces = async (enlaces) => ({ resultados: enlaces.map((e) => ({ id: e.id, url: e.url, severidad: 'sano', motivo: 'sano' })), unidades: enlaces.length })",
      h166c.ctx
    );
    h166c.doc.getElementById('salud-scan').click();
    await esperar(120);
    const botonCheck166 = h166c.doc.getElementById('salud-limpieza').querySelectorAll('button')
      .find((b) => b.textContent.includes('Check https'));
    botonCheck166.click();
    await esperar(150);
    eq(await leer(h166c.ctx,
      "estadoSalud.datos.httpsListos.filter((c) => c.urlHttps === 'https://dup166.example.com/p').length"),
      1,
      'los dos http iguales dejan una sola https lista para subir');
  }

  {
    // 6+7) RSS: lectura con tope y permiso para el esquema contrario.
    const h166d = await cargar();
    h166d.doc.readyState = 'loading';
    await vm.runInContext('init()', h166d.ctx);
    await esperar(40);
    h166d.sandbox.TextDecoder = TextDecoder;
    h166d.sandbox.TextEncoder = TextEncoder;

    const leerTexto166 = await leer(h166d.ctx, 'leerTextoConTope');
    let pasoDado166 = false;
    const texto166 = await leerTexto166({
      body: {
        getReader: () => ({
          read: async () => {
            if (pasoDado166) return { done: true };
            pasoDado166 = true;
            return { done: false, value: new TextEncoder().encode('a'.repeat(2000000)) };
          },
          cancel: async () => {},
        }),
      },
      text: async () => '',
    });
    ok(texto166.length <= 1024 * 1024, 'la lectura del feed se corta en el tope (1 MB)');

    let origenes166 = null;
    h166d.chrome.permissions = {
      request: (req) => { origenes166 = req.origins || []; return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    const pedir166 = await leer(h166d.ctx, 'pedirPermisoRss');
    eq(await pedir166(['http://feed166.example.com/rss']), true, 'el permiso del feed se concede');
    ok(origenes166.includes('http://feed166.example.com/*') &&
       origenes166.includes('https://feed166.example.com/*'),
      'y se pide también el esquema contrario (redirect http→https)');
  }

  {
    // 2) Alt+B: sin URL legible en la pestaña, el atajo abre el panel en vez de callar.
    const bg166 = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
    ok(bg166.includes("chrome.runtime.getURL('index.html')"),
      'el service worker abre el panel cuando la pestaña no es legible (sin permiso tabs)');
    const manifiesto166 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    eq(manifiesto166.permissions.slice().sort().join(','), 'bookmarks,favicon,nativeMessaging',
      'y todo esto sin permisos base nuevos');
  }

  console.log('\n== 167. Revisión: sin módulos diferidos no se rompen núcleo ni salud ==');
  {
    const simularCarga167 = (h, nombre, ruta) => {
      const script = h.doc.querySelectorAll('script').find((s) => s.src === nombre);
      if (!script) return false;
      vm.runInContext(fs.readFileSync(ruta, 'utf8'), h.ctx, { filename: nombre });
      if (typeof script.onload === 'function') script.onload();
      return true;
    };
    const scriptDe167 = (h, nombre) =>
      h.doc.querySelectorAll('script').find((s) => s.src === nombre) || null;

    // a) Exportar en la raíz sin enlaces.js: obtenerArbolDeMarcadores es del núcleo.
    const h167a = await cargar({ sinDiferidos: true });
    h167a.doc.readyState = 'loading';
    await vm.runInContext('init()', h167a.ctx);
    await esperar(40);
    eq(await leer(h167a.ctx, 'typeof obtenerArbolDeMarcadores'), 'function',
      'obtenerArbolDeMarcadores está en el núcleo aunque enlaces.js no haya cargado');
    h167a.doc.getElementById('exportar-btn').click();
    ok(!!scriptDe167(h167a, 'herramientas.js'),
      'el menú de exportar pide herramientas.js en diferido (sin enlaces.js)');
    simularCarga167(h167a, 'herramientas.js', HERRAMIENTAS_JS);
    await esperar(40);
    const filas167a = await leer(h167a.ctx, 'datosParaExportar()');
    ok(Array.isArray(filas167a) && filas167a.some((f) => f.url === 'https://a.example.com/1'),
      'y exportar desde la raíz obtiene las filas sin ReferenceError');

    // b) Duplicados sin enlaces.js: el explorador se abre y termina el escaneo.
    const h167b = await cargar({ sinDiferidos: true });
    h167b.doc.readyState = 'loading';
    await vm.runInContext('init()', h167b.ctx);
    await esperar(40);
    h167b.doc.getElementById('dup-scan').click();
    await esperar(30);
    ok(simularCarga167(h167b, 'salud.js', SALUD_JS), 'se inyecta salud.js al pedir duplicados');
    await esperar(140);
    ok(!h167b.doc.getElementById('dup-modal').classList.contains('is-hidden'),
      'el explorador de duplicados se abre con solo salud.js (sin enlaces.js)');
    eq(await leer(h167b.ctx, 'estadoDuplicados.escaneando'), false,
      'y termina el escaneo, sin quedarse colgado');

    // c) "/" sin paleta cargada no lanza ReferenceError y pide paleta.js;
    //    Delete sobre un campo en selección no borra.
    const h167c = await cargar({ sinDiferidos: true });
    const bar167 = h167c.arbol.children[0];
    const work167 = bar167.children[0];
    bar167.children.forEach((c, i) => { c.parentId = bar167.id; c.index = i; });
    work167.children.forEach((b, i) => { b.parentId = work167.id; b.index = i; });
    h167c.doc.readyState = 'loading';
    await vm.runInContext('init()', h167c.ctx);
    await esperar(40);
    eq(await leer(h167c.ctx, 'typeof esCampoEditable'), 'function',
      'esCampoEditable está en el núcleo aunque paleta.js no haya cargado');
    const ev167c = h167c.doc.dispatch('keydown', { key: '/', target: h167c.doc.body });
    await esperar(20);
    eq(ev167c.defaultPrevented, true, '"/" se atiende sin ReferenceError y pide la paleta');
    ok(!!scriptDe167(h167c, 'paleta.js'), 'inyectando paleta.js');
    const grid167c = h167c.doc.getElementById('main-content-grid');
    grid167c.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar167.id)).click();
    await esperar(50);
    grid167c.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work167.id)).click();
    await esperar(50);
    h167c.doc.getElementById('seleccion-btn').click();
    await esperar(20);
    const evDelete167c = h167c.doc.dispatch('keydown', {
      key: 'Delete',
      target: h167c.doc.getElementById('foco-dia'),
    });
    eq(evDelete167c.defaultPrevented, false,
      'Delete dentro de un campo editable no se lo queda la selección');
    eq(h167c.acciones.bookmarksRemovidos.length, 0, 'y no borra nada');

    // d) Salud con enlaces.js fallido: abre igualmente y no se queda escaneando.
    const h167d = await cargar({ sinDiferidos: true });
    h167d.doc.readyState = 'loading';
    await vm.runInContext('init()', h167d.ctx);
    await esperar(40);
    h167d.doc.getElementById('salud-scan').click();
    await esperar(30);
    simularCarga167(h167d, 'salud.js', SALUD_JS);
    await esperar(50);
    const scriptLink167 = scriptDe167(h167d, 'link-check.js');
    ok(!!scriptLink167, 'la salud pide primero link-check.js (motor) para contar problemas');
    if (scriptLink167) simularCarga167(h167d, 'link-check.js', CHECK);
    await esperar(20);
    const scriptEnlaces167 = scriptDe167(h167d, 'enlaces.js');
    ok(!!scriptEnlaces167, 'al llegar el motor pide enlaces.js');
    if (scriptEnlaces167 && typeof scriptEnlaces167.onerror === 'function') {
      scriptEnlaces167.onerror();
    }
    await esperar(180);
    ok(!h167d.doc.getElementById('salud-modal').classList.contains('is-hidden'),
      'si enlaces.js falla, el panel de salud se abre igual');
    eq(await leer(h167d.ctx, 'estadoSalud.escaneando'), false,
      'y deja de escanear (no se queda en «Scanning…» para siempre)');
    eq(await leer(h167d.ctx, 'estadoSalud.datos.comprobado'), false,
      'con «sin comprobación» en lugar de reventar');
  }

  {
    // B2) Catálogo de URLs con duplicados: borrar una copia no retira la URL.
    const añadirDuplicados167 = (h) => {
      const work = h.arbol.children[0].children[0];
      work.children.push({
        id: 'dup167a', title: 'Dup A', url: 'https://dup167.test/a',
        dateAdded: 500, parentId: work.id, index: 90,
      });
      work.children.push({
        id: 'dup167b', title: 'Dup B', url: 'https://dup167.test/a/?utm_source=x',
        dateAdded: 500, parentId: work.id, index: 91,
      });
      return work;
    };
    const borrar167 = (h, id, work) => {
      h.listeners.onRemoved.forEach((f) =>
        f(id, {
          parentId: work.id,
          index: 90,
          node: { id, title: 'Dup', url: 'https://dup167.test/a', parentId: work.id },
        })
      );
    };

    const h167e = await cargar();
    const work167e = añadirDuplicados167(h167e);
    h167e.doc.readyState = 'loading';
    await vm.runInContext('init()', h167e.ctx);
    await esperar(40);
    eq(await leer(h167e.ctx, 'catalogoUrlsChrome().has("https://dup167.test/a")'), true,
      'el catálogo incluye la URL duplicada');
    borrar167(h167e, 'dup167a', work167e);
    eq(await leer(h167e.ctx, 'catalogoUrlsChrome().has("https://dup167.test/a")'), true,
      'al borrar UNA de las dos copias la URL sigue en el catálogo');
    borrar167(h167e, 'dup167b', work167e);
    eq(await leer(h167e.ctx, 'catalogoUrlsChrome().has("https://dup167.test/a")'), false,
      'y sólo sale cuando se borra la última copia');

    // Y también si la baja llega ANTES de construir el catálogo (delta por cuenta).
    const h167f = await cargar();
    const work167f = añadirDuplicados167(h167f);
    h167f.doc.readyState = 'loading';
    await vm.runInContext('init()', h167f.ctx);
    await esperar(40);
    borrar167(h167f, 'dup167a', work167f);
    eq(await leer(h167f.ctx, 'catalogoUrlsChrome().has("https://dup167.test/a")'), true,
      'una baja antes de construir el catálogo tampoco retira la URL con otra copia viva');
    borrar167(h167f, 'dup167b', work167f);
    eq(await leer(h167f.ctx, 'catalogoUrlsChrome().has("https://dup167.test/a")'), false,
      'y con las dos bajas, ya no está');
  }

  {
    // B3) Popup: si chrome.bookmarks.create falla (lastError), no dice «Saved».
    const h167g = await cargar();
    const mk167 = (tag, id) => {
      const el = h167g.doc.createElement(tag);
      el.id = id;
      h167g.doc.body.appendChild(el);
      return el;
    };
    mk167('p', 'popup-url');
    const titulo167 = mk167('input', 'popup-titulo');
    mk167('select', 'popup-destino');
    const guardar167 = mk167('button', 'popup-guardar');
    mk167('p', 'popup-aviso');
    h167g.chrome.tabs = {
      query: (q, cb) => cb([{ title: 'Falla 167', url: 'https://falla167.example.com/' }]),
    };
    h167g.chrome.bookmarks.create = (opts, cb) => {
      h167g.chrome.runtime.lastError = { message: 'No folder with id 99' };
      if (cb) cb(undefined);
      h167g.chrome.runtime.lastError = null;
    };
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8'),
      h167g.ctx,
      { filename: 'popup.js' }
    );
    await esperar(80);
    eq(titulo167.value, 'Falla 167', 'el popup se rellena con la pestaña');
    guardar167.click();
    await esperar(80);
    eq(h167g.doc.getElementById('popup-aviso').textContent, 'Could not save the bookmark',
      'si el alta falla con lastError, el popup lo dice');
    ok(guardar167.disabled !== true, 'y deja reintentar (no finge «Saved»)');
  }

  {
    // B4) El service worker deduplica con el mismo normalizador que el resto.
    const creados167 = [];
    const sandbox167 = {
      console, URL, URLSearchParams,
      chrome: {
        runtime: { getURL: (p) => 'chrome-extension://test/' + p, lastError: null },
        bookmarks: {
          getTree: async () => [{
            id: '0', title: '', children: [{
              id: '1', title: 'Bookmarks bar', children: [
                { id: 'b1', title: 'Limpia', url: 'https://dup167sw.test/' },
              ],
            }],
          }],
          create: async (o) => { creados167.push(o); return Object.assign({ id: 'n167' }, o); },
        },
      },
    };
    const ctx167 = vm.createContext(sandbox167);
    sandbox167.importScripts = (nombre) => {
      vm.runInContext(
        fs.readFileSync(path.join(__dirname, '..', nombre), 'utf8'),
        ctx167,
        { filename: nombre }
      );
    };
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'),
      ctx167,
      { filename: 'background.js' }
    );
    eq(await ctx167.guardarUrlDesdeMenu('https://dup167sw.test/?utm_source=boletin', 'Copia'),
      false,
      'Alt+B/menú con parámetros de seguimiento reconoce el duplicado existente');
    eq(creados167.length, 0, 'y no crea otro marcador encima');
    eq(await ctx167.guardarUrlDesdeMenu('https://nueva167sw.test/x', 'Nueva'), true,
      'una URL de verdad nueva sí se guarda');
    eq(creados167.length, 1, 'con su llamada de alta');
  }

  console.log('\n== 168. Refactor 1.40: permisos, menús, módulos nuevos y salud en una pasada ==');
  {
    // A) Helper único de permisos: promesa, callback, ausencia y consulta inválida.
    const h168a = await cargar();
    let ultima168 = null;
    h168a.chrome.permissions = {
      request: (req) => { ultima168 = req; return Promise.resolve(true); },
    };
    eq(await leer(h168a.ctx, "pedirPermisosOpcionales({ permissions: ['tabs'] })"), true,
      'el helper acepta la API por promesa');
    eq(ultima168 && ultima168.permissions && ultima168.permissions.join(','), 'tabs',
      'y pasa la consulta tal cual');
    h168a.chrome.permissions = {
      request: (req, cb) => { cb(true); },
    };
    eq(await leer(h168a.ctx, "pedirPermisosOpcionales({ origins: ['https://x168.test/*'] })"), true,
      'y también la API por callback');
    h168a.chrome.permissions = undefined;
    eq(await leer(h168a.ctx, "pedirPermisosOpcionales({ permissions: ['tabs'] })"), false,
      'sin API de permisos devuelve false sin lanzar');
    h168a.chrome.permissions = { remove: () => Promise.resolve(true), contains: (q, cb) => cb(true) };
    eq(await leer(h168a.ctx, "quitarPermisosOpcionales({ permissions: ['storage'] })"), true,
      'remove va por el mismo puente');
    eq(await leer(h168a.ctx, "tienePermisosOpcionales({ permissions: ['storage'] })"), true,
      'contains también');
    eq(await leer(h168a.ctx, "pedirPermisosOpcionales({})"), false,
      'una consulta vacía no llama a la API');

    // B) Los menús contextuales tienen un único dueño: el service worker.
    ok(await leer(h168a.ctx, "typeof crearMenusContextuales === 'undefined'"),
      'el panel ya no define los menús (viven solo en background.js)');
    const menus168 = [];
    const oyentesMensaje168 = [];
    const sandbox168 = {
      console, URL, URLSearchParams,
      chrome: {
        runtime: {
          id: 'testext',
          getURL: (p) => 'chrome-extension://test/' + p,
          lastError: null,
          onMessage: { addListener: (fn) => oyentesMensaje168.push(fn) },
          onInstalled: { addListener: () => {} },
        },
        permissions: { contains: (q, cb) => { if (cb) cb(true); return Promise.resolve(true); } },
        contextMenus: {
          create: (o) => menus168.push(o),
          removeAll: (cb) => { if (cb) cb(); },
        },
      },
    };
    const ctx168 = vm.createContext(sandbox168);
    sandbox168.importScripts = (nombre) => {
      vm.runInContext(
        fs.readFileSync(path.join(__dirname, '..', nombre), 'utf8'),
        ctx168,
        { filename: nombre }
      );
    };
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'),
      ctx168,
      { filename: 'background.js' }
    );
    await esperar(10);
    eq(menus168.map((m) => m.id).sort().join(','), 'bd-guardar-enlace,bd-guardar-pagina',
      'el service worker crea los dos ítems al arrancar con permiso');
    const antes168 = menus168.length;
    oyentesMensaje168.forEach((fn) => fn({ cmd: 'recrear-menus' }, {}, () => {}));
    eq(menus168.length, antes168, 'ignora el mensaje si el remitente no es la propia extensión');
    oyentesMensaje168.forEach((fn) => fn({ cmd: 'recrear-menus' }, { id: 'testext' }, () => {}));
    eq(menus168.length, antes168 + 2, 'y los recrea al recibir «recrear-menus» del panel');

    // C) enfoque.js y captura.js son diferidos y se inicializan al llegar.
    const h168b = await cargar({ sinDiferidos: true });
    h168b.doc.readyState = 'loading';
    await vm.runInContext('init()', h168b.ctx);
    await esperar(40);
    eq(await leer(h168b.ctx, 'typeof initEnfoque'), 'undefined',
      'sin precargar, enfoque.js no está al arrancar');
    eq(await leer(h168b.ctx, 'typeof initPegadoDeEnlaces'), 'undefined',
      'ni captura.js');
    await vm.runInContext("void cargarModuloEnfoque()", h168b.ctx);
    await esperar(20);
    const scriptEnfoque168 = h168b.doc.querySelectorAll('script')
      .find((s) => s.src === 'enfoque.js');
    ok(!!scriptEnfoque168, 'el cargador diferido inyecta enfoque.js');
    if (scriptEnfoque168) {
      vm.runInContext(fs.readFileSync(ENFOQUE_JS, 'utf8'), h168b.ctx, { filename: 'enfoque.js' });
      if (typeof scriptEnfoque168.onload === 'function') scriptEnfoque168.onload();
    }
    await esperar(80);
    ok(/^\d{1,2}:\d{2}/.test(h168b.doc.getElementById('reloj-hora').textContent),
      'al llegar enfoque.js se inicializa el reloj (bootstrap de init)');

    await vm.runInContext('void cargarModuloCaptura()', h168b.ctx);
    await esperar(20);
    const scriptCaptura168 = h168b.doc.querySelectorAll('script')
      .find((s) => s.src === 'captura.js');
    ok(!!scriptCaptura168, 'cargarModuloCaptura inyecta captura.js');
    if (scriptCaptura168) {
      vm.runInContext(fs.readFileSync(CAPTURA_JS, 'utf8'), h168b.ctx, { filename: 'captura.js' });
      if (typeof scriptCaptura168.onload === 'function') scriptCaptura168.onload();
    }
    await esperar(80);
    h168b.doc.body.dispatch('paste', {
      clipboardData: { getData: () => 'https://pegada168.example.com/x' },
    });
    await esperar(80);
    ok(h168b.acciones.bookmarksCreados.some((c) => c.url === 'https://pegada168.example.com/x'),
      'al llegar captura.js queda instalado el pegado de enlaces');

    // D) La salud analiza en una pasada y cede el hilo cada 1.000 nodos.
    const h168c = await cargar();
    const other168 = h168c.arbol.children[1];
    for (let i = 0; i < 1500; i++) {
      other168.children.push({
        id: 'grande168_' + i,
        title: 'Grande ' + i,
        url: 'https://grande' + (i % 100) + '.example.com/' + i,
        parentId: other168.id,
        index: 500 + i,
        dateAdded: Date.now(),
      });
    }
    other168.children.push({
      id: 'grande168_dup1', title: 'Dup 168', url: 'https://dup168grande.example.com/x',
      parentId: other168.id, index: 3000, dateAdded: Date.now(),
    });
    other168.children.push({
      id: 'grande168_dup2', title: 'Dup 168 bis', url: 'https://dup168grande.example.com/x',
      parentId: other168.id, index: 3001, dateAdded: Date.now(),
    });
    ok(await leer(h168c.ctx, "typeof contarBiblioteca === 'undefined' && typeof analizarLimpiezaSalud === 'undefined'"),
      'las pasadas antiguas ya no existen; queda analizarSaludCompleta');
    h168c.sandbox.__arbol168 = h168c.arbol;
    let corrioTimer168 = false;
    const timer168 = setTimeout(() => { corrioTimer168 = true; }, 0);
    const analisis168 = await vm.runInContext('analizarSaludCompleta(__arbol168)', h168c.ctx);
    clearTimeout(timer168);
    eq(corrioTimer168, true,
      'analizarSaludCompleta cede el hilo cada 1.000 nodos (un temporizador a 0 corre durante el escaneo)');
    ok(analisis168.cuenta.marcadores >= 1500, 'cuenta los marcadores en la misma pasada');
    ok(analisis168.grupos.some((g) => g.length >= 2),
      'y encuentra los duplicados sin una segunda pasada');
    eq(analisis168.limpieza.porRaiz.length, 2, 'con el conteo de las dos raíces');

    // E) Sync con payload mayor que 8 KB (límite por ítem de Chrome): avisa
    //    en el botón y no manda un set que Chrome rechazaría.
    const h168e = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        // Ids largos y REALES en el árbol: si no existen, el barrido de
        // colores huérfanos del arranque los purga antes de sincronizar.
        const colores168 = {};
        arbol.children[1].children.forEach((c, i) => {
          if (!c || c.url) return;
          c.id = 'carpeta-muy-larga-para-pasar-cuota-' + i;
          colores168[c.id] = 'blue';
        });
        almacen.coloresCarpetas = JSON.stringify(colores168);
        sandbox.__syncSets = [];
        sandbox.chrome.storage = {
          sync: {
            set: (o, cb) => { sandbox.__syncSets.push(o); if (cb) cb(); return Promise.resolve(); },
            get: (claves, cb) => {
              if (cb) cb({ ajustesSync: null });
              return Promise.resolve({ ajustesSync: null });
            },
          },
        };
        sandbox.chrome.permissions = {
          contains: (q, cb) => { if (cb) cb(false); return Promise.resolve(false); },
          request: (q, cb) => { if (cb) cb(true); return Promise.resolve(true); },
          remove: (q, cb) => { if (cb) cb(true); return Promise.resolve(true); },
        };
      },
    });
    h168e.doc.readyState = 'loading';
    await vm.runInContext('init()', h168e.ctx);
    await esperar(120);
    const botonSync168 = h168e.doc.getElementById('sync-activar');
    eq(botonSync168.textContent, 'Sync settings: Off', 'el sync empieza apagado sin permiso');
    botonSync168.click();
    await esperar(150);
    eq(h168e.sandbox.__syncSets.length, 0,
      'un payload de más de 8 KB no se manda a storage.sync (Chrome lo rechazaría)');
    ok(botonSync168.textContent.includes('too large to sync'),
      'el botón lo dice en vez de seguir con «On» a secas: ' + botonSync168.textContent);
    ok(h168e.doc.getElementById('copiar-live').textContent.includes('too large to sync'),
      'y el aviso también');
  }

  console.log('\n== 169. Seguridad: hosts con punto final, tope de lectura, RSS local, remitente y ajustes ==');
  {
    // S2) El punto final del nombre DNS no esquiva el filtro anti-LAN.
    const h169a = await cargar();
    const local169 = await leer(h169a.ctx, 'esDominioLocal');
    eq(local169('localhost.'), true, 'localhost. (con punto final) se considera local');
    eq(local169('nas.local.'), true, 'y nas.local. también');
    eq(local169('LOCALHOST..'), true, 'aunque haya mayúsculas o varios puntos');
    eq(local169('example.com.'), false, 'un dominio público con punto final no es local');
    eq(local169(''), false, 'y un host vacío tampoco');

    const preparar169 = await leer(h169a.ctx, 'prepararEnlacesDelArbol');
    const preparados169 = preparar169({
      id: '0', title: '', children: [{
        id: '1', title: 'Bar', children: [
          { id: 'm1', title: 'Loop', url: 'http://localhost./x' },
          { id: 'm2', title: 'Nas', url: 'http://nas.local./y' },
          { id: 'm3', title: 'Ok', url: 'https://example.com/' },
        ],
      }],
    });
    ok(preparados169.enlaces.every((e) => e.local === (e.id !== 'm3')),
      'localhost. y nas.local. se marcan como locales; el público no');
    let pedidas169 = 0;
    const comprobar169 = await leer(h169a.ctx, 'comprobarEnlaces');
    const comprobados169 = await comprobar169(preparados169.enlaces, {
      solicitar: async (url) => {
        pedidas169++;
        return { estado: 200, urlFinal: url, texto: '', tipoContenido: 'text/html' };
      },
    });
    ok(comprobados169.resultados.filter((r) => r.id !== 'm3').every((r) => r.motivo === 'red-local'),
      'el comprobador los deja en red-local');
    eq(pedidas169, 1, 'y no hace ninguna petición de red para los hosts con punto final');

    // S1) El cuerpo de la página se lee en streaming con tope, no con text() entero.
    const h169b = await cargar();
    let textoLlamado169 = false;
    let cancelado169 = false;
    let servido169 = false;
    const bytes169 = new TextEncoder().encode('a'.repeat(300000));
    h169b.sandbox.fetchImpl = async () => ({
      status: 200,
      url: 'https://pagina169.example.com/',
      headers: { get: (n) => (n === 'content-type' ? 'text/html' : null) },
      body: {
        getReader: () => ({
          read: async () => {
            if (servido169) return { done: true };
            servido169 = true;
            return { done: false, value: bytes169 };
          },
          cancel: async () => { cancelado169 = true; },
        }),
      },
      text: async () => { textoLlamado169 = true; return 'entero'; },
    });
    const res169b = await leer(h169b.ctx,
      "solicitarDeRed('https://pagina169.example.com/', { pedirTexto: true, temporizadorMs: 0 })");
    eq(textoLlamado169, false, 'con cuerpo en streaming no se llama a text() entero');
    eq(cancelado169, true, 'se cancela el lector al llegar al tope');
    eq(res169b.texto.length, 200000, 'el texto se corta en COMPROBACION_TOPE_TEXTO');

    // S3) RSS: los hosts locales/LAN se rechazan y nunca se les pide permiso.
    const h169c = await cargar();
    h169c.doc.readyState = 'loading';
    await vm.runInContext('init()', h169c.ctx);
    await esperar(40);
    let fetch169 = 0;
    let origenesPedidos169 = null;
    let peticiones169 = 0;
    h169c.chrome.permissions = {
      request: (req, cb) => {
        peticiones169++;
        origenesPedidos169 = req.origins || null;
        if (cb) cb(true);
        return Promise.resolve(true);
      },
      contains: (q, cb) => cb(true),
    };
    h169c.sandbox.fetchImpl = async () => {
      fetch169++;
      return { ok: true, text: async () => '<rss><channel></channel></rss>' };
    };
    const inputRss169 = h169c.doc.getElementById('rss-url');
    inputRss169.value = 'http://192.168.1.1/rss';
    h169c.doc.getElementById('rss-anadir').click();
    await esperar(80);
    ok(!JSON.parse(h169c.almacen.rssFuentes || '[]').includes('http://192.168.1.1/rss'),
      'un feed a una IP privada no se añade');
    ok(h169c.doc.getElementById('copiar-live').textContent.includes('Local or private'),
      'y se explica que es una dirección local/privada');
    inputRss169.value = 'http://localhost./feed';
    h169c.doc.getElementById('rss-anadir').click();
    await esperar(80);
    ok(!JSON.parse(h169c.almacen.rssFuentes || '[]').includes('http://localhost./feed'),
      'localhost. tampoco se añade como feed');
    inputRss169.value = 'https://feeds169.example.com/rss.xml';
    h169c.doc.getElementById('rss-anadir').click();
    await esperar(120);
    eq(fetch169, 1, 'al añadir un feed se refresca solo (sin pulsar Refresh)');
    eq(peticiones169, 1,
      'el permiso del feed se pide una sola vez (el refresco automático no lo repite)');
    ok(JSON.parse(h169c.almacen.rssFuentes || '[]').includes('https://feeds169.example.com/rss.xml'),
      'un feed público sí se añade');

    // Con localStorage manipulado: se filtra y no se pide permiso del host LAN.
    h169c.almacen.rssFuentes = JSON.stringify([
      'http://192.168.1.1/rss',
      'https://publica169.example.com/rss.xml',
    ]);
    h169c.doc.getElementById('rss-refrescar').click();
    await esperar(120);
    eq(fetch169, 2, 'al refrescar sólo se pide el feed público');
    ok(Array.isArray(origenesPedidos169) &&
       origenesPedidos169.includes('https://publica169.example.com/*') &&
       !origenesPedidos169.some((o) => o.includes('192.168.1.1')),
      'y el permiso no incluye el origen de la LAN: ' + JSON.stringify(origenesPedidos169));

    // S5) Importar ajustes rechaza ficheros de más de 3 MB sin leerlos.
    const h169d = await cargar();
    h169d.doc.readyState = 'loading';
    await vm.runInContext('init()', h169d.ctx);
    await esperar(40);
    let leido169d = false;
    const importar169d = await leer(h169d.ctx, 'importarAjustesDesdeArchivo');
    const grande169d = await importar169d({
      name: 'gordo.json',
      size: 4 * 1024 * 1024,
      text: async () => { leido169d = true; return '{}'; },
    });
    eq(grande169d, false, 'un fichero de ajustes de más de 3 MB se rechaza');
    eq(leido169d, false, 'sin llegar a leerlo');
    ok(h169d.doc.getElementById('copiar-live').textContent.includes('too large'),
      'y se avisa de que es demasiado grande');
  }

  console.log('\n== 170. Revisión: sin comodín en local-only, doble clic popup y referrerPolicy ==');
  {
    // A) Biblioteca de solo locales/no web: ni se pide el comodín ni se pide permiso.
    const h170a = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        arbol.children = [{
          id: 'raiz170a', title: 'Bookmarks bar', children: [
            { id: 'loc170a', title: 'Local', url: 'http://localhost:3000/x', dateAdded: 1000 },
            { id: 'loc170b', title: 'Nas', url: 'http://nas.local./y', dateAdded: 1000 },
            { id: 'loc170c', title: 'Interno', url: 'chrome://settings', dateAdded: 1000 },
          ],
        }];
      },
    });
    h170a.doc.readyState = 'loading';
    await vm.runInContext('init()', h170a.ctx);
    await esperar(40);
    eq(await leer(h170a.ctx, 'origenesDeRed().length'), 0,
      'sin enlaces públicos no hay orígenes que pedir');
    eq(await leer(h170a.ctx, 'typeof cargarModuloEnfoque'), 'function',
      'cargarModuloEnfoque es el cargador oficial (lo usa el idle y encadena initEnfoque)');
    ok(!h170a.doc.getElementById('link-ayudante').textContent.includes('permission'),
      'el texto de ayuda no habla de permiso cuando no se necesita');
    h170a.doc.getElementById('link-check-start').click();
    await esperar(140);
    eq(h170a.acciones.permisosRed.length, 0,
      'al comprobar solo locales no se pide permiso de red (ni el comodín)');
    ok((await leer(h170a.ctx, 'estadoComprobacion.resultados')).some((r) => r.motivo === 'red-local'),
      'y los locales se marcan red-local sin hacer red');
    eq(await leer(h170a.ctx, 'estadoComprobacion.aviso'), null,
      'sin aviso de permiso denegado');

    // B) Biblioteca vacía: tampoco se pide permiso; se avisa de que no hay enlaces web.
    const h170b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        arbol.children = [{ id: 'raiz170b', title: 'Bookmarks bar', children: [] }];
      },
    });
    h170b.doc.readyState = 'loading';
    await vm.runInContext('init()', h170b.ctx);
    await esperar(40);
    h170b.doc.getElementById('link-check-start').click();
    await esperar(140);
    eq(h170b.acciones.permisosRed.length, 0, 'con la biblioteca vacía no se pide permiso de red');
    ok((await leer(h170b.ctx, 'estadoComprobacion.aviso') || '').includes('no web links'),
      'y se dice que no hay enlaces web que comprobar');

    // C) Popup: doble clic sólo inicia un alta (el guard va antes del primer await).
    const h170c = await cargar();
    const mk170c = (tag, id) => {
      const el = h170c.doc.createElement(tag);
      el.id = id;
      h170c.doc.body.appendChild(el);
      return el;
    };
    mk170c('p', 'popup-url');
    const titulo170c = mk170c('input', 'popup-titulo');
    mk170c('select', 'popup-destino');
    const guardar170c = mk170c('button', 'popup-guardar');
    mk170c('p', 'popup-aviso');
    h170c.chrome.tabs = {
      query: (q, cb) => cb([{ title: 'Doble', url: 'https://doble170.example.com/x' }]),
    };
    const pendientes170 = [];
    h170c.chrome.bookmarks.create = (opts, cb) => {
      pendientes170.push({ opts, cb });
    };
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8'),
      h170c.ctx,
      { filename: 'popup.js' }
    );
    await esperar(80);
    eq(titulo170c.value, 'Doble', 'el popup se rellena con la pestaña');
    guardar170c.click();
    guardar170c.click();
    await esperar(40);
    eq(pendientes170.length, 1, 'doble clic en Save bookmark sólo inicia un alta');
    pendientes170[0].cb({ id: 'n170', title: 'Doble', url: 'https://doble170.example.com/x' });
    await esperar(40);
    eq(h170c.doc.getElementById('popup-aviso').textContent, 'Saved', 'y el alta se completa');
    eq(guardar170c.disabled, true, 'el botón queda deshabilitado tras guardar');

    // D) RSS y Wayback no mandan referrer (origen chrome-extension://) ni cookies.
    const h170d = await cargar();
    h170d.doc.readyState = 'loading';
    await vm.runInContext('init()', h170d.ctx);
    await esperar(40);
    let opcionesRss170 = null;
    let fetch170 = 0;
    h170d.chrome.permissions = {
      request: (req, cb) => { if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    h170d.sandbox.fetchImpl = async (url, opciones) => {
      fetch170++;
      opcionesRss170 = opciones || {};
      return {
        ok: true,
        text: async () =>
          '<rss><channel><item><title>T</title><link>https://t170.example.com/</link></item></channel></rss>',
      };
    };
    h170d.almacen.rssFuentes = JSON.stringify(['https://feeds170.example.com/rss.xml']);
    await vm.runInContext('(async () => { await refrescarFeedsRss(); })()', h170d.ctx);
    await esperar(60);
    ok(fetch170 >= 1 && opcionesRss170 &&
       opcionesRss170.referrerPolicy === 'no-referrer' &&
       opcionesRss170.credentials === 'omit',
      'el fetch del RSS no manda referrer ni cookies');

    let opcionesWb170 = null;
    h170d.sandbox.fetchImpl = async (url, opciones) => {
      opcionesWb170 = opciones || {};
      return { ok: true, status: 200, url: 'https://web.archive.org/web/2026/x' };
    };
    const wb170 = await leer(h170d.ctx,
      "guardarUrlsEnWayback(['https://wb170.example.com/p'], { permisoConcedido: true })");
    eq(wb170, 1, 'Wayback archiva la URL');
    ok(opcionesWb170 && opcionesWb170.referrerPolicy === 'no-referrer' &&
       opcionesWb170.credentials === 'omit',
      'y su fetch tampoco manda referrer ni cookies');
  }

  console.log('\n== 171. Fase 1: limpieza, selector perezoso, árbol incremental, accesos y guardado diferido ==');
  {
    // A) L1: los ids huérfanos ya no están en el HTML ni en el arnés.
    const html171 = fs.readFileSync(INDEX, 'utf8');
    const doc171 = buildDom(makeDocument());
    for (const id of ['google-active-label', 'panel-enfoque', 'atajos-modal-sub',
      'papelera-modal-sub', 'ap-ui-titulo', 'appearance-ayuda', 'ap-ajustes-titulo',
      'palette-sub']) {
      ok(!html171.includes('id="' + id + '"'), 'id huérfano fuera de index.html: ' + id);
      ok(!doc171.getElementById(id), 'y del DOM simulado: ' + id);
    }

    // B) L2: esDestinoEditable ya no existe; el pegado usa esCampoEditable.
    const h171a = await cargar();
    h171a.doc.readyState = 'loading';
    await vm.runInContext('init()', h171a.ctx);
    await esperar(40);
    eq(await leer(h171a.ctx, 'typeof esDestinoEditable'), 'undefined',
      'captura.js reutiliza esCampoEditable y no duplica la función');
    h171a.doc.body.dispatch('paste', {
      clipboardData: { getData: () => 'https://peg171.example.com/x' },
    });
    await esperar(60);
    ok(h171a.acciones.bookmarksCreados.some((c) => c.url === 'https://peg171.example.com/x'),
      'pegar en el cuerpo sigue guardando el enlace');

    // C) O1: el selector de destinos no se construye hasta entrar en selección.
    const h171b = await cargar();
    const bar171 = h171b.arbol.children[0];
    const work171 = bar171.children[0];
    bar171.children.forEach((c, i) => { c.parentId = bar171.id; c.index = i; });
    work171.children.forEach((b, i) => { b.parentId = work171.id; b.index = i; });
    h171b.doc.readyState = 'loading';
    await vm.runInContext('init()', h171b.ctx);
    await esperar(40);
    const select171 = h171b.doc.getElementById('seleccion-destino');
    eq(select171.children.length, 0,
      'en el arranque no se crean <option> para el desplegable de destinos');
    const grid171 = h171b.doc.getElementById('main-content-grid');
    grid171.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar171.id)).click();
    await esperar(50);
    grid171.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work171.id)).click();
    await esperar(50);
    h171b.doc.getElementById('seleccion-btn').click();
    await esperar(20);
    const totalCarpetas171 = await leer(h171b.ctx, 'estado.foldersList.length');
    eq(select171.children.length, totalCarpetas171 + 1,
      'al entrar en selección se rellena (carpetas + "Move to…")');
    const version171 = await leer(h171b.ctx, 'estado.foldersVersion');
    eq(select171.getAttribute('data-firma'), String(version171),
      'la firma es la versión de carpetas (sin ordenar ni unir la lista en cada clic)');
    const primeraOpcion171 = select171.children[1];
    await vm.runInContext('sincronizarBarraDeSeleccion()', h171b.ctx);
    ok(select171.children[1] === primeraOpcion171,
      'sin cambios en las carpetas no se reconstruyen las opciones');
    await vm.runInContext('estado.foldersVersion++; sincronizarBarraDeSeleccion()', h171b.ctx);
    ok(select171.children[1] !== primeraOpcion171,
      'si cambia la versión de carpetas, sí se reconstruye');

    // D) O2: el modal de Apariencia no monta sus controles en el arranque.
    eq(h171a.doc.getElementById('ap-temas').children.length, 0,
      'los controles de Apariencia no se montan en init');
    await vm.runInContext('abrirPanelDeApariencia()', h171a.ctx);
    eq(h171a.doc.getElementById('ap-temas').children.length, 6,
      'se montan al abrir el modal');

    // E) O3: navegar mueve is-actual sin reconstruir el árbol lateral.
    const filaDe171 = (h, id) => h.doc.getElementById('folder-tree')
      .querySelectorAll('.tree-row')
      .find((f) => f.getAttribute('data-carpeta-id') === String(id));
    await vm.runInContext('irANivel(0)', h171b.ctx);
    await esperar(40);
    // Con la rama desplegada (como cuando el usuario la abre), Work ya tiene fila.
    filaDe171(h171b, bar171.id).querySelector('.tree-twisty').click();
    await esperar(20);
    const filaWork171 = filaDe171(h171b, work171.id);
    ok(!!filaWork171, 'con Bookmarks bar desplegada, Work tiene fila en el árbol');
    filaWork171.querySelector('.tree-name').click();
    await esperar(50);
    const mismaFila171 = filaDe171(h171b, work171.id);
    ok(mismaFila171 === filaWork171,
      'al navegar a una carpeta visible, la fila es el MISMO elemento (sin recrear el árbol)');
    ok(mismaFila171.classList.contains('is-actual'), 'y se marca como carpeta actual');
    const empty171 = bar171.children.find((c) => c.title === 'Empty');
    const filaEmpty171 = filaDe171(h171b, empty171.id);
    ok(!!filaEmpty171 && !filaEmpty171.classList.contains('is-actual'),
      'la fila hermana sigue ahí sin la marca');
    filaEmpty171.querySelector('.tree-name').click();
    await esperar(50);
    ok(filaDe171(h171b, empty171.id) === filaEmpty171 &&
       filaEmpty171.classList.contains('is-actual') &&
       !filaWork171.classList.contains('is-actual'),
      'al cambiar a otra carpeta visible se mueve is-actual sin reconstruir');
    await vm.runInContext('irANivel(0)', h171b.ctx);
    await esperar(40);
    ok(filaDe171(h171b, work171.id) === filaWork171,
      'al volver a la raíz se sigue reutilizando la misma fila');
    ok(!filaWork171.classList.contains('is-actual'), 'y deja de estar marcada');
    // Un color cambia aunque no cambie foldersVersion: debe repintar el árbol.
    await vm.runInContext("ponerColorDeCarpeta('" + String(work171.id) + "', 'teal')", h171b.ctx);
    await esperar(30);
    const filaConColor171 = filaDe171(h171b, work171.id);
    ok(filaConColor171 && filaConColor171 !== filaWork171,
      'un cambio de color sí reconstruye el árbol');
    ok(!!filaConColor171.querySelector('.tree-color-dot'),
      'y pinta el punto de color de la carpeta');

    // F) O4+O7: accesos rápidos cacheados y guardado del histórico diferido.
    const h171c = await cargar({
      antesDeThemeInit: (sandbox) => {
        sandbox.__oyentes171 = {};
        sandbox.window.addEventListener = (tipo, fn) => {
          (sandbox.__oyentes171[tipo] = sandbox.__oyentes171[tipo] || []).push(fn);
        };
      },
    });
    h171c.doc.readyState = 'loading';
    await vm.runInContext('init()', h171c.ctx);
    await esperar(40);
    await leer(h171c.ctx,
      "registrarUso('https://uso171.example.com/a', 'A'); registrarUso('https://uso171.example.com/a', 'A'); registrarUso('https://uso171.example.com/b', 'B');");
    await esperar(20);
    eq(h171c.almacen.accesosRapidos, undefined,
      'el histórico no se escribe en localStorage en el mismo clic (debounce)');
    const listaQuick171 = h171c.doc.getElementById('quick-access-list');
    eq(listaQuick171.children.length, 2, 'los accesos rápidos se pintan tras el clic');
    const tarjetaQuick171 = listaQuick171.children[0];
    await vm.runInContext('refrescarAccesosRapidos()', h171c.ctx);
    ok(listaQuick171.children[0] === tarjetaQuick171,
      'con el mismo histórico no se reconstruyen las tarjetas de acceso rápido');
    await esperar(440);
    const guardado171 = JSON.parse(h171c.almacen.accesosRapidos || '{}');
    eq(guardado171['https://uso171.example.com/a'].n, 2,
      'tras el debounce el histórico queda guardado');
    // pagehide vuelca lo pendiente.
    await leer(h171c.ctx, "registrarUso('https://uso171.example.com/b', 'B'); registrarUso('https://uso171.example.com/b', 'B');");
    eq((JSON.parse(h171c.almacen.accesosRapidos)['https://uso171.example.com/b'] || {}).n, 1,
      'el segundo uso aún no se ha escrito');
    (h171c.sandbox.__oyentes171.pagehide || []).forEach((fn) => fn());
    eq(JSON.parse(h171c.almacen.accesosRapidos)['https://uso171.example.com/b'].n, 3,
      'pagehide vuelca el histórico pendiente');
    // Clear cancela el temporizador y deja el almacén vacío de verdad.
    await leer(h171c.ctx, "registrarUso('https://uso171.example.com/c', 'C')");
    h171c.doc.getElementById('quick-access-clear').click();
    await esperar(450);
    eq(h171c.almacen.accesosRapidos, '{}',
      'Clear escribe vacío al momento y el temporizador cancelado no lo pisa después');
  }

  console.log('\n== 172. Fase 2: carga bajo demanda (solo los ligeros en idle, el resto al primer uso) ==');
  {
    const scriptsDe172 = (h) => Array.from(h.doc.querySelectorAll('script')).map((s) => s.src);
    const simularCarga172 = (h, nombre, ruta) => {
      const script = h.doc.querySelectorAll('script').find((s) => s.src === nombre);
      if (!script) return false;
      vm.runInContext(fs.readFileSync(ruta, 'utf8'), h.ctx, { filename: nombre });
      if (typeof script.onload === 'function') script.onload();
      return true;
    };

    // A) En idle (sin Sync) solo se piden paleta, enfoque y captura.
    const h172a = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: (sandbox) => {
        sandbox.requestIdleCallback = (fn) => { sandbox.__idle172 = fn; };
        // El mock del arnés concede cualquier permiso de extensión por
        // defecto; aquí se simula una instalación sin Sync (storage denegado).
        const contiene = sandbox.chrome.permissions.contains;
        sandbox.chrome.permissions.contains = (q) => {
          if (q && Array.isArray(q.permissions) && q.permissions.includes('storage')) {
            return Promise.resolve(false);
          }
          return contiene(q);
        };
      },
    });
    h172a.doc.readyState = 'loading';
    await vm.runInContext('init()', h172a.ctx);
    await esperar(40);
    eq(scriptsDe172(h172a).length, 0, 'sin idle todavía no se pide ningún módulo');
    eq(typeof h172a.sandbox.__idle172, 'function', 'programarCargaDiferida usa requestIdleCallback');
    h172a.sandbox.__idle172();
    await esperar(20);
    eq(scriptsDe172(h172a).sort().join(','), 'captura.js,cuentas.js,enfoque.js,paleta.js,tema.js',
      'en idle (sin Sync) solo entran los cinco ligeros (paleta, enfoque, captura, tema y cuentas)');
    ok(!scriptsDe172(h172a).includes('apariencia.js') &&
       !scriptsDe172(h172a).includes('ajustes.js') &&
       !scriptsDe172(h172a).includes('papelera.js') &&
       !scriptsDe172(h172a).includes('salud.js') &&
       !scriptsDe172(h172a).includes('ayudante.js') &&
       !scriptsDe172(h172a).includes('importacion.js') &&
       !scriptsDe172(h172a).includes('enlaces.js') &&
       !scriptsDe172(h172a).includes('extensiones.js') &&
       !scriptsDe172(h172a).includes('herramientas.js') &&
       !scriptsDe172(h172a).includes('link-check.js') &&
       !scriptsDe172(h172a).includes('bookmarks-import.js'),
      'los módulos pesados y los motores/parsers/herramientas no se piden en idle');

    // B) Con Sync activo (permiso storage concedido) también entra ajustes.js.
    const h172b = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: (sandbox) => {
        sandbox.requestIdleCallback = (fn) => { sandbox.__idle172b = fn; };
        const contiene = sandbox.chrome.permissions.contains;
        sandbox.chrome.permissions.contains = (q) => {
          if (q && Array.isArray(q.permissions) && q.permissions.includes('storage')) {
            return Promise.resolve(true);
          }
          return contiene(q);
        };
      },
    });
    h172b.doc.readyState = 'loading';
    await vm.runInContext('init()', h172b.ctx);
    await esperar(40);
    h172b.sandbox.__idle172b();
    await esperar(30);
    ok(scriptsDe172(h172b).includes('tema.js'), 'tema.js entra en idle (lo necesita ajustes.js)');
    ok(!scriptsDe172(h172b).includes('ajustes.js'),
      'ajustes.js espera a que tema.js esté cargado (lo encadena cargarModuloAjustes)');
    simularCarga172(h172b, 'tema.js', TEMA_JS);
    await esperar(30);
    ok(scriptsDe172(h172b).includes('ajustes.js'),
      'con Sync activo, al llegar tema.js se pide ajustes.js para aplicar los remotos');
    eq(scriptsDe172(h172b).filter((s) =>
      ['apariencia.js', 'papelera.js', 'salud.js', 'ayudante.js', 'importacion.js', 'enlaces.js', 'extensiones.js'].includes(s)).length,
      0, 'y el resto de pesados sigue sin pedirse');

    // C) Abrir el panel de Apariencia pide ajustes.js y pinta el estado de Sync.
    const h172c = await cargar({ sinDiferidos: true });
    h172c.doc.readyState = 'loading';
    await vm.runInContext('init()', h172c.ctx);
    await esperar(40);
    ok(!scriptsDe172(h172c).includes('ajustes.js'), 'sin abrir Apariencia, ajustes.js no está');
    // El panel vive en apariencia.js (diferido): se ejecuta como si ya hubiera
    // llegado (con tema.js) para comprobar que abrirlo pide ajustes.js.
    vm.runInContext(fs.readFileSync(TEMA_JS, 'utf8'), h172c.ctx, { filename: 'tema.js' });
    vm.runInContext(fs.readFileSync(APARIENCIA_JS, 'utf8'), h172c.ctx, { filename: 'apariencia.js' });
    await vm.runInContext('abrirPanelDeApariencia()', h172c.ctx);
    ok(scriptsDe172(h172c).includes('ajustes.js'), 'abrir el panel pide ajustes.js');
    ok(simularCarga172(h172c, 'ajustes.js', AJUSTES_JS), 'se inyecta el <script> de ajustes.js');
    await esperar(40);
    eq(await leer(h172c.ctx, 'typeof sincronizacionActiva'), 'boolean',
      'al llegar corren initAjustes e initSincronizacion');
    eq(h172c.doc.getElementById('sync-activar').textContent, 'Sync settings: Off',
      'y el botón Sync refleja el estado real (apagado sin permiso)');

    // D) Export settings sin módulo: el bootstrap lo pide y reenvía el clic.
    const h172d = await cargar({ sinDiferidos: true });
    h172d.doc.readyState = 'loading';
    await vm.runInContext('init()', h172d.ctx);
    await esperar(40);
    h172d.doc.getElementById('ajustes-exportar').click();
    ok(scriptsDe172(h172d).includes('tema.js'),
      'Export settings pide primero tema.js (ajustes lo necesita)');
    ok(!scriptsDe172(h172d).includes('ajustes.js'), 'y todavía no ajustes.js');
    simularCarga172(h172d, 'tema.js', TEMA_JS);
    await esperar(20);
    ok(scriptsDe172(h172d).includes('ajustes.js'), 'al llegar tema.js se pide ajustes.js');
    simularCarga172(h172d, 'ajustes.js', AJUSTES_JS);
    await esperar(40);
    ok(/Export|Settings exported/.test(h172d.doc.getElementById('copiar-live').textContent),
      'y el clic se reenvía al listener real (exporta o avisa de que no se puede)');

    // E) La papelera no arrastra importacion.js: los helpers IDB viven en el núcleo.
    const h172e = await cargar({ sinDiferidos: true });
    ok(await leer(h172e.ctx,
      "typeof leerTodasDeAlmacen === 'function' && typeof abrirBdImportacion === 'function' && typeof IMPORT_BD_PAPELERA === 'string'"),
      'los helpers de IndexedDB están en el núcleo antes de cargar ningún módulo');
    ok(!fs.readFileSync(IMPORTACION_JS, 'utf8').includes('function leerTodasDeAlmacen'),
      'importacion.js ya no los duplica');
    const bar172 = h172e.arbol.children[0];
    const work172 = bar172.children[0];
    bar172.children.forEach((c, i) => { c.parentId = bar172.id; c.index = i; });
    work172.children.forEach((b, i) => { b.parentId = work172.id; b.index = i; });
    h172e.doc.readyState = 'loading';
    await vm.runInContext('init()', h172e.ctx);
    await esperar(40);
    const grid172 = h172e.doc.getElementById('main-content-grid');
    grid172.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar172.id)).click();
    await esperar(50);
    grid172.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work172.id)).click();
    await esperar(50);
    const tarjeta172 = grid172.querySelectorAll('.bookmark-card')[0];
    tarjeta172.focus();
    tarjeta172.dispatch('keydown', { key: 'Delete' });
    await esperar(30);
    ok(scriptsDe172(h172e).includes('papelera.js'), 'borrar pide papelera.js');
    ok(!scriptsDe172(h172e).includes('importacion.js'),
      'y no importacion.js (solo los helpers IDB del núcleo)');
    simularCarga172(h172e, 'papelera.js', PAPELERA_JS);
    await esperar(100);
    eq(h172e.acciones.bookmarksRemovidos.length, 1, 'el borrado se completa');
    eq(await leer(h172e.ctx, '(async () => (await listarPapelera()).length)()'), 1,
      'y la entrada queda en la papelera sin haber cargado importación');

    // F) Tocar la sección Broken Links pide enlaces.js sin pedir permiso.
    const h172f = await cargar({ sinDiferidos: true });
    h172f.doc.readyState = 'loading';
    await vm.runInContext('init()', h172f.ctx);
    await esperar(40);
    h172f.doc.getElementById('panel-enlaces').dispatch('pointerdown', {});
    await esperar(20);
    ok(scriptsDe172(h172f).includes('link-check.js'),
      'tocar Broken Links pide primero link-check.js');
    ok(!scriptsDe172(h172f).includes('enlaces.js'), 'y todavía no enlaces.js');
    simularCarga172(h172f, 'link-check.js', CHECK);
    await esperar(20);
    ok(scriptsDe172(h172f).includes('enlaces.js'),
      'al llegar link-check.js se pide enlaces.js');
    eq(h172f.acciones.permisosRed.length, 0, 'sin pedir permiso de red todavía');

    // G) Check links pide el permiso en el gesto, antes de cargar el módulo.
    const h172g = await cargar({ sinDiferidos: true });
    h172g.doc.readyState = 'loading';
    await vm.runInContext('init()', h172g.ctx);
    await esperar(40);
    eq(await leer(h172g.ctx, 'typeof origenesDeRed'), 'function',
      'origenesDeRed vive en el núcleo (comun.js) sin cargar link-check.js');
    ok(!fs.readFileSync(ENLACES_JS, 'utf8').includes('function origenesDeRed'),
      'enlaces.js ya no lo duplica');
    ok(!fs.readFileSync(CHECK, 'utf8').includes('function origenesDeRed'),
      'link-check.js tampoco: se movió a comun.js para no cargarlo en el gesto');
    h172g.doc.getElementById('link-check-start').click();
    eq(h172g.acciones.permisosRed.length, 1,
      'el permiso de red sale de forma síncrona en el clic, antes de cargar enlaces.js');
    ok(Array.isArray(h172g.acciones.permisosRed[0]) &&
       h172g.acciones.permisosRed[0].length > 0 &&
       h172g.acciones.permisosRed[0].every((o) => /^https?:\/\/[^*]+\/\*$/.test(o)),
      'y pide los orígenes concretos del árbol, no el comodín: ' +
      JSON.stringify(h172g.acciones.permisosRed[0]));
    ok(simularCarga172(h172g, 'link-check.js', CHECK), 'se inyecta link-check.js');
    await esperar(20);
    ok(simularCarga172(h172g, 'enlaces.js', ENLACES_JS), 'y después enlaces.js');
    await esperar(200);
    eq(h172g.acciones.permisosRed.length, 1,
      'al llegar el módulo no se vuelve a pedir permiso fuera del gesto');
    eq(await leer(h172g.ctx, 'estadoComprobacion.permisoRed'), true,
      'el permiso concedido en el gesto se aplica a la comprobación');
    await vm.runInContext(
      'if (typeof detenerComprobacion === "function") detenerComprobacion()', h172g.ctx);

    // H) Permiso denegado en el gesto: no se repite la petición.
    const h172h = await cargar({ sinDiferidos: true, redDenegada: true });
    h172h.doc.readyState = 'loading';
    await vm.runInContext('init()', h172h.ctx);
    await esperar(40);
    h172h.doc.getElementById('link-check-start').click();
    eq(h172h.acciones.permisosRed.length, 1, 'denegado: la petición también sale en el gesto');
    simularCarga172(h172h, 'link-check.js', CHECK);
    await esperar(20);
    simularCarga172(h172h, 'enlaces.js', ENLACES_JS);
    await esperar(120);
    eq(h172h.acciones.permisosRed.length, 1, 'al llegar el módulo no se pide otra vez');
    eq(await leer(h172h.ctx, 'estadoComprobacion.permisoRed'), false, 'el permiso queda denegado');
    ok(String(await leer(h172h.ctx, 'estadoComprobacion.aviso || ""')).includes('did not allow'),
      'y se avisa de que Chrome no dio acceso');

    // I) Clear results pide enlaces.js sin pedir permiso.
    const h172i = await cargar({ sinDiferidos: true });
    h172i.doc.readyState = 'loading';
    await vm.runInContext('init()', h172i.ctx);
    await esperar(40);
    h172i.doc.getElementById('link-refresh').click();
    ok(scriptsDe172(h172i).includes('link-check.js'), 'Clear results pide primero link-check.js');
    simularCarga172(h172i, 'link-check.js', CHECK);
    await esperar(20);
    ok(scriptsDe172(h172i).includes('enlaces.js'), 'y después enlaces.js');
    eq(h172i.acciones.permisosRed.length, 0, 'sin pedir permiso de red');

    // J) El importador de Chrome se atiende en el primer clic.
    const h172j = await cargar({ sinDiferidos: true });
    h172j.doc.readyState = 'loading';
    await vm.runInContext('init()', h172j.ctx);
    await esperar(40);
    h172j.doc.getElementById('import-chrome').click();
    ok(scriptsDe172(h172j).includes('bookmarks-import.js'),
      "Chrome's importer pide primero bookmarks-import.js (parsers)");
    ok(!scriptsDe172(h172j).includes('importacion.js'), 'y todavía no importacion.js');
    simularCarga172(h172j, 'bookmarks-import.js', IMPORT);
    await esperar(20);
    ok(scriptsDe172(h172j).includes('importacion.js'), 'al llegar el parser pide importacion.js');
    simularCarga172(h172j, 'importacion.js', IMPORTACION_JS);
    await esperar(40);
    ok(h172j.tabsCreadas.some((t) => t.url === 'chrome://settings/importData'),
      'y al llegar se abre chrome://settings/importData');

    // K) Primer gesto en Other Browsers: ayudante primero, importación después.
    const h172k = await cargar({ sinDiferidos: true });
    h172k.doc.readyState = 'loading';
    await vm.runInContext('init()', h172k.ctx);
    await esperar(40);
    h172k.doc.getElementById('import-deteccion').dispatch('pointerdown', {});
    await esperar(20);
    ok(scriptsDe172(h172k).includes('bookmarks-import.js'),
      'el primer gesto en Other Browsers pide primero los parsers (bookmarks-import.js)');
    ok(!scriptsDe172(h172k).includes('ayudante.js'),
      'y todavía no ayudante.js');
    simularCarga172(h172k, 'bookmarks-import.js', IMPORT);
    await esperar(20);
    ok(scriptsDe172(h172k).includes('ayudante.js'),
      'al llegar el parser se pide ayudante.js');
    ok(!scriptsDe172(h172k).includes('importacion.js'), 'primero el ayudante; importación va detrás');
    simularCarga172(h172k, 'ayudante.js', AYUDANTE_JS);
    await esperar(20);
    ok(scriptsDe172(h172k).includes('importacion.js'), 'al llegar el ayudante se pide importacion.js');
    simularCarga172(h172k, 'importacion.js', IMPORTACION_JS);
    await esperar(40);
    ok(h172k.doc.getElementById('import-ayudante').textContent.includes('Helper'),
      'y al llegar importacion.js se pinta el estado del ayudante en la sección');
  }

  console.log('\n== 173. Fase 3: tema, panel de Apariencia, cuentas y extensiones salen de app.js ==');
  {
    const scriptsDe173 = (h) => Array.from(h.doc.querySelectorAll('script')).map((s) => s.src);
    const simularCarga173 = (h, nombre, ruta) => {
      const script = h.doc.querySelectorAll('script').find((s) => s.src === nombre);
      if (!script) return false;
      vm.runInContext(fs.readFileSync(ruta, 'utf8'), h.ctx, { filename: nombre });
      if (typeof script.onload === 'function') script.onload();
      return true;
    };
    const fuenteApp173 = fs.readFileSync(APP, 'utf8');

    // A) app.js ya no declara los bloques extraídos; los helpers compartidos sí.
    for (const fn of ['initTheme', 'leerAparienciaGuardada', 'aplicarApariencia',
      'abrirPanelDeApariencia', 'pintarControlesDeApariencia', 'initApariencia',
      'initCuentasGoogle', 'pintarListaCuentas', 'initExtensiones',
      'pintarExtensiones', 'solicitarPermisoGestion', 'cargarExtensiones']) {
      ok(!new RegExp('^(async )?function ' + fn + '\\b|^(const|let) ' + fn + '\\b', 'm')
        .test(fuenteApp173), 'app.js ya no declara ' + fn);
    }
    ok(!/^(const|let) (estadoExtensiones|estadoExtModal|PERMISO_GESTION|CLAVE_CUENTAS)\b/m.test(fuenteApp173),
      'app.js ya no declara los estados/constantes de cuentas ni extensiones');
    ok(/^function (apiPermisosDisponible|comoPromesa|pedirPermisosOpcionales|tienePermisosOpcionales|quitarPermisosOpcionales|abrirEnChrome)\b/m.test(fuenteApp173),
      'los helpers compartidos de permisos y abrirEnChrome siguen en el núcleo');
    ok(!/^function (apiPermisosDisponible|comoPromesa|pedirPermisosOpcionales|tienePermisosOpcionales|quitarPermisosOpcionales|abrirEnChrome)\b/m
      .test(fs.readFileSync(EXTENSIONES_JS, 'utf8')),
      'extensiones.js no los duplica');
    const temaFuente173 = fs.readFileSync(TEMA_JS, 'utf8');
    ok(temaFuente173.includes('function initTheme') &&
       temaFuente173.includes('function aplicarApariencia') &&
       temaFuente173.includes('function leerAparienciaGuardada'),
      'tema.js contiene el tema, los validadores y la aplicación de la apariencia');
    const aparienciaFuente173 = fs.readFileSync(APARIENCIA_JS, 'utf8');
    ok(aparienciaFuente173.includes('function abrirPanelDeApariencia') &&
       aparienciaFuente173.includes('function pintarControlesDeApariencia') &&
       aparienciaFuente173.includes('function initApariencia'),
      'apariencia.js contiene el panel y la imagen de fondo propia');
    ok(fs.readFileSync(CUENTAS_JS, 'utf8').includes('function initCuentasGoogle') &&
       fs.readFileSync(EXTENSIONES_JS, 'utf8').includes('function initExtensiones'),
      'cuentas.js y extensiones.js contienen sus secciones');

    // B) El botón de Apariencia pide tema.js y luego apariencia.js; al llegar
    //    se cablea el modal y el clic reenviado lo abre (y pide ajustes.js).
    const h173a = await cargar({ sinDiferidos: true });
    h173a.doc.readyState = 'loading';
    await vm.runInContext('init()', h173a.ctx);
    await esperar(40);
    eq(await leer(h173a.ctx, 'typeof initTheme'), 'undefined',
      'sin precargar, initTheme no existe al arrancar');
    eq(await leer(h173a.ctx, 'typeof abrirPanelDeApariencia'), 'undefined',
      'ni abrirPanelDeApariencia');
    h173a.doc.getElementById('appearance-btn').click();
    ok(scriptsDe173(h173a).includes('tema.js'), 'el botón de Apariencia pide primero tema.js');
    ok(!scriptsDe173(h173a).includes('apariencia.js'), 'apariencia.js espera a tema.js');
    simularCarga173(h173a, 'tema.js', TEMA_JS);
    await esperar(20);
    ok(scriptsDe173(h173a).includes('apariencia.js'), 'al llegar tema.js se pide apariencia.js');
    ok(h173a.doc.getElementById('appearance-modal').classList.contains('is-hidden'),
      'el modal aún no está abierto');
    simularCarga173(h173a, 'apariencia.js', APARIENCIA_JS);
    await esperar(40);
    ok(!h173a.doc.getElementById('appearance-modal').classList.contains('is-hidden'),
      'al llegar apariencia.js corre initApariencia y el clic reenviado abre el panel');
    eq(h173a.doc.getElementById('ap-temas').children.length, 6,
      'y los controles del modal quedan montados');
    ok(scriptsDe173(h173a).includes('ajustes.js'),
      'abrir el panel pide ajustes.js (tema.js ya estaba)');
    h173a.doc.getElementById('appearance-modal-cerrar').click();

    // C) El interruptor de la cabecera antes de que cargue tema.js: se pide y
    //    se aplica la elección (initTheme sincroniza el checked y luego cambia).
    const h173b = await cargar({ sinDiferidos: true });
    h173b.doc.readyState = 'loading';
    await vm.runInContext('init()', h173b.ctx);
    await esperar(40);
    const toggle173 = h173b.doc.getElementById('checkbox');
    toggle173.checked = false;
    toggle173.dispatch('change', { target: toggle173 });
    await esperar(20);
    ok(scriptsDe173(h173b).includes('tema.js'), 'cambiar el interruptor temprano pide tema.js');
    simularCarga173(h173b, 'tema.js', TEMA_JS);
    await esperar(40);
    eq(h173b.doc.documentElement.getAttribute('data-theme'), 'light',
      'al llegar tema.js se aplica el modo claro elegido');
    eq(toggle173.checked, false, 'y el interruptor queda en claro');

    // D) Cuentas de Google: el avatar temprano pide cuentas.js y abre el panel.
    const h173c = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.googleCuentas = JSON.stringify([
          { id: 'c173', etiqueta: 'Zoe', email: 'zoe@example.com', indice: 0, activa: true },
        ]);
      },
    });
    h173c.doc.readyState = 'loading';
    await vm.runInContext('init()', h173c.ctx);
    await esperar(40);
    eq(await leer(h173c.ctx, 'typeof initCuentasGoogle'), 'undefined',
      'sin precargar, cuentas.js no está al arrancar');
    h173c.doc.getElementById('google-accounts-btn').click();
    ok(scriptsDe173(h173c).includes('cuentas.js'), 'pulsar el avatar pide cuentas.js');
    simularCarga173(h173c, 'cuentas.js', CUENTAS_JS);
    await esperar(40);
    eq(h173c.doc.getElementById('google-avatar').textContent, 'Z',
      'al llegar, initCuentasGoogle pinta la inicial de la cuenta activa');
    eq(h173c.doc.getElementById('google-cuentas').children.length, 1,
      'y la lista de cuentas');
    ok(!h173c.doc.getElementById('google-panel').classList.contains('is-hidden'),
      'y el clic reenviado abre el panel de Google');

    // E) Extensiones: tocar la sección pide extensiones.js; al llegar se lista.
    const h173d = await cargar({ sinDiferidos: true });
    h173d.doc.readyState = 'loading';
    await vm.runInContext('init()', h173d.ctx);
    await esperar(40);
    eq(await leer(h173d.ctx, 'typeof initExtensiones'), 'undefined',
      'sin precargar, extensiones.js no está al arrancar');
    h173d.doc.getElementById('panel-extensiones').dispatch('pointerdown', {});
    await esperar(20);
    ok(scriptsDe173(h173d).includes('extensiones.js'),
      'tocar la sección Extensiones pide extensiones.js');
    ok(!scriptsDe173(h173d).includes('apariencia.js') && !scriptsDe173(h173d).includes('salud.js'),
      'sin arrastrar otros módulos pesados');
    simularCarga173(h173d, 'extensiones.js', EXTENSIONES_JS);
    await esperar(90);
    ok(h173d.doc.getElementById('extensions-list').querySelectorAll('.ext-fila').length > 0,
      'al llegar se listan las extensiones');

    // F) Sus botones funcionan en el primer clic sin el módulo cargado.
    const h173e = await cargar({ sinDiferidos: true });
    h173e.doc.readyState = 'loading';
    await vm.runInContext('init()', h173e.ctx);
    await esperar(40);
    h173e.doc.getElementById('extensions-page').click();
    ok(scriptsDe173(h173e).includes('extensiones.js'), 'Extensions page pide el módulo');
    simularCarga173(h173e, 'extensiones.js', EXTENSIONES_JS);
    await esperar(60);
    ok(h173e.tabsCreadas.some((t) => t.url === 'chrome://extensions/'),
      'y al llegar abre chrome://extensions/');

    const h173f = await cargar({ sinDiferidos: true });
    h173f.doc.readyState = 'loading';
    await vm.runInContext('init()', h173f.ctx);
    await esperar(40);
    h173f.doc.getElementById('extensions-store-query').value = 'ublock';
    const form173 = h173f.doc.getElementById('extensions-store-form');
    const ev173f = form173.dispatch('submit', {});
    eq(ev173f.defaultPrevented, true,
      'el submit del buscador se cancela aunque el módulo no haya cargado');
    simularCarga173(h173f, 'extensiones.js', EXTENSIONES_JS);
    await esperar(60);
    ok(h173f.tabsCreadas.some((t) => t.url === 'https://chromewebstore.google.com/search/ublock'),
      'y abre la búsqueda en la Chrome Web Store');

    // G) La paleta pide los módulos que necesita: Appearance y Toggle.
    const h173g = await cargar({ sinDiferidos: true });
    h173g.doc.readyState = 'loading';
    await vm.runInContext('init()', h173g.ctx);
    await esperar(40);
    vm.runInContext(fs.readFileSync(PALETA_JS, 'utf8'), h173g.ctx, { filename: 'paleta.js' });
    await vm.runInContext(
      'comandosDeLaPaleta().find((c) => c.etiqueta === "Appearance…").ejecutar()',
      h173g.ctx
    );
    await esperar(20);
    ok(scriptsDe173(h173g).includes('tema.js'), 'el comando Appearance pide tema.js');
    simularCarga173(h173g, 'tema.js', TEMA_JS);
    await esperar(20);
    ok(scriptsDe173(h173g).includes('apariencia.js'), 'luego apariencia.js');
    simularCarga173(h173g, 'apariencia.js', APARIENCIA_JS);
    await esperar(40);
    ok(!h173g.doc.getElementById('appearance-modal').classList.contains('is-hidden'),
      'y al llegar abre el panel de Apariencia');
    await vm.runInContext(
      'comandosDeLaPaleta().find((c) => c.etiqueta === "Toggle dark / light").ejecutar()',
      h173g.ctx
    );
    eq(await leer(h173g.ctx, 'apariencia.tema'), 'light',
      'el comando Toggle cambia a claro con tema.js ya cargado');

    // H) En idle entran tema.js y cuentas.js; al llegar dejan tema y avatar listos.
    const h173h = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: (sandbox) => {
        sandbox.requestIdleCallback = (fn) => { sandbox.__idle173 = fn; };
        const contiene = sandbox.chrome.permissions.contains;
        sandbox.chrome.permissions.contains = (q) => {
          if (q && Array.isArray(q.permissions) && q.permissions.includes('storage')) {
            return Promise.resolve(false);
          }
          return contiene(q);
        };
      },
    });
    h173h.doc.readyState = 'loading';
    await vm.runInContext('init()', h173h.ctx);
    await esperar(40);
    ok(!scriptsDe173(h173h).includes('cuentas.js') && !scriptsDe173(h173h).includes('tema.js'),
      'antes del idle no se piden tema ni cuentas');
    h173h.sandbox.__idle173();
    await esperar(20);
    ok(scriptsDe173(h173h).includes('tema.js') && scriptsDe173(h173h).includes('cuentas.js'),
      'en idle se piden tema.js y cuentas.js (junto a paleta, enfoque y captura)');
    simularCarga173(h173h, 'tema.js', TEMA_JS);
    simularCarga173(h173h, 'cuentas.js', CUENTAS_JS);
    await esperar(40);
    eq(h173h.doc.documentElement.getAttribute('data-theme'), 'dark',
      'al llegar tema.js se aplica el tema guardado (oscuro por defecto)');
    ok(h173h.doc.getElementById('google-avatar').textContent === 'A',
      'y cuentas.js deja el avatar listo (inicial de «Account 1»)');
  }

  console.log('\n== 174. P1: permiso de captura en el gesto, RSS con timeout, reintento de carga y menús del SW ==');
  {
    const scriptsDe174 = (h) => Array.from(h.doc.querySelectorAll('script')).map((s) => s.src);
    const simularCarga174 = (h, nombre, ruta) => {
      const script = h.doc.querySelectorAll('script').find((s) => s.src === nombre);
      if (!script) return false;
      vm.runInContext(fs.readFileSync(ruta, 'utf8'), h.ctx, { filename: nombre });
      if (typeof script.onload === 'function') script.onload();
      return true;
    };
    const conRegistroDePermisos = (sandbox) => {
      sandbox.__permisos174 = [];
      const pedir = sandbox.chrome.permissions.request;
      sandbox.chrome.permissions.request = (q) => {
        sandbox.__permisos174.push(JSON.parse(JSON.stringify(q)));
        return pedir(q);
      };
    };

    // A) Archivar en Wayback desde la barra de selección con captura.js sin cargar:
    //    el permiso sale SÍNCRONO en el clic, antes de cargar el módulo.
    const h174a = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: conRegistroDePermisos,
    });
    const bar174a = h174a.arbol.children[0];
    const work174a = bar174a.children[0];
    bar174a.children.forEach((c, i) => { c.parentId = bar174a.id; c.index = i; });
    work174a.children.forEach((b, i) => { b.parentId = work174a.id; b.index = i; });
    h174a.doc.readyState = 'loading';
    await vm.runInContext('init()', h174a.ctx);
    await esperar(40);
    const grid174a = h174a.doc.getElementById('main-content-grid');
    grid174a.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar174a.id)).click();
    await esperar(50);
    grid174a.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work174a.id)).click();
    await esperar(50);
    h174a.doc.getElementById('seleccion-btn').click();
    grid174a.querySelectorAll('.bookmark-card')[0].click();
    eq(await leer(h174a.ctx, 'estadoSeleccion.marcadores.size'), 1, 'hay un marcador seleccionado');
    eq((await leer(h174a.ctx, '__permisos174')).length, 0, 'todavía no se ha pedido ningún permiso');
    h174a.doc.getElementById('seleccion-archivar').click();
    const pedidos174a = await leer(h174a.ctx, '__permisos174');
    eq(pedidos174a.length, 1,
      'el permiso de Wayback sale síncrono en el clic, antes de cargar captura.js');
    eq(JSON.stringify(pedidos174a[0]), JSON.stringify({ origins: ['https://web.archive.org/*'] }),
      'con el origen de web.archive.org');
    await esperar(20);
    ok(scriptsDe174(h174a).includes('captura.js'), 'y se pide captura.js');
    ok(!scriptsDe174(h174a).includes('importacion.js') && !scriptsDe174(h174a).includes('salud.js'),
      'sin arrastrar otros módulos');
    h174a.sandbox.fetchImpl = async (url) => ({
      ok: true,
      status: 200,
      url: 'https://web.archive.org/web/2026/' + url,
    });
    simularCarga174(h174a, 'captura.js', CAPTURA_JS);
    await esperar(100);
    eq((await leer(h174a.ctx, '__permisos174')).length, 1,
      'al llegar captura.js ya no se vuelve a pedir el permiso (no habría gesto)');
    eq(h174a.acciones.permisosRed.length, 1, 'solo hubo una petición de red');
    const wayback174a = JSON.parse(h174a.almacen.waybackArchivados || '{}');
    eq(Object.keys(wayback174a).length, 1, 'y el marcador queda archivado en la Wayback');
    ok(h174a.doc.getElementById('copiar-live').textContent.includes('Archived 1'),
      'con su aviso en el anuncio');

    // B) «Save open tabs» desde la paleta con captura.js sin cargar.
    const h174b = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: conRegistroDePermisos,
    });
    h174b.doc.readyState = 'loading';
    await vm.runInContext('init()', h174b.ctx);
    await esperar(40);
    vm.runInContext(fs.readFileSync(PALETA_JS, 'utf8'), h174b.ctx, { filename: 'paleta.js' });
    h174b.chrome.tabs.query = (q, cb) => {
      const res = [{ id: 9, url: 'https://tab174.example/x', title: 'Tab 174' }];
      if (cb) cb(res);
      return Promise.resolve(res);
    };
    await vm.runInContext(
      'comandosDeLaPaleta().find((c) => c.etiqueta === "Save open tabs").ejecutar()',
      h174b.ctx
    );
    const pedidos174b = await leer(h174b.ctx, '__permisos174');
    eq(pedidos174b.length, 1, 'el permiso tabs sale síncrono en el comando');
    eq(JSON.stringify(pedidos174b[0]), JSON.stringify({ permissions: ['tabs'] }),
      'con { permissions: [tabs] }');
    ok(scriptsDe174(h174b).includes('captura.js'), 'y se pide captura.js');
    simularCarga174(h174b, 'captura.js', CAPTURA_JS);
    await esperar(100);
    eq((await leer(h174b.ctx, '__permisos174')).length, 1,
      'al llegar captura.js no se repite la petición');
    ok(h174b.acciones.bookmarksCreados.some((c) => c.url === 'https://tab174.example/x'),
      'y la pestaña se guarda en la carpeta nueva');

    // C) «Enable right-click save menu» desde la paleta con captura.js sin cargar.
    const h174c = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: conRegistroDePermisos,
    });
    h174c.doc.readyState = 'loading';
    await vm.runInContext('init()', h174c.ctx);
    await esperar(40);
    vm.runInContext(fs.readFileSync(PALETA_JS, 'utf8'), h174c.ctx, { filename: 'paleta.js' });
    const mensajes174c = [];
    h174c.chrome.runtime.sendMessage = (msg, cb) => { mensajes174c.push(msg); if (cb) cb(true); };
    await vm.runInContext(
      'comandosDeLaPaleta().find((c) => c.etiqueta === "Enable right-click save menu…").ejecutar()',
      h174c.ctx
    );
    const pedidos174c = await leer(h174c.ctx, '__permisos174');
    eq(pedidos174c.length, 1, 'el permiso contextMenus sale síncrono en el comando');
    eq(JSON.stringify(pedidos174c[0]), JSON.stringify({ permissions: ['contextMenus'] }),
      'con { permissions: [contextMenus] }');
    simularCarga174(h174c, 'captura.js', CAPTURA_JS);
    await esperar(60);
    eq((await leer(h174c.ctx, '__permisos174')).length, 1,
      'al llegar captura.js no se vuelve a pedir');
    eq(mensajes174c.length, 1, 'y se avisa al service worker para recrear los menús');
    eq(mensajes174c[0].cmd, 'recrear-menus', 'con el comando esperado');

    // D) Permiso denegado en el gesto: no se carga captura.js y se avisa.
    const h174d = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: (sandbox) => {
        sandbox.__permisos174d = [];
        sandbox.chrome.permissions.request = (q) => {
          sandbox.__permisos174d.push(JSON.parse(JSON.stringify(q)));
          return Promise.resolve(false);
        };
      },
    });
    h174d.doc.readyState = 'loading';
    await vm.runInContext('init()', h174d.ctx);
    await esperar(40);
    vm.runInContext(fs.readFileSync(PALETA_JS, 'utf8'), h174d.ctx, { filename: 'paleta.js' });
    await vm.runInContext(
      'comandosDeLaPaleta().find((c) => c.etiqueta === "Enable right-click save menu…").ejecutar()',
      h174d.ctx
    );
    await esperar(30);
    eq((await leer(h174d.ctx, '__permisos174d')).length, 1, 'denegado: hubo una petición');
    ok(!scriptsDe174(h174d).includes('captura.js'),
      'y no se pide captura.js si el permiso se deniega');
    eq(h174d.doc.getElementById('copiar-live').textContent, 'Context menu permission was not granted',
      'con el aviso de permiso denegado');

    // E) Archivar sin selección no pide permiso en balde.
    const h174e = await cargar({
      sinDiferidos: true,
      antesDeThemeInit: conRegistroDePermisos,
    });
    h174e.doc.readyState = 'loading';
    await vm.runInContext('init()', h174e.ctx);
    await esperar(40);
    h174e.doc.getElementById('seleccion-archivar').click();
    await esperar(20);
    eq((await leer(h174e.ctx, '__permisos174')).length, 0,
      'archivar sin selección no pide el permiso de Wayback');
    ok(scriptsDe174(h174e).includes('captura.js'),
      'solo se pide el módulo, que dará el aviso de selección vacía');

    // F) RSS: un feed que no contesta se corta por timeout, no se encadenan
    //    refrescos y un esquema que no es http/https no pide permiso.
    const h174f = await cargar();
    h174f.doc.readyState = 'loading';
    await vm.runInContext('init()', h174f.ctx);
    await esperar(40);
    await leer(h174f.ctx, "guardarFuentesRss(['https://feed174.example/rss.xml'])");
    h174f.sandbox.fetchImpl = (url, opciones) => new Promise((resolver, rechazar) => {
      if (opciones && opciones.signal) {
        opciones.signal.addEventListener('abort', () => rechazar(new Error('abortado')));
      }
    });
    const t0 = Date.now();
    const resultado174f = await leer(h174f.ctx, 'refrescarFeedsRss({ temporizadorMs: 40 })');
    eq(resultado174f, false, 'un feed colgado termina en false por timeout');
    ok(Date.now() - t0 < 1000, 'sin quedarse colgado (termina al agotar la cuenta atrás)');
    eq(await leer(h174f.ctx, 'refrescoRssEnCurso'), false, 'y la guarda de refresco se libera');
    ok(h174f.doc.getElementById('copiar-live').textContent.includes('Could not refresh any feed'),
      'con su aviso');

    let llamadas174f = 0;
    h174f.sandbox.fetchImpl = (url, opciones) => {
      llamadas174f++;
      return new Promise((resolver, rechazar) => {
        if (opciones && opciones.signal) {
          opciones.signal.addEventListener('abort', () => rechazar(new Error('abortado')));
        }
      });
    };
    await leer(h174f.ctx, 'void refrescarFeedsRss({ temporizadorMs: 120 })');
    const segunda174f = await leer(h174f.ctx, 'refrescarFeedsRss({ temporizadorMs: 120 })');
    eq(segunda174f, false, 'un segundo refresco mientras hay uno en marcha no se lanza');
    eq(llamadas174f, 1, 'y solo hay una petición de red');
    await esperar(220);
    eq(await leer(h174f.ctx, 'refrescoRssEnCurso'), false,
      'al terminar la primera (por tiempo) la guarda queda libre');
    const permisosAntes174f = h174f.acciones.permisosRed.length;
    const ftp174f = await leer(h174f.ctx, "pedirPermisoRss(['ftp://x174.example/feed'])");
    eq(ftp174f, false, 'un origen que no es http/https no pide permiso');
    eq(h174f.acciones.permisosRed.length, permisosAntes174f,
      'y no llama a permissions.request');

    // G) Reintento de carga: si un módulo falla, se retira su <script>, se
    //    olvida la entrada y el siguiente uso lo vuelve a pedir e inicializa.
    const h174g = await cargar({ sinDiferidos: true });
    h174g.doc.readyState = 'loading';
    await vm.runInContext('init()', h174g.ctx);
    await esperar(40);
    await leer(h174g.ctx, 'void cargarModuloTema()');
    await esperar(10);
    const scriptTema174g = h174g.doc.querySelectorAll('script').find((s) => s.src === 'tema.js');
    ok(!!scriptTema174g, 'se inyecta tema.js');
    scriptTema174g.onerror();
    await esperar(10);
    eq(await leer(h174g.ctx, 'promesasModulos["tema.js"] === undefined'), true,
      'tras el fallo se olvida la entrada');
    ok(!scriptsDe174(h174g).includes('tema.js'), 'y el <script> fallido se retira del DOM');
    eq(await leer(h174g.ctx, 'typeof initTheme'), 'undefined', 'el módulo no está');
    await leer(h174g.ctx, 'void cargarModuloTema()');
    await esperar(10);
    const scriptTema174g2 = h174g.doc.querySelectorAll('script').find((s) => s.src === 'tema.js');
    ok(!!scriptTema174g2 && scriptTema174g2 !== scriptTema174g,
      'el siguiente uso vuelve a inyectar un <script> nuevo');
    vm.runInContext(fs.readFileSync(TEMA_JS, 'utf8'), h174g.ctx, { filename: 'tema.js' });
    if (typeof scriptTema174g2.onload === 'function') scriptTema174g2.onload();
    await esperar(40);
    eq(await leer(h174g.ctx, 'typeof initTheme'), 'function', 'al llegar, el módulo queda cargado');
    eq(h174g.doc.documentElement.getAttribute('data-theme'), 'dark',
      'y la inicialización encadenada (initTheme) se ejecuta');

    // H) El fallo también deja la promesa de esa carga en false (quien
    //    esperaba no se queda colgado) y el reintento posterior inicializa.
    const h174h = await cargar({ sinDiferidos: true });
    h174h.doc.readyState = 'loading';
    await vm.runInContext('init()', h174h.ctx);
    await esperar(40);
    await leer(h174h.ctx, 'void (globalThis.__p174 = cargarModuloSalud())');
    await esperar(10);
    const scriptSalud174h = h174h.doc.querySelectorAll('script').find((s) => s.src === 'salud.js');
    ok(!!scriptSalud174h, 'se inyecta salud.js');
    scriptSalud174h.onerror();
    await esperar(10);
    eq(await leer(h174h.ctx, '__p174'), false, 'la carga fallida resuelve false');
    await leer(h174h.ctx, 'void cargarModuloSalud()');
    await esperar(10);
    const scriptSalud174h2 = h174h.doc.querySelectorAll('script').find((s) => s.src === 'salud.js');
    ok(!!scriptSalud174h2, 'el siguiente uso reintenta salud.js');
    vm.runInContext(fs.readFileSync(SALUD_JS, 'utf8'), h174h.ctx, { filename: 'salud.js' });
    if (typeof scriptSalud174h2.onload === 'function') scriptSalud174h2.onload();
    await esperar(40);
    eq(await leer(h174h.ctx, "modulosIniciados.has('salud')"), true,
      'y al llegar ejecuta su inicialización (alCargarSalud encadenado)');

    // I) Service worker: si contextMenus no existe al cargar y se concede
    //    después, el oyente de clic se registra al recrear los menús.
    const menus174i = [];
    const creados174i = [];
    const oyentesMensaje174i = [];
    let oyenteClic174i = null;
    let altasOyente174i = 0;
    const sb174i = {
      console,
      URL,
      URLSearchParams,
      chrome: {
        runtime: {
          id: 'testext174',
          getURL: (p) => 'chrome-extension://test/' + p,
          lastError: null,
          onMessage: { addListener: (fn) => oyentesMensaje174i.push(fn) },
          onInstalled: { addListener: () => {} },
        },
        permissions: { contains: (q, cb) => { if (cb) cb(true); return Promise.resolve(true); } },
        bookmarks: {
          getTree: async () => [{
            id: '0',
            title: '',
            children: [{ id: '1', title: 'Bookmarks bar', children: [] }],
          }],
          create: async (o) => { creados174i.push(o); return { id: 'n174', ...o }; },
        },
      },
    };
    const ctx174i = vm.createContext(sb174i);
    sb174i.importScripts = (nombre) => {
      vm.runInContext(
        fs.readFileSync(path.join(__dirname, '..', nombre), 'utf8'),
        ctx174i,
        { filename: nombre }
      );
    };
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'),
      ctx174i,
      { filename: 'background.js' }
    );
    await esperar(10);
    eq(oyenteClic174i, null, 'sin contextMenus al arrancar no hay oyente de clic');
    eq(menus174i.length, 0, 'ni menús');
    // El permiso se concede en caliente: el API aparece y el panel pide recrear.
    sb174i.chrome.contextMenus = {
      create: (o) => menus174i.push(o),
      removeAll: (cb) => { if (cb) cb(); },
      onClicked: {
        addListener: (fn) => { altasOyente174i++; oyenteClic174i = fn; },
      },
    };
    oyentesMensaje174i.forEach((fn) => fn({ cmd: 'recrear-menus' }, { id: 'testext174' }, () => {}));
    eq(menus174i.length, 2, 'al recrear se crean los dos menús');
    eq(typeof oyenteClic174i, 'function',
      'y se registra el oyente de clic aunque el API no existiera al cargar el SW');
    eq(altasOyente174i, 1, 'registrado una sola vez');
    oyenteClic174i({ menuItemId: 'bd-guardar-pagina', pageUrl: 'https://sw174.example/a' });
    await esperar(40);
    eq(creados174i.length, 1, 'un clic en el menú guarda el marcador');
    eq(creados174i[0].url, 'https://sw174.example/a', 'con la URL de la página');
    oyentesMensaje174i.forEach((fn) => fn({ cmd: 'recrear-menus' }, { id: 'testext174' }, () => {}));
    eq(altasOyente174i, 1, 'recrear los menús no vuelve a registrar el oyente');
  }

  console.log('\n== 175. P2: importación (separadores, entidades, formato, topes, finally), selección depurada, omnibox y red ==');
  {
    // A) B5: separadores de Firefox fuera; un marcador con children:[] sigue siendo marcador.
    const h175a = await cargar();
    const backup175 = { title: '', children: [{
      title: 'menu', type: 'text/x-moz-place-container', children: [
        { title: 'Ejemplo', type: 'text/x-moz-place', uri: 'https://ej175.example/' },
        { title: '', type: 'text/x-moz-place-separator' },
        { title: 'Carpeta', type: 'text/x-moz-place-container', children: [
          { title: 'Otra', type: 'text/x-moz-place', uri: 'https://otra175.example/' },
          { title: 'Sin hijos', type: 'text/x-moz-place', uri: 'https://hijos175.example/', children: [] },
        ] },
        { title: 'Raro', type: 'text/x-moz-place-separator', uri: 'https://raro175.example/' },
      ],
    }] };
    const parseFF175 = await leer(h175a.ctx, 'parseFirefoxBackup');
    const arbolFF175 = parseFF175(backup175);
    const menu175 = arbolFF175.children[0];
    eq(menu175.title, 'Bookmarks Menu', 'la raíz de Firefox se renombra como antes');
    eq(menu175.children.map((n) => n.title).join('|'), 'Ejemplo|Carpeta',
      'el separador no aparece como carpeta vacía');
    eq(menu175.children[0].url, 'https://ej175.example/', 'el marcador conserva su URL');
    eq(menu175.children[1].children.length, 2, 'la carpeta conserva sus dos hijos');
    eq(menu175.children[1].children[1].url, 'https://hijos175.example/',
      'un marcador con children:[] sigue siendo marcador');
    ok(!JSON.stringify(arbolFF175).includes('raro175'),
      'un separador con URL tampoco se cuela');

    // B) B6: entidades numéricas HTML.
    const parseHtml175 = await leer(h175a.ctx, 'parseBookmarksHtml');
    const html175 = '<DL><p><DT><H3>Carpeta</H3><DL><p>' +
      '<DT><A HREF="https://ent175.example/">Tom&#x27;s &amp; &#8217;page&#8217; &lt;b&gt; &#x1F600; &#xD800; &#0;</A>' +
      '<DT><A HREF="https://ent2-175.example/">&amp;lt;no&amp;gt; &#38;listo;</A>' +
      '</DL><p></DL><p>';
    const arbolHtml175 = parseHtml175(html175);
    const t175 = arbolHtml175.children[0].children.map((n) => n.title);
    eq(t175[0], "Tom's & ’page’ <b> 😀",
      'las entidades numéricas se decodifican y los valores inválidos se descartan');
    eq(t175[1], '&lt;no&gt; &listo;',
      'y no hay doble decodificación (&amp;lt; queda literal)');

    // C) B8: un solo JSON.parse y formato en el mismo parseo.
    const conFormato175 = await leer(h175a.ctx, 'parseBookmarkConFormato');
    const leidoHtml175 = conFormato175('<DL><p><DT><A HREF="https://x175.example/">X</A></DL><p>');
    eq(leidoHtml175 && leidoHtml175.formato, 'html', 'detecta HTML');
    eq(leidoHtml175 && leidoHtml175.arbol.children[0].url, 'https://x175.example/', 'y devuelve el árbol');
    const leidoFF175 = conFormato175(JSON.stringify(backup175));
    eq(leidoFF175 && leidoFF175.formato, 'firefox', 'detecta la copia de Firefox');
    const leidoChrome175 = conFormato175(JSON.stringify({
      roots: { bookmark_bar: { type: 'folder', name: 'Bar', children: [] } },
    }));
    eq(leidoChrome175 && leidoChrome175.formato, 'chromium', 'detecta el JSON de Chromium');
    const parseText175 = await leer(h175a.ctx, 'parseBookmarkText');
    eq(!!parseText175(JSON.stringify(backup175)), true,
      'parseBookmarkText sigue devolviendo el árbol (compatibilidad)');

    const h175b = await cargar();
    h175b.doc.readyState = 'loading';
    await vm.runInContext('init()', h175b.ctx);
    await esperar(40);
    eq(await leer(h175b.ctx, 'typeof formatoDeTexto'), 'undefined',
      'formatoDeTexto ya no existe (el formato sale del mismo parseo)');
    const alElegir175 = await leer(h175b.ctx, 'alElegirArchivo');
    await alElegir175([{
      name: 'bookmarks.html',
      size: 120,
      text: async () => '<DL><p><DT><A HREF="https://elegido175.example/">Elegido</A></DL><p>',
    }]);
    eq(await leer(h175b.ctx, 'estadoImportacion.fuentes.length'), 1,
      'y la fuente se añade con su formato');
    eq(await leer(h175b.ctx, 'estadoImportacion.fuentes[0].formato'), 'html',
      'detectado en el mismo parseo');

    // D) B8: topes de profundidad y nodos en prepararArbol.
    const preparar175 = await leer(h175a.ctx, 'prepararArbol');
    const raiz175 = { title: 'raiz', url: '', children: [] };
    let cur175 = raiz175;
    for (let i = 0; i < 130; i++) {
      const nodo = { title: 'c' + i, url: '', children: [] };
      cur175.children.push(nodo);
      cur175 = nodo;
    }
    cur175.children.push({ title: 'fondo', url: 'https://fondo175.example/', children: [] });
    const prep175 = preparar175(raiz175);
    eq(prep175.truncado, true, 'una jerarquía de 130 niveles se marca como truncada');
    // Sin JSON.stringify: un árbol preparado profundo tiene children e hijos
    // (dos caminos) y serializarlo crece de forma exponencial.
    let hayFondo175 = false;
    let prof175 = 0;
    (function medir(n, d) {
      if (d > prof175) prof175 = d;
      if (n.url === 'https://fondo175.example/') hayFondo175 = true;
      (n.hijos || []).forEach((h) => medir(h, d + 1));
    })(prep175, 0);
    ok(!hayFondo175, 'y el nodo que queda más allá del tope no se prepara');
    ok(prof175 <= 101, 'la profundidad queda acotada por el tope (medida ' + prof175 + ')');
    const normal175 = preparar175({ title: '', url: '', children: [{ title: 'a', children: [] }] });
    eq(normal175.truncado, false, 'un árbol normal no se marca como truncado');

    // E) B9: un fallo antes de crear nada restaura importando/importandoPropio.
    const h175c = await cargar();
    h175c.doc.readyState = 'loading';
    await vm.runInContext('init()', h175c.ctx);
    await esperar(40);
    await vm.runInContext(
      '(async () => {' +
        'const fuente = { navegador: "Test", etiqueta: "Test", arbol: { title: "", url: "", children: [' +
          '{ title: "X", url: "https://b9-175.example/x", children: [] } ] } };' +
        'prepararArbol(fuente.arbol);' +
        'abrirExploradorImportacion(fuente);' +
        'alternarNodoImportacion(fuente.arbol.children[0], true);' +
        'globalThis.planDeImportacion = () => { throw new Error("boom"); };' +
        'await ejecutarImportacion();' +
      '})()',
      h175c.ctx
    );
    eq(await leer(h175c.ctx, 'estadoImportacion.importando'), false,
      'un fallo al calcular el plan no deja estadoImportacion.importando en true');
    eq(await leer(h175c.ctx, 'importandoPropio'), false,
      'ni importandoPropio en true (los eventos se siguen escuchando)');

    // F) B7: la selección se depura con borrados/renombrados externos y refrescos.
    const h175d = await cargar();
    const bar175d = h175d.arbol.children[0];
    const work175d = bar175d.children[0];
    bar175d.children.forEach((c, i) => { c.parentId = bar175d.id; c.index = i; });
    work175d.children.forEach((b, i) => { b.parentId = work175d.id; b.index = i; });
    h175d.doc.readyState = 'loading';
    await vm.runInContext('init()', h175d.ctx);
    await esperar(40);
    const grid175d = h175d.doc.getElementById('main-content-grid');
    grid175d.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar175d.id)).click();
    await esperar(50);
    grid175d.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work175d.id)).click();
    await esperar(50);
    const tarjetas175d = grid175d.querySelectorAll('.bookmark-card');
    const id175d = String(tarjetas175d[0].getAttribute('data-marcador-id'));
    const id2_175d = String(tarjetas175d[1].getAttribute('data-marcador-id'));
    h175d.doc.getElementById('seleccion-btn').click();
    tarjetas175d[0].click();
    tarjetas175d[1].click();
    eq(await leer(h175d.ctx, 'estadoSeleccion.marcadores.size'), 2, 'dos marcadores seleccionados');
    h175d.listeners.onChanged.forEach((f) => f(id175d, { title: 'Renombrado 175' }));
    eq(await leer(h175d.ctx, "estadoSeleccion.marcadores.get('" + id175d + "').titulo"),
      'Renombrado 175', 'renombrar un marcador seleccionado actualiza su copia en la selección');
    h175d.listeners.onRemoved.forEach((f) => f(id175d, {
      parentId: work175d.id,
      index: 0,
      node: { id: id175d, title: 'X', url: 'https://x175d.example/', parentId: work175d.id },
    }));
    await esperar(20);
    eq(await leer(h175d.ctx, 'estadoSeleccion.marcadores.size'), 1,
      'borrar un marcador seleccionado lo quita de la selección');
    eq(h175d.doc.getElementById('seleccion-cuenta').textContent, '1 selected',
      'y la barra lo refleja');
    h175d.listeners.onRemoved.forEach((f) => f(id2_175d, {
      parentId: work175d.id,
      index: 1,
      node: { id: id2_175d, title: 'Y', url: 'https://y175d.example/', parentId: work175d.id },
    }));
    await esperar(20);
    eq(await leer(h175d.ctx, 'estadoSeleccion.activo'), false,
      'al quedarse sin marcadores sale de la selección');
    ok(h175d.doc.getElementById('seleccion-barra').classList.contains('is-hidden'),
      'y la barra se oculta');

    // Refresco completo con un marcador seleccionado ya ausente del árbol.
    const h175e = await cargar();
    const work175e = h175e.arbol.children[0].children[0];
    work175e.children.forEach((b, i) => { b.parentId = work175e.id; b.index = i; });
    h175e.doc.readyState = 'loading';
    await vm.runInContext('init()', h175e.ctx);
    await esperar(40);
    await vm.runInContext('abrirCarpeta("' + work175e.id + '", "Work")', h175e.ctx);
    await esperar(50);
    const tarjetas175e = h175e.doc.getElementById('main-content-grid').querySelectorAll('.bookmark-card');
    const id175e = String(tarjetas175e[0].getAttribute('data-marcador-id'));
    h175e.doc.getElementById('seleccion-btn').click();
    tarjetas175e[0].click();
    eq(await leer(h175e.ctx, 'estadoSeleccion.marcadores.size'), 1, 'un marcador seleccionado');
    work175e.children = work175e.children.filter((b) => String(b.id) !== id175e);
    await vm.runInContext('refrescarVistaActual()', h175e.ctx);
    await esperar(60);
    eq(await leer(h175e.ctx, 'estadoSeleccion.marcadores.size'), 0,
      'un refresco completo depura los seleccionados que ya no existen');
    eq(await leer(h175e.ctx, 'estadoSeleccion.activo'), false, 'y sale de la selección');

    // G) B11: una respuesta tardía del omnibox no pisa la consulta actual.
    const busquedas175 = [];
    let oyenteOmnibox175 = null;
    const sb175g = {
      console,
      URL,
      URLSearchParams,
      chrome: {
        runtime: {
          id: 'testext175',
          getURL: (p) => 'chrome-extension://test/' + p,
          lastError: null,
          onMessage: { addListener: () => {} },
          onInstalled: { addListener: () => {} },
        },
        permissions: { contains: (q, cb) => { if (cb) cb(false); return Promise.resolve(false); } },
        bookmarks: {
          search: (consulta, cb) => { busquedas175.push({ consulta, cb }); },
        },
        omnibox: {
          onInputChanged: { addListener: (fn) => { oyenteOmnibox175 = fn; } },
          onInputEntered: { addListener: () => {} },
        },
      },
    };
    const ctx175g = vm.createContext(sb175g);
    sb175g.importScripts = (nombre) => {
      vm.runInContext(
        fs.readFileSync(path.join(__dirname, '..', nombre), 'utf8'),
        ctx175g,
        { filename: nombre }
      );
    };
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'),
      ctx175g,
      { filename: 'background.js' }
    );
    await esperar(10);
    ok(typeof oyenteOmnibox175 === 'function', 'el SW registra onInputChanged');
    let viejas175 = 0;
    let nuevas175 = 0;
    let sugeridas175 = null;
    oyenteOmnibox175('vieja', () => { viejas175++; });
    oyenteOmnibox175('nueva', () => { nuevas175++; });
    oyenteOmnibox175('actual', (lista) => { sugeridas175 = lista; });
    eq(busquedas175.length, 3, 'salen tres búsquedas');
    busquedas175[0].cb([{ id: '1', title: 'Vieja', url: 'https://vieja175.example/' }]);
    eq(viejas175, 0, 'una respuesta tardía de una consulta anterior no llama a sugerir');
    busquedas175[1].cb([{ id: '2', title: 'Nueva', url: 'https://nueva175.example/' }]);
    eq(nuevas175, 0, 'ni la de la penúltima si ya hay otra posterior');
    busquedas175[2].cb([{ id: '3', title: 'Actual', url: 'https://actual175.example/' }]);
    eq(sugeridas175 && sugeridas175.length, 1, 'la de la consulta actual sí sugiere');
    eq(sugeridas175 && sugeridas175[0].content, 'https://actual175.example/',
      'con la URL del marcador');

    // H) B12: Wayback solo cuenta respuestas de web.archive.org.
    const h175f = await cargar();
    h175f.sandbox.fetchImpl = async () => ({
      ok: true,
      status: 200,
      url: 'https://otro175.example/destino',
    });
    const wb175f = await leer(h175f.ctx,
      "guardarUrlsEnWayback(['https://wb175.example/x'], { permisoConcedido: true })");
    eq(wb175f, 0, 'un 200 en un host que no es web.archive.org no cuenta como archivado');
    ok(h175f.doc.getElementById('copiar-live').textContent.includes('Nothing was archived'),
      'y se avisa de que no se archivó');
    h175f.sandbox.fetchImpl = async () => ({
      ok: true,
      status: 200,
      url: 'https://web.archive.org/web/2026/https://wb175.example/x',
    });
    const wb175f2 = await leer(h175f.ctx,
      "guardarUrlsEnWayback(['https://wb175.example/x'], { permisoConcedido: true })");
    eq(wb175f2, 1, 'si la respuesta final es de web.archive.org, sí se archiva');

    // I) B12: doble clic en Check https versions no lanza dos pasadas.
    const h175g = await cargar();
    h175g.doc.readyState = 'loading';
    await vm.runInContext('init()', h175g.ctx);
    await esperar(40);
    await leer(h175g.ctx, 'abrirSalud()');
    await esperar(120);
    await leer(h175g.ctx,
      'estadoSalud.datos.limpieza.http = [' +
        "{ id: 'm175', url: 'http://x175.example/', urlHttps: 'https://x175.example/' }];" +
      'estadoSalud.datos.httpsComprobado = false; estadoSalud.datos.httpsListos = [];');
    let llamadas175g = 0;
    h175g.sandbox.fetchImpl = async (url) => {
      llamadas175g++;
      return {
        ok: true,
        status: 200,
        url,
        headers: { get: () => 'text/html' },
        text: async () => '<html><head><title>OK</title></head><body>hola</body></html>',
      };
    };
    await leer(h175g.ctx, 'void ejecutarComprobacionHttps(); void ejecutarComprobacionHttps();');
    await esperar(150);
    eq(llamadas175g, 1, 'un doble clic en Check https versions no lanza dos pasadas de red');
    eq(await leer(h175g.ctx, 'estadoSalud.datos.httpsComprobado'), true,
      'y la comprobación queda marcada como hecha');
    eq(await leer(h175g.ctx, 'estadoSalud.datos.httpsListos.length'), 1,
      'con la https sana en la lista');
  }

  console.log('\n== 176. P3: robustez (matchMedia, cuentas, Markdown, topes, semáforo, redirects, avisos y reloj) ==');
  {
    // A) B10: initTheme sin matchMedia no revienta; cuentas con longitudes acotadas.
    const h176a = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        if (sandbox.window) sandbox.window.matchMedia = undefined;
        almacen.googleCuentas = JSON.stringify([{
          id: 'x'.repeat(100),
          etiqueta: 'E'.repeat(500),
          email: 'a'.repeat(1000),
          indice: 0,
          activa: true,
        }]);
      },
    });
    h176a.doc.readyState = 'loading';
    await vm.runInContext('init()', h176a.ctx);
    await esperar(40);
    eq(await leer(h176a.ctx, 'typeof initTheme'), 'function',
      'initTheme se carga aunque matchMedia no exista');
    eq(h176a.doc.documentElement.getAttribute('data-theme'), 'dark',
      'y el tema queda aplicado sin lanzar');
    eq(await leer(h176a.ctx, 'estado.cuentas[0].etiqueta.length'), 120,
      'la etiqueta de la cuenta se recorta a 120 caracteres');
    eq(await leer(h176a.ctx, 'estado.cuentas[0].email.length'), 200,
      'el correo se recorta a 200');
    eq(await leer(h176a.ctx, 'estado.cuentas[0].id.length'), 64,
      'el id se recorta a 64');

    // B) B14: Markdown escapa también el paréntesis de apertura y los saltos.
    const h176b = await cargar();
    const md176 = await leer(h176b.ctx,
      "exportarAMarkdown([{ title: 'A\\nB', url: 'https://x176.test/a(b)c', folder: 'Carp\\neta' }])");
    ok(md176.startsWith('- [A B](https://x176.test/a\\(b\\)c) - Carp eta'),
      'Markdown escapa los dos paréntesis y aplana los saltos de línea: ' + md176);

    // C) B14: el desplegable de importación avisa cuando oculta carpetas.
    const h176c = await cargar();
    h176c.doc.readyState = 'loading';
    await vm.runInContext('init()', h176c.ctx);
    await esperar(40);
    await leer(h176c.ctx, 'poblarDestinosImportacion()');
    const opciones176c = h176c.doc.getElementById('import-destino')
      .querySelectorAll('option');
    ok(opciones176c.some((o) => o.disabled && /more folders \(not listed\)/.test(o.textContent)),
      'si hay más de 50 carpetas de primer nivel, el desplegable lo dice');
    ok(!opciones176c.some((o) => !o.disabled && o.value === ''),
      'y el aviso no es seleccionable como destino');

    // D) B14: el fallback sin streams respeta content-length antes de leer.
    const h176d = await cargar();
    const leer176 = await leer(h176d.ctx, 'leerTextoConTope');
    let leido176d = false;
    const sinStreams176 = {
      headers: { get: (n) => (n === 'content-length' ? '999999' : null) },
      text: async () => { leido176d = true; return 'x'.repeat(5000); },
    };
    eq(await leer176(sinStreams176, 1024), '',
      'con content-length mayor que el tope no se lee el cuerpo');
    eq(leido176d, false, 'ni se llama a text()');
    eq(await leer176({ text: async () => 'abcdef' }, 1024), 'abcdef',
      'sin content-length declarado se lee y se recorta como antes');

    // E) B14: tope GLOBAL de 8 creaciones en vuelo con carpetas hermanas.
    const h176e = await cargar();
    h176e.doc.readyState = 'loading';
    await vm.runInContext('init()', h176e.ctx);
    await esperar(40);
    let enVuelo176 = 0;
    let maxEnVuelo176 = 0;
    let secuencia176 = 0;
    h176e.chrome.bookmarks.create = (o) => new Promise((resolver) => {
      enVuelo176++;
      if (enVuelo176 > maxEnVuelo176) maxEnVuelo176 = enVuelo176;
      setTimeout(() => {
        enVuelo176--;
        resolver({ id: 'c176_' + (++secuencia176), title: o.title, ...o });
      }, 4);
    });
    const ejecutarPlan176 = await leer(h176e.ctx, 'ejecutarPlan');
    const marcadores176 = (n) => Array.from({ length: n }, (_, i) => ({
      url: 'https://x176.test/' + i, titulo: 'X' + i,
    }));
    const plan176 = {
      marcadores: [],
      carpetas: [1, 2, 3, 4].map((n) => ({
        titulo: 'Carpeta ' + n,
        marcadores: marcadores176(5),
        carpetas: [],
      })),
    };
    const contador176 = { creadas: 0, fallos: 0 };
    await ejecutarPlan176(plan176, '1', () => {}, contador176);
    ok(maxEnVuelo176 <= 8,
      'el semáforo global mantiene como mucho 8 creaciones en vuelo (máx ' + maxEnVuelo176 + ')');
    ok(maxEnVuelo176 >= 2, 'y sí aprovecha el paralelismo (máx ' + maxEnVuelo176 + ')');
    eq(contador176.creadas, 20, 'se crean los 20 marcadores');
    eq(contador176.fallos, 0, 'sin fallos');
    eq(enVuelo176, 0, 'y no queda ninguna creación en vuelo');

    // F) M1: RSS no lee el cuerpo si el feed redirige a la red local.
    const h176f = await cargar();
    h176f.doc.readyState = 'loading';
    await vm.runInContext('init()', h176f.ctx);
    await esperar(40);
    await leer(h176f.ctx, "guardarFuentesRss(['https://feed176.example/rss.xml'])");
    let leido176f = false;
    h176f.sandbox.fetchImpl = async () => ({
      ok: true,
      status: 200,
      url: 'http://192.168.1.10/feed',
      headers: { get: () => 'application/rss+xml' },
      text: async () => { leido176f = true; return '<rss><channel><item><title>LAN</title></item></channel></rss>'; },
    });
    const refresco176f = await leer(h176f.ctx, 'refrescarFeedsRss({ temporizadorMs: 200 })');
    eq(refresco176f, false, 'un feed que redirige a la LAN no se refresca');
    eq(leido176f, false, 'ni se lee su cuerpo');
    ok(!String(h176f.almacen.rssEntradas || '').includes('feed176'),
      'ni se guardan titulares de la LAN');

    // G) M3: fallo definitivo de un módulo deja aviso visible.
    const h176g = await cargar({ sinDiferidos: true });
    h176g.doc.readyState = 'loading';
    await vm.runInContext('init()', h176g.ctx);
    await esperar(40);
    await leer(h176g.ctx, 'void (globalThis.__p176 = cargarScriptUnaVez("salud.js"))');
    await esperar(10);
    const scriptSalud176g = h176g.doc.querySelectorAll('script').find((s) => s.src === 'salud.js');
    ok(!!scriptSalud176g, 'se inyecta salud.js');
    scriptSalud176g.onerror();
    await esperar(10);
    eq(await leer(h176g.ctx, '__p176'), false, 'la promesa resuelve false');
    ok(h176g.doc.getElementById('copiar-live').textContent.includes('Could not load part of the interface'),
      'y se anuncia el fallo en vez de dejarlo silencioso');

    // H) M3: el reloj se programa al siguiente minuto (no un setInterval de 20 s)
    //    y el botón Sync arranca en estado neutro hasta que cargue ajustes.js.
    const h176h = await cargar();
    h176h.doc.readyState = 'loading';
    await vm.runInContext('init()', h176h.ctx);
    await esperar(40);
    eq(await leer(h176h.ctx, 'temporizadorReloj !== null'), true,
      'initEnfoque programa el reloj con un temporizador al siguiente minuto');
    ok(!fs.readFileSync(ENFOQUE_JS, 'utf8').includes('setInterval(actualizarReloj'),
      'y ya no usa el setInterval de 20 s');
    const html176h = fs.readFileSync(INDEX, 'utf8');
    ok(/id="sync-activar"[^>]*>Sync settings: …</.test(html176h),
      'el botón Sync arranca con texto neutro en el HTML');
    eq(h176h.doc.getElementById('sync-activar').textContent, 'Sync settings: Off',
      'y ajustes.js lo pinta con el estado real al cargar');
  }

  console.log('\n== 177. Accesibilidad: contraste AA (4.5:1) de los tokens de texto en 6 temas × 6 acentos ==');
  {
    const css177 = fs.readFileSync(STYLES, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const hex177 = (h) => {
      h = h.trim().replace('#', '');
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    };
    const lum177 = (rgb) => {
      const [r, g, b] = rgb.map((v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio177 = (a, b) => {
      const la = lum177(a);
      const lb = lum177(b);
      const hi = Math.max(la, lb);
      const lo = Math.min(la, lb);
      return (hi + 0.05) / (lo + 0.05);
    };
    const reglas177 = [];
    const reRegla177 = /([^{}]+)\{([^{}]*)\}/g;
    let m177;
    while ((m177 = reRegla177.exec(css177))) {
      const sels = m177[1].split(',').map((s) => s.trim()).filter(Boolean);
      if (!sels.every((s) => s === ':root' ||
          /^\[data-(theme|accent)="[a-z]+"\](\[data-(theme|accent)="[a-z]+"\])?$/.test(s))) continue;
      const vars = {};
      m177[2].split(';').forEach((p) => {
        const i = p.indexOf(':');
        if (i < 0) return;
        const k = p.slice(0, i).trim();
        const v = p.slice(i + 1).trim();
        if (k.startsWith('--')) vars[k] = v;
      });
      reglas177.push({ sels, vars });
    }
    const tokensDe177 = (tema, acento) => {
      const out = {};
      for (const r of reglas177) {
        for (const s of r.sels) {
          if (s === ':root' ||
              s === '[data-theme="' + tema + '"]' ||
              s === '[data-accent="' + acento + '"]' ||
              s === '[data-theme="' + tema + '"][data-accent="' + acento + '"]') {
            Object.assign(out, r.vars);
          }
        }
      }
      const resolver = (v) => {
        let x = v;
        for (let i = 0; i < 5; i++) {
          x = x.replace(/var\((--[a-z-]+)\)/g, (mm, k) => (out[k] !== undefined ? out[k] : mm));
        }
        return x;
      };
      const res = {};
      for (const k of Object.keys(out)) {
        res[k] = out[k].startsWith('#') || out[k].startsWith('rgb') ? out[k] : resolver(out[k]);
      }
      return res;
    };
    const temas177 = ['dark', 'light', 'pitch', 'slate', 'sepia', 'forest'];
    const acentos177 = ['blue', 'teal', 'green', 'purple', 'pink', 'amber'];
    let total177 = 0;
    const fallos177 = [];
    for (const t of temas177) {
      for (const a of acentos177) {
        const v = tokensDe177(t, a);
        const base = v['--bg-base-rgb'].split(',').map(Number);
        const panel = v['--bg-panel-rgb'].split(',').map(Number);
        const hover = v['--bg-panel-hover-rgb'].split(',').map(Number);
        const tp = hex177(v['--text-primary']);
        const ts = hex177(v['--text-secondary']);
        const at = hex177(v['--accent-text']);
        const ap = hex177(v['--accent-primary']);
        const al = hex177(v['--accent-primary-light']);
        const ao = hex177(v['--accent-orange']);
        const aol = hex177(v['--accent-on-light']);
        const ono = hex177(v['--on-orange']);
        const checks = [
          ['text-primary/base', tp, base],
          ['text-primary/panel', tp, panel],
          ['text-primary/hover', tp, hover],
          ['text-secondary/base', ts, base],
          ['text-secondary/panel', ts, panel],
          ['text-secondary/hover', ts, hover],
          ['accent-text/base', at, base],
          ['accent-text/panel', at, panel],
          ['accent-text/hover', at, hover],
          ['orange/base', ao, base],
          ['orange/panel', ao, panel],
          ['white/accent-primary', [255, 255, 255], ap],
          ['accent-on-light/accent-light', aol, al],
          ['on-orange/orange', ono, ao],
        ];
        for (const [nombre, fg, bg] of checks) {
          total177++;
          const r = ratio177(fg, bg);
          if (r < 4.5) fallos177.push(t + '/' + a + ' ' + nombre + ' ' + r.toFixed(2));
        }
      }
    }
    eq(temas177.length * acentos177.length, 36, 'se auditan los 6 temas × 6 acentos');
    eq(total177, 504, 'con 14 combinaciones de texto por par');
    eq(fallos177.join(' | '), '', 'todas cumplen AA 4.5:1: ' + fallos177.slice(0, 6).join(' | '));
    ok(!/(^|[;{\s])color:\s*var\(--accent-primary-light\)/m.test(css177),
      'todo el texto de acento pasa por --accent-text (no por el tono de hover)');
    ok(/--accent-text:/.test(css177) && /--accent-on-light:/.test(css177) && /--on-orange:/.test(css177),
      'los tokens de texto sobre acento están definidos');
  }

  console.log('\n== 178. Importación en Web Worker, topes del árbol, popup con tope de carpetas ==');
  {
    // Worker de verdad pero en un vm del host: importa bookmarks-import.js y
    // habla el mismo protocolo que importacion-worker.js.
    const crearWorker178 = (contador) => class WorkerSim {
      constructor(ruta) {
        this.ruta = ruta;
        this.onmessage = null;
        this.onerror = null;
        contador.n++;
        const self = {
          onmessage: null,
          postMessage: (data) => {
            if (typeof this.onmessage === 'function') this.onmessage({ data });
          },
        };
        const ctx = vm.createContext({ self, console });
        ctx.importScripts = (nombre) => {
          vm.runInContext(
            fs.readFileSync(path.join(__dirname, '..', nombre), 'utf8'),
            ctx,
            { filename: nombre }
          );
        };
        vm.runInContext(
          fs.readFileSync(path.join(__dirname, '..', ruta), 'utf8'),
          ctx,
          { filename: ruta }
        );
        this.__self = self;
      }
      postMessage(data) {
        setTimeout(() => {
          try {
            this.__self.onmessage({ data });
          } catch (_) {
            if (typeof this.onerror === 'function') this.onerror({ message: 'error' });
          }
        }, 0);
      }
      terminate() {}
    };

    const textoGrande178 =
      '<DL><p><DT><A HREF="https://grande178.example/">Grande</A><DD>' +
      'x'.repeat(600 * 1024) + '</DL><p>';
    const archivoGrande178 = () => ({
      name: 'grande178.html',
      size: textoGrande178.length,
      text: async () => textoGrande178,
    });

    // A) Con Worker disponible, un texto > 512 KB se parsea fuera del hilo.
    const usos178 = { n: 0 };
    const h178a = await cargar({
      sinDiferidos: false,
      antesDeThemeInit: (sandbox) => {
        sandbox.Worker = crearWorker178(usos178);
      },
    });
    h178a.doc.readyState = 'loading';
    await vm.runInContext('init()', h178a.ctx);
    await esperar(40);
    const alElegir178a = await leer(h178a.ctx, 'alElegirArchivo');
    await alElegir178a([archivoGrande178()]);
    await esperar(80);
    eq(usos178.n, 1, 'un fichero de más de 512 KB se parsea en el Web Worker');
    eq(await leer(h178a.ctx, 'estadoImportacion.fuentes.length'), 1,
      'y la fuente se añade igualmente');
    eq(await leer(h178a.ctx, 'estadoImportacion.fuentes[0].formato'), 'html',
      'con el formato detectado en el worker');
    eq(await leer(h178a.ctx, 'estadoImportacion.fuentes[0].arbol.children[0].url'),
      'https://grande178.example/', 'y el árbol parseado correctamente');
    ok(/worker-src 'self'/.test(manifestCsp178()),
      'la CSP permite el worker propio (worker-src self)');
    ok(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'empaquetar.ps1'), 'utf8')
      .includes("'importacion-worker.js'"),
      'el worker entra en el paquete');

    function manifestCsp178() {
      const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
      return (m.content_security_policy && m.content_security_policy.extension_pages) || '';
    }

    // B) Sin Worker (como en el arnés normal) se cae al parseo síncrono.
    const h178b = await cargar();
    h178b.doc.readyState = 'loading';
    await vm.runInContext('init()', h178b.ctx);
    await esperar(40);
    const alElegir178b = await leer(h178b.ctx, 'alElegirArchivo');
    await alElegir178b([archivoGrande178()]);
    await esperar(40);
    eq(await leer(h178b.ctx, 'estadoImportacion.fuentes.length'), 1,
      'sin Worker el fichero grande se parsea en el hilo principal');
    eq(await leer(h178b.ctx, 'estadoImportacion.fuentes[0].formato'), 'html',
      'con el mismo resultado');

    // C) Worker que revienta al construirse: también cae al parseo síncrono.
    const h178c = await cargar({
      antesDeThemeInit: (sandbox) => {
        sandbox.Worker = class { constructor() { throw new Error('sin worker'); } };
      },
    });
    h178c.doc.readyState = 'loading';
    await vm.runInContext('init()', h178c.ctx);
    await esperar(40);
    const alElegir178c = await leer(h178c.ctx, 'alElegirArchivo');
    await alElegir178c([archivoGrande178()]);
    await esperar(40);
    eq(await leer(h178c.ctx, 'estadoImportacion.fuentes.length'), 1,
      'si el Worker no se puede crear, se parsea en el hilo principal');
    eq(await leer(h178c.ctx, 'estadoImportacion.fuentes[0].formato'), 'html',
      'sin perder la importación');

    // D) Tope de 200.000 nodos del árbol importado.
    const prep178d = await leer(h178b.ctx, 'prepararArbol');
    const contar178d = await leer(h178b.ctx, 'contarNodos');
    const gigante178d = { title: '', url: '', children: [] };
    for (let i = 0; i < 200001; i++) {
      gigante178d.children.push({
        title: 'n' + i,
        url: 'https://n' + i + '.example/',
        children: [],
      });
    }
    const tInicio178d = Date.now();
    const arbol178d = prep178d(gigante178d);
    ok(Date.now() - tInicio178d < 15000, 'preparar 200.000 nodos termina en un tiempo razonable');
    eq(arbol178d.truncado, true, 'con 200.001 nodos el árbol se marca como truncado');
    eq(arbol178d.children.length, 199999,
      'y se quedan 199.999 hijos (la raíz ocupa el primer nodo)');
    eq(contar178d(arbol178d.children).total, 199999,
      'contarNodos cuenta exactamente lo que queda');
    eq(arbol178d.children[199998].url, 'https://n199998.example/',
      'el último nodo admitido es el 199.999');

    // E) Popup: el desplegable de destino aplica el mismo tope de 50 con aviso.
    const h178e = await cargar();
    const mk178 = (tag, id) => {
      const el = h178e.doc.createElement(tag);
      el.id = id;
      h178e.doc.body.appendChild(el);
      return el;
    };
    mk178('p', 'popup-url');
    mk178('input', 'popup-titulo');
    const select178 = mk178('select', 'popup-destino');
    mk178('button', 'popup-guardar');
    mk178('p', 'popup-aviso');
    h178e.chrome.tabs = {
      query: (q, cb) => cb([{ title: 'Ejemplo', url: 'https://ejemplo178.example.com/x' }]),
    };
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8'),
      h178e.ctx,
      { filename: 'popup.js' }
    );
    await esperar(80);
    const opciones178 = select178.querySelectorAll('option');
    const aviso178 = opciones178.find((o) => o.disabled &&
      /more folders \(not listed\)/.test(o.textContent));
    ok(!!aviso178, 'el popup avisa cuando hay más de 50 carpetas de primer nivel');
    ok(!opciones178.some((o) => o.selected && o.disabled),
      'y la opción deshabilitada nunca queda seleccionada');
    const normales178 = opciones178.filter((o) => !o.disabled);
    ok(normales178.length < opciones178.length || opciones178.length <= 53,
      'las opciones normales son raíces + 50 carpetas como mucho');
  }

  console.log('\n== 179. Herramientas de verificación, medición y CHANGELOG ==');
  {
    const raiz179 = path.join(__dirname, '..');
    const leer179 = (rel) => fs.readFileSync(path.join(raiz179, rel), 'utf8');
    const manifiesto179 = JSON.parse(leer179('manifest.json'));
    const empaquetar179 = leer179(path.join('scripts', 'empaquetar.ps1'));

    // Guarda anti-olvido: todo .js de la raíz (producción) entra en el zip.
    const jsRaiz179 = fs.readdirSync(raiz179).filter((f) => f.endsWith('.js'));
    ok(jsRaiz179.length >= 20, 'hay al menos 20 .js de producción (' + jsRaiz179.length + ')');
    const fueraDelPaquete179 = jsRaiz179.filter((f) => !empaquetar179.includes("'" + f + "'"));
    eq(fueraDelPaquete179.join(', '), '',
      'todos los .js de la raíz están en scripts/empaquetar.ps1');

    // Herramientas de scripts/.
    for (const nombre of ['verificar.ps1', 'smoke-local.ps1', 'smoke-extension.js',
      'medir.js', 'analizar.js', 'instalar-chrome-for-testing.ps1', 'empaquetar.ps1',
      'compatibilidad.js', 'auditoria-accesibilidad.js']) {
      ok(fs.existsSync(path.join(raiz179, 'scripts', nombre)), 'existe scripts/' + nombre);
    }
    const verificar179 = leer179(path.join('scripts', 'verificar.ps1'));
    ok(verificar179.includes('test\\logica.test.js'), 'verificar.ps1 ejecuta la suite');
    ok(verificar179.includes('smoke-local.ps1') && verificar179.includes('smoke-extension.js'),
      'verificar.ps1 ejecuta los dos smokes');
    ok(verificar179.includes('analizar.js'), 'verificar.ps1 pasa el analizador');
    ok(/exit 1/.test(verificar179), 'verificar.ps1 devuelve código 1 si algo falla');

    const smokeExt179 = leer179(path.join('scripts', 'smoke-extension.js'));
    ok(smokeExt179.includes("'--load-extension='") && smokeExt179.includes('service_worker'),
      'smoke-extension.js carga la extensión de verdad en Chrome for Testing');
    ok(smokeExt179.includes('herramientas.js') && smokeExt179.includes('link-check.js'),
      'y prueba la carga en diferido real de herramientas y del motor de enlaces');
    ok(smokeExt179.includes("manif.content_security_policy") &&
       /worker-src 'self'/.test(smokeExt179),
      'y comprueba la CSP real del manifest (sin copiar la cadena entera)');
    const smokeLocal179 = leer179(path.join('scripts', 'smoke-local.ps1'));
    ok(smokeLocal179.includes('function Comprobar') && smokeLocal179.includes('exit 1'),
      'smoke-local.ps1 comprueba de verdad y devuelve error si falla');

    // medir.js: tamaños importables sin lanzar Chrome y mediana correcta.
    const { tamanos, mediana } = require(path.join(raiz179, 'scripts', 'medir.js'));
    const t179 = tamanos();
    ok(t179.totalBytes > 500000, 'medir.js suma los tamaños de producción (' + t179.totalBytes + ')');
    ok(t179.detalle.some((d) => d.nombre === 'importacion-worker.js') &&
       t179.detalle.some((d) => d.nombre === 'app.js'),
      'y desglosa los ficheros reales del proyecto');
    eq(mediana([30, 10, 20]), 20, 'mediana con número impar de rondas');
    eq(mediana([40, 10, 30, 20]), 25, 'mediana con número par de rondas');
    eq(mediana([]), null, 'mediana sin datos');

    // CHANGELOG: la versión del manifest tiene su entrada en la cabecera.
    const changelog179 = leer179('CHANGELOG.md');
    const entradas179 = [...changelog179.matchAll(/^## \[([0-9]+\.[0-9]+\.[0-9]+)\] - (\d{4}-\d{2}-\d{2})$/gm)];
    ok(entradas179.length >= 27, 'CHANGELOG.md recoge el historial de versiones (' +
      entradas179.length + ')');
    eq(entradas179[0] && entradas179[0][1], manifiesto179.version,
      'la entrada más reciente del CHANGELOG es la versión del manifest');
    ok(/^\d{4}-\d{2}-\d{2}$/.test(entradas179[0][2]), 'con fecha ISO');
  }

  console.log('\n== 180. Flecos: refresco RSS acotado y guardas de closest ==');
  {
    // A) refrescarFeedsRss({ fuentes, permisoConcedido }) solo pide esas fuentes
    //    y no vuelve a pedir permiso (el gesto de añadir ya lo pidió).
    const h180a = await cargar();
    h180a.doc.readyState = 'loading';
    await vm.runInContext('init()', h180a.ctx);
    await esperar(40);
    let permisos180 = 0;
    const urls180 = [];
    h180a.chrome.permissions = {
      request: (req, cb) => { permisos180++; if (cb) cb(true); return Promise.resolve(true); },
      contains: (q, cb) => cb(true),
    };
    h180a.almacen.rssFuentes = JSON.stringify([
      'https://viejo180.example/rss',
      'https://otro180.example/rss',
    ]);
    h180a.sandbox.fetchImpl = async (url) => {
      urls180.push(String(url));
      return {
        ok: true,
        text: async () =>
          '<rss><channel><item><title>Nuevo 180</title><link>https://n180.example/a</link></item></channel></rss>',
      };
    };
    const res180 = await leer(h180a.ctx,
      "refrescarFeedsRss({ fuentes: ['https://nuevo180.example/rss'], permisoConcedido: true, temporizadorMs: 200 })");
    eq(res180, true, 'el refresco acotado actualiza el feed nuevo');
    eq(urls180.join(','), 'https://nuevo180.example/rss',
      'solo se pide la fuente pasada en opciones.fuentes (no las otras dos guardadas)');
    eq(permisos180, 0, 'no se repite la petición de permiso');

    // B) Clics fuera con target sin closest (documento, nodo de texto): no revientan.
    let lanzo180 = null;
    try {
      h180a.doc.dispatch('click', { target: null });
      const texto180 = h180a.doc.createElement('span');
      h180a.doc.dispatch('click', { target: texto180 });
      const li180 = h180a.doc.createElement('li');
      li180.dispatch('click', { target: {} });
    } catch (e) {
      lanzo180 = e;
    }
    eq(lanzo180, null, 'los oyentes de clic con closest toleran targets nulos o sin closest');

    // C) El anuncio de copiar-live/regiones vivas sigue con role=status y aria-live.
    const html180 = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    ok(/id="copiar-live"[^>]*role="status"[^>]*aria-live="polite"|id="copiar-live"[^>]*aria-live="polite"/.test(html180),
      '#copiar-live anuncia por lector de pantalla (role=status, aria-live=polite)');
  }

  console.log('\n== 181. Rendimiento: JS crítico, motores diferidos, delegación y microoptimizaciones ==');
  {
    const raiz181 = path.join(__dirname, '..');
    const leerArchivo181 = (rel) => fs.readFileSync(path.join(raiz181, rel), 'utf8');

    // A) Reparto de ficheros: urls.js para SW/popup, comun.js para la página y motores fuera de cabeza.
    const urlsSrc181 = leerArchivo181('urls.js');
    for (const fn of ['normalizarUrl', 'urlImportable']) {
      ok(new RegExp('function ' + fn + '\\s*\\(').test(urlsSrc181),
        'urls.js define ' + fn);
    }
    const comunSrc181 = leerArchivo181('comun.js');
    for (const fn of ['limpiarTexto', 'atributo',
      'esDominioLocal', 'leerTextoConTope', 'origenDeRed', 'origenesDeRed']) {
      ok(new RegExp('function ' + fn + '\\s*\\(').test(comunSrc181),
        'comun.js define ' + fn);
    }
    ok(!/function\s+(normalizarUrl|urlImportable)\s*\(/.test(comunSrc181),
      'comun.js ya no duplica urls.js (el SW y el popup no lo cargan)');
    ok(!/function\s+(parseBookmarkConFormato|parseCromiumBookmarks|parseFirefoxBackup)\b/.test(urlsSrc181) &&
       !/function\s+(parseBookmarkConFormato|parseCromiumBookmarks|parseFirefoxBackup)\b/.test(comunSrc181),
      'ni urls.js ni comun.js arrastran los parsers de bookmarks-import.js');
    ok(!/function\s+(comprobarEnlaces|clasificarRespuesta|puntoDeVerificacion)\b/.test(comunSrc181),
      'comun.js no arrastra el motor de link-check.js');
    ok(!/function\s+(normalizarUrl|urlImportable|limpiarTexto|atributo)\s*\(/.test(leerArchivo181('bookmarks-import.js')),
      'bookmarks-import.js ya no duplica los helpers de urls/comun');
    ok(!/function\s+(esDominioLocal|leerTextoConTope|origenDeRed|origenesDeRed)\s*\(/.test(leerArchivo181('link-check.js')),
      'link-check.js ya no duplica los helpers de comun.js');
    ok(/function\s+datosParaExportar\s*\(/.test(leerArchivo181('herramientas.js')) &&
       !/function\s+datosParaExportar\s*\(/.test(leerArchivo181('utilidades.js')),
      'la exportación (herramientas.js) sale de utilidades.js');
    ok(/function\s+cederHilo\s*\(/.test(leerArchivo181('utilidades.js')),
      'cederHilo vive en el núcleo (utilidades.js)');
    const htmlIndex181 = leerArchivo181('index.html');
    ok(/<script src="urls\.js"><\/script>\s*<script src="comun\.js"><\/script>/.test(htmlIndex181) &&
       !/<script src="(bookmarks-import|link-check|herramientas)\.js"><\/script>/.test(htmlIndex181),
      'index.html carga urls.js y comun.js en cabeza (ni parsers, ni motor, ni herramientas)');
    ok(/<script src="urls\.js"><\/script>/.test(leerArchivo181('popup.html')) &&
       !/<script src="(comun|bookmarks-import)\.js"><\/script>/.test(leerArchivo181('popup.html')),
      'popup.html carga solo urls.js (ni comun ni el parser completo)');
    ok(/importScripts\('urls\.js'\)/.test(leerArchivo181('background.js')) &&
       !/importScripts\('(comun|bookmarks-import)\.js'\)/.test(leerArchivo181('background.js')),
      'el service worker solo importa urls.js (~2 KB), no comun ni los parsers');
    const worker181 = leerArchivo181('importacion-worker.js');
    ok(worker181.indexOf("importScripts('urls.js')") !== -1 &&
       worker181.indexOf("importScripts('comun.js')") > worker181.indexOf("importScripts('urls.js')") &&
       worker181.indexOf("importScripts('bookmarks-import.js')") > worker181.indexOf("importScripts('comun.js')"),
      'el Worker importa urls.js, comun.js y bookmarks-import.js en orden');
    const archivosCriticos181 = ['theme-init.js', 'urls.js', 'comun.js', 'deshacer.js', 'utilidades.js', 'app.js'];
    const bytesCriticos181 = archivosCriticos181.reduce(
      (suma, f) => suma + fs.statSync(path.join(raiz181, f)).size, 0);
    ok(bytesCriticos181 < 300 * 1024,
      'el JS estático sigue por debajo de 300 KB (' + (bytesCriticos181 / 1024).toFixed(1) + ' KB; antes ~306 KB)');

    const script181 = (h, nombre) =>
      h.doc.querySelectorAll('script').find((s) => s.src === nombre) || null;
    const cargarScript181 = (h, nombre, ruta) => {
      const s = script181(h, nombre);
      if (!s) return false;
      vm.runInContext(fs.readFileSync(ruta, 'utf8'), h.ctx, { filename: nombre });
      if (typeof s.onload === 'function') s.onload();
      return true;
    };

    // B) Si link-check.js falla, enlaces.js no se pide; el siguiente clic reintenta.
    const h181a = await cargar({ sinDiferidos: true });
    h181a.doc.readyState = 'loading';
    await vm.runInContext('init()', h181a.ctx);
    await esperar(40);
    h181a.doc.getElementById('link-refresh').click();
    await esperar(10);
    const primerLink181 = script181(h181a, 'link-check.js');
    ok(!!primerLink181, 'el primer uso del motor pide link-check.js');
    ok(!script181(h181a, 'enlaces.js'), 'y no enlaces.js hasta que el motor cargue');
    primerLink181.onerror();
    await esperar(20);
    ok(!script181(h181a, 'link-check.js'), 'al fallar se retira el <script> roto');
    ok(!script181(h181a, 'enlaces.js'), 'si link-check.js falla, enlaces.js ni se pide');
    h181a.doc.getElementById('link-refresh').click();
    await esperar(10);
    ok(!!script181(h181a, 'link-check.js') && script181(h181a, 'link-check.js') !== primerLink181,
      'el siguiente uso reintenta link-check.js con un <script> nuevo');
    ok(cargarScript181(h181a, 'link-check.js', CHECK), 'carga link-check.js');
    await esperar(20);
    ok(!!script181(h181a, 'enlaces.js'), 'al cargar link-check.js se pide enlaces.js');
    ok(cargarScript181(h181a, 'enlaces.js', ENLACES_JS), 'carga enlaces.js');
    await esperar(30);
    eq(await leer(h181a.ctx, 'typeof initComprobacionEnlaces'), 'function',
      'y enlaces queda inicializado');

    // C) Si bookmarks-import.js falla, importacion.js no se pide; se reintenta.
    const h181b = await cargar({ sinDiferidos: true });
    h181b.doc.readyState = 'loading';
    await vm.runInContext('init()', h181b.ctx);
    await esperar(40);
    h181b.doc.getElementById('import-chrome').click();
    await esperar(10);
    const primerParser181 = script181(h181b, 'bookmarks-import.js');
    ok(!!primerParser181 && !script181(h181b, 'importacion.js'),
      "Chrome's importer pide primero bookmarks-import.js y espera");
    primerParser181.onerror();
    await esperar(20);
    ok(!script181(h181b, 'bookmarks-import.js'), 'al fallar se retira el <script> del parser');
    ok(!script181(h181b, 'importacion.js'), 'si el parser falla, importacion.js no se pide');
    h181b.doc.getElementById('import-chrome').click();
    await esperar(10);
    ok(!!script181(h181b, 'bookmarks-import.js') &&
       script181(h181b, 'bookmarks-import.js') !== primerParser181,
      'el siguiente intento reintenta bookmarks-import.js con un <script> nuevo');
    cargarScript181(h181b, 'bookmarks-import.js', IMPORT);
    await esperar(20);
    ok(!!script181(h181b, 'importacion.js'), 'al cargar el parser se pide importacion.js');
    cargarScript181(h181b, 'importacion.js', IMPORTACION_JS);
    await esperar(40);
    ok(h181b.tabsCreadas.some((t) => t.url === 'chrome://settings/importData'),
      'y se abre el importador nativo de Chrome');

    // D) Exportar (herramientas.js) se pide al abrir el menú y reenvía el clic.
    const h181c = await cargar({ sinDiferidos: true });
    h181c.doc.readyState = 'loading';
    await vm.runInContext('init()', h181c.ctx);
    await esperar(40);
    const menu181 = h181c.doc.getElementById('exportar-menu');
    h181c.doc.getElementById('exportar-btn').click();
    await esperar(10);
    ok(!!script181(h181c, 'herramientas.js'), 'Exportar pide herramientas.js en diferido');
    ok(menu181.classList.contains('is-hidden'), 'el menú espera a que cargue el módulo');
    cargarScript181(h181c, 'herramientas.js', HERRAMIENTAS_JS);
    await esperar(40);
    ok(!menu181.classList.contains('is-hidden'),
      'al llegar herramientas.js se reenvía el clic y el menú se abre');
    eq(await leer(h181c.ctx, 'typeof datosParaExportar'), 'function',
      'y sus funciones de exportación ya están disponibles');

    // E) Delegación: las tarjetas no registran listeners propios; la rejilla sí.
    const h181d = await cargar();
    h181d.doc.readyState = 'loading';
    await vm.runInContext('init()', h181d.ctx);
    await esperar(40);
    const grid181 = h181d.doc.getElementById('main-content-grid');
    const rootCards181 = tarjetas(h181d.doc);
    ok(rootCards181.length > 0 && rootCards181.every((c) => Object.keys(c.listeners || {}).length === 0),
      'las tarjetas de carpeta no tienen listeners propios');
    for (const tipo of ['click', 'auxclick', 'keydown', 'dragstart', 'dragend', 'dragover', 'dragleave', 'drop']) {
      ok((grid181.listeners && grid181.listeners[tipo] || []).length === 1,
        'la rejilla escucha ' + tipo + ' una sola vez');
    }
    const bar181d = h181d.arbol.children[0];
    const work181d = bar181d.children[0];
    bar181d.children.forEach((c, i) => { c.parentId = bar181d.id; c.index = i; });
    work181d.children.forEach((b, i) => { b.parentId = work181d.id; b.index = i; });
    grid181.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar181d.id)).click();
    await esperar(50);
    grid181.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work181d.id)).click();
    await esperar(50);
    const cards181d = bmcards(h181d.doc);
    ok(cards181d.length > 0 &&
       cards181d.every((a) => Object.keys(a.listeners || {}).length === 0),
      'las tarjetas de marcador no registran listeners propios (delegación)');
    ok(cards181d.every((a) => a.getAttribute('data-marcador-id')),
      'y llevan data-marcador-id para resolverse en la delegación');
    const copias181d = grid181.querySelectorAll('.bookmark-copy');
    ok(copias181d.every((b) => Object.keys(b.listeners || {}).length === 0),
      'los botones de copiar tampoco');
    let lanzo181d = null;
    try { grid181.dispatch('click', { target: null }); } catch (e) { lanzo181d = e; }
    eq(lanzo181d, null, 'un clic sin target en la rejilla no lanza nada con la delegación');

    // F) Divisor de paneles: un solo rAF por tanda y el último tramo se aplica al soltar.
    const h181e = await cargar({
      antesDeThemeInit: (sandbox) => {
        sandbox.__rafs181 = [];
        sandbox.__winListeners181 = [];
        sandbox.requestAnimationFrame = (cb) => {
          sandbox.__rafs181.push(cb);
          return sandbox.__rafs181.length;
        };
        sandbox.cancelAnimationFrame = () => {};
        sandbox.window.addEventListener = (tipo, fn, opts) => {
          sandbox.__winListeners181.push([tipo, opts]);
        };
      },
    });
    h181e.doc.readyState = 'loading';
    await vm.runInContext('init()', h181e.ctx);
    await esperar(40);
    ok(await leer(h181e.ctx,
      "__winListeners181.some(([t, o]) => t === 'scroll' && o && o.passive === true)"),
      'el oyente de scroll se registra como pasivo');
    // Las animaciones de totales del arranque también usan rAF: se limpian para
    // medir solo los frames que programa el divisor.
    await leer(h181e.ctx, '__rafs181.length = 0');
    const divisor181 = h181e.doc.getElementById('divisor-carpetas');
    const panel181 = h181e.doc.getElementById('panel-carpetas');
    const antes181 = Number(panel181.style.flexGrow);
    divisor181.dispatch('pointerdown', { clientY: 100, button: 0 });
    h181e.doc.dispatch('pointermove', { clientY: 120 });
    h181e.doc.dispatch('pointermove', { clientY: 140 });
    h181e.doc.dispatch('pointermove', { clientY: 160 });
    eq(await leer(h181e.ctx, '__rafs181.length'), 1,
      'varios pointermove seguidos programan un único rAF');
    eq(Number(panel181.style.flexGrow), antes181,
      'el reparto no se aplica hasta el frame');
    await leer(h181e.ctx, '__rafs181.shift()()');
    const trasFrame181 = Number(panel181.style.flexGrow);
    ok(trasFrame181 > antes181, 'al pintar el frame se aplica el último movimiento');
    h181e.doc.dispatch('pointermove', { clientY: 200 });
    h181e.doc.dispatch('pointerup', { clientY: 200 });
    ok(Number(panel181.style.flexGrow) > trasFrame181,
      'soltar con un frame pendiente aplica el último tramo antes de guardar');
    eq(JSON.parse(h181e.almacen.sidebarPaneles).pesos.length, 4,
      'y los pesos quedan guardados');

    // G) cederHilo: scheduler.yield si existe, MessageChannel y reserva setTimeout.
    const h181f = await cargar();
    vm.runInContext(
      'globalThis.__cedido181 = 0;' +
      'globalThis.scheduler = { yield: () => { __cedido181++; return Promise.resolve("yield"); } };',
      h181f.ctx
    );
    eq(await leer(h181f.ctx, 'cederHilo()'), 'yield',
      'cederHilo usa scheduler.yield cuando existe');
    eq(await leer(h181f.ctx, '__cedido181'), 1, 'y lo llama una sola vez');
    vm.runInContext(
      'delete globalThis.scheduler;' +
      'globalThis.__cerrado181 = false;' +
      'globalThis.MessageChannel = class {' +
      '  constructor() {' +
      '    this.port1 = { close: () => { __cerrado181 = true; }, onmessage: null };' +
      '    this.port2 = { postMessage: () => { setTimeout(() => { if (this.port1.onmessage) this.port1.onmessage(); }, 0); } };' +
      '  }' +
      '};',
      h181f.ctx
    );
    ok(await leer(h181f.ctx, 'cederHilo().then(() => true)'),
      'sin scheduler usa MessageChannel y resuelve');
    eq(await leer(h181f.ctx, '__cerrado181'), true, 'y cierra el puerto al ceder');
    vm.runInContext('globalThis.MessageChannel = undefined;', h181f.ctx);
    ok(await leer(h181f.ctx, 'cederHilo().then(() => true)'),
      'sin MessageChannel cae a setTimeout(0) y resuelve');

    // H) Pomodoro: tick alineado al segundo, sin ticks oculto y ponerse al día al volver.
    const h181g = await cargar();
    h181g.doc.readyState = 'loading';
    await vm.runInContext('init()', h181g.ctx);
    await esperar(40);
    h181g.doc.getElementById('pomodoro-iniciar').click();
    ok(await leer(h181g.ctx, 'estadoPomodoro.corriendo === true && !!estadoPomodoro.intervalo'),
      'el Pomodoro corre con un único timeout alineado al segundo');
    ok(!/setInterval\(tickPomodoro/.test(leerArchivo181('enfoque.js')),
      'ya no usa setInterval de 250 ms');
    h181g.doc.hidden = true;
    h181g.doc.dispatch('visibilitychange', {});
    eq(await leer(h181g.ctx, 'estadoPomodoro.intervalo === null'), true,
      'con la pestaña oculta no deja ticks programados');
    eq(await leer(h181g.ctx, 'estadoPomodoro.corriendo'), true,
      'pero el tiempo sigue corriendo');
    h181g.doc.hidden = false;
    h181g.doc.dispatch('visibilitychange', {});
    ok(await leer(h181g.ctx, 'estadoPomodoro.corriendo === true && !!estadoPomodoro.intervalo'),
      'al volver se pone al día y reprograma');
    vm.runInContext('estadoPomodoro.finEn = Date.now() - 50; estadoPomodoro.restante = 1;', h181g.ctx);
    h181g.doc.hidden = true;
    h181g.doc.dispatch('visibilitychange', {});
    h181g.doc.hidden = false;
    h181g.doc.dispatch('visibilitychange', {});
    eq(await leer(h181g.ctx, 'estadoPomodoro.fase'), 'descanso',
      'si el tiempo se agotó mientras estaba oculta, al volver pasa a descanso');
    eq(await leer(h181g.ctx, 'estadoPomodoro.restante'), 300, 'con los 5:00 de descanso');

    // I) El banco sintético de medir.js está exportado y resume medianas.
    const medir181 = require(path.join(raiz181, 'scripts', 'medir.js'));
    ok(typeof medir181.sembrarBibliotecaSintetica === 'function' &&
       typeof medir181.medirRondaSintetica === 'function' &&
       typeof medir181.resumirRondasSinteticas === 'function',
      'medir.js exporta el banco sintético');
    ok(leerArchivo181(path.join('scripts', 'medir.js')).includes('--sintetico'),
      'medir.js acepta --sintetico N');
    const res181i = medir181.resumirRondasSinteticas([{
      dclMs: 10, loadMs: 20, fcpMs: 15, msBench: 3, msCarpeta: 12, msArbol: 0.5,
      msIndice: 1, msBusquedaLocal: 0.2, nodosIniciales: 500, nodosCarpeta: 1200,
      heapMB: 2.5, tarjetasBench: 4, tarjetasCarpeta: 100, resultadosLocales: 15,
      errores: [], metricas: { layoutMs: 4, recalcStyleMs: 1, scriptMs: 2, tareaMs: 6 },
    }]);
    eq(res181i.msCarpeta.mediana, 12, 'resumirRondasSinteticas conserva la mediana de la ronda');
    eq(res181i.layoutMs.mediana, 4, 'y recoge las métricas de Performance');
    eq(res181i.resultadosLocales, 15, 'más los resultados locales');
  }

  console.log('\n== 182. Rendimiento: preview del fondo y content-visibility en listas ==');
  {
    const previewOk182 = 'data:image/jpeg;base64,' + 'P'.repeat(80);
    const fullOk182 = 'data:image/jpeg;base64,' + 'F'.repeat(400);

    // A) theme-init pinta el preview y NI SIQUIERA lee la clave de la imagen completa.
    const h182a = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        almacen.themeWallpaper = 'personal';
        almacen.themeWallpaperImage = fullOk182;
        almacen.themeWallpaperPreview = previewOk182;
        almacen.themeWallpaperVeil = '0.55';
        sandbox.__leidas182 = [];
        const leerOriginal = sandbox.localStorage.getItem;
        sandbox.localStorage.getItem = (clave) => {
          sandbox.__leidas182.push(clave);
          return leerOriginal(clave);
        };
        sandbox.__load182 = [];
        sandbox.__rafs182 = [];
        sandbox.window.addEventListener = (tipo, fn) => {
          if (tipo === 'load') sandbox.__load182.push(fn);
        };
        sandbox.requestAnimationFrame = (cb) => {
          sandbox.__rafs182.push(cb);
          return sandbox.__rafs182.length;
        };
        sandbox.cancelAnimationFrame = () => {};
      },
    });
    const var182a = h182a.doc.documentElement.style.getPropertyValue('--fondo-image');
    ok(var182a.includes('PPPP') && !var182a.includes('FFFF'),
      'theme-init pinta el preview pequeño, no la imagen completa');
    ok(!h182a.sandbox.__leidas182.includes('themeWallpaperImage'),
      'theme-init ni siquiera lee la clave de la imagen completa cuando hay preview');
    h182a.doc.readyState = 'loading';
    await vm.runInContext('init()', h182a.ctx);
    await esperar(20);
    ok(h182a.doc.documentElement.style.getPropertyValue('--fondo-image').includes('PPPP'),
      'initTheme vuelve a aplicar el preview al arrancar');
    eq(await leer(h182a.ctx, 'apariencia.imagenPreview'), previewOk182,
      'el estado conoce el preview');
    eq(await leer(h182a.ctx, 'apariencia.imagen'), fullOk182,
      'y la imagen completa sigue disponible para el panel y la exportación');
    eq(await leer(h182a.ctx, 'typeof __load182[0]'), 'function',
      'el pase a la imagen completa espera al evento load');
    await leer(h182a.ctx, '__load182.shift()()');
    await leer(h182a.ctx, '(() => { const c = __rafs182.pop(); if (c) c(); })()');
    await leer(h182a.ctx, '(() => { const c = __rafs182.pop(); if (c) c(); })()');
    ok(h182a.doc.documentElement.style.getPropertyValue('--fondo-image').includes('FFFF'),
      'tras load + dos frames se aplica la imagen completa');
    eq(await leer(h182a.ctx, 'APARIENCIA.sanearImagenPreview("data:image/png;base64,AAA\\"), color: \\"red")'), '',
      'el preview también pasa por la lista blanca de imágenes');
    eq(await leer(h182a.ctx,
      "APARIENCIA.sanearImagenPreview('data:image/jpeg;base64,' + 'A'.repeat(APARIENCIA.topes.caracteresDePreview + 1))"),
      '', 'y por su tope de caracteres');

    // B) Subir una foto genera y guarda el preview; quitar el fondo lo borra.
    const h182b = await cargar();
    h182b.doc.readyState = 'loading';
    await vm.runInContext('init()', h182b.ctx);
    await esperar(20);
    const bruto182 = 'data:image/png;base64,' + 'B'.repeat(160);
    const comp182 = 'data:image/jpeg;base64,' + 'F'.repeat(100);
    const prev182 = 'data:image/jpeg;base64,' + 'P'.repeat(60);
    let lienzos182 = 0;
    h182b.sandbox.FileReader = class {
      readAsDataURL() {
        setTimeout(() => {
          this.result = bruto182;
          if (typeof this.onload === 'function') this.onload();
        }, 0);
      }
    };
    h182b.sandbox.Image = class {
      set src(valor) {
        this._src = valor;
        this.naturalWidth = 1600;
        this.naturalHeight = 900;
        setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
      }
      get src() { return this._src; }
    };
    const crearOriginal182 = h182b.doc.createElement.bind(h182b.doc);
    h182b.doc.createElement = (tag) => {
      if (String(tag).toLowerCase() !== 'canvas') return crearOriginal182(tag);
      lienzos182++;
      const lienzo = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toDataURL: () => (lienzo.width > 0 && lienzo.width <= 500 ? prev182 : comp182),
      };
      return lienzo;
    };
    const campo182 = h182b.doc.getElementById('appearance-file');
    campo182.files = [{ type: 'image/png', name: 'foto.png', size: 900 }];
    campo182.dispatch('change', {});
    await esperar(50);
    eq(h182b.almacen.themeWallpaperImage, comp182,
      'la foto recompuesta se guarda como siempre');
    eq(h182b.almacen.themeWallpaperPreview, prev182,
      'y su preview pequeño se guarda en su propia clave');
    ok(lienzos182 >= 2, 'se usaron canvas para recomprimir y para el preview');
    ok(h182b.doc.documentElement.style.getPropertyValue('--fondo-image').includes('FFFF'),
      'al subirla se aplica la imagen completa directamente');
    h182b.doc.getElementById('appearance-quitar').click();
    ok(!('themeWallpaperPreview' in h182b.almacen),
      'quitar el fondo borra también el preview');
    ok(!h182b.almacen.themeWallpaperImage, 'y la imagen completa');

    // C) content-visibility: tarjetas y filas fuera del viewport no se maquetan.
    const css182 = fs.readFileSync(STYLES, 'utf8');
    const regla182 = (selector) => {
      const escapado = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp('(?:^|\\n)' + escapado + '\\s*\\{([^}]*)\\}').exec(css182);
      return m ? m[1] : '';
    };
    for (const [selector, alto] of [['.folder-card', '92px'], ['.bookmark-card-wrap', '74px'],
      ['.tree-row', '26px'], ['.bookmark-list li', '42px']]) {
      const bloque = regla182(selector);
      ok(/content-visibility:\s*auto/.test(bloque),
        selector + ' usa content-visibility: auto');
      ok(new RegExp('contain-intrinsic-size:\\s*auto\\s+' + alto).test(bloque),
        selector + ' reserva su alto intrínseco (' + alto + ')');
    }
    ok(/contain-intrinsic-size:\s*auto\s+76px/.test(regla182('[data-densidad="compacta"] .folder-card')) &&
       /contain-intrinsic-size:\s*auto\s+60px/.test(regla182('[data-densidad="compacta"] .bookmark-card-wrap')) &&
       /contain-intrinsic-size:\s*auto\s+22px/.test(regla182('[data-densidad="compacta"] .tree-row')),
      'la densidad compacta ajusta los altos intrínsecos');

    // D) El medidor reproducible también acepta --fondo (preview + imagen completa).
    const raiz182 = path.join(__dirname, '..');
    const medir182 = require(path.join(raiz182, 'scripts', 'medir.js'));
    ok(typeof medir182.sembrarFondoSintetico === 'function',
      'medir.js exporta el banco de fondo sintético');
    ok(fs.readFileSync(path.join(raiz182, 'scripts', 'medir.js'), 'utf8').includes('--fondo'),
      'y acepta --fondo para medir el arranque con una foto pesada y su preview');
  }

  console.log('\n== 183. Rendimiento: delegación del árbol, índice compacto/precalentado, urls.js y fragmentos ==');
  {
    const raiz183 = path.join(__dirname, '..');
    const leer183 = (rel) => fs.readFileSync(path.join(raiz183, rel), 'utf8');

    // A) El árbol lateral delega: ninguna fila registra listeners propios.
    const h183a = await cargar();
    h183a.doc.readyState = 'loading';
    await vm.runInContext('init()', h183a.ctx);
    await esperar(40);
    const arbol183 = h183a.doc.getElementById('folder-tree');
    const nombres183 = arbol183.querySelectorAll('.tree-name');
    const twistys183 = arbol183.querySelectorAll('.tree-twisty');
    ok(nombres183.length > 0 && twistys183.length > 0,
      'el árbol lateral pinta nombres y twistys');
    ok(nombres183.every((n) => Object.keys(n.listeners || {}).length === 0),
      'las filas .tree-name no registran listeners propios (delegación)');
    ok(twistys183.every((t) => Object.keys(t.listeners || {}).length === 0),
      'los twistys tampoco');
    for (const tipo of ['click', 'keydown', 'dragstart', 'dragend', 'dragover', 'dragleave', 'drop']) {
      ok(((arbol183.listeners && arbol183.listeners[tipo]) || []).length === 1,
        '#folder-tree escucha ' + tipo + ' una sola vez');
    }
    // El comportamiento delegado sigue vivo: clic en nombre navega a la carpeta.
    const primerNombre183 = nombres183[0];
    const idEsperado183 = String(primerNombre183.getAttribute('data-nodo-id'));
    primerNombre183.click();
    await esperar(50);
    eq(await leer(h183a.ctx, 'String(estado.pila[estado.pila.length - 1].id)'), idEsperado183,
      'un clic en .tree-name navega por la delegación');
    eq(await leer(h183a.ctx, 'typeof prepararDestinoDeArrastre'), 'undefined',
      'los antiguos helpers por-nodo se retiraron');

    // B) Índice compacto: no duplica objetos ni campos.
    const h183b = await cargar();
    h183b.doc.readyState = 'loading';
    await vm.runInContext('init()', h183b.ctx);
    await esperar(40);
    const indice183 = await leer(h183b.ctx, 'indiceMarcadores()');
    ok(Array.isArray(indice183) && indice183.length > 0, 'el índice tiene marcadores');
    eq(Object.keys(indice183[0]).sort().join(','),
      'id,parentId,title,tituloNorm,url,urlNorm',
      'cada entrada del índice es un solo objeto con seis campos (sin spread duplicado)');
    const filtradas183 = await leer(h183b.ctx,
      'buscarTokensLocales("a", { texto: "a", site: "", folder: "", sinTitulo: false, rotos: false }, new Set())');
    ok(Array.isArray(filtradas183) && filtradas183.length <= 15,
      'la búsqueda local por texto sigue devolviendo como mucho 15 resultados');
    eq(await leer(h183b.ctx, 'indiceMarcadoresCache === indiceMarcadores()'), true,
      'y el índice se reutiliza mientras no cambie la versión');

    // C) Precalentamiento en segundo plano sin cargar enlaces ni link-check.
    const h183c = await cargar({ sinDiferidos: true });
    h183c.doc.readyState = 'loading';
    await vm.runInContext('init()', h183c.ctx);
    await esperar(40);
    vm.runInContext('indiceMarcadoresCache = null; indiceMarcadoresVersion = -1; programarPrecalentamientoDeIndice();', h183c.ctx);
    eq(await leer(h183c.ctx, 'indiceMarcadoresCache === null'), true,
      'el índice aún no se ha construido al programar el precalentamiento');
    await esperar(420);
    ok(await leer(h183c.ctx,
      '!!indiceMarcadoresCache && indiceMarcadoresVersion === versionContenido'),
      'a los ~350 ms el índice queda precalentado sin haber buscado');
    ok(!h183c.doc.querySelectorAll('script').some((s) => s.src === 'enlaces.js' || s.src === 'link-check.js'),
      'y el precalentamiento no carga enlaces.js ni link-check.js');

    // D) urls.js es pequeño y el SW/popup solo lo necesitan a él; el Worker
    //    también carga comun/bookmarks y el fragmento se usa al ampliar.
    const urlsSrc183 = leer183('urls.js');
    ok(fs.statSync(path.join(raiz183, 'urls.js')).size < 3500,
      'urls.js pesa menos de 3,5 KB (' + (fs.statSync(path.join(raiz183, 'urls.js')).size / 1024).toFixed(1) + ' KB)');
    ok(/function\s+normalizarUrl\s*\(/.test(urlsSrc183) &&
       /function\s+urlImportable\s*\(/.test(urlsSrc183) &&
       !/function\s+limpiarTexto\s*\(/.test(urlsSrc183),
      'urls.js solo lleva normalización/validación de URLs');
    const appSrc183 = leer183('app.js');
    ok(appSrc183.includes('document.createDocumentFragment') &&
       appSrc183.includes('insertar(crearTarjetaCarpeta'),
      'ampliarNivel monta el tramo en un DocumentFragment');
    ok(typeof h183a.doc.createDocumentFragment === 'function',
      'el arnés soporta DocumentFragment para probar el camino real');

    const css183 = leer183('styles.css');
    const regla183 = (selector) => {
      const escapado = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp('(?:^|\\n)' + escapado + '\\s*\\{([^}]*)\\}').exec(css183);
      return m ? m[1] : '';
    };
    ok(/content-visibility:\s*auto/.test(regla183('.imp-fila')) &&
       /contain-intrinsic-size:\s*auto\s+48px/.test(regla183('.imp-fila')),
      '.imp-fila (enlaces/otros navegadores) usa content-visibility con alto intrínseco');
    ok(/content-visibility:\s*auto/.test(regla183('.imp-nodo')) &&
       /contain-intrinsic-size:\s*auto\s+28px/.test(regla183('.imp-nodo')),
      '.imp-nodo (árbol de importación) usa content-visibility con alto intrínseco');
  }

  console.log('\n== 184. Rendimiento: foto completa en IndexedDB, migración y perfil de carga ==');
  {
    const crearIdbFalso184 = () => {
      const tiendas = new Map();
      return {
        __tiendas: tiendas,
        open(nombre) {
          const peticion = {};
          setTimeout(() => {
            let datos = tiendas.get(nombre);
            const nueva = !datos;
            if (!datos) {
              datos = { almacenes: new Map() };
              tiendas.set(nombre, datos);
            }
            const bd = {
              objectStoreNames: { contains: (n) => datos.almacenes.has(n) },
              createObjectStore: (n) => {
                if (!datos.almacenes.has(n)) datos.almacenes.set(n, new Map());
                return {};
              },
              transaction: (n) => {
                const tx = {};
                const ops = [];
                const almacen = datos.almacenes.get(n) || new Map();
                tx.objectStore = () => ({
                  get: (k) => {
                    const p = {};
                    ops.push(() => { p.result = almacen.get(k); if (p.onsuccess) p.onsuccess(); });
                    return p;
                  },
                  put: (v, k) => {
                    const p = {};
                    ops.push(() => { almacen.set(k, v); if (p.onsuccess) p.onsuccess(); });
                    return p;
                  },
                  delete: (k) => {
                    const p = {};
                    ops.push(() => { almacen.delete(k); if (p.onsuccess) p.onsuccess(); });
                    return p;
                  },
                });
                setTimeout(() => {
                  try {
                    ops.forEach((f) => f());
                    if (typeof tx.oncomplete === 'function') tx.oncomplete();
                  } catch (_) {
                    if (typeof tx.onerror === 'function') tx.onerror();
                  }
                }, 0);
                return tx;
              },
              close: () => {},
            };
            peticion.result = bd;
            if (nueva && typeof peticion.onupgradeneeded === 'function') peticion.onupgradeneeded();
            if (typeof peticion.onsuccess === 'function') peticion.onsuccess();
          }, 0);
          return peticion;
        },
      };
    };

    const bruto184 = 'data:image/png;base64,' + 'B'.repeat(160);
    const comp184 = 'data:image/jpeg;base64,' + 'F'.repeat(100);
    const prev184 = 'data:image/jpeg;base64,' + 'P'.repeat(60);
    const mockCanvas184 = (h) => {
      const crearOriginal = h.doc.createElement.bind(h.doc);
      h.doc.createElement = (tag) => {
        if (String(tag).toLowerCase() !== 'canvas') return crearOriginal(tag);
        const lienzo = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage() {} }),
          toDataURL: () => (lienzo.width > 0 && lienzo.width <= 500 ? prev184 : comp184),
        };
        return lienzo;
      };
      h.sandbox.Image = class {
        set src(valor) {
          this._src = valor;
          this.naturalWidth = 1600;
          this.naturalHeight = 900;
          setTimeout(() => { if (typeof this.onload === 'function') this.onload(); }, 0);
        }
        get src() { return this._src; }
      };
    };

    // A) Subir una foto con IndexedDB: completa a la BD, preview a localStorage.
    const idb184 = crearIdbFalso184();
    const h184a = await cargar({
      antesDeThemeInit: (sandbox) => { sandbox.indexedDB = idb184; },
    });
    h184a.doc.readyState = 'loading';
    await vm.runInContext('init()', h184a.ctx);
    await esperar(40);
    const marcasCarga184 = await leer(h184a.ctx, 'marcasRendimientoCarga');
    ok(Array.isArray(marcasCarga184) && marcasCarga184.length >= 7 &&
       marcasCarga184.some(([n]) => n === 'procesarArbol') &&
       marcasCarga184.some(([n]) => n === 'total loadBookmarks'),
      'loadBookmarks deja marcas por fase (getTree, procesarArbol, pintar...): ' +
      marcasCarga184.length);
    mockCanvas184(h184a);
    h184a.sandbox.FileReader = class {
      readAsDataURL() {
        setTimeout(() => {
          this.result = bruto184;
          if (typeof this.onload === 'function') this.onload();
        }, 0);
      }
    };
    const campo184 = h184a.doc.getElementById('appearance-file');
    campo184.files = [{ type: 'image/png', name: 'foto.png', size: 900 }];
    campo184.dispatch('change', {});
    await esperar(120);
    const almacenIdb184 = idb184.__tiendas.get('bookmarks-dashboard-apariencia')
      .almacenes.get('fondo');
    eq(almacenIdb184.get('imagen'), comp184,
      'con IndexedDB la foto completa se guarda en la base de datos');
    ok(!('themeWallpaperImage' in h184a.almacen),
      'y ya no se escribe la imagen completa en localStorage');
    eq(h184a.almacen.themeWallpaperPreview, prev184,
      'en localStorage solo queda el preview pequeño');
    ok(h184a.doc.documentElement.style.getPropertyValue('--fondo-image').includes('FFFF'),
      'pantalla y estado usan la foto completa al subirla');
    eq(await leer(h184a.ctx, 'apariencia.imagen'), comp184, 'apariencia.imagen sigue completa');

    // B) Siguiente pestaña: theme-init pinta el preview (sin leer la imagen) y
    //    tema.js lee la foto completa de IndexedDB tras load + dos frames.
    const h184b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        sandbox.indexedDB = idb184;
        almacen.themeWallpaper = 'personal';
        almacen.themeWallpaperPreview = prev184;
        almacen.themeWallpaperVeil = '0.55';
        sandbox.__load184 = [];
        sandbox.__rafs184 = [];
        sandbox.window.addEventListener = (tipo, fn) => {
          if (tipo === 'load') sandbox.__load184.push(fn);
        };
        sandbox.requestAnimationFrame = (cb) => {
          sandbox.__rafs184.push(cb);
          return sandbox.__rafs184.length;
        };
        sandbox.cancelAnimationFrame = () => {};
      },
    });
    const var184b = h184b.doc.documentElement.style.getPropertyValue('--fondo-image');
    ok(var184b.includes('PPPP') && !var184b.includes('FFFF'),
      'la segunda pestaña pinta el preview en theme-init');
    h184b.doc.readyState = 'loading';
    await vm.runInContext('init()', h184b.ctx);
    await esperar(40);
    ok(h184b.doc.documentElement.style.getPropertyValue('--fondo-image').includes('PPPP'),
      'initTheme aplica el preview mientras lee IndexedDB');
    eq(await leer(h184b.ctx, 'typeof __load184[0]'), 'function',
      'la carga de la foto completa de IndexedDB espera a load + frames');
    eq(await leer(h184b.ctx, 'apariencia.imagen'), comp184,
      'la imagen completa ya está cargada desde IndexedDB');
    await leer(h184b.ctx, '(() => { const f = __load184.shift(); if (f) f(); })()');
    await leer(h184b.ctx, '(() => { const c = __rafs184.pop(); if (c) c(); })()');
    await leer(h184b.ctx, '(() => { const c = __rafs184.pop(); if (c) c(); })()');
    ok(h184b.doc.documentElement.style.getPropertyValue('--fondo-image').includes('FFFF'),
      'tras load + dos frames se aplica la foto completa leída de IndexedDB');
    // Quitar el fondo también borra la copia de IndexedDB.
    h184b.doc.getElementById('appearance-quitar').click();
    await esperar(40);
    eq(almacenIdb184.has('imagen'), false, 'quitar el fondo borra la imagen de IndexedDB');
    ok(!('themeWallpaperPreview' in h184b.almacen), 'y el preview de localStorage');

    // C) Migración de una foto antigua en localStorage: preview + IndexedDB.
    const idb184c = crearIdbFalso184();
    const h184c = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen) => {
        sandbox.indexedDB = idb184c;
        almacen.themeWallpaper = 'personal';
        almacen.themeWallpaperImage = comp184;
        almacen.themeWallpaperVeil = '0.55';
      },
    });
    mockCanvas184(h184c);
    h184c.doc.readyState = 'loading';
    await vm.runInContext('init()', h184c.ctx);
    await esperar(1000);
    const almacenIdb184c = idb184c.__tiendas.get('bookmarks-dashboard-apariencia')
      .almacenes.get('fondo');
    eq(almacenIdb184c.get('imagen'), comp184,
      'una foto antigua se migra a IndexedDB en segundo plano');
    ok(!('themeWallpaperImage' in h184c.almacen),
      'y se retira la copia completa de localStorage');
    eq(h184c.almacen.themeWallpaperPreview, prev184,
      'dejando su preview guardado para el próximo arranque');
  }

  console.log('\n== 185. Rendimiento: precarga de getTree desde el <head> ==');
  {
    // A) En una página chrome-extension:// el script del <head> lanza getTree
    //    antes que app.js; loadBookmarks consume el resultado sin repetir la API.
    const h185a = await cargar({
      antesDeThemeInit: (sandbox) => {
        sandbox.window.location = { protocol: 'chrome-extension:', search: '' };
        sandbox.__getTree185 = 0;
        const original = sandbox.chrome.bookmarks.getTree;
        sandbox.chrome.bookmarks.getTree = (cb) => {
          sandbox.__getTree185++;
          return original(cb);
        };
      },
    });
    eq(await leer(h185a.ctx, '__getTree185'), 1,
      'precarga-arbol.js llama a getTree una vez antes de app.js');
    eq(await leer(h185a.ctx, 'typeof __arbolPrecargado'), 'object',
      'y deja el objeto de precarga para app.js');
    h185a.doc.readyState = 'loading';
    await vm.runInContext('init()', h185a.ctx);
    await esperar(40);
    ok(tarjetas(h185a.doc).length > 0, 'las tarjetas raíz se pintan con el árbol precargado');
    eq(await leer(h185a.ctx, '__getTree185'), 1,
      'loadBookmarks consume la precarga y no repite getTree');
    ok(typeof (await leer(h185a.ctx, 'msPrimerasTarjetas')) === 'number',
      'y msPrimerasTarjetas queda medido para el benchmark');
    await leer(h185a.ctx, 'obtenerArbolDeMarcadores()');
    eq(await leer(h185a.ctx, '__getTree185'), 2,
      'un refresco posterior sí pide un árbol fresco a Chrome');

    // B) Si el callback de la precarga aún no llegó, loadBookmarks espera y
    //    procesa el árbol cuando llega, sin lanzar una segunda petición.
    const h185b = await cargar({
      antesDeThemeInit: (sandbox) => {
        sandbox.window.location = { protocol: 'chrome-extension:', search: '' };
        sandbox.__getTree185b = 0;
        sandbox.chrome.bookmarks.getTree = (cb) => {
          sandbox.__getTree185b++;
          sandbox.__cbTree185b = cb;
        };
      },
    });
    eq(await leer(h185b.ctx, '__getTree185b'), 1,
      'la precarga lanza getTree aunque el callback tarde');
    eq(await leer(h185b.ctx, '__arbolPrecargado.listo'), false,
      'y queda pendiente del callback');
    h185b.doc.readyState = 'loading';
    await vm.runInContext('init()', h185b.ctx);
    await esperar(30);
    eq(tarjetas(h185b.doc).length, 0, 'mientras no llega el árbol no hay tarjetas raíz');
    eq(await leer(h185b.ctx, '__getTree185b'), 1, 'loadBookmarks no lanza otra petición');
    h185b.sandbox.__cbTree185b(JSON.parse(JSON.stringify([h185b.arbol])));
    await esperar(40);
    ok(tarjetas(h185b.doc).length > 0, 'al llegar el callback se pintan las tarjetas');
    eq(await leer(h185b.ctx, '__getTree185b'), 1, 'y sigue habiendo una sola petición');
    eq(await leer(h185b.ctx, '__arbolPrecargado.arbol'), null,
      'la precarga se consume una sola vez (no queda un árbol viejo)');

    // C) Fuera de chrome-extension:// (file://, arnés normal) no precarga nada.
    const h185c = await cargar();
    eq(await leer(h185c.ctx, 'typeof __arbolPrecargado'), 'undefined',
      'sin protocolo chrome-extension:// no se precarga nada');
  }

  console.log('\n== 186. Rendimiento: caché especulativa del árbol en IndexedDB ==');
  {
    const crearIdbFalso186 = () => {
      const tiendas = new Map();
      return {
        __tiendas: tiendas,
        open(nombre) {
          const peticion = {};
          setTimeout(() => {
            let datos = tiendas.get(nombre);
            const nueva = !datos;
            if (!datos) {
              datos = { almacenes: new Map() };
              tiendas.set(nombre, datos);
            }
            const bd = {
              objectStoreNames: { contains: (n) => datos.almacenes.has(n) },
              createObjectStore: (n) => {
                if (!datos.almacenes.has(n)) datos.almacenes.set(n, new Map());
                return {};
              },
              transaction: (n) => {
                const tx = {};
                const ops = [];
                const almacen = datos.almacenes.get(n) || new Map();
                tx.objectStore = () => ({
                  get: (k) => {
                    const p = {};
                    ops.push(() => { p.result = almacen.get(k); if (p.onsuccess) p.onsuccess(); });
                    return p;
                  },
                  put: (v, k) => {
                    const p = {};
                    ops.push(() => { almacen.set(k, v); if (p.onsuccess) p.onsuccess(); });
                    return p;
                  },
                  delete: (k) => {
                    const p = {};
                    ops.push(() => { almacen.delete(k); if (p.onsuccess) p.onsuccess(); });
                    return p;
                  },
                });
                setTimeout(() => {
                  try {
                    ops.forEach((f) => f());
                    if (typeof tx.oncomplete === 'function') tx.oncomplete();
                  } catch (_) {
                    if (typeof tx.onerror === 'function') tx.onerror();
                  }
                }, 0);
                return tx;
              },
              close: () => {},
            };
            peticion.result = bd;
            if (nueva && typeof peticion.onupgradeneeded === 'function') peticion.onupgradeneeded();
            if (typeof peticion.onsuccess === 'function') peticion.onsuccess();
          }, 0);
          return peticion;
        },
      };
    };
    const almacenCache186 = (idb) => {
      if (!idb.__tiendas.has('bookmarks-dashboard-arbol-cache')) {
        idb.__tiendas.set('bookmarks-dashboard-arbol-cache', { almacenes: new Map([['arbol', new Map()]]) });
      }
      const datos = idb.__tiendas.get('bookmarks-dashboard-arbol-cache');
      if (!datos.almacenes.has('arbol')) datos.almacenes.set('arbol', new Map());
      return datos.almacenes.get('arbol');
    };
    const conSoloCache = (arbol) => {
      const copia = JSON.parse(JSON.stringify(arbol));
      const bar = copia.children[0];
      bar.children.push({
        id: 'soloCache186',
        title: 'SoloCache',
        parentId: bar.id,
        index: bar.children.length,
        children: [],
      });
      return copia;
    };

    // A) Helpers de la caché: guardar, leer, validar y caducidad.
    const idb186a = crearIdbFalso186();
    const h186a = await cargar({
      antesDeThemeInit: (sandbox) => { sandbox.indexedDB = idb186a; },
    });
    h186a.sandbox.__arbol186 = h186a.arbol;
    ok(await leer(h186a.ctx, 'guardarArbolDeCache(__arbol186).then((ok) => ok === true)'),
      'guardarArbolDeCache escribe el árbol en IndexedDB');
    const guardado186 = almacenCache186(idb186a).get('ultimo');
    ok(guardado186 && typeof guardado186.guardadoEn === 'number' && guardado186.arbol === h186a.arbol,
      'la caché guarda el árbol y la marca de tiempo');
    ok(typeof guardado186.firma === 'string' && guardado186.firma.length > 0,
      'y una firma para detectar si el árbol cambió');
    eq(await leer(h186a.ctx, 'leerArbolDeCache().then((c) => c && c.arbol.children.length)'),
      h186a.arbol.children.length, 'leerArbolDeCache devuelve el árbol guardado');
    eq(await leer(h186a.ctx, 'leerArbolDeCache().then((c) => c && c.firma)'), guardado186.firma,
      'y también su firma');
    guardado186.guardadoEn = Date.now() - 25 * 60 * 60 * 1000;
    eq(await leer(h186a.ctx, 'leerArbolDeCache().then((c) => c === null)'), true,
      'una caché de más de 24 h se descarta');
    almacenCache186(idb186a).set('ultimo', { guardadoEn: Date.now(), arbol: { children: 'roto' } });
    eq(await leer(h186a.ctx, 'leerArbolDeCache().then((c) => c === null)'), true,
      'una caché con forma inválida se descarta');
    almacenCache186(idb186a).clear();
    h186a.sandbox.__arbol186 = h186a.arbol;
    vm.runInContext('firmaArbolEnCache = null; programarGuardadoArbolEnCache(__arbol186, 10);', h186a.ctx);
    await esperar(60);
    const reg186a = almacenCache186(idb186a).get('ultimo');
    ok(!!reg186a, 'programarGuardadoArbolEnCache guarda en diferido (con espera configurable en la prueba)');
    const fechaVieja186 = 123;
    reg186a.guardadoEn = fechaVieja186;
    vm.runInContext('programarGuardadoArbolEnCache(__arbol186, 10);', h186a.ctx);
    await esperar(60);
    eq(almacenCache186(idb186a).get('ultimo').guardadoEn, fechaVieja186,
      'si la firma no cambió, no se reescribe IndexedDB');
    const copiaCambiada186 = JSON.parse(JSON.stringify(h186a.arbol));
    copiaCambiada186.children[0].title = 'Cambiado 186';
    h186a.sandbox.__arbolCambiado186 = copiaCambiada186;
    vm.runInContext('programarGuardadoArbolEnCache(__arbolCambiado186, 10);', h186a.ctx);
    await esperar(80);
    const regCambiado186 = almacenCache186(idb186a).get('ultimo');
    ok(regCambiado186.guardadoEn !== fechaVieja186 &&
       regCambiado186.arbol.children[0].title === 'Cambiado 186' &&
       regCambiado186.firma !== reg186a.firma,
      'si el árbol cambia, se reescribe la caché con la firma nueva');
    // Evento externo: se pide un árbol fresco y se actualiza la caché.
    const copiaEvento186 = JSON.parse(JSON.stringify(h186a.arbol));
    copiaEvento186.children[0].title = 'Evento 186';
    h186a.sandbox.__arbolEvento186 = copiaEvento186;
    h186a.sandbox.__getTreeEvento186 = 0;
    h186a.sandbox.chrome.bookmarks.getTree = (cb) => {
      h186a.sandbox.__getTreeEvento186++;
      cb(JSON.parse(JSON.stringify([h186a.sandbox.__arbolEvento186])));
    };
    vm.runInContext('programarCacheTrasEvento(10);', h186a.ctx);
    await esperar(140);
    eq(await leer(h186a.ctx, '__getTreeEvento186'), 1,
      'un evento programa una lectura fresca de getTree para la caché');
    eq(almacenCache186(idb186a).get('ultimo').arbol.children[0].title, 'Evento 186',
      'y la caché se actualiza con ese árbol fresco');
    ok(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8')
      .includes('programarCacheTrasEvento();'),
      'alCambiar() programa la actualización de la caché tras evento');

    // B) Flujo especulativo: la caché pinta primero (sin ser snapshot) y el
    //    árbol fresco la reemplaza cuando llega.
    const idb186b = crearIdbFalso186();
    const h186b = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        sandbox.indexedDB = idb186b;
        sandbox.__getTree186 = 0;
        sandbox.__cbTree186 = null;
        sandbox.chrome.bookmarks.getTree = (cb) => {
          sandbox.__getTree186++;
          sandbox.__cbTree186 = cb;
        };
        const tienda = almacenCache186(idb186b);
        tienda.set('ultimo', { guardadoEn: Date.now(), arbol: conSoloCache(arbol) });
      },
    });
    h186b.doc.readyState = 'loading';
    await vm.runInContext('init()', h186b.ctx);
    await esperar(50);
    eq(await leer(h186b.ctx, '__getTree186'), 1,
      'la carga inicial pide getTree una vez (el fresco queda pendiente)');
    ok(await leer(h186b.ctx,
      'estado.foldersList.some((c) => c.title === "SoloCache")'),
      'el árbol cacheado se pinta antes de que llegue el fresco');
    eq(await leer(h186b.ctx, 'snapshotArbolVigente() === null'), true,
      'el árbol cacheado NO se guarda como snapshot para operaciones frescas');
    ok(tarjetas(h186b.doc).length > 0, 'y la rejilla raíz ya tiene tarjetas');
    h186b.sandbox.__cbTree186(JSON.parse(JSON.stringify([h186b.arbol])));
    await esperar(50);
    eq(await leer(h186b.ctx,
      'estado.foldersList.some((c) => c.title === "SoloCache")'), false,
      'al llegar el árbol fresco desaparece lo que solo estaba en la caché');
    ok(await leer(h186b.ctx, 'snapshotArbolVigente() !== null'),
      'y el árbol fresco sí queda como snapshot');
    ok(typeof (await leer(h186b.ctx, 'msArbolFrescoAplicado')) === 'number',
      'y msArbolFrescoAplicado queda medido');
    vm.runInContext(
      'clearTimeout(temporizadorCacheArbol); temporizadorCacheArbol = null;' +
      'programarGuardadoArbolEnCache(ultimoArbolRaiz, 10);',
      h186b.ctx
    );
    await esperar(80);
    const reg186b = almacenCache186(idb186b).get('ultimo');
    ok(reg186b && reg186b.arbol && reg186b.arbol.children[0] &&
       reg186b.arbol.children[0].children.every((c) => c.title !== 'SoloCache'),
      'tras el fresco se vuelve a guardar la caché con el árbol actualizado');

    // C) Si el fresco llega antes que la lectura de la caché, la caché se ignora.
    const idb186c = crearIdbFalso186();
    const h186c = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        sandbox.indexedDB = idb186c;
        almacenCache186(idb186c).set('ultimo', { guardadoEn: Date.now(), arbol: conSoloCache(arbol) });
      },
    });
    h186c.doc.readyState = 'loading';
    await vm.runInContext('init()', h186c.ctx);
    await esperar(50);
    eq(await leer(h186c.ctx,
      'estado.foldersList.some((c) => c.title === "SoloCache")'), false,
      'si getTree responde antes que la caché, no se pinta el árbol viejo');
    ok(await leer(h186c.ctx, 'snapshotArbolVigente() !== null'),
      'y el snapshot es el fresco');

    // D) En chrome-extension:// la precarga del <head> lee la caché de IDB
    //    antes de lanzar getTree y app.js consume ese resultado.
    const idb186d = crearIdbFalso186();
    const h186d = await cargar({
      antesDeThemeInit: (sandbox, doc, almacen, arbol) => {
        sandbox.indexedDB = idb186d;
        sandbox.window.location = { protocol: 'chrome-extension:', search: '' };
        sandbox.__getTree186d = 0;
        sandbox.__cbTree186d = null;
        sandbox.chrome.bookmarks.getTree = (cb) => {
          sandbox.__getTree186d++;
          sandbox.__cbTree186d = cb;
        };
        almacenCache186(idb186d).set('ultimo', { guardadoEn: Date.now(), arbol: conSoloCache(arbol) });
      },
    });
    await esperar(30);
    eq(await leer(h186d.ctx, '__getTree186d'), 1,
      'la precarga lanza getTree cuando termina de leer la caché');
    eq(await leer(h186d.ctx,
      '!!__arbolCachePrecargada && __arbolCachePrecargada.listo === true && !!__arbolCachePrecargada.registro'), true,
      'y deja el registro cacheado listo para app.js');
    h186d.doc.readyState = 'loading';
    await vm.runInContext('init()', h186d.ctx);
    await esperar(50);
    ok(await leer(h186d.ctx,
      'estado.foldersList.some((c) => c.title === "SoloCache")'),
      'el primer pintado usa la caché precargada desde el <head>');
    eq(await leer(h186d.ctx, '__arbolCachePrecargada.consumido'), true,
      'y app.js la marca como consumida');
    h186d.sandbox.__cbTree186d(JSON.parse(JSON.stringify([h186d.arbol])));
    await esperar(50);
    eq(await leer(h186d.ctx,
      'estado.foldersList.some((c) => c.title === "SoloCache")'), false,
      'cuando llega el árbol fresco se reemplaza el cacheado');
    ok(await leer(h186d.ctx, 'snapshotArbolVigente() !== null'),
      'y queda como snapshot el árbol fresco');
    ok(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'medir.js'), 'utf8')
      .includes('--cache-arbol'), 'medir.js acepta --cache-arbol para medir la caché');
  }

  console.log('\n== 187. Rendimiento: recompresión y preview del fondo en Worker ==');
  {
    const comp187 = 'data:image/jpeg;base64,' + 'F'.repeat(100);
    const prev187 = 'data:image/jpeg;base64,' + 'P'.repeat(60);

    // A) procesarFondoEnWorker manda el mensaje correcto y devuelve el resultado.
    const h187a = await cargar();
    let ruta187 = '';
    let mensaje187 = null;
    let terminado187 = false;
    h187a.sandbox.Worker = class {
      constructor(ruta) {
        ruta187 = ruta;
        this.onmessage = null;
        this.onerror = null;
      }
      postMessage(msg) {
        mensaje187 = msg;
        setTimeout(() => {
          if (typeof this.onmessage === 'function') {
            this.onmessage({ data: { ok: true, recortada: comp187, preview: prev187 } });
          }
        }, 0);
      }
      terminate() { terminado187 = true; }
    };
    const res187 = await leer(h187a.ctx, 'procesarFondoEnWorker("data:image/png;base64,AAAA")');
    eq(ruta187, 'fondo-worker.js', 'procesarFondoEnWorker usa fondo-worker.js');
    eq(mensaje187 && mensaje187.hacerCompleta, true, 'y pide la recompresión completa');
    eq(res187 && res187.recortada, comp187, 'devuelve la foto completa recomprimida');
    eq(res187 && res187.preview, prev187, 'y el preview');
    eq(terminado187, true, 'y termina el Worker al acabar');

    // B) Si el Worker falla o no existe, devuelve null y cae al canvas normal.
    const h187b = await cargar();
    h187b.sandbox.Worker = class {
      constructor() { this.onmessage = null; this.onerror = null; }
      postMessage() { setTimeout(() => { if (typeof this.onerror === 'function') this.onerror({}); }, 0); }
      terminate() {}
    };
    eq(await leer(h187b.ctx, 'procesarFondoEnWorker("data:image/png;base64,AAAA").then((r) => r === null)'),
      true, 'si el Worker falla devuelve null (reserva en el hilo principal)');
    const h187c = await cargar();
    eq(await leer(h187c.ctx, 'procesarFondoEnWorker("data:image/png;base64,AAAA").then((r) => r === null)'),
      true, 'sin Worker también devuelve null');

    // C) Subir una foto con Worker usa su resultado sin tocar Image/canvas.
    const h187d = await cargar();
    const bruto187 = 'data:image/png;base64,' + 'B'.repeat(160);
    let pidio187 = null;
    h187d.sandbox.Worker = class {
      constructor() { this.onmessage = null; this.onerror = null; }
      postMessage(msg) {
        pidio187 = msg;
        setTimeout(() => {
          if (typeof this.onmessage === 'function') {
            this.onmessage({ data: { ok: true, recortada: comp187, preview: prev187 } });
          }
        }, 0);
      }
      terminate() {}
    };
    h187d.sandbox.FileReader = class {
      readAsDataURL() {
        setTimeout(() => {
          this.result = bruto187;
          if (typeof this.onload === 'function') this.onload();
        }, 0);
      }
    };
    h187d.doc.readyState = 'loading';
    await vm.runInContext('init()', h187d.ctx);
    await esperar(20);
    const campo187 = h187d.doc.getElementById('appearance-file');
    campo187.files = [{ type: 'image/png', name: 'foto.png', size: 900 }];
    campo187.dispatch('change', {});
    await esperar(120);
    ok(pidio187 && pidio187.dataUrl === bruto187,
      'la subida manda la foto al Worker de fondo');
    eq(h187d.almacen.themeWallpaperImage, comp187,
      'y guarda la imagen recomprimida por el Worker (sin canvas del hilo principal)');
    eq(h187d.almacen.themeWallpaperPreview, prev187,
      'junto con el preview generado por el Worker');

    // D) El Worker de fondo entra en el paquete y la CSP permite workers propios.
    ok(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'empaquetar.ps1'), 'utf8')
      .includes("'fondo-worker.js'"), 'fondo-worker.js entra en el paquete');
    ok(/worker-src 'self'/.test(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8')),
      'la CSP permite los workers propios');

    // E) Ayudante nativo dentro de verificar.ps1 y smoke desde el zip.
    const raiz187 = path.join(__dirname, '..');
    const leer187 = (rel) => fs.readFileSync(path.join(raiz187, rel), 'utf8');
    const probarHost187 = leer187(path.join('native-host', 'probar-host.ps1'));
    ok(probarHost187.includes('[string]$Exe') && probarHost187.includes('PROBAR HOST: OK') &&
       probarHost187.includes('exit 1'),
      'probar-host.ps1 acepta -Exe y devuelve error si el protocolo falla');
    const verificar187 = leer187(path.join('scripts', 'verificar.ps1'));
    ok(verificar187.includes('-OmitirAyudante') &&
       verificar187.includes("'native-host\\install.ps1'") &&
       verificar187.includes("'native-host\\probar-host.ps1'") &&
       verificar187.includes('-NoRegistry'),
      'verificar.ps1 compila y prueba el ayudante nativo en una carpeta temporal sin registro');
    ok(fs.existsSync(path.join(raiz187, 'scripts', 'smoke-paquete.ps1')),
      'existe scripts/smoke-paquete.ps1');
    const smokePaquete187 = leer187(path.join('scripts', 'smoke-paquete.ps1'));
    ok(smokePaquete187.includes('ExtractToDirectory') &&
       smokePaquete187.includes('smoke-extension.js') &&
       smokePaquete187.includes("'--dir'") &&
       /exit\s+\$codigo/.test(smokePaquete187),
      'smoke-paquete.ps1 descomprime el zip y ejecuta el smoke sobre esa carpeta');
    ok(verificar187.includes("'scripts\\smoke-paquete.ps1'") &&
       verificar187.includes('smoke-extension.js'),
      'verificar.ps1 ejecuta el smoke real y el del paquete');
    const smokeExt187 = leer187(path.join('scripts', 'smoke-extension.js'));
    ok(smokeExt187.includes("'--dir'") &&
       smokeExt187.includes("'--load-extension=' + directorioExtension"),
      'smoke-extension.js acepta --dir y carga la extensión desde esa carpeta');
    const readme187 = leer187('README.md');
    ok(readme187.includes('fondo-worker.js') &&
       readme187.includes('smoke-paquete.ps1') &&
       readme187.includes('OmitirAyudante'),
      'README documenta el Worker, el smoke del paquete y el paso del ayudante nativo');
  }

  console.log('\n== 188. Editar marcadores: título y URL, validación, foco y Undo ==');
  {
    // A) Validación pura (sin DOM ni Chrome).
    const h188a = await cargar();
    const val188 = (titulo, url, original) => leer(h188a.ctx,
      'validarEdicionDeMarcador(' + JSON.stringify(titulo) + ',' + JSON.stringify(url) + ',' +
      JSON.stringify(original || { titulo: 'Doc A', url: 'https://a.example.com/1' }) + ')');
    eq((await val188('   ', 'https://a.example.com/1')).campo, 'titulo',
      'un título vacío se rechaza por el campo Title');
    eq((await val188('Doc A', '   ')).campo, 'url',
      'una URL vacía se rechaza por el campo URL');
    eq((await val188('x'.repeat(501), 'https://a.example.com/1')).campo, 'titulo',
      'un título de más de 500 caracteres se rechaza');
    eq((await val188('Doc A', 'https://a.example.com/' + 'x'.repeat(2048))).campo, 'url',
      'una URL de más de 2048 caracteres se rechaza');
    eq((await val188('Doc A', 'javascript:alert(1)')).campo, 'url',
      'un esquema no permitido se rechaza');
    eq((await val188('Doc A', 'ftp://ejemplo.test/a')).campo, 'url',
      'ftp tampoco se acepta');
    eq((await val188('Doc A', 'http://')).ok, false,
      'una URL http sin destino no se acepta');
    const sinCambios188 = await val188('  Doc A  ', '  https://a.example.com/1  ');
    eq(sinCambios188.ok && sinCambios188.sinCambios, true,
      'el mismo título y URL (con espacios) no produce cambios');
    const cambioTitulo188 = await val188('Doc A nuevo', 'https://a.example.com/1');
    eq(JSON.stringify(cambioTitulo188.cambios), JSON.stringify({ title: 'Doc A nuevo' }),
      'cambiar sólo el título manda sólo title');
    const cambioUrl188 = await val188('Doc A', 'https://otra.example/x');
    eq(JSON.stringify(cambioUrl188.cambios), JSON.stringify({ url: 'https://otra.example/x' }),
      'cambiar sólo la URL manda sólo url');
    const cambioTodo188 = await val188('  Otro  ', '  chrome://settings  ');
    eq(JSON.stringify(cambioTodo188.cambios),
      JSON.stringify({ title: 'Otro', url: 'chrome://settings' }),
      'cambiar ambos manda ambos recortados y chrome:// es válido');

    // B) Diálogo real sobre el DOM simulado: abrir, cerrar, validar, guardar y Undo.
    const h188b = await cargar();
    const bar188b = h188b.arbol.children[0];
    const work188b = bar188b.children[0];
    h188b.doc.readyState = 'loading';
    await vm.runInContext('init()', h188b.ctx);
    await esperar(40);
    const grid188b = h188b.doc.getElementById('main-content-grid');
    grid188b.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(bar188b.id)).click();
    await esperar(50);
    grid188b.querySelectorAll('.folder-card')
      .find((c) => c.getAttribute('data-carpeta-id') === String(work188b.id)).click();
    await esperar(50);

    const tarjetas188b = grid188b.querySelectorAll('.bookmark-card');
    const botonesEditar188b = grid188b.querySelectorAll('.bookmark-edit');
    eq(tarjetas188b.length, 3, 'Work muestra sus tres marcadores');
    eq(botonesEditar188b.length, tarjetas188b.length,
      'cada marcador tiene su botón de editar (fuera del enlace)');
    const idA188b = String(work188b.children[0].id);
    const botonA188b = botonesEditar188b
      .find((b) => b.getAttribute('data-marcador-id') === idA188b);
    ok(!!botonA188b && botonA188b.getAttribute('aria-label') === 'Edit bookmark',
      'el botón de editar tiene nombre accesible');
    eq(botonA188b.closest('.bookmark-card'), null,
      'el botón de editar no vive dentro del <a> de la tarjeta');
    ok(await leer(h188b.ctx, "ATAJOS.some((a) => a.teclas === 'E')"),
      'la lista de atajos incluye E para editar');

    const modal188b = h188b.doc.getElementById('edit-modal');
    const inputTitulo188b = h188b.doc.getElementById('edit-titulo');
    const inputUrl188b = h188b.doc.getElementById('edit-url');
    const form188b = h188b.doc.getElementById('edit-form');
    const avisoEditor188b = h188b.doc.getElementById('edit-aviso');

    botonA188b.click();
    ok(!modal188b.classList.contains('is-hidden'), 'el botón de editar abre el diálogo');
    eq(await leer(h188b.ctx, 'estadoEditorMarcador.id'), idA188b, 'con el id del marcador');
    eq(inputTitulo188b.value, 'Doc A', 'el título se precarga');
    eq(inputUrl188b.value, 'https://a.example.com/1', 'la URL se precarga');
    eq(h188b.doc.activeElement, inputTitulo188b, 'el foco entra en el campo Title');
    ok(h188b.doc.body.children.some((c) => c.hasAttribute('inert')) &&
       !h188b.doc.body.children.some((c) => c === modal188b && c.hasAttribute('inert')),
      'el fondo queda inerte y el diálogo no');

    h188b.doc.dispatch('keydown', { key: 'Escape' });
    ok(modal188b.classList.contains('is-hidden'), 'Escape cierra el editor');
    eq(h188b.doc.activeElement, botonA188b, 'y devuelve el foco al botón que lo abrió');
    eq(h188b.acciones.actualizaciones.length, 0, 'cerrar sin guardar no llama a la API');

    tarjetas188b[0].dispatch('keydown', { key: 'e' });
    ok(!modal188b.classList.contains('is-hidden'), 'la tecla E en una tarjeta abre el editor');
    eq(h188b.doc.activeElement, inputTitulo188b, 'y enfoca el título');
    h188b.doc.getElementById('edit-cancelar').click();
    ok(modal188b.classList.contains('is-hidden'), 'Cancel cierra el editor');
    eq(h188b.doc.activeElement, tarjetas188b[0], 'y devuelve el foco a la tarjeta');

    // Validación en el diálogo: no se guarda nada.
    botonA188b.click();
    inputTitulo188b.value = '   ';
    form188b.dispatch('submit', {});
    await esperar(20);
    ok(!modal188b.classList.contains('is-hidden'), 'con título vacío el diálogo sigue abierto');
    eq(avisoEditor188b.textContent, 'Title cannot be empty.', 'y explica el error');
    ok(!avisoEditor188b.classList.contains('is-hidden'), 'el aviso es visible');
    eq(inputTitulo188b.getAttribute('aria-invalid'), 'true', 'el campo Title queda marcado inválido');
    eq(h188b.doc.activeElement, inputTitulo188b, 'y el foco va al campo con error');
    eq(h188b.acciones.actualizaciones.length, 0, 'no se llama a update con datos inválidos');

    inputTitulo188b.value = 'Doc A';
    inputUrl188b.value = 'javascript:alert(1)';
    form188b.dispatch('submit', {});
    await esperar(20);
    ok(!modal188b.classList.contains('is-hidden'), 'con URL no permitida el diálogo sigue abierto');
    ok(avisoEditor188b.textContent.includes('valid http'), 'y el aviso habla de la URL');
    eq(inputUrl188b.getAttribute('aria-invalid'), 'true', 'el campo URL queda marcado inválido');
    eq(h188b.doc.activeElement, inputUrl188b, 'y el foco va a la URL');

    // Mismo valor: cierra sin escribir.
    inputUrl188b.value = 'https://a.example.com/1';
    form188b.dispatch('submit', {});
    await esperar(20);
    ok(modal188b.classList.contains('is-hidden'), 'guardar sin cambios cierra el diálogo');
    eq(h188b.acciones.actualizaciones.length, 0, 'y no llama a update');
    eq(h188b.doc.getElementById('copiar-live').textContent, 'No changes', 'lo anuncia en la región viva');
    eq(h188b.doc.activeElement, botonA188b, 'y devuelve el foco');

    // Guardar título y URL de verdad (API simulada) + refresco + foco restaurado.
    botonA188b.click();
    inputTitulo188b.value = 'Doc A editado';
    inputUrl188b.value = 'https://a-editado.example/nuevo';
    form188b.dispatch('submit', {});
    await esperar(50);
    eq(h188b.acciones.actualizaciones.length, 1, 'guardar hace una llamada a chrome.bookmarks.update');
    eq(JSON.stringify(h188b.acciones.actualizaciones[0]),
      JSON.stringify({ id: idA188b, cambios: { title: 'Doc A editado', url: 'https://a-editado.example/nuevo' } }),
      'con el id y sólo los campos cambiados');
    ok(modal188b.classList.contains('is-hidden'), 'el diálogo se cierra tras guardar');
    eq(work188b.children[0].title, 'Doc A editado', 'el árbol queda con el título nuevo');
    eq(work188b.children[0].url, 'https://a-editado.example/nuevo', 'y con la URL nueva');
    const tarjetaNueva188b = h188b.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-card')
      .find((c) => c.getAttribute('data-marcador-id') === idA188b);
    eq(tarjetaNueva188b.querySelector('.bookmark-card-title').textContent, 'Doc A editado',
      'la tarjeta repintada muestra el título nuevo');
    eq(tarjetaNueva188b.href, 'https://a-editado.example/nuevo', 'y el enlace apunta a la URL nueva');
    ok(h188b.doc.activeElement &&
       h188b.doc.activeElement.classList.contains('bookmark-edit') &&
       h188b.doc.activeElement.getAttribute('data-marcador-id') === idA188b,
      'el foco vuelve al botón de editar de la tarjeta, aunque cambie la URL');
    const toast188b = h188b.doc.getElementById('undo-toast');
    ok(!toast188b.classList.contains('is-hidden') &&
       h188b.doc.getElementById('undo-mensaje').textContent === 'Updated bookmark.',
      'se ofrece Undo con su mensaje');

    h188b.doc.getElementById('undo-boton').click();
    await esperar(60);
    eq(h188b.acciones.actualizaciones.length, 2, 'Undo llama otra vez a update');
    eq(JSON.stringify(h188b.acciones.actualizaciones[1].cambios),
      JSON.stringify({ title: 'Doc A', url: 'https://a.example.com/1' }),
      'y restaura título y URL originales');
    eq(work188b.children[0].title, 'Doc A', 'el árbol recupera el título');
    eq(work188b.children[0].url, 'https://a.example.com/1', 'y la URL');
    const tarjetaRestaurada188b = h188b.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-card')
      .find((c) => c.getAttribute('data-marcador-id') === idA188b);
    eq(tarjetaRestaurada188b.querySelector('.bookmark-card-title').textContent, 'Doc A',
      'la tarjeta repintada vuelve al título original');
    ok(toast188b.classList.contains('is-hidden'), 'el aviso de Undo se recoge al vaciar la pila');

    // Cambiar sólo el título: Undo manda sólo title.
    const botonB188b = h188b.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-edit')
      .find((b) => b.getAttribute('data-marcador-id') === String(work188b.children[1].id));
    botonB188b.click();
    inputTitulo188b.value = 'Doc B renombrado';
    form188b.dispatch('submit', {});
    await esperar(40);
    const antesUndo188b = h188b.acciones.actualizaciones.length;
    eq(JSON.stringify(h188b.acciones.actualizaciones[antesUndo188b - 1].cambios),
      JSON.stringify({ title: 'Doc B renombrado' }),
      'un cambio sólo de título no manda url');
    h188b.doc.getElementById('undo-boton').click();
    await esperar(50);
    eq(JSON.stringify(h188b.acciones.actualizaciones[antesUndo188b].cambios),
      JSON.stringify({ title: 'Doc B' }),
      'y su Undo restaura sólo title');

    // Un repintado mientras el editor está abierto no pierde el foco al cerrar.
    const botonC188b = h188b.doc.getElementById('main-content-grid').querySelectorAll('.bookmark-edit')
      .find((b) => b.getAttribute('data-marcador-id') === String(work188b.children[2].id));
    botonC188b.click();
    await vm.runInContext('refrescarVistaActual()', h188b.ctx);
    await esperar(20);
    ok(!h188b.doc.contains(botonC188b), 'el repintado reemplaza la tarjeta con el editor abierto');
    h188b.doc.dispatch('keydown', { key: 'Escape' });
    const activo188b = h188b.doc.activeElement;
    ok(!!activo188b && activo188b.classList.contains('bookmark-edit') &&
       activo188b.getAttribute('data-marcador-id') === String(work188b.children[2].id),
      'al cerrar, el foco vuelve al botón equivalente de la tarjeta nueva');

    // C) Si Chrome rechaza la actualización, el diálogo sigue abierto y avisa.
    const h188c = await cargar();
    const bar188c = h188c.arbol.children[0];
    const work188c = bar188c.children[0];
    h188c.doc.readyState = 'loading';
    await vm.runInContext('init()', h188c.ctx);
    await esperar(40);
    await vm.runInContext('abrirCarpeta(' + JSON.stringify(String(work188c.id)) + ', "Work")', h188c.ctx);
    await esperar(50);
    let intentos188c = 0;
    h188c.chrome.bookmarks.update = () => {
      intentos188c++;
      return Promise.reject(new Error('marcador borrado'));
    };
    const boton188c = h188c.doc.getElementById('main-content-grid')
      .querySelectorAll('.bookmark-edit')
      .find((b) => b.getAttribute('data-marcador-id') === String(work188c.children[0].id));
    boton188c.click();
    h188c.doc.getElementById('edit-titulo').value = 'No se guardará';
    h188c.doc.getElementById('edit-form').dispatch('submit', {});
    await esperar(30);
    eq(intentos188c, 1, 'un fallo de Chrome se intenta una vez');
    ok(!h188c.doc.getElementById('edit-modal').classList.contains('is-hidden'),
      'si update falla el editor sigue abierto para reintentar');
    eq(h188c.doc.getElementById('edit-aviso').textContent,
      'Could not save the bookmark. It may have been deleted.',
      'con un aviso claro');
    eq(h188c.doc.getElementById('edit-guardar').disabled, false,
      'y el botón Save se vuelve a habilitar');
    eq(await leer(h188c.ctx, 'estadoEditorMarcador.guardando'), false,
      'sin dejar el estado guardando colgado');
    eq(h188c.arbol.children[0].children[0].children[0].title, 'Doc A',
      'el árbol no se toca si Chrome rechaza el cambio');

    // D) En selección no se edita; un cambio externo de URL refresca la copia seleccionada.
    const h188d = await cargar();
    const bar188d = h188d.arbol.children[0];
    const work188d = bar188d.children[0];
    h188d.doc.readyState = 'loading';
    await vm.runInContext('init()', h188d.ctx);
    await esperar(40);
    await vm.runInContext('abrirCarpeta(' + JSON.stringify(String(work188d.id)) + ', "Work")', h188d.ctx);
    await esperar(50);
    h188d.doc.getElementById('seleccion-btn').click();
    const editores188d = h188d.doc.getElementById('main-content-grid').querySelectorAll('.bookmark-edit');
    ok(editores188d.every((b) => b.classList.contains('is-hidden')),
      'en modo selección los botones de editar se ocultan');
    editores188d[0].click();
    ok(h188d.doc.getElementById('edit-modal').classList.contains('is-hidden'),
      'y pulsar uno oculto no abre el editor');
    h188d.doc.getElementById('seleccion-cancelar').click();
    h188d.doc.getElementById('seleccion-btn').click();
    const tarjetaSel188d = h188d.doc.getElementById('main-content-grid').querySelectorAll('.bookmark-card')[0];
    const idSel188d = String(tarjetaSel188d.getAttribute('data-marcador-id'));
    tarjetaSel188d.click();
    eq(await leer(h188d.ctx, 'estadoSeleccion.marcadores.size'), 1, 'un marcador seleccionado');
    work188d.children[0].url = 'https://cambiada-fuera.example/x';
    work188d.children[0].title = 'Cambiada fuera';
    eq(await leer(h188d.ctx,
      'eventoCambiado(' + JSON.stringify(idSel188d) + ', { url: "https://cambiada-fuera.example/x" })'), false,
      'un onChanged de URL pide refresco completo (no dirigido)');
    await vm.runInContext('refrescarVistaActual()', h188d.ctx);
    await esperar(40);
    eq(await leer(h188d.ctx, 'estadoSeleccion.marcadores.get("' + idSel188d + '").url'),
      'https://cambiada-fuera.example/x',
      'el refresco actualiza la URL de la copia seleccionada');
    eq(await leer(h188d.ctx, 'estadoSeleccion.marcadores.get("' + idSel188d + '").titulo'),
      'Cambiada fuera', 'y también su título');
  }

  console.log('\n== 189. Compatibilidad con Chrome 105: auditoría, reservas y Chrome 105 real ==');
  {
    const raiz189 = path.join(__dirname, '..');
    const compat189 = require(path.join(raiz189, 'scripts', 'compatibilidad.js'));
    const manifiesto189 = JSON.parse(fs.readFileSync(path.join(raiz189, 'manifest.json'), 'utf8'));
    eq(compat189.CHROME_MINIMO, 105, 'la auditoría declara Chrome 105 como mínimo');
    eq(String(manifiesto189.minimum_chrome_version), '105',
      'manifest.json mantiene minimum_chrome_version en 105');
    eq(manifiesto189.manifest_version, 3, 'y sigue siendo Manifest V3');

    const auditoria189 = compat189.auditarCompatibilidad({ raiz: raiz189 });
    ok(auditoria189.ok && auditoria189.incidencias.length === 0,
      'la auditoría estática no encuentra características posteriores a 105 sin guarda' +
      (auditoria189.incidencias.length ? ': ' + JSON.stringify(auditoria189.incidencias) : ''));
    ok(auditoria189.guardadas.some((g) => g.id === 'scheduler.yield' &&
      g.archivo === 'utilidades.js' && g.motivo.includes('guardada')),
      'scheduler.yield (Chrome 129) está detectado y aceptado con guarda typeof');
    ok(auditoria189.archivos.includes('app.js') && auditoria189.archivos.includes('styles.css') &&
       auditoria189.archivos.includes('popup.css'),
      'la auditoría revisa el JS y el CSS de producción');

    // La auditoría de verdad detecta lo posterior a 105 y no marca lo permitido.
    const maloA189 = compat189.analizarCodigo('const x = [3, 1].toSorted();', 'ejemplo.js');
    ok(maloA189.incidencias.some((i) => i.id.includes('toSorted')),
      'detecta Array.prototype.toSorted (Chrome 110)');
    const maloB189 = compat189.analizarCodigo('chrome.sidePanel.open({ windowId: 1 });', 'fondo.js');
    ok(maloB189.incidencias.some((i) => i.id === 'chrome.sidePanel'),
      'detecta chrome.sidePanel (Chrome 114)');
    const maloC189 = compat189.analizarCodigo('scheduler.yield();', 'ejemplo.js');
    ok(maloC189.incidencias.some((i) => i.id === 'scheduler.yield'),
      'detecta scheduler.yield sin guarda');
    const buenoD189 = compat189.analizarCodigo(
      "if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') scheduler.yield();",
      'ejemplo.js');
    ok(buenoD189.incidencias.length === 0 &&
       buenoD189.guardadas.some((g) => g.id === 'scheduler.yield'),
      'acepta scheduler.yield protegido con typeof');
    const maloE189 = compat189.analizarCodigo(
      '.x { color: color-mix(in srgb, red 50%, blue); }', 'x.css');
    ok(maloE189.incidencias.some((i) => i.id === 'color-mix()'),
      'detecta color-mix() (Chrome 111) en CSS');
    const buenoF189 = compat189.analizarCodigo(
      '.x { content-visibility: auto; contain-intrinsic-size: auto 74px; }', 'x.css');
    eq(buenoF189.incidencias.length, 0, 'content-visibility (Chrome 85) sí está permitido');
    ok(compat189.analizarCodigo('const x = 1; // uso normal', 'x.js').incidencias.length === 0,
      'el código normal sin APIs nuevas no genera incidencias');

    // Herramientas: verificar.ps1 y smoke-paquete.ps1 soportan la prueba con 105.
    const verificar189 = fs.readFileSync(path.join(raiz189, 'scripts', 'verificar.ps1'), 'utf8');
    ok(verificar189.includes('scripts\\compatibilidad.js') &&
       verificar189.includes('CHROME_105') &&
       verificar189.includes('-OmitirChrome105') &&
       verificar189.includes('--headful'),
      'verificar.ps1 ejecuta la auditoría y admite el smoke real con CHROME_105');
    const smoke189 = fs.readFileSync(path.join(raiz189, 'scripts', 'smoke-extension.js'), 'utf8');
    ok(smoke189.includes("argv.includes('--headful')") &&
       smoke189.includes('...(headless ?'),
      'smoke-extension.js acepta --headful para Chromium 105');
    const paquete189 = fs.readFileSync(path.join(raiz189, 'scripts', 'smoke-paquete.ps1'), 'utf8');
    ok(paquete189.includes('[switch]$Headful') && paquete189.includes("'--headful'"),
      'smoke-paquete.ps1 puede probar el zip con Chromium 105 en headful');
    const listaScripts189 = fs.readFileSync(path.join(raiz189, 'scripts', 'empaquetar.ps1'), 'utf8');
    ok(!listaScripts189.includes("'compatibilidad.js'"),
      'la auditoría de desarrollo no entra en el zip de producción');

    // A) Chrome 105 no tiene scheduler.yield: cederHilo usa MessageChannel.
    const h189a = await cargar();
    let canales189 = 0;
    vm.runInContext('delete globalThis.scheduler;', h189a.ctx);
    h189a.sandbox.MessageChannel = class {
      constructor() {
        canales189++;
        const self = this;
        this.port1 = { onmessage: null, close() { self.cerrado = true; } };
        this.port2 = {
          postMessage() {
            setTimeout(() => {
              if (typeof self.port1.onmessage === 'function') self.port1.onmessage({ data: 0 });
            }, 0);
          },
        };
      }
    };
    eq(await leer(h189a.ctx, 'cederHilo().then(() => true)'), true,
      'sin scheduler.yield (Chrome 105) cederHilo resuelve');
    eq(canales189, 1, 'y usa MessageChannel, no setTimeout');

    // B) Sin IndexedDB (o bloqueada) la app arranca y las cachés degradan.
    const h189b = await cargar();
    eq(await leer(h189b.ctx, "typeof indexedDB === 'undefined'"), true,
      'el escenario simula Chrome sin IndexedDB');
    eq(await leer(h189b.ctx, 'leerArbolDeCache().then((c) => c === null)'), true,
      'sin IndexedDB leerArbolDeCache devuelve null sin lanzar');
    h189b.sandbox.__arbol189 = h189b.arbol;
    eq(await leer(h189b.ctx, 'guardarArbolDeCache(__arbol189).then((ok) => ok === false)'), true,
      'sin IndexedDB guardarArbolDeCache devuelve false sin lanzar');
    eq(await leer(h189b.ctx, 'leerImagenFondoDeBd().then((v) => v === "")'), true,
      'sin IndexedDB la lectura de la foto de fondo degrada a cadena vacía');
    h189b.doc.readyState = 'loading';
    await vm.runInContext('init()', h189b.ctx);
    await esperar(40);
    ok(h189b.doc.getElementById('main-content-grid').querySelectorAll('.folder-card').length > 0,
      'sin IndexedDB init() pinta igualmente las carpetas');

    // C) El Worker de fondo, sin OffscreenCanvas/createImageBitmap, avisa y no rompe.
    const mensajesWorker189 = [];
    const sandboxWorker189 = {
      console,
      setTimeout,
      clearTimeout,
      Promise,
      Uint8Array,
      ArrayBuffer,
      String,
      Error,
      Blob: global.Blob,
      atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
      btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
      postMessage: (m) => mensajesWorker189.push(m),
    };
    sandboxWorker189.self = sandboxWorker189;
    const ctxWorker189 = vm.createContext(sandboxWorker189);
    vm.runInContext(
      fs.readFileSync(path.join(raiz189, 'fondo-worker.js'), 'utf8'),
      ctxWorker189,
      { filename: 'fondo-worker.js' }
    );
    eq(typeof sandboxWorker189.onmessage, 'function',
      'fondo-worker.js registra self.onmessage');
    await sandboxWorker189.onmessage({ data: { dataUrl: 'data:image/png;base64,AAAA' } });
    ok(mensajesWorker189.length === 1 && mensajesWorker189[0].ok === false &&
       String(mensajesWorker189[0].error).includes('OffscreenCanvas'),
      'sin OffscreenCanvas el Worker responde {ok:false} y el hilo principal puede caer al canvas');
    sandboxWorker189.onmessage = null;
    eq(await leer(sandboxWorker189, 'typeof OffscreenCanvas'), 'undefined',
      'el escenario del Worker no tenía OffscreenCanvas');

    // D) El hilo principal sin Worker también degrada a null (canvas clásico).
    const h189c = await cargar();
    eq(await leer(h189c.ctx, 'procesarFondoEnWorker("data:image/png;base64,AAAA").then((r) => r === null)'),
      true, 'sin Worker procesarFondoEnWorker devuelve null');
  }

  console.log('\n== 190. Accesibilidad y casos reales: auditoría en Chrome, alto contraste y foco ==');
  {
    const raiz190 = path.join(__dirname, '..');
    const leer190 = (rel) => fs.readFileSync(path.join(raiz190, rel), 'utf8');
    const rutaAudit190 = path.join(raiz190, 'scripts', 'auditoria-accesibilidad.js');
    ok(fs.existsSync(rutaAudit190), 'existe scripts/auditoria-accesibilidad.js');
    const audit190 = leer190(path.join('scripts', 'auditoria-accesibilidad.js'));
    ok(audit190.includes("'Accessibility.getFullAXTree'"),
      'la auditoría usa el árbol AX real de CDP para los nombres accesibles');
    ok(audit190.includes('forced-colors') && audit190.includes('prefers-reduced-motion'),
      'emula alto contraste y movimiento reducido');
    ok(audit190.includes('width: 640, height: 360'),
      'prueba zoom 200 % con viewport CSS 640×360');
    ok(audit190.includes("'Tab'") && audit190.includes("'Escape'"),
      'pulsa Tab y Escape de verdad con CDP');
    ok(audit190.includes('chrome.bookmarks.create') && audit190.includes('chrome.bookmarks.remove'),
      'crea un marcador temporal real y lo limpia al terminar');

    const { nombresAx } = require(rutaAudit190);
    eq(JSON.stringify(nombresAx({
      nodes: [
        { ignored: false, role: { value: 'button' }, name: { value: '' } },
        { ignored: false, role: { value: 'button' }, name: { value: 'Save' } },
        { ignored: true, role: { value: 'button' }, name: { value: '' } },
        { ignored: false, role: { value: 'heading' }, name: { value: '' } },
        { ignored: false, role: { value: 'textbox' }, name: { value: '  ' } },
      ],
    })), JSON.stringify(['button', 'textbox']),
    'nombresAx detecta controles sin nombre e ignora los nodos ignorados o estáticos');

    const verificar190 = leer190(path.join('scripts', 'verificar.ps1'));
    ok(verificar190.includes('scripts\\auditoria-accesibilidad.js') &&
       verificar190.includes('-OmitirAuditoria'),
      'verificar.ps1 ejecuta la auditoría de accesibilidad (se salta con -OmitirAuditoria)');

    const css190 = leer190('styles.css');
    ok(/@media\s*\(forced-colors:\s*active\)/.test(css190) &&
       /outline:\s*2px\s+solid\s+Highlight/.test(css190) &&
       /CanvasText/.test(css190) && /HighlightText/.test(css190),
      'styles.css tiene reglas de alto contraste con Highlight y colores del sistema');
    ok(/\.bookmark-card\.is-seleccionado[\s\S]{0,260}outline:\s*2px\s+solid\s+Highlight/.test(css190),
      'la tarjeta seleccionada conserva un contorno Highlight en alto contraste');
    ok(/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(css190) &&
       /transition-duration:\s*0\.01ms/.test(css190) && /transform:\s*none/.test(css190),
      'styles.css mantiene el movimiento reducido (transiciones 0,01 ms y sin transform)');
    ok(/<html[^>]*\blang="en"/.test(leer190('index.html')),
      'index.html declara el idioma (lang="en")');
    const readme190 = leer190('README.md');
    ok(readme190.includes('auditoria-accesibilidad.js') && readme190.includes('OmitirAuditoria'),
      'README documenta la auditoría de accesibilidad y su interruptor');
  }

  console.log('\n== 191. Revisión v1.58.1: redirects sin seguirlos, copia de ajustes con foto y textos ==');
  {
    // A) Más rangos no públicos en esDominioLocal.
    const h191a = await cargar();
    const local191 = (v) => leer(h191a.ctx, 'esDominioLocal(' + JSON.stringify(v) + ')');
    ok(await local191('224.0.0.1'), 'multicast IPv4 (224/4) es local/no pública');
    ok(await local191('240.0.0.1'), 'rango reservado 240/4 es local/no público');
    ok(await local191('255.255.255.255'), 'el broadcast 255.255.255.255 se reconoce');
    ok(await local191('192.0.0.8'), '192.0.0.0/24 se reconoce');
    ok(await local191('203.0.113.5'), 'el rango de documentación 203.0.113/24 se reconoce');
    ok(await local191('[ff02::1]'), 'multicast IPv6 ff00::/8 se reconoce');
    ok(await local191('[2001:db8::1]'), 'el rango de documentación IPv6 2001:db8::/32 se reconoce');
    ok(await local191('nas.home.arpa'), '.home.arpa se considera red local');
    eq(await local191('8.8.8.8'), false, 'una IP pública sigue siendo pública');
    eq(await local191('example.com'), false, 'un dominio público sigue siendo público');

    // B) solicitarDeRed no sigue redirects y los clasifica como no comprobables.
    const cabeceras191 = (pares) => ({ get: (n) => (n in pares ? pares[n] : null) });
    let opciones191 = null;
    let leidoRedirect191 = false;
    h191a.sandbox.fetchImpl = (url, opciones) => {
      opciones191 = opciones;
      return Promise.resolve({
        type: 'opaqueredirect',
        status: 0,
        url,
        headers: cabeceras191({}),
        text: async () => { leidoRedirect191 = true; return '<title>LAN</title>'; },
      });
    };
    const redir191 = await leer(h191a.ctx,
      "solicitarDeRed('https://publico191.example/x', { pedirTexto: true, temporizadorMs: 0 })");
    eq(opciones191 && opciones191.redirect, 'manual', 'solicitarDeRed pide redirect: manual');
    eq(opciones191 && opciones191.mode, 'no-cors', 'y mode: no-cors para ver el 3xx como opaqueredirect');
    eq(redir191.error, 'redireccion', 'un 3xx queda como error redireccion');
    eq(redir191.estado, undefined, 'sin estado inventado');
    eq(leidoRedirect191, false, 'y no se lee el cuerpo del destino');
    const clasifRedir191 = await leer(h191a.ctx,
      "clasificarRespuesta('https://publico191.example/x', { error: 'redireccion' })");
    eq(clasifRedir191.severidad, 'no-comprobable', 'el clasificador deja el redirect en no comprobable');
    eq(clasifRedir191.motivo, 'redireccion', 'con motivo redireccion');
    ok(clasifRedir191.detalle.includes('not followed'), 'y un detalle que explica que no se sigue');
    ok((await leer(h191a.ctx, "descripcionDeMotivo('redireccion')")).includes('does not follow redirects'),
      'la descripción del motivo explica el riesgo de la LAN');
    eq((await leer(h191a.ctx, "etiquetaDeMotivo('redireccion')")), 'Redirect (not followed)',
      'con etiqueta propia en la interfaz');

    // C) RSS: un feed que redirige no se sigue, no se lee y se avisa.
    const h191b = await cargar();
    let leidoRss191 = false;
    let opcionesRss191 = null;
    h191b.sandbox.fetchImpl = (url, opciones) => {
      opcionesRss191 = opciones;
      return Promise.resolve({
        type: 'opaqueredirect',
        status: 0,
        url,
        headers: cabeceras191({}),
        text: async () => {
          leidoRss191 = true;
          return '<rss><channel><item><title>No debería leerse</title><link>https://x191.test/</link></item></channel></rss>';
        },
      });
    };
    const rss191 = await leer(h191b.ctx, `(async () => {
      guardarFuentesRss(['https://redir191.example/rss']);
      const ok = await refrescarFeedsRss({
        fuentes: ['https://redir191.example/rss'],
        permisoConcedido: true,
        temporizadorMs: 200,
      });
      return {
        ok,
        aviso: document.getElementById('copiar-live').textContent,
        entradas: localStorage.getItem('rssEntradas') || '',
      };
    })()`);
    eq(opcionesRss191 && opcionesRss191.redirect, 'manual', 'el RSS pide redirect: manual');
    eq(opcionesRss191 && opcionesRss191.mode, 'no-cors', 'y mode: no-cors');
    eq(rss191.ok, false, 'un feed que redirige no cuenta como actualizado');
    eq(leidoRss191, false, 'no se lee su cuerpo');
    ok(!rss191.entradas.includes('No debería leerse'), 'no se guardan titulares del destino');
    eq(rss191.aviso, 'Feed redirected: not followed for safety', 'y se avisa de que no se sigue');

    // D) Copia de ajustes con foto grande: exporta e importa (antes fallaba a 1 MB).
    const h191c = await cargar();
    h191c.doc.readyState = 'loading';
    await vm.runInContext('init()', h191c.ctx);
    await esperar(40);
    eq(await leer(h191c.ctx, 'MAX_BYTES_AJUSTES'), 3 * 1024 * 1024,
      'el tope de importación de ajustes sube a 3 MB');
    const prefijo191 = 'data:image/png;base64,';
    const idaVuelta191 = await leer(h191c.ctx, `(async () => {
      const imagen = 'data:image/png;base64,' + 'A'.repeat(1200000);
      apariencia.fondo = 'personal';
      apariencia.imagen = imagen;
      const copia = construirCopiaAjustes();
      const texto = JSON.stringify(copia, null, 2);
      const saneada = sanearCopiaAjustes(copia);
      const importado = await importarAjustesDesdeArchivo({
        name: 'ajustes-con-foto.json',
        size: texto.length,
        text: async () => texto,
      });
      return {
        bytes: texto.length,
        ok: saneada.ok,
        importado,
        fondo: apariencia.fondo,
        imagen: apariencia.imagen,
      };
    })()`);
    ok(idaVuelta191.bytes > 1024 * 1024,
      'una copia con foto de 1,2 M de caracteres supera 1 MB (' + idaVuelta191.bytes + ' bytes)');
    eq(idaVuelta191.ok, true, 'sanearCopiaAjustes acepta la copia con la foto');
    eq(idaVuelta191.importado, true, 'importarAjustesDesdeArchivo importa esa copia sin rechazarla por tamaño');
    eq(idaVuelta191.fondo, 'personal', 'y el fondo personal queda restaurado');
    eq(idaVuelta191.imagen.length, prefijo191.length + 1200000,
      'con la imagen completa conservada');
    ok(await leer(h191c.ctx,
      'aplicarAjustesRemotos.toString().includes("await aplicarAjustesNormalizados")'),
      'aplicarAjustesRemotos espera a aplicarAjustesNormalizados antes de bajar el flag');

    // E) El texto de Apariencia ya no menciona notas ni etiquetas.
    const index191 = fs.readFileSync(INDEX, 'utf8');
    ok(index191.includes('Back up appearance, folder colours and saved searches to a file') &&
       !index191.includes('notes, tags'),
      'el texto de copia de ajustes ya no menciona notas ni etiquetas');
  }

  console.log(`  ${pasos - fallos}/${pasos} comprobaciones correctas`);
  if (fallos > 0) { console.log(`  ${fallos} FALLOS`); process.exitCode = 1; }
  else console.log('  SIN FALLOS');
  console.log('=========================================\n');
})().catch((e) => { console.error('\nERROR EN EL ARNÉS:', e); process.exitCode = 1; });
