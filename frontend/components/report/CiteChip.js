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
    >
      [{id}]
    </span>
  );
}
