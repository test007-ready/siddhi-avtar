> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# KALKI Internal Platform — Development Blueprint
_Internal GTM stack only. Date 2026-11-13 · Decision log: 0.6b approved (domains via Cloudflare named tunnels); CRM = atomic-crm (Supabase); Listmonk = build; llm-gateway = build. All other live-stack changes pending owner approval._

## 0. How this blueprint works
Two columns you must never forget: **Build** (never touches prod stack) vs **Approved-touch** (your sign + maintenance window). Everything below is marked. Nothing is deployed until the row's gate passes.

## 1. System at a glance

| Layer | Product | Deployed where | New RAM (steady/cap) | Storage | Why |
|---|---|---|---|---|---|
| LLM pool | `llm-gateway` FastAPI | VPS `/opt/llm-gateway`, Docker, 127.0.0.1:8085 | ~180 MB / 256 | ~5 MB SQLite | Unified brain for drafts/classification; honest free-tier budgeting, zero ToS breach |
| Drip | `listmonk` | VPS `/opt/listmonk` (own PG container) | ~230 MB / 320 | ~200 MB | Plain-text nurture to opted-in audit leads; unsubscribe native |
| CRM | atomic-crm | Supabase cloud (SPA + PostgREST + RLS) — 0 VPS | 0 MB | 500 MB free tier | Kanban truth-source; DPDP consent log co-located with deals |
| Analytics | Umami (optional) | VPS `/opt/umami`, Postgres-reuse | ~220 MB / 384 | reuses PG | Cookie-free funnel: form→audit→reply→meeting |
| Uptime | Uptime Kuma | VPS `/opt/kuma`, SQLite | ~200 MB / 300 | ≤2 GB pruned | Through-tunnel end-to-end health; ≤10 monitors |
| Alerts/approvals | Telegram bot | VPS `/opt/tg-approver` | ~45 MB / 128 | none | One tap approve/reject; cap/watermark alerts |
| SSO | oauth2-proxy | VPS `/opt/oauth2-proxy`, in front of op-console | ~20 MB / 64 | none | Real login instead of basic-auth on internal tools |
| Console | ops tiles (evolved `/opt/siddhi-ai`) | same nginx, static JS | ~3 MB | none | Today's sends/replies/bounces, halt toggle, one login |
| Scheduler (deferred) | TryPost | VPS, later decision | ~300 MB / 512 | ~1 GB | Only when you publish multi-network from console |

**All self-built/OSS. All loopback-bound on VPS. Nothing exposed except via tunnel + oauth.**

## 2. Feature master table — feature → how it works → stack → why

### 2.1 Capture & consent (WS-1)
| # | Feature | How it works (mechanics) | Stack | Why (business reason) | Gate |
|---|---|---|---|---|---|
| 1.1 | GBP audit lead magnet | Landing page → GBP OAuth → compute score (categories/hours/photos/posts/Q&A/review velocity) → HTML/PDF report via gateway → `le_lead` inserted Drafted(source=gbp_audit) + consent row | static HTML + n8n NEW·E2 + llm-gateway | Flagship inbound magnet for local SMB; demonstrates competence in 2 min | Public GA gate: consent notice sign-off + HTTPS restored (0.6b) |
| 1.2 | DPDP-consent website form | Inline form: name/company/email/phone + unticked checkbox → honeypot → n8n webhook → validation → `le_lead` + consent_log | static + n8n + Supabase | Legal capture; zero cost; measurable funnel start | none |
| 1.3 | IG/FB "comment GUIDE/AUDIT" → DM | Comment webhook → keyword match → Meta Private Reply (7-day, 1 msg) with audit CTA → capture → CRM | Meta Graph API + n8n + Supabase | Highest-intent warm signal; converts in 24h | Meta App Review + Business Verification (you sign, wk 1–3) |
| 1.4 | YouTube comment triage | 15-min `commentThreads.list` (1 unit) → gateway classify → Telegram approval card → `comments.insert` reply | YouTube Data API + n8n + gateway | Turns your own channel into a support/lead surface | none |
| 1.5 | LinkedIn Lead Gen Forms | Lead Gen Form submit → webhook → dedupe → CRM capture | LinkedIn Marketing API | Lowest-friction B2B capture once approved | LinkedIn dev app + approval |
| 1.6 | `consent_log` plumbing | Append-only table: notice_version,purpose,language,channel,ts,ip_hash,withdraw_ts; withdrawal = instant `le_suppress` append + CRM move to Lost | SQL (Supabase PG) + le-api hook | The DPDP audit artifact; also your clean suppression path | none |

