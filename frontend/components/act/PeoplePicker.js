// Act people picker — skill-ranked (role-fit) candidates best→worst for a task, each with an earliest-start
// hint AND a live OVER-ALLOCATION badge. Click a candidate to PREVIEW their real schedule (calendar + tasks +
// overlaps) before you commit — so you assign with eyes open instead of blindly double-booking someone.
import React, { useEffect, useState } from 'react';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { ActAvatar, fmtDate } from './util';
import AvailabilityOverlay from './AvailabilityOverlay';

export default function PeoplePicker({ iid, task, members, onPick, current }) {
  const [data, setData] = useState(null);
  const [overalloc, setOveralloc] = useState({});   // { uid: conflict_count }
  const [open, setOpen] = useState(current || null); // candidate whose schedule is previewed

  useEffect(() => {
    let live = true;
    setData(null);
    api.rankPeople(iid, { flow: task.flow, dev_hours: task.dev_hours }, members)
      .then((r) => { if (live) setData(r); }).catch(() => { if (live) setData({ candidates: members.map((m) => ({ ...m, score: 0 })) }); });
    api.getOverallocation().then((r) => { if (live && r?.ok) setOveralloc(r.overallocation || {}); }).catch(() => {});
    return () => { live = false; };
  }, [iid, task.id, task.flow, task.dev_hours]);

  if (!data) return <div className="act-pp-load">Ranking teammates…</div>;
  return (
    <div className="act-pp">
      <div className="act-pp-note">{data.note || 'Ranked by role-fit. Click to preview their schedule.'}</div>
      <ul className="act-pp-list">
        {(data.candidates || []).map((c, i) => {
          const es = c.earliest || {};
          const over = overalloc[c.id] || 0;
          const isOpen = open === c.id;
          return (
            <li key={c.id} className={`act-pp-item${current === c.id ? ' on' : ''}${isOpen ? ' act-pp-item--open' : ''}`}>
              <div className="act-pp-row" onClick={() => setOpen(isOpen ? null : c.id)}>
                <span className="act-pp-rank">{i + 1}</span>
                <span className="act-pp-avwrap">
                  <ActAvatar person={c} size={26} />
                  {over > 0 && <span className="act-av-badge" title={`${over} overlapping commitment${over === 1 ? '' : 's'}`}>{over}</span>}
                </span>
                <span className="act-pp-main">
                  <span className="act-pp-name">{c.name}</span>
                  <span className="act-pp-why">{c.why}</span>
                </span>
                <span className="act-pp-fit"><i style={{ width: `${Math.round((c.score || 0) * 100)}%` }} /></span>
                <span className="act-pp-start" title={es.note || ''}>
                  <Ic k="calendar" size={11} /> {es.earliest_start ? fmtDate(es.earliest_start) : '—'}
                  {es.ooo_spans?.length ? <span className="act-pp-ooo"> · OOO</span> : null}
                </span>
                <Ic k="chevron" size={13} className={`act-pp-chev${isOpen ? ' act-pp-chev--open' : ''}`} />
              </div>
              {isOpen && (
                <div className="act-pp-preview">
                  <AvailabilityOverlay uid={c.id} name={c.name} />
                  <button type="button" className={`act-pp-assign${current === c.id ? ' act-pp-assign--cur' : ''}`}
                    onClick={(e) => { e.stopPropagation(); onPick(c); }}>
                    {current === c.id ? <><Ic k="check" size={13} /> Assigned</> : <><Ic k="user" size={13} /> Assign to {(c.name || '').split(' ')[0]}</>}
                  </button>
                </div>
              )}
            </li>
          );
        })}
        {(data.candidates || []).length === 0 && <li className="act-muted" style={{ padding: 12 }}>Invite a teammate to assign work.</li>}
      </ul>
    </div>
  );
}
