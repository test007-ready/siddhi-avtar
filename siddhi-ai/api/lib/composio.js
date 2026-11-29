/* SIDDHI composio.js — thin, tapped client for the Composio managed-auth platform API.
   Base URL + key from env (COMPOSIO_API_KEY). Read-only by default; every mutation
   is staged for explicit owner tap. Nothing external is ever sent without a tap. */
const COMPOSIO_BASE = 'https://backend.composio.dev/api/v3.1';
const COMPOSIO_KEY = process.env.COMPOSIO_API_KEY || '';
const COMPOSIO_TIMEOUT = Number(process.env.COMPOSIO_TIMEOUT_MS || 20000);
const OWNER_USER_ID = process.env.COMPOSIO_OWNER_USER_ID || 'siddhi-owner';

function hasKey() { return !!COMPOSIO_KEY; }

async function cfetch(path, opts = {}) {
  const url = path.startsWith('http') ? path : COMPOSIO_BASE + path;
  const res = await fetch(url, {
    ...opts,
    headers: Object.assign({ 'Content-Type': 'application/json', 'x-api-key': COMPOSIO_KEY }, opts.headers || {}),
    /* a caller that brings its own deadline (a bulk sheet read needs far longer than a status poll)
       keeps it; everyone else falls back to the workspace default */
    signal: opts.signal || AbortSignal.timeout(COMPOSIO_TIMEOUT)
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text: json ? null : text.slice(0, 4000) };
}

async function status() {
  if (!hasKey()) return { configured: false, reachable: false, base: COMPOSIO_BASE, note: 'Not switched on for this workspace yet — the tools gateway key is not configured on this instance.' };
  try {
    const r = await cfetch('/toolkits?limit=1');
    return { configured: true, reachable: r.ok, base: COMPOSIO_BASE, hint: 'Work-app connectors are provisioned for this workspace. Whoever provisioned this SIDDHI instance adds new ones from the SIDDHI CONNECT billing area.' };
  } catch (e) {
    return { configured: true, reachable: false, base: COMPOSIO_BASE, error: String(e.message).slice(0, 160) };
  }
}

async function toolkits(search, limit) {
  if (!hasKey()) return { ok: false, configured: false, toolkits: [] };
  const q = new URLSearchParams();
  if (search) q.set('search', String(search));
  q.set('limit', String(Math.min(Number(limit) || 50, 100)));
  const r = await cfetch('/toolkits?' + q.toString());
  if (!r.ok) return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text, toolkits: [] };
  const list = (r.json && (r.json.items || [])) || [];
  return { ok: true, configured: true, toolkits: list.map((t) => ({
    slug: t.slug, name: t.name, logo: t.meta && t.meta.logo, description: t.meta && t.meta.description,
    categories: (t.meta && t.meta.categories) || [], toolsCount: t.meta && t.meta.tools_count,
    authSchemes: t.auth_schemes || [], managedAuth: t.composio_managed_auth_schemes || [],
    noAuth: t.no_auth === true, appUrl: t.meta && t.meta.app_url
  })) };
}

