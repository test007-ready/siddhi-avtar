> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

﻿# Rahu Ã¢â‚¬â€ Calculated Engineering Specifications (OnePlus Nord CE6 Lite)

## Device Target: OnePlus Nord CE6 Lite
| Spec | Value |
|---|---|
| RAM | 6 GB |
| Chipset | MediaTek Dimensity 7400 (4x Cortex-A78 @ 2.5GHz + 4x Cortex-A55) |
| GPU | Mali-G615 MP2 (not used for LLM inference) |
| Battery | 7000 mAh |
| Android | OxygenOS (Android 13/14) |
| Storage | 128 GB (UFS 2.2) |

## Model Download Calculations

| Parameter | Value |
|---|---|
| Model size | 688,065,920 bytes (~656 MB) |
| SHA-256 | `81B64D05A23B17B34C475F42B3E72FBDE62D4B92CC34541F7A8031D0752DEAFA` |
| Required free space | ~750 MB (model + 64 MB buffer) |
| Download method | Android DownloadManager (resumable, system-managed) |

**Download time estimates (Wi-Fi):**
| Connection speed | Time |
|---|---|
| 10 Mbps (slow) | ~9 minutes |
| 25 Mbps (typical home) | ~3.5 minutes |
| 50 Mbps (good) | ~1.7 minutes |
| 100 Mbps (fast) | ~55 seconds |

**Resume:** If interrupted at 300 MB, resume downloads only the remaining 388 MB.

## Inference Performance Calculations

| Parameter | Value |
|---|---|
| Model | Qwen3 0.6B-abliterated Q4_K_M |
| Quantization | 4-bit (4.33 GB Ã¢â€ â€™ ~550 MB RAM) |
| Inference engine | llama.cpp v0.9.0 (CPU, ARM NEON) |
| GPU offload | Disabled (Mali-G615 too weak) |
| CPU cores used | 4x Cortex-A78 |
| Expected tokens/sec | 10Ã¢â‚¬â€œ15 tokens/sec |
| Context window | 4096 tokens |

**Typical task latency:**
| Task | Output tokens | Est. time |
|---|---|---|
| Simple reply ("Send hello") | ~20 tokens | 1.5Ã¢â‚¬â€œ2 seconds |
| UI tree analysis + tap decision | ~50 tokens | 3Ã¢â‚¬â€œ5 seconds |
| Multi-step reasoning (3 actions) | ~150 tokens | 10Ã¢â‚¬â€œ15 seconds |
| Full conversation turn | ~100 tokens | 7Ã¢â‚¬â€œ10 seconds |

## Context Window Budget (4096 native)

| Element | Tokens | % of budget |
|---|---|---|
| System prompt (with 5 tool definitions) | ~400 | 9.8% |
| Memory replay (max) | 2048 | 50.0% |
| Output generation (max) | 512 | 12.5% |
| **Total allocated** | **2960** | **72.3%** |
| **Safety headroom** | **1136** | **27.7%** |

**Verdict:** Safe. Even at maximum memory usage, 28% headroom prevents truncation.

## Memory Budget (6 GB)

| Component | Memory | Running? |
|---|---|---|
| Android OS + OxygenOS | ~2,800 MB | Always |
| Qwen3 0.6B-abliterated Q4_K_M weights | ~397 MB | While agent active |
| llama.cpp runtime + KV cache | ~120 MB | While agent active |
| Shizuku + virtual display | ~200 MB | While paired |
| WebView + React UI | ~180 MB | While app open |
| Conductor foreground service | ~40 MB | While on duty |
| ART/Dalvik heap | ~256 MB | While app open |
| **Total reserved** | **~4,146 MB** | |
| **Free buffer** | **~1,854 MB** | For thermal spikes, other apps |

**Verdict:** 6 GB is sufficient but tight. The app requests 700 MB free RAM before loading the model Ã¢â‚¬â€ if less is available, it tells the user to close other apps.

## Battery Impact Calculations

| Scenario | CPU usage | Est. drain/hour |
|---|---|---|
| Idle (Conductor sleeping) | ~0.5% | <1% / hour |
| Active task (10 min work window) | ~40-60% (4 cores) | ~3-5% / hour |
| Model download (Wi-Fi) | ~10% CPU + radio | ~5-8% / hour |
| 24-hour typical use (3 tasks/day) | Ã¢â‚¬â€ | ~8-12% total |

**Conductor scheduler:** Work 10 min / Sleep 30 min. CPU only active during work windows. No indefinite wakelock (was removed Ã¢â‚¬â€ battery drain fix).

## Network Usage

| Transfer | Size | Frequency |
|---|---|---|
| Model download (one-time) | 688 MB | Once |
| APK download | 15.7 MB | Once per update |
| Inference data | 0 KB (local) | Never goes to network |
| Shizuku pairing | <1 KB | Once per phone restart |

**Verdict:** Zero ongoing network usage after model download. Fully offline after first run.

## Storage Requirements

| Item | Size |
|---|---|
| Rahu APK | 15.7 MB |
| Model (Qwen3 0.6B-abliterated Q4_K_M) | ~397 MB |
| App data + cache | ~50 MB |
| Shizuku APK | ~8 MB |
| **Total** | **~730 MB** |

**Verdict:** Requires ~750 MB free storage. Warns user if less is available.

## Failure Modes & Recovery

| Failure | Detection | Recovery |
|---|---|---|
| Model download interrupted | DownloadManager STATUS_FAILED | Resume from partial file |
| Model checksum mismatch | SHA-256 mismatch | Delete partial, retry download |
| Model load fails | nativeLoad returns 0 | Error message, offer re-download |
| Virtual display dies | Session not alive | RahuRuntime recreates session |
| Shizuku not running | pingBinder() fails | Deep-link to Shizuku app |
| Low RAM (<700 MB) | ActivityManager.MemoryInfo | Reject load, suggest closing apps |
| Secure screen (FLAG_SECURE) | isSecure flag on element | Refuse tap/type, explain why |
| Bank/crypto app | Denylist match | Refuse launch, explain policy |
| 12-step limit reached | step counter | Stop with error message |

## APK Distribution

| Host | URL pattern | Cost |
|---|---|---|
| GitHub Releases (recommended) | `github.com/<user>/rahu/releases/download/v1.1/rahu-enterprise.apk` | Free |
| File | `D:\rahu\rahu-enterprise.apk` | Ã¢â‚¬â€ |
| SHA-256 | `949752E286C9CBB008D6F88D1B7BFF36F3E5F49DCD1FA3240CD42825EBBD301D` | Ã¢â‚¬â€ |
| Signing cert | `930BA6C9CA8C999DE902FBEA6C30EA6DFA4F6071157E6462BE05182C9745DD41` | Ã¢â‚¬â€ |


