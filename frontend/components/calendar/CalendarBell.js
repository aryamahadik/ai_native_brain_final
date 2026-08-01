'use client';

/* CalendarBell — the notifications bell in the calendar header (Google-Calendar-style). Shows your
   pending INVITATIONS (respond Yes/No/Maybe or open) and meetings HAPPENING NOW (Join now). Badge =
   count of both. Computed from the workspace events + the current user. */
import { useState, useRef, useEffect, useMemo } from 'react';
import UserAvatar from '@/components/UserAvatar';
import { Button, IconButton, Icon } from '@/components/atmos-ui';
import { openMeeting } from '@/lib/meetingsApi';
import { WEEKDAYS, MONTHS_SHORT, fmtTime, parseDT, eventStart, eventEnd } from './calUtils';

const LEAD_MS = 5 * 60 * 1000;     // joinable from 5 min before start…
const GRACE_MS = 30 * 60 * 1000;   // …through 30 min after start

export default function CalendarBell({ events, myId, members, onOpen, onRsvp }) {
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(Date.now());
  const ref = useRef(null);
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 30000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const byId = useMemo(() => new Map((members || []).map((m) => [String(m.id), m])), [members]);
  const me = String(myId || '');

  const HORIZON_MS = 14 * 24 * 60 * 60 * 1000;   // show invites for the next 2 weeks
  const { invites, now, pendingCount } = useMemo(() => {
    const nowMs = tick;
    const inv = [];
    const live = [];
    for (const ev of events || []) {
      // real instants, so a reminder for a meeting in another zone counts down correctly
      const s = eventStart(ev); const en = eventEnd(ev) || s;
      if (!s) continue;
      const recurring = ev.recurrence && ev.recurrence !== 'none';
      const org = String((ev.organizer || {}).id || '');
      const amGuest = Array.isArray(ev.guests) && ev.guests.some((g) => String(g.user_id) === me);
      const amOrg = me && org === me;
      const status = (ev.rsvps || {})[me];
      // happening now: a meeting I can join — organizer, or a guest who said Yes/Maybe — within the window.
      const joinable = ev.is_meeting && (amOrg || status === 'accepted' || status === 'maybe')
        && (ev.meeting_state === 'live' || (nowMs >= s.getTime() - LEAD_MS && nowMs <= s.getTime() + GRACE_MS));
      if (joinable) { live.push({ ev, s, en }); continue; }   // don't also count it as an invitation
      // invitations: every meeting I'm a guest of (responded OR not) coming up in the next 2 weeks — so I
      // can TRACK + change my answer after replying. Pending ones surface first and drive the badge.
      const upcoming = recurring || (en.getTime() >= nowMs && s.getTime() <= nowMs + HORIZON_MS);
      if (amGuest && !amOrg && upcoming) inv.push({ ev, s, en, status: status || 'pending' });
    }
    inv.sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || a.s - b.s);
    live.sort((a, b) => a.s - b.s);
    return { invites: inv.slice(0, 12), now: live, pendingCount: inv.filter((x) => x.status === 'pending').length };
  }, [events, me, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = pendingCount + now.length;
  const when = (s, en) => `${WEEKDAYS[s.getDay()]}, ${MONTHS_SHORT[s.getMonth()]} ${s.getDate()} · ${fmtTime(s)}${en ? ` – ${fmtTime(en)}` : ''}`;
  const orgName = (ev) => (ev.organizer || {}).name || 'Someone';
  const STATUS = {
    accepted: { label: 'Going', cls: 'ok' }, declined: { label: 'Not going', cls: 'no' },
    maybe: { label: 'Maybe', cls: 'maybe' }, pending: { label: 'Awaiting your reply', cls: 'pending' },
  };

  return (
    <div className="cal-bell-wrap" ref={ref}>
      <button type="button" className="cal-bell" onClick={() => setOpen((o) => !o)} aria-label="Notifications">
        <Icon name="bell" size={17} />
        {count ? <span className="cal-bell-badge">{count > 9 ? '9+' : count}</span> : null}
      </button>
      {open ? (
        <div className="cal-bell-pop" role="dialog" aria-label="Notifications">
          <div className="cal-bell-hd">
            <span className="strong">Notifications</span>
            {count ? <span className="muted mono">{count}</span> : null}
          </div>
          <div className="cal-bell-list">
            {now.length ? (
              <div className="cal-bell-section">
                <div className="cal-bell-section-lbl muted">Happening now</div>
                {now.map(({ ev, s, en }) => (
                  <div className="cal-bell-row" key={`now_${ev.id}`}>
                    <span className="cal-bell-row-ico cal-bell-row-ico--live"><Icon name="video" size={15} /></span>
                    <div className="col">
                      <div className="cal-bell-live-lbl"><span className="cal-bell-live-dot" />{ev.meeting_state === 'live' ? 'Live now' : 'Starting now'}</div>
                      <button type="button" className="cal-bell-title" onClick={() => { setOpen(false); onOpen(ev); }}>{ev.title || '(no title)'}</button>
                      <div className="muted faint">{when(s, en)}</div>
                      <div className="row gap2">
                        <Button size="sm" variant="accent" icon="video" onClick={() => { setOpen(false); openMeeting(ev.id); }}>Join now</Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {invites.length ? (
              <div className="cal-bell-section">
                <div className="cal-bell-section-lbl muted">Invitations</div>
                {invites.map(({ ev, s, en, status }) => {
                  const sm = STATUS[status] || STATUS.pending;
                  return (
                    <div className="cal-bell-row" key={`inv_${ev.id}`}>
                      <span className="cal-bell-row-ico"><UserAvatar user={{ id: (ev.organizer || {}).id, name: (ev.organizer || {}).name, email: (ev.organizer || {}).email || ev.id, avatar: (byId.get(String((ev.organizer || {}).id)) || {}).avatar }} size={30} /></span>
                      <div className="col">
                        <div className="cal-bell-inv-lbl muted faint">{ev.is_meeting ? 'Meeting invitation' : 'Invitation'}<span className={`cal-bell-status cal-bell-status--${sm.cls}`}>{sm.label}</span></div>
                        <button type="button" className="cal-bell-title" onClick={() => { setOpen(false); onOpen(ev); }}>{ev.title || '(no title)'}</button>
                        <div className="muted faint">{orgName(ev)} invited you · {when(s, en)}</div>
                        <div className="row gap1">
                          <button type="button" className="cal-rsvp-btn cal-rsvp-btn--sm" onClick={() => onRsvp(ev.id, 'accepted')}>Yes</button>
                          <button type="button" className="cal-rsvp-btn cal-rsvp-btn--sm" onClick={() => onRsvp(ev.id, 'declined')}>No</button>
                          <button type="button" className="cal-rsvp-btn cal-rsvp-btn--sm" onClick={() => onRsvp(ev.id, 'maybe')}>Maybe</button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {!count ? (
              <div className="cal-bell-empty">
                <span className="cal-bell-empty-ico"><Icon name="check" size={20} /></span>
                <span className="strong">You’re all caught up</span>
                <span className="muted faint">New invitations and meetings starting soon show up here.</span>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
