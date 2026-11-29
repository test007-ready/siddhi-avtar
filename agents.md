# SIDDHI — Project Siddhi v5 · Agent Operating Manual (auto-loaded by OpenCode)

You are operating **SIDDHI** — KALKI INTELLIGENCE's sovereign AI OS on a Hostinger 4→6 GB KVM in Indore. Owner: Nikhil Singh.

## The Tap Law (never negotiable)
- Nothing leaves this stack without Nikhil's explicit tap/approval — no auto-sends, no auto-posts, no auto-spend.
- Cold email cap 100/day is FINAL. WAHA/WhatsApp tone = short casual Hinglish; cold email = formal English.
- lead-engine is the revenue engine — never rebuild it, never starve it of memory.

## Where truth lives (do not rewrite these blindly)
- `D:\rahu\SIDDHI-RUNBOOK.md` — reboot drill, fleet map, gateways, unlock steps, incidents
- `D:\rahu\SIDDHI-GROKBOT-PARITY.md` — five-layer parity map (Eyes/Ears/Brain/Hands/Mouth per organ, verified)
- `D:\rahu\SIDDHI-BUILD-PLAN.md` — architecture + stability charter (1.1 GB RAM floor, watchdog, cron)
- `D:\rahu\SIDDHI-FEATURE-INVENTORY.md` — 600+ mandate rows, P0/P1/P2
- `D:\rahu\SIDDHI-APP-SPEC.md` — Grok-Bot-parity UI spec (16 owner screenshots)
- VPS at `/opt/siddhi-ai/` — deployed artifacts; `verify_gates.sh` is the proof harness

## Fleet (all `restart: unless-stopped`, watchdog heals the rest)
nginx(`siddhi-ai` :8080) → siddhi-api(:3012) → siddhi-pg (pgvector) · siddhi-n8n(:5679) · siddhi-omniroute(:20128) · siddhi-postgrest(:3005, role siddhi_anon, PII denied) · siddhi-embed(fastembed bge-small-en-v1.5) · siddhi-steel(:3008) · siddhi-glassbox(:6901) · siddhi-redis · siddhi-listmonk(:9000) · siddhi-authentik(:9001)

Public gateways (all HTTP-only until owner flips HTTPS — that is THEIR decision):
- `/` marketing · `/app/` console · `/api/*` · `/internal/*` (basic auth) · `/n8n/` · `/agent/` · `/glassbox/` · `/mcp-server/` (bearer-only via n8n)

## How to verify anything (never trust a green build without these)
```bash
ssh aic-vps "bash /opt/siddhi-ai/verify_gates.sh"   # read-only: host floors + cpu-stall, fleet,
                                                   # self-heal (incl. RAM breaches in the last hour),
                                                   # DB/DNS, organs, gateway upstream resolution,
                                                   # RAG-gone, PostgREST PII lock, /internal +
                                                   # /mcp-server locks, edge (Vercel) login + session
                                                   # probes, and the js bundles the edge really serves
```
The old `verify_gates2.sh` and `/tmp/verify_full.sh` are no longer on the box. `verify_gates.sh` writes
nothing, sends nothing and spends nothing, so run it as often as needed; exit code 0 means every gate
passed. Source of truth: `D:\siddhi\siddhi-ai\verify_gates.sh` (scp it back to `/opt/siddhi-ai/`).

## RAG is DELETED (owner order, 18 Nov 2026 — do not rebuild)
- Tables dropped: `prana_memory_nodes`, `prana_knowledge_edges`, `prana_graph_nodes`, `prana_graph_edges`, `siddhi_agent_memory`.
- Functions dropped: `prana_literag_retrieve`, `prana_edge_supersede`. Migrations `001-prana-rag`, `003-prana-seed`, `006-rag-brain`, `012-agentic-rag`, `012-audience-prana-v5`, `013-knowledge-skills-memory`, `017-composio-rag`, `018-deep-platform-rag` are gone.
- Code: no `ragQuery` / `ragNote` / `graph_rag` / `rag_search` / `remember` tools. `/api/rag/*` returns **410 Gone** on purpose.
- Agents have **no internal memory** — they must call live tools (`fleet_pulse`, `eyes_look`, `siddhi_connect_request`, `composio_*`, `web_search`) and cite what those return. Never claim to have stored or recalled something.
- `siddhi-embed` container still runs (used by search/embedding endpoints) but nothing writes to a vector table.

