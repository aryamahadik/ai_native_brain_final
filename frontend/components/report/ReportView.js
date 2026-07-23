'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';

import SectionBlock from './SectionBlock';

import ProseBlock from './blocks/ProseBlock';
import KpiRow from './blocks/KpiRow';
import TimelineBlock from './blocks/TimelineBlock';
import CausalChain from './blocks/CausalChain';
import EvidenceTable from './blocks/EvidenceTable';
import RuledOut from './blocks/RuledOut';
import Caveats from './blocks/Caveats';
import ActionBar from './blocks/ActionBar';
import CoverageStrip from './blocks/CoverageStrip';

import Icon from '@/components/atmos-ui/Icon';

/* Charts pull in recharts + bespoke SVG — lazy-load them so the report shell
   (prose, timeline) paints first and the chart bundle is deferred.
   ssr:false keeps recharts out of the server render. */
const ChartBlock = dynamic(() => import('./blocks/ChartBlock'), {
  ssr: false,
  loading: () => (
    <div className="skel" style={{ height: 160, width: '100%' }} data-kind="chart" />
  ),
});

/* ────────────────────────────────────────────────────────────────
   The block-kind → renderer REGISTRY. Every renderer is
   `export default function X({ block, section, onOpenCitation })`.
   ChartBlock additionally dispatches on block.chart.type.
   ──────────────────────────────────────────────────────────────── */
const REGISTRY = {
  prose: ProseBlock,
  kpi_row: KpiRow,
  timeline: TimelineBlock,
  chart: ChartBlock,
  causal_chain: CausalChain,
  evidence_table: EvidenceTable,
  ruled_out: RuledOut,
  caveats: Caveats,
  actions: ActionBar,
  coverage_strip: CoverageStrip,
};

/* ~80ms stagger, capped so a 16-section report still finishes its reveal
   in well under a second. */
const STAGGER_MS = 80;
const STAGGER_CAP_MS = 900;

/* When leading with prose (chat mode), the structured report should NOT
   re-show the verdict/TL;DR as prose — InvestigationAnswer already did.
   These ids are the redundant prose restatement we suppress. */
const PROSE_RESTATEMENT_IDS = new Set(['verdict-sticky', 'verdict-headline', 'tldr']);

/* The flowing answer leads with the prose (above, from InvestigationAnswer) +
   ONLY these light, high-signal blocks shown open: the headline numbers and the
   key impact charts. Everything else (timeline, causal graph, evidence table,
   per-tool territories, ruled-out, caveats, sources, methodology) is the DETAIL —
   tucked behind ONE quiet "full breakdown" toggle so the default read is calm,
   not a wall of sections/dividers/dropdowns. (verdict/tldr only show here in the
   standalone/dev preview; in chat they're suppressed above.) */
const LEAD_IDS = new Set(['verdict-sticky', 'verdict-headline', 'tldr', 'kpis', 'impact']);

export default function ReportView({ report, result, onOpenCitation, leadWithProse = true }) {
  // The citation handles call us with (node_id | ref, ref); resolve to whatever
  // the parent's citation handler expects. The parent passes a plain function
  // that already knows how to open its detail view from a node_id/ref.
  const handleOpenCitation = useCallback(
    (nodeIdOrRef, ref) => {
      if (!onOpenCitation) return;
      onOpenCitation(nodeIdOrRef, ref);
    },
    [onOpenCitation],
  );

  // Section actions are non-functional stubs for now (no backend). Keep them
  // visually real; a no-op here is fine — renderers may wire their own toast.
  const handleAction = useCallback(() => {}, []);

  // The full detail (timeline, causal, evidence, territories, …) lives behind one
  // quiet toggle so the default read is the prose + the key visuals only.
  const [showBreakdown, setShowBreakdown] = useState(false);

  const allSections = Array.isArray(report?.sections) ? report.sections : [];

  // Split into the LEAD (prose-adjacent key visuals, always open) and the
  // BREAKDOWN (everything else, behind one toggle). Prose restatement sections
  // are filtered unless leading with the template (standalone / dev-preview).
  const { lead, breakdown } = useMemo(() => {
    const lead = [];
    const breakdown = [];
    allSections.forEach((section) => {
      if (!section) return;
      if (!leadWithProse && PROSE_RESTATEMENT_IDS.has(section.id)) return;
      (LEAD_IDS.has(section.id) ? lead : breakdown).push(section);
    });
    return { lead, breakdown };
  }, [allSections, leadWithProse]);

  if (!lead.length && !breakdown.length) {
    return <div className="muted" style={{ fontSize: 'var(--t-sm)', padding: 'var(--s-4) 0' }}>No report sections to display.</div>;
  }

  // forceOpen = render the section open with no accordion chrome (the lead always
  // shows its content; the breakdown sections keep their normal disclosure).
  const renderSection = (section, i, forceOpen = false) => {
    if (!section) return null;
    const delay = Math.min(i * STAGGER_MS, STAGGER_CAP_MS);
    return (
      <SectionBlock
        key={section.id || `${section.kind}-${i}`}
        section={section}
        registry={REGISTRY}
        onOpenCitation={handleOpenCitation}
        onAction={handleAction}
        index={i}
        forceOpen={forceOpen}
        style={{ animationDelay: `${delay}ms` }}
      />
    );
  };

  return (
    <div className="rv" data-archetype={report?.archetype || undefined}>
      {lead.map((section, i) => renderSection(section, i, true))}

      {breakdown.length > 0 && (
        <div className="rv-breakdown" style={{ marginTop: 'var(--s-5)' }}>
          <button
            type="button"
            className="rv-breakdown__toggle"
            onClick={() => setShowBreakdown((v) => !v)}
            aria-expanded={showBreakdown}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--s-2)',
              background: 'none',
              border: 0,
              padding: 0,
              cursor: 'pointer',
              fontSize: 'var(--t-xs)',
              fontWeight: 500,
              color: 'var(--ink-3)',
            }}
          >
            <Icon
              name="chevRight"
              size={13}
              style={{
                transform: showBreakdown ? 'rotate(90deg)' : 'none',
                transition: 'transform var(--dur-1, .12s) var(--ease-out, ease)',
                color: 'var(--ink-4)',
              }}
            />
            <span>
              {showBreakdown ? 'Hide the full breakdown' : 'Show the full breakdown'}
            </span>
          </button>
          {showBreakdown && (
            <div className="rv-breakdown__body" style={{ marginTop: 'var(--s-4)' }}>
              {breakdown.map((section, i) => renderSection(section, lead.length + i))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
