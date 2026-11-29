> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# Home & Navigation — Grok Bot exact spec
**Sources:** 16 screenshots `D:\zeal_social\dgdgdgds\*.jpeg` (720×1600 Android render, @2x ≈ 360×800 logical) + textual brief. **Rebuild target:** iOS — “SIDDHI · Siddhi Bot”. **Units:** pt @390×844 (iPhone 14/15). **Legend:** `[S]`=sampled pixel, `[B]`=brief, `[I]`=inferred (confirm in build).
Captures are Android builds of the iOS app — use as calibration, not contract. Home/chat/splash bg is `#151515` (not pure black). Unread dots captured on **suniyo** + **Nobita**; brief said Nobita+RAAMU — capture wins; semantic = unread.

## Contents
1. Capture index · Geometry calibration · Design tokens (colors / chrome / type)
2. Screen A — Home list (ASCII, element + coordinate tables, copy deck, group stack, state matrix, gestures, tap map)
3. Screen B — Splash (behavior, states, skip logic)
4. Navigation map — complete (edges table, voice call layout, back‑stack, deep links, sheet ID map)
5. Screen anatomies — Thread · Bot detail/Edit · Account/Settings · Connect apps/App detail/Your plugins
6. Component inventory (with sizes)
7. Function map — per entry point
8. Rebrand — copy deck · assets · reuse‑vs‑change for SIDDHI · acceptance checklist
9. Discrepancies / open items

## Capture index (what each image proves)
| File | Proves |
|---|---|
| `14.04.58` | KALKI thread w/ **active voice‑call banner** — avatar + orange progress + gear + mic + red end‑call; status bar shows green call dot |
| `14.04.58 (1)` | **Voice call modal** — KALKI “Calling…”; rows `Voice Castor ⌃ · Speed 1x ⌃ · Language Hindi ⌃`; mic Ø48 · white gear Ø56 · red end Ø64 |
| `14.04.59` | Thread, **attach popover open** — `Choose File` · `Take Photo` · `Photo or Video`; composer tail: mic + red waveform |
| `14.04.59 (1)` | **Gmail app detail** sheet — X · ··· · 88 icon · `Gmail` 28SB · Accounts rows (`default`, `kalki intelligence unofficial`, `Add account`) · `Writes 25` + `Always allow ⌄` · `Show 25 tools` · footnote · `Connected` capsule bottom |
| `14.05.00` | **Google Drive** sheet mid‑connect — `Connecting` capsule + spinner, body empty |
| `14.05.00 (1)` | Same sheet, `···` → **Disconnect popover** (salmon trash row) |
| `14.05.00 (2)` | **Connect apps** sheet — X · `Connect apps` · `12 connected` capsule; chips `All/Android/Password Managers/Productivity`; `For You ›` (ActiveCampaign/AgentMail/Ando/Basecamp, sub `Because you use Gmail`, `Connect` pills); `Featured plugins ›` (Gmail `2 accounts` Connected · Drive Connect · Calendar Connected · Notion); bottom pill `Search across apps and skills` |
| `14.05.01` | **Your plugins** push — section `Installed`; `vps‑manager Error` · `n8n Error` · Mainframe `Authorize` blue pill · Gmail/Hostinger/Vercel/Calendar/postiz/Sheets Connected (`N connectors · M skills`); bottom `Search plugins` |
| `14.05.02` | **Settings** sheet lower half — `Set Time Zone Automatically` toggle OFF · Appearance `System` · Language `System` · Haptics `On` · `Data sharing` · links card (Help Center / Privacy / Terms / **Grok Bot Terms** ↗) · plan footnote |
| `14.05.02 (1)` | **Edit Bot** — back · title `Edit Bot` · white `Done` pill; hero + pencil badge; Name field `Siddhi`; `Appearance → Avatar ›`; Voice Calls `Ursa / 1.25x / Hindi` |
| `14.05.03` | **Siddhi bot detail** + ··· popover (`Copy ID` white · `Delete Bot` salmon) |
| `14.05.04` | **Account sheet** — X; Boss (`nikhilsingh0000888@gmail.com`) · `Usage 94%` · `Manage Subscription` · `Vault` · `Connect apps` · `Bot` section (`Permissions — Auto‑review on · 0 rules`, toggle OFF, `Asia/Kolkata`, …) |
| `14.05.04 (1)` | Bot detail clean state (no popover) |
| `14.05.05` | **Siddhi thread** — composer `Ask Siddhi`; green waveform voice btn; user bubble `Hi`; embedded billing‑screenshot image (r16 inline); header chip `Siddhi` |
| `14.05.05 (1)` | **Screen A — home list** (this spec’s primary target) |
| `14.05.05 (2)` | **Screen B — splash** (black, single white orb, 14:02) |

## Geometry calibration (sampled, 720×1600px → ×0.542 ≈ pt)
S‑avatar band y 94–161 (Ø≈68px→~37pt; brief says 44 — use 44pt) · hero avatar y 229–385 (Ø≈156px→~85pt; brief 88 — use 88pt) · grid btn y 1461–1546 (Ø≈85px→46pt) · search pill y 1477–1551 (h≈74px→40pt; use 48pt) · home indicator white bar bottom, 134×5pt [B] · unread dot Ø≈9pt [B,S] · status bar content to y≈65px [S] · sheet top corners r≈18pt.

