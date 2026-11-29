# Zernio & Composio — Deep Technical Research, White-Labeling, Tools, Webhooks & SIDDHI Integration Guide

> **Prepared:** 2026-11-29  
> **Sources Inspected:**
> - **Zernio:** `https://docs.zernio.com/`, `https://zernio.com/use-cases/agencies`, `https://docs.zernio.com/products`, `https://docs.zernio.com/for-you/platforms`, `https://docs.zernio.com/guides`, plus `/quickstart`, `/multi-tenant`, `/sdks`, `/mcp`, `/webhooks`, `/guides/connecting-accounts`, `/guides/rate-limits`, and the custom-domain connect guide.
> - **Composio:** `https://docs.composio.dev/docs/auth-configuration/white-labeling`, `https://docs.composio.dev/docs/authentication/white-labeling-authentication`, `https://docs.composio.dev/docs`, `https://composio.dev/toolkits`, `https://docs.composio.dev/examples`, plus `/reference`, `/triggers`, `/sessions-via-mcp`, `/providers`.
> - **SIDDHI Codebase:** `siddhi-ai/api/lib/connect.js`, `siddhi-ai/api/lib/zernio.js`, `siddhi-ai/api/lib/composio.js`.

---

## Executive Comparison: Zernio vs. Composio

| Dimension | **Zernio** | **Composio** |
| :--- | :--- | :--- |
| **Primary Domain** | Social media, unified inbox/DMs, ads, email/calendar/files, telephony/voice, blogs & commerce (**57–59 platforms**, **16** posting platforms) | AI agent tool execution & OAuth/auth custody across **1,841–2,012 toolkits** (SaaS, dev tools, productivity, CRM, comms) |
| **API Base URL** | `https://zernio.com/api/v1` | `https://backend.composio.dev/api/v3.1` |
| **Auth Header** | `Authorization: Bearer sk_<64-hex>` (or `zrk_...` for resource-restricted keys) | `x-api-key` (project) or `x-org-api-key` (org) |
| **Multi-Tenant Key** | **Profile** (`POST /v1/profiles` with unique `externalId`) | **User ID** (`user_id` string scoped per session & connected account) |
| **Hosted Connect UI** | `welcome=true` + `welcomeTheme` (co-branded interstitial + Zernio pickers) | Project Settings → White Labeling (Branding + Styling tabs on `connect.composio.dev`) |
| **Custom Domain** | **Yes** — `POST /v1/connect/custom-domains` (subdomain `CNAME` → `cname.zerniocdn.com` + `TXT` verify) | **No** in Cloud (`connect.composio.dev`); available only in **BYOC** deployments |
| **App-Owned UI Mode** | `headless=true` (returns `tempToken` + `step` to `redirect_url` for your own picker) | `connected_accounts.initiate()` (custom auth config + optional `long_redirect_url: true`) |
| **Consent Screen Branding** | Provider consent screen shows Zernio's app unless you use your own OAuth app | Provider consent screen shows Composio unless you create a **Custom Auth Config** (`ac_xxx`) with your `client_id` / `client_secret` |
| **MCP Endpoint** | `https://mcp.zernio.com/mcp` (Streamable HTTP, OAuth 2.1 PKCE or Bearer key, 20 core + `search_tools` / `call_tool`) | Per-session `session.mcp.url` (`composio.sessions.create({ mcp: true })`) or hosted `https://connect.composio.dev/mcp` |
| **Webhook Signature** | `X-Zernio-Signature` = lowercase hex `HMAC-SHA256(secret, rawBody)` | `webhook-signature` = `v1,<base64(HMAC-SHA256(secret, "{webhook-id}.{webhook-timestamp}.{rawBody}"))>` |
| **Rate Limits** | Workspace sliding window: **60 RPM** (0–2 accts) / **600 RPM** (3–2,000) / **1,200 RPM** (2,001+) | **2,000–10,000 RPM** (plan-dependent) |

---

# Part I — Zernio Deep Dive

## 1. Architecture, Auth & Rate Limits

