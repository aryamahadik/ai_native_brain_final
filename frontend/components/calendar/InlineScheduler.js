'use client';

/* InlineScheduler — the meeting/event composer that lives in the LEFT PANEL (replaces the old modal).
   Title, date/time, video-meeting + initiative, location, color, notifications, description, plus the
   embedded AvailabilityPanel (everyone's schedule + AI suggested times). Guests are the "Meet with"
   people (passed in), so adding someone shows their calendar AND invites them. start/end are CONTROLLED
   by CalendarPage so the main grid can draw + drive the proposed slot. */
import { useState, useRef, useEffect, useMemo } from 'react';
import { Select, Button, Icon, Switch } from '@/components/atmos-ui';
import Avatar from '@/lib/avatars';
import { confirmDialog, toast } from '@/lib/notify';
import { openMeeting, eventAttachmentUrl, fmtBytes } from '@/lib/meetingsApi';
import { uploadAttachment } from '@/lib/calendarApi';
import AvailabilityPanel from './AvailabilityPanel';
import MeetWith from './MeetWith';
import {
  WEEKDAYS, MONTHS, MONTHS_SHORT, EVENT_COLORS, DEFAULT_EVENT_COLOR,
  pad2, sameDay, addDays, addMonths, startOfMonth, startOfDay, dateKey, fmtTime,
} from './calUtils';

