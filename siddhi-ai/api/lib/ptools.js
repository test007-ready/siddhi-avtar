'use strict';
/* Turns the declarative catalog into callable operations.
 *
 * The whole point of keeping the surface as data is that nothing here is a special case: the UI renders
 * a form from the parameter spec, the runner builds the request from the same spec, and the gate before
 * execution reads `kind`. There is deliberately no route that accepts a caller-supplied URL or path —
 * an operation either exists in tools-catalog.js or it cannot be reached from the app.
 */
const { GROUPS, P, ROWS } = require('./tools-catalog');

const QUERY_VERBS = new Set(['GET', 'DELETE']);
/* Opaque platform ids arrive in every shape the provider liked that day: Meta template ids carry colons,
   wamids carry base64 punctuation, handles carry dots, phone numbers carry a plus. Separators, traversal,
   whitespace, control characters and percent stay forbidden, because those are the only ones that could
   change which address the value lands in. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.+:@=|~-]{0,159}$/;
const MAX_PARAMS = 24;
const MAX_TEXT = 600;
const MAX_JSON_BYTES = 48 * 1024;
const KINDS = ['read', 'write', 'send', 'spend', 'destroy'];

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/* 'GET /v1/x/{id}' -> {method, path, pathParams} */
function parseSpec(spec) {
  const parts = String(spec).trim().split(/\s+/);
  const method = String(parts[0] || '').toUpperCase();
  const path = parts[1] || '';
  const pathParams = [];
  path.replace(/\{([^}]+)\}/g, (_, name) => { pathParams.push(name); return ''; });
  return { method, path, pathParams };
}

function parseParams(decl) {
  return String(decl || '').split(',').map((s) => s.trim()).filter(Boolean).map((input) => {
    let raw = input;
    let mark = '';
    /* A marker sits in front of the name, except for the long-form body convention `name%`, which is read
       the same way so either spelling works. `~` number, `^` boolean, `%` raw JSON, `>` force into the
       query string even on a verb that otherwise sends a body. The last one exists for endpoints whose body
       is a whole document (flow JSON, media payloads), where mixing in an extra key would corrupt the
       payload rather than parameterise it. */
    if ('~-^%>'.includes(raw[0])) { mark = raw[0]; raw = raw.slice(1); }
    else if (raw.endsWith('%')) { mark = '%'; raw = raw.slice(0, -1); }
    /* `name!` is required by the provider even though it is not part of the address, so the runner refuses
       the call with a field name instead of letting the gateway return a bare 400. */
    const isReq = raw.endsWith('!');
    if (isReq) raw = raw.slice(0, -1);
    const name = raw;
    const base = P[name] || {};
    const type = base.type
      || (mark === '~' ? 'number' : mark === '^' ? 'boolean' : mark === '%' ? 'json' : 'text');
    return {
      name,
      type,
      in: mark === '>' ? 'query' : 'arg',
      required: isReq,
      label: base.label || name,
      options: base.options || null,
      tip: base.tip || '',
    };
  });
}

const TOOLS = ROWS.map((row) => {
  const [group, label, spec, kind, decl, tip] = row;
  const { method, path, pathParams } = parseSpec(spec);
  const args = parseParams(decl);
  const required = [...pathParams, ...args.filter((a) => a.required && a.name !== 'body').map((a) => a.name)];
  const tool = {
    /* Stable, readable key derived from the operation itself, so the catalog and the audit log always
       name the same thing without a hand-maintained id table drifting out of sync. */
    id: slug(method + ' ' + path),
    group,
    lane: (GROUPS.find((g) => g.id === group) || {}).lane || 'shared',
    label,
    method,
    path,
    kind: KINDS.includes(kind) ? kind : 'write',
    pathParams,
    args,
    required,
    tip: tip || '',
  };
  tool.params = [
    ...pathParams.map((n) => ({
      name: n,
      type: (P[n] || {}).type || 'text',
      in: 'path',
      required: true,
      label: (P[n] || {}).label || n,
      options: (P[n] || {}).options || null,
      tip: (P[n] || {}).tip || 'Part of the endpoint address.',
    })),
    ...args.map((a) => ({
      ...a,
      in: a.in === 'query' || QUERY_VERBS.has(method) ? 'query' : 'body',
      required: a.required === true,
    })),
  ];
  return tool;
});

const BY_ID = new Map(TOOLS.map((t) => [t.id, t]));

function bad(msg) { return { error: msg }; }

