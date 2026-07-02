'use client';

/* CalendarBell — the notifications bell in the calendar header (Google-Calendar-style). Shows your
   pending INVITATIONS (respond Yes/No/Maybe or open) and meetings HAPPENING NOW (Join now). Badge =
   count of both. Computed from the workspace events + the current user. */
import { useState, useRef, useEffect, useMemo } from 'react';
import UserAvatar from '@/components/UserAvatar';
import { Button } from '@/components/atmos-ui';
import { openMeeting } from '@/lib/meetingsApi';
import { WEEKDAYS, MONTHS_SHORT, fmtTime, parseDT } from './calUtils';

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
      const s = parseDT(ev.start); const en = parseDT(ev.end) || s;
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
  const Cam = () => <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="9.5" height="8" rx="1.6" /><path d="M12.5 9l4-2.2v6.4l-4-2.2Z" /></svg>;

  return (
    <div className="cal-bell-wrap" ref={ref}>
      <button type="button" className={`cal-iconbtn cal-bell${count ? ' has' : ''}`} onClick={() => setOpen((o) => !o)} aria-label="Notifications">
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5.5 8a4.5 4.5 0 0 1 9 0c0 4 1.7 5.2 1.7 5.2H3.8S5.5 12 5.5 8Z" /><path d="M8.4 16.5a1.8 1.8 0 0 0 3.2 0" /></svg>
        {count ? <span className="cal-bell-badge">{count > 9 ? '9+' : count}</span> : null}
      </button>
      {open ? (
        <div className="cal-bell-pop" role="dialog" aria-label="Notifications">
          <div className="cal-bell-head">
            <span className="cal-bell-head-t">Notifications</span>
            {count ? <span className="cal-bell-head-n">{count}</span> : null}
          </div>
          <div className="cal-bell-body">
            {now.length ? (
              <div className="cal-bell-sec">
                <div className="cal-bell-sec-hd">Happening now</div>
                {now.map(({ ev, s, en }) => (
                  <div className="cal-nt cal-nt--live" key={`now_${ev.id}`}>
                    <span className="cal-nt-ic cal-nt-ic--live"><Cam /></span>
                    <div className="cal-nt-main">
                      <div className="cal-nt-kind"><span className="cal-nt-live-dot" />{ev.meeting_state === 'live' ? 'Live now' : 'Starting now'}</div>
                      <button type="button" className="cal-nt-ttl" onClick={() => { setOpen(false); onOpen(ev); }}>{ev.title || '(no title)'}</button>
                      <div className="cal-nt-sub">{when(s, en)}</div>
                      <div className="cal-nt-acts">
                        <Button size="sm" variant="accent" icon={<Cam />} onClick={() => { setOpen(false); openMeeting(ev.id); }}>Join now</Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {invites.length ? (
              <div className="cal-bell-sec">
                <div className="cal-bell-sec-hd">Invitations</div>
                {invites.map(({ ev, s, en, status }) => {
                  const sm = STATUS[status] || STATUS.pending;
                  return (
                    <div className="cal-nt cal-nt--invite" key={`inv_${ev.id}`}>
                      <span className="cal-nt-av"><UserAvatar user={{ id: (ev.organizer || {}).id, name: (ev.organizer || {}).name, email: (ev.organizer || {}).email || ev.id, avatar: (byId.get(String((ev.organizer || {}).id)) || {}).avatar }} size={30} /></span>
                      <div className="cal-nt-main">
                        <div className="cal-nt-kind">{ev.is_meeting ? 'Meeting invitation' : 'Invitation'}<span className={`cal-nt-pill cal-nt-pill--${sm.cls}`}>{sm.label}</span></div>
                        <button type="button" className="cal-nt-ttl" onClick={() => { setOpen(false); onOpen(ev); }}>{ev.title || '(no title)'}</button>
                        <div className="cal-nt-sub">{orgName(ev)} invited you · {when(s, en)}</div>
                        <div className="cal-nt-rsvp">
                          <button type="button" className={`cal-nt-rb cal-nt-rb--yes${status === 'accepted' ? ' on' : ''}`} onClick={() => onRsvp(ev.id, 'accepted')}>Yes</button>
                          <button type="button" className={`cal-nt-rb cal-nt-rb--no${status === 'declined' ? ' on' : ''}`} onClick={() => onRsvp(ev.id, 'declined')}>No</button>
                          <button type="button" className={`cal-nt-rb cal-nt-rb--maybe${status === 'maybe' ? ' on' : ''}`} onClick={() => onRsvp(ev.id, 'maybe')}>Maybe</button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {!count ? (
              <div className="cal-bell-empty">
                <span className="cal-bell-empty-ic"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" /><path d="M9.5 20a2.5 2.5 0 0 0 5 0" /></svg></span>
                <span className="cal-bell-empty-t">You’re all caught up</span>
                <span className="cal-bell-empty-s">New invitations and meetings starting soon show up here.</span>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
