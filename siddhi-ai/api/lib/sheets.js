'use strict';
/* ─────────────────────────────────────────────────────────────────────────────
   SIDDHI · Google Sheets → CRM leads
   One connector surface (SIDDHI CONNECT / Composio), read-only provider actions
   only, every unmapped column preserved in meta so the existing Leads screens
   work on sheet rows exactly as they work on native rows. Nothing here sends,
   posts, publishes or spends: importing writes to the owner's own database, so
   it needs no staged approval — but it does need the owner to click Import.
   ───────────────────────────────────────────────────────────────────────────── */
const composio = require('./composio');

const TOOLKIT = 'googlesheets';
const WANTED = {
  tabs: 'GOOGLESHEETS_GET_SHEET_NAMES',
  values: 'GOOGLESHEETS_BATCH_GET',
  files: 'GOOGLESHEETS_SEARCH_SPREADSHEETS'
};
const MAX_ROWS = 1500;
const CHUNK = 200;
const WRITE_TAGS = /^(createHint|updateHint|deleteHint|destructiveHint|writeHint)$/;

let actionCache = null;
let actionCachedAt = 0;
let schemaPromise = null;

const clamp = (s, n) => String(s == null ? '' : s).slice(0, n);
const squash = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const chunk = (list, size) => { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; };
/* Composio answers provider failures as an object ({code,message…}); a raw String() would show the
   owner "[object Object]" instead of the reconnect instruction, so dig for the human text first. */
function errText(e, n) {
  const cap = n || 240;
  if (e == null) return 'the connector returned no reason';
  if (typeof e === 'string') return clamp(squash(e), cap);
  if (e instanceof Error) return clamp(squash(e.message), cap);
  const inner = e.error || e.detail || (e.errors && e.errors[0]) || null;
  const text = e.message || e.error_message || e.errorMessage || (inner && (typeof inner === 'string' ? inner : inner.message || inner.detail)) || e.reason || null;
  if (text) return clamp(squash(String(text)), cap);
  try { return clamp(squash(JSON.stringify(e)), cap); } catch (x) { return clamp(String(e), cap); }
}

/* ── connection ── */
let stateCache = null;
let stateCachedAt = 0;
async function accountState(force) {
  if (!force && stateCache && Date.now() - stateCachedAt < 15000) return stateCache;
  const out = { configured: composio.hasKey(), connected: false, status: 'not_connected', account_id: null };
  if (!out.configured) { out.error = 'SIDDHI CONNECT is not switched on for this workspace.'; return out; }
  try {
    const r = await composio.connectedAccounts();
    const list = (r && (r.accounts || r.items)) || [];
    const rows = (Array.isArray(list) ? list : [])
      .filter((a) => String(a.toolkit_slug || a.toolkit || a.toolkitName || '').toLowerCase() === TOOLKIT);
    if (!rows.length) { out.error = 'Google Sheets has never been connected. Connect it in SIDDHI CONNECT first.'; return out; }
    /* Every abandoned or in-flight authorisation attempt stays on the account list, and the provider does
       not order them. Taking the first row let a half-finished attempt hide the one the Owner actually
       approved, so the picker and the import read "INITIALIZING" while SIDDHI CONNECT showed Connected.
       The working grant wins; a dead one is only reported when nothing live exists. */
    const statusOf = (a) => String((a && (a.status || a.account_status)) || 'UNKNOWN').toUpperCase();
    const hit = rows.find((a) => statusOf(a) === 'ACTIVE' || statusOf(a) === 'CONNECTED')
      || rows.find((a) => statusOf(a) !== 'INACTIVE' && statusOf(a) !== 'FAILED')
      || rows[0];
    out.account_id = String(hit.id || hit.account_id || hit.connected_account_id || '').slice(0, 40) || null;
    out.status = statusOf(hit);
    out.connected = out.status === 'ACTIVE' || out.status === 'CONNECTED';
    out.attempts = rows.length;
    if (!out.connected) out.error = 'The Google Sheets connection reads ' + out.status + '. Reconnect Google Sheets in SIDDHI CONNECT, then import again.';
  } catch (e) {
    out.status = 'unavailable';
    out.error = 'Connector status could not be read: ' + errText(e, 140);
  }
  stateCache = out; stateCachedAt = Date.now();
  /* A transient connector hiccup used to be cached for the full window, so one slow status call made
     the whole sheets panel read "not connected" for fifteen seconds while the grant was fine. Only a
     live connection is worth caching. */
  if (!out.connected) stateCache = null;
  return out;
}

