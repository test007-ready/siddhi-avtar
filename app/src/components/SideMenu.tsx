import { PremiumButton } from './PremiumUI';
import type { ApprovalMode } from '../core/types';

export function SideMenu({
  mode,
  onModeChange,
  onClose,
  onSettings,
  onToggleHistory,
  onClearHistory,
}: {
  mode: ApprovalMode;
  onModeChange: (m: ApprovalMode) => void;
  onClose: () => void;
  onSettings: () => void;
  onToggleHistory: () => void;
  onClearHistory: () => void;
}) {
  const MODES: { id: ApprovalMode; name: string; desc: string; color: string }[] = [
    { id: 'manual', name: 'Ask me first', desc: 'Every action waits for your OK', color: 'cyan' },
    { id: 'auto', name: 'Smart drafts', desc: 'Drafts alone, asks before sending', color: 'indigo' },
    { id: 'full', name: 'Full access', desc: 'No gates — blocklist still on', color: 'amber' },
  ];

  return (
    <div
      className="fixed inset-0 z-[60] flex"
      onClick={onClose}
    >
      {/* Backdrop */}
      <div className="flex-1 bg-slate-950/80" onClick={(e: React.MouseEvent) => e.stopPropagation()} />
      
      {/* Sliding Menu Panel */}
      <div className="flex h-full max-h-[100dvh] min-h-0 w-80 max-w-[90vw] shrink-0 flex-col overflow-hidden border-r border-slate-700/50 bg-slate-900/90 shadow-2xl shadow-black/60 transition-transform duration-300 ease-in-out">
        <div className="shrink-0 border-b border-slate-700/30 p-6">
          <div className="flex items-center justify-between mb-2 gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="w-8 h-8 shrink-0 rounded-xl bg-gradient-to-br from-red-500 to-red-900 flex items-center justify-center text-lg shadow-lg shadow-red-900/30">
                🤝
              </div>
              <div className="truncate text-sm font-bold text-slate-100 tracking-tight">Rahu</div>
            </div>
            <button
              onClick={onClose}
              className="w-6 h-6 shrink-0 rounded-lg bg-slate-800/60 text-slate-400 hover:text-white hover:bg-slate-600 transition-all flex items-center justify-center"
            >
              ✕
            </button>
          </div>
          <div className="truncate text-[10px] text-slate-500">v1.3 · Local AI agent</div>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-4">
          <div className="px-4">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">Approval mode</div>
            {MODES.map((m) => (
              <button
                key={m.id}
                onClick={(e: React.MouseEvent) => { e.stopPropagation(); onModeChange(m.id); onClose(); }}
                className={`flex w-full items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-all duration-200 ${
                  mode === m.id
                    ? `bg-${m.color}-500/10 border-${m.color}-500/30 text-${m.color}-300 shadow-[0_0_20px_rgba(${m.color === 'amber' ? '245,158,11' : m.color === 'indigo' ? '79,70,229' : '6,182,212'},0.2)]`
                    : 'border-transparent bg-slate-800/30 text-slate-300 hover:bg-slate-700/50'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="w-2 h-2 shrink-0 rounded-full
                    {mode === m.id ? `bg-${m.color}-400 shadow-[0_0_8px_rgba(${m.color === 'amber' ? '245,158,11' : m.color === 'indigo' ? '79,70,229' : '6,182,212'},0.4)]` : 'bg-slate-700'}"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-medium break-words">{m.name}</div>
                    <div className="text-[10px] text-slate-500 leading-snug break-words">{m.desc}</div>
                  </div>
                </div>
                <span className={`w-2 h-2 shrink-0 rounded-full ${mode === m.id ? `bg-${m.color}-400` : 'bg-transparent'}`} />
              </button>
            ))}
          </div>

          <div className="px-4 mt-8">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">History</div>
            <PremiumButton
              onClickHandler={(e: React.MouseEvent) => { e.stopPropagation(); onToggleHistory(); }}
              variant="ghost"
              size="sm"
              fullWidth
            >
              Conversation history
            </PremiumButton>
            <PremiumButton
              onClickHandler={(e: React.MouseEvent) => { e.stopPropagation(); onClearHistory(); }}
              variant="secondary"
              size="sm"
              fullWidth
              className="mt-3"
            >
              Clear all conversations
            </PremiumButton>
          </div>

          <div className="px-4 mt-8">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">System</div>
            <PremiumButton
              onClickHandler={(e: React.MouseEvent) => { e.stopPropagation(); onSettings(); }}
              variant="ghost"
              size="sm"
              fullWidth
            >
              Check setup status
            </PremiumButton>
          </div>

          <div className="px-4 mt-8">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">Safety</div>
            <div className="p-3 rounded-xl border border-slate-700/40 bg-slate-800/40">
              <div className="flex items-start gap-2 mb-2">
                <span className="mt-0.5 text-emerald-400">🛡️</span>
                <div className="text-[10px] text-slate-400 leading-relaxed">
                  Banking, crypto, and authenticator apps are always blocked.
                </div>
              </div>
              <div className="flex items-start gap-2">
                <span className="mt-0.5 text-amber-400">⚠️</span>
                <div className="text-[10px] text-slate-400 leading-relaxed">
                  Secure screens (FLAG_SECURE) are never read or tapped.
                </div>
              </div>
            </div>
          </div>
        </nav>

        <div className="shrink-0 border-t border-slate-700/30 p-4">
          <div className="break-words text-[10px] text-slate-500 text-center">
            Rahu v1.3 · in.kalki.rahu<br />
            Android 11+ · arm64-v8a<br />
            by Kalki Intelligence, Indore
          </div>
        </div>
      </div>
    </div>
  );
}
