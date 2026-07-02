'use client';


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
    <div >
      <div >
        <span >
          {total} record{total === 1 ? '' : 's'} across {tools} tool{tools === 1 ? '' : 's'}
        </span>
        {shown < total && <span >{shown} shown</span>}
      </div>
      <div >
        {groups.map((g) => {
          const n = g.records?.length || 0;
          return (
            <section key={g.integration} >
              <header >
                <span >{g.integration}</span>
                <span >{n < g.count ? `${n} of ${g.count}` : g.count}</span>
              </header>
              {(g.records || []).map((r) => {
                const i = rowIndex++;
                return (
                  <button
                    key={r.id}
                    type="button"
                    
                    
                    onClick={() => onOpenRecord?.(r)}
                    title={r.label}
                  >
                    {r.external_id && <span >{r.external_id}</span>}
                    <span >{r.label}</span>
                    {r.timestamp && <span >{fmtDate(r.timestamp)}</span>}
                    <></>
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
