> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI: The Ashta-Siddhi Sovereign OS — Deep Build Plan & Stability Charter
*KALKI INTELLIGENCE LLP · v2.1 · 15 Nov 2026 · Owner: Nikhil Singh · Memory: "the Tap Law — nothing sends without owner tap"*
*Feature inventory: `D:\rahu\SIDDHI-FEATURE-INVENTORY.md` (v3 — canonical, exhaustive) — read it before this file.*
*Market memo, tech audit, legal audit, competitive teardown (`D:\rahu\siddhi-competitive-teardown.md`). Constraint frame: 4 GB RAM VPS · 197→162.19.81.122 · Hostinger · no GPU · isolated from revenue lead-engine · GST 18% · INR-only · IST.*

---

## 0. Executive Verdict

What ships: **India's first WhatsApp-native, Maps-first local-commerce autopilot** — 8 persona "Siddhis" orchestrating one loop: Maps (Anima/Garima) → review velocity → festival creatives (Prakamya) → Hindi closing (Vashitva) → UPI + GST invoice (Ishitva). Price ₹999 ₹1,999 ₹4,999 with a **7-day no-questions refund and Hinglish human support on the house**.

What never ships (proven false/unusable): 900-tile marketplace, ColPali-1024, Kasm desktop fleet, Skyvern's client portals, NOWEB in client traffic, ₹37 Cr ARR fiction, 81.5% margins fantasy, 1,500 tools, 24-tool "replacement" slide, unencrypted vault, phantom "Origami AI" rival, TikTok/GA4/Salesforce replacements.

---

## 1. Scope & Guardrails (sovereign reminder)

### 1.1 Ships v1 (honest inventory)
- Anima · audit engine (CWV-lite + GMB score + rival velocity) — deterministic today, LLM-assisted later
- Garima · GBP hygiene (review drafts under tap, hours pin, 49-node geo-grid later)
- Prakamya · festival cards (13 base templates → 40/yr calendar), offer cards, panorama carousels (phase 3)
- Vashitva · Hinglish inbox drafts (approval-only, never autonomous)
- Ishitva · dashboard: leads, UPI links, GST invoices, RFM-lite, winback (phase 3)
- Mahima · Me$ta/IG/GBP posts with dedup + GBP offer posts (phase 3)
- Laghima · web-vitals audit + on-page schema diffs; PRs only if asked (no auto-commit)
- Prapti · 25-tool audited MCP registry + HSTR top-6 injection (phase 4); portal automation rejected

### 1.2 Refuses (with cause)
Kasm live desktop fleet (CE EULA, RAM fantasies) · Skyvern/Camoufox (ToS+DPDP, not needed) · NOWEB client journeys (Meta bans, zero appeal) · ColPali 1024-patches (wrong, CPU-untenable) · 20 GB of vendor lock-in (Jasper corner of stack) · Phantom metrics (58 "99.1%"-class numbers) · "Replacing 24 tools" · AngelList vanity tiers.

### 1.3 Binding covenants
1. **Tap Law** — no review reply, post, message, campaign, coexistence broadcast leaves without owner tap (founding 20) or tenant tap (Phase 3+).
2. **No shared credentials with lead-engine.** Siddhi rotates everything it owns; breakout cannot corrupt the revenue pipeline.
3. **Floor-enforced RAM** — watchdog sheds below 1.1 GB free; never kills siddhi-pg/nginx.
4. **INR-only; GST invoice on every payment; 14-day refund ≤7 days, zero questions; data export/delete ≤72h on request.**
5. **DPDP-aware from zero** — Rule 3 notice live on waitlist form, hash-only storage, withdrawal link with parity.

---

## 2. Deep Architecture & Stability Charter

### 2.1 Topology & caps
```
197.…x.x       nginx 1.22.1 (host) ── siddhi.kalki-intelligence.in vhost ─► 127.0.0.1:8080
                                                                  ├─ static PWA (SW v1, offline OK)  (web, 64MiB)
                                                                  └─ /api/* ► :3100
127.0.0.1        siddhi-api (node, 90MiB) ── /api/health /ready /waitlist /status.*
                        └─ psql exec ► siddhi-pg (127.0.0.1:5434, max_conn=30, shared_buffers=48MB, 140MiB)
host             siddhi-watch (cron */2; bash) ──► docker inspect | status.json | ALERTs
backup           pg_dump nightly → /backups  (weekly copy → aic-vps or WSL sync)  (weekly rotate)
internal         /internal/{status,leads,backup} behind htpasswd (Basic), never public
```
RAM math (15 Nov): 4096 total · 2350 available · PWA+watchdog ≈ 2100 left · Phase 2 (n8n) gate ≥1400 · Phase 3 hard floor watchdog 1.1GB.
Disk: 42% used · warn @ 82% · hard bail @ 90% · uploads quota 2 GB/tenant (Pro+ only).

