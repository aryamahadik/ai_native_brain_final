/* PRODUCTS — portfolio as tiles: static MG graphic (top half) + metadata (bottom half).
   Subnav = filters (health / owner). Click a tile → product detail. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var PT = { sel: null, health: 'all', owner: 'all', tab: 'overview', setPane: 'general', wfTab: 'flows' }; /* sel=null → grid; else detail */
  var GEN = {}; /* transient owner/health while editing General */
  /* [ownerId, health] */
  var META = { Checkout: ['al', 'healthy'], Onboarding: ['pk', 'at risk'], Billing: ['jm', 'healthy'], 'Mobile App': ['sl', 'healthy'], 'Cart API': ['ng', 'at risk'], Analytics: ['dh', 'healthy'] };
  /* [graphic slug, tagline] */
  var ART = { Checkout: ['funnel', 'Conversion & promo'], Onboarding: ['ladder', 'Activation flow'], Billing: ['stack-coins', 'Revenue & dunning'], 'Mobile App': ['globe', 'iOS · Android reach'], 'Cart API': ['pipeline', 'Core services'], Analytics: ['heatgrid', 'Instrumentation'] };
  var FALLBACK = ['vault', 'orbit', 'iso-city'];

  function pmeta(p) { return META[p] || ['al', 'healthy']; }
  function artFor(p, i) { return (ART[p] && ART[p][0]) || FALLBACK[i % FALLBACK.length]; }
  function tagFor(p) { return (ART[p] && ART[p][1]) || 'Product area'; }
  var PROD_CODE = {}, prodSeq = 0, DESC = {};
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
    U.$$('.ptile[data-prod]', root).forEach(function (t) { t.addEventListener('click', function () { PT.sel = this.getAttribute('data-prod'); PT.tab = 'overview'; PT.setPane = 'general'; render(root); syncSub(); }); });
    U.$('[data-newprod]', root) && U.$('[data-newprod]', root).addEventListener('click', newProductModal);
    mountArt(root);
  }

  function detail(root, p) {
    var m = pmeta(p), owner = S.member(m[0]);
    root.innerHTML =
      '<div class="view__pad view__pad--wide">' +
        '<button class="btn btn--sm btn--ghost" data-back style="margin-bottom:14px;padding-left:6px">' + w.icon('chevLeft', 14) + 'All products</button>' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">PRODUCT · ' + prodCode(p) + '</div><h1>' + esc(p) + '</h1>' +
          '<div class="phead__sub"><span class="status"><span class="dot dot--' + (m[1] === 'healthy' ? 'success' : 'warn') + '"></span>' + m[1] + '</span><span>·</span><span class="row gap2">' + U.avatar(owner.name, { cls: 'avatar--sm' }) + 'owner ' + esc(owner.name) + '</span></div>' +
          (DESC[p] ? '<p class="faint" style="font-size:var(--t-sm);margin-top:8px;max-width:560px">' + esc(DESC[p]) + '</p>' : '') + '</div>' +
          '<div class="row gap2"><button class="btn btn--accent btn--pill" data-new>' + w.icon('plus', 14) + 'New initiative</button></div></div>' +
        '<div class="tabs ptabs">' +
          [['overview', 'Overview', ''], ['settings', 'Settings', 'settings']].map(function (t) {
            return '<button class="tab' + (PT.tab === t[0] ? ' tab--active' : '') + '" data-tab="' + t[0] + '">' + (t[2] ? w.icon(t[2], 13) : '') + t[1] + '</button>';
          }).join('') +
        '</div>' +
        '<div data-tabbody></div>' +
      '</div>';
    U.$('[data-back]', root).addEventListener('click', function () { PT.sel = null; PT.tab = 'overview'; render(root); syncSub(); });
    U.$('[data-new]', root) && U.$('[data-new]', root).addEventListener('click', function () { location.hash = '#/initiatives'; });
    U.$$('[data-tab]', root).forEach(function (b) { b.addEventListener('click', function () { PT.tab = this.getAttribute('data-tab'); detail(root, p); }); });
    var body = U.$('[data-tabbody]', root);
    if (PT.tab === 'settings') renderSettings(body, p, root);
    else renderOverview(body, p, root);
  }

  /* -------- OVERVIEW tab -------- */
  function renderOverview(body, p, root) {
    var inits = S.state.initiatives.filter(function (i) { return i.product === p && !i.archived; });
    var st = pstats(p);
    body.innerHTML =
      '<div class="pdetail-hero"><div class="ptile__art ptile__art--banner" data-mg="' + artFor(p, 0) + '"></div></div>' +
      '<div class="kpis" style="margin:18px 0">' +
        '<div class="kpi"><span class="kpi__l">Active initiatives</span><span class="kpi__v">' + String(inits.length).padStart(2, '0') + '</span></div>' +
        '<div class="kpi"><span class="kpi__l">Captured signals</span><span class="kpi__v kpi__v--accent">' + fmtSig(st.sig) + '</span></div>' +
        '<div class="kpi"><span class="kpi__l">Avg confidence</span><span class="kpi__v">' + st.avg.toFixed(2) + '</span></div>' +
        '<div class="kpi"><span class="kpi__l">Decision-ready</span><span class="kpi__v">' + String(st.ready).padStart(2, '0') + '</span></div>' +
      '</div>' +
        '<div class="block"><div class="block__head"><h3 style="font-size:var(--t-subtitle)">Initiatives</h3><span class="tab__count">' + inits.length + '</span></div>' +
          (inits.length ? '<div class="ini-box"><table class="ini-tbl"><tbody>' + inits.map(function (it) {
            return '<tr data-open="' + it.id + '" style="cursor:pointer"><td><div class="ini-name"><span class="ini-name__t">' + esc(it.name) + '</span><span class="ini-name__m">' + (it.type === 'Problem' ? '<span class="dot dot--danger"></span>' : '<span class="dot dot--info"></span>') + esc(it.type) + ' · ' + esc(it.stage) + '</span></div></td><td style="width:110px">' + U.ladder(it.stageIdx, 5, true) + '</td><td class="td-right" style="width:84px"><span class="ini-conf__n ' + (it.conf >= .7 ? 'ini-conf__n--ready' : it.conf < .5 ? 'ini-conf__n--low' : '') + '">' + it.conf.toFixed(2) + '</span></td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="empty" style="padding:32px"><p>No active initiatives for this product yet.</p></div>') + '</div>';
    U.$$('[data-open]', body).forEach(function (r) { r.addEventListener('click', function () { location.hash = '#/initiatives/' + this.getAttribute('data-open'); }); });
    mountArt(body);
  }

  /* -------- SETTINGS tab (feature nav + page) -------- */
  function membersOf(p) {
    var ids = [pmeta(p)[0]];
    S.state.initiatives.forEach(function (i) { if (i.product === p && !i.archived && i.owner && ids.indexOf(i.owner) < 0) ids.push(i.owner); });
    return ids.map(function (id) { return S.member(id); }).filter(Boolean);
  }
  function setHead(t, d) { return '<div class="pset-head"><h2>' + esc(t) + '</h2>' + (d ? '<p class="faint" style="font-size:var(--t-sm);margin-top:4px;max-width:580px;line-height:1.5">' + esc(d) + '</p>' : '') + '</div>'; }

  function renderSettings(body, p, root) {
    var FEATURES = [['general', 'settings', 'General'], ['workflows', 'node', 'Workflows'], ['sources', 'bolt', 'Signal sources'], ['members', 'team', 'Members'], ['danger', 'flag', 'Danger zone']];
    body.innerHTML =
      '<div class="psettings">' +
        '<nav class="pset-nav"><div class="pset-nav__group">Product settings</div>' +
          FEATURES.map(function (f) {
            var badge = f[0] === 'workflows' ? (w.actWorkflowCount ? w.actWorkflowCount(p) : '') : f[0] === 'members' ? membersOf(p).length : '';
            return '<button class="pset-item' + (PT.setPane === f[0] ? ' pset-item--active' : '') + (f[0] === 'danger' ? ' pset-item--danger' : '') + '" data-setpane="' + f[0] + '">' + w.icon(f[1], 16) + '<span class="pset-item__t">' + f[2] + '</span>' + (badge !== '' ? '<span class="pset-item__badge">' + badge + '</span>' : '') + '</button>';
          }).join('') +
        '</nav>' +
        '<div class="pset-main" data-setbody></div>' +
      '</div>';
    U.$$('[data-setpane]', body).forEach(function (b) { b.addEventListener('click', function () { PT.setPane = this.getAttribute('data-setpane'); renderSettings(body, p, root); }); });
    renderSetPane(U.$('[data-setbody]', body), p, root, body);
  }
  function renderSetPane(host, p, root, body) {
    var pane = PT.setPane || 'general';
    if (pane === 'workflows') return setWorkflows(host, p, body);
    if (pane === 'sources') return setSources(host, p);
    if (pane === 'members') return setMembers(host, p);
    if (pane === 'danger') return setDanger(host, p, root);
    return setGeneral(host, p, root);
  }

  function setGeneral(host, p, root) {
    var m = pmeta(p); GEN.owner = m[0]; GEN.health = m[1];
    host.innerHTML = setHead('General', 'Identity and ownership for this product. Renaming it updates every linked initiative.') +
      '<div class="set-sec"><div class="set-sec__head"><h3 style="font-size:var(--t-subtitle)">Details</h3></div>' +
        '<div class="field"><span class="label">Product name</span><input class="input" data-g="name" value="' + esc(p) + '"></div>' +
        '<div class="row gap3" style="margin-top:12px"><div class="field grow"><span class="label">Owner</span>' +
          U.dd({ value: m[0], placeholder: 'Owner', options: S.state.members.map(function (mm) { return { value: mm.id, label: mm.name, avatar: mm.name, sub: mm.role }; }), onChange: function (v) { GEN.owner = v; }, width: 170 }) + '</div>' +
          '<div class="field grow"><span class="label">Health</span>' +
          U.dd({ value: m[1], options: [{ value: 'healthy', label: 'Healthy', dot: 'var(--success)' }, { value: 'at risk', label: 'At risk', dot: 'var(--warn)' }], onChange: function (v) { GEN.health = v; }, width: 150 }) + '</div></div>' +
        '<div class="field" style="margin-top:12px"><span class="label">Description</span><textarea class="textarea" data-g="desc" rows="3" placeholder="What this product covers">' + esc(DESC[p] || '') + '</textarea></div>' +
        '<div class="row between" style="margin-top:16px;align-items:center"><span class="faint mono" style="font-size:var(--t-xs)">' + prodCode(p) + '</span><button class="btn btn--accent btn--pill" data-gsave>' + w.icon('check', 14) + 'Save changes</button></div>' +
      '</div>';
    U.$('[data-gsave]', host) && U.$('[data-gsave]', host).addEventListener('click', function () { saveGeneral(p, root); });
  }
  function saveGeneral(p, root) {
    var nameEl = U.$('[data-g="name"]'), descEl = U.$('[data-g="desc"]');
    var name = (nameEl && nameEl.value.trim()) || p;
    var desc = (descEl && descEl.value.trim()) || '';
    var owner = GEN.owner || pmeta(p)[0], health = GEN.health || pmeta(p)[1];
    if (name !== p) {
      var idx = S.state.products.indexOf(p); if (idx >= 0) S.state.products[idx] = name;
      if (ART[p]) { ART[name] = ART[p]; delete ART[p]; }
      if (PROD_CODE[p]) { PROD_CODE[name] = PROD_CODE[p]; delete PROD_CODE[p]; }
      if (w.ACTWF && w.ACTWF[p]) { w.ACTWF[name] = w.ACTWF[p]; delete w.ACTWF[p]; }
      delete META[p]; delete DESC[p];
      S.state.initiatives.forEach(function (i) { if (i.product === p) i.product = name; });
      PT.sel = name; p = name;
    }
    META[name] = [owner, health]; if (desc) DESC[name] = desc; else delete DESC[name];
    U.toast('Saved · ' + name, { kind: 'success' });
    detail(root, name); syncSub();
  }

  function setWorkflows(host, p, body) {
    host.innerHTML = setHead('Workflows', 'The states each initiative in this product moves work through — a state can branch to multiple next states. Every initiative’s Act board follows what you set here.') +
      '<div class="seg seg--box" style="margin-bottom:16px">' +
        [['flows', 'Workflows'], ['templates', 'Templates'], ['official', 'Official']].map(function (t) { return '<button class="seg__item' + (PT.wfTab === t[0] ? ' seg__item--active' : '') + '" data-wftab="' + t[0] + '">' + t[1] + '</button>'; }).join('') +
      '</div><div data-wfhost></div>';
    U.$$('[data-wftab]', host).forEach(function (b) { b.addEventListener('click', function () { PT.wfTab = this.getAttribute('data-wftab'); setWorkflows(host, p, body); }); });
    var wfhost = U.$('[data-wfhost]', host);
    function badge() { if (!body) return; var bb = U.$('[data-setpane="workflows"] .pset-item__badge', body); if (bb && w.actWorkflowCount) bb.textContent = w.actWorkflowCount(p); }
    if (PT.wfTab === 'templates') { if (w.actWorkflowTemplates) w.actWorkflowTemplates(wfhost, p, badge); }
    else if (PT.wfTab === 'official') { if (w.actWorkflowOfficial) w.actWorkflowOfficial(wfhost, p, badge); }
    else { if (w.actWorkflowEditor) w.actWorkflowEditor(wfhost, p, badge); }
  }

  function setSources(host, p) {
    var SRC = [['Stripe', 42, 'Payments & checkout events'], ['Sentry', 31, 'Errors & performance traces'], ['Support', 18, 'Tickets & conversations'], ['Datadog', 9, 'Infra & uptime metrics']];
    host.innerHTML = setHead('Signal sources', 'Connected systems feeding signals into this product. Weights reflect each source’s share of captured signal.') +
      '<div class="set-sec"><div class="set-sec__head"><h3 style="font-size:var(--t-subtitle)">Connected</h3></div>' +
        SRC.map(function (s, i) {
          return '<div class="set-row"><div class="row gap3" style="min-width:0"><span style="flex:none">' + U.brandLogo(s[0], 20) + '</span><div class="col gap1" style="min-width:0"><span class="strong" style="font-size:var(--t-sm)">' + esc(s[0]) + '</span><span class="faint" style="font-size:var(--t-xs)">' + esc(s[2]) + '</span></div></div>' +
            '<div class="row gap3" style="align-items:center;flex:none"><div class="bar" style="width:120px"><div class="bar__fill" style="width:' + s[1] + '%;background:' + (i === 0 ? 'var(--accent)' : 'var(--text-3)') + '"></div></div><span class="mono faint" style="font-size:var(--t-xs);width:34px;text-align:right">' + s[1] + '%</span></div></div>';
        }).join('') +
        '<div style="margin-top:14px"><button class="btn btn--pill" data-connect>' + w.icon('plus', 14) + 'Connect source</button></div>' +
      '</div>';
    U.$('[data-connect]', host) && U.$('[data-connect]', host).addEventListener('click', function () { location.hash = '#/integrations'; });
  }

  function setMembers(host, p) {
    var mem = membersOf(p), ownerId = pmeta(p)[0];
    host.innerHTML = setHead('Members', 'People with access to this product, drawn from its owner and initiative leads.') +
      '<div class="set-sec"><div class="set-sec__head"><h3 style="font-size:var(--t-subtitle)">Team</h3></div>' +
        mem.map(function (mm) {
          return '<div class="set-row"><div class="row gap3" style="min-width:0">' + U.avatar(mm.name, { cls: 'avatar--sm' }) + '<div class="col gap1" style="min-width:0"><span class="strong" style="font-size:var(--t-sm)">' + esc(mm.name) + '</span><span class="faint" style="font-size:var(--t-xs)">' + esc(mm.title || mm.role) + '</span></div></div>' +
            '<span class="chip">' + (mm.id === ownerId ? 'Owner' : esc(mm.perm || 'Member')) + '</span></div>';
        }).join('') +
        '<div style="margin-top:14px"><button class="btn btn--pill" data-invite>' + w.icon('plus', 14) + 'Add member</button></div>' +
      '</div>';
    U.$('[data-invite]', host) && U.$('[data-invite]', host).addEventListener('click', function () { location.hash = '#/team'; });
  }

  function setDanger(host, p, root) {
    host.innerHTML = setHead('Danger zone', 'Irreversible actions for this product.') +
      '<div class="card card--danger card--pad"><div class="row between" style="align-items:center;gap:16px"><div class="col gap1" style="min-width:0"><span class="strong" style="color:var(--danger)">Delete product</span><span class="faint" style="font-size:var(--t-xs)">Removes ' + esc(p) + ' from the catalog. Linked initiatives are unlinked. This can’t be undone.</span></div><button class="btn btn--danger btn--pill" data-deletep style="flex:none">' + w.icon('trash', 14) + 'Delete product</button></div></div>';
    U.$('[data-deletep]', host) && U.$('[data-deletep]', host).addEventListener('click', function () { deleteProduct(p); });
  }

  function deleteProduct(p) {
    var n = S.state.initiatives.filter(function (i) { return i.product === p && !i.archived; }).length;
    U.modal({ eyebrow: 'DELETE PRODUCT', title: 'Delete ' + p + '?',
      body: '<p class="faint" style="font-size:var(--t-sm)">This removes the product from the catalog' + (n ? '. Its <b class="strong">' + n + '</b> active initiative' + (n > 1 ? 's' : '') + ' will be unlinked from a product' : '') + '. This can\'t be undone.</p>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), (function () {
        var b = U.el('<button class="btn btn--danger btn--pill">' + w.icon('trash', 14) + 'Delete product</button>');
        b.addEventListener('click', function () {
          var idx = S.state.products.indexOf(p); if (idx >= 0) S.state.products.splice(idx, 1);
          delete META[p]; delete DESC[p]; delete ART[p]; delete PROD_CODE[p];
          PT.sel = null;
          U.$$('.scrim,.modal').forEach(function (node) { node.remove(); });
          U.toast('Deleted product · ' + p, { kind: 'danger' }); w.ATMOS_REMOUNT();
        }); return b;
      })()] });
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
        owners.map(function (o) { var mem = S.member(o); return U.subItem({ avatar: mem.name, label: mem.name, badge: prods.filter(function (p) { return pmeta(p)[0] === o; }).length, active: PT.owner === o, attr: ' data-po="' + o + '"' }); }).join('') });
    U.$$('[data-ph]', el).forEach(function (b) { b.addEventListener('click', function () { PT.health = this.getAttribute('data-ph'); PT.sel = null; w.VIEWS.products(U.$('#view')); syncSub(); }); });
    U.$$('[data-po]', el).forEach(function (b) { b.addEventListener('click', function () { var o = this.getAttribute('data-po'); PT.owner = PT.owner === o ? 'all' : o; PT.sel = null; w.VIEWS.products(U.$('#view')); syncSub(); }); });
    U.$('[data-newprod]', el) && U.$('[data-newprod]', el).addEventListener('click', newProductModal);
  };

  function newProductModal(existing) {
    var editing = typeof existing === 'string' ? existing : null;
    var cur = editing ? pmeta(editing) : ['al', 'healthy'];
    newProductModal._owner = cur[0]; newProductModal._health = cur[1];
    U.modal({ eyebrow: editing ? 'EDIT PRODUCT' : 'NEW PRODUCT', title: editing ? 'Edit ' + editing : 'Add a product',
      body: '<div class="col gap4"><div class="field"><span class="label">Product name</span><input class="input" data-np="name" placeholder="e.g. Subscriptions" value="' + (editing ? esc(editing) : '') + '"></div>' +
        '<div class="row gap3"><div class="field grow"><span class="label">Owner</span>' + U.dd({ value: cur[0], placeholder: 'Owner', options: S.state.members.map(function (m) { return { value: m.id, label: m.name, avatar: m.name, sub: m.role }; }), onChange: function (v) { newProductModal._owner = v; }, width: 150 }) + '</div>' +
        '<div class="field grow"><span class="label">Health</span>' + U.dd({ value: cur[1], options: [{ value: 'healthy', label: 'Healthy', dot: 'var(--success)' }, { value: 'at risk', label: 'At risk', dot: 'var(--warn)' }], onChange: function (v) { newProductModal._health = v; }, width: 130 }) + '</div></div>' +
        '<div class="field"><span class="label">Description</span><textarea class="textarea" data-np="desc" rows="2" placeholder="What this product covers">' + (editing ? esc(DESC[editing] || '') : '') + '</textarea></div></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), (function () {
        var b = U.el('<button class="btn btn--accent btn--pill">' + w.icon(editing ? 'check' : 'plus', 14) + (editing ? 'Save changes' : 'Add product') + '</button>');
        b.addEventListener('click', function () {
          var nm = U.$('[data-np="name"]'); var name = (nm && nm.value.trim()) || (editing || 'New product');
          var dn = U.$('[data-np="desc"]'); var desc = (dn && dn.value.trim()) || '';
          var owner = newProductModal._owner || 'al', health = newProductModal._health || 'healthy';
          if (editing) {
            if (name !== editing) {
              var idx = S.state.products.indexOf(editing); if (idx >= 0) S.state.products[idx] = name;
              if (ART[editing]) { ART[name] = ART[editing]; delete ART[editing]; }
              if (PROD_CODE[editing]) { PROD_CODE[name] = PROD_CODE[editing]; delete PROD_CODE[editing]; }
              delete META[editing]; delete DESC[editing];
              S.state.initiatives.forEach(function (i) { if (i.product === editing) i.product = name; });
            }
            META[name] = [owner, health]; DESC[name] = desc; PT.sel = name;
            U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); U.toast('Updated product · ' + name, { kind: 'success' }); w.ATMOS_REMOUNT();
          } else {
            S.state.products.unshift(name); META[name] = [owner, health]; if (desc) DESC[name] = desc; PT.sel = null;
            U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); U.toast('Added product · ' + name, { kind: 'success' }); w.ATMOS_REMOUNT();
          }
        }); return b;
      })()] });
  }
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.products = render;
})(window);
