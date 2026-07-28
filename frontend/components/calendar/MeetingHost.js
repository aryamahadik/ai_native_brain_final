'use client';

/*
  MeetingHost — a single app-level host (like NotifyHost) that owns the video-call popup. Anything can open
  a meeting by calling openMeeting(eid) (lib/meetingsApi) → it joins (mints a token) and mounts MeetingRoom.
  Mounted once in app/page.js so a meeting opens from the Calendar OR an Inbox notification.
*/

import { useEffect, useState, useRef } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/atmos-ui';
import MeetingPreJoin from './MeetingPreJoin';

/* MeetingRoom statically imports livekit-client, and this host is mounted app-wide — so the whole
   video stack (≈490KB raw / 124KB gzipped) sat in the INITIAL chunk group and had to download,
   parse and execute before hydration for every user, whether or not they ever open a meeting.
   Loading it on demand is safe here because this component already renders nothing until a
   meeting is actually active. */
const MeetingRoom = dynamic(() => import('./MeetingRoom'), { ssr: false, loading: () => null });
import './meeting.css';
import { joinMeeting, endMeeting } from '@/lib/meetingsApi';
import { getPresence, setPresence } from '@/lib/presence';
import { toast } from '@/lib/notify';

export default function MeetingHost() {
  const [active, setActive] = useState(null);   // { eid, join, prefs } — connected room
  const [pre, setPre] = useState(null);         // { eid, join } — green room, not connected yet
  const busyRef = useRef(false);
  // The green room is a CENTERED FULL-PANE MODAL, deliberately NOT the call's floating window. It used
  // to mount inside the call's persisted rect (useCallWindow), so it opened at whatever size the last
  // call was dragged to — a 460×340 window clipped the device column mid-title and could push Join
  // outside the overflow:hidden frame entirely. Checking your camera is a focused, one-shot decision;
  // it gets a proper screen. The CALL keeps the floating window (MeetingRoom owns its own useCallWindow).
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

  // Escape backs out of the GREEN ROOM only (nothing is connected yet, so there is nothing to lose).
  // It never closes a live call — leaving a meeting must stay a deliberate click. The green room is a
  // true modal now (pointer-events:auto + dim), so Escape works from anywhere — an open device-picker
  // Menu still wins first: it closes itself in the capture phase with stopPropagation (Menu.js), so
  // this bubble-phase listener never sees that keystroke. If the page is in native fullscreen the
  // browser owns the first Escape; skip it so one keypress doesn't both exit and discard.
  useEffect(() => {
    if (!pre || active) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || document.fullscreenElement) return;
      setPre(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pre, active]);

  // ── green room (portaled to <body> so it escapes the `.app{zoom}` coordinate space, like the room) ──
  if (pre && !active) {
    return createPortal(
      <div className="atmos-ui mtg-overlay mtg-overlay--pre"
           role="dialog" aria-modal="true" aria-label="Join meeting">
        <div className="mtg-pre-shell">
          {/* the one piece of chrome: a way out. The screen's own copy ("Ready to join" + title) says
              plainly that nothing is connected yet, so there is no header bar to duplicate it. */}
          <button type="button" className="mtg-pre-x" onClick={() => setPre(null)}
                  title="Cancel" aria-label="Cancel joining the meeting">
            <Icon name="x" size={15} />
          </button>
          <MeetingPreJoin
            title={pre.join.title}
            name={pre.join.name}
            avatar={pre.join.avatar}
            endsAt={pre.join.ends_at}
            initiativeName={pre.join.initiative_name}
            recording={!!pre.join.recording}
            isOrganizer={!!pre.join.is_organizer}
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
