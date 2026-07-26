// Act API client — the execution phase of an initiative (Jira-like: tasks, sub-bugs, the self-computing
// Gantt, the auto-bug loop). Workspace-scoped via the session cookie. POST (never PATCH) for mutations.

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
    const err = new Error(detail); err.status = res.status; throw err;
  }
  return data;
}

// The whole cockpit in one call: { ok, initiative, meta, tasks, solution, rollup, flows, region_warning, started }
export async function getCockpit(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}`);
}

// Enter the Act phase: snapshots the chosen solution onto the meta + flips the initiative stage to 'act'.
export async function startAct(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}/start`, { method: 'POST' });
}

// Set initiative-level plan settings (priority/label/version/target_date/timebox) — cascades to every task.
export async function setActMeta(iid, patch) {
  return call(`/api/act/${encodeURIComponent(iid)}/meta`, { method: 'POST', body: patch });
}

// Ship: gated on all tasks Done + no open bugs → flips stage to 'measure'.
export async function launchAct(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}/launch`, { method: 'POST' });
}

// AI scaffold from the chosen solution: { ok, tasks:[{title,flow,rationale,dev_hours,dev_hours_meta}], note }.
export async function draftTasks(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}/draft-tasks`, { method: 'POST' });
}

// Whether a technical task can be created safely. The server enforces this again on create; the wizard
// calls it first so it can direct the user to Settings instead of creating a task that cannot be grounded.
export async function codebaseReadiness() {
  return call('/api/codebases/act');
}

export async function listTasks(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}/tasks`);
}

// Bulk-create tasks (the wizard finalize). rows = [{title,flow,dev_hours,...}]. Returns the fresh task list.
export async function createTasks(iid, rows) {
  return call(`/api/act/${encodeURIComponent(iid)}/tasks`, { method: 'POST', body: { tasks: rows } });
}

// Update a task. Persisted keys: title · overview · description · acceptance · tech · flow ·
// workflow_id · assignee · reporter · priority · labels · dev_hours · dev_hours_meta · cross_flags ·
// rationale · position · due · attachments. (`label`/`version` stay read-only cascade mirrors of the
// initiative; `priority` is writable and flags the task as overridden so the cascade stops re-stamping
// it; `blocked_by` and `status` have their own endpoints — setBlockedBy / transitionTask.)
// `workflow_id` (or a `flow` change) RE-BINDS the task's governing workflow and heals its status onto a
// state that workflow contains — the response carries `note` when a change was refused
// ('unknown_workflow' | 'subbug_is_tech'); every other field in the same patch still saves.
export async function updateTask(tid, patch) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}`, { method: 'POST', body: patch });
}

export async function deleteTask(tid) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}`, { method: 'DELETE' });
}

export async function setBlockedBy(tid, blocked_by) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/blocked-by`, { method: 'POST', body: { blocked_by } });
}

// Move a task along its flow. Returns { ok, task, events } — ok=false (events explain) on an illegal move.
export async function transitionTask(tid, to, force = false) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/transition`, { method: 'POST', body: { to, force } });
}

// Drive the Verifying gate: { ci?, sentry?, qa_result?, tester? }. Returns { ok, task, outcome }.
export async function verifyTask(tid, body) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/verify`, { method: 'POST', body });
}

// Run the REAL-Sentry error scan for a Verifying tech task ("Scan Sentry now"): attributes ingested
// Sentry errors to this task's merged change, auto-files a strong regression, and returns the matched
// -error cards. Returns { ok, task, outcome, candidates, connected }.
export async function sentryCheck(tid) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/sentry-check`, { method: 'POST' });
}

// ── GitHub Development panel (Jira parity): create branch · refresh commits/PRs/builds · link · merge ──
export async function listRepos() {
  return call('/api/act/github/repos');
}
export async function createBranch(tid, body) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/github/create-branch`, { method: 'POST', body });
}
export async function refreshGithub(tid) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/github/refresh`, { method: 'POST' });
}
export async function linkBranch(tid, body) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/github/link`, { method: 'POST', body });
}
export async function mergeBranch(tid, body) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/github/merge`, { method: 'POST', body: body || {} });
}

// File a bug by hand against a task → auto-bug loop (assign to its assignee, bounce the parent).
export async function fileBug(tid, body) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/bug`, { method: 'POST', body });
}

export async function listComments(tid) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/comments`);
}

export async function addComment(tid, body, parentId) {
  const p = { body };
  if (parentId) p.parent_id = parentId;
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/comments`, { method: 'POST', body: p });
}

// Toggle the signed-in user's emoji reaction on one comment (same emoji twice = un-react).
export async function reactToComment(tid, cid, emoji) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/comments/${encodeURIComponent(cid)}/react`,
    { method: 'POST', body: { emoji } });
}

// Skill-rank workspace members for a task (role-fit + earliest-start). members = the team list.
export async function rankPeople(iid, task, members) {
  return call(`/api/act/${encodeURIComponent(iid)}/rank-people`, { method: 'POST', body: { task, members } });
}

export async function earliestStart(uid, hours) {
  return call(`/api/act/people/${encodeURIComponent(uid)}/earliest-start?hours=${encodeURIComponent(hours || 0)}`);
}

// Recompute the self-computing Gantt. Returns { ok, tasks, rollup }.
export async function schedule(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}/schedule`, { method: 'POST' });
}

