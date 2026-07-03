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
    <div className="tkt-card" style={{ marginBottom: 16 }}>
      <div className="tkt-sec">
        <span className="row gap2" style={{ alignItems: 'center' }}>
          <span className="chip chip--accent"><Icon name="spark" size={13} /> {proposals.length} NEW</span>
          <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>New signal{proposals.length > 1 ? 's' : ''} aligned with your solution</span>
        </span>
        <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 6 }}>Review each proposed task — approve to add it to Act, or dismiss.</p>
      </div>
      <div>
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
    <div className="tkt-sec">
      <div className="row gap2" style={{ alignItems: 'center' }}>
        <span className="dot dot--accent" />
        <span className="strong" style={{ fontSize: 'var(--t-sm)' }} title={p.label}>{p.label || 'New signal'}</span>
        {p.worth && <span className="lbl">{p.worth}{p.worth_score != null ? ` ${p.worth_score}` : ''}</span>}
        {p.source && <span className="mono faint" style={{ fontSize: 10 }}>{p.source}</span>}
      </div>

      <div className="row gap2" style={{ alignItems: 'center', marginTop: 9 }}>
        <span className="faint"><Icon name="arrowR" size={13} /></span>
        <input className="tkt-input grow" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Select value={flow} options={FLOW_OPTS} onChange={setFlow} width={116} sm />
        <span className="mono faint" style={{ fontSize: 11 }}>{p.proposed.dev_hours}h</span>
      </div>

      {dup && (
        <div className="row gap2" style={{ alignItems: 'center', marginTop: 8, fontSize: 'var(--t-xs)', color: 'var(--warn)' }}>
          <Icon name="flag" size={12} /> Looks like <b className="strong">{dup}</b> already covers this — approve only if it’s genuinely new.
        </div>
      )}

      <div className="row gap2" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
        <Button variant="ghost" size="sm" disabled={busy} onClick={dismiss}>Dismiss</Button>
        <Button variant={dup ? 'default' : 'accent'} size="sm" pill icon="check" disabled={busy} onClick={approve}>
          {busy ? 'Adding…' : dup ? 'Add anyway' : 'Approve & add'}</Button>
      </div>
    </div>
  );
}
