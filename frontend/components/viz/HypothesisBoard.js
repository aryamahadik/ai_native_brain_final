'use client';

import { cleanLabel } from './vizTheme';

/** Hypothesis funnel — competing theories flowing to verdict. */
export default function HypothesisBoard({ data }) {
  const items = data.items || [];
  if (!items.length) return null;

  return (
    <div >
      <div >
        {items.map((h, i) => (
          <div
            key={h.id}
            
            
          >
            <div >
              <span >{h.id}</span>
              <span >{h.assessment.replace('_', ' ')}</span>
            </div>
            <p>{cleanLabel(h.statement)}</p>
          </div>
        ))}
      </div>
      {data.root_cause && (
        <div >
          <div  aria-hidden>↓</div>
          <div >
            <span  >
              <></>
              Verdict
            </span>
            <p>{cleanLabel(data.root_cause)}</p>
            {data.confidence && <span >{data.confidence} confidence</span>}
          </div>
        </div>
      )}
    </div>
  );
}
