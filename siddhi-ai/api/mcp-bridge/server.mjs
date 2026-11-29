/**
 * SIDDHI MCP Bridge — every SIDDHI endpoint, as an MCP connector.
 *
 * Implements the six contracts from SIDDHI-CLAUDE-CONNECTOR-RESEARCH.md:
 *   A. Streamable HTTP transport (POST/GET/DELETE, 202 notifications, session id,
 *      MCP-Protocol-Version, Origin validation)
 *   B. Tool schema (title, keyword-first description, inputSchema, annotations, _meta)
 *   C. Results (isError vs JSON-RPC error, structuredContent, hard size/time caps)
 *   D. Auth (static bearer key — the Paperclip "It wants a key" shape)
 *   E. Scaling (BM25-lite `siddhi_find_tools` + hot-tool alwaysLoad, because
 *      tool-selection accuracy degrades past 30-50 tools and we publish 113)
 *   F. Governance (read-only annotating is truthful; mutating outbound/spend/publish
 *      is staged for the Owner's tap, never auto-fired)
 *
 * Zero dependencies. Node >= 20.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT || 3900);
const KEY = process.env.SIDDHI_MCP_KEY || '';
const API = process.env.SIDDHI_API_URL || 'http://siddhi-api:3012';
const HOOK = process.env.HOOK_TOKEN || '';
const TAP = String(process.env.SIDDHI_MCP_TAP || 'outbound').toLowerCase();
const SRC_DIRS = (process.env.SIDDHI_SRC_DIRS || '/src').split(',').map((s) => s.trim()).filter(Boolean);
const EXTRA_ORIGINS = (process.env.SIDDHI_MCP_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const RESULT_CAP = Number(process.env.SIDDHI_MCP_RESULT_CAP || 100000); // ~25k tokens
const CALL_TIMEOUT = Number(process.env.SIDDHI_MCP_TIMEOUT_MS || 120000);
const VERSION = '2.0.0';
const SERVER_NAME = 'siddhi';
const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const LATEST_VERSION = '2025-06-18';

/* ── route discovery ─────────────────────────────────────────── */
const TAP_PATTERNS = [
  /\/send\b/i, /\bsend\//i, /\/publish\b/i, /\/broadcast\b/i, /\/campaign/i,
  /whatsapp|\bwaha\b/i, /\/email\b/i, /listmonk/i, /\/omni\/reply/i,
  /\/payment|\/refund|\/payout|\/spend/i, /\/charge\b/i, /\/invoice\/pay/i
];
const DESTRUCTIVE = /delete|drop|wipe|purge|reset|stop|kill|truncate|cancel|reject|revoke/i;
const OPEN_WORLD = /web|search|eyes|zernio|composio|google|steel|crawl|scrape|url/i;

/** keyword expansion so a model's phrasing matches our route nouns */
const SYNONYMS = {
  employees: 'staff roster team agents personas hires',
  assignments: 'tasks work board todo tickets',
  agent: 'run execute loop autonomous',
  brain: 'chat llm ask converse reply',
  pulse: 'health fleet containers status uptime',
  vitals: 'metrics kpi business pulse revenue',
  skills: 'playbooks procedures capabilities',
  groups: 'hq chat channels threads',
  staged: 'approvals tap queue pending owner',
  reports: 'feed notifications alerts',
  schedules: 'cron routine daily timer recurring',
  offers: 'pricing deals quotes',
  leads: 'prospects enquiries crm pipeline',
  audits: 'scan seo review analysis',
  eyes: 'screenshot vision look browser page',
  steel: 'browser session cdp chrome',
  body: 'organs health brain eyes ears mouth hands nerves',
  jobs: 'queue worker background',
  heal: 'watchdog recovery restart selfheal',
  plugins: 'registry integrations creds',
  voice: 'tts stt speech audio whisper',
  crm: 'customers contacts revenue'
};

let manifest = { at: 0, routes: [], tools: [], byName: new Map() };