## Design tokens
### Colors
| Token | Value | Src |
|---|---|---|
| page bg | `#151515` | [S] home/chat/splash |
| sheet/modal bg | `#1F1F1F` | [S] bot/app detail, edit bot |
| sheet backdrop (dim) | `#0E0E0E` + black 40% | [S] account sheet top |
| card / grouped list | `#2B2C2E` | [S] settings cards, pills, fields |
| composer / search | `#252628` fill → field `#2B2C2E` | [S] |
| popover / context menu | `#2B2C2E` + 1px `#3A3A3C` | [S] Copy ID/Disconnect/attach |
| bot bubble | `#202020` (r22, borderless) | [S] |
| user bubble | `#009B59` white text r22 right | [S] |
| action blue | `#106ED0` fill; unread dot core `#0773D6` | [S] |
| link blue | `#3D7BE0` [I] | [S,I] |
| destructive fill (end call) | `#E54B4D` | [S] |
| destructive text (Delete/Disconnect) | `#EA9A9A` salmon | [S] |
| accent green (toggle ON, voice) | `#009B59` | [S] |
| favorite star badge | `#FF9800` + white ★ | [S] |
| plugin `Error` tag | `#F26D6D` | [I,S] |
| text primary | `#FFFFFF` | [S] |
| text.bodyDim | `#939393` | [S] |
| text.date | `#4C4C4C` core → `#55555A` | [S] |
| text.sectionLabel / footnote | `#717174` / `#5B5B5F` | [I,S] |
| hairline sep / strong border | white 8% `#2F2F31` / white 12–16% `#3A3A3C` | [S] |
| icon‑button fill | `#2B2C2E` | [S] |
| toggle OFF track / knob | `#29292B` / `#0F0F0F` | [S] |
| skeleton | `#1E1E20`→`#262628` shimmer | [I] |
### Chrome constants
Status bar h **54pt**; content top after status bar **y=54**. Sheet corner r **18**; popover r **22**; sheet scrim **black 40%**; bottom‑chrome gradient `transparent → #151515` over last **120pt**; home indicator bottom **9pt**.
**Radii:** 12 (Name field) · 16 (grouped cards) · 18 (sheet top corners) · 22 (bubbles, popovers) · 99/full (pills, circles). **Gutter:** 16. **Shadows:** popovers `0 12 32 rgba(0,0,0,.5)` [I]; sheets none (border edge) [S]. **Motion:** sheet spring (0.36s, damping 0.85) · popover scale .92→1 + fade 160ms · splash fade 250ms · unread dot pop 120ms · tap highlight = white 6% overlay.
**Type (SF Pro; Inter fallback):** display 28/34 SB (`Siddhi`,`KALKI`,`Gmail`,`Edit Bot` heroes) · title 17/22 SB (nav titles, row names) · body 17/24 R · pill 15/20 SB · sub 15/20 R (emails/subs) · foot 13/18 R (dates, section labels, footnotes) · mono 13 (timestamps). Weights 400/600 only; display tracking −0.2.
**Section labels** (sentence‑case, dim, e.g. `Accounts`, `Configure bot`, `Bot`, `Installed`) sit 24pt above their card, 13pt `#717174`.
**Status bar:** time left (17 SB); right BT/Wi‑Fi/handset/signal/battery (battery red fill ≤13% + `13%` label); green dot Ø8 top‑right during active call [S]. **Home indicator:** white `134×5`, r2.5, bottom 9, over all screens.

