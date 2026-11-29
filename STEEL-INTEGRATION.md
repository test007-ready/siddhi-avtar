> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# Steel Browser (ghcr.io/steel-dev/steel-browser) — Integration Notes for SIDDHI

Research date: 2026-11-15. Sources: github.com/steel-dev/steel-browser (main branch: `api/src/...`, Dockerfile, docker-compose.yml, .env.example), docs.steel.dev (sessions-api, embed-sessions, self-hosting). Apache-2.0. Steel Local (self-hosted) = **1 concurrent browser per container**, no managed stealth/CAPTCHA/credentials/Files API/MCP (those are Steel Cloud).

Caveat: Steel self-host is a **single active browser** per instance — sessions are not multi-tenant. `POST /v1/sessions` does not queue; if a browser exists with a dissimilar config it is shut down and relaunched; with identical config it reuses the browser and refreshes the primary page, but still mints a **new session id**.

## 1. REST API endpoints (all under `/v1` unless noted)

Base URL (self-host): `http://127.0.0.1:3008` → container port 3000. No authentication on any route. Swagger UI: `http://127.0.0.1:PORT/documentation`.

| Method | Path | Body | Response (2xx) |
|---|---|---|---|
| GET | `/v1/health` | — | `{"status":"ok"}` (503 `{"status":"service_unavailable"}` if browser not running) |
| POST | `/v1/sessions` | CreateSession JSON (below) | `SessionDetails` (200) |
| GET | `/v1/sessions` | — | `{"sessions":[SessionDetails, ...]}` (active first, then past, newest last; in-memory only) |
| GET | `/v1/sessions/:sessionId` | — | `SessionDetails` (returns synthetic "released" object for non-active ids) |
| GET | `/v1/sessions/:sessionId/context` | — | `SessionContext` = `{cookies:[...], localStorage:{domain:{k:v}}, sessionStorage:{...}, indexedDB:{...}}` |
| POST | `/v1/sessions/:sessionId/release` | — (id is **ignored**; releases the single active session) | `{"success":true, ...SessionDetails}` |
| POST | `/v1/sessions/release` | — | same as above (bulk release; same single-session semantics) |
| GET | `/v1/sessions/debug` | query: `showControls, theme=dark\|light, interactive=true, pageId?, pageIndex?` | HTML page (the live viewer, see §2) |
| GET | `/v1/sessions/:id/live-details` | — | `{pages:[{id,url,title,favicon}], browserState:{...}, websocketUrl, sessionViewerUrl, sessionViewerFullscreenUrl}` |
| POST | `/v1/sessions/scrape` | `{url?...}` (quick action on current session; `/v1/scrape` for one-shot w/ `{url,delay}`) | scrape result |
| POST | `/v1/sessions/screenshot` | screenshot opts | `{image: "<base64>"}` |
| POST | `/v1/sessions/pdf` | pdf opts | PDF payload |
| POST | `/v1/sessions/:sessionId/commands` | `{commands:[{command, ...}]}` (only with `ENABLE_COMMANDS_API=true`) | snapshot/command results |
| WS | `/v1/sessions/cast` | query `?pageId=` or `?pageIndex=` | live screencast stream (used by viewer) |
| WS | `/` (any unmatched upgrade path) | — | proxied to CDP (Chrome DevTools Protocol) on container :9222 |
| * | `/ui/*` | — | static UI SPA (production image); `/` redirects browsers → `/ui`, returns `{message,ui}` to curl |

