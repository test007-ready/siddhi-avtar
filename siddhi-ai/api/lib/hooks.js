'use strict';
/* Provider push events, kept durably, and acted on the moment they land.
 *
 * Three jobs, in this order of importance:
 *
 * 1. Answer fast. The gateway requires a 2xx inside five seconds and dead-letters the event otherwise,
 *    so verification, one insert and a 200 happen inline; everything else runs after the response.
 * 2. Never lose an event to a retry. Deliveries are at-least-once, so the envelope id is the primary
 *    key and a duplicate is acknowledged rather than re-processed.
 * 3. Grab what expires. Meta holds inbound media for a few days and then deletes it permanently, so a
 *    photo that arrives at 2am is fetched into the local file store while the webhook is still warm.
 *
 * The receiver is the only unauthenticated route in this organ, and it is unauthenticated by signature:
 * a request without a valid HMAC over its exact bytes is dropped before the body is parsed.
 */
const crypto = require('crypto');

const EVENT_TABLE = 'siddhi_provider_events';
const DAY_TABLE = 'siddhi_provider_event_days';
const MAX_BODY_BYTES = 512 * 1024;
const RETENTION_DAYS = 30;
const NUDGE_COALESCE_MS = 1500;
const MEDIA_CACHE_MAX = 6 * 1024 * 1024;

let q = null;
let qBig = null;
let qq = (s) => String(s == null ? '' : s).replace(/'/g, "''");
let zernio = null;
let wachat = null;
let schemaDone = false;
let lastNudge = 0;
let lastPrune = 0;

function init(deps) {
  q = deps.q || null;
  qBig = deps.qStdin || deps.q || null;
  if (deps.qq) qq = deps.qq;
  zernio = deps.zernio || null;
  wachat = deps.wachat || null;
  void ensureSchema();
  return module.exports;
}

function cut(v, n) { return String(v == null ? '' : v).slice(0, n); }
function lit(v) {
  return "convert_from(decode('" + Buffer.from(String(v == null ? '' : v), 'utf8').toString('base64') + "','base64'),'UTF8')";
}
function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
function hexId(s, n) { return crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, n || 24); }

async function ensureSchema() {
  if (!q || schemaDone) return { ok: schemaDone };
  try {
    await q(`create table if not exists ${EVENT_TABLE}(
      id text primary key, event text not null, platform text, account_id text, profile_id text,
      conversation_id text, message_id text, subject text, is_test boolean default false,
      payload jsonb, received_at timestamptz default now(),
      handled text, handle_detail text, handled_at timestamptz)`);
    await q(`create index if not exists provider_events_time_idx on ${EVENT_TABLE}(received_at desc)`);
    await q(`create index if not exists provider_events_event_idx on ${EVENT_TABLE}(event, received_at desc)`);
    await q(`create index if not exists provider_events_account_idx on ${EVENT_TABLE}(account_id, received_at desc)`);
    /* Pruning the raw rows must not erase history: the daily rollup keeps "how many templates were
       approved in November" answerable after the payloads are gone. */
    await q(`create table if not exists ${DAY_TABLE}(
      day date not null, event text not null, count bigint not null default 0,
      last_at timestamptz, primary key(day, event))`);
    schemaDone = true;
    return { ok: true };
  } catch (e) { return { ok: false, error: cut(e && e.message || e, 200) }; }
}

function secret() {
  return String(process.env.ZERNIO_WEBHOOK_SECRET || '').trim();
}

function verify(rawBody, headers) {
  const key = secret();
  if (!key) return { ok: false, status: 503, error: 'The realtime channel is not configured on this server.' };
  const h = headers || {};
  const given = cut(h['x-zernio-signature'] || h['x-late-signature'] || '', 256).toLowerCase();
  if (!given) return { ok: false, status: 401, error: 'No signature on the request.' };
  const mac = crypto.createHmac('sha256', key).update(rawBody).digest('hex');
  const a = Buffer.from(mac, 'utf8');
  const b = Buffer.from(given.replace(/^sha256=/, ''), 'utf8');
  /* Constant time, and only when the lengths can match — a short signature is wrong, not slow. */
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, status: 401, error: 'Signature mismatch.' };
  return { ok: true };
}

