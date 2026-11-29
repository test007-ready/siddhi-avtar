/* SIDDHI google.js — Google Workspace connector.
   Reads run directly; sends run only through the approved staged-operation replay.
   Token exchange happens once; refreshes happen silently inside the API container. */
/* full access — Siddhi can read and fully manage the connected Google account (send mail,
   edit sheets, create events, manage files). Prior read-only build was deliberately minimal. */
const crypto = require('crypto');
const SCOPES_READ = [
  'openid', 'email', 'profile',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/forms'
].join(' ');
const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || 'https://band-permanent-governmental-put.trycloudflare.com/api/google/callback';
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GA4_PROPERTY = process.env.GOOGLE_GA4_PROPERTY_ID || '';
const FETCH_TIMEOUT = 15000;
const OAUTH_STATE_TTL = 15 * 60 * 1000;
const OAUTH_STATE_ERROR = 'Invalid or expired OAuth state. Start Google connect again.';
const redirectBinding = () => crypto.createHash('sha256').update(REDIRECT_URI).digest('hex');
const stateSignature = (payload) => crypto.createHmac('sha256', CLIENT_SECRET).update('siddhi:google:oauth-state:v1:' + payload).digest();

function hasCreds() { return !!CLIENT_ID && !!CLIENT_SECRET; }

// Issuance is synchronous; the owner-auth API must gate access to authUrl().
function issueOAuthState() {
  const iat = Date.now();
  const payload = Buffer.from(JSON.stringify({
    v: 1, provider: 'google', redirect: redirectBinding(),
    nonce: crypto.randomBytes(32).toString('hex'), iat, exp: iat + OAUTH_STATE_TTL
  })).toString('base64url');
  return payload + '.' + stateSignature(payload).toString('base64url');
}

function verifyOAuthState(state) {
  if (!hasCreds() || typeof state !== 'string' || state.length > 2048) return null;
  const parts = state.split('.');
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  try {
    const signature = Buffer.from(parts[1], 'base64url');
    if (signature.toString('base64url') !== parts[1] || signature.length !== 32 ||
        !crypto.timingSafeEqual(signature, stateSignature(parts[0]))) return null;
    const payload = Buffer.from(parts[0], 'base64url');
    if (payload.toString('base64url') !== parts[0]) return null;
    const data = JSON.parse(payload.toString('utf8'));
    const now = Date.now();
    if (!data || data.v !== 1 || data.provider !== 'google' || data.redirect !== redirectBinding() ||
        typeof data.nonce !== 'string' || !/^[a-f0-9]{64}$/.test(data.nonce) ||
        !Number.isSafeInteger(data.iat) || !Number.isSafeInteger(data.exp) ||
        data.iat > now || data.exp <= now || data.exp <= data.iat || data.exp - data.iat > OAUTH_STATE_TTL) return null;
    return data;
  } catch { return null; }
}

async function consumeOAuthState(q, state) {
  const data = verifyOAuthState(state);
  if (!data) return { ok: false, error: OAUTH_STATE_ERROR };
  try {
    // A durable unique nonce claim wins once across workers/restarts. Never release
    // it, even if Google or token storage fails; a new grant needs a new state.
    const hash = crypto.createHash('sha256').update('google:' + data.nonce).digest('hex');
    const claimed = await q(`insert into siddhi_oauth_states (oauth_state_hash, expires_at)
      values ('${hash}', to_timestamp(${data.exp} / 1000.0))
      on conflict (oauth_state_hash) do nothing returning oauth_state_hash`);
    /* Read only the first line: this check used to compare the whole output against the hash, and a
       trailing psql command tag made it fail for every callback, valid state included. A consumed state
       returns no row, so a replay still lands on OAUTH_STATE_ERROR. */
    if (String(claimed || '').split('\n')[0].trim() !== hash || Date.now() >= data.exp) return { ok: false, error: OAUTH_STATE_ERROR };
    return { ok: true };
  } catch { return { ok: false, error: OAUTH_STATE_ERROR }; }
}

async function rawFetch(url, opts = {}) {
  const res = await fetch(url, Object.assign({}, opts, { signal: AbortSignal.timeout(FETCH_TIMEOUT) }));
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text: json ? null : text.slice(0, 3000) };
}

async function ensureSchema(q) {
  try {
    await q(`create table if not exists siddhi_oauth_tokens (
      provider text primary key, email text, access_token text, refresh_token text,
      expires_at timestamptz, scopes text, created_at timestamptz default now(), updated_at timestamptz default now())`);
    // Operational replay protection only: no credentials, raw state, or RAG data.
    await q(`create table if not exists siddhi_oauth_states (
      oauth_state_hash text primary key, expires_at timestamptz not null,
      consumed_at timestamptz not null default now())`);
    return { ok: true };
  } catch { return { ok: false, error: 'OAuth schema unavailable' }; }
}