CreateSession body (all optional except none required):
```json
{
  "sessionId": "uuid",            // reserve id before launch (optional)
  "proxyUrl": "user:pass@host:port",
  "userDataDir": "/abs/path",     // chrome profile dir; default: $CHROME_USER_DATA_DIR || $TMPDIR/steel-chrome
  "persist": true,                // uses app-root ./user-data-dir instead of tmpdir
  "sessionContext": { "cookies": [...], "localStorage": {"https://x.com": {"k":"v"}} },
  "dimensions": {"width":1280,"height":800},
  "headless": true,               // default from CHROME_HEADLESS (default true); headful streams via WebRTC
  "userAgent": "...", "timezone": "...", "blockAds": true,
  "optimizeBandwidth": true | {"blockImages":true,"blockMedia":true,"blockStylesheets":false,"blockHosts":[],"blockUrlPatterns":[]},
  "isSelenium": false, "fullscreen": false,
  "skipFingerprintInjection": false,
  "deviceConfig": {"device":"desktop"|"mobile"},
  "userPreferences": {...}, "extra": {...}, "credentials": {...}   // credentials: Steel Cloud only, ignored locally
}
```
SessionDetails (response shape; also what `/v1/sessions` returns wrapped in `{sessions:[...]}`):
```json
{"id":"uuid","createdAt":"iso","status":"live|idle|released|failed","duration":0,"eventCount":0,
 "dimensions":{"width":1920,"height":1080},"timeout":0,"creditsUsed":0,
 "websocketUrl":"ws://HOST/",            // pass to puppeteer connectOverCDP / playwright connectOverCDP
 "debugUrl":"http://HOST/v1/sessions/debug",
 "debuggerUrl":"http://HOST/v1/devtools/inspector.html",
 "sessionViewerUrl":"http://HOST/",
 "userAgent":"...","proxy":"","proxyTxBytes":0,"proxyRxBytes":0,"solveCaptcha":false,
 "isSelenium":false,"deviceConfig":{...}}
```
Notes: `timeout` semantics (default 300000 ms) are a **Steel Cloud** feature; the self-hosted `SessionService` never auto-releases — sessions live until release or browser death. `releaseReason`/inactivityTimeout do not exist in self-host. Credits fields always 0 locally.

## 2. Live viewer URL pattern

- `debugUrl` (returned per session, and visible in `GET /v1/sessions`) is the viewer: `http(s)://<DOMAIN-or-HOST>/v1/sessions/debug`. Query params: `theme=dark|light`, `interactive=true|false` (default true; set `false` for watch-only), `showControls=true|false`, `pageId=<targetId>` or `pageIndex=N`, and (added by the UI) `clipboardBridge=true`.
- It renders an EJS page (`live-session-streamer.ejs`) that screencasts via WS `/v1/sessions/cast` and accepts mouse/keyboard when `interactive`. Headful sessions stream via WebRTC/H.264 (25fps) — same `debugUrl`, Steel picks the mode; legacy headless uses Chrome screencast.
- The bundled SPA lives at `/ui` — it shows the **single active session** (rail + stage + console + DevTools dock). `/` → 302 → `/ui` for browsers. `sessionViewerUrl` in the API response is just the base URL (`/`). Fullscreen viewer URL pattern used by live-details: `<sessionViewerUrl>?showControls=false`.
- **Self-host viewer targets the one active session** — there is no per-id viewer URL. To point a user at "the current session", link `http://host:3008/ui` or `.../v1/sessions/debug?interactive=false`. If your app runs one Steel container per user, each gets its own viewer link.

## 3. sessionContext persistence

- Capture (only from a **live** session, before release): `GET /v1/sessions/:id/context` → JSON `{cookies[], localStorage{origin:{k:v}}, sessionStorage{...}, indexedDB{...}}`. Cookies are CDP `Storage.getCookies` (full CDP cookie objects: domain/path/expires/sameSite/partitionKey…). localStorage/sessionStorage are read from the profile's LevelDB under `userDataDir` (via `ChromeContextService`) merged with per-page `Storage.*` extraction, keyed by origin.
- Restore: POST the exact same JSON object as `sessionContext` in `POST /v1/sessions`. Injected on new documents via `Page.addScriptToEvaluateOnNewDocument` + cookie priming before first navigation.
- Works for cookie/JWT(localStorage) auth only; treat context JSON as a secret; capture before `release`.
- Alternative: `userDataDir` + `persist:true` keeps a profile directory on disk (app-root `./user-data-dir`); mount it as a volume to survive container restarts. Steel Cloud has Profiles API — **not** available self-hosted.

