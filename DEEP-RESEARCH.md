# Rahu â€” Deep Research & Industry Architecture (Nov 2026)

Status: research complete; phone disconnected â€” all on-device steps are staged and
marked for device verification on reconnect. Nothing in this doc ships unverified.

---

## 1. Where we stand today (baseline)

| Layer | Today | Industry-grade target |
|---|---|---|
| LLM | Dolphin3.0-Qwen2.5-3B Q4_K_M (~397 MB), llama.cpp on-device, prefix-KV cache, greedy | Keep llama.cpp; model identical; add **Speculative decoding small drafter** â¬œ later |
| STT | Google SpeechRecognizer (OEM-dependent, network fallback) | **sherpa-onnx streaming zipformer** (bundled, offline, no keys) |
| Wake word | Power-button/gesture (VoiceInteractionService, done) + experimental SR loop | **sherpa-onnx KWS** ("hey rahu", transducer 3M, bundled AAR + ~3 MB keywords model) |
| TTS | Android TextToSpeech (system voices) | **Piper/VITS via sherpa-onnx** (bundled voice, downloadable, offline) â¬œ v1.3 |
| Orchestration | JS ReAct loop + hardcoded playbooks | Keep â€” this is the correct architecture for 3B |
| Contacts | New: ContactsContract lookup skeleton | Ship (CRUD verify on reconnect) |
| Distribution | APK + HF model, ~16 MB | Fine; KWS/ASR bundle adds ~15â€“25 MB |

Callouts:
- "App is 16 MB only" â€” correct, and misleading: **bundling beats size**. We'll SHIP
  sherpa-onnx AAR + KWS model inside the APK. No downloads, no keys, works locked.
- Porcupine is best-quality KWS but is a **proprietary key-bound** SDK â€” rejected for
  a free, self-owned distribution.
- microWakeWord is excellent but has no "hey rahu" model; training one is real work
  (piper-sample-generator â†’ augment â†’ train) and models can regress on device mics.

## 2. Chosen bundled open-source stack

| Component | License | Size | Role | Notes |
|---|---|---|---|---|
| llama.cpp (existing) | MIT | ~50 MB build | LLM engine | Prefix-KV cache; greedy decode; keep |
| **sherpa-onnx** | Apache-2.0 | AAR â‰ˆ 8â€“12 MB | STT + KWS + VAD | k2-fsa; no keys; CPU provider; arch arm64-v8a first |
| **sherpa-onnx-kws-zipformer-en-3M** | Apache-2.0 | ~3â€“4 MB | Wake "hey rahu" | English, custom `keywords.txt` (`hey/0.9/1.8,rahu/1.5/1.5` style scoring) |
| **Silero VAD** (via sherpa-onnx) | MIT | ~2 MB | Speech gating for hotword path | Runs always-on at <1% CPU; gates KWSâ†’cheap CPU |
| **Piper/VITS voice** | MIT (voice-dependent) | 30â€“60 MB (download) | Premium natural TTS | v1.3, optional language pack |
| whisper.cpp | MIT | (fallback) | 2-pass ASR polish | if zipformer ASR quality insufficient |

Principles (the "industry way"):
1. **Short-circuit before the brain** â€” playbooks > classifier > ReAct. Already shipped.
2. **Gate expensive work on VAD** â€” a 3M KWS runs always-on at ~0.2 W; only VAD-verified
   speech hits ASR/LLM. (This is exactly how Google/Samsung do it: DSP gate â†’ ASR.)
3. **New hot path, new test harness** â€” every bundled engine gets a smoke test on reconnect.

## 3. Voice-over-lock / hands-free: what the OS really permits

| Mechanism | Consent model | On lock screen | To user |
|---|---|---|---|
| VoiceInteractionService + `supportsLaunchVoiceAssistFromKeyguard` | Settings â†’ Default assistant app (one tap) | âœ… AOSP-supported | Implemented (`RahuVoiceInteractionSession.kt`) |
| Hotword service (FOREGROUND_SERVICE_MICROPHONE) | Toggle in Settings + visible notification | âš  works on most devices; OEM-dependent | Implemented (`HotwordService.kt`, SR-based); **upgrade to KWS** (below) |
| Real DSP hotword ("hey google"-grade) | Not exposed to third parties | âŒ | Impossible without HAL/DSP privileges |
| KWS wake â†’ full unlock â†’ pending command | Toggle | âœ…/âš  | Files present; device-verify on reconnect |

