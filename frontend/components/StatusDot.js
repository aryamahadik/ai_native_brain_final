'use client';

import { useState, useEffect, useId } from 'react';
import { getUserStatus, subscribePresence } from '@/lib/presence';
import './StatusDot.css';

// Live status for a user id — re-renders this component (only) when presence changes anywhere.
export function usePresenceStatus(userId) {
  const [, force] = useState(0);
  useEffect(() => subscribePresence(() => force((n) => (n + 1) & 0xffff)), []);
  return getUserStatus(userId);
}

// status id (rich OR coarse) → { color, shape }. shape drives the Discord glyph cut into the disc:
//   solid = online · crescent = idle/away (moon) · bar = dnd / in-call · ring = offline / invisible.
const SPEC = {
  online:    { color: '#23a55a', shape: 'solid' },
  away:      { color: '#f0b232', shape: 'crescent' },
  idle:      { color: '#f0b232', shape: 'crescent' },
  dnd:       { color: '#f23f43', shape: 'bar' },
  in_call:   { color: '#9b6ef5', shape: 'bar' },
  offline:   { color: '#80848e', shape: 'ring' },
  invisible: { color: '#80848e', shape: 'ring' },
};

// A Discord-accurate presence badge overlaid on an avatar (or inline in a menu). Pass `userId` to
// track a user's live status, or `status` for a fixed one. `ring` = the surface colour behind the
// badge — it fills the border AND the shape cut-outs (the moon bite / the dnd bar / the offline
// hole), exactly like Discord, so the glyph reads at any size. `inline` drops the corner pin.
export default function StatusDot({ userId, status, size = 12, ring, className = '', inline = false }) {
  const live = usePresenceStatus(userId);
  const st = status || live;
  const uid = useId();
  if (!st) return null;
  const spec = SPEC[st] || SPEC.online;
  const ringColor = ring || 'var(--bg)';
  const mid = `sd-${uid.replace(/:/g, '')}`;
  return (
    <svg
      className={`sd${inline ? ' sd--inline' : ''} ${className}`.trim()}
      width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={`Status: ${st}`}
      style={{ '--dot-ring': ringColor }}
    >
      <mask id={mid} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        {/* white = the visible disc; black shapes = the Discord glyph punched out */}
        <circle cx="12" cy="12" r="12" fill="#fff" />
        {spec.shape === 'crescent' && <circle cx="16.5" cy="6.6" r="8.6" fill="#000" />}
        {spec.shape === 'bar' && <rect x="4" y="9.25" width="16" height="5.5" rx="2.75" fill="#000" />}
        {spec.shape === 'ring' && <circle cx="12" cy="12" r="5.4" fill="#000" />}
      </mask>
      {/* ringColor fills every punched-out area (moon bite / bar / hole) so it reads as a cut-out */}
      <circle cx="12" cy="12" r="12" fill={ringColor} />
      <circle cx="12" cy="12" r="12" fill={spec.color} mask={`url(#${mid})`} />
    </svg>
  );
}
