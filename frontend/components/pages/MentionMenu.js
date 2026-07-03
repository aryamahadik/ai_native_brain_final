'use client';

/* MentionMenu — the @-mention popover: lists workspace members (those who joined the workspace),
   filtered by what's typed after the @. Pick one to insert the mention. */
import { useEffect, useState } from 'react';
import { listWorkspaceMembers } from '@/lib/meetingsApi';
import { Avatar } from '@/lib/avatars';

// module cache so the member list isn't refetched on every keystroke / block
let _membersCache = null;
let _membersPromise = null;
export function loadMembers() {
  if (_membersCache) return Promise.resolve(_membersCache);
  if (!_membersPromise) _membersPromise = listWorkspaceMembers().then((m) => { _membersCache = m || []; return _membersCache; }).catch(() => []);
  return _membersPromise;
}
export function cachedMembers() { return _membersCache || []; }

export default function MentionMenu({ state, onPick, onClose }) {
  const [members, setMembers] = useState(_membersCache || []);
  useEffect(() => { let live = true; loadMembers().then((m) => { if (live) setMembers(m); }); return () => { live = false; }; }, []);
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  if (!state) return null;
  const q = (state.q || '').toLowerCase();
  const filtered = members.filter((m) => !q || (m.name || '').toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q)).slice(0, 8);
  if (!filtered.length) return null;
  const r = state.rect || {};
  const top = Math.min((r.bottom || 80) + 4, (typeof window !== 'undefined' ? window.innerHeight : 800) - 60 - filtered.length * 42);
  const left = Math.min(r.left || 40, (typeof window !== 'undefined' ? window.innerWidth : 800) - 268);
  return (
    <div className="menu" style={{ position: 'fixed', top, left, minWidth: 236, zIndex: 1100 }}>
      <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', padding: '4px 9px 6px' }}>Mention a teammate</div>
      {filtered.map((m) => (
        <button type="button" key={m.id} className="menu__item" onMouseDown={(e) => { e.preventDefault(); onPick(m); }}>
          <Avatar id={m.avatar} seed={m.email || m.id} size={28} />
          <span className="col" style={{ minWidth: 0 }}>
            <span className="menu__item-t" style={{ fontWeight: 500 }}>{m.name}{m.is_me ? ' (you)' : ''}</span>
            {m.email ? <span className="menu__item-sub" style={{ fontFamily: 'var(--font)' }}>{m.email}</span> : null}
          </span>
        </button>
      ))}
    </div>
  );
}
