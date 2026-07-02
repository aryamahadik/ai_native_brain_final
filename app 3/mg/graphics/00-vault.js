/* 00 · ISOMETRIC VAULT — workspace isolation
   Archetype: axonometric solid (open box) + point-cloud settle + orange footprint.
   Canonical reference: how to build an iso form from MG.iso() and reveal faces. */
MG.register(
  {
    slug: 'vault',
    eyebrow: 'Workspace isolation',
    title: ['Your data, sealed', 'in its own space.'],
    lead: 'Multi-tenant by design, single-tenant by experience. Every record lands inside one isolated vault with a boundary no neighbour can cross.',
    mechanism: 'Axonometric build · point-cloud settles · orange footprint draws',
  },
  (ctx) => {
    const { E, draw } = ctx, svg = ctx.svg;
    const o = { ox: 280, oy: 250, s: 30 }, W = 4.2, D = 4.2, Hh = 1.7;
    const P = (x, z) => ctx.iso(x, 0, z, o), Q = (x, z) => ctx.iso(x, Hh, z, o);

    // orange dashed footprint (expanded)
    const m = 0.5, f = [ctx.iso(-m, 0, -m, o), ctx.iso(W + m, 0, -m, o), ctx.iso(W + m, 0, D + m, o), ctx.iso(-m, 0, D + m, o)];
    const foot = E('polygon', { points: f.map((p) => p.join(',')).join(' '), fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.4, 'stroke-dasharray': '5 4', class: 'mg-rise' });
    foot.style.setProperty('--dl', '0.05s'); svg.appendChild(foot);

    const poly = (pts, fill, dl) => { const e = E('polygon', { points: pts.map((p) => p.join(',')).join(' '), fill, class: 'mg-rise' }); e.style.setProperty('--dl', dl + 's'); svg.appendChild(e); return e; };
    poly([P(W, 0), P(W, D), Q(W, D), Q(W, 0)], 'var(--form-dk)', 0.15);   // right-front wall
    poly([P(0, D), P(W, D), Q(W, D), Q(0, D)], 'var(--form-lit)', 0.22);  // left-front wall

    // light interior tray (top), inset
    const t = 0.18, tray = [ctx.iso(t, Hh, t, o), ctx.iso(W - t, Hh, t, o), ctx.iso(W - t, Hh, D - t, o), ctx.iso(t, Hh, D - t, o)];
    poly(tray, 'var(--surface)', 0.34);
    const rim = E('polygon', { points: tray.map((p) => p.join(',')).join(' '), fill: 'none', stroke: 'var(--line-soft)', 'stroke-width': 1, class: 'mg-rise' }); rim.style.setProperty('--dl', '0.34s'); svg.appendChild(rim);

    // point-cloud settling onto the tray
    ctx.scatter(svg, tray, { n: 22, seed: 7, orange: 0.2, baseDelay: 0.5, stepDelay: 0.045, reveal: 'mg-drop' });

    ctx.label(130, 100, 'WORKSPACE'); ctx.label(130, 113, 'ISOLATED', { dk: true });
    ctx.bracket(372, 400, '[22] CONTAINED');
  }
);
