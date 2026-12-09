# One-time setup: BAGNOS MPC on this Windows PC with Tailscale Funnel (:8443).
# Alumni stays on Funnel :443. Run in PowerShell **as Administrator**:
#   powershell -ExecutionPolicy Bypass -File selfhost\windows\setup-windows.ps1
$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host 'Please run this in PowerShell opened with "Run as administrator".' -ForegroundColor Red
    exit 1
}

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$EnvFile = Join-Path $Root 'selfhost\.env'
$LogDir = Join-Path $Root 'selfhost\logs'
$UrlFile = Join-Path $LogDir 'public-url.txt'
Set-Location $Root
New-Item -ItemType Directory -Force $LogDir | Out-Null

function Invoke-Quiet($exe, $argline) {
    $out = cmd /c "`"$exe`" $argline 2>&1"
    return ($out -join "`n")
}

# ---------------------------------------------------------------------------
Write-Host '==> [1/7] Python packages'
$Python = (Get-Command python -ErrorAction Stop).Source
if ($Python -like '*WindowsApps*') { throw 'Python is not installed (only the Microsoft Store shortcut was found). Install Python from python.org first.' }
& $Python -m pip install -q -r requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }

# ---------------------------------------------------------------------------
Write-Host '==> [2/7] Tailscale Funnel DNS name'
$ts = Get-Command tailscale -ErrorAction SilentlyContinue
if (-not $ts) { throw 'tailscale.exe not found. Install Tailscale from https://tailscale.com/download and sign in.' }

function Get-TailscaleInfo {
    $tmpJson = Join-Path $env:TEMP 'tailscale-status-bagnos.json'
    cmd /c "`"$($ts.Source)`" status --json > `"$tmpJson`" 2>nul"
    $info = & $Python -c @"
import json
d=json.load(open(r'$tmpJson', encoding='utf-8-sig'))
self=d.get('Self') or {}
print(d.get('BackendState') or '')
print((self.get('DNSName') or '').rstrip('.'))
print(d.get('AuthURL') or '')
"@
    Remove-Item $tmpJson -Force -ErrorAction SilentlyContinue
    $lines = @($info | ForEach-Object { "$_".Trim() })
    return [pscustomobject]@{
        BackendState = $(if ($lines.Count -gt 0) { $lines[0] } else { '' })
        Domain       = $(if ($lines.Count -gt 1) { $lines[1] } else { '' })
        AuthURL      = $(if ($lines.Count -gt 2) { $lines[2] } else { '' })
    }
}

