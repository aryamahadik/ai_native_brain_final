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
import FilterBar from './FilterBar';
import { FLOW_META, childrenOf, isClosed } from './util';

const VIEWS = [
  { k: 'gantt', label: 'Gantt', ic: 'gantt' },
  { k: 'plan', label: 'Queue', ic: 'rings' },
  { k: 'board', label: 'Board', ic: 'board' },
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

export default function ActTab({ data, members = [], onInitiativeUpdated, selectedTaskId = null }) {
  const iid = data.id;
  const [cock, setCock] = useState(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState('gantt');
  const [flow, setFlow] = useState('tech');
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState({});
  const [computing, setComputing] = useState(false);
  const mounted = useRef(true);
  const openedTaskRef = useRef(null);   // deep-link: open a specific task's drawer once (My tasks → Act)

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
  const compute = async () => {
    setComputing(true);
    try { await api.schedule(iid); toast('Schedule recomputed.'); load(); } catch (e) { toast(e.message); } finally { setComputing(false); }
  };
  const addTask = async () => {
    try { const r = await api.createTasks(iid, [{ title: 'New task', flow: flow || 'tech', dev_hours: 4 }]); load(); const nt = (r.tasks || []).slice(-1)[0]; if (nt) setOpen(nt.id); } catch (e) { toast(e.message); }
  };

  const rl = cock.rollup || {};
  const g = cock.gantt || {};
  return (
    <div className="act-shell">
      {(rl.state === 'red' || (rl.critical_chain || []).length > 0) && (
        <div className="act-banner act-banner--red">
          <Ic k="flag" size={15} fill />
          <div className="act-banner-txt">
            <b>Initiative ships ~{rl.overrun_days || 0} day{rl.overrun_days === 1 ? '' : 's'} late.</b>
            {(rl.critical_chain || []).length > 0 && <span className="act-banner-chain"> Critical chain: {rl.critical_chain.map((c) => `${c.ref} ${c.cause || ''}`.trim()).join(' → ')}</span>}
          </div>
        </div>
      )}

      <CockpitStrip rl={rl} g={g} computing={computing} onShip={launch} />

      {sel ? (
        <TaskDrawer iid={iid} task={sel} tasks={tasks} members={members} onClose={() => setOpen(null)}
          onChanged={(closed) => { if (closed) setOpen(null); load(); }} />
      ) : (
      <div className="act-cockpit act-cockpit--full">
        <div className="act-main">
          <div className="act-toolbar">
            <div className="act-views">
              {VIEWS.map((v) => (
                <button key={v.k} className={`act-vtab${view === v.k ? ' on' : ''}`} onClick={() => setView(v.k)}>
                  <Ic k={v.ic} size={14} /> {v.label}</button>
              ))}
            </div>
            <span className="act-tb-spacer" />
            <button className="act-compute" onClick={compute} disabled={computing}>
              <Ic k="spark" size={14} /> {computing ? 'Computing…' : 'Compute'}</button>
            <button className="act-add act-add--accent" onClick={addTask}><Ic k="plus" size={14} /> Add task</button>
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
            {view === 'gantt' && <GanttView gantt={cock.gantt} tasks={filtered} allTasks={tasks} rollup={rl} regionWarning={cock.region_warning} onOpen={(t) => setOpen(t.id)} />}
            {view === 'triage' && <TriageView />}
          </div>
        </div>
      </div>

      )}
    </div>
  );
}

// v7 cockpit stat strip — DONE · AT-RISK · OPEN-BUGS · TARGET-SHIP · % ring + Ship-it
function CockpitStrip({ rl, g, onShip }) {
  const total = rl.total || (g.rows || []).length || 0;
  const done = (rl.counts || {}).done || 0;
  const atRisk = g.at_risk_count != null ? g.at_risk_count : (rl.at_risk || 0);
  const bugs = rl.open_bugs || 0;
  const target = g.target_day != null ? `D${g.target_day}` : '—';
  const pct = total ? Math.round((done / total) * 100) : 0;
  const canShip = bugs === 0 && done === total && total > 0;
  return (
    <div className="act-cstrip">
      <Cell label="Done" value={`${done}/${total}`} />
      <Cell label="At risk" value={atRisk} mod={atRisk > 0 ? 'risk' : ''} />
      <Cell label="Open bugs" value={bugs} mod={bugs > 0 ? 'risk' : ''} />
      <Cell label="Target ship" value={target} />
      <div className="act-cstrip-cell act-cstrip-cell--ship">
        <Ring pct={pct} />
        <div className="act-cstrip-shipinfo">
          <div className="act-cstrip-pct"><b>{pct}%</b> <span>complete</span></div>
          <div className="act-cstrip-gate">{canShip ? 'ready to ship' : `ship gate: ${bugs ? `${bugs} open bug${bugs === 1 ? '' : 's'}` : 'no open children'}`}</div>
        </div>
        <button className={`act-ship${canShip ? ' act-ship--ready' : ''}`} onClick={onShip} title={canShip ? 'Ship this initiative' : 'Finish all tasks first'}>
          <Ic k="rocket" size={14} /> Ship it</button>
      </div>
    </div>
  );
}
function Cell({ label, value, mod }) {
  return (
    <div className="act-cstrip-cell">
      <span className="act-cstrip-l">{label}</span>
      <span className={`act-cstrip-v${mod ? ` act-cstrip-v--${mod}` : ''}`}>{value}</span>
    </div>
  );
}
function Ring({ pct }) {
  const r = 17, c = 2 * Math.PI * r, off = c * (1 - (pct || 0) / 100);
  return (
    <svg className="act-cstrip-ring" width="42" height="42" viewBox="0 0 42 42">
      <circle cx="21" cy="21" r={r} fill="none" stroke="var(--hairline)" strokeWidth="3.5" />
      <circle cx="21" cy="21" r={r} fill="none" stroke="var(--accent)" strokeWidth="3.5" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={off} transform="rotate(-90 21 21)" />
    </svg>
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
