import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { toast } from '@/lib/notify';
import { updateInitiative } from '@/lib/initiativesApi';
import { Ic } from './icons';
import api from '@/lib/actApi';
import BuildWizard from './BuildWizard';
import PlanTable from './PlanTable';
import BoardView from './BoardView';
import TaskDrawer from './TaskDrawer';
import CreateTaskModal from './CreateTaskModal';
import { FLOW_META, PRIORITY_META, priToTag, wfById, taskWorkflow, phaseOfTask, isTaskClosed } from './util';
import { Button, Icon, useMenu, EmptyState, Skeleton } from '@/components/atmos-ui';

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

export default function ActTab({ data, members = [], onInitiativeUpdated, selectedTaskId = null, onOpenTaskChange, canEdit = true }) {
  const iid = data.id;
  const [cock, setCock] = useState(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState('board');
  const [board, setBoard] = useState('');   // board mode is scoped to ONE workflow (its id) — its states are the columns
  const [q, setQ] = useState('');
  const [localF, setLocalF] = useState({ type: '', pri: '', metric: '' });
  const [open, setOpen] = useState(null);
  // Report the open task UP so the shell keeps /initiative/:id/act/:taskId in the URL (inbound = selectedTaskId).
  useEffect(() => { onOpenTaskChange?.(open); }, [open, onOpenTaskChange]);
  const [create, setCreate] = useState(null);    // null | 'task' | 'bug' — the CreateTaskModal
  const openMenu = useMenu();                    // the head filter dropdowns (portaled, zoom-correct)
  const mounted = useRef(true);
  const openedTaskRef = useRef(null);            // deep-link: open a specific task's drawer once (My tasks → Act)

  const load = useCallback(async () => {
    try { const c = await api.getCockpit(iid); if (mounted.current) setCock(c); }
    catch (e) { if (mounted.current) setErr(e.message); }
  }, [iid]);

  useEffect(() => { mounted.current = true; load(); return () => { mounted.current = false; }; }, [load]);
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
  // deep-link from "My tasks": once the cockpit has loaded this task, open its drawer (only once).
  useEffect(() => {
    if (!selectedTaskId || !cock || openedTaskRef.current === selectedTaskId) return;
    if ((cock.tasks || []).some((t) => t.id === selectedTaskId)) {
      setOpen(selectedTaskId);
      openedTaskRef.current = selectedTaskId;
    }
  }, [selectedTaskId, cock]);   // eslint-disable-line

  // FIX — fill the pane: act.css collapses the vacant space when the ancestor <main class="main"> has
  // `act-fill` (the board owns its own scroll). Removed on unmount so other panes scroll normally.
  useEffect(() => {
    if (!cock || !cock.started || (cock.tasks || []).length === 0) return undefined;
    const m = document.querySelector('.main');
    m && m.classList.add('act-fill');
    return () => m && m.classList.remove('act-fill');
  }, [cock?.started, cock?.tasks?.length]);

  const tasks = cock?.tasks || [];
  // the initiative's governing WORKFLOWS (product's active set, or the built-in flows). The board columns,
  // legal moves + phase colors all derive from these instead of the old hardcoded 3-flow FLOW_META.
  const workflows = cock?.workflows || [];
  const wfBy = useMemo(() => wfById(workflows), [workflows]);
  const selectedWf = workflows.find((w) => w.id === board) || workflows[0] || null;
  const boardTaskCount = (w) => tasks.filter((t) => isTop(t) && (taskWorkflow(t, wfBy, workflows) || {}).id === w.id).length;

  // default the board to the workflow with the most tickets once the cockpit arrives.
  useEffect(() => {
    if (!workflows.length || workflows.some((w) => w.id === board)) return;
    const best = [...workflows].sort((a, b) => boardTaskCount(b) - boardTaskCount(a))[0];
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
    return tasks.filter((t) => {
      if (!isTop(t)) return false;   // sub-tasks live only under their parent, never on the board
      if (localF.type && t.flow !== localF.type) return false;
      if (localF.pri && priToTag(t.priority) !== localF.pri) return false;
      if (met && !met(t)) return false;
      if (needle && !(t.title || '').toLowerCase().includes(needle)
        && !((t.human_id || t.task_ref || '')).toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [tasks, localF.type, localF.pri, localF.metric, q]);   // eslint-disable-line

  const anyFilter = !!(localF.type || localF.pri || localF.metric || q);
  const clearFilters = () => { setLocalF({ type: '', pri: '', metric: '' }); setQ(''); };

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
    try { const it = await updateInitiative(iid, {}); onInitiativeUpdated && onInitiativeUpdated(it); } catch { /* best effort */ }
  }} canEdit={canEdit} />;
  if (tasks.length === 0) {
    return (
      <div className="card card--pad">
        <BuildWizard iid={iid} solution={cock.solution} onCreated={() => { setView('plan'); load(); }} />
      </div>
    );
  }

  // ── handlers ────────────────────────────────────────────────────────────────
  const launch = async () => {
    try {
      const r = await api.launchAct(iid);
      if (!r.ok) { toast(`Finish all tasks first (${r.open_tasks} open · ${r.open_bugs} bugs).`); return; }
      toast('Shipped — moved to Measure.');
      try { const it = await updateInitiative(iid, {}); onInitiativeUpdated && onInitiativeUpdated(it); } catch { /* */ }
      load();
    } catch (e) { toast(e.message); }
  };
  const transition = async (tid, to) => {
    try {
      const r = await api.transitionTask(tid, to);
      if (!r.ok) toast((r.events || []).map((e) => e.reason).filter(Boolean)[0] || 'Move not allowed');
      else {
        // A final closed task can advance Act → Measure on the server. Refresh the shared initiative
        // immediately so the header/sidebar/table phase bars do not wait for a navigation round-trip.
        try { const it = await updateInitiative(iid, {}); onInitiativeUpdated && onInitiativeUpdated(it); } catch { /* best effort */ }
      }
      load();
    }
    catch (e) { toast(e.message); }
  };
  // "New task" / "New bug" open the reference CreateTaskModal (Task/Bug picker + full form).
  const newTask = (kind) => setCreate(kind === 'bug' ? 'bug' : 'task');

  const canShip = c.bugs === 0 && c.done === c.total && c.total > 0;

  // board mode → pick the WORKFLOW whose states become the columns (the product's editable workflows).
  const wfColor = (w) => (FLOW_META[w.type] || FLOW_META.tech).color;
  const boardMenu = (el) => openMenu(el, workflows.map((w) => ({
    label: w.name,
    sub: `${(w.stages || []).length} states · ${boardTaskCount(w)} tasks`,
    dot: wfColor(w), selected: board === w.id, onClick: () => setBoard(w.id),
  })));
  const typeMenu = (el) => openMenu(el, [
    { label: 'All types', selected: !localF.type, onClick: () => setLocalF((s) => ({ ...s, type: '' })) },
    { sep: true, label: '' },
    ...Object.keys(FLOW_META).map((k) => ({
      label: FLOW_META[k].label, sub: String(tasks.filter((t) => t.flow === k).length),
      dot: FLOW_META[k].color, selected: localF.type === k,
      onClick: () => setLocalF((s) => ({ ...s, type: k })),
    })),
  ]);
  const priMenu = (el) => openMenu(el, [
    { label: 'All priorities', selected: !localF.pri, onClick: () => setLocalF((s) => ({ ...s, pri: '' })) },
    { sep: true, label: '' },
    ...['critical', 'high', 'medium', 'low'].map((p) => ({
      label: `${priToTag(p)} · ${PRIORITY_META[p].label}`, dot: PRIORITY_META[p].color,
      selected: localF.pri === priToTag(p), onClick: () => setLocalF((s) => ({ ...s, pri: priToTag(p) })),
    })),
  ]);
  const metricMenu = (el) => openMenu(el, [
    { label: 'All tasks', selected: !localF.metric, onClick: () => setLocalF((s) => ({ ...s, metric: '' })) },
    { sep: true, label: '' },
    ...['progress', 'review', 'bugs', 'done'].map((mk) => ({
      label: ACT_METRIC_LABEL[mk], selected: localF.metric === mk,
      onClick: () => setLocalF((s) => ({ ...s, metric: mk })),
    })),
  ]);

  const setViewX = (v) => { setView(v); if (v === 'board') setLocalF((s) => ({ ...s, type: '' })); };
  // ── expanded task drawer (full-pane ticket page, .tkt — reference opens it in place) ─────────
  if (sel) return (
    <TaskDrawer iid={iid} task={sel} tasks={tasks} members={members} canEdit={canEdit}
      workflow={taskWorkflow(sel, wfBy, workflows)} onClose={() => setOpen(null)}
      onOpen={(id) => setOpen(id)}
      onChanged={(closed) => {
        if (closed) setOpen(null);
        load();
        // Drawer transitions may be the final task too; keep phase state in the initiative shell live.
        void updateInitiative(iid, {}).then((it) => onInitiativeUpdated && onInitiativeUpdated(it)).catch(() => {});
      }} />
  );

  return (
    <div className="actx fade-in">
      <CreateTaskModal iid={iid} open={!!create} kind={create || 'task'} members={members} tasks={tasks}
        canEdit={canEdit} workflow={selectedWf} workflows={workflows}
        onClose={() => setCreate(null)}
        onCreated={(nt) => { setCreate(null); load(); if (nt && nt.id) setOpen(nt.id); }} />
      <div className="actx-head">
        <div className="actx-top">
          <div className="actx-views">
            {[
              { value: 'board', label: <><Icon name="grid" size={13} />Board</> },
              { value: 'list', label: <><Icon name="card" size={13} />List</> },
              { value: 'table', label: <><Icon name="db" size={13} />Table</> },
            ].map((it) => (
              <button key={it.value} type="button" className={`actx-seg ${view === it.value ? 'is-on' : ''}`}
                onClick={() => setViewX(it.value)}>{it.label}</button>
            ))}
          </div>
          <div className="actx-filters">
            {view === 'board' ? (
              <button className="actx-fbtn is-sel" data-filter="wf" title="Workflow — its states are the board columns"
                onClick={(e) => boardMenu(e.currentTarget)}>
                {selectedWf && <span className="tchip" style={{ '--tc': wfColor(selectedWf) }}>{(FLOW_META[selectedWf.type] || FLOW_META.tech).short}</span>}
                {selectedWf ? selectedWf.name : 'Workflow'}<Icon name="chevDown" size={10} />
              </button>
            ) : (
              <button className={`actx-fbtn ${localF.type ? 'is-on' : ''}`} data-filter="type" onClick={(e) => typeMenu(e.currentTarget)}>
                {localF.type ? FLOW_META[localF.type].label : 'Type'}<Icon name="chevDown" size={10} />
              </button>
            )}
            <button className={`actx-fbtn ${localF.pri ? 'is-on' : ''}`} data-filter="pri" onClick={(e) => priMenu(e.currentTarget)}>
              {localF.pri ? tagLabel(localF.pri) : 'Priority'}<Icon name="chevDown" size={10} />
            </button>
            {localF.metric && (
              <button className="actx-fbtn is-on" data-filter="metric" onClick={(e) => metricMenu(e.currentTarget)}>
                <Icon name="filter" size={11} />{ACT_METRIC_LABEL[localF.metric]}<Icon name="chevDown" size={10} />
              </button>
            )}
            {anyFilter && (
              <button className="actx-fbtn actx-fbtn--clear" data-fclear onClick={clearFilters}>
                <Icon name="x" size={11} />Clear
              </button>
            )}
          </div>
          <div className="actx-search">
            <Icon name="search" size={13} />
            <input placeholder="Search tasks…" value={q} onChange={(e) => setQ(e.target.value)} />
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
                <Button size="sm" variant={canShip ? 'accent' : 'primary'} disabled={!canShip} onClick={launch}
                  title={canShip ? 'Ship this initiative' : 'Finish all tasks first'}>
                  <Icon name="rocket" size={13} />Ship it
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="actx-body">
        {view === 'plan'
          ? <PlanTable iid={iid} view="plan" tasks={visible} allTasks={tasks} members={members} workflows={workflows} wfBy={wfBy} canEdit={canEdit} onChanged={load} onOpen={(id) => setOpen(id)} />
          : view === 'list'
            ? <PlanTable iid={iid} view="list" tasks={visible} allTasks={tasks} members={members} workflows={workflows} wfBy={wfBy} canEdit={canEdit} onChanged={load} onOpen={(id) => setOpen(id)} />
            : view === 'table'
              ? <PlanTable iid={iid} view="table" tasks={visible} allTasks={tasks} members={members} workflows={workflows} wfBy={wfBy} canEdit={canEdit} onChanged={load} onOpen={(id) => setOpen(id)} />
              : <BoardView tasks={visible} allTasks={tasks} workflow={selectedWf} wfBy={wfBy} workflows={workflows} canEdit={canEdit} onOpen={(t) => setOpen(t.id)} onTransition={transition} />}
      </div>

    </div>
  );
}

const tagLabel = (tag) => ({ P1: 'Urgent', P2: 'High', P3: 'Medium', P4: 'Low' }[tag] || tag);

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
              <span className="row gap1 faint mono" style={{ alignItems: 'center', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em' }}><Ic k="spark" size={12} /> Chosen solution</span>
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