### 1.1 Base URL & Key Types
- **Base URL:** `https://zernio.com/api/v1` (OpenAPI 3.1 spec at `https://zernio.com/openapi.yaml`).
- **Standard API Keys (`sk_...`):** 67 characters (`sk_` + 64 hex chars). Zernio stores only a SHA-256 hash; keys can be created and rotated via `POST /v1/api-keys`.
- **Scoped / Restricted Keys (`zrk_...`):**
  - Unlimited keys per workspace.
  - `scope: "profiles"` + `profileIds: [...]` restricts visibility to specific customer profiles.
  - `permission: "read"` enforces read-only access.
  - `expiresIn` sets key expiry in days.
  - `disabledResourceGroups` accepts a denylist from 10 groups: `publishing`, `engagement`, `messages`, `contacts`, `analytics`, `ads`, `telephony`, `accounts`, `billing`, `webhooks`. Keys with any disabled group receive a `zrk_` prefix and return `403` (`code: "insufficient_permissions"`) on blocked groups.
- **IDs & Idempotency:**
  - Entity IDs are 24-character strings in `_id`.
  - `POST /v1/posts` performs a **24-hour content-hash deduplication** (`409 Conflict` returning `existingPostId`).
  - `x-request-id` / `Idempotency-Key` headers provide safe retry detection.

### 1.2 Rate Limits (`/guides/rate-limits`)
Rate limits are enforced on a **workspace-level sliding window** shared across all API keys (including scoped keys):
- **0–2 connected accounts (Free):** `60 RPM` | `6 req/sec` (analytics)
- **3–2,000 connected accounts:** `600 RPM` | `10 req/sec` (analytics)
- **2,001+ connected accounts:** `1,200 RPM` | `20 req/sec` (analytics)
- **No billing on file:** Shares one `60 RPM` counter (reads allowed; writes return `402` `workspace_billing_required`).
- **Dashboard / OAuth:** Dashboard sessions get `1,200 RPM`; OAuth tokens get `600 RPM` per person (`60 RPM` without billing).
- **Response Headers:** `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (Unix seconds), `Retry-After` on `429`.
- **Analytics & Posting Velocity Caps:**
  - Analytics uses a 1-second window `max(6, requests_per_minute / 60)`, plus a 30-second workspace cap (`300` reads) and concurrency cap (`50` queries).
  - Posting enforces **25 posts/hr/account**, upstream platform daily caps, and **3× automatic retries** on upstream `429`/`5xx`.

---

## 2. Agency Use Cases, Multi-Tenancy & White-Labeling

### 2.1 Multi-Tenant Model (`/multi-tenant` & `/use-cases/agencies`)
- **One Profile per Client:** `POST /v1/profiles` with `{ name, externalId }`.
  - `externalId` is unique per workspace; retried signups return `409` (`profile_external_id_conflict`) with `details.existingProfileId` for idempotent recovery.
  - Lookup: `GET /v1/profiles?externalId=...`.
- **Webhook & Cost Attribution:**
  - Profile-scoped webhooks include top-level `profiles: [{ id, externalId }]` for zero-lookup routing.
  - `GET /v1/usage?range=cycle&groupBy=profile` breaks down billing spend per `profileId`.
- **Account Health & Offboarding:**
  - Monitor `account.disconnected` webhooks and `GET /v1/accounts/health`.
  - `DELETE /v1/accounts/{accountId}` provides a 1-hour `gracePeriodEndsAt` (7 days for disconnected WhatsApp Business app numbers). Active connected accounts block profile deletion (`400`).
- **Pricing (Per Connected Account / Month):**
  - First 2 accounts: **Free** (profiles are free and unlimited on usage-based billing)
  - Accounts 3–10: **$6/account/mo**
  - Accounts 11–100: **$3/account/mo**
  - Accounts 101+: **$1/account/mo**
  - *(Example from page: Studio preset = 40 clients × 3 accounts = 120 accounts = $338/mo or $8.45/client/mo.)*

### 2.2 White-Labeling & Connect Flows (`/guides/connecting-accounts`)
Initiate any OAuth connection via:
```http
GET /v1/connect/{platform}?profileId={PROFILE_ID}&redirect_url={ABSOLUTE_URL}
```
Returns `{ authUrl, state }` (links expire in 30 minutes).

1. **Co-Branded Welcome Screen (`welcome=true`):**
   - Opens a Zernio-hosted branded interstitial (`"<Brand> wants to connect to your <Platform>"`) before forwarding to the provider OAuth screen, and styles pickers + closing screen.
   - Workspace defaults: Dashboard (*Settings → White Labeling*) or `PUT /v1/connect/welcome-screen` (`showByDefault`, `brandName`, `logoUrl`, `theme: { primaryColor, cornerRadius }`).
   - Per-call query overrides: `welcome=true`, `brandName`, `logoUrl`, `primaryColor` (`#RRGGBB`), and `welcomeTheme` (URL-encoded JSON for copy, colors, font, icons, Terms/Privacy links).
   - *Constraint:* `welcome=true` cannot be combined with `headless=true` or `signup=hosted`.

