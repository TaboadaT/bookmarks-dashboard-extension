#Requires -Version 5.1
<#
    Descarga Chrome for Testing (última Stable, Windows x64) en
    %LOCALAPPDATA%\chrome-for-testing.

    Solo se usa para el smoke real (scripts/smoke-extension.js): Chrome estable
    bloquea --load-extension desde la versión 137, así que la extensión no se
    puede cargar sin empaquetar en él. No forma parte de la extensión ni del
    paquete distribuido.

    Uso:
        powershell -ExecutionPolicy Bypass -File .\scripts\instalar-chrome-for-testing.ps1
#>
[CmdletBinding()]
param(
    [string]$Destino = ''
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($Destino)) {
    $baseLocal = $env:LOCALAPPDATA
    if ([string]::IsNullOrWhiteSpace($baseLocal)) {
        $baseLocal = Join-Path $HOME 'AppData\Local'
    }
    $Destino = Join-Path $baseLocal 'chrome-for-testing'
}

$api = 'https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json'
$json = (Invoke-WebRequest -Uri $api -UseBasicParsing -TimeoutSec 30).Content | ConvertFrom-Json
$stable = $json.channels.Stable
$descarga = $stable.downloads.chrome | Where-Object { $_.platform -eq 'win64' } | Select-Object -First 1
if (-not $descarga -or [string]::IsNullOrWhiteSpace($descarga.url)) {
    throw 'No se encontró la descarga win64 de Chrome for Testing.'
}

New-Item -ItemType Directory -Force -Path $Destino | Out-Null
$zip = Join-Path $Destino 'chrome-win64.zip'
Write-Host "Descargando Chrome for Testing $($stable.version)…"
$curl = Get-Command curl.exe -ErrorAction SilentlyContinue
if ($curl) {
    & $curl.Source -L --fail --silent --show-error --retry 3 -o $zip $descarga.url
    if ($LASTEXITCODE -ne 0) { throw "curl.exe falló al descargar ($LASTEXITCODE)." }
} else {
    Invoke-WebRequest -Uri $descarga.url -OutFile $zip -UseBasicParsing -TimeoutSec 900
}
Expand-Archive -Path $zip -DestinationPath $Destino -Force
Remove-Item -Force $zip

$exe = Join-Path $Destino 'chrome-win64\chrome.exe'
if (-not (Test-Path $exe)) { throw "No se encontró $exe tras descomprimir." }
Write-Host "Chrome for Testing listo: $exe"
