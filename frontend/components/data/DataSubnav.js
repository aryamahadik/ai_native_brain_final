'use client';
// Data subnav — re-skinned onto atmos-ui (SubnavShell/SubnavGroup/SubItem). Same
// data/logic (section tabs · derived filter defs · live facet counts · targets),
// atmos presentation. Active = --fill-2 fill + ink (NOT orange, NO left marker). The
// filter rows carry their own leading visual (brand logo · avatar · categorical dot)
// in the .subitem__icon slot, so they can't use the plain SubItem icon prop.
import DataBrandLogo from './DataBrandLogo';
import StewardAvatar from './StewardAvatar';
import { SubnavShell, SubnavGroup, SubItem, Icon } from '@/components/atmos-ui';
import { buildFilterDefs, facetCountFor, pmTypeMeta, pmStatusMeta, sourceSlugByName } from './dataPmMeta';

// Leading icon per filter GROUP — keeps the whole rail visually consistent so a group
// like "Confidence" reads with a glyph instead of a bare header. Groups that carry their
// own per-option identity (source logo · steward avatar · categorical dot) still get a
// header glyph too, so every group title leads with an icon.
const GROUP_ICON = {
  type: 'node',
  status: 'flag',
  source: 'plug',
  conf: 'target',
  conns: 'share',
  fresh: 'clock',
  domain: 'grid',
  steward: 'users',
  tags: 'star',
  lang: 'globe',
  flags: 'flag',
};

// Fallback per-OPTION icon for groups whose options don't carry a brand logo, avatar,
// or categorical dot — every option row leads with a consistent glyph.
const OPTION_ICON = {
  conf: 'target',
  conns: 'share',
  fresh: 'clock',
  domain: 'grid',
  tags: 'star',
  lang: 'globe',
  flags: 'flag',
};

function FilterVisual({ def, value, slugByName }) {
  // Every row leads with a BACKGROUND-LESS mark (no dots): the source brand logo (bare, no tile),
  // the steward avatar, or a monochrome glyph coloured by the type/status — the same backgroundless
  // icons the table uses. Non-typed groups lead with their group glyph, muted.
  if (def.key === 'source') return <DataBrandLogo name={value} slug={slugByName?.[value]} size={16} bare />;
  if (def.key === 'steward') return <StewardAvatar name={value} size={20} />;
  if (def.key === 'type') {
    const m = pmTypeMeta(value);
    return <Icon name={m[3] || 'node'} size={14} style={{ color: m[2], flex: 'none' }} />;
  }
  if (def.key === 'status') {
    const m = pmStatusMeta(value);
    return <Icon name={m[3] || 'flag'} size={14} style={{ color: m[2], flex: 'none' }} />;
  }
  return <Icon name={OPTION_ICON[def.key] || GROUP_ICON[def.key] || 'filter'} size={14} style={{ color: 'var(--text-3)', flex: 'none' }} />;
}

