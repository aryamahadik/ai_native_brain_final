'use client';

/* ============================================================================
   MY TASKS — the signed-in person's work ACROSS every initiative (live).
   ----------------------------------------------------------------------------
   A per-person queue aggregated from the real Act backend (`GET /api/act/mine`,
   which returns every task assigned to the current user across all initiatives,
   each enriched with its initiative). Same premium surface as an initiative's
   Act board — Board · List · Table, a KPI strip, filter chips, a by-initiative
   rail — but scoped to ONE person spanning ALL their initiatives.

   Clicking any task DEEP-LINKS into that task's initiative → Act tab → opens its
   drawer (via onOpenTask → app/page.js → InitiativesPage deepLink {tab:'Act',taskId}).
   Reuses the Act meta/atoms (FLOW_META · PRIORITY_META · STATUS_LABEL · ActAvatar)
   so the look is identical to the real board.
   ========================================================================== */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getMyTasks } from '@/lib/actApi';
import { FLOW_META, PRIORITY_META, STATUS_LABEL, ActAvatar, fmtDate } from '@/components/act/util';
import { Avatar } from '@/lib/avatars';
import './mytasks.css';

/* status (7 real Act states) → the 4 board phases. */
const PHASE = {
  todo:     { key: 'todo',     label: 'To Do',       color: 'var(--ink-3)' },
  progress: { key: 'progress', label: 'In Progress', color: 'var(--accent)' },
  review:   { key: 'review',   label: 'In Review',   color: '#1863dc' },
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
const INI_PALETTE = ['#5b8266', '#a8576e', '#4a7a9c', '#9c7b4a', '#6a5b9c', '#4a9c8a', '#a86a4a', '#7a7a4a', '#8a5b6a', '#4a8a5b'];

function Ic({ k, s = 12 }) {
  return <svg className="mt-ic" width={s} height={s} aria-hidden="true"><use href={`#i-${k}`} /></svg>;
}

/* task helpers */
const phaseOf = (t) => STATUS_PHASE[t.status] || 'todo';
const isDone = (t) => phaseOf(t) === 'done';
const isBug = (t) => t.kind === 'subbug';
const isBlocked = (t) => (t.blocked_by || []).length > 0 && !isDone(t);
const typeMeta = (t) => (isBug(t) ? { label: 'Bug', color: '#c0432f' } : (FLOW_META[t.flow] || FLOW_META.tech));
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
  const [menu, setMenu] = useState('');   // which filter dropdown is open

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
  useEffect(() => {
    const close = () => setMenu('');
    if (menu) { document.addEventListener('click', close); return () => document.removeEventListener('click', close); }
    return undefined;
  }, [menu]);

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
  const iniInfo = useCallback((id) => iniList.find((x) => x.id === id) || { id, name: id, code: '—', color: 'var(--ink-3)' }, [iniList]);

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

  /* ---------- atoms ---------- */
  const TypeChip = ({ t }) => { const m = typeMeta(t); return <span className="mt-chip" style={{ color: m.color, borderColor: m.color }}>{m.label}</span>; };
  const PrioTag = ({ t }) => { const m = prioMeta(t); return <span className="mt-prio" title={`Priority · ${m.label}`}><span className="mt-dot" style={{ background: m.color }} />{m.label}</span>; };
  const IniChip = ({ id, full }) => { const x = iniInfo(id); return <span className="mt-ini" title={`${x.code} · ${x.name}`}><span className="mt-dot" style={{ background: x.color }} />{x.code}{full ? ` · ${x.name}` : ''}</span>; };
  const StagePill = ({ t }) => { const p = phaseOf(t); return <span className="mt-stage"><span className="mt-dot" style={{ background: PHASE[p].color }} />{STATUS_LABEL[t.status] || PHASE[p].label}</span>; };

  /* ---------- board ---------- */
  const boardCols = () => {
    const ts = visible;
    if (group === 'ini') return iniList.map((x) => ({ id: x.id, head: <IniChip id={x.id} full />, items: ts.filter((t) => t.initiative_id === x.id) }));
    if (group === 'type') return ['tech', 'design', 'nontech', 'bug'].map((k) => ({ id: k, head: <span className="mt-colname">{k === 'bug' ? 'Bug' : FLOW_META[k].label}</span>, items: ts.filter((t) => (isBug(t) ? 'bug' : t.flow) === k) })).filter((c) => c.items.length);
    if (group === 'pri') return PRIO_ORDER.map((p) => ({ id: p, head: <span className="mt-colname"><span className="mt-dot" style={{ background: PRIORITY_META[p].color }} />{PRIORITY_META[p].label}</span>, items: ts.filter((t) => t.priority === p) })).filter((c) => c.items.length);
    return PHASE_ORDER.map((k) => ({ id: k, head: <span className="mt-colname"><span className="mt-dot" style={{ background: PHASE[k].color }} />{PHASE[k].label}</span>, items: ts.filter((t) => phaseOf(t) === k) }));
  };
  const Board = () => {
    if (!visible.length) return <Empty />;
    return (
      <>
        <div className="mt-cap"><span className="mt-cap-l">BOARD</span><span className="mt-cap-n">{GROUPS[group]}</span>
          <span className="mt-cap-hint">{group === 'phase' ? 'stages flow left → right' : `grouped by ${GROUPS[group].toLowerCase()}`}</span></div>
        <div className="mt-board"><div className="mt-cols">
          {boardCols().map((col) => {
            const items = col.items.slice().sort(cmp);
            return (
              <div className="mt-col" key={col.id}>
                <div className="mt-col-h">{col.head}<span className="mt-col-n">{items.length}</span></div>
                <div className="mt-col-body">
                  {items.length ? items.map((t) => <Card key={t.id} t={t} />) : <div className="mt-col-empty">None</div>}
                </div>
              </div>
            );
          })}
        </div></div>
      </>
    );
  };
  const Card = ({ t }) => (
    <button type="button" className="mt-card" onClick={() => openTask(t)}>
      <div className="mt-card-top">
        <span className="mt-card-ref">{t.human_id || t.task_ref}</span>
        <TypeChip t={t} />
        {isBug(t) && <span className="mt-flag mt-flag--bug" title="Bug"><Ic k="warn" s={10} /></span>}
        {isBlocked(t) && <span className="mt-flag mt-flag--blk" title="Blocked"><Ic k="link" s={10} /></span>}
        {group !== 'ini' && <><span className="mt-grow" /><IniChip id={t.initiative_id} /></>}
      </div>
      <div className={`mt-card-title${isDone(t) ? ' mt-done' : ''}`}>{t.title}</div>
      {(t.label ? <div className="mt-card-labels"><span className="mt-lbl">{t.label}</span></div> : null)}
      <div className="mt-card-foot">
        <PrioTag t={t} />
        {estOf(t) ? <span className="mt-est"><Ic k="clock" s={10} />{estOf(t)}h</span> : null}
        <span className="mt-grow" />
        {dueOf(t) ? <span className="mt-due">{dueOf(t)}</span> : (t.assignee?.id ? <ActAvatar person={t.assignee} size={20} /> : null)}
      </div>
    </button>
  );

  /* ---------- list ---------- */
  const List = () => {
    if (!visible.length) return <Empty />;
    let groups;
    if (group === 'ini') groups = iniList.map((x) => [<IniChip key={x.id} id={x.id} full />, visible.filter((t) => t.initiative_id === x.id), x.color]).filter((g) => g[1].length);
    else if (group === 'type') groups = ['tech', 'design', 'nontech', 'bug'].map((k) => [k === 'bug' ? 'Bug' : FLOW_META[k].label, visible.filter((t) => (isBug(t) ? 'bug' : t.flow) === k), (k === 'bug' ? '#c0432f' : FLOW_META[k].color)]).filter((g) => g[1].length);
    else if (group === 'pri') groups = PRIO_ORDER.map((p) => [PRIORITY_META[p].label, visible.filter((t) => t.priority === p), PRIORITY_META[p].color]).filter((g) => g[1].length);
    else groups = PHASE_ORDER.map((k) => [PHASE[k].label, visible.filter((t) => phaseOf(t) === k), PHASE[k].color]).filter((g) => g[1].length);
    return (
      <div className="mt-list">
        <div className="mt-lhead"><span className="mt-l-title">Task</span><span className="mt-l-ini">Initiative</span><span className="mt-l-pri">Priority</span><span className="mt-l-st">Stage</span><span className="mt-l-est">Est</span><span className="mt-l-due">Due</span></div>
        {groups.map((g, i) => {
          const rows = g[1].slice().sort(cmp); const doneN = rows.filter(isDone).length;
          return (
            <div className="mt-lgroup" key={i}>
              <div className="mt-lgroup-h"><span className="mt-dot" style={{ background: g[2] }} /><span className="mt-lgroup-t">{g[0]}</span><span className="mt-lgroup-n">{rows.length}</span><span className="mt-lgroup-pct">{doneN}/{rows.length} done</span></div>
              {rows.map((t) => (
                <button type="button" className="mt-lrow" key={t.id} onClick={() => openTask(t)}>
                  <span className="mt-l-title"><span className="mt-lid">{t.human_id || t.task_ref}</span><TypeChip t={t} /><span className={`mt-ltitle${isDone(t) ? ' mt-done' : ''}`}>{isBug(t) && <span className="mt-flag mt-flag--bug"><Ic k="warn" s={10} /></span>} {t.title}</span>{isBlocked(t) && <span className="mt-flag mt-flag--blk" title="Blocked"><Ic k="link" s={10} /></span>}</span>
                  <span className="mt-l-ini"><IniChip id={t.initiative_id} /></span>
                  <span className="mt-l-pri"><PrioTag t={t} /></span><span className="mt-l-st"><StagePill t={t} /></span><span className="mt-l-est mt-mono">{estOf(t)}h</span><span className="mt-l-due mt-mono">{dueOf(t) || '—'}</span>
                </button>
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
      <div className="mt-table"><table>
        <thead><tr><th>ID</th><th>Task</th><th>Initiative</th><th>Type</th><th>Priority</th><th>Stage</th><th className="ar">Est</th><th className="ar">Due</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} onClick={() => openTask(t)}>
              <td className="mt-mono mt-tid">{t.human_id || t.task_ref}</td>
              <td className="mt-tt">{isBug(t) && <span className="mt-flag mt-flag--bug"><Ic k="warn" s={10} /></span>} <span className={isDone(t) ? 'mt-done' : ''}>{t.title}</span></td>
              <td><IniChip id={t.initiative_id} /></td><td><TypeChip t={t} /></td><td><PrioTag t={t} /></td><td><StagePill t={t} /></td>
              <td className="ar mt-mono">{estOf(t)}h</td><td className="ar mt-mono">{dueOf(t) || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    );
  };

  const Empty = () => (
    !pool.length
      ? <div className="mt-empty"><div className="mt-empty-i"><Ic k="check" s={22} /></div><h3>No tasks assigned to you</h3><p>Nothing is on your plate yet. Open an initiative’s <b>Act</b> board and assign yourself a task — it’ll appear here.</p></div>
      : <div className="mt-empty"><div className="mt-empty-i"><Ic k="search" s={22} /></div><h3>Nothing here</h3><p>No tasks match — adjust the filters or clear the search.</p></div>
  );

  /* ---------- filter dropdown ---------- */
  const Dropdown = ({ id, label, value, options }) => (
    <div className="mt-fwrap">
      <button type="button" className={`mt-fbtn${value ? ' on' : ''}`} onClick={(e) => { e.stopPropagation(); setMenu(menu === id ? '' : id); }}>{label}<Ic k="down" s={10} /></button>
      {menu === id && (
        <div className="mt-menu" onClick={(e) => e.stopPropagation()}>
          {options.map((o, i) => o.sep
            ? <div className="mt-menu-sep" key={i} />
            : <button type="button" key={i} className={`mt-menu-it${o.on ? ' on' : ''}`} onClick={() => { o.onClick(); setMenu(''); }}>{o.dot && <span className="mt-dot" style={{ background: o.dot }} />}<span>{o.label}</span>{o.sub != null && <span className="mt-menu-sub">{o.sub}</span>}</button>)}
        </div>
      )}
    </div>
  );

  /* ---------- render ---------- */
  if (loading) return <div className="mt-page"><div className="mt-loading"><span className="mt-spin" /> Loading your tasks…</div></div>;
  if (err) return <div className="mt-page"><div className="mt-err"><h3>Couldn’t load your tasks</h3><p>{err}</p><button className="mt-btn" onClick={load}>Retry</button></div></div>;

  const body = view === 'list' ? <List /> : view === 'table' ? <Table /> : <Board />;

  return (
    <div className="mt-page">
      {/* left rail — by initiative */}
      <aside className="mt-rail">
        <div className="mt-rail-eyebrow">MINE</div>
        <div className="mt-rail-title">{(me.name || 'My').split(' ')[0]}’s tasks</div>
        <div className="mt-rail-group">By initiative</div>
        <button type="button" className={`mt-rail-item${!f.ini ? ' on' : ''}`} onClick={() => setFilter({ ini: '' })}>
          <span className="mt-rail-i"><Ic k="star" s={14} /></span><span className="mt-rail-l">All initiatives</span><span className="mt-rail-n">{pool.length}</span>
        </button>
        {iniList.map((x) => (
          <button type="button" key={x.id} className={`mt-rail-item${f.ini === x.id ? ' on' : ''}`} onClick={() => setFilter({ ini: x.id })}>
            <span className="mt-rail-dot" style={{ background: x.color }} /><span className="mt-rail-l" title={`${x.code} · ${x.name}`}>{x.code} · {x.name}</span><span className="mt-rail-n">{pool.filter((t) => t.initiative_id === x.id).length}</span>
          </button>
        ))}
      </aside>

      {/* main */}
      <div className="mt-main">
        <div className="mt-head">
          <div className="mt-eyebrow">PER-PERSON QUEUE · ALL INITIATIVES</div>
          <h1 className="mt-h1">My tasks</h1>
          <div className="mt-sub">
            {me.id ? <Avatar id={me.avatar} seed={me.name || me.email || '?'} size={22} rounded style={{ borderRadius: '50%' }} /> : null}
            <span className="mt-strong">{me.name || 'You'}</span><span>·</span>
            <span className="mt-num">{counts.total}</span><span>task{counts.total === 1 ? '' : 's'} across</span>
            <span className="mt-num">{iniList.length}</span><span>initiative{iniList.length === 1 ? '' : 's'}</span>
          </div>
        </div>

        <div className="mt-toolbar">
          <div className="mt-views">
            <button className={`mt-seg${view === 'board' ? ' on' : ''}`} onClick={() => setView('board')}><Ic k="grid" s={13} />Board</button>
            <button className={`mt-seg${view === 'list' ? ' on' : ''}`} onClick={() => setView('list')}><Ic k="layers" s={13} />List</button>
            <button className={`mt-seg${view === 'table' ? ' on' : ''}`} onClick={() => setView('table')}><Ic k="db" s={13} />Table</button>
          </div>
          <div className="mt-filters">
            <Dropdown id="ini" label={f.ini ? iniInfo(f.ini).code : 'Initiative'} value={f.ini} options={[
              { label: 'All initiatives', on: !f.ini, onClick: () => setFilter({ ini: '' }) }, { sep: true },
              ...iniList.map((x) => ({ label: `${x.code} · ${x.name}`, sub: pool.filter((t) => t.initiative_id === x.id).length, dot: x.color, on: f.ini === x.id, onClick: () => setFilter({ ini: x.id }) })),
            ]} />
            <Dropdown id="type" label={f.type ? (f.type === 'bug' ? 'Bug' : FLOW_META[f.type].label) : 'Type'} value={f.type} options={[
              { label: 'All types', on: !f.type, onClick: () => setFilter({ type: '' }) }, { sep: true },
              ...['tech', 'design', 'nontech', 'bug'].map((k) => ({ label: k === 'bug' ? 'Bug' : FLOW_META[k].label, dot: k === 'bug' ? '#c0432f' : FLOW_META[k].color, on: f.type === k, onClick: () => setFilter({ type: k }) })),
            ]} />
            <Dropdown id="pri" label={f.pri ? PRIORITY_META[f.pri].label : 'Priority'} value={f.pri} options={[
              { label: 'All priorities', on: !f.pri, onClick: () => setFilter({ pri: '' }) }, { sep: true },
              ...PRIO_ORDER.map((p) => ({ label: PRIORITY_META[p].label, dot: PRIORITY_META[p].color, on: f.pri === p, onClick: () => setFilter({ pri: p }) })),
            ]} />
            <Dropdown id="group" label={`Group: ${GROUPS[group]}`} value="" options={Object.keys(GROUPS).map((k) => ({ label: GROUPS[k], on: group === k, onClick: () => setGroup(k) }))} />
            {anyFilter ? <button className="mt-fbtn mt-fclear" onClick={() => { setF({ ini: '', type: '', pri: '', metric: '' }); setQ(''); }}><Ic k="x" s={11} />Clear</button> : null}
          </div>
          <div className="mt-search"><Ic k="search" s={13} /><input placeholder="Search tasks…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>

        <div className="mt-kpis">
          {[['total', 'Tasks', counts.total, 'var(--accent)'], ['progress', 'In progress', counts.progress, 'var(--accent)'], ['review', 'In review', counts.review, '#1863dc'], ['bugs', 'Open bugs', counts.bugs, 'var(--danger)'], ['done', 'Done', `${counts.done} / ${counts.total}`, 'var(--success)']].map(([k, l, v, c]) => (
            <button key={k} type="button" className={`mt-kpi${k !== 'total' && f.metric === k ? ' on' : ''}`} style={{ '--kc': c }} onClick={() => { if (k === 'total') return; setF((s) => ({ ...s, metric: s.metric === k ? '' : k })); setView('list'); }}>
              <div className="mt-kpi-l">{l}</div><div className="mt-kpi-v">{v}</div>
            </button>
          ))}
          <div className="mt-kpi mt-kpi--prog"><div className="mt-kpi-l">Completion</div><div className="mt-progwrap"><div className="mt-prog"><span style={{ width: `${counts.pct}%` }} /></div><span className="mt-kpi-pct">{counts.pct}%</span></div></div>
        </div>

        <div className="mt-body">{body}</div>
        <p className="mt-foot">This is {(me.name || 'your').split(' ')[0]}’s live queue across every initiative — the same tasks as each initiative’s Act board. Open any task to act on it in its initiative’s board.</p>
      </div>
    </div>
  );
}
