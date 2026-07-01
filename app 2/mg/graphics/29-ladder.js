/* 29 · VALIDATION LADDER · validation
   Archetype: isometric step ladder (4 stepped slabs) + climbing marker + a
   vertical confidence gauge. Mechanism: rungs stack upward one-by-one, an orange
   marker climbs rung to rung, the confidence fill rises and counts 40 → 85%. */
MG.register(
  {
    slug: 'ladder',
    eyebrow: 'Validation',
    title: ['Confidence climbs', 'as evidence stacks.'],
    lead: 'Each corroborating source adds a rung. The hypothesis rises toward certainty.',
    mechanism: 'Rising step ladder · evidence rungs stack upward, a marker climbs',
  },
  (ctx) => {
    const { E, draw } = ctx, svg = ctx.svg;

    /* ---- isometric staircase ------------------------------------------- */
    const o = { ox: 130, oy: 300, s: 37 };
    const run = 1.5, rise = 1.5, Dz = 2.7, treadX = 1.5, th = 0.36, N = 4;
    const I = (x, y, z) => ctx.iso(x, y, z, o);
    const ptsStr = (arr) => arr.map((p) => p.join(',')).join(' ');

    const SRC = ['SUPPORT', 'ANALYTICS', 'REVENUE', 'DEPLOYS'];
    const PCT = [40, 55, 70, 85];

    const steps = [];
    for (let n = 0; n < N; n++) {
      const x0 = n * run, x1 = x0 + treadX, yT = (n + 1) * rise, yBot = yT - th, yPrev = n * rise;
      steps.push({
        top: [I(x0, yT, 0), I(x1, yT, 0), I(x1, yT, Dz), I(x0, yT, Dz)],
        front: [I(x0, yT, 0), I(x1, yT, 0), I(x1, yBot, 0), I(x0, yBot, 0)],
        side: [I(x1, yT, 0), I(x1, yT, Dz), I(x1, yBot, Dz), I(x1, yBot, 0)],
        riser: [I(x0, yBot, 0), I(x1, yBot, 0), I(x1, yPrev, 0), I(x0, yPrev, 0)],
        riserSide: [I(x1, yBot, 0), I(x1, yBot, Dz), I(x1, yPrev, Dz), I(x1, yPrev, 0)],
        marker: I((x0 + x1) / 2, yT, Dz * 0.5),
        sideLbl: I(x1, yBot, Dz),
        treadBackL: I(x0, yT, Dz),
      });
    }

    // ground baseline (subtle, draws first under the stair)
    const base = E('line', { x1: 40, y1: 348, x2: 322, y2: 348, stroke: 'var(--line-hair)', 'stroke-width': 1 });
    svg.appendChild(base); draw(base, 0);

    // build each step as a group, revealed one-by-one
    const poly = (g, pts, fill, stroke) => g.appendChild(E('polygon', { points: ptsStr(pts), fill, stroke: stroke || 'none', 'stroke-width': stroke ? 1 : 0 }));
    steps.forEach((s, n) => {
      const g = E('g', { class: 'mg-rise' });
      g.style.setProperty('--dl', (0.25 + n * 0.34) + 's');
      poly(g, s.riser, 'var(--form)');                       // vertical support under nose
      poly(g, s.riserSide, 'var(--form-dk)');
      poly(g, s.front, 'var(--form-lit)');                   // slab front
      poly(g, s.side, 'var(--form-dk)');                     // slab right side
      poly(g, s.top, 'var(--surface)', 'var(--line-soft)');  // tread
      svg.appendChild(g);

      // source label on the tread, plus a per-rung increment bracket
      g.appendChild(E('text', { class: 'mg-lab', x: s.sideLbl[0] + 8, y: s.sideLbl[1] + 4 }, SRC[n]));
      g.appendChild(E('text', { class: 'mg-lab mg-lab-dk', x: s.sideLbl[0] + 8, y: s.sideLbl[1] + 16 }, '+' + (n === 0 ? 40 : PCT[n] - PCT[n - 1]) + ' PTS'));
    });

    /* ---- climbing marker (one orange node, continuous transition) -------
       Outer <g> carries position (SVG transform attr, CSS-transitioned for the
       smooth climb); inner <g> carries the mg-pop scale-in so the two never
       fight over the same property. */
    const m0 = steps[0].marker;
    const mWrap = E('g', {});
    mWrap.style.transition = 'transform .5s var(--spring)';
    const mg = E('g', { class: 'mg-pop' });
    mg.style.setProperty('--dl', '0.55s');
    const halo = E('circle', { class: 'mg-halo', cx: 0, cy: -13, r: 11, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.3 });
    halo.style.setProperty('--dl', (0.25 + N * 0.34 + 0.6) + 's');
    const stem = E('line', { x1: 0, y1: 0, x2: 0, y2: -13, stroke: 'var(--orange)', 'stroke-width': 1.4 });
    const node = E('circle', { cx: 0, cy: -13, r: 5.2, fill: 'var(--orange)' });
    const core = E('circle', { cx: 0, cy: -13, r: 1.9, fill: 'var(--paper)' });
    mg.appendChild(stem); mg.appendChild(halo); mg.appendChild(node); mg.appendChild(core);
    mWrap.appendChild(mg); svg.appendChild(mWrap);
    const place = (p) => { mWrap.style.transform = `translate(${p[0]}px,${p[1]}px)`; };
    place(m0);
    ctx.onReset(() => place(m0));

    /* ---- vertical confidence gauge (right) ----------------------------- */
    const gx = 432, gw = 26, yBottom = 336, yTop = 120, pctB = 30, pctT = 100;
    const yFor = (p) => yBottom + (p - pctB) / (pctT - pctB) * (yTop - yBottom);

    // track frame
    const track = E('rect', { x: gx, y: yTop, width: gw, height: yBottom - yTop, rx: 3, fill: 'var(--surface)', stroke: 'var(--line-soft)', 'stroke-width': 1, class: 'mg-rise' });
    track.style.setProperty('--dl', '0.15s'); svg.appendChild(track);

    // tick marks + % labels
    [40, 55, 70, 85, 100].forEach((p, i) => {
      const y = yFor(p);
      const tk = E('line', { x1: gx - 7, y1: y, x2: gx, y2: y, stroke: 'var(--line-soft)', 'stroke-width': 1, class: 'mg-rise' });
      tk.style.setProperty('--dl', (0.3 + i * 0.05) + 's'); svg.appendChild(tk);
      const tl = E('text', { class: 'mg-lab mg-lab-dk', x: gx - 11, y: y + 3.4, 'text-anchor': 'end' }, p + '%');
      tl.classList.add('mg-rise'); tl.style.setProperty('--dl', (0.3 + i * 0.05) + 's'); svg.appendChild(tl);
    });

    // orange confidence fill · grows upward in steps via transition
    const fill = E('rect', { x: gx + 4, y: yBottom - 1, width: gw - 8, height: 1, rx: 2, fill: 'var(--orange)' });
    fill.style.transition = 'y .55s var(--ease), height .55s var(--ease)';
    svg.appendChild(fill);
    const setFill = (p) => { const y = yFor(p); fill.setAttribute('y', y); fill.setAttribute('height', Math.max(1, yBottom - 1 - y)); };
    const resetFill = () => { fill.setAttribute('y', yBottom - 1); fill.setAttribute('height', 1); };
    resetFill(); ctx.onReset(resetFill);

    // current-confidence readout that rides the top of the fill
    const readG = E('g', { class: 'mg-slide' }); readG.style.setProperty('--dl', '0.7s');
    const readNum = E('text', { class: 'mg-bracket', x: gx + gw + 12, y: yFor(40) + 4, 'font-size': 13 }, '40%');
    readG.appendChild(readNum); svg.appendChild(readG);

    /* ---- beats: marker climbs, fill rises, number counts --------------- */
    const tStep = 340;                       // ms between rungs (matches --dl stagger)
    const t0 = 250 + N * tStep + 200;        // after all rungs have settled-ish
    for (let n = 0; n < N; n++) {
      const when = 250 + n * tStep + 300;
      ctx.at(when, () => {
        place(steps[n].marker);
        setFill(PCT[n]);
        readNum.setAttribute('y', yFor(PCT[n]) + 4);
        readNum.textContent = PCT[n] + '%';
      });
    }

    /* ---- labels + hero bracket ----------------------------------------- */
    ctx.label(48, 70, 'VALIDATION LADDER');
    ctx.label(48, 83, 'EVIDENCE STACKS', { dk: true });
    ctx.label(gx - 7, 104, 'HYPOTHESIS', { dk: true, anchor: 'start' });

    const hero = ctx.bracket(382, 392, '[85%] CONFIDENCE');
    hero.classList.add('mg-rise'); hero.style.setProperty('--dl', (t0 / 1000) + 's');
    hero.setAttribute('font-size', '12');

    ctx.label(48, 392, '4 SOURCES · CORROBORATED', { dk: true });
  }
);
