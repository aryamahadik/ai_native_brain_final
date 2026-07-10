'use client';

import { useMemo, useState, useCallback } from 'react';
import DataBrandLogo from './DataBrandLogo';
import { pmTypeMeta } from './dataPmMeta';
import { glyphUrl, glyphTint } from '@/lib/kgGraphIcons';
import { ENTITY_COLORS, TYPE_RING } from '@/lib/kgGraphPalette';
import './validationGraph.css';

// PM node-type → creative glyph (mirrors the live canvas graph's type icons)
const PMTYPE_GLYPH = {
  entity: 'tabler:cube',
  topic: 'tabler:category',
  umbrella: 'tabler:stack-2',
  metric: 'tabler:chart-line',
  signal: 'tabler:antenna-bars-5',
};
// glyph tint must be a HEX (Iconify ?color= can't parse a CSS var) AND darkened — the SVG glyph tile
// (.data-valgraph-glyph) is LIGHT in both themes, so pale colours need ≥3:1 contrast against it.
function glyphHex(n) {
  return glyphTint(ENTITY_COLORS[n.entity_type] || TYPE_RING[n.pmType] || '#9aa0a6', true);
}

const W = 1000;
const H = 540;
const GRAPH_CAP = 110;

function nodeRadius(n) {
  return 7 + Math.min(18, (n.pmConns || 1) * 0.6);
}

function gClusters(N, keyOf, weightOf) {
  const groups = {};
  N.forEach((n) => {
    const k = keyOf(n) || '·';
    if (!groups[k]) groups[k] = [];
    groups[k].push(n);
  });
  const links = [];
  const hubs = [];
  Object.keys(groups).forEach((k) => {
    const g = groups[k];
    const hub = g.reduce((a, b) => (weightOf(b) > weightOf(a) ? b : a), g[0]);
    hubs.push(hub);
    g.forEach((n) => { if (n.id !== hub.id) links.push({ s: n, t: hub, rel: 'shared' }); });
  });
  hubs.sort((a, b) => weightOf(b) - weightOf(a));
  for (let h = 1; h < hubs.length; h++) links.push({ s: hubs[h], t: hubs[0], rel: 'backbone' });
  return links;
}

function gLayout(N, links, radFn) {
  for (let it = 0; it < 320; it++) {
    for (let a = 0; a < N.length; a++) {
      for (let b = a + 1; b < N.length; b++) {
        const p = N[a], q = N[b];
        const dx = p.x - q.x, dy = p.y - q.y;
        const d2 = dx * dx + dy * dy || 1;
        const d = Math.sqrt(d2);
        const rep = 5200 / d2;
        const fx = (dx / d) * rep, fy = (dy / d) * rep;
        p.vx += fx; p.vy += fy;
        q.vx -= fx; q.vy -= fy;
        const md = radFn(p) + radFn(q) + 10;
        if (d < md) {
          const pu = (md - d) * 0.5;
          p.vx += (dx / d) * pu; p.vy += (dy / d) * pu;
          q.vx -= (dx / d) * pu; q.vy -= (dy / d) * pu;
        }
      }
    }
    links.forEach((l) => {
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const tg = l.rel === 'backbone' ? 180 : 86;
      const f = (d - tg) * 0.04;
      l.s.vx += (dx / d) * f; l.s.vy += (dy / d) * f;
      l.t.vx -= (dx / d) * f; l.t.vy -= (dy / d) * f;
    });
    N.forEach((n) => {
      n.vx += (W / 2 - n.x) * 0.009;
      n.vy += (H / 2 - n.y) * 0.009;
      n.vx *= 0.82; n.vy *= 0.82;
      n.x += n.vx; n.y += n.vy;
      n.x = Math.max(70, Math.min(W - 70, n.x));
      n.y = Math.max(40, Math.min(H - 40, n.y));
    });
  }
}

function shortLabel(s, n = 22) {
  const t = (s || '').replace(/\*\*/g, '').trim();
  if (t.length <= n) return t;
  return `${t.slice(0, n - 1)}…`;
}

