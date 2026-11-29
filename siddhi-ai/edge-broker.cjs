'use strict';

const fs = require('fs');
const http = require('http');

const GET_PATHS = new Set([
  '/api/owner/session', '/api/connect/catalog', '/api/connect/state', '/api/omni/accounts',
  '/api/omni/threads', '/api/omni/messages', '/api/omni/contacts', '/api/zernio/posts',
  '/api/crm/overview', '/api/crm/contacts', '/api/crm/deals', '/api/staged/list',
  '/api/agent/run', '/api/agent/runs', '/api/agent/history', '/api/agent/tools',
  '/api/pulse', '/api/body', '/api/reports', '/api/schedules', '/api/employees',
  '/api/assignments', '/api/assignments/all', '/api/governor', '/api/agents/vitals',
  '/api/workflows/catalog', '/api/brain/stats', '/api/brain/trace',
  '/api/crm/leads/stats', '/api/crm/sheets/state', '/api/crm/sheets/files', '/api/crm/sheets/tabs', '/api/crm/sheets/count',
  '/api/crm/sheets/job', '/api/crm/sheets/jobs', '/api/crm/campaigns', '/api/crm/campaign', '/api/crm/outreach/state',
  '/api/media/state', '/api/content/facts', '/api/content/jobs', '/api/analytics/summary',
  '/api/whatsapp/state', '/api/whatsapp/threads', '/api/whatsapp/messages', '/api/whatsapp/attachments', '/api/whatsapp/file', '/api/whatsapp/biz/state', '/api/whatsapp/biz/pricing', '/api/whatsapp/biz/library',
  '/api/tools/catalog', '/api/hooks/events', '/api/hooks/stats', '/api/hooks/health',
  /* Carried by lib/vps.ts but never by this file until now, so these controls reached the edge and died here
     as a generic 502. tests/edge-parity.test.mjs fails the frontend build if the two lists drift apart again. */
  '/api/crm/import/state', '/api/whatsapp/biz/setup', '/api/whatsapp/biz/templates'
]);
const POST_PATHS = new Set([
  '/api/owner/login', '/api/owner/logout', '/api/brain/chat', '/api/v2/agent/run',
  '/api/connect/start', '/api/connect/verify', '/api/connect/revoke', '/api/connect/credentials',
  '/api/staged/approve', '/api/staged/reject', '/api/staged/tweak',
  '/api/zernio/publish', '/api/omni/stage', '/api/compose/variants', '/api/email/send',
  '/api/crm/sheets/preview', '/api/crm/sheets/import', '/api/crm/sheets/job',
  '/api/crm/import/start', '/api/crm/import/batch', '/api/crm/import/end',
  '/api/crm/campaigns', '/api/crm/campaign', '/api/crm/autoreply', '/api/crm/outreach/pacing',
  '/api/media/image', '/api/media/video', '/api/content/brief',
  '/api/whatsapp/autopilot', '/api/whatsapp/send', '/api/whatsapp/media', '/api/whatsapp/read',
  '/api/whatsapp/typing', '/api/whatsapp/takeover', '/api/whatsapp/session', '/api/whatsapp/attachment',
  '/api/whatsapp/heal', '/api/whatsapp/upload/start', '/api/whatsapp/upload/chunk', '/api/whatsapp/upload/commit', '/api/whatsapp/biz/template', '/api/whatsapp/biz/trigger',
  '/api/tools/run', '/api/hooks/bind', '/api/hooks/unbind', '/api/hooks/test', '/api/hooks/redeliver', '/api/hooks/replay', '/api/hooks/zernio',
  '/api/whatsapp/open', '/api/whatsapp/biz/template-edit', '/api/whatsapp/biz/template-delete', '/api/whatsapp/biz/register'
]);

/* Provider deliveries are authenticated by an HMAC over the exact bytes the sender signed, so this one
   route must not be re-serialised on the way through: the caller hands the payload over base64 and it is
   decoded back to the original buffer here. The three signed headers are forwarded, nothing else is, and
   each is shape-checked first. The API verifies the signature itself — this channel only carries. */
const RAW_ROUTES = new Map([['/api/hooks/zernio', 600 * 1024]]);
const RAW_HEADERS = new Map([
  ['x-zernio-signature', /^[a-f0-9]{64}$/],
  ['x-late-signature', /^[a-f0-9]{64}$/],
  ['x-zernio-event', /^[a-z0-9_.-]{1,80}$/i],
  ['x-zernio-event-id', /^[A-Za-z0-9_-]{1,96}$/],
]);

/* Every control message on this channel is tiny, so the default body cap stays small and a stray huge
   POST fails closed. One exception: a browser-parsed CSV/XLSX import pushes batches of already-normalized
   rows here, and 500k leads can only travel as a few hundred fat batches. The cap is raised for exactly
   that route, and the route itself is on the same exact-match allowlist as everything else. */
const BULK_BODY_ROUTES = new Set(['/api/crm/import/batch']);
const DEFAULT_BODY_CAP = 64 * 1024;
const BULK_BODY_CAP = 3 * 1024 * 1024;
/* the JSON envelope around the body (session headers, path, flags) plus base64-free slack. A raw delivery
   arrives base64-encoded, so its slot is measured in encoded bytes: 4/3 of the payload ceiling plus slack. */
const RAW_STDIN_SLACK = 64 * 1024;
const RAW_MAX_ENCODED = Math.max(0, ...[...RAW_ROUTES.values()].map((n) => Math.ceil(n / 3) * 4)) + RAW_STDIN_SLACK;
const STDIN_CAP = Math.max(BULK_BODY_CAP + RAW_STDIN_SLACK, RAW_MAX_ENCODED);

