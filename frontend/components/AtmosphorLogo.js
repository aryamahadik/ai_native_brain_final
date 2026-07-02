'use client';

// Full wordmark. Dark-on-transparent PNG; dark theme inverts it via a global rule.
export function AtmosphorLogo({ height = 28, className = '' }) {
  return (
    <></>
  );
}

// Icon-only mark — the standalone, CENTERED "A" (its own asset). Rendered as a centered
// background so the glitch dashes to the left of the glyph can't pull it off-center the way
// a left-crop of the wordmark did. backgroundSize zooms past the asset's padding.
export function AtmosphorMark({ size = 28, className = '' }) {
  return (
    <span
      
      role="img"
      aria-label="Atmosphor"
      
    />
  );
}

export default AtmosphorLogo;
