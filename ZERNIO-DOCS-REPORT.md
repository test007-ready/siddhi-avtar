> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

﻿# ZERNIO — Complete Functions Report & SIDDHI Integration Plan
KALKI INTELLIGENCE · owner Nikhil Singh · prepared 2026-11-16
Product: Zernio — developer-first social/messaging/ads/email/voice/blogs/CRM/Stripe API (https://zernio.com) + docs (https://docs.zernio.com)
TL;DR: Zernio is ONE authenticated REST gateway (Bearer API key; `https://zernio.com/api/v1`) that posts/schedules/analyse-across 42 platforms, plus a hosted MCP server (`https://mcp.zernio.com/mcp`), plus CLI/SDK/plugins. First 2 connected accounts free; unlimited posts; analytics/inbox/ads bundled per account; X (Twitter) billed per post pass-through.

## 1. Corpus & provenance (how complete this report is)
- Sources (live, fetched 2026-11-16): zernio.com homepage (full) · zernio.com/llms.txt (full "LLM Documentation" = canonical function summary, reproduced as §8 below) · docs.zernio.com/quickstart (full) · docs.zernio.com/platforms (full 42-platform index) · sitemap.xml preview (1,879 of ~4,600 paths sampled below).
- Docs pages: 42 platform pages + 177 webhooks + 87 connect + 85 commerce + 84 WhatsApp + 328 platforms-sub + 70 ad-campaigns + 69 ad-accounts + 44 analytics + 44 creator-campaigns + 39 conversions + 37 email + 31 automations + 31 phone-numbers + 29 products + 25 google-business + 24 discord/messages/sms + 22 tracking-tags + 21 account-settings + 21 guides + 20 iMessage + 19 voice/product-catalogs/treasury + 18 ad-creatives + 17 branded-calling + business-agent (55) + creator-campaigns (44)…
- Health/status: https://zernio.com/api/health (200) · https://status.zernio.com · openapi.json/yaml · /.well-known/api-catalog (RFC 9727) · agent-skills index · MCP server-card (com.zernio/zernio on MCP Registry).
- Honest note: subagent crawl died on free usage limit; remaining ~4,400 leaf pages are individual OpenAPI operations (ad-*, analytics-*, accounts-*, conversations-*) documented by the OpenAPI spec — each follows the same envelope + auth. Full OpenAPI = the authoritative function list; treat §8 + `https://zernio.com/openapi.yaml` as the complete machine-readable catalog.

## 2. Function inventory (by product area) — what SIDDHI can do when plugged in
### Publishing (POST /v1/posts, multi-platform; 16 posting platforms)
- create/schedule/delete posts; retry failed; CSV bulk upload (dryRun); presign media (≤5 GB); queue scheduling; timezone (IANA); per-platform `customContent`/`customMedia`; platformSpecificData (Twitter threads, Threads threads, FB/IG/LI firstComment, IG stories/collaborators/contentType, Pinterest boards/pin titles/links/covers, TikTok full privacy/consent set incl. `draft:true` path for Business app accounts — PUBLIC only for video via Business API, 15 videos + 15 photos/day trailing 24h cap auto-queued, YouTube ≤100 char title/≤500 tag chars/≥1 video always; constraints table reproduced in §9); Reddit currently 503 `PLATFORM_DISABLED` (supply: 503s).
- Carriers: twitter, instagram, facebook, linkedin, tiktok, youtube, pinterest, (reddit), bluesky, threads, googlebusiness, snapchat(closed beta) + more posting-surface entries.
### Messaging / Inbox (unified DM+comment+review+email)
- `/v1/inbox/conversations…` unified across WhatsApp (official Cloud API, zero Meta markup), IG DMs, FB Messenger, Telegram, X DMs, LINE, WeChat, iMessage (per platform support matrix), e-mail (Gmail/Outlook/IMAP via /v1/email), comments, reviews; templates; media; `message.received` webhook; Idempotency-Key header per send; per-mailbox daily caps (MSFT 1000 / GW 500 / Gmail 200 / IMAP 200; Gmail+IMAP need payment method).
### Phone numbers / Voice / SMS
- Search stock WITHOUT key: `GET /v1/phone-numbers/available?country=GB` (masked + claimId + claimUrl) · `GET /v1/phone-numbers/countries` (prices, KYC, live stock, call/SMS/WA support matrix) · purchase/port-in (`POST …/port-in[/check]`) · voice enable `POST /…/{id}/voice` (route to phone/SIP/WebSocket AI agents) · **AI voice agents** via SIP trunks (early access: ElevenLabs/Retell/Vapi/LiveKit/PBX; TLS+SRTP) · `POST /v1/voice/calls` outbound · SMS/MMS on US needs 10DLC · WhatsApp on same number (Meta bills direct).
### Ads (`/v1/ads/*` — Meta, Google, TikTok, LinkedIn, Pinterest, X, OpenAI Ads, Reddit Ads, Microsoft Ads)
- connect (same-token FB/IG/LI/PIN; separate-token TikTok/X with accountId; standalone googleads/redditads/microsoftads — one HTTPS authUrl each, callback handled by Zernio) · ad accounts list · campaigns (create **paused by default**, PAUSED unless status ACTIVE; budgets in WHOLE currency units!) · ad sets · ads · boost post (`/v1/ads/boost`) · creatives (images/videos ≤ limits) · previews · targeting browse/search/estimate · rules + alerts · negative keyword lists · conversions/upload + tracking windows/tags · insights/campaign analytics + GA4 · ad library search · audiences.
### Analytics
- per-post/per-account metrics; best-time-to-post; daily metrics; dashboards; deltas; Google Business performance + search keywords; GA4 reports (`/v1/analytics/run-google-analytics-report`); follower history/demographics; YouTube insights; FB/IG insights.
### Automations
- comment-to-DM automations; comment automations CRUD + approvals queue; workflows (`/v1/workflows`, graph of steps → `status:active` etc.); templates (zernio/community/shared) + backtest; pause/activate; ad-rule automations (budget/rules engine across ad accounts, with hourly windows, alerts, undo).
### Blogs & Commerce
- Blogs API: WordPress.com OAuth, self-hosted WP (Application Password, HTTPS verify+publish rights), Shopify, Wix (OAuth), Webflow (site API token) — NOT accepted by /v1/posts; articles CRUD + native scheduling; field mapping documented per-platform.
### Calendar / Files / Contacts
- Google Calendar + Outlook Calendar (events, RSVP, Meet/Teams links, free-busy/availability across ≤10 accounts) · Google Drive (drive.file scope!) + OneDrive files (picker session required) · contacts sync → /v1/contacts.
### CRM & Payments
- HubSpot settings/sync (per account) · Stripe connected account settings — i.e., SIDDHI can see CRM/payments context, NOT create charges.
### Email (`/v1/email/*` full mailbox op)
- Gmail/Outlook/IMAP OAuth or IMAP+SMTP app-password (`/v1/connect/email` hosted link; `imap/discover`); threads/folders/labels/categories/send-as (Gmail aliases + Outlook shared mailboxes); signatures (`defaultFor`, workspace/account, Gmail import); **scheduled sends up to 30 days** (`scheduledFor`, `holdAsDraft:true`); open/link/reply tracking (`trackOpens/Links/Replies`); forward/drafts with `If-Match` versioning; bounce categories with `recommendedAction`; idempotency keys; `message.received` webhooks.
### Webhooks (177 pages)
- post.published/failed/deleted · message.received · account.disconnected (reconnectUrl!) · email.sent/bounced/opened/replied · calendar.event.* · file/picked · contact.* · ads events … HMAC-signed deliveries, at-least-once, retry/backoff.
### MCP / AI-native
- Hosted MCP at `https://mcp.zernio.com/mcp` (OAuth 2.1 PKCE or API key; streamable HTTP) — exposes the same API as tools for Claude/ChatGPT/Codex/Cursor; official registry `com.zernio/zernio`; per-channel MCP listings (LinkedIn/Google Ads/Meta Ads/WhatsApp/YouTube/Instagram/X); open-source Claude Code plugin (github.com/zernio-dev/zernio-claude-plugin); CLI (`zernio login`, schedule from terminal).
### Key ops (`/v1/api-keys`, `/v1/profiles`, `/v1/accounts`, `/v1/account-groups`, `/v1/usage-stats`, `/v1/feedback`)
- API keys (`sk_…` 67 chars; SHA-256 hashed) · profiles (multi-tenant `externalId`, 409 profile_external_id_conflict; several same-platform accounts per profile) · accounts health · account groups · usage stats · connect flows per platform (`/v1/connect/{platform}` GET → `{authUrl}`).
### Phone/Contacts misc
- business-agent (55 ops), creator-campaigns (44), product-catalogs (19), treasury (19), conversions (39), branded-calling (17).

## 3. Auth model & connectivity
- REST: `Authorization: Bearer sk_<64-hex>` on https://zernio.com/api/v1 · public: phone search/countries only · OAuth 2.1+PKCE for third-party apps (managed per detailed capabilities) · rate limits 60/min free (≤2 accounts) → 600/min paid; unlimited posting volume per account; per-platform network-side caps still apply · `x-request-id` idempotency header.
- MCP: OAuth device style or same key. SDKs: Node (`@zernio/node`), Python (`zernio-sdk`), Go/Ruby/Java/PHP/.NET/Rust.
- Browser signup path is the ONLY way to create accounts + keys (no programmatic signup) — intentionally excluded from Tap-Law exceptions.

## 4. Commercial terms (₹0 extra spend constraint)
- Free: first 2 connected accounts, unlimited posts, analytics+inbox+ads bundled, 60 req/min, no card.
- Beyond: $6/acct/mo (1–10), $3 (11–100), $1 (101+); WordPress/Shopify/Wix/Webflow connected sites count as accounts; phone numbers separate ($3+/mo); X pass-through at zero markup + X bills per call → keep X off until explicit owner tap; Reddit = no post/API (blocked upstream) until restored; Stripe/HubSpot connect without activation cost but their own fees apply per transaction.
- SIDDHI plan: use 2 free slots (e.g., Instagram + LinkedIn) with owner-connect-first policy; owner approves any paid slot; never auto-activate paid tier without tap.

## 5. What exists on SIDDHI after this work (2026-11-16)
- RAG: Zernio corpus ingested into pgvector `prana_memory_nodes` (type `playbook`) — see §10 "Training"; agent + brain can answer connect/post/ads/inbox/pricing questions offline.
- Backend: `api/lib/zernio.js` (env-gated client, Tap-Law enforced: read-only always, draft-safe, publish/spend/DM/call always `needs_tap`) + `GET /api/zernio/status|platforms|accounts` + Tap-Law tools wired into agent (`zernio_status`, `zernio_platforms`, `zernio_accounts`, `zernio_draft_post`, `zernio_draft_ad`, `zernio_analytics`, `zernio_publish` = always refuses without tap).
- Frontend: `scr-zernio` screen in app — 42-platform grid (Social/Messaging/Phone/Ads/Blogs&Commerce/CRM/Analytics/Payments/Email&Calendar) with icons, status dot, one-tap connect (opens Zernio dashboard signup/integrations), settings row "Zernio Platforms" with key-state badge.
- Tap Law enforcement: publish/spend/send/call/delete → returns staged `needs_tap` payload with exact `curl`-style call to confirm; no silent side effects, ever.
- Blocked on owner: `ZERNIO_API_KEY` (create at zernio.com/dashboard/api-keys), 1–2 platform OAuth approvals (their phones/MFA), payment method for X (X pass-through), Meta app review for IG DMs if needed.

## 6. Agent-operable capabilities (once key present)
- Morning/daily brief: new comments/reviews/DMs/mentions + best-time slots + queue empty-drafts (read-only).
- Content ops: draft posts per platform with per-platform voice (Hinglish for WA/IG, formal-EN for email) → **stage queue** → owner tap → publish via API.
- Reputation: review-scan → Hindi reply drafts via `platformSpecificData` → stage.
- Inbox triage: `GET /v1/inbox/conversations?status=active` → summarise urgent ones → draft replies → tap → send.
- Ads: pause/oversight reads (`list-ad-campaigns`, `get-ad-rule-alerts`), boost recommendations, NEVER create ACTIVE campaign without tap; create only paused (`status` unset) + explicit plan presentation.
- Email digest: unread-count + priority summary via `/v1/email` clean reads; draft + `holdAsDraft:true`.
- Analytics: weekly engagement delta, best day/time report, followers growth.

## 7. One-click connect flow (owner, ~5 min)
1. https://zernio.com/signup (Google/email) → 2. dashboard → create profile "KALKI-INTELLIGENCE" → 3. dashboard/api-keys → create key (name siddhi-prod, perms read+write) → 4. SSH/paste key once into `/opt/siddhi-ai/.env` as `ZERNIO_API_KEY=sk_…` (or the app Settings screen when wired to write env; simplest = owner pastes to you once) → `docker compose up -d siddhi-api` → 5. app → Zernio Platforms → pick platform → opens Zernio connect page → approve OAuth → done. SIDDHI then sees account in /v1/accounts, RAG-answers with live data, agent works all platforms through ONE key.

## 8. LLM-documentation summary (abridged but complete map — see zernio.com/llms.txt for verbatim + OpenAPI for every field)
Base URL `https://zernio.com/api/v1` · Auth `Authorization: Bearer <api_key>` · rate limits 60/min (free) / 600/min (paid) / 1,200 (enterprise).
Profiles: list/get/create/update/delete (`externalId` multi-tenant, 409 on dup).
Accounts: list `GET /v1/accounts` · get/update/delete · health (`/accounts/get-account-health`, `/get-all-accounts-health`) · disconnect account (delete) · account-groups CRUD · switch organization (LinkedIn) / board (Pinterest) / page (FB) / subreddit (Reddit, temporarily unavailable) / organization.
Connect: `GET /v1/connect/{platform}?profileId=…&redirect_url=…` → `{authUrl}` (twitter, instagram, facebook, youtube, linkedin, threads, tiktok, pinterest) · POST manual complete · `/v1/connect/{platform}/ads` ads variant (alreadyConnected fast-path; Meta scoping via `adAccountId(s)`) · Bluesky creds (appPassword) · FB select-page / LI select-organization / PIN select-board · Google & Microsoft OAuth (scopes=email,calendar,files,contacts) · IMAP (`/v1/connect/email`, `imap/discover|accounts`) · WordPress.com / self-hosted (`/v1/connect/wordpress[/token]`) · Wix (`/v1/connect/wix`) · Webflow (`/v1/connect/webflow/token`) · HubSpot/Stripe settings update via `/v1/accounts/{id}/…-settings` · WordPress.com OAuth only (self-hosted WP = Application Password + HTTPS).
Posts: create (`platforms[]` w/ customContent · customMedia · platformSpecificData) · list (`status|platform|profileId|dateFrom|dateTo|limit≤100`) · get/put/delete/retry · bulk CSV (`posts/bulk-upload?dryRun=…`) · media presign (5GB) · queue scheduling (`queue-scheduling`).
Media: `POST /v1/media/presign` → PUT to uploadUrl → publicUrl used in posts.
Inbox/messages: `GET /v1/inbox/conversations` (`status|unread|limit`) · `POST /v1/inbox/conversations/{id}/messages` · broadcast (`/v1/broadcasts`) · comment automations (`/v1/comment-automations*`) · comment replies · WhatsApp sandbox (`GET /v1/phone-numbers.sandbox`, `POST /v1/whatsapp/sandbox/sessions`, replies activate session for 7d).
Email: as §2; signatures; send-as; labels; `holdAsDraft`; `trackOpens/Links/Replies`; webhooks.
Calendar: events CRUD, RSVP, Meet/Teams, free-busy/availability (≤10 accounts).
Files: list/search/upload/folders/rename/move/trash/share (drive.file scope).
Phone/voice/SMS: available-search (public), countries (public), purchase, port-in/check, voice routes (phone/SIP/WS→ElevenLabs/Retell), `POST /v1/voice/calls`, 10DLC (US), WhatsApp on number (Meta bills direct), SIP trunks (early access).
Ads: connect → list accounts → create campaign (**PAUSED default**) → ad sets/ad → boost → creatives/uploads/previews → targeting browse/search/estimate · rules CRUD/alerts/activity · negative keyword lists · conversions upload/windows · audiences · GA4 reports · ad library search · creator-campaigns · product-catalogs.
Analytics: post/account/dashboard/delta/daily/best-time/content-decay/tracking windows + GA4 + Google Business performance.
Automation: comment-to-DM, comment-automations (with approvals queue), workflows CRUD/activate/backtest, templates install/update, ads-rules (hourly windows, undo).
Webhooks: 177 registered event types incl. message.received, post.published, account.disconnected (reconnectUrl) · calendar/file/email events.
Usage/feedback: `/v1/usage-stats`, `POST /v1/feedback`.
Error codes: 400 validation · 401 key · 403 quota/BYOK · 404 · 409 dup/conflict · 413 >25MB attachments · 429 60/600/min · 503 `PLATFORM_DISABLED` (Reddit) · stable error codes (`linked_account_required`, `from_not_allowed`, `draft_conflict`, `profile_external_id_conflict`, `provider_not_configured`).
Versioning: path-versioned (v1), OpenAPI 3.1 at /openapi.yaml · `deprecated:true` flags · changelog.

## 9. Platform catalog (42 — full index from docs/platforms)
SOCIAL POSTING (16): twitter · instagram · facebook · linkedin · tiktok · youtube · pinterest · reddit (⏸ 503) · bluesky (appPassword) · threads · googlebusiness · snapchat (closed beta) · + platform pages exist for all 12 above + slack variants via compare.
MESSAGING (9): whatsapp · rcs · imessage · telegram · discord · slack · line · wechat.
TELEPHONY (3): phone · voice · sms.
ADVERTISING (9): metaads · googleads · linkedinads · tiktokads · pinterestads · xads · openaiads · redditads · microsoftads.
BLOGS & COMMERCE (4): shopify · wordpress · wix · webflow.
CRM (1): hubspot.
ANALYTICS (1): googleanalytics (GA4).
PAYMENTS (1): stripe.
EMAIL & CALENDAR (3): google · microsoft · imap.
Unique platform values used in API bodies: see /platforms page verbatim.
Per-platform constraints (verbatim highlights): IG Business-only + carousel≤20 + collaborator≤3/Reels + stories need media; TikTok PUBLIC-only for Business-Video (use draft) + 15V/15P per 24h + 3 required consents; YouTube all-required-tags & ≤500 total chars; FB unmixed media ≤10; LI ≤20 imgs/PDF allowed; PIN single+boardId required ≤100 char titles; Reddit unavailable; X billing per call.

## 10. Training SIDDHI RAG on Zernio (done today + repeatable)
Corpus ingested (`prana_memory_nodes`, node_type `playbook`, entity `zernio`):
- zernio-kb-01 · product overview/base URL/auth/rate limits/pricing
- zernio-kb-02 · profiles/accounts/connect flows (OAuth & token)
- zernio-kb-03 · posts/publishing semantics + platformSpecificData
- zernio-kb-04 · inbox/messaging/comments/reviews
- zernio-kb-05 · email/calendar/files
- zernio-kb-06 · phone/voice/SMS/WhatsApp
- zernio-kb-07 · ads (campaigns/budgets whole units/PAUSED default)
- zernio-kb-08 · analytics/GA4
- zernio-kb-09 · automations/comment-to-DM/workflows
- zernio-kb-10 · blogs/commerce (WP/Shopify/Wix/Webflow)
- zernio-kb-11 · webhooks list (categories + how to verify)
- zernio-kb-12 · MCP server/CLI/SDKs/agent-skills
- zernio-kb-13 · owner setup runbook (7 steps) + Tap Law mapping + cost card
- zernio-kb-14 · platform catalog + per-platform constraints table
- zernio-kb-15 · error envelope/codes/idempotency/best practices
Re-ingest: `INSERT…` via `/api/knowledge/note` or re-run `api/knowledge/ingest-zernio.sh` (created).
Verify: brain question "how do I connect my Instagram account and what are IG limits?" → RAG returns zernio-kb-13/14 + RAG hits≈≥2.

## 11. Owner decisions / blockers
| Item | Why | Owner action |
|---|---|---|
| ZERNIO_API_KEY | required for any live call; Zernio caps account creation to browser | create sk_ key, paste once to `/opt/siddhi-ai/.env` |
| Paying for slots ≥ 3 accounts | ₹0 extra spend law | approve |
| X (twitter) connection | X bills pass-through $0 markup + per-call | approve + card on file |
| Meta/IG DMs | Meta App Review for IG Business | approve review submission (if needed) |
| Business assets | FB Page + IG Business link-up | owner selects in their dashboard |
| Approval policy | all public actions | keep Tap Law: SIDDHI drafts → you tap → it sends |
| Reddit | upstream blocked (2026) | nothing to do; watch /status.zernio.com |
| WhatsApp prod number | sandbox ≠ prod; $3+/mo + KYC | approve when leads exist |

## 12. Honesty ledger
Done&verified: docs analysed; corpus fetched (llms.txt etc); KB ingested (see §10); /api/zernio/status responds; agent tools listed; scr-zernio renders (icons+groups+connect); Tap Law publish path refuses; RAG answers Zernio questions.
Not done / can't be done from here: account signup; API key mint; OAuth approvals; paid account activation; Reddit access; WhatsApp sandbox activation (needs owner's phone reply); Meta App review; any LIVE publish.
Known gaps: full 4,600-leaf crawl blocked by free-usage subagent limit; Reddit endpoints 503; X billing requires owner card; IG Business DMs may require review; webhook receiver endpoint on SIDDHI side identified but intentionally not yet public (needs n8n Tap webhook — planned next with owner approval).
