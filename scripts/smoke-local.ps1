#Requires -Version 5.1
<#
    Smoke local de la extensión sin cargarla como extensión: abre index.html
    como file:// en Chrome headless y comprueba que la página pinta, que el
    reloj/Pomodoro/salud arrancan y que la consola solo tiene el aviso esperado
    del modo demo (chrome.bookmarks no disponible).

    Para el smoke con la extensión cargada de verdad:
    scripts/smoke-extension.js (requiere Chrome for Testing; ver
    scripts/instalar-chrome-for-testing.ps1).

    Salida: 0 si todo pasa; 1 si algún check falla; 2 si no hay Chrome.
#>
$ErrorActionPreference = 'Continue'
$raiz = Split-Path -Parent $PSScriptRoot
$perfil = Join-Path $env:TEMP ('bd-smoke-' + [guid]::NewGuid().ToString('N'))
$salidaDom = Join-Path $env:TEMP 'bd-smoke3-dom.html'
$salidaErr = Join-Path $env:TEMP 'bd-smoke3-err.txt'
$url = 'file:///' + ((Join-Path $raiz 'index.html') -replace '\\', '/')

$candidatos = @(
    'C:\Program Files\Google\Chrome\Application\chrome.exe',
    'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'chrome-for-testing\chrome-win64\chrome.exe')
)
$exe = $candidatos | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $exe) {
    Write-Host "SMOKE LOCAL: no se encontró Chrome."
    exit 2
}

$args = @('--headless=new', '--disable-gpu', '--hide-scrollbars', "--user-data-dir=$perfil", '--virtual-time-budget=15000', '--enable-logging=stderr', '--v=0', '--dump-dom', $url)
$p = Start-Process -FilePath $exe -ArgumentList $args -NoNewWindow -Wait -PassThru -RedirectStandardOutput $salidaDom -RedirectStandardError $salidaErr
$dom = Get-Content $salidaDom -Raw -ErrorAction SilentlyContinue
if (-not $dom) { $dom = '' }
$err = Get-Content $salidaErr -ErrorAction SilentlyContinue

$fallos = 0
function Comprobar([bool]$cond, [string]$msg) {
    if ($cond) { Write-Host "  OK   $msg" }
    else { Write-Host "  FALLO $msg"; $script:fallos++ }
}

Write-Host "Chrome: $exe"
Comprobar ($p.ExitCode -eq 0) "el proceso termina con código 0 (fue $($p.ExitCode))"
Comprobar ($dom.Length -gt 20000) "la página pinta un DOM completo ($($dom.Length) chars)"
Comprobar ($dom -match 'class="folder-card') "se pintan tarjetas de carpeta"
if ($dom -match 'id="reloj-hora"[^>]*>([^<]*)<') {
    $reloj = $Matches[1]
    Comprobar ($reloj -match '^\d{2}:\d{2}$') "el reloj arranca ($reloj)"
} else { Comprobar $false "el reloj arranca (no se encontró #reloj-hora)" }
if ($dom -match 'id="pomodoro-tiempo"[^>]*>([^<]*)<') {
    $pomo = $Matches[1]
    Comprobar ($pomo -match '^\d{2}:\d{2}$') "el Pomodoro arranca ($pomo)"
} else { Comprobar $false "el Pomodoro arranca (no se encontró #pomodoro-tiempo)" }
Comprobar ($dom.Contains('salud-limpieza')) "Salud se inicializa en modo demo"

$consola = @($err | Select-String -Pattern 'CONSOLE|Uncaught|SyntaxError|ReferenceError|TypeError|Failed to load')
$permitido = 'chrome\.bookmarks no disponible: mostrando datos de ejemplo'
$inesperadas = @($consola | Where-Object { $_.Line -notmatch $permitido })
Comprobar ($consola.Count -eq 1) "hay exactamente 1 línea de consola (fue $($consola.Count))"
Comprobar ($inesperadas.Count -eq 0) "todas las líneas de consola son el aviso esperado del modo demo"
$inesperadas | Select-Object -First 10 | ForEach-Object { Write-Host "    $($_.Line.Trim())" }

Remove-Item -Recurse -Force $perfil -ErrorAction SilentlyContinue
Remove-Item -Force $salidaDom, $salidaErr -ErrorAction SilentlyContinue
if ($fallos -gt 0) {
    Write-Host "SMOKE LOCAL: $fallos FALLO(S)"
    exit 1
}
Write-Host 'SMOKE LOCAL: OK'
exit 0
