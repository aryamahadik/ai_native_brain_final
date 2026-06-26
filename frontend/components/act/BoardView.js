// Act → Board: a kanban with the THREE different flow column-sets. Tech's git-driven columns (In Progress /
// In Review / Merged) are AUTO (locked, system-advanced); only To Do / Done / Cancel are draggable. Cards open
// the task drawer. Sub-bugs surface as a count badge on the parent card.
import React, { useMemo, useState } from 'react';
import { toast } from '@/lib/notify';
import { Ic } from './icons';
import { FLOW_COLUMNS, AUTO_COLUMNS, STATUS_LABEL, FLOW_META, PRIORITY_META, ActAvatar, isClosed, childrenOf } from './util';

export default function BoardView({ tasks, allTasks, flow, onOpen, onTransition }) {
  const [drag, setDrag] = useState(null);
  const tree = allTasks || tasks;
  const cols = FLOW_COLUMNS[flow] || FLOW_COLUMNS.tech;
  const auto = AUTO_COLUMNS[flow] || new Set();

  const top = useMemo(() => tasks.filter((t) => !t.parent_id && t.flow === flow), [tasks, flow]);
  const byCol = useMemo(() => {
    const m = {}; cols.forEach((c) => { m[c] = []; });
    top.forEach((t) => {
      const canceled = (t.cross_flags || []).includes('canceled');
      const k = canceled ? null : (m[t.status] ? t.status : 'todo');
      if (k) m[k].push(t);
    });
    return m;
  }, [top, cols]);

  const drop = (to) => {
    if (!drag) return;
    const t = drag; setDrag(null);
    if (t.status === to) return;
    if (auto.has(to)) { toast(`“${STATUS_LABEL[to]}” is set automatically when a PR ${to === 'merged' ? 'merges' : 'opens'}.`); return; }
    if (auto.has(t.status) && to !== 'canceled') { toast('This column advances from git — drop only To Do / Cancel.'); return; }
    onTransition(t.id, to);
  };

  return (
    <div className="act-board">
      {flow === 'tech' && (
        <div className="act-board-hint"><Ic k="branch" size={13} /> Tech tasks advance from git — drag only To&nbsp;Do / Cancel; the rest are automatic.</div>
      )}
      <div className="act-board-cols">
        {cols.map((c) => (
          <div key={c} className={`act-col${auto.has(c) ? ' act-col--auto' : ''}`}
            onDragOver={(e) => e.preventDefault()} onDrop={() => drop(c)}>
            <div className="act-col-head">
              <span className="act-col-name">{STATUS_LABEL[c]}</span>
              <span className="act-col-count">{(byCol[c] || []).length}</span>
              {auto.has(c) && <span className="act-col-auto" title="Set automatically from git">AUTO</span>}
            </div>
            <div className="act-col-body">
              {(byCol[c] || []).map((t) => (
                <Card key={t.id} t={t} tasks={tree} onOpen={onOpen}
                  draggable={!auto.has(t.status) || c === 'todo'}
                  onDragStart={() => setDrag(t)} />
              ))}
              {(byCol[c] || []).length === 0 && <div className="act-col-empty">—</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Card({ t, tasks, onOpen, draggable, onDragStart }) {
  const fm = FLOW_META[t.flow] || FLOW_META.tech;
  const pm = PRIORITY_META[t.priority] || PRIORITY_META.medium;
  const kids = childrenOf(t.id, tasks);
  const openBugs = kids.filter((k) => k.kind === 'subbug' && !isClosed(k)).length;
  const blocked = (t.cross_flags || []).includes('blocked') || (t.cross_flags || []).includes('blocked_in_progress') || (t.blocked_by || []).length > 0;
  const regression = (t.sched?.cause || {}).kind === 'regression';
  return (
    <div className={`act-card${regression ? ' act-card--reg' : ''}${blocked ? ' act-card--blocked' : ''}`} draggable={draggable}
      onDragStart={onDragStart} onClick={() => onOpen(t)} role="button" tabIndex={0}
      style={{ '--prio': pm.color }}>
      <div className="act-card-edge" style={{ background: pm.color }} />
      <div className="act-card-top">
        <span className="act-card-ref">{t.human_id || t.task_ref}</span>
        <span className="act-card-prio" style={{ color: pm.color }} title={`${pm.label} priority`}>
          <Ic k="flag" size={11} fill /></span>
      </div>
      <div className="act-card-title">{t.title}</div>
      <div className="act-card-meta">
        <span className="act-chip" style={{ color: fm.color, borderColor: fm.color }}>{fm.label}</span>
        {t.dev_hours ? <span className="act-chip act-chip--ghost"><Ic k="clock" size={10} /> {t.dev_hours}h</span> : null}
        {blocked && <span className="act-chip act-chip--block"><Ic k="link" size={10} /> blocked</span>}
        {openBugs > 0 && <span className="act-chip act-chip--bug"><Ic k="bug" size={10} /> {openBugs}</span>}
        <span className="act-card-spacer" />
        {t.assignee?.id ? <ActAvatar person={t.assignee} size={22} /> : <span className="act-av-empty" />}
      </div>
    </div>
  );
}