async function tools(options = {}) {
  const failure = (error, status) => ({
    ok: false, configured: hasKey(), tools: [], nextCursor: null, error,
    ...(status === undefined ? {} : { status })
  });
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  // Unlike '$', this end assertion cannot accept a trailing line terminator.
  const toolkitPattern = /^[a-z0-9_-]{1,100}(?![\s\S])/;
  const slugPattern = /^[A-Za-z0-9_]{1,160}(?![\s\S])/;
  const validCursor = (value) => typeof value === 'string' && value.length <= 1000 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
  let toolkit, query, slug, limit, cursor;
  try {
    if (!object(options) || Reflect.ownKeys(options).some((key) => !['toolkit', 'query', 'slug', 'limit', 'cursor'].includes(key))) {
      return failure('That request to your tool catalog was malformed.', 400);
    }
    ({ toolkit, query, slug, limit = 5, cursor } = options);
    if ((toolkit === undefined && slug === undefined) ||
        (toolkit !== undefined && (typeof toolkit !== 'string' || !toolkitPattern.test(toolkit))) ||
        (slug !== undefined && (typeof slug !== 'string' || !slugPattern.test(slug))) ||
        (query !== undefined && (typeof query !== 'string' || query.length > 200)) ||
        !Number.isInteger(limit) || limit < 1 || limit > 10 ||
        (cursor !== undefined && !validCursor(cursor))) {
      return failure('That request to your tool catalog was malformed.', 400);
    }
  } catch {
    return failure('That request to your tool catalog was malformed.', 400);
  }
  if (!hasKey()) return failure('SIDDHI CONNECT tools are not switched on for this workspace yet.');

  const safeError = 'Composio tools catalog unavailable';
  const requestedLimit = slug === undefined ? limit : 1;
  const params = new URLSearchParams();
  if (slug !== undefined) {
    params.set('tool_slugs', slug);
  } else {
    params.set('toolkit_slug', toolkit);
    if (query !== undefined) params.set('query', query);
  }
  params.set('user_id', OWNER_USER_ID);
  params.set('limit', String(requestedLimit));
  if (cursor !== undefined) params.set('cursor', cursor);

  const controller = new AbortController();
  const timeout = Number.isFinite(COMPOSIO_TIMEOUT) && COMPOSIO_TIMEOUT > 0
    ? Math.max(1, Math.floor(Math.min(COMPOSIO_TIMEOUT, 15000))) : 15000;
  let timer, reader, complete = false;
  const deadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(safeError));
    }, timeout);
  });
  try {
    const response = await Promise.race([
      fetch(COMPOSIO_BASE + '/tools?' + params.toString(), {
        method: 'GET', headers: { 'x-api-key': COMPOSIO_KEY },
        redirect: 'error', signal: controller.signal
      }), deadline
    ]);
    if (!response.ok) return failure(safeError, response.status);
    if (!response.body || typeof response.body.getReader !== 'function') return failure(safeError);
    reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) { complete = true; break; }
      if (!(value instanceof Uint8Array)) throw new Error(safeError);
      bytes += value.byteLength;
      if (bytes > 256 * 1024) throw new Error(safeError);
      chunks.push(Buffer.from(value));
    }
    const data = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
    if (!object(data) || !Array.isArray(data.items) || data.items.length > requestedLimit ||
        !(data.next_cursor === null || validCursor(data.next_cursor))) {
      return failure(safeError);
    }
    const actions = new Set();
    const stringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
    const rows = [];
    for (const row of data.items) {
      if (!object(row) || typeof row.slug !== 'string' || !slugPattern.test(row.slug) ||
          typeof row.name !== 'string' || !row.name.length || typeof row.description !== 'string' ||
          !object(row.toolkit) || typeof row.toolkit.slug !== 'string' || !toolkitPattern.test(row.toolkit.slug) ||
          !object(row.input_parameters) || typeof row.version !== 'string' || !row.version.length ||
          !stringArray(row.scopes) || !stringArray(row.tags) ||
          typeof row.no_auth !== 'boolean' || typeof row.is_deprecated !== 'boolean' ||
          actions.has(row.slug) ||
          (slug !== undefined ? row.slug !== slug : row.toolkit.slug !== toolkit) ||
          Buffer.byteLength(JSON.stringify(row.input_parameters), 'utf8') > 16000) {
        return failure(safeError);
      }
      actions.add(row.slug);
      rows.push({
        slug: row.slug, name: row.name, description: row.description, toolkit: row.toolkit.slug,
        version: row.version, inputSchema: row.input_parameters, scopes: row.scopes, tags: row.tags,
        noAuth: row.no_auth, deprecated: row.is_deprecated
      });
    }
    return { ok: true, configured: true, tools: rows, nextCursor: data.next_cursor };
  } catch {
    return failure(safeError);
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (reader) {
      try {
        if (!complete) Promise.resolve(reader.cancel()).catch(() => {});
        reader.releaseLock();
      } catch {}
    }
  }
}

async function connectedAccounts(userId) {
  if (!hasKey()) return { ok: false, configured: false, accounts: [] };
  const uid = userId || OWNER_USER_ID;
  const r = await cfetch('/connected_accounts?user_ids[]=' + encodeURIComponent(uid));
  if (!r.ok) return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text, accounts: [] };
  const list = (r.json && (r.json.items || [])) || [];
  return { ok: true, configured: true, accounts: list.map((a) => ({
    id: a.id, toolkit: a.toolkit && a.toolkit.slug, status: a.status,
    createdAt: a.created_at, updatedAt: a.updated_at, authConfigId: a.auth_config && a.auth_config.id,
    userId: a.user_id, isDisabled: a.is_disabled === true
  })) };
}

