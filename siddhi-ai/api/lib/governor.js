/* SIDDHI governor.js — RAM admission control + resource mutexes.
   Zero deps. The VPS is a 6 GB box, but /proc/meminfo inside the container
   leaks the underlying physical host (128 GB) — so we read the REAL VPS free
   memory published by the host watchdog at /var/watchdog/status.json (host.free_mb,
   refreshed every 2 min). Fallbacks never trust the leaked /proc: a guarded
   /proc read (only if MemTotal looks like the VPS) then the container cgroup
   headroom. Gates heavy work and serializes scarce resources (Steel, Glassbox, FFmpeg).
   Zones: green >= 1250 MB · amber 1100–1249 MB · red < 1100 MB.
   The 1.1 GB floor is law — red zone admits only the single most important run. */
'use strict';

const fs = require('fs');

const GREEN_MB = 1250;
const AMBER_MB = 1100;
const RUN_CAP = { green: 4, amber: 2, red: 1 };

const HOST_STATUS = '/var/watchdog/status.json';
const CG_MAX = '/sys/fs/cgroup/memory.max';
const CG_CUR = '/sys/fs/cgroup/memory.current';
const HOST_STALE_MS = 6 * 60 * 1000; /* watchdog ticks every 2 min; tolerate 3 missed */

let memCache = { mb: AMBER_MB, ts: 0 };

/* Real VPS free memory from the host watchdog (mounted into the container). */
function hostFreeMB() {
  try {
    const j = JSON.parse(fs.readFileSync(HOST_STATUS, 'utf8'));
    const free = Number(j && j.host && j.host.free_mb);
    if (!Number.isFinite(free) || free <= 0) return null;
    const ts = Date.parse(j.checked_at || '');
    if (Number.isFinite(ts) && Date.now() - ts > HOST_STALE_MS) return null;
    return Math.floor(free);
  } catch { return null; }
}

/* /proc/meminfo only if it reflects the VPS (<= 16 GB), not the leaked physical host. */
function procAvailableMB() {
  try {
    const txt = fs.readFileSync('/proc/meminfo', 'utf8');
    const tot = txt.match(/MemTotal:\s+(\d+)\s+kB/);
    if (tot && Number(tot[1]) / 1024 > 16384) return null;
    const m = txt.match(/MemAvailable:\s+(\d+)\s+kB/);
    return m ? Math.floor(Number(m[1]) / 1024) : null;
  } catch { return null; }
}

/* Conservative last resort: the API container's own cgroup headroom. */
function cgroupHeadroomMB() {
  try {
    const maxRaw = fs.readFileSync(CG_MAX, 'utf8').trim();
    if (maxRaw === 'max') return null;
    const max = Number(maxRaw);
    const cur = Number(fs.readFileSync(CG_CUR, 'utf8').trim());
    if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(cur)) return null;
    return Math.max(0, Math.floor((max - cur) / 1048576));
  } catch { return null; }
}

function memAvailableMB() {
  const now = Date.now();
  if (now - memCache.ts < 2000) return memCache.mb;
  let mb = hostFreeMB();
  if (mb == null) mb = procAvailableMB();
  if (mb == null) { const cg = cgroupHeadroomMB(); if (cg != null) mb = cg; }
  if (mb == null) mb = memCache.mb;
  memCache = { mb, ts: now };
  return mb;
}

function zone() {
  const mb = memAvailableMB();
  return mb >= GREEN_MB ? 'green' : mb >= AMBER_MB ? 'amber' : 'red';
}

/* Can a new agent/schedule/team run start right now? Chat/voice lanes bypass. */
function admitRun(activeCount) {
  const z = zone();
  const cap = RUN_CAP[z];
  if (activeCount < cap) return { ok: true, zone: z, cap };
  return { ok: false, zone: z, cap, reason: 'ram_' + z + ': ' + activeCount + '/' + cap + ' runs active (MemAvailable ' + memAvailableMB() + ' MB)' };
}

function heavyAllowed(kind) {
  const mb = memAvailableMB();
  if (kind === 'ffmpeg') return mb >= GREEN_MB;
  if (kind === 'vision') return mb >= AMBER_MB;
  return mb >= AMBER_MB;
}

/* ── in-process mutexes (single API process owns every scarce resource) ── */
const locks = new Map(); /* name -> { busy, queue: [{resolve, timer}] } */

function acquire(name, waitMs = 45000) {
  const key = String(name || 'default');
  let l = locks.get(key);
  if (!l) { l = { busy: false, queue: [] }; locks.set(key, l); }
  return new Promise((resolve, reject) => {
    const grant = () => {
      l.busy = true;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        l.busy = false;
        const next = l.queue.shift();
        if (next) { clearTimeout(next.timer); next.grant(); }
      });
    };
    if (!l.busy && !l.queue.length) return grant();
    const entry = { grant, timer: null };
    entry.timer = setTimeout(() => {
      const i = l.queue.indexOf(entry);
      if (i >= 0) l.queue.splice(i, 1);
      reject(new Error('governor: ' + key + ' busy — timed out after ' + waitMs + 'ms'));
    }, waitMs);
    l.queue.push(entry);
  });
}

function busy(name) {
  const l = locks.get(String(name || 'default'));
  return !!(l && (l.busy || l.queue.length));
}

function state() {
  const mb = memAvailableMB();
  const z = zone();
  const resources = {};
  for (const [name, l] of locks.entries()) resources[name] = { busy: l.busy, waiting: l.queue.length };
  return { ok: true, mem_available_mb: mb, zone: z, run_cap: RUN_CAP[z], thresholds: { green: GREEN_MB, amber: AMBER_MB }, resources, ts: new Date().toISOString() };
}

module.exports = { memAvailableMB, zone, admitRun, heavyAllowed, acquire, busy, state, GREEN_MB, AMBER_MB, RUN_CAP };