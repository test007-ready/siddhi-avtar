'use strict';

/* The official WhatsApp Business (Meta Cloud API) line, read through the one SIDDHI CONNECT surface.
   This is NOT the self-hosted WAHA number: it is the connector the Owner authorised in Zernio, and
   every number here comes from a live provider call. A read that fails answers with the provider's
   own reason — never a confident zero, never an invented limit or price. */

const zernio = require('./zernio');

const ACCOUNT_CACHE_MS = 30_000;
let accountCache = null;
let accountCachedAt = 0;

function errText(e, cap) { return String((e && (e.error || e.message)) || e || 'unknown').slice(0, cap || 180); }
function clamp(v, n) { return String(v === null || v === undefined ? '' : v).slice(0, n); }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function list(v) { return Array.isArray(v) ? v : []; }

/* One WhatsApp Business account per workspace is the deployed reality; if the gateway ever reports
   more, the active one wins and the others are named in the response instead of silently merged. */
async function whatsappAccount(force) {
  if (!force && accountCache && Date.now() - accountCachedAt < ACCOUNT_CACHE_MS) return accountCache;
  if (!zernio.hasKey()) return { ok: false, reason: 'not_configured', error: 'The posting gateway is not switched on for this workspace, so no official WhatsApp account can be read.' };
  const r = await zernio.accounts();
  if (!r.ok) return { ok: false, reason: 'gateway_error', error: errText(r.error || r, 180) };
  const all = list(r.accounts).filter((a) => String(a.platform || '').toLowerCase() === 'whatsapp');
  const active = all.filter((a) => a.active !== false);
  const pick = active[0] || all[0];
  if (!pick) return { ok: false, reason: 'no_account', error: 'No official WhatsApp Business number is connected through SIDDHI CONNECT yet. Open Connect → WhatsApp Business and complete Meta consent; the inbox reads this line only.' };
  const out = { ok: true, id: String(pick.id || ''), name: clamp(pick.name || pick.username, 120), others: all.length - 1 };
  accountCache = out; accountCachedAt = Date.now();
  return out;
}

