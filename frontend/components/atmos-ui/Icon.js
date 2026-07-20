'use client';
// Atmosphor iconography — geometric line glyphs, 1.6px stroke, currentColor.
// Verbatim port of app 3/js/icons.js: `icon(name,size)` → <Icon name size/>.
// Paths are trusted static SVG (dangerouslySetInnerHTML is the sanctioned use
// per react-conversion-plan.md rule #2).
import React from 'react';

export const ATMOS_ICONS = {
  /* nav */
  spark: '<path d="M12 3v6M12 15v6M3 12h6M15 12h6"/><path d="M12 9a3 3 0 0 0 3 3 3 3 0 0 0-3 3 3 3 0 0 0-3-3 3 3 0 0 0 3-3z"/>',
  // AI mark — the universal 4-point "sparkle" (concave star, reads as AI, NOT a plus) with a small companion star
  ai: '<path d="M12 3c.55 5 3.45 7.9 9 9-5.55 1.1-8.45 4-9 9-.55-5-3.45-7.9-9-9 5.55-1.1 8.45-4 9-9z"/><path d="M19 3.2c.14 1.25.66 1.78 1.9 1.95-1.24.17-1.76.7-1.9 1.95-.14-1.25-.66-1.78-1.9-1.95 1.24-.17 1.76-.7 1.9-1.95z"/>',
  home: '<path d="M4 11.5 12 5l8 6.5"/><path d="M6 10v9h12v-9"/>',
  inbox: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 14h4l2 2h4l2-2h4"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  star: '<path d="M12 4.5 14.2 9l5 .6-3.6 3.4.9 4.9L12 15.6 7.5 17.9l.9-4.9L4.8 9.6l5-.6z"/>',
  rocket: '<path d="M5 15c-1 2-1 4-1 4s2 0 4-1m-3-3 3 3m-3-3c0-4 2-8 8-11 3 1 4 2 5 5-3 6-7 8-11 8m4-9a1.5 1.5 0 1 0 2 2 1.5 1.5 0 0 0-2-2z"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M4 19c0-3 2.2-5 5-5s5 2 5 5"/><path d="M16 6.2a3 3 0 0 1 0 5.6M20 19c0-2.4-1.3-4.2-3.2-4.8"/>',
  file: '<path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4"/><path d="M9 13h6M9 16h6"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 9h16M8 3v4M16 3v4"/><rect x="7" y="12" width="3" height="3" rx=".5"/>',
  layers: '<path d="m12 4 8 4-8 4-8-4 8-4z"/><path d="m4 12 8 4 8-4M4 16l8 4 8-4"/>',
  db: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3 3 7 3s7-1.3 7-3V6"/><path d="M5 12c0 1.7 3 3 7 3s7-1.3 7-3"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="17" cy="6" r="2.5"/><circle cx="17" cy="18" r="2.5"/><path d="M8.2 10.8 14.8 7.2M8.2 13.2l6.6 3.6"/>',
  chart: '<path d="M4 4v16h16"/><path d="M8 16v-4M12 16V9M16 16v-6"/>',
  team: '<circle cx="12" cy="8" r="3"/><path d="M6 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/>',
  activity: '<path d="M3 12h4l3 7 4-14 3 7h4"/>',
  plug: '<path d="M9 3v5M15 3v5"/><path d="M7 8h10v3a5 5 0 0 1-10 0z"/><path d="M12 16v5"/>',
  card: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 14h4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.4 2.4 0 0 1 4.7.7c0 1.6-2.3 2.1-2.3 3.6"/><circle cx="12" cy="17" r=".6" fill="currentColor" stroke="none"/>',
  /* ui */
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6z"/><path d="M10 19a2 2 0 0 0 4 0"/>',
  chevDown: '<path d="m6 9 6 6 6-6"/>',
  chevRight: '<path d="m9 6 6 6-6 6"/>',
  chevLeft: '<path d="m15 6-6 6 6 6"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  minus: '<path d="M5 12h14"/>',
  // reply — arrow back-left, then the thread turning down under it (the ticket comment "Reply")
  reply: '<path d="M9 17l-5-5 5-5"/><path d="M4 12h10a6 6 0 0 1 6 6v1"/>',
  // subtask — a parent block, an L-connector, and the indented child block
  subtask: '<rect x="3" y="3.5" width="7" height="7" rx="1.6"/><path d="M6.5 10.5v4.5a2.5 2.5 0 0 0 2.5 2.5H13"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  // paperclip — attachments. It was referenced in the calendar scheduler (field icon + "Attach
  // file" button) but never existed in this set, so both silently rendered the `dots` fallback.
  paperclip: '<path d="M20 11.5 12.3 19.2a4.6 4.6 0 0 1-6.5-6.5l8-8a3 3 0 0 1 4.3 4.3l-8 8a1.5 1.5 0 0 1-2.1-2.1l7.2-7.2"/>',
  // smile — the "add a reaction" affordance
  smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.4 14a4.4 4.4 0 0 0 7.2 0"/><circle cx="9.4" cy="10" r=".85" fill="currentColor" stroke="none"/><circle cx="14.6" cy="10" r=".85" fill="currentColor" stroke="none"/>',
  dot: '<circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  fit: '<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  // enter / exit fullscreen — a matched pair (corners point OUT to expand, IN to shrink). `fit` is not the
  // same affordance: its centre dot reads as "fit to view", and it has no inward twin.
  expand: '<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/>',
  // record-the-screen: the `screen` monitor frame with a record dot. Deliberately shares that frame — it
  // sits next to Share and is about the same surface — but the dot makes "recording" unmistakable.
  capture: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M9 21h6M12 17v4"/><circle cx="12" cy="10.5" r="2.7" fill="currentColor" stroke="none"/>',
  shrink: '<path d="M9 4v3a2 2 0 0 1-2 2H4M20 9h-3a2 2 0 0 1-2-2V4M15 20v-3a2 2 0 0 1 2-2h3M4 15h3a2 2 0 0 1 2 2v3"/>',
  dots: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  arrowR: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  arrowUp: '<path d="m6 14 6-6 6 6"/>',
  arrowDn: '<path d="m6 10 6 6 6-6"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  collapse: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9 4.5v15"/>',
  panelRight: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M15 4.5v15"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6" fill="currentColor" stroke="none"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  upload: '<path d="M12 16V5M8 9l4-4 4 4"/><path d="M5 19h14"/>',
  link: '<path d="M9 15 15 9"/><path d="M11 7l1-1a3.5 3.5 0 0 1 5 5l-1 1M13 17l-1 1a3.5 3.5 0 0 1-5-5l1-1"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M4 7l8 6 8-6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  edit: '<path d="M5 19h14M5 19v-3.5L15 5.5l3.5 3.5L8.5 19z"/>',
  archive: '<rect x="3.5" y="5" width="17" height="4" rx="1"/><path d="M5 9v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  trash: '<path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12"/>',
  move: '<path d="M12 4v16M4 12h16M9 7l3-3 3 3M9 17l3 3 3-3M7 9 4 12l3 3M17 9l3 3-3 3"/>',
  sparkLine: '<path d="M3 16l4-5 4 3 4-7 5 4"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-.7 4"/><path d="M20 4v5h-5"/>',
  bolt: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
  eye: '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M8.5 21h7"/>',
  screen: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M9 21h6M12 17v4M8 8h8M12 6v4M10 8h4"/>',
  captions: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h3M14 10h3M7 14h10"/>',
  hand: '<path d="M8 12V6a1.5 1.5 0 0 1 3 0v4V4.5a1.5 1.5 0 0 1 3 0V10V6a1.5 1.5 0 0 1 3 0v5V8.5a1.5 1.5 0 0 1 3 0V14c0 4-3 7-7 7h-1c-2.4 0-4.5-1.2-5.7-3.2L4 14.4a1.5 1.5 0 0 1 2.4-1.8L8 14"/>',
  /* "off" variants — the same glyph as its `on` twin plus one strike, so a muted control reads as the
     SAME device rather than a different icon. Used by the call controls + participant tiles. */
  micOff: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M8.5 21h7"/><path d="M3.6 3.2 20.4 20.8"/>',
  videoOff: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/><path d="M3.6 3.2 20.4 20.8"/>',
  speaker: '<path d="M4 9.5h3.4L12 5.6v12.8L7.4 14.5H4z"/><path d="M15.4 9.3a4 4 0 0 1 0 5.4M18.1 6.8a7.6 7.6 0 0 1 0 10.4"/>',
  callEnd: '<path d="M6.4 3.4 9 7.9l-2 1.6a12 12 0 0 0 5.5 5.5l1.6-2 4.5 2.6-1.2 3.1a2 2 0 0 1-2.2 1.2A16.6 16.6 0 0 1 2.7 6.8a2 2 0 0 1 1.2-2.2z"/><path d="M3.6 3.2 20.4 20.8"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.4 2.5 14.6 0 17M12 3.5c-2.5 2.4-2.5 14.6 0 17"/>',
  node: '<circle cx="12" cy="12" r="3"/><circle cx="5" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="m7 7 3 3M17 7l-3 3M7 17l3-3M17 17l-3-3"/>',
};

export default function Icon({ name, size = 24, className, style, ...rest }) {
  const path = ATMOS_ICONS[name] || ATMOS_ICONS.dots;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
      {...rest}
      dangerouslySetInnerHTML={{ __html: path }}
    />
  );
}
