'use client';
// ExpandableRow — `.route-card` (app.css). A row with a chevron that rotates 180°
// on `.open`, revealing a nested detail region (--bg-elev). Head = src glyph +
// title + meta; children = the revealed body. Controlled or uncontrolled.
import React, { useState } from 'react';
import Icon from '../Icon';

export default function ExpandableRow({ title, src, meta, defaultOpen = false, open: openProp, onToggle, className = '', children, ...rest }) {
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp != null ? openProp : openState;
  const toggle = () => { onToggle ? onToggle(!open) : setOpenState((v) => !v); };
  return (
    <div className={['route-card', open && 'open', className].filter(Boolean).join(' ')} {...rest}>
      <div className="route-card__head" onClick={toggle}>
        {src && <span className="route-card__src">{src}</span>}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="route-card__t">{title}</div>
          {meta && <div className="route-card__meta">{meta}</div>}
        </div>
        <span className="route-card__exp"><Icon name="chevDown" size={15} /></span>
      </div>
      {open && <div className="route-card__why">{children}</div>}
    </div>
  );
}
