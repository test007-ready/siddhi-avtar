> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI — Operations Runbook (verified 2026-11-15, rebuilt & reconfirmed after 4→6 GB upgrade)

Hostinger KVM `vps-fl2c` · Debian 12 · 2 vCPU · **6 GB** · 60 GB · root@162.19.81.122:20073 · SSH alias `aic-vps`
**Golden rule: the revenue engine (lead-engine) is never sacrificed for a deploy.**

---

## 0. First 3 commands after ANY reboot

```bash
systemctl is-active docker          # must be "active" — it is enabled; starts itself ~20 s after boot
docker ps --format '{{.Names}} {{.Status}}' | sort
bash /opt/siddhi-ai/watchdog/siddhi-watch.sh   # prints "tick ok · N/N healthy", auto-heals exited nodes
```

If Docker is inactive after boot: `systemctl start docker` — containers are all `restart: unless-stopped`; they come back by themselves (verified 12:52 boot: all 18 up, lead-engine healthy in <30 s).

## 1. Fleet map (what runs)

| Service | Caps | Purpose | Port (127.0.0.1) |
|---|---|---|---|
| siddhi-ai | 128 MB | nginx PWA + gateways | 8080 |
| siddhi-api | 450 MB | zero-dep Node control plane v0.6.0 | 3012 |
| siddhi-pg | 320 MB · shared_buffers=192MB, work_mem=16MB | Postgres 16 + pgvector (BM25 + halfvec(384)) | — |
| siddhi-n8n | 1200 MB | n8n 2.46.6 · workflows `siddhi-audit-v1`, MCP Server `FVwR9eQsDkLj0szc` | 5679 |
| siddhi-omniroute | 1200 MB | LLM gateway (1.6 B free tokens/mo claim) | 20128 |
| siddhi-postgrest | 150 MB | REST over whitelist role `siddhi_anon` | 3005 |
| siddhi-embed | 450 MB | fastembed bge-small-en-v1.5 · 384 dims | internal |
| siddhi-steel | 1200 MB | Steel Browser · agent-computer sessions | 3008 |
| siddhi-glassbox | 1024 MB | Xvfb+noVNC+Firefox · human-takeover desktop | 6901 |
| siddhi-redis | 128 MB | Authentik broker | — |
| siddhi-listmonk | 150 MB | Go email engine (sends need SMTP creds) | 9000 |
| siddhi-authentik-server/worker | 512/350 MB | SSO / OIDC / forward-auth (MIT) | 9001 |
| lead-engine-* | (revenue) | **do not touch** | 3010/5678 |
| searxng | 192 MB | AGPL meta-search (shared, read-only) | 8888 |

Total cap ≈ 4.9 GB of 6 GB; resident usage ~3.1 GB. Caps are ceilings, not reservations — raise them as needed; never below current.

**Compose-aborted ghost containers:** when a recreate is interrupted (e.g. invalid `memswap < mem_limit`), the old containers are removed anyway and replacements come up with hash-prefixed ghost names the watchdog never recognizes — 9/11 forever. Fix: `docker rm -f` the ghosts, `docker compose up -d <services>`, confirm `sidhi_heal_log` + `status.json` show 11/11.

## 2. Founder gateways (all behind Basic Auth on the same .htpasswd)

