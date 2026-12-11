# Ayudante nativo (opcional)

Este programa convierte la detección de navegadores en un proceso
**automático**: lee los ficheros de marcadores de todos los navegadores
instalados y los entrega a la extensión por *native messaging*, sin que el
usuario tenga que buscar ninguna carpeta. Sin él no hay detección automática
posible (una extensión no puede leer el disco), y la sección enseña esta
instalación única en vez de abrir un selector de carpetas.

Es **opcional** en el sentido de que la extensión funciona sin él (queda
**Import a file…** para ficheros exportados), pero es lo que hace que la
detección sea automática.

## Qué hace y qué no hace

- **Hace**: mira las rutas habituales de Chrome, Edge, Brave, Opera, Vivaldi,
  Yandex, Chromium, Helium, Firefox, Waterfox y LibreWolf (estable, Beta,
  Dev y Canary), y devuelve el `Bookmarks` de cada perfil y la copia más
  reciente de Firefox (`.jsonlz4`).
- **No hace**: no escribe nada, no borra nada, no lanza otros programas y no
  acepta rutas del exterior. Sólo responde a `ping` y `detect`, y busca en su
  propia lista fija de carpetas del usuario actual.
- **No hace falta ser administrador**: se registra en `HKCU`.

## Instalación (Windows)

Requisitos: Windows 10/11 y .NET Framework 4.8 (viene de serie). **No** hace
falta instalar el SDK de .NET, ni Node, ni compilar a mano: el script usa el
`csc.exe` que ya está en `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\`.

1. Abre `chrome://extensions`, activa **Developer mode** y mira el **ID** de
   "Bookmarks Dashboard" (32 letras de la `a` a la `p`).
2. En la carpeta de la extensión:

```powershell
powershell -ExecutionPolicy Bypass -File .\native-host\install.ps1
```

El script compila el `.exe`, **descubre el ID solo** leyendo las Preferencias
de Chrome/Edge y registra el host. Si no lo encuentra, pásalo a mano:

```powershell
powershell -ExecutionPolicy Bypass -File .\native-host\install.ps1 -ExtensionId TU_ID
```

3. **Recarga la extensión** en `chrome://extensions` (hace falta porque el
   manifest añade el permiso `nativeMessaging`).
4. Abre una pestaña nueva: la sección **Other Browsers** debe decir
   **Helper active**.

Si Chrome no ve el host, comprueba la clave de registro y que el manifiesto
apunta al `.exe`:

```powershell
Get-ItemProperty 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.auga.bookmarks_detector'
Get-Content .\native-host\host-manifest.json
```

## Qué escribe la instalación

| Elemento | Dónde |
| --- | --- |
| Ejecutable | `native-host\bin\BookmarksHost.exe` |
| Manifiesto del host | `native-host\host-manifest.json` |
| Registro (HKCU) | `Software\Google\Chrome\NativeMessagingHosts\com.auga.bookmarks_detector` y las claves equivalentes de Edge, Chromium, Brave, Vivaldi y Opera |

## Desinstalar

```powershell
powershell -ExecutionPolicy Bypass -File .\native-host\uninstall.ps1
```

Con `-RemoveFiles` borra también `bin\`.

## Probarlo sin Chrome

`probar-host.ps1` habla el protocolo directamente con el ejecutable y resume
lo que devuelve (navegadores, perfiles, tamaño y número de trozos):

```powershell
powershell -ExecutionPolicy Bypass -File .\native-host\probar-host.ps1
```

## Protocolo

Mensajes con el formato estándar de Chrome: 4 bytes little-endian con el
tamaño + JSON UTF-8.

Petición:

```json
{ "cmd": "ping" }
{ "cmd": "detect" }
```

Respuestas de `detect` (en este orden):

```json
{ "evento": "inicio", "version": "1.0.0", "plataforma": "win32" }
{ "evento": "fuente", "id": "...", "navegador": "Google Chrome",
  "clave": "chrome", "perfil": "Default", "ruta": "C:\\...\\Bookmarks",
  "archivo": "Bookmarks", "formato": "chromium", "bytes": 12345, "total": 2 }
{ "evento": "trozo", "id": "...", "n": 0, "base64": "..." }
{ "evento": "aviso", "navegador": "Firefox", "perfil": "...", "mensaje": "..." }
{ "evento": "fin", "fuentes": 3, "avisos": 0, "buscados": [ ... ] }
```

Los ficheros van en **trozos** de 384 KB de base64 porque Chrome limita a
1 MB cada mensaje del host. La extensión los vuelve a montar y los parsea con
el mismo código que un fichero arrastrado a mano.

## Límites

- Sólo lee el perfil del **usuario actual** (no otras cuentas de Windows).
- `places.sqlite` de Firefox no se lee: se usa la copia más reciente de
  `bookmarkbackups`, o se avisa de que hay que exportar a HTML.
- Ficheros de más de 48 MB se rechazan con un aviso (se pueden importar a
  mano).
- En macOS y Linux el host también compila y funciona (mismas rutas
  habituales), pero el instalador registra las claves de Windows; en esos
  sistemas hay que colocar el manifiesto a mano en la carpeta de *native
  messaging host* del navegador.
