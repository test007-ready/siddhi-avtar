> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

﻿# Conversation & Voice — Grok Bot exact spec
*For SIDDHI · Siddhi Bot rebuild. Source: 4 screens of "Grok Bot" iOS app (dark mode). All visible copy verbatim; no numbers invented. Target: SwiftUI/Compose rebuild. §Reuse at end.*

> **CORRECTED 2026-11-15 against on-disk captures at `D:\zeal_social\dgdgdgds`** (16 frames, all opened; the 4 assigned screens identified as `WhatsApp Image 2026-11-15 at 14.04.58.jpeg` (Screen 2 call), `14.04.58 (1).jpeg` (Screen 1 thread **with in-call banner**), `14.04.59.jpeg` (Screen 3 attach popover + red capture), `14.05.05.jpeg` (Screen 4 SIDDHI thread); there is **no** plain frozen-thread capture without the call banner — Screen 1 below is reconstructed from 14.04.58 (1).jpeg (call-active state) + 14.04.59.jpeg chrome). Measurements are in render-px @720px wide (≈1.83–1.85 px/pt on a 390pt-class device); pt values are approximate. Captures are **Android-class chrome** (battery % + red battery fill, HD-voice handset glyph in status bar, gesture bar), not stock iOS. Corrections override earlier text wherever they conflict (background, greens, composer anatomy, popover anchor, bubble/option placement, chevrons in voice rows, sizes).

