// Initiatives API client — per-workspace, created from a completed investigation (workspace-scoped
// via the session cookie). An initiative = { id, product_id, product_name, name, type, category,
//   impact, stage, signals, confidence, confidence_pct, tc:{i,e,c}, owner:{id,name,email,initials},
//   assignee:{id,name,email,initials} (the person it's handed to; {} = unassigned),
//   archived, source, snapshot, created_at, updated_at }.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body = null } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.error || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ── THE INITIATIVE LIST IS CACHED IN A DOZEN COMPONENTS AND NOTHING TOLD THEM IT CHANGED ──
 *
 * Every tagging surface (live chat, calendar, pages, products) fetches the list into its own
 * component state and keeps it. Live chat and calendar fetch it ONCE on mount with `[]` deps —
 * and `LiveChatPage` is deliberately kept ALIVE across section switches, so its picker went on
 * offering an initiative the user had already deleted, forever, until a full remount. That is
 * exactly why switching chat threads "fixed" it: the remount refetched.
 *
 * The backend was never wrong — /api/initiatives returns only live rows. So the fix is a single
 * invalidation signal that every consumer honours, rather than N components each inventing a
 * refresh policy. Deliberately a DOM event, matching `lib/presence.js`: it reaches components
 * that are mounted-but-hidden, which is the whole point here (the user deletes in the Initiatives
 * section while the live-chat picker sits mounted behind it).
 */
export const INITIATIVES_CHANGED = 'atmos-initiatives-changed';

export function notifyInitiativesChanged(reason = '') {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(INITIATIVES_CHANGED, { detail: { reason } }));
  } catch { /* never let a notification break the action that succeeded */ }
}

/** Subscribe to create/delete/archive. Returns an unsubscribe fn — call it in the effect cleanup. */
export function onInitiativesChanged(fn) {
  if (typeof window === 'undefined' || typeof fn !== 'function') return () => {};
  const h = (e) => { try { fn(e?.detail || {}); } catch { /* a bad listener must not break others */ } };
  window.addEventListener(INITIATIVES_CHANGED, h);
  return () => window.removeEventListener(INITIATIVES_CHANGED, h);
}

// Returns { items:[...], counts:{ total, stale, archived } }. Pass productId to scope to one product.
export async function listInitiatives(productId = null) {
  const qs = productId ? `?product_id=${encodeURIComponent(productId)}` : '';
  const data = await call(`/api/initiatives${qs}`);
  return { items: (data && data.items) || [], counts: (data && data.counts) || { total: 0, stale: 0, archived: 0 } };
}

// The FULL initiative incl. the heavy Identify fields (problem_statement / clusters / signals_list /
// source_mix / signals_total) — used by the detail page.
export async function getInitiative(id) {
  const data = await call(`/api/initiatives/${encodeURIComponent(id)}`);
  if (!data?.ok || !data.initiative) throw new Error(data?.error || 'Could not load the initiative');
  return data.initiative;
}

// A SCALE-SAFE summary of an initiative for mapping into a Page: ONLY aggregated counts-by-category +
// short text (by_integration / events-by-outcome / clusters / tc / confidence) — never raw signal rows.
// Returns the summary object (throws on failure / missing).
export async function getInitiativeSummary(id) {
  const data = await call(`/api/initiatives/${encodeURIComponent(id)}/summary`);
  if (!data?.ok || !data.summary) throw new Error(data?.error || 'Could not load the initiative summary');
  return data.summary;
}

// A page of a cluster's real signals (full detail + source_url). Returns the DataPage-style envelope:
// { rows:[{id,integration,stream,route,external_id,label,fields:[{k,v}],facts:[{predicate,value}],source_url}],
//   total, page, page_size, total_pages, has_more, ids_capped, cluster_title }.
export async function getClusterRecords(iid, idx, { page = 1, size = 50 } = {}) {
  const qs = `?page=${page}&size=${size}`;
  return call(`/api/initiatives/${encodeURIComponent(iid)}/cluster/${idx}/records${qs}`);
}

