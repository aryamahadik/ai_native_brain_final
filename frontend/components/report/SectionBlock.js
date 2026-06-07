'use client';

import { useState } from 'react';
import { intColor, cleanLabel } from '@/components/viz/vizTheme';

/* Icon helper — uses the app's shared sprite (#i-*). Falls back to nothing. */
function Icon({ name, w = 14 }) {
  if (!name) return null;
  return (
    <svg className="ic" style={{ width: w, height: w }} aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}

const CONF_LABEL = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  unverifiable: 'Unverifiable',
};

/* Map a ReportSpec action.kind → a button modifier class. */
function actionClass(kind) {
  if (kind === 'primary') return 'report-section-action--primary';
  if (kind === 'danger') return 'report-section-action--danger';
  return ''; // secondary / tertiary → neutral
}

function SectionActions({ actions, onAction }) {
  if (!actions?.length) return null;
  return (
    <div className="report-section-actions">
      {actions.map((a) => (
        <button
          key={a.id || a.label}
          type="button"
          className={`report-section-action ${actionClass(a.kind)}`}
          onClick={() => onAction?.(a)}
          title={a.label}
        >
          <Icon name={a.icon} />
          <span>{cleanLabel(a.label)}</span>
        </button>
      ))}
    </div>
  );
}

function Provenance({ tools }) {
  if (!tools?.length) return null;
  return (
    <div className="report-provenance">
      {tools.map((t) => (
        <span key={t} className="report-prov-chip">
          <span className="report-prov-dot" style={{ background: intColor(t) }} />
          {t}
        </span>
      ))}
    </div>
  );
}

function ConfidencePill({ confidence }) {
  const level = confidence?.level;
  if (!level) return null;
  return (
    <span
      className={`report-conf-pill report-conf-pill--${level}`}
      title={confidence.why || CONF_LABEL[level] || level}
    >
      {CONF_LABEL[level] || level}
    </span>
  );
}

/* A content-aware hint for the collapsed accordion header — counts the real
   CONTENTS (claims / theories / caveats / sources / charts), not the blocks, so
   a reader can decide whether to expand. "1 item" told them nothing. */
