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
// Colours come from the ONE palette in StatusDot.css (`--st-*`), so this badge and the small
// `.pres--*` inline dots can never drift into two different greens again. The literal is a
// fallback for the impossible case of the stylesheet not having loaded, and must match it.
const SPEC = {
  online:    { color: 'var(--st-online, #23a55a)',   shape: 'solid' },
  away:      { color: 'var(--st-away, #f0b232)',     shape: 'crescent' },
  idle:      { color: 'var(--st-away, #f0b232)',     shape: 'crescent' },
  dnd:       { color: 'var(--st-dnd, #f23f43)',      shape: 'bar' },
  in_call:   { color: 'var(--st-in-call, #9b6ef5)',  shape: 'bar' },
  offline:   { color: 'var(--st-offline, #80848e)',  shape: 'ring' },
  invisible: { color: 'var(--st-offline, #80848e)',  shape: 'ring' },
};

/* WHERE THE AVATAR'S EDGE IS, along the bottom-right diagonal — the point the badge's CENTRE sits on
   so it straddles that edge (see StatusDot.css). `r` is the corner radius as a FRACTION of the box:
   the corner arc's centre lies at (1 - r) and its surface is another r/√2 out along the diagonal.

     r = 0.5   a true circle              → 85.36%
     r = 0.28  live chat's squircle       → 91.80%
     r = 0.26  lib/avatars' default tile  → 92.38%
     r = 0     a square                   → 100%

   This is a formula rather than four hand-tuned numbers because the shapes genuinely differ and the
   difference is visible: using the circle's anchor on a 26% tile sinks the badge back inside the
   picture, which is the exact complaint this treatment exists to fix. */
export function dotAnchor(r) {
  const k = Math.max(0, Math.min(0.5, Number(r) || 0));
  return `${(((1 - k) + k / Math.SQRT2) * 100).toFixed(2)}%`;
}

// A Discord-accurate presence badge overlaid on an avatar (or inline in a menu). Pass `userId` to
// track a user's live status, or `status` for a fixed one. `inline` drops the corner pin.
//
// THE GLYPH IS A HOLE, NOT A COLOUR — and that is the whole fix. The cut-outs (the moon bite, the
// dnd bar, the offline hole) used to be PAINTED with `ring`, a named surface colour defaulting to
// `var(--bg)`. That is the same guess StatusDot.css already rejected for the gap between badge and
// avatar, one layer in: the badge sits on a message row, a sidebar, a card, a HOVERED row, in either
// theme, and no single token is right on more than one of them. It was wrong nearly everywhere —
// `--bg` is #100f0e in dark, so on Wire's #1a1815 sidebar every crescent and every dnd bar rendered
// as a hard black ink-blot instead of a notch, which is exactly what "the status logos are messed
// up" was describing.
//
// It does not need a colour at all. `.sd-host` masks a hole out of the avatar of radius
// `--sd-dot/2 + --sd-gap`, i.e. STRICTLY LARGER than the badge — so there is no avatar anywhere
// behind the badge, only the page. Leaving the cut-outs transparent shows that real background,
// whatever it happens to be, on every surface, in both themes, tracking hover for free, with no
// colour named anywhere and nothing to keep in sync.
//
// `ring` is kept for a host that draws a badge with NO `.sd-host` mask (there is none today — all
// five host patterns pair them), where the avatar IS behind the glyph and must be covered.
export default function StatusDot({ userId, status, size = 12, ring, className = '', inline = false }) {
  const live = usePresenceStatus(userId);
  const st = status || live;
  const uid = useId();
  if (!st) return null;
  const spec = SPEC[st] || SPEC.online;
  const ringColor = ring || 'transparent';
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
      {/* Transparent by default, so every punched-out area shows the REAL surface behind the badge
          (there is no avatar there — the host masked it away). Only a ring-less host paints it. */}
      <circle cx="12" cy="12" r="12" fill={ringColor} />
      <circle cx="12" cy="12" r="12" fill={spec.color} mask={`url(#${mid})`} />
    </svg>
  );
}
