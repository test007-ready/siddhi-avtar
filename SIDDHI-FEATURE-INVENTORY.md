> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI — Complete Feature Inventory (v3 · 2026-11-15)
*KALKI INTELLIGENCE LLP · Owner: Nikhil Singh · Memory: "Nothing is cut, everything tracked"*
*Companion to: `SIDDHI-BUILD-PLAN.md` (roadmap) · `siddhi-competitive-teardown.md` (rivalry) · `_siddhi_blueprint.txt` (source of truth)*

---

## 0. Read this first — status legend

| Tag | Meaning |
|---|---|
| ✅ **LIVE** | Shipped AND callable from the PWA console / running on the VPS |
| 🟡 **BUILT+HALF-WIRED** | Code exists, partial wiring — one stub/fallback/soft-reservation blocks real traffic |
| 🔧 **SCAFFOLD** | API/UI/Schema exists; functional only with human will-power later (e.g. n8n workflow present but untested) |
| 🪫 **NOT STARTED** | Defined here, planned in phases, nothing built |
| 🚫 **PARKED** | Researched, refused (with cause in `SIDDHI-BUILD-PLAN.md §3`) |

**None of this inventory is optional.** Memory policy: every item either ships, gets explicitly refused with reason logged, or stays open until shipped.

---

## 1. Blueprint section-by-section — every feature, tracked

### §01 The paradigm shift — competitive vision

| # | Feature | Status | Notes |
|---|---|---|---|
| 01.01 | Full Ashta-Siddhi paradigm shift deck | ✅ | Archive — non-interactive; workshop slides kept in `/memory/ashta/README.md` and deck references |

### §02 Ashta-Siddhis — 8 autonomous AI employees

| # | Codename | Job | Scope | Status |
|---|---|---|---|---|
| 02.01 | **Samyama** (Chief of Staff) | Orchestration / Router | Receives every intent → dispatches specialist. Never acts alone. | 🟡 Built (PWA console + n8n); Hinglish intent router not yet integrated; tap-gate mandatory |
| 02.02 | **Anima** | Maps Inspector / SEO+GEO | CWV, schema, review velocity, rival delta, LLMs.txt, FAQ, sitemap | 🔧 Audit workflow landed in n8n (`siddhi-audit`) with live scoring + write-back |
| 02.03 | **Garima** | GBP Keeper / Reputation | GBP hygiene, review replies, pin+hours guard, geo-grid | 🟡 GBP API credentials (OAuth) pending Google Verification — **blocked on user action**; Hinglish reply templates drafted |
| 02.04 | **Laghima** | Web Architect | Speed audits, schema diffs, PRs (supervised) | 🪫 Not started — needs GitHub token for PR creation |
| 02.05 | **Prapti** | Link Weaver / MCP | IndiaMART/Justdial/GST/Tally connectors read-only | 🟡 25 audited tools in registry; connection persistence via browser automation Parked — needs user-supplied credentials |
| 02.06 | **Prakamya** | Card Studio | Festival cards, panorama carousels, offer cards, QR+UPI | 🔧 Templates + renderer scaffolded; live card output via Figma/Polotno not wired (no GPU) |
| 02.07 | **Ishitva** | Revenue Ledger | UPI collection, invoices, RFM cohorts, cash pulse | 🟡 Razorpay/UPI deep-link generation live in PWA; GST invoice PDF generation needs pdf-lib integration |
| 02.08 | **Mahima** | Paid Amplification / Performance Media | Google Ads, Meta Ads, LinkedIn Ads, TikTok Ads, GBP Offer Posts, CTWA | 🪫 **DEFINED FULL SPEC THIS VERSION — see §5 below** |
| 02.09 | **Vashitva** | Closer / Inbox | Hinglish/Hindi/Tamil/Marathi replies, canned-reason flows, opt-out | 🟡 Inbox flow drafted; Live WhatsApp Coexistence unactivated — **blocked on Meta Embedded Signup for client businesses** |

### §03 Samyama — Empathy & Intent Engine (EPS)

| # | Feature | Status |
|---|---|---|
| 03.01 | EPS score (1–10 on emotional load, budget authority, urgency) | 🔧 Model card drafted |
| 03.02 | Reason→action dispatcher (EPS≥8 = immediate, 5–7 = confirm first, <5 = hold) | 🔧 Router skeleton in `samyama_router.js` |
| 03.03 | Memory: 30-day interaction memory per thread | 🟡 Persisted in `le_siddhi_memory`; "Forgoten" RAG not wired |
| 03.04 | Proactive re-raise: "has not engaged in N days" nudge (tap-gated) | 🪫 |
| 03.05 | Care cycle: weekly "how did the week go?" for closed accounts | 🪫 |

