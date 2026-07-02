'use client';
// Reports subnav — re-skinned onto atmos-ui (SubnavShell/SubItem). Same data/logic
// (REPORT_TOPICS filter), atmos presentation. Active = --fill-2 fill + ink (NOT orange).
import { REPORTS, REPORT_TOPICS } from '@/lib/reportsData';
import { SubnavShell, SubnavGroup, SubItem, IconButton } from '@/components/atmos-ui';

// map the sprite ids in REPORT_TOPICS to atmos Icon names
const ICON_MAP = { 'i-chart': 'chart', 'i-bolt': 'bolt', 'i-rocket': 'rocket', 'i-sliders': 'settings' };

export default function ReportsSubnav({ filter, onFilter, onNew }) {
  return (
    <SubnavShell
      sub="SYNTHESIS"
      title="Reports"
      actions={<IconButton variant="ghost" size="sm" icon="plus" title="New report" onClick={onNew} />}
    >
      <SubnavGroup>Topics</SubnavGroup>
      {REPORT_TOPICS.map((t) => {
        const count = t.id === 'all' ? REPORTS.length : REPORTS.filter((r) => r.cat === t.id).length;
        return (
          <SubItem
            key={t.id}
            icon={ICON_MAP[t.icon] || 'chart'}
            label={t.label}
            badge={count}
            badgeAccent={filter === t.id}
            active={filter === t.id}
            onClick={() => onFilter(t.id)}
            style={{ cursor: 'pointer' }}
          />
        );
      })}
    </SubnavShell>
  );
}
