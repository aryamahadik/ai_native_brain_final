'use client';

import './AtmosThinkingMark.css';

// Stylized Atmos "A" — organic strokes traced like a loading ring (not a plain letter).
// Three paths draw in sequence, loop forever while the model is working.
export function AtmosThinkingMark({ size = 22, className = '' }) {
  return (
    <svg
      className={`atmos-thinking-mark ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        className="atmos-a-stroke atmos-a-stroke--l"
        pathLength="100"
        d="M12 3.2 C11.4 3.2 9.6 10.8 6.2 20.6"
      />
      <path
        className="atmos-a-stroke atmos-a-stroke--r"
        pathLength="100"
        d="M12 3.2 C12.6 3.2 14.4 10.8 17.8 20.6"
      />
      <path
        className="atmos-a-stroke atmos-a-stroke--bar"
        pathLength="100"
        d="M8.1 14.4 C10.2 13.1 13.8 13.1 15.9 14.4"
      />
    </svg>
  );
}

// Slim bar above the composer — always visible while the bot is working.
export function ThinkingBar({ active, label = 'Thinking…' }) {
  if (!active) return null;
  return (
    <div className="thinking-bar" role="status" aria-live="polite">
      <AtmosThinkingMark size={20} />
      <span className="thinking-bar-label">{label}</span>
    </div>
  );
}

export default AtmosThinkingMark;