/* Each family names its ids somewhere different: the number events carry no account id at all, the inbox
   events nest it under account, IG comment events put it under account too. One resolver, so the ledger
   is queryable by account without a per-event branch at every read. */
function subjectOf(event, p) {
  const m = obj(p.message); const c = obj(p.conversation); const a = obj(p.account);
  const t = obj(p.template); const n = obj(p.number); const r = obj(p.reaction);
  const cm = obj(p.comment); const po = obj(p.post);
  const account = a.accountId || a.id || p.accountId || m.accountId || n.profileId || '';
  const platform = a.platform || m.platform || p.platform
    || (String(event).startsWith('whatsapp.') ? 'whatsapp' : String(event).startsWith('instagram.') ? 'instagram' : '');
  const subject = t.name || n.phoneNumber || cm.id || po.id || r.messageId || c.title || m.text || '';
  return {
    platform: cut(platform, 40),
    account_id: cut(account, 96),
    profile_id: cut(a.profileId || n.profileId || p.profileId || '', 96),
    conversation_id: cut(c.id || m.conversationId || p.conversationId || '', 96),
    message_id: cut(m.id || r.messageId || p.messageId || '', 96),
    subject: cut(subject, 180),
  };
}

const CHAT_EVENTS = /^(message\.|conversation\.|reaction\.)/;
const IS_TEST = (p) => p.test === true || String(obj(p).event || '').startsWith('webhook.test');

async function record(envelope, ids, isTest) {
  const sql = `insert into ${EVENT_TABLE}(id, event, platform, account_id, profile_id, conversation_id,
      message_id, subject, is_test, payload, received_at)
    values ('${qq(envelope.id)}', ${lit(envelope.event)}, ${lit(ids.platform)}, ${lit(ids.account_id)},
      ${lit(ids.profile_id)}, ${lit(ids.conversation_id)}, ${lit(ids.message_id)}, ${lit(ids.subject)},
      ${isTest ? 'true' : 'false'}, ${lit(JSON.stringify(envelope))}, ${tsExpr(envelope.timestamp)})
    on conflict (id) do nothing`;
  /* Testing whether the insert produced output used to report every redelivery as new: a statement that
     wrote nothing was not distinguishable that way, so the ledger stayed unique while the handler ran
     twice and the API told the provider the event had not been seen. A data-modifying CTE answers with
     exactly one labelled row, so the verdict comes from the row count and not from the shape of stdout. */
  const asked = `with inserted as (${sql} returning 1)
    select case when exists (select 1 from inserted) then 'new' else 'duplicate' end`;
  const firstLine = (r) => String(r || '').split('\n')[0].trim();
  try {
    const state = firstLine(await q(asked));
    /* Anything unexpected is treated as new: a lost duplicate flag costs one extra dispatch, while treating a
       real first delivery as a repeat would drop the event for good. */
    return state === 'duplicate' ? 'duplicate' : 'new';
  } catch (e) {
    /* A jsonb rejection must not become a dead-letter storm on the provider side: the row is retried
       once with the payload stripped, so the event is still accounted for. */
    try {
      const retry = `with inserted as (${sql.replace(lit(JSON.stringify(envelope)), "'{}'::jsonb")} returning 1)
        select case when exists (select 1 from inserted) then 'new' else 'duplicate' end`;
      return firstLine(await q(retry)) === 'duplicate' ? 'duplicate' : 'new';
    } catch { return 'error:' + cut(e && e.message || e, 160); }
  }
}
function tsExpr(iso) {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? "to_timestamp(" + (t / 1000).toFixed(3) + ")" : "now()";
}

async function bumpDay(event, at) {
  if (!q) return;
  const t = Date.parse(at || '') || Date.now();
  const day = new Date(t).toISOString().slice(0, 10);
  try {
    await q(`insert into ${DAY_TABLE}(day, event, count, last_at) values ('${qq(day)}', ${lit(event)}, 1, now())
      on conflict (day, event) do update set count = ${DAY_TABLE}.count + 1, last_at = now()`);
  } catch {}
}

async function mark(id, handled, detail) {
  if (!q) return;
  try {
    await q(`update ${EVENT_TABLE} set handled = ${lit(handled)}, handle_detail = ${lit(cut(detail, 900))},
      handled_at = now() where id = '${qq(id)}'`);
  } catch {}
}

