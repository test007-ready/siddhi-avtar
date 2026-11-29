/* SIDDHI Business OS — the WhatsApp organ (WAHA, through lead-engine).
   lead-engine owns the WAHA session, the caps, the opt-out/suppression list and the takeover worker,
   so this module never touches WAHA directly: one transport, one set of gates, one place where a
   number can actually be messaged. Every read here is live; a dead upstream answers as an error,
   never as a confident zero. Every write is an owner tap (the caller checks canApprove first) and
   outbound text/media still passes lead-engine's own guard stack. */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LE_BASE = (process.env.LEAD_ENGINE_URL || 'http://lead-engine-api:3010').replace(/\/$/, '');
const LE_TOKEN_FILE = process.env.LE_API_TOKEN_FILE || '/run/secrets/le-api-token';
const UP_DIR = process.env.SIDDHI_UPLOAD_TMP || '/tmp/siddhi-uploads';
const STATE_TTL_MS = 6_000;
const CHUNK_BYTES = 36_000;          // → ~48 KB of base64, inside the 60 KB edge / 64 KB broker ceilings
const FILE_MAX = 20 * 1024 * 1024;

let q = null;                         // siddhi-api psql helper (SQL text in), used only for the heal audit trail
let qq = (s) => String(s == null ? '' : s).replace(/'/g, "''");
function init(deps) { q = (deps && deps.q) || null; if (deps && deps.qq) qq = deps.qq; return module.exports; }

function leToken() { try { return fs.readFileSync(LE_TOKEN_FILE, 'utf8').trim(); } catch { return ''; } }

async function le(method, p, body, timeoutMs) {
  const token = leToken();
  if (!token) return { ok: false, error: 'WhatsApp control is not configured on this host (token file missing).', status: 503 };
  try {
    const res = await fetch(LE_BASE + p, {
      method,
      headers: Object.assign({ 'x-le-token': token }, body ? { 'content-type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs || 20_000),
    });
    const payload = await res.json().catch(() => ({ error: 'lead engine answered with a non-JSON body.' }));
    if (!res.ok) return { ok: false, error: String(payload.error || payload.message || ('lead engine answered ' + res.status)).slice(0, 300), status: res.status, payload };
    return { ok: true, data: payload };
  } catch (e) {
    return { ok: false, error: 'lead engine unreachable: ' + String(e.message).slice(0, 160), status: 503 };
  }
}

/* Two shapes of chat id travel here: WAHA rows speak full JIDs (91…@c.us, …@lid, …@g.us),
   lead-engine's mute endpoint wants bare digits. */
function asChatId(v) {
  const s = String(v || '').trim();
  if (/^[\w.\-]{4,80}@(c\.us|s\.whatsapp\.net|lid|g\.us|broadcast|newsletter)$/i.test(s)) return s;
  const d = s.replace(/\D/g, '');
  return /^\d{6,15}$/.test(d) ? d + '@c.us' : '';
}
const digitsOf = (jid) => String(jid || '').split('@')[0].replace(/\D/g, '');

/* ── state: the one snapshot the dashboard card, the WhatsApp panel and the agent all read ── */
let stateCache = { at: 0, data: null };

function flagValue(raw) {
  /* takeover-state returns already-unwrapped jsonb ({"v":600}, {"on":true}); tolerate the {value:…}
     row shape too. Reading only .value made every flag null, so halt_sends never surfaced. */
  const v = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
  if (!v) return null;
  if (typeof v.on === 'boolean') return v.on;
  if (typeof v.v !== 'undefined') return v.v;
  return v;
}
async function state(force) {
  if (!force && stateCache.data && Date.now() - stateCache.at < STATE_TTL_MS) return stateCache.data;
  const [autopilot, health, takeover] = await Promise.all([
    le('GET', '/whatsapp/autopilot'),
    le('GET', '/whatsapp/health'),
    le('GET', '/whatsapp/takeover-state'),
  ]);
  const problems = [];
  const h = health.data || {};
  const sess = String(h.session || 'UNREADABLE');
  if (!health.ok) problems.push('WAHA health could not be read: ' + health.error);
  else if (sess !== 'WORKING') problems.push('the WhatsApp session is ' + sess + ' — inbound stops and nothing goes out');
  if (!autopilot.ok) problems.push('autopilot state could not be read: ' + autopilot.error);
  const cap = h.capping || {};
  if (cap.cappingStatus === 'CAPPED') problems.push('WhatsApp monthly cap reached (enforced by WhatsApp) — all sends are blocked');
  else if (cap.cappingStatus === 'SECOND_WARNING') problems.push('WhatsApp SECOND warning — sends are halted for 24h to protect the number');
  else if (cap.cappingStatus === 'FIRST_WARNING') problems.push('WhatsApp FIRST warning — the daily cold cap is halved while this lasts');
  if (cap.timelock) problems.push('a reachout timelock is active' + (cap.timelockEnds ? ' until ' + new Date(cap.timelockEnds).toISOString() : ''));

  const tk = takeover.data || {};
  const flags = {};
  for (const [k, v] of Object.entries(tk.flags || {})) flags[k] = flagValue(v);
  if (flags.halt_sends === true) problems.push('a send halt is ON — Siddhi will not send anything until the owner lifts it');
  if (Number(h.dead_lettered_24h) > 0) problems.push(h.dead_lettered_24h + ' inbound message(s) failed 3 times and were parked as dead letters in the last 24h');
  const failing = (tk.active_chats || []).filter((c) => Number(c.fail_count) > 0);
  if (failing.length) problems.push(failing.length + ' chat(s) have failed auto-reply attempts');
  const watchAt = h.watchdog_at && h.watchdog_at.at ? Number(h.watchdog_at.at) : 0;
  const watchdogAgeS = watchAt ? Math.round((Date.now() - watchAt) / 1000) : null;
  /* takeover_watchdog_at is the watchdog's own marker (a slower sweep), not the 30 s tick. The real
     heartbeat is the newest takeover event — and silence only means something when chats are waiting. */
  const lastEventAt = (tk.recent_events && tk.recent_events[0] && tk.recent_events[0].ts) || null;
  const lastEventAgeS = lastEventAt ? Math.round((Date.now() - new Date(lastEventAt).getTime()) / 1000) : null;
  /* "waiting" is the queue the engine could actually claim — never the unread badge count. Group
     chats, opt-outs, muted and yielded threads are deliberately never answered, and counting them
     made an idle-but-healthy engine report itself as stalled. */
  const waiting = Number(h.claimable_threads) || 0;
  if (autopilot.ok && autopilot.data && autopilot.data.enabled === true && waiting > 0
    && (lastEventAgeS === null || lastEventAgeS > 1800)) {
    problems.push('auto-reply is ON and ' + waiting + ' chat(s) have an unanswered message waiting, but Siddhi has not acted on a thread in '
      + (lastEventAgeS === null ? 'as far back as the log goes' : Math.round(lastEventAgeS / 60) + ' minutes'));
  }

  const out = {
    ok: autopilot.ok && health.ok,
    generated_at: new Date().toISOString(),
    autopilot: autopilot.ok ? autopilot.data : { enabled: false, error: autopilot.error },
    session: { status: sess, capping: cap.cappingStatus || 'UNKNOWN', timelock: !!cap.timelock },
    engine: {
      mode: (autopilot.data && autopilot.data.mode) || 'unknown',
      delay_seconds: (autopilot.data && autopilot.data.delaySeconds) || null,
      yield_seconds: flags.wa_takeover_yield_s || null,
      max_fail: flags.wa_takeover_max_fail || null,
      hold_message: flags.siddhi_hold_msg !== false,
      halted: flags.halt_sends === true,
      autosend: flags.siddhi_autosend === true,
      watchdog_age_s: watchdogAgeS,
      last_event_age_s: lastEventAgeS,
    },
    traffic: {
      threads: Number(h.threads) || 0,
      unread_threads: Number(h.unread_threads) || 0,
      claimable_threads: waiting,
      queue: h.queue || {},
      unread_messages: Number(h.unread_total) || 0,
      messages_24h: Number(h.messages_24h) || 0,
      out_today: (tk.today && Number(tk.today.wa_out)) || 0,
      replies_today: (tk.today && Number(tk.today.wa_reply)) || 0,
      last_inbound_at: h.last_inbound_at || null,
      last_outbound_at: h.last_outbound_at || null,
      dead_lettered_24h: Number(h.dead_lettered_24h) || 0,
      events_24h: tk.events_24h || {},
    },
    recent: (tk.recent_events || []).slice(0, 10).map((e) => ({
      at: e.ts, node: e.node, message: e.message,
      chat_id: (e.data && e.data.chat_id) || '',
      excerpt: String((e.data && (e.data.excerpt || e.data.reply_preview || e.data.reason)) || '').replace(/\s+/g, ' ').trim().slice(0, 180),
    })),
    chats: (tk.active_chats || []).slice(0, 12).map((c) => ({
      chat_id: c.chat_id, state: c.state, muted: c.muted === true, fail_count: Number(c.fail_count) || 0,
      escalated: c.escalated === true, last_error: c.last_error || '', last_inbound_ts: c.last_inbound_ts,
    })),
    outreach_attachment: h.outreach_attachment || null,
    problems,
  };
  if (out.ok) stateCache = { at: Date.now(), data: out }; else stateCache = { at: 0, data: null };
  return out;
}

/* ── the chat itself ── */
async function threads(opts) {
  const n = Math.min(Math.max(Number((opts && opts.limit) || 60), 1), 150);
  const qs = opts && opts.q ? '&q=' + encodeURIComponent(String(opts.q).slice(0, 60)) : '';
  const [live, overview] = await Promise.all([
    le('GET', '/whatsapp/live?limit=' + n + qs),
    le('GET', '/whatsapp/overview?limit=100'),
  ]);
  if (!live.ok) return { ok: false, error: live.error };
  const meta = new Map(((overview.data && overview.data.threads) || []).map((t) => [t.chat_id, t]));
  const chats = (live.data.chats || []).map((c) => {
    const id = c.chat_id || c.id;
    const m = meta.get(id) || {};
    return {
      chat_id: id,
      name: c.name || m.contact_name || m.lead_name || digitsOf(id),
      phone: c.digits || m.phone || digitsOf(id),
      is_group: c.isGroup === true || /@g\.us$/i.test(id || ''),
      archived: c.archived === true,
      pinned: c.pinned === true,
      unread: Number(c.unread) || 0,
      at: c.ts || m.last_inbound_at || '',
      last_body: String(c.last_body || m.last_body || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      last_from_me: c.last_from_me === true,
      lead_id: m.lead_id || null,
      lead_status: m.lead_status || '',
      top_issue: m.top_issue || '',
      recommended_service: m.recommended_service || '',
    };
  }).filter((c) => c.chat_id).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, n);
  return { ok: true, source: live.data.source || 'waha-store', count: chats.length, unread_total: chats.reduce((s, c) => s + c.unread, 0), chats };
}

async function messages(chatId, limit) {
  const chat_id = asChatId(chatId);
  if (!chat_id) return { ok: false, error: 'That conversation id was not understood — pick a chat from the list.' };
  const n = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const live = await le('GET', '/whatsapp/live-messages?chat_id=' + encodeURIComponent(chat_id) + '&limit=' + n);
  const rows = (live.ok && live.data.messages) || [];
  if (!rows.length) {
    const mirrored = await le('GET', '/whatsapp/chat?chat_id=' + encodeURIComponent(chat_id) + '&limit=' + n);
    if (rows.length === 0 && !mirrored.ok) return { ok: false, error: live.error || mirrored.error };
    return {
      ok: true, chat_id, source: 'mirror',
      messages: (mirrored.data.messages || []).map((m) => ({
        id: String(m.id), from_me: m.from_me === true || m.direction === 'out', body: m.body || '',
        at: m.ts, type: 'chat', ack: null, media: null,
      })),
    };
  }
  return {
    ok: true, chat_id, source: live.data.source || 'waha-store',
    messages: rows.map((m) => ({
      id: String(m.id), from_me: m.from_me === true, body: m.body || '', at: m.ts, type: m.type || 'chat',
      ack: typeof m.ack === 'number' ? m.ack : null,
      media: m.media ? { url: m.media.url, mimetype: m.media.mimetype, filename: m.media.filename, kind: kindOf(m.media.mimetype) } : null,
    })),
  };
}
const kindOf = (mime) => /^image\//i.test(mime || '') ? 'image' : /^video\//i.test(mime || '') ? 'video' : /^audio\//i.test(mime || '') ? 'audio' : 'file';

/* Media never travels as binary: the browser → Vercel edge → SSH broker chain is a text transport,
   so bytes come back as a data URL. Only our own WhatsApp hosts may be read — no arbitrary URL. */
const MEDIA_HOSTS = /^https?:\/\/(127\.0\.0\.1:3000|localhost:3000|lead-engine-waha-1:3000|lead-engine-api:3010)(\/|$)/i;
const PREVIEW_MAX = 2_400_000;   // bytes → ~3.2 MB of base64, inside the broker's 4 MB response ceiling

async function mediaAsset(opts) {
  const id = String((opts && opts.id) || '').toLowerCase();
  let target = '';
  if (/^[a-f0-9-]{36}$/.test(id)) target = LE_BASE + '/media/' + id;
  else if (MEDIA_HOSTS.test(String((opts && opts.url) || ''))) target = String(opts.url);
  else return { ok: false, error: 'Only a file id from this chat can be opened here.' };
  try {
    const res = await fetch(target, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return { ok: false, error: 'the file is not on the WhatsApp server (' + res.status + ')' };
    const mime = res.headers.get('content-type') || 'application/octet-stream';
    if (Number(res.headers.get('content-length') || 0) > PREVIEW_MAX) return { ok: false, too_big: true, error: 'too large to preview — it can still be sent', mime };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > PREVIEW_MAX) return { ok: false, too_big: true, error: 'too large to preview — it can still be sent', mime };
    return { ok: true, mime, bytes: buf.length, kind: kindOf(mime), data_url: 'data:' + mime + ';base64,' + buf.toString('base64') };
  } catch (e) { return { ok: false, error: 'the file could not be read: ' + String(e.message).slice(0, 140) }; }
}

/* ── owner-tapped actions ── */
async function send(opts) {
  const chat_id = asChatId((opts && (opts.chat_id || opts.to)) || '');
  if (!chat_id) return { ok: false, error: 'Pick a real conversation first — that chat id was not understood.' };
  const text = String((opts && opts.text) || '').slice(0, 4000);
  if (!text) return { ok: false, error: 'Type a message first.' };
  const r = await le('POST', '/whatsapp/send-chat', { chat_id, text, test: !!(opts && opts.test), dispatch: 'manual' }, 40_000);
  if (!r.ok) return { ok: false, error: r.error, status: r.status, payload: r.payload };
  stateCache = { at: 0, data: null };
  return { ok: true, ...r.data };
}

async function sendMedia(opts) {
  const chat_id = asChatId((opts && opts.chat_id) || '');
  if (!chat_id) return { ok: false, error: 'Pick a real conversation first.' };
  const body = { chat_id, caption: String((opts && opts.caption) || '').slice(0, 1000), test: !!(opts && opts.test) };
  if (opts && opts.media_id) body.media_id = String(opts.media_id).toLowerCase();
  else if (opts && opts.url) body.url = String(opts.url).slice(0, 2000);
  else return { ok: false, error: 'Attach a file first.' };
  const r = await le('POST', '/whatsapp/send-media', body, 60_000);
  if (!r.ok) return { ok: false, error: r.error, status: r.status };
  stateCache = { at: 0, data: null };
  return { ok: true, ...r.data };
}

async function markRead(chatId) {
  const chat_id = asChatId(chatId);
  if (!chat_id) return { ok: false, error: 'Unknown chat.' };
  const r = await le('POST', '/whatsapp/read', { chat_id }, 20_000);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, ...r.data };
}

async function typing(chatId, on) {
  const chat_id = asChatId(chatId);
  if (!chat_id) return { ok: false, error: 'Unknown chat.' };
  const r = await le('POST', '/whatsapp/typing', { chat_id, on: on !== false }, 15_000);
  return r.ok ? { ok: true, ...r.data } : { ok: false, error: r.error };
}

async function setAutopilot(enabled, via) {
  const r = await le('POST', '/whatsapp/autopilot', { enabled: enabled === true, via: String(via || 'console').slice(0, 32) }, 20_000);
  if (!r.ok) return { ok: false, error: r.error };
  await logHeal('wa.autopilot', 'auto-reply ' + (r.data.enabled ? 'ON' : 'OFF'), r.data);
  stateCache = { at: 0, data: null };
  return { ok: true, ...r.data };
}

async function takeover(action, chatId) {
  const chat_id = asChatId(chatId);
  if (!chat_id) return { ok: false, error: 'Unknown chat.' };
  const digits = digitsOf(chat_id);
  if (action === 'mute') return guardedPost('/whatsapp/takeover/mute', { chat_id: digits, muted: true });
  if (action === 'unmute') return guardedPost('/whatsapp/takeover/mute', { chat_id: digits, muted: false });
  if (action === 'trigger') return guardedPost('/whatsapp/takeover/trigger', { chat_id });
  return { ok: false, error: 'Unknown takeover action.' };
}
async function guardedPost(p, body) {
  const r = await le('POST', p, body, 40_000);
  if (!r.ok) return { ok: false, error: r.error, status: r.status, payload: r.payload };
  await logHeal('wa.takeover.' + p.split('/').pop(), p, r.data);
  stateCache = { at: 0, data: null };
  return { ok: true, ...r.data };
}

async function session(action) {
  const r = await le('POST', '/whatsapp/session', { action: String(action || ''), confirm: true }, 45_000);
  await logHeal('wa.session', 'waha session ' + action, r.ok ? r.data : { error: r.error });
  if (!r.ok) return { ok: false, error: r.error };
  stateCache = { at: 0, data: null };
  return { ok: true, ...r.data };
}

/* ── outreach attachment policy ── */
async function attachments() {
  const r = await le('GET', '/whatsapp/attachments');
  if (!r.ok) return { ok: false, error: r.error };
  const files = (r.data.files || []).map((f) => ({
    id: f.id, name: f.filename, mime: f.mimetype, kind: f.kind || kindOf(f.mimetype),
    bytes: Number(f.bytes) || 0, at: f.created_at, pinned: !!(r.data.policy && String(r.data.policy.id).toLowerCase() === String(f.id).toLowerCase()),
  }));
  return { ok: true, policy: r.data.policy || null, files };
}
async function pinAttachment(opts) {
  const body = { media_id: String((opts && opts.media_id) || ''), scope: (opts && opts.scope) === 'all' ? 'all' : 'outreach', note: String((opts && opts.note) || '').slice(0, 400), on: !(opts && opts.on === false), via: String((opts && opts.via) || 'app') };
  if (!/^[a-f0-9-]{36}$/i.test(body.media_id)) return { ok: false, error: 'Upload the file first.' };
  const r = await le('POST', '/whatsapp/attachments/set', body, 20_000);
  if (!r.ok) return { ok: false, error: r.error };
  await logHeal('wa.attachment.pin', 'outreach attachment pinned', r.data.policy);
  stateCache = { at: 0, data: null };
  return { ok: true, ...r.data };
}
async function toggleAttachment(on) {
  const r = await le('POST', '/whatsapp/attachments/toggle', { on: on === true }, 20_000);
  if (!r.ok) return { ok: false, error: r.error };
  await logHeal('wa.attachment.toggle', 'outreach attachment ' + (on ? 'on' : 'off'), r.data.policy);
  stateCache = { at: 0, data: null };
  return { ok: true, ...r.data };
}
async function removeAttachment(id, purge) {
  const r = await le('POST', '/whatsapp/attachments/remove', { id: String(id || ''), purge: purge === true }, 20_000);
  if (!r.ok) return { ok: false, error: r.error };
  await logHeal('wa.attachment.remove', 'outreach attachment removed', { id, purge: purge === true });
  stateCache = { at: 0, data: null };
  return { ok: true, ...r.data };
}

/* ── chunked upload: the browser cannot push a 6 MB PDF through a 60 KB edge body ── */
function uploadPaths(id) {
  if (!/^[a-f0-9-]{36}$/i.test(String(id || ''))) return null;
  const clean = String(id).toLowerCase();
  return { data: path.join(UP_DIR, clean), meta: path.join(UP_DIR, clean + '.json') };
}
async function uploadStart(opts) {
  const name = String((opts && opts.name) || 'attachment').replace(/[\\/]/g, '_').slice(0, 160);
  const mime = String((opts && opts.mime) || 'application/octet-stream').slice(0, 120);
  const size = Number((opts && opts.size) || 0);
  if (!size || size > FILE_MAX) return { ok: false, error: 'the file must be between 1 byte and 20 MB' };
  fs.mkdirSync(UP_DIR, { recursive: true });
  const id = crypto.randomUUID();
  fs.writeFileSync(path.join(UP_DIR, id + '.json'), JSON.stringify({ id, name, mime, size, got: 0, next: 0, at: Date.now() }));
  fs.writeFileSync(path.join(UP_DIR, id), '');
  return { ok: true, upload_id: id, chunk_bytes: CHUNK_BYTES, chunks: Math.ceil(size / CHUNK_BYTES) };
}
function readMeta(id) {
  const p = uploadPaths(id);
  if (!p) return null;
  try { return JSON.parse(fs.readFileSync(p.meta, 'utf8')); } catch { return null; }
}
async function uploadChunk(opts) {
  const meta = readMeta(opts && opts.upload_id);
  if (!meta) return { ok: false, error: 'upload not found — start it again' };
  const seq = Number(opts.seq);
  if (!Number.isInteger(seq) || seq !== meta.next) return { ok: false, error: 'chunk ' + meta.next + ' was expected, got ' + seq + ' — restart the upload' };
  const raw = String(opts.data || '');
  if (raw.length > 64_000) return { ok: false, error: 'chunk too large' };
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length) return { ok: false, error: 'chunk could not be decoded' };
  if (meta.got + buf.length > FILE_MAX) return { ok: false, error: 'file exceeded 20 MB' };
  fs.appendFileSync(uploadPaths(meta.id).data, buf);
  meta.got += buf.length; meta.next += 1;
  fs.writeFileSync(uploadPaths(meta.id).meta, JSON.stringify(meta));
  return { ok: true, upload_id: meta.id, got: meta.got, size: meta.size, next: meta.next, done: meta.got >= meta.size };
}
async function uploadCommit(opts) {
  const meta = readMeta(opts && opts.upload_id);
  if (!meta) return { ok: false, error: 'upload not found — start it again' };
  const p = uploadPaths(meta.id);
  const buf = fs.readFileSync(p.data);
  if (buf.length !== meta.size) { return { ok: false, error: 'the file arrived incomplete (' + buf.length + ' of ' + meta.size + ' bytes) — send it again' }; }
  const r = await le('POST', '/whatsapp/upload', { name: meta.name, mime: meta.mime, base64: buf.toString('base64') }, 90_000);
  try { fs.unlinkSync(p.data); fs.unlinkSync(p.meta); } catch {}
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, media_id: r.data.id, name: r.data.filename, mime: r.data.mimetype, bytes: r.data.bytes, kind: r.data.kind || kindOf(r.data.mimetype) };
}
/* how long chunks are allowed to sit half-finished (min) */
function uploadSweep() {
  try {
    for (const f of fs.readdirSync(UP_DIR)) {
      if (!f.endsWith('.json')) continue;
      const fp = path.join(UP_DIR, f);
      try { if (Date.now() - fs.statSync(fp).mtimeMs > 30 * 60_000) { fs.unlinkSync(fp); fs.unlinkSync(fp.slice(0, -5)); } } catch {}
    }
  } catch {}
}

