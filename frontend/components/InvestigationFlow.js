'use client';

/* ───────────────────────────────────────────────────────────────
   InvestigationFlow — ONE premium woven answer (Woven Flow v2).

   The RJR prose is the SPINE and is visually dominant; each report
   section that earns a visual drops in INLINE at its natural place,
   introduced by a short grounded AI lead-in:

       prose beat → lead-in → small visual → prose beat → lead-in → …

   The plan (which sections, where, which single block each) is built
   by lib/flowPlan.buildFlowPlan; the lead-in text by
   lib/flowNarration.narrateSection. This component is the INTEGRATOR:
   it paints the plan top-to-bottom, owns the flow column rhythm (ONE
   shared left edge), the tight prose↔visual spacing, the lead-in
   styling, the small/supporting visual treatment, and the streaming
   reveal (a visual fades in once the prose has typed past its anchor).

   There is NO global "full breakdown" toggle — everything is woven.

   Owns ONLY its own flow CSS (styled-jsx below). The prose adopts
   InvestigationAnswer's `.case-*` rhythm (imported); each visual is a
   single REAL report block via SectionBlock(forceOpen, bare) so it
   carries no card / accordion / duplicate header chrome. Apple tokens
   only; whitespace + rhythm, never per-block boxes.

   ROBUST BY DESIGN: a real LLM answer's structure varies, so every
   field is guarded — no prose → weave sections only; no sections →
   prose only; a visual with no block → render just its lead-in; both
   empty → skipped. It never crashes and never leaves a floating void.
   ─────────────────────────────────────────────────────────────── */

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';

import { tokenizeProse, splitParagraphs } from '@/lib/parseCaseFile';
import { buildFlowPlan } from '@/lib/flowPlan';
import { narrateSection } from '@/lib/flowNarration';
import SectionBlock from './report/SectionBlock';
import './InvestigationAnswer.css';
import './report/report.css';

/* ── The block-kind → renderer REGISTRY (mirrors ReportView's). Charts
   pull in recharts, so lazy-load them — the prose paints first. ── */
import ProseBlock from './report/blocks/ProseBlock';
import KpiRow from './report/blocks/KpiRow';
import TimelineBlock from './report/blocks/TimelineBlock';
import CausalChain from './report/blocks/CausalChain';
import EvidenceTable from './report/blocks/EvidenceTable';
import RuledOut from './report/blocks/RuledOut';
import Caveats from './report/blocks/Caveats';
import ActionBar from './report/blocks/ActionBar';
import CoverageStrip from './report/blocks/CoverageStrip';

const ChartBlock = dynamic(() => import('./report/blocks/ChartBlock'), {
  ssr: false,
  loading: () => (
    <div className="rb-stub" data-kind="chart"><span className="rb-stub-tag">chart</span></div>
  ),
});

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

/* Reveal stagger for the woven flow when NOT streaming (history /
   reduced-motion) — calm, capped, mirrors the report shell's convention. */
const STAGGER_MS = 70;
const STAGGER_CAP_MS = 420;

/* ── One woven prose cite chip (visually identical to InvestigationAnswer's
   `.case-cite` + the report's `.rb-cite`). It opens the citation panel via the
   SAME (nodeId, ref) convention the report blocks use — so ONE handler from
   Message.js (onOpenReportCitation) resolves prose AND report chips alike. ── */
function CiteChip({ id, citations, onOpenCitation }) {
  const meta = citations?.[id];
  const clickable = !!(meta?.node_id && onOpenCitation);
  const kind = id.startsWith('E') ? 'telemetry' : 'fact';
  const open = clickable ? () => onOpenCitation(meta.node_id, id) : undefined;
  return (
    <span
      className={`case-cite case-cite--${kind}${clickable ? ' case-cite--click' : ''}`}
      onClick={open}
      onKeyDown={clickable ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      } : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      title={meta?.claim || id}
    >
      {id}
    </span>
  );
}

function RichParagraph({ text, citations, onOpenCitation }) {
  const tokens = tokenizeProse(text);
  return (
    <p className="case-p">
      {tokens.map((tok, i) => {
        if (tok.kind === 'text') return <span key={i}>{tok.value}</span>;
        if (tok.kind === 'bold') return <strong key={i}>{tok.value}</strong>;
        if (tok.kind === 'when') return <time key={i} className="case-when">{tok.value}</time>;
        if (tok.kind === 'cite') {
          return <CiteChip key={i} id={tok.id} citations={citations} onOpenCitation={onOpenCitation} />;
        }
        return null;
      })}
    </p>
  );
}

