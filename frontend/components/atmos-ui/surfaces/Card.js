'use client';
// Card / Tile — `.card` + `.ptile` (atmosphor.css / views.css). Base surfaces, flat
// by default (minimal shadow). Grids stay grids (TileGrid), never a vertical list.
import React from 'react';

const CARD_VARIANT = { default: '', fill: 'card--fill', frame: 'card--frame', panel: 'card--panel', danger: 'card--danger' };

export function Card({ variant = 'default', pad = false, className = '', children, ...rest }) {
  const cls = ['card', CARD_VARIANT[variant] || '', pad && 'card--pad', className].filter(Boolean).join(' ');
  return <div className={cls} {...rest}>{children}</div>;
}

export function Tile({ className = '', children, ...rest }) {
  return <div className={['ptile', className].filter(Boolean).join(' ')} {...rest}>{children}</div>;
}

export function TileGrid({ className = '', children, ...rest }) {
  return <div className={['ptile-grid', className].filter(Boolean).join(' ')} {...rest}>{children}</div>;
}

export default Card;