/* one multi-select filter row — leading identity visual · label · check when on · live count */
function FilterRow({ def, value, label, count, on, slugByName, onToggle }) {
  return (
    <div
      className={`subitem ${on ? 'subitem--active' : ''}`}
      style={{ cursor: 'pointer' }}
      onClick={() => onToggle(def.key, value)}
    >
      <span style={{ width: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none', marginRight: 8 }}>
        <FilterVisual def={def} value={value} slugByName={slugByName} />
      </span>
      <span className="subitem__main"><span className="subitem__t">{label}</span></span>
      {on && <span className="subitem__icon" style={{ color: 'var(--accent)' }}><Icon name="check" size={13} /></span>}
      <span className={`subitem__badge ${on ? 'subitem__badge--accent' : ''}`}>{count}</span>
    </div>
  );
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
    <SubnavShell sub="KNOWLEDGE" title="Data">
      <SubnavGroup>
        <span className="row gap1" style={{ alignItems: 'center' }}>
          <Icon name="grid" size={13} style={{ color: 'var(--text-3)', flex: 'none' }} />
          <span>Section</span>
        </span>
      </SubnavGroup>
      <SubItem
        icon="db"
        label="Nodes"
        badge={nodesCount}
        badgeAccent={sectionTab === 'nodes'}
        active={sectionTab === 'nodes'}
        onClick={() => onSectionTab('nodes')}
      />
      <SubItem
        icon="share"
        label="Validation graph"
        active={sectionTab === 'graph'}
        onClick={() => onSectionTab('graph')}
      />
      <SubItem
        icon="layers"
        label="Scrapes"
        badge={scrapesCount}
        badgeAccent={sectionTab === 'scrapes'}
        active={sectionTab === 'scrapes'}
        onClick={() => onSectionTab('scrapes')}
      />

      {(sectionTab === 'nodes' || sectionTab === 'graph') && (
        <>
          <div className="subnav__group row between" style={{ alignItems: 'center' }}>
            <span className="row gap1" style={{ alignItems: 'center' }}>
              <Icon name="filter" size={13} style={{ color: 'var(--text-3)', flex: 'none' }} />
              <span>Filters{activePmCount > 0 ? ` · ${activePmCount} on` : ''}</span>
            </span>
            {activePmCount > 0 && (
              <button type="button" className="link" style={{ fontSize: 'var(--t-xs)', fontWeight: 600 }} onClick={onClearPmFilters}>Clear all</button>
            )}
          </div>
          {filterDefs.map((def) => {
            const sel = pmFilters[def.key] || [];
            const opts = def.opts
              .map((o) => ({ value: o[0], label: o[1], count: facetCountFor(enrichedPool, def, o[0], pmFilters, searchQ, facets, slugByName) }))
              .filter((o) => o.count > 0 || sel.includes(o.value));
            if (!opts.length) return null;
            return (
              <div key={def.key}>
                <SubnavGroup>
                  <span className="row gap1" style={{ alignItems: 'center' }}>
                    <Icon name={GROUP_ICON[def.key] || 'filter'} size={13} style={{ color: 'var(--text-3)', flex: 'none' }} />
                    <span>{def.title}{sel.length ? ` · ${sel.length}` : ''}</span>
                  </span>
                </SubnavGroup>
                {opts.map((o) => (
                  <FilterRow
                    key={o.value}
                    def={def}
                    value={o.value}
                    label={o.label}
                    count={o.count}
                    on={sel.includes(o.value)}
                    slugByName={slugByName}
                    onToggle={onTogglePmFilter}
                  />
                ))}
              </div>
            );
          })}
        </>
      )}

      {sectionTab === 'scrapes' && (
        <>
          <SubnavGroup>
            <span className="row gap1" style={{ alignItems: 'center' }}>
              <Icon name="globe" size={13} style={{ color: 'var(--text-3)', flex: 'none' }} />
              <span>Targets <span className="faint" style={{ fontWeight: 400 }}>· filter</span></span>
            </span>
          </SubnavGroup>
          <SubItem
            icon="grid"
            label="All targets"
            badge={scrapesCount}
            badgeAccent={!scrapeTarget}
            active={!scrapeTarget}
            onClick={() => onScrapeTarget('')}
          />
          {(scrapeTargets || []).map((t) => {
            const on = scrapeTarget === t.host;
            return (
              <div
                key={t.host}
                className={`subitem ${on ? 'subitem--active' : ''}`}
                style={{ cursor: 'pointer' }}
                onClick={() => onScrapeTarget(t.host)}
              >
                <span style={{ width: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none', marginRight: 8 }}>
                  <DataBrandLogo name={t.host} size={16} bare />
                </span>
                <span className="subitem__main"><span className="subitem__t">{t.host}</span></span>
                <span className={`subitem__badge ${on ? 'subitem__badge--accent' : ''}`}>{t.count}</span>
              </div>
            );
          })}
        </>
      )}
    </SubnavShell>
  );
}