/* Meta's media store is temporary and the message row this file belongs to may not be mirrored yet, so
   the bytes go into the same store the chat organ already serves attachments from. */
async function cacheAttachment(att, messageId) {
  const url = cut(att && (att.url || att.link) || '', 600);
  if (!url || !zernio || !zernio.media) return { ok: false, error: 'no media url' };
  const r = await zernio.media(url, MEDIA_CACHE_MAX);
  if (!r || !r.ok) return { ok: false, gone: r && r.status === 400, status: r && r.status, error: cut(r && r.error || 'fetch failed', 160) };
  const mime = cut(r.mime || att.mimeType || 'application/octet-stream', 120);
  const name = cut(att.filename || (mime.split('/')[1] || 'attachment'), 160);
  const id = hexId(url, 24);
  if (!qBig) return { ok: true, id, stored: false };
  await qBig(`insert into siddhi_wa_files(id, name, mime, kind, bytes, b64, created_at, last_used_at)
    values ('${qq(id)}', ${lit(name)}, ${lit(mime)}, ${lit(kindOf(mime, name))}, ${r.buf.length},
      '${r.buf.toString('base64')}', now(), now())
    on conflict (id) do update set last_used_at = now()`).catch(() => {});
  if (messageId) {
    await q(`update siddhi_wa_messages set media = coalesce(media,'{}'::jsonb) || jsonb_build_object('local_file_id', '${qq(id)}')
      where id = '${qq(messageId)}'`).catch(() => {});
  }
  return { ok: true, id, bytes: r.buf.length, mime };
}
function kindOf(mime, name) {
  const m = String(mime || '').toLowerCase();
  const ext = String(name || '').toLowerCase().split('.').pop();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  return 'file';
}

function nudge(reason) {
  const now = Date.now();
  if (!wachat || now - lastNudge < NUDGE_COALESCE_MS) return false;
  lastNudge = now;
  Promise.resolve().then(() => wachat.syncTick({})).catch(() => {});
  void reason;
  return true;
}

/* The reactions and mirror paths are the only writes dispatch performs; every branch is wrapped so a
   bad payload marks the event as unhandled instead of killing the queue. */
async function dispatch(envelope) {
  const event = String(envelope.event || '');
  const p = obj(envelope);
  try {
    if (event === 'message.received') {
      const atts = Array.isArray(obj(p.message).attachments) ? p.message.attachments : [];
      const out = [];
      for (const a of atts.slice(0, 4)) out.push(await cacheAttachment(a, obj(p.message).id));
      const saved = out.filter((x) => x && x.ok).length;
      nudge(event);
      return { handled: saved ? 'synced+media' : 'synced', detail: saved ? saved + ' file(s) cached' : 'no media' };
    }
    if (CHAT_EVENTS.test(event)) {
      nudge(event);
      return { handled: 'synced', detail: event };
    }
    if (/^whatsapp\.(template|account|number|contact)\./.test(event) || event === 'account.connected'
      || event === 'account.disconnected') {
      /* The provider's own verdict on a template, a display name, a number or a restriction is the one
         thing an owner cannot derive from any other source, so it is published as state, not just logged. */
      const facts = { event, at: new Date().toISOString() };
      for (const k of ['template', 'name', 'quality', 'status', 'alert', 'number', 'account', 'reason']) {
        if (p[k] && typeof p[k] === 'object') facts[k] = p[k];
        else if (typeof p[k] === 'string') facts[k] = cut(p[k], 300);
      }
      if (wachat && wachat.setFlag) {
        const thread = obj(p.conversation).id || obj(p.message).conversationId || '';
        await Promise.resolve(wachat.setFlag('wa.provider.' + event.replace(/[^a-z0-9.]+/gi, '_'), facts)).catch(() => {});
        if (wachat.note) Promise.resolve(wachat.note('provider:' + event, cut(thread, 96), JSON.stringify(facts).slice(0, 900))).catch(() => {});
      }
      return { handled: 'status', detail: cut(JSON.stringify(facts), 800) };
    }
    nudge(event);
    return { handled: 'logged', detail: '' };
  } catch (e) {
    return { handled: 'failed', detail: cut(e && e.message || e, 400) };
  }
}

