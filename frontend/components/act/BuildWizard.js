import React, { useEffect, useState } from 'react';
import { toast } from '@/lib/notify';
import { Button, IconButton, Select, Icon, Skeleton, EmptyState } from '@/components/atmos-ui';
import api from '@/lib/actApi';
import { FLOW_META } from './util';

const FLOW_OPTS = [
  { value: 'tech', label: 'Tech', dot: FLOW_META.tech.color },
  { value: 'nontech', label: 'Non-tech', dot: FLOW_META.nontech.color },
  { value: 'design', label: 'Design', dot: FLOW_META.design.color },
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
  const add = () => setRows((rs) => [...rs, { _k: `n${Date.now()}`, title: '', flow: 'tech', dev_hours: 8, rationale: '', description: '' }]);

  const create = async () => {
    const clean = (rows || []).filter((r) => (r.title || '').trim());
    if (!clean.length) { toast('Add at least one task.'); return; }
    setBusy(true);
    try { const r = await api.createTasks(iid, clean); onCreated(r.tasks || []); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };

  if (err) return (
    <div >
      <EmptyState icon="flag" title="Couldn’t plan the tasks">
        <Button variant="ghost" size="sm" icon="refresh" onClick={() => location.reload()}>Retry</Button>
        {' '}or add tasks by hand.
      </EmptyState>
    </div>
  );

  if (!rows) {
    return (
      <div >
        <div >
          <span ><Icon name="spark" size={13} /> AI TASK PLAN</span>
          <h3  ><Icon name="refresh" size={16}  /> Analysing your solution &amp; the investigation…</h3>
          <p  >Breaking the chosen solution into the right set of tasks.</p>
        </div>
        <div >{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={64}  />)}</div>
      </div>
    );
  }

  const n = rows.filter((r) => (r.title || '').trim()).length;
  const techN = rows.filter((r) => r.flow === 'tech' && (r.title || '').trim()).length;

  return (
    <div >
      <div >
        <span ><Icon name="spark" size={13} /> AI TASK PLAN</span>
        <h3  >{n} task{n === 1 ? '' : 's'} for your solution</h3>
        <p  >{(solution || {}).statement || 'the chosen solution'}</p>
        {note && <p  >{note}</p>}
      </div>

      <div >
        {rows.map((r) => {
          const fm = FLOW_META[r.flow] || FLOW_META.tech;
          return (
            <div key={r._k}  >
              <span   />
              <div  >
                <Select value={r.flow} options={FLOW_OPTS} onChange={(v) => upd(r._k, { flow: v })} width={116} sm />
                {r.flow === 'tech' && <span  ><Icon name="layers" size={11} /> analyses code</span>}
                <span  ><Icon name="clock" size={11} /> {r.dev_hours || 0}h</span>
                <span  />
                <IconButton variant="ghost" size="sm" icon="trash" aria-label="Remove task" onClick={() => del(r._k)} />
              </div>
              <input   value={r.title} placeholder="Task title…"
                onChange={(e) => upd(r._k, { title: e.target.value })} />
              {(r.description || r.rationale) && (
                <p  >{r.description || r.rationale}</p>
              )}
            </div>
          );
        })}
      </div>

      <div  >
        <Button variant="ghost" size="sm" icon="plus" onClick={add}>Add task</Button>
        <div  >
          {techN > 0 && <span  >{techN} technical task{techN === 1 ? '' : 's'} will analyse the codebase</span>}
          <Button variant="accent" pill iconRight="arrowR" disabled={busy} onClick={create}>{busy ? 'Creating…' : `Create ${n} task${n === 1 ? '' : 's'}`}</Button>
        </div>
      </div>
    </div>
  );
}
