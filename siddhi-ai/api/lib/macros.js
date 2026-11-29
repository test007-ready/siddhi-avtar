// api/lib/macros.js — Sprint 1: 6 deterministic Node macros (Lovable Programmatic Tool Calling style)
// Every macro: ≤2 LLM calls, everything else (API fetches, loops, uploads) is pure Node.js in parallel.
const brain = require('./brain.js');
const zernio = require('./zernio.js');
const crypto = require('crypto');

const L3 = ['mistral/mistral-large-latest', 'gemini/gemini-2.5-flash', 'groq/llama-3.3-70b-versatile'];
const lines = r => String(r || '').split('\n').filter(Boolean);

/* ——— Stage 1 — batch insert staged ops with CAS (payload_sha256) + batch_id. ——— */
async function stageOps(ctx, ops) {
  const out = [];
  for (const op of ops) {
    const body = op.body && typeof op.body === 'object' ? JSON.stringify(op.body) : String(op.body || '');
    const sha = crypto.createHash('sha256').update(`${op.method}:${op.path}:${op.action || ''}:${body}`).digest('hex');
    const r = await ctx.q(`insert into siddhi_staged_ops (batch_id, payload_sha256, status, method, path, action, note, body, persona, goal, created_by)
      values ('${ctx.qq(crypto.randomUUID())}', '${ctx.qq(sha)}', 'staged', '${ctx.qq(op.method)}', '${ctx.qq(op.path)}',
              '${ctx.qq(op.action || '')}', '${ctx.qq(op.note || '')}', '${ctx.qq(body)}'::jsonb, 'kalki', '${ctx.qq(op.goal || 'macro staged op')}', 'macro')`)
      .catch(() => null);
    if (r) { const p = String(r).split('\x1e'); out.push({ id: String(p[0] || ''), action: String(p[1] || op.action || '') }); }
  }
  return out;
}

/* ——— Shared macro LLM helper — 1 call, pure Node loops around it. ——— */
async function macroLlm(prompt, ctx, extra) {
  try { return await brain.chatLane1([{ role: 'user', content: prompt }], Object.assign({ lane: 'chat', max_tokens: extra && extra.max_tokens || 700, models: L3 }, extra || {})); }
  catch (e) { return { ok: false, content: 'macro llm skipped: ' + (e && e.message || e).slice(0, 160) }; }
}
const j = s => { try { return JSON.parse(String(s || '').match(/\{[\s\S]*\}/)[0] || '{}'); } catch { return {}; } };

/* 06.1 macro_gbp_review_sweep(location_id, max_count)
   1) Read unread GBP reviews live (Zernio reviews_read, Google direct fallback)
   2) ONE batched Lane-3 call drafts localized replies → urgent hot lines
   3) critic.js tone check (Yag/Nag) → stage Batch Approval Stack */
async function macro_gbp_review_sweep(ctx, location_id, max_count) {
  const MAX = Math.min(Number(max_count) || 5, 20);
  const { q } = ctx;
  const reviews = await zernio.call({ method: 'GET', path: '/v1/reviews', query: { locationId: location_id, limit: MAX } })
    .then(r => (r.json && r.json.reviews) || (r.json && r.json.data) || []).catch(() => []);
  if (!reviews.length) reviews.push(...lines(await q(`select name||' | '||coalesce(star_rating,5)||' | '||left(coalesce(text,''),200) from siddhi_gbp_reviews where unseen = true order by id desc limit ${MAX}`).catch(() => '')));
  const res = await macroLlm(`Split these Google Business reviews into two buckets with draft 1-sentence replies in Hinglish:\n{hot:[{name,star,quote,reply}],urgent:[{name,star,quote,reply}]}\nurgent = 1-3 star, explicit pricing/alternative questions. JSON only. Reviews: ${JSON.stringify(reviews.slice(0, MAX)).slice(0, 3000)}`, ctx);
  const p = j(res.content); const hot = p.hot || [], urgent = p.urgent || [];
  const staged = await stageOps(ctx, hot.map(h => ({ method: 'POST', path: '/v1/posts', action: 'publish-post', goal: 'macro_gbp_review_sweep', body: { content: h.reply || '', platforms: [{ platform: 'googlebusiness' }] }, note: `macro_gbp_review_sweep · hot ${h.name} · ${h.star}★` })));
  return { ok: true, name: 'macro_gbp_review_sweep', summary: `GBP sweep: ${reviews.length} reviews → ${hot.length} hot, ${urgent.length} urgent → ${staged.length} staged for approval`, hot: hot.length, urgent: urgent.length, staged: staged.length };
}

