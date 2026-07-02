'use client';

/* ProposalPanel — lives in the LEFT panel (like the edit form) while a proposed time is on the grid.
   COMPOSE (an attendee proposing): pick a day + time (or click the grid) → Send proposal / Cancel.
   REVIEW (the organizer): the proposer + the suggested time, prev/next, Accept / Decline.
   The blinking band + everyone's overlaid calendars stay on the grid — this panel is just the controls. */
import UserAvatar from '@/components/UserAvatar';
import { Select, Button, IconButton } from '@/components/atmos-ui';
import { WEEKDAYS_FULL, MONTHS, fmtTime, parseDT, pad2 } from './calUtils';

const dayLabel = (d) => (d ? `${WEEKDAYS_FULL[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}` : '');
const TIME_OPTS = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4); const mn = (i % 4) * 15;
  return { value: `${pad2(h)}:${pad2(mn)}`, label: fmtTime(new Date(2000, 0, 1, h, mn)) };
});
const hhmm = (d) => (d ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : '09:00');

function Close({ onClick }) {
  return <IconButton variant="ghost" size="sm" icon="x" aria-label="Close" onClick={onClick} />;
}
function ClockIc() {
  return <></>;
}

export default function ProposalPanel({ compose, review, members, onMoveDay, onSetTime, onSend, onPrev, onNext, onAccept, onDecline, onClose }) {
  if (compose) {
    return (
      <div >
        <div ><span ><ClockIc /> Propose a new time</span><Close onClick={onClose} /></div>
        <div >
          <div >
            <IconButton variant="ghost" size="sm" icon="chevLeft"  aria-label="Previous day" onClick={() => onMoveDay(-1)} />
            <span >{dayLabel(compose.start)}</span>
            <IconButton variant="ghost" size="sm" icon="chevRight"  aria-label="Next day" onClick={() => onMoveDay(1)} />
          </div>
          <div >
            <Select sm  value={hhmm(compose.start)} onChange={onSetTime} options={TIME_OPTS} aria-label="Proposed start time" />
            <span >– {fmtTime(compose.end)}<span > · same length</span></span>
          </div>
        </div>
        <p >Pick a time above or click any slot on the calendar — the band shows where it lands against everyone’s schedule.</p>
        <div >
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" onClick={onSend}>Send proposal</Button>
        </div>
      </div>
    );
  }
  if (!review) return null;
  const cur = review.list[review.idx];
  if (!cur) return null;
  const st = parseDT(cur.start); const en = parseDT(cur.end);
  const many = review.list.length > 1;
  const m = (members || []).find((mm) => String(mm.id) === String(cur.by));
  return (
    <div >
      <div >
        <span ><ClockIc /> Proposed time{many ? `s · ${review.idx + 1} of ${review.list.length}` : ''}</span>
        <Close onClick={onClose} />
      </div>
      <div >
        <UserAvatar user={{ id: (m && m.id) || cur.by, name: cur.by_name, email: m && m.email, avatar: m && m.avatar }} size={30} />
        <span ><b>{cur.by_name || 'A guest'}</b> suggested a new time</span>
      </div>
      <div >
        <span >{dayLabel(st)}</span>
        <span >{st ? fmtTime(st) : ''}{en ? ` – ${fmtTime(en)}` : ''}</span>
      </div>
      {many ? (
        <div >
          <IconButton variant="ghost" size="sm" icon="chevLeft" aria-label="Previous proposal" onClick={onPrev} />
          <span >{review.idx + 1} of {review.list.length}</span>
          <IconButton variant="ghost" size="sm" icon="chevRight" aria-label="Next proposal" onClick={onNext} />
        </div>
      ) : null}
      <p >It’s blinking on the calendar — check it against everyone’s schedule for clashes, then decide.</p>
      <div >
        <Button variant="ghost" size="sm" onClick={onDecline}>Decline</Button>
        <Button variant="primary" size="sm"  onClick={onAccept}>Accept &amp; reschedule</Button>
      </div>
    </div>
  );
}
