import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { AgentLoop } from './core/agent-loop';
import { NativeEngine } from './core/inference';
import { McpClient } from './core/mcp-client';
import { System } from './core/system';
import { Speech } from './core/speech';
import { NativeTransport } from './core/transports';
import type {
  ApprovalDecision, ApprovalMode, ApprovalRequest, ChatMessage, Conversation,
} from './core/types';
import {
  saveConversation, getAllConversations, deleteConversation,
  getMessagesForConversation, saveMessage, generateConversationTitle,
} from './core/conversation-store';
import { ApprovalGate } from './components/ApprovalGate';
import { ChatUI } from './components/ChatUI';
import { SettingsScreen } from './components/SettingsScreen';
import { SetupWizard } from './components/SetupWizard';
import { SideMenu } from './components/SideMenu';
import { ConversationHistory } from './components/ConversationHistory';
import { PremiumButton } from './components/PremiumUI';
import { ErrorBoundary } from './components/ErrorBoundary';

function InstallGate() {
  return (
    <div className="relative z-10 mx-auto flex min-h-full w-full flex-col items-center justify-center px-6">
      <div className="absolute inset-0 -z-10">
        <div className="absolute top-[-10%] left-[-10%] w-[60vmax] h-[60vmax] bg-red-500/10 rounded-full blur-[100px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50vmax] h-[50vmax] bg-cyan-500/10 rounded-full blur-[100px]" />
      </div>
      <div className="pop rahu-glass-panel rounded-[2rem] p-8 md:p-12 w-full max-w-md shadow-2xl shadow-slate-900/80 border border-slate-700/40">
        <div className="flex items-center justify-center mb-6">
          <div className="w-16 h-16 rounded-[1.5rem] bg-red-500/20 text-red-400 border border-red-500/30 flex items-center justify-center text-3xl shadow-[0_0_40px_rgba(239,68,68,0.2)]">
            🤝
          </div>
        </div>
        <h2 className="text-xl font-bold text-slate-100 mb-2 text-center">Rahu lives on your phone</h2>
        <p className="mb-6 text-sm text-slate-400 text-center leading-relaxed">
          The AI brain, the agent, and every tap run inside the Android app on your phone. There is no web version — that is the point. Your data never leaves your device.
        </p>
        <PremiumButton
          href="https://kalki-intelligence.in"
          variant="primary"
          size="lg"
          fullWidth
        >
          Get the APK from Kalki Intelligence
        </PremiumButton>
        <div className="mt-4 text-[11px] text-slate-500 text-center">Android 11+ · by Kalki Intelligence, Indore</div>
      </div>
    </div>
  );
}

function loadMode(): ApprovalMode {
  const v = localStorage.getItem('rahu.mode');
  return v === 'auto' || v === 'full' ? v : 'manual';
}

function isSetupComplete(): boolean {
  return localStorage.getItem('rahu.setupComplete') === 'true';
}

