'use client';

/* MeetWith — the "Meet with" people picker in the left panel (Google-Calendar-style). Add a workspace
   member → their calendar appears overlaid on the main grid in their color, AND they become a guest of
   the meeting you're scheduling. Each added person has a visibility toggle (eye) and a remove (✕). */
import { useState, useRef, useEffect, useMemo } from 'react';
import Avatar from '@/lib/avatars';
import UserAvatar from '@/components/UserAvatar';
import { Icon } from '@/components/atmos-ui';
import { EVENT_COLORS } from './calUtils';

export default function MeetWith({ members, me, people, onAdd, onRemove, onToggleVisible, requiredIds, readOnly }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const picked = new Set((people || []).map((p) => String(p.id)));
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (members || []).filter((m) => !m.is_me && !picked.has(String(m.id))
      && (!t || (m.name || '').toLowerCase().includes(t) || (m.email || '').toLowerCase().includes(t))).slice(0, 8);
  }, [members, q, people]); // eslint-disable-line react-hooks/exhaustive-deps

  const req = requiredIds || new Set();

  return (
    <div className="cal-mw" ref={ref}>
      <div className="cal-mw-hd">
        <span className="cal-mw-title">{readOnly ? 'In this meeting' : 'Meet with'}</span>
      </div>

      {readOnly ? null : (
        <div className="cal-mw-search">
          <Icon name="search" size={13} className="cal-mw-search-ico" />
          <input className="cal-mw-input" placeholder="Search for people" value={q}
            onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
          {open && matches.length ? (
            <div className="cal-mw-pop" role="listbox">
              {matches.map((m) => (
                <button type="button" key={m.id} className="cal-mw-pop-row" onClick={() => { onAdd(m); setQ(''); setOpen(false); }}>
                  <Avatar id={m.avatar} seed={m.email || m.id} size={26} />
                  <span className="cal-mw-pop-info">
                    <span className="cal-mw-pop-nm">{m.name}</span>
                    {m.email ? <span className="cal-mw-pop-em">{m.email}</span> : null}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {open && !matches.length && q.trim() ? (
            <div className="cal-mw-pop"><div className="cal-mw-empty">No matching members.</div></div>
          ) : null}
        </div>
      )}

      <div className="cal-mw-list">
        {/* you — always shown, your own calendar is the base layer */}
        <div className="cal-mw-row cal-mw-row--me">
          <span className="cal-mw-dot" style={{ background: EVENT_COLORS[0].hex }} />
          <UserAvatar user={{ id: me?.id, name: me?.name, email: me?.email, avatar: me?.avatar }} size={22} />
          <span className="cal-mw-nm">You</span>
        </div>
        {(people || []).map((p) => {
          const isReq = req.has(String(p.id));
          return (
            <div className="cal-mw-row" key={p.id}>
              <span className="cal-mw-dot" style={{ background: p.color }} />
              <UserAvatar user={{ id: p.id, name: p.name, email: p.email, avatar: p.avatar }} size={22} />
              <span className="cal-mw-nm" title={p.email || p.name}>{p.name || p.email || 'Member'}{isReq ? ' · required' : ''}</span>
              <button type="button" className="cal-mw-eye" onClick={() => onToggleVisible(p.id)} aria-label={p.visible === false ? 'Show calendar' : 'Hide calendar'}>
                <Icon name="eye" size={14} style={{ opacity: p.visible === false ? 0.35 : 1 }} />
              </button>
              {!isReq && !readOnly ? (
                <button type="button" className="cal-mw-x" onClick={() => onRemove(p.id)} aria-label="Remove">
                  <Icon name="x" size={12} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
