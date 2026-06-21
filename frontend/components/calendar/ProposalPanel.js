'use client';

/* ProposalPanel — lives in the LEFT panel (like the edit form) while a proposed time is on the grid.
   COMPOSE (an attendee proposing): pick a day + time (or click the grid) → Send proposal / Cancel.
   REVIEW (the organizer): the proposer + the suggested time, prev/next, Accept / Decline.
   The blinking band + everyone's overlaid calendars stay on the grid — this panel is just the controls. */
import UserAvatar from '@/components/UserAvatar';
import Dropdown from '@/components/ui/Dropdown';
import { WEEKDAYS_FULL, MONTHS, fmtTime, parseDT, pad2 } from './calUtils';

const dayLabel = (d) => (d ? `${WEEKDAYS_FULL[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}` : '');
const TIME_OPTS = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4); const mn = (i % 4) * 15;
  return { value: `${pad2(h)}:${pad2(mn)}`, label: fmtTime(new Date(2000, 0, 1, h, mn)) };
});
const hhmm = (d) => (d ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : '09:00');

function Arrow({ dir }) {
  return <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={dir === 'left' ? 'M12 5l-5 5 5 5' : 'M8 5l5 5-5 5'} /></svg>;
}
function Close({ onClick }) {
  return <button type="button" className="cal-iconbtn" aria-label="Close" onClick={onClick}><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg></button>;
}
function ClockIc() {
  return <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.5 1.5" /></svg>;
}

export default function ProposalPanel({ compose, review, members, onMoveDay, onSetTime, onSend, onPrev, onNext, onAccept, onDecline, onClose }) {
  if (compose) {
    return (
      <div className="cal-pp cal-pp--compose">
        <div className="cal-pp-top"><span className="cal-pp-hd"><ClockIc /> Propose a new time</span><Close onClick={onClose} /></div>
        <div className="cal-pp-card">
          <div className="cal-pp-dayrow">
            <button type="button" className="cal-iconbtn cal-pp-step" aria-label="Previous day" onClick={() => onMoveDay(-1)}><Arrow dir="left" /></button>
            <span className="cal-pp-date">{dayLabel(compose.start)}</span>
            <button type="button" className="cal-iconbtn cal-pp-step" aria-label="Next day" onClick={() => onMoveDay(1)}><Arrow dir="right" /></button>
          </div>
          <div className="cal-pp-timerow">
            <Dropdown className="cal-pp-timedd" value={hhmm(compose.start)} onChange={onSetTime} options={TIME_OPTS} ariaLabel="Proposed start time" />
            <span className="cal-pp-timeend">– {fmtTime(compose.end)}<span className="cal-pp-len"> · same length</span></span>
          </div>
        </div>
        <p className="cal-pp-hint">Pick a time above or click any slot on the calendar — the band shows where it lands against everyone’s schedule.</p>
        <div className="cal-pp-acts">
          <button type="button" className="cal-pp-cancel" onClick={onClose}>Cancel</button>
          <button type="button" className="cal-pp-send" onClick={onSend}>Send proposal</button>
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
    <div className="cal-pp cal-pp--review">
      <div className="cal-pp-top">
        <span className="cal-pp-hd"><ClockIc /> Proposed time{many ? `s · ${review.idx + 1} of ${review.list.length}` : ''}</span>
        <Close onClick={onClose} />
      </div>
      <div className="cal-pp-who">
        <UserAvatar user={{ id: (m && m.id) || cur.by, name: cur.by_name, email: m && m.email, avatar: m && m.avatar }} size={30} />
        <span className="cal-pp-who-t"><b>{cur.by_name || 'A guest'}</b> suggested a new time</span>
      </div>
      <div className="cal-pp-card cal-pp-timecard">
        <span className="cal-pp-tc-date">{dayLabel(st)}</span>
        <span className="cal-pp-tc-time">{st ? fmtTime(st) : ''}{en ? ` – ${fmtTime(en)}` : ''}</span>
      </div>
      {many ? (
        <div className="cal-pp-nav">
          <button type="button" className="cal-iconbtn" aria-label="Previous proposal" onClick={onPrev}><Arrow dir="left" /></button>
          <span className="cal-pp-nav-l">{review.idx + 1} of {review.list.length}</span>
          <button type="button" className="cal-iconbtn" aria-label="Next proposal" onClick={onNext}><Arrow dir="right" /></button>
        </div>
      ) : null}
      <p className="cal-pp-hint">It’s blinking on the calendar — check it against everyone’s schedule for clashes, then decide.</p>
      <div className="cal-pp-acts">
        <button type="button" className="cal-pp-decline" onClick={onDecline}>Decline</button>
        <button type="button" className="cal-pp-accept" onClick={onAccept}>Accept &amp; reschedule</button>
      </div>
    </div>
  );
}
