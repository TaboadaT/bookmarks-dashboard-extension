#Requires -Version 5.1
<#
    Instala el ayudante nativo de "Bookmarks Dashboard".

    Qué hace, en orden:
      1. Compila BookmarksHost.cs con el csc.exe que ya trae Windows
         (no hay que instalar .NET SDK, ni Node, ni nada).
      2. Descubre el ID de la extensión leyendo las Preferencias de Chrome/Edge
         (o usa el que le pases con -ExtensionId).
      3. Escribe host-manifest.json apuntando al .exe.
      4. Registra el host en HKCU para Chrome, Edge, Chromium, Brave, Vivaldi
         y Opera. No hace falta ser administrador.

    Uso:
        powershell -ExecutionPolicy Bypass -File .\native-host\install.ps1
        powershell -ExecutionPolicy Bypass -File .\native-host\install.ps1 -ExtensionId abcdefghijklmnopabcdefghijklmnop

    Después: recarga la extensión en chrome://extensions y abre una pestaña
    nueva: la detección de navegadores es automática.
#>
[CmdletBinding()]
param(
    [string]$ExtensionId = '',
    [string]$ExtensionPath = '',
    [string]$Destino = '',
    [switch]$NoBuild,
    [switch]$NoRegistry
)

$ErrorActionPreference = 'Stop'

$HostName = 'com.auga.bookmarks_detector'
$Raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$Origen = Join-Path $Raiz 'BookmarksHost.cs'

# Destino estable fuera del repo: mover o renombrar la carpeta de la extensión
# ya no rompe el registro (el .exe y el manifiesto viven aquí, no en bin/).
# -Destino lo sobreescribe (lo usa la prueba automática con una carpeta tmp).
if ([string]::IsNullOrWhiteSpace($Destino)) {
    $baseLocal = $env:LOCALAPPDATA
    if ([string]::IsNullOrWhiteSpace($baseLocal)) {
        $baseLocal = Join-Path $HOME 'AppData\Local'
    }
    $Destino = Join-Path $baseLocal 'BookmarksDashboardHelper'
}
$Ejecutable = Join-Path $Destino 'BookmarksHost.exe'
$Manifiesto = Join-Path $Destino 'host-manifest.json'

function Escribir([string]$Texto) { Write-Host $Texto }

