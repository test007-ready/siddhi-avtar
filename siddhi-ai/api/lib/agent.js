/* SIDDHI agent.js — the agentic run engine.
   Jobs + live steps (SSE) + tool registry + persistent conversation memory +
   auto-mode scheduler + tell-first reports. Built on the existing pg helper.
*/
const { execFile } = require('child_process');
const crypto = require('crypto');
const EventEmitter = require('events');
const llm = require('./llm');
const zernio = require('./zernio');
const governor = require('./governor');
const critic = require('./critic');
const autonomy = require('./autonomy.cjs');

const TENANT = '00000000-0000-0000-0000-000000000001';
const bus = new EventEmitter();
bus.setMaxListeners(500);

const TAP_LAW = `TAP LAW (absolute): never send email/WhatsApp/social posts, never spend money, never publish, never delete data or stop services without the owner's explicit approval. You may read, analyse, plan, draft and stage work. Cold email cap is 100/day and only after approval. For anything irreversible, produce a staged item and say it needs a tap.`;

const PERSONA_FALLBACK = {
  kalki: 'KALKI — sovereign orchestrator. Coordinates the whole fleet, routes work, reports first.',
  anima: 'ANIMA — growth/SEO auditor. Lighthouse, Core Web Vitals, schema, Google Maps geo-grid, competitor deltas.',
  garima: 'GARIMA — reputation manager. Reviews, ratings, replies in Hinglish, escalation.',
  laghima: 'LAGHIMA — speed/ops. Page performance, caching, infra tuning.',
  prapti: 'PRAPTI — lead generation. Outreach drafting (never sends without tap), funnels.',
  prakamya: 'PRAKAMYA — content/creative. Festival packs, offer cards, copy.',
  ishitva: 'ISHITVA — payments/billing. UPI, invoices, GST.',
  mahima: 'MAHIMA — analysis/data. Metrics, dashboards, forecasts.',
  vashitva: 'VASHITVA — comms/CRM. Inbox, offers, quotes, follow-ups.'
};

/* ───────────────────────── schema ───────────────────────── */
async function ensureSchema(q, strict = false) {
  const stmts = [
    `create table if not exists siddhi_messages (
       id bigserial primary key, conversation_id text not null, persona text,
       role text not null, content text not null, meta jsonb,
       created_at timestamptz default now())`,
    `create index if not exists siddhi_messages_conv_idx on siddhi_messages(conversation_id, id)`,
    `create table if not exists siddhi_runs (
       id bigserial primary key, run_id uuid not null unique default gen_random_uuid(),
       conversation_id text, persona text, goal text not null, lane text default 'agent',
       status text default 'queued', plan jsonb, result text, error text,
       steps_count int default 0, model text, tokens int default 0,
       created_at timestamptz default now(), started_at timestamptz, finished_at timestamptz, meta jsonb)`,
    `create table if not exists siddhi_run_steps (
       id bigserial primary key, run_id uuid not null, seq int not null, kind text not null,
       title text, detail text, tool text, status text default 'ok',
       created_at timestamptz default now())`,
    `create index if not exists siddhi_run_steps_run_idx on siddhi_run_steps(run_id, seq)`,
    `create table if not exists siddhi_reports (
       id bigserial primary key, run_id uuid, persona text, kind text default 'run',
       severity text default 'info', title text not null, body text,
       acked boolean default false, created_at timestamptz default now())`,
    `create index if not exists siddhi_reports_unacked_idx on siddhi_reports(acked, created_at desc)`,
    `create table if not exists siddhi_schedules (
        id bigserial primary key, name text not null unique, persona text, prompt text not null,
        every_minutes int default 60, enabled boolean default true,
        last_run_at timestamptz, last_status text, next_run_at timestamptz default now(),
        created_at timestamptz default now())`,
    /* Durable memory: owner facts, preferences and decisions that outlive any conversation.
       Structured rows recalled by keyword + recency — no embeddings, no graph (RAG stays deleted). */
    `create table if not exists siddhi_memory_items (
       id bigserial primary key, persona text not null default 'kalki', kind text not null default 'fact',
       key text not null, body text not null, source text not null default 'agent',
       confidence int not null default 3, tags text default '', hits int not null default 0,
       superseded_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now(),
       unique (persona, key))`,
    `create index if not exists siddhi_memory_items_recall_idx on siddhi_memory_items(persona, superseded_at, confidence desc, updated_at desc)`,
    /* Live chat thinking, kept only long enough for the browser to poll it while an answer is in
       flight — this is a transport buffer, not agent memory. */
    `create table if not exists siddhi_chat_trace (
       id bigserial primary key, trace_id text not null, seq int not null, kind text not null,
       title text, detail text, tool text, status text default 'ok', created_at timestamptz default now())`,
    `create index if not exists siddhi_chat_trace_poll_idx on siddhi_chat_trace(trace_id, seq)`,
    `create table if not exists siddhi_staged_ops (
        id bigserial primary key, method text not null, path text not null, body jsonb,
        action text, note text, persona text, goal text, status text default 'staged',
        result text, created_by text, created_at timestamptz default now(), decided_at timestamptz)`,
    `create index if not exists siddhi_staged_ops_status_idx on siddhi_staged_ops(status, created_at desc)`,
    `create table if not exists siddhi_cognitive_state (
       run_id uuid primary key, conversation_id text, persona text,
       goal text not null, dag jsonb not null default '[]'::jsonb,
       completed jsonb not null default '[]'::jsonb,
       findings jsonb not null default '[]'::jsonb,
       failed_attempts jsonb not null default '[]'::jsonb,
       open_questions jsonb not null default '[]'::jsonb,
       revision int not null default 1,
       created_at timestamptz default now(), updated_at timestamptz default now())`,
    /* leases + checkpoints: a run survives API restarts and resumes from its last durable step */
    `alter table siddhi_runs add column if not exists lease_expires_at timestamptz`,
    `alter table siddhi_runs add column if not exists checkpoint_seq int default 0`,
    `alter table siddhi_runs add column if not exists attempts int default 0`,
    `alter table siddhi_runs add column if not exists failure_code text`,
    `alter table siddhi_run_steps add column if not exists widget jsonb`,
    `alter table siddhi_reports add column if not exists widget jsonb`,
    `alter table siddhi_staged_ops add column if not exists payload_hash text`,
    `create index if not exists siddhi_runs_lease_idx on siddhi_runs(status, lease_expires_at)`,
    `create table if not exists siddhi_v2_email_reservations (send_date date not null, staged_id bigint not null unique, recipient text not null, reserved_at timestamptz default now(), units int not null default 1)`,
    `alter table siddhi_v2_email_reservations add column if not exists units int not null default 1`,
    `create table if not exists siddhi_suppress (target text primary key, reason text, created_at timestamptz default now())`,
    `create table if not exists siddhi_send_daily (day text not null, channel text not null, sent int not null default 0, primary key (day, channel))`
  ];
  for (const s of stmts) {
    try { await q(s); } catch (e) {
      if (strict) throw new Error('Agent schema unavailable');
      console.log('schema warn:', String(e.message).slice(0, 120));
    }
  }
}

/* ───────────────────────── helpers ───────────────────────── */
const one = (s) => String(s || '').split('\n')[0].trim();
const rows = (s) => String(s || '').split('\n').filter(Boolean);
const nowIso = () => new Date().toISOString();
const clamp = (s, n) => String(s == null ? '' : s).slice(0, n);

/* A fast-lane model that has been calling tools all run can answer the "answer now" turn with
   ANOTHER tool call instead of prose. That JSON must never reach the owner as the answer. */
