# SIDDHI · CONNECT — platforms, providers, one button, and how Claude does it

**Date:** 18 Nov 2026 · **Author:** SIDDHI build pass
**Owner:** Nikhil Singh · **Tap Law:** connecting is an auth grant, not an action — but SIDDHI never connects on the owner's behalf; it only opens the provider's consent page.
**Host note:** this VM (loop42 / Proxmox raw disk, 6 GB RAM) sits near the RAM floor. Swap is permanently full; available ≈ 0.9–1 GB. Any new service is materially riskier than the docs assume — decide with that in mind.

---

## 1. Executive answer

**What runs behind our “Connect” button today:** two commercial brokers (Zernio for channels, Composio for work apps), one native OAuth client (Google Workspace), and one already-live WhatsApp line (WAHA, owned by the revenue engine). Nothing else. There is no third provider, and no prebuilt “Composio UI” inside SIDDHI either.

**What I built during this pass:** one server-driven registry (`/api/connect/catalog`) that merges all of them into a single contract — `stage ∈ {setup, ready, live, expired, error}` — and a single front-end state machine (`connectUnified`). Every tile on the screen now renders from the server, and **one button handles all 144 platforms**; the same button is used by Zernio, Composio, Google and WAHA tiles, and by the chat action card.

**How Claude does it:** a directory of connector cards with **Connect to Claude** → OAuth or headers → tool permissions per tool (**Always allow / Needs approval / Blocked**). The "Connect" itself is never a widget — it is the host's connection manager. The *interactive widgets* (MCP Apps) are a separate surface that can render a **Connect** in-chat when the connector is missing tools (`ui/open-link`). The SIDDHI in-chat path does exactly this: `connectUnified()` from the chat action card.

---

## 2. What SIDDHI uses today, honestly

### 2.1 Zernio — “channels” (the social/messaging side)

Docs read for this pass: `docs.zernio.com/guides/connecting-accounts` and `docs.zernio.com/multi-tenant` (18 Nov 2026).

Docs: `docs.zernio.com/guides/connecting-accounts` · `multi-tenanth`

| Group | Platforms | Connect mode |
|---|---|---|
| Social Posting | X, Instagram, Facebook, LinkedIn, TikTok, YouTube, Pinterest, Threads, Google Business, Reddit (guide), Bluesky (app password), Snap (blocked upstream) | OAuth ⚡ |
| Messaging | WhatsApp, RCS, iMessage, Telegram (access code), Discord, Slack, LINE, WeChat | OAuth / code / guide |
| Telephony | Phone numbers, Voice, SMS | guide |
| Advertising | Meta, Google, LinkedIn, TikTok, Pinterest, X, OpenAI, Reddit, Microsoft ads | OAuth |
| Blogs & Commerce | Shopify (myshopify domain), WordPress (OAuth **or** app password), Wix, Webflow | OAuth / guide |
| CRM & Payments | HubSpot, Stripe | OAuth |
| Analytics | GA4 | OAuth |
| Email & Calendar | Google Workspace, Microsoft 365, IMAP (hosted link) | OAuth / guide |

**Key mechanics, from the docs, that now drive our code:**

- **Profile model.** One Zernio profile = one workspace, keyed by `externalId`. Ours is `externalId: 'siddhi-owner'`, created idempotently via `POST /v1/profiles`; on `409 profile_external_id_conflict` it reuses `details.existingProfileId`. This replaced "find the default profile", which was not stable across multi-tenant creates.
- **OAuth start.** `GET /v1/connect/{platform}?profileId=…&redirect_url=…&welcome=true&brandName=SIDDHI` — returns `{authUrl}` (and `state`). `welcome=true` shows the **white-labelled Connect window** ("SIDDHI wants to connect to your Instagram") instead of a raw Zernio param page.
- **Scope narrowing.** Platforms that support reduced areas receive `scopes=posting,analytics,comments,messaging` instead of "everything Zernio supports". Bluesky, Telegram, Discord, Snapchat, WhatsApp reject scopes, so they get none. **Google and Microsoft require scopes** (`email,calendar,files,contacts`) — we now always send them.
- **Secondary selection.** Facebook (Page), LinkedIn (org), Pinterest (board), Google Business (location), Snapchat (profile), Instagram-via-Facebook-Login (Page) run a second picker. **Standard mode = Zernio hosts the picker, then redirects back. So one button still works end-to-end** — no headless plumbing needed and none was built.
- **Callback contract.** `?connected=…&profileId=&accountId=&username=` on success; `?error=…&error_message=&is_user_fixable=&error_reason=` on failure. We decode both in `/api/connect/callback`.
- **Callback URL.** Currently `origin/app/?connect=done`. Note: the Quick Tunnel hostname changes at each reboot; `GOOGLE_REDIRECT_URI` in `.env` points at the *previous* tunnel — see §8.2.
- **Billing gate.** If `funded`/`PAYMENT_REQUIRED`, Zernio returns **402** with `dashboard_url`. Our unified start returns `kind:'billing'` with that URL; SIDDHI never charges, never adds cards.
- **Account health.** `GET /v1/accounts/health` returns per-account `needsReconnect` + issues. We surface those as `stage: 'expired'` in the catalog — our UI shows "Reconnect", exactly like Claude's row state.
- **Webhooks.** Zernio `account.connected` / `account.disconnected` events exist; our `sidhi-ai` nginx does not expose an inbound webhook endpoint for Zernio yet, so we **poll `/api/connect/verify`** (2 s × 90) instead. This is deliberate — hooks would need a signature check scope that isn't authorized.
- **Disconnect.** `DELETE /v1/accounts/{accountId}` with a 1-hour grace period. Our `/api/connect/revoke` implements it (no auto-grace; the owner sees the modal).

