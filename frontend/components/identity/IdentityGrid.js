'use client';

import { useMemo } from 'react';
import './identity.css';
import { Avatar, AVATAR_IDS, resolveAvatarId } from '@/lib/avatars';
import { WorkspaceLogo, LOGO_IDS, resolveLogoId } from '@/lib/workspaceLogos';

/* A selectable grid of identity art — `kind` picks the catalog:
     'avatar'    → 100 cartoon-character avatars
     'workspace' → 100 pixel-illustration logos
   The currently-chosen id gets an accent ring; when nothing is chosen the
   seed-derived default is shown as a faint "auto" pick. A Shuffle button drops
   a random choice. The grid scrolls inside .idg-scroll (height set by the parent).
*/
export default function IdentityGrid({ kind = 'avatar', value, seed, onSelect, tile = 60, label }) {
  const isAvatar = kind === 'avatar';
  const ids = isAvatar ? AVATAR_IDS : LOGO_IDS;
  const Render = isAvatar ? Avatar : WorkspaceLogo;
  const resolveId = isAvatar ? resolveAvatarId : resolveLogoId;
  const autoId = useMemo(() => resolveId(value, seed), [resolveId, value, seed]);

  const shuffle = () => {
    let next = ids[Math.floor(Math.random() * ids.length)];
    if (next === value && ids.length > 1) next = ids[(ids.indexOf(next) + 1) % ids.length];
    onSelect?.(next);
  };

  return (
    <div className="idg">
      <div className="idg-bar">
        <span className="idg-label">{label || (isAvatar ? 'Choose your avatar' : 'Choose a workspace logo')}</span>
        <div className="idg-bar-actions">
          {value && (
            <button type="button" className="idg-mini" onClick={() => onSelect?.('')} title="Use the automatic default">
              Default
            </button>
          )}
          <button type="button" className="idg-mini idg-mini--accent" onClick={shuffle}>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2"
                 strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M16 3h5v5" /><path d="M4 20 21 3" /><path d="M21 16v5h-5" /><path d="m15 15 6 6" /><path d="M4 4l5 5" />
            </svg>
            Shuffle
          </button>
        </div>
      </div>
      <div className="idg-scroll">
        <div className="idg-grid" style={{ '--idg-tile': `${tile}px` }}>
          {ids.map((id) => {
            const on = id === value;
            const auto = !value && id === autoId;
            return (
              <button key={id} type="button"
                className={`idg-tile${on ? ' idg-tile--on' : ''}${auto ? ' idg-tile--auto' : ''}`}
                aria-pressed={on} onClick={() => onSelect?.(id)} title={id}>
                <Render id={id} size={tile} />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
