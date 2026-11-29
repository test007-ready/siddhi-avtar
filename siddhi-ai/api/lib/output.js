/* ═══════════ SIDDHI OUTPUT — intent → your tap → what the platform actually shows ═══════════
   Three different truths live in three different places, and conflating them is how an
   accountable product becomes a marketing one:
     1. siddhi_staged_ops  = what SIDDHI prepared and whether the owner approved it
     2. provider post list = what the channel gateway actually holds for that account
     3. provider analytics = how many people saw it
   A row is only called LIVE when layer 2 agrees with layer 1. Otherwise it is reported
   as approved-but-unconfirmed, which is the honest label, not a bug to hide. */

const ZERNIO = require('./zernio');

const PLATFORM_NAME = {
  instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', twitter: 'X',
  x: 'X', youtube: 'YouTube', googlebusiness: 'Google Business Profile', gbp: 'Google Business Profile',
  tiktok: 'TikTok', threads: 'Threads', pinterest: 'Pinterest', whatsapp: 'WhatsApp',
  telegram: 'Telegram', linkedinads: 'LinkedIn Ads', snapchat: 'Snapchat', bluesky: 'Bluesky',
  discord: 'Discord', slack: 'Slack', web: 'Browser'
};
function pname(p) { return PLATFORM_NAME[String(p || '').toLowerCase()] || String(p || 'platform'); }

/* Publish-ish actions only. Direct-message replies are conversations, not output —
   they belong to the Inbox ledger, and mixing them in here would overstate reach. */
const OUT_ACTION = /^(publish-post|social-(post|publish|share|reel|story)|omni-broadcast|broadcast-.*|schedule-post)$/;
const NEVER_ACTION = /^(omni-reply-|social-(like|comment|follow)|fleet-|heal-)/;

const LIVE_WORDS = ['published', 'posted', 'live', 'success', 'sent', 'completed', 'done'];
const PENDING_WORDS = ['queued', 'pending', 'processing', 'in_progress', 'in-progress', 'rendering', 'uploading', 'scheduled'];
const FAIL_WORDS = ['failed', 'error', 'cancelled', 'canceled', 'rejected'];

function wordState(s) {
  const v = String(s || '').toLowerCase();
  if (FAIL_WORDS.some((w) => v.includes(w))) return 'failed';
  if (LIVE_WORDS.some((w) => v === w || v.includes(w))) return 'live';
  if (PENDING_WORDS.some((w) => v.includes(w))) return 'pending';
  if (/draft/.test(v)) return 'draft';
  return 'unknown';
}

/* Provider payloads differ per platform, so we scan for the shape instead of trusting one key. */
const URL_KEYS = ['permalink', 'permalinkurl', 'permalink_url', 'posturl', 'post_url', 'url', 'link', 'weburl', 'viewurl', 'shareurl'];
const ID_KEYS = ['shortcode', 'short_code', 'mediaid', 'media_id', 'publishid', 'publish_id', 'postid', 'post_id', 'id'];

