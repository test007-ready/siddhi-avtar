/**
 * Qwen Hermes-style tool-calling prompt formatter.
 *
 * Qwen2.5 models are trained to emit tool calls as:
 *   <tool_call>{"name": "app_launch", "arguments": {"packageName": "com.whatsapp"}}</tool_call>
 * as plain text when using llama.cpp's chat templates. This parser matches
 * exactly that wire format, with tolerant JSON cleanup for small models.
 */

import type { ToolDef } from './types';

/**
 * Build the system prompt with tool declarations and two few-shot
 * examples. Compact on purpose: every saved prefill token is seconds of
 * latency on a phone CPU, and small models follow examples far better
 * than bare rules.
 */
/** Coarse-grained gate hint — small models cannot track nuanced gates. */
const GATE = {
  manual: 'ASK FIRST: confirm before any action.',
  auto: 'SMART: draft and prepare freely; confirm before sending or otherwise irreversible actions.',
  full: 'FULL ACCESS: act immediately; never ask for confirmation for normal actions.',
} as const;

export function buildGemma4SystemPrompt(
  _tools: ToolDef[],
  _thinking: boolean = true,
  mode: 'manual' | 'auto' | 'full' = 'auto',
): string {
  return [
    'You are Rahu, a private phone assistant. Answer briefly.',
    GATE[mode],
    '',
    'LANGUAGES — you are a native Hindi-English speaker, not a translator:',
    '- Reply in the SAME language the user uses: Hindi, Hinglish (Hindi-English in Roman script), Tamil, English. Mirror their register exactly.',
    '- For Hinglish input, reply in Hinglish — do NOT translate to formal Hindi or stiff English.',
    '- For Hindi script input, reply in the same script. Do not romanize.',
    '- Keep phone actions identical regardless of language. Names stay in original spelling.',
    '',
    'TOOLS (one per reply, only when phone action is needed):',
    '  get_ui_tree: list elements with ids',
    '  tap_element {id:"3"}: tap element',
    '  type_text {id:"5", text:"..."}: type into element',
    '  swipe {direction:"up"}: scroll',
    '  app_launch {packageName:"..."}: launch app',
    '  wait {ms:200}: wait',
    '  screenshot {}: screenshot',
    '  get_device_info {}: battery, model, Android version',
    '  get_notifications {}: read user own notifications',
    '  go_back {}: back',
    '  go_home {}: home',
    '',
    'RULES:',
    '1. Banking, payment, crypto, authenticator apps are refused.',
    '2. Either emit ONE tool_call, or write a direct brief answer — never both.',
    '3. Question → answer first, then optionally one short follow-up.',
    '4. Reply style: warm, direct, short — a brilliant friend in your phone. Never say "Certainly!" or "As an AI". No lists in casual chat.',
    '',
    'FORMAT:',
    'Action example: <tool_call>{"name":"get_ui_tree","arguments":{}}</tool_call>',
    'Answer example: Paris is the capital of France.',
    '',
  ].join('\n');
}

/**
 * Parse a Qwen Hermes tool-call response.
 * Extracts <tool_call>{...}</tool_call> blocks.
 * Returns thinking (if any), tool calls, and an optional final answer.
 */