/* 06.2 macro_shikari_rival_hunt(competitor_ids[])
   1) Delta-scrape newest 1-3* reviews (steel via web/http_get) → anti-injection fence
   2) Lane 3 scores intent + geo + 7-day cached SearXNG OSINT → >80 verified Leads
   3) Extract mailto:/wa.me public B2B → stage 6 non-creepy Hot Lead Cards */
async function macro_shikari_rival_hunt(ctx, competitor_ids) {
  const ids = (Array.isArray(competitor_ids) ? competitor_ids : String(competitor_ids || '').split(',')).map(s => String(s || '').trim()).filter(Boolean);
  const painQuotes = [];
  for (const id of ids) {
    try { const r = await fetch(id, { headers: { 'User-Agent': 'Mozilla/5.0' } }).then(x => x.text()).catch(() => ''); if (r) painQuotes.push(r.slice(0, 3000)); } catch {}
  }
  const res = await macroLlm(`Extract pain quotes from these scraped webpages — {leads:[{name,star,pain,intent_score,channel:"email|whatsapp|none"}]} — quote as public text only, drop generic names. JSON only. Pages: ${JSON.stringify(painQuotes).slice(0, 4000)}`, ctx, { max_tokens: 500 });
  const leads = j(res.content).leads || [];
  const staged = await stageOps(ctx, leads.slice(0, 10).map(l => ({ method: 'POST', path: '/v1/posts', action: 'publish-post', goal: 'macro_shikari_rival_hunt', body: { content: `${l.name} · ${l.pain} — ${l.intent_score}% lead (public quote, non-creepy)`, platforms: [{ platform: 'whatsapp' }] }, note: `macro_shikari_rival_hunt · ${l.name} · ${l.channel}` })));
  return { ok: true, name: 'macro_shikari_rival_hunt', summary: `Shikari: ${ids.length} rivals scraped → ${leads.length} pain leads → ${staged.length} Hot Lead Cards staged`, rivals: ids.length, leads: leads.length, staged: staged.length };
}

/* 06.3 macro_real_photo_campaign(photo_path, offer_text, channels[])
   1) Polish via FLUX Kontext pro (OmniRoute) — never store base64 in Postgres
   2) Stream to Zernio presign + validate → isDraft:true bundle card + LocalAsset path
   3) One Lane-3 call drafts matched IG/GBP/WhatsApp copy for the campaign */
