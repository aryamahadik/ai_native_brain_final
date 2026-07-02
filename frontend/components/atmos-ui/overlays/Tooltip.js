'use client';
// Tooltip — the catalog's "`.spark__tip` style" as a reusable hover tooltip
// (`.au-tooltip`, defined in atmos-ui.local.css: dark ink surface, sharp corners).
// Wraps a single interactive child; shows on hover/focus, portaled above the anchor.
//   <Tooltip label="Copy email"><IconButton icon="mail"/></Tooltip>
import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAtmos } from './../AtmosProvider';

export default function Tooltip({ label, children, gap = 8 }) {
  const { host } = useAtmos();
  const wrapRef = useRef(null);
  const [pos, setPos] = useState(null); // {left, top}

  const show = () => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: r.left + r.width / 2, top: r.top - gap });
  };
  const hide = () => setPos(null);

  return (
    <span
      ref={wrapRef}
      style={{ display: 'inline-flex' }}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocusCapture={show}
      onBlurCapture={hide}
    >
      {children}
      {pos && host && label && createPortal(
        <div className="au-tooltip" style={{ left: pos.left, top: pos.top, transform: 'translate(-50%, -100%)' }}>{label}</div>,
        host
      )}
    </span>
  );
}
