/* SIDDHI commander.js — natural language → executable action plan for the DESK and WEB chambers.
   The owner speaks/types an intent; the fast brain compiles it into a short strict action list.
   Actions execute server-side (desktop: glassbox control plane / web: steel CDP). */
'use strict';

const llm = require('./llm');

const DESK_DOC = `Target: SIDDHI's own Linux desktop (Firefox ESR on a 1600x1000 display). Available actions:
- {"do":"open","url":"https://..."}  open a URL in Firefox (http/https/file/about only)
- {"do":"click","x":number,"y":number}  click at absolute desktop coords (display is 1600x1000)
- {"do":"type","text":"..."}  type text into the focused element
- {"do":"key","keys":"Return|Tab|Escape|ctrl+l|ctrl+t|ctrl+w|Up|Down|..."}
- {"do":"scroll","dy":number}  positive=down, negative=up (multiples of 100)
- {"do":"exec","cmd":"bash one-liner"}  run a shell command in the window (destructive verbs are refused)
- {"do":"wait","ms":number<=5000}  let the page/app settle
- {"do":"say","text":"..."}  terminal: your final answer in first person as SIDDHI
Rules: 1-12 actions. NEVER invent URLs beyond the intent. Prefer ONE obvious path (direct URL > typing search). For searches construct the search URL directly (e.g. google.com/search?q=...). If the goal is conversational or needs eyes, use only say/wait.`;

const WEB_DOC = `Target: the SIDDHI web chamber (Steel headless Chromium, one live page). Available actions:
- {"do":"open","url":"https://..."}  navigate the chamber page
- {"do":"click","x":number,"y":number}  or {"do":"click","selector":"css"}  click element
- {"do":"type","text":"..."}  type into the focused field
- {"do":"key","keys":"Return|Tab|Escape|..."}
- {"do":"scroll","dy":number}
- {"do":"read"}  extract the page's visible text
- {"do":"wait","ms":number<=5000}
- {"do":"say","text":"..."}  terminal: final answer, first person as SIDDHI
Rules: 1-12 actions. Prefer direct URLs with query params. If asked to research/summarize/compare, open the right page then read it, then say the result. Never fabricate content.`;

function extractJson(text) {
  const s = String(text || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf('{');
  if (start < 0) return null;
  // brace-balance scan, tolerant of trailing prose
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { try { return JSON.parse(body.slice(start, i + 1)); } catch { return null; } } }
  }
  return null;
}

const clampActions = (actions) =>
  (Array.isArray(actions) ? actions : []).slice(0, 12)
    .map((a) => (a && typeof a === 'object' ? a : null))
    .filter(Boolean)
    .map((a) => {
      const doName = String(a.do || '').toLowerCase().slice(0, 20);
      const out = { do: doName };
      if (a.url != null) out.url = String(a.url).slice(0, 800);
      if (a.text != null) out.text = String(a.text).slice(0, 2000);
      if (a.keys != null) out.keys = String(a.keys).slice(0, 60);
      if (a.cmd != null) out.cmd = String(a.cmd).slice(0, 1000);
      if (a.selector != null) out.selector = String(a.selector).slice(0, 300);
      if (a.x != null) out.x = Number(a.x) || 0;
      if (a.y != null) out.y = Number(a.y) || 0;
      if (a.dy != null) out.dy = Number(a.dy) || 0;
      if (a.ms != null) out.ms = Math.min(5000, Math.max(0, Number(a.ms) || 0));
      return out;
    })
    .filter((a) => ['open', 'click', 'type', 'key', 'scroll', 'exec', 'wait', 'read', 'say'].includes(a.do));

async function plan(instruction, mode /* 'desktop' | 'web' */, context) {
  const goal = String(instruction || '').trim().slice(0, 1200);
  if (!goal) return { ok: false, error: 'empty instruction', actions: [] };
  const doc = mode === 'web' ? WEB_DOC : DESK_DOC;
  const ctx = context && (context.url || context.title)
    ? `\n\nCURRENT PAGE: url="${String(context.url || '').slice(0, 300)}" title="${String(context.title || '').slice(0, 200)}" — the chamber is ALREADY on this page; do not re-open it unless the goal says so, and use read for its content.`
    : '';
  const prompt = `${doc}${ctx}\n\nOWNER SAID: "${goal}"\n\nCompile the goal into actions. Respond with ONLY this raw JSON, nothing else:\n{"actions":[...],"say":"one line, first person, what you did or did not manage"}\nIf the goal is impossible or ambiguous, return actions with one say explaining exactly what you need (one question max).`;
  try {
    const r = await llm.chat([{ role: 'user', content: prompt }], { model: process.env.OMNI_STEP_MODEL || 'sidhi-pool', max_tokens: 1100, timeout: 30000, temperature: 0.2 });
    const j = extractJson(r && r.content);
    if (!j) return { ok: false, error: 'planner returned unparseable output', actions: [] };
    return { ok: true, actions: clampActions(j.actions), say: String(j.say || '').slice(0, 500) };
  } catch (e) {
    return { ok: false, error: 'planner failed: ' + String((e && e.message) || e).slice(0, 300), actions: [] };
  }
}

async function summarizeReading(question, pageText, pageUrl, pageTitle) {
  const text = String(pageText || '').slice(0, 12000);
  if (!text.trim()) return null;
  const prompt = `The owner asked: "${String(question || '').slice(0, 800)}"\n\nPAGE (${pageTitle || ''} — ${pageUrl || ''}):\n${text}\n\nAnswer the owner's question directly and concretely, using ONLY facts visible on the page. 1-4 sentences, plain text, no markdown.`;
  try {
    const r = await llm.chat([{ role: 'user', content: prompt }], { model: process.env.OMNI_STEP_MODEL || 'sidhi-pool', max_tokens: 400, timeout: 45000, temperature: 0.2 });
    return String(r.content || '').trim();
  } catch (e) {
    return null;
  }
}

module.exports = { plan, summarizeReading };
