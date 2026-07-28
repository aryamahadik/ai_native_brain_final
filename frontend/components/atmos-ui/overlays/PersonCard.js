'use client';
// PersonCard — `UI.personCard(anchor, member)` + `.pcard` (atmosphor.css). Sharp-
// corner profile popover (avatar, presence, email, role, tz, Message/Copy-email).
// Clicking ANY person opens this in place — NEVER navigates. Wire it globally with
// <PersonClickHandler resolveMember={fn}/> (one delegated capture listener over
// [data-person]/[data-pname]); or open it manually via usePersonCard().
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import Icon from '../Icon';
import Avatar from '../primitives/Avatar';
import Presence from '../primitives/Presence';
import Button from '../primitives/Button';
import IconButton from '../primitives/IconButton';
import { useAtmos } from '../AtmosProvider';
import { positionAnchored } from '../overlayPosition';

const PRES_LABEL = { online: 'Active now', away: 'Away', dnd: 'Do not disturb', offline: 'Offline' };
export function presFor(id) {
  const k = ['online', 'online', 'away', 'dnd', 'online', 'offline'];
  let s = 0; for (let i = 0; i < (id || '').length; i++) s += id.charCodeAt(i);
  return k[s % k.length];
}
export function personEmail(m) { return m.email || (m.name || 'user').toLowerCase().split(/\s+/).join('.') + '@acme.co'; }

function PersonCardPopover({ anchor, anchorRect, member, close, zoom = 1, toast }) {
  const ref = useRef(null);
  const m = member;
  const p = m.pres || presFor(m.id || m.name);
  const email = personEmail(m);
  const rows = [
    ['mail', email],
    ['team', (m.role || 'Member') + (m.perm ? ' · ' + m.perm : '')],
    ['clock', PRES_LABEL[p] + (m.last && m.last !== 'now' ? ' · seen ' + m.last + ' ago' : '')],
  ];
  if (m.tz) rows.push(['globe', m.tz]);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let frame = null;
    const position = () => {
      const rect = anchor?.getBoundingClientRect?.() || anchorRect;
      if (!rect) return;
      const { left, top } = positionAnchored(rect, node, { z: zoom, gap: 6 });
      node.style.left = left + 'px'; node.style.top = top + 'px';
    };
    position();
    const schedule = () => { if (frame) cancelAnimationFrame(frame); frame = requestAnimationFrame(position); };
    window.addEventListener('resize', schedule); window.addEventListener('scroll', schedule, true);
    window.visualViewport?.addEventListener('resize', schedule); window.visualViewport?.addEventListener('scroll', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule); window.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule); window.visualViewport?.removeEventListener('scroll', schedule);
    };
  }, [anchor, anchorRect, zoom]);

  return (
    <>
      <div className="pcard-scrim" style={{ position: 'fixed', inset: 0, zIndex: 299 }} onClick={close} />
      <div ref={ref} className="pcard" style={{ zoom, zIndex: 300 }}>
        <div className="pcard__top">
          <Avatar name={m.name} size="lg" />
          <div className="pcard__id">
            <div className="pcard__name">{m.name}</div>
            {m.title && <div className="pcard__title">{m.title}</div>}
            <div className="pcard__pres"><Presence status={p} />{PRES_LABEL[p]}</div>
          </div>
        </div>
        <div className="pcard__rows">
          {rows.map((r, i) => (
            <div key={i} className="pcard__row"><Icon name={r[0]} size={13} /><span>{r[1]}</span></div>
          ))}
        </div>
        <div className="pcard__foot">
          <Button size="sm" variant="accent" icon="reply" className="grow" onClick={() => { close && close(); toast && toast('Message ' + (m.name || '').split(' ')[0], { kind: 'accent' }); }}>Message</Button>
          <IconButton size="sm" variant="ghost" icon="mail" title="Copy email" onClick={() => { try { navigator.clipboard.writeText(email); } catch {} close && close(); toast && toast('Email copied', { kind: 'success' }); }} />
        </div>
      </div>
    </>
  );
}

let _openPersonHandle = null;
export function usePersonCard() {
  const { pushOverlay, density, toast } = useAtmos();
  return (anchor, member) => {
    if (!member) return null;
    if (_openPersonHandle) { _openPersonHandle.close(); _openPersonHandle = null; }
    const el = anchor && anchor.getBoundingClientRect ? anchor : anchor?.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const handle = pushOverlay(({ close }) => (
      <PersonCardPopover anchor={el} anchorRect={rect} member={member} close={close} zoom={density} toast={toast} />
    ));
    _openPersonHandle = handle;
    return handle;
  };
}

// GLOBAL person-click — one delegated capture listener. Resolve a member from a
// clicked [data-person] (id) / [data-pname] (name) and open the card in place.
// `resolveMember({id, name})` returns a member object or null.
export function PersonClickHandler({ resolveMember }) {
  const openPerson = usePersonCard();
  useEffect(() => {
    if (!resolveMember) return;
    const onClick = (e) => {
      if (e.target.closest('.menu, .pcard, .pcard-scrim, [data-acct], [data-ws]')) return;
      const node = e.target.closest('[data-person], [data-pname]');
      if (!node) return;
      const member = resolveMember({
        id: node.getAttribute('data-person') || undefined,
        name: node.getAttribute('data-pname') || undefined,
      });
      if (!member) return;
      e.preventDefault(); e.stopPropagation();
      openPerson(node, member);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [resolveMember, openPerson]);
  return null;
}

export { PersonCardPopover };
