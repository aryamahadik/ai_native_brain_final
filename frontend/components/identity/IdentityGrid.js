'use client';

import { useMemo } from 'react';
import { Avatar, AVATAR_IDS, resolveAvatarId } from '@/lib/avatars';
import { WorkspaceLogo, LOGO_IDS, resolveLogoId } from '@/lib/workspaceLogos';
import { Button, Icon } from '@/components/atmos-ui';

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
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="eyebrow">{label || (isAvatar ? 'Choose your avatar' : 'Choose a workspace logo')}</span>
        <div className="row gap2">
          {value && (
            <Button size="sm" variant="ghost" onClick={() => onSelect?.('')} title="Use the automatic default">
              Default
            </Button>
          )}
          <Button size="sm" variant="ghost" icon="refresh" onClick={shuffle}>
            Shuffle
          </Button>
        </div>
      </div>
      <div className="idg-scroll">
        <div
          className="idg-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(auto-fill, minmax(${tile + 12}px, 1fr))`,
            gap: 8,
          }}
        >
          {ids.map((id) => {
            const on = id === value;
            const auto = !value && id === autoId;
            return (
              <button
                key={id}
                type="button"
                className={`idg-tile${on ? ' idg-tile--on' : ''}${auto ? ' idg-tile--auto' : ''}`}
                style={{
                  padding: 4,
                  border: `1.5px solid ${on ? 'var(--accent)' : auto ? 'var(--accent-line)' : 'var(--border)'}`,
                  borderRadius: 'var(--r)',
                  background: on ? 'var(--accent-weak)' : 'var(--over)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  position: 'relative',
                  transition: 'border-color var(--d1), background var(--d1)',
                }}
                aria-pressed={on}
                onClick={() => onSelect?.(id)}
                title={id}
              >
                <Render id={id} size={tile} />
                {on && (
                  <span
                    style={{
                      position: 'absolute', top: 3, right: 3, width: 16, height: 16,
                      borderRadius: '50%', background: 'var(--accent)', color: 'var(--on-accent)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}
                  >
                    <Icon name="check" size={10} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