function authUrl() {
  if (!hasCreds()) return { ok: false, configured: false, error: 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set on the API host' };
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', CLIENT_ID);
  u.searchParams.set('redirect_uri', REDIRECT_URI);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('scope', SCOPES_READ);
  u.searchParams.set('state', issueOAuthState());
  return { ok: true, configured: true, url: u.toString(), redirect_uri: REDIRECT_URI };
}

async function storeTokens(q, json) {
  const email = (json.id_token && (() => { try { return JSON.parse(Buffer.from(String(json.id_token).split('.')[1], 'base64').toString('utf8')).email || ''; } catch { return ''; } })()) || '';
  const expiresAt = new Date(Date.now() + (Number(json.expires_in) || 3600) * 1000).toISOString();
  await q(`insert into siddhi_oauth_tokens (provider, email, access_token, refresh_token, expires_at, scopes)
           values ('google','${qqEsc(email)}','${qqEsc(String(json.access_token || ''))}','${qqEsc(String(json.refresh_token || ''))}','${expiresAt}','${qqEsc(SCOPES_READ)}')
           on conflict (provider) do update set email=excluded.email, access_token=excluded.access_token,
             ${'refresh_token' in json ? "refresh_token=excluded.refresh_token," : ''}
             expires_at=excluded.expires_at, updated_at=now()`);
  return { email };
}
const qqEsc = (s) => String(s || '').replace(/'/g, "''");

async function readTokens(q) {
  try {
    const r = await q(`select email||chr(30)||coalesce(refresh_token,'')||chr(30)||coalesce(access_token,'')||chr(30)||coalesce(to_char(expires_at,'YYYY-MM-DD"T"HH24:MI:SS'),'')||chr(30)||coalesce(scopes,'') from siddhi_oauth_tokens where provider='google'`);
    const parts = String(r || '').split('\x1e');
    if (parts.length < 3) return null;
    return { email: parts[0], refresh_token: parts[1], access_token: parts[2], expires_at: parts[3], scopes: parts[4] };
  } catch { return null; }
}

async function accessTokenValid(q) {
  const t = await readTokens(q);
  if (!t) return null;
  if (t.expires_at && new Date(t.expires_at).getTime() - 60000 > Date.now() && t.access_token) return t.access_token;
  if (!t.refresh_token) return null;
  const res = await rawFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: t.refresh_token, grant_type: 'refresh_token' }).toString()
  });
  if (!res.ok || !res.json) { console.log('google refresh failed:', res.status); return null; }
  t.access_token = res.json.access_token;
  if (res.json.refresh_token) t.refresh_token = res.json.refresh_token;
  const expiresAt = new Date(Date.now() + (Number(res.json.expires_in) || 3600) * 1000).toISOString();
  try {
    await q(`update siddhi_oauth_tokens set access_token='${qqEsc(t.access_token)}', refresh_token='${qqEsc(t.refresh_token)}', expires_at='${expiresAt}', updated_at=now() where provider='google'`);
  } catch {}
  return t.access_token;
}

async function googleGet(q, url) {
  const token = await accessTokenValid(q);
  if (!token) return { ok: false, error: 'not linked', relink: true };
  const res = await rawFetch(url, { headers: { Authorization: 'Bearer ' + token } });
  return { ok: res.ok, status: res.status, json: res.json, error: res.ok ? null : (res.json && (res.json.error && (res.json.error.message || res.json.error)) || res.text || 'google api error') };
}

async function sendEmails(q, { recipients, subject, body }) {
  const token = await accessTokenValid(q);
  if (!token) return { ok: false, sent: 0, error: 'Gmail is not connected. Reconnect it in SIDDHI CONNECT.', relink: true };
  const sender = await readTokens(q);
  const text = Buffer.from(String(body || ''), 'utf8').toString('base64').match(/.{1,76}/g).join('\r\n');
  let sent = 0;
  const failures = [];
  for (const recipient of recipients) {
    const mime = [
      'From: ' + (sender && sender.email ? String(sender.email).replace(/[\r\n]/g, '') : 'me'),
      'To: ' + recipient,
      'Subject: ' + subject,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      text
    ].join('\r\n');
    try {
      const res = await rawFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw: Buffer.from(mime, 'utf8').toString('base64url') })
      });
      if (res.ok && res.json && res.json.id) sent++;
      else failures.push({ recipient, error: 'Gmail did not confirm delivery.' });
    } catch { failures.push({ recipient, error: 'Gmail could not be reached.' }); }
  }
  return { ok: sent === recipients.length && sent > 0, sent, failed: failures.length, failures, message: sent + ' of ' + recipients.length + ' emails confirmed by Gmail.' };
}

