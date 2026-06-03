'use client';

import './InvSpinner.css';

/** Classic CSS ring — grey track stays fixed visually; accent border-top sweeps around. */
export default function InvSpinner({ size = 13, className = '' }) {
  const bw = Math.max(1.5, Math.round(size / 6.5 * 10) / 10);
  return (
    <span
      className={`inv-spinner-ring ${className}`.trim()}
      style={{ width: size, height: size, borderWidth: bw }}
      aria-hidden="true"
      role="presentation"
    />
  );
}
