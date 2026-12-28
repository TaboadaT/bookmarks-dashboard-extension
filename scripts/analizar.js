/*
 * Analizador de limpieza de Bookmarks Dashboard (sin dependencias).
 *
 * Repasa el código de producción y avisa de:
 *   1. Declaraciones JS de nivel superior que no se usan en producción.
 *   2. Clases CSS y variables CSS sin uso.
 *   3. ids del HTML que solo existen en el markup (informativo: los tests
 *      usan algunos como gancho estructural).
 *   4. Funciones con el mismo cuerpo (posibles duplicados).
 *
 * Uso: node scripts/analizar.js
 * Devuelve código 0 siempre (es un informe); scripts/verificar.ps1 lo ejecuta
 * como paso informativo.
 */
const fs = require('fs');
const path = require('path');
const raiz = path.join(__dirname, '..');
const jsFiles = fs.readdirSync(raiz).filter((f) => f.endsWith('.js'));
const prodJS = {};
for (const f of jsFiles) prodJS[f] = fs.readFileSync(path.join(raiz, f), 'utf8');
const htmlIndex = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
const htmlPopup = fs.readFileSync(path.join(raiz, 'popup.html'), 'utf8');
const css = fs.readFileSync(path.join(raiz, 'styles.css'), 'utf8') + '\n' + fs.readFileSync(path.join(raiz, 'popup.css'), 'utf8');
const tests = fs.readFileSync(path.join(raiz, 'test', 'logica.test.js'), 'utf8');
const prodAll = Object.values(prodJS).join('\n') + '\n' + htmlIndex + '\n' + htmlPopup + '\n' + css;
const allInclTests = prodAll + '\n' + tests;

// ---------- 1) Declaraciones JS de nivel superior: solo-test o muertas
const decl = [];
for (const [f, t] of Object.entries(prodJS)) {
  t.split('\n').forEach((l, i) => {
    let m = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(l);
    if (m) decl.push({ f, linea: i + 1, nombre: m[1], tipo: 'function' });
    m = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(l);
    if (m) decl.push({ f, linea: i + 1, nombre: m[1], tipo: 'const' });
  });
}
const count = (texto, n) => (texto.match(new RegExp('(?<![\\w$])' + n.replace(/\$/g, '\\$') + '(?![\\w$])', 'g')) || []).length;
console.log('=== 1) DECLARACIONES JS SIN USO EN PRODUCCION ===');
for (const d of decl) {
  const enProd = count(prodAll, d.nombre);
  const enTests = count(tests, d.nombre);
  if (enProd <= 1) console.log(`${d.f}:${d.linea}  ${d.tipo} ${d.nombre}  prod=${enProd} tests=${enTests}`);
}

// ---------- 2) CSS: clases muertas y variables muertas
const cssSinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, '');
function soloSelectores(texto) {
  let s = texto;
  for (let k = 0; k < 8; k++) s = s.replace(/\{[^{}]*\}/g, ' ');
  return s;
}
const selectores = soloSelectores(cssSinComentarios);
const clases = new Set();
let m;
const reClase = /\.([a-zA-Z_][\w-]*)/g;
while ((m = reClase.exec(selectores)) !== null) clases.add(m[1]);
const fuentesUso = Object.values(prodJS).join('\n') + '\n' + htmlIndex + '\n' + htmlPopup;
const muertas = [];
for (const c of clases) {
  if (!count(fuentesUso, c)) muertas.push(c);
}
console.log('\n=== 2) CLASES CSS SIN USO EN JS/HTML === (' + muertas.length + ')');
console.log(muertas.join(', ') || '(ninguna)');