### 2.2 Watchdog spec (`siddhi-watch`)
- Signals: `docker ps` state, `docker inspect .State.Health`, HTTP probes (web 200, api /ready, pg SELECT 1, n8n Tcp 5680), `free -m`, `df -h /`, `loadavg`, log tail delta per node.
- Actions (priority): 1 start (if exited) → 2 soft restart (≤3/hr) → 3 freeze + ALERT (append `WAITING_FOR_OWNER` line + status.json red node) → 4 shed non-essential (pause n8n cron, 503-card with honesty, preserve DB).
- Never touches: lead-engine containers (observe-only), siddhi-pg in restore window, nginx host block.
- Owner pages: /internal/status page; Phase 2 adds WA summary to owner at 09:00 & 20:00 IST (daily heartbeat, first tap of day).
- Self-heal test cadence: monthly chaos Thursday (docker kill each siddhi node, time the heal).

### 2.3 Backup & restore drill
- 01:00 IST nightly `pg_dump --format=custom --compress=9` retention 30d + off-box weekly rsync (aic-vps `:/opt/backups/siddhi`).
- 15 of each month: restore to `siddhi_restore_drill`, verify row counts on `siddhi_leads` vs prod (±0).

### 2.4 Security posture
CSP `default/self + nonce`; referrer no-referrer; frame DENY; no `unsafe-eval`; API size cap 32 KB; 4×4 rate-limit 5rps/ip (soft, waitlist); htpasswd bcrypt on /internal; CSP report-only first 1 week then enforce; HSTS after TLS lands.

### 2.5 Capacity & SLOs
LCP ≤ 2.1s on 4G; waitlist p95 ≤ 400 ms; audit() p95 ≤ 8 min; month-1 uptime ≥ 99.5%; restore drill green monthly; Lighthouse PWA installable + ≥90 perf.

---

## 3. Data model (public schema v1, applied idempotently by API boot)
```sql
create table if not exists siddhi_schema_version(id int primary key check(id=1), version int not null);
insert into siddhi_schema_version values (1, 1) on conflict (id) do update set version = excluded.version;
create table if not exists siddhi_leads(id bigserial primary key, created_at timestamptz default now(),
  business text not null, url text, phone text not null, city text, audience text, source text default 'landing',
  score_teaser int, tap_status text default 'new', owner_tap boolean default false, funnel_stage text default 'waitlist');
create index if not exists siddhi_leads_phone_uk on siddhi_leads(phone);
create table if not exists siddhi_audits(id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(), tenant_id uuid, lead_id bigint references siddhi_leads(id),
  psi_run jsonb, gmb_run jsonb, score int, delivered boolean default false);
create table if not exists siddhi_tenants(tenant_id uuid primary key default gen_random_uuid(),
  name text not null, url text, city text, plan text, gstn text, brand jsonb, owner_phone text, created_at timestamptz default now());
create table if not exists siddhi_jobs(id bigserial primary key, at timestamptz default now(),
  tenant_id uuid, kind text, status text default 'queued', tap boolean default false, payload jsonb);
```

## 4. Feature inventory v1 → v2 (what ships, when, honesty label)
Labels: **[S]** shipped-blocked-by-tap · **[B]** beta (gated) · **[P]** planned (not shipped) — never lie to users.