## Screen A — Home list
```
┌───────────────────────────────┐
│ 14:02      ᛒ  ᯤ  ✆  ▂▅█ 13% 🔋│  status 54pt
│ (S)                       ( + )│  top bar 56pt
│      ( ◎ )        ( ◉★ )      │  heroes Ø88, y≈120–300
│      Siddhi        KALKI      │  names 17, y≈+96
│ (◉◎+3) Kalki-Seo   Yesterday  │  row h72 ×8
│    stack  KALKI, 18:28 IST…   │  unread dot Ø9 right
│ ( )  Mitsi          Yesterday │
│ ( )  Giaan          Yesterday │
│ ( )  Bramha         Yesterday │
│ ( )  suniyo ●       Friday    │
│ ( )  Nobita ●       Friday    │
│ ( )  RAAMU          Thursday  │
│ ( )  Koval (clipped) Tuesday  │
│ [⊞]  [ ⌕  Search             ]│  grid Ø44 · pill h48
│ ──────── home indicator ─────── │  bottom 9pt
└───────────────────────────────┘
```
**Element table**
| # | Element | Geometry | Style | Copy | Behavior |
|---|---|---|---|---|---|
| A1 | Status bar | full‑w, 54pt | transparent, white glyphs | `14:02` | — |
| A2 | Avatar “S” (account) | Ø44, x16, y64 | teal‑green `#004C3F`, ring 1px `#3A3A3C`, glyph `#EEF` “S” 21pt | S | tap → Account sheet |
| A3 | `+` New | Ø48, right16, y62 | `#2B2C2E` + 1px border, white `+` 22pt | + | tap → New action sheet |
| A4 | Hero tile L | Ø88, cx 97, top y=124 | Siddhi hexagon/atom logo disc (gold hex `#CFBE6E` on teal atom orbit, dark disc) | Siddhi | tap → Siddhi bot detail |
| A5 | Hero tile R | Ø88, cx 292, top y=124 | KALKI deity art disc (blue, embers) | KALKI | tap → KALKI bot detail |
| A6 | Star badge (fav) | Ø26, at A5 4:30 edge → center (323, 199) | `#FF9800` circle, white ★ 14pt, 2px `#151515` ring | — | tap → toggle favorite |
| A7 | Tile name | centered under tiles, y+56 | 17 R white | `Siddhi` / `KALKI` | — |
| A8 | Thread row | h72, gutter 16 | no separators | — | tap → Thread |
| A9 | Row avatar | Ø44 x16 cy | circle art; Kalki‑Seo = 3× Ø36 stack −12pt overlap + `+3` 17 SB `#8A8A8E` at x≈+52 | — | tap → thread |
| A10 | Row name | x76, baseline y+26 | 17 SB `#FFF` | Kalki‑Seo · Mitsi · Giaan · Bramha · suniyo · Nobita · RAAMU · Koval | — |
| A11 | Row date | right16, same baseline | 13 R `#55555A` | Yesterday / Friday / Thursday / Tuesday | — |
| A12 | Row preview | x76, baseline y+48 | 15 R `#939393`, 1 line ellipsis | verbatim below | — |
| A13 | Sent‑prefix glyph | inline 14pt before `Messaged` lines | outline paper‑plane `#939393` | `✈ Messaged KALKI: …` | system glyph |
| A14 | Unread dot | Ø9, right16, preview baseline | `#0E6FD0` | — | suniyo, Nobita [S]; open → read |
| A15 | Grid (all‑apps) | Ø44, left16, bottom26 | `#2E2F31` fill, 1px border; glyph 2×2 squircles + `+` white | — | tap → All‑apps grid [I] |
| A16 | Search pill | h48, x76→W−16, bottom26 | `#2B2C2E`, 1px border, r99; magnifier 20 `#8A8A8E`, placeholder `Search` 17 `#8A8A8E` | `Search` | tap → Search overlay |
| A17 | Home indicator | 134×5, bottom9 | white 90% | — | swipe up → Home |
**Absolute coordinates (pt @390×844)**
| El | x | y | w×h |
|---|---|---|---|
| status bar | 0 | 0 | 390×54 |
| A2 S‑avatar | 16 | 62 | 44×44 |
| A3 + | 326 | 60 | 48×48 |
| A4 hero L | cx 97 | 124 | Ø88 |
| A5 hero R | cx 292 | 124 | Ø88 |
| A6 star badge | cx 323 | cy 199 | Ø26 |
| A7 names | y 220–240, centered per tile | 390×24 |
| rows 1..N | 16 | 264 + n·72 | 358×72 |
| A15 grid btn | 16 | y 752 | 44×44 |
| A16 search pill | x 76 | y 750 | 298×48 |
| home indicator | cx 128..262 | y 823 | 134×5 |

**Row copy verbatim** — Kalki‑Seo `KALKI, 18:28 IST: Founder decision. Full fre…` · Mitsi `Ha, still Mitsi, keeping the quota rules on tr…` · Giaan `I've drafted the two niche pages KALKI ap…` · Bramha `I've logged the gap list (GAP‑01) in row 32…` · suniyo `I've updated the Zealer case‑study draft…` · Nobita `✈ Messaged KALKI: Done: the title fix is…` · RAAMU `✈ Messaged KALKI: Filed as the official ac…` · Koval — clipped, `Tuesday`.
**Group stack order** (back→front): KALKI deity (top‑left) · Bramha deity (top‑right) · suniyo/Nobita art (bottom‑left) · `+3` label right of cluster. Cluster width ≈76pt; row avatar zone reserved 76pt only for group rows.
**State matrix**
| State | Render |
|---|---|
| Filled (as captured) | heroes + rows; floating A15/A16 over scroll content; dots on unread |
| Empty | heroes stay; center: SF `bubble.left.and.bubble.right` 48pt `#55555A` · `No threads yet` 17 SB · `Start one with Siddhi — tap +.` 15 dim · white/primary pill `New thread` h40 |
| Loading | heroes render instantly; 6 skeleton rows (Ø44 circle + bars w180/260 h14 r7), opacity .6↔1 1.2s loop |
| Error | inline card under heroes: `Couldn’t load threads` 15 SB + `Retry` blue text button; cached rows remain; rows never blank after first success |
| Offline | rows dim 40%; banner `Offline — showing cached`; composer disabled inside threads |
**Gestures:** scroll (heroes+rows together; top bar pinned w/ scroll‑edge fade) · pull‑to‑refresh [I] · swipe‑left row → `Mute`/`Archive` [I] · long‑press row → popover (`Mute`, `Mark read`, `Delete`) [I] · tap hero name/date = no‑op · sheet drag‑down dismiss.
**Navigation map (tap → dest):** A2→Account sheet · A3→New action sheet (`New thread` / `New bot`) · A4→Siddhi bot detail · A5→KALKI bot detail · A15→All‑apps grid · A16→Search overlay (live filter; `Cancel` top‑right) · row→Thread · ★ badge→favorite toggle · open unread row→mark read.

## Screen B — Splash
Behavior: cold launch only. Fullscreen `#151515`; single white Siddhi orb Ø≈54pt (sampled 98px/720) optically centered (x½, y½); status bar (14:02, 13% battery) and home indicator render normally; **no wordmark text, tagline, buttons, spinner, or progress**. Duration ≤1.2s incl. 250ms cross‑fade into Home (Home renders beneath — no layout jump, no white flash). Skip logic: any tap/key input ≥300ms dismisses instantly; warm resume/background→foreground never shows splash; auth in progress shows splash until token resolves ≤3s, then Home or sign‑in. SIDDHI: same pattern; orb = white Siddhi hexagon/atom mark; bg `#151515`.
States: cold+authed → splash→Home ≤1.2s · cold+no‑auth → splash→Sign‑in · cold+auth‑error → splash→Home (cached) + banner · warm → none · force‑quit relaunch → splash. Reduced‑motion: cross‑fade removed, orb hidden after 200ms. No analytics event; no preload wait >1.2s ever (content loads lazily beneath).

