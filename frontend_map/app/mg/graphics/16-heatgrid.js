/* 16 · ISO HEAT-FLOOR — analytics
   Archetype: 8x8 isometric tiled floor (rhombus cells); each cell carries an
   orange intensity; a diagonal sweep lights cells wave-by-wave revealing a hot
   cluster (the corroborated behavior). Axis mono labels (cohort x week). */
MG.register(
  {
    slug: 'heatgrid',
    eyebrow: 'Analytics',
    title: ['Behavior corroborates', 'the claim.'],
    lead: 'Usage data backs the signal. What people do confirms what they say.',
    mechanism: 'Iso grid heat-floor · cells light by intensity in a sweep',
  },
  (ctx) => {
    const { E } = ctx, svg = ctx.svg;
    const N = 8;
    const o = { ox: 280, oy: 104, s: 29 };
    const P = (x, z) => ctx.iso(x, 0, z, o);

    // ---- intensity field: a hot cluster (corroborated behavior) ----
    // rows = cohort (z, back->front), cols = week (x, left->right on grid).
    // hot centre at week ~5.5, cohort ~4.5 -> retained users acting in late weeks.
    const cx0 = 5.0, cz0 = 4.5;
    const field = [];
    let peak = 0;
    for (let z = 0; z < N; z++) {
      field[z] = [];
      for (let x = 0; x < N; x++) {
        const dx = (x + 0.5) - cx0, dz = (z + 0.5) - cz0;
        const d2 = (dx * dx) / 5.2 + (dz * dz) / 4.0;
        let v = Math.exp(-d2);                       // gaussian hot spot
        v += 0.10 * ctx.rng(9 + z * 13 + x * 7)();   // a little stable texture
        field[z][x] = v;
        if (v > peak) peak = v;
      }
    }

    // ---- floor base (whole 8x8 footprint, drawn dark, fades up first) ----
    const base = E('polygon', {
      points: [P(0, 0), P(N, 0), P(N, N), P(0, N)].map((p) => p.join(',')).join(' '),
      fill: 'var(--form)', class: 'mg-rise',
    });
    base.style.setProperty('--dl', '0.05s'); svg.appendChild(base);

    // ---- the cells: one rhombus per grid square ----
    // sweep order = diagonal (x+z): a wave that travels across the iso floor.
    const SWEEP_BASE = 320, SWEEP_STEP = 58;   // ms; wave front advances per diagonal
    const cells = [];
    let hotCount = 0;
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        const pts = [P(x, z), P(x + 1, z), P(x + 1, z + 1), P(x, z + 1)];
        const inten = field[z][x] / peak;            // 0..1
        const hot = inten > 0.62;
        if (hot) hotCount++;
        // resting cell: faint construction on the dark floor
        const cell = E('polygon', {
          points: pts.map((p) => p.join(',')).join(' '),
          fill: 'var(--form)',
          stroke: 'var(--on-dark-soft)',
          'stroke-width': 0.7,
          opacity: 1,
          style: { transition: 'fill .55s var(--ease)' },
        });
        svg.appendChild(cell);
        cells.push({ el: cell, x, z, inten, hot, wave: x + z });
      }
    }

    // grid frame (hairline edge round the whole floor) draws in over the base
    const frame = E('polygon', {
      points: [P(0, 0), P(N, 0), P(N, N), P(0, N)].map((p) => p.join(',')).join(' '),
      fill: 'none', stroke: 'var(--on-dark)', 'stroke-width': 1.1,
    });
    svg.appendChild(frame); ctx.draw(frame, 0.2);

    // ---- intensity colour ramp (orange, on the near-black floor) ----
    const ramp = (inten) => {
      if (inten < 0.18) return null;                         // stays dark (cold)
      const a = Math.min(1, 0.16 + inten * 0.95);            // alpha by intensity
      return `rgba(255,99,0,${a.toFixed(3)})`;
    };

    // ---- the sweep: each diagonal wave-front lights its cells by intensity ----
    cells.forEach((c) => {
      const t = SWEEP_BASE + c.wave * SWEEP_STEP;
      ctx.at(t, () => {
        const col = ramp(c.inten);
        if (col) c.el.setAttribute('fill', col);
      });
    });

    // ---- hot-cluster outline: traces around the corroborated region ----
    // bounding ring of the hottest contiguous block (week 4..7 x cohort 3..6)
    const hx0 = 4, hx1 = 7, hz0 = 3, hz1 = 6;
    const ring = [P(hx0, hz0), P(hx1, hz0), P(hx1, hz1), P(hx0, hz1)];
    const outline = E('polygon', {
      points: ring.map((p) => p.join(',')).join(' '),
      fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.8,
      class: 'mg-draw',
    });
    svg.appendChild(outline);
    // light up the cluster ring after the sweep has crossed it
    const ringDelay = (SWEEP_BASE + (hx1 + hz1) * SWEEP_STEP + 260) / 1000;
    ctx.draw(outline, ringDelay);

    // focal node + restrained halo at the cluster centroid
    const fc = P((hx0 + hx1) / 2, (hz0 + hz1) / 2);
    const halo = E('circle', { class: 'mg-halo', cx: fc[0], cy: fc[1], r: 9, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.3 });
    halo.style.setProperty('--dl', (ringDelay + 0.4) + 's'); svg.appendChild(halo);
    const node = E('circle', { class: 'mg-pop', cx: fc[0], cy: fc[1], r: 3.6, fill: 'var(--orange)' });
    node.style.setProperty('--dl', (ringDelay + 0.3) + 's'); svg.appendChild(node);

    // dashed leader → tooltip on the cluster (up-left into open space)
    const tx = fc[0] + 70, ty = fc[1] - 96;
    const lead = E('path', { d: `M ${fc[0]} ${fc[1]} L ${tx + 6} ${ty + 24}`, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.2, class: 'mg-lead' });
    lead.style.setProperty('--dl', (ringDelay + 0.45) + 's'); svg.appendChild(lead);
    ctx.tip(tx, ty, 'W5·W7 / RETAINED', 'CORROBORATED', { dl: ringDelay + 0.6, w: 140 });

    // ---- axis labels (mono) ----
    // WEEK runs along the top-right edge (increasing x); COHORT along top-left (increasing z).
    // week ticks: midpoints of x cells along the back edge (z=0), set just above the edge
    const wkLabels = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'];
    wkLabels.forEach((w, x) => {
      const p = P(x + 0.5, 0);
      ctx.label(p[0] + 4, p[1] - 8, w, { size: 7.5 });
    });
    // cohort ticks: midpoints of z cells along the left edge (x=0), set just outside the edge
    const chLabels = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8'];
    chLabels.forEach((c, z) => {
      const p = P(0, z + 0.5);
      ctx.label(p[0] - 26, p[1] - 6, c, { dk: true, size: 7.5, anchor: 'end' });
    });

    // axis names: seated outside the lower edges, kept clear of the box margins
    const wkEnd = P(N, N);          // bottom-right corner of floor
    ctx.label(wkEnd[0] + 14, wkEnd[1] - 30, 'WEEK', { anchor: 'start' });
    ctx.label(wkEnd[0] + 14, wkEnd[1] - 18, '0→8', { dk: true, anchor: 'start', size: 8 });
    const chEnd = P(N, N);
    ctx.label(chEnd[0] - 14, chEnd[1] - 30, 'COHORT', { dk: true, anchor: 'end' });
    ctx.label(chEnd[0] - 14, chEnd[1] - 18, 'C1→C8', { dk: true, anchor: 'end', size: 8 });

    // ---- header + bracket ----
    ctx.label(54, 54, 'BEHAVIOR HEAT-FLOOR');
    ctx.label(54, 67, 'USAGE · 8×8 · LAST 8 WK', { dk: true });
    ctx.bracket(370, 402, '[+34%] vs BASELINE');

    // count of lit cells in the cluster, tallied after the ring closes
    const cntNode = ctx.bracket(54, 402, '[0 HOT]');
    cntNode.textContent = '[0 HOT]';
    ctx.countUp(cntNode, hotCount, { delay: (ringDelay + 0.7) * 1000, dur: 620, prefix: '[', suffix: ' HOT]' });
  }
);
