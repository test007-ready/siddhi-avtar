/*
 * SIDDHI CONNECT — one registry, one button, one state machine.
 *
 * Why this file exists
 * --------------------
 * SIDDHI grew three connector back-ends (Zernio for channels, Composio for work
 * apps, Google for its own OAuth). Each had its own status call, its own connect
 * call and its own idea of "connected", so the app needed a different click flow
 * per provider. This module flattens all of them into ONE contract:
 *
 *   catalog(q)            -> every platform, grouped and normalised
 *   providers()           -> is each back-end ready?
 *   state(q)              -> what is live right now
 *   start(q, key, opts)   -> begin the flow for any provider
 *   verify(q, key)        -> did the browser flow land? (the poll target)
 *   revoke(q, key, id)    -> drop access
 *   explainCallback(qs)   -> turn Zernio's callback params into one message
 *
 * Every item looks the same no matter who backs it:
 *   { key, name, group, icon, provider, providerLabel, mode, risk, blurb,
 *     interactive, stage, account }
 *
 * stage: 'setup' (provider not configured) | 'ready' | 'live' | 'expired' | 'error'
 * kind (from start): 'oauth' | 'code' | 'credentials' | 'guide' | 'installed'
 *                    | 'billing' | 'setup' | 'error'
 *
 * The Tap Law is untouched: connecting is an AUTH GRANT the owner performs in a
 * browser. Nothing is sent, published or spent by connecting.
 *
 * Zernio contract: docs.zernio.com/guides/connecting-accounts
 * Multi-tenant model: docs.zernio.com/multi-tenant  (one profile per workspace,
 * keyed by externalId, so a retried create can never fork the tenant)
 */

const zernio = require('./zernio');
const composio = require('./composio');
const google = require('./google');
const waha = require('./waha');
const mail = require('./mail.cjs');

/* ── 1. the channel registry (SIDDHI CONNECT / Zernio) ──────────────────────
   Clean emoji + real blurbs: the copies inside zernio.js were saved with broken
   encoding and rendered as "dY"�" in the UI. This is the single source of truth
   for anything the owner sees. */

const CHANNELS = [
  /* Social posting */
  ['twitter', 'X / Twitter', 'Social Posting', '𝕏', 'publish', 'Post, schedule and read mentions on X.'],
  ['instagram', 'Instagram', 'Social Posting', '📸', 'publish', 'Publish posts and reels, read comments and DMs.'],
  ['facebook', 'Facebook', 'Social Posting', '📘', 'publish', 'Publish to Pages, read comments and messages.'],
  ['linkedin', 'LinkedIn', 'Social Posting', '💼', 'publish', 'Post to profile and company pages, read engagement.'],
  ['tiktok', 'TikTok', 'Social Posting', '🎵', 'publish', 'Upload videos and pull performance numbers.'],
  ['youtube', 'YouTube', 'Social Posting', '▶️', 'publish', 'Upload videos, edit metadata, read analytics.'],
  ['pinterest', 'Pinterest', 'Social Posting', '📌', 'publish', 'Create pins and boards, read saves.'],
  ['reddit', 'Reddit', 'Social Posting', '🟠', 'publish', 'Post to subreddits (upstream limited), Reddit Ads works.'],
  ['bluesky', 'Bluesky', 'Social Posting', '🦋', 'publish', 'Post and read the timeline — connects with an app password.'],
  ['threads', 'Threads', 'Social Posting', '🧵', 'publish', 'Publish threads and replies.'],
  ['googlebusiness', 'Google Business', 'Social Posting', '🏪', 'publish', 'Post updates and offers, reply to reviews.'],
  ['snapchat', 'Snapchat', 'Social Posting', '👻', 'publish', 'Blocked upstream until Snap approves the app.'],

  /* Messaging */
  ['whatsapp', 'WhatsApp Business', 'Messaging', '🟢', 'send', 'Send template messages, read replies.'],
  ['rcs', 'RCS', 'Messaging', '💬', 'send', 'Rich business messaging via RCS.'],
  ['imessage', 'iMessage', 'Messaging', '🗨️', 'send', 'iMessage business messaging.'],
  ['telegram', 'Telegram', 'Messaging', '✈️', 'send', 'Connects with a 15-minute access code sent to the bot.'],
  ['discord', 'Discord', 'Messaging', '🎮', 'send', 'Post to servers and read channels.'],
  ['slack', 'Slack', 'Messaging', '💬', 'send', 'Post to channels and read threads.'],
  ['line', 'LINE', 'Messaging', '🟩', 'send', 'LINE official account messaging.'],
  ['wechat', 'WeChat', 'Messaging', '🟩', 'send', 'WeChat official account messaging.'],

  /* Telephony */
  ['phone', 'Phone Numbers', 'Telephony', '☎️', 'spend', 'Provision and use outbound numbers.'],
  ['voice', 'Voice & Calls', 'Telephony', '📞', 'spend', 'Place calls and read recordings.'],
  ['sms', 'SMS / MMS', 'Telephony', '📨', 'spend', 'Send SMS/MMS (per-message cost).'],

  /* Advertising */
  ['metaads', 'Meta Ads', 'Advertising', '📣', 'spend', 'Run and read Meta ad campaigns (spends money).'],
  ['googleads', 'Google Ads', 'Advertising', '🔍', 'spend', 'Run and read Google ad campaigns (spends money).'],
  ['linkedinads', 'LinkedIn Ads', 'Advertising', '📊', 'spend', 'LinkedIn campaign performance and changes.'],
  ['tiktokads', 'TikTok Ads', 'Advertising', '🎯', 'spend', 'TikTok campaign performance and changes.'],
  ['pinterestads', 'Pinterest Ads', 'Advertising', '📌', 'spend', 'Pinterest campaign performance.'],
  ['xads', 'X Ads', 'Advertising', '𝕏', 'spend', 'X campaign performance and changes.'],
  ['openaiads', 'OpenAI / ChatGPT Ads', 'Advertising', '🤖', 'spend', 'ChatGPT ads inventory.'],
  ['redditads', 'Reddit Ads', 'Advertising', '🟠', 'spend', 'Reddit campaign performance.'],
  ['microsoftads', 'Microsoft Ads', 'Advertising', '🪟', 'spend', 'Bing/Microsoft campaign performance.'],

  /* Blogs & commerce */
  ['shopify', 'Shopify', 'Blogs & Commerce', '🛍️', 'write', 'Needs the store’s myshopify.com domain, then OAuth.'],
  ['wordpress', 'WordPress', 'Blogs & Commerce', '📝', 'publish', 'WordPress.com OAuth or a self-hosted app password.'],
  ['wix', 'Wix', 'Blogs & Commerce', '🌐', 'publish', 'Publish site content.'],
  ['webflow', 'Webflow', 'Blogs & Commerce', '🎨', 'publish', 'Publish CMS items and pages.'],

  /* CRM & payments */
  ['hubspot', 'HubSpot', 'CRM & Payments', '🧲', 'write', 'Contacts, deals, notes.'],
  ['stripe', 'Stripe', 'CRM & Payments', '💳', 'spend', 'Read payments; refunds move money.'],

  /* Analytics */
  ['googleanalytics', 'Google Analytics (GA4)', 'Analytics', '📈', 'read', 'Traffic and conversion numbers.'],

  /* Email & calendar */
  ['google', 'Google Workspace', 'Email & Calendar', '🇬', 'send', 'Gmail, Calendar, Drive. Google requires explicit scopes.'],
  ['microsoft', 'Microsoft 365', 'Email & Calendar', '🪟', 'send', 'Outlook mail and calendar. Microsoft requires explicit scopes.'],
  ['imap', 'IMAP / SMTP mail', 'Email & Calendar', '✉️', 'send', 'Any mailbox over IMAP + SMTP.'],
];

const CHANNEL_KEYS = new Set(CHANNELS.map((c) => c[0]));

/* Areas, not blanket consent. Zernio asks for every scope it supports unless
   `scopes` narrows it; a social channel never needs `ads`. Platforms that
   cannot be narrowed are listed in NO_SCOPES and get no parameter at all. */
