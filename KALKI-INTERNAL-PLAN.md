> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# KALKI Lead Engine — Internal Execution Plan (ours only)
_Date: 2026-11-13 · Scope: KALKI Intelligence's own outbound + capture machine. No consumer product, no public launch. Supersedes execution order in `SIDDHI-MASTER-PLAN.md` (consumer track parked, not deleted — see §8)._

> **Rule 0:** Nothing below may break, restart, or reconfigure the live stack without a scheduled, approved window. The 9 n8n workflows, lead-engine compose, WAHA policy, tunnels, domains, `n8n` DB, and caps are sacred until you approve each specific change. Every workstream lists its blast radius and rollback.

---

## 1. Baseline (verified 2026-11-12/13, read-only audit)

| Item | State |
|---|---|
| n8n 2.46.6, 9 workflows (8 active), Postgres, 100% success last 100 runs | healthy |
| LE·C Sender cadence (15-min, warm-up ramp 20/40/70/120, reply caps) | running, do not touch |
| LE·H · WA Sender (WAHA) | gated by `wa_outreach_enabled`, PACE ~150 s |
| Public access | trycloudflare tunnels only; domains `n8n./setu.kalki-intelligence.in` broken at edge (308→https → tlsv1 internal error); nginx :80 active but unreachable publicly |
| Watchdog §4 (WEBHOOK_URL auto-sync) | **broken** — greps empty `n8n-tunnel-out.log`; live tunnel URL ≠ compose `WEBHOOK_URL` (minute-law… dead, actual takes-termination…) |
| Firewall | nftables input policy `accept`; :5678 bound 0.0.0.0 |
| Images | `:latest` tags; PG password plaintext in compose; 365-day owner JWT `.n8n-api-key`; on-box-only backups |
| Capacity | 2 vCPU / 4 GB (~2.4 GB avail); containers ≈1.27 GB resident; searxng 72% cap; load ~0.1 |

---

## 2. Objectives & guardrails

**Objectives:** (1) ≥98% send success and <2% bounce inside the existing warm-up ramp (never raise caps); (2) inbound consent capture from GBP/YouTube/IG/FB feeding the same `le_lead` pipeline; (3) kanban visibility + approval cards for every risky action; (4) DPDP-grade consent records for everything we store/send; (5) ops so solid the stack survives VPS reinstall from backups in <1 h.
**Guardrails / kill rules:** bounce >2% → freeze sends; any spam complaint → freeze + review; `halt_sends=true` honored everywhere automatically; ≥3 consecutive flag signals (403/463/475/DSN-spam patterns) → global halt + Telegram alert; DPDP notice or withdrawal request → immediate suppression + confirm; never send past `SEND_DAILY_CAP`.

---

## 3. Workstreams (in execution order)

### WS-0 · Safety & ops foundation — **do first, each item needs your yes/no**
| id | Work order | Blast radius | Rollback |
|---|---|---|---|
| 0.1 | Fix watchdog §4: grep `n8n-tunnel-error.log` (not `-out`), handle empty match, keep 10-min cooldown, log result | none (watchdog only) | revert 5-line diff |
| 0.2 | Off-peak (23:00–02:00 IST, your pick): set `WEBHOOK_URL=https://takes-termination-way-essay…/` (or new named tunnel) + `docker compose up -d n8n` + loopback rebind `127.0.0.1:5678`; in-flight runs die (~seconds) | n8n recreate | restore previous compose |
| 0.3 | Off-box backup: restic → private S3/B2 of nightly dumps + compose + secrets; add restore drill cron (monthly) | none new | disable cron |
| 0.4 | Pin images to running digests (n8n 2.46.6, postgres:15-alpine, waha current) — edit compose `image:` tags only | recreate, scheduled | unpin |
| 0.5 | nftables: input policy drop, allow 22/80/443/ICMP; :5678 loopback-only (with 0.2) | networking | flush ruleset |
| 0.6 | Domains HTTPS: pick ONE — (a) fix provider edge/Caddy or (b) named Cloudflare tunnel per domain (needs your Cloudflare zone) | nginx only | revert vhost |
| 0.7 | Secret rotation (sequenced, one/day, n8n recreate folds into 0.2): PG password → `.le-api-token` → Gemini keys → `.n8n-api-key` → WAHA key → dashboard passphrase; update compose + n8n creds + le-api env | n8n recreate | documented re-set |
| 0.8 | Canary mail: daily self-send through full Sender path; verify SPF/DKIM/DMARC alignment + List-Unsubscribe header | 1 mail/day | delete cron |