## Navigation map — complete
Root = **Home**. **Threads** = chat screens (Siddhi/KALKI/groups). **Channels** = multi‑participant group threads (the `+3` Kalki‑Seo row) — no dedicated Channels index exists in captures; model `participants>2` thread [I; needs sign‑off]. **Voice call** = fullscreen modal. **Settings** = Account sheet. **Connect apps** = plugins sheets. Edges:
| From → To | Trigger | Presentation |
|---|---|---|
| Home → Thread | row tap | push; `‹` → Home |
| Home → New action sheet | A3 | action sheet (bottom): `New thread` · `New bot` [I] |
| New sheet → Thread / Bot wizard | pick | push |
| Home → Account (Settings) | A2 | sheet ↓; `X` closes |
| Account → Connect apps | `Connect apps` row (`Search plugins`) | sheet |
| Connect apps → App detail (Gmail/Drive/Calendar/…) | app row | sheet; `X` closes; `···` → `Disconnect` popover |
| Connect apps → Featured plugins | `Featured plugins ›` | same sheet, scrolled [I] |
| Account/Connect apps → Your plugins (Installed) | plugins row | push; `‹ Your plugins`; rows w/ `Error` tags → `Authorize` blue pill → OAuth → `Connected` |
| Home → Bot detail | hero tap / All‑grid bot | sheet ↑; header `‹`? (bot detail shows `‹` back) + `share‑square` + `···` |
| Bot detail → overflow popover | `···` | `Copy ID` (toast `Copied`) · `Delete Bot` (salmon) → confirm alert → Home + toast `Siddhi deleted` |
| Bot detail → Edit Bot | `Edit` pill | push; nav title `Edit Bot` 17SB; white `Done` → save+pop |
| Edit Bot → pickers | `Ursa ⌃`/`1.25x ⌃`/`Hindi ⌃` | dropdown menus [S] |
| Thread → Bot detail | header bot‑chip (avatar+name pill) | sheet [I] |
| Thread → attach popover | composer `+` | anchored popover: `Choose File` · `Take Photo` · `Photo or Video` |
| Thread → Voice call | green waveform btn / ··· menu | fullscreen modal |
| Voice call → Thread + call banner | top‑left `⌃` | dismiss modal; banner persists in thread |
| Call banner → Voice call | banner tap / gear / mic | re‑present modal |
| Thread → Search | (via Home only) | — |
| Any sheet → external links | Help Center / Privacy / Terms / Bot Terms | in‑app browser (↗) |
| Settings external rows | ↗ rows | in‑app browser |
**Voice call layout:** status bar + `⌃` collapse (top‑left circle, no title); hero avatar Ø~110 (KALKI art); `KALKI` 28SB; `Calling…` 17 dim (state text: `Calling…` / `Listening` / `00:42`); grouped card rows: `Voice | Castor ⌃` · `Speed | 1x ⌃` · `Language | Hindi ⌃` (values dim + tiny up/down chevron `#8E8E93`); bottom row: mic circle Ø48 (dark, grey glyph) · white gear circle Ø56 (black glyph) · red end‑call Ø64 (`#E54B4D`, white phone‑down). In‑call via thread shows compact banner instead (see inventory).
**Back‑stack rules:** Home is sole root. Sheets never stack >3 (Home → Account → Connect apps → App detail; each top `X`/swipe‑down unwinds one). `‹`/back pops exactly one screen. Call modal is **not** in the stack (collapses to banner). Edit Bot with dirty state → `Done` saves, back → discard alert (`Discard changes?` / `Keep editing` / `Discard`). After Delete Bot: pop to Home, toast. After connect/disconnect: stay on app detail; pill updates in place. Android back ≡ iOS `‹`/`X`; on Home, back = minimize (no exit).
**Deep links** (`siddihi://`, mirror `siddhibot.app`): `/home` · `/thread/:id` (open+mark read) · `/thread/:id?call=1` (join active call) · `/bot/:id` · `/bot/:id/edit` · `/settings` · `/connect` · `/connect/:app` (app detail). Unauthenticated → splash → sign‑in → resume target. Unknown/gone ID → Home + toast `Not found`. Push tap routes to `/thread/:id`.