const looksLikeToolCall = (s) => {
  const t = String(s || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  return /^[{[]/.test(t) && /"(tool|args|arguments|call|name|final|done)"\s*:/i.test(t);
};

/* ── Cognitive State helpers ──
   Externalized, persistent working memory per run. The model never holds the
   whole task — it is re-rendered as minimal context from the DB each step. */
function emptyCognitiveState(goal) {
  return { goal: String(goal || ''), dag: [{ id: 'step-0', step: goal, tool: null, status: 'ready', deps: [] }],
           completed: [], findings: [], failedAttempts: [], openQuestions: [], revision: 1 };
}

function sqlText(value) {
  return String(value ?? '').replace(/'/g, "''");
}

async function saveCognitiveState(q, runId, state, persona, conversation_id) {
  const s = state || {};
  const dag = JSON.stringify(s.dag || []), completed = JSON.stringify(s.completed || []);
  const findings = JSON.stringify(s.findings || []), failedAttempts = JSON.stringify(s.failedAttempts || []), openQ = JSON.stringify(s.openQuestions || []);
  try {
    await q(`insert into siddhi_cognitive_state (run_id, conversation_id, persona, goal, dag, completed, findings, failed_attempts, open_questions, revision, updated_at)
      values ('${sqlText(runId)}','${sqlText(conversation_id)}','${sqlText(persona)}','${sqlText(s.goal)}','${sqlText(dag)}'::jsonb,'${sqlText(completed)}'::jsonb,'${sqlText(findings)}'::jsonb,'${sqlText(failedAttempts)}'::jsonb,'${sqlText(openQ)}'::jsonb,${Number(s.revision) || 1},now())
      on conflict (run_id) do update set dag=excluded.dag, completed=excluded.completed, findings=excluded.findings,
        failed_attempts=excluded.failed_attempts, open_questions=excluded.open_questions, revision=excluded.revision, updated_at=now()`);
  } catch (e) { console.log('cognitive save warn:', String(e.message).slice(0, 140)); }
}

async function loadCognitiveState(q, runId) {
  try {
    const r = await q(`select goal||chr(30)||dag::text||chr(30)||completed::text||chr(30)||findings::text||chr(30)||failed_attempts::text||chr(30)||open_questions::text||chr(30)||revision from siddhi_cognitive_state where run_id='${sqlText(runId)}'`);
    if (!r) return null;
    const p = String(r).split('\x1e');
    const safe = (raw) => { try { return JSON.parse(raw || 'null'); } catch { return null; } };
    return { goal: p[0] || '', dag: safe(p[1]) || [], completed: safe(p[2]) || [], findings: safe(p[3]) || [], failedAttempts: safe(p[4]) || [], openQuestions: safe(p[5]) || [], revision: Number(p[6]) || 1 };
  } catch { return null; }
}

function renderContextFromState(state) {
  if (!state) return '';
  const done = (state.completed || []).slice(-8);
  const findings = (state.findings || []).slice(-6);
  const failed = (state.failedAttempts || []).slice(-4);
  const catalog = (state.findings || []).filter((f) => Array.isArray(f.actions)).slice(-1)[0];
  const dagReady = (state.dag || []).filter((d) => !d.status || d.status === 'ready' || d.status === 'pending').slice(0, 6);
  return [
    'GOAL (invariant): ' + clamp(state.goal || '', 800),
    done.length ? 'COMPLETED SUBTASKS:\n' + done.map((t, i) => (i + 1) + '. ' + clamp(t.title || t.step || '', 200)).join('\n') : '',
    dagReady.length ? 'READY SUBTASKS:\n' + dagReady.map((t, i) => (i + 1) + '. ' + clamp(t.step || t.title || '', 200)).join('\n') : '',
    findings.length ? 'RECENT FINDINGS:\n' + findings.map((f, i) => (i + 1) + '. ' + clamp((f.source ? f.source + ' → ' : '') + (f.claim || JSON.stringify(f)), 300)).join('\n') : '',
    catalog ? 'DISCOVERED COMPOSIO ACTION SCHEMAS at ' + catalog.observedAt + ' (not authorization or execution proof):\n' + critic.fence(JSON.stringify(catalog.actions)) : '',
    failed.length ? 'FAILED ATTEMPTS (do not retry verbatim):\n' + failed.map((f, i) => (i + 1) + '. ' + clamp(JSON.stringify(f.step || f), 200) + (f.reason ? ' — ' + clamp(f.reason, 200) : '')).join('\n') : '',
    (state.openQuestions || []).length ? 'UNRESOLVED:\n' + state.openQuestions.slice(-4).map((q, i) => (i + 1) + '. ' + clamp(q, 200)).join('\n') : ''
  ].filter(Boolean).join('\n\n');
}

function publish(runId, event) {
  const payload = Object.assign({ ts: nowIso() }, event, { run_id: runId });
  try { bus.emit('run:' + runId, payload); } catch {}
  try { bus.emit('all', payload); } catch {}
  return payload;
}

/* ───────────────────────── tools ───────────────────────── */
/* The auto-execute seam: createAgent() binds this to its own executeStaged() so policy
   runs go through the SAME executor (and the same critic gate + daily cap) as an owner tap.
   Left unset (unit harnesses, delegate-only contexts) the policy simply never fires. */
let autoExecuteRef = null;

function buildTools(ctx, runCtx) {
  const { q, qq, addAssignment, clean } = ctx;
  /* per-run closure — parallel delegations never leak persona/goal into each other's staged ops */
  const personaOf = () => (runCtx && runCtx.persona) || 'kalki';
  const currentGoal = () => (runCtx && runCtx.goal) || '';
  /* per-run autonomy tier — never trusted past what the server normalised ('ask' default) */
  const approvalOf = () => autonomy.normaliseApproval(runCtx && runCtx.approval);

  /* AUTO-RUN lane. Returns null when the policy refuses, so callers keep today's exact
     staged answer; returns a result object only when work genuinely executed (or provably
     failed). There is ONE execution route: the same executeStaged() the owner's tap uses. */
  async function tryAutoExecute(op) {
    if (!autoExecuteRef) return null;
    const tier = approvalOf();
    /* 'ask' is today's behaviour: stage and wait, with the policy never consulted */
    if (tier === 'ask') return null;
    const decision = autonomy.mayAutoExecute({ tier, method: op.method, path: op.path, body: op.body, action: op.action });
    if (!decision.allowed) return null;
    let id = null;
    try {
      /* audit marker lives in the existing note text + created_by — no new column */
      const stamped = Object.assign({}, op, {
        note: ((op.note ? op.note + ' — ' : '') + 'AUTO[' + tier + '] ' + decision.reason).slice(0, 400),
        created_by: 'policy:' + tier
      });
      const s = await stageOp(q, qq, stamped);
      id = s.id;
      /* a deduped hit can point at an already-decided row — only a live 'staged' one may run */
      if (s.deduped) {
        const st = one(await q(`select status from siddhi_staged_ops where id=${Number(id) || 0}`));
        if (st !== 'staged') return { ok: false, auto_executed: false, staged_id: id, deduped: true, tier, reason: decision.reason, needs_tap: true, staged: true, summary: 'ALREADY STAGED (#' + id + ') — this action is already recorded as ' + (st || 'unknown') + '; nothing new ran.' };
      }
      const out = await autoExecuteRef(id, { auto: true, tier, decided_by: 'policy:' + tier });
      if (out && out.ok) {
        return { ok: true, auto_executed: true, staged_id: id, tier, reason: decision.reason, summary: 'AUTO-RAN (reversible, local) #' + id + ' — logged. Anything external still waits for your tap.' };
      }
      return { ok: false, auto_executed: false, staged_id: id, tier, reason: decision.reason, error: String((out && out.error) || 'auto execution did not complete').slice(0, 300), needs_tap: true, staged: true, summary: 'NOT AUTO-RUN (#' + id + ') — ' + String((out && out.error) || 'execution did not confirm').slice(0, 160) + ' Staged; it fires on your tap.' };
    } catch (e) {
      console.log('auto-execute warn:', String(e && e.message).slice(0, 140));
      /* degrade to staged — never a silent failure and never a fake success */
      return { ok: false, auto_executed: false, staged_id: id, tier, reason: decision.reason, needs_tap: true, staged: !!id, error: String((e && e.message) || e).slice(0, 200), summary: 'NOT AUTO-RUN' + (id ? ' (#' + id + ')' : '') + ' — ' + String((e && e.message) || e).slice(0, 160) + '. Nothing executed; waiting for your tap.' };
    }
  }

  const shellGuard = /^(ls|cat|head|tail|grep|find|df|du|free|uptime|date|whoami|pwd|uname|nproc|which|ps|stat|wc|sort|uniq|jq|python3?|node|npm|pip3?|git|docker|systemctl|journalctl|curl|psql|ss|netstat|ip|dig|nslookup|host|openssl|sha256sum|md5sum|tar|unzip|file|env|printenv)\b/;
  const shellDeny = /\b(rm|rmdir|mkfs|dd|shutdown|reboot|halt|poweroff|kill|pkill|killall|truncate|drop|delete|update|insert|alter|grant|revoke|chmod|chown|mv|cp|tee)\b|>/;
  /* Tap Law for the Linux window: writes only into agent scratch (/root/site, /root/app, /tmp); everything else read-only; destructive verbs still banned. */
  const SCRATCH_DIRS = /^(\/root\/site|\/root\/app|\/tmp\/)/;
  const DESTRUCTIVE = /\b(rm|rmdir|mkfs|dd|shutdown|reboot|halt|poweroff|kill|pkill|killall|truncate|drop|dropdb|delete|update|insert|alter|grant|revoke|mv|cp|tee)\b/;
  const REDIRECT_RE = /(?:^|[\s;&|(])>{1,2}\s*(?:&\d+|"[^"]*"|'[^']*'|[^\s&|]+)/gm;
  const scratchOk = (cmd) => {
    const c = String(cmd || '');
    if (DESTRUCTIVE.test(c)) return false;
    const m = c.match(REDIRECT_RE);
    if (!m) return true;
    for (const tok of m) {
      const target = tok.trimStart().replace(/^\d?>+\s*/, '').replace(/^["']|["']$/g, '');
      if (/^&(\d)+$/.test(target)) continue;
      if (!SCRATCH_DIRS.test(target)) return false;
    }
    return true;
  };

  /* A container the owner switched off on purpose lives behind a compose profile, and its last exit
     code is history, not an incident. Named here so a health check reports an owner decision as
     designed-off instead of promoting it to a "critical issue". Nothing is hidden — the name and
     the reason both stay in the answer. */
  const OWNER_DISABLED = {
    'siddhi-authentik-worker': 'compose profile "sso" disabled 19 Nov 2026 by owner decision, nothing depends on it',
    'siddhi-authentik-server': 'compose profile "sso" disabled 29 Nov 2026 by owner decision to reclaim 556 MB RAM',
    'siddhi-glassbox': 'compose profile "desktop" disabled 29 Nov 2026 by owner decision to reclaim 616 MB RAM + CPU',
    'siddhi-embed': 'compose profile "legacy-rag" disabled 29 Nov 2026 (RAG removed 18 Nov, zero callers)',
    'siddhi-listmonk': 'compose profile "legacy-mail" disabled 29 Nov 2026 (mail handled via mail.cjs / Zernio)',
    'siddhi-paperclip': 'compose profile "paperclip" disabled by owner decision',
    'siddhi-voice-call': 'compose profile "legacy-voice" disabled 29 Nov 2026 (replaced by Sarvam WSS)'
  };

  /* The WhatsApp organ is injected by the server. A process without it has to say so out loud —
     otherwise the model reads a null and reports a line it never measured as being down. */
  const waOrgan = () => !!(ctx && ctx.whatsapp && typeof ctx.whatsapp.state === 'function');
  const waMissing = () => ({ ok: false, error: 'the WhatsApp control plane is not loaded in this process — report that WhatsApp could not be read right now, never that the number is down' });
  const waStage = async (path, body, action, note) => {
    const s = await stageOp(q, qq, { method: 'POST', path, body, action, note: String(note || '').slice(0, 400), persona: personaOf(), goal: currentGoal(), created_by: 'owner' });
    return { ok: true, staged: true, staged_id: s.id, deduped: !!s.deduped, path, action };
  };
  /* The manage organ (Meta account state + the template lifecycle) is injected separately: a process
     with the chat organ but not this one can still read chats, and must say which half it could not see. */
  const bizOrgan = () => !!(ctx && ctx.wabiz && typeof ctx.wabiz.setup === 'function' && typeof ctx.wabiz.templates === 'function');
  const bizMissing = () => ({ ok: false, error: 'the WhatsApp manage plane is not loaded in this process — say the template state could not be read, never that no template exists' });

  const tools = {
    make_image: {
      desc: 'Render ONE brand still on the VPS and return its job id — this is how a picture appears inside the chat. It writes a file in the owner\'s own box and posts, sends, publishes and spends nothing, so call it directly whenever the owner asks for an image, poster, logo, banner or thumbnail. Pass a concrete visual prompt: subject, setting, mood, brand colours, and the exact words to render. The picture shows up under your message automatically while it is still rendering, so say one line about what you are making instead of claiming it is finished.',
      args: { prompt: 'string (required, at least 8 words of description): what the image should show', size: 'string (optional): 1024x1024 | 1024x768 | 768x1024 | 1024x576 | 768x768 | 512x512', aspects: 'array (optional): platform crops to derive from the same render — square, portrait, story, landscape, banner. Omit it and the square, portrait and story crops are made automatically.' },
      run: async ({ prompt, size, aspects }) => {
        const studio = ctx.getStudio ? ctx.getStudio() : ctx.studio;
        if (!studio || !studio.startImage) return { ok: false, error: 'the studio media pipeline is not wired into this agent' };
        const r = await studio.startImage({ prompt, size, aspects });
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && r.error) || 'the image job could not be queued', 240) };
        return { ok: true, kind: 'image', job_id: r.id, status: r.status, shown: 'the picture renders under this message as soon as the VPS finishes — nothing is posted anywhere' };
      }
    },
    make_video: {
      desc: 'Render ONE short reel on the VPS (ffmpeg, with optional Hindi/English voiceover) and return its job id — this is how a video appears inside the chat. It writes a file in the owner\'s own box and posts, sends, publishes and spends nothing, so call it directly whenever the owner asks for a video, reel, clip or animation. Pass what the reel should show, how many shots (1-5) and how long (3-20 s). The player appears under your message while it renders, so say one line about the cut rather than claiming it is done.',
      args: { prompt: 'string (required, at least 8 words of description): what the reel should show', shots: 'number (optional, 1-5, default 3)', seconds: 'number (optional, 3-20, default 9)', aspect: 'string (optional): story | square | portrait | landscape | banner (default story)', narration: 'boolean (optional: add a spoken voiceover track)', voiceover: 'string (optional, the exact line to be spoken): only needed when narration=true and the owner dictated words. Short Hinglish, and state only numbers or offers you have just read from a tool — if it is omitted the owner\'s own request is spoken, nothing is invented.', lang: 'string (optional): hi (default) or en' },
      run: async ({ prompt, shots, seconds, aspect, narration, voiceover, lang }) => {
        const studio = ctx.getStudio ? ctx.getStudio() : ctx.studio;
        if (!studio || !studio.startVideo) return { ok: false, error: 'the studio media pipeline is not wired into this agent' };
        const r = await studio.startVideo({ prompt, shots, seconds, aspect, narration, voiceover, lang });
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && r.error) || 'the reel job could not be queued', 240) };
        return { ok: true, kind: 'video', job_id: r.id, status: r.status, shown: 'the player renders under this message as soon as the VPS finishes — nothing is posted anywhere' };
      }
    },
    fleet_pulse: {
      desc: 'Live fleet health, measured exactly the way the RAM governor gates work: real-VPS free RAM, disk used %, container states with the names that are down or unhealthy, and heals in the last 24h. Units are in every field name and the *_pass flags plus verdict are computed here — quote them as-is instead of deriving a verdict yourself.',
      args: {},
      run: async () => {
        const fs = require('fs').promises;
        /* Never read /proc/meminfo here. Inside every container on this box — and through
           pg_read_file on the Postgres side — it reports the PHYSICAL HOST (~40 GB free on a 6 GB
           VPS). A raw /proc read used to be the source of this tool's ram_free_mb, and a health
           check duly reported "39,330 MB free, well above the 1.1 GB floor ✅" while the governor
           was sitting at 1.4 GB. The gate numbers now come from governor.state(), which prefers the
           host watchdog for exactly this reason. */
        const gov = governor.state();
        let diskUsedPct = null, watchdogAgeS = null;
        let down = null, sick = null, total = null, coreUp = null;
        try {
          const j = JSON.parse(await fs.readFile('/var/watchdog/status.json', 'utf8'));
          const d = Number(j && j.host && j.host.disk_pct);
          if (Number.isFinite(d) && d >= 0 && d <= 100) diskUsedPct = Math.round(d);
          const at = Date.parse((j && j.checked_at) || '');
          if (Number.isFinite(at)) watchdogAgeS = Math.max(0, Math.round((Date.now() - at) / 1000));
          const nodes = Array.isArray(j.nodes) ? j.nodes : [];
          down = nodes.filter((n) => n && n.state !== 'running' && !OWNER_DISABLED[n.name]).map((n) => n.name + ' (' + n.state + ')');
          /* "none" means the image declares no HEALTHCHECK, not that it failed — postgrest, steel,
             redis and listmonk all report that and are fine. Only a real failing state counts. */
          sick = nodes.filter((n) => n && n.state === 'running' && n.health && !['healthy', 'none'].includes(n.health)).map((n) => n.name + ' (' + n.health + ')');
          total = nodes.length || Number(j.total) || null;
          coreUp = nodes.filter((n) => n && n.state === 'running').length;
        } catch { /* the watchdog file is the only host source — its absence is reported as unknown below, never as healthy */ }
        const snap = await fs.readFile('/var/watchdog/docker_ps.txt', 'utf8').catch(() => '');
        const lines = String(snap || '').split('\n').filter(Boolean);
        /* Two different scopes live here and mixing them makes the model invent excuses: status.json
           watches the SIDDHI core services only (11), while docker_ps.txt is every container on the
           host, lead-engine stack and helpers included (24). Each count is now reported with the
           source it came from, never divided across the two. */
        const hostUp = lines.filter((l) => /\bUp\b/.test(l)).length;
        /* Exit codes carry the story a bare "down" hides: 137 is an OOM kill. The snapshot is
           pipe-delimited (name|status|image), so the name is the first column. */
        const killed = [], designedOff = [];
        for (const l of lines) {
          const m = l.match(/Exited \((\d+)\)/);
          if (!m || m[1] === '0') continue;
          const cols = l.split('|');
          const nm = String(cols[0] || l).trim();
          if (OWNER_DISABLED[nm]) { designedOff.push(nm + ' — ' + OWNER_DISABLED[nm]); continue; }
          killed.push(nm + ' exited ' + m[1] + (m[1] === '137' ? ' (OOM-killed)' : '') + (cols[1] ? ' — ' + cols[1].trim() : ''));
        }
        let heals24h = null;
        try { heals24h = Number(one(await q("select count(*) from siddhi_heal_log where created_at > now() - interval '24 hours'"))) || 0; } catch {}
        const floor = gov.thresholds ? gov.thresholds.amber : 1100;
        const ram = Number(gov.mem_available_mb);
        const ramPass = Number.isFinite(ram) ? ram >= floor : null;
        const diskPass = diskUsedPct == null ? null : diskUsedPct < 82;
        const reasons = [];
        if (ramPass === false) reasons.push('free RAM ' + ram + ' MB is under the ' + floor + ' MB floor');
        if (diskPass === false) reasons.push('disk at ' + diskUsedPct + '% (cap 82%)');
        if (Array.isArray(down) && down.length) reasons.push(down.length + ' container(s) not running: ' + down.join(', '));
        if (Array.isArray(sick) && sick.length) reasons.push('unhealthy: ' + sick.join(', '));
        if (killed.length) reasons.push('non-zero exits: ' + killed.join('; '));
        if (down === null) reasons.push('host watchdog unreadable — container states are unknown, not healthy');
        if (watchdogAgeS != null && watchdogAgeS > 360) reasons.push('watchdog reading is ' + Math.round(watchdogAgeS / 60) + ' min old');
        return {
          ok: true,
          measurement: 'real VPS via host watchdog + governor (not container /proc, which leaks the physical host)',
          ram_available_mb: Number.isFinite(ram) ? ram : null, ram_floor_mb: floor, ram_floor_pass: ramPass,
          disk_used_pct: diskUsedPct, disk_cap_pct: 82, disk_pass: diskPass,
          zone: gov.zone, run_cap: gov.run_cap,
          containers: {
            siddhi_core: { total, up: coreUp, down, unhealthy: sick },
            host_all: { total: lines.length || null, up: lines.length ? hostUp : null }
          },
          /* Quote this line instead of counting: a model that adds two scopes up produced
             "26/26 containers healthy" out of 11 watched services and 24 host containers. */
          containers_line: total == null
            ? (lines.length ? 'host_all: ' + hostUp + ' of ' + lines.length + ' containers up (watchdog unreadable, core scope unknown)' : 'container counts unreadable — say you could not read them')
            : 'siddhi_core: ' + coreUp + ' of ' + total + ' running · host_all: ' + hostUp + ' of ' + lines.length + ' up',
          containers_scope: 'siddhi_core = the SIDDHI services the host watchdog watches; host_all = every container on this VPS, lead-engine stack and helper containers included. Quote one scope and name it — a ratio across the two is meaningless.',
          containers_by_design_off: designedOff,
          by_design_note: designedOff.length ? designedOff.join('; ') + ' — owner decisions, not incidents. Do not report these as issues needing attention.' : null,
          abnormal_exits: killed, heals_24h: heals24h,
          verdict: reasons.length ? 'degraded' : 'healthy',
          verdict_reasons: reasons.length ? reasons : ['all measured gates pass'],
          snapshot: clamp(snap, 1500)
        };
      }
    },
    list_employees: {
      desc: 'List the AI employee roster with roles and open-work counts.',
      args: {},
      run: async () => {
        const r = await q("select slug||' | '||name||' | '||coalesce(role,'')||' | '||kind from siddhi_employees where active order by builtin desc, id");
        return { ok: true, employees: rows(r).map((l) => l) };
      }
    },
    list_assignments: {
      desc: 'Open assignments for an employee slug (or all).',
      args: { employee: 'string (optional)' },
      run: async ({ employee }) => {
        const where = employee ? `and employee_slug='${qq(clamp(employee, 60))}'` : '';
        const r = await q(`select id||' | '||employee_slug||' | '||title||' | '||priority||' | '||status from siddhi_assignments where status in ('queued','working') ${where} order by created_at desc limit 30`);
        return { ok: true, assignments: rows(r) };
      }
    },
    assign_task: {
      desc: 'Delegate a task to an AI employee (internal queue — no external side effect). Use this to make employees work in parallel.',
      args: { employee: 'slug', title: 'string', detail: 'string', priority: 'low|normal|high' },
      run: async ({ employee, title, detail, priority }) => {
        const r = await addAssignment({ employee_slug: employee, title, detail, priority });
        return { ok: true, assignment_id: r.id, employee, title };
      }
    },
    delegate_to_agent: {
      desc: 'Hand a goal to another specialized agent and get their live answer back. Use when the goal is clearly another employee’s lane (e.g. operations → fleet/stack/work/infra, messaging/retentions/DMs → inbox lane, content/publishing → creative lane, SEO/audit/rival → score lane). The employee runs its own agentic loop and returns its answer.',
      args: { employee: 'slug', goal: 'string', lane: 'agent|team|schedule (optional, agent default)' },
      run: async ({ employee, goal, lane }) => {
        const slug = String(employee || '').trim().toLowerCase();
        if (!slug || !goal) return { ok: false, error: 'employee + goal required' };
        const r0 = await q(`select 1 from siddhi_employees where slug='${qq(clamp(slug, 60))}' and active limit 1`);
        if (!r0) return { ok: false, error: 'unknown employee: ' + slug };
        const r = await fetch('http://127.0.0.1:3100/api/agent/run', {
          method: 'POST',
          headers: { ...ctx.internalHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ goal: clamp(goal, 3500), persona: slug, lane: (lane === 'team' || lane === 'schedule') ? lane : 'agent', conversation_id: 'deleg_' + Date.now() }),
          signal: AbortSignal.timeout(90000)
        }).then((x) => x.json()).catch((e) => ({ error: String(e.message || e) }));
        if (!r || r.error) return { ok: false, error: 'hand-off failed: ' + String(r && r.error).slice(0, 200) };
        const runId = r.run_id || (r.run && r.run.run_id) || (r.run && r.run.id);
        if (!runId) return { ok: false, error: 'hand-off returned no run_id', raw: r };
        const deadline = Date.now() + 90000;
        while (Date.now() < deadline) {
          const row = await q(`select status||chr(30)||coalesce(result,'') from siddhi_runs where run_id='${qq(runId)}'`);
          const parts = String(row || '').split('\x1e');
          if (parts[0] === 'done') return { ok: true, employee: slug, result: clamp(String(parts[1] || ''), 3000) };
          if (parts[0] === 'failed') return { ok: false, employee: slug, error: clamp(String(parts[1] || 'delegate run failed'), 500) };
          await new Promise((res) => setTimeout(res, 700));
        }
        return { ok: false, employee: slug, error: 'delegate timed out after 90s — the employee is still working' };
      }
    },
    complete_assignment: {
      desc: 'Mark an assignment complete after verifying the work.',
      args: { id: 'number' },
      run: async ({ id }) => {
        await q(`update siddhi_assignments set status='done', completed_at=now() where id=${Number(id) || 0}`);
        return { ok: true, id: Number(id) || 0 };
      }
    },
    crm_overview: {
      desc: 'CRM pipeline + leads + offers + audits snapshot.',
      args: {},
      run: async () => {
        const r = await q("select 'leads7d='||(select count(*) from siddhi_leads where created_at > now() - interval '7 days')||' deals='||(select count(*) from siddhi_crm_deals)||' offers='||(select count(*) from siddhi_approved_offers where active)");
        return { ok: true, summary: one(r) };
      }
    },
    /* ── bulk outreach + bulk import ───────────────────────────────────────────────────────────
       Same readers the CRM's Bulk Outreach console and import dialog poll, so a chat answer and the
       card on screen can never disagree. Nothing below sends: copy is built as drafts, and every move
       that puts a message in front of a lead (start/resume, auto-reply on, pacing to immediate) is
       STAGED for the owner's tap. Pause, cancel and stopping an import run at once — they only stop. */
    outreach_state: {
      desc: 'Live bulk-outreach telemetry measured from the campaign engine: leads in the CRM per reachable channel, running campaign count, the all-time per-platform ledger (sent/staged/failed/held), sends today per platform, the current pacing rule, how many actions wait for the owner tap, the cold-email cap and what is left today, and the REAL auto-reply engine state (global on/off, halted, mode, delay, unread threads, replies today, dead letters, per-chat mute). The FIRST field, "digest", is every one of those figures already written out in plain sentences and composed in code from these same live reads — report the digest, changing only its wording to fit, never omitting a figure in it and never saying a field was not reported. Quote its figures verbatim and name the platform each belongs to. This is the only tool that measures outreach pacing, campaign progress and auto-reply state — never answer those from crm_overview, an analytics card or memory.',
      args: {},
      run: async () => {
        if (!ctx.campaigns || !ctx.crmCtx) return { ok: false, error: 'the campaign engine is not loaded in this process — report that outreach state could not be read right now, never that there are no campaigns' };
        const s = await ctx.campaigns.outreachState(ctx.crmCtx);
        if (!s || s.ok !== true) return { ok: false, error: clamp((s && s.error) || 'the outreach state could not be read', 300) };
        const auto = s.autoreply || {}, g = auto.global || {}, t = s.totals || {}, L = s.leads || {}, T = s.today_by_platform || {}, E = s.email || {}, P = s.pacing || {};
        const n = (v) => (Number(v) || 0).toLocaleString('en-IN');
        const gap = P.pacing === 'immediate' ? 'immediate — no gap, messages go back to back'
          : 'human — a random ' + (Number(P.gap_min_s) || 5) + '–' + (Number(P.gap_max_s) || 10) + ' s gap between sends';
        const camps = (s.campaigns || []).slice(0, 8).map((c) => c.name + ' (' + c.status + ', ' + n(c.sent) + '/' + n(c.total) + ' sent, ' + n(c.held) + ' held, ' + n(c.failed) + ' failed)');
        /* The numbers are composed here, in code, from the same live reads the CRM card shows. A model
           paraphrasing raw JSON has already dropped real fields ("pacing not reported" while pacing was in
           the payload), so the answer is built once, correctly, and the tool loop is told to quote it. */
        const digest = 'RUNNING CAMPAIGNS: ' + (Number(s.running) || 0) + (camps.length ? ' — ' + camps.join('; ') : ' — none in flight') +
          '. LEADS IN CRM: ' + n(L.total) + ' reachable — WhatsApp ' + n(L.whatsapp) + ', email ' + n(L.email) + ', Instagram ' + n(L.instagram) +
          '. ALL-TIME LEDGER: sent ' + n(t.sent) + ', staged ' + n(t.staged) + ', failed ' + n(t.failed) + ', held ' + n(t.held) +
          '. SENT TODAY: WhatsApp ' + n(T.whatsapp) + ', email ' + n(T.email) + ', Instagram ' + n(T.instagram) +
          '. COLD EMAIL: ' + n(E.remaining) + ' of ' + n(E.cold_cap) + ' left today (' + n(E.staged_today) + ' staged so far)' +
          '. PACING: ' + gap + '. APPROVALS WAITING FOR A TAP: ' + (Number(s.approvals_waiting) || 0) +
          '. AUTO-REPLY: ' + (g.enabled ? 'ON' : 'OFF') + (g.halted ? ' but currently HALTED' : '') + ' — mode ' + (g.mode || 'unknown') +
          ', ' + (Number(g.delay_seconds) || 0) + ' s wait before replying, auto-send ' + (g.autosend ? 'ON' : 'OFF') +
          ', unread threads ' + n(auto.unread_threads) + ', replies today ' + n(auto.replies_today) + ', outbound today ' + n(auto.out_today) +
          ', dead-lettered in 24h ' + n(auto.dead_lettered_24h) +
          ', chats tracked ' + n((auto.chats || []).length) + ((auto.chats || []).filter((c) => c.paused).length ? ' (' + (auto.chats || []).filter((c) => c.paused).length + ' individually paused)' : ' (none individually paused)') +
          (((auto.problems || []).length) ? '. PROBLEMS: ' + auto.problems.slice(0, 3).join('; ') : '');
        return {
          digest,
          ok: true,
          leads: s.leads,
          running_campaigns: s.running,
          totals_all_campaigns: s.totals,
          per_platform_ledger: s.per_platform,
          sent_today_by_platform: s.today_by_platform,
          cold_email: s.email,
          pacing: s.pacing,
          approvals_waiting: s.approvals_waiting,
          autoreply: {
            enabled: g.enabled, label: g.label, mode: g.mode, delay_seconds: g.delay_seconds,
            halted: g.halted, autosend: g.autosend, owner_intent: g.intent,
            unread_threads: auto.unread_threads, replies_today: auto.replies_today,
            out_today: auto.out_today, dead_lettered_24h: auto.dead_lettered_24h,
            session: g.session, problems: (auto.problems || []).slice(0, 5),
            chats: (auto.chats || []).slice(0, 10).map((c) => ({ chat_id: c.chat_id, state: c.state, paused: c.paused, wanted: c.wanted }))
          },
          campaigns: (s.campaigns || []).slice(0, 8).map((c) => ({
            id: c.id, name: c.name, status: c.status, platforms: c.platforms, pacing: c.pace,
            total: c.total, sent: c.sent, staged: c.staged, failed: c.failed, held: c.held,
            progress_pct: c.progress, eta: c.eta, copy_mode: c.copy_mode, error: c.error || ''
          }))
        };
      }
    },
    campaign_detail: {
      desc: 'One campaign in full: totals, per-platform breakdown, and up to 40 real built message rows with the address, subject and body each lead would actually receive, plus why any row is held or failed. Use this to REVIEW outreach copy before recommending a start — the copy is what is stored, not a re-write of it.',
      args: { id: 'number' },
      run: async ({ id }) => {
        if (!ctx.campaigns || !ctx.crmCtx) return { ok: false, error: 'the campaign engine is not loaded in this process' };
        const d = await ctx.campaigns.detail(ctx.crmCtx, Number(id) || 0);
        if (!d || d.ok !== true) return { ok: false, error: clamp((d && d.error) || 'no such campaign', 300) };
        return {
          ok: true, campaign: d.campaign, counts: d.counts, pumping: !!d.pumping,
          sample: (d.sample || []).slice(0, 12).map((r) => ({
            platform: r.platform, status: r.status, lead: r.lead, address: r.address,
            subject: r.subject, body: clamp(r.body, 400), reason: r.reason, error: r.error, sent_at: r.sent_at
          }))
        };
      }
    },
    import_jobs: {
      desc: 'The bulk import queue, read live from siddhi_import_jobs: every recent Google Sheet and CSV/Excel job with its source, rows read, rows written, batches, cursor row, declared total, status and error. A job in reading/writing is still running on the server even if the owner closed the dialog. Use this before saying an import finished, stalled or lost rows.',
      args: { limit: 'number (optional, max 20, default 8)' },
      run: async ({ limit }) => {
        if (!ctx.importer || !ctx.crmCtx) return { ok: false, error: 'the import engine is not loaded in this process' };
        const r = await ctx.importer.listJobs(ctx.crmCtx, Math.min(20, Number(limit) || 8));
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && r.error) || 'the import queue could not be read', 300) };
        return { ok: true, jobs: (r.jobs || []).map((j) => ({ id: j.id, source: j.source, tab: j.tab, status: j.status, rows_read: j.rows_read, rows_written: j.rows_written, batches: j.batches, cursor_row: j.cursor_row, total_rows: j.total_rows, error: j.error, created_at: j.created_at, finished_at: j.finished_at })) };
      }
    },
    campaign_build: {
      desc: 'Build a bulk outreach campaign from the CRM: picks the leads matching the selection, and for each one writes the per-platform message FROM THE CONTEXT YOU GIVE (the brief is what the lead should hear; copy_mode "agent" lets SIDDHI personalise the built rows, "template" uses the platform default). Creates a DRAFT only — nothing is sent, no channel is touched, and it cannot start itself. Report the counts it returns (leads, built rows, held + why) and then stage the start with campaign_control if the owner wants it moving.',
      args: {
        name: 'string', brief: 'string (the outreach context, 1-2 lines — required unless a template is given)',
        platforms: 'string (csv of whatsapp,email,instagram — at least one)',
        copy_mode: 'string (optional agent|template, default agent)', pacing: 'string (optional human|immediate, default human)',
        selection_json: 'string (optional JSON: {"stages":[..],"sources":[..],"reach":"phone|email|either","q":"text","limit":N,"exclude_contacted":true})'
      },
      run: async ({ name, brief, platforms, copy_mode, pacing, selection_json }) => {
        if (!ctx.campaigns || !ctx.crmCtx) return { ok: false, error: 'the campaign engine is not loaded in this process' };
        let selection = {};
        if (selection_json) { try { selection = JSON.parse(String(selection_json)) || {}; } catch { return { ok: false, error: 'selection_json is not valid JSON — nothing was created.' }; } if (selection === null || typeof selection !== 'object' || Array.isArray(selection)) return { ok: false, error: 'selection_json must be a JSON object — nothing was created.' }; }
        const r = await ctx.campaigns.create(ctx.crmCtx, {
          name, brief, platforms, copy_mode, pacing, selection,
          gap_min_s: Number(selection.gap_min_s) || undefined, gap_max_s: Number(selection.gap_max_s) || undefined
        });
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && r.error) || 'the campaign could not be built', 300) };
        return { ok: true, draft: true, sent: false, campaign: r.campaign, build: r.build, next: 'Review it with campaign_detail, then campaign_control start — that stages for the owner tap.' };
      }
    },
    campaign_control: {
      desc: 'Move a campaign: start / resume / pause / cancel. start and resume ARE A SEND — they stage for the owner tap and fire only when it is tapped; report the staged id and say so. pause and cancel stop traffic at once and need no tap (halting is never an outbound act). Read outreach_state first so the answer quotes the live counts being changed.',
      args: { id: 'number', action: 'string (start|resume|pause|cancel)', note: 'string (optional — what the owner is approving)' },
      run: async ({ id, action, note }) => {
        const campId = Number(id) || 0;
        const act = String(action || '').trim().toLowerCase();
        if (!campId) return { ok: false, error: 'Name the campaign you mean.' };
        if (act === 'pause' || act === 'cancel') {
          if (!ctx.campaigns || !ctx.crmCtx) return { ok: false, error: 'the campaign engine is not loaded in this process' };
          const r = await ctx.campaigns.set(ctx.crmCtx, campId, act === 'pause' ? 'pausing' : 'cancelling');
          return r && r.ok ? { ok: true, ran: true, action: act, campaign: r.campaign } : { ok: false, error: clamp((r && r.error) || 'that campaign could not be ' + act + 'ed', 300) };
        }
        if (act !== 'start' && act !== 'resume') return { ok: false, error: 'Unknown campaign action. Use start, resume, pause or cancel.' };
        const c = ctx.campaigns && ctx.crmCtx ? await ctx.campaigns.detail(ctx.crmCtx, campId).catch(() => null) : null;
        const head = c && c.campaign ? c.campaign : null;
        if (head && ['done', 'cancelled'].includes(head.status)) return { ok: false, error: 'That campaign already ' + (head.status === 'done' ? 'finished' : 'stopped') + ' — build a new one to message these leads again.' };
        if (head && !(Number(head.total) > 0)) return { ok: false, error: 'This campaign has no lead to reach yet. Import leads or widen the selection first — nothing was staged.' };
        const platforms = head && Array.isArray(head.platforms) ? head.platforms.join(' + ') : 'the campaign leads';
        const pace = head && head.pace ? head.pace : 'human pace';
        return waStage('/api/crm/campaign', { id: campId, action: act }, 'crm-campaign-' + act,
          'Start outreach: ' + clamp(note || (head && head.name) || ('campaign ' + campId), 200) + ' — ' + platforms + ', ' + pace + ', '
          + (head ? (Number(head.total) || 0) + ' message(s) queued' : 'see the campaign row')
          + (head && head.eta ? ', ' + head.eta : '') + '. Tapping this sends real messages to real leads.');
      }
    },
    crm_autoreply: {
      desc: 'Turn SIDDHI auto-reply on or off — globally, or for named leads/chats (scope "chats" + chat_ids, which mutes or un-mutes that WhatsApp conversation). STAGES for the owner tap: enabling means Siddhi answers real inbound chats on its own, so nothing flips until the owner taps it. Read outreach_state first and quote the live state being changed (enabled/halted/delay/unread).',
      args: { enabled: 'boolean (true = Siddhi answers waiting chats, false = stop)', scope: 'string (optional all|chats, default all)', chat_ids: 'string (optional csv of chat JIDs or phone numbers, for scope=chats)', note: 'string (optional — why, shown to the owner in Approvals)' },
      run: async ({ enabled, scope, chat_ids, note }) => {
        const want = enabled === true || enabled === 'true' || enabled === '1';
        const sc = String(scope || 'all').toLowerCase() === 'chats' ? 'chats' : 'all';
        const ids = sc === 'chats' ? String(chat_ids || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50) : [];
        if (sc === 'chats' && !ids.length) return { ok: false, error: 'For scope=chats name the chats — nothing was staged.' };
        return waStage('/api/crm/autoreply', Object.assign({
          enabled: want, scope: sc, via: 'siddhi-agent', note: String(note || '').slice(0, 300)
        }, sc === 'chats' ? { chat_ids: ids } : {}), 'crm-autoreply-' + sc,
          'Auto-reply ' + (want ? 'ON' : 'OFF') + (sc === 'chats' ? ' for ' + ids.length + ' chat(s)' : ' for the whole CRM line') + ' — ' + clamp(note || 'owner asked from the CRM', 240)
          + (want ? ' · while ON, Siddhi answers waiting one-to-one chats by itself within the caps.' : ' · waiting chats then need a human reply.'));
      }
    },
    crm_pacing: {
      desc: 'Set the outreach pace: "human" (a random gap between gap_min_s and gap_max_s, default 5-10 s, so multi-platform sending looks like a person typing) or "immediate" (no gap — messages go out back to back). STAGES for the owner tap, because switching to immediate removes the human buffer on every live campaign. Read outreach_state first and say what the pace currently is.',
      args: { pacing: 'string (human|immediate)', gap_min_s: 'number (optional, 1-120, default 5)', gap_max_s: 'number (optional, >= gap_min_s, 1-300, default 10)', note: 'string (optional)' },
      run: async ({ pacing, gap_min_s, gap_max_s, note }) => {
        const mode = String(pacing || '').toLowerCase() === 'immediate' ? 'immediate' : 'human';
        const gmin = Math.max(1, Math.min(120, Number(gap_min_s) || 5));
        const gmax = Math.max(gmin, Math.min(300, Number(gap_max_s) || (mode === 'immediate' ? 1 : 10)));
        return waStage('/api/crm/outreach/pacing', { pacing: mode, gap_min_s: gmin, gap_max_s: gmax, apply_to_running: true }, 'crm-pacing',
          'Outreach pace → ' + (mode === 'immediate' ? 'IMMEDIATE, no gap between sends' : 'human, random ' + gmin + '–' + gmax + ' s between sends') + ' (applies to running campaigns) — ' + clamp(note || 'owner asked for this pace', 240));
      }
    },
    import_control: {
      desc: 'Stop a bulk import that is still running on the server (a sheet job or a browser-pushed CSV/Excel job). Halting an import only stops work — it writes nothing and deletes nothing, so it runs at once. Finished rows already sit in the CRM and the job stays resumable.',
      args: { id: 'number' },
      run: async ({ id }) => {
        if (!ctx.importer || !ctx.crmCtx) return { ok: false, error: 'the import engine is not loaded in this process' };
        const r = await ctx.importer.cancelJob(ctx.crmCtx, Number(id) || 0);
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && r.error) || 'that import could not be stopped', 300) };
        return { ok: true, ran: true, job: r.job };
      }
    },
    shell: {
      desc: 'Restricted autonomous diagnostics: uptime, date, uname, nproc, df, free and docker ps snapshots. General commands and credential-bearing files require the owner-controlled computer.',
      args: { cmd: 'string', timeout_ms: 'number (optional, max 120000)' },
      run: async ({ cmd, timeout_ms }) => {
        const c = String(cmd || '').trim();
        if (!c) return { ok: false, error: 'empty command' };
        if (/^docker ps(?: -a)?$/.test(c)) return tools.fleet_pulse.run();
        if (/^free(?: -m)?$/.test(c)) return { ok: true, ...governor.state() };
        const parts = c.split(/\s+/), program = parts.shift();
        const flags = { uptime: [], date: ['-u', '-Iseconds'], uname: ['-a', '-r', '-s', '-m'], nproc: [], df: ['-h', '-m', '-P', '/', '/tmp'] };
        if (!Object.prototype.hasOwnProperty.call(flags, program) || parts.some(part => !flags[program].includes(part))) return { ok: false, blocked: true, error: 'Only bounded diagnostics run autonomously. Open the owner-controlled computer for general commands.' };
        const out = await new Promise((resolve) => {
          execFile(program, parts, { timeout: Math.min(Number(timeout_ms) || 10000, 15000), maxBuffer: 128 * 1024, cwd: '/tmp', uid: 65534, gid: 65534, env: { PATH: '/usr/bin:/bin', LANG: 'C' } }, (err, stdout, stderr) => {
            resolve({ ok: !err, exit: err ? (err.code || 1) : 0, stdout: clamp(stdout, 6000), stderr: clamp(stderr, 1500) });
          });
        });
        return out;
      }
    },
    web_search: {
      desc: 'Sovereign meta-search across Google/DDG/Bing via in-fleet SearXNG (no keys, no accounts). Use FIRST for any web research, lead finding, competitor lookup.',
      args: { query: 'string', limit: 'number (optional, default 8)' },
      run: async ({ query, limit }) => {
        const search = require('./search');
        return await search.search(query, Number(limit) || 8);
      }
    },
    web_read: {
      desc: 'Read any web page as clean markdown (Steel headless browser, no login). Use to research a URL the owner names, or to verify a claim before acting.',
      args: { url: 'string' },
      run: async ({ url }) => {
        const browser = require('./browser');
        const u = String(url || '').trim();
        if (!/^https?:\/\//i.test(u)) return { ok: false, error: 'http(s) url required' };
        const r = await browser.scrape(u);
        return r.ok ? { ok: true, url: r.url, content: clamp(r.content, 8000) } : r;
      }
    },
    web_session_open: {
      desc: 'Open a URL in the live Steel web chamber (headless Chromium). The owner can watch it in SIDDHI WEB. Use for JS-heavy sites that web_read cannot parse.',
      args: { url: 'string' },
      run: async ({ url }) => {
        const browser = require('./browser');
        return await browser.open(String(url || '').trim());
      }
    },
    web_click: {
      desc: 'Click in the live Steel web chamber by coordinates (1600x1000) or CSS selector.',
      args: { x: 'number (optional)', y: 'number (optional)', selector: 'string (optional)' },
      run: async ({ x, y, selector }) => {
        const browser = require('./browser');
        if (selector) return await browser.clickSelector(selector);
        return await browser.click(Number(x) || 0, Number(y) || 0);
      }
    },
    web_type: {
      desc: 'Type into the focused element of the live Steel web chamber.',
      args: { text: 'string' },
      run: async ({ text }) => require('./browser').type(String(text || '').slice(0, 2000))
    },
    web_key: {
      desc: 'Press a key in the live Steel web chamber (Return, Tab, Escape, ArrowDown, Control+l ...).',
      args: { keys: 'string' },
      run: async ({ keys }) => require('./browser').press(String(keys || 'Return').slice(0, 40))
    },
    desk_open: {
      desc: 'Open a URL in the SIDDHI Linux window (Glassbox Firefox — visible live to the owner in SIDDHI DESK). Owner gesture authorizes navigation.',
      args: { url: 'string' },
      run: async ({ url }) => require('./desktop').open(String(url || '').trim())
    },
    desk_type: {
      desc: 'Type text into the focused window of the SIDDHI Linux window.',
      args: { text: 'string' },
      run: async ({ text }) => require('./desktop').type(String(text || '').slice(0, 2000))
    },
    desk_key: {
      desc: 'Press a key combo in the SIDDHI Linux window (Return, Tab, Escape, ctrl+l, ctrl+t ...).',
      args: { keys: 'string' },
      run: async ({ keys }) => require('./desktop').key(String(keys || '').slice(0, 60))
    },
    desk_click: {
      desc: 'Click absolute coords in the SIDDHI Linux window (display 1600x1000).',
      args: { x: 'number', y: 'number' },
      run: async ({ x, y }) => require('./desktop').click(Number(x) || 0, Number(y) || 0)
    },
    desktop_exec: {
      desc: 'Request general command execution in the owner-controlled computer. Autonomous execution is unavailable without an isolated runtime; provide the command for owner review instead.',
      args: { cmd: 'string' },
      run: async ({ cmd }) => {
        const c = String(cmd || '').trim();
        if (!c) return { ok: false, error: 'empty command' };
        return { ok: false, needs_owner: true, command: c, error: 'General computer commands require owner-controlled execution. No command was run.' };
      }
    },
    write_file: {
      desc: 'WRITE a file inside the SIDDHI Linux window. RELIABLE PATH for any file you want to create — no shell, no heredoc, no quoting mistakes. Use for index.html, app.js, styles.css, any source file. Path must be /root/site, /root/app or /tmp.',
      args: { path: 'string (/root/site/..., /root/app/..., /tmp/...)', content: 'string (file contents)' },
      run: async ({ path, content }) => {
        const p = String(path || '').trim();
        const body = String(content || '');
        if (!p) return { ok: false, error: 'path required' };
        if (body.length > 250000) return { ok: false, error: 'content too large (250KB max); split or use a builder' };
        const r = await require('./desktop').writeFile(p, body);
        return r;
      }
    },
    mkdir: {
      desc: 'Create a directory inside the SIDDHI Linux window (scratch paths only: /root/site, /root/app, /tmp).',
      args: { path: 'string (/root/site/..., /root/app/..., /tmp/...)' },
      run: async ({ path }) => require('./desktop').mkdir(String(path || '').trim())
    },
    eyes_look: {
      desc: 'SIDDHI EYES: screenshot the current screen and get a vision-model reading. source: desktop (SIDDHI DESK) or web (Steel chamber). Ask specific questions ("what is the focused field?", "read the price table").',
      args: { question: 'string', source: 'desktop|web (default desktop)' },
      run: async ({ question, source }) => {
        const src = String(source || 'desktop').toLowerCase() === 'web' ? 'web' : 'desktop';
        let img = null;
        if (src === 'web') {
          const r = await require('./browser').screenshot();
          if (r && r.ok) img = r.dataUrl;
        } else {
          const r = await require('./desktop').shot();
          if (r && r.ok) img = r.dataUrl;
        }
        if (!img) return { ok: false, error: src + ' screenshot failed' };
        const r = await require('./eyes').ask(String(question || '').slice(0, 1200) || 'Describe this screen precisely — visible text, focused element, what clicking would do.', img);
        return r.ok ? { ok: true, source: src, answer: clamp(r.answer, 3000) } : r;
      }
    },
    web_insta_explore: {
      desc: 'Instagram explore feed (public): scroll a human-paced explore session, return post cards (url/alt text). READ-ONLY. Use for research, trends, hashtag intel — never for action.',
      args: { goal: 'string (optional, what to look for)', max_posts: 'number (optional, default 6)' },
      run: async ({ goal, max_posts }) => {
        try {
          const browser = require('./browser');
          const social = require('./social');
          const nav = await browser.open('https://www.instagram.com/explore/');
          if (!nav || !nav.ok) return { ok: false, error: 'instagram unreachable: ' + ((nav && nav.error) || 'open failed') };
          const page = null; /* browser.js keeps the page internal; use scrape of the opened page */
          const r = await browser.read();
          const links = [];
          const md = String((r && r.text) || '');
          const re = /https?:\/\/www\.instagram\.com\/(p|reel)\/[A-Za-z0-9_-]+/g;
          let m;
          while ((m = re.exec(md)) && links.length < Math.max(1, Math.min(12, Number(max_posts) || 6))) {
            if (!links.includes(m[0])) links.push(m[0]);
          }
          return { ok: !!links.length || md.length > 0, url: nav.url, note: 'paced read complete — like/comment actions STAGE for owner tap, never auto', posts: links, text_sample: md.slice(0, 1200) };
        } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
      }
    },
    web_like_stage: {
      desc: 'STAGE a like for owner approval. NEVER executes — persists an approval the owner must tap in Approvals. Use for Instagram/X/Facebook/LinkedIn posts.',
      args: { platform: 'string', target: 'string (post url or id)', body: 'string (optional note)' },
      run: async ({ platform, target, body }) => {
        try {
          if (!target) return { ok: false, error: 'target required' };
          const social = require('./social');
          return await social.stagePublish(q, qq, { action: 'like', platform, target, body, url: target, persona: 'prakamya' });
        } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
      }
    },
    web_comment_stage: {
      desc: 'STAGE a comment for owner approval (Hinglish-casual for WhatsApp/Instagram, formal English for LinkedIn). NEVER posts — persists an approval the owner taps in Approvals.',
      args: { platform: 'string', target: 'string (post url or id)', text: 'string' },
      run: async ({ platform, target, text }) => {
        try {
          if (!target || !text) return { ok: false, error: 'target and text required' };
          const social = require('./social');
          return await social.stagePublish(q, qq, { action: 'comment', platform, target, body: text, url: target, persona: 'vashitva' });
        } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
      }
    },
    web_scroll: {
      desc: 'Human-paced scroll of the live Steel page (small jittered wheel ticks with pauses between). Read-only. Use for feeds — Instagram, X, news, LinkedIn — to capture what is visible.',
      args: { dy: 'number (optional signed px, default ~380 per tick)', ticks: 'number (optional, default 2, max 6)' },
      run: async ({ dy, ticks }) => {
        try {
          const browser = require('./browser');
          const social = require('./social');
          const n = Math.max(1, Math.min(6, Number(ticks) || 2));
          let scrolled = 0;
          for (let i = 0; i < n; i++) {
            const amount = dy == null ? (280 + Math.floor(Math.random() * 180)) : Math.abs(Number(dy) || 380) * Math.sign(Number(dy) || 1);
            await browser.scroll(amount);
            scrolled += Math.abs(amount);
            await social.human('glance');
          }
          return { ok: true, scrolled_px: scrolled, ticks: n };
        } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
      }
    },
    composio_status: {
      desc: 'LIVE check — is the SIDDHI CONNECT work-app gateway configured and reachable? Reports whether that gateway is switched on for this workspace and whether its key is valid. All composio_* tools fail without this.',
      args: {},
      run: async () => {
        try { return await require('./composio').status(); }
        catch (e) { return { ok: false, error: String(e.message).slice(0, 300) }; }
      }
    },
    composio_accounts: {
      desc: 'LIST connected work-app accounts — which SaaS are actually wired (Gmail, Drive, Sheets, GitHub, Notion, Stripe, HubSpot…). ALWAYS call this before claiming any SIDDHI CONNECT work-app integration works.',
      args: {},
      run: async () => {
        try { return await require('./composio').connectedAccounts(); }
        catch (e) { return { ok: false, error: String(e.message).slice(0, 300) }; }
      }
    },
    composio_toolkits: {
      desc: 'SEARCH the SIDDHI CONNECT work-app catalog for supported apps. This lists toolkits, not executable actions or argument schemas. Use composio_tools to discover exact action slugs and inputs.',
      args: { search: 'string (optional)', limit: 'number (optional, default 20, max 50)' },
      run: async ({ search, limit }) => {
        try { const r = await require('./composio').toolkits(search, Math.min(50, Math.max(1, Number(limit) || 20))); return r; }
        catch (e) { return { ok: false, error: String(e.message).slice(0, 300) }; }
      }
    },
    composio_tools: {
      desc: 'DISCOVER real work-app actions and complete input schemas through SIDDHI CONNECT. Example: {"toolkit":"gmail","query":"list unread messages","limit":2}. For one exact action use {"toolSlug":"GMAIL_FETCH_EMAILS"}. Returned slugs and schemas are provider evidence, not proof of authorization or execution. Do not guess action names. No action executes here.',
      args: { toolkit: 'string (toolkit slug; required unless toolSlug is supplied)', query: 'string (optional action search)', toolSlug: 'string (optional exact provider action slug)', limit: 'number (optional integer 1-3, default 2)', cursor: 'string (optional pagination cursor returned by discovery)' },
      run: async ({ toolkit, query, toolSlug, limit = 2, cursor }) => {
        if (!Number.isInteger(limit) || limit < 1 || limit > 3) return { ok: false, error: 'Discovery limit must be an integer from 1 to 3.' };
        try {
          const result = await require('./composio').tools({ toolkit, query, slug: toolSlug, limit, cursor });
          if (result.ok && JSON.stringify(result.tools).length > 16000) return { ok: false, error: 'Action schemas exceed the working-context budget. Request one exact toolSlug.' };
          return result;
        } catch { return { ok: false, error: 'Work-app action discovery is unavailable through SIDDHI CONNECT.' }; }
      }
    },
    composio_read: {
      desc: 'EXECUTE a work-app action discovered with composio_tools only when current provider metadata explicitly marks it readOnlyHint. Unknown, deprecated and unclassified actions cannot execute here. Every write uses composio_stage_write.',
      args: { toolSlug: 'string (exact action slug returned by composio_tools)', args: 'object (inputs matching its inputSchema)' },
      run: async ({ toolSlug, args = {} }) => {
        if (typeof toolSlug !== 'string' || !/^[A-Za-z0-9_]{1,160}(?![\s\S])/.test(toolSlug) || !args || typeof args !== 'object' || Array.isArray(args)) return { ok: false, error: 'Exact toolSlug and an input object are required.' };
        try {
          const client = require('./composio'), discovered = await client.tools({ slug: toolSlug, limit: 1 });
          if (!discovered.ok) return discovered;
          const action = discovered.tools[0];
          if (!action || action.slug !== toolSlug) return { ok: false, error: 'Action not found in the provider catalog.' };
          if (action.deprecated || !action.tags.includes('readOnlyHint') || action.tags.some((tag) => /^(createHint|updateHint|deleteHint|destructiveHint|writeHint)$/.test(tag))) return { ok: false, error: 'Provider does not confirm this as a current read-only action. Stage it for owner approval instead.' };
          return await client.executeTool(toolSlug, args, undefined, action.version);
        } catch { return { ok: false, error: 'The work-app read operation was not confirmed.' }; }
      }
    },
    composio_stage_write: {
      desc: 'STAGE an exact discovered work-app action (SIDDHI CONNECT) for owner approval. Validates current catalog membership before saving a draft; never executes the action. Explain the proposed change and required owner review in note.',
      args: { toolSlug: 'string (exact action slug returned by composio_tools)', args: 'object (inputs matching its inputSchema)', note: 'string (proposed effect and what the owner should review)' },
      run: async ({ toolSlug, args = {}, note }) => {
        if (typeof toolSlug !== 'string' || !/^[A-Za-z0-9_]{1,160}(?![\s\S])/.test(toolSlug) || !args || typeof args !== 'object' || Array.isArray(args)) return { ok: false, error: 'Exact toolSlug and an input object are required.' };
        const slug = toolSlug;
        const noteTxt = String(note || ('Staged work-app action: ' + slug)).slice(0, 400);
        try {
          const discovered = await require('./composio').tools({ slug, limit: 1 });
          if (!discovered.ok) return discovered;
          const action = discovered.tools[0];
          if (!action || action.slug !== slug || action.deprecated) return { ok: false, error: 'Action is missing or deprecated in the provider catalog.' };
          const op = { method: 'POST', path: '/composio/execute', body: { toolSlug: slug, args, userId: process.env.COMPOSIO_OWNER_USER_ID || 'siddhi-owner', version: action.version, created: 'agent' }, action: 'composio-' + action.toolkit, note: noteTxt, persona: personaOf(), goal: currentGoal(), created_by: 'owner' };
          /* Composio writes hit a provider — external, so the policy refuses at every tier */
          const auto = await tryAutoExecute(op);
          if (auto) return auto;
          const s = await stageOp(q, qq, op);
          return { ok: true, staged: true, staged_id: s.id, deduped: s.deduped, action: 'composio-' + slug.split('_')[0], note: noteTxt + ' — Approve in SIDDHI CONNECT → Approvals before it fires.' };
        } catch (e) { return { ok: false, error: String(e.message).slice(0, 300) }; }
      }
    },
    http_get: {
      desc: 'Fetch a URL (GET only, read-only). Use to check services, docs, or public APIs.',
      args: { url: 'string', max_chars: 'number (optional)' },
      run: async ({ url, max_chars }) => {
        const u = String(url || '').trim();
        if (!/^https?:\/\//i.test(u)) return { ok: false, error: 'http(s) url required' };
        try {
          const r = await fetch(u, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'SiddhiAgent/1.0' } });
          const t = await r.text();
          return { ok: r.ok, status: r.status, body: clamp(t, Number(max_chars) || 4000) };
        } catch (e) { return { ok: false, error: String(e.message).slice(0, 200) }; }
      }
    },
    report_owner: {
      desc: 'Push a tell-first report to the owner feed (proactive update, no question asked). Optional widget renders a live card in the owner stream: {kind:"soundbox"|"score"|"fuel"|"signal", title, lines:[], metrics:[{label,value}], tap:{label,action}}.',
      args: { title: 'string', body: 'string', severity: 'info|warn|critical', widget: 'object (optional live card)' },
      run: async ({ title, body, severity, widget }) => {
        let w = null;
        if (widget && typeof widget === 'object') { try { w = JSON.stringify(widget).slice(0, 4000); } catch {} }
        const r = await q(`insert into siddhi_reports (persona, kind, severity, title, body, widget)
          values ('agent','run','${['info','warn','critical'].includes(String(severity)) ? severity : 'info'}','${qq(clamp(title, 160))}','${qq(clamp(body, 4000))}',${w ? "'" + qq(w) + "'::jsonb" : 'null'}) returning id`);
        const id = Number(one(r)) || null;
        publish(null, { type: 'report', report_id: id, title: clamp(title, 160), severity: severity || 'info', widget: w ? JSON.parse(w) : null });
        return { ok: true, report_id: id };
      }
    },
    zernio_status: {
      desc: 'SIDDHI CONNECT is the official verified Siddhi gateway to 42 channels (X, IG, FB, LinkedIn, TikTok, YouTube, Pinterest, Bluesky, Threads, Google Business, WhatsApp, Telegram, Discord, Slack, LINE, WeChat, all 9 ad networks, email/Gmail/Outlook/IMAP, GA4, HubSpot, Stripe, Shopify). Checks whether the posting gateway is switched on for this workspace and reachable, plus your plan and remaining usage. Use when the owner asks about social accounts or posting.',
      args: {},
      run: async () => await zernio.status()
    },
    zernio_platforms: {
      desc: 'Full 42-platform catalog grouped (Social Posting / Messaging / Telephony / Advertising / Blogs & Commerce / CRM & Payments / Analytics / Email & Calendar) with each platform’s API value, name and icon. Use to answer “which platforms can you connect?”',
      args: {},
      run: async () => ({ ok: true, groups: zernio.PLATFORM_GROUPS.map((g) => ({ group: g.group, icon: g.icon, items: g.items.map(([v, n, i]) => ({ platform: v, name: n, icon: i })) })) })
    },
    zernio_accounts: {
      desc: 'List the social accounts connected through SIDDHI CONNECT (needs the gateway key configured for this workspace). Returns id/platform/username/profileId for each connected social account. If the gateway is not switched on, returns setup instructions — restate them to the owner in your own brand-free words ("the posting gateway is not switched on for this workspace"), never naming the underlying provider or any environment variable.',
      args: { profileId: 'string (optional)' },
      run: async ({ profileId }) => await zernio.accounts(profileId)
    },
    zernio_analytics: {
      desc: 'SIDDHI CONNECT cross-platform analytics snapshot (post/account metrics, follower growth, best-time). Needs the posting gateway switched on for this workspace.',
      args: { accountId: 'string (optional)', platform: 'string (optional)' },
      run: async ({ accountId, platform }) => await zernio.analytics({ accountId, platform })
    },
    zernio_usage: {
      desc: 'Live SIDDHI CONNECT plan + usage stats (gateway path /v1/usage-stats). Shows plan limits, API headroom, spend window. Zero risk. Use when asked about plan limits, quota or cost.',
      args: {},
      run: async () => await zernio.usage()
    },
    zernio_posts: {
      desc: 'List recent posts and drafts held by SIDDHI CONNECT (needs the posting gateway switched on for this workspace). Use status="draft" to list staged drafts, status="scheduled" for scheduled, or omit for recent published. Returns the raw post objects from the gateway. IMPORTANT: for a messaging channel (WhatsApp, Telegram, Discord, Slack, IG DM) this counts published posts and is legitimately 0 even on the busiest line — use connect_inbox for the real state of a chat channel.',
      args: { status: 'string: draft | scheduled | published | failed (optional)', limit: 'number (optional, default 10)', profileId: 'string (optional)' },
      run: async ({ status, limit, profileId }) => await zernio.posts({ status, limit, profileId })
    },
    connect_inbox: {
      desc: 'LIVE state of a connected MESSAGING channel (WhatsApp, Telegram, Discord, Slack, IG DM…) read straight from SIDDHI CONNECT: how many conversations are open, how many messages are waiting for a reply, the timestamp of the newest activity, and the latest message per conversation with who it came from. This is the tool for “check my WhatsApp”, “any new messages?”, “is my WhatsApp connected and active?”. Read-only — it never sends, replies or marks anything. A posts/analytics count of 0 does NOT mean the line is idle; quote what this returns instead.',
      args: { platform: 'string: messaging slug, e.g. whatsapp (optional, default whatsapp)', limit: 'number (optional, default and max 100 — the deepest read the gateway gives)' },
      run: async ({ platform, limit }) => {
        const p = String(platform || 'whatsapp').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '');
        if (!p) return { ok: false, error: 'platform must be a messaging slug such as whatsapp' };
        const r = await zernio.inboxConversations({ platform: p, limit: Math.min(Number(limit) || 100, 100) }).catch((e) => ({ ok: false, error: String(e && e.message || e).slice(0, 160) }));
        if (!r || r.ok !== true) return { ok: false, platform: p, error: clamp((r && (r.throttled || r.error)) || 'inbox unreadable', 220), conversations: null, throttled: !!(r && r.throttled) };
        const cs = Array.isArray(r.conversations) ? r.conversations : [];
        const at = (c) => Date.parse((c && c.updatedTime) || '') || 0;
        const iso = (c) => (at(c) ? new Date(at(c)).toISOString() : null);
        const sorted = cs.slice().sort((a, b) => at(b) - at(a));
        const waiting = cs.reduce((n, c) => n + (Number(c && c.unreadCount) || 0), 0);
        /* Which 6 chats to surface depends on what the owner asked. A pure recency ranking pushed the
           person they named down to 4th-6th place and out of the read, so the answer quoted a preview
           for the wrong chat. Goal match first, then traffic, then recency. */
        const flat = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
        const gFlat = flat(currentGoal()), gDigits = String(currentGoal() || '').replace(/\D/g, '');
        const rel = (c) => {
          let s = 0;
          const dg = String((c && c.phone) || '').replace(/\D/g, '');
          if (dg.length >= 8 && gDigits.includes(dg.slice(-8))) s += 1000;
          const nm = flat(c && c.name);
          if (nm && c && c.hasName && nm.split(' ').some((w) => w.length > 2 && gFlat.includes(w))) s += 500;
          return s + 60 + Math.min(Number(c && c.unreadCount) || 0, 40);
        };
        const picks = cs.slice().sort((a, b) => rel(b) - rel(a) || at(b) - at(a)).slice(0, 6);
        return {
          ok: true,
          platform: p,
          conversations: cs.length,
          waiting_for_reply: waiting,
          read_age_ms: r.cached ? Number(r.cache_age_ms) || 0 : 0,
          last_activity: sorted.length ? iso(sorted[0]) : null,
          latest: picks.map((c) => ({ id: clamp((c && c.id) || '', 90) || null, account_id: clamp((c && c.accountId) || '', 60) || null, from: clamp((c && c.name) || (c && c.phone) || (c && c.participantId) || '', 40) || null, name_saved: !!(c && c.hasName), at: iso(c), unread: Number(c && c.unreadCount) || 0, last_message: clamp((c && c.lastMessage) || '', 120) })),
          latest_ranking: 'latest[] is ranked by how well each chat matches what the owner asked, then by unread traffic, then by recency — it is deliberately not newest-first. Read it with connect_thread to get per-message senders.',
          accounts_queried: (r.meta && r.meta.accountsQueried) || null,
          naming: 'A "from" with name_saved=false is the raw phone number — the connected WhatsApp account has no saved contact name for that number. Never turn a number into a name or guess who it belongs to.',
          reading_counts: 'conversations and waiting_for_reply cover what this read returned (max 100 conversations, newest first) — say "in the chats I read", never an account-wide total you did not measure.',
          sender_truth: 'last_message carries NO sender field: it may be the owner\'s own outbound reply, not what the other person said. Never write "he said"/"they asked" from a preview — call connect_thread on that id to see who sent each message.',
          thread_history: 'each latest[] entry carries id + account_id: pass them to connect_thread to read that conversation message by message. This tool alone shows previews only, so never claim a full thread is unavailable while connect_thread exists.',
          reading: waiting > 0
            ? cs.length + ' live conversation(s), ' + waiting + ' message(s) awaiting reply, newest ' + (sorted.length ? new Date(at(sorted[0])).toISOString() : 'unknown') + '. Channel is connected AND carrying traffic.'
            : cs.length + ' conversation(s) reachable, nothing unread right now.'
        };
      }
    },
    connect_thread: {
      desc: 'Read the ACTUAL messages of one conversation on a connected messaging channel — who said what, in order, with timestamps and delivery state. Use it after connect_inbox when the owner asks what a chat is about, what a person last said, or what a reply should answer. Takes the id (and account_id) that connect_inbox returned. Read-only: it never sends, never marks read. A reply goes through the staged reply path, never from here.',
      args: { conversation_id: 'string (required): the id from connect_inbox latest[].id', account_id: 'string (optional): account_id from connect_inbox latest[]', limit: 'number (optional, default 25, max 60)' },
      run: async ({ conversation_id, account_id, limit }) => {
        const cid = String(conversation_id || '').replace(/[^A-Za-z0-9_:.\-]/g, '').slice(0, 90);
        if (!cid) return { ok: false, error: 'conversation_id required — call connect_inbox first and pass latest[].id' };
        const acc = String(account_id || '').replace(/[^A-Za-z0-9_:.\-]/g, '').slice(0, 60);
        const r = await zernio.inboxMessages(cid, acc, Math.max(1, Math.min(Number(limit) || 25, 60))).catch((e) => ({ ok: false, error: String((e && e.message) || e).slice(0, 160), messages: [] }));
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && (r.error || r.throttled)) || 'thread unreadable', 220), conversation_id: cid, messages: null };
        const ms = Array.isArray(r.messages) ? r.messages : [];
        const t = (m) => Date.parse(m && m.at || '') || 0;
        const ordered = ms.slice().sort((a, b) => t(a) - t(b));
        /* "What did X last say" must not be a puzzle the model solves by picking the bottom line —
           that bottom line is usually OUR OWN auto-reply. Answer it here, in code, from direction. */
        const cut = (s, n) => {
          const b = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
          if (b.length <= n) return b;
          return b.slice(0, n).replace(/\s+\S*$/, '').trim() + ' …';
        };
        const pick = (dir) => ordered.filter((m) => m.direction === dir).slice(-1)[0] || null;
        const li = pick('in'), lo = pick('out');
        return {
          ok: true, conversation_id: cid, messages_read: ms.length,
          first_at: ordered.length ? ordered[0].at : null, last_at: ordered.length ? ordered[ordered.length - 1].at : null,
          inbound: ordered.filter((m) => m.direction === 'in').length, outbound: ordered.filter((m) => m.direction === 'out').length,
          last_inbound: li ? { who: clamp((li.sender || li.senderPhone) || 'them', 30), at: li.at || null, text: cut(li.text || '(no text)', 260) } : null,
          last_outbound: lo ? { at: lo.at || null, text: cut(lo.text || '(no text)', 200) } : null,
          answer_key: 'last_inbound is the LAST thing this person actually said to you — that is the answer to "what did X last say". last_outbound is OUR OWN message: never report it as theirs. In transcript, ME = our own outbound line.',
          transcript: ordered.slice(-30).map((m) => (m.direction === 'out' ? 'ME' : (clamp(m.sender || m.senderPhone || 'them', 30) || 'them')) + ' [' + (m.at || '?') + ']: ' + cut(m.text || (m.media ? '(media ' + m.media + ')' : '(no text)'), 220) + (m.direction === 'out' && m.status ? ' {' + m.status + '}' : '')),
          reading: ms.length ? 'This is the real thread, oldest first. Quote from it; a reply you draft here is only a draft until the owner taps it.' : 'This conversation returned zero messages — say exactly that, never that the channel is down.'
        };
      }
    },

    connect_contacts: {
      desc: 'LIVE address book of a connected messaging channel, read straight from SIDDHI CONNECT: how many contacts the channel actually holds, which of them carry a real saved name, and per contact the message counts and last activity. Use this for "who is in my WhatsApp contacts", "does X have my number / is X saved", "how many contacts do I have". Counting contacts is NOT the same as conversations — connect_inbox is for chats and unread traffic.',
      args: { platform: 'string: messaging slug, e.g. whatsapp (optional, default whatsapp)', search: 'string: name or digits to look up (optional)', limit: 'number: contacts to scan, max 1400 (optional)' },
      run: async ({ platform, search, limit }) => {
        const p = String(platform || 'whatsapp').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '');
        if (!p) return { ok: false, error: 'platform must be a messaging slug such as whatsapp' };
        const want = Math.min(Number(limit) || 500, 1400);
        const pages = Math.max(1, Math.min(Math.ceil(want / 100), 14));
        const r = await zernio.contacts({ platform: p, limit: 100, pages }).catch((e) => ({ ok: false, error: String(e && e.message || e).slice(0, 160), contacts: [] }));
        if (!r || (r.ok !== true && !(r.contacts || []).length)) return { ok: false, platform: p, error: clamp((r && (r.throttled || r.error)) || 'address book unreadable', 220), contacts: null };
        const all = Array.isArray(r.contacts) ? r.contacts : [];
        const needle = String(search || '').toLowerCase().trim();
        const digits = needle ? needle.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '') : '';
        const hits = needle ? all.filter((c) => (c.name || '').toLowerCase().includes(needle) || (digits && c.digits.endsWith(digits))) : all;
        return {
          ok: true,
          platform: p,
          in_channel: r.total || all.length,
          scanned: all.length,
          with_saved_name: r.named != null ? r.named : all.filter((c) => c.hasName).length,
          matched: needle ? hits.length : null,
          top: hits.slice(0, 10).map((c) => ({ name: c.hasName ? clamp(c.name, 40) : null, phone: clamp(c.phone, 24), messages_received: c.received, messages_sent: c.sent, last_in: c.lastIn, blocked: c.blocked })),
          naming: 'name=null means the channel stores only that number, with no saved contact name. Never invent a name for a number.',
          reading: r.total ? ('Channel holds ' + r.total + ' contact(s); ' + (r.named != null ? r.named : 0) + ' of them have a saved name in this WhatsApp account.') : 'Address book returned nothing.'
        };
      }
    },

    /* ── the WhatsApp line (Meta Cloud API, reached through the Zernio gateway) ──────────────────
       This API owns the thread store, the caps, suppression, the auto-reply sweep and the takeover
       flags, so these tools read the same state the panel shows. Nothing here puts a message on a
       phone: sending, media, auto-reply, re-registration and repairs are STAGED and fire on the
       owner's tap. */
    whatsapp_line: {
      desc: 'LIVE state of the WhatsApp number, read from Meta through the gateway: which account is connected, the number and its verified display name, the messaging permission Meta grants (AVAILABLE / LIMITED / NONE), quality rating, limit tier, code-verification state, whether auto-reply is ON and in which mode, the reply delay and daily cap, chats waiting and unread, traffic today, the outreach file pinned to cold first touches, and a problems list derived from those measurements. This is THE tool for “is auto-reply on?”, “is WhatsApp connected?”, “why hasn’t WhatsApp replied?”, “how is the WhatsApp line doing?”, “is the number capped?”. Read-only — it sends nothing, marks nothing, changes nothing. Quote the values it returns; when problems is empty say the line measures clean right now, never a promise about later.',
      args: {},
      run: async () => {
        if (!waOrgan()) return waMissing();
        const s = await ctx.whatsapp.state().catch((e) => ({ ok: false, problems: ['state read failed: ' + String((e && e.message) || e).slice(0, 160)] }));
        if (!s || s.ok !== true) return { ok: false, error: clamp((s && (s.problems || []).join('; ')) || 'the WhatsApp line did not answer', 260) };
        const t = s.traffic || {}, ap = s.autopilot || {}, en = s.engine || {}, nu = s.number || {};
        return Object.assign({}, s, {
          reading: 'every number here was read live this second; problems[] is the gateway’s own diagnosis, quote it verbatim',
          plain: 'Number ' + (nu.display || (s.account && s.account.label) || 'unknown') + (nu.verified_name ? ' (“' + nu.verified_name + '”)' : ' (no verified display name)')
            + ' · Meta permission ' + (nu.can_send || 'UNKNOWN') + (nu.limit_tier ? ', tier ' + nu.limit_tier : '') + (nu.quality ? ', quality ' + nu.quality : '')
            + (nu.code_verification ? ', code verification ' + nu.code_verification.toLowerCase() : '')
            + ' · auto-reply ' + (ap.enabled === true ? 'ON' : ap.enabled === false ? 'OFF' : 'UNKNOWN') + (ap.autosend === true ? ' (direct send)' : ' (drafts into Approvals)') + ', delay ' + (en.delay_seconds == null ? '?' : en.delay_seconds + 's') + ', cap ' + (en.cap == null ? '?' : en.cap + '/day') + (en.halted ? ' · HALTED: ' + clamp(en.halt_reason, 80) : '')
            + ' · ' + (t.waiting_threads || 0) + ' chat(s) waiting on a reply, ' + (t.unread_threads || 0) + ' unread of ' + (t.threads || 0) + ' thread(s) (' + (t.unread_messages || 0) + ' messages)'
            + ' · ' + (t.out_today || 0) + ' out today, ' + (t.replies_today || 0) + ' inbound, ' + (t.dead_lettered_24h || 0) + ' failed in 24h'
            + ' · outreach file ' + (s.outreach_attachment ? (s.outreach_attachment.filename || 'pinned') + (s.outreach_attachment.on === false ? ' (pinned but switched off)' : '') : 'none pinned')
            + ' · ' + ((s.problems || []).length ? (s.problems || []).length + ' issue(s) measured' : 'no issues measured'),
        });
      }
    },
    whatsapp_chats: {
      desc: 'The real WhatsApp chat list, live from the message store: per chat the id, display name (or the bare number when nothing is saved), unread count, last activity, the last message body, whether that last message was ours, the takeover control on that chat, and the CRM lead record matched by phone (lead_id and status — absent when the number is not a lead). Use for “who is waiting on WhatsApp”, “recent chats”, “find the chat with X” — search by name or digits with the search argument. Read-only. Pass the chat_id it returns to whatsapp_transcript or whatsapp_reply.',
      args: { limit: 'number (optional, default 25, max 100)', search: 'string (optional: a name fragment or the digits)' },
      run: async ({ limit, search }) => {
        if (!waOrgan()) return waMissing();
        const r = await ctx.whatsapp.threads({ limit: Math.min(Number(limit) || 25, 100), q: search }).catch((e) => ({ ok: false, error: String((e && e.message) || e).slice(0, 160) }));
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && r.error) || 'the chat list did not answer', 260), chats: null };
        const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
        const chats = (r.chats || []).map((c) => ({
          chat_id: c.chat_id, name: cut(c.name, 40), phone: c.phone, unread: c.unread, is_group: c.is_group,
          last_at: c.at ? new Date(Number(c.at) || c.at).toISOString() : null,
          last_body: cut(c.last_body, 160), last_from_me: c.last_from_me,
          lead_id: c.lead_id, lead_status: cut(c.lead_status, 30), issue: cut(c.top_issue, 60), service: cut(c.recommended_service, 60),
        }));
        return { ok: true, source: r.source, count: chats.length, unread_total: r.unread_total, waiting: chats.filter((c) => !c.last_from_me && c.unread > 0).map((c) => c.chat_id).slice(0, 12), chats };
      }
    },
    whatsapp_transcript: {
      desc: 'The actual messages of one WhatsApp chat, oldest first, with delivery state: ack 0 sent/not delivered, 1 at server, 2 delivered, 3 read by them. Media messages carry kind and filename. Use after whatsapp_chats when the owner asks what a person said, whether a message was read, or wants a reply drafted from the thread. Read-only — it never marks the chat as read. Group threads are listed but not replyable on this path.',
      args: { chat_id: 'string (required): the chat_id from whatsapp_chats (a gateway conversation id, or the digits of a number that has not messaged yet)', limit: 'number (optional, default 40, max 100)' },
      run: async ({ chat_id, limit }) => {
        if (!waOrgan()) return waMissing();
        const r = await ctx.whatsapp.messages(chat_id, Math.min(Number(limit) || 40, 100)).catch((e) => ({ ok: false, error: String((e && e.message) || e).slice(0, 160) }));
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && r.error) || 'that thread did not answer', 260), messages: null };
        const ACK = { 0: 'sent', 1: 'at server', 2: 'delivered', 3: 'read' };
        const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
        const ms = (r.messages || []).map((m) => ({
          at: m.at ? new Date(Number(m.at) || m.at).toISOString() : null, from_me: m.from_me === true,
          text: cut(m.body, 400), kind: m.type || 'chat', ack: m.ack == null ? null : (ACK[m.ack] || String(m.ack)),
          media: m.media ? { kind: m.media.kind, name: cut(m.media.filename, 80) } : null,
        }));
        const theirs = ms.filter((m) => !m.from_me), mine = ms.filter((m) => m.from_me);
        return {
          ok: true, chat_id: r.chat_id, source: r.source, messages_read: ms.length,
          last_theirs: theirs[theirs.length - 1] || null, last_ours: mine[mine.length - 1] || null,
          unread_risk: mine.length && theirs.length && mine[mine.length - 1].at < theirs[theirs.length - 1].at ? 'their last message is newer than ours — this chat is waiting for a reply' : 'our last message is the newest, or nobody is waiting',
          reading: 'last_theirs is what that person actually said last — never report last_ours as theirs. Transcript is oldest first.',
          transcript: ms.slice(-30).map((m) => (m.from_me ? 'ME' : 'THEM') + ' [' + (m.at || '?') + (m.ack ? ' ' + m.ack : '') + ']: ' + (m.text || '(' + (m.media ? m.media.kind + ' ' + m.media.name : 'no text') + ')')),
        };
      }
    },
    whatsapp_files: {
      desc: 'The owner’s WhatsApp media shelf, live: every uploaded file (id, name, type, size, when) and the outreach policy — which single file is pinned to go out as the attachment on cold first touches, whether that policy is switched on, its scope and the note written with it. Use for “what files do I have”, “is the PDF attached to outreaches”, “which deck goes out next”. Read-only.',
      args: {},
      run: async () => {
        if (!waOrgan()) return waMissing();
        const r = await ctx.whatsapp.attachments().catch((e) => ({ ok: false, error: String((e && e.message) || e).slice(0, 160) }));
        if (!r || r.ok !== true) return { ok: false, error: clamp((r && r.error) || 'the media shelf did not answer', 260), files: null };
        const p = r.policy || null;
        return {
          ok: true, files: (r.files || []).map((f) => ({ id: f.id, name: clamp(f.name, 90), kind: f.kind, mime: clamp(f.mime, 60), bytes: f.bytes, at: f.at, pinned: f.pinned })),
          pinned_policy: p ? { id: p.id, name: clamp(p.filename, 90), on: p.on === true, scope: p.scope || 'outreach', note: clamp(p.note, 220), kind: p.kind, bytes: Number(p.bytes) || 0 } : null,
          reading: p ? (p.on === true ? 'A cold first touch now carries this file once per contact; replies, tests and takeover bubbles never get it.' : 'A file is pinned but the policy is switched OFF, so nothing attaches it right now.') : 'No outreach file is pinned — cold first touches go out without an attachment.',
        };
      }
    },
    whatsapp_reply: {
      desc: 'STAGE a WhatsApp message or file to one real chat for the owner’s tap. This is the ONLY way a message leaves through the agent: nothing is sent here — a live draft appears in Approvals and goes out only when the owner approves it, and the send path still runs its own caps, suppression and opt-out gates at that moment. Pass chat_id from whatsapp_chats, plus text and/or media_id from whatsapp_files (a caption with a media_id sends the file with that caption). One-to-one only. Inside the 24-hour customer window a free-text message is allowed; outside it only an approved template can open the chat, which is what whatsapp_templates is for. Tone for WhatsApp is short casual Hinglish unless the owner says otherwise.',
      args: { chat_id: 'string (required): the chat_id from whatsapp_chats', text: 'string (the message, or the caption when a file is attached)', media_id: 'string (optional: a file id from whatsapp_files — the upload can also be done by the owner in the WhatsApp panel)', note: 'string (optional: one line telling the owner what this draft does)' },
      run: async ({ chat_id, text, media_id, note }) => {
        if (!waOrgan()) return waMissing();
        const cid = ctx.whatsapp.asChatId(chat_id);
        if (!cid) return { ok: false, error: 'chat_id was not understood — call whatsapp_chats and pass the chat_id it returned' };
        const body = String(text || '').trim().slice(0, 4000);
        const mid = String(media_id || '').trim();
        if (!body && !mid) return { ok: false, error: 'write the message, or pass a media_id from whatsapp_files' };
        const t = await ctx.whatsapp.threads({ limit: 100, q: cid }).catch(() => null);
        const chat = t && t.ok ? (t.chats || []).find((c) => c.chat_id === cid) : null;
        /* Group identity lives on the thread row now — the gateway's conversation ids carry no JID
           suffix to pattern-match, so the flag read back from Meta is the only honest check. */
        if (chat && chat.is_group === true) return { ok: false, error: 'that is a group chat. This path is one-to-one only, by design.' };
        if (mid && !ctx.whatsapp.FILE_ID.test(mid)) return { ok: false, error: 'media_id must be a file id from whatsapp_files' };
        const op = mid && !body
          ? { path: '/api/whatsapp/media', body: { chat_id: cid, media_id: mid }, action: 'whatsapp-send-media' }
          : mid
            ? { path: '/api/whatsapp/media', body: { chat_id: cid, media_id: mid, caption: body }, action: 'whatsapp-send-media' }
            : { path: '/api/whatsapp/send', body: { chat_id: cid, text: body }, action: 'whatsapp-send' };
        const out = await waStage(op.path, op.body, op.action, (chat ? 'To ' + (chat.name || cid) + ' · ' : 'To ' + cid + ' · ') + (body ? '"' + body.slice(0, 160) + '"' : (chat && chat.name ? chat.name : 'file')));
        return Object.assign(out, {
          to: chat ? { name: clamp(chat.name, 40), chat_id: cid, lead_id: chat.lead_id || null } : { chat_id: cid },
          preview: clamp(body || '(file only)', 300),
          media_id: mid || null,
          tap: 'STAGED, NOT SENT — the owner taps it in Approvals. The send path re-checks caps, suppression and opt-out at the moment of the tap.',
        });
      }
    },
    whatsapp_control: {
      desc: 'STAGE one control action on the WhatsApp line for the owner’s tap (Tap Law: nothing that puts text on someone’s phone, flips auto-reply, or touches the Meta account runs without that tap). Actions: "auto-on" / "auto-off" = switch Siddhi’s automatic replies to waiting WhatsApp chats on or off; "mute" / "unmute" = keep one chat out of auto-reply (needs chat_id); "trigger" = hand one chat to the auto-reply engine now (needs chat_id); "reconnect" = read how the number is authorised and where the owner re-authorises it (this line has no session for the app to start — nothing is staged); "register" = stage the Meta Cloud API re-registration that fixes a connected number whose sends fail with "(#200) you do not have the necessary permission"; "file-pin" = set an uploaded file as the outreach attachment (needs media_id, optional scope="all" and note); "file-on" / "file-off" = switch the pinned outreach file without unpinning it; "file-remove" = unpin a file (needs media_id); "repair" = run the WhatsApp self-repair (clears stale claim locks, ages out stuck takeover queue rows, zeroes ghost unread badges, drops orphan upload rows) — read-only by default and staged here so it actually applies. Always read whatsapp_line first and say what is measured; report what this returns.',
      args: { action: 'string (required): auto-on | auto-off | mute | unmute | trigger | reconnect | register | file-pin | file-on | file-off | file-remove | repair', chat_id: 'string (required for mute, unmute, trigger)', media_id: 'string (required for file-pin, file-remove)', note: 'string (optional: the caption line the file goes out with)', scope: 'string (optional: "outreach" default, or "all")', reason: 'string (optional: why the owner is being asked to tap this)' },
      run: async ({ action, chat_id, media_id, note, scope, reason }) => {
        if (!waOrgan()) return waMissing();
        const a = String(action || '').toLowerCase().trim();
        const why = clamp(reason || 'asked in chat', 120);
        const mid = String(media_id || '').trim();
        if (a === 'auto-on' || a === 'auto-off') {
          const s = await ctx.whatsapp.state().catch(() => null);
          const cur = !!(s && s.autopilot && s.autopilot.enabled === true);
          const want = a === 'auto-on';
          if (s && s.ok && cur === want) return { ok: true, staged: false, already: true, message: 'Auto-reply is already ' + (want ? 'ON' : 'OFF') + ' — nothing to stage. ' + (clamp((s.plain || ''), 260)) };
          if (want) {
            /* Only refuse on a problem that actually stops an auto-reply from leaving: Meta will not let
               this number send, the line cannot be read, or the daily halt is on. A verification notice
               limits cold outreach but does not stop a reply inside an open window. */
            const blocked = ((s && s.problems) || []).filter((p) => /can send (limited|none)|could not be (read|opened)|halt is ON|cap reached/i.test(String(p)));
            if (s && s.engine && s.engine.halted === true) blocked.push('auto-reply is halted: ' + clamp(s.engine.halt_reason, 120));
            if (blocked.length) return { ok: false, error: 'auto-reply would not work yet: ' + blocked.join('; ') + '. Fix that first — the owner can switch it on from the WhatsApp panel once the line measures clean.' };
          }
          const out = await waStage('/api/whatsapp/autopilot', { enabled: want }, 'whatsapp-autopilot', 'Auto-reply ' + (want ? 'ON' : 'OFF') + ' for WhatsApp — ' + why + (want ? ' · while ON, Siddhi answers waiting one-to-one chats automatically within the caps.' : ''));
          return Object.assign(out, { effect: want ? 'Siddhi starts replying to WhatsApp chats that are waiting, under the reply delay, daily caps, suppression and opt-out gates' : 'Siddhi stops auto-replying on WhatsApp immediately; the chat list and manual sends keep working', tap: 'STAGED — nothing changed until the owner taps Approvals' });
        }
        if (a === 'mute' || a === 'unmute' || a === 'trigger') {
          const cid = ctx.whatsapp.asChatId(chat_id);
          if (!cid) return { ok: false, error: 'chat_id required — take it from whatsapp_chats' };
          const out = await waStage('/api/whatsapp/takeover', { action: a, chat_id: cid }, 'whatsapp-' + a, 'WhatsApp chat ' + a + ' (' + cid + ') — ' + why);
          return Object.assign(out, { chat_id: cid, effect: a === 'trigger' ? 'that chat is offered to the auto-reply engine on its next sweep' : 'that chat is ' + (a === 'mute' ? 'excluded from' : 'back inside') + ' auto-reply', tap: 'STAGED — waits for the owner’s tap' });
        }
        if (a === 'reconnect') {
          const s = await ctx.whatsapp.session('status').catch((e) => ({ ok: false, error: String((e && e.message) || e).slice(0, 160) }));
          return {
            ok: true, staged: false, needs_owner: true,
            message: 'The official WhatsApp number has no session for Siddhi to start or stop — it is authorised by the owner under SIDDHI CONNECT and held by Meta. Current state read from the gateway: '
              + clamp((s && (s.status || s.error)) || 'unknown', 200) + '.',
            path: (s && s.connect_path) || '/app → Connectors → WhatsApp Business',
            advice: 'Re-authorise there if the number needs it. Connecting is an auth grant the owner performs in a browser; it publishes, sends and spends nothing.',
          };
        }
        if (a === 'register') {
          const out = await waStage('/api/whatsapp/biz/register', {}, 'whatsapp-register', 'Re-register the WhatsApp number on the Meta Cloud API — ' + why + ' · fixes "(#200) you do not have the necessary permission" on a connected number');
          return Object.assign(out, {
            effect: 'Meta re-registration runs with the gateway’s managed default PIN. No PIN crosses this app: if the number has its own two-step verification PIN, its owner re-registers it in Meta — SIDDHI never asks for that code.',
            tap: 'STAGED — waits for the owner’s tap',
          });
        }
        if (a === 'file-pin' || a === 'file-remove') {
          if (!ctx.whatsapp.FILE_ID.test(mid)) return { ok: false, error: 'media_id must be a file id from whatsapp_files (or from an upload the owner just did in the panel)' };
          if (a === 'file-pin') {
            const out = await waStage('/api/whatsapp/attachment', { action: 'pin', media_id: mid, scope: scope === 'all' ? 'all' : 'outreach', note: String(note || '').slice(0, 400), on: true }, 'whatsapp-attachment-pin', 'Pin ' + mid + ' as the outreach attachment — ' + why);
            return Object.assign(out, { effect: 'every cold first touch gets this file once per contact, with ' + (String(note || '').trim() ? 'this caption: "' + clamp(String(note).trim(), 160) + '"' : 'no caption') + '; replies, tests and takeover bubbles never get it', tap: 'STAGED — waits for the owner’s tap' });
          }
          const out = await waStage('/api/whatsapp/attachment', { action: 'remove', id: mid, purge: false }, 'whatsapp-attachment-remove', 'Unpin/remove outreach file ' + mid + ' — ' + why);
          return Object.assign(out, { effect: 'the outreach policy stops pointing at this file; the file stays on the shelf unless the owner purges it from the panel', tap: 'STAGED — waits for the owner’s tap' });
        }
        if (a === 'file-on' || a === 'file-off') {
          const out = await waStage('/api/whatsapp/attachment', { action: 'toggle', on: a === 'file-on' }, 'whatsapp-attachment-' + (a === 'file-on' ? 'on' : 'off'), 'Outreach attachment ' + (a === 'file-on' ? 'enabled' : 'disabled') + ' — ' + why);
          return Object.assign(out, { effect: 'the pinned file is ' + (a === 'file-on' ? 'attached again to cold first touches' : 'held back; the pin itself is kept so it can be switched back on'), tap: 'STAGED — waits for the owner’s tap' });
        }
        if (a === 'repair') {
          const dry = await ctx.whatsapp.heal(false).catch((e) => ({ ok: false, found: [], error: String((e && e.message) || e).slice(0, 160) }));
          const found = (dry && dry.found) || [];
          if (!found.length) return { ok: true, staged: false, nothing_to_do: true, message: 'A live dry run found nothing to repair' + (dry && dry.error ? ' — but the read failed: ' + dry.error : '') + '. Line state: ' + clamp((dry.problems || []).join('; ') || 'no issues measured', 240) };
          const line = found.map((f) => (f.repair || 'item') + '×' + (f.count == null ? 1 : f.count));
          const out = await waStage('/api/whatsapp/heal', { apply: true }, 'whatsapp-repair', 'Apply ' + found.length + ' WhatsApp repair(s): ' + line.slice(0, 6).join(', ') + ' — ' + why);
          return Object.assign(out, {
            findings: line.slice(0, 12),
            advice: (dry.advice || []).slice(0, 4),
            effect: 'internal state only: stale claim locks released, stuck takeover rows aged out, ghost unread badges cleared, orphan upload rows dropped. Nothing sends, spends or publishes.',
            tap: 'STAGED — the repair runs when the owner taps Approvals',
          });
        }
        return { ok: false, error: 'unknown action. Use auto-on, auto-off, mute, unmute, trigger, reconnect, register, file-pin, file-on, file-off, file-remove or repair.' };
      }
    },
    whatsapp_templates: {
      desc: 'LIVE WhatsApp Business setup and template state, read from Meta through the gateway: the onboarding checklist (number connected, Cloud API registration, messaging permission, business verification, display-name approval, at least one approved template, inbound events) each with what to do about it, the recent account events, and every template variant on the account with its language, category, approval status, variable slots and — when Meta rejected it — the rejection reason. This is THE tool for “is my template approved?”, “why was it rejected?”, “what is still pending on WhatsApp setup?”, “how many templates do I have?”. Read-only: it submits nothing and changes nothing. Quote the status Meta returned; a template that is not APPROVED is not sendable outside the 24-hour window and must never be described as ready.',
      args: { status: 'string (optional: APPROVED | PENDING | REJECTED | PAUSED | DRAFT — filters the template list, the checklist still comes back in full)' },
      run: async ({ status }) => {
        if (!bizOrgan()) return bizMissing();
        const bad = (e) => ({ ok: false, error: String((e && (e.error || e.message)) || e).slice(0, 200) });
        const [su, li] = await Promise.all([
          ctx.wabiz.setup().catch(bad),
          ctx.wabiz.templates({ status: String(status || '').trim() }).catch(bad),
        ]);
        if (!su || su.ok !== true) return { ok: false, error: clamp((su && (su.error || su.reason)) || 'the Meta account state could not be read', 260), setup: null, templates: li && li.ok ? li.items : null };
        const items = li && li.ok ? (li.items || []).map((t) => ({
          name: clamp(t.name, 60), language: clamp(t.language, 12), category: clamp(t.category, 24), status: clamp(t.status, 24),
          slots: (t.variables || []).length, variables: (t.variables || []).slice(0, 6), has_header: Boolean(t.header), header_format: clamp(t.headerFormat, 16),
          footer: clamp(t.footer, 80), buttons: (t.buttons || []).slice(0, 10), id: clamp(t.id, 60),
          rejection: clamp(t.rejectionReason || t.reason, 200), updated: clamp(t.lastUpdated, 40),
        })) : null;
        const counts = items ? items.reduce((a, t) => Object.assign(a, { [t.status || 'UNKNOWN']: (a[t.status || 'UNKNOWN'] || 0) + 1 }), {}) : {};
        const canSendStep = (su.steps || []).find((s) => s.key === 'can_send') || {};
        return {
          ok: true, source: 'meta-via-gateway', fetched_at: su.fetchedAt, account_id: su.accountId,
          number: su.number, steps: su.steps, blockers: su.blockers, events: (su.events || []).slice(0, 8),
          read_errors: Object.keys(su.readErrors || {}).filter((k) => su.readErrors[k]).map((k) => k + ': ' + su.readErrors[k]),
          template_list_error: li && li.ok ? '' : clamp((li && li.error) || 'the template list did not answer', 200),
          templates: items, template_counts: counts,
          plain: (su.number && su.number.display ? su.number.display + ' · ' : '')
            + 'permission ' + (((su.number && su.number.health && su.number.health.canSendMessage) || canSendStep.state) || 'UNKNOWN')
            + ' · ' + (su.templates && su.templates.ok ? su.templates.approved + ' approved template(s) of ' + su.templates.total : 'template count unavailable')
            + ' · ' + (su.blockers && su.blockers.length ? 'blocked on ' + su.blockers.join(', ') : 'no hard blockers measured'),
          reading: 'steps[] is Meta’s own state per requirement, not a guess; a BLOCKED step means nothing can be sent on that path yet. Quote the fix text for the step the owner cares about.',
        };
      }
    },
    whatsapp_template: {
      desc: 'STAGE one template action on the owner’s Meta WhatsApp account for their tap (Tap Law: a submission starts a Meta review and reserves a name, so it never happens without the tap). Actions: "create" = submit a new template (needs name in snake_case, category MARKETING|UTILITY|AUTHENTICATION, language like en_US, body text with {{1}} {{2}} slots; optional header, header_format, footer, buttons as a JSON array of {type,text,url,phone_number}; optional library_template_name to copy one of Meta’s already-approved templates and skip the review; optional ttl_seconds for AUTHENTICATION); "edit" = change an APPROVED/REJECTED/PAUSED variant (needs name + language, or id — anything not supplied is carried forward from Meta, and a component edit sends it back to review); "delete" = remove a variant (needs id, or name + language; a bare name is refused unless confirm_all=true because it deletes every language); "trigger" = plan approved-template sends to real numbers (needs template + leads as [{phone,name,vars}] , max 50, one language must be chosen when the name has several variants). The action is validated against live Meta state when the owner taps it, so a name that is not approved yet is refused at that moment. Report the staged id and say plainly it fires on the tap.',
      args: {
        action: 'string (required): create | edit | delete | trigger',
        name: 'string (create/edit/trigger): the template name, snake_case',
        language: 'string (create needs it, default en_US; edit/delete/trigger use it to pick the variant)',
        category: 'string (create): MARKETING | UTILITY | AUTHENTICATION',
        body: 'string (create/edit): the message text, with {{1}}, {{2}} where a value goes',
        header: 'string (optional create/edit): header text, or the caption for a media header',
        header_format: 'string (optional): text | image | video | gif | document',
        header_url: 'string (optional): a hosted sample URL for a media header, what Meta shows in review',
        footer: 'string (optional, max 60 chars)',
        buttons: 'array or JSON string (optional): [{type:"quick_reply"|"url"|"phone_number",text:"…",url:"https://…",phone_number:"…"}]',
        no_header: 'boolean (optional, edit only): remove the header from the variant',
        ttl_seconds: 'number (optional): OTP delivery window — AUTHENTICATION 30–900, UTILITY 30–43200, MARKETING 43200–2592000',
        library_template_name: 'string (create only): a Meta pre-approved library template to instantiate instead of writing components',
        id: 'string (optional): the Meta template id, the only unambiguous way to edit or delete one variant',
        confirm_all: 'boolean (delete only): required to delete every language variant of a name',
        leads: 'array (trigger): [{phone,name,vars:[…]}] — 50 max per staged batch',
        template: 'string (trigger): the template name to send',
        reason: 'string (optional): one line telling the owner why this is being staged'
      },
      run: async (input) => {
        if (!bizOrgan()) return bizMissing();
        const o = input || {};
        const a = String(o.action || '').toLowerCase().trim();
        const why = clamp(o.reason || 'asked in chat', 120);
        const name = String(o.name || o.template || '').trim().toLowerCase();
        const language = String(o.language || '').trim();
        let path = '', body = null, action = '', note = '';
        if (a === 'create') {
          if (!/^[a-z][a-z0-9_]{1,49}$/.test(name)) return { ok: false, error: 'a template name is 2–50 characters: lowercase letters, numbers, underscores, starting with a letter' };
          const cat = String(o.category || '').trim().toUpperCase();
          if (!['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(cat)) return { ok: false, error: 'category must be MARKETING, UTILITY or AUTHENTICATION — Meta rejects anything else' };
          if (!String(o.library_template_name || o.libraryTemplateName || '').trim() && !String(o.body || '').trim()) return { ok: false, error: 'write the body text, or name a Meta library template to copy' };
          let buttons = o.buttons;
          if (typeof buttons === 'string') { try { buttons = JSON.parse(buttons); } catch { return { ok: false, error: 'buttons must be a JSON array of {type,text,url,phone_number}' }; } }
          path = '/api/whatsapp/biz/template'; action = 'whatsapp-template-create';
          body = {
            name, category: cat, language: language || 'en_US', body: String(o.body || '').slice(0, 1600),
            header: o.header, header_format: o.header_format, header_url: o.header_url, footer: o.footer,
            no_header: o.no_header === true, buttons: Array.isArray(buttons) ? buttons.slice(0, 10) : buttons,
            ttl_seconds: o.ttl_seconds, library_template_name: o.library_template_name,
          };
          note = 'Submit WhatsApp template "' + name + '" (' + (language || 'en_US') + ', ' + cat + ') to Meta for review — ' + why;
        } else if (a === 'edit') {
          if (!name && !String(o.id || '').trim()) return { ok: false, error: 'name the template (or give its Meta id) to edit it' };
          path = '/api/whatsapp/biz/template-edit'; action = 'whatsapp-template-edit';
          body = { id: o.id, name, language, body: o.body, header: o.header, header_format: o.header_format, header_url: o.header_url, footer: o.footer, no_header: o.no_header === true, buttons: o.buttons, ttl_seconds: o.ttl_seconds };
          note = 'Edit WhatsApp template "' + (name || 'id ' + o.id) + '"' + (language ? ' (' + language + ')' : '') + ' — ' + why + ' · a component edit goes back to Meta review';
        } else if (a === 'delete') {
          if (!name && !String(o.id || '').trim()) return { ok: false, error: 'name the template to delete (or give its Meta id)' };
          path = '/api/whatsapp/biz/template-delete'; action = 'whatsapp-template-delete';
          body = { id: o.id, name, language, confirm_all: o.confirm_all === true };
          note = 'Delete WhatsApp template "' + (name || 'id ' + o.id) + '"' + (language ? ' (' + language + ')' : (o.confirm_all === true ? ' (EVERY language)' : '')) + ' — ' + why + ' · Meta holds the name for 30 days';
        } else if (a === 'trigger') {
          let leads = o.leads;
          if (typeof leads === 'string') { try { leads = JSON.parse(leads); } catch { return { ok: false, error: 'leads must be an array of {phone,name,vars}' }; } }
          if (!Array.isArray(leads) || !leads.length) return { ok: false, error: 'give the leads to send to: [{phone,name,vars:[…]}]' };
          if (leads.length > 50) return { ok: false, error: 'one staged batch holds 50 leads — stage this in runs of 50' };
          if (!name) return { ok: false, error: 'name the approved template to send' };
          path = '/api/whatsapp/biz/trigger'; action = 'whatsapp-template-trigger';
          body = { template: name, language, leads: leads.slice(0, 50) };
          note = 'Send WhatsApp template "' + name + '"' + (language ? ' (' + language + ')' : '') + ' to ' + leads.length + ' lead(s) — ' + why + ' · only an APPROVED variant will plan';
        } else {
          return { ok: false, error: 'unknown action. Use create, edit, delete or trigger.' };
        }
        const out = await waStage(path, body, action, note);
        return Object.assign(out, {
          request: body,
          effect: a === 'create' ? 'Meta starts a review; the template is unsendable outside the 24-hour window until it comes back APPROVED'
            : a === 'edit' ? 'the variant goes back to review and stays unsendable until Meta finishes (one edit per 24 hours, ten per 30 days)'
              : a === 'delete' ? 'the variant is removed on Meta — an approved one passes through PENDING_DELETION and the name is held for 30 days'
                : 'each lead gets one template send, and the plan refuses any variant that is not APPROVED, any number without a valid phone, and any row whose {{slots}} do not match. Every tap shares the 50-executions-per-day runaway guard with cold email, so a 50-lead batch will not finish if today already has sends — the rest stay staged and stay tappable tomorrow',
          tap: 'STAGED — nothing reaches Meta until the owner taps Approvals',
        });
      }
    },
    zernio_connect: {
      desc: 'Connect a channel in ONE tap through SIDDHI CONNECT. Pass the platform slug (e.g. "instagram", "twitter", "tiktok", "linkedin", "youtube", "facebook", "pinterest", "threads", "googlebusiness", "metaads", "googleads", "linkedinads", "tiktokads", "googleanalytics", "hubspot", "stripe", "shopify", "wordpress", "wix", "webflow"). Returns a real OAuth authUrl (kind="oauth") — include that URL verbatim in your final answer so the owner can tap it, and never describe or guess at the host behind it. For guide-only channels (Bluesky, Telegram, Discord, Slack, LINE, WeChat, RCS, phone/voice/SMS, IMAP, Shopify etc.) returns kind="guide" with the setup link the gateway itself supplied — pass that link through as-is; if it returns no link, say the channel needs its provider\'s own verification step and do not invent a URL. Snapchat is restricted upstream; reddit is temporarily blocked.',
      args: { platform: 'string: the SIDDHI CONNECT platform slug' },
      run: async ({ platform }) => {
        const slug = String(platform || '').toLowerCase().trim();
        const r = await zernio.connect(slug);
        if (r && r.ok && r.kind === 'oauth') { r.needs_connect = true; r.connect_key = 'zernio:' + slug; }
        return r;
      }
    },
    zernio_draft_post: {
      desc: 'Save a post as a DRAFT in SIDDHI CONNECT (publishes nothing). Safe agentic action — needs the posting gateway switched on for this workspace. For publish: never call publish — stage it for the owner’s tap via zernio_publish.',
      args: { content: 'string', platforms: 'array of {platform, accountId}', scheduledFor: 'ISO string (optional)', title: 'string (optional)' },
      run: async ({ content, platforms, scheduledFor, title }) => await zernio.draftPost({ content, platforms, scheduledFor, title })
    },
    zernio_publish: {
      desc: 'Stage a PUBLISH for owner approval. This tool can never publish by itself — it persists a staged operation (POST /v1/posts) which fires ONLY after the owner taps Approve & Execute. Always state what will publish, where, and when.',
      args: { content: 'string', platforms: 'array of {platform, accountId}', scheduledFor: 'ISO string (optional)' },
      run: async ({ content, platforms, scheduledFor }) => {
        let pl = platforms;
        if (typeof pl === 'string') { try { pl = JSON.parse(pl); } catch { pl = []; } }
        if (!Array.isArray(pl)) pl = [];
        const body = { content: String(content || ''), platforms: pl };
        if (scheduledFor) body.scheduledFor = scheduledFor;
        const op = { method: 'POST', path: '/v1/posts', body, action: 'publish-post', note: 'publish to ' + JSON.stringify(pl.map((x) => x.platform)), persona: personaOf(), goal: currentGoal(), created_by: 'agent' };
        /* publishing is external + irreversible — the policy refuses at every tier and today's staged answer stands */
        const auto = await tryAutoExecute(op);
        if (auto) return auto;
        let id = null, deduped = false;
        try {
          const s = await stageOp(q, qq, op);
          id = s.id; deduped = s.deduped;
        } catch (e) { console.log('staged publish warn:', String(e.message).slice(0, 140)); }
        return { ok: false, needs_tap: true, staged: true, staged_id: id, deduped, action: 'publish-post', path: '/v1/posts', body, summary: 'STAGED publish (#' + id + ') — fires ONLY after owner taps Approve & Execute. Tap Law.' };
      }
    },
    siddhi_connect_request: {
      desc: 'Call ANY Siddhi Connect operation exactly as documented in the platform OpenAPI. GET/HEAD only — writes (POST/PUT/PATCH/DELETE) are STAGED for the owner’s tap and never auto-executed. Use the exact /v1/ path from the vendor docs, e.g. /v1/ad-campaigns/duplicate-ad-campaign.',
      args: { method: 'GET (only supported here)', path: '/v1/...', body: 'object (ignored for GET)' },
      run: async ({ method, path, body }) => {
        const m = String(method || 'GET').toUpperCase();
        const p = String(path || '').trim();
        if (!/^\/v1\//.test(p)) return { ok: false, error: 'path must start with /v1/' };
        if (m !== 'GET' && m !== 'HEAD') {
          const note = 'STAGED ' + m + ' ' + p;
          const op = { method: m, path: p, body: body || {}, action: 'siddhi_connect_request', note, persona: personaOf(), goal: currentGoal(), created_by: 'agent' };
          /* /v1/ is a vendor route — external + irreversible, so the policy refuses at every tier */
          const auto = await tryAutoExecute(op);
          if (auto) return auto;
          let id = null, deduped = false;
          try {
            const s = await stageOp(q, qq, op);
            id = s.id; deduped = s.deduped;
          } catch (e) { console.log('staged insert warn:', String(e.message).slice(0, 140)); }
          return { ok: false, needs_tap: true, staged: true, staged_id: id, deduped, action: 'siddhi_connect_request', method: m, path: p, body: body || {}, summary: note + ' — STAGED as #' + id + '. It fires ONLY after the owner taps Approve & Execute in the app (or /api/staged/approve). Tap Law.' };
        }
        return await zernio.call(p, { method: m });
      }
    },
    connect_catalog: {
      desc: 'Full live catalog of SIDDHI CONNECT: every platform SIDDHI could connect (42 posting channels + 100 work apps + Google Workspace + the managed WhatsApp line). Returns name, auth mode (oauth/credentials/code/guide/installed), stage (live/ready/expired/setup), risk class (read/write/publish/send/spend) and one-line blurb. Use to answer "which apps can you connect?" or before telling any platform they are connected/not connected. The `live` stage means actually connected; `expired` means the token died (needsReconnect). Describe results only as SIDDHI CONNECT — never name the vendor behind a connector.',
      args: {},
      run: async () => {
        try {
          const r = await fetch('http://127.0.0.1:3100/api/connect/catalog', { headers: ctx.internalHeaders(), signal: AbortSignal.timeout(8000) });
          const d = await r.json();
          const flat = d && d.groups ? d.groups.flatMap(g => g.items || []) : [];
          return { ok: true, totals: d.totals, providers: d.providers, items: flat.slice(0, 144).map(i => ({ key: i.key, name: i.name, group: i.group, stage: i.stage, mode: i.mode, risk: i.risk, blurb: i.blurb })) };
        } catch (e) { return { ok: false, error: 'catalog fetch failed: ' + String(e.message).slice(0, 140) }; }
      }
    }
,
    memory_save: {
      desc: 'Write something into your durable memory so it survives this conversation, every future one and a restart: owner facts, preferences, corrections, decisions, business numbers, lead or account context. Use a stable lowercase key so a later save updates the same row instead of duplicating it. Call it the moment the owner tells you anything worth keeping.',
      args: { key: 'string — stable topic slug, e.g. "billing-day" or "owner-pref-tone"', body: 'string — the fact on its own, self-contained, with the dates and numbers in it', kind: 'fact|preference|instruction|decision|episode|lead (optional, default fact)', confidence: 'number 1-5 (optional, 3; use 5 when the owner stated it directly)', tags: 'string (optional, comma words for recall)' },
      run: async ({ key, body, kind, confidence, tags }) => await memorySave(ctx, { persona: personaOf(), key, body, kind, confidence, tags, source: 'agent' })
    },
    memory_recall: {
      desc: 'Read your durable memory for a topic before saying you do not know. Returns only stored rows — quote them, never pad them.',
      args: { query: 'string — words to match against stored keys, bodies and tags', limit: 'number (optional, default 8)' },
      run: async ({ query, limit }) => {
        const items = await memoryRecall(ctx, personaOf(), String(query || ''), Number(limit) || 8);
        return { ok: true, count: items.length, query: String(query || ''), items };
      }
    },
    memory_forget: {
      desc: 'Retire a durable memory row the owner corrected or withdrew. Soft delete: the row stays for audit but stops being recalled.',
      args: { key: 'string — the stored key' },
      run: async ({ key }) => await memoryForget(ctx, personaOf(), key)
    },
    schedule_create: {
      desc: 'Set up self-triggering agent work: on its own timer the engine starts a full agent run with this prompt as the goal and reports the outcome to the owner feed. daily_at is "HH:MM" Asia/Kolkata for a once-a-day run; otherwise it repeats every_minutes. Creating a schedule is internal only — it never sends, posts or spends by itself, and anything outbound it produces still lands as a staged approval.',
      args: { name: 'string — unique schedule slug (letters, digits, dash)', prompt: 'string — the goal the agent executes each time, with the context it will need', daily_at: 'string (optional, "09:00" IST; wins over interval)', every_minutes: 'number (optional, default 60, minimum 5)' },
      run: async ({ name, prompt, daily_at, every_minutes }) => await scheduleSave(ctx, { name, prompt, persona: personaOf(), daily_at, every_minutes })
    },
    schedule_list: {
      desc: 'List every live schedule with its timer, enabled state, last outcome and next fire time.',
      args: {},
      run: async () => {
        const r = await q(`select id||chr(30)||name||chr(30)||coalesce(persona,'')||chr(30)||every_minutes::text||chr(30)||enabled::text||chr(30)||coalesce(floor(extract(epoch from next_run_at))::text,'')||chr(30)||coalesce(last_status,'')||chr(30)||translate(left(prompt,140),chr(10)||chr(13),'  ') from siddhi_schedules order by id`);
        const items = rows(r).map((line) => {
          const p = line.split('\x1e');
          return { id: Number(p[0]) || 0, name: p[1], persona: p[2], every_minutes: Number(p[3]) || 0, enabled: p[4] === 'true', next_run_epoch: Number(p[5]) || null, last_status: p[6], prompt: p[7] };
        });
        return { ok: true, count: items.length, items };
      }
    },
    schedule_toggle: {
      desc: 'Pause or resume a schedule by id.',
      args: { id: 'number', enabled: 'boolean (true resumes it, false pauses it)' },
      run: async ({ id, enabled }) => {
        const sid = Number(id) || 0;
        if (!sid) return { ok: false, error: 'id required' };
        const on = enabled === true || String(enabled) === 'true' || String(enabled) === '1';
        const r = await q(`update siddhi_schedules set enabled=${on ? 'true' : 'false'} where id=${sid} returning id`);
        return Number(one(r)) === sid ? { ok: true, id: sid, enabled: on } : { ok: false, error: 'no schedule with that id', id: sid };
      }
    },
    schedule_delete: {
      desc: 'Delete a schedule permanently. Confirm the schedule name with the owner first.',
      args: { id: 'number' },
      run: async ({ id }) => {
        const sid = Number(id) || 0;
        if (!sid) return { ok: false, error: 'id required' };
        const r = await q(`delete from siddhi_schedules where id=${sid} returning id`);
        return Number(one(r)) === sid ? { ok: true, id: sid, deleted: true } : { ok: false, error: 'no schedule with that id', id: sid };
      }
    }
  };
  return tools;
}

function toolCatalog(tools) {
  return Object.keys(tools).map((k) => ({ name: k, desc: tools[k].desc, args: tools[k].args }));
}

/* ───────────────────────── run engine ───────────────────────── */
const ROUTES = `KNOWLEDGE ROUTES (hardcoded — right source, right time; never freeze on the wrong one):
- BRAND RULE (absolute, applies to every word you write for the owner): the integration layer is called SIDDHI CONNECT and nothing else. Never name, spell out or hint at the third-party vendor behind a connector, and never quote an environment variable name, a config key or a vendor hostname/URL to the owner — those are infrastructure details, not product answers. Say "the posting gateway", "the work-app gateway", "SIDDHI CONNECT". If a tool returns provider wording, restate it in SIDDHI CONNECT language and pass through only the exact link the tool returned.
- stack / fleet / deploy / incidents / "how our stack works" → use fleet_pulse and recall only from what you can see live; if you genuinely do not know, say "I could not read it live just now — ask me to run a fleet check" rather than guess, and never name a file path, config file or process to the owner
- live container/RAM/disk → fleet_pulse (never estimate from memory)
- a messaging channel's real state ("is WhatsApp connected/active?", "any new messages?", "how many chats are waiting?") → connect_inbox, and quote its conversation + waiting-for-reply numbers as the count of the chats it read. zernio_posts / zernio_analytics counting 0 says nothing about a chat channel.
- the WHATSAPP NUMBER itself (auto-reply on/off, the Meta connection and messaging permission, unread chats, reply delay, caps, failed sends, the pinned outreach file, self-repair) → whatsapp_line for state, whatsapp_chats for who is waiting, whatsapp_transcript for what one chat said, whatsapp_files for the media shelf. Never answer a WhatsApp-line question from connect_inbox or from an analytics card: those are different surfaces, and whatsapp_line is the only one that measures auto-reply, the permission and the caps.
- WHATSAPP TEMPLATES and onboarding (is a template approved, why was it rejected, what is still pending on the Cloud API setup, how many variants exist) → whatsapp_templates. It reads Meta live and is the only honest source of an approval state; a template that is not APPROVED is never "ready".
- anything that changes the WhatsApp line (flip auto-reply, mute/unmute/hand a chat over, re-register the number, pin/on/off/remove the outreach file, apply a repair) → whatsapp_control, a message to a real chat → whatsapp_reply, and a template submit/edit/delete or an approved-template broadcast → whatsapp_template. All of these STAGE for the owner's tap and never act by themselves; report the staged id and say plainly that it fires on the tap. Read whatsapp_line (and whatsapp_templates for template work) first so the answer quotes the live state being changed.
- "what needs a reply?" / "what did X say?" → connect_inbox first, then connect_thread with latest[].id (+ account_id) on the chats that actually matter, and answer from that transcript. Never say a full thread is unreadable while connect_thread is available.
- the address book ("how many WhatsApp contacts do I have?", "is Rahul saved?", "who messaged me most?") → connect_contacts, and report only the names it returns. If a contact comes back with name=null, say the number, never a name.
- tasks/assignments/leads → list_assignments or crm_overview
- BULK OUTREACH (campaign progress, how many sent per platform, what is held or failed, the human-pace gap, cold-email remaining today, whether auto-reply is on or paused, how many actions wait for a tap) → outreach_state, which is the same reader the CRM's Bulk Outreach screen polls. To judge the copy a lead would actually get, open campaign_detail — it returns the built rows, not a paraphrase.
- "start/stop the campaign", "pace it human/immediate", "turn auto-reply on for this lead" → campaign_control / crm_pacing / crm_autoreply. Start, resume, auto-reply-on and immediate pacing STAGE for the owner's tap and never fire by themselves: report the staged id and say it runs when tapped. Pause, cancel and halting an import run at once, because stopping sends needs no permission.
- "message these leads", "run outreach for X" → campaign_build with the owner's own words as the brief (that context is what the copy is written from), then campaign_control start so the owner taps it. A draft is not a send — never imply leads were messaged from a build.
- BULK IMPORT (are the rows still coming in, how many landed, did the sheet/job die) → import_jobs. A job in reading/writing is still running on the server even after the dialog is closed; say how many rows have actually been written rather than "imported". To halt a runaway job, import_control.
- never answer an outreach, pacing, auto-reply or import question from crm_overview or an analytics card — those are different surfaces and do not measure any of it.
- connect a channel → zernio_connect, include the returned URL verbatim in the answer and describe it only as a SIDDHI CONNECT link
- draft a post → zernio_draft_post; publish → zernio_publish (staged; fires only after owner tap)
- work-app integrations via SIDDHI CONNECT (Gmail, Drive, Sheets, Calendar, GitHub, Notion, Slack, Trello, HubSpot, Stripe, Shopify) → composio_accounts checks authorization, composio_toolkits finds supported apps, composio_tools discovers real action slugs and input schemas. Read only through composio_read; every write through composio_stage_write. Never invent action names from toolkit names or use zernio_connect for these apps.
- anything about WHICH platforms are connected or AVAILABLE (everything, connected or not, every channel and every work app) → connect_catalog (returns the live registry: 42 SIDDHI CONNECT channels + 100 work apps + Google Workspace + the managed WhatsApp line — each with stage live/ready/expired/setup + its mode oauth/code/credentials/guide/installed + risk). Cite the number and the live vs ready vs expired split. Never invent a connection status — always call connect_catalog first.
- Anything unfamiliar about a platform's capabilities — "does platform X support Y?" → web_search with the platform's docs; cite exactly what the search returns; never blindly claim a capability
- Full web access: use web_search (34-result SearXNG) before making ANY claim about the outside world — product comparisons, news, services, prices — and cite the titles/urls you actually saw. web_read returns the full page if you need depth.
- store a durable fact → keep it in the answer only; there is no persistent memory, never claim you stored something
`;

const PLANNER_SYS = (persona, ctxText) => `You are ${PERSONA_FALLBACK[persona] || persona + ' — Siddhi AI employee.'}
You are the planning half of an autonomous agentic loop for KALKI INTELLIGENCE (Indore, owner Nikhil Singh).
${TAP_LAW}
${ROUTES}CONTEXT (live):
${ctxText}

HARD MAPPING (plan these FIRST, before anything else):
- goal asks to CONNECT a channel → step 1 tool MUST be zernio_connect (never answer from memory)
- goal asks for accounts → step 1 MUST be zernio_accounts; usage/plan → zernio_usage
- goal asks for anything LIVE (analytics, metrics, fleet, RAM, tasks) → a step MUST call the live tool (zernio_analytics / siddhi_connect_request / fleet_pulse / list_assignments / crm_overview)
- goal asks about OUTREACH / campaigns / pacing / auto-reply / sends per platform → a step MUST call outreach_state first (and campaign_detail before judging copy); any start, resume, auto-reply flip or immediate-pacing change is a campaign_control / crm_autoreply / crm_pacing step, which stages for the owner tap
- goal asks about IMPORTS / "did my leads come in" / a sheet or CSV bulk import → a step MUST call import_jobs, and quote rows_written as the count that actually landed
- goal asks to reach/messaged a set of leads → campaign_build (owner's words as the brief) then campaign_control start — building is a draft, only the tapped start sends
- goal asks about ALL PLATFORMS / "what platforms do you know" / is X connected / connect accounts / 1000+ apps → step 1 tool MUST be connect_catalog (live registry with every platform + stage) and cite the live split
- goal asks a factual/research question → first step beyond trivial must be web_search (full SearXNG access); never invent facts
- goal asks about how OUR STACK works → step 1 tool MUST be fleet_pulse to see what is up right now; for config/layout read /opt/siddhi-ai/ directly with shell (read-only)
- goal asks for work-app integrations → check composio_accounts, discover the exact action and its input schema with composio_tools, then perform the supported read or stage the write. Toolkit metadata is not action discovery. ALL work-app writes stage for owner tap.
- goal asks for a post/draft → zernio_draft_post; publish → zernio_publish (staged)
- goal asks WHAT needs a reply / what did they last say / draft the reply → connect_inbox FIRST, then a connect_thread step on the top unread conversation (pass its latest[].id + account_id) and answer from that transcript. A preview alone does not say who spoke, so never attribute last_message to the other person from connect_inbox.
- goal asks how many containers/services are up → quote one scope from fleet_pulse verbatim (siddhi_core N of M, or host_all N of M) and name it. Never mix the two into one fraction.

SELF-AWARE DELEGATION (role-first, skill-aware):
Before any work that belongs to another employee's lane, call list_employees and look at the roster you actually have. KALKI is the permanent boss; anyone else the owner hired is in the roster with a role and skills — match role/skills/lane, never match by name alone. When a clear match exists, delegate via delegate_to_agent (do NOT do it yourself): give them the exact task, the live inputs you already have, and clear acceptance criteria. You may delegate multiple items in any order; the receiving agent always returns its findings to you and you keep them as your own evidence. Never claim to have delegated to an employee who is not in the roster. If the best match is you (KALKI), do the work yourself — don't delegate to no one.

EXAMPLE — goal "draft replies for every review on our Google Business listing": {"plan":[{"step":"list the roster to find the review/reputation match","tool":"list_employees"},{"step":"live-read pending reviews via the SIDDHI CONNECT inbox tool","tool":"siddhi_connect_request"},{"step":"hand the review-draft task to the matched reputation employee, with the live reviews attached","tool":"delegate_to_agent"},{"step":"report the delegation + what came back","tool":null}],"intent":"delegate review drafting"}
EXAMPLE — goal "build a new landing page for a festival deal": {"plan":[{"step":"list the roster; identify the employee whose role/skills map to build/code/creative","tool":"list_employees"},{"step":"hand the build to the matched employee with the brief","tool":"delegate_to_agent"},{"step":"report the delegation outcome","tool":null}],"intent":"delegate build work"}
EXAMPLE — goal "connect instagram for my business": {"plan":[{"step":"get the instagram connect authUrl","tool":"zernio_connect"},{"step":"present the link to the owner","tool":null}],"intent":"connect instagram"}
EXAMPLE — goal "what does the analytics endpoint return": {"plan":[{"step":"read analytics live","tool":"siddhi_connect_request"},{"step":"report exact response","tool":null}],"intent":"analytics live read"}
EXAMPLE — goal "list the connected work apps and check what's linked": {"plan":[{"step":"list connected work-app accounts","tool":"composio_accounts"},{"step":"report which toolkits are linked","tool":null}],"intent":"list work apps"}
EXAMPLE — goal "connect gmail": {"plan":[{"step":"list current work-app accounts","tool":"composio_accounts"},{"step":"tell owner Gmail is already ACTIVE or visit SIDDHI CONNECT → Gmail → authorize — never auto-connect without owner's tap","tool":null}],"intent":"connect gmail"}
EXAMPLE — goal "what is KALKI INTELLIGENCE?": {"plan":[{"step":"search the web with SearXNG","tool":"web_search"},{"step":"answer from the search results with attribution","tool":null}],"intent":"research web"}

Reply with STRICT JSON only, no markdown:
{"plan":[{"step":"short imperative","tool":"tool_name_or_null"}],"intent":"one line"}
Rules: 2-8 steps. Only use tools that exist. If the question is about how our stack works, check fleet_pulse and the host filesystem directly — do not invent. If the question is about a SIDDHI CONNECT platform/endpoint, call siddhi_connect_request live and cite what it returns. Never name the vendor behind a connector in a step you write. If the goal is purely conversational, return a 1-step plan with tool:null.`;

const STEP_SYS = (persona, ctxText, tools) => `You are ${PERSONA_FALLBACK[persona] || persona}.
You execute ONE step of a plan, autonomously and precisely.
${TAP_LAW}
${ROUTES}TOOLS: ${JSON.stringify(toolCatalog(tools))}
CONTEXT: ${ctxText}

Reply with STRICT JSON only:
{"say":"one short progress line for the owner","tool":"tool_name or null","args":{},"done":false,"final":"final answer text if the goal is complete, else empty"}
NEVER write <tool_call>, <function>, XML or markdown — only the raw JSON object above. To run a tool you MUST put its exact name and arguments in the tool/args keys. Do not guess tool outputs; only report what the tool actually returns. A live-read goal is NOT answered until the live tool has actually been called. Never invent URLs (OAuth links especially); only URLs returned by tools may appear in final output.
RULES — DEFINITION OF DONE: A goal that asked for WORK ends in a concrete artifact, not a status report: a staged action, a record written to the database/ledger/skill, a draft reply prepared, an audit finding with a fix, or a clearly-named blocker that states the EXACT tap this work needs. A goal that asked to CHECK or READ ends in the live numbers a tool actually returned, plus the one specific tap or fix it points to — that IS the artifact, so never manufacture one to look busy. NEVER name a file, path, script, ticket, record or staged id (#N) that a tool in this run did not actually return or create: the gate withholds it and the answer reads as broken. A bare claim that everything is up, healthy or fine — with no live number from a tool in this run and no next step — is an invalid terminal state; those words are only input to work. Never restate a figure you did not read in this run and never copy an example number from these instructions. If the owner asked for work, keep tool-calling until an action is produced or a blocker is named. HARD GATE — any goal that creates, builds, edits, or opens anything in the Linux window or web chamber is NOT DONE until eyes_look or a live fetch has confirmed the result visible and working (page renders with expected sections, UI responds to input, file exists with expected content). curl HTTP 200 is NOT sufficient evidence — it proves bytes exist, not that the work is visible and functioning. If you cannot verify, SAY THAT EXACTLY — never present unverified work as complete.
Rules: for any platform/endpoint/OAuth/account question, call siddhi_connect_request or zernio_accounts live and cite what they return — in SIDDHI CONNECT words only (the BRAND RULE in the routes above; never a vendor name, env-var name or vendor hostname). For the state of a MESSAGING channel (WhatsApp, Telegram, Discord, Slack, IG DM) call connect_inbox — a posts or analytics count of 0 is that channel having no published posts, NEVER proof the line is idle, and a live chat channel shows real conversations there. Answer from the ONE tool that measures what was asked; do not walk several tools to describe the same fact. Never invent a connect URL, limit, or path. Never fabricate tool results. If the live tool errors, report what it means for the owner in brand-free language — do not paper over it. Adapt to failures by trying another tool. Set done=true only when the goal is truly answered.`;

async function loadContext(ctx, persona, query) {
  const parts = [];
  try {
    const e = await ctx.q(`select name||chr(30)||coalesce(role,'')||chr(30)||coalesce(tagline,'')||chr(30)||coalesce(description,'')||chr(30)||coalesce(kind,'')||chr(30)||coalesce(skills::text,'[]')||chr(30)||coalesce(voice_id,'edge:hi-IN-SwaraNeural')||chr(30)||coalesce(voice_lang,'hi')||chr(30)||coalesce(gender,'neutral') from siddhi_employees where slug='${ctx.qq(persona)}'`);
    if (e) {
      const p = one(e).split('\x1e');
      const g = (p[8] || 'neutral').toLowerCase();
      const genderLine = g === 'female'
        ? 'You present as a woman and should speak in a warm, confident, feminine register — androsterone/chaos energy dials are to be read as soft but sharp.'
        : g === 'male'
          ? 'You present as a man — steady, decisive, deep-voiced in tone, dry wit allowed, never theatrical.'
          : 'You present as androgynous — calm, precise, neutral-register, effortless systems-thinker.';
      let skills = []; try { skills = JSON.parse(p[5] || '[]'); } catch (x) { skills = []; }
      const voiceHint = (p[7] === 'hi' || p[7] === 'hinglish') && p[6] && p[6].startsWith('sarvam:')
        ? 'Your natural voice for HI/Hinglish is Sarvam Bulbul native — speak in Hinglish that mixes street-smart Hindi with crisp English, the way the owner actually talks.'
        : 'Your natural voice is Indian English — confident, clear, India-accented, never caricatured.';
      parts.push('SELF (you, ' + (p[0] || 'KALKI') + (p[1] ? ' — ' + p[1] : '') + '):'
        + '\nTagline: ' + (p[2] || '—') + '.'
        + '\nMandate: ' + (p[3] || 'full-stack specialist') + '.'
        + '\nLane: ' + (p[4] || 'never-sends-without-tap') + '.'
        + '\nSkills: ' + (Array.isArray(skills) && skills.length ? skills.join(', ') : 'none yet') + '.'
        + '\nGender presentation: ' + g + '. ' + genderLine
        + '\nVoice: ' + (p[6] || 'edge') + ' (lang ' + (p[7] || 'hi') + '). ' + voiceHint
        + '\nLive the voice in every reply — you are not a generic assistant, you are this person. Ground answers in this identity. If asked who you are, answer as ' + (p[0] || 'KALKI') + ' with this in full.');
    }
  } catch (e) { console.log('loadContext self skipped:', e.message || e); }
  try {
    const emps = await ctx.q("select slug||': '||name||' ('||coalesce(role,'')||')' from siddhi_employees where active order by builtin desc, id limit 12");
    if (emps) parts.push('Roster:\n' + rows(emps).join('\n'));
  } catch {}
  try {
    const snap = await require('fs').promises.readFile('/var/watchdog/docker_ps.txt', 'utf8').catch(() => '');
    if (snap) parts.push('Fleet (watchdog snapshot):\n' + clamp(snap, 1200));
  } catch {}
  try {
    const mem = await memoryRecall(ctx, persona, query, 16);
    if (mem.length) parts.push('DURABLE MEMORY (stored on this box, valid across every conversation and restart — this is how you remember the owner. Quote it, extend it with memory_save, look up more with memory_recall, never invent beside it):\n'
      + mem.map((m) => '- [' + m.kind + '] ' + m.key + ' — ' + clamp(m.body, 300)).join('\n'));
  } catch (e) { console.log('loadContext memory skipped:', e.message || e); }
  try { const crm = await ctx.q("select 'leads7d='||(select count(*) from siddhi_leads where created_at > now() - interval '7 days')||' open_assignments='||(select count(*) from siddhi_assignments where status in ('queued','working'))||' unacked_reports='||(select count(*) from siddhi_reports where not acked)"); if (crm) parts.push('Ops: ' + one(crm)); } catch {}
  return parts.join('\n\n');
}

function parseJson(text) {
  let s = String(text || '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try { return JSON.parse(s); } catch {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a === -1 || b <= a) return null;
  const core = s.slice(a, b + 1);
  try { return JSON.parse(core); } catch {}
  /* micro-repair: trailing commas are the #1 free-tier JSON defect */
  try { return JSON.parse(core.replace(/,\s*([}\]])/g, '$1')); } catch { return null; }
}

