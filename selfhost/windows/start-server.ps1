# Runs BAGNOS MPC (ILOCOS NORTE) in production on this PC (http://127.0.0.1:8082).
# Public access: Tailscale Funnel https://<pc>.<tailnet>.ts.net:8443 -> 127.0.0.1:8082
#
# Everyday use (interactive) — starts in background, prints health, returns:
#   powershell -ExecutionPolicy Bypass -File selfhost\windows\start-server.ps1
# Service / scheduled-task mode (blocks, keeps waitress alive):
#   powershell -ExecutionPolicy Bypass -File selfhost\windows\start-server.ps1 -Service
param(
    [switch]$Service
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$EnvFile = Join-Path $Root 'selfhost\.env'
$LogDir = Join-Path $Root 'selfhost\logs'
New-Item -ItemType Directory -Force $LogDir | Out-Null
$Log = Join-Path $LogDir 'server.log'
$UrlFile = Join-Path $LogDir 'public-url.txt'
$TaskName = 'BagnosMPC-Server'

function Write-Log($msg) {
    $line = "$(Get-Date -Format s)  $msg"
    Write-Host $line
    try {
        $line | Out-File -Append -Encoding ascii $Log -ErrorAction Stop
    } catch {
        try {
            $alt = Join-Path $LogDir ("server-{0:yyyyMMdd-HHmmss}.log" -f (Get-Date))
            $line | Out-File -Append -Encoding ascii $alt -ErrorAction SilentlyContinue
        } catch { }
    }
}

function Test-IsTaskSchedulerChild {
    $id = $PID
    for ($i = 0; $i -lt 6; $i++) {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
        if (-not $proc) { return $false }
        if ($proc.Name -match '^(taskeng|svchost)\.exe$') { return $true }
        if (-not $proc.ParentProcessId -or $proc.ParentProcessId -eq $id) { return $false }
        $id = $proc.ParentProcessId
    }
    return $false
}

function Test-LocalHealth([int]$Port, [int]$TimeoutSec = 3) {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec $TimeoutSec "http://127.0.0.1:$Port/health/"
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Stop-ListenersOnPort([int]$Port) {
    Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}

function Get-ConfigPort {
    $port = 8082
    if (Test-Path $EnvFile) {
        foreach ($line in Get-Content $EnvFile) {
            if ($line -match '^\s*PORT\s*=\s*(.*)$') {
                $raw = $Matches[1].Trim()
                if ($raw -match '^\d+$') { $port = [int]$raw }
                break
            }
        }
    }
    return $port
}

# ---------------------------------------------------------------------------
# Interactive launcher: do not block the user's console; run via task / -Service.
# ---------------------------------------------------------------------------
$runAsService = $Service.IsPresent -or (Test-IsTaskSchedulerChild)
if (-not $runAsService) {
    $Port = Get-ConfigPort
    Write-Host "BAGNOS launcher — ensuring server on 127.0.0.1:$Port ..." -ForegroundColor Cyan

    if (Test-LocalHealth $Port) {
        $url = if (Test-Path $UrlFile) { (Get-Content $UrlFile -Raw).Trim() } else { "http://127.0.0.1:$Port" }
        Write-Host "Already running." -ForegroundColor Green
        Write-Host "  Local:  http://127.0.0.1:$Port/health/"
        Write-Host "  Public: $url"
        exit 0
    }

    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($task) {
        if ($task.State -eq 'Running') {
            Write-Host "Scheduled task is marked Running but health failed — restarting..." -ForegroundColor Yellow
            Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
            Start-Sleep -Seconds 2
            Stop-ListenersOnPort $Port
            Start-Sleep -Seconds 1
        }
        Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    } else {
        Write-Host "Scheduled task '$TaskName' not found — starting hidden service process..." -ForegroundColor Yellow
        Start-Process powershell.exe -ArgumentList @(
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
            '-File', $PSCommandPath, '-Service'
        ) | Out-Null
    }

    Write-Host 'Waiting for /health/ (up to 90s)...'
    $ok = $false
    foreach ($i in 1..45) {
        Start-Sleep -Seconds 2
        if (Test-LocalHealth $Port) { $ok = $true; break }
        if ($i % 5 -eq 0) { Write-Host "  still starting... ($($i * 2)s)" }
    }

    if ($ok) {
        $url = if (Test-Path $UrlFile) { (Get-Content $UrlFile -Raw).Trim() } else { "http://127.0.0.1:$Port" }
        Write-Host "Server is up." -ForegroundColor Green
        Write-Host "  Local:  http://127.0.0.1:$Port/health/"
        Write-Host "  Public: $url"
        Write-Host 'Leave it running (scheduled task / background). To refresh after code changes use restart-server.ps1'
        exit 0
    }

    Write-Host 'Server did not become healthy in time.' -ForegroundColor Red
    Write-Host 'Check logs:'
    Write-Host "  Get-Content `"$Log`" -Tail 50"
    Write-Host "  Get-ChildItem `"$LogDir\server-run-*.log`" | Sort-Object LastWriteTime -Descending | Select-Object -First 1 | Get-Content -Tail 80"
    exit 1
}

# ---------------------------------------------------------------------------
# Service mode (scheduled task or -Service): keep waitress alive.
# ---------------------------------------------------------------------------
$mutex = $null
$hasMutex = $false
try {
    $mutex = New-Object System.Threading.Mutex($false, 'Global\BagnosMPC-Server')
    try {
        $hasMutex = $mutex.WaitOne(0)
    } catch [System.Threading.AbandonedMutexException] {
        $hasMutex = $true
    }
    if (-not $hasMutex) {
        Write-Log 'Another BAGNOS start-server instance is already active; exiting.'
        exit 0
    }

    # Load selfhost\.env
    $cfg = @{}
    if (Test-Path $EnvFile) {
        foreach ($line in Get-Content $EnvFile) {
            if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') { $cfg[$Matches[1]] = $Matches[2].Trim() }
        }
    }
    $Port = if ($cfg['PORT']) { $cfg['PORT'] } else { '8082' }
    $Python = if ($cfg['PYTHON']) { $cfg['PYTHON'] } else { 'python' }
    $FunnelHttps = if ($cfg['FUNNEL_HTTPS']) { $cfg['FUNNEL_HTTPS'] } else { '8443' }
    $Domain = $cfg['DOMAIN']
    if (-not $Domain) { throw 'DOMAIN missing in selfhost\.env — re-run setup-windows.ps1' }
    $PublicUrl = if ($cfg['PUBLIC_URL']) { $cfg['PUBLIC_URL'].TrimEnd('/') } else { "https://${Domain}:${FunnelHttps}" }

    if (-not (Test-Path -LiteralPath $Python)) {
        $fallback = Get-Command python -ErrorAction SilentlyContinue
        if ($fallback) {
            Write-Log "PYTHON path missing ($Python); falling back to $($fallback.Source)"
            $Python = $fallback.Source
        } else {
            throw "Python not found at '$Python'. Fix PYTHON in selfhost\.env or re-run setup-windows.ps1"
        }
    }

    $ts = Get-Command tailscale -ErrorAction SilentlyContinue
    if (-not $ts) { throw 'tailscale.exe not found. Install Tailscale and sign in first.' }
    Write-Log "Ensuring Tailscale Funnel --https=$FunnelHttps -> 127.0.0.1:$Port"
    cmd /c "`"$($ts.Source)`" funnel --bg --https=$FunnelHttps $Port >> `"$Log`" 2>&1" | Out-Null

    [IO.File]::WriteAllText($UrlFile, $PublicUrl + "`n", (New-Object Text.UTF8Encoding $false))

    $env:PRODUCTION = 'true'
    $env:DEBUG = '0'
    $env:DJANGO_DEBUG = '0'
    $env:DJANGO_SECRET_KEY = $cfg['SECRET_KEY']
    $env:SECRET_KEY = $cfg['SECRET_KEY']
    $env:SECURE_SSL_REDIRECT = '0'
    $env:USE_X_FORWARDED_HOST = '1'
    $env:ALLOWED_HOSTS = "*,$Domain,localhost,127.0.0.1"
    $env:CSRF_TRUSTED_ORIGINS = "$PublicUrl,https://$Domain,https://*.ts.net,https://*.ts.net:8443"
    $env:CORS_ALLOW_ALL_ORIGINS = 'true'
    $env:CORS_ALLOWED_ORIGINS = "$PublicUrl,http://localhost:8081,http://localhost:8083,http://127.0.0.1:8081,http://127.0.0.1:8083"

    if ($cfg['DATABASE_URL']) { $env:DATABASE_URL = $cfg['DATABASE_URL'] }
    else { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
    Remove-Item Env:USE_SQLITE -ErrorAction SilentlyContinue
    if ($cfg['MYSQLDUMP_PATH']) { $env:MYSQLDUMP_PATH = $cfg['MYSQLDUMP_PATH'] }

    foreach ($k in @('MAIL_PASSWORD','MAIL_USERNAME','MAIL_SERVER','MAIL_PORT','ADMIN_EMAIL','DAILY_REPORT_EMAIL')) {
        if ($cfg[$k]) { Set-Item -Path "Env:$k" -Value $cfg[$k] }
    }

    Set-Location $Root
    $env:PYTHONUNBUFFERED = '1'
    $RunLog = Join-Path $LogDir ("server-run-{0:yyyyMMdd-HHmmss}.log" -f (Get-Date))
    function Invoke-Logged($argline) {
        cmd /c "`"$Python`" $argline >> `"$RunLog`" 2>&1"
        return $LASTEXITCODE
    }

    Stop-ListenersOnPort ([int]$Port)

    Write-Log 'Applying migrations, cache table, and collecting static files'
    $m1 = Invoke-Logged 'manage.py migrate --noinput'
    $m2 = Invoke-Logged 'manage.py createcachetable'
    $m3 = Invoke-Logged 'manage.py collectstatic --noinput -v0'
    Write-Log "Prep done (migrate=$m1 cache=$m2 static=$m3)"
    New-Item -ItemType Directory -Force (Join-Path $Root 'media') | Out-Null

    Write-Log "Public URL: $PublicUrl"
    while ($true) {
        Write-Log "Starting waitress on 127.0.0.1:$Port"
        $code = Invoke-Logged "-m waitress --listen=127.0.0.1:$Port --threads=8 coop_kiosk.wsgi:application"
        Write-Log "Web server stopped (exit $code), restarting in 5 seconds"
        Start-Sleep -Seconds 5
    }
}
finally {
    if ($hasMutex -and $mutex) {
        try { $mutex.ReleaseMutex() | Out-Null } catch { }
    }
    if ($mutex) { $mutex.Dispose() }
}
