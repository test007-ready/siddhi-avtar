import { useEffect, useRef, useState } from 'react';
import type { ApprovalMode, ChatMessage } from '../core/types';
import { AIOrb } from './AIOrb';
import { Message } from './MarkdownMessage';
import { Speech, type SpeechState } from '../core/speech';

interface Props {
  messages: ChatMessage[];
  busy: boolean;
  mode: ApprovalMode;
  onModeChange: (m: ApprovalMode) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  modelLoaded?: boolean;
  modelLoading?: boolean;
  modelError?: string | null;
  onCopy?: (text: string) => void;
  onRegenerate?: (id: string) => void;
  onReaction?: (id: string, emoji: string) => void;
  orbMode?: 'rest' | 'listening' | 'thinking' | 'speaking';
  onRetryModel?: () => void;
  menuSlot?: React.ReactNode;
}

const SUGGESTIONS = [
  { text: 'Open WhatsApp', icon: '💬', desc: 'Send messages on WhatsApp' },
  { text: 'Send a message to Jerry', icon: '✉️', subtext: 'Send text to Jerry' },
  { text: 'Read my notifications', icon: '🔔', subtext: 'Check notifications' },
  { text: 'Open Instagram', icon: '📷', subtext: 'Open Instagram app' },
  { text: 'Take a screenshot', icon: '📸', subtext: 'Capture screenshot' },
  { text: 'Check the weather', icon: '🌤️', subtext: 'Check weather forecast' },
];

