'use client';

import { REPORTS, REPORT_TOPICS } from '@/lib/reportsData';

function Icon({ id, size = 14 }) {
  return <svg className="rp-ic" width={size} height={size} aria-hidden="true"><use href={`#${id}`} /></svg>;
}

export default function ReportsSubnav({ filter, onFilter, onNew }) {
  return (
    <aside className="rp-subnav">
      <div className="rp-subnav-head">
        <span className="rp-subnav-kicker">Synthesis</span>
        <span className="rp-subnav-title">Reports</span>
        <button type="button" className="rp-subnav-new" title="New report" onClick={onNew}>
          <Icon id="i-plus" size={15} />
        </button>
      </div>

      <div className="rp-subnav-group">Topics</div>
      {REPORT_TOPICS.map((t) => {
        const count = t.id === 'all' ? REPORTS.length : REPORTS.filter((r) => r.cat === t.id).length;
        return (
          <button
            key={t.id}
            type="button"
            className={`rp-subitem${filter === t.id ? ' rp-subitem--active' : ''}`}
            onClick={() => onFilter(t.id)}
          >
            <span className="rp-subitem-icon"><Icon id={t.icon} /></span>
            <span className="rp-subitem-main"><span className="rp-subitem-t">{t.label}</span></span>
            <span className={`rp-subitem-badge${filter === t.id ? ' rp-subitem-badge--accent' : ''}`}>{count}</span>
          </button>
        );
      })}
    </aside>
  );
}
