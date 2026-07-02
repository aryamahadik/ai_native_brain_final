'use client';
import React, { useState } from 'react';
import Icon from '../Icon';

export default function ExpandableRow({ title, src, meta, defaultOpen = false, open: openProp, onToggle, className = '', children, ...rest }) {
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp != null ? openProp : openState;
  const toggle = () => { onToggle ? onToggle(!open) : setOpenState((v) => !v); };
  return (
    <div  {...rest}>
      <div  onClick={toggle}>
        {src && <span >{src}</span>}
        <div >
          <div >{title}</div>
          {meta && <div >{meta}</div>}
        </div>
        <span ><Icon name="chevDown" size={15} /></span>
      </div>
      {open && <div >{children}</div>}
    </div>
  );
}
