'use client';

/* ───────────────────────────────────────────────────────────────
   InvestigationFlow — ONE woven answer.

   The RJR prose is the spine; the matching report visuals are
   embedded INLINE at their natural anchor (the impact numbers +
   charts where the prose talks about impact; the actions after the
   verdict; the exhaustive detail behind one quiet "full breakdown").
   It STREAMS: each woven visual fades in the moment its preceding
   prose segment finishes typing. Reduced-motion → no animation.

   Reuses the same atmosphor/atmos-ui idiom as ReportView.js +
   SectionBlock.js + InvestigationAnswer.js (utility classes + inline
   `var(--s-*)` rhythm) so the woven prose reads identically to the
   standalone case-file view. Only the two effects with no existing
   utility (the visual rise-in reveal + the streaming caret) live in
   the small scoped InvestigationFlow.css alongside this file.

   ROBUST BY DESIGN: a real LLM answer's structure varies, so every
   field is guarded and there is a no-anchor fallback (full prose →
   kpis + impact → breakdown). It never crashes and always weaves at
   least the headline numbers + the impact chart.
   ─────────────────────────────────────────────────────────────── */

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';

import { tokenizeProse, splitParagraphs } from '@/lib/parseCaseFile';
import SectionBlock from './report/SectionBlock';
import Icon from '@/components/atmos-ui/Icon';
import './InvestigationFlow.css';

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
    <div className="skel" style={{ height: 160, width: '100%' }} data-kind="chart" />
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

/* Sections that just restate the prose verdict / TL;DR — never shown as
   visuals (the prose spine already says it). */
const PROSE_RESTATEMENT_IDS = new Set(['verdict-sticky', 'verdict-headline', 'tldr']);
/* Sections that the breakdown also drops (woven inline, or redundant). */
const ALWAYS_INLINE_IDS = new Set(['kpis', 'impact', 'actions']);

/* Reveal stagger for the woven flow when NOT typing (history) — calm,
   capped, mirrors the report shell's convention. */
const STAGGER_MS = 80;
const STAGGER_CAP_MS = 520;

/* ── Segment the case-file prose into ordered { key, title, start, end,
   text } slices WITH offsets (parseCaseFile gives slices, not offsets;
   streaming needs offsets to know when a segment finished typing). Same
   marker grammar as lib/parseCaseFile so structure is identical. ── */
const SEGMENT_MARKERS = [
  { key: 'happened', title: 'What happened' },
  { key: 'impact', title: 'Measured impact' },
  { key: 'verdict', title: 'Verdict' },
];

function segmentCaseFile(text) {
  const t = (text || '').trim();
  if (!t) return { segments: [], hasSections: false };

  const positions = [];
  for (const m of SEGMENT_MARKERS) {
    const re = new RegExp(`^##\\s*${m.title.replace(/\s+/g, '\\s+')}\\s*$`, 'im');
    const match = re.exec(t);
    if (match) positions.push({ ...m, head: match.index, bodyStart: match.index + match[0].length });
  }

  if (!positions.length) {
    return { segments: [{ key: 'lead', title: null, start: 0, end: t.length, text: t }], hasSections: false };
  }

  positions.sort((a, b) => a.head - b.head);
  const segments = [];

  const leadText = t.slice(0, positions[0].head).trim();
  if (leadText) segments.push({ key: 'lead', title: null, start: 0, end: positions[0].head, text: leadText });

  for (let i = 0; i < positions.length; i += 1) {
    const start = positions[i].head; // include heading so it types in with its body
    const end = i + 1 < positions.length ? positions[i + 1].head : t.length;
    const body = t.slice(positions[i].bodyStart, end).trim();
    segments.push({ key: positions[i].key, title: positions[i].title, start, end, text: body });
  }
  return { segments, hasSections: true };
}

/* ── Anchor rules: which segment a visual group drops AFTER. Returns the
   ordered section-id groups to weave after each segment, never placing a
   section twice. The LAST segment always gets the actions. ── */
const IMPACT_RE = /impact|measured|revenue|cost|\$|churn|failed|affected/i;
const HAPPENED_RE = /what happened|timeline|sequence|signal|began|deploy|started|first/i;

/* ── One woven prose segment (reuses InvestigationAnswer's `.msg__answer` /
   `.cite` / `.h3` styling so prose here reads identically). ── */
function CiteChip({ id, citations, onOpenCitation }) {
  const meta = citations?.[id];
  const clickable = !!(meta?.node_id && onOpenCitation);
  return (
    <span
      className="cite"
      onClick={clickable ? () => onOpenCitation(meta) : undefined}
      onKeyDown={clickable ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenCitation(meta); }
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
    <p className="msg__answer" style={{ marginBottom: 10 }}>
      {tokens.map((tok, i) => {
        if (tok.kind === 'text') return <span key={i}>{tok.value}</span>;
        if (tok.kind === 'bold') return <strong key={i}>{tok.value}</strong>;
        if (tok.kind === 'when') return <time key={i} className="mono faint" style={{ fontSize: 'var(--t-2xs, 10px)' }}>{tok.value}</time>;
        if (tok.kind === 'cite') {
          return <CiteChip key={i} id={tok.id} citations={citations} onOpenCitation={onOpenCitation} />;
        }
        return null;
      })}
    </p>
  );
}

