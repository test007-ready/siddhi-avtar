/* SIDDHI autonomy.cjs — the deterministic auto-execution policy. Zero tokens, zero
   models, zero I/O. Tap Law says nothing external fires without the owner's tap; this
   module decides the NARROW cases where a reversible, local-only write may run without
   waiting. It is deliberately refuse-closed: anything it cannot prove safe stays staged.
   Tier meanings (persisted as `autonomy`, requested per-run as `approval`):
     ask        — today's behaviour; every write waits for the owner's tap (DEFAULT)
     reversible — auto-run only reversible allowlist ops (local writes inside this stack)
     full       — may auto-run the same narrow reversible local operations as reversible. External
                  sends, posts and spends always remain staged for the owner's explicit tap. */
'use strict';

const TIERS = ['ask', 'reversible', 'full'];

/* Paths that are never auto-executed regardless of tier: the approval surface itself
   (auto-running there would let a run approve its own ops), the internal basic-auth
   plane, lead-engine (off-laws mandate) and every email-send route (cap 100/day FINAL). */
const FORBIDDEN_PATH_RE = /(\/api\/staged|\/internal\/|lead[-_]?engine|\/api\/groups\/send|\/api\/omni\/send|whatsapp|waha|\bemail\b|\bmail\b|smtp|sendgrid|resend|listmonk)/i;
/* External providers / outbound channels: any /v1/ vendor path or a social/email/payments/GBP segment.
   The CRM outreach surfaces count as outbound too — auto-reply answers real chats by itself and pacing
   decides whether messages go out back-to-back — so they always wait for a tap, at any tier. */
const EXTERNAL_PATH_RE = /(\/v1\/|social|instagram|twitter|x\.com|tiktok|linkedin|facebook|youtube|pinterest|threads|bluesky|businessprofile|business-profile|googlebusiness|google-business|\bgmb\b|gbp|stripe|paypal|razorpay|charge|billing|subscription|plan-change|campaign|ads?\b|whatsapp|waha|\bemail\b|\bmail\b|smtp|sendgrid|resend|listmonk|sms|twilio|autoreply|auto-reply|autopilot|outreach|pacing)/i;
/* Gateway routes forward the call to a third-party provider even though the URL looks
   internal: the external effect lives in the body's toolSlug, not in the path. Classifying
   them as local would let a provider write auto-run, which the Tap Law forbids outright. */
const PROVIDER_GATE_RE = /(\/composio\/|\/zernio\/|\/google\/|\/waha\/|\/social\/|\/omni\/|\/groups\/send|\/browser\/|\/desktop\/|\/eyes\/|\/connect\/|\/mcp)/i;
const PROVIDER_ACTION_RE = /^(composio|zernio|google|social|omni|waha|whatsapp|instagram|facebook|linkedin|telegram|reddit|bluesky|pinterest|youtube|tiktok|threads)[-_]/i;
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
const READ_METHODS = ['GET', 'HEAD'];
const IRREVERSIBLE_ACTIONS = /^(publish|send|email|post|comment|reply|invoice|charge|plan[-_]change|delete|remove|drop|revoke|disconnect|uninstall|spend|broadcast|dm|message)/i;

/* Unknown / blank / non-string input falls back to the safest tier, never the loudest. */
function normaliseApproval(value) {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return TIERS.includes(v) ? v : 'ask';
}

function classify(method, path, body, action) {
  const m = typeof method === 'string' ? method.trim().toUpperCase() : '';
  const p = typeof path === 'string' ? path.trim() : '';
  const act = String(action == null ? '' : action);
  if (!WRITE_METHODS.includes(m)) return { irreversible: false, scope: 'read' };
  if (!p || !p.startsWith('/') || /\s/.test(p)) return { irreversible: true, scope: 'external' };
  const slug = p.toLowerCase();
  const looksExternal = EXTERNAL_PATH_RE.test(slug) || IRREVERSIBLE_ACTIONS.test(act) || PROVIDER_GATE_RE.test(slug) || PROVIDER_ACTION_RE.test(act);
  const coldSend = requireColdEmail(p, body);
  /* Protected routes (approvals surface, /internal/, lead-engine, email send) count as
     external-facing: irreversible and never auto-run, whatever the tier claims. */
  if (m === 'DELETE') return { irreversible: true, scope: looksExternal || isForbiddenPath(slug) ? 'external' : 'local' };
  if (looksExternal || coldSend || isForbiddenPath(slug)) return { irreversible: true, scope: 'external' };
  /* Local-only write: non-/v1/ route inside this stack, not destructive, not an outbound verb. */
  return { irreversible: false, scope: 'local' };
}

/* Cold-email detection kept structural so this module stays dependency-free and pure. */
function isForbiddenPath(slug) {
  return FORBIDDEN_PATH_RE.test(String(slug || ''));
}
function requireColdEmail(path, body) {
  const p = String(path || '').toLowerCase();
  if (/gmail.*send|outlook.*send|email.*send|mail.*send|sendmail|smtp|resend|sendgrid|listmonk.*campaign/.test(p)) return true;
  if (p !== '/composio/execute' && p !== '/composio/tool/execute') return false;
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const slug = String(b.toolSlug || b.tool_slug || b.action || '');
  return /(?:gmail|outlook|email|mail).*send|send.*(?:email|mail)/i.test(slug);
}

/* The single decision point. Returns { allowed, reason } and never throws. Only narrow,
   reversible local writes may auto-run; provider effects always wait for an explicit owner tap. */
function mayAutoExecute(claim) {
  const opts = claim && typeof claim === 'object' ? claim : {};
  const tier = typeof opts.tier === 'string' ? opts.tier.trim().toLowerCase() : '';
  if (!TIERS.includes(tier)) return { allowed: false, reason: 'unknown or missing autonomy tier — staying staged for your tap' };
  if (tier === 'ask') return { allowed: false, reason: 'autonomy is "ask" — every write waits for your tap' };
  const m = typeof opts.method === 'string' ? opts.method.trim().toUpperCase() : '';
  const p = typeof opts.path === 'string' ? opts.path.trim() : '';
  if (!m || !WRITE_METHODS.includes(m)) return { allowed: false, reason: 'method missing or not a write — nothing to auto-run' };
  if (!p || !p.startsWith('/') || /\s/.test(p)) return { allowed: false, reason: 'path missing or malformed — refusing to guess' };
  const kind = classify(opts.method, opts.path, opts.body, opts.action);
  /* Protected routes never auto-run at any tier. Full access grants tool breadth, not permission
     to send, publish or spend without the owner's per-operation tap. */
  if (FORBIDDEN_PATH_RE.test(p.toLowerCase())) return { allowed: false, reason: 'protected route (approvals / internal / lead-engine / email send) — never auto-run' };
  if (m === 'DELETE') return { allowed: false, reason: 'DELETE is destructive — always needs your tap' };
  if (kind.scope === 'external') return { allowed: false, reason: 'external-facing operation — tier "' + tier + '" keeps it staged for your tap' };
  if (kind.scope !== 'local') return { allowed: false, reason: 'not a local write inside this stack — staying staged' };
  if (kind.irreversible) return { allowed: false, reason: 'operation is not provably reversible — staying staged' };
  return { allowed: true, reason: 'reversible local write inside this stack (tier "' + tier + '") — auto-run and logged' };
}

module.exports = { TIERS, normaliseApproval, classify, mayAutoExecute };
