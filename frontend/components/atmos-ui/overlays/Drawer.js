'use client';
// Drawer — `UI.drawer({title,eyebrow,body,wide})` + `.drawer` (atmosphor.css).
// Right slide-in, border-left hairline; edge-anchored so it MUST body-mount +
// self-zoom (`.app`'s zoom would push a fixed right:0 off-screen). Scrim sits
// BELOW the panel (`.scrim--drawer`). Esc + scrim close, with a 220ms slide-out (EXIT_MS / --d2).
//
// Declarative:  <Drawer open onClose title eyebrow wide>{body}</Drawer>
// Imperative :  const openDrawer = useDrawer(); openDrawer({title, body, wide, onClose})
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EXIT_MS } from '@/lib/motion';
import IconButton from '../primitives/IconButton';
import { useAtmos } from '../AtmosProvider';

function DrawerContent({ eyebrow, title, wide = false, floating = false, onClose, children, zoom = 1 }) {
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef(null);

  // The close is a CLASS, not an inline transform. `drawer-in` fills `forwards`, and a filling
  // animation outranks normal author declarations including the style attribute — so the inline
  // slide-out this replaces never rendered a frame; the drawer just sat still and then vanished.
  // `.drawer--closing` (atmosphor.css) is the higher-specificity animation that actually plays,
  // and it has a `--float` variant so the detached drawer clears its 14px gap.
  const doClose = () => {
    if (closing) return;                       // idempotent — Esc and the scrim can both fire
    setClosing(true);
    closeTimer.current = setTimeout(() => onClose && onClose(), EXIT_MS);
  };

  // The close is an ANIMATION and the scrim goes the instant it starts, so whatever sits underneath
  // is clickable again straight away. If that click opens a DIFFERENT record, the parent swaps this
  // drawer for a new one — and this instance's pending `onClose` would land a moment later and shut
  // the NEW drawer. Cancelling on unmount kills that stray close. (Callers should also `key` the
  // drawer by record id, so a new record gets a fresh instance instead of reusing this one with
  // `closing` still true, which would render it already-slid-out.)
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') doClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing]);

  return (
    <>
      {!closing && <div className="scrim scrim--drawer" onClick={doClose} />}
      <div
        className={`drawer${wide ? ' drawer--wide' : ''}${floating ? ' drawer--float' : ''}${closing ? ' drawer--closing' : ''}`}
        role="dialog"
        aria-modal="true"
        style={{ zoom }}
      >
        <div className="drawer__head">
          <div>
            {eyebrow && <div className="eyebrow" style={{ marginBottom: 5 }}>{eyebrow}</div>}
            <div style={{ fontSize: 16, fontWeight: 500, letterSpacing: '-.02em', color: 'var(--text-strong)' }}>{title}</div>
          </div>
          <IconButton icon="x" variant="ghost" onClick={doClose} aria-label="Close" />
        </div>
        <div className="drawer__body">{children}</div>
      </div>
    </>
  );
}

export default function Drawer({ open, onClose, ...rest }) {
  const { host, density } = useAtmos();
  if (!open || !host) return null;
  return createPortal(<DrawerContent onClose={onClose} zoom={density} {...rest} />, host);
}

export function useDrawer() {
  const { pushOverlay, density } = useAtmos();
  return (opts = {}) => {
    const handle = pushOverlay(({ close }) => (
      <DrawerContent
        eyebrow={opts.eyebrow}
        title={opts.title}
        wide={opts.wide}
        zoom={density}
        onClose={() => { close(); opts.onClose && opts.onClose(); }}
      >
        {opts.body}
      </DrawerContent>
    ));
    return handle;
  };
}

export { DrawerContent };
