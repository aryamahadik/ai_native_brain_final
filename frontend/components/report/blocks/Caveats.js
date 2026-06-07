'use client';

import CiteChip from '../CiteChip';
import { cleanLabel } from '@/components/viz/vizTheme';

/* ───────────────────────────────────────────────────────────────
   Caveats — the honesty block. Compact HAIRLINE-DIVIDED ROWS (no
   per-block cards, no left rails, no accent stripes, no tint boxes —
   per the redesign's hard rules). Each caveat is a quiet, DENSE row:
     • a small severity STATUS PILL (the shared .rb-pill family)
         warn → amber (--warning) pill;  info → neutral pill
     • the title (.rb-title) inline on the same line as the pill, then
       a compact body (.rb-body) + any detail chips + per-row cites.

   DENSITY: same-kind caveats (e.g. the two "Counter-evidence" cards)
   collapse into ONE labeled row with a tight sub-list (one pill +
   title, then a compact bulleted list of every grounded body + its
   cites) — never two repeated bloated cards, never a dropped fact.
   The causal note (card.kind === "causal") leads the list; its
   prominence comes from the amber warning pill alone (no extra
   eyebrow line — that just cost vertical space). Amber, never red:
   honest, not alarming.

   Cohesion comes ENTIRELY from the shared report layer (report.css):
   title → .rb-title, body → .rb-body, status + detail chips → .rb-pill,
   the closing "Sources" row → .rb-foot + .rb-foot-label, citations →
   .rb-cite (via CiteChip). First-load motion → the shared .rb-rise.
   The only co-located CSS is this block's compact row rhythm.

   STYLES: a single GLOBAL <style> namespaced under .rb-caveats (the
   RuledOut / ActionBar pattern). This block renders its rows through a
   CHILD component (CaveatRow); Next's per-component `<style jsx>`
   scoping does NOT reach a child component's elements, so a scoped block
   would leave the rows unstyled. The namespaced global rule reaches the
   children and the look stays entirely in CSS. Inline `style` is used
   ONLY for the one data-driven value (the per-row stagger delay).
   Apple tokens only. ─────────────────────────────────────────────── */

/* The severity status pill — the shared .rb-pill family, so it reads as the same
   chip as every confidence/status tag in the report. warn → amber; info →
   neutral. A short human label so the kind reads at a glance. */
const SEVERITY_PILL = {
  warn: { tone: 'warning', label: 'Caveat' },
  info: { tone: 'neutral', label: 'Note' },
};
/* a per-kind label refines the generic one when the kind is known. */
const KIND_PILL_LABEL = {
  causal: 'Causality',
  grounding: 'Grounding',
  missing_data: 'Missing data',
  counter_evidence: 'Counter-evidence',
};

