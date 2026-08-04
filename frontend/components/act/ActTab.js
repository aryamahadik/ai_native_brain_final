import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { toast } from '@/lib/notify';
// getInitiative, NOT updateInitiative: the POST route with an empty patch short-circuits to
// _shape(detail=False) — the LEAN row. That shape has no `is_owner`, so `canEdit` flipped false and the
// New task / New bug / SHIP IT block unmounted itself; it also drops clusters/hypotheses/solutions/report
// and tracking_metric.metric_set, blanking Identify/Validate/Decide and stripping Measure's supporting +
// external metric slots. GET /api/initiatives/{iid} returns the FULL detail shape plus is_owner/is_admin.
import { getInitiative } from '@/lib/initiativesApi';
import { Ic } from './icons';
import api from '@/lib/actApi';
import BuildWizard from './BuildWizard';
import PlanTable from './PlanTable';
import BoardView from './BoardView';
import TaskDrawer from './TaskDrawer';
import CreateTaskModal from './CreateTaskModal';
import { FLOW_META, PRIORITY_META, priToTag, wfById, taskWorkflow, phaseOfTask, isTaskClosed } from './util';
import { Button, Icon, EmptyState, Skeleton, Select } from '@/components/atmos-ui';
import SectionFilter from '@/components/common/SectionFilter';

// Ported to the atmos-react reference Act board (Board · List · Table) — pixel-perfect against
// app/styles/act.css (.actx / .actx-head / .actx-kpis / .kb / .lst / .atbl). Wired to the live Act
// backend: getCockpit for tasks, transitionTask for card moves, createTasks for New task / New bug,
// updateTask for edits, and clicking a card/row opens the existing TaskDrawer.

// KPI accent colors (reference ACT_KPI_COLOR).
const ACT_KPI_COLOR = {
  total: 'var(--accent)', progress: 'var(--accent)', review: 'var(--info)',
  bugs: 'var(--danger)', done: 'var(--success)',
};
const ACT_METRIC_LABEL = {
  progress: 'In progress', review: 'In review', bugs: 'Open bugs', done: 'Done',
};

// a top-level (board) task, excluding sub-tasks/bugs that live only under a parent.
const isTop = (t) => !t.parent_id;
const isBug = (t) => t.kind === 'subbug';
// a sub-TASK = a child that isn't a bug (store.py kinds: task | subtask | subbug).
const isSub = (t) => !isBug(t) && !!t.parent_id;

// The board's ITEM scope. 'task' is the DEFAULT — the board stays the clean top-level ticket wall it
// always was; the other three opt children in (and 'all' shows parents AND children together, each
// child rendered under/beside the parent it belongs to).
const ITEM_TEST = {
  task: isTop,
  subtask: isSub,
  bug: isBug,
  all: () => true,
};
const ITEM_LABEL = { task: 'Tasks', subtask: 'Sub-tasks', bug: 'Bugs', all: 'Everything' };

/* DEFAULT BOARD = the NON-TECH workflow. Matched on the workflow's own binding TAG (`type`, the key
   act/workflow_resolve._bindkey binds tasks with) — never a name or id — so a product workflow
   SWAPPED in for the nontech tag is still the default, and a renamed built-in ("Content") still
   matches. No non-tech board (a product that dropped that tag) → the most-tickets pick. */
const isNonTech = (w) => ((w.type || '').toLowerCase() === 'nontech' || (w.tag || '').toLowerCase() === 'nontech');

/* Board vs List is a PREFERENCE, so it outlives the mount. This tab unmounts whenever the reader
   moves to another initiative phase or another section, which used to snap the switcher back to
   Board every time. Distinct from My tasks' key: these are different walls over different slices.
   The stored value is read back through the same allow-list the switcher offers, so a stale or
   hand-edited key can never select a view the control has no button to leave. */
const ACT_VIEW_KEY = 'atmos_act_view';
const readActView = () => {
  try {
    const saved = localStorage.getItem(ACT_VIEW_KEY);
    return saved === 'list' || saved === 'board' ? saved : 'board';
  } catch {
    return 'board';
  }
};

