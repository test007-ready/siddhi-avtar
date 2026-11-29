/* SIDDHI studio.js — the Post Studio engine.
   Reads today's real business data, writes per-platform copy, renders a still and an ffmpeg reel.
   It produces TEXT and FILES only. Nothing in this file can publish: sending stays behind
   /api/zernio/publish and the owner's tap (Tap Law), so the studio is safe to expose to the browser. */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const OMNI_URL = process.env.OMNI_URL || 'http://siddhi-omniroute:20128';
const OMNI_KEY = process.env.OMNI_API_KEY || '';
const VOICE_URL = process.env.VOICE_URL || 'http://siddhi-voice:8090';
const SARVAM_KEY = process.env.SARVAM_API_KEY || '';
const MEDIA_DIR = process.env.MEDIA_DIR || '/app/media';
const RETENTION_DAYS = Number(process.env.MEDIA_RETENTION_DAYS || 21);
/* The edge transport carries one JSON response through SSH, so an inline asset has to stay small.
   Bigger files stay on the VPS and are reported as such instead of being silently truncated. */
const INLINE_CAP = 1500 * 1024;
const MAX_CONCURRENT = 2;

/* Re-probed from inside the api container on 28 Nov 2026: nvidia flux.2-klein-4b paints in ~3 s, flux.1-schnell
   and flux.1-dev are cold routes that 502 after the gateway's own 30 s, the aihorde queue was ~800 s deep, and
   pollinations needs no key but free tier is one image per 45 s per IP. Fastest verified first. */
const IMAGE_CHAIN = ['nvidia/black-forest-labs/flux.2-klein-4b', 'pollinations/free', 'aihorde/Flux.1-Schnell fp8 (Compact)'];
/* Accepted sizes were probed, not assumed: 1024x1536 came back 422 (over the 1 MP ceiling). */
const IMAGE_SIZES = ['1024x1024', '1024x768', '768x1024', '1024x576', '768x768', '512x512'];
/* Each channel canvas renders natively at src (no upscaling from a square) and ffmpeg crops the
   remaining fraction to the exact pixel canvas the platform uses. */
const CANVAS = {
  square: { w: 1080, h: 1080, label: 'Square 1:1', src: '1024x1024' },
  portrait: { w: 1080, h: 1350, label: 'Portrait 4:5', src: '768x1024' },
  story: { w: 720, h: 1280, label: 'Story 9:16', src: '768x1024' },
  landscape: { w: 1280, h: 720, label: 'Landscape 16:9', src: '1024x576' },
  banner: { w: 1200, h: 628, label: 'Banner 1.91:1', src: '1024x576' }
};
const PLATFORM_CANVAS = {
  instagram: 'portrait', facebook: 'banner', linkedin: 'banner', twitter: 'banner', x: 'banner',
  googlebusiness: 'banner', youtube: 'landscape', whatsapp: 'square'
};

module.exports = createStudio;

