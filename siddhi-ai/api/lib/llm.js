/* SIDDHI llm.js — OmniRoute gateway client, hardened for the sovereign box.
   Lane-routed model orchestration with circuit breaker + latency telemetry.

   Field data from this fleet (same box, same gateway; chat/fast/reason/step env vars all resolve to
   the nemotron route today):
   - nvidia/nvidia/nemotron-3-ultra-550b-a55b  (direct NIM route): ~1s cold — primary for every lane
   - sidhi-pool                                (orchestrator pool): ~1s measured — the alternate
   - auto/pro-fast, auto/smart                 : 0/16 calls succeeded on 2026-11-23, each a 63.7s
                                                 timeout — NOT in any lane (see the LANES table)
   - auto/pro-reasoning, auto/coding           : no traffic recorded here, so unproven as a fallback
   - auto/best-vision / auto/vision            (eyes.js lane, handled there)

   Rules: one caller timeout bounds the WHOLE candidate chain (PER_TRY_MS per model, then stop), the
   breaker trips after 2 consecutive failures on a lane and its cooldown doubles with each failure up
   to 30 min, so a model that has never answered here cannot cost 60s every 90s. Every call is
   timed and recorded (last 200 kept) and served at GET /api/brain/stats. */
'use strict';

const OMNI_URL = process.env.OMNI_URL || 'http://siddhi-omniroute:20128';
const OMNI_KEY = process.env.OMNI_API_KEY || '';
const CHAT_MODEL = process.env.OMNI_CHAT_MODEL || 'sidhi-pool';
const REASON_MODEL = process.env.OMNI_REASON_MODEL || 'nvidia/nvidia/nemotron-3-ultra-550b-a55b';
const CODE_MODEL = process.env.OMNI_CODE_MODEL || 'nvidia/nvidia/nemotron-3-ultra-550b-a55b';
const FAST_MODEL = process.env.OMNI_FAST_MODEL || 'sidhi-pool';
/* The agentic control loop (plan / decide-next-step / report) is a routing job, not a reasoning job,
   and it runs SEQUENTIALLY — so its model choice multiplies by every step. Measured on this box with
   the exact planner prompt (4 calls each, 2026-11-23):
     sidhi-pool                                     4/4 ok, valid JSON, p50 1.23s  max 1.35s
     nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning  4/4 ok, valid JSON, p50 2.55s  max 2.98s
     nvidia/nvidia/nemotron-3-ultra-550b-a55b        4/4 ok, p50 5.40s  max 6.39s  (what every lane used)
     nvidia/nvidia/nemotron-3.5-lightning-30b-a3b   0/2 — HTTP 200 with an EMPTY completion, dead here
   An 8-step plan on the 550B was 10 sequential calls ≈ 5-6 minutes for work the tools finish in 0.4s. */
const CTRL_MODEL = process.env.OMNI_CTRL_MODEL || 'sidhi-pool';
const CTRL_ALT = process.env.OMNI_CTRL_ALT_MODEL || 'nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';

/* lane → ordered candidate models.
   Measured on this box against this gateway (GET /api/brain/stats, 46-call window):
     nvidia/nemotron-3-ultra-550b-a55b  22 ok / 8 fail, avg 9.5s, ~1.0s warm   → primary
     sidhi-pool                          answers in ~1.0s                       → proven alternate
     auto/pro-fast                       0 ok / 8 fail, every call a 63.7s timeout
     auto/smart                          0 ok / 8 fail, every call a 63.7s timeout
   The dead two used to sit in the chat lane behind nemotron, so a single hiccup cost ~127 seconds of
   sequential timeouts before the answer came back — that was the "1 to 2 minutes to check WhatsApp
   status". A candidate only earns its place by answering here. auto/pro-reasoning has no traffic at
   all in this window, so it is not listed as a fallback either. */
/* Lane order is earned by answering on THIS gateway, and the pool is no longer the safe second
   member: as of 26 Nov 2026 the DuckDuckGo-backed sidhi-pool returns gateway 400 for its models
   (/api/brain/stats: 2 calls, 0 ok), so a chat turn that timed out on the 550B had no live fallback
   and the answer came back as the "no prose" placeholder. nemotron-3-nano-omni sits between them —
   measured 4/4 ok, p50 2.55s on the planner prompt — so a slow primary now degrades to a model that
   answers instead of degrading to nothing. */
