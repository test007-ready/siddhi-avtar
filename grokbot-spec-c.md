# Bot Profile & Settings — Grok Bot exact spec
_corrected against D:\zeal_social\dgdgdgds, verified today (all 16 captures opened; my 5 screens mapped below; colors sampled programmatically — see "Verified pixel map")._
_Scope: 5 portrait captures of xAI's "Grok Bot" (on-screen status bar 14:02/14:03; captures are Android-rendered — bottom gesture bar, 13% battery — running the same product we are mirroring). Feeds the SIDDHI · Siddhi Bot rebuild. Verbatim copy is quoted exactly; SIDDHI deltas live in the final section. Zero invented strings beyond what's shown — voices limited to Castor/Ursa, speeds 1x/1.25x/1.5x/2x, language shown Hindi (+English in catalog), account email verbatim._

## Source file map (16 files in D:\zeal_social\dgdgdgds)
| Screen | File (capture name) | Status bar | Notes |
|---|---|---|---|
|1 Edit Bot | `WhatsApp Image 2026-11-15 at 14.05.02 (1).jpeg` | 14:02 | full-screen #1F1F1F |
|2 Settings lower | `WhatsApp Image 2026-11-15 at 14.05.02.jpeg` | 14:03 | modal sheet over #0E0E0E, rounded top corners |
|3 Detail + popover | `WhatsApp Image 2026-11-15 at 14.05.03.jpeg` | 14:03 | popover occludes avatar |
|4 Detail no popover | `WhatsApp Image 2026-11-15 at 14.05.04 (1).jpeg` | 14:02 | identical inventory to 3, avatar visible |
|5 Settings upper | `WhatsApp Image 2026-11-15 at 14.05.04.jpeg` | 14:03 | modal sheet over #0E0E0E |
_Other 11 files = call/chat/Connect-apps/plugin-detail/voice-call/splash screens — out of scope, not used._

