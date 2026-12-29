# Bookmarks Dashboard

Extensión de Chrome (Manifest V3) que sustituye la página de nueva pestaña por
un panel de marcadores con estética de dashboard: totales, añadidos recientes,
vista general de carpetas y búsqueda.

Sin servidor ni telemetría: todo se ejecuta localmente. La comprobación de
enlaces usa la red **sólo si concedes el permiso opcional**, y el ayudante para
leer los marcadores de otros navegadores es opcional y de sólo lectura.

## Requisitos

- Chrome 105 o superior.

  El mínimo lo impone `_favicon?pageUrl=…`: en Chrome 104 ese parámetro aún
  convivía con el antiguo `page_url`, y el comportamiento no era fiable hasta
  la 105.

## Compatibilidad con Chrome 105

- `manifest.json` declara `minimum_chrome_version: "105"` y Manifest V3.
- **Auditoría estática reproducible:** `node scripts/compatibilidad.js` revisa
  los JS/CSS de producción y falla si aparece una API web, API de extensión o
  característica CSS posterior a Chrome 105 sin guarda. `scheduler.yield`
  (Chrome 129) es la única posterior a 105 que se usa: `utilidades.js` la
  protege con `typeof` y cae a `MessageChannel` (y luego a `setTimeout(0)`).
  El resto de lo usado —`OffscreenCanvas`, `createImageBitmap`,
  `content-visibility`, `inert`, `replaceChildren`, `IndexedDB`, etc.— existe
  en 105.
- **Probado con Chromium 105.0.5195.19 real** (headful): `--headless=new` no
  existe en 105 y su headless clásico no carga extensiones, por eso
  `smoke-extension.js --headful` quita esa opción. El smoke completo pasa en
  105: service worker, CSP, Worker de importación, Worker de fondo con
  `OffscreenCanvas`, `content-visibility: auto`, IndexedDB, edición de
  marcadores con Undo y popup. También pasa el zip descomprimido.
- Chrome for Testing oficial empieza en la 113; para la prueba real con 105 se
  usó un Chromium 105 (build de Playwright). Es opcional:
  `verificar.ps1` añade el paso 9 solo si defines `CHROME_105` con la ruta al
  ejecutable; `-OmitirChrome105` lo salta.

```powershell
node scripts\compatibilidad.js                       # auditoría estática (paso 8)
node scripts\smoke-extension.js --chrome $env:CHROME_105 --headful
powershell -ExecutionPolicy Bypass -File .\scripts\smoke-paquete.ps1 -Chrome $env:CHROME_105 -Headful
```

## Instalación (descomprimida)

1. Abrir `chrome://extensions`.
2. Activar **Modo de desarrollador**.
3. **Cargar descomprimida** y elegir esta carpeta.
4. Abrir una pestaña nueva.

Para verificar que quedó activa: el icono de la barra de herramientas abre el
panel en una pestaña normal (el service worker usa `chrome.action.onClicked`).

## Archivos

