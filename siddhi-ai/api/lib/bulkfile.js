'use strict';
/* ─────────────────────────────────────────────────────────────────────────────
   SIDDHI · bulk file → CRM importer (CSV / TSV / XLSX parsed in the browser)
   A 5-lakh-row file cannot ride the SSH broker: the tunnel is a control channel, not a
   file pipe. So the browser parses its own file and pushes normalized row batches, and
   the server sees exactly the shape a Google-sheet pump would hand it. Durability comes
   from the shared siddhi_import_jobs row: the browser is the cursor, the job is the
   checkpoint, and every batch is idempotent because siddhi_crm_contacts is keyed on a
   content-derived external_id, so a resent batch updates instead of duplicating.
   ───────────────────────────────────────────────────────────────────────────── */
const crypto = require('crypto');
const sheets = require('./sheets');
const importer = require('./importer');

const MAX_COLUMNS = 60;
const MAX_ROWS_PER_BATCH = 2000;
const MAX_CELL = 400;
const KINDS = { csv: 'csv_file', tsv: 'csv_file', xlsx: 'excel_file' };

const FILE_SQL = ['create index if not exists siddhi_import_jobs_source_idx on siddhi_import_jobs (source, id desc)'];
let schemaDone = false;

async function ensureSchema(ctx) {
  if (schemaDone) return;
  await importer.ensureJobs(ctx);
  for (const sql of FILE_SQL) await ctx.qStdin(sql).catch(() => null);
  schemaDone = true;
}

const lit = (s) => "'" + String(s == null ? '' : s).replace(/'/g, "''") + "'";
const cellText = (v) => String(v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : v).replace(/\r/g, '').slice(0, MAX_CELL);

function cleanHeader(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_COLUMNS).map((h) => String(h == null ? '' : h).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 120));
}

/* psql reads its script as UTF-8. A stray NUL or a \r inside a literal is enough to make the whole
   statement fail, and spreadsheet exports are full of both, so every cell is scrubbed here once. */
function cleanRows(rows, width) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const raw of rows.slice(0, MAX_ROWS_PER_BATCH)) {
    const arr = Array.isArray(raw) ? raw : String(raw).split('\t');
    const row = [];
    for (let i = 0; i < width; i++) row.push(cellText(arr[i]).replace(/\0/g, ' '));
    if (row.some((c) => c.trim())) out.push(row);
  }
  return out;
}

function metaOf(job) {
  try {
    const parsed = JSON.parse(job.mapping || '{}');
    return { cols: cleanHeader(parsed.cols), map: parsed.map && typeof parsed.map === 'object' ? parsed.map : null, kind: String(parsed.kind || 'csv'), tag: String(parsed.tag || job.spreadsheet_id) };
  } catch {
    return { cols: [], map: null, kind: 'csv', tag: job.spreadsheet_id };
  }
}

