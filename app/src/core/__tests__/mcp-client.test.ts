import { describe, expect, it } from 'vitest';
import { McpClient, gateRequired, isBlockedPackage, isIrreversibleTarget } from '../mcp-client';
import type { BodyTransport } from '../transports';
import type { ToolCall, UiTree } from '../types';

const stubTransport: BodyTransport = {
  getUiTree: async () => ({ displayId: 2, app: 'com.whatsapp', screen: 'chat', elements: [], capturedAt: 0 }) as UiTree,
  tapElement: async (id) => ({ tapped: id }),
  typeText: async (_id, text) => ({ typed: text, verified: true }),
  swipe: async (direction) => ({ swiped: direction }),
  appLaunch: async (packageName) => ({ launched: packageName }),
  closeSession: async () => undefined,
};

describe('approval policy across modes', () => {
  const draft: ToolCall = { id: 'd1', tool: 'type_text', args: { id: 'msg_input', text: 'hi' } };
  const send: ToolCall = { id: 'd2', tool: 'tap_element', args: { id: 'btn_send' } };
  const nav: ToolCall = { id: 'd3', tool: 'tap_element', args: { id: 'chat_jerry' } };
  const read: ToolCall = { id: 'd4', tool: 'get_ui_tree', args: {} };

  it('manual gates drafts, sends, and model-flagged actions', () => {
    expect(gateRequired(draft, 'Type a message', false, 'manual')).toBe(true);
    expect(gateRequired(send, 'Send', false, 'manual')).toBe(true);
    expect(gateRequired(nav, 'Jerry', true, 'manual')).toBe(true);
    expect(gateRequired(nav, 'Jerry', false, 'manual')).toBe(false);
    expect(gateRequired(read, '', false, 'manual')).toBe(false);
  });

  it('auto honors requires_approval and still gates drafts and sends', () => {
    expect(gateRequired(draft, 'Type a message', false, 'auto')).toBe(true);
    expect(gateRequired(draft, 'Type a message', true, 'auto')).toBe(true);
    expect(gateRequired(send, 'Send', false, 'auto')).toBe(true);
    expect(gateRequired(nav, 'Jerry', true, 'auto')).toBe(true);
    expect(gateRequired(nav, 'Jerry', false, 'auto')).toBe(false);
    expect(gateRequired(read, '', false, 'auto')).toBe(false);
  });

  it('full gates nothing', () => {
    expect(gateRequired(draft, '', true, 'full')).toBe(false);
    expect(gateRequired(send, 'Send', true, 'full')).toBe(false);
  });

  it('recognizes irreversible targets in any mode language', () => {
    expect(isIrreversibleTarget('Send')).toBe(true);
    expect(isIrreversibleTarget('Post comment')).toBe(true);
    expect(isIrreversibleTarget('Confirm order')).toBe(true);
    expect(isIrreversibleTarget('Jerry')).toBe(false);
    expect(isIrreversibleTarget('Type a message')).toBe(false);
  });
});

describe('hard safety blacklist (all modes)', () => {
  it('blocks banking, payments, crypto, authenticators', () => {
    for (const pkg of [
      'com.somebank.app', 'net.one97.paytm', 'com.phonepe.app',
      'com.google.android.apps.nbu.paisa.user', 'com.binance.dev',
      'com.google.android.apps.authenticator2', 'com.zerodha.kite',
      'io.metamask', 'com.coinbase.android',
    ]) {
      expect(isBlockedPackage(pkg)).toBe(true);
    }
  });

  it('allows social apps', () => {
    expect(isBlockedPackage('com.whatsapp')).toBe(false);
    expect(isBlockedPackage('com.instagram.android')).toBe(false);
    expect(isBlockedPackage('com.facebook.katana')).toBe(false);
  });

  it('validate refuses blacklisted launch even in full access', async () => {
    const client = new McpClient(stubTransport);
    const result = await client.execute({ id: 'x1', tool: 'app_launch', args: { packageName: 'com.somebank.app' } });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/blacklist/i);
  });
});

describe('tool argument validation', () => {
  const client = new McpClient(stubTransport);

  it('rejects bad args', () => {
    expect(client.validate({ id: 't1', tool: 'tap_element', args: {} })).toMatch(/id/);
    expect(client.validate({ id: 't2', tool: 'type_text', args: { id: 'x' } })).toMatch(/text/);
    expect(client.validate({ id: 't3', tool: 'swipe', args: { direction: 'sideways' } })).toMatch(/direction/);
    expect(client.validate({ id: 't4', tool: 'app_launch', args: { packageName: 'not a package!' } })).toMatch(/package/);
  });

  it('accepts good args', () => {
    expect(client.validate({ id: 't5', tool: 'get_ui_tree', args: {} })).toBeNull();
    expect(client.validate({ id: 't6', tool: 'tap_element', args: { id: 'btn_send' } })).toBeNull();
    expect(client.validate({ id: 't7', tool: 'type_text', args: { id: 'f', text: 'hello' } })).toBeNull();
    expect(client.validate({ id: 't8', tool: 'swipe', args: { direction: 'up' } })).toBeNull();
    expect(client.validate({ id: 't9', tool: 'app_launch', args: { packageName: 'com.whatsapp' } })).toBeNull();
  });
});