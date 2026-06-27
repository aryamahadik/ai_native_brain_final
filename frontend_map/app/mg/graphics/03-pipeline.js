/* 03 · STAGE PIPELINE · how it works
   Archetype: five connected iso stage-blocks left to right on a rail baseline, an input
   feed on the left and a ratified output on the right.
   Mechanism: an orange pulse travels the rail, lighting each ringed stage node in turn;
   a rising "purity" track tops out, a [1 signal to 1 decision] bracket settles, and the
   end label reads "raw to proven". Plays once and holds. */
MG.register(
  {
    slug: 'pipeline',
    eyebrow: 'How it works',
    title: ['Raw signal in,', 'proven decision out.'],
    lead: 'The whole system end to end. One signal travels from untrusted noise to a ratified decision.',
    mechanism: 'Horizontal stage pipeline · travelling pulse through five stages',
  },
  (ctx) => {
    const { E, draw } = ctx, svg = ctx.svg;

    // ---- layout -----------------------------------------------------------
    const STAGES = ['INGEST', 'DEDUP', 'VALIDATE', 'DECIDE', 'SHIP'];
    const NOTE   = ['1 raw',  '12›1',  'rules',   'score',   'ratified']; // per-stage readout
    const PUR    = [12, 34, 61, 88, 100];     // "purity" climbing the track, raw to proven (%)
    const N = STAGES.length;
    const X0 = 80, DX = 100;                   // centres 80,180,280,380,480 (mid 280)
    const railY = 252;                          // rail baseline (block ground line)
    const cx = (i) => X0 + i * DX;
    const S = 19, BW = 1.7, BH = 1.9;           // iso cube scale / footprint / height

    // local iso cube centred at screen-x gx, sitting with its front-bottom on the rail
    const cube = (gx) => {
      const oo = { ox: gx, oy: railY, s: S }, half = BW / 2;
      const P = (x, z) => ctx.iso(x - half, 0,  z - half, oo);
      const Q = (x, z) => ctx.iso(x - half, BH, z - half, oo);
      return {
        g00: P(0, 0), g10: P(BW, 0), g11: P(BW, BW), g01: P(0, BW),
        t00: Q(0, 0), t10: Q(BW, 0), t11: Q(BW, BW), t01: Q(0, BW),
      };
    };
    const cubes = []; for (let i = 0; i < N; i++) cubes.push(cube(cx(i)));
    const railPt = cubes.map((c) => c.g11);     // rail threads the front-bottom corner

    // ===== rail (draws in, left to right) ==================================
    const railD = railPt.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const railSh = E('path', { d: railD, fill: 'none', stroke: 'var(--line-hair)', 'stroke-width': 5, 'stroke-linecap': 'round', transform: 'translate(0,7)' });
    svg.appendChild(railSh); draw(railSh, 0);
    const rail = E('path', { d: railD, fill: 'none', stroke: 'var(--line)', 'stroke-width': 1.7, 'stroke-linecap': 'round' });
    svg.appendChild(rail); draw(rail, 0.05);

    // input feed: a small grey source on the far left, dashed lead into INGEST -------
    const feedX = 34, feedY = railPt[0][1];
    const feed = E('g', { class: 'mg-rise' }); feed.style.setProperty('--dl', '0.30s');
    feed.appendChild(E('circle', { cx: feedX, cy: feedY, r: 3, fill: 'var(--dot)' }));
    feed.appendChild(E('circle', { cx: feedX - 8, cy: feedY - 7, r: 2, fill: 'var(--dot)' }));
    feed.appendChild(E('circle', { cx: feedX - 6, cy: feedY + 8, r: 2, fill: 'var(--dot)' }));
    svg.appendChild(feed);
    const feedLead = E('path', { d: `M ${feedX + 5} ${feedY} L ${railPt[0][0] - 4} ${railPt[0][1]}`, fill: 'none', stroke: 'var(--line-soft)', 'stroke-width': 1.2, class: 'mg-lead' });
    feedLead.style.setProperty('--dl', '0.4s'); svg.appendChild(feedLead);

    // ===== rising "purity" track above the rail ============================
    // a hairline baseline with a mark per stage; the marks rise 12% to 100% across the row.
    const trkBase = 150, trkH = 56;             // track baseline y, full height
    const trkY = (p) => trkBase - (p / 100) * trkH;
    const trkPts = PUR.map((p, i) => [cubes[i].t00 ? (cubes[i].t00[0] + cubes[i].t11[0]) / 2 : cx(i), trkY(p)]);
    // faint guide axis
    svg.appendChild(E('line', { x1: trkPts[0][0], y1: trkBase, x2: trkPts[N - 1][0], y2: trkBase, stroke: 'var(--line-hair)', 'stroke-width': 1 }));
    const trkD = trkPts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const trk = E('path', { d: trkD, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    svg.appendChild(trk); draw(trk, 0.85);
    // % readouts at the two ends of the track
    const t0 = ctx.label(trkPts[0][0] - 4, trkPts[0][1] - 7, '12%', { dk: true, anchor: 'middle' });
    t0.style.setProperty('--dl', '1.0s'); t0.classList.add('mg-fade');
    const t1 = E('text', { x: trkPts[N - 1][0] + 2, y: trkPts[N - 1][1] - 7, 'text-anchor': 'middle', class: 'mg-bracket mg-fade' }, '100%');
    t1.setAttribute('font-size', '10'); t1.style.setProperty('--dl', '1.05s'); svg.appendChild(t1);
    ctx.label(30, trkBase - trkH + 3, 'PURITY', { anchor: 'start' });
    ctx.label(30, trkBase - trkH + 15, 'SIGNAL', { dk: true, anchor: 'start' });

    // ===== five iso stage-blocks (rise in sequence) + ring nodes ===========
    const nodeGroups = [];
    for (let i = 0; i < N; i++) {
      const c = cubes[i], g = E('g', { class: 'mg-rise mg-node', 'data-lit': '0' });
      g.style.setProperty('--dl', (0.55 + i * 0.15) + 's');
      const poly = (pts, cls) => g.appendChild(E('polygon', { points: pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '), class: cls }));
      poly([c.t00, c.t10, c.t11, c.t01], 'mg-face-top');   // top (lights up)
      poly([c.g00, c.g01, c.t01, c.t00], 'mg-face-lit');   // left/near face
      poly([c.g01, c.g11, c.t11, c.t01], 'mg-face-dk');    // right/front face
      g.appendChild(E('polygon', { points: [c.t00, c.t10, c.t11, c.t01].map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '), class: 'mg-rim' }));

      const topCx = (c.t00[0] + c.t11[0]) / 2, topCy = (c.t00[1] + c.t11[1]) / 2;
      g.appendChild(E('line', { x1: topCx, y1: topCy, x2: topCx, y2: topCy - 8, class: 'mg-stem' }));
      const ring = E('ellipse', { cx: topCx, cy: topCy - 12, rx: 9, ry: 4.6, class: 'mg-ring', fill: 'none' });
      const core = E('circle', { cx: topCx, cy: topCy - 12, r: 2.5, class: 'mg-core' });
      g.appendChild(ring); g.appendChild(core);
      svg.appendChild(g);
      nodeGroups.push({ g, ring, core, topCx, topCy, anchor: c.g11 });

      // stage label + 0n index above, micro-readout below
      const lab = E('text', { x: topCx, y: topCy - 30, 'text-anchor': 'middle', class: 'mg-stage-lab' }, STAGES[i]);
      lab.style.setProperty('--dl', (0.7 + i * 0.15) + 's'); svg.appendChild(lab);
      const idx = E('text', { x: topCx, y: topCy - 43, 'text-anchor': 'middle', class: 'mg-stage-idx' }, '0' + (i + 1));
      idx.style.setProperty('--dl', (0.7 + i * 0.15) + 's'); svg.appendChild(idx);
      const note = E('text', { x: c.g11[0], y: c.g11[1] + 34, 'text-anchor': 'middle', class: 'mg-note' }, NOTE[i]);
      note.style.setProperty('--dl', (0.8 + i * 0.15) + 's'); svg.appendChild(note);
    }

    // ===== output cap: ratified decision on the far right ==================
    const outX = 528, outY = railPt[N - 1][1];
    const outLead = E('path', { d: `M ${railPt[N - 1][0] + 4} ${railPt[N - 1][1]} L ${outX - 7} ${outY}`, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.3, 'stroke-dasharray': '4 3' });
    outLead.style.opacity = '0'; outLead.style.transition = 'opacity 0.4s var(--ease)'; svg.appendChild(outLead);
    const outCap = E('rect', { x: outX - 3, y: outY - 9, width: 7, height: 18, rx: 1.5, fill: 'var(--orange)' });
    outCap.style.opacity = '0'; outCap.style.transition = 'opacity 0.45s var(--ease)'; svg.appendChild(outCap);

    // ===== travelling pulse ===============================================
    const p0 = railPt[0];
    const pulseG = E('g');
    pulseG.appendChild(E('circle', { cx: 0, cy: 0, r: 9, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.3, class: 'mg-pulse-halo' }));
    pulseG.appendChild(E('circle', { cx: 0, cy: 0, r: 4.2, fill: 'var(--orange)' }));
    pulseG.setAttribute('transform', `translate(${p0[0].toFixed(1)},${p0[1].toFixed(1)})`);
    pulseG.style.transition = 'transform 0.60s var(--ease)';
    pulseG.style.opacity = '0';
    svg.appendChild(pulseG);

    // orange trail that fills the rail behind the pulse
    const trail = E('path', { d: railD, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.9, 'stroke-linecap': 'round', opacity: '0' });
    svg.appendChild(trail);
    let trailLen = 1000; try { trailLen = Math.ceil(trail.getTotalLength()); } catch (e) {}
    trail.style.strokeDasharray = String(trailLen);
    trail.style.strokeDashoffset = String(trailLen);
    const segLen = [0];
    for (let i = 1; i < N; i++) segLen.push(segLen[i - 1] + Math.hypot(railPt[i][0] - railPt[i - 1][0], railPt[i][1] - railPt[i - 1][1]));
    const totalRail = segLen[N - 1] || 1;

    const lightNode = (i) => {
      nodeGroups[i].g.setAttribute('data-lit', '1');
      pulseG.style.opacity = '1';
      pulseG.setAttribute('transform', `translate(${nodeGroups[i].anchor[0].toFixed(1)},${nodeGroups[i].anchor[1].toFixed(1)})`);
      trail.style.opacity = '1';
      trail.style.transition = 'stroke-dashoffset 0.60s var(--ease)';
      trail.style.strokeDashoffset = String(trailLen - (segLen[i] / totalRail) * trailLen);
    };

    const tStart = 1320, tStep = 560;
    ctx.at(tStart - 200, () => { pulseG.style.opacity = '1'; });
    for (let i = 0; i < N; i++) ctx.at(tStart + i * tStep, () => lightNode(i));
    // when the pulse lands on SHIP, the ratified-decision output lights
    ctx.at(tStart + (N - 1) * tStep + 120, () => { outLead.style.opacity = '0.85'; outCap.style.opacity = '1'; });

    // ===== baseline tick-axis under the rail (one tick per stage) ==========
    const axisY = 322;
    svg.appendChild(E('line', { x1: railPt[0][0], y1: axisY, x2: railPt[N - 1][0], y2: axisY, stroke: 'var(--line-hair)', 'stroke-width': 1 }));
    for (let i = 0; i < N; i++) {
      const tk = E('line', { x1: cx(i), y1: axisY - 4, x2: cx(i), y2: axisY + 4, stroke: 'var(--line-soft)', 'stroke-width': 1.2, class: 'mg-fade' });
      tk.style.setProperty('--dl', (0.85 + i * 0.12) + 's'); svg.appendChild(tk);
      // transform arrow between stages along the axis
      if (i < N - 1) {
        const mx = (cx(i) + cx(i + 1)) / 2;
        const arr = E('path', { d: `M ${mx - 4} ${axisY - 3} L ${mx + 2} ${axisY} L ${mx - 4} ${axisY + 3}`, fill: 'none', stroke: 'var(--line-soft)', 'stroke-width': 1.1, 'stroke-linecap': 'round', class: 'mg-fade' });
        arr.style.setProperty('--dl', (0.9 + i * 0.12) + 's'); svg.appendChild(arr);
      }
    }
    const axLab = E('text', { x: railPt[0][0], y: axisY + 18, 'text-anchor': 'start', class: 'mg-note' }, 'untrusted noise');
    axLab.style.setProperty('--dl', '1.0s'); svg.appendChild(axLab);
    const axLabR = E('text', { x: railPt[N - 1][0], y: axisY + 18, 'text-anchor': 'end', class: 'mg-note' }, 'ratified decision');
    axLabR.style.setProperty('--dl', '1.1s'); svg.appendChild(axLabR);

    // ===== flow bracket + end summary (settle after SHIP lights) ===========
    const bk = ctx.bracket(280, 396, '[ 1 SIGNAL  ›  1 DECISION ]', { anchor: 'middle' });
    bk.setAttribute('font-size', '13'); bk.style.opacity = '0';
    bk.style.transition = 'opacity 0.5s var(--ease)';
    ctx.at(tStart + (N - 1) * tStep + 380, () => { bk.style.opacity = '1'; });

    ctx.label(30, 44, 'PIPELINE');
    ctx.label(30, 57, 'RAW  ›  PROVEN', { dk: true });
    ctx.label(530, 44, 'END TO END', { anchor: 'end', dk: true });

    // reset hook: dim nodes, park the pulse, clear the trail/bracket
    ctx.onReset(() => {
      nodeGroups.forEach((n) => n.g.setAttribute('data-lit', '0'));
      pulseG.style.transition = 'none'; pulseG.style.opacity = '0';
      pulseG.setAttribute('transform', `translate(${p0[0].toFixed(1)},${p0[1].toFixed(1)})`);
      trail.style.transition = 'none'; trail.style.opacity = '0'; trail.style.strokeDashoffset = String(trailLen);
      bk.style.opacity = '0'; outLead.style.opacity = '0'; outCap.style.opacity = '0';
      void svg.getBBox; // commit parked state before re-enabling transition on next play
      pulseG.style.transition = 'transform 0.60s var(--ease)';
    });

    // ===== scoped styles for lit-state + readout reveals ===================
    const css = `
      .mg-node .mg-face-top{fill:var(--surface);transition:fill .45s var(--ease)}
      .mg-node .mg-face-lit{fill:var(--form-lit)}
      .mg-node .mg-face-dk{fill:var(--form-dk)}
      .mg-node .mg-rim{fill:none;stroke:var(--line-soft);stroke-width:1}
      .mg-node .mg-stem{stroke:var(--line-soft);stroke-width:1.2}
      .mg-node .mg-ring{stroke:var(--line-soft);stroke-width:1.5;transition:stroke .4s var(--ease)}
      .mg-node .mg-core{fill:var(--dot);transition:fill .4s var(--ease)}
      .mg-node[data-lit="1"] .mg-face-top{fill:var(--orange-soft)}
      .mg-node[data-lit="1"] .mg-ring{stroke:var(--orange)}
      .mg-node[data-lit="1"] .mg-core{fill:var(--orange)}
      .mg-stage-lab{font-family:var(--mono);fill:var(--ink);letter-spacing:.1em;font-size:9.5px;opacity:0;transition:opacity .5s var(--ease) var(--dl,0s)}
      .is-on .mg-stage-lab{opacity:1}
      .mg-stage-idx{font-family:var(--mono);fill:var(--ink-3);letter-spacing:.14em;font-size:8.5px;opacity:0;transition:opacity .5s var(--ease) var(--dl,0s)}
      .is-on .mg-stage-idx{opacity:1}
      .mg-note{font-family:var(--mono);fill:var(--label-dk);letter-spacing:.06em;font-size:9px;opacity:0;transition:opacity .5s var(--ease) var(--dl,0s)}
      .is-on .mg-note{opacity:.95}
      .mg-fade{opacity:0;transition:opacity .5s var(--ease) var(--dl,0s)}
      .is-on .mg-fade{opacity:1}
      .mg-pulse-halo{opacity:.5}
    `;
    const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleEl.textContent = css; svg.appendChild(styleEl);
  }
);