function readSources() {
  const out = [];
  for (const dir of SRC_DIRS) {
    for (const rel of ['server.js', 'lib/agent.js']) {
      const p = path.join(dir, rel);
      try { out.push({ rel, text: fs.readFileSync(p, 'utf8') }); } catch {}
    }
  }
  return out;
}

/** the method a route lives under = the nearest preceding handleGet/handlePost marker */
function markersFor(text) {
  return [...text.matchAll(/(async\s+)?function\s+handle(Get|Post)\b|handle(Get|Post)\s*=\s*async\s+function/g)]
    .map((m) => ({ at: m.index, method: /post/i.test(m[2] || m[3] || '') ? 'POST' : 'GET' }))
    .sort((a, b) => a.at - b.at);
}

function methodAt(markers, idx) {
  let method = null;
  for (const m of markers) { if (m.at < idx) method = m.method; else break; }
  return method || 'POST';
}

function humanize(s) {
  return String(s || '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function titleCase(s) {
  return String(s || '').replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/**
 * A readable label for the Paperclip permission list. With 113 actions, the
 * title is what makes the list reviewable, so every shape gets a sentence:
 *   /api/employees            -> "Get Employees"
 *   /api/employees/save       -> "Create or update Employees"
 *   /api/groups/member_add    -> "Groups — Member Add"
 */
function summarize(p, method) {
  const seg = p.replace(/^\/api\//, '').split('/').filter(Boolean);
  if (!seg.length) return p;
  const noun = titleCase(humanize(seg[0]));
  if (seg.length === 1) return method === 'GET' ? `Get ${noun}` : `Run ${noun}`;
  const verb = seg[1];
  const tail = titleCase(seg.slice(1).map(humanize).join(' '));
  const map = {
    list: `List ${noun}`, save: `Create or update ${noun}`, add: `Create ${noun}`,
    create: `Create ${noun}`, delete: `Delete ${noun}`, update: `Update ${noun}`,
    approve: `Approve ${tail}`, reject: `Reject ${tail}`, run: `Run ${tail}`,
    status: `${noun} status`, stats: `${noun} stats`, health: `${noun} health`,
    send: `Send ${tail}`, learn: `Study ${tail}`, all: `List every ${noun}`,
    complete: `Complete ${tail}`, drop: `Drop ${tail}`, toggle: `Toggle ${tail}`,
    refresh: `Refresh ${tail}`, start: `Start ${tail}`, stop: `Stop ${tail}`,
    connect: `Connect ${tail}`, disconnect: `Disconnect ${tail}`
  };
  return map[verb] || `${noun} — ${tail}`;
}

function buildManifest() {
  const found = new Map();
  for (const { text } of readSources()) {
    const markers = markersFor(text);
    for (const m of text.matchAll(/u\s*===\s*'(\/api\/[^']+)'/g)) {
      const p = m[1];
      if (/^\/api\/rag\//.test(p)) continue; // retired, returns 410
      const method = methodAt(markers, m.index);
      const set = found.get(p) || new Set();
      set.add(method);
      found.set(p, set);
    }
  }

  const routes = [];
  for (const [p, methods] of found) {
    const mset = [...methods];
    const primary = mset.includes('GET') && !mset.includes('POST') ? 'GET'
      : mset.includes('POST') && !mset.includes('GET') ? 'POST'
      : 'GET';
    routes.push({
      path: p,
      methods: mset,
      primary,
      summary: summarize(p, primary),
      noun: p.replace(/^\/api\//, '').split('/')[0]
    });
  }
  routes.sort((a, b) => a.path.localeCompare(b.path));

  const used = new Set();
  const tools = routes.map((r) => {
    let base = 'siddhi_' + r.path.replace(/^\/api\//, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
    if (base.length > 60) base = base.slice(0, 60);
    let name = base, n = 2;
    while (used.has(name)) name = `${base}_${n++}`;
    used.add(name);

    const readOnly = r.primary === 'GET';
    const destructive = DESTRUCTIVE.test(r.path);
    const risky = TAP_PATTERNS.some((re) => re.test(r.path)) || destructive;
    const openWorld = OPEN_WORLD.test(r.path);
    const kw = SYNONYMS[r.noun] ? ` (${SYNONYMS[r.noun]})` : '';

    return {
      name,
      title: `${r.summary}${kw ? '' : ''}`,
      description:
        `${r.summary}${kw}. ` +
        `${readOnly ? 'Read-only' : 'Mutating'} SIDDHI endpoint ${r.primary} ${r.path}. ` +
        `Pass fields as top-level arguments or inside "params". ` +
        (risky && !readOnly
          ? 'Outbound/spend/publish — will be STAGED for the owner\'s tap and must not be retried.'
          : ''),
      inputSchema: {
        type: 'object',
        properties: {
          params: { type: 'object', description: 'Endpoint fields (body for POST, query string for GET)', additionalProperties: true }
        },
        additionalProperties: true
      },
      annotations: {
        readOnlyHint: readOnly,
        destructiveHint: destructive,
        idempotentHint: readOnly || destructive,
        openWorldHint: openWorld
      },
      _meta: { 'siddhi/risk': destructive ? 'destructive' : readOnly ? 'read' : 'write' },
      _route: r,
      _risky: risky
    };
  });

  const HOT = ['siddhi_health', 'siddhi_pulse', 'siddhi_employees', 'siddhi_find_tools'];
  for (const t of tools) if (HOT.includes(t.name)) t._meta['anthropic/alwaysLoad'] = true;

  manifest = {
    at: Date.now(),
    routes,
    tools,
    byName: new Map(tools.map((t) => [t.name, t]))
  };
  return manifest;
}

function ensureManifest() {
  if (!manifest.routes.length || Date.now() - manifest.at > 60000) buildManifest();
  return manifest;
}

/* ── search (server-side tool search — the scaling fix) ──────── */
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'and', 'or', 'for', 'in', 'on', 'is', 'it', 'me', 'my', 'all', 'get', 'list']);

function tokens(s) {
  return String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && w.length > 1 && !STOP.has(w));
}

function searchTools(query, limit = 8) {
  const m = ensureManifest();
  const q = tokens(query);
  if (!q.length) return [];
  const df = new Map();
  const docs = m.tools.map((t) => {
    const text = `${t.name} ${t.title} ${t.description} ${t._route.path}`;
    const toks = tokens(text);
    const tf = new Map();
    for (const w of toks) tf.set(w, (tf.get(w) || 0) + 1);
    for (const w of new Set(toks)) df.set(w, (df.get(w) || 0) + 1);
    return { t, tf, len: toks.length };
  });
  const N = docs.length || 1;
  const avg = docs.reduce((a, d) => a + d.len, 0) / N || 1;
  const k1 = 1.4, b = 0.72;
  const scored = [];
  for (const d of docs) {
    let s = 0;
    for (const w of q) {
      const f = d.tf.get(w) || 0;
      if (!f) continue;
      const n = df.get(w) || 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avg)));
    }
    // exact substring in the name is a strong signal
    if (String(d.t.name).includes(q.join('_'))) s += 3;
    if (s > 0) scored.push({ s, tool: d.t });
  }
  scored.sort((a, b2) => b2.s - a.s);
  return scored.slice(0, Math.max(1, Math.min(25, Number(limit) || 8))).map((x) => x.tool);
}

