/* SIDDHI API v0.8.0 — production Node control plane. */
const http = require('http');
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const PORT = Number(process.env.PORT || 3100);
const started = Date.now();
const PGHOST = process.env.PGHOST || 'siddhi-pg';
const PGUSER = process.env.PGUSER || 'postgres';
const PGDATABASE = process.env.PGDATABASE || 'siddhi';
const PGPASSWORD = process.env.PGPASSWORD || '';
const BASIC = process.env.BASIC || '';
const HOOK_TOKEN = process.env.HOOK_TOKEN || '';
const N8N_URL = process.env.N8N_URL || 'http://siddhi-n8n:5678';
const EMBED_URL = process.env.EMBED_URL || 'http://siddhi-embed:8081';
const STEEL_URL = process.env.STEEL_URL || 'http://siddhi-steel:3000';
const VOICE_URL = process.env.VOICE_URL || 'http://siddhi-voice:8090';
const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY || '';
const SARVAM_KEY = process.env.SARVAM_API_KEY || '';
const SARVAM_TTS_MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v4-flash';
const SARVAM_TTS_SPEAKER = process.env.SARVAM_TTS_SPEAKER || 'ritu_hi_customer_warm';
const CHATTERBOX_URL = process.env.CHATTERBOX_URL || 'http://siddhi-chatterbox:8091';
const VERSION = '0.8.0';
var LAST_DESKTOP_URL = '';

// Rate limiting: per-client sliding window
const rateLimitStore = new Map();
/* nginx is the only public path to this port, so the socket peer is the proxy (172.21.0.7) and
   req.socket.remoteAddress is identical for every visitor. Keying on it collapses the whole internet
   into one bucket: a single noisy client can spend the ceiling and 429 the owner out of their own
   app. X-Forwarded-For is honoured only when the peer IS the proxy, so a caller that reaches this
   port directly cannot invent an identity — and this stays a throttle, never an authorisation. */
const PROXY_PEER = /^(::1$|127\.|localhost$|172\.(1[6-9]|2\d|3[01])\.|10\.|192\.168\.)/;
const clientKey = (req) => {
  const raw = String((req.socket && req.socket.remoteAddress) || 'unknown').replace(/^::ffff:/i, '');
  if (!PROXY_PEER.test(raw)) return raw;
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim().replace(/^\[?::ffff:/i, '');
  return xff || raw;
};
let rateLimitSweptAt = 0;
const rateLimitByRoute = (req) => {
  const u = (req.url || '').split('?')[0];
  const ip = clientKey(req);
  const now = Date.now();
  const window = 60000; // 1 minute
  let limits;
  if (/^\/api\/waitlist/.test(u)) limits = 60;
  else if (/^\/api\/voice\/deepgram\/token/.test(u)) limits = 120; /* rare, high value */
  else if (/^\/api\/voice\/(converse|stt|tts)/.test(u)) limits = 120;
  else if (/^\/api\/voice/.test(u)) limits = 240;
  else if (/^\/api\//.test(u)) limits = 2000; /* sovereign single-owner app — generous ceiling, still a guard */
  else limits = 600;
  const hit = rateLimitStore.get(ip);
  const recent = hit ? hit.filter((t) => now - t < window) : [];
  if (recent.length >= limits) {
    rateLimitStore.set(ip, recent);
    return false;
  }
  recent.push(now);
  rateLimitStore.set(ip, recent);
  /* buckets now vary by real client, so an idle key must die or the Map grows with every visitor */
  if (rateLimitStore.size > 512 && now - rateLimitSweptAt > 60000) {
    rateLimitSweptAt = now;
    for (const [k, arr] of rateLimitStore) if (!arr || !arr.some((t) => now - t < window)) rateLimitStore.delete(k);
  }
  return true;
};

// ── psql helpers ──
/* -q is load-bearing, not cosmetic. With -t alone, psql prints a command tag after any top-level
   INSERT/UPDATE/DELETE ... RETURNING ("INSERT 0 1", and "UPDATE 0" when nothing matched), so every
   line-splitting caller read that tag as if it were a row: an id came back as NaN, "not found" guards
   never fired, and a duplicate-key insert looked like a successful claim. -q removes the tag and leaves
   the rows untouched. Verified against this box's psql 16.16 rather than assumed. */
const rows = (s) => String(s || '').split('\n').filter(Boolean);
const one = (s) => String(s || '').split('\n')[0].trim();
const qq = (s) => String(s || '').replace(/'/g, "''");
const PSQL_ARGS = ['-t', '-A', '-q', '-v', 'ON_ERROR_STOP=1'];
const q = (sql) =>
  new Promise((resolve, reject) => {
    execFile('psql', ['-h', PGHOST, '-U', PGUSER, '-d', PGDATABASE, ...PSQL_ARGS, '-c', sql],
      { timeout: 8000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, PGPASSWORD } },
      (err, stdout) => (err ? reject(err) : resolve((stdout || '').trim())));
  });
const qOne = (sql) => q(sql).then((s) => String(s || '').split('\n')[0].trim());
/* Linux caps a single exec argument at 128 KB, so a thousand-row lead statement cannot be passed as
   argv the way the 200-row ones are. Same psql, script on stdin: no length ceiling, longer deadline,
   and ON_ERROR_STOP still aborts the whole script on a bad batch. */
const qStdin = (sql, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = execFile('psql', ['-h', PGHOST, '-U', PGUSER, '-d', PGDATABASE, ...PSQL_ARGS, '-f', '-'],
      { timeout: Number(timeoutMs) || 120000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PGPASSWORD } },
      (err, stdout) => (err ? reject(err) : resolve((stdout || '').trim())));
    child.stdin.on('error', () => {});
    child.stdin.end(String(sql == null ? '' : sql) + '\n');
  });

// Owner UI preferences only; no credentials, outbound actions or auth changes.
const AUTONOMY_TIERS = ['ask', 'reversible', 'full'];
const ownerPrefsDefaults = () => ({ displayName: 'Nikhil', language: 'en', voiceEnabled: false, density: 'sahaj', completed: false, completedAt: null, autonomy: 'ask' });
let ownerPrefsSchemaPromise = null;
function ownerPrefsEnsureSchema() {
  if (!ownerPrefsSchemaPromise) {
    ownerPrefsSchemaPromise = q(`CREATE TABLE IF NOT EXISTS public.siddhi_owner_preferences (
      id smallint PRIMARY KEY CHECK (id = 1),
      preferences jsonb NOT NULL DEFAULT '{}'::jsonb
    )`).catch((error) => { ownerPrefsSchemaPromise = null; throw error; });
  }
  return ownerPrefsSchemaPromise;
}
async function ownerPrefsRead() {
  const saved = await qOne('SELECT preferences::text FROM public.siddhi_owner_preferences WHERE id = 1');
  const current = ownerPrefsValidate(saved ? JSON.parse(saved) : null);
  if (current) return current;
  // Legacy blob without `autonomy`: keep what is stored and default the tier to 'ask'.
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) return { ...ownerPrefsDefaults(), autonomy: AUTONOMY_TIERS.includes(saved.autonomy) ? saved.autonomy : 'ask' };
  return ownerPrefsDefaults();
}
function ownerPrefsValidate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const allowed = ['displayName', 'language', 'voiceEnabled', 'density', 'completed', 'completedAt', 'autonomy'];
  if (Object.keys(value).some((key) => !allowed.includes(key))) return null;
  if (typeof value.displayName !== 'string' || !value.displayName.trim() || Array.from(value.displayName).length > 60 || /[\u0000-\u001f\u007f]/.test(value.displayName)) return null;
  if (!['hi', 'en'].includes(value.language) || typeof value.voiceEnabled !== 'boolean' || !['sahaj', 'sovereign'].includes(value.density) || typeof value.completed !== 'boolean') return null;
  if (value.completedAt != null) {
    if (!value.completed || typeof value.completedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.completedAt)) return null;
    const timestamp = new Date(value.completedAt);
    if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== value.completedAt) return null;
  }
  // Autonomy is the persisted tier id; a missing value means today's behaviour, never a wider one.
  if (value.autonomy != null && !AUTONOMY_TIERS.includes(value.autonomy)) return null;
  return { displayName: value.displayName.trim(), language: value.language, voiceEnabled: value.voiceEnabled, density: value.density, completed: value.completed, completedAt: null, autonomy: AUTONOMY_TIERS.includes(value.autonomy) ? value.autonomy : 'ask' };
}
async function ownerPrefsPost(req, res) {
  if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || ''))) return json(res, 400, { error: 'JSON preferences required' });
  let input;
  try { input = JSON.parse(await bodyText(req, 4096)); }
  catch (error) { return json(res, error && error.code === 413 ? 413 : 400, { error: 'Invalid preferences body' }); }
  const preferences = ownerPrefsValidate(input);
  if (!preferences) return json(res, 400, { error: 'Use only displayName (1–60 characters), language (hi/en), voiceEnabled (boolean), density (sahaj/sovereign), completed (boolean), an optional ISO completedAt and autonomy (ask/reversible/full)' });
  try {
    await ownerPrefsEnsureSchema();
    // Generate the first completion time here and preserve it atomically on edits.
    await q(`INSERT INTO public.siddhi_owner_preferences (id, preferences)
      VALUES (1, '${qq(JSON.stringify(preferences))}'::jsonb || jsonb_build_object('completedAt', CASE WHEN ${preferences.completed ? 'TRUE' : 'FALSE'} THEN to_jsonb(to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ELSE 'null'::jsonb END))
      ON CONFLICT (id) DO UPDATE SET preferences = EXCLUDED.preferences || jsonb_build_object(
        'completed', COALESCE((siddhi_owner_preferences.preferences->>'completed')::boolean, FALSE) OR (EXCLUDED.preferences->>'completed')::boolean,
        'completedAt', CASE WHEN COALESCE((siddhi_owner_preferences.preferences->>'completed')::boolean, FALSE)
          THEN siddhi_owner_preferences.preferences->'completedAt' ELSE EXCLUDED.preferences->'completedAt' END
      )`);
    return json(res, 200, { ok: true, preferences: await ownerPrefsRead() });
  } catch { return json(res, 503, { error: 'Preferences storage unavailable; retry without closing setup' }); }
}

// ── migrations (idempotent, tracked in schema_migrations) ──
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const migrate = async () => {
  if (!fs.existsSync(MIGRATIONS_DIR)) return;
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  await q(`create table if not exists public.schema_migrations (filename text primary key, applied_at timestamptz default now())`).catch(() => {});
  const done = new Set(rows(await q(`select filename from public.schema_migrations`).catch(() => '')));
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    if (!sql.trim()) continue;
    try {
      await q(sql);
      await q(`insert into public.schema_migrations (filename) values ('${qq(file)}') on conflict do nothing`).catch(() => {});
      console.log('migration applied:', file);
    } catch (e) {
      console.log('migration failed:', file, String(e.message).slice(0, 300));
      // Stop the boot — a failed migration is not safe to skip silently
      throw e;
    }
  }
};

// ── pgboss (task queue) stub — not wired in this build ──
const startBoss = async () => { console.log('pgboss: not configured, skipping'); };

// ── browser-facing app origin ──
/* The edge transport forwards the broker's sentinel Host (edge.siddhi.local), which exists only to
   satisfy that hop's same-origin check and resolves nowhere in a browser. A provider hand-off URL
   built from it strands the owner on a dead page after a successful authorisation, so the real app
   origin comes from configuration first and the inbound Host is only a fallback when it is public. */
