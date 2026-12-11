#Requires -Version 5.1
<#
    Desinstala el ayudante nativo de "Bookmarks Dashboard".

    Quita las claves de registro (HKCU) y el manifiesto. El .exe se queda en
    bin/ salvo que pases -RemoveFiles, para poder reinstalar sin recompilar.
#>
[CmdletBinding()]
param(
    [switch]$RemoveFiles
)

$ErrorActionPreference = 'Stop'

$HostName = 'com.auga.bookmarks_detector'
$Raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$Manifiesto = Join-Path $Raiz 'host-manifest.json'
$CarpetaBin = Join-Path $Raiz 'bin'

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

if ($RemoveFiles -and (Test-Path $CarpetaBin)) {
    Remove-Item -Path $CarpetaBin -Recurse -Force
    Write-Host "  quitado: $CarpetaBin"
}

Write-Host ''
Write-Host '  Listo. Recarga la extensión y usa los dos botones manuales.'
Write-Host ''