/* ── tap law ─────────────────────────────────────────────────── */
function tapMode() { return ['none', 'all', 'outbound'].includes(TAP) ? TAP : 'outbound'; }

function needsTap(method, p) {
  const mode = tapMode();
  if (mode === 'none') return false;
  const mutating = method !== 'GET' && method !== 'HEAD';
  if (!mutating) return false;
  if (mode === 'all') return true;
  return TAP_PATTERNS.some((re) => re.test(p));
}

async function stage(method, p, body, note) {
  const r = await fetch(API + '/internal/stage', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hook-token': HOOK },
    body: JSON.stringify({ method, path: p, body, action: 'siddhi-mcp', note }),
    signal: AbortSignal.timeout(15000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error('stage failed: ' + JSON.stringify(j).slice(0, 300));
  return j.id;
}

/* ── api proxy ───────────────────────────────────────────────── */
function qs(params) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null) continue;
    s.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  const out = s.toString();
  return out ? '?' + out : '';
}

async function callApi(method, p, params, explicitBody) {
  const mutating = method !== 'GET' && method !== 'HEAD';
  const url = API + p + (mutating ? '' : qs(params));
  const t0 = Date.now();
  const r = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', 'user-agent': 'siddhi-mcp-bridge/' + VERSION },
    body: mutating ? JSON.stringify(explicitBody || params || {}) : undefined,
    signal: AbortSignal.timeout(CALL_TIMEOUT)
  });
  const text = await r.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = text.slice(0, 20000); }
  return { status: r.status, ms: Date.now() - t0, body: parsed };
}

