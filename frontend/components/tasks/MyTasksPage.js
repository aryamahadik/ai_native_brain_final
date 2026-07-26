'use client';


import { useCallback, useEffect, useMemo, useState } from 'react';
import { getMyTasks, getWorkflows, transitionTask } from '@/lib/actApi';
import { toast } from '@/lib/notify';
import { teamApi } from '@/lib/teamApi';
import {
  FLOW_META, TYPE_ICON, PRIORITY_META, STATUS_LABEL, PHASE_META, PHASE_OF,
  wfColumns, wfLabel, wfPhaseOf, ActAvatar, fmtDate, cardDesc,
} from '@/components/act/util';
import {
  SegmentedControl, Icon,
  Skeleton, Button, EmptyState,
} from '@/components/atmos-ui';
import SectionFilter, { TopBarSearch } from '@/components/common/SectionFilter';
import './mytasks.css';

/* status (7 real Act states) → the 4 board phases. */
const PHASE = {
  todo:     { key: 'todo',     label: 'To Do',       color: 'var(--text-3)' },
  progress: { key: 'progress', label: 'In Progress', color: 'var(--accent)' },
  review:   { key: 'review',   label: 'In Review',   color: 'var(--info)' },
  done:     { key: 'done',     label: 'Done',        color: 'var(--success)' },
};
const PHASE_ORDER = ['todo', 'progress', 'review', 'done'];
/* colorful column icon per phase (mirrors the initiative kanban's .kcol__ico chips). */
const PHASE_ICON = { todo: 'clock', progress: 'spark', review: 'search', done: 'check' };
const STATUS_PHASE = {
  todo: 'todo', in_progress: 'progress',
  in_review: 'review', merged: 'review', verifying: 'review', approved: 'review',
  done: 'done',
};
const GROUPS = { phase: 'Stage', ini: 'Initiative', type: 'Type', pri: 'Priority' };
const PRIO_ORDER = ['critical', 'high', 'medium', 'low'];
/* categorical initiative hues — multi-color IS allowed where the data needs it
   (per-initiative segments), kept muted/premium. */
const INI_PALETTE = ['#5b8266', '#a8576e', '#4a7a9c', '#9c7b4a', '#6a5b9c', '#4a9c8a', '#a86a4a', '#7a7a4a', '#8a5b6a', '#4a8a5b'];
const BUG_COLOR = 'var(--danger)';

/* task helpers */
const phaseOf = (t) => STATUS_PHASE[t.status] || 'todo';
const isDone = (t) => phaseOf(t) === 'done';
const isBug = (t) => t.kind === 'subbug';
const isBlocked = (t) => (t.blocked_by || []).length > 0 && !isDone(t);
const typeMeta = (t) => (isBug(t) ? { label: 'Bug', color: BUG_COLOR } : (FLOW_META[t.flow] || FLOW_META.tech));
const prioMeta = (t) => PRIORITY_META[t.priority] || PRIORITY_META.medium;
const estOf = (t) => Math.round(Number(t.dev_hours || t.devH_ai || 0)) || 0;
const dueOf = (t) => fmtDate((t.sched && t.sched.ends_at) || t.done_day || '');