2. **Headless Mode (`headless=true`):**
   - Disables Zernio-hosted selection screens (Facebook Pages, LinkedIn orgs/profiles, Pinterest boards, Google Business locations, Snapchat public profiles, WhatsApp phone numbers, Instagram via Facebook Login).
   - Redirects to your `redirect_url` with `tempToken`, `userProfile` (double-encoded JSON), `step` (`select_page`, `select_organization`, `select_board`, `select_location`, `select_public_profile`, `select_phone_number`, `select_account`), `connect_token`, `request_id`, and `stage`.
   - Your UI renders the picker and calls Zernio's selection endpoints (`POST /v1/connect/.../select-*`). LinkedIn also supports `pendingDataOnly=true` + `GET /v1/connect/pending-data`.

3. **Custom Connect Domain:**
   - One subdomain per workspace (e.g., `connect.yourbrand.com`; apex domains disallowed):
     1. `POST /v1/connect/custom-domains` → returns `CNAME` (`cname.zerniocdn.com`) + `TXT` (`_zernio-verify...`).
     2. `POST /v1/connect/custom-domains/{domainId}/verify`.
     3. `PATCH /v1/connect/custom-domains/{domainId}` (`connectEnabled: true`).
   - Serves only connect welcome/result screens (other paths return `404`). Platform OAuth login screens remain on each provider's domain.
   - Also supports `handoff=true` (30-minute QR short link for mobile login completion).

---

## 3. Products, Tools, SDKs & MCP

### 3.1 Product Categories (`https://docs.zernio.com/products`)
All products share the same API key, profiles, and connected accounts:
1. **Social (6 APIs):** Posting API (`POST /v1/posts`), Scheduler API (recurring slots / `queuedFromProfile`), Comments API, Messaging API (DMs), Inbox API (unified DMs/comments/reviews/email), Analytics API.
2. **Automations (2 APIs):** Automations API (workflows, sequences, rules), Comments-to-DM (ManyChat-style funnels, ref-links, buttons, story-mention replies on IG/FB).
3. **Ads & Tracking (3 APIs):** Ads API (campaigns PAUSED by default, whole-currency budgets, `/v1/ads/boost`, automated ad rules), Conversions API, Server-side tracking (GTM, Shopify, WordPress, Wix, Webflow).
4. **Workspace (3 APIs):** Email API (Gmail, Outlook, IMAP/SMTP; scheduled sends up to 30d; `holdAsDraft:true`; open/link/reply tracking), Calendar API (Google/Outlook events & free-busy), Files API (Google Drive & OneDrive).
5. **Phone (3 APIs):** Phone Numbers API, SMS & MMS API, Voice & Calls API (`POST /v1/voice/calls`, SIP trunks).
6. **Additional Modules:** Blogs & Commerce API (Shopify/WooCommerce products, variants, collections, discounts, orders, Meta catalog sync), CRM & Stripe sync (HubSpot, Salesforce, HighLevel, Stripe `Purchase` conversions), Creator Campaigns (`authenticityThreshold`, submissions, payouts).

### 3.2 SDKs & MCP
- **Official SDKs:** Node.js (`@zernio/node`), Python (`zernio-sdk`), Go (`github.com/zernio-dev/zernio-go`), Ruby (`zernio-sdk`), Java (`com.zernio:zernio-sdk`), PHP (`zernio-dev/zernio-php`), .NET (`Zernio`), Rust (`zernio`), plus `@zernio/chat-sdk-adapter`.
- **Hosted MCP (`/mcp`):** `https://mcp.zernio.com/mcp` (Streamable HTTP, JSON-RPC `2.0`, Browser OAuth or `Bearer $ZERNIO_API_KEY`). Exposes **20 core tools** + ~50 everyday `{category}_{operation}` tools, with `search_tools` / `call_tool` for the full OpenAPI surface.

