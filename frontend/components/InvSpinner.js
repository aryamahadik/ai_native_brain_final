'use client';


export default function InvSpinner({ size = 13, className = '' }) {
  // ~1/7 of the diameter, clamped to a crisp hairline-thin arc at small sizes.
  const bw = Math.min(2.5, Math.max(1.6, Math.round((size / 7) * 10) / 10));
  return (
    <span
      
      
      aria-hidden="true"
      role="presentation"
    />
  );
}
