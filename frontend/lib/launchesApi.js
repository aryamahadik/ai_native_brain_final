// Launches API client — DELIVERY → Launches. One workspace-scoped call aggregates every
// initiative's Measure North-Star metric into post-ship outcome graphs (tracked) + derivable
// candidates. The outcome-graph math is grounded server-side (initiatives/launches.py).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

// Returns { ok, metrics:[...], candidates:[...], counts:{all,improving,regressing,awaiting,candidates},
//   by_owner:[{key,name,avatar,count}], by_impact:[{key,label,count}], by_product:[{name,count}],
//   initiative_count }. Each metric/candidate carries { initiative_id, human_id, initiative_name,
//   product_name, impact, owner:{id,name,avatar,initials}, label, metric_type, direction, definition,
//   formula, window_label, suitability, derivation_reasoning, tracked, status, series:[num],
//   points:[{label,value,display,at}], baseline, current, delta, delta_pct, good, reading_count,
//   shipped_at, can_lock, can_read }.
export async function getLaunches() {
  let res;
  try {
    res = await fetch(`${API_BASE}/api/launches`, { credentials: 'include' });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    throw new Error((data && (data.error || data.detail)) || `Request failed (${res.status})`);
  }
  return data || { metrics: [], candidates: [], counts: {}, by_owner: [], by_impact: [], by_product: [], initiative_count: 0 };
}

export default { getLaunches };