const vars = new Set();
const reVarDef = /(--[a-zA-Z0-9-]+)\s*:/g;
while ((m = reVarDef.exec(cssSinComentarios)) !== null) vars.add(m[1]);
const varMuertas = [];
for (const v of vars) {
  const usos = (cssSinComentarios.match(new RegExp('var\\(\\s*' + v.replace(/-/g, '\\-') + '\\b', 'g')) || []).length;
  const enJS = (fuentesUso.match(new RegExp(v.replace(/-/g, '\\-'), 'g')) || []).length;
  if (usos === 0 && enJS === 0) varMuertas.push(v);
}
console.log('\n=== 3) VARIABLES CSS -- SIN USO === (' + varMuertas.length + '/' + vars.size + ')');
console.log(varMuertas.join(', ') || '(ninguna)');

// ---------- 3) ids HTML sin referencias en JS/CSS/HTML
const idsHTML = new Map();
function recogerIds(html, file) {
  const re = /\bid="([^"]+)"/g;
  let mm;
  while ((mm = re.exec(html)) !== null) idsHTML.set(mm[1], file);
}
recogerIds(htmlIndex, 'index.html');
recogerIds(htmlPopup, 'popup.html');
const noRef = [];
for (const id of idsHTML.keys()) {
  const enProd = count(fuentesUso, id); // JS + HTML
  const enCss = count(cssSinComentarios, id);
  const enTest = count(tests, id);
  // enProd cuenta al menos la definición en el HTML; HTML se cuenta una vez en fuentesUso
  if (enProd <= 1 && enCss === 0) noRef.push(`${id} (${idsHTML.get(id)}) tests=${enTest}`);
}
console.log('\n=== 4) ids HTML SIN REFERENCIA EN JS/CSS (solo existen en el markup) === (' + noRef.length + ')');
console.log(noRef.join('\n') || '(ninguna)');

// ---------- 4) Funciones con cuerpo duplicado
const cuerpos = new Map();
for (const [f, t] of Object.entries(prodJS)) {
  const re = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm;
  let mm;
  while ((mm = re.exec(t)) !== null) {
    let i = re.lastIndex - 1;
    let depth = 0;
    let j = i;
    for (; j < t.length; j++) {
      if (t[j] === '{') depth++;
      else if (t[j] === '}') { depth--; if (depth === 0) break; }
    }
    const cuerpo = t.slice(i, j + 1).replace(/\s+/g, ' ');
    if (cuerpo.length < 120) continue;
    const clave = cuerpo;
    if (!cuerpos.has(clave)) cuerpos.set(clave, []);
    cuerpos.get(clave).push(f + ':' + mm[1]);
  }
}
console.log('\n=== 5) FUNCIONES CON CUERPO IDENTICO ===');
let dup = 0;
for (const [c, lista] of cuerpos) if (lista.length > 1) { console.log(lista.join('  ==  ')); dup++; }
if (!dup) console.log('(ninguna)');

// ---------- 5) Metricas CSS
const reglas = (cssSinComentarios.match(/\{/g) || []).length;
console.log('\n=== 6) CSS: reglas ~' + reglas + ', selectores de clase unicos: ' + clases.size + ', variables: ' + vars.size + ' ===');

// ---------- 6) Comentarios / lineas vacias dentro de JS de produccion (peso de parseo)
let lineasJS = 0, comentarios = 0, vacias = 0, codigo = 0;
for (const t of Object.values(prodJS)) {
  const ls = t.split('\n');
  lineasJS += ls.length;
  let enBloque = false;
  for (const l of ls) {
    const s = l.trim();
    if (!s) { vacias++; continue; }
    if (enBloque) { comentarios++; if (s.includes('*/')) enBloque = false; continue; }
    if (s.startsWith('/*')) { comentarios++; if (!s.includes('*/')) enBloque = true; continue; }
    if (s.startsWith('//')) { comentarios++; continue; }
    codigo++;
  }
}
console.log(`\n=== 7) JS produccion: ${lineasJS} lineas (${codigo} codigo, ${comentarios} comentario, ${vacias} vacias) ===`);

// ---------- 7) elementos con posible codigo legado: funciones que solo se llaman entre si?
// (omitido)

