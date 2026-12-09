# Run on your Windows PC from the project folder:   powershell -ExecutionPolicy Bypass -File selfhost\package.ps1
# 1. Exports your current SQLite data to selfhost\data.json
# 2. Bundles everything the server needs into alumni-server.tar.gz (skips the mobile app)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host '==> Exporting data from db.sqlite3 to selfhost\data.json'
python -X utf8 manage.py dumpdata --natural-foreign --natural-primary `
  -e contenttypes -e auth.permission -e admin.logentry -e sessions `
  --indent 2 -o selfhost\data.json

Write-Host '==> Creating alumni-server.tar.gz'
$tmp = Join-Path $env:TEMP 'alumni-server.tar.gz'
tar -czf $tmp `
  --exclude=alumni-mobile --exclude=__pycache__ --exclude=db.sqlite3 `
  --exclude=server.log --exclude=staticfiles --exclude=selfhost/.env `
  --exclude=selfhost/backups --exclude=alumni-server.tar.gz `
  .
if ($LASTEXITCODE -ne 0) { throw 'tar failed' }
Move-Item -Force $tmp (Join-Path $root 'alumni-server.tar.gz')

Write-Host ''
Write-Host 'Done. Copy it to the server laptop (replace user and IP):'
Write-Host '  scp alumni-server.tar.gz youruser@192.168.1.5:~/'
Write-Host 'On the server:'
Write-Host '  mkdir -p ~/alumni && tar -xzf ~/alumni-server.tar.gz -C ~/alumni && cd ~/alumni/selfhost'
