// Act → new-signal proposals. When a NEW signal is attached to the chosen solution during Act, the AI proposes
// a task for it (deduped against existing tasks). The owner REVIEWS each proposal — edits the title/flow if they
// want — and approves (the task is created + added to Act) or dismisses. Duplicates are flagged, not auto-added.
import React, { useState } from 'react';
import { toast } from '@/lib/notify';
import Dropdown from '@/components/ui/Dropdown';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { FLOW_META } from './util';

const FLOW_OPTS = [{ value: 'tech', label: 'Tech' }, { value: 'nontech', label: 'Non-tech' }, { value: 'design', label: 'Design' }];

export default function ProposalsPanel({ iid, proposals, onChanged }) {
  if (!proposals || proposals.length === 0) return null;
  return (
    <div className="act-props">
      <div className="act-props-head">
        <span className="act-props-badge"><Ic k="spark" size={13} /> {proposals.length}</span>
        <span className="act-props-title">New signal{proposals.length > 1 ? 's' : ''} aligned with your solution</span>
        <span className="act-props-sub">Review each proposed task — approve to add it to Act, or dismiss.</span>
      </div>
      <div className="act-props-list">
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
      <div className="act-prop-signal">
        <Ic k="dot" size={9} fill />
        <span className="act-prop-label" title={p.label}>{p.label || 'New signal'}</span>
        {p.worth && <span className={`act-prop-worth act-prop-worth--${String(p.worth).toLowerCase()}`}>{p.worth}{p.worth_score != null ? ` ${p.worth_score}` : ''}</span>}
        {p.source && <span className="act-prop-src">{p.source}</span>}
      </div>

      <div className="act-prop-task">
        <span className="act-prop-arrow"><Ic k="arrowR" size={13} /></span>
        <span className="act-prop-flowdot" style={{ background: (FLOW_META[flow] || FLOW_META.tech).color }} />
        <input className="act-prop-in" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Dropdown value={flow} onChange={setFlow} options={FLOW_OPTS} minWidth={104} />
        <span className="act-prop-hrs">{p.proposed.dev_hours}h</span>
      </div>

      {dup && <div className="act-prop-dupwarn"><Ic k="warn" size={12} /> Looks like <b>{dup}</b> already covers this — approve only if it’s genuinely new.</div>}

      <div className="act-prop-acts">
        <button className="act-prop-dismiss" disabled={busy} onClick={dismiss}>Dismiss</button>
        <button className={`act-prop-approve${dup ? ' act-prop-approve--warn' : ''}`} disabled={busy} onClick={approve}>
          <Ic k="check" size={13} /> {busy ? 'Adding…' : dup ? 'Add anyway' : 'Approve & add'}</button>
      </div>
    </div>
  );
}
