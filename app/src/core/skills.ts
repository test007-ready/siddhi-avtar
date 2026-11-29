/**
 * Skills â€” hardcoded, deterministic playbooks for the two highest-value
 * prospect-outreach flows:
 *
 *   1. chrome_person  — "chrome search Jerry"         → Google the prospect
 *   2. chrome_query   — "search for X on chrome"      → search anything
 *   3. wa_message     — "message John on WhatsApp"    → compose + launch WA
 *   4. app_open       — "open whatsapp"               → launch a known app (hardcoded)
 *   5. notifications_read — "read my notifications"   → read own alerts
 *   6. watch_add/list/clear — "watch whatsapp messages from Jerry" → continuous always-on rule
 *
 * These skills are SHORT-CIRCUITS. The 3B model is used only to draft
 * message content, never to orchestrate taps. Everything runs offline, zero
 * 10+ second reasoning chains, ~2â€“5 s to result. Everything else falls back
 * to the normal ReAct agent.
 */

import { System } from './system';
import { Contacts, toWaMeNumber, maskNumber, type ContactLookup } from './contacts';
import { NativeTransport } from './transports';
import type { AgentEvent, ApprovalDecision, ApprovalRequest } from './types';

export type SkillId = 'chrome_person' | 'chrome_query' | 'wa_message' | 'notifications_read' | 'app_open' | 'watch_add' | 'watch_list' | 'watch_clear' | 'sms_message' | 'call_contact';

export interface SkillMatch {
  skill: SkillId;
  query: string;       // search query / target person / contact name
  message: string | null; // user-supplied message, or null â†’ model drafts
  phone: string | null;
}

/** Capitalized or uncapitalized single-word token that looks like a name. */
const NAME = "([A-Za-z][A-Za-z.'-]{1,40}(?: [A-Za-z][A-Za-z.'-]{0,40}){0,2})";

interface ChromePattern { re: RegExp; }
const CHROME_PATTERNS: ChromePattern[] = [
  // "chrome search John" / "chrome and search for Ravi"
  { re: /chrome\s+(and\s+)?(search(?:\s+for)?|find|look\s*up|google)\s+(?:for\s+)?(.+)$/i },
  // "search John on chrome" / "search for Priya on chrome"
  { re: /(?:search|find|look\s*up|google)\s+(?:for\s+)?(.+?)\s+(?:on|in|with)\s+(?:chrome|google)$/i },
  // "google for Aditya" / "google Vikram"
  { re: /google\s+(?:for\s+)?(.+)$/i },
  // "research <name>" / "tell me about <name>" / "find info on <name>"
  { re: /(?:research|tell\s+me\s+about|find\s+info(?:\s+on)?|prospect|brief\s+me\s+on)\s+(?:about\s+)?(.+)$/i },
];

const WA_PATTERNS: RegExp[] = [
  // "message John on WhatsApp saying hello" / "whatsapp John hi"
  new RegExp(`(whatsapp|whats\\s*app|wa|message|msg|dm|text)\\s*(?:send|to|message|dm)?\\s*(?:a\\s+|the\\s+|my\\s+)?${NAME}\\s*(?:on\\s+(?:whatsapp|whats\\s*app|wa)\\s*)?(?:saying|with|that|to\\s+say|:)?\\s*(.+)?$`, 'i'),
  // "send a personalized message to Priya"
  new RegExp(`(send|write|draft|compose)(?:\\s+a)?(?:\\s+personalized)?(?:\\s+outbound)?(?:\\s+message)?(?:\\s+to)?\\s+${NAME}(?:\\s+(?:on\\s+(?:whatsapp|whats\\s*app|wa)|about|with)\\s*(.+))?$`, 'i'),
];

/** Words that must never be treated as a contact/prospect name. */
const WA_NAME_STOPWORDS = new Set([
  'message', 'messages', 'reply', 'replies', 'text', 'texts', 'note', 'notes',
  'msg', 'dm', 'reminder', 'notification', 'update', 'followup', 'follow-up',
  'personalized', 'outbound', 'draft', 'send', 'a', 'an', 'the', 'my', 'your', 'one',
]);

function isMeaningfulName(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (!n) return false;
  if (WA_NAME_STOPWORDS.has(n)) return false;
  // Single short word that is just a common noun, not a person
  if (n.length <= 2) return false;
  return true;
}

/**
 * Hardcoded app launcher — the tiny model is never asked to route
 * "open whatsapp". Key = lowercase token the user says; value = package.
 * Aliases that vary by device are resolved natively (e.g. com.whatsapp → w4b).
 */
