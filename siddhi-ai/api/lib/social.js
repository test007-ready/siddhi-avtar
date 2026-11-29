/* SIDDHI social.js — human-like pacing and Instagram-web primitives.
   The honest deal with the user's asks:
   - Scroll / read / capture = free, paced like a person.
   - Like / comment / follow / share = PUBLISH actions → they STAGE for the
     owner's tap. They NEVER execute from an agent run. (Tap Law, always.)
   Everything here takes a live Playwright Page (Steel CDP, humanUA). */
'use strict';

const rnd = (min, max) => Math.floor(min + Math.random() * (max - min));
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/* paced jittered delay for interaction classes — never a flat constant */
async function human(kind) {
  const table = {
    read: [900, 2600],     /* dwell on one item — humans read, bots skip */
    glance: [350, 800],    /* feed sweep tick */
    scroll: [400, 950],    /* scroll gesture spacing */
    like: [1500, 4500],    /* deliberate tap pacing */
    open: [1100, 3200],    /* post-open dwell */
    think: [1400, 4200]    /* before composing */
  };
  const [lo, hi] = table[kind] || [800, 2200];
  await sleep(rnd(lo, hi));
}

/* smooth scroll: one wheel burst, then a settling pause */
async function humanScroll(page, px) {
  const amount = px == null ? rnd(280, 460) : Number(px) || 380;
  await page.mouse && page.mouse.wheel ? page.mouse.wheel(0, amount) : null;
  await human('scroll');
  return amount;
}

/* Instagram explore feed sweep (public, no login required for /explore/):
   collects N post cards' meta (author, caption, likes, comments, url) — read-only. */
async function sweepExplore(page, maxPosts = 6, onPost) {
  const out = [];
  const seen = new Set();
  let stalls = 0;
  while (out.length < maxPosts && stalls < 4) {
    const cards = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]'));
      const seen = new Set();
      const res = [];
      for (const a of links) {
        const href = a.href;
        if (seen.has(href)) continue;
        seen.add(href);
        const root = a.closest('div');
        const img = a.querySelector('img');
        const alt = (img && img.alt) ? String(img.alt).trim() : '';
        res.push({ url: href.split('?')[0], alt: alt.slice(0, 240) });
        if (res.length >= 40) break;
      }
      return res;
    }).catch(() => []);
    let added = 0;
    for (const c of cards) {
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      const post = { ...c };
      out.push(post);
      if (onPost) try { await onPost(post); } catch {}
      added += 1;
      if (out.length >= maxPosts) break;
      await human('glance');
    }
    if (!added) stalls += 1; else stalls = 0;
    await humanScroll(page, rnd(260, 420));
    await human('read');
  }
  return out;
}

/* open a post and read it fully — caption, counts, comments preview */
async function readPost(page, postUrl) {
  await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await human('open');
  const data = await page.evaluate(() => {
    const article = document.querySelector('article') || document.body;
    const text = (article && article.innerText) ? article.innerText : '';
    const m = text.match(/([\d,.]+)\s*(like|love|care|haha)/i);
    const c = text.match(/([\d,.]+)\s*comment/i);
    return { text: text.slice(0, 3000), likes: m ? m[1] : null, comments: c ? c[1] : null };
  }).catch(() => ({ text: '', likes: null, comments: null }));
  return data;
}

/* Tap Law staging: persist an APPROVAL, never execute it here */
async function stagePublish(q, qq, { action, platform, target, body, url, persona }) {
  const actionTag = ('social-' + String(action || 'action')).slice(0, 60);
  const note = (String(platform || 'the web') + ' · ' + String(action || '') + (target ? ' · ' + String(target).slice(0, 80) : '')).slice(0, 300);
  const payload = JSON.stringify({
    platform: String(platform || 'web').slice(0, 40),
    action: String(action || '').slice(0, 60),
    target: String(target || '').slice(0, 200),
    body: String(body || '').slice(0, 2000),
    url: String(url || '').slice(0, 800),
    created: 'agent', persona: String(persona || 'prapti').slice(0, 40)
  });
  const r = await q(`insert into siddhi_staged_ops (method, path, body, action, note, persona, goal, status, created_by)
    values ('POST', '/social/${qq(actionTag)}', '${qq(payload)}'::jsonb, '${qq(actionTag)}', '${qq(note)}', '${qq(String(persona || 'prapti').slice(0, 40))}', '${qq('Social ' + String(action || 'action') + ' staged by ' + String(persona || 'agent'))}', 'staged', 'owner')
    returning id`);
  const id = Number(String(r).trim().split('\n')[0]) || 0;
  return { ok: true, staged: true, id, note: 'Staged in Approvals — nothing publishes without your tap.' };
}

module.exports = { human, humanScroll, sweepExplore, readPost, stagePublish, rnd, sleep };