async function read(path, opts) {
  /* The gateway client pins its own version prefix, so a short internal path is still routed to the
     published endpoint instead of being rejected before it leaves the process. */
  const clean = String(path || '').trim();
  const r = await zernio.call(/^\/v1\//.test(clean) ? clean : '/v1' + (clean.startsWith('/') ? clean : '/' + clean), opts || {});
  if (!r.ok) return { ok: false, status: r.status || 0, error: errText(r.error || r.json || r, 200) };
  const body = r.json;
  if (typeof body === 'string') { try { return { ok: true, body: JSON.parse(body) }; } catch { return { ok: false, error: 'The gateway returned a response that is not JSON.' }; } }
  return { ok: true, body: body || {} };
}

/* Meta's health block is the reason sends fail, so keep the entity reasons instead of dropping them. */
function readHealth(phone) {
  const health = (phone && phone.health_status) || {};
  const entities = list(health.entities).map((e) => ({
    type: clamp(e && e.entity_type, 40),
    value: clamp((e && (e.value || e.id)) || '', 60),
    reasons: list(e && e.reasons).map((r) => clamp(r && (r.error_message || r.reason || r), 160)).filter(Boolean),
  }));
  return {
    canSendMessage: clamp(health.can_send_message, 24) || 'UNKNOWN',
    entities,
    accountFinding: list((phone && phone.account_findings) || []).map((f) => clamp(f && (f.description || f), 160)).filter(Boolean),
  };
}

/* The variant is read back in full — footer, header format and the real button targets — because an
   edit replaces the whole component list on Meta. Anything not carried forward here would be
   silently deleted from the Owner's approved template. */
function readTemplates(body) {
  return list(body && (body.templates || body.data || body.items)).map((t) => {
    const components = list(t && (t.components || t.template_components));
    const ofType = (type) => components.filter((c) => c && String(c.type || '').toUpperCase() === type);
    const head = ofType('HEADER')[0] || {};
    const bodyText = clamp(ofType('BODY').map((c) => c.text || c.body_text || '')[0] || '', 1600);
    const specs = ofType('BUTTONS').flatMap((c) => list(c.buttons || c.items).map((b) => ({
      type: clamp(String(b && b.type || 'quick_reply').toLowerCase(), 24),
      text: clamp(b && (b.text || b.label), 60),
      url: clamp(b && b.url, 200),
      phone_number: clamp(b && (b.phone_number || b.phone), 24),
    }))).slice(0, 10);
    return {
      id: clamp(t && (t.id || t.templateId || (t.meta && t.meta.id)), 60),
      name: clamp(t && (t.name || t.template_name), 120),
      language: clamp(t && (t.language || t.language_code), 20),
      category: clamp(t && (t.category || t.template_category), 40),
      status: clamp(t && (t.status || t.template_status || t.verification_status), 40).toUpperCase(),
      rejectionReason: clamp(t && (t.rejected_reason || t.rejection_reason || (t.meta && t.meta.rejected_reason)), 300),
      reason: clamp(t && t.reason, 120),
      ttlSeconds: num(t && (t.message_send_ttl_seconds ?? t.ttl_seconds)),
      parameterFormat: clamp(t && (t.parameter_format || t.parameterFormat), 16).toUpperCase(),
      header: clamp(head.text || head.header_text || '', 60),
      headerFormat: clamp(head.format || (head.text ? 'text' : ''), 16).toLowerCase(),
      headerExample: clamp(list(head.example && (head.example.header_url || head.example.header_handles))[0] || '', 400),
      bodyText,
      footerText: clamp(ofType('FOOTER').map((c) => c.text || '')[0] || '', 100),
      buttonSpecs: specs,
      buttons: specs.map((s) => s.text || s.type),
      variables: (bodyText.match(/{{\s*[0-9a-zA-Z_]+\s*}}/g) || []).slice(0, 12).map((v) => clamp(v, 40)),
      lastUpdated: clamp(t && (t.updatedAt || t.last_updated || t.modified), 40),
    };
  }).filter((t) => t.name);
}

/* One call per panel: everything the Manage surface needs, with a per-section honest verdict. */
async function state() {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error, sections: {} };
  const id = account.id;
  const [info, profile, numbers, usage, templates] = await Promise.all([
    read('/whatsapp/number-info?accountId=' + encodeURIComponent(id)),
    read('/whatsapp/business-profile?accountId=' + encodeURIComponent(id)),
    read('/whatsapp/phone-numbers?accountId=' + encodeURIComponent(id)),
    read('/usage'),
    read('/whatsapp/templates?accountId=' + encodeURIComponent(id)),
  ]);
  const phone = (info.ok && (info.body.phone || info.body)) || null;
  const bp = (profile.ok && (profile.body.businessProfile || profile.body.business_profile || profile.body)) || null;
  const connected = list(numbers.ok && (numbers.body.connected || numbers.body.numbers));
  const usageBody = (usage.ok && usage.body) || {};
  const sections = {
    account: { ok: true, id, label: account.name, others: account.others },
    number: info.ok ? {
      ok: true,
      display: clamp(phone && phone.display_phone_number, 40),
      verifiedName: clamp(phone && phone.verified_name, 120),
      qualityRating: clamp(phone && phone.quality_rating, 20).toUpperCase(),
      limitTier: clamp(phone && (phone.messaging_limit_tier || phone.whatsapp_business_manager_messaging_limit), 24),
      nameStatus: clamp(phone && phone.name_status, 40),
      codeVerification: clamp(phone && phone.code_verification_status, 40),
      platformType: clamp(phone && phone.platform_type, 30),
      official: phone && phone.is_official_business_account === true,
      connectionStatus: clamp(phone && phone.status, 30).toUpperCase(),
      throughput: clamp(phone && phone.throughput && phone.throughput.level, 24),
      health: readHealth(phone),
    } : { ok: false, error: info.error },
    profile: profile.ok ? {
      ok: true,
      about: clamp(bp && bp.about, 200),
      address: clamp(bp && bp.address, 200),
      email: clamp(bp && bp.email, 120),
      websites: list(bp && bp.websites).slice(0, 4).map((w) => clamp(w, 160)),
      description: clamp(bp && bp.description, 700),
    } : { ok: false, error: profile.error },
    lines: numbers.ok ? {
      ok: true,
      connected: connected.slice(0, 10).map((n) => ({
        phone: clamp(n && (n.phoneNumber || n.phone), 40),
        display: clamp(n && n.displayName, 120),
        connectedAt: clamp(n && n.connectedAt, 40),
        calling: n && n.callingEnabled === true,
      })),
      sandbox: numbers.body && numbers.body.sandbox ? {
        phone: clamp(numbers.body.sandbox.phoneNumber, 40),
        template: clamp((numbers.body.sandbox.template && numbers.body.sandbox.template.name) || '', 80),
      } : null,
    } : { ok: false, error: numbers.error },
    billing: usage.ok ? {
      ok: true,
      plan: clamp(usageBody.planName || (usageBody.plan && usageBody.plan.name), 60),
      period: clamp(usageBody.billingPeriod, 30),
      connectedAccounts: num(usageBody.usage && usageBody.usage.connectedAccounts),
      spendCents: num(usageBody.spend && usageBody.spend.currentPeriodCents),
      creditsCents: num(usageBody.spend && (usageBody.spend.creditsRemainingCents ?? usageBody.spend.remainingCents ?? usageBody.creditsRemainingCents)),
      hasAccess: usageBody.hasAccess === true,
      suspended: Boolean(usageBody.suspendedAt),
      suspensionReason: clamp(usageBody.suspensionReason, 160),
      addressInvalid: usageBody.billingAddressInvalid === true,
    } : { ok: false, error: usage.error },
    templates: templates.ok ? { ok: true, items: readTemplates(templates.body).slice(0, 40) } : { ok: false, error: templates.error },
  };
  const anyOk = Object.keys(sections).filter((k) => k !== 'account').some((k) => sections[k] && sections[k].ok);
  return { ok: anyOk, source: 'zernio', fetchedAt: new Date().toISOString(), sections };
}

