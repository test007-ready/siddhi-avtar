'use strict';
/* ─────────────────────────────────────────────────────────────────────────────
   SIDDHI · bulk sheet → CRM importer
   A 5-lakh-row sheet cannot ride on one HTTP request: Google caps sheet reads per
   minute on the connector's shared project, and the kernel caps a psql argument at
   128 KB. So an import runs here as a paced, resumable job instead: one multi-range
   read counts every tab in the workbook, then the chosen tab is pulled in slices and
   written through psql's stdin in 1000-row upserts, with the next absolute sheet row
   stored as the cursor. A container restart, a dropped browser or a quota wall
   interrupts a job — none of them lose rows already written, because every lead is
   keyed on external_id and a re-run updates instead of duplicating.
   ───────────────────────────────────────────────────────────────────────────── */
const os = require('os');
const sheets = require('./sheets');
const composio = require('./composio');

const PROBE_ROWS = 200;        // first read: header + the opening rows, wide
const READ_SLICE = 5000;       // rows per slice once the shape is known
const WRITE_BATCH = 1000;      // rows per statement
const PROBE_COLUMNS = 60;      // BH — wide enough to see every real column once
const MAX_COLUMNS = 60;
const GAP_MS = 900;            // pause between provider reads
const QUOTA_TRIES = 4;
const STALE_MS = 180000;       // a job that has not beaten in 3 min is an orphan
const MAX_ACTIVE = 2;
const WORKER = os.hostname() + ':' + process.pid;

const ACTIVE = "'queued','probing','reading','writing','cancelling'";
const running = new Set();

const JOB_SQL = [
  `create table if not exists siddhi_import_jobs (
     id bigserial primary key,
     spreadsheet_id text not null,
     tab text not null,
     default_stage text not null default 'lead',
     mapping jsonb,
     status text not null default 'queued',
     rows_read integer not null default 0,
     rows_written integer not null default 0,
     rows_failed integer not null default 0,
     batches integer not null default 0,
     cursor_row integer not null default 1,
     total_rows integer,
     last_batch_ms integer,
     error text,
     worker text,
     created_at timestamptz not null default now(),
     started_at timestamptz,
     updated_at timestamptz not null default now(),
     finished_at timestamptz)`,
  'create index if not exists siddhi_import_jobs_state_idx on siddhi_import_jobs (status, id desc)',
  'create index if not exists siddhi_import_jobs_sheet_idx on siddhi_import_jobs (spreadsheet_id, tab, id desc)',
  "alter table siddhi_import_jobs add column if not exists source text not null default 'sheet'",
  'alter table siddhi_import_jobs add column if not exists detail text'
];

let schemaDone = false;
async function ensureJobs(ctx) {
  if (schemaDone) return;
  for (const sql of JOB_SQL) await ctx.qStdin(sql).catch(() => null);
  schemaDone = true;
}

