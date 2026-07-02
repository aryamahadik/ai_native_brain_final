/* 46 · STACK-COINS — pricing
   Archetype: six labelled iso coin/token towers (stacked discs) of varying cost.
   Mechanism: the six grey towers slide to centre, collapse to the floor, and one
   short orange "from $199" tower rises in their place. ~$19K → $199, [6 → 1]. */
MG.register(
  {
    slug: 'stack-coins',
    eyebrow: 'Pricing',
    title: ['Six tools,', 'one bill.'],
    lead: 'Replace a six-category stack with one layer at a fraction of the cost.',
    mechanism: 'Coin/token towers · six small towers collapse/merge into one short orange tower',
  },
  (ctx) => {
    const { E } = ctx, svg = ctx.svg;

    /* ---- one scoped transition class for the collapse (CSS reveals are entrance-only) ---- */
    const st = E('style', {}, `
      .sc-tower{transition:transform .85s cubic-bezier(.5,0,.2,1) var(--cd,0s),opacity .6s ease var(--cd,0s);}
      .sc-svg.sc-merge .sc-tower{transform:translate(var(--tx),34px) scaleY(.04);opacity:0;transform-origin:bottom;}
    `);
    svg.appendChild(st);
    svg.classList.add('sc-svg');

    /* ---- coin geometry ---- */
    const COINR = 22, RY = 10, CH = 12;          // disc radius, iso squash, vertical rise per coin
    const FACE_H = 7;                              // cylinder-wall height for the bottom coin's rim

    // a single coin disc centred at (cx, topCy): dark wall band + light top ellipse
    function coin(g, cx, cy, fillTop, fillWall, stroke) {
      // wall: rectangle between two ellipse halves, faked with a path
      const wall = E('path', {
        d: `M ${cx - COINR} ${cy} L ${cx - COINR} ${cy + FACE_H}
            A ${COINR} ${RY} 0 0 0 ${cx + COINR} ${cy + FACE_H}
            L ${cx + COINR} ${cy} A ${COINR} ${RY} 0 0 1 ${cx - COINR} ${cy} Z`,
        fill: fillWall,
      });
      g.appendChild(wall);
      g.appendChild(E('ellipse', { cx, cy, rx: COINR, ry: RY, fill: fillTop, stroke, 'stroke-width': 1 }));
    }

    /* ---- the six cost towers ---- */
    const xs = [65, 151, 237, 323, 409, 495];
    const labels = ['VOC', 'ROADMAP', 'LISTEN', 'ANALYTICS', 'TICKETS', 'AI'];
    const vals = ['$3K', '$2.5K', '$6K', '$5K', '$0.8K', '$1.5K'];
    const coins = [5, 4, 8, 7, 2, 3];             // stack height ∝ cost
    const baseY = 215;                            // bottom-coin centre of the grey towers
    const cx0 = 280;

    xs.forEach((x, i) => {
      const g = E('g', { class: 'sc-tower mg-rise' });
      g.style.setProperty('--dl', (0.1 + i * 0.12) + 's');
      g.style.setProperty('--cd', (i * 0.04) + 's');
      g.style.setProperty('--tx', (cx0 - x) + 'px');

      const n = coins[i], topCy = baseY - (n - 1) * CH;
      // draw from bottom (back) to top (front) so upper discs overlap lower ones
      for (let k = 0; k < n; k++) {
        const cy = baseY - k * CH;
        const lit = k === n - 1;                   // crown disc reads lightest
        coin(g, x, cy, lit ? 'var(--surface)' : 'var(--form-lit)',
             'var(--form-dk)', lit ? 'var(--line-soft)' : 'rgba(54,49,43,.22)');
      }
      // cost value on the crown, tower label on the floor
      g.appendChild(E('text', { class: 'mg-val', x, y: topCy - 16, 'text-anchor': 'middle', 'font-size': 12 }, vals[i]));
      g.appendChild(E('text', { class: 'mg-lab mg-lab-dk', x, y: baseY + 32, 'text-anchor': 'middle', 'font-size': 8.5 }, labels[i]));
      svg.appendChild(g);
    });

    /* ---- stack-zone caption + the "6 →" tally, top-left ---- */
    ctx.label(40, 74, 'TODAY · SIX VENDORS');
    const totA = E('text', { class: 'mg-val', x: 40, y: 92, 'font-size': 13 }, '~$19K / mo');
    totA.style.opacity = 0; totA.style.transition = 'opacity .5s ease';
    svg.appendChild(totA);

    /* ---- the merged orange tower (centre-bottom), hidden until the merge ---- */
    const oX = 280, oBase = 366, oCoins = 2;
    const oTop = oBase - (oCoins - 1) * CH;
    const oG = E('g', { style: { opacity: 0, transform: 'translateY(20px)', transition: 'opacity .55s ease, transform .7s cubic-bezier(.34,1.4,.5,1)', transformBox: 'fill-box', transformOrigin: 'bottom' } });
    for (let k = 0; k < oCoins; k++) {
      const cy = oBase - k * CH, lit = k === oCoins - 1;
      const wall = E('path', {
        d: `M ${oX - COINR} ${cy} L ${oX - COINR} ${cy + FACE_H}
            A ${COINR} ${RY} 0 0 0 ${oX + COINR} ${cy + FACE_H}
            L ${oX + COINR} ${cy} A ${COINR} ${RY} 0 0 1 ${oX - COINR} ${cy} Z`,
        fill: 'var(--orange)', opacity: 0.55,
      });
      oG.appendChild(wall);
      oG.appendChild(E('ellipse', { cx: oX, cy, rx: COINR, ry: RY, fill: lit ? 'var(--orange)' : 'var(--orange-2)', stroke: 'var(--orange)', 'stroke-width': 1 }));
    }
    // halo on the crown disc (the one restrained continuous pulse)
    const halo = E('ellipse', { class: 'mg-halo', cx: oX, cy: oTop, rx: COINR + 4, ry: RY + 2, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.3 });
    halo.style.setProperty('--dl', '2.5s');
    oG.appendChild(halo);
    // crown price + floor label
    oG.appendChild(E('text', { class: 'mg-val', x: oX, y: oTop - 17, 'text-anchor': 'middle', 'font-size': 15, style: { fill: 'var(--ink)' } }, 'from $199'));
    oG.appendChild(E('text', { class: 'mg-lab mg-lab-dk', x: oX, y: oBase + 30, 'text-anchor': 'middle', 'font-size': 8.5 }, 'ATMOSPHOR'));
    svg.appendChild(oG);

    /* ---- merged caption + bracket stat, lower-left ---- */
    const capB = E('g', { style: { opacity: 0, transform: 'translate(6px,-4px)', transition: 'opacity .5s ease, transform .55s cubic-bezier(.34,1.4,.5,1)' } });
    capB.appendChild(E('text', { class: 'mg-lab', x: 40, y: 350 }, 'ONE BILL · ALL SIX'));
    capB.appendChild(E('text', { class: 'mg-bracket', x: 40, y: 372, 'font-size': 14 }, '~$19K → $199'));
    capB.appendChild(E('text', { class: 'mg-bracket', x: 40, y: 392 }, '[6 → 1]'));
    svg.appendChild(capB);

    /* ---- beats: build → reveal "today" total → collapse/merge → orange rises → caption ---- */
    ctx.at(900, () => { totA.style.opacity = 1; });
    ctx.at(1750, () => { svg.classList.add('sc-merge'); });
    ctx.at(2150, () => { oG.style.opacity = 1; oG.style.transform = 'translateY(0)'; });
    ctx.at(2450, () => { capB.style.opacity = 1; capB.style.transform = 'translate(0,0)'; });

    ctx.onReset(() => {
      svg.classList.remove('sc-merge');
      totA.style.opacity = 0;
      oG.style.opacity = 0; oG.style.transform = 'translateY(20px)';
      capB.style.opacity = 0; capB.style.transform = 'translate(6px,-4px)';
    });
  }
);
