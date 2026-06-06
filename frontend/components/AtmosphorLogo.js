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

// Icon-only crop — clips the wordmark to just the leading "A" glyph.
export function AtmosphorMark({ size = 24, className = '' }) {
  return (
    <span
      className={`atmosphor-mark ${className}`.trim()}
      style={{ width: size, height: size, overflow: 'hidden', flexShrink: 0, display: 'inline-block' }}
    >
      <img
        src="/atmosphor-logo.png"
        alt="Atmosphor"
        style={{ height: size, width: 'auto', objectFit: 'cover', objectPosition: 'left center', maxWidth: 'none' }}
      />
    </span>
  );
}

export default AtmosphorLogo;
