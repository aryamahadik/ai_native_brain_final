'use client';

import CiteChip from '../CiteChip';
import { cleanLabel } from '@/components/viz/vizTheme';

/* ───────────────────────────────────────────────────────────────
   Caveats — the honesty block. Each caveat is an ACCENTED NOTE, not a
   bordered card: a LEFT accent + faint tint only (no full box).
     severity "warn"  → 2px amber (--warning) left-accent + --warning-weak tint
     severity "info"  → neutral hairline left-accent + pearl tint
   The causal caveat (card.kind === "causal") is the most prominent —
   the mandatory "this is correlation, not entailment" note (heavier
   3px accent + an eyebrow). Amber, never red: honest, not alarming.

   This LEFT-accent + weak tint is the ONE sanctioned accent in the
   report (semantic, used once here). Everything else coheres with the
   shared report design layer (report.css): title → .rb-title, body →
   .rb-body, the causality micro-eyebrow → .eyebrow, detail chips →
   .rb-pill, the closing "Sources" row → .rb-foot + .rb-foot-label, and
   citations → .rb-cite (via CiteChip). First-load motion → the shared
   .rb-rise. ALL look lives in the co-located <style jsx> under the
   .rb-caveat-* namespace — ZERO inline style objects; inline `style`
   is used ONLY for the one data-driven value (the per-card stagger
   delay). Apple design tokens only.
   ─────────────────────────────────────────────────────────────── */

/* Shared sprite icon (#i-*) with a graceful no-op fallback. Styling
   (size, color, layout) is owned by the scoped .rb-caveat-ic rule —
   color follows the card via currentColor, size via a data attribute. */
function Icon({ name }) {
  if (!name) return null;
  return (
    <svg className="rb-caveat-ic" aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}

/* Pretty label for a known detail key; unknown keys fall back to a
   de-snaked version so nothing is ever invented. */
const DETAIL_LABEL = {
  pass_rate: 'pass rate',
  root_cause_score: 'root-cause score',
  root_cause_entailed: 'root cause entailed',
  checked: 'claims checked',
  entailed: 'entailed',
};

function detailLabel(key) {
  return DETAIL_LABEL[key] || String(key || '').replace(/_/g, ' ');
}

/* Format a detail value: rates (0..1) → %, booleans → yes/no, small
   floats → fixed, everything else verbatim. */
function detailValue(key, value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') {
    if (key === 'pass_rate' || key.endsWith('_rate')) {
      return `${Math.round(value * 100)}%`;
    }
    if (key === 'root_cause_score') {
      return value < 0.01 ? value.toExponential(1) : value.toFixed(3);
    }
    if (Number.isInteger(value)) return String(value);
    return value.toFixed(2);
  }
  return cleanLabel(String(value));
}

/* The subtle detail strip (pass_rate, root_cause_score, …). Only the
   keys actually present render; nothing is fabricated. Each entry is a
   light label:value chip on the report's shared neutral pill shape
   (.rb-pill rb-pill--neutral) — it sits quietly on the accented note
   without competing with the body copy. */
function CardDetail({ detail }) {
  if (!detail || typeof detail !== 'object') return null;
  const entries = Object.entries(detail).filter(
    ([, v]) => v !== null && v !== undefined && v !== '',
  );
  if (!entries.length) return null;
  return (
    <div className="rb-caveat-detail">
      {entries.map(([key, value]) => {
        const v = detailValue(key, value);
        if (v === null) return null;
        return (
          <span key={key} className="rb-pill rb-pill--neutral rb-caveat-chip">
            <span className="rb-caveat-chip-key">{detailLabel(key)}</span>
            <span className="rb-mono rb-caveat-chip-val">{v}</span>
          </span>
        );
      })}
    </div>
  );
}

/* One caveat card. `warn` = amber rail + tint; `info` = neutral hairline
   rail + pearl. The causal card gets the strongest emphasis (heavier
   rail + an eyebrow) — all driven by data-attributes so the look lives
   in CSS, never inline. */
