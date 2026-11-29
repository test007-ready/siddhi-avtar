'use strict';
/* SIDDHI Self-Healing & Diagnostics Engine
   Observes every active internal container + external managed gateway (Zernio, Composio, OmniRoute),
   records latency + consecutive failures, requests restarts via /var/watchdog/REQUESTS on 3 strikes,
   and exposes live telemetry to both agents and the Business OS UI. */
const fs = require('fs');

const RESTART_ALLOWLIST = new Set([
  'siddhi-ai', 'siddhi-api', 'siddhi-pg', 'siddhi-n8n',
  'siddhi-postgrest', 'siddhi-steel', 'siddhi-omniroute'
]);

function createSelfHeal({ q, port, omniUrl, n8nUrl, steelUrl, zernio, composio, redis, llm }) {
  const fails = new Map();
  let lastSnapshot = null;

  async function probeHttp(key, label, url, node, autoRestart, opts = {}) {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { headers: opts.headers || {}, signal: AbortSignal.timeout(opts.timeoutMs || 5000) });
      const latencyMs = Date.now() - t0;
      const ok = opts.acceptAny2xx3xx ? r.status < 400 : r.ok;
      return { key, label, node, autoRestart, ok, status: r.status, latencyMs, checkedAt: new Date().toISOString() };
    } catch (e) {
      return {
        key, label, node, autoRestart, ok: false, status: 0, latencyMs: Date.now() - t0,
        error: String(e && e.message || e).slice(0, 140), checkedAt: new Date().toISOString()
      };
    }
  }

  async function runTick(options = {}) {
    const manual = options.manual === true;
    const checks = await Promise.all([
      probeHttp('api', 'Siddhi Control Plane', `http://127.0.0.1:${port}/api/health`, 'siddhi-api', true),
      probeHttp('omniroute', 'OmniRoute LLM Gateway', `${omniUrl}/api/health`, 'siddhi-omniroute', true),
      probeHttp('n8n', 'n8n Workflow Engine', `${n8nUrl}/healthz`, 'siddhi-n8n', true),
      probeHttp('steel', 'Steel Agent Browser', `${steelUrl}/v1/sessions`, 'siddhi-steel', true),
      probeHttp('postgrest', 'PostgREST API', 'http://siddhi-postgrest:3000/', 'siddhi-postgrest', true, { acceptAny2xx3xx: true }),
      (async () => {
        const t0 = Date.now();
        try {
          const ok = String(await q('select 1')).trim().startsWith('1');
          return { key: 'postgres', label: 'PostgreSQL 16', node: 'siddhi-pg', autoRestart: false, ok, status: ok ? 200 : 500, latencyMs: Date.now() - t0, checkedAt: new Date().toISOString() };
        } catch (e) {
          return { key: 'postgres', label: 'PostgreSQL 16', node: 'siddhi-pg', autoRestart: false, ok: false, status: 0, latencyMs: Date.now() - t0, error: String(e.message).slice(0, 120), checkedAt: new Date().toISOString() };
        }
      })(),
      (async () => {
        const r = await redis.ping();
        return { key: 'redis', label: 'Redis Fast Cache', node: 'siddhi-redis', autoRestart: false, ok: !!r.ok, status: r.ok ? 200 : 0, latencyMs: r.latency_ms || 0, error: r.error, checkedAt: new Date().toISOString() };
      })(),
      (async () => {
        const t0 = Date.now();
        try {
          const st = await zernio.status();
          return { key: 'zernio', label: 'Zernio Social/Inbox Gateway', node: 'external:zernio', autoRestart: false, configured: !!st.configured, ok: !st.configured ? false : !!st.reachable, status: st.reachable ? 200 : 503, latencyMs: Date.now() - t0, error: st.error || st.note, checkedAt: new Date().toISOString() };
        } catch (e) {
          return { key: 'zernio', label: 'Zernio Social/Inbox Gateway', node: 'external:zernio', autoRestart: false, ok: false, status: 0, latencyMs: Date.now() - t0, error: String(e.message).slice(0, 120), checkedAt: new Date().toISOString() };
        }
      })(),
      (async () => {
        const t0 = Date.now();
        try {
          const st = await composio.status();
          return { key: 'composio', label: 'Composio MCP Toolkits', node: 'external:composio', autoRestart: false, configured: !!st.configured, ok: !st.configured ? false : !!st.reachable, status: st.reachable ? 200 : 503, latencyMs: Date.now() - t0, error: st.error || st.note, checkedAt: new Date().toISOString() };
        } catch (e) {
          return { key: 'composio', label: 'Composio MCP Toolkits', node: 'external:composio', autoRestart: false, ok: false, status: 0, latencyMs: Date.now() - t0, error: String(e.message).slice(0, 120), checkedAt: new Date().toISOString() };
        }
      })(),
    ]);

    for (const c of checks) {
      if (c.ok) { fails.set(c.key, 0); c.consecutiveFails = 0; continue; }
      const next = (fails.get(c.key) || 0) + (manual ? 0 : 1);
      fails.set(c.key, next);
      c.consecutiveFails = next;
      if (!manual && c.autoRestart && RESTART_ALLOWLIST.has(c.node) && next === 3) {
        try {
          await q(`insert into siddhi_heal_log(node, action, detail) values ('${c.node}', 'healthcheck-fail', 'self-heal tick: 3 consecutive HTTP failures for ${c.key} — restart requested')`);
        } catch {}
        try {
          fs.appendFileSync('/var/watchdog/REQUESTS', `restart ${c.node} ${new Date().toISOString()}\n`);
        } catch {}
      }
    }

    lastSnapshot = {
      checkedAt: new Date().toISOString(),
      checks,
      healthy: checks.filter(c => c.ok).length,
      total: checks.length,
    };
    return lastSnapshot;
  }

  async function snapshot() {
    if (!lastSnapshot) await runTick({ manual: true });
    let watchdog = null;
    try { watchdog = JSON.parse(fs.readFileSync('/var/watchdog/status.json', 'utf8')); } catch {}
    let recentHeals = [];
    try {
      const r = await q(`select json_build_object('id',id,'node',coalesce(node,''),'action',coalesce(action,''),'detail',left(coalesce(detail,''),220),'at',created_at)::text from siddhi_heal_log order by id desc limit 20`);
      recentHeals = String(r || '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch {}
    const brain = llm ? llm.getStats() : null;
    return {
      ok: true,
      live: lastSnapshot,
      watchdog,
      redis: redis.stats(),
      omniroute: brain ? {
        hasKey: brain.hasKey,
        trippedBreakers: brain.breaker && brain.breaker.tripped ? brain.breaker.tripped : [],
        window: brain.window
      } : null,
      recentHeals,
      allowRestartNodes: [...RESTART_ALLOWLIST],
    };
  }

  async function requestNodeRestart(node, actor) {
    const clean = String(node || '').trim();
    if (!RESTART_ALLOWLIST.has(clean)) return { ok: false, status: 400, error: 'Node is not in the self-heal restart allowlist.' };
    try {
      fs.appendFileSync('/var/watchdog/REQUESTS', `restart ${clean} ${new Date().toISOString()}\n`);
      await q(`insert into siddhi_heal_log(node, action, detail) values ('${clean}', 'manual-restart', 'queued by ${String(actor || 'admin').replace(/'/g, "''")} via Business OS')`).catch(() => {});
      return { ok: true, queued: true, node: clean, message: `Restart queued for ${clean}; watchdog processes within 2 minutes.` };
    } catch (e) {
      return { ok: false, status: 500, error: 'Could not write watchdog request: ' + String(e.message).slice(0, 140) };
    }
  }

  return { runTick, snapshot, requestNodeRestart, probeHttp };
}

module.exports = { createSelfHeal };
