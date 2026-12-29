param(
    [string]$Exe = ''
)

$ErrorActionPreference = 'Stop'
$exe = $null
if (-not [string]::IsNullOrWhiteSpace($Exe)) {
    $exe = $Exe
} else {
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $exe = Join-Path $env:LOCALAPPDATA 'BookmarksDashboardHelper\BookmarksHost.exe'
    }
    if ([string]::IsNullOrWhiteSpace($exe) -or -not (Test-Path $exe)) {
        $exe = Join-Path $PSScriptRoot 'bin\BookmarksHost.exe'
    }
}
if (-not (Test-Path -LiteralPath $exe)) {
    Write-Host "PROBAR HOST: no existe el ejecutable $exe"
    exit 1
}

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $exe
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
try {
    $p = [System.Diagnostics.Process]::Start($psi)
} catch {
    Write-Host ("PROBAR HOST: no se pudo arrancar " + $exe + ": " + $_.Exception.Message)
    exit 1
}

function Enviar([string]$texto) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($texto)
    $len = [BitConverter]::GetBytes([int]$bytes.Length)
    $p.StandardInput.BaseStream.Write($len, 0, 4)
    $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
    $p.StandardInput.BaseStream.Flush()
}

function Leer-Exacto([System.IO.Stream]$s, [int]$n) {
    $buf = New-Object byte[] $n
    $total = 0
    while ($total -lt $n) {
        $r = $s.Read($buf, $total, $n - $total)
        if ($r -le 0) { return $null }
        $total += $r
    }
    return $buf
}

function Leer-Mensaje {
    $cab = Leer-Exacto $p.StandardOutput.BaseStream 4
    if (-not $cab) { return $null }
    $largo = [BitConverter]::ToInt32($cab, 0)
    $cuerpo = Leer-Exacto $p.StandardOutput.BaseStream $largo
    if (-not $cuerpo) { return $null }
    return [System.Text.Encoding]::UTF8.GetString($cuerpo)
}

Enviar '{"cmd":"detect"}'
$p.StandardInput.Close()

$eventos = @{}
$fuentes = @()
$trozos = 0
$bytes = 0
$inicio = $false
$fin = $false

while ($true) {
    $texto = Leer-Mensaje
    if (-not $texto) { break }
    $msg = $texto | ConvertFrom-Json
    $e = $msg.evento
    if (-not $eventos.ContainsKey($e)) { $eventos[$e] = 0 }
    $eventos[$e]++
    if ($e -eq 'inicio') { $inicio = $true }
    if ($e -eq 'fin') { $fin = $true }

    if ($e -eq 'fuente') {
        $fuentes += [pscustomobject]@{
            navegador = $msg.navegador
            perfil    = $msg.perfil
            archivo   = $msg.archivo
            formato   = $msg.formato
            bytes     = $msg.bytes
            trozos    = $msg.total
            ruta      = $msg.ruta
        }
        $bytes += [int]$msg.bytes
    }
    if ($e -eq 'trozo') { $trozos++ }
    if ($e -eq 'aviso') { Write-Host ("AVISO  " + $msg.navegador + " / " + $msg.perfil + ": " + $msg.mensaje) }
    if ($e -eq 'error') { Write-Host ("ERROR  " + $msg.codigo + ": " + $msg.mensaje) }
    if ($e -eq 'fin') {
        Write-Host ("buscados: " + ($msg.buscados | ForEach-Object { $_.navegador }) -join ', ')
    }
}

Write-Host ''
Write-Host 'Eventos:'
$eventos.GetEnumerator() | Sort-Object Name | ForEach-Object { Write-Host ("  " + $_.Name + " = " + $_.Value) }
Write-Host ''
Write-Host ("Fuentes: " + $fuentes.Count + ", trozos: " + $trozos + ", bytes: " + $bytes)
$fuentes | Format-Table -AutoSize
$p.WaitForExit(5000) | Out-Null
if (-not $p.HasExited) {
    try { $p.Kill() } catch { }
    Write-Host 'PROBAR HOST: FALLO (el ayudante no terminó a tiempo)'
    exit 1
}
Write-Host ("salida: " + $p.ExitCode)
if ($p.ExitCode -ne 0 -or -not $inicio -or -not $fin) {
    Write-Host ("PROBAR HOST: FALLO (salida " + $p.ExitCode + "; inicio=" + $inicio + "; fin=" + $fin + ")")
    exit 1
}
Write-Host 'PROBAR HOST: OK'
exit 0
