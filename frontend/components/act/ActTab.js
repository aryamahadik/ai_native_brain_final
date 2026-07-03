import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { toast } from '@/lib/notify';
import { updateInitiative } from '@/lib/initiativesApi';
import { Ic } from './icons';
import api from '@/lib/actApi';
import BuildWizard from './BuildWizard';
import PlanTable from './PlanTable';
import BoardView from './BoardView';
import TaskDrawer from './TaskDrawer';
import FilterBar from './FilterBar';
import { FLOW_META, childrenOf, isClosed } from './util';
import { Button, KPIs, KPI, Ring, EmptyState, SegmentedControl, Skeleton } from '@/components/atmos-ui';

// Simplified Act: a task board (kanban) + a list — no Gantt/scheduler. Tasks are created,
// assigned, and moved through stages live; there is no auto-scheduling.
const VIEWS = [
  { k: 'board', label: 'Board', ic: 'board' },
  { k: 'plan', label: 'List', ic: 'rings' },
];

function matchTop(t, tasks, f) {
  if (f.assignee && (t.assignee?.id || '__un') !== f.assignee) return false;
  if (f.flow && t.flow !== f.flow) return false;
  if (f.status && t.status !== f.status) return false;
  if (f.blocked && !((t.blocked_by || []).length > 0 || (t.cross_flags || []).includes('blocked') || (t.cross_flags || []).includes('blocked_in_progress'))) return false;
  if (f.openBug && !childrenOf(t.id, tasks).some((k) => k.kind === 'subbug' && !isClosed(k))) return false;
  return true;
}

export default function ActTab({ data, members = [], onInitiativeUpdated, selectedTaskId = null }) {
  const iid = data.id;
  const [cock, setCock] = useState(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState('board');
  const [flow, setFlow] = useState('tech');
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState({});
  const mounted = useRef(true);
  const openedTaskRef = useRef(null);   // deep-link: open a specific task's drawer once (My tasks → Act)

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

  const tasks = cock?.tasks || [];
  const filtered = useMemo(() => {
    const active = filter.assignee || filter.flow || filter.status || filter.openBug || filter.blocked;
    if (!active) return tasks;
    const topOk = new Set(tasks.filter((t) => !t.parent_id && matchTop(t, tasks, filter)).map((t) => t.id));
    return tasks.filter((t) => (!t.parent_id ? topOk.has(t.id) : topOk.has(t.root_id) || topOk.has(t.parent_id)));
  }, [tasks, filter]);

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

  if (!cock.started) return <Launcher iid={iid} cock={cock} onStarted={load} />;
  if (tasks.length === 0) {
    return (
      <div className="card card--pad">
        <BuildWizard iid={iid} solution={cock.solution} onCreated={() => { setView('plan'); load(); }} />
      </div>
    );
  }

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
    try { const r = await api.transitionTask(tid, to); if (!r.ok) toast((r.events || []).map((e) => e.reason).filter(Boolean)[0] || 'Move not allowed'); load(); }
    catch (e) { toast(e.message); }
  };
  const addTask = async () => {
    try { const r = await api.createTasks(iid, [{ title: 'New task', flow: flow || 'tech', dev_hours: 4 }]); load(); const nt = (r.tasks || []).slice(-1)[0]; if (nt) setOpen(nt.id); } catch (e) { toast(e.message); }
  };

  const rl = cock.rollup || {};
  return (
    <div className="col gap3">
      <CockpitStrip rl={rl} onShip={launch} />

      {sel ? (
        <TaskDrawer iid={iid} task={sel} tasks={tasks} members={members} onClose={() => setOpen(null)}
          onChanged={(closed) => { if (closed) setOpen(null); load(); }} />
      ) : (
      <div className="card card--pad">
        <div className="col gap3">
          <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="seg seg--box" role="tablist">
              {VIEWS.map((v) => (
                <button key={v.k} type="button" role="tab" aria-selected={view === v.k}
                  className={`seg__item${view === v.k ? ' seg__item--active' : ''}`}
                  onClick={() => setView(v.k)}>
                  <Ic k={v.ic} size={13} /> {v.label}</button>
              ))}
            </div>
            <span className="grow" />
            <Button size="sm" variant="accent" icon="plus" onClick={addTask}>Add task</Button>
          </div>
          {view === 'board' && (
            <div className="col gap2">
              {view === 'board' && (
                <div className="seg" role="tablist">
                  {Object.keys(FLOW_META).map((ff) => (
                    <button key={ff} type="button" role="tab" aria-selected={flow === ff}
                      className={`seg__item${flow === ff ? ' seg__item--active' : ''}`}
                      onClick={() => setFlow(ff)}>
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: FLOW_META[ff].color, display: 'inline-block', marginRight: 5 }} /> {FLOW_META[ff].label}</button>
                  ))}
                </div>
              )}
              <FilterBar tasks={tasks} members={members} value={filter} onChange={setFilter} />
            </div>
          )}

          <div>
            {view === 'plan' && <PlanTable iid={iid} tasks={tasks} members={members} onChanged={load} onComputed={() => { setView('board'); load(); }} />}
            {view === 'board' && <BoardView tasks={filtered} allTasks={tasks} flow={flow} onOpen={(t) => setOpen(t.id)} onTransition={transition} />}
          </div>
        </div>
      </div>

      )}
    </div>
  );
}

// v7 cockpit stat strip — KPIs (DONE · AT-RISK · OPEN-BUGS · TARGET-SHIP · COMPLETION%) + a progress Ring
// and the Ship-it CTA. The completion % is the ONE accent number (KPI hero); Ship goes accent only when ready.
function CockpitStrip({ rl, onShip }) {
  const total = rl.total || 0;
  const counts = rl.counts || {};
  const done = counts.done || 0;
  const inProgress = counts.in_progress || counts.progress || 0;
  const blocked = counts.blocked || 0;
  const bugs = rl.open_bugs || 0;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const canShip = bugs === 0 && done === total && total > 0;
  return (
    <div className="card card--pad row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
      <KPIs items={[
        { label: 'Completion', value: `${pct}%`, accent: true, sub: <span className="row gap2" style={{ alignItems: 'center' }}><Ring value={pct / 100} size={22} stroke={3} /> {done}/{total} done</span> },
        { label: 'Tasks', value: total },
        { label: 'In progress', value: inProgress },
        { label: 'Blocked', value: blocked, sub: blocked > 0 ? <span style={{ color: 'var(--warn)', fontSize: 'var(--t-xs)' }}>blocked</span> : null },
        { label: 'Open bugs', value: bugs, sub: bugs > 0 ? <span style={{ color: 'var(--danger)', fontSize: 'var(--t-xs)' }}>open</span> : null },
      ]} />
      <div className="row gap2" style={{ alignItems: 'center' }}>
        <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{canShip ? 'ready to ship' : `ship gate: ${bugs ? `${bugs} open bug${bugs === 1 ? '' : 's'}` : 'no open children'}`}</span>
        <Button variant={canShip ? 'accent' : 'primary'} pill icon="rocket" disabled={!canShip} onClick={onShip}
          title={canShip ? 'Ship this initiative' : 'Finish all tasks first'}>Ship it</Button>
      </div>
    </div>
  );
}

function Launcher({ iid, cock, onStarted }) {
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
            <Button variant="accent" size="lg" pill iconRight="arrowR" disabled={busy} onClick={start}>
              {busy ? 'Starting…' : 'Plan this solution'}</Button>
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