const LANES = {
  chat:   [FAST_MODEL, CTRL_ALT, 'sidhi-pool'],
  reason: [REASON_MODEL, CTRL_ALT, 'sidhi-pool'],
  code:   [CODE_MODEL, CTRL_ALT, 'sidhi-pool'],
  agent:  [REASON_MODEL, CTRL_ALT, 'sidhi-pool'],
  /* control loop: the JSON-decides-next-step lane. Both members answered here; the 550B never does. */
  ctrl:   [CTRL_MODEL, CTRL_ALT],
  vision: ['auto/best-vision', 'auto/vision'] /* eyes.js uses this lane */
};
const LEGACY_CHAIN = [REASON_MODEL, 'sidhi-pool'].filter(Boolean);
const FALLBACK_MODELS = LEGACY_CHAIN;

const MAX_TIMEOUT = 120000;
/* One caller-supplied timeout now bounds the whole candidate chain instead of restarting it per model:
   a healthy answer here takes ~1-10s, so 20s per try is generous headroom, and the chain stops early
   rather than spending another full budget on a model that can only be reached inside the deadline. */
const PER_TRY_MS = 20000;
const MIN_TRY_MS = 4000;
const BREAKER_TRIP_FAILS = 2;
const BREAKER_COOLDOWN_MS = 90000;
const BREAKER_COOLDOWN_MAX = 30 * 60000;
const STATS_MAX = 200;
const breaker = new Map();   /* model -> { fails, until, lane } */
const stats = [];            /* rolling telemetry */

function nowMs() { return Date.now(); }

function laneOf(opts) {
  const l = String((opts && opts.lane) || 'chat').toLowerCase();
  return LANES[l] ? l : 'chat';
}

function breakerSkip(model) {
  const b = breaker.get(model);
  if (b && b.until > nowMs()) return true;
  /* Cooldown expired: let it try again but KEEP the failure count, so a model that has never worked
     here backs off further each time instead of getting a fresh 90s allowance forever. A success
     clears the record entirely in record(). */
  if (b) b.until = 0;
  return false;
}

function record(model, lane, ms, ok, error) {
  stats.push({ model, lane, ms, ok: !!ok, error: error ? String(error).slice(0, 120) : undefined, ts: nowMs() });
  if (stats.length > STATS_MAX) stats.splice(0, stats.length - STATS_MAX);
  const b = breaker.get(model) || { fails: 0, until: 0, lane };
  if (ok) { breaker.delete(model); return; }
  b.fails += 1;
  if (b.fails >= BREAKER_TRIP_FAILS) {
    b.until = nowMs() + Math.min(BREAKER_COOLDOWN_MS * 2 ** (b.fails - BREAKER_TRIP_FAILS), BREAKER_COOLDOWN_MAX);
  }
  breaker.set(model, b);
}

/* Each lane's lead model. Without this table a new lane silently inherited CODE_MODEL, so an
   explicitly-chosen fast lane would still have started on the 550B. */
const LANE_PRIMARY = { chat: CHAT_MODEL, reason: REASON_MODEL, code: CODE_MODEL, agent: REASON_MODEL, ctrl: CTRL_MODEL };

function candidates(opts) {
  const lane = laneOf(opts);
  const preferred = opts.model || LANE_PRIMARY[lane] || REASON_MODEL;
  const ordered = [preferred, ...LANES[lane]];
  const seen = new Set();
  const out = [];
  for (const m of ordered) {
    if (!m || seen.has(m)) continue;
    seen.add(m);
    if (!breakerSkip(m)) out.push(m);
  }
  /* if everything is broken, try the raw chain anyway — a last gasp beats a dead brain */
  if (!out.length) for (const m of LEGACY_CHAIN) if (!out.includes(m)) out.push(m);
  return { lane, models: out };
}

function authHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (OMNI_KEY) h.Authorization = 'Bearer ' + OMNI_KEY;
  return h;
}

