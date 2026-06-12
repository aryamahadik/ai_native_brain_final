'use client';

import { useState } from 'react';

function lastPreview(t) {
  const msgs = t.messages || [];
  const last = msgs[msgs.length - 1];
  if (!last) return 'New conversation';
  return (last.text || '').replace(/\s+/g, ' ').trim() || 'New conversation';
}

export default function ChatThreadPanel({ threads, activeId, collapsed, onNew, onSelect, onDelete }) {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const filtered = query
    ? threads.filter((t) => (t.title || '').toLowerCase().includes(query))
    : threads;

  return (
    <aside className={`cw-panel${collapsed ? ' cw-panel--collapsed' : ''}`} aria-label="Chat threads">
      <div className="cw-panel-head">
        <span className="cw-panel-title">Chats</span>
        <button className="cw-new-btn" onClick={onNew} title="New chat" aria-label="New chat">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
          </svg>
        </button>
      </div>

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
    </aside>
  );
}
