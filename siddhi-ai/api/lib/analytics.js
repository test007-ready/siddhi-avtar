/* SIDDHI Business OS — live analytics layer.
   One aggregate read of the real business tables, shaped into KPI cards the dashboard renders
   directly and the chat fast lane cites. Nothing here is simulated: a metric with no rows returns
   as zero with an explicit "no data yet" note, and a failed read answers as an error, never a
   wall of confident zeros. Read-only — no mutation, no send, no spend. */

'use strict';

const fs = require('fs');

const WINDOW_DAYS = 14;
const TTL_MS = 30_000;

/* lead-engine is the send ledger: every cold email and every WhatsApp touch actually goes through it,
   so the outreach numbers on this screen come from its read-only stats routes rather than from
   siddhi_send_daily / siddhi_outreach, which this box does not write. The token is the same secret
   whatsapp.js already mounts, and a dead upstream degrades to an explicit note — never to a zero that
   reads like a measurement. */
const LE_BASE = (process.env.LEAD_ENGINE_URL || 'http://lead-engine-api:3010').replace(/\/$/, '');
const LE_TOKEN_FILE = process.env.LE_API_TOKEN_FILE || '/run/secrets/le-api-token';
const LE_ROUTES = { emailStats: '/leads/stats', emailDay: '/stats/day', emailCap: '/cap', wa: '/whatsapp/analytics' };

async function leSnapshot() {
  let token = '';
  try { token = fs.readFileSync(LE_TOKEN_FILE, 'utf8').trim(); } catch { return { ok: false, error: 'lead-engine token is not mounted here' }; }
  if (!token) return { ok: false, error: 'lead-engine token is empty' };
  const entries = await Promise.all(Object.entries(LE_ROUTES).map(async ([key, path]) => {
    try {
      const res = await fetch(LE_BASE + path, { headers: { 'x-le-token': token }, signal: AbortSignal.timeout(4000) });
      if (!res.ok) return [key, { error: 'lead engine answered ' + res.status }];
      return [key, await res.json()];
    } catch (e) {
      return [key, { error: String((e && e.message) || e).slice(0, 120) }];
    }
  }));
  const out = Object.fromEntries(entries);
  const gone = Object.keys(out).filter((k) => out[k].error);
  return { ok: gone.length < Object.keys(LE_ROUTES).length, gone, ...out };
}

/* One psql trip. Field order is documented in ROW_KEYS below — keep them in step. */
const ROW_KEYS = [
  'crm_series', 'crm_touched_series', 'crm_total', 'crm_with_email', 'crm_with_phone',
  'crm_stage_map', 'crm_source_map', 'crm_value',
  'deal_open_count', 'deal_open_value', 'deal_won_count', 'deal_won_value', 'deal_pipeline_map',
  'lead_series', 'lead_total', 'lead_today', 'lead_tap_map', 'lead_city_map',
  'run_series', 'run_today', 'run_today_map', 'run_week', 'run_week_ok',
  'send_series', 'send_today', 'send_total', 'send_channel_map', 'send_ok_week', 'send_fail_week',
  'outreach_series', 'outreach_total', 'outreach_map',
  'content_series', 'content_total', 'content_map',
  'image_done', 'video_done', 'media_series',
  'staged_pending', 'staged_exec_today',
  'usage_ok', 'usage_fail', 'usage_tokens', 'usage_ms',
  'bvsm_map',
  'employees_active', 'assignments_active',
  'offers_active', 'reports_open', 'reports_hot',
  'audience_count', 'audience_members',
  'reply_count', 'positive_count'
];