## Thread screen anatomy (nav-critical; Screens seen: Siddhi thread, KALKI thread)
Header: `‹` circle (Ø40) left · bot chip center‑left (capsule `#2B2C2E` r99, pad‑x10/8, bot avatar Ø26–32 + name 17 SB) · `···` circle right. Transparent header over scrolling content w/ 12pt top fade; content scrolls under. Below chip: centered date divider 13 `#6E6E70` (`Yesterday 6:28 PM`). Bot bubbles: `#202020` r22, pad 16/12, body 17 white, max‑w 82% — text regular weight (no SB) with white emphasis for $‑figures. User bubbles: `#009B59` r22 white 17, right‑aligned. Inline system rows: clock `⊘` glyph + dim 13 (`Disabled 2 routines`) centered. Embedded images render rounded r16 inline (billing screenshot). Composer (bottom, above indicator): full‑width pill h48 `#252628` + 1px `#3A3A3C`; left inner circle Ø36 `#333` white `+`; placeholder `Ask Siddhi|Ask KALKI` 17 `#8A8A8E`; right inner mic circle Ø36 `#333` grey glyph; then green voice circle Ø40 `#009B59` white waveform (red `#C11F2E` while recording/in‑call). Above composer: call banner (when call active) or attach popover (when + pressed). Overflow `···` menu contents unverified [I] — mirror bot detail (`Copy ID`, thread actions: `Mark read`, `Mute`, `Delete`).
**Call banner row** (top of composer zone, h~72): `#1F1F1F` r18 bar, bot avatar Ø44 with live ring · progress line 3pt `#3A3A3C` with orange `#FF9F0A` elapsed fill + round knob · gear Ø32 outline `#C9C9CB` · mic Ø32 outline · red end‑call Ø44 `#E54B4D`. Tap banner → Voice call modal. Appears only during active call; persists across thread navigation; not in back‑stack.

## Bot detail + Edit Bot anatomy
Bot detail (sheet, r18, `#1F1F1F`, drag‑handle‑less): header `‹` left · `share‑square` + `···` right · hero logo Ø120 (hexagon/atom, glow) · name 28SB · `Edit` capsule (`#2B2C2E`, white 15) · card1 rows: `Library` (icon) `›` / `Computer — Idle` (icon) `›` · section `Configure bot` · card2: `Add to Slack` (Slack glyph) `›` / `Routines — 0 on` (clock) `›` · card3: `Notifications` + green ON switch · footnote 13 `Get notified when this Bot finishes or is waiting for you`. ··· → popover `Copy ID` (white) / `Delete Bot` (salmon, trash).
Edit Bot (push): nav title centered `Edit Bot` 17SB; white `Done` pill right; hero with pencil badge (Ø28 dark circle, pencil glyph, offset +8,+8); label `Name` (13 dim) → field card r12 `#2B2C2E` h52, text 17 white `Siddhi`; label `Appearance` → row `Avatar` + `›`; label `Voice Calls` → card rows `Voice — Ursa ⌃` / `Speed — 1.25x ⌃` / `Language — Hindi ⌃`; values dim + dual‑chevron. Done = save + haptic + pop.

## Account (Settings) sheet anatomy
Full sheet, `X` Ø40 top‑left, no title; content stack of r16 `#2B2C2E` cards, 24pt gaps, 16pt gutters:
Card 1: row h64 — account (avatar Ø44–56 teal “S” + `Boss` 17SB + sub `nikhilsingh0000888@gmail.com` 13 dim) `›` · `Usage — 94%` `›` · `Manage Subscription` `›` · `Vault — sub: Logins, cards and contact info Grok Bot can use` `›`.
Card 2 (standalone): `Connect apps — sub: Search plugins` `›`.
Section `Bot` → Card 3: `Permissions — sub: Auto-review on · 0 rules` `›` · `Set Time Zone Automatically` (sub `Your Bot's computer follows this device's time zone.`) + switch OFF · `Time Zone — Asia/Kolkata` `›` · `Bot Computer` `›` · `Manage your devices` `›` · `Import Memory` `›` · `Notifications` + switch OFF · `Appearance — System` `›` · `Language — System` `›` · `Haptics — On` `›` · `Data sharing` `›`.
Card 4 (links): `Help Center ↗` · `Privacy Policy ↗` · `Terms of Service ↗` · `Grok Bot Terms ↗` (external‑link arrow `#8E8E93`).
Footnote 13 `#5B5B5F`: `If you subscribe through a Teams, Enterprise or other plan, the agreement for that plan applies.`

## Connect apps + App detail anatomy
**Connect apps** (sheet): header `X` Ø40 · `Connect apps` 17SB (left, after X) · right capsule `12 connected` (`#2B2C2E`, white 13). Chips row (h32, scroll‑x): active `All` = white pill/black text; rest `#2B2C2E` white 13 — `Android`, `Password Managers`, `Productivity`. `For You ›` section row (white 17SB w/ chevron) → 4 rec rows (`ActiveCampaign`, `AgentMail`, `Ando`, `Basecamp`; sub `Because you use Gmail` 13 dim; right `Connect` pill). `Featured plugins ›` → rows `Gmail — 2 accounts — Connected` · `Google Drive — Search, read, create, and share files. — Connect` · `Google Calendar — … — Connected` · `Notion — Search Notion pages and databases… — Connect`. Bottom pinned pill h48 `Search across apps and skills`.
App row anatomy: icon 48 r11 (or circle) · name 17 R white (1 line) · sub 13 `#939393` (1–2 lines, clamp) · trailing pill.
**App detail** (sheet): `X` left, `···` right · brand icon 88 (r22 iOS squircle) · name 28SB centered · one‑line sub centered 17 `#939393` · section `Accounts` → card: rows `default` · `kalki intelligence unofficial` · `Add account` (link blue) · section `Tool permissions` → card: row `Writes  25` left, right `Always allow ⌄` · row `Show 25 tools` w/ down‑chevron (expands list inline [I]) · footnote `Always allow skips your own Ask first rules for this app. Your team's rules still apply.` · bottom capsule Ø56 min‑w 180 `Connected` (`#2B2C2E`, `#8E8E93` text); during connect → spinner + `Connecting`; ··· → popover `Disconnect` (salmon trash) → pill flips to `Connect`.
**Your plugins** (push, `‹ Your plugins`): section `Installed` → rows: icon 48 · name 17 + optional `Error` (13 `#F26D6D`) · sub 13 dim · right: `Authorize` blue pill (error/unauthorized, e.g. Mainframe, vps‑manager, n8n) or `Connected` pill (Gmail/Hostinger/Vercel/Calendar/postiz/Sheets; sub shows `N connectors · M skills`). Bottom pinned pill `Search plugins`.