const NO_SCOPES = new Set(['bluesky', 'telegram', 'discord', 'snapchat', 'whatsapp']);
const SOCIAL_AREAS = 'posting,analytics,comments,messaging';
const SCOPES = {
  facebook: SOCIAL_AREAS, instagram: SOCIAL_AREAS, linkedin: SOCIAL_AREAS,
  twitter: SOCIAL_AREAS, threads: SOCIAL_AREAS, googlebusiness: SOCIAL_AREAS,
  tiktok: 'posting,analytics,comments', youtube: 'posting,analytics,comments',
  reddit: 'posting,analytics,comments', pinterest: 'posting,analytics,comments',
  slack: 'posting,analytics,messaging',
  google: 'email,calendar,files,contacts',
  microsoft: 'email,calendar,files,contacts',
};

/* Platforms whose flow is not a plain OAuth redirect. */
const MODE = {
  bluesky: 'credentials',
  telegram: 'code',
  shopify: 'shop-domain',
  wordpress: 'choice',
  reddit: 'guide', snapchat: 'guide', line: 'guide', wechat: 'guide',
  rcs: 'guide', phone: 'guide', voice: 'guide', sms: 'guide',
  wix: 'guide', webflow: 'guide', imap: 'guide'
};

/* ── 2. the work-app registry (Composio) ─────────────────────────────────────
   Successfully discovered provider toolkits only, cached 10 minutes.
   APP_DEFAULTS supplies display metadata, never runtime catalog entries. */

const APP_DEFAULTS = [
  ['gmail', 'Gmail', 'Email & Calendar', '✉️', 'send'],
  ['googlecalendar', 'Google Calendar', 'Email & Calendar', '📅', 'write'],
  ['googledrive', 'Google Drive', 'Files & Docs', '📁', 'write'],
  ['googlesheets', 'Google Sheets', 'Files & Docs', '📊', 'write'],
  ['googledocs', 'Google Docs', 'Files & Docs', '📄', 'write'],
  ['notion', 'Notion', 'Files & Docs', '📓', 'write'],
  ['airtable', 'Airtable', 'Files & Docs', '🗂️', 'write'],
  ['slack', 'Slack', 'Team Chat', '💬', 'send'],
  ['discord', 'Discord', 'Team Chat', '🎮', 'send'],
  ['github', 'GitHub', 'Engineering', '🐙', 'write'],
  ['linear', 'Linear', 'Engineering', '📐', 'write'],
  ['jira', 'Jira', 'Engineering', '🧩', 'write'],
  ['supabase', 'Supabase', 'Engineering', '⚡', 'write'],
  ['hubspot', 'HubSpot', 'CRM & Payments', '🧲', 'write'],
  ['salesforce', 'Salesforce', 'CRM & Payments', '☁️', 'write'],
  ['stripe', 'Stripe', 'CRM & Payments', '💳', 'spend'],
  ['shopify', 'Shopify', 'Commerce', '🛍️', 'write'],
  ['outlook', 'Microsoft Outlook', 'Email & Calendar', '📧', 'send'],
  ['twitter', 'X / Twitter', 'Social Posting', '𝕏', 'publish'],
  ['linkedin', 'LinkedIn', 'Social Posting', '💼', 'publish'],
  ['serpapi', 'SerpAPI (search)', 'Research', '🔎', 'read'],
  ['firecrawl', 'Firecrawl (scrape)', 'Research', '🕷️', 'read'],
  ['tavily', 'Tavily (search)', 'Research', '🧠', 'read'],
  ['perplexityai', 'Perplexity', 'Research', '🔮', 'read'],
];

const APP_RISK = {
  gmail: 'send', outlook: 'send', slack: 'send', discord: 'send',
  stripe: 'spend', shopify: 'write', salesforce: 'write',
  serpapi: 'read', firecrawl: 'read', tavily: 'read', perplexityai: 'read'
};

let appCache = { at: null, items: [] };

/* A provider hands the browser back at a URL we supply, so that URL must be the owner's real app
   origin. The edge transport forwards the sentinel host edge.siddhi.local, which resolves nowhere in a
   browser: building the hand-off from it leaves the owner on a dead page after a successful sign-in.
   Configuration wins; an empty answer lets Composio fall back to its own registered callback. */
function returnUrl(key, opts) {
  const tag = '?connect=done&key=' + encodeURIComponent(String(key || ''));
  const configured = String(process.env.SIDDHI_PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  if (/^https:\/\/[A-Za-z0-9.-]+(?::\d{2,5})?$/.test(configured)) return configured + tag;
  const host = String((opts && opts.host) || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!host || /^edge\.siddhi\.local$/i.test(host)) return '';
  return 'https://' + host + tag;
}

function appIcon(slug, name) {
  const hit = APP_DEFAULTS.find((a) => a[0] === slug);
  if (hit) return hit[3];
  const n = String(name || slug || '').toLowerCase();
  if (/mail|gmail|outlook/.test(n)) return '✉️';
  if (/calendar|calendly|zoom|meet/.test(n)) return '📅';
  if (/sheet|excel|spread/.test(n)) return '📊';
  if (/doc|note|notion|wiki|confluence/.test(n)) return '📄';
  if (/chat|slack|team|discord/.test(n)) return '💬';
  if (/git|code|deploy|vercel|netlify/.test(n)) return '🐙';
  if (/crm|hubspot|sales|deal/.test(n)) return '🧲';
  if (/pay|stripe|invoice|billing/.test(n)) return '💳';
  if (/shop|commerce|store|order/.test(n)) return '🛍️';
  if (/search|serp|tavily|perplex/.test(n)) return '🔎';
  if (/design|figma|canva/.test(n)) return '🎨';
  if (/drive|file|dropbox|box/.test(n)) return '📁';
  return '🧩';
}

function toolkitNoAuth(toolkit) {
  return !!(toolkit && (toolkit.noAuth === true ||
    (Array.isArray(toolkit.authSchemes) && toolkit.authSchemes.some((scheme) =>
      typeof scheme === 'string' && scheme.trim().toUpperCase() === 'NONE'))));
}

function appGroup(slug, categories) {
  const hit = APP_DEFAULTS.find((a) => a[0] === slug);
  if (hit) return hit[2];
  const c = (categories && categories[0] && categories[0].name) || 'More apps';
  return String(c).replace(/\b[a-z]/g, (m) => m.toUpperCase());
}

async function loadApps(limit) {
  if (appCache.at !== null && Date.now() - appCache.at < 600000) return appCache.items;
  // Expired discoveries must never survive a failed refresh, including an empty result.
  appCache = { at: null, items: [] };
  let r;
  try {
    r = await composio.toolkits('', Math.min(Number(limit) || 100, 100));
  } catch {
    throw new Error('The SIDDHI CONNECT work-app catalog could not be refreshed. Check provider connectivity before trying again.');
  }
  if (!r || r.ok !== true || r.configured === false || !Array.isArray(r.toolkits) ||
      !r.toolkits.every((a) => a && typeof a === 'object' && !Array.isArray(a) && typeof a.slug === 'string')) {
    const error = new Error(r && r.configured === false
      ? 'The SIDDHI CONNECT work-app catalog is unavailable: the gateway is not configured for this workspace.'
      : 'Work-app discovery returned an unsuccessful or invalid result.');
    error.code = r && r.configured === false ? 'COMPOSIO_UNCONFIGURED' : 'COMPOSIO_CATALOG_INVALID';
    throw error;
  }
  appCache = { at: Date.now(), items: await ensureCurated(r.toolkits) };
  return appCache.items;
}

/* Discovery returns one page of a catalog of thousands, and that page is not the same page twice.
   The apps SIDDHI actually does work through must never depend on which page came back, so a curated
   app missing from the page is looked up by its own slug and appended. */
async function ensureCurated(items) {
  const known = new Set(items.map((t) => String(t.slug || '').toLowerCase()));
  const missing = APP_DEFAULTS.map((a) => a[0]).filter((slug) => !known.has(slug));
  for (let i = 0; i < missing.length; i += 6) {
    const found = await Promise.all(missing.slice(i, i + 6).map(async (slug) => {
      try {
        const r = await composio.toolkits(slug, 5);
        return r && r.ok === true && Array.isArray(r.toolkits)
          ? r.toolkits.find((t) => t && String(t.slug || '').toLowerCase() === slug) || null
          : null;
      } catch { return null; }
    }));
    for (const t of found) if (t) items.push(t);
  }
  return items;
}

/* ── 3. provider readiness ──────────────────────────────────────────────── */

async function wahaState() {
  let r;
  try { r = await waha.status(); } catch { r = null; }
  const configured = r && typeof r.configured === 'boolean' ? r.configured : null;
  const configuredSession = r && typeof r.configuredSession === 'string' &&
    /^[A-Za-z0-9_.-]{1,128}$/.test(r.configuredSession) ? r.configuredSession : null;
  const sessionStatus = r && ['WORKING', 'STOPPED', 'STARTING', 'SCAN_QR_CODE', 'FAILED', 'MISSING', 'UNKNOWN'].includes(r.sessionStatus)
    ? r.sessionStatus : null;
  const reachable = !!(r && r.reachable === true && !r.error);
  const working = !!(r && r.working === true && configured === true && reachable && configuredSession && sessionStatus === 'WORKING');
  // Explicit fields only: provider errors, URLs, keys and session metadata stay private.
  const out = { configured, reachable, configuredSession, sessionStatus,
    checkedAt: r && typeof r.checkedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.checkedAt) ? r.checkedAt : null,
    working, stage: working ? 'live' : configured === false ? 'setup' : reachable && sessionStatus ? 'ready' : 'error' };
  if (out.stage === 'setup') out.error = 'WAHA is not configured.';
  if (out.stage === 'error') out.error = 'WAHA session status check failed.';
  return out;
}

