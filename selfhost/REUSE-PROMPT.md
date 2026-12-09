# Reusable prompt: turn a NEW Windows laptop or system unit into a free 24/7 server (Tailscale Funnel)

How to use: on the **new device**, open this project (or another project) in Claude Code / Cursor,
copy everything inside the box below, and paste it as your message. Fill in the `<...>` lines at
the top first if you know them (or delete them and let the agent find out).

This is the same pattern used for BAGNOS / Alumni Work Tracker: the app runs **natively on that
Windows machine**, starts at boot, backs itself up nightly, and is published on a free permanent
HTTPS address `https://<pc-name>.<tailnet>.ts.net` (optionally `:8443` / `:10000`) with Tailscale
Funnel. No paid domain, no Docker, no router port forwarding.

**Device types this prompt covers**
- New **laptop** used as a server (keep plugged in; lid-close must not sleep)
- New **system unit / desktop PC** used as a server (leave powered on)
- Fresh Windows install, or a PC that has never hosted this app before

---

````text
Self-host this project on THIS Windows machine as a 24/7 production server, for free, published on
the internet with Tailscale Funnel. This is a NEW device (laptop or desktop/system unit) — treat
install and Tailscale as starting from scratch unless you detect they are already present.

Project notes (optional):
- Device role: <laptop server | desktop / system unit>
- Framework / language: <e.g. Django, Flask, Laravel, Node/Express, Next.js — or "find out">
- Local port to use: <e.g. 8082 — must not collide with other apps already on THIS PC>
- Funnel HTTPS port: <443 | 8443 | 10000 — Funnel allows only these three>
- Data: <keep existing SQLite/files on this machine | restore from a backup zip | fresh empty DB>
- If migrating from another PC: path to backup zip or copy of db + media: <path or "none">

Target architecture
- Users / mobile app -> https://<pc-name>.<tailnet>.ts.net[:FUNNEL_PORT] -> Tailscale Funnel
  -> 127.0.0.1:<LOCAL_PORT> -> app -> database
- App runs natively on Windows (NO Docker unless I explicitly ask; prefer native for this setup).
- The app listens on 127.0.0.1 only. Funnel connects outward: no router port forwarding, nothing
  else exposed on the LAN.
- Keep the project's existing database if it's SQLite/file-based. If it needs MySQL/PostgreSQL,
  tell me first what's needed on Windows and how to install it.

What to do on this NEW device (in order)

A. Prerequisites (install / verify, do not assume they exist)
1. Confirm Windows PowerShell can run scripts; use -ExecutionPolicy Bypass for our scripts.
2. Install runtime for the project if missing (Python + venv, Node, etc.) and project deps.
3. Install Tailscale for Windows if missing: https://tailscale.com/download/windows
   - Sign in to my Tailscale account.
   - Enable **Funnel** for this machine in the admin console if prompted.
   - Remind me to **Disable key expiry** for this machine:
     https://login.tailscale.com/admin/machines
4. Read the machine DNS name with `tailscale status --json` (or `tailscale status`) and use that
   as the public hostname. Do NOT hardcode an old PC's hostname from another machine.

B. Power / always-on (critical for both laptop and desktop)
- On AC power: never sleep, never hibernate, never turn off the display in a way that kills
  networking if Windows allows it.
- Laptop: lid close = Do Nothing (stay awake while plugged in). Tell me to leave it plugged in.
- Desktop/system unit: confirm power plan won't sleep; BIOS "restore on AC power loss" if useful.
- Use `powercfg` from the setup script (safe to re-run).

C. What to build (put everything under `selfhost/`; keep local development working exactly as before)
1. Production config driven by environment variables, with dev defaults unchanged:
   debug off, secret key from env, allowed hosts / CSRF trusted origins from the public address,
   secure cookies, trust X-Forwarded-Proto/Host from the local proxy, static files served by the app
   itself (e.g. WhiteNoise for Django), uploaded files still served, a /health/ endpoint that checks the DB.
   For SQLite: enable WAL mode and a busy timeout.
2. A production web server that works on Windows (e.g. waitress for Python; `node`/`next start` for Node;
   NOT gunicorn/uwsgi). Add it to the dependency file.
3. `selfhost/windows/start-server.ps1`: loads `selfhost/.env`, sets env vars, kills any old process
   still listening on the port, runs migrations + static build, then runs the server in a
   restart-on-exit loop, logging to `selfhost/logs/server.log`. Re-assert Funnel on start.
