/**
 * ConversationStore — Local-first persistent chat history using IndexedDB.
 * All conversations, messages, and metadata live entirely on the device.
 * Nothing is sent to any server.
 */

import type { ChatMessage, Conversation } from './types';

// Deferred snapshot scheduling — dynamic import avoids a module cycle.
const scheduleSnapshot = () => {
  void import('./persist')
    .then((m) => m.scheduleSnapshot())
    .catch(() => undefined);
};

const DB_NAME = 'RahuDB';
const DB_VERSION = 1;
const STORE_CONVOS = 'conversations';
const STORE_MSGS = 'messages';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CONVOS)) {
        const convs = db.createObjectStore(STORE_CONVOS, { keyPath: 'id' });
        convs.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_MSGS)) {
        const msgs = db.createObjectStore(STORE_MSGS, { keyPath: 'id' });
        msgs.createIndex('convId', 'convId', { unique: false });
        msgs.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      // Another tab/version keeps the DB open — surface it instead of hanging forever
      reject(new Error('Local database is blocked by another tab. Close other Rahu tabs and reload.'));
    };
  });
  return dbPromise;
}

async function withStore<T>(storeName: string, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => T | Promise<T>): Promise<T> {
  const db = await openDB();
  const tx = db.transaction(storeName, mode);
  const store = tx.objectStore(storeName);
  const result = fn(store);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return result;
}

function requestResult<T>(req: IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function saveConversation(convo: Conversation): Promise<void> {
  scheduleSnapshot();
  return withStore(STORE_CONVOS, 'readwrite', (store) => {
    store.put(convo);
    return undefined;
  });
}

export function getConversation(id: string): Promise<Conversation | undefined> {
  return withStore(STORE_CONVOS, 'readonly', (store) => {
    const req = store.get(id);
    return requestResult(req) as Promise<Conversation | undefined>;
  });
}

export function getAllConversations(): Promise<Conversation[]> {
  return withStore(STORE_CONVOS, 'readonly', (store) => {
    return new Promise<Conversation[]>((resolve, reject) => {
      const req = store.index('updatedAt').openCursor(null, 'prev');
      const out: Conversation[] = [];
      req.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          out.push(cursor.value as Conversation);
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => reject(req.error);
    });
  });
}

export function deleteConversation(id: string): Promise<void> {
  scheduleSnapshot();
  return withStore(STORE_MSGS, 'readwrite', (store) => {
    // Delete all messages for this conversation first
    return new Promise<void>((resolve, reject) => {
      const idx = store.index('convId');
      const req = idx.openCursor(IDBKeyRange.only(id));
      req.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => reject(req.error);
    });
  }).then(() => withStore(STORE_CONVOS, 'readwrite', (store) => {
    const req = store.delete(id);
    return new Promise<void>((resolve, reject) => {
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }));
}

export function saveMessage(msg: ChatMessage): Promise<void> {
  scheduleSnapshot();
  return withStore(STORE_MSGS, 'readwrite', (store) => {
    store.put(msg);
    return undefined;
  });
}

export function getMessagesForConversation(convId: string): Promise<ChatMessage[]> {
  return withStore(STORE_MSGS, 'readonly', (store) => {
    return new Promise<ChatMessage[]>((resolve, reject) => {
      const req = store.index('convId').openCursor(IDBKeyRange.only(convId));
      const out: ChatMessage[] = [];
      req.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          out.push(cursor.value as ChatMessage);
          cursor.continue();
        } else {
          out.sort((a, b) => a.timestamp - b.timestamp);
          resolve(out);
        }
      };
      req.onerror = () => reject(req.error);
    });
  });
}

export function deleteMessage(id: string): Promise<void> {
  return withStore(STORE_MSGS, 'readwrite', (store) => {
    const req = store.delete(id);
    return new Promise<void>((resolve, reject) => {
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  });
}

export function searchConversations(query: string): Promise<Conversation[]> {
  return getAllConversations().then((convos) => {
    const q = query.toLowerCase();
    return convos.filter((c) => c.title.toLowerCase().includes(q) || (c.lastMessage ?? '').toLowerCase().includes(q));
  });
}

/**
 * Deterministic smart title for a conversation — keyword-driven, offline,
 * no model call. Strips conversational fluff; keeps the intent ("Send message
 * to papa", "Open Chrome", "Battery status") instead of the raw sentence.
 */
export function generateConversationTitle(firstUserMessage: string): string {
  const trimmed = firstUserMessage
    .replace(/\s+/g, ' ')
    .replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '')
    .trim();
  if (!trimmed) return 'New conversation';

  // Drop polite lead-ins / instruction fillers — keep the actual intent.
  const filler = /^(please|can you|could you|would you|hey|hi|hello|do you mind|i want to|i need to|i'd like to|i would like to|kindly)\s+/i;
  let core = trimmed.replace(filler, '');

  // Collapse duplicate whitespace again after removal
  core = core.replace(/\s+/g, ' ').trim();

  // Common request phrasings → short canonical titles
  const patterns: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
    [/^(?:send|text|message|msg|whatsapp)\s+(?:a\s+)?(?:message\s+)?(?:to\s+)?(.{2,40})/i, (m) => `Message ${m[1].trim()}`],
    [/^open\s+([a-z0-9.]{2,40})/i, (m) => `Open ${m[1].trim()}`],
    [/^(?:read|show|check)\s+(?:my\s+)?(?:the\s+)?(?:notifications|alerts)/i, () => 'Read notifications'],
    [/^(?:what|whats|what's)\s+(?:is\s+)?(.{2,40})/i, (m) => `${capitalize(m[1].trim())}`],
  ];
  for (const [re, fn] of patterns) {
    const m = core.match(re);
    if (m) {
      const t = fn(m);
      return t.length > 44 ? t.slice(0, 44) : t;
    }
  }

  const words = core.split(' ');
  let title = '';
  for (const w of words) {
    if ((title + ' ' + w).trim().length > 44) break;
    title = (title + ' ' + w).trim();
  }
  return capitalize(title || core.slice(0, 44));
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function isStorageAvailable(): boolean {
  try {
    const test = '__rahu_storage_test__';
    indexedDB.open(test, 1);
    indexedDB.deleteDatabase(test);
    return true;
  } catch {
    return false;
  }
}
