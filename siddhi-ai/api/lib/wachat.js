/* SIDDHI Business OS — the WhatsApp organ on the OFFICIAL Meta line (Zernio).
   This replaces the WAHA transport: every thread, message, send, receipt and file here comes from the
   same gateway the manage panel already uses, reached through the one SIDDHI CONNECT authorisation.
   Three rules hold throughout. (1) A read that fails answers with the gateway's own reason — never a
   confident zero, because an empty thread list and an unreachable gateway look identical to an owner
   until one of them is lying. (2) Nothing is sent to a person without an owner tap: the caller checks
   canApprove, and autopilot drafts instead of sending unless the owner has explicitly enabled autosend.
   (3) Message ids are opaque. Zernio's conversation id is NOT a JID and Meta's wamid is NOT a
   conversation id, so both are carried verbatim and never parsed, padded or rebuilt. */

'use strict';

const crypto = require('crypto');
const zernio = require('./zernio');

let q = null;
let qBig = null;                       /* stdin transport: 16 MB buffer, no argv length ceiling */
let qq = (s) => String(s == null ? '' : s).replace(/'/g, "''");
function init(deps) {
  q = (deps && deps.q) || null;
  qBig = (deps && (deps.qStdin || deps.q)) || null;
  if (deps && deps.qq) qq = deps.qq;
  void ensureSchema();
  return module.exports;
}

/* Chat bodies are other people's words: emoji, newlines, quotes, backslashes, sometimes control
   characters from a phone keyboard. Base64 through convert_from removes the whole escaping class
   instead of policing it, and is the only form that survives a psql argument round trip unchanged. */
function lit(v) {
  return "convert_from(decode('" + Buffer.from(String(v == null ? '' : v), 'utf8').toString('base64') + "','base64'),'UTF8')";
}
function numLit(v) { const n = Number(v); return Number.isFinite(n) ? String(n) : 'null'; }
function boolLit(v) { return v === true ? 'true' : 'false'; }
function tsLit(v) {
  const t = typeof v === 'number' ? v : Date.parse(v || '');
  return Number.isFinite(t) ? "to_timestamp(" + (t / 1000).toFixed(3) + ")" : 'null';
}
function jsonLit(v) { return lit(JSON.stringify(v == null ? {} : v)); }
function rowsOf(s) { return String(s || '').split('\n').filter((l) => l.length); }
function cut(v, n) { return String(v == null ? '' : v).slice(0, n); }
function numOrNull(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function list(v) { return Array.isArray(v) ? v : []; }

const CONVERSATION_ID = /^[A-Za-z0-9_-]{6,64}$/;
const FILE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const PHONE = /^\d{8,15}$/;
const FILE_MAX = 8 * 1024 * 1024;      /* keeps the base64 row inside the psql read buffer */
const STATE_TTL_MS = 5_000;
const THREADS_MAX = 100;               /* the gateway serves anything above 100 as 100 */
const SEND_TIMEOUT_MS = 45_000;
const MEDIA_TTL_MS = 15 * 60_000;
const CHUNK_BYTES = 36_000;            // → ~48 KB of base64, inside the 60 KB edge / 64 KB broker ceilings
const PREVIEW_MAX = 2_400_000;         // bytes → ~3.2 MB of base64, inside the broker's 4 MB response ceiling

/* Zernio has no numeric receipt scale, the panel does (0 sent … 3 read). Map once, keep the raw
   string beside it, and a failed send stays visibly failed instead of inheriting a checkmark. */
function ackOf(status) {
  const s = String(status || '').toLowerCase();
  if (/read/.test(s)) return 3;
  if (/deliver/.test(s)) return 2;
  if (/sent|accepted|in_progress/.test(s)) return 1;
  if (/fail|error|undeliver|rejected|expired/.test(s)) return null;
  return 0;
}
function kindOf(mime, filename) {
  const m = String(mime || '').toLowerCase();
  const n = String(filename || '').toLowerCase();
  if (/^image\//.test(m) || /\.(png|jpe?g|gif|webp|heic|bmp)$/.test(n)) return 'image';
  if (/^video\//.test(m) || /\.(mp4|mov|m4v|webm|3gp|avi)$/.test(n)) return 'video';
  if (/audio|ogg|opus|mpeg/.test(m) || /\.(mp3|ogg|opus|m4a|aac|wav|flac)$/.test(n)) return 'audio';
  return 'file';
}

/* ── schema: inline, idempotent, boot-time. The api image ships no migrations directory, so this is
   the only place these tables are ever created (proved 28 Nov 2026 against the deployed Dockerfile). ── */
let schemaDone = false;
async function ensureSchema() {
  if (!q || schemaDone) return { ok: schemaDone };
  try {
    await q(`create table if not exists siddhi_wa_threads(
      id text primary key, phone text, name text, picture text, unread integer default 0,
      last_body text, last_at timestamptz, last_from_me boolean default false,
      control text, archived boolean default false, pinned boolean default false,
      window_open boolean, folder text, lead_id text, lead_status text,
      created_at timestamptz default now(), updated_at timestamptz default now())`);
    await q(`create table if not exists siddhi_wa_messages(
      id text primary key, thread_id text, from_me boolean default false, body text,
      at timestamptz, kind text, ack integer, delivery_status text, fail_reason text,
      media jsonb, sent_via text, created_at timestamptz default now())`);
    await q(`create index if not exists siddhi_wa_messages_thread_idx on siddhi_wa_messages(thread_id, at desc)`);
    /* gw_url/gw_at cache where the file was staged on the gateway's own storage. Without them every
       re-send of a proposal re-uploads several megabytes on a two-core box. */
    await q(`create table if not exists siddhi_wa_files(
      id text primary key, name text, mime text, kind text, bytes bigint,
      b64 text, created_at timestamptz default now(), last_used_at timestamptz,
      gw_url text, gw_at timestamptz)`);
    await q(`alter table siddhi_wa_files add column if not exists gw_url text`);
    await q(`alter table siddhi_wa_files add column if not exists gw_at timestamptz`);
    await q(`create table if not exists siddhi_wa_flags(
      node text primary key, value jsonb, updated_at timestamptz default now())`);
    await q(`create table if not exists siddhi_wa_events(
      id bigserial, at timestamptz default now(), kind text, thread_id text, detail text)`);
    await q(`create index if not exists siddhi_wa_events_at_idx on siddhi_wa_events(at desc)`);
    schemaDone = true;
    return { ok: true };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 200) }; }
}

async function flag(node) {
  if (!q) return null;
  try {
    const r = await q(`select coalesce(value::text,'') from siddhi_wa_flags where node = '${qq(node)}'`);
    if (!r) return null;
    try { return JSON.parse(r); } catch { return null; }
  } catch { return null; }
}
async function setFlag(node, value) {
  if (!q) return { ok: false, error: 'the database is not reachable from this process' };
  try {
    await q(`insert into siddhi_wa_flags(node, value, updated_at) values ('${qq(node)}', ${jsonLit(value)}, now())
      on conflict (node) do update set value = excluded.value, updated_at = now()`);
    return { ok: true };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 200) }; }
}
async function note(kind, threadId, detail) {
  if (!q) return;
  try { await q(`insert into siddhi_wa_events(kind, thread_id, detail) values (${lit(kind)}, ${lit(threadId)}, ${lit(cut(typeof detail === 'string' ? detail : JSON.stringify(detail == null ? {} : detail), 1200))})`); } catch {}
}
/* The heal audit trail already has a table and a reader in the runbook; an organ that disappears from
   it is an organ nobody can prove was ever touched. */
async function logHeal(node, action, detail) {
  if (!q) return;
  try { await q(`insert into siddhi_heal_log(node, action, detail) values ('${qq(node)}', '${qq(cut(action, 200))}', ${lit(cut(JSON.stringify(detail == null ? {} : detail), 1800))})`); } catch {}
}

