// Act Plan table — the build sequence steps 3-7 in one grid: set dev-hours (with the AI confidence chip),
// assign people (skill-ranked picker popover), set blocked-by, then Compute the schedule. Once computed the
// cockpit lands on the Gantt with the bars resolved.
// Re-skinned onto atmos-ui (Path A: state/handlers/api calls/PeoplePicker wiring UNCHANGED, only presentation
// swapped) — the grid is the atmos Table (.tbl, hairline rows, mono ids), the flow tag is a TaskChip (colored
// via the categorical flow hue = allowed data color), the blocked-by picker is the atmos Select (native
// <select>/Dropdown banned) with removable Chips, hours use the atmos .input, and Compute is the ONE accent
// CTA. People go through ActAvatar (util). Scoped under `.atmos-ui`.
import React, { useState } from 'react';
import { toast } from '@/lib/notify';
import { Table, Select, Chip, TaskChip, Button, Icon } from '@/components/atmos-ui';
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
    <div className="col gap3">
      <div className="row between" style={{ alignItems: 'center' }}>
        <span className="muted" style={{ fontSize: 'var(--t-sm)' }}>Plan the work — set hours, dependencies &amp; owners, then compute</span>
        <Button variant="accent" pill icon="chart" disabled={busy} onClick={compute}>{busy ? 'Computing…' : 'Compute schedule'}</Button>
      </div>
      <Table>
        <thead><tr><th>Task</th><th>Flow</th><th>Hours</th><th>Blocked by</th><th>Assignee</th></tr></thead>
        <tbody>
          {top.map((t) => {
            const fm = FLOW_META[t.flow] || FLOW_META.tech;
            const sibs = top.filter((x) => x.id !== t.id);
            const dhm = t.dev_hours_meta || {};
            return (
              <tr key={t.id}>
                <td>
                  <span className="mono faint" style={{ fontSize: 'var(--t-xs)', marginRight: 8 }}>{t.human_id || t.task_ref}</span>
                  <span>{t.title}</span>
                </td>
                <td><TaskChip color={fm.color}>{fm.label}</TaskChip></td>
                <td>
                  <span className="row gap1" style={{ alignItems: 'center' }}>
                    <input className="input mono" type="number" min="0" defaultValue={t.dev_hours || 0}
                      style={{ width: 52, height: 26, padding: '0 6px', fontSize: 'var(--t-sm)' }}
                      onBlur={(e) => setHours(t.id, e.target.value)} />
                    <span className="faint mono" style={{ fontSize: 10 }} title={dhm.label}>{dhm.overridden ? 'you' : `n=${dhm.n_similar ?? 0}`}</span>
                  </span>
                </td>
                <td>
                  <div className="row gap1" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    {(t.blocked_by || []).map((b) => {
                      const bt = tasks.find((x) => x.id === b);
                      return (
                        <Chip key={b} mono onClose={() => setBlocked(t.id, t.blocked_by.filter((x) => x !== b))}>
                          {bt?.task_ref || b.slice(-5)}
                        </Chip>
                      );
                    })}
                    <Select value="" placeholder="+ block" width={72} sm
                      onChange={(id) => id && setBlocked(t.id, [...(t.blocked_by || []), id])}
                      options={sibs.filter((s) => !(t.blocked_by || []).includes(s.id)).map((s) => ({ value: s.id, label: `${s.task_ref} ${s.title.slice(0, 20)}` }))} />
                  </div>
                </td>
                <td style={{ position: 'relative' }}>
                  <button type="button" className="row gap1" style={{ alignItems: 'center', background: 'none', border: 0, font: 'inherit', fontSize: 'var(--t-sm)', cursor: 'pointer', padding: 0 }}
                    onClick={() => setPickFor(pickFor === t.id ? null : t.id)}>
                    {t.assignee?.id ? <><ActAvatar person={t.assignee} size={20} /> <span>{t.assignee.name}</span></> : <span className="faint">Assign…</span>}
                    <Icon name="chevDown" size={13} />
                  </button>
                  {pickFor === t.id && (
                    <div className="card" style={{ position: 'absolute', right: 0, top: '100%', marginTop: 6, zIndex: 20, width: 260, padding: 10 }}>
                      <PeoplePicker iid={iid} task={t} members={members} current={t.assignee?.id}
                        onPick={(c) => { setAssignee(t.id, c); setPickFor(null); }} />
                      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                        <button type="button" className="faint" style={{ background: 'none', border: 0, font: 'inherit', fontSize: 'var(--t-xs)', cursor: 'pointer' }}
                          onClick={() => { setAssignee(t.id, null); setPickFor(null); }}>Clear</button>
                      </div>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <div className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>
        Total estimate: <b className="text" style={{ color: 'var(--text-strong)' }}>{totalHours}h</b> across {top.length} tasks
      </div>
    </div>
  );
}
