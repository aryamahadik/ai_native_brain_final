/* 01 · WIREFRAME GLOBE — data residency
   Archetype: wireframe curved surface (sphere) drawn meridian-by-meridian, a node
   lands, a dashed leader extends to a tooltip. Canonical reference for draw-in. */
MG.register(
  {
    slug: 'globe',
    eyebrow: 'Data residency',
    title: ['Pinned to the region', 'you choose.'],
    lead: 'A wireframe of where your data can live. One node connects in the region you set, and it does not wander from it.',
    mechanism: 'Meridians draw → node lands → dashed leader + tooltip',
  },
  (ctx) => {
    const { E, draw } = ctx, svg = ctx.svg;
    const cx = 250, cy = 210, R = 150, sq = 0.34;
    const wire = (el, dl) => { el.setAttribute('fill', 'none'); el.setAttribute('stroke', 'var(--line)'); el.setAttribute('stroke-width', el.getAttribute('stroke-width') || 1); svg.appendChild(el); draw(el, dl); return el; };

    wire(E('circle', { cx, cy, r: R }), 0);                                       // silhouette
    [-58, -29, 0, 29, 58].forEach((deg, i) => {                                   // latitudes
      const ph = deg * Math.PI / 180, rl = R * Math.cos(ph), yc = cy - R * Math.sin(ph);
      wire(E('ellipse', { cx, cy: yc, rx: rl, ry: Math.max(2, rl * sq), 'stroke-width': deg === 0 ? 1.2 : 1 }), 0.15 + i * 0.08);
    });
    [18, 52, 86].forEach((deg, i) => {                                            // meridians
      wire(E('ellipse', { cx, cy, rx: R * Math.sin(deg * Math.PI / 180), ry: R }), 0.5 + i * 0.12);
    });
    wire(E('line', { x1: cx, y1: cy - R, x2: cx, y2: cy + R }), 0.5);             // central meridian

    // north-pole cap
    const cap = E('path', { d: `M ${cx - 30} ${cy - R + 8} A 30 ${30 * sq} 0 0 0 ${cx + 30} ${cy - R + 8} A 34 12 0 0 1 ${cx - 30} ${cy - R + 8} Z`, fill: 'var(--form)', class: 'mg-rise' });
    cap.style.setProperty('--dl', '0.9s'); svg.appendChild(cap);

    // node on the surface (front-right)
    const nx = cx + R * 0.5, ny = cy - R * 0.12;
    const halo = E('circle', { class: 'mg-halo', cx: nx, cy: ny, r: 9, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.3 }); halo.style.setProperty('--dl', '1.6s'); svg.appendChild(halo);
    const node = E('circle', { class: 'mg-pop', cx: nx, cy: ny, r: 4.5, fill: 'var(--orange)' }); node.style.setProperty('--dl', '1.5s'); svg.appendChild(node);

    // dashed leader → tooltip
    const tx = cx + R * 0.78, ty = cy - R * 0.62;
    const lead = E('path', { d: `M ${nx} ${ny} L ${tx - 6} ${ty + 14}`, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.2, class: 'mg-lead' }); lead.style.setProperty('--dl', '1.7s'); svg.appendChild(lead);
    ctx.tip(tx, ty, 'eu-west-1', 'CONNECTED', { dl: 1.9 });

    ctx.label(70, 80, 'RESIDENCY'); ctx.label(70, 372, '1 REGION · LOCKED', { dk: true });
  }
);
