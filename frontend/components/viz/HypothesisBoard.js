'use client';

import { cleanLabel } from './vizTheme';
import './HypothesisBoard.css';

/** Hypothesis funnel — competing theories flowing to verdict. */
export default function HypothesisBoard({ data }) {
  const items = data.items || [];
  if (!items.length) return null;

  return (
    <div className="iviz-hyp-board">
      <div className="iviz-hyp-lane">
        {items.map((h, i) => (
          <div
            key={h.id}
            className={`iviz-hyp-card iviz-hyp-card--${h.assessment}${h.is_primary ? ' iviz-hyp-card--primary' : ''}`}
            style={{ animation: `iviz-reveal var(--dur-3) var(--ease-out) both`, animationDelay: `${Math.min(i, 8) * 45}ms` }}
          >
            <div className="iviz-hyp-card-top">
              <span className="iviz-hyp-id">{h.id}</span>
              <span className={`iviz-hyp-tag iviz-hyp-tag--${h.assessment}`}>{h.assessment.replace('_', ' ')}</span>
            </div>
            <p>{cleanLabel(h.statement)}</p>
          </div>
        ))}
      </div>
      {data.root_cause && (
        <div className="iviz-hyp-verdict">
          <div className="iviz-hyp-verdict-arrow" aria-hidden>↓</div>
          <div className="iviz-hyp-verdict-box">
            <span className="iviz-rc-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s-1)' }}>
              <svg className="ic" width="13" height="13" aria-hidden><use href="#i-target" /></svg>
              Verdict
            </span>
            <p>{cleanLabel(data.root_cause)}</p>
            {data.confidence && <span className={`iviz-conf iviz-conf--${data.confidence}`}>{data.confidence} confidence</span>}
          </div>
        </div>
      )}
    </div>
  );
}
