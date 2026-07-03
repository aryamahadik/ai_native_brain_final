'use client';

// The running-step spinner used throughout the RJR timeline (`.tspin`, app/styles/views.css) —
// a hairline accent arc, sized to the icon slot it sits in.
export default function InvSpinner({ size = 13, className = '' }) {
  // ~1/7 of the diameter, clamped to a crisp hairline-thin arc at small sizes.
  const bw = Math.min(2.5, Math.max(1.6, Math.round((size / 7) * 10) / 10));
  return (
    <span
      className={['tspin', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size, borderWidth: bw }}
      aria-hidden="true"
      role="presentation"
    />
  );
}