function cleanSegment(name, value) {
  const v = String(value).trim();
  if (!v) return bad(`${name} is required`);
  /* A path segment is the one place a value becomes part of an address, so it gets the strictest check:
     no separator, no traversal, no encoding trick, no whitespace. */
  if (/[\\/?#\s\u0000-\u001f\u007f]/.test(v) || v.includes('..') || !SAFE_ID.test(v)) {
    return bad(`${name} is not a valid identifier`);
  }
  return { value: encodeURIComponent(v) };
}

function coerce(arg, raw) {
  if (arg.type === 'boolean') {
    if (raw === undefined || raw === null || raw === '') return { value: undefined };
    return { value: /^(1|true|on|yes)$/i.test(String(raw)) };
  }
  if (arg.type === 'number') {
    if (raw === undefined || raw === null || raw === '') return { value: undefined };
    const n = Number(raw);
    if (!Number.isFinite(n) || Math.abs(n) > 1e12) return bad(`${arg.label} must be a finite number`);
    return { value: Math.trunc(n) };
  }
  if (arg.type === 'json') {
    if (raw === undefined || raw === null || raw === '') return { value: undefined };
    if (typeof raw === 'object') return Buffer.byteLength(JSON.stringify(raw)) > MAX_JSON_BYTES
      ? bad('Request body is too large') : { value: raw };
    let parsed;
    try { parsed = JSON.parse(String(raw)); } catch { return bad(`${arg.label} must be valid JSON`); }
    if (parsed === null || typeof parsed !== 'object') return bad(`${arg.label} must be a JSON object or array`);
    if (Buffer.byteLength(JSON.stringify(parsed)) > MAX_JSON_BYTES) return bad('Request body is too large');
    return { value: parsed };
  }
  if (raw === undefined || raw === null) return { value: undefined };
  const text = String(raw);
  if (text.length > MAX_TEXT) return bad(`${arg.label} is too long`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return bad(`${arg.label} contains invalid characters`);
  if (arg.options && text && !arg.options.includes(text)) return bad(`${arg.label} must be one of: ${arg.options.join(', ')}`);
  return { value: text };
}

/* tool + user values -> the concrete request. Returns {error} instead of throwing so the caller can
   answer 400 with the field that failed rather than a stack trace. */
function build(tool, values) {
  const src = values && typeof values === 'object' && !Array.isArray(values) ? values : {};
  let path = tool.path;
  for (const name of tool.pathParams) {
    const r = cleanSegment(name, src[name]);
    if (r.error) return r;
    path = path.replace('{' + name + '}', r.value);
  }
  const out = { method: tool.method, path, query: null, body: null };
  const names = Object.keys(src).filter((k) => k !== 'accountIdOverride');
  if (names.length > MAX_PARAMS) return bad('Too many parameters');

  let payload = {};
  let rawBody = null;
  if (src.body !== undefined) {
    const r = coerce({ name: 'body', label: 'Request body', type: 'json' }, src.body);
    if (r.error) return r;
    if (Array.isArray(r.value)) rawBody = r.value;
    else if (r.value !== undefined) payload = { ...r.value };
  }
  const qs = new URLSearchParams();
  /* A JSON array body replaces the object entirely, so anything else the caller set can only travel as a
     query parameter — there is no sensible way to merge a field into an array payload. */
  const toQuery = QUERY_VERBS.has(tool.method) || rawBody !== null;
  for (const arg of tool.args) {
    if (arg.name === 'body') continue;
    const r = coerce(arg, src[arg.name]);
    if (r.error) return r;
    if (r.value === undefined || r.value === '') continue;
    if (toQuery || arg.in === 'query') {
      qs.set(arg.name, typeof r.value === 'boolean' ? (r.value ? 'true' : 'false') : String(r.value));
    } else {
      payload[arg.name] = r.value;
    }
  }
  if (qs.toString()) out.query = '?' + qs.toString();
  if (!QUERY_VERBS.has(tool.method)) {
    const body = rawBody !== null ? rawBody : (Object.keys(payload).length ? payload : null);
    if (body) out.body = body;
  }

  const missing = tool.params.filter((p) => p.required && (src[p.name] === undefined || String(src[p.name]).trim() === ''));
  if (missing.length) return bad(missing.map((p) => p.label).join(', ') + ' required');
  return out;
}

function catalog(filter) {
  const f = filter || {};
  const wanted = f.lane ? String(f.lane) : null;
  const needle = f.q ? slug(f.q) : null;
  const groups = GROUPS.map((g) => {
    const tools = TOOLS.filter((t) => t.group === g.id)
      .filter((t) => !wanted || t.lane === wanted || g.lane === wanted)
      .filter((t) => !needle || slug(t.label + ' ' + t.path + ' ' + t.group).includes(needle))
      .map((t) => ({
        id: t.id, label: t.label, method: t.method, path: t.path, kind: t.kind,
        lane: t.lane, tip: t.tip, required: t.required, params: t.params,
      }));
    return { id: g.id, lane: g.lane, label: g.label, blurb: g.blurb, count: tools.length, tools };
  }).filter((g) => g.count);
  const counts = {};
  for (const t of TOOLS) counts[t.kind] = (counts[t.kind] || 0) + 1;
  return {
    generatedAt: new Date().toISOString(),
    totals: { tools: TOOLS.length, groups: groups.length, kinds: counts },
    lanes: ['whatsapp', 'instagram', 'shared', 'realtime'].map((lane) => ({
      lane,
      label: lane === 'whatsapp' ? 'WhatsApp' : lane === 'instagram' ? 'Instagram' : lane === 'realtime' ? 'Realtime' : 'Shared',
      tools: TOOLS.filter((t) => t.lane === lane).length,
    })),
    groups,
  };
}

function resolve(id) {
  const tool = BY_ID.get(String(id || '').trim().toLowerCase());
  return tool ? { tool } : { error: 'Unknown operation' };
}

module.exports = { catalog, resolve, build, TOOLS, BY_ID, KINDS, QUERY_VERBS };