/* Meta reports conversation volume and cost per pricing category. Rows with a null cost are shown as
   "not reported" by the client — a missing price is never rendered as a free message. */
async function pricing(days) {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error };
  const span = Math.min(120, Math.max(1, num(days) || 30));
  const end = new Date();
  const start = new Date(end.getTime() - span * 86_400_000);
  const q = '/whatsapp/pricing-analytics?accountId=' + encodeURIComponent(account.id)
    + '&start=' + encodeURIComponent(start.toISOString())
    + '&end=' + encodeURIComponent(end.toISOString()) + '&granularity=DAILY';
  const r = await read(q);
  if (!r.ok) return { ok: false, error: r.error, days: span };
  const points = list(r.body && r.body.dataPoints).map((p) => ({
    day: clamp(p && p.start, 24).slice(0, 10),
    category: clamp(p && p.pricingCategory, 40).toUpperCase(),
    type: clamp(p && p.pricingType, 40),
    tier: clamp(p && p.tier, 24),
    country: clamp(p && p.country, 10),
    volume: num(p && p.volume),
    cost: num(p && p.cost),
  }));
  return { ok: true, days: span, phone: clamp(r.body && r.body.phoneNumber, 20), points: points.slice(0, 400) };
}

/* ── the template lifecycle, on the wire shapes the gateway documents ────────────────────────
   Component `type` and header `format` are lowercase on this API (verified against the published
   client models on 28 Nov 2026) — the uppercase names Meta's own REST docs use are rejected here.
   Three rules shape everything below, and each one is a rule the Owner loses data to if the panel
   pretends otherwise: a template is addressed by name + LANGUAGE (one Meta id per variant); name,
   language and category can never change after creation; and a name stays locked for 30 days after
   its last variant is deleted. */

const TEMPLATE_NAME = /^[a-z][a-z0-9_]{1,49}$/;
const CATEGORY = new Set(['MARKETING', 'UTILITY', 'AUTHENTICATION']);
const HEADER_FORMAT = new Set(['text', 'image', 'video', 'gif', 'document', 'location']);
const EDITABLE = new Set(['APPROVED', 'REJECTED', 'PAUSED']);
const TTL_RANGE = { AUTHENTICATION: [30, 900], UTILITY: [30, 43200], MARKETING: [43200, 2592000] };

/* -1 is documented as create-only ("keep Meta's default"); an edit carrying -1 is treated by Meta as
   an empty change, so it is refused here rather than silently accepted. */
function ttlProblem(category, ttl, editing) {
  const range = TTL_RANGE[category];
  if (!range) return 'Unknown category.';
  if (ttl === -1) return editing ? 'A delivery window edit must be a real number of seconds, not -1.' : null;
  if (ttl < range[0] || ttl > range[1]) {
    return category + ' templates take a delivery window between ' + range[0] + ' and ' + range[1] + ' seconds.';
  }
  return null;
}

/* Buttons are the part owners get rejected for, so only the three kinds a text panel can honestly
   build are accepted here. Anything else (otp, copy_code, flow, mpm) belongs in a template Meta
   expects from an app, and saying so is better than sending a payload Meta will bounce. */
function buildButtons(raw) {
  const out = [];
  for (const b of list(raw).slice(0, 10)) {
    const type = String((b && b.type) || 'quick_reply').trim().toLowerCase().replace(/[\s-]+/g, '_');
    const text = clamp(String((b && (b.text || b.label)) || '').trim(), 60);
    if (type === 'quick_reply') {
      if (!text) return { error: 'A quick-reply button needs its label.' };
      out.push({ type: 'quick_reply', text });
    } else if (type === 'url') {
      const url = clamp(String((b && b.url) || '').trim(), 200);
      if (!text) return { error: 'A URL button needs its label.' };
      if (!/^https?:\/\/\S+$/i.test(url)) return { error: 'A URL button needs a full https:// address (a {{1}} suffix is allowed for a per-message path).' };
      out.push({ type: 'url', text, url });
    } else if (type === 'phone_number') {
      const phone = String((b && (b.phone || b.phone_number)) || '').trim();
      if (!text) return { error: 'A phone button needs its label.' };
      if (!/^\+?[0-9 -]{6,20}$/.test(phone)) return { error: 'A phone button needs a dialable number.' };
      out.push({ type: 'phone_number', text, phone_number: phone.replace(/[^\d+]/g, '') });
    } else {
      return { error: 'This panel builds quick_reply, url and phone_number buttons. An otp, copy_code or flow template has to be created in Meta Business Manager.' };
    }
  }
  return { buttons: out };
}

/* A header is only sent when the caller asks for one: an approved template edited without touching
   its header must come back with that header intact, and an empty header component is what Meta
   rejects. Media headers carry the example URL Meta previews; location headers carry nothing. */
