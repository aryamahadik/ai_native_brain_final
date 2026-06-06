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

/**
 * The section shell. Renders the auditability furniture (confidence rail via the
 * outer class, reason caption, provenance chips, section actions) and then its
 * blocks via the `registry` map passed down from ReportView. Layer-3 sections
 * collapse to an accordion. Robust to missing fields.
 *
 * Props:
 *   section          — the ReportSpec section
 *   registry         — { [block.kind]: Component }
 *   onOpenCitation   — (nodeIdOrRef, ref) => void
 *   onAction         — (action) => void  (non-functional stubs; toast/no-op upstream)
 *   sticky           — render as the position:sticky verdict
 *   index            — reveal-stagger index (animation-delay set by ReportView)
 *   style            — inline style from ReportView (animation-delay)
 */
export default function SectionBlock({
  section,
  registry,
  onOpenCitation,
  onAction,
  sticky = false,
  style,
}) {
  const isCollapsible = section?.layer === 3 && !sticky;
  const [open, setOpen] = useState(!isCollapsible);

  if (!section) return null;

  const level = section.confidence?.level;
  const confClass = level ? ` report-section--conf-${level}` : '';
  const stickyClass = sticky ? ' report-section--sticky' : '';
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
        return (
          <Renderer
            key={key}
            block={block}
            section={section}
            onOpenCitation={onOpenCitation}
          />
        );
      })}
    </div>
  );

  const title = cleanLabel(section.title) || section.kind || 'Section';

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
        </div>
        {section.reason ? (
          <p className="report-section-reason">{cleanLabel(section.reason)}</p>
        ) : null}
        <Provenance tools={section.provenance} />
      </div>
      <SectionActions actions={section.actions} onAction={onAction} />
    </div>
  );

  return (
    <section
      className={`report-section${confClass}${stickyClass}${collapsibleClass}${openClass}`}
      data-kind={section.kind}
      data-section-id={section.id}
      style={style}
    >
      {head}
      {isCollapsible
        ? open && <div className="report-accordion-body">{renderBlocks()}</div>
        : renderBlocks()}
    </section>
  );
}
