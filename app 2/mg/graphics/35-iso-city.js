/* 35 · ISO CITY · portfolio
   Archetype: shared iso ground slab + five iso "blocks" (initiatives) arranged as a
   skyline, each rising to a height set by its impact value; the tallest is orange.
   Mechanism: the shared pipeline floor draws in, then the five blocks grow vertically
   (scaleY from their base) one-by-one to their value height, values count up on top. */
MG.register(
  {
    slug: 'iso-city',
    eyebrow: 'Portfolio',
    title: ['Five initiatives,', 'one source of truth.'],
    lead: 'A portfolio of initiatives, each measurable, all drawing from the same pipeline.',
    mechanism: 'Iso block "city" · blocks rise to heights by value',
  },
  (ctx) => {
    const { E, draw } = ctx, svg = ctx.svg;
    const o = { ox: 297.71, oy: 91.83, s: 51.14 };
    const P = (x, y, z) => ctx.iso(x, y, z, o);
    const pts = (arr) => arr.map((p) => p.join(',')).join(' ');

    // scoped vertical grow-up: scaleY 0 -> 1 from each block's base point
    const PFX = 'isc';
    const styleEl = E('style');
    styleEl.textContent =
      '.' + PFX + '-up{transform:scaleY(0);transition:transform .82s var(--ease) var(--dl,0s)}' +
      '.is-on .' + PFX + '-up{transform:scaleY(1)}';
    svg.appendChild(styleEl);

    // ---- shared foundation slab (the single pipeline / "one source of truth") ----
    const X0 = 0.0, X1 = 5.2, Z0 = 0.0, Z1 = 5.85;
    const slabTop = [P(X0, 0, Z0), P(X1, 0, Z0), P(X1, 0, Z1), P(X0, 0, Z1)];
    const slab = E('polygon', { points: pts(slabTop), fill: 'var(--surface)', stroke: 'var(--line-soft)', 'stroke-width': 1, class: 'mg-rise' });
    slab.style.setProperty('--dl', '0.05s'); svg.appendChild(slab);

    // slab thickness (two extruded front edges so the floor reads as a solid plate)
    const sd = 0.18;
    const edgeL = [P(X0, 0, Z1), P(X1, 0, Z1), P(X1, -sd, Z1), P(X0, -sd, Z1)];
    const edgeR = [P(X1, 0, Z0), P(X1, 0, Z1), P(X1, -sd, Z1), P(X1, -sd, Z0)];
    [[edgeL, 'var(--form-lit)'], [edgeR, 'var(--form-dk)']].forEach(([q, fill], i) => {
      const e = E('polygon', { points: pts(q), fill, class: 'mg-rise' });
      e.style.setProperty('--dl', (0.12 + i * 0.05) + 's'); svg.appendChild(e);
    });

    // shared grid on the slab (construction draw-in)
    for (let gx = 1; gx <= 5; gx++) {
      const a = P(gx, 0, Z0), b = P(gx, 0, Z1);
      const ln = E('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: 'var(--line-hair)', 'stroke-width': 1 });
      svg.appendChild(ln); draw(ln, 0.2 + gx * 0.035);
    }
    for (let gz = 1; gz <= 5; gz++) {
      const a = P(X0, 0, gz), b = P(X1, 0, gz);
      const ln = E('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: 'var(--line-hair)', 'stroke-width': 1 });
      svg.appendChild(ln); draw(ln, 0.24 + gz * 0.035);
    }

    // point-cloud living in the shared floor (the source-of-truth data feeding all blocks)
    ctx.scatter(svg, slabTop, { n: 30, seed: 35, orange: 0.13, rDot: 1.9, rOrange: 2.4, baseDelay: 0.42, stepDelay: 0.025, reveal: 'mg-drop' });

    // ---- the five initiatives (skyline) ----
    // footprint x0..x1, z0..z1 · h grid-height (∝ impact) · val impact pts · key label
    const blocks = [
      { x0: 0.30, x1: 1.45, z0: 0.30, z1: 1.45, h: 1.20, val: 31, key: 'ONBOARDING' },
      { x0: 2.95, x1: 4.10, z0: 0.30, z1: 1.45, h: 1.55, val: 42, key: 'SUPPORT' },
      { x0: 1.10, x1: 2.25, z0: 2.35, z1: 3.50, h: 2.00, val: 54, key: 'PRICING' },
      { x0: 3.75, x1: 4.90, z0: 2.35, z1: 3.50, h: 2.50, val: 67, key: 'RETENTION' },
      { x0: 0.55, x1: 2.40, z0: 4.40, z1: 5.55, h: 3.20, val: 88, key: 'ACTIVATION' },
    ];
    // painter order: furthest back (smallest x+z) drawn first
    const order = blocks
      .map((b, i) => ({ i, sum: (b.x0 + b.x1) / 2 + (b.z0 + b.z1) / 2 }))
      .sort((a, b) => a.sum - b.sum)
      .map((r) => r.i);

    const beat0 = 0.95, beatStep = 0.27;
    const tags = [];   // [textNode, value]

    order.forEach((bi, k) => {
      const b = blocks[bi];
      const hero = b.key === 'ACTIVATION';
      const dl = beat0 + k * beatStep;

      // --- the rising solid ---
      const g = E('g', { class: PFX + '-up' });
      const base = P((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2);
      g.style.transformOrigin = base[0] + 'px ' + base[1] + 'px';
      g.style.setProperty('--dl', dl + 's');

      const litFill = hero ? 'var(--orange)' : 'var(--form-lit)';
      const dkFill = hero ? 'var(--orange)' : 'var(--form-dk)';
      const topFill = hero ? 'var(--orange-2)' : 'var(--form)';
      const stk = hero ? 'none' : 'var(--line-soft)';

      const wallL = [P(b.x0, 0, b.z1), P(b.x1, 0, b.z1), P(b.x1, b.h, b.z1), P(b.x0, b.h, b.z1)];   // left-front face
      const wallR = [P(b.x1, 0, b.z0), P(b.x1, 0, b.z1), P(b.x1, b.h, b.z1), P(b.x1, b.h, b.z0)];   // right-front face
      const top = [P(b.x0, b.h, b.z0), P(b.x1, b.h, b.z0), P(b.x1, b.h, b.z1), P(b.x0, b.h, b.z1)]; // top face

      g.appendChild(E('polygon', { points: pts(wallL), fill: litFill, stroke: stk, 'stroke-width': 0.8 }));
      g.appendChild(E('polygon', { points: pts(wallR), fill: dkFill, stroke: stk, 'stroke-width': 0.8 }));
      g.appendChild(E('polygon', { points: pts(top), fill: topFill, stroke: hero ? 'var(--orange-2)' : 'var(--line-soft)', 'stroke-width': 1 }));
      if (hero) g.appendChild(E('polygon', { points: pts(top), fill: 'none', stroke: 'var(--paper)', 'stroke-width': 1, opacity: 0.5 }));
      svg.appendChild(g);

      // --- name label on the left-front face (slides in after the block lands) ---
      const lw = wallL;
      const lcx = (lw[0][0] + lw[1][0] + lw[2][0] + lw[3][0]) / 4;
      const lcy = (lw[0][1] + lw[1][1] + lw[2][1] + lw[3][1]) / 4;
      const nameG = E('g', { class: 'mg-slide' });
      nameG.style.setProperty('--dl', (dl + 0.5) + 's');
      nameG.appendChild(E('text', { x: lcx, y: lcy + 3, 'text-anchor': 'middle', class: 'mg-lab mg-lab-on-dark', 'font-size': 8.5 }, b.key));
      svg.appendChild(nameG);

      // --- value tag above the top (count-up) ---
      const topC = P((b.x0 + b.x1) / 2, b.h, (b.z0 + b.z1) / 2);
      const tagG = E('g', { class: 'mg-slide' });
      tagG.style.setProperty('--dl', (dl + 0.55) + 's');
      const vn = E('text', { x: topC[0], y: topC[1] - 11, 'text-anchor': 'middle', class: hero ? 'mg-bracket' : 'mg-val', 'font-size': hero ? 12.5 : 11 }, '+0' + (hero ? ' PTS' : ''));
      tagG.appendChild(vn);
      svg.appendChild(tagG);
      tags.push([vn, b.val, hero]);
    });

    // count the impact values up as each block settles (same delay sequence as the rise)
    tags.forEach(([n, v, hero], k) => {
      ctx.countUp(n, v, { delay: (beat0 + k * beatStep + 0.55) * 1000, dur: 520, prefix: '+', suffix: hero ? ' PTS' : '' });
    });

    // hero halo on the tallest initiative (ACTIVATION) · the single continuous mark
    const heroTop = P((0.55 + 2.40) / 2, 3.20, (4.40 + 5.55) / 2);
    const halo = E('circle', { class: 'mg-halo', cx: heroTop[0], cy: heroTop[1] - 11, r: 14, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.3 });
    halo.style.setProperty('--dl', (beat0 + 4 * beatStep + 0.7) + 's'); svg.appendChild(halo);

    // ---- frame labels ----
    ctx.label(36, 56, 'PORTFOLIO');
    ctx.label(36, 69, 'ONE PIPELINE', { dk: true });
    ctx.label(36, 396, 'HEIGHT = PIPELINE LIFT', { dk: true });
    ctx.bracket(366, 396, '[5] INITIATIVES · 1 TRUTH');
  }
);