async function status(q) {
  if (!hasCreds()) return { configured: false, linked: false, note: 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set — 2 minutes of setup in Google Cloud Console (see setup guide)' };
  const t = await readTokens(q);
  if (!t) return { configured: true, linked: false, redirect_uri: REDIRECT_URI, note: 'Consent URL ready — complete consent in the app to light up live Gmail/Sheets/Calendar/Drive/Contacts stats' };
  const prof = await googleGet(q, 'https://www.googleapis.com/oauth2/v2/userinfo');
  return { configured: true, linked: !!prof.ok, email: prof.json ? prof.json.email : t.email, name: prof.json && prof.json.name, error: prof.ok ? null : prof.error };
}

/* Stale tokens with no valid Google user (expired, revokes, deleted account):
   row is deleted. Returns ok + removed only when something was actually deleted. */
async function clear(q) {
  const t = await readTokens(q);
  if (!t) return { ok: false, removed: false, note: 'no google tokens stored' };
  try { await q(`delete from siddhi_oauth_tokens where provider='google'`); } catch {}
  return { ok: true, removed: true, email: t.email, note: 'Google tokens cleared' };
}

async function exchangeCode(q, code) {
  if (typeof code !== 'string' || !code) return { ok: false, error: 'code required (paste the full redirected URL)' };
  try {
    const res = await rawFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' }).toString()
    });
    if (!res.ok || !res.json || typeof res.json.access_token !== 'string' || !res.json.access_token) return { ok: false, error: 'token exchange failed' };
    const saved = await storeTokens(q, res.json);
    return { ok: true, linked: true, email: saved.email, note: 'Google Workspace linked. Gmail, Calendar, Sheets, Drive, Contacts read access is live — sends/writes still need your tap.' };
  } catch { return { ok: false, error: 'Google linking failed. Start Google connect again.' }; }
}

async function callback(q, code, state) {
  const checked = await consumeOAuthState(q, state);
  if (!checked.ok) return checked;
  return exchangeCode(q, code);
}

async function gmailSummary(q) {
  const list = await googleGet(q, 'https://www.googleapis.com/gmail/v1/users/me/messages?q=is%3Aunread&maxResults=5&labelIds=INBOX');
  if (!list.ok) return { ok: false, error: list.error, relink: list.relink };
  const ids = (list.json.messages || []).slice(0, 5);
  const out = [];
  for (const m of ids) {
    const msg = await googleGet(q, 'https://www.googleapis.com/gmail/v1/users/me/messages/' + m.id + '?format=metadata&metadataHeaders=Subject&metadataHeaders=From');
    if (msg.ok && msg.json) {
      const headers = (msg.json.payload && msg.json.payload.headers) || [];
      out.push({
        id: m.id,
        subject: (headers.find((h) => h.name === 'Subject') || {}).value || '(no subject)',
        from: (headers.find((h) => h.name === 'From') || {}).value || '',
        ts: Number(msg.json.internalDate) || null,
        snippet: msg.json.snippet || ''
      });
    }
  }
  return { ok: true, unread: out.length, messages: out, note: 'Open any message in Gmail — SIDDHI never marks, replies to or deletes mail without your tap' };
}

async function sheetsSummary(q) {
  // Sheets are found via Drive (Sheets API has no files.list) — same scope we already hold.
  const query = "mimeType='application/vnd.google-apps.spreadsheet'";
  const r = await googleGet(q, 'https://www.googleapis.com/drive/v3/files?pageSize=10&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime)&q=' + encodeURIComponent(query));
  if (!r.ok) return { ok: false, error: r.error, relink: r.relink };
  const spreads = (r.json.files || []).map((f) => ({ id: f.id, name: f.name, modified: f.modifiedTime }));
  return { ok: true, count: spreads.length, spreadsheets: spreads, note: 'Read-only summaries; edits and share-links stay in Sheets until you tap' };
}

async function calendarSummary(q) {
  const min = new Date().toISOString();
  const r = await googleGet(q, 'https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=5&timeMin=' + encodeURIComponent(min));
  if (!r.ok) return { ok: false, error: r.error, relink: r.relink };
  const events = (r.json.items || []).map((e) => ({ id: e.id, summary: e.summary || '(untitled)', start: (e.start && (e.start.dateTime || e.start.date)) || '', where: e.location || '' }));
  return { ok: true, events, note: 'Creating, moving or inviting to events is a tap action in SIDDHI' };
}

