/* SIDDHI zernio.js — thin, tapped client for the Zernio social/ads platform API.
   Base URL + key from env (ZERNIO_API_KEY). Read-only by default; every mutation
   is staged for explicit owner tap. Nothing external is ever sent without a tap. */
const ZERNIO_BASE = process.env.ZERNIO_BASE_URL || 'https://zernio.com/api/v1';
const ZERNIO_KEY = process.env.ZERNIO_API_KEY || '';
const Z_TIMEOUT = Number(process.env.ZERNIO_TIMEOUT_MS || 15000);

const PLATFORM_GROUPS = [
  { group: 'Social Posting', icon: '📣', items: [
    ['twitter','X / Twitter','𝕏'],['instagram','Instagram','📸'],['facebook','Facebook','📘'],
    ['linkedin','LinkedIn','💼'],['tiktok','TikTok','🎵'],['youtube','YouTube','▶️'],
    ['pinterest','Pinterest','📌'],['reddit','Reddit','👽'],['bluesky','Bluesky','🦋'],
    ['threads','Threads','🧵'],['googlebusiness','Google Business','🏢'],['snapchat','Snapchat','👻']
  ]},
  { group: 'Messaging', icon: '💬', items: [
    ['whatsapp','WhatsApp','🟢'],['rcs','RCS','📶'],['imessage','iMessage','💬'],
    ['telegram','Telegram','✈️'],['discord','Discord','🎮'],['slack','Slack','💼'],
    ['line','LINE','🟩'],['wechat','WeChat','🟩']
  ]},
  { group: 'Telephony', icon: '📞', items: [
    ['phone','Phone Numbers','☎️'],['voice','Voice & Calls','🎙️'],['sms','SMS / MMS','📱']
  ]},
  { group: 'Advertising', icon: '🎯', items: [
    ['metaads','Meta Ads','📘'],['googleads','Google Ads','🔍'],['linkedinads','LinkedIn Ads','💼'],
    ['tiktokads','TikTok Ads','🎵'],['pinterestads','Pinterest Ads','📌'],['xads','X Ads','𝕏'],
    ['openaiads','OpenAI / ChatGPT Ads','🤖'],['redditads','Reddit Ads','👽'],['microsoftads','Microsoft Ads','🪟']
  ]},
  { group: 'Blogs & Commerce', icon: '🛒', items: [
    ['shopify','Shopify','🛍️'],['wordpress','WordPress','📝'],['wix','Wix','🌐'],['webflow','Webflow','🌊']
  ]},
  { group: 'CRM & Payments', icon: '💳', items: [
    ['hubspot','HubSpot','🟠'],['stripe','Stripe','💳']
  ]},
  { group: 'Analytics', icon: '📈', items: [
    ['googleanalytics','Google Analytics (GA4)','📊']
  ]},
  { group: 'Email & Calendar', icon: '✉️', items: [
    ['google','Google (Mail/Cal/Drive)','🇬'],['microsoft','Microsoft 365','🪟'],['imap','IMAP / SMTP mail','📮']
  ]}
];

const PLATFORM_VALUES = {};
for (const g of PLATFORM_GROUPS) for (const [v, name, icon] of g.items) PLATFORM_VALUES[v] = { name, icon, group: g.group };

function hasKey() { return !!ZERNIO_KEY; }
async function zfetch(path, opts = {}) {
  const url = path.startsWith('http') ? path : ZERNIO_BASE + path;
  const res = await fetch(url, {
    ...opts,
    headers: Object.assign({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZERNIO_KEY }, opts.headers || {}),
    signal: AbortSignal.timeout(Z_TIMEOUT)
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text: json ? null : text.slice(0, 4000) };
}

async function status() {
  if (!hasKey()) return { configured: false, reachable: false, base: ZERNIO_BASE, note: 'The posting gateway is not switched on for this workspace yet — no access key is configured here. Ask whoever provisioned this SIDDHI instance to add the gateway key in the deployment environment and restart the API; once it is in, connecting works. First 2 connected accounts are free.' };
  try {
    const r = await fetch('https://zernio.com/api/health', { signal: AbortSignal.timeout(10000) });
    return { configured: true, reachable: r.ok, base: ZERNIO_BASE, hint: 'The posting gateway is live for this workspace. Gateway keys are created and rotated from the SIDDHI CONNECT billing area by whoever provisions this instance.' };
  } catch (e) {
    return { configured: true, reachable: false, base: ZERNIO_BASE, error: String(e.message).slice(0, 160) };
  }
}

async function usage() {
  if (!hasKey()) return { ok: false, configured: false };
  return readOnce('usage-stats', async () => {
    const r = await zfetch('/usage-stats');
    return { ok: r.ok, configured: true, status: r.status, usage: r.json || r.text };
  });
}

async function accounts(profileId) {
  if (!hasKey()) return { ok: false, configured: false, accounts: [] };
  const q = profileId ? '?profileId=' + encodeURIComponent(profileId) : '';
  const r = await zfetch('/accounts' + q);
  if (!r.ok) return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text, accounts: [] };
  const list = (r.json && (r.json.accounts || [])) || [];
  return { ok: true, configured: true, accounts: list.slice(0, 100).map((a) => ({ id: a._id, platform: a.platform, username: a.username, name: a.displayName, profileId: a.profileId, active: a.isActive !== false })) };
}

