'use client';

/* CalendarSidebar — the persistent left panel (Google-Calendar-style). Browsing: Create button +
   mini-month + "Meet with" people picker. Scheduling: the people picker + the InlineScheduler form
   (the modal is gone). */
import { useState, useRef, useEffect } from 'react';
import MiniMonth from './MiniMonth';
import MeetWith from './MeetWith';
import InlineScheduler from './InlineScheduler';
import ProposalPanel from './ProposalPanel';

function CreateMenu({ onCreate }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className="cal-create-wrap" ref={ref}>
      <button type="button" className="cal-create cal-create--full" onClick={() => onCreate('event')}>
        <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M9 4v10M4 9h10" /></svg>
        Create
      </button>
      <button type="button" className="cal-create-caret" onClick={() => setOpen((o) => !o)} aria-label="Create options">
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 6l4 4 4-4" /></svg>
      </button>
      {open ? (
        <div className="cal-pop cal-create-menu" role="menu">
          <button type="button" onClick={() => { onCreate('event'); setOpen(false); }}><span className="cal-create-ico" style={{ background: '#1a73e8' }} />Event</button>
          <button type="button" onClick={() => { onCreate('meeting'); setOpen(false); }}><span className="cal-create-ico" style={{ background: '#039be5' }} />Video meeting</button>
          <button type="button" onClick={() => { onCreate('focus'); setOpen(false); }}><span className="cal-create-ico" style={{ background: '#8e24aa' }} />Focus time</button>
          <button type="button" onClick={() => { onCreate('ooo'); setOpen(false); }}><span className="cal-create-ico" style={{ background: '#d50000' }} />Out of office</button>
        </div>
      ) : null}
    </div>
  );
}

export default function CalendarSidebar({
  scheduling, cursor, onPickDate, rangeStart, rangeEnd, onCreate,
  members, me, people, onAddPerson, onRemovePerson, onTogglePerson, requiredIds,
  draft, start, end, onTime, schedKey, allEvents, initiativeOpts, myId, onRsvp, onSave, onCancel, onDelete, saving,
  proposalReview, proposeReview, onProposeMoveDay, onProposeSetTime, onProposeSend, onReviewPrev, onReviewNext, onReviewAccept, onReviewDecline, onReviewClose,
}) {
  const reviewing = !!(proposalReview || proposeReview);
  // The panel keeps ITS structure (Create · mini-month · Meet with) at all times; picking a Create
  // option just reveals the scheduler form BELOW "Meet with" — it never swaps to a separate section.
  // ONE panel, normal width: Create · mini-month · Meet with · (the form opens BELOW, in-place — the panel
  // never widens or opens a separate pane).
  return (
    <aside className="cal-side">
      <div className="cal-side-section"><CreateMenu onCreate={onCreate} /></div>
      <div className="cal-side-section"><MiniMonth value={cursor} onPick={onPickDate} rangeStart={rangeStart} rangeEnd={rangeEnd} /></div>
      <div className={`cal-side-section${scheduling || reviewing ? '' : ' cal-side-grow'}`}>
        <MeetWith members={members} me={me} people={people} onAdd={onAddPerson} onRemove={onRemovePerson} onToggleVisible={onTogglePerson} requiredIds={requiredIds} readOnly={reviewing} />
      </div>
      {/* a proposed time being composed (attendee) or reviewed (organizer) → its controls live HERE, in the
          left panel, while the blinking band + everyone's calendar stay on the grid. */}
      {reviewing ? (
        <div className="cal-side-section cal-side-grow">
          <ProposalPanel compose={proposeReview} review={proposalReview} members={members}
            onMoveDay={onProposeMoveDay} onSetTime={onProposeSetTime} onSend={onProposeSend}
            onPrev={onReviewPrev} onNext={onReviewNext} onAccept={onReviewAccept} onDecline={onReviewDecline} onClose={onReviewClose} />
        </div>
      ) : scheduling ? (
        <div className="cal-side-section cal-side-grow">
          <InlineScheduler key={schedKey} draft={draft} start={start} end={end} onTime={onTime} people={people} me={me}
            allEvents={allEvents} initiativeOpts={initiativeOpts} members={members} myId={myId} onRsvp={onRsvp}
            onSave={onSave} onCancel={onCancel} onDelete={onDelete} saving={saving} />
        </div>
      ) : null}
    </aside>
  );
}
