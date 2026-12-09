# Restart BAGNOS after code changes (Tailscale Funnel URL stays the same):
#   powershell -ExecutionPolicy Bypass -File selfhost\windows\restart-server.ps1
$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$EnvFile = Join-Path $Root 'selfhost\.env'
$LogDir = Join-Path $Root 'selfhost\logs'
$UrlFile = Join-Path $LogDir 'public-url.txt'
$TaskName = 'BagnosMPC-Server'
$Port = 8082

if (Test-Path $EnvFile) {
    foreach ($line in Get-Content $EnvFile) {
        if ($line -match '^\s*PORT\s*=\s*(.*)$') {
            $raw = $Matches[1].Trim()
            if ($raw -match '^\d+$') { $Port = [int]$raw }
            break
        }
    }
}

function Test-LocalHealth([int]$TimeoutSec = 3) {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec $TimeoutSec "http://127.0.0.1:$Port/health/"
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Stop-BagnosProcesses {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue

    # Free the listen port (waitress / leftover python)
    Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

    # Stop any start-server.ps1 service shells (hidden or console)
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -match 'start-server\.ps1' -and $_.ProcessId -ne $PID } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

    # Stop leftover Cloudflare quick tunnels from the old publish method
    Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'trycloudflare|--url' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

Write-Host "Restarting BAGNOS on port $Port ..." -ForegroundColor Cyan
Stop-BagnosProcesses
Start-Sleep -Seconds 2

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
    Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    # Start-ScheduledTask is async — wait until State is Running (or give up and fall back)
    $started = $false
    foreach ($i in 1..15) {
        Start-Sleep -Seconds 1
        $state = (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue).State
        if ($state -eq 'Running') { $started = $true; break }
    }
    if (-not $started) {
        Write-Host 'Scheduled task did not enter Running state — starting hidden service process...' -ForegroundColor Yellow
        Start-Process powershell.exe -ArgumentList @(
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
            '-File', (Join-Path $PSScriptRoot 'start-server.ps1'), '-Service'
        ) | Out-Null
    }
} else {
    Write-Host "Scheduled task '$TaskName' not found — starting hidden service process..." -ForegroundColor Yellow
    Start-Process powershell.exe -ArgumentList @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
        '-File', (Join-Path $PSScriptRoot 'start-server.ps1'), '-Service'
    ) | Out-Null
}

Write-Host 'Waiting for /health/ (up to 90s)...'
$ok = $false
foreach ($i in 1..45) {
    Start-Sleep -Seconds 2
    if (Test-LocalHealth) { $ok = $true; break }
    if ($i % 5 -eq 0) { Write-Host "  still starting... ($($i * 2)s)" }
}

if ($ok) {
    $url = if (Test-Path $UrlFile) { (Get-Content $UrlFile -Raw).Trim() } else { "http://127.0.0.1:$Port" }
    Write-Host 'Restart OK.' -ForegroundColor Green
    Write-Host "  Local:  http://127.0.0.1:$Port/health/"
    Write-Host "  Public: $url"
    Write-Host '  Funnel: tailscale funnel status'
    exit 0
}

Write-Host 'Restart finished but health check failed.' -ForegroundColor Red
Write-Host "  Get-Content `"$(Join-Path $LogDir 'server.log')`" -Tail 50"
Write-Host "  Get-ChildItem `"$LogDir\server-run-*.log`" | Sort-Object LastWriteTime -Descending | Select-Object -First 1 | Get-Content -Tail 80"
exit 1