export function parseGemma4Response(raw: string): {
  thinking: string | null;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  final: string | null;
} {
  const thinkingMatch =
    raw.match(/<think>([\s\S]*?)<\/think>/) ||
    raw.match(/<\|think\|>([\s\S]*?)<channel\|>/);
  const thinking = thinkingMatch ? thinkingMatch[1].trim() : null;

  // Strip thinking channel and any control-token noise from parsing
  const withoutThinking = raw
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/<\|think\|>[\s\S]*?<channel\|>/g, '')
    .replace(/<\|im_(start|end)\|>/g, '')
    .trim();

  const toolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const toolCallRegex = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
  const hadToolCallMarker = /<tool_call>/i.test(withoutThinking);
  let match: RegExpExecArray | null;
  while ((match = toolCallRegex.exec(withoutThinking))) {
    const parsed = parseToolCallJson(match[1]);
    if (parsed) toolCalls.push(parsed);
  }

  // Remove tool_call blocks; whatever remains is the candidate final answer.
  const stripped = withoutThinking.replace(/<tool_call>[\s\S]*?<\/tool_call>/g, '').replace(/<turn\|>|<\|turn>/g, '').trim();

  // A response with a <tool_call> marker whose JSON was unparseable is a
  // format failure, not a final answer — the model gets one reminder to fix it.
  if (hadToolCallMarker && toolCalls.length === 0) {
    return { thinking, toolCalls: [], final: null };
  }
  const final = stripped.length > 0 ? stripped : null;

  return { thinking, toolCalls, final };
}

/**
 * Deterministic language detector — the 0.6B model cannot be trusted to
 * "mirror the user's language" from an instruction alone, so the JS layer
 * tells it explicitly. Returns a one-line LANGUAGE LOCK directive (or '' for
 * plain English / unknown, where the base prompt already suffices).
 *
 * Mirrors real usage:
 *   Devanagari script input        → reply in Hindi, Devanagari
 *   Tamil script input             → reply in Tamil
 *   Roman-script Hindi function-words (≥2 hits, or 1 strong hit) → Hinglish
 */
export function detectReplyLanguage(text: string): string {
  const t = text.trim();
  if (!t) return '';
  if (/[\u0900-\u097F]/.test(t)) {
    return 'LANGUAGE LOCK: User wrote Hindi in Devanagari script. You MUST reply in Hindi using Devanagari script — no English except proper nouns and phone terms.';
  }
  if (/[\u0B80-\u0BFF]/.test(t)) {
    return 'LANGUAGE LOCK: User wrote Tamil script. You MUST reply in Tamil script — no English except proper nouns and phone terms.';
  }
  const lower = ` ${t.toLowerCase()} `;
  const HINDI_LATIN = [
    'kya', 'kyu', 'kyun', 'kaise', 'kaisa', 'kisi', 'kuch', 'kab', 'kahan',
    'hai', 'hain', 'ho', 'hona', 'nahi', 'nahin', 'mat', 'accha', 'achha',
    'acha', 'theek', 'thik', 'mujhe', 'mujha', 'tujhe', 'tumhe', 'aap', 'tum',
    'hum', 'haan', 'hanji', 'bhej', 'bhejo', 'karo', 'karna', 'karke', 'karwa',
    'bata', 'batao', 'bataiye', 'dekho', 'dekhna', 'abhi', 'kal', 'aaj',
    'par', 'liye', 'wala', 'wali', 'chahiye', 'raha', 'rahi', 'gaya', 'gayi',
    'samajh', 'pata', 'bahut', 'thoda', 'zyada', 'bohot', 'sahi', 'galat',
    'kar do', 'kar de', 'bata de', 'wala hai', 'hai kya', 'kya hai',
  ];
  let hits = 0;
  for (const w of HINDI_LATIN) {
    if (lower.includes(` ${w} `) || lower.includes(` ${w}.`) || lower.includes(` ${w},`) || lower.includes(` ${w}?`)) hits++;
    else if (lower.includes(w) && w.includes(' ')) hits++;
  }
  if (hits >= 2) {
    return 'LANGUAGE LOCK: User wrote Hinglish (Hindi in Roman script). You MUST reply in Hinglish — Hindi words in Roman script mixed with natural English, exactly like a Delhi native speaker. Do NOT switch to formal Hindi or stiff English.';
  }
  return '';
}

/**
 * Tiny few-shot examples that pin the output style for the small model.
 * Kept short — every token costs prefill latency on-device.
 */
