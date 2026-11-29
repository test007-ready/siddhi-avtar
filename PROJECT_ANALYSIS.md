# Rahu — Analysis & Projection

_Reviewed 2026-11-09. Evidence is from the working tree, builds, tests, APK inspection and workflow JSON._

## 1. What the repo contains

Three independent workstreams share one root:

| Area | Purpose | State |
|---|---|---|
| `app/` | Rahu Android agent: React UI + Capacitor + Kotlin/JNI + vendored headless display SDK | Built, signed release APK exists |
| `web/` | Marketing/landing page and APK download | Builds, matches release APK |
| `automation/` | n8n "Agnes Deep Agentic Lead Engine" (separate lead-gen business) | **Non-functional wiring** |

Supporting material: `.vendor/headless-android-sdk` (real SDK source, 54 files / ~6,200 Kotlin lines), `.vendor/llama.cpp`, `.tools` (JDK, Android SDK, 688 MB MiniCPM model), `repo_dump.txt` (30 MB generated dump).

No `.git`, no `README`, no `LICENSE`, no CI, no `.gitignore`.

## 2. Verified facts

- `npm run build` passes for both `web` and `app` (TypeScript + Vite).
- `npm test` passes: **60/60 tests**, 5 files (`app/src/core/__tests__`).
- Release APK exists at `app/android/app/build/outputs/apk/release/app-release.apk`; signed (`CN=Rahu, O=Kalki Intelligence`), package `in.kalki.rahu`, versionCode `1`, versionName `1.0`, minSdk `30`, targetSdk `35`, `arm64-v8a` only.
- `web/public/rahu.apk` is byte-identical to the release APK (SHA-256 match).
- APK timestamp is newer than all app sources; the published APK is not stale.
- Model URL returns HTTP 200 with exactly `688,065,920` bytes; the local model has the same size.
- Headless SDK is substantive, not a stub: Shizuku binder backend, trusted virtual display via `IDisplayManager` binder transaction, accessibility agent via shell-UID `app_process`/`UiAutomation`, IME isolation, session ledger/janitor.
- No physical device was attached (`adb devices` empty), so no end-to-end on-device run was performed in this review.

## 3. Architecture

```
React ChatUI / VerificationFlow
        │
AgentLoop (12 steps, JSON action protocol)
        ├── InferenceEngine → Capacitor "Inference" → JNI → llama.cpp (Gemma 4 E2B Q4)
        └── McpClient (validate/gate) → Capacitor "Automation" → HeadlessSession
                                                              ├── virtual display
                                                              ├── accessibility UI tree/actions
                                                              └── Shizuku shell / input injection
System plugin: environment checks, model download, Shizuku setup, Conductor service
```

## 4. Findings by severity

### P0 — release blockers

1. **No real-model evaluation.** All 60 tests use scripted model output. A 1B model's ability to emit the required single JSON object reliably, choose the right tool and stop within 12 steps is unproven. This is the largest product risk.
2. **Bundled Shizuku + `REQUEST_INSTALL_PACKAGES` + automation of other apps** makes Play Store distribution unlikely. Plan for sideload/web distribution and review Play policy before investing in store assets.
3. **Safety model is weaker than the marketing copy.**
   - Blacklist is substring matching on package name (`app/src/core/mcp-client.ts:37-48`, mirrored in `AutomationPlugin.kt:27-37`). Real packages such as `com.axis.mobile`, `com.sbi.lotusintouch`, `com.snapwork.hdfc`, `com.kotak.mobile`, `com.dreamplug.androidapp` do not match.
   - Browser banking is not blocked at all.
   - `app_launch` is never approval-gated (`gateRequired` only gates `type_text` and irreversible `tap_element`).
   - In `auto` mode the model's `requires_approval` flag is ignored (`mcp-client.ts:60-64`), so an unlabeled/icon send button can be tapped without approval.
   - Irreversible detection is text-regex based; empty/icon labels bypass it.
4. **Conductor is a battery-draining placeholder.** `ConductorService.java` only creates a notification and holds a `PARTIAL_WAKE_LOCK` indefinitely. There is no scheduler, queue, batching or sleep. It also implies background work that the WebView agent loop does not perform when the app is backgrounded. The "batches work and sleeps" claim is not implemented.
5. **Native model lifecycle leak.** `InferencePlugin.handleOnDestroy()` calls `nativeStop` but never `nativeFree` and never zeroes `modelHandle` (`InferencePlugin.kt:94-98`). A recreated plugin can load a second ~700 MB model → OOM.
6. **UTF-8 corruption risk in token streaming.** `rahu_llama.cpp:126-128` passes each token piece through `NewStringUTF`. A token can split a multi-byte UTF-8 character, producing invalid modified UTF-8 — a real problem for Hindi/emoji and a possible JVM crash. Stream bytes or buffer to code-point boundaries.
7. **Context budget is over-subscribed.** `N_CTX=4096` (`rahu_llama.cpp`), while `MemoryManager` allows 3,072 tokens plus the system prompt and 512 output tokens. Prompts near the memory cap will truncate or return empty output.

### P1 — quality/ops

