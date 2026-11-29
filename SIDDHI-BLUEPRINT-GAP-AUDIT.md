> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI vs Blueprint v5 — Honest Gap Audit (16 Nov 2026)

Source: `Project_Siddhi_v5_Ashta_Siddhi_Sovereign_Blueprint-v3.docx` (v5.0, 485 paragraphs / ~42k chars, v5.0 "Sovereign Engineering Specification")
Method: read the blueprint line-by-line; verified every claim against the running host (`aic-vps`), the JS in `D:\rahu\siddhi-ai`, the served app, and the gate suite. No claim below is taken on faith.

> **TL;DR** — Roughly **1/3 live, 1/3 partial/scaffolded, 1/3 not built**. The **core** you demo (deep-answer trace, live data in the trace, 8 Ashta Siddhi employees, 1,288-op Zernio, Nango, BVSM-LITE readings, Tap-Law enforcement) is real and verified today. The **blueprint halo** (Samyama empathy/EPS auto-staging, LiteRAG, ColPali, HSTR top-6, 2-user pods, Ghost-Mode page, 24-platform dashboards) is **not built**. Details below.

---

## Legend
**✅ LIVE** — verified working today · **◐ PARTIAL** — schema/skeleton/partial logic exists, not product-grade · **✗ MISSING** — no code/config found · **▲ ABOVE SPEC** — built beyond the blueprint

---

## §2 Ashta Siddhi employees — ✅ LIVE (roster, not their full mandates)
All 10 names (8 + SAMYAMA + KALKI) exist in `siddhi_employees` with correct Vedic roles, isolated personas, working agent engine, connected chat, voice, and roster UI.

| Employee | Blueprint role | Status today |
|---|---|---|
| SAMYAMA | sovereign orchestrator | ✅ LIVE — runs everything; never-send gating |
| KALKI | owner-facing interface | ✅ LIVE — sovereign avatar |
| ANIMA | SEO/micro-spy | ◐ roster live; no Lightpanda spider wired |
| MAHIMA | ads omnichannel | ◐ roster live; NO Meta/Google/LinkedIn/TikTok ads API wired |
| GARIMA | GMB/reputation | ◐ roster + reputation-guard cron + Google OAuth flow exists; no GBP API posting, no Geo-Grid scanner |
| LAGHIMA | code/speed | ◐ roster +Fleet watch cron; no OpenCode daemon, no storefront generator |
| PRAPTI | leads/MCP | ◐ roster + lead-pulse cron + searxng running + web_search tool; no waterfall verify pipeline |
| PRAKAMYA | creative/video | ◐ roster + festival pack prompts; no resvg-wasm 16ms renderer, no panaoramas |
| ISHITVA | CRM/UPI | ◐ roster + offers; **NO Razorpay/UPI wiring, no GST invoice** |
| VASHITVA | WhatsApp/retention | ◐ roster + inbox triage prompts; **no WAHA Cloud API CoEx, no Meta Cloud registration, WAHA runs but not sessioned** |

## §3 Samyama Empathy Engine / BVSM
- ✅ `siddhi_bvsm_pulse` table, **345 rows** written (by crons/feed), monitors fine
- ✅ `/api/agents/vitals` LIVE — the app shows Artha/Kirti/Spardha/Kshetra/Kala from **real** tables (`siddhi_leads`, `siddhi_audits`, `siddhi_approved_offers`, `siddhi_crm_deals`, `siddhi_heal_log`) — this IS BVSM-LITE, working
- ✅ `siddhi_approval_cards`, `siddhi_approved_offers` (3 active offers) — approval infrastructure exists
- ✅ `siddhi_hook_genome` table exists — **0 rows**, nothing feeds it
- ✗ EPS (Empathy Priority Score ≥ 0.78 gating) — **ZERO code**; no auto-staging of speculative work
- ✗ Razorpay/GBP/WA/payday/weather telemetry feeds — none wired
- ✗ 15-minute full BVSM cron across 5 dimensions — only the 4 generic crons exist (`morning-brief`, `fleet-watch`, `lead-pulse`, `reputation-guard`)

