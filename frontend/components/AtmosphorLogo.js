'use client';

// Full wordmark (Vernais). Dark-navy-on-transparent PNG; dark theme inverts it via a global rule.
export function AtmosphorLogo({ height = 28, className = '' }) {
  return (
    <img
      src="/vernais-logo.png"
      alt="Vernais"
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
      aria-label="Vernais"
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        display: 'inline-block',
        backgroundImage: 'url(/vernais-mark.png)',
        backgroundSize: 'contain',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }}
    />
  );
}

// Brand "avatar" chip for PLATFORM messages (admin announcements, digests, notices) — the
// Vernais · Atmosphor logo MARK only (no wordmark), sat on a light plate so the navy mark reads in
// BOTH light and dark themes. Used wherever a person avatar would otherwise be shown for a message
// that comes FROM THE PRODUCT, not a person — so an announcement never renders a random seeded face.
// Self-contained inline styles (no CSS chunk, no new asset), rounded to match the app's avatar tiles.
export function PlatformAvatar({ size = 32, className = '', style, title = 'Vernais · Atmosphor' }) {
  return (
    <span
      className={`brand-avatar ${className}`.trim()}
      role="img"
      aria-label={title}
      title={title}
      style={{
        width: size,
        height: size,
        flex: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: Math.round(size * 0.28),
        background: '#ffffff',
        boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.08)',
        overflow: 'hidden',
        ...style,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: Math.round(size * 0.64),
          height: Math.round(size * 0.64),
          backgroundImage: 'url(/vernais-mark.png)',
          backgroundSize: 'contain',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        }}
      />
    </span>
  );
}

export default AtmosphorLogo;