**Exit WS-0:** dashboard shows green; backup restore drill passes; no live incident.

### WS-1 · Consent-based inbound capture (the engines we can run forever)
| id | Work order | Notes |
|---|---|---|
| 1.1 | **GBP audit lead magnet (flagship):** static landing on siddhi tunnel or domain (0 MB) → GBP OAuth (Basic API Access pending) → audit score (categories/hours/photos/posts/Q&A/review velocity) → HTML/PDF report composed by le-api+LLM → store company + consent (`consent_log`: notice v1.0, timestamp, purpose=audit, language) → create `le_lead` `status=Drafted source=gbp_audit` | needs WS-0.6 for public trust; GBP approval weeks — parallel |
| 1.2 | **Site form** (0 MB, honeypot + n8n webhook): name/company/phone/email + explicit DPDP notice + unticked consent; → `le_lead` source=form | build now |
| 1.3 | **Keyword→DM funnel (IG/FB):** "comment GUIDE/AUDIT" → Meta App Review needed for `instagram_manage_comments/messages` → Private Reply (7d×1) → capture → `le_lead source=social_dm` | approvals wk 1+; build disabled until approved |
| 1.4 | **YouTube** comment triage on own videos: 1-unit poll → draft reply w/ business FAQ → Telegram approval card → post via API | build wk 2 |
| 1.5 | **LinkedIn Lead Gen Forms** (once approved) → webhook → same pipeline | wk 3+ |
| 1.6 | **DPDP consent plumbing v1.1:** `consent_log` table (append-only, notice version, purpose, language, withdrawal ts), withdrawal → `le_suppress` instant; 2-day honor SLA | build now |

**Exit WS-1:** ≥10 inbound captures/wk with consent logged; zero cold-scrape anywhere.

### WS-2 · Legal firmographic enrichment (org-level only, zero PII fabrication)
| id | Work order | Notes |
|---|---|---|
| 2.1 | Pull **MCA Company Master Data** (data.gov.in, CSV/catalog API, per-ROC snapshots) → local `le_enrich` table keyed by domain/CIN: NIC industry, ROC status, incorporation, capital, paid-up | refresh monthly |
| 2.2 | **GST/Udyam** keyless lookup for validation; **RDAP/DNS/MX** age + posture signals (o720) — combine into `firmo_score` 0–100 | no contact scraping |
| 2.3 | Enrichment cron: n8n NEW·E1 (nightly, ≤50 rows/run) → write `firmo_score`, `nic_code`, `roc_status` | ≤200 MB/day disk |
| 2.4 | PersonasEN/HI by NIC segment; **never** personal email/phone harvest | policy line |

**Exit WS-2:** 100% Drafted leads carry `firmo_score`; zero personal-data joins.

### WS-3 · Sending & reply assistance (existing engine, hardened — no cap raises)
| id | Work order | Notes |
|---|---|---|
| 3.1 | **Listmonk** (14 MB image, cap 128 MB, PG on Neon): plain-text nurture drip for audit-opted-in leads; List-Unsubscribe one-click; ≤35/day/inbox warm-up for its identity | separate sending identity/domain OR subdomain of mail path |
| 3.2 | **Anti-repeat** gate in Sender: embed body via MiniLM-L6 (self-hosted or CI batch) → pgvector on Neon → reject cosine ≥0.68 vs last 100 sent | ≤100 ms/run |
| 3.3 | **SetFit intent classifier** (INT8, ~22 MB) inside `llm-gateway` (WS-6): rewrite/upgrade Inbox Replies triage: question/praise/lead_trigger/negative → routes reply drafts; keep human approval; drop & replace any rule that leaks PII | sidecar ≤100 MB |
| 3.4 | Enforce **one-link openers**, ban shorteners, EN+HI spam-phrase set (e.g., `guarantee/guaranteed/100%/act now/winner` + `kal sarp dosh/guarantee kundali` class) in `Pre-Send Verify` — audit current gates first | verify not extend recklessly |
| 3.5 | **WAHA hygiene:** confirm PATCH F (per-chat `hashtext('wa:')` advisory lock) is applied on the box; verify opt-out regex coverage `band karo|mat bhejo|ना भेजो|हटाओ|stop|unsubscribe`; 463/475 → halt + Telegram alert (check le-api code on your go) | audit only unless you approve edit |
| 3.6 | **rspamd pre-flight** (stateless HTTP, off by default; enable only if a canary fails DKIM/spam-score) | optional |
| 3.7 | Reply caps unchanged (80/day, 8/h); `in_window` **enforced** server-side (nse change queued behind WS-0) | not before WS-0 |

