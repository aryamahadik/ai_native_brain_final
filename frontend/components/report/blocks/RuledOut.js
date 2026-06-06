'use client';

import { useEffect, useMemo, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* ──────────────────────────────────────────────────────────────────────────
   RuledOut — the theories the investigation tested and discarded.
   Each item renders as a collapsed-by-default ACCORDION:
     header  = hypothesis (.rb-title) + an assessment badge (.rb-pill family)
                 ruled_out → muted, struck-through "Ruled out"
                 possible  → amber "Possible"
                 likely    → neutral "Likely"
     body    = the "why" reasoning (.rb-body — same 14px prose as the report)
               + evidence_for  (success-tinted cite chips, "Supports")
               + evidence_against (danger-tinted cite chips, "Counters")
   Defensive throughout: only renders fields that exist; never invents.

   Cohesion via the SHARED .rb-* layer (report.css) — text/badges/footer reuse
   the report-wide classes; the only co-located CSS is this block's bespoke
   accordion rhythm (a plain global <style> namespaced under .rb-ruled-out, the
   ActionBar pattern, so the rules also reach the Item/EvidenceRow children).
   Inline `style` is used ONLY for genuinely data-driven values (the chevron's
   open-state rotation, the grid-rows reveal toggle, the reduced-motion
   transition kill, the struck badge, the tone dot) — never for static styling.
   Apple design tokens only; the reveal honours reduced-motion.
   ────────────────────────────────────────────────────────────────────────── */

/* Each assessment maps onto the shared .rb-pill family so the badge reads as the
   same chip as every confidence pill / status tag in the report (one visual
   family — no bespoke colors). The struck label is what marks a discarded theory
   apart from a still-standing one; sentence-case (not ALL-CAPS) per the brief. */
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
      className={`rb-pill rb-pill--${a.tone}`}
      style={a.strike ? { textDecoration: 'line-through' } : undefined}
    >
      {a.label}
    </span>
  );
}

/* A labelled row of cite chips ("Supports" / "Counters"). Renders nothing when
   the ref list is empty so we never show an orphan label. The micro-label is the
   shared sentence-case .rb-foot-label; a small leading dot echoes the row's tone
   (success / danger) — that dot colour is the only data-driven inline value. */
