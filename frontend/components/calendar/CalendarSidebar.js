'use client';

/* CalendarSidebar — the persistent left panel (Google-Calendar-style). Browsing: Create button +
   mini-month + "Meet with" people picker. Scheduling: the people picker + the InlineScheduler form
   (the modal is gone). */
import { useState, useRef, useEffect } from 'react';
import MiniMonth from './MiniMonth';
import MeetWith from './MeetWith';
import InlineScheduler from './InlineScheduler';
import ProposalPanel from './ProposalPanel';
import { Button, IconButton } from '@/components/atmos-ui';
import { EVENT_COLORS, DEFAULT_EVENT_COLOR } from './calUtils';

// swatch colors are the intentional categorical event palette (kept), sourced from EVENT_COLORS so
// they stay in sync with the rest of the calendar — NOT chrome accents, do not convert to var(--accent).
const paletteHex = (name) => EVENT_COLORS.find((c) => c.name === name).hex;
const CREATE_OPTS = [
  // a plain event carries no preset color, so its dot shows the seed the scheduler will apply
  ['event', DEFAULT_EVENT_COLOR, 'Event'],
  ['meeting', paletteHex('Teal'), 'Video meeting'],
  ['focus', paletteHex('Plum'), 'Focus time'],
  ['ooo', paletteHex('Brick'), 'Out of office'],
];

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
      {/* THE PRIMARY ACTION IS "START A CALL NOW", not "open the scheduler". Everything in the menu
          below schedules something for later; the one thing people reach for without planning is a
          meeting that starts this second, so it gets the button and the rest keeps the dropdown. */}
      <Button variant="accent" icon="video" onClick={() => onCreate('quick')} className="cal-create-btn">Quick meet</Button>
      <IconButton variant="accent" size="md" icon="chevDown" onClick={() => setOpen((o) => !o)} aria-label="Create options" className="cal-create-caret" />
      {open ? (
        <div className="cal-pop cal-create-menu" role="menu">
          {CREATE_OPTS.map(([k, c, l]) => (
            <button type="button" key={k} onClick={() => { onCreate(k); setOpen(false); }}>
              <span className="cal-create-swatch" style={{ background: c }} />{l}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function CalendarSidebar({
  scheduling, cursor, onPickDate, rangeStart, rangeEnd, onCreate,
  members, me, people, onAddPerson, onRemovePerson, onTogglePerson, requiredIds,
  draft, start, end, onTime, schedKey, onTitleChange, allEvents, initiativeOpts, myId, onRsvp, onSave, onCancel, onDelete, saving,
  proposalReview, proposeReview, onProposeMoveDay, onProposeSetTime, onProposeSend, onReviewPrev, onReviewNext, onReviewAccept, onReviewDecline, onReviewClose,
}) {
  const reviewing = !!(proposalReview || proposeReview);
  // The panel keeps ITS structure (Create · mini-month · Meet with) at all times; picking a Create
  // option reveals the scheduler form BELOW "Meet with". Browsing = a SLIM panel (wide calendar);
  // when the form (extra settings) opens, the panel WIDENS via `.cal-side--sched` to fit it — and the
  // shell TopBar padding tracks that width (app.css :has(.cal-side--sched)).
  const formOpen = !!(scheduling || reviewing);
  return (
    <aside className={'cal-side' + (formOpen ? ' cal-side--sched' : '')}>
      <div className="cal-side-section"><CreateMenu onCreate={onCreate} /></div>
      <div className="cal-side-section"><MiniMonth value={cursor} onPick={onPickDate} rangeStart={rangeStart} rangeEnd={rangeEnd} /></div>
      {/* While COMPOSING, the guest search + list lives INSIDE the form (below the repeat row,
          above the initiative field — see InlineScheduler), so it is not doubled up here. */}
      {!scheduling || reviewing ? (
        <div className={'cal-side-section' + (scheduling || reviewing ? '' : ' cal-side-grow')}>
          <MeetWith members={members} me={me} people={people} onAdd={onAddPerson} onRemove={onRemovePerson} onToggleVisible={onTogglePerson} requiredIds={requiredIds} readOnly={reviewing} />
        </div>
      ) : null}
      {/* a proposed time being composed (attendee) or reviewed (organizer) → its controls live HERE, in the
          left panel, while the blinking band + everyone's calendar stay on the grid. */}
      {reviewing ? (
        <div className="cal-side-section cal-side-form">
          <ProposalPanel compose={proposeReview} review={proposalReview} members={members}
            onMoveDay={onProposeMoveDay} onSetTime={onProposeSetTime} onSend={onProposeSend}
            onPrev={onReviewPrev} onNext={onReviewNext} onAccept={onReviewAccept} onDecline={onReviewDecline} onClose={onReviewClose} />
        </div>
      ) : scheduling ? (
        <div className="cal-side-section cal-side-form">
          <InlineScheduler key={schedKey} draft={draft} start={start} end={end} onTime={onTime} onTitleChange={onTitleChange} people={people} me={me}
            allEvents={allEvents} initiativeOpts={initiativeOpts} members={members} myId={myId} onRsvp={onRsvp}
            onAddPerson={onAddPerson} onRemovePerson={onRemovePerson} onTogglePerson={onTogglePerson} requiredIds={requiredIds}
            onSave={onSave} onCancel={onCancel} onDelete={onDelete} saving={saving} />
        </div>
      ) : null}
    </aside>
  );
}
