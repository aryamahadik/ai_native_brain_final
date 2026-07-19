'use client';

/*
  MeetingHost — a single app-level host (like NotifyHost) that owns the video-call popup. Anything can open
  a meeting by calling openMeeting(eid) (lib/meetingsApi) → it joins (mints a token) and mounts MeetingRoom.
  Mounted once in app/page.js so a meeting opens from the Calendar OR an Inbox notification.
*/

import { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/atmos-ui';
import MeetingRoom from './MeetingRoom';
import MeetingPreJoin from './MeetingPreJoin';
import useCallWindow, { RESIZE_EDGES } from './useCallWindow';
import './meeting.css';
import { joinMeeting, endMeeting } from '@/lib/meetingsApi';
import { getPresence, setPresence } from '@/lib/presence';
import { toast } from '@/lib/notify';

export default function MeetingHost() {
  const [active, setActive] = useState(null);   // { eid, join, prefs } — connected room
  const [pre, setPre] = useState(null);         // { eid, join } — green room, not connected yet
  const busyRef = useRef(false);
  const overlayRef = useRef(null);               // green-room root — scopes the Escape handler below
  // The green room uses the SAME window manager as the call, so it opens at the SAME size/position the
  // room will (both read the same persisted rect) — previously the pre-join was hardcoded full-screen and
  // then visibly SHRANK into the floating window on join.
  const win = useCallWindow();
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
  // It never closes a live call — leaving a meeting must stay a deliberate click. If the window is in
  // native fullscreen the browser owns that first Escape, so we let it exit fullscreen instead.
  //
  // SCOPED TO THE OVERLAY when the window is FLOATING. In `normal` mode the overlay is
  // pointer-events:none (meeting.css) so the whole app stays live underneath — an unscoped window
  // listener meant an Escape aimed at an unrelated dropdown, modal or input silently discarded the
  // green room. That is not a cheap mistake: /join already minted the token, which flips the meeting
  // to `live` and notifies the audience, so the user has to rejoin after everyone was told it started.
  // Maximized / fullscreen IS genuinely modal (pointer-events:auto + dim), so Escape works from
  // anywhere there — including when focus has fallen back to <body> and contains() would say no.
  useEffect(() => {
    if (!pre || active) return undefined;
    const modal = win.mode === 'max' || win.isFull;
    const onKey = (e) => {
      if (e.key !== 'Escape' || document.fullscreenElement) return;
      if (!modal && !overlayRef.current?.contains(e.target)) return;
      setPre(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pre, active, win.mode, win.isFull]);

  // ── green room (portaled to <body> so it escapes the `.app{zoom}` coordinate space, like the room) ──
  if (pre && !active) {
    return createPortal(
      <div ref={overlayRef}
           className={`atmos-ui mtg-overlay${win.mode === 'max' || win.isFull ? ' mtg-overlay--max' : ''}`}
           role="dialog" aria-modal={win.mode === 'max' || win.isFull} aria-label="Join meeting">
        <div className="mtg-room" ref={win.rootRef} style={win.frameStyle}>
          <header className="mtg-hd" onPointerDown={win.startMove}>
            <span className="mtg-hd-dotgrip" aria-hidden="true"><Icon name="dots" size={14} /></span>
            <span className="mtg-hd-title">{pre.join.title || 'Meeting'}</span>
            {/* say plainly that nothing is connected yet — the green room looks enough like the call
                that people otherwise assume they are already in it */}
            <span className="mtg-hd-state">Not joined yet</span>
            <span className="grow" />
            <div className="mtg-win" onPointerDown={(e) => e.stopPropagation()}>
              <button type="button" className="mtg-winbtn" onClick={win.toggleMax}
                      title={win.mode === 'max' ? 'Restore' : 'Maximize'} aria-label="Toggle maximize">
                <span className={`mtg-gl ${win.mode === 'max' ? 'mtg-gl--restore' : 'mtg-gl--max'}`} />
              </button>
              <button type="button" className="mtg-winbtn mtg-winbtn--x" onClick={() => setPre(null)}
                      title="Cancel" aria-label="Cancel joining the meeting">
                <Icon name="x" size={14} />
              </button>
            </div>
          </header>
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
          {win.mode === 'normal' && !win.isFull && RESIZE_EDGES.map((edge) => (
            <span key={edge} className={`mtg-rz mtg-rz--${edge}`} onPointerDown={win.startResize(edge)} aria-hidden="true" />
          ))}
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