export default function ActTab({ data, members = [], onInitiativeUpdated, selectedTaskId = null, onOpenTaskChange, onShipped, canEdit = true, search = '' }) {
  const iid = data.id;
  const [cock, setCock] = useState(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState(readActView);
  const [board, setBoard] = useState('');   // board mode is scoped to ONE workflow (its id) — its states are the columns
  // the search box moved to the breadcrumb bar (the universal initiative search)
  const q = search;
  const [localF, setLocalF] = useState({ type: '', pri: '', metric: '', item: 'task' });
  /* Act's own NAVIGATION STACK, not a single `open` id: board → ticket → sub-ticket → back → back.
     Closing pops ONE level, so a sub-ticket opened from its parent returns to that parent, and the
     last close returns to the board/list you came from (the `view` state is never touched). A ticket
     opened straight from the board (or a deep link) is a one-entry stack → close = board. */
  const [stack, setStack] = useState([]);
  const open = stack.length ? stack[stack.length - 1] : null;
  const openTask = useCallback((id) => {
    if (!id) return;
    setStack((s) => (s[s.length - 1] === id ? s : [...s, id]));
  }, []);
  const liveIds = useRef(new Set());   // task ids the cockpit currently knows about
  const closeTask = useCallback(() => setStack((s) => {
    const next = s.slice(0, -1);
    // An ancestor deleted while you were deeper in must not become a blank screen — pop past it.
    const ids = liveIds.current;
    let i = next.length;
    while (i > 0 && ids.size && !ids.has(next[i - 1])) i -= 1;
    return next.slice(0, i);
  }), []);
  // Report the open task UP so the shell keeps /initiative/:id/act/:taskId in the URL (inbound = selectedTaskId).
  useEffect(() => { onOpenTaskChange?.(open); }, [open, onOpenTaskChange]);
  const [create, setCreate] = useState(null);    // null | 'task' | 'bug' — the CreateTaskModal
  const [shipping, setShipping] = useState(false);   // Ship it → 'Shipping…' busy state
  const mounted = useRef(true);
  const openedTaskRef = useRef(null);            // deep-link: open a specific task's drawer once (My tasks → Act)

  /* READ ORDERING. The board polls the cockpit every 8s AND refetches after every write, so a poll
     that STARTED before a move can resolve AFTER it and setCock() the pre-move state — the card
     visibly snaps back to its old column and the move looks like it failed. A monotonic ticket makes
     the newest read the only one allowed to land, and `invalidateReads()` (called at the top of every
     mutation) retires the reads already in flight. */
  const loadSeq = useRef(0);
  const invalidateReads = useCallback(() => { loadSeq.current += 1; }, []);
  // `load` is a useCallback keyed only on iid, so it must read the CURRENT cockpit through a ref
  // rather than closing over a stale `cock`.
  const cockRef = useRef(null);
  const load = useCallback(async () => {
    const seq = (loadSeq.current += 1);
    try {
      const c = await api.getCockpit(iid);
      if (!mounted.current || seq !== loadSeq.current) return;
      // Only a WELL-FORMED cockpit may replace the board. A transient build failure serialises as
      // null / {ok:false} / an error envelope, and storing that as the cockpit state dropped the whole
      // tab back to the "Act hasn't started" Launcher (it renders whenever `started` is falsy) —
      // making a momentary blip look like the board had been wiped.
      if (!c || c.ok === false || !Object.prototype.hasOwnProperty.call(c, 'started')) {
        if (!cockRef.current) setErr((c && c.error) || 'Could not load Act');
        return;                                   // already have a good board → just keep showing it
      }
      setErr('');                                  // a good read CLEARS a previous failure
      setCock(c);
    } catch (e) {
      if (!mounted.current || seq !== loadSeq.current) return;
      // A poll that fails while a good board is on screen must NOT replace it — `err` was never
      // cleared, so one blip (the dev-server reload race, a dropped request) permanently swapped the
      // entire Act tab for an error card until a full remount.
      if (!cockRef.current) setErr(e.message);
    }
  }, [iid]);

  useEffect(() => {
    mounted.current = true;
    // A DIFFERENT initiative is a different board: drop the previous one first. Otherwise cockRef
    // still holds the old initiative's cockpit, and load()'s "I already have a good board, don't
    // clobber it" guard would suppress a genuine failure on the NEW one — showing the previous
    // initiative's tasks as if they belonged to this one.
    cockRef.current = null;
    setCock(null);
    setErr('');
    load();
    return () => { mounted.current = false; };
  }, [load]);   // `load` is keyed on iid, so this re-runs exactly when the initiative changes
  // LIVE: poll the cockpit so a teammate assigning a task or moving it to the next stage shows up
  // (unless a task drawer is open — don't yank it out from under an edit).
  useEffect(() => {
    const id = setInterval(() => { if (mounted.current && !open) load(); }, 8000);
    return () => clearInterval(id);
  }, [load, open]);
  useEffect(() => {
    if (!cock || !cock.started) return;
    if ((cock.tasks || []).length && cock.meta?.plan_status === 'building') setView('plan');
  }, [cock?.started]);   // eslint-disable-line
  // a technical task is analyzing the codebase in the background → poll until it finishes
  useEffect(() => {
    const analyzing = (cock?.tasks || []).some((t) => (t.code_analysis || {}).status === 'analyzing');
    if (!analyzing) return undefined;
    const id = setTimeout(() => { if (mounted.current) load(); }, 5000);
    return () => clearTimeout(id);
  }, [cock?.tasks, load]);
  /* INBOUND task id → the stack. Two sources land here: a deep link ("My tasks" → Act) and the
     BROWSER's Back/Forward (the shell re-derives it from the URL and pushes it back down, item 16).
     It reacts to a CHANGE of the incoming id, never to its steady state: opening a ticket locally
     does not update `selectedTaskId`, so treating "it is null" as "close the ticket" would slam the
     drawer shut the moment you opened one. Back → the id is already in the stack → truncate to it
     (so the levels above are dropped); Forward / deep link → push; no id at all → back to the board. */
  useEffect(() => {
    if (!cock) return;
    if (openedTaskRef.current === selectedTaskId) return;   // no NEW inbound signal
    openedTaskRef.current = selectedTaskId;
    const want = selectedTaskId || null;
    if (want === (stack.length ? stack[stack.length - 1] : null)) return;
    if (!want) { setStack([]); return; }
    if (!(cock.tasks || []).some((t) => t.id === want)) return;   // not in this initiative
    setStack((s) => {
      const at = s.indexOf(want);
      return at >= 0 ? s.slice(0, at + 1) : [...s, want];
    });
  }, [selectedTaskId, cock]);   // eslint-disable-line

  // FIX — fill the pane: act.css collapses the vacant space when the ancestor <main class="main"> has
  // `act-fill` (the board owns its own scroll). Removed on unmount so other panes scroll normally.
  useEffect(() => {
    if (!cock || !cock.started || (cock.tasks || []).length === 0) return undefined;
    const m = document.querySelector('.main');
    m && m.classList.add('act-fill');
    return () => m && m.classList.remove('act-fill');
  }, [cock?.started, cock?.tasks?.length]);

  cockRef.current = cock;                 // keep `load`'s stale-closure-free view of the board current
  const tasks = cock?.tasks || [];
  useEffect(() => { if (cock) liveIds.current = new Set(tasks.map((t) => t.id)); }, [cock, tasks]);
  // the initiative's governing WORKFLOWS (product's active set, or the built-in flows). The board columns,
  // legal moves + phase colors all derive from these instead of the old hardcoded 3-flow FLOW_META.
  const workflows = cock?.workflows || [];
  const wfBy = useMemo(() => wfById(workflows), [workflows]);
  // resolve the DEFAULT synchronously too — the effect below only persists the choice. Falling
  // straight to workflows[0] painted the Engineering board for one frame before snapping to Non-tech.
  const selectedWf = workflows.find((w) => w.id === board) || workflows.find(isNonTech) || workflows[0] || null;
  const boardTaskCount = (w) => tasks.filter((t) => isTop(t) && (taskWorkflow(t, wfBy, workflows) || {}).id === w.id).length;
  // the slice THIS board shows (a child follows its parent's workflow, exactly as BoardView resolves it)
  const boardScoped = useMemo(() => {
    if (!selectedWf) return [];
    const parentOf = (t) => (t.parent_id ? tasks.find((x) => x.id === t.parent_id) : null);
    return tasks.filter((t) => (taskWorkflow(parentOf(t) || t, wfBy, workflows) || {}).id === selectedWf.id);
  }, [tasks, selectedWf, wfBy, workflows]);

  useEffect(() => {
    if (!workflows.length || workflows.some((w) => w.id === board)) return;
    const best = workflows.find(isNonTech)
      || [...workflows].sort((a, b) => boardTaskCount(b) - boardTaskCount(a))[0];
    if (best) setBoard(best.id);
  }, [workflows, board]);   // eslint-disable-line

  // KPI counts — over BOARD tickets (top-level only), not sub-tasks (reference `c`).
  const c = useMemo(() => {
    const list = tasks.filter(isTop);
    const total = list.length;
    const done = list.filter((t) => isTaskClosed(t, wfBy, workflows)).length;
    const progress = list.filter((t) => phaseOfTask(t, wfBy, workflows) === 'progress').length;
    const review = list.filter((t) => phaseOfTask(t, wfBy, workflows) === 'review').length;
    // open bugs = child bugs not yet closed (reference counts open bug tickets)
    const bugs = tasks.filter((t) => isBug(t) && !isTaskClosed(t, wfBy, workflows)).length;
    return { total, done, progress, review, bugs, pct: total ? Math.round((done / total) * 100) : 0 };
  }, [tasks, wfBy, workflows]);

  /* SHIP GATE — must mirror act_launch EXACTLY or the button lies. The KPI counts above are
     deliberately board-level (top-level tickets only), but the server refuses to ship while ANY task
     is open — sub-tasks and sub-bugs included. Counting only top-level here is what let the button
     enable and then fail with "Finish all tasks first", i.e. the reported "Ship it isn't working".
     isTaskClosed is workflow-aware (a custom Done state) and treats canceled as closed, matching the
     server's engine._is_closed. */
  const openAll = useMemo(
    () => tasks.filter((t) => !isTaskClosed(t, wfBy, workflows)),
    [tasks, wfBy, workflows],
  );

  // metric predicates (reference ACT_METRICS).
  const metricTest = {
    progress: (t) => phaseOfTask(t, wfBy, workflows) === 'progress',
    review: (t) => phaseOfTask(t, wfBy, workflows) === 'review',
    bugs: (t) => isBug(t) && !isTaskClosed(t, wfBy, workflows),
    done: (t) => isTaskClosed(t, wfBy, workflows),
  };

  const visible = useMemo(() => {
    const needle = q.toLowerCase();
    const met = localF.metric ? metricTest[localF.metric] : null;
    const onBoard = view === 'board';
    const itemOk = ITEM_TEST[localF.item] || isTop;
    return tasks.filter((t) => {
      // BOARD: the Item scope decides what the wall shows — Tasks (default, top-level only),
      // Sub-tasks, Bugs, or Everything (parents AND children, BoardView nests the children).
      // LIST/PLAN keep the old rule: sub-tasks live under their parent, never in the list —
      // EXCEPT when the "Open bugs" status filter is active, whose badge counts parented
      // sub-bugs (else the filter reads "Open bugs (2)" over an empty list).
      // (the default 'task' scope still lets the "Open bugs" status filter pull parented sub-bugs in,
      //  exactly as before — that badge counts them, so the board must be able to show them.)
      if (onBoard) {
        if (!itemOk(t) && !(localF.item === 'task' && localF.metric === 'bugs' && isBug(t))) return false;
      } else if (!isTop(t) && !(localF.metric === 'bugs' && isBug(t))) return false;
      if (localF.type && t.flow !== localF.type) return false;
      if (localF.pri && priToTag(t.priority) !== localF.pri) return false;
      if (met && !met(t)) return false;
      if (needle && !(t.title || '').toLowerCase().includes(needle)
        && !((t.human_id || t.task_ref || '')).toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [tasks, localF.type, localF.pri, localF.metric, localF.item, q, view]);   // eslint-disable-line

  // Filter Reset clears only what the Filter popover represents — NOT the search box,
  // which lives outside it (Reset silently erasing q read as data loss). `item` resets to the
  // DEFAULT scope ('task'), not to "everything" — reset means "back to the clean board".
  const clearFilters = () => setLocalF({ type: '', pri: '', metric: '', item: 'task' });

  if (err) return (
    <div className="card card--pad" role="alert">
      <EmptyState icon="bolt" title="Couldn’t load Act">{err}</EmptyState>
    </div>
  );
  if (!cock) return (
    <div className="col gap2" style={{ padding: '24px 0' }}>
      <Skeleton height={64} /><Skeleton height={220} /><Skeleton height={120} />
    </div>
  );

  const sel = open ? tasks.find((t) => t.id === open) : null;

  if (!cock.started) return <Launcher iid={iid} cock={cock} onStarted={async () => {
    await load();
    try { const it = await getInitiative(iid); onInitiativeUpdated && onInitiativeUpdated(it); } catch { /* best effort */ }
  }} canEdit={canEdit} />;
  if (tasks.length === 0) {
    return (
      <div className="card card--pad">
        {/* The wizard is rendered ONLY while tasks.length === 0, so it must stop rendering the instant
            the create succeeds. It used to just call load() and wait for the refetch — leaving the
            wizard on screen (button stuck on "Creating…") for a whole round-trip, and if that refetch
            came back stale the wizard stayed indefinitely, so the PM clicked again and created the WHOLE
            SET a second time. act_create_tasks already returns the authoritative task list, so apply it
            synchronously: the wizard unmounts on the same tick and a second click is impossible. */}
        <BuildWizard iid={iid} solution={cock.solution} onCreated={(created) => {
          if (Array.isArray(created) && created.length && mounted.current) {
            // plan_status is flipped to 'scheduled' server-side by act_create_tasks; mirror it here so
            // the board doesn't flash the plan_status==='reviewing' review panel for one round-trip.
            setCock((c) => (c ? { ...c, tasks: created, meta: { ...(c.meta || {}), plan_status: 'scheduled' } } : c));
          }
          setView('plan');
          load();
        }} />
      </div>
    );
  }

  // ── handlers ────────────────────────────────────────────────────────────────
  const launch = async () => {
    if (shipping) return;
    setShipping(true);
    try {
      const r = await api.launchAct(iid);
      if (!r.ok) {
        // The gate mirrors this exactly (see canShip/shipWhy), so this is now a genuine race — someone
        // re-opened a task while we were shipping. Say what is actually blocking, and re-sync the board.
        toast(r.open_tasks
          ? `${r.open_tasks} task${r.open_tasks === 1 ? '' : 's'} still open${r.open_bugs ? ` (incl. ${r.open_bugs} bug${r.open_bugs === 1 ? '' : 's'})` : ''} — finish them to ship.`
          : (r.error || 'Could not ship this initiative.'));
        await load();
        return;
      }
      toast('Shipped — now tracking in Measure.', { kind: 'accent' });
      // Advance the SHARED initiative (stage → measure) so the phase ladder, the portfolio table and the
      // Measure pane all see it immediately instead of waiting for a navigation round-trip.
      try { const it = await getInitiative(iid); onInitiativeUpdated && onInitiativeUpdated(it); } catch { /* best effort */ }
      await load();
      onShipped && onShipped();
    } catch (e) { toast(e.message); }
    finally { if (mounted.current) setShipping(false); }
  };
  // `force` = the board asked for a DIRECT move (dropping on Done) — the server skips the legality
  // check but keeps its real guards (open child bug, cancel). No confirmation dialog either way.
  const transition = async (tid, to, force = false) => {
    const prev = tasks.find((x) => x.id === tid);
    if (!prev || prev.status === to) return;          // nothing to do — don't churn the board
    invalidateReads();                                 // retire any poll already in flight (see load)
    // OPTIMISTIC — move the card to the target column on the SAME tick as the drop, so the drag lands
    // where the user let go instead of snapping back until a refetch returns.
    if (mounted.current) setCock((c) => (c ? { ...c, tasks: (c.tasks || []).map((x) => (x.id === tid ? { ...x, status: to } : x)) } : c));
    try {
      const r = await api.transitionTask(tid, to, force);
      if (!mounted.current) return;
      if (!r.ok) {
        toast((r.events || []).map((e) => e.reason).filter(Boolean)[0] || 'Move not allowed');
        load();   // rejected → reload the truth (reverts the optimistic move)
        return;
      }
      // reconcile with the server's authoritative task (status, status_cat + any derived fields)
      if (r.task) setCock((c) => (c ? { ...c, tasks: (c.tasks || []).map((x) => (x.id === tid ? r.task : x)) } : c));
      load();
      // A final closed task can advance Act → Measure on the server. Refresh the shared initiative so the
      // header/sidebar/table phase bars stay live — but do NOT await it: it used to sit in front of
      // load(), adding a second serial round-trip to every card move.
      void getInitiative(iid).then((it) => onInitiativeUpdated && onInitiativeUpdated(it)).catch(() => {});
    }
    catch (e) { toast(e.message); load(); }
  };
  // "New task" / "New bug" open the reference CreateTaskModal (Task/Bug picker + full form).
  const newTask = (kind) => setCreate(kind === 'bug' ? 'bug' : 'task');

  const canShip = tasks.length > 0 && openAll.length === 0;
  // Why the button is disabled, in words — a disabled control fires no onClick, so without this the
  // user clicks and NOTHING happens anywhere, which reads as broken rather than as "not ready yet".
  const shipWhy = canShip
    ? 'Ship this initiative — moves it to Measure'
    : tasks.length === 0
      ? 'Add some tasks first'
      : `${openAll.length} task${openAll.length === 1 ? '' : 's'} still open`
        + (openAll.some(isBug) ? ` (incl. ${openAll.filter(isBug).length} bug${openAll.filter(isBug).length === 1 ? '' : 's'})` : '')
        + ' — finish them to ship';

  // (The four per-filter dropdown menus — boardMenu/typeMenu/priMenu/metricMenu — were removed
  //  2026-07-22: every filter now lives in the single SectionFilter in the toolbar below.)
  /* The ONE user-driven path into `view`, which is why the preference is written here rather than
     from an effect on `view` itself: the build wizard also drives `view` to 'plan', and persisting
     that transient would throw away a reader's real Board/List choice the next time a plan builds. */
  const setViewX = (v) => {
    setView(v);
    try { localStorage.setItem(ACT_VIEW_KEY, v); } catch { /* ignore */ }
    if (v === 'board') setLocalF((s) => ({ ...s, type: '' }));
  };
  // ── expanded task drawer (full-pane ticket page, .tkt — reference opens it in place) ─────────
  // the ticket UNDERNEATH this one in Act's stack — the drawer's Back names it (item 13)
  const under = stack.length > 1 ? tasks.find((x) => x.id === stack[stack.length - 2]) : null;
  if (sel) return (
    <TaskDrawer iid={iid} task={sel} tasks={tasks} members={members} canEdit={canEdit}
      workflow={taskWorkflow(sel, wfBy, workflows)} workflows={workflows} backTo={under || null}
      onClose={closeTask}
      onOpen={openTask}
      onChanged={(closed, updated) => {
        // REALTIME: patch the changed task into the board straight away (from the update's own response)
        // so a config edit shows without waiting on the refetch — then load() reconciles the full cockpit.
        // The drawer renders straight from this `task` PROP, so this echo is what actually repaints the
        // Stage row; without it the new stage only appeared after some LATER refetch happened to land,
        // which is why editing the Due date seemed to be what "applied" a stage change made earlier.
        const prev = updated && updated.id ? tasks.find((x) => x.id === updated.id) : null;
        // Only a STATUS / cancel change can move the initiative's phase (a final task closing advances
        // Act → Measure). An ordinary config edit (labels, estimate, due, assignee) cannot — firing
        // refreshing the initiative on those was a third pointless round-trip on every single field edit.
        const phaseMayChange = !!closed || !updated || !prev
          || prev.status !== updated.status
          || (prev.cross_flags || []).join() !== (updated.cross_flags || []).join();
        if (updated && updated.id && mounted.current) {
          setCock((c) => (c ? { ...c, tasks: (c.tasks || []).map((x) => (x.id === updated.id ? updated : x)) } : c));
        }
        if (closed) closeTask();
        load();
        if (phaseMayChange) {
          void getInitiative(iid).then((it) => onInitiativeUpdated && onInitiativeUpdated(it)).catch(() => {});
        }
      }} />
  );

  return (
    <div className="actx iv-actx fade-in">
      <CreateTaskModal iid={iid} open={!!create} kind={create || 'task'} members={members} tasks={tasks}
        canEdit={canEdit} workflow={selectedWf} workflows={workflows}
        onClose={() => setCreate(null)}
        onCreated={(nt, r) => {
          setCreate(null);
          // REALTIME: the create endpoint returns the authoritative full task list — apply it to the
          // board IMMEDIATELY so the new task appears without a page refresh (was relying only on a
          // refetch race). load() still runs for the rest of the cockpit (workflows/meta).
          if (r && Array.isArray(r.tasks) && mounted.current) setCock((c) => (c ? { ...c, tasks: r.tasks } : c));
          load();
          if (nt && nt.id) openTask(nt.id);
        }} />
      <div className="actx-head">
        <div className="actx-top">
          <div className="actx-views">
            {[
              { value: 'board', label: <><Icon name="grid" size={13} />Board</> },
              { value: 'list', label: <><Icon name="card" size={13} />List</> },
            ].map((it) => (
              <button key={it.value} type="button" className={`actx-seg ${view === it.value ? 'is-on' : ''}`}
                onClick={() => setViewX(it.value)}>{it.label}</button>
            ))}
          </div>
          <div className="actx-filters">
            {/* WORKFLOW = the board's SCOPE, not a filter — which state machine's stages ARE the
                columns. It lived inside the Filter popover (pinned so it never counted as an active
                filter, which is exactly the tell that it didn't belong there); it now sits beside
                the Filter button as its own switcher. */}
            {view === 'board' && workflows.length > 0 && (
              <Select
                className="actx-wfsel" sm value={board} onChange={setBoard}
                aria-label="Board workflow" title="Board — the workflow whose stages are the columns"
                options={workflows.map((w) => ({
                  value: w.id, label: w.name, icon: 'layers',
                  sub: `${boardTaskCount(w)} ticket${boardTaskCount(w) === 1 ? '' : 's'}`,
                }))}
              />
            )}
            {/* ONE Filter dropdown (the platform SectionFilter) — replaces the four separate
                actx-fbtn dropdown buttons + Clear. Board mode scopes by item (task/sub-task/bug);
                list mode by type; priority + status apply to both. */}
            <SectionFilter
              ariaLabel="Filter tasks"
              rows={[
                view === 'board'
                  ? {
                      key: 'item', label: 'Item', value: localF.item,
                      onChange: (v) => setLocalF((s) => ({ ...s, item: v })),
                      // 'task' is the board's DEFAULT scope, so it is the "all" value — picking
                      // Sub-tasks / Bugs / Everything is what counts as an active filter.
                      allValue: 'task',
                      options: ['task', 'subtask', 'bug', 'all'].map((k) => ({
                        // counted against THIS board's slice — a corpus-wide count read as wrong
                        // beside a workflow-scoped wall ("Tasks 8" over a board showing 3).
                        value: k, label: ITEM_LABEL[k], count: boardScoped.filter(ITEM_TEST[k]).length,
                      })),
                    }
                  : {
                      key: 'type', label: 'Type', value: localF.type || 'all',
                      onChange: (v) => setLocalF((s) => ({ ...s, type: v === 'all' ? '' : v })),
                      options: [
                        { value: 'all', label: 'All types', count: tasks.filter(isTop).length },
                        ...Object.keys(FLOW_META).map((k) => ({
                          value: k, label: FLOW_META[k].label,
                          count: tasks.filter((t) => t.flow === k).length,
                        })),
                      ],
                    },
                {
                  key: 'pri', label: 'Priority', value: localF.pri || 'all',
                  onChange: (v) => setLocalF((s) => ({ ...s, pri: v === 'all' ? '' : v })),
                  options: [
                    { value: 'all', label: 'All priorities' },
                    ...['critical', 'high', 'medium', 'low'].map((p) => ({
                      value: priToTag(p), label: `${priToTag(p)} · ${PRIORITY_META[p].label}`,
                      count: tasks.filter((t) => isTop(t) && priToTag(t.priority) === priToTag(p)).length,
                    })),
                  ],
                },
                {
                  key: 'metric', label: 'Status', value: localF.metric || 'all',
                  onChange: (v) => setLocalF((s) => ({ ...s, metric: v === 'all' ? '' : v })),
                  options: [
                    { value: 'all', label: 'All tasks', count: c.total },
                    { value: 'progress', label: ACT_METRIC_LABEL.progress, count: c.progress },
                    { value: 'review', label: ACT_METRIC_LABEL.review, count: c.review },
                    { value: 'bugs', label: ACT_METRIC_LABEL.bugs, count: c.bugs },
                    { value: 'done', label: ACT_METRIC_LABEL.done, count: c.done },
                  ],
                },
              ]}
              onReset={clearFilters}
            />
          </div>
          <div className="actx-actions">
            {canEdit && (
              <>
                <Button size="sm" variant="ghost" onClick={() => newTask('bug')}>
                  <Icon name="flag" size={13} />New bug
                </Button>
                <Button size="sm" variant="ghost" onClick={() => newTask('task')}>
                  <Icon name="plus" size={13} />New task
                </Button>
                {/* The title lives on a NON-disabled wrapper. `.btn[disabled]` sets pointer-events:none
                    (app/styles/atmosphor.css), which takes the button out of hit-testing entirely — so a
                    title ON the button can never produce a tooltip. The result was a faded control that
                    ignored every click and never said why, which is precisely how "the Ship it button is
                    not working" gets reported. The span IS hit-testable, so the reason actually shows. */}
                <span style={{ display: 'inline-flex' }} title={shipWhy}>
                  <Button size="sm" variant={canShip ? 'accent' : 'primary'} disabled={!canShip || shipping} onClick={launch}>
                    <Icon name={shipping ? 'refresh' : 'rocket'} size={13} className={shipping ? 'spin' : undefined} />{shipping ? 'Shipping…' : 'Ship it'}
                  </Button>
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* A solution added to an ALREADY-POPULATED board still needs its plan reviewed. act_move_to_act
          sets plan_status='reviewing' exactly when a selected solution has no committed tasks, and
          act_draft returns ONLY those pending solutions — so this shows just the NEW solution's plan.
          Nothing in the frontend read `plan_status === 'reviewing'` before (the wizard's only render
          site was the tasks.length === 0 early-return), so adding a second solution to a board that
          already had tasks silently never produced a plan: Decide toasted "Moved to Act — planning 1
          solution", the tab switched, and the same old board appeared. That is the "it only works the
          first time" report. It renders ABOVE the board, never instead of it — gating the empty-board
          early return on plan_status would hide the existing tasks, New task / New bug / Ship it and
          the drawer, and BuildWizard has no cancel path out. Committing the draft flips plan_status to
          'scheduled', so the panel clears on the next load.
          `actx-review` collapses via CSS `:empty` — BuildWizard returns null once there is nothing
          left to draft (hideWhenEmpty), and without that the wrapper would paint an empty padded
          card above the board. */}
      {cock.meta?.plan_status === 'reviewing' && (
        <div className="card card--pad actx-review" style={{ marginBottom: 12 }}>
          <BuildWizard iid={iid} solution={cock.solution} hideWhenEmpty onCreated={(created) => {
            if (Array.isArray(created) && created.length && mounted.current) {
              setCock((c2) => (c2 ? { ...c2, tasks: created, meta: { ...(c2.meta || {}), plan_status: 'scheduled' } } : c2));
            }
            setView('plan');
            load();
          }} />
        </div>
      )}

      <div className="actx-body">
        {view === 'plan'
          ? <PlanTable iid={iid} view="plan" tasks={visible} allTasks={tasks} members={members} workflows={workflows} wfBy={wfBy} canEdit={canEdit} onChanged={load} onOpen={openTask} />
          : view === 'list'
            ? <PlanTable iid={iid} view="list" tasks={visible} allTasks={tasks} members={members} workflows={workflows} wfBy={wfBy} canEdit={canEdit} onChanged={load} onOpen={openTask} onTransition={transition} />
            : <BoardView tasks={visible} allTasks={tasks} workflow={selectedWf} wfBy={wfBy} workflows={workflows} canEdit={canEdit} onOpen={(t) => openTask(t.id)} onTransition={transition} />}
      </div>

    </div>
  );
}


function Launcher({ iid, cock, onStarted, canEdit = true }) {
  const [busy, setBusy] = useState(false);
  const sol = cock.solution;
  const stage = cock.initiative?.stage;
  const ready = !!sol;
  const start = async () => { setBusy(true); try { await api.startAct(iid); onStarted(); } catch (e) { toast(e.message); } finally { setBusy(false); } };
  return (
    <div className="row" style={{ justifyContent: 'center', padding: '40px 0' }}>
      <div className="card card--pad col gap3" style={{ maxWidth: 520, textAlign: 'center', alignItems: 'center' }}>
        <div className="row gap1 eyebrow eyebrow--accent" style={{ alignItems: 'center' }}><Ic k="rocket" size={13} /> Act — turn the decision into work</div>
        {ready ? (
          <>
            <h2 className="h2">Plan the chosen solution</h2>
            <div className="card card--fill card--pad col gap1" style={{ textAlign: 'left', width: '100%' }}>
              <span className="row gap1 faint mono" style={{ alignItems: 'center', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em' }}><Ic k="ai" size={12} /> Chosen solution</span>
              <p style={{ fontSize: 'var(--t-sm)' }}>{sol.statement}</p>
              {sol.detail && <p className="faint" style={{ fontSize: 'var(--t-xs)' }}>{sol.detail}</p>}
            </div>
            <div className="col gap1" style={{ width: '100%', textAlign: 'left' }}>
              {['AI drafts the tasks', 'You set owners & priorities', 'Move tasks through stages on the board', 'Everyone sees updates live'].map((s, i) => (
                <span key={i} className="row gap2 faint" style={{ alignItems: 'center', fontSize: 'var(--t-sm)' }}>
                  <span className="mono" style={{
                    width: 18, height: 18, borderRadius: '50%', background: 'var(--fill)', display: 'inline-flex',
                    alignItems: 'center', justifyContent: 'center', fontSize: 10, flex: 'none',
                  }}>{i + 1}</span> {s}</span>
              ))}
            </div>
            {canEdit && (
              <Button variant="accent" size="lg" pill iconRight="arrowR" disabled={busy} onClick={start}>
                {busy ? 'Starting…' : 'Plan this solution'}</Button>
            )}
          </>
        ) : (
          <>
            <h2 className="h2">No solution chosen yet</h2>
            <p className="muted" style={{ fontSize: 'var(--t-sm)' }}>Head to <b>Decide</b> and pick a solution to act on. Act turns that chosen solution into scheduled work.{stage ? ` (Current stage: ${stage}.)` : ''}</p>
          </>
        )}
      </div>
    </div>
  );
}
