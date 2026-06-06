'use client';

/**
 * Inline citation handle for the ReportView — e.g. "[F12]" / "[E4]".
 *
 * The shared `.rb-cite` family (report.css, owned by the design foundation) is the
 * single source of truth for this chip's look: mono 10px/600, weak-tint by source
 * (`--fact` = accent for a grounded fact, `--telemetry` = warning for a metric ref),
 * plus hover-lift + focus ring via `--click`. This component only picks the right
 * modifiers and wires interaction — it defines NO styling of its own. It mirrors
 * InvestigationAnswer's `.case-cite` so the chat and report read as one artifact.
 *
 *   <CiteChip refId="F12" nodeId={node_id} onOpen={onOpenCitation} />
 *
 * onOpen is called with the node_id when present, else the raw ref — the parent
 * resolves it to a CitationDetailPanel payload.
 */
export default function CiteChip({ refId, nodeId, onOpen, title }) {
  const id = String(refId ?? '').trim();
  if (!id) return null;
  // Ref vocabulary: `E…` = telemetry/metric evidence, everything else = grounded fact.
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
      aria-label={clickable ? `Open citation ${id}` : undefined}
      title={title || id}
    >
      [{id}]
    </span>
  );
}
