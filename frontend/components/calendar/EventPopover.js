'use client';

/* EventPopover — the Google-Calendar-style event CARD that pops up when you click an event (in the grid,
   the month "+N more", or the notifications bell). Shows all details; an invited guest responds Going?
   Yes/No/Maybe and can PROPOSE A NEW TIME; the organizer accepts/declines proposals (accept reschedules the
   shared event for everyone at once). The JOIN button only appears once you've accepted (or Maybe) AND it's
   meeting time. Never the left panel — this floats over the calendar like Google's card. */
import { useState, useEffect, useMemo } from 'react';
import Avatar from '@/lib/avatars';
import { openMeeting } from '@/lib/meetingsApi';
import { confirmDialog } from '@/lib/notify';
import { WEEKDAYS_FULL, WEEKDAYS, MONTHS, MONTHS_SHORT, fmtTime, parseDT } from './calUtils';

const LEAD_MS = 5 * 60 * 1000;     // join opens 5 min before start…
const GRACE_MS = 30 * 60 * 1000;   // …through 30 min after start (or while live)

export default function EventPopover({ occ, myId, members, onRsvp, onEdit, onDelete, onClose, onViewProposal, onProposeOnCalendar }) {
  const [tick, setTick] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 20000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h);
  }, [onClose]);

  const me = String(myId || '');
  const s = occ._start || parseDT(occ.start);
  const e = occ._end || parseDT(occ.end) || s;
  const org = String((occ.organizer || {}).id || '');
  const hasMemberGuests = Array.isArray(occ.guests) && occ.guests.some((g) => g.user_id);
  const amOrg = !me || org === me || (!org && !hasMemberGuests);
  const amGuest = !!(me && Array.isArray(occ.guests) && occ.guests.some((g) => String(g.user_id) === me));
  const rsvps = occ.rsvps && typeof occ.rsvps === 'object' ? occ.rsvps : {};
  const _raw = rsvps[me];   // normalize any non-canonical/legacy value to 'pending' (matches the block color)
  const myStatus = amOrg ? 'accepted' : ((_raw === 'accepted' || _raw === 'declined' || _raw === 'maybe') ? _raw : 'pending');

  const dateLabel = s ? `${WEEKDAYS_FULL[s.getDay()]}, ${MONTHS[s.getMonth()]} ${s.getDate()}` : '';
  const timeLabel = occ.all_day ? 'All day' : (s && e ? `${fmtTime(s)} – ${fmtTime(e)}` : '');

  // JOIN gating. The ORGANIZER starts the meeting; an ATTENDEE may only join once it's actually started
  // (meeting_state === 'live'). So even past the start time, an attendee waits for the organizer to join.
  const started = occ.meeting_state === 'live';
  const ended = occ.meeting_state === 'ended';
  const inWindow = started
    || (s && tick >= s.getTime() - LEAD_MS && tick <= (e ? e.getTime() : s.getTime()) + GRACE_MS);
  const mayJoin = occ.is_meeting && !ended && (amOrg || myStatus === 'accepted' || myStatus === 'maybe');
  // organizer (or an open ad-hoc meeting where everyone is amOrg): join/start anytime in the window.
  // attendee: only after the organizer has started it.
  const canJoin = amOrg ? (mayJoin && inWindow) : (mayJoin && started);
  const waitingForOrg = mayJoin && !amOrg && inWindow && !started;     // it's time, but the organizer isn't in yet
  const joinWaiting = mayJoin && !inWindow && !started;                // accepted but not time yet
  const mustRespond = occ.is_meeting && amGuest && !amOrg && (myStatus === 'pending');

  const byId = useMemo(() => new Map((members || []).map((m) => [String(m.id), m])), [members]);
  const attendees = useMemo(() => {
    const seen = new Set(); const out = [];
    if (org) { out.push({ id: org, name: (occ.organizer || {}).name || (occ.organizer || {}).email, email: (occ.organizer || {}).email, role: 'organizer' }); seen.add(org); }
    (Array.isArray(occ.guests) ? occ.guests : []).forEach((g) => {
      const uid = String(g.user_id || '');
      if (!uid || seen.has(uid)) return; seen.add(uid);
      out.push({ id: uid, name: g.name || (byId.get(uid) || {}).name || g.email, email: g.email || (byId.get(uid) || {}).email, role: g.role === 'required' ? 'required' : 'guest' });
    });
    return out;
  }, [occ.organizer, occ.guests, org, byId]); // eslint-disable-line react-hooks/exhaustive-deps
  const statusOf = (a) => (a.role === 'organizer' ? 'accepted' : (rsvps[a.id] || 'pending'));
  const counts = attendees.reduce((c, a) => { const st = statusOf(a); c[st] = (c[st] || 0) + 1; return c; }, {});
  const BADGE = {
    accepted: { d: 'M4 8.5l2.5 2.5L12 5', bg: '#0b8043' },
    declined: { d: 'M5 5l6 6M11 5l-6 6', bg: '#d93025' },
    maybe: { d: 'M6 6a2 2 0 1 1 2.6 1.9c-.6.2-.6.6-.6 1.1M8 12h.01', bg: '#f4b400' },
  };

  // ── propose-a-new-time ──
  const allProps = Array.isArray(occ.proposals) ? occ.proposals : [];
  const pendingProps = allProps.filter((p) => p && p.status === 'pending');
  const myPending = pendingProps.find((p) => String(p.by) === me);
  // propose-a-time only for a single TIMED meeting you're invited to — not a recurring series (no
  // per-occurrence model) and not an all-day block (matches the drag-reschedule guard + the backend).
  const canPropose = occ.is_meeting && amGuest && !amOrg && !occ.all_day && (!occ.recurrence || occ.recurrence === 'none');
  const fmtProp = (p) => {
    const ps = parseDT(p.start); const pe = parseDT(p.end);
    if (!ps) return '';
    return `${WEEKDAYS[ps.getDay()]}, ${MONTHS_SHORT[ps.getMonth()]} ${ps.getDate()} · ${fmtTime(ps)}${pe ? ` – ${fmtTime(pe)}` : ''}`;
  };
  const doDelete = async () => { if (await confirmDialog('Delete this event?', { title: 'Delete event', confirmLabel: 'Delete', danger: true })) onDelete(occ); };

  return (
    <div className="cal-evpop-scrim" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className="cal-evpop" role="dialog" aria-label="Event">
        <div className="cal-evpop-top">
          {amOrg ? (
            <div className="cal-evpop-acts">
              <button type="button" className="cal-iconbtn" onClick={() => onEdit(occ)} aria-label="Edit"><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13 4l3 3M4 16l1-3 8-8 2 2-8 8-3 1Z" /></svg></button>
              <button type="button" className="cal-iconbtn" onClick={doDelete} aria-label="Delete"><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 6h11M8 6V4.6h4V6M6 6l.7 9h6.6L15 6" /></svg></button>
            </div>
          ) : <span className="cal-evpop-kind">{amGuest ? 'Invitation' : 'Event'}</span>}
          <button type="button" className="cal-iconbtn" onClick={onClose} aria-label="Close"><svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg></button>
        </div>

        <div className="cal-evpop-body">
          <div className="cal-evpop-title"><span className="cal-dot" style={{ background: occ.color }} /><h3>{occ.title || '(no title)'}</h3></div>
          <div className="cal-evpop-time">{dateLabel}<br />{timeLabel}</div>

          {canJoin ? (
            <button type="button" className="cal-meet-join" onClick={() => { openMeeting(occ.id); onClose(); }}>
              <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="9.5" height="8" rx="1.6" /><path d="M12.5 9l4-2.2v6.4l-4-2.2Z" /></svg>
              {started ? 'Join now' : (amOrg ? 'Start meeting' : 'Join meeting')}
            </button>
          ) : ended ? (
            <div className="cal-evpop-hint">{occ.ended_reason === 'not_started'
              ? 'This meeting wasn’t held — the organizer didn’t start it in time.'
              : 'This meeting has ended.'}</div>
          ) : waitingForOrg ? (
            <div className="cal-evpop-hint">The meeting time has started, but the organizer hasn’t joined yet — <b>Join</b> appears the moment they start.</div>
          ) : joinWaiting ? (
            <div className="cal-evpop-hint">You’re in — the <b>Join</b> button appears when it’s time to start.</div>
          ) : mustRespond ? (
            <div className="cal-evpop-hint">Respond <b>Yes</b> below to get the join link when it’s time.</div>
          ) : null}

          {/* ORGANIZER: pending proposed times → accept (reschedules for everyone) / decline */}
          {amOrg && pendingProps.length ? (
            <div className="cal-prop-block">
              <div className="cal-prop-hd">Proposed times</div>
              <div className="cal-prop-tip">Open one in the calendar to see it against everyone’s schedule — then accept or decline there.</div>
              {pendingProps.map((p) => (
                <div className="cal-prop-card" key={p.id}>
                  <div className="cal-prop-info">
                    <span className="cal-prop-by">{p.by_name || 'A guest'} proposed</span>
                    <span className="cal-prop-when">{fmtProp(p)}</span>
                  </div>
                  <button type="button" className="cal-prop-view" onClick={() => onViewProposal(occ, p)}>
                    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="4.5" width="13" height="12" rx="2" /><path d="M3.5 8h13M7 2.5v3M13 2.5v3" /></svg>
                    View in calendar
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {/* Going? — only an invited guest responds */}
          {amGuest && !amOrg ? (
            <div className="cal-rsvp">
              <span className="cal-rsvp-q">Going?</span>
              <div className="cal-rsvp-btns">
                {[['accepted', 'Yes'], ['declined', 'No'], ['maybe', 'Maybe']].map(([st, lbl]) => (
                  <button type="button" key={st} className={`cal-rsvp-btn${myStatus === st ? ` on ${st}` : ''}`} onClick={() => onRsvp(occ.id, st)}>{lbl}</button>
                ))}
              </div>
            </div>
          ) : null}

          {/* GUEST: propose a new time → opens the calendar compose directly (pick time + see everyone's
              conflicts in the left panel). No intermediate form. */}
          {canPropose ? (
            <div className="cal-prop-block">
              {myPending ? <div className="cal-prop-mine">You proposed <b>{fmtProp(myPending)}</b> — waiting for the organizer.</div> : null}
              <button type="button" className="cal-prop-open" onClick={() => onProposeOnCalendar(occ)}>
                <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="4.5" width="13" height="12" rx="2" /><path d="M3.5 8h13M7 2.5v3M13 2.5v3M10 10.5v3M8.5 12h3" /></svg>
                {myPending ? 'Propose a different time' : 'Propose a new time'}
              </button>
            </div>
          ) : null}

          {occ.location ? <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Location</span><span>{occ.location}</span></div> : null}

          {attendees.length ? (
            <div className="cal-guests-block">
              <div className="cal-guests-sum">{attendees.length} guest{attendees.length > 1 ? 's' : ''}{(counts.accepted || counts.declined || counts.maybe) ? ` · ${counts.accepted || 0} yes${counts.declined ? ` · ${counts.declined} no` : ''}${counts.maybe ? ` · ${counts.maybe} maybe` : ''}` : ''}</div>
              {attendees.map((a) => {
                const b = BADGE[statusOf(a)];
                return (
                  <div className="cal-guest-line" key={a.id}>
                    <span className="cal-guest-av-wrap">
                      <Avatar id={(byId.get(a.id) || {}).avatar} seed={a.email || a.id} size={24} />
                      {b ? <span className="cal-guest-badge" style={{ background: b.bg }}><svg viewBox="0 0 16 16" width="9" height="9" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={b.d} /></svg></span> : null}
                    </span>
                    <span className="cal-guest-info">
                      <span className="cal-guest-nm">{a.name || a.email || 'Member'}{a.id === me ? ' (you)' : ''}</span>
                      <span className="cal-guest-rl">{a.role === 'organizer' ? 'Organizer' : (a.role === 'required' ? 'Required' : 'Optional')}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}

          {occ.description ? <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Notes</span><span style={{ whiteSpace: 'pre-wrap' }}>{occ.description}</span></div> : null}
          {Array.isArray(occ.notifications) && occ.notifications.length ? (
            <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Reminder</span><span>{occ.notifications.map((n) => `${n.minutes} min before`).join(' · ')}</span></div>
          ) : null}
          {(occ.organizer || {}).name ? <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Calendar</span><span>{occ.organizer.name}</span></div> : null}
        </div>
      </div>
    </div>
  );
}