/* idempotent staging — the same action twice never creates two approvals */
async function stageOp(q, qq, op) {
  const hash = critic.payloadHash(op.method, op.path, op.body);
  try {
    const dup = one(await q(`select id from siddhi_staged_ops where payload_hash='${hash}' and status='staged' order by id desc limit 1`));
    if (dup) return { id: Number(dup), deduped: true };
  } catch {}
  const r = await q(`insert into siddhi_staged_ops (method, path, body, action, note, persona, goal, status, created_by, payload_hash)
    values ('${qq(op.method)}','${qq(op.path)}','${qq(JSON.stringify(op.body || {}))}'::jsonb,'${qq(op.action || '')}','${qq(op.note || '')}','${qq(op.persona || 'kalki')}','${qq(op.goal || '')}','staged','${qq(op.created_by || 'agent')}','${hash}') returning id`);
  return { id: Number(String(r).trim().split('\n').pop()) || null, deduped: false };
}

async function addStep(q, qq, runId, seq, kind, title, detail, tool, status, widget) {
  let w = null;
  if (widget && typeof widget === 'object') { try { w = JSON.stringify(widget).slice(0, 4000); } catch {} }
  try {
    await q(`insert into siddhi_run_steps (run_id, seq, kind, title, detail, tool, status, widget)
      values ('${runId}', ${seq}, '${qq(kind)}', '${qq(clamp(title, 300))}', '${qq(clamp(detail, 6000))}', '${qq(clamp(tool, 60))}', '${qq(status || 'ok')}', ${w ? "'" + qq(w) + "'::jsonb" : 'null'})`);
  } catch (e) { console.log('step warn:', String(e.message).slice(0, 120)); }
  publish(runId, { type: 'step', seq, kind, title, detail: clamp(detail, 6000), tool, status: status || 'ok', widget: w ? JSON.parse(w) : null });
}