/* ── the account: one official WhatsApp line per workspace, read live, never assumed ── */
async function account(force) {
  if (!zernio.hasKey()) return { ok: false, reason: 'not_configured', error: 'The WhatsApp gateway is not switched on for this workspace. Connect the official WhatsApp Business line under SIDDHI CONNECT and this panel fills itself in.' };
  const r = await zernio.accounts();
  if (!r.ok) return { ok: false, reason: 'gateway_error', error: cut(r.error || 'the gateway could not be reached', 240) };
  const all = list(r.accounts).filter((a) => String(a.platform || '').toLowerCase() === 'whatsapp');
  const active = all.filter((a) => a.active !== false);
  const pick = active[0] || all[0];
  if (!pick) return { ok: false, reason: 'no_account', error: 'No official WhatsApp Business account is connected. Your own number on WAHA is a separate line and is untouched by this panel.' };
  return { ok: true, id: String(pick.id || ''), name: cut(pick.name || pick.username || '', 120), others: all.length - 1 };
}

/* zernio.call answers with the parsed payload under `json`, while every reader in this file reaches for
   `body`. The shape is normalised here, once: without it a successful gateway read became an undefined
   `body`, which crashed the state read and turned a populated inbox into a confident empty list — the
   exact failure this organ's header law forbids. A non-JSON answer stays ok with an empty object,
   because "the provider returned something we did not expect" is the caller's field check to make. */