Honest promise to users: power-button (or assistant gesture) works locked **100%**;
"Hey Rahu" works screen-on and most locked screens; on Oppo/ColorOS with
aggressive battery management the user must set Rahu to *Don't optimize / Allow
background* (one tap in battery settings, we'll deep-link it).

## 4. WhatsApp / phone relaxation â€” the actual end state

| Approach | Sends? | Risk | Status |
|---|---|---|---|
| wa.me deep link â†’ user taps Send | No | Zero | shipped âœ… |
| wa.me deep link â†’ accessibility taps `com.whatsapp:id/send` | **Yes** | App is a personal-use automation tool; Meta ToS gray; rate-limit yourself | **this build** âœ…
| Business Cloud API | **Yes** | Officially sanctioned; needs Meta Business app + verified number + fees | v1.4 (requires user's business credentials) |

Auto-send is always preceded by an approval card in manual/auto mode; in full
access it sends immediately. Batch outbound to unknown numbers is exactly what
Meta bans â€” Rahu should never run bulk sends; gate it in code (max 1 prospect
per approval, no looping over contact lists).

## 5. End-to-end architecture (target)

```
â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Android (on-device, offline) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
â”‚  Wake â”€â”€ KWS (sherpa-onnx, zipformer 3M) â”€â”€â–º VAD gate â†’ STT stream          â”‚
â”‚     â”‚                                                       â”‚                 â”‚
â”‚     â–¼                                                       â–¼                 â”‚
â”‚  VoiceInteractionSession (keyguard)                 Session / hotword svc   â”‚
â”‚     â”‚ "check notifications"                                  â”‚                â”‚
â”‚     â–¼                                                       â–¼                 â”‚
â”‚  NotificationReadout (captured ring) â—„â”€â”€â”€â”€ NotificationListenerService       â”‚
â”‚     â”‚                                                       â”‚                 â”‚
â”‚     â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â–º JS chat (CapacitorWebView) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜               â”‚
â”‚                    ReAct/playbook loop â†’ approvals â†’ accessibility          â”‚
â”‚                    (tree capture â†’ tap â†’ WhatsApp send â†’ notification)       â”‚
â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
                                  â”‚ (optional, when phone is just a window)
                                  â–¼
   â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Companion backend (Cloudflare Workers, free tier) â”€â”€â”€â”€â”€â”€â”€â”
   â”‚  web (Pages/Workers static)  +  grammY Telegram bot  +  Hono API         â”‚
   â”‚  /api/apk (redirect) Â· /api/waitlist Â· /api/feedback Â· /chat (FAQ)       â”‚
   â”‚  D1 (SQLite) for: waitlist, APK download counters, feedback              â”‚
   â”‚  No PII beyond Telegram chat_id + explicit opt-in                        â”‚
   â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
```

## 6. Backend bot â€” recommendation (needs your decision)

**Don't build the companion yet.** Build what the distribution needs today:

1. **v1.3 (this sprint)** â€” landing site APK link + Telegram bot that does 3 things:
   (a) answers "how do I install" (FAQ trained on one system prompt),
   (b) sends the APK link + SHA-256,
   (c) captures waitlist/feedback into D1.
   Stack: Workers + Hono + grammY + D1. ~300 LOC, free forever, ~10ms cold start.
   Replaces manual APK texting; makes "free distribution" actually know who installed.
2. **v1.4 (later)** â€” personal companion: same bot + one private `chat_id` talking
   to the same Rahu mind (tool-gated: APK stats, waitlist, feedback export,
   broadcast to channel). Uses Workers AI Llama-3.2-3B for FAQ answers (free tier).
   
Do NOT: Man-make a self-hosted n8n/VPS for this â€” overkill, more ops surface,
worse privacy story. Do NOT let the bot touch the phone. The bot is a **storefront
and support desk**, never a device controller.

## 7. Performance notes (honest)

- Benchmarked-ish today: 8â€“15 tok/s on MT6878, prefix cache removes 60â€“80% of
  prefill. Real "under ms" is physically impossible on this silicon; anything
  promising it is a template response, not engineering.
- sherpa-onnx KWS consumes ~0.2 W always-on â†’ toggle default OFF, battery cost
  is yours to choose.
- WhatsApp auto-send: IDs can move (WhatsApp updates) â†’ auto-send has a 6s
  timeout then falls back to a notification that opens WhatsApp for a manual tap.

## 8. What ships in the next APK (current status)

Shipped in the working tree (needs phone reconnection for the on-device checklist):

JS/Capacitor:
- âœ… Streaming UI (tokens, cursor, fold-in)
- âœ… wa_message contacts lookup + ask-number + pending state
- âœ… Auto-send via UI-tree tap with approval gate
- âœ… Contact-permission request flow (Settings â†’ Voice assistant)
- âœ… Pending-command drain in App (auto-send of voice-forwarded tasks)
- âœ… Native contacts lookup (ContactsPlugin, READ_CONTACTS gated)
- âœ… Settings voice section (assistant + hotword + contacts buttons)

Native:
- âœ… Voice assistant over keyguard (VoiceInteractionService + session + layout)
- âœ… Always-on hotword service â€” **now sherpa-onnx KWS** (bundled `kws/` assets + arm64 AAR libs in `app/src/main/jniLibs`, classes jar in `app/libs/`), recognizer-loop fallback if the KWS can't initialize on-device
- ðŸ“± UNVERIFIED ON DEVICE: everything voice/KWS above needs reconnection checklist (mic tap, lock-screen invoke, verify KWS wake at arm64)
- â¬œ Piper TTS (v1.3)
- â¬œ Piper voice downloads, push updates

Backend (done):
- âœ… `bot/` â€” Telegram companion bot (Workers + plain fetch, zero npm): /start, /download, /help FAQ, /join + /leave waitlist + /feedback â†’ D1, /api/stats. Deploy in ~5 min (bot/README.md)
- âœ… Landing page: "Get it on Telegram â†’" CTAs; `web/dist` in sync with the current SHA-256

On-device checklist for reconnect:
1. `adb install --no-streaming -r`, launch, model loads, "100% local" badge
2. "send message Jerry" â†’ contacts lookup â†’ found? draft â†’ approve â†’ auto-send
3. Settings â†’ Voice assistant â†’ "Hey Rahu" start â†’ speak wake word â†’ verify logcat `rahu-hotword` and notification read-aloud
4. Set Rahu as Digital assistant (Settings), lock, hold power â†’ say "check notifications"
5. `adb shell settings get secure voice_interaction_service` to confirm after manual toggle


