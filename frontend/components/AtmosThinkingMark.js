'use client';


export function AtmosThinkingMark({ size = 20, className = '' }) {
  return (
    <></>
  );
}

// Slim bar above the composer — always visible while the bot is working.
export function ThinkingBar({ active, label = 'Thinking…' }) {
  if (!active) return null;
  return (
    <div  role="status" aria-live="polite">
      <AtmosThinkingMark size={16} />
      <span >{label}</span>
    </div>
  );
}

export default AtmosThinkingMark;
