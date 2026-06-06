'use client';

import './LookupResults.css';

function fmtDate(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
}

/** Grouped, clickable record list for a 'lookup'-route result (the data-lookup route).
 * Renders result.groups; clicking a row opens the existing citation/node detail panel. */
export default function LookupResults({ result, onOpenRecord }) {
  const groups = result?.groups || [];
  const total = result?.total || 0;
  if (!groups.length) return null;
  const tools = groups.length;
  const shown = groups.reduce((n, g) => n + (g.records?.length || 0), 0);
  let rowIndex = 0;
  return (
    <div className="lookup-results">
      <div className="lr-head">
        <span className="lr-head-label">
          {total} record{total === 1 ? '' : 's'} across {tools} tool{tools === 1 ? '' : 's'}
        </span>
        {shown < total && <span className="lr-head-shown">{shown} shown</span>}
      </div>
      <div className="lr-body">
        {groups.map((g) => {
          const n = g.records?.length || 0;
          return (
            <section key={g.integration} className="lr-group">
              <header className="lr-group-head">
                <span className="lr-int">{g.integration}</span>
                <span className="lr-count">{n < g.count ? `${n} of ${g.count}` : g.count}</span>
              </header>
              {(g.records || []).map((r) => {
                const i = rowIndex++;
                return (
                  <button
                    key={r.id}
                    type="button"
                    className="lr-row"
                    style={{ '--lr-i': Math.min(i, 18) }}
                    onClick={() => onOpenRecord?.(r)}
                    title={r.label}
                  >
                    {r.external_id && <span className="lr-ext">{r.external_id}</span>}
                    <span className="lr-label">{r.label}</span>
                    {r.timestamp && <span className="lr-date">{fmtDate(r.timestamp)}</span>}
                    <svg className="ic lr-chev" aria-hidden="true"><use href="#i-chev-right" /></svg>
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}