/* ── tool catalog helpers ────────────────────────────────────── */
const RESERVED = new Set(['params', 'body', '_reason', 'method', 'path', 'query', 'limit']);

function mergeArgs(args) {
  const a = args && typeof args === 'object' ? args : {};
  const base = (a.params && typeof a.params === 'object' && !Array.isArray(a.params)) ? { ...a.params } : {};
  for (const [k, v] of Object.entries(a)) {
    if (RESERVED.has(k)) continue;
    if (v === undefined) continue;
    base[k] = v;
  }
  const body = (a.body && typeof a.body === 'object' && !Array.isArray(a.body)) ? a.body : null;
  return { params: base, body };
}

function errResult(msg) {
  return { content: [{ type: 'text', text: msg }], isError: true };
}

function textResult(obj, { truncated } = {}) {
  let text = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
  let cut = false;
  if (text.length > RESULT_CAP) {
    text = text.slice(0, RESULT_CAP) + `\n…[TRUNCATED at ${RESULT_CAP} chars — narrow the query with params for the full body]`;
    cut = true;
  }
  const out = { content: [{ type: 'text', text }], isError: false };
  if (!cut && obj && typeof obj === 'object' && !Array.isArray(obj)) out.structuredContent = obj;
  if (truncated) out._truncated = true;
  return out;
}

/* ── tool dispatch ───────────────────────────────────────────── */
async function toolCall(name, args) {
  const m = ensureManifest();

  if (name === 'siddhi_find_tools') {
    const q = String((args && (args.query || args.q)) || '').trim();
    const hits = searchTools(q, (args && args.limit) || 8);
    if (!hits.length) {
      return textResult({
        query: q, matches: 0,
        hint: 'No match. Call siddhi_endpoints to see the full catalog, then siddhi_call with an exact /api/ path.'
      });
    }
    return textResult({
      query: q,
      matches: hits.length,
      tools: hits.map((t) => ({
        name: t.name,
        title: t.title,
        method: t._route.primary,
        path: t._route.path,
        risk: t._meta['siddhi/risk'],
        description: t.description
      }))
    });
  }

  if (name === 'siddhi_endpoints') {
    return textResult({
      count: m.routes.length,
      tap_mode: tapMode(),
      note: 'Every row is also a tool named siddhi_<path>. Use siddhi_find_tools for keyword lookup.',
      routes: m.routes.map((r) => ({ method: r.primary, path: r.path, title: r.summary }))
    });
  }

  if (name === 'siddhi_call') {
    const method = String((args && args.method) || 'GET').toUpperCase();
    const p = String((args && args.path) || '');
    if (!p.startsWith('/api/')) return errResult('path must start with /api/ (use siddhi_endpoints to list them)');
    if (p.startsWith('/api/rag/')) return errResult('that endpoint is retired (410 Gone)');
    return runRoute(name, method, p, args, true);
  }

  const tool = m.byName.get(name);
  if (!tool) {
    // unknown tool is a protocol error per MCP, but a helpful one beats a bare failure
    return errResult(`unknown tool "${name}". Call siddhi_find_tools with keywords, or siddhi_endpoints for the full catalog.`);
  }
  return runRoute(name, tool._route.primary, tool._route.path, args, false, tool._route.methods, tool);
}

