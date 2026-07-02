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

function FilterVisual({ def, value, slugByName }) {
  // pass the SLUG so the source logo uses the reliable iconify brand mark (like the table does)
  if (def.key === 'source') return <DataBrandLogo name={value} slug={slugByName?.[value]} size={16} />;
  if (def.key === 'steward') return <StewardAvatar name={value} size={20} />;
  if (def.key === 'type') {
    const m = pmTypeMeta(value);
    return <span   />;
  }
  if (def.key === 'status') {
    const m = pmStatusMeta(value);
    return <span   />;
  }
  return null;
}

/* one multi-select filter row — leading identity visual · label · check when on · live count */
function FilterRow({ def, value, label, count, on, slugByName, onToggle }) {
  return (
    <div
      
      onClick={() => onToggle(def.key, value)}
    >
      <span  >
        <FilterVisual def={def} value={value} slugByName={slugByName} />
      </span>
      <span ><span >{label}</span></span>
      {on && <span ><Icon name="check" size={13} /></span>}
      <span >{count}</span>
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
      <SubnavGroup>Section</SubnavGroup>
      <SubItem
        icon="db"
        label="Nodes"
        badge={nodesCount}
        badgeAccent={sectionTab === 'nodes'}
        active={sectionTab === 'nodes'}
        onClick={() => onSectionTab('nodes')}
      />
      <SubItem
        icon="layers"
        label="Scrapes"
        badge={scrapesCount}
        badgeAccent={sectionTab === 'scrapes'}
        active={sectionTab === 'scrapes'}
        onClick={() => onSectionTab('scrapes')}
      />

      {sectionTab === 'nodes' && (
        <>
          <div  >
            <span>Filters{activePmCount > 0 ? ` · ${activePmCount} on` : ''}</span>
            {activePmCount > 0 && (
              <button type="button"   onClick={onClearPmFilters}>Clear all</button>
            )}
          </div>
          {filterDefs.map((def) => {
            const sel = pmFilters[def.key] || [];
            const opts = def.opts
              .map((o) => ({ value: o[0], label: o[1], count: facetCountFor(enrichedPool, def, o[0], pmFilters, searchQ, facets, slugByName) }))
              .filter((o) => o.count > 0 || sel.includes(o.value));
            if (!opts.length) return null;
            return (
              <div key={def.key} >
                <SubnavGroup>{def.title}{sel.length ? ` · ${sel.length}` : ''}</SubnavGroup>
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

      {sectionTab === 'scrapes' && scrapeTargets?.length > 0 && (
        <>
          <SubnavGroup>Targets</SubnavGroup>
          <SubItem
            icon="grid"
            label="All targets"
            badge={scrapesCount}
            badgeAccent={!scrapeTarget}
            active={!scrapeTarget}
            onClick={() => onScrapeTarget('')}
          />
          {scrapeTargets.map((t) => {
            const on = scrapeTarget === t.host;
            return (
              <div
                key={t.host}
                
                onClick={() => onScrapeTarget(t.host)}
              >
                <span  >
                  <DataBrandLogo name={t.host} size={16} />
                </span>
                <span ><span >{t.host}</span></span>
                <span >{t.count}</span>
              </div>
            );
          })}
        </>
      )}
    </SubnavShell>
  );
}
