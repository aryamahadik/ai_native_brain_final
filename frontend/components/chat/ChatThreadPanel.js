'use client';

import { useState } from 'react';

function lastPreview(t) {
  const msgs = t.messages || [];
  const last = msgs[msgs.length - 1];
  if (!last) return 'New conversation';
  return (last.text || '').replace(/\s+/g, ' ').trim() || 'New conversation';
}

export default function ChatThreadPanel({ threads, activeId, collapsed, onNew, onSelect, onDelete, onToggle }) {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const filtered = query
    ? threads.filter((t) => (t.title || '').toLowerCase().includes(query))
    : threads;

  return (
    <aside className={`cw-panel${collapsed ? ' cw-panel--collapsed' : ''}`} aria-label="Chat threads">
      {/* Fixed-width inner: keeps its layout while the panel's width animates to 0, so the content
          CLIPS cleanly instead of reflowing (which made "New chat" wrap/drop during collapse). */}
      <div className="cw-panel-inner">
        {/* Top bar — the sidebar-collapse button lives here now (Claude-style, top-right). */}
        <div className="cw-panel-top">
          <span className="cw-panel-title">Chats</span>
          {onToggle ? (
            <button className="cw-panel-collapse" onClick={onToggle} title="Collapse sidebar" aria-label="Collapse sidebar">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
          ) : null}
        </div>

        {/* New chat — a prominent full-width row with a + icon, like Claude. */}
        <button className="cw-newchat" onClick={onNew} title="New chat">
          <span className="cw-newchat-ic">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <span className="cw-newchat-txt">New chat</span>
        </button>

        <div className="cw-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
          />
        </div>

        <div className="cw-recents">Recents</div>

        <div className="cw-thread-list">
          {filtered.length === 0 ? (
            <div className="cw-empty-threads">
              {threads.length === 0 ? 'No chats yet.\nStart a new conversation.' : 'No matching chats.'}
            </div>
          ) : (
            filtered.map((t) => (
              <div
                key={t.id}
                className={`cw-thread${t.id === activeId ? ' cw-thread--active' : ''}`}
                onClick={() => onSelect(t.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(t.id); } }}
              >
                <div className="cw-thread-body">
                  <div className="cw-thread-title">{t.title || 'New chat'}</div>
                  <div className="cw-thread-sub">{lastPreview(t)}</div>
                </div>
                <button
                  className="cw-thread-del"
                  title="Delete chat"
                  aria-label="Delete chat"
                  onClick={(e) => { e.stopPropagation(); onDelete(t.id); }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
                  </svg>
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
}