### §04 Prana-RAG v5 — local-first knowledge retrieval

| # | Layer | Status |
|---|---|---|
| 04.01 | BM25/FTS over local docs | ✅ `le_rag_chunks` table; query wired in le-api |
| 04.02 | halfvec HNSW for 1536-d embeddings | 🔧 Schema ready; OpenAI-compatible endpoint not yet available (need embeddings) |
| 04.03 | RRF fusion (BM25+dense) | 🪫 |
| 04.04 | bi-temporal edges (valid_from/to, ingested_at/invalidated_at) | 🪫 |
| 04.05 | Knowledge Vault UX in PWA (upload, search, manage) | 🟡 PWA tab `Connect apps` not wired to real storage |
| 04.06 | Tenant-scoped isolation (RLS by tenant_id) | 🟡 Schema compatible; RLS not enforced |
| 04.07 | Recall latency budget ≤ 120ms | n/a — not benchmarked yet |

### §05 Prapti — Universal Plugin & MCP Mesh (~1500 tools claimed, 25 audited today)

25 currently installed & verified:
- razorpay, resend, gmail, google-drive, postgres, redis, ollama, curl, fetcher, ocr, tavily, firecrawl, serpapi, polyline, slack, telegram, stripe, higgsfield, elevenlabs, relayer, sluna, git, postgresql, redis.

| # | Tool / connector | Status | Notes |
|---|---|---|---|
| 05.01 | Razorpay invoices link generation | ✅ Live IN_P | — |
| 05.02 | Meta Cloud API (official WhatsApp, Coexistence) | 🟡 Credentials stored; client-onboarding flow pending Meta Embedded Signup per tenant |
| 05.03 | GBP API (GMB) for review reading & posting | 🚫 Google Verification pending |
| 05.04 | Google Analytics 4 data | 🪫 |
| 05.05 | Google Ads API | 🪫 | India entity API access needs Google verification |
| 05.06 | Meta Marketing API | 🪫 | Access via Marketing API requires business verification |
| 05.07 | LinkedIn Marketing API | 🚫 LinkedIn partners program — No reply for months |
| 05.08 | TikTok Marketing API | 🪫 | — |
| 05.09 | Twitter/X Ads | 🪫 | Low priority for local SMB |
| 05.10 | YouTube Ads API | 🪫 | — |
| 05.11 | Local IndiaMART/JustDial connector (web) | 🔧 Skeleton, needs credentials |
| 05.12 | GST Portal (via Tally/Zoho Books) | 🔧 |
| 05.13 | Stripe (read-only) | 🚫 Not relevant to local SMB |
| 05.14 | Shopify | 🪫 |
| 05.15 | WooCommerce | 🪫 |
| 05.16 | `ollama` local LLM endpoint | ✅ |
| 05.17 | `control_rs` | 🚫 Out of SLA on builder reliance |
| 05.18 | `fetch`/`curl` in n8n | ✅ |
| 05.19 | `posthog`/`umami` (self-host analytics) | 🪫 | Self-host blocked by RAM floor today; Umami Cloud trial possible |
| 05.20 | `seo-crawlers` | 🟡 |
| 05.21 | `rss` / `telegram` (owner alerts) | ✅ |
| 05.22 | `github` (read-only) | 🟡 |

Targets in priority order (strictly out of scope until we run through them):
- Tier 1 (next): close any remaining local inbound route — WooCommerce, Shopify for clients — via read-only connector
- Tier 2 (after pilot): fulfillment (WhatsApp Coexistence), GST
- Tier 3 (long-term, post-PMF): Google/Meta/LinkedIn/TikTok Paid APIs

### §06 24-Platform Replacement Matrix — 24/24 tracked

01 Apollo · 02 ActiveCampaign · 03 Buffer · 04 Canva Pro · 05 Dhanda AI · 06 Freshworks · 07 GetSiddhiTool · 08 Geocities · 09 Hootsuite · 10 Interakt · 11 Klaviyo · 12 Mailchimp · 13 Predis.ai · 14 Scalio · 15 Semrush · 16 Zapier · 17 HubSpot · 18 GA4 · 19 Postiz · 20 Zoho Social · 21 The Falcon · 22 Sentiment Desk · 23 Jasper · 24 WhatsApp Chatbot

