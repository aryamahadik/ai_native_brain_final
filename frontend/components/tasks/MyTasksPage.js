'use client';


import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getMyTasks, transitionTask } from '@/lib/actApi';
import { toast } from '@/lib/notify';
import { teamApi } from '@/lib/teamApi';
import {
  FLOW_META, TYPE_ICON, PRIORITY_META, STATUS_LABEL, PHASE_META,
  wfColumns, wfLabel, wfPhaseOf, wfHasState, fmtDate,
  wfMoveCheck, wfMoveMenuItems,
} from '@/components/act/util';
/* THE Act board, reused verbatim — My tasks is the same wall over a cross-initiative slice, so it
   must be the same component (columns, nesting, git-auto guards, legality, the move-to menu), not a
   second implementation that drifts. Its two optional scope props do the cross-initiative part. */
import BoardView from '@/components/act/BoardView';
import {
  SegmentedControl, Icon, Select,
  Skeleton, Button, EmptyState, useMenu,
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
/* Distinct from Act's own key: the two switchers sit on different walls over different slices, and
   picking List here should not silently reformat every initiative's Act tab. */
const TASKS_VIEW_KEY = 'atmos_tasks_view';

/* DEGRADED FALLBACK ONLY. The board's workflow is resolved server-side (act_my_tasks → the product's
   governing workflows, or act/flows' built-ins); this stands in for the one case where it could not be
   — a workflow lookup that failed, or an older backend that predates the `workflows` payload. Without
   it BoardView would render "No workflow selected" and the queue would have no board at all. The
   transitions are a plain forward/back chain off the built-in column order, NOT act/flows.LEGAL:
   duplicating the real state machine here would be a second source of truth that silently drifts. */
const fallbackWf = (bind) => {
  const flow = bind === 'bug' ? 'tech' : (FLOW_META[bind] ? bind : 'nontech');
  const cols = FLOW_META[flow].columns;
  const stages = cols.map((sid, i) => ({
    id: sid, name: STATUS_LABEL[sid] || sid,
    cat: i === 0 ? 'todo' : i === cols.length - 1 ? 'done' : 'active',
  }));
  const transitions = [];
  cols.forEach((sid, i) => {
    if (cols[i + 1]) transitions.push({ src: sid, dst: cols[i + 1] });
    if (cols[i - 1]) transitions.push({ src: sid, dst: cols[i - 1] });
  });
  return { id: `fallback:${bind}`, name: (FLOW_META[flow] || {}).label || 'Board', type: flow,
    initial: cols[0], stages, transitions };
};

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
  /* Board vs List is a PREFERENCE, so it outlives the mount. Leaving the tasks section unmounts
     this component (only the chat is kept alive across section switches), which used to reset the
     switcher to Board every single time — and the same reset happened on a workspace switch, since
     AppShell keys this page by workspace id. Read back through the same allow-list the switcher
     offers, so a stale key can never select a view the control cannot undo: the Table branch below
     was retired and is unreachable precisely because nothing sets 'table' any more. */
  const [view, setView] = useState(() => {
    try {
      const saved = localStorage.getItem(TASKS_VIEW_KEY);
      return saved === 'list' || saved === 'board' ? saved : 'board';
    } catch {
      return 'board';
    }
  });
  useEffect(() => {
    try { localStorage.setItem(TASKS_VIEW_KEY, view); } catch { /* ignore */ }
  }, [view]);
  const [group, setGroup] = useState('phase');
  const [f, setF] = useState({ ini: '', pri: '', metric: '' });
  const [q, setQ] = useState('');
  const [members, setMembers] = useState([]);
  /* The BOARD SCOPE — which ticket TYPE's workflow stages are the columns. It is not a filter (it
     picks the state machine the wall is drawn from), which is why it lives in the header beside the
     view switcher rather than inside the Filter popover — exactly where Act puts its own board
     selector. '' = untouched; the EFFECTIVE `bind` is derived below (busiest type wins). */
  const [bindSel, setBind] = useState('');
  /* Held HERE, not inside StagePill: the atoms below are re-declared on every render, so a hook
     called inside one would belong to a component type React remounts each time. */
  const openMenu = useMenu();

  /* READ ORDERING (mirrors ActTab's loadSeq). The focus refetch can START before a move and RESOLVE
     after it, setData()-ing the pre-move state — the card visibly snaps back and the drag reads as
     failed. A monotonic ticket lets only the newest read land; every mutation bumps it to retire the
     reads already in flight. */
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = (loadSeq.current += 1);
    setErr('');
    try {
      const d = await getMyTasks();
      if (seq !== loadSeq.current) return;          // a newer read/move superseded this one
      // a 200 with {ok:false} (e.g. a route/context problem) must surface as an error, not a
      // silent empty queue — otherwise a backend hiccup reads as "you have no tasks".
      if (d && d.ok === false) throw new Error(d.error || 'Could not load your tasks.');
      setData(d || { tasks: [], initiatives: [], workflows: [] });
    } catch (e) { if (seq === loadSeq.current) setErr(e.message || 'Could not load your tasks.'); }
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

  /* The governing WORKFLOWS behind my queue — resolved SERVER-side (act_my_tasks) and id-namespaced
     as `<initiative>::<workflow>`. Workflow ids are NOT globally unique (products/store ships shared
     official ids: eng/design/content/bug), so the old client-side fan-out built a flat id→workflow
     map in which two products' differently-edited `design` boards collided, last write winning. */
  const allWfs = useMemo(() => (data && data.workflows) || [], [data]);
  const wfBy = useMemo(() => Object.fromEntries(allWfs.map((w) => [w.id, w])), [allWfs]);

  /* The task a card takes its BOARD from — a CHILD follows its PARENT (exactly as BoardView
     resolves it), so an auto-filed bug (always flow=tech) sits with the design work it hangs off
     instead of on a board of its own. A parent assigned to someone ELSE isn't in my queue, so the
     child falls back to itself rather than vanishing. */
  const boardSrc = useCallback((t) => (t.parent_id && pool.find((x) => x.id === t.parent_id)) || t, [pool]);
  /* BOARD BINDING = the swap key of that workflow (tech/design/nontech/bug/custom:<tag>) — the
     "ticket type" the header switcher selects — and the globally-unique key of the workflow itself.
     Both read off the SAME source task: taking the bind from the parent but the workflow key from
     the child would let a tech bug's Engineering workflow win the vote on a design board. */
  const bindOf = useCallback((t) => {
    const s = boardSrc(t);
    return s.workflow_bind || (isBug(s) ? 'bug' : (s.flow || 'tech'));
  }, [boardSrc]);
  const keyOf = useCallback((t) => boardSrc(t).workflow_key || '', [boardSrc]);

  /* every ticket type present in my queue (first-seen order) with its count and the workflow that
     REPRESENTS it — the one from the initiative holding the most of my tickets of that type, the
     same "busiest board wins" rule Act uses to pick its default board. */
  const binds = useMemo(() => {
    const order = []; const by = {};
    pool.forEach((t) => {
      const b = bindOf(t);
      if (!by[b]) { by[b] = { count: 0, keys: {} }; order.push(b); }
      by[b].count += 1;
      const k = keyOf(t);
      if (k) by[b].keys[k] = (by[b].keys[k] || 0) + 1;
    });
    return order.map((b) => {
      const e = by[b];
      const top = Object.keys(e.keys).sort((x, y) => e.keys[y] - e.keys[x] || (x < y ? -1 : 1))[0];
      const wf = (top && wfBy[top]) || null;
      const label = (wf && wf.name)
        || (b === 'bug' ? 'Bug' : (FLOW_META[b] || {}).label)
        || b.replace(/^custom:/, '');
      return { key: b, count: e.count, wf, label };
    });
  }, [pool, wfBy, bindOf, keyOf]);

  /* The board defaults to the type carrying the most of my tickets. DERIVED, not an effect: an
     effect would paint one frame of "No workflow selected" before correcting itself, and it would
     also have to chase a selection left pointing at a type that has drained out of the queue. */
  const bind = useMemo(() => {
    if (binds.some((b) => b.key === bindSel)) return bindSel;
    return binds.length ? [...binds].sort((a, b) => b.count - a.count)[0].key : '';
  }, [binds, bindSel]);
  const repWf = useMemo(() => {
    const b = binds.find((x) => x.key === bind);
    if (!b) return null;
    return b.wf || fallbackWf(b.key);
  }, [binds, bind]);

  /* Stage columns for the LIST's "Stage" grouping. Unlike the board the list is NOT scoped to one
     ticket type, so it can only name its groups after ONE workflow when the whole queue runs on that
     workflow — otherwise a tech ticket would file under a group headed by a Design stage name. A
     mixed queue therefore groups by the four universal phases every workflow's stages map onto; each
     row's StagePill still names the task's OWN stage. (The BOARD gets its columns from BoardView.) */
  const stageCols = useMemo(() => {
    if (repWf && binds.length === 1) return wfColumns(repWf).map((sid) => ({ id: sid, label: wfLabel(repWf, sid), phase: wfPhaseOf(repWf, sid) }));
    return PHASE_ORDER.map((ph) => ({ id: ph, label: PHASE[ph].label, phase: ph }));
  }, [repWf, binds]);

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

  /* ---------- MOVE — drag a card between columns (or use the card's status menu). BoardView owns the
     drag itself and its guards: a git-auto column refuses the drop, an illegal move refuses it, and
     only a drop on the workflow's Done state arrives with `force`. So this handler is the exact Act
     transition handler — optimistic write, server is the authority, rollback on refusal. ---------- */
  const doTransition = async (tid, to, force = false) => {
    const prev = pool.find((x) => x.id === tid);
    if (!prev || prev.status === to) return;            // dropped on its own column — nothing to do
    /* CROSS-INITIATIVE GUARD. The columns are the REPRESENTATIVE workflow of this ticket type, but a
       task from a sibling initiative can run a differently-edited workflow of the same tag. A Done
       drop arrives with `force`, and engine.transition's force path skips the legality check — so it
       would persist a state that task's own workflow does not have (status_cat then silently falls
       back to "active"). The board is a view; the task's own workflow is the truth. */
    const own = wfBy[prev.workflow_key || ''] || null;
    if (own && !wfHasState(own, to)) {
      // NB: the toast tone key is `type` (lib/notify reads opts.type) — `kind` is silently ignored.
      toast(`“${wfLabel(repWf, to)}” isn’t a stage on ${own.name || 'this task’s workflow'}.`, { type: 'warn' });
      return;
    }
    loadSeq.current += 1;                               // retire any read already in flight (see load)
    // OPTIMISTIC — the card lands where it was dropped on the SAME tick, not after a round-trip.
    setData((d) => (d ? { ...d, tasks: (d.tasks || []).map((x) => (x.id === tid ? { ...x, status: to } : x)) } : d));
    try {
      const r = await transitionTask(tid, to, force);
      if (!r || r.ok === false) {
        toast((r && (r.events || []).map((e) => e.reason).filter(Boolean)[0]) || (r && r.error)
          || 'Move not allowed', { type: 'warn' });
        load();                                          // refused → reload the truth = roll the move back
        return;
      }
      // reconcile with the server's authoritative task, KEEPING the fields only /api/act/mine adds
      // (the transition endpoint returns a bare task, and dropping these would strip the card's
      // initiative chip and its board binding until the refetch landed).
      if (r.task) {
        setData((d) => (d ? { ...d,
          tasks: (d.tasks || []).map((x) => (x.id === tid
            ? { ...x, ...r.task, _initiative: x._initiative, workflow_key: x.workflow_key, workflow_bind: x.workflow_bind }
            : x)) } : d));
      }
      load();
    } catch (e) {
      toast((e && e.message) || 'Could not move the task', { type: 'error' });
      load();
    }
  };

  /* The LIST's mover. BoardView applies these same rules to a drag before calling `doTransition`;
     a list row has no column to drop on, so it validates here against the task's own workflow and
     then hands the already-decided `force` to the identical handler. */
  const moveTask = (t, w, to) => {
    const v = wfMoveCheck(w, t.status, to);
    if (!v.ok) { if (v.reason) toast(v.reason, { type: 'warn' }); return; }
    doTransition(t.id, to, v.force);
  };


  /* ---------- atoms (mirror the Act board so the look is identical) ---------- */
  const TypeChip = ({ t }) => { const m = typeMeta(t); return <span className="tchip" style={{ '--tc': m.color }}>{m.label}</span>; };
  const PrioTag = ({ t }) => { const m = prioMeta(t); return <span className="prio" title={`Priority · ${m.label}`}><span className="prio__dot" style={{ background: m.color }} />{m.label}</span>; };
  const IniChip = ({ id, full }) => { const x = iniInfo(id); return <span className="spill" title={`${x.code} · ${x.name}`}><span className="spill__dot" style={{ background: x.color }} />{x.code}{full ? ` · ${x.name}` : ''}</span>; };
  /* the CURRENT stage, named by the task's OWN workflow (a custom stage reads as its real name, not
     a hardcoded ladder label), colored by that stage's universal phase — AND the control that changes
     it, so List is a place you can work rather than only read. Same shared menu the board card opens.

     The workflow is the task's OWN (`workflow_key`), never the board's representative one: this list
     spans initiatives, so two rows can run differently-edited workflows of the same tag and each must
     offer only its own onward states. A task whose workflow could not be resolved stays a static pill
     rather than guessing a ladder for it. */
  const StagePill = ({ t }) => {
    const p = phaseOf(t);
    const w = wfBy[t.workflow_key || ''] || null;
    const label = w ? wfLabel(w, t.status) : (STATUS_LABEL[t.status] || PHASE[p].label);
    const dot = <span className="spill__dot" style={{ background: PHASE[p].color }} />;
    if (!w) return <span className="spill">{dot}{label}</span>;
    return (
      <button type="button" className="spill spill--btn" title={`${label} — change stage`}
        onClick={(e) => {
          e.stopPropagation();          // the row itself opens the task
          openMenu(e.currentTarget, wfMoveMenuItems(w, t.status, (to) => moveTask(t, w, to)));
        }}>
        {dot}<span className="spill__t">{label}</span><Icon name="chevDown" size={10} />
      </button>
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
                  /* Only when the ROW itself has focus. Without the target check, Enter on the stage
                     pill inside it would open the menu AND open the task. */
                  onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTask(t); } }}>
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
  /* BOARD = THE Act board, scoped to the selected ticket type across every initiative. It is an
     ELEMENT, not a locally-declared component: a `const Board = () => …` gets a fresh function
     identity on every render, so React would unmount/remount BoardView — and BoardView owns the
     drag state, which would be wiped mid-drag. `boardKey`/`scopeOf` are the only two things that
     differ from the Act tab's own usage of it. */
  const body = view === 'list' ? <List /> : view === 'table' ? <Table /> : (
    !pool.length ? <Empty /> : (
      <BoardView
        tasks={visible} allTasks={pool} workflow={repWf} wfBy={wfBy} workflows={allWfs}
        boardKey={bind} scopeOf={bindOf}
        onOpen={(t) => openTask(t)} onTransition={doTransition} />
    )
  );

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
              {/* TICKET TYPE = the board's SCOPE, not a filter — which workflow's stages ARE the
                  columns. It sat three clicks deep inside the Filter popover; it now sits in the
                  header beside the view switcher, exactly where Act puts its board selector. Every
                  type present is listed with its count, so nothing in the queue is unreachable. */}
              {view === 'board' && binds.length > 0 && (
                <Select
                  className="actx-wfsel" sm value={bind} onChange={setBind}
                  aria-label="Ticket type"
                  title="Board — the ticket type whose workflow stages are the columns"
                  options={binds.map((b) => ({
                    value: b.key, label: b.label, icon: TYPE_ICON[b.key] || 'layers',
                    sub: `${b.count} ticket${b.count === 1 ? '' : 's'}`,
                  }))}
                />
              )}
              <SectionFilter
                ariaLabel="Filter tasks"
                rows={[
                  { key: 'ini', label: 'Initiative', value: f.ini, allValue: '', search: true,
                    onChange: (v) => setFilter({ ini: v }),
                    options: [{ value: '', label: 'All initiatives', count: pool.length },
                      ...iniList.map((x) => ({ value: x.id, label: `${x.code} · ${x.name}`,
                        count: pool.filter((t) => t.initiative_id === x.id).length }))] },
                  { key: 'pri', label: 'Priority', value: f.pri, allValue: '',
                    onChange: (v) => setFilter({ pri: v }),
                    options: [{ value: '', label: 'All priorities' },
                      ...Object.entries(PRIORITY_META).map(([k, m]) => ({ value: k, label: m.label }))] },
                  { key: 'metric', label: 'Status', value: f.metric, allValue: '',
                    onChange: (v) => setFilter({ metric: v }),
                    options: [{ value: '', label: 'All statuses' },
                      ...Object.entries(METRICS).map(([k, m]) => ({ value: k, label: m.label }))] },
                  /* Grouping is not a filter, but it belongs with them in one control — it never
                     counts toward the active badge because its "all" value IS the default. LIST
                     ONLY: the board's columns are the workflow's stages, so a "group by priority"
                     row offered there would silently do nothing. */
                  view === 'list' ? { key: 'group', label: 'Group by', value: group, allValue: 'phase',
                    onChange: setGroup,
                    options: Object.entries(GROUPS).map(([k, label]) => ({ value: k, label })) } : null,
                ].filter(Boolean)}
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
