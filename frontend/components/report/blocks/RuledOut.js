'use client';

import { useEffect, useMemo, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import Icon from '@/components/atmos-ui/Icon';
import { MergedList } from '@/components/atmos-ui';
import CiteChip from '../CiteChip';

const ASSESSMENT = {
  ruled_out: { label: 'Ruled out', tone: 'muted', strike: true },
  possible: { label: 'Possible', tone: 'warning', strike: false },
  likely: { label: 'Likely', tone: 'default', strike: false },
};

const TONE_STYLE = {
  muted: { color: 'var(--ink-3)', background: 'var(--fill-2)' },
  warning: { color: 'var(--warning, var(--warn))', background: 'var(--fill-2)' },
  default: { color: 'var(--ink)', background: 'var(--fill-2)' },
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
      className="status-pill mono"
      style={{ fontSize: 'var(--t-2xs)', ...(TONE_STYLE[a.tone] || {}) }}
    >
      {a.label}
    </span>
  );
}

function EvidenceRow({ label, refs, tone, onOpenCitation }) {
  const list = Array.isArray(refs) ? refs.filter(Boolean) : [];
  if (!list.length) return null;
  const dot = tone === 'against' ? 'var(--danger)' : 'var(--success)';
  return (
    <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="row gap1 mono faint" style={{ alignItems: 'center', fontSize: 'var(--t-2xs)' }}>
        <span aria-hidden="true" className="dot" style={{ background: dot }} />
        {label}
      </span>
      {list.map((refId, i) => (
        <CiteChip key={`${refId}-${i}`} refId={refId} onOpen={onOpenCitation} />
      ))}
    </div>
  );
}

function Item({ item, index, onOpenCitation }) {
  const [open, setOpen] = useState(false);
  if (!item) return null;

  const hypothesis = cleanLabel(item.hypothesis) || `Hypothesis ${index + 1}`;
  const why = cleanLabel(item.why);
  const hasBody =
    !!why ||
    (Array.isArray(item.evidence_for) && item.evidence_for.length > 0) ||
    (Array.isArray(item.evidence_against) && item.evidence_against.length > 0);

  const bodyId = `ruled-out-body-${index}`;
  const isRuledOut = item.assessment === 'ruled_out';

  return (
    <div>
      <button
        type="button"
        className="between"
        onClick={hasBody ? () => setOpen((o) => !o) : undefined}
        aria-expanded={hasBody ? open : undefined}
        aria-controls={hasBody ? bodyId : undefined}
        disabled={!hasBody}
        data-static={hasBody ? undefined : 'true'}
        style={{
          width: '100%', alignItems: 'center', gap: 'var(--s-2)', padding: 'var(--s-3) var(--s-4)',
          background: 'none', border: 0, cursor: hasBody ? 'pointer' : 'default', textAlign: 'left',
        }}
      >
        <span className="row gap2" style={{ alignItems: 'center', minWidth: 0, flex: 1 }}>
          {hasBody ? (
            <Icon name="chevRight" size={13} style={{ transform: open ? 'rotate(90deg)' : 'none', color: 'var(--ink-4)', flex: 'none' }} />
          ) : (
            <span aria-hidden="true" style={{ width: 13, flex: 'none' }} />
          )}
          <span
            style={{
              fontSize: 'var(--t-sm)',
              color: isRuledOut ? 'var(--ink-3)' : 'var(--ink)',
              textDecoration: isRuledOut ? 'line-through' : 'none',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}
          >
            {hypothesis}
          </span>
        </span>
        <AssessmentBadge assessment={item.assessment} />
      </button>

      {hasBody && open ? (
        <div id={bodyId} role="region" className="col gap2" style={{ padding: '0 var(--s-4) var(--s-3) calc(13px + var(--s-2) + var(--s-2))' }}>
          {why ? <p className="muted" style={{ margin: 0, fontSize: 'var(--t-sm)', lineHeight: 1.6 }}>{why}</p> : null}
          <EvidenceRow label="Supports" refs={item.evidence_for} tone="for" onOpenCitation={onOpenCitation} />
          <EvidenceRow label="Counters" refs={item.evidence_against} tone="against" onOpenCitation={onOpenCitation} />
        </div>
      ) : null}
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
      <div className="callout" data-kind="ruled_out">
        <span className="mono faint">ruled_out</span>
        <span className="muted">no theories</span>
      </div>
    );
  }

  return (
    <div>
      <MergedList>
        {items.map((item, i) => (
          <Item
            key={i}
            item={item}
            index={i}
            reduced={reduced}
            onOpenCitation={onOpenCitation}
          />
        ))}
      </MergedList>

      {/* The one sanctioned in-block hairline: the end-of-block footer that
          closes the list with its citation chips. */}
      {citations.length ? (
        <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap', marginTop: 'var(--s-3)', paddingTop: 'var(--s-2)', borderTop: '1px solid var(--hairline)' }}>
          <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>Sources</span>
          {citations.map((refId, i) => (
            <CiteChip key={`${refId}-${i}`} refId={refId} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