function Buscar-Csc {
    $candidatos = @(
        (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
        (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
    )
    foreach ($c in $candidatos) {
        if (Test-Path $c) { return $c }
    }
    return $null
}

function Compilar {
    # Con -NoBuild NO se compila: se usa el ejecutable que ya haya. Antes esta
    # condición sólo esquivaba la comprobación de fecha y el script compilaba
    # igual, así que el interruptor no servía para nada.
    if ($NoBuild) {
        if (-not (Test-Path $Ejecutable)) {
            throw "Con -NoBuild hace falta que ya exista $Ejecutable."
        }
        Escribir "  no se compila (-NoBuild): $Ejecutable"
        return
    }

    if (-not (Test-Path $Origen)) {
        throw "No encuentro BookmarksHost.cs en $Raiz"
    }

    if (-not (Test-Path $Destino)) {
        New-Item -ItemType Directory -Path $Destino | Out-Null
    }

    $recompilar = $true
    if (Test-Path $Ejecutable) {
        $recompilar = (Get-Item $Origen).LastWriteTime -gt (Get-Item $Ejecutable).LastWriteTime
    }

    if (-not $recompilar) {
        Escribir "  ejecutable ya al día: $Ejecutable"
        return
    }

    $csc = Buscar-Csc
    if (-not $csc) {
        throw @"
No encuentro csc.exe (.NET Framework 4). Instala ".NET Framework 4.8" desde
https://dotnet.microsoft.com/download/dotnet-framework y vuelve a ejecutar este script.
"@
    }

    Escribir "  compilando con $csc"
    $salida = & $csc /nologo /target:exe /platform:anycpu /optimize+ `
        "/out:$Ejecutable" /reference:System.Web.Extensions.dll "$Origen" 2>&1

    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $Ejecutable)) {
        throw ("La compilación falló:`n" + ($salida -join "`n"))
    }

    Escribir "  ejecutable: $Ejecutable"
}

function Normalizar-Ruta([string]$Ruta) {
    if ([string]::IsNullOrWhiteSpace($Ruta)) { return '' }
    try {
        return [System.IO.Path]::GetFullPath($Ruta).TrimEnd('\', '/')
    } catch {
        return $Ruta.TrimEnd('\', '/')
    }
}

<#
    Busca el ID de la extensión en las Preferencias de los navegadores.

    Es más fiable que calcularlo: Chrome guarda en "extensions.settings" una
    entrada por extensión con su "path", y la clave es justo el ID que hay que
    poner en "allowed_origins".
#>
function Descubrir-ExtensionId([string]$RutaExtension) {
    $objetivo = Normalizar-Ruta $RutaExtension

    $bases = @(
        (Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data'),
        (Join-Path $env:LOCALAPPDATA 'BraveSoftware\Brave-Browser\User Data'),
        (Join-Path $env:LOCALAPPDATA 'Vivaldi\User Data'),
        (Join-Path $env:LOCALAPPDATA 'Chromium\User Data')
    )

    foreach ($base in $bases) {
        if (-not (Test-Path $base)) { continue }

        $perfiles = @(Get-ChildItem -Path $base -Directory -ErrorAction SilentlyContinue)
        foreach ($perfil in $perfiles) {
            foreach ($nombre in @('Preferences', 'Secure Preferences')) {
                $fichero = Join-Path $perfil.FullName $nombre
                if (-not (Test-Path $fichero)) { continue }

                try {
                    $json = Get-Content -Path $fichero -Raw -Encoding UTF8 | ConvertFrom-Json
                } catch {
                    continue
                }

                if (-not $json.extensions -or -not $json.extensions.settings) { continue }

                foreach ($prop in $json.extensions.settings.PSObject.Properties) {
                    $ruta = $prop.Value.path
                    if ([string]::IsNullOrWhiteSpace($ruta)) { continue }
                    if ((Normalizar-Ruta $ruta) -ieq $objetivo) {
                        return $prop.Name
                    }
                }
            }
        }
    }

    return ''
}

function Registrar([string]$Navegador) {
    $clave = "HKCU:\$Navegador\$HostName"
    if (-not (Test-Path $clave)) {
        New-Item -Path $clave -Force | Out-Null
    }
    Set-ItemProperty -Path $clave -Name '(default)' -Value $Manifiesto
    return $clave
}

Escribir ''
Escribir '  Bookmarks Dashboard - ayudante nativo'
Escribir '  --------------------------------------'

# 1) Compilar
Compilar

# 2) ID de la extensión
if ([string]::IsNullOrWhiteSpace($ExtensionId)) {
    if ([string]::IsNullOrWhiteSpace($ExtensionPath)) {
        $ExtensionPath = Split-Path -Parent $Raiz
    }
    if (Test-Path $ExtensionPath) {
        $ExtensionPath = (Resolve-Path $ExtensionPath).Path
        Escribir "  buscando el ID de la extensión en $ExtensionPath"
        $ExtensionId = Descubrir-ExtensionId $ExtensionPath
    }
}

if ([string]::IsNullOrWhiteSpace($ExtensionId)) {
    if ($NoRegistry) {
        // Sin registro sólo se compila y se escribe el manifiesto: sirve para
        // validar el ayudante sin depender del ID real.
        $ExtensionId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
        Write-Warning 'Sin -ExtensionId y con -NoRegistry: se usa un ID de ejemplo.'
    } else {
        throw @"
No pude descubrir el ID de la extensión.

Abre chrome://extensions, activa "Developer mode" y copia el ID de
"Bookmarks Dashboard" (32 letras de la a a la p). Después:

    powershell -ExecutionPolicy Bypass -File "$($MyInvocation.MyCommand.Path)" -ExtensionId TU_ID

También puedes pasar la carpeta de la extensión:

    ... -ExtensionPath "C:\ruta\a\bookmarks-dashboard-extension"
"@
    }
}

$ExtensionId = $ExtensionId.Trim()
if ($ExtensionId -notmatch '^[a-p]{32}$') {
    throw "Ese ID no es válido: '$ExtensionId'. Debe tener 32 letras entre la 'a' y la 'p'."
}

Escribir "  extensión: $ExtensionId"

# 3) Manifiesto del host (UTF-8 SIN BOM: Chrome no acepta el BOM en este JSON)
$datosManifiesto = [ordered]@{
    name            = $HostName
    description     = 'Read-only bookmark detection for the Bookmarks Dashboard extension.'
    path            = $Ejecutable
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
$texto = $datosManifiesto | ConvertTo-Json -Depth 5
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($Manifiesto, $texto, $utf8)
Escribir "  manifiesto: $Manifiesto"

# 4) Registro (HKCU: no hace falta administrador)
$claves = @()
if (-not $NoRegistry) {
    $navegadores = @(
        'Software\Google\Chrome\NativeMessagingHosts',
        'Software\Microsoft\Edge\NativeMessagingHosts',
        'Software\Chromium\NativeMessagingHosts',
        'Software\BraveSoftware\Brave-Browser\NativeMessagingHosts',
        'Software\Vivaldi\NativeMessagingHosts',
        'Software\Opera Software\NativeMessagingHosts'
    )

    foreach ($n in $navegadores) {
        try {
            $claves += (Registrar $n)
        } catch {
            Write-Warning "No pude registrar en $n : $($_.Exception.Message)"
        }
    }
}

Escribir ''
Escribir '  Listo.'
Escribir ''
if ($claves.Count -gt 0) {
    Escribir '  Registrado para:'
    foreach ($c in $claves) { Escribir "    $c" }
    Escribir ''
}
Escribir '  Siguiente paso:'
Escribir '    1. Abre chrome://extensions'
Escribir '    2. Recarga "Bookmarks Dashboard" (hace falta por el permiso nuevo)'
Escribir '    3. Abre una pestaña nueva: los navegadores se detectan solos al acercarte
       a la sección "Other Browsers" (o pulsa "Find browsers on this computer").'
Escribir ''
Escribir '  Para desinstalarlo:'
Escribir "    powershell -ExecutionPolicy Bypass -File `"$(Join-Path $Raiz 'uninstall.ps1')`""
Escribir ''
