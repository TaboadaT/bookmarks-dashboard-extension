/*
 * Pila de deshacer (Undo) de Bookmarks Dashboard.
 *
 * Script clásico compartido: se carga ANTES que app.js (como theme-init.js,
 * link-check.js y bookmarks-import.js) y sus declaraciones quedan en el
 * ámbito global que usa app.js en tiempo de ejecución. No depende de nada de
 * app.js: solo del DOM del aviso (#undo-toast) y de sus temporizadores.
 */

/* ------------------------------------------------------------------ Deshacer */

const DESHACER_MS = 10000;
/*
 * Pila de deshacer: cada acción nueva se apila y el aviso enseña la última.
 * Así se pueden deshacer varias acciones seguidas (borrar dos cosas y
 * recuperar las dos, una a una) sin que la segunda pise a la primera.
 * Con tope: una tanda enorme de acciones no acumula memoria para siempre.
 */
const DESHACER_MAX = 10;
let pilaDeshacer = [];
let temporizadorDeshacer = null;
/*
 * Un doble clic (o doble Enter) desharía dos niveles a la vez, con sus
 * restauraciones entrelazadas. Mientras una está en vuelo, el botón no
 * acepta otra: al terminar, el aviso sigue enseñando lo que queda.
 */
let deshaciendoEnCurso = false;

function ofrecerDeshacer(mensaje, accion) {
  const caja = document.getElementById('undo-toast');
  const texto = document.getElementById('undo-mensaje');
  if (!caja || !texto) return;

  if (typeof accion === 'function') {
    pilaDeshacer.push({ mensaje: String(mensaje || ''), accion });
    if (pilaDeshacer.length > DESHACER_MAX) pilaDeshacer.shift();
  }

  clearTimeout(temporizadorDeshacer);
  texto.textContent = String(mensaje || '');
  caja.classList.remove('is-hidden');
  temporizadorDeshacer = setTimeout(ocultarDeshacer, DESHACER_MS);
}

function ocultarDeshacer() {
  clearTimeout(temporizadorDeshacer);
  temporizadorDeshacer = null;
  pilaDeshacer = [];
  const caja = document.getElementById('undo-toast');
  if (caja) caja.classList.add('is-hidden');
}

/** Tras deshacer una, el aviso pasa a la siguiente (o se recoge). */
function mostrarSiguienteDeshacer() {
  const caja = document.getElementById('undo-toast');
  const texto = document.getElementById('undo-mensaje');
  if (!caja || !texto) return;

  const siguiente = pilaDeshacer[pilaDeshacer.length - 1];
  if (!siguiente) {
    ocultarDeshacer();
    return;
  }

  texto.textContent = siguiente.mensaje;
  caja.classList.remove('is-hidden');
  clearTimeout(temporizadorDeshacer);
  temporizadorDeshacer = setTimeout(ocultarDeshacer, DESHACER_MS);
}

async function aplicarDeshacer() {
  if (deshaciendoEnCurso) return;

  const entrada = pilaDeshacer.pop();
  if (!entrada) {
    ocultarDeshacer();
    return;
  }

  deshaciendoEnCurso = true;
  try {
    await entrada.accion();
  } catch (_) {
    // La acción ya avisó; aquí no hay nada más que hacer.
  }

  // ¿Quedan más por deshacer? El botón sigue ahi; si no, se recoge.
  if (pilaDeshacer.length > 0) mostrarSiguienteDeshacer();
  else ocultarDeshacer();
  deshaciendoEnCurso = false;
}

function initDeshacer() {
  const boton = document.getElementById('undo-boton');
  if (boton) boton.addEventListener('click', () => void aplicarDeshacer());
  const caja = document.getElementById('undo-toast');
  if (caja) caja.classList.add('is-hidden');
}
