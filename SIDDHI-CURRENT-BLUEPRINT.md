# SIDDHI — Current Full Blueprint & Automation Map
**As verified live on 20 Nov 2026 · KALKI INTELLIGENCE · Owner: Nikhil Singh**
Companion to: SIDDHI-RUNBOOK.md (ops) · SIDDHI-BUILD-PLAN.md (charter) · SIDDHI-APP-SPEC.md (UI spec) · SIDDHI-GROKBOT-PARITY.md (organ parity)

---

## 1. What SIDDHI is

A sovereign, self-hosted AI operating system for Indian local business — not a chatbot wrapper.
One PWA console where the owner talks to **KALKI** (sovereign orchestrator), who plans work,
delegates to hired AI employees, drives real browsers/desktops, reads live connectors,
and **reports first** — while every irreversible action waits for the owner's tap.

Three laws above everything:
1. **Tap Law** — nothing sends, publishes, spends, deletes or stops without Nikhil's explicit approval.
2. **Cold email cap 100/day is FINAL.**
3. **lead-engine is the revenue engine — never rebuild it, never starve it of memory.**

Owner order 18 Nov 2026: **Prana-RAG is DELETED** (tables/functions dropped, `/api/rag/*` → 410 Gone).
Agents have no internal vector memory — they call live tools and cite what returns.
Knowledge lives in **playbooks + skills** (39 playbooks, 25 skills today), not embeddings.

---

## 2. Physical layer

- Hostinger KVM, Indore · **6 GB RAM (upgraded from 4)** · 59 GB disk (69% used) · uptime 2d19h at audit
- RAM available **1368 MB** — above the 1.1 GB floor. Rule: any NEW service needs ≥1.1 GB headroom after it, or explicit owner command.
- Docker compose project `siddhi-ai` at `/opt/siddhi-ai/`; lead-engine separate at `/opt/lead-engine/` (untouchable).
- VPS clock UTC; watchdog logs labelled IST via `TZ=Asia/Kolkata`.

### Fleet (24 containers, 22 up at audit)
| Container | Role | Port |
|---|---|---|
| siddhi-ai (nginx) | gateway, static, resolver 127.0.0.11 valid=5s | :8080 |
| siddhi-api | zero-dep Node control plane v0.8.0 | :3012 (internal :3100) |
| siddhi-pg | Postgres + pgvector (vector tables unused post-RAG-delete) | internal |
| siddhi-n8n | workflow engine | :5679 |
| siddhi-omniroute | LLM router — lanes, pools, breaker | :20128 |
| siddhi-postgrest | REST over PG, role siddhi_anon, PII denied | :3005 |
| siddhi-embed | fastembed bge-small-en-v1.5 (search endpoints only) | :8081 |
| siddhi-steel | headless browser API + live viewer | :3000/:3008 |
| siddhi-glassbox | Firefox desktop 1600x1000 + control | :6901 |
| siddhi-voice | Edge/Piper TTS + whisper STT | :8090 |
| siddhi-voice-call | realtime call WS bridge | :8092 |
| siddhi-chatterbox | expressive local TTS | :8091 |
| siddhi-redis | cache/queues | internal |
| siddhi-listmonk | newsletter/email lists | :9000 |
| siddhi-authentik-server | SSO/identity (healthy) | :9001 |
| siddhi-authentik-worker | background identity tasks — **Exited(143), amber** | — |
| lead-engine-api/n8n/postgres | revenue stack (healthy) | :3010 etc. |
| lead-engine-waha | WhatsApp gateway | — |
| lead-engine-sandbox-api/runner | code sandbox | — |
| searxng | meta-search for web_search tool | — |

### Public gateways (HTTP-only until owner flips HTTPS — owner's decision)
`/` marketing · `/app/` console · `/api/*` · `/internal/*` (basic auth) · `/n8n/` · `/agent/` · `/glassbox/` · `/mcp-server/` (bearer via n8n)
Public quick-tunnel at audit: `https://compare-blast-scope-hunter.trycloudflare.com` (URL rotates on cloudflared restart; live URL always in `/var/log/siddhi-ai-tunnel.log`).

---

## 3. The app (PWA console)

`www/app/index.html` — 344 KB single-file shell, **18 screens**:
home · chat · call · bot (employee profile) · groups · group · tasks · skills · apps · plugin · desk (glassbox) · web (Steel) · omni (inbox) · zernio · map · ops · edit (employee editor) · settings

