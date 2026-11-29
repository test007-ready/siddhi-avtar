> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# KALKI Siddhi — Master Architecture & Roadmap (v1)
_Execution order: `KALKI-INTERNAL-PLAN.md` is the active document — internal (Track A) ships first; the consumer platform below stays as the spec of record. Do not start Track B work without explicit reopening._

_Date: 2026-11-13. Inputs: live VPS audit (read-only, 2026-11-12/13), competitive research (Scalio, Dhanda AI, category), 4-track OSS research, DPDP/TRAI/ToS compliance review, RAM/infra audit, LinkedIn/Meta/YouTube/GBP API fact-check._

> Two products, one box, one hard rule: **nothing in Track A (internal) or Track B (consumer) may touch, restart, or reconfigure the live KALKI Lead Engine stack without an explicit, scheduled approval. The 9 n8n workflows, lead-engine compose, WAHA policy, tunnels, domains, Postgres, and `n8n` DB payload are off-limits.**

---

## 0. Executive summary

- **Track A — KALKI Lead Engine (ours).** The outbound acquisition machine for KALKI Intelligence: cold email warm-up (20/day, ramp 20→40→70→120), WhatsApp (WAHA, capped, opt-out-gated), n8n + le-api + dashboard (Kalki Pulse). Re-anchored to consent-based prospect capture; every feature retained, only the illegal/abusive engines (mass LinkedIn X-ray, SMTP RCPT probing) are permanently dropped.
- **Track B — KALKI Siddhi (consumer product).** All-in-one AI marketing partner for Indian SMB — GBP lens + reviews + social autopilot + DM front desk + CRM + reporting — delivered as one native-feel platform (Android-first app over a PWA shell; self-hosted control plane on the VPS).
- **Shared rails:** isolated containers, the same Postgres-backed n8n (NEW M-series workflows only), one Supabase/Neon data plane, R2 media, Razorpay billing, `consent_log` as a first-class table, and a free-tier LLM quota pool (§4.4, research integrated when the agent reports).
- **Sequencing:** Phase 0 zero-RAM additions now → Week 1 approvals sprint → Weeks 2–4 done-with-you pilots ×3 → Day 60 gate (≥2 paying pilots → productize; else agency-of-record pivot) → Phase 2 add-ons (Listmonk, TryPost, Umami, Kuma, ntfy, Valkey, oauth2-proxy) as measurements permit → 8 GB trigger documented.

---

## 1. Hard constraints & non-negotiables

1. **Isolation.** New software ships as NEW isolated Docker projects (`/opt/<project>`), NEW n8n workflows (`NEW·M*`/`NEW·S*`) with dedicated error handling, NEW credentials by ID reference (existing 12 credentials never modified), NEW systemd tunnel units, loopback binds + oauth2-proxy for any UI.
2. **Consumer safety.** No scraped personal data. No mass/automated outbound messages to non-consented people. Human approval gate on every outbound write until a tenant explicitly opts out. One-click List-Unsubscribe and STOP/बंद keywords on every message. Withdrawal honored ≤2 days; log kept ≥7 years.
3. **Anti-spam "flagging-safe" by construction.** Volume discipline (warm-up caps, send windows 08:30–21:30, Sunday ≤30%), reputation (SPF/DKIM/DMARC), fingerprint-free sending, no link shorteners, ≤1 link opener, verified-sender identity, suppression list append-only, rspamd stateless pre-flight optional gate. We never "beat" spam filters; we never trigger them.
4. **DPDP (India).** s.7 is a closed list — B2B cold marketing email is not covered. Consent = notice (purpose, itemised) + unticked checkbox; record timestamp/source/notice-version/purpose/language per `consent_log` row; withdrawal pipeline required. Consent-manager registration opened 13 Nov 2026; core duties bind 13 May 2027. Not legal advice — Indian counsel sign-off before public launch.
5. **Platform ToS.** Official APIs only on all outbound/user-visible surfaces. Meta IG/FB = App Review + Business Verification (7-day single Private Reply, then 24h after user replies; ~750 private replies/h; 200×engaged rolling 24h). LinkedIn = Share on LinkedIn self-serve (`w_member_social`, 150/day) for posts; Community Management vetted tier for comment reads (screencast + sign-off). YouTube = 10k units/day shared + 100-upload/day bucket. GBP = "Application for Basic API Access" or quota = 0. X = pay-per-use since Feb 2026 ($0.015/post, no free tier). Bluesky = app passwords, no review.
6. **VPS rails.** 4 GB / 2 vCPU / Proxmox VM; ≥1.2 GB free headroom at all times; n8n heap ≤768 MB; searxng at 72% cap = flag, do not add load; 8 GB resize is a Proxmox operation, never an in-place hack.
7. **Commit hygiene.** Changes to this plan require explicit approval; the Siddhi shell (`/opt/siddhi-ai`, `siddhi-ai-tunnel.service`) already exists and is isolated; the two live trycloudflare hostnames (n8n `takes-termination-way-essay…`, dashboard `guns-grip-collected-fruit…`, siddhi `diary-reader-lincoln-merchandise…`) must not be printed in public material.

