'use client';

import { useEffect, useMemo, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* ──────────────────────────────────────────────────────────────────────────
   RuledOut — the theories the investigation tested and discarded.
   Each item renders as a collapsed-by-default ACCORDION:
     header  = hypothesis + an assessment badge
                 ruled_out → muted, struck-through "RULED OUT"
                 possible  → amber "POSSIBLE"
                 likely    → neutral "LIKELY"
     body    = the "why" reasoning
               + evidence_for  (success-tinted cite chips)
               + evidence_against (danger-tinted cite chips)
   Defensive throughout: only renders fields that exist; never invents.
   Apple design tokens only; smooth height reveal that honours reduced-motion.
   ────────────────────────────────────────────────────────────────────────── */

const ASSESSMENT = {
  ruled_out: {
    label: 'Ruled out',
    // muted + struck, the discarded feel
    fg: 'var(--ink-3)',
    bg: 'var(--sunken)',
    border: 'var(--hairline)',
    strike: true,
  },
  possible: {
    label: 'Possible',
    fg: 'var(--warning)',
    bg: 'var(--warning-weak)',
    border: 'color-mix(in srgb, var(--warning) 24%, transparent)',
    strike: false,
  },
  likely: {
    label: 'Likely',
    fg: 'var(--ink)',
    bg: 'var(--pearl)',
    border: 'var(--hairline-strong)',
    strike: false,
  },
};

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);
  return reduced;
}

function AssessmentBadge({ assessment }) {
  const a = ASSESSMENT[assessment];
  if (!a) return null;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        flex: '0 0 auto',
        padding: '0.12em var(--s-2)',
        borderRadius: 'var(--r-pill)',
        background: a.bg,
        border: `1px solid ${a.border}`,
        color: a.fg,
        fontSize: 'var(--t-cap, 11px)',
        fontWeight: 600,
        letterSpacing: '0.04em',
        textTransform: 'uppercase',
        textDecoration: a.strike ? 'line-through' : 'none',
        whiteSpace: 'nowrap',
      }}
    >
      {a.label}
    </span>
  );
}

/* A labelled row of cite chips ("Supports" / "Counters"). Renders nothing when
   the ref list is empty so we never show an orphan label. */
function EvidenceRow({ label, refs, tone, onOpenCitation }) {
  const list = Array.isArray(refs) ? refs.filter(Boolean) : [];
  if (!list.length) return null;
  const accent = tone === 'against' ? 'var(--danger)' : 'var(--success)';
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 'var(--s-1) var(--s-2)',
        marginTop: 'var(--s-2)',
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 'var(--t-cap, 11px)',
          fontWeight: 600,
          letterSpacing: '0.03em',
          textTransform: 'uppercase',
          color: 'var(--ink-4)',
        }}
      >
        <span
          aria-hidden="true"
          style={{ width: 6, height: 6, borderRadius: '50%', background: accent }}
        />
        {label}
      </span>
      {list.map((refId, i) => (
        <CiteChip key={`${refId}-${i}`} refId={refId} onOpen={onOpenCitation} />
      ))}
    </div>
  );
}

function Item({ item, index, reduced, onOpenCitation }) {
  const [open, setOpen] = useState(false);
  if (!item) return null;

  const hypothesis = cleanLabel(item.hypothesis) || `Hypothesis ${index + 1}`;
  const why = cleanLabel(item.why);
  const hasBody =
    !!why ||
    (Array.isArray(item.evidence_for) && item.evidence_for.length > 0) ||
    (Array.isArray(item.evidence_against) && item.evidence_against.length > 0);

  const bodyId = `ruled-out-body-${index}`;

  return (
    <div
      style={{
        border: '1px solid var(--hairline)',
        borderRadius: 'var(--r-md)',
        background: 'var(--canvas)',
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        onClick={hasBody ? () => setOpen((o) => !o) : undefined}
        aria-expanded={hasBody ? open : undefined}
        aria-controls={hasBody ? bodyId : undefined}
        disabled={!hasBody}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-2)',
          width: '100%',
          padding: 'var(--s-3)',
          background: 'transparent',
          border: 'none',
          textAlign: 'left',
          cursor: hasBody ? 'pointer' : 'default',
          color: 'var(--ink)',
          font: 'inherit',
        }}
      >
        {hasBody ? (
          <svg
            aria-hidden="true"
            style={{
              flex: '0 0 auto',
              width: 14,
              height: 14,
              color: 'var(--ink-4)',
              transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
              transition: reduced ? 'none' : 'transform var(--dur-2, 220ms) var(--ease-out)',
            }}
          >
            <use href="#i-chev-right" />
          </svg>
        ) : (
          <span aria-hidden="true" style={{ flex: '0 0 auto', width: 14, height: 14 }} />
        )}
        <span
          style={{
            flex: '1 1 auto',
            minWidth: 0,
            fontSize: 'var(--t-body, 14px)',
            fontWeight: 500,
            lineHeight: 1.4,
            color: item.assessment === 'ruled_out' ? 'var(--ink-2)' : 'var(--ink)',
          }}
        >
          {hypothesis}
        </span>
        <AssessmentBadge assessment={item.assessment} />
      </button>

      <div
        id={bodyId}
        role="region"
        style={{
          display: 'grid',
          gridTemplateRows: open ? '1fr' : '0fr',
          transition: reduced ? 'none' : 'grid-template-rows var(--dur-3, 300ms) var(--ease-out)',
        }}
      >
        <div style={{ overflow: 'hidden' }}>
          <div
            style={{
              padding: '0 var(--s-3) var(--s-3) calc(var(--s-3) + 14px + var(--s-2))',
            }}
          >
            {why ? (
              <p
                style={{
                  margin: '0 0 var(--s-1)',
                  fontSize: 'var(--t-body, 14px)',
                  lineHeight: 1.55,
                  color: 'var(--ink-2)',
                }}
              >
                {why}
              </p>
            ) : null}
            <EvidenceRow
              label="Supports"
              refs={item.evidence_for}
              tone="for"
              onOpenCitation={onOpenCitation}
            />
            <EvidenceRow
              label="Counters"
              refs={item.evidence_against}
              tone="against"
              onOpenCitation={onOpenCitation}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function RuledOut({ block, onOpenCitation }) {
  const reduced = usePrefersReducedMotion();
  const items = useMemo(
    () => (Array.isArray(block?.items) ? block.items.filter(Boolean) : []),
    [block],
  );
  const citations = Array.isArray(block?.citations) ? block.citations.filter(Boolean) : [];

  if (!items.length) {
    return (
      <div className="rb-stub" data-kind="ruled_out">
        <span className="rb-stub-tag">ruled_out</span>
        <span className="rb-stub-title">no theories</span>
      </div>
    );
  }

  return (
    <div className="rb-ruled-out">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
        {items.map((item, i) => (
          <Item
            key={i}
            item={item}
            index={i}
            reduced={reduced}
            onOpenCitation={onOpenCitation}
          />
        ))}
      </div>

      {citations.length ? (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 'var(--s-1) var(--s-2)',
            marginTop: 'var(--s-3)',
            paddingTop: 'var(--s-2)',
            borderTop: '1px solid var(--hairline)',
          }}
        >
          <span
            style={{
              fontSize: 'var(--t-cap, 11px)',
              fontWeight: 600,
              letterSpacing: '0.03em',
              textTransform: 'uppercase',
              color: 'var(--ink-4)',
            }}
          >
            Sources
          </span>
          {citations.map((refId, i) => (
            <CiteChip key={`${refId}-${i}`} refId={refId} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