function loadSecret() {
  const line = fs.readFileSync('/etc/siddhi-edge.env', 'utf8').split('\n').find(value => value.startsWith('VPS_API_SECRET='));
  const secret = line ? line.slice('VPS_API_SECRET='.length).replace(/^['"]|['"]$/g, '') : '';
  if (secret.length < 32) throw new Error('Edge capability is not configured.');
  return secret;
}

function cleanHeaders(input, path, method) {
  const headers = { host: 'edge.siddhi.local', origin: 'https://edge.siddhi.local', 'content-type': 'application/json', 'x-siddhi-edge': loadSecret() };
  if (path === '/api/owner/login' && method === 'POST') {
    const authorization = String(input.authorization || '');
    if (!/^Basic [A-Za-z0-9+/]+=*$/.test(authorization) || authorization.length > 4096) throw new Error('Invalid login authorization.');
    headers.authorization = authorization;
  } else {
    const cookie = String(input.cookie || '');
    if (cookie && !/^__Host-siddhi-owner=[A-Za-z0-9_-]{43}$/.test(cookie)) throw new Error('Invalid owner session.');
    if (cookie) headers.cookie = cookie;
    const csrf = String(input.csrf || '');
    if (csrf && !/^[A-Za-z0-9_-]{43}$/.test(csrf)) throw new Error('Invalid CSRF capability.');
    if (csrf) headers['x-csrf-token'] = csrf;
    if (path === '/api/staged/approve') headers['x-siddhi-v2'] = '1';
  }
  /* Signed delivery headers ride only on the raw routes, and only after a shape check. The API verifies the
     HMAC itself — this channel just carries what the sender signed. */
  if (RAW_ROUTES.has(path)) {
    const given = input.headers && typeof input.headers === 'object' ? input.headers : {};
    for (const [name, pattern] of RAW_HEADERS) {
      const value = String(given[name] || '');
      if (!value) continue;
      if (!pattern.test(value)) throw new Error('Delivery header is not a valid provider value.');
      headers[name] = value;
    }
  }
  return headers;
}

// undici fetch cannot override the Host header; the API origin gate requires the pinned edge host.
function loopback(path, method, headers, body, timeout) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: 3100,
      path,
      method,
      setHost: false,
      headers: Object.assign({}, headers, body === undefined ? {} : { 'content-length': Buffer.byteLength(body) })
    }, res => {
      const chunks = [];
      let length = 0;
      res.on('data', value => {
        length += value.length;
        if (length > 4 * 1024 * 1024) {
          res.destroy();
          reject(new Error('Response is too large.'));
          return;
        }
        chunks.push(value);
      });
      res.on('end', () => resolve({
        status: res.statusCode || 0,
        contentType: res.headers['content-type'] || 'application/json',
        setCookie: Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'].join(', ') : (res.headers['set-cookie'] || null),
        bytes: Buffer.concat(chunks)
      }));
      res.on('error', reject);
    });
    req.setTimeout(timeout, () => req.destroy(new Error('Request timed out.')));
    req.on('error', reject);
    req.end(body);
  });
}

async function main() {
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > STDIN_CAP) throw new Error('Request is too large.');
  }
  const request = JSON.parse(input || '{}');
  const method = String(request.method || '').toUpperCase();
  const path = String(request.path || '');
  const route = path.split('?')[0];
  if (!['GET', 'POST'].includes(method) || !/^\/api\/[A-Za-z0-9_/?&=.%:-]+$/.test(path) || path.length > 2048 || path.includes('//')) throw new Error('Unsupported request.');
  if ((method === 'GET' && !GET_PATHS.has(route)) || (method === 'POST' && !POST_PATHS.has(route))) throw new Error('Unsupported request.');
  const bodyCap = BULK_BODY_ROUTES.has(route) ? BULK_BODY_CAP : DEFAULT_BODY_CAP;
  const rawCap = RAW_ROUTES.has(route) ? Number(RAW_ROUTES.get(route)) : 0;
  let body;
  if (rawCap) {
    /* base64 keeps the payload inside the JSON envelope without the sender's bytes ever being re-encoded */
    const encoded = request.bodyB64 == null ? '' : String(request.bodyB64);
    if (encoded.length > Math.ceil(rawCap / 3) * 4 + 4) throw new Error('Delivery is too large.');
    const decoded = Buffer.from(encoded, 'base64');
    if (!decoded.length || decoded.length > rawCap) throw new Error('Delivery is not a valid payload.');
    body = decoded;
  } else {
    body = request.body == null ? '' : String(request.body);
    if (body.length > bodyCap) throw new Error('Request body is too large.');
  }
  const timeout = Math.max(1000, Math.min(90000, Number(request.timeout) || 30000));
  const response = await loopback(path, method, cleanHeaders(request, route, method), method === 'POST' ? body : undefined, timeout);
  process.stdout.write(JSON.stringify({
    status: response.status,
    contentType: response.contentType,
    setCookie: response.setCookie && /^__Host-siddhi-owner=[A-Za-z0-9_-]{43};/.test(response.setCookie) ? response.setCookie : null,
    body: response.bytes.toString('base64')
  }));
}

main().catch(() => {
  process.stdout.write(JSON.stringify({ status: 502, contentType: 'application/json', setCookie: null, body: Buffer.from(JSON.stringify({ error: 'The VPS request could not be completed.' })).toString('base64') }));
  process.exitCode = 1;
});