## Component inventory (with sizes)
| Component | Spec |
|---|---|
| Header icon circle Ø40 | `#2B2C2E` + 1px `#3A3A3C`; glyphs 18–22 white; variants `‹` `X` `⌃` `···` `share‑square` |
| Nav title | 17/22 SB white, centered (edit‑bot style) |
| Primary pill (`Done`) | white fill, `#111` 15 SB, h36, r99, pad‑x16, top‑right |
| Secondary pill | `#2B2C2E` h36 r99; variants: `Connect` (white 13–15 SB) · `Connected` (`#202124` fill, `#8E8E93` text, disabled feel) · `12 connected` (white 13) · `Edit` (white 15) · `Cancel` (dim) |
| Blue pill (`Authorize`) | `#106ED0` fill h36 r99 white 13–15 SB |
| White gear circle Ø56 (call) | white fill black glyph Ø22 |
| Mic circle Ø48 | `#2B2C2E` fill, `#C9C9CB` mic 20; live → green ring 2px |
| Voice button Ø48 | green `#009B59`, white waveform bars 5×; recording → `#C11F2E` fill, red bars, tap = stop |
| Red end‑call Ø64 | `#E54B4D`, white phone‑down 28 |
| Hero tile | Ø88 disc; name 17 R below (8pt gap); star badge Ø26 `#FF9800` + ★ white, ring 2px `#151515` |
| Row avatar Ø44 | full‑bleed circle; group: 3× Ø36 overlap −12pt + `+3` label |
| Thread row | h72; gutter 16; text x76; name 17SB; preview 15 `#939393` 1‑line; date 13 `#55555A`; dot Ø9 `#0E6FD0` |
| Grouped card | `#2B2C2E` r16; row h64; hairline 8% sep inset 16; label 17 white; value 17 `#8E8E93` right + `›` (push) or `⌃` pair (picker); optional leading symbol 22 `#D5D5D7` (calendar, clock, desktop, slack, folder); optional sub 13 `#717174` |
| Section label | 13 `#717174`, 24pt above card |
| iOS switch / Android toggle | 52×32 (Android 40×24); ON `#009B59` white knob; OFF `#29292B` `#0F0F0F` knob |
| Search pill | h48; r99; `#2B2C2E`; magnifier 20 + placeholder 17 `#8A8A8E`; optional trailing mic |
| Grid button | Ø44 `#2E2F31` + border; glyph = 4 squircles + `+` |
| Sheets (3 variants) | r18 top; `#1F1F1F`; (a) settings/account (`X`, stacked cards), (b) bot detail (hero+`Edit`+cards+toggle), (c) app detail (brand icon hero + copy + `Connected` capsule bottom) |
| Overflow popover | `#2B2C2E` r22 + 1px border + shadow; rows h52; icon 20 `#C9C9CB` + text 17 white; destructive row both `#EA9A9A` (`Delete Bot`, `Disconnect` w/ trash); min‑w 232; outside‑tap dismiss |
| Attach popover | rows `Choose File` · `Take Photo` · `Photo or Video`, folder/camera/photo glyphs `#C9C9CB` |
| Call banner (in‑thread) | `#1F1F1F` r18; bot avatar Ø44 · progress 3pt `#3A3A3C` + orange `#FF9F0A` fill + knob · gear Ø34 outline · mic Ø34 outline · red end Ø44 |
| Inline status chip | 13 dim + clock icon, centered (`Disabled 2 routines`) |
| Date divider | centered 13 `#6E6E70` (`Yesterday 6:28 PM`) |
| Error tag | 13 `#F26D6D` inline after plugin name |
| Status‑bar green dot | Ø8 green call‑active indicator |
| Toast | bottom capsule `#2B2C2E` 15 white, 2s (copy/delete confirm) [I] |
| Skeleton row | Ø44 circle + bars, shimmer [I] |
| Unread dot | Ø9 `#0E6FD0` |
| Star badge | as above; favorite semantic only |
| App icon (lists) | 48×48, r11 (iOS 22.5%) or circle (some plugins) — art unmodified |
| Bottom‑pinned search in sheets | h48, margin 16, above home indicator |