// OWNER-ONLY: delete one signal's data from the initiative. `sid` = a chat/transcript file id ('if_…',
// deletes the evidence file) or an investigation KG signal id (pruned from the lists + graph). Returns the
// fresh initiative (so the table + graph refresh). Throws on a non-owner / failure.
export async function deleteInitiativeSignal(iid, sid) {
  const d = await call(`/api/initiatives/${encodeURIComponent(iid)}/signals/${encodeURIComponent(sid)}`, { method: 'DELETE' });
  if (!d?.ok || !d.initiative) throw new Error(d?.error || 'Could not delete the signal');
  return d.initiative;
}

// Validate → Hypotheses: the investigation's OWN hypotheses, lightly AI-touched, each with a grounded
// confidence + band/status + anchor state. Built+cached on first view. Returns { ok, hypotheses:[...],
// intro:{overall,threshold,count,anchored}, note }.
export async function getHypotheses(iid) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/hypotheses`);
}

// Pin/unpin a hypothesis as a leading explanation (persists). Returns the same envelope as getHypotheses.
export async function anchorHypothesis(iid, hid, anchored) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/hypotheses/${encodeURIComponent(hid)}/anchor`,
    { method: 'POST', body: { anchored } });
}

// Delete a SIGNAL-BORN (AI-suggested) hypothesis — the investigation's own hypotheses can't be removed.
// Returns the fresh hypotheses envelope.
export async function removeHypothesis(iid, hid) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/hypotheses/${encodeURIComponent(hid)}`, { method: 'DELETE' });
}

// Validate → Evidence: chat/transcript signals mapped to this initiative by GLM. Returns { ok,
// correlated:{...cluster}, uncorrelated:{...cluster}, intro:{total,correlated,uncorrelated,marked,avg_score},
// note }. Each signal carries { id, source, label, summary, time, relation_score, why, hypothesis_impact,
// fits_hypothesis, correlated, correlation_done, marked, marked_by, by }.
export async function getEvidence(iid) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/evidence`);
}

// Mark/unmark an uncorrelated signal AS evidence — the FIRST mark routes it into the hypotheses (PM = ground
// truth) and stamps the open wire the Decide stage reads later. Returns the fresh evidence envelope.
export async function markEvidence(iid, fid, marked = true) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/evidence/${encodeURIComponent(fid)}/mark`,
    { method: 'POST', body: { marked } });
}

// Decide → Solutions: the default solutions (generated at create) + signal-attached/seeded ones. Returns
// { ok, solutions:[{id,statement,detail,origin,is_current,support,attachment_count,attachments:[{signal_id,
// relation,worth,how,count,source,label}],...}], intro:{count,current_id,has_current,total_support,
// from_signals,attached}, note }. Built+cached on first view (no LLM re-run after).
export async function getSolutions(iid) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/solutions`);
}

// A single solution card (for the click-to-detail view). Returns { ok, solution }.
export async function getSolutionDetail(iid, sid) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/solutions/${encodeURIComponent(sid)}`);
}

// PM picks the starting / current solution (select=false clears it). Returns the fresh solutions envelope.
export async function selectSolution(iid, sid, select = true) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/solutions/${encodeURIComponent(sid)}/select`,
    { method: 'POST', body: { select } });
}

// MULTI-SELECT: pick the SET of solutions to carry into Act (each becomes its own task group).
// The first id is the primary/current. Returns the fresh solutions envelope.
export async function selectSolutionSet(iid, ids) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/solutions/select-set`,
    { method: 'POST', body: { ids } });
}

// Mark a NO-CORRELATION solution-cluster as evidence (or undo) → carries the whole cluster to Decide. Marks
// every member signal. Returns the fresh evidence envelope (with solution_clusters).
export async function markSolutionCluster(iid, memberSignalIds, marked = true) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/solution-cluster/mark`,
    { method: 'POST', body: { member_signal_ids: memberSignalIds, marked } });
}

// PROCEED TO DECIDE: commit the accumulated solution-clusters into the Decide stage (force=true to proceed when
// confidence is below the threshold; proceed=false reverts to accumulating). Returns the fresh solutions envelope
// — OR { ok:false, error:'low_confidence', confidence, threshold } when force is needed.

