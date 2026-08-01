'use client';

/* EventPopover — the Google-Calendar-style event CARD that pops up when you click an event (in the grid,
   the month "+N more", or the notifications bell). Shows all details; an invited guest responds Going?
   Yes/No/Maybe and can PROPOSE A NEW TIME; the organizer accepts/declines proposals (accept reschedules the
   shared event for everyone at once). The JOIN button only appears once you've accepted (or Maybe) AND it's
   meeting time. Never the left panel — this floats over the calendar like Google's card. */
import { useEffect, useMemo } from 'react';
import UserAvatar from '@/components/UserAvatar';
import { Button, IconButton, Icon } from '@/components/atmos-ui';
import FileThumb from '@/components/common/FileThumb';
import { toFileItem } from '@/components/common/fileRecord';
import { openMeeting, eventAttachmentUrl, eventAttachmentThumbUrl, fmtBytes } from '@/lib/meetingsApi';
import { confirmDialog } from '@/lib/notify';
import { WEEKDAYS_FULL, WEEKDAYS, MONTHS, MONTHS_SHORT, fmtTime, parseDT, eventStart, eventEnd, organizerTimeLabel } from './calUtils';

const BADGE_ICON = { accepted: 'check', declined: 'x', maybe: 'help' };

export default function EventPopover({ occ, myId, members, onRsvp, onEdit, onDelete, onClose, onViewProposal, onProposeOnCalendar }) {
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h);
  }, [onClose]);

  const me = String(myId || '');
  // `_start` is set by expandEvents (already zone-correct); eventStart covers an event opened
  // directly, e.g. from a deep link, where nothing has expanded it yet.
  const s = occ._start || eventStart(occ);
  const e = occ._end || eventEnd(occ) || s;
  const org = String((occ.organizer || {}).id || '');
  const hasMemberGuests = Array.isArray(occ.guests) && occ.guests.some((g) => g.user_id);
  const amOrg = !me || org === me || (!org && !hasMemberGuests);
  const amGuest = !!(me && Array.isArray(occ.guests) && occ.guests.some((g) => String(g.user_id) === me));
  const rsvps = occ.rsvps && typeof occ.rsvps === 'object' ? occ.rsvps : {};
  const _raw = rsvps[me];   // normalize any non-canonical/legacy value to 'pending' (matches the block color)
  const myStatus = amOrg ? 'accepted' : ((_raw === 'accepted' || _raw === 'declined' || _raw === 'maybe') ? _raw : 'pending');

  const dateLabel = s ? `${WEEKDAYS_FULL[s.getDay()]}, ${MONTHS[s.getMonth()]} ${s.getDate()}` : '';
  const timeLabel = occ.all_day ? 'All day' : (s && e ? `${fmtTime(s)} – ${fmtTime(e)}` : '');

  // JOIN gating: once a meeting is scheduled, anyone invited (the organizer, or a guest who said Yes/Maybe)
  // can join ANY TIME until it ends — no time-window restriction.
  const ended = occ.meeting_state === 'ended';
  const canJoin = occ.is_meeting && !ended && (amOrg || myStatus === 'accepted' || myStatus === 'maybe');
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

  /* SOMEBODY ELSE'S EVENT — the server already stripped it to a busy block (calevents `_redact`),
     so there is no title, no description, no attendees and no link to render. This is an EXPLICIT
     branch rather than a hope that the fields happen to be empty: the owner test above treats an
     event with no organizer and no member guests as one the viewer owns, so a redacted row falling
     through the main card would have been offered Edit and Delete on a stranger's meeting. */
  if (occ.redacted) {
    return (
      <div className="cal-overlay-scrim" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
        <div className="cal-evpop cal-evpop--busy" role="dialog" aria-label="Busy">
          <div className="cal-evpop-top">
            <span className="muted">Busy</span>
            <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} aria-label="Close" />
          </div>
          <div className="cal-evpop-body">
            <div className="cal-evpop__hd">
              <span className="cal-evpop-dot cal-evpop-dot--busy" />
              <div className="cal-evpop__hd-main">
                <h3 className="cal-evpop__title">Busy</h3>
                <div className="cal-evpop__when">
                  <span className="cal-evpop__when-date">{dateLabel}</span>
                  {timeLabel && <span className="cal-evpop__when-time">{timeLabel}</span>}
                </div>
                <div className="cal-evpop__when-tz">
                  You’re not on this event, so only the time is shown.
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="cal-overlay-scrim" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className="cal-evpop" role="dialog" aria-label="Event">
        <div className="cal-evpop-top">
          {amOrg ? (
            <div className="row gap1">
              <IconButton variant="ghost" size="sm" icon="edit" onClick={() => onEdit(occ)} aria-label="Edit" />
              <IconButton variant="ghost" size="sm" icon="trash" onClick={doDelete} aria-label="Delete" />
            </div>
          ) : <span className="muted">{amGuest ? 'Invitation' : 'Event'}</span>}
          <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} aria-label="Close" />
        </div>

        <div className="cal-evpop-body">
          {/* HEADER — colour bar, title, then the when-line in an icon gutter. The date and time
              used to be two <br/>-separated lines of muted text floating at a magic 20px indent;
              they are the single most-read fact on this card, so they get the lead row. */}
          <div className="cal-evpop__hd">
            <span className="cal-evpop-dot" style={{ background: occ.color || '#3b6390' }} />
            <div className="cal-evpop__hd-main">
              <h3 className="cal-evpop__title">{occ.title || '(no title)'}</h3>
              <div className="cal-evpop__when">
                <span className="cal-evpop__when-date">{dateLabel}</span>
                {timeLabel && <span className="cal-evpop__when-time">{timeLabel}</span>}
              </div>
              {/* The time above is now correctly YOURS. That is right, but on its own it hides
                  something a guest in another country needs to know — what o'clock this is for the
                  person who called the meeting, which is what they will say out loud and put in
                  their message. Shown only when the two zones actually differ, so it never adds
                  noise for a team sitting together. */}
              {organizerTimeLabel(occ) && (
                <div className="cal-evpop__when-tz">
                  {organizerTimeLabel(occ)} for the organizer · {occ.tz}
                </div>
              )}
              <div className="cal-evpop__meta">
                {occ.is_meeting && (
                  <span className={`cal-evpop__pill cal-evpop__pill--${ended ? 'ended' : occ.meeting_state === 'live' ? 'live' : 'meet'}`}>
                    {ended ? 'Ended' : occ.meeting_state === 'live' ? 'Live now' : 'Video meeting'}
                  </span>
                )}
                {!amOrg && amGuest && (
                  <span className={`cal-evpop__pill cal-evpop__pill--${myStatus}`}>
                    {myStatus === 'accepted' ? 'Going' : myStatus === 'declined' ? 'Not going'
                      : myStatus === 'maybe' ? 'Maybe' : 'Not answered'}
                  </span>
                )}
                {occ.recurrence && occ.recurrence !== 'none' && (
                  <span className="cal-evpop__pill">Repeats</span>
                )}
              </div>
            </div>
          </div>

          {canJoin ? (
            <div className="cal-evpop__cta">
              <Button size="sm" variant="accent" icon="video" onClick={() => { openMeeting(occ.id); onClose(); }}>{occ.meeting_state === 'live' ? 'Join now' : 'Join meeting'}</Button>
            </div>
          ) : ended ? (
            <div className="cal-evpop-note muted">{occ.ended_reason === 'not_started'
              ? 'This meeting wasn’t held in time.'
              : 'This meeting has ended.'}</div>
          ) : mustRespond ? (
            <div className="cal-evpop-note muted">Respond <b>Yes</b> below to get the join link when it’s time.</div>
          ) : null}

          {/* ORGANIZER: pending proposed times → accept (reschedules for everyone) / decline */}
          {amOrg && pendingProps.length ? (
            <div className="cal-evpop-block">
              <div className="strong">Proposed times</div>
              <div className="muted faint">Open one in the calendar to see it against everyone’s schedule — then accept or decline there.</div>
              {pendingProps.map((p) => (
                <div className="cal-evpop-prop-row" key={p.id}>
                  <div className="col">
                    <span className="strong">{p.by_name || 'A guest'} proposed</span>
                    <span className="muted mono">{fmtProp(p)}</span>
                  </div>
                  <Button size="sm" icon="calendar" onClick={() => onViewProposal(occ, p)}>View in calendar</Button>
                </div>
              ))}
            </div>
          ) : null}

          {/* Going? — only an invited guest responds */}
          {amGuest && !amOrg ? (
            <div className="cal-evpop-block">
              <span className="strong">Going?</span>
              <div className="row gap2 cal-evpop-rsvp">
                {[['accepted', 'Yes'], ['declined', 'No'], ['maybe', 'Maybe']].map(([st, lbl]) => (
                  <button type="button" key={st} className={`cal-rsvp-btn${myStatus === st ? ' active' : ''}`} onClick={() => onRsvp(occ.id, st)}>{lbl}</button>
                ))}
              </div>
            </div>
          ) : null}

          {/* GUEST: propose a new time → opens the calendar compose directly (pick time + see everyone's
              conflicts in the left panel). No intermediate form. */}
          {canPropose ? (
            <div className="cal-evpop-block">
              {myPending ? <div className="muted faint">You proposed <b>{fmtProp(myPending)}</b> — waiting for the organizer.</div> : null}
              <Button size="sm" icon="clock" onClick={() => onProposeOnCalendar(occ)}>{myPending ? 'Propose a different time' : 'Propose a new time'}</Button>
            </div>
          ) : null}

          {/* DETAIL ROWS — one icon gutter shared by location / guests / notes / reminder /
              calendar, so every value starts on the same vertical line (the old mix of a 70px mono
              label column for some fields and no label for others is what read as unstyled). */}
          {occ.location ? (
            <div className="cal-evpop__row">
              <span className="cal-evpop__row-ic"><Icon name="globe" size={15} /></span>
              <div className="cal-evpop__row-main">{occ.location}</div>
            </div>
          ) : null}

          {attendees.length ? (
            <div className="cal-evpop__row">
              <span className="cal-evpop__row-ic"><Icon name="users" size={15} /></span>
              <div className="cal-evpop__row-main">
                <div className="cal-evpop__row-h">
                  {attendees.length} guest{attendees.length > 1 ? 's' : ''}
                  {(counts.accepted || counts.declined || counts.maybe)
                    ? <span className="cal-evpop__row-sub">{`${counts.accepted || 0} yes${counts.declined ? ` · ${counts.declined} no` : ''}${counts.maybe ? ` · ${counts.maybe} maybe` : ''}`}</span>
                    : null}
                </div>
              {attendees.map((a) => {
                const ico = BADGE_ICON[statusOf(a)];
                return (
                  <div className="cal-evpop-guest" key={a.id}>
                    <span className="cal-evpop-guest-av">
                      <UserAvatar user={{ id: a.id, name: a.name, email: a.email, avatar: (byId.get(a.id) || {}).avatar }} size={24} />
                      {ico ? <span className={`cal-evpop-guest-badge cal-evpop-guest-badge--${statusOf(a)}`} /> : null}
                    </span>
                    <span className="col">
                      <span className="cal-evpop-guest-name">{a.name || a.email || 'Member'}{a.id === me ? ' (you)' : ''}</span>
                      <span className="muted faint">{a.role === 'organizer' ? 'Organizer' : (a.role === 'required' ? 'Required' : 'Optional')}</span>
                    </span>
                  </div>
                );
              })}
              </div>
            </div>
          ) : null}

          {occ.description ? (
            <div className="cal-evpop__row">
              <span className="cal-evpop__row-ic"><Icon name="file" size={15} /></span>
              <div className="cal-evpop__row-main cal-evpop-desc">{occ.description}</div>
            </div>
          ) : null}
          {/* the files added while scheduling — every attendee can open them (the link goes through the
              event-scoped download route, not the per-user-owner storage one). Degrades to nothing on a
              plain calendar block with no attachments. */}
          {Array.isArray(occ.attachments) && occ.attachments.length ? (
            <div className="cal-evpop__row">
              <span className="cal-evpop__row-ic"><Icon name="paperclip" size={15} /></span>
              <div className="cal-evpop__row-main cal-evpop-atts">
                {occ.attachments.map((a) => (
                  <a key={a.id} className="cal-evpop-att" href={eventAttachmentUrl(occ.id, a.id)}
                     target="_blank" rel="noreferrer" download title={`Download ${a.name}`}>
                    {/* the file's REAL content, not a generic glyph — same renderer as Storage */}
                    <FileThumb it={toFileItem(a)} size={18}
                      thumbUrl={() => eventAttachmentThumbUrl(occ.id, a.id)}
                      mediaUrl={() => eventAttachmentUrl(occ.id, a.id)} />
                    <span className="cal-evpop-att-nm">{a.name}</span>
                    {fmtBytes(a.size_bytes) ? <span className="cal-evpop-att-sz">{fmtBytes(a.size_bytes)}</span> : null}
                  </a>
                ))}
              </div>
            </div>
          ) : null}
          {Array.isArray(occ.notifications) && occ.notifications.length ? (
            <div className="cal-evpop__row">
              <span className="cal-evpop__row-ic"><Icon name="bell" size={15} /></span>
              <div className="cal-evpop__row-main">{occ.notifications.map((n) => `${n.minutes} min before`).join(' · ')}</div>
            </div>
          ) : null}
          {(occ.organizer || {}).name ? (
            <div className="cal-evpop__row">
              <span className="cal-evpop__row-ic"><Icon name="calendar" size={15} /></span>
              <div className="cal-evpop__row-main">{occ.organizer.name}</div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