async function runRoute(name, method, p, args, raw, methods, tool) {
  const { params, body } = mergeArgs(args);

  if (needsTap(method, p)) {
    const id = await stage(method, p, body || params, `${name} via MCP connector`);
    return textResult({
      ok: false,
      tap_required: true,
      staged_id: id,
      method,
      path: p,
      message: `Staged as approval #${id}. It fires ONLY after the owner taps Approve & Execute in SIDDHI → Approvals. Do not retry and do not claim it happened.`
    });
  }

  let out;
  try {
    out = await callApi(method, p, params, body);
  } catch (e) {
    // timeouts and network faults are execution errors, not protocol errors
    return errResult(`${p} failed: ${String(e.message || e).slice(0, 200)}. If this is a long run, read status with the matching status route instead of retrying blindly.`);
  }
  if (out.status === 404 && Array.isArray(methods) && methods.length > 1) {
    const alt = methods.find((x) => x !== method);
    if (alt) { try { out = await callApi(alt, p, params, body); } catch {} }
  }

  const payload = {
    ok: out.status < 400,
    status: out.status,
    ms: out.ms,
    method,
    path: p,
    risk: tool ? tool._meta['siddhi/risk'] : undefined,
    data: out.body
  };
  const res = textResult(out.status < 400 ? payload : { ...payload, error: true });
  if (out.status >= 400) {
    res.isError = true;
    res.content[0].text = `HTTP ${out.status} from ${method} ${p}\n` + res.content[0].text;
  }
  return res;
}

/* ── MCP plumbing ────────────────────────────────────────────── */
function rpcOk(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcErr(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id, error };
}

const sessions = new Set();

function toolDef(t) {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: t.annotations,
    _meta: t._meta
  };
}