## Design tokens
| Token | Value (measured) | Notes |
|---|---|---|
| `bg` | `#151515` | measured mean of every flat page region (verified per-screen) |
| `surface/bubble` | `#202020` | bot bubbles (measured mean 32,32,32 / 33,33,33) |
| `surface/card` | `#202020` | voice settings card (measured mean 33,33,33) — **not** `#2B2C2E` |
| `surface/pill` | `#2B2C2E` | composer pill, attach popover (mean 2C2D2E), in-call banner, header pill, dark-circle buttons fill base (measured exact-match samples) |
| `surface/innerbtn` | `#3E3D42` | `＋` button + inline mic circle inside composer (measured 3E3D42 / 39383D) |
| `surface/sheet` | `#1F1F1F` | bottom pickers/dialogs (measured 1F1F1F/202020 points) |
| `hairline` | `white @ 8–16%` alpha | voice-card row separators; subtler than 1px, ~1px @ 10% white |
| `text/primary` | `#F5F6F8`–`#FFFFFF` | body/glyphs (measured F8F8F8 / F5F6F8) |
| `text/dim` | `#939393` | labels, values, section captions, audio-tag line (spec-d verified; replaces #8E8E93) |
| `green/user` | `#009B59` | user bubble fill + toggle-ON + waveform CTA idle (measured mean 0C9B5E incl. AA; drops brief's `#009B59`); **glyphs/text on it are WHITE** |
| `green/cta` | `#009B59` | idle waveform CTA fill, white 5-bar glyph |
| `red/capture` | `#E54B4D` | capture/end-call filled circle (measured E04C4F; spec-d) white glyph |
| `red/end` | `#E54B4D` | phone-down button, same family |
| `salmon/link` | `#EA9A9A` | destructive TEXT links on dark (`Disconnect`, `Delete Bot`) (spec-d verified) |
| `blue/primary` | `#106ED0` | filled primary buttons (`Authorize` on 14.05.01) (spec-d) |
| `orange/star` | `#FF9800` | star badge on KALKI avatar; also the call-banner progress fill (same family) (spec-d verified by 14.05.05 (1)) |
| `accent/violet` | `#8B5CF6`-ish | SIDDHI logo/primary accent; Grok used orange-lit deity art; Siddhi hexagon gold `#DFC674` + teal/cyan rings |
| Radii | 12 (chips) · 16-ish (popover r≈24px) · 18-20 (voice card r≈20px) · **26px** (bubbles r≈26px) · full-round (composer pill h/2; circles) | bot bubble keeps 1 corner tighter (~2px) |
| Type scale | 12 · 13 (section label/audio-tag) · **15** (body; pitch ≈41px ≈ 22pt) · 17 (labels) · 18–20 (KALKI pill name ~17pt bold; voice-screen name ~20pt+) · 22 | SF-style; measured caps ≈26-40px |
| Spacing grid | 4pt base · header→label 8 · bubble side margins **28px (≈15pt)** · composer h-pad 0 (single unified pill, see §Composer) | status bar→header 0 (content scrolls behind translucent header) |
| Hit targets | ≥44pt; measured: back/overflow circles = **80px (≈44–47pt)**; bottom call controls = **82–86px (≈45–47pt)** | |
| Motion | popover spring 320ms (`.spring(response:0.32,damping:0.82)` scale .85→1 from anchor) · avatar pulse ring 1.2s ∞ · send-tick crossfade 150ms · banner slide-down 240ms · waveform bars follow 30Hz amplitude w/ 80ms smoothing | reduce-motion: replace pulse/scale with fades |
| Haptics | light impact on send/approve · rigid on toggle mic · heavy on end-call · warning notification at 100% block | `UIImpactFeedbackGenerator`; off under Low Power Mode |
| Elevation | popover shadow `0 12 32 rgba(0,0,0,.5)` + 1px stroke · no card shadows · header floats over content, **no opaque bar** | OLED-safe: no large grey fills |
| Status bar | left: time `14:04`/`14:02` white 15pt semibold; right: **Bluetooth · Wi-Fi · HD-voice handset glyph · cell signal · battery** (red fill at 13%, `13%` text white) | Android-class chrome observed; plus a green privacy dot on the call-active frame top-right (≈27px) — don't render in idle |
| Home indicator | white-grey rounded bar, **≈195×5px**, centered, y≈1585 | on every frame; the app draws nothing else there |
| Header pattern | translucent floating chrome: **back circle → name pill (avatar + bold white name) → ··· circle**; content scrolls *behind* it; no full-width bar, no bottom hairline | measured pill h≈62-66px, r=h/2 |
| Tapped/press feedback | circle buttons dim to .6 opacity while pressed; rows highlight `rgba(255,255,255,.06)` | no ripples on iOS |
| Empty-state ghost art | 72px avatar + one dim line + 3 chips, vertically centered in thread area | chips r=12, 12pt dim text, stroke hairline |

## Screen 1 — Chat thread (dark, 14:04, battery 13% — KALKI, frozen state)
*Captures: `14.04.58 (1).jpeg` (thread **with in-call banner pinned** — the plain thread shares this chrome; no call-free frame exists) and `14.04.59.jpeg` (same thread, popover open + capture).*
```
┌──────────────────────────────────────────┐
│ 14:04   ᛒ 〜 ✆ ▂▄▆ ▮13%   [● green dot?  ] │  status bar; green privacy dot only on call-active frame
│ (‹)  ⏺ KALKI                    ( ••• )  │  back circle 80px · name PILL (avatar 52px + bold white 17pt) · ··· 80px
│ ┌──────── in-call banner (this capture) ──────────┐ │  #2B2C2E r≈26px, full width − 28px margins
│ │ ⏺   ──────── track ────●orange───   ⚙ ○  🎤 ○  ( ✆ red ) │  avatar 66px · progress + grabber · outline gear/mic circles · FILLED red phone-down
│ │                          ──grabber──            │ │
│ └────────────────────────────────────────────────┘ │
│      Yesterday 6:28 PM (dim, centered, tucked under pill)
│      ◷ Disabled 2 routines   (dim #939393 + clock, centered)
│ ┌──────────────────────────────────────┐ │
│ │ Everything is frozen. …              │ │  bot bubble #1 — #202020, r≈26px, margins 28px
│ └──────────────────────────────────────┘ │
│        Yesterday 7:24 PM                  │
│ ┌──────────────────────────────────────┐ │
│ │ Usage is now at 90.7%…               │ │  bot bubble #2
│ └──────────────────────────────────────┘ │
│ …multi-px gap, then composer:            │
│ (＋) Ask KALKI                      (empty right cluster while call active) │
│ ── unified full-width pill #2B2C2E, h≈100px, r=h/2 ──
│ ──────── home indicator ▁▁▁▁ ────────── │
└──────────────────────────────────────────┘
```
*Also visible (scrolled, behind status bar): tail of the user's own line `Yes, pause both routines and the…` (bubble cut off by viewport; style not legible).*
**Elements**
| Element | Geometry | Style | Copy (verbatim) | Behavior / function |
|---|---|---|---|---|
| Status bar | left time `14:04`; right cluster BT·Wi-Fi·HD-handset·signal·battery(red,`13%`) | white 15pt semibold; battery fill red | — | Android-class chrome; privacy green dot (≈27px) appears only while call/mic active |
| Back chevron btn | **80px circle** (≈44-47pt), `#2B2C2E` fill, white chevron glyph; 44pt+ hit | — | — | pop to thread list; haptic light |
| Name pill | h≈62-66px (≈34-36pt), r=h/2, `#2B2C2E`; avatar **circle ≈52px** (KALKI art) inset ~6px + name | bold white | `KALKI` | floating chrome — content scrolls behind; tap pill → bot about sheet; long thread scroll shows translucency |
| Overflow btn | **80px circle** `#2B2C2E` | — | `···` glyph white | action sheet (profile/mute/archive/report) |
| In-call banner | x margins 28px; r≈26px; `#2B2C2E`; h≈168px (≈92pt) | fills + hairline top/bottom | — | appears while call active in thread (this frame); else absent |
| ↳ banner avatar | 66px circle | — | a11y bot name | same art; tap = expand to full call screen |
| ↳ progress track | full-width bar, grey track (#3E3D42) + **orange fill `#FF9800`** | thin, h≈7px | — | shows call elapsed progress; no thumb/labels |
| ↳ grabber | small light pill (#6E6E73-ish), ≈75×7px, centered **under** track | drag handle | — | swipe/tap = expand back to full-screen call (Screen 2) |
| ↳ gear outline btn | ≈84px circle, thin light-grey **outline** ring + glyph | not filled | — | mid-call settings (voice/speed/lang + audio route) |
| ↳ mic outline btn | ≈84px circle, same outline style | not filled | — | in-call mute toggle |
| ↳ end-call btn | ≈84px circle **filled `#E54B4D`**, WHITE phone-down glyph | filled | — | end call; same contract as Screen 2 red button |
| Section label | centered, h≈28; **slightly tucked behind pill bottom edge** (y≈172-195) | 13px `#939393` | `Yesterday 6:28 PM` | day-boundary grouping from `createdAt`; non-interactive |
| Routine-suspension line | centered: 13pt `clock` glyph + text | dim grey `#939393`, no bubble bg | `Disabled 2 routines` | system-generated `routine.suspension` line (see component contract) |
| Bot bubble #0 (partially scrolled, in `14.04.59`) | same recipe | — | `Freezing everything now: both routines and the team, until Thursday's reset.` | bot reply to the user's confirmation; renders above the `Disabled 2 routines` line |
| Bot bubble #1 | max-width ≈ thread − 56px; **r≈26px**; pad 12/15; margins 28px | `#202020`, white 15pt/22, **bold key phrases** (`Everything is frozen`, `Thu 19 Nov at 11:25 IST`) | `Everything is frozen. Both the quota check and the daily SEO brief are paused, and the SEO team has been told to stop all work and post nothing until the reset on Thu 19 Nov at 11:25 IST. I'll answer only when you message me. When you're ready after the reset, say the word and I'll restart everything. Until then, the one thing worth doing is calling Divya Jyotish Kendra yourself.` | read-only; long-press copy/react/share; text selectable |
| Section label 2 | — | — | `Yesterday 7:24 PM` | boundary before bubble #2 |
| Bot bubble #2 | same | — | `Usage is now at 90.7%, even with everything frozen, so other apps on the same shared limit are still using it. There are no extra credits left, and at 100% every bot and routine stops until Thu 19 Nov 11:25 IST. Our side stays fully frozen. If anything else on your plan runs on this limit, pause it too so you keep some room for real emergencies.` | same; SIDDHI: render live quota meter pill inside (§Choreography) |
| Pending/typing spacer | middot `·` (partially hidden behind popover in capture frames) | dim | `·` | streaming placeholder anchor |
| **Composer — unified pill** | full width (side margins ≈28px); **h≈100px (≈54pt), r = h/2**; `#2B2C2E`; no separate bar/hairline — floats on bg over home indicator | — | — | bottom-pinned safe-area; contains EVERYTHING (＋, field, right cluster) |
| ↳ `＋` button | ≈70px filled **`#3E3D42` circle** inside pill left; white `+` | lighter than pill | — | toggle attachment popover (Screen 3); rotates 45° when open |
| ↳ Input field | flex-1; placeholder **`Ask KALKI`** dim `#939393`; 17px | no own fill (pill is the field) | — | multiline autogrow ≤5 lines; send = return-key or send-state CTA (see registry) |
| ↳ inline mic btn | ≈70px filled **`#3E3D42` circle** inside pill; mic glyph **`#A9A9AD` grey** | circle, not outline | — | tap = voice mode entry; greyed inert during capture |
| ↳ waveform CTA | ≈70px **filled** circle **`#009B59`** (idle) → **`#E54B4D`** (capture); **WHITE 5-bar** glyph | filled, prominent | — | tap = voice capture; hold = push-to-talk; release/VAD-1.2s-silence = commit; slide-up >80pt = cancel |
| ↳ *(call-active state, this capture)* | **right cluster omitted entirely** — pill shows `＋ Ask KALKI` only | — | — | right cluster returns when call ends |
| Home indicator | white-grey bar ≈195×5px, centered, y≈1585 | — | — | system chrome |

**States** — default (as above) · *empty*: no messages → centered avatar 72px + `Ask me anything about your plan` ghost + suggestion chips (SIDDHI: 3 Hindi/Hinglish chips) · *loading/streaming*: bot bubble shows shimmering 3-dot typing indicator at spacer position; input disabled w/ spinner left of mic · *error/quota 100%*: composer input replaced by banner `Paused until Thu 19 Nov 11:25 IST — Usage at 100%` + `[Notify me at reset]` btn; send disabled · *system-frozen* (this screen's raison d'être): both bubbles + chip are renderings of frozen state — SIDDHI banner component **Quota/Reset Banner** (icon `hourglass` + line + `Thu 19 Nov 11:25 IST` reset + `[Details]`) pinned under header, dismissible per-session, re-shown on cold start while `quota.frozen == true` · *in-call*: banner pinned under header pill, composer right cluster omitted · *offline*: banner `You're offline — messages will send when connected`.

**API semantics** — `channel = streamChat.channel('messaging', botChannelID)`; send: `channel.sendMessage({text, attachments[]})` optimistic-insert → server ack swaps `tempID → serverID`; bot streams via WS `message.new`/token deltas → append to bubble; typing via `channel.keystroke()`; read state on `channel.watch`; routine suspension arrives as `type:'system'` msg; quota checked in **pre-send middleware** (`GET /quota/status` cached ≤30s): `warn ≥90%` (inline amber note), `block ≥100%` (error state); push via APNs `STREAM_*` payload; tap on notification → channel deeplink.

**Edge cases** — 100% mid-stream: finish current stream, block next send · reset time in past: banner auto-clears on next quota poll · long message >4k chars: chunk & show `Continue` (not seen here) · popover open + keyboard show: popover dismisses first · Dynamic Type XL: composer grows, bubble text wraps, hit areas stay 44pt · RTL/Hindi: pill flips, chevrons mirror.

## Screen 2 — Voice / live call (14:04, status bar w/ HD-voice handset + 13% battery)
*Capture: `14.04.58.jpeg`.*
```
┌──────────────────────────────────────────┐
│ 14:04   ᛒ 〜 ✆ ▂▄▆ ▮13%                   │
│ ( ⌄ )                                    │   collapse: 80px dark circle, WHITE chevron.up
│            ⏺  (~104px circle art)         │   pulse while ringing only
│              KALKI                         │   ~20-22pt bold white
│              Calling...                    │   15px dim #939393
│ ┌──────────────────────────────────────┐ │
│ │  Voice                      Castor ⇅  │ │   card #202020, r≈20px, margins 28px
│ │  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─   │ │   hairline white@10%
│ │  Speed                        1x  ⇅  │ │   rows ≈90px (≈48-54pt) — ALL THREE rows carry up/down chevron
│ │  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─   │ │
│ │  Language                    Hindi ⇅  │ │
│ └──────────────────────────────────────┘ │
│   ( 🎤 dark )   ( ⚙ WHITE ● )    ( ✆ RED ) │  ALL ≈82-86px (≈45-47pt): dark+white mic glyph · WHITE circle BLACK gear · RED circle WHITE phone-down
│ ──────── home indicator ─────────────── │
└──────────────────────────────────────────┘
```
**Elements**
| Element | Geometry | Style | Copy / glyph | Behavior / function |
|---|---|---|---|---|
| Collapse btn | **80px circle** `#2B2C2E`, `chevron.up` WHITE | top-left below status bar | — | dismiss full-screen call → thread with **inline live-audio banner** (Screen 1 pattern); call continues in background |
| Avatar | **≈104px circle** (measured), orange-lit deity art, subtle glow | centered | — | pulse ring while ringing (not after connect); tap inert |
| Bot name | ~20-22pt bold white | centered | `KALKI` | — |
| Sub-status line | ~15px `#939393` | centered | `Calling...` | `Calling...` → `Connecting...` → timer `mm:ss` (tabular) → `Reconnecting...` → `Call ended` (VoiceSession enum) |
| Settings card | margins 28px; r≈20px; fill **`#202020`**; rows ≈**90px** (≈48-54pt, vs 60-72 hint — measured pixels win) | 3 rows × ≈90px | — | rows tap-through to pickers |
| Row: Voice | h≈90px, label white ~17pt left, right value dim `#939393` + **`chevron.up.chevron.down`** | hairline under (white@10%) | value `Castor` | voice model picker sheet (radio list, r16 top, `#1F1F1F`); persists `voice.modelID` |
| Row: Speed | same; trailing chevron **is also up/down** (corrects earlier down-only claim) | hairline under | value `1x` | speed picker; only backend-exposed speeds selectable; `1.25x` exists in SIDDHI config (observed on Edit Bot screen) |
| Row: Language | same; trailing up/down chevron | last, no divider | value `Hindi` | language picker; `hi-IN` default (Edit Bot shows Hindi); mid-call change → next turn |
| Mic btn (left) | **≈84px circle** `#2B2C2E`, WHITE mic glyph | bottom row | — | mute toggle; muted = `mic.slash` + amber tint + `Muted · ` prefix on status line |
| Gear btn (mid) | **≈84px circle WHITE** (`#FBFBFB`), **BLACK gear glyph** | primary emphasis | gear (`gearshape`) | mid-call settings sheet: audio route (Speaker/Earpiece/Bluetooth), voiceprint, end tone, voice/speed/language |
| End-call btn (right) | **≈84px circle `#E54B4D`**, WHITE phone-down glyph | filled destructive | `phone.down` | teardown; posts `Call ended · mm:ss` system line; stop AVAudioEngine/RTC |

**States** — *ringing* (default, `Calling...`, avatar pulse, end-call enabled red, mic/gear enabled) · *connecting* (`Connecting...`, 600ms watchdog → fail toast) · *active* (timer runs, all controls enabled, live amplitude ring around avatar driven by output bus) · *muted* (mic toggled) · *reconnecting* (banner `Reconnecting…`, red pulse, auto-retry ×3 then fail to thread w/ error toast) · *error* (toast `Couldn't connect — check your network` + `Retry`) · *quota-blocked* (entry button on Screen 1 disabled with lock; voice session mint returns 409 → same quota banner as Screen 1) · *empty history*: same screen, no transcript residue.

**API semantics** — `POST /voice/session {channelID}` → `{sessionID, wsURL, ephemeralToken, voice:'Castor', speed:1, language:'hi-IN'}`; audio = **WebSocket PCM16 16kHz up / Opus or PCM down** (or WebRTC if build already uses it); VAD client-side for endpointing (silence ≥1.2s → commit turn); server streams `transcript.delta` + `audio.delta`; end: `DELETE /voice/session/{id}`; usage billed to same quota bucket → may trip freeze mid-call (then server emits `quota.exhausted` → UI ends call gracefully with reset copy).

**Edge cases** — incoming call while in voice: reject w/ `Busy` · Bluetooth HFP drop: route to speaker + toast · 30s no-answer: auto-cancel → `No answer` · app backgrounded: audio session `playAndRecord` continues, UI collapses to inline banner · interruption (Siri/phone): pause, resume prompt · low battery (13%): no special behavior (battery never gates local media) but `Low Power Mode` disables haptics.

## Screen 3 — Attach menu + active voice capture (14:04)
*Capture: `14.04.59.jpeg` — thread scrolled (ghost of user's own `Yes, pause both routines and the…` scrolls behind the **translucent header + status bar**; bot bubble `Freezing everything now: both routines and the team, until Thursday's reset.` fully visible).*
```
…(same KALKI thread, chrome identical to Screen 1)…
│ Yes, pause both routines and the…        (scrolled, behind header/status bar, dimmed)
│ ┌──────────────────────────────────────┐ │
│ │ Freezing everything now: both …      │ │  bot bubble
│ └──────────────────────────────────────┘ │
│      ◷ Disabled 2 routines               │
│ …the two long bubbles (bubble 2 tail visible)… │
│ ┌─────────────────────────┐              │
│ │ Choose File              │   popover, r≈24px #2B2C2E — anchored BOTTOM-LEFT above ＋ (NOT right!)
│ │ Take Photo               │   w ≈ 430px (~235pt), 3 rows ≈84px, icons outline light-grey, labels WHITE 17pt, NO hairlines
│ │ Photo or Video           │   rows: 📁/📷 folder,camera,photo glyphs — no row separators
│ └─────────────────────────┘              │
│ (＋) Ask KALKI              (◉grey mic) (◉ RED capture w/ WHITE bars) │  both circles INSIDE unified pill
│ ──── home indicator ────                │
└──────────────────────────────────────────┘
```
**Elements**
| Element | Geometry | Style | Copy | Behavior / function |
|---|---|---|---|---|
| Thread content | unchanged | — | ghost `Yes, pause both routines and the…` at very top (behind status bar) | scrolled position mid-thread; translucent header lets it show through |
| Attach popover | **left** anchored above `＋` (x≈28); w≈**430px** (~235pt); r≈24px; fill **`#2B2C2E`** (measured); shadow+blur; vertical pad ≈18px | 3 rows ≈**84px** (≈46pt) | | appears spring 320ms scale .85→1 from anchor; dismiss = scrim tap / `＋` / Send; **no row hairlines** |
| Row 1 Choose File | h≈84px; folder outline icon ≈30px `#C7C7CC`; label WHITE ~17px | — | `Choose File` | → `UIDocumentPicker` / Storage Access Framework; upload → media bubble |
| Row 2 Take Photo | camera outline icon | — | `Take Photo` | → camera intent; compress → media bubble |
| Row 3 Photo or Video | photo-outline icon | — | `Photo or Video` | → picker (img+vid ≤10); upload → media bubble |
| `＋` (open state) | ≈70px `#3E3D42` circle, rotated 45° | — | — | tap = toggle popover |
| Inline mic circle | ≈70px `#3E3D42` circle, grey mic `#A9A9AD` glyph | — | — | inert during capture |
| **Waveform CTA — capture** | ≈70px **filled `#E54B4D`** circle (measured red, white bars glyph) | ring pulse | — | hold-to-talk seized; waveform glyph white animated at 30Hz; release/VAD ≥1.2s silence → commit; slide-up >80pt = cancel; commit = voice media message + server ASR |

**States** — popover open (idle) · popover open + capture NOT possible simultaneously (holding waveform dismisses popover) · capture active (red waveform, inline mic greyed, `Ask KALKI` placeholder replaced by `Listening…` with animated dots — required addition for clarity) · capture cancelled (slide-to-cancel) · capture too short (<0.4s → toast `Hold to talk`, discard) · upload progress (bubble progress ring) · upload fail (bubble shows `!` + Retry) · permission denied paths (camera/photos/files) → system prompts + Settings deep-link.

**API semantics** — attachments: local URL → `client.sendFile(uri, type, name)` then `sendMessage({attachments:[{type, assetURL, thumbURL, mimeType, size}]})`; camera path bypasses library; voice capture: `AVAudioSession.setCategory(.playAndRecord, mode:.voiceChat)`, 16kHz mono AAC; waveform bars = RMS of last 50ms frame; on commit: upload → server transcribes (whisper-class) → bot replies in voice mode (Screen 4 audio-tag pattern).

**Edge cases** — popover anchor offscreen on rotation → re-anchor; low storage for video → pre-check `URL.volumeAvailableCapacity`; Photos limited-library (iOS 14+) → picker works, note in alert; simultaneous capture + incoming call → capture cancelled, call takes audio session.

## Screen 4 — SIDDHI thread: image + text reply + green user bubble (14:02, battery 13%)
*Capture: `14.05.05.jpeg`.*
```
┌──────────────────────────────────────────┐
│ 14:02   ᛒ 〜 ✆ ▂▄▆ ▮13%                   │
│ (‹)  [⬡hex avatar] Siddhi      ( ••• )   │  back 80px · pill w/ hexagon avatar + bold "Siddhi" · ··· 80px
│  …scrolled text from an older msg (dim)… │  viewport top: cut-off white text behind translucent header
│                        ┌───────────┐     │
│                        │  billing   │     │  ← billing screenshot: RIGHT-aligned bare media
│                        │  screen    │     │     ≈202×460px (≈110×250pt), r≈12px, ~1px stroke
│                        └───────────┘     │
│ ┌──────────────────────────────────────┐ │
│ │ Your screenshot confirms **$5.08 in  │ │  bubble #202020 r≈26px, nearly full width (28px margins), WHITE bold-lead text
│ │ available credits, $0.57 used this   │ │
│ │ month, and 100% of Premium's weekly  │ │
│ │ included usage used, resetting 12    │ │
│ │ November.** The monthly additional   │ │
│ │ usage limit is **not set**, and auto │ │
│ │ top-up is off.                       │ │
│ │                                    ¶ │ │
│ │ The $0.57 is a usage total—not the   │ │
│ │ remaining balance or a charge        │ │
│ │ attributed to one specific action.   │ │
│ └──────────────────────────────────────┘ │
│    〜 6 credit added, balance $5.08. Usage… · 04:45   │  centered row; DIM #939393; DIM grey waveform glyph
│              Nov 8 3:58 AM                │  centered dim — BELOW the audio line
│                              ( Hi )       │  GREEN #009B59 filled CIRCLE ≈72px, WHITE bold text
│ ──────── home indicator ─────────────── │
│ (＋) Ask Siddhi        (◉grey mic) (◉ GREEN w/ white bars) │  unified pill
└──────────────────────────────────────────┘
```
**Elements**
| Element | Geometry | Style | Copy (verbatim) | Behavior / function |
|---|---|---|---|---|
| Header | as Screen 1; pill with **hexagon avatar** (gold gradient hexagon w/ teal-cyan orbital rings) + `Siddhi` | — | `Siddhi` | brand swap; same contract |
| Older message ghost | top of viewport, cut off | white text on translucent zone behind header | `…was added as usable credits or set as a spending limit. The result is still…` | scrolled state only |
| **Billing screenshot** | **right-aligned**, above the text bubble — bare image (no bubble card), ≈**202×460px** (≈110×250pt), r≈12px, ~1px stroke | — | a11y: `Billing and invoices — usage panels` | media message (user side); shows `Billing & invoices` (tabs `Overview`/`Invoices`) of `Grok Dashboard \| Cursor - …` on `grok.com`: `Premium 100% used` (`Resets 12 Nov`), `Account info $0.57 USED this month` (`Resets 1 Dec`), `Monthly additional usage limit: Not set · Edit`, `Credits available $5.08`, `Turn on auto top-up` off + `Buy credits`, `Visa **** 7028` |
| Bot bubble | **nearly full width** (margins 28px), r≈26px, fill `#202020`, white 15pt | bold lead phrases | `Your screenshot confirms $5.08 in available credits, $0.57 used this month, and 100% of Premium's weekly included usage used, resetting 12 November. The monthly additional usage limit is not set, and auto top-up is off.` | same assistant message as analysis; long-press Save/Copy/Share/React |
| Para 2 | separate paragraph in same bubble | — | `The $0.57 is a usage total—not the remaining balance or a charge attributed to one specific action.` | must not split into a second bubble |
| Audio-tag line | **full-width centered** line (not inside bubble): dim grey waveform glyph + text + trailing `· 04:45`; 13px `#939393` | glyph **#939393** — NOT green | `6 credit added, balance $5.08. Usage… · 04:45` | voice-mode reply indicator; tap toggles TTS; `04:45` inline at line end (mm:ss vs time ambiguity preserved) |
| Date label | centered | 13px dim | `Nov 8 3:58 AM` | renders BELOW the audio line (order preserved) |
| User bubble | right-aligned, **GREEN `#009B59` filled CIRCLE** for 1-char (diameter ≈72px ≈ 39pt); stadium pill only for longer text; **WHITE bold** 17pt (NOT black on green) | — | `Hi` | optimistic insert; white ticks on green; long-press Copy/Delete/React |
| Composer | as Screen 1 — unified pill, `＋` filled `#3E3D42` circle, placeholder `Ask Siddhi`, inline grey-mic circle, **green waveform CTA `#009B59` w/ white bars** | — | `Ask Siddhi` | brand swap only |

**States** — image downloading (blurred thumb + determinate progress) · image failed (`Couldn't load image — Tap to retry`) · audio playing (waveform animates, row brightens, timestamp → countdown or `04:45` frozen w/ pause glyph) · audio not loaded (row stays dim, tap re-fetch signed URL) · user-bubble send pending (opacity .75 + clock) · quota **not** blocking here (user messaging fine; bot at 100% would still reply system-frozen line) · empty/error as Screen 1.

**API semantics** — image arrives as `message.attachments[0]{type:'image', assetURL (signed, 15-min TTL)}` → download to temp → decode → measure for layout (pre-measure via thumb first to avoid reflow jump); text = same message `text` field; `audioTag` = `message.voiceReply{assetURL, durationSec, transcript}` → AVAudioPlayer; play state local only, not synced; channel watch as Screen 1; `Hi` → normal send path.

**Edge cases** — image too tall (crop to fit ≈202px width, fade bottom, tap to expand) · signed URL expired on cold start → refresh via `GET /messages/{id}/attachments/{attID}/url` · voice reply unavailable offline → row stays, tap toasts `Audio unavailable offline` · mixed Dynamic Type → image stays fixed width, text scales · pasting `Hi`-class 1-char msgs: no min-width, circle hugs glyph (user bubble is a CIRCLE).

## Shared component contracts (build once, use in both apps)
**`Composer`** — props: `placeholder:String`, `state:idle|capture|callActive|disabledQuota(resetAt)|offline|sending`, `amplitude:AsyncStream<Float>`, `onSend(text)`, `onHoldStart/onHoldEnd/onHoldCancel`, `onAttach`. Internal: text binding, 5-line autogrow, keyboard avoid via safe-area inset. Emits: `send`, `holdBegan`, `holdReleased(assetURL)`, `holdCancelled`, `attachTap`. **Unified full-round pill, h≈100px (≈54pt), r=h/2, `#2B2C2E`, side margins ≈28px, floating over the home indicator — no separate bar, no divider hairline.** Layout: [`＋` ≈70px filled `#3E3D42` circle, white plus] → [flex-1 field, placeholder dim] → [inline mic ≈70px filled `#3E3D42` circle w/ grey `#A9A9AD` glyph] → [waveform CTA ≈70px FULL circle `#009B59` idle → `#E54B4D` capture, WHITE 5-bar glyph]. **In `callActive` state the right cluster (mic circle + CTA) is OMITTED entirely** (measured 14.04.58 (1).jpeg). In `capture`: placeholder becomes `Listening…` + dots; inline mic inert. In `disabledQuota`: field replaced by banner (blocking variant) + `[Notify me at reset]`.
**`QuotaResetBanner`** — props: `usedPct:Double`, `resetAt:Date`, `frozen:Bool`, `variant:inline|blocking|systemLine`, `onDetails?`, `onNotify?`. Render: `inline` = 32px bar under header, hourglass icon + `Usage at {pct}% — resets {resetAt, EEE d MMM h:mm a}`; amber 90–99, red ≥100, persistent while `frozen`; `blocking` = composer takeover (Screen 1) + CTA; `systemLine` = the `Disabled 2 routines` shape (icon + dim 13pt, no bubble) reusable for any service auto-action (`Paused 3 automations`, `Voice disabled — quota`). Data source `GET /quota/status`, poll 30s + on `message.complete` + on app foreground. Never hardcode % or date strings.
**`SystemNoticeRow`** — props: `icon:String`, `text:String`, `timestamp?`, `onTap?`. Used for routine suspension (`Disabled 2 routines`), call-end line (`Call ended · mm:ss`), approval outcome (`Approved · 7:26 PM`), quota trace. No bubble; centered; 12pt symbol, 13pt dim text.
**`AudioTagRow`** — props: `transcript:String`, `duration:String` (`04:45`, tabular-nums), `state:idle|loading|playing|paused|failed`, `progress:Double?`, `onToggle()`, `onLongPress()`. **Centered full-width line BELOW the bot bubble** (never inside it): leading dim `waveform` glyph `#939393` (NOT green) + 1 line `transcript … · duration`, 13pt `#939393`, horizontally centered. Never rendered for user messages. Playing state: glyph bars animate; `04:45` gets pause-glyph overlay.
**`AttachmentPopover`** — props: anchor above the `＋` button, BOTTOM-LEFT (x≈28), NOT right; `items[3]` Choose File / Take Photo / Photo or Video, fixed order; `onDismiss`. w≈**430px** (~235pt), r≈24px, fill `#2B2C2E`, scrim behind, spring from anchor; **rows ≈84px, light-grey outline icons left (`#C7C7CC`), WHITE ~17pt labels, NO hairline row separators**, vertical pad ≈18px.
**`ChatBubble`** — variants: `bot` (fill `#202020`, **r≈26px**, leading, full-bleed text, selectable; optional **right-aligned bare media slot ABOVE the bubble** (Screen 4 pattern — media never inside it); optional `AudioTagRow` line BELOW bubble) · `user` (**`#009B59`**, trailing; **CIRCLE for ≤2-char texts, stadium pill otherwise**; WHITE 17pt bold; hugs) · `system` (=`SystemNoticeRow`). Long-press menu: Copy / React (bot: 👍👎) / Share / Save Image (media) / Retry (failed send).
**`ThreadHeader`** — props: `avatar:Image|HexLogo`, `title:String`, `onBack`, `onOverflow`. **Translucent floating chrome — NO full-width bar, NO hairline:** back circle 80px `#2B2C2E` white chevron → **name PILL** `#2B2C2E` (avatar ≈52px inside-left, bold white ≈17pt) → ··· circle 80px `#2B2C2E` on right. Content scrolls BEHIND the pill (scrolled text visible through header zone).

## Global state matrix (all 4 screens)
| State | Scr 1 thread | Scr 2 voice | Scr 3 attach+capture | Scr 4 image reply |
|---|---|---|---|---|
| default / idle | ✓ | ✓ (Calling…) | ✓ (popover open) | ✓ |
| loading / streaming | typing dots at spacer | Connecting… watchdog 600ms | capture → Listening… | image decode shimmer |
| empty (no history) | avatar+chips ghost | same screen, no residue | same | same |
| error — network | offline banner, queue sends | `Couldn't connect` + Retry | upload fail → Retry bubble | image fail → tap retry; voice-tag grey |
| error — quota 100% | composer blocked banner | session mint 409 → same banner + disabled entry | capture allowed but send blocked → red CTA shakes, toast | ✓ (send blocked; reading ok) |
| system-frozen | bubbles + `Disabled 2 routines` render frozen state | voice disabled till reset | banner persists; attach ok | banner persists |
| permission denied | — | mic denied → `Mic access needed` + Settings | camera/photos/files → Settings deep-link | media save denied → toast |
| offline | ✓ | auto-end + `You're offline` | uploads pause w/ resume | attachments show cached thumbs |

## SIDDHI component map (rebuild targets)
Grok Bot → SIDDHI (proposal, confirm against `siddhi-ai/` + `app/`): `ChatThreadScreen→ChatThread` · `Composer→sid-Composer` · `QuotaResetBanner→sid-QuotaBanner` · `SystemNoticeRow→sid-SystemLine` · `VoiceCallScreen→sid-LiveCall` · `AttachmentPopover→sid-AttachMenu` · `AudioTagRow→sid-VoiceReplyRow` · `ChatBubble→sid-Bubble` · `ThreadHeader→sid-ThreadHeader` · `HexaLogo(gold/teal)→already exists (Screen 4 art)` · quota API contract `GET /quota/status` shared with marketplace cards & approval inbox.

## Screen 2 picker sheets (Voice / Speed / Language — shared bottom-sheet)
Anatomy: half-sheet, top corners r=16, `#1F1F1F`, grabber 36×5 `rgba(255,255,255,.25)`, title 13pt caps dim (`VOICE` / `SPEED` / `LANGUAGE`), 16pt side padding, list of radio rows h=56: 17pt primary label left + right `checkmark` (green `#009B59`) on selected row; rows >4 scroll; footer 12pt dim note (`Voice applies from the next reply`); scrim tap / swipe-down dismiss; selection persists instantly (`PATCH /me/voice`) — no Done button. Voice row sets avatar glow hue? **No** — art stays fixed. Language change mid-call: toast `Language applies next turn`.

## Bot bubble anatomy (shared, Screen 1 & 4)
```
┌─ bubble (#202020, r≈26px, TL corner 2px) ─────────────┐
│ pad 12/15                                             │
│ text block: 15pt/22, para gap 10, selectable          │
│ [bold key phrases in white]                           │
└───────────────────────────────────────────────────────┘

[media slot OUTSIDE/ABOVE the bubble (Screen 4):        ]
[right-aligned, ≈202×460px, r≈12px, bare — never inside ]

〜 transcript … · 04:45   (centered, dim #939393, below)
```
Bot bubbles nearly full-width (margins 28px). MEDIA renders RIGHT-aligned outside/above the bubble — do not place media inside bot bubbles. Timestamps live in section labels, not bubbles. Tap: none; long-press: context menu; text selection handles range ops.

## Interaction choreography
1. **Send → stream.** tap send → optimistic green bubble (temp id, sending tick) → `channel.sendMessage` → on ack, reconcile; bot events: `message.new` → create bubble w/ typing dots → `token.delta`*n → append to text attr → `message.complete` → final markdown render + any `voiceReply` attaches audio-tag row → receipt `read` flips checks. Latency budgets: ack <250ms, first token <1.5s; timeout 8s → `Sending failed` inline w/ Retry.
2. **Tap-approve.** (Screen 1 family) Messages may carry `action` rows: `[Approve] [Reject]` (green/outline) below bubble when bot requests confirmation (e.g., restart routines). Tap → `POST /approvals/{id}/decision` → buttons collapse to one-line system row `Approved · 7:26 PM` (or `Rejected`), idempotent, optimistic. Dismiss = no decision (no timeout auto-approve). This is the **same approval contract** SIDDHI reuses for Action/WhatsApp close approvals.
3. **Quota/Reset Banner** (`Quota/Reset Banner` — reusable). Source of truth `GET /quota/status → {usedPct, usedCredits, limitCredits, resetAt, frozen, voiceEnabled}`. Renders: Screen 1 system chip/bubbles (full-frozen copy), Screen 1 composer banner (100% blocked), Screen 2 entry gating, marketplace/cards contexts (compact variant). Variants: `inline` (thin bar under header, icon + `Usage at 90.7% — resets Thu 19 Nov 11:25 IST` + chevron → detail sheet w/ meter + `[Manage usage] [Notify me]`), `blocking` (composer replaced), `system-line` (the `Disabled 2 routines` pattern for any service auto-action). Non-dismissible while `frozen==true`; amber at 90–99%, red at ≥100%.
4. **Image flow.** bubble with image + text = **single** assistant message (attachments + text) → never split; analysis streams token-wise *after* image renders (image cached → zero CLS); audio-tag row mounts with message (not after stream completes) using streamed `voiceReply.meta{duration}` if present.
5. **Voice round-trip.** hold `＋`-adjacent waveform (or inline mic) → session mint → PCM stream → VAD endpoint → server ASR → LLM → TTS `audio.delta` chunks play-through with jitter buffer → on complete: transcript committed as **user message? No — assistant reply + voiceReply**: user's spoken turn appears as text bubble (ASR text) + bot bubble with `voiceReply` audio-tag. End-call (Screen 2) → `Call ended · mm:ss` system line; reply within quota even when frozen? **No**: frozen blocks LLM turns too; session mint must check quota first (409 → banner).
6. **Frozen + user messages.** In frozen state user may still send; bot responds *only* with the frozen script; no tool calls/routine restarts without explicit post-reset confirmation (tap-approve).

## Function registry (single source of truth for rebuild)
ID → responsibility → API/event. Every tappable element maps to exactly one ID.
| ID | Screen | Responsibility | Wire/event |
|---|---|---|---|
| `NAV-BACK` | 1,4 | pop thread | nav stack; analytics `thread_back` |
| `NAV-OVERFLOW` | 1,4 | action sheet (profile/mute/archive/report/export) | `sheet.overflow` |
| `HDR-AVATAR` | 1,4 | bot about/profile sheet | `profile.open` |
| `SYS-ROUTINE-SUSP` | 1 | render + tap-through routines audit sheet | system msg `routine.suspension` → `routines.sheet` |
| `SECT-LABEL` | 1,4 | day-boundary grouping render (non-interactive) | local date math on `createdAt` |
| `BOT-BUBBLE-MENU` | 1,4 | long-press: copy/react/share/save-image | clipboard; `message.react` |
| `MEDIA-VIEWER` | 4 | tap screenshot → fullscreen zoomable viewer + share | QLPreview; `media.open` |
| `AUDIO-TAG-PLAY` | 4 | toggle play/pause of voice-reply audio | `AVAudioPlayer`; signed URL fetch on miss; `audio.play{messageID}` |
| `AUDIO-TAG-HOLD` | 4 | expand progress scrubber + transcript | local only |
| `CMP-ATTACH` | 1,3,4 | toggle attach popover (rot 45°) | `attach.open/close` |
| `ATTACH-FILE` | 3 | pick arbitrary file → upload → media bubble | `UIDocumentPicker` → `sendFile` |
| `ATTACH-CAMERA` | 3 | camera capture → compress → media bubble | `UIImagePicker(.camera)` |
| `ATTACH-PHOTO-VIDEO` | 3 | library picker (img+vid, ≤10, ≤60s) | `PHPicker` → compress → `sendFile` |
| `CMP-INPUT` | 1,3,4 | multiline text entry, 5-line autogrow | `channel.keystroke` throttle 1s |
| `CMP-SENDBUTTON*` | 1,3,4 | (no dedicated paper-plane in Grok builds) — waveform CTA is voice-only when field empty, becomes **send-arrow when text non-empty**; send otherwise fires from keyboard return-key | `sendMessage` |
| `CMP-MIC-INLINE` | 1,3,4 | tap = enter voice mode; greyed during capture | `voice.entry` |
| `CMP-HOLD` | 1,3,4 | hold-to-talk: record → amplitude → release/VAD → upload as voice message | `AVAudioEngine` tap → `sendFile(aac)` → `voice.captured{durMs}` |
| `CMP-HOLD-CANCEL` | 3 | slide-up cancel >80pt or release <0.4s | discard buffer; `voice.cancelled` |
| `QUOTA-BANNER` | 1,2,3,4 | render frozen/90/100 states; CTA notify | `GET /quota/status`; `quota.notified` |
| `APPROVE-ACT` | 1 | approve/reject inline action rows; collapse to system line | `POST /approvals/{id}/decision` (idempotent) |
| `VOICE-COLLAPSE` | 2 | minimize call → thread + inline live banner | `voice.minimized` |
| `CALL-BANNER-EXPAND` | 1 | tap in-call banner → re-expand full call screen | `voice.expand` |
| `VOICE-AVATAR` | 2 | ring pulse; connected amplitude ring | local anim |
| `VOICE-PICK-VOICE` | 2 | bottom-sheet radio list of voices; persist | `PATCH /me/voice {model}` |
| `VOICE-PICK-SPEED` | 2 | speed sheet (backend-exposed set; `1x` shown) | `PATCH /me/voice {speed}` |
| `VOICE-PICK-LANG` | 2 | language sheet (`Hindi` shown; set from server) | `PATCH /me/voice {language}`; mid-call re-negotiate next turn |
| `VOICE-MUTE` | 2 | toggle mic mute (`mic.slash`) | `session.mute(bool)` |
| `VOICE-GEAR` | 2 | mid-call settings sheet (audio route, voiceprint, end tone) | sheet; `PATCH /me/voice` |
| `VOICE-END` | 2 | teardown: stop engine, flush transcript, post `Call ended · mm:ss` | `DELETE /voice/session/{id}`; `voice.ended{durSec}` |

\*Single send-glyph decision required from lead: either (a) keep Grok layout with **no** send button — voice CTA becomes arrow when text present — or (b) add explicit 34pt send arrow replacing waveform CTA only when field non-empty. Grok screens show waveform CTA always filled; spec preserves that, with (b) recommended for SIDDHI.

## Accessibility & Dynamic Type
- VoiceOver order: header(back→avatar→title→overflow) → section labels → bubbles (text; bubble 1/2 read as multi-para) → system rows → composer (＋, field, mic, waveform) → on call screen: collapse → avatar("KALKI, calling") → status line → 4 rows → mic/gear/end.
- Labels: `Ask Siddhi, text field` · `Send message, button` · `Hold to talk, button, hold to record` · waveform CTA hint `Double-tap to start voice mode. Touch and hold to record.` · end-call `End call, button` (red = destructive → `accessibilityTraits = .button` + confirm haptic).
- Contrast: `#939393` on `#151515` ≈ 5.7:1 ✓ AA · `#009B59` on black ≈ 5.8:1 ✓ · **WHITE on `#009B59` ≈ 3.6:1 → AA large-text ONLY ⇒ user bubble text must be ≥17pt bold (or SIDDHI adopts `#00804C` for the fill; flag to lead)** · `#E54B4D` on black ≈ 5.4:1 ✓ · `#FF9800` on black ≈ 8.5:1 ✓
- Dynamic Type: text scales to XXL; layout switches: composer pill grows, voice-card rows keep measured ≈90px floor (no hard 64pt clamp), bubble max-width 92% at AX4; images stay fixed; hit targets never scale below 44pt.
- Reduce Motion: kill avatar pulse, popover spring (fade .18s), waveform smoothing off. Reduce Transparency: materials → solid `#151515`/`#202020`.

## Analytics & telemetry (minimum)
`thread_open{bot}` · `msg_send{lenChars,hasAttachment}` · `msg_stream_ttft{ms}` · `msg_complete{tokens}` · `send_blocked_quota{pct}` · `quota_banner_shown{variant,pct}` · `quota_notify_tapped` · `routine_suspension_viewed` · `attach_menu_open` · `attach_source{file|camera|library}` · `attachment_upload{type,bytes,durMs,result}` · `voice_hold_start/_end{durMs,cancelled,silence_auto_stop}` · `voice_mode_enter` · `voice_call_state{ringing|active|reconnecting|ended,durSec}` · `call_banner_shown` · `call_banner_tap` · `voice_mute_toggle{on}` · `voice_pick_voice|speed|language{value}` · `media_open` · `audio_tag_play{messageID}` · `approval_decision{action:approve|reject,latencyMs}` · `screen_battery{pct}` (correlate funnel with battery band — 13% is the capture device's constant condition, not a behavior signal; never treat as causal).

## What we reuse verbatim vs change for SIDDHI
**Reuse verbatim:** layout grids & ASCII wireframes above; token set (rename to `sid.*`); radius scale 12/16/18/20/22/26/full; 44pt hit areas; home-indicator + translucent-floating-header pattern; composer anatomy & hold-to-talk state machine (green→red); `SystemNoticeRow`; **Quota/Reset Banner** component + 3 variants; popover pattern (r≈24px, **left-anchored above ＋**, scrim dim, spring from anchor); state matrix & edge-case lists per screen; function map (Stream Chat channels, pre-send quota middleware, VoiceSession state enum, VAD timings: hold-min 0.4s, silence 1.2s, max 120s); section-label day grouping; audio-tag row component (centered, dim).
**Change for SIDDHI (never ship Grok/KALKI strings):** brand `KALKI`→`SIDDHI`, placeholder `Ask KALKI`→`Ask Siddhi`; avatar art → gold-teal hexagon (Screen 4 art is already SIDDHI's); title font stays 17/20 bold; violet→gold-teal accent re-tint (waveform CTA stays green=go, red=stop); bot name in headers, voice name `Castor` → our voice roster from backend (keep UI contract: Voice/Speed/Language rows identical); all quota copy verbatim structure but reset date/percents **server-driven, never hardcoded**; `Divya Jyotish Kendra`-style persona lines → SIDDHI persona (Hindi/Hinglish, merchant-ops tone); routine suspension → SIDDHI equivalent (`Disabled 2 automations` pattern, keep icon + dim style); status-bar/gesture/home-indicator = TARGET-PLATFORM natives (our captures are Android-class; an iOS build draws its own) — never fake OS glyphs; deeplinks/approvals → SIDDHI ApprovalGate contract (INTERNAL-BLUEPRINT).
**Capture-hardware/chrome notes:** on-disk frames are Android-class chrome — red-fill battery + white `13%`, HD-voice handset glyph, translucent status area, gesture bar, home indicator ≈195×5px. An iOS rebuild must match its own platform conventions for those elements, never copy these glyphs. **SIDDHI observed config (14.05.02 (1).jpeg, Edit Bot): Voice `Ursa`, Speed `1.25x`, Language `Hindi`** — observed values to confirm with lead, not a spec mandate; SIDDHI's config screen is the reference for our defaults. Toggle-ON and the CTA green are the same token family (`#009B59`); destructive TEXT links on dark sheets are salmon `#EA9A9A`.
**Do not invent:** no new numbers, dates, prices, SKUs, or voice names. Anything not visible on screens 1–4 is marked `server-driven` or `decision needed`.
**Open decisions (flag to lead):** (a) `04:45` = duration vs wall-time — confirm backend field; (b) frozen banner copy localization (Hindi string set); (c) whether Screen 2 `Castor` ships in SIDDHI or stays placeholder; (d) white on `#009B59` = 3.6:1 → AA large-text only: user bubble must stay ≥17pt bold or SIDDHI adopts `#00804C` — flag to lead; (e) brief claimed voice-card rows 60-72pt, pixels measure ≈90px (≈48-54pt @1.83px/pt) — confirm device class / px-to-pt conversion target with lead; (f) measured card fill `#202020` vs pill/popover `#2B2C2E` (split kept — spec-d's single surface token can't match both); (g) send-glyph footnote (`CMP-SENDBUTTON`); (h) billing screenshot is a USER-side bare media right-aligned above the bot's text bubble — brief stated image inside a bot bubble; pixels win, but confirm message-ordering model with lead.