const APP_PACKAGES: Record<string, string> = {
  whatsapp: 'com.whatsapp',
  instagram: 'com.instagram.android',
  facebook: 'com.facebook.katana',
  telegram: 'org.telegram.messenger',
  snapchat: 'com.snapchat.android',
  chrome: 'com.android.chrome',
  youtube: 'com.google.android.youtube',
  gmail: 'com.google.android.gm',
  maps: 'com.google.android.apps.maps',
  calendar: 'com.google.android.calendar',
  drive: 'com.google.android.apps.docs',
  photos: 'com.google.android.apps.photos',
  gallery: 'com.google.android.apps.photos',
  calculator: 'com.google.android.calculator',
  clock: 'com.google.android.deskclock',
  alarm: 'com.google.android.deskclock',
  settings: 'com.android.settings',
  dialer: 'com.android.dialer',
  phone: 'com.android.dialer',
  contacts: 'com.android.contacts',
  sms: 'com.google.android.apps.messaging',
  messages: 'com.google.android.apps.messaging',
  notes: 'com.google.android.keep',
  keep: 'com.google.android.keep',
  spotify: 'com.spotify.music',
  netflix: 'com.netflix.mediaclient',
  flipkart: 'com.flipkart.android',
  playstore: 'com.android.vending',
  'play store': 'com.android.vending',
  store: 'com.android.vending',
};

const APP_OPEN_RE = /^(?:open|launch|start|fire\s*up|boot)\s+(?:the\s+|my\s+)?([a-z][a-z0-9+.\- ]{1,40}?)(?:\s+app)?$/i;

/** Escape regex metacharacters in a user-derived token. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface ParsedWatch {
  action: 'speak' | 'notify' | 'open_app';
  appPackage?: string;
  matchText?: string;
}

/**
 * Parse "whatsapp messages from jerry and read them aloud" into a rule.
 * Deterministic — no model involved.
 */
export function parseWatchPhrase(phrase: string): ParsedWatch {
  const lower = phrase.toLowerCase().trim();
  let action: ParsedWatch['action'] = 'speak';
  if (/\b(open|launch|start)\b/.test(lower)) action = 'open_app';
  else if (/\b(notify|alert|heads[- ]?up|tell)\b/.test(lower) && !/\b(read\s+aloud|speak|say|aloud|out\s+loud)\b/.test(lower)) {
    action = 'notify';
  }

  let appPackage: string | undefined;
  let appKey: string | undefined;
  for (const key of Object.keys(APP_PACKAGES)) {
    if (new RegExp(`\\b${escapeRegExp(key)}\\b`).test(lower)) {
      appPackage = APP_PACKAGES[key];
      appKey = key;
      break;
    }
  }

  let m = lower;
  if (appKey) m = m.replace(new RegExp(`\\b${escapeRegExp(appKey)}\\b`, 'g'), ' ');
  m = m.replace(/read\s+aloud|speak\s+it|speak|say|aloud|out\s+loud|to\s+me|notify\s+me|alert\s+me|tell\s+me|heads?[- ]?up/g, ' ');
  m = m.replace(/\b(messages?|messaging|texts?|texting|notifications?|notif|when|whenever|if|from|any|my|me|and|the|a|to|of|on|with|sends?|receive[sd]?|comes?|arrives?)\b/g, ' ');
  m = m.replace(/[,.!?]/g, ' ').replace(/\s+/g, ' ').trim();

  return {
    action,
    appPackage,
    matchText: m.length >= 2 ? m : undefined,
  };
}

function matchAppOpen(text: string): SkillMatch | null {
  const m = text.match(APP_OPEN_RE);
  if (!m) return null;
  const said = m[1].trim().toLowerCase();
  const pkg = APP_PACKAGES[said] ?? APP_PACKAGES[said.replace(/\s+/g, ' ')];
  if (!pkg) return null;
  return { skill: 'app_open', query: pkg, message: null, phone: null };
}

interface PendingWhatsApp {
  name: string;
  message: string | null;
  askedAt: number;
}

function readPendingWhatsApp(): PendingWhatsApp | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem('rahu.pendingWhatsApp');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingWhatsApp>;
    if (!parsed || typeof parsed.name !== 'string' || !parsed.name) return null;
    return { name: parsed.name, message: typeof parsed.message === 'string' ? parsed.message : null, askedAt: Number(parsed.askedAt) || 0 };
  } catch {
    return null;
  }
}

export function writePendingWhatsApp(state: PendingWhatsApp | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (state === null) localStorage.removeItem('rahu.pendingWhatsApp');
    else localStorage.setItem('rahu.pendingWhatsApp', JSON.stringify(state));
  } catch { /* storage unavailable */ }
}

// ---------- Silent SMS / CALL: pending-recipient state ----------

interface PendingCallish {
  name: string;
  kind: 'sms' | 'call';
  message: string | null;
  askedAt: number;
}

function readPendingCallish(): PendingCallish | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem('rahu.pendingCallish');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingCallish>;
    if (!parsed || typeof parsed.name !== 'string' || !parsed.name) return null;
    const kind = parsed.kind === 'call' ? 'call' : 'sms';
    return { name: parsed.name, kind, message: typeof parsed.message === 'string' ? parsed.message : null, askedAt: Number(parsed.askedAt) || 0 };
  } catch {
    return null;
  }
}

