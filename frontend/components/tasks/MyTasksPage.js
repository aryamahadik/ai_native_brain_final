'use client';


import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getMyTasks } from '@/lib/actApi';
import { teamApi } from '@/lib/teamApi';
import { FLOW_META, TYPE_ICON, PRIORITY_META, STATUS_LABEL, ActAvatar, fmtDate } from '@/components/act/util';
import {
  SubnavShell, SubnavGroup, SubItem, SegmentedControl, Search, Icon,
  Skeleton, Button, EmptyState, useMenu,
} from '@/components/atmos-ui';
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
  const [f, setF] = useState({ ini: '', type: '', pri: '', metric: '' });
  const [q, setQ] = useState('');
  const [members, setMembers] = useState([]);
  const openMenu = useMenu();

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

  const me = (data && data.me) || {};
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
      if (f.type && (isBug(t) ? 'bug' : t.flow) !== f.type) return false;
      if (f.pri && t.priority !== f.pri) return false;
      if (met && !met.test(t)) return false;
      if (ql) { const hay = `${t.title || ''} ${t.human_id || ''} ${t.task_ref || ''}`.toLowerCase(); if (hay.indexOf(ql) < 0) return false; }
      return true;
    });
  }, [pool, f, q]); // eslint-disable-line

  const counts = useMemo(() => {
    const n = (fn) => pool.filter(fn).length;
    const total = pool.length; const done = n(isDone);
    return { total, done, progress: n((t) => phaseOf(t) === 'progress'), review: n((t) => phaseOf(t) === 'review'),
      bugs: n((t) => isBug(t) && !isDone(t)), pct: total ? Math.round((done / total) * 100) : 0 };
  }, [pool]);

  const cmp = (a, b) => (PHASE_ORDER.indexOf(phaseOf(a)) - PHASE_ORDER.indexOf(phaseOf(b)))
    || (PRIO_ORDER.indexOf(a.priority) - PRIO_ORDER.indexOf(b.priority))
    || String(a.title || '').localeCompare(String(b.title || ''));

  const anyFilter = f.ini || f.type || f.pri || f.metric || q;
  const setFilter = (patch) => setF((s) => ({ ...s, ...patch }));
  const openTask = (t) => onOpenTask && onOpenTask(t.initiative_id, t.id);

  /* ---------- filter menu openers (atmos Menu popovers) ---------- */
  const iniBtn = useRef(null);
  const typeBtn = useRef(null);
  const priBtn = useRef(null);
  const groupBtn = useRef(null);
  const statusBtn = useRef(null);

  const openIniMenu = (e) => openMenu(e.currentTarget, [
    { label: 'All initiatives', selected: !f.ini, onClick: () => setFilter({ ini: '' }) }, { sep: true },
    ...iniList.map((x) => ({ label: `${x.code} · ${x.name}`, sub: `${pool.filter((t) => t.initiative_id === x.id).length}`, dot: x.color, selected: f.ini === x.id, onClick: () => setFilter({ ini: x.id }) })),
  ]);
  const openTypeMenu = (e) => openMenu(e.currentTarget, [
    { label: 'All types', selected: !f.type, onClick: () => setFilter({ type: '' }) }, { sep: true },
    ...['tech', 'design', 'nontech', 'bug'].map((k) => ({ label: k === 'bug' ? 'Bug' : FLOW_META[k].label, icon: TYPE_ICON[k], selected: f.type === k, onClick: () => setFilter({ type: k }) })),
  ]);
  const openPriMenu = (e) => openMenu(e.currentTarget, [
    { label: 'All priorities', selected: !f.pri, onClick: () => setFilter({ pri: '' }) }, { sep: true },
    ...PRIO_ORDER.map((p) => ({ label: PRIORITY_META[p].label, dot: PRIORITY_META[p].color, selected: f.pri === p, onClick: () => setFilter({ pri: p }) })),
  ]);
  const openGroupMenu = (e) => openMenu(e.currentTarget, Object.keys(GROUPS).map((k) => ({ label: GROUPS[k], selected: group === k, onClick: () => setGroup(k) })));
  const openStatusMenu = (e) => openMenu(e.currentTarget, [
    { label: 'All statuses', selected: !f.metric, onClick: () => setFilter({ metric: '' }) }, { sep: true },
    ...['todo', 'progress', 'review', 'bugs', 'done'].map((k) => ({
      label: METRICS[k].label, dot: (PHASE[k] || {}).color || (k === 'bugs' ? BUG_COLOR : 'var(--text-3)'),
      selected: f.metric === k, onClick: () => setFilter({ metric: k }),
    })),
  ]);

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
    return PHASE_ORDER.map((k) => ({ id: k, color: PHASE[k].color, icon: PHASE_ICON[k], label: PHASE[k].label, items: ts.filter((t) => phaseOf(t) === k) }));
  };

  /* premium task card — the reference .kcard shell (hairline, soft hover-lift) + task content. */
  const TaskCard = ({ t }) => {
    const byPhase = group === 'phase';
    return (
      <div className="kcard mt-tcard" role="button" tabIndex={0} onClick={() => openTask(t)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTask(t); } }}>
        <div className="mt-tcard__top">
          <span className="mt-tcard__id">{t.human_id || t.task_ref}</span>
          <TypeChip t={t} />
          {isBug(t) && <span className="kb-flag" title="Bug"><Icon name="flag" size={10} /></span>}
          {isBlocked(t) && <span className="kb-block" title="Blocked"><Icon name="link" size={10} /></span>}
          {group !== 'ini' && <><span className="grow" /><IniChip id={t.initiative_id} /></>}
        </div>
        <div className={`mt-tcard__t ${isDone(t) ? 'lst-title--done' : ''}`}>{t.title}</div>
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
      <div className="kanban mt-kanban">
        {boardCols().map((col) => {
          const items = col.items.slice().sort(cmp);
          return (
            <div className="kcol mt-kcol" key={col.id}>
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
    else groups = PHASE_ORDER.map((k) => [PHASE[k].label, visible.filter((t) => phaseOf(t) === k), PHASE[k].color]).filter((g) => g[1].length);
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

  const body = view === 'list' ? <List /> : view === 'table' ? <Table /> : <Board />;
  const iniFilterActive = f.ini;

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
    <div className="split" data-tasks style={{ minHeight: 'calc(var(--vh100) - 52px)', overflow: 'visible' }}>
      {/* left rail — contextual subnav, by initiative (full-height, cuts through the top bar) */}
      <SubnavShell className="mt-rail" sub="MINE" title={`${(me.name || 'My').split(' ')[0]}’s tasks`}>
        <SubnavGroup>By initiative</SubnavGroup>
        <SubItem
          icon="star"
          label="All initiatives"
          badge={pool.length}
          active={!iniFilterActive}
          onClick={() => setFilter({ ini: '' })}
        />
        {iniList.map((x) => (
          <div
            key={x.id}
            role="button"
            tabIndex={0}
            className={`subitem ${iniFilterActive === x.id ? 'subitem--active' : ''}`}
            onClick={() => setFilter({ ini: x.id })}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFilter({ ini: x.id }); } }}
          >
            <span className="subitem__icon"><span className="spill__dot" style={{ display: 'block', width: 9, height: 9, background: x.color }} /></span>
            <span className="subitem__main"><span className="subitem__t" title={`${x.code} · ${x.name}`}>{x.code} · {x.name}</span></span>
            <span className="subitem__badge">{pool.filter((t) => t.initiative_id === x.id).length}</span>
          </div>
        ))}
      </SubnavShell>

      {/* main — override .dbody's max-width:1320 so the board (view__pad--wide) fills the screen
          instead of leaving a right-side void on wide displays. */}
      <div className="dbody" style={{ flex: 1, minHeight: 0, maxWidth: 'none' }}>
        <div className="view__pad view__pad--wide" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, paddingBottom: 0 }}>
          <div className="phead" style={{ flex: 'none' }}>
            <div className="phead__title">
              <div className="eyebrow">PER-PERSON QUEUE · ALL INITIATIVES</div>
              <h1>My tasks</h1>
              <div className="phead__sub">
                {me.id ? <ActAvatar person={me} size={22} /> : null}
                <span className="strong">{me.name || 'You'}</span><span>·</span>
                <span className="num">{counts.total}</span><span>task{counts.total === 1 ? '' : 's'} across</span>
                <span className="num">{iniList.length}</span><span>initiative{iniList.length === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>

          <div className="actx mt-actx" style={{ flex: 1, minHeight: 0 }}>
            <div className="mt-head">
              <div className="actx-top">
                <div className="actx-views">
                  <SegmentedControl
                    box
                    value={view}
                    onChange={setView}
                    options={[
                      { value: 'board', label: 'Board', icon: 'grid' },
                      { value: 'list', label: 'List', icon: 'card' },
                      { value: 'table', label: 'Table', icon: 'db' },
                    ]}
                  />
                </div>
                <div className="actx-filters">
                  <button ref={iniBtn} type="button" className={`actx-fbtn ${f.ini ? 'is-on' : ''}`} onClick={openIniMenu}>{f.ini ? iniInfo(f.ini).code : 'Initiative'}<Icon name="chevDown" size={10} /></button>
                  <button ref={typeBtn} type="button" className={`actx-fbtn ${f.type ? 'is-on' : ''}`} onClick={openTypeMenu}>{f.type ? (f.type === 'bug' ? 'Bug' : FLOW_META[f.type].label) : 'Type'}<Icon name="chevDown" size={10} /></button>
                  <button ref={priBtn} type="button" className={`actx-fbtn ${f.pri ? 'is-on' : ''}`} onClick={openPriMenu}>{f.pri ? PRIORITY_META[f.pri].label : 'Priority'}<Icon name="chevDown" size={10} /></button>
                  <button ref={statusBtn} type="button" className={`actx-fbtn ${f.metric ? 'is-on' : ''}`} onClick={openStatusMenu}>{f.metric ? METRICS[f.metric].label : 'Status'}<Icon name="chevDown" size={10} /></button>
                  <button ref={groupBtn} type="button" className="actx-fbtn" onClick={openGroupMenu}><Icon name="layers" size={12} />Group: {GROUPS[group]}<Icon name="chevDown" size={10} /></button>
                  {anyFilter ? <button type="button" className="actx-fbtn actx-fbtn--clear" onClick={() => { setF({ ini: '', type: '', pri: '', metric: '' }); setQ(''); }}><Icon name="x" size={11} />Clear</button> : null}
                </div>
                <Search className="actx-search" placeholder="Search tasks…" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            </div>

            <div className="actx-body">
              {body}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