/* Returns the HTTP answer the route should send. Nothing in here throws: a malformed delivery is
   acknowledged as 400 so the provider stops retrying garbage, but a database fault is a 503 so the
   event is retried instead of lost. */
async function ingest(rawBody, headers) {
  if (!Buffer.isBuffer(rawBody)) rawBody = Buffer.from(String(rawBody || ''), 'utf8');
  if (!rawBody.length) return { status: 400, body: { ok: false, error: 'Empty delivery.' } };
  if (rawBody.length > MAX_BODY_BYTES) return { status: 413, body: { ok: false, error: 'Delivery too large.' } };
  const v = verify(rawBody, headers);
  if (!v.ok) return { status: v.status, body: { ok: false, error: v.error } };
  let envelope;
  try { envelope = JSON.parse(rawBody.toString('utf8')); } catch { return { status: 400, body: { ok: false, error: 'Delivery is not JSON.' } }; }
  if (!obj(envelope).id || !obj(envelope).event) return { status: 400, body: { ok: false, error: 'Delivery has no event id.' } };
  const ids = subjectOf(String(envelope.event), envelope);
  const isTest = IS_TEST(envelope) || headers['x-zernio-test'] === 'true';
  if (!q) return { status: 503, body: { ok: false, error: 'Ledger unavailable.' } };
  const state = await record(envelope, ids, isTest);
  if (String(state).startsWith('error:')) return { status: 503, body: { ok: false, error: 'Ledger write failed.' } };
  void bumpDay(String(envelope.event), envelope.timestamp);
  if (state !== 'duplicate') {
    setImmediate(() => {
      dispatch(envelope).then((r) => mark(envelope.id, r.handled, r.detail)).catch(() => {});
    });
  }
  maybePrune();
  return { status: 200, body: { ok: true, id: String(envelope.id).slice(0, 96), duplicate: state === 'duplicate' } };
}

function maybePrune() {
  const now = Date.now();
  if (now - lastPrune < 6 * 60 * 60 * 1000 || !q) return;
  lastPrune = now;
  q(`delete from ${EVENT_TABLE} where received_at < now() - interval '${RETENTION_DAYS} days'`)
    .catch(() => {});
}

async function recent(opts) {
  if (!q) return { ok: false, error: 'the ledger is not reachable' };
  const o = opts || {};
  const limit = Math.max(1, Math.min(200, Number(o.limit) || 40));
  const where = [];
  if (o.event) where.push("event = " + lit(String(o.event).slice(0, 80)));
  if (o.account) where.push("account_id = " + lit(String(o.account).slice(0, 96)));
  if (o.since) where.push("received_at > " + tsExpr(o.since));
  try {
    const out = await q(`select json_agg(r)::text from (
      select json_build_object('id',id,'event',event,'platform',platform,'accountId',account_id,
        'conversationId',conversation_id,'messageId',message_id,'subject',subject,'isTest',is_test,
        'receivedAt',to_char(received_at at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
        'handled',handled,'detail',handle_detail) as r
      from ${EVENT_TABLE} ${where.length ? 'where ' + where.join(' and ') : ''}
      order by received_at desc limit ${limit}) x`);
    let rows = [];
    try { rows = JSON.parse(String(out || '').trim() || '[]') || []; } catch { rows = []; }
    return { ok: true, events: rows.filter(Boolean) };
  } catch (e) { return { ok: false, error: cut(e && e.message || e, 200) }; }
}

async function stats(opts) {
  if (!q) return { ok: false, error: 'the ledger is not reachable' };
  const days = Math.max(1, Math.min(90, Number((opts || {}).days) || 14));
  try {
    const roll = await q(`select json_agg(json_build_object('day',to_char(day,'YYYY-MM-DD'),'event',event,'count',count))::text
      from ${DAY_TABLE} where day >= (current_date - ${days - 1})::date`);
    const edge = await q(`select coalesce(to_char(max(received_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'')
      || '|' || coalesce(to_char(min(received_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'')
      || '|' || count(*)::text from ${EVENT_TABLE}`);
    const cells = String(edge || '').split('|');
    const byEvent = await q(`select json_object_agg(event, c)::text from (select event, count(*) c from ${EVENT_TABLE}
      where received_at > now() - interval '${days} days' group by event) y`);
    let byEventMap = {};
    try { byEventMap = JSON.parse(String(byEvent || '').trim() || '{}') || {}; } catch {}
    let daily = [];
    try { daily = JSON.parse(String(roll || '').trim() || '[]') || []; } catch {}
    return {
      ok: true,
      days,
      firstEvent: cells[1] || '',
      lastEvent: cells[0] || '',
      stored: Number(cells[2]) || 0,
      byEvent: byEventMap,
      daily: daily.filter(Boolean),
      configured: !!secret(),
      source: 'ledger',
    };
  } catch (e) { return { ok: false, error: cut(e && e.message || e, 200) }; }
}