async function gw(path, opts) {
  const r = await zernio.call(/^\/v1\//.test(path) ? path : '/v1' + path, opts || {});
  const body = (r.json && typeof r.json === 'object') ? r.json : {};
  return Object.assign({}, r, { body });
}

/* ── threads ── */
function threadRow(c) {
  const phone = cut(String(c.participantId || '').replace(/[^\d+]/g, '').replace(/^\+/, ''), 20);
  const atMs = Date.parse(c.updatedTime || c.updatedAt || '') || null;
  const lastMessage = typeof c.lastMessage === 'string' ? c.lastMessage : cut((c.lastMessage && (c.lastMessage.message || c.lastMessage.text || c.lastMessage.body)) || '', 400);
  const isRealName = (v) => { const s = String(v || '').trim(); return s && !/^[\d()+\-\s.]+$/.test(s) ? cut(s, 80) : ''; };
  return {
    id: cut(c.id, 64), phone, name: isRealName(c.participantName) || isRealName(c.whatsappUsername) || phone,
    hasName: Boolean(isRealName(c.participantName)), picture: cut(c.participantPicture || '', 300),
    unread: Math.max(0, Number(c.unreadCount) || 0), last_body: lastMessage, last_at: atMs,
    last_from_me: Boolean(c.lastMessageDirection && /out|sent/i.test(String(c.lastMessageDirection))),
    control: cut(c.threadControl || '', 20), archived: String(c.status || '').toLowerCase() === 'archived',
    folder: cut(c.folder || '', 20), url: cut(c.url || '', 300), window_open: c.windowOpen === true || null,
  };
}

async function mirrorThreads(items) {
  if (!q || !items.length) return;
  const stmt = items.slice(0, THREADS_MAX).map((t) => `
    insert into siddhi_wa_threads(id, phone, name, picture, unread, last_body, last_at, last_from_me, control, archived, folder, updated_at)
    values ('${qq(t.id)}', '${qq(t.phone)}', ${lit(t.name)}, ${lit(t.picture)}, ${numOrNull(t.unread)}, ${lit(t.last_body)}, ${tsLit(t.last_at)}, ${boolLit(t.last_from_me)}, ${lit(t.control)}, ${boolLit(t.archived)}, ${lit(t.folder)}, now())
    on conflict (id) do update set phone = excluded.phone, name = excluded.name, picture = excluded.picture, unread = excluded.unread,
      last_body = excluded.last_body, last_at = excluded.last_at, last_from_me = excluded.last_from_me, control = excluded.control,
      archived = excluded.archived, folder = excluded.folder, updated_at = now()`).join(';');
  try { await qBig(stmt); } catch {}
}

async function threads(opts) {
  const acc = await account();
  if (!acc.ok) return { ok: false, source: 'zernio', reason: acc.reason, error: acc.error, count: 0, unread_total: 0, chats: [] };
  const wanted = Math.min(THREADS_MAX, Math.max(1, Number((opts && opts.limit) || 60)));
  const qs = new URLSearchParams({ accountId: acc.id, limit: String(wanted), sortOrder: 'desc' });
  if (opts && opts.unread === true) qs.set('unread', 'true');
  const r = await gw('/inbox/conversations?' + qs.toString());
  if (!r.ok) return { ok: false, source: 'zernio', error: cut(r.error || 'the inbox could not be read', 240), count: 0, unread_total: 0, chats: [] };
  const items = list(r.body && (r.body.data || r.body.conversations)).map(threadRow);
  const needle = cut((opts && opts.q) || '', 60).toLowerCase();
  let chats = items;
  /* The id is searchable too: the agent resolves a chat it already holds by passing that same id back,
     and a Zernio conversation id is not a phone number, so without this the lookup silently returns none. */
  if (needle) chats = items.filter((t) => (t.id + ' ' + t.name + ' ' + t.phone + ' ' + t.last_body).toLowerCase().includes(needle));
  const pinned = await flag('wa.pinned');
  const pinnedIds = pinned && Array.isArray(pinned.ids) ? pinned.ids : [];
  for (const t of chats) t.pinned = pinnedIds.includes(t.id);
  void mirrorThreads(items);
  /* Lead identity is the phone. The CRM is the only place a status exists, so a thread carries it when
     the row is there and says nothing when it is not — never a blank dressed up as "new". */
  try {
    const phones = chats.map((t) => t.phone).filter((p) => PHONE.test(p));
    if (phones.length) {
      const lr = await q(`select phone, id::text, status from siddhi_leads where phone in (${phones.map((p) => "'" + qq(p) + "'").join(',')})`);
      const byPhone = new Map(rowsOf(lr).map((l) => { const p = l.split('|'); return [p[0], { lead_id: p[1], lead_status: p[2] }]; }));
      for (const t of chats) { const m = byPhone.get(t.phone); if (m) { t.lead_id = m.lead_id; t.lead_status = m.lead_status; } }
    }
  } catch {}
  const unread_total = items.reduce((a, t) => a + (t.unread || 0), 0);
  return {
    ok: true, source: 'zernio', account: acc.id, count: chats.length, unread_total,
    chats: chats.map((t) => ({
      chat_id: t.id, name: t.name, phone: t.phone,
      /* The Cloud API inbox only ever carries one-to-one threads — group messaging is not part of
         this transport — so false here is a measured fact about the line, not a missing field. */
      is_group: false, archived: t.archived, pinned: t.pinned,
      unread: t.unread, at: t.last_at, last_body: t.last_body, last_from_me: t.last_from_me,
      lead_id: t.lead_id || '', lead_status: t.lead_status || '', control: t.control,
      top_issue: t.unread > 0 ? 'unread' : '', recommended_service: '',
    })),
  };
}

/* ── messages ── */
function messageRow(m) {
  const dir = String(m.direction || m.from || m.sender || '').toLowerCase();
  const from_me = /out|sent|self|business|^me$/.test(dir);
  const atMs = Date.parse(m.createdAt || m.sentAt || m.at || m.timestamp || '') || null;
  const atts = list(m.attachments).map((a) => ({
    url: cut(a && (a.url || a.href || a.path), 400),
    mimetype: cut(a && (a.mimetype || a.mime || a.contentType || a.type), 120),
    filename: cut(a && (a.filename || a.name || a.title), 200),
    size: numOrNull(a && (a.size || a.fileSize)),
  }));
  const first = atts[0] || null;
  return {
    id: cut(m.id || m.wamid || '', 96), from_me, body: cut(m.message || m.text || m.content || m.body || '', 8000),
    at: atMs, type: first ? (first.mimetype && kindOf(first.mimetype, first.filename) === 'image' ? 'image' : 'media') : (m.type ? cut(m.type, 20) : 'chat'),
    ack: ackOf(m.deliveryStatus || m.status), delivery_status: cut(String(m.deliveryStatus || m.status || '').toLowerCase(), 24),
    fail_reason: cut(m.error || m.failReason || (m.deliveryStatus === 'failed' ? 'WhatsApp refused this message.' : ''), 240),
    media: first ? { url: first.url, mimetype: first.mimetype, filename: first.filename, kind: kindOf(first.mimetype, first.filename), size: first.size, count: atts.length } : null,
    sender: cut(m.senderName || m.senderPhoneNumber || (from_me ? 'you' : ''), 80),
    sent_via: cut(m.sentVia || m.source || '', 40),
    standby: Boolean(m.metadata && m.metadata.standby),
  };
}

async function messages(chatId, limit) {
  const acc = await account();
  if (!acc.ok) return { ok: false, source: 'zernio', reason: acc.reason, error: acc.error, chat_id: cut(chatId, 64), messages: [] };
  if (!CONVERSATION_ID.test(String(chatId || ''))) return { ok: false, source: 'zernio', error: 'That thread reference is not a WhatsApp conversation id from this gateway.', chat_id: '', messages: [] };
  const n = Math.min(100, Math.max(1, Number(limit) || 50));
  const r = await gw('/inbox/conversations/' + encodeURIComponent(chatId) + '/messages?' + new URLSearchParams({ accountId: acc.id, limit: String(n), sortOrder: 'desc' }));
  if (!r.ok) return { ok: false, source: 'zernio', error: cut(r.error || 'this thread could not be read', 240), chat_id: chatId, messages: [] };
  const body = r.body || {};
  /* This endpoint answers {status, messages:[…]}, not the {data:[…]} envelope the conversation list
     uses. Reading only .data renders a full thread as an empty one. */
  const raw = list(body.messages || body.data || body.items);
  const atMs = (m) => Date.parse(m && (m.createdAt || m.sentAt || m.at || m.timestamp) || '') || 0;
  const out = raw.map(messageRow).sort((a, b) => (a.at || 0) - (b.at || 0));
  if (q && out.length) {
    const stmt = out.slice(-60).map((m) => `
      insert into siddhi_wa_messages(id, thread_id, from_me, body, at, kind, ack, delivery_status, fail_reason, media, sent_via)
      values ('${qq(m.id)}', '${qq(chatId)}', ${boolLit(m.from_me)}, ${lit(m.body)}, ${tsLit(m.at)}, ${lit(m.type)}, ${numOrNull(m.ack)}, ${lit(m.delivery_status)}, ${lit(m.fail_reason)}, ${jsonLit(m.media)}, ${lit(m.sent_via)})
      on conflict (id) do update set body = excluded.body, at = excluded.at, ack = excluded.ack, delivery_status = excluded.delivery_status,
        fail_reason = excluded.fail_reason, media = excluded.media`).join(';');
    try { await qBig(stmt); } catch {}
  }
  return { ok: true, source: 'zernio', chat_id: chatId, count: out.length, messages: out };
}

/* ── sending ── */
/* Meta allows a free-text reply only inside the 24-hour customer-service window. Outside it the gateway
   answers TEMPLATE_REQUIRED, so a reply that fails is reported as that — the owner decides the
   template, we never quietly switch the message into a template behind their back. */
async function send(opts) {
  const o = opts || {};
  const chatId = cut(String(o.chat_id || o.to || '').trim(), 64);
  const body = cut(String(o.text || '').trim(), 4000);
  if (!chatId || !CONVERSATION_ID.test(chatId)) return { ok: false, error: 'Pick a real conversation first — that chat id was not understood.' };
  if (!body) return { ok: false, error: 'Type a message first.' };
  const acc = await account();
  if (!acc.ok) return { ok: false, reason: acc.reason, error: acc.error };
  const payload = { accountId: acc.id, message: body };
  if (o.link_preview === false) payload.link_preview = false;
  /* A reply to a person who wrote first is inside the service window; category=utility only belongs on
     a cold opener, so a normal reply never carries it. */
  const key = cut(o.idempotency_key || ('siddhi-' + crypto.createHash('md5').update(chatId + '|' + body + '|' + (o.nonce || Date.now())).digest('hex')), 120);
  const r = await zernio.send('/inbox/conversations/' + encodeURIComponent(chatId) + '/messages', {
    method: 'POST', body: payload, timeoutMs: SEND_TIMEOUT_MS, headers: { 'Idempotency-Key': key },
  });
  const data = (r.json && (r.json.data || r.json)) || {};
  if (!r.ok) {
    const code = cut(r.code || r.platformCode || '', 40);
    const text = String(r.error || '');
    return {
      ok: false, status: r.status, code, key, chat_id: chatId,
      error: cut(text || 'the gateway refused this message', 300),
      needs_template: /TEMPLATE_REQUIRED|131047/i.test(code + ' ' + text),
      throttled: /131056|RATE|SLOW/i.test(code + ' ' + text),
    };
  }
  const msgId = cut(data.messageId || data.id || data.wamid || '', 96);
  if (q && msgId) {
    try { await qBig(`insert into siddhi_wa_messages(id, thread_id, from_me, body, at, kind, ack, delivery_status, media)
      values ('${qq(msgId)}', '${qq(chatId)}', true, ${lit(body)}, now(), 'chat', 0, 'pending', null)
      on conflict (id) do update set body = excluded.body, ack = 0, delivery_status = 'pending'`); } catch {}
  }
  await note('send', chatId, { chars: body.length, id: msgId, replayed: r.replayed === true });
  stateCache = { at: 0, data: null };
  const policy = await outreachPolicy();
  const extra = policy && policy.scope === 'all' ? await attachOutreach(chatId, policy) : null;
  return Object.assign({ ok: true, source: 'zernio', chat_id: chatId, message_id: msgId, id: msgId, ack: 0, delivery_status: 'pending', replayed: r.replayed === true }, extra || {});
}

/* The signed media route exists for the app's own previews (an attachment the owner uploaded is shown
   back to them before it is sent) and as a fallback for a host that is genuinely open to the internet.
   A link is scoped to one file id and 15 minutes, so nothing on this server becomes an open file share. */
function mediaSecret() {
  return process.env.WA_MEDIA_SECRET || process.env.HOOK_TOKEN || process.env.SESSION_SECRET || process.env.BASIC || '';
}
function signFile(fileId, ttlMs) {
  const secret = mediaSecret();
  if (!secret) return '';
  const exp = Date.now() + Math.min(Number(ttlMs) || MEDIA_TTL_MS, 30 * 60_000);
  const mac = crypto.createHmac('sha256', secret).update(fileId + '.' + exp).digest('hex').slice(0, 40);
  return exp + '.' + mac;
}
function verifyFile(fileId, mac, exp) {
  const secret = mediaSecret();
  if (!secret || !FILE_ID.test(String(fileId || ''))) return { ok: false, error: 'unknown file' };
  const at = Number(exp), got = String(mac || '');
  if (!at || at < Date.now()) return { ok: false, error: 'this download link has expired' };
  const want = crypto.createHmac('sha256', secret).update(fileId + '.' + at).digest('hex').slice(0, 40);
  if (got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return { ok: false, error: 'this download link is not valid' };
  return { ok: true };
}
async function fileMeta(fileId) {
  if (!q) return null;
  /* The staged-URL columns are read best-effort: if a host still has the pre-staging table shape, the
     lookup must answer with the file, not with "that file is no longer on the server". */
  const cols = " || chr(9) || coalesce(gw_url,'') || chr(9) || coalesce(gw_at::text,'')";
  for (const tail of [cols, '']) {
    try {
      const r = await q(`select name || chr(9) || mime || chr(9) || kind || chr(9) || coalesce(bytes::text,'0') || chr(9) || coalesce(last_used_at::text,'')` + tail + ` from siddhi_wa_files where id = '${qq(fileId)}'`);
      const line = rowsOf(r)[0];
      if (!line) return null;
      const p = line.split('\t');
      return { id: cut(fileId, 64), name: cut(p[0], 200), mime: cut(p[1], 120), kind: cut(p[2], 12), bytes: Number(p[3]) || 0, last_used_at: p[4] || '', gw_url: cut(p[5], 2000), gw_at: p[6] || '' };
    } catch { continue; }
  }
  return null;
}
async function fileBytes(fileId) {
  if (!qBig) return null;
  try {
    const r = await qBig(`select b64 from siddhi_wa_files where id = '${qq(fileId)}'`);
    const b = String(r || '').trim();
    return b ? Buffer.from(b, 'base64') : null;
  } catch { return null; }
}

/* ── outbound files ride the gateway's own storage ──
   The send contract is a URL that Meta can open on its own, with no cookie and no header. Our app
   origin cannot be that URL: verified live 28 Nov, an unauthenticated GET of the signed media route
   answers 401 at the Vercel edge and 403 at VPS nginx, because the whole site sits behind the owner
   session. So the documented path is used instead — POST /v1/media/presign, PUT the bytes to the
   returned uploadUrl, hand the platform the publicUrl the gateway hosts. Before the URL is trusted it
   is fetched once with no credentials; a link that is not already public is not sent to a lead. */
const GW_STAGE_TTL_MS = 24 * 3600_000;
const GW_PUT_TIMEOUT_MS = 150_000;
/* The gateway's media allow-list, read out of its own validation answer on 28 Nov 2026: pictures,
   video, audio, PDF and subtitle tracks. There is no .docx, .xlsx, .zip or plain-text route, so an
   unsupported file is refused before any byte moves rather than after a spinner. */
const GW_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/mpeg', 'video/quicktime', 'video/avi', 'video/x-msvideo', 'video/webm', 'video/x-m4v',
  'application/pdf', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/x-m4a',
  'application/x-subrip', 'text/vtt']);