function buildComponents(input) {
  const o = input || {};
  const components = [];
  const format = String(o.header_format || o.headerFormat || (o.header_url || o.headerUrl ? 'image' : 'text')).trim().toLowerCase();
  if (!HEADER_FORMAT.has(format)) return { error: 'A header is text, image, video, gif, document or location.' };
  const headerText = clamp(String(o.header || '').trim(), 60);
  const headerExample = clamp(String(o.header_url || o.headerUrl || '').trim(), 400);
  const wantsHeader = Boolean(o.no_header) ? false : Boolean(headerText || headerExample || format === 'location');
  if (wantsHeader) {
    if (format === 'text') {
      if (!headerText) return { error: 'A text header needs its line.' };
      components.push({ type: 'header', format: 'text', text: headerText });
    } else if (format === 'location') {
      components.push({ type: 'header', format: 'location' });
    } else {
      if (!/^https?:\/\/\S+$/i.test(headerExample)) return { error: 'A ' + format + ' header needs the media URL Meta should use as the example.' };
      components.push({ type: 'header', format, example: { header_url: [headerExample] } });
    }
  }
  const bodyText = String(o.body || '').trim();
  if (bodyText.length < 4) return { error: 'The body text is required.' };
  if (bodyText.length > 1600) return { error: 'The body text must be under 1600 characters.' };
  components.push({ type: 'body', text: clamp(bodyText, 1600) });
  const footer = clamp(String(o.footer || '').trim(), 100);
  if (footer) components.push({ type: 'footer', text: footer });
  const built = buildButtons(o.buttons);
  if (built.error) return { error: built.error };
  if (built.buttons.length) components.push({ type: 'buttons', buttons: built.buttons });
  return { components };
}

function readCreateResult(body, fallback) {
  const t = (body && (body.template || body.data || body.variant)) || body || {};
  const nested = t.template && typeof t.template === 'object' ? t.template : t;
  return {
    id: clamp(nested.id || nested.templateId || (fallback && fallback.id), 60),
    name: clamp(nested.name || (fallback && fallback.name), 120),
    language: clamp(nested.language || (fallback && fallback.language), 20),
    category: clamp(nested.category || (fallback && fallback.category), 40),
    status: clamp(nested.status || nested.verification_status || 'PENDING', 40).toUpperCase(),
    rejectionReason: clamp(nested.rejected_reason || nested.rejection_reason, 300),
  };
}

/* Submitting a template starts a Meta review and reserves a name on the Owner's WABA for 30 days
   past deletion, so it is an owner-tap action in the panel — this function never runs on its own. */
async function createTemplate(input) {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error };
  const o = input || {};
  const name = String(o.name || '').trim().toLowerCase();
  const category = String(o.category || '').trim().toUpperCase();
  const language = String(o.language || 'en_US').trim();
  const libraryName = clamp(String(o.library_template_name || o.libraryTemplateName || '').trim(), 80);
  const ttl = num(o.ttl_seconds ?? o.ttl ?? o.message_send_ttl_seconds);
  if (!TEMPLATE_NAME.test(name)) return { ok: false, error: 'Template names are lowercase letters, numbers and underscores, starting with a letter (2–50 characters).' };
  if (!CATEGORY.has(category)) return { ok: false, error: 'Pick a Meta category: MARKETING, UTILITY or AUTHENTICATION.' };
  if (!/^[a-z]{2}_[A-Z]{2}$/.test(language)) return { ok: false, error: 'Language must look like en_US, hi_IN or es_ES.' };
  if (ttl !== null && ttl !== -1) {
    const bad = ttlProblem(category, ttl);
    if (bad) return { ok: false, error: bad };
  }
  const body = { accountId: account.id, name, category, language };
  if (libraryName) {
    /* Library templates are already approved by Meta, so this is the path that sends today rather
       than after a review. Components must be omitted — they are what the library supplies. */
    body.library_template_name = libraryName;
    const inputs = o.library_body_inputs || o.libraryTemplateBodyInputs;
    if (inputs && typeof inputs === 'object' && !Array.isArray(inputs) && Object.keys(inputs).length) {
      body.library_template_body_inputs = JSON.parse(JSON.stringify(inputs));
    }
    const lb = list(o.library_button_inputs || o.libraryTemplateButtonInputs).slice(0, 3);
    if (lb.length) body.library_template_button_inputs = JSON.parse(JSON.stringify(lb));
  } else {
    const built = buildComponents(o);
    if (built.error) return { ok: false, error: built.error };
    body.components = built.components;
  }
  if (ttl !== null) body.message_send_ttl_seconds = ttl;
  const r = await read('/whatsapp/templates', { method: 'POST', body });
  if (!r.ok) return { ok: false, error: r.error, name, status: r.status };
  const out = readCreateResult(r.body, { name, language, category });
  return Object.assign({
    ok: true,
    mode: libraryName ? 'library' : 'custom',
    review: out.status === 'APPROVED' ? 'Library templates arrive approved — this one can be sent immediately.' : 'Submitted to Meta for verification. Review usually finishes within a few hours, and the panel re-reads the status from Meta on every open.',
    detail: clamp((r.body && (r.body.message || r.body.detail)) || '', 240)
  }, out);
}