function getStats() {
  const byModel = {};
  for (const s of stats) {
    const e = (byModel[s.model] = byModel[s.model] || { calls: 0, ok: 0, fail: 0, msTotal: 0, lane: s.lane, lastTs: 0, lastError: null });
    e.calls += 1; if (s.ok) e.ok += 1; else { e.fail += 1; e.lastError = s.error || null; }
    e.msTotal += s.ms; e.lastTs = Math.max(e.lastTs, s.ts);
  }
  for (const m of Object.keys(byModel)) {
    const e = byModel[m];
    e.avg_ms = e.calls ? Math.round(e.msTotal / e.calls) : 0;
    delete e.msTotal;
  }
  const tripped = [];
  /* Only a model actually sitting in cooldown belongs here. The record is kept after cooldown with
     its failure count so the backoff escalates, and reporting that as "tripped" made the stats page
     claim a block that was not in force. */
  for (const [model, b] of breaker.entries()) {
    if (b.until <= nowMs()) continue;
    tripped.push({ model, lane: b.lane, fails: b.fails, open_until: new Date(b.until).toISOString() });
  }
  return {
    ok: true,
    lanes: LANES,
    breaker: { tripped, threshold_fails: BREAKER_TRIP_FAILS, cooldown_ms: BREAKER_COOLDOWN_MS },
    models: byModel,
    window: 'last ' + stats.length + ' calls',
    hasKey: !!OMNI_KEY,
    ts: new Date().toISOString()
  };
}

async function chat(messages, opts = {}) {
  const { lane, models } = candidates(opts);
  let lastErr = null;
  /* opts.timeout is now a DEADLINE for the whole call, not a per-model allowance. */
  const deadline = nowMs() + Math.min(Number(opts.timeout) || 60000, MAX_TIMEOUT);
  for (const model of models) {
    const t0 = nowMs();
    const left = deadline - t0;
    if (left < MIN_TRY_MS) { if (!lastErr) lastErr = new Error('llm deadline reached after ' + (models.length - 1) + ' candidate(s)'); break; }
    try {
      const body = {
        model,
        messages,
        temperature: opts.temperature == null ? 0.35 : opts.temperature,
        max_tokens: opts.max_tokens || 1600
      };
      if (opts.tools) { body.tools = opts.tools; body.tool_choice = opts.tool_choice || 'auto'; }
      const r = await fetch(OMNI_URL + '/v1/chat/completions', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(PER_TRY_MS, left))
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = 'gateway ' + r.status + ': ' + String((d && d.error && d.error.message) || JSON.stringify(d).slice(0, 160)).slice(0, 160);
        lastErr = new Error(msg);
        record(model, lane, nowMs() - t0, false, msg);
        continue;
      }
      const msg = d.choices && d.choices[0] && d.choices[0].message;
      const hasPayload = msg && (String(msg.content || '').trim() || (msg.tool_calls && msg.tool_calls.length));
      if (!hasPayload) {
        lastErr = new Error('empty completion');
        record(model, lane, nowMs() - t0, false, 'empty completion');
        continue;
      }
      record(model, lane, nowMs() - t0, true);
      return {
        content: String(msg.content || ''),
        tool_calls: msg.tool_calls || null,
        model: d.model || model,
        usage: d.usage || null,
        provider: 'omniroute',
        lane
      };
    } catch (e) {
      const msg = String(e && e.message ? e.message : e).slice(0, 160);
      lastErr = e;
      record(model, lane, nowMs() - t0, false, msg);
    }
  }
  const err = new Error('llm unavailable: ' + String(lastErr && lastErr.message).slice(0, 200));
  err.code = 'LLM_DOWN';
  throw err;
}

/* Streaming failover, same lane ladder as chat(). Retrying is only safe BEFORE the first character
   reaches the caller: once deltas have been emitted, replaying a second model would append a
   duplicated answer to the same bubble, so a mid-stream break is reported instead of retried.
   The old comment promised this ladder and the code sent one request with no failover, so a single
   cold model hung the chat stream with nothing behind it. */