function writePendingCallish(state: PendingCallish | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (state === null) localStorage.removeItem('rahu.pendingCallish');
    else localStorage.setItem('rahu.pendingCallish', JSON.stringify(state));
  } catch { /* best-effort */ }
}

/**
 * Resolve a contact's number — tries the on-device contact list, asks for a
 * number if not found (remembers the context), requests contacts permission
 * if it is missing. Returns the digits-only number, or null if the user must
 * respond first.
 */
async function resolveContactNumber(
  name: string,
  message: string | null,
  kind: 'sms' | 'call',
  hooks: SkillHooks,
): Promise<string | null> {
  hooks.onEvent({ type: 'thought', text: `Checking your contacts for “${name}”…` } as AgentEvent);
  let lookup: ContactLookup | null = null;
  try {
    lookup = await Contacts.findContact({ name });
  } catch {
    lookup = null;
  }
  if (lookup && lookup.granted === false) {
    try { await Contacts.requestContactsPermission(); } catch { /* dialog is best-effort */ }
    writePendingCallish({ name, kind, message, askedAt: Date.now() });
    hooks.onEvent({
      type: 'final',
      text: `I need contacts access to find ${name}. Tap **Allow**, then ask again.`,
    } as AgentEvent);
    return null;
  }
  if (lookup?.found && lookup.numbers && lookup.numbers.length > 0) {
    const number = lookup.numbers[0];
    hooks.onEvent({ type: 'thought', text: `Found ${lookup.name ?? name} (${maskNumber(number)}) — using the mobile number.` } as AgentEvent);
    return number;
  }
  // Not in contacts — ask for the number, remember context
  writePendingCallish({ name, kind, message, askedAt: Date.now() });
  hooks.onEvent({
    type: 'final',
    text: `I couldn't find **${name}** in your contacts. What's their phone number? (Include the country code, e.g. 91…)`,
  } as AgentEvent);
  return null;
}

/**
 * Try to match the utterance to a known skill. Returns null if no match.
 * Order matters: wa_message runs before generic chrome_person so that
 * "message Vikram about chrome" routes to wa_message, not chrome_person.
 */
