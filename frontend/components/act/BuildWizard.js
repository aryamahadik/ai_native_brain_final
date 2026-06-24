// Act task-plan review (Move to Act): the AI decomposes the chosen solution — using the investigation metadata —
// into the RIGHT set of typed tasks (variable count, tech/design/nontech). The PM reviews/edits/removes/adds, then
// creates them; technical tasks then analyse the codebase. Clean, premium, one card per task.
import React, { useEffect, useState } from 'react';
import { toast } from '@/lib/notify';
import Dropdown from '@/components/ui/Dropdown';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { FLOW_META } from './util';

const FLOW_OPTS = [{ value: 'tech', label: 'Tech' }, { value: 'nontech', label: 'Non-tech' }, { value: 'design', label: 'Design' }];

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

  if (err) return <div className="act-empty">Couldn’t plan the tasks — <button className="act-link" onClick={() => location.reload()}>retry</button> or add tasks by hand.</div>;

  if (!rows) {
    return (
      <div className="act-build">
        <div className="act-build-head">
          <span className="act-eyebrow"><Ic k="spark" size={13} /> AI task plan</span>
          <h3 className="act-build-title"><span className="act-ca-spin" /> Analysing your solution &amp; the investigation…</h3>
          <p className="act-build-sub">Breaking the chosen solution into the right set of tasks.</p>
        </div>
        <div className="act-build-list">{[0, 1, 2, 3].map((i) => <div key={i} className="act-skel" style={{ height: 64 }} />)}</div>
      </div>
    );
  }

  const n = rows.filter((r) => (r.title || '').trim()).length;
  const techN = rows.filter((r) => r.flow === 'tech' && (r.title || '').trim()).length;

  return (
    <div className="act-build">
      <div className="act-build-head">
        <span className="act-eyebrow"><Ic k="spark" size={13} /> AI task plan</span>
        <h3 className="act-build-title">{n} task{n === 1 ? '' : 's'} for your solution</h3>
        <p className="act-build-sub">{(solution || {}).statement || 'the chosen solution'}</p>
        {note && <p className="act-build-note">{note}</p>}
      </div>

      <div className="act-build-list">
        {rows.map((r) => {
          const fm = FLOW_META[r.flow] || FLOW_META.tech;
          return (
            <div key={r._k} className="act-build-card" style={{ '--fc': fm.color }}>
              <div className="act-build-edge" style={{ background: fm.color }} />
              <div className="act-build-row1">
                <Dropdown value={r.flow} onChange={(v) => upd(r._k, { flow: v })} options={FLOW_OPTS} minWidth={104} />
                {r.flow === 'tech' && <span className="act-build-tag"><Ic k="rings" size={11} /> analyses code</span>}
                <span className="act-build-hrs"><Ic k="clock" size={11} /> {r.dev_hours || 0}h</span>
                <span className="act-build-spacer" />
                <button className="act-iconbtn" onClick={() => del(r._k)} aria-label="Remove task"><Ic k="trash" size={15} /></button>
              </div>
              <input className="act-build-titlein" value={r.title} placeholder="Task title…"
                onChange={(e) => upd(r._k, { title: e.target.value })} />
              {(r.description || r.rationale) && (
                <p className="act-build-why">{r.description || r.rationale}</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="act-build-foot">
        <button className="act-ghost" onClick={add}><Ic k="plus" size={14} /> Add task</button>
        <div className="act-build-foot-r">
          {techN > 0 && <span className="act-build-foot-note">{techN} technical task{techN === 1 ? '' : 's'} will analyse the codebase</span>}
          <button className="act-primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : `Create ${n} task${n === 1 ? '' : 's'} →`}</button>
        </div>
      </div>
    </div>
  );
}