const SQL =
  "with d as (select (date_trunc('day', now() at time zone 'Asia/Kolkata'))::date as t)"
  + " select"
  /* 0-1 CRM arrival + touch series */
  + " coalesce((select string_agg(to_char(day,'MM-DD')||'='||n::text, ',' order by day) from (select (c.created_at at time zone 'Asia/Kolkata')::date as day, count(*) n from siddhi_crm_contacts c, d where c.created_at >= d.t - " + (WINDOW_DAYS - 1) + " group by 1) x), '')"
  + "||chr(31)||coalesce((select string_agg(to_char(day,'MM-DD')||'='||n::text, ',' order by day) from (select (c.updated_at at time zone 'Asia/Kolkata')::date as day, count(*) n from siddhi_crm_contacts c, d where c.updated_at >= d.t - " + (WINDOW_DAYS - 1) + " group by 1) x), '')"
  /* 2-7 CRM shape */
  + "||chr(31)||coalesce((select count(*) from siddhi_crm_contacts), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_crm_contacts where coalesce(email,'')<>''), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_crm_contacts where coalesce(phone,'')<>''), 0)::text"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(stage,''),'unassigned') k, count(*) c from siddhi_crm_contacts group by 1 order by 2 desc limit 8) x), '')"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(source,''),'other') k, count(*) c from siddhi_crm_contacts group by 1 order by 2 desc limit 8) x), '')"
  + "||chr(31)||coalesce((select sum(coalesce(value_inr,0)) from siddhi_crm_contacts), 0)::text"
  /* 8-12 deals */
  + "||chr(31)||coalesce((select count(*) from siddhi_crm_deals where lower(stage) not in ('won','lost','closed lost','closed won')), 0)::text"
  + "||chr(31)||coalesce((select sum(coalesce(amount_inr,0)) from siddhi_crm_deals where lower(stage) not in ('won','lost','closed lost','closed won')), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_crm_deals where lower(stage) in ('won','closed won')), 0)::text"
  + "||chr(31)||coalesce((select sum(coalesce(amount_inr,0)) from siddhi_crm_deals where lower(stage) in ('won','closed won')), 0)::text"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(stage,''),'unassigned') k, count(*) c from siddhi_crm_deals group by 1 order by 2 desc limit 8) x), '')"
  /* 13-17 lead-engine side rows kept in this box */
  + "||chr(31)||coalesce((select string_agg(to_char(day,'MM-DD')||'='||n::text, ',' order by day) from (select (created_at at time zone 'Asia/Kolkata')::date as day, count(*) n from siddhi_leads, d where created_at >= d.t - " + (WINDOW_DAYS - 1) + " group by 1) x), '')"
  + "||chr(31)||coalesce((select count(*) from siddhi_leads), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_leads, d where created_at >= d.t), 0)::text"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(tap_status,''),'pending') k, count(*) c from siddhi_leads group by 1 order by 2 desc limit 6) x), '')"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(city,''),'unknown') k, count(*) c from siddhi_leads group by 1 order by 2 desc limit 6) x), '')"
  /* 18-22 agent throughput */
  + "||chr(31)||coalesce((select string_agg(to_char(day,'MM-DD')||'='||n::text, ',' order by day) from (select (created_at at time zone 'Asia/Kolkata')::date as day, count(*) n from siddhi_runs, d where created_at >= d.t - " + (WINDOW_DAYS - 1) + " group by 1) x), '')"
  + "||chr(31)||coalesce((select count(*) from siddhi_runs, d where created_at >= d.t), 0)::text"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(status,''),'unknown') k, count(*) c from siddhi_runs, d where created_at >= d.t group by 1 order by 2 desc limit 6) x), '')"
  + "||chr(31)||coalesce((select count(*) from siddhi_runs where created_at >= now() - interval '7 days'), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_runs where created_at >= now() - interval '7 days' and lower(status) in ('ok','done','completed','complete','succeeded','success')), 0)::text"
  /* 23-28 outreach volume + deliverability */
  + "||chr(31)||coalesce((select string_agg(to_char(day,'MM-DD')||'='||s::text, ',' order by day) from (select day::date as day, sum(sent) s from siddhi_send_daily, d where day::date >= d.t - " + (WINDOW_DAYS - 1) + " group by 1) x), '')"
  + "||chr(31)||coalesce((select coalesce(sum(sent),0) from siddhi_send_daily, d where day::date = d.t), 0)::text"
  + "||chr(31)||coalesce((select coalesce(sum(sent),0) from siddhi_send_daily), 0)::text"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(channel,''),'other') k, sum(sent) c from siddhi_send_daily group by 1 order by 2 desc limit 6) x), '')"
  + "||chr(31)||coalesce((select count(*) from siddhi_send_log where ok and created_at >= now() - interval '7 days'), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_send_log where not ok and created_at >= now() - interval '7 days'), 0)::text"
  /* 29-31 outreach work */
  + "||chr(31)||coalesce((select string_agg(to_char(day,'MM-DD')||'='||n::text, ',' order by day) from (select (created_at at time zone 'Asia/Kolkata')::date as day, count(*) n from siddhi_outreach, d where created_at >= d.t - " + (WINDOW_DAYS - 1) + " group by 1) x), '')"
  + "||chr(31)||coalesce((select count(*) from siddhi_outreach), 0)::text"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(status,''),'draft') k, count(*) c from siddhi_outreach group by 1 order by 2 desc limit 8) x), '')"
  /* 32-34 studio output */
  + "||chr(31)||coalesce((select string_agg(to_char(day,'MM-DD')||'='||n::text, ',' order by day) from (select (created_at at time zone 'Asia/Kolkata')::date as day, count(*) n from siddhi_content_jobs, d where created_at >= d.t - " + (WINDOW_DAYS - 1) + " group by 1) x), '')"
  + "||chr(31)||coalesce((select count(*) from siddhi_content_jobs), 0)::text"
  + "||chr(31)||coalesce((select string_agg(k||'='||c::text, chr(30)) from (select coalesce(nullif(status,''),'queued') k, count(*) c from siddhi_content_jobs group by 1 order by 2 desc limit 6) x), '')"
  + "||chr(31)||coalesce((select count(*) from siddhi_media_jobs where kind='image' and status='done'), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_media_jobs where kind='video' and status='done'), 0)::text"
  + "||chr(31)||coalesce((select string_agg(to_char(day,'MM-DD')||'='||n::text, ',' order by day) from (select (created_at at time zone 'Asia/Kolkata')::date as day, count(*) n from siddhi_media_jobs, d where created_at >= d.t - " + (WINDOW_DAYS - 1) + " group by 1) x), '')"
  /* 37-38 approvals */
  + "||chr(31)||coalesce((select count(*) from siddhi_staged_ops where status='staged'), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_staged_ops, d where status in ('approved','done','executed') and coalesce(approved_at, decided_at, created_at) >= d.t), 0)::text"
  /* 39-42 model usage (7d) */
  + "||chr(31)||coalesce((select count(*) from siddhi_usage_log where ok and created_at >= now() - interval '30 days'), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_usage_log where not ok and created_at >= now() - interval '30 days'), 0)::text"
  + "||chr(31)||coalesce((select sum(coalesce(tokens,0)) from siddhi_usage_log where created_at >= now() - interval '30 days'), 0)::text"
  + "||chr(31)||coalesce((select round(avg(nullif((meta->>'ms')::numeric,0)))::text from siddhi_usage_log where created_at >= now() - interval '30 days'), '')"
  /* 43 vitals */
  + "||chr(31)||coalesce((select string_agg(k||'='||v, chr(30)) from (select dimension k, round(value::numeric, 1)::text v from siddhi_bvsm_pulse where id in (select max(id) from siddhi_bvsm_pulse group by dimension)) x), '')"
  /* 44-50 workforce, offers, reports, audiences, replies */
  + "||chr(31)||coalesce((select count(*) from siddhi_employees where coalesce(active, true)), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_assignments where lower(coalesce(status,'')) in ('active','running','in_progress','open')), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_approved_offers where active), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_reports where coalesce(acked, false) is not true), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_reports where lower(severity) in ('high','critical') and created_at > now() - interval '7 days'), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_audiences), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_audience_members), 0)::text"
  /* replies / positives — the two funnel signals the owner actually reads */
  + "||chr(31)||coalesce((select count(*) from siddhi_outreach where lower(status) in ('replied','reply','positive','interested')), 0)::text"
  + "||chr(31)||coalesce((select count(*) from siddhi_outreach where lower(status) in ('positive','interested','call_booked','closed')), 0)::text";

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function pairs(raw, sep) {
  const out = [];
  String(raw || '').split(sep || ',').filter(Boolean).forEach((kv) => {
    const i = kv.lastIndexOf('=');
    if (i <= 0) return;
    out.push({ label: kv.slice(0, i).trim(), value: num(kv.slice(i + 1)) });
  });
  return out;
}

