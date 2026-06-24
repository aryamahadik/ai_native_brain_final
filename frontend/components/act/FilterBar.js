// Act filter bar — filters everywhere (shared across Board/Gantt). Assignee · flow · status · open-bug · blocked.
// Lightweight, premium chips; persists in the cockpit so it survives the view toggle.
import React from 'react';
import Dropdown from '@/components/ui/Dropdown';
import { Ic } from './icons';
import { STATUS_LABEL } from './util';

export default function FilterBar({ tasks, members, value, onChange }) {
  const f = value;
  const set = (patch) => onChange({ ...f, ...patch });
  const active = !!(f.assignee || f.flow || f.status || f.openBug || f.blocked);
  const assigneeOpts = [{ value: '', label: 'Anyone' }, { value: '__un', label: 'Unassigned' }]
    .concat((members || []).map((m) => ({ value: m.id, label: m.name })));
  return (
    <div className="act-filters">
      <Ic k="funnel" size={13} className="act-filters-ic" />
      <Dropdown value={f.assignee || ''} onChange={(v) => set({ assignee: v })} options={assigneeOpts} placeholder="Anyone" minWidth={120} />
      <Dropdown value={f.flow || ''} onChange={(v) => set({ flow: v })} placeholder="Any flow" minWidth={104}
        options={[{ value: '', label: 'Any flow' }, { value: 'tech', label: 'Tech' }, { value: 'nontech', label: 'Non-tech' }, { value: 'design', label: 'Design' }]} />
      <Dropdown value={f.status || ''} onChange={(v) => set({ status: v })} placeholder="Any status" minWidth={116}
        options={[{ value: '', label: 'Any status' }].concat(Object.entries(STATUS_LABEL).map(([k, v2]) => ({ value: k, label: v2 })))} />
      <button className={`act-fchip${f.openBug ? ' on' : ''}`} onClick={() => set({ openBug: !f.openBug })}><Ic k="bug" size={12} /> Open bugs</button>
      <button className={`act-fchip${f.blocked ? ' on' : ''}`} onClick={() => set({ blocked: !f.blocked })}><Ic k="link" size={12} /> Blocked</button>
      {active && <button className="act-fclear" onClick={() => onChange({})}>Clear</button>}
    </div>
  );
}
