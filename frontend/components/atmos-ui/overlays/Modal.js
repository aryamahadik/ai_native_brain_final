'use client';
// Modal — `UI.modal({eyebrow,title,body,foot})` + `.modal` (atmosphor.css).
// Centered dialog, 1.5px --frame border, radius 0, --shadow-modal, spring-in.
// Portaled to the overlay host (unzoomed <body>) and self-zoomed to density, so
// left/top:50% centers on the true viewport. Esc + scrim close.
// Every "+" / create action opens a fill-in Modal.
//
// Declarative:  <Modal open onClose eyebrow title footer={<…/>}>{body}</Modal>
// Imperative :  const openModal = useModal(); openModal({title, body, foot, onClose})
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../Icon';
import IconButton from '../primitives/IconButton';
import { useAtmos } from '../AtmosProvider';

function ModalContent({ eyebrow = 'ATMOS', title, footer, onClose, children, width, zoom = 1,
  className = '', bodyClassName = '' }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className={`modal${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" style={{ zoom, ...(width ? { width } : null) }}>
        <div className="modal__head">
          <div>
            {eyebrow && <div className="eyebrow eyebrow--accent" style={{ marginBottom: 6 }}>{eyebrow}</div>}
            <h2 style={{ fontSize: 21 }}>{title}</h2>
          </div>
          <IconButton icon="x" variant="ghost" onClick={onClose} aria-label="Close" />
        </div>
        <div className={`modal__body${bodyClassName ? ` ${bodyClassName}` : ''}`}>{children}</div>
        {footer && <div className="modal__foot">{footer}</div>}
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
        className={opts.className}
        bodyClassName={opts.bodyClassName}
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