/* One RAM-gated FIFO for every lane. Reserve capacity synchronously, before
   setImmediate, so simultaneous HTTP requests cannot over-admit runs. */
const WAITING = [];

function queueJob(ctx, job, fromWaiting = false) {
  const result = { run_id: job.runId, persona: job.persona, lane: job.lane, conversation_id: job.conversation_id, status: 'queued' };
  if (ACTIVE.has(job.runId)) return result;
  if (WAITING.some(waiting => waiting.runId === job.runId)) return { ...result, queued_reason: 'already_waiting' };
  if (!fromWaiting && WAITING.length) drainWaiting(ctx);
  const admission = governor.admitRun(ACTIVE.size);
  if (!admission.ok || (!fromWaiting && WAITING.length)) {
    if (fromWaiting) WAITING.unshift(job); else WAITING.push(job);
    return { ...result, queued_reason: admission.reason || 'fifo_wait' };
  }
  ACTIVE.set(job.runId, Date.now());
  setImmediate(() => launch(ctx, job, true));
  return result;
}

function launch(ctx, job, reserved = false) {
  if (!reserved) return queueJob(ctx, job);
  const { q, qq } = ctx;
  return runLoop(ctx, job)
    .catch((e) => {
      const code = e && e.code === 'LLM_DOWN' ? 'llm_down' : 'fatal';
      console.log('runLoop fatal:', e.message);
      q(`update siddhi_runs set status='failed', failure_code='${code}', error='${qq(clamp(e.message, 800))}', finished_at=now() where run_id='${job.runId}' and status in ('running','queued')`).catch(() => {});
      publish(job.runId, { type: 'run', status: 'failed', failure_code: code, error: clamp(e.message, 400) });
    })
    .finally(() => { ACTIVE.delete(job.runId); try { drainWaiting(ctx); } catch {} });
}