## Function map — per entry point
| Entry | Opens | Content/notes |
|---|---|---|
| Top‑left `S` | Account/Settings sheet | Boss profile (`nikhilsingh0000888@gmail.com`), `Usage 94%`, `Manage Subscription ›`, `Vault — Logins, cards and contact info Grok Bot can use ›`; `Connect apps — Search plugins ›`; section `Bot`: `Permissions — Auto‑review on · 0 rules ›`, `Set Time Zone Automatically` + sub + toggle OFF, `Time Zone Asia/Kolkata ›`, `Bot Computer ›`, `Manage your devices ›`, `Import Memory ›`, `Notifications` toggle OFF, `Appearance System ›`, `Language System ›`, `Haptics On ›`, `Data sharing ›`; card: `Help Center ↗` `Privacy Policy ↗` `Terms of Service ↗` `Grok Bot Terms ↗`; footnote “If you subscribe through a Teams, Enterprise or other plan…” |
| Top‑right `+` | New action sheet | `New thread` → composer with last bot; `New bot` → creation wizard [I]; both land in Thread |
| Hero `Siddhi` | Bot detail (Siddhi) | hero Ø120 hexagon/atom; `Edit` → Edit Bot (pencil badge on avatar, Name field, Appearance→Avatar, Voice `Ursa`/`1.25x`/`Hindi`); cards `Library ›`, `Computer | Idle ›`; `Configure bot`: `Add to Slack ›`, `Routines | 0 on ›`; `Notifications` ON; footnote; ··· → `Copy ID`/`Delete Bot` |
| Hero `KALKI` (★) | Bot detail (KALKI) | identical anatomy; star = favorite (sort/filter heroes) [I] |
| Thread rows | Thread screen | back→Home; chip→bot detail; ···→overflow; composer placeholder `Ask Siddhi`/`Ask KALKI`; `+`→attach popover; mic→dictation; green→voice call |
| Bottom‑left grid | All‑apps / workspace switcher [I] | grid of bots + plugins + recent threads; search field top; swipe‑down/outside tap closes |
| Bottom Search pill | Search overlay | dims page 60%; live filters threads by name/preview; section `Recent` when empty; `Cancel` |
| Clipped `Koval` row | Thread | proves list scrolls beneath floating bottom bar; bottom inset = 120pt |
| Star badge tap | toggle favorite | affects hero slots + `Favorites` filter [I] |
| Status‑bar green dot | active call | re‑opens Voice call modal from anywhere |
| Sheet `···` (in app detail) | Disconnect popover | destructive confirm → `Connected` pill becomes `Connect` |
| Edit Bot `Done` | save + pop | persists name/avatar/voice; haptic success [I] |

## Screen & sheet ID map (for routing tables)
| ID | Screen | Presentation |
|---|---|---|
| S‑A | Home / Threads list | root |
| S‑B | Splash | cold‑launch only |
| TH | Thread (chat) | push |
| TD1 | Bot detail (Siddhi / KALKI) | sheet ↑ |
| TD2 | Edit Bot | push from TD1 |
| AC | Account / Settings sheet | sheet ↓ (from A2) |
| CA | Connect apps | sheet (from AC or plugins) |
| AD | App detail (Gmail/Drive/…) | sheet (from CA) |
| YP | Your plugins (Installed) | push (from CA/AC) |
| VC | Voice call modal | fullscreen modal (not stacked) |
| NEW | New action sheet | action sheet |
| SRCH | Search overlay | fullscreen overlay (from A16) |
| GRID | All‑apps grid | fullscreen overlay (from A15) |
| ATCH | Attach popover (from TH “+”) | anchored popover |
| OFL | Overflow popovers (···) | anchored popover |
| TST | Toast | bottom capsule |
| SHEET | Sheet family (AC/TD1/CA/AD) | modal sheets r18 |

## Motion & haptics
Sheet up/down: spring 0.36s damping .85 · popover: scale .92→1 + fade 160ms (dismiss 120ms) · unread dot: pop 120ms spring · row tap: white 6% flash 80ms + light haptic · toggle: implicit spring + medium haptic · `Done`/connect success: success haptic · delete/disconnect confirm: warning haptic · splash→home: cross‑fade 250ms · composer mic hold: ring pulse 1s loop · call banner appear: slide‑down 300ms · hero tile press: scale .96 · search overlay: fade 180ms · respect Reduce Motion (skip scale/spring, keep fades ≤150ms).

## Elevation, scrim, layering
Global z‑order: app content < floating bottom chrome (A15/A16) < scroll‑edge fade < popovers/OFL (one screen above content) < sheet scrim `black 40%` < sheets (r18) < action sheet < Voice call modal < splash (highest). Popover elevation: `0 12 32 rgba(0,0,0,.5)` + 1px `#3A3A3C` stroke. Sheet edge: 0.5px top hairline `#2F2F31`. No drop shadows on cards. Bottom chrome gets `linear‑gradient(transparent, #151515 35%)` behind it for list legibility; height 120pt incl. indicator area.

