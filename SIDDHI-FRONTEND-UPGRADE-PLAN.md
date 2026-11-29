# SIDDHI v5 — Industry-Grade Frontend Architecture & Upgrade Plan

> **Created:** 2026-11-29  
> **Target App:** [www/app/index.html](file:///d:/siddhi/siddhi-ai/www/app/index.html) (served at `/app/`)  
> **Reference Inspected:** GoHighLevel (`frontend_(1).mp4`, 8m23s full walkthrough)  
> **Design Philosophy:** Keep SIDDHI's existing dark OLED/glass CSS identity (`--bg:#000`, `--acc:#a78bfa`, `obsidian` teal, `ember` amber, `Fraunces` + `Inter` + `JetBrains Mono`, `#auroraCanvas`, `msgSpring`, `.actioncard` Tap Law) while elevating it to a **mobile-first, desktop-class responsive OS** with industry-grade widgets, micro-interactions, and zero-friction workflows.

---

## 1. Core Architectural Shift: Mobile-First Phone → Responsive Multi-Pane OS

Currently, [www/app/index.html](file:///d:/siddhi/siddhi-ai/www/app/index.html#L28-L30) locks `.phone` to `max-width: 560px` centered on black. To deliver an industry-grade experience on both **mobile** and **desktop** without breaking the mobile-first feel:

### 1.1 Responsive Breakpoints & Shell Layout
| Viewport | Shell Structure | Navigation Pattern | Context / Secondary Panels |
| :--- | :--- | :--- | :--- |
| **`< 768px` (Mobile-First)** | Full-bleed single column (`100dvh`), safe-area insets (`env(safe-area-inset-*)`) | **Sticky Bottom Bar** (5 core tabs: Home/Roster, Chat/AI, Dashboard, Inbox, More/Apps) + **Swipe-up / Slide-over Drawer** for full module list | Right Context Dock & Filters open as **bottom sheets** (`75vh`–`90vh` with drag handle) |
| **`768px – 1199px` (Tablet)** | 2-pane layout: **Collapsed Icon Rail (`64px`)** + **Main Canvas (`1fr`)** | Icon rail with hover tooltips + top `⌘K` search pill | Context Dock opens as a **slide-over right drawer (`360px`)** |
| **`>= 1200px` (Desktop)** | 3-pane layout: **Collapsible Left Sidebar (`64px` ↔ `240px`)** + **Main Canvas (`1fr`)** + **Optional Right Context Dock (`320px–380px`)** | Full sidebar with Workspace Switcher, `⌘K` Search, `+` Quick Create, grouped modules, and bottom Settings/Theme | Persistent Right Rail in Chat/Onboarding (Wallet/Checklist) and Inbox (Contact/Tasks/Logs) |

### 1.2 Upgrading Current CSS Style (Same DNA, More Premium)
Preserve all 3 theme definitions (`:root` Violet `#a78bfa`, `html[data-theme="obsidian"]` Teal `#2dd4bf`, `html[data-theme="ember"]` Amber `#fb8c1d`) and layer in premium elevation, glassmorphism, and motion tokens:

```css
:root {
  /* Existing SIDDHI tokens preserved */
  --bg:#000; --card:#1a1b1e; --card2:#26262b; --card3:#1f2023;
  --line:rgba(255,255,255,.09); --ink:#ececf0; --dim:#9b9ba3; --dim2:#6e6e78;
  --acc:#a78bfa; --acc2:#c4b5fd; --ok:#21c063; --warn:#facc15; --bad:#f87171; --link:#60a5fa;

  /* New Premium Surface & Motion Tokens */
  --glass: rgba(26, 27, 30, 0.72);
  --glass-border: rgba(255, 255, 255, 0.11);
  --glass-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  --shadow-card: 0 8px 32px rgba(0, 0, 0, 0.45);
  --shadow-glow: 0 0 28px rgba(167, 139, 250, 0.16);
  --ease-spring: cubic-bezier(0.2, 1.35, 0.3, 1);
  --ease-smooth: cubic-bezier(0.22, 1, 0.36, 1);
  --radius-card: 18px;
  --radius-pill: 999px;
}
```

---

## 2. Animations, Effects & Micro-Interactions Spec

Every interaction should feel tactile, fast, and alive—without hurting CPU/GPU on mobile or triggering layout thrash:

| Effect / Animation | Where Used | Implementation Detail |
| :--- | :--- | :--- |
| **Skeleton Shimmer** | Dashboard widgets, Contacts table, App Marketplace, Inbox list | CSS linear-gradient sweep (`#1a1b1e` → `#26262b` → `#1a1b1e`, `1.4s infinite`) matching exact card/row geometry before API hydration. |
| **Spring Message & Card Entry** | Chat bubbles, `.actioncard`, Toast, Bottom Sheets | Reuse/extend `@keyframes msgSpring` (`translateY(18px) scale(.93)` → `scale(1.015)` → `none`, `0.45s var(--ease-spring)`). |
| **Live Provisioning Ticker** | AI Onboarding / Bulk Sync / Import Jobs | Animated count-up (`0 → N assets added`), sequential green check-in (`stagger 90ms`), and glowing `--acc` progress bar. |
| **Confetti Micro-Burst** | First channel connected, Onboarding complete, Tap-Law campaign launch | Lightweight `<canvas>` particle burst (auto-cleans after `2.2s`; skipped if `prefers-reduced-motion: reduce`). |
| **Segmented Tab Pill Glide** | Top sub-tabs (`Conversations / Manual Actions / Snippets`, `Day / Week / Month`) | Sliding active background pill using `transform: translateX(...)` + `width` transition (`220ms var(--ease-smooth)`). |
| **Aurora + Agent Live Pulse** | `#auroraCanvas` in Chat + `.cbox.agent-live` | Keep existing ambient aurora and amber/accent pulse when an agent is actively streaming or executing a tool. |
| **Tap-Feedback & Hover Lift** | `.row`, `.hero`, `.acbtn`, KPI cards | `transform: scale(0.97)` on `:active`; `border-color: rgba(167,139,250,.35)` + `translateY(-1px)` on desktop `:hover`. |
| **Modal / Spotlight Blur** | `⌘K` Search, Asset Drawer, Connect Modals | `backdrop-filter: blur(18px) saturate(140%)`, `background: rgba(0,0,0,0.68)`, scale `0.96 → 1` entry. |

---

## 3. Global Shell Components (Desktop & Mobile)

### 3.1 Left Navigation Rail & Workspace Switcher
- **Top Block:**
  - **Workspace Switcher Pill:** Shows active workspace (`KALKI INTELLIGENCE`) + role badge; clicking opens dropdown to switch workspaces or jump to **Agency / Fleet View** (`scr-ops`).
  - **Search Trigger (`⌘K` / `/`):** Opens Global Command Palette.
  - **Quick Create (`+`):** Opens 1-tap menu: *New Chat*, *New Contact*, *New Post (Staged)*, *New Workflow*, *New Task*.
- **Primary Modules (Grouped):**
  - *Core:* **Home / Roster** (`scr-home`), **Ask SIDDHI** (`scr-chat`), **Dashboard** (`scr-dashboard` *NEW*), **Inbox** (`scr-inbox` *UPGRADED*).
  - *Growth & CRM:* **Contacts & CRM** (`scr-crm` *NEW*), **Calendars** (`scr-calendars` *NEW*), **Marketing & Social** (`scr-zernio` *UPGRADED*), **Automation & Skills** (`scr-skills` *UPGRADED*).
  - *Channels & OS:* **SIDDHI Connect** (`scr-apps` *UPGRADED*), **Agents & Bots** (`scr-bot` / `scr-groups`), **Reputation** (`scr-reputation` *NEW*), **Ops & Vitals** (`scr-ops`), **Settings** (`scr-settings` *UPGRADED*).
- **Collapse Toggle:** `«` button on desktop smoothly transitions rail between `240px` (labels + badges) and `64px` (icons + tooltips).

### 3.2 Global `⌘K` Spotlight Search Modal
- **Trigger:** `Cmd/Ctrl + K` on desktop, or tapping `.searchpill` on mobile.
- **UI & Controls:**
  - Input bar with **Voice Mic button** (reuses SIDDHI's existing voice/STT hook), **Clear**, and **Ask AI** pill (hands query directly to `scr-chat`).
  - **Filter Chips:** `All`, `Pages`, `Contacts`, `Conversations`, `Tasks`, `Campaigns`, `Workflows`, `Connected Apps`.
  - **Grouped Results:** Each row shows icon, title, breadcrumb (`SETTINGS > INTEGRATIONS`), and `Open ↗` action.
  - **Keyboard Footer (Desktop):** `↑↓ Navigate` · `Tab Switch tab` · `↵ Open` · `ESC Dismiss`.

### 3.3 Floating Onboarding / Assistant Bubble (Optional Dismissible)
- Bottom-right pill (`Welcome, Nikhil`) that expands into a compact card showing **Quick-Win Checklist** (e.g., *Connect 1st Social Account*, *Stage 1st Post*, *Verify Webhook*, *Test Tap-Law Approval*) and live VPS/Fleet health badge.

---

## 4. Screen-by-Screen & Widget Blueprint

### Screen 1: `scr-dashboard` (NEW — Industry-Grade Widget Grid)
**Top Bar:**
- **Dashboard Selector Dropdown:** Switch between `Executive Overview`, `Lead Engine & Sales`, `Social & Content`, `Ops & Fleet` (or custom cloned views).
- **Action Controls:** `+ New Dashboard` (3-card modal: *Blank*, *From Template*, *Clone Existing* with RBAC permissions), `Quick Filters` toggle, **Date Range Picker** (`Today`, `Last 7d`, `Last 30d`, `Custom`), and **Edit Layout** toggle (drag/reorder/hide widgets saved to `localStorage` / user prefs).

**Widgets (Responsive 1-col mobile → 2-col tablet → 3-col desktop):**
1. **Opportunity Status & Pipeline Value** — KPI totals + mini status breakdown (`New`, `Qualified`, `Proposal`, `Won`).
2. **Conversion Rate Donut Gauge** — Animated SVG circular ring (`0% → X%`) with target delta pill (`+4.2% vs last 30d`).
3. **Pipeline Funnel & Stages Distribution** — Horizontal funnel bars showing stage value (`₹`), **Cumulative %**, and **Next-Step Conversion %** on hover/tap.
4. **Tap-Law Approval Queue (Manual Actions Widget)** — Replaces generic "Manual Actions" with SIDDHI's signature **Pending Taps**: counts for `Pending Sends (Email/WA)`, `Staged Posts`, `Staged Ads`, plus 1-click `Review & Tap →` button.
5. **Tasks & Follow-Ups** — Filterable list (`Pending / Completed / Overdue`) with red overdue pills, assignee avatar, and 1-tap complete.
6. **Channel & Ad Health Cards** — Live status cards for **Zernio Social**, **Meta Ads / Google Ads**, **Email Health** (delivered, bounced, open rate), and **Google Business Profile** (views, calls, direction clicks). Shows actionable `Connection expired. Reconnect →` banner calling `connectUnified(key)` directly when disconnected.
7. **Sales Efficiency Card** — 3-stat strip: `Average Sale Duration`, `Total Sale Value`, `Sales Velocity`.

---

### Screen 2: `scr-chat` & `scr-home` (UPGRADED — Interactive AI Onboarding & Quick-Wins)
Keep the existing `#auroraCanvas`, `msgSpring`, `.pchip` persona selector, `.skill-row`, and `.cbox`, and add **interactive structured cards** inside the chat flow:
1. **Interactive Option Cards:** Tappable radio/card choices inside AI responses (with `Other → inline input` reveal) and multi-select pill chips (`1–3`, `4–9`, `10–49`, `50+`).
2. **Live Asset Provisioning Card:** Shows real-time progress bar, animated asset counter, and expandable **"See everything we configured →"** modal (accordion by category with `Ready` green pills).
3. **Quick-Win Stepper Card (`1 of 3`):** Inline mini-form inside chat (e.g., *Add First Contact*, *Pick Default Channel*, *Set Daily Cap*) with `Next` / `Skip` / `Submit` and `Thinking...` → `Working on it...` states.
4. **Tap-Law `.actioncard` Upgrade:** Add **Preview Payload**, **Edit Before Tap**, **Approve & Execute**, and **Reject** buttons with clear risk badges (`send`, `publish`, `spend`).

---

### Screen 3: `scr-inbox` (UPGRADED — Unified Conversations + Context Dock)
Unifies WhatsApp (WAHA), Email, Instagram/Facebook DMs (Zernio), and Agent Threads into one 3-pane workspace:
- **Top Tabs:** `Conversations`, `Pending Taps (Manual Actions)`, `Snippets`, `Trigger Links`, `SLA Analytics`, `Settings`.
- **Left Pane (Thread List):** Tabs (`Unread`, `All`, `Recent`, `Starred`), bulk `Select all`, channel badge icon (🟢 WA, 📸 IG, ✉️ Email, 🤖 Agent), unread dot, and preview.
- **Center Pane (Thread):** Message history + unified composer (channel selector, **AI Draft Reply** button, **Insert Snippet `/`**, **Stage for Tap** vs **Send**).
- **Right Pane (Context Icon Dock):** Vertical icon strip (`Activity`, `Contact Profile`, `Opportunities`, `Tasks`, `Notes`, `Appointments`, `Payments`, `Agent Logs`). Clicking any icon slides open that panel (bottom sheet on mobile, `320px` dock on desktop) without leaving the conversation!
- **Snippets Sub-Tab:** Searchable quick-reply templates organized by folder (`Hinglish WA`, `Formal Cold Email`, `Support`).

---

### Screen 4: `scr-crm` (NEW — Contacts, Smart Lists, Bulk Actions & Pipelines)
- **Top Tabs:** `Smart Lists`, `Bulk Actions`, `Custom Fields`, `Tasks`, `Companies`, `Pipelines`.
- **Smart Lists Table (Mobile: Card List / Desktop: Sticky-Header Data Table):**
  - Filter builder, Sort, Column Customizer, Search, and `Unsaved changes` indicator.
  - Row actions: 1-tap `WhatsApp`, `Draft Email`, `Add to Campaign`, `View Profile`.
  - Top CTAs: `+ Add Contact`, `Import CSV`, `AI Campaign` (stages via Tap Law).
- **Bulk Actions Tab:** Live progress table (`Action label`, `Operation`, `Status`, `Created`, `Completed`, `Stats`).
- **Custom Fields Tab:** Filter pills (`All`, `Contact`, `Opportunity`, `Company`) + folder grouping + copyable merge tags (`{{contact.company}}`).

---

### Screen 5: `scr-zernio` → Upgraded `Marketing & Social Planner`
Keep **all** connects routed through `connectUnified(key)` in [connect.js](file:///d:/siddhi/siddhi-ai/api/lib/connect.js):
- **Top Tabs:** `Social Planner`, `Email Campaigns`, `Snippets`, `Trigger Links`, `Ad Manager`, `Analytics`.
- **Social Planner:**
  - **One-Tap Connect Grid:** Clean cards for `Facebook`, `Instagram`, `LinkedIn`, `TikTok`, `YouTube`, `Pinterest`, `Threads`, `Bluesky`, `Google Business`, `WhatsApp` showing live status dot (`live` / `ready` / `expired` / `setup`) + `+ Connect` / `Manage` button.
  - **Smart Instagram Connect Modal:** When connecting Instagram, present the 2-option picker (`Instagram with Facebook` → `loginMethod=facebook_login` vs `Direct Instagram Integration` → default) before calling `connectUnified('instagram', { loginMethod })`.
  - **4-Card Feature Strip:** `Bulk Schedule CSV` (with dry-run preview), `Evergreen Queue`, `Recurring Post`, `RSS Auto-Feed` — all staging drafts into the **Tap-Law Queue** before publishing.
- **Email Campaigns Tab:**
  - Engagement funnel bar (`Delivered → Opened → Clicked → Replied`), 4 KPI cards with delta badges (`Email Delivered`, `Bounced`, `Unsubscribed`, `Spam Complaints`), multi-line trend chart, and Top Performing Emails table.

---

### Screen 6: `scr-calendars` (NEW — Scheduling & Appointments)
- **Top Tabs:** `Calendar View`, `Appointment List`, `Calendar Settings`.
- **Controls:** `Today`, `< >` date stepper, `Day / Week / Month` view switcher, `Meetings / Services / Social Posts` layer filter, `Manage View` right drawer (filter by user/calendar/group), and `+ New Appointment`.
- **Mobile Behavior:** Automatically defaults to `Day View` or `Agenda List` on `< 768px` for clean touch scrolling.

---

### Screen 7: `scr-apps` → Upgraded `App Marketplace & Connectors`
Combine **SIDDHI Connect** (Zernio 57+ platforms & Composio 2,012+ toolkits) into an industry-grade App Directory:
- **Top Tabs:** `All Apps`, `Connected`, `Workflows / Automations`, `MCP Servers`, `Webhooks`.
- **Left Filter Facets (Drawer on Mobile):** `Categories`, `Auth Type` (`OAuth2`, `Instant`, `API Key`, `Guide`), `Provider` (`Zernio`, `Composio`, `Native`).
- **App Cards:** Icon, title, short blurb, category pill, `Free / Instant` badge, and single **Unified Connect** button (`connectUnified(key)`).
- **Webhooks Sub-Tab:** Displays Zernio (`X-Zernio-Signature`) and Composio (`webhook-signature`) endpoint status, recent delivery logs, and `Test Webhook` button.

---

### Screen 8: `scr-reputation` & `scr-settings` (NEW / UPGRADED)
- **Reputation (`scr-reputation`):**
  - Tabs: `Overview` (`My Stats`, `Competitor Analysis`), `Review Requests`, `Reviews` (with **AI Draft Reply** → Tap-Law approve), `GBP Optimization`.
- **Settings (`scr-settings`):**
  - Grouped Left Sub-Nav:
    - *My Business:* `Business Profile` (logo upload, address, timezone), `Brand & White-Label` (Theme: Midnight/Obsidian/Ember + Zernio `welcomeTheme` & Composio branding preview), `Billing & Credits` (VPS/API caps, X pass-through guard), `Users & Roles`, `Pipelines`.
    - *Channels & Infra:* `Calendars`, `Email Services`, `Phone & WAHA`, `Domains & URL Redirects` (custom connect domain CNAME status), `External Tracking & Webhooks`, `Integrations`, `Tags`, `Audit & Heal Logs` (`/internal/heal`).

---

## 5. End-to-End Click & API Wiring Matrix

| UI Action / Button | Frontend Handler | Backend Endpoint / Rule |
| :--- | :--- | :--- |
| Click `+ Connect` on any platform/app | `connectUnified(key, opts)` | `POST /api/connect/start` → poll `GET /api/connect/verify` ([connect.js](file:///d:/siddhi/siddhi-ai/api/lib/connect.js)) |
| Click `Instagram + Connect` | Open 2-choice modal → `connectUnified('instagram', { loginMethod })` | Routes via `zernio.js` `loginMethod` param |
| Click `Approve & Execute` on `.actioncard` / Manual Actions | `approveStagedAction(id)` | Executes staged payload from `/internal/stage` (Tap Law enforced) |
| Dashboard KPIs & Funnel Widgets | `loadDashboardWidgets(range)` | Aggregates `lead-engine` stats, `zernio` analytics/accounts, `/api/connect/state`, and `siddhi_heal_log` |
| `⌘K` Global Search | `openSpotlight()` + debounced query | Searches local screen/route index + `/api/crm/search` + `/api/connect/catalog` |
| Inbox Reply / Send | `stageOrSendReply(threadId, channel)` | Stages outbound WAHA/Email/Zernio DM via `/internal/stage` (or sends on explicit tap) |
| Social Planner `Schedule` / `CSV Bulk` | `stageSocialPost(payload)` | Validates platform constraints → stages draft (`POST /v1/posts` only after owner tap) |
| Settings → `Heal & Vitals` | `loadHealLogs()` | `GET /internal/heal` + `GET /api/ops/pulse` |

---

## 6. Phased Implementation Plan (Safe for 4→6 GB VPS & `verify_gates.sh`)

> **Constraint:** All UI enhancements live in static frontend assets (`siddhi-ai/www/app/`), consuming existing `siddhi-api` (:3012) endpoints + lightweight new JSON routes. **Zero new Docker containers** are added, preserving the `1.1 GB` RAM floor.

### Phase 1 (P0) — Responsive Shell, Design Tokens, `⌘K` & Dashboard
1. Upgrade [www/app/index.html](file:///d:/siddhi/siddhi-ai/www/app/index.html) CSS layout from `.phone`-only (`560px`) to **Mobile-First + Responsive 3-Pane Desktop Shell** (bottom nav `<768px`, collapsible rail `>=768px`, optional right dock `>=1200px`).
2. Add glass/elevation/shimmer CSS tokens and `⌘K` Global Spotlight Search modal.
3. Build `scr-dashboard` with **Skeleton Shimmers**, **Opportunity/Pipeline Funnel**, **Donut Conversion Gauge**, **Tap-Law Manual Actions Queue**, **Channel Health Cards** (with 1-tap `Reconnect`), and **Dashboard Cloner / Layout Editor**.

### Phase 2 (P1) — Unified Inbox, CRM Smart Lists & Social Planner Upgrade
1. Upgrade `scr-inbox` with Inbox tabs (`Unread/All/Recent/Starred`), Snippets, SLA Analytics, and the slide-over **Right Context Dock** (Activity, Contact, Tasks, Notes, Agent Logs).
2. Build `scr-crm` (`Smart Lists`, `Bulk Actions`, `Custom Fields`, `Pipelines`) wired to `lead-engine` / Postgres tables.
3. Upgrade `scr-zernio` into the full **Marketing & Social Planner** (Instagram 2-path connect modal, 4-card scheduler strip, Email Campaign stats/charts, Tap-Law staging).

### Phase 3 (P2) — Interactive Onboarding, Calendars, Marketplace & Settings
1. Add interactive **Onboarding Option Cards**, **Live Provisioning Progress Card**, **Asset Accordion Modal**, and **Confetti Burst** inside `scr-chat`.
2. Build `scr-calendars` (`Day/Week/Month` + `Appointments` list) and `scr-reputation` (Reviews + AI Draft Reply → Tap Law).
3. Upgrade `scr-apps` into the searchable **App Marketplace** (Zernio + Composio + Webhooks tab) and expand `scr-settings` (Business Profile, Custom Connect Domain status, Brand/Theme preview, Audit/Heal Logs).
4. Split `www/app/index.html` cleanly into modular `www/app/css/` + `www/app/js/` files if desired (zero build step required, instant `scp` deploy + `verify_gates.sh` check).
