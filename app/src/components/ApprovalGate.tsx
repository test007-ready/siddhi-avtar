import { useState } from 'react';
import type { ApprovalDecision, ApprovalRequest } from '../core/types';
import { PremiumButton } from './PremiumUI';

interface Props {
  request: ApprovalRequest;
  onResolve: (d: ApprovalDecision) => void;
}

export function ApprovalGate({ request, onResolve }: Props) {
  const isDraft = request.tool === 'type_text';
  const [text, setText] = useState(String(request.args.text ?? ''));
  const [hovered, setHovered] = useState<'approve' | 'deny' | null>(null);

  const approve = () => {
    onResolve({
      approved: true,
      args: isDraft ? { ...request.args, text } : undefined,
    });
  };

  const deny = () => {
    onResolve({ approved: false });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/90 px-4 sm:items-center">
      <div className="pop rahu-glass-panel max-h-[88dvh] w-full max-w-sm overflow-y-auto overflow-x-hidden overscroll-contain rounded-[2rem] p-8 shadow-2xl shadow-black/60 border border-slate-700/40 animate-in zoom-in fade-in duration-300">
        <div className="flex items-center gap-2 mb-1">
          <div className="w-8 h-8 rounded-full bg-amber-500/20 flex items-center justify-center text-amber-400">
            🤝
          </div>
          <div className="text-xs font-semibold uppercase tracking-widest text-amber-300">Rahu needs your OK</div>
        </div>

        <div className="mt-4 mb-2 text-sm text-slate-200 leading-relaxed">{request.summary}</div>

        {isDraft && (
          <div className="mt-5">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              placeholder="Edit the message if you want…"
              className="w-full resize-none rounded-xl border border-slate-700/50 bg-slate-900/60 p-4 text-sm text-slate-100 outline-none focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/30 transition-all"
            />
            <div className="mt-2 text-[10px] text-slate-500">
              Edit if you want. Nothing is sent until you tap Approve.
            </div>
          </div>
        )}

        {!isDraft && (
          <div className="mt-4 mb-2 rounded-xl border border-slate-700/40 bg-slate-900/40 p-3">
            <p className="text-[10px] text-slate-400">
              This action may change your screen. Confirm to continue.
            </p>
          </div>
        )}

        <div className="mt-6 flex gap-3">
          <PremiumButton
            onClick={deny}
            variant="ghost"
            size="lg"
            fullWidth
            onMouseEnter={() => setHovered('deny')}
            onMouseLeave={() => setHovered(null)}
          >
            {hovered === 'deny' ? 'Not now' : 'Deny'}
          </PremiumButton>
          <PremiumButton
            onClick={approve}
            disabled={isDraft && !text.trim()}
            variant="primary"
            size="lg"
            fullWidth
            onMouseEnter={() => setHovered('approve')}
            onMouseLeave={() => setHovered(null)}
          >
            {isDraft ? (hovered === 'approve' ? 'Send this' : 'Approve draft') : (hovered === 'approve' ? 'Do it' : 'Approve')}
          </PremiumButton>
        </div>
      </div>
    </div>
  );
}
