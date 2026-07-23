'use client';
// Drawer — `UI.drawer({title,eyebrow,body,wide})` + `.drawer` (atmosphor.css).
// Right slide-in, border-left hairline; edge-anchored so it MUST body-mount +
// self-zoom (`.app`'s zoom would push a fixed right:0 off-screen). Scrim sits
// BELOW the panel (`.scrim--drawer`). Esc + scrim close, with a 260ms slide-out.
//
// Declarative:  <Drawer open onClose title eyebrow wide>{body}</Drawer>
// Imperative :  const openDrawer = useDrawer(); openDrawer({title, body, wide, onClose})
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import IconButton from '../primitives/IconButton';
import { useAtmos } from '../AtmosProvider';

function DrawerContent({ eyebrow, title, wide = false, floating = false, onClose, children, zoom = 1 }) {
  const [closing, setClosing] = useState(false);
  // The floating variant sits 14px off the edge, so a bare 100% slide-out would leave
  // that gap's worth of panel peeking in — include the gap in the close transform.
  const outX = floating ? 'translateX(calc(100% + 20px))' : 'translateX(100%)';

  const doClose = () => {
    if (closing) return;
    setClosing(true);
    setTimeout(() => onClose && onClose(), 260);
  };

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
        className={`drawer${wide ? ' drawer--wide' : ''}${floating ? ' drawer--float' : ''}`}
        role="dialog"
        aria-modal="true"
        style={{ zoom, ...(closing ? { transition: 'transform .26s var(--ease)', transform: outX } : null) }}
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
