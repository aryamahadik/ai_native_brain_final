'use client';

import './AtmosThinkingMark.css';

// Atmosphor brand mark — a bold, flat-apex "A" with the identity's horizontal
// motion/signal lines running through the crossbar zone. The "A" is stable ink
// (with a subtle bottom fade, like the logo); the accent signal-lines stream
// while the model works. Professional and restrained — a recreation of the brand
// logo, sized small. The .atmos-a-* / .thinking-bar* class names are functional
// (the reduced-motion guards target them).
export function AtmosThinkingMark({ size = 20, className = '' }) {
  return (
    <svg
      className={`atmos-thinking-mark ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        {/* The A's ink, fading subtly toward the base (brand cue). */}
        <linearGradient id="atmosAFade" x1="24" y1="7" x2="24" y2="42" gradientUnits="userSpaceOnUse">
          <stop className="atmos-ink-stop" offset="0%" stopOpacity="1" />
          <stop className="atmos-ink-stop" offset="72%" stopOpacity="1" />
          <stop className="atmos-ink-stop" offset="100%" stopOpacity="0.62" />
        </linearGradient>
        {/* Signal-lines dissolve at the edges, so they read as flowing, not clipped. */}
        <linearGradient id="atmosLineFade" x1="0" y1="0" x2="48" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.22" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.78" stopColor="#fff" stopOpacity="1" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id="atmosLineMask">
          <rect x="0" y="0" width="48" height="48" fill="url(#atmosLineFade)" />
        </mask>
      </defs>
      {/* Bold, flat-apex A */}
      <path className="atmos-a-glyph" d="M12 40 L21 9 L27 9 L36 40" />
      {/* Horizontal signal-lines streaming through the crossbar zone */}
      <g className="atmos-a-lines" mask="url(#atmosLineMask)">
        <line className="atmos-a-line atmos-a-line--1" x1="2" y1="27" x2="46" y2="27" />
        <line className="atmos-a-line atmos-a-line--2" x1="2" y1="34.5" x2="46" y2="34.5" />
      </g>
    </svg>
  );
}

// Slim bar above the composer — always visible while the bot is working.
export function ThinkingBar({ active, label = 'Thinking…' }) {
  if (!active) return null;
  return (
    <div className="thinking-bar" role="status" aria-live="polite">
      <AtmosThinkingMark size={16} />
      <span className="thinking-bar-label">{label}</span>
    </div>
  );
}

export default AtmosThinkingMark;