function ModeSelector({ mode, onChange }: { mode: ApprovalMode; onChange: (m: ApprovalMode) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const MODES = [
    { id: 'manual' as ApprovalMode, name: 'Ask me first', desc: 'Every action waits for your OK', color: 'cyan' },
    { id: 'auto' as ApprovalMode, name: 'Smart drafts', desc: 'Drafts alone, asks before sending', color: 'indigo' },
    { id: 'full' as ApprovalMode, name: 'Full access', desc: 'No gates — blocklist still on', color: 'amber' },
  ];

  const current = MODES.find((m) => m.id === mode)!;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-all ${
          mode === 'full'
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 shadow-[0_0_20px_rgba(245,158,11,0.2)]'
            : mode === 'auto'
              ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300 shadow-[0_0_20px_rgba(79,70,229,0.2)]'
              : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300 shadow-[0_0_20px_rgba(6,182,212,0.2)]'
        } hover:scale-[1.05] active:scale-95`}
      >
        <AIOrb mode="rest" size={10} className="mr-1" />
        {current.name}
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="pop rahu-glass-panel absolute bottom-full left-0 z-30 mb-2 w-48 rounded-2xl p-1 shadow-[0_20px_40px_rgba(0,0,0,0.4)]">
          {MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => { onChange(m.id); setOpen(false); }}
              className={`flex w-full items-start gap-2 rounded-xl px-3 py-2.5 text-left transition-all ${
                m.id === mode ? 'bg-white/5' : ''
              } hover:bg-slate-700/30`}
            >
              <AIOrb mode="rest" size={14} className={`mr-2 ${m.color === 'cyan' ? 'text-cyan-400' : m.color === 'indigo' ? 'text-indigo-400' : 'text-amber-400'}`} />
              <div>
                <span className="block text-xs font-medium text-slate-100">{m.name}</span>
                <span className="block text-[10px] text-slate-400">{m.desc}</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChatUI({
  messages,
  busy,
  mode,
  onModeChange,
  onSend,
  onStop,
  modelLoaded,
  modelLoading,
  modelError,
  onCopy,
  onRegenerate,
  onReaction,
  orbMode = 'rest',
  onRetryModel,
  menuSlot,
}: Props) {
  const [input, setInput] = useState('');
  // Rahu speaks by default — this is a talking agent. Turn off via the speaker toggle.
  const [voiceOn, setVoiceOn] = useState(() => localStorage.getItem('rahu.readReplies') !== 'false');
  const [listening, setListening] = useState(false);
  const [voiceState, setVoiceState] = useState<SpeechState>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listeningRef = useRef(listening);
  listeningRef.current = listening;
  const busyRefLocal = useRef(busy);
  busyRefLocal.current = busy;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  // Keep the latest input handler accessible to the speech listener
  const inputSetRef = useRef(setInput);
  inputSetRef.current = setInput;

  useEffect(() => {
    const listeners: Array<{ remove: () => void }> = [];
    let cancelled = false;

    const sub = async () => {
      const s1 = await Speech.addListener('speechState', (e) => setVoiceState(e.state));
      if (cancelled) { void s1.remove(); return; }
      listeners.push(s1);

      const s2 = await Speech.addListener('speechPartial', (e) => inputSetRef.current(e.text));
      if (cancelled) { void s2.remove(); return; }
      listeners.push(s2);

      const s3 = await Speech.addListener('speechResult', (e) => {
        const text = e.text.trim();
        setListening(false);
        if (!text || busy) return;
        inputSetRef.current(text);
        // Auto-send: the user spoke with intent
        setTimeout(() => onSubmitRef.current(text), 0);
      });
      if (cancelled) { void s3.remove(); return; }
      listeners.push(s3);
    };
    void sub();
    return () => {
      cancelled = true;
      for (const l of listeners) void l.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSubmitRef = useRef((text: string) => { void text; });
  onSubmitRef.current = (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    onSend(t);
    setInput('');
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }
  };

  // Auto-listen: after Rahu answers, re-open the mic for the follow-up turn —
  // this is what makes in-app conversation feel alive instead of turn-based.
  const toggleMicRef = useRef<() => Promise<void>>(() => Promise.resolve());
  useEffect(() => {
    const onAutoListen = () => {
      if (listeningRef.current) return;
      if (!modelLoaded) return;
      // The busy ref doesn't reach this listener reliably across renders —
      // rely on the plugin's idempotent startListening.
      void toggleMicRef.current();
    };
    window.addEventListener('rahu:auto-listen', onAutoListen);
    return () => window.removeEventListener('rahu:auto-listen', onAutoListen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelLoaded]);

  const toggleMic = async () => {
    if (listeningRef.current) {
      try { await Speech.cancelListening(); } catch (_) {}
      setListening(false);
      return;
    }
    if (!modelLoaded || busyRefLocal.current) return;
    setVoiceError(null);
    setInput('');
    setListening(true);
    try {
      await Speech.startListening();
    } catch (e) {
      setListening(false);
      setVoiceError(e instanceof Error ? e.message : String(e));
      window.setTimeout(() => setVoiceError(null), 5000);
    }
  };
  toggleMicRef.current = toggleMic;

  const toggleVoiceReplies = () => {
    setVoiceOn((v) => {
      const next = !v;
      localStorage.setItem('rahu.readReplies', String(next));
      return next;
    });
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  };

  const submit = () => {
    const text = input.trim();
    if (!text || busy) return;
    onSend(text);
    setInput('');
  };

  return (
    <div className="relative z-10 mx-auto flex h-full w-full max-w-4xl flex-col overflow-hidden">
      {/* Mystic violet smoke layer */}
      <div className="rahu-nebula" />
      {/* Ambient glows */}
      <div className="absolute top-0 left-0 right-0 h-40 bg-gradient-to-b from-violet-600/15 via-violet-900/10 to-transparent -z-10" />
      <div className="absolute bottom-0 left-0 right-0 h-44 bg-gradient-to-t from-purple-900/15 via-violet-950/10 to-transparent -z-10" />

      {/* ── Top bar (ChatGPT-class: slim, full-width, persistent) ─────────── */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b rahu-divider bg-[#16121c]/90 px-4 backdrop-blur-xl">
        {menuSlot && <div className="shrink-0">{menuSlot}</div>}
        <div className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-2xl shadow-[0_0_16px_rgba(229,72,77,0.35)]">
          <div className="absolute inset-0 bg-gradient-to-br from-[#fb7185] via-[#e5484d] to-[#be123c]" />
          <AIOrb mode={orbMode} size={32} className="absolute inset-0" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold leading-tight tracking-wide text-[#f5f0e6]">Rahu</div>
          <div className="flex items-center gap-1.5 text-[10px] leading-tight text-[#c9c2b6]">
            {modelError ? (
              <span className="text-rose-400">Brain offline — retry below</span>
            ) : modelLoaded ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" />
                <span>Online · private</span>
                {busy && <span className="text-[#f5b942]/90">· acting…</span>}
              </>
            ) : modelLoading ? (
              <>Loading brain…</>
            ) : (
              <>Loading…</>
            )}
          </div>
        </div>
        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${
          modelLoaded
            ? 'border-[#f5b942]/30 bg-[#f5b942]/10 text-[#f5b942]'
            : modelError
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
              : 'border-slate-700 bg-slate-800/60 text-slate-500'
        }`}>
          {modelLoaded ? '100% local' : modelError ? 'Failed' : 'Loading'}
        </span>
      </header>

      {/* ── Conversation stream ─────────────────────────────────────────── */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto w-full max-w-[42rem] space-y-4">
          {modelError && (
            <div className="fade-in flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              <div className="flex-1">
                <div className="font-semibold text-rose-300">AI brain not loaded</div>
                <div className="mt-0.5 text-xs text-rose-200/80 leading-relaxed">{modelError}</div>
              </div>
              {onRetryModel && (
                <button onClick={onRetryModel} className="shrink-0 rounded-lg border border-rose-400/40 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-400/10 transition-colors">Retry</button>
              )}
            </div>
          )}

          {messages.length === 0 && modelError && (
            <div className="fade-in flex flex-col items-center gap-4 py-16 text-center">
              <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-rose-500/30 bg-rose-500/10 text-4xl">🧠</div>
              <h2 className="text-lg font-semibold text-slate-100">Rahu's brain isn't loaded</h2>
              <p className="max-w-xs text-xs leading-relaxed text-slate-400">Bundled in the APK — no download needed. Tap retry, or reinstall the APK.</p>
              {onRetryModel && (
                <button onClick={onRetryModel} className="mt-1 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 px-6 py-2.5 text-sm font-semibold text-white hover:opacity-90 transition-opacity">Retry loading</button>
              )}
            </div>
          )}

          {messages.length === 0 && !modelError && (
            <div className="fade-in pt-10">
              <div className="flex flex-col items-center gap-4 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-3xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/15 to-indigo-500/15 shadow-[0_0_40px_rgba(6,182,212,0.18)]">
                  <span className="text-3xl">🤝</span>
                </div>
                <div>
                  <h1 className="text-xl font-semibold tracking-tight text-slate-100">Good to see you.</h1>
                  <p className="mt-1 text-[13px] leading-relaxed text-slate-400 max-w-sm">I live on your phone and act on your behalf — ask me anything, or try one of these.</p>
                </div>
                <div className="mt-4 grid grid-cols-1 gap-2 w-full max-w-md sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s.text} disabled={busy || !modelLoaded} onClick={() => onSend(s.text)} className="rahu-chip group flex items-center gap-3 px-4 py-3 text-left text-[12px] disabled:opacity-40">
                      <span className="text-xl leading-none">{s.icon}</span>
                      <span className="flex-1 font-medium leading-snug">{s.text}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {messages.map((m) => (
            <Message key={m.id} m={m} onCopy={onCopy} onRegenerate={onRegenerate} onReaction={onReaction} busy={busy} />
          ))}
          {busy && (
            <div className="flex items-center gap-2 px-1 pb-1 text-[11px] text-cyan-400/80">
              <AIOrb mode="thinking" size={12} className="mr-1" />
              <span>Rahu is thinking & acting…</span>
            </div>
          )}
        </div>
      </div>

      {/* ── Composer dock ───────────────────────────────────────────────── */}
      <div className="shrink-0 px-3 pb-4 pt-1 sm:px-6 sm:pb-5">
        <div className="mx-auto w-full max-w-[42rem]">
          <div className="rahu-panel rahu-focus rounded-3xl transition-all backdrop-blur-xl">
            <textarea
              ref={inputRef}
              id="chat-input"
              value={input}
              onChange={handleInputChange}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={modelLoaded ? 'Message Rahu…' : modelError ? 'Brain not loaded — retry above' : 'Loading brain…'}
              rows={1}
              disabled={busy || !modelLoaded}
              className="max-h-[132px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] leading-snug text-slate-100 outline-none placeholder:text-slate-500 disabled:opacity-40"
            />
            <div className="flex items-center gap-1.5 px-2.5 pb-2.5 pt-1">
              <ModeSelector mode={mode} onChange={onModeChange} />
              <div className="hidden w-px h-4 bg-slate-700/70 min-[420px]:block" />
              <span className="hidden min-[420px]:inline text-[10px] text-slate-500 font-medium">Qwen3 0.6B · local</span>
              <div className="flex-1" />
              {voiceError && <span className="min-w-0 max-w-[110px] truncate text-[10px] text-rose-400">{voiceError}</span>}
              <button
                onClick={toggleVoiceReplies}
                className={`flex h-8 w-8 items-center justify-center rounded-xl transition-all ${
                  voiceOn ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-500 hover:text-slate-300'
                }`}
                aria-label={voiceOn ? 'Turn off read aloud' : 'Read replies aloud'}
                title={voiceOn ? 'Read aloud: on' : 'Read aloud: off'}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
                  <path d="M15.5 8.5a5 5 0 0 1 0 7M18.4 5.6a9 9 0 0 1 0 12.8" />
                </svg>
              </button>
              <button
                onClick={toggleMic}
                disabled={!modelLoaded || busy}
                className={`relative flex h-8 w-8 items-center justify-center rounded-xl transition-all disabled:opacity-30 ${
                  listening ? 'bg-rose-500/20 text-rose-300 shadow-[0_0_16px_rgba(244,63,94,0.4)]' : 'text-slate-400 hover:text-slate-200'
                }`}
                aria-label={listening ? 'Stop listening' : 'Speak to Rahu'}
                title="Speak to Rahu"
              >
                {!listening ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="2" width="6" height="12" rx="3" fill="currentColor" stroke="none" />
                    <path d="M5 10a7 7 0 0 0 14 0M12 19v3M8 22h8" />
                  </svg>
                ) : (
                  <span className="relative flex h-3 w-3">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-70" />
                    <span className="relative inline-flex h-3 w-3 rounded-full bg-rose-500" />
                  </span>
                )}
              </button>
              {busy || !modelLoaded ? (
                <button onClick={onStop} className="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 transition-all" aria-label="Stop">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                </button>
              ) : (
                <button
                  onClick={submit}
                  disabled={!input.trim()}
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 text-white transition-all hover:opacity-90 disabled:opacity-30 disabled:hover:opacity-30"
                  aria-label="Send"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7 17L17 7M17 7H8M17 7v9" />
                  </svg>
                </button>
              )}
            </div>
            {(voiceState === 'listening' || voiceState === 'processing' || listening) && (
              <div className="mx-2 mb-2 flex items-center gap-2 rounded-xl bg-rose-500/10 px-3 py-1.5 text-[10px] text-rose-300">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400 animate-pulse" />
                {voiceState === 'processing' || listening ? 'Listening… speak your task' : 'Processing…'}
              </div>
            )}
          </div>
          <div className="mt-2 text-center text-[9px] text-slate-600">Everything stays on your phone · <span className="text-slate-500">{mode === 'manual' ? 'Ask me first' : mode === 'auto' ? 'Smart drafts' : 'Full access'}</span></div>
        </div>
      </div>
    </div>
  );
}
