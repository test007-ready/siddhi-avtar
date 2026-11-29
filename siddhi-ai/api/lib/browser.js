/* SIDDHI browser.js — the agent's web hands on the Steel headless browser.
   Steel (ghcr.io/steel-dev/steel-browser) runs on the docker mesh as siddhi-steel:3000.
   siddhi-api drives it two ways:
     1. Playwright-core CDP (live interactive sessions: navigate/click/type/screenshot) — primary
     2. Steel REST quick-actions (/v1/scrape, /v1/screenshot) — zero-session fallback for reads
   Owner tap in the SIDDHI DESK/WEB screens IS the authorisation for these actions. */
'use strict';

const STEEL = process.env.STEEL_URL || 'http://siddhi-steel:3000';
const CDP_WS = process.env.STEEL_CDP_WS || 'ws://siddhi-steel:3000/';
const CDP_TIMEOUT = Number(process.env.STEEL_CDP_TIMEOUT_MS || 20000);

let browser = null;
let context = null;
let page = null;
let lock = Promise.resolve();

const withLock = (fn) => {
  const run = lock.then(fn, fn);
  lock = run.catch(() => {});
  return run;
};

async function ensurePage() {
  if (page && !page.isClosed()) {
    try { await page.title(); return page; } catch { /* fall through and reconnect */ }
  }
  if (browser) { try { await browser.close(); } catch {} browser = null; context = null; page = null; }
  const { chromium } = require('playwright-core');
  // Steel multiplexes CDP on the root websocket; its nginx/HTTP layer rejects non-localhost
  // Host headers — so we point playwright at the mesh address but send Host: localhost.
  browser = await chromium.connectOverCDP(CDP_WS, { timeout: CDP_TIMEOUT, headers: { Host: 'localhost:3000' } });
  context = browser.contexts()[0] || await browser.newContext();
  page = context.pages()[0] || await context.newPage();
  return page;
}

async function steelCreateSession() {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(STEEL + '/v1/sessions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dimensions: { width: 1600, height: 1000 } }), signal: ctl.signal
    });
    return await r.json().catch(() => null);
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 200) }; } finally { clearTimeout(t); }
}

async function status() {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(STEEL + '/v1/sessions', { signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    const sessions = (j && j.sessions) || [];
    let cur = { url: '', title: '' };
    if (page && !page.isClosed()) {
      try { cur = { url: page.url(), title: await page.title() }; } catch { cur = { url: '', title: '' }; }
    }
    return { ok: true, sessions: sessions.length, steel: true, cdp_ready: !!page, url: cur.url, title: cur.title };
  } catch (e) {
    return { ok: false, steel: false, error: String((e && e.message) || e).slice(0, 200) };
  } finally { clearTimeout(t); }
}

const open = (url) => withLock(async () => {
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'url must start with http(s)://' };
  try {
    const p = await ensurePage();
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return { ok: true, url: p.url(), title: await p.title() };
  } catch (e) {
    return { ok: false, error: 'cdp failed: ' + String((e && e.message) || e).slice(0, 300), hint: 'steel quick-actions still available: web_read / web_screenshot' };
  }
});

const read = () => withLock(async () => {
  try {
    const p = await ensurePage();
    const [title, text] = await Promise.all([p.title(), p.evaluate(() => (document.body ? document.body.innerText : ''))]);
    return { ok: true, url: p.url(), title, text: String(text || '').slice(0, 15000) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
  }
});

const screenshot = () => withLock(async () => {
  try {
    const p = await ensurePage();
    const buf = await p.screenshot({ type: 'jpeg', quality: 60, fullPage: false, timeout: 15000 });
    return { ok: true, jpegBase64: buf.toString('base64'), dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64'), url: p.url() };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
  }
});

const click = (x, y, button) => withLock(async () => {
  try {
    const p = await ensurePage();
    await p.mouse.click(Number(x), Number(y), { button: button === 'right' ? 'right' : 'left' });
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
});

const clickSelector = (selector) => withLock(async () => {
  try {
    const p = await ensurePage();
    await p.click(String(selector).slice(0, 300), { timeout: 8000 });
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
});

const type = (text) => withLock(async () => {
  try {
    const p = await ensurePage();
    await p.keyboard.type(String(text || '').slice(0, 2000), { delay: 12 });
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
});

const press = (key) => withLock(async () => {
  try {
    const p = await ensurePage();
    await p.keyboard.press(String(key || 'Enter').slice(0, 40));
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
});

const scroll = (dy) => withLock(async () => {
  try {
    const p = await ensurePage();
    await p.mouse.wheel(0, Number(dy) || 400);
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
});

const evalJs = (js) => withLock(async () => {
  try {
    const p = await ensurePage();
    const r = await p.evaluate(String(js || '').slice(0, 1500));
    return { ok: true, result: r === undefined ? 'ok' : r };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
});

async function scrape(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(STEEL + '/v1/scrape', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: String(url || '').slice(0, 800), delay: 1200 }), signal: ctl.signal
    });
    const txt = await r.text();
    try { const j = JSON.parse(txt); return { ok: r.ok, url, content: (j.content || j.markdown || JSON.stringify(j)).slice(0, 15000) }; }
    catch { return { ok: r.ok, url, content: txt.slice(0, 15000) }; }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
  } finally { clearTimeout(t); }
}

async function quickShot(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(STEEL + '/v1/screenshot', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: String(url || '').slice(0, 800) }), signal: ctl.signal
    });
    const buf = Buffer.from(await r.arrayBuffer());
    return { ok: r.ok, dataUrl: 'data:image/png;base64,' + buf.toString('base64'), bytes: buf.length };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
  } finally { clearTimeout(t); }
}

async function pdf(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(STEEL + '/v1/pdf', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: String(url || '').slice(0, 800) }), signal: ctl.signal
    });
    if (!r.ok) return { ok: false, status: r.status, error: 'steel pdf: http ' + r.status };
    const buf = Buffer.from(await r.arrayBuffer());
    return { ok: true, pdfBase64: buf.toString('base64'), bytes: buf.length, url };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
  } finally { clearTimeout(t); }
}

const close = async () => {
  try { if (browser) { await browser.close(); } } catch {}
  browser = null; context = null; page = null;
  return { ok: true };
};

module.exports = { status, open, read, screenshot, click, clickSelector, type, press, scroll, evalJs, scrape, quickShot, close, steelCreateSession, pdf };
