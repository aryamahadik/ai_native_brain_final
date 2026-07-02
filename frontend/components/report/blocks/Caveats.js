'use client';

import CiteChip from '../CiteChip';
import { cleanLabel } from '@/components/viz/vizTheme';


function Icon({ name }) {
  if (!name) return null;
  return (
    <></>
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

function CardDetail({ detail }) {
  if (!detail || typeof detail !== 'object') return null;
  const entries = Object.entries(detail).filter(
    ([, v]) => v !== null && v !== undefined && v !== '',
  );
  if (!entries.length) return null;
  return (
    <div >
      {entries.map(([key, value]) => {
        const v = detailValue(key, value);
        if (v === null) return null;
        return (
          <span key={key} >
            <span >{detailLabel(key)}</span>
            <span >{v}</span>
          </span>
        );
      })}
    </div>
  );
}

function CaveatCard({ card, index, onOpenCitation }) {
  const severity = card?.severity === 'info' ? 'info' : 'warn';
  const isCausal = card?.kind === 'causal';
  const iconName = severity === 'warn' ? 'warn' : 'info';

  const title = cleanLabel(card?.title);
  const body = cleanLabel(card?.body);
  const citations = Array.isArray(card?.citations) ? card.citations.filter(Boolean) : [];

  return (
    <div
      
      data-severity={severity}
      data-causal={isCausal ? 'true' : undefined}
      
    >
      <Icon name={iconName} />
      <div >
        {isCausal ? (
          <span >Causality note</span>
        ) : null}
        {title ? <p >{title}</p> : null}
        {body ? <p >{body}</p> : null}

        <CardDetail detail={card?.detail} />

        {citations.length ? (
          <div >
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
    <div >
      {/* Scoped styles: only this block's bespoke needs — the LEFT-accent
          note frame (the ONE sanctioned accent, by severity), the icon,
          the detail-chip rhythm. ALL type/footer/chip vocabulary comes
          from the shared .rb-* layer (report.css); nothing here redefines
          it. Mirrors ProseBlock's co-located <style jsx>. */}
      <></>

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
        <div >
          <span >Sources</span>
          {citations.map((ref, i) => (
            <CiteChip key={`block-${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
