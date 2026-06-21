'use client';

/*
  MeetingHost — a single app-level host (like NotifyHost) that owns the video-call popup. Anything can open
  a meeting by calling openMeeting(eid) (lib/meetingsApi) → it joins (mints a token) and mounts MeetingRoom.
  Mounted once in app/page.js so a meeting opens from the Calendar OR an Inbox notification.
*/

import { useEffect, useState, useRef } from 'react';
import MeetingRoom from './MeetingRoom';
import { joinMeeting, endMeeting } from '@/lib/meetingsApi';
import { toast } from '@/lib/notify';

export default function MeetingHost() {
  const [active, setActive] = useState(null);   // { eid, join }
  const busyRef = useRef(false);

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