function scanProof(node, depth) {
  if (!node || depth > 5) return { url: null, id: null, status: null, at: null };
  const out = { url: null, id: null, status: null, at: null };
  const consider = (k, v) => {
    const key = String(k).toLowerCase().replace(/[-]/g, '_');
    if (!out.url && URL_KEYS.indexOf(key) !== -1 && typeof v === 'string' && /^https?:\/\//i.test(v)) out.url = v;
    if (!out.id && ID_KEYS.indexOf(key) !== -1 && (typeof v === 'string' || typeof v === 'number') && String(v).length >= 4) out.id = String(v);
    if (!out.status && (key === 'status' || key === 'state' || key === 'publish_status' || key === 'publishstatus')) out.status = String(v);
    if (!out.at && (key === 'createdat' || key === 'created_at' || key === 'publishedat' || key === 'publish_date')) out.at = String(v);
  };
  if (Array.isArray(node)) {
    for (const item of node) {
      const sub = scanProof(item, depth + 1);
      for (const k of ['url', 'id', 'status', 'at']) if (!out[k] && sub[k]) out[k] = sub[k];
    }
    return out;
  }
  if (typeof node !== 'object') return out;
  for (const k of Object.keys(node)) {
    consider(k, node[k]);
    const v = node[k];
    if (v && typeof v === 'object') {
      const sub = scanProof(v, depth + 1);
      for (const key of ['url', 'id', 'status', 'at']) if (!out[key] && sub[key]) out[key] = sub[key];
    }
  }
  return out;
}

function parseJson(text) {
  if (!text || typeof text !== 'string') return null;
  try { return JSON.parse(text); } catch { return null; }
}

function norm(s) {
  return String(s || '').toLowerCase().replace(/https?:\/\/\S+/g, 'url').replace(/[^a-z0-9]+/g, '').slice(0, 60);
}

/* Format is only ever echoed, never inferred. The owner asked for reels and business-profile
   updates to be separable; what the channel actually states is a `type`-shaped string, and if
   it does not state one we say nothing rather than guess a feed post. */
const FORMAT_KEYS = ['mediatype', 'media_type', 'mediaproducttype', 'media_product_type', 'type', 'contenttype', 'content_type', 'posttype', 'post_type', 'format', 'kind'];
const FORMAT_LABEL = {
  reel: 'Reel', reels: 'Reel', reel_video: 'Reel', instagram_reel: 'Reel',
  feed: 'Feed post', media: 'Feed post',
  story: 'Story', stories: 'Story',
  video: 'Video', shorts: 'Short', short: 'Short', youtube_video: 'Video',
  photo: 'Photo', image: 'Photo', images: 'Photo', single_image: 'Photo',
  carousel: 'Carousel', gallery: 'Carousel', album: 'Carousel',
  text: 'Text update', local_post: 'Post', standard: 'Update', whats_new: 'Update',
  event: 'Event', offer: 'Offer', call_to_action: 'Action post', menu: 'Menu update'
};

function formatOf(node, depth) {
  if (!node || typeof node !== 'object' || (depth || 0) > 3) return null;
  const keys = Object.keys(node);
  for (const k of keys) {
    if (FORMAT_KEYS.indexOf(k.toLowerCase()) === -1) continue;
    const v = node[k];
    if (typeof v !== 'string') continue;
    const label = FORMAT_LABEL[v.toLowerCase().replace(/[^a-z0-9_]/g, '')];
    if (label) return label;
  }
  for (const k of keys) {
    const v = node[k];
    if (v && typeof v === 'object') {
      const sub = formatOf(v, (depth || 0) + 1);
      if (sub) return sub;
    }
  }
  return null;
}

function remoteList(payload) {
  if (!payload) return [];
  const raw = Array.isArray(payload) ? payload : (payload.posts || payload.data || payload.items || []);
  return Array.isArray(raw) ? raw : [];
}

function remoteRows(items) {
  return items.slice(0, 60).map((p) => {
    const proof = scanProof(p, 0);
    const text = String(p.text || p.content || p.message || p.caption || '').slice(0, 300);
    const platform = String(p.platform || (p.account && p.account.platform) || '').toLowerCase();
    return {
      rid: String(p.id || p._id || proof.id || ''),
      platform,
      platformLabel: pname(platform),
      accountId: String(p.accountId || p.account_id || (p.account && (p.account._id || p.account.id)) || ''),
      status: String(p.status || p.state || proof.status || ''),
      state: wordState(p.status || p.state || proof.status),
      text,
      key: norm(text),
      at: p.createdAt || p.created_at || p.publishedAt || p.scheduledAt || proof.at || null,
      url: p.permalink || p.permalinkUrl || proof.url || null,
      mediaType: String(p.mediaType || p.type || '').toLowerCase() || null,
      format: formatOf(p, 0),
      metrics: p.metrics || p.insights || null
    };
  });
}

/* A staged row is only useful to an owner once we know WHICH platform and WHAT text. */
function localOf(row) {
  const body = parseJson(row.body) || {};
  const platforms = Array.isArray(body.platforms) ? body.platforms : [];
  let platform = String(body.platform || '').toLowerCase();
  if (!platform && platforms.length) platform = String(platforms[0].platform || '').toLowerCase();
  if (!platform && /^omni-/.test(row.action || '')) platform = String(row.action).replace(/^omni-/, '').replace(/-.*$/, '');
  const text = String(body.body || body.content || body.text || body.message || '').slice(0, 300);
  /* A scheduled post is not a live one: the channel holds it until its time. */
  const isScheduledWork = !!body.scheduledFor || /schedul/i.test(String(row.action || ''));
  const result = parseJson(row.result);
  const proof = scanProof(result, 0);
  const status = String(row.status || 'staged');
  /* A row SIDDHI only ever drafted: the tap accepted the draft (legacy omni replies) or the
     channel stored it without publishing (isDraft / published:false). Approval of a draft is
     not a send — reporting either would credit reach that never happened. */
  const approvedDraftNote = /NOTHING auto-sent|deliver manually/i.test(String(row.result || ''));
  const savedAsDraft = !!(result && result.published === false && (result.isDraft === true || result.draft != null) && !(result.scheduled === true));
  /* A channel DRAFT record means the tap saved it but never published it. */
  const remoteSaysDraft = status === 'executed' && wordState(proof.status) === 'draft';
  return {
    id: Number(row.id) || 0,
    action: String(row.action || ''),
    platform,
    platformLabel: pname(platform || row.note),
    text,
    key: norm(text),
    note: String(row.note || '').slice(0, 200),
    goal: String(row.goal || '').slice(0, 200),
    persona: String(row.persona || ''),
    createdAt: row.created_at || null,
    decidedAt: row.decided_at || null,
    dbStatus: status,
    httpOk: result && (result.ok === true || result.ok === 'true'),
    resultStatus: proof.status,
    resultUrl: proof.url,
    resultId: proof.id,
    resultKind: approvedDraftNote ? 'manual-draft' : (savedAsDraft || remoteSaysDraft) ? 'channel-draft' : (result && result.scheduled === true) ? 'scheduled' : null,
    isScheduledWork,
    format: formatOf(result, 0) || formatOf(body, 0),
    accountId: platforms.length ? String(platforms[0].accountId || '') : String(body.accountId || ''),
    scheduledFor: body.scheduledFor || null
  };
}

/* The single most important line in this file. */
function verdict(local, remote) {
  if (local.dbStatus === 'staged') return { state: 'awaiting-tap', tone: 'amber', proof: null,
    detail: 'Prepared and held. Nothing has left SIDDHI.' };
  if (local.dbStatus === 'rejected') return { state: 'you-rejected', tone: 'grey', proof: null,
    detail: 'You declined this one. It was never sent.' };
  if (local.dbStatus === 'executing') return { state: 'sending', tone: 'amber', proof: null,
    detail: 'Approved and in flight. The channel has not confirmed yet.' };
  if (local.dbStatus === 'failed') return { state: 'failed', tone: 'red', proof: null,
    detail: 'Approved, but the channel refused it. Nothing went live.' };
  if (remote && remote.state === 'live') return { state: 'live', tone: 'green', proof: remote.url || local.resultUrl || null,
    detail: 'Confirmed on ' + remote.platformLabel + ' · the channel lists it as published.' };
  if (remote && remote.state === 'pending') return { state: 'processing', tone: 'amber', proof: remote.url || null,
    detail: 'Accepted by ' + remote.platformLabel + ' and still uploading.' };
  if (remote && remote.state === 'draft') return { state: 'draft', tone: 'grey', proof: remote.url || null,
    detail: 'Saved as a draft on ' + remote.platformLabel + ' — not published.' };
  if (remote && remote.state === 'failed') return { state: 'failed', tone: 'red', proof: null,
    detail: remote.platformLabel + ' reports this post as failed.' };
  /* Work SIDDHI only ever drafted — approved as a manual draft, or saved by the channel without
     publishing. The channel never sent it, so no verdict here may imply a channel confirmation. */
  if (local.resultKind === 'manual-draft' || local.resultKind === 'channel-draft') return { state: 'draft', tone: 'grey', proof: null,
    detail: local.resultKind === 'manual-draft'
      ? 'You approved this as a draft — SIDDHI never sent it. Deliver it yourself on the platform.'
      : 'Saved as a draft and not published. Nothing is live.' };
  /* A scheduled item the channel has not flown yet is neither live nor merely unconfirmed. */
  if ((local.isScheduledWork || local.resultKind === 'scheduled') && !remote) return { state: 'processing', tone: 'amber', proof: local.resultUrl,
    detail: 'Scheduled — the channel publishes it at its time. Nothing is live yet.' };
  if (local.httpOk) return { state: 'approved-unconfirmed', tone: 'amber', proof: local.resultUrl,
    detail: 'You approved it and the channel accepted it, but it is not in the channel’s post list yet.' };
  return { state: 'approved-unconfirmed', tone: 'amber', proof: local.resultUrl,
    detail: 'Approved. The channel has not returned this post yet, so we do not call it live.' };
}

function matchRemote(local, remote) {
  if (!local.key && !local.resultId) return null;
  return remote.find((r) => (local.resultId && r.rid === local.resultId) ||
    (local.key && r.key === local.key && (!local.platform || !r.platform || r.platform === local.platform))) || null;
}

function tally(items, state) { return items.filter((i) => i.state === state).length; }

async function report(q, qq, opts) {
  const limit = Math.min(Number((opts && opts.limit) || 40), 80);
  const sinceDays = Math.min(Number((opts && opts.days) || 30), 180);
  const out = { ok: true, generatedAt: new Date().toISOString(), items: [], platforms: [], totals: {}, sources: {}, limits: LIMITS };

  let locals = [];
  try {
    const r = await q(`select id||chr(30)||coalesce(action,'')||chr(30)||coalesce(note,'')||chr(30)||coalesce(persona,'')||chr(30)||coalesce(goal,'')||chr(30)||coalesce(status,'')||chr(30)||to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS')||chr(30)||coalesce(to_char(decided_at,'YYYY-MM-DD"T"HH24:MI:SS'),'')||chr(30)||replace(left(coalesce(body::text,''),1600),chr(10),' ')||chr(30)||replace(left(coalesce(result,''),1600),chr(10),' ') from siddhi_staged_ops where created_at > now() - interval '${Math.max(1, sinceDays)} days' order by id desc limit ${limit * 3}`);
    locals = String(r || '').split('\n').filter(Boolean).map((line) => {
      const p = line.split('\x1e');
      return localOf({ id: p[0], action: p[1], note: p[2], persona: p[3], goal: p[4], status: p[5],
        created_at: p[6], decided_at: p[7], body: p[8], result: p[9] });
    }).filter((l) => !NEVER_ACTION.test(l.action) && (OUT_ACTION.test(l.action) || /publish|post|broadcast|reel|story|offer|update/i.test(l.note + ' ' + l.goal)));
  } catch (e) { out.sources.local = { ok: false, error: String(e.message).slice(0, 160) }; }

  /* live channel truth — never fabricated, never cached beyond one request */
  let remote = [];
  try {
    const p = await ZERNIO.posts({ limit: 50 });
    out.sources.channelPosts = { ok: !!p.ok, configured: !!p.configured, status: p.status || null };
    remote = remoteRows(p.ok ? (Array.isArray(p.posts) ? p.posts : (p.posts && (p.posts.posts || p.posts.data)) || p.posts) : []);
  } catch (e) { out.sources.channelPosts = { ok: false, error: String(e.message).slice(0, 160) }; }

  let engagement = [];
  try {
    const a = await ZERNIO.analytics({ limit: 30 });
    out.sources.channelAnalytics = { ok: !!a.ok, configured: !!a.configured, status: a.status || null };
    engagement = remoteList(a && a.analytics).map((m) => ({
      rid: String(m.id || m.postId || m.mediaId || ''), platform: String(m.platform || '').toLowerCase(),
      views: Number(m.views || m.reach || m.impressions || 0) || null,
      likes: Number(m.likes || m.likers || 0) || null, comments: Number(m.comments || 0) || null,
      shares: Number(m.shares || 0) || null, clicks: Number(m.clicks || m.linkClicks || 0) || null
    })).filter((m) => m.rid || m.platform);
  } catch (e) { out.sources.channelAnalytics = { ok: false, error: String(e.message).slice(0, 160) }; }

  const usedRemote = {};
  for (const local of locals.slice(0, limit)) {
    const hit = matchRemote(local, remote);
    if (hit) usedRemote[hit.rid] = true;
    const v = verdict(local, hit);
    const eng = hit ? engagement.find((m) => m.rid === hit.rid) : null;
    out.items.push(Object.assign({ origin: 'siddhi' }, local, v, {
      remoteStatus: hit ? hit.status : null,
      mediaType: hit ? hit.mediaType : null,
      format: (hit && hit.format) || local.format || null,
      engagement: eng || null
    }));
  }

  /* Things the channel knows that we never staged (posted from the dashboard, another tool).
     Channel DRAFTS are skipped on purpose: a draft is unsent work sitting in the channel, and
     crediting it here would put records in SIDDHI's ledger that no owner ever tapped. What
     DOES appear are drafts SIDDHI itself staged — see out.totals.draftsSaved below. */
  for (const r of remote) {
    if (usedRemote[r.rid] || r.state === 'draft') continue;
    if (out.items.some((i) => i.key && i.key === r.key)) continue;
    out.items.push({ id: null, origin: 'channel', action: 'channel-record', platform: r.platform, platformLabel: r.platformLabel,
      text: r.text, note: 'Posted outside the SIDDHI approval queue', goal: '', persona: '',
      createdAt: r.at, decidedAt: null, dbStatus: 'remote', httpOk: null, resultStatus: r.status,
      resultUrl: r.url, resultId: r.rid, accountId: r.accountId, scheduledFor: null,
      state: r.state === 'live' ? 'live-external' : r.state, tone: r.state === 'live' ? 'green' : r.state === 'failed' ? 'red' : 'amber',
      detail: r.state === 'live' ? 'Live on ' + r.platformLabel + ', but SIDDHI did not stage it — review the source.' : 'Reported by ' + r.platformLabel + '.',
      proof: r.url, remoteStatus: r.status, mediaType: r.mediaType, format: r.format, engagement: engagement.find((m) => m.rid === r.rid) || null });
  }

  const byPlatform = {};
  const UNCONF = ['approved-unconfirmed', 'processing', 'sending'];
  /* A saved draft is its own truth: the channel never saw it, so it must not be counted as
     live, awaiting a tap, unconfirmed or failed. */
  const DRAFTS_NOTE = 'Drafts SIDDHI saved are listed here and counted separately — the channel has never seen them, so no channel confirms them.';
  for (const i of out.items) {
    const k = i.platform || 'other';
    if (!byPlatform[k]) byPlatform[k] = { platform: k, label: pname(k), total: 0, live: 0, liveElsewhere: 0, awaitingTap: 0, unconfirmed: 0, failed: 0, drafts: 0, reach: 0 };
    const g = byPlatform[k];
    g.total++;
    if (i.state === 'draft') { g.drafts++; continue; }
    if (i.state === 'live') g.live++;
    if (i.state === 'live-external') g.liveElsewhere++;
    if (i.state === 'awaiting-tap') g.awaitingTap++;
    if (UNCONF.indexOf(i.state) !== -1) g.unconfirmed++;
    if (i.state === 'failed') g.failed++;
    if (i.engagement && i.engagement.views) g.reach += i.engagement.views;
  }
  out.platforms = Object.keys(byPlatform).map((k) => byPlatform[k]).sort((a, b) => b.total - a.total);
  out.totals = {
    prepared: out.items.filter((i) => i.origin === 'siddhi').length,
    awaitingTap: tally(out.items, 'awaiting-tap'),
    live: tally(out.items, 'live'),
    liveElsewhere: tally(out.items, 'live-external'),
    unconfirmed: out.items.filter((i) => UNCONF.indexOf(i.state) !== -1).length,
    failed: tally(out.items, 'failed'),
    draftsSaved: tally(out.items, 'draft')
  };
  /* channelConnected only ever means "the channel's own post list was readable, so LIVE
     verdicts below are proven by it". Drafts were never sent to a channel, so when the ledger
     holds any, the note says so instead of implying the channel confirmed them. */
  out.channelConnected = !!(out.sources.channelPosts && out.sources.channelPosts.ok);
  if (out.channelConnected && out.totals.draftsSaved) out.sources.draftsNote = DRAFTS_NOTE;
  return out;
}

/* Stated up front so the screen never implies a number it cannot prove. */
const LIMITS = [
  { key: 'gbp-metrics', text: 'Call, direction and website-click counts for Google Business Profile are not available yet — the profile connection does not include the metrics permission. Posts and their status are reported; audience numbers are not.' },
  { key: 'reels', text: 'Where the channel states a format — Reel, Video, Carousel, Event, Offer — the ledger shows that label. Instagram and Google Business Profile do not label every record, so an unlabelled item is shown without a format rather than guessed at.' },
  { key: 'reach', text: 'Views and engagement appear only once the channel returns them, which can lag the post by hours.' },
  { key: 'history', text: 'Only work SIDDHI staged is marked as its own. Anything posted elsewhere shows as an outside record and is never credited to an agent.' },
  { key: 'automations', text: 'A post that a scheduled automation or an external workflow published without passing through this approval queue reaches the ledger only as an outside channel record. The automation id is not yet stamped onto the staged row, so which automation produced a given post is not yet provable.' }
];

module.exports = { report, scanProof, verdict, pname, formatOf, LIMITS };
