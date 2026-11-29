# Plugins & Connections — Grok Bot exact spec
_Provenance: reverse-engineered from 5 portrait iOS screenshots (status bar 14:03; files `WhatsApp Image 2026-11-15 at 14.04.59 (1).jpeg`, `14.05.00 (1).jpeg`, `14.05.00 (2).jpeg`, `14.05.00.jpeg`, `14.05.01.jpeg` in `D:\zeal_social\dgdgdgds\`), pixel-sampling applied. Anything not directly observed is tagged `INFER`/`VERIFY`. Copy strings are verbatim — never invented. This feeds the SIDDHI · Siddhi Bot rebuild; see final section for reuse vs change._

## Design tokens
_Pixel-verified 2026-11-15 against `D:\zeal_social\dgdgdgds\` (WhatsApp-rescaled 720×1600 JPEGs — file px is ground truth; pt mapping is device-dependent, see note). **corrected against D:\zeal_social\dgdgdgds, verified today.** Note delta vs earlier eyeball: bg is `#1F1F1F`, not `#151515` (flat samples uniform `rgb(31,31,31)`, e.g. Gmail (10,1200)=31/31/31; JPEG cannot uniformly shift a flat field, so `#1F1F1F` is file truth)._

### Pixel-verified corrections roll-up (from captures)
| Prior spec claim | Pixel truth | Evidence |
|---|---|---|
| pageBg #000/#0b0b0b | `#1F1F1F` (flat) + top status zone `#0B0B0B` (gradient) | S4 (360,100)=(31,31,31); S4 (360,0)=(11,11,11) |
| card/pill surface | `#2B2C2E` (43,44,46) — exact-value mode 500/501 px | S1 accounts card mode `rgb(43,44,46)`; S3 search pill (360,1500) |
| green on "Connected" pill | **NONE** — plain grey text, NO check glyph anywhere | S3 Gmail/Calendar pills x=615 col: grey glyph runs only (lum ~118-127 at strokes, brightest ~160) |
| Disconnect red #ff453a | salmon `#EA9A9A` family (sampled ≈ (225,165,177), JPEG ±10) | S2 popover glyphs DistHist |
| Error tags red #ff453a | same salmon `#EA9A9A` family (sampled (225,464)≈#D49FA5 glyph) | S5 vps-manager/n8n |
| Dim text #8E8E93→#a1a1a6 | `≈#939393` ✓ confirmed | S1 subline glyph (80,345)≈#979797 |
| Connected pill text #aaa | `≈#A0A1A3` (S1 brightest stroke = (160,161,163)) | S1 pill region max-lum scan |
| Chip selected = light grey + dark text (right idea, wrong values) | selected `#F4F4F4` fill + near-black text; unselected `#2D2E30` fill, NO stroke, white/#D8 text | S3 chips px(75,285)=#F4F4F4; px(160,285),px(300,285)=#2C2D2F/#2D2E30 |
| Counter pill translucent white 12% | `#2B2C2E` + keyline (#303030) + WHITE semibold text | S3 px(560,134)/(600,134)/(640,134)=#2B2C2E; edge y=110 #303030; glyph strokes lum 232–255 |
| Sticky pill = shared Connected token | `#2B2C2E` + keyline border (bucket (64,64,64) ≈ #414145 ≈ white 16%) + grey text; width ≈244 file px, centered | S1 (360,1490)=#2B2C2E; edges x=232 (#1F1F1F) / x=476 (#1D1D1D) |
| Connecting pill dim text | `#2B2C2E` + keyline + **WHITE** bold text + white dot-spinner mid-pulse | S4 (brightest pill glyph = (254,255,255)); icon white box y144..240 x312..408 ≈96 file px |
| Connect buttons = white outline | `#2B2C2E` fill + WHITE text, no stroke | S3 crop s3_pill_c — white "Connect" on surface |
| Popover bg #232325 + dim backdrop | `#2B2C2E` + keyline ≈#3A3B3D; NO backdrop dim observable (bg identical to Screen 1); overlaps Gmail icon (icon pokes above) | S2 crop; (280,250),(550,290),(640,215)=#2B2C2E |
| Interstitial = page + centered stack | same stack coords as Screen 1 (icon y144..240, x312..408 ≈96px); bg gradient `#0B0B0B`→`#1F1F1F`; X close only | S4 col x=360 y0..330 |
| Sticky pill height/width, pill heights | sticky ≈ 1465..1531 (≈66 file px tall, ≈244 wide); S3/S5 pills ≈63–78 file px; chips ≈72; search pill ≈78 | S1 pill x-col scan; S3 x=615 col (rows centered y≈450/561/687/795/993/1110/1245/1391) |
| Gmail icon 64 px | white box ≈ **96 file px** (x 312–408, y 144–240), r16 | S1 row y=205 scan (white x 314–406) |
| Close/overflow 40/36 | circles ≈ **72 file px** dia (x 30–106 / 614–690, y 112–178); back chevron same | S1 row y=140 scan |
| Authorize blue = #0A84FF | sampled interior `#1175D5`/`#1E73DD`/`#1A6BC4` (mid ≈ **#1771D0**, JPEG-chroma limited) — keep `#0A84FF` token as iOS-system anchor, note render delta | S5 (610,648),(560,640),(680,655) |
| Accounts row heights ~64 | rows ≈ **81 file px**; accounts card y 448..693; toolperm card y 757..938; card spans x ≈27..692 (margins ≈28) | S1 col x=330/660 RowHist |
| Search pill anchored bottom (S3 full-width ✓, S5 "bottom-right") | S5 search pill spans full width at bottom, same as S3 — NOT bottom-right/trailing | S5 full image |
| Screen 3/5 row containers | NO cards — rows sit on page bg (iOS plain list); S1 cards confirmed `#2B2C2E` | S3/S5 crops |
| "For You"/"Featured" sections, Connect apps title inline | title inline next to close circle (NOT large display title); S5 "Your plugins" same pattern | S3/S5 full images |
| Success green #30d158 anywhere | **absent**; only ON toggles render kelly green (14.05.03) and Google icon assets use brand colors | full 5-capture sweep + neighbouring captures |
| Success green token | keep as control-only token, `#2BB052`-family (toggles), NOT used by Connected pill | — |
### Color (dark, iOS-first)
_Measured, not sampled from spec-d. Dim ≈#939393 vs bg #1F1F1F ≈ 4.5:1 (AA ✓). `#A0A1A3` on #2B2C2E ≈ 4.3:1 — borderline AA for pill labels (large-text 3:1 ✓)._
| Token | Value | Use |
|---|---|---|
| pageBg | `#1F1F1F` body; status strip y<80px `#0B0B0B` | all 5 screens |
| cardBg / pillBg | `#2B2C2E` (43,44,46) | accounts card, tool-permission card, buttons, pills, search pill, popover — ONE surface token |
| cardBgAlt | `#2B2C2E` + keyline `≈#3A3B3D` (popover) / `#414145` (sticky/Connecting pill keyline) | elevated popovers, any pill needing separation |
| hairline | sub-pixel white ~6–8% (near OLED noise floor) | row separators, inset 17pt |
| connectedPill | `#2B2C2E` + keyline `#414145` + text `#A0A1A3` | "Connected" state (S1 sticky, S3/S5 pills) — NO check glyph |
| chipFill / chipUn | selected `#F4F4F4` (text ≈`#111`) · unselected `#2D2E30` (text `#D8D8DC`), no stroke | chip row |
| counterPill | `#2B2C2E` + keyline `#303030`, white 600 | "12 connected" |
| actionBlue | `#0A84FF` token; pixel-render ≈`#1771D0` | Authorize capsule (S5) |
| salmon | `≈#EA9A9A` (sampled ≈#E0999E) | Disconnect text/icon (S2), Error tags (S5) |
| destructRedSolid | `≈#E54B4D` `VERIFY in solid buttons` | filled destructive buttons (call-end family) |
| successGreen | `≈#2BB052` (toggles only) — NOT in Connected pill | ON toggles |
| primaryText | `#FFFFFF` | names, titles, white pill text (Connect/Connecting) |
| dimText | `≈#939393` | sublines, captions, section labels, chevrons |
| textDim2 | `≈#A0A1A3` | Connected pill label |
### Type (SF Pro Text/Display; RN → `System`/Inter)
| Role | Size / weight / lh |
|---|---|
| Screen title (S3/S5) | 17–20 / 600, inline beside leading circle — NOT a large display title |
| App name (S1/S4) | 17–20 / 600 |
| Row name | 17 / 600 |
| Subtitle (S1/S4) | 15 / 400 dim, centered |
| Body / row label | 17 / 400 |
| Section label ("Accounts") | 13 / 400 dim, UPPERCASE off |
| Reason / subline | 13 / 400 dim |
| Caption (under card) | 12 / 400 dim, ≤2 lines |
| button/pill labels | 15–17 / 600 |
### Geometry, radii, chrome
| Token | Value |
|---|---|
| H-page inset | 20pt both sides |
| Card radius / row height | 18 (S1 cards, ≈32 file px corner) · S1 rows ≈81 file px ≈ 64pt advisory · S3/S5 rows sit on page bg, pitch ≈130–150 file px |
| Icon radii | S1/S4 icon ≈96 file px r≈16 (≈25%) · S3 row icons ≈48–60 file px VERIFY · 96 file px interstitial same x/y coords as S1 (y144..240) |
| Header 3-col | safe-top + inline title (17–20/600) next to leading circle; S3/S5 title NOT large-display |
| Screen title (S3 "Connect apps" / S5 "Your plugins") | 17–20 / 600, inline right of circle — NOT 26–28 display |
| Button size ladder | file px: circles ≈72 (X / `···` / back chevron) · min hit 44pt ALWAYS · sticky pill ≈66 tall · chips/pills ≈63–78 · search pill ≈78 — visual sizes per capture; pt mapping device-dependent (file = WhatsApp rescale 720×1600) |
| Pill heights | chips ≈72 · Connect/Authorize/Connected ≈63–72 · counter pill ≈72 (S3 y≈109–181) · search pill ≈78 · Connected sticky ≈66 |
| Search pill | h ≈78 file px, full-width @ ~27px margins, r=capsule, magnifier leading (x≈62), placeholder dim, bg `#2B2C2E` + keyline — S3 & S5 identical (bottom, full-width) |
| z-order | page < sticky bottom pill < popover (S2 — NO dim backdrop; identical-page render) < popover wins |
| Haptics | light (close/back/chip), success (connect complete), warning (disconnect confirm) |
| Motion | cross-fade 200ms popover; inline expand 250ms easeInOut + chevron rotate (`›`→`∧`); pill→button state morph 220ms |
| Spacing scale | 4/8/12/16(card padding)/17(row label inset)/20(page inset)/24/32 — 8pt base |
| Safe areas | header clears 14:03 status bar (+Dynamic Island); bottom pill/search anchored above home indicator +12 |

## Screen 1 — App (plugin) detail: Gmail
```
 14:03                 ●●●
 (X)                    (···)
        [ ≈96px Gmail icon ]
            Gmail
  Search, read, draft, and manage email.
 Accounts
 ┌─────────────────────────────┐
 │ default                     │
 │ kalki intelligence unofficial│
 │ Add account                 │  ← blue, left 17
 └─────────────────────────────┘
 Tool permissions
 ┌─────────────────────────────┐
 │ Writes  25        [Always allow ⌄] │
 │ Show 25 tools                  ›  │
 │ (expanded: 25 per-tool switches)  │
 └─────────────────────────────┘
 Always allow skips your own Ask first
 rules for this app. Your team's rules
 still apply.
        ( Connected )   ← sticky ≈66px tall, ≈244px wide
```
| Element | Geometry | Style | Copy (verbatim) | Behavior |
|---|---|---|---|---|
| Close btn | ≈72 file px circle (fill `#2B2C2E`), SF `xmark` thick white (hit ≥44pt) | — | dismiss modal→previous; no confirm (no edits pending) |
| Overflow btn | ≈72 file px circle, same, SF `ellipsis` (3 dots) white | — | opens popover (Screen 2) |
| App icon | ≈96 file px (x 312–408, y 144–240), r≈16, white rounded square w/ Gmail logo | bundled raster; pixel-verified coords | — | none |
| Name | centered | ≈20/600 `#fff` (y≈272–294) | `Gmail` | none |
| Subline | centered, ≤2 lines | ≈15 dim `#939393` | `Search, read, draft, and manage email.` | none |
| Section label ×2 | left @20 (≈28 file px margin) | ≈13 `#939393` | `Accounts` · `Tool permissions` | none |
| Accounts card | y 448–693 (x≈28–692), radius ≈18, `#2B2C2E`; rows ≈81 file px each; hairline white ~6–8% (noise-floor), inset 17pt | rows carry NO identity colors | row1 `default` · row2 `kalki intelligence unofficial` · row3 `Add account` (blue link) | rows 1–2 selection-inert `INFER` (tap→account detail, VERIFY); row 3 = OAuth add-account entry |
| Perm row 1 | h ≈81 file px | label+trailing pill | `Writes` + dim `25` (baseline dim, 8pt gap) | trailing pill `Always allow ⌄` (fill `#2B2C2E`… on-card? pill renders as `#2B2C2E` with NO keyline — sits ON the card, same fill family as surface; verify keyline on device) — white 15/500 text + chevron-down → action sheet |
| Perm row 2 | h ≈63 file px, hairline above | disclosure row | `Show 25 tools` + trailing chevron-down `∨` (expanded shows `⌃`) — chevron is far-trailing | toggles inline expansion; chevron rotates; state in UI memory |
| Expanded tools | indented rows | snake_case tool names (~14 mono) + trailing switch (ON = white knob on kelly-green `#2BB052` track — verified toggle family; OFF = grey) | 25 tools, INFERRED set below | per-tool switch `policy`; optimistic write |
| Caption | under card (y≈950–990) | ≈12 dim `#939393`, ≤2 lines | `Always allow skips your own Ask first rules for this app. Your team's rules still apply.` | static; contract for rules-engine floor |
| Sticky pill | bottom-center, ≈244 file px wide (x 232–476), y ≈1448–1531 (≈66 file px tall), r=capsule, `#2B2C2E` + keyline `#414145`, text `#A0A1A3` ≈17/500 | `Connected` | NON-interactive presence-of-grant; no pressed/haptic/tap; identical coords to Screen 4's Connecting pill and Screen 2/1 |

**25 tools (INFERRED 25, VERIFY against tools registry):** `list_messages, get_message, search_messages, create_draft, send_email†, list_labels, get_label, create_label, modify_labels, archive, trash, untrash, star, unstar, mark_read, mark_unread, mute, unmute, list_attachments, get_attachment, list_drafts, list_filters, create_filter, delete_filter, get_profile` († `send_email` always renders with a locked `write` badge).
**States:** 0 accounts → accounts card shows only `Add account`; sticky pill hidden, replaced by `Add account` primary CTA. Team-locked tools → switch disabled + lock glyph, tooltip `Set by your team`. Revoked/invalid_grant → sticky pill becomes blue `Authorize` button. Offline → inline banner `You're offline. Changes will sync.` Switches queue.
**Action sheet (`Always allow ⌄`)**: semi-modal iOS action sheet; title `Tool permissions` (dim 13), options `Ask first` / `Always allow` / `Never allow` (current = trailing checkmark `#0a84ff`); footer note `Team-locked rules still apply.`; Cancel button. Backdrop tap = Cancel. Destructive styling NEVER used here (policy choice, not deletion).
**Accounts rows anatomy:** leading glyph none; label 17/400 left @17; `isDefault` account shows tiny `Default` dim tag `INFER` right; `kalki intelligence unofficial` = actual registered label string (verbatim, lowercase, truncated mid-ellipsis if needed). Disconnected account → red dot prefix, tap → `Authorize`.
**API:** `GET /v1/plugins/gmail` → `{accounts[], permTier, toolCount, state}` · `PATCH /v1/plugins/gmail/policy {writeTier:"allow"|"ask"|"never"}` · `GET /v1/plugins/gmail/tools` · `PATCH /v1/tools/{tool} {policy}` (always scoped `plugin`,`user` per-tool) · `POST /v1/oauth/authorize {app:"google", scopes:[gmail...], state, addAccount:true, loginHint?}`. Team floor resolved server-side (`policy/resolve`); client never overrides.
**Edge cases:** label truncation middle-ellipsis; >2 accounts → scroll within card (hairline per row, sticky `Add account`); team policy tightens mid-session → next `policy/resolve` wins, UI re-renders locked row; 429 on PATCH → revert switch + toast.

## Screen 2 — Gmail detail, overflow open (same 14:03)
```
 (X)          ┌──────────┐
              │  🗑 Disconnect    │ ← salmon #EA9A9A icon+label
             (no dim backdrop verified — page identical to Screen 1 apart from popover)
```
| Element | Geometry | Style | Copy | Behavior |
|---|---|---|---|---|
| Backdrop | NOT verified as dimmed — both captures render `#1F1F1F` identically. If a dim exists it is <5%; swallow-behavior of taps remains OPEN QUESTION | — | — | MUST swallow taps if implemented (never leak through to `Add account`) |
| Popover | ≈ y 190–300, x ≈ 265–690 (≈425 file px wide, ≈110 tall) — far wider than 232pt estimate; radius ≈18–22; overlaps Gmail icon (icon pokes above popover top edge, pixel-confirmed) | surface `#2B2C2E` + keyline ≈#3A3B3D; NO keyline on content block; single action row | row: trash glyph outline SF `trash` + `Disconnect` salmon `#EA9A9A` (sampled ≈(225,165,177), JPEG ±10) ≈21/400 text; trash ≈40px, text left-aligned at x≈360 | single action; destructive flow (see Choreography §3) |
| Popover metrics | coords measured: popover top edge y≈190, bottom ≈295; anchored trailing (right edge ≈690, ≈27px from screen edge — mirrors close-circle margin) | measured, not INFER | — | static |
| Behavior details | hardware back = dismiss · swipe-down = dismiss · Esc (keyboard) = dismiss · transient, never persisted | — | — | see right column |
Everything else identical to Screen 1 (no title bar, icon, cards change). Failing screen renders same with `Authorize` in place of sticky pill. Popover dismisses on backdrop tap, swipe-down, hardware-back, or after action completes.

## Screen 3 — Connect apps (marketplace picker)
```
 (X)  Connect apps                 ( 12 connected )
 [ All ][ Android ][ Password Managers ][ Productivity ]  ← All = #F4F4F4 fill + #111 text
 For You ›
  (icon) ActiveCampaign     Because you use Gmail   [ Connect ]
  (icon) AgentMail          Because you use Gmail   [ Connect ]
  (icon) Ando               Because you use Gmail   [ Connect ]
  (icon) Basecamp           Because you use Gmail   [ Connect ]
 Featured plugins ›
  (icon) Gmail              2 accounts        [ Connected ]
  (icon) Google Drive       Search, read,…    [ Connect ]
  (icon) Google Calendar    Search events and schedule meetings.  [ Connected ]
  (icon) Notion             Search Notion pages and databases, create and update records, and pu…  [ Connect ]
        ┌──────────── 🔍 Search across apps and skills ┐
        └──────────────────────────────────────────────┘
```
| Element | Geometry | Style | Copy (verbatim) | Behavior |
|---|---|---|---|---|
| Close btn | ≈72 file px circle fill `#2B2C2E` (hit ≥44pt) | `xmark` thick white | — | back to sheet origin |
| Title | inline right of close circle, leading | 17–20/600 `#fff` | `Connect apps` | none |
| Counter pill | trailing, ≈y 109–181 (h≈72 file px), r=capsule, `#2B2C2E` + keyline `#303030`; glyph strokes lum 232–255 | white 600 ≈17 | `12 connected` | tap → `Your plugins` (Screen 5) push |
| Chip row | h ≈72 file px, leading inset ≈28, gap ≈14, scrollable | selected (`All`) `#F4F4F4` fill + near-black `≈#111` text; unselected `#2D2E30` fill + `#D8D8DC` text, NO stroke | `All` · `Android` · `Password Managers` · `Productivity` | single-select, re-query registry |
| Section hdr ×2 | section spacing 20pt | 17/600 `#fff`, trailing `›`, 44pt hit | `For You` · `Featured plugins` | push full list |
| Row anatomy | pitch ≈130–150 file px, no card (page bg) | icon ≈48–60 file px VERIFY (devicons/simple-icons assets — bundle/license) · name ≈17/600 · subline ≈13 dim (≤2 lines, wraps) | ActiveCampaign·AgentMail·Ando·Basecamp | trailing action |
| Reason lines | 13 dim | static per row until recs refresh | `Because you use Gmail` (shown identically for 4 rows VERIFIED in capture) | shown in-place |
| Subline strings | `2 accounts` (Gmail) · `Search, read, create, and share files.` (Drive) · `Search events and schedule meetings.` (Calendar, wraps 2 lines) · `Search Notion pages and databases, create and update records, and pu…` (Notion — starts with "Notion", clipped with `…` — render `lineLimit(2)` or ellipsize) — do not invent others |
| "Connect" btn | trailing, ≈y per row (h ≈63–72 file px), r=capsule, fill `#2B2C2E`, WHITE ≈17/500 text, NO stroke | `Connect` | → interstitial (Screen 4) or API-key sheet (per connector auth type, `VERIFY` which are OAuth vs key) |
| "Connected" pill | same dims as Connect pill | `#2B2C2E` fill, keyline ≈`#414145`, text `#A0A1A3` ≈17/500, **NO check glyph** | `Connected` | state, not CTA; tap → plugin detail (Screen 1) |
| Search pill | bottom-anchored, full-width, ≈h 78 file px, y ≈1474–1552, r=capsule, `#2B2C2E` + keyline ≈`#414145`, magnifier `#939393` leading leading-pad | placeholder ≈17 dim `#939393` | `Search across apps and skills` | tap → search mode: keyboard, 150ms debounce, scope inherits chips + sections; fuzzy over apps+skills corpus; empty state `No matches for "{q}".` |
Neither ActiveCampaign/AgentMail/Ando descriptions are shown — render icon+name only (do not invent copy).
**Connector auth class (`INFER`, drives not-yet-OAuth flow):** ActiveCampaign=API token form sheet · AgentMail=API token form sheet · Ando=UNKNOWN (verify; likely token) · Basecamp=OAuth (X-OAuth-Access-Token) · Gmail/Drive/Calendar/Notion/Sheets=Google/Notion OAuth. API-token class skips Screen 4 → token form in-sheet (label/scopes/`Verify` primary); on 401 `Invalid token — check and re-enter.`
**Section `›` targets:** `For You` → recs-expanded list (same rows, infinite dir); `Featured plugins` → featured registry, paginated 20/page.
**Loading:** skeleton rows (48 icon + 2 text bars, shimmer) while registry resolves; banner-grade error `Couldn't load apps. Tap to retry.` on failure; counter pill renders optimistic cached count immediately.

## Screen 4 — Connect flow interstitial
```
 (X)

        [ 96 icon ]
      Google Drive        20/600
 Search, read, create, and
   share files.           dim, centered

        ⠿ Connecting        ← bottom pill, WHITE text (pixel-verified), dot-spinner mid-pulse
```
| Element | Geometry | Style | Copy | Behavior |
|---|---|---|---|---|
| Close btn | ≈72 file px circle fill `#2B2C2E` (hit ≥44pt) | `xmark` thick white | — | cancel; NO token grant was written; discard flow |
| Icon | white rounded square ≈96 file px (x 312–408, y 144–240) | Google Drive logo; same coords as Screen 1's Gmail stack | — | none |
| Name | centered | ≈20/600 `#fff` (y≈272–294) | `Google Drive` | none |
| Subline | centered, dim | ≈15/400 `#939393` | `Search, read, create, and share files.` | none |
| Spinner pill | bottom-center, ≈ x 230–490, y ≈1470–1560 (≈90 tall), r=capsule, `#2B2C2E` + keyline `#414145` | white dot-pulse (1–2 dots visible mid-cycle) + WHITE ≈17/600 text (NOT dim) | `Connecting` | persists until OAuth callback returns; NO timeout copy; hard-cancel after 90s idle → `Couldn't connect — try again.` + back |
| Page bg | y<80 `#0B0B0B` → `#1F1F1F` | gradient | — | static |
**Semantics:** `ASWebAuthenticationSession` (iOS) / Custom Tab (Android, since `Android` chip exists) with `prefersEphemeralWebBrowserSession=true`; callback → `POST /v1/oauth/token`; only on 200 does state flip to connected and counter 12→13. Any failure → back to marketplace + error toast `Couldn't connect. Try again.`
**Failure injection matrix** (every path returns control to marketplace, never a stuck interstitial):
| Cause | UI result | Logged event |
|---|---|---|
| User taps X mid-flow | interstitial closes; zero writes | `connect_cancel {app}` |
| OAuth consent denied (error=access_denied) | returns; toast `Connection cancelled.` | `connect_denied` |
| Network lost during exchange | `Couldn't connect — check your network.` + `Retry` | `connect_net_fail` |
| Token exchange 500/≠200 | generic toast (above); retry counter, never infinite | `connect_exchange_fail {code}` |
| OAuth provider unreachable | `Google is unreachable right now. Try again shortly.` | `connect_provider_down` |
| App hung >90s | auto-cancel to marketplace (see pill row) | `connect_timeout` |
**Screen anatomy contract:** exactly one interactive element (X); entire background is inert; no spinner on X; no skip. Icon/name/subline are read-only summary, not status.

## Screen 5 — Your plugins (Installed)
```
 (‹)  Your plugins
 Installed
 (icon) vps-manager   Error
 (icon) n8n           Error
        Build, test, and run workflows on your n8n instance from Cursor.
 (icon) Mainframe                 [ Authorize ]
        Create and share short video updates from agent work.
 (icon) Gmail      2 accounts          [ Connected ]
 (icon) Hostinger  9 connectors · 7 skills   [ Connected ]
 (icon) Vercel     1 connector · 33 skills   [ Connected ]
 (icon) Google Calendar  1 connector   [ Connected ]
 (icon) postiz     1 connector · 1 skill  [ Connected ]
 (icon) Google Sheets            …       [ Connected ] ← row clipped at fold
        ┌──────────── 🔍 Search plugins ┐
        └──────────────────────────────────┘   ← full-width, bottom, same as S3
(no card container — rows on page bg, like Screen 3)
```
| Row | Icon | Name line | Subline (verbatim) | Trailing |
|---|---|---|---|---|
| vps-manager | ≈60 file px VERIFY | `vps-manager` white ≈17/600 + **salmon `Error`** tag (≈13/400 `#EA9A9A`, sampled ≈#D49FA5, at name line end) | — (none shown) | none `VERIFY` (whole row → detail w/ reconnect CTA) |
| n8n | ≈60 file px VERIFY | `n8n` + salmon `Error` (same style) | `Build, test, and run workflows on your n8n instance from Cursor.` (2 lines, dim, wraps) | none |
| Mainframe | ≈60 file px VERIFY | `Mainframe` | `Create and share short video updates from agent work.` (2 lines, dim) | solid BLUE capsule `Authorize` — sampled `#1175D5` core (≈`#1771D0`, JPEG-chroma), WHITE ≈17/600 text; NOT #0A84FF-render |
| Gmail | icon | `Gmail` | dim `2 accounts` | grey `Connected` pill (no check) |
| Hostinger | icon | `Hostinger` | dim `9 connectors · 7 skills` | `Connected` pill |
| Vercel | icon | `Vercel` | dim `1 connector · 33 skills` | `Connected` pill |
| Google Calendar | icon | `Google Calendar` | dim `1 connector` | `Connected` pill |
| postiz | icon | `postiz` | dim `1 connector · 1 skill` | `Connected` pill |
| Google Sheets | icon | `Google Sheets` | — | `Connected` pill (row clipped at fold — pill still visible) |
| Header | back chevron ≈72 file px circle fill `#2B2C2E` | title `Your plugins` inline, ≈17–20/600 `#fff` — inline, NOT large display | `Installed` ≈13 dim `#939393` | — |
| Search pill | same S3 component; bottom full-width; magnifier leading | placeholder `Search plugins`; scope = installed corpus only | `Search plugins` | tap → filtered installed list |
| Row anatomy | rows on page bg (NO card); icon left (x≈36), text stack next, trailing action vertically centered; pitch ≈130 file px | | | |
| Ordering | as displayed: vps-manager, n8n, Mainframe, Gmail, Hostinger, Vercel, Google Calendar, postiz, Google Sheets — NOT alphabetical; `INFER` severity/recency sort, pinned failing rows first? VERIFY sort key with API (`?sort=severity` likely) |
| Status tag (`Error`) anatomy | inline at name-line end, 12–13/400 salmon, no fill | accessible name `{app}, error` | — | — |
| Fold treatment | Google Sheets row clipped at viewport fold — name+subline render first, right pill always visible; scroll reveals remainder; NO layout shift (pre-measured row heights) |
| List virtualization | not virtualized (N<50 installed); re-query on pull-to-refresh (iOS native) with haptic tick |
| Tap targets | 72pt rows; pill hit 44pt tall min (visual 34); row alone navigates to Screen 1; pill alone does nothing (state); `Authorize` button acts, row does not double-fire |

## State matrix (per plugin row, both screens)
| State | Visual (Screen) | Trigger / API transition | Copy |
|---|---|---|---|
| Ready-to-add | surface `Connect` pill (S3, S5 n/a) | default/unknown | `Connect` |
| Mid-connect | interstitial (S4); spinner-in-button | OAuth started → callback | `Connecting` |
| Healthy | grey `Connected` pill — NO check/green glyph | token valid; health worker OK | `Connected` |
| Re-grant needed | BLUE solid `Authorize` (S5 Mainframe) | `invalid_grant` / scope shrink / refresh fail ≥1 | `Authorize` |
| Failing | salmon `Error` at name line (S5) | health check fails 2 consecutive (15-min cadence `INFER`) | `Error` |
### Function map (affordance → backend)
| UI affordance | Function |
|---|---|
| Accounts list | `GET /v1/plugins/{id}/accounts` → `[{id,label,isDefault,status}]` (gateway to OAuth add-account) |
| `Add account` | `POST /v1/oauth/authorize {addAccount:true}` → browser → `callback` (custom scheme `grokbot://oauth/callback` `INFER`) → `POST /v1/oauth/token` |
| `Writes 25` + `Always allow` pill | per-app write-tier policy persisted to bot rules engine; `PATCH /v1/plugins/{id}/policy {writeTier}`; display truth = server |
| `Show 25 tools` | `GET /v1/plugins/{id}/tools`; disclosure expands inline; per-tool PATCH (tier read/write × ask/allow/never); optimistic + rollback |
| `Disconnect` | confirm dialog → `DELETE /v1/connections/{id}?revoke=true` → `POST /oauth/revoke` (Google token revoke) per account; counter −1; rows → ready-to-add; cached tokens purged |
| Marketplace (S3) | registry query `GET /v1/registry/plugins?category=all&cursor=`; `For You` = `GET /v1/recs?seed=gmail&limit=4`; `Featured plugins` = `GET /v1/registry/featured` |
| Search pill (S3/S5) | fuzzy index over apps+skills corpus; `GET /v1/search?q=&scope=apps,skills` or on-device index; 150ms debounce; scope chip inherits |
| `12 connected` | `GET /v1/connections/count` = rows where `state==connected && healthy`; tap → Screen 5 |
| `Authorize` (Mainframe) | reuse Screen-1 OAuth with `loginHint` + original scope set; on success, `state:regrant→connected`, error clears |
| Team floor | `POST /v1/policy/resolve {plugin,tool,userId}` → `{effective,source:"team"|"user"}`; caption is user-facing contract of this endpoint |
### Data shapes
```ts
type Plugin = { id:string; name:string; subline:string|null; icon:string;
  state:'connected'|'error'|'regrant'|'connecting'|'addable';
  accounts?:{id:string;label:string;isDefault:boolean;status:'ok'|'invalid_grant'}[];
  permissionTier:'read'|'write'|'full'; toolCount:number;
  counters?:{connectors:number;skills:number} };               // Hostinger "9 connectors · 7 skills"
type Tool   = { name:string; tier:'read'|'write';
  policy:'ask'|'allow'|'never'; lockedBy?:'team'|null };
```
`subline` precedence: `accounts` count → `N connector(s)[ · M skill(s)]` → static marketing line → none.
### Error-code → UI mapping (single source: server error model)
| Code / condition | UI outcome | Recovery |
|---|---|---|
| `invalid_grant` (refresh) | row flips to `Authorize`; accounts dot red | re-consent (same scopes, login_hint) |
| health-check fail ×2 (cron) | `Error` tag (name line) | tap row → detail w/ red banner + `Reconnect` |
| health auto-recovers | tag clears, pill re-asserts `Connected`, toast `Back to healthy.` | none |
| 401 on token use (runtime) | silent refresh retry ×1 → still 401 ⇒ re-grant state | same as invalid_grant |
| 403 scope_insufficient | detail banner `Scope mismatch — reauthorize to grant X.` | re-consent with new scopes list |
| 429 | optimistic write rolls back; toast `Too fast — try again shortly.` | exponential backoff ≥1s |
| 5xx exchange | toast (Screen 4 matrix) | idempotent retry via state nonce |
| team-rule floor min-enforced | disabled switch + lock `Set by your team` | none (never bypassable client-side) |
| offline | banner; writes queued; reads cached; switches enter Pending (spinner trailing) | auto-sync on reconnect |

## Interaction choreography
1. **Add account (from Screen 1):** `Add account` → `ASWebAuthenticationSession` (ephemeral) with `google.com/o/oauth2/auth?...prompt=consent&access_type=offline&login_hint=` → callback deep-link → token exchange (server-held refresh token; app keeps opaque handle in Keychain) → accounts card appends row, `default` untouched, sticky pill re-asserts `Connected`, haptic success. Failure: toast `Couldn't add account. Try again.`; screen unchanged.
2. **First-time connect (S3 → S4 → toast):** `Connect` → Screen 4 interstitial → OAuth → on 200: interstitial fades to marketplace with row morphed to the `Connected` pill, counter +1, toast `Google Drive connected`; on cancel/failure: marketplace, no partial state, no half-granted account row.
3. **Disconnect:** `···` → popover → `Disconnect` → confirm sheet: title `Disconnect Gmail?`, body PROPOSED `You can reconnect anytime. Your bot will lose access to all listed accounts.`, buttons `Cancel` / destructive `Disconnect`. **No Undo after confirm** (revocation at Google is irreversible); pre-confirm there is no pending state. On confirm: optimistic row removal + counter −1, then `DELETE`+revoke; network fail → restore + toast `Couldn't disconnect — try again.` Post-disconnect CTA is Screen-3 `Connect`. (Every byte of the two accounts is purged incl. cached tokens; draft state unaffected.)
4. **Re-grant:** `Authorize` → same OAuth, same account, `access_type=offline prompt=consent` → silent on success; `invalid_grant` loops back → error toast with `Contact support` link (team-floor verdicts included).
5. **Marketplace search:** tap pill → keyboard focus, chips remain, sections collapse to result list; `Escape`/back exits search mode without losing chip selection; results ordered exact-name > prefix > fuzzy; ≥44pt rows; tap result → detail (S1) or connect (S3 flow).
6. **Permission tier persistence:** `Always allow` action sheet → `Ask first | Always allow | Never allow` (current = checkmark, destructive red never needed; team-override `Always allow` is locked if team floor ≤ user). PATCH optimistic; on 4xx rollback pill + caption inline error `Your team rules block this.` Per-tool switches: same path, batched 300ms debounce; source of truth `policy/resolve`.
7. **Error surfacing:** 2-consecutive-fail health worker → `Error` tag; tapping row pushes detail with red banner + `Reconnect`/`Reauthorize` CTA; background auto-recovery flips back to `Connected` with toast `Gmail is healthy again.`
8. **Blocking rule (all screens):** presence-grant (`Connected`) renders as non-interactive pill — never a tappable button — so users can't "double-connect" by fat-finger.

## Telemetry (client → `POST /v1/telemetry`, batch, 30s)
`plugin_view {id,source}` · `accounts_add_start/complete/fail` · `perm_tier_set {from,to,source:user|team}` · `tools_expanded {count}` · `tool_policy_set {tool,tier,policy}` · `disconnect_confirm {cancelled}` · `connect_start/complete/fail/cancel {connector,authClass}` · `regrant_shown/complete` · `marketplace_search {q,results}` · `installed_search {q}` · `health_flip {id,from,to}`. Privacy: no token material; `q` hashed at rest; DPDP-minimal.

## Accessibility
Close/back/overflow: `accessibilityLabel "Close" / "Back" / "More actions"`. Popover menu: `role=menu`, items `role=menuitem`, focus trap, Esc dismiss. Sticky `Connected`: label `Connected. Static status.` — not a button (remove from a11y tree focus order; announce on change only). Switches: `accessibilityValue {connected:bool}` + `Locked by team` when disabled. Error tags: `accessibilityValue "Error"`, hint `Double-tap to open`. Dynamic Type AX2–AX3: rows grow, `Connect`/`Authorize` grow to ≥44pt, no text clipped. Reduce Motion: cross-fade without slide; dots spinner → static `⋯`. VoiceOver rotor order: title → section → rows → trailing actions → sticky pill (last, status-only).

## Empty / degenerate states
S1 with 0 accounts (only `Add account` + sticky pill hidden) · S3 empty category (`No apps in this category yet.` centered dim) · S3 no search results (`No matches for "{q}".`) · S5 zero installed (illustration-free: `No plugins installed yet.` + `Browse Connect apps ›` link) · Google Sheets-style partial row at fold (see Screen 5) · counter pill reads `0 connected` (white-on-translucent still AA ≥4.5) · team workspace with ALL policies locked (all switches disabled, banner `All tools are set by your team.`).

## What we reuse vs change for SIDDHI · Siddhi Bot
### Reuse verbatim (unprotectable interaction grammar & geometry)
Page/card/popover/surface single token (`#1F1F1F`/`#2B2C2E` + keyline), dark-pill grammar, ≈72-file-px circle ladder (hit ≥44pt), 18pt (≈32 file px) card radius, S1 rows ≈81 file px, S3/S5 row pitch ≈130–150, sticky+search pills (sticky ≈244 file px wide, ≈66 tall), chip selected F4F4F4/#111 + unselected #2D2E30 recipe, caption-as-contract for team rules floor, the 5-state matrix, accounts→OAuth→policy data model, screen IA (detail→overflow→marketplace→interstitial→installed), search-pill pattern, counter pill. Copy strings listed herein are integration-owned or generic — reuse.
### Change (brand, legal, India-context)
| Area | Grok Bot | SIDDHI · Siddhi Bot |
|---|---|---|
| Brand chrome | `Gmail`-detail, X close (xAI circle) | `SIDDHI · Siddhi Bot`; own mark; X-close becomes own glyph; **X brand-mark NOT reused** |
| Accent | `#0A84FF` action blue (pixel render ≈`#1771D0`) | keep (iOS system blue is platform, fine) or KALKI gold — decide once, token-rename `--accent` |
| Icons | devicons/simple-icons mix | Simple Icons (CC0) monochrome white, or official press-kit glyphs; **never recolor Google/GitHub/etc. marks into SIDDHI palette**; nominative use in a "Connections" list only; store `ATTRIBUTIONS.md`; GSC-style "apps connect via official APIs only" footnote |
| SF Symbols | ellipsis/xmark/chevron/trash/checkmark | Android-first PWA ships Material Symbols Rounded equivalents (`close, more_horiz, chevron_right/left, expand_more/less, delete, check, search`); iOS keeps SF; RN `SymbolView` switch by platform |
| `Error` tag | red `Error` | **keep `Error`** — do NOT ship `Monitor` (passive verb hides failure; user needs a verb for broken consent). Optional 2nd line `Tap to reconnect.` `INFER SIDDHI-only`. `Verified`/`Healthy` pills: keep `Connected` |
| Connectors | ActiveCampaign, AgentMail, Ando, Basecamp, Gmail/Drive/Calendar/Notion, Hostinger, Vercel, postiz, n8n, Mainframe, vps-manager, Google Sheets | **KEEP Hostinger** (KALKI infra dependency), **KEEP postiz** (self-hosted OSS social poster, open source), **KEEP n8n** (Prapti MCP registry), **KEEP Vercel**. **CUT vps-manager** from tenant builds (internal only, founder-gated flag `internal.vps_manager=true`). **CUT Mainframe** (video out of v1 scope) → replace with `Google Business Profile` + `Google Reviews` connectors (Track-B wedge). Suite of Google plugins: keep but verify OAuth verification/brand review before listing (unverified app = 100-user cap) |
| Marketplace | "For You"/"Featured plugins", `12 connected` | same IA; recs seed `seed=gbp`; `Android` chip stays, add `Local business` chip `PHASE 2` |
| Counter | `12 connected` | same grammar; count = live-scoped `state==connected&&healthy` |
| Disconnect confirm | not shown → we spec it | destructive pattern mandatory (revoke irreversible); Indian SMB users: plain-Hinglish subline `Bot access gayab ho jayega. Wapas connect kar sakte hain.` as Phase-2 localization, not v1 |
| Team rules floor | "Your team's rules still apply." | keep verbatim for agency/white-label tiers; solo tenants: caption `Only you set these rules.` — same token, server already returns `source` |
| Caption | `Always allow skips…` | verbatim — it is a UX contract for the policy engine, not marketing |
| Tap Law fit | Grok: presence-of-grant pill | SIDDHI keeps non-interactive `Connected` AND adds Export/Delete-data affordance in overflow (DPDP §11) — overflow gains second row `Export my data` (blue/neutral) `PHASE 2`; `Disconnect` stays red, bottom |
| Naming | `Your plugins`, `Connect apps`, `Installed`, `Tool permissions`, `Writes` | keep — plain, translatable; do NOT rename to "Fähigkeiten"/Hindi in v1 (discoverability > flavour) |
| Legal | xAI TOS | KALKI Intelligence LLP ToS + DPDP notice at connect-time OAuth consent screen (`policy.mode=consent-screen`); counsel sign-off before listing Google scopes (readonly → sensitive `gmail.modify` triggers Google CASA assessment) |
### Do-not-ship checklist
No xAI/Grok glyphs, wordmarks, or product copy; no Google asset file without license line; no `Monitor` error label; no unscoped `gmail.modify` without Google verification; no team-floor bypass toggle; no "Undo" after revocation; no invented descriptions for ActiveCampaign/AgentMail/Ando/postiz rows.

## Verification checklist (before build sign-off)
1. Pixel audit DONE 2026-11-15 (this file). Remaining `INFER/VERIFY`: popover swallow-tap behavior on real device, chip row at AX3, pt↔file-px mapping on un-rescaled source (WhatsApp re-encodes; treat file px only), `Authorize` blue solid-vs-rendered hue (`#0A84FF` token vs ≈#1771D0 render), S5 icon file-px exact, chip `#2D2E30` vs card token.
2. Tool list: diff 25 inferred names against live registry; `send_email` lock; `get_profile` stays `read`.
3. OAuth round-trip on both platforms; ephemeral session; `prompt=consent` re-grant path; revoke propagation ≤60s (Google-side).
4. Team-floor locked-switch states (visual + a11y: `accessibilityValue "Locked by team"`).
5. Screen-reader pass: popover announced as menu; sticky pill announced `Connected, static`; error tag `Error, button`.
6. Contrast: dim `#939393` on bg `#1F1F1F` ≈ 4.5:1 ✓ AA; `#A0A1A3` pill label on `#2B2C2E` ≈ 4.3:1 — acceptable at large text; consider `#B4B4B6` if AA exact required.
7. Dynamic Type: subline wraps ≤2 lines without row-height jump; `Connect`/`Authorize` pills grow to 44pt at AX3.
