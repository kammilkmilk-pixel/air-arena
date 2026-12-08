# Idempotent local dev server launcher for Air Arena (default port 8080).
# Usage:
#   powershell -File tools/ensure-dev-server.ps1
#   powershell -File tools/ensure-dev-server.ps1 -Open
#   powershell -File tools/ensure-dev-server.ps1 -Open -Path '/?dev=1'
#   powershell -File tools/ensure-dev-server.ps1 -Restart
#   powershell -File tools/ensure-dev-server.ps1 -Stop

param(
    [int]$Port = 8080,
    [switch]$Open,
    [switch]$Restart,
    [switch]$Stop,
    [string]$Path = '/'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Test-PortListening([int]$p) {
    $conns = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
    return [bool]$conns
}

function Wait-HttpOk([int]$p, [int]$timeoutSec = 15) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            $r = Invoke-WebRequest -Uri "http://127.0.0.1:$p/health" -UseBasicParsing -TimeoutSec 2
            if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { return $true }
        } catch {
            Start-Sleep -Milliseconds 150
        }
    }
    return $false
}

function Stop-PortListeners([int]$p) {
    $pids = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($procId in $pids) {
        if ($procId -and $procId -ne 0) {
            Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        }
    }
    $deadline = (Get-Date).AddSeconds(5)
    while ((Test-PortListening $p) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 150
    }
}

if ($Stop) {
    if (Test-PortListening $Port) {
        Write-Host "Stopping listener on $Port..."
        Stop-PortListeners $Port
        Write-Host "Stopped."
    } else {
        Write-Host "No listener on $Port."
    }
    exit 0
}

if (-not (Test-Path (Join-Path $Root 'node_modules\ws'))) {
    Write-Host 'Installing deps (ws missing)...'
    npm install
}

$needRestart = [bool]$Restart
if (-not $needRestart -and (Test-PortListening $Port)) {
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2
        if ($health.root) {
            $servedRoot = [System.IO.Path]::GetFullPath($health.root).TrimEnd('\')
            $localRoot = [System.IO.Path]::GetFullPath($Root).TrimEnd('\')
            if ($servedRoot -ine $localRoot) {
                Write-Host "Port $Port serves '$servedRoot' instead of '$localRoot' — restarting..."
                $needRestart = $true
            }
        }
        if (-not $needRestart) {
            $indexPath = Join-Path $Root 'index.html'
            if (Test-Path $indexPath) {
                $indexHtml = Get-Content $indexPath -Raw -Encoding UTF8
                if ($indexHtml -match 'data-catalog-build="([^"]+)"' -and $health.catalogBuild -and $health.catalogBuild -ne $Matches[1]) {
                    Write-Host "Catalog build changed ('$($health.catalogBuild)' -> '$($Matches[1])') — restarting..."
                    $needRestart = $true
                }
            }
        }
    } catch {
        # health endpoint unavailable (different server on port); keep existing unless -Restart
    }
}

if ($needRestart -and (Test-PortListening $Port)) {
    Write-Host "Restarting listener on $Port..."
    Stop-PortListeners $Port
}

if (Test-PortListening $Port) {
    Write-Host "Already listening on $Port — OK"
} else {
    Write-Host "Starting room-server on $Port..."
    $nodeCmd = Get-Command node -ErrorAction Stop
    $serverScript = Join-Path $Root 'tools\room-server.js'
    $logOut = Join-Path $env:TEMP "airarena-serve-$Port.out.log"
    $logErr = Join-Path $env:TEMP "airarena-serve-$Port.err.log"
    $env:ROOM_PORT = "$Port"
    Start-Process -FilePath $nodeCmd.Source -ArgumentList @("`"$serverScript`"") -WorkingDirectory $Root `
        -WindowStyle Hidden -RedirectStandardOutput $logOut -RedirectStandardError $logErr
    if (-not (Wait-HttpOk $Port)) {
        Write-Host "FAILED: server did not respond on http://127.0.0.1:$Port/"
        if (Test-Path $logOut) { Get-Content $logOut -Tail 20 }
        if (Test-Path $logErr) { Get-Content $logErr -Tail 20 }
        exit 1
    }
    Write-Host "Started — http://127.0.0.1:$Port/"
}

if ($Open) {
    if (-not $Path.StartsWith('/')) { $Path = '/' + $Path }
    Start-Process "http://127.0.0.1:$Port$Path"
}

exit 0