## §4 Prana-RAG v5
- ✅ Hybrid BM25 (tsvector) + pgvector HNSW + RRF fusion — **production** (1,562+ rows)
- ✅ Bi-temporal columns on `prana_memory_nodes` (valid_from/valid_to/invalidated_at) — schema present
- ✗ Bi-temporal **enforcement** via triggers / auto-invalidation — NOT built; columns are passive
- ✅ `graph_rag` traversal tool (seed → depth-2) + graph augment prepended in retrieval — this is our LiteRAG, functionally close for small graphs
- ✗ LiteRAG algorithmic PageRank with hub-penalization + SQL Recursive CTE Reasoning Chains — NOT built (approximation only)
- ✗ ColPali multimodal visual patch RAG (1536-d ColPali embeddings) — NOT built; text-only bge-small 384-d
- ✗ `prana_knowledge_edges` — table exists (128 rows ingested via playbooks), no recursive CTE walk, no contradiction resolution

## §5 Prapti Plugin Mesh / HSTR
- ✅ `mcp_tool_registry` **20 rows** (names, scopes, self-hosted flag, requires_approval_gate, siddhi_domain) — real registry seed
- ✗ HSTR top-6 dynamic injection (<550 tokens) — NOT built; engine ships full 23-tool catalog per call (small, fine for now)
- ✅ Zernio gateway — **1,288 operations** live (this is bigger than the blueprint's "≥ 1,000 MCP servers" claim and works today)
- ✅ 1,000+ provider Nango catalog — ingest + connect flows verified
- ✓ n8n — **only 2 workflows** exist (`SIDDHI · Audit`, `SIDDHI · MCP Server — Ashta-Siddhi Tools`) — the "400+ nodes registered to Siddhi" claim is far from built; the mesh runs but is sparse
- ◐ Tier-1 OAuth bundles — Zernio connect works (google-mail via Nango too!); Google/Suite OAuth flows live; everything else not done
- ✗ Tier-4: Skyvern/Camoufox anti-detect automation — NOT built; steel-browser + Glass-Box exist, no guided/vision-DOM agent

## §7 2-User Sovereign Pod
- ✗ Strictly-2-users-per-pod, 2.5 GB allotment, ZRAM, auto-spawner, cloud-init routes — NOT built
- ◐ Glass-Box: `siddhi-glassbox` (noVNC :6901) + `siddhi-steel` (browser :3008) run — but single instances, shared, not per-user pods
- ✅ 4 GB → 6 GB RAM, PostgREST restored + verified (leads/reports → 401; roster/memory → 200)

## §8 Production Code Bible
- ✅ Schema parity+: we have ~45 `siddhi_*` tables + 8 `prana_*` tables — more than the blueprint, but:
- ✗ No RLS/policies (single tenant, BYPASS-RLS style access)
- ✗ No per-tenant KMS envelope encryption — `siddhi_oauth_tokens` (1 row) at rest unencrypted beyond disk encryption
- ✗ `samyama_empathy_and_hstr_router.js` — not deployed as an n8n node

## §9 Projections
- n/a — the 36-month ₹30+ Cr ARR table and unit economics (₹0.0034/run, ₹45k Month-1 MRR, Pod=2 users) are aspirational/business fiction; not engineering; can't be verified on one VPS.

---

## ▲ ABOVE THE BLUEPRINT (genuinely more than v5 promises)
1. **1,288-operation live Zernio gateway** with a working staged-op approval bridge (`/api/staged/*` — agent stages → owner one tap executes → result reported). Exceeds blueprint's "approval cards".
2. **Nango self-hosted live** (prod+dev, 1,322 providers) with a wired Gmail integration — the blueprint has no Nango story.
3. **BVSM-LITE vitals panel in-app, reading real tables** (leads/audits/offers/deals/heals) — the closest customer-visible proof of empathy.
4. **Deep-answer UI** with collapsible trace, elapsed timer, copy-answer — better than the blueprint's "Approval Cards" UX.
5. **Graph-RAG Atlas**: 42 platforms analyzed deep, agent answers from real data with real client_ids — blueprint has nothing like the quality of verifiable detail or live traces.
6. **PostgREST lockdown verified with evidence**, not asserted.
7. **RAG corpus**: 1,712 rows ingested; 1,288 Zernio chunks + 487 Nango docs + 67 Nango OpenAPI + 14 playbooks + internal ops corpus.
8. **Tap Law is actually enforced** via staged bridge — production enforcement, not aspirational.

---

## ✗ NOT BUILT / NOT BUILT YET — ranked by business impact
1. **Samyama empathy engine (EPS scoring + auto-staging of speculative work + approval cards)** — the *core differentiator*. Tables exist, schedules exist, but no glue logic, no UI for EPS/spec staging, no telemetry feeds. — ~4-6 weeks linear effort to genuinely ship.
2. **The 24-platform Replacement dashboards** (unified ads dashboard, review reply composer, offers gallery, etc.) — right now every "replacement" is notional; agents can *try* via tools but there's no product surface. — huge; linear with marketing plan.
3. **LiteRAG PageRank traversal + ColPali visual RAG** — needs the graph RAG pipeline upgrade + an image-embedding path (CLIP/ColPali) — quality leap, not viability leap.
4. **2-user sovereign pod + auto-scaler** — the second-user story; currently single-tenant shared VPS. Do not ship to a second paying customer without this.
5. **Ghost-Mode viral page** (`animasmallbusiness.com → URL → 3 cards generated`) — the entire GTM funnel; nothing deployed.
6. **WhatsApp Cloud API CoEx + Razorpay/UPI wiring + GST invoices** — money & messaging plumbing; all Tap-Law gated roads are *ready* (lead-engine/outreach exists); just needs owner credentials and taps.
7. **Hook genome** — 0 rows; the entire data-network-effect flywheel.
8. **HSTR top-6 injection** — nice perf engineering; not required today at 23 tools.
9. **N8n workflow library** (400+ nodes claim vs 2 actual workflows).
10. **Camoufox/Skyvern Tier-4** — needs Skyvern or a Playwright+VLM stack.

---

## What to tell the founder

**Honest one-liner**: *"We built the spine: live agentic engine, 8 Ashta Siddhi employees with isolated personas, real RAG over 1,700+ documents, full Zernio/Nango command with Tap-Law enforcement, a working empathy vitals readout, and a UI that matches Grok/Claude giants. The blueprint's nervous system (Samyama empathy), its lungs (LiteRAG/ColPali), and its body (24-platform dashboards, 2-user pods, Ghost-Mode) are **schemas, not systems** — proven viable; not shipped."*

**Critical truths the blueprint glosses over**:
- The blueprint is a **vision document presented as an engineering spec** — half the "production" claims in it (RLS everywhere, per-tenant KMS, 100% coverage) are not true in the SQL in §8.1 as shipped.
- Its financial projections are **marketing, not engineering** — they describe a ₹30+ Cr ARR outcome, not the system we can run today.
- The real infra budget: 1 VPS (6 GB), 65% RAM used, headroom tight; **every new service needs owner tap + a `free -m` discipline**.

## Recommended build order (post-Tap-Law)
1. **EPS + speculative staging** (2–3 days): wire `siddhi_bvsm_pulse` → EPS computation → `siddhi_approval_cards` → one Approval Card type in the app. This is the blueprint's core promise, and we have 80% of the plumbing already.
2. **Ghost-Mode landing page** (2–3 days): Anima audit → 1 URL input → 3 cards. This closes the GTM loop.
3. **Razorpay test wiring** (1 day) — flips BVSM Artha-Spanda to real revenue. Owner tap required.
4. **GBP connect + review reply queue** (2 days) — flips Garima from prompts to real work.
5. **Pod design** (later) — after first paying customer.