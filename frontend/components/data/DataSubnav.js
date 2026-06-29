'use client';

import DataBrandLogo from './DataBrandLogo';
import StewardAvatar from './StewardAvatar';
import { buildFilterDefs, facetCountFor, pmTypeMeta, pmStatusMeta, sourceSlugByName } from './dataPmMeta';

function Icon({ id, size = 14 }) {
  return <svg className="ic" width={size} height={size} aria-hidden="true"><use href={`#${id}`} /></svg>;
}

function FilterVisual({ def, value, slugByName }) {
  // pass the SLUG so the source logo uses the reliable iconify brand mark (like the table does); without
  // it DataBrandLogo fell back to the Google favicon, which fails → the "G/J/N" letter placeholders.
  if (def.key === 'source') return <DataBrandLogo name={value} slug={slugByName?.[value]} size={16} />;
  if (def.key === 'steward') return <StewardAvatar name={value} size={20} />;
  if (def.key === 'type') {
    const m = pmTypeMeta(value);
    return <span className="data-subnav-dot" style={{ background: m[2] }} />;
  }
  if (def.key === 'status') {
    const m = pmStatusMeta(value);
    return <span className="data-subnav-dot" style={{ background: m[2] }} />;
  }
  return null;
}

export default function DataSubnav({
  sectionTab,
  onSectionTab,
  nodesCount,
  scrapesCount,
  pmFilters,
  onTogglePmFilter,
  onClearPmFilters,
  enrichedPool,
  searchQ,
  facets,
  integNameFn,
  scrapeTargets,
  scrapeTarget,
  onScrapeTarget,
}) {
  const activePmCount = Object.values(pmFilters).reduce((s, arr) => s + (arr?.length || 0), 0);
  const slugByName = sourceSlugByName(facets, integNameFn || ((s) => s));
  const sourceNames = Object.keys(slugByName);
  const filterDefs = buildFilterDefs(sourceNames, facets, integNameFn);

  return (
    <aside className="data-subnav">
      <div className="data-subnav-head">
        <span className="data-subnav-kicker">Knowledge</span>
        <span className="data-subnav-title">Data</span>
      </div>

      <div className="data-subnav-group-label">Section</div>
      <button
        type="button"
        className={`data-subitem${sectionTab === 'nodes' ? ' data-subitem--active' : ''}`}
        onClick={() => onSectionTab('nodes')}
      >
        <span className="data-subitem-icon"><Icon id="i-db" /></span>
        <span className="data-subitem-main"><span className="data-subitem-t">Nodes</span></span>
        <span className={`data-subitem-badge${sectionTab === 'nodes' ? ' data-subitem-badge--accent' : ''}`}>{nodesCount}</span>
      </button>
      <button
        type="button"
        className={`data-subitem${sectionTab === 'scrapes' ? ' data-subitem--active' : ''}`}
        onClick={() => onSectionTab('scrapes')}
      >
        <span className="data-subitem-icon"><Icon id="i-layers" /></span>
        <span className="data-subitem-main"><span className="data-subitem-t">Scrapes</span></span>
        <span className={`data-subitem-badge${sectionTab === 'scrapes' ? ' data-subitem-badge--accent' : ''}`}>{scrapesCount}</span>
      </button>

      {sectionTab === 'nodes' && (
        <>
          <div className="data-subnav-group-label data-subnav-group-label--filters">
            Filters{activePmCount > 0 ? ` · ${activePmCount} on` : ''}
            {activePmCount > 0 && (
              <button type="button" className="data-subnav-clear" onClick={onClearPmFilters}>Clear all</button>
            )}
          </div>
          {filterDefs.map((def) => {
            const sel = pmFilters[def.key] || [];
            const opts = def.opts
              .map((o) => ({ value: o[0], label: o[1], count: facetCountFor(enrichedPool, def, o[0], pmFilters, searchQ, facets, slugByName) }))
              .filter((o) => o.count > 0 || sel.includes(o.value));
            if (!opts.length) return null;
            return (
              <div key={def.key} className="data-subnav-filter-group">
                <div className="data-subnav-group-label data-subnav-group-label--sub">
                  {def.title}{sel.length ? ` · ${sel.length}` : ''}
                </div>
                {opts.map((o) => {
                  const on = sel.includes(o.value);
                  return (
                    <button
                      key={o.value}
                      type="button"
                      className={`data-subitem data-subitem--filter${on ? ' data-subitem--active' : ''}`}
                      onClick={() => onTogglePmFilter(def.key, o.value)}
                    >
                      <span className="data-subitem-visual">
                        <FilterVisual def={def} value={o.value} slugByName={slugByName} />
                      </span>
                      <span className="data-subitem-main"><span className="data-subitem-t">{o.label}</span></span>
                      {on && <span className="data-subitem-check"><Icon id="i-check" size={13} /></span>}
                      <span className={`data-subitem-badge${on ? ' data-subitem-badge--accent' : ''}`}>{o.count}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </>
      )}

      {sectionTab === 'scrapes' && scrapeTargets?.length > 0 && (
        <>
          <div className="data-subnav-group-label">Targets</div>
          <button
            type="button"
            className={`data-subitem${!scrapeTarget ? ' data-subitem--active' : ''}`}
            onClick={() => onScrapeTarget('')}
          >
            <span className="data-subitem-icon"><Icon id="i-grid" /></span>
            <span className="data-subitem-main"><span className="data-subitem-t">All targets</span></span>
            <span className={`data-subitem-badge${!scrapeTarget ? ' data-subitem-badge--accent' : ''}`}>{scrapesCount}</span>
          </button>
          {scrapeTargets.map((t) => (
            <button
              key={t.host}
              type="button"
              className={`data-subitem${scrapeTarget === t.host ? ' data-subitem--active' : ''}`}
              onClick={() => onScrapeTarget(t.host)}
            >
              <span className="data-subitem-visual"><DataBrandLogo name={t.host} size={16} /></span>
              <span className="data-subitem-main"><span className="data-subitem-t">{t.host}</span></span>
              <span className={`data-subitem-badge${scrapeTarget === t.host ? ' data-subitem-badge--accent' : ''}`}>{t.count}</span>
            </button>
          ))}
        </>
      )}
    </aside>
  );
}
