# Self-hosting BAGNOS MPC (ILOCOS NORTE)

> Follow **[WINDOWS.md](WINDOWS.md)**.  
> After editing code, restart with **[REFRESH-SERVER.md](REFRESH-SERVER.md)**.

## Public URLs (same PC, different Funnel ports)

Current Tailscale machine: **`cis-developer.tail5a8193.ts.net`**

| Site | Address |
|---|---|
| **Alumni** | `https://cis-developer.tail5a8193.ts.net` (Funnel :443 → 8080) |
| **BAGNOS** | `https://cis-developer.tail5a8193.ts.net:8443` (Funnel :8443 → 8082) |

```powershell
cd "C:\Users\cisnl\Desktop\SYSTEMS HABER\DTI SYSTEM\ILOCOS_NORTE_BAGNOS"
powershell -ExecutionPolicy Bypass -File selfhost\windows\setup-windows.ps1
```

After start:
```powershell
Get-Content selfhost\logs\public-url.txt
tailscale funnel status
```
