'use client';

import { useMemo, useState } from 'react';
import { cleanLabel, edgeLabel, fmtTime, intColor } from './vizTheme';
import './BlockFlowDiagram.css';

function layoutOrder(blocks, edges) {
  const byId = Object.fromEntries(blocks.map((b) => [b.id, b]));
  const incoming = new Set(edges.map((e) => e.to));
  const roots = blocks.filter((b) => !incoming.has(b.id)).map((b) => b.id);
  let order = [];
  if (roots.length) {
    const seen = new Set();
    const walk = (id) => {
      if (seen.has(id)) return;
      seen.add(id);
      order.push(id);
      edges.filter((e) => e.from === id).forEach((e) => walk(e.to));
    };
    roots.forEach(walk);
    blocks.forEach((b) => { if (!seen.has(b.id)) order.push(b.id); });
  } else {
    order = blocks.map((b) => b.id);
  }
  return order.filter((id) => byId[id]).map((id) => byId[id]);
}

export default function BlockFlowDiagram({ blocks = [], edges = [], onSelect, selectedId }) {
  const [hover, setHover] = useState(null);
  const order = useMemo(() => layoutOrder(blocks, edges), [blocks, edges]);
  const sel = selectedId || hover;

  const edgeByTarget = useMemo(() => {
    const m = {};
    edges.forEach((e) => { m[e.to] = e; });
    return m;
  }, [edges]);

  if (!blocks.length) return null;

  return (
    <div className="iviz-flow-stage">
      <div className="iviz-flow-scroll">
        <div className="iviz-flow-track">
          {order.map((b, i) => {
            const col = intColor(b.integration);
            const on = sel === b.id;
            const edge = edgeByTarget[b.id];
            return (
              <div
                key={b.id}
                className="iviz-flow-step"
                style={{ animation: `iviz-reveal var(--dur-3) var(--ease-out) both`, animationDelay: `${Math.min(i, 8) * 45}ms` }}
              >
                {i > 0 && (
                  <div className={`iviz-flow-connector${on || sel === order[i - 1]?.id ? ' iviz-flow-connector--on' : ''}`}>
                    <span className="iviz-flow-connector-line" />
                    {edge?.type && <span className="iviz-flow-connector-label">{edgeLabel(edge.type)}</span>}
                    <svg className="iviz-flow-connector-arrow ic" width="16" height="16" aria-hidden>
                      <use href="#i-arrow-right" />
                    </svg>
                  </div>
                )}
                <button
                  type="button"
                  className={`iviz-flow-node${on ? ' iviz-flow-node--on' : ''}`}
                  style={{ '--flow-accent': col }}
                  onMouseEnter={() => setHover(b.id)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => onSelect?.(b.id)}
                >
                  <span className="iviz-flow-node-ref">{b.ref || '·'}</span>
                  <span className="iviz-flow-node-int">{b.integration || b.node_type || 'record'}</span>
                  <span className="iviz-flow-node-title">{cleanLabel(b.label)}</span>
                  {b.time && <span className="iviz-flow-node-time">{fmtTime(b.time)}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
