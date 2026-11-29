> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI · Siddhi Bot — Master App Spec (v1)
*15 Nov 2026 · Rebuild of the Grok Bot product under KALKI's brand. Inputs: 4 verified specs + 16 captures @ D:\zeal_social\dgdgdgds. Deep files: grokbot-spec-a/b/c/d.md.*

## 0. What this is
Pixel-verified design + function map for the "Grok Bot"-class agentic-colleague app, branded **SIDDHI · Siddhi Bot by KALKI Intelligence**. Build target: installable PWA at `siddhi.kalki-intelligence.in` (Phase 0 — marketing + app shell), same-src upgrade path to native later (Android first — captures are Android calibrations).

## 1. Canonical tokens (pixel-verified via captures; do not re-invent)
Page bg `#151515` · sheet bg `#1F1F1F` · card/pill/popover `#2B2C2E` (keyline ≈ white 8-16%) · bot bubble `#202020` · user bubble / toggle-ON green `#009B59` · action fill `#106ED0` · unread dot `#0773D6` · link blue `#3D7BE0` · end-call red `#E54B4D` · destructive text salmon `#EA9A9A` · star `#FF9800` · body-dim `#939393` · hairline white ≤6-8%. Geometry: hero avatars 88pt · S-avatars 44pt · grid btn 46pt · search pill 48pt · rows 60-72pt · buttons 40/44/52/64 · hit targets ≥44pt · radii 12/16/22/full · status bar reserved 65px @720px scale.

**ICU rule:** any brief/text-inferred value gets overridden by sampled pixels, always.

## 2. Architecture blueprint (backend, sized honestly)

```
PUBLIC (siddhi.kalki-intelligence.in)
  nginx vhost (host) ──► 127.0.0.1:8080 (siddhi-ai web)          [BUILT]
    /              → static PWA (marketing: hero, Siddhis, pricing, Ghost-Mode)   ✓ deploying
    /app/          → Grok-Bot-faithful app shell (this spec)                     ✓ v0.1 live
    /api/*         → siddhi-api :3100 → siddhi-pg :5432 (isolated, no shared creds)
    /internal/*    → basic-auth founder-only operations (nodes, leads, restart)
BACKEND DISCIPLINE: siddhi-watch cron */2min · cgroup caps (web 64m / api 110m / pg 160m) ·
floor 1.1 GB · nightly pg_dump + off-box weekly · /internal/status 2-min cadence ·            [BUILT THIS PASS]
```
Bot-runtime roadmap (honest): v1 route-command via internal deterministic skills (score/reviews/festival/upi/inbox/audit) **streamed client-side only** — no LLM spend, no fabricated intelligence. Phase 2 wires siddhi-n8n (isolated) + owner tap gating for every external action (Tap Law). Phase 3: official WhatsApp CoEx only.

## 3. Navigation graph (authoritative)
```
Home (grid-of-heroes)
 ├─ tiles: Siddhi (orchestrator) / KALKI (founder-mode bot)  →  Bot Detail
 ├─ threads list (avatar stack, unread dots, dates)          →  Thread
 ├─ grid-icon bottom-left → Apps grid (Phase 2)              →  App Index
 ├─ Search pill  → fuzzy match on bots+threads+apps+actions
 └─ ＋ top-right → New thread / New bot (Phase 2: hire flow)
Thread
 ├─ header: bot avatar + name + "···" overflow               →  Bot Detail (clean)
 ├─ back chevron                                              →  Home
 ├─ bottom “+” → attach popover (Choose File / Take Photo / Photo or Video)
 ├─ mic button → Voice modal (Voice/Speed/Language)           →  Voice session
 ├─ hold-to-talk waveform → dictation capture                  →  stream to bot
 └─ long-press bubble → context menu (Copy ID / Teach as Routine / Delete)
Bot Detail (sheet, X or shared-back)
 ├─ back/close → caller · ··· → Copy ID · Delete Bot (salmon)
 ├─ [Edit] → Edit Bot sheet: Name / Appearance(Avatar) / Voice(Ursa/1.25x/Hindi) / Done
 ├─ Library · Computer (Idle) · Add to Slack
 ├─ Configure bot → Routines (N on) · Permissions (Auto-review/0 rules)
 └─ Notifications toggle (ON green)
Account (X or outside tap)
 ├─ Boss row → plan/manage billing                           →  Manage Subscription (Usage 94%)
 ├─ Usage 94% · Vault · Connect apps
 └─ Bot section: Permissions · Set Time Zone Automatically (orphans toggle OFF) · Bot Computer · Manage devices · Import Memory
Connect apps (X)
 ├─ chips (All/Android/Password Managers/Productivity)
 ├─ For You (reason `Because you use Gmail`) · Featured plugins
 ├─ app detail sheet (X · ··· · accounts · Writes N · Always allow ⌄ · Show N tools · Connected)
 └─ search pill (full-width, anchored bottom)                  →  Assistant-style omnibox (Phase 2)
```
Back-stack rules: sheets dismiss via X/tap-outside; push (home→thread→detail) caps at 3; deeplinks `siddhi://{bot}/{thread|detail}`; voice call modal excluded from back-stack (collapses to in-thread banner).