export default function MyTasksPage({ onOpenTask }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [view, setView] = useState('board');
  const [group, setGroup] = useState('phase');
  /* The type filter DEFAULTS TO ALL. It used to be pinned to `nontech` with no "All types"
     option at all, because each type runs a different WORKFLOW and mixing them leaves no coherent
     stage-column set. The cost was worse than the problem it solved: the dashboard's "My tasks"
     card lists the whole assigned queue, so a tech task shown there was UNREACHABLE on this board
     — click it and you landed on a board that provably did not contain it. With no type selected
     the board falls back to the four universal PHASE columns (see `stageCols`), which every
     workflow maps onto, so a mixed board still renders coherently. */
  const [f, setF] = useState({ ini: '', type: '', pri: '', metric: '' });
  const [q, setQ] = useState('');
  const [members, setMembers] = useState([]);
  /* per-initiative ACTIVE workflows (workflow settings) — they define the stage columns
     for the selected type. Best-effort; falls back to the built-in flows below. */
  const [wfsByIni, setWfsByIni] = useState({});

  const load = useCallback(async () => {
    setErr('');
    try {
      const d = await getMyTasks();
      // a 200 with {ok:false} (e.g. a route/context problem) must surface as an error, not a
      // silent empty queue — otherwise a backend hiccup reads as "you have no tasks".
      if (d && d.ok === false) throw new Error(d.error || 'Could not load your tasks.');
      setData(d || { tasks: [], initiatives: [] });
    } catch (e) { setErr(e.message || 'Could not load your tasks.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);
  // refetch when the tab/window regains focus (a task assigned in Act elsewhere shows up on return)
  useEffect(() => {
    const h = () => { if (document.visibilityState !== 'hidden') load(); };
    window.addEventListener('focus', h);
    return () => window.removeEventListener('focus', h);
  }, [load]);
  // workspace members → the "New task" assignee picker (best-effort; empty = unassigned only)
  useEffect(() => {
    let live = true;
    teamApi.get().then((t) => { if (live) setMembers(t?.members || []); }).catch(() => { if (live) setMembers([]); });
    return () => { live = false; };
  }, []);

  const pool = useMemo(() => (data && data.tasks) || [], [data]);

  /* initiatives present, in first-seen order, coded INI-N (or the real human_id) + a stable colour */
  const iniList = useMemo(() => {
    const order = ((data && data.initiatives) || []).map((x) => x.id);
    const present = [];
    pool.forEach((t) => { const id = t.initiative_id; if (id && present.indexOf(id) < 0) present.push(id); });
    present.sort((a, b) => { let ia = order.indexOf(a); let ib = order.indexOf(b); if (ia < 0) ia = 99; if (ib < 0) ib = 99; return ia - ib; });
    return present.map((id, i) => {
      const it = ((data && data.initiatives) || []).find((x) => x.id === id) || {};
      return { id, name: it.name || id, code: it.human_id || `INI-${i + 1}`, color: INI_PALETTE[i % INI_PALETTE.length] };
    });
  }, [pool, data]);
  const iniInfo = useCallback((id) => iniList.find((x) => x.id === id) || { id, name: id, code: 'INI', color: 'var(--text-3)' }, [iniList]);

  /* fetch each present initiative's ACTIVE workflows (the workflow settings) — best-effort */
  const iniIds = useMemo(() => iniList.map((x) => x.id).join(','), [iniList]);
  useEffect(() => {
    if (!iniIds) return undefined;
    let live = true;
    Promise.all(iniIds.split(',').map((id) => getWorkflows(id)
      .then((r) => [id, (r && r.active) || []])
      .catch(() => [id, []])))
      .then((pairs) => { if (live) setWfsByIni(Object.fromEntries(pairs)); });
    return () => { live = false; };
  }, [iniIds]);

  /* distinct CUSTOM workflows present across my tasks' initiatives — surfaced as their own filter
     options (`wf:<id>`), so a custom workflow appears in the My-Tasks filter exactly like Act. */
  const wfById = useMemo(() => {
    const out = {};
    Object.values(wfsByIni || {}).forEach((list) => (list || []).forEach((w) => { if (w && w.id) out[w.id] = w; }));
    return out;
  }, [wfsByIni]);
  const customWfs = useMemo(
    () => Object.values(wfById).filter((w) => !['tech', 'design', 'nontech'].includes((w.type || '').toLowerCase())),
    [wfById]);

  /* Stage columns for the SELECTED type/workflow, straight from the governing workflows (workflow
     settings) of the initiatives present — ordered union across them, so a custom workflow's
     renamed/extra stages render as their own columns. Falls back to the built-in flow when
     workflows haven't loaded. Bugs ride the tech pipeline when no dedicated bug board exists. */
  const stageCols = useMemo(() => {
    // A specific custom workflow selected (wf:<id>) → its OWN stages are the columns (adaptive, like Act).
    if (f.type && f.type.startsWith('wf:')) {
      const w = wfById[f.type.slice(3)];
      if (w) return wfColumns(w).map((sid) => ({ id: sid, label: wfLabel(w, sid), phase: wfPhaseOf(w, sid) }));
    }
    // No type selected → the board spans every type, so no single workflow's columns apply.
    // Fall back to the four universal phases each workflow's stages map onto (`wfPhaseOf` /
    // `phaseOf`), which `stageBuckets` already routes unknown statuses to.
    if (!f.type) return PHASE_ORDER.map((ph) => ({ id: ph, label: PHASE[ph].label, phase: ph }));
    const tag = f.type;
    const wfs = [];
    iniList.forEach(({ id }) => {
      const act = wfsByIni[id] || [];
      const w = act.find((x) => (x.type || '') === tag)
        || (tag === 'bug' ? act.find((x) => (x.type || '') === 'tech') : null);
      if (w && !wfs.some((x) => x.id === w.id)) wfs.push(w);
    });
    const cols = [];
    wfs.forEach((w) => {
      wfColumns(w).forEach((sid) => {
        if (cols.some((c) => c.id === sid)) return;
        cols.push({ id: sid, label: wfLabel(w, sid), phase: wfPhaseOf(w, sid) });
      });
    });
    if (cols.length) return cols;
    const flow = tag === 'bug' ? 'tech' : tag;
    return ((FLOW_META[flow] || FLOW_META.nontech).columns).map((sid) => (
      { id: sid, label: STATUS_LABEL[sid] || sid, phase: PHASE_OF(sid) }));
  }, [f.type, iniList, wfsByIni, wfById]);

  /* distribute tasks onto the stage columns by exact status; a status the column set doesn't
     know (stale/custom) lands on the column sharing its universal phase, never disappears. */
  const stageBuckets = useCallback((ts) => {
    const by = {};
    stageCols.forEach((c) => { by[c.id] = []; });
    ts.forEach((t) => {
      if (by[t.status]) { by[t.status].push(t); return; }
      const ph = phaseOf(t);
      const home = stageCols.find((c) => c.phase === ph) || stageCols[0];
      if (home) by[home.id].push(t);
    });
    return by;
  }, [stageCols]);

  const METRICS = {
    todo:     { label: 'To do',       test: (t) => phaseOf(t) === 'todo' },
    progress: { label: 'In progress', test: (t) => phaseOf(t) === 'progress' },
    review:   { label: 'In review',   test: (t) => phaseOf(t) === 'review' },
    bugs:     { label: 'Open bugs',   test: (t) => isBug(t) && !isDone(t) },
    done:     { label: 'Done',        test: (t) => isDone(t) },
  };
  const visible = useMemo(() => {
    const ql = q.trim().toLowerCase(); const met = METRICS[f.metric];
    return pool.filter((t) => {
      if (f.ini && t.initiative_id !== f.ini) return false;
      if (f.type && f.type.startsWith('wf:')) { if ((t.workflow_id || '') !== f.type.slice(3)) return false; }
      else if (f.type && (isBug(t) ? 'bug' : t.flow) !== f.type) return false;
      if (f.pri && t.priority !== f.pri) return false;
      if (met && !met.test(t)) return false;
      if (ql) { const hay = `${t.title || ''} ${t.human_id || ''} ${t.task_ref || ''}`.toLowerCase(); if (hay.indexOf(ql) < 0) return false; }
      return true;
    });
  }, [pool, f, q]); // eslint-disable-line

  const cmp = (a, b) => (PHASE_ORDER.indexOf(phaseOf(a)) - PHASE_ORDER.indexOf(phaseOf(b)))
    || (PRIO_ORDER.indexOf(a.priority) - PRIO_ORDER.indexOf(b.priority))
    || String(a.title || '').localeCompare(String(b.title || ''));

  const setFilter = (patch) => setF((s) => ({ ...s, ...patch }));
  const openTask = (t) => onOpenTask && onOpenTask(t.initiative_id, t.id);

  /* ---------- DRAG & DROP — same behaviour as the Act board: drag a card to another stage column
     to move it (transitionTask). Cross-initiative, so we transition directly on the task's own
     initiative (the id is globally unique). Enabled on the STAGE board (group === 'phase'). ---------- */
  const [drag, setDrag] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const [moving, setMoving] = useState(false);
  const PHASE_STATUS = { todo: 'todo', progress: 'in_progress', review: 'in_review', done: 'done' };
  const dragEnabled = group === 'phase';
  const doDrop = async (col) => {
    const t = drag; setDrag(null); setOverCol(null);
    if (!t || moving) return;
    // a workflow-stage column id IS a status; a universal-phase column maps to the canonical status.
    const target = PHASE_STATUS[col.id] || col.id;
    if (!target || target === t.status) return;
    setMoving(true);
    // optimistic — flip the status locally so the card jumps columns instantly
    setData((d) => (d ? { ...d, tasks: (d.tasks || []).map((x) => (x.id === t.id ? { ...x, status: target } : x)) } : d));
    try {
      const r = await transitionTask(t.id, target, true);   // force=true: cross-initiative, skip the legality ceremony
      if (r && r.ok === false) { toast(r.error || 'Could not move the task', { kind: 'warn' }); load(); }
      else { toast(`Moved to ${col.label}`); load(); }
    } catch (e) {
      toast((e && e.message) || 'Could not move the task', { kind: 'error' });
      load();
    } finally { setMoving(false); }
  };


  /* ---------- atoms (mirror the Act board so the look is identical) ---------- */
  const TypeChip = ({ t }) => { const m = typeMeta(t); return <span className="tchip" style={{ '--tc': m.color }}>{m.label}</span>; };
  const PrioTag = ({ t }) => { const m = prioMeta(t); return <span className="prio" title={`Priority · ${m.label}`}><span className="prio__dot" style={{ background: m.color }} />{m.label}</span>; };
  const IniChip = ({ id, full }) => { const x = iniInfo(id); return <span className="spill" title={`${x.code} · ${x.name}`}><span className="spill__dot" style={{ background: x.color }} />{x.code}{full ? ` · ${x.name}` : ''}</span>; };
  const StagePill = ({ t }) => { const p = phaseOf(t); return <span className="spill"><span className="spill__dot" style={{ background: PHASE[p].color }} />{STATUS_LABEL[t.status] || PHASE[p].label}</span>; };
  /* colorful tinted icon chip for a board column header (the initiative kanban .kcol__ico). */
  const ColIco = ({ color, icon }) => (
    <span className="kcol__ico" style={{ color }}>
      <Icon name={icon} size={14} />
    </span>
  );

  /* ---------- board — borderless initiative-kanban look (floating columns, premium cards) ---------- */
  const boardCols = () => {
    const ts = visible;
    if (group === 'ini') return iniList.map((x) => ({ id: x.id, color: x.color, icon: 'star', label: x.code + (x.name ? ` · ${x.name}` : ''), items: ts.filter((t) => t.initiative_id === x.id) }));
    if (group === 'type') return ['tech', 'design', 'nontech', 'bug'].map((k) => ({ id: k, color: k === 'bug' ? BUG_COLOR : FLOW_META[k].color, icon: TYPE_ICON[k], label: k === 'bug' ? 'Bug' : FLOW_META[k].label, items: ts.filter((t) => (isBug(t) ? 'bug' : t.flow) === k) })).filter((c) => c.items.length);
    if (group === 'pri') return PRIO_ORDER.map((p) => ({ id: p, color: PRIORITY_META[p].color, icon: 'flag', label: PRIORITY_META[p].label, items: ts.filter((t) => t.priority === p) })).filter((c) => c.items.length);
    /* Stage = the selected type's WORKFLOW columns (from workflow settings), not a fixed 4-phase split */
    const by = stageBuckets(ts);
    return stageCols.map((c) => ({ id: c.id, color: PHASE_META[c.phase].color, icon: PHASE_ICON[c.phase] || 'clock', label: c.label, items: by[c.id] || [] }));
  };

  /* premium task card — the reference .kcard shell (hairline, soft hover-lift) + task content. */
  const TaskCard = ({ t }) => {
    const byPhase = group === 'phase';
    const canDrag = dragEnabled && !moving;
    return (
      <div className={`kcard mt-tcard${drag && drag.id === t.id ? ' is-drag' : ''}`} role="button" tabIndex={0}
        draggable={canDrag}
        onDragStart={(e) => { try { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; } catch { /* ignore */ } setDrag(t); }}
        onDragEnd={() => { setDrag(null); setOverCol(null); }}
        onClick={() => openTask(t)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTask(t); } }}>
        <div className="mt-tcard__top">
          <span className="mt-tcard__id">{t.human_id || t.task_ref}</span>
          <TypeChip t={t} />
          {isBug(t) && <span className="kb-flag" title="Bug"><Icon name="flag" size={10} /></span>}
          {isBlocked(t) && <span className="kb-block" title="Blocked"><Icon name="link" size={10} /></span>}
          {group !== 'ini' && <><span className="grow" /><IniChip id={t.initiative_id} /></>}
        </div>
        <div className={`mt-tcard__t ${isDone(t) ? 'lst-title--done' : ''}`}>{t.title}</div>
        {/* the DEFINITION — the task's description, clamped to two quiet lines (parity with the
            Act board; style INLINE so a stale CSS chunk can never strip the grey). */}
        {cardDesc(t) ? (
          <div className="kcard__desc" style={{
            fontSize: 11, color: 'var(--text-3)', lineHeight: 1.45,
            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
          }}>{cardDesc(t)}</div>
        ) : null}
        {t.label ? <div className="mt-tcard__labels"><span className="lbl">{t.label}</span></div> : null}
        <div className="mt-tcard__foot">
          <PrioTag t={t} />
          {estOf(t) ? <span className="mt-tcard__est"><Icon name="clock" size={10} />{estOf(t)}h</span> : null}
          <span className="grow" />
          {byPhase
            ? (dueOf(t) ? <span className="mt-tcard__due mono">{dueOf(t)}</span> : (t.assignee?.id ? <ActAvatar person={t.assignee} size={20} /> : null))
            : <StagePill t={t} />}
        </div>
      </div>
    );
  };

  const Board = () => {
    if (!visible.length) return <Empty />;
    return (
      <div className={`kanban mt-kanban${drag ? ' is-dragging' : ''}`}>
        {boardCols().map((col) => {
          const items = col.items.slice().sort(cmp);
          const isOver = dragEnabled && overCol === col.id;
          return (
            <div className={`kcol mt-kcol${isOver ? ' is-over' : ''}`} key={col.id}
              onDragOver={dragEnabled ? (e) => { e.preventDefault(); if (drag && overCol !== col.id) setOverCol(col.id); } : undefined}
              onDragLeave={dragEnabled ? (e) => { if (overCol === col.id && !e.currentTarget.contains(e.relatedTarget)) setOverCol(null); } : undefined}
              onDrop={dragEnabled ? () => doDrop(col) : undefined}>
              <div className="kcol__head">
                <ColIco color={col.color} icon={col.icon} />
                <span className="kcol__name" title={col.label}>{col.label}</span>
                <span className="kcol__n">{items.length}</span>
              </div>
              <div className="mt-kcol__body">
                {items.length
                  ? items.map((t) => <TaskCard key={t.id} t={t} />)
                  : <div className="mt-kcol__empty faint">None</div>}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  /* ---------- list ---------- */
  const List = () => {
    if (!visible.length) return <Empty />;
    let groups;
    if (group === 'ini') groups = iniList.map((x) => [<IniChip key={x.id} id={x.id} full />, visible.filter((t) => t.initiative_id === x.id), x.color]).filter((g) => g[1].length);
    else if (group === 'type') groups = ['tech', 'design', 'nontech', 'bug'].map((k) => [k === 'bug' ? 'Bug' : FLOW_META[k].label, visible.filter((t) => (isBug(t) ? 'bug' : t.flow) === k), (k === 'bug' ? BUG_COLOR : FLOW_META[k].color)]).filter((g) => g[1].length);
    else if (group === 'pri') groups = PRIO_ORDER.map((p) => [PRIORITY_META[p].label, visible.filter((t) => t.priority === p), PRIORITY_META[p].color]).filter((g) => g[1].length);
    else {
      const by = stageBuckets(visible);
      groups = stageCols.map((c) => [c.label, by[c.id] || [], PHASE_META[c.phase].color]).filter((g) => g[1].length);
    }
    return (
      <div className="lst">
        <div className="lst-head"><span className="lst-c-title">Task</span><span className="lst-c-as">Initiative</span><span className="lst-c-pri">Priority</span><span className="lst-c-st">Stage</span><span className="lst-c-est">Est</span><span className="lst-c-due">Due</span></div>
        {groups.map((g, i) => {
          const rows = g[1].slice().sort(cmp); const doneN = rows.filter(isDone).length;
          return (
            <div className="lst-group" key={i}>
              <div className="lst-group__h"><span className="lst-group__dot" style={{ background: g[2] }} /><span className="lst-group__t">{g[0]}</span><span className="lst-group__n">{rows.length}</span><span className="lst-group__pct faint mono">{doneN}/{rows.length} done</span></div>
              {rows.map((t) => (
                <div className="lst-row" role="button" tabIndex={0} key={t.id} onClick={() => openTask(t)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTask(t); } }}>
                  <span className="lst-c-title"><span className="lst-id">{t.human_id || t.task_ref}</span><TypeChip t={t} /><span className={`lst-title ${isDone(t) ? 'lst-title--done' : ''}`}>{isBug(t) && <span className="kb-flag"><Icon name="flag" size={10} /></span>} {t.title}</span>{isBlocked(t) && <span className="lst-blk" title="Blocked"><Icon name="link" size={11} /></span>}</span>
                  <span className="lst-c-as"><IniChip id={t.initiative_id} /></span>
                  <span className="lst-c-pri"><PrioTag t={t} /></span><span className="lst-c-st"><StagePill t={t} /></span><span className="lst-c-est mono">{estOf(t)}h</span><span className="lst-c-due mono">{dueOf(t) || '—'}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    );
  };

  /* ---------- table ---------- */
  const Table = () => {
    if (!visible.length) return <Empty />;
    const rows = visible.slice().sort(cmp);
    return (
      <div className="atbl"><table>
        <thead><tr><th>ID</th><th>Task</th><th>Initiative</th><th>Type</th><th>Priority</th><th>Stage</th><th className="ar">Est</th><th className="ar">Due</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} onClick={() => openTask(t)} style={{ cursor: 'pointer' }}>
              <td className="mono atbl-id">{t.human_id || t.task_ref}</td>
              <td className="atbl-t">{isBug(t) && <span className="kb-flag"><Icon name="flag" size={10} /></span>} <span className={isDone(t) ? 'lst-title--done' : ''}>{t.title}</span></td>
              <td><IniChip id={t.initiative_id} /></td><td><TypeChip t={t} /></td><td><PrioTag t={t} /></td><td><StagePill t={t} /></td>
              <td className="ar mono">{estOf(t)}h</td><td className="ar mono">{dueOf(t) || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    );
  };

  const Empty = () => (
    !pool.length
      ? (
        <EmptyState icon="check" title="No tasks assigned to you">
          Nothing is on your plate yet. Open an initiative’s <b>Act</b> board and assign yourself a task — it’ll appear here.
        </EmptyState>
      )
      : (
        <div className="actx-empty"><div className="actx-empty__i"><Icon name="search" size={22} /></div><h3>Nothing here</h3><p className="muted">No tasks match — adjust the filters or clear the search.</p></div>
      )
  );

  /* ---------- render ---------- */
  if (loading) return (
    <div className="view__pad view__pad--wide" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* header */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Skeleton width={130} height={10} />
        <Skeleton width={210} height={26} />
        <Skeleton width={300} height={12} />
      </div>
      {/* view + filter toolbar */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {[...Array(4)].map((_, i) => <Skeleton key={i} width={94} height={30} />)}
      </div>
      {/* task rows */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
        {[...Array(8)].map((_, i) => <Skeleton key={i} height={46} />)}
      </div>
    </div>
  );
  if (err) return (
    <div className="view__pad">
      <EmptyState icon="bolt" title="Couldn’t load your tasks">
        <p className="muted">{err}</p>
        <div style={{ marginTop: 10 }}><Button variant="ghost" onClick={load} icon="refresh">Retry</Button></div>
      </EmptyState>
    </div>
  );

  /* The Table view was removed from the switch (2026-07-21). `view` is local state that only
     ever starts at 'board' and is set by the segmented control, so this branch is now
     unreachable — the <Table> component is kept intact so restoring it is a one-line change. */
  const body = view === 'list' ? <List /> : view === 'table' ? <Table /> : <Board />;

  /* KPI accent colours (mirror the reference KPI_COLOR). */
  const KPI_COLOR = { total: 'var(--accent)', progress: 'var(--accent)', review: 'var(--info)', bugs: 'var(--danger)', done: 'var(--success)' };
  /* clicking a KPI jumps to a filtered List (mirrors the reference kpiClick). */
  const kpiClick = (key) => {
    if (key === 'total') { setFilter({ metric: '' }); setView('list'); return; }
    setF((s) => ({ ...s, metric: s.metric === key ? '' : key })); setView('list');
  };
  const kpiCell = (key, label, value) => {
    const on = key !== 'total' && f.metric === key;
    return (
      <button type="button" className={`actx-kpi actx-kpi--btn ${on ? 'is-on' : ''}`} data-kpi={key}
        style={{ '--kc': KPI_COLOR[key] || 'var(--text-strong)' }} title={`Show ${label.toLowerCase()} in a list`}
        onClick={() => kpiClick(key)}>
        <div className="actx-kpi__l">{label}</div>
        <div className="actx-kpi__v">{value}</div>
      </button>
    );
  };

  return (
    <div className="split" data-tasks style={{ minHeight: 'calc(var(--shell-h) - var(--topbar-h))', overflow: 'visible' }}>
      {/* The "MINE / By initiative" left rail was removed (2026-07-21) — every entry in it was a
          FILTER, and filters now live in the header's Filter dropdown (Initiative row), exactly
          like Initiatives. The task search moved to the breadcrumb bar for the same reason. */}
      <TopBarSearch value={q} onChange={setQ} placeholder="Search tasks…" ariaLabel="Search tasks" />

      {/* main — override .dbody's max-width:1320 so the board (view__pad--wide) fills the screen
          instead of leaving a right-side void on wide displays. */}
      <div className="dbody" style={{ flex: 1, minHeight: 0, maxWidth: 'none' }}>
        <div className="view__pad view__pad--wide" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, paddingBottom: 0 }}>
          <div className="phead" style={{ flex: 'none' }}>
            <div className="phead__title">
              <h1>My tasks</h1>
            </div>
            <div className="row gap2">
              <SegmentedControl
                box
                value={view}
                onChange={setView}
                options={[
                  { value: 'board', label: 'Board', icon: 'grid' },
                  { value: 'list', label: 'List', icon: 'card' },
                ]}
              />
              <SectionFilter
                ariaLabel="Filter tasks"
                rows={[
                  { key: 'ini', label: 'Initiative', value: f.ini, allValue: '', search: true,
                    onChange: (v) => setFilter({ ini: v }),
                    options: [{ value: '', label: 'All initiatives', count: pool.length },
                      ...iniList.map((x) => ({ value: x.id, label: `${x.code} · ${x.name}`,
                        count: pool.filter((t) => t.initiative_id === x.id).length }))] },
                  /* "All types" is the default — picking one narrows to that type's own workflow
                     columns; leaving it shows the whole queue on the universal phase columns. */
                  { key: 'type', label: 'Type', value: f.type, allValue: '',
                    onChange: (v) => setFilter({ type: v }),
                    options: [{ value: '', label: 'All types', count: pool.length },
                      ...Object.entries(FLOW_META).map(([k, m]) => ({ value: k, label: m.label,
                        count: pool.filter((t) => !isBug(t) && t.flow === k).length })),
                      { value: 'bug', label: 'Bug', count: pool.filter(isBug).length },
                      /* custom workflows present across my initiatives — selecting one shows ITS
                         adaptive stage columns (same as the Act board's workflow selector). */
                      ...customWfs.map((w) => ({ value: `wf:${w.id}`, label: w.name || 'Custom workflow',
                        count: pool.filter((t) => (t.workflow_id || '') === w.id).length }))] },
                  { key: 'pri', label: 'Priority', value: f.pri, allValue: '',
                    onChange: (v) => setFilter({ pri: v }),
                    options: [{ value: '', label: 'All priorities' },
                      ...Object.entries(PRIORITY_META).map(([k, m]) => ({ value: k, label: m.label }))] },
                  { key: 'metric', label: 'Status', value: f.metric, allValue: '',
                    onChange: (v) => setFilter({ metric: v }),
                    options: [{ value: '', label: 'All statuses' },
                      ...Object.entries(METRICS).map(([k, m]) => ({ value: k, label: m.label }))] },
                  /* Grouping is not a filter, but it belongs with them in one control — it never
                     counts toward the active badge because its "all" value IS the default. */
                  { key: 'group', label: 'Group by', value: group, allValue: 'phase',
                    onChange: setGroup,
                    options: Object.entries(GROUPS).map(([k, label]) => ({ value: k, label })) },
                ]}
                onReset={() => { setQ(''); setGroup('phase'); }}
              />
            </div>
          </div>

          {/* The whole toolbar row is gone (2026-07-21): filters → the header Filter dropdown,
              search → the breadcrumb bar, and the Board/List/Table switch → the header's
              top-right beside Filter. Nothing was left on the row to justify it. */}
          <div className="actx mt-actx" style={{ flex: 1, minHeight: 0 }}>
            <div className="actx-body">
              {body}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