export function matchSkill(raw: string): SkillMatch | null {
  const text = raw.trim().replace(/\s+/g, ' ');

  // ---------- Instant: read notifications (no model round-trip) ----------
  // "read my notifications" / "what are my notifications" / "check alerts" etc.
  const notifMatch =
    /\b(read|check|show|list|see|what|any|hear|tell)\b[\s\S]{0,48}?\b(notif|alert)/i.test(text) ||
    /\b(notif|alert)\b[\s\S]{0,32}?\b(read|check|show|list|what|any|see|tell)/i.test(text) ||
    /^(read|check)\s+(my\s+)?(unread|recent)\b/i.test(text);
  if (notifMatch) {
    return { skill: 'notifications_read', query: '', message: null, phone: null };
  }

  // ---------- Hardcoded app launcher ("open whatsapp", "launch chrome") ----------
  const appOpen = matchAppOpen(text);
  if (appOpen) return appOpen;

  // ---------- Continuous watch rules ("watch whatsapp messages from Jerry") ----------
  const watchList = text.match(/^(?:list|show|view|which|what(?:\s+are)?)\s+(?:are\s+)?(?:my\s+)?(?:watch|watch\s*rules|watching)(?:\s*rules)?/i)
    || /^what\s+am\s+i\s+watching/i.exec(text);
  if (watchList) return { skill: 'watch_list', query: '', message: null, phone: null };
  const watchClear = text.match(/^(?:stop|clear|remove|delete)\s+watch(?:ing|es)?(?:\s*(?:all\s+)?(?:rules?|alerts?|all|everything))?\s*$|^(?:stop|clear|remove|delete)\s+watch\s+(?:rule\s*|number\s*)?(\d+)\s*$/i);
  if (watchClear) {
    const digits = watchClear[1] ?? /\d+/.exec(text)?.[0];
    return { skill: 'watch_clear', query: digits ?? 'all', message: null, phone: null };
  }
  const watchAdd = text.match(/^(?:watch|keep\s+an\s+eye(?:\s+out)?)\s+(?:for\s+|on\s+|out\s+for\s+|when\s+)?(.{3,120})$/i)
    || text.match(/^(?:alert|notify|tell|let\s+me\s+know|read\s+aloud|speak(?:\s+up)?|say)\s+me\s+(?:when|whenever|if)\s+(.{3,120})$/i);
  if (watchAdd) {
    return { skill: 'watch_add', query: watchAdd[1].trim(), message: null, phone: null };
  }

  // ---------- Silent background CALL ("call Jerry") ----------
  // Matches "call Jerry", "phone Jerry", "dial Jerry" — no WhatsApp detour.
  const callMatch = text.match(new RegExp(`^(?:call|phone|ring|dial)\\s+(?:up\\s+|to\\s+|my\\s+|the\\s+)?${NAME}\\s*$`, 'i'));
  if (callMatch) {
    const name = callMatch[1].trim();
    if (isMeaningfulName(name)) {
      return { skill: 'call_contact', query: name, message: null, phone: null };
    }
  }

  // ---------- Silent background SMS ("send sms to Jerry saying hello") ----------
  // Kept separate from the WhatsApp route so an unspecified "message Jerry"
  // still prefers WhatsApp — only explicit "sms"/"text" goes this path.
  // Requires an explicit separator ("saying"/"with"/":"/...) so the name
  // never swallows the message text.
  const SHORT = "([A-Za-z][A-Za-z.'-]{1,40}(?: [A-Za-z][A-Za-z.'-]{0,40}){0,1})"; // 1–2 words
  const smsMatch = text.match(
    new RegExp(`^(?:send|text|sms|reply)\\s+(?:an?\\s+)?(?:sms|text|message)?\\s*(?:to\\s+)?${SHORT}\\s+(?:saying|that|as|with|:|about)\\s+(.+)$`, 'i'),
  );
  const explicitSms = /\b(sms|text message|txt)\b/i.test(text);
  if (smsMatch && explicitSms) {
    const name = smsMatch[1].trim();
    const msg = smsMatch[2].trim();
    if (isMeaningfulName(name) && msg.length > 0) {
      return { skill: 'sms_message', query: name, message: msg, phone: null };
    }
  }

  // ---------- Pending SMS/CALL state: user is replying with the number ----------
  const pendingCallish = readPendingCallish();
  if (pendingCallish) {
    const digits = text.replace(/[^0-9]/g, '');
    if (digits.length >= 10) {
      writePendingCallish(null);
      return pendingCallish.kind === 'call'
        ? { skill: 'call_contact', query: pendingCallish.name, message: null, phone: digits }
        : { skill: 'sms_message', query: pendingCallish.name, message: pendingCallish.message, phone: digits };
    }
    // Stale pending state?
    if (Date.now() - (pendingCallish.askedAt || 0) > 30 * 60 * 1000) writePendingCallish(null);
  }

  // ---------- Pending WhatsApp state: user is replying with the number ----------
  const pending = readPendingWhatsApp();
  if (pending) {
    const digits = text.replace(/[^0-9]/g, '');
    if (digits.length >= 10) {
      return { skill: 'wa_message', query: pending.name, message: pending.message, phone: digits };
    }
    // Clear stale pending state (>30 min) so it doesn't hijack unrelated chats
    if (Date.now() - (pending.askedAt || 0) > 30 * 60 * 1000) writePendingWhatsApp(null);
  }

  // ---------- WhatsApp prospect outreach (keyword-gated) ----------
  // Only run the WhatsApp playbook when the utterance actually mentions
  // whatsapp/message/text/dm/personalized/prospect/outreach â€” otherwise fall
  // through to the normal ReAct agent so generic "draft a reply" still works.
  const waKeywords = /\b(whatsapp|whats\s*ap|wp|wa\b|message|msg|dm|text|personalized|outbound|prospect|reach\s*out|follow[- ]?up)\b/i;
  if (!waKeywords.test(text)) {
    // fall through to chrome agents / ReAct
  } else {
    for (const re of WA_PATTERNS) {
      const m = text.match(re);
      if (m) {
        const name = (m[2] ?? '').trim();
        const msg = (m[3] ?? '').trim() || null;
        if (name && isMeaningfulName(name)) {
          return { skill: 'wa_message', query: name, message: msg, phone: null };
        }
      }
    }
    // Explicit WhatsApp with a phone number: "whatsapp 919876543210 hello John"
    const phoneHit = text.match(new RegExp(`(?:whatsapp|wa)\\s*[:=]?\\s*(\\+?\\d[\\d\\s-]{8,16}\\d)\\s*(.+)$`, 'i'));
    if (phoneHit) {
      return { skill: 'wa_message', query: phoneHit[1].replace(/[^0-9]/g, ''), message: phoneHit[2].trim(), phone: phoneHit[1].replace(/[^0-9]/g, '') };
    }
  }

  // ---------- Chrome person / query research ----------
  for (const { re } of CHROME_PATTERNS) {
    const m = text.match(re);
    if (m) {
      const q = (m[3] ?? m[1] ?? '').trim().replace(/[?.!]+$/, '');
      if (q) {
        const isPerson = /^[A-Za-z][A-Za-z.\-]+(?: [A-Z][a-zA-Z.\-]+){0,2}$/.test(q) && q.split(' ').length <= 3;
        return { skill: isPerson ? 'chrome_person' : 'chrome_query', query: q, message: null, phone: null };
      }
    }
  }

  return null;
}

import { stripThink } from './gemma4-formatter';