## 4. Component inventory (sizes locked)
Circles 36/40/44/48/56/64/84 · Pills 99-radius · Cards r16/18 · Bubbles r22 one- corner-flat · Toggles 52×32 m≈1.5px · Dots 2/4/6 · Hero tiles 88pt orbs + star badge (#FF9800 ★★ top-right for favorited bot).

## 5. Reuse vs change
- **Keep 1:1:** frosted dark theme, sheet/push grammar, pills/chips/toggles/cards, thread list, home heroes, settings cards, Connect apps marketplace layout, attach popover, hold-to-talk.
- **Rename:** KALKI → SIDDHI for the orchestrator-facing bot name UNLESS founder-mode (we keep two heroes: SIDDHI + KALKI; KALKI is the founder's own agent channel in-app, Samyama becomes the orchestration layer behind SAMYAMA/CHIEF-OF-STAFF copy).
- **Replace:** Grok/xAI branding; Voice list (Castor/Ursa/Star/Voyager names kept as voice presets — neutral, unlikely collateral); legal links (Grok Bot Terms → Siddhi Bot Terms; privacy/tos rewritten for KALKI).
- **Localize:** INR everywhere; GST framing; Hinglish greeting microcopy; Hindi/English/Hinglish strings with Hindi defaults for founder-facing flows; UPI patterns (collect flows Phase 2+).
- **Control:** no xAI assets, no external logos copied into bundle; Google/Gmail icons via Simple-Icons CC0 monochrome (allowed reuse).

## 6. Behavior map (element-level contract) 
(from spec-a/b/c; summarized) Payloads and routes:
| Element | Function | API |
|---|---|---|
| Composer submit | Slash-route into skills (score/reviews/festival/upi/inbox/audit/status) | POST /api/command |
| Pulse panel | Live waitlist/jobs/node counts | GET /api/pulse |
| Thread open | Slug → history + bot meta (name/role/lane) | client-side roster + /api/jobs for activity |
| Approval card | "Approve / Skip / Routine" — writes a jobs row tap flag | POST /api/command + tap flagage via /internal/request_restart or Phase 2 /api/jobs/{id}/tap |
| Attach popover | Choose File/Take Photo/Photo or Video — files land in siddhi_leads.notes or a jobs attachment | POST /api/waitlist (multipart in Phase 2; now text field) |
| Voice mic | hold-to-talk → if MediaRecorder present → base64 blob → Phase 2 ASR; presently UI-intent only | (Phase 2) |
| Settings toggle | persists siddhi_user_prefs (Phase 2; now localStorage) | — |
| Usage row | renders current LLM quota from siddhi-watch (if enabled) | GET /internal/status (founder-only) |
| Connect apps | catalog UI served as static roster; connecting = placeholder deep-link until BSP onboarding (Coexistence) complete | Phase 2 real link |

## 7. Build order & acceptance criteria
**P0 (done this pass):** app shell v0.1 (chat + team + routines scaffolds, live pulse chip, PWA, tokens) · marketing PWA (index.html v0.2.1) · host vhost siddhi.kalki-intelligence.in · watchdog + /internal/status · isolated pg (no shared creds).
**P1 (next build):** thread view as primary default (home→thread) · bot-detail sheet · settings cards (Function-level, no persistence — seed from siddhi_user_prefs) · attach popover · voice modal shell · ⌘K omnibox · SPA fetch failures-e2e toast system (Indian "couldn't connect — try again" in EN/HI).
**P2 (Phase 2 of plan):** siddhi-n8n inside compose; audits runnable from app queue→ owner tap → delivery; WhatsApp CoEx onboarding; INR billing.
**Acceptance gates (each release):** Lighthouse PWA installable ≥90; zero-console errors at idle; every screen ≤400ms first paint on 4G; hold-to-talk ≥48pt; 0 external calls except same-origin /api and fonts(optional); no xAI/Grok strings; Tap Law invariants (all outbound actions require tap flag == 1).

## 8. Honest deltas vs the real Grok Bot product
SIDDHI ships with **no** remote per-tenant bot computers, **no** on-device LLM, **no** push-to-WhatsApp bridging to personal phones automatically. Real Grok Bot has infra IBMs we do not (yet) have. What SIDDHI delivers at parity: the messaging UX, the bot roster metaphor, the approval/product surfaces, the plug-ins marketplace UI, voice chrome, settings taxonomy, and the glanceable home. Function-real v1: audit/review/festival/upi/inbox/intent flows under Tap Law with **zero** LLM spend. Anything beyond that is labeled in-app as intent-only ("tap to run") with jobs recorded via /api/command.

## 9. File map
`www/app/index.html` (shell) · `www/index.html` (marketing) · `www/manifest.json` `sw.js` icons · `api/server.js` (commands/pulse/leads/internal) · `watchdog/siddhi-watch.sh` · `grokbot-spec-a/b/c/d.md` (per-screen depth) · `SIDDHI-COMPARATIVE-REPORT.md` (next: competitor teardown synthesis) · `SIDDHI-BUILD-PLAN.md` (rollup & gates).

## 10. Next concrete passes
1. Merge A/B/C corrections verbatim (in flight) · 2. Rewrite `www/app/index.html` to this spec (1:1 shell + thread-first) · 3. Standalone `apps/` SPA path with index routes so PWA installs the shell directly · 4. Wire ⌘K omnibox (24 commands) · 5. End-to-end smoke: waitlist POST → jobs row → /internal shows it · 6. Host vhost + certbot when DNS points · 7. Owner POC with founding-20 waitlist.
