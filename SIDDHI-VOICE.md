# SIDDHI — Voice Handbook (Edge Voice + Sarvam, verified 2026-11-15)

> **Goal:** GroBot-style live calls with Samyama and the eight specialists — on-device-first, zero egress for the base stack, native Hindi/Hinglish/English.

## Engine map

| Engine | License | Where | Latency | Emotion | Use for |
|---|---|---|---|---|---|
| **edge-tts** (Microsoft) | free | cloud, ₹0 | fast (1–2 s) | ◐ via SSML `rate`/`pitch` | Default demo voice — `hi-IN-SwaraNeural`, `hi-IN-MadhurNeural`, `en-IN-NeerjaNeural` |
| **piper** (rhasspy/piper-voices) | MIT | **fully local** | <300 ms CPU | ✖ | Fallback / offline / privacy — `hi_IN-priyamvada/pratham`, `en_US-lessac` |
| **faster-whisper `base`** | MIT | **fully local** | int8 CPU | — | STT — Devanagari + English auto-detect, VAD, 8 kHz-friendly |
| **chatterbox** (Resemble AI) | MIT | **fully local** (lazy first-use weights ~1.5 GB) | slow first call, ok after | ✅ `exaggeration` 0.25–2.0 | **The emotional voice** for "wow" moments — `engine=chatterbox&exaggeration=0.7` |
| **Sarvam Saara v4 (STT)** | cloud, header key | `api.sarvam.ai` | fast | — | Production STT once owner's key is in (`.env`) — Hindi-first |
| **Sarvam Bulbul v4-flash (TTS)** | cloud | `api.sarvam.ai` | fast | ✅ temperature 0.65, `ritu_hi_customer_warm` etc. | Production "humanistic" Hindi — 200+ persona voices |

## Env (in `/opt/siddhi-ai/.env`, chmod 600 — never committed, never printed)
- `SARVAM_API_KEY` — set ✓ (owner). Enables `engine: sarvam` endpoints.
- `SARVAM_TTS_MODEL` (default `bulbul:v4-flash`), `SARVAM_TTS_SPEAKER` (default `ritu_hi_customer_warm`), `SARVAM_TTS_TEMPERATURE` default 0.65.
- `SIDDHI_STT_MODEL` default `base`.

## Endpoints (all through siddhi-api :3012)
- `GET  /api/voice/engines` — what's wired, hints.
- `GET  /api/voice/catalog` — per-engine voices for the employee picker (console dropdown).
- `POST /api/voice/stt` — audio (JSON `{audio_base64, mime, filename, lang}`) → `{text, language, engine}` (Sarvam → fallback local whisper).
- `POST /api/voice/tts` — `{text, lang, engine, voice, rate, pitch, speaker?, temperature?}` → `audio/wav` (playable direct).
- `POST /api/voice/converse` — full turn: audio → STT → brain → per-employee voice reply → `{transcript, reply, provider, stt, tts, voice_id, audio_wav_base64}`.

## Per-employee voices (shipped, migration 010)
Every employee in `siddhi_employees` now carries `voice_id` + `voice_lang`. SAMYAMA→edge:hi-IN-SwaraNeural, KALKI→Madhur, ANIMA/LAGHIMA/PRAPTI/VASHITVA→Neerja-en, GARIMA/PRAKAMYA/ISHITVA→Swara, MAHIMA→Madhur. Assignments persist via the employee profile "Voice — this employee's voice in calls" dropdown (`/api/employees/save`).

## Live call UX
Console `/app/` → rail **📞 Call** → overlay with animated orb → mic record (MediaRecorder) → tap **⏹** to stop → transcript + Samyama's reply in its assigned voice, played back inline.

## Owner steps
1. `docker compose build siddhi-voice siddhi-chatterbox siddhi-api` → `up -d` (done if you're reading this).
2. First chatterbox `/tts` call: downloads ~1.5 GB weights to `chatterbox_cache` volume (one-time, then cached).
3. Sarvam quality check: `curl -X POST 127.0.0.1:3012/api/voice/tts -d '{"text":"Namaste, Sharma ji. Aapka review reply ready hai, tap karke approve karein.","engine":"sarvam","lang":"hi"}' --output /tmp/test.wav` — then play, or send it to WhatsApp.
4. IndicF5 (open-weight emotional Hindi, MIT): accept `huggingface.co/ai4bharat/IndicF5` in the browser → mount weights at `/opt/indicf5` in siddhi-embed/voice container → `engine=indicf5` becomes available.

## Privacy
No audio leaves the VPS on the local path. edge-tts/Sarvam are the only network egress for voice — switch to `engine=piper` for fully-offline calls.

## Tap Law
Voice never auto-sends anything. Replies are always review-first (TAP lane) or approval-first.
