'use client';
import React from 'react';

export default function MergedList({ className = '', children, ...rest }) {
  return <div  {...rest}>{children}</div>;
}
