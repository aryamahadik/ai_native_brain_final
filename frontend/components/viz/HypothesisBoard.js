'use client';

import { cleanLabel } from './vizTheme';
import './HypothesisBoard.css';

/** Hypothesis funnel — competing theories flowing to verdict. */
export default function HypothesisBoard({ data }) {
  const items = data.items || [];
  if (!items.length) return null;

  // PLAIN structured text — no colored badges / tinted cards / animation (it read as an "AI" UI widget).
  return (
    <div className="iviz-hyp-board">
      <div className="iviz-hyp-lane">
        {items.map((h) => (
          <div key={h.id} className="iviz-hyp-card">
            <div className="iviz-hyp-card-top">
              <span className="iviz-hyp-id">{h.id}</span>
              <span className="iviz-hyp-tag">{h.assessment.replace('_', ' ')}</span>
            </div>
            <p>{cleanLabel(h.statement)}</p>
          </div>
        ))}
      </div>
      {data.root_cause && (
        <div className="iviz-hyp-verdict">
          <div className="iviz-hyp-verdict-box">
            <span className="iviz-rc-label">Verdict</span>
            <p>{cleanLabel(data.root_cause)}</p>
            {data.confidence && <span className="iviz-conf">{data.confidence} confidence</span>}
          </div>
        </div>
      )}
    </div>
  );
}
