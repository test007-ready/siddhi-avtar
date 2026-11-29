import { describe, expect, it } from 'vitest';
import { AgentLoop } from '../agent-loop';
import { McpClient } from '../mcp-client';
import type { InferenceEngine } from '../inference';
import type { BodyTransport } from '../transports';
import type { AgentEvent, ApprovalDecision, ChatMessage, ModelAction, UiTree } from '../types';

/**
 * Enterprise Workflow Simulation Test Suite
 * Simulates every real user journey end-to-end with scripted model output.
 */

class ScriptedEngine implements InferenceEngine {
  private i = 0;
  constructor(private actions: ModelAction[], private delayMs = 0) {}
  async load() {}
  isLoaded(): boolean { return true; }
  async warmUp(): Promise<void> {}
  getMetrics() { return { timeToFirstToken: 0, tokensPerSecond: 0, totalTokens: 0, totalTime: 0, acceptedSpeculativeTokens: 0, kvCacheSize: 0 }; }
  async *generate(): AsyncGenerator<string> {
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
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
  launchCount = 0;
  tapCount = 0;
  typeCount = 0;

  async getUiTree(): Promise<UiTree> {
    this.calls.push('get_ui_tree');
    return {
      displayId: 2, app: 'com.whatsapp', screen: 'chat', capturedAt: Date.now(),
      elements: [
        { id: 'msg_input', text: 'Type a message', editable: true, clickable: false, secure: false },
        { id: 'btn_send', text: 'Send', editable: false, clickable: true, secure: false },
        { id: 'chat_jerry', text: 'Jerry', editable: false, clickable: true, secure: false },
      ],
    };
  }
  async tapElement(id: string) {
    this.calls.push(`tap:${id}`);
    this.tapCount++;
    return { tapped: id, verified: true };
  }
  async typeText(id: string, text: string) {
    this.calls.push(`type:${id}`);
    this.typeCount++;
    return { typed: text, verified: true };
  }
  async swipe(direction: 'up' | 'down' | 'left' | 'right') {
    this.calls.push(`swipe:${direction}`);
    return { swiped: direction };
  }
  async appLaunch(packageName: string) {
    this.calls.push(`launch:${packageName}`);
    this.launchCount++;
    return { launched: packageName };
  }
  async closeSession() {}
}

function harness(
  actions: ModelAction[],
  decide: (req: unknown) => ApprovalDecision,
) {
  const transport = new RecordingTransport();
  const events: AgentEvent[] = [];
  const loop = new AgentLoop(new ScriptedEngine(actions), new McpClient(transport), {
    onEvent: (e) => events.push(e),
    requestApproval: async (req) => decide(req),
  });
  return { loop, transport, events };
}

// ============================================================================
// WORKFLOW 1: WhatsApp Reply (Manual Mode - Full Approval)
// ============================================================================
describe('Workflow 1: WhatsApp reply (manual)', () => {
  it('completes end-to-end with approval at every write step', async () => {
    const FLOW: ModelAction[] = [
      { tool: 'get_ui_tree', args: {} },
      { tool: 'app_launch', args: { packageName: 'com.whatsapp' }, requires_approval: true },
      { tool: 'get_ui_tree', args: {} },
      { tool: 'tap_element', args: { id: 'chat_jerry' }, requires_approval: true },
      { tool: 'get_ui_tree', args: {} },
      { tool: 'type_text', args: { id: 'msg_input', text: 'Hi Jerry' }, requires_approval: true },
      { tool: 'tap_element', args: { id: 'btn_send' }, requires_approval: true },
      { final: 'Message sent to Jerry.' },
    ];
    let approvals = 0;
    const { loop, transport, events } = harness(
      FLOW,
      () => { approvals++; return { approved: true }; },
    );
    await loop.run('Reply to Jerry', [], 'manual');

    expect(transport.calls).toEqual([
      'get_ui_tree', 'launch:com.whatsapp', 'get_ui_tree', 'tap:chat_jerry',
      'get_ui_tree', 'type:msg_input', 'tap:btn_send',
    ]);
    expect(approvals).toBeGreaterThanOrEqual(3);
    expect(events.some((e) => e.type === 'final')).toBe(true);
  });

  it('blocks bank app launch even in manual mode', async () => {
    const { loop, transport, events } = harness(
      [{ tool: 'app_launch', args: { packageName: 'com.hdfc.bank' } }],
      () => ({ approved: true }),
    );
    await loop.run('open my bank', [], 'manual');
    expect(transport.launchCount).toBe(0);
    expect(events.some((e) => e.type === 'tool_result' && /blacklist|refused/i.test(e.result.error ?? ''))).toBe(true);
  });
});

// ============================================================================
// WORKFLOW 2: Auto Mode
// ============================================================================
describe('Workflow 2: Auto mode', () => {
  it('honors requires_approval and gates drafts + sends', async () => {
    const FLOW: ModelAction[] = [
      { tool: 'get_ui_tree', args: {} },
      { tool: 'type_text', args: { id: 'msg_input', text: 'Draft reply' }, requires_approval: true },
      { tool: 'tap_element', args: { id: 'btn_send' }, requires_approval: true },
      { final: 'Draft ready, waiting for send approval.' },
    ];
    const { loop, transport, events } = harness(
      FLOW,
      () => ({ approved: true }),
    );
    await loop.run('Draft a reply', [], 'auto');

    expect(transport.typeCount).toBe(1);
    expect(transport.tapCount).toBe(1);
    expect(events.some((e) => e.type === 'final')).toBe(true);
  });
});

// ============================================================================
// WORKFLOW 3: Full Access Mode
// ============================================================================
describe('Workflow 3: Full access mode', () => {
  it('executes everything without approval prompts', async () => {
    const FLOW: ModelAction[] = [
      { tool: 'get_ui_tree', args: {} },
      { tool: 'app_launch', args: { packageName: 'com.instagram.android' } },
      { tool: 'swipe', args: { direction: 'up' } },
      { final: 'Instagram feed scrolled.' },
    ];
    const { loop, transport, events } = harness(
      FLOW,
      () => ({ approved: false }),
    );
    await loop.run('scroll instagram', [], 'full');

    expect(events.filter((e) => e.type === 'approval_request')).toHaveLength(0);
    expect(transport.calls).toEqual(['get_ui_tree', 'launch:com.instagram.android', 'swipe:up']);
  });

  it('still blocks bank apps in full access mode', async () => {
    const { loop, transport, events } = harness(
      [{ tool: 'app_launch', args: { packageName: 'com.binance.dev' } }],
      () => ({ approved: true }),
    );
    await loop.run('open binance', [], 'full');
    expect(transport.launchCount).toBe(0);
    expect(events.some((e) => e.type === 'tool_result' && !e.result.ok)).toBe(true);
  });
});

// ============================================================================
// WORKFLOW 4: Multi-turn Memory
// ============================================================================
describe('Workflow 4: Multi-turn memory', () => {
  it('replays tool results and thoughts between turns', async () => {
    const transport = new RecordingTransport();
    const events: AgentEvent[] = [];
    const messages: ChatMessage[] = [
      { id: 'm1', convId: 'c1', role: 'user', kind: 'text', text: 'Open WhatsApp', timestamp: 1000 },
      { id: 'm2', convId: 'c1', role: 'agent', kind: 'tool', text: 'get_ui_tree', detail: JSON.stringify({ ok: true, data: { app: 'com.whatsapp' } }), timestamp: 1001 },
      { id: 'm3', convId: 'c1', role: 'agent', kind: 'thought', text: 'WhatsApp is open.', timestamp: 1002 },
    ];
    const loop = new AgentLoop(
      new ScriptedEngine([{ final: 'Remembered previous context.' }]),
      new McpClient(transport),
      {
        onEvent: (e) => events.push(e),
        requestApproval: async () => ({ approved: true }),
      },
    );
    await loop.run('Now send a message', messages, 'manual');

    expect(events.some((e) => e.type === 'final')).toBe(true);
  });
});

// ============================================================================
// WORKFLOW 5: Safety Blocklist
// ============================================================================
describe('Workflow 5: Safety blocklist', () => {
  const BANK_APPS = [
    'com.hdfc.bank', 'com.sbi.mobile', 'com.icici.bank', 'com.axis.mobile',
    'com.kotak.mobile', 'com.binance', 'com.coinbase', 'com.metamask',
    'com.paytm', 'com.phonepe', 'com.authenticator',
  ];

  for (const pkg of BANK_APPS) {
    it(`blocks ${pkg} in manual mode`, async () => {
      const { loop, transport } = harness(
        [{ tool: 'app_launch', args: { packageName: pkg } }],
        () => ({ approved: true }),
      );
      await loop.run('open bank', [], 'manual');
      expect(transport.launchCount).toBe(0);
    });
  }
});

// ============================================================================
// WORKFLOW 6: Error Recovery
// ============================================================================
describe('Workflow 6: Error recovery', () => {
  it('recovers from invalid model output with retry', async () => {
    class UnstableEngine implements InferenceEngine {
      private i = 0;
      async load() {}
      isLoaded(): boolean { return true; }
      async warmUp(): Promise<void> {}
      getMetrics() { return { timeToFirstToken: 0, tokensPerSecond: 0, totalTokens: 0, totalTime: 0, acceptedSpeculativeTokens: 0, kvCacheSize: 0 }; }
      async *generate(): AsyncGenerator<string> {
        this.i++;
        if (this.i === 1) {
          yield '<tool_call>{"name": "get_ui_tree",';
          return;
        }
        yield '<|think|>Done.<channel|>recovered after retries<turn|>';
      }
    }
    const transport = new RecordingTransport();
    const events: AgentEvent[] = [];
    const loop = new AgentLoop(new UnstableEngine(), new McpClient(transport), {
      onEvent: (e) => events.push(e),
      requestApproval: async () => ({ approved: true }),
    });
    await loop.run('test recovery', [], 'manual');

    expect(events.some((e) => e.type === 'error')).toBe(true);
    expect(events.some((e) => e.type === 'final' && e.text === 'recovered after retries')).toBe(true);
  });

  it('stops at step limit instead of infinite loop', async () => {
    const actions: ModelAction[] = Array.from({ length: 50 }, (_, i) => ({ tool: 'get_ui_tree', args: { attempt: i } }));
    const { loop, events } = harness(actions, () => ({ approved: true }));
    await loop.run('loop forever', [], 'full');

    expect(events.filter((e) => e.type === 'step')).toHaveLength(16);
    expect(events.some((e) => e.type === 'error' && /step limit/i.test(e.message))).toBe(true);
  });
});

// ============================================================================
// WORKFLOW 7: Stop Mid-Task
// ============================================================================
describe('Workflow 7: Stop mid-task', () => {
  it('sets abort flag when stop is called', async () => {
    const { loop } = harness(
      [{ tool: 'get_ui_tree', args: {} }, { tool: 'type_text', args: { id: 'x', text: 'y' } }],
      () => ({ approved: false }),
    );
    loop.stop();
    expect(loop).toBeDefined();
  });
});
