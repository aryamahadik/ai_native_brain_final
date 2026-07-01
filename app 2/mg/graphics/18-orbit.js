/* 18 · MODEL ORBIT — model registry
   Archetype: a central core + two concentric orbital rings (draw-in) with labelled
   model satellites that pop onto the rings; one active model is orange.
   Mechanism: radial orbit + satellites · satellites settle into concentric rings. */
MG.register(
  {
    slug: 'orbit',
    eyebrow: 'Model registry',
    title: ['Every model,', 'in orbit around the core.'],
    lead: 'Models registered, versioned, and governed around one shared core.',
    mechanism: 'Radial orbit + satellites · satellites settle into concentric rings',
  },
  (ctx) => {
    const { E, draw } = ctx, svg = ctx.svg;
    const cx = 282, cy = 208;                 // orbit centre
    const tilt = 0.6;                          // axonometric squash (ry = rx * tilt)

    // ---- two orbital rings (drawn ellipses), tilted for a perspective read ----
    const R1 = 116, R2 = 182;
    const ringEl = (rx, dl, w) => {
      const e = E('ellipse', { cx, cy, rx, ry: rx * tilt, fill: 'none',
        stroke: 'var(--line-soft)', 'stroke-width': w });
      svg.appendChild(e); draw(e, dl); return e;
    };
    ringEl(R1, 0.15, 1.1);
    ringEl(R2, 0.32, 1.1);

    // satellite position on a tilted ring at angle a (radians)
    const pos = (R, a) => [cx + R * Math.cos(a), cy + R * tilt * Math.sin(a)];

    // ---- faint radial spokes from core out to each ring (construction lines) ----
    const spokeAngles = [-Math.PI / 2, Math.PI / 6, 5 * Math.PI / 6,
      -Math.PI / 6 - 0.15, Math.PI - 0.4, Math.PI / 2 + 0.25];
    spokeAngles.forEach((a, i) => {
      const p = pos(R2, a);
      const sp = E('line', { x1: cx, y1: cy, x2: p[0], y2: p[1], fill: 'none',
        stroke: 'var(--line-hair)', 'stroke-width': 1 });
      svg.appendChild(sp); draw(sp, 0.2 + i * 0.05);
    });

    // ---- central core (axonometric hub: dark hex disc + readout) ----
    const core = E('g', { class: 'mg-pop' }); core.style.setProperty('--dl', '0.5s');
    const hr = 36;
    const hex = [];
    for (let k = 0; k < 6; k++) {
      const ha = Math.PI / 6 + k * Math.PI / 3;
      hex.push([cx + hr * Math.cos(ha), cy + hr * tilt * Math.sin(ha) * 1.18]);
    }
    core.appendChild(E('polygon', { points: hex.map((p) => p.join(',')).join(' '),
      fill: 'var(--form)', stroke: 'var(--line-soft)', 'stroke-width': 1 }));
    core.appendChild(E('circle', { cx, cy, r: 5, fill: 'none',
      stroke: 'var(--on-dark-soft)', 'stroke-width': 1 }));
    core.appendChild(E('circle', { cx, cy, r: 1.8, fill: 'var(--orange)' }));
    core.appendChild(E('text', { x: cx, y: cy - 11, 'text-anchor': 'middle',
      class: 'mg-lab mg-lab-on-dark', 'font-size': 8.5 }, 'REGISTRY'));
    core.appendChild(E('text', { x: cx, y: cy + 19, 'text-anchor': 'middle',
      class: 'mg-lab mg-lab-on-dark', 'font-size': 7.5 }, 'CORE'));
    svg.appendChild(core);

    // ---- model satellites ----
    // inner ring = governed/stable releases; outer ring = candidate/staged.
    const inner = [
      { a: -Math.PI / 2, name: 'CLAIM-X', ver: 'v3.0', active: true },
      { a: -Math.PI / 2 + (2 * Math.PI / 3), name: 'RANK-2', ver: 'v2.4' },
      { a: -Math.PI / 2 + (4 * Math.PI / 3), name: 'EMBED', ver: 'v2.1' },
    ];
    const outer = [
      { a: -Math.PI / 2 + 0.35, name: 'SCORE-7', ver: 'v1.8' },
      { a: -Math.PI / 2 + 0.35 + (2 * Math.PI / 5), name: 'PARSE', ver: 'v4.2' },
      { a: -Math.PI / 2 + 0.35 + (4 * Math.PI / 5), name: 'DEDUP', ver: 'v2.0' },
      { a: -Math.PI / 2 + 0.35 + (6 * Math.PI / 5), name: 'ROUTE', ver: 'v1.5' },
      { a: -Math.PI / 2 + 0.35 + (8 * Math.PI / 5), name: 'AUDIT', ver: 'v3.3' },
    ];

    const sat = (R, d, baseDl) => {
      const p = pos(R, d.a);
      const g = E('g', { class: 'mg-pop' }); g.style.setProperty('--dl', baseDl + 's');
      const rad = d.active ? 6.5 : 5.5;
      if (d.active) {
        const halo = E('circle', { class: 'mg-halo', cx: p[0], cy: p[1], r: rad + 4,
          fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.2 });
        halo.style.setProperty('--dl', (baseDl + 0.2) + 's'); g.appendChild(halo);
      }
      g.appendChild(E('circle', { cx: p[0], cy: p[1], r: rad,
        fill: d.active ? 'var(--orange)' : 'var(--form)',
        stroke: d.active ? 'none' : 'var(--line-soft)', 'stroke-width': 1 }));
      if (!d.active) g.appendChild(E('circle', { cx: p[0], cy: p[1], r: 1.7, fill: 'var(--paper)' }));

      // label: name above, version below — placed on the outward side of the dot
      const out = Math.cos(d.a) >= 0 ? 1 : -1;
      const lx = p[0] + out * (rad + 7);
      const anchor = out >= 0 ? 'start' : 'end';
      const lab = E('text', { x: lx, y: p[1] - 2, 'text-anchor': anchor,
        class: 'mg-lab' + (d.active ? '' : ' mg-lab-dk'), 'font-size': 8.5 }, d.name);
      if (d.active) lab.setAttribute('fill', 'var(--orange)');
      g.appendChild(lab);
      const ver = E('text', { x: lx, y: p[1] + 8, 'text-anchor': anchor,
        class: 'mg-lab mg-lab-dk', 'font-size': 7.5 }, d.ver);
      g.appendChild(ver);
      svg.appendChild(g);
      return p;
    };

    // pop satellites in, sequenced ring-by-ring, one-by-one (settle into rings)
    inner.forEach((d, i) => sat(R1, d, 0.7 + i * 0.13));
    const activeP = pos(R1, inner[0].a);
    outer.forEach((d, i) => sat(R2, d, 1.15 + i * 0.11));

    // ---- leader + tooltip on the active model ----
    const tx = cx + 96, ty = cy - R1 * tilt - 70;
    const lead = E('path', { d: `M ${activeP[0]} ${activeP[1]} L ${tx - 6} ${ty + 16}`,
      fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.2, class: 'mg-lead' });
    lead.style.setProperty('--dl', '1.75s'); svg.appendChild(lead);
    ctx.tip(tx, ty, 'claim-x · v3.0', 'ACTIVE · PROMOTED', { dl: 1.95, w: 132 });

    // ---- frame labels + bracket stat ----
    ctx.label(40, 62, 'MODEL REGISTRY');
    ctx.label(40, 75, 'GOVERNED ORBIT', { dk: true });
    ctx.label(460, 62, 'INNER · STABLE', { anchor: 'end', dk: true });
    ctx.label(460, 75, 'OUTER · STAGED', { anchor: 'end', dk: true });
    ctx.bracket(40, 378, '[12] MODELS · GOVERNED');
    ctx.label(522, 378, 'v3.0 ACTIVE', { anchor: 'end', dk: true });
  }
);
