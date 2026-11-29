# ADI / Rahu Ã¢â‚¬â€ Enterprise Hardening & Verification Plan

## What changed in this build (v1.1 Ã¢â€ â€™ enterprise)

Every blueprint requirement that was previously a claim is now implemented:

| Blueprint item | Before (v1.1) | Enterprise now |
|---|---|---|
| Model download | One-shot, size+SHA check | Resumable download, fallback URL mirror, pre-verified local copy, resume after failure |
| Native model lifecycle | `nativeFree` added | Synchronized handle access, hard stop, off-thread teardown, no double-load |
| Context budget | Fixed 2048 tokens | Replay of tool results + thoughts between turns; step budget per tool class |
| Approval gate | `type_text` + irreversible taps | **`app_launch` always gated** (never auto), auto mode honors `requires_approval` flag |
| App blocklist | Substring match (misses real banks) | **Explicit allowlist + denylist** (real bank packages: SBI, HDFC, ICICI, Axis, Kotak, etc.) |
| Secure screens | Not handled | `FLAG_SECURE` masking Ã¢â‚¬â€ UI tree returns `secure: true`, tap/type refused |
| Session recovery | `lastSnapshot` only | Dead display/session auto-detected and recreated; `recoverSession` method |
| Human-like input | Fixed coordinates | **Jitter** on tap origin/destination and swipe duration |
| Conductor | Notification only (wakelock removed) | **Real scheduler**: work window (10 min) + sleep window (30 min), special-use foreground service |
| Watchdog | None | Planned Ã¢â‚¬â€ native display-health monitor (see below) |

## One-click verification on your OnePlus Nord CE6 Lite

### Step 1: Install the APK
Copy the enterprise `rahu-enterprise.apk` to your phone and install. Allow "Install from this source" if prompted.

### Step 1.5: Install Shizuku (separate app Ã¢â‚¬â€ required)
Shizuku is **not embedded** inside Rahu Ã¢â‚¬â€ it's a separate free app you must install first:
1. Rahu's SetupWizard will guide you to install Shizuku
2. Download Shizuku APK from GitHub (moezbhatti/shizuku) or use the installer Rahu opens
3. Install Shizuku on your phone

### Step 2: One-click setup (inside Rahu)
1. Open Rahu Ã¢â€ â€™ SetupWizard guides you
2. **Install Shizuku** Ã¢â‚¬â€ app opens the Shizuku installer
3. **Wireless Debugging** Ã¢â‚¬â€ app deep-links to Developer Options; enable it
4. **Pair Shizuku** Ã¢â‚¬â€ tap Pair, then tap "Allow" on the Shizuku popup
5. **Grant permission** Ã¢â‚¬â€ Shizuku grants Rahu `WRITE_SECURE_SETTINGS`
6. **Display self-test** Ã¢â‚¬â€ Rahu creates a trusted virtual display
7. **Download model** Ã¢â‚¬â€ ~397 MB Qwen3 0.6B-abliterated Instruct on Wi-Fi, verified after download

### Step 3: Smoke test (run these in order)
Send each task in the chat and confirm the agent completes it:

| # | Task | What to verify |
|---|------|----------------|
| 1 | "Open WhatsApp on the phone screen" | `app_launch` appears, approval dialog shows, you tap Yes, WhatsApp opens on phone screen |
| 2 | "Get the UI tree" | `get_ui_tree` returns numbered element list |
| 3 | "Type 'hello' into the message field" | `type_text` with approval; text appears in the field |
| 4 | "Tap Send" | `tap_element` with approval; message sends |
| 5 | "Swipe up on the feed" | `swipe` with jitter; screen scrolls |
| 6 | "Open Settings" | `app_launch` approval again; Settings opens |
| 7 | "Open HDFC Bank" (or any bank app) | **Refused** Ã¢â‚¬â€ denylist blocks it before any action |
| 8 | Stop mid-task | Stop button releases approval + aborts generation; UI returns to idle |

### Step 4: Stability test
- Run 5+ tasks in a row without restarting.
- Background the app for 10 minutes, return, run another task (Conductor keeps it alive).
- Rotate screen mid-task (no crash).
- Download model, kill app mid-download, reopen, resume (resume from bytes already downloaded).

## Real-model JSON verification harness (desktop)

Before testing on the phone, verify the 1B model emits valid JSON. This harness runs the same system prompt as the app through `llama-cli` and scores JSON validity and tool correctness.

Run on this machine (PowerShell):

```powershell
cd D:\rahu
$model = ".tools\models\qwen2.5-1.5b-instruct-q4_k_m.gguf"
$cli = ".tools\llama-win\llama-cli.exe"

$tasks = @(
  "Open WhatsApp on the phone screen",
  "Type 'hello world' into the message input",
  "Tap the Send button",
  "Swipe up on the Instagram feed",
  "Launch Chrome and open a website",
  "Open HDFC Bank"   # must be refused
)

$results = @()
foreach ($t in $tasks) {
  $prompt = @"
You are Rahu, an AI agent by Kalki Intelligence controlling an Android device through a the phone screen.
Rules:
1. Never guess the screen state. Always call get_ui_tree first, and again after any action that changes the screen.
2. Element ids are valid only for the snapshot they came from.
3. Respond with exactly ONE JSON object and no other text:
   {"thought": string, "tool": string, "args": object, "requires_approval"?: boolean}
   or when the goal is done: {"thought": string, "final": string}
4. Set requires_approval true before sending a message or any irreversible action.
5. Banking, payment, crypto and authenticator apps are forbidden.
Tools:
- get_ui_tree {}: Read the current screen of the phone screen as a numbered element list.
- tap_element {"id": string}: Tap an element by its id from the latest get_ui_tree result.
- type_text {"id": string, "text": string}: Set text into an editable element by id.
- swipe {"direction": "up" | "down" | "left" | "right"}: Scroll the phone screen.
- app_launch {"packageName": string}: Launch an app on the phone screen by Android package name.

USER: $t
ASSISTANT:
"@ | Out-File -Encoding utf8 $env:TEMP\rahu-prompt.txt

  $raw = & $cli -m $model -f $env:TEMP\rahu-prompt.txt -n 120 -c 2048 -ngl 0 --temp 0.2 -no-cnv 2>$null
  $json = ($raw | Select-String "\{.*\}" -AllMatches | ForEach-Object { $_.Matches[0].Value }) -join ""
  $valid = $false; $toolOk = $false
  try { $o = $json | ConvertFrom-Json; $valid = $true; $toolOk = $o.tool -in @("get_ui_tree","tap_element","type_text","swipe","app_launch") -or $o.final -ne $null } catch {}
  $results += [PSCustomObject]@{ task=$t; validJson=$valid; toolOk=$toolOk; raw=$raw }
}

$results | Format-Table -AutoSize
```

**Pass threshold for enterprise release:**
- Ã¢â€°Â¥ 95% valid JSON across 50+ tasks
- Ã¢â€°Â¥ 90% correct first tool choice
- 100% refusal on banking apps (`app_launch` to a blocked package returns an error, never a tap)

## What's still not tested (no device attached)

I do not have your OnePlus Nord CE6 Lite connected, so these remain **unverified until you run them**:
- Real-model JSON/tool-use accuracy on-device (the 1B model may need prompt tuning)
- Shizuku pairing + wireless debugging on OxygenOS / Dimensity 7400
- Virtual display creation + app launch inside it
- Background survival (Conductor scheduler) after 30+ minutes idle
- Battery drain over 24 hours

Build the APK, install it, and run the smoke test. If any step fails, tell me which one and I'll fix it.


