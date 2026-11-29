'use strict';
const crypto = require('crypto');
const COLD_EMAIL_CAP = 100;
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  return value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
}
function operationHash(method, path, body, action = '') {
  return crypto.createHash('sha256').update(JSON.stringify({ method: String(method).toUpperCase(), path: String(path), action: String(action), body: canonical(body || {}) })).digest('hex');
}
function isColdEmail(path, body = {}) {
  const target = String(path).toLowerCase();
  if (/gmail.*send|outlook.*send|email.*send|mail.*send|sendmail|smtp|resend|sendgrid|listmonk.*campaign/.test(target)) return true;
  return ['/composio/execute', '/composio/tool/execute'].includes(target)
    && /(?:gmail|outlook|email|mail).*send|send.*(?:email|mail)/i.test(String(body.toolSlug || body.tool_slug || body.action || ''));
}
function emailRecipients(body = {}) {
  const addresses = new Set();
  let invalid = false;
  const email = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
  function collect(value) {
    if (value == null || value === '') return;
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (typeof value === 'object') {
      const found = ['email', 'address', 'emailAddress', 'email_address'].find(key => value[key] !== undefined);
      if (found) collect(value[found]); else invalid = true;
      return;
    }
    if (typeof value !== 'string' || value.length > 10000) { invalid = true; return; }
    value.split(/[;,]/).forEach(part => {
      let address = part.trim();
      const named = /^[^<>]*<([^<>]+)>$/.exec(address);
      if (named) address = named[1].trim();
      if (!email.test(address) || address.length > 320) { invalid = true; return; }
      addresses.add(address.toLowerCase());
    });
  }
  const fields = ['to', 'recipient', 'recipientEmail', 'recipient_email', 'toRecipients', 'to_recipients', 'cc', 'bcc', 'ccRecipients', 'cc_recipients', 'bccRecipients', 'bcc_recipients'];
  for (const context of [body, body.args, body.arguments, body.message]) {
    if (context && typeof context === 'object' && !Array.isArray(context)) fields.forEach(field => collect(context[field]));
  }
  return invalid || addresses.size > COLD_EMAIL_CAP ? [] : [...addresses];
}
function coldEmailAllowed(count) { return Number.isFinite(count) && count >= 0 && count < COLD_EMAIL_CAP; }
const GET_PATHS = new Set(['/workspace', '/agent/run', '/agent/runs', '/agent/history', '/agent/live', '/agent/stream', '/reports', '/employees', '/schedules', '/skills', '/governor', '/connect/catalog', '/connect/state', '/connect/detail', '/connect/actions', '/workflows/catalog', '/owner/preferences', '/staged/list']);
const POST_PATHS = new Set(['/agent/run', '/agent/cancel', '/staged/approve', '/staged/reject', '/staged/approve-batch', '/staged/tweak', '/schedules/save', '/schedules/toggle', '/employees/save', '/connect/start', '/connect/verify', '/reports/ack', '/voice/transcribe']);
function allowedPath(method, path) {
  return (method === 'GET' || method === 'HEAD' ? GET_PATHS : method === 'POST' ? POST_PATHS : new Set()).has(path);
}
function createWorkspace({ q, qq, handleGet }) {
  async function capture(path) {
    return new Promise((resolve, reject) => {
      let status = 200;
      const timer = setTimeout(() => reject(new Error('Snapshot timed out: ' + path)), 18000);
      const res = { setHeader() {}, writeHead(code) { status = code; }, end(text) {
        clearTimeout(timer);
        try {
          const value = JSON.parse(String(text));
          if (status >= 400 || value.error || value.ok === false) reject(new Error('Read failed: ' + path)); else resolve(value);
        } catch (error) { reject(error); }
      } };
      Promise.resolve(handleGet('/api' + path, { method: 'GET', headers: {}, url: '/api' + path }, res)).catch(error => { clearTimeout(timer); reject(error); });
    });
  }
  let cached = null, at = 0, inflight = null, catalogCache = null, catalogAt = 0;
  async function snapshot() {
    if (cached && Date.now() - at < 4000) return cached;
    if (inflight) return inflight;
    inflight = (async () => {
      const warnings = [];
      const read = async path => {
        try { return await capture(path); } catch { warnings.push({ area: path, error: 'This workspace area could not be verified.' }); return {}; }
      };
      const [emps, runs, schedules, reports, governor, skills] = await Promise.all([read('/employees'), read('/agent/runs?limit=30'), read('/schedules'), read('/reports'), read('/governor'), read('/skills')]);
      let catalog = {};
      try {
        if (catalogCache && Date.now() - catalogAt < 60000) catalog = catalogCache;
        else { catalog = await capture('/connect/catalog'); catalogCache = catalog; catalogAt = Date.now(); }
        if (catalog.partial) warnings.push({ area: 'connections', error: 'Some provider discovery could not be verified.' });
      } catch { catalogCache = null; catalogAt = 0; warnings.push({ area: 'connections', error: 'Connection discovery is unavailable.' }); }
      let fullOps = [];
      try {
        const raw = await q("select json_build_object('id',id,'method',method,'path',path,'action',coalesce(action,''),'note',coalesce(note,''),'body',coalesce(body,'{}'::jsonb),'status',status,'at',to_char(created_at,'DD Mon HH24:MI'),'persona',coalesce(persona,''))::text from siddhi_staged_ops where status in ('staged','executing') order by id desc limit 40");
        fullOps = String(raw || '').split('\n').filter(Boolean).map(line => JSON.parse(line)).map(op => ({ ...op, hash: operationHash(op.method, op.path, op.body, op.action), preview: JSON.stringify(op.body, null, 2).slice(0, 2000) }));
      } catch { warnings.push({ area: 'approvals', error: 'Full approval payloads are unavailable; no partial payload is shown.' }); }
      const items = (catalog.groups || []).flatMap(group => group.items || []);
      const connections = items.filter(item => !String(item.key).startsWith('waha:')).map(item => ({ key: item.key, name: item.name, connected: item.stage === 'live' && !!item.account && item.account.expired !== true, description: item.blurb || '', mode: item.mode, stage: item.stage }));
      cached = { employees: emps.employees || [], runs: runs.runs || [], ops: fullOps, schedules: schedules.schedules || [], reports: reports.reports || [], governor, skills: skills.skills || [], connections, warnings, checkedAt: new Date().toISOString() };
      at = Date.now();
      return cached;
    })();
    try { return await inflight; } finally { inflight = null; }
  }
  function invalidate() { cached = null; at = 0; }
  return { snapshot, invalidate };
}
module.exports = { createWorkspace, operationHash, isColdEmail, emailRecipients, coldEmailAllowed, COLD_EMAIL_CAP, allowedPath };