**Exit WS-3:** bounce <2%; flag counter Zero; drip engine live for audit cohort.

### WS-4 · Pipeline, CRM & approval cards
| id | Work order | Notes |
|---|---|---|
| 4.1 | **atomic-crm on Supabase** (0 MB VPS): kanban Captured→Audited→Contacted→Replied→Meeting→Won/Lost; `leads` + `consent_log` + `consent_withdrawal` tables; RLS by org; magic-link read-only view for you | pick this OR 4.2, not both |
| 4.2 | **EspoCRM** alternative (AGPL, ~250–400 MB, external PG, custom DPDP fields + audit stream) if you want real SSO/users today | cap 512 MB; choose one |
| 4.3 | n8n **NEW·P1** workflow: `le-api` webhook on lead status change → CRM move/write; **NEW·P2**: CRM stale-deal nudge → your Telegram (>7d no touch) | ≤150 MB heap |
| 4.4 | **Telegram approval bot** (aiogram, internal): review cards for drafts over threshold, 1–3★ replies, cap 70/85/95% watermarks, webhook/tunnel URL changes; **one-tap approve/reject** via callback buttons → n8n webhook | no Discord/ntfy duplication |
| 4.5 | **Umami** analytics (cookie-free, Postgres-reuse, cap 384 MB): funnel landing→form→audit→reply | optional, turn on wk 4 |
| 4.6 | **Uptime Kuma** ≤10 monitors (n8n healthz, le-api health, tunnels, canary age) → Telegram | cap 300 MB |

**Exit WS-4:** every drafted/queued message visible; approvals < 5 min median; CRM accurate.

### WS-5 · Internal ops console (evolve siddhi-ai in place — it's ours)
| id | Work order | Notes |
|---|---|---|
| 5.1 | nginx basic-auth → **oauth2-proxy** (~20 MB, Google/CF Access IdP) — upgrade when you add second user | reversible |
| 5.2 | Console tiles: today's `le_daily` (sent/replies/bounces/skips), queue depth, halt flag, last canary age, backup status, n8n workflow health, webhook URL validity | static JS fetch on le-api `/dash/*` with existing auth |
| 5.3 | **Kill switch button** wired to `le-api /control halt-sends` (already authenticated in dashboard) with confirm + audit line | reuse, don't rebuild |

**Exit WS-5:** one URL, one login, all five health signals, one guarded halt button.

### WS-6 · LLM plumbing (internal, free-tier-honest)
| id | Work order | Notes |
|---|---|---|
| 6.1 | **llm-gateway** FastAPI (cap 256 MB): `POST /v1/chat` — providers: Gemini Flash-Lite (unpaid→internal only), Groq 8B (production-class free), Cloudflare Workers AI, OpenRouter `:free` (≥$10 → 1k RPD), paid overflow DeepSeek V4.1-Flash off-peak; watermarks 70/85/95%; 429 backoff + `Retry-After`; per-**lead** token budget; all prompts PII-redacted pre-send | keys = your own org's keys only — never bought/farmed; see §6 |
| 6.2 | Route to 6.1: Inbox drafts, audit-PDF compose, FAQ replies, form parsing, enrichment classification | replaces ad-hoc Gemini calls in *new* code; existing le-api paths unchanged |
| 6.3 | Failover = **different providers only**; pool exhausted → deterministic template mode; alert at 85/95 | no quota circumvention ever |
| 6.4 | MiniLM anti-repeat embeddings served here too (one model, one container) | shares RAM with 6.1 |

**Aggregate honest capacity:** ≈1.5–6M tok/day ≈ 750–3,000 short turns/day — ample for internal ops.

---

## 4. RAM ledger — new additions on the 4 GB box

