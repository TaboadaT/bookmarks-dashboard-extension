# Changelog

Todas las versiones visibles de Bookmarks Dashboard. El número de versión sale
siempre de `manifest.json`; aquí solo se resume qué cambió en cada tanda.
Formato inspirado en [Keep a Changelog](https://keepachangelog.com/es-ES/).

## [1.58.1] - 2026-12-29

### Seguridad
- **Los redirects ya no se siguen automáticamente** en la comprobación de
  enlaces ni en RSS. Antes `fetch` usaba `redirect: 'follow'`: un enlace o feed
  público podía redirigir a `localhost`/LAN y el `GET` ya se había hecho antes
  de comprobar la URL final. Ahora se usa `mode: 'no-cors'` +
  `redirect: 'manual'`: un 3xx llega como `opaqueredirect` sin destino legible
  y no se sigue. En enlaces queda como no comprobable con motivo `redireccion`
  (*Redirect (not followed)*); en RSS el feed se salta y se avisa
  `Feed redirected: not followed for safety`. La comprobación de URL final se
  conserva como defensa en profundidad. **Coste asumido:** los enlaces y feeds
  que redirigen ya no se verifican automáticamente; hay que abrirlos.
- `esDominioLocal` amplía los rangos no públicos: multicast IPv4 (`224/4`),
  reservadas (`240/4`, incluido `255.255.255.255`), `192.0.0.0/24`, rangos de
  documentación (`192.0.2/24`, `198.51.100/24`, `203.0.113/24`, `2001:db8::/32`),
  `192.88.99/24`, multicast IPv6 (`ff00::/8`) y `.home.arpa`.
- Sigue como límite conocido un nombre DNS público que resuelva a una IP
  privada (DNS rebinding / comodines tipo `nip.io`), que no se detecta solo con
  el hostname.

### Corregido
- La copia de ajustes con foto de fondo propia ya se puede reimportar: el tope
  de importación sube de 1 MB a 3 MB, suficiente para la imagen máxima de
  1,5 M de caracteres más el resto del JSON. Antes el propio export podía ser
  rechazado al importarlo.
- `aplicarAjustesRemotos()` ahora espera a `aplicarAjustesNormalizados()` antes
  de bajar `sincronizandoAplicando` y guardar la marca de sync.
- El texto de ayuda de Settings en Apariencia ya no menciona notas ni
  etiquetas (funciones retiradas): solo apariencia, colores y búsquedas.

### Pruebas
- Nueva sección 191: rangos locales nuevos, `redirect: manual`/`mode: no-cors`
  en enlaces y RSS, `opaqueredirect` sin leer cuerpo, motivo `redireccion`,
  aviso de RSS, ida y vuelta de ajustes con foto de 1,2 M de caracteres, `await`
  en la aplicación de sync y texto de Apariencia sin notas/etiquetas.
- Suite: **188 secciones y 2425 comprobaciones**.

## [1.58.0] - 2026-12-29

### Añadido
- `scripts/auditoria-accesibilidad.js`: auditoría en Chrome real por CDP con 26
  comprobaciones: nombres accesibles de todos los controles visibles con el
  árbol AX, ids duplicados, referencias ARIA rotas, imágenes sin `alt`, un solo
  `h1`/`main`, regiones vivas y `lang`; foco de teclado real con `Tab` y anillo
  visible; editor de marcador con etiquetas asociadas, trampa de foco recorrida
  con `Tab`, `Escape` y retorno de foco; zoom 200 % (viewport CSS 640×360) sin
  scroll horizontal y con editor/panel de apariencia dentro de pantalla; alto
  contraste (`forced-colors: active`) y movimiento reducido emulados; y cero
  errores de consola.
- `scripts/verificar.ps1`: paso 10 con la auditoría de accesibilidad cuando hay
  Chrome for Testing (`-OmitirAuditoria` lo salta).
- `styles.css`: reglas `@media (forced-colors: active)` para que el foco, la
  tarjeta seleccionada, las opciones pulsadas y la casilla de selección usen
  `Highlight`/`HighlightText`/`Canvas`/`CanvasText` y no dependan del color de
  acento.
- Prueba 190: auditoría real, helper `nombresAx`, paso de `verificar.ps1`,
  reglas de alto contraste y movimiento reducido, `lang` y README.

### Corregido
- Si un repintado reemplaza la tarjeta mientras el editor de marcador está
  abierto, al cerrar el foco vuelve al botón equivalente de la tarjeta nueva
  (se busca por `data-marcador-id` y `data-nodo-rol`) en vez de caer a `<body>`.
  Lo detectó la auditoría real al pulsar `Tab` y luego `Escape`.

### Verificado
- Auditoría de accesibilidad: **26/26** en Chrome for Testing 159 headless y
  también en Chromium 105.0.5195.19 real headful.
- Suite: **187 secciones y 2391 comprobaciones**.

## [1.57.0] - 2026-12-29

### Añadido
- `scripts/compatibilidad.js`: auditoría estática de Chrome 105. Revisa los
  JS/CSS de producción, comprueba `minimum_chrome_version` y `manifest_version`
  y falla si aparece una API web, API de extensión o característica CSS
  posterior a Chrome 105 sin guarda. `scheduler.yield` (Chrome 129) se acepta
  porque `utilidades.js` lo protege con `typeof` y cae a `MessageChannel`.
- `smoke-extension.js --headful`: quita `--headless=new` para probar
  navegadores antiguos (Chromium 105 y anteriores), cuyo headless clásico no
  carga extensiones. `smoke-paquete.ps1` añade `-Headful` para probar el zip
  con ese modo.
- `verificar.ps1`: paso 8 con la auditoría de compatibilidad y paso 9
  opcional con un Chrome/Chromium 105 real si `CHROME_105` apunta al
  ejecutable (se salta con `-OmitirChrome105`).
- Prueba 189: mínimo 105 en manifest, auditoría real sin incidencias,
  detección de `toSorted`, `chrome.sidePanel`, `scheduler.yield` sin guarda y
  `color-mix()`, aceptación de `scheduler.yield` con guarda y de
  `content-visibility`, herramientas `--headful`, `cederHilo` con
  `MessageChannel` sin `scheduler`, arranque sin IndexedDB y Worker de fondo
  sin `OffscreenCanvas`.

### Verificado
- **Chromium 105.0.5195.19 real** (headful, descargado aparte): el smoke
  completo pasa, incluidos service worker, CSP, Workers de importación y de
  fondo, `OffscreenCanvas`, IndexedDB, `content-visibility: auto`, edición de
  marcadores y popup. La auditoría estática no encuentra ninguna
  característica posterior a 105 sin guarda.
- El límite `minimum_chrome_version: "105"` del manifest se mantiene.
- Suite: **186 secciones y 2375 comprobaciones**.

## [1.56.0] - 2026-12-29

### Añadido
- Editar marcadores desde el panel: botón de lápiz en cada tarjeta (fuera del
  `<a>`) y tecla `E` sobre una tarjeta enfocada. Diálogo `#edit-modal` con
  **Title** y **URL** precargados, `aria-modal`, trampa de foco común, fondo
  `inert` y aviso de error con `role="alert"`.
- `validarEdicionDeMarcador()`: título obligatorio (≤500), URL obligatoria
  (≤2048) y de esquema permitido (`http`, `https`, `chrome`,
  `chrome-extension`); calcula sólo los campos cambiados. Si no cambia nada,
  cierra sin llamar a `chrome.bookmarks.update`.
- `guardarCambiosDeMarcador()` y `deshacerEdicionDeMarcador()`: guardan, cierran,
  refrescan la vista, devuelven el foco al botón de editar de esa tarjeta
  (aunque cambie la URL) y ofrecen **Undo** restaurando sólo lo cambiado. Si
  Chrome rechaza el cambio, el diálogo sigue abierto y se puede reintentar.
- Foco restaurado por `data-marcador-id` estable (`buscarControlDeMarcador`) si
  la URL cambió y el `data-nodo-id` viejo ya no existe.
- `onChanged` con URL pide refresco completo (no dirigido) y
  `depurarSeleccionConArbol()` actualiza también URL y título de los
  seleccionados que siguen vivos.
- Prueba 188: validación pura, apertura por botón y por `E`, cierre con Escape,
  Cancel y fondo inerte, errores de título/URL, «sin cambios», guardado con
  título y URL, Undo parcial, fallo de Chrome, modo selección y cambio externo
  de URL. El smoke real crea, edita y deshace un marcador de verdad.
- README actualizado (edición de marcadores y límites).

### Cambiado
- El límite de la prueba de tamaño del JS estático sube de 285 a 300 KB
  (291,9 KB reales) para dar cabida al editor de marcadores.
- Suite: **185 secciones y 2346 comprobaciones**.

## [1.55.0] - 2026-12-29

### Añadido
- `fondo-worker.js`: Web Worker dedicado con `createImageBitmap` +
  `OffscreenCanvas` que recompresa la foto de fondo y genera el preview JPEG en
  una sola carga de la imagen, fuera del hilo principal. CSP `worker-src 'self'`
  ya lo permitía; entra en el paquete.
- `procesarFondoEnWorker(dataUrl)` en `tema.js`: manda la tarea al Worker con
  tope de 15 s y devuelve `{ recortada, preview }` o `null` si no hay Worker,
  falla o tarda. La subida de foto (`apariencia.js`) usa ese resultado y, si no
  llega, cae al canvas del hilo principal (`recomprimirImagenDeFondo` +
  `crearPreviewDeFondo`), que también intenta primero el Worker para el preview.
- `scripts/smoke-paquete.ps1`: genera un zip temporal (o usa `-Zip`), lo
  descomprime en una carpeta temporal y ejecuta el smoke real sobre esa copia;
  `smoke-extension.js` acepta `--dir <carpeta>` y lanza Chrome con
  `--load-extension` apuntando a ella.
- `native-host/probar-host.ps1 -Exe <ruta>`: permite probar un ejecutable
  concreto, comprueba que llegan los eventos `inicio` y `fin` y devuelve código
  distinto de 0 si el protocolo o el proceso fallan.
- `scripts/verificar.ps1`: paso 6 de smoke desde el paquete descomprimido y paso
  7 opcional de ayudante nativo (compila `BookmarksHost.cs` en una carpeta
  temporal con `install.ps1 -NoRegistry` y ejecuta `probar-host.ps1`); se salta
  con `-OmitirAyudante` o si no hay `csc.exe`.
- Prueba 187: Worker de fondo (mensaje, resultado, fallo, subida real simulada,
  paquete, CSP), `probar-host.ps1 -Exe`, pasos nuevos de `verificar.ps1`,
  `smoke-paquete.ps1`, `--dir` del smoke y README.

### Cambiado
- Subir una foto de fondo ya no decodifica ni recomprime la imagen en el hilo
  principal cuando el Worker está disponible; el smoke real valida el Worker de
  fondo con `OffscreenCanvas` y el smoke del paquete detecta ficheros olvidados
  en el zip.
- README actualizado (Worker de fondo, smoke del paquete, ayudante dentro de
  `verificar.ps1` y contadores de pruebas).

## [1.54.0] - 2026-12-29

### Añadido
- Firma del árbol en la caché (`firmaDeArbol`, FNV-1a de 32 bits + nº de nodos
  sobre id/parentId/index/title/url/dateAdded): si el árbol fresco tiene la
  misma firma que lo cacheado no se reescribe IndexedDB; si cambia, se guarda la
  firma nueva. La lectura inicial recupera la firma para saltarse escrituras
  redundantes en pestañas nuevas.
- Actualización de la caché tras eventos de bookmarks:
  `programarCacheTrasEvento()` (debounce 700 ms) pide un árbol fresco y actualiza
  la caché cuando el cambio se resuelve de forma dirigida; si el evento acaba
  en refresco completo, `programarRefresco()` cancela ese temporizador porque el
  refresco ya lee árbol fresco y lo guarda.
- `scripts/medir.js --cache-arbol`: mide la primera pestaña sin caché, espera a
  que se escriba la caché y publica rondas con caché (tarjetas desde caché,
  árbol fresco aplicado, `desdeCache`); `--cache-arbol` implica 20.000
  marcadores si no se pasa `--sintetico`.
- `msArbolFrescoAplicado` junto a `msPrimerasTarjetas` para separar el primer
  pintado cacheado del momento en que se aplica el árbol fresco.
- Prueba 186 ampliada: firma guardada/leída, no reescritura si no cambia,
  reescritura si cambia, lectura fresca y actualización de caché tras evento, y
  `medir.js --cache-arbol`.

### Cambiado
- Medido con `node scripts/medir.js --cache-arbol --rondas 3` (20.000
  marcadores): primera pestaña sin caché **160 ms** hasta las tarjetas; con
  caché **50,6 ms** de mediana (~3,2× más rápido), con el árbol fresco aplicado
  a los 140,3 ms y `desdeCache: sí` en todas las rondas; DCL 23,2 ms, load
  25,8 ms.
- README actualizado (caché con firma/eventos, comando `--cache-arbol` y
  regresiones).

## [1.53.0] - 2026-12-29

### Añadido
- Caché especulativa del árbol de Chrome en IndexedDB
  (`bookmarks-dashboard-arbol-cache`, almacén `arbol`, clave `ultimo`):
  `precarga-arbol.js` lee la caché desde el `<head>` antes de lanzar
  `chrome.bookmarks.getTree` (con tope de 60 ms por si IndexedDB no responde) y
  `loadBookmarks` pinta primero ese árbol mientras llega el fresco. Al llegar el
  árbol fresco se reprocesa el estado y se repinta la vista actual con
  `pintarNivelActual({ silencioso: true })` sin mover al usuario.
- Salvaguardas: TTL de 24 h, máximo 60 000 nodos y 100 niveles, validación de
  forma sin recursión, el árbol cacheado **no** se guarda como snapshot
  (`procesarArbol(..., { noSnapshot: true })`), si el fresco llega antes la
  caché se ignora, si el fresco falla se conserva lo cacheado y si algo de la
  caché falla se cae al camino normal. Escritura diferida 1200 ms (solo el
  último árbol) en `loadBookmarks` y `refrescarVistaActual`.
- Prueba 186: helpers de caché (guardar/leer/TTL/forma inválida), flujo
  especulativo con fresco pendiente, reemplazo por el fresco, caso en que el
  fresco llega antes y precarga desde el `<head>` con IndexedDB falso; el smoke
  real comprueba que la caché se escribe en IndexedDB de Chrome.

### Cambiado
- Medido con 20.000 marcadores en Chrome for Testing: primera pestaña (fría)
  ~108–119 ms hasta las tarjetas; pestañas siguientes con caché **~40,5–41 ms**
  (~65–75 ms menos, ~60 % más rápido), con `primer pintado desde cache` y
  `actualizacion tras cache` visibles en `marcasRendimientoCarga`. La lectura de
  la caché baja de ~120 ms a ~1–14 ms al lanzarse antes que `getTree`.
- README actualizado (archivos, rendimiento P31, riesgos y regresiones).

## [1.52.0] - 2026-12-29

### Añadido
- `precarga-arbol.js` en el `<head>` de `index.html`: lanza
  `chrome.bookmarks.getTree` antes de cargar los scripts del cuerpo, para
  solapar la espera de la API con el parseo/arranque (la fase más lenta con
  20.000 marcadores). Solo actúa en páginas `chrome-extension://`; en `file://`,
  popup, SW y arnés no hace nada.
- `pedirArbolInicial` en app.js consume la precarga una sola vez en
  `loadBookmarks` (espera al callback si aún no llegó) y cae a
  `chrome.bookmarks.getTree` si no hay caché; los refrescos posteriores siguen
  pidiendo un árbol fresco. Los errores de la precarga se guardan y se tratan
  como los de `getTree`.
- `msPrimerasTarjetas` (performance.now() al pintar la primera rejilla) y
  columna `Tarjetas raíz` en `medir.js --sintetico` (mediana de rondas).
- Prueba 185: precarga síncrona consumida sin repetir `getTree`, precarga
  pendiente que espera el callback y no duplica la petición, y no-op fuera de
  `chrome-extension://`; el smoke real comprueba que `__arbolPrecargado` existe.

### Cambiado
- Medido en el perfil sintético de 20.000 marcadores: la espera de `getTree`
  (84–90 ms) domina la carga; con la precarga el árbol se pide durante el
  parseo y en la medición puntual las primeras tarjetas bajan de ~111 ms a
  ~105–107 ms en caliente (la ganancia depende del tiempo de la API; en la
  primera ronda la diferencia fue mayor). `medir.js --sintetico 20000 --rondas 3`
  da **119,2 ms** de mediana hasta las primeras tarjetas con DCL 25,6 / load
  27,9 ms. El siguiente margen real sería una caché especulativa del árbol en
  IndexedDB (mostrar el último árbol mientras llega el fresco), con el riesgo
  de datos brevemente obsoletos que habría que valorar.
- README actualizado (archivos, rendimiento P30, pruebas y comandos).

## [1.51.0] - 2026-12-29

### Añadido
- La foto completa del fondo propio se guarda en **IndexedDB**
  (`bookmarks-dashboard-apariencia`, almacén `fondo`, clave `imagen`) cuando hay
  preview y el navegador lo permite. En `localStorage` solo quedan el preview
  pequeño y los metadatos; sin IndexedDB (tests/navegadores limitados) se mantiene
  el respaldo en `localStorage` de siempre.
- Migración en segundo plano de fotos antiguas guardadas en `localStorage`:
  genera el preview si falta, copia la imagen completa a IndexedDB y solo retira
  la copia local cuando ambas están confirmadas. Las copias en IndexedDB se leen
  de forma asíncrona en `initTheme` tras el primer pintado y se aplican tras
  `load` + dos frames; quitar/restablecer el fondo la borra también de la BD.
- `?perf=1` vuelca ahora dos tablas: `marcasRendimientoInit` (pasos de `init()`)
  y `marcasRendimientoCarga` (fases de `loadBookmarks`: espera de `getTree`,
  `procesarArbol`, limpieza, estadísticas, navegación, pintado y total).
- Prueba 184 con IndexedDB falso: subida que guarda solo preview en
  `localStorage` y la completa en la BD, segunda pestaña que pinta preview y
  aplica la completa tras `load` + frames, borrado al quitar el fondo, migración
  de fotos antiguas y marcas de carga. El smoke real prueba el CRUD de la foto
  completa en IndexedDB de Chrome.

### Cambiado
- `ajustes.js`: importar una copia con foto propia genera su preview y la guarda
  por el mismo camino (IndexedDB si se puede; `localStorage` si no).
- Perfilado de `init()` con `?perf=1` y 20.000 marcadores: todos los pasos de
  `init()` salvo `columna lateral` (1 ms) marcan 0 ms y el total de `init` es
  ~1 ms; el coste está en `loadBookmarks` (~103 ms): espera de `getTree` 95,4 ms,
  `procesarArbol` 3,1 ms y `pintarNivelActual` 4,6 ms. **No hay ningún paso de
  `init()` que merezca diferirse**; el siguiente margen estaría en la lectura del
  árbol de Chrome, no en el arranque propio.
- README actualizado (IndexedDB, migración, perfilado y regresiones).

## [1.50.0] - 2026-12-29

### Añadido
- `urls.js` (2,4 KB): `normalizarUrl`, `urlImportable` y sus constantes, separados
  de `comun.js`. El service worker y el popup cargan solo `urls.js` (antes 12,2 KB
  de `comun.js`); la página lo carga antes que `comun.js` y el Worker importa
  `urls.js` → `comun.js` → `bookmarks-import.js`.
- Delegación de eventos en `#folder-tree`: 7 oyentes una vez en el contenedor
  (click, keydown, dragstart, dragend, dragover, dragleave, drop) en vez de
  ~5–7 listeners por fila (hasta ~3.000–4.200 en el árbol de 600 nodos).
  Conserva twisty, navegación, M, Delete, arrastre y soltado.
- Índice de búsqueda compacto (enriquece el mismo objeto en vez de copiarlo con
  spread), precalentado en segundo plano 350 ms después del arranque y camino
  rápido para búsquedas solo de texto (sin mapa de puntos ni filtro extra).
- `content-visibility: auto` + `contain-intrinsic-size` en `.imp-fila` (enlaces y
  otros navegadores, 48 px) y `.imp-nodo` (árbol de importación, 28 px).
- `ampliarNivel` monta el tramo en un `DocumentFragment` y lo inserta en la
  rejilla de una sola vez (con caída a inserción directa si no existe el API).
- Prueba 183: delegación del árbol, índice compacto, precalentamiento sin cargar
  enlaces, tamaño/reparto de `urls.js`, `DocumentFragment` y listas de paneles.

### Cambiado
- Medido con 20.000 marcadores (Chrome for Testing): la primera búsqueda local ya
  no paga la construcción del índice (precalentado en idle; ~7 ms de búsqueda) y
  la búsqueda local de 2 tokens baja de 10,7 ms a ~4,9 ms; el índice en frío se
  mantiene en ~10 ms. Con 2.000 marcadores: primera búsqueda 1,1 ms y local
  0,6 ms.
- `medir.js --sintetico` espera al precalentamiento e informa del índice
  precalentado y de la primera búsqueda sobre él.
- README actualizado (archivos, rendimiento P28, comandos y regresiones).

## [1.49.0] - 2026-12-29

### Añadido
- Preview pequeño del fondo propio (`themeWallpaperPreview`, JPEG de hasta
  480 px / 200 000 caracteres; ~42 KB frente a ~1,2 MB de la imagen completa):
  `theme-init.js` pinta el preview antes del primer frame sin leer la clave de
  la imagen completa, `tema.js` aplica la foto completa tras `load` + dos
  frames y `apariencia.js` genera/guarda el preview al subir una foto (y lo
  borra al quitar el fondo o restablecer). Las fotos antiguas sin preview lo
  generan en segundo plano para la siguiente pestaña.
- `content-visibility: auto` + `contain-intrinsic-size` en `.folder-card`,
  `.bookmark-card-wrap`, `.bookmark-list li` y `.tree-row` (con altos propios
  en densidad compacta): las tarjetas/filas fuera del viewport no se maquetan
  ni pintan hasta acercarse al scroll.
- `scripts/medir.js --fondo`: banco reproducible del fondo pesado con preview y
  comprobación de que se aplica la imagen completa (`--fondo-image`).
- Prueba 182: preview de arranque (sin leer la imagen completa), subida que
  guarda preview, limpieza al quitar, saneado/topes y CSS de
  `content-visibility`; el smoke real comprueba `contentVisibility` en tarjetas
  y que `crearPreviewDeFondo` genera un JPEG menor en Chrome.

### Cambiado
- Medido en Chrome for Testing (3 rondas; fondo sintético de 1.199,6 KB):
  antes sin preview DCL 23,8 ms / load 38,1 ms / FCP 64 ms; ahora con preview
  de 41,9 KB DCL 18,1 ms / load 19,6 ms / FCP 40 ms. `--fondo-image` acaba con
  los 1.228.386 caracteres de la imagen completa.
- Medido con el perfil sintético de 2.000 marcadores: DCL 17,1 ms, load
  18,3 ms, FCP 36 ms; abrir una carpeta de 100 marcadores **4,9 ms** (antes
  12,7 ms en la misma ronda; 1.326 nodos DOM); ScriptDuration 7,4 ms.
- Decisión documentada con las cifras anteriores: **no se parte `app.js`**
  (223,7 KB) en más módulos diferidos; con DCL ~17 ms y ScriptDuration ~7 ms,
  añadir más fronteras y bootstraps no compensa el riesgo. Se deja como
  candidato si aparece un perfil de 20.000+ marcadores o un equipo más lento.
- README actualizado (apariencia, rendimiento, comandos y regresiones).

## [1.48.0] - 2026-12-28

### Añadido
- `comun.js` (12,2 KB): helpers mínimos compartidos en cabeza (`normalizarUrl`,
  `urlImportable`, `limpiarTexto`, `atributo`, `esDominioLocal`,
  `leerTextoConTope`, `origenDeRed`/`origenesDeRed` y
  `CLAVE_ALMACEN_COMPROBACION`), usados por app.js, el service worker, el popup,
  enfoque.js y el Worker.
- `herramientas.js` (7,9 KB): exportación CSV/Markdown/HTML/JSON e `initExportar`,
  diferida hasta abrir el menú de exportar o lanzarla desde la paleta.
- Banco sintético en `scripts/medir.js`: `--sintetico 2000` siembra un perfil
  real por la API de bookmarks (carpetas de 100 marcadores) y mide carga
  inicial, apertura de carpeta, árbol, índice, búsqueda, heap y métricas de
  `Performance`.
- Prueba 181: motores diferidos y reintentos, delegación de la rejilla, rAF del
  divisor, scroll pasivo, Pomodoro alineado/oculto, `cederHilo` y banco
  sintético.

### Cambiado
- `link-check.js` (30,5 KB) y `bookmarks-import.js` (18,2 KB) salen de
  `index.html`: se piden en cadena (`link-check.js` antes de `enlaces.js`;
  `bookmarks-import.js` antes de `ayudante.js`/`importacion.js`) con el mismo
  reintento ante fallo que el resto de módulos. El service worker y el popup
  solo cargan `comun.js`.
- La rejilla principal delega clic, auxclick, teclado y arrastre en
  `#main-content-grid` (8 oyentes una vez; 0 por tarjeta), en vez de registrar
  ~9 listeners y closures por tarjeta de marcador (900–1.200 por página de 100).
- Divisor de paneles con `requestAnimationFrame` (un reparto por frame y flush
  del último tramo al soltar); oyente de `scroll` pasivo.
- Pomodoro: tick alineado al cambio de segundo con `setTimeout` (sin
  `setInterval` de 250 ms), sin ticks con `document.hidden` y puesta al día al
  volver.
- `cederHilo()` en utilidades.js: `scheduler.yield()` o `MessageChannel` (con
  reserva `setTimeout(0)`) para ceder el hilo en importación y salud sin el
  retardo mínimo de 4 ms.
- Medido: JS crítico **306,4 → 262,2 KB (-44,2 KB, -14,4 %)**. Perfil sintético
  de 2.000 marcadores (Chrome for Testing, 3 rondas): DCL 18,4 ms, load 19,6 ms,
  FCP 40 ms; abrir una carpeta de 100 marcadores 12,7 ms (1.326 nodos DOM);
  índice local 1,1 ms; búsqueda local de 2 tokens 1,6 ms; heap 6,2 MB.
- README actualizado con archivos, banco sintético, decisiones y tabla de
  regresiones.

## [1.47.0] - 2026-12-28

### Añadido
- **Verificación real de la extensión** con Chrome for Testing
  (`--load-extension`): `scripts/smoke-extension.js` comprueba el service worker,
  la CSP real de `extension_pages` (`script-src 'self'`, `worker-src 'self'`, sin
  `unsafe-*`), el Worker de importación cargando de verdad, la carga de los cinco
  módulos ligeros en idle (sin pesados), el popup y la ausencia de errores de
  consola.
- **Medición reproducible** (`scripts/medir.js`): tamaños de producción, último
  paquete, first-paint, FCP, DOMContentLoaded, load, heap tras idle, nodos del
  DOM y fin de carga de cada script, con mediana de varias rondas. Medido en
  Chrome for Testing 159 headless (3 rondas): FCP 48 ms (rango 24–80),
  DOMContentLoaded 16,3 ms, load 17,6 ms, heap 1,85 MB, 486 nodos; los cinco
  ligeros terminan hacia 28 ms.
- `scripts/verificar.ps1`: sintaxis, suite de regresión, análisis informativo,
  smoke local y smoke real en un solo comando.
- `scripts/analizar.js` (declaraciones, clases y variables CSS sin uso, ids de
  marcado y funciones duplicadas) y `scripts/smoke-local.ps1` (smoke `file://`
  con comprobaciones y código de salida 0/1).
- `scripts/instalar-chrome-for-testing.ps1`: descarga Chrome for Testing (el
  Chrome estable bloquea `--load-extension` desde la versión 137).
- **Contraste AA (4,5:1)** en los 6 temas × 6 acentos: tokens `--accent-text`,
  `--accent-on-light` y `--on-orange`; el texto de acento ya no usa el tono de
  hover; acentos oscuros (teal, green, pink, amber) y claros (blue, teal, green,
  amber, naranja) ajustados; purple oscuro aclarado; marca de seleccionado en
  `#ffffff`. Test 177 audita las 504 combinaciones resolviendo tokens.
- **Web Worker de importación** (`importacion-worker.js`): los textos de más de
  512 KB se parsean fuera del hilo principal con `importScripts('bookmarks-import.js')`;
  si no hay Worker, falla o tarda más de 30 s, se cae al parseo síncrono. La CSP
  pasa a `worker-src 'self'` y el worker entra en el zip. El árbol se sigue
  preparando en el hilo principal (no se clona `children`+`hijos`).
- Pruebas 178 (Worker real simulado con `vm`, fallback sin Worker y con Worker
  roto, tope de 200 000 nodos, popup con más de 50 carpetas), 179 (herramientas,
  guarda anti-olvido del paquete y CHANGELOG) y 180 (RSS acotado y guardas).
- Este `CHANGELOG.md`.

### Cambiado
- Popup: el desplegable de destino muestra como máximo 50 carpetas de primer
  nivel y una opción deshabilitada «… and N more folders (not listed)».
- El feed RSS recién añadido se refresca solo en el mismo gesto reutilizando el
  permiso ya pedido (`refrescarFeedsRss({ fuentes, permisoConcedido: true })`):
  no hay que pulsar Refresh ni se repite la petición de permiso.
- Decisión documentada tras medir: `cuentas.js` (14,8 KB) sigue cargándose en
  idle junto con los otros cuatro ligeros porque el avatar debe funcionar sin un
  gesto previo y su carga real ronda 0,8 ms; no se parte `cargarTodo`.
- Se elimina `formatoDeTexto`: el formato sale del mismo `parseBookmarkConFormato`
  que el árbol.
- Ayudante nativo (`BookmarksHost.cs`): se libera `f.Datos` al terminar de
  enviar cada fuente para no acumular varios perfiles grandes en memoria.
- `scripts/smoke-local.ps1` valida DOM, reloj, Pomodoro, Salud y consola (solo
  el aviso esperado del modo demo).

### Corregido
- Guardas de `closest` en los clics fuera (buscador y panel de cuentas) y en
  las filas de marcadores: un target nulo o sin `closest` ya no lanza
  `TypeError`.
- README al día: archivos nuevos, Worker, contraste, scripts de verificación,
  medición real y decisiones de alcance (renombrar marcadores y búsqueda en
  contenido quedan pospuestos).

## [1.46.0] - 2026-12-28

### Corregido
- Guardas de `matchMedia` en `initTheme` y `animateValue`; cuentas acotadas
  (id 64, etiqueta 120, correo 200).
- Importación: aviso visible si falla la carga de un módulo; semáforo global de
  8 creaciones (`conLimiteDeCreacion`); `leerTextoConTope` respeta
  `content-length`; aviso de más de 50 carpetas en el destino del popup.
- Red: `solicitarDeRed` marca `redireccion-local` si la URL final es local y
  RSS no lee fuentes locales; Wayback solo para hosts de `web.archive.org`; la
  salud no repite comprobaciones https en curso.
- Reloj reprogramado al minuto (`programarReloj`); botón de Sync con estado
  neutro inicial; Markdown escapa `(`/`)` y saltos; README al día (IndexedDB v3,
  scripts reales, Chrome for Testing).

## [1.45.0] - 2026-12-28

### Corregido
- Importación: separadores de Firefox fuera; marcador con `children: []`
  conserva su URL; entidades numéricas HTML; un solo `JSON.parse` para detectar
  formato y árbol (`parseBookmarkConFormato`); topes de 200 000 nodos y 100
  niveles con aviso de truncado; cesión del hilo entre ficheros; `try/finally`
  en `ejecutarImportacion`.
- Selección depurada al cambiar el árbol (`depurarSeleccionConArbol`); token
  aleatorio en omnibox; Wayback restringido a `web.archive.org`.

## [1.44.0] - 2026-12-28

### Corregido
- Permiso de captura pedido dentro del gesto (`ejecutarCapturaConPermiso`) y
  `captura.js` acepta el permiso ya concedido; paleta y barra de selección; sin
  selección no se pide Wayback.
- RSS con timeout de 15 s y `AbortController`, guarda `refrescoRssEnCurso` y
  permiso solo para http/https.
- Recarga real de módulos con reintento (`onerror` retira el `<script>` y
  olvida la entrada); bootstraps encadenados a `alCargarX`; oyente de menús
  idempotente en el service worker.

## [1.43.0] - 2026-12-26

### Cambiado
- Tema, panel de Apariencia, cuentas de Google y extensiones salen de `app.js`
  a módulos diferidos (`tema.js`, `apariencia.js`, `cuentas.js`,
  `extensiones.js`); `app.js` pasa de 268,2 KB a 208,7 KB.
- Bootstraps por gesto y encadenado de `tema.js` antes de los módulos que lo
  necesitan.

## [1.42.0] - 2026-12-26

### Cambiado
- Carga bajo demanda real: en idle solo entran `paleta.js`, `enfoque.js` y
  `captura.js` (42,7 KB); ajustes, papelera, salud, ayudante, importación y
  enlaces se piden al primer uso, con permiso de red en el gesto.
- Helpers de IndexedDB movidos al núcleo (`utilidades.js`).

## [1.41.0] - 2026-12-26

### Cambiado
- Limpieza y rendimiento: selector de destinos perezoso, Apariencia sin montar
  en `init`, árbol lateral incremental, accesos rápidos cacheados y guardado
  diferido del historial de uso.

## [1.40.2] - 2026-12-26

### Corregido
- Sin comodín de red si no hay enlaces públicos; guarda anti-doble-clic en el
  popup; `referrerPolicy` en RSS y Wayback; limpieza de restos.

## [1.40.1] - 2026-12-14

### Seguridad
- Tope de lectura en streaming, hosts locales con punto final, RSS sin LAN,
  remitente del service worker y tope de ajustes.

## [1.40.0] - 2026-12-14

### Cambiado
- `captura.js` y `enfoque.js` diferidos; helper único de permisos; menús solo
  en el service worker; salud en una pasada; aviso de cuota de sync.

## [1.39.2] - 2026-12-14

### Corregido
- Núcleo sin dependencias de módulos diferidos; salud a prueba de fallos;
  catálogo con conteo de copias; popup con `lastError`; deduplicación del
  service worker.

## [1.39.1] - 2026-12-12

### Corregido
- Wayback codificado y con timeout; Alt+B sin permiso `tabs`; deduplicación
  https; carpeta de pestañas y RSS con tope.

## [1.39.0] - 2026-12-12

### Añadido
- Salud http→https, archivar en Wayback, Alt+B y menú contextual, RSS manual.

## [1.38.0] - 2026-12-12

### Añadido
- Salud++ (vacías, viejos, similares), captura rápida (pestañas, popup, pegar),
  exportar HTML/JSON y enfoque (reloj, foco, Pomodoro).

## [1.37.2] - 2026-12-12

### Corregido
- Subcarpetas al importar, clave de comprobación en `link-check.js` y URL
  cacheada en el plan.

## [1.37.1] - 2026-12-12

### Corregido
- El ayudante nativo detecta Helium (host 1.1.0).

## [1.37.0] - 2026-12-12

### Cambiado
- Al importar de otros navegadores, muertos y duplicados quedan excluidos por
  defecto.

## [1.36.1] - 2026-12-11

### Corregido
- Al activar el sync se borran los trozos de notas antiguos del remoto.

## [1.36.0] - 2026-12-11

### Cambiado
- Se retiran notas y etiquetas (editor, datos, sync y exportación); Espacio en
  selección y papelera parcial.

## [1.35.0] - 2026-12-11

### Añadido
- Alt+flechas, papelera a la raíz, sync denso, instalador estable y empaquetado.

## [1.34.4] - 2026-12-11

### Seguridad
- CSV sin fórmulas; análisis de código.

## [1.34.3] - 2026-12-11

### Corregido
- Trozo parcial, despertar sin ayudante y guardas de carga.

## [1.34.2] - 2026-12-11

### Cambiado
- Motor de enlaces diferido y cuota de sync visible.

## [1.34.1] - 2026-12-11

### Cambiado
- Cuerpos de modal al helper común y cuota de sync visible.

## [1.34.0] - 2026-12-11

### Añadido
- Carga diferida de módulos, notas sincronizadas y mover carpetas con M.

## [1.33.0] - 2026-12-11

### Añadido
- Extracciones de salud/importación, mover carpetas con M y notas sincronizadas.

## [1.32.2] - 2026-12-11

### Cambiado
- Refactor estructural (scripts por sección, guarda anti-deriva y helper de
  diálogos), sin cambios de comportamiento.

## [1.32.1] - 2026-12-11

### Añadido
- Panel de marcadores con importación automática, papelera, ajustes y sync.