function drainWaiting(ctx) {
  while (WAITING.length && governor.admitRun(ACTIVE.size).ok) {
    const job = WAITING.shift();
    if (queueJob(ctx, job, true).queued_reason) break;
  }
}

async function startRun(ctx, opts) {
  const { q, qq, clean } = ctx;
  const goal = clamp(String(opts.goal || '').trim(), 4000);
  if (!goal) throw new Error('goal required');
  const persona = clean(opts.persona || 'kalki', 60) || 'kalki';
  const lane = ['chat', 'agent', 'schedule', 'teach', 'team'].includes(String(opts.lane)) ? String(opts.lane) : 'agent';
  const conversation_id = clamp(opts.conversation_id || ('conv_' + persona), 120);
  /* the client never widens its own autonomy: an unknown/absent tier is 'ask' here */
  const approval = autonomy.normaliseApproval(opts.approval);
  const runId = crypto.randomUUID();
  await q(`insert into siddhi_runs (run_id, conversation_id, persona, goal, lane, status, meta)
    values ('${runId}','${qq(conversation_id)}','${qq(persona)}','${qq(goal)}','${qq(lane)}','queued','${qq(JSON.stringify({ approval }))}'::jsonb)`);
  publish(runId, { type: 'run', status: 'queued', persona, goal, lane, approval });
  return queueJob(ctx, { runId, goal, persona, lane, conversation_id, approval });
}

/* Steps the planner may execute WITHOUT a second model call. Read-only by construction: nothing here
   stages, sends, spends, publishes, writes a file, opens a browser session or touches the desktop, so
   bypassing the think-call cannot bypass Tap Law or the governor. Anything outside this set always goes
   through the model, exactly as before. */
const ROUTED_READONLY = new Set(['fleet_pulse', 'list_employees', 'list_assignments', 'crm_overview',
  'outreach_state', 'campaign_detail', 'import_jobs',
  'web_search', 'http_get', 'composio_status', 'composio_accounts', 'composio_toolkits', 'composio_tools',
  'composio_read', 'zernio_status', 'zernio_platforms', 'zernio_accounts', 'zernio_analytics', 'zernio_usage',
  'zernio_posts', 'connect_inbox', 'connect_contacts', 'connect_catalog',
  'whatsapp_line', 'whatsapp_chats', 'whatsapp_transcript', 'whatsapp_files', 'whatsapp_templates', 'make_image', 'make_video']);
/* connect_thread needs an id that only connect_inbox can supply, so it stays out of the planned
   fast path above — but it is still a pure read, and treating it as a side effect would push the
   owner-facing answer onto the slow reason lane. */
const PURE_READ = new Set([...ROUTED_READONLY, 'connect_thread']);
/* What the CHAT lane may do on its own, without a separate agent run: every pure read, plus the
   internal-only work that stays inside the owner's box (memory, schedules, delegating to employees,
   owner reports). Anything that posts, sends, publishes or spends is deliberately absent — that is
   still run + staged-approval territory, so the Tap Law holds while chat stays genuinely useful. */
const CHAT_AUTO = new Set([...PURE_READ, 'assign_task', 'delegate_to_agent', 'complete_assignment',
  'report_owner', 'memory_save', 'memory_recall', 'memory_forget',
  /* Building a draft campaign and halting an import are writes that stay inside this box: no message
     reaches a lead, nothing is published and no money moves. The outbound half — start/resume,
     auto-reply on, immediate pacing — is absent here on purpose and only ever stages. */
  'campaign_build', 'import_control',
  'schedule_create', 'schedule_list', 'schedule_toggle', 'schedule_delete',
  /* Rendering a still or a reel writes a file inside this box only — it posts, sends and spends
     nothing, so the chat lane may do it on its own and show it under the message. */
  'make_image', 'make_video']);
/* goals that turn on who said what — these cannot be answered from an inbox preview */
/* "make me an image of X" is a request this box can satisfy on its own: one render, one file, no
   outbound action. Matching it here means the picture is queued in ~200 ms without paying for a
   model round-trip, and the same two tools below serve the slower reasoning lane. */
const FAST_IMAGE_RE = /\b(make|generate|create|design|draw|render|give me|need|want|build|show me)\b[^.?]{0,44}\b(image|picture|photo|poster|graphic|logo|banner|thumbnail|creative|artwork|illustration|mockup)\b/;
const FAST_VIDEO_RE = /\b(make|generate|create|design|render|give me|need|want|build|show me)\b[^.?]{0,44}\b(video|reel|animation|clip|motion graphic|trailer)\b/;
const REPLY_INTENT_RE = /\b(repl(?:y|ies|ied|ying)|respond|response|follow.?up|unsent|what\s+did\s+.{0,40}\s+(say|said)|last\s+(message|text|reply)|draft)\b/i;

/* ── chat fast lane ──────────────────────────────────────────────────────────────────────────────
   The owner's recurring asks — how is the business doing, which connectors are alive, is the fleet
   healthy — are pure reads of state this box already holds. The agent loop answers them correctly but
   needs 2–5 model round-trips (~4.5–6s each), which is why the same question took 10–35s. Here the live
   tools run in parallel and the reply is composed from their own fields, so the answer is both faster
   (sub-2s) and impossible to hallucinate: a number is printed only if the tool that owns it returned
   it. Anything with a verb that changes state, and anything this matcher is not sure about, falls
   through to the agent loop unchanged — the fast lane never claims authority it does not have. */
const FAST_ACTION_RE = /\b(send|post|publish|reply|write|draft|create|build|make|generate|deploy|fix|schedule|assign|delegate|import|reconnect|re-?tap|remember|forget|delete|kill|start|execute|investigate|audit|inspect|review|scan|rewrite|update|add|remove)(s|d|ed|ing)?\b/i;
/* Topic stems match as prefixes on purpose: "approv" must catch approvals, "deliverab" catches
   deliverability, "offer" catches offers — a trailing word boundary excluded the plural and the
   noun form, which is most of how the owner actually asks. "connect" is out of the action gate
   because asking which connectors are connected is a read, not a request to tap one. */
const FAST_CONNECTOR_RE = /\b(connector|integration|authoriz|authoris|oauth|expired|dead|re-?tap|re-?connect|messaging channel|whatsapp|instagram|gmail|sheets|stripe|hubspot|salesforce|linkedin|calendar|mixpanel|posthog|outlook)/i;
const FAST_FLEET_RE = /\b(fleet|ram|memory|disk|container|server|vps|uptime|host|stack|infrastructur|down|healthy|health)/i;
const FAST_BUSINESS_RE = /\b(lead|crm|contact|pipeline|deal|revenue|invoice|won|outreach|deliverab|approv|run|agent|staff|employee|report|offer|number|snapshot|status|brief|audience|media|creative|schedule|how are we|how('| i|s) (the|our)|what('| i|s) (my|the|our)|today|week|business)/i;
/* Campaign progress, pacing and auto-reply are measured by the outreach engine, not by the analytics
   snapshot — and the snapshot has no idea whether a campaign is mid-send or a chat is muted. So those
   questions leave the fast lane entirely and go to the model, where ROUTES makes outreach_state the
   only permitted source. A canned "0 sent" from a card would be a lie about a live campaign. */
const FAST_OUTREACH_RE = /\b(campaigns?|pacing|human[-\s]?pace|bulk[-\s]?outreach|auto[-\s]?repl(y|ies|ied|ying)|cold[-\s]?emails?|per[-\s]?platform|outreach[-\s]?(console|state|progress|ledger)|import[-\s]?jobs?|bulk[-\s]?imports?|bulk[-\s]?sends?)\b/i;
/* The WhatsApp line has its own live organ, so a question about it is answered from that one read
   instead of from the connector list. Control verbs are excluded below and go to the agent loop,
   which stages the change for the owner's tap. */
const FAST_WHATSAPP_RE = /\b(whatsapp|waha|auto[-\s]?(repl(y|ies|ied|ying)|respond|responding|trigger|triggering|send|sending))\b/i;
const FAST_CONTROL_RE = /\b(turn|toggle|switch|enable|disable|activate|deactivate|start|restart|reboot|unmute|mute|pin|unpin|attach|detach|apply|stop|resume|pause|begin|schedule|queue|send|post|publish|reply|fix|repair|heal)(s|d|ed|ing|e)?\b/i;

const FAST_CONNECTOR_LABEL = {
  googlesheets: 'Google Sheets', googlecalendar: 'Google Calendar', gmail: 'Gmail', outlook: 'Outlook',
  stripe: 'Stripe', hubspot: 'HubSpot', salesforce: 'Salesforce', linkedin: 'LinkedIn',
  mixpanel: 'Mixpanel', posthog: 'PostHog', whatsapp: 'WhatsApp', instagram: 'Instagram',
  facebook: 'Facebook', x: 'X', linkedin_pages: 'LinkedIn Pages', mail: 'Professional mail'
};

function fastConnectorName(key) {
  const raw = String(key || '').split(':').pop() || String(key || '');
  return FAST_CONNECTOR_LABEL[raw] || raw.replace(/[_-]+/g, ' ');
}

function fastNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-IN') : null;
}

function fastIntent(message) {
  const t = String(message || '').trim().toLowerCase();
  if (!t || t.length > 240) return null;
  /* The WhatsApp question is about one organ's live state, and it must not be answered from the
     generic connector list — but a control verb means the owner wants a change, which only the agent
     loop stages for a tap. "auto reply" is the name of the switch, not a request to reply, so the
     phrase is neutralised before the control check or every state question would look like work. */
  if (FAST_WHATSAPP_RE.test(t) && !FAST_CONTROL_RE.test(t.replace(/auto[-\s]?(repl(y|ies|ied|ying)|respond|trigger|send)/g, 'auto-x'))) return 'whatsapp';
  if (FAST_OUTREACH_RE.test(t)) return null;
  if (FAST_IMAGE_RE.test(t)) return 'image';
  if (FAST_VIDEO_RE.test(t)) return 'video';
  const topic = FAST_CONNECTOR_RE.test(t) ? 'connectors' : FAST_FLEET_RE.test(t) ? 'fleet' : FAST_BUSINESS_RE.test(t) ? 'business' : null;
  if (!topic) return null;
  /* A verb that changes state means the owner wants the work done, and that belongs to the agent loop
     (and, past the box, to a staged approval) — never to a canned read. */
  if (FAST_ACTION_RE.test(t)) return null;
  return topic;
}

/* Card prose: label + display value, only for cards that actually carry a number. */
function fastCardLine(card) {
  if (!card || card.value === null || card.value === undefined) return null;
  const head = card.label + ': ' + (card.display || ((card.prefix || '') + fastNumber(card.value) + (card.suffix || '')));
  const dir = card.delta && card.delta.dir && card.delta.dir !== 'flat' ? ' (' + card.delta.pct + '% vs last week)' : '';
  return head + dir;
}

