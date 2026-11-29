> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI v5 — Spec Check: Is ALL of it applied & ready? (2026-11-15, verified, not aspirational)
**Verdict: NO — substantially not.** This is the honest map of the 9-layer stack and full feature catalog against what actually runs on the 6 GB Hostinger VPS today. Status key: ✅ live & verified · ◐ partial/scaffolded · ✖ missing.

---

## PART 1 — LAYERS

### Layer 1 · Compute / Pod isolation / zero-quoting ops
- ✅ Debian 12 KVM, single tenant
- ◐ TUNED: `vm.swappiness=10` ✓, `fs.suid_dumpable=0` ✓; 512 MB swap present (not zram, not dm-crypt)
- ✖ zram 4 GB, dm-crypt encrypted swap
- ✖ cap_drop:["ALL"], no-new-privileges, read-only containers in compose (all containers run default privileges)
- ✖ Docker Context+SSH / Pyinfra / Komodo
- ✖ Restic→R2 encrypted offsite backups (local pg_dump + restore drill only)
- ✖ 1-Pod-per-2-paying-users isolation model (that model is not deployable — see § "Pods" below)
- ✖ 28-second golden image spawning

### Layer 2 · Dynamic proxy / edge / service discovery
- ✅ nginx (static upstreams) + **runtime resolver fix (127.0.0.11)** applied everywhere — 502 class eliminated
- ✖ Traefik v3 / Pingap / caddy-docker-proxy / docker-socket-proxy
- ✖ Cloudflare Workers edge (this VPS only)
- ✖ HTTP/3, automatic TLS by label, `/px.gif` CAPI relay, HMAC webhook airlock

### Layer 3 · Unified SSO & long-term OAuth2 vault
- ◐ Authentik deployed & healthy (SSO IdP itself runs) — **forward-auth not wired to /app/, /glassbox/, /n8n/**; first-run admin not yet created; no app/flow configured
- ◐ Redis 7.4 ✓ (Authentik broker, allkeys-lru)
- ◐ OAuth token vault: AES-256-GCM sealed creds in PG (`siddhi_plugin_credentials`) — encrypted at rest, works
- ✖ Grant (simov/grant) 200+ providers
- ✖ Better-Auth
- ✖ Meta permanent Page/IG token exchanger
- ✖ Offline refresh_token rotat
- ✖ PostgREST RLS / FORCE ROW LEVEL SECURITY (single-tenant now; `siddhi_anon` whitelist exists)
- ✖ KMS envelope encryption per-tenant (no HSM/KMS; AES-GCM with env-derived key)
- ✔ pgcrypto present in PG (unused by app today)

### Layer 4 · AI gateway / compression / embeddings
- ◐ OmniRoute live (auth-gated; admin login works; **API key not yet issued → no model call served**)
- ✖ Zero-Auth free pool usage unverified (claimed by OmniRoute, never measured)
- ✖ RTK + Caveman compression; 18 ms semantic cache
- ◐ Local embeddings: **siddhi-embed (fastembed BAAI/bge-small-en-v1.5, 384 dims)** — LIVE. *(Spec's @xenova/transformers removed: onnxruntime segfaults on musl. Different library, same end: semantic RAG works.)*
- ✔ Hybrid Prana-RAG: BM25 + halfvec HNSW + RRF (~13/13 nodes embedded; paraphrase queries return relevant hits)

### Layer 5 · Workflow engine / ACID queues / 24/7 agent
- ✅ n8n 2.46.6 (audit-v1 published; **MCP Server workflow published + instance-MCP enabled**; 926 registered node types)
- ✅ **pg-boss ACID queue — LIVE** (SKIP LOCKED; `rag.reembed` */30 min + `backup.drill` 03:17 scheduled; verified via logs + `pgboss.job` table)
- ✖ OpenCode v2 headless daemon OpenClaw heartbeat `SOUL.md`/`SKILL.md`
-  `/tmp/voice_ephemeral` tmpfs — not present
- ✅ Redis 7-alpine (Authentik broker, allkeys-lru, volatile policy)

### Layer 6 · PostgreSQL 16 / Prana-RAG v5 / PostgREST / pgTAP
- ✅ PG16 + pgvector (halfvec 384 HNSW ✓, GIN tsvector ✓)
- ✅ PostgREST MIT (lockdown: `siddhi_anon`, PII-denied — verified 42501)
- ◐ Prana-RAG v5: BM25 + HNSW + RRF ✅; LiteRAG recursive SQL graph CTE, ColPali visual embeddings — ✖
- ✖ pgTAP RLS test suite
- ✖ FORCE ROW LEVEL SECURITY per tenant (single-tenant today)
- ✖ `pgcrypto` column-level crypto in SQL paths