/* The list the Manage panel shows: straight from Meta, one row per name + language, never from a
   local cache of what was submitted. */
async function templates(opts) {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error };
  const qp = ['accountId=' + encodeURIComponent(account.id)];
  const wantedName = clamp(String((opts && opts.name) || '').trim(), 60);
  const wantedLang = clamp(String((opts && opts.language) || '').trim(), 12);
  const wantedStatus = clamp(String((opts && opts.status) || '').trim(), 24).toUpperCase();
  if (wantedName) qp.push('name=' + encodeURIComponent(wantedName));
  if (wantedLang) qp.push('language=' + encodeURIComponent(wantedLang));
  if (wantedStatus) qp.push('status=' + encodeURIComponent(wantedStatus));
  const r = await read('/whatsapp/templates?' + qp.join('&'));
  if (!r.ok) return { ok: false, error: r.error };
  const items = readTemplates(r.body);
  return { ok: true, items: items.slice(0, 60), count: items.length, accountId: account.id };
}

/* Editing is where owners get burned: a component change sends the variant back to review, which
   makes it unsendable until Meta finishes. So the current status is re-read from Meta first and a
   PENDING variant is refused before anything goes on the wire. */
async function editTemplate(input) {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error };
  const o = input || {};
  const id = clamp(String(o.id || o.templateId || '').trim(), 60);
  const name = clamp(String(o.name || '').trim().toLowerCase(), 60);
  const language = clamp(String(o.language || '').trim(), 12);
  const ttl = num(o.ttl_seconds ?? o.ttl ?? o.message_send_ttl_seconds);
  if (!id && !name) return { ok: false, error: 'Name the template (or give its Meta id) to edit.' };
  if (ttl !== null && ttl <= 0) return { ok: false, error: 'A delivery-window edit must be a real number of seconds — Meta reads -1 as an empty change here.' };
  const hasComponents = Boolean(o.header || o.header_format || o.header_url || o.body || o.footer || o.no_header || list(o.buttons).length || list(o.button_specs).length);
  if (!hasComponents && ttl === null) return { ok: false, error: 'Nothing to change — edit the text or the delivery window.' };

  const listOut = await read('/whatsapp/templates?' + 'accountId=' + encodeURIComponent(account.id));
  if (!listOut.ok) return { ok: false, error: 'The current template state could not be read from Meta: ' + listOut.error };
  const family = readTemplates(listOut.body).filter((t) => (id ? t.id === id : t.name.toLowerCase() === name));
  if (!family.length) return { ok: false, error: 'Meta has no ' + (id ? 'template with id ' + id : 'template named "' + name + '"') + ' on this account.' };
  if (family.length > 1 && !id && !language) {
    return { ok: false, error: '"' + name + '" exists in ' + family.length + ' languages (' + family.map((f) => f.language).join(', ') + '). Pick one — a name alone cannot address a variant.' };
  }
  const variant = id ? family[0] : (family.find((f) => f.language === language) || family.find((f) => String(f.language).toLowerCase().startsWith(String(language).toLowerCase().slice(0, 2))) || family[0]);
  if (!EDITABLE.has(variant.status)) {
    return { ok: false, error: '"' + variant.name + '" (' + variant.language + ') is ' + variant.status + '. Meta only lets APPROVED, REJECTED or PAUSED variants be edited'
      + (variant.status === 'PENDING' ? ' — this one is already under review, so wait for the outcome.' : '.') };
  }
  if (ttl !== null) {
    const bad = ttlProblem(variant.category, ttl, true);
    if (bad) return { ok: false, error: bad };
  }
  const body = { accountId: account.id };
  if (!id && variant.language) body.language = variant.language;
  if (ttl !== null) body.message_send_ttl_seconds = ttl;
  if (hasComponents) {
    /* An edit replaces the whole component list, so every part the owner did not touch is carried
       forward from what Meta currently holds. `no_header:true` is the only way to drop one. */
    const merged = {
      no_header: o.no_header === true || (o.header === '' && !o.header_url && !variant.headerFormat),
      header_format: o.header_format || o.headerFormat || variant.headerFormat || (variant.header ? 'text' : ''),
      header: o.header === undefined ? variant.header : o.header,
      header_url: o.header_url || o.headerUrl || variant.headerExample || '',
      body: o.body === undefined ? variant.bodyText : o.body,
      footer: o.footer === undefined ? variant.footerText : o.footer,
      buttons: o.buttons === undefined ? variant.buttonSpecs : o.buttons,
    };
    if (!merged.body) return { ok: false, error: 'A template must keep its body text — this variant came back from Meta without one, so read it again before editing.' };
    const built = buildComponents(merged);
    if (built.error) return { ok: false, error: built.error };
    body.components = built.components;
  }
  const path = id ? '/whatsapp/templates/id/' + encodeURIComponent(id) : '/whatsapp/templates/' + encodeURIComponent(variant.name);
  const r = await read(path, { method: 'PATCH', body });
  if (!r.ok) return { ok: false, error: r.error, name: variant.name, status: r.status };
  const out = readCreateResult(r.body, variant);
  return Object.assign({
    ok: true,
    before: variant.status,
    ttlOnly: !hasComponents,
    detail: hasComponents
      ? 'Sent back to Meta for review — the variant stays unsendable until it comes back APPROVED. Meta allows one edit per 24 hours and ten per 30 days.'
      : 'A delivery-window change does not go back to review: the variant stays APPROVED.'
  }, out);
}

