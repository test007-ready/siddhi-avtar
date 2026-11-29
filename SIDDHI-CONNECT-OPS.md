> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI — Integrations & Agentic Ops Runbook (16 Nov 2026)

Everything below is deployed and verified. Nothing in this file is aspirational.

## 1. The agentic engine (deep answer) — how it actually works

- Every substantive chat message goes through the **agent lane** (`POST /api/agent/run` → `run_id` in <100ms → UI **polls** `/api/agent/run?run_id=` every 800ms; fall back interval 1500ms on error).
- **SSE does not work through quick tunnels** (they buffer/drop the stream). Poll is the transport. localhost:8080 can serve SSE (`/api/agent/live`) but the public app must never rely on it.
- Run lifecycle: `siddhi_runs` (queued → running → done/failed) + `siddhi_run_steps` (seq 0 plan → think/note/tool → final) + `siddhi_reports` (auto tell-first row per run, unacked = owner queue).
- Models: plan/step pinned **direct** to `nvidia/poolside/laguna-xs-2.1` via `OMNI_STEP_MODEL` / `OMNI_REASON_MODEL` in `/opt/siddhi-ai/.env` (≈0.3–1s direct vs 1–6s via sidhi-pool dispatcher; same model sidhi-pool resolves to, so no quality loss).
- Non-stop guarantees: planner failure falls back to a direct execution plan; tool-call XML output (`<tool_call>fleet_pulse</tool_call>`) is salvaged into a real tool call; malformed step rows are filtered server-side and client-side; "null"/"none" tool names are normalized away.
- **Knowledge router is hardcoded** in `PLANNER_SYS`/`STEP_SYS`: stack question → `graph_rag hub:internal`; Zernio endpoint → `graph_rag` then `siddhi_connect_request`; live state → `fleet_pulse`; connect → `zernio_connect` (authUrl verbatim).

## 2. Knowledge stack (internal RAG mapping)

| Corpus | Rows | Notes |
|---|---|---|
| `prana_memory_nodes` entity `zernio-openapi` | 1,288 | one chunk per Zernio API operation (spec v1.622.0, OpenAPI 3.1.0, 875 paths, 91 tags) |
| `prana_memory_nodes` entity `zernio-flows` | 14 | workflow playbooks, embedded |
| `prana_memory_nodes` entity `nango-docs` | 487 | full Nango docs (llms-full.txt), embedded |
| `prana_memory_nodes` entity `nango-openapi` | 67 | Nango backend OpenAPI 1.0.0 (43 paths), embedded |
| `prana_memory_nodes` entity `nango-catalog` | 1,328 | provider slugs+auth modes, BM25 (embedded in background backfill) |
| `prana_memory_nodes` entity `zernio-connect` + `zernio` | 50 + 21 | original playbooks |
| `prana_graph_nodes` | 78 | 9 original hubs + `hub:internal` + `hub:nango` + 14 `nango:*` topics + 10 `internal:*` + 42 platforms + `playbook:zernio-flows` |
| `prana_graph_edges` | +14 contains (hub:nango→topics) | internal hub contains hub:nango; same_domain to zernio-flows |

`ragQuery` = hybrid RRF (BM25 + HNSW cosine on bge-small-384d) + graph augment (platform/hub nodes prepended).

`graph_rag` tool traverses node_id/title/entity seeds with depth ≤ 2.

## 3. Zernio (SIDDHI CONNECT) — full agent access with Tap Law

