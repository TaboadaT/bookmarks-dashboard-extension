/*
 * Cuentas y aplicaciones de Google de Bookmarks Dashboard (panel de la esquina
 * superior derecha).
 *
 * Script clásico DIFERIDO: se pide en idle (para que el avatar de la cabecera
 * y el panel estén listos sin un gesto) o al pulsar el avatar si aún no ha
 * llegado. Usa en tiempo de ejecución los globales del núcleo (estado.cuentas,
 * abrirUrl, crearElemento...).
 */

// ------------------------------------- Cuentas y aplicaciones de Google

/*
 * Chrome enseña su selector de cuenta en la esquina superior derecha de la
 * página nueva, pero es INTERFAZ DEL NAVEGADOR: la dibuja el WebUI interno de
 * chrome://newtab. Una extensión que reemplaza la NTP no puede dibujarla, y no
 * existe ninguna API pública que devuelva la lista de cuentas del perfil.
 *
 * `chrome.identity.getProfileUserInfo()` sí existe, pero exige el permiso
 * "identity.email", sólo devuelve la cuenta PRINCIPAL y ni siquiera da el
 * avatar. Además, una cuenta secundaria no se puede ni detectar.
 *
 * Lo que sí se puede -y es lo que hace este panel- es:
 *   1) Que el usuario configure sus cuentas (con su correo, para que los
 *      enlaces apunten a la cuenta correcta aunque se reordene el inicio de
 *      sesión en el navegador).
 *   2) Abrir cada aplicación de Google con la cuenta seleccionada.
 *
 * Formas que acepta Google para elegir cuenta:
 *   - "/u/N/"   (ruta): Gmail, Drive, Calendar, Photos. N es el índice de la
 *     cuenta: 0 para la primera con la que se inició sesión.
 *   - "?authuser=X" (query): el resto. X admite un índice o un CORREO, y el
 *     correo es más robusto porque no cambia si el orden de las cuentas cambia.
 */

const CLAVE_CUENTAS = 'googleCuentas';
const CUENTAS_MAX = 6;

const APLICACIONES_GOOGLE = [
  { id: 'gmail', nombre: 'Gmail', base: 'https://mail.google.com/', ruta: 'mail/u/{n}/', color: '#ea4335', icono: 'gmail' },
  { id: 'drive', nombre: 'Drive', base: 'https://drive.google.com/', ruta: 'drive/u/{n}/', color: '#4285f4', icono: 'drive' },
  { id: 'calendar', nombre: 'Calendar', base: 'https://calendar.google.com/', ruta: 'calendar/u/{n}/', color: '#4285f4', icono: 'calendar' },
  { id: 'photos', nombre: 'Photos', base: 'https://photos.google.com/', ruta: 'u/{n}/', color: '#fbbc04', icono: 'photos' },
  { id: 'chat', nombre: 'Chat', base: 'https://chat.google.com/', color: '#34a853', icono: 'chat' },
  { id: 'meet', nombre: 'Meet', base: 'https://meet.google.com/', color: '#00832d', icono: 'meet' },
  { id: 'keep', nombre: 'Keep', base: 'https://keep.google.com/', color: '#f4b400', icono: 'keep' },
  { id: 'tasks', nombre: 'Tasks', base: 'https://tasks.google.com/', color: '#4285f4', icono: 'tasks' },
  { id: 'contacts', nombre: 'Contacts', base: 'https://contacts.google.com/', color: '#4285f4', icono: 'contacts' },
  { id: 'maps', nombre: 'Maps', base: 'https://maps.google.com/', color: '#34a853', icono: 'maps' },
  { id: 'youtube', nombre: 'YouTube', base: 'https://www.youtube.com/', color: '#ff0000', icono: 'youtube' },
  { id: 'classroom', nombre: 'Classroom', base: 'https://classroom.google.com/', color: '#0f9d58', icono: 'classroom' },
  { id: 'translate', nombre: 'Translate', base: 'https://translate.google.com/', color: '#4285f4', icono: 'translate' },
  { id: 'news', nombre: 'News', base: 'https://news.google.com/', color: '#4285f4', icono: 'news' },
  { id: 'books', nombre: 'Books', base: 'https://books.google.com/', color: '#4285f4', icono: 'books' },
  { id: 'cloud', nombre: 'Cloud', base: 'https://console.cloud.google.com/', color: '#4285f4', icono: 'cloud' },
];