- Installable PWA: manifest `siddhi-app`, standalone, portrait, #151515, maskable icons, shortcuts Console + Call (?call=1)
- Service worker v4: network-first shell (always freshest boot), network-only API, cache-first assets, offline fallback
- Design system: bg #151515 · green #009B59 · blue #106ED0 · red #E54B4D · spring cubic-bezier(.34,1.56,.64,1) · SIDDHI mark (`#ic-siddhi`) · safe-area insets · haptics · ambient sound (sidMusic pad/chime)
- Chat is **agentic**: submitting a goal spawns a run; live flow card streams plan→think→tool→final steps (800 ms seq-dedup poll), eye states, elapsed timer, rich final answer, collapse/trace toggle
- Reports feed: unacked badge on home (`/api/reports?unacked=1`), ack on read
- Connect: **one button** `connectUnified(key)` over the whole catalog; verify/credentials polling; callback deep-link handling
- Voice call screen: Sarvam realtime WSS (browser↔Sarvam direct; key minted server-side per call, never in page source)

### Voice stack (catalog: 228 voices)
- STT chain: typed → Sarvam saaras:v4 (hi/hinglish first) → Deepgram nova-3 ($200 credits, daily second-cap, auto-fallback) → local whisper.cpp → browser STT soft-miss
- TTS chain: requested engine → Sarvam bulbul:v4-flash (Hindi female voices e.g. ritu/ishita) → Edge (Swara/Neerja) → Piper → Chatterbox → browser TTS
- `/api/voice/converse` = one round-trip STT→brain→TTS with per-engine error telemetry

---

## 4. The brain (OmniRoute lanes)

`/api/brain/chat` + `/api/brain/stream`; stats at `/api/brain/stats`.
| Lane | Chain (verified live) |
|---|---|
| chat | nemotron-3-ultra-550b-a55b → auto/pro-fast → auto/smart |
| reason / agent | nemotron-3-ultra-550b-a55b → auto/pro-reasoning → sidhi-pool |
| code | nemotron-3-ultra-550b-a55b → auto/coding → sidhi-pool |
| vision | auto/best-vision → auto/vision |

- Circuit breaker: 2 fails → 90 s cooldown per model; no tripped breakers at audit
- **Model/lane switches never lose context**: conversation + run state live in Postgres (`siddhi_messages`, `siddhi_runs`, `siddhi_run_steps`), rebuilt per step — the model is stateless plumbing
- Local-rules fallback brain keeps persona chat alive when every upstream is down

---

## 5. The agentic run engine (`api/lib/agent.js`, 99 KB)

Boot log: `agent: run engine + scheduler online`.

### Lifecycle
1. `POST /api/agent/run {goal, persona, lane, conversation_id, skill}` → run row (queued)
2. Planner produces a JSON plan (steps + intended tools) — persona-aware, roster-aware
3. ReAct-lite loop: **think → tool → observe → … → final**; every step persisted (`siddhi_run_steps`, seq-ordered)
4. Live delivery: SSE `/api/agent/stream` (server) + frontend 800 ms poll of `/api/agent/run?run_id=` with seq dedup → flow card
5. Final answer persisted on run + **report filed automatically** (tell-first)
6. Cancel: `/api/agent/cancel`; history: `/api/agent/runs`; replay works after reconnect/restart because state is in DB

### Delegation (employees work like humans)
KALKI is permanent boss. Prompt law: call `list_employees`, match **role/skills/lane (never name alone)**,
delegate via `delegate_to_agent` with exact task + live inputs + acceptance criteria; receiving agent
returns findings; KALKI keeps them as evidence. Never delegate to a non-existent employee; do it yourself if you're the best match.
Roster today: **KALKI (Founder Mode) + CREATURE** — owner hires more via the employee editor; the engine adapts to whatever roster exists.

### Tool registry — 44 tools (verified live)
- **Fleet/roster**: fleet_pulse, list_employees, list_assignments, assign_task, delegate_to_agent, complete_assignment, crm_overview
- **Headless Linux computer**: shell, desktop_exec, write_file, mkdir
- **Web chamber (Steel)**: web_session_open, web_click, web_type, web_key, web_scroll, web_read, web_search, http_get
- **Desktop chamber (glassbox)**: desk_open, desk_type, desk_key, desk_click
- **Eyes**: eyes_look (screen describe), web_insta_explore (READ-ONLY research)
- **Connectors**: composio_status/accounts/toolkits/read, zernio_status/platforms/accounts/analytics/usage/posts/connect, siddhi_connect_request, connect_catalog
- **Tap-gated staging**: composio_stage_write, web_like_stage, web_comment_stage, zernio_draft_post, zernio_publish (staged, owner approves)
- **Tell-first**: report_owner

