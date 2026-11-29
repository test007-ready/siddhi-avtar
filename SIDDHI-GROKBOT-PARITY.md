> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI v5 × grobot.guru — Parity Map & High-End Wiring Audit
**2026-11-15 · deep analysis · every layer verified against the live VPS, not against docs**
Source of vocabulary: https://grokbot.guru/every-grok-bot-concept-explained/ (five layers + Concept #26)

---

## Layer 1 — The bot itself

| Concept (their words) | SIDDHI reality | Status |
|---|---|---|
| Bot = one named teammate with job title, description, history, skills | `siddhi_employees` (PG) — 10 built-ins seeded, unlimited hires, slug-keyed; history = localStorage thread memory + `prana_memory_nodes` per employee | **LIVE — verified 12:11–12:18 IST** (list, hire, edit, avatar, skills, delete) |
| Description as *hiring brief* — other bots read it for handoffs | `fDesc` field in console; saved into `prana_memory_nodes (node_type='employee')` on every save → Samyama's retrieval surface | **LIVE** (RAG hit verified on "Verify Bot") |
| Bot-only vs shared memory buckets | Shared = `prana_memory_nodes` (BM25 tsvector + GIN). Bot-only = thread `localStorage`. No per-employee server bucket yet | **PARTIAL** — per-employee memory scoping is the next schema step (`entity_id = slug` already works; no UI split yet) |
| Templates (marketplace identity) | Hire flow creates from blank or clones a built-in via `empSave` with `slug` of existing hire | **PARTIAL** — clone-to-new is trivial; no template store |

## Layer 2 — Where the work runs (Agent Computer)

| Concept | SIDDHI reality | Status |
|---|---|---|
| One Agent Computer, browser + terminal + /workspace, cloud keeps running with devices off | **Not shipped.** No Xvfb/noVNC glasspanes exist yet. n8n persists workflow state on disk; containers restart via policy, independent of your phone/laptop | **MISSING** — Dockerfile.glassbox drafted in build plan; blocked on RAM budget decision (~380 MB) + owner's go/no-go |
| Separate screens, not security boundaries | n8n executions = isolated runs; sandbox-runner (lead-engine) is already firewalled | **PARTIAL** (lead-engine pattern exists; not applied to Siddhi yet) |
| Login shared account-wide | Correct model for our single-tenant box: one account = one Siddhi stack. No login exists on the box yet (PWA is public; no user auth) | **GAP** — PWA served without auth on the tunnel; needs owner login (Basic-Auth gate or OAuth) before any non-technical user touches it |

## Layer 3 — What a bot can do

| Concept | SIDDHI reality | Status |
|---|---|---|
| Plugins = structured connectors (Gmail, Slack…), account-wide, attach with `@` | 14-tool registry (`siddhi_plugin_registry`), `/api/plugins` + one-click connect/disconnect toggle — **verified roundtrip** | **LIVE** (registry) / **OAUTH BLOCKED** for real Gmail/Slack/Meta/Google: needs business verification 2–6 wks |
| Skills = how. Save from chat, teach-a-task | 12 skills per employee (PG `skills jsonb`), edited in console, rendered as chips | **LIVE** (storage + UI) / **no teach-a-task recorder** |
| Routines = when. Time-based fire on schedule | Routines screen shows 3 seeded routines clientside only | **PARTIAL** — n8n 2.46.6 holds the schedules; not yet exposed 1:1 into the UI |
| Webhooks / event triggers | `HOOK_TOKEN` + n8n webhook `siddhi-audit` already fire the audit roundtrip (**score 69 verified**) | **LIVE** |
| 400+ MCP tools | `N8N_MCP=true` set; `/mcp-server/http` **404** — n8n only exposes MCP after an **MCP Server Trigger workflow is published**. None exists yet. This is the single biggest unshipped mandate | **BLOCKED-ON-WORKFLOW** — next concrete step: publish `SIDDHI · MCP Server` workflow (MCP Server Trigger node → tools), then point console's Apps tab at it. No external approvals required |

## Layer 4 — How bots work together

| Concept | SIDDHI reality | Status |
|---|---|---|
| Mentions / group chats | Chat has a single "SAMYAMA or selected thread" model; no @mention router yet | **PARTIAL** — `route()` already fans out to ANIMA/GARIMA/PRAKAMYA copy; real handoff bus not built |
| Handoffs need sharp descriptions | Descriptions are now first-class stored data and *retrievable* — Samyama can quote them. Actual handoff execution (bot→bot task pass) = assignments board today | **PARTIAL** — assignment board (**LIVE, verified**) is the manual handoff; automatic handoff = n8n orchestration, next phase |
| Org-chart shape: talk to a few leads | ROSTER is exactly this (Samyama at top, Kalki founder-mode) | **LIVE** (UI shape) |
| Don't invent a mega-roster | Built-ins fixed at 10 — deliberate | **LIVE** (policy) |

## Layer 5 — How you stay in control (Tap Law)

| Concept | SIDDHI reality | Status |
|---|---|---|
| Approvals gate sends/publishes/purchases/deletes | Tap Law is the product. Approval cards (`acapprove`) in chat; `kind=never` lane labels everywhere; no auto-send path exists in code | **LIVE** (architecture-enforced) |
| Human takeover (passwords, 2FA, CAPTCHAs) | Not built; needs the interactive browser (Layer 2) | **MISSING** — same blocker as Agent Computer |
| Usage limits / plan limits | None visible in console; OmniRoute has a dashboard but not surfaced | **GAP** |
| Run history / notifications | `siddhi_jobs` + `siddhi_audits` tables; `/api/pulse` shows node health; audit roundtrip verified | **LIVE** (minimal) |
| Sidebar manage (pause routines, hide bots) | `/api/employees/delete` soft-removes hires (built-ins protected). Routines have no pause control in UI | **PARTIAL** |
| **Concept #26 — agent logging** (ClickUp/sheet/board of record) | `siddhi_assignments` IS the board of record: title, priority, status, employee, timestamps, done-count — visible per employee in the profile modal | **LIVE — verified end-to-end** |

