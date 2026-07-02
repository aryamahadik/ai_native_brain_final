'use client';
import React from 'react';
import Icon from '../Icon';

export function EmptyState({ icon = 'inbox', title, children, className = '', ...rest }) {
  return (
    <div  {...rest}>
      <span ><Icon name={icon} size={20} /></span>
      {title && <h3>{title}</h3>}
      {children && <div>{children}</div>}
    </div>
  );
}

export function Thinking({ className = '', ...rest }) {
  return <span  {...rest}><i /><i /><i /></span>;
}

export function Spinner({ size = 16, icon = 'refresh', className = '', ...rest }) {
  return <Icon name={icon} size={size}  {...rest} />;
}

export function Skeleton({ width, height = 14, className = '', style, ...rest }) {
  return <span   {...rest} />;
}