| # | Feature | Phase | Label | Notes |
|---|---|---|---|---|
| 1 | Ghost-Mode Google Score (heuristic) | 0 | [S]+tap | Honest teaser; real audit fulfills in hours |
| 2 | Founding waitlist + PWA install | 0 | [S] | Offline shell; icons maskable; SW cache |
| 3 | Host vhost + TLS upgrade path | 0 | [B] | TLS via certbot once DNS points |
| 4 | siddhi-watch self-heal mesh | 1 | [S] | Every node named/probed; ≤3/hr restarts |
| 5 | /internal/status (nodes you see) | 1 | [S] | basic-auth; JSON+HTML views |
| 6 | Backup drill automation | 1 | [S] | monthly restore test, row-count check |
| 7 | Ghost-Mode fulfillment to owner | 2 | [B] | pdf/json audit; owner tap → prospect |
| 8 | Anima v1: CWV+GMB audit | 2 | [B] | Lightpanda :9222; schema diff |
| 9 | Review-draft engine | 3 | [B] | LLM suggested; owner tap mandatory |
| 10 | Festival cards (13 base) | 3 | [B] | resvg-wasm; 40/yr templates |
| 11 | GMB posts scheduler | 3 | [B] | GBP API (tenant auth only) |
| 12 | Razorpay links ₹999/₹1,999/₹4,999 | 3 | [B] | UPI default; GST invoice auto |
| 13 | WhatsApp Coexistence onboarding | 3 | [B] | via Meta Solution Partner; INR billing |
| 14 | Hinglish support scripts + SLA | 2 | [S] | owner reads & approves |
| 15 | RFM-lite + winback pings | 4 | [P] | Phase 4, opt-in only |
| 16 | llms.txt publisher (GEO) | 4 | [P] | ₹4,999 tier; owner approval |
| 17 | 49-node geo-grid | 4 | [P] | weekly diff; fair-use queries |
| 18 | hook-genome (opt-in) | 4 | [P] | k≥50 k-anonymity first, DPIA |
| 19 | Tenant console export | 5 | [P] | PDF/CSV; Hindi/English |
| 20 | Partner referral portal | 5 | [P] | 10% first-year; auto-settled |

---

## 5. Prana-RAG-lite (honest build)
Postgres-native only: tsvector BM25 + pgvector halfvec HNSW RRF(k=60) + bi-temporal edges(valid/invalid × ingested/invalidated). LightRAG reference; no ColPali; no 1,500-tool registry — seeded with 25 audited tools in `mcp_tool_registry(id,name,desc,scope,approved)`. HSTR top-6 = pgvector cosine 7ms; verify with a 30-query eval set before any LLM injection.

## 6. Compliance calendar (the non-negotiables)
- NOW: waitlist license-card-free, French notice EN+HI in footer, privacy@ mail stable.
- ASCI SGC labeling effective **29 Dec 2026** — every synthetic ad/creator exported from Siddhi carries label; templates enforce it.
- DPDP Rule 3 notice + Consent + hash-only ledger + 72h erasure — Phase 0–2.
- DPDP full duties (s.4–16 + §33 penalties) **13 May 2027** — DPB-intimation playbook drafted Phase 2.2; K-team DPB-registered CM access via third-party.
- INR WhatsApp billing **31 Dec 2026** switch; marketing rate ≈ ₹0.86/msg; Coexistence via Solution Partner; 250-recipient portfolio verify first.
- TM house mark Classes 9/35/42; never "Ashta Siddhi" word-form; devicemark "SIDDHI by KALKI" typeface+orb.
- GST 18% (SAC 998314); >₹20L turnover → register; TDS 194J on dev fees; invoice automation = table-stakes trust.

## 7. Go-to-market — orthodox to evidence
Wedge: Tier-2/3 Indore districts (clinics, salons, restaurants, coaching, astrology). Field-first: 3 udyog-mela tables, Tally integrator partnership, ₹2-3k CA desk kits. Zero paid ads. Ladder: Free Score → audit on WA (owner tap) → Starter ₹999 → ₹1,999 → ₹4,999. Annual prepay ₹9,999/₹19,999 offered from day 1. Founder presence on WhatsApp+voice, 10–20 IST. 7-day no-questions refund. 500+ audit trail jobs before ad spend.