async function start(ctx, args) {
  await ensureSchema(ctx);
  const raw = String(args.filename || 'leads.csv').replace(/[\\/:*?"<>|\0]/g, '').trim().slice(0, 120);
  const filename = raw || 'leads.csv';
  const kind = KINDS[String(args.kind || 'csv').toLowerCase()] ? String(args.kind).toLowerCase() : 'csv';
  const cols = cleanHeader(args.columns);
  if (!cols.length) return { ok: false, error: 'Send the header row so the columns can be mapped. Export the file with headings and try again.' };
  if (!cols.some((c) => c.trim())) return { ok: false, error: 'The header row was empty, so no column could be mapped.' };
  const declared = Math.max(0, Math.min(2000000, Number(args.total_rows) || 0));
  const tag = 'file:' + crypto.createHash('sha256').update(filename + '|' + cols.join('|')).digest('hex').slice(0, 16);
  const stage = ['lead', 'qualified', 'proposal', 'won', 'lost'].includes(String(args.default_stage || '')) ? String(args.default_stage) : 'lead';
  const envelope = { cols, kind, tag, filename, map: args.mapping && typeof args.mapping === 'object' ? args.mapping : null };
  const r = await ctx.qStdin(`insert into siddhi_import_jobs (spreadsheet_id,tab,default_stage,mapping,cursor_row,total_rows,source,detail)
     values (${lit(tag)},${lit(filename)},${lit(stage)},${lit(JSON.stringify(envelope))}::jsonb,1,${declared || 'null'},${lit(kind === 'csv' ? 'csv_file' : 'excel_file')},${lit(filename)})
     returning id||chr(31)||status`);
  /* Only the first line is the row. psql used to append a command tag ("INSERT 0 1") after the RETURNING
     output, and letting it into the field split put "INSERT 0 1" inside the job status; the helpers now
     pass -q, and taking the first line keeps this correct even if that flag changes. */
  const p = String(r || '').split('\n')[0].split('\x1f');
  const id = Number(p[0]) || null;
  if (!id) return { ok: false, error: 'The import could not be opened. Try again in a moment.' };
  return { ok: true, job_id: id, status: p[1] || 'queued', filename, kind, columns: cols.length, max_batch_rows: MAX_ROWS_PER_BATCH, next_seq: 1 };
}

async function push(ctx, args) {
  await ensureSchema(ctx);
  const id = Math.trunc(Number(args.job) || 0);
  if (!id) return { ok: false, error: 'Open the import first, then send its batches.' };
  const st = await importer.jobStatus(ctx, id);
  if (!st.ok) return { ok: false, error: st.error };
  const job = st.job;
  if (!/file/.test(String(job.spreadsheet_id || ''))) return { ok: false, error: 'That import reads from Google Sheets — it does not take uploaded batches.' };
  if (job.status === 'done') return { ok: false, finished: true, error: 'That import already finished. Start a new one for another file.' };
  if (['cancelling', 'cancelled'].includes(job.status)) return { ok: false, cancelled: true, error: 'You stopped this import. Start a new one to import the file again.' };
  const resume = job.status === 'paused' || job.status === 'failed';
  const seq = Math.trunc(Number(args.seq) || 0);
  if (seq < 1) return { ok: false, error: 'Batch numbers start at 1.' };
  if (seq <= job.batches) return { ok: true, duplicate: true, batch: seq, next_seq: job.batches + 1, rows_written: job.rows_written };
  if (seq > job.batches + 1) return { ok: false, out_of_order: true, error: 'Batch ' + seq + ' arrived before batch ' + (job.batches + 1) + '. Resend from the batch the app asked for.', next_seq: job.batches + 1 };
  const meta = metaOf(job);
  if (!meta.cols.length) return { ok: false, error: 'The stored header for this import is unreadable, so its rows cannot be mapped.' };
  const offset = Math.max(1, Math.trunc(Number(args.offset) || (1 + job.cursor_row)));
  const rows = cleanRows(args.rows, meta.cols.length);
  if (!rows.length) {
    await importer.patch(ctx, id, { batches: 1, cursor_row: offset + 1, status: 'writing' });
    return { ok: true, batch: seq, rows_in: 0, stored: 0, skipped_empty: true, next_seq: seq + 1 };
  }
  /* buildRecords decides its own header row, so the stored header is put back in front of every batch —
     the same trick the sheet pump uses, otherwise the first row of a batch is eaten as column names. */
  const built = sheets.buildRecords([meta.cols].concat(rows), { mapping: meta.map, defaultStage: job.default_stage });
  const records = built.records.map((rec) => Object.assign({}, rec, { sheet_row: offset + rec.row - 1 }));
  const t0 = Date.now();
  let w = { inserted: 0, updated: 0, deals: 0 };
  try {
    for (const group of [records]) {
      w = await importer.writeBatch(ctx, group, { spreadsheet_id: meta.tag, tab: job.tab, source: KINDS[meta.kind] || 'csv_file' });
    }
  } catch (e) {
    const why = sheets.errText(e, 300);
    await importer.patch(ctx, id, { status: 'failed', error: 'Batch ' + seq + ' could not be written: ' + why });
    return { ok: false, batch: seq, error: 'Batch ' + seq + ' could not be written: ' + why, next_seq: seq };
  }
  const stored = w.inserted + w.updated;
  const fields = {
    status: 'writing', batches: 1, rows_read: rows.length, rows_written: stored,
    rows_failed: Math.max(0, rows.length - stored), last_batch_ms: Date.now() - t0, cursor_row: offset + rows.length
  };
  if (resume) fields.error = '';
  await importer.patch(ctx, id, fields);
  return {
    ok: true, batch: seq, rows_in: rows.length, stored, inserted: w.inserted, updated: w.updated, deals: w.deals,
    dropped: Math.max(0, rows.length - records.length), warnings: (built.warnings || []).slice(0, 4), next_seq: seq + 1
  };
}

async function end(ctx, args) {
  const id = Math.trunc(Number(args.job) || 0);
  if (!id) return { ok: false, error: 'No import to close.' };
  const st = await importer.jobStatus(ctx, id);
  if (!st.ok) return { ok: false, error: st.error };
  const job = st.job;
  if (job.status === 'done') return { ok: true, job, already: true };
  if (['cancelling', 'cancelled'].includes(job.status)) return { ok: true, job, cancelled: true };
  const declared = Math.max(0, Math.trunc(Number(args.rows) || 0));
  const missing = declared > job.rows_read ? declared - job.rows_read : 0;
  const note = missing ? 'The browser sent ' + job.rows_read + ' of ' + declared + ' rows — ' + missing + ' rows never arrived. Re-open this file to send the rest.' : '';
  await importer.patch(ctx, id, { status: 'done', finished_at: true, error: note });
  if (typeof ctx.refreshAnalytics === 'function') {
    try { await ctx.refreshAnalytics(); } catch (e) { console.log('analytics refresh after file import failed: ' + sheets.errText(e, 120)); }
  }
  const fresh = await ctx.qStdin(`select count(*) from siddhi_crm_contacts where source in ('csv_file','excel_file') and (meta->>'sheet') = ${lit(job.spreadsheet_id)}`).catch(() => '0');
  console.log('file import ' + id + ' closed: ' + job.rows_written + ' leads handled, ' + (note ? 'incomplete' : 'complete'));
  return { ok: true, job: await importer.jobRow(ctx, id), from_this_file: Number(String(fresh || '0').trim()) || 0, incomplete: !!note, note };
}

async function state(ctx, id) {
  const st = await importer.jobStatus(ctx, id);
  if (!st.ok) return st;
  const meta = metaOf(st.job);
  return {
    ok: true, job: st.job, live: st.live, stale: st.stale, next_seq: (st.job.batches || 0) + 1,
    resume_from_row: st.job.cursor_row, columns: meta.cols, kind: meta.kind, filename: meta.tab
  };
}

/* A file import is driven by the browser, so a restart must never re-pump it against Google, and a
   parked file job must not occupy the sheet importer's concurrency slots: it is parked as 'paused',
   which the first resent batch lifts back to 'writing'. */
async function resumeOrphans(ctx) {
  try {
    await ensureSchema(ctx);
    const r = await ctx.qStdin(`update siddhi_import_jobs set status = 'paused', error = 'The browser tab stopped sending batches, so this file import is waiting to be resumed.', updated_at = now()
      where source in ('csv_file','excel_file') and status = 'writing' and updated_at < now() - interval '5 minutes'
      returning id`);
    const ids = String(r || '').split('\n').map((s) => Number(s.trim())).filter(Boolean);
    if (ids.length) console.log('file imports parked for resume: ' + ids.join(','));
    return ids.length;
  } catch (e) {
    console.log('file import sweep skipped: ' + sheets.errText(e, 120));
    return 0;
  }
}

module.exports = { start, push, end, state, resumeOrphans, ensureSchema, MAX_ROWS_PER_BATCH, MAX_COLUMNS };
