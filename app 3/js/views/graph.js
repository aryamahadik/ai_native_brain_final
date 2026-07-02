/* VALIDATION GRAPH — KG explorer. Large SVG graph + node inspector rail. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var GT = { sel: null, filter: { entity: true, signal: true, kg: true } };
  var COL = { core: 'var(--ink-panel)', entity: 'var(--accent)', signal: 'var(--info)', kg: 'var(--success)' };

  var NODES = [
    { id: 'core', label: 'Checkout failures', kind: 'core', r: 30 },
    { id: 'n1', label: 'Coupon validator', kind: 'entity' }, { id: 'n2', label: 'Tax API', kind: 'entity' },
    { id: 'n3', label: 'Edge cache', kind: 'entity' }, { id: 'n4', label: 'Retry scheduler', kind: 'entity' },
    { id: 's1', label: 'Apple Pay drop', kind: 'signal' }, { id: 's2', label: 'Burst load', kind: 'signal' },
    { id: 's3', label: 'p99 latency', kind: 'signal' }, { id: 's4', label: 'Decline code', kind: 'signal' },
    { id: 'k1', label: 'Session resume', kind: 'kg' }, { id: 'k2', label: 'Cart token', kind: 'kg' },
    { id: 'k3', label: 'Standard terms', kind: 'kg' }, { id: 'k4', label: 'Funnel step 3', kind: 'kg' }
  ];
  var EDGES = [['core', 'n1'], ['core', 'n2'], ['core', 's1'], ['core', 's2'], ['core', 's3'], ['n1', 'n3'], ['n1', 's2'], ['n2', 's3'], ['n2', 'k1'], ['s1', 'k2'], ['s2', 'core'], ['n4', 'n2'], ['s4', 'n4'], ['k4', 's1'], ['k3', 'n2'], ['n3', 's3']];
  function layout(W, H) {
    var cx = W / 2, cy = H / 2; NODES[0].x = cx; NODES[0].y = cy;
    var rings = { entity: [], signal: [], kg: [] }; NODES.slice(1).forEach(function (n) { rings[n.kind].push(n); });
    var radii = { entity: Math.min(W, H) * .22, signal: Math.min(W, H) * .36, kg: Math.min(W, H) * .47 };
    Object.keys(rings).forEach(function (k, ri) {
      rings[k].forEach(function (n, i) { var a = (i / rings[k].length) * Math.PI * 2 + ri * 0.6; n.x = cx + Math.cos(a) * radii[k]; n.y = cy + Math.sin(a) * radii[k]; n.r = n.r || (k === 'signal' ? 13 : 16); });
    });
  }

  function render(root) {
    root.innerHTML =
      '<div class="split" style="min-height:calc(var(--vh100) - 52px)"><div class="split__main">' +
        '<div class="view__pad" style="padding:16px 20px 0;max-width:none">' +
          (w.GRAPHCTX ? '<div class="ctxbar" style="margin-bottom:10px"><span class="row gap2">' + w.icon('share', 14) + '<span class="faint" style="font-size:var(--t-xs)">Graph filtered to</span> <b class="strong">' + esc(w.GRAPHCTX.label) + '</b></span><button class="btn btn--sm btn--ghost" data-clearg>Clear</button></div>' : '') +
          '<div class="phead" style="margin-bottom:10px"><div class="phead__title"><div class="eyebrow">KNOWLEDGE GRAPH</div><h1 style="font-size:24px">Validation graph</h1></div>' +
          '<div class="row gap2"><button class="btn btn--sm" data-fit>' + w.icon('target', 13) + 'Fit</button><button class="btn btn--sm">' + w.icon('upload', 13) + 'Export</button></div></div></div>' +
        '<div style="flex:1;position:relative;min-height:420px" id="gcanvas"></div></div>' +
        railHtml() +
      '</div>';
    drawGraph(U.$('#gcanvas', root));
    wire(root);
  }
  function drawGraph(canvas) {
    var W = canvas.clientWidth || 700, H = canvas.clientHeight || 460; layout(W, H);
    var vis = NODES.filter(function (n) { return n.kind === 'core' || GT.filter[n.kind]; });
    var visIds = {}; vis.forEach(function (n) { visIds[n.id] = 1; });
    var byId = {}; NODES.forEach(function (n) { byId[n.id] = n; });
    var nbr = {}; if (GT.sel) { EDGES.forEach(function (e) { if (e[0] === GT.sel) nbr[e[1]] = 1; if (e[1] === GT.sel) nbr[e[0]] = 1; }); }
    var edges = EDGES.filter(function (e) { return visIds[e[0]] && visIds[e[1]]; }).map(function (e) {
      var a = byId[e[0]], b = byId[e[1]]; var on = GT.sel && (e[0] === GT.sel || e[1] === GT.sel);
      return '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="' + (on ? 'var(--accent)' : 'var(--hairline)') + '" stroke-width="' + (on ? 2 : 1.3) + '"/>';
    }).join('');
    var circles = vis.map(function (n) {
      var dim = GT.sel && n.id !== GT.sel && !nbr[n.id] && n.kind !== 'core';
      var fill = n.kind === 'core' ? COL.core : (n.id === GT.sel ? COL[n.kind] : 'var(--over)');
      var txtFill = n.kind === 'core' || n.id === GT.sel ? '#fff' : 'var(--text-2)';
      return '<g class="gnode" data-node="' + n.id + '" style="cursor:pointer;opacity:' + (dim ? .3 : 1) + ';transition:opacity .2s">' +
        '<circle cx="' + n.x + '" cy="' + n.y + '" r="' + n.r + '" fill="' + fill + '" stroke="' + COL[n.kind] + '" stroke-width="' + (n.kind === 'core' || n.id === GT.sel ? 0 : 1.6) + '"/>' +
        '<text x="' + n.x + '" y="' + (n.kind === 'core' ? n.y + 4 : n.y + n.r + 12) + '" text-anchor="middle" font-family="var(--mono)" font-size="9.5" fill="' + (n.kind === 'core' ? '#fff' : 'var(--text-2)') + '">' + esc(n.label) + '</text></g>';
    }).join('');
    canvas.innerHTML = '<svg width="100%" height="100%" viewBox="0 0 ' + W + ' ' + H + '" style="position:absolute;inset:0">' + edges + circles + '</svg>';
    U.$$('.gnode', canvas).forEach(function (g) { g.addEventListener('click', function () { GT.sel = this.getAttribute('data-node'); render(U.$('#view')); }); });
  }
  function railHtml() {
    var sel = GT.sel ? NODES.find(function (n) { return n.id === GT.sel; }) : null;
    var legend = '<div class="rail-sec"><div class="rail-sec__h"><span class="eyebrow">LAYERS</span></div>' +
      [['entity', 'Entities'], ['signal', 'Live signals'], ['kg', 'KG nodes']].map(function (l) {
        return '<label class="row between" style="padding:6px 0;cursor:pointer"><span class="status" style="font-size:var(--t-xs)"><span class="dot" style="background:' + COL[l[0]] + '"></span>' + l[1] + '</span><span class="switch" style="width:30px;height:18px"><input type="checkbox" data-layer="' + l[0] + '"' + (GT.filter[l[0]] ? ' checked' : '') + '><span class="switch__track"></span><span class="switch__thumb" style="width:14px;height:14px"></span></span></label>';
      }).join('') + '</div>';
    var detail = sel ? '<div class="rail-sec fade-in"><div class="eyebrow" style="margin-bottom:8px">' + (sel.kind === 'core' ? 'PROBLEM' : sel.kind.toUpperCase()) + '</div>' +
      '<h3 style="font-size:var(--t-subtitle);margin-bottom:10px">' + esc(sel.label) + '</h3>' +
      '<div class="row gap4" style="margin-bottom:14px"><div class="col gap1"><span class="metric__label">Grounding</span><span class="num strong" style="font-size:17px;color:var(--accent)">' + (sel.kind === 'core' ? '0.74' : (0.5 + Math.random() * 0.4).toFixed(2)) + '</span></div><div class="col gap1"><span class="metric__label">Edges</span><span class="num strong" style="font-size:17px">' + EDGES.filter(function (e) { return e[0] === sel.id || e[1] === sel.id; }).length + '</span></div></div>' +
      '<div class="field"><span class="label">Connected to</span><div class="tchip-row">' + EDGES.filter(function (e) { return e[0] === sel.id || e[1] === sel.id; }).map(function (e) { var o = e[0] === sel.id ? e[1] : e[0]; var nn = NODES.find(function (n) { return n.id === o; }); return '<span class="tchip">' + esc(nn.label) + '</span>'; }).join('') + '</div></div></div>' :
      '<div class="rail-sec"><div class="empty" style="padding:32px 12px"><div class="empty__icon">' + w.icon('node', 20) + '</div><p style="font-size:var(--t-xs)">Click any node to inspect its grounded edges and confidence.</p></div></div>';
    return '<aside class="split__rail split__rail--wide">' + detail + legend +
      '<div class="rail-sec"><div class="rail-sec__h"><span class="eyebrow">STATS</span></div><div class="row between" style="font-size:var(--t-xs);color:var(--text-2);padding:4px 0"><span>Nodes</span><span class="mono">' + NODES.length + '</span></div><div class="row between" style="font-size:var(--t-xs);color:var(--text-2);padding:4px 0"><span>Edges</span><span class="mono">' + EDGES.length + '</span></div><div class="row between" style="font-size:var(--t-xs);color:var(--text-2);padding:4px 0"><span>Avg grounding</span><span class="mono" style="color:var(--accent)">0.63</span></div></div></aside>';
  }
  function wire(root) {
    U.$$('[data-layer]', root).forEach(function (c) { c.addEventListener('change', function () { GT.filter[this.getAttribute('data-layer')] = this.checked; render(root); }); });
    U.$('[data-fit]', root) && U.$('[data-fit]', root).addEventListener('click', function () { GT.sel = null; render(root); });
    U.$('[data-clearg]', root) && U.$('[data-clearg]', root).addEventListener('click', function () { w.GRAPHCTX = null; render(root); });
  }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.graph = function (el) {
    el.innerHTML = U.subnavShell({ sub: 'KNOWLEDGE', title: 'Validation graph',
      body: '<div class="subnav__group">Saved views</div>' +
        U.subItem({ icon: 'share', label: 'Full graph', active: true }) +
        U.subItem({ icon: 'star', label: 'Checkout cluster' }) +
        U.subItem({ icon: 'target', label: 'High-grounding only' }) +
        '<div class="subnav__group">Initiatives</div>' +
        S.state.initiatives.filter(function (i) { return !i.archived; }).slice(0, 5).map(function (i) { return U.subItem({ icon: 'node', label: i.name, attr: ' data-ini="' + i.id + '"' }); }).join('') });
    U.$$('[data-ini]', el).forEach(function (b) { b.addEventListener('click', function () { U.toast('Focused graph on initiative'); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.graph = render;
})(window);