export async function getGantt(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}/gantt`);
}

// Push a Decide solution straight into the running Act as a new task (the "Add to Act" button in Decide).
// Idempotent per solution. Returns { ok, task, already?, analyzing? } — analyzing=true when a TECHNICAL task is
// running its code-analysis pipeline (the task lands with code_analysis.status='analyzing').
export async function addSolutionTask(iid, body = {}) {
  return call(`/api/act/${encodeURIComponent(iid)}/solution-task`, { method: 'POST', body });
}

// Turn the CURRENT/selected solution into ONE Act task (the "Move to Act" button on the current solution card).
export async function moveToAct(iid, body = {}) {
  return call(`/api/act/${encodeURIComponent(iid)}/move-to-act`, { method: 'POST', body });
}

// Poll a single Act task (watch a technical task whose code_analysis.status is 'analyzing'). Returns { ok, task }.
export async function getTask(tid) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}`);
}

export async function regenerateTask(tid) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/regenerate`, { method: 'POST' });
}

export async function getTaskActivity(tid) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/activity`);
}

export async function getWorkflows(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}/workflows`);
}

// New-signal proposals: signals attached to the chosen solution that the AI proposes as tasks (deduped).
export async function getProposals(iid) {
  return call(`/api/act/${encodeURIComponent(iid)}/proposals`);
}

// Approve a proposal → the AI-drafted task is created and added to Act (optional title/flow/hours overrides).
export async function approveProposal(iid, sid, overrides = {}) {
  return call(`/api/act/${encodeURIComponent(iid)}/proposals/${encodeURIComponent(sid)}/approve`, { method: 'POST', body: overrides });
}

export async function dismissProposal(iid, sid) {
  return call(`/api/act/${encodeURIComponent(iid)}/proposals/${encodeURIComponent(sid)}/dismiss`, { method: 'POST' });
}

// Loose, unrouted bugs (triage queue — bugs only).
export async function getTriage() {
  return call('/api/act/triage');
}

// The signed-in user's tasks ACROSS every initiative (the top-level "My tasks" queue).
// Returns { ok, me:{id,name,email,avatar}, tasks:[...task + _initiative:{id,name,stage,human_id}],
// initiatives:[{id,name,stage,human_id}], workflows:[...] }. Workspace-scoped via the session cookie.
// Each task also carries its RESOLVED governing workflow — `workflow_id` (healed through a tag swap),
// `workflow_key` = `<initiative>::<workflow>` and `workflow_bind` = the swap key. `workflows[].id` is
// that same namespaced key: workflow ids are NOT globally unique (eng/design/content/bug are shared
// official ids), so a cross-initiative board keyed on the raw id collapses two products' boards into
// one. Key on `workflow_key`/`workflow_bind`, never on `workflow_id`.
export async function getMyTasks() {
  return call('/api/act/mine');
}

// The OPEN incoming-data seam: drive a git/Sentry event manually (no auto-producer yet).
export async function hook(kind, payload) {
  return call('/api/act/hooks', { method: 'POST', body: { kind, payload } });
}

// ── CALENDAR-SYNC + ASSIGNER OVERLAP ────────────────────────────────────────────
// A person's full commitment timeline (calendar busy ∪ assigned Act tasks ∪ OOO/festival) + the computed
// CONFLICT (over-allocation) windows — the assigner sees a candidate's overlaps BEFORE assigning.
// Returns { ok, uid, intervals:[{from,to,kind,title,task_ref?}], conflicts:[{from,to,a,b}], busy_count, conflict_count, overallocated }.
export async function getPersonAvailability(uid, frm, to) {
  const q = new URLSearchParams();
  if (frm) q.set('frm', frm); if (to) q.set('to', to);
  const s = q.toString();
  return call(`/api/act/people/${encodeURIComponent(uid)}/availability${s ? `?${s}` : ''}`);
}

// { ok, overallocation: { uid: conflict_count } } — drives the Gantt avatar over-allocation badges.
export async function getOverallocation() {
  return call('/api/act/overallocation');
}

// Force-resync a task's calendar mirror (normally fires automatically on assign). Returns { ok, task }.
export async function mirrorEvent(tid) {
  return call(`/api/act/tasks/${encodeURIComponent(tid)}/mirror-event`, { method: 'POST' });
}

export default {
  getCockpit, startAct, setActMeta, launchAct, draftTasks, codebaseReadiness, listTasks, createTasks, updateTask, deleteTask,
  setBlockedBy, transitionTask, verifyTask, sentryCheck, fileBug, listComments, addComment, reactToComment, rankPeople, earliestStart,
  listRepos, createBranch, refreshGithub, linkBranch, mergeBranch,
  schedule, getGantt, getTriage, getMyTasks, hook, getProposals, approveProposal, dismissProposal, addSolutionTask,
  moveToAct, getTask, getPersonAvailability, getOverallocation, mirrorEvent,
  regenerateTask, getTaskActivity, getWorkflows,
};
