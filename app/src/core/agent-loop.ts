import { McpClient, TOOLS, gateRequired } from './mcp-client';
import { MemoryManager } from './memory-manager';
import { matchSkill, runSkill } from './skills';
import { ragStore } from './rag';
import { noThinkDirective } from './gemma4-formatter';
import type {
  AgentEvent, ApprovalDecision, ApprovalMode, ApprovalRequest, ChatMessage, ToolCall, ToolName, ToolResult, UiTree,
  PlanStep,
} from './types';
import type { InferenceEngine } from './inference';
import {
  buildGemma4SystemPrompt,
  detectReplyLanguage,
  STYLE_EXAMPLES,
  parseGemma4Response,
  extractThinking,
} from './gemma4-formatter';

const MAX_STEPS = 16;
const MAX_RETRIES_PER_TOOL = 2;

/**
 * Plan-and-execute activates only when the user's request clearly needs several
 * steps â€” either it is long, or it contains multiple action verbs or connectives.
 * ReAct handles everything else.
 */
function shouldPlan(userText: string): boolean {
  const t = userText.trim().toLowerCase();
  if (t.length > 90) return true;
  const verbs = ['open', 'send', 'type', 'tap', 'find', 'read', 'check', 'reply', 'call', 'message', 'launch', 'go to', 'navigate', 'search', 'write', 'tell'];
  let hits = 0;
  for (const v of verbs) if (t.includes(v)) hits++;
  if (hits >= 2) return true;
  const connectives = [' then ', ' and then ', ' after that ', ' afterwards ', ' first ', ' also ', ' next '];
  if (connectives.some((c) => t.includes(c))) return true;
  return false;
}

/**
 * Fast lane: common "open <app>" requests are resolved deterministically,
 * without waking the model at all â€” sub-second, zero risk of the model
 * misreading the screen. Everything else goes through the normal loop.
 */
const FAST_APPS: Array<[RegExp, string, string]> = [
  [/^Whatsapp$/i, 'com.whatsapp', 'WhatsApp'],
  [/^Instagram$/i, 'com.instagram.android', 'Instagram'],
  [/^Chrome$/i, 'com.android.chrome', 'Chrome'],
  [/^YouTube$/i, 'com.google.android.youtube', 'YouTube'],
  [/^Gmail$/i, 'com.google.android.gm', 'Gmail'],
  [/^Settings$/i, 'com.android.settings', 'Settings'],
  [/^(Google Maps|Maps)$/i, 'com.google.android.apps.maps', 'Maps'],
  [/^Spotify$/i, 'com.spotify.music', 'Spotify'],
  [/^Contacts$/i, 'com.android.contacts', 'Contacts'],
  [/^Camera$/i, 'com.oplus.camera', 'Camera'],
  [/^Gallery$/i, 'com.oplus.gallery3d', 'Gallery'],
  [/^Files$/i, 'com.oplus.filemanager', 'Files'],
  [/^Calculator$/i, 'com.oplus.calculator', 'Calculator'],
  [/^Calendar$/i, 'com.android.calendar', 'Calendar'],
  [/^Phone$|^Dialer$/i, 'com.android.dialer', 'Phone'],
  [/^Gemini$/i, 'com.google.android.apps.bard', 'Gemini'],
];

/** Returns the package name for "open <app>" style commands, else null. */
export function matchFastOpenIntent(text: string): { packageName: string; label: string } | null {
  const m = /^\s*(?:please\s+)?(?:can\s+you\s+)?open\s+([a-z0-9 .]{2,40})\s*[.!]?\s*$/i.exec(text.trim());
  if (!m) return null;
  const app = m[1].trim();
  for (const [re, pkg, label] of FAST_APPS) {
    if (re.test(app)) return { packageName: pkg, label };
  }
  return null;
}