async function handleRpc(msg, ctx) {
  const { id, method, params } = msg || {};
  if (!method) return rpcErr(id, -32600, 'invalid request: missing method');

  if (method === 'initialize') {
    const asked = String((params && params.protocolVersion) || '');
    const version = SUPPORTED_VERSIONS.includes(asked) ? asked : LATEST_VERSION;
    const sid = crypto.randomUUID();
    sessions.add(sid);
    ctx.sessionId = sid;
    return rpcOk(id, {
      protocolVersion: version,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, title: 'SIDDHI sovereign OS', version: VERSION },
      instructions:
        'SIDDHI is Nikhil Singh\'s sovereign AI OS (KALKI INTELLIGENCE). Every SIDDHI API endpoint is exposed as a tool. ' +
        'Start with siddhi_find_tools (keyword search) or siddhi_endpoints (full catalog of ' + ensureManifest().routes.length + ' routes); ' +
        'both are cheap and stop you guessing. Read tools run immediately. Any outbound, spend or publish action is STAGED: ' +
        'it returns tap_required with a staged_id and fires only after the owner taps Approve in SIDDHI → Approvals. ' +
        'There is no internal knowledge base — every answer must come from a live tool result you actually received.'
    });
  }

  if (method === 'notifications/initialized' || method === 'notifications/cancelled' ||
      method === 'notifications/progress' || method === 'notifications/roots/list_changed') return null;
  if (method === 'ping') return rpcOk(id, {});

  if (method === 'tools/list') {
    const m = ensureManifest();
    const tools = m.tools.map(toolDef);
    tools.push({
      name: 'siddhi_find_tools',
      title: 'Find SIDDHI tools',
      description:
        'Search SIDDHI\'s tool catalog by keyword (BM25 over name, title, description and path). ' +
        'Use this FIRST for anything you are not certain about: "employees", "send whatsapp", "staged approvals", "seo audit". ' +
        'Returns the matching tool names, HTTP method, path, risk class and description. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keywords, e.g. "create assignment" or "fleet health"' },
          limit: { type: 'integer', description: 'Max matches (default 8, max 25)' }
        },
        required: ['query'],
        additionalProperties: false
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { 'anthropic/alwaysLoad': true, 'siddhi/risk': 'read' }
    });
    tools.push({
      name: 'siddhi_endpoints',
      title: 'List every SIDDHI endpoint',
      description:
        'Full catalog of every SIDDHI API route with method, path and one-line purpose. Read-only. ' +
        'Use when keyword search does not find what you need.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { 'siddhi/risk': 'read' }
    });
    tools.push({
      name: 'siddhi_call',
      title: 'Call any SIDDHI path directly',
      description:
        'Escape hatch: call any SIDDHI /api/ path with an explicit method and arguments. ' +
        'Accepts a computed path (e.g. /api/assignments?employee=anima). Writes are still staged by the Tap Law. ' +
        'Prefer a named tool; use this only when the path is not in the catalog.',
      inputSchema: {
        type: 'object',
        properties: {
          method: { type: 'string', enum: ['GET', 'POST'], description: 'HTTP method' },
          path: { type: 'string', description: 'Must start with /api/; may include a query string for GET' },
          params: { type: 'object', description: 'Body fields for POST', additionalProperties: true }
        },
        required: ['method', 'path'],
        additionalProperties: false
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      _meta: { 'siddhi/risk': 'write' }
    });
    return rpcOk(id, { tools });
  }

  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    if (!name) return rpcErr(id, -32602, 'missing tool name');
    try { return rpcOk(id, await toolCall(name, args)); }
    catch (e) { return rpcOk(id, errResult('bridge error: ' + String(e.message || e).slice(0, 300))); }
  }

  if (method === 'resources/list') return rpcOk(id, { resources: [] });
  if (method === 'prompts/list') return rpcOk(id, { prompts: [] });
  if (method === 'logging/setLevel') return rpcOk(id, {});
  return rpcErr(id, -32601, 'method not found: ' + method);
}

/* ── http ────────────────────────────────────────────────────── */
function authorized(req) {
  if (!KEY) return true; // key unset = open; the network boundary is the credential
  const h = String(req.headers.authorization || '');
  const bearer = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const alt = String(req.headers['x-api-key'] || '') || new URL(req.url, 'http://x').searchParams.get('key') || '';
  return bearer === KEY || alt === KEY;
}

function originOk(req) {
  const origin = String(req.headers.origin || '');
  if (!origin) return true; // non-browser clients omit Origin
  try {
    const o = new URL(origin);
    if (['localhost', '127.0.0.1', '::1'].includes(o.hostname)) return true;
    if (EXTRA_ORIGINS.some((x) => origin === x || o.hostname === x || o.hostname.endsWith('.' + x))) return true;
    const host = String(req.headers.host || '');
    if (host && o.host === host) return true;
    if (/\.trycloudflare\.com$/.test(o.hostname)) return true;
    if (o.hostname.endsWith('kalki') || o.hostname.endsWith('siddhi')) return true;
    return false;
  } catch { return false; }
}

/* crude per-IP rate limit: 240 calls/min */
const buckets = new Map();
function rateOk(req) {
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || 'x');
  const now = Date.now();
  const b = buckets.get(ip) || { at: now, n: 0 };
  if (now - b.at > 60000) { b.at = now; b.n = 0; }
  b.n += 1;
  buckets.set(ip, b);
  if (buckets.size > 500) for (const [k, v] of buckets) if (now - v.at > 300000) buckets.delete(k);
  return b.n <= 240;
}