| Component | Cap | Steady | When |
|---|---|---|---|
| llm-gateway (WS-6) | 256 MB | ~150–200 | wk 2 |
| Listmonk (WS-3.1) | 128 MB | ~60–100 | wk 2 |
| Umami (WS-4.5) | 384 MB | ~150–300 | wk 3–4 |
| Uptime Kuma (WS-4.6) | 300 MB | ~150–250 | wk 2 |
| oauth2-proxy (WS-5) | 64 MB | ~15–30 | wk 3 |
| Telegram bot (WS-4.4) | 128 MB | ~30–60 | wk 2 |
| TryPost scheduler (postponed — revisit only if you also want scheduling from this console) | 512 MB | ~250–400 | **later** |
| **Total new steady** | | **≈ 600–800 MB** | fits ≥1.4 GB free |

Existing trust boundary: never touch WAHA/n8n/Postgres caps; never share prod Postgres; new DBs on Neon/Supabase free.

---

## 5. Timeline & gates

**Week 0 (now):** WS-0 individual yes/no decision → execute approved items → canary live.
**Week 1:** WS-1.2 + 1.6 + WS-2 (enrich cron) + WS-6.1 skeleton + WS-4.1 schema decision (atomic-crm vs EspoCRM — pick one today).
**Week 2:** WS-3.2/3.3 + WS-4.3/4.4/4.6 + WS-6.1 hardened (watermarks/failover live) + 1.1 landing behind auth (GBP approval may still be pending — build full flow with mock score first).
**Week 3–4:** 1.1 shipped when GBP app approves (else stays manual-assist); WS-3.1 Listmonk drip; WS-5 console; Umami; first weekly brief.
**Gate (end wk 4):** bounce <2% · ≥10 consented inbound/wk · approval median <5 min · zero cap/flag incidents · backups restore-tested. Any red ⇒ freeze new work, fix first.
**Wk 5–6:** tune; monthly MCA refresh; quarterly ToS/secret re-check; **consumer track stays parked** until you explicitly reopen it.

---

## 6. LLM pool — our keys, honestly used
- Allowed (this plan relies on): Gemini Flash-Lite (unpaid = internal traffic only, never PII), Groq (30 RPM, commercial ok), Cloudflare Workers AI (10k neurons/day), OpenRouter `:free` (buy ≥$10 → 1,000 RPD; cheapest unlock), Sarvam ₹100 credit (eval), paid overflow DeepSeek V4.1-Flash (~$0.15/$0.60 per M tok, off-peak).
- Excluded: Cerebras (now paid), GitHub Models (retired Jul 2026), HF free credits (killed Oct 2026), NVIDIA NIM (no commercial use), SambaNova (paywalled), Cohere trial (non-commercial), Mistral Free (experiment-grade), OpenAI (none).
- **Permanent red lines:** no mass accounts, no signup automation, no synthetic identities, no CAPTCHA-solving, no card farming, no VPN-per-account, no multi-project quota farms, no PII on unpaid tiers, no "unlimited AI" claims, no serving minors. EEA/UK unpaid Gemini = forbidden. DPAs + subprocessor disclosure in notice v1.1. When pool exhausts → template mode.

## 7. Your decisions (short list — answer inline)
1. WS-0: approve which items now? (rec: 0.1, 0.3, 0.6(b), 0.8; hold 0.2/0.5 for next window)
2. CRM: **atomic-crm** (0 MB) or **EspoCRM** (250–400 MB)? (rec: atomic-crm)
3. Listmonk: build it (separate identity needs a domain/subdomain choice) or skip?
4. llm-gateway: green light to build now? (yes → week 2 lands it)
5. Domain HTTPS: provider fix or named tunnel — which? (you own the registrar/DNS)
6. Counsel retention for DPDP notice v1.1 review — proceed (~₹10–25k) or DIY-draft?
7. GBP API Basic Access + Meta App Review handles: me to file, you to sign?

## 8. Parked (not forgotten)
Consumer platform (KALKI Siddhi full spec, native app, Razorpay, multi-tenancy), Postiz/Mixpost scheduling decisions, Uptime exports, Android shell, Track B budgets — all preserved verbatim in `SIDDHI-MASTER-PLAN.md`; reopen anytime.

*Not legal advice. Prices/limits = Nov 2026 published values; re-verify quarterly.*