/* One prose beat — the lead, a `## What happened`/`## Measured impact`
   section, or the `## Verdict`. Same `.case-*` voice as the standalone
   answer; structural inter-beat space is owned by the flow (.iflow-prose). */
function ProseBeat({ item, visibleText, citations, onOpenCitation }) {
  const paras = splitParagraphs(visibleText);
  if (!paras.length) return null;
  const body = paras.map((para, i) => (
    <RichParagraph key={i} text={para} citations={citations} onOpenCitation={onOpenCitation} />
  ));

  if (item.key === 'lead' || !item.title) {
    return <div className="case-lead">{body}</div>;
  }
  if (item.key === 'verdict') {
    return (
      <section className="case-section case-verdict">
        <h2 className="case-heading">{item.title}</h2>
        <div className="case-verdict-body">{body}</div>
      </section>
    );
  }
  return (
    <section className="case-section">
      <h2 className="case-heading">{item.title}</h2>
      <div className="case-section-body">{body}</div>
    </section>
  );
}

/* ── One woven visual: a quiet grounded lead-in line + the single picked
   block rendered small/supporting. The block is wrapped in a synthetic,
   head-less section carrying ONLY that block with its title/reason stripped
   (the lead-in introduces it), so SectionBlock(forceOpen, bare) paints just
   the chart/graphic — no card, no accordion, no duplicate header, and the
   chart renders in its compact `bare` mode (RECON trap #7).

   The figure is width-constrained so the visual reads SMALLER than the
   body text. If there's no block, the lead-in stands alone; if neither,
   nothing renders (the caller already skips, this is belt-and-suspenders). ── */
function WovenVisual({
  item, narration, registry, onOpenCitation, reduceMotion, revealed, staggerIndex,
}) {
  const block = item?.block || null;
  const lead = narration ? String(narration).trim() : '';
  if (!block && !lead) return null;

  // Build the lone-block section: strip the block's own title/reason so the
  // chart/graphic renders bare (the lead-in is the title now). Carry the source
  // section's provenance/confidence forward in case a block reads them.
  const section = block
    ? {
      id: `flow-${item.sectionId || block.id || block.kind}`,
      kind: block.kind,
      title: undefined,
      reason: undefined,
      confidence: item.section?.confidence,
      provenance: item.section?.provenance,
      layer: 1,
      blocks: [{ ...block, title: undefined, reason: undefined }],
    }
    : null;

  const motionClass = reduceMotion
    ? ' iflow-visual--still'
    : (revealed ? ' iflow-visual--in' : ' iflow-visual--pending');
  const delay = reduceMotion ? 0 : Math.min(staggerIndex * STAGGER_MS, STAGGER_CAP_MS);

  return (
    <div
      className={`iflow-visual${motionClass}`}
      style={!reduceMotion && revealed ? { animationDelay: `${delay}ms` } : undefined}
    >
      {lead ? <p className="iflow-leadin">{lead}</p> : null}
      {section ? (
        <div className="iflow-figure" data-fig={block.kind}>
          <SectionBlock
            section={section}
            registry={registry}
            onOpenCitation={onOpenCitation}
            onAction={() => {}}
            index={0}
            forceOpen
            bare
          />
        </div>
      ) : null}
    </div>
  );
}

/* Confidence vocabulary — the same words the report shell + ProseBlock pill use,
   so the top-of-flow chip reads as one family with the in-block pills. */
const CONF_LABEL = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  unverifiable: 'Unverifiable',
};

/* The appendix (methodology / open questions) is supporting L3 detail — never a
   woven inline visual. It closes the flow as ONE quiet collapsed disclosure
   (progressive disclosure): a single line until the reader opens it, so the real
   data is present without crowding the answer. Reuses the report shell's
   appendix-toggle styling so it reads native + on-theme. */