/* Every provider trip starts here: an expired or missing connection must read as an instruction the
   owner can act on, not as a raw gateway error. */
async function requireConnection() {
  const st = await accountState();
  if (st.connected) return null;
  return { ok: false, stage: 'connection', error: st.error || 'Google Sheets is not connected through SIDDHI CONNECT.', connection: st };
}

/* Prove the provider still tags these as current reads before anything is called, and learn the
   live parameter spelling instead of assuming it. */
async function resolveActions(force) {
  if (actionCache && !force && Date.now() - actionCachedAt < 600000) return actionCache;
  const found = {};
  for (const key of Object.keys(WANTED)) {
    const slug = WANTED[key];
    let r = null;
    try { r = await composio.tools({ slug, limit: 1 }); } catch (e) { found[key + '_error'] = errText(e, 120); continue; }
    const acts = (r && (r.actions || r.tools)) || [];
    const a = (Array.isArray(acts) ? acts : []).find((x) => x && x.slug === slug);
    if (!a) continue;
    const tags = Array.isArray(a.tags) ? a.tags : [];
    if (a.deprecated || !tags.includes('readOnlyHint') || tags.some((t) => WRITE_TAGS.test(t))) continue;
    found[key] = { slug, version: a.version, params: a.inputSchema && a.inputSchema.properties ? Object.keys(a.inputSchema.properties) : [] };
  }
  actionCache = found; actionCachedAt = Date.now();
  return found;
}

const argName = (params, candidates) => candidates.find((c) => params.indexOf(c) >= 0) || null;

function spreadsheetId(input) {
  const raw = String(input || '').trim();
  const m = raw.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/) || raw.match(/^([A-Za-z0-9_-]{25,})$/);
  return m ? m[1] : null;
}

/* Provider envelopes differ in nesting; find the first array-of-arrays it carries. */
function findGrid(node, depth) {
  const d = depth || 0;
  if (!node || d > 6) return null;
  if (Array.isArray(node)) {
    if (node.length && node.every((r) => Array.isArray(r))) return node;
    for (const child of node.slice(0, 8)) { const hit = findGrid(child, d + 1); if (hit) return hit; }
    return null;
  }
  if (typeof node === 'object') {
    if (node.values && Array.isArray(node.values) && node.values.every((r) => Array.isArray(r))) return node.values;
    const order = ['valueRanges', 'data', 'result', 'output', 'response'];
    for (const k of order) { if (node[k] !== undefined) { const hit = findGrid(node[k], d + 1); if (hit) return hit; } }
    for (const k of Object.keys(node)) { if (order.indexOf(k) >= 0) continue; const hit = findGrid(node[k], d + 1); if (hit) return hit; }
  }
  return null;
}

async function callAction(kind, args) {
  const acts = await resolveActions();
  const a = acts[kind];
  if (!a) return { ok: false, error: 'Google Sheets does not expose a current read-only action for that here. Check the connector in SIDDHI CONNECT.' };
  const r = await composio.executeTool(a.slug, args, undefined, a.version, kind === 'values' ? 60000 : undefined);
  /* Google tokens age out quietly; say what to click rather than repeating gateway wording. */
  const raw = (r && (r.error || r.detail)) || '';
  if (/expire|invalid_grant|revoked|unauthor|token|i[\s_-]*am|consent/i.test(errText(raw, 400))) {
    return { ok: false, stage: 'connection', error: 'Google Sheets refused the read because the SIDDHI CONNECT authorisation is no longer valid. Reconnect Google Sheets in SIDDHI CONNECT, then try again.' };
  }
  if (!r || !r.ok) return { ok: false, error: errText(raw || 'Composio did not confirm the read', 240) };
  return { ok: true, result: r.result, slug: a.slug };
}

