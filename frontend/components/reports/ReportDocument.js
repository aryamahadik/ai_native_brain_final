'use client';
// ReportDocument — the premium ON-SCREEN report reader for the standalone Reports section.
// Premium cover header (JPMorgan/Morgan-Stanley style) + the report body rendered by its LAYER:
// the narrative sections (executive summary · verdict · TL;DR · problem · metric · how-it-connects ·
// hypotheses · solutions · actions — layer 1) render OPEN, while the heavy reference detail (the
// 40-event timeline, evidence table, impact charts, ruled-out, caveats, sources, appendix — layer 2/3)
// collapses into quiet accordions the reader expands. This is the section author's intended structure;
// the previous build force-opened EVERY section, which is what turned the report into a wall.
// (The downloadable PDF is a separate server render — unchanged.)

import dynamic from 'next/dynamic';

import SectionBlock from '@/components/report/SectionBlock';
import ProseBlock from '@/components/report/blocks/ProseBlock';
import KpiRow from '@/components/report/blocks/KpiRow';
import TimelineBlock from '@/components/report/blocks/TimelineBlock';
import CausalChain from '@/components/report/blocks/CausalChain';
import EvidenceTable from '@/components/report/blocks/EvidenceTable';
import RuledOut from '@/components/report/blocks/RuledOut';
import Caveats from '@/components/report/blocks/Caveats';
import ActionBar from '@/components/report/blocks/ActionBar';
import CoverageStrip from '@/components/report/blocks/CoverageStrip';
import { AtmosphorMark } from '@/components/AtmosphorLogo';

const ChartBlock = dynamic(() => import('@/components/report/blocks/ChartBlock'), {
  ssr: false,
  loading: () => <div className="skel" style={{ height: 160, width: '100%' }} data-kind="chart" />,
});

const REGISTRY = {
  prose: ProseBlock, kpi_row: KpiRow, timeline: TimelineBlock, chart: ChartBlock,
  causal_chain: CausalChain, evidence_table: EvidenceTable, ruled_out: RuledOut,
  caveats: Caveats, actions: ActionBar, coverage_strip: CoverageStrip,
};

const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '');
const fmtDate = (iso) => (iso ? String(iso).slice(0, 10) : '—');

function MetaRow({ k, v }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 20, padding: '9px 0', borderBottom: '1px solid var(--hairline, var(--border, #e7e3dc))' }}>
      <span style={{ color: 'var(--ink-3)', fontSize: 'var(--t-xs)' }}>{k}</span>
      <span className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--ink)' }}>{v}</span>
    </div>
  );
}

export default function ReportDocument({ report }) {
  const meta = report?.meta || {};
  const spec = report?.spec || {};
  const sections = Array.isArray(spec.sections) ? spec.sections : [];
  const noop = () => {};
  const date = fmtDate(meta.regenerated_at || meta.generated_at);
  const confLine = `${cap(meta.confidence) || 'Medium'}${meta.confidence_pct ? ` · ${meta.confidence_pct}%` : ''}`;

  return (
    <div className="rdoc">
      {/* premium cover header — mirrors the PDF cover */}
      <header
        style={{
          border: '1px solid var(--hairline, var(--border, #e7e3dc))', borderRadius: 10,
          padding: 'var(--s-6, 28px)', marginBottom: 'var(--s-5, 22px)',
          background: 'var(--surface-1, var(--canvas, #fff))',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 22 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AtmosphorMark size={24} />
            <span style={{ fontWeight: 700, letterSpacing: '.1em', fontSize: 13, color: 'var(--ink)' }}>ATMOSPHOR</span>
          </span>
          <span className="mono" style={{
            fontSize: 9, letterSpacing: '.14em', color: 'var(--ink-3)',
            border: '1px solid var(--hairline, var(--border, #e7e3dc))', padding: '4px 9px', borderRadius: 3,
          }}>CONFIDENTIAL · INTERNAL</span>
        </div>
        <div className="mono" style={{ fontSize: 10, letterSpacing: '.2em', color: 'var(--accent)', marginBottom: 12 }}>
          INITIATIVE INVESTIGATION REPORT
        </div>
        <h1 className="display" style={{ fontSize: 'var(--t-2xl, 30px)', lineHeight: 1.12, letterSpacing: '-.01em', margin: '0 0 16px', maxWidth: '90%' }}>
          {meta.name || 'Untitled initiative'}
        </h1>
        <div style={{ height: 3, width: 56, background: 'var(--accent)', marginBottom: 20 }} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 40px', maxWidth: 620 }}>
          <MetaRow k="Reference" v={meta.human_id || '—'} />
          <MetaRow k="Product" v={meta.product_name || '—'} />
          <MetaRow k="Assessment" v={confLine} />
          <MetaRow k="Impact" v={cap(meta.impact) || 'Medium'} />
          <MetaRow k="Grounded signals" v={meta.signals ?? 0} />
          <MetaRow k="Generated" v={date} />
        </div>
      </header>

      {/* the report body — each section renders per its own layer (narrative open, heavy detail
          collapsed). NO blanket forceOpen: that is what turned it into a wall of everything expanded. */}
      <div className="rdoc__body">
        {sections.length === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--t-sm)', padding: 'var(--s-4) 0' }}>
            This report has no content yet.
          </div>
        ) : (
          sections.map((section, i) => (
            <SectionBlock
              key={section?.id || `${section?.kind}-${i}`}
              section={section}
              registry={REGISTRY}
              onOpenCitation={undefined}
              onAction={noop}
              index={i}
            />
          ))
        )}
      </div>
    </div>
  );
}