/* Iconos de trazo, viewBox 0 0 24 24. */
const ICONOS_APP = {
  gmail: 'M3 5h18v14H3V5zM3 5l9 7 9-7',
  drive: 'M12 3 22 20H2L12 3zM7.5 11.5h9',
  calendar: 'M5 5h14v15H5V5zM5 10h14M9 3v4M15 3v4',
  photos: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11zM9.5 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0z',
  chat: 'M4 4h16v11H10l-6 4V4z',
  meet: 'M3 6h12v12H3V6zM15 10l6-3v10l-6-3z',
  keep: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z',
  tasks: 'M4 12.5l5 5L20 6.5M4 20h16',
  contacts: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  maps: 'M12 22s7-7.1 7-12a7 7 0 1 0-14 0c0 4.9 7 12 7 12zM9.5 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0z',
  youtube: 'M21 8s-.2-1.4-.8-2c-.8-.8-1.6-.8-2-.9C16 5 12 5 12 5s-4 0-6.2.1c-.4.1-1.2.1-2 .9-.6.6-.8 2-.8 2S3 9.5 3 11v2c0 1.5.2 3 .2 3s.2 1.4.8 2c.8.8 1.8.8 2.2.9 1.6.1 6.2.1 6.2.1s4 0 6.2-.1c.4-.1 1.2-.1 2-.9.6-.6.8-2 .8-2s.2-1.5.2-3v-2c0-1.5-.2-3-.2-3zM10 9l5 3-5 3V9z',
  classroom: 'M12 4 2 9l10 5 10-5-10-5zM6 11.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5',
  translate: 'M3 6h9M7.5 4v2M6 6c0 4-2 7-4 8M9 6c0 3 .8 5 2.5 6M13 21l4-10 4 10M15 17h4',
  news: 'M4 4h13v16H4V4zM17 8h3v9a2 2 0 0 1-3 0zM7 8h7M7 12h7M7 16h4',
  books: 'M4 5h6a3 3 0 0 1 3 3v12a3 3 0 0 0-3-2H4V5zM20 5h-4a3 3 0 0 0-3 3v12a3 3 0 0 1 3-2h4V5z',
  cloud: 'M7 18a4.5 4.5 0 0 1 .5-9A6 6 0 0 1 18 10.5 3.8 3.8 0 0 1 17.5 18H7z',
};

/** Icono SVG de una aplicación, con el color de marca. */
function iconoApp(clave, color, size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', color);
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONOS_APP[clave] || 'M4 4h16v16H4z');
  svg.appendChild(path);
  return svg;
}

/** Cuentas por defecto: una ranura, con el índice 0 de Google. */
function cuentasPorDefecto() {
  return [{ id: 'c0', etiqueta: 'Account 1', email: '', indice: 0, activa: true }];
}

function cargarCuentas() {
  let guardadas = null;
  try {
    const bruto = localStorage.getItem(CLAVE_CUENTAS);
    if (bruto) guardadas = JSON.parse(bruto);
  } catch (_) {
    // localStorage puede no estar disponible; se usan las cuentas por defecto.
  }

  if (!Array.isArray(guardadas) || guardadas.length === 0) return cuentasPorDefecto();

  const validas = guardadas
    .filter((c) => c && typeof c === 'object')
    .slice(0, CUENTAS_MAX)
    .map((c, i) => ({
      // Longitudes acotadas: un localStorage manipulado a mano no puede colar
      // etiquetas o correos enormes que se pinten en el panel.
      id: typeof c.id === 'string' ? c.id.slice(0, 64) : `c${i}`,
      etiqueta:
        typeof c.etiqueta === 'string' && c.etiqueta.trim()
          ? c.etiqueta.trim().slice(0, 120)
          : `Account ${i + 1}`,
      email: typeof c.email === 'string' ? c.email.trim().slice(0, 200) : '',
      indice: Number.isFinite(c.indice) ? c.indice : i,
      activa: c.activa === true,
    }));

  if (validas.length === 0) return cuentasPorDefecto();
  if (!validas.some((c) => c.activa)) validas[0].activa = true;
  return validas;
}