function wahaAccount(status) {
  /* The session id names an internal bridge, so the product label is what the owner reads; id stays
     intact because disconnect and verify calls are keyed on it. */
  return status.working ? { id: status.configuredSession, label: 'WhatsApp business line', expired: false, issues: [] } : null;
}

async function providers(q) {
  const check = async (backend, label) => {
    try {
      const p = await backend.status();
      if (!p || typeof p.configured !== 'boolean' || typeof p.reachable !== 'boolean') {
        return { configured: p && typeof p.configured === 'boolean' ? p.configured : null,
          reachable: false, error: label + ' provider status returned an invalid result.' };
      }
      // Provider errors can contain credentials; never forward their raw text.
      return Object.assign({}, p, p.error ? { error: label + ' provider status check failed.' } : {});
    } catch {
      return { configured: null, reachable: false, error: label + ' provider status check failed.' };
    }
  };
  const [z, c, w, m] = await Promise.all([
    check(zernio, 'Channel gateway'),
    check(composio, 'Work-app gateway'),
    wahaState(),
    q ? mail.status(q).catch(() => ({ connected: false, account: null })) : Promise.resolve({ connected: false, account: null })
  ]);
  const g = { configured: !!(google.hasCreds && google.hasCreds()) };
  const stage = (p) => (p.error ? 'error' : p.configured === false ? 'setup' : p.configured === true && p.reachable === true ? 'ready' : 'error');
  return {
    zernio: Object.assign({ id: 'zernio', label: 'SIDDHI CONNECT', role: 'channels' }, z, { stage: stage(z) }),
    composio: Object.assign({ id: 'composio', label: 'SIDDHI CONNECT', role: 'work apps' }, c, { stage: stage(c) }),
    google: Object.assign({ id: 'google', label: 'Google OAuth', role: 'workspace' }, g, { stage: g.configured ? 'ready' : 'setup' }),
    waha: Object.assign({ id: 'waha', label: 'SIDDHI CONNECT', role: 'managed revenue line' }, w),
    mail: { id: 'mail', label: 'Professional mail', role: 'email', configured: m.connected, reachable: m.connected, stage: m.connected ? 'ready' : 'setup' }
  };
}

/* ── 4. live state ──────────────────────────────────────────────────────── */

async function liveAccounts(q) {
  const out = { zernio: new Map(), composio: new Map(), google: null, mail: null };
  const [za, ca, zh, gs, ms] = await Promise.all([
    zernio.accounts().catch(() => ({ accounts: [] })),
    composio.connectedAccounts().catch(() => ({ accounts: [] })),
    zernio.healthAll().catch(() => ({ accounts: [] })),
    q ? google.status(q).catch(() => null) : Promise.resolve(null),
    q ? mail.status(q).catch(() => ({ connected: false, account: null })) : Promise.resolve({ connected: false, account: null })
  ]);

  /* Zernio reports dead tokens on /accounts/health — surface those as
     `expired` so the owner sees "Reconnect", exactly like Claude does. */
  const bad = new Map();
  for (const h of (zh && zh.accounts) || []) {
    if (h && h.needsReconnect) bad.set(h.accountId, h.issues || ['needs reconnect']);
  }

  for (const a of (za && za.accounts) || []) {
    if (!a || !a.platform) continue;
    if (a.active === false) continue;
    if (out.zernio.has(a.platform)) continue;
    const issues = bad.get(a.id) || null;
    out.zernio.set(a.platform, {
      id: a.id,
      label: a.username || a.name || a.platform,
      expired: !!issues,
      issues: issues || []
    });
  }
  for (const a of (ca && ca.accounts) || []) {
    if (!a || !a.toolkit) continue;
    const st = String(a.status || '').toUpperCase();
    const alive = (st === 'ACTIVE' || st === 'CONNECTED') && a.isDisabled !== true && a.disabled !== true;
    const row = alive
      ? { id: a.id, label: a.toolkit, expired: false, issues: [] }
      /* A grant the owner already made and that has since died is not the same as an app they never
         touched: it needs a re-tap, so the row stays visible and marked expired. */
      : { id: a.id, label: a.toolkit, expired: true, issues: [a.isDisabled === true || a.disabled === true ? 'disabled' : 'expired'], status: a.isDisabled === true || a.disabled === true ? 'DISABLED' : st || 'UNKNOWN', at: String(a.updatedAt || '').slice(0, 40) };
    const seen = out.composio.get(a.toolkit);
    if (seen && (alive || !seen.expired)) continue;
    out.composio.set(a.toolkit, row);
  }
  if (gs && gs.linked) out.google = { id: 'google', label: gs.email || 'Google account', expired: false, issues: [] };
  if (ms && ms.connected) out.mail = ms.account;
  return out;
}

/* Serializable view of what is connected right now. A dead authorisation never counts as connected;
   it is reported separately in `attention` so the owner sees exactly what needs a re-tap. */
async function state(q) {
  const [live, prov] = await Promise.all([liveAccounts(q), providers(q)]);
  const connected = [];
  for (const [p, acc] of live.zernio) {
    if (acc && acc.expired) continue;
    connected.push(Object.assign({ key: 'zernio:' + p, provider: 'zernio' }, acc));
  }
  for (const [p, acc] of live.composio) {
    if (acc && acc.expired) continue;
    connected.push(Object.assign({ key: 'composio:' + p, provider: 'composio' }, acc));
  }
  if (live.google) connected.push(Object.assign({ key: 'google:workspace', provider: 'google' }, live.google));
  if (live.mail) connected.push(Object.assign({ key: 'mail:hostinger', provider: 'mail' }, live.mail));
  const wa = wahaAccount(prov.waha);
  if (wa) connected.push(Object.assign({ key: 'waha:whatsapp', provider: 'waha' }, wa));
  /* Everything the owner once authorised and that no longer works, listed once with its reason, so any
     screen can offer the re-tap instead of failing later inside a feature. */
  const attention = [];
  for (const [p, acc] of live.zernio) {
    if (acc && acc.expired) attention.push({ key: 'zernio:' + p, provider: 'zernio', id: acc.id || null, status: 'needs_reconnect', issues: acc.issues || [] });
  }
  for (const [p, acc] of live.composio) {
    if (acc && acc.expired) attention.push({ key: 'composio:' + p, provider: 'composio', id: acc.id || null, status: String(acc.status || 'EXPIRED').toLowerCase(), issues: acc.issues || [], at: acc.at || null });
  }
  return {
    ok: true,
    providers: prov,
    connected,
    attention,
    counts: { total: connected.length, expired: attention.length }
  };
}

/* Auto-prune: expired connectors drop out of the connected list. Zernio's
   health endpoint reports dead tokens (needsReconnect); Google reports a dead
   user via a failed userinfo while stale tokens sit on disk; Composio reports
   disabled/expired accounts. Idempotent — the boot sweep runs it every 10 min,
   and deleting only what the provider already says is dead is safe. */
