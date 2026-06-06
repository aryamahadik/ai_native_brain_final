'use client';

/**
 * Inline citation handle for the ReportView — e.g. "[F12]" / "[E4]".
 * Mirrors the look of InvestigationAnswer's CiteChip (fact = accent, telemetry = warning)
 * but is keyed purely off the ref string so any renderer can drop one inline.
 *
 *   <CiteChip refId="F12" nodeId={node_id} onOpen={onOpenCitation} />
 *
 * onOpen is called with the node_id when present, else the raw ref — the parent
 * resolves it to a CitationDetailPanel payload.
 */
export default function CiteChip({ refId, nodeId, onOpen, title }) {
  const id = String(refId ?? '').trim();
  if (!id) return null;
  const kind = id.toUpperCase().startsWith('E') ? 'telemetry' : 'fact';
  const clickable = !!onOpen;
  const open = clickable ? () => onOpen(nodeId || id, id) : undefined;
  return (
    <span
      className={`rb-cite rb-cite--${kind}${clickable ? ' rb-cite--click' : ''}`}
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
      title={title || id}
    >
      [{id}]
    </span>
  );
}
