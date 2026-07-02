'use client';
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../Icon';
import IconButton from '../primitives/IconButton';
import { useAtmos } from '../AtmosProvider';

function ModalContent({ eyebrow = 'ATMOS', title, footer, onClose, children, width, zoom = 1 }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div  onClick={onClose} />
      <div  role="dialog" aria-modal="true" >
        <div >
          <div>
            {eyebrow && <div  >{eyebrow}</div>}
            <h2 >{title}</h2>
          </div>
          <IconButton icon="x" variant="ghost" onClick={onClose} aria-label="Close" />
        </div>
        <div >{children}</div>
        {footer && <div >{footer}</div>}
      </div>
    </>
  );
}

// declarative
export default function Modal({ open, onClose, ...rest }) {
  const { host, density } = useAtmos();
  if (!open || !host) return null;
  return createPortal(<ModalContent onClose={onClose} zoom={density} {...rest} />, host);
}

// imperative — openModal({eyebrow,title,body,foot,onClose}) → {close}
export function useModal() {
  const { pushOverlay, density } = useAtmos();
  return (opts = {}) => {
    const handle = pushOverlay(({ close }) => (
      <ModalContent
        eyebrow={opts.eyebrow}
        title={opts.title}
        footer={opts.foot}
        width={opts.width}
        zoom={density}
        onClose={() => { close(); opts.onClose && opts.onClose(); }}
      >
        {opts.body}
      </ModalContent>
    ));
    return handle;
  };
}

export { ModalContent };