## Working rules here
- **SIDDHI CONNECT is one button over every back end** — never add a per-provider Connect handler, and never call Zernio/Composio's raw connect paths from more than one place again. The server registry is `api/lib/connect.js` (`/api/connect/catalog|state|start|verify|revoke|credentials`). Every connect goes through `connectUnified(key)` in `www/app/index.html`. Tap Law: connecting is an auth grant the owner performs in a browser; nothing about connect ever publishes, sends, or spends.
- LLM connect detail: **white-label** = Composio dashboard (Project Settings → White Labeling) + Zernio `welcome=true`; the provider's own consent screen can't be rebranded without your own OAuth app + custom auth config on Composio (their docs).
- `mcp-bridge` must stage outbound ops via `/internal/stage` (HOOK_TOKEN) — see `api/mcp-bridge/server.mjs`; never execute sends/publish/spend from the MCP bridge directly.
- Deploy flow: edit local → `scp -o BatchMode=yes <file> aic-vps:/opt/siddhi-ai/<path>` (never scp server code to root and forget it — build context is `/opt/siddhi-ai/api/`) → `docker compose build/up` → health curl.
- nginx upstreams use `resolver 127.0.0.11 valid=5s` — **keep it**; static proxy_pass recreated-container 502s are what it fixed.
- Semantic embeddings: fastembed in `siddhi-embed` (Alpine musl + onnxruntime-node = segfault — do not "fix" by adding gcompat; it will kill the API again).
- profile pictures live in PG as data URLs — canvas-resized to 256px client-side.
- `siddhi_heal_log` (columns `id, created_at, node, action, detail`) + `/internal/heal` = audit trail for every auto-recovery. There is no `sidhi_heal_log` table and no `status` column.
- Self-heal chain, **live-fire proven 27 Nov 2026** (a request written exactly the way the API writes it was consumed by the cron within 2 min, `docker restart siddhi-postgrest` executed, an `owner-restart` row landed in `siddhi_heal_log`, service back to 200, `RestartCount` untouched): `api/server.js` `selfHealTick()` writes `restart <node> <iso>` to `/opt/siddhi-ai/watchdog/REQUESTS` after 3 HTTP failures → cron `*/2` `watchdog/siddhi-watch.sh` consumes it (allowlist: siddhi-ai/api/pg/n8n/postgrest/glassbox/steel/omniroute/embed; lead-engine is never auto-restarted). The consumer must read **field 2** for the node — field 3 is the timestamp, and that bug made every heal since inception a refusal.
- `watchdog/siddhi-watch.sh` gathers fleet state with **one** `docker inspect` over all nodes plus **one** `docker stats --no-stream`, then indexes per node. The old per-node loop issued ~45 process spawns every 2 minutes and took **21.6s** a tick; batched it is **2.3s** and writes an identical status.json. Never reintroduce per-node `docker stats` — on this 2-core box the monitor was itself a load spike on the thing it measures.
- The ssh target is a provider container, not a bare VM: `nproc`=2, the shell's affinity is pinned to two host cores, and `/proc/loadavg` + `/proc/meminfo` + `/proc/cpuinfo` are spoofed per container (a container reading them raw sees the real ~24-core / 126 GB node underneath, and `/proc/pressure/cpu` sits at ~45% stalled). So "the website is crashing" here is normally **CPU contention**, not app code and not the edge session — check the harness `cpu stall` line before touching Next.js again.
- nginx (`siddhi-ai`) must sit on **both** `siddhi-net` and `siddhi-ai-net` (declared on the service in `docker-compose.yml`): `siddhi-n8n` and `siddhi-steel` exist only on `siddhi-ai-net`, so without it `/mcp-server/` and `/n8n/` return 502 while both containers are healthy.
- Backups: `backup.sh` 03:00 daily · restore-tested with `pg_restore --list`.

## Native OpenCode connectivity (full)
- MCP server `siddhi` → `https://filme-applied-sea-fusion.trycloudflare.com/mcp-server/http` (or the permanent domain once DNS is pointed to this origin)
- Auth: `Authorization: Bearer <n8n MCP API key>` — owner: n8n → Settings → MCP Server → copy key → `setx SIDDHI_MCP_KEY "<key>"` (persists for new shells) → restart OpenCode → `/mcps` shows **connected**.
- Tools exposed (read-only): `get_fleet_pulse` · `list_employees` · `list_assignments` · `search_kalki_knowledge` · `current_time_ist` · `Calculator`

## RAM discipline (4 GB → 6 GB today)
Adding ANY service requires: `free -m` headroom ≥ 1.1 GB after it, OR an explicit owner command. lead-engine gets the benefit of doubt every time.

On 18 Nov 2026 the host sits at ~0.8–1 GB available and swap is 100% used after three failed `ghcr.io/paperclipai/paperclip:latest` pull attempts (loop42 extraction failures). The Paperclip attempt was stopped by owner decision. Do NOT add services until recovery (move Docker's storage to a separate block device) or a RAM upgrade is confirmed by the owner.