// Remove a carried (signal-born) solution-cluster from the Decide list (won't be re-carried). Returns the fresh
// solutions envelope. Default-generated solutions can't be removed.
export async function removeSolution(iid, sid) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/solutions/${encodeURIComponent(sid)}`, { method: 'DELETE' });
}

// Delete ONE attached signal from a solution (won't be re-attached by the carry). Returns the fresh envelope.
export async function removeSolutionSignal(iid, sid, fid) {
  return call(`/api/initiatives/${encodeURIComponent(iid)}/solutions/${encodeURIComponent(sid)}/signals/${encodeURIComponent(fid)}`, { method: 'DELETE' });
}

// Drag-and-drop in Decide: MOVE an attached signal/cluster to solution `sid` (the drop target). Returns the
// fresh solutions envelope.

// ── Initiative FILES (attached → stored as Notion-like pages; may UPDATE the initiative) ──
// List returns lean file cards: { ok, files:[{id,name,ext,mime,engine,size_bytes,chars,block_count,
//   excerpt,freshness:{relevant,fresh,reason,summary},applied:{updated,changes,summary},created_at}] }.
export async function getInitiativeFiles(iid) {
  const d = await call(`/api/initiatives/${encodeURIComponent(iid)}/files`);
  return (d && d.files) || [];
}

// The full file incl. its `blocks` (the Notion page).
export async function getInitiativeFile(iid, fid) {
  const d = await call(`/api/initiatives/${encodeURIComponent(iid)}/files/${encodeURIComponent(fid)}`);
  if (!d?.ok || !d.file) throw new Error(d?.error || 'Could not load the file');
  return d.file;
}

// Upload a file (multipart). Returns { ok, file, applied:{updated,changes,summary,confidence_reason},
// initiative } — `initiative` is the (possibly updated) initiative. Long-running (extract + LLM).
export async function uploadInitiativeFile(iid, file, signal) {
  const fd = new FormData();
  fd.append('file', file, file.name);
  let res;
  try {
    res = await fetch(`${API_BASE}/api/initiatives/${encodeURIComponent(iid)}/files`,
      { method: 'POST', credentials: 'include', body: fd, signal });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok || !data?.ok) throw new Error((data && (data.error || data.detail)) || `Upload failed (${res.status})`);
  return data;
}

/**
 * @param {{ name: string, files: File[], product_id?: string|null, type?: string, impact?: string }} args
 * Create an initiative FROM ATTACHED DOCUMENTS: the AI reads only these files and fills the
 * initiative (problem statement, hypotheses, solutions, confidence) in the background.
 *
 * Multipart, so it cannot go through the shared JSON `call()` helper — and it deliberately does NOT
 * go through `createInitiative` either: that endpoint is JSON-only and its branches are what every
 * existing create flows through. One request carries the name AND every file, so the caller awaits a
 * single promise (both `NewInitiativeModal` call sites close the modal the moment `onCreated` fires,
 * so a per-file upload loop after that point would be running inside an unmounted component).
 *
 * Returns { initiative, documents, skipped } — the row already exists with `build_status:'running'`,
 * so open it and the existing build banner + poll show progress. `skipped` lists any file that could
 * not be read, with the reason.
 */
export async function createInitiativeFromFiles({ name, files, product_id = null, type = 'problem', impact = 'medium' }) {
  const fd = new FormData();
  fd.append('name', name);
  fd.append('product_id', product_id || '');
  fd.append('type', type || 'problem');
  fd.append('impact', impact || 'medium');
  for (const f of files || []) fd.append('files', f, f.name);
  let res;
  try {
    res = await fetch(`${API_BASE}/api/initiatives/from-files`,
      { method: 'POST', credentials: 'include', body: fd });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok || !data?.ok || !data.initiative) {
    throw new Error((data && (data.error || data.detail)) || `Could not create the initiative (${res.status})`);
  }
  notifyInitiativesChanged('created');
  return { initiative: data.initiative, documents: data.documents || 0, skipped: data.skipped || [] };
}

export async function deleteInitiativeFile(iid, fid) {
  const d = await call(`/api/initiatives/${encodeURIComponent(iid)}/files/${encodeURIComponent(fid)}`, { method: 'DELETE' });
  if (!d?.ok) throw new Error(d?.error || 'Could not delete the file');
  return true;
}

/**
 * @param {{ result: object, product_id?: string|null, thread_id?: string|null, message_id?: string|null }} args
 * Returns FAST — the initiative row is persisted immediately (name/source/stage) and the heavy
 * derivation (title/problem-statement/clusters/graph/solutions/report) runs in the BACKGROUND.
 * The returned initiative carries `build_status` ('pending'|'running'|'ready'|'failed'|'cancelled')
 * + a short `build_step` label (+ `build_error` once failed) — poll with getInitiative(id) (or
 * getInitiativeBuildStatus if the caller only needs the lean status) until it reaches a terminal
 * state. A manual initiative (no thread/investigation substrate) is born already `ready`.
 */
export async function createInitiative({ result, product_id = null, thread_id = null, message_id = null }) {
  const data = await call('/api/initiatives', { method: 'POST', body: { result, product_id, thread_id, message_id } });
  if (data?.ok) notifyInitiativesChanged('created');   // pickers pick up a brand-new initiative at once
  if (data?.error === 'exists') {   // ONE initiative per investigation — already created for this thread
    const err = new Error('exists');
    err.code = 'exists';
    err.existing = data.existing || null;
    throw err;
  }
  if (!data?.ok || !data.initiative) throw new Error(data?.error || 'Could not create the initiative');
  return data.initiative;
}

/**
 * @param {{ result: object, groups: Array<object>, product_id?: string|null, thread_id?: string|null, message_id?: string|null }} args
 * Divide ONE investigation into N initiatives. `groups` = one entry per initiative to create:
 * [{ label?, hyp_ids:[...] }]. "3 separate" = 3 single-hyp groups; "merge 1&2" = one group with two
 * hyp_ids. Each initiative gets ITS hypotheses' own evidence + hypotheses + solutions. Re-splitting a
 * thread replaces its existing initiative(s). Returns the array of created initiatives.
 */
export async function splitInitiative({ result, groups, product_id = null, thread_id = null, message_id = null }) {
  const data = await call('/api/initiatives/split', {
    method: 'POST', body: { result, groups, product_id, thread_id, message_id },
  });
  if (!data?.ok || !Array.isArray(data.initiatives) || !data.initiatives.length) {
    throw new Error(data?.error || 'Could not create the initiatives');
  }
  return data.initiatives;
}

// Lean poll of an in-flight background build (name/status/step/error only — cheap to hit every few
// seconds). Falls back to the full getInitiative() shape's fields, so callers can use either
// interchangeably; kept separate in case the backend exposes a dedicated lightweight route.
export async function getInitiativeBuildStatus(id) {
  try {
    const data = await call(`/api/initiatives/${encodeURIComponent(id)}/build`);
    if (data && (data.build_status || data.initiative)) {
      return data.initiative || data;
    }
  } catch (e) {
    if (e.status !== 404) throw e;   // no dedicated route — fall through to the full record
  }
  return getInitiative(id);
}

// Cancel an in-flight background build (second click on "Generate initiative"). Leaves the
// initiative row in a consistent `cancelled` state server-side — never presented as complete.
export async function cancelInitiativeBuild(id) {
  const data = await call(`/api/initiatives/${encodeURIComponent(id)}/build/cancel`, { method: 'POST' });
  if (!data?.ok) throw new Error(data?.error || 'Could not cancel the build');
  return data.initiative || null;
}

export async function updateInitiative(id, patch) {
  const data = await call(`/api/initiatives/${encodeURIComponent(id)}`, { method: 'POST', body: patch });
  if (!data?.ok || !data.initiative) throw new Error(data?.error || 'Could not update the initiative');
  return data.initiative;
}

export async function deleteInitiative(id) {
  const data = await call(`/api/initiatives/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!data?.ok) throw new Error(data?.error || 'Could not delete the initiative');
  notifyInitiativesChanged('deleted');   // every cached tag-picker drops it immediately
  return true;
}

