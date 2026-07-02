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
    ? <></>
    : <></>;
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
    <div  ref={ref}>
      <div >
        <span >{readOnly ? 'In this meeting' : 'Meet with'}</span>
      </div>

      {readOnly ? null : (
      <div >
        <></>
        <input  placeholder="Search for people" value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
        {open && matches.length ? (
          <div  role="listbox">
            {matches.map((m) => (
              <button type="button" key={m.id}  onClick={() => { onAdd(m); setQ(''); setOpen(false); }}>
                <Avatar id={m.avatar} seed={m.email || m.id} size={26} />
                <span >
                  <span >{m.name}</span>
                  {m.email ? <span >{m.email}</span> : null}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {open && !matches.length && q.trim() ? <div ><div >No matching members.</div></div> : null}
      </div>
      )}

      <div >
        {/* you — always shown, your own calendar is the base layer */}
        <div >
          <span   />
          <UserAvatar user={{ id: me?.id, name: me?.name, email: me?.email, avatar: me?.avatar }} size={22} />
          <span >You</span>
        </div>
        {(people || []).map((p) => {
          const isReq = req.has(String(p.id));
          return (
            <div  key={p.id}>
              <span   />
              <UserAvatar user={{ id: p.id, name: p.name, email: p.email, avatar: p.avatar }} size={22} />
              <span  title={p.email || p.name}>{p.name || p.email || 'Member'}{isReq ? ' · required' : ''}</span>
              <button type="button"  onClick={() => onToggleVisible(p.id)} aria-label={p.visible === false ? 'Show calendar' : 'Hide calendar'}>
                <Eye on={p.visible !== false} />
              </button>
              {!isReq && !readOnly ? <button type="button"  onClick={() => onRemove(p.id)} aria-label="Remove">×</button> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
