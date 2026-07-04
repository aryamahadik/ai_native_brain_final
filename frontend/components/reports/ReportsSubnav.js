'use client';
// Reports subnav (optional rail) — category topics. Counts come from a passed `reports`
// list (live) rather than the old mock. Active = accent fill.
import { REPORT_TOPICS } from '@/lib/reportsData';
import { SubnavShell, SubnavGroup, SubItem } from '@/components/atmos-ui';

const ICON_MAP = { 'i-chart': 'chart', 'i-bolt': 'bolt', 'i-rocket': 'rocket', 'i-sliders': 'settings' };

export default function ReportsSubnav({ filter, onFilter, reports = [] }) {
  return (
    <SubnavShell sub="SYNTHESIS" title="Reports">
      <SubnavGroup>Topics</SubnavGroup>
      {REPORT_TOPICS.map((t) => {
        const count = t.id === 'all' ? reports.length : reports.filter((r) => (r.category || r.cat) === t.id).length;
        return (
          <SubItem
            key={t.id}
            icon={ICON_MAP[t.icon] || 'chart'}
            label={t.label}
            badge={count}
            badgeAccent={filter === t.id}
            active={filter === t.id}
            onClick={() => onFilter(t.id)}
          />
        );
      })}
    </SubnavShell>
  );
}