/* ── self-heal: read the truth, repair internal state, audit everything. Never sends. ── */
async function logHeal(node, action, detail) {
  if (!q) return;
  const d = JSON.stringify(detail == null ? {} : detail).slice(0, 1800);
  try { await q(`insert into siddhi_heal_log(node, action, detail) values ('${qq(node)}', '${qq(action)}', '${qq(d)}')`); } catch {}
}

async function heal(apply) {
  const s = await state(true);
  const dry = await le('POST', '/whatsapp/repairs', { apply: apply === true }, 45_000);
  if (!dry.ok) return { ok: false, error: dry.error, state: s };
  const rep = dry.data;
  const advice = [];
  if (s.session.status !== 'WORKING') advice.push('the WhatsApp session is ' + s.session.status + ' — restart it from the panel (owner tap, it never happens by itself)');
  if (s.engine.halted) advice.push('lift the send halt before anything can go out');
  if (s.autopilot.enabled !== true) advice.push('auto-reply is OFF — flip it on to let Siddhi answer after the ' + (s.engine.delay_seconds || 120) + 's delay');
  if (s.traffic.dead_lettered_24h > 0) advice.push('dead letters need an owner decision: reply by hand or clear them');
  const out = {
    ok: true, applied: rep.applied === true, at: new Date().toISOString(),
    found: rep.found || [], fixed: rep.fixed || [], notes: rep.notes || [], advice,
    problems: s.problems, session: s.session,
  };
  await logHeal('wa.heal', apply === true ? 'repair applied' : 'repair check', { found: out.found.map((f) => f.repair + ':' + f.count), fixed: out.fixed.map((f) => f.repair + ':' + f.count), problems: s.problems });
  return out;
}

module.exports = { init, state, threads, messages, send, sendMedia, markRead, typing, setAutopilot, takeover, session, attachments, pinAttachment, toggleAttachment, removeAttachment, uploadStart, uploadChunk, uploadCommit, uploadSweep, mediaAsset, heal, asChatId, kindOf };
