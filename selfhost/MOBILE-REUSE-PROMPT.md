# Reusable prompt: point the mobile app at a NEW server (laptop or system unit)

How to use: after the **new Windows laptop / desktop** is hosting BAGNOS (Tailscale Funnel up),
open this repo in Claude Code / Cursor, copy everything inside the box below, and paste it as your
message. Fill in the `<...>` lines first (or leave them and let the agent read them from the new PC).

**When you need this**
- You moved the Django server to a **new laptop** or **system unit**
- Tailscale gave the new machine a **new hostname** (or you changed Funnel port)
- Phones / APKs still call the **old** URL and fail to log in

**What this does *not* do**
- It does not install the Windows server — use [`REUSE-PROMPT.md`](REUSE-PROMPT.md) for that first
- Confirm the site works in a phone browser on mobile data before rebuilding the APK

---

````text
Retarget the BAGNOS Expo / React Native mobile app (`mobile_app/`) to the NEW Windows server
(laptop or desktop/system unit) that is now publishing the API with Tailscale Funnel.

Prerequisites (verify first — stop and tell me if any fail)
1. On the NEW server PC, the site health works locally:
   Invoke-WebRequest -UseBasicParsing http://127.0.0.1:<LOCAL_PORT>/health/
2. Funnel is up: `tailscale funnel status` and/or
   Get-Content selfhost\logs\public-url.txt
3. On a phone using mobile data (not only Wi‑Fi), open the public URL in Chrome and confirm the
   website loads (or at least /health/ / login page).

Project notes (optional):
- New public base URL (no trailing slash): <e.g. https://new-pc-name.tailXXXX.ts.net:8443>
- If unknown: read it from the NEW server with `tailscale status`, `selfhost\logs\public-url.txt`,
  or `selfhost\.env` DOMAIN + Funnel port — do NOT keep the old PC hostname.
- Old public URL to retire: <e.g. https://cis-developer.tail5a8193.ts.net:8443 — or "find in config">
- Build mode: <release APK | debug APK | Expo Go only for a quick test>
- Device where we build: <this PC | the new server PC | another Windows PC with Node/Android SDK>

Goal
- Expo Go and the production APK must call the SAME API/DB as the new website.
- Architecture: Phone -> https://<new-pc>.<tailnet>.ts.net[:FUNNEL_PORT] -> Funnel -> waitress
  on the new PC. No LAN IP, no ngrok, no old Tailscale hostname baked into release builds.

What to change in `mobile_app/` (keep behavior the same; only retarget the server)

1. `mobile_app/config.js`
   - Set BOTH `LOCAL_IP` and `PRODUCTION_URL` to the new public HTTPS Funnel URL (no trailing slash).
   - Keep them identical for production APK + Expo Go against the live server (current BAGNOS pattern).
   - Leave `API_ENDPOINTS` paths unchanged (`/api/mobile/...`).

2. `mobile_app/app.config.js`
   - Set `expo.extra.apiBaseUrl` to the exact same new URL (baked into the release APK).
   - Do not change package name / bundle id unless I ask.

3. `mobile_app/utils/apiBase.js`
   - Ensure stale-host migration clears saved Settings overrides that still point at the OLD
     Tailscale hostname or old tunnels.
   - Add the old hostname (or its tailnet suffix) to `STALE_HOST_HINTS` if it is not already covered
     by the existing “any other `.ts.net` than current config” rule.
   - Keep `CUSTOM_SERVER_KEY` / Settings override behavior working for temporary testing.

4. Docs that hardcode the old URL (update only if present; do not invent new long docs):
   - `selfhost/WINDOWS.md` mobile section
   - `selfhost/REFRESH-SERVER.md` public URL line if it still shows the old host
   - Any short note inside `mobile_app/README.md` if it lists the production URL

5. Do NOT commit secrets. Do not change EAS project id, keystore passwords, or login flow unless
   required for the URL retarget.

Build and verify

A. Quick test (optional, before APK)
   - From `mobile_app/`: `npm install` if needed, then `npm start` (or the project’s start script).
   - In Expo Go, confirm login hits the NEW host (watch Metro / network).
   - If Settings has a custom server URL, clear it or set it to the new URL, then retest.

B. Production APK (required for members’ phones)
   - Prefer the local Gradle script (no EAS cloud login):
     cd mobile_app
     .\build-apk.ps1 -ApiUrl "<NEW_PUBLIC_URL>"
   - If `-ApiUrl` is supported, it should sync `config.js` + `app.config.js` before build.
   - Output should land under `mobile_app/dist/` (or wherever this repo’s script copies the APK).
   - Tell me the exact APK path and version name.

C. Install on a test phone
   - Uninstall the old APK first (avoids leftover AsyncStorage custom URL / confusion).
   - Install the new APK.
   - On mobile data: open app → login → account / transactions load.
   - Confirm Settings → server URL shows the NEW host (or default matches config).
   - Hit health if Settings has a test button.

D. Finish with
   - The final public URL used
   - Exact files changed
   - Exact build command + APK path
   - Short checklist for me: uninstall old app, install new APK, test on mobile data
   - Remind me: every future server move needs this retarget + rebuild (Settings override alone is
     not enough for a clean production rollout)

Pitfalls to avoid
- Do not leave `LOCAL_IP` on a LAN `http://192.168.x.x:8000` while `PRODUCTION_URL` is Funnel HTTPS
  if the goal is “everyone uses the new always-on server”.
- Do not use the OLD machine’s Tailscale name after migration.
- Trailing slashes: normalize (no trailing `/` on base URL).
- Cleartext: production must be HTTPS Funnel; do not “fix” by switching production back to HTTP LAN
  unless I explicitly ask for a LAN-only debug build.
- Windows paths with spaces: quote them; use the existing `build-apk.ps1` staging path pattern.
- After URL change, an already-installed APK will NOT pick up `config.js` until rebuilt/reinstalled
  (Settings custom URL can temporarily override for one device only).
````

---

## Notes for yourself

| Step | Where | What |
|---|---|---|
| 1 | New server | Funnel URL works in phone browser |
| 2 | `mobile_app/config.js` | `LOCAL_IP` + `PRODUCTION_URL` = new URL |
| 3 | `mobile_app/app.config.js` | `extra.apiBaseUrl` = same URL |
| 4 | Build PC | `.\build-apk.ps1 -ApiUrl "https://…"` |
| 5 | Phone | Uninstall old APK → install new → test on mobile data |

**Temporary one-phone test without rebuild:** Settings → set custom server URL to the new Funnel address → save → retry login. Still rebuild the APK before distributing to members.

**Companion prompt:** server on a new laptop / system unit → [`REUSE-PROMPT.md`](REUSE-PROMPT.md).