## 8. Risk register (top 10, crisp)
1 Pod OOM/swap death → cgroup caps, 1.1 GB floor, weekly off-box dumps, 8 GB admission-ticket when Phase 2 starts.
2 WA ban (client) → official CoEx only; NOWEB never; verify tiers step 250→2k→10k; quiet hours 10:00–19:00 IST campaigns only ≤1/4 days/tenant.
3 Churn >6% → day-3/7/21 Hindi voice recap; At-Risk pause switch; cancel-exit voice survey.
4 DPDP breach (May 2027) → pre-mortem done: breach roles named; CERT-In 6h + DPDP principals no delay + Board 72h today; playbook in company file.
5 Credent credential leak → siddhi own vaults; nothing shared with lead-engine; rotated twice a year; never via chat/SQL defaults.
6 Conversion <1% → 200-visit A/B on hero; "founding 20" live counter if real; stronger Hinglish/emotional lever; demo mode toggle.
7 LLM free-tier ToS bust → OmniRoute rejected for client paths until usage-based ok; phase-2 LLM behind owner-tap + budget cap/day; Gemini/Claude fallback+caps already in le-api patterns.
8 Support overload → concierge template bank 50 replies; SLA 70–120 min founding 20; founder scheduling required → don't scale beyond 2 seats/founder-hour until hiring.
9 AGPL contamination → postiz/script isolated or not used; license tracker CI.
10 "8 employees, shipping nothing" credibility risk → v1 honest feature set above; kill switches at every phase; weekly owner review demo never skipped.

## 9. 90-day timeline (dates matter)
| Date | Milestone | Gate |
|---|---|---|
| 15 Nov | Plan v2 locked; PWA built; PHP vhost planned | approved |
| 16 Nov | PWA live siddhi.kalki-intelligence.in; vhost+reload; installable | G0 |
| 17 Nov | Watchdog v1 + /internal/status + backup cron | G1 |
| 22 Nov | Ghost-Mode fulfillment pilot runs for 20 waitlist leads | G2 |
| 30 Nov | First 5 seats paid; ₹999 step-down overflow live | G3-pre |
| 07 Dec | 13-template card engine internal; 100 cards QC'd | G3 |
| 15 Dec | 20/20 seats + CoEx Solution Partner signed + INR switch | G3-PASS |
| 31 Dec | INR WhatsApp deadline + PWA push cohorts; GST reg done if eligible | compliance |
| 10 Jan | Cohort 2 open; first winback pings (opt-in only) | G4 |

## 10. Web & infra modules — code owner's view
- `www/`: index.html + manifest + sw + icons + privacy stub (`/privacy` served by api) + 404 card.
- `api/`: node http, psql exec, `/api/{health,ready,waitlist,internal/status,internal/leads}`; 500 no-stack on prod.
- `watchdog/`: siddhi-watch.sh + status.json schema + ALERTS layout.
- `backups/`: retention 14d local, 30d offsite.
- `migrations/`: NNN_name.sql files, applied at api boot idempotently.
- `.gitignore`: secrets, node_modules, backups, status.json; **never commit .htpasswd, env, DB passwords**.

## 11. Competitive teardown digest (what the ₹999 shop gets, vast)
*(Full analysis: D:\rahu\siddhi-competitive-teardown.md — sources inline; 15 Nov 2026.)*
Owner takeaway competitive reality: nobody ships ₹999 GST-in + Maps→Reviews→Creative→WA→UPI loop with Hindi human support + India residency. That's the door. Zoho owns procurement/incumbency; Meta commoditizes replies (Jul 2026); Scalio/Dhanda own installed base but leak it via credit burns + refund denials + email-only support; Canva wins assets; we orchestrate trust.

### 11.1 USP, three lines & one contract
**"Maps that answers the phone, WhatsApp that closes the counter, GST that mentions no surprises — all under your finger, never past it."**
Contract: ₹999 locked for life (founding 20) · 7-day no-questions refund · GST invoice auto · your data export/delete anytime · nothing outbound without your tap · WhatsApp support in Hindi by a human (Indore).