---

## 2. Track A — KALKI Lead Engine (ours) — preserved in full

### 2.1 Live state today (verified 2026-11-12/13)
- 9 workflows in n8n 2.46.6 (8 active, 100% success last 100 executions): LE·A Discovery (Serper-driven, hourly), LE·B Processor (LLM draft+gates), LE·C Sender (15-min, `test:true` default dry-run, warm-up ramp, daily/hourly caps, send-window gate), LE·D Error Handler, LE·E Inbox Replies (IMAP sweep, AI reply drafts w/ gates), LE·F Sheet Sync, LE·G Follow-Up, LE·H WA Sender (`wa_outreach_enabled=true`-gated, PACE 150s, ≤3/run, opt-out respected), inactive Agnes Enterprise draft.
- le-api (Node 20, loopback :3010): caps/warm-up/halt, suppression (`le_suppress`), `le_lead` (148 Sent / 231 Review / 235 Drafted / 488 Skipped / 12 Processing), `le_wa_message`, `le_daily`, `le_runtime`, `wa_out` counters, advisory-lock send path, `waContactPolicy`, reply caps 80/day.
- Kalki Pulse (dashboard.js + served by le-api): inbox, draft-approve, control panel (halt-sends, run-now, workflow toggles), charts. siddhi-ai shell: new restricted static page (this program's proving ground).
- Ops: watchdog (10-min) — **defect: §4 greps `n8n-tunnel-out.log` (0 bytes) → WEBHOOK_URL sync never fires**; fix pending your go. Nightly PG dumps ×2 paths (on-box only). Image tags unpinned (`:latest`). nginx :80 vhosts exist but public HTTPS path is broken (edge Caddy 308→https → tlsv1 internal error) — domains currently unreachable; only tunnels serve traffic. nftables input policy `accept`; :5678 bound 0.0.0.0 but filtered at provider edge (do not rely on that).

### 2.2 Preserved feature set (nothing dropped except §2.4 engines)
- **Discovery & enrichment:** Serper-powered keyword/geo lead discovery with daily budget + hour rotation; `le_known_domain`; dedupe; inbound consent-based social capture set (§2.3); MCA `data.gov.in` company-master firmographic enrichment (CIN/NIC/ROC status/capital) + GST/Udyam public lookup + RDAP/DNS signals (org-level only).
- **Outreach engine:** cold email via Hostinger (DKIM ok, SPF ~all, DMARC p=none+rua pending your step 2), warm-up ramp, `SEND_DAILY_CAP`/`SEND_HOURLY_CAP`, IST-day math, `halt_sends`, `unsubscribe` compliance text, signature enforcement (support@kalki-intelligence.in, +91 62610 31710, unsubscribe URL).
- **WhatsApp path:** WAHA (unofficial, NOWEB) kept internal behind le-api: `pg_advisory` per-chat locks, `halt_sends`, per-day cap 20 (campaign), ad-hoc marker → 4/day, human rhythm (sendSeen→typing→pause), 463/475 → breaker + halt + owner alert; inbound opt-outs append to `le_suppress`.
- **Reply brain & inbox:** IMAP sweep → intent classify (SetFit route) → draft → `Pre-Send Verify` gates (no re:/fwd:, ≥90 words, subject 8–110, banned phrases, ≤2 links) → AI replies with human approval in dashboard → sent, `REPLY_DAILY_CAP=80`/`HOURLY=8`, 12h cooldown.
- **Kalki Pulse app:** dashboard + kanban CRM; **NEW·S3** pipeline actions; charts (Phase-2 completed set); notification-center (poll + SSE); owner ops brief (`le_runtime owner_brief`).
- **Ops:** watchdog hardening (containers, api health 2-strike, stale-Sending reaper 30 min, dash-tunnel keep-alive, disk guard 85%); nightly dumps — **must move off-box**; LE·D error mailer; `n8n`-side SLA cron canaries.
- **Public-facing web:** `n8n.kalki-intelligence.in` / `setu.kalki-intelligence.in` — **currently broken at TLS edge; restore via certbot/named tunnel before any public launch**; siddhi-ai quick tunnel for the new restricted page only.

### 2.3 Internal GTM re-anchors (replacing the dropped engines, keeping 80–100% of value)
1. **Consent-based inbound funnel:** organic posts → keyword "GUIDE"→DM (Meta Private Replies) / "comment AUDIT" today; YouTube comments on own videos; GBP reviews (auto 4–5★, approval 1–3★); site forms with DPDP notice; Lead Gen Forms.
2. **GBP audit as lead magnet:** form → score (categories/hours/photos/posts/Q&A/velocity) → PDF → call; re-uses le-api/LLM gateway; feeds `le_lead` as `status=Drafted` with `source=gbp_audit`.
3. **MCA firmographic enrichment** of accepted leads (no personal data): NIC industry segmentation, paid-up capital, ROC status — improves pitch fit, no PII.
4. **Consent-recorded outreach only:** every send has a `le_suppress` check + `consent_log` optional provenance tag; withdrawals strip lists instantly.
5. **Listmonk drip** (self-hosted, plain-text, List-Unsubscribe one-click) for post-audit nurture; **EspoCRM or atomic-crm kanban** for deal tracking; **Umami** for funnel; **Kuma→ntfy** approval cards; **Valkey** token buckets (rate governors).

### 2.4 What was retired, permanently (compliance verdicts)
- Mass LinkedIn X-ray dorking (`site:linkedin.com/in`, `site:linkedin.com/posts`) — UA §8.2 third-party clause; hiQ consent judgment $500k + injunction; DPDP §7 closed.
- SMTP `RCPT TO` inbox probing (mailcheck pattern) — Spamhaus abuse class; IT Act s.43/s.66 risk; instant domain/IP burn.
- Personal-email assembly from public sources — DPDP personal data without basis; government re-affirmed Aug 2024; consent-manager rules live 13 Nov 2026.
- OpenCorporates for commercial outreach (ToS, £2,250/yr, marketing use barred).

### 2.5 Internal open items (carried, not forgotten)
- [ ] Fix watchdog §4 log path (`n8n-tunnel-error.log`) + empty-URL handling — **not done** (needs go).
- [ ] WEBHOOK_URL sync decision (recreate n8n off-peak; in-flight runs die) — **not done**.
- [ ] Off-box backup of nightly dumps — **not done**.
- [ ] nftables: policy `accept` + :5678 on 0.0.0.0 → propose input drop + loopback bind — **not done**.
- [ ] Image pinning (`n8n:2.46.6`, `postgres:15-alpine`, WAHA pin to a known good tag) — **not done**.
- [ ] searxng 72% cap → raise limit or watch — **flag**.
- [ ] Restore HTTPS on the two domains (certbot or named tunnel) — **not done**.
- [ ] DPDP notice + counsel sign-off; List-Unsubscribe injection verified on a canary — **not done**.
- [ ] Round-3 secret rotation (PG password plaintext in compose; 365-day owner JWT; `llm/fallback` keys) — **not done**.
- [ ] `waContactPolicy` frequency+`unsubscribe` audit on Siddhi queue (from anti-flag-hardening) — **track**.

---

## 3. Track B — KALKI Siddhi (consumer platform)

### 3.1 Positioning
- **Category:** AI marketing partner for Indian SMB — same category shape as Scalio (₹999/₹1,999) and Dhanda AI (GBP-first, Ezo Tech) — **original brand, original identity. No clone, no shared look, no copied assets.**
- **Wedge:** Google Business Profile + Reviews + Social autopilot + WhatsApp reporting, sold ₹999–1,999/mo, delivered done-with-you ×3 pilots first, self-serve second.
- **Differentiator vs Scalio/Dhanda:** human approval on every outbound touch, DPDP-native consent UX, Hinglish/Hindi festival-aware content calendar, WAHA-reported weekly stat, local-language GBP audit PDF — built India-first, no GPU rent, open components, transparent cancel.

### 3.2 Surface ("consumer native platform")
- **Android first** (Kotlin/Flutter), interim PWA at the siddhi subdomain for Phase 0/1, native app from Phase 2 (login OTP/Google). One surface: **Siddhi chat** (voice + text) → intents: "Post my Monday reel", "Reply to that 1-star", "My Maps score?", "Send this week's report".
- **Web/PWA:** billing, GBP connect, analytics home, approval inbox, CRM kanban, settings/consent center.
- **No dark patterns:** pre-checked consent, hidden cancel, or fake urgency. Honest trial, GST-compliant invoices (Razorpay), refund policy, grievance officer published.

### 3.3 Feature matrix (all blueprint features — no removals)

| # | Feature | Engine (OSS) | Gate |
|---|---|---|---|
| B1 | LinkedIn posting (own profile) | `w_member_social` self-serve | none |
| B2 | Org post + comment capture | LinkedIn Community Mgmt (vetted) | apply wk 1 |
| B3 | IG/FB publish + keyword→DM ("GUIDE") | Meta App Review + Bv; Private Replies 7d×1 | apply wk 1 |
| B4 | YouTube publish + comment triage | 10k units/d + 100/d upload bucket | verification >100 users |
| B5 | GBP lens: score → fixes → weekly track | GBP API Basic Access | apply wk 1 |
| B6 | Review auto-reply 4–5★; 1–3★ → approval | GBP `updateReply` | same app |
| B7 | Social scheduler all networks | **TryPost** (AGPL), R2 media | build |
| B8 | Festival content calendar (EN/HI/Hinglish) | generator in n8n (NEW·M3) | build |
| B9 | AI triage brain INT8 | **SetFit MiniLM** classify + **GLiNER2.5-small** NER | build |
| B10 | Anti-repeat memory | Neon pgvector + MiniLM-L6 | build |
| B11 | Reply drafting | CF Workers AI free + failover to Groq/Gemini | build |
| B12 | Inbox w/ human-in-loop | **Helpin Community** self-host or Telegram cards | build |
| B13 | CRM kanban + consent audit | **atomic-crm on Supabase** (or EspoCRM ext-PG) | build |
| B14 | Drip nurture | **Listmonk** plain-text, List-Unsubscribe | build wk 2 |
| B15 | Funnel analytics | **Umami** (Postgres-reuse) | build |
| B16 | Ops monitoring + approvals | **Uptime Kuma** → **ntfy self-host** action cards | build |
| B17 | Rate governor | **Valkey** (in-box, ≤20 MB) or Upstash free | build |
| B18 | Media storage | **R2** free (never MinIO) | build |
| B19 | Lead capture + DPDP notice | static form + n8n webhook (0 MB) | build |
| B20 | SSO for platform | **oauth2-proxy** (Google/CF Access IdP) | build |
| B21 | LLM quota pool (multi-provider, watermark) | §4.4 | integrate |
| B22 | Firmographic enrichment | MCA `data.gov.in` + GST/Udyam + RDAP/MX | build |
| B23 | Payments | **Razorpay** (Subscriptions + Payment Links), GST invoices | apply wk 1 |
| B24 | WhatsApp weekly report to tenant | internal WAHA → tenant (approved template class) | build |
| B25 | Grievance + support | support@siddhi (alias), 72h SLA, published G.O. | policy |

### 3.4 Consumer safety & anti-abuse layer (mandatory)
- **Per-tenant isolation:** RLS on Supabase/Neon (`org_id`), no shared tables w/o key; quotas per tenant; per-tenant `halt` flag wired to n8n IF nodes.
- **Outbound writes:** always approval-first (2nd approval for price/offers); global kill switch (`halt_sends`-style) verified monthly; WhatsApp only via approved template class, never cold.
- **Payments:** Razorpay Subscriptions, explicit plan, auto-failed payment → grace 7d → pause; **no auto-charge outside terms**; refund within 7d on request.
- **Data rights:** DPDP notice at signup; export (CSV) + delete on request ≤72h; retention limits (raw prompts ≤30d, logs ≤180d unless legal); no PII in LLM prompts (mask names/phones/emails; tenant-configurable redact).
- **Abuse:** rate-limited endpoints, captcha on public forms (honeypot + n8n), bot signups blocked at OTP, abusive tenant = suspension; published Acceptable Use Policy; no analytics sell.
- **Transparency:** AI-generated content labeled "Made with Siddhi AI" (Meta requires disclosures for synthetics anyway), plan vs actual delivery visible in-app.

### 3.5 Data stores
- **Neon free** (1 GB, pgvector, scale-to-zero) — CRM, `consent_log`, anti-repeat vectors, `orgs/contacts/prospects`.
- **Supabase alternative** (500 MB, 2 projects; 7-day inactivity pause caveat) — pick Neon; Supabase only for atomic-crm SPA if chosen.
- **Existing VPS Postgres** — never shared with prod `n8n` DB; `trypost` DB allowed only after measurement (prefer Neon).

### 3.6 RAM ledger (steady state, cap sum ≤ 750 MB new)
siddhi-ai 3 MB · oauth2-proxy ≤64 · Umami ≤384 · ntfy ≤64 · Valkey ≤64 · Kuma ≤300 · Listmonk ≤128 · TryPost ≤512 · EspoCRM ≤512 *if chosen instead of atomic-crm* — **either/or**: EspoCRM **or** atomic-crm, never both. Total new resident target **≤ 700 MB**, headroom ≥1.4 GB preserved. n8n 768 heap unchanged; WAHA unchanged.

### 3.7 Risk register (top items)
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Meta/GBP/LI approval rejected | M | H | Phase 1 does not depend on them (forms, calendar, drafts); manual mode until approval |
| LLM free pool exhaustion | M | M | Deterministic template mode; OpenRouter free model fallback; never circumvent ToS |
| Tenant DPDP complaint | L | H | Notice + log + 72h deletion; counsel retainer |
| WAHA flag on tenant reports | L | M | Internal-only use, opt-in, template-class content, halt on 463/475 |
| R2/Neon free-tier sunset | L | M | Garage self-host (media) / local Postgres sidecar (data) as fallbacks |
| Support overload at scale | M | M | Helpin approval cards + SLA; paywall support tiers |

### 3.8 KPIs & kill-gate (Day 60)
Signup→activated GBP ≥ 60% · approval-to-publish latency < 24h · weekly report open ≥ 70% · churn < 8%/mo · ≥2 paying at ₹999+ · NPS ≥ 40. **Else:** pivot to done-with-you agency (same stack, zero re-platform).

---

## 4. Shared architecture & ops

### 4.1 Topology
Host (4 GB) → nginx :80 (vhosts, TLS-only after fix) ← cloudflared (3 tunnels: n8n, dash, siddhi — separate units) → loopback:5678 n8n (prod) · :3010 le-api · :8080 siddhi-ai (static) · :8888 searxng · :3000 WAHA. New: Umami/Kuma/ntfy/TryPost/listmonk bind 127.0.0.1 only; public = via oauth2-proxy per-app path on a **new named tunnel** (separate hostname), never the n8n/dash hostnames.

### 4.2 Secrets
`/run/secrets/*` (0600 root-only) or Docker file-secrets + compose `_FILE` envs; nothing in compose plaintext beyond now-migrated entries (flag: plaintext PG password must rotate on approval).

### 4.3 Observability
Uptime Kuma (≤10 monitors, pruned history) → ntfy (self-host) action cards for **approval queues** + alerts; weekly `le_daily` + Pulse brief; log rotation everywhere (json-file, max-size); watchdog extended to new containers after soak (do not edit until approved).

### 4.4 LLM quota pool (research integrated 2026-11-13)

**Design intent:** one isolated `llm-gateway` service (FastAPI, 2–4 workers) on the 4 GB VPS — I/O-bound, Postgres quota table, OpenAI-compatible endpoint consumed by n8n/le-api/NEW·M workflows. Keys are org-owned, user-provided, 0600 tmpfs files (`/run/secrets`), never in git/logs; sops-encrypted backups; quarterly rotation; per-customer token budgets; watermarks 70/85/95% (log → route-away → hard block); honor 429 + Retry-After with jittered backoff; cross-**provider** failover only.

**Legitimate pool (one key per org, ToS-checked), Nov 2026 published limits:**

| Provider | Free tier models | Real limits | Key notes |
|---|---|---|---|
| Google Gemini (AI Studio) | Flash / Flash-Lite | Per **project**, not key; ~5–15 RPM, 100–1,500 RPD, 250K TPM; RPD resets midnight PT; "not guaranteed" | Unpaid prompts may train Google models; **no PII/confidential data**; not EEA/UK consumer; multi-account = §2(d) circumvention |
| Groq | Llama 3.1-8B / 3.3-70B / 4-Scout / Qwen3-32B / GPT-OSS-120B | 30 RPM, 6K TPM; 8B ≈500K tok/day; 70B ≈100K TPD | Commercial use allowed; org-level caps |
| Cloudflare Workers AI | ~80 open models | 10,000 neurons/day (≈2.4M input / ≈287K output tok Llama-3.1-8B fp8); ~300 RPM | Verify vs Workers Free ToS; watch Mar-2026 neuron re-pricing |
| OpenRouter `:free` | Rotating open weights (Gemma, GPT-OSS, Nemotron…) | 20 RPM; 50 RPD (<$10 credits) or **1,000 RPD at ≥$10 spent** | "Extra keys will not affect rate limits" — buy $10 for 20×, cheapest free-pool unlock |
| Mistral Free mode | Most API models | Unpublished; ~1 RPS reported; positioned for experiments, data may train | Treat as eval-only; likely excluded for production |
| Sarvam-105B (India) | Sarvam-105B | ₹100 one-time never-expiry credit (OpenAI-compatible, ~60 RPM reported) | Prototype/eval; paid commercial plan for production |
| Cerebras · GitHub Models · HF free · NVIDIA NIM · SambaNova · Cohere trial · OpenAI | — | Cerebras trial $5/30d then paid; GitHub Models **retired Jul 2026**; HF free credits **killed Oct 2026**; NIM = no commercial use; SambaNova de facto paywalled Aug 2026; Cohere trial = non-commercial only; OpenAI: no free tier | **Excluded** (ToS or dead free tiers) |

**Honest aggregate capacity:** ≈1.5–6M tokens/day ≈ 750–3,000 short (2K-token) turns/day — enough for **internal tools, evals, triage, and pilot-scale drafting**; **not** an SLA for paying SMB traffic. Overflow: DeepSeek V4.1-Flash paid (~$0.15/$0.60 per M tok off-peak, ≈$3–9 per 10M tokens) or Gemini paid (DPA, prompts not used to improve products).

**When every free tier is exhausted** → deterministic/template mode (FAQ retrieval, canned replies, manual queue) or honest 503 + `Retry-After`. **Circumvention is never an option.**

**Red lines (permanent):** mass account creation; signup automation; synthetic identities/phones; CAPTCHA-solving; card farming; VPN-per-account; multi-project quota farms; identity masking; sublicensing API access; PII on unpaid tiers; EEA/UK consumer traffic on unpaid Gemini; hiding free-tier data flows from customers; "unlimited AI" marketing; serving minors.

**Pre-launch verifications (all 5 required):**
1. Counsel review of shortlist ToS (Gemini Additional Terms, Mistral Free, OpenRouter, Cloudflare, Sarvam) — archive dated permissions; drop silent/forbidding members; re-check quarterly (free tiers die without notice).
2. DPAs + privacy notice naming free-tier subprocessors; customer consent; gateway-side PII redaction; EEA/UK default to paid; DPDP alignment.
3. Drill: watermarks fire, 429 failover works, template-mode degrade works, keys 0600 + absent from logs/repo (grep + scan), rotation dry-run.
4. Two-week pilot (synthetic + one friendly SMB): measure actual RPM/RPD in AI Studio, enforce per-customer caps, paid-overflow kill switch, alert delivery.
5. Abuse desk ready (72h window) with ToS §2(c) masking zero-tolerance policy.

### 4.5 Backup & DR
Nightly dumps → **off-box** (proposed: private S3/B2 + restic, monthly restore drill); compose + secrets backed separately; rollback doc per app; RT-driven restore procedure for siddhi-ai (< 15 min) and n8n (dump → fresh volume).

---

## 5. Phased plan (execution-ordered)

**Phase 0 (this week, 0 MB added):** approve §2.5 items 1, 2, 9 (or decline); restore HTTPS for domains; write `consent_log` schema; Umami + ntfy + Valkey + Kuma configs; static landing + waitlist at siddhi tunnel; list of approvals filed. **Exit:** landing live, approvals filed, zero prod change.

**Phase 1 (wk 1–3):** GBP/Meta/LI/YT/Razorpay approvals; `NEW·M0` error handler; `NEW·M1` intake→audit pipeline; `NEW·M2` consent ledger; `NEW·M3` calendar generator; dashboards ship to 3 pilots done-with-you. **Exit:** 3 pilots onboarded; cost per pilot measured; no approval-blocker unbuilt.

**Phase 2 (mo 1–2):** TryPost + Listmonk + oauth2-proxy live (measurement-gated); Android MVP from PWA wrapper; tenant tiers; Razorpay subs; Umami funnel review; weekly report automation; 60-day gate review.

**Phase 3 (8 GB trigger):** Local GLiNER2/SetFit container (int8), EspoCRM if atomic-crm outgrows, Qdrant Edge pilot, full Postiz evaluation.

---

## 6. Budget ledger (excluding agent labor)
Domain (have) ₹0 · Razorpay fees 2% · R2/Neon/Upstash/ntfy ₹0 · Generation APIs: **₹1–3 per image post; ₹8–20 per short reel** (video = variable, session-capped) · **LLM overflow: ~$3–9 per 10M tokens (DeepSeek V4.1-Flash off-peak) or Gemini paid tier when free pool exhausts — this is the one real recurring AI cost, budget ₹1–4k/mo at pilot volume** · 1-year counsel retainer ₹10–25k · misc ₹2k/mo · **all compute ₹0 (you own the VPS)**. Note: GitHub Models (Jul 2026) and HF free credits (Oct 2026) are gone; free-tier availability is volatile — re-validate quarterly.

## 7. Decisions required from owner
1. Pilot-vs-SaaS confirmation (rec: done-with-you ×3 first). 2. Product name. 3. Android shell tech (Capacitor vs Flutter). 4. Generation-budget ₹/mo. 5. Pilot client names. 6. Approve §2.5 items (watchdog/backups/secrets/HTTPS/domains). 7. LLM pool shortlist ToS sign-off — **required before any provider key is wired** (counsel + re-check quarterly). 8. Approvals owner (who files GBP/Meta).

*Not legal advice; DPDP & contract counsel review required pre-launch. Prices/limits are Nov-2026 published values and may drift.*
