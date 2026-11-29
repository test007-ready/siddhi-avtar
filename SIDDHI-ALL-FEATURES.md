> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI v5 — MASTER ALL-FEATURES LIST (the one file)

Consolidated from: Project Siddhi v5 brief, 9-layer spec, feature catalog, 16 Grok-app screenshots (D:\zeal_social\dgdgdgds), and every owner directive through 2026-11-15.
Status: ✅ LIVE · 🔶 PARTIAL · 🔨 BUILD NEXT · 🔒 BLOCKED-ON-OWNER

## 0. SOVEREIGN LAWS (never negotiable)
- Tap Law: nothing leaves the stack without Nikhil's explicit tap — no auto-sends, auto-posts, auto-spend. Approval cards everywhere.
- Cold email cap 100/day FINAL · warm-up ramp enforced · lead-engine never rebuilt, never starved of memory.
- ₹0 extra spend — open-source, no-API-key, self-host stacks only. Free-tier LLMs with hard daily caps (gemini-3.5-flash-lite 1350 RPD ×3 keys, 10 RPM, one-retry Agnes primary).
- RAM discipline: any new service needs ≥1.1 GB headroom (`free -m`) or explicit owner command.
- All deployments: edit local → scp → docker compose build/up → health curl → browser-verified.

## 1. NINE-LAYER STACK
| # | Layer | Features | Status |
|---|---|---|---|
| 1 | Compute & isolation | Debian 12 KVM, Docker, compose, watchdog siddhi-watch.sh, heal log, 03:00 backups | ✅ core · 🔒 zram/cap_drop/R2 (owner-deferred) |
| 2 | Edge & discovery | nginx + resolver 127.0.0.11, gateways / /app/ /api/ /n8n/ /glassbox/ /agent/ /mcp-server/ /voice-call-ws/ | ✅ · 🔒 Traefik+Workers (owner-deferred) |
| 3 | SSO & OAuth vault | Authentik IdP, forward-auth, Google/Meta/Zoho token vault | 🔶 IdP runs · 🔨 wire forward-auth · 🔒 OAuth APIs |
| 4 | AI gateway | OmniRoute :20128, free-token pool, semantic cache, siddhi-embed bge-small CPU embeddings | ✅ embed+RAG · 🔶 OmniRoute key · 🔨 cache/compression |
| 5 | Workflow & agents | n8n 2.46.6 + MCP tools, pg-boss ACID queues, OpenCode/OpenClaw daemons | ✅ n8n+MCP · 🔨 pg-boss, OpenCode serve, OpenClaw |
| 6 | DB, RAG & REST | PG16+pgvector HNSW+BM25 hybrid, PostgREST (PII denied), Prana-RAG v5, pgTAP | ✅ hybrid RAG live · 🔨 LiteRAG graph CTE, ColPali |
| 7 | Ghost browsers & screen | Glass-Box noVNC :6901, Steel :3008, SearXNG :8888, Camoufox, Lightpanda, Midscene, ghost-cursor | ✅ glassbox/steel/searxng · 🔨 Camoufox/Lightpanda/Midscene |
| 8 | Industrial IP manager | go-gost :3101–:3202, Rota, WARP/Tor/Gluetun/Tailscale exits | 🔨 (WARP failed on /dev/net/tun — go-gost path next) |
| 9 | Creative, CRM, messaging, mobile | resvg/sharp/Polotno studio, FFmpeg+edge-tts Reels, Twenty CRM, Umami/PostHog, pdf-lib GST, Listmonk, WAHA, Capacitor app | 🔶 Listmonk+voice · 🔨 rest · 🔒 Razorpay/Meta |

## 2. CENTRAL CONSCIOUSNESS — SIDDHI (Samyama)
- 15-min Business Vital Signs Matrix (5 pulses): Artha-Spanda (revenue drop), Kirti-Spanda (reviews/comments), Spardha-Spanda (competitor ads/geo-grid), Kshetra-Spanda (slots/stock aging), Kala-Spanda (festivals/payday/weather) — 🔨 BUILD NEXT
- Empathy Priority Score ≥0.78 → speculative staging: pre-built campaign + 30-min approval card [Allow Once / Always Allow Rule / Edit / Discard] — 🔨
- Voice & meeting commander: Hindi/Hinglish/English voice notes in ephemeral RAM, joins Meet/Zoom/Teams, logs action items — 🔨
- SAMYAMA router: hire/assign/review CRUD, 8 employees — ✅ LIVE

