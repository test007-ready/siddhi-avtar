# Kalki Siddhi — Conversation Workflow & Video Map

Voice-only Hindi AI avatar. Zero-cost, client-side, no API keys. Browser STT (Web Speech
API) + browser TTS (SpeechSynthesis) + 14 pre-recorded muted avatar clips.

## Realtime pipeline (what happens when a user arrives)

1. **Landing** — avatar loops `v01_base_idle` (IDLE). Start button visible. Nothing is
   recorded, no mic permission yet.
2. **Tap "सिद्धि से बात करें"** — one user gesture unlocks everything:
   - `warmUp()` primes the TTS audio pipeline (silent utterance) so the first real line is
     not blocked by autoplay policy.
   - `startConversation()` → GREET clip plays + greeting is spoken.
   - `startSession()` → mic permission requested (Permissions API pre-check first, so a
     denied state never triggers a browser violation log), then STT + energy VAD start.
3. **Avatar speaks** — TTS splits the script into sentence chunks (Chrome cuts utterances
   >15s, so chunking keeps playback smooth). A keep-alive `pause()/resume()` every 8s
   prevents Chromium stalling. If the spoken line is longer than the ~6s clip, the clip
   **loops in place** (speaking-continuation) instead of snapping to idle.
4. **User speaks (barge-in)** — the moment VAD/interim detects speech, TTS is cancelled and
   the avatar switches to LISTENING. Interim transcript shows live.
5. **Final transcript** — pushed to a queue, processed one item at a time (200ms spacing).
   STT auto-restarts with exponential backoff (100ms → 3.2s) after every `onend`.
6. **Decision** — objection patterns are checked first (price/time/trust, weight 100), then
   funnel patterns, then the step script. Winning clip + emotion + Hindi line are returned.
7. **Inactivity** — 12s of silence fires a NUDGE clip + line.
8. **Capture** — a valid 10-digit number submits the lead, plays THANKS, and moves to SUCCESS.

## Clip inventory (14 clips)

| Clip | File | Dur | Category |
|------|------|-----|----------|
| IDLE / LISTEN | v01_base_idle | 3.9s | Base (loops) |
| THINK / CLARIFY | v03_base_think | 3.9s | Base (loops) |
| GREET / THANKS | v04_fn_greet | 6.0s | Funnel |
| BIZ | v05_fn_biz | 3.9s | Funnel |
| CHEER | v06_fn_cheer | 6.0s | Funnel |
| POINT | v07_fn_point | 6.0s | Funnel |
| VISION | v09_spk_vision | 6.0s | Speak |
| EMPATHY | v10_spk_empathy | 6.0s | Speak |
| FIRM / NOD | v11_spk_firm | 6.0s | Speak |
| NUDGE | v14_rx_nudge | 6.0s | React |
| EXIT | v15_rx_exit | 6.0s | React |
| PRICE | v16_obj_price | 6.0s | Objection |
| TIME | v17_obj_time | 6.0s | Objection |
| TRUST | v18_obj_trust | 6.0s | Objection |

## Scenario → video → speech matrix

| # | Scenario | Phase | Clip | Emotion | Spoken line (abridged) |
|---|----------|-------|------|---------|------------------------|
| 0 | User arrives / greeting | GREETING | GREET | warm | "नमस्ते! मैं सिद्धि हूँ… क्या आपका शुभ नाम जान सकती हूँ?" |
| 1 | Got name → ask business | ASKING_BUSINESS | BIZ | warm | "स्वागत है {name} जी! आपकी कंपनी का नाम और फील्ड?" |
| 2 | Got business → qualify | QUALIFYING | CHEER | excited | "अरे वाह! शानदार सेक्टर… हम 35+ सर्विसेज देते हैं, क्या चाहिए?" |
| 3 | Qualify → ask phone | CAPTURING_PHONE | POINT | warm | "सही सॉल्यूशन मैच कर रही हूँ… WhatsApp नंबर बताइए!" |
| 4 | Got phone → success | SUCCESS | THANKS | warm | "धन्यवाद {name} जी! टीम 24 घंटे में प्रपोजल भेजेगी।" |
| — | Name/phone unclear | * | CLARIFY | neutral | "माफ़ कीजिए, दोबारा बता सकते हैं?" |
| — | 12s silence | * | NUDGE | warm | "कुछ पूछना चाहते हैं? बस बोलिए!" |
| — | Price objection | * | PRICE | reassuring | "शुरुआत पारदर्शी रेट से — डिजाइन ₹299, AI बॉट्स ₹7,999…" |
| — | Time objection | * | TIME | confident | "महीनों बर्बाद नहीं करते — पक्की डिलीवरी डेट 24 घंटे में।" |
| — | Trust objection | * | TRUST | reassuring | "इंदौर से पूरे भारत में… डेटा 100% सेफ, DPDP एक्ट पालन।" |
| — | User says yes/ok | * | NOD | warm | "बहुत बढ़िया! आगे बढ़ते हैं।" |
| — | User says no | * | EMPATHY | empathetic | "कोई बात नहीं! जब तैयार हों, हम यहीं हैं।" |
| — | Asks what/how | * | VISION | confident | "35+ सर्विसेज — AI बॉट्स, वेबसाइट, SEO, ऐप, ऑटोमेशन…" |
| — | Off-script / chat | FALLBACK_CHAT | (emotion loop) | varies | Agnes AI response, avatar loops emotion-matched clip |
| — | Bye / restart | SUCCESS→INIT | THANKS/EXIT | warm | farewell, then reset to IDLE |

## Emotion → speaking-loop clip (for TTS longer than the clip)

`confident`→POINT · `excited`→CHEER · `empathetic`/`reassuring`→EMPATHY · `warm`→GREET ·
`urgent`→POINT · `neutral`→IDLE. While TTS is active and a `once` clip reaches its end, the
player re-loops the same clip so lip movement continues; when TTS ends the orchestrator
transitions to IDLE.