function seriesOf(raw) {
  return pairs(raw).map((p) => ({ day: p.label, value: p.value }));
}

function mapOf(raw) {
  const out = {};
  pairs(raw, '\x1e').forEach((p) => { out[p.label] = p.value; });
  return out;
}

function last7(series) {
  return series.slice(-7).reduce((sum, point) => sum + point.value, 0);
}

function prior7(series) {
  const window = series.slice(0, -7);
  return window.reduce((sum, point) => sum + point.value, 0);
}

/* Delta is "this week vs the previous week in the same window" — a day-over-day change on a
   two-point series reads as noise, so the weekly comparison is what the card shows. */
function delta(series) {
  const now = last7(series);
  const before = prior7(series);
  const abs = now - before;
  const pct = before === 0 ? (now === 0 ? 0 : 100) : Math.round((abs / before) * 100);
  return { abs, pct, dir: abs > 0 ? 'up' : abs < 0 ? 'down' : 'flat', now, before };
}

function card(input) {
  const series = input.series || [];
  const change = input.delta === false ? null : delta(series);
  const value = input.value !== undefined ? input.value : last7(series);
  const empty = value === 0 && (!series.length || series.every((point) => point.value === 0));
  return {
    key: input.key,
    label: input.label,
    value,
    display: input.display !== undefined ? input.display : value.toLocaleString('en-IN'),
    unit: input.unit || 'count',
    prefix: input.prefix || '',
    suffix: input.suffix || '',
    series,
    spark: series.map((point) => point.value),
    days: series.map((point) => point.day),
    delta: change,
    tone: input.tone || (empty ? 'muted' : 'live'),
    empty,
    footnote: input.footnote || (empty ? 'No rows in the live tables yet' : `Last 7 days · ${WINDOW_DAYS}-day window`),
    href: input.href || '',
    source: input.source || ''
  };
}

