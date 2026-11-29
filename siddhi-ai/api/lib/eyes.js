/* SIDDHI eyes.js — vision for the machine body.
   Takes a screenshot data URL, asks a vision-capable route on OmniRoute
   (auto/best-vision → falls back to auto/vision) what it sees.
   Brain = Steel/CDP screenshots or Glassbox scrot — both flow through here. */
'use strict';

const OMNI_URL = process.env.OMNI_URL || 'http://siddhi-omniroute:20128';
const OMNI_KEY = process.env.OMNI_API_KEY || '';
const VISION_MODEL = process.env.OMNI_VISION_MODEL || 'auto/best-vision';
const VISION_FALLBACK = process.env.OMNI_VISION_FALLBACK || 'auto/vision';
const TIMEOUT_MS = Number(process.env.OMNI_VISION_TIMEOUT_MS || 45000);

async function ask(question, imageDataUrl) {
  if (!imageDataUrl || !/^data:image\//.test(imageDataUrl)) {
    return { ok: false, error: 'imageDataUrl must be a data:image/... URL' };
  }
  const q = String(question || 'Describe this screen precisely and call out anything actionable for an operator.').slice(0, 1200);
  const body = {
    model: VISION_MODEL,
    max_tokens: 800,
    temperature: 0.2,
    messages: [
      { role: 'system', content: 'You are SIDDHI-EYES. Answer strictly from what is visible in the screenshot. Be precise, terse, and concrete: visible text, layout, focused element, what a click would do. If you cannot see something, say so — never invent.' },
      { role: 'user', content: [
          { type: 'text', text: q },
          { type: 'image_url', image_url: { url: imageDataUrl } }
      ] }
    ]
  };
  const attempt = async (model) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(OMNI_URL + '/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(OMNI_KEY ? { Authorization: 'Bearer ' + OMNI_KEY } : {})
        },
        body: JSON.stringify({ ...body, model }),
        signal: ctl.signal
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) return { ok: false, status: r.status, error: (j && JSON.stringify(j).slice(0, 300)) || 'vision request failed' };
      const content = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!content) return { ok: false, error: 'empty vision response', raw: JSON.stringify(j).slice(0, 300) };
      return { ok: true, model, answer: String(content).trim() };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
    } finally {
      clearTimeout(t);
    }
  };
  const first = await attempt(VISION_MODEL);
  if (first.ok) return first;
  const second = await attempt(VISION_FALLBACK);
  if (second.ok) return second;
  return { ok: false, error: 'vision failed on both routes', primary: first.error, fallback: second.error };
}

module.exports = { ask, VISION_MODEL };