async function listTabs(input) {
  const id = spreadsheetId(input);
  if (!id) return { ok: false, error: 'That is not a Google Sheet link. Paste the URL from the browser bar (…/spreadsheets/d/<id>/…).' };
  const blocked = await requireConnection();
  if (blocked) return blocked;
  const acts = await resolveActions();
  const tp = (acts.tabs && acts.tabs.params) || [];
  const idKey = argName(tp, ['spreadsheet_id', 'spreadsheetId']);
  if (!idKey) return { ok: false, error: 'The sheet reader could not identify its spreadsheet parameter.' };
  const args = { [idKey]: id };
  const ex = argName(tp, ['exclude_hidden']);
  if (ex) args[ex] = false;
  const r = await callAction('tabs', args);
  if (!r.ok) return r;
  const names = [];
  const sizes = {};
  const push = (t, rows) => {
    const name = String(t || '').trim();
    if (!name || name.length > 120 || names.indexOf(name) >= 0 || names.length >= 80) return;
    names.push(name);
    if (Number.isFinite(rows) && rows > 0) sizes[name] = Math.min(Math.trunc(rows), 10000000);
  };
  /* The published revision of this action answers with a flat list of tab names (data.sheet_names),
     while other revisions return sheet objects carrying a title and a grid size. Only object titles
     were read, so a sheet with 27 tabs reported none and the import had nothing to continue with. */
  const fromArray = (arr) => {
    for (const c of (Array.isArray(arr) ? arr : []).slice(0, 120)) {
      if (typeof c === 'string') { push(c); continue; }
      if (!c || typeof c !== 'object') continue;
      const g = c.gridProperties || c.grid_properties || c.sheetMetadata || {};
      push(c.title || c.sheetTitle || c.sheet_name || c.name, Number(g.rowCount || g.row_count || c.rowCount));
    }
  };
  const walk = (n, d) => {
    if (!n || d > 6) return;
    if (Array.isArray(n)) { for (const c of n.slice(0, 60)) walk(c, d + 1); return; }
    if (typeof n !== 'object') return;
    for (const k of ['sheet_names', 'sheets', 'tab_names', 'sheetTitles', 'worksheet']) fromArray(n[k]);
    const g = n.gridProperties || n.grid_properties || {};
    if (typeof (n.title || n.sheetTitle || n.sheet_name) === 'string') push(n.title || n.sheetTitle || n.sheet_name, Number(g.rowCount || g.row_count));
    for (const k of Object.keys(n)) walk(n[k], d + 1);
  };
  walk(r.result, 0);
  return {
    ok: true,
    spreadsheet_id: id,
    tabs: names,
    count: names.length,
    sheets: names.map((t) => ({ name: t, rows: Number.isFinite(sizes[t]) ? sizes[t] : null })),
  };
}

/* A tab's size without its contents: the panel needs "how many rows are in here" before anyone commits
   to an import, and shipping the cells back for that would be both slow and pointless. */
