// Act tab — the per-initiative execution cockpit. A DECIDED initiative's chosen solution becomes scheduled,
// executable work: Launcher → BuildWizard → PlanTable → Board / Gantt / Triage, with the plan-settings bar,
// filters, a live rollup rail + red critical-chain banner, and the auto-bug loop running underneath. The
// incoming git/Sentry wire is open (driveable from the task drawer's simulate controls).
import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { toast } from '@/lib/notify';
import { updateInitiative } from '@/lib/initiativesApi';
import { Ic } from './icons';
import api from '@/lib/actApi';
import BuildWizard from './BuildWizard';
import PlanTable from './PlanTable';
import BoardView from './BoardView';
import GanttView from './GanttView';
import TriageView from './TriageView';
import TaskDrawer from './TaskDrawer';
import RollupRail from './RollupRail';
import MetaBar from './MetaBar';
import FilterBar from './FilterBar';
import { FLOW_META, childrenOf, isClosed } from './util';

const VIEWS = [
  { k: 'plan', label: 'Plan', ic: 'edit' },
  { k: 'board', label: 'Board', ic: 'board' },
  { k: 'gantt', label: 'Gantt', ic: 'gantt' },
  { k: 'triage', label: 'Triage', ic: 'bug' },
];

function matchTop(t, tasks, f) {
  if (f.assignee && (t.assignee?.id || '__un') !== f.assignee) return false;
  if (f.flow && t.flow !== f.flow) return false;
  if (f.status && t.status !== f.status) return false;
  if (f.blocked && !((t.blocked_by || []).length > 0 || (t.cross_flags || []).includes('blocked') || (t.cross_flags || []).includes('blocked_in_progress'))) return false;
  if (f.openBug && !childrenOf(t.id, tasks).some((k) => k.kind === 'subbug' && !isClosed(k))) return false;
  return true;
}