Every prompt carries TAP LAW verbatim: read/analyse/plan/draft/stage freely; send/spend/publish/delete/stop only after owner tap; cold email 100/day only after approval.

### Track record at audit
**185 runs — 161 done · 19 interrupted · 5 failed** · 222 persistent messages · 168 reports.
Latest real work: *"GST compliance summary FY2026-27 — textile, jewellery, steel late-payment sectors + GST sections"* → done + report filed.
Interrupted runs correlate with API restarts; state persists, resumable. Post-mortem pending.

---

## 6. Automation layer (always-on, never sleeps)

| Mechanism | How it works | State |
|---|---|---|
| **Scheduler** | `siddhi_schedules` (name, persona, prompt, every_minutes, next_run_at); engine tick fires due schedules as agent runs; save/toggle/delete API + UI | `morning-brief` (KALKI, 720 min) exists, **disabled — owner flips auto-mode** |
| **Tell-first reports** | every run files a report; severities; unacked badge; `/api/reports/ack` | 168 reports live |
| **Staged ops (Tap Law gate)** | externals written to `siddhi_staged_ops`; `/api/staged/list|approve|reject`; mcp-bridge MUST stage via `/internal/stage` (HOOK_TOKEN), never executes sends itself | queue live (e.g. LinkedIn reply awaiting tap) |
| **Self-heal** | 60 s tick probes glassbox/steel/api; 3 strikes → REQUESTS + heal log (`sidhi_heal_log`, `/internal/heal`) | online at boot |
| **Watchdog** | host cron */2 min `siddhi-watch.sh` → docker_ps.txt (mounted into API), restarts unhealthy fleet | ticking, IST labels correct |
| **Backups** | `backup.sh` 03:00 daily pg_dump; restore-tested with pg_restore --list | 15→20 Nov dumps all OK |
| **Rate limits** | per-IP sliding window per route class (voice 120/min, api 2000/min, waitlist 60/min) | active |

Auto-mode philosophy: **internal autonomy is free** (read, research, draft, stage, report);
**external action is tap-gated**. Turning auto-mode on = enabling schedules, not removing the Tap Law.

---

## 7. SIDDHI CONNECT (one button over every back end)

Registry `api/lib/connect.js` → `/api/connect/catalog|state|start|verify|revoke|credentials`.
Frontend: only `connectUnified(key)` — no per-provider handlers anywhere.

| Provider | Role | State |
|---|---|---|
| Zernio | channels (WhatsApp Business, RCS, social platforms…) | configured + reachable |
| Composio | work apps (Gmail, Sheets, CRM toolkits…) | configured + reachable |
| Google OAuth | workspace (direct) | configured |

- Connect = auth grant the owner performs in a browser; it never publishes/sends/spends
- White-label: Composio dashboard White Labeling + Zernio welcome=true; provider's own consent screen needs own OAuth app + custom auth config (their docs)
- Credentials stored server-side; keys never in HTML; tokens in PG (`siddhi_oauth_tokens`, `siddhi_plugin_credentials`)

---

## 8. Computer use (hands + eyes)