function SeverityPill({ severity, kind }) {
  const s = SEVERITY_PILL[severity] || SEVERITY_PILL.warn;
  const label = KIND_PILL_LABEL[kind] || s.label;
  return <span className={`rb-pill rb-pill--${s.tone} rb-caveat-pill`}>{label}</span>;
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
   (.rb-pill rb-pill--neutral) — it sits quietly beside the body without
   competing with it. */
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

/* A row of per-item citation chips (used by both the single-card body and
   each entry of a grouped sub-list). */
function CiteRow({ citations, onOpenCitation }) {
  const list = Array.isArray(citations) ? citations.filter(Boolean) : [];
  if (!list.length) return null;
  return (
    <span className="rb-caveat-cites">
      {list.map((ref, i) => (
        <CiteChip key={`${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
      ))}
    </span>
  );
}

/* One caveat ROW. `cards` is a group of one-or-more same-kind caveats:
   a single status pill + title lead the head line (pill inline with the
   title, not stacked); then either ONE body, or — when the group has 2+
   members — a compact sub-list so repeated kinds never become repeated
   bloated cards. Detail chips + cites stay attached to their fact. The
   list draws the hairlines between rows; this row carries no box chrome. */
function CaveatRow({ cards, index, onOpenCitation }) {
  const lead = cards[0] || {};
  const severity = lead?.severity === 'info' ? 'info' : 'warn';
  const isCausal = lead?.kind === 'causal';
  const title = cleanLabel(lead?.title);

  // each member's grounded body + its own detail + cites (defensive ?.).
  const items = cards.map((c) => ({
    body: cleanLabel(c?.body),
    detail: c?.detail,
    citations: Array.isArray(c?.citations) ? c.citations.filter(Boolean) : [],
  }));
  const isGroup = items.length > 1;

  return (
    <div
      className="rb-caveat-row rb-rise"
      data-severity={severity}
      data-causal={isCausal ? 'true' : undefined}
      /* per-row stagger via the shared rise (reduced-motion guarded by the
         .rb-rise rule in report.css), capped so it never drifts. This is the ONE
         data-driven inline value the brief permits. */
      style={{ animationDelay: `${Math.min(index * 60, 360)}ms` }}
    >
      <div className="rb-caveat-head">
        <SeverityPill severity={severity} kind={lead?.kind} />
        {title ? <p className="rb-title rb-caveat-title">{title}</p> : null}
      </div>

      {isGroup ? (
        // grouped same-kind caveats → one tight sub-list; every grounded
        // body kept, each with its own cites/detail. No repeated pill/title.
        <ul className="rb-caveat-list">
          {items.map((it, i) =>
            it.body ? (
              <li key={i} className="rb-caveat-list-item">
                <span className="rb-body rb-caveat-body">{it.body}</span>
                <CardDetail detail={it.detail} />
                <CiteRow citations={it.citations} onOpenCitation={onOpenCitation} />
              </li>
            ) : null,
          )}
        </ul>
      ) : (
        // single caveat → body + detail + cites, no list chrome.
        <>
          {items[0]?.body ? (
            <p className="rb-body rb-caveat-body">{items[0].body}</p>
          ) : null}
          <CardDetail detail={items[0]?.detail} />
          <CiteRow citations={items[0]?.citations} onOpenCitation={onOpenCitation} />
        </>
      )}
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

  // Collapse same-kind caveats into ONE row (a tight sub-list) so repeated
  // kinds — the two "Counter-evidence" cards — never render as two bloated
  // repeated cards. Grouped by kind, first-seen order preserved; nothing dropped.
  const groups = [];
  const byKind = new Map();
  for (const card of ordered) {
    const key = card?.kind || `_${groups.length}`;
    if (byKind.has(key)) {
      byKind.get(key).push(card);
    } else {
      const g = [card];
      byKind.set(key, g);
      groups.push(g);
    }
  }

  return (
    <div className="rb-caveats">
      <CaveatStyles />

      {groups.map((group, i) => (
        <CaveatRow
          key={group[0]?.id || `caveat-${i}`}
          cards={group}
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

/* Co-located styles — Apple tokens only, a single GLOBAL <style> namespaced
   under .rb-caveats so the rules reach the CHILD CaveatRow's elements (a
   per-component `<style jsx>` would not — see the header note). ALL type /
   footer / chip vocabulary comes from the shared .rb-* layer (report.css);
   this owns ONLY this block's compact-row rhythm. NO cards, rails, tints or
   boxes (the redesign's hard rule) — cohesion is type + spacing + hairlines. */
function CaveatStyles() {
  return (
    <style
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{
        __html: `
/* rows divided by a single hairline — no boxes, no rails, no gaps-as-boxes.
   Mirrors the RuledOut list so the report's "list of beats" reads one way. */
.rb-caveats { display: flex; flex-direction: column; }

/* ── the caveat ROW ─────────────────────────────────────────────────
   A DENSE stacked row: the [pill · title] head line, then the body (or a
   grouped sub-list), detail chips, cites. Tight vertical padding (s-2) so
   rows are compact; the list draws the hairline between them. */
.rb-caveats .rb-caveat-row {
  display: flex;
  flex-direction: column;
  gap: var(--s-1);
  padding: var(--s-2) 0;
}
.rb-caveats .rb-caveat-row:first-child { padding-top: 0; }
.rb-caveats .rb-caveat-row + .rb-caveat-row { border-top: 1px solid var(--hairline); }

/* ── head line: the small status pill + the title, inline on one line ──
   The pill keeps its width beside a long, wrapping title; baseline-aligned. */
.rb-caveats .rb-caveat-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--s-1) var(--s-2);
}
.rb-caveats .rb-caveat-pill { flex: none; align-self: flex-start; }
/* the title sits beside the pill, wrapping in a narrow column rather than
   clipping; one title size across siblings (prominence is the amber pill,
   not size). Tight leading to keep multi-line titles compact. */
.rb-caveats .rb-caveat-title { flex: 1 1 12ch; min-width: 0; line-height: 1.3; overflow-wrap: anywhere; }

/* the note body reads in a narrow column, a touch tighter than the shared
   default so the honesty block stays dense without feeling cramped. Margin
   reset so a <p>'s default block margin never re-bloats the gap-based rhythm. */
.rb-caveats .rb-caveat-body { display: block; margin: 0; line-height: 1.45; }

/* ── grouped sub-list (same-kind caveats, e.g. two Counter-evidence) ──
   A compact bulleted list: one quiet hairline-tone marker, tight rows.
   Each item keeps its own body + detail + cites — nothing is dropped. */
.rb-caveats .rb-caveat-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--s-1);
}
.rb-caveats .rb-caveat-list-item {
  position: relative;
  padding-left: var(--s-3);
}
/* a small dot marker in the muted ink tone — quiet, not a bullet glyph. */
.rb-caveats .rb-caveat-list-item::before {
  content: '';
  position: absolute;
  left: 2px;
  top: 0.62em;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--ink-4);
}

/* ── detail chips ───────────────────────────────────────────────────
   A wrap row of neutral label:value pills under the body. Tight, hugs
   the body it qualifies. */
.rb-caveats .rb-caveat-detail { display: flex; flex-wrap: wrap; gap: var(--s-1); margin-top: var(--s-1); }
/* the chip sits on the shared .rb-pill shape; only baseline-align its two
   spans and let the value read a touch darker. */
.rb-caveats .rb-caveat-chip { align-items: baseline; font-weight: 500; }
.rb-caveats .rb-caveat-chip-key { text-transform: capitalize; }
.rb-caveats .rb-caveat-chip-val { font-weight: 600; color: var(--ink-2); }

/* ── per-item citation chips ────────────────────────────────────────
   distinct from the block-level Sources row below. inline-flex so a short
   cite list trails the body/detail without claiming its own block. */
.rb-caveats .rb-caveat-cites { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); margin-top: var(--s-1); }
`,
      }}
    />
  );
}
