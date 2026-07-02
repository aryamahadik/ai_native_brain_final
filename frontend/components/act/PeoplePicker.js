// Act people picker — skill-ranked (role-fit) candidates best→worst for a task, each with an earliest-start
// hint AND a live OVER-ALLOCATION badge. Click a candidate to PREVIEW their real schedule (calendar + tasks +
// overlaps) before you commit — so you assign with eyes open instead of blindly double-booking someone.
//
// Re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only presentation swapped). Adopts the app3
// design language: merged `.hyplist` box + `.hyprow` candidate rows (rank · Avatar · name/why · match-score
// bar · earliest-start · chevron), the person Avatar (never a grey glyph, never navigates), mono instruments,
// atmos Button for assign, `.empty` state. The match-score `.bar__fill` is orange (the fit signal). Scoped
// under `.atmos-ui`; structural containers kept in act.css.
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

  if (!data) return <div className="atmos-ui act-pp-load muted row gap2" style={{ fontSize: 'var(--t-sm)' }}><Icon name="refresh" size={13} className="spin" /> Ranking teammates…</div>;
  return (
    <div className="atmos-ui act-pp">
      <div className="act-pp-note faint" style={{ fontSize: 'var(--t-xs)' }}>{data.note || 'Ranked by role-fit. Click to preview their schedule.'}</div>
      <ul className="hyplist act-pp-list" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
        {(data.candidates || []).map((c, i) => {
          const es = c.earliest || {};
          const over = overalloc[c.id] || 0;
          const isOpen = open === c.id;
          const pct = Math.round((c.score || 0) * 100);
          return (
            <li key={c.id} className={`act-pp-item${current === c.id ? ' on' : ''}${isOpen ? ' act-pp-item--open' : ''}`}>
              <div className="hyprow act-pp-row" onClick={() => setOpen(isOpen ? null : c.id)} style={{ cursor: 'pointer' }}>
                <span className="hyprow__rank">{i + 1}</span>
                <span className="act-pp-avwrap" style={{ position: 'relative', flex: 'none', display: 'inline-flex' }}>
                  <ActAvatar person={c} size={26} />
                  {over > 0 && <span className="act-av-badge" title={`${over} overlapping commitment${over === 1 ? '' : 's'}`}>{over}</span>}
                </span>
                <span className="hyprow__main">
                  <span className="hyprow__t">{c.name}</span>
                  <span className="hyprow__m">{c.why}</span>
                </span>
                <span className="hyprow__bar bar bar--thin" style={{ background: 'var(--fill-2)' }}>
                  <span className="bar__fill" style={{ width: `${pct}%` }} />
                </span>
                <span className="hyprow__score mono faint" title={es.note || ''} style={{ fontSize: 'var(--t-xs)', flexDirection: 'row', gap: 4, alignItems: 'center', width: 'auto' }}>
                  <Icon name="calendar" size={11} /> {es.earliest_start ? fmtDate(es.earliest_start) : '—'}
                  {es.ooo_spans?.length ? <span className="ini-conf__n ini-conf__n--low" style={{ fontSize: 'var(--t-micro)' }}>OOO</span> : null}
                </span>
                <Icon name="chevDown" size={13} className="hyprow__chev" style={isOpen ? { transform: 'rotate(180deg)' } : undefined} />
              </div>
              {isOpen && (
                <div className="act-pp-preview" style={{ padding: '4px 16px 14px' }}>
                  <AvailabilityOverlay uid={c.id} name={c.name} />
                  <Button
                    variant={current === c.id ? 'default' : 'accent'}
                    size="sm" pill
                    icon={current === c.id ? 'check' : 'team'}
                    style={{ marginTop: 12 }}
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
          <li style={{ padding: 12 }}>
            <EmptyState icon="team" title="No teammates yet">Invite a teammate to assign work.</EmptyState>
          </li>
        )}
      </ul>
    </div>
  );
}