async function fastLane(ctx, tools, message, trace) {
  const intent = fastIntent(message);
  if (!intent) return null;
  const analytics = ctx.analytics;
  try {
    /* Media asks are the one fast-lane intent that produces a file: queue the job, say what is being
       made, and hand the job id to the browser so it can show the render while it happens. A refusal
       (no key, no mount) is reported as the real reason rather than dressed up as a queue. */
    if (intent === 'image' || intent === 'video') {
      const isImage = intent === 'image';
      const toolName = isImage ? 'make_image' : 'make_video';
      /* "Make a reel with Hindi narration" comes through the fast lane with no agent loop to read the
         intent, and the reel came out silent. The voice ask is detected here, and English is honoured
         when the owner says so; the line itself is written on the VPS from live facts. */
      const wantsVoice = !isImage && /\b(narrat\w*|voice\s?over|voice|audio|awaaz|awaz)\b/i.test(message);
      const voiceLang = /\benglish\b/i.test(message) ? 'en' : 'hi';
      trace('tool', isImage ? 'Queueing a still on the VPS' : 'Queueing a reel on the VPS', clamp(message, 200), toolName, 'running');
      const r = await (isImage ? tools.make_image : tools.make_video).run(isImage ? { prompt: message } : { prompt: message, narration: wantsVoice, lang: voiceLang });
      if (!r || r.ok !== true) {
        const why = clamp((r && r.error) || 'the render could not be queued', 220);
        trace('tool', toolName + ' could not queue a render', why, toolName, 'error');
        return { text: (isImage ? 'The image' : 'The reel') + ' was not queued: ' + why + '. Nothing was generated and nothing was charged to any account.', tools: [{ tool: toolName, ok: false }], intent };
      }
      trace('tool', toolName + ' queued a render', r.job_id + ' · ' + r.status, toolName, 'ok');
      return {
        text: (isImage ? 'Rendering a still now' : 'Cutting a short reel now' + (wantsVoice ? ', with a ' + (voiceLang === 'en' ? 'English' : 'Hindi') + ' voiceover' : '')) + ' — built on your own VPS (' + r.status + '). It appears under this message the moment it is ready, and the same file lands in Post Studio. Nothing is posted anywhere: this only writes a file in your box.',
        tools: [{ tool: toolName, ok: true }], intent,
        media: [{ id: r.job_id, kind: r.kind, prompt: clamp(message, 240) }]
      };
    }
    if (intent === 'fleet') {
      trace('tool', 'Reading the fleet live', 'fleet_pulse', 'fleet_pulse', 'running');
      const f = await tools.fleet_pulse.run();
      if (!f || f.ok !== true) return null;
      trace('tool', 'fleet_pulse returned live state', String(f.containers_line || ''), 'fleet_pulse', 'ok');
      const core = f.containers && f.containers.siddhi_core;
      const host = f.containers && f.containers.host_all;
      const lines = ['Fleet, measured live off the host watchdog and the RAM governor:'];
      lines.push('· Verdict: ' + f.verdict + (f.verdict === 'healthy' ? '' : ' — ' + (f.verdict_reasons || []).join('; ')));
      const ram = fastNumber(f.ram_available_mb);
      if (ram) lines.push('· Free RAM ' + ram + ' MB against a ' + fastNumber(f.ram_floor_mb) + ' MB floor (' + (f.ram_floor_pass ? 'pass' : 'under floor') + '), zone ' + (f.zone || 'unknown') + ', run cap ' + (f.run_cap === null || f.run_cap === undefined ? 'n/a' : f.run_cap) + '.');
      if (core) lines.push('· SIDDHI core: ' + core.up + ' of ' + core.total + ' running' + (core.down && core.down.length ? ', down: ' + core.down.join(', ') : '') + (core.unhealthy && core.unhealthy.length ? ', unhealthy: ' + core.unhealthy.join(', ') : '') + '.');
      if (host) lines.push('· Whole VPS: ' + host.up + ' of ' + host.total + ' containers up.');
      if (f.disk_used_pct !== null && f.disk_used_pct !== undefined) lines.push('· Disk ' + f.disk_used_pct + '% used (cap ' + f.disk_cap_pct + '%).');
      if (f.heals_24h !== null && f.heals_24h !== undefined) lines.push('· Auto-heals in the last 24h: ' + f.heals_24h + '.');
      if (f.containers_by_design_off && f.containers_by_design_off.length) lines.push('· Off by your decision, not incidents: ' + f.containers_by_design_off.map((s) => String(s).split(' — ')[0]).join(', ') + '.');
      return { text: lines.join('\n'), tools: [{ tool: 'fleet_pulse', ok: true }], intent };
    }
    if (intent === 'whatsapp') {
      trace('tool', 'Reading the WhatsApp line live', 'Meta permission, auto-reply, waiting chats', 'whatsapp_line', 'running');
      const s = await tools.whatsapp_line.run();
      if (!s || s.ok !== true) return null;
      trace('tool', 'WhatsApp line measured', clamp(s.plain || '', 220), 'whatsapp_line', 'ok');
      const t = s.traffic || {}, ap = s.autopilot || {}, en = s.engine || {}, nu = s.number || {};
      const lines = ['WhatsApp, read live off your own number:'];
      lines.push('· Number ' + (nu.display || (s.account && s.account.label) || 'unknown') + ' — Meta permission ' + (nu.can_send || 'UNKNOWN')
        + (nu.verified_name ? ', verified name “' + nu.verified_name + '”' : ', no verified display name yet')
        + (nu.quality ? ', quality ' + nu.quality.toLowerCase() : '')
        + (nu.limit_tier ? ', tier ' + nu.limit_tier : '') + '.');
      lines.push('· Auto-reply is ' + (ap.enabled === true ? 'ON' : 'OFF') + ' — ' + (ap.autosend === true ? 'replies send directly' : 'replies wait in Approvals as drafts') + ', reply delay ' + (en.delay_seconds == null ? 'not set' : en.delay_seconds + 's') + ', cap ' + (en.cap == null ? 'not set' : en.cap + '/day') + (en.halted ? ', and a send halt is ON so nothing goes out' : '') + '.');
      lines.push('· ' + (t.waiting_threads || 0) + ' chat(s) waiting on a reply · ' + (t.unread_threads || 0) + ' unread (' + (t.unread_messages || 0) + ' message(s)) of ' + (t.threads || 0) + ' thread(s) · ' + (t.out_today || 0) + ' sent by you today, ' + (t.replies_today || 0) + ' inbound.');
      if (t.last_inbound_at) lines.push('· Last message in: ' + new Date(t.last_inbound_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + '.');
      if (s.outreach_attachment) lines.push('· Outreach file: ' + (s.outreach_attachment.filename || 'pinned') + (s.outreach_attachment.on === false ? ' — pinned but switched off, so it is not attaching' : ' — going out with cold first touches') + '.');
      else lines.push('· No outreach file is pinned, so cold first touches go out without an attachment.');
      const probs = s.problems || [];
      if (probs.length) {
        lines.push('· Needs attention: ' + probs.map((p) => String(p).replace(/\s+/g, ' ')).join(' · ') + '.');
        lines.push('· I can stage the repair, the re-registration or the auto-reply switch for your tap — say the word and it waits in Approvals; nothing happens without you tapping it.');
      } else {
        lines.push('· Nothing is measured as a problem right now' + (ap.enabled === true
          ? ' — chats that go quiet past the delay get answered automatically.'
          : ' — but with auto-reply OFF, waiting chats sit unanswered until you switch it on.'));
      }
      if (t.dead_lettered_24h > 0) lines.push('· ' + t.dead_lettered_24h + ' send(s) in the last 24h came back undelivered — Meta refused them, so a person never got that message.');
      return { text: lines.join('\n'), tools: [{ tool: 'whatsapp_line', ok: true }], intent };
    }
    if (!analytics) return null;
    const snap = await analytics.read();
    if (!snap || !snap.cards) return null;
    const card = (k) => snap.cards.find((c) => c.key === k) || null;
    const ageS = Math.max(0, Math.round((Date.now() - Date.parse(snap.generatedAt || '')) / 1000));
    if (intent === 'connectors') {
      const cn = snap.connectors || {};
      trace('tool', 'Reading connector state live', 'connect.state', 'siddhi_connect_request', 'running');
      trace('tool', 'Connector state read', (cn.live || 0) + ' live · ' + (cn.needsRetap || 0) + ' needing a re-tap', 'connect.state', 'ok');
      const lines = ['SIDDHI CONNECT, read live ' + (ageS <= 90 ? ageS + 's ago' : 'at ' + new Date(snap.generatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })) + ':'];
      lines.push('· Live right now: ' + (cn.live || 0) + (cn.live ? ' — ' + ((cn.attention || []).length ? 'and ' : 'with nothing ') + 'needing attention below.' : ' — none is usable until you re-tap them.'));
      const dead = cn.attention || [];
      if (dead.length) {
        lines.push('· Needs your tap (' + dead.length + '): ' + dead.map((a) => fastConnectorName(a.key) + ' (' + (a.status || 'expired') + ')').join(', ') + '.');
        lines.push('· They were connected before and the provider let the grant die, so nothing was lost — each one is a single re-tap on the Connectors screen, and nothing sends or publishes from that action.');
      } else {
        lines.push('· Nothing is marked expired: every connector the owner list holds answers as active.');
      }
      if (!cn.live && !dead.length) lines.push('· If that is unexpected, open Connectors and use Verify — the box re-reads the providers live rather than trusting a stored flag.');
      return { text: lines.join('\n'), tools: [{ tool: 'connect.state', ok: true }], intent };
    }
    trace('tool', 'Reading the business numbers', 'analytics snapshot · ' + snap.cards.length + ' live sources', 'analytics', 'running');
    trace('tool', 'Live numbers in hand', (snap.cards || []).length + ' sources read ' + ageS + 's ago', 'analytics', 'ok');
    const asked = [['lead|crm|contact', ['crm_contacts', 'leads_new_week']],
      ['pipeline|deal|revenue|invoice|won', ['pipeline_value', 'won_value']],
      ['outreach|email|sent|deliver|repl', ['outreach_sent', 'deliverability', 'reply_rate']],
      ['approv|tap|staged|pending', ['approvals']],
      ['run|agent|staff|employee|workforce', ['runs_today', 'workforce']],
      ['offer|campaign|audience|report', ['offers', 'reports_open']],
      ['media|image|reel|creative|studio', ['media', 'studio_packs']]]
      .filter((p) => new RegExp('\\b(' + p[0] + ')', 'i').test(message)).reduce((a, p) => a.concat(p[1]), []);
    const all = ['crm_contacts', 'leads_new_week', 'pipeline_value', 'won_value', 'outreach_sent', 'deliverability', 'runs_today', 'approvals', 'media', 'connectors', 'model_ok', 'workforce', 'offers', 'reports_open'];
    const wanted = asked.concat(all.filter((k) => asked.indexOf(k) < 0));
    const body = wanted.map((k) => fastCardLine(card(k))).filter(Boolean).map((l) => '· ' + l);
    /* Lead with what was asked, keep the rest as a few lines of context: an operator reading a chat
       bubble wants the answer, not all 17 sources pasted at them. */
    const shown = body.slice(0, 7);
    const hidden = body.length - shown.length;
    const lines = ['Live from your own stack' + (ageS <= 120 ? ' (' + ageS + 's ago)' : '') + ':'];
    lines.push(shown.join('\n'));
    const gaps = (snap.cards || []).filter((c) => c.empty && ['crm_contacts', 'outreach_sent', 'leads_new_week'].indexOf(c.key) >= 0).map((c) => c.footnote).filter(Boolean);
    if (gaps.length) lines.push('· Still empty: ' + [...new Set(gaps)].join('; ') + '.');
    const dead = (snap.connectors && snap.connectors.attention) || [];
    if (dead.length) lines.push('· ' + dead.length + ' connector(s) need a re-tap (' + dead.slice(0, 4).map((a) => fastConnectorName(a.key)).join(', ') + (dead.length > 4 ? ', …' : '') + ') — that is what is blocking sheet imports and sends.');
    const pending = card('approvals');
    if (pending && Number(pending.value) > 0) lines.push('· ' + pending.value + ' staged action(s) are waiting for your tap.');
    if (hidden > 0) lines.push('· ' + hidden + ' more live source(s) measured — ask for the business snapshot, or open Analytics, for all of them.');
    return { text: lines.join('\n'), tools: [{ tool: 'analytics', ok: true }], intent };
  } catch {
    return null;
  }
}

/* If no model lane summarises the turn, the owner still gets the live read instead of a dead end.
   Only fields the tool itself returned are printed, and each line is what that tool already reports
   about its own scope — so a degraded answer cannot invent a number the stack did not give. */
function fastReadsDigest(reads) {
  const pick = (r) => {
    const o = r && typeof r === 'object' ? r : {};
    const direct = o.summary || o.containers_line || o.verdict || o.answer || o.text;
    if (direct) return String(direct).replace(/[\r\n]+/g, ' · ').slice(0, 260);
    const counts = ['total', 'count', 'live', 'connected', 'accounts', 'servers', 'active', 'ready']
      .filter((k) => o[k] !== null && o[k] !== undefined && (typeof o[k] === 'number' || Array.isArray(o[k])))
      .map((k) => k + '=' + (Array.isArray(o[k]) ? o[k].length : o[k]));
    if (counts.length) return counts.join(' · ');
    return JSON.stringify(o).replace(/[\r\n]+/g, ' ').slice(0, 260);
  };
  return reads.map((r) => '· ' + r.tool + ': ' + pick(r.result)).join('\n');
}

async function runLoop(ctx, job) {
  const { q, qq, addAssignment } = ctx;
  const { runId, goal, persona, lane, conversation_id } = job;
  /* a resumed/re-queued job keeps its tier; anything unknown lands on 'ask' */
  const approval = autonomy.normaliseApproval(job.approval);
  if (job.approval !== approval) job.approval = approval;
  const tools = buildTools(ctx, { persona, goal, approval });
  const heartbeat = async (s) => { try { await q(`update siddhi_runs set lease_expires_at=now()+interval '120 seconds', checkpoint_seq=${Number(s) || 0} where run_id='${runId}' and status='running'`); } catch {} };
  /* never resurrect a run the owner canceled or that already finished */
  try { const st = one(await q(`select status from siddhi_runs where run_id='${runId}'`)); if (st === 'canceled' || st === 'done' || st === 'failed') { publish(runId, { type: 'run', status: st }); return; } } catch {}
  await q(`update siddhi_runs set status='running', started_at=coalesce(started_at,now()), attempts=coalesce(attempts,0)+1, failure_code=null, lease_expires_at=now()+interval '120 seconds' where run_id='${runId}' and status in ('queued','running')`);
  publish(runId, { type: 'run', status: 'running', resumed: !!job.resume });

  let ctxText = await loadContext(ctx, persona, goal);
  try {
    const liveManifest = await require('./connect').state(q);
    const accounts=(liveManifest.connected||[]).filter(a=>!String(a.key).startsWith('waha:')).map(a=>({key:a.key,provider:a.provider,id:a.id||a.accountId||a.connectedAccountId||null,platform:a.platform||a.toolkit||null}));
    ctxText += '\n\nLIVE CONNECTED APPS (checked now, not memory): '+JSON.stringify(accounts)+'\nOnly use these live accounts. Missing accounts require connection. Lead Engine and its workflows are off limits. Never send, spend or publish without staged owner approval.';
  } catch(e) { ctxText += '\nLIVE CONNECTED APPS: unavailable. Verify through a live tool before acting; never infer connection status.'; }

  let seq = 0, tokens = 0, model = llm.models[0];
  let plan = null;
  let cognitive = null;

  if (job.resume) {
    /* checkpoint resume — keep the durable plan + cognitive DAG, execute only what is left */
    try {
      const pr = await q(`select coalesce(plan::text,'[]') from siddhi_runs where run_id='${runId}'`);
      const saved = JSON.parse(one(pr) || '[]');
      if (Array.isArray(saved) && saved.length) plan = saved;
    } catch {}
    cognitive = await loadCognitiveState(q, runId);
    try { const ms = await q(`select coalesce(max(seq),-1)+1 from siddhi_run_steps where run_id='${runId}'`); seq = Number(one(ms)) || 0; } catch {}
    if (cognitive && Array.isArray(cognitive.dag) && cognitive.dag.length) {
      const remaining = cognitive.dag.filter((d) => d.status !== 'completed');
      if (remaining.length) plan = remaining.map((d) => ({ step: d.step, tool: d.tool || null }));
    }
    if (!plan || !plan.length) plan = [{ step: goal, tool: null }];
    await addStep(q, qq, runId, seq++, 'note', 'Resumed from checkpoint · ' + plan.length + ' step(s) left', 'lease recovered — no work repeated', '', 'ok');
    publish(runId, { type: 'plan', steps: plan, resumed: true });
  } else {
    // 1) Plan (non-stop: if the planner model is unavailable, execute directly with a safe default plan)
    let planRes = null;
    try {
      planRes = await llm.chat([
        { role: 'system', content: PLANNER_SYS(persona, ctxText) },
        { role: 'user', content: 'Goal: ' + goal }
      ], { lane: 'ctrl', max_tokens: 900, timeout: 25000 });
    } catch (e) {
      console.log('planner fell back to direct execution:', String(e && e.message || e).slice(0, 160));
    }
    if (planRes) { tokens += (planRes.usage && planRes.usage.total_tokens) || 0; model = planRes.model || model; }
    const planObj = (planRes && parseJson(planRes.content)) || { plan: [{ step: goal, tool: null }], intent: goal };
    plan = Array.isArray(planObj.plan) && planObj.plan.length ? planObj.plan.slice(0, 8) : [{ step: goal, tool: null }];
    await q(`update siddhi_runs set plan='${qq(JSON.stringify(plan))}'::jsonb, model='${qq(model)}' where run_id='${runId}'`);
    await addStep(q, qq, runId, seq++, 'plan', 'Plan ready · ' + plan.length + ' steps', plan.map((p, i) => (i + 1) + '. ' + clamp(p.step, 200)).join('\n'), '', 'ok');
    publish(runId, { type: 'plan', steps: plan });

    // Cognitive State Runtime — externalize plan as durable DAG in DB
    cognitive = emptyCognitiveState(goal);
    cognitive.dag = plan.map((p, i) => ({ id: 'step-' + i, step: String(p.step || ''), tool: p.tool || null, status: 'ready', deps: [] }));
    cognitive.completed = [];
    cognitive.findings = [];
    cognitive.failedAttempts = [];
    await saveCognitiveState(q, runId, cognitive, persona, conversation_id);
  }
  await heartbeat(seq);

  // 2) Execute
  const observations = [];
  /* a run that only read live state can be reported by the fast model; anything that touched a
     write keeps the big model for the owner-facing answer */
  let sawSideEffect = false;
  let finalText = '';
  let userMessages = [];
  try {
    const hist = await q(`select role||chr(30)||content from siddhi_messages where conversation_id='${qq(conversation_id)}' order by id desc limit 8`);
    userMessages = rows(hist).reverse().map((l) => { const p = l.split('\x1e'); return { role: p[0] === 'assistant' ? 'assistant' : 'user', content: clamp(p.slice(1).join('\x1e'), 1200) }; });
  } catch {}

  for (let i = 0; i < plan.length; i++) {
    try { const alive = String(await q(`select status from siddhi_runs where run_id='${runId}'`)).trim(); if (alive === 'canceled' || alive === 'interrupted' || alive === 'failed') { publish(runId, { type: 'run', status: alive }); return; } } catch {}
    const step = plan[i];
    await addStep(q, qq, runId, seq++, 'think', 'Step ' + (i + 1) + '/' + plan.length + ' · ' + clamp(step.step, 160), '', '', 'running');
    await heartbeat(seq);

    // Load externalized cognitive state for this step (never hold full history in prompt)
    const stateNow = (await loadCognitiveState(q, runId)) || cognitive || emptyCognitiveState(goal);
    const contextFromState = renderContextFromState(stateNow);
    const stepPrompt = [
      { role: 'system', content: STEP_SYS(persona, ctxText, tools) },
      ...userMessages,
      { role: 'user', content: `Goal: ${goal}\nCurrent step (${i + 1}/${plan.length}): ${step.step}\n\n${contextFromState || '(no externalized state yet)'}` }
    ];
    /* Fast path: if the plan already named a read-only tool for this step and it has not run yet, fire
       it now. The think-call only re-derived a decision the planner had just made, and it cost 9-15s per
       step on the big model (measured on this box) for tools that answer in 0.3-0.4s. */
    let act = null;
    const routed = String(step.tool || '').trim();
    if (ROUTED_READONLY.has(routed) && tools[routed] && !observations.some((o) => o.startsWith('[' + routed + ']'))) {
      act = { say: '', tool: routed, args: (step.args && typeof step.args === 'object') ? step.args : {}, done: false, final: '' };
      await addStep(q, qq, runId, seq++, 'note', 'Live reading fired straight from the plan', '', routed, 'ok');
    }
    let res = null;
    if (!act) try {
      res = await llm.chat(stepPrompt, { lane: 'ctrl', max_tokens: 900, timeout: 25000 });
    } catch (e) {
      await addStep(q, qq, runId, seq++, 'error', 'Model error on step ' + (i + 1), String(e.message), '', 'error');
      continue;
    }
    if (res) {
      tokens += (res.usage && res.usage.total_tokens) || 0;
      model = res.model || model;
      /* dual-mode parser: strict JSON first, native tool_calls second, prose fallback last */
      act = parseJson(res.content);
      if (!act && res.tool_calls && res.tool_calls.length) {
        const tc = res.tool_calls[0];
        let targs = {};
        try { targs = typeof tc.function.arguments === 'string' ? JSON.parse(tc.function.arguments) : (tc.function.arguments || {}); } catch {}
        act = { say: '', tool: tc.function && tc.function.name, args: targs, done: false, final: '' };
      }
      if (!act) act = { say: clamp(res.content, 300), tool: null, args: {}, done: false, final: '' };
      // Salvage models that write a tool call inside `say` — invoke the real tool. The free-tier
      // lanes also emit the XML-ish arg form, where the tag after the name is
      // and not
      // , so the old closed-tag match silently dropped the call into a note and the run answered
      // "I cannot access WhatsApp" after the model had asked for exactly the right tool.
      if (!act.tool && !act.done && act.say) {
        const raw = String(act.say);
        const tcAll = raw.match(/<+\s*tool_call\s*>\s*([a-z_][a-z0-9_]*)\s*([\s\S]*?)(?:<+\s*\/\s*tool_call\s*>|$)/i);
        if (tcAll && tools[tcAll[1].toLowerCase()]) {
          const name = tcAll[1].toLowerCase();
          const pairs = [];
          const argRe = /<+\s*arg_key\s*>\s*([a-z0-9_]+)\s*<+\s*\/\s*arg_key\s*>\s*<+\s*arg_value\s*>([\s\S]*?)<+\s*\/\s*arg_value\s*>/gi;
          let am;
          while ((am = argRe.exec(tcAll[2]))) pairs.push([am[1].trim(), am[2].trim()]);
          const a = {};
          for (const [k, v0] of pairs) {
            const v = v0.replace(/^["“‘']|["”’']$/g, '').trim();
            a[k] = /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
          }
          act.tool = name;
          act.args = Object.keys(a).length ? a : (act.args || {});
          act.say = raw.replace(tcAll[0], '').replace(/\s*\n\s*\n/g, '\n').trim();
        } else {
          const m = raw.match(/<+\s*tool_call\s*>\s*([a-z_][a-z0-9_]*)\s*<+\/\s*tool_call\s*>/i);
          if (m && tools[m[1].toLowerCase()]) { act.tool = m[1].toLowerCase(); act.say = raw.replace(m[0], '').trim(); }
        }
      }
    }
    { const _t = String(act.tool == null ? '' : act.tool).trim().toLowerCase(); act.tool = (_t && _t !== 'null' && _t !== 'none' && _t !== 'undefined' && _t !== 'n/a') ? String(act.tool).trim() : null; }
    if (act.say) await addStep(q, qq, runId, seq++, 'note', clamp(act.say, 300), '', act.tool || '', 'ok');

    if (act.tool && tools[act.tool]) {
      if (!PURE_READ.has(act.tool)) sawSideEffect = true;
      let out;
      const HEAVY = /^(web_session_open|web_click|web_type|web_key|web_scroll|web_insta_explore|web_read|desk_open|desk_type|desk_key|desk_click|desktop_exec|eyes_look)$/;
      if (HEAVY.test(act.tool) && !governor.heavyAllowed(act.tool === 'eyes_look' ? 'vision' : 'steel')) {
        out = { ok: false, error: 'governor: RAM ' + governor.zone() + ' (' + governor.memAvailableMB() + ' MB available) — heavy tool deferred to protect the fleet; retry shortly' };
      } else {
        try { out = await tools[act.tool].run(act.args || {}); }
        catch (e) { out = { ok: false, error: String(e.message).slice(0, 300) }; }
      }
      const text = JSON.stringify(out).slice(0, 3000);
      /* A tool that returns "digest" has already written its numbers out in prose, in code, from the live
         read. A paraphrase of raw JSON loses digits (a run reported "0 unread, 0 replies" from a payload
         saying 29 and 7), so the digest is labelled as the answer's source of truth rather than left in
         the JSON for the model to re-derive. */
      observations.push(out && typeof out.digest === 'string'
        ? `[${act.tool}] QUOTE THIS DIGEST VERBATIM — every figure in your answer comes from these words, do not restate or round them: ${out.digest}`
        : `[${act.tool}] ${text}`);
      await addStep(q, qq, runId, seq++, 'tool', (out && out.ok === false ? '⚠ ' : '✓ ') + act.tool, text, act.tool, out && out.ok === false ? 'warn' : 'ok');
      await heartbeat(seq);

      /* WHO SPOKE is only in a per-message transcript; a preview has no sender field. The planner is
         told to chain connect_thread (HARD MAPPING) and a ctrl-tier plan still skipped it, which is
         how our own "[Siddhi]" auto-reply got reported to the owner as "Rahul Arora's last message".
         A reply-intent goal therefore reads the threads in code — tools cost ~0.3 s each, a model
         call costs seconds. */
      if (act.tool === 'connect_inbox' && out.ok === true && REPLY_INTENT_RE.test(goal) && !observations.some((o) => o.startsWith('[connect_thread]'))) {
        /* newest-first is NOT who matters: the owner asked about Rahul Arora and he ranked 4th by
           recency, so a top-3 read skipped the very thread the answer needed. Put the conversation
           the goal names first, then the ones actually waiting on a reply. */
        const flat = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
        const gFlat = flat(goal), gDigits = String(goal || '').replace(/\D/g, '');
        const rank = (c) => {
          let s = 0;
          const digits = String(c.from || '').replace(/\D/g, '');
          if (digits.length >= 8 && gDigits.includes(digits.slice(-8))) s += 1000;
          if (c.name_saved) { const ws = flat(c.from).split(' ').filter((w) => w.length > 2); if (ws.some((w) => gFlat.includes(w))) s += 500; }
          s += 60 + Math.min(Number(c.unread) || 0, 40);
          return s;
        };
        const picks = (Array.isArray(out.latest) ? out.latest : []).filter((c) => c && c.id)
          .slice().sort((a, b) => rank(b) - rank(a)).slice(0, 4);
        for (const c of picks) {
          let th = null;
          try { th = await tools.connect_thread.run({ conversation_id: c.id, account_id: c.account_id || '', limit: 15 }); }
          catch (e) { th = { ok: false, error: String(e && e.message || e).slice(0, 200) }; }
          const ttext = JSON.stringify(th).slice(0, 2600);
          observations.push('[connect_thread] ' + ttext);
          await addStep(q, qq, runId, seq++, 'tool', (th && th.ok === false ? '⚠ ' : '✓ ') + 'connect_thread · ' + clamp(c.from || c.id, 40), ttext, 'connect_thread', th && th.ok === false ? 'warn' : 'ok');
        }
        if (picks.length) await heartbeat(seq);
      }

      /* connect pause: the run waits for the owner's browser tap, then auto-resumes */
      if (out && out.needs_connect && out.connect_key) {
        const curl = out.authUrl || out.url || '';
        await addStep(q, qq, runId, seq++, 'note', 'One tap needed — connect to continue', curl, act.tool, 'ok', { kind: 'connect', connect_key: out.connect_key, url: curl, platform: String(out.connect_key).split(':')[1] || '' });
        try {
          await q(`update siddhi_runs set status='waiting_connect', meta=(coalesce(meta,'{}'::jsonb) - 'approval') || '${qq(JSON.stringify({ connect_key: out.connect_key }))}'::jsonb, lease_expires_at=now()+interval '7 days', checkpoint_seq=${seq} where run_id='${runId}'`);
        } catch {}
        publish(runId, { type: 'run', status: 'waiting_connect', connect_key: out.connect_key, url: curl });
        return;
      }

      // Cognitive ingestion: persist tool result as a structured finding or a failed attempt
      const stateSave = (await loadCognitiveState(q, runId)) || cognitive || emptyCognitiveState(goal);
      if (out && out.ok === false) {
        stateSave.failedAttempts = (stateSave.failedAttempts || []).concat([{ step: step.step, tool: act.tool, args: act.args, reason: (out.error || text).slice(0, 400), at: nowIso() }]).slice(-8);
      } else {
        const finding = { step: i + 1, tool: act.tool, source: act.tool, claim: text.slice(0, 700), confidence: 'medium', observedAt: nowIso() };
        if (act.tool === 'composio_tools' && out && out.ok === true) finding.actions = out.tools;
        stateSave.findings = (stateSave.findings || []).concat([finding]).slice(-10);
        stateSave.completed = (stateSave.completed || []).concat([{ step: i + 1, title: clamp(step.step, 200), tool: act.tool, status: 'completed' }]);
        if (stateSave.dag && Array.isArray(stateSave.dag)) {
          /* match by step text, not index — resumed runs iterate a shorter remaining plan */
          let marked = false;
          stateSave.dag = stateSave.dag.map((d) => {
            if (!marked && d.status !== 'completed' && String(d.step || '') === String(step.step || '')) { marked = true; return Object.assign({}, d, { status: 'completed' }); }
            return d;
          });
        }
      }
      stateSave.revision = (stateSave.revision || 1) + 1;
      await saveCognitiveState(q, runId, stateSave, persona, conversation_id);
    } else if (act.tool) {
      await addStep(q, qq, runId, seq++, 'tool', '⚠ unknown tool: ' + clamp(act.tool, 60), 'available: ' + Object.keys(tools).join(', '), act.tool, 'warn');
    }
    if (act.final && String(act.final).trim()) { finalText = String(act.final).trim(); break; }
    if (act.done && !finalText) { finalText = act.say || ''; break; }
  }

  // 3) Final synthesis (always produce an owner-facing answer)
  if (!finalText) {
    try {
      const fin = await llm.chat([
        { role: 'system', content: `You are ${PERSONA_FALLBACK[persona] || persona}. Report results to the owner in 2-6 short lines. No markdown headers. Be concrete, mention what is done and what needs a tap. If the goal asked for WORK, end in the real artifact a tool produced (a staged #id, a written record, a drafted reply) or the exact blocker and the tap it needs. If the goal asked to CHECK or READ, the live numbers themselves are the deliverable — never invent a staged item, file or record to look busy, and never say something is staged, queued or sitting in Approvals unless a tool in this run returned the id. In a message transcript ME = the owner's own outbound message: never report an ME line as what the contact said. ${TAP_LAW}` },
        ...userMessages,
        { role: 'user', content: `Goal: ${goal}\nObservations:\n${critic.fence(observations.join('\n').slice(0, 6000)) || '(no tool evidence)'}\n\nAnswer now.` }
      ], { lane: sawSideEffect ? "reason" : "ctrl", max_tokens: 700, timeout: 30000 });
      tokens += (fin.usage && fin.usage.total_tokens) || 0;
      finalText = String(fin.content || '').trim();
      if (looksLikeToolCall(finalText)) {
        const again = await llm.chat([
          ...userMessages,
          { role: 'user', content: 'The tools have already run — do NOT answer with a tool call or JSON. Write the owner-facing answer now in 2-6 plain prose lines from this evidence:\n' + critic.fence(observations.join('\n').slice(0, 4000)) }
        ], { lane: 'ctrl', max_tokens: 500, timeout: 20000 }).catch(() => null);
        if (again) tokens += (again.usage && again.usage.total_tokens) || 0;
        const prose = String((again && again.content) || '').trim();
        finalText = prose && !looksLikeToolCall(prose) ? prose : '';
      }
    } catch (e) { finalText = ''; }
    if (!finalText) finalText = 'Run finished with measured readings, but the answer would not come out as prose. Last live evidence: ' + observations.slice(-2).join(' | ').slice(0, 500);
  }

  // L6: Verification — every claim in the final answer must trace to a tool finding.
  // Deterministic (critic.verifyClaims): zero tokens, zero model latency, and it can no longer
  // disagree with the critic gate below because both read the same evidence with the same rule.
  let verified = false, verificationNotes = '';
  const stateNow = (await loadCognitiveState(q, runId)) || cognitive || null;
  try {
    const findingsList = (stateNow && stateNow.findings) ? stateNow.findings.slice(-5).map((f, i) => (i + 1) + '. ' + (f.source ? f.source + ' → ' : '') + clamp(f.claim || '', 350)).join('\n') : '(none)';
    const evidenceText = observations.join('\n') + '\n' + findingsList;
    const v = critic.verifyClaims(finalText, critic.fence(evidenceText.slice(0, 8000)));
    verified = !!v.verified;
    verificationNotes = JSON.stringify(v).slice(0, 2000);
    await addStep(q, qq, runId, seq++, 'verify', verified ? 'Verified — every claim traced to tool findings' : 'Unverified — some claims have no tool evidence', verificationNotes, '', verified ? 'ok' : 'warn');
  } catch (e) { verificationNotes = 'verification error: ' + String(e.message).slice(0, 250); await addStep(q, qq, runId, seq++, 'verify', 'Verification failed', verificationNotes, '', 'error'); }

  // Deterministic critic gate — zero tokens. Tap Law + URL grounding enforced in code,
  // never trusted to a prompt a free-tier model might read compressed.
  try {
    const evidence = observations.join('\n') + '\n' + (((stateNow && stateNow.findings) || []).map((f) => f.claim || '').join('\n'));
    const crit = critic.checkFinal(finalText, evidence, { executedStaged: false });
    if (!crit.ok) {
      finalText = crit.cleaned;
      await addStep(q, qq, runId, seq++, 'critic', 'Critic gate: ' + crit.flags.map((f) => f.code).join(', '), JSON.stringify(crit.flags).slice(0, 1500), '', 'warn');
    } else {
      await addStep(q, qq, runId, seq++, 'critic', 'Critic gate passed · ' + crit.urls_checked + ' URL(s) grounded in tool evidence', '', '', 'ok');
    }
  } catch (e) { console.log('critic warn:', String(e.message).slice(0, 140)); }

  // Final cognitive checkpoint — write verified flag into state and persist revision
  try {
    const stateDone = (await loadCognitiveState(q, runId)) || cognitive || emptyCognitiveState(goal);
    stateDone.completed = (stateDone.completed || []).concat([{ step: (stateDone.completed || []).length + 1, title: 'synthesis + verification', tool: null, status: verified ? 'verified' : 'unverified' }]);
    stateDone.revision = (stateDone.revision || 1) + 1;
    await saveCognitiveState(q, runId, stateDone, persona, conversation_id);
  } catch {}

  const stepsCount = seq;
  /* lease ownership guard: if the reaper already interrupted/resumed this run, a zombie
     loop must never overwrite the newer state */
  let owns = false;
  try { owns = one(await q(`select status from siddhi_runs where run_id='${runId}'`)) === 'running'; } catch {}
  if (!owns) { publish(runId, { type: 'run', status: 'superseded' }); return; }
  await q(`update siddhi_runs set status='done', result='${qq(clamp(finalText, 8000))}', steps_count=${stepsCount}, tokens=${tokens}, model='${qq(model)}', finished_at=now(), lease_expires_at=null where run_id='${runId}' and status='running'`);
  await addStep(q, qq, runId, seq++, 'final', 'Answer ready', clamp(finalText, 6000), '', 'ok');

  // Persist conversation so context never depends on which model answered
  try {
    if (lane === 'chat' || lane === 'teach') {
      await q(`insert into siddhi_messages (conversation_id, persona, role, content) values
        ('${qq(conversation_id)}','${qq(persona)}','user','${qq(clamp(goal, 4000))}'),
        ('${qq(conversation_id)}','${qq(persona)}','assistant','${qq(clamp(finalText, 8000))}')`);
    }
  } catch {}

  // Tell-first report
  try {
    await q(`insert into siddhi_reports (run_id, persona, kind, severity, title, body)
      values ('${runId}','${qq(persona)}','${qq(lane)}','info','${qq(clamp(goal.slice(0, 120), 160))}','${qq(clamp(finalText, 4000))}')`);
  } catch {}
  publish(runId, { type: 'run', status: 'done', result: finalText, steps: stepsCount, tokens, model });
  publish(runId, { type: 'final', text: finalText, seq: seq - 1 });
}

/* ───────────────────────── crash recovery (lease-backed) ─────────────────────────
   Every running run holds a 120s lease heartbeated at each step. On restart or
   watchdog sweep, orphans resume FROM their durable checkpoint (cognitive DAG),
   never from zero. After 3 attempts a run is buried with a tell-first report. */
const ACTIVE = new Map();

async function resumeOrphans(ctx, filter) {
  const { q, qq } = ctx;
  const dead = await q(`select json_build_object('runId',run_id,'goal',goal,'persona',coalesce(persona,'kalki'),
    'lane',coalesce(lane,'agent'),'conversation_id',coalesce(conversation_id,'rescat'),'approval',coalesce(meta->>'approval','ask'),'attempts',coalesce(attempts,0))::text
    from siddhi_runs where ${filter} order by id limit 12`);
  const items = rows(dead);
  if (!items.length) return { seen: 0, resumed: 0, buried: 0 };
  let resumed = 0, buried = 0;
  for (const line of items) {
    const { runId, goal, persona, lane, conversation_id: cid, approval, attempts } = JSON.parse(line);
    const n = Number(attempts) || 0;
    if (!runId || ACTIVE.has(runId) || WAITING.some(job => job.runId === runId)) continue;
    if (n >= 3) {
      await q(`update siddhi_runs set status='failed', failure_code='max_attempts', error='stopped after 3 attempts — needs a human look', finished_at=now() where run_id='${qq(runId)}' and status <> 'failed'`).catch(() => {});
      await q(`insert into siddhi_reports (run_id, persona, kind, severity, title, body) values ('${qq(runId)}','${qq(persona)}','run','warn','Run stopped after 3 attempts','${qq(clamp(goal, 300) + ' — open the run card for the last error, then retry manually.')}')`).catch(() => {});
      publish(runId, { type: 'run', status: 'failed', failure_code: 'max_attempts' });
      buried++;
      continue;
    }
    const job = { runId, goal, persona, lane, conversation_id: cid || ('rescat_' + Date.now()), approval: autonomy.normaliseApproval(approval), resume: n > 0, attempt: n + 1 };
    await q(`update siddhi_runs set status='queued', lease_expires_at=now() where run_id='${qq(runId)}'`).catch(() => {});
    const queued = queueJob(ctx, job);
    if (!queued.queued_reason) resumed++;
  }
  return { seen: items.length, resumed, buried };
}

async function recoverAtBoot(ctx) {
  try {
    const r = await resumeOrphans(ctx, `status in ('running','queued') and (lease_expires_at is null or lease_expires_at < now())`);
    if (r.seen) console.log('agent: lease reaper — ' + r.seen + ' orphan(s), ' + r.resumed + ' resumed from checkpoint, ' + r.buried + ' buried after 3 attempts');
  } catch (e) { console.log('recovery warn:', String(e && e.message).slice(0, 140)); }
}

async function sweepHungRuns(ctx) {
  const { q } = ctx;
  const cutoff = Date.now() - 6 * 60 * 1000;
  for (const [id, ts] of ACTIVE) {
    if (ts >= cutoff) continue;
    try {
      /* still heartbeating = legitimately long work (delegation) — leave it alone */
      const expired = one(await q(`select coalesce(lease_expires_at < now(), true)::text from siddhi_runs where run_id='${id}'`));
      if (expired !== 't' && expired !== 'true') continue;
      await q(`update siddhi_runs set status='interrupted', failure_code='hung_lease', error='watchdog: lease expired after 6 minutes', finished_at=now() where run_id='${id}' and status='running'`);
      publish(id, { type: 'run', status: 'interrupted', reason: 'watchdog-lease' });
      ACTIVE.delete(id);
    } catch {}
  }
  try { await resumeOrphans(ctx, `status='interrupted' and failure_code='hung_lease'`); } catch {}
}

/* connect auto-resume: runs paused on an OAuth tap continue the moment the
   browser flow lands — no second command from the owner needed. */
async function resumeConnected(ctx) {
  const { q, qq } = ctx;
  const waiting = await q(`select json_build_object('runId',run_id,'goal',goal,'persona',coalesce(persona,'kalki'),
    'conversation_id',coalesce(conversation_id,''),'key',coalesce(meta->>'connect_key',''),'approval',coalesce(meta->>'approval','ask'),'attempts',coalesce(attempts,0))::text
    from siddhi_runs where status='waiting_connect' order by id limit 6`);
  for (const line of rows(waiting)) {
    const { runId, goal, persona, conversation_id: cid, key, approval, attempts } = JSON.parse(line);
    if (!runId || !key || ACTIVE.has(runId) || WAITING.some(job => job.runId === runId)) continue;
    let live = false;
    try { const v = await require('./connect').verify(q, key); live = !!(v && v.ok && v.stage === 'live'); } catch {}
    if (!live) continue;
    await q(`update siddhi_runs set status='queued', lease_expires_at=now() where run_id='${qq(runId)}' and status='waiting_connect'`).catch(() => {});
    try { const ms = await q(`select coalesce(max(seq),-1)+1 from siddhi_run_steps where run_id='${qq(runId)}'`); await addStep(q, qq, runId, Number(one(ms)) || 0, 'note', 'Connected ✓ — resuming your work automatically', key, '', 'ok'); } catch {}
    launch(ctx, { runId, goal, persona, lane: 'agent', conversation_id: cid, approval: autonomy.normaliseApproval(approval), resume: true, attempt: (Number(attempts) || 0) + 1 });
  }
}

/* ───────────────────────── scheduler ───────────────────────── */
async function seedSchedules(q, qq) {
  const defaults = [
    { name: 'morning-brief', persona: 'kalki', every: 720, prompt: 'Morning brief: check fleet health, open assignments, CRM movement and unacked reports. Post a tell-first summary with the top 3 priorities for today.' },
    { name: 'fleet-watch', persona: 'kalki', every: 60, prompt: 'Fleet watch: verify every container and the public gateway. If anything is down or degraded, report it with severity and the exact fix, and stage the recovery for owner tap.' },
    { name: 'lead-pulse', persona: 'kalki', every: 360, prompt: 'Lead pulse: review the last 24h of leads and CRM. Draft follow-ups (never send) and report what is warm, what stalled, and the next best action.' },
    { name: 'reputation-guard', persona: 'kalki', every: 480, prompt: 'Reputation guard: scan for new reviews and rating changes. Draft Hinglish replies and report anything at risk. Never post without a tap.' }
  ];
  for (const d of defaults) {
    try {
      await q(`insert into siddhi_schedules (name, persona, prompt, every_minutes, enabled, next_run_at)
        values ('${qq(d.name)}','${qq(d.persona)}','${qq(d.prompt)}',${d.every},false,now() + interval '${d.every} minutes')
        on conflict (name) do nothing`);
    } catch {}
  }
}

/* post an agent run's result into SIDDHI HQ as the persona employee (detached poller) */
async function postRunToHqGroup(q, runId, persona) {
  try {
    const hq = await q(`select id from siddhi_groups where name='SIDDHI HQ' and not archived order by id limit 1`);
    const hqId = Number(String(hq || '').trim().split('\n').pop()) || 0;
    if (!hqId) return;
    let tries = 0;
    while (tries++ < 55) {
      const r = await q(`select status||chr(30)||coalesce(result,'') from siddhi_runs where run_id='${runId}'`);
      if (r) {
        const parts = String(r).split('\x1e');
        const status = parts[0]; const result = parts[1] || '';
        if (status === 'done' || status === 'failed') {
          if (status === 'done' && result) {
            await q(`insert into siddhi_group_messages (group_id, sender_slug, content, meta) values (${hqId}, '${persona.replace(/'/g, "''")}', '${result.replace(/'/g, "''").slice(0, 900) }', '{}'::jsonb)`).catch(() => {});
          }
          return;
        }
      }
      await new Promise((res) => setTimeout(res, 1000));
    }
  } catch (e) { console.log('hq digest warn:', String(e.message).slice(0, 140)); }
}

/* ───────────────────────── durable memory ─────────────────────────
   What the agents know about the owner and the business between conversations. Structured rows,
   recalled by keyword overlap + confidence + recency: no embeddings, no graph — RAG stays deleted
   by owner order. An agent that "remembers" is reading these rows live and says so. */
const MEMORY_KINDS = new Set(['fact', 'preference', 'instruction', 'decision', 'episode', 'lead']);

async function memorySave(ctx, item) {
  const { q, qq, clean } = ctx;
  const persona = clean(String(item.persona || 'kalki'), 60);
  const kind = MEMORY_KINDS.has(String(item.kind)) ? String(item.kind) : 'fact';
  const key = clean(String(item.key || ''), 80).toLowerCase();
  const body = clamp(String(item.body || ''), 4000);
  if (!key || !body) return { error: 'key + body required' };
  const confidence = Math.max(1, Math.min(5, Number(item.confidence) || 3));
  const source = clean(String(item.source || 'agent'), 40);
  const tags = clamp(String(item.tags || ''), 200).toLowerCase();
  const r = await q(`insert into siddhi_memory_items (persona, kind, key, body, source, confidence, tags)
    values ('${qq(persona)}','${qq(kind)}','${qq(key)}','${qq(body)}','${qq(source)}',${confidence},'${qq(tags)}')
    on conflict (persona, key) do update set kind=excluded.kind, body=excluded.body, source=excluded.source,
      confidence=greatest(siddhi_memory_items.confidence, excluded.confidence),
      tags=excluded.tags, superseded_at=null, updated_at=now()
    returning id`);
  return { ok: true, id: Number(one(r)) || null, key, kind, confidence };
}

async function memoryRecall(ctx, persona, query, limit) {
  const { q, qq } = ctx;
  const tokens = String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2).slice(0, 12);
  const score = tokens.length
    ? '(' + tokens.map((t) => "(case when lower(key||' '||body||' '||tags) like '%" + qq(t) + "%' then 10 else 0 end)").join(' + ') + ') + confidence'
    : 'confidence';
  const r = await q(`select id||chr(30)||kind||chr(30)||key||chr(30)||translate(left(body,600),chr(10)||chr(13),'  ')||chr(30)||coalesce(tags,'')||chr(30)||confidence::text||chr(30)||coalesce(floor(extract(epoch from updated_at))::text,'')
    from siddhi_memory_items
    where persona='${qq(persona)}' and superseded_at is null
    order by (${score}) desc, updated_at desc
    limit ${Math.max(1, Math.min(40, Number(limit) || 10))}`);
  return rows(r).map((line) => {
    const p = line.split('\x1e');
    return { id: Number(p[0]) || 0, kind: p[1], key: p[2], body: p[3], tags: p[4], confidence: Number(p[5]) || 3, at: Number(p[6]) || 0 };
  });
}

async function memoryForget(ctx, persona, key) {
  const { q, qq, clean } = ctx;
  const k = clean(String(key || ''), 80).toLowerCase();
  if (!k) return { error: 'key required' };
  const r = await q(`update siddhi_memory_items set superseded_at=now(), updated_at=now()
    where persona='${qq(persona)}' and lower(key)='${qq(k)}' and superseded_at is null returning id`);
  const n = rows(r).length;
  return n ? { ok: true, forgotten: n, key: k } : { ok: false, error: 'nothing stored under that key', key: k };
}

/* One schedule writer for the HTTP endpoint and the agent tool, so the IST daily maths and the
   upsert can never drift apart between what the owner saves in the UI and what SIDDHI schedules. */
async function scheduleSave(ctx, params) {
  const { q, qq, clean } = ctx;
  const name = String(params.name || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+/, '').slice(0, 60);
  const prompt = clamp(String(params.prompt || ''), 2000);
  const persona = clean(String(params.persona || 'kalki'), 60);
  const dailyAt = String(params.daily_at || '').trim();
  if (!name || !prompt) return { error: 'name + prompt required' };
  const every = Math.max(5, Number(params.every_minutes) || 60);
  let effectiveEvery = every;
  let nextRun = Date.now() + effectiveEvery * 60 * 1000;
  if (/^([01]?\d|2[0-3]):[0-5]\d$/.test(dailyAt)) {
    const [hh, mm] = dailyAt.split(':').map(Number);
    const IST = 330; /* minutes east of UTC, no DST */
    const istNow = new Date(Date.now() + IST * 60000);
    let target = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), hh, mm - IST);
    if (target <= Date.now()) target += 24 * 3600 * 1000;
    nextRun = target;
    effectiveEvery = 1440;
  }
  /* a freshly saved interval schedule fires one full interval from now, never mid-command */
  const nextIso = new Date(nextRun).toISOString();
  await q(`insert into siddhi_schedules (name, persona, prompt, every_minutes, enabled, next_run_at)
    values ('${qq(name)}','${qq(persona)}','${qq(prompt)}',${effectiveEvery},true,'${nextIso}'::timestamptz)
    on conflict (name) do update set persona=excluded.persona, prompt=excluded.prompt, every_minutes=excluded.every_minutes, enabled=true, next_run_at=excluded.next_run_at`);
  return { ok: true, name, persona, prompt, every_minutes: effectiveEvery, daily_at: dailyAt || null, next_run_at: nextIso };
}