**Server registry source:** `api/lib/connect.js` + `api/lib/zernio.js`. Icons/blurbs were rewritten clean — the old files contained mangled emoji (`dY"…`) which rendered as mojibake.

### 2.2 Composio — “work apps” (the SaaS side)

Docs: `docs.composio.dev/docs/authentication/white-labeling-authentication` · `auth-configuration/custom-auth-configs`

| Mechanism | What it is | Where we are |
|---|---|---|
| **Session link** | `POST /v3.1/tool_router/session` → `POST …/session/{id}/link` with `toolkit` → `{redirect_url}` | **Implemented** (`composio.connectLink`) — used by our `/api/connect/start`. |
| **Connect Link** (hosted) | Composio-hosted page (`connect.composio.dev`) — the user sees "wants to connect to your account" | Live; **default Composio branding**. |
| **White-label** | Project Settings → White Labeling: App Title + square JPEG/PNG logo, Seed colours, fonts, corner radius, Welcome/Form/Success/Error previews. Changes apply to every Connect Link for all toolkits. | **Not configured** — see §6 checklist. |
| **Own OAuth apps / custom auth configs** | Registering your OAuth app to show your name/consent screen. Redirect URI must be exactly `https://backend.composio.dev/api/v3/toolkits/auth/callback`. | Not configured; not required for function, only for identity. |
| **Callback** | `callback_url` (our `/app/?connect=done`) gets `status=success|failed`, `connected_account_id`. Not proof — server-side verify. | Handled (`explainCallback`). |
| **Verification** | `connected_accounts` filtered by `user_id`, `auth_config_id`, `toolkit_slugs`, `statuses=ACTIVE`, `is_disabled=false` | **Partial** — we filter `status==ACTIVE` + toolkit only; auth_config/user binding not stored (no sign-in session in SIDDHI, single owner). |

**In-chat (session-managed) Connect links.** Composio *also* returns a `session.mcp.url` and `mcpHeaders` that can be handed to any MCP client directly — i.e. Paperclip agents can get `mcp+https://…` as a Composio-hosted connector and *its* Connect Links appear inside tool calls when a toolkit isn't authorised yet. Our `/api/composio/session` exists (`createSession`) but the Paperclip agent catalog uses **our** bridge, not Composio's MCP. Two options, never both — see §7.4.

**102 toolkits** are returned live by `GET /v3.1/toolkits?limit=100` (top 20: gmail, composio, github, googlecalendar, notion, googlesheets, slack, supabase, outlook, perplexityai, twitter, googledrive, googledocs, hubspot, linear, airtable, serpapi, jira, firecrawl, tavily).

### 2.3 Google Workspace — native OAuth

Our own OAuth client in `api/lib/google.js`: `SCOPES_READ` (Gmail read, Calendar, Drive, profile). `authUrl` → Google consent → `/api/google/callback`. **Currently on the previous (dead) tunnel hostname** — see §8.2.

### 2.4 WhatsApp — WAHA (revenue-engine owned)

Already connected (Lead Engine owns it). In our catalog it is shown as `waha:whatsapp`, `stage: 'live'`, non-revocable from SIDDHI. Correct.

### 2.5 Not connectable per-se (for completeness)

