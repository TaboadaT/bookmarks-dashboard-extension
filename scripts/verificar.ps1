#Requires -Version 5.1
<#
    Verificación completa de Bookmarks Dashboard, en un solo comando:

      1. Sintaxis de todos los .js (node --check) y manifest.json.
      2. Suite de regresión (node test/logica.test.js).
      3. Análisis informativo de código/CSS sin uso (scripts/analizar.js).
      4. Smoke local sin extensión (scripts/smoke-local.ps1, file:// en Chrome).
      5. Smoke real con la extensión cargada (scripts/smoke-extension.js,
         requiere Chrome for Testing; si no está instalado se avisa y se salta).

    Uso:
        powershell -ExecutionPolicy Bypass -File .\scripts\verificar.ps1
        ... -OmitirSmokeExtension     # sin el paso 5
        ... -OmitirSuite              # sin el paso 2 (iteración rápida)

    Sale con código 0 si todo pasa y 1 si algo falla.
#>
[CmdletBinding()]
param(
    [switch]$OmitirSmokeExtension,
    [switch]$OmitirSuite
)

$ErrorActionPreference = 'Continue'
$Raiz = Split-Path -Parent $PSScriptRoot
$fallos = @()

function Paso([string]$nombre, [scriptblock]$accion) {
    Write-Host ""
    Write-Host "== $nombre =="
    & $accion
    if ($LASTEXITCODE -ne 0) {
        $script:fallos += "$nombre (código $LASTEXITCODE)"
    }
}

Push-Location $Raiz
try {
    Paso '1. Sintaxis' {
        $js = @(Get-ChildItem -File -Filter *.js | Select-Object -ExpandProperty FullName)
        $js += (Join-Path $Raiz 'test\logica.test.js')
        $js += @(Get-ChildItem -File -Path (Join-Path $Raiz 'scripts\*.js') | Select-Object -ExpandProperty FullName)
        foreach ($f in $js) {
            node --check $f
            if ($LASTEXITCODE -ne 0) { Write-Host "  sintaxis KO: $f"; return }
        }
        node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"
        if ($LASTEXITCODE -ne 0) { Write-Host '  manifest.json no es JSON válido'; return }
        $global:LASTEXITCODE = 0
        Write-Host "  $($js.Count) ficheros JS y manifest.json: sintaxis OK"
    }

    if (-not $OmitirSuite) {
        Paso '2. Suite de regresión' {
            node test\logica.test.js
        }
    }

    Paso '3. Análisis informativo (scripts/analizar.js)' {
        $salida = node scripts\analizar.js 2>&1
        $global:LASTEXITCODE = 0
        $salida | Select-Object -First 14 | ForEach-Object { Write-Host "  $_" }
        if ($salida.Count -gt 14) { Write-Host "  … ($($salida.Count - 14) líneas más; ejecuta node scripts/analizar.js para verlas)" }
    }

    Paso '4. Smoke local (file://)' {
        powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Raiz 'scripts\smoke-local.ps1')
    }

    if (-not $OmitirSmokeExtension) {
        $cft = Join-Path $env:LOCALAPPDATA 'chrome-for-testing\chrome-win64\chrome.exe'
        if ($env:CHROME_FOR_TESTING) { $cft = $env:CHROME_FOR_TESTING }
        if (Test-Path $cft) {
            Paso '5. Smoke real (extensión cargada en Chrome for Testing)' {
                node scripts\smoke-extension.js
            }
        } else {
            Write-Host ""
            Write-Host '== 5. Smoke real: omitido (no hay Chrome for Testing) =='
            Write-Host '  Instálalo con scripts/instalar-chrome-for-testing.ps1'
        }
    }
} finally {
    Pop-Location
}

Write-Host ""
if ($fallos.Count -gt 0) {
    Write-Host ("VERIFICACIÓN: {0} FALLO(S): {1}" -f $fallos.Count, ($fallos -join '; '))
    exit 1
}
Write-Host 'VERIFICACIÓN: OK'
exit 0
