# Start Expo with ngrok tunnel (any network). No Expo account login required.
# SDK 58+ default --tunnel needs Expo login; --tunnel ngrok keeps anonymous access.
# Port 8083 — BAGNOS API stays on 8082.
$ErrorActionPreference = 'Continue'
$MobileRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
Set-Location $MobileRoot

$env:NODE_OPTIONS = '--max-old-space-size=4096'

Write-Host ''
Write-Host 'Expo ngrok tunnel (no login) | API: https://cis-developer.tail5a8193.ts.net:8443' -ForegroundColor Green
Write-Host 'Metro port 8083 (BAGNOS uses 8082).' -ForegroundColor DarkGray
Write-Host ''

# Disable Expo "Log in / Proceed anonymously" prompt
node (Join-Path $PSScriptRoot 'patch-expo-anonymous.js')

# SDK 58+: --tunnel uses signed Expo tunnels (login required).
# --tunnel ngrok uses @expo/ngrok and works anonymously.
$expoArgs = @('expo', 'start', '--tunnel', 'ngrok', '--port', '8083') + $args
& npx @expoArgs
exit $LASTEXITCODE
