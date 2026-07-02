'use client';


import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getMyTasks } from '@/lib/actApi';
import { FLOW_META, PRIORITY_META, STATUS_LABEL, ActAvatar, fmtDate } from '@/components/act/util';
import {
  SubnavShell, SubnavGroup, SubItem, SegmentedControl, Search, Avatar, Icon,
  Spinner, Button, EmptyState, useMenu,
} from '@/components/atmos-ui';

/* status (7 real Act states) → the 4 board phases. */
const PHASE = {
  todo:     { key: 'todo',     label: 'To Do',       color: 'var(--text-3)' },
  progress: { key: 'progress', label: 'In Progress', color: 'var(--accent)' },
  review:   { key: 'review',   label: 'In Review',   color: 'var(--info)' },
  done:     { key: 'done',     label: 'Done',        color: 'var(--success)' },
};
const PHASE_ORDER = ['todo', 'progress', 'review', 'done'];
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
  const metricBtn = useRef(null);
  const groupBtn = useRef(null);

  const openIniMenu = (e) => openMenu(e.currentTarget, [
    { label: 'All initiatives', selected: !f.ini, onClick: () => setFilter({ ini: '' }) }, { sep: true },
    ...iniList.map((x) => ({ label: `${x.code} · ${x.name}`, sub: `${pool.filter((t) => t.initiative_id === x.id).length}`, dot: x.color, selected: f.ini === x.id, onClick: () => setFilter({ ini: x.id }) })),
  ]);
  const openTypeMenu = (e) => openMenu(e.currentTarget, [
    { label: 'All types', selected: !f.type, onClick: () => setFilter({ type: '' }) }, { sep: true },
    ...['tech', 'design', 'nontech', 'bug'].map((k) => ({ label: k === 'bug' ? 'Bug' : FLOW_META[k].label, dot: k === 'bug' ? BUG_COLOR : FLOW_META[k].color, selected: f.type === k, onClick: () => setFilter({ type: k }) })),
  ]);
  const openPriMenu = (e) => openMenu(e.currentTarget, [
    { label: 'All priorities', selected: !f.pri, onClick: () => setFilter({ pri: '' }) }, { sep: true },
    ...PRIO_ORDER.map((p) => ({ label: PRIORITY_META[p].label, dot: PRIORITY_META[p].color, selected: f.pri === p, onClick: () => setFilter({ pri: p }) })),
  ]);
  const openMetricMenu = (e) => openMenu(e.currentTarget, [
    { label: 'All tasks', selected: !f.metric, onClick: () => setFilter({ metric: '' }) }, { sep: true },
    ...['progress', 'review', 'bugs', 'done'].map((mk) => ({ label: METRICS[mk].label, selected: f.metric === mk, onClick: () => setFilter({ metric: mk }) })),
  ]);
  const openGroupMenu = (e) => openMenu(e.currentTarget, Object.keys(GROUPS).map((k) => ({ label: GROUPS[k], selected: group === k, onClick: () => setGroup(k) })));

  /* ---------- atoms (mirror the Act board so the look is identical) ---------- */
  const TypeChip = ({ t }) => { const m = typeMeta(t); return <span  >{m.label}</span>; };
  const PrioTag = ({ t }) => { const m = prioMeta(t); return <span  title={`Priority · ${m.label}`}><span   />{m.label}</span>; };
  const IniChip = ({ id, full }) => { const x = iniInfo(id); return <span  title={`${x.code} · ${x.name}`}><span   />{x.code}{full ? ` · ${x.name}` : ''}</span>; };
  const StagePill = ({ t }) => { const p = phaseOf(t); return <span ><span   />{STATUS_LABEL[t.status] || PHASE[p].label}</span>; };

  /* ---------- board ---------- */
  const boardCols = () => {
    const ts = visible;
    if (group === 'ini') return iniList.map((x) => ({ id: x.id, head: <IniChip id={x.id} full />, items: ts.filter((t) => t.initiative_id === x.id) }));
    if (group === 'type') return ['tech', 'design', 'nontech', 'bug'].map((k) => ({ id: k, head: <span >{k === 'bug' ? 'Bug' : FLOW_META[k].label}</span>, items: ts.filter((t) => (isBug(t) ? 'bug' : t.flow) === k) })).filter((c) => c.items.length);
    if (group === 'pri') return PRIO_ORDER.map((p) => ({ id: p, head: <span ><span   />{PRIORITY_META[p].label}</span>, items: ts.filter((t) => t.priority === p) })).filter((c) => c.items.length);
    return PHASE_ORDER.map((k) => ({ id: k, head: <span ><span   />{PHASE[k].label}</span>, items: ts.filter((t) => phaseOf(t) === k) }));
  };
  const Board = () => {
    if (!visible.length) return <Empty />;
    return (
      <>
        <div ><span >BOARD</span><span >{GROUPS[group]}</span>
          <span  >{group === 'phase' ? 'stages flow left → right' : `grouped by ${GROUPS[group].toLowerCase()}`}</span></div>
        <div ><div >
          {boardCols().map((col) => {
            const items = col.items.slice().sort(cmp);
            const headWrapped = typeof col.head === 'string' ? <span >{col.head}</span> : col.head;
            return (
              <div  key={col.id}>
                <div >{headWrapped}<span >{items.length}</span></div>
                <div >
                  {items.length ? items.map((t) => <Card key={t.id} t={t} />) : <div >None</div>}
                </div>
              </div>
            );
          })}
        </div></div>
      </>
    );
  };
  const Card = ({ t }) => (
    <div role="button" tabIndex={0}  onClick={() => openTask(t)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTask(t); } }}>
      <div >
        <span >{t.human_id || t.task_ref}</span>
        <TypeChip t={t} />
        {isBug(t) && <span  title="Bug"><Icon name="flag" size={10} /></span>}
        {isBlocked(t) && <span  title="Blocked"><Icon name="link" size={10} /></span>}
        {group !== 'ini' && <><span  /><IniChip id={t.initiative_id} /></>}
      </div>
      <div >{t.title}</div>
      {(t.label ? <div ><span >{t.label}</span></div> : null)}
      <div >
        <PrioTag t={t} />
        {estOf(t) ? <span ><Icon name="clock" size={10} />{estOf(t)}h</span> : null}
        <span  />
        {dueOf(t) ? <span >{dueOf(t)}</span> : (t.assignee?.id ? <ActAvatar person={t.assignee} size={20} /> : null)}
      </div>
    </div>
  );

  /* ---------- list ---------- */
  const List = () => {
    if (!visible.length) return <Empty />;
    let groups;
    if (group === 'ini') groups = iniList.map((x) => [<IniChip key={x.id} id={x.id} full />, visible.filter((t) => t.initiative_id === x.id), x.color]).filter((g) => g[1].length);
    else if (group === 'type') groups = ['tech', 'design', 'nontech', 'bug'].map((k) => [k === 'bug' ? 'Bug' : FLOW_META[k].label, visible.filter((t) => (isBug(t) ? 'bug' : t.flow) === k), (k === 'bug' ? BUG_COLOR : FLOW_META[k].color)]).filter((g) => g[1].length);
    else if (group === 'pri') groups = PRIO_ORDER.map((p) => [PRIORITY_META[p].label, visible.filter((t) => t.priority === p), PRIORITY_META[p].color]).filter((g) => g[1].length);
    else groups = PHASE_ORDER.map((k) => [PHASE[k].label, visible.filter((t) => phaseOf(t) === k), PHASE[k].color]).filter((g) => g[1].length);
    return (
      <div >
        <div ><span >Task</span><span >Initiative</span><span >Priority</span><span >Stage</span><span >Est</span><span >Due</span></div>
        {groups.map((g, i) => {
          const rows = g[1].slice().sort(cmp); const doneN = rows.filter(isDone).length;
          return (
            <div  key={i}>
              <div ><span   /><span >{g[0]}</span><span >{rows.length}</span><span >{doneN}/{rows.length} done</span></div>
              {rows.map((t) => (
                <div role="button" tabIndex={0}  key={t.id} onClick={() => openTask(t)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTask(t); } }}>
                  <span ><span >{t.human_id || t.task_ref}</span><TypeChip t={t} /><span >{isBug(t) && <span ><Icon name="flag" size={10} /></span>} {t.title}</span>{isBlocked(t) && <span  title="Blocked"><Icon name="link" size={11} /></span>}</span>
                  <span ><IniChip id={t.initiative_id} /></span>
                  <span ><PrioTag t={t} /></span><span ><StagePill t={t} /></span><span >{estOf(t)}h</span><span >{dueOf(t) || '—'}</span>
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
      <div ><table>
        <thead><tr><th>ID</th><th>Task</th><th>Initiative</th><th>Type</th><th>Priority</th><th>Stage</th><th >Est</th><th >Due</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} onClick={() => openTask(t)}>
              <td >{t.human_id || t.task_ref}</td>
              <td >{isBug(t) && <span ><Icon name="flag" size={10} /></span>} <span >{t.title}</span></td>
              <td><IniChip id={t.initiative_id} /></td><td><TypeChip t={t} /></td><td><PrioTag t={t} /></td><td><StagePill t={t} /></td>
              <td >{estOf(t)}h</td><td >{dueOf(t) || '—'}</td>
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
        <div ><div ><Icon name="search" size={22} /></div><h3>Nothing here</h3><p >No tasks match — adjust the filters or clear the search.</p></div>
      )
  );

  /* ---------- render ---------- */
  if (loading) return <div ><div ><Spinner size={15} /> Loading your tasks…</div></div>;
  if (err) return <div ><div ><h3>Couldn’t load your tasks</h3><p >{err}</p><Button onClick={load} icon="refresh">Retry</Button></div></div>;

  const body = view === 'list' ? <List /> : view === 'table' ? <Table /> : <Board />;
  const iniFilterActive = f.ini;

  return (
    <div >
      {/* left rail — contextual subnav, by initiative */}
      <SubnavShell  sub="MINE" title={`${(me.name || 'My').split(' ')[0]}’s tasks`}>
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
            
            
            onClick={() => setFilter({ ini: x.id })}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFilter({ ini: x.id }); } }}
          >
            <span ><span   /></span>
            <span ><span  title={`${x.code} · ${x.name}`}>{x.code} · {x.name}</span></span>
            <span >{pool.filter((t) => t.initiative_id === x.id).length}</span>
          </div>
        ))}
      </SubnavShell>

      {/* main */}
      <div >
        <div >
          <div >
            <div >
              <div >PER-PERSON QUEUE · ALL INITIATIVES</div>
              <h1>My tasks</h1>
              <div >
                {me.id ? <Avatar name={me.name || me.email || '?'} size="sm" src={me.avatar ? `https://api.dicebear.com/9.x/micah/svg?seed=${encodeURIComponent(me.name || me.email || '?')}` : undefined} /> : null}
                <span >{me.name || 'You'}</span><span>·</span>
                <span >{counts.total}</span><span>task{counts.total === 1 ? '' : 's'} across</span>
                <span >{iniList.length}</span><span>initiative{iniList.length === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>

          <div >
            <div >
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
              <div >
                <button ref={iniBtn} type="button"  onClick={openIniMenu}>{f.ini ? iniInfo(f.ini).code : 'Initiative'}<Icon name="chevDown" size={10} /></button>
                <button ref={typeBtn} type="button"  onClick={openTypeMenu}>{f.type ? (f.type === 'bug' ? 'Bug' : FLOW_META[f.type].label) : 'Type'}<Icon name="chevDown" size={10} /></button>
                <button ref={priBtn} type="button"  onClick={openPriMenu}>{f.pri ? PRIORITY_META[f.pri].label : 'Priority'}<Icon name="chevDown" size={10} /></button>
                {METRICS[f.metric] ? <button ref={metricBtn} type="button"  onClick={openMetricMenu}><Icon name="filter" size={11} />{METRICS[f.metric].label}<Icon name="chevDown" size={10} /></button> : null}
                <button ref={groupBtn} type="button"  onClick={openGroupMenu}><Icon name="layers" size={12} />Group: {GROUPS[group]}<Icon name="chevDown" size={10} /></button>
                {anyFilter ? <button type="button"  onClick={() => { setF({ ini: '', type: '', pri: '', metric: '' }); setQ(''); }}><Icon name="x" size={11} />Clear</button> : null}
              </div>
              <Search  placeholder="Search tasks…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>

            <div >
              {[['total', 'Tasks', counts.total, 'var(--accent)'], ['progress', 'In progress', counts.progress, 'var(--accent)'], ['review', 'In review', counts.review, 'var(--info)'], ['bugs', 'Open bugs', counts.bugs, 'var(--danger)'], ['done', 'Done', `${counts.done} / ${counts.total}`, 'var(--success)']].map(([k, l, v, c]) => (
                <button key={k} type="button"   title={`Show ${l.toLowerCase()} in a list`} onClick={() => { if (k === 'total') return; setF((s) => ({ ...s, metric: s.metric === k ? '' : k })); setView('list'); }}>
                  <div >{l}</div><div >{v}</div>
                </button>
              ))}
              <div  ><div >Completion</div><div ><div ><span  /></div><span >{counts.pct}%</span></div></div>
            </div>
          </div>

          <div >{body}</div>
          <p >This is {(me.name || 'your').split(' ')[0]}’s live queue across every initiative — the same tasks as each initiative’s Act board. Open any task to act on it in its initiative’s board.</p>
        </div>
      </div>
    </div>
  );
}
