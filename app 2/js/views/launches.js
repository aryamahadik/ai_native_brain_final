/* LAUNCHES — every post-ship outcome graph from every initiative's Measure phase,
   shown as green (improving) / red (regressing) line graphs, filterable. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var LF = { outcome: 'all', product: 'all', owner: 'all', impact: 'all' };

  function collect() {
    var out = [];
    S.state.initiatives.forEach(function (it) {
      (it._measure || []).forEach(function (g) { out.push({ g: g, init: it }); });
    });
    return out;
  }
  function ownerName(id) { var m = S.member(id); return m ? m.name : id; }
  function pass(x) {
    if (LF.outcome === 'good' && !x.g.good) return false;
    if (LF.outcome === 'bad' && x.g.good) return false;
    if (LF.product !== 'all' && x.init.product !== LF.product) return false;
    if (LF.owner !== 'all' && x.init.owner !== LF.owner) return false;
    if (LF.impact !== 'all' && x.init.impact !== LF.impact) return false;
    return true;
  }

  function render(root) {
    var all = collect(), shown = all.filter(pass);
    var nGood = all.filter(function (x) { return x.g.good; }).length, nBad = all.length - nGood;
    var inits = all.reduce(function (s, x) { return s.indexOf(x.init.id) > -1 ? s : s.concat(x.init.id); }, []).length;
    var seg = [['all', 'All', all.length], ['good', 'Improving', nGood], ['bad', 'Regressing', nBad]];
    root.innerHTML =
      '<div class="view__pad view__pad--wide">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">POST-SHIP OUTCOMES</div><h1>Launches</h1>' +
          '<div class="phead__sub"><span class="num">' + all.length + '</span><span>tracked metrics</span><span>·</span><span>from ' + inits + ' initiatives</span>' + (nBad ? '<span>·</span><span style="color:var(--danger)">' + nBad + ' regressing</span>' : '') + '</div></div>' +
          '<div class="row gap2"><span class="seg seg--box">' + seg.map(function (s2) { return '<button class="seg__item ' + (LF.outcome === s2[0] ? 'seg__item--active' : '') + '" data-out="' + s2[0] + '">' + s2[1] + ' <span class="seg__n">' + s2[2] + '</span></button>'; }).join('') + '</span></div></div>' +
        (function () {
          var chips = [];
          if (LF.product !== 'all') chips.push('<span class="faint" style="font-size:var(--t-xs)">Product</span> <b class="strong">' + esc(LF.product) + '</b>');
          if (LF.owner !== 'all') chips.push('<span class="faint" style="font-size:var(--t-xs)">Owner</span> ' + U.avatar(ownerName(LF.owner), { cls: 'avatar--sm' }) + ' <b class="strong">' + esc(ownerName(LF.owner)) + '</b>');
          if (LF.impact !== 'all') chips.push('<span class="faint" style="font-size:var(--t-xs)">Impact</span> <b class="strong">' + esc(LF.impact) + '</b>');
          return chips.length ? '<div class="ctxbar"><span class="row gap2">' + w.icon('filter', 14) + chips.join('<span class="faint">·</span>') + '</span><button class="btn btn--sm btn--ghost" data-clearall>Clear</button></div>' : '';
        })() +
        (shown.length ? '<div class="lgrid">' + shown.map(function (x) { return w.measureGraphCard(x.g, x.init, { showFrom: true, clickable: true }); }).join('') + '</div>'
          : '<div class="empty" style="padding:60px 0;text-align:center"><div class="faint">No metrics match this filter.</div></div>') +
      '</div>';
    U.$$('[data-out]', root).forEach(function (b) { b.addEventListener('click', function () { LF.outcome = this.getAttribute('data-out'); render(root); syncSub(); }); });
    U.$('[data-clearall]', root) && U.$('[data-clearall]', root).addEventListener('click', function () { LF.product = 'all'; LF.owner = 'all'; LF.impact = 'all'; render(root); syncSub(); });
    U.$$('[data-ginit]', root).forEach(function (c) { c.addEventListener('click', function () { w.openInitiativeAt(this.getAttribute('data-ginit'), 'Measure'); }); });
  }

  function syncSub() { var el = U.$('#subnav'); if (el && w.SUBNAV.launches) w.SUBNAV.launches(el); }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.launches = function (el) {
    var all = collect();
    var nGood = all.filter(function (x) { return x.g.good; }).length, nBad = all.length - nGood;
    var products = all.reduce(function (s, x) { return s.indexOf(x.init.product) > -1 ? s : s.concat(x.init.product); }, []);
    var owners = all.reduce(function (s, x) { return s.indexOf(x.init.owner) > -1 ? s : s.concat(x.init.owner); }, []);
    var impacts = ['High', 'Medium', 'Low'].filter(function (im) { return all.some(function (x) { return x.init.impact === im; }); });
    el.innerHTML = U.subnavShell({ sub: 'DELIVERY', title: 'Launches',
      body: '<div class="subnav__group">Outcome</div>' +
        U.subItem({ icon: 'activity', label: 'All metrics', badge: all.length, active: LF.outcome === 'all', attr: ' data-sout="all"' }) +
        U.subItem({ icon: 'arrowUp', label: 'Improving', badge: nGood, active: LF.outcome === 'good', attr: ' data-sout="good"' }) +
        U.subItem({ icon: 'arrowDn', label: 'Regressing', badge: nBad, active: LF.outcome === 'bad', attr: ' data-sout="bad"' }) +
        '<div class="subnav__group">By owner</div>' +
        owners.map(function (o) { return U.subItem({ avatar: ownerName(o), label: ownerName(o), badge: all.filter(function (x) { return x.init.owner === o; }).length, active: LF.owner === o, attr: ' data-sowner="' + esc(o) + '"' }); }).join('') +
        '<div class="subnav__group">By impact</div>' +
        impacts.map(function (im) { return U.subItem({ icon: 'flag', label: im, badge: all.filter(function (x) { return x.init.impact === im; }).length, active: LF.impact === im, attr: ' data-simpact="' + esc(im) + '"' }); }).join('') +
        '<div class="subnav__group">By product</div>' +
        products.map(function (p) { return U.subItem({ label: p, badge: all.filter(function (x) { return x.init.product === p; }).length, active: LF.product === p, attr: ' data-sprod="' + esc(p) + '"' }); }).join('') });
    U.$$('[data-sout]', el).forEach(function (b) { b.addEventListener('click', function () { LF.outcome = this.getAttribute('data-sout'); w.VIEWS.launches(U.$('#view')); syncSub(); }); });
    U.$$('[data-sowner]', el).forEach(function (b) { b.addEventListener('click', function () { var o = this.getAttribute('data-sowner'); LF.owner = LF.owner === o ? 'all' : o; w.VIEWS.launches(U.$('#view')); syncSub(); }); });
    U.$$('[data-simpact]', el).forEach(function (b) { b.addEventListener('click', function () { var im = this.getAttribute('data-simpact'); LF.impact = LF.impact === im ? 'all' : im; w.VIEWS.launches(U.$('#view')); syncSub(); }); });
    U.$$('[data-sprod]', el).forEach(function (b) { b.addEventListener('click', function () { var p = this.getAttribute('data-sprod'); LF.product = LF.product === p ? 'all' : p; w.VIEWS.launches(U.$('#view')); syncSub(); }); });
  };
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.launches = render;
})(window);