const inr = (n) => '₹' + num(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });

/* The send ledger arrives as four separate provider payloads with different vocabularies, and any one
   of them can be down while the others are fine. This flattens them once, and — critically — keeps
   "the ledger did not answer" distinguishable from "zero were sent": null means unknown, and the cards
   say so instead of printing a confident 0. */
function leLedger(le) {
  const out = {
    ok: false, unknown: 'lead-engine send ledger did not answer',
    email: { sent: null, failed: null, skipped: null, drafted: null, replies: null, today: null, cap: null, remaining: null, halted: null },
    whatsapp: { sent: null, today: null, replies: null, threads: null, unread: null, drafts: null, cap: null, remaining: null, series: [] }
  };
  if (!le || le.ok !== true) return out;
  out.ok = true;
  out.unknown = '';

  const status = {};
  (((le.emailStats || {}).by_status) || []).forEach((r) => {
    const k = String((r && r.status) || '').toLowerCase();
    if (k) status[k] = num(r.count);
  });
  if (Object.keys(status).length) {
    out.email.sent = status.sent || 0;
    out.email.failed = status.failed || 0;
    out.email.skipped = (status.skipped || 0) + (status.duplicate || 0) + (status.bademail || 0);
    out.email.drafted = (status.drafted || 0) + (status.review || 0);
  }
  const dayRow = (le.emailDay || {}).row || {};
  if (dayRow.day) {
    out.email.today = num(dayRow.sent);
    out.email.replies = num(dayRow.replies);
  }
  const cap = le.emailCap || {};
  if (typeof cap.cap === 'number') { out.email.cap = cap.cap; out.email.remaining = num(cap.remaining); out.email.halted = cap.halted === true; }

  const wa = le.wa || {};
  const hist = Array.isArray(wa.history) ? wa.history : [];
  if (hist.length || wa.today) {
    out.whatsapp.series = hist.map((h) => ({ day: String(h.day || '').slice(5).replace('-', '/'), value: num(h.wa_out) }));
    out.whatsapp.sent = hist.reduce((s, h) => s + num(h.wa_out), 0);
    out.whatsapp.replies = hist.reduce((s, h) => s + num(h.wa_reply), 0);
    const t = wa.today || {};
    out.whatsapp.today = num(t.wa_out);
    out.whatsapp.threads = num(t.threads);
    out.whatsapp.unread = num(t.unread);
    out.whatsapp.cap = typeof t.cap === 'number' ? t.cap : null;
    out.whatsapp.remaining = typeof t.remaining === 'number' ? t.remaining : null;
    out.whatsapp.drafts = num((wa.pending || {}).drafts);
  }
  return out;
}

