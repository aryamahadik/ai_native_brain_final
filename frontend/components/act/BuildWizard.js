// Act build wizard (step 1 of the build sequence): AI drafts the task list FROM the chosen solution; the owner
// finalizes it (edit titles, flow-type, add/remove), then creates the tasks. Hours/deps/assignment happen next
// in the Plan table. Grounded + honest — the draft is a labeled scaffold, never a fabricated certainty.
import React, { useEffect, useState } from 'react';
import { toast } from '@/lib/notify';
import Dropdown from '@/components/ui/Dropdown';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { FLOW_META } from './util';

const FLOW_OPTS = [
  { value: 'tech', label: 'Tech' }, { value: 'nontech', label: 'Non-tech' }, { value: 'design', label: 'Design' },
];

export default function BuildWizard({ iid, solution, onCreated }) {
  const [rows, setRows] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    api.draftTasks(iid).then((r) => {
      if (!live) return;
      setRows((r.tasks || []).map((t, i) => ({ ...t, _k: i })));
      setNote(r.note || '');
    }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [iid]);

  const upd = (k, patch) => setRows((rs) => rs.map((r) => (r._k === k ? { ...r, ...patch } : r)));
  const del = (k) => setRows((rs) => rs.filter((r) => r._k !== k));
  const add = () => setRows((rs) => [...rs, { _k: Date.now(), title: '', flow: 'tech', dev_hours: 8, rationale: 'Added by you' }]);

  const create = async () => {
    const clean = (rows || []).filter((r) => (r.title || '').trim());
    if (!clean.length) { toast('Add at least one task.'); return; }
    setBusy(true);
    try { const r = await api.createTasks(iid, clean); onCreated(r.tasks || []); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };

  if (err) return <div className="act-empty">Couldn’t draft tasks — <button className="act-link" onClick={() => location.reload()}>retry</button> or add tasks by hand.</div>;
  if (!rows) return <div className="act-wiz"><div className="act-wiz-head"><Ic k="spark" size={16} /> Drafting tasks from your solution…</div><div className="act-skel" /><div className="act-skel" /><div className="act-skel" /></div>;

  return (
    <div className="act-wiz">
      <div className="act-wiz-head">
        <div><span className="act-eyebrow"><Ic k="spark" size={13} /> Build the work</span>
          <h3 className="act-wiz-title">Tasks for: {(solution || {}).statement || 'the chosen solution'}</h3></div>
      </div>
      {note && <div className="act-wiz-note">{note}</div>}
      <div className="act-wiz-rows">
        {rows.map((r) => (
          <div key={r._k} className="act-wiz-row">
            <span className="act-wiz-dot" style={{ background: (FLOW_META[r.flow] || FLOW_META.tech).color }} />
            <input className="act-wiz-in" value={r.title} placeholder="Task title…"
              onChange={(e) => upd(r._k, { title: e.target.value })} />
            <Dropdown value={r.flow} onChange={(v) => upd(r._k, { flow: v })} options={FLOW_OPTS} minWidth={110} />
            <span className="act-wiz-rat" title={r.rationale}>{(r.rationale || '').slice(0, 40)}</span>
            <button className="act-iconbtn" onClick={() => del(r._k)} aria-label="Remove"><Ic k="trash" size={14} /></button>
          </div>
        ))}
      </div>
      <div className="act-wiz-foot">
        <button className="act-ghost" onClick={add}><Ic k="plus" size={14} /> Add task</button>
        <button className="act-primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : `Create ${rows.filter((r) => r.title.trim()).length} tasks →`}</button>
      </div>
    </div>
  );
}
