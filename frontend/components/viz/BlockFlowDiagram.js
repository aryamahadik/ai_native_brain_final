'use client';

import { useMemo, useState } from 'react';
import { cleanLabel, edgeLabel, fmtTime, intColor } from './vizTheme';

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
    <div >
      <div >
        <div >
          {order.map((b, i) => {
            const col = intColor(b.integration);
            const on = sel === b.id;
            const edge = edgeByTarget[b.id];
            return (
              <div
                key={b.id}
                
                
              >
                {i > 0 && (
                  <div >
                    <span  />
                    {edge?.type && <span >{edgeLabel(edge.type)}</span>}
                    <></>
                  </div>
                )}
                <button
                  type="button"
                  
                  
                  onMouseEnter={() => setHover(b.id)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => onSelect?.(b.id)}
                >
                  <span >{b.ref || '·'}</span>
                  <span >{b.integration || b.node_type || 'record'}</span>
                  <span >{cleanLabel(b.label)}</span>
                  {b.time && <span >{fmtTime(b.time)}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
