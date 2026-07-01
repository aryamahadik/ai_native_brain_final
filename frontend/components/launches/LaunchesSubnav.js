'use client';

import { Avatar as RealAvatar } from '@/lib/avatars';

function Icon({ id, size = 14 }) {
  return <svg className="lx-ic" width={size} height={size} aria-hidden="true"><use href={`#${id}`} /></svg>;
}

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

  const OutcomeItem = ({ k, icon, label, n }) => (
    <button type="button" className={`lx-subitem${filters.outcome === k ? ' lx-subitem--active' : ''}`} onClick={() => onOutcome(k)}>
      <span className="lx-subitem-icon"><Icon id={icon} /></span>
      <span className="lx-subitem-main"><span className="lx-subitem-t">{label}</span></span>
      <span className={`lx-subitem-badge${filters.outcome === k ? ' lx-subitem-badge--accent' : ''}`}>{n || 0}</span>
    </button>
  );

  return (
    <aside className="lx-subnav">
      <div className="lx-subnav-head">
        <span className="lx-subnav-kicker">Delivery</span>
        <span className="lx-subnav-title">Launches</span>
      </div>

      <div className="lx-subnav-group">Outcome</div>
      <OutcomeItem k="all" icon="i-trend-up" label="All metrics" n={c.all} />
      <OutcomeItem k="good" icon="i-up" label="Improving" n={c.improving} />
      <OutcomeItem k="bad" icon="i-down" label="Regressing" n={c.regressing} />
      {c.awaiting > 0 && <OutcomeItem k="awaiting" icon="i-clock" label="Awaiting reading" n={c.awaiting} />}
      {c.candidates > 0 && <OutcomeItem k="candidates" icon="i-target" label="Ready to track" n={c.candidates} />}

      {byOwner.length > 0 && (
        <>
          <div className="lx-subnav-group">By owner</div>
          {byOwner.map((o) => (
            <button
              key={o.key}
              type="button"
              className={`lx-subitem${filters.owner === o.key ? ' lx-subitem--active' : ''}`}
              onClick={() => onOwner(o.key)}
            >
              <span className="lx-subitem-visual">
                <RealAvatar id={o.avatar} seed={o.name} size={20} rounded style={{ borderRadius: '50%' }} />
              </span>
              <span className="lx-subitem-main"><span className="lx-subitem-t">{o.name}</span></span>
              <span className={`lx-subitem-badge${filters.owner === o.key ? ' lx-subitem-badge--accent' : ''}`}>{o.count}</span>
            </button>
          ))}
        </>
      )}

      {byImpact.length > 0 && (
        <>
          <div className="lx-subnav-group">By impact</div>
          {byImpact.map((im) => (
            <button
              key={im.key}
              type="button"
              className={`lx-subitem${filters.impact === im.key ? ' lx-subitem--active' : ''}`}
              onClick={() => onImpact(im.key)}
            >
              <span className="lx-subitem-icon"><Icon id="i-target" /></span>
              <span className="lx-subitem-main"><span className="lx-subitem-t">{im.label}</span></span>
              <span className={`lx-subitem-badge${filters.impact === im.key ? ' lx-subitem-badge--accent' : ''}`}>{im.count}</span>
            </button>
          ))}
        </>
      )}

      {byProduct.length > 0 && (
        <>
          <div className="lx-subnav-group">By product</div>
          {byProduct.map((p) => (
            <button
              key={p.name}
              type="button"
              className={`lx-subitem${filters.product === p.name ? ' lx-subitem--active' : ''}`}
              onClick={() => onProduct(p.name)}
            >
              <span className="lx-subitem-main"><span className="lx-subitem-t">{p.name}</span></span>
              <span className={`lx-subitem-badge${filters.product === p.name ? ' lx-subitem-badge--accent' : ''}`}>{p.count}</span>
            </button>
          ))}
        </>
      )}

      {activeFilters && (
        <button type="button" className="lx-subnav-clear" onClick={onClear}>Clear filters</button>
      )}
    </aside>
  );
}
