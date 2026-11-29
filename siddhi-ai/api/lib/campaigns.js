'use strict';
/* ─────────────────────────────────────────────────────────────────────────────
   SIDDHI · bulk outreach campaigns
   One owner tap ("Start") fans a CRM selection out across platforms. What this module
   is allowed to do differs per platform, and the difference is the whole point:

     WhatsApp    → paced live dispatch through the lead engine, which already enforces the
                   number's own daily cap, capping warnings and the send halt.
     Email       → staged as approvals. A cold email never leaves because a campaign exists;
                   it leaves because the owner tapped that email in Approvals. The 100/day
                   cold cap is additionally held here so a campaign cannot even queue more.
     Instagram   → staged as approvals, same reasoning.

   A campaign runs as a durable, heartbeating job, exactly like the importer: the container
   can restart mid-campaign and the tick picks it up from the item it stopped on. Pacing is
   stored on the campaign, so a resume keeps the owner's chosen human rhythm instead of
   silently reverting to "as fast as possible".
   ───────────────────────────────────────────────────────────────────────────── */
const os = require('os');
const sheets = require('./sheets');
const whatsapp = require('./whatsapp');
const llm = require('./llm');

const WORKER = os.hostname() + ':' + process.pid;
const pumping = new Set();
const STALE_MS = 120000;
const MAX_ITEMS = 20000;
const COLD_EMAIL_DAILY = 100;
const BUILD_LIMIT = 2000;
const PLATFORMS = { whatsapp: 'WhatsApp', email: 'Email', instagram: 'Instagram DM' };
/* A sheet tab that says "NOT APPROVED" or "no verified opt-in" is the owner's own note that the
   number was scraped, not given. Those leads stay held no matter what the campaign is told to do. */
