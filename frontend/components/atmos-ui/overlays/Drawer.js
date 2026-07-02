'use client';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import IconButton from '../primitives/IconButton';
import { useAtmos } from '../AtmosProvider';

function DrawerContent({ eyebrow, title, wide = false, onClose, children, zoom = 1 }) {
  const [closing, setClosing] = useState(false);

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
      {!closing && <div  onClick={doClose} />}
      <div
        
        role="dialog"
        aria-modal="true"
        
      >
        <div >
          <div>
            {eyebrow && <div  >{eyebrow}</div>}
            <div >{title}</div>
          </div>
          <IconButton icon="x" variant="ghost" onClick={doClose} aria-label="Close" />
        </div>
        <div >{children}</div>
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
