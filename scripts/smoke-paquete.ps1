#Requires -Version 5.1
<#
    Smoke de instalación desde el paquete: descomprime el zip en una carpeta
    temporal, carga esa copia con --load-extension y ejecuta el mismo smoke
    real (scripts/smoke-extension.js --dir). Sirve para detectar ficheros que
    falten en el zip aunque la carpeta fuente funcione.

    Sin -Zip genera un paquete temporal con scripts/empaquetar.ps1 (no toca
    dist/); con -Zip prueba un zip concreto (por ejemplo el de dist/).

    Uso:
        powershell -ExecutionPolicy Bypass -File .\scripts\smoke-paquete.ps1
        powershell -ExecutionPolicy Bypass -File .\scripts\smoke-paquete.ps1 -Zip .\dist\bookmarks-dashboard-v1.57.0.zip
        ... -Chrome <exe> -Headful    # p. ej. Chromium 105 (sin headless nuevo)

    Salida: 0 si todo pasa; 1 si falla el empaquetado o el smoke; 2 si no hay
    Chrome for Testing (lo devuelve smoke-extension.js).
#>
[CmdletBinding()]
param(
    [string]$Zip = '',
    [string]$Chrome = '',
    [switch]$Headful,
    [switch]$Conservar
)

$ErrorActionPreference = 'Stop'
$Raiz = Split-Path -Parent $PSScriptRoot
$temporal = Join-Path $env:TEMP ('bd-smoke-paquete-' + [guid]::NewGuid().ToString('N'))
$destino = Join-Path $temporal 'extension'
$zipTemporal = Join-Path $temporal 'paquete.zip'
$codigo = 1

try {
    New-Item -ItemType Directory -Path $temporal -Force | Out-Null

    $zipUsado = $Zip
    if ([string]::IsNullOrWhiteSpace($zipUsado)) {
        & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Raiz 'scripts\empaquetar.ps1') -Salida $zipTemporal
        if ($LASTEXITCODE -ne 0) {
            Write-Host ("SMOKE PAQUETE: falló el empaquetado (código " + $LASTEXITCODE + ")")
            exit 1
        }
        $zipUsado = $zipTemporal
    } else {
        $zipUsado = (Resolve-Path -LiteralPath $zipUsado -ErrorAction Stop).Path
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($zipUsado, $destino)

    if (-not (Test-Path -LiteralPath (Join-Path $destino 'manifest.json'))) {
        Write-Host 'SMOKE PAQUETE: el zip no contiene manifest.json en la raíz'
        exit 1
    }

    $manifest = Get-Content -LiteralPath (Join-Path $destino 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    Write-Host ("Smoke del paquete v" + $manifest.version + ": " + $zipUsado)

    $argumentos = @((Join-Path $Raiz 'scripts\smoke-extension.js'), '--dir', $destino)
    if (-not [string]::IsNullOrWhiteSpace($Chrome)) {
        $argumentos += @('--chrome', $Chrome)
    }
    if ($Headful) {
        $argumentos += '--headful'
    }
    & node @argumentos
    $codigo = $LASTEXITCODE

    if ($codigo -eq 0) {
        Write-Host 'SMOKE PAQUETE: OK'
    } else {
        Write-Host ("SMOKE PAQUETE: FALLO (código " + $codigo + ")")
    }
} catch {
    Write-Host ("SMOKE PAQUETE: FALLO (" + $_.Exception.Message + ")")
    $codigo = 1
} finally {
    if ($Conservar) {
        Write-Host ("Carpeta conservada: " + $temporal)
    } else {
        Remove-Item -LiteralPath $temporal -Recurse -Force -ErrorAction SilentlyContinue
    }
}

exit $codigo