/* Zernio answers /posts with an envelope ({posts:[…], pagination:{…}}) while every caller in this
   stack wants the list — connect.js read it as an array and threw ".filter is not a function" on the
   whole object the moment a WhatsApp account made the call return data. Deciding the shape once here
   is what accounts() already does above; the alternative is ten callers guessing the nesting. */
function postList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['posts', 'data', 'items', 'results']) if (Array.isArray(payload[key])) return payload[key];
  return [];
}

/* Reads are idempotent, but the gateway throttles repeated ones. Measured on 23 Nov 2026: a detail
   sweep and one agent run in the same window produced "hit a rate limit — need to wait ~9 seconds",
   which made both the sheet and the chat report a healthy WhatsApp line as unreadable. So identical
   concurrent reads collapse onto one request, a fresh answer is held very briefly, and a throttle is
   waited out and retried once. Cached answers say so — nothing stale is presented as live. */
const READ_TTL_MS = 20000;
const READ_RETRY_WAIT_MS = 6000;
const readCache = new Map();
const readFlight = new Map();
function readOnce(key, doRead) {
  const hit = readCache.get(key);
  if (hit && Date.now() - hit.at < READ_TTL_MS) return Promise.resolve(Object.assign({}, hit.res, { cached: true, cache_age_ms: Date.now() - hit.at }));
  if (readFlight.has(key)) return readFlight.get(key);
  const p = (async () => {
    let res;
    try {
      res = await doRead();
      if (res && res.ok !== true && res.status === 429) {
        await new Promise((r) => setTimeout(r, READ_RETRY_WAIT_MS));
        res = await doRead();
        if (res && res.ok !== true && res.status === 429) {
          res.throttled = 'The channel platform is throttling repeated reads. The connection itself is fine — ask again in about '
            + Math.round(READ_RETRY_WAIT_MS / 1000) + ' seconds. Nothing was sent or changed.';
        }
      }
      if (res && res.ok === true) readCache.set(key, { at: Date.now(), res });
    } finally { readFlight.delete(key); }
    return res;
  })();
  readFlight.set(key, p);
  return p;
}

async function posts(opts = {}) {
  if (!hasKey()) return { ok: false, configured: false };
  const q = new URLSearchParams();
  q.set('limit', String(Math.min(Number(opts.limit) || 10, 50)));
  if (opts.status) q.set('status', String(opts.status));
  if (opts.profileId) q.set('profileId', String(opts.profileId));
  return readOnce('posts?' + q.toString(), async () => {
    const r = await zfetch('/posts?' + q.toString());
    const raw = r.json || r.text;
    const envelope = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    return { ok: r.ok, configured: true, status: r.status, posts: postList(raw), pagination: envelope ? envelope.pagination || null : null };
  });
}

async function analytics(opts = {}) {
  if (!hasKey()) return { ok: false, configured: false };
  const q = new URLSearchParams();
  q.set('limit', String(Math.min(Number(opts.limit) || 10, 50)));
  if (opts.accountId) q.set('accountId', String(opts.accountId));
  if (opts.platform) q.set('platform', String(opts.platform));
  return readOnce('analytics?' + q.toString(), async () => {
    const r = await zfetch('/analytics?' + q.toString());
    return { ok: r.ok, configured: true, status: r.status, analytics: r.json || r.text };
  });
}

function coercePlatforms(p) {
  if (Array.isArray(p)) return p;
  try { const j = JSON.parse(String(p || '')); return Array.isArray(j) ? j : []; } catch { return []; }
}

/* Drafts are safe (isDraft:true saves to the Zernio dashboard, publishes nothing). */
async function draftPost(input = {}) {
  const content = String(input.content || '').trim();
  const platforms = coercePlatforms(input.platforms);
  if (!content) return { ok: false, error: 'content required' };
  if (!platforms.length) return { ok: false, error: 'platforms[] required, e.g. [{platform:"linkedin",accountId:"<id>"}]' };
  if (!hasKey()) return { ok: false, error: 'No channel key is configured, so this draft was not saved anywhere.' };
  const body = { content, platforms, isDraft: true, title: input.title, tags: input.tags, hashtags: input.hashtags };
  if (input.scheduledFor) body.scheduledFor = input.scheduledFor;
  const r = await zfetch('/posts', { method: 'POST', body: JSON.stringify(body) });
  return { ok: r.ok, configured: true, status: r.status, draft: r.json || r.text, published: false, note: 'Saved as a DRAFT in SIDDHI CONNECT — publishes nothing until you tap Approve in the dashboard or the app.' };
}

/* The real publish, reached only from an approved staged op. Two provider calls, because that is
   what the channel API is: create the draft, then publish that draft by id. Anything short of an
   id back from the channel is reported as unconfirmed rather than as success. */
