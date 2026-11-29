import { describe, expect, it } from 'vitest';
import { AgentLoop } from '../agent-loop';
import { McpClient } from '../mcp-client';
import type { InferenceEngine } from '../inference';
import type { BodyTransport } from '../transports';
import type { AgentEvent, ApprovalDecision, ModelAction, UiTree } from '../types';

class ScriptedEngine implements InferenceEngine {
  private i = 0;
  constructor(private actions: ModelAction[]) {}
  async load() {}
  isLoaded(): boolean { return true; }
  getMetrics() { return { timeToFirstToken: 0, tokensPerSecond: 0, totalTokens: 0, totalTime: 0, acceptedSpeculativeTokens: 0, kvCacheSize: 0 }; }
  async *generate(): AsyncGenerator<string> {
    const action = this.actions[this.i++] ?? { final: 'done' };
    if (action.final) {
      yield String(action.final);
    } else {
      yield `<tool_call>{"name":${JSON.stringify(action.tool ?? '')},"arguments":${JSON.stringify(action.args ?? {})}}</tool_call>`;
    }
  }
}

class RecordingTransport implements BodyTransport {
  calls: string[] = [];
  async getUiTree(): Promise<UiTree> {
    this.calls.push('get_ui_tree');
    return {
      displayId: 2, app: 'com.whatsapp', screen: 'chat', capturedAt: Date.now(),
      elements: [
        { id: 'msg_input', text: 'Type a message', editable: true },
        { id: 'btn_send', text: 'Send', clickable: true },
        { id: 'chat_jerry', text: 'Jerry', clickable: true },
      ],
    };
  }
  async tapElement(id: string) { this.calls.push(`tap:${id}`); return { tapped: id }; }
  async typeText(id: string, text: string) { this.calls.push(`type:${id}`); return { typed: text, verified: true }; }
  async swipe(direction: 'up' | 'down' | 'left' | 'right') { this.calls.push(`swipe:${direction}`); return { swiped: direction }; }
  async appLaunch(packageName: string) { this.calls.push(`launch:${packageName}`); return { launched: packageName }; }
  async closeSession() {}
}

const FLOW: ModelAction[] = [
  { tool: 'get_ui_tree', args: {} },
  { tool: 'type_text', args: { id: 'msg_input', text: 'Hi Jerry' } },
  { tool: 'tap_element', args: { id: 'btn_send' } },
  { final: 'Sent.' },
];

function harness(actions: ModelAction[], decide: (req: unknown) => ApprovalDecision) {
  const transport = new RecordingTransport();
  const events: AgentEvent[] = [];
  const loop = new AgentLoop(new ScriptedEngine(actions), new McpClient(transport), {
    onEvent: (e) => events.push(e),
    requestApproval: async (req) => decide(req),
  });
  return { loop, transport, events };
}

describe('agent loop end-to-end with test doubles', () => {
  it('manual mode: gates draft and send, executes after approval', async () => {
    const { loop, transport, events } = harness(FLOW, () => ({ approved: true }));
    await loop.run('reply to jerry', [], 'manual');
    expect(events.filter((e) => e.type === 'approval_request')).toHaveLength(2);
    expect(transport.calls).toEqual(['get_ui_tree', 'type:msg_input', 'tap:btn_send']);
    expect(events.some((e) => e.type === 'final' && e.text === 'Sent.')).toBe(true);
  });

  it('manual mode: denial blocks the action and feeds back to the model', async () => {
    const { loop, transport, events } = harness(FLOW, () => ({ approved: false }));
    await loop.run('reply to jerry', [], 'manual');
    expect(transport.calls).toEqual(['get_ui_tree']);
    expect(events.some((e) => e.type === 'tool_result' && !e.result.ok && /denied/i.test(e.result.error ?? ''))).toBe(true);
  });

  it('auto mode: drafts and sends still ask (enterprise safety)', async () => {
    const { loop, transport, events } = harness(FLOW, () => ({ approved: true }));
    await loop.run('reply to jerry', [], 'auto');
    const requests = events.filter((e) => e.type === 'approval_request');
    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(transport.calls).toEqual(['get_ui_tree', 'type:msg_input', 'tap:btn_send']);
    expect(events.some((e) => e.type === 'final' && e.text === 'Sent.')).toBe(true);
  });

  it('full access: no gates, everything executes', async () => {
    const { loop, transport, events } = harness(FLOW, () => ({ approved: false }));
    await loop.run('reply to jerry', [], 'full');
    expect(events.filter((e) => e.type === 'approval_request')).toHaveLength(0);
    expect(transport.calls).toEqual(['get_ui_tree', 'type:msg_input', 'tap:btn_send']);
  });

  it('edited draft from approval gate is what gets typed', async () => {
    const transport = new RecordingTransport();
    let typed = '';
    transport.typeText = async (_id, text) => { typed = text; return { typed: text, verified: true }; };
    const loop = new AgentLoop(new ScriptedEngine(FLOW), new McpClient(transport), {
      onEvent: () => undefined,
      requestApproval: async (req) => ({ approved: true, args: { ...req.args, text: 'Edited by user' } }),
    });
    await loop.run('reply', [], 'manual');
    expect(typed).toBe('Edited by user');
  });

  it('blacklisted launch is refused inside the loop in every mode', async () => {
    for (const mode of ['manual', 'auto', 'full'] as const) {
      const { loop, transport, events } = harness(
        [{ tool: 'app_launch', args: { packageName: 'com.somebank.app' } }, { final: 'could not' }],
        () => ({ approved: true }),
      );
      await loop.run('open my bank', [], mode);
      expect(transport.calls).toEqual([]);
      expect(events.some((e) => e.type === 'tool_result' && /blacklist/i.test(e.result.error ?? ''))).toBe(true);
    }
  });

  it('stops at the step limit instead of looping forever', async () => {
    // Vary args so the identical-call streak guard does not trip first — the step
    // limiter is the second safety net at exactly 16 steps.
    const actions: ModelAction[] = Array.from({ length: 30 }, (_, i) => ({ tool: 'get_ui_tree', args: { attempt: i } }));
    const { loop, events } = harness(actions, () => ({ approved: true }));
    await loop.run('loop forever', [], 'full');
    expect(events.some((e) => e.type === 'error' && /step limit/i.test(e.message))).toBe(true);
    expect(events.filter((e) => e.type === 'step')).toHaveLength(16);
  });

  it('recovers from an unparseable model response', async () => {
    class BadThenGood extends ScriptedEngine {
      private first = true;
      async *generate(): AsyncGenerator<string> {
        if (this.first) { this.first = false; yield '<tool_call>{"name": "get_ui_tree",'; return; }
        yield '<|think|>Task complete.<channel|>recovered<turn|>';
      }
    }
    const transport = new RecordingTransport();
    const events: AgentEvent[] = [];
    const loop = new AgentLoop(new BadThenGood([]), new McpClient(transport), {
      onEvent: (e) => events.push(e),
      requestApproval: async () => ({ approved: true }),
    });
    await loop.run('hi', [], 'manual');
    expect(events.some((e) => e.type === 'final' && e.text === 'recovered')).toBe(true);
  });
});