/* What the gateway itself believes about this endpoint: subscriptions, their failure counts, and the
   delivery log with status codes. Read through the same key every other gateway call uses. */
async function health() {
  if (!zernio || !zernio.send) return { ok: false, error: 'the gateway is not switched on for this workspace' };
  const [subs, logs] = await Promise.all([
    zernio.send('/v1/webhooks/settings', { method: 'GET', timeoutMs: 15_000 }),
    zernio.send('/v1/webhooks/logs?limit=25', { method: 'GET', timeoutMs: 15_000 }),
  ]);
  const s = obj(subs.json);
  const list = Array.isArray(s.webhooks) ? s.webhooks : Array.isArray(s.data) ? s.data : s.webhook ? [s.webhook] : [];
  const l = obj(logs.json);
  const logRows = Array.isArray(l.logs) ? l.logs : Array.isArray(l.data) ? l.data : [];
  return {
    ok: !!subs.ok,
    error: subs.ok ? '' : cut(subs.error || 'the gateway did not answer', 200),
    endpoints: list.map((w) => ({
      id: w._id || w.id || '', name: w.name || '', url: w.url || '', events: w.events || [],
      active: w.isActive !== false, failures: Number(w.failureCount) || 0, updated: w.updatedAt || w.createdAt || '',
    })),
    deliveries: logRows.slice(0, 25).map((x) => ({
      id: x._id || x.id || '', eventId: x.eventId || '', event: x.event || '', status: x.status || '',
      code: Number(x.statusCode) || 0, at: x.createdAt || x.sentAt || '', url: x.url || '', test: x.test === true,
    })),
    receiver: { configured: !!secret(), path: '/api/hooks/zernio', retention_days: RETENTION_DAYS },
  };
}

/* Binding is an owner action: it changes what the provider pushes to this workspace. The url defaults to
   the public origin so the owner never has to know where the receiver lives. */
async function bind(input) {
  if (!zernio || !zernio.send) return { ok: false, error: 'the gateway is not switched on for this workspace' };
  const o = input || {};
  const origin = String(process.env.SIDDHI_PUBLIC_ORIGIN || '').replace(/\/+$/, '');
  const url = String(o.url || (origin ? origin + '/api/hooks/zernio' : '')).trim();
  if (!/^https:\/\/[a-z0-9.-]+(\/|$)/i.test(url)) return { ok: false, error: 'A https:// delivery address is required.' };
  const key = secret();
  if (!key) return { ok: false, error: 'Set ZERNIO_WEBHOOK_SECRET on the API container before binding: it is the HMAC key both sides sign with.' };
  const body = {
    name: cut(String(o.name || 'SIDDHI Business OS'), 80),
    url,
    secret: key,
    events: Array.isArray(o.events) && o.events.length
      ? o.events.map((e) => cut(String(e), 80)).filter((e) => /^[a-z0-9_.-]+$/i.test(e)).slice(0, 60)
      : DEFAULT_EVENTS,
    isActive: true,
  };
  if (o.webhookId) body.webhookId = cut(String(o.webhookId), 96);
  const r = await zernio.send('/v1/webhooks/settings', { method: body.webhookId ? 'PUT' : 'POST', body, timeoutMs: 25_000 });
  if (!r.ok) return { ok: false, status: r.status, error: cut(r.error || 'the gateway refused the subscription', 240), detail: r.json };
  const w = obj(r.json).webhook || r.json;
  if (w && w._id && wachat && wachat.setFlag) {
    await Promise.resolve(wachat.setFlag('wa.webhook', { id: w._id, url, at: new Date().toISOString() })).catch(() => {});
  }
  return { ok: true, endpoint: { id: (w && (w._id || w.id)) || '', url: (w && w.url) || url, events: (w && w.events) || body.events, active: !w || w.isActive !== false } };
}

