/* SIDDHI search.js — sovereign meta-search via the in-fleet SearXNG instance.
   Zero API keys, zero external accounts. Powers agent web research + the lead-finding brain. */
'use strict';

const SEARX = process.env.SEARXNG_URL || 'http://searxng:8080';
const TIMEOUT_MS = 12000;

async function search(query, limit = 8) {
  const q = String(query || '').trim().slice(0, 300);
  if (!q) return { ok: false, error: 'empty query' };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const url = SEARX + '/search?q=' + encodeURIComponent(q) + '&format=json&safesearch=0';
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctl.signal });
    if (!r.ok) return { ok: false, status: r.status, error: 'searxng http ' + r.status };
    const j = await r.json();
    const results = (j.results || []).slice(0, Math.max(1, Math.min(20, Number(limit) || 8)))
      .map((x) => ({ title: String(x.title || '').slice(0, 300), url: String(x.url || '').slice(0, 800), content: String(x.content || '').slice(0, 500), engine: x.engine || '' }));
    return { ok: true, query: q, count: results.length, results };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
  } finally {
    clearTimeout(t);
  }
}

module.exports = { search };