export default function ValidationGraph({ nodes, onNodeClick, selectedId }) {
  const [hoverId, setHoverId] = useState(null);

  const layout = useMemo(() => {
    const list = (nodes || []).slice(0, GRAPH_CAP);
    if (!list.length) return { N: [], links: [], empty: true };

    const N = list.map((n, i) => {
      const a = (i / list.length) * Math.PI * 2;
      return {
        ...n,
        x: W / 2 + Math.cos(a) * 200,
        y: H / 2 + Math.sin(a) * 200,
        vx: 0,
        vy: 0,
      };
    });
    const links = gClusters(N, (n) => n.pmSource, (n) => n.pmConns);
    gLayout(N, links, nodeRadius);
    return { N, links, empty: false };
  }, [nodes]);

  const focusId = hoverId || selectedId;

  const handleClick = useCallback((n) => {
    onNodeClick?.(n);
  }, [onNodeClick]);

  if (layout.empty) {
    return (
      <div className="data-valgraph-empty">
        <svg className="ic data-valgraph-empty-ico" aria-hidden="true"><use href="#i-share" /></svg>
        <p>No nodes match these filters.</p>
        <p className="data-valgraph-empty-hint">The graph shares the table’s filters — clear one to see nodes.</p>
      </div>
    );
  }

  return (
    <div className="data-valgraph-shell">
      <svg
        className="data-valgraph-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Validation knowledge graph"
      >
        {layout.links.map((l, i) => {
          const active = focusId && (l.s.id === focusId || l.t.id === focusId);
          return (
            <line
              key={i}
              x1={l.s.x}
              y1={l.s.y}
              x2={l.t.x}
              y2={l.t.y}
              className={`data-valgraph-edge${l.rel === 'backbone' ? ' data-valgraph-edge--backbone' : ''}${active ? ' data-valgraph-edge--active' : ''}`}
            />
          );
        })}
        {layout.N.map((n) => {
          const r = nodeRadius(n);
          const ty = pmTypeMeta(n.pmType);
          const ring = ty[2];
          const d = r * 2;
          const fx = n.x - r;
          const fy = n.y - r;
          const isFocus = focusId === n.id;
          const dim = focusId && !isFocus && !layout.links.some((l) =>
            (l.s.id === focusId && l.t.id === n.id) || (l.t.id === focusId && l.s.id === n.id));
          return (
            <g
              key={n.id}
              className={`data-valgraph-node${isFocus ? ' data-valgraph-node--focus' : ''}${dim ? ' data-valgraph-node--dim' : ''}`}
              onClick={() => handleClick(n)}
              onMouseEnter={() => setHoverId(n.id)}
              onMouseLeave={() => setHoverId(null)}
              style={{ cursor: 'pointer' }}
            >
              <circle
                cx={n.x}
                cy={n.y}
                r={r + 2}
                fill="var(--canvas)"
                stroke={ring}
                strokeWidth={2.4}
              />
              <foreignObject x={fx} y={fy} width={d} height={d} style={{ pointerEvents: 'none' }}>
                <div
                  xmlns="http://www.w3.org/1999/xhtml"
                  className="data-valgraph-glyph"
                  style={{ width: d, height: d }}
                >
                  {n.pmType === 'signal' ? (
                    <DataBrandLogo
                      name={n.pmSource}
                      slug={n.pmSourceSlug}
                      size={Math.round(r * 1.5)}
                    />
                  ) : (
                    <img
                      className="data-valgraph-glyph-ic"
                      src={glyphUrl(PMTYPE_GLYPH[n.pmType] || 'tabler:circle-dot', glyphHex(n), 64)}
                      width={Math.round(r * 1.3)}
                      height={Math.round(r * 1.3)}
                      alt=""
                    />
                  )}
                </div>
              </foreignObject>
              <text
                x={n.x}
                y={n.y + r + 12}
                textAnchor="middle"
                className="data-valgraph-label"
              >
                {shortLabel(n.label)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="data-valgraph-legend">
        {['entity', 'signal', 'topic', 'umbrella', 'metric'].map((t) => {
          const meta = pmTypeMeta(t);
          return (
            <span key={t} className="data-valgraph-legend-item">
              <img
                className="data-valgraph-legend-ic"
                src={glyphUrl(PMTYPE_GLYPH[t] || 'tabler:circle-dot', glyphTint(TYPE_RING[t] || '#9aa0a6', true), 64)}
                width={12}
                height={12}
                alt=""
              />
              {meta[1]}
            </span>
          );
        })}
        <span className="data-valgraph-legend-caption">size = connections · edges = shared source</span>
      </div>
    </div>
  );
}