| Path | Backs to | Notes |
|---|---|---|
| `/app/` | console PWA | public inside KALKI tunnel, noauth (it's the product UI) |
| `/n8n/` | siddhi-n8n (`N8N_PATH=/n8n/`) | editor + OAuth flows · **basic auth** |
| `/agent/` | siddhi-steel | live browser viewer · WS · **basic auth** |
| `/glassbox/` | siddhi-glassbox | noVNC desktop · WS · **basic auth** |
| `/internal/status(.json)` `/internal/leads` `/internal/heal` `/internal/request_restart` | siddhi-api | basic auth |

nginx uses `resolver 127.0.0.11 valid=5s` everywhere — **recreating any container can never stale the proxy again** (that's what caused yesterday's 502s).

## 3. Unlocks that are owner-only 30-second actions (passwords NOT in chat)

1. **OmniRoute brain** — open `http://127.0.0.1:20128` on the VPS (`n8n` tunnel/ssh -L), log in (`OMNI_PASS` in `/opt/siddhi-ai/.env`), create an API key → add `OMNI_API_KEY=...` to `.env` → `docker compose up -d --force-recreate siddhi-api`. Brain chat upgrades from `local-rules` (labeled fallback) to OmniRoute.
2. **MCP Server key** — n8n at `/n8n/` → Settings → MCP Server → copy API key → paste into the MCP client (OmniRoute "tools" / Claude Desktop / etc.). The MCP endpoint is already **live, enabled and auth-gated**: `POST /mcp-server/http` returns `tools/list` (6 Ashta-Siddhi tools, read-only) once called with `Authorization: Bearer <key>`.
3. **Razorpay / Google / Meta / GBP** — external business verification, weeks; nothing to wire tonight.
4. **Listmonk SMTP** — admin at `http://127.0.0.1:9000` (user `nikhil`, password in `/opt/siddhi-ai/.listmonk_admin.txt`, chmod 600) → Settings → SMTP → add provider credentials.
5. **Authentik first run** — `http://127.0.0.1:9001` → bootstrap admin (`AUTHENTIK_BOOTSTRAP_EMAIL` + `AUTHENTIK_BOOTSTRAP_PASSWORD` in `.env`) → create app/flow for forward-auth.

6. **OAuth connect (in-console)** — Google Calendar is pre-registered: `/api/plugins/oauth/start?provider=google_calendar` → 302 → Google consent → `/api/plugins/oauth/callback` → AES-256-GCM token into `siddhi_plugin_credentials` → registry flips `connected` → popup closes back into `/app/`. Without env vars the start returns `needsSetup` + exact Google Console steps. Add providers in `OAUTH_PROVIDERS` (server.js). Users never leave SIDDHI except Google's own consent screen — and even that opens from inside the console.
7. **OpenCode native** — `D:\rahu\opencode.jsonc` registers remote MCP `siddhi` → `https://<tunnel>/mcp-server/http` (nginx → siddhi-n8n, bearer enforced, never anonymous). `AGENTS.md` auto-loads as project instructions. One key unlocks all: n8n → Settings → MCP Server → copy key → `setx SIDDHI_MCP_KEY "<key>"` → restart OpenCode → `/mcps` → **connected** → tools: `get_fleet_pulse, list_employees, list_assignments, search_kalki_knowledge, current_time_ist, Calculator`.

## 4. Self-healing (proven by live-fire)

`siddhi-watch.sh` (cron `*/2`, flock, RAM floor 1100 MB, disk 85 %):
- exited/dead node → `docker start` + audit row `auto-start`
- unhealthy (×3, PG excluded) → `docker restart` + audit `auto-restart`
- both paths log to `/opt/siddhi-ai/watchdog/heal.log` **and** PG `siddhi_heal_log`; last 100 lines served at `/internal/heal`
- restart allowlist: `siddhi-ai|siddhi-api|siddhi-pg|siddhi-n8n|siddhi-postgrest` (REQUESTS file)
- backup `0 3 * * *` (`backup.sh`, 7-day retention, restore-tested 62 TOCs)

**Live-fire proof (this session):** `docker stop siddhi-api` → watchdog restarted it in <2 min → PG rows `12:18:03`, `12:18:50 auto-start`.

## 4.5 THE LOOP-42 I/O STORM (2026-11-17) — never build heavy on this box

Root filesystem is a **loop device** (`/dev/loop42`, 59G, 72% used). Any heavy install/build (docker apt, pip, large npm) craters the fleet into D-state: `load average` spikes 10-60+, loopback HTTP and the docker API stall, watchdog restarts flap healthy containers.

Rules learned the hard way:
- **One docker job at a time.** Never `docker compose up -d --build` two services in parallel.
- **Vendor npm deps and install offline.** `npm pack <pkg>` on a workstation with clean network, copy the `.tgz` into the build context, reference it as `"pkg": "file:vendor/x.tgz"`, `COPY vendor /app/vendor` before `npm install --production --no-audit --no-fund`. Registry-through-dockerd hangs forever on this box.
- Before any build: `uptime` — if 1-min load > 15, do NOT build; wait for it to drain.
- Container restarts are cheap, builds are not. Prefer `docker cp` + `docker restart` for `.js` hot-patches (API runs from image: `docker cp file.js siddhi-api:/app/lib/x.js && docker restart siddhi-api`).
- If docker API hangs: `curl --unix-socket /var/run/docker.sock /_ping` is the liveness check. If containers live but API slow — wait, don't `systemctl restart docker` (needless fleet-wide blip).
- Steel CDP from siddhi-api: Steel rejects non-localhost Host headers → `chromium.connectOverCDP('ws://siddhi-steel:3000/', { headers: { Host: 'localhost:3000' } })`.
- SearXNG at `http://searxng:8080` (json format on, engine-tuned for lead discovery) — reached over shared lead-net; never duplicate it into siddhi-ai compose (that exact latent duplicate is what caused compose recreate conflicts).


## 5. Prana-RAG (semantic)

`prana_memory_nodes` — BM25 (`content_tsv` GIN) + `halfvec(384)` HNSW. Embedder = `siddhi-embed` (bge-small-en-v1.5). Query = RRF hybrid: `?query=...` on `/api/rag/query` returns `mode:'hybrid-rrf'` with Reciprocal Rank Fusion scores. Backfill with `POST /api/rag/reembed` (limit 50/call). Latest check: **13/13 nodes embedded; hybrid query returns relevant KALKI hits for paraphrase queries.**

## 6. Browsers / agents

- **Steel**: `POST /api/steel/start {employee_slug, url}` → session row in `siddhi_browser_sessions`; viewer at `/agent/` (basic auth); one active session per container; `POST /api/steel/release` closes it (PG row → released).
- **Glass-Box**: `/glassbox/` → noVNC at `vnc.html` (x11vnc has **no password by design** — only reachable through basic auth; do not expose 6901 directly).
- Employees can be given browser power from the console: employee profile → "🌐 Agent Computer".

## 7. Incidents

| Symptom | Fix |
|---|---|
| 502 from a gateway | should be impossible now (resolver+DNS); if seen: `docker exec siddhi-ai nginx -s reload` |
| Node unhealthy ×3 | watchdog restarts; check `/internal/heal` and `docker logs <node>` |
| n8n workflow missing after crash | `docker exec siddhi-n8n n8n list:workflow`; re-publish: `n8n publish:workflow --id=<id>` |
| `.htpasswd` perms | keep 644 (nginx must read it) — 600 broke Basic Auth once |
| Backup restore drill | `docker exec siddhi-pg pg_restore --list < dump` (62 TOCs ✓) |
| PostgREST 42501 for leads | by design — `siddhi_anon` whitelist; grant nothing else |
| Crash-looping listmonk/authentik | run `--install` (listmonk) / drop+recreate its DB (authentik, empty only) |

## 8. RAM question (6 GB now — plan for 8 GB for the SAP-tier pitch)

6 GB works: ~3.2 GB in use today; SAP-grade claims (full Glass-Box farm + Camoufox + Kasm-style multi-tenant) want **8 GB**. Upgrade path: Hostinger plan → rescue backup → resize → repeat §0.
