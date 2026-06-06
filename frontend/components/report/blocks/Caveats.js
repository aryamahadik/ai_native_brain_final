'use client';

import CiteChip from '../CiteChip';
import { cleanLabel } from '@/components/viz/vizTheme';

/* ───────────────────────────────────────────────────────────────
   Caveats — the honesty block. Renders block.cards as warning cards:
   severity "warn"  → amber (warning) left border + soft tint
   severity "info"  → neutral hairline + sunken tint
   The causal caveat (card.kind === "causal") is the most prominent —
   it's the mandatory "this is correlation, not entailment" note.
   Amber, never red: honest, not alarming. Apple tokens only.
   report.css belongs to the LEAD, so this block self-styles inline
   off the design tokens; a tiny scoped <style> carries only the
   reveal keyframe + its reduced-motion guard.
   ─────────────────────────────────────────────────────────────── */

/* Shared sprite icon (#i-*) with a graceful no-op fallback. */
function Icon({ name, size = 15, color }) {
  if (!name) return null;
  return (
    <svg
      aria-hidden="true"
      style={{ width: size, height: size, flex: 'none', color }}
    >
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
   keys actually present render; nothing is fabricated. */
function CardDetail({ detail }) {
  if (!detail || typeof detail !== 'object') return null;
  const entries = Object.entries(detail).filter(
    ([, v]) => v !== null && v !== undefined && v !== '',
  );
  if (!entries.length) return null;
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'var(--s-1)',
        marginTop: 'var(--s-2)',
      }}
    >
      {entries.map(([key, value]) => {
        const v = detailValue(key, value);
        if (v === null) return null;
        return (
          <span
            key={key}
            style={{
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: 5,
              height: 20,
              padding: '0 8px',
              borderRadius: 'var(--r-pill)',
              background: 'var(--sunken)',
              border: '1px solid var(--hairline)',
              fontSize: 'var(--t-2xs)',
              color: 'var(--ink-3)',
              letterSpacing: '-0.003em',
            }}
          >
            <span style={{ textTransform: 'capitalize' }}>{detailLabel(key)}</span>
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontFeatureSettings: "'tnum'",
                fontWeight: 600,
                color: 'var(--ink-2)',
              }}
            >
              {v}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/* One caveat card. `warn` = amber rail + tint; `info` = neutral. The
   causal card gets the strongest emphasis (heavier rail, eyebrow). */
function CaveatCard({ card, index, onOpenCitation }) {
  const severity = card?.severity === 'info' ? 'info' : 'warn';
  const isCausal = card?.kind === 'causal';
  const isWarn = severity === 'warn';

  // Amber for warn, neutral hairline for info. Never red — honest, not alarming.
  const railColor = isWarn ? 'var(--warning)' : 'var(--hairline-strong)';
  const tint = isWarn
    ? 'color-mix(in srgb, var(--warning-weak) 60%, var(--pearl))'
    : 'var(--pearl)';
  const iconColor = isWarn ? 'var(--warning)' : 'var(--ink-3)';
  const iconName = isWarn ? 'warn' : 'info';

  const title = cleanLabel(card?.title);
  const body = cleanLabel(card?.body);
  const citations = Array.isArray(card?.citations) ? card.citations : [];

  return (
    <div
      className="rb-caveat-card"
      data-severity={severity}
      data-causal={isCausal ? 'true' : undefined}
      style={{
        position: 'relative',
        padding: isCausal
          ? 'var(--s-4) var(--s-4) var(--s-4) var(--s-5)'
          : 'var(--s-3) var(--s-4) var(--s-3) var(--s-5)',
        borderRadius: 'var(--r-md)',
        background: tint,
        border: '1px solid var(--hairline)',
        borderLeft: `${isCausal ? 3 : 2}px solid ${railColor}`,
        // staggered settle; the scoped <style> below guards reduced-motion
        animationDelay: `${Math.min(index * 60, 360)}ms`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--s-2)' }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginTop: 1,
          }}
        >
          <Icon name={iconName} size={isCausal ? 17 : 15} color={iconColor} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          {isCausal ? (
            <span
              style={{
                display: 'block',
                fontSize: 'var(--t-2xs)',
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                color: 'var(--warning)',
                marginBottom: 2,
              }}
            >
              Causality note
            </span>
          ) : null}
          {title ? (
            <p
              style={{
                margin: 0,
                fontSize: isCausal ? 'var(--t-body)' : 'var(--t-sm)',
                fontWeight: 600,
                letterSpacing: '-0.01em',
                color: 'var(--ink)',
              }}
            >
              {title}
            </p>
          ) : null}
          {body ? (
            <p
              style={{
                margin: title ? 'var(--s-1) 0 0' : 0,
                fontSize: 'var(--t-sm)',
                lineHeight: 1.55,
                color: 'var(--ink-2)',
                letterSpacing: '-0.005em',
                maxWidth: '72ch',
              }}
            >
              {body}
            </p>
          ) : null}

          <CardDetail detail={card?.detail} />

          {citations.length ? (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 'var(--s-1)',
                marginTop: 'var(--s-2)',
              }}
            >
              {citations.map((ref, i) => (
                <CiteChip key={`${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function Caveats({ block, onOpenCitation }) {
  const cards = Array.isArray(block?.cards) ? block.cards.filter(Boolean) : [];
  const citations = Array.isArray(block?.citations) ? block.citations : [];

  if (!cards.length) return null;

  // Causal caveat first (most prominent), the rest follow in spec order.
  const ordered = [...cards].sort((a, b) => {
    const ac = a?.kind === 'causal' ? 0 : 1;
    const bc = b?.kind === 'causal' ? 0 : 1;
    return ac - bc;
  });

  return (
    <div className="rb-caveats">
      {/* scoped: only the reveal keyframe + its reduced-motion guard */}
      <style>{`
        .rb-caveat-card {
          animation: rb-caveat-in var(--dur-3, .32s) var(--ease-out, ease) both;
        }
        @keyframes rb-caveat-in {
          from { opacity: 0; transform: translateY(8px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @media (prefers-reduced-motion: reduce) {
          .rb-caveat-card { animation: none; }
        }
      `}</style>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-2)',
        }}
      >
        {ordered.map((card, i) => (
          <CaveatCard
            key={card?.id || `caveat-${i}`}
            card={card}
            index={i}
            onOpenCitation={onOpenCitation}
          />
        ))}
      </div>

      {/* block-level citations (distinct from any per-card ones) */}
      {citations.length ? (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 'var(--s-1)',
            marginTop: 'var(--s-3)',
          }}
        >
          <span style={{ fontSize: 'var(--t-2xs)', color: 'var(--ink-4)' }}>Sources</span>
          {citations.map((ref, i) => (
            <CiteChip key={`block-${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
