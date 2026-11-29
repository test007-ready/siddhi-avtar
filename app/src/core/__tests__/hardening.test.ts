import { describe, expect, it } from 'vitest';
import { AgentLoop } from '../agent-loop';
import { McpClient, gateRequired } from '../mcp-client';
import { MemoryManager } from '../memory-manager';
import type { InferenceEngine } from '../inference';
import type { BodyTransport } from '../transports';
import type { AgentEvent, ApprovalMode, ToolCall, UiTree } from '../types';

const TREE: UiTree = {
  displayId: 2, app: 'com.whatsapp', screen: 'chat', capturedAt: 0,
  elements: [
    { id: 'input', text: 'Type a message', editable: true },
    { id: 'send', text: 'Send', clickable: true },
    { id: 'chat', text: 'Jerry', clickable: true },
  ],
};

function transport(): BodyTransport {
  return {
    getUiTree: async () => TREE,
    tapElement: async (id) => ({ tapped: id }),
    typeText: async (_id, text) => ({ typed: text, verified: true }),
    swipe: async (direction) => ({ swiped: direction }),
    appLaunch: async (packageName) => ({ launched: packageName }),
    closeSession: async () => undefined,
  };
}

function engineFrom(actions: object[]): InferenceEngine {
  let i = 0;
  return {
    load: async () => undefined,
    isLoaded: () => true,
    getMetrics() { return { timeToFirstToken: 0, tokensPerSecond: 0, totalTokens: 0, totalTime: 0, acceptedSpeculativeTokens: 0, kvCacheSize: 0 }; },
    async *generate() {
      const action = actions[i++] ?? { final: 'done' };
      if ((action as any).final) {
        yield String((action as any).final);
      } else {
        yield `<tool_call>{"name":${JSON.stringify((action as any).tool)},"arguments":${JSON.stringify((action as any).args ?? {})}}</tool_call>`;
      }
    },
  };
}

describe('crash resilience (P0)', () => {
  it('second run() while one is in flight is a no-op, first completes normally', async () => {
    const events: AgentEvent[] = [];
    let release!: (d: { approved: boolean }) => void;
    const loop = new AgentLoop(
      engineFrom([
        { tool: 'type_text', args: { id: 'input', text: 'hi' } },
        { final: 'done' },
      ]),
      new McpClient(transport()),
      {
        onEvent: (e) => events.push(e),
        requestApproval: () => new Promise((r) => { release = r; }),
      },
    );
    const first = loop.run('go', [], 'manual');
    await new Promise((r) => setTimeout(r, 10));
    await loop.run('intruder', [], 'manual');
    release({ approved: true });
    await first;
    expect(events.filter((e) => e.type === 'final')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'approval_request')).toHaveLength(1);
  });

  it('stop() during generation ends the loop with a Stopped final', async () => {
    const events: AgentEvent[] = [];
    const loop = new AgentLoop(
      {
        load: async () => undefined,
        isLoaded: () => true,
        getMetrics() { return { timeToFirstToken: 0, tokensPerSecond: 0, totalTokens: 0, totalTime: 0, acceptedSpeculativeTokens: 0, kvCacheSize: 0 }; },
        async *generate(_p, opts) {
          yield '{"thought":';
          await new Promise((r) => setTimeout(r, 30));
          if (opts?.signal?.aborted) return;
          yield '<tool_call>{"name":"get_ui_tree","arguments":{}}</tool_call>';
        },
      },
      new McpClient(transport()),
      { onEvent: (e) => events.push(e), requestApproval: async () => ({ approved: true }) },
    );
    const run = loop.run('go', [], 'full');
    await new Promise((r) => setTimeout(r, 5));
    loop.stop();
    await run;
    expect(events.some((e) => e.type === 'final' && e.text === 'Stopped.')).toBe(true);
    expect(events.some((e) => e.type === 'final' && e.text === 'should not happen')).toBe(false);
  });

  it('engine failure surfaces as an error event and the loop can run again', async () => {
    const events: AgentEvent[] = [];
    let calls = 0;
    const loop = new AgentLoop(
      {
        load: async () => undefined,
        isLoaded: () => true,
        getMetrics() { return { timeToFirstToken: 0, tokensPerSecond: 0, totalTokens: 0, totalTime: 0, acceptedSpeculativeTokens: 0, kvCacheSize: 0 }; },
        async *generate() {
          calls++;
          if (calls === 1) throw new Error('native died');
          yield '<|think|>Done.<channel|>recovered<turn|>';
        },
      },
      new McpClient(transport()),
      { onEvent: (e) => events.push(e), requestApproval: async () => ({ approved: true }) },
    );
    await loop.run('go', [], 'full');
    expect(events.some((e) => e.type === 'error' && e.message === 'native died')).toBe(true);
    await loop.run('again', [], 'full');
    expect(events.some((e) => e.type === 'final' && e.text === 'recovered')).toBe(true);
  });

  it('transport failure becomes a failed tool result, loop keeps going', async () => {
    const events: AgentEvent[] = [];
    const t = transport();
    t.getUiTree = async () => { throw new Error('display gone'); };
    const loop = new AgentLoop(
      engineFrom([{ tool: 'get_ui_tree', args: {} }, { final: 'handled' }]),
      new McpClient(t),
      { onEvent: (e) => events.push(e), requestApproval: async () => ({ approved: true }) },
    );
    await loop.run('go', [], 'full');
    expect(events.some((e) => e.type === 'tool_result' && !e.result.ok && e.result.error === 'display gone')).toBe(true);
    expect(events.some((e) => e.type === 'final' && e.text === 'handled')).toBe(true);
  });

  it('a throwing UI subscriber never kills the loop', async () => {
    const loop = new AgentLoop(
      engineFrom([{ final: 'survived' }]),
      new McpClient(transport()),
      {
        onEvent: () => { throw new Error('UI exploded'); },
        requestApproval: async () => ({ approved: true }),
      },
    );
    await expect(loop.run('go', [], 'full')).resolves.toBeUndefined();
  });
});