export default function App() {
  const isNative = Capacitor.isNativePlatform();
  const [setupComplete, setSetupComplete] = useState(isSetupComplete());
  // Show the premium eclipse intro once per cold start, then fade it out
  const [showBoot, setShowBoot] = useState(isNative);
  const engine = useMemo(() => new NativeEngine(), []);
  const transport = useMemo(() => new NativeTransport(), []);
  const client = useMemo(() => new McpClient(transport), [transport]);

  // Conversation state
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  // Synchronous mirror of activeConvId — createConversation sets this before
  // returning so push() never writes orphaned 'temp' messages.
  const activeConvIdRef = useRef<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showHistory, setShowHistory] = useState(false);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [mode, setModeState] = useState<ApprovalMode>(loadMode);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [approval, setApproval] = useState<ApprovalRequest | null>(null);
  const resolverRef = useRef<((d: ApprovalDecision) => void) | null>(null);
  const idRef = useRef(0);
  const streamingIdRef = useRef<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // An unfinished task the agent was working on when the app closed last time
  const [resumeTask, setResumeTask] = useState<string | null>(null);

  // Hide the eclipse intro after it plays
  useEffect(() => {
    if (!showBoot) return;
    const t = setTimeout(() => setShowBoot(false), 2400);
    return () => clearTimeout(t);
  }, [showBoot]);

  // Read any interrupted task on mount so the user can resume it
  useEffect(() => {
    const saved = localStorage.getItem('rahu.activeTask');
    if (saved && isSetupComplete()) {
      setResumeTask(saved);
    } else {
      localStorage.removeItem('rahu.activeTask');
    }
    // Only check once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Model state
  const [modelLoaded, setModelLoaded] = useState(false);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  // Load conversations from IndexedDB on startup
  useEffect(() => {
    getAllConversations().then(setConversations);
  }, []);

  // After a reinstall-restore lands, refresh the list so the drawer shows it
  // without an app restart.
  const restoredRefreshRef = useRef(false);
  useEffect(() => {
    if (restoredRefreshRef.current) return;
    restoredRefreshRef.current = true;
    const t = window.setTimeout(() => {
      getAllConversations().then(setConversations);
    }, 2500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist messages whenever they change
  useEffect(() => {
    if (!activeConvId) return;
    const conv = conversations.find((c) => c.id === activeConvId);
    if (!conv) return;
    const last = messages[messages.length - 1];
    const updated: Conversation = {
      ...conv,
      updatedAt: Date.now(),
      messageCount: messages.length,
      lastMessage: last?.kind === 'text' ? last.text : (last.text ?? ''),
    };
    void saveConversation(updated);
  }, [messages, activeConvId, conversations]);

  const push = useCallback((m: Omit<ChatMessage, 'id' | 'convId' | 'timestamp'>) => {
    idRef.current += 1;
    const id = `m${Date.now()}_${idRef.current}`;
    const convId = activeConvIdRef.current;
    const full: ChatMessage = { ...m, id, convId: convId ?? 'temp', timestamp: Date.now() };
    setMessages((prev) => [...prev, full]);
    if (convId) {
      void saveMessage(full);
    }
    return id;
  }, []);

  const loop = useMemo(() => new AgentLoop(engine, client, {
    onEvent: (e) => {
      switch (e.type) {
        case 'thought':
          push({ role: 'agent', kind: 'thought', text: e.text });
          break;
        case 'tool_call':
          push({ role: 'agent', kind: 'tool', text: `${e.call.tool}(${JSON.stringify(e.call.args)})` });
          break;
        case 'tool_result':
          push({
            role: 'agent',
            kind: 'tool',
            text: `${e.call.tool} · ${e.result.ok ? 'ok' : 'failed'}`,
            detail: JSON.stringify(e.result.ok ? e.result.data : e.result.error, null, 2),
          });
          break;
        case 'approval_request':
          push({ role: 'agent', kind: 'approval', text: e.request.summary });
          break;
        case 'approval_resolved':
          push({ role: 'agent', kind: 'approval', text: e.approved ? 'Approved by you' : 'Denied by you' });
          break;
        case 'final': {
          // If we streamed a message live, fold the final into it instead of duplicating
          const streamingId = streamingIdRef.current;
          if (streamingId) {
            const base = messagesRef.current.find((m) => m.id === streamingId);
            setMessages((prev) =>
              prev.map((m) => (m.id === streamingId ? { ...m, text: e.text, streaming: false } : m)),
            );
            streamingIdRef.current = null;
            if (base) {
              // Persist the FINAL text — the streaming placeholder saved
              // text:"" — without this rewrite the chat history on disk is
              // full of empty agent bubbles.
              void saveMessage({ ...base, text: e.text, streaming: false });
            }
          } else {
            push({ role: 'agent', kind: 'text', text: e.text });
          }
          // Conversational mode: re-open the mic for the follow-up turn
          if (localStorage.getItem('rahu.autoListen') !== 'false') {
            window.dispatchEvent(new CustomEvent('rahu:auto-listen'));
          }
          if (localStorage.getItem('rahu.readReplies') !== 'false') {
            Speech.speak({ text: e.text }).catch(() => undefined);
          }
          break;
        }
        case 'stream_start': {
          const id = push({ role: 'agent', kind: 'text', text: '', streaming: true });
          streamingIdRef.current = id;
          break;
        }
        case 'stream_token': {
          const id = streamingIdRef.current;
          if (!id) break;
          setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, text: e.text } : m)));
          break;
        }
        case 'stream_end': {
          const id = streamingIdRef.current;
          if (id) {
            setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, streaming: false } : m)));
            // Keep the ref so the upcoming 'final' can fold into THIS bubble
            // instead of pushing a duplicate message.
          }
          break;
        }
        case 'error':
          push({ role: 'agent', kind: 'error', text: e.message });
          break;
      }
    },
    requestApproval: (req) => new Promise<ApprovalDecision>((resolve) => {
      resolverRef.current = resolve;
      setApproval(req);
    }),
  }), [engine, client, push]);

  const setMode = useCallback((m: ApprovalMode) => {
    localStorage.setItem('rahu.mode', m);
    setModeState(m);
  }, []);

  const createConversation = useCallback(async (): Promise<string> => {
    const id = `conv_${Date.now()}`;
    const convo: Conversation = {
      id,
      title: 'New conversation',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messageCount: 0,
      mode,
    };
    await saveConversation(convo);
    setConversations((prev) => [convo, ...prev]);
    activeConvIdRef.current = id;      // synchronous — push() reads this immediately
    setActiveConvId(id);
    setMessages([]);
    idRef.current = 0;
    return id;
  }, [mode]);

  const loadConversation = useCallback(async (id: string) => {
    const msgs = await getMessagesForConversation(id);
    activeConvIdRef.current = id;
    setActiveConvId(id);
    setMessages(msgs);
    idRef.current = msgs.reduce((m, n) => {
      // Ids look like m<timestamp>_<n>; fall back to legacy m<n> format.
      const match = /(\d+)$/.exec(n.id);
      const num = match ? parseInt(match[1], 10) : NaN;
      return Number.isFinite(num) && num > m ? num : m;
    }, 0);
    setShowHistory(false);
    setMenuOpen(false);
  }, []);

  const welcomeRef = useRef(false);

  const [restoredNotice, setRestoredNotice] = useState(false);
  // Restore the owner's data after an uninstall/reinstall. Runs BEFORE the
  // model loads so the app comes back with conversations + memory intact.
  const didRestoreRef = useRef(false);
  useEffect(() => {
    if (didRestoreRef.current) return;
    didRestoreRef.current = true;
    void (async () => {
      try {
        const { restoreIfPending } = await import('./core/persist');
        const restored = await restoreIfPending();
        if (restored) {
          console.info('[persist] restored data from Download/Rahu after (re)install');
          setRestoredNotice(true);
          window.setTimeout(() => setRestoredNotice(false), 8000);
        }
      } catch (e) {
        console.warn('[persist] restore unavailable', e);
      }
    })();
    // Only run once, on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadModel = useCallback((withWelcome: boolean = true) => {
    setModelLoading(true);
    setModelError(null);
    engine.load().then(() => engine.warmUp()).then(() => {
      setModelLoaded(true);
      setModelLoading(false);
      if (withWelcome && !welcomeRef.current) {
        welcomeRef.current = true;
        void createConversation().then(() => {
          push({ role: 'agent', kind: 'text', text: "Rahu is ready. What would you like me to do on your phone?" });
        });
      }
    }).catch((e) => {
      setModelLoaded(false);
      setModelLoading(false);
      const msg = e instanceof Error ? e.message : String(e);
      setModelError(msg);
      push({ role: 'agent', kind: 'error', text: `Model load failed: ${msg}` });
    });
  }, [engine, push, createConversation]);

  const onVerified = useCallback(() => {
    localStorage.setItem('rahu.setupComplete', 'true');
    setSetupComplete(true);
    System.startConductor().catch(() => undefined);
    loadModel(true);
  }, [loadModel]);

  // Returning users: load the model silently on app start when setup was already done.
  const didAutoLoadRef = useRef(false);
  useEffect(() => {
    if (didAutoLoadRef.current) return;
    didAutoLoadRef.current = true;
    if (isSetupComplete()) {
      loadModel(false);
    }
    // Only run once, on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSend = useCallback((text: string) => {
    if (busyRef.current) return;
    const send = async () => {
      let convId = activeConvId;
      if (!convId) {
        convId = await createConversation();
      }
      const ref = convId;
      localStorage.setItem('rahu.activeTask', text);
      System.startConductor({ title: text }).catch(() => undefined);
      busyRef.current = true;
      push({ role: 'user', kind: 'text', text });
      setBusy(true);
      void loop.run(text, messagesRef.current, modeRef.current).finally(() => {
        busyRef.current = false;
        setBusy(false);
        localStorage.removeItem('rahu.activeTask');
        // Auto-title from first user message
        const conv = conversations.find((c) => c.id === ref);
        if (conv && conv.title === 'New conversation' && messagesRef.current.some((m) => m.role === 'user' && m.text === text)) {
          void saveConversation({ ...conv, title: generateConversationTitle(text), updatedAt: Date.now() });
          setConversations((prev) => prev.map((c) => c.id === ref ? { ...c, title: generateConversationTitle(text) } : c));
        }
      });
    };
    void send();
  }, [loop, push, activeConvId, conversations, createConversation, messagesRef]);

  // Drain any voice command forwarded by the lock-screen assistant / hotword
  // service. Polls briefly after mount (the model may still be loading) and on
  // every resume, so "Hey Rahu, …" issued while the app was closed runs as if typed.
  const drainedOnceRef = useRef(false);
  useEffect(() => {
    let disposed = false;
    // Always-on "Hey Rahu": if the user enabled it before, resume the mic
    // service when Rahu opens — the OS kills foreground mic services on
    // install/force-stop/update, and nothing else would bring it back.
    System.alwaysOnMicEnabled()
      .then(({ enabled }) => enabled ? System.startAlwaysOnMic().catch(() => undefined) : undefined)
      .catch(() => undefined);
    let attempts = 0;
    const drain = async () => {
      try {
        const { hasCommand, text } = await System.consumePendingVoiceCommand();
        if (hasCommand && text && !disposed) {
          drainedOnceRef.current = true;
          onSend(text);
        }
      } catch { /* not on Android / plugin not registered — ignore */ }
    };
    drain();
    const interval = window.setInterval(() => {
      attempts += 1;
      if (drainedOnceRef.current || attempts > 30 || disposed) { window.clearInterval(interval); return; }
      drain();
    }, 2000);
    const onVisibility = () => { if (document.visibilityState === 'visible') void drain(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [onSend]);

  // Surface the outcome of background missions (e.g. WhatsApp sends) queued
  // while the app was closed — one honest card, then cleared.
  const missionSyncedRef = useRef(false);
  useEffect(() => {
    if (missionSyncedRef.current) return;
    missionSyncedRef.current = true;
    System.consumeMissionResult()
      .then((r) => {
        if (r.hasResult) {
          push({
            role: 'agent',
            kind: 'tool',
            text: `Mission "${r.title}" — ${r.ok ? 'done' : 'needs attention'}\n${r.detail}`,
          });
        }
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resolveApproval = useCallback((d: ApprovalDecision) => {
    resolverRef.current?.(d);
    resolverRef.current = null;
    setApproval(null);
  }, []);

  const onStop = useCallback(() => {
    resolveApproval({ approved: false });
    loop.stop();
  }, [loop, resolveApproval]);

  const handleRegenerate = useCallback((messageId: string) => {
    // Find the user message before this agent message to regenerate from
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx <= 0) return;
    let userMsg: ChatMessage | undefined;
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') { userMsg = messages[i]; break; }
    }
    if (!userMsg) return;
    // Remove the message being regenerated and everything after it
    setMessages((prev) => prev.filter((m, i) => i <= idx - 1 || m.id === messageId));
    busyRef.current = true;
    setBusy(true);
    void loop.run(userMsg.text, messagesRef.current.slice(0, idx), modeRef.current).finally(() => {
      busyRef.current = false;
      setBusy(false);
    });
  }, [messages, loop]);

  const onReaction = useCallback((messageId: string, emoji: string) => {
    setMessages((prev) => prev.map((m) => {
      if (m.id !== messageId) return m;
      const reactions = { ...(m.reactions ?? {}) };
      reactions[emoji] = (reactions[emoji] ?? 0) + 1;
      return { ...m, reactions };
    }));
    if (activeConvId) {
      void saveMessage(messages.find((m) => m.id === messageId)!);
    }
  }, [messages, activeConvId]);

  const onCopy = useCallback((text: string) => {
    navigator.clipboard.writeText(text);
  }, []);

  useEffect(() => () => { transport.closeSession().catch(() => undefined); }, [transport]);

  return (
    <div className="h-screen w-full overflow-hidden">
      {showBoot && isNative && (
        <div className="rahu-boot" aria-hidden="true">
          <div className="rahu-boot-orb" />
          <div className="rahu-boot-word">RAHU</div>
          <div className="rahu-boot-sub">Eclipse of the asura · Private phone agent</div>
        </div>
      )}
      {restoredNotice && (
        <div className="fixed inset-x-0 top-3 z-[70] flex justify-center px-4 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-4 py-1.5 text-[11px] font-medium text-emerald-300 shadow-lg backdrop-blur-md animate-pulse">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Welcome back — your conversations and memory were restored.
          </div>
        </div>
      )}
      <ErrorBoundary>
      {!isNative ? (
        <InstallGate />
      ) : !setupComplete ? (
        <SetupWizard onComplete={onVerified} />
      ) : (
        <div className="relative h-full w-full flex overflow-hidden">
          {/* Sliding Side Menu Overlay */}
          {menuOpen && (
            <div
              className="fixed inset-0 z-[50] bg-black/40"
              onClick={() => setMenuOpen(false)}
            />
          )}

          {/* Conversation History Sidebar (sliding) */}
          {menuOpen && showHistory && (
            <ConversationHistory
              conversations={conversations}
              activeId={activeConvId}
              onSelect={loadConversation}
              onCreate={createConversation}
              onDelete={async (id) => {
                await deleteConversation(id);
                setConversations((prev) => prev.filter((c) => c.id !== id));
                if (activeConvId === id) {
                  activeConvIdRef.current = null;
                  setActiveConvId(null);
                  setMessages([]);
                }
              }}
              onRename={(id, title) => {
                setConversations((prev) => prev.map((c) => c.id === id ? { ...c, title, updatedAt: Date.now() } : c));
              }}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
            />
          )}

          {/* Main Content - Chat Area */}
          <div className="flex-1 relative h-full w-full transition-all duration-300 ease-in-out">
            {resumeTask && (
              <div className="absolute top-[72px] left-1/2 z-30 flex w-[92%] max-w-md -translate-x-1/2 items-center gap-2 rounded-2xl border border-amber-400/30 bg-amber-500/15 px-3 py-2.5 text-xs text-amber-200 shadow-lg backdrop-blur-md">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                  <path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" />
                </svg>
                <span className="min-w-0 truncate">Unfinished: <span className="font-medium text-amber-100">{resumeTask}</span></span>
                <button
                  onClick={() => { const t = resumeTask; setResumeTask(null); onSend(t); }}
                  className="ml-auto shrink-0 rounded-lg bg-amber-400 px-2.5 py-1 text-[10px] font-semibold text-amber-950 hover:bg-amber-300 transition-colors"
                >
                  Resume
                </button>
                <button
                  onClick={() => { localStorage.removeItem('rahu.activeTask'); setResumeTask(null); }}
                  className="shrink-0 rounded-lg border border-amber-400/30 px-2 py-1 text-[10px] text-amber-200 hover:bg-amber-400/20 transition-colors"
                  aria-label="Dismiss"
                >
                  ✕
                </button>
              </div>
            )}
            <ChatUI
              messages={messages}
              busy={busy}
              mode={mode}
              onModeChange={setMode}
              onSend={onSend}
              onStop={onStop}
              modelLoaded={modelLoaded}
              modelLoading={modelLoading}
              modelError={modelError}
              onCopy={onCopy}
              onRegenerate={handleRegenerate}
              onReaction={onReaction}
              orbMode={busy ? 'thinking' : 'rest'}
              onRetryModel={loadModel}
              menuSlot={
                <button
                  onClick={() => { setShowHistory(false); setMenuOpen(true); }}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-slate-700/60 transition-all"
                  aria-label="Open menu"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="4" y1="7" x2="20" y2="7" />
                    <line x1="4" y1="12" x2="20" y2="12" />
                    <line x1="4" y1="17" x2="20" y2="17" />
                  </svg>
                </button>
              }
            />
          </div>
        </div>
      )}
      {approval && <ApprovalGate key={approval.id} request={approval} onResolve={resolveApproval} />}
      {menuOpen && !showHistory && (
        <SideMenu
          mode={mode}
          onModeChange={setMode}
          onClose={() => setMenuOpen(false)}
          onSettings={() => { setMenuOpen(false); setSettingsOpen(true); }}
          onToggleHistory={() => { setMenuOpen(false); setShowHistory(true); }}
          onClearHistory={() => { activeConvIdRef.current = null; setConversations([]); setMessages([]); setActiveConvId(null); }}
        />
      )}
      {settingsOpen && <SettingsScreen mode={mode} onModeChange={setMode} onClose={() => setSettingsOpen(false)} />}
      </ErrorBoundary>
    </div>
  );
}
