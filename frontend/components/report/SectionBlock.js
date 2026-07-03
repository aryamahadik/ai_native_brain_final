'use client';

import { useState } from 'react';
import { intColor, cleanLabel } from '@/components/viz/vizTheme';
import Icon from '@/components/atmos-ui/Icon';
import { Button } from '@/components/atmos-ui';

const CONF_LABEL = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  unverifiable: 'Unverifiable',
};

const CONF_DOT = {
  high: 'var(--success)',
  medium: 'var(--warning, var(--warn))',
  low: 'var(--danger)',
  unverifiable: 'var(--ink-4)',
};

/* Map a ReportSpec action.kind → a Button variant. */
function actionVariant(kind) {
  if (kind === 'primary') return 'primary';
  if (kind === 'danger') return 'danger';
  return 'default'; // secondary / tertiary → neutral
}

function SectionActions({ actions, onAction }) {
  if (!actions?.length) return null;
  return (
    <div className="row gap2" style={{ flexWrap: 'wrap' }}>
      {actions.map((a) => (
        <Button
          key={a.id || a.label}
          size="sm"
          variant={actionVariant(a.kind)}
          onClick={() => onAction?.(a)}
          title={a.label}
        >
          {a.icon ? <Icon name={a.icon} size={13} /> : null}
          {cleanLabel(a.label)}
        </Button>
      ))}
    </div>
  );
}

function Provenance({ tools }) {
  if (!tools?.length) return null;
  return (
    <div className="row gap2" style={{ flexWrap: 'wrap', marginTop: 'var(--s-1)' }}>
      {tools.map((t) => (
        <span
          key={t}
          className="mono faint"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--t-2xs, 10px)' }}
        >
          <span
            aria-hidden="true"
            style={{ width: 6, height: 6, borderRadius: '50%', background: intColor(t), flex: 'none' }}
          />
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
      className="status mono"
      title={confidence.why || CONF_LABEL[level] || level}
      style={{ fontSize: 'var(--t-2xs, 10px)', gap: 5 }}
    >
      <span className="dot" style={{ background: CONF_DOT[level] || 'var(--ink-4)' }} />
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

  const blocks = Array.isArray(section.blocks) ? section.blocks : [];

  const renderBlocks = () => (
    <div className="col gap4" style={{ marginTop: 'var(--s-3)' }}>
      {blocks.map((block, i) => {
        if (!block || !block.kind) return null;
        const Renderer = registry?.[block.kind];
        const key = block.id || `${block.kind}-${i}`;
        if (!Renderer) {
          // Unknown kind → labeled placeholder, never crash.
          return (
            <div
              key={key}
              className="callout"
              data-kind={block.kind}
              style={{ fontSize: 'var(--t-xs)' }}
            >
              <span className="mono faint">{block.kind}</span>
              <span className="muted">no renderer</span>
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
    <div className="between" style={{ alignItems: 'flex-start', gap: 'var(--s-3)' }}>
      <div className="col gap1" style={{ minWidth: 0, flex: 1 }}>
        <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          {isCollapsible ? (
            <button
              type="button"
              className="row gap2"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              style={{
                alignItems: 'center',
                background: 'none',
                border: 0,
                padding: 0,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <Icon
                name="chevRight"
                size={13}
                style={{
                  transform: open ? 'rotate(90deg)' : 'none',
                  transition: 'transform var(--dur-1, .12s) var(--ease-out, ease)',
                  color: 'var(--ink-4)',
                  flex: 'none',
                }}
              />
              <span className="strong h3" style={{ fontSize: 'var(--t-lg)', fontWeight: 500 }}>{title}</span>
            </button>
          ) : (
            <h2 className="h3" style={{ fontSize: 'var(--t-lg)', fontWeight: 500, margin: 0 }}>{title}</h2>
          )}
          <ConfidencePill confidence={section.confidence} />
          {section.when ? <span className="mono faint" style={{ fontSize: 'var(--t-2xs, 10px)' }}>{section.when}</span> : null}
          {countLabel ? <span className="mono faint" style={{ fontSize: 'var(--t-2xs, 10px)' }}>{countLabel}</span> : null}
        </div>
        {/* When collapsed, keep the head compact: defer the reason + provenance
            to the expanded body so the collapsed row stays a single quiet line. */}
        {(!isCollapsible || open) && section.reason ? (
          <p className="muted" style={{ fontSize: 'var(--t-sm)', margin: 0, lineHeight: 1.6 }}>{cleanLabel(section.reason)}</p>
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
      className="fade-in"
      data-kind={section.kind}
      data-section-id={section.id}
      data-layer={layer || 1}
      style={{
        borderTop: '1px solid var(--hairline)',
        paddingTop: 'var(--s-4)',
        marginTop: 'var(--s-4)',
        ...style,
      }}
    >
      {head}
      {isCollapsible
        ? open && renderBlocks()
        : renderBlocks()}
    </section>
  );
}
