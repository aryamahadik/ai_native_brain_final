'use client';
import React from 'react';
import Icon from '../Icon';
import Avatar from '../primitives/Avatar';

export function SubnavShell({ title, sub, actions, foot, className = '', children, ...rest }) {
  return (
    <div  {...rest}>
      <div >
        <div >
          {sub && <span >{sub}</span>}
          <span >{title}</span>
        </div>
        {actions}
      </div>
      <div >{children}</div>
      {foot && <div >{foot}</div>}
    </div>
  );
}

export function SubnavGroup({ children }) {
  return <div >{children}</div>;
}

export function SubItem({ label, icon, avatar, meta, badge, badgeAccent = false, active = false, className = '', ...rest }) {
  return (
    <div  {...rest}>
      {avatar ? <span ><Avatar name={avatar} size="sm" /></span>
        : icon ? <span ><Icon name={icon} size={16} /></span> : null}
      <span >
        <span >{label}</span>
        {meta && <span >{meta}</span>}
      </span>
      {badge != null && <span >{badge}</span>}
    </div>
  );
}

export default SubnavShell;