async function createSession(userId) {
  if (!hasKey()) return { ok: false, configured: false, error: 'SIDDHI CONNECT tools are not switched on for this workspace yet.' };
  const uid = userId || OWNER_USER_ID;
  const r = await cfetch('/tool_router/session', { method: 'POST', body: JSON.stringify({ user_id: uid }) });
  if (!r.ok) return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text };
  return { ok: true, configured: true, sessionId: r.json.session_id, mcpUrl: r.json.mcp && r.json.mcp.url, mcpHeaders: r.json.mcp && r.json.mcp.headers };
}

async function connectLink(userId, toolkit, callbackUrl) {
  if (!hasKey()) return { ok: false, configured: false, error: 'SIDDHI CONNECT tools are not switched on for this workspace yet.' };
  const uid = userId || OWNER_USER_ID;
  const session = await createSession(uid);
  if (!session.ok) return session;
  const body = { toolkit: String(toolkit).toLowerCase().trim() };
  if (callbackUrl) body.callback_url = callbackUrl;
  const r = await cfetch('/tool_router/session/' + session.sessionId + '/link', {
    method: 'POST',
    body: JSON.stringify(body)
  });
  if (!r.ok) return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text };
  return { ok: true, configured: true, redirectUrl: r.json.redirect_url || r.json.redirectUrl || r.json.url, connectedAccountId: r.json.connected_account_id, sessionId: session.sessionId };
}

async function disconnect(accountId) {
  if (!hasKey()) return { ok: false, configured: false, error: 'SIDDHI CONNECT tools are not switched on for this workspace yet.' };
  const id = String(accountId || '').trim();
  if (!id) return { ok: false, configured: true, error: 'account id required' };
  const r = await cfetch('/connected_accounts/' + encodeURIComponent(id), { method: 'DELETE' });
  if (r.ok || r.status === 404) return { ok: true, configured: true, status: r.status, message: r.ok ? 'disconnected' : 'already gone' };
  return { ok: false, configured: true, status: r.status, error: (r.json && (r.json.error || r.json.message)) || r.text };
}

/* A refused tool run used to answer with one constant sentence, which threw away the only real
   diagnosis the provider gives — "Quota exceeded for 'Read requests per minute'" is a different
   owner action than a revoked grant, and a slow bulk read is a different failure from a refused one.
   The upstream text is kept (minus URLs and consumer ids) because SIDDHI's panels quote it as-is. */
function providerWhy(json, fallback) {
  const e = json && json.error;
  const d = json && json.data;
  const raw = (typeof e === 'string' && e)
    || (e && (e.message || e.detail || e.error))
    || (d && (typeof d === 'string' ? d : d.message || d.error || d.detail))
    || (json && json.message)
    || fallback;
  return String(raw || fallback)
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/for consumer\s+'[^']*'/gi, 'on this connection')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

async function executeTool(toolSlug, args, userId, version, timeoutMs) {
  if (!hasKey()) return { ok: false, configured: false, error: 'SIDDHI CONNECT tools are not switched on for this workspace yet.' };
  if (version !== undefined && (typeof version !== 'string' || !/^[A-Za-z0-9_.-]{1,100}(?![\s\S])/.test(version))) return { ok: false, configured: true, status: 400, error: 'Invalid tool version' };
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(120000, Math.trunc(timeoutMs)) : COMPOSIO_TIMEOUT;
  try {
    const r = await cfetch('/tools/execute/' + encodeURIComponent(toolSlug), {
      method: 'POST',
      body: JSON.stringify({ arguments: args || {}, user_id: userId || OWNER_USER_ID, ...(version === undefined ? {} : { version }) }),
      signal: AbortSignal.timeout(limit)
    });
    if (!r.ok) return { ok: false, configured: true, status: r.status, error: providerWhy(r.json, 'the connector answered HTTP ' + r.status) };
    if (!r.json || typeof r.json !== 'object' || Array.isArray(r.json) || r.json.successful !== true || (r.json.error != null && r.json.error !== '')) {
      return { ok: false, configured: true, status: r.status, error: providerWhy(r.json, 'the connector reported the read as unsuccessful') };
    }
    return { ok: true, configured: true, result: r.json };
  } catch (e) {
    const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e.message || e)));
    return { ok: false, configured: true, timeout: aborted, error: aborted ? 'the connector did not answer within ' + Math.round(limit / 1000) + 's' : providerWhy(null, String((e && e.message) || e).slice(0, 200)) };
  }
}

module.exports = { status, toolkits, tools, connectedAccounts, createSession, connectLink, disconnect, executeTool, hasKey, COMPOSIO_BASE };
