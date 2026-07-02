// Act → Board: a kanban with the THREE different flow column-sets. Tech's git-driven columns (In Progress /
// In Review / Merged) are AUTO (locked, system-advanced); only To Do / Done / Cancel are draggable. Cards open
// the task drawer. Sub-bugs surface as a count badge on the parent card.
//
// Re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only presentation swapped). Renders on the
// atmos kanban vocabulary — `.kb`/`.kb-cap`/`.kb-cols`/`.kb-col`/`.kb-card` + `TaskChip`/`Label`/`.spill__dot`.
import React, { useMemo, useState } from 'react';
import { toast } from '@/lib/notify';
import { Ic } from './icons';
import { FLOW_COLUMNS, AUTO_COLUMNS, STATUS_LABEL, FLOW_META, PRIORITY_META, ActAvatar, isClosed, childrenOf } from './util';
import { TaskChip, Label } from '@/components/atmos-ui';

export default function BoardView({ tasks, allTasks, flow, onOpen, onTransition }) {
  const [drag, setDrag] = useState(null);
  const tree = allTasks || tasks;
  const cols = FLOW_COLUMNS[flow] || FLOW_COLUMNS.tech;
  const auto = AUTO_COLUMNS[flow] || new Set();
  const fm = FLOW_META[flow] || FLOW_META.tech;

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
    <div >
      <div >
        <span >FLOW</span>
        <TaskChip color={fm.color}>{fm.label}</TaskChip>
        <span >{top.length} task{top.length === 1 ? '' : 's'}</span>
        {flow === 'tech' && (
          <span  >
            <Ic k="branch" size={12} /> git-driven — drag only To&nbsp;Do / Cancel</span>
        )}
      </div>
      <div >
        <div >
          {cols.map((c) => (
            <div key={c} 
              onDragOver={(e) => e.preventDefault()} onDrop={() => drop(c)}>
              <div >
                <span >
                  {auto.has(c) && <span   />}
                  {STATUS_LABEL[c]}
                </span>
                <span  >
                  {auto.has(c) && <Label title="Set automatically from git">AUTO</Label>}
                  <span >{(byCol[c] || []).length}</span>
                </span>
              </div>
              <div >
                {(byCol[c] || []).map((t) => (
                  <Card key={t.id} t={t} tasks={tree} onOpen={onOpen}
                    draggable={!auto.has(t.status) || c === 'todo'}
                    onDragStart={() => setDrag(t)} />
                ))}
                {(byCol[c] || []).length === 0 && <div  >Empty</div>}
              </div>
            </div>
          ))}
        </div>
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
    <div  draggable={draggable}
      onDragStart={onDragStart} onClick={() => onOpen(t)} role="button" tabIndex={0}
      >
      <div >
        <span >{t.human_id || t.task_ref}</span>
        <TaskChip color={fm.color}>{fm.label}</TaskChip>
        <span  />
        <span  title={`${pm.label} priority`}>
          <Ic k="flag" size={11} fill /></span>
        {blocked && <span  title="Blocked"><Ic k="link" size={11} /></span>}
      </div>
      <div >{t.title}</div>
      <div >
        {t.dev_hours ? <span ><Ic k="clock" size={10} /> {t.dev_hours}h</span> : null}
        {openBugs > 0 && <Label ><Ic k="bug" size={10} /> {openBugs}</Label>}
        <span  />
        {t.assignee?.id ? <ActAvatar person={t.assignee} size={20} /> : <span   />}
      </div>
    </div>
  );
}
