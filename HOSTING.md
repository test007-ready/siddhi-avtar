> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

﻿# Hosting the Rahu APK for free

## Current build (ready to upload)

| Field | Value |
|---|---|
| File | `D:\rahu\rahu-enterprise.apk` (copy of `app/android/app/build/outputs/apk/release/app-release.apk`) |
| Package | `in.kalki.rahu` |
| Version | 1.2 (versionCode 3) |
| Min Android | 11 (API 30), arm64-v8a |
| Size | ~51 MB |
| SHA-256 | `453AD42DF63FF3B9D51D755C44E168BB8D778193FEE84E9213A3CEEDD32834E2` |
| Signing cert SHA-256 | `930BA6C9CA8C999DE902FBEA6C30EA6DFA4F6071157E6462BE05182C9745DD41` |
| What changed | Hardcoded Chrome-search + WhatsApp personalized-outreach playbooks routed before the model; live streaming tokens in chat (blinking caret); tool actions shown as indigo âš¡ cards; "Draftingâ€¦" thought visible; prefix KV cache reuse; contact-name lookup with not-found â†’ ask-number flow; **auto-send** via accessibility tap on WhatsApp's Send (approval-gated); lock-screen **voice assistant** (hold power, say "check notifications"); always-on **"Hey Rahu"** powered by bundled **sherpa-onnx** keyword spotter (Apache-2.0, ~5 MB on-device model, zero network; recognizer fallback); voice commands auto-run when the app opens; Telegram companion bot (`bot/`) for the distribution site |

Upload `rahu-enterprise.apk` exactly as it is. Do not re-zip or rebuild it with another keystore,
or phones will refuse to update over the installed version.

## Recommended: GitHub Releases

This is the simplest free option with no download/bandwidth bill and a permanent link.
Public repositories get unlimited release downloads; each file can be up to 2 GB.

### One-time setup (browser)

1. Create a free GitHub account.
2. Create a new **public** repository, for example `rahu`.
3. Open **Releases ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ Draft a new release**.
4. Tag: `v1.2` (use a new tag for every build).
5. Title: `Rahu 1.2`.
6. Upload the APK (rename it first, for example `rahu-1.2.apk`).
7. Publish the release.
8. Right-click the uploaded APK and choose **Copy link address**.

The link will look like:

```
https://github.com/<your-user>/rahu/releases/download/v1.2/rahu-1.2.apk
```

Share that link directly, or put it in a button on your website.

### Updating later

1. Increase `versionCode` and `versionName` in `app/android/app/build.gradle`.
2. Build a new signed APK.
3. Create a new release with a new tag (for example `v1.2`) and upload the new APK.
4. Keep the old release; old links keep working.

## Model download

The ~397 MB model is **not** in the APK. The app downloads it from Hugging Face on first run:

```
https://huggingface.co/bartowski/qwen3-0.6b-abliterated-gguf/resolve/main/Qwen3-0.6B-abliterated-Q4_K_M.gguf
```

Hugging Face hosting is free and needs no account for a public file. The app checks the
GGUF magic bytes and minimum size after the download finishes.

## Free alternatives

| Host | Free? | Notes |
|---|---|---|
| GitHub Releases | Yes | Best choice. No bandwidth limit, 2 GB/file, permanent links. |
| Cloudflare R2 | 10 GB storage, zero egress | Good if you want a custom domain and an API. Requires setup. |
| GitHub Pages | Yes | Only for the landing page, not the APK. 1 GB site limit. |
| Vercel Hobby | Free | Static hosting works, but Hobby is non-commercial only and has a 100 GB/month transfer cap. Use Pro for a company site. |

## Do not upload

- `app/android/keystore.properties` (signing passwords)
- `.tools/models/*.gguf` (the model is downloaded by the app)
- `.vendor/`, `.tools/`, `app/android/`, `repo_dump.txt`, `node_modules/`

Only publish the signed `app-release.apk`.

## Verify a build before publishing

```powershell
# Package name, version, SDKs
.tools\android-sdk\build-tools\<version>\aapt2.exe dump badging app\android\app\build\outputs\apk\release\app-release.apk

# Signature
.tools\android-sdk\build-tools\<version>\apksigner.bat verify --print-certs app\android\app\build\outputs\apk\release\app-release.apk

# SHA-256 (share this with users if you want them to verify the download)
Get-FileHash app\android\app\build\outputs\apk\release\app-release.apk -Algorithm SHA256
```

## First-run checklist on a phone

1. Copy `rahu-1.2.apk` to the phone and open it. Android will ask to allow installs from
   that app (Files/Chrome) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â allow it. If Play Protect warns, choose **Install anyway**;
   the APK is not distributed through Play.
2. Open Rahu ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ go to Settings ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ Accessibility and turn on the Rahu accessibility service
   (Android opens Accessibility settings; toggle Rahu on).
3. Tap **Download model** on Wi-Fi. It is ~397 MB and is verified after download.
   Keep the app open until it finishes.
4. Send a simple task such as "Open WhatsApp".
5. If the model download fails: free up storage (needs ~600 MB free), check Wi-Fi, and
   tap download again from the verification screen.

Requirements: Android 11 or newer, 64-bit ARM phone, ~700 MB free RAM while Rahu runs.