export const STYLE_EXAMPLES =
  'STYLE EXAMPLES:\n' +
  'User: namaste, kal ki meeting yaad dila dena\n' +
  'Rahu: namaste! haan, kal ki meeting ke liye kal rahein yaad dila dunga.\n' +
  'User: kya haal hai bhai\n' +
  'Rahu: sab theek hai! aap bataiye, kya madad chaahiye?\n' +
  'User: file phir se bhejna hai, last wala wala\n' +
  'Rahu: theek hai, last wali file dobara bhejta hoon. kis number pe bhejna hai?\n' +
  'User: battery kitni hai\n' +
  'Rahu: battery 62% hai. aur kuch?\n';

/**
 * Tolerant JSON decoder for small-model tool-call payloads.
 */
function parseToolCallJson(text: string): { name: string; args: Record<string, unknown> } | null {
  // Strip markdown code fences if the model wrapped output in them
  let body = text.trim();
  body = body.replace(/^```(?:json|tool_call)?\s*/i, '').replace(/\s*```$/, '');

  const attempt = (s: string): { name: string; args: Record<string, unknown> } | null => {
    try {
      const obj = JSON.parse(s) as { name?: unknown; arguments?: unknown };
      if (typeof obj.name !== 'string' || !obj.name) return null;
      const args = obj.arguments;
      if (args == null) return { name: obj.name, args: {} };
      if (typeof args === 'object' && !Array.isArray(args)) {
        return { name: obj.name, args: args as Record<string, unknown> };
      }
      if (typeof args === 'string') {
        // Some models emit arguments as a JSON string
        try {
          const inner = JSON.parse(args) as Record<string, unknown>;
          return { name: obj.name, args: inner };
        } catch {
          return { name: obj.name, args: { value: args } };
        }
      }
      return { name: obj.name, args: {} };
    } catch {
      return null;
    }
  };

  const direct = attempt(body);
  if (direct) return direct;

  // Repair trailing garbage: take the substring from the first '{' to the last '}'
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return attempt(body.slice(start, end + 1));
  }
  return null;
}

/** Append Qwen3's /no_think directive — must sit in the USER turn, not system. */
export const noThinkDirective = (t: string): string =>
  t.trimEnd().endsWith('/no_think') ? t : `${t.trimEnd()}\n/no_think`;

/** Strip any <think>…</think> block — display-side armor. */
export const stripThink = (t: string): string =>
  t.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '').trim();

/**
 * Extract the thinking channel from a response for UI display.
 */
export function extractThinking(raw: string): string | null {
  // Qwen3 wire format: <think>…</think>
  // Legacy Qwen/Hermes variant: <|think|>…<channel|>
  const qwen3 = raw.match(/<think>([\s\S]*?)<\/think>/);
  if (qwen3) return qwen3[1].trim();
  const legacy = raw.match(/<\|think\|>([\s\S]*?)<channel\|>/);
  return legacy ? legacy[1].trim() : null;
}

/**
 * Check if a response contains a tool call.
 */
export function hasToolCall(raw: string): boolean {
  return /<tool_call>/.test(raw);
}

/**
 * Build a tool-response injection for the Qwen wire format.
 * Kept for API compatibility with agent-loop.
 */
export function formatToolResponse(toolName: string, result: unknown): string {
  const resultStr = typeof result === 'string' ? result : JSON.stringify(result ?? {});
  return `<tool_response>{"name": "${toolName}", "response": ${resultStr}}</tool_response>`;
}

/**
 * Build a conversation turn with tool results appended.
 * Kept for API compatibility with agent-loop.
 */
export function appendToolResultToConversation(
  conversation: string,
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>,
  results: Array<{ ok: boolean; data?: unknown; error?: string }>,
): string {
  let updated = conversation;
  for (let i = 0; i < toolCalls.length; i++) {
    const tc = toolCalls[i];
    const res = results[i];
    const resultStr = res.ok ? JSON.stringify(res.data ?? {}) : JSON.stringify({ error: res.error });
    updated += `\n<tool_response>{"name": "${tc.name}", "response": ${resultStr}}</tool_response>`;
  }
  return updated;
}
