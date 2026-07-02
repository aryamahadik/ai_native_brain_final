import React, { useEffect, useState } from 'react';
import { Button, Icon, EmptyState } from '@/components/atmos-ui';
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

  if (!data) return <div  ><Icon name="refresh" size={13}  /> Ranking teammates…</div>;
  return (
    <div >
      <div  >{data.note || 'Ranked by role-fit. Click to preview their schedule.'}</div>
      <ul  >
        {(data.candidates || []).map((c, i) => {
          const es = c.earliest || {};
          const over = overalloc[c.id] || 0;
          const isOpen = open === c.id;
          const pct = Math.round((c.score || 0) * 100);
          return (
            <li key={c.id} >
              <div  onClick={() => setOpen(isOpen ? null : c.id)} >
                <span >{i + 1}</span>
                <span  >
                  <ActAvatar person={c} size={26} />
                  {over > 0 && <span  title={`${over} overlapping commitment${over === 1 ? '' : 's'}`}>{over}</span>}
                </span>
                <span >
                  <span >{c.name}</span>
                  <span >{c.why}</span>
                </span>
                <span  >
                  <span   />
                </span>
                <span  title={es.note || ''} >
                  <Icon name="calendar" size={11} /> {es.earliest_start ? fmtDate(es.earliest_start) : '—'}
                  {es.ooo_spans?.length ? <span  >OOO</span> : null}
                </span>
                <Icon name="chevDown" size={13}   />
              </div>
              {isOpen && (
                <div  >
                  <AvailabilityOverlay uid={c.id} name={c.name} />
                  <Button
                    variant={current === c.id ? 'default' : 'accent'}
                    size="sm" pill
                    icon={current === c.id ? 'check' : 'team'}
                    
                    onClick={(e) => { e.stopPropagation(); onPick(c); }}
                  >
                    {current === c.id ? 'Assigned' : `Assign to ${(c.name || '').split(' ')[0]}`}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
        {(data.candidates || []).length === 0 && (
          <li >
            <EmptyState icon="team" title="No teammates yet">Invite a teammate to assign work.</EmptyState>
          </li>
        )}
      </ul>
    </div>
  );
}