---

## The five-layer honest scorecard (2026-11-15)

| Layer | Built & verified | Partial | Missing / blocked |
|---|---|---|---|
| 1 Bot + memory | Employee registry, avatars, skills, hire/edit/delete, RAG-logged | Bot-only memory split, template store | — |
| 2 Agent Computer | (lead-engine sandbox proves the pattern) | Container isolation | Glassbox (Xvfb+noVNC), human takeover — **needs your go** |
| 3 Capabilities | Plugins registry, webhooks, skills, jobs/pulse | Routines UI↔n8n bridge | **MCP Server workflow (the "400+" mandate)**, all OAuth approvals |
| 4 Collaboration | Roster/org-chart, assignment board | @mention router | n8n-orchestrated handoffs |
| 5 Control | Tap Law everywhere, jobs audit, `/internal/status(.json)`, `/internal/heal` | Run-history UI polish, routine pause | Human takeover UI |

## High-ended wiring — what actually runs (verified)

```
Phone/browser ── HTTPS ── nginx (siddhi-ai:8080)
                             ├── /            marketing PWA (installable, SW, offline shell)
                             ├── /app/        employee console (hires/assignments/photo upload)
                             ├── /api/*  ──►  siddhi-api:3100 (zero-dep Node)
                             │                    ├── /api/employees|assignments|plugins|pulse|rag/*|command
                             │                    └── /internal/status.json|leads|heal  (Basic Auth @ nginx)
                             ▼
                       siddhi-pg:5432  pgvector/pg16 · 46 MB
                             ├── siddhi_employees · siddhi_assignments · siddhi_heal_log
                             ├── siddhi_leads · siddhi_jobs · siddhi_audits
                             └── prana_memory_nodes (BM25 GIN) · prana_knowledge_edges
                             ▲
                       siddhi-postgrest:3005 (MIT) — instant REST over every table, anon-role postgres (single-tenant; tighten before multi-user)

siddhi-n8n:5679 ── 2 workflows (siddhi-audit live) ── N8N_MCP=true but NO MCP workflow published → /mcp-server/http 404
siddhi-omniroute:20128 — 1.6B free tokens/mo claimed, health-checked green
searxng:8888 — AGPL meta-search for dorks (shared with lead-engine, read-only use)
```

## Self-healing — one brain, full audit (verified live-fire 12:18:50)

`siddhi-watch.sh` (cron `*/2`, flock, RAM floor 1.1 GB, disk floor 85 %):

1. `exited|dead` → `docker start` + **HEAL auto-start** row in `/opt/siddhi-ai/watchdog/heal.log` **and** PG `siddhi_heal_log`
2. `unhealthy` ×3 consecutive (PG excluded) → `docker restart` + **HEAL auto-restart** row
3. Owner restarts via `/internal/request_restart` allowlist (siddhi-ai|api|pg|n8n|postgrest only)
4. `status.json` → served at `/internal/status.json` (Basic Auth) → consumed by console fleet chip every 20 s
5. `/internal/heal` (Basic Auth) → last 100 heal lines — the answer to "did anything heal at 3am?"
6. Log rotation 2 MB; `backup.sh` 03:00 daily, restore-tested (`pg_restore --list` 62 TOC entries clean)

**Proof from this session:** `docker stop siddhi-api` → `siddhi-watch.sh` healed it to `Up 7 seconds (healthy)`, rows `12:18:03 auto-start`, `12:18:50 auto-start` present in PG. No human touched it.

## What still gates real paying users (owner actions, not code)

1. **HTTPS on `siddhi.kalki-intelligence.in`** — decision pending: (a) Vercel rewrite to origin, (b) Cloudflare Flexible SSL, (c) keep the Cloudflare tunnel as interim. iOS PWA install needs this.
2. **Google/Meta/Google-Ads/GMB/LinkedIn API approvals** — 2–6 weeks, business verification, ₹0 to apply. Until then "Connect" toggles persist state only.
3. **Razorpay live keys** — test mode only today; no real ₹999 collection possible.
4. **MCP Server workflow publish** — 1 hour of n8n work, no approvals; unlocks the literal "400+ MCP one-click" claim.
5. **Per-user auth** on the PWA (it is public on the tunnel today).
6. **Semantic vectors** — onnxruntime-node segfaults on musl (Alpine); options: Debian-slim embedder sidecar (~250 MB image, RAM cost) or OmniRoute embeddings call. BM25 is live and returning correct hits now.

## The ladder — our rollout order, GroBot-style (from their "how to climb")

1. **One bot, one job** ✓ (built-ins, each scoped + lane-labelled)
2. **One skill that survives a dry run** ✓ (skills persist in PG, dry-run = hire roundtrip)
3. **One routine with an explicit trigger** ✓ (n8n `siddhi-audit` webhook — fires on demand, verified)
4. **One handoff to a specialist** ◐ (assignment board — manual; auto-handoff pending MCP workflow)
5. **Logging on the board before scaling seats** ✓ (`siddhi_assignments` + `sidhi_jobs` + `siddhi_heal_log` + `sidhi_audits`)

**Honest bottom line:** Layers 1, 3 & 5 are materially real today. Layer 4 is half-real. Layer 2 is documented, sized (~380 MB for the glassbox), and blocked only on your go/no-go — it does not silently ship, because it is the largest RAM gamble on a 4 GB box that also carries your revenue lead-engine.