function AppendixTail({ section, onOpenCitation }) {
  const [open, setOpen] = useState(false);
  const blocks = Array.isArray(section?.blocks)
    ? section.blocks.filter((b) => b && (
      (typeof b.text === 'string' && b.text.trim())
      || (Array.isArray(b.items) && b.items.length)
      || (Array.isArray(b.bullets) && b.bullets.length)
    ))
    : [];
  if (!blocks.length) return null;
  return (
    <div className="report-appendix iflow-appendix">
      <button
        type="button"
        className="report-appendix-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <svg className="report-appendix-chevron" aria-hidden="true"><use href="#i-chev-right" /></svg>
        <span>{open ? 'Hide methodology & open questions' : 'Methodology & open questions'}</span>
      </button>
      {open ? (
        <div className="report-appendix-body">
          {blocks.map((b, i) => (
            <ProseBlock key={b.id || `appx-${i}`} block={b} section={section} onOpenCitation={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function InvestigationFlow({
  result,
  report,
  content,
  shown,
  typing = false,
  citations,
  onOpenCitation,
}) {
  // Prefer the live typed prefix; fall back to the full prose (history / when the
  // parent doesn't stream a partial).
  const fullProse = (content ?? result?.answer ?? '') || '';
  // The plan parses the TRIMMED prose, so all beat offsets are into the trimmed
  // string. The streamed `shown` is a prefix of the UNTRIMMED content, so align
  // the two by the leading-whitespace length — otherwise a leading newline would
  // shift every offset. `trimmedProse` is the one base every offset + slice uses.
  const trimmedProse = fullProse.trim();
  const leadTrim = fullProse.length - fullProse.replace(/^\s+/, '').length;
  const rawTypedLen = typing ? (shown ?? fullProse).length : fullProse.length;
  // how far the typewriter has progressed, in TRIMMED-string coordinates.
  const typedLen = Math.max(0, Math.min(trimmedProse.length, rawTypedLen - leadTrim));

  const reduceMotion = useMemo(
    () => typeof window !== 'undefined'
      && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  const sections = useMemo(
    () => (Array.isArray(report?.sections) ? report.sections.filter(Boolean) : []),
    [report],
  );

  // The verdict's confidence, surfaced ONCE at the very top as a quiet pill (the
  // plan's §0/§1 — the answer's confidence visible up front, not only in caveats).
  // Pulled from whichever section carries it (verdict/kpis/causal) or the result.
  const topConfidence = useMemo(() => {
    const s = sections.find((x) => x?.confidence?.level);
    if (s?.confidence) return s.confidence;
    return result?.confidence ? { level: String(result.confidence) } : null;
  }, [sections, result]);

  // The appendix section (methodology / sub-questions) — rendered as the compact
  // collapsed tail below, NOT woven inline (flowPlan drops it from the weave).
  const appendixSection = useMemo(
    () => sections.find((s) => s?.id === 'appendix'),
    [sections],
  );

  // Build the woven plan from the FULL (stable) prose + the report sections.
  // Each visual item gets its grounded lead-in resolved here (flowPlan leaves
  // narration null by contract) and is dropped if it would be entirely empty
  // (no block AND no lead-in) — never an empty cluster, never a floating void.
  const items = useMemo(() => {
    let plan;
    try {
      plan = buildFlowPlan({ prose: trimmedProse, sections, result });
    } catch (_e) {
      plan = { items: [] };
    }
    const raw = Array.isArray(plan?.items) ? plan.items : [];
    const out = [];
    for (const it of raw) {
      if (it?.type === 'prose') { out.push(it); continue; }
      if (it?.type !== 'visual') continue;
      // Resolve the lead-in: use the plan's narration if it provided one, else
      // ask flowNarration. Either may be null.
      let narration = it.narration;
      if (narration == null) {
        try { narration = narrateSection(it.section, result); } catch (_e) { narration = null; }
      }
      // The TL;DR strip gets a quiet "In short" lead-in label — the bullets ARE
      // the summary; the label just orients the reader (no grounded sentence).
      if (it.sectionId === 'tldr' && (narration == null || !String(narration).trim())) {
        narration = 'In short';
      }
      const hasBlock = !!it.block;
      const hasLead = !!(narration && String(narration).trim());
      if (!hasBlock && !hasLead) continue; // nothing to show → drop the cluster.
      out.push({ ...it, narration });
    }
    return out;
  }, [trimmedProse, sections, result]);

  if (!trimmedProse && !items.length) {
    // Styled inline (tokens) because this early return is outside the styled-jsx
    // tree below — never the common path, but it must still read on-brand.
    return (
      <div style={{ color: 'var(--ink-3)', fontSize: 'var(--t-sm)', padding: 'var(--s-4) 0' }}>
        No answer to display.
      </div>
    );
  }

  // A visual reveals once the prose has typed past its anchor beat (streaming);
  // in history / reduced-motion everything is revealed from first paint.
  const isRevealed = (revealAfter) => !typing || typedLen >= (revealAfter ?? 0);

  // Stagger index for the calm history reveal (only counts visuals).
  let visualOrder = 0;

  return (
    <div className={`iflow${typing ? ' iflow--streaming' : ''}`}>
      {/* The answer opens with a quiet confidence chip (the verdict's confidence,
          surfaced up front) — a single compact pill, never a heavy sticky bar. */}
      {topConfidence?.level ? (
        <div className="iflow-meta">
          <span
            className={`report-conf-pill report-conf-pill--${topConfidence.level}`}
            title={topConfidence.why || CONF_LABEL[topConfidence.level] || topConfidence.level}
          >
            {CONF_LABEL[topConfidence.level] || topConfidence.level}
            {typeof topConfidence.score === 'number'
              ? <span className="rb-tnum"> {Math.round(topConfidence.score * 100)}%</span>
              : null}
          </span>
        </div>
      ) : null}
      {items.map((item, i) => {
        if (item.type === 'prose') {
          // While streaming, reveal this beat's BODY up to the typed point
          // (trimmed-string coords). Once complete, render the clean stored text.
          const bodyStart = trimmedProse.indexOf(item.text, item.start);
          const sliceFrom = bodyStart >= 0 ? bodyStart : item.start;
          const visibleText = typing
            ? trimmedProse.slice(sliceFrom, Math.min(item.end, typedLen)).trim()
            : item.text;
          return (
            <div className="iflow-prose" key={`prose-${item.key}-${i}`}>
              <ProseBeat
                item={item}
                visibleText={visibleText}
                citations={citations}
                onOpenCitation={onOpenCitation}
              />
            </div>
          );
        }

        // visual
        const revealed = isRevealed(item.revealAfter);
        if (!revealed) return null; // not yet — keep the flow tight, no placeholder.
        const idx = visualOrder;
        visualOrder += 1;
        return (
          <WovenVisual
            key={`visual-${item.sectionId || i}-${i}`}
            item={item}
            narration={item.narration}
            registry={REGISTRY}
            onOpenCitation={onOpenCitation}
            reduceMotion={reduceMotion}
            revealed={revealed}
            staggerIndex={idx}
          />
        );
      })}

      {/* Streaming caret while the prose is still typing. */}
      {typing && typedLen < trimmedProse.length && <span className="streaming-cursor" />}

      {/* The methodology / open-questions appendix closes the flow as ONE quiet
          collapsed disclosure — only once the prose has fully typed (history or
          stream-complete), never mid-type. */}
      {(!typing || typedLen >= trimmedProse.length) && appendixSection ? (
        <AppendixTail section={appendixSection} onOpenCitation={onOpenCitation} />
      ) : null}

      <style jsx>{`
        /* ── The flow column: ONE measure / left edge shared by the prose AND
           every woven visual, so nothing reads offset. Tokens define a single
           prose↔visual rhythm so the page breathes the same everywhere. ── */
        .iflow {
          display: flex;
          flex-direction: column;
          color: var(--ink);
          /* the single rhythm knobs — every gap below derives from these so the
             whole flow stays on ONE deliberate beat (tight, certain). */
          --iflow-beat: var(--s-5);        /* prose ↔ visual / beat ↔ beat */
          --iflow-leadin-gap: var(--s-2);  /* lead-in ↔ its figure (tight pair) */
        }

        /* the quiet confidence chip that opens the answer — compact, one beat
           above the lead, never a heavy bar (the plan's §0/§1, lightweight). */
        .iflow-meta {
          display: flex;
          align-items: center;
          gap: var(--s-2);
          margin: 0 0 var(--s-4);
        }
        /* the collapsed appendix tail closes the flow with one deliberate beat. */
        .iflow :global(.iflow-appendix) {
          margin-top: var(--s-5);
        }

        /* Each prose beat. The lead hugs the top; every following beat AND every
           visual is separated by exactly one beat (margin-top) — gaps over
           margins, no doubled space, no floating void. */
        .iflow-prose {
          display: block;
        }
        .iflow-prose + .iflow-prose,
        .iflow-prose + :global(.iflow-visual),
        :global(.iflow-visual) + .iflow-prose,
        :global(.iflow-visual) + :global(.iflow-visual) {
          margin-top: var(--iflow-beat);
        }
        /* the very first child hugs the top — no leading void. */
        .iflow > .iflow-prose:first-child,
        .iflow > :global(.iflow-visual):first-child {
          margin-top: 0;
        }

        /* ── A woven visual: a quiet lead-in line tightly bound to its small
           figure. The lead-in is SUBORDINATE to the spine — smaller than the
           lede, ink-3, tight — so the prose stays dominant. ── */
        .iflow :global(.iflow-leadin) {
          margin: 0 0 var(--iflow-leadin-gap);
          font-size: var(--t-sm);
          line-height: 1.5;
          color: var(--ink-3);
          letter-spacing: -0.004em;
          max-width: 64ch;
          font-variant-numeric: tabular-nums;
          /* a long entity/id in the lead-in never blows out the narrow measure. */
          overflow-wrap: anywhere;
        }

        /* Every woven figure shares the PROSE measure (70ch — the .case-* body
           width) so the text and the visuals line up on ONE right edge: no
           chart/table/section stops short of the text, no dead gap to the right.
           A figure is "small" by its short HEIGHT (F3's compact canvases), NOT by
           a narrow width — a full-measure, low chart reads as a calm supporting
           strip AND aligns with the spine. It keeps the flow's ONE left edge (no
           centering/inset); the block's internal rb-* rhythm is untouched (we only
           neutralize the chart's standalone outer margin so the flow beat owns the
           spacing). */
        /* Figures + prose FILL the flow column (the chat sizes this column to the
           composer's text width), so the woven answer aligns with the chat text area on
           BOTH edges — no right gap, nothing stranded or clipped on the left. Height
           stays small (F3 canvases), so a full-width chart still reads as a calm
           supporting strip, never an overwhelming square. */
        .iflow :global(.iflow-figure) {
          max-width: none;
        }
        /* every prose beat shares the same fill so text + visuals span ONE measure
           (the chat text column) — overriding the standalone .case-* 70ch reading cap
           only inside the woven flow, where the column itself is the measure. */
        .iflow :global(.case-lead),
        .iflow :global(.case-section-body),
        .iflow :global(.case-verdict-body) {
          max-width: none;
        }
        .iflow :global(.iflow-figure .report-section) {
          padding-top: 0;
        }
        /* one stripped block lives directly under .report-section-blocks; kill
           that wrapper's flow gap (single child) and the chart's own top/bottom
           margin so the figure's footprint is governed purely by the beat. */
        .iflow :global(.iflow-figure .report-section-blocks) {
          gap: 0;
        }
        .iflow :global(.iflow-figure .rb-chart) {
          margin: 0;
        }

        /* ── A woven figure shows JUST its picture/data — never a trailing
           citation-chip footer. The prose spine already carries every cite
           (the .case-cite chips, untouched), so the in-block "Cited [F#]…" /
           "Sources [F#]…" rows under the KPI row, the impact donut and the
           evidence table are redundant noise. Hide every block footer + cite-row
           container that can appear inside a figure: the sanctioned end-of-block
           hairline (.rb-foot — KPI / evidence / causal / ruled-out / caveats,
           incl. any confidence pill it carries, which would otherwise strand a
           lonely hairline under the graphic), the coverage strip's chips
           (.rb-cov-cites) and the per-card caveat chips (.rb-caveat-cites). This
           does NOT touch the prose's .case-cite chips (they live outside any
           .iflow-figure) or any in-figure CONTENT (axes, rows, ruled-out
           evidence reasoning) — only the trailing cite/footer rows. ── */
        .iflow :global(.iflow-figure .rb-foot),
        .iflow :global(.iflow-figure .rb-cov-cites),
        .iflow :global(.iflow-figure .rb-caveat-cites) {
          display: none;
        }

        /* ── Reveal: a visual fades + rises in the moment the prose types past
           its anchor (streaming) or on first paint (history); animation-delay
           (set inline) gives a small capped stagger to the history reveal. The
           same 8px settle (--dur-3 --ease-out) the report uses, so the visual
           "builds" in place. Reduced motion → appear calmly, no transform. ── */
        .iflow :global(.iflow-visual--in) {
          animation: iflow-rise var(--dur-3) var(--ease-out) both;
          will-change: opacity, transform;
        }
        .iflow :global(.iflow-visual--still) {
          animation: none;
        }

        @keyframes iflow-rise {
          from { opacity: 0; transform: translateY(8px); }
          to   { opacity: 1; transform: translateY(0); }
        }

        @media (prefers-reduced-motion: reduce) {
          .iflow :global(.iflow-visual--in) { animation: none; }
        }
      `}</style>
    </div>
  );
}
