// Act → Board — ported to the atmos-react reference ActBoardView. One column per STAGE of the selected
// workflow (its FLOW_COLUMNS), grouped by our task `status`. Cards match the reference kb-card exactly
// (ID · type chip · flag/block · title · labels · priority tag · est · move-to menu). Wired to our live
// backend: a card move calls transitionTask(id, targetStatus); tech's git-driven columns stay auto
// (locked, system-advanced) — dropping onto them is guarded like before.
import React, { useMemo, useState } from 'react';
import { toast } from '@/lib/notify';
import {
  AUTO_COLUMNS, STATUS_LABEL, FLOW_META, PRIORITY_META, PHASE_META, PHASE_OF, PHASE_ORDER,
  priToTag, isClosed, childrenOf,
} from './util';
import { Icon, Menu } from '@/components/atmos-ui';

// ---- Act atoms (reference ActTypeChip / ActPrioTag) — the exact act.css classes -----------------
function ActTypeChip({ flow, bug }) {
  const meta = bug ? { short: 'Bug', color: '#c0432f' } : (FLOW_META[flow] || FLOW_META.tech);
  return <span className="tchip" style={{ '--tc': meta.color }}>{meta.short}</span>;
}
function ActPrioTag({ priority }) {
  const pr = PRIORITY_META[priority] || PRIORITY_META.medium;
  return (
    <span className="prio" title={`Priority · ${pr.label}`}>
      <span className="prio__dot" style={{ background: pr.color }} />{priToTag(priority)}
    </span>
  );
}
const ActLabels = ({ labels }) => (labels && labels.length
  ? labels.map((l) => <span key={l} className="lbl">{l}</span>) : null);

const isBug = (t) => t.kind === 'subbug';
const isBlocked = (t) => (t.blocked_by || []).length > 0
  || (t.cross_flags || []).includes('blocked') || (t.cross_flags || []).includes('blocked_in_progress');

// board sort — by phase, then priority, then id (reference compareTickets).
const PRI_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
function compareTasks(a, b) {
  return (
    PHASE_ORDER.indexOf(PHASE_OF(a.status)) - PHASE_ORDER.indexOf(PHASE_OF(b.status))
    || (PRI_RANK[a.priority] ?? 2) - (PRI_RANK[b.priority] ?? 2)
    || ((a.human_id || a.id) > (b.human_id || b.id) ? 1 : -1)
  );
}

// column header icon per universal phase (mirrors the My Tasks / Initiatives kanban icon chips).
const PHASE_ICON = { todo: 'clock', progress: 'spark', review: 'search', done: 'check' };