### Layer 7 · Ghost-Navigator browsers & live Linux screen
- ✅ noVNC Glass-Box (Xvfb+Openbox+Firefox ESR) — LIVE at /glassbox/ (founder gate)
- ✅ Steel Browser (persistent sessionContext) — LIVE at /agent/ + sessions API + PG ledger (verified create/release)
- ✖ Camoufox v146 C++ anti-detect Firefox
- ✖ Patchright / Nodriver (CDP-leak-free)
- ✖ Lightpanda (37 MB Zig)
- ✖ Midscene.js (vision aiAct/aiQuery)
- ✖ ghost-cursor (Bezier/Fitts physics)
- ✖ Crawl4AI
- ✔ SearXNG ✓ (shared with lead-engine, read-only use)

### Layer 8 · Flow-by-flow IP mesh (proxy pool)
- ✖ go-gost v3, Rota, WARP SOCKS5, Tor NEWNYM, Gluetun, Tailscale exit pool — **none deployed** (WARP already failed once: no /dev/net/tun on this host)

### Layer 9 · Creative / video / CRM / messaging / mobile
- ◐ Offer Card compiler — custom SVG→ **resvg-wasm PNG (verified binary)**; **not** `@resvg/resvg-js` native, but deterministic zero-LLM numbers from `siddhi_approved_offers` (3 founding offers seeded) ✅
- ◐ **Smart-QR `/q/`** — live page (review deep-link + WhatsApp escalation + today's offer, QR SVG via `qrcode` npm) ✅
- ◐ **Mini-CRM (Twenty-compatible schema)** — companies/contacts/deals in SQL + `/api/crm/overview|contacts|deals|company|deal|move` (verified roundtrip: Sharma General Store, ₹999 deal)
- ◐ Google/Meta **Ads bulk `.csv` compiler** from `approved_offers` (`/api/offers/export?format=google_csv|meta_csv`) ✅
- ◐ **px beacon** (cookie-free, 1 GIF, `siddhi_events` table) ✅
- ✅ **llms.txt + llms-full.txt + JSON-LD Organization/Product** on the public site
- ✖ FFmpeg + edge-tts zero-GPU Reels
- ✖ 165+ media templates, packshots (rembg/birefnet)
- ✖ sharp panorama slicer (20-slide cards)
- ✖ Polotno/Fabric.js visual editor
- ✖ Twenty-full CRM (pipelines/custom objects/agency switch)
- ✖ pdf-lib SSTI-proof GST PDFs (HSN/SAC CGST/SGST/GST splits)
- ✖ Razorpay UPI hosted links (dummy merchant only)
- ✖ Umami / PostHog (px beacon is the lite answer)
- ✖ WhatsApp Cloud API CoEx (lead-engine WAHA only)
- ✖ Next.js 16/React 19/Capacitor 6/RevenueCat/StoreKit/Play Billing

**Layer score: ~4.5 of 9 partially live — the honest status, not the pitch.**

---

## PART 2 — FEATURES

### 1 · Central Consciousness (SAMYAMA)
- ✖ 15-minute BVSM telemetry (Artha/Kirti/Spardha/Kshetra/Kala-Spanda) — none of the 5 pulses exists
- ✖ EPS ≥ 0.78 speculative staging + 30-minute interactive approval cards
- ✖ Voice notes (Hindi/Hinglish/English, `/tmp/voice_ephemeral` auto-wipe)
- ✖ Google Meet/Zoom/Teams join + action-item logging
- ◐ Tap-Law approval cards exist in the chat UI (canned regex flows) — NOT bound to telemetry
- ◐ Brain: `/api/brain/chat` (researched, not fleet-proven; falls back to labeled local rules)

### 2 · Ashta Siddhis
| Siddhi | Spec capabilities | Status |
|---|---|---|
| ANIMA | 30-day ad spy, competitor review pain extraction (PII-scrub), buying-signal hunter, forensic SEO/GEO (+llms.txt, JSON-LD, LLM SoV) | ✖ all |
| MAHIMA | 4-network ads cockpit, bulk CSV compiler, ROAS circuit breakers, cross-post scheduler | ✖ all |
| GARIMA | 49/81-pt geo-grid, Smart-QR 4-in-1 standee, GMB replies, 70+ citations, nightly revert, DPDP erasure | ◐ DPDP creds sealing + session ledger only; rest ✖ |
| LAGHIMA | 2-min storefront, SEO code pusher, self-healing DevOps, 4-layer mobile bridge | ✖ all |
| PRAPTI | 1,500+ MCP/HSTR Top-6 router, waterfall SMTP verify, zero-API portal automation | ◐ MCP Server (6 read-only tools) + Steel/Glass-Box sessions; rest ✖ |
| PRAKAMYA | Brand extractor, 16ms approved_offers cards, panorama slicer, ad clone, dual-fuel media | ◐ SVG offer-card endpoint only; rest ✖ |
| ISHITVA | Twenty CRM, cookie-free analytics, GST ERP/pdf-lib | ✖ all |
| VASHITVA | WA CoEx + template carousels, RFM cohorts, TRAI DLT, AMP cart recovery, unified inbox | ◐ WAHA (lead-engine, separate system) only; consent+review now encrypted in siddhi creds; rest ✖ |
| Sub-employee factory | plain-English hire + demonstrate | ◐ hire/edit/avatar/skills/delete CRUD works in console (GroBot-style); no SKILL.md compiler |

### 3 · Onboarding / monetization / store compliance
- ✖ Ghost-mode 1-URL heatmap onboarding
- ✖ 4-tier SaaS + P2P credit wallet (FREE/₹999/₹2,499–4,999/₹9,999)
- ✖ Capacitor 6 + RevenueCat + Play Billing + StoreKit + dual-billing router
- ✖ Apple/Google app review assets, in-app flag/erase, FaceID vault
- ◐ In-app OAuth connect framework (`/api/plugins/oauth/start|callback`, Google Calendar ready) + plugin registry one-tap toggles — the foundation of "never leave SIDDHI", not the features

---

## PART 3 — WHAT CAN ACTUALLY SHIP, IN ORDER (no external approvals, no GPU)

**Today (config + small work):**
1. Authentik forward-auth wired into /app/ + /n8n/ + /agent/ (+ SSO login page) → closes Layer-3
2. pg-boss + 2 supervised job types (reembed sweep, nightly DPDP backup drill) → Layer-5 queue
3. DPDP consent ledger + KMS envelope via pgcrypto → Layer-3/6 charter items
4. FORCE RLS on tenant tables (`current_setting('app.tenant')`) → Layer 6 charter item
5. `/llms.txt` + JSON-LD + canonical audit route for KALKI's own page → ANIMA's GEO deliverable (static, free)
6. `/api/offers` + `approved_offers` + 16ms SVG→PNG offer card (zero-LLM numbers) → PRAKAMYA's deterministic compiler
7. `zzdp_drop`/`kyc` tables, privacy/erasure endpoint wiring (DPDP 2023) → GARIMA charter item
8. Smart-QR page `/q/:slug` + review deep-link (legal, no gating) → GARIMA's lead magnet

**This week (owner actions only, ~15 min total):**
- OmniRoute API key → real brain (today: labeled local-rules)
- n8n MCP API key → OpenCode `/mcps` shows connected
- Google Console OAuth → in-console Calendar connect
- Listmonk SMTP → VASHITVA/ISHITVA sending unlocks
- HTTPS decision on `siddhi.kalki-intelligence.in` → iOS install + real product

**Blocked on money/approval (not engineering):**
- Ad/GBP/Meta/Premium APIs (2–6 wks), LinkedIn app review, Razorpay live account, Apple/Google developer accounts (₹9,000/yr + ₹2,500/yr), Cloudflare Workers/R2 (free tier exists but the bindings need the account), GPU rendering credits (FLUX/Kling), any Meta Cloud API number

**Pod reality (honest):** the "2-User Sovereign Pod at 2.5 GB/4 GB" model is not something this single shared Hostinger box can host per-customer. Selling it as a delivered architecture on ₹0 extra spend = fiction. The honest GTM remains: single-tenant KVM per pod (₹1,500–3,000/mo each), or one big shared box with **row-level** tenant isolation (RLS + KMS) — doable, not yet built.

---

## BOTTOM LINE
- **Ready/verified today:** fleet + self-heal + backup drill, hybrid semantic RAG, employee/assignment system, steel+glassbox agents, MCP/OpenCode hooks, OAuth framework, gateways, lockdowns, offer-card SVG endpoint, waitlist, audit roundtrip.
- **Real % of this spec shipped: ~10–15%.**
- Everything else needs: owner accounts/keys/approvals, GPU-class media work, or multi-weeks of engineering — and several line items are architecturally incompatible with a ₹0 single-VPS strategy (2-pod model, Camoufox farm, video gen).
- **Do not present this to users as "all features live."** It's a strong, honest foundation with a real demo — pitch it that way, close the ₹999 founding pilot, and let revenue fund the rest.