### 11.2 Vast comparison (legend: ✓ full · ~ partial · ✗ none · n/a not applicable)
| Feature row | **Siddhi** | Scalio | Dhanda AI | Predis.ai | Interakt/WATI/AiSensy | Zoho Zia | Jasper | HubSpot | Canva Pro | Mailchimp | Hootsuite | Brevo | GA4 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| GMB profile management | ✓ | ~ Pro 5-loc | ✓ | ✗ | ✗ | ~ | ✗ | ✗ | ✗ | ✗ | ~ | ✗ | ✗ |
| Review reply automation w/ tap | ✓ | ~ flaky | ✓ flaky | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ~ | ✗ | ✗ |
| Review monitoring & push alerts | ✓ | ✓ | ✓ | ✗ | ✗ | ~ | ✗ | ✗ | ✗ | ✗ | ~ | ✗ | ✗ |
| 40-Festival autopilot calendar | ✓ | ✓ | ✓ | ~ | ✗ | ~ | ~ | ~ | ~ | ~ | ~ | ~ | n/a |
| AI offer-card engine (brand kit) | ✓ | ✓ | ✓ | ✓ | ~ AiSensy AI gen | ~ text | ✓ | ~ | ✓ | ~ | ~ | ✗ | n/a |
| Panorama U-25 carousels | ✓ planned | ✓ | ~ | ✓ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | n/a |
| Hinglish/Hindi native copy | ✓ | ✓ | ✓ | ✓ | ~ | ~ | ✓ | ✓ | ✓ | ~ | ~ | ✓ | n/a |
| Tamil/Marathi/Gujarati copy | ✓ planned | ~ | ~ | ~ | ~ WATI | ~ | ~ | ~ | ✓ | ✗ | ✗ | ~ | n/a |
| WhatsApp inbound inbox | ✓ | ~ AI replies | ✗ | ✗ | ✓✓ | ~ MCP 3.0 | ✗ | ✗ | ✗ | ✗ | ~ | ✓ | n/a |
| WhatsApp outbound (official) | ✓ BSP | ✗ | ✗ | ✗ | ✓✓ | ✓ | ✗ | ~ | ✗ | ✗ | ✗ | ✓ | n/a |
| Coexistence (app + API, same no.) | ✓ planned | ✗ | ✗ | ✗ | ✓ WATI/~ AiSensy | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ~ | n/a |
| 24×7 in-session auto-reply | ✓ | ✓ | ~ | ✗ | ✓✓ | ~ Zia | ✗ | ~ Service | ✗ | ✗ | ~ | ~ | n/a |
| UPI link + collection + GST invoice | ✓ planned | ✗ | ✗ | ✗ | ✓ partial | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | n/a |
| GST invoice on subscription | ✓ | ✓ | ✓ | ~ | ✓ | ✓ | ✗ | ~ | ~ | ✗ | ✗ | ~ | n/a |
| Indian mobile data residency | ✓ | ✓ | ✓ | ~ | ✓ | ✓ | ✗ | ✗ | ~ | ✗ | ✗ | ✗ | ~ |
| llms.txt / GEO AI-citability | ✓ planned | ✗ | ✗ | ✗ | ✗ | ✗ | ~ GEO Hub | ~ | ✗ | ✗ | ✗ | ✗ | ~ |
| Geo-grid 49 nodes + counter-offer | ✓ planned | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | n/a |
| Rival spy (Maps) | ✓ planned | ✗ | ✓ | ✓ ad-intel | ✗ | ~ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | n/a |
| Dashboard: calls/track/orders/RFM | ✓ | ~ | ✓ | ✓ | ✓✓ | ✓✓ | ~ | ✓✓ | ~ | ✓ | ✓ | ✓ | ✓ |
| Winback/churn alerts | ✓ planned | ✗ | ✗ | ✗ | ✓ | ✓ | ✗ | ✓ | ✗ | ✓ | ✗ | ✓ | ~ |
| Human Hindi phone support | ✓ core | ~ | ~ | ~ EN | ~ AiSensy-ish | ✓ | ✗ | ~ | ~ | ✗ | ✗ | ~ | n/a |
| Free tier (real) | ✓ | ~ setup-only | ✓ app | ~ card-trial | ✓ AiSensy ₹0 | ✓ | ~ 7d | ✓ | ✓ | ✓ 250 | ✗ | ✓ | ✓ |
| ₹999 entry price | ✓ | ✓ | ✓ | ✗ ₹1,790/mo | ✓/~ | ✓ ₹240 | ✗ ₹5.5k/seat | ~ | ✓ | ~ ₹845 | ✗ ~₹9.3k | ~ ₹800 | ✓ |
| 14-day no-questions refund | ✓ | ✗ | ✗ | ✗ | ✗ | ~ | ~ cancel-only | ✗ | ~ | ✗ | ✗ | ✗ | n/a |
| No-code onboarding wizard | ✓ | ✓ | ✓ | ✓ | ✓ | ~ | ✓ | ~ | ✓ | ✓ | ✓ | ✓ | ~ |
| PWA installable (no app store tax) | ✓ | apps | apps | ~ | apps | ✓ | ✗ web | ✓ | ✓ | ✓ | ✓ | ~ | ✓ |
| Campaign analytics + GBP offers | ✓ | ✓ | ✓ | ✓ | ✓✓ | ✓ | ~ | ✓ | ~ | ✓ | ✓ | ✓ | n/a |
| Team seats generous | ✓ 1–5 | 1→5 | ~ app | ✓ unlim | ✓ | ✓ 10–20 | 1 | ₹ per seat | 1 | 3–5 | per-seat | ✓ 10 | n/a |

