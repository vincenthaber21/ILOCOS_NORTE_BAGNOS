# How BAGNOS self-host works on this Windows PC

Published with **Tailscale Funnel** (no Cloudflare).

Current machine: **`cis-developer.tail5a8193.ts.net`**

| Site | Public address | Local port |
|---|---|---|
| **Alumni** | `https://cis-developer.tail5a8193.ts.net` (Funnel **:443**) | `8080` |
| **BAGNOS** | `https://cis-developer.tail5a8193.ts.net:8443` (Funnel **:8443**) | `8082` |

---

## One-time setup / after changing Tailscale account (Administrator)

```powershell
cd "C:\Users\cisnl\Desktop\SYSTEMS HABER\DTI SYSTEM\ILOCOS_NORTE_BAGNOS"
powershell -ExecutionPolicy Bypass -File selfhost\windows\setup-windows.ps1
```

If the script says Funnel is not enabled, open the browser link it prints (or [Machines](https://login.tailscale.com/admin/machines)) and turn **Funnel** on for this PC.

Then: [Disable key expiry](https://login.tailscale.com/admin/machines) for this machine.

---

## Test

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8082/health/
tailscale funnel status
```

Phone (mobile data): `https://cis-developer.tail5a8193.ts.net:8443`

---

## Mobile app

```js
const LOCAL_IP = 'https://cis-developer.tail5a8193.ts.net:8443';
const PRODUCTION_URL = 'https://cis-developer.tail5a8193.ts.net:8443';
```

Rebuild the APK after changing.

---

## Everyday commands

| Task | Command |
|---|---|
| Public URL | `Get-Content selfhost\logs\public-url.txt` |
| Health | `Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8082/health/` |
| Funnel | `tailscale funnel status` |
| Start (interactive) | `powershell -ExecutionPolicy Bypass -File selfhost\windows\start-server.ps1` — backgrounds, prints health, returns |
| Restart after code changes | See **[REFRESH-SERVER.md](REFRESH-SERVER.md)** — `powershell -ExecutionPolicy Bypass -File selfhost\windows\restart-server.ps1` |
| Stop | `Stop-ScheduledTask BagnosMPC-Server` |
| Backup | `python selfhost\windows\backup.py` |

---

## Troubleshooting

| Problem | What to do |
|---|---|
| Setup waits on Funnel | New tailnets must enable Funnel once in the admin UI |
| Public 400 / old hostname | Restart after account change so `.env` DOMAIN reloads |
| Alumni :443 down | `tailscale funnel --bg --https=443 8080` (do not `funnel reset`) |
