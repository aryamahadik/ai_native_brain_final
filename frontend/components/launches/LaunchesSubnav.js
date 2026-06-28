'use client';

import { Avatar as RealAvatar } from '@/lib/avatars';
import { impactLabel } from '@/lib/measureGraph';

function Icon({ id, size = 14 }) {
  return <svg className="lx-ic" width={size} height={size} aria-hidden="true"><use href={`#${id}`} /></svg>;
}

export default function LaunchesSubnav({
  all,
  filters,
  onOutcome,
  onOwner,
  onImpact,
  onProduct,
  onClear,
}) {
  const nGood = all.filter((x) => x.g.good).length;
  const nBad = all.length - nGood;
  const owners = [...new Set(all.map((x) => x.init.owner?.id || x.init.owner?.name).filter(Boolean))];
  const products = [...new Set(all.map((x) => x.init.product_name).filter(Boolean))];
  const impacts = ['high', 'medium', 'low'].filter((im) => all.some((x) => x.init.impact === im));

  const ownerName = (key) => {
    const hit = all.find((x) => (x.init.owner?.id || x.init.owner?.name) === key);
    return hit?.init.owner?.name || key;
  };

  const activeFilters = filters.product !== 'all' || filters.owner !== 'all' || filters.impact !== 'all';

  return (
    <aside className="lx-subnav">
      <div className="lx-subnav-head">
        <span className="lx-subnav-kicker">Delivery</span>
        <span className="lx-subnav-title">Launches</span>
      </div>

      <div className="lx-subnav-group">Outcome</div>
      <button type="button" className={`lx-subitem${filters.outcome === 'all' ? ' lx-subitem--active' : ''}`} onClick={() => onOutcome('all')}>
        <span className="lx-subitem-icon"><Icon id="i-trend-up" /></span>
        <span className="lx-subitem-main"><span className="lx-subitem-t">All metrics</span></span>
        <span className={`lx-subitem-badge${filters.outcome === 'all' ? ' lx-subitem-badge--accent' : ''}`}>{all.length}</span>
      </button>
      <button type="button" className={`lx-subitem${filters.outcome === 'good' ? ' lx-subitem--active' : ''}`} onClick={() => onOutcome('good')}>
        <span className="lx-subitem-icon"><Icon id="i-up" /></span>
        <span className="lx-subitem-main"><span className="lx-subitem-t">Improving</span></span>
        <span className={`lx-subitem-badge${filters.outcome === 'good' ? ' lx-subitem-badge--accent' : ''}`}>{nGood}</span>
      </button>
      <button type="button" className={`lx-subitem${filters.outcome === 'bad' ? ' lx-subitem--active' : ''}`} onClick={() => onOutcome('bad')}>
        <span className="lx-subitem-icon"><Icon id="i-down" /></span>
        <span className="lx-subitem-main"><span className="lx-subitem-t">Regressing</span></span>
        <span className={`lx-subitem-badge${filters.outcome === 'bad' ? ' lx-subitem-badge--accent' : ''}`}>{nBad}</span>
      </button>

      {owners.length > 0 && (
        <>
          <div className="lx-subnav-group">By owner</div>
          {owners.map((o) => (
            <button
              key={o}
              type="button"
              className={`lx-subitem${filters.owner === o ? ' lx-subitem--active' : ''}`}
              onClick={() => onOwner(o)}
            >
              <span className="lx-subitem-visual">
                <RealAvatar id={all.find((x) => (x.init.owner?.id || x.init.owner?.name) === o)?.init.owner?.avatar} seed={ownerName(o)} size={20} rounded style={{ borderRadius: '50%' }} />
              </span>
              <span className="lx-subitem-main"><span className="lx-subitem-t">{ownerName(o)}</span></span>
              <span className={`lx-subitem-badge${filters.owner === o ? ' lx-subitem-badge--accent' : ''}`}>
                {all.filter((x) => (x.init.owner?.id || x.init.owner?.name) === o).length}
              </span>
            </button>
          ))}
        </>
      )}

      {impacts.length > 0 && (
        <>
          <div className="lx-subnav-group">By impact</div>
          {impacts.map((im) => (
            <button
              key={im}
              type="button"
              className={`lx-subitem${filters.impact === im ? ' lx-subitem--active' : ''}`}
              onClick={() => onImpact(im)}
            >
              <span className="lx-subitem-icon"><Icon id="i-target" /></span>
              <span className="lx-subitem-main"><span className="lx-subitem-t">{impactLabel(im)}</span></span>
              <span className={`lx-subitem-badge${filters.impact === im ? ' lx-subitem-badge--accent' : ''}`}>
                {all.filter((x) => x.init.impact === im).length}
              </span>
            </button>
          ))}
        </>
      )}

      {products.length > 0 && (
        <>
          <div className="lx-subnav-group">By product</div>
          {products.map((p) => (
            <button
              key={p}
              type="button"
              className={`lx-subitem${filters.product === p ? ' lx-subitem--active' : ''}`}
              onClick={() => onProduct(p)}
            >
              <span className="lx-subitem-main"><span className="lx-subitem-t">{p}</span></span>
              <span className={`lx-subitem-badge${filters.product === p ? ' lx-subitem-badge--accent' : ''}`}>
                {all.filter((x) => x.init.product_name === p).length}
              </span>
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
