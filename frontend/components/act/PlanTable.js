// Act Plan table — the build sequence steps 3-7 in one grid: set dev-hours (with the AI confidence chip),
// assign people (skill-ranked picker popover), set blocked-by, then Compute the schedule. Once computed the
// cockpit lands on the Gantt with the bars resolved.
import React, { useState } from 'react';
import { toast } from '@/lib/notify';
import Dropdown from '@/components/ui/Dropdown';
import { Ic } from './icons';
import api from '@/lib/actApi';
import PeoplePicker from './PeoplePicker';
import { FLOW_META, ActAvatar } from './util';

export default function PlanTable({ iid, tasks, members, onChanged, onComputed }) {
  const [pickFor, setPickFor] = useState(null);
  const [busy, setBusy] = useState(false);
  const top = tasks.filter((t) => !t.parent_id);

  const setHours = async (tid, h) => { try { await api.updateTask(tid, { dev_hours: Number(h) || 0 }); onChanged(); } catch (e) { toast(e.message); } };
  const setAssignee = async (tid, m) => { try { await api.updateTask(tid, { assignee: m ? { id: m.id, name: m.name, email: m.email, avatar: m.avatar } : {} }); onChanged(); } catch (e) { toast(e.message); } };
  const setBlocked = async (tid, list) => { try { await api.setBlockedBy(tid, list); onChanged(); } catch (e) { toast(e.message); } };

  const compute = async () => {
    setBusy(true);
    try { const r = await api.schedule(iid); onComputed(r); toast('Schedule computed.'); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };

  const totalHours = top.reduce((a, t) => a + (t.dev_hours || 0), 0);

  return (
    <div className="act-plan">
      <div className="act-plan-head">
        <span className="act-eyebrow">Plan the work — set hours, dependencies & owners, then compute</span>
        <button className="act-primary" disabled={busy} onClick={compute}><Ic k="gantt" size={14} /> {busy ? 'Computing…' : 'Compute schedule'}</button>
      </div>
      <table className="act-plan-tbl">
        <thead><tr><th>Task</th><th>Flow</th><th>Hours</th><th>Blocked by</th><th>Assignee</th></tr></thead>
        <tbody>
          {top.map((t) => {
            const fm = FLOW_META[t.flow] || FLOW_META.tech;
            const sibs = top.filter((x) => x.id !== t.id);
            return (
              <tr key={t.id}>
                <td><span className="act-plan-ref">{t.human_id || t.task_ref}</span> {t.title}</td>
                <td><span className="act-chip" style={{ color: fm.color, borderColor: fm.color }}>{fm.label}</span></td>
                <td>
                  <input className="act-plan-hrs" type="number" min="0" defaultValue={t.dev_hours || 0}
                    onBlur={(e) => setHours(t.id, e.target.value)} />
                  <span className="act-plan-hmeta" title={(t.dev_hours_meta || {}).label}>{(t.dev_hours_meta || {}).overridden ? 'you' : `n=${(t.dev_hours_meta || {}).n_similar ?? 0}`}</span>
                </td>
                <td>
                  <div className="act-plan-blk">
                    {(t.blocked_by || []).map((b) => {
                      const bt = tasks.find((x) => x.id === b);
                      return <span key={b} className="act-blk-chip act-blk-chip--sm">{bt?.task_ref || b.slice(-5)}<button onClick={() => setBlocked(t.id, t.blocked_by.filter((x) => x !== b))}><Ic k="x" size={10} /></button></span>;
                    })}
                    <Dropdown value="" placeholder="+" minWidth={64}
                      onChange={(id) => id && setBlocked(t.id, [...(t.blocked_by || []), id])}
                      options={sibs.filter((s) => !(t.blocked_by || []).includes(s.id)).map((s) => ({ value: s.id, label: `${s.task_ref} ${s.title.slice(0, 20)}` }))} />
                  </div>
                </td>
                <td className="act-plan-asg">
                  <button className="act-plan-asgbtn" onClick={() => setPickFor(pickFor === t.id ? null : t.id)}>
                    {t.assignee?.id ? <><ActAvatar person={t.assignee} size={20} /> <span>{t.assignee.name}</span></> : <span className="act-muted">Assign…</span>}
                    <Ic k="chevron" size={13} />
                  </button>
                  {pickFor === t.id && (
                    <div className="act-plan-pop">
                      <PeoplePicker iid={iid} task={t} members={members} current={t.assignee?.id}
                        onPick={(c) => { setAssignee(t.id, c); setPickFor(null); }} />
                      <div className="act-plan-pop-clear"><button onClick={() => { setAssignee(t.id, null); setPickFor(null); }}>Clear</button></div>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="act-plan-foot">Total estimate: <b>{totalHours}h</b> across {top.length} tasks</div>
    </div>
  );
}
