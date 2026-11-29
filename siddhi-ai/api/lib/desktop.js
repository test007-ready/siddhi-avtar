/* SIDDHI desktop.js — bridge to the Glassbox control plane (the Linux window SIDDHI works in).
   Glassbox is a Debian desktop (Xvfb + Openbox + Firefox ESR) with a tiny zero-auth control
   API reachable ONLY on the docker mesh (:6902, never published to the host/tunnel).
   siddhi-api server-to-server calls it here. Owner gestures in the UI ARE the tap. */
'use strict';

const GB_URL = process.env.GLASSBOX_URL || 'http://siddhi-glassbox:6902';
const TIMEOUT_MS = 12000;

async function ctl(path, { method = 'GET', body } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(GB_URL + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal
    });
    const text = await r.text();
    try { return JSON.parse(text); } catch { return { ok: r.ok, raw: text.slice(0, 4000) }; }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
  } finally {
    clearTimeout(t);
  }
}

const status = () => ctl('/status');
const shot = async () => {
  const r = await ctl('/shot');
  if (r && r.ok && r.png) return { ok: true, pngBase64: r.png, dataUrl: 'data:image/png;base64,' + r.png };
  return r;
};
const open = (url) => ctl('/open', { method: 'POST', body: { url } });
const click = (x, y, button) => ctl('/click', { method: 'POST', body: { x, y, button: button || 1 } });
const type = (text) => ctl('/type', { method: 'POST', body: { text } });
const key = (keys) => ctl('/key', { method: 'POST', body: { keys } });
const scroll = (dy) => ctl('/scroll', { method: 'POST', body: { dy } });
const exec = (cmd) => ctl('/exec', { method: 'POST', body: { cmd } });

module.exports = { status, shot, open, click, type, key, scroll, exec, GB_URL };