- **Authentik** (SSO) — not a user-facing connect.
- **OmniRoute** — routes models, not a connect.
- **n8n** — workflow engine; its own web UI.
- **Listmonk, Redis, PostgREST, Glassbox, Steel** — internal, not connect-surfaces.
- **Paperclip** — orchestrator (separate workstream).

---

## 3. How Claude does it (the pattern we mirrored)

This is the anatomy of a Claude connector, from the public docs (support.claude.com · claude.com/docs):

```
Customize → Connectors → Discover
      │
      ▼
┌────────────────────────────┐
│ Anthropic Directory card    │  Verified/Community label · use-cases · capabilities · Interactive badge
└────────────────────────────┘
      │ click card
      ▼
┌────────────────────────────┐
│ Connector detail page       │  icon · name · what it can do · read/write/destructive · availability
│ [Connect to Claude]         │
└────────────────────────────┘
      │ click
      ▼
   OAuth consent (or API key / sign-in screen)
      │
      ▼
"Connected" — per-tool permissions page
   Always allow / Needs approval / Blocked   ← Claude's Ask-first
```

Then each conversation shows a **+** → Connectors menu with per-conversation toggles, and a **Tool access** mode (**Auto** default, **On demand** for >10). Org admins set **Tool permissions** per category (read-only tools vs write/delete tools) — the same read/write/destructive classifier we use on the siddhi bridge (`readOnlyHint`/`destructiveHint`).

### 3.1 Custom (unlisted) connectors — the exact dialog

**Customize → Connectors → Add → Custom → Web**:

1. **Name**
2. **MCP server URL** — e.g. `https://sid.example.com/mcp`
3. Claude **auto-detects authentication** and marks it *Detected*. You choose: **Sign in now / Sign in when needed / No sign in**.
4. **OAuth client** (unless No sign in): *Use Claude's published identity (recommended)* · *Register automatically (DCR)* · *Use your own OAuth client* (callback URL must be `https://claude.ai/api/mcp/auth_callback`).
5. **Request headers** — up to 4 fixed headers (beta). If “Authorization”: enter the value **with** the scheme (e.g. `Bearer token`).
6. **Add** → same connect flow as a directory connector.

After adding, per-**tool** permissions live on the same page (**Tool permissions** grouped into read-only vs write/delete).

### 3.2 Verified vs Community; and the Interactive badge

- Directory connectors are **Verified** or **Community** (not a security audit, just review tier).
- **Interactive** = the connector renders in-conversation UI (Asana, Box, Canva, Figma, Slack, Amplitude, Clay, Hex +). Inside the chat they run in a **sandboxed iframe with JSON-RPC** messaging.
- **Custom connectors can’t be “Interactive”** unless they’re MCP Apps themselves.

### 3.3 Reconnect path

If access is later revoked upstream, the directory page shows **Reconnect**. Same idea as our `expired` stage.

---

## 4. Claude widgets — how the Connect button is put in an iframe

Claude has two distinct things. A **Connector** is a tool named `type: mcp_toolset` in the Messages API (`mcp_servers` + `mcp_toolset` with `enabled` and optional `defer_loading`). A **widget** is an **MCP App**: an `App` running inside a sandboxed iframe talking to the host by `PostMessageTransport`.

### 4.1 The 6 objects you must supply

```
tools/list  :  <tool> … _meta: { ui: { resourceUri: "ui://myapp/card" } }
resources/read :
  contents: [{ uri: "ui://myapp/card", mimeType: "text/html;profile=mcp-app",
               text: "<!DOCTYPE html> …", _meta: { ui: { csp: { resourceDomains: [ "https://unpkg.com" ] } } } }]
```

SDK-side that’s `registerAppTool()` + `registerAppResource()` from `@modelcontextprotocol/ext-apps`.

### 4.2 How the in-frame client talks to the host

```js
const app = new App({ name: "…", version: "1.0.0" });

app.ontoolinput  = ({ arguments: args }) => …      // pushed by host
app.ontoolresult = show;                          // host pushes the tool result
app.onhostcontextchanged = ctx => …               // theme / locale / …

await app.connect();                               // handshake
await app.openLink({ url });                       // open an external URL (used for Connect flows)
await app.sendMessage({ role: "user", content: [{ type: "text", text: "…" }] });  // ui/message
await app.callServerTool({ name, arguments });     // invoke a tool through the host
await app.updateModelContext(…);                   // keep Claude's view in sync
await app.requestDisplayMode({ mode });            // inline → side panel → fullscreen
```

