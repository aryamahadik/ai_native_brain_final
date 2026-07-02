'use client';
// Launches subnav — re-skinned onto atmos-ui (SubnavShell/SubnavGroup/SubItem). Same
// data/logic (server-computed outcome/owner/impact/product breakdowns), atmos presentation.
// Active = --fill-2 fill + ink (NOT orange, NO left marker). Owner rows keep the real
// user-chosen DiceBear avatar (lib/avatars), composed onto the atmos `.subitem` classes.
import { SubnavShell, SubnavGroup, SubItem, Icon } from '@/components/atmos-ui';
import { Avatar as RealAvatar } from '@/lib/avatars';

// Server-computed breakdowns (grounded in initiatives/launches.py): counts{all,improving,regressing,
// awaiting,candidates}, byOwner[{key,name,avatar,count}], byImpact[{key,label,count}], byProduct[{name,count}].
export default function LaunchesSubnav({
  counts,
  byOwner = [],
  byImpact = [],
  byProduct = [],
  filters,
  onOutcome,
  onOwner,
  onImpact,
  onProduct,
  onClear,
}) {
  const c = counts || {};
  const activeFilters = filters.product !== 'all' || filters.owner !== 'all' || filters.impact !== 'all';

  return (
    <SubnavShell sub="DELIVERY" title="Launches">
      <SubnavGroup>Outcome</SubnavGroup>
      <SubItem icon="activity" label="All metrics" badge={c.all || 0} badgeAccent={filters.outcome === 'all'} active={filters.outcome === 'all'} onClick={() => onOutcome('all')} style={{ cursor: 'pointer' }} />
      <SubItem icon="arrowUp" label="Improving" badge={c.improving || 0} badgeAccent={filters.outcome === 'good'} active={filters.outcome === 'good'} onClick={() => onOutcome('good')} style={{ cursor: 'pointer' }} />
      <SubItem icon="arrowDn" label="Regressing" badge={c.regressing || 0} badgeAccent={filters.outcome === 'bad'} active={filters.outcome === 'bad'} onClick={() => onOutcome('bad')} style={{ cursor: 'pointer' }} />
      {c.awaiting > 0 && (
        <SubItem icon="clock" label="Awaiting reading" badge={c.awaiting} badgeAccent={filters.outcome === 'awaiting'} active={filters.outcome === 'awaiting'} onClick={() => onOutcome('awaiting')} style={{ cursor: 'pointer' }} />
      )}
      {c.candidates > 0 && (
        <SubItem icon="target" label="Ready to track" badge={c.candidates} badgeAccent={filters.outcome === 'candidates'} active={filters.outcome === 'candidates'} onClick={() => onOutcome('candidates')} style={{ cursor: 'pointer' }} />
      )}

      {byOwner.length > 0 && (
        <>
          <SubnavGroup>By owner</SubnavGroup>
          {byOwner.map((o) => {
            const on = filters.owner === o.key;
            return (
              <div
                key={o.key}
                className={`subitem${on ? ' subitem--active' : ''}`}
                onClick={() => onOwner(o.key)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOwner(o.key); }}
                style={{ cursor: 'pointer' }}
              >
                <span className="subitem__icon">
                  <RealAvatar id={o.avatar} seed={o.name} size={20} rounded style={{ borderRadius: '50%' }} />
                </span>
                <span className="subitem__main"><span className="subitem__t">{o.name}</span></span>
                <span className={`subitem__badge${on ? ' subitem__badge--accent' : ''}`}>{o.count}</span>
              </div>
            );
          })}
        </>
      )}

      {byImpact.length > 0 && (
        <>
          <SubnavGroup>By impact</SubnavGroup>
          {byImpact.map((im) => (
            <SubItem
              key={im.key}
              icon="target"
              label={im.label}
              badge={im.count}
              badgeAccent={filters.impact === im.key}
              active={filters.impact === im.key}
              onClick={() => onImpact(im.key)}
              style={{ cursor: 'pointer' }}
            />
          ))}
        </>
      )}

      {byProduct.length > 0 && (
        <>
          <SubnavGroup>By product</SubnavGroup>
          {byProduct.map((p) => (
            <SubItem
              key={p.name}
              label={p.name}
              badge={p.count}
              badgeAccent={filters.product === p.name}
              active={filters.product === p.name}
              onClick={() => onProduct(p.name)}
              style={{ cursor: 'pointer' }}
            />
          ))}
        </>
      )}

      {activeFilters && (
        <button type="button" className="btn btn--ghost btn--sm" style={{ margin: '12px 8px 0' }} onClick={onClear}>
          Clear filters
        </button>
      )}
    </SubnavShell>
  );
}