async function prune(q) {
  const out = { ok: true, pruned: { zernio: 0, google: 0, composio: 0 }, removed: [] };
  const safe = async (fn) => { try { return await fn(); } catch (e) { return null; } };
  const esc = (s) => String(s || '').replace(/'/g, "''");

  const health = await safe(() => zernio.healthAll());
  for (const h of (health && health.accounts) || []) {
    if (!h || !h.accountId || !h.needsReconnect) continue;
    const r = await safe(() => zernio.disconnect(h.accountId));
    if (r && r.ok) { out.pruned.zernio++; out.removed.push('zernio:' + String(h.platform || h.accountId)); }
  }

  const gs = await safe(() => google.status(q));
  if (gs && !gs.linked && gs.configured) {
    const r = await safe(() => google.clear(q));
    if (r && r.ok) { out.pruned.google++; out.removed.push('google:workspace'); }
  }

  /* Composio: no auto-delete. The app already excludes disabled/dead
     accounts from the connected list (liveAccounts filter), and deleting
     them server-side is permanent — it can strand team tool calls that
     would otherwise re-activate without a re-consent. */

  const total = out.pruned.zernio + out.pruned.google + out.pruned.composio;
  if (total) {
    try {
      await q(`insert into siddhi_heal_log (node, action, detail) values ('connect', 'prune-expired', left('pruned ' + ${total} + ' expired connector(s): ${esc(out.removed.join(', '))}', 220))`);
    } catch {}
  }
  out.total = total;
  return out;
}

function itemStage(providerStage, account) {
  if (account && account.expired) return 'expired';
  if (account) return 'live';
  if (providerStage === 'setup') return 'setup';
  if (providerStage === 'error') return 'error';
  return 'ready';
}

/* ── 5. catalog ─────────────────────────────────────────────────────────── */

async function catalog(q) {
  const prov = await providers(q);
  const live = await liveAccounts(q);

  const channels = CHANNELS.map(([id, name, group, icon, risk, blurb]) => {
    const acc = live.zernio.get(id) || null;
    return {
      key: 'zernio:' + id, id, name, group, icon,
      provider: 'zernio', providerLabel: 'SIDDHI CONNECT',
      mode: MODE[id] || 'oauth', risk, blurb,
      scopes: SCOPES[id] || '',
      interactive: ['instagram', 'facebook', 'twitter', 'linkedin', 'slack', 'discord', 'telegram', 'whatsapp'].includes(id),
      stage: itemStage(prov.zernio.stage, acc),
      account: acc
    };
  });

  let appsRaw = [];
  prov.composio.catalog = {
    available: false, stage: prov.composio.stage,
    error: prov.composio.error || (prov.composio.stage === 'setup'
      ? 'The SIDDHI CONNECT work-app catalog is unavailable: the gateway is not configured for this workspace.'
      : 'The SIDDHI CONNECT work-app catalog is unavailable: provider readiness has not been established.')
  };
  if (prov.composio.stage === 'ready') {
    try {
      appsRaw = await loadApps(100);
      prov.composio.catalog = { available: true, stage: appsRaw.length ? 'available' : 'empty', error: null };
    } catch (error) {
      const setup = error.code === 'COMPOSIO_UNCONFIGURED';
      if (setup) prov.composio.configured = false;
      prov.composio.stage = setup ? 'setup' : 'error';
      prov.composio.error = error.message;
      prov.composio.catalog = { available: false, stage: prov.composio.stage, error: error.message };
    }
  }
  const seen = new Set();
  const apps = [];
  for (const a of appsRaw) {
    const slug = String(a.slug || '').toLowerCase();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    /* A toolkit named after the gateway itself is vendor boilerplate the owner can never brief work
       to, and its upstream description names the back end. Neither reaches their screen. */
    if (/composio|zernio/i.test(slug + ' ' + String(a.name || ''))) continue;
    apps.push({
      key: 'composio:' + slug, id: slug,
      name: a.name || slug, group: appGroup(slug, a.categories),
      icon: appIcon(slug, a.name), provider: 'composio', providerLabel: 'SIDDHI CONNECT',
      mode: toolkitNoAuth(a) ? 'installed' : 'oauth',
      risk: APP_RISK[slug] || 'write',
      blurb: String(a.description || '').slice(0, 160) || (a.toolsCount ? a.toolsCount + ' tools available' : ''),
      scopes: '',
      interactive: false,
      stage: itemStage(prov.composio.stage, live.composio.get(slug) || null),
      account: live.composio.get(slug) || null
    });
  }

  const extras = [
    {
      key: 'google:workspace', id: 'workspace', name: 'Google (native)', group: 'Email & Calendar',
      icon: '🇬', provider: 'google', providerLabel: 'Google OAuth', mode: 'oauth', risk: 'send',
      blurb: 'Gmail + Calendar + Drive with SIDDHI’s own OAuth client — no reseller in the middle.',
      scopes: 'read', interactive: false,
      stage: itemStage(prov.google.stage, live.google), account: live.google
    },
    {
      key: 'mail:hostinger', id: 'hostinger', name: 'Hostinger Professional Mail', group: 'Email & Calendar',
      icon: '✉️', provider: 'mail', providerLabel: 'SIDDHI CONNECT', mode: 'credentials', risk: 'send',
      blurb: 'Send from your professional mailbox after approval. Credentials stay encrypted on the SIDDHI VPS.',
      scopes: '', interactive: false, stage: live.mail ? 'live' : prov.mail.stage, account: live.mail
    },
    {
      key: 'waha:whatsapp', id: 'whatsapp', name: 'WhatsApp (SIDDHI line)', group: 'Messaging',
      icon: '🟢', provider: 'waha', providerLabel: 'SIDDHI CONNECT', mode: 'installed', risk: 'send',
      blurb: 'The WhatsApp number your outreach engine works from. It goes live only when that number is paired by your own scan — SIDDHI never pairs it by itself.',
      scopes: '', interactive: true, stage: prov.waha.stage, account: wahaAccount(prov.waha), status: prov.waha
    }
  ];

  /* A connector whose authorisation died keeps its tile and its account id: the owner needs the
     Reconnect entry point, and a vanished tile reads as "not available here" rather than "tap again". */
  const all = [...channels, ...extras, ...apps];
  const groups = [];
  for (const it of all) {
    let g = groups.find((x) => x.group === it.group);
    if (!g) { g = { group: it.group, items: [] }; groups.push(g); }
    g.items.push(it);
  }
  groups.sort((a, b) => b.items.filter((i) => i.stage === 'live').length - a.items.filter((i) => i.stage === 'live').length);

  return {
    ok: true,
    partial: !prov.composio.catalog.available,
    providers: prov,
    groups,
    totals: {
      items: all.length,
      channels: channels.length,
      apps: apps.length,
      live: all.filter((i) => i.stage === 'live').length,
      ready: all.filter((i) => i.stage === 'ready').length,
      expired: all.filter((i) => i.stage === 'expired').length,
      setup: all.filter((i) => i.stage === 'setup').length
    }
  };
}

/* ── 6. one state machine for every provider ────────────────────────────── */

function splitKey(key) {
  const s = String(key || '').trim();
  const i = s.indexOf(':');
  if (i < 0) return ['', s];
  return [s.slice(0, i).toLowerCase(), s.slice(i + 1)];
}

function norm(key, kind, extra) {
  if (kind === 'oauth') {
    // URL parsing repairs some unsafe inputs, so check the raw redirect first.
    try {
      const url = extra && extra.url;
      if (typeof url !== 'string' || !/^https:\/\/[^/?#\s\\]+(?:[/?#]|$)/i.test(url) || /[\u0000-\u0020\u007f\\]/.test(url)) throw new Error();
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) throw new Error();
    } catch {
      return { ok: false, key, kind: 'error', message: 'provider returned an invalid OAuth URL' };
    }
  }
  return Object.assign({ ok: true, key, kind }, extra || {});
}

function zernioStartFailure(key, r) {
  if (r.rateLimited) return { ok: false, key, kind: 'rate_limit', retryAfter: r.retryAfter || 17, message: r.error || ('The posting gateway is rate-limiting — pause about ' + (r.retryAfter || 17) + 's and tap again.') };
  if (r.needs_key) return { ok: false, key, kind: 'setup', message: r.message };
  if (r.details && r.details.code === 'PAYMENT_REQUIRED') {
    /* The billing destination must keep working, so the real dashboard URL passes through as-is.
       Every text field that reaches the owner says SIDDHI CONNECT — never the provider name.
       The UI renders its own title/label for kind:'billing', so none is added here. */
    return {
      ok: false, key, kind: 'billing',
      url: r.details.dashboard_url || 'https://zernio.com/dashboard?tab=billing',
      reason: r.details.reason || 'free_tier_exceeded',
      message: 'Billing blocks this connect in SIDDHI CONNECT. Add a payment method on the billing page to continue.'
    };
  }
  return null;
}

async function start(q, key, opts = {}) {
  try {
    return await startFlow(q, key, opts);
  } catch {
    // Provider exceptions may contain credentials, so expose only a safe message.
    return { ok: false, key, kind: 'error', message: 'Provider connect failed. Check connection status before trying again.' };
  }
}

async function startFlow(q, key, opts) {
  const [prov, id] = splitKey(key);
  if (!prov || !id) return { ok: false, key, kind: 'error', message: 'key must look like provider:id' };

  if (prov === 'mail') {
    if (id !== 'hostinger') return { ok: false, key, kind: 'error', message: 'unknown mailbox provider' };
    const current = await mail.status(q);
    return norm(key, 'credentials', {
      fields: ['email', 'displayName', 'password'],
      message: 'Use your Hostinger professional mailbox password. SIDDHI verifies SMTP access before saving it encrypted; sending always waits for your approval.',
      submit: '/api/connect/credentials',
      account: current.account,
      connected: current.connected
    });
  }

  if (prov === 'zernio') {
    if (!CHANNEL_KEYS.has(id)) return { ok: false, key, kind: 'error', message: 'unknown channel: ' + id };
    const mode = MODE[id] || 'oauth';

    /* Telegram is not OAuth: the gateway issues a 15-minute code, the owner makes the
       SIDDHI CONNECT bot an admin of the channel and sends it the code. */
    if (mode === 'code') {
      const t = await zernio.telegramCode(opts.profileId);
      if (!t.ok) {
        const ls = (zernio.lastProfileState && zernio.lastProfileState()) || null;
        if (ls && ls.rateLimited) return { ok: false, key, kind: 'rate_limit', retryAfter: ls.retryAfter || 17, message: 'The posting gateway is rate-limiting — pause about ' + (ls.retryAfter || 17) + 's and tap again.' };
        return { ok: false, key, kind: 'error', message: t.error || 'could not generate a Telegram code' };
      }
      return norm(key, 'code', {
        code: t.code,
        botUsername: t.botUsername,
        expiresIn: t.expiresIn || 900,
        message: 'Make the SIDDHI CONNECT bot (' + (t.botUsername || 'see below') + ') an admin of your channel, then send it this code: ' + (t.code || '') + '. It expires in 15 minutes.',
        poll: true
      });
    }
    /* Credential flows (Bluesky app password, IMAP) need fields, not a redirect. */
    if (mode === 'credentials') {
      return norm(key, 'credentials', {
        fields: id === 'bluesky' ? ['identifier', 'appPassword'] : ['host', 'port', 'username', 'password'],
        message: id === 'bluesky'
          ? 'Bluesky uses an app password (Settings → App Passwords), never your main password.'
          : 'Mailbox over IMAP: host, port, username, password.',
        submit: '/api/connect/credentials'
      });
    }
    if (mode === 'shop-domain') {
      if (opts.shop) {
        const r = await zernio.connect(id, { origin: opts.origin, callbackUrl: opts.callbackUrl || returnUrl(key, opts), shop: opts.shop, welcome: opts.welcome !== false, brandName: opts.brandName || 'SIDDHI' });
        const failure = zernioStartFailure(key, r);
        if (failure) return failure;
        if (r.kind === 'oauth' && r.authUrl) return norm(key, 'oauth', { url: r.authUrl, state: r.state, poll: true, message: 'Approve in the Shopify window for ' + r.profileId + ' — store ' + opts.shop });
        if (r.kind === 'already') return norm(key, 'installed', { message: r.message, accountId: r.accountId });
        return { ok: false, key, kind: 'error', message: r.error || r.message || 'shopify connect failed' };
      }
      return norm(key, 'credentials', { fields: ['shop'], message: "Shopify is per store — enter the store's myshopify.com domain first.", submit: '/api/connect/start' });
    }
    if (mode === 'choice') {
      if (opts.wpMode === 'token') {
        return norm(key, 'credentials', { fields: ['siteUrl', 'username', 'password'], message: 'Self-hosted WordPress: the site HTTPS URL plus an application password (WordPress admin → Users → Application Passwords).', submit: '/api/connect/credentials' });
      }
      if (opts.wpMode === 'oauth') {
        const r = await zernio.connect(id, { origin: opts.origin, callbackUrl: opts.callbackUrl || returnUrl(key, opts), welcome: opts.welcome !== false, brandName: opts.brandName || 'SIDDHI' });
        const failure = zernioStartFailure(key, r);
        if (failure) return failure;
        if (r.kind === 'oauth' && r.authUrl) return norm(key, 'oauth', { url: r.authUrl, state: r.state, poll: true, message: 'WordPress.com: approve in the OAuth window.' });
        if (r.kind === 'already') return norm(key, 'installed', { message: r.message, accountId: r.accountId });
        if (r.kind === 'guide' && r.url) return norm(key, 'guide', { url: r.url, message: r.message || 'This channel needs its provider’s own verification step — open the setup page to finish.' });
        return { ok: false, key, kind: 'error', message: r.error || 'wordpress connect failed' };
      }
      return norm(key, 'choice', { options: ['WordPress.com (OAuth)', 'Self-hosted (app password)'], message: 'WordPress.com signs in with OAuth; self-hosted uses an application password.' });
    }
    if (mode === 'guide') {
      const d = await zernio.connect(id, { origin: opts.origin, callbackUrl: opts.callbackUrl || returnUrl(key, opts) });
      const failure = zernioStartFailure(key, d);
      if (failure) return failure;
      /* The provider docs URL is intentionally not built or surfaced here under the SIDDHI CONNECT
         white-label rule — pass through only a url the upstream guide response actually supplied. */
      if (d.kind === 'guide' && d.ok !== false) return norm(key, 'guide', { url: d.url, message: d.message || 'This channel needs its provider’s own verification step before it can post.' });
      return { ok: false, key, kind: 'error', message: d.error || d.message || 'connect failed' };
    }

    const r = await zernio.connect(id, {
      origin: opts.origin,
      callbackUrl: opts.callbackUrl || returnUrl(key, opts),
      scopes: NO_SCOPES.has(id) ? '' : (SCOPES[id] || ''),
      welcome: opts.welcome !== false,
      brandName: opts.brandName || 'SIDDHI',
      logoUrl: opts.logoUrl,
      reconnectAccountId: opts.reconnectAccountId || opts.accountId || ''
    });
    const failure = zernioStartFailure(key, r);
    if (failure) return failure;
    if (r.kind === 'oauth' && r.authUrl) {
      return norm(key, 'oauth', {
        url: r.authUrl, state: r.state, poll: true, needsSelection: ['facebook', 'linkedin', 'pinterest', 'googlebusiness', 'snapchat', 'instagram'].includes(id),
        message: 'Approve in the ' + id + ' window, then come back — SIDDHI CONNECT hosts any Page/board/org picker for you.'
      });
    }
    if (r.kind === 'already') return norm(key, 'installed', { message: r.message, accountId: r.accountId });
    if (r.kind === 'guide' && r.url) return norm(key, 'guide', { url: r.url, message: r.message || 'This channel needs its provider’s verification step.' });
    return { ok: false, key, kind: 'error', message: r.error || r.message || 'connect failed' };
  }

  if (prov === 'composio') {
    const cb = opts.callbackUrl || returnUrl(key, opts);
    const r = await composio.connectLink(opts.userId || 'siddhi-owner', id, cb);
    if (!r.ok) {
      /* Composio is honest about toolkits that need no auth or custom auth configs.
         Do not bury the distinction in a generic "error". */
      const e = r.error && typeof r.error === 'object' ? r.error : null;
      const code = (e && (e.slug || e.code)) || '';
      if (code === 'ToolRouterV2_ToolkitsIsNoAuth') {
        return norm(key, 'installed', { message: id + ' needs no sign-in — open APIs. Available to every session.' });
      }
      if (code === 'ToolRouterV2_NoManagedAuth') {
        /* The provider console URL is intentionally not surfaced under the SIDDHI CONNECT white-label rule. */
        return { ok: false, key, kind: 'setup', message: id + ' has no managed sign-in inside SIDDHI CONNECT — ask whoever provisions this workspace to set up its own auth configuration, then tap Connect again.' };
      }
      return { ok: false, key, kind: r.configured === false ? 'setup' : 'error', message: (e && e.message) || r.error || 'connect failed' };
    }
    const url = r.redirectUrl || r.redirect_url || r.url;
    if (!url) return { ok: false, key, kind: 'error', message: 'provider returned no redirect url' };
    return norm(key, 'oauth', { url, poll: true, message: 'Approve access to ' + id + ', then come back.' });
  }

  if (prov === 'google') {
    if (!(google.hasCreds && google.hasCreds())) return { ok: false, key, kind: 'setup', message: 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set on the API host' };
    const r = google.authUrl();
    if (!r.ok) return { ok: false, key, kind: 'setup', message: r.error };
    return norm(key, 'oauth', { url: r.url, poll: true, message: 'Approve in the Google window, then come back.' });
  }

  if (prov === 'waha') {
    if (id !== 'whatsapp') return { ok: false, key, kind: 'error', message: 'This WhatsApp check only applies to the WhatsApp connection.' };
    const status = await wahaState();
    return { ok: status.working, key, kind: status.working ? 'installed' : status.stage === 'setup' ? 'setup' : 'error',
      stage: status.stage, account: wahaAccount(status), status,
      message: status.working ? 'Your WhatsApp session reports connected. Status only; no connection changes were made.'
        : status.error || 'Your WhatsApp session is not reporting connected. Status only; no connection changes were made.' };
  }

  return { ok: false, key, kind: 'error', message: 'SIDDHI CONNECT has no entry for this connection.' };
}

async function verify(q, key) {
  const [prov, id] = splitKey(key);
  if (prov === 'mail') {
    if (id !== 'hostinger') return { ok: false, key, stage: 'error', account: null };
    const current = await mail.status(q);
    return { ok: current.connected, key, stage: current.connected ? 'live' : 'ready', account: current.account };
  }
  if (prov === 'waha') {
    if (id !== 'whatsapp') return { ok: false, key, stage: 'error', account: null, message: 'This WhatsApp check only applies to the WhatsApp connection.' };
    const status = await wahaState();
    return { ok: status.working, key, stage: status.stage, account: wahaAccount(status), status };
  }
  const live = await liveAccounts(q);
  if (prov === 'zernio') {
    let acc = live.zernio.get(id) || null;
    /* Telegram's own status endpoint is authoritative while the code is pending */
    if (id === 'telegram' && !acc) {
      const t = await zernio.telegramStatus().catch(() => null);
      if (t && t.connected) acc = t.account
        ? { id: String(t.account.id || t.account._id || 'telegram'), label: t.account.username || t.account.name || 'telegram', expired: false, issues: [] }
        : { id: 'telegram', label: 'telegram', expired: false, issues: [] };
    }
    return { ok: !!(acc && !acc.expired), key, stage: itemStage('ready', acc), account: acc };
  }
  if (prov === 'composio') {
    const acc = live.composio.get(id) || null;
    return { ok: !!(acc && !acc.expired), key, stage: itemStage('ready', acc), account: acc };
  }
  if (prov === 'google') {
    return { ok: !!live.google, key, stage: live.google ? 'live' : 'ready', account: live.google };
  }
  return { ok: false, key, stage: 'error', message: 'unknown provider: ' + prov };
}

async function revoke(q, key, accountId) {
  const [prov, id] = splitKey(key);
  if (prov === 'zernio') {
    if (!accountId) return { ok: false, error: 'accountId required' };
    return zernio.disconnect(String(accountId));
  }
  if (prov === 'composio') {
    if (!accountId) return { ok: false, error: 'accountId required' };
    return composio.disconnect(String(accountId));
  }
  if (prov === 'google') return google.disconnect(q);
  if (prov === 'mail') {
    if (id !== 'hostinger') return { ok: false, error: 'unknown mailbox provider' };
    return mail.revoke(q);
  }
  if (prov === 'waha') return { ok: false, error: 'the WhatsApp line is owned by the revenue engine — disconnect it there' };
  return { ok: false, error: 'unknown provider: ' + prov };
}

/* ── 8. credential-based connects (Bluesky, self-hosted WordPress) ─────────
   Docs: docs.zernio.com/guides/connecting-accounts#bluesky
   state = <currentUserId>-<profileId>, where currentUserId comes from
   GET /v1/users — a retried credential call can never fork the tenant. */
async function credentials(q, key, values = {}, opts = {}) {
  if (!key || typeof key !== 'string') return { ok: false, error: 'key must look like provider:id' };
  const [prov, id] = splitKey(key);
  if (!prov || !id) return { ok: false, error: 'key must look like provider:id (e.g. a channel key from the SIDDHI CONNECT catalog)' };
  const v = values || {};

  if (prov === 'mail') {
    if (id !== 'hostinger') return { ok: false, error: 'unknown mailbox provider' };
    try {
      return await mail.configure(q, v);
    } catch (error) {
      return { ok: false, error: String(error && error.message || 'Professional mail setup failed').slice(0, 240) };
    }
  }

  if (prov === 'zernio' && id === 'bluesky') {
    const profileId = opts.profileId || (await zernio.resolveProfile('siddhi-owner'));
    if (!profileId) return { ok: false, error: 'could not resolve the workspace profile' };
    const u = await zernio.call('/v1/users').catch(() => null);
    const uid = (u && u.json && (u.json.currentUserId || (u.json.user && u.json.user._id) || u.json._id)) || 'siddhi-owner';
    const body = {
      identifier: String(v.identifier || '').trim(),
      appPassword: String(v.appPassword || ''),
      state: uid + '-' + profileId
    };
    if (!body.identifier || !body.appPassword) return { ok: false, error: 'identifier + appPassword required' };
    const r = await zernio.call('/v1/connect/bluesky/credentials', { method: 'POST', body });
    if (!r.ok) return { ok: false, error: r.error || 'bluesky credentials rejected' };
    return { ok: true, kind: 'connected', key, account: (r.json && r.json.account) || null, message: ((r.json && r.json.account && r.json.account.username) || 'bluesky') + ' connected.' };
  }

  if (prov === 'zernio' && id === 'wordpress') {
    const body = {
      siteUrl: String(v.siteUrl || '').trim().replace(/\/$/, ''),
      username: String(v.username || '').trim(),
      password: String(v.password || '')
    };
    if (!/^https:\/\//i.test(body.siteUrl)) return { ok: false, error: 'siteUrl must be https' };
    if (!body.username || !body.password) return { ok: false, error: 'username + application password required' };
    const r = await zernio.call('/v1/connect/wordpress/token', { method: 'POST', body });
    if (!r.ok) return { ok: false, error: r.error || 'wordpress application password rejected' };
    return { ok: true, kind: 'connected', key, account: (r.json && r.json.account) || null, message: ((r.json && r.json.account && r.json.account.username) || body.siteUrl) + ' connected.' };
  }

  if (prov === 'zernio' && id === 'imap') {
    /* The provider docs URL is intentionally not surfaced under the SIDDHI CONNECT white-label rule. */
    return { ok: false, kind: 'guide', error: 'IMAP mailboxes connect through the hosted email link inside SIDDHI CONNECT — tap Connect on this tile to open it for any address.' };
  }

  return { ok: false, error: 'no credential flow for ' + key };
}

/* Zernio returns ?error=…&error_message=…&is_user_fixable=… on failures and
   ?connected=…&accountId=…&username=… on success. One decoder, so the app can
   show the same sentence no matter which channel it was. */
const CALLBACK_ERRORS = {
  oauth_denied: 'You declined the consent screen. Nothing was connected — tap Connect to try again.',
  no_facebook_pages: 'No usable Facebook Page was picked. Reconnect and tick the Page (or create one first).',
  payment_required: 'Billing is blocking this channel. Add a payment method, then connect again.',
  reconnect_required: 'The provider wants a fresh sign-in for this account.',
  ads_addon_required: 'Ads needs the ads add-on on the provider account.',
  connection_failed: 'The provider refused the callback — usually a replayed or expired link. Start again.',
  invalid_state: 'That link expired (30-minute window). Tap Connect to start a fresh one.',
  invalid_field_value: 'A required field was missing (Page, ad account, or scopes).',
  platform_beta_restricted: 'The provider has not approved this app yet.'
};

function explainCallback(search) {
  const s = String(search || '').replace(/^\?/, '');
  const p = new URLSearchParams(s);
  const prov = p.get('provider');
  /* Google lands here with provider=google&status=success|error */
  if (prov === 'google') {
    const ok = String(p.get('status') || '').toLowerCase() === 'success';
    return {
      ok,
      platform: 'google',
      accountId: '',
      message: ok ? 'Google connected ✓ — live Gmail, Calendar, Drive and Sheets now render in SIDDHI.' : 'Google connection failed — nothing was stored. Tap Connect to try again.'
    };
  }
  if (p.get('status')) {
    const ok = String(p.get('status')).toLowerCase() === 'success';
    return {
      ok,
      platform: 'composio',
      accountId: p.get('connected_account_id') || '',
      message: ok ? 'Connected ✓' : 'Connect failed — tap Connect to try again.'
    };
  }
  const err = p.get('error');
  if (err) {
    return {
      ok: false,
      error: err,
      platform: p.get('platform') || '',
      message: p.get('error_message') || CALLBACK_ERRORS[err] || ('Connect failed (' + err + ').'),
      fixable: p.get('is_user_fixable') === 'true',
      reason: p.get('error_reason') || '',
      stage: p.get('stage') || 'authorize',
      requestId: p.get('request_id') || ''
    };
  }
  if (p.get('connected')) {
    return {
      ok: true,
      platform: p.get('connected'),
      accountId: p.get('accountId') || '',
      username: p.get('username') || '',
      profileId: p.get('profileId') || '',
      stage: p.get('stage') || 'callback',
      message: (p.get('username') || p.get('connected')) + ' connected.'
    };
  }
  return { ok: null, message: 'No connection result in the URL.' };
}

/* ── 8. connector detail — real endpoints + live stats for the detail sheet ── */

const ZERNIO_ENDPOINTS = [
  { method: 'GET', path: '/accounts', label: 'List connected channel accounts', tap: false },
  { method: 'GET', path: '/accounts/health', label: 'Token health — detects expired logins', tap: false },
  { method: 'GET', path: '/posts?limit=10', label: 'Recent posts + publish status', tap: false },
  { method: 'POST', path: '/posts (isDraft:true)', label: 'Draft a post — staged for your tap', tap: true },
  { method: 'POST', path: '/posts/{id}/publish', label: 'Publish a draft — only after your tap', tap: true },
  { method: 'GET', path: '/analytics?accountId=…', label: 'Reach / engagement analytics', tap: false },
  { method: 'GET', path: '/inbox/conversations', label: 'Unified DM inbox', tap: false },
  { method: 'POST', path: '/inbox/conversations/{id}/messages', label: 'Reply to a DM — staged for your tap', tap: true },
  { method: 'GET', path: '/usage-stats', label: 'Plan quota + message usage', tap: false }
];

const GOOGLE_ENDPOINTS = [
  { method: 'GET', path: 'gmail/v1/users/me/messages?q=is:unread', label: 'Read unread Gmail', tap: false },
  { method: 'POST', path: 'gmail/v1/users/me/messages/send', label: 'Send email — staged for your tap', tap: true },
  { method: 'GET', path: 'calendar/v3/calendars/primary/events', label: 'Upcoming calendar events', tap: false },
  { method: 'POST', path: 'calendar/v3/calendars/primary/events', label: 'Create event — staged for your tap', tap: true },
  { method: 'GET', path: 'drive/v3/files?orderBy=modifiedTime desc', label: 'Recent Drive files', tap: false },
  { method: 'GET', path: 'people/v1/people/me/connections', label: 'Contacts', tap: false },
  { method: 'GET', path: 'oauth2/v2/userinfo', label: 'Linked account identity', tap: false }
];

const WAHA_ENDPOINTS = [
  { method: 'GET', path: '/api/sessions', label: 'WhatsApp session status', tap: false },
  { method: 'GET', path: '/api/chats', label: 'Chat list', tap: false },
  /* Only doors with a real executor are listed. Cold sendText/sendImage to arbitrary numbers have
     no executor in this stack; the proven write is a reply inside an existing gateway thread. */
  { method: 'POST', path: '/api/omni/reply', label: 'Reply in a connected conversation — staged for your tap', tap: true }
];

const MAIL_ENDPOINTS = [
  { method: 'POST', path: '/api/email/send', label: 'Send professional email — staged for your tap', tap: true }
];

function endpointsFor(prov, id) {
  if (prov === 'mail') return id === 'hostinger' ? MAIL_ENDPOINTS : [];
  if (prov === 'zernio') return ZERNIO_ENDPOINTS;
  if (prov === 'google') return GOOGLE_ENDPOINTS;
  if (prov === 'waha') return WAHA_ENDPOINTS;
  if (prov === 'composio') return [
    { method: 'GET', path: '/tools?toolkit_slug=' + encodeURIComponent(id), label: 'Browse provider action metadata — no execution', tap: false },
    { method: 'GET', path: '/connected_accounts', label: 'Connection status', tap: false }
  ];
  return [];
}

/* Owner-bounded metadata only. Never create a session, auth grant or tool run. */
async function actions(q, key, options = {}) {
  const checkedAt = new Date().toISOString();
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const keyPattern = /^[a-z][a-z0-9_-]*:[a-z0-9][a-z0-9_-]{0,99}(?![\s\S])/;
  const slugPattern = /^[A-Za-z0-9_]{1,160}(?![\s\S])/;
  const cursorValid = (value) => typeof value === 'string' && value.length <= 1000 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
  const safeKey = typeof key === 'string' && key.length <= 120 && keyPattern.test(key) ? key : null;
  const fail = (code, status, error) => ({ ok: false, key: safeKey, tools: [], nextCursor: null, checkedAt, code, status, error });
  const invalid = () => fail('CONNECT_ACTIONS_INVALID_REQUEST', 400, 'Invalid connector actions request.');
  let query, toolSlug, limit, cursor;
  try {
    if (!safeKey || !object(options) || Reflect.ownKeys(options).some((field) =>
      !['query', 'toolSlug', 'limit', 'cursor'].includes(field))) return invalid();
    ({ query, toolSlug, limit = 3, cursor } = options);
    if ((query !== undefined && (typeof query !== 'string' || query.length > 200 || /[\u0000-\u001f\u007f-\u009f]/.test(query))) ||
        (toolSlug !== undefined && (typeof toolSlug !== 'string' || !slugPattern.test(toolSlug))) ||
        !Number.isInteger(limit) || limit < 1 || limit > 10 ||
        (cursor !== undefined && !cursorValid(cursor))) return invalid();
  } catch { return invalid(); }
  if (!safeKey.startsWith('composio:')) {
    return fail('CONNECT_ACTIONS_UNSUPPORTED', 422, 'Action metadata browsing is unsupported for this provider.');
  }
  const id = safeKey.slice('composio:'.length);
  let toolkit;
  try {
    // Authority is actual discovered catalog metadata, never APP_DEFAULTS or fuzzy search.
    toolkit = (await loadApps(100)).find((item) => item.slug === id);
  } catch (error) {
    return error && error.code === 'COMPOSIO_UNCONFIGURED'
      ? fail('COMPOSIO_UNCONFIGURED', 503, 'The SIDDHI CONNECT work-app gateway is not configured for this workspace.')
      : fail('CONNECT_ACTIONS_UNAVAILABLE', 503, 'Work-app action metadata is unavailable.');
  }
  if (!toolkit) return fail('CONNECTOR_NOT_FOUND', 404, 'Connector is not in the discovered SIDDHI CONNECT work-app catalog.');
  try {
    // User identity remains inside composio.js; request fields cannot select an owner.
    const result = await composio.tools({ toolkit: id, query, slug: toolSlug, limit, cursor });
    if (result && result.configured === false) return fail('COMPOSIO_UNCONFIGURED', 503, 'The SIDDHI CONNECT work-app gateway is not configured for this workspace.');
    if (result && result.ok === false) {
      if (result.status === 400) return invalid();
      if (result.status === 429) return fail('CONNECT_ACTIONS_RATE_LIMITED', 429, 'Work-app action metadata is rate limited.');
      return fail('CONNECT_ACTIONS_UNAVAILABLE', 502, 'Work-app action metadata is unavailable.');
    }
    const badResult = () => fail('CONNECT_ACTIONS_INVALID_RESPONSE', 502, 'Work-app action metadata returned an invalid result.');
    if (!object(result) || result.ok !== true || !Array.isArray(result.tools) ||
        result.tools.length > (toolSlug === undefined ? limit : 1) ||
        !(result.nextCursor === null || cursorValid(result.nextCursor))) return badResult();
    const seen = new Set(), tools = [];
    const strings = (value) => Array.isArray(value) && value.every((entry) => typeof entry === 'string');
    for (const tool of result.tools) {
      if (!object(tool)) return badResult();
      // Exact-slug lookup overrides the client's toolkit filter: enforce it here too.
      if (tool.toolkit !== id) return fail('CONNECT_ACTIONS_TOOLKIT_MISMATCH', 502, 'Action metadata does not belong to the requested toolkit.');
      if (typeof tool.slug !== 'string' || !slugPattern.test(tool.slug) || seen.has(tool.slug) ||
          (toolSlug !== undefined && tool.slug !== toolSlug) ||
          typeof tool.name !== 'string' || !tool.name.length || typeof tool.description !== 'string' ||
          typeof tool.version !== 'string' || !tool.version.length || !object(tool.inputSchema) ||
          !strings(tool.scopes) || !strings(tool.tags) ||
          typeof tool.noAuth !== 'boolean' || typeof tool.deprecated !== 'boolean') return badResult();
      seen.add(tool.slug);
      // Only the public client contract leaves this registry, not provider response extras.
      tools.push({ slug: tool.slug, name: tool.name, description: tool.description, toolkit: tool.toolkit,
        version: tool.version, inputSchema: tool.inputSchema, scopes: tool.scopes, tags: tool.tags,
        noAuth: tool.noAuth || toolkitNoAuth(toolkit), deprecated: tool.deprecated });
    }
    return { ok: true, key: safeKey, tools, nextCursor: result.nextCursor, checkedAt };
  } catch {
    return fail('CONNECT_ACTIONS_UNAVAILABLE', 503, 'Work-app action metadata is unavailable.');
  }
}

/* A messaging channel's real traffic is its inbox, never /posts. Measured live on the connected
   WhatsApp line on 23 Nov 2026: /posts answered total 0 while the same account held 25 active
   conversations carrying 600 unread messages — so reading posts made a busy line look empty, which
   is what the owner reported as "not fetching connected whatsapp fully". Per-thread history does
   exist: /inbox/conversations/{id}/messages returns {status, messages:[…]}, and the earlier
   "no data" reading was this client asking for .data on that envelope. */
function inboxShape(res) {
  if (!res) return { available: false, reason: 'The inbox could not be read just now. Nothing was changed — try again in a moment.' };
  if (res.ok !== true) {
    return { available: false, throttled: !!res.throttled,
      reason: res.throttled || 'The inbox did not answer (status ' + String(res.status || 'unknown') + '). Nothing was changed — try again in a moment.' };
  }
  const cs = Array.isArray(res.conversations) ? res.conversations : [];
  const at = (c) => Date.parse((c && c.updatedTime) || '') || 0;
  const sorted = cs.slice().sort((a, b) => at(b) - at(a));
  return {
    available: true,
    read_age_ms: res.cached ? Number(res.cache_age_ms) || 0 : 0,
    conversations: cs.length,
    waiting_for_reply: cs.reduce((n, c) => n + (Number(c && c.unreadCount) || 0), 0),
    last_activity: sorted.length ? at(sorted[0]) ? new Date(at(sorted[0])).toISOString() : String(sorted[0].updatedTime || '') : null,
    latest: sorted.slice(0, 3).map((c) => ({
      name: String((c && c.name) || (c && c.phone) || (c && c.participantId) || '').slice(0, 40) || null,
      name_saved: !!(c && c.hasName),
      at: at(c) ? new Date(at(c)).toISOString() : null,
      unread: Number(c && c.unreadCount) || 0,
      text: String((c && c.lastMessage) || '').slice(0, 90)
    }))
  };
}

async function detail(q, key) {
  const [prov, id] = splitKey(key);
  if (!prov || !id) return { ok: false, key, error: 'key must look like provider:id' };
  const cat = await catalog(q);
  let item = null;
  for (const g of cat.groups) { const f = g.items.find((i) => i.key === key); if (f) { item = f; break; } }
  if (!item) return { ok: false, key, error: 'unknown connector: ' + key };

  const safe = async (fn) => { try { return await fn(); } catch (e) { return null; } };
  let stats = null;
  if (prov === 'zernio' && item.account) {
    const messaging = item.group === 'Messaging';
    const [posts, usage, inbox] = await Promise.all([
      safe(() => zernio.posts({ limit: 5 })),
      safe(() => zernio.usage()),
      messaging ? safe(() => zernio.inboxConversations({ platform: id, limit: 25 })) : Promise.resolve(null)
    ]);
    const mine = ((posts && posts.posts) || []).filter((p) => !p.accountId || String(p.accountId) === String(item.account.id) || String(p.platform || '').toLowerCase() === id);
    stats = {
      recentPosts: mine.slice(0, 3).map((p) => ({ id: p.id, status: p.status, text: String(p.text || p.content || '').slice(0, 90), at: p.createdAt || p.created_at || p.scheduledAt || null })),
      usage: (usage && usage.usage) || null
    };
    if (messaging) stats.inbox = inboxShape(inbox);
  } else if (prov === 'composio') {
    const tk = await safe(() => composio.toolkits(id, 1));
    const t = tk && tk.ok === true && Array.isArray(tk.toolkits) && tk.toolkits.find((toolkit) => toolkit && toolkit.slug === id);
    if (t) stats = { toolsCount: t.toolsCount || null, categories: t.categories || [], appUrl: t.appUrl || null, managedAuth: t.managedAuth || [], authSchemes: t.authSchemes || [], noAuth: toolkitNoAuth(t) };
  } else if (prov === 'google') {
    const gs = await safe(() => google.status(q));
    if (gs) stats = { email: gs.email || null, linked: !!gs.linked };
  } else if (prov === 'waha') {
    /* This row is the revenue engine's own WhatsApp number, not a channel the owner connects, and it
       has no posts or inbox of its own to read. The sheet used to come back empty while the header
       chip read FAILED, which looked like SIDDHI had lost a connection. Say what is actually known
       and what only the owner can do about it — pairing is a QR scan on the phone. */
    const st = item.status || {};
    stats = {
      line: {
        managed: true,
        working: !!st.working,
        state: st.sessionStatus || null,
        checked_at: st.checkedAt || null,
        headline: st.working
          ? 'Your sales WhatsApp line is live and reporting in.'
          : st.configured === false
            ? 'No sales WhatsApp line has been set up on this SIDDHI instance yet.'
            : st.reachable === false
              ? 'The messaging service that carries your sales WhatsApp line is not answering, so SIDDHI cannot see the line at all right now.'
              : 'The messaging service is up, but your sales WhatsApp line is logged out of it — its last status was ' + String(st.sessionStatus || 'unknown') + '.',
        needs: st.working ? null
          : 'Reconnecting this line means scanning its QR code from the phone that owns the number. SIDDHI will not do that on its own and has not attempted it — this is the revenue engine’s number, so it waits for your tap.',
        distinct: 'This is a separate WhatsApp number from any channel you connected through SIDDHI CONNECT. Nothing you connect here changes it.'
      }
    };
  }

  return {
    ok: true, key, item,
    provider: cat.providers[prov] || null,
    endpoints: endpointsFor(prov, id),
    ...(prov === 'waha' ? { proof: { method: 'GET', path: '/api/sessions',
      checkedAt: item.status.checkedAt, reachable: item.status.reachable, working: item.status.working,
      scope: 'Configured session status only. Other advertised endpoints are not verified.' } } : {}),
    stats,
    tapLaw: 'Every send, publish and spend is staged first — nothing leaves SIDDHI without your explicit tap.'
  };
}

module.exports = {
  catalog, providers, state, start, verify, revoke, credentials, prune,
  explainCallback, detail, actions, CHANNELS, APP_DEFAULTS, SCOPES, MODE
};
