'use client';

import { Icon } from '@/components/atmos-ui';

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
    <div className="ro ro-recall" style={{ marginTop: 10 }}>
      <div className="ro__h">
        <span>
          {total} record{total === 1 ? '' : 's'} across {tools} tool{tools === 1 ? '' : 's'}
        </span>
        {shown < total && <span className="tstep__tool" style={{ marginLeft: 'auto' }}>{shown} shown</span>}
      </div>
      <div>
        {groups.map((g) => {
          const n = g.records?.length || 0;
          return (
            <section key={g.integration}>
              <header className="ro-msg" style={{ background: 'var(--fill)' }}>
                <span className="ro-msg__who">{g.integration}</span>
                <span className="ro-msg__meta">{n < g.count ? `${n} of ${g.count}` : g.count}</span>
              </header>
              {(g.records || []).map((r) => {
                const i = rowIndex++;
                return (
                  <button
                    key={r.id}
                    type="button"
                    className="ro-msg"
                    style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, borderTop: '1px solid var(--hairline)', cursor: 'pointer' }}
                    onClick={() => onOpenRecord?.(r)}
                    title={r.label}
                  >
                    {r.external_id && <span className="tcode" style={{ flex: 'none' }}>{r.external_id}</span>}
                    <span className="ro-msg__t">{r.label}</span>
                    {r.timestamp && <span className="ro-msg__meta">{fmtDate(r.timestamp)}</span>}
                    <Icon name="arrowR" size={12} style={{ color: 'var(--text-3)', flex: 'none' }} />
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