## 4. Env vars & volumes

Env (zod-validated, `api/src/env.ts`): `HOST` (0.0.0.0), `PORT` (3000), `DOMAIN` (public base, used for `debugUrl`/`websocketUrl` — **set this to your proxied hostname or viewer links point at localhost**), `USE_SSL` (true→https/wss URLs), `CDP_DOMAIN` (for devtools URL; else DOMAIN; else HOST:`CDP_REDIRECT_PORT`), `CDP_REDIRECT_PORT` (entrypoint forces **9223**; nginx :9223 → chrome :9222), `CHROME_HEADLESS` (default true), `CHROME_EXECUTABLE_PATH`, `CHROME_USER_DATA_DIR`, `CHROME_ARGS` / `FILTER_CHROME_ARGS` (space-split), `DISABLE_CHROME_SANDBOX` (auto-on when uid=0 — typical in Docker), `CHROME_USER_DATA_DIR`, `DEFAULT_HEADERS` (JSON), `DEFAULT_TIMEZONE`, `PROXY_URL`, `KILL_TIMEOUT` (default 0), `LOG_STORAGE_ENABLED`/`LOG_STORAGE_PATH` (duckdb logs, e.g. `/data/logs/browser-logs.duckdb`), `ENABLE_COMMANDS_API` (default false), `DEBUG=true` (verbose entrypoint), `ENABLE_CDP_LOGGING`, `DEBUG_CHROME_PROCESS`, `DOMAIN` for self-hosted viewer links. `.env.example`: `DOMAIN`, `CDP_DOMAIN`, `API_URL` (UI container only).
Volumes: `/app/.cache` (PUPPETEER_CACHE_DIR), `/files` (download dir, 100MB/session cap), `/tmp/steel-browser-exports` (compose `exports`), `/data/logs` (duckdb), `./user-data-dir` (persist), and **`/dev/shm`**.
Ports: **3000** (API+UI+WS upgrade) and **9223** (devtools redirect; `--disable-dev-shm-usage` and `file://` URL blocklist are baked in). Neither has auth.

## 5. Health endpoint

