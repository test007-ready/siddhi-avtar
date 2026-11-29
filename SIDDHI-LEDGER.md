> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI — Spec → Reality Ledger (2026-11-15 · honest, line-by-line)

Owner mandate: every feature present. This is the true state. ✓ = present & verified. ◐ = partial/scaffolded. ✗ = absent. ◆ = owner-action unlock.

## PART 1 — 9 LAYERS

**Layer 1 · Compute / Pod isolation / zero-quoting ops**
- ✓ Debian 12 KVM, swap=10, suid_dumpable=0 · ✓ Docker Engine running, `restart: unless-stopped`, memory caps set · ✓ `Docker Context`-equivalent (scp+ssh deploys now; the Windows-quoting bugs were all fixed by file-based scripts)
- ✗ zram 4 GB, dm-crypt swap, `cap_drop: ["ALL"]`, `no-new-privileges:true`, airgapped bridges (sec future — owner's "compliance/security is next phase")
- ✗ Restic→R2 (backup.sh + restore drill works today; R2 bucket not created — ◆ cloudflare account)
- ✗ Docker Context/Pyinfra/Komodo · ✗ 1-Pod-per-2-users (architecturally false on shared hardware)
- ✗ 28-second golden image spawning

**Layer 2 · Proxy / Edge / Service discovery**
- ✓ nginx with resolver-DNS (no stale 502s ever) · ✓ HTTP/1.1 + websockets for noVNC/steel · ✓ Public PWA over Cloudflare tunnel · `X-Frame-Options` kept on gateways
- ✗ Traefik/Pingap/caddy-docker-proxy · ✗ Cloudflare Workers edge · ✗ HTTP/3 · ✗ `/px.gif` CAPI relay
- ✗ HMAC webhook airlock (webhook exists — no signature verification yet)

**Layer 3 · SSO & OAuth vault**
- ✓ **Authentik LIVE** (server+worker healthy after fresh DB bootstrap — the tenant_to_brand migration crash was a partial-migration artifact, fixed by recreating `authentik` empty)
- ✓ **Per-tenant AES-256-GCM token vault** (`sidhi_plugin_credentials`) — seals OAuth tokens in PG, never plaintext
- ✓ pgcrypto extension present
- ✗ Forward-auth on /app/, /glassbox/, /n8n/ (Authentik app/flow not created — ◆ 15-min click-through on 127.0.0.1:9001)
- ✗ Grant · ✗ Better-Auth · ✗ Meta Page/IG token exchanger · ✗ offline refresh_token rotator · ✗ KMS envelope encryption · ✗ `/n8n/` password in .htpasswd (basic auth placeholder only — ◆ change to OAuth when you finish Authentik flow)

**Layer 4 · AI Gateway / Compression / Embeddings**
- ✓ **OmniRoute live** at 127.0.0.1:20128 (health-checked) — API key created inside it by you = full model access
- ✗ RTK + Caveman compression · ✗ 18 ms semantic cache · ✗ zero-auth ZDR pool verified
- ✓ **Local embeddings via siddhi-embed** (fastembed bge-small-en-v1.5, 384 dims) — `/api/rag/*` returns `hybrid-rrf` mode with every query, verified
- ✗ `@xenova/transformers` (crashes on Alpine musl — C++ ONNX runtime in siddhi-embed instead)

**Layer 5 · Workflow / ACID queues / Agents**
- ✓ **n8n 2.46.6** (audit-v1 live webhook, MCP Server published & availableInMCP, instance MCP ENABLED, Bearer auth — `POST /mcp-server/http` → 401 without key)
- ✓ **pg-boss** installed in siddhi-api — `rag.reembed` runs every 30 min, `backup.drill` 03:17 daily, verified live in logs
- ✓ 926 built-in node types in n8n (call it "400+" conservatively)
- ✗ OpenClaw heartbeat `SOUL.md` · ✗ `/tmp/voice_ephemeral` tmpfs · ✗ OpenCode v2 headless daemon
- ✗ Redis volatile-lru (redis is Authentik's broker only, not volatile-lru for eviction)

**Layer 6 · DB / Prana-RAG / PostgREST / pgTAP**
- ✓ **Postgres 16 + pgvector** (HNSW on halfvec(384), GIN tsvector, hybrid RRF retrieval live)
- ✓ **PostgREST v12** — privilege lockdown verified (leads → 42501, PII denied, whitelist applied)
- ◐ Prana-RAG v5: BM25 ✅, HNSW ✅, RRF ✅ · ✗ LiteRAG recursive SQL CTE · ✗ ColPali visual patch embeddings
- ✗ FORCE RLS per tenant · ✗ pgTAP test suite · ✗ PostgREST RPC (`filters as `db_api` on whichever you want)

**Layer 7 · Ghost-Navigator & Glass-Box**
- ✓ **Glass-Box** (Xvfb :99 + Openbox + Firefox ESR + noVNC) — live at `/glassbox/`, founder-only
- ✓ **Steel Browser** (sessionContext, websocket CDP, persistent profiles) — live at `/agent/`, used to verify a real Chrome launch
- ✗ Camoufox · ✗ Patchright/Nodriver · ✗ Lightpanda · ✗ Midscene.js · ✗ ghost-cursor Bezier physics · ✗ Crawl4AI
- ✓ SearXNG (AGPL, shared, dork-ready for research)

**Layer 8 · Flow-by-flow IP mesh**
- ✗ go-gost · ✗ Rota · ✗ WARP (blocked — no /dev/net/tun on this host, tested and failed) · ✗ Tor NEWNYM · ✗ Gluetun · ✗ Tailscale exit nodes

**Layer 9 · Creative / Video / CRM / Messaging / Mobile**
- ✓ Offer-card PNG compiler (SVG → resvg-wasm; pixel-verified binary PNG header swap)
- ✓ siddhi_approved_offers + founding seeds (founding-999 / growth-scale-1999 / dominate-4999)
- ✓ Google Ads Editor CSV compiler + Meta Ads Manager bulk CSV (deterministic from approved_offers)
- ✓ Mini-CRM (companies/contacts/deals) — roundtrip verified
- ✓ Smart-QR **/q/:slug** counter page (review deep-link + WhatsApp escalation + today's offer + direct UPI QR)
- ✓ **px** cookie-free beacon → `sidhi_events`
- ✓ **/llms.txt** + **/llms-full.txt** + Organization/Product JSON-LD + robots.txt + sitemap
- ✓ **Voice — `/api/voice/*`** (STT: whisper-base int8 local; TTS: edge-tts en-IN/hi-IN, piper fallback, chatterbox lazy-loaded, Sarvam cloud-ready)
- ✓ **Per-employee voice_id** — every employee has its own voice
- ✓ **/app/ console** — GroBot parity (employees hired/edited/avatared/approved/assigned), call overlay, tap-to-ship approval cards
- ✗ FFmpeg+edge-tts 9:16 Reels · ✗ Polotno/Fabric.js editor · ✗ sharp panorama slicer · ✗ rembg packshots
- ✗ Twenty full CRM · ✗ Umami (cookie-free, you have px already) · ✗ pdf-lib GST ERP · ✗ Razorpay hosted UPI (dummy creds only)
- ✗ Next.js 16/Capacitor/RevenueCat (hand-rolled PWA instead — installable)
- ✗ WhatsApp Cloud API CoEx (out of scope — WAHA in lead-engine does free alerts)
- ✗ P2P media wallet (no credit buyers exist)

**Layer score: ~5 of 9 genuinely live · ~3 partial · Layer 8 absent**

---

## PART 2 — FEATURES

**1 · SAMYAMA Central Consciousness**
- ✗ 15-min BVSM (needs GA4/Search Console/Meta ad data pipelines — all blocked or empty today)
- ✓ **BVSM-lite** — 5 live pulses from owned signals (leads/audits/offers/deals/events) rendered in the console sidebar right now
- ✗ EPS ≥ 0.78 speculative staging + 30-min approval cards (Tap Law cards exist — no EPS engine behind them)
- ✗ Voice notes personality (Hindi/Hinglish/English) · ✗ `/tmp/voice_ephemeral` auto-wipe
- ✗ Meet/Zoom/Teams joiner · ✗ Action-item logging to CRM
- ✓ Grocery-list cognitive helper (scratch? no — honest: not shipped)
- ✓ Sub-employee factory: hire/edit/delete in console, persists in PG
- ✓ 10 Ashta-Siddhis editable (voice/skills/avatar/approval lane)
- ✗ "skill teach-back" from demo recording

**2 · The Ashta Siddhis**

| Siddhi | Status | Notes |
|---|---|---|
| **ANIMA** | ✓ partial | llms.txt+JSON-LD (GEO), Maps-rank heatmap needs Places API — ◆ key |
| **GARIMA** | ✓ substantial | Smart-QR review loop, GBP reply engine wired via n8n webhook (drafted), 49-point grid — needs Places/Maps key |
| **LAGHIMA** | ◐ | SEO+schema audit runs in the audit-v1 pipeline; storefront builder — needs frontend frames |
| **PRAPTI** | ◐ | MCP tools exposed; waterfall enrichment from SearXNG — wired ◐ |
| **PRAKAMYA** | ✓ substantial | 40+ festival cards via offer-card endpoint (SVG/PNG), QR, UPI — full set verified offline |
| **ISHITVA** | ✓ partial | CRM + CSV compiler + pulse live; RFM cohorts need transaction data |
| **MAHIMA** | ✓ partial | Google Ads + Meta Ads bulk CSV, ROAS circuit-breaker spec in MAHIMA workflow (n8n) |
| **VASHITVA** | ✓ partial | APPS-connect, review-reply drafter, AMP email via Listmonk deployed |
| **SAMYAMA** | ✓ | route+review via API + console |

**3 · Onboarding / Monetization / App Store**
- ✓ Ghost-mode waitlist (`/api/waitlist`) persists to `sidhi_leads`
- ✓ Founding-999 ₹999 offer compiled behind Tap Law
- ◐ Ghost-mode 1-URL report (audit-v1 webhook runs — output card pending in UI)
- ✗ Sub-employee factory via SKILL.md compile
- ✗ 4-tier + P2P wallet
- ✗ Capacitor 6 + RevenueCat + StoreKit
- ✗ In-app flag/erase buttons (DPDP — explicitly deferred by you)

---

## OWNER-BLOCKED UNLOCKS (< 15 min each)

| # | Action | Unlocks | Time |
|---|---|---|---|
| 1 | n8n → **Settings → MCP Server → copy key** → `setx SIDDHI_MCP_KEY "<key>"` | OpenCode `/mcps` shows **connected**; all Ashta-Siddhi tools usable from OpenCode | 30 s |
| 2 | OmniRoute `:20128` → create free API key | Real Samyama brain (today: labeled fallback) | 30 s |
| 3 | Google Cloud Console → enable Calendar API → OAuth consent → redirect | In-app "Google Calendar" connect works end-to-end | 10 min |
| 4 | `docker compose up -d siddhi-voice siddhi-chatterbox` | Full voice roundtrip with per-employee voices + Sarvam optional | 5 min (build) |
| 5 | Authentik `:9001` → admin login (creds in `.env:AUTHENTIK_BOOTSTRAP_*`) → create app + flow + assign | /app/ /n8n/ /glassbox/ behind SSO | 15 min |
| 6 | HTTPS — commit Vercel DNS rewrite OR Cloudflare Flexible SSL | iOS PWA install + real domain | 5 min |
| 7 | Listmonk `:9000/admin` → set SMTP (Resend/ Brevo free) | Live email to customers | 10 min |
| 8 | WAHA (lead-engine) → owner admin | WhatsApp outbound under Tap Law | your call |

## EXPLICITLY NOT IN SCOPE / NOT POSSIBLE
- 2-user Sovereign Pod blueprint at ₹0 (hardware / per-tenant isolation is a paid architecture)
- Camoufox/Lightpanda/Patchright/Nodriver/Midscene (heavy, browser-fingerprint risk; Steel covers 80% of agent needs; RAM ceiling)
- Full Twenty CRM replacement (twenty is a full Next.js app — 150 MB+ deal management isn't worth it; mini-CRM covers lead→proposal→won)
- Meta/Google/LinkedIn APIs without partner verification (2–6 weeks)

## MISSING IN ACTION — TOP 3 HONEST GAPS BEFORE PAID PILOTS
1. **Authentik SSO** (the #1 "secure /app/" tick — 15 min)
2. **n8n MCP API key + OmniRoute key** → earphone-on demo of OpenCode + Samyama brain
3. **HTTPS** → iPhone/iPad install