---

## 4. Platforms Matrix & Constraints (`https://docs.zernio.com/for-you/platforms`)

Zernio lists **57 platforms** across 9 tables (and **16** social posting targets via `POST /v1/posts`):
- **Social (12):** X, Instagram, Facebook, LinkedIn, TikTok, YouTube, Pinterest, Reddit, Bluesky, Threads, Google Business Profile, Snapchat *(Closed beta)*.
- **Messaging (8):** WhatsApp, RCS, iMessage, Telegram, Discord, Slack, LINE, WeChat.
- **Telephony (1):** SMS.
- **CRM (3):** HubSpot, Salesforce, HighLevel *(sync/log/relay only; no social posting)*.
- **Ads (13):** Meta Ads, Google Ads, LinkedIn Ads, TikTok Ads, Pinterest Ads, X Ads, OpenAI Ads, Reddit Ads, Microsoft Ads, Amazon Ads, The Trade Desk, AppLovin *(Coming soon)*, Snapchat Ads.
- **Conversions (9):** Klaviyo, Attentive, Mailchimp, Impact, Awin, Taboola, Outbrain, Campaign Manager 360 *(Coming soon)*, Whop.
- **Blogs & Commerce (4):** Shopify, WordPress, Wix, Webflow *(Blog articles & commerce; no social posting)*.
- **Analytics (4):** Google Analytics (GA4), Google Search Console, Google Tag Manager, Stripe.
- **Email, Calendar & Files (3):** Google, Microsoft, Email (IMAP).

**Key Platform Constraints:**
- **X (`twitter`):** Monthly-billed accounts require a card on file (`402 PAYMENT_REQUIRED`, `reason: "twitter_passthrough"`); prepaid balance accounts can connect without a card.
- **Instagram:** Default Instagram Login needs no Page picker; `loginMethod=facebook_login` requires `select_account` for a linked Facebook Page.
- **Meta Ads:** `GET /v1/connect/facebook/ads` (classic) vs. `loginMode=business` (standalone `metaads` System User token); supports scoping up to **25** `act_*` ad accounts (`adAccountIds`).
- **Non-OAuth Flows:** Bluesky (app password), Telegram (15-min bot code or direct chat ID), Shopify (`shop` domain or Admin API token), WordPress (WP.com OAuth or self-hosted Application Password), Mailboxes (`GET /v1/connect/email` routes Gmail/MS to OAuth and others to IMAP/SMTP).
- **Scopes:** `scopes` (`posting,analytics,comments,messaging,ads`) is supported on major social/messaging platforms, **rejected** on `bluesky`, `telegram`, `discord`, `snapchat`, `whatsapp`, and **required** on `google` / `microsoft` (`email,calendar,files,contacts`).

---

## 5. Zernio Webhooks (`/webhooks`)

- **Management API:** `POST /v1/webhooks/settings` (up to **50 endpoints per user**), List, Update, Delete, and `POST /v1/webhooks/test` (`webhook.test`).
  - Body: `name` (1–50 chars), `url` (HTTPS), `events` (10 categories: Accounts, Social, Inbox, Ads, Phone, WhatsApp, Creator campaigns, Support Assistant, Commerce, Billing), optional `secret` (user-supplied; not auto-generated), `isActive`, `customHeaders`, `disabledResourceGroups`, `profileIds`, `accountIds`.
- **Request Headers:** `User-Agent: Zernio-Webhooks/1.0`, `X-Zernio-Event`, `X-Zernio-Event-Id` (dedup key), `X-Zernio-Signature` (also sends legacy `X-Late-Signature` / `X-Late-Event-Id`).
- **Payload Envelope:** `{ id, event, timestamp, profiles?: [{ id, externalId }], test?, ...eventSpecificData }`. Deduplicate on `id` (at-least-once delivery).
- **Signature Verification:**
  ```js
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  // Compare lowercase hex against req.headers['x-zernio-signature'] using timingSafeEqual
  ```