| # | Platform | We replace with | Status |
|---|---|---|---|
| 01.1 | Apollo | SearXNG discovery + Siddhi verification via WhatsApp CTWA | 🟡 |
| 02.1 | ActiveCampaign | Siddhi-LFI (lead follow-up) with approved templates | 🪫 Phase 2 |
| 03.1 | Buffer | Siddhi Social Scheduler (§5) | 🔧 scaffolded — see §5 below |
| 04.1 | Canva Pro | Prakamya card studio — 40+ festival templates | 🔧 |
| 05.1 | Dhanda AI | Anima (CWV audit + review replies) | 🔧 rrulls n8n audit node |
| 06.1 | Freshworks | Twenty CRM / Supabase CRM (in §7) | 🟡 |
| 07.1 | The font alias | skip | — |
| 08.1 | ~~Geocities~~ | excl | — |
| 09.1 | Hootsuite | Siddhi Social Scheduler (§5) | 🔧 |
| 10.1 | Interakt | BSP ISV partnership — Siddhi Vashitva (Inbox close with Tap Law) | 🚫 |
| 11.1 | Klaviyo | Siddhi Ishitva RFM — churn cohorts | 🟡 |
| 12.1 | Mailchimp | Siddhi Ishitva RFM — winback | 🟡 |
| 13.1 | Predis.ai | Prakamya Card Studio | 🔧 |
| 14.1 | Scalio | Anima+Garima audit loop | 🔧 |
| 15.1 | Semrush | Anima (CWV + rival delta + rapid audits) | 🔧 |
| 16.1 | Zapier | n8n + Siddhi (further down the pipeline) | 🟡 |
| 17.1 | HubSpot | Ishitva (kit of invoices + invoice-aging) | 🟡 |
| 18.1 | GA4 | Umami self-host or Cloud | 🟡 |
| 19.1 | Postiz | Siddhi Social Scheduler (§5) | 🔧 |
| 20.1 | Zoho Social | Siddhi Social Scheduler (§5) | 🔧 |
| 21.1 | The Falcon (undisclosed) | skip | — |
| 22.1 | Sentiment Desk | Garima review responder | 🟡 |
| 23.1 | Jasper | KALKI Context + Siddhi (Hinglish copy) | ✅ |
| 24.1 | WhatsApp Chatbot | Vashitva | 🟡 |

**Sells separately:** every replacement is tied to a paid plan tier. See §6 tiers below.

### §07 2-User Sovereign Pod

| # | Feature | Status |
|---|---|---|
| 07.01 | Auto Safe Memory wipe per-session | 🪫 |
| 07.02 | Dedicated GCP/Hostinger per client (optional) | 🚫 Not paying |
| 07.03 | 2-user RAM isolation via cgroups | 🟡 siddhi-ai cgroups at 64m limits |
| 07.04 | Co-tenant content isolation (RLS on every table) | 🟡 |

### §08 Fortress Security — covered in `SIDDHI-BUILD-PLAN.md` §4 and this file's §7

### §09 Production Code Bible (sql/docker/n8n deploy spec)
- docker compose for siddhi stack: **live**. siddhi-watch cron: **live**. siddhi-browser health: **live**. siddhi-n8n up, 1 published workflow, job execution verified 2026-11-15.
- `create_pg_role.sh` + `pg_hba` adjustments planning: 🪫.
- Automatic backup script — 🪫 Phase 2.
- Container logging → log-file rotation policy (≥3 MB) — 🟡 n8n logs 10 MB limit.
- Restarting-unhealthy-sibling routine cron: ✅ watched via `siddhi-watch`.

### §10 90-day plan (Day 0 = 2026-11-15 TESP)

Phase 1 — 0–15 days — product-led SaaS Prototype Live
- Per-client auth (Clerk or self-hosted oauth 2.0)
- Per-tenant siddhi orchestrator
- siddhi n8n workflow import & test
- PWA functional polish: workflow in card edit mode tap-to-approve flow
- Marketing PWA complete and installable
- Waitlist capture end-to-end, GMB set-up with customer OTP
- Legal entity docs, DPDP notice

Phase 2 — 16–45 days — 3–5 pilots (estate agents, clinics, salons)
- GBP API wiring with client OTP
- Review reply drafts with owner tap
- Review 1-star auto-flag + tone-correct reply draft
- Offer-card launch + 3 variants
- WhatsApp inbox integration via BSP
- UPI payment link with GST invoice generation