/* Deletion is destructive and Meta holds the name for 30 days, so a bare name is refused unless the
   caller says out loud that every language variant should go. */
async function deleteTemplate(input) {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error };
  const o = input || {};
  const id = clamp(String(o.id || o.templateId || '').trim(), 60);
  const name = clamp(String(o.name || '').trim().toLowerCase(), 60);
  const language = clamp(String(o.language || '').trim(), 12);
  const q = 'accountId=' + encodeURIComponent(account.id);
  let path = '';
  let scope = '';
  if (id) {
    path = '/whatsapp/templates/id/' + encodeURIComponent(id);
    scope = 'one variant (Meta id ' + id + ')';
  } else if (!name) {
    return { ok: false, error: 'Name the template to delete, or give its Meta id.' };
  } else if (language) {
    path = '/whatsapp/templates/' + encodeURIComponent(name) + '?' + q + '&language=' + encodeURIComponent(language);
    scope = 'the ' + language + ' variant of ' + name;
  } else {
    if (o.confirm_all !== true && o.allLanguages !== true) {
      const listOut = await read('/whatsapp/templates?' + q);
      const langs = listOut.ok ? readTemplates(listOut.body).filter((t) => t.name.toLowerCase() === name).map((t) => t.language) : [];
      return { ok: false, error: 'Without a language this deletes EVERY variant of "' + name + '"'
        + (langs.length ? ' (' + langs.join(', ') + ')' : '') + '. Say so explicitly to proceed.' };
    }
    path = '/whatsapp/templates/' + encodeURIComponent(name) + '?' + q;
    scope = 'every language variant of ' + name;
  }
  const r = await read(path, { method: 'DELETE' });
  if (!r.ok) return { ok: false, error: r.error, name, status: r.status };
  return {
    ok: true,
    scope,
    name,
    detail: clamp((r.body && (r.body.message || r.body.detail)) || 'Deleted on Meta.', 200),
    notice: 'An approved variant goes through PENDING_DELETION first, and Meta will not release the name for 30 days.'
  };
}

/* What has to be true before a template can open a conversation, read live instead of assumed. The
   panel renders these as a checklist, so a block here is the difference between "WhatsApp is broken"
   and "the display name is still with Meta". */