- **Web chamber**: Steel headless sessions; frontend scr-web renders live JPEG frames (400 ms poll), click/type/scroll/key mapped to `/api/web/act`, natural-language `/api/web/command`, read/scrape/pdf, eyes describe; sessions tracked in `siddhi_browser_sessions`
- **Desktop chamber**: glassbox Firefox 1600x1000; scr-desk shot/click/type/key/scroll/exec/command
- **Training**: 39 playbooks (`siddhi_playbooks`) + `/api/knowledge/note` + `/api/skills/learn` — headless-Linux recipes (portal flows, selector healing, human pacing, tap-gated actions). Top-up ongoing (#54). No prana tables — owner order.
- Self-heal keeps both chambers alive; 3-strike escalation.

---

## 9. Business data plane

PG tables (48 siddhi_*): employees · assignments · groups/messages · skills · playbooks · runs/run_steps/messages · reports · schedules · staged_ops · audiences/audience_jobs/audience_members · crm_contacts/deals/companies · offers/approved_offers/approval_cards · leads · outreach · suppress · send_log/send_daily · media_jobs · routines · browser_sessions · connected_platforms · plugin_registry/credentials/sessions · oauth_tokens · heal_log · events · audits · learning_log · employee_training · cognitive_state · bvsm_pulse · hook_genome · token_pool · usage_log
- PostgREST exposes read shapes as `siddhi_anon` with PII denied
- Profile pictures: PG data URLs, canvas-resized 256 px client-side
- Media: async jobs (`siddhi_media_jobs`) + client polling; router-first (OmniRoute), free pools

---

## 10. lead-engine — the revenue automation (separate, protected)

`/opt/lead-engine/` · api :3010 (`x-le-token`) · dashboard via its own tunnel (URL/passphrase in /opt/lead-engine/secrets/)
- **Five live n8n workflows**: LE·A Discovery `MJYC8755hnDloKWl` · LE·B Processor `hjmLiiPgdFt8osLn` · LE·C Sender `lJG5c1smrngiyVur` · LE·D Error Handler `PgsU5itZzVVROpuX` · LE·E Inbox Replies `nRh8DKGmQsxmgdlo`
- API owns the state machine, caps, idempotency, headers — never re-implemented in n8n nodes
- **Live sending verified 9 Nov**: dry_run=false, warm-up ramp (day 1 = 20/day, 5/hour), real prospects mailed; cap 100/day FINAL
- Mail auth: MX+SPF OK, **DKIM passes** (hostingermail1). **One owner task remains**: delete the older duplicate `_dmarc` TXT in Vercel DNS (permerror "Multiple policies"), then upgrade to p=quarantine
- Inbox replies: deterministic `Re: <subject>`, no-evidence rule (never describe a site when lead is null)
- Its own local BM25-lite RAG over kalki-context.json (this is lead-engine's, NOT the deleted prana RAG)
- Publishable prices only: ₹5,999 / 5,000 / 14,999 / 29,999 / 49,999 / 2,50,000
- IPv4-first DNS pinned (IPv6 hangs to Apollo/Agnes on this VPS)

---

## 11. Security & governance

- Tap Law enforced at three layers: prompt law + staged-ops queue + mcp-bridge staging-only
- `/internal/*` basic auth; HOOK_TOKEN for stage/heal; MCP bearer via n8n
- Secrets only in `/opt/siddhi-ai/.env` (7 dated backups); never in HTML, never in chat, never in memory files
- Headers: nosniff, referrer-policy, no-store, X-Request-ID per request; per-route rate limits
- PostgREST PII lockdown; RLS perf migration applied
- Backups daily + RAG-purge safety dumps before the 18-Nov deletion

## 12. Native OpenCode / MCP connectivity

MCP `siddhi` → tunnel `/mcp-server/http`, Bearer n8n MCP key (owner: n8n → Settings → MCP Server).
Read-only tools: get_fleet_pulse · list_employees · list_assignments · search_kalki_knowledge · current_time_ist · Calculator.

---

## 13. Current state scorecard (20 Nov 2026)

🟢 Public app 200 · 22 containers up · all 10 core endpoints 200 · RAM 1368 MB free (6 GB upgrade landed) · load 0.45 · backups 3/3 nights OK · agent engine 161 successful runs · tell-first reports flowing · Tap Law queue live
🟡 authentik-worker Exited(143) · 19 interrupted + 5 failed runs (post-mortem pending) · pulse undercount patch staged locally (needs one API restart on owner tap) · quick-tunnel URL rotates (permanent domain = owner DNS decision)
🔴 none

## 14. Roadmap (owner sequence)

1. **Now**: pulse patch deploy (on tap) · 18-screen browser sweep · failed-run post-mortem · playbook top-up for headless-Linux (#54)
2. **Next**: auto-mode expansion — enable schedules, more employee hires, lane tuning; SSE upgrade optional (poll already live)
3. **Afterwards (owner's words)**: teacher mode — AI courses: teach, guide, take tests (separate phase, not started)
4. **Owner-deferred (do not nag)**: HTTPS flip · permanent domain DNS · Google/Meta/GBP/LinkedIn verification · Razorpay live · Restic→R2 · DPDP · zram/cap_drop · OMNI_API_KEY · Listmonk SMTP · IndicF5 HF gate · DMARC duplicate record

## 15. Deploy discipline

- Live truth = `/opt/siddhi-ai/`; local mirror = `D:\rahu\siddhi-edit\current\` (pulled 19 Nov). Root-level siddhi-edit files are Nov 15–16 vintage — **never deploy them over the live build**
- Flow: edit mirror → `scp -o BatchMode=yes <file> aic-vps:/opt/siddhi-ai/<path>` (api build context is /opt/siddhi-ai/api/) → `docker compose build siddhi-api && up -d` → health curl + verify_gates2.sh / verify_full.sh
- nginx resolver 127.0.0.11 valid=5s — keep (fixes recreated-container 502s)
- fastembed stays in siddhi-embed (Alpine musl + onnxruntime-node in API = segfault; never "fix" with gcompat)
- RAG stays deleted. No new services without RAM headroom or owner command.