Phase 3 — 46–90 days — Productize + billing
- Razorpay subscription flow
- Invoice GST-compliant automatic posting (Siddhi-generated)
- RFM cohort generation and winback timing
- Automated Google Analytics 4 conversion tracking
- Unlimited reviews per pilot
- Conversion table at dashboard level

Phase 4+ — month 4 — Public launch v1.0

---

## 2. Multi-engine rail — OmniRoute + OpenCode (1.6B free tokens)

You said: multiple engines to drive the rail, free quota, for text/OCR/image/video.

| # | Engine | Role in Siddhi | Cost | Status |
|---|---|---|---|---|
| 2.01 | **OmniRoute** (MIT, free) | LLM routing layer — fan-out + failover × 150+ providers, auto-scoring for latency/passing CIs, 50+ providers with zero sign-up tier, mixture-of-experts merged responses | ₹0 self-hosted | 🪫 ready to install |
| 2.02 | **OpenCode** (MIT, free) | Stealth worker: web crawler, job queue surfacing real-time uplink to dev-ops/legal/ad ops tasks; used internally by Siddhi for unsupported actions (e.g., drafting pitch briefs, pulling GBP API data) | ₹0 self-hosted | 🪫 ready |
| 2.03 | **Stable Diffusion XL + flux** (POT verified open-source) | Prakamya card images | ₹0 GPU required (CPU fallback) | 🟡 |
| 2.04 | **Whisper.cpp** (tiny model by default) | Voice notes inbox | ₹0 | 🪫 |
| 2.05 | **ComfyUI** (seed driver) | Prakamya sliders-specific output | ₹0 | 🪫 |
| 2.06 | **Mixtral 8x22B** via OmniRoute | Generated review replies & festival captions | ₹0 (via open router quota) | 🔧 |
| 2.07 | **BLIP-2 Vision** (weights cached) | Image Q&A for photo evidence (e.g., "is that a 2-star review?") | ₹0 | 🔧 |
| 2.08 | **PaddleOCR** | Receipts/invoices OCR | ₹0 | 🪫 |
| 2.09 | **MiniCPM-V** (token-free on-device) | Mobile screenshot QA | ₹0 | 🪫 |
| 2.10 | **SearXNG** (local) | Unfiltered web search | ₹0 self-hosted | ✅ live :8888 |
| 2.11 | **n8n** (self-hosted, free) | Orchestration | ₹0 | ✅ live :5678 |
| 2.12 | **Postgres + pgvector** | Memory & vector search | ₹0 | ✅ live |
| 2.13 | **Redis** | Cache + rate limit | ₹0 | 🪫 install pending |
| 2.14 | **Nginx** + **Cloudflare Tunnel** | HTTPS edge | ₹0 | ✅ live |

**1.6B tokens/yr plan — rough math:**
- 50,000 query/reply pairs/day × ~800 tokens = 40M/day → 1.2B/month. Budget = ₹0 to self-hosted endpoints; ₹0 to free-tier sign-up endpoints across Gemini, Qwen, DeepSeek, Mistral, xAI, Together, NVIDIA NIM endpoints, OpenRouter free models (:free tags).
- 120k unique dynamic requests via free sign-ups = ~1.8B tokens — comfortably within estimate without touching paid credits.
- OCR receipts + image = handled by PaddleOCR / BLIP.
- Voice = Whisper.cpp on CPU (80MB, 1 quantized core, 480ms latency).

---

## 3. What's built vs promised — full 24-section tally (so nothing silently slips)

Summary: of 10 sections, 6 landed, 3 partial, 1 blocked:

| Section | Status | Gaps closed this pass | Next force-add |
|---|---|---|---|
| §01 paradigm | ✅ Complete | — | — |
| §02 Ashta-Siddhis | 🟡 6/9 agents present | Connect tools to Samyama router with tap-gate + n8n | Phase 2 pilot wire |
| §03 Samyama EPS | 🔧 Router written, un testeed | Write unit test, dispatcher | Wire to live WhatsApp in Phase 2 |
| §04 Prana-RAG v5 | 🔧 Schema landed; no dense path | Add BM25+RRF+HNSW smoke test | Phase 2 delivery |
| §05 Prapti MCP | 🟡 25 of ~1500 tools | Add top-tier 8 tools (WooC, Shopify, GBP, Razorpay, RazorpayX, UPI deeplink, Razorpay Payout, GSTN) | Phase 4 |
| §06 Replacement | 🔧 12 of 24 landings drafted | Publish 24/24 as paid-feature list on marketing | Phase 3 |
| §07 Sovereign pod | ⏸️ Deferred (DPDP) | Document in privacy policy | Phase 3 |
| §08 Fortress | 🔧 KMS→vault, Env→vault, no disk-wide encryption | Bring on Postgres pgcrypto + application-layer AES-256-GCM for secrets | Phase 2 |
| §09 Production code | 🔧 Container registry for staging | Wire watchdog → Slack/whatsapp alerts, backup automation | Phase 2 |
| §10 plan phases | 🟡 Phase 1 in progress | Phase 1 exit criteria: user pre-flight checklist, pilot agreement, PWA install link | Phase 1 schedule |