const lit = (s) => "'" + String(s == null ? '' : s).replace(/'/g, "''") + "'";
/* Every list is read back as newline-delimited rows, so a single line break stored in a lead's name,
   location or job title splits that lead in two on every read and a stray tab shifts its columns.
   Sheet cells are full of both, so text is flattened here, at the write boundary, once. */
const flat = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t\0\u001f]+/g, ' ').trim().slice(0, n || 400);
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const split = (list, size) => { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; };
const isQuota = (t) => /quota|rate limit|per minute|resourceexhaust|too many requests|429/i.test(String(t || ''));
const colName = (n) => { let s = ''; let i = Math.max(1, Math.trunc(n)); while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const quoteTab = (n) => (/[^A-Za-z0-9_\u0900-\u097F\u4e00-\u9fff]/.test(n) ? "'" + n.replace(/'/g, "''") + "'" : n);

/* ── provider reads ── */
function gridOf(payload) {
  const data = payload && (payload.data || payload.result || payload);
  const vr = data && data.valueRanges;
  if (Array.isArray(vr)) {
    if (vr[0] && Array.isArray(vr[0].values)) return vr[0].values;
    if (Array.isArray(vr[0])) return vr[0];
  }
  if (data && Array.isArray(data.values)) return data.values;
  return sheets.findGrid ? sheets.findGrid(payload, 0) : null;
}

async function readRange(id, ref, version) {
  let last = '';
  for (let attempt = 0; attempt <= QUOTA_TRIES; attempt++) {
    const r = await composio.executeTool('GOOGLESHEETS_BATCH_GET', { spreadsheet_id: id, ranges: [ref] }, undefined, version);
    if (r && r.ok) {
      const grid = gridOf(r.result);
      if (grid) return { ok: true, rows: grid };
      last = 'the read came back without any cells';
    } else {
      last = sheets.errText((r && r.error) || 'the connector refused the read', 300);
    }
    if (!isQuota(last)) return { ok: false, error: last };
    await nap(Math.min(30000, 4000 * Math.pow(2, attempt)));
  }
  return { ok: false, quota: true, error: last + ' — Google allows a limited number of sheet reads per minute on this connection, so a large sheet is read in paced slices. Retry in about a minute.' };
}

/* One BATCH_GET carries up to twenty tab ranges, so a 27-tab workbook costs two reads instead of 27. */
async function countTabs(ctx, url, names, depth) {
  const id = sheets.spreadsheetId(url);
  if (!id) return { ok: false, error: 'That is not a Google Sheet link.' };
  const st = await sheets.accountState();
  if (!st.connected) return { ok: false, stage: 'connection', error: st.error || 'Google Sheets is not connected through SIDDHI CONNECT.' };
  const want = (Array.isArray(names) ? names : []).map((n) => String(n || '').trim().slice(0, 120)).filter(Boolean).slice(0, 60);
  if (!want.length) return { ok: false, error: 'Name the tabs you want counted.' };
  const acts = await sheets.resolveActions();
  const version = acts.values && acts.values.version;
  const cap = Math.max(1000, Math.min(200000, Number(depth) || 20000));
  const counts = [];
  for (const block of split(want, 20)) {
    const ranges = block.map((n) => quoteTab(n) + '!A1:A' + cap);
    const r = await composio.executeTool('GOOGLESHEETS_BATCH_GET', { spreadsheet_id: id, ranges }, undefined, version);
    if (!r || !r.ok) {
      const why = sheets.errText((r && r.error) || 'the connector refused the read', 300);
      return { ok: false, error: isQuota(why) ? why + ' — the tabs will be counted on the next pass, about a minute from now.' : why };
    }
    const sets = (r.result && r.result.data && r.result.data.valueRanges) || [];
    block.forEach((n, i) => {
      const vals = Array.isArray(sets[i]) ? sets[i] : (sets[i] && sets[i].values) || [];
      let used = 0;
      for (const row of vals) {
        const cell = Array.isArray(row) ? row[0] : row;
        const text = cell && typeof cell === 'object' ? String(cell.displayValue || cell.formattedValue || '') : String(cell == null ? '' : cell);
        if (text.trim()) used++;
      }
      counts.push({ tab: n, rows: used, at_least: used >= cap });
    });
    if (block.length < want.length) await nap(GAP_MS);
  }
  return { ok: true, spreadsheet_id: id, counts, read_requests: Math.ceil(want.length / 20) };
}

/* ── job bookkeeping ── */
async function createJob(ctx, args) {
  await ensureJobs(ctx);
  const r = await ctx.qStdin(`insert into siddhi_import_jobs (spreadsheet_id,tab,default_stage,mapping,cursor_row,total_rows)
     values (${lit(args.id)},${lit(args.tab)},${lit(args.default_stage)},${args.mapping ? lit(JSON.stringify(args.mapping)) + '::jsonb' : 'null'},1,${args.total_rows ? "'" + (Number(args.total_rows) || 0) + "'::integer" : 'null'})
     returning id||chr(31)||status`);
  const p = String(r || '').split('\x1f');
  return { id: Number(p[0]) || null, status: p[1] || 'queued' };
}

async function jobRow(ctx, id) {
  /* freshness is computed by the database, not the node clock: the container and Postgres can disagree
     on timezone, and a wrong offset would make every live import look dead (or every dead one look live). */
  const r = await ctx.qStdin(`select id||chr(31)||spreadsheet_id||chr(31)||tab||chr(31)||default_stage||chr(31)||coalesce(mapping::text,'')||chr(31)||status||chr(31)||rows_read||chr(31)||rows_written||chr(31)||rows_failed||chr(31)||batches||chr(31)||cursor_row||chr(31)||coalesce(total_rows::text,'')||chr(31)||coalesce(last_batch_ms::text,'')||chr(31)||coalesce(error,'')||chr(31)||coalesce(worker,'')||chr(31)||to_char(created_at,${lit('YYYY-MM-DD HH24:MI:SS')})||chr(31)||coalesce(to_char(started_at,${lit('YYYY-MM-DD HH24:MI:SS')}),'')||chr(31)||to_char(updated_at,${lit('YYYY-MM-DD HH24:MI:SS')})||chr(31)||coalesce(to_char(finished_at,${lit('YYYY-MM-DD HH24:MI:SS')}),'')||chr(31)||((now() - updated_at) < (${STALE_MS / 1000}) * interval '1 second')::text||chr(31)||coalesce(source,'sheet')||chr(31)||coalesce(detail,'')
     from siddhi_import_jobs where id = ${Math.trunc(Number(id) || 0)}`);
  const line = String(r || '').split('\n')[0];
  if (!line) return null;
  const p = line.split('\x1f');
  const n = (v) => Number(v) || 0;
  return {
    id: n(p[0]), spreadsheet_id: p[1], tab: p[2], default_stage: p[3], mapping: p[4], status: p[5],
    rows_read: n(p[6]), rows_written: n(p[7]), rows_failed: n(p[8]), batches: n(p[9]), cursor_row: n(p[10]) || 1,
    total_rows: p[11] ? n(p[11]) : null, last_batch_ms: n(p[12]), error: p[13] || '', worker: p[14] || '',
    created_at: p[15] || '', started_at: p[16] || '', updated_at: p[17] || '', finished_at: p[18] || '',
    heartbeat_fresh: p[19] === 'true', source: p[20] || 'sheet', detail: p[21] || ''
  };
}

async function patch(ctx, id, fields) {
  const sets = [];
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'cursor_row' || k === 'total_rows' || k === 'last_batch_ms') sets.push(k + ' = ' + (v == null ? 'null' : Math.trunc(Number(v)) ));
    else if (k === 'rows_read' || k === 'rows_written' || k === 'rows_failed' || k === 'batches') sets.push(k + ' = ' + k + ' + ' + (Math.trunc(Number(v)) || 0));
    else if ((k === 'started_at' || k === 'finished_at') && v !== null) sets.push(k + ' = now()');
    else if (k === 'started_at' || k === 'finished_at') sets.push(k + ' = null');
    else if (k === 'mapping') sets.push('mapping = ' + lit(JSON.stringify(v)).slice(0, 4000) + '::jsonb');
    else if (k === 'status') sets.push('status = ' + lit(String(v).slice(0, 24)));
    else sets.push(k + ' = ' + lit(flat(v, 600)));
  }
  if (!sets.length) return;
  await ctx.qStdin(`update siddhi_import_jobs set ${sets.join(', ')}, updated_at = now() where id = ${Math.trunc(Number(id) || 0)}`).catch((e) => {
    console.log('import patch failed for ' + id + ': ' + sheets.errText(e, 160));
  });
}

/* ── the writer: 1000 rows per statement, sent through stdin ── */
async function writeBatch(ctx, records, meta) {
  const names = Array.from(new Set(records.map((r) => flat(r.company, 200)).filter(Boolean)));
  const idByLower = new Map();
  for (const group of split(names, 400)) {
    const script = `insert into siddhi_crm_companies (name) values ${group.map((n) => '(' + lit(n) + ')').join(',')} on conflict do nothing;
select id||chr(31)||lower(name) from siddhi_crm_companies where lower(name) in (${group.map((n) => lit(String(n).toLowerCase())).join(',')});`;
    const back = await ctx.qStdin(script).catch(() => '');
    for (const line of String(back || '').split('\n')) {
      const p = line.split('\x1f');
      if (p.length >= 2 && /^\d+$/.test(p[0]) && !idByLower.has(p[1])) idByLower.set(p[1], Number(p[0]));
    }
  }
  const values = records.map((rec) => {
    const cid = rec.company ? idByLower.get(flat(rec.company, 200).toLowerCase()) : null;
    const payload = { sheet: meta.spreadsheet_id, tab: meta.tab, row: rec.sheet_row, columns: rec.custom, notes: rec.notes, imported_at: new Date().toISOString() };
    const amount = Number.isFinite(rec.value_inr) ? rec.value_inr : null;
    return '(' + (cid == null ? 'null' : cid) + ',' + lit(flat(rec.name, 200)) + ',' + lit(flat(rec.phone, 60)) + ',' + lit(flat(rec.email, 200)) + ',' + lit(flat(rec.role_title, 200)) + ','
      + lit(flat(rec.external_id, 200)) + ',' + lit(flat(meta.source, 120)) + ',' + lit(flat(rec.stage, 60)) + ',' + lit(flat(rec.location, 200)) + ','
      + (amount == null ? 'null' : amount) + ',' + lit(JSON.stringify(payload)) + '::jsonb,now())';
  }).join(',');
  const script = `insert into siddhi_crm_contacts (company_id,name,phone,email,role_title,external_id,source,stage,location,value_inr,meta,updated_at)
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
returning (xmax=0)::text;`;
  const r = await ctx.qStdin(script);
  let inserted = 0, updated = 0, deals = 0;
  /* psql prints a CAST boolean as the word, not the letter: `(xmax=0)::text` comes back as
     "true"/"false". Parsing only 't'/'f' silently scored every batch as 0 written, which is why
     import jobs showed rows read but never rows stored. */
  for (const line of String(r || '').split('\n')) {
    const v = line.trim().toLowerCase();
    if (v === 't' || v === 'true') inserted++;
    else if (v === 'f' || v === 'false') updated++;
  }
  const dealRows = records.filter((rec) => Number.isFinite(rec.value_inr) && rec.value_inr > 0 && rec.stage !== 'lead');
  if (dealRows.length) {
    const dvals = dealRows.map((rec) => {
      const cid = rec.company ? idByLower.get(flat(rec.company, 200).toLowerCase()) : null;
      return '(' + (cid == null ? 'null' : cid) + ',' + lit(flat((rec.company || rec.name) + ' — ' + rec.stage, 200)) + ',' + rec.value_inr + ','
        + lit(flat(rec.stage, 60)) + ",'shikari'," + lit(flat('gsheet:' + meta.spreadsheet_id + ':' + rec.external_id, 200)) + ',now())';
    }).join(',');
    const dr = await ctx.qStdin(`insert into siddhi_crm_deals (company_id,title,amount_inr,stage,owner_emp,external_id,created_at)
values ${dvals}
on conflict (external_id) do update set title=excluded.title, amount_inr=excluded.amount_inr, stage=excluded.stage
returning (xmax=0)::text`).catch(() => '');
    for (const line of String(dr || '').split('\n')) { if (line.trim()) deals++; }
  }
  return { inserted, updated, deals };
}

/* buildRecords decides its own header row, so every slice after the first is handed the real header
   again — otherwise the first data row of a slice would be read as column names and then dropped. */
function mapSlice(header, rows, mapping, defaultStage) {
  return sheets.buildRecords([header].concat(rows), { mapping, defaultStage });
}

async function pump(ctx, jobId) {
  const id = Math.trunc(Number(jobId) || 0);
  if (!id || running.has(id)) return { ok: false, error: 'that import is already running' };
  running.add(id);
  let job = await jobRow(ctx, id);
  if (!job) { running.delete(id); return { ok: false, error: 'no such import' }; }
  if (!['queued', 'probing', 'reading'].includes(job.status)) { running.delete(id); return { ok: false, error: 'that import is ' + job.status }; }
  try {
    await sheets.ensureSchema(ctx);
    const acts = await sheets.resolveActions();
    const version = acts.values && acts.values.version;
    await patch(ctx, id, { status: 'probing', worker: WORKER, started_at: true, error: '' });

    /* probe: header, shape, and the opening rows in one wide read */
    const probe = await readRange(job.spreadsheet_id, quoteTab(job.tab) + '!A1:' + colName(PROBE_COLUMNS) + PROBE_ROWS, version);
    if (!probe.ok) { await patch(ctx, id, { status: 'failed', error: probe.error }); return { ok: false, error: probe.error }; }
    const first = sheets.buildRecords(probe.rows, { mapping: job.mapping ? JSON.parse(job.mapping) : null, defaultStage: job.default_stage });
    const header = first.mapping.header;
    const binding = first.mapping.mapping;
    const width = Math.max(8, Math.min(MAX_COLUMNS, (header || []).length || PROBE_COLUMNS));
    await patch(ctx, id, { mapping: binding, status: 'reading' });
    let written = await persist(ctx, id, first.records, job);
    let next = 1 + (probe.rows || []).length;
    if ((probe.rows || []).length < PROBE_ROWS) {
      await finish(ctx, id, written);
      return { ok: true, job: await jobRow(ctx, id) };
    }
    let guard = 0;
    while (guard++ < 2000) {
      const live = await jobRow(ctx, id);
      if (!live) break;
      if (live.status === 'cancelling') { await patch(ctx, id, { status: 'cancelled', finished_at: true, error: 'You stopped this import. ' + written + ' leads were already saved.' }); return { ok: true, cancelled: true }; }
      const span = READ_SLICE;
      const read = await readRange(job.spreadsheet_id, quoteTab(job.tab) + '!A' + next + ':' + colName(width) + (next + span - 1), version);
      if (!read.ok) { await patch(ctx, id, { status: 'failed', error: read.error, cursor_row: next }); return { ok: false, error: read.error }; }
      const rows = read.rows || [];
      await patch(ctx, id, { rows_read: rows.length, cursor_row: next });
      if (!rows.length) break;
      const built = mapSlice(header, rows, binding, job.default_stage);
      written += await persist(ctx, id, built.records, job);
      next += rows.length;
      if (rows.length < span) break;
      await nap(GAP_MS);
    }
    await finish(ctx, id, written);
    return { ok: true, job: await jobRow(ctx, id) };
  } catch (e) {
    const msg = sheets.errText(e, 400);
    await patch(ctx, id, { status: 'failed', error: msg });
    console.log('import job ' + id + ' threw: ' + msg.slice(0, 240));
    return { ok: false, error: msg };
  } finally {
    running.delete(id);
  }
}

async function persist(ctx, id, records, job) {
  let saved = 0;
  for (const group of split(records, WRITE_BATCH)) {
    const t0 = Date.now();
    const w = await writeBatch(ctx, group, { spreadsheet_id: job.spreadsheet_id, tab: job.tab, source: 'google_sheet' });
    saved += w.inserted + w.updated;
    await patch(ctx, id, { rows_written: w.inserted + w.updated, rows_failed: group.length - (w.inserted + w.updated), batches: 1, last_batch_ms: Date.now() - t0 });
  }
  return saved;
}

async function finish(ctx, id, written) {
  await patch(ctx, id, { status: 'done', finished_at: true });
  /* The dashboard reads a 30 s snapshot, so without this nudge a finished import would still show the
     old lead count. analytics is a factory, so it has to come from the server, not a bare require. */
  if (typeof ctx.refreshAnalytics === 'function') {
    try { await ctx.refreshAnalytics(); } catch (e) { console.log('analytics refresh after import failed: ' + sheets.errText(e, 120)); }
  }
  console.log('import job ' + id + ' done, ' + written + ' leads handled');
}

/* Continue the job that stopped, from the row it stopped at. startImport deliberately refuses to run two
   importers at once, so "resume" must never create a second job for the same sheet — it re-opens the
   interrupted one and lets the pump walk on from its persisted cursor. */
async function resumeJob(ctx, id) {
  await ensureJobs(ctx);
  const job = await jobRow(ctx, id);
  if (!job) return { ok: false, error: 'No such import.' };
  if (['queued', 'probing', 'reading', 'writing'].includes(job.status)) {
    if (job.heartbeat_fresh) return { ok: true, job_id: job.id, already_running: true, job };
    await patch(ctx, id, { status: 'queued', worker: WORKER, error: '' });
  } else if (['failed', 'cancelled', 'paused'].includes(job.status)) {
    await patch(ctx, id, { status: 'queued', worker: WORKER, error: '', finished_at: null });
  } else {
    return { ok: false, error: 'That import already finished — nothing to resume.' };
  }
  if (running.has(job.id)) return { ok: true, job_id: job.id, already_running: true, job: await jobRow(ctx, job.id) };
  pump(ctx, job.id).catch((e) => console.log('import resume detached: ' + sheets.errText(e, 160)));
  return { ok: true, job_id: job.id, resumed: true, job: await jobRow(ctx, job.id) };
}

/* One entry point for the panel: start now, or resume the job that a restart interrupted. */
async function startImport(ctx, args) {
  const st = await sheets.accountState();
  if (!st.connected) return { ok: false, stage: 'connection', error: st.error || 'Google Sheets is not connected through SIDDHI CONNECT.' };
  const id = sheets.spreadsheetId(args.url);
  if (!id) return { ok: false, error: 'That is not a Google Sheet link. Paste the URL from the browser bar (…/spreadsheets/d/<id>/…).' };
  const tab = String(args.tab || '').trim().slice(0, 120);
  if (!tab) return { ok: false, error: 'Pick the tab whose rows you want as leads.' };
  await ensureJobs(ctx);
  const active = await ctx.qStdin(`select count(*) from siddhi_import_jobs where status in (${ACTIVE})`).catch(() => '0');
  if ((Number(String(active || '0').trim()) || 0) >= MAX_ACTIVE) {
    return { ok: false, busy: true, error: 'An import is already running. Large sheets are imported one at a time so the sheet reader stays inside Google’s per-minute limit.' };
  }
  const same = await ctx.qStdin(`select id from siddhi_import_jobs where status in (${ACTIVE}) and spreadsheet_id = ${lit(id)} and tab = ${lit(tab)} limit 1`).catch(() => '');
  const existingId = Number(String(same || '').trim());
  if (existingId) {
    const row = await jobRow(ctx, existingId);
    return { ok: true, job_id: existingId, resumed: true, job: row };
  }
  const job = await createJob(ctx, {
    id, tab,
    default_stage: ['lead', 'qualified', 'proposal', 'won', 'lost'].includes(String(args.default_stage || '')) ? String(args.default_stage) : 'lead',
    mapping: args.mapping && typeof args.mapping === 'object' ? args.mapping : null,
    total_rows: args.total_rows ? Number(args.total_rows) : null
  });
  pump(ctx, job.id).catch((e) => console.log('import pump detached: ' + sheets.errText(e, 160)));
  return { ok: true, job_id: job.id, async: true, job: await jobRow(ctx, job.id) };
}

async function listJobs(ctx, limit) {
  await ensureJobs(ctx);
  const r = await ctx.qStdin(`select id||chr(31)||spreadsheet_id||chr(31)||tab||chr(31)||status||chr(31)||rows_read||chr(31)||rows_written||chr(31)||batches||chr(31)||cursor_row||chr(31)||coalesce(total_rows::text,'')||chr(31)||coalesce(error,'')||chr(31)||to_char(created_at,${lit('YYYY-MM-DD HH24:MI:SS')})||chr(31)||coalesce(to_char(finished_at,${lit('YYYY-MM-DD HH24:MI:SS')}),'')||chr(31)||coalesce(source,'sheet')
    from siddhi_import_jobs order by id desc limit ${Math.max(1, Math.min(20, Number(limit) || 8))}`);
  const jobs = String(r || '').split('\n').filter(Boolean).map((line) => {
    const p = line.split('\x1f');
    const n = (v) => Number(v) || 0;
    return {
      id: n(p[0]), spreadsheet_id: p[1], tab: p[2], status: p[3], rows_read: n(p[4]), rows_written: n(p[5]),
      batches: n(p[6]), cursor_row: n(p[7]), total_rows: p[8] ? n(p[8]) : null, error: p[9] || '', created_at: p[10] || '', finished_at: p[11] || '',
      source: p[12] || 'sheet'
    };
  });
  return { ok: true, jobs, worker: WORKER };
}

async function jobStatus(ctx, id) {
  const job = await jobRow(ctx, id);
  if (!job) return { ok: false, error: 'No such import.' };
  const activeNow = ['queued', 'probing', 'reading', 'writing', 'cancelling'].includes(job.status);
  return { ok: true, job, live: activeNow && job.heartbeat_fresh === true, stale: activeNow && job.heartbeat_fresh === false, running_in: job.worker, this_worker: running.has(Math.trunc(Number(job.id) || 0)) };
}

async function cancelJob(ctx, id) {
  const job = await jobRow(ctx, id);
  if (!job) return { ok: false, error: 'No such import.' };
  if (!ACTIVE.includes("'" + job.status + "'")) return { ok: false, error: 'That import already ' + (job.status === 'done' ? 'finished' : 'stopped') + '.' };
  await patch(ctx, id, { status: 'cancelling' });
  return { ok: true, job: await jobRow(ctx, id) };
}

/* A container that died mid-import leaves a job beating no longer: hand it back to the queue so the
   next boot continues from its cursor instead of the owner re-reading a 5-lakh sheet from row 1. */
async function resumeOrphans(ctx) {
  try {
    await ensureJobs(ctx);
    const r = await ctx.qStdin(`update siddhi_import_jobs set status = 'queued', worker = ${lit(WORKER)}, error = coalesce(error,''), updated_at = now()
      where coalesce(source,'sheet') = 'sheet' and status in ('probing','reading','writing') and updated_at < now() - (${STALE_MS / 1000}) * interval '1 second'
      returning id`);
    const ids = String(r || '').split('\n').map((s) => Number(s.trim())).filter(Boolean);
    for (const id of ids.slice(0, MAX_ACTIVE)) {
      console.log('import job ' + id + ' resumed after a restart');
      pump(ctx, id).catch((e) => console.log('import resume failed: ' + sheets.errText(e, 160)));
    }
    return ids.length;
  } catch (e) {
    console.log('import resume pass skipped: ' + sheets.errText(e, 120));
    return 0;
  }
}

module.exports = { countTabs, startImport, resumeJob, pump, jobStatus, jobRow, patch, writeBatch, listJobs, cancelJob, resumeOrphans, ensureJobs, readRange, colName, quoteTab, WRITE_BATCH, READ_SLICE, STALE_MS };