8. **Double-send race.** Suggestion chips call `onSend` while busy (`ChatUI.tsx:156`). `AgentLoop.run` no-ops if already running, and `App.tsx:120` then clears `busy` — UI says idle while the first run continues.
9. **Stop does not cancel a pending approval.** `loop.stop()` aborts generation, but the loop is awaiting the approval promise; the UI stays busy until the user answers.
10. **Inter-run memory is thin.** Only `kind === 'text'` messages are replayed (`agent-loop.ts:90-92`); tool results and thoughts are lost between turns, so multi-turn tasks lose their own history.
11. **Snapshot staleness.** `lastTree` is only updated by `get_ui_tree`; after `app_launch`/`swipe`, approval summaries can use stale target text. `clickElement` can fall back to coordinate tap and still report `performed=true`.
12. **No model integrity check / resume.** Download is a fixed `main`-branch URL with no checksum, no size validation and no resume after failure (`ModelStore.kt`, `SystemPlugin.kt:101-176`). Upstream changes silently break installs.
13. **Release/security hygiene.** `app/android/keystore.properties` contains signing passwords in plaintext in the working tree. No git/CI means no reproducible audit trail; `.vendor` and `.tools` are required for builds but not versioned.
14. **Dead SDK capabilities.** Session recovery, checkpoints and IME switching exist in the SDK but `AutomationPlugin` uses only `ensureSession` + `compactUi`; a dead session/display is not recovered.
15. **Marketing is ahead of code.** "0 cloud calls" ignores the one-time 688 MB HF download; "hard safety boundaries" overstates the blacklist; "battery-friendly Conductor" is unimplemented.

### P2 — n8n automation (separate workstream)

`automation/current-workflow.json` cannot run as exported:

- All four "Agent" HTTP nodes use `GET https://apihub.agnes-ai.com/v1` with **no body and no `/chat/completions` path** → they return a model list, not completions.
- Orphan nodes with no input: `SEO/AEO/GEO Audit`, `Extract Top Finding`, `Parse Consequence`, `Read Drafted Leads` → the audit→draft→send chain never fires.
- `Is Target?` true output is empty; only false/skipped is wired.
- Split-in-batches loops (`Process One Keyword`, `Send One Email`) are not closed on the done branch.
- Google Sheets update nodes have `matchingColumns: []` — updates have no key.
- `Read Keywords (Empty Initially)` reads sheet `Leads`, not `Keywords`.
- `automation/exec18.json` is an execution dump; no API keys or emails found, but it should not ship in a public repo.

### Other notes

- `setup.sh` dumps the entire repo (including `.vendor`, `.tools`, build outputs) into a 30 MB text file. It is not secret-safe as a general-purpose script.
- `exec18.json` and workflow exports contain credential IDs and business data; keep them out of public distribution.

## 5. Completion assessment

| Dimension | Estimate |
|---|---|
| Demo / investor demo | ~80% |
| Closed beta on known devices | ~60-65% |
| Safe public v1 | ~40-45% |

Strong: architecture, real device-control stack, build/release pipeline, UI polish, unit-test discipline.
Weak: real-model reliability, safety guarantees, background execution, device-matrix QA, release engineering.

## 6. Projection

### Effort (1 experienced Android/full-stack dev)

| Workstream | Effort |
|---|---|
| Real-model eval harness + prompt/schema tuning (target ≥95% valid JSON, ≥90% correct first tool) | 2-3 weeks |
| Safety hardening: launch allowlist, bank/browser policy, auto-mode flags, send detection, red-team suite | 2 weeks |
| Native fixes: model free/reset, UTF-8 streaming, context budget, session recovery | 1 week |
| Background execution: real Conductor queue/scheduler or remove the claim | 2 weeks |
| Model delivery: checksum, resumable download, versioning, fallback URL | 3-4 days |
| Device matrix QA: Android 11/13/15/16, Xiaomi/Samsung/OnePlus/Oppo, Shizuku wireless-debug paths | 2-3 weeks |
| Release engineering: git, CI, secret rotation, signing policy, README, privacy/security notes | 1 week |
| n8n repair (only if this workflow is live) | 3-5 days |

### Timeline

- **Public beta:** 5-7 weeks with one dev; 3-4 weeks with two.
- **Stable v1:** 11-14 weeks with one dev; 7-9 weeks with two.
- Dates carry **medium-low confidence** until the real-model eval and 5-device matrix exist.

### Go/no-go gates

1. ≥95% valid action JSON and ≥90% correct tool choice over 200 real-device tasks.
2. Zero unapproved irreversible actions in a red-team suite (icon send buttons, browser banking, non-matching bank package names, prompt injection from screen text).
3. Clean install → verify → model download → first task on 5 OEM/Android combinations, including one Android 15 device.
4. 24-hour idle battery drain acceptable and no wakelock held while idle.
5. Crash-free session rate ≥99%; no native OOM after 20 app/activity cycles.

## 7. Next 10 days (recommended order)

1. Stand up a real-model eval harness (device or desktop llama.cpp) and record baseline JSON/tool accuracy.
2. Replace the substring blacklist with an explicit allowlist + known-finance denylist; gate every `app_launch`; honor the model flag in auto mode; require approval for a tap on any element that follows a draft.
3. Fix `nativeFree`/handle reset, byte-safe token streaming, and the 4096-token budget.
4. Fix the double-send busy race and make Stop resolve a pending approval.
5. Put the repo under git, add `.gitignore`, move `keystore.properties` out of the tree, rotate the signing password if it was ever shared, add CI for tests + both builds.
6. Either implement the Conductor schedule or change the landing/README claims to match reality.
7. Repair or archive `automation/` separately; do not mix it with the Rahu release.

## 8. Bottom line

Rahu is a credible, unusually complete prototype with a real hidden-display stack and a working signed APK. It is **not yet a safe public product**: the unproven 1B tool-use loop, bypassable safety rules, unimplemented background execution and absent device QA are the gap. The fastest path to beta is to measure the model, harden the gates, fix the native memory/UTF-8 issues, and test on real OEM devices — in that order.