function guardarCuentas() {
  try {
    localStorage.setItem(CLAVE_CUENTAS, JSON.stringify(estado.cuentas));
  } catch (_) {
    // Sin almacenamiento persistente: las cuentas viven sólo en esta sesión.
  }
}

/**
 * URL de una aplicación de Google para una cuenta concreta.
 *
 * Si la cuenta tiene correo se usa `?authuser=correo`: es la forma robusta,
 * porque sobrevive a que el usuario reordene sus cuentas en el navegador (el
 * índice /u/N/ no sobrevive). Sin correo se cae al índice, que es como Google
 * numera las cuentas: 0 es la primera con la que se inició sesión.
 */
function urlAppGoogle(app, cuenta) {
  if (!app) return null;
  if (!cuenta) return app.base;

  if (cuenta.email) {
    const sep = app.base.includes('?') ? '&' : '?';
    return `${app.base}${sep}authuser=${encodeURIComponent(cuenta.email)}`;
  }

  if (app.ruta) return app.base + app.ruta.replace('{n}', String(cuenta.indice));
  return `${app.base}?authuser=${encodeURIComponent(String(cuenta.indice))}`;
}

/** La cuenta activa, o la primera si no hubiera ninguna marcada. */
function cuentaActiva() {
  const lista = estado.cuentas || [];
  return lista.find((c) => c.activa) || lista[0] || null;
}

function initCuentasGoogle() {
  estado.cuentas = cargarCuentas();

  const boton = document.getElementById('google-accounts-btn');
  const panel = document.getElementById('google-panel');
  if (!boton || !panel) return;

  boton.addEventListener('click', (e) => {
    e.stopPropagation();
    if (panel.classList.contains('is-hidden')) abrirPanelGoogle();
    else cerrarPanelGoogle();
  });

  // Clic fuera del panel: lo cierra. Guarda por si el target no es un Element.
  document.addEventListener('click', (e) => {
    if (panel.classList.contains('is-hidden')) return;
    const fuera =
      !e.target || typeof e.target.closest !== 'function' || !e.target.closest('.google-panel-wrap');
    if (fuera) cerrarPanelGoogle();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.classList.contains('is-hidden')) {
      cerrarPanelGoogle();
      boton.focus();
    }
  });

  const add = document.getElementById('google-add-cuenta');
  if (add) {
    add.addEventListener('click', () => {
      if (estado.cuentas.length >= CUENTAS_MAX) return;
      const nueva = {
        id: `c${Date.now().toString(36)}`,
        etiqueta: `Account ${estado.cuentas.length + 1}`,
        email: '',
        indice: estado.cuentas.length,
        activa: estado.cuentas.length === 0,
      };
      estado.cuentas.push(nueva);
      guardarCuentas();
      pintarCuentasGoogle();
    });
  }

  const gestionar = document.getElementById('google-gestionar');
  if (gestionar) {
    // El selector de cuentas real de Google, con las cuentas y los avatares de
    // verdad, es esta página. Se abre con un destino para que "continue" sirva.
    gestionar.addEventListener('click', () => {
      const destino = encodeURIComponent('https://www.google.com/');
      abrirUrl(`https://accounts.google.com/AccountChooser?continue=${destino}`);
    });
  }

  pintarCuentasGoogle();
}

function abrirPanelGoogle() {
  const panel = document.getElementById('google-panel');
  const boton = document.getElementById('google-accounts-btn');
  if (!panel) return;
  pintarCuentasGoogle();
  panel.classList.remove('is-hidden');
  if (boton) boton.setAttribute('aria-expanded', 'true');
}

function cerrarPanelGoogle() {
  const panel = document.getElementById('google-panel');
  const boton = document.getElementById('google-accounts-btn');
  if (!panel) return;
  panel.classList.add('is-hidden');
  if (boton) boton.setAttribute('aria-expanded', 'false');
}

/** Pinta la lista de cuentas y la rejilla de aplicaciones. */
function pintarCuentasGoogle() {
  pintarListaCuentas();
  pintarAppsGoogle();
  pintarAvatarCabecera();
}

