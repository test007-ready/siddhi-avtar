'use strict';
const crypto = require('crypto');
const SESSION_MS = 8 * 60 * 60 * 1000;
const OWNER_ID = 'owner';
const VALID_ROLES = new Set(['super_admin', 'admin', 'operator', 'viewer']);
const APPROVER_ROLES = new Set(['super_admin', 'admin']);
const READ_SERVICE_PATHS = new Set([
  '/api/agent/run', '/api/agent/runs', '/api/connect/catalog', '/api/connect/state',
  '/api/pulse', '/api/employees', '/api/assignments', '/api/assignments/all',
  '/api/reports', '/api/governor', '/api/agents/vitals'
]);

function hash(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
function equal(left, right) { return crypto.timingSafeEqual(Buffer.from(hash(left), 'hex'), Buffer.from(hash(right), 'hex')); }
function sqlStr(v) { return String(v == null ? '' : v).replace(/'/g, "''"); }

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  if (!/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hex)) return false;
  try {
    const expected = Buffer.from(hex, 'hex');
    const derived = crypto.scryptSync(String(password), salt, 64);
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch { return false; }
}

function createOwnerAuth({ q, basic, hookToken, edgeSecret, operationHash, readBody, now = Date.now }) {
  if (edgeSecret && edgeSecret.length < 32) throw new Error('VPS_API_SECRET must contain at least 32 characters.');
  const configured = !!(basic && hookToken);
  const key = configured ? crypto.createHmac('sha256', hookToken).update('siddhi-owner-session|' + basic).digest() : Buffer.alloc(32);
  const keyId = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  const cache = new Map(), attempts = new Map(), signupAttempts = new Map();
  let schemaPromise = null;

  function loopback(req) { return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket && req.socket.remoteAddress); }
  function host(req) {
    try {
      const value = new URL('https://' + String(req.headers.host || ''));
      if (value.username || value.password || value.pathname !== '/' || value.search || value.hash) return null;
      return value;
    } catch { return null; }
  }
  function local(req) {
    const value = host(req);
    return !!value && loopback(req) && ['localhost', '127.0.0.1', '[::1]'].includes(value.hostname);
  }
  function edgeAccepted(req) {
    if (loopback(req)) return true;
    if (!edgeSecret || edgeSecret.length < 32) return false;
    const value = String(req.headers['x-siddhi-edge'] || '');
    return value.length <= 256 && equal(value, edgeSecret);
  }
  function cookieName(req) { return local(req) ? 'siddhi_owner_dev' : '__Host-siddhi-owner'; }
  function token(req) {
    const cookies = String(req.headers.cookie || '');
    if (cookies.length > 8192) return null;
    const matches = cookies.split(';').map(item => item.trim()).filter(item => item.startsWith(cookieName(req) + '='));
    if (matches.length !== 1) return null;
    const value = matches[0].slice(cookieName(req).length + 1);
    return /^[A-Za-z0-9_-]{43}(?![\s\S])/.test(value) ? value : null;
  }
  function originOk(req) {
    try {
      const requestHost = host(req), origin = new URL(String(req.headers.origin || ''));
      return !!requestHost && origin.host === requestHost.host && !origin.username && !origin.password
        && origin.pathname === '/' && !origin.search && !origin.hash
        && (origin.protocol === 'https:' || (origin.protocol === 'http:' && local(req)));
    } catch { return false; }
  }
  function parseBasicHeader(req) {
    const header = String(req.headers.authorization || '');
    if (header.length > 4096 || !/^Basic [A-Za-z0-9+/]+=*$/.test(header)) return null;
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const idx = decoded.indexOf(':');
    if (idx <= 0) return null;
    return { raw: decoded, identifier: decoded.slice(0, idx).trim(), password: decoded.slice(idx + 1) };
  }
  function basicOk(req) {
    const parsed = parseBasicHeader(req);
    if (!configured || !parsed) return false;
    return equal(parsed.raw, basic);
  }
  function csrf(value) { return crypto.createHmac('sha256', key).update('csrf|' + value).digest('base64url'); }
  function cookie(req, value, maxAge) {
    return cookieName(req) + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge + (local(req) ? '' : '; Secure');
  }

  async function schema() {
    if (!schemaPromise) {
      const rootUsername = (String(basic || 'owner').split(':')[0] || 'owner').toLowerCase().slice(0, 40);
      const rootEmail = rootUsername.includes('@') ? rootUsername : 'ceo@kalki-intelligence.in';
      schemaPromise = q(`create table if not exists siddhi_owner_sessions (
        token_hash char(64) primary key, owner_id text not null, key_id char(16) not null,
        expires_at timestamptz not null, revoked_at timestamptz, created_at timestamptz default now())`)
        .then(() => q(`create table if not exists siddhi_owner_operation_claims (
          staged_id bigint primary key, token_hash char(64) not null, claimed_at timestamptz default now())`))
        .then(() => q(`create table if not exists siddhi_users (
          id text primary key,
          email text not null unique,
          username text not null unique,
          display_name text not null,
          password_hash text not null,
          role text not null default 'operator',
          status text not null default 'pending',
          workspace_id text not null default 'default',
          composio_user_id text,
          zernio_profile_id text,
          approved_by text,
          approved_at timestamptz,
          last_login_at timestamptz,
          created_at timestamptz default now())`))
        .then(() => q(`alter table siddhi_owner_sessions add column if not exists user_id text`))
        .then(() => q(`alter table siddhi_owner_sessions add column if not exists role text default 'super_admin'`))
        .then(() => q(`alter table siddhi_owner_sessions add column if not exists workspace_id text default 'default'`))
        .then(() => q(`insert into siddhi_users (id, email, username, display_name, password_hash, role, status, workspace_id, composio_user_id, approved_by, approved_at)
          values ('owner', '${sqlStr(rootEmail)}', '${sqlStr(rootUsername)}', 'Nikhil Singh (Super Admin)', 'env:basic', 'super_admin', 'active', 'default', 'siddhi-owner', 'system', now())
          on conflict (id) do nothing`))
        .then(() => q(`do $$ begin
          if exists (select 1 from pg_roles where rolname = 'siddhi_anon') then
            revoke all on siddhi_users, siddhi_owner_sessions, siddhi_owner_operation_claims from siddhi_anon;
          end if;
        end $$`).catch(() => {}))
        .catch(error => { schemaPromise = null; throw error; });
    }
    return schemaPromise;
  }

  function buildUserSummary(row) {
    const role = VALID_ROLES.has(row.role) ? row.role : 'operator';
    return {
      id: row.id,
      email: row.email,
      username: row.username,
      displayName: row.displayName,
      role,
      workspaceId: row.workspaceId || 'default',
      canApprove: APPROVER_ROLES.has(role),
      isAdmin: APPROVER_ROLES.has(role),
      isSuperAdmin: role === 'super_admin',
    };
  }

  async function session(req, fresh = false) {
    if (!configured) return { ok: false, status: 503, error: 'Owner sign-in is not configured.' };
    const value = token(req);
    if (!value) return { ok: false, status: 401, error: 'Sign in to your workspace.' };
    const digest = hash(value), saved = cache.get(digest);
    if (!fresh && saved && saved.cacheUntil > now() && saved.expiresAt > now()) return { ...saved, token: value };
    try {
      await schema();
      const row = String(await q(`select s.owner_id||chr(30)||extract(epoch from s.expires_at)::bigint||chr(30)||coalesce(nullif(s.user_id,''),s.owner_id)||chr(30)||coalesce(u.role,s.role,'super_admin')||chr(30)||coalesce(u.status,'active')||chr(30)||coalesce(u.workspace_id,s.workspace_id,'default')||chr(30)||coalesce(u.display_name,'Nikhil Singh (Super Admin)')||chr(30)||coalesce(u.email,'')||chr(30)||coalesce(u.username,'owner')
        from siddhi_owner_sessions s left join siddhi_users u on u.id = coalesce(nullif(s.user_id,''), s.owner_id)
        where s.token_hash='${digest}' and s.key_id='${keyId}' and s.revoked_at is null and s.expires_at>now()`)).trim().split('\n')[0];
      const fields = row.split('\x1e'), expiresAt = Number(fields[1]) * 1000;
      const userStatus = fields[4] || 'active';
      if (!fields[0] || !Number.isFinite(expiresAt) || expiresAt <= now() || userStatus !== 'active') {
        cache.delete(digest);
        return { ok: false, status: 401, error: userStatus === 'suspended' ? 'Account suspended.' : 'Sign in to your workspace.' };
      }
      const user = buildUserSummary({
        id: fields[2] || OWNER_ID,
        role: fields[3] || 'super_admin',
        workspaceId: fields[5] || 'default',
        displayName: fields[6] || 'Nikhil Singh (Super Admin)',
        email: fields[7] || '',
        username: fields[8] || 'owner',
      });
      const identity = {
        ok: true,
        ownerId: user.id === 'owner' ? OWNER_ID : user.id,
        userId: user.id,
        role: user.role,
        workspaceId: user.workspaceId,
        canApprove: user.canApprove,
        isAdmin: user.isAdmin,
        isSuperAdmin: user.isSuperAdmin,
        user,
        authType: 'session',
        expiresAt,
        cacheUntil: now() + 1000
      };
      if (cache.size >= 256) cache.delete(cache.keys().next().value);
      cache.set(digest, identity);
      return { ...identity, token: value };
    } catch { cache.delete(digest); return { ok: false, status: 503, error: 'Owner session verification is unavailable.' }; }
  }

  function canonicalApiPath(value) {
    const path = String(value || '').split('?')[0];
    return path.startsWith('/api/v2/') ? '/api/' + path.slice('/api/v2/'.length) : path;
  }

  function issueOperation(op) {
    const path = canonicalApiPath(op.path);
    if (!configured || typeof operationHash !== 'function' || !Number.isSafeInteger(op.id) || op.id <= 0
      || op.method !== 'POST' || !path.startsWith('/api/') || /^\/api\/(?:owner|staged|rag|admin)(?:\/|$)/.test(path)) throw new Error('Unsupported internal operation.');
    const payload = Buffer.from(JSON.stringify({ id: op.id, method: op.method, path: op.path, action: String(op.action || ''), hash: operationHash(op.method, op.path, op.body, op.action), iat: now(), exp: now() + 60000 })).toString('base64url');
    return payload + '.' + crypto.createHmac('sha256', key).update('operation|' + payload).digest('base64url');
  }

  async function authorizeOperation(req) {
    const fail = (status, error) => ({ ok: false, status, error });
    const value = String(req.headers['x-siddhi-operation'] || '');
    if (!configured || !loopback(req) || req.headers.origin || value.length > 4096 || typeof readBody !== 'function' || typeof operationHash !== 'function') return fail(403, 'Internal operation authorization was not accepted.');
    let claims;
    try {
      const parts = value.split('.');
      if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return fail(403, 'Invalid operation capability.');
      const expected = crypto.createHmac('sha256', key).update('operation|' + parts[0]).digest('base64url');
      if (!equal(parts[1], expected)) return fail(403, 'Invalid operation capability.');
      claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      const path = canonicalApiPath(claims.path);
      if (!Number.isSafeInteger(claims.id) || claims.id <= 0 || claims.method !== 'POST' || req.method !== claims.method || req.url !== claims.path
        || !path.startsWith('/api/') || /^\/api\/(?:owner|staged|rag|admin)(?:\/|$)/.test(path)
        || typeof claims.action !== 'string' || !/^[a-f0-9]{64}$/.test(claims.hash) || !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)
        || claims.iat > now() || claims.exp <= now() || claims.exp <= claims.iat || claims.exp - claims.iat > 60000) return fail(403, 'Expired or mismatched operation capability.');
    } catch { return fail(403, 'Invalid operation capability.'); }
    try {
      const raw = await readBody(req, 64 * 1024), body = JSON.parse(raw);
      if (operationHash(req.method, req.url, body, claims.action) !== claims.hash) return fail(409, 'The approved operation payload changed.');
      await schema();
      const row = String(await q(`select json_build_object('method',method,'path',path,'body',coalesce(body,'{}'::jsonb),'action',coalesce(action,''),'status',status)::text from siddhi_staged_ops where id=${claims.id}`)).trim();
      const op = JSON.parse(row);
      if (op.status !== 'executing' || operationHash(op.method, op.path, op.body, op.action) !== claims.hash) return fail(409, 'The operation is not eligible for execution.');
      if (claims.exp <= now()) return fail(403, 'The operation capability expired.');
      const claimed = String(await q(`with eligible as (select id from siddhi_staged_ops where id=${claims.id} and status='executing' and method='POST' and path='${sqlStr(req.url)}' and coalesce(action,'')='${sqlStr(claims.action)}' and coalesce(body,'{}'::jsonb)='${sqlStr(JSON.stringify(body))}'::jsonb for update), claimed as (insert into siddhi_owner_operation_claims(staged_id,token_hash) select id,'${hash(value)}' from eligible on conflict (staged_id) do nothing returning staged_id) select staged_id from claimed`)).trim();
      if (Number(claimed) !== claims.id) return fail(409, 'This operation has already been handled or changed.');
      if (claims.exp <= now()) return fail(403, 'The operation capability expired.');
      req.ownerRawBody = raw;
      return { ok: true, ownerId: 'operation', authType: 'operation', canApprove: false, isAdmin: false, isSuperAdmin: false, role: 'operation', stagedId: claims.id };
    } catch { return fail(503, 'Internal operation verification is unavailable.'); }
  }

  async function authorize(req) {
    if (req.headers['x-siddhi-operation']) return authorizeOperation(req);
    if (!edgeAccepted(req)) return { ok: false, status: 403, error: 'This access path is not authorized.' };
    const rawPath = String(req.url || '').split('?')[0];
    const path = rawPath.startsWith('/api/v2/') ? '/api/' + rawPath.slice('/api/v2/'.length) : rawPath;
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (configured && loopback(req) && equal(String(req.headers['x-siddhi-internal'] || ''), hookToken)) {
      if ((read && READ_SERVICE_PATHS.has(path)) || (req.method === 'POST' && path === '/api/agent/run')) {
        return { ok: true, ownerId: 'system', userId: 'system', role: 'system', authType: 'service', canApprove: false, isAdmin: false, isSuperAdmin: false };
      }
      return { ok: false, status: 403, error: 'Internal workers cannot authorize this operation.' };
    }
    if (basicOk(req)) {
      if (!read && !originOk(req)) return { ok: false, status: 403, error: 'Same-origin authorization is required.' };
      return {
        ok: true, ownerId: OWNER_ID, userId: 'owner', role: 'super_admin', workspaceId: 'default',
        authType: 'basic', canApprove: true, isAdmin: true, isSuperAdmin: true,
        user: { id: 'owner', email: 'ceo@kalki-intelligence.in', username: 'owner', displayName: 'Nikhil Singh (Super Admin)', role: 'super_admin', workspaceId: 'default', canApprove: true, isAdmin: true, isSuperAdmin: true }
      };
    }
    const identity = await session(req, !read);
    if (!identity.ok) return identity;
    if (!read && (!originOk(req) || !equal(String(req.headers['x-csrf-token'] || ''), csrf(identity.token)))) {
      return { ok: false, status: 403, error: 'This action could not be authorized. Refresh the workspace.' };
    }
    if (!read && identity.role === 'viewer') {
      return { ok: false, status: 403, error: 'Viewer accounts are read-only. Request operator or admin access from the Super Admin.' };
    }
    return identity;
  }

  async function handleAdmin(req, res, json, path) {
    const identity = await authorize(req);
    if (!identity.ok) { json(res, identity.status || 401, { error: identity.error || 'Sign in required.' }); return true; }
    if (!identity.isAdmin) { json(res, 403, { error: 'Admin or Super Admin access is required.' }); return true; }
    await schema();
    if (path === '/api/admin/users' && req.method === 'GET') {
      const raw = String(await q(`select json_build_object(
        'id', u.id, 'email', u.email, 'username', u.username, 'displayName', u.display_name,
        'role', u.role, 'status', u.status, 'workspaceId', u.workspace_id,
        'composioUserId', u.composio_user_id, 'zernioProfileId', u.zernio_profile_id,
        'approvedBy', u.approved_by, 'approvedAt', u.approved_at,
        'lastLoginAt', u.last_login_at, 'createdAt', u.created_at,
        'activeSessions', (select count(*) from siddhi_owner_sessions s where coalesce(nullif(s.user_id,''),s.owner_id)=u.id and s.revoked_at is null and s.expires_at>now())
      )::text from siddhi_users u order by (u.role='super_admin') desc, (u.status='pending') desc, u.created_at desc`)).trim();
      const users = raw ? raw.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
      const pending = users.filter(u => u.status === 'pending').length;
      const active = users.filter(u => u.status === 'active').length;
      json(res, 200, { ok: true, users, counts: { total: users.length, active, pending, suspended: users.filter(u => u.status === 'suspended').length }, actor: identity.user });
      return true;
    }
    if (req.method !== 'POST') { json(res, 405, { error: 'Method not allowed.' }); return true; }
    if (typeof readBody !== 'function') { json(res, 500, { error: 'Body reader unavailable.' }); return true; }
    let body;
    try { body = JSON.parse(await readBody(req, 16 * 1024)); } catch { json(res, 400, { error: 'Invalid JSON request body.' }); return true; }
    if (path === '/api/admin/users/create') {
      const email = String(body.email || '').trim().toLowerCase();
      const username = String(body.username || '').trim().toLowerCase();
      const displayName = String(body.displayName || '').trim();
      const password = String(body.password || '');
      const role = VALID_ROLES.has(body.role) ? body.role : 'operator';
      const workspaceId = String(body.workspaceId || 'default').trim().slice(0, 64) || 'default';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) { json(res, 400, { error: 'Valid email is required.' }); return true; }
      if (!/^[a-z0-9_.-]{3,40}$/.test(username)) { json(res, 400, { error: 'Username must be 3-40 chars (lowercase letters, numbers, . _ -).' }); return true; }
      if (displayName.length < 2 || displayName.length > 80) { json(res, 400, { error: 'Display name must be 2-80 characters.' }); return true; }
      if (password.length < 10 || password.length > 200) { json(res, 400, { error: 'Password must be at least 10 characters.' }); return true; }
      if (APPROVER_ROLES.has(role) && !identity.isSuperAdmin) { json(res, 403, { error: 'Only the Super Admin can create Admin or Super Admin accounts.' }); return true; }
      const id = crypto.randomUUID();
      const pwHash = hashPassword(password);
      try {
        await q(`insert into siddhi_users (id, email, username, display_name, password_hash, role, status, workspace_id, composio_user_id, approved_by, approved_at)
          values ('${sqlStr(id)}', '${sqlStr(email)}', '${sqlStr(username)}', '${sqlStr(displayName)}', '${sqlStr(pwHash)}', '${sqlStr(role)}', 'active', '${sqlStr(workspaceId)}', 'siddhi-${sqlStr(username)}', '${sqlStr(identity.userId)}', now())`);
        await q(`insert into siddhi_heal_log(node, action, detail) values ('auth', 'user-create', '${sqlStr(identity.userId)} created ${sqlStr(username)} (${sqlStr(role)})')`).catch(() => {});
        json(res, 201, { ok: true, user: { id, email, username, displayName, role, status: 'active', workspaceId } });
      } catch (e) {
        const msg = String(e && e.message || '');
        json(res, /unique|duplicate/i.test(msg) ? 409 : 500, { error: /unique|duplicate/i.test(msg) ? 'Email or username already exists.' : 'Could not create account.' });
      }
      return true;
    }
    if (path === '/api/admin/users/action') {
      const userId = String(body.userId || '').trim();
      const action = String(body.action || '').trim();
      if (!userId || userId === 'owner') { json(res, 400, { error: 'Root Super Admin account cannot be modified here.' }); return true; }
      if (userId === identity.userId && (action === 'suspend' || action === 'delete')) { json(res, 400, { error: 'You cannot suspend or delete your own active account.' }); return true; }
      const existingRaw = String(await q(`select role||chr(30)||status||chr(30)||username from siddhi_users where id='${sqlStr(userId)}'`)).trim().split('\n')[0];
      if (!existingRaw) { json(res, 404, { error: 'User not found.' }); return true; }
      const [targetRole, , targetUsername] = existingRaw.split('\x1e');
      if (APPROVER_ROLES.has(targetRole) && !identity.isSuperAdmin) { json(res, 403, { error: 'Only the Super Admin can manage Admin accounts.' }); return true; }
      if (action === 'approve' || action === 'activate') {
        const nextRole = body.role && VALID_ROLES.has(body.role) ? body.role : targetRole;
        if (APPROVER_ROLES.has(nextRole) && !identity.isSuperAdmin) { json(res, 403, { error: 'Only the Super Admin can assign Admin roles.' }); return true; }
        await q(`update siddhi_users set status='active', role='${sqlStr(nextRole)}', approved_by='${sqlStr(identity.userId)}', approved_at=now() where id='${sqlStr(userId)}'`);
        await q(`insert into siddhi_heal_log(node, action, detail) values ('auth', 'user-${sqlStr(action)}', '${sqlStr(identity.userId)} approved ${sqlStr(targetUsername)} as ${sqlStr(nextRole)}')`).catch(() => {});
        json(res, 200, { ok: true, status: 'active', role: nextRole });
      } else if (action === 'suspend') {
        await q(`update siddhi_users set status='suspended' where id='${sqlStr(userId)}'`);
        await q(`update siddhi_owner_sessions set revoked_at=now() where coalesce(nullif(user_id,''),owner_id)='${sqlStr(userId)}' and revoked_at is null`);
        cache.clear();
        await q(`insert into siddhi_heal_log(node, action, detail) values ('auth', 'user-suspend', '${sqlStr(identity.userId)} suspended ${sqlStr(targetUsername)}')`).catch(() => {});
        json(res, 200, { ok: true, status: 'suspended' });
      } else if (action === 'set_role') {
        const nextRole = String(body.role || '');
        if (!VALID_ROLES.has(nextRole)) { json(res, 400, { error: 'Invalid role.' }); return true; }
        if (APPROVER_ROLES.has(nextRole) && !identity.isSuperAdmin) { json(res, 403, { error: 'Only the Super Admin can promote to Admin or Super Admin.' }); return true; }
        await q(`update siddhi_users set role='${sqlStr(nextRole)}' where id='${sqlStr(userId)}'`);
        await q(`update siddhi_owner_sessions set role='${sqlStr(nextRole)}' where coalesce(nullif(user_id,''),owner_id)='${sqlStr(userId)}' and revoked_at is null`);
        cache.clear();
        await q(`insert into siddhi_heal_log(node, action, detail) values ('auth', 'user-role', '${sqlStr(identity.userId)} set ${sqlStr(targetUsername)} role=${sqlStr(nextRole)}')`).catch(() => {});
        json(res, 200, { ok: true, role: nextRole });
      } else if (action === 'revoke_sessions') {
        await q(`update siddhi_owner_sessions set revoked_at=now() where coalesce(nullif(user_id,''),owner_id)='${sqlStr(userId)}' and revoked_at is null`);
        cache.clear();
        await q(`insert into siddhi_heal_log(node, action, detail) values ('auth', 'user-revoke-sessions', '${sqlStr(identity.userId)} revoked sessions for ${sqlStr(targetUsername)}')`).catch(() => {});
        json(res, 200, { ok: true });
      } else if (action === 'delete') {
        if (!identity.isSuperAdmin) { json(res, 403, { error: 'Only the Super Admin can delete accounts.' }); return true; }
        await q(`update siddhi_owner_sessions set revoked_at=now() where coalesce(nullif(user_id,''),owner_id)='${sqlStr(userId)}' and revoked_at is null`);
        await q(`delete from siddhi_users where id='${sqlStr(userId)}'`);
        cache.clear();
        await q(`insert into siddhi_heal_log(node, action, detail) values ('auth', 'user-delete', '${sqlStr(identity.userId)} deleted ${sqlStr(targetUsername)}')`).catch(() => {});
        json(res, 200, { ok: true, deleted: true });
      } else {
        json(res, 400, { error: 'Unknown admin user action.' });
      }
      return true;
    }
    return false;
  }

  async function handle(req, res, json) {
    const path = String(req.url || '').split('?')[0];
    if (path.startsWith('/api/admin/users')) {
      res.setHeader('Cache-Control', 'no-store');
      if (!edgeAccepted(req)) { json(res, 403, { error: 'This access path is not authorized.' }); return true; }
      if (req.method === 'POST' && !originOk(req)) { json(res, 403, { error: 'Open the workspace on its secure origin.' }); return true; }
      return await handleAdmin(req, res, json, path);
    }
    if (!['/api/owner/session', '/api/owner/login', '/api/owner/logout', '/api/owner/signup'].includes(path)) return false;
    res.setHeader('Cache-Control', 'no-store');
    if (!edgeAccepted(req)) { json(res, 403, { error: 'This access path is not authorized.' }); return true; }
    if (path === '/api/owner/session') {
      if (req.method !== 'GET') { json(res, 405, { error: 'Session status requires GET.' }); return true; }
      const identity = await session(req, true);
      if (identity.status === 503) json(res, 503, { authenticated: false, error: identity.error });
      else json(res, 200, identity.ok ? { authenticated: true, ownerId: identity.ownerId, user: identity.user, csrfToken: csrf(identity.token), expiresAt: new Date(identity.expiresAt).toISOString() } : { authenticated: false });
      return true;
    }
    if (req.method !== 'POST') { json(res, 405, { error: 'This owner action requires POST.' }); return true; }
    if (!originOk(req)) { json(res, 403, { error: 'Open the workspace on its secure origin.' }); return true; }

    if (path === '/api/owner/signup') {
      if (!configured) { json(res, 503, { error: 'Account creation is not configured.' }); return true; }
      const address = String(req.socket && req.socket.remoteAddress || 'unknown');
      const failed = signupAttempts.get(address);
      if (failed && failed.until > now() && failed.count >= 5) { json(res, 429, { error: 'Too many signup requests. Try again later.' }); return true; }
      if (signupAttempts.size >= 256) signupAttempts.delete(signupAttempts.keys().next().value);
      signupAttempts.set(address, { count: failed && failed.until > now() ? failed.count + 1 : 1, until: now() + 15 * 60 * 1000 });
      if (typeof readBody !== 'function') { json(res, 500, { error: 'Body reader unavailable.' }); return true; }
      let body;
      try { body = JSON.parse(await readBody(req, 8 * 1024)); } catch { json(res, 400, { error: 'Invalid signup JSON.' }); return true; }
      const email = String(body.email || '').trim().toLowerCase();
      const username = String(body.username || '').trim().toLowerCase();
      const displayName = String(body.displayName || '').trim();
      const password = String(body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) { json(res, 400, { error: 'Enter a valid work email address.' }); return true; }
      if (!/^[a-z0-9_.-]{3,40}$/.test(username)) { json(res, 400, { error: 'Username must be 3-40 lowercase characters (letters, numbers, . _ -).' }); return true; }
      if (displayName.length < 2 || displayName.length > 80) { json(res, 400, { error: 'Full name must be 2-80 characters.' }); return true; }
      if (password.length < 10 || password.length > 200) { json(res, 400, { error: 'Password must be at least 10 characters.' }); return true; }
      try {
        await schema();
        const id = crypto.randomUUID();
        const pwHash = hashPassword(password);
        await q(`insert into siddhi_users (id, email, username, display_name, password_hash, role, status, workspace_id, composio_user_id)
          values ('${sqlStr(id)}', '${sqlStr(email)}', '${sqlStr(username)}', '${sqlStr(displayName)}', '${sqlStr(pwHash)}', 'operator', 'pending', 'default', 'siddhi-${sqlStr(username)}')`);
        await q(`insert into siddhi_reports (persona, kind, severity, title, body) values ('kalki', 'security', 'warn', 'New account request: ${sqlStr(displayName)} (${sqlStr(username)})', 'Email: ${sqlStr(email)} — awaiting Super Admin approval in Team & Access.')`).catch(() => {});
        await q(`insert into siddhi_heal_log(node, action, detail) values ('auth', 'signup-pending', 'signup pending approval: ${sqlStr(username)} (${sqlStr(email)})')`).catch(() => {});
        json(res, 201, { ok: true, pending: true, message: 'Account created! Awaiting Super Admin approval before workspace sign-in is enabled.' });
      } catch (e) {
        const msg = String(e && e.message || '');
        json(res, /unique|duplicate/i.test(msg) ? 409 : 503, { error: /unique|duplicate/i.test(msg) ? 'An account with this email or username already exists.' : 'Signup storage unavailable.' });
      }
      return true;
    }

    if (path === '/api/owner/login') {
      if (!configured) { json(res, 503, { error: 'Owner sign-in is not configured.' }); return true; }
      const address = String(req.socket && req.socket.remoteAddress || 'unknown');
      const failed = attempts.get(address);
      if (failed && failed.until > now() && failed.count >= 5) { json(res, 429, { error: 'Too many sign-in attempts. Try again later.' }); return true; }
      let authUser = null;
      if (basicOk(req)) {
        authUser = { id: 'owner', email: 'ceo@kalki-intelligence.in', username: 'owner', displayName: 'Nikhil Singh (Super Admin)', role: 'super_admin', status: 'active', workspaceId: 'default' };
      } else {
        const parsed = parseBasicHeader(req);
        if (parsed) {
          try {
            await schema();
            const ident = sqlStr(parsed.identifier.toLowerCase());
            const row = String(await q(`select id||chr(30)||email||chr(30)||username||chr(30)||display_name||chr(30)||password_hash||chr(30)||role||chr(30)||status||chr(30)||workspace_id from siddhi_users where (lower(email)='${ident}' or lower(username)='${ident}') and password_hash <> 'env:basic' limit 1`)).trim().split('\n')[0];
            if (row) {
              const p = row.split('\x1e');
              if (verifyPassword(parsed.password, p[4])) {
                if (p[6] === 'pending') { json(res, 403, { error: 'Your account is pending Super Admin approval.' }); return true; }
                if (p[6] === 'suspended') { json(res, 403, { error: 'Your account has been suspended by the Super Admin.' }); return true; }
                if (p[6] === 'active') {
                  authUser = { id: p[0], email: p[1], username: p[2], displayName: p[3], role: p[5], status: p[6], workspaceId: p[7] || 'default' };
                }
              }
            }
          } catch { json(res, 503, { error: 'Owner sign-in storage is unavailable.' }); return true; }
        }
      }
      if (!authUser) {
        if (attempts.size >= 256) attempts.delete(attempts.keys().next().value);
        attempts.set(address, { count: failed && failed.until > now() ? failed.count + 1 : 1, until: now() + 15 * 60 * 1000 });
        json(res, 401, { error: 'Sign-in was not accepted.' }); return true;
      }
      try {
        await schema();
        const userSummary = buildUserSummary(authUser);
        const value = crypto.randomBytes(32).toString('base64url'), digest = hash(value), expiresAt = new Date(now() + SESSION_MS).toISOString();
        const ownerIdValue = userSummary.id === 'owner' ? OWNER_ID : userSummary.id;
        await q(`insert into siddhi_owner_sessions (token_hash,owner_id,user_id,role,workspace_id,key_id,expires_at) values ('${digest}','${sqlStr(ownerIdValue)}','${sqlStr(userSummary.id)}','${sqlStr(userSummary.role)}','${sqlStr(userSummary.workspaceId)}','${keyId}','${expiresAt}')`);
        await q(`update siddhi_users set last_login_at=now() where id='${sqlStr(userSummary.id)}'`).catch(() => {});
        attempts.delete(address);
        res.setHeader('Set-Cookie', cookie(req, value, SESSION_MS / 1000));
        json(res, 200, { ok: true, authenticated: true, ownerId: ownerIdValue, user: userSummary, csrfToken: csrf(value), expiresAt });
      } catch { json(res, 503, { error: 'Owner sign-in storage is unavailable.' }); }
      return true;
    }

    const identity = await authorize(req);
    if (!identity.ok || identity.authType !== 'session') { json(res, identity.status || 401, { error: identity.error || 'A workspace session is required.' }); return true; }
    const value = token(req), digest = hash(value);
    try {
      await q(`update siddhi_owner_sessions set revoked_at=now() where token_hash='${digest}' and key_id='${keyId}' and revoked_at is null`);
      cache.delete(digest);
      res.setHeader('Set-Cookie', cookie(req, '', 0));
      json(res, 200, { ok: true, authenticated: false });
    } catch { json(res, 503, { error: 'Sign-out was not confirmed. Try again.' }); }
    return true;
  }

  function publicApi(path, method) {
    if (path === '/api/hooks/zernio') return String(method || '').toUpperCase() === 'POST';
    return ['/api/health', '/api/ready', '/api/waitlist', '/api/google/callback', '/api/connect/callback', '/api/owner/signup'].includes(path)
      || path.startsWith('/api/rag/') || path.startsWith('/api/whatsapp/media/');
  }

  return { authorize, handle, publicApi, originOk, issueOperation, configured };
}
module.exports = { createOwnerAuth };