function createStudio(deps) {
  const { q, qq, json, llm, compose } = deps;
  const clean = (s, n) => String(s == null ? '' : s).replace(/\|/g, ' ').trim().slice(0, n);
  const clamp = (s, n) => String(s == null ? '' : s).trim().slice(0, n);

  let mediaDirOk = false;
  try { fs.mkdirSync(MEDIA_DIR, { recursive: true }); mediaDirOk = true; } catch { mediaDirOk = false; }
  let ffmpegReady = null;
  let pollGateUntil = 0;
  let running = 0;
  const queue = [];

  /* ---------- shared plumbing ---------- */

  function checkFfmpeg() {
    return new Promise((resolve) => {
      execFile('ffmpeg', ['-version'], { timeout: 8000 }, (err, out) => {
        ffmpegReady = !err && /ffmpeg version/.test(String(out).slice(0, 200));
        resolve(ffmpegReady);
      });
    });
  }
  checkFfmpeg();

  function run(args, timeout) {
    return new Promise((resolve) => {
      execFile('ffmpeg', args, { timeout: timeout || 120000, maxBuffer: 32 * 1024 * 1024 },
        (err, stdout, stderr) => resolve({ ok: !err, code: err ? (err.code || 1) : 0, out: String(stdout || '').slice(-2000), err: String((err && (err.stderr || err.message)) || stderr || '').slice(-2000) }));
    });
  }

  /* Two renders at a time: the API container has a 600 MB ceiling and ffmpeg + the provider
     round-trip is the heaviest thing it does. */
  function slot(task) {
    return new Promise((resolve, reject) => {
      const start = () => {
        running += 1;
        task().then(resolve).catch(reject).finally(() => { running -= 1; if (queue.length) queue.shift()(); });
      };
      if (running < MAX_CONCURRENT) start(); else queue.push(start);
    });
  }

  function idFor(kind) { return kind + '_' + Date.now().toString(36) + (crypto.randomBytes(3).toString('hex')); }
  function fileFor(id, ext) { return path.join(MEDIA_DIR, id + (ext ? '.' + ext : '')); }
  function mimeOf(buf, fallback) {
    if (!buf || buf.length < 12) return fallback || 'application/octet-stream';
    if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
    if (buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp';
    if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
    if (buf.slice(4, 8).toString('latin1') === 'ftyp') return 'video/mp4';
    if (buf.slice(0, 4).toString('latin1') === 'RIFF') return 'audio/wav';
    if (buf.slice(0, 3).toString('latin1') === 'ID3') return 'audio/mpeg';
    return fallback || 'application/octet-stream';
  }
  function extOf(mime) {
    return ({ 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png', 'video/mp4': 'mp4', 'audio/wav': 'wav', 'audio/mpeg': 'mp3' })[mime] || 'bin';
  }

  async function traceStep(traceId, seq, kind, title, detail, tool, status) {
    if (!traceId) return;
    try {
      await q(`insert into siddhi_chat_trace (trace_id,seq,kind,title,detail,tool,status) values ('${qq(traceId)}',${Number(seq) || 0},'${clean(kind, 20)}','${qq(clamp(title, 300))}','${qq(clamp(detail, 1200))}','${clean(tool, 40)}','${clean(status || 'ok', 12)}')`);
    } catch { /* a lost progress row must never fail the job */ }
  }
  function tracer(traceId) {
    let seq = 0;
    return (kind, title, detail, tool, status) => traceStep(traceId, ++seq, kind, title, detail, tool, status);
  }

  async function ensureSchema() {
    await q(`create table if not exists public.siddhi_content_jobs (
      id text primary key, status text not null default 'running', trace_id text not null default '',
      input jsonb not null default '{}'::jsonb, result jsonb not null default '{}'::jsonb,
      error text not null default '', created_at timestamptz not null default now(), finished_at timestamptz)`);
    await q('create index if not exists idx_content_jobs_created on public.siddhi_content_jobs(created_at desc)');
    await q('create index if not exists idx_media_jobs_kind on public.siddhi_media_jobs(kind, created_at desc)');
  }
  let schemaPromise = null;
  const schemaOnce = () => (schemaPromise || (schemaPromise = ensureSchema().catch((e) => { schemaPromise = null; throw e; })));

  function writeAsset(file, buf) {
    if (!mediaDirOk) throw new Error('media storage is not mounted');
    fs.writeFileSync(file, buf, { mode: 0o640 });
    return buf.length;
  }

  /* ---------- images ---------- */

  async function callImageProvider(model, prompt, size, ms) {
    /* Pollinations needs no key, holds no queue and costs nothing, so it is the fallback that still
       paints a pixel when the omni route is cold and the Horde backlog is 700+ deep. */
    if (model.indexOf('pollinations/') === 0) {
      /* Free tier is one image per 45 s per IP, so a refusal parks the provider for the rest of that window
         instead of burning every shot of a reel against the same limiter. */
      if (Date.now() < pollGateUntil) throw new Error('pollinations free limit, next try in ' + Math.ceil((pollGateUntil - Date.now()) / 1000) + 's');
      const dims = String(size || '1024x1024').split('x');
      const w = Number(dims[0]) || 1024, h = Number(dims[1]) || 1024;
      const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(String(prompt).slice(0, 1800)) +
        '?width=' + w + '&height=' + h + '&nologo=true&seed=' + Math.floor(Math.random() * 90000);
      const got = await fetch(url, { signal: AbortSignal.timeout(ms) });
      if (got.status === 402 || got.status === 429) {
        pollGateUntil = Date.now() + 50000;
        throw new Error('pollinations free limit reached (retry after 45 s)');
      }
      if (!got.ok) throw new Error('pollinations HTTP ' + got.status);
      const raw = Buffer.from(await got.arrayBuffer());
      if (raw.length < 2048) throw new Error('pollinations answered without an image');
      if (raw.length > 3 * 1024 * 1024) throw new Error('image exceeded 3 MB');
      return { buf: raw, mime: mimeOf(raw, 'image/jpeg'), model: 'pollinations' };
    }
    const r = await fetch(OMNI_URL + '/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + OMNI_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ model, prompt, n: 1, size }),
      signal: AbortSignal.timeout(ms)
    });
    const text = await r.text().catch(() => '');
    let data = null;
    try { data = JSON.parse(text); } catch { /* provider can answer HTML on a bad gateway */ }
    if (!r.ok) throw new Error((data && data.error && (data.error.message || data.error)) || ('HTTP ' + r.status));
    const first = data && Array.isArray(data.data) && data.data[0];
    if (!first || !first.b64_json) throw new Error('the model answered without an image');
    const buf = Buffer.from(first.b64_json, 'base64');
    if (buf.length < 512) throw new Error('image was too small to be real');
    if (buf.length > 3 * 1024 * 1024) throw new Error('image exceeded 3 MB');
    return { buf, mime: mimeOf(buf, 'image/jpeg'), model };
  }

  async function renderMaster(id, prompt, size, trace) {
    const errors = [];
    for (const model of IMAGE_CHAIN) {
      /* The gateway itself gives up at 30 s, so a longer budget on a fast route only delays the next model. */
      const budget = model.startsWith('aihorde') ? 150000 : (model.startsWith('pollinations') ? 45000 : 60000);
      /* A size a fallback model refuses is not a reason to lose the post — square always renders. */
      const attempts = size === '1024x1024' ? ['1024x1024'] : [size, '1024x1024'];
      for (const attempt of attempts) {
        if (trace) trace('tool', 'Rendering with ' + model.split('/').pop(), attempt + ' · budget ' + Math.round(budget / 1000) + 's', 'media.image', 'running');
        try {
          const t0 = Date.now();
          const out = await callImageProvider(model, prompt, attempt, budget);
          const file = fileFor(id, extOf(out.mime));
          const bytes = writeAsset(file, out.buf);
          if (trace) trace('tool', 'Image rendered in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's', Math.round(bytes / 1024) + ' KB · ' + out.mime, 'media.image', 'ok');
          return { file, bytes, mime: out.mime, model, size: attempt };
        } catch (e) {
          const msg = model.split('/').pop() + ': ' + String((e && e.message) || e).slice(0, 140);
          errors.push(msg);
          if (trace) trace('tool', 'Model unavailable', msg, 'media.image', 'error');
        }
      }
    }
    throw new Error(errors.join(' · ').slice(0, 500));
  }

  /* ffmpeg crops the master into every canvas the chosen channels actually use. */
  async function deriveCanvases(id, masterFile, aspects, trace) {
    const out = [];
    if (!aspects.length) return out;
    if (!await checkFfmpeg()) {
      if (trace) trace('note', 'Crops skipped — ffmpeg is not installed here', 'the original render is still usable', 'media.crop', 'error');
      return out;
    }
    for (const key of aspects) {
      const c = CANVAS[key];
      if (!c) continue;
      const target = fileFor(id + '_' + key, 'jpg');
      const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', masterFile,
        '-vf', `scale=${c.w}:${c.h}:force_original_aspect_ratio=increase,crop=${c.w}:${c.h}`,
        '-frames:v', '1', '-q:v', '2', target];
      const r = await run(args, 45000);
      const size = r.ok && fs.existsSync(target) ? fs.statSync(target).size : 0;
      if (size > 1024) {
        out.push({ aspect: key, w: c.w, h: c.h, label: c.label, bytes: size, mime: 'image/jpeg' });
        if (trace) trace('tool', 'Cropped to ' + c.label, Math.round(size / 1024) + ' KB', 'media.crop', 'ok');
      } else if (trace) {
        trace('tool', 'Crop to ' + c.label + ' failed', String(r.err || '').slice(0, 200), 'media.crop', 'error');
      }
    }
    return out;
  }

  /* A chat ask usually arrives as an instruction, not a description: "make an image for today's post"
     names no subject, so the model paints the sentence. A bare ask gets the same grounding the brief
     pipeline uses (today's approved offers and live numbers) and the model writes the visual; a prompt
     that already describes a scene is left alone apart from the no-text guardrails the reel frames use.
     This runs inside the render worker, so the chat reply is never delayed by it, and an unreadable
     facts read or a silent model falls back to a literal brand scene instead of failing the render. */
  const ASK_CLAUSE = /^(?:please\s+|kindly\s+|can\s+you\s+|could\s+you\s+)?(?:make|create|generate|render|draw|design|post|add|put|give\s+me|show\s+me|i\s+(?:want|need)|need|want)\s+(?:me\s+)?(?:an?\s+|one\s+|the\s+)?(?:image|picture|photo|photograph|poster|graphic|art(?:work)?|visual|still|banner|thumbnail|logo|cover|reel|video|clip|animation)\b\s*(?:for|of|about|showing|depicting|featuring|with|that|which|from)?\s*/i;

  /* One live grounding block feeds both the picture and the spoken line: today's approved offers and
     the numbers the owner's own dashboard shows. Nothing gets invented — with no approved offer it
     says there is none, and a facts read that fails is reported as unreadable. */
  async function grounding() {
    let data = {};
    try { data = (await facts()) || {}; } catch { return { data: {}, offers: [], lines: 'Live numbers could not be read right now, so claim nothing about counts.' }; }
    const offers = (data.offers || []).slice(0, 3);
    const nums = (data.facts || []).filter((f) => f && !f.empty && Number(f.value) > 0).slice(0, 4);
    const lines = [
      offers.length ? 'Approved offers today: ' + offers.map((o) => [o.brand, o.headline, o.discount, o.price].filter(Boolean).join(' ')).join('; ') : 'No offer is approved today, so never show or claim a deal.',
      nums.length ? 'Live numbers: ' + nums.map((f) => f.label + ' ' + f.value).join(', ') : ''
    ].filter(Boolean).join('\n');
    return { data, offers, lines };
  }

  /* A reel asked for "with narration" has no script of its own, and reading the request sentence aloud
     is not a voiceover. Write the line from the same live grounding as the picture, and if the model is
     silent keep the owner's own words rather than inventing a claim. */
  async function voiceScript(ask, lang) {
    const g = await grounding();
    const fallback = String(ask || '').trim().slice(0, 300);
    if (typeof llm.chat !== 'function') return fallback;
    const rule = (lang === 'en'
      ? 'Write ONE short English voiceover line for an Indian small-business reel: 18-28 words, plain spoken, no hashtags, no emojis.'
      : 'Write ONE short Hindi (Devanagari) voiceover line for an Indian small-business reel: 18-28 words, plain spoken, no emojis.');
    const r = await llm.chat([{ role: 'system', content: rule + ' State only the numbers given. Say nothing about a discount, price or deal unless it is listed as approved.' }, { role: 'user', content: 'Owner asked: ' + clamp(ask, 200) + '\n' + g.lines }], { lane: 'chat', temperature: 0.6, max_tokens: 140 }).catch(() => null);
    const out = clamp(r && r.content, 600);
    if (!out || out.length < 12) return fallback;
    return out.replace(/^["']|["']$/g, '').trim();
  }

  async function visualPrompt(ask, trace) {
    const t = String(ask || '').trim().replace(/[.?!]+$/, '');
    const guard = ', no text, no watermark, no logos';
    /* The leading "make me an image of" clause is scaffolding, not subject matter — the model paints
       the scene better without it — so it is dropped and whatever scene is left is kept as written. */
    /* ASK_CLAUSE stops at the noun, so "make an image: a loom" leaves the separator behind — and that
       string is what the row stores, so the Media Library tile would be titled ": a loom". */
    const scene = t.replace(ASK_CLAUSE, '').replace(/^[\s:;,.\u2013\u2014-]+/, '').trim();
    /* Words painted into the art come out garbled, so the guard is added by default — but never over an
       owner who asked for a price tag or a headline in the picture. */
    const wantsWords = /(₹|₨|rs\.?\s?\d|price|discount|offer|%|text|word|letter|headline|tagline|caption|label|typograph)/i.test(scene);
    if (scene.split(/\s+/).filter(Boolean).length >= 4) return clamp(scene + (wantsWords || /no text|no logo/i.test(scene) ? '' : guard), 1200);
    const g = await grounding();
    const offers = g.offers;
    const fallback = clamp((offers[0] ? offers[0].brand + ' — ' + offers[0].headline : 'Kalki Intelligence business') + ', Indian small-business owner at work in a bright modern shop, clean modern commercial photography, warm realistic light, bold simple composition' + guard, 1200);
    if (typeof llm.chat !== 'function') return fallback;
    const r = await llm.chat([
      { role: 'system', content: 'You write one text-to-image prompt for an Indian small-business social post. The image must contain no text, no logos, no watermarks. Reply with the prompt only, under 160 characters, describing a concrete scene: subject, setting, mood, light.' },
      { role: 'user', content: 'Owner asked: ' + clamp(t, 200) + '\n' + g.lines }
    ], { lane: 'chat', temperature: 0.7, max_tokens: 200 }).catch(() => null);
    const out = clamp(r && r.content, 900);
    if (!out || out.length < 20) {
      if (trace) trace('note', 'Visual brief written from the literal fallback', 'no model answer for this ask', 'media.image', 'ok');
      return fallback;
    }
    return clamp(out.replace(/^["']|["']$/g, '') + (/no text|no watermark/i.test(out) ? '' : guard), 1200);
  }

  async function imageJob(row, trace) {
    const meta = safeJson(row.meta, {});
    const aspects = (Array.isArray(meta.aspects) ? meta.aspects : []).filter((a) => CANVAS[a]);
    /* Render natively at the shape the first channel needs; the rest are crops of that master. */
    const size = IMAGE_SIZES.includes(meta.size) ? meta.size : ((CANVAS[aspects[0]] || {}).src || '1024x1024');
    /* The row stores what was actually painted, so the Media Library can explain the picture; the
       owner's own wording is kept in meta.ask and is what the chat card already shows. */
    const brief = await visualPrompt(row.prompt, trace);
    await q(`update siddhi_media_jobs set status='rendering', prompt='${qq(brief)}' where id='${qq(row.id)}'`);
    const master = await renderMaster(row.id, brief, size, trace);
    const crops = await deriveCanvases(row.id, master.file, aspects, trace);
    await q(`update siddhi_media_jobs set status='done', file_path='${qq(master.file)}', mime='${clean(master.mime, 40)}', bytes=${master.bytes}, provider='${clean(master.model, 60)}', error='', meta='${qq(JSON.stringify(Object.assign({}, meta, { model: master.model, size, crops, ask: clamp(row.prompt, 240) })))}'::jsonb, finished_at=now() where id='${qq(row.id)}'`);
    if (trace) trace('final', 'Image ready', Math.round(master.bytes / 1024) + ' KB · ' + master.model + ' · ' + size, '', 'ok');
    return { id: row.id, file: master.file, bytes: master.bytes, mime: master.mime, model: master.model, crops };
  }

  /* ---------- reels ---------- */

  async function narrate(text, lang, outBase) {
    const want = String(text || '').trim().slice(0, 600);
    if (!want) return null;
    const attempts = [];
    /* Free local edge-tts first, then Sarvam (key) — same order of preference the avatar voice uses. */
    try {
      const r = await fetch(VOICE_URL + '/tts', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: want, lang: lang === 'en' ? 'en' : 'hi', engine: 'edge', voice: lang === 'en' ? 'en-IN-NeerjaNeural' : 'hi-IN-SwaraNeural', rate: '+4%', pitch: '+0Hz' }),
        signal: AbortSignal.timeout(60000)
      });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 2048) {
          const ext = extOf(mimeOf(buf, 'audio/mpeg'));
          const file = outBase + '.' + ext;
          fs.writeFileSync(file, buf, { mode: 0o640 });
          return { file, bytes: buf.length, engine: 'edge-tts' };
        }
      }
      attempts.push('edge:' + r.status);
    } catch (e) { attempts.push('edge:ERR'); }
    if (SARVAM_KEY) {
      try {
        const r = await fetch('https://api.sarvam.ai/text-to-speech', {
          method: 'POST', headers: { 'api-subscription-key': SARVAM_KEY, 'content-type': 'application/json' },
          body: JSON.stringify({ text: want, language_code: lang === 'en' ? 'en-IN' : 'hi-IN', model: process.env.SARVAM_TTS_MODEL || 'bulbul:v4-flash', speaker: process.env.SARVAM_TTS_SPEAKER || 'ritu_hi_customer_warm', pace: 1.0, temperature: 0.6 }),
          signal: AbortSignal.timeout(45000)
        });
        const d = await r.json().catch(() => ({}));
        const b64 = d && Array.isArray(d.audios) && d.audios[0];
        if (b64) {
          const buf = Buffer.from(b64, 'base64');
          if (buf.length > 2048) {
            const ext = extOf(mimeOf(buf, 'audio/wav'));
            const file = outBase + '.' + ext;
            fs.writeFileSync(file, buf, { mode: 0o640 });
            return { file, bytes: buf.length, engine: 'sarvam' };
          }
        }
        attempts.push('sarvam:' + (d && d.error && d.error.message ? String(d.error.message).slice(0, 60) : r.status));
      } catch { attempts.push('sarvam:ERR'); }
    }
    return { error: attempts.join(', ') };
  }

  async function videoJob(row, trace) {
    const meta = safeJson(row.meta, {});
    if (!await checkFfmpeg()) {
      const why = 'The render tool (ffmpeg) is not installed in the API container yet.';
      await q(`update siddhi_media_jobs set status='error', error='${qq(why)}', finished_at=now() where id='${qq(row.id)}'`);
      if (trace) trace('error', 'Reel cannot render', why + ' Ask to add ffmpeg to the api image, then retry.', 'media.reel', 'error');
      return { id: row.id, error: why };
    }
    await q(`update siddhi_media_jobs set status='rendering' where id='${qq(row.id)}'`);
    const canvas = CANVAS[meta.aspect] || CANVAS.story;
    /* Frames get the same grounding a still gets: "make a reel about my shop" names no scene. The
       owner's own words stay as the reel's prompt, and become the spoken line when narration is
       requested without a written script. */
    const brief = await visualPrompt(row.prompt, trace);
    /* Frames: reuse assets the owner already made, otherwise render fresh ones from the prompt. */
    const files = [];
    const given = Array.isArray(meta.frames) ? meta.frames.slice(0, 6) : [];
    if (given.length) {
      const ph = given.map((x) => `'${qq(String(x))}'`).join(',');
      const rows = await q(`select id||chr(31)||file_path from siddhi_media_jobs where id in (${ph}) and kind='image' and status='done'`).catch(() => '');
      for (const line of String(rows || '').split('\n').filter(Boolean)) {
        const p = line.split('\x1f');
        if (p[1] && fs.existsSync(p[1])) files.push(p[1]);
      }
      if (trace) trace('tool', 'Reusing ' + files.length + ' existing frame(s)', given.length + ' requested', 'media.reel', files.length ? 'ok' : 'error');
    }
    let n = 0;
    let frameErr = '';
    /* Frames are the fragile half of a reel: the gateway paints in ~3 s when a worker is warm and times
       out when it is cold, so a failed shot is retried instead of abandoning the reel. The ceiling matches
       how long the browser keeps polling the job, so the owner never waits on a render nobody watches. */
    const frameDeadline = Date.now() + 420000;
    while (files.length < Math.max(1, Number(meta.shots) || 3) && n < 6 && Date.now() < frameDeadline) {
      n += 1;
      const sub = idFor('img');
      try {
        await q(`insert into siddhi_media_jobs (id,kind,status,prompt,meta) values ('${sub}','image','queued','${qq(brief)}','${qq(JSON.stringify({ size: '1024x1024', derived_from: row.id, shot: n, ask: clamp(row.prompt, 240) }))}'::jsonb)`);
        const out = await renderMaster(sub, shotPrompt(brief, n), '1024x1024', null);
        files.push(out.file);
        await q(`update siddhi_media_jobs set status='done', file_path='${qq(out.file)}', mime='${clean(out.mime, 40)}', bytes=${out.bytes}, provider='${clean(out.model, 60)}', finished_at=now() where id='${sub}'`);
        if (trace) trace('tool', 'Frame ' + files.length + ' rendered', Math.round(out.bytes / 1024) + ' KB', 'media.reel', 'ok');
      } catch (e) {
        const why = String((e && e.message) || e).slice(0, 300);
        if (!frameErr) frameErr = why;
        if (trace) trace('tool', 'Frame ' + (files.length + 1) + ' failed', why.slice(0, 160), 'media.reel', 'error');
        /* A shot row is scaffolding, not an asset: leaving it errored would park an image the owner never
           asked for in the Media Library. The reason belongs on the reel row, where it is actually read. */
        await q(`delete from siddhi_media_jobs where id='${sub}'`).catch(() => {});
      }
    }
    if (!files.length) {
      const why = ('No frame could be rendered, so there is nothing to animate.' + (frameErr ? ' Reason: ' + frameErr : '')).slice(0, 400);
      await q(`update siddhi_media_jobs set status='error', error='${qq(why)}', finished_at=now() where id='${qq(row.id)}'`);
      if (trace) trace('error', 'Reel failed', why, 'media.reel', 'error');
      return { id: row.id, error: why };
    }
    const per = Math.min(6, Math.max(2, Number(meta.seconds) ? meta.seconds / files.length : 3));
    const frames = Math.round(per * 24);
    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    for (const f of files) args.push('-i', f);
    const fc = [];
    files.forEach((f, i) => {
      fc.push(`[${i}:v]scale=${canvas.w * 2}:${canvas.h * 2}:force_original_aspect_ratio=increase,crop=${canvas.w * 2}:${canvas.h * 2},setsar=1,zoompan=z='min(zoom+0.0016,1.14)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${canvas.w}x${canvas.h}:fps=24,format=yuv420p[v${i}]`);
    });
    let label = 'v0';
    /* An xfade must start its blend 0.6s before the stream it already has runs out. The offset used
       to be `per`, i.e. exactly when shot 1 ends, so ffmpeg cut the chain at the first shot and a
       3-shot, 7.8s storyboard landed as a 2.9s file. */
    let offset = per - 0.6;
    for (let i = 1; i < files.length; i += 1) {
      const next = 'x' + i;
      fc.push(`[${label}][v${i}]xfade=transition=fade:duration=0.6:offset=${(offset).toFixed(2)}[${next}]`);
      label = next;
      offset += per - 0.6;
    }
    fc.push(`[${label}]fps=24,format=yuv420p[vout]`);
    args.push('-filter_complex', fc.join(';'));
    /* Narration turns a slideshow into a reel the owner can post as-is. */
    let audioIndex = -1;
    /* "Narrate it" with no written line used to make a silent reel: this step only ever ran on an
       explicit voiceover string, and a chat request carries no script. The line is written from live
       facts, and the owner's own words are the fallback — never an invented claim. */
    const spoken = String(meta.voiceover || (meta.narration === true ? await voiceScript(row.prompt, meta.lang || 'hi') : '')).trim().slice(0, 600);
    if (meta.narration !== false && spoken) {
      const voiced = await narrate(spoken, meta.lang || 'hi', fileFor(row.id + '_vo'));
      if (voiced && voiced.file) { audioIndex = files.length; args.push('-i', voiced.file); if (trace) trace('tool', 'Narration ready (' + voiced.engine + ')', Math.round(voiced.bytes / 1024) + ' KB', 'media.reel', 'ok'); }
      else if (trace) trace('note', 'No narration track', (voiced && voiced.error) || 'voice service returned nothing', 'media.reel', 'error');
    }
    const total = (per * files.length - 0.6 * Math.max(0, files.length - 1)).toFixed(2);
    args.push('-map', '[vout]');
    /* -shortest ended the whole reel at the end of the voice line, which is usually 3s. -t below is
       the ceiling for both streams, so a short narration leaves a silent tail instead of a short reel. */
    if (audioIndex >= 0) args.push('-map', audioIndex + ':a', '-c:a', 'aac', '-b:a', '128k');
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p', '-r', '24', '-t', total, '-movflags', '+faststart', fileFor(row.id, 'mp4'));
    if (trace) trace('tool', 'Encoding ' + files.length + ' shot(s), ' + total + 's', canvas.w + 'x' + canvas.h + ' · h264', 'media.reel', 'running');
    const enc = await run(args, Math.min(480000, 90000 + files.length * 90000));
    const out = fileFor(row.id, 'mp4');
    if (!enc.ok || !fs.existsSync(out) || fs.statSync(out).size < 2048) {
      const why = 'Encoder failed: ' + (enc.err || 'no output file').slice(-260);
      await q(`update siddhi_media_jobs set status='error', error='${qq(why)}', meta='${qq(JSON.stringify(Object.assign({}, meta, { command: args.join(' ') })))}'::jsonb, finished_at=now() where id='${qq(row.id)}'`);
      if (trace) trace('error', 'Reel failed', why.slice(0, 300), 'media.reel', 'error');
      return { id: row.id, error: why };
    }
    const bytes = fs.statSync(out).size;
    await q(`update siddhi_media_jobs set status='done', file_path='${qq(out)}', mime='video/mp4', bytes=${bytes}, provider='ffmpeg · '||'${clean(files.length, 6)} shots', error='', meta='${qq(JSON.stringify(Object.assign({}, meta, { shots: files.length, seconds: Number(total), w: canvas.w, h: canvas.h, frames: files.map((f) => path.basename(f)), narration: audioIndex >= 0 ? 'yes' : 'no' })))}'::jsonb, finished_at=now() where id='${qq(row.id)}'`);
    if (trace) trace('final', 'Reel ready', Math.round(bytes / 1024) + ' KB · ' + total + 's · ' + canvas.w + 'x' + canvas.h, '', 'ok');
    return { id: row.id, file: out, bytes, mime: 'video/mp4', seconds: Number(total), w: canvas.w, h: canvas.h, shots: files.length };
  }

  function shotPrompt(base, n) {
    const angles = ['wide establishing shot', 'close-up detail shot', 'three-quarter view', 'lifestyle shot with human hands', 'overhead flat lay'];
    return base + ', ' + (angles[(n - 1) % angles.length]) + ', clean commercial photography, no text, no watermark, no logos';
  }

  /* ---------- job control ---------- */

  function safeJson(v, fallback) { try { const x = typeof v === 'string' ? JSON.parse(v) : v; return x && typeof x === 'object' ? x : fallback; } catch { return fallback; } }

  async function createMediaJob(kind, input) {
    await schemaOnce();
    const id = idFor(kind === 'video' ? 'vid' : 'img');
    const traceId = String(input.trace_id || '').slice(0, 40) || id;
    const prompt = clamp(input.prompt, 1200);
    await q(`insert into siddhi_media_jobs (id,kind,status,prompt,meta) values ('${id}','${kind}','queued','${qq(prompt)}','${qq(JSON.stringify(input.meta || {}))}'::jsonb)`);
    const trace = tracer(traceId);
    await traceStep(traceId, 0, 'plan', kind === 'video' ? 'Reel requested' : 'Image requested', prompt.slice(0, 240), 'media', 'ok');
    slot(() => (kind === 'video'
      ? videoJob({ id, prompt, meta: JSON.stringify(input.meta || {}) }, trace)
      : imageJob({ id, prompt, meta: JSON.stringify(input.meta || {}) }, trace)).catch(async (e) => {
      const why = String((e && e.message) || e).slice(0, 400);
      await q(`update siddhi_media_jobs set status='error', error='${qq(why)}', finished_at=now() where id='${id}'`).catch(() => {});
      trace('error', 'Render failed', why, 'media', 'error');
    }));
    return { id, trace_id: traceId, status: 'queued' };
  }

  /* ONE entry point for every media request: the browser POST routes and the agent's chat tools both
     come through here, so a gate added once (a key, a mount, a size list) cannot be missed by one
     caller. These queue a job and return immediately — rendering runs on the VPS, nothing publishes. */
  async function startImage(params) {
    const prompt = clamp(params.prompt, 1200);
    if (prompt.length < 8) return { ok: false, error: 'Describe what the image should show (at least a few words).' };
    if (!mediaDirOk) return { ok: false, error: 'Media storage is not mounted on the VPS yet.' };
    if (!OMNI_KEY) return { ok: false, error: 'No image gateway key is set on this box, so nothing can be rendered yet.' };
    try {
      /* A chat ask rarely names the shapes it needs, and every channel posts a different one, so the
         crops a post actually uses are derived by default. These are ffmpeg scales of the one master
         render — seconds of local CPU, no extra gateway calls, and the master is still the fallback if
         ffmpeg is missing. */
      const asked = (Array.isArray(params.aspects) ? params.aspects : []).filter((a) => CANVAS[a]).slice(0, 5);
      const aspects = asked.length ? asked : ['square', 'portrait', 'story'];
      const job = await createMediaJob('image', { prompt, trace_id: params.trace_id, meta: { size: IMAGE_SIZES.includes(params.size) ? params.size : '1024x1024', aspects } });
      return { ok: true, kind: 'image', prompt: prompt.slice(0, 240), ...job };
    } catch (e) { return { ok: false, error: String(e && e.message || e).slice(0, 220) }; }
  }
  async function startVideo(params) {
    const prompt = clamp(params.prompt, 1200);
    if (prompt.length < 8) return { ok: false, error: 'Describe the reel you want.' };
    /* The boot probe is async, so a request landing just after a start or a watchdog heal used to read
       ffmpegReady === null and be refused although ffmpeg is installed. Await the probe before refusing. */
    if (ffmpegReady !== true && !(await checkFfmpeg())) return { ok: false, error: 'Video rendering needs ffmpeg, which is not available in the API container yet. The still pipeline works today.', needs: 'ffmpeg' };
    try {
      const job = await createMediaJob('video', { prompt, trace_id: params.trace_id, meta: { frames: (Array.isArray(params.frames) ? params.frames : []).map((x) => String(x).slice(0, 40)).filter((x) => /^(img|vid)_/.test(x)).slice(0, 6), shots: Math.min(5, Math.max(1, Number(params.shots) || 3)), seconds: Math.min(20, Math.max(3, Number(params.seconds) || 9)), aspect: CANVAS[params.aspect] ? params.aspect : 'story', narration: params.narration === true, voiceover: clamp(params.voiceover, 600), lang: params.lang === 'en' ? 'en' : 'hi' } });
      return { ok: true, kind: 'video', prompt: prompt.slice(0, 240), ...job };
    } catch (e) { return { ok: false, error: String(e && e.message || e).slice(0, 220) }; }
  }

  /* Awaiting a media job from the brief runner without a second process: poll the row the worker owns. */
  async function waitForMedia(id, ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const row = await q(`select status||chr(31)||coalesce(error,'') from siddhi_media_jobs where id='${qq(id)}'`).catch(() => '');
      const p = String(row || '').split('\x1f');
      if (p[0] === 'done') return { ok: true };
      if (p[0] === 'error') return { ok: false, error: p[1] };
      await new Promise((r) => setTimeout(r, 1500));
    }
    return { ok: false, error: 'still rendering when the brief timed out' };
  }

  /* ---------- today's real business data ---------- */

  /* One psql trip, every number the studio can cite. Field order is documented next to the
     unpacking in facts() — a failed read answers as an error, never as a wall of zeros. */
  const FACTS_SQL = "with d as (select (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') as ist_start, (date_trunc('day', now() at time zone 'Asia/Kolkata'))::date as ist_date)"
    + " select"
    /* 0 */ + " (select count(*) from siddhi_runs, d where siddhi_runs.created_at >= d.ist_start)"
    + "||chr(31)||coalesce((select string_agg(status||'='||c::text, chr(30)) from (select status, count(*) c from siddhi_runs, d where siddhi_runs.created_at >= d.ist_start group by 1) t), '')"
    /* 2 */ + "||chr(31)||(select count(*) from siddhi_runs)"
    /* 3 */ + "||chr(31)||coalesce((select goal from siddhi_runs order by created_at desc limit 1), '')"
    /* 4 */ + "||chr(31)||coalesce((select string_agg(persona||'='||c::text, chr(30)) from (select persona, count(*) c from siddhi_runs, d where siddhi_runs.created_at >= d.ist_start group by 1 order by 2 desc limit 5) t), '')"
    /* 5 */ + "||chr(31)||coalesce((select count(*) from siddhi_reports), 0)::text"
    /* 6 */ + "||chr(31)||coalesce((select count(*) from siddhi_reports where coalesce(acked, false) is not true), 0)::text"
    /* 7 */ + "||chr(31)||coalesce((select title from siddhi_reports order by created_at desc limit 1), '')"
    /* 8 */ + "||chr(31)||coalesce((select count(*) from siddhi_reports where lower(severity) in ('high','critical') and created_at > now() - interval '7 days'), 0)::text"
    /* 9 */ + "||chr(31)||coalesce((select count(*) from siddhi_approved_offers where active), 0)::text"
    /* 10 */ + "||chr(31)||coalesce((select string_agg(slug||'~'||brand||'~'||headline||'~'||discount||'~'||price, chr(30)) from (select slug, coalesce(brand,'') brand, coalesce(headline,'') headline, coalesce(discount,'') discount, coalesce(price,'') price from siddhi_approved_offers where active order by created_at desc limit 6) t), '')"
    /* 11 */ + "||chr(31)||coalesce((select count(*) from siddhi_leads), 0)::text"
    /* 12 */ + "||chr(31)||coalesce((select count(*) from siddhi_leads, d where siddhi_leads.created_at >= d.ist_start), 0)::text"
    /* 13 */ + "||chr(31)||coalesce((select string_agg(s||'='||c::text, chr(30)) from (select coalesce(nullif(tap_status,''),'pending') s, count(*) c from siddhi_leads group by 1 order by 2 desc limit 5) t), '')"
    /* 14 */ + "||chr(31)||coalesce((select string_agg(c||'='||n::text, chr(30)) from (select city c, count(*) n from siddhi_leads where coalesce(city,'')<>'' group by 1 order by 2 desc limit 5) t), '')"
    /* 15 */ + "||chr(31)||coalesce((select count(*) from siddhi_crm_contacts), 0)::text"
    /* 16 */ + "||chr(31)||coalesce((select sum(sent) from siddhi_send_daily, d where day = to_char(d.ist_date,'YYYY-MM-DD')), 0)::text"
    /* 17 */ + "||chr(31)||coalesce((select sum(sent) from siddhi_send_daily), 0)::text"
    /* 18 */ + "||chr(31)||coalesce((select string_agg(channel||'='||s::text, chr(30)) from (select channel, sum(sent) s from siddhi_send_daily group by 1 order by 2 desc limit 6) t), '')"
    /* 19 */ + "||chr(31)||coalesce((select count(*) from siddhi_staged_ops where status='staged'), 0)::text"
    /* 20 */ + "||chr(31)||coalesce((select count(*) from siddhi_staged_ops where action='publish-post' and status in ('approved','done','executed')), 0)::text"
    /* 21 */ + "||chr(31)||coalesce((select string_agg(plat||'='||c::text, chr(30)) from (select elem->>'platform' plat, count(*) c from siddhi_staged_ops, jsonb_array_elements(body->'platforms') elem where action='publish-post' group by 1 order by 2 desc limit 6) t), '')"
    /* 22 */ + "||chr(31)||coalesce((select count(*) from siddhi_employees where active), 0)::text"
    /* 23 */ + "||chr(31)||coalesce((select string_agg(status||'='||c::text, chr(30)) from (select status, count(*) c from siddhi_assignments group by 1) t), '')"
    /* 24 */ + "||chr(31)||coalesce((select count(*) from siddhi_media_jobs where kind='image' and status='done'), 0)::text"
    /* 25 */ + "||chr(31)||floor(extract(epoch from now()))::text";

  function group(raw, sep) {
    return String(raw || '').split(sep || '\x1e').filter(Boolean).reduce((acc, kv) => {
      const i = kv.lastIndexOf('=');
      if (i <= 0) return acc;
      acc[kv.slice(0, i).trim()] = Number(kv.slice(i + 1)) || 0;
      return acc;
    }, {});
  }

  async function facts() {
    await schemaOnce().catch(() => null);
    let p;
    try { p = String(await q(FACTS_SQL) || '').split('\x1f'); } catch (e) { return { ok: false, error: 'Business data could not be read: ' + String(e && e.message || e).slice(0, 160), facts: [] }; }
    const offers = String(p[10] || '').split('\x1e').filter(Boolean).map((o) => {
      const f = o.split('~');
      return { slug: f[0], brand: f[1] || '', headline: f[2] || '', discount: f[3] || '', price: f[4] || '' };
    });
    /* Channel readiness is not restated here: the app already reads the live connector catalog from
       SIDDHI CONNECT, and two sources of truth for "is Instagram connected" is how stale UIs happen. */
    const runsToday = Number(p[0]) || 0;
    const runsStatus = group(p[1]);
    const list = [
      fact('runs_today', 'Agent runs today', runsToday, runsToday === 0, 'siddhi_runs'),
      fact('runs_ok', 'Runs that succeeded today', runsStatus.ok || 0, (runsStatus.ok || 0) === 0, 'siddhi_runs'),
      fact('runs_failed', 'Runs that failed today', (runsStatus.error || 0) + (runsStatus.failed || 0), false, 'siddhi_runs'),
      fact('runs_total', 'Runs all time', Number(p[2]) || 0, false, 'siddhi_runs'),
      fact('reports_open', 'Reports waiting for you', Number(p[6]) || 0, false, 'siddhi_reports'),
      fact('reports_hot', 'High-severity reports this week', Number(p[8]) || 0, false, 'siddhi_reports'),
      fact('offers_active', 'Approved offers live now', Number(p[9]) || 0, offers.length === 0, 'siddhi_approved_offers'),
      fact('leads_total', 'Leads found', Number(p[11]) || 0, (Number(p[11]) || 0) === 0, 'siddhi_leads'),
      fact('leads_today', 'New leads today', Number(p[12]) || 0, (Number(p[12]) || 0) === 0, 'siddhi_leads'),
      fact('crm_contacts', 'CRM contacts', Number(p[15]) || 0, (Number(p[15]) || 0) === 0, 'siddhi_crm_contacts'),
      fact('email_today', 'Emails sent today', Number(p[16]) || 0, (Number(p[16]) || 0) === 0, 'siddhi_send_daily'),
      fact('email_total', 'Emails sent all time', Number(p[17]) || 0, false, 'siddhi_send_daily'),
      fact('pending_taps', 'Waiting for your tap', Number(p[19]) || 0, false, 'siddhi_staged_ops'),
      fact('posts_published', 'Posts you approved', Number(p[20]) || 0, (Number(p[20]) || 0) === 0, 'siddhi_staged_ops'),
      fact('employees', 'Agents on staff', Number(p[22]) || 0, false, 'siddhi_employees'),
      fact('images_made', 'Images generated', Number(p[24]) || 0, false, 'siddhi_media_jobs')
    ];
    const summary = 'Today, IST: ' + runsToday + ' agent run(s)'
      + (runsStatus.ok ? ', ' + runsStatus.ok + ' completed' : '')
      + ((runsStatus.error || runsStatus.failed) ? ', ' + ((runsStatus.error || 0) + (runsStatus.failed || 0)) + ' failed' : '')
      + '. ' + (Number(p[6]) || 0) + ' report(s) still unacked'
      + (offers.length ? '; ' + offers.length + ' approved offer(s) on the books, latest “' + offers[0].headline + '”' + (offers[0].discount ? ' (' + offers[0].discount + ')' : '') : '; no approved offers yet')
      + '. CRM: ' + (Number(p[15]) || 0) + ' contacts; agent-sourced leads: ' + (Number(p[11]) || 0) + ' (' + (Number(p[12]) || 0) + ' new today)'
      + '. Posts approved: ' + (Number(p[20]) || 0) + ', images made: ' + (Number(p[24]) || 0) + '.';
    return {
      ok: true, facts: list, offers, summary,
      last_run_goal: clean(p[3], 200), lead_status: group(p[13]), lead_cities: group(p[14]),
      channels: group(p[18]), assignment_status: group(p[23]), ts: Number(p[25]) || Math.floor(Date.now() / 1000)
    };
  }

  function fact(key, label, value, empty, source) {
    return { key, label, value, unit: 'count', empty: !!empty, source };
  }

  /* Facts are pasted into the brief as owner-approved ground truth. compose.js is explicitly told
     not to invent anything, so the numbers a post states are the numbers this screen states. */
  function buildBrief(input, data) {
    const picked = Array.isArray(input.fact_keys) && input.fact_keys.length ? input.fact_keys : null;
    const chosen = (data.facts || []).filter((f) => !picked || picked.includes(f.key));
    const wantedOffers = Array.isArray(input.offers) && input.offers.length ? input.offers : null;
    const offers = (data.offers || []).filter((o) => !wantedOffers || wantedOffers.includes(o.slug)).slice(0, 3);
    const lines = [];
    if (input.goal) lines.push('GOAL: ' + clamp(input.goal, 300));
    if (offers.length) {
      lines.push('APPROVED OFFERS (only these may be announced):');
      for (const o of offers) lines.push('- ' + [o.brand, o.headline, o.discount, o.price].filter(Boolean).join(' · '));
    } else lines.push('NO OFFER IS APPROVED. Do not announce any discount, price, date or deal.');
    if (chosen.length) {
      lines.push('BUSINESS NUMBERS YOU MAY CITE (from the owner\'s own dashboard today):');
      for (const f of chosen) lines.push('- ' + f.label + ': ' + f.value + (f.empty ? ' (currently zero — do not claim volume)' : ''));
    }
    if (input.extra) lines.push('OWNER NOTE: ' + clamp(input.extra, 700));
    lines.push('BUSINESS: Kalki Intelligence, India. Owner voice: direct, local, no agency fluff.');
    return lines.join('\n').slice(0, 1500);
  }

  /* ---------- the one-click pipeline ---------- */

  async function runBrief(jobId, traceId, input) {
    const trace = tracer(traceId);
    try {
      trace('plan', 'Reading today\'s business data', (input.platforms || []).join(', ') || 'no platforms', 'content.facts', 'running');
      const data = await facts();
      if (!data.ok) throw new Error(data.error || 'business data unreadable');
      trace('tool', 'Facts collected', data.summary.slice(0, 400), 'content.facts', 'ok');
      const brief = buildBrief(input, data);
      trace('think', 'Brief written from live numbers', brief.split('\n').length + ' ground-truth lines', 'content.brief', 'ok');

      trace('tool', 'Writing per-platform copy', (input.platforms || []).length + ' channel(s)', 'compose.variants', 'running');
      const written = await compose.variants({ platforms: input.platforms, brief, tone: input.tone, audience: input.audience });
      if (!written || !written.ok) throw new Error((written && written.error) || 'the writer returned nothing');
      trace('tool', 'Copy ready', written.posts.filter((p) => p.text).map((p) => p.label + ' ' + p.text.length + 'c').join(', ').slice(0, 400), 'compose.variants', 'ok');

      const media = [];
      if (input.media && (input.media.image || input.media.video)) {
        const lead = written.posts.find((p) => p.text) || {};
        const subject = await imagePrompt(input, data, lead.text || brief).catch(() => null);
        const aspects = Array.from(new Set((written.posts || []).map((p) => PLATFORM_CANVAS[p.platform] || 'square')));
        if (!subject) {
          media.push({ kind: 'image', id: null, ok: false, error: 'The visual prompt could not be written. The copy is still ready.' });
          trace('note', 'No visual', 'image prompt unavailable — copy is unaffected', 'media.image', 'error');
        } else {
        const imageId = idFor('img');
        await q(`insert into siddhi_media_jobs (id,kind,status,prompt,meta) values ('${imageId}','image','queued','${qq(subject)}','${qq(JSON.stringify({ aspects, brief_id: jobId }))}'::jsonb)`);
        trace('tool', 'Queued the visual', clamp(subject, 200), 'media.image', 'running');
        slot(() => imageJob({ id: imageId, prompt: subject, meta: JSON.stringify({ aspects }) }, trace)
          .catch(async (e) => { await q(`update siddhi_media_jobs set status='error', error='${qq(String((e && e.message) || e).slice(0, 300))}', finished_at=now() where id='${imageId}'`).catch(() => {}); }));
        const waited = await waitForMedia(imageId, 300000);
        media.push({ kind: 'image', id: imageId, ok: waited.ok, error: waited.error || null });
        if (input.media.video && waited.ok) {
          const videoId = idFor('vid');
          const vmeta = { frames: [imageId], shots: Math.min(3, Math.max(2, Number(input.media.shots) || 3)), seconds: Number(input.media.seconds) || 8, aspect: PLATFORM_CANVAS[lead.platform] || 'story', narration: !!input.media.narration, voiceover: input.media.narration ? clamp(lead.text, 500) : '', lang: input.lang || 'hi', brief_id: jobId };
          await q(`insert into siddhi_media_jobs (id,kind,status,prompt,meta) values ('${videoId}','video','queued','${qq(clamp(subject, 1200))}','${qq(JSON.stringify(vmeta))}'::jsonb)`);
          trace('tool', 'Queued the reel', vmeta.shots + ' shots, ' + vmeta.seconds + 's, ' + (vmeta.narration ? 'with narration' : 'silent'), 'media.reel', 'running');
          slot(() => videoJob({ id: videoId, prompt: subject, meta: JSON.stringify(vmeta) }, trace)
            .catch(async (e) => { await q(`update siddhi_media_jobs set status='error', error='${qq(String((e && e.message) || e).slice(0, 300))}', finished_at=now() where id='${videoId}'`).catch(() => {}); }));
          const vv = await waitForMedia(videoId, 540000);
          media.push({ kind: 'video', id: videoId, ok: vv.ok, error: vv.error || null });
        }
        }
      }

      const result = { posts: written.posts, brief, summary: data.summary, media, model: written.model, canvas_by_platform: Object.fromEntries((written.posts || []).map((p) => [p.platform, PLATFORM_CANVAS[p.platform] || 'square'])) };
      await q(`update siddhi_content_jobs set status='done', result='${qq(JSON.stringify(result))}'::jsonb, finished_at=now() where id='${qq(jobId)}'`);
      trace('final', 'Post pack ready', (result.posts || []).length + ' version(s)' + (media.length ? ' + ' + media.filter((m) => m.ok).length + ' asset(s)' : '') + ' — staged for your tap', '', 'ok');
      return result;
    } catch (e) {
      const why = String((e && e.message) || e).slice(0, 400);
      await q(`update siddhi_content_jobs set status='error', error='${qq(why)}', finished_at=now() where id='${qq(jobId)}'`).catch(() => {});
      trace('error', 'Post pack failed', why, '', 'error');
      throw e;
    }
  }

  /* Ask the model for an image prompt only when it answers; otherwise fall back to a literal,
     honest description built from the offer itself. A silent model must not break the pipeline. */
  async function imagePrompt(input, data, copy) {
    const offer = (data.offers || [])[0];
    const fallback = clamp((offer ? offer.brand + ' — ' + offer.headline : 'Kalki Intelligence business update') + ', clean modern social media visual, Indian small-business context, bold simple composition, no text, no logo, no watermark', 900);
    if (typeof llm.chat !== 'function') return fallback;
    const r = await llm.chat([{ role: 'system', content: 'You write one text-to-image prompt for a business social post. No text, no logos, no watermarks inside the image. Reply with the prompt only, under 160 characters.' }, { role: 'user', content: 'Post copy:\n' + String(copy || '').slice(0, 600) }], { lane: 'chat', temperature: 0.7, max_tokens: 200 });
    const out = clamp(r && r.content, 900);
    if (!out || out.length < 20) return fallback;
    return (out + ', no text, no watermark, no logos').slice(0, 1200);
  }

  /* ---------- read side ---------- */

  function assetOf(file, mime, budget) {
    let st;
    try { st = fs.statSync(file); } catch { return { inline: false, bytes: 0, note: 'File is no longer on disk.' }; }
    if (st.size > INLINE_CAP) return { inline: false, bytes: st.size, stored: path.basename(file), note: Math.round(st.size / 102400) / 10 + ' MB — above the inline limit, kept on the VPS.' };
    if ((budget || 0) < st.size * 1.4) return { inline: false, bytes: st.size, stored: path.basename(file), note: 'Response budget reached — kept on the VPS.' };
    return { inline: true, bytes: st.size, mime, data_url: 'data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64') };
  }

  /* Tiles are generated once per finished asset and cached on the media volume, so a 12-tile grid
     costs one ffmpeg call the first time and a plain file read after that. Sequential, because the
     box is 2 cores and a fork storm here would starve the API it is serving previews for. */
  function ffThumb(args, ms) {
    return new Promise((resolve) => {
      try { execFile('ffmpeg', args, { timeout: ms || 20000 }, (err) => resolve(!err)); } catch (e) { resolve(false); }
    });
  }

  const GONE_NOTE = 'The file is no longer on this VPS — generate it again to get it back.';

  async function thumbFor(job, budget) {
    if (job.status !== 'done') return null;
    if (!job.file) return { inline: false, bytes: 0, note: GONE_NOTE };
    if (budget < 40 * 1024) return null;
    const tp = path.join(MEDIA_DIR, job.id + '_thumb.jpg');
    if (!fs.existsSync(tp)) {
      const src = path.isAbsolute(job.file) ? job.file : path.join(MEDIA_DIR, job.file);
      if (!fs.existsSync(src)) return { inline: false, bytes: 0, note: GONE_NOTE };
      const ok = await ffThumb(['-y', '-loglevel', 'error', '-i', src, '-frames:v', '1', '-vf', 'scale=380:-2', '-q:v', '5', tp]);
      if (!ok || !fs.existsSync(tp)) return { inline: false, bytes: 0, note: 'A preview could not be rendered from this file.' };
    }
    return assetOf(tp, 'image/jpeg', budget);
  }

  /* A reel the owner cannot watch is not a feature, so an oversized master is transcoded down once
     into a preview that fits the SSH JSON response, on a bounded ladder, and cached beside it. The
     master is never replaced — it stays on the volume for the staged download path. */
  const PREV_LADDER = [
    { w: 540, crf: 30, rate: '600k', buf: '1200k' },
    { w: 480, crf: 32, rate: '450k', buf: '900k' },
    { w: 404, crf: 34, rate: '350k', buf: '700k' }
  ];

  async function playableAsset(job, budget) {
    const master = path.isAbsolute(job.file) ? job.file : path.join(MEDIA_DIR, job.file);
    const direct = assetOf(master, job.mime, budget);
    if (direct.inline || !/^video\//i.test(job.mime || '')) return direct;
    if (!fs.existsSync(master)) return direct;
    for (const step of PREV_LADDER) {
      const pp = path.join(MEDIA_DIR, job.id + '_prev' + step.w + '.mp4');
      if (!fs.existsSync(pp)) {
        const ok = await ffThumb(['-y', '-loglevel', 'error', '-i', master,
          '-vf', "scale='min(" + step.w + ",iw)':-2", '-r', '24', '-c:v', 'libx264', '-preset', 'veryfast',
          '-crf', String(step.crf), '-maxrate', step.rate, '-bufsize', step.buf, '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', pp], 180000);
        if (!ok || !fs.existsSync(pp) || fs.statSync(pp).size < 2048) { try { fs.unlinkSync(pp); } catch { } continue; }
      }
      const prev = assetOf(pp, 'video/mp4', budget);
      if (prev.inline) {
        const mb = Math.round(((job.bytes || direct.bytes) || 0) / 102400) / 10;
        return Object.assign(prev, {
          master: path.basename(master), full_bytes: job.bytes || direct.bytes || 0,
          note: 'Preview stream in chat · the ' + mb + ' MB master is kept on your VPS.'
        });
      }
    }
    return Object.assign(direct, { note: 'Reel is on the VPS but no encode fits this response yet — open it from the media volume.' });
  }

  async function mediaState(url) {
    await schemaOnce().catch(() => null);
    const qs = new URLSearchParams(String(url).split('?')[1] || '');
    const id = clean(qs.get('id'), 40);
    if (!await checkFfmpeg()) checkFfmpeg();
    const caps = {
      image: {
        ready: mediaDirOk && !!OMNI_KEY, models: IMAGE_CHAIN, sizes: IMAGE_SIZES,
        why_not: !mediaDirOk ? 'the media volume is not mounted' : !OMNI_KEY ? 'OMNI_API_KEY is not set in the api container' : null
      },
      video: { ready: !!ffmpegReady, engine: 'ffmpeg, rendered on the VPS', why_not: ffmpegReady ? null : 'ffmpeg is not installed in the API container yet' }
    };
    if (id) {
      const rows = await q("select id||chr(31)||kind||chr(31)||status||chr(31)||coalesce(file_path,'')||chr(31)||mime||chr(31)||bytes||chr(31)||coalesce(provider,'')||chr(31)||coalesce(error,'')||chr(31)||coalesce(meta::text,'{}')||chr(31)||floor(extract(epoch from created_at))||chr(31)||coalesce(floor(extract(epoch from finished_at))::text,'') from siddhi_media_jobs where id='" + qq(id) + "'").catch(() => '');
      const p = String(rows || '').split('\x1f');
      if (p.length < 8) return { ok: false, error: 'No such media job.' };
      const job = { id: p[0], kind: p[1], status: p[2], file: p[3], mime: p[4], bytes: Number(p[5]) || 0, provider: p[6], error: p[7], meta: safeJson(p[8], {}), created_at: Number(p[9]) || 0, finished_at: Number(p[10]) || 0 };
      /* One SSH response, so inline bytes are budgeted rather than streamed. */
      let budget = 3 * 1024 * 1024;
      const asset = job.status === 'done' && job.file ? await playableAsset(job, budget) : null;
      if (asset && asset.data_url) budget -= Math.round(asset.data_url.length * 0.75);
      const crops = job.kind === 'image' && Array.isArray(job.meta.crops)
        ? job.meta.crops.map((c) => Object.assign({}, c, assetOf(path.join(MEDIA_DIR, job.id + '_' + c.aspect + '.jpg'), 'image/jpeg', budget)))
        : [];
      for (const c of crops) if (c.data_url) budget -= Math.round(c.data_url.length * 0.75);
      return { ok: true, job: Object.assign({}, job, { file: undefined }), asset, crops, caps };
    }
    const list = await q("select id||chr(31)||kind||chr(31)||status||chr(31)||mime||chr(31)||bytes||chr(31)||coalesce(error,'')||chr(31)||left(regexp_replace(prompt,'[\\n\\r]',' ','g'),80)||chr(31)||floor(extract(epoch from created_at))||chr(31)||coalesce(floor(extract(epoch from finished_at))::text,'')||chr(31)||coalesce(file_path,'') from siddhi_media_jobs order by created_at desc limit 24").catch(() => '');
    const jobs = String(list || '').split('\n').filter(Boolean).map((l) => {
      const f = l.split('\x1f');
      return { id: f[0], kind: f[1], status: f[2], mime: f[3], bytes: Number(f[4]) || 0, error: f[5], prompt: clean(f[6], 90), created_at: Number(f[7]) || 0, finished_at: Number(f[8]) || 0, file: f[9] || '' };
    });
    if (qs.get('thumbs') === '1') {
      let tb = 1500000;
      for (const j of jobs.slice(0, 12)) {
        const th = await thumbFor(j, tb);
        if (th && th.data_url) tb -= Math.round(th.data_url.length * 0.75);
        j.thumb = th || { inline: false, bytes: 0, note: j.status === 'done' ? 'No preview available for this file.' : 'The preview appears once the render finishes.' };
      }
    }
    return { ok: true, jobs, caps, dir: mediaDirOk, running, queued: queue.length };
  }

  async function contentJobs(url) {
    await schemaOnce().catch(() => null);
    const qs = new URLSearchParams(String(url).split('?')[1] || '');
    const id = clean(qs.get('id'), 40);
    const pick = (cols, where) => q("select " + cols + " from siddhi_content_jobs" + where).catch(() => '');
    if (id) {
      const row = await pick("id||chr(31)||status||chr(31)||trace_id||chr(31)||coalesce(error,'')||chr(31)||coalesce(result::text,'{}')||chr(31)||floor(extract(epoch from created_at))||chr(31)||coalesce(floor(extract(epoch from finished_at))::text,'')", " where id='" + qq(id) + "'");
      const p = String(row || '').split('\x1f');
      if (p.length < 6) return { ok: false, error: 'No such post pack.' };
      const result = safeJson(p[4], {});
      /* Assets are fetched one at a time by the client (/api/media/state?id=) so a single SSH
         response never has to carry a whole post pack. */
      const media = Array.isArray(result.media) ? result.media : [];
      const jobs = await Promise.all(media.map(async (m) => {
        if (!m.id) return m;
        const row = await q("select status||chr(31)||mime||chr(31)||bytes||chr(31)||coalesce(error,'') from siddhi_media_jobs where id='" + qq(m.id) + "'").catch(() => '');
        const f = String(row || '').split('\x1f');
        return Object.assign({}, m, { status: f[0] || 'queued', mime: f[1] || '', bytes: Number(f[2]) || 0, error: m.error || f[3] || null });
      }));
      return { ok: true, job: { id: p[0], status: p[1], trace_id: p[2], error: p[3], created_at: Number(p[5]) || 0, finished_at: Number(p[6]) || 0 }, result: Object.assign({}, result, { media: jobs }) };
    }
    const list = await pick("id||chr(31)||status||chr(31)||coalesce(error,'')||chr(31)||floor(extract(epoch from created_at))||chr(31)||coalesce(left(regexp_replace(input->>'goal','[^a-zA-Z0-9 ]',' ','g'),60),'')", ' order by created_at desc limit 12');
    return { ok: true, jobs: String(list || '').split('\n').filter(Boolean).map((l) => { const f = l.split('\x1f'); return { id: f[0], status: f[1], error: f[2], created_at: Number(f[3]) || 0, goal: clean(f[4], 60) }; }) };
  }

  /* ---------- routes ---------- */

  async function handleGet(u, url, req, res) {
    if (u === '/api/media/state') { try { return json(res, 200, await mediaState(url)); } catch (e) { return json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 200) }); } }
    if (u === '/api/content/facts') { try { return json(res, 200, await facts()); } catch (e) { return json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 200), facts: [] }); } }
    if (u === '/api/content/jobs') { try { return json(res, 200, await contentJobs(url)); } catch (e) { return json(res, 200, { ok: false, error: String(e && e.message || e).slice(0, 200) }); } }
    return false;
  }

  async function handlePost(u, params, req, res) {
    if (u === '/api/media/image') {
      const r = await startImage(params);
      return json(res, 200, r);
    }
    if (u === '/api/media/video') {
      const r = await startVideo(params);
      return json(res, 200, r);
    }
    if (u === '/api/content/brief') {
      const platforms = (Array.isArray(params.platforms) ? params.platforms : []).map((p) => String(p || '').toLowerCase().trim()).filter((p) => p.length <= 24).slice(0, 8);
      if (!platforms.length) return json(res, 200, { ok: false, error: 'Pick at least one platform.' });
      const input = { platforms, goal: clamp(params.goal, 300), tone: clamp(params.tone, 200), audience: clamp(params.audience, 200), extra: clamp(params.extra, 700), fact_keys: (Array.isArray(params.fact_keys) ? params.fact_keys : []).map((k) => String(k).slice(0, 24)).slice(0, 20), offers: (Array.isArray(params.offers) ? params.offers : []).map((k) => String(k).slice(0, 60)).slice(0, 3), lang: params.lang === 'en' ? 'en' : 'hi', media: { image: !!(params.media && params.media.image), video: !!(params.media && params.media.video), narration: !!(params.media && params.media.narration), shots: Number(params.media && params.media.shots) || 3, seconds: Number(params.media && params.media.seconds) || 9 } };
      await schemaOnce().catch(() => null);
      const jobId = idFor('pack');
      const traceId = clamp(params.trace_id, 40) || jobId;
      await q(`insert into siddhi_content_jobs (id,status,trace_id,input) values ('${jobId}','running','${qq(traceId)}','${qq(JSON.stringify(input))}'::jsonb)`);
      runBrief(jobId, traceId, input).catch(() => {});
      return json(res, 200, { ok: true, id: jobId, trace_id: traceId, status: 'running', message: 'Building now — watch the progress rail. Nothing publishes until you tap Approve.' });
    }
    return false;
  }

  /* housekeeping: media and job rows grow forever otherwise */
  function prune() {
    if (!mediaDirOk) return;
    try {
      const cutoff = Date.now() - RETENTION_DAYS * 86400000;
      for (const f of fs.readdirSync(MEDIA_DIR)) {
        const full = path.join(MEDIA_DIR, f);
        try { if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full); } catch { }
      }
      q(`delete from siddhi_content_jobs where created_at < now() - interval '${RETENTION_DAYS} days'`).catch(() => {});
    } catch { }
  }
  prune();
  setInterval(prune, 3600000).unref();

  return {
    handleGet, handlePost, facts, startImage, startVideo,
    /* Caps carry the reason, so any surface can say why a renderer is off instead of showing a dead button. */
    capabilities: () => ({
      image: mediaDirOk && !!OMNI_KEY, video: !!ffmpegReady,
      why_not: {
        image: !mediaDirOk ? 'the media volume is not mounted' : !OMNI_KEY ? 'OMNI_API_KEY is not set in the api container' : null,
        /* null means "not probed yet", which is not a reason a UI can act on — probe once so a disabled
         control always carries why it is disabled instead of looking broken. */
      video: ffmpegReady === null ? 'ffmpeg readiness has not been measured yet' : (ffmpegReady ? null : 'ffmpeg is not available in the api container')
      }
    })
  };
}
