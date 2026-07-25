'use client';

/* MentionMenu — the @-mention popover: lists workspace members (those who joined the workspace),
   filtered by what's typed after the @. Pick one to insert the mention. */
import { useEffect, useState } from 'react';
import { listWorkspaceMembers } from '@/lib/meetingsApi';
import { Avatar } from '@/lib/avatars';
import Floating from './Floating';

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
  // AT THE CARET, ALWAYS ON SCREEN. This used to be a bare `position:fixed` div rendered INSIDE
  // `.app{zoom:var(--zoom)}` — a fixed child of a zoomed ancestor is laid out in the ZOOMED
  // coordinate space, so viewport-px caret coords landed at `coord × zoom` (up to +25% off on a
  // wide monitor). Its clamp also GUESSED the popup's size (`60 + rows*42` tall, 268 wide) instead
  // of measuring it. <Floating> portals to <body> (escaping the zoom) and clamps/flips against the
  // REAL measured box — the same primitive the slash menu and block menus use.
  // `rect` arrives in two shapes: a real caret DOMRect (PageEditor) or `{bottom, left}` from a
  // textarea (PageComments), so normalise before handing it over.
  const r = state.rect || {};
  const aTop = r.top != null ? r.top : (r.bottom != null ? r.bottom : 80);
  const aBottom = r.bottom != null ? r.bottom : aTop;
  const anchor = { top: aTop, bottom: aBottom, left: r.left || 0, x: r.x != null ? r.x : (r.left || 0) };
  return (
    <Floating anchor={anchor} className="menu" zIndex={1100} gap={4} onDismiss={onClose} style={{ minWidth: 236 }}>
      <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', padding: '4px 9px 6px' }}>Mention a teammate</div>
      {filtered.map((m) => (
        <button type="button" key={m.id} className="menu__item" onMouseDown={(e) => { e.preventDefault(); onPick(m); }}>
          {/* the canonical app avatar, seeded EXACTLY like <UserAvatar> (`email || name || id`) so the
              person you pick here is the same character the master panel / team / mention chip paint.
              Seeding on the opaque member id resolved a different catalog entry — a quarter of which
              are the emoji-face "genmoji" tier, which is how a mention ended up showing an emoji.
              Circular: a person avatar in running text reads as a round token everywhere in the app. */}
          <Avatar id={m.avatar} seed={m.email || m.name || m.id} size={26} rounded style={{ borderRadius: '50%' }} />
          <span className="col" style={{ minWidth: 0 }}>
            <span className="menu__item-t" style={{ fontWeight: 500 }}>{m.name}{m.is_me ? ' (you)' : ''}</span>
            {m.email ? <span className="menu__item-sub" style={{ fontFamily: 'var(--font)' }}>{m.email}</span> : null}
          </span>
        </button>
      ))}
    </Floating>
  );
}