function ProseSegment({ seg, visibleText, citations, onOpenCitation }) {
  const paras = splitParagraphs(visibleText);
  if (!paras.length) return null;
  const body = paras.map((para, i) => (
    <RichParagraph key={i} text={para} citations={citations} onOpenCitation={onOpenCitation} />
  ));

  if (seg.key === 'lead') {
    return <div>{body}</div>;
  }
  if (seg.key === 'verdict') {
    return (
      <section style={{ marginTop: 'var(--s-6)' }}>
        <h2 className="h3" style={{ fontWeight: 500 }}>{seg.title}</h2>
        <div style={{ marginTop: 'var(--s-2)' }}>{body}</div>
      </section>
    );
  }
  return (
    <section style={{ marginTop: 'var(--s-6)' }}>
      <h2 className="h3" style={{ fontWeight: 500 }}>{seg.title}</h2>
      <div style={{ marginTop: 'var(--s-2)' }}>{body}</div>
    </section>
  );
}

/* ── A woven visual cluster: one or more REAL report sections rendered
   open (forceOpen, no accordion). It only MOUNTS once `revealed` is true
   (streaming → the moment its segment finishes typing; history → from the
   start), and plays ONE calm rise on mount via CSS animation (no rAF, no
   transition-from-class race — robust). Reduced-motion → no animation. ── */
function WovenVisual({ sections, registry, onOpenCitation, reduceMotion, staggerIndex }) {
  if (!sections.length) return null;
  const delay = reduceMotion ? 0 : Math.min(staggerIndex * STAGGER_MS, STAGGER_CAP_MS);
  return (
    <div
      className={`iflow-visual${reduceMotion ? ' iflow-visual--still' : ' iflow-visual--rise'}`}
      style={!reduceMotion ? { animationDelay: `${delay}ms`, marginTop: 'var(--s-6)' } : { marginTop: 'var(--s-6)' }}
    >
      {sections.map((section, i) => (
        <SectionBlock
          key={section.id || `${section.kind}-${i}`}
          section={section}
          registry={registry}
          onOpenCitation={onOpenCitation}
          onAction={() => {}}
          index={i}
          forceOpen
        />
      ))}
    </div>
  );
}

function FullBreakdown({ sections, registry, onOpenCitation }) {
  if (!sections.length) return null;
  return (
    <BreakdownToggle>
      {sections.map((section, i) => {
        const delay = Math.min(i * STAGGER_MS, 900);
        return (
          <SectionBlock
            key={section.id || `${section.kind}-${i}`}
            section={section}
            registry={registry}
            onOpenCitation={onOpenCitation}
            onAction={() => {}}
            index={i}
            style={{ animationDelay: `${delay}ms` }}
          />
        );
      })}
    </BreakdownToggle>
  );
}

/* The single quiet "Show the full breakdown" disclosure (mirrors
   ReportView's appendix toggle styling exactly). */