async function setup() {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error };
  const id = account.id;
  const [info, displayName, events, numbers] = await Promise.all([
    read('/whatsapp/number-info?accountId=' + encodeURIComponent(id)),
    read('/whatsapp/business-profile/display-name?accountId=' + encodeURIComponent(id)),
    read('/whatsapp/account-events?accountId=' + encodeURIComponent(id) + '&limit=12'),
    read('/whatsapp/phone-numbers?accountId=' + encodeURIComponent(id)),
  ]);
  const phone = (info.ok && (info.body.phone || info.body)) || null;
  const dn = (displayName.ok && (displayName.body.displayName || displayName.body)) || null;
  const evs = list(events.ok && (events.body.events || events.body.data || events.body.items)).slice(0, 12).map((e) => ({
    type: clamp(e && (e.type || e.event || e.name), 60),
    at: clamp(e && (e.createdAt || e.created_at || e.occurredAt || e.time), 40),
    detail: clamp((e && (e.description || e.detail || e.message || e.reason)) || '', 240),
    status: clamp(e && (e.status || e.outcome), 40).toUpperCase(),
  }));
  const canSend = clamp(phone && phone.health_status && phone.health_status.can_send_message, 24).toUpperCase();
  const nameStatus = clamp(dn && (dn.status || dn.verification_status), 40).toUpperCase();
  const codeStatus = clamp(phone && phone.code_verification_status, 40).toUpperCase();
  const tpl = await templates({});
  const approved = tpl.ok ? tpl.items.filter((t) => t.status === 'APPROVED').length : 0;
  const steps = [
    { key: 'connected', label: 'Number connected through SIDDHI CONNECT', state: 'DONE', detail: clamp((phone && phone.display_phone_number) || account.name || id, 60) },
    { key: 'register', label: 'Registered on the Cloud API', state: canSend === 'AVAILABLE' || canSend === 'LIMITED' ? 'DONE' : 'CHECK',
      fix: 'If every send fails with "(#200) You do not have the necessary permission", the number was registered with the managed default PIN. Re-register it with the two-step verification PIN set on the number — that PIN is typed by its owner and is never collected here.' },
    { key: 'can_send', label: 'Messaging permission', state: canSend === 'AVAILABLE' ? 'DONE' : (canSend === 'LIMITED' ? 'LIMITED' : (canSend === 'NO_MEDIA_SENDING' ? 'LIMITED' : 'BLOCKED')),
      fix: canSend === 'LIMITED' ? 'Meta is limiting this account (usually an unapproved display name or low quality rating). Grow the conversation list and get the display name approved.' : 'Meta is not letting this number send. Read the health reasons in the status card, then re-register the number.' },
    { key: 'verified', label: 'Business verification on the number', state: codeStatus === 'VERIFIED' ? 'DONE' : (codeStatus === 'NOT_VERIFIED' ? 'CHECK' : 'UNKNOWN'),
      fix: 'A NOT_VERIFIED number is fine for business-initiated sends once a display name is approved; it only blocks the green tick.' },
    { key: 'display_name', label: 'Display name approved by Meta', state: nameStatus === 'APPROVED' ? 'DONE' : (nameStatus === 'PENDING' ? 'REVIEW' : (nameStatus === 'REJECTED' ? 'BLOCKED' : 'UNKNOWN')),
      detail: clamp(dn && (dn.display_name || dn.name), 120),
      fix: 'Request the name from the panel; Meta review takes 1–3 business days and the name must match the business on the Facebook Business Manager.' },
    { key: 'templates', label: 'At least one approved template', state: !tpl.ok ? 'UNKNOWN' : (approved ? 'DONE' : 'BLOCKED'),
      detail: tpl.ok ? approved + ' approved of ' + tpl.items.length + ' variant' + (tpl.items.length === 1 ? '' : 's') : '',
      fix: tpl.ok && !approved ? 'Outside the 24-hour customer window Meta only delivers an approved template. Create one now, or use a library template so there is no review wait.' : '' },
    { key: 'webhook', label: 'Realtime inbound events', state: 'PARTIAL',
      fix: 'SIDDHI polls the thread list instead of receiving pushes, so an inbound message appears within the poll interval rather than instantly. Add the SIDDHI callback URL in the gateway webhooks to make it push-based.' },
  ];
  return {
    ok: true,
    accountId: id,
    fetchedAt: new Date().toISOString(),
    readErrors: { number_info: info.ok ? '' : info.error, display_name: displayName.ok ? '' : displayName.error, events: events.ok ? '' : events.error, lines: numbers.ok ? '' : numbers.error },
    number: phone ? {
      display: clamp(phone.display_phone_number, 40),
      verifiedName: clamp(phone.verified_name, 120),
      quality: clamp(phone.quality_rating, 20).toUpperCase(),
      tier: clamp(phone.messaging_limit_tier || phone.whatsapp_business_manager_messaging_limit, 24),
      throughput: clamp(phone.throughput && phone.throughput.level, 24),
      health: readHealth(phone),
    } : null,
    steps,
    blockers: steps.filter((s) => s.state === 'BLOCKED').map((s) => s.label),
    events: evs,
    events_error: events.ok ? '' : events.error,
    templates: tpl.ok ? { ok: true, approved, total: tpl.items.length } : { ok: false, error: tpl.error },
  };
}

/* Meta's pre-approved library has no read endpoint on this gateway (verified against the published
   WhatsApp API surface on 28 Nov 2026), so availability is only ever proven by the create call that
   names it. createTemplate's library mode is that call; this reads back what the account already
   holds under the name so the panel never claims a library template is live when it is not. */
async function library(name) {
  const wanted = clamp(String(name || '').trim(), 80);
  if (!wanted) return { ok: false, error: 'Name a Meta library template, e.g. appointment_reminder or auto_pay_reminder_1.' };
  const r = await read('/whatsapp/templates?name=' + encodeURIComponent(wanted));
  if (!r.ok) return { ok: false, error: r.error, name: wanted };
  const items = readTemplates(r.body);
  return { ok: true, name: wanted, found: items.length > 0, items: items.slice(0, 10) };
}

/* Re-running Cloud API registration is the documented fix for a connected number that fails every
   send with "(#200) You do not have the necessary permission": the connect flows register with a
   managed default PIN, and Meta rejects that for a number with its own two-step PIN. Omitting the
   PIN here uses that managed default, so no secret ever crosses our wire. If the number has its own
   PIN, the owner re-registers it themselves — a two-step verification PIN is never collected in this
   app. This mutates the Owner's Meta account, so it is an owner-tap route, never automatic. */
async function register() {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error };
  const r = await read('/accounts/' + encodeURIComponent(account.id) + '/whatsapp/register', { method: 'POST', body: {} });
  if (!r.ok) return { ok: false, error: r.error, accountId: account.id };
  return {
    ok: true,
    accountId: account.id,
    status: clamp((r.body && (r.body.status || r.body.state)) || 'submitted', 40).toUpperCase(),
    detail: clamp((r.body && (r.body.message || r.body.detail)) || 'Registration re-submitted with the managed default PIN.', 240),
    verify: 'Read the messaging permission again in a minute — the panel asks Meta, it does not remember.',
  };
}