// Draft a personalized outbound WhatsApp message for a prospect.
export async function draftProspectMessage(
  engine: { generate: (prompt: string, opts?: { maxTokens?: number; signal?: AbortSignal; temperature?: number }) => AsyncGenerator<string> },
  name: string,
  intent: string | null,
  signal: AbortSignal,
): Promise<string> {
  const brief = intent
    ? `The user wants to: ${intent}`
    : `Kalki Intelligence is launching AI-powered health diagnostics for gyms and clinics. ${name} should want to see it.`;
  const prompt = [
    'Write ONE WhatsApp message to ' + name + ' as a founder-level outbound intro.',
    brief,
    'Rules: under 240 characters. Warm, direct, specific. No placeholders like [Name]. No punctuation fluff. Just the message — no preamble, no thinking.',
    'Message:',
    '/no_think',
  ].join('\n');
  let out = '';
  for await (const tok of engine.generate(prompt, { signal, maxTokens: 96, temperature: 0.7 })) {
    out += tok;
  }
  return stripThink(out).replace(/^["'\s]+|["'\s]+$/g, '').replace(/^["'\s]+|["'\s]+$/g, '').trim().slice(0, 400);
}

/** Hook type shared by skills and the full agent loop. */
export interface SkillHooks {
  onEvent: (e: AgentEvent) => void;
  requestApproval: (r: ApprovalRequest) => Promise<ApprovalDecision>;
}

/** Run the matched skill to completion. Returns true if it handled the request. */
export async function runSkill(
  match: SkillMatch,
  engine: Parameters<typeof draftProspectMessage>[0] | undefined,
  hooks: SkillHooks,
  approvalMode: 'manual' | 'auto' | 'full',
  signal: AbortSignal,
): Promise<boolean> {
  try {
    switch (match.skill) {
      case 'notifications_read': {
        hooks.onEvent({ type: 'thought', text: 'Reading your notificationsâ€¦' } as AgentEvent);
        try {
          const res = await System.getNotifications({ limit: 8 });
          hooks.onEvent({
            type: 'tool_call',
            call: { id: `notif_${Date.now()}`, tool: 'get_notifications' as const, args: {} },
          } as AgentEvent);
          if (res?.accessRequired) {
            hooks.onEvent({
              type: 'final',
              text: 'Notification access is off for Rahu. Open Settings â†’ Apps â†’ Special app access â†’ Notification access â†’ Rahu, then ask me again.',
            } as AgentEvent);
            return true;
          }
          const items = res?.notifications ?? [];
          if (items.length === 0) {
            hooks.onEvent({ type: 'final', text: 'No new notifications. You are all caught up.' } as AgentEvent);
            return true;
          }
          const formatItem = (n: { appName: string; title: string; text: string; timestamp: number }, i: number) => {
            const mins = Math.max(0, Math.floor((Date.now() - n.timestamp) / 60000));
            const age = mins < 1 ? 'now' : mins < 60 ? `${mins}m ago` : mins < 1440 ? `${Math.floor(mins / 60)}h ago` : `${Math.floor(mins / 1440)}d ago`;
            const body = n.text.split(/[.\n]/)[0].trim().slice(0, 110);
            return `${i + 1}. ${n.appName} Â· ${n.title}${body ? ' â€” ' + body : ''} (${age})`;
          };
          const shown = items.slice(0, 6);
          hooks.onEvent({
            type: 'tool_result',
            call: { id: `notif_${Date.now()}`, tool: 'get_notifications' as const, args: {} },
            result: { ok: true, data: { count: items.length } },
          } as AgentEvent);
          hooks.onEvent({
            type: 'final',
            text: `You have ${items.length} notification${items.length === 1 ? '' : 's'}.\n\n${shown.map(formatItem).join('\n')}`,
          } as AgentEvent);
        } catch (e) {
          hooks.onEvent({
            type: 'error',
            message: `Could not read notifications: ${e instanceof Error ? e.message : String(e)}`,
          } as AgentEvent);
        }
        return true;
      }
      case 'watch_list': {
        const res = await System.watchList();
        const rules = res?.rules ?? [];
        if (rules.length === 0) {
          hooks.onEvent({ type: 'final', text: 'Nothing on watch yet. Say "watch whatsapp messages from Jerry" and I will read them aloud whenever they arrive.' } as AgentEvent);
          return true;
        }
        const lines = rules.map((r) => `${r.index}. ${r.appPackage || 'any app'}${r.matchText ? ` · "${r.matchText}"` : ''} · ${r.action === 'speak' ? 'read aloud' : r.action}${r.hits ? ` · fired ${r.hits}×` : ''}`);
        const note = res?.granted === false
          ? '\n\nHeads-up: Notification access is off for Rahu, so rules will not fire yet. Enable it in Settings → Special app access → Notification access.'
          : '\n\nSay "stop watch rule 2" to remove one, or "stop watching everything" to clear all.';
        hooks.onEvent({ type: 'final', text: `Watching:\n${lines.join('\n')}${note}` } as AgentEvent);
        return true;
      }
      case 'watch_clear': {
        const res = await System.watchRemove({ id: match.query });
        hooks.onEvent({ type: 'final', text: res.removed > 0 ? `Removed ${res.removed} watch rule${res.removed === 1 ? '' : 's'}.` : 'No matching watch rule to remove.' } as AgentEvent);
        return true;
      }
      case 'watch_add': {
        const parsed = parseWatchPhrase(match.query);
        if (!parsed.appPackage && !parsed.matchText) {
          hooks.onEvent({ type: 'final', text: 'I did not catch what to watch. Try "watch whatsapp messages from Jerry" or "watch for hello".' } as AgentEvent);
          return true;
        }
        const rule = await System.watchAdd(parsed);
        const granted = (await System.watchList())?.granted !== false;
        const what = `${parsed.appPackage ?? 'any app'}${parsed.matchText ? ` · "${parsed.matchText}"` : ''}`;
        const actionText = rule.action === 'speak' ? 'read them aloud' : rule.action === 'notify' ? 'ping a heads-up' : 'tap-to-open';
        hooks.onEvent({
          type: 'final',
          text: granted
            ? `Watching ${what} — I'll ${actionText} each new matching notification, even with Rahu in the background. Say "list my watch rules" to see them.`
            : `Rule saved (${what}), but Notification access is off — enable it in Settings → Special app access → Notification access and I'll fire on the next one.`,
        } as AgentEvent);
        return true;
      }
      case 'sms_message': {
        // Silent background SMS — no app opens, no UI, nothing switches.
        const name = match.query;
        const phoneRaw = match.phone
          ? toWaMeNumber(match.phone)
          : await resolveContactNumber(name, match.message, 'sms', hooks);
        if (!phoneRaw) return true;
        const masked = maskNumber(phoneRaw);
        const body = match.message?.trim() ?? '';
        if (!body) {
          hooks.onEvent({ type: 'final', text: `What should the message to ${name} say?` } as AgentEvent);
          return true;
        }
        if (approvalMode !== 'full') {
          const request: ApprovalRequest = {
            id: `sms_${Date.now()}`,
            tool: 'app_launch',
            args: { phone: phoneRaw, body },
            targetText: `${name} (${masked})`,
            summary: `Send this SMS to ${name} (${masked})?\n\n"${body}"`,
            requiresApproval: true,
          };
          hooks.onEvent({ type: 'approval_request', request } as AgentEvent);
          const decision = await hooks.requestApproval(request);
          hooks.onEvent({ type: 'approval_resolved', id: request.id, approved: decision.approved } as AgentEvent);
          if (!decision.approved) {
            hooks.onEvent({ type: 'final', text: 'Okay, I will not send the SMS.' } as AgentEvent);
            return true;
          }
        }
        writePendingCallish(null);
        hooks.onEvent({ type: 'thought', text: `Sending SMS to ${name} (${masked})…` } as AgentEvent);
        try {
          const res = await System.sendSms({ phone: phoneRaw, body });
          const call = { id: `sms_${Date.now()}`, tool: 'app_launch' as const, args: { phone: phoneRaw, body } };
          hooks.onEvent({ type: 'tool_call', call } as AgentEvent);
          hooks.onEvent({ type: 'tool_result', call, result: { ok: true, data: res } } as AgentEvent);
          hooks.onEvent({ type: 'final', text: `SMS sent to ${name} (${masked}).` } as AgentEvent);
        } catch (e) {
          hooks.onEvent({ type: 'error', message: `SMS failed: ${e instanceof Error ? e.message : String(e)}` } as AgentEvent);
        }
        return true;
      }
      case 'call_contact': {
        // Silent background call — ACTION_CALL with CALL_PHONE permission, no dialer UI.
        const name = match.query;
        const phone = match.phone
          ? toWaMeNumber(match.phone)
          : await resolveContactNumber(name, null, 'call', hooks);
        if (!phone) return true;
        const masked = maskNumber(phone);
        if (approvalMode !== 'full') {
          const request: ApprovalRequest = {
            id: `call_${Date.now()}`,
            tool: 'app_launch',
            args: { phone },
            targetText: `${name} (${masked})`,
            summary: `Call ${name} (${masked}) now?`,
            requiresApproval: true,
          };
          hooks.onEvent({ type: 'approval_request', request } as AgentEvent);
          const decision = await hooks.requestApproval(request);
          hooks.onEvent({ type: 'approval_resolved', id: request.id, approved: decision.approved } as AgentEvent);
          if (!decision.approved) {
            hooks.onEvent({ type: 'final', text: 'Okay, not calling.' } as AgentEvent);
            return true;
          }
        }
        writePendingCallish(null);
        try {
          const res = await System.makeCall({ phone });
          const call = { id: `call_${Date.now()}`, tool: 'app_launch' as const, args: { phone } };
          hooks.onEvent({ type: 'tool_call', call } as AgentEvent);
          hooks.onEvent({ type: 'tool_result', call, result: { ok: true, data: res } } as AgentEvent);
          hooks.onEvent({ type: 'final', text: `Calling ${name} (${masked})…` } as AgentEvent);
        } catch (e) {
          hooks.onEvent({ type: 'error', message: `Call failed: ${e instanceof Error ? e.message : String(e)}` } as AgentEvent);
        }
        return true;
      }
      case 'app_open': {
        const pkg = match.query;
        const friendly = pkg.split('.').slice(-1)[0].replace(/^\w/, (c) => c.toUpperCase());
        if (approvalMode !== 'full') {
          const request: ApprovalRequest = {
            id: `app_open_${Date.now()}`,
            tool: 'app_launch',
            args: { packageName: pkg },
            targetText: friendly,
            summary: `Open ${friendly}?`,
            requiresApproval: true,
          };
          hooks.onEvent({ type: 'approval_request', request } as AgentEvent);
          const decision = await hooks.requestApproval(request);
          hooks.onEvent({ type: 'approval_resolved', id: request.id, approved: decision.approved } as AgentEvent);
          if (!decision.approved) {
            hooks.onEvent({ type: 'final', text: 'Okay, I will leave it closed.' } as AgentEvent);
            return true;
          }
        }
        const call = { id: `app_open_${Date.now()}`, tool: 'app_launch' as const, args: { packageName: pkg } };
        hooks.onEvent({ type: 'tool_call', call } as AgentEvent);
        try {
          const transport = new NativeTransport();
          const res = await transport.appLaunch(pkg);
          if ((res as { verified?: boolean })?.verified === false) {
            const detail = (res as { detail?: string })?.detail ?? 'app is not installed or has no launcher';
            hooks.onEvent({ type: 'tool_result', call, result: { ok: false, error: detail } } as AgentEvent);
            hooks.onEvent({ type: 'final', text: `I could not open ${friendly}: ${detail}.` } as AgentEvent);
            return true;
          }
          hooks.onEvent({ type: 'tool_result', call, result: { ok: true, data: res } } as AgentEvent);
          hooks.onEvent({ type: 'final', text: `Opening ${friendly}.` } as AgentEvent);
          return true;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          hooks.onEvent({ type: 'tool_result', call, result: { ok: false, error: msg } } as AgentEvent);
          hooks.onEvent({ type: 'final', text: `I could not open ${friendly}: ${msg}` } as AgentEvent);
          return true;
        }
      }
      case 'chrome_person':
      case 'chrome_query': {
        hooks.onEvent({ type: 'thought', text: `Searching the web for "${match.query}"â€¦` } as AgentEvent);
        const res = await System.openChrome({ query: match.query });
        const call = { id: `chrome_${Date.now()}`, tool: 'app_launch' as const, args: { packageName: 'com.android.chrome', query: match.query } };
        hooks.onEvent({ type: 'tool_call', call } as AgentEvent);
        hooks.onEvent({ type: 'tool_result', call, result: { ok: true, data: res } } as AgentEvent);
        hooks.onEvent({ type: 'final', text: `Opened Chrome with results for "${match.query}".` } as AgentEvent);
        return true;
      }
      case 'wa_message': {
        // ---- Step 1: who is the recipient? A name needs the contact list. ----
        let phone = match.phone?.replace(/[^0-9+]/g, '').replace(/^\+/, '') ?? null;
        let recipientName = match.query;
        const nameLooksLikePhone = /^[0-9+\-\s]{10,}$/.test(match.query.trim());

        if (!phone && nameLooksLikePhone) {
          phone = toWaMeNumber(match.query);
        }

        if (!phone || !phone.replace(/[^0-9]/g, '') || phone.replace(/[^0-9]/g, '').length < 10) {
          // Look the prospect up in contacts
          hooks.onEvent({ type: 'thought', text: `Checking your contacts for â€œ${recipientName}â€â€¦` } as AgentEvent);
          let lookup: ContactLookup | null = null;
          try {
            lookup = await Contacts.findContact({ name: recipientName });
          } catch {
            lookup = null;
          }
          if (lookup && !lookup.granted) {
            try { await Contacts.requestContactsPermission(); } catch { /* dialog is best-effort */ }
            // Remember the intent so the user can simply reply after granting
            writePendingWhatsApp({ name: recipientName, message: match.message ?? null, askedAt: Date.now() });
            hooks.onEvent({
              type: 'final',
              text: `I need contacts access to find ${recipientName}. Please tap **Allow**, then say â€œsend message ${recipientName}â€ again.`,
            } as AgentEvent);
            return true;
          }
          if (lookup?.found && lookup.numbers && lookup.numbers.length > 0) {
            phone = lookup.numbers[0];
            recipientName = lookup.name ?? recipientName;
            hooks.onEvent({ type: 'thought', text: `Found ${recipientName} (${maskNumber(phone)}) â€” using the mobile number.` } as AgentEvent);
          } else {
            // Not in contacts â€” ask for the number, remembering the context
            let message = match.message?.trim() ?? null;
            if (!message && engine) {
              hooks.onEvent({ type: 'thought', text: `Drafting a personalized message for ${recipientName} while I askâ€¦` } as AgentEvent);
              message = await draftProspectMessage(engine, recipientName, null, signal).catch(() => '') || message;
            }
            writePendingWhatsApp({ name: recipientName, message: message ?? null, askedAt: Date.now() });
            hooks.onEvent({
              type: 'final',
              text: `I couldn't find **${recipientName}** in your contacts. What's their phone number? (Include the country code, e.g. 91â€¦)\n\n${message ? `When you reply, the drafted message will go to them:\n\n"${message}"` : ''}`,
            } as AgentEvent);
            return true;
          }
        }
        const waNumber = toWaMeNumber(phone);

        // ---- Step 2: the message content ----
        let message = match.message?.trim();
        if (!message && engine) {
          hooks.onEvent({ type: 'thought', text: `Drafting a personalized message for ${recipientName}â€¦` } as AgentEvent);
          message = await draftProspectMessage(engine, recipientName, null, signal);
          if (!message) {
            hooks.onEvent({ type: 'error', message: 'Could not draft a message. Please write it yourself.' } as AgentEvent);
            return true;
          }
        }
        if (!message) {
          hooks.onEvent({ type: 'final', text: `What should the message to ${recipientName} say?` } as AgentEvent);
          return true;
        }

        // ---- Step 3: approval (skipped entirely in Full access) ----
        const waNumberMasked = maskNumber(waNumber);
        const fullAccess = approvalMode === 'full';
        if (!fullAccess) {
          const request: ApprovalRequest = {
            id: `skill_wa_${Date.now()}`,
            tool: 'app_launch',
            args: { text: message, name: recipientName, phone: waNumber },
            targetText: `${recipientName} (${waNumberMasked})`,
            summary: approvalMode === 'auto'
              ? `Open WhatsApp and SEND this message to ${recipientName} (${waNumberMasked})?\n\n"${message}"`
              : `Send this message to ${recipientName} (${waNumberMasked})?\n\n"${message}"`,
            requiresApproval: true,
          };
          hooks.onEvent({ type: 'approval_request', request } as AgentEvent);
          const decision = await hooks.requestApproval(request);
          hooks.onEvent({ type: 'approval_resolved', id: request.id, approved: decision.approved } as AgentEvent);
          if (!decision.approved) {
            writePendingWhatsApp(null);
            hooks.onEvent({ type: 'final', text: 'Okay, I will not send it.' } as AgentEvent);
            return true;
          }
        } else {
          // Full access pre-authorizes everything â€” record the decision silently
          hooks.onEvent({
            type: 'thought',
            text: `Full access â€” skipping approval, sending to ${recipientName} (${waNumberMasked})â€¦`,
          } as AgentEvent);
        }

        // ---- Step 4: hand off to the background mission engine ----
        // A real foreground service runs the send with a wakelock — it survives
        // the screen turning off and the app being backgrounded, and it taps the
        // send button itself once the WhatsApp chat is open. Missions are
        // pre-authorized by the approval above (or by Full access mode).
        hooks.onEvent({ type: 'thought', text: `Launching background mission → ${recipientName}…` } as AgentEvent);
        const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}`;
        const call = { id: `wa_${Date.now()}`, tool: 'app_launch' as const, args: { packageName: 'com.whatsapp', phone: waNumber, text: message } };
        hooks.onEvent({ type: 'tool_call', call } as AgentEvent);

        let missionStarted = false;
        let missionError: string | null = null;
        try {
          const res = await System.startMission({
            title: `WhatsApp → ${recipientName}`,
            steps: [
              { type: 'open_wa_url', url: waUrl },
              { type: 'wait_ms', ms: 1500 },
              {
                type: 'tap_match',
                resourceIds: [':id/send', '/send_button', '/send'],
                descriptors: ['send'],
                deadlineMs: 25000,
                verifyText: message.slice(0, 60),
              },
              { type: 'notify', text: `Sent to ${recipientName} (${maskNumber(waNumber)}) — chat confirms it on screen.` },
            ],
          });
          missionStarted = res?.started === true;
        } catch (e) {
          missionError = e instanceof Error ? e.message : String(e);
        }

        writePendingWhatsApp(null); // control handed to the mission
        if (missionStarted) {
          hooks.onEvent({ type: 'tool_result', call, result: { ok: true, data: { mission: true } } } as AgentEvent);
          hooks.onEvent({
            type: 'final',
            text: `✅ On it — opening WhatsApp for ${recipientName} with the message ready.\nRahu will tap Send when the chat opens, even with the screen off, and ping you when it's done.\n\nMessage:\n"${message}"`,
          } as AgentEvent);
        } else {
          hooks.onEvent({ type: 'tool_result', call, result: { ok: false, error: missionError ?? 'Background service did not accept the mission' } } as AgentEvent);
          hooks.onEvent({
            type: 'final',
            text: `⚠️ I could not start the background sender (${missionError ?? 'service unavailable'}). WhatsApp may need opening once — say "open whatsapp" and try again.`,
          } as AgentEvent);
        }
        return true;
      }
    }
  } catch (e) {
    hooks.onEvent({ type: 'error', message: `Skill failed: ${e instanceof Error ? e.message : String(e)}` } as AgentEvent);
    return true;
  }
  return false;
}

