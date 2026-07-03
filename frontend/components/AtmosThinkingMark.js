'use client';

import { Icon } from '@/components/atmos-ui';

// The small ink-filled mark used as the "live thinking" glyph next to a running trace head —
// reuses the shared spark icon so it matches `.trace__logo` everywhere else in the app.
export function AtmosThinkingMark({ size = 20, className = '' }) {
  return <Icon name="spark" size={size} className={['trace__logo', className].filter(Boolean).join(' ')} />;
}

// Slim bar above the composer — always visible while the bot is working.
export function ThinkingBar({ active, label = 'Thinking…' }) {
  if (!active) return null;
  return (
    <div className="trace__head" style={{ padding: '6px 0' }} role="status" aria-live="polite">
      <AtmosThinkingMark size={16} />
      <span className="trace__title">{label}</span>
      <span className="thinking"><i /><i /><i /></span>
    </div>
  );
}

export default AtmosThinkingMark;
