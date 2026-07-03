'use client';

import CiteChip from '../CiteChip';
import Icon from '@/components/atmos-ui/Icon';
import { cleanLabel } from '@/components/viz/vizTheme';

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
    <div className="row gap3" style={{ flexWrap: 'wrap', marginTop: 'var(--s-2)' }}>
      {entries.map(([key, value]) => {
        const v = detailValue(key, value);
        if (v === null) return null;
        return (
          <span key={key} className="mono" style={{ fontSize: 'var(--t-2xs)', color: 'var(--ink-3)' }}>
            <span className="faint">{detailLabel(key)} </span>
            <span className="strong">{v}</span>
          </span>
        );
      })}
    </div>
  );
}

const SEVERITY_COLOR = { warn: 'var(--warning, var(--warn))', info: 'var(--ink-3)' };

function CaveatCard({ card, onOpenCitation }) {
  const severity = card?.severity === 'info' ? 'info' : 'warn';
  const isCausal = card?.kind === 'causal';
  const iconName = severity === 'warn' ? 'flag' : 'help';

  const title = cleanLabel(card?.title);
  const body = cleanLabel(card?.body);
  const citations = Array.isArray(card?.citations) ? card.citations.filter(Boolean) : [];

  return (
    <div
      className="callout"
      data-severity={severity}
      data-causal={isCausal ? 'true' : undefined}
      style={isCausal ? { borderColor: 'var(--hairline-strong)' } : undefined}
    >
      <span style={{ color: SEVERITY_COLOR[severity], flex: 'none' }}>
        <Icon name={iconName} size={16} />
      </span>
      <div className="col gap1" style={{ minWidth: 0 }}>
        {isCausal ? (
          <span className="mono faint" style={{ fontSize: 'var(--t-2xs)', textTransform: 'uppercase', letterSpacing: '.06em' }}>Causality note</span>
        ) : null}
        {title ? <p className="strong" style={{ margin: 0, fontSize: 'var(--t-sm)' }}>{title}</p> : null}
        {body ? <p style={{ margin: 0, fontSize: 'var(--t-sm)', color: 'var(--ink-2)', lineHeight: 1.6 }}>{body}</p> : null}

        <CardDetail detail={card?.detail} />

        {citations.length ? (
          <div className="row gap2" style={{ flexWrap: 'wrap', marginTop: 'var(--s-1)' }}>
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
    <div>
      <div className="col gap3">
        {ordered.map((card, i) => (
          <CaveatCard
            key={card?.id || `caveat-${i}`}
            card={card}
            onOpenCitation={onOpenCitation}
          />
        ))}
      </div>

      {/* block-level citations (distinct from any per-card ones) — closed
          with the shared footer hairline so this honesty block ends exactly
          like the report's other "end of block" moments. */}
      {citations.length ? (
        <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap', marginTop: 'var(--s-3)', paddingTop: 'var(--s-2)', borderTop: '1px solid var(--hairline)' }}>
          <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>Sources</span>
          {citations.map((ref, i) => (
            <CiteChip key={`block-${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