/* One batch is capped so a mis-clicked "select all" can never park thousands of sends in Approvals. */
const MAX_TRIGGER_LEADS = 50;

/* Only a template Meta has APPROVED on THIS account can open a conversation outside the 24-hour window,
   so the plan re-reads the template list from the gateway instead of trusting anything the browser
   sends. It returns the exact gateway calls that WOULD go out; it never calls a send endpoint. */
async function planTrigger(input) {
  const account = await whatsappAccount();
  if (!account.ok) return { ok: false, reason: account.reason, error: account.error };
  const wanted = String((input && input.template) || '').trim();
  if (!wanted) return { ok: false, error: 'Pick the approved template you want to send.' };
  const raw = list(input && input.leads);
  if (!raw.length) return { ok: false, error: 'Select at least one lead to receive this template.' };
  if (raw.length > MAX_TRIGGER_LEADS) return { ok: false, error: 'One trigger holds ' + MAX_TRIGGER_LEADS + ' leads. Run it again for the rest.' };
  const listOut = await read('/whatsapp/templates?accountId=' + encodeURIComponent(account.id));
  if (!listOut.ok) return { ok: false, error: 'The template list could not be read from Meta: ' + listOut.error };
  /* One name is a FAMILY of language variants, each with its own approval. Sending the first one the
     list happens to return would put a hi_IN text on an en_US lead, so the variant is chosen
     explicitly here and the batch is refused when the choice is genuinely ambiguous. */
  const family = readTemplates(listOut.body).filter((t) => t.name.toLowerCase() === wanted.toLowerCase());
  if (!family.length) return { ok: false, error: 'Meta has no template named "' + clamp(wanted, 60) + '" on this account.' };
  const wantLang = clamp(String((input && input.language) || '').trim(), 12);
  const match = wantLang
    ? (family.find((t) => t.language === wantLang) || family.find((t) => String(t.language).toLowerCase().startsWith(wantLang.slice(0, 2).toLowerCase())))
    : (family.length === 1 ? family[0] : null);
  if (!match) {
    return { ok: false, error: wantLang
      ? '"' + clamp(wanted, 60) + '" has no ' + wantLang + ' variant on Meta. Available: ' + family.map((f) => f.language).join(', ') + '.'
      : '"' + clamp(wanted, 60) + '" exists in ' + family.length + ' languages (' + family.map((f) => f.language).join(', ') + '). Pick one.' };
  }
  if (match.status !== 'APPROVED') {
    return { ok: false, error: '"' + match.name + '" (' + match.language + ') is ' + match.status + ' — only an approved template can be sent.' + (match.rejectionReason ? ' Meta said: ' + match.rejectionReason : '') };
  }
  const language = match.language;
  const slots = match.variables.length;
  const sends = [];
  const skipped = [];
  const seen = new Set();
  for (const row of raw) {
    const item = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
    const label = clamp(item.name || item.label || '', 80);
    const phone = String(item.phone || item.to || '').replace(/[^\d+]/g, '').replace(/^\+/, '');
    if (!/^\d{8,15}$/.test(phone)) { skipped.push({ label: label || '(no name)', reason: 'No usable phone number on this lead.' }); continue; }
    if (seen.has(phone)) { skipped.push({ label: label || phone, reason: 'Already in this batch.' }); continue; }
    seen.add(phone);
    const params = list(item.vars || item.params).map((v) => clamp(v, 200)).filter((v) => v.length);
    if (params.length !== slots) {
      skipped.push({
        label: label || phone,
        reason: slots
          ? 'This template needs ' + slots + ' value' + (slots === 1 ? '' : 's') + ', this lead has ' + params.length + '.'
          : 'This template takes no values, so remove the ones supplied.',
      });
      continue;
    }
    sends.push({
      label: label || phone,
      /* The staged body is the INTERNAL open shape, not the gateway shape: an approved send replays
         through /api/whatsapp/open, so it gets the number validation re-run at tap time, the thread
         and traffic ledger entry, and a deterministic Idempotency-Key — a raw gateway row would
         deliver a second copy to the same lead if the owner re-tapped an op whose outcome was
         unknown, and the Unified Inbox would never show the message we sent. */
      body: {
        phone,
        template: match.name,
        language,
        ...(slots ? { vars: params } : {}),
      },
    });
  }
  if (!sends.length) {
    return { ok: false, error: 'Nothing was queued — ' + (skipped[0] ? skipped[0].reason : 'none of these leads can receive this template.') + (skipped.length > 1 ? ' (' + skipped.length + ' leads skipped.)' : ''), skipped };
  }
  return { ok: true, template: match.name, language, slots, sends, skipped, queued: sends.length, skippedCount: skipped.length };
}

module.exports = { state, pricing, templates, createTemplate, editTemplate, deleteTemplate, library, setup, register, planTrigger, whatsappAccount, readTemplates, buildComponents, buildButtons, ttlProblem };
