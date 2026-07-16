'use client';

import { useState, useEffect, useRef } from 'react';
// atmos-ui — re-skin (Path A: logic UNCHANGED, presentation onto the design system).
import { Icon, useMenu } from '@/components/atmos-ui';

export default function ChatThreadPanel({ threads, activeId, collapsed, onNew, onSelect, onDelete, onRename, onToggle }) {
  const [q, setQ] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState('');
  const editRef = useRef(null);
  const skipBlur = useRef(false);                // guards the unmount-blur after commit/cancel
  const openThreadMenu = useMenu();              // ⋯ dropdown (portaled, zoom-correct, Esc/scrim close)

  const query = q.trim().toLowerCase();
  const filtered = query
    ? threads.filter((t) => (t.title || '').toLowerCase().includes(query))
    : threads;

  // Focus + select the inline rename field when it appears.
  useEffect(() => {
    if (editingId && editRef.current) { editRef.current.focus(); editRef.current.select(); }
  }, [editingId]);

  const openMenu = (e, t) => {
    e.stopPropagation();
    openThreadMenu(e.currentTarget, [
      { label: 'Rename', icon: 'edit', onClick: () => startRename(t) },
      { label: 'Delete', icon: 'trash', danger: true, onClick: () => onDelete(t.id) },
    ]);
  };

  const startRename = (t) => { setEditValue(t.title || ''); setEditingId(t.id); };
  const commitRename = () => {
    if (skipBlur.current) { skipBlur.current = false; return; }
    const v = editValue.trim();
    const cur = (threads.find((x) => x.id === editingId)?.title) || '';
    if (editingId && v && v !== cur) onRename?.(editingId, v);
    skipBlur.current = true;          // the imminent unmount fires blur once more — ignore it
    setEditingId(null);
  };
  const cancelRename = () => { skipBlur.current = true; setEditingId(null); };

  if (collapsed) return null;

  return (
    <aside className="subnav subnav--chat" aria-label="Chat threads">
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">AI WORKSPACE</span>
          <span className="subnav__t">Chat</span>
        </div>
        {onToggle ? (
          <button type="button" className="btn btn--icon btn--ghost btn--sm" onClick={onToggle} title="Collapse sidebar" aria-label="Collapse sidebar">
            <Icon name="collapse" size={19} />
          </button>
        ) : null}
      </div>

      {/* FIXED actions — New chat + Search stay pinned while the thread list below scrolls. */}
      <div className="subnav__actions">
        <button type="button" className="btn btn--primary" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={onNew} title="New thread">
          <Icon name="plus" size={16} />
          <span>New chat</span>
        </button>
        <div className="search" style={{ display: 'flex', marginTop: 8 }}>
          <Icon name="search" size={13} />
          <input
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chats…"
            aria-label="Search chats"
          />
        </div>
      </div>

      {/* SCROLLABLE thread list */}
      <div className="subnav__body">
        <div className="subnav__group">Recent</div>

        {filtered.length === 0 ? (
          <div className="empty" style={{ padding: '24px 8px' }}>
            <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
              {threads.length === 0 ? 'No chats yet. Start a new conversation.' : `No chats match “${q}”.`}
            </p>
          </div>
        ) : (
          filtered.map((t) => {
            const editing = editingId === t.id;
            return (
              <div key={t.id} className="chatthread-wrap ct-rowfix">
                {editing ? (
                  <div className="chatthread chatthread--editing">
                    <div className="chatthread__b">
                      <input
                        ref={editRef}
                        className="input"
                        value={editValue}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditValue(e.target.value)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
                          else if (e.key === 'Escape') { e.preventDefault(); cancelRename(); }
                        }}
                        onBlur={commitRename}
                        aria-label="Rename chat"
                      />
                    </div>
                  </div>
                ) : (
                  <div
                    className={`chatthread ${t.id === activeId ? 'chatthread--active' : ''}`}
                    onClick={() => onSelect(t.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(t.id); } }}
                  >
                    <div className="chatthread__b">
                      <div className="chatthread__top">
                        <span className="chatthread__t">{t.title || 'New chat'}</span>
                      </div>
                    </div>
                  </div>
                )}
                {!editing && (
                  <button type="button" className="btn btn--icon btn--ghost btn--sm ct-rowfix__opts" title="Options"
                    onClick={(e) => openMenu(e, t)}>
                    <Icon name="dots" size={14} />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Scoped row-layout fix (owned file only) — reserve a slot for the ⋯ so it never overlaps the title. */}
      <style>{`
        .ct-rowfix { position: relative; }
        .ct-rowfix .chatthread { padding-right: 30px; }
        .ct-rowfix__opts {
          position: absolute; right: 5px; top: 5px;
          opacity: 0; pointer-events: none;
          transition: opacity var(--d1);
        }
        .ct-rowfix:hover .ct-rowfix__opts,
        .ct-rowfix:focus-within .ct-rowfix__opts { opacity: 1; pointer-events: auto; }
      `}</style>

    </aside>
  );
}