// ── Measure: lock the investigation-derived North-Star metric + track its growth ──
// Lock the candidate `tracking_metric` (value computed at investigation time = baseline).
export async function lockMeasure(iid) {
  const data = await call(`/api/initiatives/${encodeURIComponent(iid)}/measure/lock`, { method: 'POST' });
  if (!data?.ok) throw new Error(data?.error || 'Could not lock the metric');
  return data.initiative;
}
export async function unlockMeasure(iid) {
  const data = await call(`/api/initiatives/${encodeURIComponent(iid)}/measure/unlock`, { method: 'POST' });
  if (!data?.ok) throw new Error(data?.error || 'Could not unlock the metric');
  return data.initiative;
}
export async function setMeasureStatus(iid, status) {
  const data = await call(`/api/initiatives/${encodeURIComponent(iid)}/measure/status`, { method: 'POST', body: { status } });
  if (!data?.ok) throw new Error(data?.error || 'Could not update the status');
  return data.initiative;
}
// How often the locked metrics are re-read automatically. 'manual' is a real choice — some metrics
// only mean anything after a deploy, and polling those on a timer is noise dressed as data.
// Must stay in sync with initiatives/store.py MEASURE_INTERVALS (the server rejects anything else,
// so an option added only here would silently do nothing). A cadence FASTER than a reading takes
// (~20s measured) is honoured as "as often as a reading actually completes" — the daemon skips an
// initiative that is still reading rather than stacking, so the series can never double-append.
export const MEASURE_INTERVALS = [
  { id: '10s', label: 'Every 10 seconds' },
  { id: '30s', label: 'Every 30 seconds' },
  { id: '1m', label: 'Every minute' },
  { id: '5m', label: 'Every 5 minutes' },
  { id: '10m', label: 'Every 10 minutes' },
  { id: '30m', label: 'Every 30 minutes' },
  { id: '1h', label: 'Hourly' },
  { id: 'manual', label: 'Manual only' },
];
// A custom cadence rides the same endpoint as `custom:<seconds>`; the server clamps it.
export function customInterval(seconds) {
  const n = Math.max(1, Math.floor(Number(seconds) || 0));
  return `custom:${n}`;
}
export async function setMeasureInterval(iid, interval) {
  const data = await call(`/api/initiatives/${encodeURIComponent(iid)}/measure/interval`, { method: 'POST', body: { interval } });
  if (!data?.ok) throw new Error(data?.error || 'Could not set the reading cadence');
  return data;   // { ok, interval, next_due_at, initiative }
}
// Append a reading (recompute the recipe over a window). current=true → measure [now − span, now].
// metric = a slot_id ('main'|'support_0'|'support_1'|'external') to recompute one; null → ALL slots.
export async function takeMeasureReading(iid, { current = true, window = null, metric = null } = {}) {
  const data = await call(`/api/initiatives/${encodeURIComponent(iid)}/measure/reading`, { method: 'POST', body: { current, window, metric } });
  if (!data?.ok) throw new Error(data?.error || 'Could not take a reading');
  return data;   // { ok, initiative, reading, readings, errors }
}
// "Update the baseline" — pull fresh data + recompute EVERY tracked metric in one call.
export async function updateBaselines(iid, { window = null } = {}) {
  return takeMeasureReading(iid, { current: true, window, metric: null });
}

export default {
  listInitiatives, getInitiative, getInitiativeSummary, getClusterRecords, getHypotheses, anchorHypothesis,
  getEvidence, markEvidence, removeHypothesis,
  getSolutions, getSolutionDetail, selectSolution, markSolutionCluster, removeSolution, removeSolutionSignal,
  getInitiativeFiles, getInitiativeFile, uploadInitiativeFile, deleteInitiativeFile,
  createInitiative, createInitiativeFromFiles, getInitiativeBuildStatus, cancelInitiativeBuild,
  updateInitiative, deleteInitiative,
  lockMeasure, unlockMeasure, setMeasureStatus, takeMeasureReading, updateBaselines,
  setMeasureInterval, MEASURE_INTERVALS, customInterval,
};