### 2.2 Enrichment (WS-2)
| # | Feature | How | Stack | Why | Gate |
|---|---|---|---|---|---|
| 2.1 | MCA firmographic pull | Nightly n8n NEW·E1: CSV snapshot from data.gov.in (per ROC): CIN, NIC code, ROC status, capital, incorporated | data.gov.in OGD + Postgres `le_enrich` | Segment/qualify leads by legal reality; keep personal data out | none |
| 2.2 | GST/Udyam + RDAP/DNS signals | Keyless lookups on domain/CIN; domain age, MX posture, SPF/DKIM presence | Python in NEW·E1 | Deliverability + legitimacy signals before first touch | none |
| 2.3 | `firmo_score` 0–100 | Weighted score (ROC active × NIC relevance × capital band) → stored, refreshed monthly | SQL + NEW·E1 | Prioritize sender order honestly | none |
| 2.4 | Persona routing | NIC segment → EN/Hinglish template family; no personal data joins | gateway prompts + template files | Relevant copy without profiling humans | none |

### 2.3 Sending & replies (WS-3)
| # | Feature | How | Stack | Why | Gate |
|---|---|---|---|---|---|
| 3.1 | Audit-drip nurture | Audit-opted-in list → 5 plain-text emails over 21 days, List-Unsubscribe one-click, exit on reply/book/opt-out | Listmonk (self-hosted) | Revive dormant audits; plain text avoids promo-tab | New sending subdomain choice; DNS record by you |
| 3.2 | Anti-repeat gate | Body → MiniLM-L6 embedding → pgvector compare vs last 100 sends (cos ≥0.68 reject) | gateway + Neon pgvector | Repetitive bodies are the #1 spam-flag heuristic trigger for bulk labs | wk 2 |
| 3.3 | SetFit intent triage in Replies | IMAP sweep → INT8 SetFit (question/praise/lead_trigger/negative) → route: canned/template vs human | SetFit ONNX in gateway | Faster, safer Inbox; keeps human in loop | wk 2 |
| 3.4 | One-link openers + HI/EN ban set | Pre-Send Verify: ≤1 link, no shorteners, ban `guarantee/100%/winner/kaal sarp…` quoted-name masked | le-api gates | Fewer spam-folder landings, zero fear appeals | le-api edit — owner approval + window |
| 3.5 | WAHA hygiene audit | Confirm per-chat `hashtext` advisory lock applied; opt-out regex includes `ना भेजो|हटाओ|band karo`; 463/475 → halt + Telegram | le-api verification only | Zero double-text disasters; instant stop on WA blocks | audit-only now; fix needs owner approval |
| 3.7 | Reply caps unchanged | `REPLY_DAILY_CAP=80 / HOURLY=8`; enforce `in_window` server-side | le-api | Discipline > volume, always | depends WS-0 window |

### 2.4 Pipeline & CRM (WS-4)
| # | Feature | How | Stack | Why | Status |
|---|---|---|---|---|---|
| 4.1 | CRM kanban | Supabase SPA: Captured→Audited→Contacted→Replied→Meeting→Won/Lost, org-scoped RLS; magic links read-only for you | atomic-crm (MIT) | Single source of truth; DPDP fields co-located | APPROVED |
| 4.3 | Status sync | le-api `/leads/exists` lifecycle hook → n8n NEW·P1 → CRM move/add; stale >7d → Telegram nudge | n8n NEW·P1/P2 | No lead dies silently | wk 2 |
| 4.4 | Telegram approval cards | aiogram bot: drafts over threshold, 1–3★ replies, 70/85/95 watermarks, URL-change → approve/reject via inline buttons | Telegram Bot API + n8n webhook | Minutes-level control without dashboard open | wk 2 |
| 4.5 | Funnel analytics | Umami events: landing→form→audit→reply→meeting; no UA, no cookies | Umami (MIT) | Where drop-off happens; iterate copy | optional wk 3–4 |
| 4.6 | Health monitors | Kuma: n8n healthz, le-api, both tunnels, canary age, disk >80%, PG lag | Uptime Kuma | Detect silent death in <60 s | wk 2 |

### 2.5 Internal ops console (WS-5) — "Mission Control"
| # | Feature | How | Why | Status |
|---|---|---|---|---|
| 5.1 | SSO upgrade | nginx basic-auth → oauth2-proxy (Google/CF Access JWT) | Real identity, audit trail, logout everywhere | later (single-user now) |
| 5.2 | Live tiles | Static JS fetch le-api `/dash/*` (existing auth): today sent/replies/bounces/skips, queue, halt flag, canary age, backup age, workflow health, tunnel validity | One glance replaces 5 SSH sessions | later |
| 5.3 | Guarded kill switch | Toggle wraps existing `/dash/api/control` halt-sends with confirm + audit log line | Stop outbound everywhere in <5 s | later |