function CaveatCard({ card, index, onOpenCitation }) {
  const severity = card?.severity === 'info' ? 'info' : 'warn';
  const isCausal = card?.kind === 'causal';
  const iconName = severity === 'warn' ? 'warn' : 'info';

  const title = cleanLabel(card?.title);
  const body = cleanLabel(card?.body);
  const citations = Array.isArray(card?.citations) ? card.citations.filter(Boolean) : [];

  return (
    <div
      className="rb-caveat-card rb-rise"
      data-severity={severity}
      data-causal={isCausal ? 'true' : undefined}
      /* per-card stagger via the shared rise (reduced-motion guarded by
         the .rb-rise rule in report.css), capped so it never drifts.
         This is the ONE data-driven inline value the brief permits. */
      style={{ animationDelay: `${Math.min(index * 70, 420)}ms` }}
    >
      <Icon name={iconName} />
      <div className="rb-caveat-main">
        {isCausal ? (
          // a true micro-eyebrow (.eyebrow): uppercase --t-2xs label,
          // tinted to the card's amber so it stays semantically honest.
          <span className="eyebrow rb-caveat-eyebrow">Causality note</span>
        ) : null}
        {title ? <p className="rb-title rb-caveat-title">{title}</p> : null}
        {body ? <p className="rb-body rb-caveat-body">{body}</p> : null}

        <CardDetail detail={card?.detail} />

        {citations.length ? (
          <div className="rb-caveat-cites">
            {citations.map((ref, i) => (
              <CiteChip key={`${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function Caveats({ block, onOpenCitation }) {
  const cards = Array.isArray(block?.cards) ? block.cards.filter(Boolean) : [];
  const citations = Array.isArray(block?.citations) ? block.citations.filter(Boolean) : [];

  if (!cards.length) return null;

  // Causal caveat first (most prominent), the rest follow in spec order.
  const ordered = [...cards].sort((a, b) => {
    const ac = a?.kind === 'causal' ? 0 : 1;
    const bc = b?.kind === 'causal' ? 0 : 1;
    return ac - bc;
  });

  return (
    <div className="rb-caveats">
      {/* Scoped styles: only this block's bespoke needs — the LEFT-accent
          note frame (the ONE sanctioned accent, by severity), the icon,
          the detail-chip rhythm. ALL type/footer/chip vocabulary comes
          from the shared .rb-* layer (report.css); nothing here redefines
          it. Mirrors ProseBlock's co-located <style jsx>. */}
      <style jsx>{`
        .rb-caveats {
          display: flex;
          flex-direction: column;
          /* notes stack on whitespace — no dividers, no boxes; each note
             carries only its own left accent. Generous gap so each note
             reads as its own honest beat, not a jammed list. */
          gap: var(--s-3);
        }

        /* ── the accented note ─────────────────────────────────────
           A LEFT accent + faint tint, NOT a full box: no top/right/
           bottom border, asymmetric radius (square on the accent edge).
           Asymmetric padding (14px 18px, more left to clear the rail) keeps
           it from reading as a uniform card while giving the copy room. */
        .rb-caveat-card {
          position: relative;
          display: flex;
          align-items: flex-start;
          gap: var(--s-3);
          padding: var(--s-4) var(--s-4) var(--s-4) var(--s-5);
          border-radius: 0 var(--r-sm) var(--r-sm) 0;
          /* warn (default): the ONE sanctioned accent — 2px amber + a
             faint --warning-weak tint over pearl. */
          border-left: 2px solid var(--warning);
          background: color-mix(in srgb, var(--warning-weak) 60%, var(--pearl));
        }
        /* info: a quiet neutral hairline rail + plain pearl — NO amber,
           so the accent stays semantic (warnings only). */
        .rb-caveat-card[data-severity='info'] {
          border-left-color: var(--hairline-strong);
          background: var(--pearl);
        }
        /* causal: the most prominent note — a heavier 3px amber rail and
           a touch more air. Prominence comes from the eyebrow + rail,
           never a bigger title (siblings keep one title size). */
        .rb-caveat-card[data-causal='true'] {
          border-left-width: 3px;
          padding: var(--s-5) var(--s-4) var(--s-5) var(--s-5);
        }

        /* ── icon ──────────────────────────────────────────────────
           Inherits the card's accent via currentColor; nudged to sit on
           the title's baseline. Slightly larger on the causal note. */
        .rb-caveat-ic {
          width: 15px;
          height: 15px;
          flex: none;
          margin-top: 1px;
          color: var(--warning);
        }
        .rb-caveat-card[data-severity='info'] .rb-caveat-ic {
          color: var(--ink-3);
        }
        .rb-caveat-card[data-causal='true'] .rb-caveat-ic {
          width: 17px;
          height: 17px;
        }

        .rb-caveat-main {
          flex: 1;
          min-width: 0;
          display: flex;
          flex-direction: column;
        }

        /* the causality micro-eyebrow: keep the shared .eyebrow shape
           (uppercase --t-2xs/600) but tint it amber to match the note. */
        .rb-caveat-eyebrow {
          color: var(--warning);
          margin-bottom: var(--s-1);
        }
        /* the title already carries its own line-height; give the body a
           comfortable line of separation when both are present. */
        .rb-caveat-title + .rb-caveat-body {
          margin-top: 6px;
        }
        /* the note body reads relaxed in a narrow column. */
        .rb-caveat-body {
          line-height: 1.6;
        }

        /* ── detail chips ──────────────────────────────────────────
           A wrap row of neutral label:value pills under the body. */
        .rb-caveat-detail {
          display: flex;
          flex-wrap: wrap;
          gap: var(--s-1);
          margin-top: var(--s-2);
        }
        /* the chip sits on the shared .rb-pill shape; only baseline-align
           its two spans and let the value read a touch darker. */
        .rb-caveat-chip {
          align-items: baseline;
          font-weight: 500;
        }
        .rb-caveat-chip-key {
          text-transform: capitalize;
        }
        .rb-caveat-chip-val {
          font-weight: 600;
          color: var(--ink-2);
        }

        /* ── per-card citation chips ───────────────────────────────
           distinct from the block-level Sources row below. */
        .rb-caveat-cites {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: var(--s-1);
          margin-top: var(--s-2);
        }
      `}</style>

      {ordered.map((card, i) => (
        <CaveatCard
          key={card?.id || `caveat-${i}`}
          card={card}
          index={i}
          onOpenCitation={onOpenCitation}
        />
      ))}

      {/* block-level citations (distinct from any per-card ones) — closed
          with the shared .rb-foot hairline + .rb-foot-label so this honesty
          block ends exactly like the report's other "end of block" moments. */}
      {citations.length ? (
        <div className="rb-foot">
          <span className="rb-foot-label">Sources</span>
          {citations.map((ref, i) => (
            <CiteChip key={`block-${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