const EDGE_SENTINEL_HOST = /^edge\.siddhi\.local$/i;
function appOrigin(req) {
  const configured = String(process.env.SIDDHI_PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  if (/^https:\/\/[A-Za-z0-9.-]+(?::\d{2,5})?$/.test(configured)) return configured;
  const host = String((req && req.headers && req.headers.host) || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!host || EDGE_SENTINEL_HOST.test(host)) return '';
  if (/^(localhost|127\.|\[::|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host)) return '';
  return 'https://' + host;
}
/* One place decides where every provider hands the browser back: the app root, tagged with the
   connector key so the app can verify exactly the channel that was authorised. */
function connectReturnUrl(req, key) {
  const base = appOrigin(req);
  if (!base) return '';
  const clean = String(key || '').trim().slice(0, 80);
  return base + '/?connect=done' + (clean ? '&key=' + encodeURIComponent(clean) : '');
}

// ── JSON response helper ──
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

// ── body reader ──
function bodyText(req, limit) {
  if (typeof req.ownerRawBody === 'string') {
    if (Buffer.byteLength(req.ownerRawBody) <= limit) return Promise.resolve(req.ownerRawBody);
    return Promise.reject(Object.assign(new Error('too big'), { code: 413 }));
  }
  return new Promise((resolve, reject) => {
    const chunks = []; let bytes = 0;
    req.on('data', chunk => { bytes += chunk.length; if (bytes > limit) { reject(Object.assign(new Error('too big'), { code: 413 })); req.destroy(); return; } chunks.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* A signature is verified over the exact bytes the sender signed, so the receiver needs them unconverted.
   Re-encoding a utf8 string is byte-identical for a JSON body, but only for a JSON body — this keeps the
   raw buffer instead of relying on that. */
function rawBytes(req, limit) {
  if (typeof req.ownerRawBody === 'string') {
    const buf = Buffer.from(req.ownerRawBody, 'utf8');
    if (buf.length <= limit) return Promise.resolve(buf);
    return Promise.reject(Object.assign(new Error('too big'), { code: 413 }));
  }
  return new Promise((resolve, reject) => {
    const chunks = []; let bytes = 0;
    req.on('data', chunk => { bytes += chunk.length; if (bytes > limit) { reject(Object.assign(new Error('too big'), { code: 413 })); req.destroy(); return; } chunks.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* Optional control bodies: an unreadable or absent payload reads as {} instead of throwing, because these
   routes only take identity-ish fields from them and never execute anything on a malformed document. */
async function jsonBody(req, limit) {
  let raw = '';
  try { raw = await bodyText(req, limit); } catch { return {}; }
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

// ── Basic auth ──
function basicOk(req) {
  const h = req.headers.authorization || '';
  if (!BASIC || !h.startsWith('Basic ')) return false;
  try { return Buffer.from(h.slice(6), 'base64').toString() === BASIC; } catch { return false; }
}

// ── digits only ──
function matchDigits(s) {
  const m = String(s || '').match(/\d{6,}/g);
  return m ? m.join('') : '';
}

// ── clean for SQL ──
const clean = (s, n) => String(s || '').replace(/\|/g, ' ').trim().slice(0, n);

// ── parse employee rows ──
const parseEmps = (rows) => (rows || '').split('\n').filter(Boolean).map((l) => {
  const p = l.split('|');
  let skills = []; try { skills = JSON.parse(p[7] || '[]'); } catch { skills = []; }
  const avatar = String(p[8] || '').trim();
  let eye = null; try { eye = JSON.parse(p[12] || '') || null; } catch { eye = null; }
  return { slug: p[0], name: p[1], role: p[2], kind: p[3], desc: p[4], tagline: p[5], cls: p[6],
    skills: Array.isArray(skills) ? skills : [], avatar: (avatar && avatar !== 'null') ? avatar : null,
    builtin: /^t(rue)?$/i.test(String(p[9] || '').trim()), voice_id: p[10] || 'edge:hi-IN-SwaraNeural', voice_lang: p[11] || 'hi', eye, gender: p[13] || 'neutral' };
});

// ── embeddings (BM25 only; semantic via siddhi-embed) ──
async function embed(text) {
  try {
    const r = await fetch(EMBED_URL + '/embed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('embed HTTP ' + r.status);
    const d = await r.json();
    return Array.isArray(d.vector) ? d.vector : null;
  } catch (e) { return null; }
}
// ── Deepgram usage guard (server-side, survives restart) ──
const DG_USAGE_FILE = '/var/watchdog/deepgram_usage.json';
const DG_DAILY_CAP_S = 9000; /* 150 minutes per day — hard cap, falls back to free whisper.cpp */
function dgLoad() {
  try { return JSON.parse(require('fs').readFileSync(DG_USAGE_FILE, 'utf8')); } catch (e) { return { date: null, seconds: 0, calls: 0 }; }
}
function dgToday() {
  const n = new Date();
  return n.getUTCFullYear() + '-' + String(n.getUTCMonth() + 1).padStart(2, '0') + '-' + String(n.getUTCDate()).padStart(2, '0');
}
function dgUsage() {
  const u = dgLoad();
  if (u.date !== dgToday()) return { date: dgToday(), seconds: 0, calls: 0 };
  return u;
}
function dgAdd(seconds) {
  try {
    const u = dgUsage();
    u.seconds = Math.round((u.seconds || 0) + Math.max(0, Number(seconds) || 0));
    u.calls = (u.calls || 0) + 1;
    require('fs').mkdirSync('/var/watchdog', { recursive: true });
    require('fs').writeFileSync(DG_USAGE_FILE, JSON.stringify(u));
    return u;
  } catch (e) { console.log('dg usage write skipped:', e.message); return dgUsage(); }
}

const RAG_KINDS = new Set(['tenant_profile','review','product','offer','process','faq','competitor','regulation','employee','assignment','routine','playbook']);

// ── OR-tsquery fallback: plainto_tsquery uses AND semantics → 0 hits on sparse docs ──
const RAG_STOP = new Set(['the','and','for','with','from','your','you','use','using','which','what','when','that','this','how','are','any','can','will','would','about','tell','show','into','onto','via','per','please','exactly','exact','operation','works','needed','need']);

// ── RAG query (hybrid BM25 + HNSW) ──


// ── employee save ──
async function saveEmployee(params) {
  const slugIn = clean(params.slug || '', 60).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  const name = clean(params.name || '', 60);
  if (!name) throw new Error('name required');
  const slug = slugIn || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || ('bot-' + Date.now().toString(36));
  const role = clean(params.role || '', 80);
  const tagline = clean(params.tagline || '', 120);
  const desc = clean(params.description || '', 240);
  const kind = ['never', 'review', 'solo'].includes(String(params.kind)) ? String(params.kind) : 'review';
  const cls = ['sig', 'q', 'l', 'i', 'a', 'v', 'fav'].includes(String(params.cls)) ? String(params.cls) : 'sig';
  const skills = [];
  try { const s = JSON.parse(params.skills || '[]'); if (Array.isArray(s)) skills = s.slice(0, 12).map((x) => clean(x, 60)).filter(Boolean); } catch {}
  let avatar = String(params.avatar || '');
  if (avatar && !/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar)) avatar = '';
  if (avatar.length > 420000) avatar = '';
  const keep = String(params.avatar_keep || '') === '1' && !avatar;
  const voiceId = clean(params.voice_id || 'edge:hi-IN-SwaraNeural', 80);
  const voiceLang = ['hi', 'en'].includes(String(params.voice_lang)) ? String(params.voice_lang) : 'hi';
  const gender = ['male', 'female', 'neutral'].includes(String(params.gender)) ? String(params.gender) : 'neutral';
  /* eye JSON — { shape, hue } — tolerate string or object, keep it safe */
  let eyeJson = 'null';
  try {
    const e = (typeof params.eye === 'string' ? JSON.parse(params.eye || 'null') : params.eye) || null;
    if (e && typeof e === 'object') {
      const shape = ['tri','hex','square','circle','penta','drop','gem','nova','orbit','lotus','dode'].includes(String(e.shape)) ? String(e.shape) : null;
      const hue = String(e.hue || '').slice(0, 20);
      if (shape) eyeJson = `'${qq(JSON.stringify({ shape, hue: hue || 'violet' }))}'`;
    }
  } catch (e) { eyeJson = 'null'; }
  const sql = `insert into siddhi_employees (slug,name,role,kind,description,tagline,lane_cls,avatar,skills,voice_id,voice_lang,eye,gender)
               values ('${qq(slug)}','${qq(name)}','${qq(role)}','${qq(kind)}','${qq(desc)}','${qq(tagline)}','${qq(cls)}',
                 ${avatar ? `'${qq(avatar)}'` : 'null'},'${qq(JSON.stringify(skills))}'::jsonb,'${qq(voiceId)}','${qq(voiceLang)}',${eyeJson},'${qq(gender)}')
               on conflict (slug) do update set name=excluded.name, role=excluded.role, kind=excluded.kind,
                 description=excluded.description, tagline=excluded.tagline, lane_cls=excluded.lane_cls,
                 skills=excluded.skills${avatar ? ', avatar=excluded.avatar' : ', avatar=null'},
                 eye=excluded.eye, gender=excluded.gender, voice_id=excluded.voice_id, voice_lang=excluded.voice_lang, updated_at=now()
               returning slug`;
  const r = await q(sql);
  const s = String(r || slug).split('\n')[0].trim();
  return { ok: true, slug: s };
}

// ── employee delete ──
async function deleteEmployee(slug) {
  if (!slug) throw new Error('slug required');
  const r = await q(`update siddhi_employees set active=false, updated_at=now() where slug='${qq(slug)}' and builtin = false returning slug`);
  const s = String(r || '').split('\n').filter(Boolean);
  if (!s.length) throw new Error('built-ins cannot be removed');
  return { ok: true, slug: s[0] };
}

// ── assignments add ──
async function addAssignment(params) {
  const emp = clean(params.employee_slug || '', 80);
  const title = clean(params.title || '', 140);
  const detail = clean(params.detail || '', 500);
  const prio = ['low', 'normal', 'high'].includes(String(params.priority)) ? String(params.priority) : 'normal';
  if (!emp || !title) throw new Error('employee_slug + title required');
  const r = await q(`insert into siddhi_assignments (employee_slug,title,detail,priority)
    values ('${qq(emp)}','${qq(title)}','${qq(detail)}','${prio}') returning id`);
  return { ok: true, id: Number(String(r).split('\n')[0]) || null };
}

// ── assignment complete/drop ──
async function updateAssignment(id, status) {
  if (!id) throw new Error('id required');
  const r = await q(`update siddhi_assignments set status='${status}', completed_at=now() where id=${id} returning id`);
  const s = String(r || '').split('\n').filter(Boolean);
  if (!s.length) throw new Error('not found');
  return { ok: true, id: Number(s[0]) };
}

// ── assignment edit — open work only; finished records stay immutable ──
async function editAssignment(params) {
  const id = Number(params.id);
  if (!id) throw new Error('id required');
  const title = clean(params.title || '', 140);
  const detail = clean(params.detail || '', 500);
  const emp = clean(params.employee_slug || '', 80);
  const prio = ['low', 'normal', 'high'].includes(String(params.priority)) ? String(params.priority) : 'normal';
  if (!title) throw new Error('title required');
  const cur = String(await q(`select status from siddhi_assignments where id=${id}`) || '').split('\n').filter(Boolean)[0];
  if (!cur) throw new Error('not found');
  if (cur !== 'queued' && cur !== 'working') throw new Error('only open assignments can be edited');
  const sets = [`title='${qq(title)}'`, `detail='${qq(detail)}'`, `priority='${prio}'`];
  if (emp) sets.push(`employee_slug='${qq(emp)}'`);
  const r = await q(`update siddhi_assignments set ${sets.join(', ')} where id=${id} returning id`);
  const rows = String(r || '').split('\n').filter(Boolean);
  if (!rows.length) throw new Error('not found');
  return { ok: true, id: Number(rows[0]) };
}

/* ─────────── groups — WhatsApp-style group chat with Ashta-Siddhi employees ─────────── */
let ROSTER_CACHE = null, ROSTER_AT = 0;
async function roster() {
  if (ROSTER_CACHE && Date.now() - ROSTER_AT < 60000) return ROSTER_CACHE;
  try {
    const r = await q(`select slug, name, role, coalesce(description,''), coalesce(tagline,''), coalesce(skills::text,'[]') from siddhi_employees where active`);
    ROSTER_CACHE = rows(r).map((l) => { const p = l.split('|'); let sk = []; try { sk = JSON.parse(p[5] || '[]'); } catch {} return { slug: p[0], name: p[1], role: p[2], desc: p[3] || '', tagline: p[4] || '', skills: Array.isArray(sk) ? sk : [] }; });
    ROSTER_AT = Date.now();
  } catch { if (!ROSTER_CACHE) ROSTER_CACHE = []; }
  return ROSTER_CACHE;
}
const employeeBySlug = (slug) => (ROSTER_CACHE || []).find((e) => e.slug === slug) || null;
const groupBrainSeen = new Map();
const GROUP_MAX_REPLIES = Math.max(1, Number(process.env.GROUP_MAX_REPLIES) || 3);

async function ensureGroupsSchema() {
  try {
    await q(`create table if not exists siddhi_groups (
      id bigserial primary key,
      name text not null,
      members text[] not null default '{}',
      owner text default 'kalki',
      archived boolean default false,
      created_at timestamptz default now(),
      updated_at timestamptz default now())`);
    await q(`create table if not exists siddhi_group_messages (
      id bigserial primary key,
      group_id bigint not null references siddhi_groups(id) on delete cascade,
      sender_slug text not null,
      content text not null,
      meta jsonb,
      created_at timestamptz default now())`);
    await q(`create index if not exists siddhi_group_messages_grp_idx on siddhi_group_messages(group_id, id)`);
    await q(`create index if not exists siddhi_groups_archived_idx on siddhi_groups(archived, updated_at desc)`);
    const existing = await q(`select count(*) from siddhi_groups`);
    if (Number(String(existing || '0').trim()) === 0) {
      const core = ['kalki', 'laghima', 'garima', 'prapti', 'ishitva'];
      const validRows = await q(`select slug from siddhi_employees where active and slug in ('kalki','laghima','garima','prapti','ishitva')`);
      const members = rows(validRows).filter(Boolean);
      if (members.length) {
        const arr = `'{${members.join(',')}}'::text[]`;
        const r = await q(`insert into siddhi_groups (name, members) values ('SIDDHI HQ', ${arr}) returning id`);
        const id = Number(String(r).trim().split('\n').pop()) || 0;
        if (id) await insertGroupSystemMessage(q, id, 'kalki', 'SIDDHI HQ live. Employees here work: they run tools, check the fleet, draft follow-ups, and post digests — all inside this room. Tap an employee to talk to them directly, or write here and the best-fit member will act.', { system: true });
      }
    }
  } catch (e) { console.log('groups schema warn:', String(e.message).slice(0, 140)); }
}

async function insertGroupSystemMessage(q, groupId, sender, content, meta) {
  await q(`insert into siddhi_group_messages (group_id, sender_slug, content, meta) values (${groupId}, '${qq(sender)}', '${qq(String(content || '').slice(0, 1600))}', '${qq(JSON.stringify(meta || {}))}'::jsonb)`).catch(() => {});
}

/* detached: watch an agent run to completion, then post its result into the group as that employee */
async function postRunDigestToGroup(runId, groupId, persona) {
  let tries = 0;
  while (true) {
    tries++;
    if (tries === 61) {
      await insertGroupSystemMessage(q, groupId, persona, '(still working — agent is running; you\'ll see the final answer here shortly)', { ai: true, run_id: runId, pending: true }).catch(() => {});
    }
    try {
      const r = await q(`select status||chr(30)||coalesce(result,'') from siddhi_runs where run_id='${qq(runId)}'`);
      if (r) {
        const parts = String(r).split('\x1e');
        const status = parts[0];
        const result = parts[1] || '';
        if (status === 'done' || status === 'failed') {
          if (status === 'done' && result) {
            /* clear prior pending marker by posting the resolved content */
            await insertGroupSystemMessage(q, groupId, persona, String(result).slice(0, 1200), { ai: true, run_id: runId });
          } else if (status === 'failed') {
            await insertGroupSystemMessage(q, groupId, persona, '(run failed — see owner reports)', { ai: true, run_id: runId, failed: true });
          }
          return;
        }
      }
    } catch {}
    if (tries > 600) break; /* ~10 minutes of polling, then give up */
    await new Promise((res) => setTimeout(res, 1000));
  }
  await insertGroupSystemMessage(q, groupId, persona, '(run is taking longer than expected — check owner reports for run #' + runId + ')', { ai: true, run_id: runId, timeout: true }).catch(() => {});
}

async function groupsList(res) {
  await ensureGroupsSchema();
  try {
    const r = await q(`select g.id||chr(30)||g.name||chr(30)||array_to_string(g.members,',')||chr(30)||coalesce(g.owner,'')||chr(30)||coalesce(to_char(g.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'')||chr(30)||(select count(*) from siddhi_group_messages m where m.group_id=g.id)||chr(30)||coalesce((select content from siddhi_group_messages m where m.group_id=g.id order by m.id desc limit 1),'')||chr(30)||coalesce((select to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') from siddhi_group_messages m where m.group_id=g.id order by m.id desc limit 1),'') from siddhi_groups g where not g.archived order by g.updated_at desc limit 40`);
    const groups = rows(r).map((l) => {
      const p = l.split('\x1e');
      return { id: Number(p[0]), name: p[1], members: (p[2] || '').split(',').filter(Boolean), owner: p[3], at: p[4], message_count: Number(p[5]) || 0, last: (p[6] || '').slice(0, 160), last_at: p[7] || '' };
    });
    return json(res, 200, { ok: true, groups });
  } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), groups: [] }); }
}

async function groupMessages(res, url) {
  await ensureGroupsSchema();
  const qs = new URLSearchParams(String(url).split('?')[1] || '');
  const id = Number(qs.get('group_id')) || 0;
  if (!id) return json(res, 400, { error: 'group_id required' });
  try {
    const g = await q(`select g.id||chr(30)||g.name||chr(30)||array_to_string(g.members,',') from siddhi_groups g where id=${id} and not archived`);
    if (!g) return json(res, 404, { error: 'group not found' });
    const gp = String(g).split('\x1e');
    const r = await q(`select id||chr(30)||sender_slug||chr(30)||content||chr(30)||coalesce(to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'') from siddhi_group_messages where group_id=${id} order by id asc limit 140`);
    const messages = rows(r).map((l) => { const p = l.split('\x1e'); return { id: Number(p[0]), sender: p[1], content: p[2], at: p[3] || '' }; });
    return json(res, 200, { ok: true, group: { id: Number(gp[0]), name: gp[1], members: (gp[2] || '').split(',').filter(Boolean) }, messages });
  } catch (e) { return json(res, 500, { error: String(e.message).slice(0, 200) }); }
}

async function groupCreate(res, params) {
  await ensureGroupsSchema();
  const name = clean(params.name || '', 80);
  if (!name) return json(res, 400, { error: 'group name required' });
  const raw = Array.isArray(params.members) ? params.members : [];
  const slugs = raw.map((x) => clean(String(x).toLowerCase(), 60)).filter((x) => /^[a-z0-9-]{2,40}$/.test(x));
  if (!slugs.length) return json(res, 400, { error: 'at least one member required' });
  const ok = await q(`select slug from siddhi_employees where active and slug in (${slugs.map((x) => `'${x}'`).join(',')})`);
  const valid = rows(ok);
  if (!valid.length) return json(res, 400, { error: 'no active employees in members' });
  const arr = `'{${valid.join(',')}}'::text[]`;
  const r = await q(`insert into siddhi_groups (name, members) values ('${qq(name)}', ${arr}) returning id`);
  const id = Number(String(r).trim().split('\n').pop()) || 0;
  if (id) await insertGroupSystemMessage(q, id, 'kalki', `Group “${name}” created — members: ${valid.join(', ')}. Each one works from live tools and cites what those return; nothing is remembered between runs.`, { system: true });
  return json(res, 200, { ok: true, id });
}

async function groupUpdate(res, params, action) {
  await ensureGroupsSchema();
  const id = Number(params.id) || 0;
  if (!id) return json(res, 400, { error: 'id required' });
  if (action === 'rename') {
    const name = clean(params.name || '', 80);
    if (!name) return json(res, 400, { error: 'name required' });
    await q(`update siddhi_groups set name='${qq(name)}', updated_at=now() where id=${id}`);
    return json(res, 200, { ok: true });
  }
  if (action === 'member_add' || action === 'member_remove') {
    const slug = clean(String(params.slug || '').toLowerCase(), 60);
    if (!slug) return json(res, 400, { error: 'slug required' });
    const ok = await q(`select 1 from siddhi_employees where active and slug='${slug}'`);
    if (!ok) return json(res, 400, { error: 'employee not active' });
    const op = action === 'member_add' ? `array_append(members, '${slug}')` : `array_remove(members, '${slug}')`;
    await q(`update siddhi_groups set members = ${op}, updated_at=now() where id=${id}`);
    await insertGroupSystemMessage(q, id, 'kalki', action === 'member_add' ? `Added ${slug} to the group.` : `Removed ${slug} from the group.`, { system: true });
    return json(res, 200, { ok: true });
  }
  if (action === 'delete') {
    await q(`update siddhi_groups set archived=true, updated_at=now() where id=${id}`);
    return json(res, 200, { ok: true, archived: true });
  }
  return json(res, 400, { error: 'unknown action' });
}

/* intent → best-fit employees for a group message — self-aware routing.
   Matches the task against each ACTIVE employee's slug, name, role, tagline,
   description and skill tags instead of hardcoding fixed hires, so user-created
   agents are routed the same way as permanent ones. */
const STOP = new Set(['the','a','an','of','to','and','or','for','in','on','is','it','me','my','all','get','list','help','need','want']);
function tokens(s){ return String(s||'').toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>2 && !STOP.has(w)); }
async function routeGroupMembers(content) {
  const t = String(content || '').toLowerCase();
  const all = await roster();
  const scores = {};
  for (const e of all) {
    const text = [e.slug, e.name, e.role, e.tagline, e.desc].concat(Array.isArray(e.skills) ? e.skills : []).join(' ').toLowerCase();
    const toks = new Set(tokens(text));
    let s = 0;
    for (const w of tokens(t)) if (toks.has(w)) s += 1;
    if (s > 0) scores[e.slug] = s;
  }
  const ranked = Object.keys(scores).sort((a, b) => scores[b] - scores[a]);
  return ranked;
}
const ACTION_HINT = /\b(fix|build|create|make|prepare|draft|deploy|schedule|send|run|scan|audit|check|set ?up|find|list|update|delete|restart|start|stop|improve|launch|publish)\b/i;

async function groupSend(res, params) {
  await ensureGroupsSchema();
  const id = Number(params.id) || 0;
  const content = clean(params.content || '', 4000);
  if (!id || !content) return json(res, 400, { error: 'id + content required' });
  const g = await q(`select name||chr(30)||array_to_string(members,',') from siddhi_groups where id=${id} and not archived`);
  if (!g) return json(res, 404, { error: 'group not found' });
  const [gname, gmembersLine] = String(g).split('\x1e');
  const members = (gmembersLine || '').split(',').filter(Boolean);
  const sender = clean(String(params.sender_slug || 'owner'), 40) || 'owner';
  await insertGroupSystemMessage(q, id, sender, content, { user: true });
  const nowMs = Date.now();
  const last = groupBrainSeen.get(id) || 0;
  if ((nowMs - last) < 30000) return json(res, 200, { ok: true, id, members, replies_scheduled: 0, note: 'cooling down — next batch in 30s' });
  groupBrainSeen.set(id, nowMs);

  /* explicit named-address wins: "kannan: write X" → kannan alone, agent lane */
  let namedReplier = null, namedLane = 'team';
  const allEmps = await roster();
  const slugSet = Array.from(new Set(['kalki'].concat(allEmps.map(e => e.slug))));
  const slugPattern = slugSet.map((s) => s.replace(/[^a-z0-9-]/g, '')).sort((a,b) => b.length - a.length).join('|');
  const namedMatch = String(content || '').match(new RegExp('\\b(' + slugPattern + ')\\s*[:,]\\s*(.+)', 'i'));
  if (namedMatch && members.includes(namedMatch[1].toLowerCase())) {
    namedReplier = namedMatch[1].toLowerCase();
    namedLane = 'agent'; /* owners addressed by name — they get the full tool loop */
  }

  /* intent-routed delegation — best-fit employees, not "always the first two" */
  const routed = namedReplier ? [namedReplier] : (await routeGroupMembers(content)).filter((s) => members.includes(s));
  const repliers = (routed.length ? routed : members.slice(0, 2)).slice(0, 3);
  /* also dispatch lanes: named work → agent lane (tools), brief talk → team lane */
  const replierLanes = namedLane === 'agent' && namedReplier ? { [namedReplier]: 'agent' } : {};

  /* actionable brief → stage real assignments (assigned, tracked, reviewable) */
  let assigned = [];
  if (ACTION_HINT.test(content) && members.length) {
    try {
      const primaries = repliers.length ? repliers : members.slice(0, 2);
      for (const persona of primaries.slice(0, 2)) {
        const title = String(content).replace(/\s+/g, ' ').trim().slice(0, 140);
        const detail = ('Assigned from group "' + String(gname).slice(0, 60) + '" by owner command: ' + title).slice(0, 500);
        const r = await q(`insert into siddhi_assignments (employee_slug,title,detail,priority) values ('${qq(persona)}','${qq(title)}','${qq(detail)}','normal') returning id`);
        const aid = Number(String(r).trim().split('\n')[0]) || 0;
        if (aid) {
          assigned.push({ persona, id: aid });
        }
      }
      if (assigned.length) {
        const who = assigned.map((a) => `${a.persona} → task #${a.id}`).join(' · ');
        await insertGroupSystemMessage(q, id, 'kalki', `Assigned. ${who}. Track them in Tasks; every one stays reviewable before anything goes out.`, { system: true, assignments: assigned });
      }
    } catch (e) { console.log('assignment stage warn:', String(e.message).slice(0, 150)); }
  }

  const scheduled = [];
  /* recent group messages — every employee sees the thread before speaking */
  let recentBlock = '';
  try {
    const r = await q(`select sender_slug||chr(30)||content from siddhi_group_messages where group_id=${id} order by id desc limit 14`);
    recentBlock = rows(r).reverse().map((l) => { const p = l.split('\x1e'); return (p[0] || '?') + ': ' + String(p.slice(1).join(' ')).slice(0, 180); }).join('\n');
  } catch {}

  /* agents speak IN SEQUENCE, each seeing the prior replies — real hand-offs, not parallel noise */
  const RUN_TIMEOUT_MS = 90000;
  const waitForRun = async (runId) => {
    const deadline = Date.now() + RUN_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const r = await q(`select status||chr(30)||coalesce(result,'') from siddhi_runs where run_id='${qq(runId)}'`);
      const s = String(r || '').split('\x1e');
      if (s[0] === 'done' || s[0] === 'failed') return { status: s[0], result: s[1] || '' };
      await new Promise((res) => setTimeout(res, 700));
    }
    return { status: 'timeout', result: '' };
  };

  let priorBlock = '';
  (async () => {
    for (const persona of repliers) {
      const emp = employeeBySlug(persona) || {};
      const skillsLine = Array.isArray(emp.skills) && emp.skills.length ? ' skills: ' + emp.skills.slice(0, 6).join(', ') : '';
      const empLane = (replierLanes && replierLanes[persona]) || 'team';
      const goal = empLane === 'agent'
        ? `You are ${emp.name || persona} (${emp.role || 'specialist'}${skillsLine}), operating INSIDE the SIDDHI HQ group.\nTHREAD SO FAR (everyone sees this):\n${(recentBlock ? recentBlock + '\n' : '') + (priorBlock ? priorBlock + '\n' : '')}Latest owner message: "${String(content).slice(0, 1200)}".\nREAD EVERYTHING ABOVE before you act. Use your TOOLS — desktop_exec, write_file, desk_open, desk_type, desk_key, assign_task, fleet_pulse — to ACTUALLY DO THIS. Do not reply "I'll look into it" or describe what you WOULD do — DO IT, capture the artifact, report back with the exact artifact (file path, URL, content headlines, or what specifically blocks). Be concrete. Never invent results — if a tool fails, say what failed and what you need.`
        : `You are ${emp.name || persona} (${emp.role || 'specialist'}${skillsLine}), in the SIDDHI HQ group chat.\nTHREAD SO FAR:\n${(recentBlock ? recentBlock + '\n' : '') + (priorBlock ? priorBlock + '\n' : '')}Latest owner message: "${String(content).slice(0, 700)}".\nREAD EVERYTHING ABOVE before you reply. If someone else already answered, do not repeat — build on it, challenge it, or take the next step. Reply in 2-3 short, high-density lines, no markdown fluff. Be concrete. If you must act, say what you're doing; never invent results.`;
      try {
        const ENGINE = process.env.ENGINE_URL || 'http://127.0.0.1:3100';
        const r = await fetch(ENGINE + '/api/agent/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(process.env.HOOK_TOKEN ? { 'x-siddhi-internal': process.env.HOOK_TOKEN } : {}) },
          body: JSON.stringify({ goal, persona, lane: (replierLanes && replierLanes[persona]) || 'team', conversation_id: 'group-' + id })
        });
        const d = await r.json().catch(() => ({}));
        const runId = d && d.run_id;
        if (runId) {
          const done = await waitForRun(runId);
          const reply = String(done.result || '').slice(0, 1400);
          if (reply) {
            await insertGroupSystemMessage(q, id, persona, reply, { ai: true, run_id: runId });
            priorBlock = (priorBlock || '') + ((priorBlock ? '\n' : '') + (emp.name || persona) + ': ' + reply.replace(/\s+/g, ' ').slice(0, 800));
          }
        }
      } catch (e) { console.log('group dispatch warn:', String(e.message).slice(0, 140)); }
    }
  })().catch(() => {});

  return json(res, 200, { ok: true, id, members, replies_scheduled: repliers.length, repliers, routed, assigned, mode: 'sequential' });
}

// ── offer card SVG ──
function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function offerCardSvg(params) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" width="1080" height="1080" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#06070d"/>
      <stop offset="0.55" stop-color="#14102b"/>
      <stop offset="1" stop-color="#06070d"/>
    </linearGradient>
    <radialGradient id="orb" cx="0.5" cy="0.36" r="0.65">
      <stop offset="0" stop-color="#c4b5fd" stop-opacity="0.85"/>
      <stop offset="0.35" stop-color="#8b5cf6" stop-opacity="0.55"/>
      <stop offset="0.75" stop-color="#8b5cf6" stop-opacity="0.12"/>
      <stop offset="1" stop-color="#8b5cf6" stop-opacity="0"/>
    </radialGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="20"/></filter>
  </defs>
  <rect width="1080" height="1080" fill="url(#g)"/>
  <circle cx="540" cy="380" r="420" fill="url(#orb)" filter="url(#blur)" opacity="0.85"/>
  <text x="540" y="180" text-anchor="middle" fill="#eef2ff" font-family="Inter, system-ui, sans-serif" font-weight="800" font-size="56" letter-spacing="14">${escapeXml(params.brand || 'SIDDHI')}</text>
  <text x="540" y="250" text-anchor="middle" fill="#facc15" font-family="Inter, system-ui, sans-serif" font-weight="800" font-size="22" letter-spacing="8">${escapeXml((params.disc || 'FOUNDING PILOT').toUpperCase())}</text>
  <text x="540" y="440" text-anchor="middle" fill="#ffffff" font-family="Inter, system-ui, sans-serif" font-weight="900" font-size="78" letter-spacing="-1">${escapeXml(params.headline || '')}</text>
  <text x="540" y="525" text-anchor="middle" fill="#c4b5fd" font-family="Inter, system-ui, sans-serif" font-weight="500" font-size="36">${escapeXml(params.subline || '')}</text>
  <rect x="440" y="620" width="200" height="4" fill="#facc15"/>
  <text x="540" y="735" text-anchor="middle" fill="#facc15" font-family="Inter, system-ui, sans-serif" font-weight="900" font-size="96" letter-spacing="-2">${escapeXml(params.price || '₹999')}</text>
  <text x="540" y="820" text-anchor="middle" fill="#9aa3c7" font-family="Inter, system-ui, sans-serif" font-weight="500" font-size="20" letter-spacing="1">${escapeXml(params.tagline || 'KALKI INTELLIGENCE · Indore')}</text>
  <text x="540" y="960" text-anchor="middle" fill="#eef2ff" font-family="Inter, system-ui, sans-serif" font-weight="800" font-size="26" letter-spacing="10">SIDDHI</text>
  </svg>`;
}

// ── Brain (local rules fallback — the agentic loop in createAgent is the real brain) ──
async function brainChat(message, persona) {
  const t = message.toLowerCase();
  let reply;
  if (/score|audit|seo|maps/.test(t)) reply = 'Searching your fleet live — I will report from tools, not memory.';
  else if (/review|star|reply/.test(t)) reply = 'Reading your review queue live — I will report from tools, not memory.';
  else if (/diwali|festival|card/.test(t)) reply = 'Looking at your creative pack — I will report from tools, not memory.';
  else if (/upi|payment|invoice/.test(t)) reply = 'Checking your pipeline and invoices — I will report from tools, not memory.';
  else if (/inbox|price|offer/.test(t)) reply = 'Scanning your inbox and offers — I will report from tools, not memory.';
  else reply = `KALKI heard "${message}". Try: score my business, reply my reviews, festival pack, UPI QR, or inbox zero.`;
  return { reply, provider: 'local-rules' };
}

// ── TTL response cache (hot read paths; heavy/cheap wins) ──
const ttlCache = new Map();
const ttlGet = (key, ttlMs) => {
  const e = ttlCache.get(key);
  if (e && e.at > Date.now() - ttlMs) return e.body;
  if (e) ttlCache.delete(key);
  return null;
};
const ttlPut = (key, body) => {
  ttlCache.set(key, { body, at: Date.now() });
  if (ttlCache.size > 300) { const k = ttlCache.keys().next().value; ttlCache.delete(k); }
  return body;
};
const ttlDelete = (key) => ttlCache.delete(key);

// ── Tap Law for the Glassbox: writes allowed ONLY to agent scratch (/root/site, /root/app, /tmp) ──
const SCRATCH_DIRS = /^(\/root\/site|\/root\/app|\/tmp\/)/;
const DESTRUCTIVE = /\b(rm|rmdir|mkfs|dd|shutdown|reboot|halt|poweroff|kill|pkill|killall|truncate|drop|dropdb|delete|update|insert|alter|grant|revoke|mv|cp|tee)\b/;
const REDIRECT_RE = /(?:^|[\s;&|(])>{1,2}\s*(?:&\d+|"[^"]*"|'[^']*'|[^\s&|]+)/gm;
function scratchCmdOk(cmd) {
  const c = String(cmd || '');
  if (DESTRUCTIVE.test(c)) return false;
  const m = c.match(REDIRECT_RE);
  if (!m) return true;
  for (const tok of m) {
    const target = tok.trimStart().replace(/^\d?>+\s*/, '').replace(/^["']|["']$/g, '');
    if (/^&(\d)+$/.test(target)) continue;  // fd dup (2>&1) — bound by the earlier redirect
    if (!SCRATCH_DIRS.test(target)) return false;
  }
  return true;
}

// ── self-heal tick: HTTP-level + gateway checks, 3 strikes → REQUESTS (host watchdog acts) ──
const redisCache = require('./lib/redis-cache.cjs');
const zernio = require('./lib/zernio');
const composio = require('./lib/composio');
const google = require('./lib/google');
const connect = require('./lib/connect');
const sheets = require('./lib/sheets');
const selfHeal = require('./lib/self-heal.cjs').createSelfHeal({
  q,
  port: PORT,
  omniUrl: process.env.OMNI_URL || 'http://siddhi-omniroute:20128',
  n8nUrl: N8N_URL,
  steelUrl: STEEL_URL,
  zernio,
  composio,
  redis: redisCache,
  llm: require('./lib/llm')
});
async function selfHealTick() {
  return await selfHeal.runTick();
}

// ── agentic run engine + real LLM brain (lib/agent.js) ──
const { createAgent } = require('./lib/agent');
/* Post Studio: today's data → brief → per-platform copy → still → reel. Generates assets only;
   it cannot send, so the publish gate and the Tap Law stay exactly where they were. */
const studio = require('./lib/studio')({ q, qq, json, llm: require('./lib/llm'), compose: require('./lib/compose') });
/* One live numbers layer: a single aggregate trip over the owner's own tables plus the connector
   snapshot, cached in-process so the dashboard cards and the chat fast lane never re-query the stack. */
const analytics = require('./lib/analytics')({ q, json, connect });
/* The WhatsApp organ now runs on the official Meta line through Zernio: every read is the gateway's own
   answer, every send carries an Idempotency-Key, and an outbound file is held in PG and handed to WhatsApp
   as a signed, 15-minute URL. WAHA is no longer reachable from any route in this app. */
const wachat = require('./lib/wachat').init({ q, qq, qStdin });
/* The same Meta line's management surface: profile, limits, pricing, and the template lifecycle. */
const wabiz = require('./lib/wabiz');
/* Every documented gateway operation, as data: the UI renders forms from this registry and the runner
   executes from it, so there is no path through which a caller can name an address of their own. */
const ptools = require('./lib/ptools');
/* Provider push events. The receiver is signature-authenticated, deduplicates on the delivery id, and
   acts on what arrives — inbound media is copied while Meta still holds it, and the chat organ is nudged
   the second a message lands instead of on the next poll. */
const hooks = require('./lib/hooks').init({ q, qStdin, qq, zernio, wachat });
void q(`create table if not exists siddhi_provider_tool_runs(
  id bigserial primary key, at timestamptz default now(), tool text, method text, path text, kind text,
  actor text, ok boolean, status integer, error text, args text)`).catch(() => {});
void q(`create index if not exists provider_tool_runs_at_idx on siddhi_provider_tool_runs(at desc)`).catch(() => {});
setInterval(() => { wachat.uploadSweep(); }, 10 * 60 * 1000).unref();
/* Auto-reply lives here now, so it survives lead-engine being down. With autosend off — the default — an
   inbound message becomes a draft in Approvals; the Tap Law means nothing reaches a customer by itself. */
async function waDraft(thread, last) {
  const text = String((last && last.body) || '').trim().slice(0, 1200);
  if (!text) return null;
  const sys = 'You draft WhatsApp replies for Kalki Intelligence (Nikhil Singh). Tone: short, casual Hinglish, max 2 sentences, no emojis unless the customer used them, never invent prices or timelines, never promise a call time. Output only the message text.';
  const r = await require('./lib/llm').chat([{ role: 'system', content: sys }, { role: 'user', content: 'Customer (' + (thread.name || 'unknown') + ') wrote: ' + text + '\nWrite the reply.' }],
    { model: process.env.OMNI_STEP_MODEL || 'sidhi-pool', max_tokens: 260, timeout: 25000, temperature: 0.4 });
  const reply = String((r && (r.content || r.text)) || '').trim().slice(0, 1000);
  if (!reply) return null;
  const body = JSON.stringify({ chat_id: thread.id, text: reply, via: 'autopilot_draft' });
  const note = 'WhatsApp reply for ' + String(thread.name || thread.phone || thread.id).slice(0, 40) + ' · auto-drafted from: "' + text.slice(0, 90) + '" · sends only after your tap';
  const out = await q(`insert into siddhi_staged_ops (method, path, body, action, note, persona, goal, status, created_by) values ('POST', '/api/whatsapp/send', '${qq(body)}'::jsonb, 'whatsapp-autoreply', '${qq(note)}', 'kalki', 'auto-reply draft', 'staged', 'system') returning id`);
  return Number(String(out).trim().split('\n')[0]) || null;
}
setInterval(() => { wachat.syncTick({ draft: waDraft }).catch(() => {}); }, 90 * 1000).unref();
/* The sheet importer writes to the owner's own CRM tables and needs nothing else from the request:
   no session, no credentials, no outbound capability. */
/* the importer finishes outside any request, so it needs the analytics snapshot nudge handed to it rather
   than requiring the module (analytics is a factory bound to this server's psql helper). */
const SHEET_CTX = { q, qq, qStdin, refreshAnalytics: () => analytics.refresh() };
const importer = require('./lib/importer');
const bulkfile = require('./lib/bulkfile');
const campaigns = require('./lib/campaigns');
const agent = createAgent({ q, qq, json, clean, addAssignment, brainChat, analytics, whatsapp: wachat, wabiz, campaigns, importer, bulkfile, crmCtx: SHEET_CTX,
  /* getStudio is a getter, not the object: the agent is built before the studio closure in this file, so
     reading it lazily is what lets chat tools queue renders without a startup order dependency. */
  getStudio: () => studio, internalHeaders: () => ({ 'x-siddhi-internal': HOOK_TOKEN }), operationToken: op => ownerAuth.issueOperation(op) });

/* A tapped approval and the request it authorises are one decision. executeStaged replays a staged op
   against this process over loopback with a single-use operation capability, and owner-auth marks that
   identity authType 'operation' / canApprove false (so a replayed route can never approve other ops).
   Outbound gates must still recognise it as the owner's tap: without this, a campaign the owner just
   approved would 403 on its own approval and the staged item would be written off as failed.
   '/api/owner', '/api/staged' and '/api/rag' are already refused operation capabilities, so this
   cannot widen what a replay may reach — it only stops the tap from being lost on the way through. */
function ownerTapped(req) {
  const id = (req && req.ownerIdentity) || {};
  return id.canApprove === true || (id.authType === 'operation' && Number(id.stagedId) > 0);
}
const workflowRunner = require('./lib/workflow-runner.cjs').createWorkflowRunner({
  q, qq, catalog: require('./lib/workflows.json'), prepareAgent: () => agent.prepareWorkflow(),
  enqueue: job => agent.enqueuePrepared(job), connections: () => connect.catalog(q)
});
function workflowError(res, error) {
  return json(res, error && error.workflowSafe ? error.status : 503, {
    ok: false, code: error && error.workflowSafe ? error.code : 'WORKFLOW_UNAVAILABLE',
    error: error && error.workflowSafe ? error.message : 'Workflow service is unavailable.'
  });
}

// ── handle GET ──
async function handleGet(url, req, res) {
  const u = url.split('?')[0];
  if (u === '/api/workflows/catalog') {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'Workflow definitions require GET.' });
    return json(res, 200, { ok: true, catalog: require('./lib/workflows.json') });
  }
  if (u === '/api/workflows/run') {
    try {
      const query = new URLSearchParams(url.split('?')[1] || '');
      if (Array.from(query.keys()).some(key => !['run_id', 'request_key'].includes(key)) || query.getAll('run_id').length > 1 || query.getAll('request_key').length > 1) return json(res, 400, { ok: false, error: 'Supply one workflow lookup identifier.' });
      return json(res, 200, await workflowRunner.get(query.get('run_id'), query.get('request_key')));
    } catch (error) { return workflowError(res, error); }
  }
  if (u === '/api/owner/preferences') {
    try {
      await ownerPrefsEnsureSchema();
      return json(res, 200, { ok: true, preferences: await ownerPrefsRead() });
    } catch { return json(res, 503, { error: 'Preferences storage unavailable' }); }
  }
  if (u.startsWith('/api/rag/')) return json(res, 410, { error: 'RAG removed', gone: true });
  if (u === '/health' || u === '/api/health') return json(res, 200, { ok: true, ts: new Date().toISOString(), uptime_s: Math.floor((Date.now() - started) / 1000), version: VERSION });
  if (u === '/ready' || u === '/api/ready') return q('select 1').then(() => json(res, 200, { ready: true })).catch(() => json(res, 503, { ready: false }));
  if (u === '/api/employees') {
    const cached = ttlGet('employees', 7000);
    if (cached) return json(res, 200, cached);
    return q("select slug, name, role, kind, description, tagline, lane_cls, skills::text, coalesce(avatar,''), builtin::text, voice_id, voice_lang, coalesce(eye::text,''), coalesce(gender,'neutral') from siddhi_employees where active order by builtin desc, id")
      .then((rows) => json(res, 200, ttlPut('employees', { employees: parseEmps(rows), version: VERSION })))
      .catch(() => json(res, 200, { employees: [], version: VERSION }));
  }
  if (u === '/api/groups') return groupsList(res);
  if (u === '/api/groups/messages') return groupMessages(res, url);

  if (u === '/api/assignments') {
    const qs = new URLSearchParams(url.split('?')[1] || '');
    const emp = clean(qs.get('employee') || '', 80);
    if (!emp) return json(res, 400, { error: 'employee required' });
    const open = q(`select id, title, detail, priority, coalesce(due_at::text,''), status from siddhi_assignments where employee_slug='${qq(emp)}' and status in ('queued','working') order by case priority when 'high' then 0 when 'normal' then 1 else 2 end, created_at desc limit 40`);
    const done = q(`select count(*) from siddhi_assignments where employee_slug='${qq(emp)}' and status='done'`);
    return Promise.all([open, done]).then(([rows, dc]) => json(res, 200, {
      assignments: (rows || '').split('\n').filter(Boolean).map((l) => { const p = l.split('|'); return { id: Number(p[0]), title: p[1], detail: p[2] || '', priority: p[3] || 'normal', due: p[4] || '', status: p[5] || 'queued' }; }),
      done_count: Number(dc) || 0
    })).catch(() => json(res, 500, { error: 'storage unavailable' }));
  }
  if (u === '/api/assignments/all') {
    const state = new URLSearchParams(url.split('?')[1] || '').get('state') || 'open';
    if (!['open', 'done', 'all'].includes(state)) return json(res, 400, { error: 'state must be open, done or all' });
    const where = state === 'open' ? "where a.status in ('queued','working')" : state === 'done' ? "where a.status='done'" : '';
    const open = q(`select a.id||chr(30)||a.employee_slug||chr(30)||coalesce(a.title,'')||chr(30)||coalesce(a.detail,'')||chr(30)||coalesce(a.priority,'normal')||chr(30)||coalesce(a.status,'queued')||chr(30)||coalesce(to_char(a.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'') from siddhi_assignments a ${where} order by case a.priority when 'high' then 0 when 'normal' then 1 else 2 end, a.created_at desc limit 80`);
    const done = q(`select count(*) from siddhi_assignments where status='done'`);
    const all = q(`select count(*) from siddhi_assignments`);
    return Promise.all([open, done, all]).then(([rows, dc, ac]) => json(res, 200, {
      assignments: (rows || '').split('\n').filter(Boolean).map((l) => { const p = l.split('\x1e'); return { id: Number(p[0]), employee: p[1] || '', title: p[2] || '', detail: p[3] || '', priority: p[4] || 'normal', status: p[5] || 'queued', at: p[6] || '' }; }),
      done_count: Number(dc) || 0,
      total: Number(ac) || 0
    })).catch(() => json(res, 500, { error: 'storage unavailable' }));
  }
  if (u === '/api/offers') {
    return q("select slug, brand, headline, discount, price, subline, tagline from siddhi_approved_offers where active order by id")
      .then((rows) => json(res, 200, { offers: (rows || '').split('\n').filter(Boolean).map((l) => { const p = l.split('|'); return { slug: p[0], brand: p[1], headline: p[2], discount: p[3], price: p[4], subline: p[5], tagline: p[6] }; }), version: VERSION }))
      .catch(() => json(res, 200, { offers: [], version: VERSION }));
  }
  if (u === '/api/crm/overview') {
    return q("select (select count(*) from siddhi_crm_companies) || '|' || (select count(*) from siddhi_crm_contacts) || '|' || (select count(*) from siddhi_crm_deals) || '|' || (select count(*) from siddhi_crm_deals where stage='won') || '|' || coalesce((select sum(amount_inr) from siddhi_crm_deals where stage='won'),'0')")
      .then((r) => { const p = String(r || '0|0|0|0|0').split('|'); json(res, 200, { ok: true, companies: +p[0]||0, contacts: +p[1]||0, deals: +p[2]||0, won: +p[3]||0, won_inr: +p[4]||0 }); })
      /* A failed read must never arrive as a zero: the CRM would report a dead business. */
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 160) }));
  }
  if (u === '/api/crm/contacts') {
    /* Sheet-imported leads carry source/stage/value/meta so the importer feeds the screens that already
       exist instead of a side table. meta travels base64 because this parser splits on chr(31) and a
       custom column can hold any text. If the sheet columns are somehow absent, the original five-field
       read still runs: the Leads screen can be partial, it can never blank out. */
    /* Rows travel newline-delimited with chr(31) between fields, so one stored line break, tab or
       separator inside a lead's name, title or address splits that lead into fragments on every read —
       which is how the Leads list turned into thousands of "Unnamed contact" rows once before. The
       importer scrubs on write; this scrubs on read, so no other writer can put the list back in pieces. */
    const flatSql = (e) => `replace(replace(replace(replace(${e}, chr(10), ' '), chr(13), ' '), chr(9), ' '), chr(31), ' ')`;
    const SHEET_SQL = `select c.id||chr(31)||${flatSql("coalesce(m.name,'')")}||chr(31)||${flatSql("c.name")}||chr(31)||${flatSql("coalesce(c.phone,'')")}||chr(31)||${flatSql("coalesce(c.email,'')")}||chr(31)||${flatSql("coalesce(c.role_title,'')")}||chr(31)||${flatSql("coalesce(c.source,'')")}||chr(31)||${flatSql("coalesce(c.stage,'')")}||chr(31)||${flatSql("coalesce(c.location,'')")}||chr(31)||coalesce(c.value_inr::text,'')||chr(31)||coalesce(replace(encode(convert_to(c.meta::text,'utf8'),'base64'),chr(10),''),'')||chr(31)||coalesce(floor(extract(epoch from c.updated_at))::text,'') from siddhi_crm_contacts c left join siddhi_crm_companies m on m.id = c.company_id order by c.updated_at desc nulls last, c.id desc limit 200`;
    const PLAIN_SQL = `select c.id||chr(31)||${flatSql("coalesce(m.name,'')")}||chr(31)||${flatSql("c.name")}||chr(31)||${flatSql("coalesce(c.phone,'')")}||chr(31)||${flatSql("coalesce(c.email,'')")}||chr(31)||${flatSql("coalesce(c.role_title,'')")} from siddhi_crm_contacts c left join siddhi_crm_companies m on m.id = c.company_id order by c.id desc limit 50`;
    const parseContacts = (raw, full) => String(raw || '').split('\n').filter(Boolean).map((l) => {
      const p = l.split('\x1f');
      const c = { id: +p[0], company: p[1] || '(no company)', name: p[2], phone: p[3] || '', email: p[4] || '', role_title: p[5] || '' };
      if (!full) return c;
      c.source = p[6] || '';
      c.stage = p[7] || '';
      c.location = p[8] || '';
      c.value_inr = p[9] ? Number(p[9]) : null;
      c.updated_at = p[11] ? new Date(Number(p[11]) * 1000).toISOString() : null;
      c.meta = {};
      /* one unreadable meta blob must not cost the whole list */
      try { c.meta = JSON.parse(Buffer.from(p[10] || '{}', 'base64').toString('utf8')) || {}; } catch (e) { c.meta = {}; }
      return c;
    });
    return sheets.ensureSchema(SHEET_CTX).then(() => q(SHEET_SQL))
      .then((rows) => json(res, 200, { ok: true, contacts: parseContacts(rows, true) }))
      .catch(() => q(PLAIN_SQL)
        .then((rows) => json(res, 200, { ok: true, contacts: parseContacts(rows, false), partial: true }))
        .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 160), contacts: [] })));
  }
  if (u === '/api/crm/deals') {
    /* was `on m.id = c.company_id` — no alias `c` exists in this query, so the read threw on every
       call and the app showed an empty pipeline that looked like "no deals". */
    return q("select d.id, coalesce(m.name,'(no company)'), d.title, d.amount_inr::text, d.stage from siddhi_crm_deals d left join siddhi_crm_companies m on m.id = d.company_id order by d.id desc limit 50")
      .then((rows) => json(res, 200, { ok: true, deals: (rows || '').split('\n').filter(Boolean).map((l) => { const p = l.split('|'); return { id: +p[0], company: p[1], title: p[2], amount_inr: +p[3]||0, stage: p[4] }; }) }))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 160), deals: [] }));
  }
  if (u === '/api/crm/sheets/state') {
    /* Honest connector state for the import dialog: is Composio switched on here, is Google Sheets
       actually ACTIVE, and which read-only actions survived verification. No fake "connected". */
    return Promise.all([
      sheets.accountState(),
      sheets.resolveActions().catch((e) => ({ resolve_error: String(e && e.message || e).slice(0, 140) }))
    ])
      .then((pair) => {
        const actions = pair[1] || {};
        return json(res, 200, {
          ok: true,
          connector: pair[0],
          can: { pick: !!actions.files, tabs: !!actions.tabs, read: !!actions.values },
          actions: ['files', 'tabs', 'values'].filter((k) => actions[k] && actions[k].slug)
            .map((k) => ({ kind: k, slug: actions[k].slug, params: actions[k].params || [] })),
          resolve_error: actions.resolve_error || null
        });
      })
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 200) }));
  }
  if (u === '/api/crm/sheets/files') {
    /* the picker: spreadsheets this connection can really open, newest first */
    const query = new URLSearchParams(url.split('?')[1] || '');
    if (Array.from(query.keys()).some((key) => !['query'].includes(key))) return json(res, 400, { ok: false, error: 'Only a query parameter is accepted here.' });
    const term = String(query.get('query') || '').slice(0, 120);
    return sheets.listSpreadsheets(term)
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 220) }));
  }
  if (u === '/api/crm/sheets/tabs') {
    const query = new URLSearchParams(url.split('?')[1] || '');
    if (Array.from(query.keys()).some((key) => !['url'].includes(key))) return json(res, 400, { ok: false, error: 'A url parameter is required.' });
    const link = String(query.get('url') || '').slice(0, 400);
    if (!sheets.spreadsheetId(link)) return json(res, 200, { ok: false, error: 'Pick a spreadsheet from the list, or paste the full sheet link.' });
    return sheets.listTabs(link)
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 220) }));
  }
  if (u === '/api/crm/sheets/count') {
    /* Size of named tabs, cells never leaving the server: this is what makes the picker show counts
       instead of asking the Owner to guess which tab holds the leads. One BATCH_GET carries up to
       twenty tab ranges, so a 27-tab workbook costs two reads rather than 27 — Google meters this
       connector's reads per minute, and the old per-tab loop spent the whole budget before an import
       could start. */
    const query = new URLSearchParams(url.split('?')[1] || '');
    if (Array.from(query.keys()).some((key) => !['url', 'tab', 'tabs', 'depth'].includes(key))) return json(res, 400, { ok: false, error: 'A url and tab or tabs parameter are accepted here.' });
    const link = String(query.get('url') || '').slice(0, 400);
    const single = String(query.get('tab') || '').slice(0, 120);
    const many = String(query.get('tabs') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 60);
    const names = many.length ? many : (single ? [single] : []);
    if (!sheets.spreadsheetId(link)) return json(res, 200, { ok: false, error: 'Pick a spreadsheet from the list, or paste the full sheet link.' });
    if (!names.length) return json(res, 200, { ok: false, error: 'Name the tab or tabs to count.' });
    return importer.countTabs(SHEET_CTX, link, names, query.get('depth'))
      .then((r) => {
        if (!r.ok) return json(res, 200, r);
        const first = r.counts[0] || {};
        return json(res, 200, Object.assign({ tab: single || first.tab || '', rows: Number(first.rows) || 0, atLeast: first.at_least === true, columns: null }, r));
      })
      .catch((e) => json(res, 200, { ok: false, tab: single || '', error: String(e && e.message || e).slice(0, 260) }));
  }
  if (u === '/api/crm/sheets/job') {
    const query = new URLSearchParams(url.split('?')[1] || '');
    if (Array.from(query.keys()).some((key) => !['id'].includes(key))) return json(res, 400, { ok: false, error: 'An id parameter is required.' });
    return importer.jobStatus(SHEET_CTX, query.get('id'))
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
  }
  if (u === '/api/crm/sheets/jobs') {
    const query = new URLSearchParams(url.split('?')[1] || '');
    if (Array.from(query.keys()).some((key) => !['limit'].includes(key))) return json(res, 400, { ok: false, error: 'Only a limit parameter is accepted here.' });
    return importer.listJobs(SHEET_CTX, query.get('limit'))
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, jobs: [], error: String(e && e.message || e).slice(0, 260) }));
  }
  if (u === '/api/crm/import/state') {
    /* Where a browser-driven file import actually got to: the job row is the checkpoint, the tab is the
       cursor, so a closed laptop loses nothing. */
    const query = new URLSearchParams(url.split('?')[1] || '');
    if (Array.from(query.keys()).some((key) => !['id'].includes(key))) return json(res, 400, { ok: false, error: 'An id parameter is required.' });
    return bulkfile.state(SHEET_CTX, query.get('id'))
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
  }
  if (u === '/api/crm/campaigns') {
    const query = new URLSearchParams(url.split('?')[1] || '');
    if (Array.from(query.keys()).some((key) => !['limit'].includes(key))) return json(res, 400, { ok: false, error: 'Only a limit parameter is accepted here.' });
    return campaigns.list(SHEET_CTX, query.get('limit'))
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, campaigns: [], error: String(e && e.message || e).slice(0, 260) }));
  }
  if (u === '/api/crm/campaign') {
    const query = new URLSearchParams(url.split('?')[1] || '');
    if (Array.from(query.keys()).some((key) => !['id'].includes(key))) return json(res, 400, { ok: false, error: 'An id parameter is required.' });
    return campaigns.detail(SHEET_CTX, query.get('id'))
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
  }
  if (u === '/api/crm/outreach/state') {
    return campaigns.outreachState(SHEET_CTX)
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
  }
  if (u === '/api/crm/leads/stats') {
    /* One trip, every dashboard lead card. chr(31) between fields, chr(30) between group rows,
       'key=count' inside a group. A failed read answers as an error, never as a wall of zeros. */
    const STATS_SQL = "select "
      + "(select count(*) from siddhi_crm_contacts)"
      + "||chr(31)||(select count(*) from siddhi_crm_contacts where coalesce(email,'')<>'')"
      + "||chr(31)||(select count(*) from siddhi_crm_contacts where coalesce(phone,'')<>'')"
      + "||chr(31)||(select count(*) from siddhi_crm_contacts where source='google_sheet')"
      + "||chr(31)||(select count(*) from siddhi_crm_contacts where created_at > now() - interval '7 days')"
      + "||chr(31)||coalesce((select count(*) from siddhi_crm_contacts where updated_at > now() - interval '24 hours'),0)::text"
      + "||chr(31)||coalesce((select string_agg(coalesce(nullif(stage,''),'unsorted')||'='||c::text, chr(30)) from (select stage, count(*) as c from siddhi_crm_contacts group by stage) t), '')"
      + "||chr(31)||coalesce((select string_agg(src||'='||c::text, chr(30)) from (select coalesce(nullif(source,''),'untracked') as src, count(*) as c from siddhi_crm_contacts group by 1 order by 2 desc limit 8) t), '')"
      + "||chr(31)||coalesce((select string_agg(d||'='||c::text, chr(30)) from (select to_char(created_at,'MM-DD') as d, count(*) as c from siddhi_crm_contacts where created_at > now() - interval '14 days' group by 1) t), '')"
      + "||chr(31)||coalesce((select sum(value_inr) from siddhi_crm_contacts)::text,'0')"
      + "||chr(31)||(select count(*) from siddhi_crm_deals)"
      + "||chr(31)||(select count(*) from siddhi_crm_deals where stage='won')"
      + "||chr(31)||coalesce((select sum(amount_inr) from siddhi_crm_deals)::text,'0')"
      + "||chr(31)||(select count(*) from siddhi_crm_companies)"
      + "||chr(31)||coalesce((select floor(extract(epoch from max(updated_at)))::text from siddhi_crm_contacts where source='google_sheet'),'')"
      + "||chr(31)||coalesce((select string_agg(tab||'='||c::text, chr(30)) from (select coalesce(meta->>'tab','other') as tab, count(*) as c from siddhi_crm_contacts where source='google_sheet' group by 1 order by 2 desc limit 6) t), '')"
      + "||chr(31)||floor(extract(epoch from now()))::text";
    const group = (raw) => String(raw || '').split('\x1e').filter(Boolean).reduce((acc, kv) => {
      const i = kv.lastIndexOf('=');
      if (i <= 0) return acc;
      acc[kv.slice(0, i)] = Number(kv.slice(i + 1)) || 0;
      return acc;
    }, {});
    return sheets.ensureSchema(SHEET_CTX).catch(() => null).then(() => q(STATS_SQL))
      .then((row) => {
        const p = String(row || '').split('\x1f');
        if (p.length < 17) throw new Error('stats row incomplete');
        const byDay = group(p[8]);
        return json(res, 200, {
          ok: true,
          stats: {
            contacts_total: +p[0] || 0,
            with_email: +p[1] || 0,
            with_phone: +p[2] || 0,
            from_sheet: +p[3] || 0,
            new_7d: +p[4] || 0,
            touched_24h: +p[5] || 0,
            by_stage: group(p[6]),
            by_source: group(p[7]),
            by_day: Object.keys(byDay).sort().map((d) => ({ day: d, count: byDay[d] })),
            lead_value_inr: Number(p[9]) || 0,
            deals: +p[10] || 0,
            deals_won: +p[11] || 0,
            deals_value_inr: Number(p[12]) || 0,
            companies: +p[13] || 0,
            last_sheet_import: p[14] ? new Date(Number(p[14]) * 1000).toISOString() : null,
            sheet_tabs: group(p[15]),
            generated_at: new Date(Number(p[16]) * 1000).toISOString()
          }
        });
      })
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 180) }));
  }
  if (u === '/api/plugins') {
    const cached = ttlGet('plugins', 10000);
    if (cached) return json(res, 200, cached);
    return q("select slug, name, category, description, icon_emoji, status, requires_oauth, connected_at::text from siddhi_plugin_registry where enabled order by category, slug")
      .then((rows) => json(res, 200, ttlPut('plugins', { plugins: rows.split('\n').filter(Boolean).map((l) => { const p = l.split('|'); return { id: p[0], name: p[1], category: p[2], description: p[3], icon: p[4], status: p[5], requiresOauth: p[6] === 't' || p[6] === 'true', connectedAt: p[7] || null }; }), version: VERSION })))
      .catch(() => json(res, 200, { plugins: [], version: VERSION }));
  }
  if (u === '/api/agents/vitals') {
    const cached = ttlGet('vitals', 30000);
    if (cached) return json(res, 200, cached);
    const lead7d = q("select count(*) from siddhi_leads where created_at > now() - interval '7 days'").catch(() => '0');
    const lead24h = q("select count(*) from siddhi_leads where created_at > now() - interval '24 hours'").catch(() => '0');
    const heal24h = q("select count(*) from siddhi_heal_log where created_at > now() - interval '24 hours' and action in ('auto-start','auto-restart')").catch(() => '0');
    const auditsDone = q("select count(*) from siddhi_audits where created_at > now() - interval '7 days'").catch(() => '0');
    const offersActive = q("select count(*) from siddhi_approved_offers where active").catch(() => '0');
    const crmDeals = q("select count(*) from siddhi_crm_deals where stage='proposal' or stage='won'").catch(() => '0');
    return Promise.all([lead7d, lead24h, heal24h, auditsDone, offersActive, crmDeals]).then(([l7, l24, h, a, o, c]) => {
      const payload = {
        artha: { label: 'Artha-Spanda · revenue pulse', value: Number(l7) || 0, sub: 'leads last 7d', delta: Number(l24) || 0, unit: 'leads', status: (Number(l7) || 0) < 1 ? 'warn' : 'ok' },
        kirti: { label: 'Kirti-Spanda · reputation pulse', value: Number(a) || 0, sub: 'audits last 7d', unit: 'audits', status: 'ok' },
        spardha: { label: 'Spardha-Spanda · rival pulse', value: Number(o) || 0, sub: 'active offers ready', unit: 'offers', status: 'ok' },
        kshetra: { label: 'Kshetra-Spanda · footfall pulse', value: Number(c) || 0, sub: 'deals in flight', unit: 'deals', status: Number(c) ? 'ok' : 'warn' },
        kala: { label: 'Kala-Spanda · time pulse', value: Number(Number(new Date().getDate())) || 0, sub: 'day of month', unit: 'days', status: 'ok' },
        heals24h: Number(h) || 0,
        leads24h: Number(l24) || 0,
        version: VERSION, generated_at: new Date().toISOString()
      };
      return json(res, 200, ttlPut('vitals', payload));
    }).catch((e) => json(res, 500, { error: 'vitals unavailable' }));
  }
  if (u === '/api/heals') {
    try {
      const r = await q(`select id||chr(30)||coalesce(node,'')||chr(30)||coalesce(action,'')||chr(30)||left(coalesce(detail,''),220)||chr(30)||coalesce(to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'') from siddhi_heal_log order by id desc limit 12`);
      const heals = rows(r).map((l) => { const p = l.split('\x1e'); return { id: Number(p[0]) || 0, node: p[1], action: p[2], detail: p[3], at: p[4] }; });
      return json(res, 200, { ok: true, heals });
    } catch (e) { return json(res, 200, { ok: true, heals: [] }); }
  }
  /* OWNER OUTPUT LEDGER — staged intent joined with the channel's own post record */
  if (u === '/api/output/report') {
    try {
      const rep = await require('./lib/output').report(q, qq, { limit: Number(qs2get(url, 'limit')) || 40, days: Number(qs2get(url, 'days')) || 30 });
      return json(res, 200, rep);
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), items: [], platforms: [], totals: { prepared: 0, awaitingTap: 0, live: 0, unconfirmed: 0, failed: 0 }, limits: [] }); }
  }
  if (u === '/api/fleet/graph') {
    let containers = null;
    try {
      const ps = require('fs').readFileSync('/var/watchdog/docker_ps.txt', 'utf8');
      containers = String(ps).split('\n').filter(Boolean).map((l) => { const [name, status, image] = l.split('|'); return { name: name || '', status: status || '', image: image || '' }; });
    } catch (e) { containers = null; }
    let counts = null;
    try {
      const tables = ['siddhi_employees','siddhi_assignments','siddhi_jobs','siddhi_audits','siddhi_leads','siddhi_heal_log','siddhi_plugin_registry','siddhi_browser_sessions'];
      const results = {};
      for (const t of tables) {
        try { results[t] = Number(String(q(`select count(*) from ${t}`).trim()) || 0); } catch { results[t] = -1; }
      }
      counts = results;
    } catch { counts = null; }
    return json(res, 200, {
      ts: new Date().toISOString(),
      layers: {
        containers,
        postgres: counts,
        fleet: [
          { name: 'siddhi-ai', role: 'nginx PWA gateway · /app/ · founder gateways', ports: '127.0.0.1:8080' },
          { name: 'siddhi-api', role: 'zero-dep Node control plane · /api/* · /internal/*', ports: '127.0.0.1:3012' },
          { name: 'siddhi-pg', role: 'Postgres 16 + pgvector · business tables (internal memory store removed)', ports: 'internal' },
          { name: 'siddhi-n8n', role: 'n8n 2.46.6 · audit-v1 · MCP Server · 926 node types', ports: '127.0.0.1:5679' },
          { name: 'siddhi-omniroute', role: 'OmniRoute LLM gateway · auth-gated', ports: '127.0.0.1:20128' },
          { name: 'siddhi-postgrest', role: 'PostgREST v12 · read-only whitelist role siddhi_anon', ports: '127.0.0.1:3005' },
          { name: 'siddhi-steel', role: 'Steel Browser · agent-computer sessions · /agent/ viewer', ports: '127.0.0.1:3008' },
          { name: 'siddhi-redis', role: 'Redis 7 · fast state cache & rate limiting', ports: 'internal' },
          { name: 'searxng', role: 'SearXNG meta-search (shared, read-only)', ports: '127.0.0.1:8888' }
        ]
      }
    });
  }
  if (u === '/api/fleet/live') {
    const os = require('os');
    const cpus = os.cpus();
    const load = os.loadavg();
    const cpu = Math.min(99, Math.max(0.5, (load[0] / Math.max(1, cpus.length)) * 100));
    const total = os.totalmem(), free = os.freemem();
    const ramPct = ((total - free) / total) * 100;
    let disk = null, storage = [];
    try {
      const out = await new Promise((resolve, reject) => execFile('df', ['-m', '/'], { timeout: 4000 }, (err, so) => err ? reject(err) : resolve(so)));
      const lines = String(out).trim().split('\n');
      const dline = lines[lines.length - 1].trim().split(/\s+/);
      const used = Number(dline[2]), avail = Number(dline[3]);
      disk = { pct: (used + avail) ? Math.round((used / (used + avail)) * 1000) / 10 : 0, used_mb: used, avail_mb: avail, total_mb: (used || 0) + (avail || 0) };
    } catch {}
    try {
      const out = await new Promise((resolve, reject) => execFile('df', ['-m'], { timeout: 4000 }, (err, so) => err ? reject(err) : resolve(so)));
      storage = String(out).trim().split('\n').slice(1).map((l) => {
        const pp = String(l).trim().split(/\s+/);
        return { fs: pp[0], mount: pp[5], used_mb: Number(pp[2]), avail_mb: Number(pp[3]), pct: Number(String(pp[4] || '').replace('%', '')) || 0 };
      }).filter((x) => x.mount && /^(\/|\/opt|\/var|\/data|\/home|\/boot)$/.test(x.mount)).slice(0, 10);
    } catch {}
    let netMbps = 0;
    try {
      const rxNow = () => fs.readFileSync('/proc/net/dev', 'utf8').split('\n').filter((l) => /eth|ens|enp|wlp|wlx|en0/.test(l)).reduce((a, l) => { const pp = String(l).trim().split(/\s+/); return a + Number(pp[1] || 0); }, 0);
      const r1 = rxNow();
      await new Promise((r) => setTimeout(r, 280));
      const r2 = rxNow();
      netMbps = Math.max(0, (r2 - r1) / 1024 / 1024 / 0.28);
    } catch {}
    const uptime = os.uptime();
    let heals24h = 0, leads24h = 0, counts = null;
    try { heals24h = Number(await qOne("select count(*) from siddhi_heal_log where created_at > now() - interval '24 hours'")) || 0; } catch {}
    try { leads24h = Number(await qOne("select count(*) from siddhi_leads where created_at > now() - interval '24 hours'")) || 0; } catch {}
    try {
      const tables = ['siddhi_employees', 'siddhi_assignments', 'siddhi_audits', 'siddhi_jobs', 'siddhi_heal_log', 'siddhi_plugin_registry'];
      const entries = await Promise.all(tables.map((t) => qOne(`select count(*) from ${t}`).catch(() => '-1')));
      counts = {};
      tables.forEach((t, i) => { counts[t] = Number(entries[i]) || 0; });
    } catch {}
    let containers = null;
    try {
      const ps = fs.readFileSync('/var/watchdog/docker_ps.txt', 'utf8');
      containers = String(ps).split('\n').filter(Boolean).map((l) => { const [name, status, image] = l.split('|'); return { name: name || '', status: status || '', image: image || '' }; });
    } catch { containers = null; }
    const up = containers ? containers.filter((c) => /running|healthy/i.test(c.status || '')).length : 0;
    return json(res, 200, {
      ok: true, ts: new Date().toISOString(), host: os.hostname(), uptime_s: Math.floor(uptime),
      boot: new Date(Date.now() - uptime * 1000).toISOString(),
      load: [Math.round(load[0] * 100) / 100, Math.round(load[1] * 100) / 100, Math.round(load[2] * 100) / 100],
      cores: cpus.length,
      cpu: Math.round(cpu * 10) / 10,
      ram: { pct: Math.round(ramPct * 10) / 10, total_mb: Math.round(total / 1048576), used_mb: Math.round((total - free) / 1048576), free_mb: Math.round(free / 1048576) },
      disk, storage, net_mbps: Math.round(netMbps * 100) / 100,
      heap_mb: Math.round(process.memoryUsage().rss / 1048576),
      containers: { total: containers ? containers.length : 0, up, list: containers || [] },
      postgres: counts, heals24h, leads24h
    });
  }

  if (u === '/api/skills') {
    try {
      const rows = await q(`select slug||chr(30)||name||chr(30)||description||chr(30)||kind||chr(30)||hub||chr(30)||enabled::text||chr(30)||cap::text from public.siddhi_skills order by (kind='builtin') desc, id`);
      const lines = String(rows || '').split('\n').filter(Boolean);
      const skills = [];
      for (const l of lines) {
        const p = l.split('\x1e');
        if (p.length < 4) continue;
        const slug = p[0];
        skills.push({ slug, name: p[1], description: p[2], kind: p[3], hub: p[4] || 'HQ', enabled: /^t/i.test(p[5] || ''), cap: Number(p[6]) || 48, notes: 0 });
      }
      return json(res, 200, { ok: true, skills });
    } catch (e) { return json(res, 500, { error: String(e.message).slice(0, 200) }); }
  }

  if (u === '/api/pulse') {
    let containers = null;
    try {
      const ps = require('fs').readFileSync('/var/watchdog/docker_ps.txt', 'utf8');
      containers = String(ps).split('\n').filter(Boolean).map((l) => { const [name, status, image] = l.split('|'); return { name: name || '', status: status || '', image: image || '' }; });
    } catch (e) { containers = null; }
    const up = containers ? containers.filter(c => /^up\b|running|healthy/i.test(c.status || '')).length : 0;
    const total = containers ? containers.length : 0;
    const n8nProbe = fetch(N8N_URL + '/', { signal: AbortSignal.timeout(2500) }).then((r) => r.status < 500).catch(() => false);
    return n8nProbe.then((n8n) => json(res, 200, { ok: true, ts: new Date().toISOString(), version: VERSION, containers, running: up, total, nodes_healthy: up, nodes_total: total, n8n_reachable: n8n }));
  }
  /* Sarvam-only realtime voice agent — key minted server-side, never written into HTML */
  if (u === '/api/voice/token') {
    const speaker = process.env.SARVAM_TTS_SPEAKER || 'ritu_hi_customer_warm';
    if (!SARVAM_KEY) return json(res, 400, { ok: false, error: 'Calling is not switched on for this SIDDHI instance yet — no voice key has been provisioned. Once it is added, reload and the call screen works.' });
    return json(res, 200, {
      ok: true,
      key: SARVAM_KEY,
      speaker,
      language_code: 'auto',
      stt: 'wss://api.sarvam.ai/speech-to-text-realtime/ws?language_code=auto&model=saaras:v4&stream_type=fast&endpointing=vad&encoding=linear16&sample_rate=16000&threshold=0.35&silence_duration_ms=280&min_speech_duration_ms=250&return_timestamps=false',
      tts: 'wss://api.sarvam.ai/text-to-speech/ws?model=bulbul:v4-flash&send_completion_event=true',
      note: 'Sarvam-only calling pipeline · saaras:v4 STT · bulbul:v4-flash TTS · browser-to-Sarvam direct WSS · no key in page source'
    });
  }
  if (u === '/api/voice/deepgram/status') {
    const u = dgUsage();
    const remaining = Math.max(0, DG_DAILY_CAP_S - u.seconds);
    let health = { configured: !!DEEPGRAM_API_KEY, reachable: false };
    if (DEEPGRAM_API_KEY) {
      try {
        const hr = await fetch('https://api.deepgram.com/v1/auth/token', { headers: { 'Authorization': 'Token ' + DEEPGRAM_API_KEY }, signal: AbortSignal.timeout(8000) });
        health.reachable = hr.ok;
        health.status = hr.status;
      } catch (e) { health.reachable = false; health.error = String(e.message).slice(0, 60); }
    }
    return json(res, 200, {
      ok: true,
      configured: health.configured,
      reachable: health.reachable,
      minutes_today: Math.round((u.seconds / 60) * 10) / 10,
      daily_cap_min: DG_DAILY_CAP_S / 60,
      remaining_min: Math.round((remaining / 60) * 10) / 10,
      calls_today: u.calls || 0,
      note: 'STT only · voice-calls only · $200 credits · key never leaves this VPS · auto-fallback to free whisper.cpp at cap'
    });
  }
  if (u === '/api/voice/deepgram/token') {
    const u = dgUsage();
    if (u.seconds >= DG_DAILY_CAP_S) return json(res, 429, { ok: false, error: 'Daily voice cap reached — resets at 00:00 UTC. Free text chat still works.', remaining_min: 0 });
    if (!DEEPGRAM_API_KEY) return json(res, 400, { ok: false, error: 'No telephony key is provisioned for this SIDDHI instance yet.' });
    try {
      const r = await fetch('https://api.deepgram.com/v1/auth/grant', {
        method: 'POST',
        headers: { 'Authorization': 'Token ' + DEEPGRAM_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl_seconds: 60 }),
        signal: AbortSignal.timeout(8000)
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.access_token) return json(res, 502, { ok: false, error: 'deepgram grant failed: ' + String((d.err_msg || d.error || r.status)) });
      return json(res, 200, { ok: true, token: d.access_token, expires_in: d.expires_in || 60, remaining_min: Math.round(((DG_DAILY_CAP_S - u.seconds) / 60) * 10) / 10 });
    } catch (e) {
      return json(res, 502, { ok: false, error: 'deepgram unreachable: ' + String(e.message).slice(0, 80) });
    }
  }

  if (u === '/api/voice/engines') {
    return json(res, 200, { sarvam: !!SARVAM_KEY, edge: true, piper: true, sarvamModels: [SARVAM_TTS_MODEL, 'bulbul:v3'], defaultSpeaker: SARVAM_TTS_SPEAKER, hint: SARVAM_KEY ? 'Voice is running on Sarvam Bulbul.' : 'Calling is not switched on for this SIDDHI instance yet — no voice key has been provisioned.' });
  }
  if (u === '/api/voice/catalog') {
    const voices = [
      /* ENHI ─ Hinglish personas */
      { id: 'sarvam:ishita_enhi_companion', label: 'Ishita · Companion', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:ishita_enhi_customer', label: 'Ishita · Customer', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:ishita_enhi_customer_expressive', label: 'Ishita · Customer Expressive', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:sanchita_enhi_companion', label: 'Sanchita · Companion', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:shalini_enhi_companion', label: 'Shalini · Companion', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:shalini_enhi_customer', label: 'Shalini · Customer', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:shubh_enhi_companion', label: 'Shubh · Companion', engine: 'sarvam', lang: 'enhi', gender: 'male' },
      { id: 'sarvam:shubh_enhi_ads', label: 'Shubh · Ads', engine: 'sarvam', lang: 'enhi', gender: 'male' },
      { id: 'sarvam:shubh_enhi_banking', label: 'Shubh · Banking', engine: 'sarvam', lang: 'enhi', gender: 'male' },
      { id: 'sarvam:simran_enhi_companion', label: 'Simran · Companion', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:simran_enhi_customer', label: 'Simran · Customer', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:simran_enhi_banking_expressive', label: 'Simran · Banking Expressive', engine: 'sarvam', lang: 'enhi', gender: 'female' },
      { id: 'sarvam:sunny_enhi_customer', label: 'Sunny · Customer', engine: 'sarvam', lang: 'enhi', gender: 'male' },
      /* EN ─ English personas */
      { id: 'sarvam:aditi_en_stories', label: 'Aditi · Stories', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:aparna_en_companion', label: 'Aparna · Companion', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:aparna_en_edtech', label: 'Aparna · Edtech', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ashwin_en_sports', label: 'Ashwin · Sports', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:ashwin_en_sports_energetic', label: 'Ashwin · Sports Energetic', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:chandrika_en_stories', label: 'Chandrika · Stories', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:dev_en_recovery', label: 'Dev · Recovery', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:dev_en_conversational', label: 'Dev · Conversational', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:deven_en_conversation', label: 'Deven · Conversation', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:ishita_en_customer', label: 'Ishita · Customer', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ishita_en_medical', label: 'Ishita · Medical', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ishita_en_numbers', label: 'Ishita · Numbers', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ishita_en_social', label: 'Ishita · Social', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ishita_en_stories', label: 'Ishita · Stories', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:kalpit_en_edtech', label: 'Kalpit · Edtech', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:nachiket_en_ads', label: 'Nachiket · Ads', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:neha_en_customer', label: 'Neha · Customer', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:neha_en_latenight', label: 'Neha · Latenight', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:nupur_en_kids', label: 'Nupur · Kids', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ojas_en_social', label: 'Ojas · Social', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:ritu_en_edtech', label: 'Ritu · Edtech', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ritu_en_latenight', label: 'Ritu · Latenight', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ritu_en_medical', label: 'Ritu · Medical', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:ritu_en_reels', label: 'Ritu · Reels', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:rohan_en_recovery', label: 'Rohan · Recovery', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:roopa_en_conversational', label: 'Roopa · Conversational', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:rustom_en_suspense', label: 'Rustom · Suspense', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:sanchita_en_companion', label: 'Sanchita · Companion', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:sanchita_en_insurance', label: 'Sanchita · Insurance', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:sanchita_en_market', label: 'Sanchita · Market', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:sanchita_en_recovery', label: 'Sanchita · Recovery', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:sanchita_en_social', label: 'Sanchita · Social', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:shabana_en_edtech', label: 'Shabana · Edtech', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:shalini_en_companion', label: 'Shalini · Companion', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:shalini_en_customer', label: 'Shalini · Customer', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:shubh_en_narration', label: 'Shubh · Narration', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:shubh_en_numbers', label: 'Shubh · Numbers', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:shubh_en_ads', label: 'Shubh · Ads', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:shubh_en_recovery', label: 'Shubh · Recovery', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:shubh_en_audiobook', label: 'Shubh · Audiobook', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:shubh_en_narration_gentle', label: 'Shubh · Narration Gentle', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:shubh_en_sports', label: 'Shubh · Sports', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:simran_en_narration', label: 'Simran · Narration', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_automobile', label: 'Simran · Automobile', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_conversation', label: 'Simran · Conversation', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_customer', label: 'Simran · Customer', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_edtech', label: 'Simran · Edtech', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_edtech_bot', label: 'Simran · Edtech Bot', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_sales', label: 'Simran · Sales', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_recovery', label: 'Simran · Recovery', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_ads', label: 'Simran · Ads', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:simran_en_therapist', label: 'Simran · Therapist', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:sunny_en_social', label: 'Sunny · Social', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:varun_en_ads', label: 'Varun · Ads', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:varun_en_suspense', label: 'Varun · Suspense', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:zarina_en_conversation', label: 'Zarina · Conversation', engine: 'sarvam', lang: 'en', gender: 'neutral' },
      { id: 'sarvam:amelia_en_conversational', label: 'Amelia · Conversational', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:sophia_en_conversational', label: 'Sophia · Conversational', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:girish_en_documentary', label: 'Girish · Documentary', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:girish_en_devotional', label: 'Girish · Devotional', engine: 'sarvam', lang: 'en', gender: 'male' },
      { id: 'sarvam:payal_en_edtech', label: 'Payal · Edtech', engine: 'sarvam', lang: 'en', gender: 'female' },
      { id: 'sarvam:sarang_en_narration', label: 'Sarang · Narration', engine: 'sarvam', lang: 'en', gender: 'male' },
      /* HI ─ Hindi personas */
      { id: 'sarvam:aayan_hi_conversational', label: 'Aayan · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:amit_hi_conversational', label: 'Amit · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ashutosh_hi_conversational', label: 'Ashutosh · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:kabir_hi_conversational', label: 'Kabir · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:kavya_hi_conversational', label: 'Kavya · Conversational', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:manan_hi_conversational', label: 'Manan · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:rahul_hi_conversational', label: 'Rahul · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:sumit_hi_conversational', label: 'Sumit · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:aditya_hi_conversational', label: 'Aditya · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:aditya_hi_sales', label: 'Aditya · Sales', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:anand_hi_documentary', label: 'Anand · Documentary', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:anand_hi_news', label: 'Anand · News', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:aparna_hi_customer', label: 'Aparna · Customer', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:aparna_hi_kyc', label: 'Aparna · Kyc', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ashok_hi_character', label: 'Ashok · Character', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ashok_hi_news', label: 'Ashok · News', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:chhavi_hi_kids', label: 'Chhavi · Kids', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ishita_hi_ads', label: 'Ishita · Ads', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ishita_hi_edtech', label: 'Ishita · Edtech', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ishita_hi_banking', label: 'Ishita · Banking', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ishita_hi_ads_informal', label: 'Ishita · Ads Informal', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ishita_hi_devotional', label: 'Ishita · Devotional', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ishita_hi_numbers', label: 'Ishita · Numbers', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ishita_hi_social', label: 'Ishita · Social', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:kunal_hi_kids', label: 'Kunal · Kids', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:mahesh_hi_documentary', label: 'Mahesh · Documentary', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:mani_hi_devotional', label: 'Mani · Devotional', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:mani_hi_conversational', label: 'Mani · Conversational', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:mohit_hi_conversational', label: 'Mohit · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:nachiket_hi_devotional', label: 'Nachiket · Devotional', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:priya_hi_recovery', label: 'Priya · Recovery', engine: 'sarvam', lang: 'hi', gender: 'neutral' },
      { id: 'sarvam:ratan_hi_latenight', label: 'Ratan · Latenight', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ratan_hi_customer_expressive', label: 'Ratan · Customer Expressive', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ratan_hi_documentary', label: 'Ratan · Documentary', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ratan_hi_devotional', label: 'Ratan · Devotional', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ratan_hi_recovery', label: 'Ratan · Recovery', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ratan_hi_social', label: 'Ratan · Social', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ratan_hi_sports', label: 'Ratan · Sports', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ratan_hi_latenight_warm', label: 'Ratan · Latenight Warm', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:rehan_hi_social', label: 'Rehan · Social', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:ritu_hi_customer_utility', label: 'Ritu · Customer Utility', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_kids', label: 'Ritu · Kids', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_conversation', label: 'Ritu · Conversation', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_customer', label: 'Ritu · Customer', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_edtech', label: 'Ritu · Edtech', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_ads_formal', label: 'Ritu · Ads Formal', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_banking', label: 'Ritu · Banking', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_ads_informal', label: 'Ritu · Ads Informal', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_insurance', label: 'Ritu · Insurance', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_edtech_bot', label: 'Ritu · Edtech Bot', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_medical', label: 'Ritu · Medical', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_sales', label: 'Ritu · Sales', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_reels', label: 'Ritu · Reels', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_social', label: 'Ritu · Social', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:ritu_hi_customer_warm', label: 'Ritu · Customer Warm', engine: 'sarvam', lang: 'hi', gender: 'female', recommended: true },
      { id: 'sarvam:ritu_hi_social_lively', label: 'Ritu · Social Lively', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:roopa_hi_companion', label: 'Roopa · Companion', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:roopa_hi_narration', label: 'Roopa · Narration', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:roopa_hi_recovery', label: 'Roopa · Recovery', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:roopa_hi_market', label: 'Roopa · Market', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:roopa_hi_conversational', label: 'Roopa · Conversational', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_assistant', label: 'Sanchita · Assistant', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_edtech', label: 'Sanchita · Edtech', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_banking', label: 'Sanchita · Banking', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_feedback', label: 'Sanchita · Feedback', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_ads_formal', label: 'Sanchita · Ads Formal', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_ads_informal', label: 'Sanchita · Ads Informal', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_interview', label: 'Sanchita · Interview', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_romantic', label: 'Sanchita · Romantic', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_market', label: 'Sanchita · Market', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_social', label: 'Sanchita · Social', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sanchita_hi_kyc', label: 'Sanchita · Kyc', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sarika_hi_conversation', label: 'Sarika · Conversation', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:shalini_hi_companion', label: 'Shalini · Companion', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:shalini_hi_social', label: 'Shalini · Social', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:shreya_hi_conversational', label: 'Shreya · Conversational', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:shreya_hi_news', label: 'Shreya · News', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:shruti_hi_edtech', label: 'Shruti · Edtech', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:shubh_hi_customer', label: 'Shubh · Customer', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:shubh_hi_ecomm', label: 'Shubh · Ecomm', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:shubh_hi_stories_mixed', label: 'Shubh · Stories Mixed', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:shubh_hi_devotional', label: 'Shubh · Devotional', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:shubh_hi_ads', label: 'Shubh · Ads', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:shubh_hi_recovery', label: 'Shubh · Recovery', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:shubh_hi_stories_dramatic', label: 'Shubh · Stories Dramatic', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:simran_hi_assistant', label: 'Simran · Assistant', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_narration', label: 'Simran · Narration', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_automobile', label: 'Simran · Automobile', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_conversation', label: 'Simran · Conversation', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_news_breaking', label: 'Simran · News Breaking', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_social_energetic', label: 'Simran · Social Energetic', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_social_excited', label: 'Simran · Social Excited', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_latenight', label: 'Simran · Latenight', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_news', label: 'Simran · News', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_recovery', label: 'Simran · Recovery', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:simran_hi_sales', label: 'Simran · Sales', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:suchitra_hi_ecomm', label: 'Suchitra · Ecomm', engine: 'sarvam', lang: 'hi', gender: 'neutral' },
      { id: 'sarvam:suhani_hi_social', label: 'Suhani · Social', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:sunny_hi_ads', label: 'Sunny · Ads', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:sunny_hi_reels', label: 'Sunny · Reels', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:tarun_hi_conversational', label: 'Tarun · Conversational', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:tarun_hi_sales', label: 'Tarun · Sales', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:chaitra_hi_customer', label: 'Chaitra · Customer', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:shilpa_hi_narration', label: 'Shilpa · Narration', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:tanya_hi_narration', label: 'Tanya · Narration', engine: 'sarvam', lang: 'hi', gender: 'neutral' },
      { id: 'sarvam:aarti_hi_customer', label: 'Aarti · Customer', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:advait_hi_character', label: 'Advait · Character', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:aryaman_hi_ads', label: 'Aryaman · Ads', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:chirag_hi_social', label: 'Chirag · Social', engine: 'sarvam', lang: 'hi', gender: 'neutral' },
      { id: 'sarvam:girish_hi_devotional', label: 'Girish · Devotional', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:mukul_hi_ads', label: 'Mukul · Ads', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:mukul_hi_suspense', label: 'Mukul · Suspense', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:suman_hi_companion', label: 'Suman · Companion', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:vaibhav_hi_social', label: 'Vaibhav · Social', engine: 'sarvam', lang: 'hi', gender: 'male' },
      { id: 'sarvam:vandana_hi_ecomm', label: 'Vandana · Ecomm', engine: 'sarvam', lang: 'hi', gender: 'female' },
      { id: 'sarvam:vipul_hi_social', label: 'Vipul · Social', engine: 'sarvam', lang: 'hi', gender: 'male' },
      /* AS ─ Assamese */
      { id: 'sarvam:kangkana_as_conversational', label: 'Kangkana · Conversational', engine: 'sarvam', lang: 'as', gender: 'female' },
      { id: 'sarvam:mouchumi_as_conversational', label: 'Mouchumi · Conversational', engine: 'sarvam', lang: 'as', gender: 'female' },
      /* BN ─ Bengali */
      { id: 'sarvam:arnab_bn_conversation', label: 'Arnab · Conversation', engine: 'sarvam', lang: 'bn', gender: 'male' },
      { id: 'sarvam:roopa_bn_conversational', label: 'Roopa · Conversational', engine: 'sarvam', lang: 'bn', gender: 'female' },
      { id: 'sarvam:bimal_bn_suspense', label: 'Bimal · Suspense', engine: 'sarvam', lang: 'bn', gender: 'male' },
      /* GU ─ Gujarati */
      { id: 'sarvam:bhavik_gu_conversation', label: 'Bhavik · Conversation', engine: 'sarvam', lang: 'gu', gender: 'male' },
      { id: 'sarvam:pooja_gu_conversational', label: 'Pooja · Conversational', engine: 'sarvam', lang: 'gu', gender: 'female' },
      { id: 'sarvam:pooja_gu_customer', label: 'Pooja · Customer', engine: 'sarvam', lang: 'gu', gender: 'female' },
      /* KN ─ Kannada */
      { id: 'sarvam:chaitra_kn_conversation', label: 'Chaitra · Conversation', engine: 'sarvam', lang: 'kn', gender: 'female' },
      { id: 'sarvam:chaitra_kn_narration', label: 'Chaitra · Narration', engine: 'sarvam', lang: 'kn', gender: 'female' },
      { id: 'sarvam:chetan_kn_conversation', label: 'Chetan · Conversation', engine: 'sarvam', lang: 'kn', gender: 'male' },
      { id: 'sarvam:suchitra_kn_narration', label: 'Suchitra · Narration', engine: 'sarvam', lang: 'kn', gender: 'neutral' },
      /* MR ─ Marathi */
      { id: 'sarvam:ishita_mr_conversational', label: 'Ishita · Conversational', engine: 'sarvam', lang: 'mr', gender: 'female' },
      { id: 'sarvam:mrunal_mr_narration', label: 'Mrunal · Narration', engine: 'sarvam', lang: 'mr', gender: 'neutral' },
      { id: 'sarvam:neha_mr_narration', label: 'Neha · Narration', engine: 'sarvam', lang: 'mr', gender: 'female' },
      { id: 'sarvam:nilesh_mr_conversation', label: 'Nilesh · Conversation', engine: 'sarvam', lang: 'mr', gender: 'male' },
      { id: 'sarvam:ritu_mr_insurance', label: 'Ritu · Insurance', engine: 'sarvam', lang: 'mr', gender: 'female' },
      { id: 'sarvam:ritu_mr_narration', label: 'Ritu · Narration', engine: 'sarvam', lang: 'mr', gender: 'female' },
      { id: 'sarvam:rupali_mr_stories', label: 'Rupali · Stories', engine: 'sarvam', lang: 'mr', gender: 'neutral' },
      { id: 'sarvam:soham_mr_narration', label: 'Soham · Narration', engine: 'sarvam', lang: 'mr', gender: 'male' },
      { id: 'sarvam:mukul_mr_stories', label: 'Mukul · Stories', engine: 'sarvam', lang: 'mr', gender: 'male' },
      /* PA ─ Punjabi */
      { id: 'sarvam:anand_pa_conversation', label: 'Anand · Conversation', engine: 'sarvam', lang: 'pa', gender: 'male' },
      { id: 'sarvam:anand_pa_customer', label: 'Anand · Customer', engine: 'sarvam', lang: 'pa', gender: 'male' },
      { id: 'sarvam:harpreet_pa_narration', label: 'Harpreet · Narration', engine: 'sarvam', lang: 'pa', gender: 'female' },
      { id: 'sarvam:jaspal_pa_banking', label: 'Jaspal · Banking', engine: 'sarvam', lang: 'pa', gender: 'male' },
      /* TA ─ Tamil */
      { id: 'sarvam:gokul_ta_narration', label: 'Gokul · Narration', engine: 'sarvam', lang: 'ta', gender: 'male' },
      { id: 'sarvam:aravind_ta_ads', label: 'Aravind · Ads', engine: 'sarvam', lang: 'ta', gender: 'male' },
      { id: 'sarvam:aravind_ta_suspense', label: 'Aravind · Suspense', engine: 'sarvam', lang: 'ta', gender: 'male' },
      { id: 'sarvam:vijay_ta_narration', label: 'Vijay · Narration', engine: 'sarvam', lang: 'ta', gender: 'neutral' },
      /* TE ─ Telugu */
      { id: 'sarvam:kavitha_te_conversation', label: 'Kavitha · Conversation', engine: 'sarvam', lang: 'te', gender: 'female' },
      { id: 'sarvam:kavitha_te_narration', label: 'Kavitha · Narration', engine: 'sarvam', lang: 'te', gender: 'female' },
      { id: 'sarvam:pooja_te_conversation', label: 'Pooja · Conversation', engine: 'sarvam', lang: 'te', gender: 'female' },
      { id: 'sarvam:tarun_te_narration', label: 'Tarun · Narration', engine: 'sarvam', lang: 'te', gender: 'male' },
      /* ── Edge Neural (free · EN default) ── */
      { id: 'edge:en-IN-NeerjaNeural', label: 'EN · Neerja (default)', engine: 'edge', lang: 'en', gender: 'female' },
      { id: 'edge:en-IN-PrabhatNeural', label: 'EN · Prabhat', engine: 'edge', lang: 'en', gender: 'male' },
      { id: 'edge:hi-IN-SwaraNeural', label: 'HI · Swara', engine: 'edge', lang: 'hi', gender: 'female' },
      { id: 'edge:hi-IN-MadhurNeural', label: 'HI · Madhur', engine: 'edge', lang: 'hi', gender: 'male' },
    ];
    return json(res, 200, { voices });
  }
  /* -- SIDDHI CONNECT — one registry behind every connect button -- */
  if (u === '/api/connect/catalog') { try { return json(res, 200, await connect.catalog(q)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 300) }); } }
  if (u === '/api/connect/state') { try { return json(res, 200, await connect.state(q)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/connect/prune') { try { return json(res, 200, await connect.prune(q)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/connect/detail') { try { return json(res, 200, await connect.detail(q, qs2get(url, 'key') || '')); } catch (e) { console.warn('connect/detail failed:', String((e && e.message) || e).slice(0, 300)); return json(res, 200, { ok: false, error: 'This connector could not be read just now. Nothing was changed — try again in a moment.' }); } }
  if (u === '/api/connect/actions') {
    const failure = (status, code, error) => json(res, status, { ok: false, key: null, tools: [], nextCursor: null,
      checkedAt: new Date().toISOString(), status, code, error });
    if (req.method !== 'GET') return failure(405, 'METHOD_NOT_ALLOWED', 'Action metadata browsing requires GET.');
    const fields = new Set(['key', 'query', 'toolSlug', 'cursor', 'limit']);
    const search = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '');
    const seen = new Set();
    for (const [field] of search) {
      if (!fields.has(field) || seen.has(field)) return failure(400, 'CONNECT_ACTIONS_INVALID_REQUEST', 'Invalid connector actions query fields.');
      seen.add(field);
    }
    const rawLimit = search.get('limit');
    if (rawLimit !== null && !/^(?:10|[1-9])(?![\s\S])/.test(rawLimit)) {
      return failure(400, 'CONNECT_ACTIONS_INVALID_REQUEST', 'Action metadata limit must be an integer from 1 to 10.');
    }
    const options = { limit: rawLimit === null ? 3 : Number(rawLimit) };
    for (const field of ['query', 'toolSlug', 'cursor']) if (search.has(field)) options[field] = search.get(field);
    try {
      const result = await connect.actions(q, search.get('key') || '', options);
      const status = result.ok === true ? 200 : Number.isInteger(result.status) && result.status >= 400 && result.status <= 599 ? result.status : 502;
      return json(res, status, result);
    } catch {
      return failure(500, 'CONNECT_ACTIONS_UNAVAILABLE', 'Connector action metadata is unavailable.');
    }
  }
  if (u === '/api/connect/callback') { try { analytics.refresh(); return json(res, 200, connect.explainCallback(decodeURIComponent(qs2get(url, 'query') || ''))); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/analytics/summary') { const a = await analytics.handleGet(u, url, req, res); if (a !== false) return; }
  if (u.startsWith('/api/media/') || u.startsWith('/api/content/')) { const s = await studio.handleGet(u, url, req, res); if (s !== false) return; }
  const gHandled = await agent.handleGet(u, url, req, res);
  if (gHandled !== false) return;
  if (u === '/api/google/callback') {
    try {
      const page = await google.browserCallback(q, String(url).split('?')[1] || '');
      analytics.refresh();
      res.writeHead(page.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(page.html);
    } catch (e) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<h1>Link failed</h1><p>' + String(e.message).slice(0, 200) + '</p>'); }
  }
  if (u === '/api/google/auth-url') { try { return json(res, 200, google.authUrl()); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/google/status') { try { return json(res, 200, await google.status(q)); } catch (e) { return json(res, 200, { configured: false, linked: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/google/overview') { try { return json(res, 200, await google.overview(q)); } catch (e) { return json(res, 200, { connected: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/zernio/status') { try { return json(res, 200, await zernio.status()); } catch (e) { return json(res, 200, { configured: false, reachable: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/zernio/platforms') return json(res, 200, { groups: zernio.PLATFORM_GROUPS, base: zernio.ZERNIO_BASE, note: 'Channel access is configured in this instance’s own environment file. SIDDHI CONNECT lists what each channel needs before it can post.' });
  if (u === '/api/omni/accounts') {
    try {
      const [accRes, healthRes] = await Promise.allSettled([zernio.accounts(), zernio.healthAll()]);
      const acc = (accRes.status === 'fulfilled' && accRes.value && accRes.value.accounts) || [];
      const health = (healthRes.status === 'fulfilled' && healthRes.value && healthRes.value.accounts) || [];
      const byId = {};
      acc.forEach((a) => { byId[a.id] = { id: a.id, platform: a.platform, username: a.username, name: a.name, profileId: a.profileId, active: a.active !== false }; });
      /* keep disconnected-but-known accounts visible — "reconnect" needs something to render */
      health.forEach((h) => {
        if (!byId[h.accountId]) byId[h.accountId] = { id: h.accountId, platform: h.platform, username: h.username, name: null, profileId: null, active: false };
      });
      const hlen = {};
      health.forEach((h) => { hlen[h.accountId] = h; });
      const accounts = Object.keys(byId).map((id) => {
        const a = byId[id]; const h = hlen[id] || {};
        return { id, platform: a.platform, username: a.username, name: a.name, profileId: a.profileId, active: a.active, status: h.status || 'unknown', needsReconnect: !!h.needsReconnect, tokenValid: h.tokenValid === true, tokenExpiresAt: h.tokenExpiresAt || null, canPost: h.canPost !== false, lastAnalyticsSync: h.lastAnalyticsSync || null, issues: h.issues || [], disconnectReason: h.disconnectReason || null, unhealthySince: h.unhealthySince || null };
      });
      const summary = (healthRes.status === 'fulfilled' && healthRes.value && healthRes.value.summary) || {};
      return json(res, 200, { ok: true, accounts, summary });
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), accounts: [] }); }
  }
  if (u === '/api/omni/threads') {
    try { const accountId = String(qs2get(url, 'accountId') || ''); return json(res, 200, await zernio.inboxConversations({ accountId, limit: Number(qs2get(url, 'limit')) || 25, platform: String(qs2get(url, 'platform') || '') || undefined })); }
    catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), conversations: [] }); }
  }
  if (u === '/api/omni/messages') {
    try { const conversationId = String(qs2get(url, 'conversationId') || ''); return json(res, 200, await zernio.inboxMessages(conversationId, String(qs2get(url, 'accountId') || ''), Number(qs2get(url, 'limit')) || 50)); }
    catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), messages: [] }); }
  }
  if (u === '/api/omni/contacts') {
    try {
      const r = await q("select id||chr(30)||'crm'||chr(30)||coalesce(name,'')||chr(30)||coalesce(phone,'')||chr(30)||coalesce(email,'')||chr(30)||coalesce(role_title,'')||chr(30)||'crm' from siddhi_crm_contacts order by id desc limit 60");
      const crm = rows(r).map((l) => { const p = l.split('\x1e'); return { id: p[0], source: 'crm', name: p[2], phone: p[3], email: p[4], role: p[5], tag: 'crm' }; });
      let leads = [];
      try {
        const r2 = await q("select id||chr(30)||'lead'||chr(30)||coalesce(name,'')||chr(30)||coalesce(phone,'')||chr(30)||coalesce(email,'') from siddhi_leads order by id desc limit 60");
        leads = rows(r2).map((l) => { const p = l.split('\x1e'); return { id: p[0], source: 'lead', name: p[2], phone: p[3], email: p[4], role: '', tag: 'lead' }; });
      } catch {}
      /* the live address book, which is what "my contacts" actually means. CRM/lead tables stay below it. */
      let chan = [], channel = { ok: false, total: 0, named: 0, error: 'not queried' };
      try {
        const plat = String(qs2get(url, 'platform') || '');
        const cr = await zernio.contacts({ platform: plat, limit: 100, pages: Number(qs2get(url, 'pages')) || 5 });
        channel = { ok: !!cr.ok, total: cr.total || 0, named: cr.named || 0, fetched: (cr.contacts || []).length, error: cr.error || null };
        if (cr.error && !(cr.contacts || []).length) channel.error = String(cr.error).slice(0, 180);
        chan = (cr.contacts || []).map((c) => ({ id: 'ch' + c.id, source: 'channel', name: c.hasName ? c.name : (c.phone || c.id),
          real_name: c.hasName ? c.name : '', phone: c.phone, email: c.email, role: '', tag: c.platform || 'contact',
          has_name: c.hasName, messages_sent: c.sent, messages_received: c.received, last_in: c.lastIn, last_out: c.lastOut }));
      } catch (e) { channel.error = String(e.message).slice(0, 180); }
      /* the whole address book has to survive this merge — a 500-row cap silently dropped 849 of
         the owner's 1,349 WhatsApp contacts while the header still announced the full count. */
      return json(res, 200, { ok: true, channel, contacts: [...chan, ...crm, ...leads].slice(0, 2000) });
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), contacts: [] }); }
  }
  if (u === '/api/zernio/usage') { try { return json(res, 200, await zernio.usage()); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/composio/status') { try { return json(res, 200, await composio.status()); } catch (e) { return json(res, 200, { configured: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/health/zernio' || u === '/api/health/zernio') {
    const t0 = Date.now();
    try {
      const st = await zernio.status();
      return json(res, st.configured && st.reachable ? 200 : 503, { ok: !!(st.configured && st.reachable), configured: !!st.configured, reachable: !!st.reachable, latencyMs: Date.now() - t0, error: st.error || st.note });
    } catch (e) { return json(res, 503, { ok: false, latencyMs: Date.now() - t0, error: String(e.message).slice(0, 140) }); }
  }
  if (u === '/health/composio' || u === '/api/health/composio') {
    const t0 = Date.now();
    try {
      const st = await composio.status();
      return json(res, st.configured && st.reachable ? 200 : 503, { ok: !!(st.configured && st.reachable), configured: !!st.configured, reachable: !!st.reachable, latencyMs: Date.now() - t0, error: st.error || st.note });
    } catch (e) { return json(res, 503, { ok: false, latencyMs: Date.now() - t0, error: String(e.message).slice(0, 140) }); }
  }
  if (u === '/api/ops/self-heal') {
    try { return json(res, 200, await selfHeal.snapshot()); }
    catch (e) { return json(res, 500, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/omniroute/overview') {
    try {
      const llm = require('./lib/llm');
      const stats = llm.getStats();
      const force = qs2get(url, 'refresh') === '1';
      let gw = !force ? await redisCache.getJson('omni:models') : null;
      if (!gw) {
        gw = await llm.listGatewayModels(force);
        if (gw && gw.ok) await redisCache.setJson('omni:models', gw, 60);
      }
      let dbUsage = [];
      try {
        const rowsRaw = String(await q(`select json_build_object('model',coalesce(model,'unknown'),'calls',count(*),'ok',count(*) filter (where ok),'fail',count(*) filter (where not ok),'tokens',coalesce(sum(tokens),0),'avgMs',coalesce(round(avg(nullif((meta->>'ms')::numeric,0))),0))::text from siddhi_usage_log where created_at > now() - interval '24 hours' group by 1 order by 2 desc limit 12`)).trim();
        dbUsage = rowsRaw ? rowsRaw.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
      } catch {}
      return json(res, 200, { ok: true, ...stats, primary: llm.LANE_PRIMARY, gateway: gw, dbUsage24h: dbUsage, redis: redisCache.stats() });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/integrations/overview') {
    const force = qs2get(url, 'refresh') === '1';
    const uid = (req.ownerIdentity && req.ownerIdentity.user && req.ownerIdentity.user.username && req.ownerIdentity.user.username !== 'owner')
      ? 'siddhi-' + req.ownerIdentity.user.username : undefined;
    const cacheKey = 'integrations:overview:' + (uid || 'owner');
    if (!force) {
      const hit = await redisCache.getJson(cacheKey);
      if (hit) return json(res, 200, { ...hit, cached: true });
    }
    try {
      const hooksMod = require('./lib/hooks');
      const [zSt, zUse, zAcc, zHealth, cSt, cAcc, cTk, hHealth, hStats] = await Promise.all([
        zernio.status().catch(() => ({ configured: false, reachable: false })),
        zernio.usage().catch(() => ({ ok: false })),
        zernio.accounts().catch(() => ({ ok: false, accounts: [] })),
        typeof zernio.accountsHealth === 'function' ? zernio.accountsHealth().catch(() => null) : Promise.resolve(null),
        composio.status().catch(() => ({ configured: false, reachable: false })),
        composio.connectedAccounts(uid).catch(() => ({ ok: false, accounts: [] })),
        composio.toolkits('', 40).catch(() => ({ ok: false, toolkits: [] })),
        hooksMod.health().catch(() => ({ ok: false })),
        hooksMod.stats({ days: 7 }).catch(() => ({ ok: false }))
      ]);
      const payload = {
        ok: true,
        fetchedAt: new Date().toISOString(),
        zernio: {
          status: zSt,
          usage: zUse && zUse.usage ? zUse.usage : null,
          accounts: (zAcc && zAcc.accounts) || [],
          accountsHealth: zHealth,
          webhooks: { health: hHealth, stats: hStats }
        },
        composio: {
          status: cSt,
          userId: uid || 'siddhi-owner',
          connectedAccounts: (cAcc && cAcc.accounts) || [],
          toolkitsSample: ((cTk && cTk.toolkits) || []).slice(0, 24)
        },
        redis: redisCache.stats()
      };
      await redisCache.setJson(cacheKey, payload, 25);
      return json(res, 200, payload);
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/composio/search') {
    const query = qs2get(url, 'q');
    const toolkit = qs2get(url, 'toolkit');
    const limit = Math.min(Number(qs2get(url, 'limit')) || 10, 24);
    try {
      if (toolkit) {
        const resTools = await composio.tools({ toolkit, query: query || undefined, limit: Math.min(limit, 10) });
        return json(res, 200, resTools);
      }
      const resTk = await composio.toolkits(query || '', limit);
      return json(res, 200, resTk);
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), toolkits: [], tools: [] }); }
  }
  if (u === '/api/composio/toolkits') { const s = qs2get(url, 'search'); const l = qs2get(url, 'limit'); const ckey = 'toolkits:' + s + ':' + (l || 40); const cached = ttlGet(ckey, 300000) || await redisCache.getJson(ckey); if (cached) return json(res, 200, cached); try { const out = await composio.toolkits(s, l ? Number(l) : 40); if (out && out.ok) await redisCache.setJson(ckey, out, 300); return json(res, 200, ttlPut(ckey, out)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), toolkits: [] }); } }
  if (u === '/api/composio/accounts') { const uid = qs2get(url, 'userId'); try { return json(res, 200, await composio.connectedAccounts(uid)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), accounts: [] }); } }
  if (u === '/api/zernio/accounts') { try { return json(res, 200, await zernio.accounts(qs2get(url, 'profileId'))); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), accounts: [] }); } }
  if (u === '/api/zernio/posts') { try { return json(res, 200, await zernio.posts({ status: qs2get(url, 'status'), profileId: qs2get(url, 'profileId'), limit: qs2get(url, 'limit') })); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/zernio/analytics') { try { return json(res, 200, await zernio.analytics({ accountId: qs2get(url, 'accountId'), platform: qs2get(url, 'platform') })); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/body') {
    const cached = ttlGet('body', 20000);
    if (cached) return json(res, 200, cached);
    const organs = {};
    const brainT0 = Date.now();
    try {
      const r = await fetch((process.env.OMNI_URL || 'http://siddhi-omniroute:20128') + '/v1/models', { headers: { Authorization: 'Bearer ' + (process.env.OMNI_API_KEY || '') }, signal: AbortSignal.timeout(5000) });
      organs.brain = { ok: r.ok, latency_ms: Date.now() - brainT0, model: process.env.OMNI_REASON_MODEL || 'sidhi-pool' };
    } catch (e) { organs.brain = { ok: false, latency_ms: Date.now() - brainT0, error: String(e.message).slice(0, 120) }; }
    organs.eyes = { ok: !!process.env.OMNI_API_KEY, model: process.env.OMNI_VISION_MODEL || 'auto/best-vision' };
    organs.ears = { ok: !!process.env.SARVAM_API_KEY, model: 'Sarvam Saaras v4' };
    organs.mouth = { ok: !!process.env.SARVAM_API_KEY, model: process.env.SARVAM_TTS_MODEL || 'bulbul:v4-flash' };
    try { const st = await require('./lib/browser').status(); organs.hands = { ok: !!(st && st.ok && st.steel), detail: st && st.ok ? { steel_browser: !!st.steel, cdp_ready: !!st.cdp_ready, sessions: st.sessions || 0 } : { error: String((st && st.error) || 'steel offline') } }; } catch (e) { organs.hands = { ok: false, detail: { error: String(e.message).slice(0, 120) } }; }
    try { const msgs = one(await q("select count(*) from siddhi_group_messages where created_at > now() - interval '24 hours'")); organs.nerves = { ok: true, detail: { group_msgs_24h: Number(msgs) || 0 } }; } catch { organs.nerves = { ok: false }; }
    return json(res, 200, ttlPut('body', { ok: true, organs }));
  }
  if (u === '/api/desktop/status') { try { return json(res, 200, await require('./lib/desktop').status()); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/desktop/shot') { try { return json(res, 200, await require('./lib/desktop').shot()); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/steel/start') {
    try {
      const BROWSER = require('./lib/browser');
      const st = await BROWSER.status();
      if (st && st.ok && st.steel) {
        /* steel alive — list or create a session so the viewer has something to load */
        let sessionId = null;
        try {
          const base = process.env.STEEL_URL || 'http://siddhi-steel:3000';
          const r = await fetch(base + '/v1/sessions');
          const j = await r.json().catch(() => ({}));
          const list = (j && j.sessions) || [];
          if (list.length) sessionId = list[0].id;
          else {
            const c = await fetch(base + '/v1/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dimensions: { width: 1600, height: 1000 } }) });
            const ck = await c.json().catch(() => ({}));
            sessionId = (ck && ck.id) || null;
          }
        } catch (e) { return json(res, 200, { ok: false, error: 'steel unreachable: ' + String(e.message).slice(0, 200) }); }
        return json(res, 200, { ok: true, steel: true, sessionId, cdp_ready: !!st.cdp_ready, open: '/agent/', note: 'Viewer is founder-restricted; if prompted, sign in with founder credentials in your browser.' });
      }
      return json(res, 200, { ok: false, error: 'steel offline', status: st });
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/web/status') { try { return json(res, 200, await require('./lib/browser').status()); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/brain/stats') { try { return json(res, 200, require('./lib/llm').getStats()); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/web/frame') { try { const r = await require('./lib/browser').screenshot(); if (r && r.ok) return json(res, 200, { ok: true, ts: Date.now(), url: r.url || '', jpeg: r.jpegBase64 }); return json(res, 200, { ok: false, error: (r && r.error) || 'no frame' }); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/web/read') { try { const r = await require('./lib/browser').read(); return json(res, 200, r); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  return json(res, 404, { error: 'not found' });
}
function qs2get(url, key) { try { return new URLSearchParams(String(url).split('?')[1] || '').get(key) || ''; } catch { return ''; } }

// ── handle POST ──
async function handlePost(url, req, res) {
  const u = url.split('?')[0];
  if (u === '/api/ops/heal-action') {
    const id = req.ownerIdentity || {};
    if (!id.canApprove) return json(res, 403, { ok: false, error: 'Admin or Super Admin approval is required for heal actions.' });
    let body = {};
    try { body = JSON.parse(await bodyText(req, 8 * 1024)); } catch { return json(res, 400, { ok: false, error: 'Invalid JSON.' }); }
    const action = String(body.action || '');
    if (action === 'probe_all') return json(res, 200, { ok: true, live: await selfHeal.runTick({ manual: true }) });
    if (action === 'reset_breakers') {
      const llm = require('./lib/llm');
      const r = llm.resetBreakers(body.model);
      await q(`insert into siddhi_heal_log(node, action, detail) values ('siddhi-omniroute', 'reset-breakers', 'cleared=${r.cleared} by ${qq(id.userId || id.ownerId || 'admin')}')`).catch(() => {});
      return json(res, 200, { ok: true, ...r });
    }
    if (action === 'flush_cache') {
      await redisCache.flushAllLocal();
      await q(`insert into siddhi_heal_log(node, action, detail) values ('siddhi-redis', 'flush-cache', 'cache flushed by ${qq(id.userId || id.ownerId || 'admin')}')`).catch(() => {});
      return json(res, 200, { ok: true, flushed: true });
    }
    if (action === 'restart_node') {
      const out = await selfHeal.requestNodeRestart(body.node, id.userId || id.ownerId || 'admin');
      return json(res, out.status || 200, out);
    }
    return json(res, 400, { ok: false, error: 'Unknown heal action.' });
  }
  if (u === '/api/omniroute/control') {
    const id = req.ownerIdentity || {};
    if (!id.canApprove) return json(res, 403, { ok: false, error: 'Admin or Super Admin access is required to modify OmniRoute lanes.' });
    let body = {};
    try { body = JSON.parse(await bodyText(req, 8 * 1024)); } catch { return json(res, 400, { ok: false, error: 'Invalid JSON.' }); }
    const llm = require('./lib/llm');
    const action = String(body.action || '');
    if (action === 'reset_breakers') return json(res, 200, { ok: true, ...llm.resetBreakers(body.model) });
    if (action === 'set_lane_model') {
      const r = llm.setLaneModel(body.lane, body.model);
      if (!r.ok) return json(res, 400, r);
      await q(`insert into siddhi_heal_log(node, action, detail) values ('siddhi-omniroute', 'lane-model', 'lane=${qq(r.lane)} primary=${qq(r.primary)} by ${qq(id.userId || 'admin')}')`).catch(() => {});
      return json(res, 200, r);
    }
    if (action === 'probe_lanes') {
      return json(res, 200, { ok: true, probes: await llm.probeLanes(), stats: llm.getStats() });
    }
    return json(res, 400, { ok: false, error: 'Unknown omniroute action.' });
  }
  if (u === '/api/owner/preferences') return ownerPrefsPost(req, res);
  if (u === '/api/workflows/run') {
    if (String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
      return json(res, 400, { ok: false, code: 'INVALID_JSON', error: 'Workflow runs require a JSON body.' });
    }
    let input;
    try { input = JSON.parse(await bodyText(req, 16 * 1024)); }
    catch { return json(res, 400, { ok: false, code: 'INVALID_JSON', error: 'Invalid or oversized workflow JSON body.' }); }
    try { return json(res, 200, await workflowRunner.run(input)); }
    catch (error) { return workflowError(res, error); }
  }
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  /* A file import arrives as normalized row batches from the browser parser — the only route allowed to be
     fat. The edge broker already caps it at 3 MB; this hop must not be smaller than what it forwards. */
  const bodyCap = u === '/api/crm/import/batch' ? 4 * 1024 * 1024
    : u === '/api/employees/save' ? 512 * 1024
      : u.includes('/api/voice/') ? 8 * 1024 * 1024
        : 64 * 1024;
  const raw = await bodyText(req, bodyCap);
  let params;
  if (ct.includes('application/json')) {
    try { params = JSON.parse(raw); } catch { params = {}; }
  } else if (ct.includes('multipart/form-data')) {
    // multipart form-data for voice uploads
    const boundary = ct.split('boundary=')[1];
    if (!boundary) return json(res, 400, { error: 'missing boundary' });
    const parts = raw.split('--' + boundary).filter(p => p.trim() && p !== '--');
    params = {};
    for (const part of parts) {
      const headerEnd = part.indexOf('\r\n\r\n');
      if (headerEnd === -1) continue;
      const headers = part.slice(0, headerEnd);
      const body = part.slice(headerEnd + 4).replace(/\r\n--$/, '').trim();
      const nameMatch = headers.match(/name="([^"]+)"/);
      const filenameMatch = headers.match(/filename="([^"]+)"/);
      if (nameMatch) {
        const name = nameMatch[1];
        if (filenameMatch) {
          // file upload
          params[name] = { filename: filenameMatch[1], data: body };
        } else {
          params[name] = body.trim();
        }
      }
    }
  } else {
    params = Object.fromEntries(new URLSearchParams(raw).entries());
  }
  const get = (k) => params[k];

  /* -- /internal/stage ------------------------------------------------------
     The ONLY write path the MCP bridge has for outbound / spend / publish
     actions. It never executes anything: it parks the call in
     siddhi_staged_ops so the owner's tap in SIDDHI -> Approvals is what makes
     it real (Tap Law). Guarded by HOOK_TOKEN, fail-closed when unset.        */
  if (u === '/internal/stage') {
    const tok = String(req.headers['x-hook-token'] || '');
    if (!process.env.HOOK_TOKEN || tok !== process.env.HOOK_TOKEN) {
      return json(res, 401, { error: 'unauthorized' });
    }
    const method = String(params.method || 'POST').toUpperCase();
    const path = String(params.path || '').trim().slice(0, 300);
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return json(res, 400, { error: 'method must be POST/PUT/PATCH/DELETE' });
    }
    if (!path.startsWith('/')) return json(res, 400, { error: 'path must be absolute' });
    if (path.startsWith('/internal/') || path.startsWith('/api/staged')) {
      return json(res, 400, { error: 'path is not stageable' });
    }
    const bodyJson = JSON.stringify(params.body && typeof params.body === 'object' ? params.body : {});
    const action = String(params.action || 'staged').slice(0, 80);
    const note = String(params.note || '').slice(0, 400);
    const persona = String(params.persona || 'mcp').slice(0, 60);
    const goal = String(params.goal || method + ' ' + path).slice(0, 300);
    try {
      const id = await qOne(`insert into siddhi_staged_ops (method, path, body, action, note, persona, goal, status, created_by)
        values ('${qq(method)}','${qq(path)}','${qq(bodyJson)}'::jsonb,'${qq(action)}','${qq(note)}','${qq(persona)}','${qq(goal)}','staged','mcp') returning id`);
      return json(res, 200, { ok: true, id: Number(id) || id, status: 'staged', method, path });
    } catch (e) {
      return json(res, 500, { error: 'stage failed', detail: String(e.message || e).slice(0, 300) });
    }
  }

  if (u === '/api/crm/sheets/preview' || u === '/api/crm/sheets/import') {
    /* Both verbs run the SAME mapping; preview never writes, import writes to the owner's own CRM.
       Nothing here sends, posts, publishes or spends, so no staged approval applies — but the owner
       still clicked "Import" for a write to happen. */
    const sheetArgs = (body) => {
      const link = String(body.url || body.spreadsheet_id || body.id || '').trim().slice(0, 400);
      if (!sheets.spreadsheetId(link)) return { error: 'Pick a spreadsheet from the list, or paste the full Google Sheet link.' };
      let mapping = body.mapping;
      if (typeof mapping === 'string') { try { mapping = JSON.parse(mapping.slice(0, 4000)); } catch (e) { mapping = null; } }
      const bound = {};
      if (mapping && typeof mapping === 'object') {
        for (const key of ['name', 'company', 'email', 'phone', 'role_title', 'stage', 'source', 'location', 'value', 'notes']) {
          const v = Number(mapping[key]);
          if (Number.isInteger(v) && v >= 0 && v < 120) bound[key] = v;
        }
      }
      return {
        url: link,
        tab: String(body.tab || '').trim().slice(0, 120),
        range: String(body.range || '').trim().slice(0, 80),
        default_stage: ['lead', 'qualified', 'proposal', 'won', 'lost'].indexOf(String(body.default_stage || '')) >= 0 ? String(body.default_stage) : 'lead',
        mapping: Object.keys(bound).length ? bound : null
      };
    };
    const args = sheetArgs(params);
    if (args.error) return json(res, 200, { ok: false, stage: 'input', error: args.error });
    const mode = u.endsWith('/import') ? 'import' : 'preview';
    /* Import runs as a job: a five-lakh-row sheet needs paced reads and thousand-row writes, which no
       request/response hop can hold. Preview stays synchronous — it only reads the opening slice. */
    if (mode === 'import' && (params.job === true || params.job === 1 || params.job === '1')) {
      return importer.startImport(SHEET_CTX, Object.assign({}, args, {
        url: args.url,
        total_rows: Number(params.total_rows) || null
      })).then((r) => json(res, 200, r))
        .catch((e) => {
          const why = String(e && e.message || e).slice(0, 300);
          console.log('sheets import could not start: ' + why);
          return json(res, 200, { ok: false, stage: 'job', error: why });
        });
    }
    return sheets.run(Object.assign({ ctx: SHEET_CTX, mode: mode }, args))
      .then((r) => { if (mode === 'import' && r && r.ok) analytics.refresh(); if (r && r.ok === false) console.log('sheets ' + mode + ' refused: ' + String(r.error || '').slice(0, 240)); return json(res, 200, r); })
      .catch((e) => {
        const why = String(e && e.message || e).slice(0, 300);
        console.log('sheets ' + mode + ' threw: ' + why);
        return json(res, 200, { ok: false, stage: mode, error: why });
      });
  }

  if (u === '/api/crm/sheets/job') {
    const act = String(params.action || '').trim().toLowerCase();
    const id = Number(params.id || params.job_id) || 0;
    if (!id) return json(res, 200, { ok: false, error: 'Name the import you mean.' });
    if (act === 'cancel') return importer.cancelJob(SHEET_CTX, id).then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
    if (act === 'resume' || act === 'pump') return importer.resumeJob(SHEET_CTX, id).then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
    return importer.pump(SHEET_CTX, id).then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
  }

  /* -- browser-parsed file import -------------------------------------------
     CSV/XLSX never crosses the SSH tunnel: the browser parses the file and pushes normalized
     row batches. The job row is the checkpoint, the tab is the cursor, so a refresh, a crash or a
     closed laptop costs one batch and nothing more. */
  const jsonish = (value) => {
    if (value && typeof value === 'object') return value;
    if (typeof value === 'string' && value.trim()) { try { return JSON.parse(value.slice(0, 2 * 1024 * 1024)); } catch { return null; } }
    return null;
  };
  if (u === '/api/crm/import/start') {
    return bulkfile.start(SHEET_CTX, Object.assign({}, params, { columns: jsonish(params.columns), mapping: jsonish(params.mapping) }))
      .then((r) => json(res, 200, r))
      .catch((e) => { const why = String(e && e.message || e).slice(0, 260); console.log('file import could not start: ' + why); return json(res, 200, { ok: false, error: why }); });
  }
  if (u === '/api/crm/import/batch') {
    return bulkfile.push(SHEET_CTX, Object.assign({}, params, { rows: jsonish(params.rows) }))
      .then((r) => json(res, 200, r))
      .catch((e) => { const why = String(e && e.message || e).slice(0, 300); console.log('file import batch threw: ' + why); return json(res, 200, { ok: false, error: why }); });
  }
  if (u === '/api/crm/import/end') {
    return bulkfile.end(SHEET_CTX, params)
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
  }

  /* -- bulk outreach campaigns ----------------------------------------------
     WhatsApp dispatches under the owner's single Start tap, paced, inside the lead engine's own
     cap/halt/session gates. Email and Instagram never leave here: they are parked in Approvals,
     because the Tap Law says a cold email goes out because the owner tapped that email. */
  if (u === '/api/crm/campaigns') {
    return campaigns.create(SHEET_CTX, Object.assign({}, params, {
      platforms: jsonish(params.platforms) || params.platforms,
      selection: jsonish(params.selection) || {},
      template: jsonish(params.template) || null,
      context: jsonish(params.context) || {}
    }))
      .then((r) => json(res, 200, r))
      .catch((e) => { const why = String(e && e.message || e).slice(0, 300); console.log('campaign create threw: ' + why); return json(res, 200, { ok: false, error: why }); });
  }
  if (u === '/api/crm/campaign') {
    const id = Number(params.id || params.campaign_id) || 0;
    const act = String(params.action || '').trim().toLowerCase();
    if (!id) return json(res, 200, { ok: false, error: 'Name the campaign you mean.' });
    if (act === 'update') return campaigns.rewrite(SHEET_CTX, id, Object.assign({}, params, { template: jsonish(params.template) || null, selection: jsonish(params.selection) || null, platforms: jsonish(params.platforms) || null }))
      .then((r) => json(res, 200, r)).catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
    if (act === 'delete') return campaigns.drop(SHEET_CTX, id)
      .then((r) => json(res, 200, r)).catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
    const move = { start: 'running', resume: 'running', pause: 'pausing', cancel: 'cancelling' }[act];
    if (!move) return json(res, 200, { ok: false, error: 'Unknown campaign action. Use start, pause, resume, cancel, update or delete.' });
    /* Starting a campaign is a send, so it needs the owner's own approval capability — a campaign row
       existing is never, on its own, permission for a message to leave. */
    if (move === 'running' && !ownerTapped(req)) return json(res, 403, { ok: false, error: 'Owner approval is required to start an outreach campaign.' });
    return campaigns.set(SHEET_CTX, id, move)
      .then((r) => json(res, 200, r))
      .catch((e) => { const why = String(e && e.message || e).slice(0, 300); console.log('campaign ' + act + ' threw: ' + why); return json(res, 200, { ok: false, error: why }); });
  }
  if (u === '/api/crm/autoreply') {
    if (!ownerTapped(req)) return json(res, 403, { ok: false, error: 'Owner approval is required to change auto-reply.' });
    return campaigns.setAutoreply(SHEET_CTX, Object.assign({}, params, {
      enabled: params.enabled === true || params.enabled === 'true' || params.enabled === '1',
      chat_ids: jsonish(params.chat_ids) || params.chat_ids
    }))
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
  }
  if (u === '/api/crm/outreach/pacing') {
    return campaigns.setPacing(SHEET_CTX, Object.assign({}, params, {
      apply_to_running: !(params.apply_to_running === false || params.apply_to_running === 'false' || params.apply_to_running === '0')
    }))
      .then((r) => json(res, 200, r))
      .catch((e) => json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 260) }));
  }

  if (u === '/api/waitlist') {
    if (get('_hp')) return json(res, 200, { ok: true, seat: 'received' });
    const business = String(get('business') || '').trim().slice(0, 120);
    const phone = matchDigits(get('phone')).slice(0, 15);
    const city = String(get('city') || '').trim().slice(0, 60);
    const urlIn = String(get('url') || '').trim().slice(0, 200);
    const source = String(get('source') || 'landing').trim().slice(0, 40);
    if (!business || phone.length < 6) return json(res, 400, { error: 'business + valid phone required' });
    const sql = `insert into siddhi_leads (business, phone, city, url, source) values ('${qq(business)}','${qq(phone)}','${qq(city)}','${qq(urlIn)}','${qq(source)}') returning id;`;
    return qOne(sql).then((id) => json(res, 200, { ok: true, seat: 'founding-pilot-requested', id: Number(id) || null }))
      .catch(() => json(res, 500, { error: 'storage unavailable' }));
  }

  if (u === '/api/employees') {
    return q("select slug, name, role, kind, description, tagline, lane_cls, skills::text, coalesce(avatar,''), builtin::text, voice_id, voice_lang, coalesce(eye::text,''), coalesce(gender,'neutral') from siddhi_employees where active order by builtin desc, id")
      .then((rows) => json(res, 200, { employees: parseEmps(rows), version: VERSION }))
      .catch(() => json(res, 200, { employees: [], version: VERSION }));
  }

  if (u === '/api/employees/save') {
    try {
      const result = await saveEmployee(params);
      ttlDelete('employees');
      return json(res, 200, result);
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (u === '/api/employees/delete') {
    const slug = clean(get('slug') || '', 80);
    try {
      const result = await deleteEmployee(slug);
      ttlDelete('employees');
      return json(res, 200, result);
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (u === '/api/assignments') {
    const qs = new URLSearchParams(url.split('?')[1] || '');
    const emp = clean(qs.get('employee') || '', 80);
    if (!emp) return json(res, 400, { error: 'employee required' });
    const open = q(`select id, title, detail, priority, coalesce(due_at::text,''), status from siddhi_assignments where employee_slug='${qq(emp)}' and status in ('queued','working') order by case priority when 'high' then 0 when 'normal' then 1 else 2 end, created_at desc limit 40`);
    const done = q(`select count(*) from siddhi_assignments where employee_slug='${qq(emp)}' and status='done'`);
    return Promise.all([open, done]).then(([rows, dc]) => json(res, 200, {
      assignments: (rows || '').split('\n').filter(Boolean).map((l) => { const p = l.split('|'); return { id: Number(p[0]), title: p[1], detail: p[2] || '', priority: p[3] || 'normal', due: p[4] || '', status: p[5] || 'queued' }; }),
      done_count: Number(dc) || 0
    })).catch(() => json(res, 500, { error: 'storage unavailable' }));
  }

  if (u === '/api/employees/save') {
    // already handled above
  }

  if (u === '/api/groups/create') return groupCreate(res, params);
  if (u === '/api/groups/rename') return groupUpdate(res, params, 'rename');
  if (u === '/api/groups/member_add') return groupUpdate(res, params, 'member_add');
  if (u === '/api/groups/member_remove') return groupUpdate(res, params, 'member_remove');
  if (u === '/api/groups/delete') return groupUpdate(res, params, 'delete');
  if (u === '/api/groups/send') return groupSend(res, params);

  if (u === '/api/assignments/add') {
    try {
      const result = await addAssignment(params);
      return json(res, 200, result);
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (u === '/api/assignments/update') {
    try {
      return json(res, 200, await editAssignment(params));
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (u === '/api/assignments/complete' || u === '/api/assignments/drop') {
    const id = Number(get('id'));
    if (!id) return json(res, 400, { error: 'id required' });
    const status = u === '/api/assignments/complete' ? 'done' : 'dropped';
    try {
      const result = await updateAssignment(id, status);
      return json(res, 200, result);
    } catch (e) {
      return json(res, 404, { error: e.message });
    }
  }

  if (u === '/api/rag/ingest' || u === '/api/rag/query' || u === '/api/rag/literag' || u === '/api/rag/deleteAll') {
    return json(res, 410, { error: 'RAG removed', gone: true });
  }

  if (u === '/api/voice/stt') {
    // Accept raw audio bytes or base64
    let audioBuf = null;
    if (ct.includes('multipart/form-data')) {
      // Already parsed above
      const filePart = params.file;
      if (filePart && filePart.data) {
        audioBuf = Buffer.from(filePart.data, 'binary');
      }
    } else if (raw.length > 0) {
      audioBuf = Buffer.from(raw, 'binary');
    }
    if (!audioBuf || audioBuf.length === 0) return json(res, 400, { error: 'audio required' });
    const rawLang = String((req.headers['x-lang'] || '')).toLowerCase();
    const preferSarvam = SARVAM_KEY && (rawLang === 'hi' || rawLang === 'hinglish');
    const sttChain = [];
    if (preferSarvam) sttChain.push('sarvam');
    if (DEEPGRAM_API_KEY) sttChain.push('deepgram');
    if (!preferSarvam && SARVAM_KEY) sttChain.push('sarvam');

    let text = '', engine = 'none';
    for (const provider of sttChain) {
      try {
        if (provider === 'deepgram' && DEEPGRAM_API_KEY) {
          const u = dgUsage();
          if (u.seconds < DG_DAILY_CAP_S) {
            const r = await fetch('https://api.deepgram.com/v1/listen?model=nova-3&language=multi&smart_format=true&punctuate=true', { method: 'POST', headers: { 'Authorization': 'Token ' + DEEPGRAM_API_KEY, 'Content-Type': 'audio/webm' }, body: audioBuf, signal: AbortSignal.timeout(30000) });
            const d = await r.json().catch(() => ({}));
            const alt = d && d.results && d.results.channels && d.results.channels[0] && d.results.channels[0].alternatives && d.results.channels[0].alternatives[0];
            text = String((alt && alt.transcript) || '').trim();
            if (text) { engine = 'deepgram:nova-3'; dgAdd(Number((d.metadata && d.metadata.duration) || 1) || 1); }
          }
        } else if (provider === 'sarvam' && SARVAM_KEY) {
          const fd = new FormData();
          fd.append('file', new Blob([audioBuf], { type: 'audio/webm' }), 'audio.webm');
          fd.append('model', 'saaras:v4');
          fd.append('language_code', rawLang === 'en' ? 'en-IN' : 'hi-IN');
          const r = await fetch('https://api.sarvam.ai/speech-to-text', { method: 'POST', headers: { 'api-subscription-key': SARVAM_KEY }, body: fd, signal: AbortSignal.timeout(25000) });
          const d = await r.json().catch(() => ({}));
          text = String(d.transcript || '').trim();
          if (text) engine = 'sarvam:saaras:v4';
        }
        if (text) break;
      } catch (e) { console.log('stt chain:' + provider + ' failed:', String(e.message).slice(0, 80)); }
    }
    if (!text) return json(res, 200, { ok: true, text: '', language: rawLang || 'hi', engine, note: 'no speech captured — speak louder or retry' });
    return json(res, 200, { ok: true, text, language: rawLang || (preferSarvam ? 'hi' : 'en'), engine });
  }

  if (u === '/api/voice/tts') {
    const text = String(get('text') || '').trim().slice(0, 1200);
    const lang = String(get('lang') || 'hi').toLowerCase();
    const engine = String(get('engine') || 'edge').toLowerCase();
    const voice = String(get('voice') || '').trim();
    const rate = String(get('rate') || '+0%').slice(0, 8);
    const pitch = String(get('pitch') || '+0Hz').slice(0, 8);
    if (!text) return json(res, 400, { error: 'text required' });
    try {
      if (engine === 'sarvam' && SARVAM_KEY) {
        const r = await fetch('https://api.sarvam.ai/text-to-speech', { method: 'POST', headers: { 'api-subscription-key': SARVAM_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, language_code: lang === 'en' ? 'en-IN' : 'hi-IN', model: SARVAM_TTS_MODEL, speaker: String(get('speaker') || SARVAM_TTS_SPEAKER), pace: Number(get('pace')) || 1.0, temperature: 0.65 }), signal: AbortSignal.timeout(45000) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !Array.isArray(d.audios) || !d.audios[0]) return json(res, 502, { error: 'sarvam tts failed: ' + String(d?.error?.message || r.status).slice(0, 200) });
        const buf = Buffer.from(d.audios[0], 'base64');
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
        return res.end(buf);
      }
      // Honor the requested engine first, then fall through (never a bare 502)
      const isHindiReq = lang === 'hi' || lang === 'hinglish';
      const attempts = [];
      if (engine === 'edge' || engine === 'sarvam' || engine === 'piper') attempts.push({ engine, voice: voice || (engine === 'edge' ? (isHindiReq ? 'hi-IN-SwaraNeural' : 'en-IN-NeerjaNeural') : '') });
      if (!attempts.length) attempts.push({ engine: 'edge', voice: voice || (isHindiReq ? 'hi-IN-SwaraNeural' : 'en-IN-NeerjaNeural') });
      attempts.push({ engine: 'edge', voice: isHindiReq ? 'hi-IN-SwaraNeural' : 'en-IN-NeerjaNeural' });
      const tried = [];
      for (const a of attempts) {
        try {
          const r = await fetch(VOICE_URL + '/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang, engine: a.engine, voice: a.voice, rate, pitch }), signal: AbortSignal.timeout(60000) });
          if (r.ok) {
            const b = Buffer.from(await r.arrayBuffer());
            res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': b.length, 'X-TTS-Engine': a.engine, 'Cache-Control': 'no-store' });
            return res.end(b);
          }
          tried.push(a.engine + ':' + r.status);
        } catch (e) { tried.push(a.engine + ':ERR'); }
      }
      return json(res, 502, { error: 'all tts engines failed', tried });
    } catch (e) { return json(res, 502, { error: 'tts chain error: ' + String(e.message).slice(0, 150) }); }
  }

  if (u === '/api/voice/converse') {
    const p = Object.fromEntries(new URLSearchParams(raw));
    const audioB64 = String(p.audio_base64 || '');
    const typedText = clean(p.text || '', 800);
    const persona = clean(p.persona || 'kalki', 40);
    const voiceId = clean(p.voice_id || 'edge:hi-IN-SwaraNeural', 80);
    const rawLang = String(p.lang || p.voice_lang || 'hi').toLowerCase();
    const voiceLang = ['hi', 'en', 'hinglish'].includes(rawLang) ? rawLang : 'hi';
    if (!audioB64 && !typedText) return json(res, 400, { error: 'audio_base64 or text required' });
    const t0 = Date.now();
    const buf = audioB64 ? Buffer.from(audioB64, 'base64') : null;

    /* ---- STT chain: typed text → Sarvam → local whisper.cpp → soft miss (browser STT) ---- */
    let transcript = typedText;
    let sttEngine = typedText ? 'owner:typed' : 'none';
    if (!transcript && buf && buf.length > 64) {
      const converseLang = String(p.lang || p.voice_lang || '').toLowerCase();
      const sarvamFirst = SARVAM_KEY && (converseLang === 'hi' || converseLang === 'hinglish');
      const runSttDeepgram = async () => {
        const u = dgUsage();
        if (u.seconds >= DG_DAILY_CAP_S) { console.log('deepgram daily cap reached · falling back'); return ''; }
        try {
          const r = await fetch('https://api.deepgram.com/v1/listen?model=nova-3&language=' + (converseLang === 'en' ? 'en-IN' : 'multi') + '&smart_format=true&punctuate=true&utterances=false&diarize=false', {
            method: 'POST',
            headers: { 'Authorization': 'Token ' + DEEPGRAM_API_KEY, 'Content-Type': 'audio/webm' },
            body: buf,
            signal: AbortSignal.timeout(30000)
          });
          const d = await r.json().catch(() => ({}));
          const alt = d && d.results && d.results.channels && d.results.channels[0] && d.results.channels[0].alternatives && d.results.channels[0].alternatives[0];
          const t2 = String((alt && alt.transcript) || '').trim();
          if (t2) { sttEngine = 'deepgram:nova-3'; dgAdd(Number((d.metadata && d.metadata.duration) || 1) || 1); console.log('deepgram stt used · duration_s=' + ((d.metadata && d.metadata.duration) || '?')); }
          return t2;
        } catch (e) { console.log('deepgram stt fallback:', e.message); return ''; }
      };
      const runSttSarvam = async () => {
        try {
          const fd = new FormData();
          fd.append('file', new Blob([buf], { type: 'audio/webm' }), 'audio.webm');
          fd.append('model', 'saaras:v4');
          fd.append('language_code', converseLang === 'en' ? 'en-IN' : 'hi-IN');
          const r = await fetch('https://api.sarvam.ai/speech-to-text', { method: 'POST', headers: { 'api-subscription-key': SARVAM_KEY }, body: fd, signal: AbortSignal.timeout(25000) });
          const d = await r.json().catch(() => ({}));
          const t2 = String(d.transcript || '').trim();
          if (t2) sttEngine = 'sarvam:saaras:v4';
          return t2;
        } catch (e) { console.log('sarvam stt fallback:', e.message); return ''; }
      };
      if (sarvamFirst) {
        transcript = await runSttSarvam();
        if (!transcript && DEEPGRAM_API_KEY) transcript = await runSttDeepgram();
      } else {
        if (DEEPGRAM_API_KEY) transcript = await runSttDeepgram();
        if (!transcript && SARVAM_KEY) transcript = await runSttSarvam();
      }

    }
    if (!transcript) {
      return json(res, 200, { ok: true, transcript: '', reply: '', need_text: true, stt: sttEngine, tts: 'none', voice_id: voiceId, audio_wav_base64: null, hint: 'no speech captured — browser STT fallback', took_ms: Date.now() - t0 });
    }

    /* ---- Brain: same context source as chat ---- */
    let reply = '', brainProvider = 'local-rules';
    try {
      const br = await fetch('http://127.0.0.1:3100/api/brain/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: transcript, persona, conversation_id: String(p.conversation_id || persona) }), signal: AbortSignal.timeout(60000) });
      const bd = await br.json();
      reply = String(bd.reply || '').trim() || 'I am here — say that again?';
      brainProvider = bd.provider || 'local-rules';
    } catch (e) {
      reply = 'I lost the brain for a second — repeat that?';
      brainProvider = 'fallback';
    }

    /* ---- TTS chain: requested engine → edge → piper → chatterbox → sarvam → browser ---- */
    /* language-aware chain: native Sarvam for hi/hinglish (free), free Edge for English. Requested engine honored first. */
    const chain = [];
    const m = /^(edge|piper|chatterbox|sarvam):(.+)$/.exec(voiceId);
    if (m) chain.push({ engine: m[1], voice: m[2] });
    const isHindi = voiceLang === 'hi' || voiceLang === 'hinglish';
    if (isHindi) {
      if (SARVAM_KEY) chain.push({ engine: 'sarvam', voice: SARVAM_TTS_SPEAKER });
      chain.push({ engine: 'edge', voice: 'hi-IN-SwaraNeural' });
    } else {
      if (SARVAM_KEY) chain.push({ engine: 'sarvam', voice: SARVAM_TTS_SPEAKER });
      chain.push({ engine: 'edge', voice: 'en-IN-NeerjaNeural' });
    }
    const seen = new Set();
    let audioOut = null, ttsEngine = 'browser', ttsErrors = [];
    for (const cand of chain) {
      const key = cand.engine + ':' + cand.voice;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        if (cand.engine === 'sarvam') {
          if (!SARVAM_KEY) continue;
          const r = await fetch('https://api.sarvam.ai/text-to-speech', { method: 'POST', headers: { 'api-subscription-key': SARVAM_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: reply, language_code: voiceLang === 'en' ? 'en-IN' : 'hi-IN', model: SARVAM_TTS_MODEL, speaker: cand.voice, pace: Number(p.pace) || 1.0, temperature: 0.65 }), signal: AbortSignal.timeout(30000) });
          const d = await r.json().catch(() => ({}));
          if (Array.isArray(d.audios) && d.audios[0]) { audioOut = d.audios[0]; ttsEngine = 'sarvam:' + cand.voice; break; }
          ttsErrors.push('sarvam:' + r.status);
        } else if (cand.engine === 'chatterbox') {
          const r = await fetch(CHATTERBOX_URL + '/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: reply, exaggeration: 0.6, lang: voiceLang }), signal: AbortSignal.timeout(30000) });
          if (r.ok) { audioOut = Buffer.from(await r.arrayBuffer()).toString('base64'); ttsEngine = 'chatterbox'; break; }
          ttsErrors.push('chatterbox:' + r.status);
        } else {
          const body = cand.engine === 'edge'
            ? { text: reply, lang: voiceLang === 'en' ? 'en' : 'hi', engine: 'edge', voice: cand.voice, rate: String(p.rate || '+0%'), pitch: String(p.pitch || '+0Hz') }
            : { text: reply, lang: voiceLang === 'en' ? 'en' : 'hi', engine: 'piper', voice: cand.voice, rate: '+0%', pitch: '+0Hz' };
          const r = await fetch(VOICE_URL + '/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
          if (r.ok) { audioOut = Buffer.from(await r.arrayBuffer()).toString('base64'); ttsEngine = cand.engine + ':' + cand.voice; break; }
          ttsErrors.push(cand.engine + ':' + r.status);
        }
      } catch (e) { ttsErrors.push(cand.engine + ':ERR'); }
    }
    return json(res, 200, { ok: true, transcript, reply, provider: brainProvider, stt: sttEngine, tts: ttsEngine, voice_id: voiceId, audio_wav_base64: audioOut, audio_fallback: audioOut ? null : 'browser-tts', tts_errors: ttsErrors.slice(0, 5), took_ms: Date.now() - t0 });
  }

  /* -- SIDDHI CONNECT — the same registry, the same button, the same result -- */
  if (u === '/api/connect/start') {
    try {
      const host = String((req.headers && req.headers.host) || '').replace(/^https?:\/\//, '');
      const callbackUrl = connectReturnUrl(req, params.key);
      const r = await connect.start(q, params.key, {
        origin: appOrigin(req) || 'https://' + host, host,
        shop: params.shop,
        profileId: params.profileId,
        wpMode: params.wpMode,
        scopes: params.scopes,
        userId: 'siddhi-owner',
        callbackUrl
      });
      return json(res, 200, r);
    } catch (e) { return json(res, 200, { ok: false, kind: 'error', error: String(e.message).slice(0, 300) }); }
  }
  if (u === '/api/connect/verify') { try { const r = await connect.verify(q, params.key); analytics.refresh(); return json(res, 200, r); } catch (e) { return json(res, 200, { ok: false, stage: 'error', error: String(e.message).slice(0, 200) }); } }
  /* Provider-held credentials stay provider-side. Professional mail is the
     exception: SMTP access is verified and encrypted at rest before it is saved. */
  if (u === '/api/connect/credentials') {
    try { return json(res, 200, await connect.credentials(q, params.key, params.values || {}, { host: String((req.headers && req.headers.host) || ''), profileId: params.profileId, userId: 'siddhi-owner' })); }
    catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/connect/revoke') { try { const r = await connect.revoke(q, params.key, params.accountId || params.account_id); analytics.refresh(); return json(res, 200, r); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/connect/prune') { try { const r = await connect.prune(q); analytics.refresh(); return json(res, 200, r); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u.startsWith('/api/media/') || u.startsWith('/api/content/')) { const s = await studio.handlePost(u, params, req, res); if (s !== false) return; }
  const pHandled = await agent.handlePost(u, params, req, res);
  if (pHandled !== false) return;

  if (u === '/api/google/callback') {
    try {
      let code = String(params.code || '').trim();
      const url = String(params.url || '').trim();
      if (!code && url) { const m = url.match(/[?&]code=([^&]+)/); if (m) code = decodeURIComponent(m[1]); }
      return json(res, 200, await google.callback(q, code, params.state));
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 250) }); }
  }
  if (u === '/api/google/disconnect') { try { return json(res, 200, await google.disconnect(q)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/zernio/draft-post') { try { return json(res, 200, await zernio.draftPost(params)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 300) }); } }
  if (u === '/api/email/send') {
    const workspaceSafety = require('./lib/workspace.cjs');
    const recipients = workspaceSafety.emailRecipients({ to: params.recipients || params.to });
    const subject = String(params.subject || '').trim();
    const body = String(params.body || '').trim();
    if (!recipients.length || recipients.length > 100) return json(res, 200, { ok: false, error: 'Enter 1 to 100 valid, unique email recipients. Nothing was staged.' });
    if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) return json(res, 200, { ok: false, error: 'Enter a subject of 1 to 200 characters on one line.' });
    if (!body || body.length > 20000) return json(res, 200, { ok: false, error: 'Enter an email body of 1 to 20,000 characters.' });
    const payload = { recipients, subject, body };
    if ((req.ownerIdentity || {}).authType !== 'operation') {
      const note = recipients.length + ' recipient' + (recipients.length === 1 ? '' : 's') + ' · ' + subject + ' · sends only after approval';
      try {
        const r = await q(`insert into siddhi_staged_ops (method,path,body,action,note,persona,goal,status,created_by) values ('POST','/api/email/send','${qq(JSON.stringify(payload))}'::jsonb,'send-email','${qq(note)}','kalki','${qq(subject.slice(0, 280))}','staged','owner') returning id`);
        const id = Number(String(r).trim().split('\n')[0]) || 0;
        return json(res, 200, { ok: true, staged: true, id, needs_tap: true, message: 'Held in Approvals — nothing sends until you tap Approve.' });
      } catch { return json(res, 200, { ok: false, error: 'The email draft could not be staged. Nothing will send.' }); }
    }
    const mail = require('./lib/mail.cjs');
    const professional = await mail.activeAccount(q).catch(() => null);
    if (professional) {
      try { return json(res, 200, await mail.sendEmails(q, payload)); }
      catch { return json(res, 200, { ok: false, sent: 0, error: 'Professional mail did not confirm the send. Check Approvals before retrying.' }); }
    }
    try { return json(res, 200, await google.sendEmails(q, payload)); }
    catch { return json(res, 200, { ok: false, sent: 0, error: 'Gmail did not confirm the send. Check Approvals before retrying.' }); }
  }
  /* Publish is Tap-Law staged, never executed straight from the browser. The only way past this
     line into the real provider is the loopback replay that carries the signed operation
     capability minted when the owner taps Approve — ownerAuth marks that call authType
     'operation', and a browser cannot forge it (it is HMAC'd and single-use). */
  if (u === '/api/zernio/publish') {
    const identity = req.ownerIdentity || {};
    if (identity.authType === 'operation') {
      try { return json(res, 200, await zernio.publishNow(params)); }
      catch (e) { return json(res, 200, { ok: false, published: false, error: String(e.message).slice(0, 300) }); }
    }
    try {
      const content = String(params.content || '').trim().slice(0, 6000);
      const raw = Array.isArray(params.platforms) ? params.platforms : [];
      const platforms = raw.filter(p => p && p.platform).map(p => ({ platform: String(p.platform).toLowerCase().slice(0, 30), accountId: String(p.accountId || '').slice(0, 60) }));
      if (!content) return json(res, 200, { ok: false, error: 'Write the post first.' });
      if (!platforms.length) return json(res, 200, { ok: false, error: 'Pick at least one connected account.' });
      const when = params.scheduledFor ? String(params.scheduledFor).slice(0, 40) : '';
      const body = JSON.stringify({ content, platforms, scheduledFor: when || null, title: String(params.title || '').slice(0, 120) });
      const note = platforms.map(p => p.platform).join(', ') + ' · ' + (when ? 'scheduled ' + when : 'as soon as you tap Approve');
      const r = await q(`insert into siddhi_staged_ops (method, path, body, action, note, persona, goal, status, created_by) values ('POST', '/api/zernio/publish', '${qq(body)}'::jsonb, 'publish-post', '${qq(note)}', '${qq(clean(String(params.persona || 'kalki'), 20))}', '${qq(content.slice(0, 280))}', 'staged', 'owner') returning id`);
      const id = Number(String(r).trim().split('\n')[0]) || 0;
      return json(res, 200, { ok: true, staged: true, id, needs_tap: true, message: 'Held in Approvals — nothing is live until you tap Approve.' });
    } catch (e) { return json(res, 200, { ok: false, error: 'Could not stage: ' + String(e.message).slice(0, 200) }); }
  }
  /* Caption generation is read-only: it costs a model call and touches no channel. */
  if (u === '/api/compose/variants') { try { return json(res, 200, await require('./lib/compose').variants(params)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/zernio/connect') { try { const base = appOrigin(req); const cb = connectReturnUrl(req, 'zernio:' + String(params.platform || '').toLowerCase().trim()); return json(res, 200, await zernio.connect(String(params.platform || '').toLowerCase().trim(), { origin: base || ('https://' + String(req.headers && req.headers.host || '').trim()), callbackUrl: cb })); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/zernio/disconnect') { try { return json(res, 200, await zernio.disconnect(String(params.accountId || params.account_id || ''))); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/composio/status') { try { return json(res, 200, await composio.status()); } catch (e) { return json(res, 200, { configured: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/health/zernio' || u === '/api/health/zernio') {
    const t0 = Date.now();
    try {
      const st = await zernio.status();
      return json(res, st.configured && st.reachable ? 200 : 503, { ok: !!(st.configured && st.reachable), configured: !!st.configured, reachable: !!st.reachable, latencyMs: Date.now() - t0, error: st.error || st.note });
    } catch (e) { return json(res, 503, { ok: false, latencyMs: Date.now() - t0, error: String(e.message).slice(0, 140) }); }
  }
  if (u === '/health/composio' || u === '/api/health/composio') {
    const t0 = Date.now();
    try {
      const st = await composio.status();
      return json(res, st.configured && st.reachable ? 200 : 503, { ok: !!(st.configured && st.reachable), configured: !!st.configured, reachable: !!st.reachable, latencyMs: Date.now() - t0, error: st.error || st.note });
    } catch (e) { return json(res, 503, { ok: false, latencyMs: Date.now() - t0, error: String(e.message).slice(0, 140) }); }
  }
  if (u === '/api/ops/self-heal') {
    try { return json(res, 200, await selfHeal.snapshot()); }
    catch (e) { return json(res, 500, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/omniroute/overview') {
    try {
      const llm = require('./lib/llm');
      const stats = llm.getStats();
      const force = qs2get(url, 'refresh') === '1';
      let gw = !force ? await redisCache.getJson('omni:models') : null;
      if (!gw) {
        gw = await llm.listGatewayModels(force);
        if (gw && gw.ok) await redisCache.setJson('omni:models', gw, 60);
      }
      let dbUsage = [];
      try {
        const rowsRaw = String(await q(`select json_build_object('model',coalesce(model,'unknown'),'calls',count(*),'ok',count(*) filter (where ok),'fail',count(*) filter (where not ok),'tokens',coalesce(sum(tokens),0),'avgMs',coalesce(round(avg(nullif((meta->>'ms')::numeric,0))),0))::text from siddhi_usage_log where created_at > now() - interval '24 hours' group by 1 order by 2 desc limit 12`)).trim();
        dbUsage = rowsRaw ? rowsRaw.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
      } catch {}
      return json(res, 200, { ok: true, ...stats, primary: llm.LANE_PRIMARY, gateway: gw, dbUsage24h: dbUsage, redis: redisCache.stats() });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/integrations/overview') {
    const force = qs2get(url, 'refresh') === '1';
    const uid = (req.ownerIdentity && req.ownerIdentity.user && req.ownerIdentity.user.username && req.ownerIdentity.user.username !== 'owner')
      ? 'siddhi-' + req.ownerIdentity.user.username : undefined;
    const cacheKey = 'integrations:overview:' + (uid || 'owner');
    if (!force) {
      const hit = await redisCache.getJson(cacheKey);
      if (hit) return json(res, 200, { ...hit, cached: true });
    }
    try {
      const hooksMod = require('./lib/hooks');
      const [zSt, zUse, zAcc, zHealth, cSt, cAcc, cTk, hHealth, hStats] = await Promise.all([
        zernio.status().catch(() => ({ configured: false, reachable: false })),
        zernio.usage().catch(() => ({ ok: false })),
        zernio.accounts().catch(() => ({ ok: false, accounts: [] })),
        typeof zernio.accountsHealth === 'function' ? zernio.accountsHealth().catch(() => null) : Promise.resolve(null),
        composio.status().catch(() => ({ configured: false, reachable: false })),
        composio.connectedAccounts(uid).catch(() => ({ ok: false, accounts: [] })),
        composio.toolkits('', 40).catch(() => ({ ok: false, toolkits: [] })),
        hooksMod.health().catch(() => ({ ok: false })),
        hooksMod.stats({ days: 7 }).catch(() => ({ ok: false }))
      ]);
      const payload = {
        ok: true,
        fetchedAt: new Date().toISOString(),
        zernio: {
          status: zSt,
          usage: zUse && zUse.usage ? zUse.usage : null,
          accounts: (zAcc && zAcc.accounts) || [],
          accountsHealth: zHealth,
          webhooks: { health: hHealth, stats: hStats }
        },
        composio: {
          status: cSt,
          userId: uid || 'siddhi-owner',
          connectedAccounts: (cAcc && cAcc.accounts) || [],
          toolkitsSample: ((cTk && cTk.toolkits) || []).slice(0, 24)
        },
        redis: redisCache.stats()
      };
      await redisCache.setJson(cacheKey, payload, 25);
      return json(res, 200, payload);
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/composio/search') {
    const query = qs2get(url, 'q');
    const toolkit = qs2get(url, 'toolkit');
    const limit = Math.min(Number(qs2get(url, 'limit')) || 10, 24);
    try {
      if (toolkit) {
        const resTools = await composio.tools({ toolkit, query: query || undefined, limit: Math.min(limit, 10) });
        return json(res, 200, resTools);
      }
      const resTk = await composio.toolkits(query || '', limit);
      return json(res, 200, resTk);
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), toolkits: [], tools: [] }); }
  }
  if (u === '/api/composio/toolkits') { const s = qs2get(url, 'search'); const l = qs2get(url, 'limit'); const ckey = 'toolkits:' + s + ':' + (l || 40); const cached = ttlGet(ckey, 300000) || await redisCache.getJson(ckey); if (cached) return json(res, 200, cached); try { const out = await composio.toolkits(s, l ? Number(l) : 40); if (out && out.ok) await redisCache.setJson(ckey, out, 300); return json(res, 200, ttlPut(ckey, out)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), toolkits: [] }); } }
  if (u === '/api/composio/accounts') { const uid = qs2get(url, 'userId'); try { return json(res, 200, await composio.connectedAccounts(uid)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200), accounts: [] }); } }
  if (u === '/api/composio/connect') { try { const uid = String(params.userId || params.user_id || 'siddhi-owner'); const tk = String(params.toolkit || '').toLowerCase().trim(); const fallback = connectReturnUrl(req, 'composio:' + tk); const given = String(params.callbackUrl || params.callback_url || ''); const cb = (fallback && given.indexOf(fallback.split('?')[0]) === 0) ? given : fallback; const r = await composio.connectLink(uid, tk, cb); return json(res, 200, r); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/composio/disconnect') { try { return json(res, 200, await composio.disconnect(String(params.accountId || params.account_id || ''))); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/composio/execute') {
    const toolSlug = String(params.toolSlug || params.tool_slug || '').trim();
    const args = params.args && typeof params.args === 'object' && !Array.isArray(params.args) ? params.args : {};
    if (!/^[A-Za-z0-9_]{1,120}$/.test(toolSlug)) return json(res, 400, { ok: false, error: 'A valid Composio tool slug is required.' });
    if ((req.ownerIdentity || {}).authType === 'operation') {
      try { return json(res, 200, await composio.executeTool(toolSlug, args, 'siddhi-owner')); }
      catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); }
    }
    try {
      const body = JSON.stringify({ toolSlug, args });
      const note = 'Composio ' + toolSlug + ' · waiting for owner approval';
      const id = await qOne(`insert into siddhi_staged_ops (method, path, body, action, note, persona, goal, status, created_by) values ('POST', '/api/composio/execute', '${qq(body)}'::jsonb, '${qq('composio-' + toolSlug.slice(0, 60))}', '${qq(note)}', 'kalki', '${qq('Composio ' + toolSlug)}', 'staged', 'owner') returning id`);
      return json(res, 200, { ok: true, staged: true, id: Number(id) || id, needs_tap: true, message: 'Held in Approvals — nothing is executed unless you tap Approve.' });
    } catch (e) { return json(res, 200, { ok: false, error: 'Could not stage: ' + String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/composio/status') { try { return json(res, 200, await composio.status()); } catch (e) { return json(res, 200, { configured: false, error: String(e.message).slice(0, 200) }); } }
  /* omnichannel hub: stage a direct-message reply — NEVER sends from here; the owner's tap
     in Approvals is what executes. The staged row carries the REAL replayable route
     (/api/omni/reply) and every field that route needs, because executeStaged only replays
     paths starting with /api/ back into this process over loopback. A conversation id is
     mandatory for delivery — without one nothing can be sent to that thread, so we refuse to
     stage rather than park an op that could never execute. */
  if (u === '/api/omni/stage') {
    try {
      const accountId = clean(String(params.accountId || ''), 40);
      const bodyRaw = String(params.body || params.text || '').slice(0, 3000);
      const platform = clean(String(params.platform || 'unknown'), 30);
      const to = clean(String(params.to || ''), 120);
      const conversationId = clean(String(params.conversationId || params.threadId || ''), 160);
      if (!bodyRaw.trim()) return json(res, 200, { ok: false, error: 'Write the reply first.' });
      if (!conversationId) return json(res, 200, { ok: false, error: 'Open the conversation you want to reply in — a reply without a thread has nowhere to go, so it was not staged.' });
      const action = 'omni-reply-' + platform;
      const note = 'Reply to ' + (to || ('channel ' + accountId.slice(0, 8))) + ' · ' + platform;
      const body = JSON.stringify({ platform, accountId, to, conversationId, message: bodyRaw, created: 'owner' });
      const r = await q(`insert into siddhi_staged_ops (method, path, body, action, note, persona, goal, status, created_by) values ('POST', '/api/omni/reply', '${qq(body)}'::jsonb, '${qq(action)}', '${qq(note)}', 'kalki', '${qq('Omni reply via ' + platform)}', 'staged', 'owner') returning id`);
      const id = Number(String(r).trim().split('\n')[0]) || 0;
      if (!id) return json(res, 200, { ok: false, error: 'The reply was not saved in Approvals. Nothing will send — please try again.' });
      return json(res, 200, { ok: true, id, staged: true, path: '/api/omni/reply', message: 'Held in Approvals — nothing sends until you tap Approve.' });
    } catch (e) { return json(res, 200, { ok: false, error: 'Could not stage this reply: ' + String(e.message).slice(0, 200) }); }
  }
  /* The replay target for a tapped omni reply. Tap Law: the channel call runs ONLY for the
     single-use, HMAC'd operation capability that executeStaged mints from the owner's tap
     (authType 'operation'). Any other caller — browser or internal service token alike — gets
     the text back as a manual draft and no network call is made. */
  if (u === '/api/omni/reply') {
    const identity = req.ownerIdentity || {};
    const message = String(params.message || params.body || '').slice(0, 2000);
    const conversationId = clean(String(params.conversationId || ''), 160);
    const accountId = clean(String(params.accountId || ''), 40);
    if (!message.trim() || !conversationId) {
      return json(res, 200, { ok: false, delivered: false, error: 'A conversation and the reply text are both required — nothing was sent.' });
    }
    if (identity.authType !== 'operation') {
      return json(res, 200, { ok: false, delivered: false, manual_draft: true, message: 'This reply is being held for your tap in Approvals — SIDDHI did not send it.' });
    }
    try {
      const r = await zernio.inboxSend(conversationId, accountId, message);
      const ok = !!(r && r.ok);
      /* The channel client reports its receipt in `message` — use exactly what it stated. */
      const receipt = ok ? String(r.message || '').slice(0, 120) : '';
      return json(res, 200, {
        ok, delivered: ok, sent: ok,
        messageId: receipt || null,
        status: r.status == null ? null : Number(r.status),
        error: ok ? null : String((r && (r.error || r.message)) || 'The channel did not accept this reply.').slice(0, 300)
      });
    } catch (e) {
      return json(res, 200, { ok: false, delivered: false, error: 'Your reply could not be delivered: ' + String(e.message).slice(0, 200) });
    }
  }
  if (u === '/api/desktop/open') { try { const url = String(params.url || ''); const r = await require('./lib/desktop').open(url); if (r && r.ok) LAST_DESKTOP_URL = url; return json(res, 200, r); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/desktop/click') { try { return json(res, 200, await require('./lib/desktop').click(Number(params.x) || 0, Number(params.y) || 0, Number(params.button) || 1)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/desktop/type') { try { return json(res, 200, await require('./lib/desktop').type(String(params.text || '').slice(0, 2000))); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/desktop/key') { try { return json(res, 200, await require('./lib/desktop').key(String(params.keys || '').slice(0, 60))); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/desktop/scroll') { try { return json(res, 200, await require('./lib/desktop').scroll(Number(params.dy) || 400)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/desktop/exec') {
    try {
      const c = String(params.cmd || '').trim();
      if (!c) return json(res, 200, { ok: false, error: 'cmd required' });
      if (!scratchCmdOk(c)) return json(res, 200, { ok: false, error: 'blocked by Tap Law: writes limited to /root/site, /root/app and /tmp (read-only elsewhere)' });
      return json(res, 200, await require('./lib/desktop').exec(c));
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/desktop/command') {
    try {
      const text = String(params.text || '').trim().slice(0, 1200);
      if (!text) return json(res, 200, { ok: false, error: 'text required' });
      const commander = require('./lib/commander');
      const DESK = require('./lib/desktop');
      const context = { url: LAST_DESKTOP_URL || '', title: '' };
      const p = await commander.plan(text, 'desktop', context);
      if (!p.ok) return json(res, 200, p);
      const log = [];
      for (const a of p.actions) {
        let r = null, info = '';
        try {
          if (a.do === 'open') { r = await DESK.open(a.url); LAST_DESKTOP_URL = a.url; }
          else if (a.do === 'click') r = await DESK.click(a.x, a.y);
          else if (a.do === 'type') r = await DESK.type(a.text);
          else if (a.do === 'key') r = await DESK.key(a.keys);
          else if (a.do === 'scroll') r = await DESK.scroll(a.dy);
          else if (a.do === 'exec') r = scratchCmdOk(a.cmd || '') ? await DESK.exec(a.cmd) : { ok: false, error: 'blocked by Tap Law: writes limited to /root/site, /root/app and /tmp (read-only elsewhere)' };
          else if (a.do === 'wait') { await new Promise((r2) => setTimeout(r2, a.ms || 300)); r = { ok: true }; }
          else if (a.do === 'read') { r = { ok: true, note: 'the Linux window is visual — ask /api/eyes/ask to read what is on it' }; }
          else if (a.do === 'say') { r = { ok: true, said: a.text }; }
          info = String((r && (r.error || r.out || r.url || r.said || r.note)) || '').slice(0, 240);
          log.push({ do: a.do, detail: String(a.url || a.text || a.keys || a.cmd || (a.x != null ? a.x + ',' + a.y : '')).slice(0, 200), ok: !r || r.ok !== false, info });
        } catch (e) { log.push({ do: a.do, ok: false, info: String(e && e.message || e).slice(0, 200) }); }
      }
      return json(res, 200, { ok: true, say: p.say, count: log.length, log });
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 300) }); }
  }
  if (u === '/api/steel/start') {
    try {
      const BROWSER = require('./lib/browser');
      const st = await BROWSER.status();
      if (st && st.ok && st.steel) {
        let sessionId = null;
        try {
          const base = process.env.STEEL_URL || 'http://siddhi-steel:3000';
          const r = await fetch(base + '/v1/sessions');
          const j = await r.json().catch(() => ({}));
          const list = (j && j.sessions) || [];
          if (list.length) sessionId = list[0].id;
          else {
            const c = await fetch(base + '/v1/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dimensions: { width: 1600, height: 1000 } }) });
            const ck = await c.json().catch(() => ({}));
            sessionId = (ck && ck.id) || null;
          }
        } catch (e) { return json(res, 200, { ok: false, error: 'steel unreachable: ' + String(e.message).slice(0, 200) }); }
        return json(res, 200, { ok: true, steel: true, sessionId, cdp_ready: !!st.cdp_ready, open: '/agent/' });
      }
      return json(res, 200, { ok: false, error: 'steel offline' });
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/web/open') { try { return json(res, 200, await require('./lib/browser').open(String(params.url || ''))); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/web/act') {
    try {
      const BROWSER = require('./lib/browser');
      const a = String(params.action || '').toLowerCase();
      if (a === 'click') return json(res, 200, params.selector ? await BROWSER.clickSelector(params.selector) : await BROWSER.click(Number(params.x) || 0, Number(params.y) || 0, params.button));
      if (a === 'type') return json(res, 200, await BROWSER.type(String(params.text || '').slice(0, 2000)));
      if (a === 'key' || a === 'press') return json(res, 200, await BROWSER.press(String(params.keys || 'Return').slice(0, 40)));
      if (a === 'scroll') return json(res, 200, await BROWSER.scroll(Number(params.dy) || 400));
      if (a === 'read') return json(res, 200, await BROWSER.read());
      if (a === 'eval') return json(res, 200, await BROWSER.evalJs(String(params.js || '').slice(0, 1500)));
      return json(res, 200, { ok: false, error: 'unknown action' });
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); }
  }
  if (u === '/api/web/command') {
    try {
      const text = String(params.text || '').trim().slice(0, 1200);
      if (!text) return json(res, 200, { ok: false, error: 'text required' });
      const commander = require('./lib/commander');
      const BROWSER = require('./lib/browser');
      const st = await BROWSER.status().catch(() => null);
      const context = { url: (st && st.url) || '', title: (st && st.title) || '' };
      const p = await commander.plan(text, 'web', context);
      if (!p.ok) return json(res, 200, p);
      const log = [];
      let readText = '';
      for (const a of p.actions) {
        let r = null, info = '';
        try {
          if (a.do === 'open') r = await BROWSER.open(a.url);
          else if (a.do === 'click') r = a.selector ? await BROWSER.clickSelector(a.selector) : await BROWSER.click(a.x, a.y);
          else if (a.do === 'type') r = await BROWSER.type(a.text);
          else if (a.do === 'key') r = await BROWSER.press(a.keys);
          else if (a.do === 'scroll') r = await BROWSER.scroll(a.dy);
          else if (a.do === 'read') { r = await BROWSER.read(); if (r && r.text) readText = String(r.text).slice(0, 12000); }
          else if (a.do === 'wait') { await new Promise((r2) => setTimeout(r2, a.ms || 300)); r = { ok: true }; }
          else if (a.do === 'say') r = { ok: true, said: a.text };
          if (r && r.text) info = String(r.text).slice(0, 400);
          else info = String((r && (r.error || r.url || r.title || r.said || '')) || '').slice(0, 240);
          log.push({ do: a.do, detail: String(a.url || a.text || a.keys || a.selector || (a.x != null ? a.x + ',' + a.y : '')).slice(0, 200), ok: !r || r.ok !== false, info });
        } catch (e) { log.push({ do: a.do, ok: false, info: String(e && e.message || e).slice(0, 200) }); }
      }
      if (readText) {
        try {
          const final = await commander.summarizeReading(text, readText, context.url, context.title);
          if (final) log.push({ do: 'say', detail: 'answer', ok: true, info: String(final).slice(0, 400) });
        } catch {}
      }
      return json(res, 200, { ok: true, say: p.say, count: log.length, log });
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 300) }); }
  }
  if (u === '/api/web/close') { try { return json(res, 200, await require('./lib/browser').close()); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/web/scrape') { try { const url = String(params.url || '').trim(); if (!/^https?:\/\//i.test(url)) return json(res, 200, { ok: false, error: 'http(s) url required' }); return json(res, 200, await require('./lib/browser').scrape(url)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/web/pdf') { try { const url = String(params.url || '').trim(); if (!/^https?:\/\//i.test(url)) return json(res, 200, { ok: false, error: 'http(s) url required' }); return json(res, 200, await require('./lib/browser').pdf(url)); } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); } }
  if (u === '/api/eyes/ask') {
    try {
      const question = String(params.question || '').trim().slice(0, 1200);
      const src = String(params.source || 'auto').toLowerCase();
      let img = null, source = 'none';
      if (src === 'web') { const r = await require('./lib/browser').screenshot(); if (r && r.ok) { img = r.dataUrl; source = 'web'; } }
      else if (src === 'desktop') { const r = await require('./lib/desktop').shot(); if (r && r.ok) { img = r.dataUrl; source = 'desktop'; } }
      else {
        const rd = await require('./lib/desktop').shot();
        if (rd && rd.ok) { img = rd.dataUrl; source = 'desktop'; }
        else { const r = await require('./lib/browser').screenshot(); if (r && r.ok) { img = r.dataUrl; source = 'web'; } }
      }
      if (!img) return json(res, 200, { ok: false, error: 'no screenshot available (glassbox and web chamber both failed)' });
      const r = await require('./lib/eyes').ask(question || 'Describe this screen precisely — visible text, focused element, and what clicking would do.', img);
      return json(res, 200, r.ok ? { ok: true, source, model: r.model, answer: r.answer } : { ok: false, source, error: r.error });
    } catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 300) }); }
  }
  return json(res, 404, { error: 'not found' });
}

const ownerAuth = require('./lib/owner-auth.cjs').createOwnerAuth({ q, basic: BASIC, hookToken: HOOK_TOKEN, edgeSecret: process.env.VPS_API_SECRET, readBody: bodyText, operationHash: require('./lib/workspace.cjs').operationHash });
const workspaceV2 = require('./lib/workspace.cjs').createWorkspace({q,qq,handleGet});
const server = http.createServer((req, res) => {
  const route = async () => {
  const u = (req.url || '/');
  const rid = crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  res.setHeader('X-Request-ID', rid);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');

  if (u.split('?')[0] === '/api/connect/actions' && req.method !== 'GET') {
    return json(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', status: 405, error: 'Action metadata browsing requires GET.' });
  }

  if (req.method === 'OPTIONS') {
    if (!ownerAuth.originOk(req)) return json(res, 403, { error: 'Cross-origin access is not allowed.' });
    res.writeHead(204, {
      'Access-Control-Allow-Origin': req.headers.origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-CSRF-Token, X-Request-ID',
      'Access-Control-Allow-Credentials': 'true',
      'Vary': 'Origin'
    });
    return res.end('');
  }

  if (!rateLimitByRoute(req)) {
    return json(res, 429, { error: 'rate limit exceeded', code: 'RATE_LIMITED' });
  }

  if (await ownerAuth.handle(req, res, json)) return;
  const apiPath = u.split('?')[0];
  if (apiPath.startsWith('/api/') && !ownerAuth.publicApi(apiPath, req.method)) {
    const identity = await ownerAuth.authorize(req);
    if (!identity.ok) return json(res, identity.status || 401, { error: identity.error });
    req.ownerIdentity = identity;
    req.headers['x-siddhi-v2'] = identity.canApprove ? '1' : '';
  }

  /* Auto-reply lives in this process now (wa.autopilot), so switching it does not depend on lead-engine
     being up, and it never sends on its own unless the owner deliberately turns autosend on. */
  if (apiPath === '/api/whatsapp/autopilot') {
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
    if (!ownerTapped(req)) return json(res, 403, { error: 'Owner approval is required.' });
    const origin = req.headers.origin;
    if (origin) { try { if (new URL(origin).host !== req.headers.host) return json(res, 403, { error: 'Cross-origin action rejected' }); } catch { return json(res, 403, { error: 'Invalid origin' }); } }
    let parsed;
    try { parsed = JSON.parse(await bodyText(req, 4096)); } catch { return json(res, 400, { error: 'Invalid JSON input.' }); }
    if (!parsed || (parsed.enabled !== true && parsed.enabled !== false)) return json(res, 400, { error: 'enabled must be true or false' });
    return json(res, 200, await wachat.setAutopilot(parsed.enabled, parsed));
  }

  /* ── WhatsApp organ: realtime chat, media, outreach attachment, self-repair — on the official Zernio
     line. Reads answer 200 with ok:false plus the gateway's own reason, so the panel can say what broke
     instead of showing a confident blank. Anything that can put something on the phone (send, media,
     takeover, attachment, repair apply) needs an owner tap.
     One exception sits inside this block: GET /api/whatsapp/media/<id> is the unauthenticated raw-file
     route WhatsApp's platform uses to pull an outbound attachment, guarded by an HMAC + 15-minute expiry
     verified here, and it answers bytes, never JSON. ── */
  if (apiPath.startsWith('/api/whatsapp/') && apiPath !== '/api/whatsapp/autopilot') {
    const wsub = apiPath.slice('/api/whatsapp/'.length);
    const wq = new URL(u, 'http://internal').searchParams;
    let wb = {};
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin) { try { if (new URL(origin).host !== req.headers.host) return json(res, 403, { ok: false, error: 'Cross-origin action rejected' }); } catch { return json(res, 403, { ok: false, error: 'Invalid origin' }); } }
      const capBytes = wsub === 'upload/chunk' ? 96 * 1024 : 48 * 1024;
      try { const raw = await bodyText(req, capBytes); wb = raw ? JSON.parse(raw) : {}; }
      catch (e) { return json(res, e && e.code === 413 ? 413 : 400, { ok: false, error: e && e.code === 413 ? 'That request is too large — send the file in chunks.' : 'Invalid JSON input.' }); }
      if (!wb || typeof wb !== 'object') wb = {};
    }
    const waOut = (o) => json(res, 200, o && o.ok === false ? Object.assign({ ok: false }, o) : Object.assign({ ok: true }, o || {}));
    const needOwner = () => !ownerTapped(req) ? json(res, 403, { ok: false, error: 'Owner approval is required for this WhatsApp action.' }) : null;
    try {
      if (req.method === 'GET') {
        if (wsub.startsWith('media/')) {
          const fileId = decodeURIComponent(wsub.slice('media/'.length)).slice(0, 64);
          const grant = wachat.verifyFile(fileId, wq.get('k'), wq.get('exp'));
          if (!grant.ok) return json(res, 403, { ok: false, error: grant.error });
          const meta = await wachat.fileMeta(fileId);
          const buf = meta ? await wachat.fileBytes(fileId) : null;
          if (!buf || !buf.length) return json(res, 404, { ok: false, error: 'That file is no longer on the server.' });
          res.writeHead(200, {
            'Content-Type': meta.mime || 'application/octet-stream',
            'Content-Length': buf.length,
            'Content-Disposition': 'inline; filename="' + String(meta.name || 'file').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) + '"',
            'Cache-Control': 'private, no-store',
          });
          return res.end(buf);
        }
        if (wsub === 'state') return waOut(await wachat.state(wq.get('refresh') === '1'));
        if (wsub === 'threads') return waOut(await wachat.threads({ limit: wq.get('limit'), q: wq.get('q'), unread: wq.get('unread') === '1' }));
        if (wsub === 'messages') return waOut(await wachat.messages(wq.get('chat_id'), wq.get('limit')));
        if (wsub === 'file') return waOut(await wachat.mediaAsset({ id: wq.get('id'), url: wq.get('url'), message_id: wq.get('message_id'), max_bytes: wq.get('max_bytes'), filename: wq.get('name') }));
        if (wsub === 'attachments') return waOut(await wachat.attachments());
        if (wsub === 'biz/state') return waOut(await wabiz.state());
        if (wsub === 'biz/pricing') return waOut(await wabiz.pricing(wq.get('days')));
        if (wsub === 'biz/library') return waOut(await wabiz.library(wq.get('name')));
        if (wsub === 'biz/templates') return waOut(await wabiz.templates({ name: wq.get('name'), status: wq.get('status') }));
        if (wsub === 'biz/setup') return waOut(await wabiz.setup());
        return json(res, 404, { ok: false, error: 'Unsupported WhatsApp read.' });
      }
      if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method not allowed' });
      if (wsub === 'read') return waOut(await wachat.markRead(wb.chat_id));
      if (wsub === 'typing') return waOut(await wachat.typing(wb.chat_id, wb.on));
      if (wsub === 'upload/start') return waOut(await wachat.uploadStart(wb));
      if (wsub === 'upload/chunk') return waOut(await wachat.uploadChunk(wb));
      if (wsub === 'upload/commit') return waOut(await wachat.uploadCommit(wb));
      const owner = needOwner();
      if (owner) return owner;
      if (wsub === 'send') return waOut(await wachat.send(wb));
      if (wsub === 'media') return waOut(await wachat.sendMedia(wb));
      if (wsub === 'open') return waOut(await wachat.openPhone(String(wb.phone || ''), wb));
      if (wsub === 'takeover') return waOut(await wachat.takeover(String(wb.action || ''), wb.chat_id));
      if (wsub === 'session') return waOut(await wachat.session(String(wb.action || '')));
      if (wsub === 'attachment') {
        const act = String(wb.action || '');
        if (act === 'pin') return waOut(await wachat.pinAttachment(wb));
        if (act === 'toggle') return waOut(await wachat.toggleAttachment(wb.on));
        if (act === 'remove') return waOut(await wachat.removeAttachment(wb.id, wb.purge));
        return json(res, 400, { ok: false, error: 'attachment action must be pin, toggle or remove' });
      }
      if (wsub === 'heal') return waOut(await wachat.heal(wb.apply === true));
      if (wsub === 'biz/template') return waOut(await wabiz.createTemplate(wb));
      if (wsub === 'biz/template-edit') return waOut(await wabiz.editTemplate(wb));
      if (wsub === 'biz/template-delete') return waOut(await wabiz.deleteTemplate(wb));
      /* Re-running Cloud API registration changes the Owner's Meta account state, so it is reached
         only from an explicit tap here — and it never carries a PIN, which stays with its owner. */
      if (wsub === 'biz/register') return waOut(await wabiz.register());
      /* The approved-template trigger bound to the CRM: every lead becomes its own staged op, so the
         owner taps each send in Approvals. Nothing here reaches the gateway. Each op holds the
         internal open request, so a tap executes through /api/whatsapp/open (validation re-run,
         thread ledger written, one Idempotency-Key per lead+template) rather than a bare gateway POST. */
      if (wsub === 'biz/trigger') {
        const plan = await wabiz.planTrigger(wb);
        if (!plan.ok) return waOut(plan);
        const ids = [];
        for (const row of plan.sends) {
          const payload = JSON.stringify(row.body);
          const note = 'Official WhatsApp · ' + plan.template + ' → ' + String(row.label).slice(0, 60) + ' · sends only after your tap';
          try {
            const r = await q(`insert into siddhi_staged_ops (method, path, body, action, note, persona, goal, status, created_by) values ('POST', '/api/whatsapp/open', '${qq(payload)}'::jsonb, 'whatsapp-template-send', '${qq(note)}', 'kalki', '${qq(plan.template + ' → ' + row.label)}', 'staged', 'owner') returning id`);
            const id = Number(String(r).trim().split('\n')[0]) || 0;
            if (id) ids.push(id);
          } catch (e) {
            return waOut({ ok: ids.length > 0, staged: ids.length, ids, template: plan.template, error: 'The batch stopped at ' + row.label + ': ' + String(e.message).slice(0, 120) + (ids.length ? ' The leads already queued are in Approvals.' : '') });
          }
        }
        return waOut({
          ok: ids.length > 0,
          staged: ids.length,
          ids,
          template: plan.template,
          skipped: plan.skipped.slice(0, 10),
          skippedCount: plan.skippedCount,
          message: ids.length
            ? ids.length + ' send' + (ids.length === 1 ? '' : 's') + ' held in Approvals — nothing leaves until you tap Approve.'
            : 'Nothing could be queued.',
        });
      }
      return json(res, 404, { ok: false, error: 'Unsupported WhatsApp action.' });
    } catch (e) {
      return json(res, 200, { ok: false, error: 'WhatsApp control failed: ' + String(e.message).slice(0, 200) });
    }
  }

  /* ── provider tools + realtime channel ──
     lib/tools-catalog.js is the only way this app reaches the gateway. There is no free-form
     "call any URL" path anywhere in the stack, and kind is the Tap Law boundary: reads execute,
     everything else needs an owner tap and leaves a row in siddhi_provider_tool_runs. */
  if (apiPath === '/api/hooks/zernio') {
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
    try {
      const raw = await rawBytes(req, 512 * 1024);
      const out = await hooks.ingest(raw, req.headers);
      return json(res, out.status, out.body);
    } catch (e) {
      /* A fault here is ours, so answer 5xx and let the provider retry rather than
         silently dropping a delivery the owner would never see again. */
      console.error('hook ingest failed:', String(e && e.message).slice(0, 200));
      return json(res, 503, { ok: false, error: 'receiver temporarily unavailable' });
    }
  }

  if (apiPath.startsWith('/api/tools/') || apiPath.startsWith('/api/hooks/')) {
    const TOOL_RUN_WINDOW = { at: 0, n: 0 };
    const TOOL_RUN_CAP = 40;
    const SECRETISH = /(key|secret|token|password|signature|credential|authorization)/i;
    const cut = (v, n) => String(v === undefined || v === null ? '' : v).trim().slice(0, n);
    const briefArgs = (vals) => {
      const out = {};
      for (const k of Object.keys(vals || {})) out[k] = SECRETISH.test(k) ? '[held]' : String(vals[k]).slice(0, 120);
      return JSON.stringify(out).slice(0, 2000);
    };
    const audit = (tool, built, ok, status, error, vals) => {
      const id = req.ownerIdentity || {};
      q(`insert into siddhi_provider_tool_runs(tool,method,path,kind,actor,ok,status,error,args) values(
          '${qq(tool.id)}','${qq(tool.method)}','${qq(built.path)}','${qq(tool.kind)}',
          '${qq(String(id.authType || 'anon') + ':' + String(id.ownerId || '-'))}',
          ${ok ? 'true' : 'false'},${Number(status) || 0},'${qq(String(error || '').slice(0, 400))}','${qq(briefArgs(vals))}')`)
        .catch(() => {});
    };
    const tap = () => {
      const id = req.ownerIdentity || {};
      return id.canApprove === true || (id.authType === 'operation' && Number(id.stagedId) > 0);
    };

    try {
      if (apiPath === '/api/tools/catalog' && req.method === 'GET') {
        const lane = cut(new URL(u, 'http://localhost').searchParams.get('lane'), 24);
        return json(res, 200, { ok: true, ...ptools.catalog({ lane }) });
      }

      if (apiPath === '/api/tools/run') {
        if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
        const payload = await bodyText(req, 64 * 1024);
        let reqBody = {};
        try { reqBody = JSON.parse(payload || '{}'); } catch { return json(res, 400, { ok: false, error: 'Invalid JSON body.' }); }
        const tool = ptools.resolve(String(reqBody.tool || ''));
        if (!tool) return json(res, 404, { ok: false, error: 'Unknown tool. Pick one from the catalog.' });
        const vals = (reqBody.values && typeof reqBody.values === 'object') ? reqBody.values : {};
        const built = ptools.build(tool, vals);
        if (built.error) return json(res, 400, { ok: false, error: built.error, tool: tool.id });
        if (tool.kind !== 'read' && !tap()) {
          return json(res, 403, { ok: false, error: 'This is a ' + tool.kind + ' action. Approve it as the owner and it will run.', tool: tool.id, needsTap: true });
        }
        if (!zernio.hasKey()) return json(res, 200, { ok: false, error: 'The channel gateway is not switched on for this workspace.', tool: tool.id });
        const now = Date.now();
        if (now - TOOL_RUN_WINDOW.at > 60_000) { TOOL_RUN_WINDOW.at = now; TOOL_RUN_WINDOW.n = 0; }
        if (++TOOL_RUN_WINDOW.n > TOOL_RUN_CAP) return json(res, 429, { ok: false, error: 'Too many gateway calls in this minute. Try again shortly.' });

        let status = 0, data = null, error = '', code = '', pcode = '';
        try {
          const r = await zernio.send(built.path + (built.query || ''), {
            method: built.method,
            body: built.body === null || built.body === undefined ? undefined : built.body,
            timeoutMs: tool.kind === 'read' ? 20_000 : 35_000,
          });
          status = r.status || 0;
          data = r.json === undefined ? null : r.json;
          error = r.error || '';
          code = r.code || '';
          pcode = r.platformCode || '';
          if (!r.ok && !error) error = 'The gateway returned ' + status + '.';
        } catch (e) {
          error = String(e && e.message).slice(0, 300);
        }
        const ok = !error && status >= 200 && status < 300;
        if (data && JSON.stringify(data).length > 600_000) {
          data = { truncated: true, note: 'Response was too large to return whole.' };
        }
        /* Every mutation is accounted for; a successful read is not, because this box pays one psql spawn
           per audit row and browsing the registry should not become load. */
        if (tool.kind !== 'read' || !ok) audit(tool, built, ok, status, error, vals);
        return json(res, 200, {
          ok, kind: tool.kind, label: tool.label, group: tool.group, method: built.method,
          path: built.path, status, error: error ? error.slice(0, 400) : undefined,
          code: code || undefined, platformCode: pcode || undefined, data,
        });
      }

      if (apiPath === '/api/hooks/events' && req.method === 'GET') {
        const sq = new URL(u, 'http://localhost').searchParams;
        return json(res, 200, await hooks.recent({
          event: cut(sq.get('event'), 80), account: cut(sq.get('account'), 96),
          since: cut(sq.get('since'), 40), limit: Number(sq.get('limit')) || 0,
        }));
      }
      if (apiPath === '/api/hooks/stats' && req.method === 'GET') return json(res, 200, await hooks.stats({ days: Number(new URL(u, 'http://localhost').searchParams.get('days')) || 0 }));
      if (apiPath === '/api/hooks/health' && req.method === 'GET') return json(res, 200, await hooks.health());

      if (apiPath === '/api/hooks/bind' && req.method === 'POST') {
        if (!tap()) return json(res, 403, { ok: false, error: 'Owner approval is required to point the realtime channel at this workspace.', needsTap: true });
        const v = await jsonBody(req, 16 * 1024);
        return json(res, 200, await hooks.bind({ name: v.name, url: v.url, events: Array.isArray(v.events) ? v.events : null, webhookId: v.webhookId }));
      }
      if (apiPath === '/api/hooks/unbind' && req.method === 'POST') {
        if (!tap()) return json(res, 403, { ok: false, error: 'Owner approval is required.', needsTap: true });
        const v = await jsonBody(req, 8 * 1024);
        return json(res, 200, await hooks.unbind(v.webhookId || v.id));
      }
      if (apiPath === '/api/hooks/test' && req.method === 'POST') {
        if (!tap()) return json(res, 403, { ok: false, error: 'Owner approval is required.', needsTap: true });
        const v = await jsonBody(req, 8 * 1024);
        return json(res, 200, await hooks.testFire(v.webhookId || v.id));
      }
      if (apiPath === '/api/hooks/redeliver' && req.method === 'POST') {
        if (!tap()) return json(res, 403, { ok: false, error: 'Owner approval is required.', needsTap: true });
        const v = await jsonBody(req, 8 * 1024);
        return json(res, 200, await hooks.redeliver(v.eventId || v.id, v.webhookId));
      }
      if (apiPath === '/api/hooks/replay' && req.method === 'POST') {
        if (!tap()) return json(res, 403, { ok: false, error: 'Owner approval is required.', needsTap: true });
        const v = await jsonBody(req, 8 * 1024);
        return json(res, 200, await hooks.replay(v.eventId || v.id));
      }

      return json(res, 404, { ok: false, error: 'Unsupported provider operation.' });
    } catch (e) {
      return json(res, 200, { ok: false, error: 'Provider operation failed: ' + String(e && e.message).slice(0, 200) });
    }
  }

  if (u.startsWith('/api/v2/')) {
    const parsed=new URL(u,'http://localhost');
    const path=parsed.pathname.slice('/api/v2'.length);
    const {allowedPath}=require('./lib/workspace.cjs');
    if (!req.ownerIdentity) return json(res, 401, { error: 'Sign in to your Siddhi workspace.' });
    if (!allowedPath(req.method,path)) return json(res,404,{error:'Unsupported workspace operation'});
    if (req.method==='POST') {
      const origin=req.headers.origin;
      if(origin) { try { if(new URL(origin).host!==req.headers.host)return json(res,403,{error:'Cross-origin action rejected'}); }catch{return json(res,403,{error:'Invalid origin'});} }
      workspaceV2.invalidate();
    }
    if(path==='/workspace') return workspaceV2.snapshot().then(d=>json(res,200,d)).catch(e=>json(res,503,{error:String(e.message).slice(0,180)}));
    if(path==='/voice/transcribe'&&req.method==='POST') {
      return bodyText(req,8*1024*1024).then(async raw=>{
        let p;try{p=JSON.parse(raw);}catch{return json(res,400,{error:'Invalid voice input'});}
        if(typeof p.audio!=='string'||!/^[A-Za-z0-9+/=]+$/.test(p.audio))return json(res,400,{error:'Invalid voice audio'});
        const audio=Buffer.from(p.audio,'base64');
        const r=await fetch(VOICE_URL+'/stt',{method:'POST',headers:{'Content-Type':String(p.mime||'audio/webm')},body:audio,signal:AbortSignal.timeout(60000)});
        if(!r.ok)return json(res,r.status,{error:'Voice transcription failed'});
        return json(res,200,await r.json());
      }).catch(()=>json(res,503,{error:'Voice service unavailable'}));
    }
    // Retain same-origin Basic authentication for every v2 request. Never proxy another project.
    const target='/api'+path+parsed.search;
    if(req.method==='GET'||req.method==='HEAD')return Promise.resolve(handleGet(target,req,res)).catch(()=>json(res,500,{error:'Workspace read failed'}));
    req.url=target;req.headers['x-siddhi-v2']=req.ownerIdentity && req.ownerIdentity.canApprove ? '1' : '';
    return Promise.resolve(handlePost(target,req,res)).catch(e=>json(res,e.code===413?413:500,{error:'Workspace action failed'}));
  }
  try {
    if (req.method === 'GET' || req.method === 'HEAD') return Promise.resolve(handleGet(u, req, res)).catch(() => json(res, 500, { error: 'internal' }));
    if (req.method === 'POST') return Promise.resolve(handlePost(u, req, res)).catch((e) => json(res, e && e.code === 413 ? 413 : 500, { error: 'bad request' }));
    json(res, 405, { error: 'method not allowed' });
  } catch (e) {
    json(res, 500, { error: 'internal' });
  }
  };
  route().catch(() => {
    try { if (!res.headersSent) json(res, 500, { error: 'Request could not be completed.' }); else res.end(); }
    catch { res.destroy(); }
  });
});
migrate().then(() => {
  server.listen(PORT, () => {
    console.log(`siddhi-api up on :${PORT}`);
    startBoss().catch((e) => console.log('pgboss boot error:', e.message));
    agent.start().catch((e) => console.log('agent boot error:', e.message));
    google.ensureSchema(q).then(result => { if (!result.ok) console.log('Google OAuth replay protection is unavailable.'); }).catch(() => console.log('Google OAuth schema initialization failed.'));
    setTimeout(() => connect.prune(q).catch(() => {}), 15000).unref();
    analytics.warmer(true);
    setTimeout(() => analytics.refresh(), 4000).unref();
    console.log('analytics snapshot warmer online (boot + every 20s)');
    /* An import that was mid-flight when this container stopped is not lost: its cursor says which
       sheet row it reached, so it re-queues and continues rather than the Owner re-reading a five-lakh
       sheet from the beginning. */
    setTimeout(() => importer.resumeOrphans(SHEET_CTX).then((n) => { if (n) console.log('import jobs resumed after restart: ' + n); }).catch(() => {}), 9000).unref();
    /* Same rule for the two newer long-running jobs: a file import whose browser tab died is parked as
       resumable (never Google-pumped), and an outreach campaign whose worker died picks up at the item
       after the last one that left — a restart is not an owner action item. */
    setTimeout(() => {
      bulkfile.resumeOrphans(SHEET_CTX).catch(() => {});
      campaigns.tick(SHEET_CTX).then((n) => { if (n) console.log('campaigns resumed after restart: ' + n); }).catch(() => {});
    }, 12000).unref();
    if (!process.env.SIDDHI_NO_CAMPAIGN_TICK) {
      setInterval(() => { campaigns.tick(SHEET_CTX).catch(() => {}); bulkfile.resumeOrphans(SHEET_CTX).catch(() => {}); }, 60000).unref();
      console.log('campaign + file-import watchdog online (every 60s)');
    }
    setInterval(() => connect.prune(q).catch(() => {}), 10 * 60 * 1000).unref();
    console.log('connect-prune scheduled (boot + every 10 min)');
    if (!process.env.SIDDHI_NO_HEAL_TICK) {
      setInterval(() => selfHealTick().catch(() => {}), 60000).unref();
      console.log('self-heal tick online (steel · omniroute · n8n · api)');
    }
  });
}).catch((e) => {
  console.error('migration failed; refusing to serve:', e.message);
  server.close();
  process.exitCode = 1;
});