function BreakdownToggle({ children }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginTop: 'var(--s-6)' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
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
            transform: open ? 'rotate(90deg)' : 'none',
            transition: 'transform var(--dur-1, .12s) var(--ease-out, ease)',
            color: 'var(--ink-4)',
          }}
        />
        <span>{open ? 'Hide the full breakdown' : 'Show the full breakdown'}</span>
      </button>
      {open && <div style={{ marginTop: 'var(--s-4)' }}>{children}</div>}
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
  // Prefer the live typed prefix; fall back to the full prose (history /
  // when the parent doesn't stream a partial).
  const fullProse = (content ?? result?.answer ?? '') || '';
  const typedProse = typing ? (shown ?? fullProse) : fullProse;
  const typedLen = typedProse.length;

  const reduceMotion = useMemo(
    () => typeof window !== 'undefined'
      && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  // Index the report sections by id (guarded — a real result may omit any).
  const { byId, allSections } = useMemo(() => {
    const list = Array.isArray(report?.sections) ? report.sections.filter(Boolean) : [];
    const map = {};
    list.forEach((s) => { if (s?.id) map[s.id] = s; });
    return { byId: map, allSections: list };
  }, [report]);

  // Build the woven plan from the FULL prose (stable structure) + the report.
  const plan = useMemo(() => {
    const { segments, hasSections } = segmentCaseFile(fullProse);
    const placed = new Set();

    // A synthetic "time-series only" view of the timeline section (the chart,
    // not the 40-event list — the full timeline lives in the breakdown).
    const timelineSec = byId.timeline;
    const tsChart = (timelineSec?.blocks || []).find((b) => b?.kind === 'chart');
    const timeSeriesSection = tsChart
      ? {
        id: 'flow-timeseries',
        kind: 'chart',
        title: tsChart.title || 'Over time',
        reason: timelineSec?.reason,
        confidence: timelineSec?.confidence,
        provenance: timelineSec?.provenance,
        layer: 1,
        blocks: [tsChart],
      }
      : null;

    const take = (...ids) => {
      const out = [];
      ids.forEach((id) => {
        if (id === 'flow-timeseries') {
          if (timeSeriesSection && !placed.has('flow-timeseries')) {
            placed.add('flow-timeseries'); out.push(timeSeriesSection);
          }
          return;
        }
        const s = byId[id];
        if (s && !placed.has(id)) { placed.add(id); out.push(s); }
      });
      return out;
    };

    // Which segment best anchors the impact numbers? Prefer the DEDICATED
    // "Measured impact" segment; only fall back to a regex match (on a
    // non-verdict segment) when the prose has no such heading — so a real,
    // well-structured answer lands the kpis+impact right after it talks about
    // impact, not greedily after the lead.
    const hasImpactSeg = segments.some((s) => s.key === 'impact');
    const hasHappenedSeg = segments.some((s) => s.key === 'happened');
    let impactAnchorTaken = false;
    let happenedAnchorTaken = false;

    // Attach a visual cluster AFTER each segment by anchor.
    const woven = segments.map((seg, i) => {
      const isLast = i === segments.length - 1;
      let visuals = [];

      // Impact numbers + charts.
      const wantImpact = !impactAnchorTaken && (
        hasImpactSeg ? seg.key === 'impact'
          : (seg.key !== 'verdict' && IMPACT_RE.test(seg.text))
      );
      // The time-series, only if not already spent on the impact anchor.
      const wantHappened = !happenedAnchorTaken && (
        hasHappenedSeg ? seg.key === 'happened'
          : (seg.key === 'lead' && HAPPENED_RE.test(seg.text))
      );

      if (wantImpact) {
        const got = take('kpis', 'impact');
        if (got.length) { impactAnchorTaken = true; visuals = visuals.concat(got); }
      } else if (wantHappened) {
        const got = take('flow-timeseries');
        if (got.length) { happenedAnchorTaken = true; visuals = visuals.concat(got); }
      }

      if (isLast) visuals = visuals.concat(take('actions'));
      return { seg, visuals };
    });

    // ROBUST FALLBACK — nothing got the headline numbers / impact chart
    // (unknown structure, no matching segment): pin kpis + impact after the
    // last segment so the answer ALWAYS weaves at least those, then actions.
    if (!placed.has('kpis') || !placed.has('impact') || !placed.has('actions')) {
      const tail = woven[woven.length - 1];
      const extra = take('kpis', 'impact', 'actions');
      if (tail) tail.visuals = tail.visuals.concat(extra);
      else woven.push({ seg: { key: 'lead', start: 0, end: fullProse.length, text: fullProse }, visuals: extra });
    }

    // The breakdown = everything left, minus the prose-restatement sections
    // and the ones woven inline. Order preserved from the report.
    const breakdown = allSections.filter(
      (s) => s?.id
        && !PROSE_RESTATEMENT_IDS.has(s.id)
        && !ALWAYS_INLINE_IDS.has(s.id)
        && !placed.has(s.id),
    );

    return { woven, hasSections, breakdown };
  }, [fullProse, byId, allSections]);

  if (!fullProse && !allSections.length) {
    return <div className="muted" style={{ fontSize: 'var(--t-sm)', padding: 'var(--s-4) 0' }}>No answer to display.</div>;
  }

  // A visual cluster reveals once its anchoring segment has finished typing
  // (in history / reduced-motion it's revealed from the start).
  const segDone = (seg) => !typing || typedLen >= (seg?.end ?? 0);

  let visualOrder = 0;

  return (
    <div className={`iflow${typing ? ' iflow--streaming' : ''}`}>
      {plan.woven.map(({ seg, visuals }, i) => {
        const visibleText = typing ? typedProse.slice(seg.start, Math.min(seg.end, typedLen)) : seg.text;
        const revealVisuals = segDone(seg);
        const idx = visualOrder;
        if (visuals.length) visualOrder += 1;
        return (
          <div className="iflow-seg" key={`${seg.key}-${i}`} style={i > 0 ? { marginTop: 'var(--s-6)' } : undefined}>
            <ProseSegment
              seg={seg}
              visibleText={visibleText}
              citations={citations}
              onOpenCitation={onOpenCitation}
            />
            {visuals.length > 0 && revealVisuals && (
              <WovenVisual
                sections={visuals}
                registry={REGISTRY}
                onOpenCitation={onOpenCitation}
                reduceMotion={reduceMotion}
                staggerIndex={idx}
              />
            )}
          </div>
        );
      })}

      {/* Streaming caret while the prose is still typing. */}
      {typing && typedLen < fullProse.length && <span className="iflow-cursor" />}

      {/* The full breakdown only mounts once the prose has fully typed. */}
      {(!typing || typedLen >= fullProse.length) && (
        <FullBreakdown
          sections={plan.breakdown}
          registry={REGISTRY}
          onOpenCitation={onOpenCitation}
        />
      )}
    </div>
  );
}