async function countTab(input, tab) {
  const name = String(tab || '').trim().slice(0, 120);
  if (!name) return { ok: false, error: 'Name the tab you want counted.' };
  /* A1 notation only quotes a sheet name when it has to: a space, a leading digit-like run, or a
     punctuation character. Unquoted names are passed through exactly as the owner sees them. */
  const quoted = /[^A-Za-z0-9_一-龥]/.test(name) ? "'" + name.replace(/'/g, "''") + "'" : name;
  /* One row past the read window, so a tab that is merely large and a tab that has been cut off are
     never reported as the same number. */
  const ref = quoted + '!A1:AZ' + (MAX_ROWS + 1);
  const read = await readSheet(input, name, ref, MAX_ROWS + 1);
  if (!read.ok) return { ok: false, tab: name, error: read.error, stage: read.stage };
  const rows = Number(read.row_count) || 0;
  return {
    ok: true,
    tab: name,
    rows,
    atLeast: rows >= MAX_ROWS,
    columns: read.rows.length ? Math.max(...read.rows.map((row) => row.length)) : 0,
  };
}

async function readSheet(input, tab, range, limitRows) {
  const id = spreadsheetId(input);
  if (!id) return { ok: false, error: 'That is not a Google Sheet link.' };
  const blocked = await requireConnection();
  if (blocked) return blocked;
  const acts = await resolveActions();
  const vp = (acts.values && acts.values.params) || [];
  const idKey = argName(vp, ['spreadsheet_id', 'spreadsheetId']);
  const rangeKey = argName(vp, ['ranges', 'range']);
  if (!idKey || !rangeKey) return { ok: false, error: 'The sheet reader could not identify its range parameter.' };
  /* A batch range needs a tab name; without one, read the first tab the sheet reports. */
  let tabName = String(tab || '').trim();
  if (!tabName && !String(range || '').trim()) {
    const t = await listTabs(id);
    tabName = (t.ok && t.tabs && t.tabs[0]) || '';
  }
  /* AZ, not Z: a wide lead sheet with custom columns must arrive whole. Sheets clips the range to the
     data that actually exists, so the extra columns cost nothing on a narrow tab. */
  const ref = String(range || '').trim() || (tabName ? tabName + '!A1:AZ' + MAX_ROWS : '');
  if (!ref) return { ok: false, error: 'No tab could be read from that sheet. Name the tab or give an A1 range.' };
  const args = { [idKey]: id };
  args[rangeKey] = rangeKey === 'ranges' ? [ref] : ref;
  const r = await callAction('values', args);
  if (!r.ok) return r;
  let grid = findGrid(r.result, 0);
  if (grid && grid.length === 1 && grid[0].length && grid[0].every((c) => c && typeof c === 'object' && !Array.isArray(c))) grid = findGrid(grid[0], 0);
  if (!grid || !grid.length) return { ok: false, error: 'That tab came back with no rows. Check the tab name or the range.', ref };
  const cells = (row) => (Array.isArray(row) ? row.map((c) => (c && typeof c === 'object' ? squash(c.displayValue || c.formattedValue || '') : squash(c))) : []);
  const rows = grid.map(cells).filter((row) => row.some((c) => c !== ''));
  const cap = Math.min(MAX_ROWS, Number(limitRows) || MAX_ROWS);
  return { ok: true, spreadsheet_id: id, ref, tab: tabName, rows: rows.slice(0, cap), truncated: rows.length > cap, row_count: rows.length };
}

/* The picker: list the spreadsheets the connected account can actually open, newest first, so nobody
   has to know what a spreadsheet ID is. An empty query means "show me everything". */
async function listSpreadsheets(query) {
  const blocked = await requireConnection();
  if (blocked) return blocked;
  const acts = await resolveActions();
  if (!acts.files) return { ok: false, error: 'Google Sheets does not expose a current read-only spreadsheet search. Paste the sheet link instead.' };
  const args = { max_results: 40, order_by: 'modifiedTime desc' };
  const q = squash(query).slice(0, 120);
  const params = acts.files.params || [];
  if (q && params.includes('query')) args.query = q;
  if (q && params.includes('search_type')) args.search_type = 'both';
  const r = await callAction('files', args);
  if (!r.ok) return r;
  const out = [];
  const seen = new Set();
  const walk = (node, depth) => {
    if (!node || depth > 7 || out.length >= 40) return;
    if (Array.isArray(node)) { for (const c of node.slice(0, 60)) walk(c, depth + 1); return; }
    if (typeof node !== 'object') return;
    const id = node.id || node.spreadsheetId || node.fileId;
    const name = node.name || node.title || (node.properties && node.properties.title);
    const isSheet = !node.mimeType || /spreadsheet/i.test(String(node.mimeType));
    if (typeof id === 'string' && /^[A-Za-z0-9_-]{20,}$/.test(id) && typeof name === 'string' && name && isSheet && !seen.has(id)) {
      seen.add(id);
      out.push({
        id, name: clamp(name, 160),
        modified: String(node.modifiedTime || node.modifiedByMeTime || '').slice(0, 10),
        created: String(node.createdTime || '').slice(0, 10),
        url: String(node.webViewLink || ('https://docs.google.com/spreadsheets/d/' + id + '/edit')).slice(0, 200),
        starred: node.starred === true
      });
    }
    for (const k of Object.keys(node)) { if (k === 'id' || k === 'name') continue; walk(node[k], depth + 1); }
  };
  walk(r.result, 0);
  if (!out.length) return { ok: false, error: 'No spreadsheets came back for this connection. Open the sheet in Google once, then paste its link here.', count: 0 };
  out.sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
  return { ok: true, spreadsheets: out };
}

/* ── smart column mapping ── */
const COLUMNS = [
  { key: 'name', tests: [/^name$/i, /^lead[-_ ]?name$/i, /^contact[-_ ]?name$/i, /^full[-_ ]?name$/i, /^first[-_ ]?name$/i, /name/i] },
  { key: 'company', tests: [/^compan/i, /^organi/i, /^business/i, /^client/i, /^firm$/i, /^account/i, /^brand/i, /^establishment/i] },
  { key: 'email', tests: [/e[-_ ]?mail/i, /^emailid$/i] },
  { key: 'phone', tests: [/phone/i, /mobile/i, /whats/i, /cell/i, /^tel/i, /contact[-_ ]?(no|number)/i] },
  { key: 'role_title', tests: [/^design/i, /^title$/i, /^role/i, /position/i, /job/i, /^salutation/i] },
  { key: 'stage', tests: [/status/i, /^stage/i, /^state$/i, /pipeline/i, /disposition/i] },
  { key: 'source', tests: [/source/i, /channel/i, /platform/i, /campaign/i, /medium/i, /^via$/i, /where.*from/i] },
  { key: 'location', tests: [/^city/i, /location/i, /^area/i, /region/i, /^state$/i, /locality/i, /^place$/i, /address/i] },
  { key: 'value', tests: [/value/i, /amount/i, /budget/i, /price/i, /worth/i, /deal[-_ ]?size/i, /\binr\b/i, /lakhs?/i, /crore/i, /^rs/i] },
  { key: 'notes', tests: [/note/i, /remark/i, /comment/i, /description/i, /detail/i, /summary/i, /message/i, /follow[-_ ]?up/i] }
];
const STAGE_RULES = [
  ['won', /(won|closed[-_ ]?won|deal[-_ ]?closed|converted|signed|paid|client|delivered|completed)/i],
  ['lost', /(lost|not[-_ ]?interested|rejected|disqualified|dead|wrong[-_ ]?number|opt[-_ ]?out)/i],
  ['proposal', /(proposal|quote|quotation|estimate|demo|presentation|negotiat|trial|poc|offer|sample)/i],
  ['qualified', /(qualified|interested|hot|warm|repl(y|ied|ying)|responded|meeting|called|connected|scheduled|discuss|following)/i],
  ['lead', /(new|lead|raw|untouched|cold|enquir|inquir|pending|to[-_ ]?contact|follow[-_ ]?up|nurture|unsorted|assigned)/i]
];
const STAGE_VALUES = ['lead', 'qualified', 'proposal', 'won', 'lost'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

function toStage(text) {
  const v = squash(text).toLowerCase();
  if (!v) return null;
  if (STAGE_VALUES.indexOf(v) >= 0) return v;
  for (const pair of STAGE_RULES) if (pair[1].test(v)) return pair[0];
  return null;
}

/* ₹1,20,000 · 1.2L · 50000 · "Budget: 15-20 LPA" — first number wins, L/C/K multipliers applied. */
function toAmount(text) {
  const raw = String(text == null ? '' : text).toLowerCase();
  if (!/[0-9]/.test(raw)) return null;
  const m = raw.replace(/,/g, '').match(/([0-9]+(?:\.[0-9]+)?)/);
  if (!m) return null;
  let n = Number(m[1]);
  if (!isFinite(n) || n <= 0) return null;
  if (/crore|\bcr\b/.test(raw)) n *= 10000000;
  else if (/lakh|\bl\b|lac/.test(raw)) n *= 100000;
  else if (/\bk\b|thousand/.test(raw)) n *= 1000;
  return Math.round(n);
}

function toPhone(text) {
  const digits = String(text == null ? '' : text).replace(/[^\d+]/g, '');
  const plain = digits.replace(/\D/g, '');
  if (plain.length < 6 || plain.length > 15) return '';
  return digits.slice(0, 24);
}

function inferMapping(header) {
  const cells = (header || []).map((h) => squash(h));
  const used = new Set();
  const mapping = {};
  for (const col of COLUMNS) {
    for (let i = 0; i < cells.length; i++) {
      if (used.has(i) || !cells[i]) continue;
      if (col.tests.some((re) => re.test(cells[i]))) { mapping[col.key] = i; used.add(i); break; }
    }
  }
  const custom = [];
  for (let i = 0; i < cells.length; i++) {
    if (used.has(i)) continue;
    const label = cells[i] || ('Column ' + (i + 1));
    custom.push({ index: i, header: clamp(label, 80), slug: clamp(label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''), 40) || ('column_' + (i + 1)) });
  }
  return { header: cells, mapping, custom };
}

/* A header row is the widest label row near the top; some exports start with a title banner. */
function headerRow(grid) {
  const looksLikeHeader = (row) => (row || []).filter((c) => squash(c)).length >= 2 && (row || []).some((c) => /[a-z]{3}/i.test(String(c))) && !(row || []).some((c) => EMAIL_RE.test(squash(c)));
  for (let i = 0; i < Math.min(6, grid.length); i++) if (looksLikeHeader(grid[i])) return i;
  return 0;
}

function buildRecords(grid, opts) {
  const o = opts || {};
  const at = headerRow(grid);
  const header = (grid[at] || []).map((h) => squash(h));
  let mapping = inferMapping(header);
  if (o.mapping && typeof o.mapping === 'object') {
    /* the operator may override the guess in the preview — indexes are re-bound to this header only */
    for (const col of COLUMNS) {
      const idx = Number(o.mapping[col.key]);
      if (Number.isInteger(idx) && idx >= 0 && idx < header.length) mapping.mapping[col.key] = idx;
      else if (o.mapping[col.key] === null) delete mapping.mapping[col.key];
    }
    const used = new Set(Object.keys(mapping.mapping).map((k) => mapping.mapping[k]));
    mapping.custom = header.map((h, i) => ({ index: i, header: clamp(h || ('Column ' + (i + 1)), 80), slug: clamp(String(h || 'column').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''), 40) || ('column_' + (i + 1)) })).filter((c) => !used.has(c.index));
  }
  const cell = (row, key) => { const i = mapping.mapping[key]; return i == null ? '' : squash(row[i]); };
  const records = [];
  const warnings = [];
  for (let r = at + 1; r < grid.length; r++) {
    const row = grid[r] || [];
    if (!row.some((c) => squash(c))) continue;
    const rawEmail = cell(row, 'email').toLowerCase();
    const email = EMAIL_RE.test(rawEmail) ? rawEmail.slice(0, 160) : '';
    if (rawEmail && !email) warnings.push('row ' + (r + 1) + ': "' + clamp(rawEmail, 30) + '" is not a valid email, stored without it');
    const phone = toPhone(cell(row, 'phone'));
    const company = clamp(cell(row, 'company'), 160);
    const named = clamp(cell(row, 'name'), 160);
    const name = named || company || email || phone || ('(unnamed lead, row ' + (r + 1) + ')');
    const stage = toStage(cell(row, 'stage')) || toStage(o.defaultStage) || 'lead';
    const value = toAmount(cell(row, 'value'));
    const custom = {};
    for (const c of mapping.custom) { const v = squash(row[c.index]); if (v) custom[c.slug] = clamp(v, 400); }
    if (!email && !phone && !company && !named && !Object.keys(custom).length) { warnings.push('row ' + (r + 1) + ': skipped, no contact detail at all'); continue; }
    const external_id = email ? 'em:' + email : (phone ? 'ph:' + phone.replace(/\D/g, '') : 'nm:' + clamp((company || name).toLowerCase().replace(/[^a-z0-9]+/g, '-'), 60));
    records.push({
      row: r + 1, external_id, name, company, email, phone,
      role_title: clamp(cell(row, 'role_title'), 120), stage,
      source: clamp(cell(row, 'source') || 'google_sheet', 80), location: clamp(cell(row, 'location'), 120),
      value_inr: value, notes: clamp(cell(row, 'notes'), 900), custom, sheet_row: r + 1
    });
  }
  const deduped = [];
  const byKey = new Map();
  for (const rec of records) {
    if (byKey.has(rec.external_id)) byKey.set(rec.external_id, rec);
    else { byKey.set(rec.external_id, rec); deduped.push(rec); }
  }
  return { headerIndex: at, mapping, records: deduped, duplicates: records.length - deduped.length, warnings: warnings.slice(0, 12) };
}