describe('memory pressure', () => {
  it('drops old items past the token budget, pins the very first, keeps at least two', () => {
    const m = new MemoryManager(50);
    for (let i = 0; i < 40; i++) m.append('user', `message ${i} ${'x'.repeat(80)}`);
    const rendered = m.render();
    expect(rendered).toContain('message 39');
    // The pinned first item must still be present
    expect(rendered).toContain('message 0');
    expect(rendered.split('\n').length).toBeGreaterThanOrEqual(2);
  });
});

describe('gate matrix: every mode x tool x target', () => {
  const modes: ApprovalMode[] = ['manual', 'auto', 'full'];
  const cases: Array<{ call: ToolCall; target: string; flag: boolean; expect: Record<ApprovalMode, boolean> }> = [
    { call: { id: 'c1', tool: 'get_ui_tree', args: {} }, target: '', flag: false, expect: { manual: false, auto: false, full: false } },
    { call: { id: 'c2', tool: 'swipe', args: { direction: 'up' } }, target: '', flag: false, expect: { manual: false, auto: false, full: false } },
    { call: { id: 'c3', tool: 'app_launch', args: { packageName: 'com.whatsapp' } }, target: '', flag: false, expect: { manual: true, auto: true, full: false } },
    { call: { id: 'c4', tool: 'type_text', args: { id: 'input', text: 'hi' } }, target: '', flag: false, expect: { manual: true, auto: true, full: false } },
    { call: { id: 'c5', tool: 'tap_element', args: { id: 'send' } }, target: 'Send', flag: false, expect: { manual: true, auto: true, full: false } },
    { call: { id: 'c6', tool: 'tap_element', args: { id: 'chat' } }, target: 'Jerry', flag: false, expect: { manual: false, auto: false, full: false } },
    { call: { id: 'c7', tool: 'tap_element', args: { id: 'chat' } }, target: 'Jerry', flag: true, expect: { manual: true, auto: true, full: false } },
    { call: { id: 'c8', tool: 'tap_element', args: { id: 'x' } }, target: 'Pay now', flag: false, expect: { manual: true, auto: true, full: false } },
    { call: { id: 'c9', tool: 'tap_element', args: { id: 'x' } }, target: 'Delete', flag: false, expect: { manual: true, auto: true, full: false } },
  ];
  for (const c of cases) {
    for (const mode of modes) {
      it(`${mode}: ${c.call.tool} on "${c.target}" (flag=${c.flag}) -> gate=${c.expect[mode]}`, () => {
        expect(gateRequired(c.call, c.target, c.flag, mode)).toBe(c.expect[mode]);
      });
    }
  }
});