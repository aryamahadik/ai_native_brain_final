'use client';
import React from 'react';

const CARD_VARIANT = { default: '', fill: 'card--fill', frame: 'card--frame', panel: 'card--panel', danger: 'card--danger' };

export function Card({ variant = 'default', pad = false, className = '', children, ...rest }) {
  const cls = ['card', CARD_VARIANT[variant] || '', pad && 'card--pad', className].filter(Boolean).join(' ');
  return <div  {...rest}>{children}</div>;
}

export function Tile({ className = '', children, ...rest }) {
  return <div  {...rest}>{children}</div>;
}

export function TileGrid({ className = '', children, ...rest }) {
  return <div  {...rest}>{children}</div>;
}

export default Card;
