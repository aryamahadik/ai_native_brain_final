'use client';

/* MeetWith — the "Meet with" people picker in the left panel (Google-Calendar-style). Add a workspace
   member → their calendar appears overlaid on the main grid in their color, AND they become a guest of
   the meeting you're scheduling. Each added person has a visibility toggle (eye) and a remove (✕). */
import { useState, useRef, useEffect, useMemo } from 'react';
import Avatar from '@/lib/avatars';
import UserAvatar from '@/components/UserAvatar';
import { EVENT_COLORS } from './calUtils';

function Eye({ on }) {
  return on
    ? <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M1.5 9S4 4 9 4s7.5 5 7.5 5-2.5 5-7.5 5S1.5 9 1.5 9Z" /><circle cx="9" cy="9" r="2.2" /></svg>
    : <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 2.5l13 13M7 7a2.2 2.2 0 0 0 3 3M4.2 4.5C2.6 5.6 1.5 9 1.5 9s2.5 5 7.5 5c1.2 0 2.2-.3 3.1-.7M9 4c5 0 7.5 5 7.5 5s-.5 1-1.5 2.1" /></svg>;
}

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
        <svg viewBox="0 0 18 18" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="8" cy="8" r="5" /><path d="M12 12l3 3" /></svg>
        <input className="cal-mw-input" placeholder="Search for people" value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
        {open && matches.length ? (
          <div className="cal-pop cal-mw-pop" role="listbox">
            {matches.map((m) => (
              <button type="button" key={m.id} className="cal-member-opt" onClick={() => { onAdd(m); setQ(''); setOpen(false); }}>
                <Avatar id={m.avatar} seed={m.email || m.id} size={26} />
                <span className="cal-member-opt-main">
                  <span className="cal-member-opt-name">{m.name}</span>
                  {m.email ? <span className="cal-member-opt-email">{m.email}</span> : null}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {open && !matches.length && q.trim() ? <div className="cal-pop cal-mw-pop"><div className="cal-member-empty">No matching members.</div></div> : null}
      </div>
      )}

      <div className="cal-mw-list">
        {/* you — always shown, your own calendar is the base layer */}
        <div className="cal-person-chip is-me">
          <span className="cal-person-dot" style={{ background: EVENT_COLORS[0].hex }} />
          <UserAvatar user={{ id: me?.id, name: me?.name, email: me?.email, avatar: me?.avatar }} size={22} />
          <span className="cal-person-name">You</span>
        </div>
        {(people || []).map((p) => {
          const isReq = req.has(String(p.id));
          return (
            <div className={`cal-person-chip${p.visible === false ? ' hidden' : ''}`} key={p.id}>
              <span className="cal-person-dot" style={{ background: p.color }} />
              <UserAvatar user={{ id: p.id, name: p.name, email: p.email, avatar: p.avatar }} size={22} />
              <span className="cal-person-name" title={p.email || p.name}>{p.name || p.email || 'Member'}{isReq ? ' · required' : ''}</span>
              <button type="button" className="cal-person-eye" onClick={() => onToggleVisible(p.id)} aria-label={p.visible === false ? 'Show calendar' : 'Hide calendar'}>
                <Eye on={p.visible !== false} />
              </button>
              {!isReq && !readOnly ? <button type="button" className="cal-person-x" onClick={() => onRemove(p.id)} aria-label="Remove">×</button> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