/* ── storage ── */
const SCHEMA_SQL = [
  'alter table siddhi_crm_contacts add column if not exists external_id text',
  'alter table siddhi_crm_contacts add column if not exists source text',
  'alter table siddhi_crm_contacts add column if not exists stage text',
  'alter table siddhi_crm_contacts add column if not exists location text',
  'alter table siddhi_crm_contacts add column if not exists value_inr numeric(14,2)',
  'alter table siddhi_crm_contacts add column if not exists meta jsonb',
  'alter table siddhi_crm_contacts add column if not exists updated_at timestamptz default now()',
  'create unique index if not exists siddhi_crm_contacts_ext_key_idx on siddhi_crm_contacts (external_id)',
  'create index if not exists siddhi_crm_contacts_source_idx on siddhi_crm_contacts (source)',
  'alter table siddhi_crm_deals add column if not exists external_id text',
  'create unique index if not exists siddhi_crm_deals_ext_key_idx on siddhi_crm_deals (external_id) where external_id is not null'
];

function ensureSchema(ctx) {
  if (!schemaPromise) {
    const { q } = ctx;
    schemaPromise = (async () => {
      const failed = [];
      for (const sql of SCHEMA_SQL) {
        try { await q(sql); } catch (e) { failed.push(clamp((e && e.message) || sql, 80)); }
      }
      /* the upsert needs the unique key; without it an import would duplicate every row. */
      if (failed.length) console.log('sheets schema warnings: ' + JSON.stringify(failed));
      if (failed.some((f) => /ext_key_idx/.test(f) && /contacts/.test(f))) throw new Error('CRM lead table could not be prepared for sheet import: ' + failed[0]);
      return true;
    })().catch((e) => { schemaPromise = null; throw e; });
  }
  return schemaPromise;
}