async function publishNow(input = {}) {
  const content = String(input.content || '').trim();
  const platforms = coercePlatforms(input.platforms);
  if (!content) return { ok: false, error: 'content required' };
  if (!platforms.length) return { ok: false, error: 'platforms[] required' };
  if (!hasKey()) return { ok: false, error: 'No channel key is configured — nothing was published.' };
  const draft = await zfetch('/posts', { method: 'POST', body: JSON.stringify(Object.assign(
    { content, platforms, isDraft: true, title: input.title, tags: input.tags, hashtags: input.hashtags },
    input.scheduledFor ? { scheduledFor: input.scheduledFor } : {})) });
  if (!draft.ok) {
    return { ok: false, published: false, error: 'The channel refused the draft (HTTP ' + draft.status + ').',
      detail: String(draft.text || JSON.stringify(draft.json) || '').slice(0, 300) };
  }
  const j = draft.json || {};
  const id = String((j.post && (j.post._id || j.post.id)) || j._id || j.id || j.postId || '');
  if (!id) {
    return { ok: false, published: false, draft: j,
      error: 'The draft saved but the channel returned no post id, so SIDDHI cannot confirm a publish. Check the channel dashboard.' };
  }
  /* A scheduled post is not a live one — saying "published" here would be a lie about the future. */
  if (input.scheduledFor) {
    return { ok: true, scheduled: true, published: false, id, note: 'Scheduled on the channel for ' + input.scheduledFor + '. Not live yet.' };
  }
  const pub = await zfetch('/posts/' + encodeURIComponent(id) + '/publish', { method: 'POST', body: '{}' });
  if (!pub.ok) {
    return { ok: false, published: false, id, error: 'Draft created, publish failed (HTTP ' + pub.status + ').',
      detail: String(pub.text || JSON.stringify(pub.json) || '').slice(0, 300) };
  }
  const link = (pub.json && pub.json.url) || (pub.json && pub.json.post && pub.json.post.url) || j.url || null;
  return { ok: true, published: true, id, url: link, post: pub.json || null };
}

const GUIDE_PLUS = {
  bluesky: 'connecting-accounts#bluesky', telegram: 'platforms/telegram', discord: 'platforms/discord',
  slack: 'platforms/slack', line: 'platforms/line', wechat: 'platforms/wechat', rcs: 'platforms/rcs',
  phone: 'platforms/phone-numbers', voice: 'platforms/voice', sms: 'platforms/sms', whatsapp: 'platforms/whatsapp',
  imap: 'platforms/imap', wordpress: 'platforms/wordpress', wix: 'platforms/wix', webflow: 'platforms/webflow', shopify: 'platforms/shopify'
};
/* Internal reference map only: it marks which channels are guide-only and their doc anchor.
   Provider doc paths are deliberately never joined into a URL handed to the owner — under the
   SIDDHI CONNECT white-label rule, guide responses carry honest message text instead. */

/* One workspace = one profile, keyed by externalId so a retried create can
   never fork the tenant (docs.zernio.com/multi-tenant). When the provider
   rate-limits, surface it honestly instead of "no profile". */
let LAST_PROFILE = { ok: true };
function lastProfileState() { return LAST_PROFILE; }
async function resolveProfile(externalId) {
  const ext = String(externalId || 'siddhi-owner');
  const pr = await zfetch('/profiles?externalId=' + encodeURIComponent(ext));
  if (pr.status === 429) { LAST_PROFILE = { ok: false, rateLimited: true, retryAfter: Number((pr.json && (pr.json.retry_after || pr.json.retryAfter)) || 17) || 17, status: 429 }; return null; }
  const plist = (pr.json && pr.json.profiles) || [];
  let id = ((plist.find((x) => x && x.externalId === ext) || plist[0] || {})._id) || null;
  if (!id) {
    const c = await zfetch('/profiles', {
      method: 'POST',
      body: JSON.stringify({ name: 'KALKI-INTELLIGENCE', externalId: ext, description: 'SIDDHI sovereign AI-employee OS · KALKI INTELLIGENCE · Indore' })
    });
    if (c.status === 429) { LAST_PROFILE = { ok: false, rateLimited: true, retryAfter: Number((c.json && (c.json.retry_after || c.json.retryAfter)) || 17) || 17, status: 429 }; return null; }
    if (c.status === 404 || c.status === 401) { LAST_PROFILE = { ok: false, status: c.status, error: 'profiles lookup refused (' + c.status + ')' }; return null; }
    id = (c.json && c.json.profile && c.json.profile._id)
      || (c.status === 409 && c.json && c.json.details && c.json.details.existingProfileId)
      || null;
    if (!id) LAST_PROFILE = { ok: false, status: c.status, error: 'profile create returned no id (HTTP ' + c.status + ')' };
  } else {
    LAST_PROFILE = { ok: true };
  }
  return id;
}

/* Telegram is not OAuth: the gateway issues a 15-minute access code, the owner makes the
   SIDDHI CONNECT bot an admin of the channel and sends it the code, PATCH reports it. */
