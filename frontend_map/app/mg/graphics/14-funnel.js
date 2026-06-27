/* 14 · ISO FUNNEL — demand
   Archetype: an isometric hopper/funnel; a loud grey mass pours into the wide
   mouth and narrows; a thin high-value stream exits the bottom in orange.
   Mechanism: mass pours + narrows · the small valuable slice stays orange.
   Message: volume is not value — raw request volume misleads. */
MG.register(
  {
    slug: 'funnel',
    eyebrow: 'Demand',
    title: ['Volume is not', 'value.'],
    lead: 'The loudest, largest segment is rarely the most valuable. Raw request volume misleads.',
    mechanism: 'Iso funnel · a loud mass pours in and narrows; a small high-value slice highlights orange',
  },
  (ctx) => {
    const { E, draw } = ctx, svg = ctx.svg;
    const o = { ox: 280, oy: 138, s: 31 };
    const W = 6.2, Htop = 3.4, inset = 2.35, stemH = 1.7;
    const P = (x, y, z) => ctx.iso(x, y, z, o);

    // ---- key corners -------------------------------------------------------
    // top mouth square (y = Htop)
    const Ttl = P(0, Htop, 0), Ttr = P(W, Htop, 0), Tbr = P(W, Htop, W), Tbl = P(0, Htop, W);
    // outlet square (y = 0)
    const Otl = P(inset, 0, inset), Otr = P(W - inset, 0, inset),
          Obr = P(W - inset, 0, W - inset), Obl = P(inset, 0, W - inset);
    // stem bottom square (y = -stemH)
    const Stl = P(inset, -stemH, inset), Str = P(W - inset, -stemH, inset),
          Sbr = P(W - inset, -stemH, W - inset), Sbl = P(inset, -stemH, W - inset);
    const pp = (a) => a.map((p) => p.join(',')).join(' ');

    // ======================================================================
    // 1 · BACK / HIDDEN construction (faint) — draws first, sets the cage
    // ======================================================================
    const con = (d, dl, w) => { const e = E('path', { d, fill: 'none', stroke: 'var(--line-hair)', 'stroke-width': w || 1 }); svg.appendChild(e); draw(e, dl); return e; };
    // far rim edges of the mouth (back-left + back-right)
    con(`M ${Ttl[0]} ${Ttl[1]} L ${Ttr[0]} ${Ttr[1]}`, 0.05);
    con(`M ${Ttl[0]} ${Ttl[1]} L ${Tbl[0]} ${Tbl[1]}`, 0.1);
    // far converging edge (back vertical of the cone) + far outlet
    con(`M ${Ttl[0]} ${Ttl[1]} L ${Otl[0]} ${Otl[1]}`, 0.18);
    con(`M ${Otl[0]} ${Otl[1]} L ${Otr[0]} ${Otr[1]} L ${Obr[0]} ${Obr[1]} L ${Obl[0]} ${Obl[1]} Z`, 0.24);

    // ======================================================================
    // 2 · THE TWO VISIBLE FUNNEL WALLS (near-black faces, narrowing down)
    // ======================================================================
    const face = (pts, fill, dl) => {
      const g = E('g', { class: 'mg-rise' }); g.style.setProperty('--dl', dl + 's');
      g.appendChild(E('polygon', { points: pp(pts), fill, stroke: 'var(--line-soft)', 'stroke-width': 1, 'stroke-linejoin': 'round' }));
      svg.appendChild(g); return g;
    };
    // front-left wall (lit) and front-right wall (shaded)
    const wallL = face([Tbl, Tbr, Obr, Obl], 'var(--form-lit)', 0.5);   // near-left, lit
    const wallR = face([Tbr, Ttr, Otr, Obr], 'var(--form-dk)', 0.62);   // near-right, shaded

    // inner-wall convergence guides on the lit face (engineered look)
    const guide = (a, b, dl) => { const e = E('path', { d: `M ${a[0]} ${a[1]} L ${b[0]} ${b[1]}`, fill: 'none', stroke: 'var(--on-dark-soft)', 'stroke-width': 0.9 }); wallL.appendChild(e); draw(e, dl); };
    [0.28, 0.5, 0.72].forEach((t, i) => {
      const top = [Tbl[0] + (Tbr[0] - Tbl[0]) * t, Tbl[1] + (Tbr[1] - Tbl[1]) * t];
      const bot = [Obl[0] + (Obr[0] - Obl[0]) * t, Obl[1] + (Obr[1] - Obl[1]) * t];
      guide(top, bot, 0.95 + i * 0.06);
    });

    // ======================================================================
    // 3 · THE MOUTH RIM — a bright square opening on top
    // ======================================================================
    const mouth = E('polygon', { points: pp([Ttl, Ttr, Tbr, Tbl]), fill: 'var(--surface)', stroke: 'var(--line-soft)', 'stroke-width': 1, class: 'mg-rise' });
    mouth.style.setProperty('--dl', '0.42s'); svg.appendChild(mouth);
    const rim = E('polygon', { points: pp([Ttl, Ttr, Tbr, Tbl]), fill: 'none', stroke: 'var(--line)', 'stroke-width': 1.3 });
    svg.appendChild(rim); draw(rim, 0.3);

    // ======================================================================
    // 4 · THE LOUD MASS pouring into the mouth (grey, dense) + 8% orange
    //     mouth quad slightly inset so dots sit inside the rim
    // ======================================================================
    const mi = 0.5;
    const MOUTH = [P(mi, Htop, mi), P(W - mi, Htop, mi), P(W - mi, Htop, W - mi), P(mi, Htop, W - mi)];
    ctx.scatter(svg, MOUTH, { n: 38, seed: 31, orange: 0.0, rDot: 2.3, baseDelay: 0.72, stepDelay: 0.022, reveal: 'mg-drop' });

    // ======================================================================
    // 5 · THE THIN HIGH-VALUE STREAM exiting the bottom (orange) — narrows
    // ======================================================================
    const stemFL = [Obl, Obr, Sbr, Sbl];                 // front face of the stem
    const stem = E('polygon', { points: pp(stemFL), fill: 'var(--form)', stroke: 'var(--line-soft)', 'stroke-width': 1, class: 'mg-rise' });
    stem.style.setProperty('--dl', '1.18s'); svg.appendChild(stem);
    const stemR = E('polygon', { points: pp([Obr, Otr, Str, Sbr]), fill: 'var(--form-dk)', stroke: 'var(--line-soft)', 'stroke-width': 1, class: 'mg-rise' });
    stemR.style.setProperty('--dl', '1.24s'); svg.appendChild(stemR);

    // the orange stream: a tapering line from mouth-centre down through the outlet to a drip
    const mouthC = P(W / 2, Htop, W / 2), outC = P(W / 2, 0, W / 2), stemC = P(W / 2, -stemH, W / 2);
    const dripC = P(W / 2, -stemH - 1.35, W / 2);
    const streamPath = E('path', {
      d: `M ${mouthC[0]} ${mouthC[1] + 4} L ${outC[0]} ${outC[1]} L ${stemC[0]} ${stemC[1]} L ${dripC[0]} ${dripC[1]}`,
      fill: 'none', stroke: 'var(--orange)', 'stroke-width': 2.2, 'stroke-linecap': 'round',
    });
    svg.appendChild(streamPath); draw(streamPath, 1.4);

    // orange high-value dots riding the stream out the bottom
    const drips = [
      [stemC[0], stemC[1] + 6, 3.0], [dripC[0], dripC[1] - 6, 3.4], [dripC[0], dripC[1] + 5, 3.8],
    ];
    drips.forEach((d, i) => {
      const g = E('g', { class: 'mg-drop' }); g.style.setProperty('--dl', (1.9 + i * 0.12) + 's');
      g.appendChild(E('circle', { cx: d[0], cy: d[1], r: d[2], fill: 'var(--orange)' }));
      svg.appendChild(g);
    });
    // one focal halo on the final high-value drop
    const halo = E('circle', { class: 'mg-halo', cx: dripC[0], cy: dripC[1] + 5, r: 8, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.2 });
    halo.style.setProperty('--dl', '2.3s'); svg.appendChild(halo);

    // ======================================================================
    // 6 · LABELS, LEADERS, BRACKET STATS
    // ======================================================================
    // top: the loud volume in
    ctx.label(58, 60, 'REQUEST VOLUME IN');
    const inN = E('text', { class: 'mg-val', x: 58, y: 80, 'font-size': 19 }, '0');
    svg.appendChild(inN);
    ctx.label(112, 80, 'REQUESTS', { dk: true, size: 9.5 });
    ctx.countUp(inN, 1240, { delay: 760, dur: 900 });

    // dashed leader from the mouth out to the "loudest 52%" callout (grey, big)
    const lp = MOUTH[3]; // left mouth corner area
    const leadL = E('path', { d: `M ${lp[0]} ${lp[1]} L 92 ${lp[1] - 6}`, fill: 'none', stroke: 'var(--label)', 'stroke-width': 1, class: 'mg-lead' });
    leadL.style.setProperty('--dl', '1.5s'); svg.appendChild(leadL);
    ctx.label(40, 150, 'LOUDEST');
    const loudN = E('text', { class: 'mg-val', x: 40, y: 170, 'font-size': 17 }, '0');
    svg.appendChild(loudN);
    ctx.label(78, 170, '%', { dk: true, size: 11 });
    ctx.countUp(loudN, 52, { delay: 1500, dur: 600 });

    // dashed orange leader from the drip to the high-value callout (small, orange)
    const leadO = E('path', { d: `M ${dripC[0] + 6} ${dripC[1] + 5} L 408 ${dripC[1] - 2}`, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.2, class: 'mg-lead' });
    leadO.style.setProperty('--dl', '2.1s'); svg.appendChild(leadO);
    ctx.tip(410, dripC[1] - 22, 'HIGH-VALUE', '8% · KEPT', { dl: 2.3, w: 120 });

    // bracket stats: the thesis
    ctx.bracket(46, 392, '[52%] LOUD VOLUME', { size: 11 });
    ctx.bracket(330, 392, 'VOLUME ≠ VALUE', { size: 11 });
  }
);