function build(row, connectors, leRaw) {
  const le = leLedger(leRaw);
  const get = (key) => String(row[key] == null ? '' : row[key]);
  const crmSeries = seriesOf(get('crm_series'));
  const leadSeries = seriesOf(get('lead_series'));
  const runSeries = seriesOf(get('run_series'));
  const sendSeries = seriesOf(get('send_series'));
  const contentSeries = seriesOf(get('content_series'));
  const mediaSeries = seriesOf(get('media_series'));
  const sendOk = num(get('send_ok_week'));
  const sendFail = num(get('send_fail_week'));
  const usageOk = num(get('usage_ok'));
  const usageFail = num(get('usage_fail'));
  const runWeek = num(get('run_week'));
  const runWeekOk = num(get('run_week_ok'));
  const reach = num(get('crm_with_email')) + num(get('crm_with_phone'));
  const crmTotal = num(get('crm_total'));
  const live = connectors && connectors.ok ? (connectors.connected || []).length : 0;
  const dead = connectors && connectors.ok ? (connectors.attention || []).length : 0;
  const replyRate = num(get('send_total')) ? Math.round((num(get('reply_count')) / num(get('send_total'))) * 1000) / 10 : 0;
  /* The ledger-backed replacements for the three cards that used to read siddhi_send_daily /
     siddhi_outreach. Those tables stay empty on this box by design — lead-engine is the only writer of
     a real send — so these cards come from its stats routes and say "ledger unreachable" rather than 0. */
  const emailSent = le.email.sent, waSent = le.whatsapp.sent;
  const totalSent = (emailSent === null && waSent === null) ? null : (emailSent || 0) + (waSent || 0);
  const sentSeries = le.whatsapp.series;
  const emailRate = emailSent !== null && le.email.failed !== null && (emailSent + le.email.failed) > 0
    ? Math.round((emailSent / (emailSent + le.email.failed)) * 100) : null;
  const waRate = le.whatsapp.sent && le.whatsapp.replies !== null ? Math.round((le.whatsapp.replies / le.whatsapp.sent) * 1000) / 10 : null;

  const cards = [
    card({ key: 'crm_contacts', label: 'Leads in CRM', series: crmSeries, value: crmTotal,
      footnote: crmTotal ? `${num(get('crm_with_email'))} with email · ${num(get('crm_with_phone'))} with phone` : 'Import a Google Sheet to fill the CRM',
      href: 'leads', source: 'siddhi_crm_contacts' }),
    card({ key: 'leads_new_week', label: 'New leads this week', series: crmSeries.map((p) => p), value: last7(crmSeries),
      footnote: `${num(get('lead_today'))} captured today in the lead engine`, href: 'leads', source: 'siddhi_crm_contacts' }),
    card({ key: 'pipeline_value', label: 'Open pipeline value', value: num(get('deal_open_value')), display: inr(get('deal_open_value')),
      unit: 'currency', series: crmSeries.map((p) => ({ day: p.day, value: 0 })), delta: false,
      footnote: `${num(get('deal_open_count'))} open deal(s) · ${num(get('deal_won_count'))} won`, href: 'leads', source: 'siddhi_crm_deals' }),
    card({ key: 'won_value', label: 'Won revenue', value: num(get('deal_won_value')), display: inr(get('deal_won_value')),
      unit: 'currency', delta: false, footnote: `${num(get('deal_won_count'))} deal(s) closed won`, href: 'leads', source: 'siddhi_crm_deals' }),
    card({ key: 'outreach_sent', label: 'Outreach sent', series: sentSeries, value: totalSent === null ? 0 : totalSent,
      tone: totalSent === null ? 'warn' : 'live', delta: false,
      footnote: totalSent === null ? 'Send ledger unreachable — this is unknown, not zero'
        : `${num(emailSent)} email · ${num(waSent)} WhatsApp · sparkline is WhatsApp sends per day`,
      href: 'email', source: 'lead-engine /leads/stats + /whatsapp/analytics' }),
    card({ key: 'deliverability', label: 'Email delivered (ledger)', value: emailRate === null ? 0 : emailRate,
      unit: 'percent', suffix: '%', delta: false, tone: emailRate === null ? 'warn' : (emailRate >= 75 ? 'live' : 'warn'),
      series: sentSeries.map((p) => ({ day: p.day, value: 0 })),
      footnote: emailRate === null ? 'Send ledger unreachable — this is unknown, not zero'
        : `${num(emailSent)} sent · ${num(le.email.failed)} failed · ${num(le.email.skipped)} held back by your rules`,
      href: 'email', source: 'lead-engine /leads/stats' }),
    card({ key: 'reply_rate', label: 'Reply rate (WhatsApp)', value: waRate === null ? replyRate : waRate, unit: 'percent', suffix: '%', delta: false,
      tone: waRate === null ? (replyRate ? 'live' : 'warn') : 'live',
      series: sentSeries, footnote: waRate === null
        ? (replyRate ? `${num(get('reply_count'))} replies in the CRM outreach log` : 'Send ledger unreachable — this is unknown, not zero')
        : `${num(le.whatsapp.replies)} replies against ${num(le.whatsapp.sent)} sends · ${num(le.whatsapp.unread)} chats unread now · ${num(le.whatsapp.drafts)} drafts waiting` }),
    card({ key: 'runs_today', label: 'Agent runs today', series: runSeries, value: num(get('run_today')),
      footnote: runWeek ? `${Math.round((runWeekOk / runWeek) * 100)}% of the last 7 days succeeded` : 'No runs in the last 7 days',
      href: 'operations', source: 'siddhi_runs' }),
    card({ key: 'approvals', label: 'Waiting for your tap', value: num(get('staged_pending')), delta: false, series: contentSeries,
      footnote: `${num(get('staged_exec_today'))} executed today after approval`, href: 'approvals', source: 'siddhi_staged_ops' }),
    card({ key: 'studio_packs', label: 'Post packs built', series: contentSeries, value: num(get('content_total')),
      footnote: `${num(get('image_done'))} images · ${num(get('video_done'))} reels generated`, href: 'studio', source: 'siddhi_content_jobs' }),
    card({ key: 'media', label: 'Creative assets', series: mediaSeries, value: num(get('image_done')) + num(get('video_done')),
      footnote: 'Finished renders stored on the VPS', href: 'studio', source: 'siddhi_media_jobs' }),
    card({ key: 'connectors', label: 'Connectors live', value: live, delta: false, series: crmSeries.map((p) => ({ day: p.day, value: 0 })),
      tone: dead ? 'warn' : live ? 'live' : 'muted',
      footnote: dead ? `${dead} authorisation(s) need a re-tap` : 'Every authorised connector answers live', href: 'connectors', source: 'siddhi_connect' }),
    card({ key: 'model_ok', label: 'Model success rate (30d)', value: usageOk + usageFail ? Math.round((usageOk / (usageOk + usageFail)) * 100) : 0,
      unit: 'percent', suffix: '%', delta: false, series: runSeries.map((p) => ({ day: p.day, value: 0 })),
      footnote: `${num(get('usage_tokens')).toLocaleString('en-IN')} tokens${get('usage_ms') ? ` · ~${get('usage_ms')} ms/call` : ''}`,
      href: 'operations', source: 'siddhi_usage_log' }),
    card({ key: 'workforce', label: 'Agents on staff', value: num(get('employees_active')), delta: false,
      series: runSeries.map((p) => ({ day: p.day, value: 0 })), footnote: `${num(get('assignments_active'))} active assignment(s)`,
      href: 'operations', source: 'siddhi_employees' }),
    card({ key: 'offers', label: 'Approved offers live', value: num(get('offers_active')), delta: false, series: contentSeries,
      footnote: `${num(get('audience_count'))} audiences · ${num(get('audience_members')).toLocaleString('en-IN')} members`,
      href: 'studio', source: 'siddhi_approved_offers' }),
    card({ key: 'reports_open', label: 'Reports to acknowledge', value: num(get('reports_open')), delta: false,
      series: runSeries.map((p) => ({ day: p.day, value: 0 })), tone: num(get('reports_hot')) ? 'warn' : 'live',
      footnote: `${num(get('reports_hot'))} high-severity this week`, href: 'operations', source: 'siddhi_reports' }),
    card({ key: 'reachability', label: 'Contactable leads', value: reach, delta: false, series: crmSeries,
      footnote: crmTotal ? `${Math.round((reach / crmTotal) * 100)}% of ${crmTotal} have an email or phone` : 'No CRM rows to reach yet',
      href: 'leads', source: 'siddhi_crm_contacts' })
  ];

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    windowDays: WINDOW_DAYS,
    cards,
    ledger: le,
    breakdowns: {
      stage: pairsOf(get('crm_stage_map')),
      source: pairsOf(get('crm_source_map')),
      dealStage: pairsOf(get('deal_pipeline_map')),
      tapStatus: pairsOf(get('lead_tap_map')),
      city: pairsOf(get('lead_city_map')),
      runsToday: pairsOf(get('run_today_map')),
      sendChannel: pairsOf(get('send_channel_map')),
      outreach: pairsOf(get('outreach_map')),
      /* per-platform outreach usage for the dashboard and the home screen: the numbers a channel chart
         needs come from the send ledger, not from the CRM tables this box never writes to */
      platforms: [
        { label: 'Email', sent: le.email.sent, today: le.email.today, cap: le.email.cap, remaining: le.email.remaining, halted: le.email.halted },
        { label: 'WhatsApp', sent: le.whatsapp.sent, today: le.whatsapp.today, cap: le.whatsapp.cap, remaining: le.whatsapp.remaining, unread: le.whatsapp.unread, threads: le.whatsapp.threads }
      ],
      contentJobs: pairsOf(get('content_map')),
      vitals: pairsOf(get('bvsm_map'))
    },
    connectors: connectors && connectors.ok
      ? { live, needsRetap: dead, attention: (connectors.attention || []).map((a) => ({ key: a.key, status: a.status })), providers: undefined }
      : { live: 0, needsRetap: 0, attention: [], error: 'connector state unavailable' }
  };
}

