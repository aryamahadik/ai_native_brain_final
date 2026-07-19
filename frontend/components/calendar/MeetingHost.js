'use client';

/*
  MeetingHost — a single app-level host (like NotifyHost) that owns the video-call popup. Anything can open
  a meeting by calling openMeeting(eid) (lib/meetingsApi) → it joins (mints a token) and mounts MeetingRoom.
  Mounted once in app/page.js so a meeting opens from the Calendar OR an Inbox notification.
*/

import { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import MeetingRoom from './MeetingRoom';
import MeetingPreJoin from './MeetingPreJoin';
import './meeting.css';
import { joinMeeting, endMeeting } from '@/lib/meetingsApi';
import { getPresence, setPresence } from '@/lib/presence';
import { toast } from '@/lib/notify';

export default function MeetingHost() {
  const [active, setActive] = useState(null);   // { eid, join, prefs } — connected room
  const [pre, setPre] = useState(null);         // { eid, join } — green room, not connected yet
  const busyRef = useRef(false);
  const prevPresenceRef = useRef(null);          // the status to restore when the meeting ends

  // While in a meeting, auto-switch the status to "In a call" — but ONLY from online/away/in_call. A user
  // who chose Invisible or Do-Not-Disturb keeps that (we never override their privacy/focus choice). On
  // leaving, restore the prior status (unless they changed it themselves during the call).
  useEffect(() => {
    if (!active) return undefined;
    const cur = getPresence();
    if (cur === 'online' || cur === 'away' || cur === 'in_call') {
      prevPresenceRef.current = cur;
      if (cur !== 'in_call') setPresence('in_call');
    } else {
      prevPresenceRef.current = null;            // invisible / dnd → leave the status untouched
    }
    return () => {
      const prev = prevPresenceRef.current;
      prevPresenceRef.current = null;
      // only revert the auto-set "in a call" — and only if it's still "in a call" (they didn't re-pick)
      if (prev && prev !== 'in_call' && getPresence() === 'in_call') setPresence(prev);
    };
  }, [active]);

  useEffect(() => {
    const onJoin = async (e) => {
      const eid = e && e.detail && e.detail.eid;
      if (!eid || busyRef.current || active || pre) return;
      busyRef.current = true;
      try {
        // Mint the token up front (it also tells us the title / self name / avatar for the green room),
        // but do NOT connect yet — the user checks camera + mic in MeetingPreJoin and taps Join.
        const j = await joinMeeting(eid);
        setPre({ eid, join: j });
      } catch (err) {
        toast(err?.message || 'Could not join the meeting', { type: 'error' });
      }
      busyRef.current = false;
    };
    window.addEventListener('atmos-join-meeting', onJoin);
    return () => window.removeEventListener('atmos-join-meeting', onJoin);
  }, [active, pre]);

  // ── green room (portaled to <body> so it escapes the `.app{zoom}` coordinate space, like the room) ──
  if (pre && !active) {
    return createPortal(
      <div className="atmos-ui mtg-overlay mtg-overlay--max" role="dialog" aria-modal="true" aria-label="Join meeting">
        <div className="mtg-room" style={{ inset: 0, width: '100%', height: '100%' }}>
          <header className="mtg-hd">
            <span className="mtg-hd-title">{pre.join.title || 'Meeting'}</span>
            <span className="grow" />
            <div className="mtg-win">
              <button type="button" className="mtg-winbtn mtg-winbtn--x" onClick={() => setPre(null)} aria-label="Cancel">
                <span className="mtg-gl mtg-gl--fsx" />
              </button>
            </div>
          </header>
          <MeetingPreJoin
            title={pre.join.title}
            name={pre.join.name}
            avatar={pre.join.avatar}
            onCancel={() => setPre(null)}
            onJoin={(prefs) => { setActive({ eid: pre.eid, join: pre.join, prefs }); setPre(null); }}
          />
        </div>
      </div>,
      document.body
    );
  }

  if (!active) return null;
  return (
    <MeetingRoom
      join={active.join}
      eid={active.eid}
      prefs={active.prefs}
      isOrganizer={!!active.join.is_organizer}
      onEndForAll={() => endMeeting(active.eid)}
      onClose={() => setActive(null)}
    />
  );
}
