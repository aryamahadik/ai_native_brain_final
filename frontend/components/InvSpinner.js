'use client';

import './InvSpinner.css';

/**
 * Apple-grade inline loading ring: a calm hairline track with one accent arc
 * sweeping around. Decorative (aria-hidden) — the adjacent label carries meaning.
 * Stroke is size-relative so the arc stays optically thin at 12–14px and scales
 * cleanly up. Border-width is applied inline so the .css base never fights it.
 */
export default function InvSpinner({ size = 13, className = '' }) {
  // ~1/7 of the diameter, clamped to a crisp hairline-thin arc at small sizes.
  const bw = Math.min(2.5, Math.max(1.6, Math.round((size / 7) * 10) / 10));
  return (
    <span
      className={`inv-spinner-ring ${className}`.trim()}
      style={{ width: size, height: size, borderWidth: bw }}
      aria-hidden="true"
      role="presentation"
    />
  );
}