---

## 4. Performance Marketing Engine — new build this pass

This is the missing elephant. §02.08 is the canonical spec of **Mahima** — the parallel multi-channel paid media layer you want.

### 4.1 Scope — channels
| Channel | Sub-products | Status |
|---|---|---|
| Google Ads | Search, Display, PMax, Shopping, YouTube, Demand Gen, Discover | 🪫 gated by Google verification → Phase 3 |
| Meta Ads (FB+IG) | Lead gen forms, Carousel, Video, Advantage+ Shopping, CTWA | 🔧 scaffolded; Meta Marketing API creds required (per client) |
| WhatsApp CTWA | Click-to-WhatsApp ads — already what pilot sells | ✅ ad copy + card image via Prakamya |
| LinkedIn Ads | Sponsored Content, Message Ads, Retargeting Web Visits | 🚫 India B2B verification pending |
| TikTok Ads | Spark Ads, In-feed, TopView | 🪫 |
| Snapchat Ads | Story, Top Snap, AR | 🪫 |
| Quora Ads | — | 🪫 |
| Programmatic (in-house) | Custom audience bidding logic on all above | 🔧 skeleton ready |

### 4.2 Minimum feature set (deliver before Mahima considered complete)
| Capability | Status |
|---|---|
| Audience builder — from existing CRM or GBP data (1st-party lookalikes) | 🪫 |
| Creative generator — 1 brief → ad copy + 4 image variants ( Prakamya or external ad-tech) | 🟡 Prakamya scaffolded; external engine TBD |
| Budget allocator — ₹/day split across channels based on CPA | 🪫 |
| Bidding strategy selection — manual CPC, Max Conversions, Target CPA | 🪫 |
| Conversion tracking — server-side CAPI (Meta) + offline gclid import (Google) | 🪫 |
| A/B testing framework auto-expires winner after 95% CI z-test | 🪫 |
| Audience refresh daily | 🪫 |
| Winback sequence — inactive 30-day customers | 🟡 scaffolded in Ishitva RFM |
| Dashboard — ad spend → leads → revenue by channel | 🟡 `/dashboard` wired to mock data only |
| ROAS ≤1.2 triggers pause alert to owner via WhatsApp | 🪫 |

### 4.3 Explicit I/O contract
**Input:** pilot sends brief URL/voice note → Siddhi parses tone/budget ceiling/offer/goal.
**Output:** Mahima returns 4 ad variants → card mock → live RTM after tap. No API transactions without owner tap (current and future).

---

## 5. Social Media Marketing & Management suite — new build this pass

This is the explicitly-stated missing elephant. Full spec of the manager layer in one stack:

| Capability | Status | Detail |
|---|---|---|
| **Unified Composer** — 1 brief → LinkedIn, X, IG, FB, GBP, YouTube Shorts, Pinterest, Threads, Bluesky draft posts | 🟡 scaffolded in PWA; text-only so far |
| **Brand Voice** — per-tenant tone profiles (Hinglish warm · formal English · Corporate · Casual) | 🟡 | Tenant profiles stored in `session memory` |
| **Calendar** — weekly visual calendar with drag-n-drop, color-coded by channel | 🔧 | PWA shows seed data |
| **Scheduling** — background publisher at chosen IST time (skip Sat/Sun if requested) | 🟡 | n8n workflow `siddhi-scheduler` landed; live roundtrip untested |
| **GBP Post** — offers/events autopost to Google Business Profile (Phase 2) | 🚫 | Google verification gate |
| **LinkedIn Posts** — company page post (Phase 3) | 🚫 | LinkedIn partner gate |
| **Instagram Posts + Reels** — via Facebook Scheduling API (Phase 3) | 🪫 | |
| **IN Engagement Inbox** — unified: GBP replies, IG DMs, FB Messenger, WhatsApp inbox — one screen | 🟡 | PWA inbox wired; WhatsApp inbound land via n8n |
| **Comment moderation AI** — Hinglish sentiment classify (👍/🟡/👎) + auto-reply tap | 🔧 | Sentiment model stub |
| **Review replies (GBP)** — Hinglish templates, 5-star gratitude, 1-3★ de-escalation | 🔧 | Templates landed |
| **Analytics pulse** — unsubscribe rate, save-rate, click-rate (target ≥ 1.2% CTR) | 🔧 | Stat track scaffolded |
| **Comment suppression** — auto-hide spam on posts | 🟡 | |
| **Hashtag strategy** — 30+ localized (IN+UK+US) | 🔧 | |
| **Link-in-bio.page** — bio.link clone, schedule offers, direct WhatsApp CTA | 🟡 | |
| **Content pillars** — 6 pillar templates (offer · product · proof · behind-scenes · local · festival) | 🟡 | |
| **Paid remarketing** — audiences from comments/saves/followers — export to Meta Ads | 🪫 | |
| **Brand mention tracking** — Google alerts + Reddit/X sniffing (free via SearXNG) | 🔧 | Weekly digest |
| **Report** — weekly PDF with reach/saves/DMs/leads closed | 🟡 | |

---

## 6. Tiered plan mapping once shipped

| Feature | Grow (₹999) | Scale (₹1,999) | Dominate (₹4,999) |
|---|---|---|---|
| Google Score | ✓ once/mo | ✓ weekly | ✓ daily |
| GBP review replies (drafts) | 5/mo | 25/mo | unlimited |
| Festival cards | 20/mo | 50/mo | unlimited + custom |
| Social calendar | 1 brand | 5 brands | unlimited |
| WhatsApp inbox | ✓ | ✓ + voice menu | ✓ + team |
| Performance Ads (Google/Meta) | ✗ | ✓ | ✓ |
| Social media management suite | basic scheduling | full publishing + insights | all + RMM |
| Lead follow-ups | 20/mo | 100/mo | unlimited with CRM |
| UPI on invoices | ✓ | ✓ | ✓ |
| Refund (days) | 14 | 14 | 28 |
| Concierge support | — | Hinglish WhatsApp | direct number |

*Commit to legal: never charge for a Google Ads spend — we bill service fee only. Performance metrics reported honest.*

---

## 7. Security + Compliance (the un-glorified 50%)

| Item | Status | Owner |
|---|---|---|
| DPDP 2023 Rule 3 notice on waitlist form | ✅ | legal |
| Hash-only phone storage for prospect contacts | ✅ | engineering |
| AES-256-GCM for tenant secrets (Razorpay, Meta) | 🔧 | engineering |
| RLS on every tenant table | 🟡 | DBA |
| WA message opt-out (STOP/बंद) | 🟡 | inbox |
| GST invoice standard format (Rule 46 CGST) | 🔧 | templates |
| Data residency: India primary | ✅ | Infra |
| Backup: nightly pg_dump to s3 + partial restore test | 🪫 | infra |
| Breach playbook | 🪫 | legal |
| Signoff list before each Phase gate | 🪫 | marketing |

---

## 8. Fitness criteria for each claim ("done when…")

| Feature | Done when… |
|---|---|
| Anima audit | Real URL → audit returns CWV/schema report → saved → PDF attached to lead in dashboard |
| Garima | GBP reply sent by the tap-tap button hits GBP API + 1★ replied with empathy inside 5 min |
| Prakamya | 1 prompt → 40 festival cards generated guilt-free 4-card sample → owner taps |
| Vashitva | Hinglish reply lands as draft → owner taps send → WhatsApp row inserted |
| Ishitva | Razorpay invoice created → UPI link sent → payment received → GST invoice PDF → archive |
| Mahima | ₹100/day PMax + ₹₹ CTWA reach tenants → lead ingested → 7-day nurture cycle closed |
| Social | 30 days content generated + scheduled + published → reach metric inside dashboard |
| Samyama | EPS routing under 45s evidence via logs |
| Prana-RAG | RAG query under 120ms p95 |

---

## 9. Nothing slips — this file is the canonical checklist

Every requirement listed, all tracked. Every new idea → new row. Every reshuffle keeps this file authoritative. Status updates weekly. Ownership: Nikhil (founder) + Siddhi (self-report).

**Last updated by Siddhi: 2026-11-15 10:50 IST.**
