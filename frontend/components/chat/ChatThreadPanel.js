'use client';

import { useState, useEffect, useRef } from 'react';
// atmos-ui — re-skin (Path A: logic UNCHANGED, presentation onto the design system).
import { Icon } from '@/components/atmos-ui';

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

      {/* ⋯ dropdown — fixed-positioned so the scrolling thread list can't clip it (Claude-style). */}
      {menu && (
        <div className="menu" role="menu" ref={menuRef} style={{ position: 'fixed', top: menu.top, left: menu.left, width: 170, zIndex: 60 }}>
          <button type="button" className="menu__item" role="menuitem"
            onClick={() => { const t = threads.find((x) => x.id === menu.id); if (t) startRename(t); }}>
            <Icon name="edit" size={16} />
            <span>Rename</span>
          </button>
          <button type="button" className="menu__item menu__item--danger" role="menuitem"
            onClick={() => { const id = menu.id; setMenu(null); onDelete(id); }}>
            <Icon name="trash" size={16} />
            <span>Delete</span>
          </button>
        </div>
      )}
    </aside>
  );
}