4. `selfhost/windows/setup-windows.ps1` (run once as Administrator on THIS new PC, safe to re-run):
   install dependencies; read the Tailscale DNS name from `tailscale status --json`; write
   `selfhost/.env` (UTF-8 WITHOUT BOM, generated secret key, locked down with icacls);
   powercfg as above; register Scheduled Tasks with an S4U principal (runs at boot without anyone
   signed in): server AtStartup (no time limit, restart on failure, IgnoreNew) and a daily 2:00 AM
   backup; start the server; wait for /health/; then run Funnel and print the public URL.
   Task names must be unique per app (e.g. `BagnosMPC-Server`, `BagnosMPC-Backup`).
5. `selfhost/windows/backup.*`: online-safe DB backup (SQLite backup API / mysqldump etc.) + zip of
   uploads into `selfhost/backups/`, keep 14 days. Document how to restore on another new device.
6. `selfhost/windows/restart-server.ps1` for deploying code changes.
7. `selfhost/WINDOWS.md` + short `selfhost/REFRESH-SERVER.md`: beginner steps for THIS device,
   everyday commands, restore steps, production checklist, troubleshooting.
8. `.gitignore` entries for `.env`, `logs/`, `backups/`.

D. If I am moving from an OLD PC to this NEW one
- Do not reuse the old machine's Tailscale hostname in docs/.env; regenerate from `tailscale status`.
- If I provide a backup zip / copied db + media: restore into the correct paths before first start.
- After Funnel is up, update any mobile app API base URL to the NEW public address and rebuild.
- Old PC Funnel entries are irrelevant on this device — configure Funnel only for THIS machine.
- Ask which Funnel port to use if something else on THIS PC already occupies 443 / 8443 / 10000
  (`tailscale funnel status`). Prefer a free Funnel HTTPS port, or a path on 443 if the app supports
  a sub-path. Ask me which I prefer before choosing when there is a conflict.

Windows PowerShell 5.1 pitfalls to avoid
- No `&&` / `||`; paths with spaces must be quoted.
- Don't redirect a native program's stderr (`2>&1`, `*>>`) while $ErrorActionPreference='Stop':
  it becomes a terminating error. Run such commands through `cmd /c "... >> log 2>&1"`.
- Write config files with [IO.File]::WriteAllText(..., New-Object Text.UTF8Encoding $false).
- Stopping a Scheduled Task doesn't kill its child processes: free the port at startup instead.
- Shell scripts meant for Linux must have LF line endings.

Before finishing
- Back up any file you change first, and don't break local dev (`runserver`/`npm run dev` must still work).
- Actually run the production server locally on the chosen port and test: /health/, the home and
  login pages, a static file, an uploaded file, and a login POST with the public Host header and
  `X-Forwarded-Proto: https` (must not give 403 CSRF). Delete test artifacts afterwards.
- Never put real passwords or tokens in files you show me. Tell me which default accounts/passwords
  I must change before going public.
- Finish with the exact commands I run (as Administrator) on THIS new device and what I'll see,
  including: Tailscale install/sign-in if needed, setup script, health check, public URL, and
  "Disable key expiry" reminder. For a laptop, remind me: stay plugged in, lid closed is OK.
````

---

## Notes for yourself (when applying on a new laptop / system unit)

- **New device = new Tailscale machine name.** Public URL will change unless you rename the machine
  in the Tailscale admin to match the old one (optional; updating the mobile app URL is usually easier).
- **Copy the project folder** (or `git clone`) onto the new PC first. Prefer restoring
  `selfhost/backups/` (or the live SQLite + media) so members/data are not lost.
- **One PC, several apps:** each app needs its own local port (8080, 8081, 8082, …) and its own
  Funnel entry (`--https=443`, `--https=8443`, `--https=10000`), or a sub-path on 443. Check with
  `tailscale funnel status` **on that PC**.
- **Scheduled task names** must be unique per app on that machine.
- **Laptop as server:** always on charger; after setup, lid-close should do nothing. Do not rely on
  battery.
- **Desktop / system unit:** leave powered on; after power outage, confirm the scheduled task
  brought the server back (or enable restore-on-AC in BIOS).
- **Key expiry:** disable once per machine in Tailscale admin; it covers every Funnel app on that PC.
- **Mobile apps** that call the API need their base URL changed to the new public address, then a rebuild.
  Use the paste-ready prompt in [`MOBILE-REUSE-PROMPT.md`](MOBILE-REUSE-PROMPT.md).