`app.openLink` returns `{ isError: true }` when the host/user denies the open — a Connect widget must check that and show a copyable URL fallback.

### 4.3 How a “Connect” button appears in-chat

In the spec, the connection happens **before** the tool can run — it’s not a tool at all:

```
Claude needs Slack →
  the connector already exists for this account
    │ no? → the host shows “Connect to Claude” page (§3) — separate from the chat
    ▼
  tool call executes → widget renders result
```

So a click-through is done with `ui/open-link` from **inside an MCP App**. Concretely the sequence we mirror:

1. User asks "send this to Instagram", tile appears `[Connect Instagram]`.
2. Click → app calls `app.openLink({ url: "https://zernio.com/connect/welcome?ticket=…" })`.
3. Host opens it in the system browser (never in the iframe).
4. User completes OAuth on the provider, lands on `/app/?connect=done`.
5. Widget re-queries `/api/connect/verify` (or host passes `onhostcontextchanged`) and shows ● connected.

The SIDDHI chat-tab "Connect Instagram" action-card buttons go through the *same* `connectUnified()` path, so the chat and the connect screen behave identically.

### 4.4 Why we did NOT build an MCP App widget

- Only verified/community directory listings get side panel & embedded-site surfaces; our connector is first-party.
- An MCP App needs a `ui://` resource + CSP declared to serve scripts; the browser surface would duplicate what the app screen already does.
- The important outcome — "one tap opens managed OAuth" — is the same click in every host; the iframe adds nothing functional here. (If wanted later, the exact wiring is in §7.5.)

---

## 5. What changed during this pass (files, endpoints, behaviour)

| File | Change |
|---|---|
| `api/lib/connect.js` (new) | One registry: channels + Composio apps + Google + WAHA; `catalog/providers/state/start/verify/revoke/credentials/explainCallback`; per-platform mode (`oauth / credentials / code / shop-domain / choice / guide / installed`); Zernio scope narrowing; white-label `welcome=true`; profile `externalId: siddhi-owner`; health-based `expired` |
| `api/lib/zernio.js` | `resolveProfile()`, `telegramCode()`, `telegramStatus()`, `welcome=true` brand screen, `scopes` pass-through, deterministic profile, deterministic Connect key lookup |
| `api/lib/connect.js` | Composio `live` via `status==ACTIVE` + toolkit marker; `INITIALIZING`/`EXPIRED` shown but not "live" |
| `api/lib/agent.js` | staged approved actions that replay locally execute via loopback (`127.0.0.1:PORT`) instead of always going through Zernio — `/internal/stage` path (see below) |
| `api/server.js` | `/api/connect/catalog`, `/api/connect/state`, `/api/connect/callback`, `/api/connect/start`, `/api/connect/verify`, `/api/connect/revoke`, `/api/connect/credentials`; `/internal/stage` (HOOK_TOKEN guard, fails closed) |
| `www/app/index.html` | **One** button everywhere: `connectUnified(key)`; registry-driven tile grid (clean emoji, no more mojibake); `expired` state surfaces; chat action card uses the same path; `?connect=done` callback decoded and toasted |
| `www/app/index.html` | Removed ~60 lines of legacy duplicated Connect code |
| Verified | 144 items in catalog; 42 Zernio tiles render live; 3 live connections (`waha:whatsapp`, `google:workspace`, `composio:googledrive`); zero console errors; modal opens → “Open authorize window” → provider screen |

### 5.1 New endpoints

```
GET  /api/connect/catalog            → groups[], totals {items, channels, apps, live, ready, expired}
GET  /api/connect/state              → providers + connected[]
GET  /api/connect/callback?query=…   → decode provider callback → {ok, message, …}
POST /api/connect/start              → {key, opts?} → { kind, url | code | fields | … }
POST /api/connect/verify             → poll target: live/expired/ready
POST /api/connect/revoke             → {key, accountId}
POST /api/connect/credentials        → {key:'zernio:bluesky'|…, values:{…}}
POST /internal/stage                 → {method, path, body} → staged Tap-Law row
```

### 5.2 Visual machine (one word per screen)

```
ready ─ Connect ─▶ authorize window → provider consent → ?connect=done
      │                                   │
      │                      provider-specific secondary picker (Page/org/board)
      ▼                                   ▼
      expired ◀───────────── health check                          live
```

---

## 6. White-label checklist for the owner (15 min, no code)