## Rebrand copy deck (string replacement for SIDDHI build)
| Grok string | SIDDHI string |
|---|---|
| Grok Bot | SIDDHI Bot |
| Ask Siddhi / Ask KALKI (composer) | Ask Siddhi |
| Grok Bot Terms | SIDDHI Bot Terms |
| siddhibot.app (universal links) | siddhibot.app domain kept only if registered; else siddhi.app |
| grokbot:// scheme | siddihi:// (or siddhi://) — pick once, register everywhere |
| Grok orb (splash + app icon) | Siddhi hexagon/atom mark (white on #151515; icon: teal glow variant) |
| KALKI persona | SIDDHI main assistant persona (favorite ★) |
| "Messaged KALKI:" system lines | Parameterize `Messaged {bot}:` |
| 18:28 IST timestamp format | keep (locale‑driven) |
| `GAP-01`, `row 32…` digest lines | sample data — do not ship |
| `nikhilsingh0000888@gmail.com` | sample — strip from production assets |
| "If you subscribe through a Teams…" | SIDDHI plan footnote (legal‑approved) |
| Castor / Ursa voice names | SIDDHI voice catalog |
| "Because you use Gmail" (rec reason) | SIDDHI recommendation engine copy |
| `Disabled 2 routines` inline chip | keep pattern, localize |

## Assets to produce
White Siddhi orb (splash, 512², no glow for OLED purity) · Siddhi app icon (1024, dark teal‑gold) · hero disc art (hexagon/atom) · assistant persona disc (KALKI replacement) · green “S” account disc (44/88/176) · star badge glyph (white ★ on #FF9800) · empty‑state glyph · 2 SF Symbol alternates (`square.grid.2x2`, `magnifyingglass`) · push notification icon (mono white silhouette). No photography; all illustration flat/dark.

## Accessibility
Dynamic Type body→footnote scales; rows min‑h 64 (touch 44+) · contrast: white on #2B2C2E = 13.5:1; `#939393` on #151515 = 6.2:1 ✓ · `#55555A` dates = 3.1:1 — lift to #717174 for AA large or accept decorative [I] · unread dot needs label (`Unread`) · VoiceOver order: A2, A3, heroes L→R, rows top→bottom, A15, A16 · Reduce Motion respected · switch labels (`Notifications`, `Set Time Zone Automatically`) read value.

## Reuse verbatim vs change for SIDDHI
**Reuse verbatim:** tokens (page/surface/green/blue/red/star) · full component set & sizes · Home layout & floating bottom chrome · star = favorite · splash pattern (black + single white glyph, ≤1.2s, cold‑launch only) · sheet physics & back‑stack rules · unread‑dot semantics · 64pt rows/16pt gutters · section‑label & footnote styles · pill anatomy · popover anatomy · call‑banner pattern · iOS switch 52×32 / Android 40×24 parity · hairline separators inset 16.
**Change for SIDDHI:** orb → white Siddhi hexagon/atom (same Ø54 placement, `#151515` bg) · bundle id/app icon · all strings `Grok`/`Grok Bot` → `SIDDHI`/`Siddhi` (`Ask Siddhi`, `SIDDHI Bot Terms`, `siddhibot.app`, `siddihi://`, `SIDDHI Terms`) · hero tiles re‑dress to SIDDHI personas (keep slot geometry; main assistant favorite gets star) · green `S` account avatar stays (brand‑aligned) · voice names `Castor/Ursa` → SIDDHI voices [I] · “Because you use Gmail” recommendation → SIDDHI engine · legal URLs/plan footnote · deep‑link scheme, push categories, keychain/session keys · plugin catalog contents · `Grok Bot Terms` row label → `SIDDHI Bot Terms`.
**Do NOT change:** dark language, `#151515`/`#2B2C2E`, `#009B59` accent, home structure, sheet/popover anatomy, dot semantics, braille‑free iconography — recognition value lives there.

## Build acceptance checklist (Screen A + B)
- [ ] 390×844 renders: heroes Ø88 at cx 97/292; no pixel drift vs capture ratios (±2pt)
- [ ] Search pill + grid button float above list; list inset bottom 120pt; `Koval` row reachable by scroll
- [ ] Unread dot only on unread threads; disappears on open + syncs to server
- [ ] Star badge toggles favorite on KALKI tile; persisted
- [ ] Empty/Loading/Error/Offline states match matrix; shimmer loop ≤1.2s; no layout shift on load
- [ ] Splash: cold ≤1.2s, warm = 0 (never shown), tap ≥300ms skips, Reduce Motion → no fade
- [ ] `#151515` page; `#2B2C2E` cards; `#009B59` accents; hairlines white 8%
- [ ] Home indicator 134×5 white; all sheets r18; popovers r22 + border + shadow
- [ ] VoiceOver order A2 → A3 → heroes → rows → A15 → A16; unread dot has label
- [ ] Deep links cold‑start into `thread/:id` with Home back‑route; unknown id → Home+toast
- [ ] Sheets render above scrim `black 40%`; topmost `X` unwinds exactly one level; call modal absent from back‑stack
- [ ] Low‑battery red glyph at 13%; green dot during active call
- [ ] All `Grok` strings replaced; no `nikhilsingh…` sample data in prod build

## Discrepancies / open items
1. Unread dots captured on **suniyo + Nobita**; brief asserted Nobita+RAAMU — bind dot to real unread state; verify.
2. Splash bg `#151515` vs brief “pure black” — keep `#151515`.
3. Two destructive tokens: end‑call fill `#E54B4D` vs destructive *text* `#EA9A9A` — do not unify.
4. Toggle ON = `#009B59` everywhere; brief’s `#34d399` rejected.
5. Date label core sampled `#4C4C4C` — very dim; confirm (accessibility) or lift to `#6E6E70`.
6. **Channels** absent from captures; modeled as group thread (`+3`) — sign‑off needed.
7. Voice names, `Routines 0 on`, `Computer Idle`, `94%`, `GAP‑01`, `18:28 IST` are capture‑specific — parameterize, don’t hard‑code.
8. Android status glyphs → iOS equivalents; keep red‑fill low‑battery behavior.
9. `Your plugins` (14.05.01) entry point not labeled in captures; assume Account → `Connect apps` → Installed [I].
10. Hero‑tile tap destination (bot detail vs new thread) is the riskiest mapping — confirm before build.
11. Group‑row cluster is 3 visible avatars + `+3` grey label, not a ring badge — implement as labeled cluster; brief’s “+3 chip” wording matches label, keep.
12. Capture previews are hard‑truncated with `…` mid‑word — set `numberOfLines=1` + tail truncation; do not hyphenate.
13. Hero discs are full‑bleed circular crops with no border; star badge carries the only accent — keep tiles un‑outlined.
14. Thread list date column width ~90pt right‑aligned; preview ellipsis fires at ~290pt width on 390pt screen.