- **Delivery SLA & Retries:**
  - Respond with `2xx` within **5 seconds** (otherwise timeout/retry; HTML `2xx` bodies also trigger retry; non-408/429 `4xx` dead-letters immediately).
  - **Standard Retry Schedule:** 7 attempts over ~51h 5m (`0s`, `+10s`, `+1m40s`, `+16m40s`, `+2h46m40s`, `+24h`, `+24h`) → Dead-Letter Queue (DLQ).
  - **429 / 503+Retry-After Schedule:** `15s, 1m, 5m, 15m` (or `Retry-After` up to 15m + 10% jitter), then `2h46m40s`, `24h`; pauses new deliveries to that URL for `Retry-After`.
  - **Auto-Disable:** Disabled after 3 days with no success + 20 consecutive terminal failures (or continuous failure for 3 days); re-enable via `isActive: true`.

---

# Part II — Composio Deep Dive

## 6. White-Labeling & Custom Auth Configs

*(Note: `docs.composio.dev/docs/auth-configuration/white-labeling` is marked **LEGACY**; the current guide is `docs.composio.dev/docs/authentication/white-labeling-authentication`.)*

### 6.1 Two Connection UI Modes
1. **Branded Hosted Connect Link (`session.authorize()` or `composio.connected_accounts.link()`):**
   - Composio hosts the Connect Link UI on `connect.composio.dev`; the provider hosts sign-in and consent.
   - You control logo, app title, theme, locale, and `callbackUrl`/`callback_url`.
2. **App-Owned Connection UI (`connected_accounts.initiate()` with a Custom Auth Config):**
   - You own the connect button, input forms, progress, and success/error screens.
   - *(Composio-managed OAuth via `initiate()` is retired; use `link()` or `session.authorize()` for managed OAuth.)*
- **Domain Boundary:** In Composio Cloud, `connect.composio.dev` cannot be CNAME'd or self-hosted. Custom hostnames require a **BYOC** deployment.

### 6.2 Project Settings → White Labeling
One branding/theme configuration per Composio project (use separate projects for distinct brands):
- **Branding Tab:**
  - **App Title:** Replaces `"Composio"` in `"...wants to connect to your account"`.
  - **Logo:** Square **JPEG or PNG**, **`256×256` to `1024×1024` pixels**.
- **Styling Tab:**
  - **Live Preview:** `Welcome`, `Form`, `Success`, and `Error` tabs.
  - **Page-wide Defaults:** Seed colors (page background, card, foreground text, primary/secondary/tertiary accents), display & body fonts (default: **ABC Diatype**), corner radius, border width.
  - **Per-Element Styling:** Individual controls for surfaces, headings, body, labels, primary/secondary buttons, inputs, error notices, links, and logo.
  - **Contrast Enforcement:** Checks contrast ratios on all text elements and blocks **Save Changes** until all pass.
  - **JSON Toggle:** Edit/paste the theme as a single JSON object.
- **Localization:** Append `?locale=<value>` to Connect Link URL. Supported exact values: `en` (default), `es`, `fr`, `zh-CN` (only translates Connect Link UI text).

### 6.3 Custom OAuth Apps & Auth Configs (`ac_xxx`)
Required to replace `"Composio"` on third-party OAuth consent screens (e.g., Google, Slack, GitHub) and to use custom scopes/quotas:
1. Register an OAuth app in the provider's developer portal with redirect URI: `https://backend.composio.dev/api/v3/toolkits/auth/callback` (match `oauth_redirect_uri` explicitly).
2. In Composio Dashboard → **Auth Configs**, choose `OAuth2`, enable **Use your own developer credentials**, supply `client_id`, `client_secret`, scopes, and redirect URI → get `ac_...`.
3. Pass into sessions:
   ```python
   session = composio.create(user_id="user_123", auth_configs={"github": "ac_your_github_config"})
   ```
- **Direct OAuth Initiation (`long_redirect_url`):**
  ```python
  composio.connected_accounts.initiate(
      user_id="user_123",
      auth_config_id="ac_...",
      callback_url="https://yourapp.com/callback",
      config={"auth_scheme": "OAUTH2", "val": {"status": "INITIALIZING", "long_redirect_url": True}}
  )
  ```
  Then lock down in-chat Connect Links in the session with `manage_connections=False` and `connected_accounts={"github": "ca_..."}`.