async function resolveCompanies(ctx, records) {
  const { q, qq } = ctx;
  const names = Array.from(new Set(records.map((r) => r.company).filter(Boolean)));
  const idByLower = new Map();
  if (!names.length) return idByLower;
  const inList = names.map((n) => "'" + qq(n.toLowerCase()) + "'").join(',');
  const existing = await q(`select id||chr(31)||lower(name) from siddhi_crm_companies where lower(name) in (${inList})`).catch(() => '');
  for (const line of String(existing || '').split('\n').filter(Boolean)) {
    const p = line.split('\x1f');
    if (p.length >= 2 && !idByLower.has(p[1])) idByLower.set(p[1], Number(p[0]) || null);
  }
  const missing = names.filter((n) => !idByLower.has(n.toLowerCase()));
  for (const group of chunk(missing, 200)) {
    const vals = group.map((n) => "('" + qq(clamp(n, 160)) + "')").join(',');
    const inserted = await q(`insert into siddhi_crm_companies (name) values ${vals} on conflict do nothing returning id||chr(31)||lower(name)`).catch(() => '');
    for (const line of String(inserted || '').split('\n').filter(Boolean)) {
      const p = line.split('\x1f');
      if (p.length >= 2 && !idByLower.has(p[1])) idByLower.set(p[1], Number(p[0]) || null);
    }
    /* ON CONFLICT DO NOTHING returns nothing for a raced name, so read the survivors back once. */
    const stillMissing = group.filter((n) => !idByLower.has(n.toLowerCase()));
    if (stillMissing.length) {
      const back = await q(`select id||chr(31)||lower(name) from siddhi_crm_companies where lower(name) in (${stillMissing.map((n) => "'" + qq(n.toLowerCase()) + "'").join(',')})`).catch(() => '');
      for (const line of String(back || '').split('\n').filter(Boolean)) {
        const p = line.split('\x1f');
        if (p.length >= 2 && !idByLower.has(p[1])) idByLower.set(p[1], Number(p[0]) || null);
      }
    }
  }
  return idByLower;
}