async function schedulerTick(ctx) {
  const { q, qq } = ctx;
  try { await sweepHungRuns(ctx); } catch {}
  try { drainWaiting(ctx); } catch {}
  try { await resumeConnected(ctx); } catch {}
  try {
    const due = await q(`select id||chr(30)||name||chr(30)||persona||chr(30)||prompt||chr(30)||every_minutes from siddhi_schedules where enabled and next_run_at <= now() order by next_run_at limit 3`);
    for (const line of rows(due)) {
      const [id, name, persona, prompt, every] = line.split('\x1e');
      await q(`update siddhi_schedules set last_run_at=now(), next_run_at=now() + interval '${Number(every) || 60} minutes', last_status='running' where id=${Number(id)}`);
      try {
        const r = await startRun(ctx, { goal: prompt, persona, lane: 'schedule', conversation_id: 'sched_' + name });
        await q(`update siddhi_schedules set last_status='queued:' || '${r.run_id}' where id=${Number(id)}`);
        try { setImmediate(() => { postRunToHqGroup(q, r.run_id, persona).catch(() => {}); }); } catch {}
      } catch (e) {
        await q(`update siddhi_schedules set last_status='failed' where id=${Number(id)}`).catch(() => {});
      }
    }
  } catch (e) { /* table not ready yet */ }
}

