// Act people picker — skill-ranked (role-fit, honest "ranked by role") candidates best→worst for a task, each
// with an earliest-start hint (workload + OOO aware). Hover a candidate → the earliest start + the tradeoff.
import React, { useEffect, useState } from 'react';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { ActAvatar, fmtDate } from './util';

export default function PeoplePicker({ iid, task, members, onPick, current }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    setData(null);
    api.rankPeople(iid, { flow: task.flow, dev_hours: task.dev_hours }, members)
      .then((r) => { if (live) setData(r); }).catch(() => { if (live) setData({ candidates: members.map((m) => ({ ...m, score: 0 })) }); });
    return () => { live = false; };
  }, [iid, task.id, task.flow, task.dev_hours]);

  if (!data) return <div className="act-pp-load">Ranking teammates…</div>;
  return (
    <div className="act-pp">
      <div className="act-pp-note">{data.note || 'Ranked by role-fit.'}</div>
      <ul className="act-pp-list">
        {(data.candidates || []).map((c, i) => {
          const es = c.earliest || {};
          return (
            <li key={c.id} className={`act-pp-item${current === c.id ? ' on' : ''}`} onClick={() => onPick(c)}>
              <span className="act-pp-rank">{i + 1}</span>
              <ActAvatar person={c} size={26} />
              <span className="act-pp-main">
                <span className="act-pp-name">{c.name}</span>
                <span className="act-pp-why">{c.why}</span>
              </span>
              <span className="act-pp-fit"><i style={{ width: `${Math.round((c.score || 0) * 100)}%` }} /></span>
              <span className="act-pp-start" title={es.note || ''}>
                <Ic k="calendar" size={11} /> {es.earliest_start ? fmtDate(es.earliest_start) : '—'}
                {es.ooo_spans?.length ? <span className="act-pp-ooo"> · OOO</span> : null}
              </span>
            </li>
          );
        })}
        {(data.candidates || []).length === 0 && <li className="act-muted" style={{ padding: 12 }}>Invite a teammate to assign work.</li>}
      </ul>
    </div>
  );
}
