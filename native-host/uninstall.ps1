#Requires -Version 5.1
<#
    Desinstala el ayudante nativo de "Bookmarks Dashboard".

    Quita las claves de registro (HKCU) y el manifiesto. El .exe se queda en
    bin/ salvo que pases -RemoveFiles, para poder reinstalar sin recompilar.
#>
[CmdletBinding()]
param(
    [string]$Destino = '',
    [switch]$RemoveFiles
)

$ErrorActionPreference = 'Stop'

$HostName = 'com.auga.bookmarks_detector'
$Raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
if ([string]::IsNullOrWhiteSpace($Destino)) {
    $baseLocal = $env:LOCALAPPDATA
    if ([string]::IsNullOrWhiteSpace($baseLocal)) {
        $baseLocal = Join-Path $HOME 'AppData\Local'
    }
    $Destino = Join-Path $baseLocal 'BookmarksDashboardHelper'
}
$Manifiesto = Join-Path $Destino 'host-manifest.json'
$ManifiestoLegado = Join-Path $Raiz 'host-manifest.json'
$CarpetaBin = Join-Path $Destino

$navegadores = @(
    'Software\Google\Chrome\NativeMessagingHosts',
    'Software\Microsoft\Edge\NativeMessagingHosts',
    'Software\Chromium\NativeMessagingHosts',
    'Software\BraveSoftware\Brave-Browser\NativeMessagingHosts',
    'Software\Vivaldi\NativeMessagingHosts',
    'Software\Opera Software\NativeMessagingHosts'
)

Write-Host ''
Write-Host '  Bookmarks Dashboard - desinstalar ayudante'
Write-Host '  ------------------------------------------'

foreach ($n in $navegadores) {
    $clave = "HKCU:\$n\$HostName"
    if (Test-Path $clave) {
        Remove-Item -Path $clave -Recurse -Force
        Write-Host "  quitado: $clave"
    }
}

if (Test-Path $Manifiesto) {
    Remove-Item -Path $Manifiesto -Force
    Write-Host "  quitado: $Manifiesto"
}

# Manifiesto legado junto al .cs (instalaciones anteriores a la ruta estable).
if ((Test-Path $ManifiestoLegado) -and ($ManifiestoLegado -ne $Manifiesto)) {
    Remove-Item -Path $ManifiestoLegado -Force
    Write-Host "  quitado: $ManifiestoLegado"
}

if ($RemoveFiles -and (Test-Path $CarpetaBin)) {
    Remove-Item -Path $CarpetaBin -Recurse -Force
    Write-Host "  quitado: $CarpetaBin"
}

$CarpetaBinLegada = Join-Path $Raiz 'bin'
if ($RemoveFiles -and (Test-Path $CarpetaBinLegada)) {
    Remove-Item -Path $CarpetaBinLegada -Recurse -Force
    Write-Host "  quitado: $CarpetaBinLegada"
}

Write-Host ''
Write-Host '  Listo. Recarga la extensión: sin ayudante, importar un fichero sigue funcionando.'
Write-Host ''
