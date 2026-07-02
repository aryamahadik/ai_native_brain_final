'use client';
import React from 'react';
import Icon from '../Icon';

export default function Breadcrumb({ items = [], className = '', ...rest }) {
  return (
    <nav  {...rest}>
      {items.map((it, i) => {
        const last = i === items.length - 1;
        return (
          <React.Fragment key={i}>
            {i > 0 && <Icon name="chevRight" size={14}  />}
            {last || !(it.href || it.onClick)
              ? <span>{it.label}</span>
              : <a  href={it.href} onClick={it.onClick}>{it.label}</a>}
          </React.Fragment>
        );
      })}
    </nav>
  );
}