async function importRecords(ctx, records, meta) {
  const { q, qq } = ctx;
  await ensureSchema(ctx);
  const source = clamp(meta.source || 'google_sheet', 90);
  const companyIds = await resolveCompanies(ctx, records);
  let inserted = 0, updated = 0, deals = 0, companies = companyIds.size;
  const lit = (s) => "'" + qq(String(s == null ? '' : s)) + "'";
  for (const group of chunk(records, CHUNK)) {
    const values = group.map((rec) => {
      const cid = rec.company ? companyIds.get(rec.company.toLowerCase()) : null;
      const payload = { sheet: meta.spreadsheet_id, tab: meta.tab, row: rec.sheet_row, columns: rec.custom, notes: rec.notes, imported_at: new Date().toISOString() };
      return '(' + (cid == null ? 'null' : cid) + ',' + lit(rec.name) + ',' + lit(rec.phone) + ',' + lit(rec.email) + ',' + lit(rec.role_title) + ',' + lit(rec.external_id) + ',' + lit(source) + ',' + lit(rec.stage) + ',' + lit(rec.location) + ',' + (rec.value_inr == null ? 'null' : rec.value_inr) + ',' + lit(JSON.stringify(payload)) + "::jsonb,now())";
    }).join(',');
    const r = await q(`insert into siddhi_crm_contacts (company_id,name,phone,email,role_title,external_id,source,stage,location,value_inr,meta,updated_at)
      values ${values}
      on conflict (external_id) do update set
        name=excluded.name,
        phone=case when excluded.phone<>'' then excluded.phone else siddhi_crm_contacts.phone end,
        email=case when excluded.email<>'' then excluded.email else siddhi_crm_contacts.email end,
        role_title=case when excluded.role_title<>'' then excluded.role_title else siddhi_crm_contacts.role_title end,
        company_id=coalesce(excluded.company_id, siddhi_crm_contacts.company_id),
        stage=excluded.stage,
        location=case when excluded.location<>'' then excluded.location else siddhi_crm_contacts.location end,
        value_inr=coalesce(excluded.value_inr, siddhi_crm_contacts.value_inr),
        meta=coalesce(siddhi_crm_contacts.meta,'{}'::jsonb) || excluded.meta,
        source=excluded.source,
        updated_at=now()
      returning (xmax=0)::text`);
    for (const line of String(r || '').split('\n')) { const v = line.trim().toLowerCase(); if (v === 't' || v === 'true') inserted++; else if (v === 'f' || v === 'false') updated++; }
    const dealRows = group.filter((rec) => rec.value_inr != null && rec.value_inr > 0 && rec.stage !== 'lead');
    if (dealRows.length) {
      const dvals = dealRows.map((rec) => {
        const cid = rec.company ? companyIds.get(rec.company.toLowerCase()) : null;
        const title = clamp((rec.company || rec.name) + ' — ' + rec.stage, 160);
        return '(' + (cid == null ? 'null' : cid) + ',' + lit(title) + ',' + rec.value_inr + ',' + lit(rec.stage) + ",'shikari'," + lit('gsheet:' + meta.spreadsheet_id + ':' + rec.external_id) + ',now())';
      }).join(',');
      const dr = await q(`insert into siddhi_crm_deals (company_id,title,amount_inr,stage,owner_emp,external_id,created_at)
        values ${dvals}
        on conflict (external_id) do update set title=excluded.title, amount_inr=excluded.amount_inr, stage=excluded.stage
        returning (xmax=0)::text`).catch((e) => { console.log('sheet deals skipped: ' + clamp((e && e.message) || e, 120)); return ''; });
      for (const line of String(dr || '').split('\n')) { if (line.trim()) deals++; }
    }
  }
  return { inserted, updated, deals, companies_linked: companies };
}

