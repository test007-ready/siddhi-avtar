import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AgentEvent } from '../types';

/**
 * The WhatsApp playbook in three modes. The thing that must never regress:
 * Full access executes without ever asking; Manual asks and respects 'no'.
 */

const h = vi.hoisted(() => ({
  openChrome: vi.fn(async () => ({ launched: true })),
  openWhatsApp: vi.fn(async () => ({ launched: true })),
  startMission: vi.fn(async () => ({ started: true, title: 'WhatsApp → Jerry' })),
  getNotifications: vi.fn(async () => ({ accessRequired: false, notifications: [] })),
  findContact: vi.fn(async () => ({ granted: true, found: true, name: 'Jerry', numbers: ['919812345678'] })),
  requestContactsPermission: vi.fn(async () => ({ requested: true })),
  hasContactsPermission: vi.fn(async () => ({ granted: true })),
}));

vi.mock('../system', () => ({
  System: {
    openChrome: h.openChrome,
    openWhatsApp: h.openWhatsApp,
    startMission: h.startMission,
    getNotifications: h.getNotifications,
  },
}));

vi.mock('../contacts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../contacts')>();
  return {
    ...actual,
    Contacts: {
      findContact: h.findContact,
      requestContactsPermission: h.requestContactsPermission,
      hasContactsPermission: h.hasContactsPermission,
    },
  };
});

vi.mock('../transports', () => ({
  NativeTransport: vi.fn(() => ({
    getUiTree: async () => ({
      displayId: 0,
      app: 'com.whatsapp',
      screen: 'chat',
      elements: [
        { id: '41', text: '', contentDesc: 'Send', resourceId: 'com.whatsapp:id/send', visibleToUser: true },
      ],
      capturedAt: Date.now(),
    }),
    tapElement: async () => ({ tapped: '41' }),
    closeSession: async () => undefined,
  })),
}));

import { matchSkill, runSkill } from '../skills';

const draftEngine = {
  load: async () => {},
  isLoaded: () => true,
  warmUp: async () => {},
  getMetrics: () => ({ timeToFirstToken: 0, tokensPerSecond: 0, totalTokens: 0, totalTime: 0, acceptedSpeculativeTokens: 0, kvCacheSize: 0 }),
  generate: async function* () { yield 'Hi Jerry, quick ping about the diagnostics pilot.'; },
};

function collect() {
  const events: AgentEvent[] = [];
  return {
    events,
    hooks: {
      onEvent: (e: AgentEvent) => events.push(e),
      requestApproval: vi.fn(async () => ({ approved: false })),
    },
  };
}

describe('skill router', () => {
  beforeEach(() => {
    h.openChrome.mockClear();
    h.openWhatsApp.mockClear();
    h.startMission.mockClear();
    h.findContact.mockClear();
    h.findContact.mockResolvedValue({ granted: true, found: true, name: 'Jerry', numbers: ['919812345678'] } as never);
  });

  it('matchSkill recognizes the WhatsApp prospect request', () => {
    const m = matchSkill('send message to Jerry');
    expect(m?.skill).toBe('wa_message');
    expect(m?.query).toBe('Jerry');
  });

  it('matchSkill reads notifications without touching the model path', () => {
    expect(matchSkill('read my notifications')?.skill).toBe('notifications_read');
    expect(matchSkill('check notifications')?.skill).toBe('notifications_read');
  });

  it('Full access: sends with NO approval prompt', async () => {
    const { events, hooks } = collect();
    const handled = await runSkill(
      { skill: 'wa_message', query: 'Jerry', message: 'Hi Jerry', phone: null },
      draftEngine as never,
      hooks,
      'full',
      new AbortController().signal,
    );
    expect(handled).toBe(true);
    expect(hooks.requestApproval).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'approval_request')).toBe(false);
    expect(h.startMission).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'final' && /On it|✅/.test((e as { text?: string }).text ?? ''))).toBe(true);
  });

  it('Manual mode: asks, and a denial stops the send', async () => {
    const { events, hooks } = collect();
    await runSkill(
      { skill: 'wa_message', query: 'Jerry', message: 'Hi Jerry', phone: null },
      draftEngine as never,
      hooks,
      'manual',
      new AbortController().signal,
    );
    expect(hooks.requestApproval).toHaveBeenCalledTimes(1);
    expect(h.openWhatsApp).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'final' && /will not send/i.test((e as { text?: string }).text ?? ''))).toBe(true);
  });

  it('Full access: a name not in contacts does NOT fabricate the number', async () => {
    const { events, hooks } = collect();
    h.findContact.mockResolvedValue({ granted: true, found: false, name: 'Zephyr Quark', numbers: [] } as never);
    await runSkill(
      { skill: 'wa_message', query: 'Zephyr Quark', message: null, phone: null },
      draftEngine as never,
      hooks,
      'full',
      new AbortController().signal,
    );
    expect(h.openWhatsApp).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'final' && /couldn't find/i.test((e as { text?: string }).text ?? ''))).toBe(true);
  });
});
