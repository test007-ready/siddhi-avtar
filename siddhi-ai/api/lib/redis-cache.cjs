'use strict';
/* SIDDHI zero-dep RESP2 Redis cache client with in-memory LRU fallback.
   Reuses the already-running siddhi-redis container without adding RAM or npm dependencies. */
const net = require('net');

const REDIS_HOST = process.env.REDIS_HOST || 'siddhi-redis';
const REDIS_PORT = Number(process.env.REDIS_PORT || 6379);
const MEM_CAP = 400;
const memFallback = new Map();

let hits = 0, misses = 0, redisErrors = 0, lastPingOk = null, lastLatencyMs = null;

function memGet(key) {
  const hit = memFallback.get(key);
  if (!hit) return null;
  if (hit.exp <= Date.now()) { memFallback.delete(key); return null; }
  return hit.val;
}

function memSet(key, val, ttlSec) {
  if (memFallback.size >= MEM_CAP) memFallback.delete(memFallback.keys().next().value);
  memFallback.set(key, { val, exp: Date.now() + Math.max(1, ttlSec) * 1000 });
}

function encodeCommand(args) {
  let out = `*${args.length}\r\n`;
  for (const a of args) {
    const s = Buffer.from(String(a), 'utf8');
    out += `$${s.length}\r\n`;
    out = Buffer.concat([Buffer.from(out, 'utf8'), s, Buffer.from('\r\n', 'utf8')]);
    return null; // handled below with clean Buffer array
  }
  return out;
}

function buildResp(args) {
  const parts = [Buffer.from(`*${args.length}\r\n`, 'utf8')];
  for (const a of args) {
    const b = Buffer.from(String(a), 'utf8');
    parts.push(Buffer.from(`$${b.length}\r\n`, 'utf8'), b, Buffer.from('\r\n', 'utf8'));
  }
  return Buffer.concat(parts);
}

function execRedis(args, timeoutMs = 1200) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: REDIS_HOST, port: REDIS_PORT });
    let buf = Buffer.alloc(0);
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch {}
      if (err) reject(err); else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error('redis timeout')), timeoutMs);
    sock.once('error', (err) => finish(err));
    sock.once('connect', () => sock.write(buildResp(args)));
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const head = buf.toString('utf8', 0, 1);
      if (head === '+' || head === '-' || head === ':') {
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(1, nl).toString('utf8');
        if (head === '-') return finish(new Error(line));
        return finish(null, head === ':' ? Number(line) : line);
      }
      if (head === '$') {
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const len = Number(buf.slice(1, nl).toString('utf8'));
        if (len === -1) return finish(null, null);
        const need = nl + 2 + len + 2;
        if (buf.length < need) return;
        return finish(null, buf.slice(nl + 2, nl + 2 + len).toString('utf8'));
      }
    });
  });
}

async function ping() {
  const t0 = Date.now();
  try {
    const res = await execRedis(['PING'], 1200);
    lastLatencyMs = Date.now() - t0;
    lastPingOk = res === 'PONG';
    return { ok: lastPingOk, latency_ms: lastLatencyMs };
  } catch (e) {
    lastLatencyMs = Date.now() - t0;
    lastPingOk = false;
    redisErrors += 1;
    return { ok: false, latency_ms: lastLatencyMs, error: String(e.message).slice(0, 120) };
  }
}

async function getJson(key) {
  const fullKey = 'siddhi:' + key;
  try {
    const raw = await execRedis(['GET', fullKey], 900);
    if (raw) {
      hits += 1;
      return JSON.parse(raw);
    }
    misses += 1;
  } catch {
    redisErrors += 1;
    const local = memGet(fullKey);
    if (local !== null) { hits += 1; return local; }
    misses += 1;
  }
  return null;
}

async function setJson(key, value, ttlSec = 30) {
  const fullKey = 'siddhi:' + key;
  const ttl = Math.max(1, Math.floor(Number(ttlSec) || 30));
  memSet(fullKey, value, ttl);
  try {
    await execRedis(['SET', fullKey, JSON.stringify(value), 'EX', String(ttl)], 900);
  } catch {
    redisErrors += 1;
  }
  return value;
}

async function del(key) {
  const fullKey = 'siddhi:' + key;
  memFallback.delete(fullKey);
  try { await execRedis(['DEL', fullKey], 900); } catch {}
}

async function flushAllLocal() {
  memFallback.clear();
  try { await execRedis(['FLUSHDB'], 1500); return true; } catch { return false; }
}

function stats() {
  return { hits, misses, redisErrors, memEntries: memFallback.size, lastPingOk, lastLatencyMs };
}

module.exports = { ping, getJson, setJson, del, flushAllLocal, stats };
