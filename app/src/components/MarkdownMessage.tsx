import type { ChatMessage } from '../core/types';

/**
 * Simple markdown renderer for streaming AI responses.
 * Handles bold, italic, code blocks (inline and fenced), links, and line breaks.
 */
export function renderMarkdown(text: string): React.ReactNode {
  const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // Only http(s)/mailto links are allowed — anything else becomes '#'
  const safeHref = (href: string): string =>
    /^(https?:|mailto:)/i.test(href.trim()) ? escapeHtml(href.trim()) : '#';

  const lines = text.split('\n');
  const result: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeLang = '';
  let codeLines: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    const fenceMatch = line.match(/^(\s*)```(\w*)/);
    if (fenceMatch && !inCodeBlock) {
      inCodeBlock = true;
      codeLang = fenceMatch[2] || '';
      codeLines = [];
      i++;
      continue;
    }

    if (inCodeBlock && /^\s*```\s*$/.test(line)) {
      inCodeBlock = false;
      result.push(
        <div key={`code-${i}`} className="relative mb-3 rounded-xl bg-slate-950 border border-slate-700/50 overflow-hidden shadow-lg">
          {codeLang && (
            <div className="px-3 py-1.5 text-[10px] text-slate-400 bg-slate-800/50 border-b border-slate-700/30 uppercase tracking-wider">
              {codeLang}
            </div>
          )}
          <pre className="p-3 overflow-x-auto text-xs text-slate-300 font-mono">
            <code>{escapeHtml(codeLines.join('\n'))}</code>
          </pre>
          <button
            onClick={(e) => {
              e.stopPropagation();
              navigator.clipboard.writeText(codeLines.join('\n'));
            }}
            className="absolute top-2 right-2 h-7 w-7 rounded-lg bg-slate-800/80 text-slate-300 hover:bg-cyan-500/20 hover:text-cyan-400 transition-all opacity-0 group-hover:opacity-100"
            aria-label="Copy code"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          </button>
        </div>
      );
      i++;
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      i++;
      continue;
    }

    let processed = escapeHtml(line);
    processed = processed.replace(/`([^`]+)`/g, '<code class="font-mono text-cyan-300 bg-slate-800/40 px-1.5 py-0.5 rounded">$1</code>');
    processed = processed.replace(/\*\*([^*]+)\*\*/g, '<strong class="text-slate-200 font-bold">$1</strong>');
    processed = processed.replace(/\*([^*]+)\*/g, '<em class="text-cyan-300/90 italic">$1</em>');
    processed = processed.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) =>
      `<a href="${safeHref(href)}" target="_blank" rel="noopener noreferrer" class="text-cyan-400 underline underline-offset-2 hover:text-cyan-300">${label}</a>`);

    result.push(
      <div key={`line-${i}`} className="whitespace-pre-wrap text-slate-300 leading-relaxed" dangerouslySetInnerHTML={{ __html: processed }} />
    );
    i++;
  }

  if (inCodeBlock) {
    result.push(
      <div key="code-end" className="relative mb-4 rounded-xl bg-slate-950 border border-slate-700/50 overflow-hidden shadow-xl">
        {codeLang && (
          <div className="px-3 py-1.5 text-[10px] text-slate-400 bg-slate-800/50 border-b border-slate-700/30 uppercase tracking-wider">
            {codeLang}
          </div>
        )}
        <pre className="p-3 overflow-x-auto text-xs text-slate-300 font-mono">
          <code>{escapeHtml(codeLines.join('\n'))}</code>
        </pre>
      </div>
    );
  }

  return (
    <div className="prose-invert sm:prose sm:prose-headings:text-slate-100 sm:prose-lead:text-slate-100 sm:prose-a:text-cyan-400 sm:prose-strong:text-slate-200 sm:prose-em:text-cyan-300 sm:prose-code:text-cyan-300 sm:prose-pre:bg-slate-950 sm:prose-pre:text-slate-300 sm:prose-pre-code:text-slate-300 sm:prose-code:bg-slate-800/40 sm:prose-code:px-1.5 sm:prose-code:py-0.5 sm:prose-code:rounded">
      {result}
    </div>
  );
}

/** Agent avatar — small orb used next to assistant messages */
function AgentAvatar() {
  return (
    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-red-400/30 bg-gradient-to-br from-red-500 to-red-900 text-[13px] shadow-[0_0_14px_rgba(239,68,68,0.3)]" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="4.5" fill="white" fillOpacity="0.9" stroke="none" />
        <circle cx="12" cy="12" r="9.5" opacity="0.6" />
      </svg>
    </div>
  );
}

/** User avatar */
function UserAvatar() {
  return (
    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500 to-indigo-600 text-[11px] font-semibold text-white shadow-[0_0_14px_rgba(6,182,212,0.35)]" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="8" r="4" fill="white" fillOpacity="0.9" stroke="none" />
        <path d="M4 21c0-4.5 3.6-8 8-8s8 3.5 8 8" opacity="0.9" />
      </svg>
    </div>
  );
}

/**
 * Premium message component with markdown, copy, regenerate, reactions.
 */
interface Props {
  m: ChatMessage;
  onCopy?: (text: string) => void;
  onRegenerate?: (id: string) => void;
  onReaction?: (id: string, emoji: string) => void;
  busy?: boolean;
}

export function Message({ m, onCopy, onRegenerate, onReaction, busy }: Props) {
  if (m.role === 'user') {
    return (
      <div className="fade-in flex items-start justify-end gap-2.5">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-gradient-to-br from-cyan-500 to-indigo-600 px-4 py-3 text-sm text-white shadow-lg shadow-cyan-500/25">
          {m.text}
        </div>
        <UserAvatar />
      </div>
    );
  }

  if (m.kind === 'thinking') {
    const tokenCount = m.text.split(/\s+/).filter(Boolean).length;
    return (
      <div className="fade-in flex items-start gap-2.5">
        <AgentAvatar />
        <div className="min-w-0 max-w-[90%] overflow-hidden rounded-2xl rounded-tl-sm border border-cyan-500/25 bg-cyan-500/5 px-3 py-2 text-[11px] leading-snug text-cyan-100/90">
          <details className="cursor-pointer group">
            <summary className="flex select-none items-center gap-2 text-cyan-300/90 hover:text-cyan-100">
              <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-400/10 text-[10px]">✧</span>
              <span className="font-medium">Thoughts · {tokenCount || 'contemplation'} words</span>
              <span className="text-[9px] uppercase tracking-widest text-cyan-500/70">tap to expand</span>
            </summary>
            <div className="mt-2 whitespace-pre-wrap border-t border-cyan-500/15 pt-2 text-cyan-100/80">
              {m.text}
            </div>
          </details>
        </div>
      </div>
    );
  }

  if (m.kind === 'thought') {
    return (
      <div className="fade-in flex items-start gap-2.5">
        <AgentAvatar />
        <div className="max-w-[85%] rounded-2xl rounded-tl-sm border border-amber-500/20 bg-amber-500/10 px-4 py-2 text-xs italic text-amber-200/90">
          <span className="mr-1.5 not-italic text-amber-400/80">▋</span>{m.text}
        </div>
      </div>
    );
  }

  if (m.kind === 'tool') {
    return (
      <div className="fade-in flex items-start gap-2.5">
        <AgentAvatar />
        <div className="min-w-0 max-w-[90%] overflow-hidden rounded-2xl rounded-tl-sm border border-indigo-500/25 bg-indigo-500/10 px-3 py-2 text-[11px] leading-snug text-indigo-200">
          <details className="cursor-pointer group">
            <summary className="flex select-none items-center gap-2 text-indigo-300 hover:text-indigo-100">
              <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full border border-indigo-400/40 bg-indigo-400/10 text-[10px]">⚡</span>
              <span className="font-medium">{m.text}</span>
            </summary>
            {m.detail && (
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-indigo-500/20 bg-slate-950/70 p-2.5 font-mono text-[10px] text-slate-300">
                {m.detail}
              </pre>
            )}
          </details>
        </div>
      </div>
    );
  }

  if (m.kind === 'approval') {
    return (
      <div className="fade-in flex items-start gap-2.5">
        <AgentAvatar />
        <div className="rounded-2xl rounded-tl-sm border border-amber-500/25 bg-amber-500/10 px-4 py-2 text-xs font-medium text-amber-300">
          ◈ {m.text}
        </div>
      </div>
    );
  }

  if (m.kind === 'error') {
    return (
      <div className="fade-in flex items-start gap-2.5">
        <AgentAvatar />
        <div className="rounded-2xl rounded-tl-sm border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs leading-relaxed text-rose-300">
          <span className="mr-1.5">⚠</span>{m.text}
        </div>
      </div>
    );
  }

  // Agent text message with premium actions
  const hasActions = m.kind === 'text' && m.role === 'agent';
  const reactions = m.reactions ?? {};
  const totalReactions = Object.values(reactions).reduce((a, b) => a + b, 0);

  return (
    <div className="fade-in flex items-start gap-2.5">
      <AgentAvatar />
      <div className="min-w-0 max-w-[85%]">
        <div className="glass-panel relative rounded-2xl rounded-tl-sm border border-slate-700/40 px-4 py-3 text-sm text-slate-100 shadow-sm break-words">
          <div className="whitespace-pre-wrap break-words leading-relaxed">
            {(() => {
              // ChatGPT/DeepSeek-style: detect a <think>...</think> block and
              // fold the reasoning under a collapsed "Thoughts" header.
              const match = m.text.match(/^<think>\s*([\s\S]*?)<\/think>\s*([\s\S]*)$/);
              if (match) {
                const reasoning = match[1].trim();
                const answer = match[2].trim();
                const words = reasoning.split(/\s+/).filter(Boolean).length;
                return (
                  <>
                    <details className="cursor-pointer group mb-2 rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3 py-2">
                      <summary className="flex select-none items-center gap-2 text-cyan-200/80 hover:text-cyan-100">
                        <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-400/10 text-[10px]">✧</span>
                        <span className="text-[11px] font-medium">Thoughts · {words} words</span>
                        <span className="text-[9px] uppercase tracking-widest text-cyan-500/60">tap to expand</span>
                      </summary>
                      <div className="mt-2 whitespace-pre-wrap border-t border-cyan-500/15 pt-2 text-[11px] leading-snug text-cyan-100/75">
                        {reasoning}
                      </div>
                    </details>
                    {renderMarkdown(answer)}
                  </>
                );
              }
              // Streaming mid-think — show as-is with cursor
              return <>{renderMarkdown(m.text)}</>;
            })()}
            {m.streaming && (
              <span className="inline-block h-[1.1em] w-[9px] align-[-0.15em] ml-0.5 animate-pulse rounded-[1px] bg-cyan-400" />
            )}
          </div>

          {/* Message actions on hover */}
          {hasActions && (
            <div className="absolute top-2 right-2 flex gap-1 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
              <button
                onClick={() => onCopy?.(m.text)}
                className="h-7 w-7 rounded-lg bg-slate-800/80 text-slate-300 hover:bg-cyan-500/20 hover:text-cyan-400 transition-all"
                aria-label="Copy"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              </button>
              <button
                onClick={() => onRegenerate?.(m.id)}
                disabled={busy}
                className="h-7 w-7 rounded-lg bg-slate-800/80 text-slate-300 hover:bg-amber-500/20 hover:text-amber-400 transition-all disabled:opacity-40"
                aria-label="Regenerate"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 4v5a5 5 0 0 0 4.5 4.924M20 20v-5a5 5 0 0 0-4.51-4.939" />
                  <path d="M9.96 14.62A10.05 10.05 0 0 1 12 20c5.523 0 10-4.477 10-10S17.523 2 12 2" />
                </svg>
              </button>
            </div>
          )}

          {/* Reactions bar */}
          {hasActions && totalReactions > 0 && (
            <div className="mt-2 flex gap-1.5 text-[10px] text-slate-400">
              {Object.entries(reactions).map(([emoji, count]) => (
                <span key={emoji} className="flex items-center gap-1 rounded-full border border-slate-600/30 bg-slate-800/40 px-2 py-0.5">
                  {emoji} {count}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Reaction selector on hover */}
        {hasActions && (
          <div className="mt-1 flex items-center gap-1.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            {'👍👎❤️🔥😂'.split('').map((emoji) => (
              <ReactionButton
                key={emoji}
                emoji={emoji}
                onReaction={() => onReaction?.(m.id, emoji)}
                count={reactions[emoji]}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ReactionButton({ emoji, onReaction, active = false, count }: { emoji: string; onReaction: () => void; active?: boolean; count?: number }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onReaction(); }}
      className={`h-7 w-7 rounded-lg flex items-center justify-center text-xs transition-all ${
        active
          ? 'bg-cyan-500 text-white shadow-[0_0_12px_rgba(6,182,212,0.4)]'
          : 'bg-slate-800/60 text-slate-400 hover:bg-slate-600 hover:text-white border border-slate-700/40'
      }`}
      aria-label={`React ${emoji}`}
    >
      {count !== undefined && count > 0 ? (
        <span className="text-[9px]">{emoji}</span>
      ) : (
        <span>{emoji}</span>
      )}
    </button>
  );
}
