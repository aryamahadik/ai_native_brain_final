'use client';

import { useCallback } from 'react';
import dynamic from 'next/dynamic';

import './report.css';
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

/* Charts pull in recharts + bespoke SVG — lazy-load them so the report shell
   (verdict, prose, timeline) paints first and the chart bundle is deferred.
   ssr:false keeps recharts out of the server render. */
const ChartBlock = dynamic(() => import('./blocks/ChartBlock'), {
  ssr: false,
  loading: () => <div className="rb-stub" data-kind="chart"><span className="rb-stub-tag">chart</span></div>,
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

export default function ReportView({ report, result, onOpenCitation }) {
  // The citation handles call us with (node_id | ref, ref); resolve to whatever
  // the parent's CitationDetailPanel expects. The parent passes a plain function
  // that already knows how to open the panel from a node_id/ref.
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

  const sections = Array.isArray(report?.sections) ? report.sections : [];
  if (!sections.length) {
    return <div className="report-empty">No report sections to display.</div>;
  }

  return (
    <div className="report-view" data-archetype={report?.archetype || undefined}>
      {sections.map((section, i) => {
        if (!section) return null;
        // The first verdict-sticky section sticks to the top of the scroll area.
        const sticky = section.id === 'verdict-sticky' || section.kind === 'verdict-sticky';
        const delay = sticky ? 0 : Math.min(i * STAGGER_MS, STAGGER_CAP_MS);
        return (
          <SectionBlock
            key={section.id || `${section.kind}-${i}`}
            section={section}
            registry={REGISTRY}
            onOpenCitation={handleOpenCitation}
            onAction={handleAction}
            sticky={sticky}
            index={i}
            style={{ animationDelay: `${delay}ms` }}
          />
        );
      })}
    </div>
  );
}