const GW_TYPES_HINT = 'a photo (jpg, png, webp, gif), a video (mp4, mov, webm), an audio clip (mp3, m4a, aac, ogg, wav) or a PDF';

function gwMime(meta) {
  /* A browser voice note announces itself as audio/ogg;codecs=opus — the parameter is real but the
     gateway matches on the bare type, so it is dropped instead of rejected. */
  const base = cut(String((meta && meta.mime) || '').split(';')[0].trim().toLowerCase(), 120);
  if (base === 'audio/opus') return 'audio/ogg';
  return base;
}
function gwTypeProblem(meta) {
  const mime = gwMime(meta);
  if (!mime) return 'WhatsApp gets the file by its real type, and this one has no MIME type at all. ' + GW_TYPES_HINT + ' will go through — nothing was sent.';
  if (GW_TYPES.has(mime)) return '';
  return 'WhatsApp on this gateway takes ' + GW_TYPES_HINT + '. ' + cut((meta && meta.name) || 'That file', 120) + ' is ' + cut(mime, 80)
    + ', so it cannot be delivered — put the document in a PDF and send that instead.';
}

async function isPubliclyReadable(href) {
  try {
    const r = await fetch(href, { method: 'GET', headers: { range: 'bytes=0-1' }, signal: AbortSignal.timeout(20_000) });
    try { r.body && r.body.cancel && await r.body.cancel(); } catch {}
    return r.status === 200 || r.status === 206;
  } catch { return false; }
}