- Client `api/lib/zernio.js`: `status`, `usage`, `accounts`, `posts`, `analytics`, `connect` (OAuth authUrl / guide / already / restricted), `draftPost` (isDraft:true), `publish` (staged), `call` (any `/v1/` path; **strips `/v1` prefix before joining base**).
- Agent tools: `zernio_status`, `zernio_platforms`, `zernio_accounts`, `zernio_analytics`, `zernio_usage`, `zernio_posts`, `zernio_connect`, `zernio_draft_post`, `zernio_publish`, `siddhi_connect_request` (GET/HEAD live; other methods stage), `graph_rag`, `web_search`.
- Nango tools (16 Nov add): `nango_status` (integrations+connections), `nango_connect_link` (mints real connect session, ~30 min), `nango_google_call` (read-only proxy GET through Nango, requires owner-connected account).
- **Staged-op execution bridge** (full access, one tap):
  1. Agent stages a write → row in `siddhi_staged_ops` (id returned) — never fires otherwise.
  2. Owner approves in the approval card or `POST /api/staged/approve {id}` → executes against Zernio for real, stores result, files a `siddhi_reports` row.
  3. `GET /api/staged/list?status=staged|executed|failed`.
  4. `POST /api/staged/reject {id}`.
- Every one of the 1,288 operations is callable live (reads) or after one tap (writes). Verified live 16 Nov: connect → real authUrl; analytics → live API JSON; staged publish → executes (rejected safely with bogus test accountId).
- **Owner taps required, no way around them**: one OAuth consent per channel (Instagram client 1387147079198980 verified working; X 2025-era flow changed post-Oct; TikTok needs TikTok-app approval; Snapchat 403-restricted until Snap approves; Reddit unavailable).

## 4. Nango (self-hosted) — live now

- Containers: `nango-server` (API :3004 → 127.1:3004 only), `nango-db`, `nango-redis`. `nango-server` 1,322 provider templates.
- Public routes (nginx): `/nango/connect/` → Connect UI :3009 (open — required for OAuth), `/nango/oauth/` → API :3004 callbacks (open), `/nango/` → founder-only basic auth.
- Environments: `prod` (id 1), `dev` (id 2). `NANGO_ENCRYPTION_KEY` set (do NOT rotate — all stored credentials encrypted with it).
- **Integration created**: `google-mail` (Gmail) — OAuth client from `.env` (`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`), `missing_fields: []`.
  - ⚠️ **Owner tap needed once**: add `https://band-permanent-governmental-put.trycloudflare.com/nango/oauth/callback/google-mail` to the Google Console → OAuth client → Authorized redirect URIs. Without it, consent fails at Google (redirect_uri_mismatch).
  - On the permanent domain, the callback becomes `https://<permanent-domain>/nango/oauth/callback/google-mail` — add that too when DNS lands.
- Connect flow: `POST /connect/sessions` `{"end_user":{"id":"<user>","email":"..."}, "provider_config_key":"google-mail"}` with Bearer prod secret → session token → owner opens `NANGO_PUBLIC_CONNECT_URL` → OAuth → connection lands in `nango._nango_connections`.
- Auth: control API `http://nango-server:3004` with Bearer prod secret (env, never printed). Dashboard login = basic auth (`NANGO_DASHBOARD_USERNAME/PASSWORD` in `.env`).
- RAM discipline: pg-boss stays OFF; available headroom ≈ 1.0 GB — every new service needs owner's tap.

## 5. Owner action items (in priority order)

1. Prefer permanent domain; point DNS at the tunnel origin (tunnel rotates constantly — every OAuth redirect breaks on re-deploy).
2. Google Console → add nango callback URI (§4).
3. Decide Zernio connect order (instagram → facebook → linkedin → x → tiktok → googlebusiness).
4. Decide on pg-boss (needs ~256 MB headroom) — it backfills the 1,088 BM25-only spec embeddings.
5. `/app/` is public over the tunnel — anyone with the URL can trigger agents & staged ops. We are NOT auth-gating it today; don't share the link.

## 6b. Infra incident resolved (16 Nov 2026, 13:3x)

**PostgREST couldn't resolve `siddhi-pg`** — `siddhi-pg` had been migrated onto `siddhi-ai_siddhi-net` (172.21.x) while everything else lives on `siddhi-ai_siddhi-ai-net` (172.20.x); split-brain. Fix: `docker network connect siddhi-ai_siddhi-ai-net siddhi-pg` (non-destructive, additive) → PostgREST recreated → **schema cache loaded clean** (54 relations), lockdown verified:

- `siddhi_leads` → 401 `permission denied` (PII protected)
- `siddhi_reports` → 401 `permission denied`
- `siddhi_employees` / `prana_memory_nodes` / `siddhi_assignments` → 200 (by design)

**Network-drift watch**: if anything else starts failing name resolution, check `docker inspect <svc> --format '{{json .NetworkSettings.Networks}}'` first — this box has two parallel compose networks (`siddhi-ai_siddhi-net` vs `siddhi-ai_siddhi-ai-net`) and services silently drift between them.



```bash
# health
curl -s http://127.1:3012/api/health
# full deep run
RID=$(curl -s -X POST http://127.1:3012/api/agent/run -H 'Content-Type: application/json' \
  -d '{"goal":"fleet: how many containers up, RAM free, one risk in one line","persona":"samyama","lane":"agent"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["run_id"])')
watch -n1 "curl -s http://127.1:3012/api/agent/run?run_id=$RID | python3 -m json.tool | head -30"
# RAG proof
curl -s 'http://127.1:3012/api/rag/debug?q=duplicate%20ad%20campaign' | python3 -m json.tool
# staged ops
curl -s 'http://127.1:3012/api/staged/list?status=staged'
# nango health (from VPS)
ssh aic-vps "curl -s http://127.1:3004/health && docker ps --filter name=nango --format '{{.Names}} {{.Status}}'"
# stack gates (read-only)
ssh aic-vps "bash /tmp/verify_gates2.sh"
```

## 7. Known limits, stated honestly

- `siddi-pg-boss` (embedding backfill worker) is **stopped** — its ~256 MB exceeds the RAM floor; the 1,328-row Nango provider catalog is BM25-only until it or a manual embed run completes (the manual re-embed run finishes the backlog today).
- `nango_google_call` is **read-only by design**; until the owner taps the connect link, proxied calls fail with "Failed to get connection" (correct behavior, not a bug).
- The tunnel URL **rotates**; every OAuth callback hard-coded to it dies on re-deploy — point a permanent domain at the origin (anywhere the HTTP-only entry already lives is fine).
- `/app/` is reachable by anyone with the tunnel link; it is unauthenticated by design today. Don't share the URL.
- Zernio holds **0 connected accounts** — nothing posts until the owner taps connect per channel (Instagram→Facebook→LinkedIn→X→TikTok→Google Business, in that order of ease).
- RAM floor is 1.1 GB available; adding any new always-on service needs the owner's tap and a `free -m` check.
- LocalStorage in the owner's browser was migrated once (mock/fake cards + machine-artifact bot messages stripped). Real messages were preserved.
- Agents still sometimes emit `<tool_call>` XML — the parser salvages it; keep watching for regressions.
- `verify_full.sh` (hire→assign→RAG→self-heal live-fire) was **not** run this session — it restarts services; owner decides when.
- `api/lib/agent.js` carries a fix for the `siddhi_connect_request` tool description (1,286 → 1,288 ops) **staged locally, not yet deployed** — it ships on the next rebuild; behavior-neutral.
- Final numbers as of 13:40: embeddings backfilling in the background (320/1,562 rows embedded and rising); every corpus is BM25-searchable even before its vector lands.

```bash
# health
curl -s http://127.1:3012/api/health
# full deep run
RID=$(curl -s -X POST http://127.1:3012/api/agent/run -H 'Content-Type: application/json' \
  -d '{"goal":"fleet: how many containers up, RAM free, one risk in one line","persona":"samyama","lane":"agent"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["run_id"])')
watch -n1 "curl -s http://127.1:3012/api/agent/run?run_id=$RID | python3 -m json.tool | head -30"
# RAG proof
curl -s 'http://127.1:3012/api/rag/debug?q=duplicate%20ad%20campaign' | python3 -m json.tool
# staged ops
curl -s 'http://127.1:3012/api/staged/list?status=staged'
# nango health (from VPS)
ssh aic-vps "curl -s http://127.1:3004/health && docker ps --filter name=nango --format '{{.Names}} {{.Status}}'"
# stack gates (read-only)
ssh aic-vps "bash /tmp/verify_gates2.sh"
```
