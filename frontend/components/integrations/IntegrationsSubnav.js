'use client';
// Integrations subnav — the contextual rail (ported from atmos-react's
// integrations/Subnav.tsx). Two faces, same as the reference:
//   • catalog open      → category filter list (All / Connected / each category)
//   • connection open   → the per-connection tab nav (Overview · Field mapping · …)
// Built on the shared atmos-ui SubnavShell/SubnavGroup/SubItem — real `.subnav`/
// `.subitem` classes, no invented markup. Embedded inline as a flex sibling of the
// page content (the same pattern ReportsSubnav/LaunchesSubnav/DataSubnav use),
// not portaled into a shell slot.
import { SubnavShell, SubnavGroup, SubItem } from '@/components/atmos-ui';

const TAB_ICON = {
  Overview: 'home', Events: 'activity', 'Field mapping': 'link', Products: 'layers',
  Webhooks: 'bolt', Logs: 'file', Permissions: 'eye', Settings: 'settings',
};

export default function IntegrationsSubnav({
  mode,            // 'catalog' | 'detail'
  cats,            // catalog: [{ value, label, count }]
  cat,             // catalog: active category value
  onCat,           // catalog: (value) => void
  detailName,      // detail: connection display name
  detailTabs,      // detail: [tab labels]
  tab,             // detail: active tab
  onTab,           // detail: (tab) => void
  onBack,          // detail: () => void — back to catalog
}) {
  if (mode === 'detail') {
    return (
      <SubnavShell sub="SETUP" title={detailName}>
        <SubItem icon="chevLeft" label="All integrations" className="subitem--back" onClick={onBack} />
        <SubnavGroup>Connection</SubnavGroup>
        {(detailTabs || []).map((t) => (
          <SubItem key={t} icon={TAB_ICON[t] || 'file'} label={t} active={tab === t} onClick={() => onTab(t)} />
        ))}
      </SubnavShell>
    );
  }

  return (
    <SubnavShell sub="SETUP" title="Integrations">
      <SubnavGroup>Categories</SubnavGroup>
      {(cats || []).map((c) => (
        <SubItem
          key={c.value}
          icon={c.icon || 'layers'}
          label={c.label}
          badge={c.count}
          badgeAccent={cat === c.value}
          active={cat === c.value}
          onClick={() => onCat(c.value)}
        />
      ))}
    </SubnavShell>
  );
}
