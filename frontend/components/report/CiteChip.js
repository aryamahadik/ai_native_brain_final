'use client';

export default function CiteChip({ refId, nodeId, onOpen, title }) {
  const id = String(refId ?? '').trim();
  if (!id) return null;
  // Ref vocabulary: `E…` = telemetry/metric evidence, everything else = grounded fact.
  const kind = id.toUpperCase().startsWith('E') ? 'telemetry' : 'fact';
  const clickable = !!onOpen;
  const open = clickable ? () => onOpen(nodeId || id, id) : undefined;
  return (
    <span
      className="mono"
      data-kind={kind}
      onClick={open}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                open();
              }
            }
          : undefined
      }
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      aria-label={clickable ? `Open citation ${id}` : undefined}
      title={title || id}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        fontSize: 'var(--t-2xs, 10px)',
        letterSpacing: '.01em',
        color: 'var(--ink-3)',
        background: 'var(--fill-2)',
        border: '1px solid var(--hairline)',
        borderRadius: 'var(--r-xs, 3px)',
        padding: '0 4px',
        lineHeight: '1.6',
        cursor: clickable ? 'pointer' : 'default',
        transition: 'color .12s ease, border-color .12s ease',
      }}
      onMouseEnter={clickable ? (e) => { e.currentTarget.style.color = 'var(--ink)'; e.currentTarget.style.borderColor = 'var(--hairline-strong)'; } : undefined}
      onMouseLeave={clickable ? (e) => { e.currentTarget.style.color = 'var(--ink-3)'; e.currentTarget.style.borderColor = 'var(--hairline)'; } : undefined}
    >
      [{id}]
    </span>
  );
}
