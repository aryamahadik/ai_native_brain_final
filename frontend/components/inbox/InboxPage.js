'use client';

/*
  Inbox — workspace notifications, primarily meeting readiness/invites. "Meeting ready to start" and
  "<name> started the meeting" land here with a Join button that opens the in-app video call. Polls so a
  meeting that goes live appears without a refresh. OUR theme (design-system tokens, ib-* classes).
*/

import { useEffect, useState, useCallback, useRef } from 'react';
import { listInbox, markInboxRead, openMeeting } from '@/lib/meetingsApi';
import './inbox.css';

// EVERY meeting notification opens the event in the CALENDAR (its popup card) so the user takes the
// decision there — respond / propose / join — instead of a context-free Join button in the inbox.
const KIND_META = {
  meeting_ready: { label: 'Meeting ready', icon: 'cal', view: true },
  meeting_live: { label: 'Meeting live', icon: 'cam', view: true },
  meeting_invite: { label: 'Invitation', icon: 'cal', view: true },
  invite: { label: 'Invitation', icon: 'cal', view: true },
  rsvp: { label: 'Response', icon: 'cal', view: true },          // a guest responded → open the event
  proposal: { label: 'New time proposed', icon: 'cal', view: true },  // attendee proposed a time → organizer opens to accept/decline
  time_changed: { label: 'Time changed', icon: 'cal', view: true },   // a proposal was accepted → meeting moved
  proposal_declined: { label: 'Proposal update', icon: 'cal', view: true },
  ooo_declined: { label: 'Out of office', icon: 'cal', view: true },  // auto-declined while OOO → open to override
};
// jump to the Calendar section and open this event (handled by app/page.js + CalendarPage listeners)
function openInCalendar(eid) {
  if (typeof window !== 'undefined' && eid) window.dispatchEvent(new CustomEvent('atmos-open-calendar-event', { detail: { eid } }));
}
const G = {
  cal: <><rect x="3.5" y="4.5" width="17" height="16" rx="2" /><path d="M3.5 9h17M8 2.5v4M16 2.5v4" /></>,
  cam: <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m21 8-5 4 5 4V8z" /></>,
  bell: <><path d="M6 8a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" /><path d="M9.5 20a2.5 2.5 0 0 0 5 0" /></>,
};
function Ic({ k, size = 18 }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{G[k] || G.bell}</svg>;
}

function relTime(ts) {
  if (!ts) return '';
  const d = new Date(ts.includes('Z') || ts.includes('+') ? ts : `${ts}Z`);
  if (isNaN(d)) return '';
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export default function InboxPage() {
  const [items, setItems] = useState(null);   // null = loading
  const aliveRef = useRef(true);

  const load = useCallback(async () => {
    try { const d = await listInbox(); if (aliveRef.current) setItems(d.items || []); }
    catch { if (aliveRef.current) setItems([]); }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    load();
    const t = setInterval(load, 20000);
    // mark everything read shortly after opening (so the badge clears)
    const r = setTimeout(() => { markInboxRead(); }, 1200);
    return () => { aliveRef.current = false; clearInterval(t); clearTimeout(r); };
  }, [load]);

  return (
    <div className="ib-page">
      <header className="ib-head">
        <div className="ib-eyebrow">Notifications</div>
        <h1 className="ib-title">Inbox</h1>
        <p className="ib-sub">Invites, responses and time changes land here — open one to respond or join in your calendar.</p>
      </header>

      {items === null ? (
        <div className="ib-list">{[...Array(4)].map((_, i) => <div key={i} className="ib-skel" />)}</div>
      ) : items.length === 0 ? (
        <div className="ib-empty">
          <div className="ib-empty-ic"><Ic k="bell" size={22} /></div>
          <div className="ib-empty-title">You’re all caught up</div>
          <p>When you’re invited to a meeting — or its time changes — it’ll show up here. Open it to respond or join in your calendar.</p>
        </div>
      ) : (
        <div className="ib-list">
          {items.map((n) => {
            const meta = KIND_META[n.kind] || { label: 'Notification', icon: 'bell', join: false };
            return (
              <div className={`ib-item${n.read ? '' : ' unread'}`} key={n.id}>
                <span className="ib-item-ic"><Ic k={meta.icon} size={18} /></span>
                <div className="ib-item-main">
                  <div className="ib-item-top">
                    <span className="ib-item-title">{n.title}</span>
                    <span className="ib-item-time">{relTime(n.created_at)}</span>
                  </div>
                  {n.body ? <div className="ib-item-body">{n.body}</div> : null}
                </div>
                {meta.join && n.meeting_id ? (
                  <button className="ib-join" onClick={() => openMeeting(n.meeting_id)}>
                    <Ic k="cam" size={15} /> Join
                  </button>
                ) : meta.view && n.meeting_id ? (
                  <button className="ib-join" onClick={() => openInCalendar(n.meeting_id)}>
                    <Ic k="cal" size={15} /> View
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