export default function BoardView({ tasks, allTasks, flow, onOpen, onTransition }) {
  const [drag, setDrag] = useState(null);
  const [overCol, setOverCol] = useState(null);    // column being drag-hovered → drop affordance
  const [moveMenu, setMoveMenu] = useState(null);   // { rect, id }
  const tree = allTasks || tasks;
  const cols = FLOW_META[flow]?.columns || FLOW_META.tech.columns;
  const auto = AUTO_COLUMNS[flow] || new Set();
  const meta = FLOW_META[flow] || FLOW_META.tech;

  const inType = useMemo(() => tasks.filter((t) => !t.parent_id && t.flow === flow), [tasks, flow]);
  const byCol = useMemo(() => {
    const m = {}; cols.forEach((c) => { m[c] = []; });
    inType.forEach((t) => {
      const canceled = (t.cross_flags || []).includes('canceled');
      const k = canceled ? null : (m[t.status] ? t.status : 'todo');
      if (k) m[k].push(t);
    });
    Object.keys(m).forEach((k) => m[k].sort(compareTasks));
    return m;
  }, [inType, cols]);

  const move = (id, to) => {
    const t = tree.find((x) => x.id === id); if (!t || t.status === to) return;
    if (auto.has(to)) { toast(`“${STATUS_LABEL[to]}” is set automatically when a PR ${to === 'merged' ? 'merges' : 'opens'}.`); return; }
    if (auto.has(t.status) && to !== 'canceled') { toast('This column advances from git — drop only To Do / Cancel.'); return; }
    onTransition(id, to);
  };
  const endDrag = () => { setDrag(null); setOverCol(null); };
  const drop = (to) => { const t = drag; endDrag(); if (!t) return; move(t.id, to); };

  if (!tasks.length) return <ActEmpty />;

  if (inType.length === 0) {
    return (
      <div className="actx-empty" style={{ flex: 1 }}>
        <div className="actx-empty__i"><Icon name="grid" size={22} /></div>
        <h3>No {meta.label.toLowerCase()} tickets</h3>
        <p className="muted">Switch the workflow above, or create a task on this workflow.</p>
      </div>
    );
  }

  return (
    <>
      <div className="kanban act-kanban">
        {cols.map((c) => {
          const ph = PHASE_OF(c);
          const items = byCol[c] || [];
          return (
            <div key={c} className={`kcol act-kcol ${overCol === c ? 'is-over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); if (drag && overCol !== c) setOverCol(c); }}
              onDragLeave={(e) => { if (overCol === c && !e.currentTarget.contains(e.relatedTarget)) setOverCol(null); }}
              onDrop={() => drop(c)}>
              <div className="kcol__head">
                <span className="kcol__ico" style={{ color: PHASE_META[ph].color, background: `color-mix(in srgb, ${PHASE_META[ph].color} 14%, transparent)` }}>
                  <Icon name={PHASE_ICON[ph]} size={14} />
                </span>
                <span className="kcol__name" title={STATUS_LABEL[c] || c}>{STATUS_LABEL[c] || c}</span>
                <span className="kcol__n">{items.length}</span>
              </div>
              <div className="act-kcol__body">
                {items.length
                  ? items.map((t) => (
                    <ActBoardCard key={t.id} t={t} tree={tree} onOpen={onOpen}
                      draggable={!auto.has(t.status) || c === 'todo'}
                      dragging={!!drag && drag.id === t.id}
                      onDragStart={() => setDrag(t)}
                      onDragEnd={endDrag}
                      onMoveMenu={(el) => setMoveMenu({ rect: el.getBoundingClientRect(), id: t.id })} />
                  ))
                  : <div className="act-kcol__empty faint">None</div>}
              </div>
            </div>
          );
        })}
      </div>
      {moveMenu && (
        <Menu anchorRect={moveMenu.rect} close={() => setMoveMenu(null)}
          items={cols.map((c) => ({
            label: STATUS_LABEL[c] || c, dot: PHASE_META[PHASE_OF(c)].color,
            onClick: () => move(moveMenu.id, c),
          }))} />
      )}
    </>
  );
}

export function ActBoardCard({ t, tree, onOpen, draggable, dragging, onDragStart, onDragEnd, onMoveMenu }) {
  const bug = isBug(t);
  const openBugs = childrenOf(t.id, tree).filter((k) => k.kind === 'subbug' && !isClosed(k)).length;
  return (
    <div className={`kcard act-card ${dragging ? 'is-drag' : ''}`} data-card={t.id} draggable={draggable}
      onDragStart={onDragStart} onDragEnd={onDragEnd}
      onClick={(e) => { if (e.target.closest('button')) return; onOpen(t); }} role="button" tabIndex={0}>
      <div className="act-card__top">
        <span className="act-card__id">{t.human_id || t.task_ref || t.id}</span>
        <ActTypeChip flow={t.flow} bug={bug} />
        {bug && <span className="kb-flag" title="Bug"><Icon name="flag" size={10} /></span>}
        {isBlocked(t) && <span className="kb-block" title="Blocked"><Icon name="link" size={10} /></span>}
      </div>
      <div className={`act-card__t ${isClosed(t) ? 'lst-title--done' : ''}`}>{t.title}</div>
      {(t.labels || []).length > 0 && <div className="act-card__labels"><ActLabels labels={t.labels} /></div>}
      <div className="act-card__foot">
        <ActPrioTag priority={t.priority} />
        {t.dev_hours ? <span className="act-card__est"><Icon name="clock" size={10} />{t.dev_hours}h</span> : null}
        {openBugs > 0 && <span className="lbl"><Icon name="flag" size={10} /> {openBugs}</span>}
        <span className="grow" />
        <button className="act-card__move" title="Move to…"
          onClick={(e) => { e.stopPropagation(); onMoveMenu(e.currentTarget); }}>
          <Icon name="move" size={12} />
        </button>
      </div>
    </div>
  );
}

export function ActEmpty() {
  return (
    <div className="actx-empty">
      <div className="actx-empty__i"><Icon name="search" size={22} /></div>
      <h3>Nothing here</h3>
      <p className="muted">No tasks match — adjust filters or clear the search.</p>
    </div>
  );
}
