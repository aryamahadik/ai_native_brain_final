// Act filter bar — filters everywhere (shared across Board/Gantt). Assignee · flow · status · open-bug · blocked.
// Re-skinned onto atmos-ui (Path A: value/onChange/derived options UNCHANGED, only presentation swapped) — the
// selects are the atmos Select (the ONLY select; native <select>/Dropdown banned), each option carrying its
// visual identity (people → avatar, flow/status → colored dot); the toggle filters are atmos Chips (active =
// solid ink, NOT orange); Clear is a ghost Button. Scoped under `.atmos-ui`.
import React from 'react';
import { Select, Chip, Button, Icon } from '@/components/atmos-ui';
import { STATUS_LABEL, FLOW_META } from './util';

// status/flow dots via the categorical state hues (allowed data color)
const STATUS_DOT = {
  todo: 'var(--text-3)', in_progress: 'var(--info)', in_review: 'var(--warn)',
  merged: 'var(--info)', verifying: 'var(--warn)', approved: 'var(--success)', done: 'var(--success)',
};

export default function FilterBar({ tasks, members, value, onChange }) {
  const f = value;
  const set = (patch) => onChange({ ...f, ...patch });
  const active = !!(f.assignee || f.flow || f.status || f.openBug || f.blocked);
  const assigneeOpts = [{ value: '', label: 'Anyone' }, { value: '__un', label: 'Unassigned' }]
    .concat((members || []).map((m) => ({ value: m.id, label: m.name, avatar: m.name })));
  const flowOpts = [{ value: '', label: 'Any flow' }].concat(
    Object.keys(FLOW_META).map((k) => ({ value: k, label: FLOW_META[k].label, dot: FLOW_META[k].color })));
  const statusOpts = [{ value: '', label: 'Any status' }].concat(
    Object.entries(STATUS_LABEL).map(([k, v2]) => ({ value: k, label: v2, dot: STATUS_DOT[k] })));
  return (
    <div className="atmos-ui act-filters">
      <Icon name="filter" size={13} className="act-filters-ic" style={{ color: 'var(--text-3)', flex: 'none' }} />
      <Select value={f.assignee || ''} onChange={(v) => set({ assignee: v })} options={assigneeOpts} placeholder="Anyone" width={120} sm />
      <Select value={f.flow || ''} onChange={(v) => set({ flow: v })} options={flowOpts} placeholder="Any flow" width={104} sm />
      <Select value={f.status || ''} onChange={(v) => set({ status: v })} options={statusOpts} placeholder="Any status" width={116} sm />
      <Chip mono active={!!f.openBug} onClick={() => set({ openBug: !f.openBug })} style={{ cursor: 'pointer' }}>
        <Icon name="flag" size={12} /> Open bugs
      </Chip>
      <Chip mono active={!!f.blocked} onClick={() => set({ blocked: !f.blocked })} style={{ cursor: 'pointer' }}>
        <Icon name="link" size={12} /> Blocked
      </Chip>
      {active && <Button variant="ghost" size="sm" onClick={() => onChange({})}>Clear</Button>}
    </div>
  );
}