## 3. THE 8 ASHTA SIDDHIS
- ANIMA — ad spy, zero-PII review pain extractor, buying-signal hunter, forensic SEO + /llms.txt + JSON-LD + LLM share-of-voice — 🔶 audit workflow live (score 69)
- MAHIMA — Meta/Google/LinkedIn/TikTok ads command, bulk CSV compilers, ROAS rules + 3h circuit breakers, 9-network social scheduler — 🔨 NOT STARTED
- GARIMA — 49/81-point geo-grid scanner, 4-in-1 Smart QR (review helper, owner WhatsApp escalation, DPDP consent, 300-DPI standees), GMB multilingual replies, fortress DPDP suite — 🔶 Smart-QR + reply drafts live, 🔒 GBP OAuth
- LAGHIMA — 2-min Next.js storefronts, autonomous SEO code pusher (OpenCode PRs), 4-layer mobile bridge — 🔨 NOT STARTED
- PRAPTI — 1-click omni-connect hub, HSTR top-6 tool router, waterfall lead enrichment, zero-API portal automation — 🔶 25-tool registry + 6 MCP tools
- PRAKAMYA — 16ms offer-card compiler (SQL-approved offers only), 20-slide panoramas, ad-clone studio, dual-fuel media (zero-GPU lane + P2P credits) — 🔶 40+ festival cards live
- ISHITVA — Twenty-compatible CRM, cookie-free analytics, inventory aging, pdf-lib GST invoices with GSTIN checksum — 🔶 UPI links live
- VASHITVA — hybrid WhatsApp CoEx (WAHA alerts + Meta Cloud), offer cards in 24h window, native Flows/carousels, unified inbox, RFM cohorts, AMP email, TRAI DLT SMS — 🔶 Listmonk AMP live, 🔒 Meta Embedded Signup

## 4. VOICE & LIVE CALLING (the flagship)
- ✅ siddhi-voice-call :8092 WS server (rebuilt green) proxying siddhi-api STT/brain/TTS
- ✅ nginx /voice-call-ws/ route (101 verified) · ✅ PWA live WS call overlay + HTTP push-to-talk fallback
- ✅ edge-tts (hi-IN Swara/Neerja) + piper hi/en fallback + Sarvam ready + chatterbox lazy
- 🔨 whisper STT 500 bug — closed-loop E2E (TTS→WS→STT→brain→TTS) must PASS
- 🔨 Grok-parity call screen: full-screen with Voice/Speed/Language selectors, minimize → floating pill with animated progress, red end-call
- 🔨 Proactive tell-first calling: employees CALL the owner with staged briefs (Tap Law: owner answers, nothing auto-dials out)
- 🔨 /tmp/voice_ephemeral tmpfs (<500 ms wipe), voice-note personality per employee

## 5. GROK-PARITY UI (16 screenshots → /app/)
- 🔨 Splash blob loader · 🔨 home bot strip + star favorites + chat list rows (previews, timestamps, unread dots) + bottom search
- 🔨 full-screen call + floating call pill (wired to WS) · 🔨 waveform voice button → bubble morph on send
- 🔨 attachment sheet: Choose File / Take Photo / Photo or Video
- 🔨 Connect apps: N-connected badge, filter chips, For You, Featured, states (Connected/Connect/Error/Authorize/Connecting), detail sheet (accounts, tool permissions, Disconnect), "N connectors · M skills"
- 🔨 Edit Bot: avatar pencil, name, Voice/Speed/Language per employee (real voice_id)
- 🔨 Settings sheet: profile, Usage % (real quota), Vault, Permissions, toggles, Import Memory
- ✅ chat + brain + routines + map + plugins v0 · ✅ premium glassmorphism base

## 6. LEAD-ENGINE (revenue engine — DO NOT TOUCH)
- ✅ Discovery (hourly) → Processor (15 min) → Sender (15 min) → Inbox → Sheets → Error Handler, all scheduled+live
- ✅ live sends verified, warm-up ramp day-by-day, duplicate/suppression/caps guards, repair-before-send chain
- 🔨 deploy preflight auto-repair (task #34: 1 regression test failing) · 🔒 DMARC duplicate DNS record

## 7. OWNER-DEFERRED (do not nag, wait for tap)
HTTPS flip · Google/Meta/GBP/LinkedIn/Razorpay APIs · R2 offsite backups · DPDP in-app duties (13 May 2027) · zram/cap_drop/no-new-privileges · OMNI_API_KEY · Listmonk SMTP · IndicF5 HF gate · ad-platform spend