function pairsOf(raw) {
  return pairs(raw, '\x1e');
}

function createAnalytics(deps) {
  const { q, json, connect } = deps;
  let cache = { at: 0, value: null };
  let inflight = null;

  /* Serve-stale-while-revalidate. The dashboard and the chat fast lane both read through here, and a
     visitor must never wait on Composio to learn how many leads landed today: a warm snapshot answers
     instantly and the refresh happens behind it. `refresh` is exposed so a connect/disconnect tap can
     drop the snapshot the moment the owner changes a connector. */
  function compute() {
    if (inflight) return inflight;
    inflight = (async () => {
      let state = { ok: false };
      /* The SQL aggregate and the lead-engine ledger are independent hops, so they run together: a slow
         or dead lead-engine costs the outreach cards their note, not thirty seconds of dashboard. */
      const [, raw, le] = await Promise.all([
        (async () => { try { state = await connect.state(q); } catch { /* connector card degrades to zero with a note */ } })(),
        q(SQL.replace(/\s+/g, ' ').trim()),
        leSnapshot().catch(() => ({ ok: false }))
      ]);
      const fields = String(raw || '').split('\x1f');
      if (fields.length !== ROW_KEYS.length) {
        throw new Error('analytics read returned ' + fields.length + ' of ' + ROW_KEYS.length + ' fields');
      }
      const row = {};
      ROW_KEYS.forEach((key, i) => { row[key] = fields[i]; });
      const out = build(row, state, le);
      cache = { at: Date.now(), value: out };
      return out;
    })().finally(() => { inflight = null; });
    return inflight;
  }

  async function read() {
    if (cache.value && Date.now() - cache.at < TTL_MS) return cache.value;
    if (cache.value) { compute().catch(() => {}); return cache.value; }
    return compute();
  }

  function refresh() {
    cache = { at: 0, value: null };
    return compute().catch(() => cache.value || { ok: false, error: 'analytics snapshot unavailable', cards: [] });
  }

  /* The chat fast lane needs a spoken-shaped digest, not a card array. Same cache, no second read. */
  /* The box itself keeps the snapshot warm so no visitor pays for a cold Composio round-trip. */
  let warm = null;
  function warmer(on) {
    if (on && !warm) {
      warm = setInterval(() => { compute().catch(() => {}); }, 20000);
      if (warm.unref) warm.unref();
    }
    if (!on && warm) { clearInterval(warm); warm = null; }
  }

  async function digest() {
    const data = await read();
    const pick = (key) => data.cards.find((c) => c.key === key) || null;
    const line = (c) => (c ? `${c.label}: ${c.display}${c.suffix || ''}` : null);
    const wanted = ['crm_contacts', 'leads_new_week', 'pipeline_value', 'won_value', 'outreach_sent', 'deliverability', 'reply_rate', 'runs_today', 'approvals', 'connectors', 'offers'];
    const lines = wanted.map((k) => line(pick(k))).filter(Boolean);
    return {
      ok: true,
      generatedAt: data.generatedAt,
      summary: lines.join(' · '),
      cards: data.cards,
      connectors: data.connectors,
      breakdowns: data.breakdowns,
      /* the chat fast lane answers "how many did we send today" straight from this — the card footnotes
         are prose, and the agent needs the per-platform counts to be able to say "89 left on WhatsApp" */
      ledger: data.ledger
    };
  }

  async function handleGet(u, url, req, res) {
    if (u !== '/api/analytics/summary') return false;
    try {
      const forced = /[?&]refresh=1(&|$)/.test(String(url || ''));
      return json(res, 200, forced ? await refresh() : await read());
    } catch (e) {
      return json(res, 200, { ok: false, error: String((e && e.message) || e).slice(0, 240), cards: [] });
    }
  }

  return { handleGet, read, digest, refresh, warmer };
}

module.exports = createAnalytics;
module.exports.ROW_KEYS = ROW_KEYS;
module.exports.SQL = SQL;