/**
 * Agentic Loop (ReAct + Plan-and-Execute + Reflection)
 *
 * Implements three canonical agentic patterns composed together:
 *   1. ReAct (Reason + Act + Observe) - interleaved thought/action/observation
 *   2. Plan-and-Execute - decompose complex tasks into steps (disabled; PLAN_ENABLED=false)
 *   3. Reflection - self-critique and revision on failure
 *
 * The model emits the Gemma-4-style control-token wire format
 * (<|think|>, <|tool_call>, <|tool_response|>, <|channel|>) as plain text;
 * the parser matches those literal markers, so it works with any instruct
 * model, including the bundled Dolphin 3.0 Qwen 2.5 3B.
 */

export interface AgentHooks {
  onEvent: (e: AgentEvent) => void;
  requestApproval: (r: ApprovalRequest) => Promise<ApprovalDecision>;
}

interface PlanContext {
  steps: PlanStep[];
  currentStepIndex: number;
  objective: string;
}

export class AgentLoop {
  private abort: AbortController | null = null;
  private running = false;

  constructor(
    private engine: InferenceEngine,
    private client: McpClient,
    private hooks: AgentHooks,
  ) {}

  stop() {
    this.abort?.abort();
  }

  private emit(e: AgentEvent) {
    try {
      this.hooks.onEvent(e);
      // Auto-index completed turns into Rahu's on-device memory (RAG).
      if (e.type === 'final' && this.ragUserText) {
        const text = (e as { text?: string }).text ?? '';
        if (text.length > 12) {
          void ragStore.index(`${this.ragUserText} → ${text}`, 'chat');
        }
      }
    } catch {
      // UI subscriber failures must never kill the loop
    }
  }

  private ragUserText: string | null = null;

  /**
   * Run the natively agentic loop with ReAct + Planning + Reflection.
   */
  async run(userText: string, prior: ChatMessage[] = [], mode: ApprovalMode = 'manual'): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.abort = new AbortController();
    const signal = this.abort.signal;

    this.ragUserText = userText;
    // Build conversation context from prior messages
    const conversationHistory = this.buildConversationContext(prior);
    const memory = new MemoryManager(2048);
    memory.append('user', noThinkDirective(userText));

    // RAG — pull the owner's relevant memories BEFORE any model work. Best-effort.
    let ragSection = '';
    try {
      const hits = await ragStore.search(userText, 3);
      ragSection = ragStore.formatForPrompt(hits);
    } catch {
      ragSection = '';
    }

    let lastTree: UiTree | null = null;
    let plan: PlanContext | null = null;
    let reflectionCount = 0;
    let parseFailures = 0;
    let repeatStreak = 0;
    let repeatSignature = '';
    const maxReflections = 3;

