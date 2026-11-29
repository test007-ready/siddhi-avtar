# SIDDHI — EXECUTION PLAN → OUTCOME (18 Nov 2026)

## Scope: Paperclip install + SIDDHI CONNECT consistency + verification gates

## Paperclip outcome: STOPPED (owner decision, 18 Nov). Here's what happened.

The `ghcr.io/paperclipai/paperclip:latest` image cannot be extracted on loop42:

| Attempt | Failure |
|---|---|
| #1 | `mkdir .../opt/paperclip-runner/provider-pack/provider-assets/copilot/.../preloads: no such file or directory` |
| #2 | `open .../opt/paperclip-runner/provider-pack.archives/55.tar.zst: no such file or directory` (same sub-tree) |
| #3 | `docker pull` retried, same failure class |

Not retry-worthy — the pattern is stable. Not a disk problem (66% disk used, inodes 22%). It's the mount+snaphotter on loop42.

**The single fix is a larger / different filesystem for `/var/lib/docker`** (a proper block device or a fresh ext4 mount on the Proxmox side). That's a host-level operation. With it, this Compose can be started immediately: services are committed, secrets generated, nginx :3211 with founder basic-auth already in place, tunnel unit committed but disabled by your choice.

**Nothing Paperclip-specific is running** — no container, no published port other than founder auth on 3211 (which returns 401 unauthenticated / 502 until paperclip exists), tunnel disabled. Only the definitions remain in place for a future attempt.

## A. Paperclip (the new service)
A1. Pull `ghcr.io/paperclipai/paperclip:latest` — verify image size, `latest` maps to release.
A2. CREATE `paperclip` database? NO — embedded PostgreSQL chosen deliberately (zero extra pg process config, same as reference Docker deployment).
A3. Compose additions (`docker-compose.yml`):
    - `siddhi-paperclip`: image, `/paperclip` volume `paperclip-data`, bind `127.0.0.1:3211`, env: `BETTER_AUTH_SECRET`, `PAPERCLIP_TOOL_ACTION_SIGNING_SECRET`, `PAPERCLIP_TELEMETRY_DISABLED=1`, `DO_NOT_TRACK=1`, `PAPERCLIP_PUBLIC_URL=https://<tunnel>.trycloudflare.com`, `HOST=0.0.0.0`; `mem_limit=768m`, restart yes, `stop_grace_period: 90s`.
    - `siddhi-mcp` (the MCP bridge): reuse `siddhi-ai-siddhi-api` image, `command: node /src/mcp-bridge/server.mjs`, `PORT=3900`, env `SIDDHI_MCP_KEY`, `SIDDHI_API_URL=http://siddhi-api:3100`, `SIDDHI_SRC_DIRS=/src`, `HOOK_TOKEN`, `SIDDHI_MCP_TAP=outbound`, `/opt/siddhi-ai/api:/src:ro`, `mem_limit=256m`. NO host port exposed.
A4. Rotate `SIDDHI_MCP_KEY`: `openssl rand -hex 32` → into `.env`; the bridge uses it to satisfy Paperclip "It wants a key".
A5. nginx: add `server { listen 3211; auth_basic "Paperclip — founder only"; ... proxy_pass http://siddhi-paperclip:3100; upgrade headers }`; map `3211:3211`; reload nginx; curl basic-auth-check with and without creds.
A6. Second cloudflared tunnel as `siddhi-paperclip-tunnel.service` — http://127.0.0.1:3211; capture URL; never unauthenticated.
A7. Verify: nginx 3211 returns 401 unauth / 200 with founder creds; Paperclip container healthy; `docker ps`; RAM headroom ≥ 1.1 GB after start; disk OK; API still healthy.
A8. Hand owner: URL + founder basic-auth + claim link `http://127.0.0.1:3211/invite/…` flow — owner claims CEO in browser. NO agent keys entered by me — Tap Law.
A9. MCP connector (Point A8 → Paperclip): owner (or me with owner's ok) pastes MCP URL+key in Paperclip UI → read-only + ask-first write policy.

## B. SIDDHI CONNECT consistency (CONFIRMED issues from audit)
B1. Deployed API verified: `/api/connect/*` shape, catalog totals 144, dupes 0, modes {oauth:124, guide:11, code:1, installed:5, credentials:1, shop-domain:1, choice:1}, credentials 400-on-missing-key fixed.
B2. `.env` `GOOGLE_REDIRECT_URI` stale tunnel hostname → **fix requires owner to add permanent domain to Google Cloud console** — flagged; not auto-changed (cannot fabricate permanent domain).
B3. sw.js cache version — bump to force clients to refetch connect registry. Read sw.js and bump.
B4. Zero-console-error check + tile end-to-end in browser preview after bump.

## C. Expert gates (must be green)
C1. `connect` endpoints: all HTTP 200s, corrupt-body safe.
C2. `/internal/stage` still 401 without bearer (already verified) — re-verify after API restart.
C3. siddhi-api health; docker ps statuses; mem/swap; disk; no `restart-loop` containers.
C4. siddhi-pg still healthy; lead-engine untouched.
C5. Postgres list siddhi_* tables unchanged; staged ops id=5 still recorded executed.
C6. Report: what is verified live, what only the owner can do.

## D. Owner-only (no agent may do these)
D1. Claim Paperclip CEO (browser, first click).
D2. Create agent keys (Anthropic/OpenAI/etc.) for agents.
D3. Point permanent domain at server; DNS + HTTPS.
D4. Composio White-Label in project dashboard (Branding/Styling/Logo).
D5. Google Cloud console → Authorized redirect URIs → permanent URL.
D6. Telegram connect (bot admin + 15-min code) — needs the owner's hands.
