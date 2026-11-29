/* SIDDHI compose.js — caption/post generation for the Compose studio.
   Read-only by construction: it produces TEXT and nothing else. It never touches a channel,
   never stages, never publishes — that is /api/zernio/publish's job and the Tap Law gate.
   The model is told not to invent offers, prices or dates: every fact in the copy must come
   from the owner's brief, because a generated "20% off" that the shop never announced is a
   real-world liability posted to a real audience. */
'use strict';

const llm = require('./llm');

/* Platform ceilings and house rules. Numbers are the platforms' published limits, not guesses:
   X 280, Instagram caption 2200, LinkedIn 3000, GBP 1500, Facebook 63206 (we aim far below). */
const RULES = {
  instagram: { max: 2200, lines: 'Hook on line 1 (it is all viewers see before "more"), 2-4 short body lines, then a plain call to action.', tags: '3-8 hashtags on their own final line, specific to the trade and the city — no #love #viral filler.', tone: 'warm, visual-first, shop-owner voice' },
  facebook: { max: 470, lines: 'First sentence must work as the truncation preview. One idea, then the details, then the CTA.', tags: '0-2 hashtags at most; Facebook reach does not depend on them.', tone: 'neighbourly, local business voice' },
  linkedin: { max: 1300, lines: 'Open with a specific observation or number, not a motto. 3-5 short paragraphs, blank line between each.', tags: '0-3 hashtags, industry terms only.', tone: 'plain professional — no hustle clichés, no emoji' },
  twitter: { max: 275, lines: 'One complete thought that reads alone. Hard stop before 280 so a thread-free post never truncates.', tags: '0-1 hashtag.', tone: 'tight and direct' },
  x: { max: 275, lines: 'One complete thought that reads alone. Hard stop before 280.', tags: '0-1 hashtag.', tone: 'tight and direct' },
  googlebusiness: { max: 750, lines: 'Google cut-off is ~75 words before "More". Say the offer, the timing and what to do.', tags: 'No hashtags — Google Business posts have none.', tone: 'factual local-business voice; hours, address and offer wording must match the brief exactly' },
  youtube: { max: 1400, lines: 'First 15 words become the preview: title idea on line 1, then the description.', tags: '3-5 tags on the last line.', tone: 'searchable, descriptive' },
  whatsapp: { max: 600, lines: 'Broadcast text: greeting, one offer, one action, one line of timing. No links in the first line.', tags: 'No hashtags.', tone: 'short casual Hinglish is fine when the brief is in Hinglish; otherwise plain conversational English' }
};

function rulesFor(p) {
  const k = String(p || '').toLowerCase();
  return RULES[k] || RULES[k.replace(/[-_ ]/g, '')] || null;
}

function label(p) {
  return ({ instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', twitter: 'X', x: 'X',
    googlebusiness: 'Google Business Profile', gbp: 'Google Business Profile', youtube: 'YouTube',
    whatsapp: 'WhatsApp broadcast' })[String(p || '').toLowerCase()] || String(p || 'the channel');
}

/* Multi-platform means one brief, per-channel versions — not the same paragraph pasted
   everywhere, which is the fastest way to get suppressed on every channel at once. */
function variants(input = {}) {
  const platforms = (Array.isArray(input.platforms) ? input.platforms : [input.platform])
    .map(p => String(p || '').toLowerCase().trim()).filter(Boolean);
  const brief = String(input.brief || '').trim().slice(0, 1500);
  if (!platforms.length) return Promise.resolve({ ok: false, error: 'platforms[] required' });
  if (!brief) return Promise.resolve({ ok: false, error: 'brief required — tell SIDDHI what to announce' });

  const spec = platforms.map(p => {
    const r = rulesFor(p);
    return '### ' + label(p) + '\n' + (r ? 'Hard limit ' + r.max + ' characters. ' + r.lines + ' ' + r.tags + ' Voice: ' + r.tone + '.'
      : 'Keep it under 500 characters with a clear call to action.');
  }).join('\n\n');

  const system = 'You write social and local-business posts for a single owner-operator in India who has about ninety seconds to review anything. '
    + 'Rules you must not break: never invent an offer, discount, price, date, phone number, address, statistic or customer claim that is not in the brief. '
    + 'If the brief is missing something a post normally needs, write the post without it rather than making it up. '
    + 'No em-dash-heavy AI cadence, no "Unlock", no "elevate", no "In today\'s fast-paced world", no motivational throat-clearing. '
    + 'Sound like the shop owner typing a quick update, not like an agency deck. '
    + 'Reply with STRICT JSON only: {"posts":[{"platform":"<platform key>","text":"<the post>"}]} — one entry per platform, no commentary, no markdown fence.';

  const user = 'BRIEF (the only source of facts):\n' + brief
    + '\n\nTARGET CHANNELS:\n\n' + spec
    + (input.tone ? '\n\nOWNER TONE NOTE: ' + String(input.tone).slice(0, 200) : '')
    + (input.audience ? '\n\nAUDIENCE: ' + String(input.audience).slice(0, 200) : '');

  return llm.chat([{ role: 'system', content: system }, { role: 'user', content: user }],
    { lane: 'chat', temperature: 0.62, max_tokens: 1400 })
    .then(out => shape(out, platforms))
    .catch(e => ({ ok: false, error: 'Writing service did not answer: ' + String(e && e.message || e).slice(0, 160) }));
}

function parse(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(s); } catch {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a !== -1 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch {} }
  return null;
}

function shape(out, platforms) {
  const parsed = parse(out && out.content);
  const list = parsed && Array.isArray(parsed.posts) ? parsed.posts : [];
  const posts = platforms.map(p => {
    const hit = list.find(x => String(x && x.platform || '').toLowerCase().replace(/[^a-z]/g, '') === p.replace(/[^a-z]/g, ''));
    const r = rulesFor(p);
    let text = String(hit && hit.text || '').trim();
    if (!hit && list.length === platforms.length && list[platforms.indexOf(p)]) text = String(list[platforms.indexOf(p)].text || '').trim();
    if (r && text.length > r.max) text = text.slice(0, r.max).replace(/\s+\S*$/, '') + '…';
    return { platform: p, label: label(p), text, ok: !!text, limit: r ? r.max : 500, over: false };
  });
  const missing = posts.filter(p => !p.text).map(p => p.platform);
  if (missing.length === posts.length) {
    return { ok: false, error: 'The writer returned no usable copy. Edit the brief and try again, or write it yourself on this screen.', model: (out && out.model) || null };
  }
  return { ok: true, posts, model: (out && out.model) || null, provider: (out && out.provider) || null,
    partial: missing.length ? missing : null,
    note: 'Generated copy. Facts come only from your brief — read it before you tap.' };
}

module.exports = { variants, rulesFor, label };
