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
    api.rankPeople(iid, { flow: task.flow, dev_hours: task.dev_hours, title: task.title, description: task.description }, members)
      .then((r) => { if (live) setData(r); }).catch(() => { if (live) setData({ candidates: members.map((m) => ({ ...m, fit: 0, why: '' })) }); });
    api.getOverallocation().then((r) => { if (live && r?.ok) setOveralloc(r.overallocation || {}); }).catch(() => {});
    return () => { live = false; };
  }, [iid, task.id, task.flow, task.dev_hours]);

  if (!data) return (
    <div className="row gap2" style={{ alignItems: 'center', fontSize: 'var(--t-sm)', color: 'var(--text-2)', padding: '14px 0' }}>
      <Icon name="refresh" size={13} className="spin" /> Ranking teammates…
    </div>
  );
  return (
    <div className="col gap1" style={{ marginTop: 10 }}>
      <div className="mono faint" style={{ fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', marginBottom: 4 }}>
        {data.note || 'Ranked by role-fit. Click to preview their schedule.'}
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {(data.candidates || []).map((c, i) => {
          const es = c.earliest || {};
          const over = overalloc[c.id] || 0;
          const isOpen = open === c.id;
          const fit = typeof c.fit === 'number' ? c.fit : Math.round((c.score || 0) * 10);   // 0-10 profile-fit
          const band = fit >= 8 ? 'var(--success)' : fit >= 5 ? 'var(--accent)' : 'var(--text-3)';
          return (
            <li key={c.id} style={{ borderTop: i === 0 ? 'none' : '1px solid var(--hairline)' }}>
              <div className="row gap2" onClick={() => setOpen(isOpen ? null : c.id)}
                style={{ alignItems: 'center', padding: '9px 6px', cursor: 'pointer' }}>
                <span className="mono faint" style={{ fontSize: 11, width: 14, textAlign: 'right', flex: 'none' }}>{i + 1}</span>
                <span style={{ position: 'relative', flex: 'none' }}>
                  <ActAvatar person={c} size={26} />
                  {over > 0 && (
                    <span title={`${over} overlapping commitment${over === 1 ? '' : 's'}`}
                      style={{ position: 'absolute', bottom: -3, right: -3, background: 'var(--warn)', color: '#fff', fontSize: 8.5, fontWeight: 600, borderRadius: 99, minWidth: 13, height: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 2px', border: '1.5px solid var(--bg)' }}>{over}</span>
                  )}
                </span>
                <span className="col grow" style={{ minWidth: 0 }}>
                  <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{c.name}</span>
                  <span className="faint" style={{ fontSize: 10.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.why}</span>
                </span>
                <span title={`Profile fit ${fit}/10`} style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
                  <span style={{ display: 'block', width: 28, height: 4, borderRadius: 99, background: 'var(--fill-2)', overflow: 'hidden', flex: 'none' }}>
                    <span style={{ display: 'block', height: '100%', width: `${fit * 10}%`, borderRadius: 99, background: band }} />
                  </span>
                  <span className="mono" style={{ fontSize: 12.5, fontWeight: 700, color: band, letterSpacing: '-.02em', flex: 'none', minWidth: 34, textAlign: 'right' }}>
                    {fit}<span style={{ fontSize: 8.5, fontWeight: 500, opacity: .55 }}>/10</span>
                  </span>
                </span>
                <span className="mono faint" title={es.note || ''} style={{ fontSize: 10, flex: 'none', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Icon name="calendar" size={11} /> {es.earliest_start ? fmtDate(es.earliest_start) : '—'}
                  {es.ooo_spans?.length ? <span className="lbl" style={{ color: 'var(--warn)' }}>OOO</span> : null}
                </span>
                <Icon name="chevDown" size={13} style={{ transform: isOpen ? 'rotate(180deg)' : 'none', opacity: .6, flex: 'none' }} />
              </div>
              {isOpen && (
                <div className="col gap2" style={{ padding: '4px 6px 14px 34px' }}>
                  <AvailabilityOverlay uid={c.id} name={c.name} />
                  <Button
                    variant={current === c.id ? 'default' : 'accent'}
                    size="sm" pill
                    icon={current === c.id ? 'check' : 'team'}
                    style={{ alignSelf: 'flex-start' }}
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
          <li>
            <EmptyState icon="team" title="No teammates yet">Invite a teammate to assign work.</EmptyState>
          </li>
        )}
      </ul>
    </div>
  );
}
