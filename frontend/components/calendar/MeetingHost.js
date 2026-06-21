'use client';

/*
  MeetingHost — a single app-level host (like NotifyHost) that owns the video-call popup. Anything can open
  a meeting by calling openMeeting(eid) (lib/meetingsApi) → it joins (mints a token) and mounts MeetingRoom.
  Mounted once in app/page.js so a meeting opens from the Calendar OR an Inbox notification.
*/

import { useEffect, useState, useRef } from 'react';
import MeetingRoom from './MeetingRoom';
import { joinMeeting, endMeeting } from '@/lib/meetingsApi';
import { getPresence, setPresence } from '@/lib/presence';
import { toast } from '@/lib/notify';

export default function MeetingHost() {
  const [active, setActive] = useState(null);   // { eid, join }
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
      if (!eid || busyRef.current || active) return;
      busyRef.current = true;
      try {
        const j = await joinMeeting(eid);
        setActive({ eid, join: j });
      } catch (err) {
        toast(err?.message || 'Could not join the meeting', { type: 'error' });
      }
      busyRef.current = false;
    };
    window.addEventListener('atmos-join-meeting', onJoin);
    return () => window.removeEventListener('atmos-join-meeting', onJoin);
  }, [active]);

  if (!active) return null;
  return (
    <MeetingRoom
      join={active.join}
      eid={active.eid}
      isOrganizer={!!active.join.is_organizer}
      onEndForAll={() => endMeeting(active.eid)}
      onClose={() => setActive(null)}
    />
  );
}
