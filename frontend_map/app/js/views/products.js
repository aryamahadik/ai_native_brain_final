/* PRODUCTS — portfolio as tiles: static MG graphic (top half) + metadata (bottom half).
   Subnav = filters (health / owner). Click a tile → product detail. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var PT = { sel: null, health: 'all', owner: 'all' }; /* sel=null → grid; else detail */
  /* [ownerId, health] */
  var META = { Checkout: ['al', 'healthy'], Onboarding: ['pk', 'at risk'], Billing: ['jm', 'healthy'], 'Mobile App': ['sl', 'healthy'], 'Cart API': ['ng', 'at risk'], Analytics: ['dh', 'healthy'] };
  /* [graphic slug, tagline] */
  var ART = { Checkout: ['funnel', 'Conversion & promo'], Onboarding: ['ladder', 'Activation flow'], Billing: ['stack-coins', 'Revenue & dunning'], 'Mobile App': ['globe', 'iOS · Android reach'], 'Cart API': ['pipeline', 'Core services'], Analytics: ['heatgrid', 'Instrumentation'] };
  var FALLBACK = ['vault', 'orbit', 'iso-city'];

  function pmeta(p) { return META[p] || ['al', 'healthy']; }
  function artFor(p, i) { return (ART[p] && ART[p][0]) || FALLBACK[i % FALLBACK.length]; }
  function tagFor(p) { return (ART[p] && ART[p][1]) || 'Product area'; }
  var PROD_CODE = {}, prodSeq = 0;
  function prodCode(p) { if (!PROD_CODE[p]) PROD_CODE[p] = 'PRD-' + (++prodSeq); return PROD_CODE[p]; }
  function pstats(p) {
    var inits = S.state.initiatives.filter(function (i) { return i.product === p && !i.archived; });
    var sig = inits.reduce(function (a, i) { return a + i.signals; }, 0);
    var avg = inits.length ? inits.reduce(function (a, i) { return a + i.conf; }, 0) / inits.length : 0;
    return { inits: inits, sig: sig, avg: avg, ready: inits.filter(function (i) { return i.conf >= .7; }).length };
  }
  function fmtSig(s) { return s >= 1000 ? (s / 1000).toFixed(1) + 'k' : s; }
  function mountArt(root) { U.$$('.ptile__art[data-mg]', root).forEach(function (el) { if (w.MG) { el.innerHTML = ''; w.MG.mountStatic(el.getAttribute('data-mg'), el); } }); }

  function render(root) { S.state.products.forEach(prodCode); if (PT.sel) detail(root, PT.sel); else grid(root); }

  function grid(root) {
    var prods = S.state.products.filter(function (p) {
      var m = pmeta(p);
      if (PT.health !== 'all' && m[1] !== PT.health) return false;
      if (PT.owner !== 'all' && m[0] !== PT.owner) return false;
      return true;
    });
    root.innerHTML =
      '<div class="view__pad view__pad--wide">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">CATALOG</div><h1>Products</h1>' +
          '<div class="phead__sub"><span class="num">' + S.state.products.length + '</span><span>products</span><span>·</span><span>' + S.state.initiatives.filter(function (i) { return !i.archived; }).length + ' active initiatives</span></div></div>' +
          '<button class="btn btn--accent btn--pill" data-newprod>' + w.icon('plus', 14) + 'New product</button></div>' +
        (prods.length ? '<div class="ptile-grid">' + prods.map(function (p, i) {
          var m = pmeta(p), st = pstats(p), owner = S.member(m[0]);
          return '<div class="ptile" data-prod="' + esc(p) + '" role="button" tabindex="0">' +
            '<div class="ptile__art" data-mg="' + artFor(p, i) + '"></div>' +
            '<div class="ptile__body">' +
              '<div class="ptile__top"><div class="col gap1" style="min-width:0"><span class="ptile__name">' + esc(p) + '</span><span class="ptile__tag"><span class="ent-code">' + prodCode(p) + '</span> · ' + esc(tagFor(p)) + '</span></div>' +
                '<span class="status none" style="font-size:var(--t-xs);flex:none"><span class="dot dot--' + (m[1] === 'healthy' ? 'success' : 'warn') + '"></span>' + m[1] + '</span></div>' +
              '<div class="ptile__foot"><span class="row gap2">' + U.avatar(owner.name, { cls: 'avatar--sm' }) + '<span class="faint" style="font-size:var(--t-xs)">' + esc(owner.name.split(' ')[0]) + '</span></span>' +
                '<span class="ptile__stats"><b class="strong">' + st.inits.length + '</b> init · <b class="strong">' + fmtSig(st.sig) + '</b> sig · <b class="strong">' + st.avg.toFixed(2) + '</b></span></div>' +
            '</div></div>';
        }).join('') + '</div>' : '<div class="empty" style="padding:60px 0;text-align:center"><div class="faint">No products match this filter.</div></div>') +
      '</div>';
    U.$$('.ptile[data-prod]', root).forEach(function (t) { t.addEventListener('click', function () { PT.sel = this.getAttribute('data-prod'); render(root); syncSub(); }); });
    U.$('[data-newprod]', root) && U.$('[data-newprod]', root).addEventListener('click', newProductModal);
    mountArt(root);
  }

  function detail(root, p) {
    var inits = S.state.initiatives.filter(function (i) { return i.product === p && !i.archived; });
    var st = pstats(p), m = pmeta(p), owner = S.member(m[0]);
    root.innerHTML =
      '<div class="view__pad view__pad--wide">' +
        '<button class="btn btn--sm btn--ghost" data-back style="margin-bottom:14px;padding-left:6px">' + w.icon('chevLeft', 14) + 'All products</button>' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">PRODUCT · ' + prodCode(p) + '</div><h1>' + esc(p) + '</h1>' +
          '<div class="phead__sub"><span class="status"><span class="dot dot--' + (m[1] === 'healthy' ? 'success' : 'warn') + '"></span>' + m[1] + '</span><span>·</span><span class="row gap2">' + U.avatar(owner.name, { cls: 'avatar--sm' }) + 'owner ' + esc(owner.name) + '</span></div></div>' +
          '<button class="btn btn--accent btn--pill" data-new>' + w.icon('plus', 14) + 'New initiative</button></div>' +
        '<div class="kpis" style="margin-bottom:18px">' +
          '<div class="kpi"><span class="kpi__l">Active initiatives</span><span class="kpi__v">' + String(inits.length).padStart(2, '0') + '</span></div>' +
          '<div class="kpi"><span class="kpi__l">Captured signals</span><span class="kpi__v kpi__v--accent">' + fmtSig(st.sig) + '</span></div>' +
          '<div class="kpi"><span class="kpi__l">Avg confidence</span><span class="kpi__v">' + st.avg.toFixed(2) + '</span></div>' +
          '<div class="kpi"><span class="kpi__l">Decision-ready</span><span class="kpi__v">' + String(st.ready).padStart(2, '0') + '</span></div>' +
        '</div>' +
        '<div class="detail-grid"><div class="col" style="gap:0">' +
          '<div class="block"><div class="block__head"><h3 style="font-size:var(--t-subtitle)">Initiatives</h3><span class="tab__count">' + inits.length + '</span></div>' +
            (inits.length ? '<table class="ini-tbl"><tbody>' + inits.map(function (it) {
              return '<tr data-open="' + it.id + '" style="cursor:pointer"><td><div class="ini-name"><span class="ini-name__t">' + esc(it.name) + '</span><span class="ini-name__m">' + (it.type === 'Problem' ? '<span class="dot dot--danger"></span>' : '<span class="dot dot--info"></span>') + esc(it.type) + ' · ' + esc(it.stage) + '</span></div></td><td style="width:110px">' + U.ladder(it.stageIdx, 5, true) + '</td><td class="td-right" style="width:84px"><span class="ini-conf__n ' + (it.conf >= .7 ? 'ini-conf__n--ready' : it.conf < .5 ? 'ini-conf__n--low' : '') + '">' + it.conf.toFixed(2) + '</span></td></tr>';
            }).join('') + '</tbody></table>' : '<div class="empty" style="padding:32px"><p>No active initiatives for this product yet.</p></div>') + '</div>' +
        '</div>' +
        '<div class="drail">' +
          '<div class="drail__card" style="padding:0;overflow:hidden;background:var(--fill-2)"><div class="ptile__art ptile__art--rail" data-mg="' + artFor(p, 0) + '"></div></div>' +
          '<div class="drail__card"><span class="eyebrow">TOP SIGNAL SOURCES</span>' + ['Stripe', 'Sentry', 'Support', 'Datadog'].map(function (s, i) { var pct = [42, 31, 18, 9][i]; return '<div style="margin-bottom:9px"><div class="row between" style="font-size:var(--t-xs);color:var(--text-2);margin-bottom:3px"><span class="row gap2">' + U.brandLogo(s, 14) + s + '</span><span class="mono">' + pct + '%</span></div><div class="bar"><div class="bar__fill" style="width:' + pct + '%;background:' + (i === 0 ? 'var(--accent)' : 'var(--fill-2)') + '"></div></div></div>'; }).join('') + '</div>' +
        '</div></div>' +
      '</div>';
    U.$('[data-back]', root).addEventListener('click', function () { PT.sel = null; render(root); syncSub(); });
    U.$$('[data-open]', root).forEach(function (r) { r.addEventListener('click', function () { location.hash = '#/initiatives/' + this.getAttribute('data-open'); }); });
    U.$('[data-new]', root) && U.$('[data-new]', root).addEventListener('click', function () { location.hash = '#/initiatives'; });
    mountArt(root);
  }

  function syncSub() { var el = U.$('#subnav'); if (el && w.SUBNAV.products) w.SUBNAV.products(el); }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.products = function (el) {
    var prods = S.state.products;
    var healthy = prods.filter(function (p) { return pmeta(p)[1] === 'healthy'; }).length;
    var risk = prods.length - healthy;
    var owners = prods.reduce(function (s, p) { var o = pmeta(p)[0]; return s.indexOf(o) > -1 ? s : s.concat(o); }, []);
    el.innerHTML = U.subnavShell({ sub: 'CATALOG', title: 'Products',
      actions: '<button class="btn btn--icon btn--ghost btn--sm" data-newprod title="New product">' + w.icon('plus', 15) + '</button>',
      body: '<div class="subnav__group">Health</div>' +
        U.subItem({ icon: 'grid', label: 'All products', badge: prods.length, active: PT.health === 'all', attr: ' data-ph="all"' }) +
        U.subItem({ icon: 'check', label: 'Healthy', badge: healthy, active: PT.health === 'healthy', attr: ' data-ph="healthy"' }) +
        U.subItem({ icon: 'flag', label: 'At risk', badge: risk, active: PT.health === 'at risk', attr: ' data-ph="at risk"' }) +
        '<div class="subnav__group">Owners</div>' +
        owners.map(function (o) { var mem = S.member(o); return U.subItem({ label: mem.name, badge: prods.filter(function (p) { return pmeta(p)[0] === o; }).length, active: PT.owner === o, attr: ' data-po="' + o + '"' }); }).join('') });
    U.$$('[data-ph]', el).forEach(function (b) { b.addEventListener('click', function () { PT.health = this.getAttribute('data-ph'); PT.sel = null; w.VIEWS.products(U.$('#view')); syncSub(); }); });
    U.$$('[data-po]', el).forEach(function (b) { b.addEventListener('click', function () { var o = this.getAttribute('data-po'); PT.owner = PT.owner === o ? 'all' : o; PT.sel = null; w.VIEWS.products(U.$('#view')); syncSub(); }); });
    U.$('[data-newprod]', el) && U.$('[data-newprod]', el).addEventListener('click', newProductModal);
  };

  function newProductModal() {
    newProductModal._owner = 'al'; newProductModal._health = 'healthy';
    U.modal({ eyebrow: 'NEW PRODUCT', title: 'Add a product',
      body: '<div class="col gap4"><div class="field"><span class="label">Product name</span><input class="input" data-np="name" placeholder="e.g. Subscriptions"></div>' +
        '<div class="row gap3"><div class="field grow"><span class="label">Owner</span>' + U.dd({ value: 'al', placeholder: 'Owner', options: S.state.members.map(function (m) { return { value: m.id, label: m.name, avatar: m.name, sub: m.role }; }), onChange: function (v) { newProductModal._owner = v; }, width: 150 }) + '</div>' +
        '<div class="field grow"><span class="label">Health</span>' + U.dd({ value: 'healthy', options: [{ value: 'healthy', label: 'Healthy', dot: 'var(--success)' }, { value: 'at risk', label: 'At risk', dot: 'var(--warn)' }], onChange: function (v) { newProductModal._health = v; }, width: 130 }) + '</div></div>' +
        '<div class="field"><span class="label">Description</span><textarea class="textarea" rows="2" placeholder="What this product covers"></textarea></div></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), (function () { var b = U.el('<button class="btn btn--accent btn--pill">' + w.icon('plus', 14) + 'Add product</button>'); b.addEventListener('click', function () { var nm = U.$('[data-np="name"]'); var name = (nm && nm.value.trim()) || 'New product'; S.state.products.unshift(name); META[name] = [newProductModal._owner || 'al', newProductModal._health || 'healthy']; PT.sel = null; U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); U.toast('Added product · ' + name, { kind: 'success' }); w.ATMOS_REMOUNT(); }); return b; })()] });
  }
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.products = render;
})(window);