- **Two Callbacks & Security:**
  - `oauth_redirect_uri` receives the provider `code`/`state`; `callbackUrl` is where Composio returns the browser (`status`, `connected_account_id` hints).
  - Never trust callback query params alone—verify server-side via `composio.connected_accounts.list(connected_account_ids=[...], user_ids=[...], statuses=["ACTIVE"])` and confirm `is_disabled: false`.
  - Optional custom callback forwarder: a `302 Found` preserving the raw query string to `https://backend.composio.dev/api/v3/toolkits/auth/callback?<qs>` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer` (do not log `code`/`state`).

---

## 7. Core API, Tool Router (Sessions), Tools & MCP

- **Base URL:** `https://backend.composio.dev/api/v3.1` (`x-api-key` or `x-org-api-key`, `2K–10K RPM`).
- **Sessions / Tool Router (`composio.create` / `composio.sessions.create`):**
  - Scopes tools, auth configs, connected accounts, and sandbox state to `user_id`.
  - **Default Meta Tools:** `session.tools()` exposes `COMPOSIO_SEARCH_TOOLS`, `COMPOSIO_MANAGE_CONNECTIONS`, `COMPOSIO_MULTI_EXECUTE_TOOL`, `COMPOSIO_WAIT_FOR_CONNECTIONS`, `COMPOSIO_REMOTE_WORKBENCH` so agents discover tools on demand without blowing up context.
  - **Direct Tools Preset (`SESSION_PRESET_DIRECT_TOOLS`):** Loads a fixed set of app tools into `session.tools()` without meta tools.
  - **Execution (`session.execute()` / `session.execute_meta()`):** Returns `{ data, error, logId, resultType ("completed" | "failed") }`. Check `resultType`, not `error`. Supports human-in-the-loop approvals via `ToolInputRequiredError` (`inputRequests` + `requestState`).
- **Direct Execution (Legacy):** `composio.tools.execute("GMAIL_GET_PROFILE", user_id=..., connected_account_id=..., version=..., arguments={...})`.
- **Connected Accounts Lifecycle:** `list()`, `get()` (credentials masked to 4 chars + `...`), `disable()`/`enable()`, `revoke()`, `complete_auth(user_id, session_uri)`, `delete()`. Multi-account requires `allow_multiple=True`. (`refresh()` is deprecated.)
- **MCP Integration:**
  - Create session with `mcp=True` → read `session.mcp.url` and `session.mcp.headers` (`x-api-key` / `x-user-api-key`, plus `x-org-id` / `x-project-id` if consumer-scoped).
  - Headers are only attached if `session.mcp.url` matches the API origin (`ComposioMCPDestinationError` otherwise).
  - Use `experimental.noElicitationSupportFallback` (`"deny"` | `"allow"`) for MCP clients without elicitation support.

---

## 8. Composio Triggers & Webhooks

- **Realtime vs. Polling:**
  - **Realtime (provider push):** Slack, Asana, Notion, Outlook, Gmail, Google Calendar.
  - **Polling (2-min default):** Google Drive, Google Sheets, OneDrive.
- **Trigger Creation:**
  ```python
  trigger_type = composio.triggers.get_type("GITHUB_COMMIT_EVENT")
  trigger = composio.triggers.create(
      slug="GITHUB_COMMIT_EVENT",
      user_id="user_123",
      trigger_config={"owner": "org", "repo": "repo"}
  )
  ```
- **Local Dev:** `composio dev triggers listen --forward "http://localhost:8000/webhooks/composio"` (sends signed production-shaped payloads).
- **V3 Webhook Payload Envelope:**
  ```json
  {
    "id": "msg_...",
    "type": "composio.trigger.message",
    "metadata": {
      "log_id": "...",
      "trigger_slug": "GITHUB_COMMIT_EVENT",
      "trigger_id": "ti_...",
      "connected_account_id": "ca_...",
      "auth_config_id": "ac_...",
      "user_id": "user_123"
    },
    "data": {},
    "timestamp": "2026-11-29T09:00:00Z"
  }
  ```
- **Signature Verification & Replay Protection:**
  - Headers: `webhook-id`, `webhook-timestamp` (Unix seconds), `webhook-signature` (`v1,<base64>`).
  - Signing string: `${webhook_id}.${webhook_timestamp}.${rawBody}`.
  - Verify with `composio.triggers.verifyWebhook()` / `composio.triggers.parse({ verifySecret })` or manual HMAC-SHA256 (Base64) + **300-second** replay window (`maxBodyBytes`: 10 MiB in TS).