/* One entry point: preview never writes; import runs the same mapping and then writes. */
async function run(input) {
  const { ctx, url, mode } = input;
  const state = await accountState();
  if (!state.connected) return { ok: false, stage: 'connection', error: state.error || 'Google Sheets is not connected through SIDDHI CONNECT.', connection: state };
  const read = await readSheet(url, input.tab, input.range);
  if (!read.ok) return Object.assign({ ok: false, stage: 'read' }, read, { connection: state });
  const built = buildRecords(read.rows, { mapping: input.mapping, defaultStage: input.default_stage });
  const stage_counts = built.records.reduce((a, r) => { a[r.stage] = (a[r.stage] || 0) + 1; return a; }, {});
  const summary = {
    ok: true, spreadsheet_id: read.spreadsheet_id, ref: read.ref, tab: input.tab || read.tab || '',
    header: built.mapping.header, mapped: built.mapping.mapping, custom_columns: built.mapping.custom,
    header_row: built.headerIndex + 1, fetched: read.rows.length, usable: built.records.length,
    duplicates_in_sheet: built.duplicates, truncated: read.truncated, warnings: built.warnings, stage_counts,
    sample: built.records.slice(0, mode === 'import' ? 5 : 25).map((r) => ({ name: r.name, company: r.company, email: r.email, phone: r.phone, stage: r.stage, value_inr: r.value_inr, custom: r.custom })),
    connection: { status: state.status, account_id: state.account_id }
  };
  if (mode !== 'import') return summary;
  const written = await importRecords(ctx, built.records, { source: 'google_sheet', spreadsheet_id: read.spreadsheet_id, tab: input.tab || read.tab || '' });
  return Object.assign(summary, { imported: written, imported_at: new Date().toISOString() });
}

module.exports = { run, listTabs, listSpreadsheets, readSheet, countTab, accountState, requireConnection, resolveActions, inferMapping, buildRecords, ensureSchema, spreadsheetId, toStage, toAmount, toPhone, errText, findGrid, MAX_ROWS };
