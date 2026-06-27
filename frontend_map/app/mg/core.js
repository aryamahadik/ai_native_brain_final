/* ============================================================================
   V7 MOTION-GRAPHIC CORE  ·  core.js
   The engine + shared builders. Every graphic registers with MG.register(meta,
   build) and is mounted by MG.mountAll(). build(ctx) constructs the SVG once;
   the cell observer toggles `is-on` (CSS reveals) and runs JS beats on each
   scroll-in, resetting on scroll-out. Play-once-and-settle, re-arms.
   ========================================================================== */
window.MG = (function () {
  const SVGNS = 'http://www.w3.org/2000/svg';
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const VBW = 560, VBH = 420;            // canonical viewBox; keep all geometry inside

  /* ---- element maker (SVG-namespaced) ---- */
  function E(tag, attrs, text) {
    const el = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k in attrs) {
      if (k === 'style' && typeof attrs[k] === 'object') { for (const s in attrs[k]) el.style[s] = attrs[k][s]; }
      else el.setAttribute(k, attrs[k]);
    }
    if (text != null) el.textContent = text;
    return el;
  }
  function H(tag, cls, text) { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; }

  /* ---- deterministic PRNG so scatter/layout is stable across reloads ---- */
  function rng(seed) { let s = (seed | 0) || 1; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }

  /* ---- DRAW-IN: compute the real path length into --len (never use pathLength) ---- */
  function setDraw(el, delay) {
    el.classList.add('mg-draw');
    if (delay != null) el.style.setProperty('--dl', delay + 's');
    let L = 1000; try { L = Math.ceil(el.getTotalLength()); } catch (e) {}
    if (!L || !isFinite(L)) L = 1000;
    el.style.setProperty('--len', L);
    return el;
  }

  /* ---- ISOMETRIC / AXONOMETRIC projection ----
     x,z = ground grid (right / depth), y = height (up). o = {ox,oy,s}.
     Standard 2:1 iso: 30deg. Returns [screenX, screenY]. */
  function iso(x, y, z, o) {
    const s = o.s, ox = o.ox, oy = o.oy;
    return [ox + (x - z) * 0.866 * s, oy + ((x + z) * 0.5 - y) * s];
  }

  /* ---- POINT-CLOUD scatter inside a quad (uv-mapped), grey + a few orange ----
     parent: a <g>. quad: [TL,TR,BR,BL] screen points. opts:{n,seed,orange,rDot,rOrange,
     drop:true (mg-drop) or pop, baseDelay, stepDelay, dotClass}. Returns array of dot els. */
  function scatter(parent, quad, opts = {}) {
    const { n = 20, seed = 7, orange = 0.18, rDot = 2.3, rOrange = 3, baseDelay = 0.5,
            stepDelay = 0.045, reveal = 'mg-drop', darkBg = false, halo = false } = opts;
    const r = rng(seed), out = [];
    const [TL, TR, , BL] = quad;
    for (let i = 0; i < n; i++) {
      const u = 0.1 + 0.8 * r(), v = 0.1 + 0.8 * r();
      const px = TL[0] + (TR[0] - TL[0]) * u + (BL[0] - TL[0]) * v;
      const py = TL[1] + (TR[1] - TL[1]) * u + (BL[1] - TL[1]) * v;
      const isO = r() < orange;
      const g = E('g', { class: reveal });
      g.style.setProperty('--dl', (baseDelay + i * stepDelay) + 's');
      if (isO && halo) g.appendChild(E('circle', { class: 'mg-halo', cx: px, cy: py, r: rOrange + 3, fill: 'none', stroke: 'var(--orange)', 'stroke-width': 1.1, style: { '--dl': (baseDelay + i * stepDelay) + 's' } }));
      g.appendChild(E('circle', { cx: px, cy: py, r: isO ? rOrange : rDot, fill: isO ? 'var(--orange)' : (darkBg ? 'var(--dot-dk)' : 'var(--dot)') }));
      parent.appendChild(g); out.push(g);
    }
    return out;
  }

  /* ---- mono micro-label ---- */
  function label(svg, x, y, text, opts = {}) {
    const el = E('text', { x, y, class: 'mg-lab' + (opts.dk ? ' mg-lab-dk' : '') + (opts.onDark ? ' mg-lab-on-dark' : ''), 'text-anchor': opts.anchor || 'start' }, text);
    if (opts.size) el.setAttribute('font-size', opts.size);
    if (opts.cls) el.classList.add(opts.cls);
    svg.appendChild(el); return el;
  }
  /* ---- orange [n] BRACKET stat ---- */
  function bracket(svg, x, y, text, opts = {}) {
    const el = E('text', { x, y, class: 'mg-bracket', 'text-anchor': opts.anchor || 'start' }, text);
    if (opts.size) el.setAttribute('font-size', opts.size);
    svg.appendChild(el); return el;
  }
  /* ---- dark tooltip with a key line + orange sub line ---- */
  function tip(svg, x, y, k, v, opts = {}) {
    const w = opts.w || 128, h = opts.h || 34;
    const g = E('g', { class: opts.reveal || 'mg-slide' });
    if (opts.dl != null) g.style.setProperty('--dl', opts.dl + 's');
    g.appendChild(E('rect', { class: 'mg-tip-bg', x, y, width: w, height: h, rx: 5 }));
    g.appendChild(E('text', { class: 'mg-tip-k', x: x + 14, y: y + 14 }, k));
    if (v != null) g.appendChild(E('text', { class: 'mg-tip-v', x: x + 14, y: y + 27 }, v));
    svg.appendChild(g); return g;
  }

  /* ---- count-up a numeric <text> on play (cancels cleanly on reset) ---- */
  function makeCountUp(ctx) {
    return function (node, to, opts = {}) {
      const { dur = 600, prefix = '', suffix = '', delay = 0 } = opts;
      const run = () => {
        const myId = ctx._playId, t0 = performance.now();
        (function step(t) {
          if (ctx._playId !== myId) return;            // a reset happened
          const k = Math.min(1, (t - t0) / dur);
          node.textContent = prefix + Math.round(to * (1 - Math.pow(1 - k, 2))) + suffix;
          if (k < 1) requestAnimationFrame(step);
        })(t0);
      };
      ctx.at(delay, run);
    };
  }

  /* ===========================================================================
     REGISTRY + MOUNT
     =========================================================================== */
  const REGISTRY = [];
  function register(meta, build) { REGISTRY.push({ meta, build }); }

  function buildCtx(svg) {
    const ctx = {
      svg, E, H, iso, rng, REDUCED,
      _beats: [], _timers: [], _playFns: [], _resetFns: [], _playId: 0, _playing: false,
      draw: (el, dl) => setDraw(el, dl),
      scatter: (parent, quad, opts) => scatter(parent, quad, opts),
      label: (x, y, t, o) => label(svg, x, y, t, o),
      bracket: (x, y, t, o) => bracket(svg, x, y, t, o),
      tip: (x, y, k, v, o) => tip(svg, x, y, k, v, o),
      // schedule a beat (runs on each play). If called while already playing
      // (e.g. nested inside another beat or a countUp), also fire it live so
      // late-scheduled work — like a nested countUp — never gets dropped.
      at(ms, fn) { ctx._beats.push([ms, fn]); if (ctx._playing) ctx._timers.push(setTimeout(fn, REDUCED ? 0 : ms)); },
      onPlay(fn) { ctx._playFns.push(fn); },
      onReset(fn) { ctx._resetFns.push(fn); },
    };
    ctx.countUp = makeCountUp(ctx);
    return ctx;
  }

  function play(ctx) {
    ctx._playId++;
    ctx.svg.classList.add('is-on');
    ctx._timers.forEach(clearTimeout); ctx._timers = [];
    const fire = () => {
      ctx._playing = true;
      ctx._beats.slice().forEach(([ms, fn]) => ctx._timers.push(setTimeout(fn, REDUCED ? 0 : ms)));
      ctx._playFns.forEach((f) => f());
    };
    if (REDUCED) fire(); else requestAnimationFrame(() => requestAnimationFrame(fire));
  }
  function reset(ctx) {
    ctx._playId++;
    ctx._playing = false;
    ctx.svg.classList.remove('is-on');
    ctx._timers.forEach(clearTimeout); ctx._timers = [];
    ctx._resetFns.forEach((f) => f());
  }

  function mountOne(entry, root, index) {
    const m = entry.meta;
    const row = H('section', 'mg-row');
    const wrap = H('div', 'mg-wrap');
    const grid = H('div', 'mg-grid2');

    const copy = H('div', 'copy');
    copy.appendChild(H('div', 'mg-idx', String(index + 1).padStart(2, '0') + ' / ' + String(REGISTRY.length).padStart(2, '0')));
    copy.appendChild(H('div', 'mg-eyebrow', m.eyebrow || ''));
    const h = H('h2', 'mg-h');
    const t = Array.isArray(m.title) ? m.title : [m.title || ''];
    h.appendChild(document.createTextNode(t[0]));
    if (t[1]) { h.appendChild(H('br')); const sp = H('span', 'm', t[1]); h.appendChild(sp); }
    copy.appendChild(h);
    if (m.lead) copy.appendChild(H('p', 'mg-lead', m.lead));
    if (m.mechanism) { const mt = H('div', 'mg-meta'); mt.appendChild(H('span', 'k', 'Mechanism')); mt.appendChild(H('span', 'v', m.mechanism)); copy.appendChild(mt); }

    const cell = H('div', 'mg-cell');
    const stage = H('div', 'mg-stage');
    const svg = E('svg', { class: 'mg-svg', viewBox: `0 0 ${VBW} ${VBH}`, 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid meet' });
    stage.appendChild(svg); cell.appendChild(stage);

    grid.appendChild(copy); grid.appendChild(cell); wrap.appendChild(grid); row.appendChild(wrap); root.appendChild(row);

    const ctx = buildCtx(svg);
    try { entry.build(ctx); } catch (e) { console.error('[MG build error]', m.slug, e); svg.appendChild(E('text', { x: 280, y: 210, 'text-anchor': 'middle', fill: 'var(--orange)', 'font-size': 12 }, 'build error: ' + m.slug)); }

    if (REDUCED || !('IntersectionObserver' in window)) { play(ctx); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) play(ctx); else reset(ctx); }, { threshold: 0.4 });
    io.observe(svg);
  }

  function mountAll(root) {
    root = root || document.getElementById('mg-root') || document.body;
    REGISTRY.forEach((entry, i) => mountOne(entry, root, i));
  }

  /* ---- STATIC mount: render ONE graphic fully-revealed, no motion ----
     Builds the SVG once, fires all beats synchronously (count-ups jump to final),
     adds is-on, and marks `.mg-static` so CSS snaps reveals to their end state
     with transitions/animations disabled. For decorative tiles. */
  function mountStatic(slug, host) {
    const entry = REGISTRY.find((e) => e.meta && e.meta.slug === slug);
    if (!entry) { console.warn('[MG] mountStatic: no graphic for', slug); return null; }
    const svg = E('svg', { class: 'mg-svg mg-static', viewBox: `0 0 ${VBW} ${VBH}`, 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid meet' });
    host.appendChild(svg);
    const ctx = buildCtx(svg);
    ctx.countUp = function (node, to, opts) { opts = opts || {}; node.textContent = (opts.prefix || '') + to + (opts.suffix || ''); };
    try { entry.build(ctx); } catch (e) { console.error('[MG static build]', slug, e); }
    svg.classList.add('is-on');
    ctx._playing = true;
    ctx._beats.slice().forEach((b) => { try { b[1](); } catch (e) {} });
    ctx._playFns.forEach((f) => { try { f(); } catch (e) {} });
    return svg;
  }

  /* Contact-sheet: every graphic in a compact grid, all forced to play at once
     (for triage / screenshot review). */
  function mountGrid(root) {
    root = root || document.getElementById('mg-root') || document.body;
    const grid = H('div', 'mg-cs-grid'); root.appendChild(grid);
    REGISTRY.forEach((entry, i) => {
      const fig = H('figure', 'mg-cs-cell');
      const cap = H('figcaption', 'mg-cs-cap');
      cap.innerHTML = '<b>' + String(i).padStart(2, '0') + '</b> ' + (entry.meta.slug || '') + ' · <span>' + (entry.meta.eyebrow || '') + '</span>';
      const cell = H('div', 'mg-cell');
      const stage = H('div', 'mg-stage');
      const svg = E('svg', { class: 'mg-svg', viewBox: `0 0 ${VBW} ${VBH}`, 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid meet' });
      stage.appendChild(svg); cell.appendChild(stage); fig.appendChild(cap); fig.appendChild(cell); grid.appendChild(fig);
      const ctx = buildCtx(svg);
      try { entry.build(ctx); } catch (e) { console.error('[grid build error]', entry.meta.slug, e); svg.appendChild(E('text', { x: 280, y: 210, 'text-anchor': 'middle', fill: 'var(--orange)', 'font-size': 14 }, 'ERR: ' + entry.meta.slug)); }
      play(ctx);
    });
  }

  return { E, H, rng, iso, setDraw, scatter, label, bracket, tip, register, mountAll, mountGrid, mountStatic, REGISTRY, VBW, VBH, REDUCED };
})();
