'use client';

import { useState, useEffect, useRef } from 'react';

export default function ChatThreadPanel({ threads, activeId, collapsed, onNew, onSelect, onDelete, onRename, onToggle }) {
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState(null);        // { id, top, left } — the open ⋯ dropdown
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState('');
  const menuRef = useRef(null);
  const editRef = useRef(null);
  const skipBlur = useRef(false);                // guards the unmount-blur after commit/cancel

  const query = q.trim().toLowerCase();
  const filtered = query
    ? threads.filter((t) => (t.title || '').toLowerCase().includes(query))
    : threads;

  // Close the ⋯ menu on outside-click / Escape / scroll / resize (it's fixed-positioned).
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const onDoc = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenu(null); };
    const onKey = (e) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  // Focus + select the inline rename field when it appears.
  useEffect(() => {
    if (editingId && editRef.current) { editRef.current.focus(); editRef.current.select(); }
  }, [editingId]);

  const openMenu = (e, t) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const W = 170;
    setMenu({ id: t.id, top: Math.round(r.bottom + 4), left: Math.round(Math.min(r.right, window.innerWidth - 8) - W) });
  };

  const startRename = (t) => { setMenu(null); setEditValue(t.title || ''); setEditingId(t.id); };
  const commitRename = () => {
    if (skipBlur.current) { skipBlur.current = false; return; }
    const v = editValue.trim();
    const cur = (threads.find((x) => x.id === editingId)?.title) || '';
    if (editingId && v && v !== cur) onRename?.(editingId, v);
    skipBlur.current = true;          // the imminent unmount fires blur once more — ignore it
    setEditingId(null);
  };
  const cancelRename = () => { skipBlur.current = true; setEditingId(null); };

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
            filtered.map((t) => {
              const editing = editingId === t.id;
              return (
                <div
                  key={t.id}
                  className={`cw-thread${t.id === activeId ? ' cw-thread--active' : ''}${menu?.id === t.id ? ' cw-thread--menu' : ''}`}
                  onClick={() => { if (!editing) onSelect(t.id); }}
                  role="button"
                  tabIndex={editing ? -1 : 0}
                  onKeyDown={(e) => { if (!editing && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(t.id); } }}
                >
                  {editing ? (
                    <input
                      ref={editRef}
                      className="cw-thread-rename"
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
                  ) : (
                    <>
                      <span className="cw-thread-title">{t.title || 'New chat'}</span>
                      <button
                        className="cw-thread-menu-btn"
                        title="Chat options"
                        aria-label="Chat options"
                        aria-haspopup="menu"
                        aria-expanded={menu?.id === t.id}
                        onClick={(e) => openMenu(e, t)}
                      >
                        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <circle cx="5" cy="12" r="1.6" />
                          <circle cx="12" cy="12" r="1.6" />
                          <circle cx="19" cy="12" r="1.6" />
                        </svg>
                      </button>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* ⋯ dropdown — fixed-positioned so the scrolling thread list can't clip it (Claude-style). */}
      {menu && (
        <div className="cw-thread-menu" role="menu" ref={menuRef} style={{ top: menu.top, left: menu.left }}>
          <button
            className="cw-thread-menuitem"
            role="menuitem"
            onClick={() => { const t = threads.find((x) => x.id === menu.id); if (t) startRename(t); }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            <span>Rename</span>
          </button>
          <button
            className="cw-thread-menuitem cw-thread-menuitem--danger"
            role="menuitem"
            onClick={() => { const id = menu.id; setMenu(null); onDelete(id); }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
            </svg>
            <span>Delete</span>
          </button>
        </div>
      )}
    </aside>
  );
}