async function unbind(webhookId) {
  if (!zernio || !zernio.send) return { ok: false, error: 'the gateway is not switched on for this workspace' };
  const id = cut(String(webhookId || ''), 96);
  if (!/^[a-z0-9_-]+$/i.test(id)) return { ok: false, error: 'A webhook id is required.' };
  const r = await zernio.send('/v1/webhooks/settings', { method: 'DELETE', body: { webhookId: id }, timeoutMs: 25_000 });
  return r.ok ? { ok: true } : { ok: false, status: r.status, error: cut(r.error || 'the gateway refused', 240) };
}

async function testFire(webhookId) {
  if (!zernio || !zernio.send) return { ok: false, error: 'the gateway is not switched on for this workspace' };
  const body = { webhookId: cut(String(webhookId || ''), 96) };
  if (!body.webhookId) return { ok: false, error: 'A webhook id is required.' };
  const r = await zernio.send('/v1/webhooks/test', { method: 'POST', body, timeoutMs: 25_000 });
  return r.ok ? { ok: true, detail: r.json } : { ok: false, status: r.status, error: cut(r.error || 'the test was refused', 240) };
}

async function redeliver(eventId, webhookId) {
  if (!zernio || !zernio.send) return { ok: false, error: 'the gateway is not switched on for this workspace' };
  const id = cut(String(eventId || ''), 96);
  if (!id) return { ok: false, error: 'An event id is required.' };
  const r = await zernio.send('/v1/webhooks/logs/redeliver', {
    method: 'POST', body: { eventId: id, ...(webhookId ? { webhookId: cut(String(webhookId), 96) } : {}) }, timeoutMs: 25_000,
  });
  return r.ok ? { ok: true } : { ok: false, status: r.status, error: cut(r.error || 'redelivery was refused', 240) };
}

/* Re-running the local handler is not the same as asking the provider to resend: redeliver re-pushes the
   delivery, replay re-uses the copy already in the ledger. Replay is what to press when the handler failed
   (media cache down, thread not yet synced) but the event itself arrived safely. */
async function replay(eventId) {
  if (!q) return { ok: false, error: 'the ledger is not reachable' };
  const id = cut(String(eventId || ''), 96);
  if (!/^[a-z0-9_-]+$/i.test(id)) return { ok: false, error: 'An event id is required.' };
  let row;
  try { row = await q(`select json_build_object('event',event,'payload',payload)::text from ${EVENT_TABLE} where id='${qq(id)}'`); } catch (e) {
    return { ok: false, error: cut(e && e.message || e, 160) };
  }
  let found;
  try { found = JSON.parse(String(row || '').trim()); } catch { found = null; }
  if (!found || !found.event) return { ok: false, error: 'That event is not in the ledger.' };
  const envelope = Object.assign({ id, event: found.event }, found.payload && typeof found.payload === 'object' ? found.payload : {});
  const r = await dispatch(envelope);
  await mark(id, r.handled, 'replayed: ' + cut(r.detail, 180));
  return { ok: r.handled !== 'failed', event: found.event, handled: r.handled, detail: cut(r.detail, 240) };
}

const DEFAULT_EVENTS = [
  'account.connected', 'account.disconnected',
  'message.received', 'message.delivered', 'message.read', 'message.failed',
  'conversation.started', 'reaction.received',
  'whatsapp.template.status_updated', 'whatsapp.template.category_updated',
  'whatsapp.account.name_status_updated', 'whatsapp.account.quality_updated',
  'whatsapp.account.status_updated', 'whatsapp.account.alert_received',
  'whatsapp.number.activated', 'whatsapp.number.declined', 'whatsapp.number.action_required',
  'whatsapp.number.verification_required', 'whatsapp.number.suspended', 'whatsapp.number.reactivated',
  'whatsapp.number.released', 'whatsapp.contact.identity_changed',
];

module.exports = { init, ingest, recent, stats, health, bind, unbind, testFire, redeliver, replay, ensureSchema, DEFAULT_EVENTS, subjectOf, EVENT_TABLE };