| Archivo | Qué hace |
| --- | --- |
| `manifest.json` | Permisos, iconos, override de nueva pestaña, service worker, CSP. |
| `index.html` | Estructura del panel. Sin scripts ni estilos inline. |
| `theme-init.js` | Aplica tema, acento y fondo antes del primer pintado (con el preview pequeño del fondo propio, sin leer la imagen completa). Es además la **lista de opciones válidas y los topes** de la apariencia (`APARIENCIA_LIMITES`). |
| `precarga-arbol.js` | En el `<head>` (solo `chrome-extension://`): lee primero la caché especulativa del árbol en IndexedDB (tope 60 ms) y después lanza `chrome.bookmarks.getTree`, antes de los scripts del cuerpo; deja ambos resultados en `__arbolCachePrecargada` / `__arbolPrecargado` para que `loadBookmarks` los consuma una sola vez. |
| `urls.js` | Módulo mínimo en cabeza (2,4 KB): `normalizarUrl`, `urlImportable` y sus constantes. Lo cargan el service worker y el popup solos, y la página antes que `comun.js`; el Worker lo importa primero. |
| `comun.js` | Helpers mínimos en cabeza: `limpiarTexto`, `atributo`, `esDominioLocal`, `leerTextoConTope`, `origenDeRed`/`origenesDeRed` y la clave de la copia de comprobación. Lo comparten app.js, enfoque.js y el Worker sin cargar los motores grandes; ya no duplica `urls.js`. |
| `styles.css` | Estilos; los colores viven en tokens (`:root`, los `[data-theme]` y los `[data-accent]`). |
| `app.js` | Núcleo: lectura de marcadores, render, búsqueda, navegación, edición de marcadores (título y URL con Undo), carga de módulos diferidos, bootstraps y helpers comunes (`obtenerArbolDeMarcadores`, `esCampoEditable`, `apiPermisosDisponible`, `comoPromesa`, `pedir/tiene/quitarPermisosOpcionales`, `abrirEnChrome`, diálogos). |
| `utilidades.js` | En cabeza: búsquedas guardadas, títulos vacíos, colores de carpeta, `fechaDeHoy`, `descargarArchivo`, `cederHilo` y los helpers de IndexedDB (`IMPORT_BD_*`, `abrirBdImportacion`, `leer/escribir/borrar/vaciar`). La exportación vive en `herramientas.js`. |
| `herramientas.js` | Bajo demanda: exportación (CSV, Markdown, HTML Netscape y JSON) y `initExportar`; se pide al abrir el menú de exportar o al lanzar una exportación desde la paleta. |
| `captura.js` | Diferido en idle (ligero): guardar pestañas abiertas, pegar enlace, archivar en Wayback y activar el menú contextual. |
| `enfoque.js` | Diferido en idle (ligero): reloj, foco del día y Pomodoro; feeds RSS manuales. |
| `paleta.js` | Diferido en idle (ligero): paleta de comandos (Ctrl/Cmd+K), panel de atajos y el comando que enciende cada módulo pesado. |
| `tema.js` | Diferido en idle (ligero): estado de la apariencia, validadores (`temaValido`, `acentoValido`, `fondoValido`, `imagenSegura`, `veloDeAjuste`), `aplicarApariencia`/`guardarApariencia`, almacenamiento de la foto completa en IndexedDB (con respaldo en `localStorage`), migración de fotos antiguas, el interruptor de tema de la cabecera (`initTheme`) y el puente con `fondo-worker.js` (`procesarFondoEnWorker`, `crearPreviewDeFondo`). |
| `cuentas.js` | Diferido en idle (ligero): cuentas y aplicaciones de Google (avatar de la cabecera, panel y enlaces con `authuser`). |
| `apariencia.js` | Bajo demanda: panel de Apariencia (temas, acentos, fondos, velo), imagen de fondo propia y restablecer; se pide al abrir el panel (botón de la cabecera o paleta), después de `tema.js`. La subida manda la foto a `fondo-worker.js` y cae al canvas del hilo principal si el Worker no está. |
| `fondo-worker.js` | Web Worker de fondo propio: con `createImageBitmap` + `OffscreenCanvas` recompresa la foto completa y genera el preview JPEG en una sola carga de la imagen; la CSP permite `worker-src 'self'` y entra en el paquete. |
| `extensiones.js` | Bajo demanda: sección de extensiones y modal de detalle; el permiso `management` es opcional y se pide solo en el clic; se pide al tocar la sección o usar sus botones (refrescar, buscador de la tienda, página `chrome://extensions`). |
| `ajustes.js` | Bajo demanda: copia de ajustes (Export/Import) y sincronización opcional; se pide al abrir Apariencia, al pulsar sus botones o en idle solo si Sync está activo. Necesita `tema.js` (lo encadena `cargarModuloAjustes`). |
| `papelera.js` | Bajo demanda: historial de borrados de 30 días con restauración; se pide al primer borrado o al abrir la papelera. |
| `salud.js` | Bajo demanda: salud de la biblioteca y duplicados; se pide al pulsar sus botones o desde la paleta. |
| `ayudante.js` | Bajo demanda: protocolo con el ayudante nativo; se pide junto con `importacion.js`. |
| `importacion.js` | Bajo demanda: importar de otros navegadores (estado, detección automática y explorador); se pide al usar la sección Other Browsers, la paleta o el importador de Chrome, después de `bookmarks-import.js`. Los textos de más de 512 KB se parsean en `importacion-worker.js`; si no hay Worker o falla, se parsean en el hilo principal. |
| `importacion-worker.js` | Web Worker de importación: carga `urls.js`, `comun.js` y `bookmarks-import.js` con `importScripts` y devuelve `{ arbol, formato }` para textos grandes. La CSP permite `worker-src 'self'`. |
| `enlaces.js` | Bajo demanda: motor de comprobación de enlaces y su explorador; se pide al pulsar Check links/Clear, tocar la sección Broken Links, abrir Salud o buscar con operadores. |
| `popup.html` / `popup.js` | Popup del icono («Save this page»): título editable y carpeta destino recordada. |
| `bookmarks-import.js` | Bajo demanda, módulo puro: parsers de marcadores (HTML, JSON de Chromium, JSON de Firefox), detección de perfiles, normalización de rutas, descompresión LZ4, topes de árbol y deduplicación. Usa `normalizarUrl`/`limpiarTexto`/`atributo` de `comun.js`; se pide con el ayudante, la importación o el Worker. Sin DOM ni API de Chrome. |
| `link-check.js` | Bajo demanda, módulo puro: reúne los enlaces del árbol de Chrome, traduce la respuesta del servidor a una severidad honesta, agrupa los problemas y lanza la cola de comprobación. Usa `esDominioLocal`, `leerTextoConTope` y la clave de copia de `comun.js`; se pide antes que `enlaces.js` o desde la salud. Sin DOM ni `fetch` (la red se pasa por parámetros). |
| `background.js` | Service worker: omnibox `bm`, atajos globales (`Alt+B` / `Alt+Shift+B`), dueño único del menú contextual y guardado deduplicado (normaliza con `urls.js`, 2,4 KB; no carga `comun.js` ni los parsers). |
| `native-host/` | Ayudante nativo opcional (C#): detecta todos los navegadores instalados en un clic. Ver su propio `README.md`. |
| `test/logica.test.js` | Pruebas de lógica sin dependencias (mini-DOM + API simulada). |
| `scripts/verificar.ps1` | Verificación completa: sintaxis, suite, análisis, smoke local, smoke real con la extensión cargada, smoke del paquete descomprimido, ayudante nativo opcional (`-OmitirAyudante`), auditoría de compatibilidad con Chrome 105 (paso 8), smoke real con 105 si `CHROME_105` apunta al ejecutable (paso 9; `-OmitirChrome105`) y auditoría de accesibilidad en Chrome real (paso 10; `-OmitirAuditoria`). |
| `scripts/compatibilidad.js` | Auditoría estática de Chrome 105: revisa manifest, JS y CSS de producción y falla ante cualquier API o característica posterior a 105 sin guarda; lista las que sí están protegidas (`scheduler.yield`). |
| `scripts/auditoria-accesibilidad.js` | Auditoría real en Chrome for Testing (CDP): nombres accesibles en el árbol AX, ids y referencias ARIA, foco de teclado y trampa de foco del editor con `Tab`/`Escape`, zoom 200 % (640×360), alto contraste, movimiento reducido y errores de consola. 26 comprobaciones. |
| `scripts/medir.js` / `scripts/analizar.js` | Medición reproducible (tamaños + carga real en Chrome for Testing; `--sintetico 2000` siembra un perfil grande por la API de bookmarks, `--cache-arbol` compara primera pestaña sin caché con rondas cacheadas y `--fondo` mide un fondo pesado con preview) y análisis informativo de código/CSS sin uso. |
| `scripts/smoke-local.ps1` / `scripts/smoke-extension.js` | Smoke `file://` sin extensión y smoke real con `--load-extension` por CDP (Chrome for Testing). `--dir <carpeta>` carga la extensión desde otra copia (por ejemplo el zip descomprimido) y `--headful` quita `--headless=new` para Chromium 105 o anterior. |
| `scripts/smoke-paquete.ps1` | Genera el zip (o usa `-Zip`), lo descomprime en una carpeta temporal y ejecuta `smoke-extension.js --dir` sobre esa copia para detectar ficheros olvidados en el paquete; `-Chrome` y `-Headful` permiten probarlo con Chromium 105. |
| `scripts/instalar-chrome-for-testing.ps1` | Descarga Chrome for Testing (el Chrome estable bloquea `--load-extension` desde la 137). |
| `scripts/empaquetar.ps1` | Genera el zip de `dist/` (incluye `importacion-worker.js` y `fondo-worker.js`; deja fuera tests y herramientas). |
| `CHANGELOG.md` | Historial breve de versiones; la más reciente coincide con `manifest.json`. |

## Decisiones que conviene no deshacer

**Nada de `innerHTML` con datos de marcadores.** Títulos y URLs los controla el
usuario, así que todo el DOM se construye con `createElement` + `textContent`.
Cualquier vuelta a `innerHTML` reintroduce XSS. Tampoco hay atributos de evento
inline (`onclick`, `onerror`): la CSP de MV3 los bloquea, así que todo va por
`addEventListener`.

**`urlSegura()`** es una lista blanca de protocolos (`http`, `https`, `chrome`,
`chrome-extension`). Todo lo demás (`javascript:`, `data:`, `blob:`, y también
`ftp:`, `file:` y `about:`) se descarta: los tres últimos son vectores de fuga
hacia el sistema de archivos del usuario o no se guardan como favorito de verdad.
Los marcadores descartados tampoco cuentan en los totales, así que el número de
la tarjeta coincide siempre con lo que se ve.

**Los enlaces `chrome://` y `chrome-extension://` se abren con
`chrome.tabs.create`.** Chrome bloquea esos `href` desde páginas de extensión, y
los bloquea *también con modificadores*: Ctrl+clic, Cmd+clic y clic medio no
abren nada (o dejan una pestaña en blanco). Por eso `reforzarApertura()`
intercepta siempre —clic izquierdo, `auxclick` del botón central y `Enter` con el
enlace enfocado— y traduce el modificador a `active: false` para que "abrir en
segundo plano" siga funcionando. El `href` se mantiene con la URL real, así que
el menú contextual y "copiar enlace" siguen dando la dirección correcta.

**La CSP incluye `img-src 'self' data:`** para que se vea el icono de respaldo
(`FALLBACK_ICON` es una URL `data:`).

**`theme-init.js` es un archivo externo y síncrono en `<head>`.** Tiene que ir
antes de `styles.css` para fijar `data-theme`, `data-accent` y el fondo antes del
primer pintado y evitar el flash: con el tema claro activo se vería un latigazo
oscuro, y con un fondo de pantalla el latigazo del color plano más la foto
entrando a destiempo. No puede convertirse en script inline: la CSP lo rechaza.

**Las opciones válidas de la apariencia y sus topes viven sólo en `theme-init.js`.**
Ese archivo se expone como `APARIENCIA_LIMITES` (claves de `localStorage`, listas
de temas / acentos / fondos, modos, topes y el saneado de la imagen) y `app.js` se
los lee para pintar sus controles: si una opción no está ahí, no se aplica ni
aunque esté escrita a mano en `localStorage`, y no hay dos listas que puedan
descuadrarse con lo que hay en la hoja.

**El favicon del respaldo usa `addEventListener('error', …, { once: true })`.**
Un `onerror` inline está bloqueado por la CSP, y sin `once: true` un fallo del
propio icono de respaldo entraría en bucle.

**`FALLBACK_ICON` es una constante única.** Antes el mismo base64 estaba
duplicado en varios sitios.

**Al ordenar, nunca se muta `estado.foldersList`.** Se copia primero
(`[...estado.foldersList].sort(...)`).

**El comparador es uno solo y está cacheado.** `compararTexto()` usa un
`Intl.Collator` único (`COLADOR`) en vez de llamar a `localeCompare` (que crea
un `Intl.Collator` nuevo en cada llamada). El orden es **exactamente** el mismo:
la especificación define `localeCompare` como `new Intl.Collator(...).compare`.
Con 5 000 carpetas son 3,2 ms en vez de 111,8 ms.

**La jerarquía del árbol lateral se cachea.** `construirJerarquia()` reutiliza
la anterior mientras la lista de carpetas no cambie (`estado.foldersVersion`
sube con cada alta, baja o renombrado): antes, cada navegación la reconstruía
y reordenaba entera (2,06 ms con 5 000 carpetas, una y otra vez).

**`recorrerNodo()` ya no filtra por `id !== '0'`.** La raíz de `getTree()` se
salta *estructuralmente*: `procesarArbol()` recorre sólo sus hijos. Filtrar por
título dejaba fuera las carpetas creadas sin nombre, y filtrar por id convertía
un detalle de implementación de Chrome en una regla de negocio.

**`foldersList` y `foldersMap` se construyen siempre juntos**, a través de
`fijarCarpetas()`. Antes el modo demo escribía la lista a mano y dejaba el mapa
vacío, así que las subcarpetas mostraban `?` en lugar de su recuento real.

**La red de la comprobación de enlaces está inyectada, no llamada.** `link-check.js`
es lógica pura: recibe la función de red por parámetro (`solicitar`) y devuelve
siempre objetos planos. Así el arnés simula un 404, un 500 o un vídeo borrado sin
tocar la red real, y `app.js` es el único sitio donde hay `fetch`.

**`fetch` a pelo, sin cabeceras propias.** `GET` con `mode: 'no-cors'`,
`redirect: 'manual'`, `credentials: 'omit'`, `cache: 'no-store'` y
`referrerPolicy: 'no-referrer'`. Cualquier cabecera propia (un `User-Agent` "de
navegador", un `Accept` raro) convierte la petición en un *preflight* CORS y el
sitio se niega a contestar: la comprobación se volvería contra sí misma. Con
permiso de host, `no-cors` sigue devolviendo una respuesta `basic` legible para
un 200; un 3xx se convierte en `opaqueredirect` (sin `Location`) y **no se
sigue**. El cuerpo **sólo se lee** si se pidió (`pedirTexto`) y si el
`content-type` parece una página: los vídeos pesan gigabytes y el tope
(`COMPROBACION_TOPE_TEXTO`, 200 000 caracteres) protege la memoria de la
pestaña.

**El permiso de acceso web es OPCIONAL y se pide con un clic.** Igual que
`management`: se declara en `optional_host_permissions` del manifest, **no** en
`permissions`, y `chrome.permissions.request()` se llama **sin ningún `await` por
delante**, dentro del propio manejador del clic, porque Chrome solo admite el
diálogo desde un gesto del usuario. Añadirlo a `permissions` volvería a instalar
la extensión avisando de "leer y modificar datos en todos los sitios web".

**Nunca se declara "roto" lo que no se ha comprobado.** Un 403 puede ser el sitio
bloqueando al robot, un 5xx puede ser el servidor caído ayer y un `http:` sin
respuesta puede ser que nunca tuvo HTTPS. Por eso hay severidades distintas
(`roto`, `aviso`, `no-comprobable`) y el usuario decide con ellas qué se borra.
La regla está escrita en `link-check.js`, no en la interfaz.

**El tope de la comprobación no manda sobre la lista de vivos.**
`idsDeMarcadoresVivos()` recorre el árbol **sin tope** (`MAX_SAFE_INTEGER`) porque
esa lista decide qué resultados siguen sirviendo. Con el tope de la comprobación
dentro, el marcador número 3001 aparecería como "ya no existe" y su problema
guardado se tiraba de la lista aunque el marcador siguiera en Chrome.

**El reparto de la columna se guarda como pesos, no como píxeles.** Cuatro
paneles con `flex-grow` proporcional aguantan cualquier alto de ventana; cuatro
alturas fijas en píxeles dejarían huecos o recortarían zonas al cambiar de
pantalla. Los pesos se normalizan a suma 1 y, si la copia guardada está rota, se
vuelve a los de fábrica: una columna sin reparto es peor que una con el reparto
por defecto.

## Columna izquierda: árbol de carpetas

A la izquierda hay un árbol con la estructura de carpetas de los marcadores.

- **El triángulo despliega; el nombre navega.** Igual que en cualquier
  explorador de archivos. Pulsar el nombre va **directo** a esa carpeta: es
  navegación absoluta (se construye el camino completo hasta ella), no un
  nivel más, para no obligar a bajar nivel a nivel.
- La carpeta abierta aparece marcada, y **su camino se despliega solo**.
- El recuento de cada carpeta va a la derecha.
- El botón `‹` de la cabecera pliega la columna a un raíl de 40 px. **El
  plegado se recuerda** en `localStorage`: quien prefiere la columna recogida no
  tiene que plegarla en cada pestaña nueva.

**La columna son cuatro zonas redimensionables.** Debajo del árbol conviven
Extensiones, otros navegadores y enlaces rotos: son cuatro paneles con un divisor
de 8 px entre cada dos. Se arrastran con el ratón, se afinan con las flechas
(`Shift` mueve 32 px) y el doble clic devuelve el reparto de fábrica. El reparto
se guarda en `localStorage` (`sidebarPaneles`) **como pesos**, no como píxeles,
así que al cambiar el alto de la ventana las cuatro zonas se reparten solas.
Antes no había divisores y el árbol era la única zona que podía encogerse: en
cuanto las otras tres crecieron, se quedó en un dedo de alto y las carpetas
desaparecieron de la vista. El mínimo de cada zona es de 64 px y, si ni eso cabe,
la columna se desplaza entera en vez de recortar una sección.

**No hay llamadas a la API extra.** El árbol se reconstruye a partir de
`estado.foldersList`, que ya guarda el `padreId` de cada carpeta (lo añade
`recorrerNodo()` en la misma pasada que cuenta los marcadores). El panel
principal ya paga el `getTree()`; no se duplica.

**Pintado incremental.** Una carpeta plegada pinta **una** fila, no todas sus
hijas: una cuenta con 300 subcarpetas no crea 300 nodos hasta que se despliega.
Hay además un tope de 600 nodos por repintado, para que un árbol enorme no
tumbe el hilo principal. Ese tope es **acumulativo y ampliable**: si quedan
carpetas sin pintar aparece **Show more folders**, que añade otro tramo de 600.
Antes sólo se avisaba de que había más, sin ninguna forma de llegar a ellas
desde la columna lateral.

**El foco sobrevive al repintado.** El árbol se reconstruye entero al navegar
(y en cada repintado diferido), así que el nodo enfocado se recuerda por su
`data-nodo-id` y se vuelve a enfocar después. Sin eso, navegar con el teclado
mandaba el foco al `<body>` en cada paso.

La navegación desde el árbol es una rama nueva, así que vacía el "adelante"
igual que abrir una carpeta desde el panel.

## Cuentas y aplicaciones de Google

En la esquina superior derecha hay un avatar que abre un panel con las cuentas
de Google y un acceso directo a 16 aplicaciones.

**Lo que NO se puede replicar.** Chrome enseña su propio selector de cuenta en
esa misma esquina, pero es **interfaz del navegador**: la dibuja el WebUI
interno de `chrome://newtab`. Una extensión que reemplaza la página nueva
sustituye ese WebUI entero, así que no puede dibujarlo ni recuperarlo. Y no
hay ninguna API pública que devuelva la lista de cuentas del perfil.

`chrome.identity.getProfileUserInfo()` es lo más parecido que hay, pero:

- Exige el permiso `identity.email` (aviso de permisos al instalar).
- Sólo devuelve la cuenta **principal** del perfil, nunca las secundarias.
- Devuelve el correo y un id ofuscado, **no** el avatar.

Por eso esta extensión **no pide ningún permiso nuevo**: las cuentas las
configura el usuario, en el propio panel.

**Cómo se decide qué cuenta se abre.** Google numera las cuentas del perfil
(0 = la primera con la que se inició sesión) y acepta dos formas de pedirlas:

| Forma | Servicios | Robustez |
| --- | --- | --- |
| `/u/N/` (ruta) | Gmail, Drive, Calendar, Photos | El índice cambia si se reordena el inicio de sesión. |
| `?authuser=X` (query) | El resto | Admite un índice **o un correo**. |

Si la cuenta tiene correo, se usa siempre `?authuser=correo`: es la forma
robusta, porque no depende del orden. Sin correo se cae al índice. Es
justamente el bug que arrastran los marcadores de Google guardados a mano
("se abre con la cuenta equivocada").

Las cuentas se guardan en `localStorage` (igual que el tema), así que no hace
falta el permiso `storage`. "Manage accounts" abre el selector de cuentas real
de Google, con las cuentas y los avatares de verdad.

## Gestión de extensiones

Debajo del árbol de carpetas, en la misma columna izquierda, hay una sección
**Extensions** que lista las extensiones instaladas y permite gestionarlas:
activar, desactivar, quitar, abrir sus opciones, ver su web y abrir su ficha en
Chrome. Es, en todo lo que la API permite, el equivalente del menú de
extensiones de `chrome://extensions`.

### El permiso es opcional (a propósito)

`management` está declarado en **`optional_permissions`**, no en `permissions`:

```json
"permissions": ["bookmarks", "favicon"],
"optional_permissions": ["management"]
```

Chrome avisa de los permisos obligatorios **al instalar**. Con `management`
como obligatorio, instalar la extensión mostraría *"Manage your apps,
extensions, and themes"* aunque el usuario no quisiera usar esa función. Como
permiso opcional, **no hay aviso al instalar** y Chrome pregunta sólo en el
momento en que el usuario pulsa **Grant access…**, con su diálogo nativo.

Hasta que se concede, la sección no inventa nada: explica qué hace falta y
ofrece el botón. Al concederlo, se lee la lista y se registran los listeners
de `chrome.management`.

`management` **sí** puede ser opcional: no está en la lista de permisos que
Chrome exige obligatorios (`debugger`, `declarativeNetRequest`, `devtools`,
`experimental`, `geolocation`, `mdns`, `proxy`, `tts`, `ttsEngine`,
`wallpaper`).

### Qué acción hace cada botón

| Acción | Cómo se hace | Limitación real |
| --- | --- | --- |
| Ver / gestionar | `chrome.management.getAll()` | — |
| Activar / desactivar | `chrome.management.setEnabled()` | Exige un gesto del usuario y Chrome puede pedir confirmación. |
| Quitar | `chrome.management.uninstall(id, {showConfirmDialog: true})` | Chrome enseña **su** diálogo nativo; si el usuario cancela, la promesa resuelve con `false` y no se quita nada. |
| Página de opciones | `chrome.management.openExtensionOptionsPage()` | Sólo si la extensión tiene `optionsUrl`. |
| Ficha en Chrome | `chrome.tabs.create({url: 'chrome://extensions/?id=…'})` | Si el navegador lo bloquea, se avisa en vez de fingir que se abrió. |
| Web de la extensión | Se abre su `homepageUrl`. | Sólo si la tiene. |
| Lanzar app | `chrome.management.launchApp()` | Sólo para `app` y `hosted_app`. |
| **Añadir** | Abre la **Chrome Web Store** con la búsqueda escrita | **No hay API para instalar extensiones.** El usuario tiene que pulsar "Add to Chrome". |
| Avisos de permisos | `getPermissionWarningsById()` | Sólo lectura. |

### Lo que NO se puede hacer (y no se simula)

- **Instalar** una extensión: no existe API. "Añadir" abre la Chrome Web Store.
- **Fijar** una extensión en la barra de herramientas: no existe API.
- **Reparar** ("reload") otra extensión: `chrome.runtime.reload()` recarga
  **esta** extensión, no las demás.
- **Cambiar** los permisos, el acceso a sitios o el modo incógnito de otra
  extensión: `ExtensionInfo.permissions`, `hostPermissions` e `incognito` son de
  **sólo lectura**. Se muestran en el modal y se cambian desde "Details in
  Chrome".

Estas carencias son de la API, no de la implementación: el botón **Details in
Chrome** lleva a la página donde sí se pueden hacer.

### Detalles de implementación

- **Icono propio.** El `iconUrl` de otra extensión apunta a recursos
  `chrome://` o `chrome-extension://` de **otro origen**: la CSP
  (`img-src 'self' data:`) no deja cargarlos. Por eso cada fila usa una pieza
  de puzzle dibujada con `createElementNS`.
- **`setEnabled` desde el `click`, no desde el `change`.** Chrome exige un
  gesto del usuario, y en el `change` ya no lo hay: el `click` sí (y el
  navegador ya ha actualizado `checked` antes de dispararlo).
- **La propia extensión no se puede gestionar.** Aparece marcada con `this`,
  sin interruptor y sin botón de quitar: una extensión no puede desactivarse ni
  desinstalarse a sí misma.
- **Los eventos** `onInstalled`, `onUninstalled`, `onEnabled` y `onDisabled`
  refrescan la lista sin recargar la página. Sólo existen con el permiso
  concedido, así que se registran en ese momento y sólo una vez.
- **Sin `chrome.tabs`:** `chrome.tabs.create()` no necesita ese permiso, así
  que abrir la ficha de una extensión no añade ningún permiso nuevo.

## Marcadores de otros navegadores

La tercera sección de la columna izquierda (**Other Browsers**) permite ver,
explorar e importar los marcadores que el usuario tiene en **otros
navegadores** instalados en el equipo.

### Cómo se leen (y qué permiso hace falta)

Una extensión de Chrome **no puede enumerar el disco**: no hay `fs`, ni
`chrome.fileSystem`, ni ninguna API que devuelva los marcadores de otro
navegador. Chrome tiene su propio importador (`chrome://settings/importData`),
pero una extensión no puede dispararlo ni decidir qué se duplica.

La lectura se hace con **File System Access**: el usuario elige **una** carpeta
con el diálogo nativo del sistema y el navegador entrega un *handle* para
recorrerla. No es una ruta arbitraria: es exactamente la carpeta que el usuario
acaba de autorizar.

**Pero Chrome no deja autorizar cualquier carpeta.** Su lista de bloqueo
(`chrome_file_system_access_permission_context.cc`) prohíbe `%LOCALAPPDATA%` y
`%APPDATA%` **con todo su contenido** (`kBlockAllChildren`), la carpeta del
usuario y, por ser padres de una ruta bloqueada, también `C:\Users` y `C:\`.
Elegir `…\AppData` en el selector moderno abre el diálogo *"No se puede abrir
esta carpeta — contiene archivos del sistema"* y no hay forma de saltarlo desde
una extensión.

El proceso es **automático**: no hay que buscar ninguna carpeta de navegador.
El camino principal es el ayudante nativo, y el único otro camino es importar
un **fichero** concreto (una exportación o el `Bookmarks` suelto):

| Camino | Qué se elige | Qué lee |
| --- | --- | --- |
| **Ayudante nativo** (instalación única) | Nada, nunca: se instala una vez | Todos los navegadores y todos sus perfiles |
| **Import a file…** | Un fichero: el `Bookmarks`, un `.jsonlz4` o un HTML exportado | Ese fichero (también vale arrastrarlo encima) |

El ayudante es un pequeño ejecutable local (`native-host/`, ver su README) que
habla con la extensión por **native messaging**: mira las rutas habituales de
cada navegador y le pasa los ficheros. Es de sólo lectura y no acepta rutas del
exterior. Una vez instalado, acercarse a la sección escanea solo (primer gesto
sobre el panel, con la caché de 6 horas como cortafuegos) y el botón
**Find browsers on this computer** reescanea sin abrir ningún diálogo.

Sin ayudante **no se abre ningún selector de carpetas**: la sección enseña la
instalación única (Setup, con el comando exacto ya puesto) y deja
**Import a file…** y el importador de Chrome como alternativas.

- **Permisos**: `bookmarks`, `favicon` y `nativeMessaging`. Este último sólo
  sirve para hablar con el ayudante; sin él instalado no se usa para nada. No
  hay `downloads` ni `fileSystem`.
- Si el navegador está instalado **fuera** de `AppData`, da igual: con el
  ayudante no hay que elegir ninguna carpeta, esté donde esté (su lista de
  rutas fijas cubre los canales y variantes habituales).

### El ayudante: detección de un clic

Instalación (una vez, sin administrador):

```powershell
powershell -ExecutionPolicy Bypass -File .\native-host\install.ps1
```

Compila el ejecutable con el `csc.exe` que ya trae Windows, descubre el ID de
la extensión leyendo las Preferencias de Chrome/Edge y registra el host en
`HKCU` para Chrome, Edge, Chromium, Brave, Vivaldi y Opera. Después hay que
**recargar la extensión** (el manifest cambia) y la sección muestra
**Helper active**.

- La extensión sólo manda `ping` y `detect`; el host busca en su lista fija de
  rutas y contesta con los ficheros troceados (Chrome limita a 1 MB cada
  mensaje del host).
- Sólo lee el **usuario actual**, y sólo marcadores: nada de cookies,
  contraseñas ni historial.
- Si no está instalado, la sección lo dice y enseña directamente el **Setup**
  con el comando exacto, incluido el ID de la extensión. Nada se rompe: quedan
  **Import a file…** y el importador de Chrome.
- Si falla a mitad, se avisa con el motivo y se ofrece **Check again**; no se
  finge una detección que no ha ocurrido.
- Una vez que ha respondido bien en este equipo, la detección se reanuda sola
  al abrir la pestaña cuando la caché supera las 6 h (sin la marca de «ya
  funcionó», no se despierta nada hasta el primer gesto). Si su versión no es
  la esperada por el protocolo, la sección lo dice y enseña la actualización,
  sin dejar de detectar.
- **Los avisos del host llegan.** El host manda cada aviso con la etiqueta
  `evento: "aviso"` (sin ella, el cliente lo descartaba y se perdían *todos*:
  son el "por qué tu Firefox no aparece"). Y el cliente ya no depende de que
  el host se acuerde: un mensaje sin `evento` pero con `mensaje` se acepta
  como aviso. Perder la explicación es peor que aceptar un mensaje de más.
- `-NoBuild` **no compila**: usa el ejecutable que ya haya y, si no lo hay, lo
  dice con claridad en vez de compilarlo igualmente (que es lo que hacía antes,
  con lo que el interruptor no servía para nada).

### Por qué hace falta instalar algo (y por qué no se puede evitar)

Saber dónde está cada navegador **no** es lo mismo que poder leerlo. Una
extensión de Chrome corre en un **sandbox** y no tiene ninguna API que le
permita abrir un fichero por su ruta:

| Vía | ¿Sirve para leer una ruta conocida? |
| --- | --- |
| `<input type="file">` | **No**: el usuario tiene que elegir el fichero. |
| `showDirectoryPicker()` | **No**: devuelve un *handle* de lo que el usuario eligió, no una ruta. |
| `fetch("file:///C:/…")` | **No**: `file://` está bloqueado para las extensiones. |
| `chrome.fileSystem` | **No existe**: era de las Chrome Apps y se eliminó hace años. |
| `chrome.downloads` | Descarga **hacia** una ruta; no lee de ella. |
| `chrome.management` | Lista extensiones, no ficheros del disco. |
| `navigator.storage.getDirectory()` | Es el sistema de ficheros **privado de la extensión**, no el disco real. |
| Native messaging | **Sí**: exige instalar un programa local. Es lo que hace `native-host/` (opcional) para la detección de un clic. |

Y hay una razón de fondo: si una extensión pudiera leer cualquier ruta por su
cuenta, cualquier extensión maligna podría leer tus perfiles de navegador
(cookies, contraseñas, sesiones) sin que hagas nada. Por eso la **autorización
va siempre por delante**: o instalas tú el ayudante (sólo lectura, sólo rutas
fijas de marcadores, sin aceptar rutas del exterior), o eliges tú el fichero
concreto en el diálogo nativo.

**Lo que sí es automático**, una vez instalado el ayudante:

- Al acercarse a la sección (primer gesto sobre el panel) se comprueba el
  ayudante y, si la caché no es fresca, **se reescanea solo**: cada navegador
  con todos sus perfiles (`Default`, `Profile 1`, `Profile 2`…), sin entrar
  perfil por perfil ni pegar ninguna ruta.
- Lo detectado se **cachea** 6 horas, así que la lista sigue en el panel al
  abrir una pestaña nueva aunque el disco no se vuelva a leer.
- El botón **Find browsers on this computer** (y el **Rescan** de la línea de
  estado) fuerzan el reescaneo sin abrir ningún diálogo.

En resumen: **una** instalación, y después ningún paso manual.

### Detección: qué se elige y qué encuentra

La sección tiene un botón (**Find browsers on this computer**) y ninguna
ruta que teclear ni carpeta que buscar:

1. **Con el ayudante instalado**, al acercarse a la sección (primer gesto sobre
   el panel) —o al pulsar el botón— el ayudante lee todos los navegadores y
   todos sus perfiles, y cada fuente llega ya identificada (navegador, clave,
   perfil y ruta completa los pone su meta).
2. **Sin él**, el botón no abre ningún diálogo: enseña la instalación única
   (Setup, con el comando exacto) y el aviso lo dice en una línea. Los caminos
   que quedan son **Import a file…** (un fichero suelto: el `Bookmarks` de un
   perfil, un `.jsonlz4` de Firefox o un HTML exportado, también arrastrándolo
   encima) y el botón **Chrome's importer**, que abre el importador nativo de
   Chrome —el único capaz de leer `places.sqlite` de Firefox—.

Si el escaneo no encuentra nada, la sección **lo dice** y enumera qué rutas
miró el ayudante. Es lo que distingue «este navegador no se ha detectado» de
«hay un problema de instalación».


**No sólo la versión estable.** La misma detección cubre los canales y las
variantes que la gente tiene instalados de verdad: Chrome Beta / Dev / Canary
(`Chrome SxS`), Edge Beta / Dev / Canary (`Edge SxS`), Brave Beta / Nightly,
Vivaldi Snapshot, Chromium, Helium (`imput\Helium\User Data`), Yandex,
Opera GX, y Waterfox / LibreWolf en la
familia de Firefox. También las rutas de Linux (`~/.config/...`, `~/.mozilla`,
`~/.waterfox`, `~/.librewolf`) y las de macOS.

**Opera no tiene carpeta `Default`.** Su fichero `Bookmarks` está en la raíz
de `Opera Stable` / `Opera GX Stable`, al lado de `Cache`. El ayudante mira
también la raíz de cada navegador, no sólo sus subcarpetas; antes Opera no se
detectaba **nunca** por esa vía.

### Sin selectores de carpetas (a propósito)

Hubo una época en la que el botón principal abría un selector para que el
usuario buscara la carpeta de cada navegador (`showDirectoryPicker()` o el
input clásico). Se eliminó entero, por tres motivos acumulados:

1. **Era justo el paso a eliminar.** Encontrar `…\User Data` o `…\Profiles` de
   cada navegador es exactamente la búsqueda que el usuario no debería hacer.
2. **Chrome bloquea esas rutas en su selector moderno** (`AppData`, la carpeta
   del usuario, `C:\Users`, `C:\`): el diálogo se abre y se rechaza antes de
   que la extensión vea nada.
3. **El selector moderno además falla dentro de las extensiones** (bug
   conocido de Chromium, issue 347647398): el diálogo no aparece o aborta.

Regla general: **ningún error se traga y ningún paso manual se disfraza de
automático**. Si el ayudante está, la detección es suya (rutas fijas, sin
diálogos); si no está, la sección enseña la instalación única en vez de abrir
un selector que obligue a buscar carpetas.

### La lista sobrevive a las recargas

Los navegadores detectados se **cachean en IndexedDB** (el árbol de marcadores
es JSON plano, así que se serializa sin problema; el fichero original no se
guarda, sólo sus datos ya interpretados).

Sin esto, la sección aparecía **vacía en cada pestaña nueva**: la página de
nueva pestaña se recarga en cada pestaña que se abre, y las fuentes vivían sólo
en memoria. Ahora, al abrir la página, la lista está ahí al instante y el
escaneo sólo hace falta para refrescarla.

La caché es **fresca durante 6 horas** (`IMPORT_TTL_ESCANEO_MS`). Antes se
reescaneaba el disco en **cada** pestaña nueva aunque los datos fueran de hacía
un segundo: decenas de lecturas en segundo plano, sin indicador y sin que nada
hubiera cambiado. Pasado ese plazo, o al pulsar **Rescan**, se vuelve a leer.

Las dos entradas (el escaneo automático del ayudante y el fichero suelto)
**guardan la caché**, así que la lista nunca se pierde por el camino usado.

El escaneo es **dirigido**, no una búsqueda ciega: el ayudante va directo a las
rutas donde cada navegador guarda sus marcadores (Edge, Brave, Opera, Vivaldi,
Yandex, Chromium, los perfiles de Chrome y sus canales, y Firefox y sus
variantes, en Windows, macOS y Linux). No se toca `node_modules` ni el resto
del árbol, así que es rápido. Y si no hay nada que importar, se dice qué se
buscó en vez de dejar la lista vacía sin explicación.

### El id de una fuente lleva navegador y ruta

El fichero se llama `Bookmarks` en todos los navegadores Chromium, y dos
perfiles de Firefox pueden llamarse igual (`abc123.default-release`) estando en
cuentas distintas. Sin el navegador **y la ruta completa** en el id de la
fuente, una pisaría a la otra al añadirlas a la lista. Por eso cada fuente del
ayudante lleva un id `clave:ruta` (y cada aviso, su perfil y su ruta), y la
identidad ya no se deduce de rutas relativas de ningún diálogo: la pone la
meta que devuelve el ayudante.

**Consultar no es importar.** Al pulsar una fuente se abre el explorador con
el árbol completo del otro navegador: se puede recorrer, buscar y contar
**sin escribir nada en Chrome**. El botón de importar sólo hace falta si al
final se quiere copiar algo.

### Formatos que se leen

| Origen | Fichero | ¿Se puede leer? |
| --- | --- | --- |
| Chrome, Edge, Brave, Opera, Vivaldi, Yandex | `Bookmarks` (JSON del perfil) | Sí, entero. |
| Firefox | `bookmarkbackups/*.jsonlz4` | Sí: hay que descomprimirlo (ver abajo). |
| Firefox | `places.sqlite` | **No**: es una base de datos binaria. Se le avisa al usuario y se le dice que exporte a HTML. |
| Cualquiera | Exportación HTML (formato Netscape) | Sí, es el formato universal. |

### El formato de Firefox: LZ4

Las copias de seguridad de Firefox **no** son JSON plano ni `.gz`: Firefox las
comprime con **LZ4** en ficheros que se llaman
`bookmarks-<fecha>_<ms>_<hash>=.jsonlz4`, con una cabecera propia:

```
"mozLz40\0"  (8 bytes)
uint32 LE    (tamaño del texto sin comprimir)
bloque LZ4   (el resto del fichero)
```

No hay ninguna API del navegador para descomprimir LZ4, así que
`bookmarks-import.js` la implementa (el formato de bloque de LZ4 son tokens
de 4 bits: longitud de literales y longitud de coincidencia). Con una copia
de 287 KB se recuperan los 814 marcadores tal cual.

La descompresión escribe en un `Uint8Array` reservado por adelantado (y
ampliado por potencias cuando hace falta, con un tope de 32 MB), no byte a
byte en un `Array`: para 2 MB son 1,9 ms y 2 MB de memoria, en vez de 14,5 ms
y unos 15 MB. El base64 que envuelve los trozos usa `atob` nativo cuando lo
hay, con el decodificador propio como reserva.

Al convertir las copias de Firefox se descartan los separadores
(`text/x-moz-place-separator`, que antes aparecían como carpetas vacías sin
título) y un nodo con URL es siempre un marcador aunque traiga `children: []`.
El HTML importado decodifica también entidades numéricas (`&#39;`, `&#x27;`,
`&#8217;`…) sin doble decodificación. `prepararArbol` acota el árbol a 200.000
nodos y 100 niveles (lo que quede fuera no se prepara y el árbol se marca
`truncado`, con aviso en el panel) y la importación detecta el formato en el
mismo `JSON.parse` que construye el árbol. Entre fichero y fichero se cede el
hilo para que la interfaz pueda repintar; un fichero de más de 512 KB se parsea
en el Web Worker `importacion-worker.js` (con `bookmarks-import.js` vía
`importScripts`) y, si no hay Worker, falla o tarda más de 30 s, se cae al
parseo síncrono en el hilo principal. El árbol preparado se queda en el hilo
principal: el Worker solo devuelve `{ arbol, formato }` crudo. El smoke real
comprueba que el Worker carga con la CSP `worker-src 'self'`.

Este detalle es la diferencia entre "Firefox no aparece" y "Firefox aparece
con todos sus marcadores": es fácil asumir que el fichero es JSON y no
mirarse el nombre.

### Rutas: las del ayudante son fijas

El ayudante no acepta rutas del exterior: su lista es **fija** (las rutas
habituales de cada navegador para el usuario actual, en Windows, macOS y
Linux, incluidos canales Beta/Dev/Canary y variantes). Si no encuentra nada,
la sección dice qué rutas miró. Con un fichero suelto no hay rutas que acertar:
vale el `Bookmarks` de cualquier perfil, una copia `.jsonlz4` de Firefox o una
exportación HTML, elegidos con **Import a file…** o arrastrados encima.

Los caminos de entrada reales son **el ayudante** (automático, todas las rutas),
**Import a file…** (un fichero suelto, que también se puede arrastrar y soltar
encima) y el importador nativo de Chrome para el caso de Firefox
(`places.sqlite`). Cada fuente del ayudante llega identificada (clave, perfil y
ruta), así que se sabe de quién es cada fuente sin deducirla de ningún diálogo.

### Explorar e importar

Al elegir una fuente se abre un explorador con el árbol completo: cada
carpeta y cada marcador con su casilla. Al marcar una carpeta se marca su
contenido **importable** —lo ya duplicado y lo muerto conocido viene
**excluido por defecto** y ni se selecciona—, y el pie dice **cuántos son
nuevos y cuántos se van a descartar** antes de importar nada.

**El título de un marcador es un enlace.** Se puede abrir en una pestaña nueva
para comprobar qué es antes de importarlo; la **casilla** es lo que lo marca
para importar. Antes el título sólo marcaba/desmarcaba y parecía que el clic no
hacía nada. Las carpetas y los enlaces no importables (`javascript:`, `file:…`)
siguen siendo texto que selecciona.

**Deduplicación.** Un marcador se descarta si su URL **ya existe en Chrome**.
La comparación es por URL normalizada:

- el protocolo y el host en minúsculas,
- sin `#fragmento`,
- sin `/` final,
- **sin parámetros de seguimiento** (`utm_*`, `fbclid`, `gclid`, `mc_cid`…),
  porque son la misma página con distinto código.

Los parámetros que sí distinguen una página (`?id=3` frente a `?id=4`) se
conservan, así que no se confunden dos páginas distintas.

El descarte se hace **dos veces**: contra lo que ya había en Chrome y contra
lo que se importa en la misma tanda (si la fuente repite una URL, sólo entra
una vez).

**Excluidos por defecto.** Al abrir el explorador, cada enlace se clasifica
(la fila lo enseña: `new`, `in Chrome`, `repeated`, `not found`,
`unsupported`) y marcar una carpeta **no selecciona** lo que no es `new`:
ni lo ya duplicado en Chrome, ni la repetición dentro de la fuente (gana la
primera aparición en el árbol), ni el **muerto conocido**. Muerto conocido
es lo que la última comprobación de enlaces marcó como `roto` (404, 410,
451, contenido eliminado o no poder abrirlo) hace **7 días o menos**, en
memoria o en la copia guardada; un `aviso` (403, 5xx, tiempo agotado) no
excluye, porque el sitio puede existir. Al importar **no se vuelve a
comprobar en vivo**: sin chequeo reciente, un enlace muerto de la fuente
entra como cualquier otro. El pie cuenta los descartes del alcance marcado
(`not found` aparte) y el plan los vuelve a saltar aunque alguien los
hubiera marcado a mano.

**Marcar un enlace basta.** Una carpeta se crea si cuelga **algo seleccionado**
de ella, no si la carpeta en sí está marcada. Antes se exigían las dos cosas, y
el caso más normal —desplegar una carpeta y marcar un solo enlace— no
importaba **nada**, aunque el resumen dijera "N new". La casilla de una carpeta
tiene tres estados: vacía, marcada y a medias (`indeterminate`); marcar o
desmarcar un hijo actualiza el estado del padre sin dejar `checked` e
`indeterminate` a la vez.

**Marcar no reconstruye el árbol.** Al marcar o desmarcar, sólo se actualizan
**en sitio** las casillas del nodo, sus descendientes y sus ancestros: el resto
de las filas no se tocan (antes se reconstruían hasta 2 000 filas en cada clic).
Y el estado de cada casilla sale de un **recuento** que se lleva al día, no de
recorrer el subárbol de la carpeta en cada repintado.

**Las carpetas vacías no se quedan.** Antes se creaban y luego se retiraban con
`chrome.bookmarks.remove` (dos llamadas por carpeta inútil); ahora, como la
importación se calcula **por delante** (un "plan"), una carpeta que sólo tiene
duplicados **ni se crea**. Si no entró **nada** en toda la importación, tampoco
se crea la carpeta "Imported from…" y el explorador se queda abierto diciéndolo,
en vez de cerrarse como si hubiera funcionado.

El plan previo es también lo que permite **crear en tandas**: se decide primero
qué se crea y en qué orden (el primero que aparece gana, que es el criterio de
deduplicación de siempre) y después se lanzan las creaciones de 8 en 8, en vez
de esperar una por una.

Todo lo importado cae en una **carpeta nueva** ("Imported from Firefox") dentro
del destino elegido: queda ordenado y se puede borrar de una vez si no era lo
que se quería. El destino **se recuerda** al cerrar y reabrir el explorador:
importar de varios navegadores seguidos es lo normal, y antes cada apertura
volvía a la carpeta por defecto.

Al terminar, el panel se refresca **sin sacar al usuario de la carpeta en la
que estaba**. Antes se llamaba a `loadBookmarks()`, que siempre vuelve a la
raíz: el contenido era el de la raíz pero el título y el breadcrumb seguían
apuntando a la carpeta anterior.

### Lo que NO se puede hacer

- **Detectar los navegadores sin instalar nada.** Una extensión no puede
  enumerar el disco ni el registro: no hay `fs`, ni `chrome.fileSystem`, ni API
  de programas instalados. Con el **ayudante nativo** (una instalación de un
  programa local de sólo lectura) la detección es automática; sin él no hay
  detección automática posible, y por eso la sección no abre ningún selector
  de carpetas: enseña la instalación única y deja **Import a file…**.
- **Detectar una instalación fuera de la lista fija del ayudante** (una ruta
  portable exótica, por ejemplo). El host sólo mira las rutas habituales del
  usuario actual; si un navegador no está ahí, no aparecerá y habrá que usar
  **Import a file…** con su fichero `Bookmarks`. Lo que sí sobrevive a todo es
  la **lista ya detectada** (caché en IndexedDB): consultar los marcadores
  sigue funcionando aunque el botón no pueda volver a leer el disco.
- **Leer `places.sqlite` de Firefox.** Es una base de datos binaria y no hay
  API ni forma de interpretarla en el navegador. (Chrome **sí** puede:
  su importador es código nativo. Una extensión no.) Se usan las copias
  comprimidas que el propio Firefox guarda (`.jsonlz4`, ver arriba), o la
  exportación HTML.
- **Importar con el importador nativo de Chrome** desde la extensión: la
  página `chrome://settings/importData` se puede abrir, pero no se puede
  lanzar desde una extensión ni elegir qué duplicados se saltan. Chrome
  detecta ahí los navegadores instalados, pero esa lista no se puede leer
  desde una extensión. Por eso hay un botón **Chrome's importer** en la
  sección: es el plan B para el caso de Firefox, que su importador nativo sí
  sabe leer.

### Detalles de implementación

- `bookmarks-import.js` es un módulo **puro**: ni DOM ni API de Chrome. Los
  parsers y la normalización de URLs se prueban solos; `app.js` sólo pinta y
  llama a la API. La detección en disco es del ayudante nativo, que conoce las
  rutas fijas de cada navegador.
- **Scripts clásicos por sección** (orden fijo en `index.html` y en el arnés):
  `theme-init.js` (arranque de apariencia, bloqueante), `bookmarks-import.js`
  (parsers puros), `link-check.js` (comprobación de enlaces), `deshacer.js`
  (pila de Undo) y `utilidades.js` (exportación, búsquedas guardadas,
  títulos y colores —se usa al pintar, por eso va en cabeza—) se cargan como
  `<script>` fijo antes de `app.js`;
  `papelera.js` (historial de borrados), `ayudante.js` (protocolo nativo),
  `ajustes.js` (copia y sincronización), `salud.js` (salud de la biblioteca y
  duplicados), `paleta.js` (paleta de comandos y atajos), `importacion.js`
  (importar de otros navegadores: estado, detección y explorador),
  `enlaces.js` (motor de comprobación de enlaces y su explorador),
  `enfoque.js` (reloj, foco, Pomodoro y RSS), `captura.js` (pestañas
  abiertas, pegar enlace, Wayback y menú contextual), `tema.js` (estado de la
  apariencia y validadores), `apariencia.js` (el panel de Apariencia y la
  imagen de fondo propia), `cuentas.js` (cuentas y apps de Google) y
  `extensiones.js` (sección de extensiones y su modal) se cargan **en
  diferido**: en idle solo entran los cinco ligeros que se usan sin gesto
  previo —`paleta.js`, `enfoque.js`, `captura.js`, `tema.js` y `cuentas.js`,
  71,6 KB—; `ajustes.js` (16,0 KB) entra en idle únicamente si el permiso
  opcional `storage` ya está concedido (Sync settings activo), para aplicar
  los ajustes remotos como antes. Los otros ocho pesados —`apariencia.js`,
  `ajustes.js` sin Sync, `papelera.js`, `salud.js`, `ayudante.js`,
  `importacion.js`, `enlaces.js` y `extensiones.js`, 232,5 KB— no se piden
  hasta su primer uso real (abrir el panel de Apariencia, Export/Import/Sync,
  uso real (abrir el panel de Apariencia, Export/Import/Sync,
  primer borrado, papelera, Salud/Duplicados, sección Other Browsers o su
  primer gesto, Check links/Clear, tocar Broken Links o Extensiones, búsqueda
  por operadores, Ctrl+K o los botones de la sección Extensiones), con oyentes
  bootstrap que se retiran al cargar el módulo real. Cada `cargarModuloX`
  encadena la inicialización del módulo (`alCargarX`, idempotente) al terminar
  la carga: si una carga falla (`onerror`), se retira el `<script>` y se olvida
  la entrada, y el siguiente uso la vuelve a pedir e inicializa el módulo.
  Los permisos de las acciones de captura (`tabs`, `contextMenus`, host de
  Wayback) se piden **en el gesto** aunque `captura.js` aún no haya cargado
  (`ejecutarCapturaConPermiso`); el RSS corta cada feed con un timeout de 15 s
  y no encadena dos refrescos. El permiso de red de
  enlaces se pide **dentro del gesto** del clic aunque el módulo aún no haya
  cargado (`pedirPermisoDeRedEnElGesto` en `app.js`, `origenesDeRed` en
  `link-check.js`, y `solicitarPermisoDeRed` consume esa petición). Así el
  primer pintado no paga el parseo de los pesados: `app.js` pasó de 268,2 KB a
  208,7 KB (−59,5 KB, −22,2 %; −1.865 líneas) y la cabeza de 357,6 KB a
  298,0 KB; el idle queda en 71,6 KB (frente a los ≈239 KB de la v1.41.0) y el
  panel de Apariencia (18,4 KB) y Extensiones (21,5 KB) esperan a su primer
  uso. `app.js` conserva el núcleo (estado, pintado, navegación y búsqueda),
  los helpers de permisos (`apiPermisosDisponible`, `comoPromesa`,
  `pedir/tiene/quitarPermisosOpcionales`, `abrirEnChrome`) y los bootstraps;
  lo que cualquier módulo necesita aunque los diferidos no hayan cargado vive
  en `app.js` / `utilidades.js` / `link-check.js`. `cargarModuloApariencia` y
  `cargarModuloAjustes` encadenan `tema.js` antes (`tema.js` → `apariencia.js`
  / `ajustes.js`), de modo que el estado y los validadores siempre están. La
  paleta pide `apariencia.js` para «Appearance…» y `tema.js` para «Toggle
  dark / light»; el interruptor de la cabecera guarda el modo elegido y lo
  aplica al llegar `tema.js`; el avatar de Google reenvía el clic tras
  `cuentas.js`; y los botones de Extensiones (refrescar, buscador de la
  tienda, página `chrome://extensions`) atienden su primer clic aunque el
  módulo aún no haya llegado. `papelera.js` ya no depende de
  `importacion.js`: los helpers de IndexedDB se movieron a `utilidades.js`, así
  que un borrado carga solo `papelera.js` (12,9 KB) y no el importador entero
  (71,8 KB). Ninguna extracción cambia
  nombres: la suite pasó intacta tras cada una, y una guarda final comprueba
  que los `id` de `index.html` y los del DOM simulado coinciden y que el orden
  de scripts es el mismo en ambos sitios. El cableado común de diálogos
  (trampa de foco, botones de cierre, clic en el fondo, `Escape`, aislamiento
  y restauración de foco) vive en `cablearDialogo`/`abrirDialogo`/
  `cerrarDialogo` de `app.js` y lo usan nueve de los once modales para el
  cableado y ocho para la apertura/cierre; la paleta conserva su cableado
  propio porque su `Escape` vive dentro de su input, y el cuerpo de
  apariencia conserva el suyo (devuelve el foco siempre a su botón).
- El conjunto de URLs de Chrome (`estado.urlsChrome`) **no se construye al
  arrancar**: en la misma pasada que cuenta los marcadores (`recorrerNodo`) sólo
  se guardan las URLs **crudas**, que es un `push` por marcador. El conjunto
  normalizado sale bajo demanda (`catalogoUrlsChrome()`), cuando el importador
  lo necesita, y los cambios que lleguen por evento se aplican como un delta
  **por cuenta de copias** (no un sí/no): si había dos duplicados y se borra
  uno, la URL sigue en el catálogo. Así la deduplicación sigue sin costar
  ninguna llamada extra a la API, pero el arranque no normaliza ni una URL que
  nadie va a mirar.
- El destino de la importación sale de `estado.foldersList` (las carpetas raíz
  de Chrome y las de primer nivel del usuario): tampoco hace falta pedir el
  árbol otra vez.
- Las carpetas del árbol importado salen **plegadas**: una cuenta con 300
  marcadores no crea 300 nodos hasta que se despliega. Hay un tope de 2000
  nodos pintados de una vez.
- Los `accept` de los dos `<input type="file">` están puestos a propósito: el
  de archivos exportados admite `.html`, `.htm`, `.json`, `.jsonlz4` y `.gz`, y
  el del `Bookmarks` de Chromium **no lleva filtro**, porque ese fichero se
  llama exactamente `Bookmarks`, sin extensión, y un filtro por extensión lo
  esconde justo cuando el usuario va a buscarlo.
- La caché en IndexedDB usa la base `bookmarks-dashboard` (versión 3) con dos
  almacenes: `fuentes` (los árboles ya parseados) y `papelera` (las entradas
  de la papelera histórica). Los helpers de IndexedDB viven en `utilidades.js`
  (en cabeza). La lista guardada de fuentes se reutiliza tal cual durante 6
  horas; el botón "Clear" la borra.
- El estado de la sección es siempre explícito: "No browsers found yet",
  "N browsers found", "Watching X — browsers are detected automatically",
  "Access to X needs to be granted again" o el aviso de error concreto,
  **más** la hora del último escaneo y el botón "Rescan" (dentro de la línea)
  o el botón grande "Try automatic detection" / "Allow access again". Nunca hay
  un estado mudo en el que no se sepa si el botón falló o es que no hay nada
  que leer.

## Comprobar los enlaces de los marcadores

La columna izquierda tiene una sección **Broken links**: pide las URLs de los
marcadores, dice cuáles ya no existen (un vídeo borrado, una página que pasó a
otro dominio, un sitio caído) y permite borrarlos de uno en uno o por grupos.
Es la única forma de limpiar una biblioteca grande sin ir enlace por enlace.

### Un solo botón, y cada vez manda una cosa

El mando de la sección cambia según el estado en que esté:

| Estado | Botón | Qué hace |
| --- | --- | --- |
| Sin comprobar todavía | **Check links now** | Lanza la pasada. |
| Comprobación en marcha | **Stop checking** | Corta la cola de peticiones (`aria-busy="true"` en el botón). |
| Con problemas en la lista | **Review N problems** | Abre el explorador de problemas; **no** vuelve a pedir todas las URLs. |
| Pasada hecha, sin problemas | **Check links again** | Vuelve a comprobar. |

La línea de estado cuenta **todos** los enlaces de la pasada, incluidos los no
comprobables: `Checked 37 bookmarks: 4 broken · 2 suspect · 30 ok · 1 skipped`.
Mientras dura la pasada hay progreso (`4 / 37`). Si se corta, el aviso dice lo que
**sí** se comprobó (`Stopped after 4 of 37 addresses.`), no lo que quedaba por
comprobar.

**Una dirección privada no se comprueba por red, ni se lee.** Un enlace a
`localhost`, `192.168.x.x`, `[fd00::1]`, `fe80::…`, multicast/reservadas,
rangos de documentación, `.home.arpa` o CGNAT (`100.64/10`) se queda en *Cannot
be checked*: no se le hace **ninguna** petición (`red-local`). Antes se le hacía
un `GET` y sólo se evitaba leer el cuerpo, así que un marcador manipulado o
importado de un HTML ajeno podía sondear la LAN.

**Los redirects no se siguen.** `solicitarDeRed` y el lector de RSS usan
`redirect: 'manual'` + `mode: 'no-cors'`: un 3xx llega como `opaqueredirect` sin
destino legible. No se sigue el salto, así que un enlace público no puede
rebotar la petición a un router o servicio local (antes `redirect: 'follow'` ya
había hecho el `GET` al destino antes de mirar la URL final). En enlaces el
resultado queda como *no comprobable* con motivo `redireccion` (*Redirect (not
followed)*); en RSS el feed se salta y se avisa `Feed redirected: not followed
for safety`. Se conserva una comprobación de URL final como defensa en
profundidad (`redireccion-local`). Coste asumido: un marcador o feed que
redirige ya no se verifica automáticamente; hay que abrirlo. Las pruebas 96h,
176f y 191 lo cubren.

El progreso **no repinta una vez por dirección**: `alAvanzar` suena por cada URL
distinta (hasta 3 000) y cada repintado volvía a agrupar la lista entera. Se
pinta como mucho cada `REFRESCO_PROGRESO_MS` (150 ms) y el último aviso en cola
se cancela al cerrar la pasada, que es donde se pinta el resultado final. La
prueba 94g lo mide con los contadores (`llamadas` vs `pintados`).

### El permiso de red se pide con un gesto, como todo lo demás

`chrome.permissions.request({ origins: [...] })` se llama **dentro del clic**, sin
ningún `await` por delante, por el mismo motivo que `setEnabled` en la gestión de
extensiones: Chrome solo admite el diálogo desde un gesto del usuario. Si lo
deniega, el aviso es `Chrome did not allow web access, so nothing was checked.` y
**no se manda ni una petición**: la sección no puede fingir una comprobación sin
permiso. Con la concesión pendiente, la ayuda lo dice
(`Chrome asks for web access before a link can be checked.`).

**Se piden los orígenes concretos de los marcadores** (`https://host/*`), no el
acceso a todas las webs, cuando hay 20 hosts distintos o menos; si hay más, o el
árbol aún no está cargado, se pide el comodín. Si la biblioteca ya está cargada
y no tiene ningún enlace público que comprobar (solo locales, `chrome://`,
`javascript:` o vacía), **no se pide permiso de red ni el comodín**: la pasada
sigue y todo acaba como `red-local` / «no hay enlaces web». Es el mínimo
privilegio posible sin convertir la concesión en un diálogo con cincuenta
nombres.

**Red local y límites de la comprobación.** El filtro de direcciones locales
(`esDominioLocal`) cubre localhost, IPv4/IPv6 privadas, CGNAT, multicast y
reservadas (`224/4`, `240/4`, `ff00::/8`), rangos de documentación, `.local`,
`.internal`, `.lan`, `.home`, `.home.arpa` y nombres sin puntos, **también con
punto final** (`localhost.`, `nas.local.`, que antes se colaban como dominios
públicos). Los redirects ya no se siguen (ver arriba). Queda un límite asumido:
un **nombre DNS público que resuelva a una IP privada** (`localtest.me`,
`127.0.0.1.nip.io`) no se puede detectar solo con el hostname sin resolver DNS
(confiar en el bloqueo de red privada del navegador es la única barrera extra).
El cuerpo de la página se lee siempre en streaming con tope de 200 KB
(`leerTextoConTope`), aunque falte `content-length` o mienta; sin streams
(Chrome 105 ya los tiene) se respeta al menos `content-length` antes de leer.
Los feeds RSS rechazan los hosts locales/LAN y nunca piden permiso para ellos;
importar ajustes rechaza ficheros de más de 3 MB (la foto de fondo puede ocupar
1,5 M de caracteres); y el service worker solo atiende mensajes cuyo remitente
es la propia extensión.

### Severidades, no un "sí o no"

| Severidad | Cuándo | Motivos (etiqueta en la interfaz) |
| --- | --- | --- |
| `roto` | La respuesta dice que el elemento ya no está. | `no-encontrado` (404), `borrado` (410), `bloqueado-legal` (451), `contenido-eliminado` (lo confirma el endpoint del anfitrión), `sin-conexion` (fallo de red en un `https:`). |
| `aviso` | Puede estar bien o estar roto: el sitio no lo aclara. | `acceso-denegado` (401/403), `error-4xx`, `servidor` (5xx), `tiempo-limite`, `pagina-de-error` (200 con título de error), `red-privada` (una dirección de casa o de la LAN que no contesta). |
| `no-comprobable` | No hay forma de preguntarle por red. | `chrome://`, `chrome-extension://`, `file://`, `about:`, `data:`, `javascript:`, `red-local` (localhost, LAN o IPv6 privada: no se envía nada) y `redireccion` (el enlace redirige y no se sigue el salto). |
| `sano` | Contesta con un 2xx. | `sano`. Un 3xx no se sigue: queda como `redireccion` no comprobable, no como sano. |

Sólo lo `roto` y lo `aviso` entran en la lista de borrado, y lo `no comprobable`
queda aparte: meterlo en el recuento haría que el número mintiera. La tabla de
motivos vive en `link-check.js` (`MOTIVOS`), que es el único sitio donde se
decide la severidad; la interfaz se limita a pintarla.

**Un `http://` que no contesta es roto.** La petición de la extensión **no** se
sube a `https`: `upgrade-insecure-requests` no toca `fetch` (comprobado con el
CSP real, en cabecera y en `<meta>`). Antes se marcaba como aviso «sin-https» y
un sitio sólo-HTTP caído no aparecía como roto; las entradas antiguas con ese
motivo se reclasifican al recuperarlas.

**Un 403 no está roto.** Suele ser el sitio filtrando al robot, no el elemento
desaparecido. Lo mismo un 5xx (el servidor cayó ayer) o un `http:` sin respuesta
(puede que nunca tuvo HTTPS). Por eso hay severidades separadas y decide el
usuario.

**Una dirección de casa tampoco.** `localhost`, una IP privada (`192.168.x`,
`10.x`, `127.x`, `172.16-31.x`, `169.254.x`) o un nombre sin puntos (`impresora`)
pueden estar en la LAN y simplemente apagadas, fuera de la WiFi o con el VPN sin
tirar. Ahí el motivo es `red-privada` (aviso, `Not answering on the network`), no
`sin-conexion` (roto): invitar a borrar un marcador que funciona es peor de lo
que parece. Además **a ese anfitrión no se le baja su HTML** (`pedirTexto: false`):
el contenido de un dispositivo interno no se lee en la pestaña nueva, y el cuerpo
de un router o una impresora rara vez es una página.

**El bucle local IPv6 y los nombres `.local` también son "de casa".** Un
servidor propio en `http://[::1]:8080/` o en `http://nas.local/` está en la
LAN igual que `192.168.1.10`, sólo que escrito de otra manera. Antes no se
reconocían y acababan en la lista de "borrar", que es lo peor que puede pasarle
a un marcador que funciona. Ahora `esDominioLocal()` reconoce:

| Forma | Ejemplos |
| --- | --- |
| Bucle local | `localhost`, `127.0.0.1`, `[::1]`, `::1` |
| IP privada | `192.168.x`, `10.x`, `172.16-31.x`, `169.254.x` |
| Nombres de casa | `impresora` (sin puntos), `.local`, `.internal`, `.lan`, `.home` |

### Los vídeos, por el endpoint del anfitrión

Una página de YouTube borrada sigue dando **200**: YouTube contesta con un
reproductor de error. Lo que dice la verdad es su endpoint oEmbed, que da 404 si
el vídeo ya no está. Por eso se pregunta **primero** ahí y solo si el anfitrión no
se moja se comprueba la página.

Tienen punto de verificación (`puntoDeVerificacion()`): YouTube (`watch?v=`,
`embed`, `shorts`, `live`, `v` y `youtu.be`), Vimeo, Dailymotion (también
`dai.ly`), SoundCloud y TikTok. No lo tienen las URLs que no apuntan a un
elemento concreto (canales, listas de reproducción, búsquedas), que es justo
donde el endpoint falla por diseño y no se puede decir nada.

Con el endpoint por delante, un `watch?v=` repetido en dos carpetas se pide **una
sola vez**: la unidad de trabajo es la URL distinta, no el marcador.

Al anfitrión de verificación se le manda la **URL canónica** (protocolo + dominio
+ camino, sin la consulta ni el fragmento), que es con la que localiza la pieza:
en la consulta viajan rastreadores (`utm_source`, `si`, `t`, `sec_uid`) y a veces
tokens de sesión. No hay por quédárselos a Vimeo, SoundCloud o TikTok.

### Borrar: individual y por grupos

El explorador agrupa los problemas por **dominio**, **carpeta** o **tipo de
problema** —el selector `Group by` del pie del modal (`dominio` / `carpeta` /
`problema`)— y el botón `Select all` marca todos los problemas (si ya lo estaban
todo, desmarca). La casilla del grupo marca o desmarca a todos
sus hijos y queda `indeterminate` si solo una parte está marcada —el mismo
patrón del árbol de importación. El pie dice siempre cuántos se van a borrar
(`Remove 2. 4 listed (2 broken, 2 suspect). Nothing is removed until you press
Remove.`) y el botón `Remove` está desactivado hasta que hay algo marcado. Al
abrir el explorador la selección viene **vacía**: nada premarcado, porque la
decisión de qué se borra es del usuario, no de la extensión.

Antes de borrar se comprueba que el marcador **sigue ahí**: si alguien lo movió o
lo borró en otra ventana, ese resultado se descarta y el aviso lo dice con
claridad (`Removed 1 bookmark · 1 already gone.`). No se borra a ciegas ni se
inventa un éxito. `chrome.bookmarks.remove` no admite confirmación, así que la
selección explícita del usuario es lo único que dice qué se va.

Los borrados salen **en tandas de 8** (`TOPE_BORADO_PARALELO`): `remove` es una
llamada asíncrona por marcador y esperar de una en una hacía que borrar 500
resultados tardara 500 rondas. El orden de las tandas es el de la selección, así
que el aviso sigue contando lo mismo.

Marcar una casilla **no vuelve a construir la lista**: las casillas se llevan
apuntadas en `casillasDeEnlaces` y lo que se actualiza es su estado (`checked` /
`indeterminate`), el resumen del pie y el botón. Con 3000 problemas cada clic
costaba reconstruir 3000 filas y el foco se caía al `body`. Reconstruir se sigue
haciendo cuando cambia la estructura: agrupar, plegar, borrar.

### Los resultados sobreviven a la recarga

Esta página es la pestaña nueva: una recarga la borra entera. Los problemas se
guardan en `localStorage` (`enlacesComprobados`, solo problemas, tope de 500 y
vida de 7 días). Al abrir otra vez la pestaña se recuperan descartando lo que ya
no existe en Chrome, y **la fecha que se muestra es la de la comprobación**
(`3 d ago`), no la de ahora: decir "just now" de una lista guardada hace seis
días sería inventarse el estado de los enlaces.

La copia **se repasa al recuperarla** (`sanearProblemasGuardados` en
`link-check.js`): puede haberla escrito otra versión del programa o alguien a
mano. Se descartan las entradas que no son objetos válidos, las que no tienen id
o URL, y las que no son `roto` / `aviso`; el dominio se vuelve a sacar de la URL
(en vez de fiarse del campo guardado) y los textos entran con su tope. Sin este
repaso una entrada rara acababa siendo el id que `chrome.bookmarks.remove`
intentaba borrar.

Al limpiar la sección (el botón `✕` de la cabecera, `link-refresh`) se borra la
copia guardada y la lista vuelve a cero.

### Por qué es un módulo aparte

`link-check.js` es lógica pura: reúne los enlaces del árbol, traduce cada
respuesta del servidor a una severidad y agrupa los problemas. No llama a `fetch` —recibe la función de red por parámetro— y por eso
el arnés puede simular un 404, un 500 y un vídeo borrado sin tocar la red real.
Lo único que hay en `app.js` es el envoltorio de red (`solicitarDeRed`), el
pintado y el cableado del botón.

Ver los topes de la comprobación en **Límites conocidos**.

## Apariencia: temas, color de adorno y fondo de pantalla

El botón **"Appearance"** de la cabecera abre un diálogo con tres mandos: presets
de tema, color de adorno y fondo. El interruptor rápido de siempre (el
`checkbox` oscuro/claro) no es otro sistema de tema: es un atajo que cambia el
tema por su **equivalente de modo**.

**Seis temas**, todos en `[data-theme="…"]` del `<html>`: `dark` (Midnight, el de
siempre), `light` (Paper, el de siempre), `pitch`, `slate`, `sepia` y `forest`.
Cada tema declara sus **triples RGB** (`--bg-base-rgb`, `--bg-panel-rgb`,
`--bg-panel-hover-rgb`) y en `:root` se componen las superficies:

```css
--bg-panel: rgba(var(--bg-panel-rgb), var(--panel-alpha));
```

Así sólo hay que cambiar los triples para montar un tema nuevo, y con un fondo
puesto basta con subir `--panel-alpha` (0.82) y `--panel-hover-alpha` (0.92) para
que los paneles se vuelvan translúcidos y el dibujo se vea. Los temas claro y
oscuro declaran su `color-scheme`, así que los controles del navegador (barra de
progreso, `select`, `::-webkit-scrollbar`) van a su aire.

**Seis colores de adorno** (`blue`, `teal`, `green`, `purple`, `pink`, `amber`) en
`[data-accent="…"]`. Van **después** de los bloques de tema en la hoja: los dos
selectores miden `(0,1,0)` y gana el último escrito, de lo contrario el acento
elegido no podría con el `--accent-primary` que trae el tema. Cada acento lleva
además su **par oscuro** (`[data-theme="light"][data-accent="teal"]`), porque un
verde bonito sobre fondo oscuro pierde contraste sobre fondo claro.

**Fondo de pantalla**: cuatro presets (`wave`, `aurora`, `ember`, `mesh`) y la
**foto propia** del usuario. Los presets son degradados compuestos con los triples
del tema, así que un tema oscuro sigue siendo oscuro y el claro no se convierte en
un cuadro de noche. La capa es `#fondo-capa`, la **primera hija del `body`** con
`position: fixed` y `z-index: -1`: el color del `body` se propaga al lienzo del
navegador y un hijo con z-index negativo se pinta después del lienzo y antes del
contenido, así que el dibujo se ve a través de los paneles sin tapar nada. Sobre
el dibujo hay un velo (`::after` con `--fondo-veil-alpha`) para que el texto siga
siendo legible: el mando *Background strength* lo ajusta (de 10 % a 90 %).

**La foto propia es una `data:` URL, y la lista que la admite es estrecha a
propósito.** Entra por el `<input type="file">` del diálogo, y la lista blanca de
`theme-init.js` sólo acepta `data:image/(png|jpe?g|webp);base64,…` con el alfabeto
base64 de siempre: **el SVG no entra** (un SVG puede llevar `<script>` y
`foreignObject`, y eso es código ejecutable en la pestaña nueva). Al no caber
comillas, paréntesis, espacios ni punto y coma dentro del base64, es imposible
cerrar el `url("…")` y colar otra propiedad CSS: por eso no hace falta escapar
nada. Lo que no pasa por la lista se descarta, y la foto se recomprime con
`canvas` (lado máximo 1920 px y JPEG calidad 0.82) antes de guardarla: una foto de
móvil de 4 MB no cabe en `localStorage`. El saneado se repone **también al
recuperar**, así que quien escriba a mano en `localStorage` tampoco se salta la
lista.

**El arranque pinta un preview pequeño, no la foto completa; la foto completa
vive en IndexedDB.** Al subir una foto se genera además un JPEG de hasta 480 px
(calidad 0.55, tope 200 000 caracteres, ~40 KB) guardado en
`themeWallpaperPreview`. La imagen completa (hasta 1,5 MB de base64) se guarda en
IndexedDB (`bookmarks-dashboard-apariencia`, almacén `fondo`, clave `imagen`)
cuando hay preview y el navegador lo permite; `theme-init.js` lee solo la clave
pequeña y la pinta antes del primer frame, y `tema.js` lee la foto completa de
IndexedDB y la aplica después de `load` + dos frames. Si no hay IndexedDB (tests o
navegadores limitados) se mantiene el respaldo de siempre en `localStorage`. Las
fotos antiguas guardadas en `localStorage` se migran en segundo plano (generan
preview si falta y pasan la completa a IndexedDB; la copia local solo se retira
cuando la de la BD y el preview están confirmados). El preview pasa por la misma
lista blanca y su propio tope; al quitar el fondo o restablecer se borran las
claves y la entrada de IndexedDB.

**Lo que se escribe, se escribe por CSSOM.** La CSP de MV3 no permite atributos
`style` ni `<style>` inline, así que `--fondo-image` y `--fondo-veil-alpha` los
fijan `theme-init.js` (antes del pintado) y `app.js` (al cambiar). Las muestras
del diálogo se pintan con los tokens **del propio botón** (`data-theme`,
`data-accent` y `data-fondo` puestos en el botón, y la hoja compone con
`rgb(var(--bg-panel-rgb))`): si la hoja heredara `--bg-panel` —que está resuelto
en `:root`— las muestras enseñarían siempre el tema activo, no el que se ofrece.

- **`ninguno` no deja un fondo roto**: `personal` sin imagen sana se queda sin
  atributo, y `data-fondo="ninguno"` no pinta la capa.
- El diálogo usa clases propias (`.ap-*`, `z-index: 120`) para no herir los
  modales de importación y de enlaces, que ya tienen las suyas.
- El estado se guarda en `localStorage` (claves `theme`, `themeAccent`,
  `themeWallpaper`, `themeWallpaperPreview`, `themeWallpaperVeil`,
  `themeModeDark` y `themeModeLight`; `themeWallpaperImage` solo se usa como
  respaldo sin IndexedDB o durante la migración) y la foto completa en
  IndexedDB. "Restablecer" borra las claves nuevas, la entrada de IndexedDB y
  reescribe `theme` con su valor; no hay nada escrito en la página que no se
  pueda borrar ahí.
- La capa de fondo no recibe foco ni contenido legible (`aria-hidden`): la imagen
  se la ha puesto el usuario, no es información.
- **Las rejillas se actualizan en sitio, no se reconstruyen.** Elegir una opción
  cambia `aria-pressed` y los tokens de las muestras; el botón pulsado sigue
  siendo el mismo nodo, así que el foco no se pierde. Antes se sustituía el botón
  y `document.activeElement` acababa en `<body>`, dentro de un `aria-modal`.
- **El diálogo tiene trampa de foco.** `Tab` desde el último control vuelve al
  primero y `Shift+Tab` desde el primero salta al último. `aria-modal="true"` sin
  eso era una promesa falsa: el `Tab` se iba al interruptor de tema de la
  cabecera (comprobado en Chrome real).
- **La foto no se reescribe si no ha cambiado.** `guardarApariencia()` recuerda la
  última data URL escrita y la que está puesta en `--fondo-image`; el arrastre del
  mando de intensidad guarda el velo, pero no vuelve a serializar 1,5 millones de
  caracteres por evento. Quitar el fondo o restablecer invalida esa memoria, para
  que volver a subir la misma foto sí la escriba.
- **`theme-init.js` publica las listas antes de aplicar** y envuelve la aplicación
  en un `try/catch`: si el CSSOM o `matchMedia` fallan en el arranque, `app.js`
  sigue teniendo los seis temas y las seis opciones, y rehace la apariencia en su
  `init()`. Sin eso, una excepción en el `<head>` dejaba a `app.js` con dos temas.
- **El fondo queda `inert` mientras hay un diálogo abierto.** `aria-modal` no lo
  respetan igual todos los lectores; `inert` en los hermanos del diálogo evita
  que sigan recorriendo la cabecera o la rejilla de detrás. Se repone al cerrar y
  la trampa de foco entiende también `tabindex="0"`.

## Rendimiento: qué se midió y qué se cambió

Todo lo de esta sección está **medido**, no supuesto. Las cifras salen de
cargar el código real en un `vm` de Node, de comparar las dos implementaciones
sobre los mismos datos durante las rondas de rendimiento o de medir en Chrome
for Testing con la extensión cargada (`node scripts/medir.js`). Las herramientas
reproducibles viven en `scripts/` pero no entran en el paquete distribuido.

| # | Qué pasaba | Qué hay ahora | Medido |
| --- | --- | --- | --- |
| P1 | `localeCompare` en cada comparación de nombres (crea un `Intl.Collator` por llamada). | Un `Intl.Collator` cacheado (`COLADOR`) y un `compararTexto()` que lo usa. El orden es **idéntico**: `localeCompare` está definido como `new Intl.Collator(...).compare`. | 5 000 carpetas: **111,8 ms → 3,2 ms** |
| P2 | Un `new URL()` por marcador al comprobar si una URL es válida. | `urlSegura()` tiene una vía rápida por prefijo (`http:`, `https:`, `chrome:`, `chrome-extension:`) **que sólo se aplica si detrás del esquema queda algo**; si no, cae al `new URL()` de siempre. | 20 000 URLs: **8,1 ms → 1,7 ms** |
| P3 | El catálogo de URLs de Chrome se construía en cada arranque y en cada refresco del árbol, normalizando un URL por marcador, aunque nadie abriera el importador. | Se guardan las URLs **crudas** y el catálogo normalizado se construye **cuando el importador lo pide** (`catalogoUrlsChrome()`). Los eventos que llegan mientras tanto se guardan como **delta** y se aplican al construirlo, así que un marcador recién creado en Chrome nunca sale como "new". | 10 000 marcadores: recorrido **14,7 ms → 4,7 ms**; el catálogo (17,5 ms) se paga **una vez**, sólo si se abre el importador |
| P4 | Cada navegación (abrir, atrás, adelante, migas) reconstruía y reordenaba **toda** la jerarquía de carpetas. | La jerarquía se cachea y se reutiliza mientras la lista de carpetas no cambie (`estado.foldersVersion`). | 5 000 carpetas: **2,06 ms → 0,01 ms** por navegación |
| P5 | Cada clic en una casilla del explorador **reconstruía** el árbol entero (hasta 2 000 filas). | Las casillas se actualizan **en sitio**: sólo se tocan las filas del nodo, sus descendientes y sus ancestros. | Sin reconstruir: la casilla marcada sigue siendo **el mismo elemento** |
| P6 | El estado de cada casilla se calculaba recorriendo su subárbol, y eso se hacía al **pintar cada fila**. | Se lleva un **recuento** al día de los descendientes marcados de cada nodo; la casilla es un `Map.get()`. | 2 001 filas, árbol profundo: **13,2 ms → 0,4 ms** por repintado |
| P7 | Un `await` por marcador al importar: 500 enlaces = 500 idas y vueltas al navegador. | Las creaciones van en **tandas de 8**, como el borrado. Además se calcula un **plan** antes de crear, lo que permite mantener la deduplicación (el primero que aparece gana) y **no crear** las carpetas que se quedarían vacías. | 500 marcadores: **4 904 ms → 878 ms** (5,6×) |
| P8 | El base64 se decodificaba carácter a carácter con `indexOf` en una tabla. | `atob` nativo cuando existe, con el decodificador propio como reserva. | 1,5 MB: **20,4 ms → 2,6 ms** |
| P9 | La descompresión LZ4 iba escribiendo byte a byte en un `Array` (con `push`). | Se reserva un `Uint8Array` del tamaño que hace falta (ampliándolo por potencias, con el tope de 32 MB) y se devuelve una vista de lo escrito. | 2 MB: **14,5 ms → 1,9 ms** y ~15 MB → 2 MB de memoria |
| P10 | Elegir tema, acento o fondo reconstruía las tres rejillas del diálogo (`replaceChildren`) en cada clic. | Se montan una vez y se **actualizan en sitio** (`aria-pressed` y los tokens de cada muestra). | Clic de tema: **12,8 ms → 5,5 ms**; el foco se queda en el botón |
| P11 | Cada evento del mando de intensidad reescribía la data URL de la foto y volvía a serializar `--fondo-image`. | Memoria de la última foto escrita/aplicada: sólo se reescribe si cambia. | Con una foto de 1.200.000 caracteres: **8,7 ms → 0,85 ms** por evento |
| P12 | `faviconUrl()` construía una `URL` con `searchParams` por icono y por repintado (dos veces por marcador). | Memo por `tamaño + página`, con corte a 2.000 entradas. | Una construcción por combinación, no una por tarjeta |
| P13 | `dominioDe()` analizaba la misma URL varias veces por enlace y por unidad. | Memo con corte a 5.000 entradas (el fallo también se memoiza). | Una construcción por cadena |
| P14 | El desplegable «Move to…» se construía en el primer pintado (barra oculta) y en cada sincronización se ordenaba la lista completa y se unía una firma gigante. | Se puebla **al entrar en modo selección**; la lista ordenada se cachea por `estado.foldersVersion` y la firma es esa versión. | 5 000 carpetas: **0,39 ms → ~0,0001 ms** por sincronización y 5 001 `<option>` menos al arrancar |
| P15 | `initApariencia()` montaba los controles del modal oculto (temas, acentos, fondos, muestras y listeners). | Se montan en `abrirPanelDeApariencia()`, que ya se llama al abrir; el arranque no construye nada de un diálogo cerrado. | 17 botones + muestras fuera del arranque |
| P16 | Cada navegación destruía y recreaba el árbol lateral entero (hasta 600 nodos / ~2 000 elementos con listeners). | Navegar sólo mueve `is-actual` si la estructura (carpetas, colores, desplegados, tope) no cambió y la carpeta destino ya tiene fila; si no, reconstruye. | Navegación entre carpetas visibles sin recrear nodos |
| P17 | `refrescarAccesosRapidos()` limpiaba y ordenaba los usos en cada repintado, incluso dentro de una carpeta donde la fila está oculta. | Dentro de una carpeta sale antes de tocar la lista; en la raíz reutiliza las tarjetas mientras el histórico no cambie (`usosVersion`). | Sin trabajo ni DOM en navegación de carpetas |
| P18 | `registrarUso()` escribía todo el histórico (hasta 200 entradas) en `localStorage` en el mismo clic de abrir un marcador. | Guardado diferido 400 ms; se vuelca en `pagehide` y `Clear` lo cancela y escribe vacío al momento. | Una escritura por ráfaga de aperturas, fuera del clic |
| P19 | En idle se cargaban los nueve módulos diferidos (239,5 KB de JS) en cada pestaña nueva, aunque no se fuera a usar Salud, Papelera, Importación ni Enlaces. | En idle solo entran `paleta.js`, `enfoque.js` y `captura.js` (42,7 KB), los que se usan sin gesto previo. Los seis pesados (192,7 KB) se piden al primer uso real con su bootstrap; `ajustes.js` (16,0 KB) solo entra en idle si `storage` está concedido (Sync activo). | Parseo en idle: **239,5 KB → 42,7 KB (−82,2 %)**; −196,8 KB que el arranque no pide |
| P20 | `papelera.js` usaba los helpers de IndexedDB definidos en `importacion.js`: el primer borrado con la papelera bajo demanda habría tenido que cargar el importador entero (71,8 KB). | Los helpers (`IMPORT_BD_*`, `abrirBdImportacion`, `leer/escribir/borrar/vaciarEnAlmacen`) viven en `utilidades.js`, en cabeza. `papelera.js` se basta con sus 12,9 KB. | Borrar sin `importacion.js` cargado: **−71,8 KB** |
| P21 | El permiso de red de enlaces se pide con `permissions.request()`, que Chrome solo admite dentro del gesto del clic. Con `enlaces.js` bajo demanda, el clic se reenvía al llegar el módulo, ya sin gesto. | El bootstrap pide el permiso en el gesto (`pedirPermisoDeRedEnElGesto`, con `origenesDeRed` movido a `link-check.js`) y `solicitarPermisoDeRed` consume esa petición (`tomarPermisoDeRedEnElGesto`) en vez de repetirla fuera del gesto. | Una sola petición, siempre dentro del gesto |
| P22 | `app.js` (268,2 KB, 7.991 líneas) llevaba en el camino crítico el estado y la UI de tema/apariencia, las cuentas de Google y la gestión de extensiones (~1.850 líneas). | Esos bloques viven en `tema.js` (13,5 KB), `apariencia.js` (18,4 KB), `cuentas.js` (14,4 KB) y `extensiones.js` (21,5 KB). El núcleo conserva los helpers compartidos (permisos, `abrirEnChrome`) y los bootstraps. `tema.js` y `cuentas.js` entran en idle; `apariencia.js` (el panel) y `extensiones.js`, bajo demanda. | `app.js`: **268,2 KB → 208,7 KB** (−59,5 KB, −22,2 %; −1.865 líneas); cabeza: **357,6 → 298,0 KB**; idle: 42,7 → 71,6 KB; bajo demanda: 192,7 → 232,5 KB |
| P23 | Al diferir tema/panel, el botón de Apariencia, el interruptor de la cabecera, el avatar de Google y los comandos de la paleta podían usarse antes de que su módulo cargara. | Bootstraps por gesto: Apariencia y la paleta encadenan `tema.js` → `apariencia.js`; el interruptor guarda el modo elegido y se aplica al llegar `tema.js`; el avatar reenvía el clic tras `cuentas.js`; Extensiones atiende refrescar, la tienda y `chrome://extensions` en el primer clic; `cargarModuloAjustes` encadena `tema.js`. | Ningún gesto perdido; los módulos siguen sin pedirse en el arranque |
| P24 | No había forma reproducible de medir la carga real ni de validar la extensión cargada (Chrome estable bloquea `--load-extension`). | `scripts/smoke-extension.js` carga la extensión real en Chrome for Testing por CDP y `scripts/medir.js` publica la mediana de 3 rondas (tiempos, heap, nodos, fin de cada script). Decisión medida: `cuentas.js` (14,8 KB) sigue en idle porque el avatar debe funcionar sin gesto previo y solo suma ~0,8 ms de red; no se parte `cargarTodo`. | Chrome for Testing 159 headless (mediana de 3 rondas): FCP **48 ms** (rango 24–80), DOMContentLoaded **16,3 ms**, load **17,6 ms**, 486 nodos, heap **1,85 MB** tras idle; los 5 ligeros terminan hacia **28 ms** y ningún pesado se carga |
| P25 | Cada pestaña nueva cargaba `link-check.js` (37,8 KB), `bookmarks-import.js` (22,0 KB) y la exportación de `utilidades.js` aunque no se usaran; cada tarjeta de marcador registraba ~9 listeners propios (hasta 12 en `chrome://`), 900–1.200 por página de 100; y el divisor/pomodoro gastaban frames y ticks de más. | `comun.js` (12,2 KB) reúne los helpers de uso inmediato; `link-check.js`, `bookmarks-import.js` y `herramientas.js` se piden en cadena al primer uso (con reintento si fallan); el service worker y el popup solo cargan `comun.js`. La rejilla usa delegación (8 oyentes una vez; 0 por tarjeta). El divisor va con rAF (flush al soltar), el scroll es pasivo, el Pomodoro alinea el tick al segundo y se pausa oculto, y `cederHilo()` usa `scheduler.yield`/`MessageChannel`. | JS crítico: **306,4 → 262,2 KB (-44,2 KB, -14,4 %)**. Perfil sintético de 2.000 marcadores (Chrome for Testing, 3 rondas): DCL 18,4 ms, load 19,6 ms, FCP 40 ms; abrir carpeta de 100 marcadores 12,7 ms (1.326 nodos DOM); índice local 1,1 ms y búsqueda de 2 tokens 1,6 ms; heap 6,2 MB. Worker/importación y smoke real validan la cadena diferida |
| P26 | El fondo propio se leía de `localStorage` y se decodificaba entero (hasta 1,5 MB de base64) antes del primer pintado; las tarjetas y filas fuera del viewport se maquetaban aunque no se vieran. | Preview JPEG de 480 px en `themeWallpaperPreview` para el arranque; la foto completa se aplica tras `load` + dos frames (y las fotos antiguas generan su preview en segundo plano). `content-visibility: auto` + `contain-intrinsic-size: auto` en tarjetas, filas de recientes y filas del árbol lateral (con altos propios en densidad compacta). | Fondo sintético de 1.199,6 KB (3 rondas): sin preview DCL 23,8 / load 38,1 / FCP 64 ms; **con preview (41,9 KB): DCL 18,1 / load 19,6 / FCP 40 ms**; la imagen completa (1.228.386 caracteres) queda aplicada. Perfil de 2.000 marcadores: DCL 17,1 ms, load 18,3 ms, FCP 36 ms; abrir carpeta de 100 marcadores **4,9 ms** (antes 12,7 ms); ScriptDuration 7,4 ms |
| P27 | ¿Partir `app.js` (223,7 KB) en más módulos diferidos para bajar el arranque? | Decisión: **no por ahora**. Con el JS crítico en 262,2 KB y DCL ~17 ms en el perfil de 2.000 marcadores, V8 ya compila perezosamente las funciones que no se usan; más fronteras y bootstraps costarían más pruebas y riesgo que los ~1–3 ms que se podrían recortar. | DCL 17,1 ms / ScriptDuration 7,4 ms / 2.000 marcadores; se revisará con 20.000+ marcadores o equipos más lentos |
| P28 | El árbol lateral registraba ~5–7 listeners por fila (hasta ~3.000–4.200 en 600 nodos); el SW y el popup cargaban `comun.js` (12,2 KB) para usar ~2 KB; el índice copiaba cada marcador con spread y se construía en la primera búsqueda; los paneles de enlaces/importación pintaban cientos o miles de filas y la rejilla insertaba tarjeta a tarjeta. | `#folder-tree` delega en 7 oyentes (0 por fila); `urls.js` (2,4 KB) para SW/popup; índice compacto (mismo objeto con `tituloNorm`/`urlNorm`), precalentado en idle a los 350 ms y camino rápido sin filtro/Map para búsquedas de solo texto; `content-visibility` en `.imp-fila` y `.imp-nodo`; `ampliarNivel` usa `DocumentFragment`. | 20.000 marcadores: primera búsqueda sobre índice precalentado **~7 ms** (sin pagar los ~10 ms de construcción), búsqueda local de 2 tokens **4,9 ms** (antes 10,7 ms); 2.000: primera búsqueda **1,1 ms**, local **0,6 ms**. SW/popup: **12,2 → 2,4 KB** de JS al abrir; árbol de 600 nodos: **~3.000–4.200 → 7 listeners** |
| P29 | La foto completa del fondo (hasta 1,5 MB) seguía en `localStorage`, con su cuota de ~5 MB y lectura síncrona en `tema.js` al arrancar. ¿Merece la pena diferir pasos de `init()` con 20.000 marcadores? | La foto completa pasa a IndexedDB; `localStorage` guarda solo el preview y las fotos antiguas se migran en segundo plano. `?perf=1` añade las fases de `loadBookmarks`. Decisión medida: **ningún paso de `init()` merece diferirse**. | Perfil de 20.000 marcadores: todos los pasos de `init()` ≤1 ms (solo `columna lateral` 1 ms); `loadBookmarks` ~103 ms = espera de `getTree` 95,4 ms + `procesarArbol` 3,1 ms + `pintarNivelActual` 4,6 ms + resto 0,2 ms. Fondo con preview: DCL 17,5 ms, load 19 ms, FCP 40 ms; CRUD real de IndexedDB validado en el smoke |
| P30 | Con 20.000 marcadores la espera de `chrome.bookmarks.getTree` (~90 ms) empezaba cuando `app.js` ya había arrancado: la API se solapaba con nada y las primeras tarjetas tardaban ~111 ms. | `precarga-arbol.js` lanza `getTree` desde el `<head>`; `loadBookmarks` consume la precarga una vez (o espera su callback) y los refrescos siguen pidiendo árbol fresco. `msPrimerasTarjetas` se publica en `medir.js --sintetico`. | `medir.js --sintetico 20000 --rondas 3`: **119,2 ms** hasta las primeras tarjetas (DCL 25,6 / load 27,9 ms; mediana de esa corrida). Medición puntual del mismo perfil: en caliente ~111 → 105–107 ms; la mayor parte de los ~90 ms es la propia API de Chrome. Siguiente margen: caché especulativa del árbol en IndexedDB (con riesgo de obsolescencia breve) |
| P31 | Cada pestaña nueva esperaba ~90 ms a `chrome.bookmarks.getTree` aunque el árbol apenas hubiera cambiado; leer 3,2 MB de IndexedDB tarda ~10 ms, pero lanzado tarde (a la vez que `getTree`) se demoraba ~120 ms. | Caché especulativa del árbol en IndexedDB (`bookmarks-dashboard-arbol-cache`): `precarga-arbol.js` la lee en el `<head>` antes de lanzar `getTree`; el primer pintado sale del árbol cacheado (sin guardarlo como snapshot) y el fresco, al llegar, reprocesa y repinta la vista actual en silencio. TTL 24 h, máx. 60.000 nodos/100 niveles, validación de forma; si el fresco llega antes, la caché se ignora; si falla, se conserva lo cacheado. Escritura diferida 1200 ms tras cargas/refrescos. | 20.000 marcadores: primera pestaña sin caché ~108–119 ms hasta las tarjetas; con caché **~40,5–41 ms** (~65–75 ms menos, ~60 % más rápido). `marcasRendimientoCarga` muestra `lectura cache` ~1–14 ms, `primer pintado desde cache` ~7–9 ms y `actualizacion tras cache` ~5–9 ms. Riesgo asumido: obsolescencia breve (normalmente la espera de `getTree`, ~90 ms) si los marcadores cambian fuera de esta pestaña; no se usa para borrar/mover ni como snapshot |
| P32 | La caché se reescribía entera aunque el árbol fresco no hubiera cambiado, y no se enteraba de cambios externos resueltos de forma dirigida (onCreated/onChanged/onMoved...). | Firma FNV-1a + nº de nodos guardada en el registro: si el árbol fresco coincide con la firma cacheada no se escribe IndexedDB. `programarCacheTrasEvento()` (debounce 700 ms) pide un árbol fresco y actualiza la caché tras cambios; `programarRefresco()` cancela ese temporizador si el evento acaba en refresco completo. `medir.js --cache-arbol` hace la comparación reproducible. | `node scripts/medir.js --cache-arbol --rondas 3` (20.000 marcadores): primera pestaña sin caché **160 ms** hasta las tarjetas; con caché **50,6 ms** de mediana (~3,2× más rápido), árbol fresco aplicado a los 140,3 ms, `desdeCache: sí` en las 3 rondas; DCL 23,2 ms, load 25,8 ms |
| P33 | Subir una foto de fondo decodificaba y recomprimía la imagen completa (y generaba el preview) en el hilo principal; el ayudante nativo se probaba a mano y el smoke cargaba la carpeta fuente, no el zip. | `fondo-worker.js` (Web Worker con `createImageBitmap` + `OffscreenCanvas`) hace recompresión y preview en una sola carga; `apariencia.js` usa su resultado y si falla cae al canvas de siempre. `probar-host.ps1 -Exe` admite ejecutable concreto y valida `inicio`/`fin`; `smoke-paquete.ps1` descomprime el zip y ejecuta `smoke-extension.js --dir`. `verificar.ps1` añade el smoke del paquete (paso 6) y el ayudante nativo opcional (paso 7, sin registro y en carpeta temporal). | Smoke real: `procesarFondoEnWorker` recompresa y genera preview JPEG en Chrome for Testing; smoke del paquete: el zip descomprimido pasa todos los checks del smoke real; ayudante: `BookmarksHost.exe` compilado en carpeta temporal responde `inicio`/`fin` y `probar-host.ps1` termina con código 0 |

**Lo que NO se ha tocado.** Nada de esto cambia lo que se ve: el orden de las
carpetas es el mismo, el contenido de las carpetas importadas es el mismo, la
deduplicación es la misma y los enlaces que se marcan como "in Chrome" son los
mismos. Lo que cambia es **cuándo** se hace el trabajo y **cuánto** se hace
por iteración. Las comprobaciones de equivalencia están en la suite: el bloque 100
compara el orden del `Collator` con el de `localeCompare`, el 103 comprueba que
el estado de las casillas acaba igual que antes (marcado, a medias, sin
marcar) y el 104 que las tanda no se pasan de ocho.

## Productividad: paleta, accesos rápidos, duplicados y deshacer

**Paleta de comandos (`Ctrl/Cmd+K` o `/`).** Un cuadro único para buscar
marcadores y ejecutar acciones sin moverse de la carpeta: abrir Apariencia,
cambiar oscuro/claro, volver a la raíz, buscar duplicados, comprobar enlaces,
ir al importador o borrar el histórico de accesos. Se navega con `↑`/`↓`,
`Enter` ejecuta, `Esc` cierra y el foco vuelve a donde estaba. `/` no se
intercepta mientras se escribe en un campo.

**Accesos rápidos.** La página cuenta en `localStorage` qué marcadores abres
(`n`, última vez y título; nada de contenido ni de red) y muestra en la raíz una
fila con los 8 más usados. Se puede borrar con **Clear** y sólo aparece en la
vista de carpetas. Con `Undo` y este histórico no se envía nada fuera del
equipo.

**Duplicados.** El botón **⧉** de *Broken Links* agrupa por URL normalizada (la
misma de la importación: sin `utm_*`, sin `/` final, sin `#`). De cada grupo se
marca por defecto todo menos la primera copia; el botón dice cuántas se van y
**Undo** las recrea en su carpeta e índice originales.

**Deshacer.** Borrar enlaces rotos o duplicados deja un aviso de 10 s con
**Undo**: guarda `parentId`, `index`, título y URL antes de borrar y los vuelve
a crear con `chrome.bookmarks.create`. El deshacer es una **pila de 10
niveles**: cada acción se apila y el botón va deshaciendo una a una (borra dos
cosas y recupera las dos), con el aviso pasando al siguiente pendiente. Un
doble clic no deshace dos niveles a la vez: mientras una restauración está en
vuelo, el botón no acepta otra. Si la ventana de Undo caduca, nada se pierde
tampoco: todo lo borrado queda **30 días en la papelera** (botón **Trash** de la
cabecera o comando de la paleta), con los colores fotografiados, y se
puede restaurar desde ahí o borrar para siempre —y si la carpeta original ya
no existe, restaura en la raíz avisándolo—. No hay permiso nuevo:
`bookmarks` ya estaba concedido.

**Privacidad.** El histórico de accesos y el estado de la UI viven en
`localStorage`; el contador de uso no sale del equipo y se puede borrar desde
la propia fila o desde la paleta.

**Orden y filtros.** La cabecera del panel tiene un selector de orden (Default,
A → Z, Z → A, recientes) y tres filtros: *All*, *Untitled* y *Broken links*.
Cada ámbito (raíz y carpetas) recuerda su elección en `localStorage`; el filtro
de enlaces rotos usa el resultado de la última comprobación. Si el filtro no
deja nada, el panel lo dice en vez de parecer vacío.

**Multiselección.** Dentro de una carpeta, **Select** convierte las tarjetas en
seleccionables (clic para marcar, `aria-pressed` y marca visible). La barra
permite **Select all**, abrir lo marcado en pestañas en segundo plano (hasta 30)
o cancelar. Cambiar de carpeta o volver a la raíz cancela la selección.

**Se recuerda la última carpeta.** Al cerrar y volver a abrir la pestaña se
restaura la carpeta abierta, el tramo de paginación que estaba desplegado y la
posición del scroll. Se guarda en cada pintado y al hacer scroll (con retardo);
si la carpeta ya no existe, se abre la raíz. El scroll se devuelve una sola vez,
después de que el nivel esté pintado.

**Densidad y tamaño.** En Apariencia, **Density** (Comfortable/Compact) y
**Card size** (Small/Default/Large) cambian el aire de las tarjetas y el mínimo
de la rejilla. Se aplican con `data-densidad`/`data-rejilla` en el `<html>` y se
guardan en `localStorage`; se aplican al arrancar, antes de pintar.

**Copiar enlace.** Cada tarjeta de marcador lleva un botón de copiar al pasar el
ratón o al enfocarla. Usa `navigator.clipboard` y, si no está, un `textarea`
temporal; anuncia el resultado en una región viva. El botón va **fuera** del
`<a>` (un `button` dentro de un enlace es HTML inválido).

**Editar un marcador.** Cada tarjeta lleva también un botón de lápiz (fuera del
`<a>`) y la tecla `E` sobre una tarjeta enfocada abre el editor. El diálogo
muestra **Title** y **URL** precargados; `Save` valida (título no vacío y ≤500
caracteres; URL no vacía, ≤2048 y de un esquema permitido: `http`, `https`,
`chrome` o `chrome-extension`), avisa en el propio diálogo y enfoca el campo con
error. Sólo manda a `chrome.bookmarks.update` los campos que cambiaron; si no
cambió nada cierra sin escribir. Al guardar refresca la vista, devuelve el foco
al botón de editar de esa tarjeta (aunque cambie la URL) y ofrece **Undo** en
el aviso, que restaura sólo lo cambiado. Si Chrome rechaza el cambio el diálogo
sigue abierto con el aviso y se puede reintentar. En modo selección los botones
se ocultan y no se edita; un cambio externo de URL pide refresco completo y
actualiza también la copia del marcador en la selección. El modal usa la
trampa de foco común, `aria-modal`, `inert` en el fondo y `role="alert"` para
el error.

**Omnibox `bm`.** Escribe `bm` en la barra de direcciones: sugiere marcadores
(hasta 6, sin repetidos ni `chrome://`) y, al pulsar Enter, abre la URL elegida o
la primera coincidencia. No añade permisos: la clave `omnibox` del manifest y
`chrome.bookmarks.search` bastan.

**Color por carpeta.** Dentro de una carpeta, la fila **Folder colour** permite
pintarla con seis colores (o quitarlo con ×). Se guarda en `localStorage`
(`coloresCarpetas`) y el color aparece como barra lateral en la tarjeta y como
punto en el árbol. Es sólo local: Chrome no tiene un campo de color de carpeta.
Las entradas de carpetas borradas no se acumulan para siempre: si el borrado se
deshace, el color migra al id nuevo; y si no, se retira pasado el margen del
Undo (y al arrancar se barre lo que dejó una página cerrada).

**Salud de la biblioteca.** El botón **i** de *Broken Links* (o el comando
*Library health* de la paleta) abre un resumen: totales, marcadores sin título,
grupos de duplicados, enlaces rotos de la última comprobación, carpetas
vacías, marcadores de hace más de 3 años, títulos parecidos con URLs distintas,
la carpeta más grande y la más profunda (con el conteo por raíz). Abajo,
**http → https**: si la versión https de un marcador http responde bien al
comprobarla, se ofrece subirla (con Undo). Las listas de limpieza (vacías,
viejos y similares)
se pueden marcar y borrar con papelera y Undo, como los duplicados. Incluye
atajos **Find duplicates** y **Check links**. El recuento de duplicados cede
el hilo cada 1.000 nodos, como el explorador de duplicados.

**Búsqueda con operadores.** Además del texto libre, el buscador entiende
`site:ejemplo.com`, `folder:nombre`, `is:untitled` y `has:broken`; se pueden
combinar (`react site:github.com`). Un operador
desconocido se busca como texto. Las consultas lanzadas con Enter quedan en un
`datalist` de recientes (máximo 8) y se ofrecen al enfocar el cuadro. Con sólo
operadores, se recorre el árbol de marcadores en vez de pedirle a Chrome un texto
que no existe.

**Abrir en la pestaña actual.** En Apariencia, **Links** permite elegir
**New tab** (como siempre) o **Same tab**. En modo pestaña actual, los clics
normales (y la búsqueda/paleta) navegan esta pestaña con
`chrome.tabs.getCurrent` + `update`; `Ctrl`/`Cmd`/`Shift` siguen abriendo fuera,
y **Open selected** fuerza siempre pestañas nuevas para no perder el panel.

**Exportar.** El botón **Export** del panel descarga la vista como **CSV** o
**Markdown**: si hay una búsqueda abierta, esos resultados; dentro de una
carpeta, sus marcadores; en la raíz, toda la biblioteca. El CSV lleva BOM y
escapa comas/comillas; el Markdown usa enlaces y añade la ruta de la carpeta.
**HTML** (formato Netscape) y **JSON** exportan la biblioteca entera con su
jerarquía de carpetas, listos para importar en otro navegador o herramienta.

**Captura rápida.** El icono de la barra abre el popup **Save this page**
(título editable y carpeta destino recordada). El comando de la paleta
**Save open tabs** guarda las pestañas http/https nuevas en una carpeta
«Tabs saved <fecha>» —los permisos `tabs` y `activeTab` son opcionales y se
piden con el gesto, nunca al instalar—. Y **pegar un enlace** (Ctrl+V fuera
de un campo de texto) lo guarda en la carpeta actual si no está ya en Chrome;
dentro de un campo manda el pegado normal.

**Enfoque.** Encima del árbol de carpetas: reloj con saludo según la hora, un
foco del día de una línea (se guarda por fecha en `localStorage`) y un
Pomodoro de 25/5 minutos con Start/Pause/Reset. Todo local, sin red. Debajo
van los **feeds RSS**: se añaden a mano y sólo se refrescan al pulsar Refresh
(nunca al abrir), con el permiso de red pedido en ese gesto.

**Wayback y menú contextual.** Con marcadores seleccionados, **Archive** (o el
comando de la paleta) guarda copias en la Wayback Machine —pidiendo el
acceso a `web.archive.org` en ese gesto y recordando qué se archivó para no
repetir—. El atajo **`Alt+B`** guarda la pestaña actual como marcador y
`Alt+Shift+B` abre el panel (vía `commands`, sin permiso). Y el comando
**Enable right-click save menu…** activa dos ítems en el menú del botón
derecho («Save page/link…»), con el permiso `contextMenus` opcional.

**Títulos vacíos.** La salud de la biblioteca ofrece **Fix untitled**: pone como
título el dominio (sin `www.`) de cada marcador sin nombre, en tandas de 8 y con
**Undo** para devolver los títulos originales.

**Búsquedas guardadas.** La **☆** junto al buscador guarda la consulta actual
(hasta 10, sin duplicados). Aparecen en la paleta como `Search: …` y hay un
comando para borrarlas. Se combinan con los operadores (`site:`, `folder:`…).

**Mover arrastrando.** Arrastra una **tarjeta de marcador** a una carpeta de la
rejilla o a un nodo del árbol para moverla con `chrome.bookmarks.move`. El
destino se resalta al pasar por encima y **Undo** la devuelve a su carpeta e
índice originales. En modo selección las tarjetas no seleccionadas no se
arrastran; una **seleccionada** arrastra toda la selección. Las **carpetas**
también se arrastran, con comprobación de descendientes: nunca se puede meter
una carpeta dentro de sí misma o de una subcarpeta suya. Las carpetas
**permanentes** (*Bookmarks bar*, *Other bookmarks*) ni siquiera empiezan a
arrastrarse: no se pueden mover, y un arrastre que acabase en el rechazo de la
API sería sólo ruido. La **papelera 🗑** de la cabecera es un destino de
borrado: soltar allí un marcador o una carpeta llama a `remove`/`removeTree`
con el mismo aviso y **Undo**. Y es un **botón enfocable**: activarla con
`Enter`/`Espacio` explica el camino de teclado (enfocar una tarjeta y pulsar
`Delete`), porque con teclado no se puede "soltar".

**Mover sin ratón.** En la barra de selección, **Move to…** despliega las
carpetas y **Move** lleva allí todos los marcadores marcados; el resultado deja
un Undo con la posición original de cada uno. Para mover a la raíz, elige la
carpeta de primer nivel (*Bookmarks bar* / *Other bookmarks*).

**Reordenar en la carpeta.** Soltar una tarjeta **sobre otra** de la misma
carpeta la coloca antes o después según la mitad de la tarjeta destino (una
línea guía marca el lado), con `move` al índice final deseado, una verificación
contra el árbol real con una única corrección si Chrome lo aplicó desplazado, y
Undo a la posición original. Con selección múltiple no se reordena: eso arrastra
el grupo a otra carpeta, como siempre.

**Borrar y atajos.** **Delete** en la barra borra los marcadores seleccionados, y
la tecla `Delete` sobre una tarjeta enfocada borra esa; ambos con aviso y
**Undo** que los recrea en su carpeta e índice. Y pasada esa ventana, la
**papelera histórica** (30 días, en IndexedDB) conserva lo borrado —marcadores
sueltos, de la selección, de enlaces rotos y duplicados, y carpetas enteras con
su subárbol— para restaurarlo desde el botón **Trash** de la cabecera o desde la
paleta, devolviendo también los colores desde la foto guardada al borrar. Si
al restaurarla una parte no puede recrearse, lo pendiente se queda en la
misma entrada de la papelera, listo para reintentarlo otro día.
Vaciarla pide dos clics. Sobre una **carpeta** (tarjeta o
nodo del árbol), `Delete` borra con `removeTree` la carpeta entera —subcarpetas
y marcadores— y el aviso dice cuántos marcadores se llevó; **Undo** vuelve a
crear el subárbol en su carpeta e índice originales **y conserva el color de la
carpeta**: Chrome asigna ids nuevos al
recrear, así que el panel los migra del id viejo al nuevo en vez de perderlos
(sin migrar, además, las entradas viejas quedarían huérfanas en
`localStorage`). Si la carpeta contenedora desapareció entretanto (borrada en
otra ventana), el Undo lo avisa en lugar de fallar en silencio. Las carpetas
permanentes de Chrome (*Bookmarks bar*, *Other bookmarks*) no se borran (el
panel avisa y no llama a la API) ni se mueven arrastrándolas. El aviso y su
**Undo** son una **pila**: borrar dos cosas y deshacer las dos, una a una. En
**modo selección**, `Delete` manda sobre la barra y las carpetas quedan a
salvo (un solo golpe de tecla no borra las dos cosas a la vez); un doble
`Delete` rápido tampoco lanza dos borrados en carrera. Con una tarjeta
enfocada:
`M` entra en selección con esa tarjeta y lleva el foco al
desplegable de destino, `Delete` borra con Undo y `Alt+↑/↓` lo reordena en su
carpeta (el foco sigue a la tarjeta recolocada). En **modo selección**,
`Espacio` marca o desmarca la tarjeta enfocada. Sobre una **carpeta**
enfocada (tarjeta o nodo del árbol), `M` hace lo mismo con la carpeta: la barra
anuncia «1 folder selected» y su botón **Move** la lleva al destino elegido con
el mismo Undo (las permanentes se niegan con aviso, como al arrastrar). El comando **Keyboard
shortcuts…** de la paleta lista todos los atajos en un panel.

**Copia de ajustes y sincronización.** En Apariencia, **Export settings**
descarga un JSON con apariencia (incluida tu foto), densidad, preferencias de
vista, colores de carpeta y búsquedas guardadas; **Import
settings…** lo restaura en otro equipo *saneando cada campo* con los mismos
validadores del arranque (un fichero a mano no puede colar un tema inexistente)
y *reemplazando* colores y búsquedas; el campo de notas de una copia antigua
se ignora al importar. El tope de importación es de 3 MB para que una copia con
la foto de fondo completa (hasta 1,5 M de caracteres) quepa al reimportarla. Y el
botón **Sync settings** activa —pidiendo el permiso `storage` en ese clic, la
instalación sigue sin aviso de permisos— la sincronización entre equipos de
apariencia (sin la foto), preferencias, vista y colores, vía
`chrome.storage.sync`: gana lo más reciente, aplicarlo no lo vuelve a subir y
los trozos de notas de versiones antiguas (`ajustesSyncNotas*`) se borran del
remoto en cuanto el sync está activo.

## Versionado

**`manifest.json` es la única fuente de verdad de la versión.** El número se ve
en la esquina inferior izquierda del panel, pero no está escrito en el HTML ni
duplicado en el código: `app.js` lo lee en tiempo de ejecución con
`chrome.runtime.getManifest().version`. Por eso el número que ves en pantalla y
el que Chrome enseña en la ficha de la extensión no pueden desincronizarse.

**Regla: todo cambio sube la versión.** Antes de dar por buena una tanda de
modificaciones, edita el campo `version` de `manifest.json`:

| Tipo de cambio | Versión |
| --- | --- |
| Corrección de un fallo | `1.1.0` → `1.1.1` (parche) |
| Función o arreglo de comportamiento | `1.1.0` → `1.2.0` (menor) |
| Cambio incompatible o reorganización | `1.1.0` → `2.0.0` (mayor) |

La subida es **una por tanda de cambios**, no una por edición: corregir tres
bugs en la misma revisión no obliga a pasar por 1.1.1, 1.1.2 y 1.1.3. Lo que
no puede pasar es publicar una tanda sin subir la versión, porque entonces el
número que ves en la esquina no dice qué build tienes.

No hay nada más que actualizar: el badge, la ficha de Chrome y la etiqueta de
la extensión leen el mismo campo. El test 26 comprueba que lo que se ve en
pantalla es exactamente lo que dice el manifest, y que no existe una constante
`VERSION` duplicada en `app.js` que pudiera quedarse vieja.

Fuera de la extensión (abriendo `index.html` tal cual, sin contexto de Chrome)
no hay manifest que leer, así que el badge se oculta en vez de mostrar un hueco
o un `undefined`.

## Actualización ante cambios

El panel se mantiene al día sin recargar la página, y lo hace por dos caminos:

**Actualización dirigida** (`eventoCreado`, `eventoEliminado`,
`eventoCambiado`). Aplica al estado sólo lo que el evento demuestra, sin releer
el árbol. Cada manejador devuelve `false` en cuanto el caso no es seguro, y
entonces `alCambiar()` cae al refresco completo:

| Evento | Tratamiento |
| --- | --- |
| `onCreated` | Dirigido: suma 1 al total y al recuento del padre. |
| `onRemoved` | Dirigido **sólo si es un bookmark**. Borrar una carpeta borra todo su subárbol: restarla sola inflaría los totales y dejaría fantasmas en `foldersMap`. |
| `onChanged` | Dirigido si cambia el título (sincroniza toda la pila, no sólo la cima). |
| `onMoved` | Refresco completo: `moveInfo` no trae el nodo movido. |
| `onChildrenReordered` | Repinta sólo el nivel abierto: cambia el orden, no los totales. |

El repintado dirigido lleva su propio debounce (`REPINTADO_DEBOUNCE_MS`, 120 ms),
más corto que el del refresco completo pero existente: una sincronización que
crea cientos de marcadores, o renombrar uno letra a letra, disparan un evento
por cambio.

**Watchdog de importación.** `onImportBegan` activa el flag `importando` y
`onImportEnded` lo desactiva. Si éste último no llega (importación cancelada o
fallida), un temporizador de 10 s devuelve el panel a la normalidad; sin él el
flag se quedaría en `true` y el panel congelado hasta recargar la pestaña.

## Navegación

El panel tiene su propio historial, independiente del de la pestaña:

- **Botones laterales del ratón.** El botón *atrás* (`button === 3`) sube un nivel,
  igual que el botón "Back" del panel; el botón *adelante* (`button === 4`) baja
  otro. Esto funciona porque la URL de la pestaña **nunca cambia** —toda la
  navegación es estado interno—, así que el historial del navegador está vacío y
  su botón atrás es un no-op. No hay que pelear con el navegador: basta detectar
  la pulsación.
- **Anti-repetición.** Chrome emite un mismo clic lateral por `auxclick` y por
  `mouseup` (según versión y botón). Se escuchan los dos y se descarta el
  duplicado por `timeStamp`, con una ventana de 50 ms: los dos eventos de un
  clic van separados por menos de 1 ms, mientras que dos pulsaciones
  intencionadas distintas van separadas por más de 100 ms.
- **Con el buscador abierto, atrás lo cierra** en lugar de navegar, que es lo que
  haría el botón del navegador en cualquier otra página.
- El "adelante" se inválida (se vacía `estado.futuro`) en cuanto se abre una
  carpeta o se salta por el breadcrumb, porque eso abre otra rama y ya no hay
  nada a lo que volver.

## Límites conocidos

- **Renderizado paginado.** Cada nivel pinta un tramo y ofrece "mostrar más":
  100 carpetas en la raíz, y 60 subcarpetas + 100 bookmarks dentro de una
  carpeta. Son presupuestos **independientes**: antes compartían uno único y las
  subcarpetas lo agotaban, así que una carpeta con 200+ subcarpetas no mostraba
  ni un bookmark. El aviso se auto-carga al entrar en el viewport
  (`IntersectionObserver`), con un mínimo de 250 ms entre cargas para no
  recorrer la lista entera de golpe.
- **"Mostrar más" añade nodos, no repinta.** El aviso y su botón se crean una
  vez por nivel y sólo se actualizan, así que el foco de teclado sobrevive al
  ampliar y el coste es lineal en lugar de cuadrático.
- **El foco sobrevive a los repintados de la rejilla.** Las tarjetas llevan
  `data-nodo-id`/`data-nodo-rol` y, al reconstruir la rejilla por un evento de
  otra ventana, se devuelve el foco a la tarjeta equivalente (antes caía en
  `<body>`). El árbol lateral ya lo hacía.
- **Un fichero de importación no se lee si pasa de 64 MB** (y un `.gz` no puede
  descomprimir más de 128 MB): un "Bookmarks" enorme ya no deja la pestaña sin
  memoria. Se pueden soltar **varios ficheros a la vez** (hasta 20); antes sólo
  entraba el primero y el resto se perdía en silencio.
- **El ayudante nativo no se arranca al abrir la pestaña** salvo que ya haya
  funcionado en este equipo. Esta página es la pestaña nueva: antes cada una
  lanzaba un proceso nativo (y, con la caché vieja, leía los marcadores de todos
  los navegadores) aunque el usuario no fuera a importar nada. Ahora, sin la
  marca de «ya funcionó», se comprueba al primer gesto sobre la sección; con la
  marca, se reanuda solo si la caché supera las 6 h. La caché sí se restaura al
  instante en ambos casos.
- **El árbol lateral también pagina.** Pinta 600 nodos y ofrece "Show more
  folders" para ampliar por tramos. Antes el tope cortaba el árbol en silencio:
  las carpetas del final no se podían alcanzar desde la columna.
- **La búsqueda usa `chrome.bookmarks.search`** (coincidencias por título y URL),
  no un buscador de texto completo. Mínimo 2 caracteres, 15 resultados. Como
  complemento, un índice local cacheado por versión del árbol exige **cada token**
  en título o URL (sin distinguir acentos), ordena por relevancia (título > URL,
  empezar por el token > contenerlo) y añade lo que Chrome no devolvió, sin
  duplicar —y solo corre cuando puede aportar algo (varios tokens o ningún
  resultado)—. El título pinta la coincidencia con `<mark>` construido nodo a nodo.
- **El último árbol leído se reutiliza como snapshot** mientras no haya eventos
  que lo invaliden (`versionContenido`): la búsqueda local, el explorador de
  importados, la paleta, duplicados, salud y la exportación leen de él en vez de
  pedir el árbol entero a Chrome en cada uso. Lo que decide borrados
  (`idsDeMarcadoresVivos`) sigue pidiendo el árbol fresco a propósito. Con más de
  3.000 marcadores, un `onMoved` ajeno se aplica dirigido con un solo `get()`
  (recuentos y padre actualizados a mano) en vez de releer el árbol entero; si
  algo no cuadra, cae al refresco completo. Y `?perf=1` en la URL vuelca por
  consola los tiempos de cada paso de `init()` (`marcasRendimientoInit`) y de las
  fases asíncronas de la carga inicial (`marcasRendimientoCarga`: espera de
  `getTree`, `procesarArbol`, limpieza, estadísticas, navegación, pintado y total).
- **`getRecent` devuelve los marcadores añadidos más recientemente** (por
  `dateAdded`, no los abiertos). La API no documenta su orden, así que se
  ordena explícitamente por `dateAdded` descendente.
- El número de la tarjeta de una carpeta es el de sus **hijos directos**, no el
  total recursivo.
- Las carpetas sin título se muestran como `(untitled)`.
- **Los favicon se cargan en diferido** (`loading="lazy"`,
  `decoding="async"`): una página pinta hasta 100 tarjetas y cada una pide el
  suyo a `_favicon/`.
- **Las extensiones no se pueden instalar ni gestionar de verdad desde la API.**
  Ver la sección "Gestión de extensiones": lo que Chrome no expone (instalar,
  fijar en la barra, reparar, cambiar permisos) no se simula, se documenta y
  se llega desde la ficha de la extensión en `chrome://extensions`.
- **Los marcadores de otros navegadores se leen de ficheros**, no por API: ver
  la sección "Marcadores de otros navegadores". En concreto, `places.sqlite`
  de Firefox no se puede leer, y **Chrome bloquea `AppData` y la carpeta del
  usuario** en su selector: hay que elegir la carpeta de cada navegador (o su
  fichero `Bookmarks`).
- **`showDirectoryPicker()` no es fiable dentro de las extensiones** (bug
  347647398 de Chromium) **y además bloquea `AppData`**. La extensión tiene un
  camino de reserva (el input clásico) que funciona siempre, pero sin handle no
  se puede releer el disco sin volver a elegir la carpeta.
- **El ayudante es opcional y hay que instalarlo**: no viene con la extensión
  (una extensión no puede escribir un ejecutable ni una clave de registro). Sin
  él se siguen usando los dos caminos manuales.
- **El ayudante sólo lee el usuario actual** de Windows: no otras cuentas del
  equipo, y no lee `places.sqlite` de Firefox (usa sus copias `.jsonlz4`).
- **La comprobación de enlaces tiene sus propios topes**, todos en `link-check.js`:
  `COMPROBACION_TOPE_ENLACES` (3000 enlaces comprobables por pasada),
  `COMPROBACION_CONCURRENCIA` (6 peticiones a la vez) y
  `COMPROBACION_TEMPORIZADOR_MS` (12 s por respuesta). Cuando la biblioteca pasa
  de 3000, el aviso lo dice (`Checked the first 3,000 links of 8,500 (the
  limit).`) y no se finge una pasada completa: el resto se puede comprobar
  volviendo a lanzar la sección.
- **La importación grande va a un Web Worker por encima de 512 KB** y el árbol
  se acota a 200 000 nodos / 100 niveles (aviso de truncado).
- **Buscar en el contenido de las páginas queda pospuesto:** obliga a descargar
  páginas ajenas con permisos de host amplios y a mantener un índice propio,
  fuera del modelo de permisos actual. Renombrar/editar marcadores ya está
  disponible desde la tarjeta (botón de lápiz o tecla `E`).
- **El cuerpo descargado no pasa de 200 000 caracteres**
  (`COMPROBACION_TOPE_TEXTO`) y sólo se lee si el `content-type` parece una
  página. Un vídeo de 800 MB se mira por dentro en la pestaña nueva: eso reventaría
  la memoria, así que se lee la cabecera y no el cuerpo.
- **La copia de los problemas en `localStorage` está topada:** se guardan los
  primeros `TOPE_ALMACEN_COMPROBACION` (500) de cada pasada y la copia se pisa en
  cada pasada, con la fecha de esa pasada. Al recuperar se acepta una edad máxima
  de `VIDA_COMPROBACION_DIAS` (7 días). Con 2000 problemas, la pestaña recién
  abierta enseña los 500 primeros; la pasada en curso sí los enseña todos.
- **Los textos explicativos llevan tope.** El detalle de un problema no pasa de
  `COMPROBACION_TOPE_DETALLE` (200 caracteres), y el título de una página de error
  se guarda en 240. Sin eso, una URL reenviada kilométrica o un mensaje largo de
  Chrome llenaban la copia de `localStorage` y el `title` de cada fila.
- **El `<title>` se busca en línea, con ventana de 4096 caracteres**
  (`COMPROBACION_TOPE_BUSQUEDA_TITULO`) y 40 intentos. Con una expresión
  `[\s\S]*?`, un cuerpo de 200 000 caracteres con muchos `<title` sin cerrar
  reescaneaba el patrón en cada posición: trabajo cuadrático y segundos de
  bloqueo por página.
- **Al anfitrión de verificación no le llega la consulta ni el fragmento** de la
  URL (`urlLimpiaDeVerificacion`): ahí viajan `utm`, `si`, `t`, `sec_uid` y a
  veces tokens de sesión.
- **A un anfitrión de red local o privada no se le baja su HTML** y no contesta
  se queda en aviso (`red-privada`), no en roto.
- **El progreso de la pasada se refresca como mucho cada 150 ms**
  (`REFRESCO_PROGRESO_MS`): `alAvanzar` suena por cada dirección distinta y cada
  repintado volvía a agrupar y a rehacer la columna entera.
- **El borrado sale en tandas de 8 direcciones a la vez**
  (`TOPE_BORADO_PARALELO`), en el orden de la selección.
- **Marcar casillas en el modal no reconstruye la lista**: las casillas están
  apuntadas en `casillasDeEnlaces` y sólo se sincronizan su estado, el pie y el
  botón.
- **La copia guardada se sanea al recuperarla** (`sanearProblemasGuardados`):
  entradas que no son objeto, sin id o sin URL, severidades raras y dominios
  escritos a mano fuera.
- **La columna lateral enseña un resumen por grupo, no el detalle:** 12 grupos y
  luego el aviso de cuántos faltan (`plus 40 more groups`). El detalle con las
  casillas está en el modal, que es lo que abre cada fila.
- El recuento de la cabecera del modal dice en cuántos **dominios** están los
  problemas, no cuántos marcadores: `4 problems across 3 hosts`.
- **Cada zona de la columna tiene un mínimo de 64 px** (`ALTO_MINIMO_PANEL`, el
  mismo `min-height` del CSS). Si la ventana es tan baja que las cuatro no caben
  con ese mínimo, la columna entera se desplaza: mejor eso que dejar el árbol de
  carpetas otra vez en un dedo de alto.
- **El arrastre del divisor mide el alto de la columna una vez por arrastre**, no
  por `pointermove`: medirlo en cada movimiento obligaba al navegador a
  reorganizar la columna (reflow) unas 60 veces por segundo.
- **La apariencia tiene sus topes en `theme-init.js`** (`APARIENCIA_LIMITES`) y no
  se inventan desde `app.js`: `pesoDeFicheroBytes` (8 MB, lo que se acepta por el
  `input` antes de tocarlo), `caracteresDeImagen` (1 500 000 caracteres de la
  `data:` URL guardada — `localStorage` ronda 5 MB por origen y aquí se guardan
  caracteres sueltos), `caracteresDePreview` (200 000), `ladoPreview` (480 px),
  `calidadPreview` (0.55), `ladoMaximoAlRecomprimir` (1920 px) y
  `calidadAlRecomprimir` (0.82). Con un fichero que no cabe se avisa
  (`That picture is too heavy…`) y no se guarda nada a medias. El preview es
  opcional: si no se puede generar, el arranque usa la imagen completa como antes.
- **Las listas largas usan `content-visibility: auto`**: tarjetas de carpeta y
  marcador, filas de recientes y filas del árbol lateral reservan su alto con
  `contain-intrinsic-size: auto` y no se maquetan hasta acercarse al viewport;
  el foco, la búsqueda del navegador y el arrastre siguen funcionando (Chrome
  revela el contenido al enfocarlo).
- **El recompresión es una mejora, no un arreglo**: si el navegador no tiene
  `canvas` o la imagen no carga, se deja la `data:` URL de entrada y arriba decide
  el tope de caracteres. No depende del entorno de pruebas para existir.
- **El velo de legibilidad está tasado**: de `veloMinimo` (0.1) a `veloMaximo`
  (0.9), con `veloPorDefecto` (0.55). El mando del HTML va de 10 a 90 de *fuerza*
  y lo guardado es la vuelta (la opacidad del velo), en centésimas: el slider no
  necesita más precisión y así lo guardado y lo pintado son el mismo número. **Sin
  tecla guardada el velo es el valor propio**: la clave ausente de `localStorage`
  llega como `null` y `Number(null)` es 0, un número finito que el rango colaba en
  el extremo de abajo (con el velo al mínimo, la foto se veía sin capa y el texto
  del panel quedaba ilegible).
- **Sin `theme-init.js` (el arranque se bloquea), `app.js` se queda con los dos
  temas de siempre y sin imagen propia**: no hay lista prestada donde elegir las
  opciones nuevas, y el aviso lo cuenta en vez de dejar mandos que no pintan nada.

## Accesibilidad

- Las opciones del buscador son `role="option"` **sin** descendientes
  interactivos: un `<a>` dentro es ARIA inválido. La etiqueta es un `<span>` y la
  activación se gestiona en el `<li>`; el foco permanece en el `input` mediante
  `aria-activedescendant`.
- Tres regiones vivas (`role="status"`, `aria-live="polite"`) anuncian el número
  de resultados de búsqueda y los dos totales. Los totales se anuncian desde
  `updateStats()` y no con `aria-live` sobre el número, porque la animación
  escribiría cada valor intermedio.
- **Los modales atrapan el foco y lo devuelven.** `aria-modal="true"` sólo se
  lo cuenta a los lectores de pantalla: el navegador no impide tabular a los
  controles de detrás. `trampaDeFoco()` encierra `Tab` / `Shift+Tab` dentro del
  diálogo, y al cerrarlo el foco vuelve a la ficha o al botón que lo abrió (si
  no, se caía al `<body>` y quien usa el teclado volvía al principio).
- Las casillas del árbol de importación usan `indeterminate` para las carpetas
  marcadas a medias y siempre exponen su estado real (`checked` XOR
  `indeterminate`), no los dos a la vez.
- **Los divisores de la columna son separadores de verdad**
  (`role="separator"`, `aria-valuenow`), se alcanzan con `Tab` y se mueven con
  las flechas (`Shift` = 32 px): el reparto de las zonas no depende del ratón.
- **El diálogo de la apariencia es un diálogo de verdad**: `role="dialog"` con
  `aria-modal="true"`, `aria-labelledby` en el diálogo y en cada grupo de opciones
  (`ap-tema-titulo`, `ap-acento-titulo` y `ap-fondo-titulo`), `aria-expanded` en
  el botón de la cabecera y `aria-pressed` en cada opción. `Escape` lo cierra y
  devuelve el foco al botón que lo abrió; con la cruz pasa lo mismo. El mando de
  intensidad lleva `aria-valuetext` (`Background strength 70%`) para que un lector
  no lea un número suelto.
- **La capa del fondo está fuera del alcance de un lector** (`aria-hidden` en
  `#fondo-capa`): es un adorno puesto por el usuario, no información.
- **Contraste AA (4,5:1) en los 6 temas × 6 acentos.** El texto de acento usa
  `--accent-text` (no el tono claro reservado a hover); el texto sobre
  `accent-primary-light` usa `--accent-on-light` y sobre naranja `--on-orange`.
  Se oscurecieron los acentos oscuros que no daban 4,5:1 con blanco (teal,
  green, pink, amber) y los claros que no se leían sobre papel (blue, teal,
  green, amber, naranja), y se aclaró el purple oscuro. El test 177 resuelve los
  tokens de `styles.css` por tema/acento y audita 504 combinaciones; la marca
  de seleccionado usa `#ffffff` fijo sobre el acento.
- **Clics fuera con `closest` guardado**: los oyentes de documento y filas
  toleran `target` nulo o sin `closest` (nodo de texto, evento sintético) en
  vez de lanzar `TypeError`.
- **El RSS recién añadido se refresca solo** en el mismo gesto, reutilizando el
  permiso ya pedido (`refrescarFeedsRss({ fuentes, permisoConcedido: true })`):
  no hay que pulsar Refresh ni se vuelve a pedir permiso.
- **Auditoría automática en Chrome real** (`scripts/auditoria-accesibilidad.js`,
  26 comprobaciones): usa el árbol AX de CDP para exigir nombre accesible a
  todos los controles visibles; revisa ids duplicados, referencias ARIA rotas,
  imágenes sin `alt`, un solo `h1`/`main`, las tres regiones vivas e `lang`;
  pulsa `Tab` de verdad y mide el anillo de foco (≥2 px); abre el editor,
  comprueba etiquetas `Title`/`URL`, recorre con `Tab` sin salir del diálogo,
  pulsa `Escape` y exige que el foco vuelva al botón de editar; a **zoom 200 %**
  (viewport CSS 640×360) exige cero scroll horizontal y que editor y panel de
  apariencia quepan en pantalla; emula **alto contraste** y **movimiento
  reducido**; y falla si hay errores de consola. Se ejecuta en el paso 10 de
  `verificar.ps1` (`-OmitirAuditoria` lo salta) y se validó tanto en Chrome for
  Testing 159 como en Chromium 105 reales.
- **Alto contraste (`forced-colors: active`)**: `styles.css` fija el anillo de
  foco y el contorno de la tarjeta seleccionada con `Highlight`, el contorno de
  las opciones pulsadas (`aria-pressed="true"`) y la casilla de selección con
  colores del sistema (`Canvas`, `CanvasText`, `HighlightText`), para que la
  selección no dependa del color de acento.
- **El foco sobrevive a un repintado con el editor abierto**: si un evento de
  bookmarks reemplaza la tarjeta mientras el diálogo está abierto, al cerrar
  se busca el botón equivalente por `data-marcador-id` (y su `data-nodo-rol`)
  en la rejilla nueva; el foco no cae al `<body>`.
- **Movimiento reducido**: `@media (prefers-reduced-motion: reduce)` deja las
  transiciones y animaciones en 0,01 ms y desactiva los `transform` de hover;
  la auditoría lo comprueba con el estilo calculado real.
- **Límite de la automatización**: la voz de un lector de pantalla real
  (NVDA/Narrator), el escalado de Windows y un perfil personal grande siguen
  siendo una pasada manual recomendable antes de distribuir. La auditoría cubre
  nombres accesibles, orden de foco, zoom y medios emulados, no la salida de voz.

## Desarrollo

No hay build ni dependencias: son archivos estáticos. Tras editar, recargar en
`chrome://extensions`.

Comprobaciones rápidas:

```powershell
node --check app.js          # sintaxis
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"

# Verificación completa: sintaxis, suite, análisis, smokes, ayudante nativo,
# compatibilidad con Chrome 105 y auditoría de accesibilidad.
# Se saltan con -OmitirAyudante, -OmitirChrome105 u -OmitirAuditoria.
powershell -ExecutionPolicy Bypass -File .\scripts\verificar.ps1

# Smoke de instalación desde el zip (genera uno temporal o usa -Zip <ruta>).
powershell -ExecutionPolicy Bypass -File .\scripts\smoke-paquete.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\smoke-paquete.ps1 -Zip .\dist\bookmarks-dashboard-v1.58.0.zip

# Auditoría de accesibilidad y casos reales (Chrome for Testing).
node scripts\auditoria-accesibilidad.js

# Medición reproducible (requiere Chrome for Testing y Node 22+).
powershell -ExecutionPolicy Bypass -File .\scripts\instalar-chrome-for-testing.ps1
node scripts\medir.js --rondas 3
node scripts\medir.js --sintetico 2000 --rondas 3   # perfil sintético grande
node scripts\medir.js --sintetico 20000 --rondas 1  # 20.000 marcadores
node scripts\medir.js --cache-arbol --rondas 3      # sin caché vs caché (20.000)
node scripts\medir.js --fondo --rondas 3            # fondo pesado con preview

# Paquete para distribuir (dist\bookmarks-dashboard-v<VERSION>.zip).
powershell -ExecutionPolicy Bypass -File .\scripts\empaquetar.ps1

# Compatibilidad con Chrome 105: auditoría estática y smoke real opcional.
node scripts\compatibilidad.js
$env:CHROME_105 = 'C:\ruta\a\chromium-105\chrome.exe'
node scripts\smoke-extension.js --chrome $env:CHROME_105 --headful

# Ayudante nativo: compila y habla el protocolo sin abrir el navegador.
powershell -ExecutionPolicy Bypass -File .\native-host\install.ps1 -NoRegistry
powershell -ExecutionPolicy Bypass -File .\native-host\probar-host.ps1
```

## Pruebas

`test/logica.test.js` carga el `app.js` **real** dentro de un contexto `vm`, con
un mini-DOM y una API de Chrome simulada, y comprueba el comportamiento
observable: DOM pintado, estado interno y llamadas a la API. Sin dependencias.

```powershell
node test\logica.test.js
```

Al final imprime el total: hoy son **188 secciones y 2425 comprobaciones**, todas
en verde. El arnés ejecuta `theme-init.js` **antes que `app.js`**, como en la
página real, y `cargar({ sinTemaInit: true })` ejercita el camino de respaldo
(qué pasa si el arranque de apariencia se bloquea: el panel sigue valiendo con
los dos temas de siempre).

Cubre expresamente los bugs que ya estuvieron en este código, y que conviene no
reintroducir:

| Prueba | Evita reintroducir |
| --- | --- |
| Presupuestos de paginación independientes | Que 200+ subcarpetas oculten todos los bookmarks. |
| "Mostrar más" con append incremental | El repintado completo O(n²) y el foco perdido. |
| El aviso y su botón son el mismo elemento | Que el botón se recree y el foco caiga al `body`. |
| La etiqueta dice el próximo tramo real | Que anuncie `PAGINA_CARPETAS` siempre. |
| Watchdog de importación | Que `importando` se quede en `true` y el panel se congele. |
| Borrar una carpeta → refresco completo | Contadores inflados y fantasmas en `foldersMap`. |
| Borrar carpeta con `getSubTree` + `removeTree` + recreación | Que un borrado accidental se lleve subcarpetas y marcadores sin camino de vuelta. |
| Las carpetas permanentes de Chrome no se intentan borrar | Que `Delete` en *Bookmarks bar* acabe en un error de la API. |
| La papelera de la cabecera acepta marcadores y carpetas | Que soltar fuera de una carpeta no haga nada. |
| En modo selección, `Delete` no borra carpetas | Que una sola tecla borre la carpeta enfocada **y** toda la selección de golpe. |
| El Undo de carpeta migra su color al id nuevo | Que la carpeta recuperada salga sin color, con la entrada vieja huérfana en `localStorage`. |
| El respaldo sin `getSubTree` también captura y deshace | Que el camino de respaldo (`getTree` + recorrido) reviente sin haberse probado nunca. |
| Undo con el padre desaparecido avisa y no crea nada | Que el subárbol se pierda en silencio porque la carpeta contenedora ya no existe. |
| Una carpeta permanente no se intenta mover | Que arrastrar *Bookmarks bar* acabe en el error genérico de `bookmarks.move`. |
| Un doble `Delete` rápido sólo borra una vez | Que el segundo `removeTree` falle ("ya no existe") y avise de un fallo que no lo es. |
| La pila de Undo deshace una a una (y con tope) | Que la segunda acción pise el Undo de la primera, o que una tanda enorme crezca sin límite. |
| La limpieza de colores espera a la ventana de Undo | Que el color se retire antes de que la restauración pueda migrarlo al id nuevo. |
| La limpieza de colores no pisa lo ya migrado | Que deshacer y limpiar compitan por la misma entrada y el color se pierda igual. |
| Al arrancar se barren los colores de ids muertos | Que lo que dejó una página cerrada viva en `localStorage` para siempre. |
| Una carpeta permanente ni siquiera arrastran | Que el arrastre empiece y acabe en el rechazo (o el error) de `bookmarks.move`. |
| La papelera explica el camino de teclado | Que un elemento `role="button"` no diga nada al activarse, o que en selección `Delete` no mande la barra. |
| Las notas y etiquetas ya no existen, ni su clave | Que vuelva un editor sin uso, o que la clave `notasMarcadores` quede ocupando `localStorage` para siempre. |
| Los trozos de notas del sync remoto se borran al activar | Que las claves `ajustesSyncNotas*` antiguas queden ocupando la cuota sin leerse nunca. |
| Espacio marca en modo selección | Que sobre la tarjeta enfocada el espacio solo haga scroll en vez de marcar, como Enter dispara el clic en un `<a>`. |
| Un doble clic en Undo no deshace dos veces a la vez | Que dos niveles se restauren entrelazados con el botón aceptando otra llamada en vuelo. |
| `foldersMap` poblado en modo demo | Subcarpetas con `?` en lugar de su recuento. |
| Apertura con Ctrl+clic / clic medio / Enter | Pestañas `about:blank` en marcadores `chrome://`. |
| `renderRecent` ordenado por `dateAdded` | Depender de un orden que la API no documenta. |
| Auto-scroll con guardia de 250 ms | Que el `IntersectionObserver` recorra la lista de golpe. |
| Repintado dirigido con debounce | Un `getChildren` + `getRecent` por evento. |
| `role="option"` sin `<a>` dentro | ARIA inválido en el buscador. |
| Botón atrás/adelante del ratón | Que dos eventos del mismo clic suban dos niveles, o que el "adelante" sobreviva a un cambio de rama. |
| El observer se suelta al vaciar la rejilla | Que "mostrar más" lance `insertBefore: referencia no hija` con un aviso huérfano. |
| `nivel.version` sincronizada en la raíz | Que "mostrar más" amplíe sobre un array de carpetas viejo. |
| Temporizador propio para "recientes" | Que un reordenado se coma el `getRecent` y la lista quede vieja. |
| `aria-activedescendant` limpio al buscar | Que apunte al resultado de la búsqueda anterior. |
| La versión visible es la del manifest | Que el número se duplique en el código y se desincronice. |
| El SVG de respaldo es XML válido | Que un atributo duplicado deje todos los favicons en imagen rota. |
| Cuentas de Google sin permisos nuevos | Que el panel exija `identity` o `identity.email` para funcionar. |
| `?authuser=correo` en vez del índice | Que un enlace de Google se abra con la cuenta equivocada. |
| El árbol se construye sin otro `getTree()` | Que la columna lateral duplique la llamada más cara de la extensión. |
| Una carpeta plegada pinta una fila | Que 300 subcarpetas se pinten al cargar la página. |
| `management` como permiso **opcional** | Que instalar la extensión avise de "Manage your apps, extensions, and themes". |
| Sin permiso no se inventa ninguna extensión | Que la lista se pinte vacía o con datos inventados. |
| `setEnabled` desde el `click` | Que la API se llame fuera del gesto del usuario y Chrome la rechace. |
| `uninstall` con `showConfirmDialog: true` | Que se quite una extensión sin que Chrome pida confirmación. |
| Cancelar la confirmación no quita nada | Que la extensión desapareciera de la lista sin haberlo pedido el usuario. |
| La propia extensión no se puede quitar ni desactivar | Que el panel se desinstalara a sí mismo en mitad de una sesión. |
| El `<DL>` raíz no crea una carpeta fantasma | Que TODO el contenido del HTML importado acabe dentro de una carpeta sin nombre. |
| Los parámetros de seguimiento se quitan, los demás no | Que dos páginas distintas se fusionen, o que un duplicado se cuele al importar. |
| Los duplicados se descartan dos veces | Que una URL repetida dentro de la propia fuente se importe dos veces. |
| Al importar, muertos y duplicados vienen excluidos | Que marcar una carpeta seleccione (y cree) enlaces ya en Chrome, repetidos en la fuente o marcados rotos en la última comprobación. |
| Marcar una carpeta del importador marca también a las subcarpetas | Que al marcar arriba, los enlaces de las subcarpetas ni se pinten marcados ni entren en la importación. |
| La clave de la copia de comprobación vive en `link-check.js` | Que `enlaces.js` la pierda si carga sin `importacion.js` y la copia guardada se pierda en silencio. |
| La importación no pide permisos nuevos | Que la extensión acceda al disco sin que el usuario lo autorice. |
| El escaneo va directo a las rutas conocidas | Que se recorra todo el árbol y se meta en `node_modules`. |
| Sin ayudante no se abre ningún selector de carpetas | Que el botón obligue a buscar la carpeta de cada navegador. |
| Las copias de Firefox son LZ4, no JSON ni gzip | Que Firefox no aparezca en la lista. |
| La identidad la pone la meta del ayudante | Que haya que deducir el navegador de una ruta relativa de un diálogo. |
| Si no se encuentra nada, se dice qué se buscó | Que el usuario no sepa si el botón falló o es que no hay nada. |
| Si el ayudante falla, se avisa con el motivo y no se pisa con otro aviso | Que un fallo de detección se disfrace de "instala el ayudante" sin decir qué pasó. |
| La instalación del ayudante se enseña directamente | Que haya que desplegar un Setup para ver lo único que hay que hacer una vez. |
| La lista detectada se cachea en IndexedDB | Que la sección aparezca vacía en cada pestaña nueva. |
| El `id` lleva el navegador | Que el `Bookmarks` de Edge pise al de Chrome en la lista. |
| Dos perfiles con el mismo nombre son fuentes distintas | Que dos Firefox de cuentas distintas se pisen por compartir nombre de perfil. |
| Sin botones por navegador ni rutas que teclear | Que el camino vuelva a ser copiar rutas de `AppData` a mano. |
| La página no tiene ningún selector de carpetas | Que vuelva la búsqueda manual de carpetas de perfil. |
| `times.json` no es un backup de Firefox | Que Firefox desaparezca de la lista por un fichero que no es suyo. |
| El mismo navegador no se lista dos veces | Que Edge aparezca como "Microsoft Edge" y como "Chromium profile" a la vez. |
| El ayudante sólo acepta `ping` y `detect` | Que una página pueda pedirle una ruta arbitraria del disco. |
| Los ficheros del ayudante van en trozos de 384 KB | Que un `Bookmarks` grande supere el límite de 1 MB por mensaje y se pierda. |
| El manifiesto se escribe sin BOM y con el ID real | Que Chrome no encuentre el host aunque esté instalado. |
| Sin ayudante, el botón enseña la instalación única | Que abra un selector de carpetas o falle en silencio. |
| Con la marca de «ya funcionó», la detección se reanuda sola al abrir | Que haya que tocar la sección para que se reescanee tras la caché. |
| Un host con versión vieja se anuncia y enseña a actualizarlo | Que un protocolo desfasado se enseñe como «active» sin más. |
| La papelera conserva 30 días y restaura colores | Que pasado el Undo de 10 s un borrado sea imposible de recuperar. |
| Una restauración parcial conserva lo pendiente | Que lo que falló al recrearse se pierda, o que la entrada se duplique al reintentarlo. |
| La salud lista vacías, viejos y títulos parecidos | Que carpetas sin nada, marcadores de hace años y títulos repetidos con URL distinta queden fuera de toda limpieza. |
| Guardar pestañas abiertas pide `tabs` y deduplica | Que se guarden internas (`chrome://`) o duplicados, o que el permiso se pida al instalar. |
| Pegar un enlace fuera de un campo lo guarda | Que Ctrl+V en la rejilla se pierda, o que pegando dentro del buscador cree un marcador. |
| El popup guarda la página sin permisos base | Que `activeTab`/`tabs` pasen a obligatorios al instalar, o que el popup duplique lo ya guardado. |
| El enfoque no entra en el reparto de la columna | Que el reloj y el Pomodoro desmonten los pesos guardados de las cuatro zonas. |
| Subir http a https desde la salud | Que se cambie la URL sin comprobar que la https responde, o sin Undo para devolver la http. |
| Archivar en Wayback pide el host en el gesto | Que se archive sin permiso, en bucle sobre lo mismo, o que el permiso pase a ser de instalación. |
| `Alt+B` y el menú contextual sin permisos base | Que guardar la pestaña o el enlace exija `tabs`/`contextMenus` obligatorios. |
| El RSS no toca la red al abrir | Que los feeds se refresquen solos en cada pestaña nueva, con su permiso de golpe. |
| Wayback codifica la URL destino entera | Que una URL con `?a=1&b=2` se guarde como query del endpoint `save/` en vez de como parte del enlace archivado. |
| `Alt+B` sin permiso `tabs` abre el panel | Que el atajo parezca muerto la primera vez, sin decir por qué no guardó nada. |
| Sin duplicar al subir a https ni carpetas vacías de pestañas | Que dos http iguales creen dos https idénticas, o que «Tabs saved» se quede vacía si fallan todas las altas. |
| El núcleo no depende de diferidos para exportar, duplicados, `/` ni `Delete` | Que abrir la pestaña y usar algo antes de que cargue un módulo (o si falla) lance `ReferenceError`: `obtenerArbolDeMarcadores` y `esCampoEditable` viven en `app.js`. |
| La salud abre aunque falle el motor de enlaces | Que `estadoComprobacion` indefinido deje el modal en «Scanning…» para siempre. |
| El catálogo de URLs cuenta copias, no un sí/no | Que borrar una de dos duplicados haga que el importador ofrezca como nuevo un enlace que sigue en Chrome. |
| El popup comprueba `lastError` y el SW normaliza como él | Que un alta fallida muestre «Saved», o que `Alt+B` con `?utm_` duplique un marcador limpio. |
| Los permisos opcionales pasan por un helper único (`pedirPermisosOpcionales`) | Que cada módulo reimplemente el puente callback/promesa y que alguno rompa la regla del gesto síncrono. |
| Los menús contextuales solo los define el service worker | Que el panel y el SW mantengan dos copias de los ítems y se pisen al recrearlos. |
| El enfoque y la captura son diferidos (`enfoque.js`, `captura.js`) | Que el parseo de reloj, Pomodoro, RSS, pestañas o Wayback pese en el primer pintado; se cargan en idle o al primer uso. |
| La salud analiza en una pasada que cede cada 1.000 nodos | Que abrir salud recorra el árbol tres veces y congele la pestaña en bibliotecas grandes. |
| El sync avisa si el payload pasa de 8 KB (límite por ítem) | Que `storage.sync.set` falle en silencio con muchos colores y el botón siga diciendo «On». |
| `localhost.` y `nas.local.` con punto final son locales | Que el punto de la raíz DNS esquive el filtro anti-LAN y el comprobador sondee la red de casa. |
| El cuerpo comprobado se lee en streaming con tope | Que una página hostil con `chunked` o `content-length` mentido agote la memoria con `respuesta.text()`. |
| RSS rechaza hosts locales y no pide su permiso | Que se pueda añadir/sondear `192.168.x.x` o `localhost` como feed saltándose la regla anti-LAN. |
| El SW solo atiende mensajes de la propia extensión | Que cualquier emisor que alcance `onMessage` pueda recrear los menús. |
| Importar ajustes rechaza ficheros de más de 3 MB | Que un JSON enorme elegido a mano se cargue entero en memoria con `file.text()`. |
| Sin enlaces públicos no se pide el comodín de red | Que una biblioteca de solo locales o vacía dispare el diálogo de «todos los sitios» sin nada que comprobar. |
| Doble clic en «Save bookmark» sólo crea un marcador | Que dos clics seguidos, antes de que termine el primer alta, pasen ambos la comprobación de duplicado. |
| RSS y Wayback no mandan referrer | Que el `fetch` filtre el origen `chrome-extension://` de la extensión al servidor del feed o al archivo. |
| El selector de destinos no se construye hasta entrar en selección | Que el arranque cree un `<option>` por carpeta (miles) y reordene toda la lista en cada sincronización de la barra. |
| El modal de Apariencia monta sus controles al abrirse | Que el arranque construya botones, muestras y listeners de un diálogo oculto. |
| Navegar por el árbol lateral reutiliza las filas | Que cada clic de carpeta destruya y recree hasta 600 nodos con sus listeners; un cambio de color o de desplegados sí reconstruye. |
| Los accesos rápidos se cachean y su histórico se guarda diferido | Que cada repintado recree las tarjetas en vano, que cada apertura escriba el histórico en el clic o que el temporizador pise un Clear. |
| La limpieza no deja ids huérfanos ni helpers duplicados | Que vuelvan ids sin referencia en `index.html` o una copia de `esCampoEditable` en `captura.js`. |
| En idle solo se cargan los módulos ligeros (42,7 KB) | Que cada pestaña nueva siga parseando ~239 KB de diferidos; con Sync activo solo se añade `ajustes.js` (16,0 KB), nunca los otros cinco pesados. |
| Cada pesado se pide en su primer uso sin arrastrar a otros | Que Export/Sync/Apariencia no carguen `ajustes.js`, que borrar arrastre `importacion.js` o que el primer gesto en Other Browsers / Broken Links no cargue su módulo. |
| El permiso de red se pide en el gesto aunque `enlaces.js` no haya cargado | Que el clic reenviado al llegar el módulo llame a `permissions.request()` fuera del gesto (Chrome lo rechaza); si el usuario deniega, no se repite la petición. |
| El importador de Chrome se atiende en el primer clic | Que `import-chrome` dependa de `initImportacion` y el primer clic se pierda mientras carga `importacion.js`. |
| Los helpers de IndexedDB viven en el núcleo (`utilidades.js`) | Que `papelera.js` necesite `importacion.js` (~72 KB) solo para guardar un borrado, o que vuelvan a duplicarse en `importacion.js`. |
| Tema, panel de Apariencia, cuentas y extensiones salen de `app.js` | Que el núcleo vuelva a cargar ~60 KB de UI que solo se usa al abrir el panel o tocar la sección; `app.js` queda en 208,7 KB y conserva permisos, `abrirEnChrome` y los bootstraps. |
| El panel de Apariencia, el interruptor de tema y la paleta piden sus módulos al usarse | Que fallar en `tema.js`/`apariencia.js` dé `ReferenceError` o pierda el primer clic: `cargarModuloApariencia` encadena `tema.js`, el interruptor guarda el modo elegido y lo aplica al llegar, y la paleta encadena sus comandos. |
| Cuentas de Google y Extensiones cargan sin gesto o al tocar la sección | Que el avatar quede sin inicial, que la sección Extensiones no liste nada, o que perderse el primer clic en refrescar, la tienda o `chrome://extensions`. |
| `cargarModuloAjustes` encadena `tema.js` | Que Export/Import/Sync o el panel de Apariencia usen `apariencia`/validadores antes de que `tema.js` exista. |
| El permiso de captura se pide en el gesto aunque `captura.js` no haya cargado | Que «Save open tabs», «Archive selected on Wayback» o «Enable right-click save menu» (paleta y barra de selección) llamen a `permissions.request()` en el `.then` de la carga, fuera del gesto; archivar sin selección no pide permiso en balde. |
| El RSS corta por timeout y no encadena refrescos | Que un feed que no contesta deje el refresco colgado para siempre, que dos clics lancen dos pasadas o que un esquema distinto de http/https pida permiso. |
| Un módulo que falla al cargar se reintenta en el siguiente uso | Que un `onerror` deje la entrada `iniciado` para siempre: el `<script>` fallido se retira, la entrada se olvida y los cargadores encadenan `alCargarX` para inicializar el módulo en el reintento. |
| El service worker registra el clic de los menús al recrearlos | Que si `contextMenus` no existía al cargar el SW y el permiso se concede después, los ítems se creen sin oyente de clic. |
| Importar Firefox ignora separadores y marcadores con `children: []` | Que los separadores salgan como carpetas vacías sin título o que un marcador con `children` vacío pierda su URL. |
| El HTML importado decodifica entidades numéricas | Que `&#x27;` o `&#8217;` se vean literales o que `&amp;lt;` se decodifique dos veces; los valores fuera de rango y los sustitutos se descartan. |
| La importación detecta el formato en el mismo `JSON.parse` y acota el árbol | Que un JSON se parsee dos veces, que un árbol de 130 niveles desborde la pila o que se pase de 200.000 nodos / 100 niveles (se marca `truncado` y se avisa). |
| Un fallo al calcular el plan de importación restaura los flags | Que `importando`/`importandoPropio` queden en `true` y el panel deje de escuchar eventos de bookmarks. |
| La selección se depura con borrados, renombrados y refrescos completos | Que la barra cuente ids muertos, que se quede en selección sin marcadores o que un marcador renombrado conserve el título viejo. |
| El omnibox descarta respuestas viejas | Que una búsqueda lenta de una consulta anterior pise las sugerencias de lo que se está escribiendo. |
| Wayback solo cuenta respuestas de `web.archive.org` | Que un redirect con 200 en otro host se dé por archivado. |
| `Check https versions` ignora el segundo clic | Que dos clics lancen dos pasadas de red y se pisen los resultados. |
| El tema, las animaciones y las cuentas no dependen de entornos completos | Que `initTheme` o `animateValue` revienten sin `matchMedia`; al cargar cuentas de `localStorage` se acotan id (64), etiqueta (120) y correo (200). |
| El Markdown escapa `(` y `)` y los saltos; el desplegable de importación avisa del tope de 50 | Que una URL con paréntesis rompa el enlace o que se oculten carpetas sin decirlo. |
| El fallback sin streams de `leerTextoConTope` respeta `content-length` | Que sin `getReader` se lea un cuerpo enorme cuyo tamaño ya se declaró. |
| Las creaciones de la importación comparten un tope global de 8 | Que varias carpetas hermanas multipliquen las llamadas en vuelo (8 × nº de carpetas). |
| Los redirects no se siguen (enlaces y RSS) | Que un enlace público rebote con `redirect: follow` a un router interno antes de mirar la URL final, que un enlace redirigido figure como sano, o que un feed lea y guarde titulares de la LAN. |
| Copia de ajustes con foto grande: ida y vuelta | Que el export incluya hasta 1,5 M de imagen y el import lo rechace por el tope de 1 MB; ahora el tope es 3 MB y la prueba 191 hace el viaje completo. |
| El texto de Apariencia no menciona notas ni etiquetas retiradas | Que la ayuda de Settings vuelva a prometer funciones que ya no existen. |
| Un fallo de carga de módulo deja aviso visible | Que un módulo que no carga deje la interfaz muda; el botón Sync arranca neutro («…») hasta que `ajustes.js` pinta el estado real y el reloj se actualiza al cambiar de minuto (no con un intervalo de 20 s). |
| El smoke real carga la extensión en Chrome for Testing | Que la CSP real de `extension_pages`, el service worker, el Worker de importación, los cinco módulos ligeros en idle, el popup o la consola se rompan solo al cargar la extensión de verdad (el smoke local `file://` no lo ve). Chrome estable bloquea `--load-extension` desde la 137. |
| Contraste AA de todos los temas y acentos | Que un acento claro quede ilegible sobre papel, que el texto de acento use el tono de hover o que el naranja no se lea en claro/sepia; el test 177 audita 504 combinaciones. |
| Importación grande en Web Worker con caída al hilo principal | Que un fichero de más de 512 KB congele la pestaña, que falte `worker-src 'self'` en la CSP o que el parser se duplique entre hilo y Worker. |
| El feed RSS recién añadido se refresca una sola vez en el gesto | Que haya que pulsar Refresh tras añadir, que se repita el permiso fuera del gesto o que el refresco pida también los feeds LAN. |
| Las herramientas de verificación y el paquete no se desincronizan | Que un `.js` nuevo de la raíz quede fuera de `empaquetar.ps1`, que `CHANGELOG.md` no coincida con el manifest o que falten los smokes en `verificar.ps1`. |
| Los motores se piden en cadena y se reintentan si fallan | Que `enlaces.js` cargue sin `link-check.js`, que `importacion.js`/`ayudante.js` carguen sin `bookmarks-import.js`, que un fallo deje la cadena colgada o que un `<script>` roto no se vuelva a pedir en el siguiente uso. |
| La rejilla delega sus eventos y las tarjetas no registran listeners | Que vuelvan ~9 listeners por tarjeta de marcador (900–1.200 por página), que un clic sin `target` rompa la delegación o que `M`/`Delete`/arrastrar/copiar dejen de funcionar. |
| Divisor con rAF, scroll pasivo, Pomodoro alineado y `cederHilo` | Que un arrastre programe un frame por `pointermove`, que se pierda el último tramo al soltar, que el Pomodoro repinte 4 veces por segundo o que la salud/importación encadenen `setTimeout(0)` con el retardo de 4 ms. |
| El banco sintético de `medir.js` siembra y resume el perfil grande | Que una optimización de render/búsqueda se valide solo con 2 tarjetas o que el perfil sintético no se pueda reproducir con `--sintetico N`. |
| El fondo arranca con preview sin leer la imagen completa | Que el primer pintado vuelva a leer/decodificar hasta 1,5 MB de base64, que el preview se cuele sin pasar la lista blanca o su tope, que quitar el fondo deje el preview huérfano o que la foto completa no se aplique tras `load` + dos frames. |
| Las tarjetas y filas largas usan `content-visibility: auto` | Que una carpeta de 100 marcadores o el árbol de 600 filas vuelvan a maquetar todo el contenido fuera del viewport; `contain-intrinsic-size` reserva su alto (también en densidad compacta y en las listas de enlaces/importación). |
| El árbol lateral y la rejilla delegan sin listeners por fila | Que el árbol vuelva a ~5–7 listeners por fila (miles en 600 nodos) o que la delegación pierda twisty, navegación, M/Delete o arrastre; `ampliarNivel` inserta el tramo en un `DocumentFragment`. |
| `urls.js` separado de `comun.js` | Que el service worker o el popup vuelvan a cargar `comun.js` (12,2 KB) solo para normalizar URLs, o que el SW y la página normalicen distinto y dejen de deduplicar igual. |
| El índice se precalienta y no se copia con spread | Que la primera búsqueda local pague la construcción del índice, que el precalentamiento cargue enlaces.js/link-check.js o que cada entrada del índice duplique el objeto del marcador. |
| La foto completa vive en IndexedDB y las antiguas se migran sin perder el arranque | Que la imagen completa siga ocupando la cuota de `localStorage`, que una foto antigua se borre antes de tener copia en la BD y preview, que quitar/restablecer deje la entrada huérfana o que la segunda pestaña no cargue la foto completa tras `load` + dos frames. |
| `?perf=1` perfila también `loadBookmarks` | Que el coste de 20.000 marcadores se atribuya a `init()` cuando los pasos marcan ≤1 ms y la espera está en `getTree`/`procesarArbol`/pintado. |
| `precarga-arbol.js` lanza `getTree` desde el `<head>` una sola vez | Que la precarga se ignore, que `loadBookmarks` repita `getTree` tras consumirla, que un callback pendiente se pierda, que un refresco use el árbol viejo o que el script haga algo fuera de `chrome-extension://`. |
| La caché especulativa del árbol pinta antes que `getTree` y se reemplaza por el fresco | Que el árbol cacheado se use como snapshot para operaciones que necesitan frescura, que el fresco pise una vista ya navegada, que una caché caducada/corrupta o demasiado grande se cuele, que el fresco llegue antes y se pinte igualmente el viejo, o que un fallo de la caché rompa la carga normal. |
| La caché no se reescribe si la firma no cambia y se actualiza tras eventos | Que cada pestaña nueva reescriba 3 MB en IndexedDB sin cambios, que un evento dirigido deje la caché vieja, que el refresco completo duplique la lectura de `getTree`, o que `medir.js --cache-arbol` no reproduzca la comparación sin/con caché. |
| La recompresión y el preview del fondo van al Worker; el ayudante y el zip se prueban solos | Que la subida de una foto vuelva a bloquear el hilo principal, que falte `fondo-worker.js` en el zip, que el smoke no pueda cargar el paquete descomprimido, que `probar-host.ps1` oculte un fallo del protocolo, o que `verificar.ps1` compile el ayudante fuera de una carpeta temporal o toque el registro. |
| Editar un marcador desde la tarjeta con validación, foco y Undo | Que se guarde un título vacío o una URL no permitida, que `update` reciba campos que no cambiaron, que un fallo deje el diálogo cerrado o el estado `guardando` colgado, que se pierda el foco al cambiar la URL, que Undo no restaure, o que en modo selección se abra el editor. |
| Auditoría de accesibilidad en Chrome real; alto contraste y foco tras repintado | Que vuelva un control sin nombre accesible, una referencia ARIA rota, un modal que deje salir `Tab`, un foco perdido al cerrar o al repintar, scroll horizontal al 200 %, una selección invisible en alto contraste o transiciones largas con movimiento reducido. |
| Compatibilidad con Chrome 105 auditada y probada en 105 real | Que se cuele una API, extensión de Chrome o CSS posterior a 105 sin guarda; que falte el respaldo de `scheduler.yield` (`MessageChannel`), que la app dependa de IndexedDB para arrancar, que el Worker de fondo sin `OffscreenCanvas` rompa en vez de avisar, o que el smoke de 105 use `--headless=new` (inexistente en 105). |
| Usar el Undo retira la entrada de la papelera | Que lo mismo se pueda restaurar dos veces. |
| La papelera purga a los 30 días y se vacía en dos clics | Que lo borrado viva para siempre o desaparezca con un clic accidental. |
| Soltar sobre una tarjeta reordena antes/después en su carpeta | Que ordenar exija salir al gestor nativo de Chrome. |
| La copia de ajustes se sana campo a campo al importar | Que un fichero a mano cuele un tema inexistente. |
| La copia importada reemplaza colores/búsquedas y se persiste | Que restaurar un respaldo fusione duplicados en vez de dejar el equipo como estaba. |
| La sincronización es opcional y sin bucle | Que se pida `storage` al instalar, o que aplicar lo remoto lo vuelva a subir. |
| La búsqueda local exige cada token y ordena por título | Que «doc a» no encuentre nada o que el orden sea arbitrario. |
| El resaltado no distingue acentos y conserva el texto | Que «configuracion» no marque «Configuración» o que el texto se altere. |
| El panel de atajos lista lo que los manejadores cumplen | Que los atajos existan pero no haya dónde descubrirlos. |
| El snapshot evita releer el árbol entero en cada uso | Que abrir salud o buscar cueste un `getTree` completo por vez. |
| El índice normalizado se reconstruye solo al cambiar la versión | Que cada búsqueda pague normalizar miles de títulos y URLs. |
| `onMoved` dirigido en árboles grandes, sin `getTree` | Que mover un marcador en otra ventana relea 20.000 nodos para pintar dos recuentos. |
| Guarda anti-deriva entre index.html y el arnés | Que un id nuevo exista solo en un sitio y los tests prueben un DOM que no es el real. |
| Las secciones viven en scripts clásicos separados | Que `app.js` siga creciendo como monolito sin fronteras claras entre secciones. |
| El cableado y la apertura de diálogos van por un helper común | Que cada modal reinvente foco/`Escape`/fondo con diferencias por descuido. |
| `M` sobre una carpeta la mueve desde la barra de selección | Que mover carpetas sin ratón sea imposible pese a que los marcadores sí pueden. |

| Alt+↑/↓ reordena la tarjeta enfocada y el foco la sigue | Que reordenar sea solo de ratón, y que cada salto pierda el foco. |
| La papelera cae a la raíz si el padre ya no existe | Que restaurar falle en seco pudiendo aterrizar en Bookmarks bar. |
| El instalador escribe en una ruta estable fuera del repo | Que mover la carpeta de la extensión rompa el registro del ayudante. |
| El empaquetado excluye suite y artefactos generados | Que el zip lleve tests o el manifiesto de este equipo a otra máquina. |
| El CSV neutraliza fórmulas al inicio de celda | Que un título importado ejecute una fórmula al abrir la exportación en una hoja de cálculo. |
| El motor de enlaces llega al primer uso y la búsqueda lo reclama si falta | Que buscar por operadores rompa sin el módulo cargado, o que el arranque pague su parseo. |
| Despertar sin ayudante no se consume ni rompe | Que el primer gesto antes de cargar el ayudante pierda el despertar para siempre. |
| Si un módulo diferido falla al cargar, su bootstrap no explota | Que un `<script>` fallido deje un ReferenceError sin dueño en vez de un no-op. |
| Los módulos llegan al primer uso (Ctrl+K, botones, borrado) | Que un módulo diferido se use antes de cargar y rompa con ReferenceError, o que su oyente bootstrap duplique la acción. |
| El motor de enlaces vive en el núcleo, no diferido | Que arrancar la pestaña falle por pedir el árbol antes de cargar la importación. |
| El anfitrión puede más que la página del vídeo | Que un `watch?v=` borrado siga apareciendo como "sano" porque la página da 200. |
| Sin id concreto no hay punto de verificación | Que el 404 de un canal o una lista de reproducción borre algo que está bien. |
| Los enlaces del árbol salen con su `id` y su ruta | Que un problema no se pudiera borrar: sin id no hay `bookmarks.remove`. |
| Severidad honesta (403, 5xx, `http:` caído) | Que se borre un marcador por un sitio que solo filtró al robot. |
| La unidad de la cola es la URL distinta | Que la misma URL en diez carpetas se pida diez veces. |
| Agrupar con el mismo orden siempre | Que la lista cambie de sitio sola entre dos pasadas. |
| `fetch` sin cabeceras propias | Que un `User-Agent` "de navegador" dispare el preflight CORS y todos los sitios digan 403. |
| El cuerpo sólo si el `content-type` es de página | Que un vídeo de 800 MB se baje a la memoria de la pestaña nueva. |
| `AbortController` sólo cuando hay temporizador | Que una petición colgada se coma la pasada entera, o que se corte antes de tiempo. |
| Flujo completo con la interfaz de la página | Que el botón siga siendo "comprobar" cuando ya hay problemas que repasar. |
| La copia guardada vuelve con su fecha | Que una lista de hace 3 días se enseñe como "just now". |
| `idsDeMarcadoresVivos()` va sin tope | Que el marcador 3001 pareciera borrado y su problema desapareciera de la lista. |
| Un marcador que ya no está, se avisa | Que se anuncie un éxito de borrado sobre un marcador que ya no existía. |
| Sin permiso de red no se pide nada | Que salgan peticiones a los sitios sin que Chrome lo haya autorizado. |
| Parar la pasada a mitad | Que el aviso contara lo que quedaba por comprobar, en vez de lo comprobado. |
| Cuatro zonas de columna con mínimo y reparto proporcional | Que el árbol de carpetas vuelva a quedarse sin alto en cuanto crezcan las otras secciones. |
| Arrastrar el divisor respeta el mínimo | Que una zona desaparezca al arrastrar el divisor de más. |
| El reparto guardado son pesos, no píxeles | Que al reabrir la pestaña (u otra pantalla) la columna salga sin reparto o con huecos. |
| Una copia de `sidebarPaneles` rota cae a fábrica | Que una entrada corrupta deje la columna sin ninguna zona visible. |
| Una dirección de casa que no contesta es `red-privada` (aviso) | Que se invite a borrar un marcador que funciona porque el router estaba apagado. |
| El anfitrión de verificación pide la URL canónica | Que el `utm_source` o el token de sesión de un marcador viajen a Vimeo, SoundCloud o TikTok. |
| `tituloDePagina` busca en línea y con ventana | Que un cuerpo de 200 000 caracteres con `<title` sueltos bloquee la pestaña (trabajo cuadrático). |
| Los detalles van recortados a 200 caracteres | Que un rebote kilométrico o un error largo de Chrome llenen la copia de `localStorage`. |
| `sanearProblemasGuardados` antes de usar la copia | Que una entrada corrupta acabe siendo el id que `bookmarks.remove` intenta borrar. |
| `refrescoDeProgreso` cuenta `llamadas` y `pintados` | Que la pasada repinte 3 000 veces y la pestaña deje de responder. |
| Marcar una casilla deja los mismos nodos en pantalla | Que cada clic reconstruya 3 000 filas y el foco caiga al `body`. |
| Borrar 20 sale en tandas y respeta el orden | Que borrar resultados fuera una espera por marcador, y que el aviso contara mal. |
| El alto útil de la columna se mide una vez por arrastre | Que cada `pointermove` obligue al navegador a reorganizar la columna. |
| Coherencia hoja ↔ listas de la apariencia | Que un preset o un tema de la lista no tenga bloque en `styles.css` y el botón enseñe un cuadro vacío. |
| Los acentos, después de los bloques de tema | Que el acento elegido no pueda con el `--accent-primary` del tema y el panel siga en azul. |
| El par oscuro de cada acento en `light` y `sepia` | Que un adorno elegante sobre fondo claro deje el texto sin contraste. |
| Las muestras con sus tokens locales | Que las seis muestras de tema se pinten todas con el color del tema activo. |
| El interruptor rápido cambia de modo, no de tema | Que volver de Sepia a oscuro se coma el Slate o el Pitch que se estaba usando. |
| El fondo se aplica antes del primer pintado | El latigazo del color plano y la foto entrando a destiempo en cada pestaña. |
| `themeWallpaperImage` se sanea al recuperarla | Que lo escrito a mano en `localStorage` se cuele en el CSS de la pestaña nueva. |
| La lista blanca de la imagen de fondo | Que un PNG con mayúsculas en base64 se descarte, o que un SVG con `<script>`, un `data:text/html` o un payload que cierra el `url("…")` acaben en la hoja. |
| El tope de largo de la `data:` URL | Que una foto kilométrica se trague el cupo de `localStorage` y la pestaña tarde en abrir. |
| El mando de intensidad, en enteros y en centésimas | Que el velo guardado salga con colas de coma flotante y el CSS no cuadre con lo probado. |
| El valor propio del velo cuando la tecla no está escrita | Que `Number(null) === 0` colara el velo en el mínimo del rango: la foto se veía sin capa de legibilidad y el texto del panel quedaba ilegible. |
| El panel de apariencia con teclado | Que `Escape` deje el foco en un elemento oculto o que no haya forma de cerrarlo. |
| Quitar y restablecer: sin fondo ni imagen montados | Que apagar el fondo deje la `data:` URL y el atributo puestos. |
| Sin `theme-init.js`, dos temas y aviso claro | Que los controles ofrezcan opciones que no existen en la hoja. |

Para añadir un caso, copia el patrón de cualquiera de los bloques numerados del
archivo: `cargar()` monta un sandbox limpio y `leer(ctx, 'expresión')` evalúa
en él.