export default function ActTab({ data, members = [], onInitiativeUpdated }) {
  const iid = data.id;
  const [cock, setCock] = useState(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState('gantt');
  const [flow, setFlow] = useState('tech');
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState({});
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try { const c = await api.getCockpit(iid); if (mounted.current) setCock(c); }
    catch (e) { if (mounted.current) setErr(e.message); }
  }, [iid]);

  useEffect(() => { mounted.current = true; load(); return () => { mounted.current = false; }; }, [load]);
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

  const tasks = cock?.tasks || [];
  const filtered = useMemo(() => {
    const active = filter.assignee || filter.flow || filter.status || filter.openBug || filter.blocked;
    if (!active) return tasks;
    const topOk = new Set(tasks.filter((t) => !t.parent_id && matchTop(t, tasks, filter)).map((t) => t.id));
    return tasks.filter((t) => (!t.parent_id ? topOk.has(t.id) : topOk.has(t.root_id) || topOk.has(t.parent_id)));
  }, [tasks, filter]);

  if (err) return <div className="act-empty" role="alert">Couldn’t load Act — {err}</div>;
  if (!cock) return <div className="act-wrap"><div className="act-skel" /><div className="act-skel" /><div className="act-skel" /></div>;

  const sel = open ? tasks.find((t) => t.id === open) : null;

  if (!cock.started) return <Launcher iid={iid} cock={cock} onStarted={load} />;
  if (tasks.length === 0) {
    return <div className="act-wrap"><BuildWizard iid={iid} solution={cock.solution} onCreated={() => { setView('plan'); load(); }} /></div>;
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
    <div className="act-shell">
      {rl.state === 'red' && (
        <div className="act-banner act-banner--red">
          <Ic k="warn" size={16} />
          <div className="act-banner-txt">
            <b>{rl.overrun_days || 0} day{rl.overrun_days === 1 ? '' : 's'} past target.</b>
            {(rl.critical_chain || []).length > 0 && <span> Critical chain: {rl.critical_chain.map((c) => c.ref).join(' → ')}</span>}
          </div>
          <button className="act-banner-act" onClick={() => setView('gantt')}>See the Gantt</button>
        </div>
      )}

      <MetaBar iid={iid} meta={cock.meta} rollup={rl} onChanged={load} />

      <div className="act-cockpit">
        <div className="act-main">
          <div className="act-toolbar">
            <div className="act-views">
              {VIEWS.map((v) => (
                <button key={v.k} className={`act-vtab${view === v.k ? ' on' : ''}`} onClick={() => setView(v.k)}>
                  <Ic k={v.ic} size={14} /> {v.label}</button>
              ))}
            </div>
            <span className="act-tb-spacer" />
            <button className="act-add" onClick={addTask}><Ic k="plus" size={14} /> Task</button>
          </div>
          {(view === 'board' || view === 'gantt') && (
            <div className="act-toolbar act-toolbar--sub">
              {view === 'board' && (
                <div className="act-flowsel">
                  {Object.keys(FLOW_META).map((ff) => (
                    <button key={ff} className={`act-flowtab${flow === ff ? ' on' : ''}`} onClick={() => setFlow(ff)}
                      style={flow === ff ? { color: FLOW_META[ff].color, borderColor: FLOW_META[ff].color } : undefined}>{FLOW_META[ff].label}</button>
                  ))}
                </div>
              )}
              <FilterBar tasks={tasks} members={members} value={filter} onChange={setFilter} />
            </div>
          )}

          <div className="act-viewbody">
            {view === 'plan' && <PlanTable iid={iid} tasks={tasks} members={members} onChanged={load} onComputed={() => { setView('gantt'); load(); }} />}
            {view === 'board' && <BoardView tasks={filtered} allTasks={tasks} flow={flow} onOpen={(t) => setOpen(t.id)} onTransition={transition} />}
            {view === 'gantt' && <GanttView tasks={filtered} allTasks={tasks} rollup={rl} regionWarning={cock.region_warning} onOpen={(t) => setOpen(t.id)} />}
            {view === 'triage' && <TriageView />}
          </div>
        </div>

        <RollupRail rollup={rl} tasks={tasks} meta={cock.meta} onLaunch={launch} onJump={() => setView('gantt')} />
      </div>

      {sel && <TaskDrawer task={sel} tasks={tasks} members={members} onClose={() => setOpen(null)}
        onChanged={(closed) => { if (closed) setOpen(null); load(); }} />}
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
    <div className="act-wrap">
      <div className="act-launch-card">
        <div className="act-launch-glow" />
        <div className="act-eyebrow"><Ic k="rocket" size={13} /> Act — turn the decision into work</div>
        {ready ? (
          <>
            <h2 className="act-launch-title">Plan the chosen solution</h2>
            <div className="act-launch-sol">
              <span className="act-launch-sol-lbl"><Ic k="spark" size={12} /> Chosen solution</span>
              <p className="act-launch-sol-text">{sol.statement}</p>
              {sol.detail && <p className="act-launch-sol-detail">{sol.detail}</p>}
            </div>
            <div className="act-launch-steps">
              {['AI drafts the tasks', 'You set hours & owners', 'The Gantt schedules itself', 'Auto-bug loop watches every Tech task'].map((s, i) => (
                <span key={i} className="act-launch-step"><span className="act-launch-stepn">{i + 1}</span> {s}</span>
              ))}
            </div>
            <button className="act-primary act-primary--lg" disabled={busy} onClick={start}>
              {busy ? 'Starting…' : 'Plan this solution →'}</button>
          </>
        ) : (
          <>
            <h2 className="act-launch-title">No solution chosen yet</h2>
            <p className="act-launch-blurb">Head to <b>Decide</b> and pick a solution to act on. Act turns that chosen solution into scheduled work.{stage ? ` (Current stage: ${stage}.)` : ''}</p>
          </>
        )}
      </div>
    </div>
  );
}
