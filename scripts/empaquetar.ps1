#Requires -Version 5.1
<#
    Empaqueta la extensión en un zip limpio para distribuirla.

    Incluye solo lo que Chrome necesita para cargar la extensión (manifest,
    HTML/CSS/JS e iconos) más el código fuente del ayudante nativo
    (BookmarksHost.cs + install/uninstall/probar-host.ps1 y su README), para
    poder instalarlo en otra máquina. Quedan fuera, a propósito:

      - test/ (la suite no va en el paquete)
      - native-host/bin/ y native-host/host-manifest.json (generados por
        install.ps1 en cada equipo: rutas absolutas e ID de la extensión)
      - .git/ y cualquier carpeta temporal

    Uso:
        powershell -ExecutionPolicy Bypass -File .\scripts\empaquetar.ps1
        powershell -ExecutionPolicy Bypass -File .\scripts\empaquetar.ps1 -Salida C:\ruta\paquete.zip

    Sin -Salida escribe en dist\bookmarks-dashboard-v<VERSION>.zip, con la
    versión leída del manifest.json.
#>
[CmdletBinding()]
param(
    [string]$Salida = ''
)

$ErrorActionPreference = 'Stop'

$Raiz = Split-Path -Parent $PSScriptRoot

if ([string]::IsNullOrWhiteSpace($Salida)) {
    $manifiesto = Get-Content -Path (Join-Path $Raiz 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $carpetaDist = Join-Path $Raiz 'dist'
    if (-not (Test-Path $carpetaDist)) {
        New-Item -ItemType Directory -Path $carpetaDist | Out-Null
    }
    $Salida = Join-Path $carpetaDist ("bookmarks-dashboard-v" + $manifiesto.version + ".zip")
}

$stage = Join-Path $env:TEMP ("bookmarks-dashboard-pkg-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null

try {
    $archivos = @(
        'manifest.json', 'index.html', 'styles.css', 'background.js',
        'theme-init.js', 'precarga-arbol.js', 'urls.js', 'comun.js', 'bookmarks-import.js', 'link-check.js', 'deshacer.js',
        'utilidades.js', 'herramientas.js', 'tema.js', 'apariencia.js', 'cuentas.js',
        'papelera.js', 'ayudante.js', 'ajustes.js', 'salud.js',
        'paleta.js', 'importacion.js', 'importacion-worker.js', 'enlaces.js', 'extensiones.js',
        'enfoque.js', 'captura.js', 'fondo-worker.js',
        'app.js', 'README.md',
        'popup.html', 'popup.css', 'popup.js'
    )
    foreach ($nombre in $archivos) {
        Copy-Item -LiteralPath (Join-Path $Raiz $nombre) -Destination $stage
    }

    Copy-Item -LiteralPath (Join-Path $Raiz 'icons') -Destination $stage -Recurse

    $destinoNativo = Join-Path $stage 'native-host'
    New-Item -ItemType Directory -Path $destinoNativo | Out-Null
    foreach ($nombre in @('BookmarksHost.cs', 'install.ps1', 'uninstall.ps1', 'probar-host.ps1', 'README.md')) {
        Copy-Item -LiteralPath (Join-Path $Raiz ('native-host\' + $nombre)) -Destination $destinoNativo
    }

    if (Test-Path $Salida) {
        Remove-Item -LiteralPath $Salida -Force
    }
    $padreSalida = Split-Path -Parent $Salida
    if ($padreSalida -and -not (Test-Path $padreSalida)) {
        New-Item -ItemType Directory -Path $padreSalida | Out-Null
    }
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $Salida

    $kb = [math]::Round((Get-Item -LiteralPath $Salida).Length / 1KB, 1)
    Write-Host "Paquete: $Salida ($kb KB)"
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}
