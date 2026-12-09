# Refresh the server after code changes

When you edit Django / Python / templates / static files, the live BAGNOS server does **not** reload by itself. Restart it so the new code is loaded.

Public URL stays the same after restart:

`https://cis-developer.tail5a8193.ts.net:8443`

---

## Quick restart (recommended)

Open **PowerShell**, then run:

```powershell
cd "C:\Users\cisnl\Desktop\SYSTEMS HABER\DTI SYSTEM\ILOCOS_NORTE_BAGNOS"
powershell -ExecutionPolicy Bypass -File selfhost\windows\restart-server.ps1
```

Wait about **30 seconds**, then confirm it is up:

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8082/health/
Get-Content selfhost\logs\public-url.txt
tailscale funnel status
```

If health returns OK, open the site (or refresh the mobile app) and test your change.

---

## What the restart does

1. Stops the `BagnosMPC-Server` scheduled task  
2. Frees port **8082** (kills any leftover process still listening)  
3. Starts the server again  
4. On start, the server automatically:
   - applies database migrations (`manage.py migrate`)
   - refreshes the cache table
   - collects static files (`collectstatic`)
   - starts Waitress on `127.0.0.1:8082`
   - re-asserts Tailscale Funnel (`:8443` → `8082`)

You do **not** need to re-run full setup for normal code edits.

---

## When you need a restart

| Change type | Restart needed? |
|---|---|
| Python views, models, URLs, settings | **Yes** |
| Django templates / admin HTML | **Yes** |
| CSS / JS / images under `static/` | **Yes** (restart runs `collectstatic`) |
| New migration files | **Yes** (restart runs `migrate`) |
| `selfhost\.env` values (PORT, DOMAIN, keys, mail) | **Yes** |
| Mobile app only (`mobile_app/`) | No server restart — rebuild / reload the app |

---

## Manual stop / start (if restart script fails)

**Stop:**

```powershell
Stop-ScheduledTask -TaskName BagnosMPC-Server
```

**Start again:**

```powershell
Start-ScheduledTask -TaskName BagnosMPC-Server
```

Or from the project folder (interactive — starts in background, prints health, returns):

```powershell
cd "C:\Users\cisnl\Desktop\SYSTEMS HABER\DTI SYSTEM\ILOCOS_NORTE_BAGNOS"
powershell -ExecutionPolicy Bypass -File selfhost\windows\start-server.ps1
```

Do **not** leave a foreground `-Service` window open and Ctrl+C it; that stops the site. Everyday start/restart should return you to the prompt.
r
---

## Check logs if something is wrong

```powershell
Get-Content selfhost\logs\server.log -Tail 50
Get-ChildItem selfhost\logs\server-run-*.log | Sort-Object LastWriteTime -Descending | Select-Object -First 1 | Get-Content -Tail 80
```

Common checks:

| Problem | What to do |
|---|---|
| Health check fails | Wait a bit longer, then check `server-run-*.log` |
| Public URL 400 / wrong host | Confirm `DOMAIN` in `selfhost\.env`, then restart again |
| Funnel down | `tailscale funnel status` — if missing, re-run setup or start-server |
| Port already in use | Run `restart-server.ps1` again (it frees the port) |

---

## One-line cheat sheet

```powershell
cd "C:\Users\cisnl\Desktop\SYSTEMS HABER\DTI SYSTEM\ILOCOS_NORTE_BAGNOS"; powershell -ExecutionPolicy Bypass -File selfhost\windows\restart-server.ps1
```
