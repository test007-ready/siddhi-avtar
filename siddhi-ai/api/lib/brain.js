// api/lib/brain.js — Sprint 1: 5-Lane Free-Tier OmniRoute Gateway (Lovable-grade)
// Lanes: 1 fast-tool-exec (default 90% of turns — Lite models via nested combo),
//        2 deep-planner (max 1 call on complex campaigns — 550B),
//        3 parallel-bulk (SHIKARI/PRACHAR/MUNIM — p2c, no native tool_calls),
//        4 scrape-digest (heavy web — context-relay),
//        5 critic-judge & vision (high-stakes QA).
const llm = require('./llm.js');

const FAST_TOOL_EXEC_MODELS = ['groq/llama-3.3-70b-versatile', 'gemini/gemini-2.5-flash', 'mistral/mistral-large-latest'];

function one(r) { return String(r || '').split('\x1e')[0]; }
function rows(r) { return String(r || '').split('\n').filter(Boolean).map(l => l.split('\x1e')[0]).filter(Boolean); }

/* Turn-0 Live Connected Manifest — injected into EVERY run's system prompt.
   5ms SQL on siddhi_oauth_tokens + siddhi_connected_platforms (authoritative,
   kills the 2-3 wasted status turns per run — the Lovable disconnect). */
async function turn0Manifest(ctx) {
  const q = ctx && ctx.q, qq = ctx && ctx.qq;
  if (!q) return '';
  const lines = [];
  try {
    const r = await q(`select coalesce(email,'') from siddhi_oauth_tokens order by id`);
    for (const l of rows(r)) lines.push('google_workspace : ACTIVE | engine=google | acct="' + l + '"');
  } catch {}
  try {
    const r = await q(`select platform||' | '||coalesce(engine,'zernio')||' | '||coalesce(account_id,'')||' | '||coalesce(profile_id,'') from siddhi_connected_platforms where active order by platform`);
    for (const l of rows(r)) lines.push(l);
  } catch {}
  const out = lines.filter(Boolean).map(l => '- ' + l).join('\n');
  return out ? 'LIVE CONNECTED APPS (AUTHORITATIVE — DO NOT call status/accounts tools):\n' + out + '\n' : 'NO LIVE APPS — call request_connect if the owner asks for a platform.';
}

/* Canonical ProjectContext — Lovable-grade Markdown projection from
   siddhi_trajectory_events. Stable across providers (kills cross-provider 400s),
   flattens past tool calls into crisp observations. */
async function projectContext(ctx, runId) {
  const q = ctx && ctx.q, qq = ctx && ctx.qq;
  if (!q || !runId) return [];
  let raw = [];
  try {
    raw = rows(await q(`select seq||' | '||event_type||' | '||actor||' | '||coalesce(payload::text,'') from siddhi_trajectory_events where run_id='${qq(runId)}' order by seq limit 50`));
  } catch {}
  if (!raw.length) return [];
  return raw.map(l => {
    const p = l.split(' | ');
    return { role: 'assistant', content: '[STEP ' + (p[0]||'') + ' | tool: ' + (p[3]||'').slice(0,60) + ' | ' + (p[1]||'') + '] ' + String(p[4]||'').slice(0, 300) };
  }).slice(0, 24);
}

/* Dual-Mode Tool Parser (Anthropic-benchmark) — message.tool_calls first,
   then fenced JSON, then Lovable-style {"tool","args"}, then <tool_call> salvage. */
function flatValidate(a) {
  const seen = new Set(), issues = [];
  const walk = (v, path) => {
    if (Array.isArray(v)) {
      if (v.length > 0 && typeof v[0] === 'object' && v[0]) {
        if (path.includes('oneOf') || path.includes('anyOf')) issues.push('nested ' + path);
        v.forEach((x, i) => walk(x, path + '[' + i + ']'));
      }
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) { if (seen.has(k)) issues.push('dup ' + k); seen.add(k); walk(x, path + '.' + k); }
    }
  };
  walk(a, '');
  return { ok: issues.length === 0, issues };
}

