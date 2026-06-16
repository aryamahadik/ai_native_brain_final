'use client';

// Full wordmark. Dark-on-transparent PNG; dark theme inverts it via a global rule.
export function AtmosphorLogo({ height = 28, className = '' }) {
  return (
    <img
      src="/atmosphor-logo-trim.png"
      alt="Atmosphor"
      className={`atmosphor-logo ${className}`.trim()}
      style={{ height, width: 'auto', display: 'block' }}
    />
  );
}

// Icon-only mark — the standalone, CENTERED "A" (its own asset). Rendered as a centered
// background so the glitch dashes to the left of the glyph can't pull it off-center the way
// a left-crop of the wordmark did. backgroundSize zooms past the asset's padding.
export function AtmosphorMark({ size = 28, className = '' }) {
  return (
    <span
      className={`atmosphor-mark atmosphor-mark--solo ${className}`.trim()}
      role="img"
      aria-label="Atmosphor"
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        display: 'inline-block',
        backgroundImage: 'url(/atmosphor-mark.png)',
        backgroundSize: '158%',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }}
    />
  );
}

export default AtmosphorLogo;
