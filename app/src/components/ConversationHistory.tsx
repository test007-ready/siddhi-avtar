import { useState } from 'react';
import type { Conversation } from '../core/types';
import { deleteConversation } from '../core/conversation-store';

export interface ConversationHistoryProps {
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => Promise<string>;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
}

function groupLabel(date: number): string {
  const d = new Date(date);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = today - 86400000;
  const weekStart = today - now.getDay() * 86400000;

  if (d.getTime() >= today) return 'Today';
  if (d.getTime() >= yesterday) return 'Yesterday';
  if (d.getTime() >= weekStart) return 'Earlier this week';
  return 'Earlier';
}

const ICONS = {
  search: `<svg className="w-4 h-4 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  plus: `<svg className="w-4 h-4 text-cyan-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  messageSquare: `<svg className="w-5 h-5 text-cyan-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  trash: `<svg className="w-3 h-3 text-rose-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
  x: `<svg className="w-3 h-3 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  edit: `<svg className="w-3 h-3 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
  clock: `<svg className="w-3 h-3 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
};

function dangerouslySetIcon(name: keyof typeof ICONS, className?: string) {
  return { __html: ICONS[name].replace('className="', `className="${className ?? ''} `) };
}

export function ConversationHistory({
  conversations,
  activeId,
  onSelect,
  onCreate,
  onDelete,
  onRename,
  searchQuery,
  onSearchChange,
}: ConversationHistoryProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState('');

  const filtered = conversations.filter((c) =>
    c.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (c.lastMessage ?? '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (window.confirm('Delete this conversation?')) {
      await deleteConversation(id);
      onDelete(id);
    }
  };

  const startRename = (id: string, title: string) => {
    setRenamingId(id);
    setRenameTitle(title);
  };

  const finishRename = async (id: string) => {
    if (!renameTitle.trim()) {
      setRenamingId(null);
      return;
    }
    onRename(id, renameTitle.trim());
    setRenamingId(null);
  };

  return (
    <div className="flex h-full w-full max-w-[340px] flex-col border-r border-slate-700/30 bg-slate-950/90 shadow-lg shadow-black/40">
      <div className="flex items-center gap-2 p-5 border-b border-slate-700/40 bg-slate-950/80">
        <div dangerouslySetInnerHTML={dangerouslySetIcon('messageSquare')} />
        <h1 className="text-sm font-bold text-slate-100 tracking-tight">Rahu</h1>
      </div>

      <div className="p-4">
        <div className="relative mb-4">
          <div dangerouslySetInnerHTML={dangerouslySetIcon('search', 'absolute left-3 top-1/2 -translate-y-1/2')} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search conversations…"
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900/50 border border-slate-700/40 text-xs text-slate-200 placeholder-slate-500 focus:border-cyan-500 focus:outline-none transition-all rahu-glass-panel"
          />
        </div>

        <button
          onClick={async () => {
            const id = await onCreate();
            onSelect(id);
          }}
          className="flex w-full items-center gap-2 rounded-xl px-4 py-3 text-xs font-medium text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 hover:bg-cyan-500/20 transition-all liquid-glass"
        >
          <div dangerouslySetInnerHTML={dangerouslySetIcon('plus')} />
          New conversation
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {filtered.length === 0 ? (
          <div className="text-center py-12 text-xs text-slate-500">
            No conversations{searchQuery ? ' matching your search' : ''}.
          </div>
        ) : (
          <>
            {filtered.map((convo, idx) => {
              const isActive = convo.id === activeId;
              const isRenaming = renamingId === convo.id;
              const prev = filtered[idx - 1];
              const showGroup = idx === 0 || !prev || new Date(prev.updatedAt).toDateString() !== new Date(convo.updatedAt).toDateString();

              return (
                <div key={convo.id} className="animate-in fade-in slide-in-from-left-2 duration-200">
                  {showGroup && (
                    <div className="mx-3 mb-2 flex items-center gap-1 px-1 py-0.5">
                      <span className="h-[1px] w-full bg-slate-700/40" />
                      <span className="px-1.5 text-[10px] font-medium text-slate-500 bg-slate-900/60 rounded">
                        {groupLabel(convo.updatedAt)}
                      </span>
                      <span className="h-[1px] w-full bg-slate-700/40" />
                    </div>
                  )}

                  <div
                    onClick={() => onSelect(convo.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      startRename(convo.id, convo.title);
                    }}
                    className={`flex items-center gap-2 rounded-xl px-3 py-2 cursor-pointer transition-all duration-300 ${
                      isActive
                        ? 'bg-cyan-500/15 border border-cyan-500/40 shadow-[0_0_15px_rgba(6,182,212,0.15)]'
                        : 'bg-transparent hover:bg-slate-900/60 border border-transparent hover:border-slate-700/50'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      {isRenaming ? (
                        <input
                          autoFocus
                          value={renameTitle}
                          onChange={(e) => setRenameTitle(e.target.value)}
                          onBlur={() => finishRename(convo.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') finishRename(convo.id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="w-full text-xs font-medium text-slate-100 bg-transparent outline-none border-b border-cyan-500/50"
                        />
                      ) : (
                        <div className="truncate">
                          <div className="text-xs font-medium text-slate-200">{convo.title}</div>
                          <div className="text-[10px] text-slate-500 truncate">{convo.lastMessage ?? 'No messages yet'}</div>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => { e.stopPropagation(); startRename(convo.id, convo.title); }}
                        className="h-6 w-6 rounded-lg bg-slate-800/60 text-slate-400 hover:bg-slate-600 hover:text-white transition-all"
                        aria-label="Rename"
                      >
                        <div dangerouslySetInnerHTML={dangerouslySetIcon('edit')} />
                      </button>
                      <button
                        onClick={(e) => handleDelete(e, convo.id)}
                        className="h-6 w-6 rounded-lg bg-slate-800/60 text-rose-400/80 hover:bg-rose-500/20 hover:text-rose-400 transition-all"
                        aria-label="Delete"
                      >
                        <div dangerouslySetInnerHTML={dangerouslySetIcon('trash')} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>

      <div className="p-4 border-t border-slate-700/40 bg-slate-900/40">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <div dangerouslySetInnerHTML={dangerouslySetIcon('clock')} />
          <span>All data stays on your device</span>
        </div>
      </div>
    </div>
  );
}