function pintarListaCuentas() {
  const lista = document.getElementById('google-cuentas');
  if (!lista) return;

  lista.replaceChildren();

  (estado.cuentas || []).forEach((cuenta) => {
    const fila = document.createElement('li');
    fila.className = 'google-cuenta' + (cuenta.activa ? ' is-active' : '');

    // Botón del avatar: selecciona la cuenta con la que se abrirán las apps.
    const sel = document.createElement('button');
    sel.type = 'button';
    sel.className = 'google-cuenta-sel';
    sel.setAttribute('aria-pressed', cuenta.activa ? 'true' : 'false');
    sel.setAttribute('aria-label', `Use ${cuenta.etiqueta} for Google apps`);

    const inicial = crearElemento('span', 'google-cuenta-inicial', inicialCuenta(cuenta));
    sel.appendChild(inicial);
    sel.addEventListener('click', () => {
      (estado.cuentas || []).forEach((c) => {
        c.activa = c.id === cuenta.id;
      });
      guardarCuentas();
      pintarCuentasGoogle();
    });
    fila.appendChild(sel);

    const datos = document.createElement('div');
    datos.className = 'google-cuenta-datos';

    const etiqueta = document.createElement('input');
    etiqueta.type = 'text';
    etiqueta.className = 'google-cuenta-etiqueta';
    etiqueta.value = cuenta.etiqueta;
    etiqueta.setAttribute('aria-label', 'Account name');
    etiqueta.addEventListener('input', () => {
      cuenta.etiqueta = etiqueta.value;
      inicial.textContent = inicialCuenta(cuenta);
      guardarCuentas();
      pintarAvatarCabecera();
    });
    datos.appendChild(etiqueta);

    const email = document.createElement('input');
    email.type = 'email';
    email.className = 'google-cuenta-email';
    email.value = cuenta.email;
    email.placeholder = 'email (optional)';
    email.setAttribute('aria-label', 'Account email');
    email.addEventListener('input', () => {
      cuenta.email = email.value.trim();
      guardarCuentas();
    });
    datos.appendChild(email);

    fila.appendChild(datos);

    // Quitar: nunca se deja la lista vacía (haría falta al menos una ranura).
    if ((estado.cuentas || []).length > 1) {
      const quitar = document.createElement('button');
      quitar.type = 'button';
      quitar.className = 'google-cuenta-quitar';
      quitar.textContent = '×';
      quitar.setAttribute('aria-label', `Remove ${cuenta.etiqueta}`);
      quitar.addEventListener('click', () => {
        estado.cuentas = estado.cuentas.filter((c) => c.id !== cuenta.id);
        if (!estado.cuentas.some((c) => c.activa)) {
          estado.cuentas[0].activa = true;
        }
        guardarCuentas();
        pintarCuentasGoogle();
      });
      fila.appendChild(quitar);
    }

    lista.appendChild(fila);
  });
}

function inicialCuenta(cuenta) {
  const letra = (cuenta.etiqueta || '').trim().charAt(0);
  if (letra) return letra.toUpperCase();

  // Sin nombre, la inicial del correo dice más que un número de índice.
  const correo = (cuenta.email || '').trim().charAt(0);
  if (correo) return correo.toUpperCase();

  return String(Number.isFinite(cuenta.indice) ? cuenta.indice : '?');
}

function pintarAppsGoogle() {
  const contenedor = document.getElementById('google-apps');
  if (!contenedor) return;

  contenedor.replaceChildren();
  const cuenta = cuentaActiva();

  APLICACIONES_GOOGLE.forEach((app) => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'google-app';
    boton.title = cuenta ? `${app.nombre} — ${cuenta.etiqueta}` : app.nombre;

    const icono = document.createElement('span');
    icono.className = 'google-app-icon';
    icono.appendChild(iconoApp(app.icono, app.color));
    boton.appendChild(icono);

    boton.appendChild(crearElemento('span', 'google-app-nombre', app.nombre));

    boton.addEventListener('click', () => {
      const url = urlAppGoogle(app, cuentaActiva());
      if (url) abrirUrl(url);
    });

    contenedor.appendChild(boton);
  });
}

/** Inicial del avatar de la cabecera: la de la cuenta activa. */
function pintarAvatarCabecera() {
  const avatar = document.getElementById('google-avatar');
  if (!avatar) return;
  const cuenta = cuentaActiva();
  avatar.textContent = cuenta ? inicialCuenta(cuenta) : 'G';
}