### 11.3 How Siddhi prominently defeats each
- **Scalio** — they own speed (60 credits/mo) but leak on bill-shock + no WhatsApp inbox; we beat them on **offers, invoice, inbox in one tap** + a real refund + live cost meter. Our ads must say: *"₹999 on the landing page; ₹999 at checkout — no credits surprise."*
- **Dhanda AI** — ~1M installs, Maps-score wedge; losing on refund-denials + support-black-hole + review-abattoir; we beat them on **concierge onboarding + 7-day refund** — *"the app store owns the install; we own the answer on WhatsApp."*
- **Predis.ai** — $5.5-19-seat-likes, video-gen floor; no Maps/complaint loop; we beat them on **local Map relevance + ₹999 GST-in** — *"the best offer card is the one whose QR collects UPI before the customer leaves the shop."*
- **Interakt / AiSensy / WATI** — strongest elsewhere, ours is **not** the inbox; it's the Maps→Reviews→Creative→Inbox→UPI→GST loop. They scale past ₹3.5k/mo before you see ROI; we hit ₹999 with ₹0 surprise. Coexistence lands via BSP; they're our rails, not our rivals.
- **Zoho Zia (Campaigns 3.0 / Social)** — procurement lock; no creative depth, no festival engine, no ₹999 smile; we're the **lighthouse they could buy if their mountainship allowed** — and Dhanda-scale locals will never use Zoho.
- **Jasper / HubSpot / Hootsuite / Mailchimp / GA4 / Salesforce** — products for funded agencies with Hindi optional; our avatar is the ₹15L challan-soaking kirana owner; they are **options we cite in honest 1-vs-1 asks only**.
- **Canva** — we don't template-kram Canva users; we produce **UPI-collecting** festival cards with cashier QR — the margin Canva will never charge ₹333 against *with* collection hooks, GST, and one tap send.
- **Brevo** — unbeatable email pipe; we don't replace it. They email the Delhi 0.001%; we **speak on WhatsApp to the 72% discovery audience**.
- **Meta Business Agent** — huge move, July 2026, but it's a *reply bot*; ours is the **whole loop with an owner behind it** — as Meta commoditizes reply, we sell the outcome (Maps confidence + repeat orders).

### 11.4 The USP one-liner (bridge, poster, bio, invoice)
**"Maps that answers the phone. WhatsApp that closes the counter. GST with no surprises — all under your finger, never past it."**

### 11.5 What the founding-20 actually receives (from day 0)
1 PWA on their phone (offline-capable) · 2 Google Score within working hours · 3 personal review/response drafts covered for 30 days · 4 30 festival creatives incl. Gudi Padwa & Onam · 5 1 WhatsApp inbox under tap · 6 monthly GST invoice + P&L one-pager · 7 Hinglish human support 10–20 IST · 8 ₹999 locked for life · 9 7-day no-questions refund · 10 export rights. All visible in app/settings.

### 11.6 The trust attack wedge
Every ₹999 ad we run carries the promise in plain Hindi+English: *"₹999 bill-मिलेगा। Hidden charges नहीं। Refund 7 दिन मे। WhatsApp पे हम अगली मिनट उठ। Competitor को हीन ना करो — ज़रुरत है तो लाइन लगाओ।"* (better copy comes from the founding awwal mahila/MAN, always).

---

## 12. Kill-switch register
Any of these → full stop + owner review: siddhi-pg crash twice in 30d → refuse uptime claims until drilled; WhatsApp ban of any founding-20 number at scale → client comms switch to official API only, restarted portfolio at 250; conversion <0.5% with 300+ visits → headline pivot to Hinglish-emotional proof; G2 negative pattern (refund, support) → immediate call-back abomination court, not refund automation.