const REFUSAL = /(not approved|no verified opt[- ]?in|do not contact|don't contact|\bdnc\b|unsubscrib|opted out|opt[- ]?out|consent (?:pending|missing|unknown))/i;
const BLOCKED_STAGE = /^(lost|do not contact|dead|spam|blocked)$/i;

const CAMPAIGN_SQL = [
  `create table if not exists siddhi_campaigns (
     id bigserial primary key,
     name text not null,
     brief text not null default '',
     context jsonb not null default '{}'::jsonb,
     platforms jsonb not null default '[]'::jsonb,
     pacing text not null default 'human',
     gap_min_s integer not null default 5,
     gap_max_s integer not null default 10,
     copy_mode text not null default 'template',
     selection jsonb not null default '{}'::jsonb,
     template jsonb not null default '{}'::jsonb,
     status text not null default 'draft',
     total integer not null default 0,
     sent integer not null default 0,
     staged integer not null default 0,
     failed integer not null default 0,
     held integer not null default 0,
     worker text,
     stop_reason text not null default '',
     error text not null default '',
     created_at timestamptz not null default now(),
     started_at timestamptz,
     heartbeat timestamptz,
     updated_at timestamptz not null default now(),
     finished_at timestamptz)`,
  'create index if not exists siddhi_campaigns_state_idx on siddhi_campaigns (status, id desc)',
  `create table if not exists siddhi_campaign_items (
     id bigserial primary key,
     campaign_id bigint not null references siddhi_campaigns (id) on delete cascade,
     contact_id bigint not null,
     platform text not null,
     address text not null default '',
     body text not null default '',
     subject text not null default '',
     status text not null default 'pending',
     reason text not null default '',
     tries integer not null default 0,
     error text not null default '',
     staged_op bigint,
     sent_at timestamptz,
     updated_at timestamptz not null default now(),
     unique (campaign_id, contact_id, platform))`,
  'create index if not exists siddhi_campaign_items_state_idx on siddhi_campaign_items (campaign_id, status, id)',
  `create table if not exists siddhi_outreach_settings (
     key text primary key,
     value jsonb not null default '{}'::jsonb,
     updated_at timestamptz not null default now())`,
  `create table if not exists siddhi_autoreply_prefs (
     scope text primary key,
     enabled boolean not null default true,
     via text not null default 'owner',
     note text not null default '',
     updated_at timestamptz not null default now())`
];
let schemaDone = false;

async function ensureSchema(ctx) {
  if (schemaDone) return;
  for (const sql of CAMPAIGN_SQL) await ctx.qStdin(sql).catch((e) => console.log('campaign schema: ' + sheets.errText(e, 160)));
  schemaDone = true;
}

const lit = (s) => "'" + String(s == null ? '' : s).replace(/'/g, "''") + "'";
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (s, n) => String(s == null ? '' : s).replace(/\0/g, ' ').trim().slice(0, n);
const oneLine = (s, n) => clamp(String(s == null ? '' : s).replace(/[\r\n]+/g, ' '), n);
const gapMs = (c) => (c.pacing === 'immediate' ? 300 : Math.round((Number(c.gap_min_s) + Math.random() * Math.max(0, Number(c.gap_max_s) - Number(c.gap_min_s))) * 1000));
const keys = () => Object.keys(PLATFORMS);

/* Free text that may contain newlines travels base64-encoded so it cannot break the row apart.
   PG16+ emits base64 MIME-style, one line per 60 characters, so the newlines come back off. */
const b64 = (col) => `replace(encode(convert_to(${col},'UTF8'),'base64'),chr(10),'')`;

const CAMP_FIELDS = `id||chr(31)||name||chr(31)||${b64('brief')}||chr(31)||coalesce(context::text,'{}')||chr(31)||coalesce(platforms::text,'[]')||chr(31)||pacing||chr(31)||gap_min_s||chr(31)||gap_max_s||chr(31)||copy_mode||chr(31)||coalesce(selection::text,'{}')||chr(31)||coalesce(template::text,'{}')||chr(31)||status||chr(31)||total||chr(31)||sent||chr(31)||staged||chr(31)||failed||chr(31)||held||chr(31)||coalesce(worker,'')||chr(31)||${b64('stop_reason')}||chr(31)||${b64('error')}||chr(31)||to_char(created_at,${lit('YYYY-MM-DD HH24:MI:SS')})||chr(31)||coalesce(to_char(started_at,${lit('YYYY-MM-DD HH24:MI:SS')}),'')||chr(31)||coalesce(to_char(heartbeat,${lit('YYYY-MM-DD HH24:MI:SS')}),'')||chr(31)||coalesce(to_char(finished_at,${lit('YYYY-MM-DD HH24:MI:SS')}),'')||chr(31)||coalesce(((now() - heartbeat) < (${STALE_MS / 1000}) * interval '1 second')::text,'false')`;
/* The last field MUST be coalesced: a draft has heartbeat NULL, and in Postgres one NULL inside a
   `||` chain turns the entire concatenated row into NULL. Without it every campaign that has not
   sent yet parsed as "no such campaign" — invisible in the list, unstartable, undeletable. */

function campRow(line) {
  const p = String(line || '').split('\x1f');
  if (p.length < 23 || !p[0]) return null;
  const n = (v) => Number(v) || 0;
  const j = (v, f) => { try { return JSON.parse(v || f); } catch { return f; } };
  /* The brief, the stop reason and the error are owner/engine free text and may contain newlines,
     which psql would print as real line breaks and split the row. They travel base64-encoded. */
  const un = (v) => { try { return Buffer.from(String(v || ''), 'base64').toString('utf8'); } catch { return ''; } };
  return {
    id: n(p[0]), name: p[1], brief: un(p[2]), context: j(p[3], {}), platforms: j(p[4], []), pacing: p[5],
    gap_min_s: n(p[6]), gap_max_s: n(p[7]), copy_mode: p[8], selection: j(p[9], {}), template: j(p[10], {}),
    status: p[11], total: n(p[12]), sent: n(p[13]), staged: n(p[14]), failed: n(p[15]), held: n(p[16]),
    worker: p[17], stop_reason: un(p[18]), error: un(p[19]), created_at: p[20], started_at: p[21], heartbeat: p[22],
    finished_at: p[23] || '', live: p[24] === 'true'
  };
}

async function campaignRow(ctx, id) {
  const r = await ctx.qStdin(`select ${CAMP_FIELDS} from siddhi_campaigns where id = ${Math.trunc(Number(id) || 0)}`).catch(() => '');
  return campRow(String(r || '').split('\n')[0]);
}

async function beat(ctx, id, fields) {
  const sets = ["heartbeat = now()", "updated_at = now()"];
  for (const [k, v] of Object.entries(fields || {})) {
    if (k === 'sent' || k === 'staged' || k === 'failed' || k === 'held' || k === 'total') sets.push(k + ' = ' + k + ' + ' + (Math.trunc(Number(v)) || 0));
    else if (k === 'started_at') sets.push('started_at = now()');
    else if (k === 'finished_at') sets.push('finished_at = ' + (v === null ? 'null' : 'now()'));
    else if (k === 'status') sets.push('status = ' + lit(String(v).slice(0, 24)));
    else sets.push(k + ' = ' + lit(String(v == null ? '' : v).slice(0, 500)));
  }
  await ctx.qStdin(`update siddhi_campaigns set ${sets.join(', ')} where id = ${Math.trunc(Number(id) || 0)}`).catch((e) => {
    console.log('campaign beat failed for ' + id + ': ' + sheets.errText(e, 140));
  });
}

/* ── copy ── */
function tokensOf(row) {
  const first = oneLine(row.name, 60).split(/\s+/)[0] || 'there';
  const company = oneLine(row.company || (row.custom && row.custom.company) || row.name, 80);
  return {
    name: oneLine(row.name, 80), first, company,
    city: oneLine(row.location || (row.custom && (row.custom.city || row.custom.location)) || '', 60),
    role: oneLine(row.role_title, 60), stage: oneLine(row.stage, 30)
  };
}

function render(tpl, tok) {
  return String(tpl || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => (tok[String(k).toLowerCase()] != null ? tok[String(k).toLowerCase()] : ''))
    .replace(/[\t\0]/g, ' ').replace(/[ \t]+\n/g, '\n').trim();
}

function defaultTemplate(platform) {
  if (platform === 'email') {
    return {
      subject: 'A quick idea for {{company}}',
      body: 'Hi {{first}},\n\nI am Nikhil from Kalki Intelligence in Indore. We help businesses like {{company}}{{city}} with automated lead follow-up and local visibility, without another tool your team has to learn.\n\n{{brief}}\n\nIf it is useful, reply with a good time and I will send a two-minute walkthrough.\n\nNikhil Singh\nKalki Intelligence · Indore\nReply "stop" and I will not write again.'
    };
  }
  if (platform === 'instagram') {
    return { subject: '', body: 'Hi {{first}}, saw {{company}} here. We help businesses like yours with automated follow-up and local visibility. {{brief}} Worth a quick look? — Nikhil, Kalki Intelligence' };
  }
  return { subject: '', body: 'Hi {{first}} 👋\n\n{{brief}}\n\nBest,\nNikhil · Kalki Intelligence' };
}

function bodyFor(platform, tmpl, tok, brief) {
  const t = tmpl && Object.keys(tmpl).length ? tmpl : defaultTemplate(platform);
  const b = String(t.body || '').replace(/\{\{\s*brief\s*\}\}/gi, oneLine(brief, 600));
  const out = render(b, tok) || render(defaultTemplate(platform).body.replace(/\{\{\s*brief\s*\}\}/gi, oneLine(brief, 600)), tok);
  const ceiling = platform === 'email' ? 8000 : platform === 'instagram' ? 1000 : 600;
  return out.slice(0, ceiling);
}

/* One writer call covers a whole slice of leads. Facts come only from the owner's brief and the CRM
   row: a campaign that invented an offer would be a real-world promise the shop never made. */
async function agentCopy(platform, brief, rows) {
  const list = rows.slice(0, 25).map((r, i) => (i + 1) + '. ' + JSON.stringify({ name: r.name, company: r.company, city: r.location, role: r.role_title, stage: r.stage }));
  const rules = platform === 'email'
    ? 'Formal professional English. 90-160 words. Subject line under 90 characters, one line, no clickbait.'
    : platform === 'instagram'
      ? 'Short casual DM, 40 words max, one question at the end, no hashtags, no links.'
      : 'Short casual Hinglish is fine if the brief is Hinglish, otherwise plain conversational English. 60 words max. No link in the first line.';
  const system = 'You write first outreach for a single owner-operator in India who sends these himself. '
    + 'Never invent an offer, price, discount, deadline, statistic, client name or claim that is not in the brief or the lead record. '
    + 'Address the person by their own name; no "Dear Sir/Madam", no "I hope this email finds you well", no AI cadence. '
    + 'Personalise on what the record actually says (name, company, city, role) and stop there. '
    + 'Reply with STRICT JSON only: {"messages":[{"i":<number>,"subject":"<email only, else empty>","body":"<message>"}]} — one entry per lead, no commentary.';
  const user = 'CHANNEL: ' + PLATFORMS[platform] + '. ' + rules
    + '\n\nBRIEF (the only source of facts):\n' + String(brief || '').slice(0, 1200)
    + '\n\nLEADS:\n' + list.join('\n');
  const out = await llm.chat([{ role: 'system', content: system }, { role: 'user', content: user }], { lane: 'chat', temperature: 0.55, max_tokens: 2200 });
  let parsed = null;
  const raw = String((out && out.content) || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { parsed = JSON.parse(raw); } catch {
    const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
    if (a !== -1 && b > a) { try { parsed = JSON.parse(raw.slice(a, b + 1)); } catch { parsed = null; } }
  }
  const arr = parsed && Array.isArray(parsed.messages) ? parsed.messages : [];
  const by = new Map();
  for (const m of arr) { const i = Number(m && m.i); if (i) by.set(i, { subject: oneLine(m.subject, 200), body: clamp(m.body, 8000) }); }
  return { ok: by.size > 0, map: by, model: (out && out.model) || null };
}

/* ── selection + build ── */
function selectionSql(sel) {
  const where = [];
  const stages = (Array.isArray(sel.stages) ? sel.stages : []).map((s) => oneLine(s, 30)).filter(Boolean).slice(0, 12);
  if (stages.length) where.push('lower(coalesce(stage,\'\')) in (' + stages.map((s) => lit(s.toLowerCase())).join(',') + ')');
  const sources = (Array.isArray(sel.sources) ? sel.sources : []).map((s) => oneLine(s, 60)).filter(Boolean).slice(0, 12);
  if (sources.length) where.push('coalesce(source,\'\') in (' + sources.map(lit).join(',') + ')');
  const need = String(sel.reach || '').toLowerCase();
  if (need === 'phone') where.push("coalesce(phone,'') <> ''");
  if (need === 'email') where.push("coalesce(email,'') <> ''");
  if (need === 'either') where.push("(coalesce(phone,'') <> '' or coalesce(email,'') <> '')");
  const q = oneLine(sel.q || '', 80);
  if (q) where.push("(coalesce(name,'') ilike '%" + q.replace(/[%_\\']/g, '') + "%' or coalesce(email,'') ilike '%" + q.replace(/[%_\\']/g, '') + "%' or coalesce(location,'') ilike '%" + q.replace(/[%_\\']/g, '') + "%')");
  if (sel.exclude_contacted !== false) where.push("not exists (select 1 from siddhi_campaign_items i join siddhi_campaigns c on c.id = i.campaign_id where i.contact_id = siddhi_crm_contacts.id and i.status in ('sent','staged','pending') and c.status <> 'cancelled')");
  const limit = Math.max(1, Math.min(BUILD_LIMIT, Number(sel.limit) || BUILD_LIMIT));
  return { where: where.join(' and ') || 'true', limit };
}

async function candidates(ctx, sel) {
  const { where, limit } = selectionSql(sel);
  const r = await ctx.qStdin(`select id||chr(31)||coalesce(name,'')||chr(31)||coalesce(phone,'')||chr(31)||coalesce(email,'')||chr(31)||coalesce(location,'')||chr(31)||coalesce(role_title,'')||chr(31)||coalesce(stage,'')||chr(31)||coalesce(source,'')||chr(31)||coalesce(meta->>'company', coalesce((select c2.name from siddhi_crm_companies c2 where c2.id = siddhi_crm_contacts.company_id), ''))||chr(31)||coalesce(meta::text,'{}')
    from siddhi_crm_contacts where ${where} order by updated_at desc limit ${limit}`);
  return String(r || '').split('\n').filter(Boolean).map((line) => {
    const p = line.split('\x1f');
    let meta = {};
    try { meta = JSON.parse(p[9] || '{}') || {}; } catch { meta = {}; }
    return {
      id: Number(p[0]) || 0, name: p[1], phone: p[2], email: p[3], location: p[4], role_title: p[5],
      stage: p[6], source: p[7], company: p[8], meta, custom: meta.columns || {}
    };
  }).filter((row) => row.id);
}

function reachOf(row, platform) {
  if (platform === 'whatsapp') {
    const d = String(row.phone || '').replace(/\D/g, '');
    const digits = d.length === 10 ? '91' + d : d;
    return /^\d{10,15}$/.test(digits) ? digits : '';
  }
  if (platform === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(row.email || '')) ? String(row.email).toLowerCase().slice(0, 160) : '';
  const meta = row.meta || {};
  const handle = String(meta.instagram || meta.ig || meta['instagram_handle'] || row.custom.instagram || row.custom.ig || '').trim();
  return handle ? handle.replace(/^@/, '').slice(0, 60) : '';
}

function heldReason(row, platform) {
  if (BLOCKED_STAGE.test(String(row.stage || ''))) return 'stage is "' + row.stage + '"';
  const hay = JSON.stringify(row.meta || {}) + ' ' + String(row.source || '');
  if (REFUSAL.test(hay)) return 'the record says consent is not confirmed';
  if (!reachOf(row, platform)) return 'no usable ' + PLATFORMS[platform] + ' contact on this lead';
  return '';
}

async function create(ctx, args) {
  await ensureSchema(ctx);
  const name = oneLine(args.name || '', 120) || 'Untitled campaign';
  const brief = clamp(args.brief || '', 1500);
  const want = (Array.isArray(args.platforms) ? args.platforms : String(args.platforms || '').split(','))
    .map((p) => String(p || '').toLowerCase().trim()).filter((p) => PLATFORMS[p]).filter((p, i, a) => a.indexOf(p) === i);
  if (!want.length) return { ok: false, error: 'Pick at least one platform to reach these leads on.' };
  if (!brief && !args.template) return { ok: false, error: 'Tell SIDDHI the context in one or two lines — what you want these leads to hear. Nothing was created.' };
  const pacing = args.pacing === 'immediate' ? 'immediate' : 'human';
  let gmin = Math.max(1, Math.min(120, Number(args.gap_min_s) || (await defaults(ctx)).gap_min_s));
  let gmax = Math.max(gmin, Math.min(300, Number(args.gap_max_s) || (await defaults(ctx)).gap_max_s));
  const sel = args.selection && typeof args.selection === 'object' ? args.selection : {};
  const tmpl = args.template && typeof args.template === 'object' ? args.template : null;
  const copyMode = args.copy_mode === 'agent' ? 'agent' : 'template';
  const rows = await candidates(ctx, sel);
  if (!rows.length) return { ok: false, error: 'No CRM lead matches that selection yet. Import leads first, then widen the filter.' };

  const r = await ctx.qStdin(`insert into siddhi_campaigns (name,brief,context,platforms,pacing,gap_min_s,gap_max_s,copy_mode,selection,template,status,total)
    values (${lit(name)},${lit(brief)},${lit(JSON.stringify(args.context && typeof args.context === 'object' ? args.context : {}))}::jsonb,${lit(JSON.stringify(want))}::jsonb,${lit(pacing)},${gmin},${gmax},${lit(copyMode)},${lit(JSON.stringify(sel))}::jsonb,${lit(JSON.stringify(tmpl || {}))}::jsonb,'draft',0)
    returning id`);
  const id = Number(String(r || '').trim().split('\n')[0]) || 0;
  if (!id) return { ok: false, error: 'The campaign could not be created. Try again in a moment.' };

  const emailStage = await stagedToday(ctx);
  let total = 0, held = 0, emailQueued = 0;
  const values = [];
  for (const row of rows) {
    for (const platform of want) {
      /* Cold email is capped by the house rule, not by enthusiasm: once the day's staged drafts hit 100,
         the extras are held with the reason instead of quietly piling up in Approvals. */
      if (platform === 'email' && emailStage.count + emailQueued >= COLD_EMAIL_DAILY) {
        held++;
        values.push({ platform, contact_id: row.id, status: 'held', reason: 'the 100 cold emails a day cap is already staged for today' });
        continue;
      }
      const why = heldReason(row, platform);
      if (why) { held++; values.push({ platform, contact_id: row.id, status: 'held', reason: why }); continue; }
      const tok = tokensOf(row);
      const tpl = Object.assign({}, defaultTemplate(platform), (tmpl && tmpl[platform]) || {});
      if (platform === 'email') emailQueued++;
      values.push({
        platform, contact_id: row.id, status: 'pending', reason: '',
        address: reachOf(row, platform), subject: render(tpl.subject, tok).slice(0, 200), body: bodyFor(platform, tpl, tok, brief)
      });
      total++;
    }
  }
  await insertItems(ctx, id, values);
  await ctx.qStdin(`update siddhi_campaigns set total = (select count(*) from siddhi_campaign_items where campaign_id = ${id} and status <> 'held'), held = ${held}, updated_at = now() where id = ${id}`);
  const camp = await campaignRow(ctx, id);
  return { ok: true, campaign: await summary(ctx, camp), build: { leads: rows.length, items: values.length, held, copy_mode: copyMode } };
}

async function insertItems(ctx, id, values) {
  for (let i = 0; i < values.length; i += 400) {
    const group = values.slice(i, i + 400);
    const rows = group.map((v) => '(' + id + ',' + (Math.trunc(v.contact_id) || 0) + ',' + lit(v.platform) + ',' + lit(v.address || '') + ',' + lit(v.body || '') + ',' + lit(v.subject || '') + ',' + lit(v.status) + ',' + lit(v.reason || '') + ',now())').join(',');
    await ctx.qStdin(`insert into siddhi_campaign_items (campaign_id,contact_id,platform,address,body,subject,status,reason,updated_at)
      values ${rows} on conflict (campaign_id,contact_id,platform) do nothing`).catch((e) => {
      console.log('campaign items insert failed for ' + id + ': ' + sheets.errText(e, 200));
    });
  }
}

async function stagedToday(ctx) {
  const r = await ctx.qStdin(`select count(*) from siddhi_staged_ops
    where action = 'send-email' and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date`).catch(() => '0');
  return { count: Number(String(r || '0').trim()) || 0 };
}

/* Rebuild an unfinished campaign's item list after the owner changes the brief, pacing or template. */
async function rewrite(ctx, id, args) {
  const camp = await campaignRow(ctx, id);
  if (!camp) return { ok: false, error: 'No such campaign.' };
  if (['running', 'queued'].includes(camp.status)) return { ok: false, error: 'Pause this campaign before you change its copy or pacing.' };
  const sets = [];
  if (args.name) sets.push('name = ' + lit(oneLine(args.name, 120)));
  if (args.brief) sets.push('brief = ' + lit(clamp(args.brief, 1500)));
  if (args.pacing) sets.push('pacing = ' + lit(args.pacing === 'immediate' ? 'immediate' : 'human'));
  if (args.gap_min_s) sets.push('gap_min_s = ' + Math.max(1, Math.min(120, Number(args.gap_min_s) || 5)));
  if (args.gap_max_s) sets.push('gap_max_s = ' + Math.max(1, Math.min(300, Number(args.gap_max_s) || 10)));
  if (args.copy_mode) sets.push('copy_mode = ' + lit(args.copy_mode === 'agent' ? 'agent' : 'template'));
  if (args.template && typeof args.template === 'object') sets.push('template = ' + lit(JSON.stringify(args.template)) + '::jsonb');
  if (args.selection && typeof args.selection === 'object') sets.push('selection = ' + lit(JSON.stringify(args.selection)) + '::jsonb');
  if (args.platforms) sets.push('platforms = ' + lit(JSON.stringify((Array.isArray(args.platforms) ? args.platforms : []).map((p) => String(p).toLowerCase()).filter((p) => PLATFORMS[p]))) + '::jsonb');
  if (!sets.length) return { ok: false, error: 'Nothing to change.' };
  await ctx.qStdin(`update siddhi_campaigns set ${sets.join(', ')}, updated_at = now() where id = ${id}`);
  /* only untouched items are re-rendered — a lead already messaged is never re-written into a new message */
  const fresh = await campaignRow(ctx, id);
  const rows = await ctx.qStdin(`select i.contact_id||chr(31)||i.platform from siddhi_campaign_items i where i.campaign_id = ${id} and i.status = 'pending'`);
  const ids = String(rows || '').split('\n').filter(Boolean).map((l) => l.split('\x1f')).filter((p) => p.length >= 2);
  if (ids.length) {
    const byContact = await ctx.qStdin(`select c.id||chr(31)||coalesce(c.name,'')||chr(31)||coalesce(c.location,'')||chr(31)||coalesce(c.role_title,'')||chr(31)||coalesce(c.stage,'')||chr(31)||coalesce(c.meta->>'company','')||chr(31)||coalesce(c.meta->>'instagram','')||chr(31)||coalesce(c.phone,'')||chr(31)||coalesce(c.email,'')
      from siddhi_crm_contacts c where c.id in (${ids.map((p) => Math.trunc(Number(p[0])) || 0).join(',')})`);
    const leadById = new Map();
    for (const line of String(byContact || '').split('\n').filter(Boolean)) {
      const p = line.split('\x1f');
      leadById.set(Number(p[0]), { id: Number(p[0]), name: p[1], location: p[2], role_title: p[3], stage: p[4], company: p[5], meta: { instagram: p[6] }, phone: p[7], email: p[8], custom: {} });
    }
    const updates = [];
    for (const p of ids) {
      const row = leadById.get(Number(p[0]));
      if (!row) continue;
      const tok = tokensOf(row);
      const tpl = Object.assign({}, defaultTemplate(p[1]), (fresh.template && fresh.template[p[1]]) || {});
      updates.push('(' + id + ',' + (Math.trunc(Number(p[0])) || 0) + ',' + lit(p[1]) + ',' + lit(render(tpl.subject, tok).slice(0, 200)) + ',' + lit(bodyFor(p[1], tpl, tok, fresh.brief)) + ')');
    }
    for (let i = 0; i < updates.length; i += 200) {
      /* No temp table: psql runs one statement per transaction, so `create temp table ... on commit
         drop` is already gone by the time the INSERT reaches it. A VALUES list inside the UPDATE is
         one statement, needs no session state, and survives a reconnect mid-write. */
      await ctx.qStdin(`update siddhi_campaign_items i set subject = f.subject, body = f.body, reason = '', error = '', tries = 0, updated_at = now()
        from (values ${updates.slice(i, i + 200).join(',')}) as f(campaign_id, contact_id, platform, subject, body)
        where i.campaign_id = f.campaign_id and i.contact_id = f.contact_id and i.platform = f.platform and i.status = 'pending'`).catch((e) => console.log('campaign copy rewrite failed: ' + sheets.errText(e, 200)));
    }
  }
  if (fresh.copy_mode === 'agent') await generate(ctx, fresh);
  await recount(ctx, id);
  return { ok: true, campaign: await summary(ctx, await campaignRow(ctx, id)) };
}

/* Fill pending items with writer-made copy, in slices, keeping whatever the model did not answer as
   the template version rather than leaving the item blank. */
async function generate(ctx, camp) {
  const rows = await ctx.qStdin(`select i.id||chr(31)||i.platform||chr(31)||i.contact_id||chr(31)||coalesce(c.name,'')||chr(31)||coalesce(c.meta->>'company', c.name)||chr(31)||coalesce(c.location,'')||chr(31)||coalesce(c.role_title,'')||chr(31)||coalesce(c.stage,'')
    from siddhi_campaign_items i join siddhi_crm_contacts c on c.id = i.contact_id
    where i.campaign_id = ${camp.id} and i.status = 'pending' and i.reason <> 'written by SIDDHI from your brief' order by i.id`);
  const list = String(rows || '').split('\n').filter(Boolean).map((l) => {
    const p = l.split('\x1f');
    return { item_id: Number(p[0]) || 0, platform: p[1], id: Number(p[2]) || 0, name: p[3], company: p[4], location: p[5], role_title: p[6], stage: p[7], meta: {}, custom: {} };
  }).filter((r) => r.item_id);
  if (!list.length) return { ok: true, generated: 0 };
  let done = 0, failed = '';
  for (const platform of keys()) {
    const slice = list.filter((r) => r.platform === platform);
    for (let i = 0; i < slice.length; i += 25) {
      const group = slice.slice(i, i + 25);
      try {
        const res = await agentCopy(platform, camp.brief, group);
        if (!res.ok) { failed = 'the writer gave nothing usable for ' + PLATFORMS[platform]; continue; }
        const fixes = [];
        group.forEach((row, idx) => {
          const hit = res.map.get(idx + 1);
          if (!hit || !hit.body) return;
          fixes.push('(' + row.item_id + ',' + lit(hit.subject || '') + ',' + lit(hit.body) + ')');
        });
        if (fixes.length) {
          await ctx.qStdin(`create temp table if not exists tmp_cam_gen (item_id bigint, subject text, body text) on commit drop;
            insert into tmp_cam_gen values ${fixes.join(',')};
            update siddhi_campaign_items i set subject = case when g.subject <> '' then g.subject else i.subject end, body = g.body,
                   reason = 'written by SIDDHI from your brief', updated_at = now()
              from tmp_cam_gen g where i.id = g.item_id and i.status = 'pending';
            drop table tmp_cam_gen;`).catch((e) => console.log('campaign copy store failed: ' + sheets.errText(e, 200)));
          done += fixes.length;
        }
      } catch (e) {
        failed = sheets.errText(e, 160);
      }
      await nap(250);
    }
  }
  if (done) await beat(ctx, camp.id, {});
  return { ok: done > 0 || !failed, generated: done, error: failed };
}

/* ── dispatch ── */
async function nextItem(ctx, id) {
  const r = await ctx.qStdin(`select id||chr(31)||platform||chr(31)||address||chr(31)||subject||chr(31)||body||chr(31)||tries
    from siddhi_campaign_items where campaign_id = ${id} and status = 'pending' order by id limit 1`).catch(() => '');
  const p = String(r || '').split('\n')[0].split('\x1f');
  if (p.length < 6 || !p[0]) return null;
  return { id: Number(p[0]), platform: p[1], address: p[2], subject: p[3], body: p[4], tries: Number(p[5]) || 0 };
}

async function markItem(ctx, item, fields) {
  const sets = ['updated_at = now()'];
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'sent_at') sets.push('sent_at = now()');
    else if (k === 'staged_op' || k === 'contact_id') sets.push(k + ' = ' + (Number(v) || 'null'));
    else if (k === 'tries') sets.push('tries = ' + (Math.trunc(Number(v)) || 0));
    else sets.push(k + ' = ' + lit(String(v == null ? '' : v).slice(0, 900)));
  }
  await ctx.qStdin(`update siddhi_campaign_items set ${sets.join(', ')} where id = ${Math.trunc(item.id) || 0}`).catch(() => null);
}

async function stageEmail(ctx, camp, item) {
  const payload = { recipients: [item.address], subject: item.subject || oneLine(camp.brief, 90), body: item.body };
  const note = 'campaign "' + camp.name + '" · 1 recipient · ' + (item.address || '') + ' · sends only after approval';
  const r = await ctx.qStdin(`insert into siddhi_staged_ops (method,path,body,action,note,persona,goal,status,created_by)
    values ('POST','/api/email/send',${lit(JSON.stringify(payload))}::jsonb,'send-email',${lit(note.slice(0, 280))},'kalki',${lit(oneLine(item.subject || camp.name, 280))},'staged','campaign') returning id`).catch(() => '');
  const op = Number(String(r || '').trim().split('\n')[0]) || null;
  if (!op) return { ok: false, error: 'the email could not be staged for approval' };
  return { ok: true, staged_op: op };
}

async function stageInstagram(ctx, camp, item) {
  const payload = { platform: 'instagram', conversation_id: item.address, text: item.body };
  const note = 'campaign "' + camp.name + '" · Instagram DM to @' + item.address + ' · sends only after approval';
  const r = await ctx.qStdin(`insert into siddhi_staged_ops (method,path,body,action,note,persona,goal,status,created_by)
    values ('POST','/api/omni/reply',${lit(JSON.stringify(payload))}::jsonb,'omni-reply',${lit(note.slice(0, 280))},'kalki',${lit(oneLine(item.body, 280))},'staged','campaign') returning id`).catch(() => '');
  const op = Number(String(r || '').trim().split('\n')[0]) || null;
  if (!op) return { ok: false, error: 'the DM could not be staged for approval' };
  return { ok: true, staged_op: op };
}

async function dispatch(ctx, camp, item) {
  if (item.platform === 'email') {
    const st = await stageEmail(ctx, camp, item);
    if (!st.ok) return { ok: false, error: st.error };
    await markItem(ctx, item, { status: 'staged', staged_op: st.staged_op, reason: 'held in Approvals — tap it to send' });
    await beat(ctx, camp.id, { staged: 1 });
    return { ok: true, kind: 'staged' };
  }
  if (item.platform === 'instagram') {
    const st = await stageInstagram(ctx, camp, item);
    if (!st.ok) return { ok: false, error: st.error };
    await markItem(ctx, item, { status: 'staged', staged_op: st.staged_op, reason: 'held in Approvals — tap it to send' });
    await beat(ctx, camp.id, { staged: 1 });
    return { ok: true, kind: 'staged' };
  }
  const out = await whatsapp.send({ chat_id: item.address, text: item.body });
  if (out.ok) {
    await markItem(ctx, item, { status: 'sent', sent_at: true, reason: 'delivered by ' + camp.pacing + ' pacing', tries: item.tries + 1 });
    await beat(ctx, camp.id, { sent: 1 });
    return { ok: true, kind: 'sent' };
  }
  const why = oneLine(out.error || 'the WhatsApp send did not confirm', 300);
  /* The engine's own answer decides what a retry means. A cap, a halt or a timelock is a wait, so the
     item stays pending and the tick comes back to it. An opt-out suppression is permanent: marking it
     "failed" would tell the owner the send broke, when the truth is the lead asked not to be messaged. */
  if (out.status === 423 && (out.suppressed || /suppressed|opt[- ]?out|never receives/i.test(why))) {
    await markItem(ctx, item, { status: 'skipped', reason: why, tries: item.tries + 1 });
    await beat(ctx, camp.id, { held: 1 });
    return { ok: true, kind: 'suppressed' };
  }
  if (out.status === 429 || out.status === 503 || /cap|halt|timelock|unreachable|timed out|rate/i.test(why)) {
    await markItem(ctx, item, { tries: item.tries + 1, error: why });
    return { ok: false, blocked: why };
  }
  await markItem(ctx, item, { status: 'failed', error: why, tries: item.tries + 1 });
  await beat(ctx, camp.id, { failed: 1 });
  return { ok: false, dead: why };
}

async function pump(ctx, id) {
  const cid = Math.trunc(Number(id) || 0);
  if (!cid || pumping.has(cid)) return { ok: false, error: 'that campaign is already running' };
  pumping.add(cid);
  try {
    let camp = await campaignRow(ctx, cid);
    if (!camp) return { ok: false, error: 'no such campaign' };
    if (camp.status === 'draft' || camp.status === 'queued') await beat(ctx, cid, { status: 'running', started_at: true, worker: WORKER, stop_reason: '' });
    camp = await campaignRow(ctx, cid);
    if (camp.status !== 'running') return { ok: false, error: 'that campaign is ' + camp.status };
    /* The copy pass runs here, not in the start handler: nothing may be dispatched
       while SIDDHI is still rewriting messages, or the first leads get template text. */
    if (camp.copy_mode === 'agent' && camp.brief) {
      const need = await ctx.qStdin(`select count(*) from siddhi_campaign_items
        where campaign_id = ${cid} and status = 'pending' and reason <> 'written by SIDDHI from your brief'`).catch(() => '0');
      if (Number(String(need || '0').trim()) > 0) {
        await beat(ctx, cid, { stop_reason: 'SIDDHI is writing your messages from the brief' });
        try { await generate(ctx, camp); } catch (e) { console.log('campaign copy pass threw for ' + cid + ': ' + sheets.errText(e, 160)); }
        await beat(ctx, cid, { stop_reason: '' });
        camp = await campaignRow(ctx, cid);
        if (!camp || camp.status !== 'running') return { ok: true, stopped: (camp && camp.status) || 'gone' };
      }
    }
    let guard = 0;
    let sinceCheck = 0;
    while (guard++ < MAX_ITEMS * 2) {
      const live = await campaignRow(ctx, cid);
      if (!live) break;
      if (live.status === 'pausing') { await beat(ctx, cid, { status: 'paused', stop_reason: 'you paused it' }); return { ok: true, paused: true }; }
      if (live.status === 'cancelling') {
        await ctx.qStdin(`update siddhi_campaign_items set status = 'skipped', reason = 'you cancelled this campaign before it was reached', updated_at = now() where campaign_id = ${cid} and status = 'pending'`).catch(() => null);
        await beat(ctx, cid, { status: 'cancelled', finished_at: true, worker: '', stop_reason: 'cancelled by you' });
        return { ok: true, cancelled: true };
      }
      if (live.status !== 'running') break;
      const item = await nextItem(ctx, cid);
      if (!item) { await finish(ctx, cid); return { ok: true, done: true }; }
      await beat(ctx, cid, { worker: WORKER });
      /* Re-read the number's own limits often enough to stop inside a window instead of after it. */
      if (sinceCheck++ % 5 === 0) {
        const gate = await gateReason(cid);
        if (gate) {
          await beat(ctx, cid, { status: 'paused', stop_reason: gate });
          return { ok: true, parked: gate };
        }
      }
      const res = await dispatch(ctx, live, item);
      if (!res.ok && res.blocked) {
        await beat(ctx, cid, { status: 'paused', stop_reason: res.blocked });
        return { ok: true, parked: res.blocked };
      }
      await nap(gapMs(live));
    }
    await beat(ctx, cid, { status: 'paused', stop_reason: 'this campaign hit its internal guard and stopped; resume it to continue' });
    return { ok: false, error: 'guard' };
  } catch (e) {
    const msg = sheets.errText(e, 300);
    console.log('campaign ' + id + ' threw: ' + msg.slice(0, 200));
    await beat(ctx, cid, { error: msg });
    return { ok: false, error: msg };
  } finally {
    pumping.delete(cid);
  }
}

async function gateReason(id) {
  try {
    const st = await whatsapp.state();
    const problems = st.problems || [];
    if (st.engine && st.engine.halted) return 'a send halt is ON in the engine, so nothing goes out until you lift it';
    if (st.session && st.session.status && st.session.status !== 'WORKING') return 'the WhatsApp session is ' + st.session.status + ' — nothing can go out until it is WORKING';
    if (st.session && String(st.session.capping) === 'CAPPED') return 'WhatsApp has capped this number — sends are blocked by WhatsApp itself';
    const blocked = problems.find((p) => /cap|halt|timelock/i.test(p));
    if (blocked) return oneLine(blocked, 220);
    return '';
  } catch (e) {
    console.log('campaign gate read failed for ' + id + ': ' + sheets.errText(e, 120));
    return '';
  }
}

async function finish(ctx, id) {
  const camp = await campaignRow(ctx, id);
  await beat(ctx, id, { status: 'done', finished_at: true, worker: '' });
  await recount(ctx, id);
  if (typeof ctx.refreshAnalytics === 'function') {
    try { await ctx.refreshAnalytics(); } catch (e) { console.log('analytics refresh after campaign failed: ' + sheets.errText(e, 120)); }
  }
  console.log('campaign ' + id + ' finished: ' + ((camp && camp.sent) || 0) + ' sent, ' + ((camp && camp.staged) || 0) + ' awaiting your tap');
}

async function recount(ctx, id) {
  const r = await ctx.qStdin(`select
      count(*) filter (where status = 'pending')||chr(31)||
      count(*) filter (where status = 'sent')||chr(31)||
      count(*) filter (where status = 'staged')||chr(31)||
      count(*) filter (where status = 'failed')||chr(31)||
      count(*) filter (where status = 'held')||chr(31)||
      count(*) filter (where status = 'skipped')
    from siddhi_campaign_items where campaign_id = ${id}`).catch(() => '');
  const p = String(r || '').split('\n')[0].split('\x1f');
  if (p.length < 6) return null;
  const n = (v) => Number(v) || 0;
  await ctx.qStdin(`update siddhi_campaigns set total = ${n(p[0]) + n(p[1]) + n(p[2]) + n(p[3])}, sent = ${n(p[1])}, staged = ${n(p[2])}, failed = ${n(p[3])}, held = ${n(p[4])}, updated_at = now() where id = ${id}`).catch(() => null);
  return { pending: n(p[0]), sent: n(p[1]), staged: n(p[2]), failed: n(p[3]), held: n(p[4]), skipped: n(p[5]) };
}

async function set(ctx, id, status, extra) {
  await ensureSchema(ctx);
  const camp = await campaignRow(ctx, id);
  if (!camp) return { ok: false, error: 'No such campaign.' };
  if (status === 'running') {
    /* The identity check comes first: a finished or cancelled campaign must never be told it has
       "no lead to reach", which would send the owner off to widen a selection that is already closed. */
    if (['done', 'cancelled'].includes(camp.status)) return { ok: false, error: 'That campaign already ' + (camp.status === 'done' ? 'finished' : 'stopped') + '. Create a new one to message these leads again.' };
    if (camp.total <= 0) return { ok: false, error: 'This campaign has no lead to reach. Widen the selection or import leads first.' };
    const gate = camp.platforms.indexOf('whatsapp') >= 0 ? await gateReason(id) : '';
    if (gate && camp.pacing !== 'immediate') return { ok: false, error: gate + ' — start the campaign once the channel is free. Your leads and copy are saved.' };
    await beat(ctx, id, Object.assign({ status: 'running', started_at: true, worker: WORKER, stop_reason: '' }, extra || {}));
    if (camp.copy_mode === 'agent' && camp.brief) {
      const fresh = await campaignRow(ctx, id);
      generate(ctx, fresh).catch((e) => console.log('campaign copy pass deferred: ' + sheets.errText(e, 140)));
    }
    pump(ctx, id).catch((e) => console.log('campaign pump detached: ' + sheets.errText(e, 160)));
    return { ok: true, campaign: await summary(ctx, await campaignRow(ctx, id)), note: 'Started. ' + camp.platforms.map((p) => PLATFORMS[p] || p).join(' + ') + '.' };
  }
  if (status === 'pausing') {
    if (!['running', 'queued'].includes(camp.status)) return { ok: false, error: 'This campaign is not sending right now.' };
    await beat(ctx, id, { status: pumping.has(camp.id) ? 'pausing' : 'paused', stop_reason: 'you paused it' });
    return { ok: true, campaign: await summary(ctx, await campaignRow(ctx, id)) };
  }
  if (status === 'paused') {
    await beat(ctx, id, { status: 'paused', stop_reason: (extra && extra.stop_reason) || 'you paused it' });
    return { ok: true, campaign: await summary(ctx, await campaignRow(ctx, id)) };
  }
  if (status === 'cancelling') {
    if (['done', 'cancelled'].includes(camp.status)) return { ok: false, error: 'That campaign is already over.' };
    await beat(ctx, id, { status: pumping.has(camp.id) ? 'cancelling' : 'cancelled', stop_reason: 'cancelled by you', finished_at: camp.status === 'running' ? null : true });
    if (!pumping.has(camp.id)) await ctx.qStdin(`update siddhi_campaign_items set status = 'skipped', reason = 'you cancelled this campaign before it was reached', updated_at = now() where campaign_id = ${id} and status = 'pending'`).catch(() => null);
    return { ok: true, campaign: await summary(ctx, await campaignRow(ctx, id)) };
  }
  return { ok: false, error: 'Unknown campaign action.' };
}

async function drop(ctx, id) {
  const camp = await campaignRow(ctx, id);
  if (!camp) return { ok: false, error: 'No such campaign.' };
  if (['running', 'queued', 'pausing', 'cancelling'].includes(camp.status)) return { ok: false, error: 'Stop the campaign before you delete it.' };
  const r = await ctx.qStdin(`delete from siddhi_campaigns where id = ${Math.trunc(Number(id) || 0)} returning id`).catch(() => '');
  return { ok: !!String(r || '').trim(), deleted: camp.id, name: camp.name };
}

function paceEstimate(camp) {
  const left = Math.max(0, (camp.total || 0) - (camp.sent || 0) - (camp.staged || 0) - (camp.failed || 0));
  const secs = camp.pacing === 'immediate' ? left * 0.4 : left * ((Number(camp.gap_min_s) + Number(camp.gap_max_s)) / 2);
  const mins = Math.round(secs / 60);
  if (!left) return 'nothing left in this campaign';
  if (mins < 1) return 'about ' + Math.max(1, Math.round(secs)) + ' seconds at your current pace';
  if (mins < 60) return 'about ' + mins + ' minutes at your current pace';
  return 'about ' + (mins / 60).toFixed(1) + ' hours at your current pace';
}

async function summary(ctx, camp) {
  if (!camp) return null;
  /* GROUP BY / ORDER BY integers name OUTPUT columns, and this projection is one concatenated column —
     so `group by 1,2` is a hard error, silently swallowed by the catch into an empty breakdown. */
  const per = await ctx.qStdin(`select platform||chr(31)||status||chr(31)||count(*) from siddhi_campaign_items where campaign_id = ${camp.id} group by platform, status order by platform, status`).catch(() => '');
  const byPlatform = {};
  for (const line of String(per || '').split('\n').filter(Boolean)) {
    const p = line.split('\x1f');
    const k = p[0] || 'other';
    byPlatform[k] = byPlatform[k] || { platform: k, label: PLATFORMS[k] || k, pending: 0, sent: 0, staged: 0, failed: 0, held: 0, skipped: 0 };
    if (byPlatform[k][p[1]] != null) byPlatform[k][p[1]] = Number(p[2]) || 0;
  }
  const last = await ctx.qStdin(`select to_char(sent_at,${lit('HH24:MI')}) from siddhi_campaign_items where campaign_id = ${camp.id} and sent_at is not null order by sent_at desc limit 1`).catch(() => '');
  return Object.assign({}, camp, {
    platforms_detail: Object.values(byPlatform),
    pace: camp.pacing === 'immediate' ? 'immediate (no human gap)' : 'human pace, ' + camp.gap_min_s + '–' + camp.gap_max_s + ' s between sends',
    eta: paceEstimate(camp),
    last_sent_at: String(last || '').split('\n')[0] || '',
    progress: camp.total ? Math.round(((camp.sent + camp.staged + camp.failed) / camp.total) * 100) : 0,
    live: camp.live || pumping.has(camp.id)
  });
}

async function detail(ctx, id) {
  await ensureSchema(ctx);
  const camp = await campaignRow(ctx, id);
  if (!camp) return { ok: false, error: 'No such campaign.' };
  /* Rows are packed into ONE aggregated value separated by chr(30), because a message body contains
     real newlines: splitting on \n turned one 5-line WhatsApp draft into five mangled sample rows.
     A SELECT prints no command tag, so the whole stdout IS that value — only its final newline is
     psql's line ending. */
  const items = await ctx.qStdin(`select string_agg(r,chr(30)) from (
      select i.id||chr(31)||i.platform||chr(31)||i.status||chr(31)||i.address||chr(31)||coalesce(c.name,'')||chr(31)||i.reason||chr(31)||i.error||chr(31)||i.tries||chr(31)||i.subject||chr(31)||i.body||chr(31)||coalesce(to_char(i.sent_at,${lit('YYYY-MM-DD HH24:MI')}),'') as r
      from siddhi_campaign_items i left join siddhi_crm_contacts c on c.id = i.contact_id
      where i.campaign_id = ${camp.id} and i.status <> 'staged' order by i.id limit 40) x`).catch(() => '');
  const sample = String(items || '').replace(/\r?\n$/, '').split('\x1e').filter(Boolean).map((line) => {
    const p = line.split('\x1f');
    return { id: Number(p[0]) || 0, platform: p[1], status: p[2], address: p[3], lead: p[4], reason: p[5] || '', error: p[6] || '', tries: Number(p[7]) || 0, subject: p[8] || '', body: String(p[9] || '').slice(0, 400), sent_at: p[10] || '' };
  });
  const counts = await recount(ctx, camp.id);
  return { ok: true, campaign: await summary(ctx, await campaignRow(ctx, camp.id)), sample, counts, pumping: pumping.has(camp.id) };
}

async function list(ctx, limit) {
  await ensureSchema(ctx);
  const r = await ctx.qStdin(`select ${CAMP_FIELDS} from siddhi_campaigns order by id desc limit ${Math.max(1, Math.min(20, Number(limit) || 8))}`).catch(() => '');
  const camps = String(r || '').split('\n').filter(Boolean).map(campRow).filter(Boolean);
  const out = [];
  for (const c of camps) out.push(await summary(ctx, c));
  return { ok: true, campaigns: out, worker: WORKER };
}

/* ── pacing defaults (the panel's global setting) ── */
async function defaults(ctx) {
  await ensureSchema(ctx);
  const r = await ctx.qStdin(`select coalesce(value->>'pacing','human')||chr(31)||coalesce(value->>'gap_min_s','5')||chr(31)||coalesce(value->>'gap_max_s','10') from siddhi_outreach_settings where key = 'pacing'`).catch(() => '');
  const p = String(r || '').split('\n')[0].split('\x1f');
  return { pacing: p[0] === 'immediate' ? 'immediate' : 'human', gap_min_s: Number(p[1]) || 5, gap_max_s: Number(p[2]) || 10 };
}

async function setPacing(ctx, args) {
  await ensureSchema(ctx);
  const pacing = args.pacing === 'immediate' ? 'immediate' : 'human';
  let gmin = Math.max(1, Math.min(120, Number(args.gap_min_s) || 5));
  let gmax = Math.max(gmin, Math.min(300, Number(args.gap_max_s) || 10));
  if (pacing === 'immediate') { gmin = 1; gmax = 1; }
  await ctx.qStdin(`insert into siddhi_outreach_settings (key,value,updated_at) values ('pacing',${lit(JSON.stringify({ pacing, gap_min_s: gmin, gap_max_s: gmax }))}::jsonb,now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`).catch((e) => console.log('pacing save failed: ' + sheets.errText(e, 140)));
  if (args.apply_to_running !== false) {
    await ctx.qStdin(`update siddhi_campaigns set pacing = ${lit(pacing)}, gap_min_s = ${gmin}, gap_max_s = ${gmax}, updated_at = now() where status in ('running','queued','paused','pausing') and id in (select id from siddhi_campaigns where status in ('running','queued','paused','pausing'))`).catch(() => null);
  }
  return { ok: true, pacing: await defaults(ctx) };
}

/* ── auto-reply intent: the engine is the truth, this is what the owner asked for ── */
async function setAutoreply(ctx, args) {
  await ensureSchema(ctx);
  const enabled = args.enabled === true;
  const scope = String(args.scope || 'all').toLowerCase();
  const via = oneLine(args.via || 'console', 24);
  if (scope === 'all') {
    const r = await whatsapp.setAutopilot(enabled, via);
    if (!r.ok) return { ok: false, error: r.error };
    await ctx.qStdin(`insert into siddhi_autoreply_prefs (scope,enabled,via,note,updated_at) values ('all',${enabled ? 'true' : 'false'},${lit(via)},'global auto-reply switch',now())
      on conflict (scope) do update set enabled = excluded.enabled, via = excluded.via, updated_at = now()`).catch(() => null);
    return { ok: true, scope: 'all', enabled, engine: r };
  }
  const chats = (Array.isArray(args.chat_ids) ? args.chat_ids : [args.chat_id]).map((v) => String(v || '').trim()).filter(Boolean).slice(0, 200);
  if (!chats.length) return { ok: false, error: 'Pick the leads whose auto-reply you want to change.' };
  const done = [];
  const errs = [];
  for (const chat of chats) {
    const r = await whatsapp.takeover(enabled ? 'unmute' : 'mute', chat);
    if (r.ok) done.push(chat); else errs.push(chat + ': ' + oneLine(r.error, 120));
    if (chats.length > 4) await nap(250);
  }
  for (const chat of done) {
    await ctx.qStdin(`insert into siddhi_autoreply_prefs (scope,enabled,via,note,updated_at) values (${lit('chat:' + chat)},${enabled ? 'true' : 'false'},${lit(via)},'per-lead switch from the CRM',now())
      on conflict (scope) do update set enabled = excluded.enabled, via = excluded.via, updated_at = now()`).catch(() => null);
  }
    return { ok: done.length > 0, scope: 'chats', enabled, changed: done.length, failed: errs.slice(0, 5), error: done.length ? '' : (errs[0] || 'nothing changed') };
}

async function autoreplyState(ctx) {
  await ensureSchema(ctx);
  const st = await whatsapp.state();
  const prefs = await ctx.qStdin(`select scope||chr(31)||enabled::text||chr(31)||via from siddhi_autoreply_prefs`).catch(() => '');
  const wanted = {};
  for (const line of String(prefs || '').split('\n').filter(Boolean)) {
    const p = line.split('\x1f');
    wanted[p[0]] = { enabled: p[1] === 'true', via: p[2] || '' };
  }
  const chats = (st.chats || []).map((c) => ({
    chat_id: c.chat_id, state: c.state, engine_paused: c.muted === true,
    wanted: wanted['chat:' + String(c.chat_id).split('@')[0]] ? wanted['chat:' + String(c.chat_id).split('@')[0]].enabled : (wanted['chat:' + c.chat_id] ? wanted['chat:' + c.chat_id].enabled : null),
    fail_count: c.fail_count, last_error: c.last_error
  }));
  const globalOn = !!(st.autopilot && st.autopilot.enabled);
  return {
    ok: true,
    global: {
      enabled: globalOn, label: globalOn ? 'ON' : 'PAUSED',
      mode: (st.autopilot && st.autopilot.mode) || 'unknown',
      delay_seconds: st.engine ? st.engine.delay_seconds : null,
      halted: !!(st.engine && st.engine.halted),
      autosend: !!(st.engine && st.engine.autosend),
      intent: wanted.all ? wanted.all.enabled : null
    },
    unread_threads: st.traffic ? st.traffic.unread_threads : 0,
    replies_today: st.traffic ? st.traffic.replies_today : 0,
    out_today: st.traffic ? st.traffic.out_today : 0,
    dead_lettered_24h: st.traffic ? st.traffic.dead_lettered_24h : 0,
    session: st.session || {},
    chats,
    problems: st.problems || [],
    recent: (st.recent || []).slice(0, 6)
  };
}

/* ── the one realtime card the CRM and dashboard read ── */
async function outreachState(ctx) {
  await ensureSchema(ctx);
  const [camps, pacing, autoreply, staged] = await Promise.all([
    list(ctx, 8).catch(() => ({ ok: false, campaigns: [] })),
    defaults(ctx).catch(() => ({ pacing: 'human', gap_min_s: 5, gap_max_s: 10 })),
    autoreplyState(ctx).catch((e) => ({ ok: false, error: sheets.errText(e, 140) })),
    ctx.qStdin(`select count(*) from siddhi_staged_ops where status = 'staged'`).catch(() => '0')
  ]);
  const running = camps.campaigns.filter((c) => ['running', 'queued', 'pausing', 'cancelling'].includes(c.status));
  const totals = camps.campaigns.reduce((a, c) => ({ sent: a.sent + c.sent, staged: a.staged + c.staged, failed: a.failed + c.failed, held: a.held + c.held }), { sent: 0, staged: 0, failed: 0, held: 0 });
  const perLead = await ctx.qStdin(`select platform||chr(31)||count(*) from siddhi_campaign_items where status = 'sent' and sent_at > (now() at time zone 'Asia/Kolkata')::date group by platform`).catch(() => '');
  const today = {};
  for (const line of String(perLead || '').split('\n').filter(Boolean)) { const p = line.split('\x1f'); today[p[0]] = Number(p[1]) || 0; }
  const emailStaged = await stagedToday(ctx);
  /* The console shows one ledger row per platform for ALL campaigns, while `campaigns` above is only the
     most recent eight — summing those would quietly understate every number. campaign_items already carries
     platform + status per row, so the true aggregate is one GROUP BY. */
  const ledger = await ctx.qStdin(`select platform||chr(31)||status||chr(31)||count(*) from siddhi_campaign_items group by platform, status order by platform, status`).catch(() => '');
  const perPlatform = {};
  for (const line of String(ledger || '').split('\n').filter(Boolean)) {
    const p = line.split('\x1f');
    const key = p[0] || 'other';
    const row = perPlatform[key] || (perPlatform[key] = { platform: key, total: 0, sent: 0, staged: 0, failed: 0, held: 0 });
    const n = Number(p[2]) || 0;
    row.total += n;
    if (Object.prototype.hasOwnProperty.call(row, p[1])) row[p[1]] += n;
  }
  return {
    ok: true, worker: WORKER,
    campaigns: camps.campaigns, running: running.length, totals,
    per_platform: Object.values(perPlatform),
    today_by_platform: { whatsapp: today.whatsapp || 0, email: today.email || 0, instagram: today.instagram || 0 },
    pacing,
    approvals_waiting: Number(String(staged || '0').trim()) || 0,
    email: { cold_cap: COLD_EMAIL_DAILY, staged_today: emailStaged.count, remaining: Math.max(0, COLD_EMAIL_DAILY - emailStaged.count) },
    autoreply,
    leads: await leadsInCrm(ctx)
  };
}

async function leadsInCrm(ctx) {
  const r = await ctx.qStdin(`select count(*)||chr(31)||count(*) filter (where coalesce(phone,'') <> '')||chr(31)||count(*) filter (where coalesce(email,'') <> '')||chr(31)||count(*) filter (where coalesce(meta->>'instagram','') <> '') from siddhi_crm_contacts`).catch(() => '');
  const p = String(r || '').split('\n')[0].split('\x1f');
  if (p.length < 4) return { total: 0, whatsapp: 0, email: 0, instagram: 0 };
  const n = (v) => Number(v) || 0;
  return { total: n(p[0]), whatsapp: n(p[1]), email: n(p[2]), instagram: n(p[3]) };
}

/* A campaign that outlived its container is picked up where it stopped — the same rule the importer
   follows, and the reason a restart is not an owner action item. */
async function tick(ctx) {
  try {
    await ensureSchema(ctx);
    const r = await ctx.qStdin(`select id from siddhi_campaigns
      where status in ('running','pausing','cancelling')
        and (heartbeat is null or heartbeat < now() - (${STALE_MS / 1000}) * interval '1 second')
      order by id limit 2`);
    const ids = String(r || '').split('\n').map((s) => Number(s.trim())).filter(Boolean);
    for (const id of ids) {
      if (pumping.has(id)) continue;
      console.log('campaign ' + id + ' resumed after a restart');
      await ctx.qStdin(`update siddhi_campaigns set worker = ${lit(WORKER)}, error = '', updated_at = now() where id = ${id}`).catch(() => null);
      pump(ctx, id).catch((e) => console.log('campaign resume failed: ' + sheets.errText(e, 160)));
    }
    return ids.length;
  } catch (e) {
    console.log('campaign tick skipped: ' + sheets.errText(e, 120));
    return 0;
  }
}

module.exports = {
  ensureSchema, create, rewrite, detail, list, summary, set, drop, pump, tick,
  outreachState, setPacing, defaults, setAutoreply, autoreplyState, generate,
  PLATFORMS, COLD_EMAIL_DAILY, MAX_ITEMS, BUILD_LIMIT, REFUSAL
};
