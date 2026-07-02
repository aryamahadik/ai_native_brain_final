'use client';
import React from 'react';

// Clean line icons matching the platform sprite style (24-grid, stroke=currentColor, round caps).
// Used across the live-chat UI so nothing relies on emoji glyphs (which render inconsistently).
const P = {
  hash: <path d="M9 4 7 20M17 4l-2 16M4.5 9H20M4 15h15.5" />,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  megaphone: <><path d="M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1z" /><path d="M16 9a4 4 0 0 1 0 6" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  'plus-circle': <><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></>,
  pin: <><path d="M9 3h6l-1 7 3 3v2H7v-2l3-3z" /><path d="M12 15v6" /></>,
  members: <><circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" /><path d="M16 5.5a3.5 3.5 0 0 1 0 6.8M17 14.2c2.3.6 4 2.6 4 5.8" /></>,
  reply: <><path d="M9 8 4 13l5 5" /><path d="M4 13h9a6 6 0 0 1 6 6v1" /></>,
  forward: <><path d="m15 8 5 5-5 5" /><path d="M20 13h-9a6 6 0 0 0-6 6v1" /></>,
  edit: <><path d="M14 4 20 10 9 21H3v-6z" /><path d="m13 5 6 6" /></>,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  smiley: <><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5s1.4 2 3.5 2 3.5-2 3.5-2" /><path d="M9 9.5h.01M15 9.5h.01" /></>,
  attach: <path d="M20 11.5 11.5 20a4.5 4.5 0 0 1-6.4-6.4l8.5-8.5a3 3 0 0 1 4.3 4.3l-8.5 8.5a1.5 1.5 0 0 1-2.2-2.1l7.8-7.8" />,
  send: <><path d="M5 12 20 5l-5 15-3.5-6.5z" /><path d="m11.5 13.5 8.5-8.5" /></>,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  message: <path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4z" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  more: <><circle cx="5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="19" cy="12" r="1.4" /></>,
  at: <><circle cx="12" cy="12" r="4" /><path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.6 7.2" /></>,
  bell: <><path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9" /><path d="M10.5 20a2 2 0 0 0 3 0" /></>,
  file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>,
  download: <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />,
  reactadd: <><circle cx="11" cy="11" r="8" /><path d="M7.5 12.5s1.2 1.6 3 1.6M8 8.6h.01M13 8.6h.01" /><path d="M18 4v4M16 6h4" /></>,
  compose: <><path d="M4 5a2 2 0 0 1 2-2h7v2H6v13h13v-7h2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><path d="m11 13 9-9 2.5 2.5-9 9H11z" /></>,
  hashplus: <><path d="M8 3.5 6.5 16M13.5 3.5 12 16M4 7.5h12M3.5 12.5H15" /><path d="M19 14v6M16 17h6" /></>,
  arrowr: <path d="M5 12h14M13 6l6 6-6 6" />,
  spark: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />,
  quote: <path d="M9 7c-2.5.8-4 2.7-4 5.5V17h5v-5H7.6C7.7 10.4 8.5 9.3 10 8.7zM19 7c-2.5.8-4 2.7-4 5.5V17h5v-5h-2.4c.1-1.6.9-2.7 2.4-3.3z" />,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.4" /><path d="M12 1.5v3.4M12 19.1v3.4M1.5 12h3.4M19.1 12h3.4" /></>,
  check: <path d="M20 6 9 17l-5-5" />,
};

export default function Icon({ name, size = 18, className = '', style }) {
  const body = P[name];
  if (!body) return null;
  return (
    <svg className={`lc-ic ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" style={style}>
      {body}
    </svg>
  );
}