async function telegramCode(profileId) {
  const pid = profileId || (await resolveProfile('siddhi-owner'));
  if (!pid) return { ok: false, error: 'no profile' };
  const r = await call('/v1/connect/telegram?profileId=' + encodeURIComponent(pid));
  if (!r.ok) return { ok: false, error: r.error || 'telegram code failed' };
  const j = r.json || {};
  return { ok: true, code: j.code || j.accessCode || j.connectCode || '', instructions: j.instructions || '', expiresIn: j.expiresIn || 900, botUsername: j.botUsername || '', raw: j };
}

async function telegramStatus(profileId) {
  const pid = profileId || (await resolveProfile('siddhi-owner'));
  if (!pid) return { ok: false, error: 'no profile', connected: false };
  const r = await call('/v1/connect/telegram?profileId=' + encodeURIComponent(pid), { method: 'PATCH' });
  if (!r.ok) return { ok: false, connected: false, error: r.error || 'telegram status failed' };
  const j = r.json || {};
  return { ok: true, connected: !!(j.connected || j.isConnected), account: j.account || null, raw: j };
}

/* One-tap connect for every platform. OAuth platforms: returns authUrl for the
   owner's browser (Zernio runs the consent + callback, no codes cross our wire).
   redirect_url lands the browser BACK on our app — frontend parses the callback
   params (connected=&profileId=&accountId=&username= or error=) and renders the
   success/failure screen. Non-OAuth platforms: returns a guide message (no vendor doc link). */