function DateField({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => startOfMonth(value || new Date()));
  const ref = useRef(null);
  useEffect(() => { if (open) setView(startOfMonth(value || new Date())); }, [open, value]);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const label = value ? `${WEEKDAYS[value.getDay()]}, ${MONTHS_SHORT[value.getMonth()]} ${value.getDate()}` : 'Pick a date';
  const y = view.getFullYear(); const m = view.getMonth();
  const first = new Date(y, m, 1).getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(y, m, 1 - first + i));
  const today = new Date();
  return (
    <div className="cal-datefield" ref={ref}>
      <button type="button" className="cal-pillbtn cal-sched-date" onClick={() => setOpen((o) => !o)}>
        {label}<Icon name="chevDown" size={12} />
      </button>
      {open ? (
        <div className="cal-pop cal-datefield-pop" role="dialog">
          <div className="row between center cal-mini-hd">
            <button type="button" className="cal-iconbtn cal-mini-arrow" onClick={() => setView(addMonths(view, -1))} aria-label="Previous month"><Icon name="chevLeft" size={13} /></button>
            <span className="cal-mini-title">{MONTHS[m]} {y}</span>
            <button type="button" className="cal-iconbtn cal-mini-arrow" onClick={() => setView(addMonths(view, 1))} aria-label="Next month"><Icon name="chevRight" size={13} /></button>
          </div>
          <div className="cal-mini-dow">{WEEKDAYS.map((d) => <span key={d}>{d[0]}</span>)}</div>
          <div className="cal-mini-grid">
            {cells.map((d, i) => {
              const cls = ['cal-mini-cell'];
              if (d.getMonth() !== m) cls.push('out');
              if (value && sameDay(d, value)) cls.push('sel');
              if (sameDay(d, today)) cls.push('today');
              return (
                <button type="button" key={i} className={cls.join(' ')}
                  onClick={() => { onChange(d); setOpen(false); }}>{d.getDate()}</button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const TIME_OPTS = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4); const mn = (i % 4) * 15;
  return { value: `${pad2(h)}:${pad2(mn)}`, label: fmtTime(new Date(2000, 0, 1, h, mn)) };
});
const REPEAT_OPTS = [
  { value: 'none', label: 'Does not repeat' }, { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' },
];
const BUSY_OPTS = [{ value: 'busy', label: 'Busy' }, { value: 'free', label: 'Free' }];
const NOTIF_UNIT = [{ value: 'minutes', label: 'min' }, { value: 'hours', label: 'hours' }, { value: 'days', label: 'days' }];
const UNIT_MIN = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };
function minutesToUnit(min) {
  for (const u of ['days', 'hours']) { if (min && min % UNIT_MIN[u] === 0) return { n: min / UNIT_MIN[u], unit: u }; }
  return { n: min, unit: 'minutes' };
}
const timeVal = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
function setTimeOn(d, hhmm) { const [h, mn] = hhmm.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, mn); }

// ── small role-people icons for the initiative rows (reference ICO_PLUS_S / ICO_CHECK_S) ──
const ICO_PLUS_S = (
  <svg viewBox="0 0 16 16" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M8 3.5v9M3.5 8h9" /></svg>
);
const ICO_CHECK_S = (
  <svg viewBox="0 0 16 16" width={13} height={13} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
);

/* INITIATIVE FIELD — pick an initiative → its OWNER / ASSIGNEE / REPORTER people become one-tap guests.
   Data: initiativeOpts carries { value, label, owner:{id,name,email,initials}, assignee } from listInitiatives.
   Adding a role person calls onAddPerson(memberObj). Supports MULTIPLE added initiatives. */
function InitiativeField({ initiativeOpts, addedIds, onAddInitiative, onRemoveInitiative, people, members, me, myId, onAddPerson }) {
  const options = (initiativeOpts || []).filter((o) => !addedIds.includes(o.value)).slice(0, 12);
  const byId = new Map((members || []).map((m) => [String(m.id), m]));
  const meId = String(myId || (me && me.id) || '');
  // The people of an initiative — owner · assignee · reporter. One person often holds SEVERAL of
  // these roles, so they are collapsed into ONE row carrying ALL of them ("Owner / Reporter").
  // The old version deduped by id and kept only the FIRST role, so an owner who is also the
  // reporter simply read "Owner" — the row looked like it was missing the reporter entirely.
  const rolePeople = (opt) => {
    const mk = (person, role) => {
      if (!person || (!person.id && !person.name)) return null;
      const m = person.id ? byId.get(String(person.id)) : null;
      return {
        role,
        id: String(person.id || person.name),
        name: person.name || (m && m.name) || person.email || 'Member',
        email: person.email || (m && m.email) || '',
        avatar: (m && m.avatar) || person.avatar,
      };
    };
    const arr = [mk(opt.owner, 'Owner'), mk(opt.assignee, 'Assignee'), mk(opt.reporter || opt.owner, 'Reporter')].filter(Boolean);
    const byPerson = new Map();
    arr.forEach((r) => {
      if (!r.id) return;
      const hit = byPerson.get(r.id);
      if (hit) { if (!hit.roles.includes(r.role)) hit.roles.push(r.role); return; }
      byPerson.set(r.id, { ...r, roles: [r.role] });
    });
    return [...byPerson.values()].map((r) => ({ ...r, role: r.roles.join(' / ') }));
  };
  return (
    <div className="cal-sched-field cal-field--top cal-field--init">
      <Icon name="star" size={16} className="cal-sched-ico" />
      <div className="cal-initwrap">
        <Select className="cal-grow-dd" value="" search placeholder={addedIds.length ? 'Add another initiative…' : 'Link to initiative…'}
          onChange={(v) => { if (v) onAddInitiative(v); }}
          options={options.map((o) => (o.code ? { ...o, label: `${o.code} · ${o.label}` } : o))}
          aria-label="Link an initiative" />
        {addedIds.map((id) => {
          const opt = (initiativeOpts || []).find((o) => o.value === id); if (!opt) return null;
          const roles = rolePeople(opt);
          return (
            <div key={id} className="cal-initbox">
              <div className="cal-initbox-hd">{opt.code ? <span className="cal-initbox-code">{opt.code}</span> : null}{opt.label}<button type="button" className="cal-initbox-x" aria-label="Remove initiative" onClick={() => onRemoveInitiative(id)}>×</button></div>
              {roles.length === 0 ? <div className="cal-meet-note">No people are linked to this initiative yet.</div> : roles.map((r) => {
                // YOU are the host — already on the invite by definition. The row used to compare
                // only against the GUEST list, which never contains the host, so linking your own
                // initiative offered a "+" to invite yourself.
                const isMe = !!meId && String(r.id) === meId;
                const isAdded = isMe || (people || []).some((p) => String(p.id) === String(r.id));
                return (
                  <button key={r.id} type="button"
                    className={`cal-initrow${isAdded ? ' added' : ''}`}
                    disabled={isAdded}
                    title={isMe ? 'You are the host — already on this invite' : (isAdded ? 'Already invited' : `Invite ${r.name}`)}
                    onClick={() => { if (!isAdded) onAddPerson({ id: r.id, name: r.name, email: r.email, avatar: r.avatar }); }}>
                    <Avatar id={r.avatar} seed={r.email || r.id} size={26} />
                    <span className="cal-initrow-info">
                      <span className="cal-initrow-nm">{r.name}{isMe ? ' (you)' : ''}</span>
                      <span className="cal-initrow-rl">{r.role}</span>
                    </span>
                    <span className="cal-initrow-add">{isAdded ? ICO_CHECK_S : ICO_PLUS_S}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* (The old GuestsBlock chips row is gone — while composing, the WHOLE guest section
   (search + list) is the MeetWith block rendered inside the form, between the repeat
   row and the initiative field. One home for guests, not two.) */

export default function InlineScheduler({
  draft, start, end, onTime, people, me, allEvents, initiativeOpts, members, myId, onRsvp,
  onAddPerson, onRemovePerson, onTogglePerson, requiredIds, onTitleChange, onSave, onCancel, onDelete, saving,
}) {
  const ev = draft || {};
  const isNew = !ev.id;
  const [title, setTitle] = useState(ev.title || '');
  const [allDay, setAllDay] = useState(!!ev.all_day);
  const [recurrence, setRecurrence] = useState(ev.recurrence || 'none');
  const [color, setColor] = useState(ev.color || DEFAULT_EVENT_COLOR);
  const [location, setLocation] = useState(ev.location || '');
  const [description, setDescription] = useState(ev.description || '');
  const [busy, setBusy] = useState(ev.busy === false ? 'free' : 'busy');
  const [isMeeting, setIsMeeting] = useState(!!ev.is_meeting);
  const [initiativeIds, setInitiativeIds] = useState(ev.initiative_id ? [ev.initiative_id] : []);
  const [notifs, setNotifs] = useState(() => {
    const n = Array.isArray(ev.notifications) && ev.notifications.length ? ev.notifications : [{ method: 'notification', minutes: 30 }];
    return n.map((x) => ({ method: x.method || 'notification', ...minutesToUnit(x.minutes ?? 30) }));
  });
  const [showMore, setShowMore] = useState(false);
  // seeded from the event so REOPENING one doesn't silently drop its files (and so Save, which rewrites
  // every column, can't wipe them). Each entry is a storage receipt {id,name,mime,size_bytes}.
  const [attachments, setAttachments] = useState(() => (Array.isArray(ev.attachments) ? ev.attachments : []));
  const [uploading, setUploading] = useState(0);
  const attachRef = useRef(null);
  const titleRef = useRef(null);
  useEffect(() => { if (titleRef.current) titleRef.current.focus(); }, []);
  useEffect(() => { if (ev.is_meeting) setIsMeeting(true); }, [ev.is_meeting]);
  // mirror the live title UP so the grid's proposed block can label itself with it
  useEffect(() => { if (onTitleChange) onTitleChange(title); }, [title]); // eslint-disable-line react-hooks/exhaustive-deps

  // 1:1 AUTO-TITLE — with exactly TWO people on the invite (you + one guest) a new meeting
  // titles itself "<you> and <guest>"; the moment a third person joins, an auto title clears
  // back to blank. A title the user TYPED is never touched (tracked via autoTitleRef: we only
  // ever replace what we ourselves wrote, or an empty field).
  const autoTitleRef = useRef('');
  const peopleKey = (people || []).map((p) => String(p.id)).join(',');
  useEffect(() => {
    if (!isNew) return;
    const first = (s) => String(s || '').trim().split(/\s+/)[0] || '';
    if ((people || []).length === 1) {
      const auto = `${first(me && me.name) || 'You'} and ${first(people[0].name || people[0].email) || 'guest'}`;
      setTitle((t) => {
        if (t !== '' && t !== autoTitleRef.current) return t;   // user's own title wins
        autoTitleRef.current = auto;
        return auto;
      });
    } else {
      setTitle((t) => (autoTitleRef.current && t === autoTitleRef.current ? '' : t));
      autoTitleRef.current = '';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peopleKey, isNew]);

  // controlled start/end (CalendarPage owns them so the grid mirrors the proposed slot)
  const changeStartDate = (d) => { const delta = startOfDay(d) - startOfDay(start); const days = Math.round(delta / 86400000); onTime(addDays(start, days), addDays(end, days)); };
  const changeStartTime = (hhmm) => { const ns = setTimeOn(start, hhmm); const dur = end - start; onTime(ns, new Date(ns.getTime() + Math.max(0, dur))); };
  const changeEndTime = (hhmm) => { let ne = setTimeOn(end, hhmm); if (ne <= start) ne = new Date(start.getTime() + 900000); onTime(start, ne); };
  const setAllDayFlag = (v) => setAllDay(v);

  /* Working hours per person, derived from the roster this component already receives — rather than
     threading a new prop down from CalendarPage through CalendarSidebar, two more places that could
     silently miss it and leave the suggester treating someone's evening as free. */
  const scheduleById = useMemo(
    () => new Map((members || []).map((m) => [String(m.id), m.working_hours || null])), [members]);

  const attendees = useMemo(() => {
    const list = [];
    if (me) list.push({ id: String(me.id), name: me.name, email: me.email, avatar: me.avatar, color: EVENT_COLORS[0].hex, isMe: true });
    (people || []).forEach((p) => list.push({ id: String(p.id), name: p.name, email: p.email, avatar: p.avatar, color: p.color, isMe: false }));
    return list;
  }, [me, people]);

  const addNotif = () => setNotifs([...notifs, { method: 'notification', n: 10, unit: 'minutes' }]);
  const patchNotif = (i, patch) => setNotifs(notifs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const buildPayload = () => {
    const s = allDay ? startOfDay(start) : start;
    const e = allDay ? startOfDay(end) : end;
    const guests = (people || []).map((p) => ({ user_id: String(p.id), name: p.name || '', email: p.email || '', role: p.role || 'guest' }));
    return {
      // an untitled event saves as a literal "No title", never an empty string
      title: title.trim() || 'No title',
      start: allDay ? dateKey(s) : `${dateKey(s)}T${pad2(s.getHours())}:${pad2(s.getMinutes())}:00`,
      end: allDay ? dateKey(e) : `${dateKey(e)}T${pad2(e.getHours())}:${pad2(e.getMinutes())}:00`,
      all_day: allDay, color, location: location.trim(), description,
      guests, attachments, busy: busy === 'busy', visibility: 'default', recurrence,
      out_of_office: !!ev.out_of_office,   // carried from the "Out of office" preset — drives auto-decline
      is_meeting: isMeeting,
      // backend stores one linked initiative; keep the first added as the primary (its people are already guests)
      initiative_id: initiativeIds[0] || '',
      initiative_name: initiativeIds[0] ? ((initiativeOpts || []).find((o) => o.value === initiativeIds[0])?.label || '') : '',
      initiative_ids: initiativeIds,
      notifications: notifs.map((x) => ({ method: x.method, minutes: Math.max(0, Math.round((x.n || 0) * UNIT_MIN[x.unit || 'minutes'])) })),
    };
  };

  // Progressive disclosure (dummy parity): a fresh, guest-less event shows a compact form
  // (title · date · time · all-day · repeat · availability) + a "More options" button. The
  // video/location/color/reminders/description reveal once you expand, add a guest, or edit.
  const moreShown = showMore || !isNew || (people || []).length > 0;

  // DETAIL view — 'rsvp' (you're an invited guest: see everything + respond Going? + join) or 'view'
  // (another person's overlaid event, look only). Mirrors the Google-Calendar event card.
  if (ev._readOnly) {
    const rsvpMode = ev._mode === 'rsvp';
    const ownerName = (ev.organizer && ev.organizer.name) || (ev._owner && ev._owner.name) || 'Someone';
    const dateLabel = start ? `${WEEKDAYS[start.getDay()]}, ${MONTHS[start.getMonth()]} ${start.getDate()}` : '';
    const timeLabel = ev.all_day ? 'All day' : `${fmtTime(start)} – ${fmtTime(end)}`;
    const byId = new Map((members || []).map((m) => [String(m.id), m]));
    const rsvps = ev.rsvps && typeof ev.rsvps === 'object' ? ev.rsvps : {};
    const myStatus = rsvps[String(myId)] || 'pending';
    // build the attendee list: organizer first, then guests (deduped), with avatar + RSVP badge
    const org = ev.organizer && ev.organizer.id ? ev.organizer : null;
    const seen = new Set();
    const evAttendees = [];
    if (org) { evAttendees.push({ id: String(org.id), name: org.name || org.email, email: org.email, role: 'organizer' }); seen.add(String(org.id)); }
    (Array.isArray(ev.guests) ? ev.guests : []).forEach((g) => {
      const uid = String(g.user_id || '');
      if (!uid || seen.has(uid)) return;
      seen.add(uid);
      evAttendees.push({ id: uid, name: g.name || (byId.get(uid) || {}).name || g.email, email: g.email || (byId.get(uid) || {}).email, role: g.role === 'required' ? 'required' : 'guest' });
    });
    const statusOf = (a) => (a.role === 'organizer' ? 'accepted' : (rsvps[a.id] || 'pending'));
    const yes = evAttendees.filter((a) => statusOf(a) === 'accepted').length;
    const no = evAttendees.filter((a) => statusOf(a) === 'declined').length;
    const maybe = evAttendees.filter((a) => statusOf(a) === 'maybe').length;
    const badgeCls = (st) => ({
      accepted: 'cal-rsvp-badge--yes',
      declined: 'cal-rsvp-badge--no',
      maybe: 'cal-rsvp-badge--maybe',
    }[st]);
    const badgeIcon = (st) => ({ accepted: 'check', declined: 'x', maybe: 'clock' }[st]);

    return (
      <div className="cal-sched cal-sched--detail">
        <div className="cal-sched-top">
          <span className="cal-sched-kind">{rsvpMode ? 'Invitation' : 'Event details'}</span>
          <Button variant="ghost" size="sm" onClick={onCancel}>Close</Button>
        </div>
        <div className="cal-detail-title"><span className="cal-detail-dot" style={{ background: ev.color || EVENT_COLORS[0].hex }} />{ev.title || '(no title)'}</div>
        <div className="cal-detail-when muted">{dateLabel}<br />{timeLabel}</div>

        {ev.is_meeting ? (
          <Button size="sm" variant="accent" icon="video" onClick={() => openMeeting(ev.id)}>{ev.meeting_state === 'live' ? 'Join now' : 'Join meeting'}</Button>
        ) : null}

        {/* Going? — only when YOU are an invited guest */}
        {rsvpMode ? (
          <div className="cal-rsvp-row">
            <span className="muted faint">Going?</span>
            <div className="row gap1">
              {[['accepted', 'Yes'], ['declined', 'No'], ['maybe', 'Maybe']].map(([st, lbl]) => (
                <button type="button" key={st}
                  className={`chip cal-rsvp-opt${myStatus === st ? ' cal-rsvp-opt--active' : ''}`}
                  onClick={() => onRsvp && onRsvp(ev.id, st)}>{lbl}</button>
              ))}
            </div>
          </div>
        ) : null}

        {ev.location ? <div className="cal-detail-field"><span className="muted faint">Location</span><span>{ev.location}</span></div> : null}

        {evAttendees.length ? (
          <div className="cal-detail-guests">
            <div className="muted faint cal-detail-guests-hd">
              {evAttendees.length} guest{evAttendees.length > 1 ? 's' : ''}{(yes || no || maybe) ? ` · ${yes} yes${no ? ` · ${no} no` : ''}${maybe ? ` · ${maybe} maybe` : ''}` : ''}
            </div>
            {evAttendees.map((a) => {
              const st = statusOf(a);
              return (
                <div className="cal-detail-guest-row" key={a.id}>
                  <span className="cal-detail-guest-av">
                    <Avatar id={(byId.get(a.id) || {}).avatar} seed={a.email || a.id} size={24} />
                    {st !== 'pending' ? <span className={`cal-rsvp-badge ${badgeCls(st)}`}><Icon name={badgeIcon(st)} size={9} /></span> : null}
                  </span>
                  <span className="cal-detail-guest-info">
                    <span className="cal-detail-guest-nm">{a.name || a.email || 'Member'}{a.id === String(myId) ? ' (you)' : ''}</span>
                    <span className="muted faint">{a.role === 'organizer' ? 'Organizer' : (a.role === 'required' ? 'Required' : 'Optional')}</span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}

        {ev.description ? <div className="cal-detail-field"><span className="muted faint">Notes</span><span className="cal-detail-desc">{ev.description}</span></div> : null}
        {/* the invite's files — downloadable by every attendee, not just whoever uploaded them */}
        {Array.isArray(ev.attachments) && ev.attachments.length ? (
          <div className="cal-detail-field">
            <span className="muted faint">Attachments</span>
            <span className="cal-attach-chips">
              {ev.attachments.map((f) => (
                <span key={f.id} className="cal-attach-chip">
                  <Icon name="file" size={12} />
                  <a className="cal-attach-nm" href={eventAttachmentUrl(ev.id, f.id)} target="_blank" rel="noreferrer" download>{f.name}</a>
                  {fmtBytes(f.size_bytes) ? <span className="cal-attach-sz">{fmtBytes(f.size_bytes)}</span> : null}
                </span>
              ))}
            </span>
          </div>
        ) : null}
        {!rsvpMode ? <div className="muted faint cal-detail-owner">This is <b>{ownerName}</b>'s event — view only.</div> : null}
      </div>
    );
  }

  return (
    <div className="cal-sched">
      {/* top row: kind label (left) + the date pill (right) — reference cal-sched-top */}
      <div className="cal-sched-top">
        <span className="cal-sched-kind">{isNew ? (isMeeting ? 'New meeting' : 'New event') : 'Edit event'}</span>
      </div>

      <input ref={titleRef} className="cal-sched-title" placeholder="Add title" value={title}
        onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onSave(buildPayload()); }} />

      {/* when-row: a color accent + the two times SIDE BY SIDE (each .cal-tdd = flex:1 so they
          split the row evenly), exactly like the reference Scheduler. */}
      <div className="cal-sched-field">
        <span className="cal-sched-accent" style={{ background: color }} />
        <div className="cal-sched-when">
          {!allDay ? (
            <div className="cal-sched-times">
              <Select sm className="cal-tdd" value={timeVal(start)} onChange={changeStartTime} options={TIME_OPTS} aria-label="Start time" />
              <span className="cal-when-to">to</span>
              <Select sm className="cal-tdd" value={timeVal(end)} onChange={changeEndTime} options={TIME_OPTS} aria-label="End time" />
            </div>
          ) : (
            <div className="cal-allday-flag">All day · {`${WEEKDAYS[start.getDay()]}, ${MONTHS_SHORT[start.getMonth()]} ${start.getDate()}`}</div>
          )}
        </div>
      </div>
      <div className="cal-sched-opts">
        <label className="cal-check"><input type="checkbox" checked={allDay} onChange={(e) => setAllDayFlag(e.target.checked)} /><span>All day</span></label>
        <Select sm className="cal-grow-dd" value={recurrence} onChange={setRecurrence} options={REPEAT_OPTS} aria-label="Repeat" />
      </div>

      {/* GUESTS (search + list) + INITIATIVE + SUGGESTED TIMES — a collaborative event/meeting (not OOO).
          The guest section sits HERE — right below the all-day/repeat row and ABOVE the initiative
          field (it moved out of the sidebar top while composing; one home for guests). */}
      {!ev.out_of_office ? (
        <>
          <div className="cal-sched-guests">
            <MeetWith members={members} me={me} people={people} onAdd={onAddPerson} onRemove={onRemovePerson}
              onToggleVisible={onTogglePerson} requiredIds={requiredIds} />
          </div>
          <InitiativeField initiativeOpts={initiativeOpts} addedIds={initiativeIds} people={people} members={members} me={me} myId={myId} onAddPerson={onAddPerson}
            onAddInitiative={(id) => setInitiativeIds((ids) => (ids.includes(id) ? ids : [...ids, id]))}
            onRemoveInitiative={(id) => setInitiativeIds((ids) => ids.filter((x) => x !== id))} />
          {(people || []).length > 0 ? (
            <div className="cal-sched-sugg">
              {/* no outer label — the white Suggested-times card carries its own header + Refresh */}
              <div className="cal-sched-avail">
                <AvailabilityPanel attendees={attendees} allEvents={allEvents} excludeEventId={ev.id} scheduleById={scheduleById}
                  start={start} end={end} onPickSlot={(s, e) => onTime(s, e)} compact />
              </div>
            </div>
          ) : null}

          {/* VIDEO MEETING — a real toggle, on one aligned row.
              It was a raw <input type=checkbox> (the only bare checkbox left in this form) sitting
              in a .cal-meet-block whose `margin-bottom:6px` pushed the label up off the icon's
              centre line — which is why the video glyph never lined up with its text. */}
          <div className="cal-sched-field cal-meet-row">
            <Icon name="video" size={16} className="cal-sched-ico" />
            <span className="cal-meet-row__t">Video meeting</span>
            <Switch checked={isMeeting} onChange={setIsMeeting} aria-label="Video meeting" />
          </div>
        </>
      ) : null}

      {moreShown ? (
        <>
          <div className="cal-sched-div" />

          <div className="cal-sched-field">
            <Icon name="link" size={16} className="cal-sched-ico" />
            <input className="cal-loc-input" placeholder="Add location" value={location} onChange={(e) => setLocation(e.target.value)} />
          </div>

          <div className="cal-sched-field">
            <Icon name="grid" size={16} className="cal-sched-ico cal-sched-ico--busy" />
            <Select sm value={busy} onChange={setBusy} options={BUSY_OPTS} aria-label="Busy or free" />
          </div>

          <div className="cal-sched-field cal-field--top">
            <Icon name="bell" size={16} className="cal-sched-ico" />
            <div className="cal-sched-field-body">
              {notifs.map((n, i) => (
                <div className="row gap1 center cal-notif-row" key={i}>
                  <input className="cal-notif-n" type="number" min="0" value={n.n} onChange={(e) => patchNotif(i, { n: Math.max(0, Number(e.target.value) || 0) })} />
                  <Select sm value={n.unit} onChange={(v) => patchNotif(i, { unit: v })} options={NOTIF_UNIT} aria-label="Notification unit" />
                  <span className="muted faint">before</span>
                  <button type="button" className="cal-mw-x" onClick={() => setNotifs(notifs.filter((_, j) => j !== i))} aria-label="Remove"><Icon name="x" size={12} /></button>
                </div>
              ))}
              {/* bordered (default variant), not ghost — these are the two ACTIONS in the editor's
                  lower half, and borderless labels floating in whitespace didn't read as buttons */}
              <Button size="sm" icon="plus" onClick={addNotif}>Add notification</Button>
            </div>
          </div>

          <div className="cal-sched-field cal-field--top">
            <Icon name="file" size={16} className="cal-sched-ico" />
            <textarea className="cal-desc" placeholder="Add description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          {/* attachments — the picked files are UPLOADED here (this used to keep only the file NAMES
              and throw the File objects away, so nothing was ever attached). Each chip links to the
              event-scoped download route, which every attendee can read. */}
          <div className="cal-sched-field cal-field--top">
            <Icon name="paperclip" size={16} className="cal-sched-ico" />
            <div className="cal-sched-field-body">
              {attachments.length > 0 && (
                <div className="cal-attach-chips">
                  {attachments.map((f, i) => (
                    <span key={f.id || i} className="cal-attach-chip">
                      <Icon name="file" size={12} />
                      {ev.id && f.id
                        ? <a className="cal-attach-nm" href={eventAttachmentUrl(ev.id, f.id)} target="_blank" rel="noreferrer" download>{f.name}</a>
                        : <span className="cal-attach-nm">{f.name}</span>}
                      {fmtBytes(f.size_bytes) ? <span className="cal-attach-sz">{fmtBytes(f.size_bytes)}</span> : null}
                      <button type="button" className="cal-attach-x" onClick={() => setAttachments((a) => a.filter((_, j) => j !== i))} aria-label="Remove">×</button>
                    </span>
                  ))}
                </div>
              )}
              <Button size="sm" icon="paperclip" disabled={uploading > 0} onClick={() => { if (attachRef.current) attachRef.current.click(); }}>
                {uploading > 0 ? `Uploading ${uploading} file${uploading > 1 ? 's' : ''}…` : 'Attach file'}
              </Button>
              <input ref={attachRef} type="file" multiple style={{ display: 'none' }} onChange={async (e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = '';
                if (!files.length) return;
                setUploading((n) => n + files.length);
                for (const f of files) {
                  try {
                    const rec = await uploadAttachment(f);
                    // append per file so a later failure never discards the ones that DID upload
                    setAttachments((a) => (a.some((x) => x.id === rec.id) ? a : [...a, rec]));
                  } catch (err) { toast(err.message || `Could not upload “${f.name}”`, { type: 'error' }); }
                  setUploading((n) => Math.max(0, n - 1));
                }
              }} />
            </div>
          </div>
        </>
      ) : (
        <Button variant="ghost" size="sm" iconRight="chevDown" className="cal-morebtn" onClick={() => setShowMore(true)}>More options</Button>
      )}

      {/* actions at the BOTTOM of the panel (sticky so Save is always reachable) */}
      <div className="cal-sched-footer">
        {!isNew && onDelete ? (
          <Button variant="danger" size="sm" onClick={async () => { if (await confirmDialog('Delete this event?', { title: 'Delete event', confirmLabel: 'Delete', danger: true })) onDelete(); }}>Delete</Button>
        ) : null}
        <span className="cal-sched-footer-sp" />
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" onClick={() => onSave(buildPayload())} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </div>
  );
}
