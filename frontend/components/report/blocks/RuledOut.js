'use client';

import { useEffect, useMemo, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';


const ASSESSMENT = {
  ruled_out: { label: 'Ruled out', tone: 'neutral', strike: true },
  possible: { label: 'Possible', tone: 'warning', strike: false },
  likely: { label: 'Likely', tone: 'neutral', strike: false },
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
  // tone → shared pill colour; strike is data-driven (marks a discarded theory).
  return (
    <span
      
      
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
    <div >
      <span >
        <span aria-hidden="true"   />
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
  const isRuledOut = item.assessment === 'ruled_out';

  // A hairline-divided ROW, not a bordered card. The list container draws the
  // separators between rows (top hairline), so this wrapper has no box chrome.
  return (
    <div >
      <button
        type="button"
        
        onClick={hasBody ? () => setOpen((o) => !o) : undefined}
        aria-expanded={hasBody ? open : undefined}
        aria-controls={hasBody ? bodyId : undefined}
        disabled={!hasBody}
        data-static={hasBody ? undefined : 'true'}
      >
        {hasBody ? (
          <></>
        ) : (
          <span aria-hidden="true"  />
        )}
        <span  data-muted={isRuledOut ? 'true' : undefined}>
          {hypothesis}
        </span>
        <AssessmentBadge assessment={item.assessment} />
      </button>

      <div
        id={bodyId}
        role="region"
        
        // the 1fr/0fr height reveal is the live open-state — data-driven.
        
      >
        <div >
          <div >
            {why ? <p >{why}</p> : null}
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
      <div  data-kind="ruled_out">
        <span >ruled_out</span>
        <span >no theories</span>
      </div>
    );
  }

  return (
    <div >
      <RuledOutStyles />

      <div >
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

      {/* The one sanctioned in-block hairline: the end-of-block footer that
          closes the list with its citation chips, via the shared .rb-foot. */}
      {citations.length ? (
        <div >
          <span >Sources</span>
          {citations.map((refId, i) => (
            <CiteChip key={`${refId}-${i}`} refId={refId} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RuledOutStyles() {
  return (
    <style
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{
        __html: ``,
      }}
    />
  );
}
