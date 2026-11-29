/**
 * Persist — the user's data survives uninstall & reinstall.
 *
 * Local-first: IndexedDB + filesDir are the hot path. This module mirrors a
 * snapshot into `Download/Rahu/` via PersistPlugin (MediaStore, every Android
 * 10+ device, zero permissions, zero cloud) AND Android's built-in cloud
 * backup (allowBackup) for Google-account users. On first launch after
 * (re)install, restoreIfPending() detects an empty store and fills it.
 *
 * Snapshot is debounced (1.5 s) after any conversation or RAG write, and on
 * demand from Settings ("Back up now").
 */

import { registerPlugin } from '@capacitor/core';
import {
  getAllConversations,
  saveConversation,
  saveMessage,
  getMessagesForConversation,
} from './conversation-store';
import type { ChatMessage, Conversation } from './types';

interface PersistNative {
  snapshot(opts: { json: string }): Promise<{ ok: boolean; bytes?: number }>;
  snapshotRag(): Promise<{ ok: boolean; bytes?: number }>;
  restore(): Promise<{ hasSnapshot: boolean; json?: string }>;
  restoreRag(): Promise<{ restored: boolean; bytes?: number; reason?: string }>;
  status(): Promise<{ hasSnapshot: boolean; snapshotBytes: number; hasRag: boolean; ragBytes: number }>;
  clearSnapshot(): Promise<{ cleared: boolean }>;
}

const Persist = registerPlugin<PersistNative>('Persist');

const SETTINGS_KEYS = [
  'rahu.readReplies',
  'rahu.autoListen',
  'rahu.heroVoice',
  'rahu.mode',
  'rahu.voiceEngine',
  'rahu.volume',
] as const;

let timer: ReturnType<typeof setTimeout> | null = null;
const DEBOUNCE_MS = 1500;

/** Debounced full snapshot — safe to call after every write. */
export function scheduleSnapshot(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void snapshotAll();
  }, DEBOUNCE_MS);
}

export async function snapshotAll(): Promise<void> {
  try {
    const convos = await getAllConversations();
    const messages: ChatMessage[] = [];
    for (const c of convos) {
      const msgs = await getMessagesForConversation(c.id);
      messages.push(...msgs);
    }
    const settings: Record<string, string> = {};
    for (const k of SETTINGS_KEYS) {
      const v = localStorage.getItem(k);
      if (v !== null) settings[k] = v;
    }
    const payload = JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      conversations: convos,
      messages,
      settings,
    });
    await Persist.snapshot({ json: payload });
    await Persist.snapshotRag();
  } catch (e) {
    // Snapshot is best-effort — never break the chat flow.
    console.warn('[persist] snapshot failed', e);
  }
}

/** Called once on app boot before the model loads. Idempotent. */
export async function restoreIfPending(): Promise<boolean> {
  try {
    if (localStorage.getItem('rahu.restored') === '1') return false;
    const res = await Persist.restore();
    if (!res.hasSnapshot || !res.json) return false;
    let snap: { conversations?: Conversation[]; messages?: ChatMessage[]; settings?: Record<string, string> } = {};
    try {
      snap = JSON.parse(res.json);
    } catch {
      return false;
    }
    // Conversations carry their ids — put() is idempotent across identical restores.
    for (const c of snap.conversations ?? []) {
      await saveConversation(c);
    }
    for (const m of snap.messages ?? []) {
      await saveMessage(m);
    }
    for (const [k, v] of Object.entries(snap.settings ?? {})) {
      localStorage.setItem(k, v);
    }
    await Persist.restoreRag();
    localStorage.setItem('rahu.restored', '1');
    return true;
  } catch (e) {
    console.warn('[persist] restore failed', e);
    return false;
  }
}

export async function persistStatus() {
  return Persist.status();
}

export async function clearSnapshot(): Promise<{ cleared: boolean }> {
  return Persist.clearSnapshot();
}