async function streamChat(messages, opts, onDelta) {
  const o = opts || {};
  const { lane, models } = candidates(o);
  /* The caller's timeout is a deadline for the whole ladder, not per model. */
  const deadline = nowMs() + Math.min(Number(o.timeout) || 90000, MAX_TIMEOUT);
  let lastErr = null;
  let emitted = 0;
  for (const model of models) {
    const t0 = nowMs();
    const left = deadline - t0;
    if (left < MIN_TRY_MS) { if (!lastErr) lastErr = new Error('stream deadline reached after ' + models.indexOf(model) + ' candidate(s)'); break; }
    emitted = 0;
    try {
      const r = await fetch(OMNI_URL + '/v1/chat/completions', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ model, messages, temperature: o.temperature == null ? 0.35 : o.temperature, max_tokens: o.max_tokens || 1600, stream: true }),
        signal: AbortSignal.timeout(left)
      });
      if (!r.ok || !r.body) {
        const msg = 'stream http ' + r.status;
        lastErr = new Error(msg);
        record(model, lane, nowMs() - t0, false, msg);
        continue;
      }
      record(model, lane, nowMs() - t0, true);
      let model2 = model;
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '', full = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const j = JSON.parse(payload);
            if (j.model) model2 = j.model;
            const delta = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
            if (delta) { emitted += delta.length; full += delta; if (onDelta) onDelta(delta); }
          } catch { /* partial SSE frame */ }
        }
      }
      if (!full.trim()) {
        lastErr = new Error('empty stream');
        if (!emitted) { record(model, lane, nowMs() - t0, false, 'empty stream'); continue; }
        return { content: '', model: model2, provider: 'omniroute', lane, incomplete: true, error: 'The model answered with nothing. Nothing was sent.' };
      }
      return { content: full, model: model2, provider: 'omniroute', lane };
    } catch (e) {
      const msg = String(e && e.message ? e.message : e).slice(0, 160);
      lastErr = e;
      record(model, lane, nowMs() - t0, false, msg);
      if (emitted) break; /* text already on the caller's screen — failover would duplicate it */
    }
  }
  const err = new Error('llm unavailable: ' + String(lastErr && lastErr.message).slice(0, 200));
  err.code = 'LLM_DOWN';
  err.partial = emitted > 0;
  throw err;
}

let cachedModels = null;
let cachedModelsAt = 0;
async function listGatewayModels(force = false) {
  if (!force && cachedModels && nowMs() - cachedModelsAt < 60000) return cachedModels;
  const t0 = nowMs();
  try {
    const r = await fetch(OMNI_URL + '/v1/models', { headers: authHeaders(), signal: AbortSignal.timeout(5000) });
    if (!r.ok) return { ok: false, status: r.status, latencyMs: nowMs() - t0, models: [] };
    const d = await r.json().catch(() => ({}));
    const list = Array.isArray(d && d.data) ? d.data.map(m => ({ id: m.id, owned_by: m.owned_by || 'omniroute' })) : [];
    cachedModels = { ok: true, status: 200, latencyMs: nowMs() - t0, count: list.length, models: list };
    cachedModelsAt = nowMs();
    return cachedModels;
  } catch (e) {
    return { ok: false, status: 0, latencyMs: nowMs() - t0, error: String(e && e.message || e).slice(0, 140), models: [] };
  }
}

function resetBreakers(model) {
  if (model) { breaker.delete(String(model)); return { cleared: 1, model: String(model) }; }
  const count = breaker.size;
  breaker.clear();
  return { cleared: count };
}

function setLaneModel(lane, model) {
  const key = String(lane || '').toLowerCase();
  const m = String(model || '').trim();
  if (!LANES[key]) return { ok: false, error: 'Unknown lane: ' + key };
  if (!m || m.length > 160 || /[\s\r\n]/.test(m)) return { ok: false, error: 'Invalid model id.' };
  LANE_PRIMARY[key] = m;
  LANES[key] = [m, ...LANES[key].filter(x => x !== m)];
  return { ok: true, lane: key, primary: m, chain: LANES[key] };
}

async function probeLanes() {
  const targets = ['chat', 'ctrl', 'reason'];
  const out = [];
  for (const lane of targets) {
    const t0 = nowMs();
    try {
      const r = await chat([{ role: 'user', content: 'Reply OK' }], { lane, max_tokens: 8, temperature: 0, timeout: 12000 });
      out.push({ lane, ok: true, model: r.model, latencyMs: nowMs() - t0 });
    } catch (e) {
      out.push({ lane, ok: false, error: String(e && e.message || e).slice(0, 120), latencyMs: nowMs() - t0 });
    }
  }
  return out;
}

module.exports = { chat, streamChat, models: FALLBACK_MODELS, LANES, LANE_PRIMARY, getStats, listGatewayModels, resetBreakers, setLaneModel, probeLanes, OMNI_URL, hasKey: !!OMNI_KEY };