function EvidenceRow({ label, refs, tone, onOpenCitation }) {
  const list = Array.isArray(refs) ? refs.filter(Boolean) : [];
  if (!list.length) return null;
  const dot = tone === 'against' ? 'var(--danger)' : 'var(--success)';
  return (
    <div className="rb-ruled-ev">
      <span className="rb-ruled-ev-label rb-foot-label">
        <span aria-hidden="true" className="rb-ruled-ev-dot" style={{ background: dot }} />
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
    <div className="rb-ruled-row">
      <button
        type="button"
        className="rb-ruled-head"
        onClick={hasBody ? () => setOpen((o) => !o) : undefined}
        aria-expanded={hasBody ? open : undefined}
        aria-controls={hasBody ? bodyId : undefined}
        disabled={!hasBody}
        data-static={hasBody ? undefined : 'true'}
      >
        {hasBody ? (
          <svg
            aria-hidden="true"
            className="rb-ruled-chev"
            // rotation is the live open-state — genuinely data-driven.
            style={{
              transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
              transition: reduced ? 'none' : 'transform var(--dur-2, 220ms) var(--ease-out)',
            }}
          >
            <use href="#i-chev-right" />
          </svg>
        ) : (
          <span aria-hidden="true" className="rb-ruled-chev rb-ruled-chev--ghost" />
        )}
        <span className="rb-ruled-title rb-title" data-muted={isRuledOut ? 'true' : undefined}>
          {hypothesis}
        </span>
        <AssessmentBadge assessment={item.assessment} />
      </button>

      <div
        id={bodyId}
        role="region"
        className="rb-ruled-reveal"
        // the 1fr/0fr height reveal is the live open-state — data-driven.
        style={{
          gridTemplateRows: open ? '1fr' : '0fr',
          transition: reduced ? 'none' : 'grid-template-rows var(--dur-3, 300ms) var(--ease-out)',
        }}
      >
        <div className="rb-ruled-reveal-clip">
          <div className="rb-ruled-body">
            {why ? <p className="rb-ruled-why rb-body">{why}</p> : null}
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
      <RuledOutStyles />

      <div className="rb-ruled-list">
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
        <div className="rb-foot">
          <span className="rb-foot-label">Sources</span>
          {citations.map((refId, i) => (
            <CiteChip key={`${refId}-${i}`} refId={refId} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* Co-located styles — Apple tokens only, namespaced under .rb-ruled-out so the
   rules also reach the Item / EvidenceRow children (the ActionBar pattern). All
   TYPE / BADGE / FOOTER cohesion comes from the shared .rb-* classes in
   report.css; this only owns the block's unique accordion layout + rhythm. */
function RuledOutStyles() {
  return (
    <style
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{
        __html: `
/* rows divided by a single hairline — no bordered cards, no gaps-as-boxes */
.rb-ruled-list { display: flex; flex-direction: column; }
.rb-ruled-row { overflow: hidden; }
.rb-ruled-row + .rb-ruled-row { border-top: 1px solid var(--hairline); }

/* the accordion header. Asymmetric padding (14px 4px) — taller than wide, so the
   rows breathe vertically without the boxy look of even padding. The list draws
   its own row hairlines; the header sits flush-left to the block edge (no inner
   left pad) so titles align with the rest of the report's left margin. */
.rb-ruled-head {
  display: flex;
  align-items: flex-start;
  gap: var(--s-3);
  width: 100%;
  padding: var(--s-4) var(--s-1);
  background: transparent;
  border: none;
  text-align: left;
  cursor: pointer;
  color: var(--ink);
  font: inherit;
}
.rb-ruled-head[data-static='true'] { cursor: default; }
.rb-ruled-head:focus-visible { outline: none; box-shadow: var(--ring); border-radius: var(--r-sm); }

/* chevron aligns to the first title line (top-aligned header now wraps to 2). */
.rb-ruled-chev { flex: 0 0 auto; width: 14px; height: 14px; margin-top: 2px; color: var(--ink-4); }
.rb-ruled-chev--ghost { color: transparent; }

/* hypothesis = the shared .rb-title; only the flex sizing + the discarded-theory
   ink demotion are local. (.rb-title is normally weight 600; a tested theory
   reads a touch quieter than a section heading, so 550 here.) Wraps to 2 lines
   in a narrow column rather than clipping; the badge holds its width beside it. */
.rb-ruled-title {
  flex: 1 1 auto;
  min-width: 0;
  font-weight: 550;
  line-height: 1.4;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.rb-ruled-title[data-muted='true'] { color: var(--ink-2); }

/* the assessment badge keeps its full width beside a long, wrapping title. */
.rb-ruled-head .rb-pill { flex: none; align-self: flex-start; margin-top: 1px; }

/* CSS-grid height reveal (0fr → 1fr) — the inline gridTemplateRows toggles it. */
.rb-ruled-reveal { display: grid; }
.rb-ruled-reveal-clip { overflow: hidden; }

/* the revealed body. Left inset realigns under the title: header-left (s-1) +
   chevron (14px) + gap (s-3). Generous bottom air so an open row breathes; the
   gap between the "why" and its evidence rows is comfortable, not cramped. */
.rb-ruled-body {
  padding: var(--s-1) var(--s-1) var(--s-4) calc(var(--s-1) + 14px + var(--s-3));
  display: flex;
  flex-direction: column;
  gap: var(--s-3);
}
/* the "why" prose = shared .rb-body (14px, --ink-2) — fixes the old 16px size. */
.rb-ruled-why { margin: 0; }

/* a labelled row of cite chips. The label is the shared .rb-foot-label; here it
   just gains a small leading tone dot + inline alignment. Row-gap matches the
   chip gap so wrapped chips keep even rhythm. */
.rb-ruled-ev {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--s-2);
}
.rb-ruled-ev-label { display: inline-flex; align-items: center; gap: 6px; }
.rb-ruled-ev-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; }
`,
      }}
    />
  );
}