$info = Get-TailscaleInfo
$Domain = $info.Domain
if (-not $Domain) {
    Write-Host '    Tailscale is not signed in yet.' -ForegroundColor Yellow
    # Refresh login URL
    Start-Process -FilePath $ts.Source -ArgumentList 'login' -WindowStyle Hidden
    Start-Sleep -Seconds 2
    $info = Get-TailscaleInfo
    $auth = $info.AuthURL
    if (-not $auth) {
        # Fallback: status text often prints "Log in at: ..."
        $statusText = cmd /c "`"$($ts.Source)`" status 2>&1"
        if ("$statusText" -match 'https://login\.tailscale\.com/\S+') { $auth = $Matches[0].TrimEnd('.') }
    }
    if ($auth) {
        Write-Host ''
        Write-Host '    A browser window should open. Sign in with your NEW Tailscale account.' -ForegroundColor Cyan
        Write-Host "    If it did not open, go here: $auth" -ForegroundColor Cyan
        Write-Host ''
        try { Start-Process $auth } catch { }
    } else {
        Write-Host '    Open the Tailscale tray icon -> Log in, then come back here.' -ForegroundColor Cyan
    }
    Write-Host '    Waiting up to 5 minutes for Tailscale login...'
    foreach ($i in 1..60) {
        Start-Sleep -Seconds 5
        $info = Get-TailscaleInfo
        if ($info.Domain) { $Domain = $info.Domain; break }
        if ($i % 6 -eq 0) { Write-Host "    Still waiting... ($([int]($i*5/60)) min)  state=$($info.BackendState)" }
    }
}
if (-not $Domain) {
    throw @"
Could not read Tailscale DNS name — still not signed in.

1) Open: https://login.tailscale.com/login
2) Sign in with the NEW account
3) Or tray icon -> Log in
4) Re-run: powershell -ExecutionPolicy Bypass -File selfhost\windows\setup-windows.ps1
"@
}
Write-Host "    Machine: $Domain"

# Stop any leftover Cloudflare quick tunnel from the old setup
Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'trycloudflare|--url' } |
    ForEach-Object {
        Write-Host "    Stopping old cloudflared PID $($_.ProcessId)"
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }

# ---------------------------------------------------------------------------
Write-Host '==> [3/7] Settings file selfhost\.env'
$cfg = [ordered]@{}
if (Test-Path $EnvFile) {
    foreach ($line in Get-Content $EnvFile) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') { $cfg[$Matches[1]] = $Matches[2].Trim() }
    }
}
if (-not $cfg['SECRET_KEY'] -or $cfg['SECRET_KEY'] -like 'change_me*') {
    $cfg['SECRET_KEY'] = (& $Python -c "import secrets; print(secrets.token_urlsafe(50))").Trim()
}
if (-not $cfg['PORT']) { $cfg['PORT'] = '8082' }
$cfg['PYTHON'] = $Python
$cfg['PUBLISH'] = 'tailscale-funnel'
$cfg['FUNNEL_HTTPS'] = '8443'
$cfg['DOMAIN'] = $Domain
$cfg['PUBLIC_URL'] = "https://${Domain}:8443"
if ($cfg.Contains('TUNNEL_TOKEN')) { $cfg.Remove('TUNNEL_TOKEN') }

if (-not $cfg['MYSQLDUMP_PATH']) {
    foreach ($candidate in @(
        "${env:ProgramFiles}\MariaDB 12.2\bin\mysqldump.exe",
        "${env:ProgramFiles}\MariaDB 11.4\bin\mysqldump.exe",
        'C:\xampp\mysql\bin\mysqldump.exe'
    )) {
        if (Test-Path $candidate) { $cfg['MYSQLDUMP_PATH'] = $candidate; break }
    }
}

$Port = $cfg['PORT']
$PublicUrl = $cfg['PUBLIC_URL']
$text = ($cfg.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join "`n"
[IO.File]::WriteAllText($EnvFile, $text + "`n", (New-Object Text.UTF8Encoding $false))
icacls $EnvFile /inheritance:r /grant:r "$($env:USERNAME):(F)" "*S-1-5-32-544:(F)" "*S-1-5-18:(F)" | Out-Null
[IO.File]::WriteAllText($UrlFile, $PublicUrl + "`n", (New-Object Text.UTF8Encoding $false))

# ---------------------------------------------------------------------------
Write-Host '==> [4/7] Keep the PC awake when plugged in (and with the lid closed)'
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 2>$null
powercfg /setactive SCHEME_CURRENT

# ---------------------------------------------------------------------------
Write-Host '==> [5/7] Scheduled tasks: web server at boot, backup every day at 2:05 AM'
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew

$startScript = Join-Path $PSScriptRoot 'start-server.ps1'
$serverAction = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $Root `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$startScript`" -Service"
Register-ScheduledTask -TaskName 'BagnosMPC-Server' -Force -Principal $principal -Settings $settings `
    -Trigger (New-ScheduledTaskTrigger -AtStartup) -Action $serverAction `
    -Description 'BAGNOS MPC web server (Tailscale Funnel :8443)' | Out-Null

$backupScript = Join-Path $PSScriptRoot 'backup.py'
$backupLog = Join-Path $Root 'selfhost\logs\backup.log'
New-Item -ItemType Directory -Force (Split-Path $backupLog) | Out-Null
$backupAction = New-ScheduledTaskAction -Execute 'cmd.exe' -WorkingDirectory $Root `
    -Argument "/c `"`"$Python`" `"$backupScript`" >> `"$backupLog`" 2>&1`""
Register-ScheduledTask -TaskName 'BagnosMPC-Backup' -Force -Principal $principal `
    -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries) `
    -Trigger (New-ScheduledTaskTrigger -Daily -At '02:05') -Action $backupAction `
    -Description 'BAGNOS MPC daily backup' | Out-Null

Stop-ScheduledTask -TaskName 'BagnosMPC-Server' -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
Start-ScheduledTask -TaskName 'BagnosMPC-Server'

# ---------------------------------------------------------------------------
Write-Host '==> [6/7] Waiting for local /health/, then enabling Funnel :8443'
$ok = $false
foreach ($i in 1..36) {
    Start-Sleep -Seconds 5
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://127.0.0.1:$Port/health/"
        if ($r.StatusCode -eq 200) { $ok = $true; break }
    } catch { }
}
if ($ok) {
    Write-Host "    Local server OK on http://127.0.0.1:$Port" -ForegroundColor Green
} else {
    Write-Host '    Not ready yet. Check selfhost\logs\server.log' -ForegroundColor Yellow
}

Write-Host "    Enabling Tailscale Funnel --https=8443 -> $Port (alumni :443 left alone)"
$funnelOk = $false
foreach ($i in 1..60) {
    $fout = Invoke-Quiet $ts.Source "funnel --bg --https=8443 $Port"
    if ($fout -match 'Funnel is not enabled') {
        $enableUrl = $null
        if ($fout -match 'https://login\.tailscale\.com/f/funnel\S+') { $enableUrl = $Matches[0].Trim() }
        if ($i -eq 1) {
            Write-Host '    Funnel is not enabled yet on this NEW Tailscale account.' -ForegroundColor Yellow
            if ($enableUrl) {
                Write-Host "    Opening: $enableUrl" -ForegroundColor Cyan
                try { Start-Process $enableUrl } catch { }
                Write-Host '    In the browser: turn Funnel ON for this machine, then wait here...'
            } else {
                Write-Host '    Open https://login.tailscale.com/admin/machines → enable Funnel for this node.'
            }
        } elseif ($i % 6 -eq 0) {
            Write-Host "    Still waiting for Funnel approval... ($([int]($i*5/60)) min)"
            if ($enableUrl) { try { Start-Process $enableUrl } catch { } }
        }
        Start-Sleep -Seconds 5
        continue
    }
    if ($fout -match 'Available on the internet|Funnel started|proxy http|Funnel on') {
        $funnelOk = $true
        Write-Host '    Funnel :8443 enabled' -ForegroundColor Green
        break
    }
    # Already configured / quiet success
    $funnelOk = $true
    break
}
if (-not $funnelOk) {
    Write-Host '    WARNING: Funnel still not enabled. Local server is up; public HTTPS will not work until you enable Funnel.' -ForegroundColor Yellow
}

# Alumni path on same PC if port 8080 is listening
$alumniUp = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue
if ($alumniUp) {
    Invoke-Quiet $ts.Source 'funnel --bg --https=443 8080' | Out-Null
}

# ---------------------------------------------------------------------------
Write-Host '==> [7/7] Done'
Write-Host ''
Write-Host "Your BAGNOS site:  $PublicUrl" -ForegroundColor Green
Write-Host "Alumni on same PC:  https://${Domain}  (Funnel :443 -> 8080)"
Write-Host ''
Write-Host 'Update mobile_app\config.js PRODUCTION_URL / LOCAL_IP to that address, then rebuild the APK.'
Write-Host ''
Write-Host 'Tailscale admin (once per account/PC): Disable key expiry for this machine so Funnel keeps working.'
Write-Host '  https://login.tailscale.com/admin/machines'
Write-Host ''
Write-Host 'Check Funnel:'
Write-Host '  tailscale funnel status'
