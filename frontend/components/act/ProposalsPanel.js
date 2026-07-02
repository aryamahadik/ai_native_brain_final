// Act → new-signal proposals. When a NEW signal is attached to the chosen solution during Act, the AI proposes
// a task for it (deduped against existing tasks). The owner REVIEWS each proposal — edits the title/flow if they
// want — and approves (the task is created + added to Act) or dismisses. Duplicates are flagged, not auto-added.
//
// Re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only presentation swapped). Adopts the app3
// design language: `.eyebrow`/`.eyebrow--accent`, merged `.au-list` box + hairline rows, atmos Select/Input/Icon,
// mono instruments, one-accent discipline. Scoped under `.atmos-ui`; structural containers kept in act.css.
import React, { useState } from 'react';
import { toast } from '@/lib/notify';
import { Button, Select, Icon } from '@/components/atmos-ui';
import api from '@/lib/actApi';
import { FLOW_META } from './util';

const FLOW_OPTS = [
  { value: 'tech', label: 'Tech', dot: FLOW_META.tech.color },
  { value: 'nontech', label: 'Non-tech', dot: FLOW_META.nontech.color },
  { value: 'design', label: 'Design', dot: FLOW_META.design.color },
];

export default function ProposalsPanel({ iid, proposals, onChanged }) {
  if (!proposals || proposals.length === 0) return null;
  return (
    <div className="atmos-ui act-props">
      <div className="act-props-head">
        <span className="eyebrow eyebrow--accent"><Icon name="spark" size={13} /> {proposals.length} NEW</span>
        <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>New signal{proposals.length > 1 ? 's' : ''} aligned with your solution</span>
        <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Review each proposed task — approve to add it to Act, or dismiss.</span>
      </div>
      <div className="au-list act-props-list">
        {proposals.map((p) => <ProposalRow key={p.signal_id} iid={iid} p={p} onChanged={onChanged} />)}
      </div>
    </div>
  );
}

function ProposalRow({ iid, p, onChanged }) {
  const [title, setTitle] = useState(p.proposed.title);
  const [flow, setFlow] = useState(p.proposed.flow);
  const [busy, setBusy] = useState(false);
  const dup = p.duplicate_of;

  const approve = async () => {
    setBusy(true);
    try { const r = await api.approveProposal(iid, p.signal_id, { title, flow }); if (r.ok) { toast(`Added ${r.task?.task_ref || 'task'} to Act.`); onChanged(); } else toast('Could not add the task.'); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const dismiss = async () => {
    setBusy(true);
    try { await api.dismissProposal(iid, p.signal_id); onChanged(); } catch (e) { toast(e.message); } finally { setBusy(false); }
  };

  return (
    <div className={`act-prop${dup ? ' act-prop--dup' : ''}`}>
      <div className="act-prop-signal row gap2">
        <span className="dot" style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--text-3)', flex: 'none' }} />
        <span className="strong" style={{ fontSize: 'var(--t-sm)' }} title={p.label}>{p.label || 'New signal'}</span>
        {p.worth && <span className={`ini-conf__n ${String(p.worth).toLowerCase() === 'high' ? 'ini-conf__n--ready' : String(p.worth).toLowerCase() === 'low' ? 'ini-conf__n--low' : ''}`} style={{ fontSize: 'var(--t-micro)' }}>{p.worth}{p.worth_score != null ? ` ${p.worth_score}` : ''}</span>}
        {p.source && <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{p.source}</span>}
      </div>

      <div className="act-prop-task row gap2">
        <span className="faint" style={{ display: 'inline-flex' }}><Icon name="arrowR" size={13} /></span>
        <span className="dot" style={{ background: (FLOW_META[flow] || FLOW_META.tech).color, width: 8, height: 8, borderRadius: '50%', flex: 'none' }} />
        <input className="input" style={{ flex: 1, minWidth: 0 }} value={title} onChange={(e) => setTitle(e.target.value)} />
        <Select value={flow} options={FLOW_OPTS} onChange={setFlow} width={116} sm />
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{p.proposed.dev_hours}h</span>
      </div>

      {dup && (
        <div className="act-prop-dupwarn row gap2" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2)' }}>
          <Icon name="flag" size={12} /> Looks like <b className="strong">{dup}</b> already covers this — approve only if it’s genuinely new.
        </div>
      )}

      <div className="act-prop-acts row gap2" style={{ justifyContent: 'flex-end' }}>
        <Button variant="ghost" size="sm" disabled={busy} onClick={dismiss}>Dismiss</Button>
        <Button variant={dup ? 'default' : 'accent'} size="sm" pill icon="check" disabled={busy} onClick={approve}>
          {busy ? 'Adding…' : dup ? 'Add anyway' : 'Approve & add'}</Button>
      </div>
    </div>
  );
}