**Composio** — `dashboard.composio.dev → Project Settings → White Labeling`
- Branding → Logo (square 256×256–1024×1024) + App Title “SIDDHI CONNECT”
- Styling → Seed colours (SURF `#0F0F12` / ACCENT `#FFD1A3` / TEXT `#FFFFFF`), fonts: display + body, corner radius 12, border 1
- Note: contrast enforced — Save is disabled until every element passes.
- (Optional later: custom OAuth apps per toolkit for own-name consent screens. Redirect URI must be exactly `https://backend.composio.dev/api/v3/toolkits/auth/callback`.)

**Zernio** — `GET /v1/connect/welcome-screen` (PUT) with your logo once — every future OAuth window shows “SIDDHI” automatically (we already pass `welcome=true&brandName=SIDDHI`).

**Google OAuth** — set a permanent domain (see §8.2) and add it to the Google Cloud console authorized redirect URIs before you try Workspace connect again.

---

## 7. Suggested decisions (not done — needs owner)

1. **Pick one of Zernio/Composio for CRM** — HubSpot exists in *both*. Recommendation: keep **Composio for CRM** (one line through it), keep **Zernio for messaging/publishing** since that’s where its DMs/inbox live.
2. **Telegram** — currently `LateScheduleBot`; the 15-minute code is shown in the modal. Want a permanent bot instead? Need the Bot token in `.env`.
3. **Zernio billing** — free tier is 2 accounts; X / Twitter needs a card on Zernio's side. If the owner wants X, the 402 popup will show that link; SIDDHI can’t fund it.
4. **Composio sessions for Paperclip agents** — decide whether Paperclip agents should get:
   - **A** — our bridge only (Tap-Law `staged_id`, zero writes executed), or
   - **B** — our bridge **plus** Composio MCP (`session.mcp.url`) so agents can *read* Composio toolkits freely. Recommend B for reads, A for everything else.
5. **Expired Gmail connection in Composio** — `gmail · EXPIRED` shows in the app. If it’s stale it should be revoked; it's the owner's to revoke (`/api/connect/revoke` with `accountId`).
6. **`INITIALIZING` Gmail** — my verification started a link flow that left an `INITIALIZING` attempt on the Composio side; harmless, auto-times-out, left untouched out of respect for the Tap Law.
7. **`?connect=done` for all providers** — Google uses `/api/google/callback` (its own page); Zernio + Composio use `/app/?connect=done`. Fine as-is; your call if you want one uniform callback.
8. **In-app "expired" badges** — show reconnect button (currently toast + modal). Want a proper reconnect button for expired accounts? One-line change.
9. **`expired` trigger** — add `sidhi` watchdog job that checks `/api/connect/state` hourly and auto-badges.
10. **Scope for `/api/connect/*` in Tap Law** — connecting is *permitted* without tap (it opens a browser), but **initiating Git push / posting / publishing always stages** as today.

## 8. Hard limits found

### 8.1 Provider constraints (not our bug)
- Snapchat — Zernio blocked upstream (403 `PLATFORM_BETA_RESTRICTED`).
- Reddit — upstream blocked third-party apps (works only for Reddit Ads).
- X / Twitter — requires card regardless of account.
- Telegram — code flow only; no direct-in-channel connect.

### 8.2 Tunnel fragility
`siddhi-ai-tunnel` recreates its hostname on every boot; Google’s `GOOGLE_REDIRECT_URI` in `/opt/siddhi-ai/.env` is now stale → **Google Workspace connect will fail**. Similarly `?redirect_url` for Zernio passes live-origin, so Zernio/Composio flows are fine *now*, but will break the same way on the next nginx restart cycle if you point anything more at the tunnel. The right fix is a stable domain + HTTPS (nginx + certbot), not more fixes in app code.

### 8.3 Verification gap
We don’t yet enforce `auth_config_id` on Composio reconnects because no second config exists in the project yet. Fine for one-tenant; required the day you white-label with your own OAuth apps.

---

## 9. Verified, live

```
h Ready — verified 18 Nov 2026
   API health         : ok, version 0.8.0
   siddhi-api         : container healthy, 200
   catalog            : 144 items · 42 channels · 100 apps · 3 live · 0 console errors
   app loads          : "SIDDHI — Your AI Team", zero console errors
   connect screen     : renders 42 registry tiles with clean icons + per-platform mode
   Instagram click    : modal "Authorize instagram" → "Open authorize window" → provider consent
   live connections   : waha:whatsapp · google:workspace · composio:googledrive
```

**The one-line takeaway:** the connect surface is now *one button over every back end*, grounded in provider documentation, served from a single server registry — and it shows live state honestly instead of faking green.