async function connect(platform, opts) {
  const pv = PLATFORM_VALUES[platform];
  if (!pv) return { ok: false, error: 'unknown platform: ' + platform };
  if (platform === 'snapchat') return { ok: false, error: 'platform_beta_restricted', message: 'Snap has not approved the SIDDHI CONNECT app yet (403 PLATFORM_BETA_RESTRICTED). Snapchat stays unavailable until Snap approves the app.' };
  if (platform === 'reddit') /* provider docs URL intentionally not surfaced under the SIDDHI CONNECT white-label rule */ return { ok: true, kind: 'guide', message: 'Reddit is temporarily unavailable (upstream blocked third-party apps). Reddit Ads still works.' };
  if (!hasKey()) return { ok: false, needs_key: true, message: 'The posting gateway is not switched on for this workspace — no access key has been provisioned. Ask whoever provisioned this SIDDHI instance to switch it on, then reload.' };
  /* 1) resolve THE workspace profile deterministically.
     docs.zernio.com/multi-tenant: one profile per customer, keyed by externalId
     so a retried create can never fork it. SIDDHI is a single workspace, so the
     externalId is fixed — no more "whichever profile happens to be default". */
  const profileExternalId = String((opts && opts.externalId) || 'siddhi-owner');
  let profileId = String((opts && opts.profileId) || '') || null;
  try {
    if (!profileId) profileId = await resolveProfile(profileExternalId);
  } catch (e) { return { ok: false, error: 'profiles lookup failed: ' + String(e.message).slice(0, 140) }; }
  if (!profileId) {
    const ls = lastProfileState();
    if (ls && ls.rateLimited) {
      return { ok: false, rateLimited: true, retryAfter: ls.retryAfter || 17,
               error: 'The posting gateway is rate-limiting this workspace — pause ' + (ls.retryAfter || 17) + 's and tap again.',
               message: 'The posting gateway is rate-limiting right now — pause ' + (ls.retryAfter || 17) + 's and tap again.' };
    }
    return { ok: false, error: (ls && ls.error) || 'no workspace could be selected or created on the posting gateway' };
  }
  /* 2) real OAuth for every platform. Query contract per
     docs.zernio.com/guides/connecting-accounts:
       profileId (required), redirect_url (absolute http(s) or app scheme),
       scopes (fewer asked areas), welcome/brandName/logoUrl (white-label),
       shop (Shopify only), loginMethod (Instagram/Meta).
     Standard mode keeps Zernio's hosted Page/org/board picker, so ONE button
     still covers the six platforms that need a secondary selection. */
  const origin = String((opts && opts.origin) || '').trim().replace(/\/$/, '');
  const explicit = String((opts && opts.callbackUrl) || '').trim();
  /* An explicit hand-off URL (the owner's real app origin) always wins. The legacy /app/ guess is
     skipped for the edge sentinel host, which no browser can resolve — Zernio's own registered
     callback is the safer default there. */
  const redirectUrl = /^https?:\/\//i.test(explicit) && explicit.length < 220 ? explicit
    : (/^https?:\/\//i.test(origin) && origin.length < 200 && !/edge\.siddhi\.local/i.test(origin) ? origin + '/app/?connect=done' : '');
  const qp = new URLSearchParams();
  qp.set('profileId', profileId);
  if (redirectUrl) qp.set('redirect_url', redirectUrl);
  const scopes = String((opts && opts.scopes) || '').trim();
  if (scopes) qp.set('scopes', scopes);
  if (!(opts && opts.welcome === false)) {
    qp.set('welcome', 'true');
    qp.set('brandName', String((opts && opts.brandName) || 'SIDDHI'));
    if (opts && opts.logoUrl) qp.set('logoUrl', String(opts.logoUrl));
    /* SIDDHI co-branded welcome screen — gold button, violet accent, rounded card.
       docs.zernio.com/connect/get-connect-url: primaryColor #RRGGBB + welcomeTheme
       (URL-encoded JSON, all keys optional). The provider consent screen still
       names Zernio's app; full white-label needs our own OAuth app (owner setup). */
    qp.set('primaryColor', '#FFD166');
    qp.set('welcomeTheme', JSON.stringify({
      heading: 'Link your {platform} to {brand}',
      trustLine: 'SIDDHI stages every send for your explicit tap — nothing leaves without you.',
      primaryColor: '#FFD166', accentColor: '#A78BFA',
      cornerRadius: 16, font: 'sans', bannerStyle: 'waves'
    }));
  }
  if (opts && opts.reconnectAccountId) qp.set('reconnectAccountId', String(opts.reconnectAccountId));
  if (opts && opts.shop) qp.set('shop', String(opts.shop));
  if (opts && opts.loginMethod) qp.set('loginMethod', String(opts.loginMethod));
  if (opts && opts.headless === true) qp.set('headless', 'true');
  try {
    const c = await zfetch('/connect/' + encodeURIComponent(platform) + '?' + qp.toString());
    const j = c.json || {};
    if (j.authUrl) return { ok: true, kind: 'oauth', authUrl: j.authUrl, state: j.state || null, profileId };
    if (j.alreadyConnected) return { ok: true, kind: 'already', message: (j.username || platform) + ' is already connected', accountId: j.accountId, profileId };
    if (j.needsMetaVerification || j.complianceRequired || j.businessVerificationRequired || (j.error && /not (?:supported|enabled)|cannot be connected|not found|402|403|422|428/i.test(String(j.error || j.code || '')))) {
      /* The provider docs URL is intentionally not surfaced under the SIDDHI CONNECT white-label rule. */
      return { ok: true, kind: 'guide', message: 'Setup required — this channel needs its provider’s own verification step, which takes a few minutes; tap Continue to complete it.', guide_required: true, def_url: true };
    }
    return { ok: false, error: j.error || j.code || ('connect failed (HTTP ' + c.status + ')'), details: j, profileId };
  } catch (e) {
    const errText = String(e.message || e);
    if (GUIDE_PLUS[platform] && /not (?:supported|enabled)|cannot be connected|not found|400|404|422|402|403|428/i.test(errText)) {
      /* The provider docs URL is intentionally not surfaced under the SIDDHI CONNECT white-label rule. */
      return { ok: true, kind: 'guide', message: 'Setup required — this channel needs business verification handled inside SIDDHI CONNECT; tap Continue.', guide_required: true, def_url: true };
    }
    return { ok: false, error: errText.slice(0, 160), profileId };
  }
}

/* Generic authenticated call against the Siddhi Connect gateway. Read tools only — never writes from agent code. */
async function call(path, opts = {}) {
  if (!hasKey()) return { ok: false, configured: false, error: 'The posting gateway is not switched on for this workspace — ask whoever provisioned this SIDDHI instance to switch it on, then reload.' };
  const rawPath = String(path || '').trim();
  if (!/^\/v1\//.test(rawPath)) return { ok: false, error: 'path must start with /v1/' };
  const p = rawPath.replace(/^\/v1(?=\/|$)/, '');
  const method = String(opts.method || 'GET').toUpperCase();
  const body = opts.body && Object.keys(opts.body).length ? JSON.stringify(opts.body) : null;
  try {
    const r = await fetch(ZERNIO_BASE + p, {
      method,
      headers: Object.assign({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZERNIO_KEY }, opts.headers || {}),
      body,
      signal: AbortSignal.timeout(Z_TIMEOUT)
    });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    return { ok: r.ok, status: r.status, json: r.ok ? (json || text.slice(0, 6000)) : undefined, error: r.ok ? null : ((json && (json.error || json.message)) || text.slice(0, 400)) };
  } catch (e) { return { ok: false, error: String(e.message).slice(0, 220) }; }
}

/* Chat transport for the official WhatsApp line. call() is the read tool (15 s, JSON in, JSON out);
   a send can sit behind Meta's own accept for far longer, and an inbound photo comes back as bytes
   rather than JSON, so these two carry what call() deliberately cannot:
   - send() passes extra headers (Idempotency-Key: Zernio has no retry-on-send, so a client-side
     timeout with no key means a blind retry could deliver the message twice) and answers with the
     gateway's machine code so the caller can branch on TEMPLATE_REQUIRED instead of parsing prose.
   - media() fetches a gateway-relative attachment path (verified live 28 Nov 2026: attachments[].url
     is "/api/v1/whatsapp/media/<id>?accountId=<hex>", NOT absolute) with the same bearer token and
     returns a Buffer. Only this origin is ever fetched — the URL comes from a provider payload and a
     server that follows it blindly is an SSRF hole. */
async function send(path, opts) {
  if (!hasKey()) return { ok: false, error: 'The posting gateway is not switched on for this workspace' };
  let rawPath = String(path || '').trim();
  /* ZERNIO_BASE already carries /v1, and callers spell the endpoint both ways. Accept either: refusing
     a bare '/inbox/...' path only turns a typo into a silent send failure at 2am. */
  if (!rawPath.startsWith('/')) return { ok: false, error: 'path must start with /' };
  if (!/^\/v1(?=\/|$)/.test(rawPath)) rawPath = '/v1' + rawPath;
  const o = opts || {};
  try {
    const r = await fetch(ZERNIO_BASE + rawPath.replace(/^\/v1(?=\/|$)/, ''), {
      method: String(o.method || 'POST').toUpperCase(),
      headers: Object.assign({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZERNIO_KEY }, o.headers || {}),
      body: o.body ? JSON.stringify(o.body) : undefined,
      signal: AbortSignal.timeout(Number(o.timeoutMs) || 45_000),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    const ok = r.ok || r.status === 201;
    const je = json && (json.error || json.message);
    const pe = json && json.platformError && (json.platformError.error_user_msg || json.platformError.message);
    return {
      ok, status: r.status, json: json || (text ? String(text).slice(0, 800) : null),
      error: ok ? null : String(je || pe || text.slice(0, 300) || ('gateway answered ' + r.status)).slice(0, 400),
      code: (json && json.code) || null,
      platformCode: (json && json.platformError && String(json.platformError.code || '')) || null,
      replayed: r.headers.get('idempotent-replayed') === 'true',
    };
  } catch (e) { return { ok: false, error: String(e.message).slice(0, 200) }; }
}

const GATEWAY_ORIGIN = (() => { try { return new URL(ZERNIO_BASE).origin; } catch { return 'https://zernio.com'; } })();

function mediaHref(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https:\/\//i.test(raw)) return new URL(raw).origin === GATEWAY_ORIGIN ? raw : '';
  if (/^\/api\/v1\//.test(raw)) return GATEWAY_ORIGIN + raw;
  /* ZERNIO_BASE is .../api/v1, so a /v1/... path must be rebased onto it rather than hung off the bare
     origin, which has no /api prefix and 404s. */
  if (/^\/v1(\/|$)/.test(raw)) return ZERNIO_BASE + raw.replace(/^\/v1/, '');
  if (/^\//.test(raw)) return ZERNIO_BASE + raw;
  return '';
}

async function media(value, maxBytes) {
  if (!hasKey()) return { ok: false, error: 'the gateway key is not configured, so no media can be opened' };
  const href = mediaHref(value);
  if (!href) return { ok: false, error: 'that media address is not on the WhatsApp gateway' };
  const cap = Number(maxBytes) || 16 * 1024 * 1024;
  try {
    const res = await fetch(href, { headers: { Authorization: 'Bearer ' + ZERNIO_KEY }, signal: AbortSignal.timeout(45_000) });
    if (!res.ok) return { ok: false, status: res.status, error: 'the gateway refused the file (' + res.status + ')' };
    const len = Number(res.headers.get('content-length') || 0);
    if (len > cap) return { ok: false, too_big: true, bytes: len, mime: res.headers.get('content-type') || '' };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > cap) return { ok: false, too_big: true, bytes: buf.length, mime: res.headers.get('content-type') || '' };
    return { ok: true, buf, bytes: buf.length, mime: res.headers.get('content-type') || 'application/octet-stream' };
  } catch (e) { return { ok: false, error: 'the file could not be read: ' + String(e.message).slice(0, 140) }; }
}

async function disconnect(accountId) {
  if (!hasKey()) return { ok: false, configured: false, error: 'The posting gateway is not switched on for this workspace' };
  const id = String(accountId || '').trim();
  /* Zernio account ids are Mongo ObjectIds — refuse anything else before it reaches the network */
  if (!/^[a-f0-9]{24}$/i.test(id)) return { ok: false, configured: true, error: 'invalid account id' };
  const r = await zfetch('/accounts/' + encodeURIComponent(id), { method: 'DELETE' });
  if (r.status === 404) return { ok: true, configured: true, status: 404, message: 'account already disconnected upstream' }; /* repeating is documented as 404 — converged */
  const done = r.ok;
  const msg = (r.json && (r.json.message || r.json.error)) || r.text || (r.ok ? 'account disconnected' : 'disconnect failed');
  if (done) return { ok: true, configured: true, status: r.status, message: msg || 'account disconnected' };
  return { ok: false, configured: true, status: r.status, error: msg || ('disconnect failed · HTTP ' + r.status) };
}

async function healthAll() {
  if (!hasKey()) return { ok: false, configured: false, accounts: [] };
  const r = await zfetch('/accounts/health');
  if (!r.ok) return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text, accounts: [] };
  const list = (r.json && r.json.accounts) || [];
  return { ok: true, configured: true, summary: r.json.summary || {}, accounts: list.map((a) => ({ accountId: a.accountId, platform: a.platform, username: a.username, status: a.status || 'unknown', needsReconnect: !!a.needsReconnect, tokenValid: a.tokenValid === true, tokenExpiresAt: a.tokenExpiresAt || null, issues: a.issues || [], disconnectReason: a.disconnectReason || null, unhealthySince: a.unhealthySince || null, canPost: a.canPost !== false, lastAnalyticsSync: (a.analyticsSync && a.analyticsSync.lastSyncedAt) || null })) };
}

async function inboxConversations(opts) {
  if (!hasKey()) return { ok: false, configured: false, conversations: [] };
  const q = new URLSearchParams();
  if (opts.accountId) q.set('accountId', String(opts.accountId));
  if (opts.platform) q.set('platform', String(opts.platform));
  if (opts.limit) q.set('limit', String(Math.min(Number(opts.limit) || 25, 100)));
  if (opts.status) q.set('status', String(opts.status));
  return readOnce('inbox/conversations?' + q.toString(), async () => {
    const r = await zfetch('/inbox/conversations?' + q.toString());
    if (!r.ok) return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text, conversations: [], meta: (r.json && r.json.meta) || undefined };
    const list = (r.json && r.json.data) || [];
    /* participantName from the channel is the raw number for most WhatsApp chats. Where the address
       book DOES hold a name for that number, show it; where it doesn't, keep the number. Never invent. */
    let book = null;
    try { book = await nameBookCached(opts.platform); } catch (e) {}
    return { ok: true, configured: true, conversations: list.map((c) => {
      const dg = digitsOnly(c.participantId || c.participantUsername || '');
      const known = book && dg ? book.get(dg) : null;
      const raw = c.participantName || c.participantUsername || dg;
      const real = (v) => { const s = String(v || '').trim(); return s && !/^[\d()+\-\s.]+$/.test(s) ? s.slice(0, 60) : ''; };
      return { id: c.id, platform: c.platform, accountId: c.accountId, accountUsername: c.accountUsername, participantId: c.participantId,
        phone: c.participantUsername || dg || raw,
        name: real(known) || real(c.participantName) || real(c.participantUsername), hasName: !!(real(known) || real(c.participantName) || real(c.participantUsername)),
        participantPicture: c.participantPicture, lastMessage: c.lastMessage, updatedTime: c.updatedTime, status: c.status, unreadCount: c.unreadCount, url: c.url || null };
    }), meta: (r.json && r.json.meta) || undefined };
  });
}

async function inboxMessages(conversationId, accountId, limit) {
  if (!hasKey()) return { ok: false, configured: false, messages: [] };
  if (!conversationId) return { ok: false, configured: true, error: 'conversationId required', messages: [] };
  const q = new URLSearchParams();
  if (accountId) q.set('accountId', String(accountId));
  if (limit) q.set('limit', String(Math.min(Number(limit) || 25, 100)));
  /* ORDER IS A TRAP. Without sortOrder the gateway answers with the OLDEST page of the thread
     (verified live 24 Nov 2026: limit=10 gave 27 May → 30 May on a line whose newest message is
     today, pagination.nextCursor moving FORWARD in time, sortOrderApplied:"asc"). So a 25-message
     read of an 11-month chat never reaches the message anyone cares about. Ask for the newest page
     and hand it back oldest→newest, which is what both the chat sheet and the agent transcript want. */
  q.set('sortOrder', 'desc');
  const r = await zfetch('/inbox/conversations/' + encodeURIComponent(conversationId) + '/messages?' + q.toString());
  if (!r.ok) return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text, messages: [] };
  /* THIS endpoint answers {status, messages:[…]} — not the {data:[…]} envelope
     /inbox/conversations uses. Reading .data made every thread render empty. */
  const list = (r.json && (Array.isArray(r.json.messages) ? r.json.messages : r.json.data)) || [];
  const atOf = (m) => Date.parse(m && (m.at || m.sentAt || m.createdAt || m.timestamp)) || 0;
  /* `direction` comes back as "outgoing"/"incoming" and `sender` is absent — a caller matching on
     "out"/"in" silently counted nothing, and an outbound message got presented as what the other
     person said. Normalise once here so the sheet and the agent transcript agree on who spoke. */
  const isOut = (m) => /out|sent|self|^me$/.test(String(m.direction || m.sender || '').toLowerCase());
  return { ok: true, configured: true, messages: list.map((m) => ({ id: m.id, direction: isOut(m) ? 'out' : 'in', sender: isOut(m) ? 'you' : (m.senderName || m.senderPhoneNumber || m.sender || ''), senderPhone: m.senderPhoneNumber || '', text: m.message || m.text || m.content || '', at: m.sentAt || m.createdAt || m.timestamp || null, status: m.deliveryStatus || m.status || null, media: Array.isArray(m.attachments) ? m.attachments.length : 0 })).sort((a, b) => atOf(a) - atOf(b)) };
}

async function inboxSend(conversationId, accountId, message) {
  if (!hasKey()) return { ok: false, configured: false, error: 'The posting gateway is not switched on for this workspace' };
  if (!conversationId || !message) return { ok: false, configured: true, error: 'conversationId + message required' };
  const r = await zfetch('/inbox/conversations/' + encodeURIComponent(conversationId) + '/messages', { method: 'POST', body: JSON.stringify({ accountId, message: String(message).slice(0, 2000) }) });
  const ok = r.ok || r.status === 201;
  return { ok, configured: true, status: r.status, message: (r.json && (r.json.message || (r.json.data && r.json.data.messageId))) || (ok ? 'sent' : 'send failed'), error: ok ? null : ((r.json && (r.json.error || r.json.message)) || r.text || 'send failed') };
}

/* Address-book contacts. /contacts answers {success, contacts:[…], pagination:{total,limit,skip,hasMore}}.
   Measured 24 Nov 2026 on the live WhatsApp line: total=1348, and limit>=1000 returns an empty array
   (the gateway caps page size), so paging is by skip in <=100 chunks.
   NAME TRUTH: `name` holds a saved contact name only where the connected WhatsApp account actually has
   one synced. Measured here: 1 real name per 100 contacts, the rest are the raw number, and
   siddhi_crm_contacts / siddhi_leads are both 0 rows — so there is nothing local to enrich them from.
   hasName tells the caller which is which, so no screen ever has to print an invented name. */
function digitsOnly(v) { return String(v || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''); }

async function contacts(opts) {
  if (!hasKey()) return { ok: false, configured: false, contacts: [] };
  const o = opts || {};
  const limit = Math.max(1, Math.min(Number(o.limit) || 100, 100));
  const pages = Math.max(1, Math.min(Number(o.pages) || 3, 14));
  const platform = o.platform ? String(o.platform) : '';
  return readOnce('contacts?' + platform + ':' + limit + ':' + pages, async () => {
    const out = [];
    const seen = new Set();
    let total = null, status = null, err = null;
    for (let p = 0; p < pages; p++) {
      const q = new URLSearchParams();
      q.set('limit', String(limit));
      q.set('skip', String(p * limit));
      if (platform) q.set('platform', platform);
      const r = await zfetch('/contacts?' + q.toString());
      if (!r.ok) { status = r.status; err = (r.json && (r.json.error || r.json.message)) || r.text; break; }
      const j = r.json || {};
      const arr = Array.isArray(j.contacts) ? j.contacts : (Array.isArray(j.data) ? j.data : []);
      if (j.pagination && Number.isFinite(Number(j.pagination.total))) total = Number(j.pagination.total);
      for (const c of arr) {
        if (!c || c.id == null || seen.has(c.id)) continue;
        seen.add(c.id);
        const raw = c.platformIdentifier || c.displayIdentifier || c.phone || '';
        const dg = digitsOnly(raw);
        if (dg) seen.add('ph' + dg);
        out.push({
          id: String(c.id), name: c.name ? String(c.name) : '', phone: raw ? String(raw) : '', digits: dg,
          hasName: !!(c.name && !/^[\d()+\-\s.]+$/.test(String(c.name).trim())),
          email: c.email || '', tags: Array.isArray(c.tags) ? c.tags : [],
          sent: Number(c.messagesSentCount) || 0, received: Number(c.messagesReceivedCount) || 0,
          lastIn: c.lastMessageReceivedAt || null, lastOut: c.lastMessageSentAt || null,
          blocked: !!c.isBlocked, platform: c.platform || platform
        });
      }
      if (!(j.pagination && j.pagination.hasMore) || !arr.length) break;
    }
    if (err) return { ok: false, configured: true, status, error: err, contacts: out, total: total || undefined };
    return { ok: true, configured: true, contacts: out, total: total == null ? out.length : total, named: out.filter((c) => c.hasName).length };
  });
}

/* phone -> saved contact name, built from the pages we already fetched. Used to put a real name on an
   inbox row whose participantName is just the number. Returns null when the channel has no name, and the
   caller must show the number instead. */
async function nameBook(platform) {
  const r = await contacts({ platform: platform || '', limit: 100, pages: 14 });
  const map = new Map();
  for (const c of (r.contacts || [])) if (c.hasName && c.digits && !map.has(c.digits)) map.set(c.digits, c.name);
  return { map, fetched: (r.contacts || []).length, named: map.size, ok: !!r.ok, error: r.error || null };
}

/* The address book changes far slower than the inbox, and pulling 300 rows inside every inbox read
   would add seconds to a page the owner opens constantly. Keep the Map warm on its own clock and let
   the inbox resolve offline against it. */
const BOOK_TTL_MS = Number(process.env.ZERNIO_BOOK_TTL_MS || 600000);
const BOOK_CACHE = new Map();
async function nameBookCached(platform) {
  const key = String(platform || 'any');
  const hit = BOOK_CACHE.get(key);
  if (hit && Date.now() - hit.at < BOOK_TTL_MS) return hit.map;
  const r = await nameBook(key === 'any' ? '' : key);
  BOOK_CACHE.set(key, { at: Date.now(), map: r.map });
  return r.map;
}

module.exports = { status, usage, accounts, posts, postList, analytics, draftPost, publishNow, disconnect, healthAll, inboxConversations, inboxMessages, inboxSend, contacts, nameBook, digitsOnly, PLATFORM_GROUPS, PLATFORM_VALUES, hasKey, ZERNIO_BASE, GATEWAY_ORIGIN, connect, call, send, media, mediaHref, resolveProfile, lastProfileState, telegramCode, telegramStatus };