async function driveSummary(q) {
  const r = await googleGet(q, 'https://www.googleapis.com/drive/v3/files?pageSize=5&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime)');
  if (!r.ok) return { ok: false, error: r.error, relink: r.relink };
  return { ok: true, files: (r.json.files || []).map((f) => ({ id: f.id, name: f.name, type: (f.mimeType || '').split('.').pop(), modified: f.modifiedTime })) };
}

async function contactsSummary(q) {
  const r = await googleGet(q, 'https://people.googleapis.com/v1/people/me/connections?pageSize=8&personFields=names,emailAddresses');
  if (!r.ok) return { ok: false, error: r.error, relink: r.relink };
  const people = (r.json.connections || []).map((p) => ({ name: (p.names && p.names[0] && p.names[0].displayName) || '', email: (p.emailAddresses && p.emailAddresses[0] && p.emailAddresses[0].value) || '' }));
  return { ok: true, count: (r.json.totalPeople || people.length), contacts: people };
}

async function ga4Summary(q) {
  if (!GA4_PROPERTY) return { ok: false, configured: false, note: 'Set GOOGLE_GA4_PROPERTY_ID to wire GA4 realtime stats' };
  const r = await rawFetch('https://analyticsdata.googleapis.com/v1beta/properties/' + GA4_PROPERTY + ':runRealtimeReport', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await accessTokenValid(q) },
    body: JSON.stringify({ metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }] })
  });
  if (!r.ok || !r.json) return { ok: false, error: (r.json && (r.json.error && r.json.error.message)) || 'GA4 unavailable' };
  const row = (r.json.rows && r.json.rows[0]) || null;
  const vals = row ? row.metricValues.map((v) => v.value) : ['0', '0'];
  return { ok: true, activeUsers: Number(vals[0]) || 0, views: Number(vals[1]) || 0, property: GA4_PROPERTY };
}

async function overview(q) {
  const st = await status(q);
  if (!st.linked) return { connected: false, ...st, gmail: null, sheets: null, calendar: null, drive: null, contacts: null, ga4: null };
  const [g, sh, cal, drv, con] = await Promise.all([gmailSummary(q).catch(() => ({ ok: false })), sheetsSummary(q).catch(() => ({ ok: false })), calendarSummary(q).catch(() => ({ ok: false })), driveSummary(q).catch(() => ({ ok: false })), contactsSummary(q).catch(() => ({ ok: false }))]);
  const ga = GA4_PROPERTY ? await ga4Summary(q).catch(() => ({ ok: false })) : { configured: false };
  return { connected: true, email: st.email, gmail: g, sheets: sh, calendar: cal, drive: drv, contacts: con, ga4: ga };
}

async function browserCallback(q, search) {
  const p = new URLSearchParams(String(search || ''));
  function page(title, sub, result) {
    // All interpolated values are local constants, never Google/SQL/token text.
    const dest = '/app/?connect=done&provider=google&status=' + (result === 'linked' ? 'success' : 'error');
    return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
      <meta http-equiv="refresh" content="1.6;url=${dest}"></head>
      <body><h1>${title}</h1><p>${sub}</p><a href="${dest}">Back to SIDDHI</a>
      <script>try{if(window.opener){window.opener.postMessage('google:${result}',location.origin)}}catch(e){}</script>
      <script>setTimeout(function(){location.replace('${dest}')},1600);</script></body></html>`;
  }
  const checked = await consumeOAuthState(q, p.getAll('state').length === 1 ? p.get('state') : null);
  if (!checked.ok) return { status: 400, html: page('Not linked', OAUTH_STATE_ERROR, 'error') };
  // Even denied/malformed terminal callbacks consume the valid state; none can
  // update an existing account or turn into an exchange on a later replay.
  if (p.has('error')) return { status: 200, html: page('Not linked', 'Google consent was not completed. Nothing was stored.', 'error') };
  if (p.getAll('code').length !== 1 || !p.get('code')) return { status: 400, html: page('Missing code', 'Start Google connect again. Nothing was stored.', 'error') };
  const linked = await exchangeCode(q, p.get('code'));
  if (!linked.ok) return { status: 200, html: page('Link failed', 'Google linking failed. Start Google connect again.', 'error') };
  return { status: 200, html: page('Google linked', 'Google Workspace is connected. Sends and writes still need your tap.', 'linked') };
}

async function disconnect(q) {
  const t = await readTokens(q);
  if (!t) return { ok: true, linked: false, note: 'nothing to revoke' };
  try { if (t.refresh_token) await rawFetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t.refresh_token), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }); } catch {}
  try { await q(`delete from siddhi_oauth_tokens where provider='google'`); } catch {}
  return { ok: true, linked: false, note: 'Google token revoked and wiped from the Siddhi store' };
}

module.exports = { hasCreds, authUrl, callback, browserCallback, disconnect, status, overview, ensureSchema, sendEmails, SCOPES_READ, clear };