### 2.6 LLM plumbing (WS-6)
| # | Feature | How | Stack | Why | Status |
|---|---|---|---|---|---|
| 6.1 | Unified gateway | OpenAI-compatible `/v1/chat` → providers: Gemini Flash-Lite (unpaid brain=internal), Groq 8B (prod-quality free), CF Workers AI, OpenRouter `:free` ($10→1k RPD), DeepSeek paid overflow | FastAPI + httpx + SQLite quotas | One endpoint for every future tool; no per-call key juggling | APPROVED — build first |
| 6.2 | Budget governance | Per-lead token budget; 70% log · 85% route-away+TG alert · 95% hard block; 429+Retry-After honored w/ jitter backoff | gateway core | Never burn trust or money; never silently starve | built-in |
| 6.3 | Cross-provider failover | Gemini→Groq→CF→OpenRouter; different orgs, never more keys per org; all-exhausted → template mode (deterministic) | gateway router | Honest continuity without ToS games | built-in |
| 6.4 | PII redaction | Emails/phones/names→tokens in-process before egress; un-redact on response for the caller only | regex+second-pass | DPDP + provider safety; unpaid tiers never see PII | built-in |

## 3. Data model (new)

| Table | Store | Key fields | Purpose |
|---|---|---|---|
| `le_enrich` | VPS Postgres (new DB-user, same instance, zero-touch) | domain PK, cin, nic_code, roc_status, capital, firmo_score, refreshed_at | MCA/GST firmographics |
| `consent_log` | Supabase PG | id, contact_ref, purpose, notice_version, language, channel, action(consent/withdraw), ts, ip_hash | DPDP audit; withdrawal source-of-truth |
| `crm_leads`/`crm_deals` | Supabase PG (atomic-crm schema) | org_id, email, stage, source, notice_version | Kanban pipeline |
| `llm_quota` | gateway SQLite | provider, model, window, budget, used, watermark | Free-tier governance |
| `le_lead` (existing) | VPS Postgres | untouched; only additive columns via NEW workflow at owner-approved window | Lead state |

## 4. RAM & storage ledger
| Component | steady | cap | Disk |
|---|---|---|---|
| llm-gateway | 150–200 | 256 | <10 MB |
| listmonk(+pg) | 180–250 | 320 | ~0.5 GB |
| atomic-crm | 0 | — | Supabase free 500 MB |
| kuma | 150–250 | 300 | ≤2 GB |
| telegram bot | 30–60 | 128 | <5 MB |
| umami (optional) | 150–300 | 384 | reuses PG |
| oauth2-proxy (optional) | 15–30 | 64 | <5 MB |
| siddhi-ai console | 3 | 64 | <5 MB |
| **Total new** | **~700 MB** | **≤1.0 GB** | **≤4 GB** |
Headroom preserved ≥1.3 GB; n8n 768 heap and WAHA caps untouched; prod Postgres NOT shared for new DBs (Neon/Supabase free instead).

## 5. Agents & timeline (lean)
**Wk 0 (go-ahead):** build+test gateway (6.x) → listmonk deploy → atomic-crm scaffold → oauth2-proxy design. **Wk 1:** approvals pack drafted for your signature (GBP/Meta/YouTube) + form/consent site + enrich cron + Kuma monitors. **Wk 2:** gateway hardened + SetFit sidecar; anti-repeat; CRM sync; Telegram cards. **Wk 3–4:** ops console; drip live (after subdomain); Umami; Day-30 review. **Gate:** bounce <2% · ≥10 consented captures/wk · approval median <5 min · restore-test passed.

## 6. Security & secrets
0600 root-only `/run/secrets/*` pattern · no keys in compose/git/logs · gateway internal-only (127.0.0.1) · oauth for every UI · PII redaction before any LLM · audit lines for halt-switch · WAHA remains le-api-gated · backups encrypted off-box (0.3 pending your approval) · quarterly secret rotation reminder.

## 7. Explicitly NOT in this build
Consumer platform, public launches, multi-tenancy, Android app, Razorpay, autopublish refrigerators—republish flows without approval, any personal-data harvesting, any quota circumvention. Parked, preserved in `SIDDHI-MASTER-PLAN.md`.

## 8. Needs your signature (only these gate execution)
| Item | Type | Time |
|---|---|---|
| 0.6b named tunnel wiring after you add domain to Cloudflare | action by you ~10 min | unblocks HTTPS |
| GBP/Meta/YouTube submission | signature | unblocks B1/B3/B4 |
| le-api edits (3.4, 3.7, maybe 1.6 hook) | window + approval | unblocks hardening |
| Sender subdomain + mailbox for drip | DNS + Hostinger | unblocks 3.1 |
| Backup target credentials (S3/B2) | optional now | unblocks 0.3 |