function parseToolCalls(msg) {
  if (msg && msg.tool_calls && msg.tool_calls.length) {
    const t = msg.tool_calls[0], fn = t && t.function;
    let args = {}; try { args = JSON.parse(fn && fn.arguments || '{}') || {}; } catch {}
    return { tool: fn && fn.name || null, args, say: (msg.content || '').trim() };
  }
  const s = String(msg && msg.content || '');
  const m = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (m) {
    try {
      const a = JSON.parse(m[1].trim());
      if (a && (a.tool || a.tool_slug)) return { tool: a.tool || a.tool_slug || null, args: a.args || {}, say: (a.say || '').trim() };
      if (a && a.action) return { tool: a.action || null, args: a.arguments || {}, say: (a.text || a.summary || '').trim() };
      const v = flatValidate(a); if (v.ok) return { tool: a.tool || a.tool_slug || null, args: a.args || {}, say: (a.say || '').trim() };
    } catch {}
  }
  const tm = s.match(/<+\s*tool_call\s*>\s*([a-z_][a-z0-9_]*)\s*<+\/\s*tool_call\s*>/i);
  if (tm) return { tool: tm[1], args: {}, say: s.replace(tm[0], '').trim() };
  return { tool: null, args: {}, say: s.slice(0, 300) };
}

/* Intent Fast-Path Router — 0ms classifier: repeatable macros + single-app actions. */
function intentFastPath(text) {
  const t = String(text || '');
  const low = t.toLowerCase();
  const M = [
    { re: /\bgbp(0|)? ?review sweep|new [1-5]?[0-9]? ?(gmbp|google my business|gbp) (reviews?|review reply)/i, macro: 'macro_gbp_review_sweep' },
    { re: /\bc(&a)??ompetitor(s|\u2019s)? (review|complaint|lead)/i, macro: 'macro_shikari_rival_hunt' },
    { re: /\breal(-| )?photo (campaign|polish|studio)|polish (the )?(shop|store|office|studio|shop) (photo|pic)/i, macro: 'macro_real_photo_campaign' },
    { re: /\bmotion reel|15s (reel|video)|ffmpeg.*reel/i, macro: 'macro_motion_reel_create' },
    { re: /\bgm(ail) triage|draft (the )?(emails|replies)/i, macro: 'macro_gmail_triage_draft' },
    { re: /\bqr standee|print(?:able)? (banner|standee)|dual-option (landing|standee)/i, macro: 'macro_qr_standee_generate' },
  ];
  for (const m of M) if (m.re.test(low)) return { lane: 1, macro: m.macro, intent: low.slice(0, 160) };
  return { lane: 1, macro: null, intent: low.slice(0, 160) };
}

/* Lane-1 Fast-Tool-Exec — p2c race of Lite models (nestedComboMode: execute).
   0.8–2.2s TTFT, kills the 550B-per-turn slowness on tool loops. */
async function chatLane1(messages, opts = {}) {
  const models = opts.models || FAST_TOOL_EXEC_MODELS;
  const mk = () => llm.chat(messages, Object.assign({ lane: 'chat' }, opts, { models }));
  let firstErr;
  const race = models.map(m => mk().catch(e => { firstErr = e; return null; }));
  for (const p of race) {
    try { const r = await p; if (r) return r; } catch (e) { firstErr = e; }
  }
  return mk().catch(e => { throw firstErr || e; });
}

/* OmiRoute-Decision telemetry — log strategy/provider per step into the trajectory. */
async function recordOmniDecision(ctx, runId, decision) {
  if (!ctx || !runId || !decision) return;
  const q = ctx.q, qq = ctx.qq;
  const d = JSON.stringify(decision).slice(0, 400);
  await q(`insert into siddhi_trajectory_events (run_id, seq, event_type, actor, payload)
           values ('${qq(runId)}', (select coalesce(max(seq),0)+1 from siddhi_trajectory_events where run_id='${qq(runId)}'), 'omni_decision', 'brain', '${qq(d)}')
           on conflict on (run_id, seq) do nothing`).catch(() => {});
}

module.exports = { turn0Manifest, projectContext, parseToolCalls, intentFastPath, chatLane1, recordOmniDecision, FAST_TOOL_EXEC_MODELS };