async function stageOnGateway(meta, buf) {
  const name = cut(meta.name || 'attachment', 200).replace(/[\\/\r\n"]/g, '_');
  const problem = gwTypeProblem(meta);
  if (problem) return { ok: false, unsupported: true, error: problem };
  const mime = gwMime(meta);
  if (meta.gw_url && Date.now() - (Date.parse(meta.gw_at || '') || 0) < GW_STAGE_TTL_MS) {
    if (await isPubliclyReadable(meta.gw_url)) return { ok: true, url: meta.gw_url, reused: true };
  }
  const p = await zernio.send('/v1/media/presign', { method: 'POST', timeoutMs: 30_000, body: { filename: name, contentType: mime, size: buf.length } });
  if (!p.ok) return { ok: false, error: cut(p.error || 'the gateway would not take this file type', 240), code: cut(p.code || '', 40) };
  const d = (p.json && (p.json.data || p.json)) || {};
  const uploadUrl = cut(d.uploadUrl || '', 4000);
  const publicUrl = cut(d.publicUrl || '', 2000);
  if (!/^https:\/\//.test(uploadUrl) || !/^https:\/\//.test(publicUrl)) return { ok: false, error: 'the gateway returned no upload address — nothing was sent' };
  try {
    const up = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': mime }, body: new Uint8Array(buf), signal: AbortSignal.timeout(GW_PUT_TIMEOUT_MS) });
    if (!up.ok) return { ok: false, error: 'the gateway storage refused the file (HTTP ' + up.status + ')' };
  } catch (e) { return { ok: false, error: cut('the upload did not finish: ' + (e && e.message || e), 220) }; }
  if (!(await isPubliclyReadable(publicUrl))) return { ok: false, error: 'the uploaded file is not publicly readable yet, so it was not sent' };
  if (q) { try { await q(`update siddhi_wa_files set gw_url = ${lit(publicUrl)}, gw_at = now() where id = '${qq(meta.id)}'`); } catch {} }
  return { ok: true, url: publicUrl, reused: false };
}

async function sendMedia(opts) {
  const o = opts || {};
  const chatId = cut(String(o.chat_id || '').trim(), 64);
  if (!chatId || !CONVERSATION_ID.test(chatId)) return { ok: false, error: 'Pick a real conversation first.' };
  const acc = await account();
  if (!acc.ok) return { ok: false, reason: acc.reason, error: acc.error };
  const fileId = cut(String(o.media_id || o.file_id || '').trim(), 64);
  if (!FILE_ID.test(fileId)) return { ok: false, error: 'Attach a file first.' };
  const meta = await fileMeta(fileId);
  if (!meta) return { ok: false, error: 'That file is no longer on the server. Attach it again and the send will go through.' };
  const buf = await fileBytes(meta.id);
  if (!buf || !buf.length) return { ok: false, error: 'The stored copy of that file came back empty, so nothing was sent. Attach it again and the send will go through.' };
  /* Staged on the gateway first. The signed link on our own origin is only usable when this server has
     a public address AND the edge lets Meta through unauthenticated, which it does not today, so it is
     kept as a fallback rather than the default. */
  let href = '';
  const staged = await stageOnGateway(meta, buf);
  if (staged.ok) href = staged.url;
  else {
    const publicBase = cut(process.env.SIDDHI_PUBLIC_URL || process.env.APP_PUBLIC_URL || '', 160).replace(/\/$/, '');
    const sig = publicBase ? signFile(meta.id) : '';
    if (!sig) return { ok: false, error: cut(staged.error || 'the file could not be staged for delivery', 240) + ' — nothing was sent.' };
    const [exp, mac] = sig.split('.');
    href = publicBase + '/api/whatsapp/media/' + encodeURIComponent(meta.id) + '?exp=' + exp + '&k=' + mac;
  }
  const payload = { accountId: acc.id, attachmentUrl: href, attachmentType: meta.kind === 'audio' ? 'audio' : meta.kind, attachmentName: cut(meta.name, 200) };
  const cap = cut(String(o.caption || '').trim(), 2000);
  if (cap) payload.message = cap;
  /* WhatsApp only renders a voice note for .ogg/Opus mono; anything else is delivered as plain audio
     rather than failing, and the reply says which one happened. */
  const isVoice = o.voice === true || o.voice_note === true;
  if (isVoice && meta.kind === 'audio' && /ogg|opus/i.test(meta.mime)) payload.voiceNote = true;
  const key = cut(o.idempotency_key || ('siddhi-m-' + crypto.createHash('md5').update(meta.id + '|' + chatId + '|' + Date.now()).digest('hex')), 120);
  const r = await zernio.send('/inbox/conversations/' + encodeURIComponent(chatId) + '/messages', { method: 'POST', body: payload, timeoutMs: SEND_TIMEOUT_MS, headers: { 'Idempotency-Key': key } });
  if (!r.ok) {
    const text = String(r.error || '');
    /* The "reachable without a login" advice only applies to the fallback link we host ourselves; a URL
       the gateway published itself is not our problem to explain. */
    const hint = !staged.ok && /attachment_fetch_failed|fetch|invalid|422/i.test(String(r.status) + ' ' + text) ? ' The file link could not be opened by WhatsApp: it must be reachable from the internet without a login.' : '';
    return { ok: false, status: r.status, code: cut(r.code || r.platformCode || '', 40), error: cut(text || 'the gateway refused this file', 300) + hint, chat_id: chatId };
  }
  const data = (r.json && (r.json.data || r.json)) || {};
  const msgId = cut(data.messageId || data.id || '', 96);
  try { await qBig(`update siddhi_wa_files set last_used_at = now() where id = '${qq(meta.id)}'`); } catch {}
  if (q && msgId) {
    try { await qBig(`insert into siddhi_wa_messages(id, thread_id, from_me, body, at, kind, ack, delivery_status, media)
      values ('${qq(msgId)}', '${qq(chatId)}', true, ${lit(cap)}, now(), ${lit(meta.kind)}, 0, 'pending', ${jsonLit({ url: staged.ok ? href : '', mimetype: meta.mime, filename: meta.name, kind: meta.kind, size: meta.bytes })})
      on conflict (id) do update set ack = 0, delivery_status = 'pending'`); } catch {}
  }
  await note('send_media', chatId, { file: meta.name, kind: meta.kind, bytes: meta.bytes, id: msgId, voice: payload.voiceNote === true, hosted: staged.ok === true, reused: staged.reused === true });
  stateCache = { at: 0, data: null };
  return { ok: true, source: 'zernio', chat_id: chatId, message_id: msgId, id: msgId, media_id: meta.id, name: meta.name, kind: meta.kind, bytes: meta.bytes, voice: payload.voiceNote === true, hosted: staged.ok === true, delivery_status: 'pending' };
}

/* A person who has never written to us has no conversation to reply inside, so the first message to a
   fresh number is an opening: a template (the only thing Meta allows cold) or, when the WABA is
   eligible, a Direct Send utility message. */
async function openPhone(phone, input) {
  const acc = await account();
  if (!acc.ok) return { ok: false, reason: acc.reason, error: acc.error };
  const digits = cut(String(phone || '').replace(/[^\d]/g, ''), 20);
  if (!PHONE.test(digits)) return { ok: false, error: 'That is not a usable WhatsApp number: country code, then digits, no spaces.' };
  const o = input || {};
  const body = { accountId: acc.id, participantId: digits };
  if (o.template) {
    /* POST /v1/inbox/conversations takes the template FLAT (templateName / templateLanguage /
       templateParams) — the nested `template.elements` shape is the one for an existing conversation.
       Mixing them is a Meta 131042 on a cold open. */
    body.templateName = cut(o.template, 120);
    body.templateLanguage = cut(o.language || 'en_US', 12);
    const params = list(o.vars || o.params || o.templateParams).map((v) => cut(v, 200)).filter((v) => v.length);
    if (params.length) body.templateParams = params;
  } else if (o.message) {
    body.message = cut(o.message, 2000);
    body.category = 'utility';
  } else return { ok: false, error: 'Nothing to send: pick an approved template or write the opening line.' };
  const r = await zernio.send('/inbox/conversations', { method: 'POST', body, timeoutMs: SEND_TIMEOUT_MS, headers: { 'Idempotency-Key': cut(o.idempotencyKey || ('siddhi-o-' + crypto.createHash('md5').update(digits + '|' + JSON.stringify(body)).digest('hex')), 120) } });
  if (!r.ok) return { ok: false, status: r.status, code: cut(r.code || r.platformCode || '', 40), error: cut(r.error || 'the gateway refused this opener', 300), needs_template: /TEMPLATE_REQUIRED|131047/i.test(String(r.code || '') + ' ' + String(r.error || '')) };
  const data = (r.json && (r.json.data || r.json)) || {};
  const cid = cut(data.conversationId || data.id || (data.conversation && data.conversation.id) || '', 64);
  /* A cold opener is exactly the outreach first touch the pinned file belongs to. */
  const policy = cid ? await outreachPolicy() : null;
  const extra = policy ? await attachOutreach(cid, policy) : null;
  stateCache = { at: 0, data: null };
  return Object.assign({
    ok: true,
    conversation_id: cid,
    message_id: cut(data.messageId || '', 96),
    delivery_status: cut(String(data.deliveryStatus || 'pending'), 24),
  }, extra || {});
}

async function markRead(chatId) {
  const acc = await account();
  if (!acc.ok) return { ok: false, error: acc.error };
  if (!CONVERSATION_ID.test(String(chatId || ''))) return { ok: false, error: 'unknown thread' };
  const r = await zernio.send('/inbox/conversations/' + encodeURIComponent(chatId) + '/read', { method: 'POST', body: { accountId: acc.id }, timeoutMs: 20_000 });
  if (!r.ok) return { ok: false, status: r.status, error: cut(r.error || 'WhatsApp did not confirm the read', 200) };
  if (q) { try { await qBig(`update siddhi_wa_threads set unread = 0, updated_at = now() where id = '${qq(chatId)}'`); } catch {} }
  return { ok: true, marked: true };
}
async function typing(chatId, on) {
  if (on === false) return { ok: true, shown: false, off: true };
  const acc = await account();
  if (!acc.ok) return { ok: false, error: acc.error };
  if (!CONVERSATION_ID.test(String(chatId || ''))) return { ok: false, error: 'unknown thread' };
  const r = await zernio.send('/inbox/conversations/' + encodeURIComponent(chatId) + '/typing', { method: 'POST', body: { accountId: acc.id }, timeoutMs: 15_000 });
  const data = (r.json && (r.json.data || r.json)) || {};
  /* Best-effort by contract: the endpoint answers 200 even when the platform call failed, so the
     boolean is the only truth here. Meta also needs a recent inbound message, and the indicator marks
     that message read as a side-effect — the panel must not present that as a private action. */
  return { ok: r.ok, shown: data.success === true, marks_read: true, error: r.ok ? null : cut(r.error || 'the indicator was not delivered', 160) };
}

/* Thread control is Meta's own handover: take = we answer, release = the automated agent does. It also
   has a local mirror, because Meta can refuse on a number whose automation is not configured, and the
   autopilot must still respect the owner's decision either way. */
async function takeover(action, chatId) {
  const acc = await account();
  if (!acc.ok) return { ok: false, error: acc.error };
  const id = cut(String(chatId || '').trim(), 64);
  if (!CONVERSATION_ID.test(id)) return { ok: false, error: 'Pick a real conversation first.' };
  /* The chat tool's verbs are mute/unmute/trigger, and they have to land on the right side of this
     handover: an unmute or a trigger means the agent answers, a mute means a human does. */
  const want = /^(auto|release|agent|bot|trigger|unmute)$/i.test(String(action || '')) ? 'release' : 'take';
  const r = await zernio.send('/inbox/conversations/' + encodeURIComponent(id) + '/thread-control', { method: 'POST', body: { accountId: acc.id, action: want }, timeoutMs: 20_000 });
  const flags = (await flag('wa.controls')) || {};
  flags[id] = { mode: want, at: new Date().toISOString() };
  await setFlag('wa.controls', flags);
  if (q) { try { await qBig(`update siddhi_wa_threads set control = ${lit(want === 'take' ? 'app' : 'ai_agent')}, updated_at = now() where id = '${qq(id)}'`); } catch {} }
  await note('takeover', id, { action: want, gateway: r.ok ? 'accepted' : cut(r.error || 'refused', 120) });
  stateCache = { at: 0, data: null };
  if (!r.ok) return { ok: true, mode: want, chat_id: id, gateway_applied: false, gateway_error: cut(r.error || 'the platform declined this handover', 200), note: 'SIDDHI will honour this choice for auto-replies either way.' };
  return { ok: true, mode: want, chat_id: id, gateway_applied: true };
}

/* There is no session to start or stop on this line: the number is authorised through SIDDHI CONNECT and
   Meta holds the connection. A restart would be a provider re-auth the owner performs in a browser, so
   the action says where it actually happens instead of pretending to do it. */
async function session(action) {
  const act = cut(String(action || 'status').toLowerCase(), 24);
  const s = await state(true);
  if (act === 'status' || act === 'probe' || !act) {
    const n = s.number || {};
    return {
      ok: s.ok, status: s.session.status, transport: 'zernio', number: s.number, account: s.account, error: s.ok ? null : s.error,
      detail: s.ok
        ? `${n.can_send || 'UNKNOWN'} · quality ${n.quality || 'unknown'} · tier ${n.limit_tier || 'unknown'}`
          + (s.session.capping ? ' · the number is at its messaging cap' : ' · under the cap')
        : (s.error || 'the gateway did not answer'),
    };
  }
  return {
    ok: false, status: 200, action: act, transport: 'zernio',
    error: 'The official WhatsApp line has no session to ' + act + ' from here — it is authorised by you under SIDDHI CONNECT and held by Meta. Disconnect and reconnect there if the number needs re-authorising.',
    connect_path: '/app → Connectors → WhatsApp Business',
  };
}

/* ── attachments the owner pins to the outreach flow ── */
async function attachments() {
  if (!q) return { ok: false, error: 'the database is not reachable from this process', files: [] };
  try {
    const r = await q(`select id || chr(9) || coalesce(name,'') || chr(9) || coalesce(mime,'') || chr(9) || coalesce(kind,'') || chr(9) || coalesce(bytes::text,'0') || chr(9) || created_at::text || chr(9) || coalesce(last_used_at::text,'') from siddhi_wa_files order by created_at desc limit 60`);
    const files = rowsOf(r).map((l) => {
      const p = l.split('\t');
      return { id: cut(p[0], 64), name: cut(p[1], 200), mime: cut(p[2], 120), kind: cut(p[3], 12), bytes: Number(p[4]) || 0, created_at: p[5] || '', last_used_at: p[6] || '' };
    });
    const policy = await flag('wa.outreach_attachment');
    const pinnedId = String((policy && policy.file_id) || '');
    return {
      ok: true,
      files: files.map((f) => Object.assign({}, f, { pinned: pinnedId === f.id && policy.enabled === true })),
      policy: policy || { enabled: false, file_id: '' },
    };
  } catch (e) { return { ok: false, error: cut(String(e.message || e), 200), files: [] }; }
}
async function pinAttachment(opts) {
  const o = opts || {};
  const fileId = cut(String((o.id || o.file_id || o.media_id) || '').trim(), 64);
  const meta = await fileMeta(fileId);
  if (!meta) return { ok: false, error: 'That file is not on the server.' };
  const next = {
    enabled: o.on === false ? false : true, file_id: meta.id, name: meta.name, mime: meta.mime, kind: meta.kind,
    bytes: meta.bytes, scope: o.scope === 'all' ? 'all' : 'outreach', note: cut(String(o.note || '').trim(), 400),
    pinned_at: new Date().toISOString(),
  };
  await setFlag('wa.outreach_attachment', next);
  await logHeal('wa.attachment.pin', 'outreach attachment pinned', { id: meta.id, name: meta.name });
  return { ok: true, policy: { enabled: true, file_id: meta.id, name: meta.name } };
}
async function toggleAttachment(on) {
  const cur = (await flag('wa.outreach_attachment')) || {};
  const next = Object.assign({}, cur, { enabled: on === true });
  await setFlag('wa.outreach_attachment', next);
  await logHeal('wa.attachment.toggle', 'outreach attachment ' + (next.enabled ? 'on' : 'off'), next);
  return { ok: true, policy: next };
}
async function removeAttachment(fileId) {
  const meta = await fileMeta(fileId);
  if (!meta) return { ok: false, error: 'That file is not on the server.' };
  try { await qBig(`delete from siddhi_wa_files where id = '${qq(fileId)}'`); } catch {}
  const cur = (await flag('wa.outreach_attachment')) || {};
  if (cur.file_id === meta.id) await setFlag('wa.outreach_attachment', { enabled: false, file_id: '' });
  await logHeal('wa.attachment.remove', 'outreach attachment removed', { id: meta.id, name: meta.name });
  return { ok: true, removed: meta.id };
}
/* The pinned outreach file has to be honoured by the sends themselves, otherwise the studio is showing a
   policy nothing obeys. scope=outreach attaches on a cold first touch only; scope=all also attaches to a
   reply. Both are one extra gateway call after the message the owner already tapped, and a failure here is
   reported on the send instead of being swallowed — a missing proposal PDF must be visible. */
async function outreachPolicy() {
  const cur = (await flag('wa.outreach_attachment')) || {};
  const id = cut(String(cur.file_id || ''), 64);
  if (cur.enabled !== true || !FILE_ID.test(id)) return null;
  return { id, scope: cur.scope === 'all' ? 'all' : 'outreach', note: cut(String(cur.note || ''), 400), name: cut(String(cur.name || ''), 200) };
}
/* One stored policy, two readers with two vocabularies — the agent context speaks filename/on, the studio
   speaks file_id/name/enabled. The view carries both spellings so neither reader renders a blank. */
function attachmentView(cur) {
  if (!cur || !cur.file_id) return null;
  const on = cur.enabled !== false;
  return {
    id: cut(String(cur.file_id), 64), file_id: cut(String(cur.file_id), 64), name: cut(String(cur.name || ''), 200),
    filename: cut(String(cur.name || ''), 200), mime: cut(String(cur.mime || ''), 120), kind: cut(String(cur.kind || ''), 12) || 'file',
    bytes: Number(cur.bytes) || 0, enabled: on, on: on, scope: cur.scope === 'all' ? 'all' : 'outreach',
    note: cut(String(cur.note || ''), 400), pinned_at: String(cur.pinned_at || ''),
  };
}
async function attachOutreach(chatId, policy) {
  if (!policy) return null;
  const r = await sendMedia({ chat_id: chatId, media_id: policy.id, caption: policy.note || '' });
  return r.ok
    ? { attached: policy.id, name: policy.name, message_id: r.message_id }
    : { attached: null, name: policy.name, attachment_error: cut(r.error || 'the file was not delivered', 200) };
}

/* ── the chunked composer upload: the edge clamps one JSON body to 4 MiB, so the browser sends pieces
   and the server holds them until commit, exactly as the WAHA line did. ── */
const UPLOADS = new Map();
function uploadStart(opts) {
  const o = opts || {};
  const name = cut(String(o.name || 'attachment').replace(/[\\/]/g, '_'), 160);
  const size = Number(o.size) || 0;
  if (!size || size > FILE_MAX) return { ok: false, error: 'the file must be between 1 byte and ' + Math.round(FILE_MAX / 1048576) + ' MB' };
  const id = crypto.randomBytes(16).toString('hex');
  UPLOADS.set(id, { id, name, mime: cut(String(o.mime || 'application/octet-stream'), 120), size, parts: [], got: 0, next: 0, at: Date.now() });
  return { ok: true, upload_id: id, chunk_bytes: CHUNK_BYTES, chunks: Math.ceil(size / CHUNK_BYTES) };
}
/* Chunks are applied in order and out-of-order is refused, because "assembled 91% of the file" is a
   corrupt attachment that still opens in WhatsApp — the worst possible failure for a proposal. */
function uploadChunk(opts) {
  const up = UPLOADS.get(String((opts && opts.upload_id) || ''));
  if (!up) return { ok: false, error: 'upload not found — start it again' };
  const seq = Number(opts.seq);
  if (!Number.isInteger(seq) || seq !== up.next) return { ok: false, error: 'chunk ' + up.next + ' was expected, got ' + seq + ' — restart the upload' };
  const raw = String(opts.data || '');
  if (raw.length > 64_000) return { ok: false, error: 'chunk too large' };
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length) return { ok: false, error: 'chunk could not be decoded' };
  if (up.got + buf.length > FILE_MAX) return { ok: false, error: 'file exceeded ' + Math.round(FILE_MAX / 1048576) + ' MB' };
  up.parts.push(buf);
  up.got += buf.length;
  up.next += 1;
  return { ok: true, upload_id: up.id, got: up.got, size: up.size, next: up.next, done: up.got >= up.size };
}
async function uploadCommit(opts) {
  const up = UPLOADS.get(String((opts && opts.upload_id) || ''));
  if (!up) return { ok: false, error: 'upload not found — start it again' };
  const buf = Buffer.concat(up.parts);
  UPLOADS.delete(up.id);
  if (!buf.length) return { ok: false, error: 'No bytes arrived. Re-attach the file.' };
  if (buf.length !== up.size) return { ok: false, error: 'the file arrived incomplete (' + buf.length + ' of ' + up.size + ' bytes) — send it again' };
  if (!qBig) return { ok: false, error: 'the database is not reachable, so the file cannot be held' };
  /* Checked at commit, not at send: a file WhatsApp can never receive should not occupy a row, and the
     owner learns the limit while the file picker is still open instead of after tapping send. */
  const typeProblem = gwTypeProblem({ mime: up.mime, name: up.name });
  if (typeProblem) return { ok: false, error: typeProblem };
  const kind = kindOf(up.mime, up.name);
  const id = crypto.createHash('md5').update(up.name + '.' + buf.length + '.' + up.at).digest('hex').slice(0, 24);
  try {
    await qBig(`insert into siddhi_wa_files(id, name, mime, kind, bytes, b64, created_at)
      values ('${qq(id)}', ${lit(up.name)}, ${lit(up.mime)}, ${lit(kind)}, ${buf.length}, '${buf.toString('base64')}', now())
      on conflict (id) do update set name = excluded.name, mime = excluded.mime, kind = excluded.kind, bytes = excluded.bytes, b64 = excluded.b64, created_at = now()`);
  } catch (e) { return { ok: false, error: 'the file could not be stored: ' + cut(String(e.message || e), 160) }; }
  void qBig(`delete from siddhi_wa_files where created_at < now() - interval '30 days' and last_used_at is null`).catch(() => {});
  return { ok: true, upload_id: up.id, media_id: id, id, name: up.name, mime: up.mime, bytes: buf.length, kind };
}
function uploadSweep() {
  const now = Date.now();
  for (const [k, v] of UPLOADS) if (now - v.at > 30 * 60_000) UPLOADS.delete(k);
}

/* Inbound media: the gateway hands a gateway-relative path, so the bytes are pulled here with the same
   bearer key and handed to the browser as a data URL. Trust is DB-backed, not caller-backed: the path
   must already exist on a message row this server mirrored. A browser can therefore never point this
   fetcher at an address of its own choosing. */
async function mediaAsset(opts) {
  const o = opts || {};
  const id = cut(String(o.id || '').trim(), 64);
  if (FILE_ID.test(id)) {
    const meta = await fileMeta(id);
    const buf = await fileBytes(id);
    if (!meta || !buf) return { ok: false, error: 'That file is no longer on the server.' };
    return { ok: true, mime: meta.mime || 'application/octet-stream', bytes: meta.bytes, kind: meta.kind, filename: meta.name, source: 'local', data_url: 'data:' + (meta.mime || 'application/octet-stream') + ';base64,' + buf.toString('base64') };
  }
  let target = String(o.url || '').trim();
  if (!target && id && CONVERSATION_ID.test(id) === false) target = id;
  if (!target && /^[a-f0-9]{24,96}$/.test(String(o.message_id || ''))) {
    try {
      const r = await q(`select coalesce(media->>'url','') from siddhi_wa_messages where id = '${qq(o.message_id)}'`);
      target = rowsOf(r)[0] || '';
    } catch {}
  }
  const known = await zernio.mediaHref(target);
  if (!known) return { ok: false, error: 'Only a file from this chat can be opened here.' };
  if (q) {
    /* The path has to be something the gateway already gave us inside a mirrored message. */
    try {
      const r = await q(`select 1 from siddhi_wa_messages where media->>'url' = ${lit(target)} limit 1`);
      if (!rowsOf(r).length) return { ok: false, error: 'That file is not on any message this server has seen.' };
    } catch { return { ok: false, error: 'the file reference could not be checked against the message log' }; }
  }
  const r = await zernio.media(target, Math.min(Number(o.max_bytes) || PREVIEW_MAX, 16 * 1024 * 1024));
  if (!r.ok) {
    /* Meta keeps inbound media in its own store for a limited window and then drops it for good — a
       400 here is not a retry-able fault, and saying so stops the panel spinning on a dead file. */
    const gone = r.status === 400 || r.status === 404;
    return { ok: false, too_big: r.too_big === true, bytes: r.bytes || 0, mime: r.mime || '', gone, error: cut(gone ? 'Meta no longer holds this file — inbound media expires after a few days.' : (r.error || 'the file could not be opened'), 200) };
  }
  const name = cut(String(o.filename || ''), 200);
  return { ok: true, mime: r.mime, bytes: r.bytes, kind: kindOf(r.mime, name), filename: name, source: 'zernio', data_url: 'data:' + r.mime + ';base64,' + r.buf.toString('base64') };
}

/* ── the one snapshot: the dashboard card, the inbox header and the agent all read this ── */
let stateCache = { at: 0, data: null };
async function state(force) {
  if (!force && stateCache.data && Date.now() - stateCache.at < STATE_TTL_MS) return stateCache.data;
  const acc = await account();
  const autopilot = (await flag('wa.autopilot')) || { enabled: false, autosend: false, delay_seconds: 120, tone: 'hinglish' };
  const halt = (await flag('wa.halt')) || {};
  if (!acc.ok) {
    const out = {
      ok: false, source: 'zernio', reason: acc.reason, error: acc.error, generated_at: new Date().toISOString(),
      autopilot, session: { status: 'DISCONNECTED', capping: false, timelock: null }, engine: engineShape(halt),
      traffic: trafficShape(0, 0, 0, 0, 0), recent: [], chats: [], outreach_attachment: null, problems: [acc.error],
    };
    stateCache = { at: Date.now(), data: out };
    return out;
  }
  const [info, convs] = await Promise.all([
    gw('/whatsapp/number-info?accountId=' + encodeURIComponent(acc.id)),
    gw('/inbox/conversations?' + new URLSearchParams({ accountId: acc.id, limit: '100', sortOrder: 'desc' })),
  ]);
  const phone = (info.ok && (info.body.phone || info.body)) || {};
  /* Meta puts the sending rights inside health_status, not beside the profile fields: read live 28 Nov,
     number-info answers phone.health_status.can_send_message. A missing field here is the difference
     between "LIMITED — approve the display name" and a panel that quietly says UNKNOWN. */
  const health = (phone.health_status && typeof phone.health_status === 'object') ? phone.health_status : {};
  const canSend = cut(health.can_send_message || phone.can_send_message || phone.canSendMessage || '', 24).toUpperCase();
  const threadsRaw = convs.ok ? list(convs.body && (convs.body.data || convs.body.conversations)).map(threadRow) : [];
  const unread_threads = threadsRaw.filter((t) => t.unread > 0).length;
  const unread_messages = threadsRaw.reduce((a, t) => a + (t.unread || 0), 0);
  /* Claimable = a person is waiting and nobody has answered last. That is the number the operator acts
     on; unread badges alone hid threads where the last message was ours. */
  const claimable = threadsRaw.filter((t) => !t.last_from_me && t.unread > 0).length;
  let today = { out: 0, replies: 0, last_in: null, last_out: null, dead: 0, events: 0 };
  if (q) {
    try {
      const r = await q(`select
        coalesce(sum(case when from_me and at >= date_trunc('day', now()) then 1 else 0 end),0) || chr(9) ||
        coalesce(sum(case when not from_me and at >= date_trunc('day', now()) then 1 else 0 end),0) || chr(9) ||
        coalesce(max(case when from_me then at end)::text,'') || chr(9) ||
        coalesce(max(case when not from_me then at end)::text,'') || chr(9) ||
        coalesce(sum(case when delivery_status = 'failed' and at >= date_trunc('day', now()) then 1 else 0 end),0) || chr(9) ||
        coalesce((select count(*) from siddhi_wa_events where at >= now() - interval '24 hours'),0)
        from siddhi_wa_messages where at >= now() - interval '7 days'`);
      const p = rowsOf(r)[0] ? rowsOf(r)[0].split('\t') : [];
      today = {
        out: Number(p[0]) || 0, replies: Number(p[1]) || 0,
        last_out: p[2] ? Date.parse(p[2].replace(' ', 'T') + (/\+/.test(p[2]) ? '' : 'Z')) : null,
        last_in: p[3] ? Date.parse(p[3].replace(' ', 'T') + (/\+/.test(p[3]) ? '' : 'Z')) : null,
        dead: Number(p[4]) || 0, events: Number(p[5]) || 0,
      };
    } catch {}
  }
  const attachment = await flag('wa.outreach_attachment');
  const problems = [];
  if (!convs.ok) problems.push(cut(convs.error || 'the inbox could not be read', 200));
  if (!info.ok) problems.push(cut(info.error || 'the number state could not be read', 200));
  if (canSend && canSend !== 'AVAILABLE') problems.push('Meta reports this number can send ' + canSend.toLowerCase() + (phone.name_status && !/approved/i.test(phone.name_status) ? ' because the display name is still ' + cut(phone.name_status, 40).toLowerCase() : '') + '. Approve the business display name in Meta Business Manager to lift it.');
  if (cut(phone.code_verification_status || '', 24).toUpperCase() === 'NOT_VERIFIED') problems.push('This number has not finished Meta verification yet, so cold outreach is limited.');
  const out = {
    ok: convs.ok || info.ok, source: 'zernio', line: 'official WhatsApp Business',
    generated_at: new Date().toISOString(),
    account: { id: acc.id, label: acc.name, others: acc.others },
    number: {
      display: cut(phone.display_phone_number || phone.displayPhoneNumber || '', 40),
      verified_name: cut(phone.verified_name || phone.verifiedName || '', 120),
      quality: cut(phone.quality_rating || phone.qualityRating || '', 24).toUpperCase(),
      limit_tier: cut(phone.messaging_limit_tier || phone.limit_tier || '', 24),
      can_send: canSend || 'UNKNOWN', name_status: cut(phone.name_status || '', 32),
      code_verification: cut(phone.code_verification_status || '', 32),
      throughput: cut((phone.throughput && phone.throughput.level) || '', 24),
    },
    autopilot,
    session: { status: convs.ok ? 'WORKING' : 'DISCONNECTED', capping: /LIMITED|NONE/.test(canSend), timelock: null, transport: 'zernio' },
    engine: engineShape(halt),
    traffic: Object.assign(trafficShape(threadsRaw.length, unread_threads, claimable, unread_messages, today.dead), {
      out_today: today.out, replies_today: today.replies, last_inbound_at: today.last_in, last_outbound_at: today.last_out,
      dead_lettered_24h: today.dead, events_24h: today.events,
    }),
    recent: threadsRaw.slice(0, 8).map((t) => ({ chat_id: t.id, name: t.name, unread: t.unread, at: t.last_at, last_body: t.last_body, from_me: t.last_from_me })),
    chats: threadsRaw.slice(0, 12).map((t) => ({ chat_id: t.id, name: t.name, unread: t.unread })),
    outreach_attachment: attachmentView(attachment),
    problems,
  };
  stateCache = { at: Date.now(), data: out };
  return out;
}
function engineShape(halt) {
  return {
    name: 'siddhi-api (zernio)', halted: halt.halted === true, halt_reason: cut(halt.reason || '', 200),
    delay_seconds: Number(halt.delay_seconds) || 120, cap: Number(halt.cap) || 100,
    opt_out: Boolean(halt.opt_out), transport: 'zernio',
  };
}
function trafficShape(threads, unread_threads, claimable, unread_messages, dead) {
  /* waiting_threads is the panel's name for "a person is waiting and our reply is not the last word". */
  return { threads, unread_threads, claimable_threads: claimable, waiting_threads: claimable, unread_messages, queue: 0, dead_lettered_24h: dead };
}

/* Two id shapes travel through this line: a Zernio conversation id, and bare digits for a number that has
   not been messaged yet. Anything else is refused here rather than sent to the gateway and misread there. */
function asChatId(v) {
  const s = String(v == null ? '' : v).trim();
  if (CONVERSATION_ID.test(s)) return s;
  const d = s.replace(/[^\d]/g, '');
  return PHONE.test(d) ? d : '';
}

/* ── auto-reply: the decision lives here now, so it never depends on lead-engine being up ── */
async function setAutopilot(on, opts) {
  const o = opts || {};
  const cur = (await flag('wa.autopilot')) || {};
  const delay = Number(o.delay_seconds);
  const next = Object.assign({}, cur, {
    enabled: on === true, autosend: o.autosend === true,
    delay_seconds: Number.isFinite(delay) ? Math.min(3600, Math.max(0, Math.round(delay))) : (Number(cur.delay_seconds) || 120),
    tone: cut(o.tone || cur.tone || 'hinglish', 24), updated_at: new Date().toISOString(),
  });
  await setFlag('wa.autopilot', next);
  await logHeal('wa.autopilot', 'auto-reply ' + (next.enabled ? 'ON' : 'OFF') + (next.autosend ? ' + autosend' : ' (drafts)'), { delay: next.delay_seconds, tone: next.tone });
  return { ok: true, autopilot: next };
}

/* Tap Law: with autosend off — the default — an inbound message becomes a staged draft in the Approvals
   queue. Nothing reaches a customer until the owner releases it. */
async function syncTick(deps) {
  const acc = await account();
  if (!acc.ok) return { ok: false, reason: acc.reason };
  const autopilot = (await flag('wa.autopilot')) || {};
  const since = (await flag('wa.sync')) || {};
  const qs = new URLSearchParams({ accountId: acc.id, limit: String(THREADS_MAX), sortOrder: 'desc' });
  if (since.updated_since) qs.set('updatedSince', String(since.updated_since));
  const r = await gw('/inbox/conversations?' + qs.toString());
  if (!r.ok) return { ok: false, error: cut(r.error || 'the inbox could not be reconciled', 200) };
  const body = r.body || {};
  const items = list(body.data || body.conversations).map(threadRow);
  void mirrorThreads(items);
  const next = (body.sync && body.sync.nextUpdatedSince) || new Date().toISOString();
  await setFlag('wa.sync', { updated_since: next, at: new Date().toISOString(), threads: items.length });
  const d = deps || {};
  let drafted = 0;
  if (autopilot.enabled === true && items.length) {
    for (const t of items.filter((x) => x.unread > 0 && !x.last_from_me).slice(0, 5)) {
      try {
        const controls = (await flag('wa.controls')) || {};
        if (controls[t.id] && controls[t.id].mode === 'take') continue;
        const line = await messages(t.id, 12);
        if (!line.ok) continue;
        const last = (line.messages || []).filter((m) => !m.from_me).slice(-1)[0];
        if (!last) continue;
        if (last.sent_via === 'siddhi_autopilot' || last.sent_via === 'siddhi_draft') continue;
        const msg = await (d.draft ? d.draft(t, last) : Promise.resolve(null));
        if (msg) drafted++;
      } catch {}
    }
  }
  return { ok: true, threads: items.length, changed: items.length, drafted, autosend: autopilot.autosend === true };
}

async function heal(apply) {
  const s = await state(true);
  const advice = [];
  if (s.session.status !== 'WORKING') advice.push('the WhatsApp line is not answering — reconnect the official number under SIDDHI CONNECT (owner action, it never happens by itself)');
  if (s.engine.halted) advice.push('lift the send halt before anything can go out');
  if (s.autopilot.enabled !== true) advice.push('auto-reply is OFF — flip it on to let Siddhi answer after the ' + (s.autopilot.delay_seconds || 120) + 's delay');
  if (s.autopilot.enabled === true && s.autopilot.autosend !== true) advice.push('auto-reply is drafting, not sending: release each reply in Approvals, or switch autosend on deliberately');
  if (s.traffic.dead_lettered_24h > 0) advice.push(s.traffic.dead_lettered_24h + ' message(s) failed today — read the reason in the thread before retrying');
  for (const p of s.problems) advice.push(p);
  const out = { ok: true, applied: apply === true, at: new Date().toISOString(), found: [], fixed: [], notes: [], advice, problems: s.problems, session: s.session, source: 'zernio' };
  await logHeal('wa.heal', apply === true ? 'repair applied' : 'repair check', { problems: s.problems, advice: advice.slice(0, 6) });
  return out;
}

module.exports = {
  init, ensureSchema, state, threads, messages, send, sendMedia, openPhone, markRead, typing, takeover,
  session, setAutopilot, heal, attachments, pinAttachment, toggleAttachment, removeAttachment,
  uploadStart, uploadChunk, uploadCommit, uploadSweep, mediaAsset, fileMeta, fileBytes, signFile, verifyFile,
  syncTick, flag, setFlag, ackOf, kindOf, account, asChatId, gw, stageOnGateway, CONVERSATION_ID, FILE_ID, PHONE, FILE_MAX,
};