## Verified pixel map (sampled 2026-11-15, this session)
| Role | Hex | Where verified |
|---|---|---|
| full-screen page bg (1, 3, 4) & sheet surface (2, 5) | `#1F1F1F` | every screen, y=0/8 corners |
| black behind modal sheet (2, 5) | `#0E0E0E` | corners/status bar of 14.05.02, 14.05.04 |
| card surface | `#2B2C2E` | all cards (y-scan runs of #2B2C2E–#2F3032) |
| in-card separator / card gap | `#1F1F1F`–`#262729` | between card rows and cards |
| popover surface + border | `#2B2C2E` + `#444444` 1pt stroke | Screen 3 (samples (400,250),(270,210)) |
| Done pill | `#FFFFFF` fill, black text | (620,100) |
| icon circle fill (back/X/share/···) | `#2B2C2E` | (55,108) S1; X/··· same |
| Edit pill / grey pills | `#2B2C2E` fill, white text | Screen 3/4 Edit |
| detail-screen toggle ON | track `#009B59` (avg #08975A), knob `#FFFFFF` | Screen 3 green toggle (572,1084)-(658,1138) |
| Settings toggle ON (monochrome) | track `#9A999E`, knob black | Screen 2/5 Notifications (580,650) |
| Settings toggle OFF (monochrome) | track `≈#505050`, knob black | tz-follow row, both screens |
| destructive salmon text (popover) | `≈#EA9A9A` core (AA avg #B77F84) | Screen 3 Delete Bot |
| destructive CTA (not in 5 screens) | `#E54B4D` | per spec-d verified set |
| caption/body-dim | `#939393` (notification caption AA avg #4E4E4E) | caption, labels |
| 94% value text | `#8D8E90`-family — **neutral grey, NO warning color in capture** | Screen 5 (540–635, 405–445) |
| action blue | `#106ED0` (e.g. "Authorize" plugin button) | cross-app |
| S-disc emerald | avg `#054C3F`, white `S` | Screen 5 account row |
| status bar | Android-style: time left; BT/WiFi/signal/battery-13% right; gesture pill bottom | all captures |

## Design tokens
_All values below were sampled from the captures (see Verified pixel map). "(capture)" = shown/observed pixel-truth; "SIDDHI" = product change we keep._
| Token | Value | Use |
|---|---|---|
| page bg (full screens 1/3/4) | `#1F1F1F` | Edit Bot, Bot detail |
| sheet surface (modal, screens 2/5) | `#1F1F1F` over `#0E0E0E` black, rounded top corners (~24px) | Settings sheet |
| card bg | `#2B2C2E` | row-group cards, account card, popover |
| card radius | ~16px corners | grouped cards |
| hairline | `#1F1F1F`–`#262729` in-card row separators, faint | in-card separators, full-width inside inset |
| primary blue (action) | `#106ED0` | filled blue CTAs (e.g. Authorize) |
| switch ON (detail screen) | track `#009B59`, white knob | detail Notifications |
| switch ON (Settings, monochrome) | track `#9A999E`, black knob — SIDDHI: unify to green | Settings Notifications |
| switch OFF (Settings, monochrome) | track `≈#505050`, black knob | tz-follow row |
| destructive text (popover) | `#EA9A9A` salmon | Delete Bot row |
| destructive CTA (SIDDHI) | `#E54B4D` | paste-to-confirm button |
| chevron / value grey | `#939393` family (94% value sampled `#8D8E90`) | `›` + trailing values |
| dim caption / section labels | `#939393` (labels ~13px; captions ~12px) | section headers, footers |
| body text | `#FFFFFF` | row primary copy |
| Done pill | `#FFFFFF` fill, black 17/600 text | primary confirm |
| icon buttons | 40px `#2B2C2E` circle, white glyph | back, X, share, overflow, pencil badge |
| hit target | ≥44×44pt | all chevron/toggle/icon rows |
| type | capture: Android system sans; SIDDHI: SF Pro/Inter; nav title 17/600, name 22/650, row 17/400, value 17/400 dim-grey, section label 13/500 dim, caption 12/400 dim |
| spacing | 16–20pt side padding; row height ~88–104px (captures at 720×1600 ≈ 1.85x density); Voice Calls rows ~64pt nominal; avatar block ~150px disc + badge |

Iconography (outline, light grey `#939393` unless noted): `chevron.left` (back), `xmark`, `pencil` (badge), share-out (square with NE-arrow, 40px circle), `ellipsis` (···), copy-glyph (overlapping rounded squares, `#DFE0E1`-white on popover), `trash` (salmon), `books/shelf` outline (Library), `desktopcomputer` (Computer), `slack-hash` (monochrome muted 4-quadrant lozenge — NOT brand multicolor), `clock` (Routines), `lock` (per spec only — NOT present in captures), `arrow.up.right` (↗ footer, grey), up/down chevron pair `⌄⌃` stacked (Voice/Speed/Language trailing).

---

## Screen 1 — Edit Bot (full-screen, 14:02, file `14.05.02 (1).jpeg`)
```
←(circle)            Edit Bot          [ Done ]   ← white pill, black text

          ( dark disc avatar: teal atom rings + gold hexagon )
                     ← pencil badge (dark circle) bottom-right

Name (13px dim label)
┌──────────────────────────────────────────┐
│ Siddhi                                   │  ← rounded card field, no caret shown
└──────────────────────────────────────────┘
Appearance (13px dim label)
┌──────────────────────────────────────────┐
│ Avatar                                 › │  ← full row, WHITE "Avatar" text, chevron right
└──────────────────────────────────────────┘
Voice Calls (13px dim label)
┌──────────────────────────────────────────┐
│ Voice                       Ursa   ⌃⌄    │ up/down chevron pair, NOT ›
│──────────────────────────────────────────│ hairline
│ Speed                     1.25x   ⌃⌄     │
│──────────────────────────────────────────│ hairline
│ Language                   Hindi   ⌃⌄    │
└──────────────────────────────────────────┘
```
| # | element | geometry | style | copy (verbatim) | behavior |
|---|---|---|---|---|---|
|1.1|back chevron | 40px `#2B2C2E` circle, top-left | white `chevron.left` | — | dismiss; if dirty → "Discard changes?" action sheet (Discard / Keep Editing), NOT auto-save |
|1.2|title | centered, 17px/600 | white | `Edit Bot` | — |
|1.3|Done pill | top-right WHITE pill (fill `#FFFFFF`, black 17/600 text) | primary confirm | `Done` | validate → persist → dismiss (see Choreography §1) |
|1.4|avatar | ~150px dark disc centered — teal atom orbit rings around gold hexagon badge w/ angular dark glyph; gold gradient face, teal glow edge | dark disc | — | bot identity glyph (this clone uses the KALKI hexagon; SIDDHI redraws own mark) |
|1.5|pencil badge | ~40px dark circle overlapping avatar bottom-right, white pencil glyph | `#2B2C2E` fill | — | opens avatar picker flow |
|1.6|Appearance section | 13px dim LABEL (like Name/Voice Calls), NOT a row | — | `Appearance` | — |
|1.6a|Avatar row | full-width rounded card row, WHITE `Avatar` text 17px, trailing `›` `#939393` at far right | label white / chevron grey | `Avatar ›` | pushes media picker (photo library + camera + preset gallery) |
|1.7|Name label | 13px dim, full-bleed above field | — | `Name` | section label |
|1.8|Name field | rounded card row (`#2B2C2E`, ~16px radius), white 17px text, no visible caret in capture; card-styled (NOT chromeless) | — | `Siddhi` | tap → keyboard; caret appears on edit |
|1.9|Voice Calls label | 13px dim | — | `Voice Calls` | section label |
|1.10|Voice row | shared `#2B2C2E` card row | hairline separators `#1F1F1F` | `Voice` / `Ursa ⌃⌄` | trailing glyph = **up/down chevron pair** (inline-spinner style), opens selection sheet: checkmark list (Castor, Ursa shown) |
|1.11|Speed row | same card | — | `Speed` / `1.25x ⌃⌄` | selection sheet: `1x`, `1.25x`, `1.5x`, `2x` (radio rows) |
|1.12|Language row | same card | — | `Language` / `Hindi ⌃⌄` | selection sheet: language catalog (`Hindi`, `English`, …) — call audio language |
|1.13|background | plain `#1F1F1F`, full-screen | NOT a modal sheet, no dim behind | — | no status-bar translucency |

**States:** default; field focus (caret visible, keyboard, Done pill stays); name empty/whitespace → Done disabled (grey pill) + inline caption "Name can't be empty" on blur; avatar upload pending (badge spinner, Done disabled); voice/speed/language sheets open; dirty-dismiss confirm; saving (Done → spinner in pill); save-error (inline banner, sheet stays open); success (dismiss + toast).
**API:** `GET /bots/:id` hydrates on open; `PATCH /bots/:id` body `{name, voice, speed, language, avatar_url?}` — avatar itself via media upload (`POST /uploads/avatar`, multipart → `{avatar_url}`) then field in same PATCH. Optimistic apply; on 4xx/5xx roll back + retry toast.
**Edge cases:** very long name → single-line truncate w/ caret scroll; emoji/RTL name allowed (length cap 60); speed persists as string `"1.25x"`; language codes BCP-47 (`hi`, `en`); Hindi voice list must map to voices valid for hi (Ursa valid; Castor shown for completeness); offline → queue PATCH, banner "Will save when online"; concurrent edit on 2 devices → last-write-wins + "Updated elsewhere" banner on next GET.

## Screen 2 — Settings, lower half (14:03)
Bottom half of ONE long modal sheet (Screen 5 = same scroll, upper half). Sheet floats over `#0E0E0E` with rounded top corners; sheet surface `#1F1F1F`. Close `X` top-left (40px `#2B2C2E` circle). The seam with Screen 5 = the "Set Time Zone Automatically" row — do NOT duplicate; one shared cell.
```
[X circle]   (sheet scrolls under it)
BOT CARD (rounded)
┌──────────────────────────────────────────┐
│ Set Time Zone Automatically   (───● OFF) │ ← TITLE white + dim caption below (2 lines), toggle `≈#505050` track, black knob RIGHT
│ Your Bot's computer follows this device's│
│ time zone.                               │
├──────────────────────────────────────────┤
│ Time Zone               Asia/Kolkata     │ ← value dim, NO chevron
├──────────────────────────────────────────┤
│ Bot Computer                          ›  │
├──────────────────────────────────────────┤
│ Manage your devices                   ›  │
├──────────────────────────────────────────┤
│ Import Memory                         ›  │
└──────────────────────────────────────────┘
NOTIFICATIONS CARD
┌──────────────────────────────────────────┐
│ Notifications            ( ───── ● ON-grey) │ ← ON shown as `#9A999E` light track + black knob (monochrome style), NOT green here
├──────────────────────────────────────────┤
│ Appearance                  System ›    │
├──────────────────────────────────────────┤
│ Language                    System ›    │
├──────────────────────────────────────────┤
│ Haptics                         On ›    │
├──────────────────────────────────────────┤
│ Data sharing                        ›   │
└──────────────────────────────────────────┘
FOOTER CARD
┌──────────────────────────────────────────┐
│ Help Center                         ↗    │ ← WHITE text, grey ↗
├──────────────────────────────────────────┤
│ Privacy Policy                      ↗    │
├──────────────────────────────────────────┤
│ Terms of Service                    ↗    │
├──────────────────────────────────────────┤
│ Grok Bot Terms                      ↗    │
└──────────────────────────────────────────┘
If you subscribe through a Teams, Enterprise or other plan, the agreement for that plan applies.  ← dim, 2 lines
```
| # | element | geometry | style | copy (verbatim) | behavior |
|---|---|---|---|---|---|
|2.1|Set Time Zone Automatically row | card row in BOT card | title white 17px + caption dim 12–13px (2 lines); toggle right: OFF `≈#505050` track, black knob at right | `Set Time Zone Automatically` / caption `Your Bot's computer follows this device's time zone.` | OFF. This is the seam row with Screen 5. ON → Time Zone row (2.2) read-only/auto (device tz), value greys |
|2.2|Time Zone row | card row | value dim `#939393`, NO chevron | `Time Zone` / `Asia/Kolkata` | opens iOS-style tz picker; disabled while 2.1 ON |
|2.3|Bot Computer row | card row › | plain row, white label, grey `›` | `Bot Computer ›` | remote-runtime status page: Idle/Working/Starting/Error, uptime, connect/disconnect, logs |
|2.4|Manage your devices | card row › | plain | `Manage your devices ›` | session list: device, OS, last active, location, "This device" badge, swipe-to-revoke |
|2.5|Import Memory row | card row › | plain | `Import Memory ›` | file/paste JSON of remembered pairs → validate → preview → POST import (see Choreography §5) |
|2.6|Notifications | card row | switch — **in capture: ON rendered as `#9A999E` light-grey track + black knob (monochrome Settings style)**; SIDDHI: green track + white knob | `Notifications` | push toggle (Choreography §8); per-bot mirror on detail screen is green |
|2.6a|Appearance | card row › | value grey `#939393` | `Appearance` / `System ›` | selection sheet: `System` / `Light` / `Dark` |
|2.6b|Language | card row › | value grey | `Language` / `System ›` | selection sheet: `System` + catalog (`Hindi`, `English`, …) |
|2.6c|Haptics | card row › | value grey | `Haptics` / `On ›` | selection sheet: `On` / `Off` |
|2.6d|Data sharing | card row › | no value | `Data sharing ›` | toggles sheet: analytics / human review / personalization |
|2.7|footer links (own `#2B2C2E` card) | 4 stacked rows, grey `↗` trailing, WHITE 17px text | `Help Center ↗` · `Privacy Policy ↗` · `Terms of Service ↗` · `Grok Bot Terms ↗` | SafariViewController |
|2.8|footer caption | dim, 2 lines, left-aligned | — | `If you subscribe through a Teams, Enterprise or other plan, the agreement for that plan applies.` | static legal footnote |

**States:** toggle 2.1 ON/OFF; toggle 2.6 ON/OFF (+ iOS-permission-denied variant: row shows "Off" + caption "Enable in iOS Settings" tap → deep-link); 2.2 enabled/dimmed; footer links loading/error; haptics toggles. Empty devices list → "Only this device" caption.
**API:** `GET /settings` → `{follow_device_tz:bool, tz:"Asia/Kolkata", notifications:bool, appearance:"system", language:"system", haptics:"on", share_analytics:bool,…}`; `PATCH /settings` partial; `GET /devices`; `POST /memory/import` `{pairs:[{user, assistant}…]}` → `{imported:n, skipped:n}`; `DELETE /devices/:id`.
**Edge cases:** tz from device changes while ON → value live-updates; import file >2MB → reject with caption; invalid JSON → inline error with line #; memory pairs exceeding per-pair token cap → skipped count + reason; notification toggle OFF does NOT revoke iOS permission (sheet exposes "Open iOS Settings").

## Screen 3 — Bot detail + overflow popover OPEN (14:03, file `14.05.03.jpeg`)
Full-screen `#1F1F1F`. Top bar: back chevron (`#2B2C2E` circle) top-left; top-right two 40px `#2B2C2E` circles: share-out (square w/ NE-arrow, white) + `···` (ellipsis). Popover anchored below `···`, near full-width, `#2B2C2E` surface + `#444444` 1pt border; its lower edge OCCLUDES the avatar — avatar only visible when popover closed (see Screen 4):
```
        ┌──────────────────────────────┐
        │ ⧉  Copy ID                   │  icon grey copy-glyph, text #DFE0E1 near-white
        │ 🗑  Delete Bot               │  salmon trash + salmon text (≈#EA9A9A)
        └──────────────────────────────┘
                 Siddhi        ← white bold 22px, visible below popover
                 [ Edit ]      ← grey pill #2B2C2E
```
| # | element | geometry | style | copy (verbatim) | behavior |
|---|---|---|---|---|---|
|3.1|share-out | 40px `#2B2C2E` circle, top-right left-of-overflow | white square-with-arrow glyph | — | copies deep link (`https://…/bot/<id>`) to clipboard + iOS share sheet (link, copy) |
|3.2|overflow ··· | 40px `#2B2C2E` circle | white ellipsis | — | toggles popover (3.3); outside-tap / swipe-down dismisses |
|3.3|popover | near full-width (side margins ~24px), rounded ~16px, floats below 3.2, right-aligned; surface `#2B2C2E` + `#444444` 1pt border | 2 roomy rows |
|3.3a|Copy ID | popover row, copy-glyph (overlapping rounded squares) light grey `≈#DFE0E1` | text near-white | `Copy ID` (⧉) | copies raw bot UUID; toast `Copied`; popover dismiss |
|3.3b|Delete Bot | popover row, `trash` outline | salmon `≈#EA9A9A` text+icon | `Delete Bot` (🗑) | → destructive confirm sheet (Choreography §2) |
|3.4|avatar | ~150px dark disc: teal atom rings + gold hexagon w/ angular glyph; black tile | — | same asset as Screen 1; inert here; edit via Edit pill; **occluded by popover in this capture** |
|3.5|name | 22px/650 centered | white | `Siddhi` | from GET /bots/:id |
|3.6|Edit pill | grey pill `#2B2C2E`, white 13–14px/500, centered under name | `Edit` | opens Screen 1 Edit Bot screen |
|3.7|Library row | card row ›, leading `books/shelf` outline glyph grey | white/dim | `Library ›` | memory/files library |
|3.8|Computer row | card row ›, leading `desktopcomputer` outline glyph grey, value "Idle" grey + trailing `›` | — | `Computer` / `Idle ›` | runtime status: `Idle` / Working / Starting / Error |
|3.9|"Configure bot" label | 13px dim section label | — | `Configure bot` | section label |
|3.10|Add to Slack row | card row ›, leading Slack logo — **monochrome muted grey 4-quadrant hash (NOT multicolor)** | — | `Add to Slack ›` | Slack OAuth install flow (in-app browser) → channel picker → toast |
|3.11|Routines row | card row ›, leading `clock` outline glyph grey, value `0 on` grey | — | `Routines` / `0 on ›` | opens routines list; `0 on` = zero ACTIVE routines; empty state → "No routines yet" + `New Routine` CTA (Choreography §7) |
|3.12|Notifications row | card row; **toggle ON = green track `#009B59` + white knob** (the only green pixel cluster in capture set) | `Notifications` | per-bot push switch; mirror of 2.6 |
|3.13|notifications caption | under 3.12, 12px dim; AA avg `≈#4E4E4E` raw, body-dim `#939393` | — | `Get notified when this Bot finishes or is waiting for you` | static |

**States:** popover open/closed; share/copy success (toast); computer Idle→Working→Error live via poll/WS; Routines `0 on`/`N on`; notifications ON/OFF; delete in-flight (popover row spinner); delete failure (toast, stay).
**API:** `GET /bots/:id` → `{id, name, avatar_url, voice, speed, language, notifications:bool, routines_active:0, computer:{status:"idle"}}`; `DELETE /bots/:id`; share = client-side deep link; computer status `GET /bots/:id/computer` polled 5s while Working.

## Screen 4 — Bot detail, popover CLOSED (14:02, file `14.05.04 (1).jpeg`)
Identical inventory to Screen 3 minus the popover — full-screen `#1F1F1F`. Back chevron top-left (`#2B2C2E` circle); top-right share-out + `···`; ~150px disc avatar (teal atom rings / gold hexagon) fully visible; name `Siddhi` (white 22px); grey `Edit` pill; card 1: `Library ›` · `Computer` `Idle ›`; section label `Configure bot`; card 2: `Add to Slack ›` · `Routines` `0 on ›`; card 3: `Notifications` ON — green `#009B59` track + white knob — with caption "Get notified when this Bot finishes or is waiting for you" below. Avatar-position/toggle coordinates identical to Screen 3 (sampled: green cluster at (572,1084)-(658,1138)).
_Function note (verbatim mandate): share-out icon copies a deep link; `···` opens Copy ID / Delete Bot._

## Screen 5 — Settings, UPPER half (14:03, file `14.05.04.jpeg`)
Top of the same modal sheet as Screen 2 (rounded top corners over `#0E0E0E`). `X` close top-left (40px `#2B2C2E` circle). Account card first; the "Set Time Zone Automatically" row is the SEAM into Screen 2.
```
[X circle]   (sheet scrolls under it)
┌──────────────────────────────────────────┐
│ (S)  Boss                            ›   │ ← emerald disc (avg #054C3F) white S; name white; email dim below
│      nikhilsingh000088@gmail.com         │
├──────────────────────────────────────────┤
│ Usage                        94% ›       │ ← 94% = NEUTRAL light grey (#8D8E90), NO warning tint in capture
├──────────────────────────────────────────┤
│ Manage Subscription                 ›    │
├──────────────────────────────────────────┤
│ Vault                               ›    │ ← NO leading lock icon in capture
│    Logins, cards and contact info        │
│    Grok Bot can use                      │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│ Connect apps                        ›    │ ← own card
│    Search plugins                        │
└──────────────────────────────────────────┘
Bot (13px dim section label)
┌──────────────────────────────────────────┐
│ Permissions                        ›     │
│    Auto-review on · 0 rules              │ ← dim sub-caption
├──────────────────────────────────────────┤
│ Set Time Zone Automatically  (───● OFF)  │ ← SEAM into Screen 2: white title + dim caption 2 lines, OFF toggle
│ Your Bot's computer follows this device's│
│ time zone.                               │
├──────────────────────────────────────────┤
│ Time Zone               Asia/Kolkata     │
└──────────────────────────────────────────┘
   (…continues into Screen 2: Bot Computer, Manage your devices, Import Memory, …)
```
| # | element | geometry | style | copy (verbatim) | behavior |
|---|---|---|---|---|---|
|5.1|X close | 40px circle/row top-left, full-width row | white `xmark` | — | dismisses Settings back to previous screen |
|5.2|account card | rounded `#2B2C2E` card | — | — | tap anywhere → account sheet (plan, identity, sign out) |
|5.3|avatar glyph | emerald disc (sampled avg `#054C3F`), white `S`; letter is the account-name initial | white `S` | initial from account name |
|5.4|account name | row title | white 17px | `Boss` | account display name |
|5.5|email | small, under name | dim `#939393` 13px | `nikhilsingh000088@gmail.com` | verbatim demo account; tap = copy email |
|5.6|account chevron | trailing › | `#939393` | — | opens account sheet / plan management entry |
|5.7|Usage row | card row ›, trailing `›` | **`94%` rendered NEUTRAL light grey (sampled `#8D8E90`) — NO amber/red warning treatment in capture.** SIDDHI keeps mandated warning treatment as a product change (see Reuse/Change) | `Usage` / `94% ›` | opens usage detail; near-quota → inline warning banner + upgrade CTA (Choreography §6) |
|5.8|Manage Subscription | card row › | white label | `Manage Subscription ›` | plan screen: current plan, renewal date, invoices, upgrade/cancel (Teams/Enterprise → "Contact your admin") |
|5.9|Vault | card row ›, **NO leading lock icon in capture** | — | `Vault ›` | + sub-caption verbatim (dim): `Logins, cards and contact info Grok Bot can use` | opens encrypted credential store (Choreography §4) |
|5.10|Connect apps | OWN card; row with sub-caption | — | `Connect apps` / sub `Search plugins ›` | plugin directory: search, categories, one-tap OAuth connect; sub is placeholder; full-width Search bar appears on the directory page (not captured in these files) |
|5.11|"Bot" label | 13px dim | — | `Bot` | section label |
|5.12|Permissions row | card row ›, dim sub below | — | `Permissions` / sub `Auto-review on · 0 rules ›` | approval-rules engine homepage (Choreography §3) |
|5.13|Set Time Zone Automatically seam row | as 2.1 — title `Set Time Zone Automatically` (white) + dim caption 2 lines `Your Bot's computer follows this device's time zone.` + OFF toggle (`≈#505050` track, black knob right) | identical element to 2.1 — shared cell |

**States:** account signed-in/signed-out (card hidden or CTA); Usage ok (<80% grey/white %) → warning (≥90% amber, banner) → exhausted (100% red, bot replies paused + upsell); Vault empty vs populated (5.9 shows count badge when populated, e.g. "3 items" — keep optional); Permissions Auto-review ON/OFF + 0↔N rules; time-zone toggle ON/OFF (seam); plugins none/connected.
**API:** `GET /me` → `{name:"Boss", email, plan:"…", seat:"owner"}`; `GET /usage` → `{percent:94, period:"monthly", quota_reset_at}`; `GET /subscription` → `{plan, status, renews_at, manage_url}`; `GET /vault/items` (metadata only); `GET /plugins`; `GET /approvals/rules` → `{auto_review:true, count:0}`.
**Edge cases:** Usage 94% with add-on headroom → copy "Includes top-ups"; Teams plan → Manage Subscription shows plan admin contact, not self-serve cancel; account card with unverified email → amber dot + verify row.

---

## Interaction choreography

### 1. Edit → Done persistence (Screen 1)
Edit pill (3.6) → Edit Bot full-screen slides up (capture: full-screen push, bg `#1F1F1F`, no dim behind). Fields bind to local state seeded from `GET /bots/:id`. `Done`: (a) trim name, block empty (1.8); (b) if avatar changed: upload first, await URL; (c) `PATCH /bots/:id` `{name, voice, speed, language, avatar_url?}`; (d) 200 → optimistic detail refresh, dismiss, toast `Saved`; (e) non-200 → shake field + inline banner `Couldn't save. Retry?`, sheet stays. Back chevron with dirty state → action sheet `Discard changes?` / `Keep Editing` / `Discard` (red). Voice/speed/language sheets are non-destructive single-tap selection (checkmark moves, sheet auto-dismisses, marks dirty). Keyboard "Done" = same as pill.

### 2. Delete Bot — destructive confirm (Screen 3 popover)
`···` → Delete Bot → full-height confirm sheet: large salmon `trash` glyph (`#EA9A9A`; CTA `#E54B4D`), title `Delete Siddhi?`, body `This permanently deletes Siddhi, its memory, routines and links. This can't be undone.` Text field placeholder `Type Siddhi to confirm` (paste disabled; exact match, case-sensitive name, trimmed). Destructive button `Delete Bot` disabled (grey) until match. On tap: `DELETE /bots/:id` → button shows spinner → success: dismiss all sheets, pop to Bot list, toast `Siddhi deleted`; 404/5xx → error banner in-sheet, confirm sheet remains. Copy ID path never nested in delete sheet. Popover closes on any outcome.

### 3. Permissions entry (Screen 5 → rules engine)
Row 5.12 → Permissions homepage: header `Permissions`, primary toggle `Auto-review` (ON = bot acts on low-risk actions w/o asking; OFF = everything asks), count line mirrors sub (`Auto-review on · 0 rules` / `off · N rules`), list of user rules (trigger → action, each with delete swipe), empty state: dashed card `No rules yet` + `Add rule` CTA → rule builder (if [contact/tool/action] [approve/deny/ask]). Footnote `Rules apply to Siddhi only`. APIs: `GET /approvals/rules`, `POST /approvals/rules` `{when, then}`, `DELETE /approvals/rules/:id`, `PATCH /approvals` `{auto_review:bool}`. iOS toggle permission none needed.

### 4. Vault flows (Screen 5 → encrypted store)
Row 5.9 → Gate: FaceID/TouchID/Passcode (`NSLocalAuthentication`), fallback passcode; fail 3× → 5-min lockout + `Try again later`. Unlocked list: grouped by type (`Logins`, `Cards`, `Contacts`/`Contact info`), icons `person.badge.key`, `creditcard`, `person.crop.circle`; each cell lock icon right; swipe → `Copy` (password auto-clears clipboard after 90s, `UIPasteboard.setItems(..., expirationDate:)`) / `Fill` (deep-link to connected app) / `Delete` (red, confirm). Empty state: `Nothing saved yet` + caption `Siddhi can use saved logins, cards and contact info — stored encrypted, never shown in chat.` + `Add` button. Add flow: type picker → fields (login: site+username+password w/ generator; card: number+name+expiry+CVC, scan-supported; contact: name+phone+email) → save → `POST /vault/items` with client-side encryption (AES-256-GCM, device keychain KMS; server stores ciphertext + nonce, never plaintext). Populated state: 5.9 sub becomes `N items · encrypted`. Never render secret values on list — reveal requires per-item FaceID re-check.

### 5. Bot Computer / devices / Import Memory (Screens 2–3)
Bot Computer page: status card (`Idle` default green dot; `Working` blue pulse + task name; `Starting` amber; `Error` red + `Retry`), specs line (`2 vCPU · sandboxed`), session uptime, toggle `Allow background runs`, button `Disconnect computer` (red, confirm). Devices: `GET /devices` list w/ `This device` badge + last-active; row tap = detail (name edit, revoke); revoke current device → sign-out sheet. Import Memory: row 2.5 → sheet: `Import remembered pairs` + expected schema caption `{"pairs":[{"prompt":"…","response":"…"}]}` + `Choose file` / `Paste JSON`; validate client-side (pairs array, non-empty, each ≤2KB) → preview `Found N pairs · M skipped` → `Import` → `POST /memory/import` → toast `Imported N memories` (count = server-confirmed). Malformed → inline `Line 12: missing "response"`.

### 6. Usage warning at 94% (Screen 5)
`GET /usage` `percent:94` → 5.7 renders amber % + 6pt amber progress bar + one-time-per-day banner `You've used 94% of this period. Top up or manage your plan.` with `Manage Subscription` button. At 100%: bar red, bot actions requiring quota are gated with upgrade sheet (reads still allowed). Banner dismissible per reset window.

### 7. Routines "0 on" empty state (Screens 3–4)
3.11 shows `0 on` (zero active). Tap → routines list: segmented `Active 0 | Paused N | All` → empty state art + `Siddhi has no routines yet. Teach it something that repeats.` + `New Routine` CTA → record plain-language flow ("every Monday 9am, scan reviews and draft replies") → confirm schedule → routine id active, count `1 on`, PATCH bot or `POST /routines`. `0 on` is NOT an error — must never render as `0` bare or chevron dead-end.

### 8. Notifications toggles (Screens 2, 3, 5-optional)
First enable anywhere → `UNUserNotificationCenter.requestAuthorization`. Granted → switch ON, toast `You'll be notified when Siddhi finishes or needs you.` Denied → switch snaps OFF, alert `Notifications are off in iOS Settings.` + `Open Settings` deep-link. Per-bot switch (3.12) and global switch (2.6) are independent; effective = global AND per-bot. Caption verbatim under 3.12: `Get notified when this Bot finishes or is waiting for you`. API: `PATCH /settings {notifications}` / `PATCH /bots/:id {notifications}`.

### 9. Add to Slack / Connect apps / share deep link
Add to Slack (3.10): `https://slack.com/oauth/v2/authorize?client_id=…` in SFSafariVC → redirect `siddhi://slack/callback?code=` → `POST /integrations/slack` `{code}` → workspace+channel picker sheet → success toast. Connect apps (5.10): same pattern per provider; search filters directory; connected apps show `Connected` badge, disconnect in row. Share-out (3.1): `UIActivityViewController` with `https://app.siddhi.ai/bot/<id>` + optional QR image; Copy ID (3.3a) separate raw UUID.

## State matrix (summary)
| Screen | default | toggle ON | toggle OFF | empty/zero | warning/full | destructive confirm |
|---|---|---|---|---|---|---|
|1 Edit Bot | values from GET | n/a | n/a | name empty → Done disabled | — | discard-changes sheet |
|2 Settings | mixed | Notifications, (tz-follow when ON) | tz-follow default, Notifications toggleable | devices/memory — no zero states | — | revoke-this-device confirm |
|3 Detail+popover | popover closed | Notifications | Notifications | Routines `0 on` CTA | computer Error red | Delete Bot paste-name sheet |
|4 Detail | popover closed | Notifications | Notifications | Routines `0 on` | — | via `···` |
|5 Settings | signed-in, 94% | Auto-review | tz-follow seam | Vault 0 items / rules 0 | Usage 94% amber → 100% red | sign-out confirm |

## API semantics (recap contract)
`GET /bots/:id` · `PATCH /bots/:id` (name/voice/speed/language/notifications/avatar_url) · `DELETE /bots/:id` (204) · `POST /uploads/avatar` · `GET /settings` · `PATCH /settings` (follow_device_tz/tz/notifications/appearance/language/haptics/share_*) · `GET /devices` · `DELETE /devices/:id` · `POST /memory/import` · `GET /me` · `GET /usage` (94) · `GET /subscription` · `GET|POST|DELETE /approvals[/rules]` · `GET /vault/items` (metadata only) · `POST /vault/items` (ciphertext) · `GET /bots/:id/computer` · `POST /routines`. Deep links: `siddhi://bot/<uuid>`, share URL `https://app.siddhi.ai/bot/<id>`.

## What we reuse verbatim vs change for SIDDHI

**Reuse verbatim (copy + behavior):** all section labels (`Name`, `Voice Calls`, `Bot`, `Configure bot`, `Notifications`); row labels (`Appearance`, `Voice`, `Speed`, `Language`, `Time Zone`, `Bot Computer`, `Manage your devices`, `Import Memory`, `Appearance`, `Language`, `Haptics`, `Data sharing`, `Library`, `Computer`, `Add to Slack`, `Routines`, `Permissions`, `Usage`, `Manage Subscription`, `Vault`, `Connect apps`); pill/button copy (`Done`, `Edit`, `Copy ID`, `Delete Bot`); footer links (re-pointed URLs, same `↗` pattern); captions verbatim: `Your Bot's computer follows this device's time zone.` · `Get notified when this Bot finishes or is waiting for you` · `Logins, cards and contact info Grok Bot can use`→ swap brand · `Search plugins` · `Auto-review on · 0 rules` · `If you subscribe through a Teams, Enterprise or other plan, the agreement for that plan applies.`; `Asia/Kolkata` default tz (IN-first product); `Ursa`/`Castor`; speeds; `Hindi`/`English`; `Idle`; toggle/green styles; chevron grey; popover + paste-name delete pattern; `Set Time Zone Automatically` row title (verbatim found in capture — keep); 94% demo value until wired to real metering; geometry (disc avatar/40pt buttons/~16px radius, hairlines, full-screen #1F1F1F + modal sheet pair).

**Change for SIDDHI (mandatory):**
- Captures are Android-rendered; SIDDHI builds for iOS (primary) — keep our own `UISwitch` (grouped/inset) with `#009B59` ON tint; do not mimic the clone's fixed-right black knob.
- Usage "94%" is NEUTRAL in capture — SIDDHI implements the mandated warning treatment (≥90% amber `#FF9F0A`, ≥100% red `#E54B4D` + ban quota actions); see Choreography §6.
- Settings-screen toggles sample as monochrome (`#9A999E`/`#505050`) vs detail screen's green `#009B59` — SIDDHI unifies to green with white knob everywhere (or iOS system `.green` equivalent).
- Slack logo in capture is monochrome muted — SIDDHI uses official Slack lozenge or a custom glyph, never brand multicolor without permission.
- Brand: header/wordmark `SIDDHI · Siddhi Bot` (own gold-orb mark redrawn — do NOT reuse xAI hex-atom asset); title bar app glyph; `Grok Bot` → `Siddhi Bot` in legal line + Vault sub-caption; `Grok Bot Terms` → `Siddhi Bot Terms` (or merge into ToS, drop 4th link); footer URLs → siddhi domains; deep links `siddhi://…`, `app.siddhi.ai`.
- Default bot name: `Siddhi` (kept); account row: **`Boss` → `Owner`** (recommended; "Boss" is xAI Teams copy) — email verbatim ONLY as placeholder/fixture; ship with empty/real unpopulated state + first-run capture, never hardcode `nikhilsingh000088@gmail.com` in production.
- xAI/Slack/logos → our marks; Slack logo may be used nominatively only.
- Tokens: reuse family (page `#1F1F1F`, modal-sheet over `#0E0E0E`, card `#2B2C2E`, switch ON `#009B59` track + white knob (detail screen already shows it; Settings samples monochrome `#9A999E`/`#505050` — unify), destructive salmon `#EA9A9A` text / `#E54B4D` CTA, action blue `#106ED0`, chevron/dim `#939393`); SIDDHI accent may replace action blue with brand gold — keep destructive/switch hues unchanged for legibility.
- "Help Center" → `help.siddhi.ai` or in-app docs; Teams/Enterprise caption retained verbatim (India SMB plans map: Teams/Enterprise → "Siddhi for Teams"/"Enterprise").
- API paths above are ours to implement as written (no xAI endpoints exist publicly) — contract stays, base URL differs; auth = SIDDHI session JWT.
- Analytics: replace xAI event names with `siddhi_*`; Usage meter from our quota service, keep 94% fixture for parity screenshots only.
- Accessibility (net-new for both): labels on all icon buttons (`Back`, `Close`, `Share`, `More options`, `Edit avatar`), switch `accessibilityValue`, Dynamic Type clamp 1.2× for sheet rows, reduce-motion popover fade instead of spring.
- Delete confirm name-match uses bot's actual name ("Siddhi" default) — function unchanged, copy template `Type {name} to confirm`.

**Do NOT ship:** the email above, hex-atom asset, xAI wordmarks, or any user-facing string containing "Grok"/"xAI" — SIDDHI is an independent product; functional/parity reuse only.

## Verbatim copy inventory (grep-able)
```
Edit Bot | Done | Name | Appearance | Avatar › | Voice Calls | Voice | Ursa ⌃⌄ | Speed | 1.25x ⌃⌄ | Language | Hindi ⌃⌄
Set Time Zone Automatically | Your Bot's computer follows this device's time zone.
Time Zone | Asia/Kolkata | Bot Computer › | Manage your devices › | Import Memory ›
Notifications | System › | On › | Data sharing ›
Help Center ↗ | Privacy Policy ↗ | Terms of Service ↗ | Grok Bot Terms ↗
If you subscribe through a Teams, Enterprise or other plan, the agreement for that plan applies.
Copy ID | Delete Bot
Library › | Computer | Idle › | Configure bot | Add to Slack › | Routines | 0 on ›
Get notified when this Bot finishes or is waiting for you
Boss | nikhilsingh000088@gmail.com | Usage | 94% › | Manage Subscription ›
Vault | Logins, cards and contact info Grok Bot can use | Connect apps | Search plugins ›
Bot | Permissions | Auto-review on · 0 rules › | Edit
```
Speeds `1x · 1.25x · 1.5x · 2x`; voices `Castor · Ursa`; languages `Hindi · English · …` — do not add others without product sign-off.

## Capture gaps & unconfirmed values (verify before build)
| # | Gap | Assumption taken |
|---|---|---|
|G1|Separator hairline | RESOLVED: `#1F1F1F`–`#262729` low-contrast line; no white alpha needed |
|G2|Done pill colors | RESOLVED: `#FFFFFF` fill, black text (sampled (620,100)=`#FFFFFF`); disabled = 40% opacity (unchanged) |
|G3|Card radius | sampled corner arc ≈ 16px — snap to 16 |
|G4|Voice Calls row height | capture rows ≈ 88–96px at 720×1600 (~1.85× density ≈ 48pt) — spec ~64pt nominal, verify on-device |
|G5|Pencil badge | RESOLVED: ~40px dark circle, white pencil, overlapping disc bottom-right |
|G6|Popover width/shadow | RESOLVED: near full-width, `#2B2C2E` + `#444444` 1pt border, radius ~16px |
|G7|"94%" treatment | RESOLVED: value is NEUTRAL `#8D8E90` — no amber/red, no progress bar in capture. SIDDHI implements mandatory warning treatment (≥90% amber) as a product change |
|G8|Screen 3 back chevron | RESOLVED: visible in `14.05.03.jpeg` top-left, 40px `#2B2C2E` circle, `chevron.left` |
|G9|Share icon glyph | RESOLVED: share-out = white square with NE arrow (square.and.arrow.up style), 40px `#2B2C2E` circle |
|G10|Routines `0 on` exact tap target | whole card row → routines list (never dead-end) |
|G11|Toggle-off default for tz-follow vs seam duplication | ONE shared cell component (2.1 ≡ 5.13) — do not fork |
|G12|Notifications effective logic | global (2.6) AND per-bot (3.12); no doc — flagged to PM |
|G13|Settings toggle knob appears FIXED right in both ON/OFF captures; state conveyed by track lightness (`#9A999E` on / `≈#505050` off) | assume color-only toggle (non-standard); SIDDHI uses moving knob + green — do not replicate |
|G14|Capture platform is Android (status bar + gesture pill), not iOS — geometry is device-relative; re-verify pt measurements on iPhone build |

## Shared components (build once, reuse across 5 screens)
| Component | Spec | Used in |
|---|---|---|
| `IconCircleBtn` | 40pt circle, `#2B2C2E` fill, white glyph, pressed = 0.75 opacity + haptic | back (1.1, detail), X (2, 5.1), share (3.1), overflow (3.2), pencil badge (1.5, smaller ~40px) |
| `GroupedCard` | `#2B2C2E`, radius ~16, hairline row separators `#1F1F1F`/`#262729` full-width inside padding | 1.6a, Name field, Voice Calls card, 2.x card groups, 3.7–3.13, 5.2–5.13 |
| `CardRow` variants | `Plain ›` · `Value ›` (grey trailing) · `Switch` · `Sub` (two-line) | all tables above |
| `SectionLabel` | 13px/500 `#939393`, dim | Name (1.7), Voice Calls (1.9), Bot (5.11), Configure bot (3.9) |
| `SwitchRow` | title/caption left, toggle right — detail `#009B59`+white knob; Settings monochrome `#505050`/`#9A999E`+black knob — SIDDHI unifies green | 2.1, 2.6, 3.12, seam 5.13 |
| `ChevronRow` | whole-row 44pt+ target, `chevron.right` `#939393` | all › rows |
| `BotAvatar` | ~150px dark disc, teal atom rings, gold hexagon (redraw for SIDDHI), optional pencil-badge variant | 1.4, 3.4 |
| `Popover` | RN/SwiftUI popover, `#2B2C2E` + `#444444` border, radius ~16, rows with leading glyph (⧉/🗑) | 3.3 |
| `ConfirmSheet` (paste-to-confirm) | red glyph, exact-name text field, disabled CTA until match | Choreography §2 |
| `Toast` | bottom, 2s, dark pill white 15px text (`Saved`, `Copied`, `Siddhi deleted`…) | all save/copy/delete paths |
| `EmptyState` | dashed icon circle + 15px title + 13px dim caption + CTA pill | routines (§7), vault empty (§4), devices-single (2.4) |
| `WarningBanner` | 6pt amber bar + 13px caption, dismissible per period | usage 94% (§6) |

## Navigation graph
```
Bot List ──tap──▶ Bot Detail (Screen 4 = popover closed)
                     ├─ back ──▶ Bot List
                     ├─ share-out ──▶ share sheet / clipboard (deep link)
                     ├─ ··· ──▶ Popover (Screen 3)
                     │            ├─ Copy ID ──▶ toast `Copied`
                     │            └─ Delete Bot ──▶ Confirm sheet ──▶ (204) Bot List + toast
                     ├─ Edit pill ──▶ Edit Bot screen (Screen 1) ──▶ Done/back
                     ├─ Library › ──▶ Memory & Library
                     ├─ Computer › ──▶ Bot Computer status (= 2.3)
                     ├─ Add to Slack › ──▶ SFSafariVC OAuth ──▶ channel picker ──▶ toast
                     ├─ Routines › ──▶ Routines list (empty state §7) ──▶ New Routine
                     └─ Settings gear (tab bar, not captured) ──▶ Settings scroll
                           ├─ upper (Screen 5): account card → Account/Plan sheet
                           │    ├─ Usage 94% › ──▶ Usage detail (+ upgrade banner §6)
                           │    ├─ Manage Subscription › ──▶ Plan screen (GET /subscription)
                           │    ├─ Vault › ──FaceID──▶ Vault (empty|populated, §4)
                           │    ├─ Connect apps › ──▶ Plugin directory (search)
                           │    └─ Permissions › ──▶ Rules engine (§3)
                           └─ lower (Screen 2): seam toggle → Time Zone picker
                                ├─ Bot Computer › (= detail) · Manage your devices › · Import Memory › (§5)
                                ├─ Notifications switch · Appearance › · Language › · Haptics › · Data sharing ›
                                └─ footer links ↗ (Help Center / Privacy Policy / Terms / Bot Terms) + legal caption
```
Edit → Done returns to Detail with refreshed header (name/avatar/voice may change). Delete returns to Bot List (detail no longer exists — any cached view must be invalidated).

## Screen-by-screen telemetry (SIDDHI additions, xAI has equivalents)
- Screen 1: `siddhi_edit_open(field_mask)` · `siddhi_edit_save(ok|err, ms)` · `siddhi_voice_pick(voice)` · `siddhi_speed_pick` · `siddhi_language_pick` · `siddhi_avatar_source(library|camera|preset)`
- Screen 2: `siddhi_tz_follow(on|off)` · `siddhi_tz_pick` · `siddhi_devices_open · siddhi_device_revoke` · `siddhi_memory_import(n, skipped)` · `siddhi_haptics_set` · `siddhi_datasharing_set`
- Screen 3/4: `siddhi_share_link · siddhi_copy_id · siddhi_delete_open · siddhi_delete_confirm · siddhi_delete_done(ms)` · `siddhi_slack_connect` · `siddhi_computer_open`
- Screen 5: `siddhi_usage_view(pct) · siddhi_subscription_open · siddhi_vault_open` · `siddhi_vault_add(type)` · `siddhi_vault_reveal(type)` · `siddhi_permissions_open · siddhi_rule_add/delete` · `siddhi_plugin_search`

## Build acceptance checklist (per screen)
- [ ] Pixel: ~150px disc avatar, 40pt buttons, hairline separators `#1F1F1F`/`#262729`, section labels 13px dim `#939393`, page bg `#1F1F1F` / modal sheet over `#0E0E0E`
- [ ] All 5 screens reachable from single navigation graph: Bot list → Detail (4) → Edit pill → Edit Bot (1); Detail → Settings via gear (not shown; assumed present in tab bar) → (5 upper / 2 lower same scroll)
- [ ] Copy matches inventory above character-for-character (diff in CI against string table)
- [ ] Toggles green `#009B59` + white knob everywhere (SIDDHI unification; capture mixes monochrome Settings toggles with green detail toggle); destructive `#E54B4D`/salmon `#EA9A9A` used ONLY for Delete surfaces
- [ ] `0 on` routines and empty Vault render designed empty states, never blank rows
- [ ] 94% usage renders warning treatment; ≥100% gates quota actions
- [ ] Delete confirm requires exact name match; paste disabled; mismatch = disabled CTA
- [ ] Deep links `siddhi://bot/<uuid>` + `https://app.siddhi.ai/bot/<id>` resolve to Detail (4)
- [ ] Voice/speed/language sheets are single-tap selection with auto-dismiss + dirty flag
- [ ] No xAI/Grok/"Boss" strings anywhere in prod bundle (`grep -i` in CI)
- [ ] a11y: 44pt targets, Dynamic Type ≤1.2×, reduce-motion popover fade, VoiceOver labels on icon-only buttons
- [ ] Offline: cached GET /bots/:id renders detail; edits queued with banner; delete requires online (block + caption)