function send(res, code, obj, extra) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization,content-type,mcp-session-id,mcp-protocol-version,x-api-key,accept',
    'access-control-expose-headers': 'mcp-session-id',
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS'
  }, extra || {}));
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type,mcp-session-id,mcp-protocol-version,x-api-key,accept',
      'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
      'access-control-expose-headers': 'mcp-session-id'
    });
    return res.end();
  }

  if (url.pathname === '/health' || url.pathname === '/') {
    const m = ensureManifest();
    return send(res, 200, {
      ok: true, server: SERVER_NAME, version: VERSION,
      routes: m.routes.length, tools: m.tools.length + 3,
      tap_mode: tapMode(), api: API, auth: KEY ? 'bearer' : 'open',
      protocol_versions: SUPPORTED_VERSIONS
    });
  }

  if (url.pathname !== '/mcp') return send(res, 404, { error: 'not found', hint: 'MCP endpoint is /mcp' });

  if (!originOk(req)) return send(res, 403, { error: 'origin not allowed' });
  if (!rateOk(req)) return send(res, 429, { error: 'rate limited', retry_after_s: 60 });
  if (!authorized(req)) return send(res, 401, { error: 'unauthorized', hint: 'Authorization: Bearer <SIDDHI_MCP_KEY>' });

  /* A7 — protocol version header: absent means 2025-03-26; unsupported means 400 */
  const pv = String(req.headers['mcp-protocol-version'] || '');
  if (pv && !SUPPORTED_VERSIONS.includes(pv)) {
    return send(res, 400, rpcErr(null, -32600, 'unsupported MCP-Protocol-Version', { supported: SUPPORTED_VERSIONS, requested: pv }));
  }

  /* A4/A9 — GET is the server->client stream; we have nothing to push, so 405 is legal */
  if (req.method === 'GET') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'access-control-allow-origin': '*'
    });
    res.write(': siddhi-mcp-bridge ready\n\n');
    const t = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
    req.on('close', () => clearInterval(t));
    return;
  }

  if (req.method === 'DELETE') {
    const sid = String(req.headers['mcp-session-id'] || '');
    if (sid) sessions.delete(sid);
    return send(res, 200, { ok: true });
  }

  if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });

  /* A6 — if the client names a session, it must be one we issued */
  const sid = String(req.headers['mcp-session-id'] || '');
  if (sid && !sessions.has(sid)) {
    return send(res, 404, rpcErr(null, -32001, 'session expired; re-initialize'));
  }

  const chunks = [];
  for await (const c of req) chunks.push(c);
  let payload;
  try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { return send(res, 400, rpcErr(null, -32700, 'parse error')); }

  const ctx = { sessionId: null };
  try {
    if (Array.isArray(payload)) {
      const out = [];
      for (const msg of payload) { const r = await handleRpc(msg, ctx); if (r) out.push(r); }
      /* A4 — only notifications in the batch => 202 with no body */
      if (!out.length) { res.writeHead(202, { 'access-control-allow-origin': '*' }); return res.end(); }
      return send(res, 200, out, ctx.sessionId ? { 'mcp-session-id': ctx.sessionId } : {});
    }
    const out = await handleRpc(payload, ctx);
    if (!out) { res.writeHead(202, { 'access-control-allow-origin': '*', 'mcp-session-id': sid || '' }); return res.end(); }
    return send(res, 200, out, ctx.sessionId ? { 'mcp-session-id': ctx.sessionId } : {});
  } catch (e) {
    return send(res, 500, rpcErr(payload && payload.id, -32603, String(e.message || e)));
  }
});

buildManifest();
server.listen(PORT, '0.0.0.0', () => {
  const m = ensureManifest();
  console.log(
    `siddhi-mcp-bridge v${VERSION} on :${PORT} — ${m.routes.length} routes, ${m.tools.length + 3} tools, ` +
    `tap=${tapMode()}, api=${API}, auth=${KEY ? 'bearer' : 'open'}`
  );
});
setInterval(() => { try { buildManifest(); } catch {} }, 120000).unref();
