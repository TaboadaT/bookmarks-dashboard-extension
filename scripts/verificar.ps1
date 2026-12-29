#Requires -Version 5.1
<#
    Verificación completa de Bookmarks Dashboard, en un solo comando:

      1. Sintaxis de todos los .js (node --check) y manifest.json.
      2. Suite de regresión (node test/logica.test.js).
      3. Análisis informativo de código/CSS sin uso (scripts/analizar.js).
      4. Smoke local sin extensión (scripts/smoke-local.ps1, file:// en Chrome).
      5. Smoke real con la extensión cargada (scripts/smoke-extension.js,
         requiere Chrome for Testing; si no está instalado se avisa y se salta).
      6. Smoke del paquete: genera el zip, lo descomprime en una carpeta
         temporal y repite el smoke real sobre esa copia
         (scripts/smoke-paquete.ps1; también requiere Chrome for Testing).
      7. Ayudante nativo (opcional): compila BookmarksHost.cs en una carpeta
         temporal sin tocar el registro y ejecuta probar-host.ps1. Se salta si
         no hay csc.exe de .NET Framework 4.
      8. Compatibilidad con Chrome 105: análisis estático de APIs, APIs de
         extensión y CSS posteriores a la 105 (scripts/compatibilidad.js).
      9. Smoke real con Chrome 105 (opcional): si existe la variable de entorno
         CHROME_105 con la ruta a un Chromium 105, ejecuta el smoke en modo
         headful (el headless clásico de la 105 no carga extensiones).
     10. Auditoría de accesibilidad y casos reales
         (scripts/auditoria-accesibilidad.js): nombres accesibles, foco y
         trampa real, zoom 200 %, alto contraste y movimiento reducido.

    Uso:
        powershell -ExecutionPolicy Bypass -File .\scripts\verificar.ps1
        ... -OmitirSmokeExtension     # sin los pasos 5 y 6
        ... -OmitirSuite              # sin el paso 2 (iteración rápida)
        ... -OmitirAyudante           # sin el paso 7
        ... -OmitirChrome105          # sin el paso 9
        ... -OmitirAuditoria          # sin el paso 10

    Sale con código 0 si todo pasa y 1 si algo falla.
#>
[CmdletBinding()]
param(
    [switch]$OmitirSmokeExtension,
    [switch]$OmitirSuite,
    [switch]$OmitirAyudante,
    [switch]$OmitirChrome105,
    [switch]$OmitirAuditoria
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
            Paso '6. Smoke desde el paquete (zip descomprimido)' {
                powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Raiz 'scripts\smoke-paquete.ps1') -Chrome $cft
            }
        } else {
            Write-Host ""
            Write-Host '== 5-6. Smokes reales: omitidos (no hay Chrome for Testing) =='
            Write-Host '  Instálalo con scripts/instalar-chrome-for-testing.ps1'
        }
    }

    if (-not $OmitirAyudante) {
        $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
        if (-not (Test-Path $csc)) {
            $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
        }
        if (Test-Path $csc) {
            Paso '7. Ayudante nativo (compilación y protocolo)' {
                $destinoHost = Join-Path $env:TEMP ('bd-host-verif-' + [guid]::NewGuid().ToString('N'))
                try {
                    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Raiz 'native-host\install.ps1') -Destino $destinoHost -ExtensionId 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' -NoRegistry
                    if ($LASTEXITCODE -ne 0) { return }
                    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Raiz 'native-host\probar-host.ps1') -Exe (Join-Path $destinoHost 'BookmarksHost.exe')
                } finally {
                    Remove-Item -LiteralPath $destinoHost -Recurse -Force -ErrorAction SilentlyContinue
                }
            }
        } else {
            Write-Host ""
            Write-Host '== 7. Ayudante nativo: omitido (no hay csc.exe de .NET Framework 4) =='
        }
    }

    Paso '8. Compatibilidad con Chrome 105 (análisis estático)' {
        node scripts\compatibilidad.js
    }

    if (-not $OmitirChrome105) {
        $chrome105 = $env:CHROME_105
        if (-not [string]::IsNullOrWhiteSpace($chrome105) -and (Test-Path -LiteralPath $chrome105)) {
            Paso '9. Smoke real con Chrome 105 (headful)' {
                node scripts\smoke-extension.js --chrome $chrome105 --headful
            }
        } else {
            Write-Host ""
            Write-Host '== 9. Smoke real con Chrome 105: omitido (define CHROME_105 con la ruta al ejecutable) =='
        }
    }

    if (-not $OmitirAuditoria) {
        $cftA11y = Join-Path $env:LOCALAPPDATA 'chrome-for-testing\chrome-win64\chrome.exe'
        if ($env:CHROME_FOR_TESTING) { $cftA11y = $env:CHROME_FOR_TESTING }
        if (Test-Path -LiteralPath $cftA11y) {
            Paso '10. Auditoría de accesibilidad y casos reales' {
                node scripts\auditoria-accesibilidad.js --chrome $cftA11y
            }
        } else {
            Write-Host ""
            Write-Host '== 10. Auditoría de accesibilidad: omitida (no hay Chrome for Testing) =='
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