`GET /v1/health` → `{"status":"ok"}` when Chrome process alive, else **503** `{"status":"service_unavailable"}`. (docker-compose healthcheck uses exactly this; README's `/api/health` is stale.) Root `/` also proves the server is up (redirects browsers to `/ui`; JSON for curl). No readiness/liveness split; no metrics endpoint.

## 6. Common failure modes on small VPS

- **/dev/shm too small (default 64MB)** → Chrome renderer crashes / tabs die silently. Steel passes `--disable-dev-shm-usage` already (uses /tmp instead), but /tmp must have space; still prefer `shm_size: 256m` + `tmpfs /tmp` and ≥1–2 GB RAM per browser. Recs: 4 GB total RAM, 10 GB disk (docs.steel.dev self-hosting).
- **Running as root** → Steel auto-adds `--no-sandbox --disable-setuid-sandbox --no-zygote` (uid==0 check). Don't disable that check unless you know the sandbox works.
- **`DOMAIN` unset** behind nginx → `debugUrl`/`websocketUrl` point at `localhost:PORT` and remote viewers/Puppeteer links break. Set `DOMAIN=steel.example.com` (and `USE_SSL=true`).
- **WebSocket upgrade not proxied** → viewer page loads but stays blank/"connecting"; CDP clients hang. nginx needs `Upgrade`/`Connection` headers + long `proxy_read_timeout` for `/v1/sessions/cast`, `/v1/sessions/debug` loads HTML but the WS is the data path; Chrome devtools WS on 9223 needs same treatment.
- **Extension/CRX failures, fingerprint generation** — fingerprint dataset can throw; Steel falls back to relaxed options (logs WARN). Fine.
- **Chrome not found** → `/usr/bin/chromium` missing (node image w/o chromium) or `CHROME_EXECUTABLE_PATH` wrong; container boots but `POST /v1/sessions` 500s and `/v1/health` stays 503.
- **Memory pressure** → headful Chrome eats 300–800MB; swap thrash on 1–2GB VPSes → launch timeout 60s → 500 from `/v1/sessions`. Keep `CHROME_HEADLESS=true` for unattended work; one session at a time.
- **Zombie/orphan chrome**: `tini` is PID 1 and reaper; ensure container not run with `--init=false` hacks; `KILL_TIMEOUT=0` means no idle killer — release explicitly.
- **Recording dir fills**: recordings maxBytes 64MB in-memory; files cap 100MB/session; clean `/tmp` periodically.
- **Timezone fetch hangs**: `TimezoneFetcher` calls external geo service on launch; without network egress it logs a warning and falls back — not fatal.

## 7. Proposed minimal SIDDHI integration (3 endpoints)

Backend (FastAPI/bridge) calls Steel at `http://127.0.0.1:3008` only from localhost:
1. `POST /api/steel/start` → `POST /v1/sessions {headless:false, dimensions:{width:1600,height:900}, timeout n/a}` → returns `{session_id, viewer_url: <public_base>/v1/sessions/debug?interactive=true}`. Reserve `sessionId` (uuid) so the job row can be written before launch.
2. `GET /api/steel/sessions` → `GET /v1/sessions` → return `{sessions:[{id,status,createdAt,duration,debugUrl}]}` (self-host returns only the 1 active + past in-memory list; label it "current").
3. `POST /api/steel/release` → `POST /v1/sessions/:id/release` → `{success:true}`. Note self-host ignores `:id` — releases the active session; do not call while another job is mid-run.

Wrapper rules: one Steel session at a time per SIDDHI worker; store `{session_id, user, started_at}` in the DB; always release in a `finally`; surface `debugUrl` to the user via nginx (below) gated by basic auth; treat `sessionContext` JSON as credential material (encrypt at rest, never log).

## 8. nginx reverse-proxy block (user-facing viewer)

```nginx
# steel.example.com — SIDDHI Steel viewer (basic auth, WS upgrade)
server {
  listen 443 ssl;
  server_name steel.example.com;
  # ssl_certificate / ssl_certificate_key ...

  auth_basic           "SIDDHI Steel";
  auth_basic_user_file /etc/nginx/.htpasswd-siddhi;

  # API + UI + live WS (3008 -> container :3000)
  location / {
    proxy_pass         http://127.0.0.1:3008;
    proxy_http_version 1.1;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Real-IP         $remote_addr;
    proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto $scheme;
    # WebSocket upgrade (viewer stream /v1/sessions/cast, CDP passthrough)
    proxy_set_header   Upgrade           $http_upgrade;
    proxy_set_header   Connection        $connection_upgrade;   # map in nginx.conf: default upgrade; '' keep-alive;
    proxy_read_timeout 86400;
    proxy_send_timeout 86400;
    proxy_buffering    off;
    proxy_request_buffering off;
  }
}
```
Hardening notes: **do not proxy container :9223** publicly (raw CDP = full browser control). Basic auth on top because `debugUrl` is unauthenticated by design; or put the viewer behind SIDDHI's own session cookie (`auth_request`) instead of htpasswd. Set `DOMAIN=steel.example.com` + `USE_SSL=true` on the container so generated `debugUrl`/`websocketUrl` match. Optionally `location /v1/devtools/ { deny all; }` to hide raw DevTools. `frame-ancestors` CSP if embedding `/v1/sessions/debug` in the SIDDHI dashboard iframe.

## 9. Quick verification

See `siddhi-ai/workers/steel-probe.sh` — checks port, `/v1/health`, creates a session, prints id + viewer URL, lists sessions, releases, prints PASS/FAIL.

## Appendix: self-host vs cloud (steel-local-vs-steel-cloud)

Concurrency 1 vs 10/100/1000+ · stealth limited vs advanced · CAPTCHA solving none vs yes · proxies BYO vs managed · credentials not supported · Files API n/a · Commands API off by default (`ENABLE_COMMANDS_API=true`) · MCP n/a · sessions in-memory only · no auto timeout/inactivity release.
