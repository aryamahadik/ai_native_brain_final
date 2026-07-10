'use client';

import { useState, useEffect } from 'react';
import './vernais-loader.css';

// One loading screen for the whole app — a minimal, premium Vernais splash on a fixed off-white
// canvas. The "vernais" wordmark stays crisp and static (exact brand PNG); ONLY the concentric
// "circle" mark animates — its arc lines rotate smoothly around the mark's centre, like a clean
// loading spinner. Shared by every full-screen loader: boot / sign-in / entering, switching,
// creating, joining, removing a workspace, and signing out.

const LABELS = {
  boot: 'Loading',
  signin: 'Signing in',
  switch: 'Entering workspace',
  create: 'Creating workspace',
  join: 'Joining workspace',
  deleting: 'Removing workspace',
  signout: 'Signing out',
};

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener(onChange);
    return () => (mq.removeEventListener ? mq.removeEventListener('change', onChange) : mq.removeListener(onChange));
  }, []);
  return reduced;
}

export default function VernaisLoader({ kind = 'boot', label, phase = 'in', showLabel = true }) {
  const reduced = usePrefersReducedMotion();
  const text = label || LABELS[kind] || LABELS.boot;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={text}
      className={`vload${reduced ? ' vload--still' : ''}`}
      style={{ opacity: phase === 'out' ? 0 : 1 }}
    >
      <div className="vload__center">
        {/* traditional loader: concentric arc lines counter-rotate about ONE fixed centre;
            the "vernais" text is the untouched brand wordmark, cropped + static */}
        <div className="vload__lockup" aria-hidden="true">
          <span className="vload__mark">
            <svg className="vload__rings" viewBox="0 0 100 100">
              <circle className="vload__ring vload__ring--1" cx="50" cy="50" r="12" pathLength="100" />
              <circle className="vload__ring vload__ring--2" cx="50" cy="50" r="23" pathLength="100" />
              <circle className="vload__ring vload__ring--3" cx="50" cy="50" r="34" pathLength="100" />
              <circle className="vload__ring vload__ring--4" cx="50" cy="50" r="45" pathLength="100" />
            </svg>
          </span>
          <span className="vload__word" />
        </div>
        {showLabel && <div className="vload__label">{text}</div>}
      </div>
    </div>
  );
}
