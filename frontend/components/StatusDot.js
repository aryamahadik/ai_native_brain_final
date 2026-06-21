'use client';

import { useState, useEffect } from 'react';
import { getUserStatus, subscribePresence } from '@/lib/presence';
import './statusDot.css';

// Live status for a user id — re-renders this component (only) when presence changes anywhere.
export function usePresenceStatus(userId) {
  const [, force] = useState(0);
  useEffect(() => subscribePresence(() => force((n) => (n + 1) & 0xffff)), []);
  return getUserStatus(userId);
}

// A Discord-style presence dot overlaid on an avatar. Pass `userId` to track a user's live status, or
// `status` to render a fixed one. `ring` = the colour it punches out against (the surface behind it).
export default function StatusDot({ userId, status, size = 12, ring, className = '' }) {
  const live = usePresenceStatus(userId);
  const st = status || live;
  if (!st) return null;
  return (
    <span className={`av-dot av-dot--${st} ${className}`}
          style={{ '--dot-size': `${size}px`, ...(ring ? { '--dot-ring': ring } : {}) }}
          aria-label={`Status: ${st}`} />
  );
}