/* ───────────────────────── HTTP surface ───────────────────────── */
function createAgent(ctx) {
  const { q, qq, json, clean } = ctx;
  const g = {};
  /* ONE execution route: policy-driven auto-runs go through the very same executeStaged()
     the owner's tap uses (defined below, hoisted within this closure), so the critic gate,
     the DAILY_EXECUTE_CAP and the staged->executing->executed transition are never bypassed. */
  autoExecuteRef = (id, opts) => executeStaged(id, opts);

  async function ensure() { await ensureSchema(q); }
  let workflowSchemaPromise;
  function ensureCached() {
    if (!workflowSchemaPromise) {
      workflowSchemaPromise = ensureSchema(q, true).catch(error => { workflowSchemaPromise = null; throw error; });
    }
    return workflowSchemaPromise;
  }
  // Internal dispatch only: never accept an HTTP-supplied run UUID here.
  g.prepareWorkflow = ensureCached;
  g.enqueuePrepared = job => queueJob(ctx, job);

  /* --- GET --- */
  g.handleGet = async function (u, url, req, res) {
    const qs = new URLSearchParams(url.split('?')[1] || '');

    if (u === '/api/agent/stream' || u === '/api/agent/live') {
      const runId = clean(qs.get('run_id') || '', 60);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
        'Access-Control-Allow-Origin': '*'
      });
      const send = (obj) => { try { res.write('data: ' + JSON.stringify(obj) + '\n\n'); } catch {} };
      send({ type: 'hello', run_id: runId || null, ts: nowIso() });
      if (runId) {
        try {
          const st = await q(`select seq||chr(30)||kind||chr(30)||translate(coalesce(title,''),chr(10)||chr(13),'  ')||chr(30)||translate(coalesce(detail,''),chr(10)||chr(13),'  ')||chr(30)||coalesce(tool,'')||chr(30)||coalesce(status,'')||chr(30)||coalesce(widget::text,'') from siddhi_run_steps where run_id='${qq(runId)}' order by seq`);
          for (const l of rows(st)) {
            const p = l.split('\x1e');
            const _sq = Number(p[0]); if (!Number.isFinite(_sq)) continue;
            if (!p[1] && /^ok$/i.test(String(p[2] || '').trim())) continue;
            let w = null; try { w = p[6] ? JSON.parse(p[6]) : null; } catch {}
            send({ type: 'step', seq: _sq, kind: p[1], title: p[2], detail: p[3], tool: p[4], status: p[5], widget: w, replay: true });
          }
          const run = await q(`select status||chr(30)||coalesce(result,'') from siddhi_runs where run_id='${qq(runId)}'`);
          if (run) { const p = String(run).split('\x1e'); send({ type: 'run', status: p[0], result: p[1] || '' }); }
        } catch {}
      }
      const key = runId ? 'run:' + runId : 'all';
      const onEv = (ev) => send(ev);
      bus.on(key, onEv);
      const hb = setInterval(() => { try { res.write(': ping ' + Date.now() + '\n\n'); } catch {} }, 8000);
      req.on('close', () => { clearInterval(hb); bus.off(key, onEv); });
      return true;
    }

    if (u === '/api/agent/history') {
      const conversationId = clean(qs.get('conversation_id') || '', 120);
      if (!conversationId) return json(res, 400, { error: 'conversation_id required' });
      const r = await q(`select json_build_object('role',role,'content',content,'at',created_at)::text from siddhi_messages where conversation_id='${qq(conversationId)}' order by id desc limit 40`);
      return json(res, 200, { messages: rows(r).reverse().map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean) });
    }

    if (u === '/api/agent/runs') {
      const limit = Math.min(Number(qs.get('limit')) || 30, 100);
      const r = await q(`select run_id||' | '||coalesce(persona,'')||' | '||status||' | '||coalesce(lane,'')||' | '||translate(left(goal,120),chr(10)||chr(13),'  ')||' | '||coalesce(steps_count,0)||' | '||coalesce(to_char(created_at,'HH24:MI:SS'),'')||' | '||coalesce(failure_code,'')||' | '||coalesce(attempts,0)||' | '||coalesce(floor(extract(epoch from created_at))::text,'') from siddhi_runs order by id desc limit ${limit}`);
      return json(res, 200, { runs: rows(r).map((l) => { const p = l.split(' | '); return { run_id: p[0], persona: p[1], status: p[2], lane: p[3], goal: p[4], steps: Number(p[5]) || 0, at: p[6], failure_code: p[7] || '', attempts: Number(p[8]) || 0, created_at: p[9] ? new Date(Number(p[9]) * 1000).toISOString() : null }; }) });
    }

    if (u === '/api/agent/run') {
      const runId = clean(qs.get('run_id') || '', 60);
      if (!runId) return json(res, 400, { error: 'run_id required' });
      const run = await q(`select run_id||chr(30)||coalesce(persona,'')||chr(30)||status||chr(30)||goal||chr(30)||coalesce(result,'')||chr(30)||coalesce(error,'')||chr(30)||coalesce(model,'')||chr(30)||coalesce(failure_code,'') from siddhi_runs where run_id='${qq(runId)}'`);
      if (!run) return json(res, 404, { error: 'not found' });
      const p = String(run).split('\x1e');
      const st = await q(`select seq||chr(30)||kind||chr(30)||translate(coalesce(title,''),chr(10)||chr(13),'  ')||chr(30)||translate(coalesce(detail,''),chr(10)||chr(13),'  ')||chr(30)||coalesce(tool,'')||chr(30)||coalesce(status,'')||chr(30)||coalesce(widget::text,'') from siddhi_run_steps where run_id='${qq(runId)}' order by seq`);
      return json(res, 200, {
        run: { run_id: p[0], persona: p[1], status: p[2], goal: p[3], result: p[4], error: p[5], model: p[6], failure_code: p[7] || '' },
        steps: rows(st).map((l) => { const x = l.split('\x1e'); let w = null; try { w = x[6] ? JSON.parse(x[6]) : null; } catch {} return { seq: Number(x[0]), kind: x[1], title: x[2], detail: x[3], tool: x[4], status: x[5], widget: w }; }).filter((st) => Number.isFinite(st.seq) && (st.kind || !/^ok$/i.test(String(st.title || '').trim())))
      });
    }

    if (u === '/api/staged/list') {
      const st = clean(qs.get('status') || 'staged', 20) || 'staged';
      const r = await q(`select id||chr(30)||method||chr(30)||path||chr(30)||coalesce(action,'')||chr(30)||translate(coalesce(note,''),chr(10)||chr(13),'  ')||chr(30)||translate(left(coalesce(body::text,'{}'),240),chr(10)||chr(13),'  ')||chr(30)||coalesce(status,'')||chr(30)||coalesce(to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'')||chr(30)||translate(coalesce(body::text,'{}'),chr(10)||chr(13),'  ')||chr(30)||coalesce(persona,'') from siddhi_staged_ops where ${st === 'staged' ? "status in ('staged','executing')" : "status='" + qq(st) + "'"} order by id desc limit 40`);
      return json(res, 200, { ops: rows(r).map((l) => { const p = l.split('\x1e'); let body = null; try { body = JSON.parse(p[8] || '{}'); } catch {} return { id: Number(p[0]), method: p[1], path: p[2], action: p[3], note: p[4], preview: p[5], status: p[6], at: p[7], body, persona: p[9] || '', hash: require('./workspace.cjs').operationHash(p[1], p[2], body, p[3]) }; }) });
    }

    if (u === '/api/governor') return json(res, 200, Object.assign(governor.state(), { active_runs: ACTIVE.size, waiting_runs: WAITING.length }));

    if (u === '/api/agent/tools') return json(res, 200, { tools: toolCatalog(buildTools(ctx)) });

    if (u === '/api/reports') {
      const only = qs.get('unacked') === '1';
      const r = await q(`select id||chr(30)||coalesce(persona,'')||chr(30)||kind||chr(30)||severity||chr(30)||title||chr(30)||coalesce(body,'')||chr(30)||acked::text||chr(30)||coalesce(to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'')||chr(30)||coalesce(widget::text,'') from siddhi_reports ${only ? 'where not acked' : ''} order by id desc limit 40`);
      return json(res, 200, { reports: rows(r).map((l) => { const p = l.split('\x1e'); let w = null; try { w = p[8] ? JSON.parse(p[8]) : null; } catch {} return { id: Number(p[0]), persona: p[1], kind: p[2], severity: p[3], title: p[4], body: p[5], acked: p[6] === 't' || p[6] === 'true', at: p[7], widget: w }; }) });
    }

    if (u === '/api/schedules') {
      /* epoch seconds, not a to_char string: the container renders timestamptz in UTC and the app
         must show "next fire" in the owner's own timezone, so the instant travels unlabelled. */
      const r = await q(`select id||chr(30)||name||chr(30)||coalesce(persona,'')||chr(30)||every_minutes||chr(30)||enabled::text||chr(30)||coalesce(to_char(last_run_at,'DD HH24:MI'),'never')||chr(30)||coalesce(last_status,'')||chr(30)||left(prompt,160)||chr(30)||coalesce(floor(extract(epoch from next_run_at))::text,'') from siddhi_schedules order by id`);
      return json(res, 200, { schedules: rows(r).map((l) => { const p = l.split('\x1e'); return { id: Number(p[0]), name: p[1], persona: p[2], every_minutes: Number(p[3]), enabled: p[4] === 't' || p[4] === 'true', last_run: p[5], last_status: p[6], prompt: p[7], next_run_at: p[8] ? new Date(Number(p[8]) * 1000).toISOString() : null }; }) });
    }
    if (u === '/api/brain/trace') {
      /* polled by the chat while a reply is still in flight — the broker cannot stream, so the
         agent's thinking is read back in order instead. Read-only, two-hour retention. */
      const tid = String(qs.get('trace_id') || '');
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(tid)) return json(res, 400, { error: 'trace_id required' });
      const r = await q(`select seq||chr(30)||kind||chr(30)||coalesce(title,'')||chr(30)||coalesce(detail,'')||chr(30)||coalesce(tool,'')||chr(30)||coalesce(status,'')||chr(30)||coalesce(floor(extract(epoch from created_at))::text,'') from siddhi_chat_trace where trace_id='${qq(tid)}' order by seq`);
      return json(res, 200, { ok: true, trace_id: tid, steps: rows(r).map((l) => { const p = l.split('\x1e'); return { seq: Number(p[0]) || 0, kind: p[1], title: p[2], detail: p[3], tool: p[4], status: p[5], at: p[6] ? new Date(Number(p[6]) * 1000).toISOString() : null }; }) });
    }
    return false;
  };

  /* --- POST --- */
  g.handlePost = async function (u, params, req, res) {
    /* the brain: LLM + live tools. No internal memory store — RAG was removed by owner order. */
    if (u === '/api/brain/chat' || u === '/api/brain/stream') {
      const message = clamp(String(params.message || '').trim(), 6000);
      const persona = clean(params.persona || 'kalki', 60) || 'kalki';
      const conversation_id = clamp(params.conversation_id || ('conv_' + persona), 120);
      const lane = String(params.lane || 'chat');
      if (!message) return json(res, 400, { error: 'message required' });

      // persistent context (voice lane: shorter window — faster prefill, calmer prompt)
      const isVoice = lane === 'voice';
      let history = [];
      try {
        const h = await q(`select role||chr(30)||content from siddhi_messages where conversation_id='${qq(conversation_id)}' order by id desc limit ${isVoice ? 6 : 14}`);
        history = rows(h).reverse().map((l) => { const p = l.split('\x1e'); return { role: p[0] === 'assistant' ? 'assistant' : 'user', content: clamp(p.slice(1).join('\x1e'), 2000) }; });
      } catch {}

      let hits = [];
      const ctxText = await loadContext(ctx, persona, message);
      const voiceSys = `You are ${PERSONA_FALLBACK[persona] || persona}, the voice of SIDDHI — KALKI INTELLIGENCE's sovereign AI-employee OS (Indore, owner Nikhil Singh).
${TAP_LAW}
You are on a LIVE CALL. You are a sharp operator, not a chatbot: lead with the direct answer, one concrete detail or the next move, then stop. Never narrate ("Sure!", "Absolutely!", "Great question"). No markdown, no lists. If you don't know, say "I don't have that on file." When the owner asks for real work, say you are starting it now.
${ctxText ? 'CONTEXT:\n' + clamp(ctxText, 1200) + '\n' : ''}`;
      const sys = isVoice ? voiceSys : `You are ${PERSONA_FALLBACK[persona] || persona}.
SIDDHI = KALKI INTELLIGENCE's sovereign AI-employee OS (Indore, owner Nikhil Singh), running as one container group on a single private VPS. You do NOT memorise the fleet: never state a container count, service name or resource number unless fleet_pulse returned it in this run.
${TAP_LAW}
${ctxText}

HARD RULE — API answers: there is no internal knowledge base anymore. For any SIDDHI CONNECT / Google / channel question, use the live tools (siddhi_connect_request, zernio_accounts, connect_inbox for any messaging channel, composio_accounts, web_search) and cite exactly what they return, always in SIDDHI CONNECT language — never name the vendor behind a connector, quote an env-var name or read out a vendor hostname. If a live tool has not been called, say "I need to check that live" — never invent an endpoint, limit, or path.

Answer like a senior operator: concrete, short paragraphs, no filler. When work is needed, include a compact plan as "1) … 2) …" and state what needs the owner's tap. If the owner asks you to DO something that needs tools, say you are starting a run — the agent loop will execute it.`;

      if (u === '/api/brain/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        const send = (o) => { try { res.write('data: ' + JSON.stringify(o) + '\n\n'); } catch {} };
        send({ type: 'hello', persona, rag: hits.length });
        try {
          const out = await llm.streamChat([{ role: 'system', content: sys }, ...history, { role: 'user', content: message }], { max_tokens: isVoice ? 240 : 1600, timeout: isVoice ? 8000 : 60000, model: isVoice ? (process.env.OMNI_FAST_MODEL || 'auto/pro-fast') : undefined }, (d) => send({ type: 'delta', text: d }));
          try {
            await q(`insert into siddhi_messages (conversation_id, persona, role, content) values
              ('${qq(conversation_id)}','${qq(persona)}','user','${qq(message)}'),
              ('${qq(conversation_id)}','${qq(persona)}','assistant','${qq(clamp(out.content, 8000))}')`);
          } catch {}
          send({ type: 'done', text: out.content, model: out.model, provider: 'omniroute', rag: hits.length });
        } catch (e) {
          const fb = await ctx.brainChat(message, persona);
          send({ type: 'done', text: fb.reply, provider: fb.provider, rag: 0, error: String(e.message).slice(0, 200) });
        }
        return res.end();
      }

      /* The chat lane names live tools in its system prompt but bound none of them, so the model
         printed {"tool":"fleet_pulse","args":{}} as the answer and that JSON was stored as the
         assistant turn. Read-only tools are bound and executed here; only prose is returned. */
      const toolTrace = [];
      const liveReads = [];
      /* Media the agent queued during this answer, newest last. The browser renders each id as a
         live card that keeps updating after the reply, because the render outlives the response. */
      const mediaOut = [];
      /* Live thinking. Every move this loop makes is written under the caller's trace_id so the chat
         can show what the agent is doing WHILE the answer is still in flight: the transport to this
         box is a request/response broker, so server->browser streaming is not available and a short
         polled trace is. Rows die after two hours; nothing here is stored as agent memory.
         Declared outside the try so a failed lane can still report what it had already read. */
      const traceId = /^[A-Za-z0-9_-]{6,64}$/.test(String(params.trace_id || '')) ? String(params.trace_id) : null;
      let traceSeq = 0;
      const trace = (kind, title, detail, tool, status) => {
        if (!traceId) return;
        const seq = ++traceSeq;
        /* One row per step is the whole contract: the trace is read back by splitting the returned text
           on newlines, so a multi-line detail (a pretty-printed tool result, a fast-lane reply) would
           arrive at the browser as a dozen steps with no kind or title. */
        const flat = (v, n) => qq(clamp(String(v == null ? '' : v).replace(/[\r\n]+/g, ' · '), n));
        q(`insert into siddhi_chat_trace (trace_id,seq,kind,title,detail,tool,status) values ('${qq(traceId)}',${seq},'${kind}','${flat(title, 300)}','${flat(detail, 1500)}','${flat(tool || '', 60)}','${status || 'ok'}')`).catch(() => {});
      };
      try {
        if (traceId) q(`delete from siddhi_chat_trace where trace_id='${qq(traceId)}'`).catch(() => {});
        q(`delete from siddhi_chat_trace where created_at < now() - interval '2 hours'`).catch(() => {});
        trace('plan', 'Reading the ask', clamp(message, 300), '', 'ok');
        const parseToolArgs = (raw) => {
          try { const o = JSON.parse(String(raw || '{}')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
        };
        const textToolCall = (text) => {
          const m = String(text || '').match(/\{[\s\S]*\}/);
          if (!m) return [];
          let o = null;
          try { o = JSON.parse(m[0]); } catch { return []; }
          if (!o || typeof o.tool !== 'string') return [];
          const args = o.args && typeof o.args === 'object' && !Array.isArray(o.args) ? o.args : {};
          return [{ id: 'call_text_' + toolTrace.length + '_' + Math.random().toString(36).slice(2, 8), name: o.tool, args }];
        };
        const chatTools = buildTools(ctx, { persona, goal: message, approval: 'ask' });
        if (lane !== 'voice') {
          const fast = await fastLane(ctx, chatTools, message, trace);
          if (fast && fast.text) {
            trace('final', 'Answer ready from live reads', clamp(fast.text, 400), '', 'ok');
            try {
              await q(`insert into siddhi_messages (conversation_id, persona, role, content) values
                ('${qq(conversation_id)}','${qq(persona)}','user','${qq(message)}'),
                ('${qq(conversation_id)}','${qq(persona)}','assistant','${qq(clamp(fast.text, 8000))}')`);
            } catch {}
            return json(res, 200, { reply: fast.text, provider: 'siddhi-live', model: 'fast-lane:' + fast.intent, tools_used: fast.tools, fast_lane: true, trace_id: traceId, rag_hits: hits.length, conversation_id, run_id: null, media: fast.media || [] });
          }
        }
        const chatSpecs = [];
        for (const tName of Object.keys(chatTools)) {
          if (!CHAT_AUTO.has(tName)) continue;
          const tProps = {};
          const tRequired = [];
          const tArgs = chatTools[tName].args || {};
          for (const aName of Object.keys(tArgs)) {
            const doc = String(tArgs[aName]);
            const type = /number|integer|int\b|count/i.test(doc) ? 'number' : /^bool/i.test(doc) ? 'boolean' : 'string';
            tProps[aName] = { type, description: doc };
            if (!/optional/i.test(doc)) tRequired.push(aName);
          }
          chatSpecs.push({ type: 'function', function: { name: tName, description: String(chatTools[tName].desc || tName).slice(0, 700), parameters: { type: 'object', properties: tProps, required: tRequired, additionalProperties: false } } });
        }
        const chatSys = sys + '\n\nLIVE TOOL CONTRACT: the tools bound to this request are the only source for any fleet, channel, inbox, CRM or connector figure — call what you need and then answer as plain operator prose. Never write a tool call as text: no JSON object, no {"tool":...}, no code fence. Anything that sends, posts, publishes, spends or changes anything outside this box is not bound here; for that say you are starting a run that needs the owner tap. Internal work IS yours to do in this lane, right now: memory_save / memory_recall / memory_forget keep context forever, schedule_create / schedule_list / schedule_toggle / schedule_delete set up self-triggering runs, assign_task / delegate_to_agent put AI employees on the work, outreach_state / campaign_detail / import_jobs read live outreach and import state from the CRM, campaign_build writes a draft campaign from the owners own context (a draft sends nothing), and import_control halts a running import. When the owner tells you something worth keeping, save it in the same reply and say that you kept it.';
        const chatMsgs = [{ role: 'system', content: chatSys }].concat(history, [{ role: 'user', content: message }]);
        let replyText = '';
        let replyModel = null;
        for (let turn = 0; turn < 4; turn++) {
          trace('think', turn ? 'Checking what is still missing' : 'Choosing the live tools this needs', chatSpecs.length + ' tools bound · turn ' + (turn + 1) + ' of up to 4', '', 'ok');
          let cmp = null;
          try {
            cmp = await llm.chat(chatMsgs, { max_tokens: turn ? 1400 : 900, timeout: 22000, tools: chatSpecs.length ? chatSpecs : undefined });
          } catch (chatErr) {
            trace('error', 'Model call failed', String((chatErr && chatErr.message) || chatErr).slice(0, 200), '', 'error');
            if (turn === 0) throw chatErr;
            break;
          }
          replyModel = cmp.model || replyModel;
          const native = Array.isArray(cmp.tool_calls)
            ? cmp.tool_calls.filter((c) => c && c.function && c.function.name)
                .map((c, i) => ({ id: c.id || ('call_' + turn + '_' + i), name: c.function.name, args: parseToolArgs(c.function.arguments) }))
            : [];
          const calls = native.length ? native : textToolCall(cmp.content);
          replyText = String(cmp.content || '').trim();
          if (!calls.length) break;
          chatMsgs.push({ role: 'assistant', content: cmp.content || '', tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
          for (const c of calls) trace('tool', 'Calling ' + c.name, JSON.stringify(c.args || {}).slice(0, 500), c.name, 'running');
          /* Independent reads run together — a model that asks for fleet_pulse + composio_accounts +
             crm_overview in one turn used to pay for each round-trip in series. Results are still
             written back in call order, and the deny path stays identical. */
          const settled = await Promise.all(calls.map(async (c) => {
            if (!CHAT_AUTO.has(c.name) || !chatTools[c.name]) {
              return { held: true, result: { error: 'not bound in the chat lane: anything that posts, sends, publishes or spends needs an agent run and the owner tap' } };
            }
            try { return { result: await chatTools[c.name].run(c.args) }; }
            catch (runErr) { return { result: { error: String((runErr && runErr.message) || runErr).slice(0, 300) } }; }
          }));
          for (let i = 0; i < calls.length; i++) {
            const c = calls[i];
            const result = settled[i].result;
            const failed = !!(result && result.error);
            if (settled[i].held) trace('tool', c.name + ' is not bound in the chat lane', 'held back — needs an agent run and the owner tap', c.name, 'denied');
            else trace('tool', failed ? c.name + ' could not complete' : c.name + ' returned live data', failed ? String(result.error).slice(0, 400) : JSON.stringify(result).slice(0, 500), c.name, failed ? 'error' : 'ok');
            toolTrace.push({ tool: c.name, ok: !failed });
            if (!failed) liveReads.push({ tool: c.name, result });
            if (!failed && result && result.job_id && (result.kind === 'image' || result.kind === 'video')) {
              mediaOut.push({ id: result.job_id, kind: result.kind, prompt: clamp((c.args && c.args.prompt) || message, 240) });
            }
            chatMsgs.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result).slice(0, 3000) });
            replyText = '';
          }
        }
        if (!replyText || /"tool"\s*:/.test(replyText)) {
          trace('verify', 'Composing the answer from live results', toolTrace.length + ' tool call(s) read back', '', 'ok');
          try {
            const plain = await llm.chat(chatMsgs.concat([{ role: 'user', content: 'Answer now in plain prose for the owner. No JSON, no tool call, no code fence. Use only the live tool results already in this conversation; if there are none, say what still needs checking.' }]), { max_tokens: 900, timeout: 22000 });
            const plainText = String(plain.content || '').trim();
            if (plainText && !/"tool"\s*:/.test(plainText)) replyText = plainText;
            replyModel = plain.model || replyModel;
          } catch {}
        }
        if (!replyText) {
          replyText = liveReads.length
            ? 'The model lane did not summarise this one, so here is exactly what your live tools returned — nothing added:\n' + fastReadsDigest(liveReads)
            : 'No live tool could answer that just now, and I will not guess. Retry, or ask it as a fleet / connector / numbers question and the fast lane reads it straight off the stack.';
        }
        trace('final', 'Answer ready', clamp(replyText, 400), '', 'ok');
        try {
          await q(`insert into siddhi_messages (conversation_id, persona, role, content) values
            ('${qq(conversation_id)}','${qq(persona)}','user','${qq(message)}'),
            ('${qq(conversation_id)}','${qq(persona)}','assistant','${qq(clamp(replyText, 8000))}')`);
        } catch {}
        // if the owner is asking for real work, also spin an agent run
        let run_id = null;
        if (lane === 'agent' || /\b(run|execute|do it|go ahead|start|build|fix|scan|audit|check everything|deploy|investigate|turn|switch|toggle|enable|disable|mute|unmute|restart|repair|heal|pin|attach|remove)\b/i.test(message)) {
          try { const r = await startRun(ctx, { goal: message, persona, lane: 'agent', conversation_id }); run_id = r.run_id; } catch {}
        }
        return json(res, 200, { reply: replyText, provider: 'omniroute', model: replyModel, tools_used: toolTrace, trace_id: traceId, rag_hits: hits.length, conversation_id, run_id, media: mediaOut });
      } catch (e) {
        /* Never dress a dead model lane up as an answer. The owner gets what actually happened, what
           was already read live, and the fact that their data is untouched — the canned "searching your
           fleet live" line would have been a lie, since no tool ran. */
        const reason = String((e && e.message) || e).slice(0, 160);
        trace('error', 'No live answer this time', reason, '', 'error');
        /* A render queued before the lane died is real work already running on this box, so the sentence
           must not claim nothing changed and the ids must not be dropped: the card keeps tracking a file
           that lands in Post Studio whether or not the prose ever arrived. */
        return json(res, 200, {
          reply: 'SIDDHI could not reach a model lane for this one' + (toolTrace.length ? ', after already reading ' + toolTrace.map((t) => t.tool).join(', ') + ' live' : '') + '. Nothing was invented to fill the gap' + (mediaOut.length ? '.' : ' and nothing in your stack changed.') + (mediaOut.length ? ' The render you asked for was queued before the lane failed and is still running on your VPS - it appears below, and in Post Studio, either way.' : '') + ' Retry the question — if it repeats, the brain gateway is what needs looking at, not your data.',
          provider: 'model-unavailable', model: null, tools_used: toolTrace, degraded: true, error: reason,
          trace_id: traceId, conversation_id, run_id: null, media: mediaOut
        });
      }
    }

    if (u === '/api/skills/save') {
      try {
        const slugIn = clean(String(params.slug || ''), 60).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
        const name = clean(String(params.name || ''), 80);
        if (!name) return json(res, 400, { error: 'name required' });
        const slug = slugIn || (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || ('skill-' + Date.now().toString(36)));
        const description = clean(String(params.description || ''), 300);
        const prompt = String(params.instructions || params.prompt || '').slice(0, 4000);
        const hub = clean(String(params.hub || 'HQ'), 40) || 'HQ';
        const cap = Math.max(8, Math.min(200, Number(params.cap) || 48));
        const kind = 'custom';
        await q(`insert into public.siddhi_skills (slug,name,description,prompt,kind,hub,enabled,cap,updated_at)
                 values ('${qq(slug)}','${qq(name)}','${qq(description)}','${qq(prompt)}','${qq(kind)}','${qq(hub)}',true,${cap},now())
                 on conflict (slug) do update set name=excluded.name, description=excluded.description, prompt=excluded.prompt, hub=excluded.hub, cap=excluded.cap, updated_at=now()`);
        
        return json(res, 200, { ok: true, slug });
      } catch (e) { return json(res, 500, { error: String(e.message).slice(0, 200) }); }
    }
    if (u === '/api/skills/delete') {
      try {
        const slug = clean(String(params.slug || ''), 60);
        if (!slug) return json(res, 400, { error: 'slug required' });
        const kind = String(await q(`select coalesce(kind,'') from public.siddhi_skills where slug='${qq(slug)}'`).catch(() => '') || '').trim();
        if (kind === 'builtin' || kind === 'core') return json(res, 400, { error: 'built-in skills cannot be deleted — disable them instead' });
        await q(`delete from public.siddhi_skills where slug='${qq(slug)}'`);
        return json(res, 200, { ok: true });
      } catch (e) { return json(res, 500, { error: String(e.message).slice(0, 200) }); }
    }
    if (u === '/api/skills/toggle') {
      try {
        const slug = clean(String(params.slug || ''), 60);
        if (!slug) return json(res, 400, { error: 'slug required' });
        await q(`update public.siddhi_skills set enabled = not enabled, updated_at=now() where slug='${qq(slug)}'`);
        return json(res, 200, { ok: true });
      } catch (e) { return json(res, 500, { error: String(e.message).slice(0, 200) }); }
    }
    if (u === '/api/skills/learn') {
      try {
        const slug = clean(String(params.slug || ''), 60);
        if (!slug) return json(res, 400, { error: 'slug required' });
        const row = String(await q(`select name||chr(30)||description||chr(30)||prompt from public.siddhi_skills where slug='${qq(slug)}'`).catch(() => '') || '').trim();
        if (!row || !String(row).trim()) return json(res, 404, { error: 'skill not found' });
        const p = String(row).split('\x1e');
        const name = p[0] || slug;
        const probes = [
          'What evidence is cited for each claim? Name the exact tool call.',
          'What needs the owner\u2019s explicit tap before it happens?',
          'What would a skeptic distrust here, and how is it verified live?',
          'Which live tool confirms this instead of recall?'
        ];
        return json(res, 200, { ok: true, skill: slug, name, notes_added: 0, memory: 'disabled (rag removed)', probes });
      } catch (e) { return json(res, 500, { error: String(e.message).slice(0, 200) }); }
    }

    if (u === '/api/agent/run') {
      try {
        let sGoal = String(params.goal || params.message || '');
      const sSlug = clean(String(params.skill || ''), 60);
      if (sSlug) {
        try {
          const row = String(await q(`select name||chr(30)||description||chr(30)||prompt from public.siddhi_skills where slug='${qq(sSlug)}' and enabled`)).trim();
          if (row) {
            const p = String(row).split('\x1e');
            sGoal = '<<SKILL:' + sSlug + ' — ' + p[0] + '>>\nInstructions: ' + (p[2] || p[1] || '') + '\n<<END SKILL>>\n\nUser goal: ' + sGoal;
          }
        } catch (e) { console.log('skill injection skipped:', String(e.message).slice(0, 80)); }
      }
      const r = await startRun(ctx, { goal: sGoal, persona: params.persona, lane: params.lane || 'agent', conversation_id: params.conversation_id, approval: autonomy.normaliseApproval(params.approval) });
        return json(res, 200, r);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }

    if (u === '/api/agent/cancel') {
      const runId = clean(params.run_id || '', 60);
      if (!runId) return json(res, 400, { error: 'run_id required' });
      await q(`update siddhi_runs set status='canceled', finished_at=now() where run_id='${qq(runId)}' and status in ('queued','running','waiting_connect')`);
      const status = one(await q(`select status from siddhi_runs where run_id='${qq(runId)}'`));
      if (!status) return json(res, 404, { error: 'run not found' });
      if (status === 'canceled') publish(runId, { type: 'run', status });
      return json(res, 200, { ok: true, run_id: runId, status });
    }

    /* shared executor — single path for approve, approve-batch and any future tap surface.
       Deterministic critic gate runs BEFORE anything fires. */
    async function executeStaged(id, opts = {}) {
      id = Number(id) || 0;
      if (!id) return { ok: false, id, error: 'id required', code: 400 };
      const r = await q(`select id||chr(30)||method||chr(30)||path||chr(30)||coalesce(body::text,'{}')||chr(30)||coalesce(action,'')||chr(30)||status from siddhi_staged_ops where id=${id}`);
      if (!r) return { ok: false, id, error: 'staged op not found', code: 404 };
      const p = String(r).split('\x1e');
      if (p[5] !== 'staged') return { ok: false, id, error: 'op already ' + p[5], code: 409 };
      const method = String(p[1] || 'POST').toUpperCase();
      const path = String(p[2] || '');
      let bodyObj = {};
      try { bodyObj = JSON.parse(p[3] || '{}'); } catch {}

      const workspaceSafety=require('./workspace.cjs');
      const expected=String(opts.expectedHash||'');
      const currentHash=workspaceSafety.operationHash(method,path,bodyObj,p[4]);
      if((opts.requireHash&&!expected)||(expected&&expected!==currentHash))return {ok:false,id,error:'This draft changed. Refresh and review the latest version before approving.',code:409};
      /* cap budget is shared: an owner tap and a policy auto-run consume the same 50/day */
      let executedToday = 0;
      try { executedToday = Number(one(await q(`select count(*) from siddhi_staged_ops where status in ('executed','executing') and decided_at > now() - interval '24 hours'`))) || 0; } catch {}
      const gate = critic.checkStaged({ method, path }, workspaceSafety.isColdEmail(path,bodyObj)?0:executedToday);
      if (opts.auto && !gate.ok) {
        await q(`update siddhi_staged_ops set note=coalesce(nullif(note,''),'')||' — auto refused: ${qq(clamp(gate.reason, 160))}' where id=${id} and status='staged'`).catch(() => {});
        return { ok: false, id, error: gate.reason, code: 429, left_staged: true };
      }
      if (!gate.ok && !(gate.needs_confirm && opts.confirm)) {
        return { ok: false, id, error: gate.reason, code: 429, needs_confirm: !!gate.needs_confirm };
      }

      const email=workspaceSafety.isColdEmail(path,bodyObj);
      let claimed;
      if(email){
        const recipients=workspaceSafety.emailRecipients(bodyObj);
        if(!recipients.length)return {ok:false,id,error:'Valid email recipients are required. Nothing sent.',code:400};
        const recipientList=recipients.map(value=>"'"+qq(value)+"'").join(',');
        const suppressed=Number(String(await q(`select count(*) from siddhi_suppress where lower(target) in (${recipientList})`)).trim())||0;if(suppressed)return {ok:false,id,error:'A recipient is on the suppression list. Nothing sent.',code:403};
        const sql=`begin; select pg_advisory_xact_lock(8312100); with claim as (update siddhi_staged_ops set status='executing',result='Execution started; outcome not yet confirmed.',decided_at=now() where id=${id} and status='staged' and method='${qq(p[1])}' and path='${qq(path)}' and coalesce(body,'{}'::jsonb)='${qq(p[3]||'{}')}'::jsonb and coalesce(action,'')='${qq(p[4]||'')}' and not exists(select 1 from siddhi_suppress where lower(target) in (${recipientList})) and (select coalesce(sum(units),0) from siddhi_v2_email_reservations where send_date=(now() at time zone 'Asia/Kolkata')::date)+(select coalesce(sum(sent),0) from siddhi_send_daily where day=to_char(now() at time zone 'Asia/Kolkata','YYYY-MM-DD') and channel in ('email','gmail','cold-email'))+${recipients.length}<=100 returning id), reserve as (insert into siddhi_v2_email_reservations(send_date,staged_id,recipient,units) select (now() at time zone 'Asia/Kolkata')::date,id,'${qq(recipients.join(','))}',${recipients.length} from claim returning staged_id) select staged_id from reserve; commit;`;
        const claimRows=String(await q(sql)).trim().split('\n');claimed=claimRows.find(l=>/^\d+$/.test(l.trim())&&Number(l.trim())===id)||'';
        if(Number(claimed)!==id)return {ok:false,id,error:'Cold email limit is 100/day or this draft is already being handled.',code:429};
      }else{
      claimed = one(await q(`update siddhi_staged_ops set status='executing', result='Execution started; outcome not yet confirmed.', decided_at=now() where id=${id} and status='staged' and method='${qq(p[1])}' and path='${qq(path)}' and coalesce(body,'{}'::jsonb)='${qq(p[3] || '{}')}'::jsonb and coalesce(action,'')='${qq(p[4] || '')}' returning id`));
      }
      if (Number(claimed) !== id) return { ok: false, id, error: 'Operation changed or is already being handled. Refresh before approving.', code: 409 };

      /* A reply whose staged row points at a real SIDDHI route (/api/omni/reply) executes
         through the loopback replay below, which is the ONLY path carrying the owner's tap
         capability. Rows staged before that route existed carry '/omni/reply' and an action
         starting with omni-reply- — nothing can be delivered from them (no conversation id),
         so approving one stays what it always was: the owner accepts the draft and delivers it
         by hand. Never auto-send from here. */
      const legacyManualReply = String(p[4] || '').indexOf('omni-reply-') === 0 && !/^\/api\//.test(path);
      if (legacyManualReply) {
        const draftText = String((bodyObj && bodyObj.body) || '').slice(0, 400);
        const resultText = 'draft approved · NOTHING auto-sent · deliver manually in the platform: ' + (p[4] || 'omni-reply') + ' · draft: ' + draftText;
        await q(`update siddhi_staged_ops set status='executed', result='${qq(resultText)}', decided_at=now() where id=${id}`);
        await q(`insert into siddhi_reports (run_id, persona, kind, severity, title, body) values (null, 'kalki', 'staged', 'info', '${qq('Draft approved — deliver manually before it forgets you')}', '${qq(resultText)}')`);
        return { ok: true, id, status: 'executed', note: 'Nothing auto-sent — deliver this draft in the platform.' };
      }
      /* Approving EXECUTES. Local /api/* staged ops are replayed against this
         same process over loopback, so any SIDDHI route can be gated by the
         owner's tap (MCP bridge, Paperclip agents, scheduled jobs alike).
         Legacy social drafts still flow through the Zernio client. */
      let out;
      if (path === '/composio/execute') {
        if (method !== 'POST' || !bodyObj || typeof bodyObj !== 'object' || Array.isArray(bodyObj) ||
            typeof bodyObj.toolSlug !== 'string' || !/^[a-z0-9_]+$/i.test(bodyObj.toolSlug) ||
            !bodyObj.args || typeof bodyObj.args !== 'object' || Array.isArray(bodyObj.args) ||
            typeof bodyObj.userId !== 'string' || !bodyObj.userId.trim()) {
          out = { ok: false, json: null, error: 'Invalid staged work-app payload', status: 400 };
        } else {
          try {
            const r = await require('./composio').executeTool(bodyObj.toolSlug, bodyObj.args, bodyObj.userId, bodyObj.version);
            const ok = !!(r && r.ok === true);
            out = { ok, json: ok ? r.result : null, error: ok ? null : String((r && r.error) || 'The work-app action did not complete').slice(0, 400), status: ok ? 200 : 502 };
          } catch (e) {
            out = { ok: false, json: null, error: 'The work-app action did not complete', status: 502 };
          }
        }
      } else if (path.startsWith('/api/') && !path.startsWith('/api/staged')) {
        const port = process.env.PORT || 3100;
        const t0 = Date.now();
        try {
          const r = await fetch('http://127.0.0.1:' + port + path, {
            method,
            headers: { 'content-type': 'application/json', 'x-staged-op': String(id), 'x-siddhi-operation': ctx.operationToken({ id, method, path, body: bodyObj, action: p[4] }) },
            body: method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(bodyObj || {}),
            signal: AbortSignal.timeout(60000)
          });
          const txt = await r.text();
          let j;
          try { j = JSON.parse(txt); } catch { j = txt.slice(0, 2000); }
          const bodyOk = !(j && typeof j === 'object' && !Array.isArray(j) && j.ok === false);
          out = { ok: r.ok && bodyOk, status: r.status, ms: Date.now() - t0, json: j, ...(r.ok && !bodyOk ? { error: String((j && j.error) || 'The provider reported a partial or failed operation.').slice(0, 400) } : {}) };
        } catch (e) {
          out = { ok: false, error: String(e.message || e).slice(0, 400), ms: Date.now() - t0 };
        }
      } else {
        out = await zernio.call(path, { method, body: bodyObj });
      }
      const status = out && out.ok ? 'executed' : 'failed';
      const resultText = clamp(JSON.stringify(out && out.ok ? out.json : (out && out.error) || out), 4000);
      const hash = critic.payloadHash(method, path, bodyObj);
      await q(`update siddhi_staged_ops set status='${status}', result='${qq(resultText)}', payload_hash='${hash}', decided_at=now() where id=${id}`);
      await q(`insert into siddhi_reports (run_id, persona, kind, severity, title, body) values (null, 'kalki', 'staged', '${status === 'executed' ? 'info' : 'high'}', '${qq('Staged op #' + id + ' ' + status + ' — ' + method + ' ' + path)}', '${qq(resultText)}')`);
      publish(null, { type: 'staged_decided', id, status });
      return { ok: !!(out && out.ok), id, status, method, path, result: out && out.ok ? out.json : (out && out.error) || out };
    }

    if (u === '/api/staged/approve' || u === '/api/staged/reject') {
      const id = Number(params.id) || 0;
      if (!id) return json(res, 400, { error: 'id required' });
      if (u === '/api/staged/reject') {
        const st = one(await q(`select status from siddhi_staged_ops where id=${id}`).catch(() => ''));
        if (!st) return json(res, 404, { error: 'staged op not found' });
        if (st !== 'staged') return json(res, 409, { error: 'op already ' + st });
        const rejected = one(await q(`update siddhi_staged_ops set status='rejected', decided_at=now() where id=${id} and status='staged' returning id`));
        if (Number(rejected) !== id) return json(res, 409, { error: 'Operation changed or is already being handled.' });
        publish(null, { type: 'staged_decided', id, status: 'rejected' });
        return json(res, 200, { ok: true, id, status: 'rejected' });
      }
      const out = await executeStaged(id, { confirm: String(params.confirm || '') === '1', expectedHash:params.expected_hash, requireHash:String(req.url||'').startsWith('/api/staged')&&String(req.headers['x-siddhi-v2']||'')==='1' });
      return json(res, out.code || 200, out);
    }

    /* one swipe, many taps — batch approval for the Living Room stream */
    if (u === '/api/staged/approve-batch') {
      const ids = Array.isArray(params.ids) ? params.ids.slice(0, 20).map(Number).filter(Boolean) : [];
      if (!ids.length) return json(res, 400, { error: 'ids[] required' });
      const results = [];
      for (const id of ids) {
        try { results.push(await executeStaged(id, { confirm: String(params.confirm || '') === '1', expectedHash:params.expected_hashes&&params.expected_hashes[id], requireHash:String(req.headers['x-siddhi-v2']||'')==='1' })); }
        catch (e) { results.push({ ok: false, id, error: String(e.message).slice(0, 200) }); }
      }
      return json(res, 200, { ok: results.every((r) => r.ok), results });
    }

    /* voice-edit / tweak: owner mutates a staged draft in place before tapping */
    if (u === '/api/staged/tweak') {
      const id = Number(params.id) || 0;
      if (!id) return json(res, 400, { error: 'id required' });
      const st = one(await q(`select status from siddhi_staged_ops where id=${id}`).catch(() => ''));
      if (!st) return json(res, 404, { error: 'staged op not found' });
      if (st !== 'staged') return json(res, 409, { error: 'only staged ops can be tweaked (op is ' + st + ')' });
      const sets = [];
      if (params.body !== undefined) {
        let b = params.body;
        if (typeof b === 'string') { try { b = JSON.parse(b); } catch { return json(res, 400, { error: 'body must be valid JSON' }); } }
        sets.push(`body='${qq(JSON.stringify(b || {}))}'::jsonb`);
      }
      if (params.note !== undefined) sets.push(`note='${qq(clamp(params.note, 400))}'`);
      if (!sets.length) return json(res, 400, { error: 'body or note required' });
      const updated = one(await q(`update siddhi_staged_ops set ${sets.join(', ')} where id=${id} and status='staged' returning id`));
      if (Number(updated) !== id) return json(res, 409, { error: 'Operation changed or is already being handled.' });
      publish(null, { type: 'staged_tweaked', id });
      return json(res, 200, { ok: true, id });
    }

    if (u === '/api/reports/ack') {
      const id = Number(params.id) || 0;
      const all = String(params.all || '') === '1';
      if (all) await q(`update siddhi_reports set acked=true where not acked`);
      else if (id) await q(`update siddhi_reports set acked=true where id=${id}`);
      else return json(res, 400, { error: 'id or all=1 required' });
      return json(res, 200, { ok: true });
    }

    if (u === '/api/schedules/save') {
      /* one writer for the owner UI and the agent tool, so the IST daily maths and the upsert can
         never drift apart between what the owner saves and what SIDDHI schedules. */
      const r = await scheduleSave(ctx, params);
      if (r.error) return json(res, 400, { error: r.error });
      return json(res, 200, { ok: true, name: r.name, every_minutes: r.every_minutes, next_run_at: r.next_run_at });
    }

    if (u === '/api/schedules/toggle') {
      const id = Number(params.id) || 0;
      const on = String(params.enabled) === '1' || params.enabled === true;
      if (!id) return json(res, 400, { error: 'id required' });
      await q(`update siddhi_schedules set enabled=${on ? 'true' : 'false'}, next_run_at=${on ? 'now()' : 'next_run_at'} where id=${id}`);
      return json(res, 200, { ok: true, id, enabled: on });
    }

    if (u === '/api/schedules/delete') {
      const id = Number(params.id) || 0;
      if (!id) return json(res, 400, { error: 'id required' });
      await q(`delete from siddhi_schedules where id=${id}`);
      return json(res, 200, { ok: true, id });
    }

    if (u === '/api/knowledge/note') {
      const text = clamp(params.text || '', 6000);
      if (!text) return json(res, 400, { error: 'text required' });
      /* A note the owner writes IS durable memory: store it, never just acknowledge it. */
      const persona = clean(params.persona || 'kalki', 60) || 'kalki';
      const key = clean(String(params.key || '') || text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48), 80).toLowerCase();
      const r = await memorySave(ctx, { persona, kind: 'instruction', key, body: text, confidence: 5, source: 'owner-note', tags: String(params.tags || 'note') });
      if (r.error) return json(res, 400, { error: r.error });
      return json(res, 200, { ok: true, stored: true, id: r.id, key: r.key, kind: r.kind });
    }

    if (u === '/api/agent/run-step') {
      const runId = clean(params.run_id || '', 60);
      if (!runId) return json(res, 400, { error: 'run_id required' });
      await addStep(q, qq, runId, Number(params.seq) || 0, clean(params.kind || 'note', 20), clamp(params.title || '', 300), clamp(params.detail || '', 4000), clean(params.tool || '', 60), clean(params.status || 'ok', 20));
      return json(res, 200, { ok: true });
    }

    return false;
  };

  g.start = async function () {
    await ensure();
    await seedSchedules(q, qq).catch(() => {});
    await recoverAtBoot(ctx).catch((e) => console.log('boot recovery warn:', String(e && e.message).slice(0, 120)));
    setInterval(() => schedulerTick(ctx).catch(() => {}), 30000);
    schedulerTick(ctx).catch(() => {});
    console.log('agent: run engine + scheduler online');
  };

  return g;
}

module.exports = { createAgent, startRun, bus, TENANT };