function blockCountLabel(blocks) {
  const list = Array.isArray(blocks) ? blocks.filter(Boolean) : [];
  if (!list.length) return null;
  const N = (v) => (Array.isArray(v) ? v.length : 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const find = (kind) => list.find((b) => b.kind === kind);

  const cov = find('coverage_strip');
  if (cov?.coverage) {
    const c = N(cov.coverage.contributed);
    return `${c}/${cov.coverage.total_tools || 18} sources`;
  }
  const evid = find('evidence_table');
  if (N(evid?.rows)) return plural(N(evid.rows), 'claim', 'claims');
  const ruled = find('ruled_out');
  if (N(ruled?.items)) return plural(N(ruled.items), 'theory', 'theories');
  const cav = find('caveats');
  if (N(cav?.cards)) return plural(N(cav.cards), 'caveat', 'caveats');
  const tl = find('timeline');
  if (N(tl?.events)) return plural(N(tl.events), 'event', 'events');
  const causal = find('causal_chain');
  if (causal) {
    const steps = N(causal.steps) || N(causal.dag?.nodes);
    if (steps) return plural(steps, 'step', 'steps');
  }
  // chart-led sections (territory panels, measured impact): count the charts.
  const charts = list.filter((b) => b.kind === 'chart').length;
  if (charts) return plural(charts, 'chart', 'charts');
  const kpi = find('kpi_row');
  if (N(kpi?.kpis)) return plural(N(kpi.kpis), 'metric', 'metrics');
  // prose/appendix fallback — count list bullets if present, else blocks.
  const proseItems = list.reduce((s, b) => s + N(b.items) + N(b.bullets), 0);
  if (proseItems) return plural(proseItems, 'item', 'items');
  return plural(list.length, 'item', 'items');
}

/**
 * The section shell. Renders the auditability furniture (confidence pill,
 * reason caption, provenance chips, section actions) and then its blocks via
 * the `registry` map passed down from ReportView.
 *
 * Disclosure is GENERIC off `section.layer`:
 *   layer 1 (or missing) → open / normal.
 *   layer 2 or 3         → collapsed-by-default accordion (chevron header).
 * (Layer-3 grouping behind one bottom toggle is handled by ReportView; here a
 * layer-3 section just renders as its own quiet accordion once revealed.)
 *
 * Props:
 *   section          — the ReportSpec section
 *   registry         — { [block.kind]: Component }
 *   onOpenCitation   — (nodeIdOrRef, ref) => void
 *   onAction         — (action) => void  (non-functional stubs; toast/no-op upstream)
 *   index            — reveal-stagger index (animation-delay set by ReportView)
 *   style            — inline style from ReportView (animation-delay)
 */
export default function SectionBlock({
  section,
  registry,
  onOpenCitation,
  onAction,
  forceOpen = false,
  bare = false, // woven inline in the flow: the prose heading already introduces
                // it, so drop this section's OWN head (title/reason/provenance/
                // actions) — that duplicate heading + repeated source-chip row was
                // the "says it twice" tell. Render just the blocks.
  style,
}) {
  const layer = section?.layer;
  // The timeline is FORCED collapsible on every run regardless of its stored
  // layer: a real investigation has 40+ events, and rendering them expanded
  // inline makes the answer endless. It becomes a collapsed-by-default dropdown
  // the reader opens, like the other detail sections. (The composer also moves
  // it to layer 2 for new runs; this guards older/standalone specs too.)
  // forceOpen (the LEAD zone) overrides everything: render open, no accordion.
  const isTimeline = section?.kind === 'timeline' || section?.id === 'timeline';
  const isCollapsible = !forceOpen && (layer === 2 || layer === 3 || isTimeline);
  const [open, setOpen] = useState(!isCollapsible); // collapsed by default when collapsible

  if (!section) return null;

  const collapsibleClass = isCollapsible ? ' report-section--collapsible' : '';
  const openClass = isCollapsible && open ? ' report-section--open' : '';

  const blocks = Array.isArray(section.blocks) ? section.blocks : [];

  const renderBlocks = () => (
    <div className="report-section-blocks">
      {blocks.map((block, i) => {
        if (!block || !block.kind) return null;
        const Renderer = registry?.[block.kind];
        const key = block.id || `${block.kind}-${i}`;
        if (!Renderer) {
          // Unknown kind → labeled placeholder, never crash.
          return (
            <div key={key} className="rb-stub" data-kind={block.kind}>
              <span className="rb-stub-tag">{block.kind}</span>
              <span className="rb-stub-title">no renderer</span>
            </div>
          );
        }
        // Don't let a block repeat the heading of the section that frames it:
        // strip a block title/reason that just echoes the section's (the "TL;DR"
        // prose inside the "TL;DR" section, "How it connects" inside causal, …).
        const secT = cleanLabel(section.title || '').toLowerCase();
        const dupHead = !!secT && cleanLabel(block.title || '').toLowerCase() === secT;
        const rb = dupHead ? { ...block, title: undefined, reason: undefined } : block;
        return (
          <Renderer
            key={key}
            block={rb}
            section={section}
            onOpenCitation={onOpenCitation}
          />
        );
      })}
    </div>
  );

  const title = cleanLabel(section.title) || section.kind || 'Section';
  const countLabel = isCollapsible ? blockCountLabel(blocks) : null;

  const head = (
    <div className="report-section-head">
      <div className="report-section-headmain">
        <div className="report-section-titlerow">
          {isCollapsible ? (
            <button
              type="button"
              className="report-accordion-toggle"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
            >
              <svg className="report-accordion-chevron" aria-hidden="true">
                <use href="#i-chev-right" />
              </svg>
              <span className="report-section-title">{title}</span>
            </button>
          ) : (
            <h2 className="report-section-title">{title}</h2>
          )}
          <ConfidencePill confidence={section.confidence} />
          {section.when ? <span className="report-section-when">{section.when}</span> : null}
          {countLabel ? <span className="report-section-count">{countLabel}</span> : null}
        </div>
        {/* When collapsed, keep the head compact: defer the reason + provenance
            to the expanded body so the collapsed row stays a single quiet line. */}
        {(!isCollapsible || open) && section.reason ? (
          <p className="report-section-reason">{cleanLabel(section.reason)}</p>
        ) : null}
        {(!isCollapsible || open) ? <Provenance tools={section.provenance} /> : null}
      </div>
      {/* the "actions" section renders its buttons as an ActionBar block already —
          don't ALSO show them at the section level (that duplicated them, and the
          4 wide buttons squeezed the title into a one-word-per-line column). */}
      {section.kind !== 'actions' ? (
        <SectionActions actions={section.actions} onAction={onAction} />
      ) : null}
    </div>
  );

  return (
    <section
      className={`report-section${collapsibleClass}${openClass}`}
      data-kind={section.kind}
      data-section-id={section.id}
      data-layer={layer || 1}
      style={style}
    >
      {bare ? null : head}
      {isCollapsible
        ? open && <div className="report-accordion-body">{renderBlocks()}</div>
        : renderBlocks()}
    </section>
  );
}