    try {
      // --- SKILL ROUTER: deterministic fast paths BEFORE the model sees anything ---
      const skill = matchSkill(userText);
      if (skill) {
        const handled = await runSkill(
          skill,
          this.engine,
          {
            onEvent: (e) => this.emit(e as AgentEvent),
            requestApproval: this.hooks.requestApproval,
          },
          mode,
          signal,
        );
        if (handled) return;
      }

      // --- FAST LANE: common "open X" requests bypass the model entirely ---
      const fast = matchFastOpenIntent(userText);
      if (fast) {
        const callId = `tc_fast_${Date.now()}`;
        const call: ToolCall = { id: callId, tool: 'app_launch', args: { packageName: fast.packageName }, state: 'pending' };
        this.emit({ type: 'step', index: 1 });
        this.emit({ type: 'tool_call', call });

        let approved = true;
        if (mode !== 'full') {
          const request: ApprovalRequest = {
            id: `apr_${Date.now()}`,
            tool: 'app_launch',
            args: call.args,
            targetText: fast.label,
            summary: `Open ${fast.label}?`,
            requiresApproval: true,
          };
          this.emit({ type: 'approval_request', request });
          const decision = await this.hooks.requestApproval(request);
          this.emit({ type: 'approval_resolved', id: request.id, approved: decision.approved });
          approved = decision.approved;
        }

        if (!approved) {
          this.emit({ type: 'final', text: 'Okay â€” I will not open it.' });
          return;
        }
        call.state = 'running';
        const result = await this.client.execute(call);
        call.state = result.ok ? 'completed' : 'failed';
        call.result = result.data;
        call.error = result.error;
        this.emit({ type: 'tool_result', call, result });
        this.emit({
          type: 'final',
          text: result.ok
            ? `Opening ${fast.label} for you.`
            : `I could not open ${fast.label}: ${result.error ?? 'unknown error'}`,
        });
        return;
      }

      for (let step = 0; step < MAX_STEPS; step++) {
        if (signal.aborted) {
          this.emit({ type: 'final', text: 'Stopped.' });
          return;
        }

        this.emit({ type: 'step', index: step + 1 });

        // --- PLANNING PHASE (first step only, only when the task is multi-step) ---
        if (!plan && step === 0 && shouldPlan(userText)) {
          plan = await this.createPlan(userText, signal);
          if (plan) {
            this.emit({ type: 'plan', steps: plan.steps.map((s) => s.title) });
            memory.append('assistant', `Plan: ${plan.steps.map((s) => s.title).join(' â†’ ')}`);
          }
        }

        // --- THINK / REASON PHASE ---
        const prompt = this.buildAgentPrompt(userText, memory, conversationHistory, plan, lastTree, mode, ragSection);
        let raw = '';
        let thinkingText: string | null = null;

        try {
          let streaming = false;
          for await (const token of this.engine.generate(prompt, { signal, maxTokens: 384 })) {
            if (signal.aborted) break;
            if (!streaming) { streaming = true; this.emit({ type: 'stream_start' }); }
            raw += token;
            this.emit({ type: 'stream_token', text: raw });
          }
          if (streaming) this.emit({ type: 'stream_end' });
        } catch (e) {
          const errMsg = e instanceof Error ? e.message : String(e);
          this.emit({ type: 'error', message: errMsg });
          memory.append('tool', `TOOL_RESULT generation: FAILED â€” ${errMsg}`);
          continue;
        }

        if (signal.aborted) {
          this.emit({ type: 'final', text: 'Stopped.' });
          return;
        }

        // Extract thinking channel
        thinkingText = extractThinking(raw);
        if (thinkingText) {
          this.emit({ type: 'thinking', text: thinkingText });
          memory.append('assistant', `[thinking] ${thinkingText}`);
        }

        // --- PARSE RESPONSE ---
        const parsed = parseGemma4Response(raw);

        // If no tool call and no final, give the model exactly one format reminder,
        // then surface its text as a final answer instead of burning all 12 steps on retries.
        if (!parsed.toolCalls.length && !parsed.final) {
          parseFailures++;
          const conversational = raw.trim() || 'I am working on your request.';
          if (parseFailures <= 1) {
            this.emit({ type: 'error', message: conversational });
            memory.append('tool', `TOOL_RESULT parse: Your last reply used the wrong format. Reply with exactly ONE tool call like <tool_call>{"name":"get_ui_tree","arguments":{}}</tool_call>, or a short plain-text answer.`);
            continue;
          }
          this.emit({ type: 'final', text: conversational });
          return;
        }
        parseFailures = 0;

        // Emit final answer if present
        if (parsed.final && parsed.final.trim()) {
          this.emit({ type: 'final', text: parsed.final.trim() });
          return;
        }

        // --- STREAK GUARD: tiny models fall into loops of identical tool calls.
        // 3 identical (tool+args) in a row = abort with an honest final answer.
        const signature = parsed.toolCalls.map((tc) => `${tc.name}:${JSON.stringify(sortKeysShallow(tc.args))}`).join('|');
        if (signature && signature === repeatSignature) {
          repeatStreak += 1;
          if (repeatStreak >= 3) {
            this.emit({ type: 'final', text: `I kept hitting the same step (${parsed.toolCalls[0]?.name}) and got stuck. Can you say that another way, or tell me what you want done differently?` });
            return;
          }
        } else {
          repeatStreak = 0;
          repeatSignature = signature;
        }

        // --- ACT PHASE (execute tool calls) ---
        for (const tc of parsed.toolCalls) {
          if (signal.aborted) break;

          const callId = `tc_${Date.now()}_${step}_${tc.name}`;
          const call: ToolCall = {
            id: callId,
            tool: tc.name as ToolName,
            args: tc.args,
            state: 'pending',
          };

          // Update plan step if applicable
          if (plan) {
            const currentStep = plan.steps[plan.currentStepIndex];
            if (currentStep && tc.name === currentStep.tool) {
              currentStep.status = 'running';
              currentStep.args = tc.args;
            }
          }

          this.emit({ type: 'tool_call', call });

          // --- VALIDATION ---
          const invalid = this.client.validate(call);
          if (invalid) {
            call.state = 'failed';
            call.error = invalid;
            const result = { ok: false, error: invalid } as ToolResult;
            this.emit({ type: 'tool_result', call, result });
            memory.append('tool', `TOOL_RESULT ${call.tool}: ${JSON.stringify(result)}`);
            this.updatePlanStep(plan, callId, 'failed', invalid);
            continue;
          }

          // --- APPROVAL GATE ---
          const launchGate = call.tool === 'app_launch' && mode !== 'full';
          const targetText = lastTree?.elements.find((el) => el.id === call.args.id)?.text ?? '';
          const needsApproval = launchGate || gateRequired(call, targetText, call.args.requires_approval === true, mode);

          if (needsApproval) {
            const request: ApprovalRequest = {
              id: `apr_${Date.now()}_${step}`,
              tool: call.tool,
              args: call.args,
              targetText,
              summary: call.tool === 'type_text'
                ? `Draft message: "${String(call.args.text ?? '')}"`
                : `Tap "${targetText || String(call.args.id ?? '')}"`,
              requiresApproval: true,
            };
            this.emit({ type: 'approval_request', request });
            const decision = await this.hooks.requestApproval(request);
            this.emit({ type: 'approval_resolved', id: request.id, approved: decision.approved });

            if (!decision.approved) {
              const result = { ok: false, error: 'You denied this action.' } as ToolResult;
              call.state = 'failed';
              call.error = result.error;
              this.emit({ type: 'tool_result', call, result });
              memory.append('tool', `TOOL_RESULT ${call.tool}: ${JSON.stringify(result)}`);
              this.updatePlanStep(plan, callId, 'failed', result.error);
              continue;
            }
            if (decision.args) call.args = decision.args;
          }

          // --- EXECUTE WITH SELF-CORRECTION / RETRY ---
          call.state = 'running';
          let lastResult: ToolResult | null = null;
          let retries = 0;
          let succeeded = false;

          while (retries <= MAX_RETRIES_PER_TOOL && !succeeded && !signal.aborted) {
            const result = await this.client.execute(call);
            lastResult = result;

            if (result.ok) {
              succeeded = true;
              call.state = 'completed';
              call.result = result.data;
              this.updatePlanStep(plan, callId, 'completed', result.data);
            } else {
              retries++;
              call.state = retries <= MAX_RETRIES_PER_TOOL ? 'running' : 'failed';
              call.error = result.error;
              this.updatePlanStep(plan, callId, 'failed', result.error);

              if (retries <= MAX_RETRIES_PER_TOOL && !signal.aborted) {
                // Reflection phase: self-critique before retry
                reflectionCount++;
                if (reflectionCount <= maxReflections) {
                  const critique = `Tool ${call.tool} failed: ${result.error}. Analyze what went wrong and try a different approach.`;
                  this.emit({ type: 'reflection', critique, revision: 'retry with corrected parameters' });
                  memory.append('tool', `TOOL_RESULT ${call.tool}: FAILED â€” ${result.error}. Reflect and correct.`);
                  // Break to re-generate with the error context
                  break;
                }
              }
            }
          }

          this.emit({ type: 'tool_result', call, result: lastResult! });
          memory.append('tool', `TOOL_RESULT ${call.tool}: ${JSON.stringify(lastResult?.data ?? lastResult?.error)}`);

          if (call.tool === 'get_ui_tree' && lastResult?.data) {
            lastTree = lastResult.data as UiTree;
          }

          // Advance plan step
          if (plan) {
            plan.currentStepIndex++;
            if (plan.currentStepIndex >= plan.steps.length) {
              // Plan complete
              const finalMsg = `I've completed all planned steps.`;
              this.emit({ type: 'final', text: finalMsg });
              return;
            }
          }

          if (!succeeded && lastResult) {
            // Tool failed after all retries; continue loop to let model decide next action
            continue;
          }
        }
      }

      this.emit({ type: 'error', message: `I reached my step limit. Let me know if you want to continue.` });
    } catch (e) {
      this.emit({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    } finally {
      this.running = false;
      this.ragUserText = null;
    }
  }

  /**
   * Create a plan for the user's objective (Plan-and-Execute pattern).
   */
  private async createPlan(
    userText: string,
    signal: AbortSignal,
  ): Promise<PlanContext | null> {
    const planPrompt = [
      `TASK: ${userText}`,
      '',
      'Create a step-by-step plan to accomplish this task using the available tools.',
      'Each step should be a single tool call with clear arguments.',
      'Available tools: ' + TOOLS.map((t) => t.name).join(', '),
      '',
      'Respond with a JSON array of steps, nothing else. No preamble, no thinking.',
      '  [{"title": "Read the screen", "tool": "get_ui_tree", "args": {}}, {"title": "Open WhatsApp", "tool": "app_launch", "args": {"packageName": "com.whatsapp"}}]',
      '',
      'PLAN:',
      '/no_think',
    ].join('\n');

    try {
      let raw = '';
      for await (const token of this.engine.generate(planPrompt, { signal, maxTokens: 256 })) {
        if (signal.aborted) return null;
        raw += token;
      }

      const steps: PlanStep[] = [];
      try {
        const start = raw.indexOf('[');
        const end = raw.lastIndexOf(']');
        if (start >= 0 && end > start) {
          const parsed = JSON.parse(raw.slice(start, end + 1));
          for (const p of parsed) {
            steps.push({
              id: `plan_${Date.now()}_${steps.length}`,
              title: String(p.title ?? 'Step'),
              description: String(p.description ?? ''),
              status: 'pending',
              tool: p.tool as ToolName,
              args: p.args || {},
            });
          }
        }
      } catch {
        // If plan parsing fails, proceed without plan
      }

      if (steps.length === 0) return null;

      return { steps, currentStepIndex: 0, objective: userText };
    } catch {
      return null;
    }
  }

  /**
   * Build the prompt as a proper Qwen3 ChatML conversation: a real system
   * turn, real prior turns, this run's tool-use turns, then an assistant
   * prefill with an EMPTY think block — Qwen3's enable_thinking=false
   * behavior, which makes the 0.6B answer immediately instead of looping
   * inside <think>. The native layer detects the <|im_start|> prefix and
   * does not re-wrap the prompt in the model template.
   */
  private buildAgentPrompt(
    _userText: string,
    memory: MemoryManager,
    conversationHistory: string,
    plan: PlanContext | null,
    lastTree: UiTree | null,
    mode: ApprovalMode = 'auto',
    ragSection: string = '',
  ): string {
    const lock = detectReplyLanguage(_userText);
    const systemPrompt = buildGemma4SystemPrompt(TOOLS, true, mode)
      + (lock ? `\n${lock}\n` : '')
      + STYLE_EXAMPLES
      + ragSection;
    const planSection = plan
      ? `\nCURRENT PLAN (${plan.currentStepIndex + 1}/${plan.steps.length}):\n${plan.steps.map((s, i) => `  ${i === plan.currentStepIndex ? '▶' : ' '} ${s.title} (${s.status})`).join('\n')}\n`
      : '';

    const treeSection = lastTree
      ? `\nLAST UI TREE (${lastTree.app}) — ${lastTree.elements.length} elements:\n${lastTree.elements.slice(0, 120).map((e) => `  [${e.id}] ${e.text} (${e.className ?? '?'}, clickable=${e.clickable}, editable=${e.editable})`).join('\n')}${lastTree.elements.length > 120 ? '\n  …(truncated, refine the screen or use wait)' : ''}\n`
      : '';

    const parts: string[] = [`<|im_start|>system\n${systemPrompt}<|im_end|>\n`];
    if (conversationHistory) parts.push(conversationHistory);
    parts.push(this.memoryToChatML(memory));

    if (planSection || treeSection) {
      parts.push(`<|im_start|>user\n${planSection.trim()}${planSection ? '\n' : ''}${treeSection.trim()}<|im_end|>\n`);
    }

    // Empty think prefill — Qwen3's documented no-think mechanism.
    parts.push('<|im_start|>assistant\n<think>\n\n</think>\n\n');
    return parts.join('\n');
  }

  /** Render this run's memory as ChatML turns (tool results ride in user turns). */
  private memoryToChatML(memory: MemoryManager): string {
    const out: string[] = [];
    const TOOL_CAP = 1400;
    for (const item of memory.turns()) {
      if (item.role === 'assistant' && item.content.startsWith('[thinking]')) continue;
      if (item.role === 'user') {
        out.push(`<|im_start|>user\n${item.content}<|im_end|>`);
      } else if (item.role === 'assistant') {
        out.push(`<|im_start|>assistant\n${item.content}<|im_end|>`);
      } else {
        let payload = item.content.replace(/^TOOL_RESULT\s*/, '');
        if (payload.length > TOOL_CAP) {
          payload = payload.slice(0, TOOL_CAP) + '… [truncated — refine with a narrower query]';
        }
        out.push(`<|im_start|>user\n<tool_response>${payload}</tool_response><|im_end|>`);
      }
    }
    return out.map((t) => `${t}\n`).join('\n');
  }

  /**
   * Build prior conversation as ChatML turns for the native prompt.
   * Thinking traces from earlier turns are skipped — replaying reasoning
   * teaches the model to reason forever. Capped HARD: prefill tokens are
   * the latency bottleneck on-device, so we keep only the last few turns
   * and trim them aggressively.
   */
  private buildConversationContext(prior: ChatMessage[]): string {
    const parts: string[] = [];
    const PER_MSG = 220;
    const cap = (s: string) => (s.length > PER_MSG ? s.slice(0, PER_MSG) + '…' : s);
    for (const m of prior.slice(-4)) {
      if (m.kind === 'text' && m.role === 'user') {
        parts.push(`<|im_start|>user\n${cap(m.text)}<|im_end|>\n`);
      } else if (m.kind === 'text' && m.role === 'agent') {
        parts.push(`<|im_start|>assistant\n${cap(m.text)}<|im_end|>\n`);
      } else if (m.kind === 'tool') {
        parts.push(`<|im_start|>user\n<tool_response>${cap(m.text)}</tool_response>\n`);
      }
    }
    return parts.join('\n');
  }

  private updatePlanStep(plan: PlanContext | null, callId: string, status: string, result?: unknown) {
    if (!plan) return;
    for (const step of plan.steps) {
      if (step.id === callId || (step.args && JSON.stringify(step.args) === JSON.stringify(result))) {
        step.status = status as PlanStep['status'];
        if (result !== undefined) step.result = result;
        break;
      }
    }
  }
}


function sortKeysShallow(obj: Record<string, unknown> | null): Record<string, unknown> {
  if (!obj || typeof obj !== 'object') return {};
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(obj).sort()) sorted[k] = obj[k];
  return sorted;
}

