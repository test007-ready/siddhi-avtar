/* SIDDHI nango.js — self-hosted Nango client for the 1,000+ integrated APIs.
   Free-tier Auth+Proxy only. Tap Law: nothing fires without explicit owner tap. */
const NANGO_URL = (process.env.NANGO_URL || 'https://band-permanent-governmental-put.trycloudflare.com/nango').replace(/\/$/, '');
const NANGO_KEY = process.env.NANGO_API_KEY || '';
const NANGO_TIMEOUT = Number(process.env.NANGO_TIMEOUT_MS || 12000);

function hasKey() { return !!NANGO_KEY; }

async function rawFetch(path, opts = {}) {
  const res = await fetch(NANGO_URL + path, {
    ...opts,
    headers: Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {}),
    signal: AbortSignal.timeout(NANGO_TIMEOUT)
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text: json ? null : text.slice(0, 3500) };
}

async function authedFetch(path, opts = {}) {
  if (!hasKey()) return { ok: false, configured: false, error: 'NANGO_API_KEY not set — create it in the Nango dashboard (Environment Settings → API Keys), paste it into /opt/siddhi-ai/.env, restart siddhi-api' };
  return rawFetch(path, { headers: { Authorization: 'Bearer ' + NANGO_KEY }, ...opts });
}

async function status() {
  let serverUp = 'unknown';
  try { const r = await fetch(NANGO_URL + '/health', { signal: AbortSignal.timeout(6000) }); serverUp = r.ok ? 'ok' : String(r.status); } catch (e) { serverUp = 'error: ' + String(e.message).slice(0, 80); }
  if (!hasKey()) return { configured: false, serverUp, url: NANGO_URL, note: 'Nango server up? Sign in at the dashboard, create your API key, paste it here.' };
  const r = await authedFetch('/connect/sessions', { method: 'POST', body: JSON.stringify({ tags: { end_user_id: 'kalki-boss' }, allowed_integrations: ['google-mail'] }) });
  return { configured: true, serverUp, url: NANGO_URL, connect_session_create: r.ok ? 'ok' : ('http ' + r.status), sampleSession(r.json && r.json.token ? { token: String(r.json.token).slice(0, 20) + '…', hasLink: !!(r.json.connect_link || r.json.link) } : null) };
}

async function session(integration, tags) {
  const t = Object.assign({ end_user_id: 'kalki-boss', end_user_email: 'nikhilsingh000088@gmail.com', organization_id: 'kalki-intelligence' }, tags || {});
  const allowed = Array.isArray(integration) ? integration : [integration];
  const r = await authedFetch('/connect/sessions', { method: 'POST', body: JSON.stringify({ tags: t, allowed_integrations: allowed }) });
  if (!r.ok) return { ok: false, configured: hasKey(), error: (r.json && (r.json.error || r.json.message)) || r.text || 'nango session failed', status: r.status };
  const d = r.json || {};
  return { ok: true, configured: true, token: d.token, sessionId: d.id || d.session_id, connect_link: d.connect_link || d.link || null, expires_at: d.expires_at || null };
}

async function connections(integration) {
  const path = integration ? '/connections?provider_config_key=' + encodeURIComponent(integration) : '/connections';
  const r = await authedFetch(path);
  if (!r.ok) return { ok: false, configured: hasKey(), error: (r.json && (r.json.error || r.json.message)) || r.text, status: r.status };
  const list = Array.isArray(r.json) ? r.json : (r.json && (r.json.connections || r.json.data || [])) || [];
  return { ok: true, configured: true, connections: list.slice(0, 100).map((c) => ({ id: c.id || c._id, integration: c.provider_config_key || c.provider, tags: c.tags || {}, created_at: c.created_at })) };
}

module.exports = { status, session, connections, hasKey, NANGO_URL };