- **Custom OAuth Webhook Ingress (`webhook_ingress`):**
  - Ingress URL: `https://backend.composio.dev/api/v3.1/webhook_ingress/{toolkit_slug}/{we_xxx}/trigger_event` (managed via `composio.webhooks.endpoints`).
  - Composio validates provider signatures (Slack HMAC-SHA256, Google-signed tokens for Gmail, Ed25519/shared tokens) and rejects unsigned/replayed requests with `400`.

---

## 9. Toolkits & Examples (`composio.dev/toolkits` & `docs.composio.dev/examples`)

- **Scale:** `2,012` toolkits on `composio.dev/toolkits` (**88** Instant toolkits); `1,841` documented on `docs.composio.dev/toolkits`.
- **Auth Schemes:** `Oauth2`, `S2s Oauth2` (Outlook, MS Teams), `Basic` (Gong), API Key / Bearer, `Managed auth`.
- **Top Toolkits:** Gmail (61 tools, 2 triggers), Google Calendar, Google Drive, Outlook, Twitter, Google Sheets, Supabase, Notion, Slack, Airtable, Google Docs, HubSpot, Codeinterpreter, Gong, Asana, Ashby, Pipedrive, Linear, GitHub, Microsoft Teams, Firecrawl *(Instant)*, Salesforce, Tavily *(Instant)*, Jira, Exa *(Instant)*.
- **12 Featured Examples & Providers:**
  - Slack workspace bot (Pi + Composio), White-labelled daily standup bot, GitHub PR sandbox reviewer, iMessage local toolkit (`eve`), Existing harness integration, Cloudflare Workers (`OpenAIResponsesProvider` / Mastra), TypeSafe (`Jev` + `confirm=True`), Python MCP research agent (CrewAI/LangChain with `SESSION_PRESET_DIRECT_TOOLS` + `mcp=True`), CSV sandbox analysis, Multi-account Gmail, Hybrid local+Composio tools, and Gmail arrival trigger (`GMAIL_NEW_GMAIL_MESSAGE` + `OpenAIAgentsProvider`).
  - **Supported Providers:** Anthropic, OpenAI, Vercel AI SDK, Google, TypeSafe, Cloudflare Workers AI, OpenAI Agents SDK, Claude Agent SDK, Google ADK, LangChain, LangGraph, CrewAI, LlamaIndex, Mastra, Pi, Eve, AutoGen. *(TS SDK is ESM-only, Node `>= 22.22.3`.)*

---

# Part III — SIDDHI Integration Mapping & Actionable Gaps

1. **Unified Connect (`siddhi-ai/api/lib/connect.js`):**
   - Keep all Zernio, Composio, and Google OAuth flows routed through `connect.js` (`/api/connect/catalog|state|start|verify|revoke|credentials`).
   - **Zernio (`siddhi-ai/api/lib/zernio.js`):** Already sends `welcome=true`, `brandName`, `welcomeTheme`, and supports `headless=true`. To remove `zernio.com` from the connect wrapper URL itself, configure a custom connect domain (`connect.kalki...` → `cname.zerniocdn.com`).
   - **Composio (`siddhi-ai/api/lib/composio.js`):** To white-label the Connect Link, configure **Project Settings → White Labeling** in Composio Dashboard. To replace `"Composio"` on Google/Slack/GitHub consent screens, register custom OAuth apps and pass their `ac_xxx` IDs into `auth_configs`.
2. **Webhook Receivers (Tap-Law Safe):**
   - **Zernio:** Expose a public HTTPS endpoint (e.g. via nginx → `siddhi-api` or n8n) that verifies `X-Zernio-Signature` (HMAC-SHA256 hex over raw body), deduplicates on `id` / `X-Zernio-Event-Id`, returns `200` within `5s`, and **stages** incoming actions/alerts without auto-sending or auto-spending.
   - **Composio:** Expose a webhook receiver verifying `webhook-id` + `webhook-timestamp` + `webhook-signature` (`v1,<base64>`, 300s replay window), and if using custom OAuth apps, point provider webhooks to Composio's `webhook_ingress/{toolkit_slug}/{we_xxx}/trigger_event`.
3. **MCP Usage:**
   - Both Zernio (`https://mcp.zernio.com/mcp`) and Composio (`session.mcp.url`) can be consumed as MCP servers, but any outbound write/publish/send/spend tool call in SIDDHI must continue staging through `/internal/stage` per the Tap Law.