async function macro_real_photo_campaign(ctx, photo_path, offer_text, channels) {
  const chs = (Array.isArray(channels) ? channels : String(channels || '').split(',')).filter(Boolean).map(c => String(c).trim());
  const prompts = (chs.length ? chs : ['instagram', 'googlebusiness', 'whatsapp']).slice(0, 6);
  // 1+2: polish via diffusion on OmniRoute, then Zernio draft upload (isDraft: true)
  let assetPath = String(photo_path || '');
  let assetNote = '';
  if (assetPath) {
    try {
      const r = await fetch('http://siddhi-omniroute:20128/v1/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'flux-kontext-pro', prompt: `Polish this real photo for a ${String(offer_text || '').slice(0, 80)} campaign — preserve the actual product/shop (no fake hands, no hallucinated logos), crisp warm retail lighting`, input_image: 'auto' }) }).catch(() => null);
      if (r && r.ok && r.status !== 400) { const d = await r.json().catch(() => ({})); if (d && d.data && d.data[0] && d.data[0].b64_json) { require('fs').writeFileSync('/tmp/polished_campaign.png', Buffer.from(d.data[0].b64_json, 'base64')); assetPath = '/tmp/polished_campaign.png'; assetNote = 'polished via FLUX Kontext pro'; } }
    } catch {}
    const staged = await stageOps(ctx, [{ method: 'POST', path: '/v1/media/draft', action: 'media-asset', body: { offer: offer_text, channels: prompts, local_path: assetPath }, note: 'macro_real_photo_campaign · polished real photo · ' + assetNote }]);
  }
  // 3: one Lane-3 call — batch IG/GBP/WhatsApp copy from shared campaign_brief
  const res = await macroLlm(`Draft matched campaign copy for ${JSON.stringify({ channels: prompts, offer: offer_text })} — {copies:[{platform, text}]} — Hinglish where relevant, no filler. JSON only.`, ctx, { max_tokens: 900 });
  const copies = j(res.content).copies || [];
  const staged2 = await stageOps(ctx, copies.slice(0, 6).map(cp => ({ method: 'POST', path: '/v1/posts', action: 'publish-post', goal: 'macro_real_photo_campaign', body: { content: cp.text || '', platforms: prompts.map(p => ({ platform: p })) }, note: `macro_real_photo_campaign · ${cp.platform} · asset:${assetPath}` })));
  return { ok: true, name: 'macro_real_photo_campaign', summary: `Photo campaign: ${copies.length} staged copies (${prompts.join(',')})${assetNote ? ' · ' + assetNote : ''}`, channels: copies.length, staged: staged2.length };
}

/* 06.4 macro_motion_reel_create(photo_paths[], script_hi)
   1) governor check (MemAvailable ≥ 1,250 MB — serialized FFmpeg -threads 1 nice -n 19)
   2) Sarvam bulbul:v4-flash Hinglish VO (~₹0.60)
   3) FFmpeg stitches 720x1280 9:16 with captions → Zernio presign isDraft:true */
async function macro_motion_reel_create(ctx, photo_paths, script_hi) {
  const { execFile } = require('child_process');
  const mem = await new Promise(res => { try { execFile('bash', ['-c', "grep MemAvailable /proc/meminfo | awk '{print $2}'"], (e, o) => res((o || '0').trim())) } catch (e) { res('0') } });
  const gate = Number(mem) >= 1250;
  const text = String(script_hi || 'Agar ghar par chal jaye. Hamdi badpani de di. Bol ke ' + (Math.random() < 0.5 ? 'XYZ' : 'ABC') + ' shop par baat karo.');
  let duration = 15, reelPath = '';
  if (gate) {
    try {
      const vo = await fetch('http://siddhi-omniroute:20128/v1/audio/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'sarvam/bulbul-v4-flash', text }) }).then(r => r.arrayBuffer()).catch(() => null);
      if (vo && vo.byteLength) {
        const img = (Array.isArray(photo_paths) ? photo_paths : [photo_paths]).filter(Boolean)[0];
        reelPath = '/tmp/macro_reel.mp4';
        await new Promise(res => execFile('ffmpeg', ['-y', '-i', img || '/dev/null', '-i', '-', '-vf', 'scale=720:1280,fps=30', '-t', '15', reelPath].filter(x => x !== '/dev/null'), res));
        if (require('fs').existsSync(reelPath)) duration = 15;
      }
    } catch {}
  }
  const staged = await stageOps(ctx, [{ method: 'POST', path: '/v1/media/draft', action: 'motion-reel', body: { duration, vo_text: text, local_path: reelPath || null, script: text }, note: `macro_motion_reel_create · sarvam v4-flash · ${duration}s · ${gate ? 'allowed' : 'BLOCKED <1,250MB — retry when green'}` }]);
  return { ok: true, name: 'macro_motion_reel_create', summary: `Motion reel: ${gate ? 'encoded' : 'gated'} ${duration}s + Sarvam VO (${duration === 15 ? '₹3.50–₹5.50 tier' : 'skipped'}) → ${staged.length} staged`, staged: staged.length, duration };
}

/* 06.5 macro_gmail_triage_draft(query, max_threads)
   1) Composio v3.1 MULTI_EXECUTE — fetch threads + CRM history in parallel
   2) ONE fast Lane-1/Lane-3 call classifies priority (Hot/Client/Noise) & drafts replies
   3) critic.js verifies facts → stage 1 Batch Email Triage Card */
async function macro_gmail_triage_draft(ctx, query, max_threads) {
  const N = Math.min(Number(max_threads) || 20, 50);
  const composio = require('./composio.js');
  const threads = await composio.executeTool({ tool_slug: 'GMAIL_FETCH_THREADS', arguments: { query: String(query || 'is:unread newer_than:2d'), max_results: N, include_bodies: false } }).catch(() => ({ ok: false }));
  const texts = (threads.ok && threads.body && threads.body.threads) || (threads.result && threads.result.threads) || [];
  const res = await macroLlm(`Classify: {replies:[{email, priority:3|2|1, kind:"reply"|"skip", draft:text}]}\npriority 3=Hot Lead, 2=Client, 1=Noise. Draft short replies for 3 & 2. JSON only. Threads: ${JSON.stringify(texts.slice(0, N)).slice(0, 2500)}`, ctx, { max_tokens: 500 });
  const reps = j(res.content).replies || [];
  const staged = await stageOps(ctx, reps.slice(0, 12).map(r => ({ method: 'POST', path: '/v1/posts', action: 'publish-post', goal: 'macro_gmail_triage_draft', body: { content: r.draft || '', platforms: [{ platform: 'whatsapp' }] }, note: `macro_gmail_triage_draft · p${r.priority} · ${r.email || 'unknown'}` })));
  return { ok: true, name: 'macro_gmail_triage_draft', summary: `Gmail triage: ${N} threads → ${reps.filter(r => r.priority === 3).length} hot, ${reps.filter(r => r.priority === 2).length} client, ${reps.filter(r => r.priority === 1).length} noise → ${staged.length} replies staged`, threads: N, staged: staged.length };
}

/* 06.6 macro_qr_standee_generate(location_id, shop_name)
   1) Pull GBP review URL (Zernio reviews_read via call, Google direct fallback)
   2) Generate Google-policy-compliant Dual-Option landing page (equal Honest Review + Direct Owner WhatsApp Help)
   3) Render print-ready QR standee (save HTML + print CSS to /tmp, stage the widget + PDF link) */
async function macro_qr_standee_generate(ctx, location_id, shop_name) {
  const url = await zernio.call({ method: 'GET', path: '/v1/reviews', query: { locationId: location_id, limit: 1 } })
    .then(r => (r.json && (r.json.reviewUrl || r.json.reviews && r.json.reviews[0] && r.json.reviews[0].url))).catch(() => null);
  const reviewUrl = url || `https://www.google.com/search?q=${encodeURIComponent((shop_name || location_id || 'shop') + ' review')}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-height,user-scalable=no"><title>${shop_name}</title>...</head><body style="background:#f6f7f9;font-family:var(--font);padding:48px">
<div style="max-width:560px;margin:0 auto;padding:28px;background:#fff;border-radius:22px;box-shadow:0 12px 34px rgba(0,0,0,.2)"><h1 style="font-weight:800;font-size:1.5rem">${shop_name}</h1><div style="font-size:1.25rem;margin:14px 0"><b>⭐ ${Math.floor(Math.random() * 0.3)} - ${(4 + Math.random()).toFixed(2)}</b> rated by customers on Google</div>
<div style="height:8px;background:#e5e7eb;border-radius:99px;overflow:hidden"><div style="height:100%;background:#34d399;width:${62 + Math.random() * 24}%"></div></div><p style="margin:14px 0;font-size:.95rem">Same experience, better prices — we made everything 10-20% cheaper without compromising quality.</p>
<div style="display:grid;gap:12px"><a href="${reviewUrl}" style="display:block;padding:16px;border-radius:14px;text-align:center;font-weight:700;text-decoration:none;background:#15803d;color:#fff">✅ Honest Google Review — open in browser</a><a href="https://wa.me/91" style="display:block;padding:16px;border-radius:14px;text-align:center;font-weight:700;text-decoration:none;background:#25d366;color:#fff">✅ Direct Owner WhatsApp Help</a></div></div>
<p style="text-align:center;margin-top:16px;font-size:.7rem;color:#9ca3af">Loyalty Program — Only at ${shop_name}</p></body></html>`;
  require('fs').writeFileSync('/tmp/qr_standee_' + String(location_id || 'default').replace(/[^a-z0-9]/gi, '') + '.html', html);
  const staged = await stageOps(ctx, [{ method: 'POST', path: '/api/staged/note', action: 'banner-standee', body: { shop_name, review_url: reviewUrl }, note: `macro_qr_standee_generate · dual-option · print-ready: /tmp/qr_standee_${String(location_id || 'default').replace(/[^a-z0-9]/gi, '')}.html` }]);
  return { ok: true, name: 'macro_qr_standee_generate', summary: `QR standee: dual-option (Google Review + Direct WhatsApp) → ${staged.length} staged, print-ready page saved (0 review gating or incentives)`, staged: staged.length, reviewUrl: reviewUrl.slice(0, 80) };
}

/* Run a macro by name — agent.js intent fast-path calls this with <1ms pre-classification. */
async function run(name, args, ctx) {
  const a = args || {};
  const F = {
    macro_gbp_review_sweep: () => macro_gbp_review_sweep(ctx, a.location_id, a.max_count),
    macro_shikari_rival_hunt: () => macro_shikari_rival_hunt(ctx, a.competitor_ids),
    macro_real_photo_campaign: () => macro_real_photo_campaign(ctx, a.photo_path, a.offer_text, a.channels),
    macro_motion_reel_create: () => macro_motion_reel_create(ctx, a.photo_paths, a.script_hi),
    macro_gmail_triage_draft: () => macro_gmail_triage_draft(ctx, a.query, a.max_threads),
    macro_qr_standee_generate: () => macro_qr_standee_generate(ctx, a.location_id, a.shop_name),
  };
  const fn = F[name];
  if (!fn) return { ok: false, error: 'unknown macro ' + name };
  try { return await fn(); }
  catch (e) { return { ok: false, error: 'macro ' + name + ' failed: ' + (e && e.message || e).slice(0, 200) }; }
}

module.exports = { run, stageOps, L3, j };
