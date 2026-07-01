/* ============================================================================
   INITIATIVES — the flagship workspace.
   List (Table / Kanban / Graph) + per-initiative 5-phase detail workspace.
   ========================================================================== */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  /* unique entity IDs (shown everywhere, Jira-style) */
  function iniCode(it) { return 'INI-' + String(it.id).replace(/\D/g, ''); }
  function hypCode(i) { return 'HYP-' + (i + 1); }
  function solCode(i) { return 'SOL-' + (i + 1); }
  w.iniCode = iniCode;
  var LS = { view: 'table', q: '', product: '', stage: '', owner: '', type: '', hasVal: false, archived: false, staleOnly: false, needsVal: false };

  /* ---------- helpers ---------- */
  function confCls(c) { return c >= .7 ? 'ini-conf__n--ready' : c < .5 ? 'ini-conf__n--low' : ''; }
  function metaLine(it) {
    return '<span>' + esc(it.type) + '</span><span>·</span><span>' + esc(it.category) + '</span><span>·</span><span>' + esc(it.product) + '</span>';
  }
  function teamHtml(it) {
    var o = S.member(it.owner);
    var a = it.assignee ? S.member(it.assignee) : null;
    var h = '<span class="avatar-stack">' + U.avatar(o.name, { cls: 'avatar--sm' });
    if (a) h += U.avatar(a.name, { cls: 'avatar--sm' });
    h += '</span>';
    return h;
  }
  /* impact rendered as 3 signal bars — magnitude you can read at a glance */
  function impactGlyph(level) {
    var on = level === 'High' ? 3 : level === 'Medium' ? 2 : 1;
    var s = '';
    for (var i = 1; i <= 3; i++) s += '<i' + (i <= on ? ' class="on"' : '') + '></i>';
    return '<span class="ms__bars ms__bars--' + level.toLowerCase() + '">' + s + '</span>';
  }
  /* deterministic product token color so each product reads as its own thing */
  function productDot(p) { return '<span class="ms__pdot" style="background:' + U.avColor(p) + '"></span>'; }
  /* the creative "spec strip" that replaces the old row of identical chips */
  function specStrip(it) {
    var o = S.member(it.owner);
    var typeCls = it.type === 'Problem' ? 'is-problem' : 'is-opp';
    var div = '<span class="ms__div"></span>';
    return '<div class="dhead__meta metastrip">' +
      '<span class="ms__code">' + iniCode(it) + '</span>' + div +
      '<span class="ms__item ms__type ' + typeCls + '"><span class="ms__tdot"></span>' + esc(it.type) + '</span>' + div +
      '<span class="ms__item ms__product">' + productDot(it.product) + esc(it.product) + '</span>' + div +
      '<span class="ms__item ms__impact ms__impact--' + it.impact.toLowerCase() + '">' + impactGlyph(it.impact) + esc(it.impact) + ' impact</span>' + div +
      '<button class="ms__owner" data-setowner title="Change owner">' + U.avatar(o.name, { cls: 'avatar--sm' }) + '<span class="ms__owner-txt"><span class="ms__owner-k">Owner</span><span class="ms__owner-n">' + esc(o.name) + '</span></span>' + w.icon('chevDown', 11) + '</button>' +
      '</div>';
  }
  function filtered() {
    return S.state.initiatives.filter(function (it) {
      if (!LS.archived && it.archived) return false;
      if (LS.archived && !it.archived) return false;
      if (LS.q && it.name.toLowerCase().indexOf(LS.q.toLowerCase()) < 0) return false;
      if (LS.product && it.product !== LS.product) return false;
      if (LS.stage && it.stage !== LS.stage) return false;
      if (LS.owner && it.owner !== LS.owner) return false;
      if (LS.type && it.type !== LS.type) return false;
      if (LS.hasVal && it.conf < .5) return false;
      if (LS.staleOnly && !it.stale) return false;
      if (LS.needsVal && it.conf >= .5) return false;
      return true;
    });
  }

  /* ====================================================== LIST ============ */
  function renderList(root) {
    var all = S.state.initiatives;
    var active = all.filter(function (i) { return !i.archived; });
    var stale = active.filter(function (i) { return i.stale; }).length;
    var arch = all.filter(function (i) { return i.archived; }).length;

    var sel = function (k, label, opts) {
      return U.dd({ value: LS[k], placeholder: label, options: [{ value: '', label: label }].concat(opts), onChange: function (v) { LS[k] = v; renderList(root); } });
    };

    root.innerHTML =
      '<div class="view__pad view__pad--wide fade-in" style="padding-bottom:0">' +
        '<div class="phead"><div class="phead__title">' +
          '<div class="eyebrow">PRODUCT OPERATIONS</div>' +
          '<h1>Initiatives</h1>' +
          '<div class="phead__sub"><span class="num">' + active.length + '</span><span>active</span>' +
            (stale ? '<span>·</span><span class="dot dot--warn"></span><span>' + stale + ' stale</span>' : '') +
            '<span>·</span><span>' + arch + ' archived</span></div>' +
        '</div>' +
        '<div class="row gap2">' +
          '<div class="seg seg--box" data-viewseg>' +
            ['table', 'kanban', 'graph'].map(function (v) { return '<button class="seg__item ' + (LS.view === v ? 'seg__item--active' : '') + '" data-view="' + v + '">' + v[0].toUpperCase() + v.slice(1) + '</button>'; }).join('') +
          '</div>' +
          '<button class="btn" data-export>' + w.icon('upload', 14) + 'Export</button>' +
          '<button class="btn btn--accent btn--pill" data-newini>' + w.icon('plus', 14) + 'New initiative</button>' +
        '</div></div>' +

        '<div class="filterbar">' +
          '<div class="search grow" style="max-width:280px">' + w.icon('search', 14) + '<input class="input" data-f="q" placeholder="Search initiatives…" value="' + esc(LS.q) + '"></div>' +
          sel('product', 'All products', S.state.products.map(function (p) { return { value: p, label: p }; })) +
          sel('stage', 'All stages', S.STAGES.map(function (s) { return { value: s, label: s }; })) +
          sel('owner', 'All owners', S.state.members.map(function (m) { return { value: m.id, label: m.name, avatar: m.name, sub: m.role }; })) +
          sel('type', 'All types', [{ value: 'Problem', label: 'Problem', dot: 'var(--danger)' }, { value: 'Opportunity', label: 'Opportunity', dot: 'var(--success)' }]) +
          '<div class="row gap2" style="margin-left:4px"><label class="switch"><input type="checkbox" data-f="hasVal"' + (LS.hasVal ? ' checked' : '') + '><span class="switch__track"></span><span class="switch__thumb"></span></label><span class="faint" style="font-size:var(--t-xs)">Has validation</span></div>' +
          '<button class="btn btn--sm btn--ghost" data-arch style="margin-left:auto">' + w.icon('archive', 14) + (LS.archived ? 'Active' : 'Archived (' + arch + ')') + '</button>' +
        '</div>' +
        '<div class="activefilters" data-chips></div>' +
        '<div data-listbody></div>' +
      '</div>';

    renderBody(U.$('[data-listbody]', root));
    renderChips(U.$('[data-chips]', root));
    wireList(root);
  }

  function renderChips(box) {
    var chips = [];
    [['product', LS.product], ['stage', LS.stage], ['type', LS.type]].forEach(function (p) { if (p[1]) chips.push([p[0], p[1], p[1]]); });
    if (LS.owner) chips.push(['owner', LS.owner, S.member(LS.owner).name]);
    if (LS.hasVal) chips.push(['hasVal', true, 'Has validation']);
    box.innerHTML = chips.map(function (c) { return '<span class="chip chip--accent chip--mono" data-rmchip="' + c[0] + '">' + esc(String(c[2]).toUpperCase()) + '<span class="chip__x" data-rmchip="' + c[0] + '">' + w.icon('x', 11) + '</span></span>'; }).join('') +
      (chips.length ? '<button class="btn btn--sm btn--ghost" data-clearf>Clear all</button>' : '');
  }

  function renderBody(box) {
    var rows = filtered();
    if (!rows.length) { box.innerHTML = emptyState(); return; }
    if (LS.view === 'table') box.innerHTML = tableHtml(rows);
    else if (LS.view === 'kanban') box.innerHTML = kanbanHtml(rows);
    else box.innerHTML = graphEmpty();
    wireBody(box);
  }

  function tableHtml(rows) {
    return '<table class="ini-tbl"><thead><tr>' +
      '<th style="width:34%">Initiative</th><th>Phase</th><th class="td-right">Signals</th><th>Confidence</th><th>Team</th><th>Updated</th><th></th></tr></thead><tbody>' +
      rows.map(function (it) {
        return '<tr data-open="' + it.id + '">' +
          '<td><div class="ini-name"><span class="ini-name__t">' + esc(it.name) + '</span>' +
            '<span class="ini-name__m"><span class="ent-code">' + iniCode(it) + '</span>' + (it.type === 'Problem' ? '<span class="dot dot--danger"></span>' : '<span class="dot dot--info"></span>') + metaLine(it) + (it.stale ? '<span class="dot dot--warn" title="Stale"></span>' : '') + '</span></div></td>' +
          '<td><div class="col gap1">' + U.ladder(it.stageIdx, 5, true) + '<span class="label" style="letter-spacing:.08em">' + esc(it.stage) + '</span></div></td>' +
          '<td class="td-right td-num muted">' + it.signals + '</td>' +
          '<td><div class="ini-conf"><span class="ini-conf__n ' + confCls(it.conf) + '">' + it.conf.toFixed(2) + '</span><span class="bar ini-conf__bar"><span class="bar__fill" style="width:' + (it.conf * 100) + '%"></span></span></div></td>' +
          '<td>' + teamHtml(it) + '</td>' +
          '<td class="mono faint" style="font-size:var(--t-xs)">' + esc(it.updated) + (it.updated === 'now' ? '' : ' ago') + '</td>' +
          '<td class="td-right"><button class="btn btn--icon btn--ghost btn--sm rowmenu" data-rowmenu="' + it.id + '">' + w.icon('dots', 15) + '</button></td>' +
          '</tr>';
      }).join('') + '</tbody></table>';
  }

  function kanbanHtml(rows) {
    return '<div class="kanban">' + S.STAGES.map(function (st) {
      var items = rows.filter(function (i) { return i.stage === st; });
      return '<div class="kcol"><div class="kcol__head"><span class="kcol__dot" style="background:' + S.STAGE_DOT[st] + '"></span><span class="kcol__name">' + esc(st) + '</span><span class="kcol__n">' + items.length + '</span></div>' +
        items.map(function (it) {
          return '<div class="kcard" data-open="' + it.id + '"><div class="row between gap2"><span class="ini-name__m">' + (it.type === 'Problem' ? '<span class="dot dot--danger"></span>' : '<span class="dot dot--info"></span>') + esc(it.type) + '</span><span class="ini-conf__n ' + confCls(it.conf) + '" style="font-size:13px">' + it.conf.toFixed(2) + '</span></div>' +
            '<div class="kcard__t">' + esc(it.name) + '</div>' +
            '<div class="kcard__foot"><span class="ini-name__m"><span class="ent-code">' + iniCode(it) + '</span> · ' + esc(it.product) + '</span>' + teamHtml(it) + '</div></div>';
        }).join('') +
        '<button class="btn btn--sm btn--ghost" data-newini style="justify-content:flex-start;width:100%;color:var(--text-3)">' + w.icon('plus', 14) + 'Add</button>' +
        '</div>';
    }).join('') + '</div>';
  }

  function graphEmpty() {
    return '<div class="empty" style="padding:80px 24px"><div class="empty__icon">' + w.icon('node', 22) + '</div>' +
      '<h3 style="font-size:16px">Initiative graph</h3><p style="max-width:420px">Relationships across initiatives, signals and entities render here. Open an initiative and visit <b class="strong">Validate</b> to see the live signal graph.</p>' +
      '<a class="btn btn--pill" data-view="table" href="javascript:void 0">Back to table</a></div>';
  }
  function emptyState() {
    return '<div class="empty"><div class="empty__icon">' + w.icon('star', 22) + '</div><h3 style="font-size:16px">Nothing matches these filters</h3><p>Adjust or clear the filters to see initiatives.</p><button class="btn btn--pill" data-clearf>Clear filters</button></div>';
  }

  function wireList(root) {
    U.$$('[data-view]', root).forEach(function (b) { b.addEventListener('click', function () { LS.view = this.getAttribute('data-view'); LS.archived = LS.archived; renderList(root); }); });
    U.$('[data-newini]', root) && U.$$('[data-newini]', root).forEach(function (b) { b.addEventListener('click', newInitiativeModal); });
    U.$('[data-export]', root).addEventListener('click', function () { U.toast('Exported ' + filtered().length + ' initiatives to CSV'); });
    U.$('[data-arch]', root).addEventListener('click', function () { LS.archived = !LS.archived; renderList(root); });
    U.$$('[data-f]', root).forEach(function (f) {
      var ev = f.tagName === 'SELECT' || f.type === 'checkbox' ? 'change' : 'input';
      f.addEventListener(ev, function () {
        var k = this.getAttribute('data-f');
        LS[k] = this.type === 'checkbox' ? this.checked : this.value;
        if (k === 'q') { renderBody(U.$('[data-listbody]', root)); renderChips(U.$('[data-chips]', root)); }
        else renderList(root);
      });
    });
    wireChips(root);
  }
  function wireChips(root) {
    U.$$('[data-rmchip]', root).forEach(function (c) { c.addEventListener('click', function (e) { e.stopPropagation(); var k = this.getAttribute('data-rmchip'); LS[k] = (k === 'hasVal') ? false : ''; renderList(root); }); });
    U.$('[data-clearf]', root) && U.$$('[data-clearf]', root).forEach(function (b) { b.addEventListener('click', function () { LS.q = ''; LS.product = ''; LS.stage = ''; LS.owner = ''; LS.type = ''; LS.hasVal = false; renderList(root); }); });
  }

  function wireBody(box) {
    var root = box.closest('.view') || document;
    U.$$('[data-open]', box).forEach(function (r) { r.addEventListener('click', function (e) { if (e.target.closest('[data-rowmenu]')) return; location.hash = '#/initiatives/' + this.getAttribute('data-open'); }); });
    U.$$('[data-rowmenu]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); rowMenu(this, this.getAttribute('data-rowmenu')); }); });
    U.$$('[data-newini]', box).forEach(function (b) { b.addEventListener('click', newInitiativeModal); });
    U.$$('[data-view]', box).forEach(function (b) { b.addEventListener('click', function () { LS.view = this.getAttribute('data-view'); var rr = U.$('#view'); renderList(rr); }); });
    U.$$('[data-clearf]', box).forEach(function (b) { b.addEventListener('click', function () { LS.q = LS.product = LS.stage = LS.owner = LS.type = ''; LS.hasVal = false; var rr = U.$('#view'); renderList(rr); }); });
  }

  function rowMenu(anchor, id) {
    var it = S.getInitiative(id);
    U.menu(anchor, [
      { label: 'Open', icon: 'eye', onClick: function () { location.hash = '#/initiatives/' + id; } },
      { label: 'Open source investigation', icon: 'spark', onClick: function () { location.hash = '#/chat'; U.toast('Opening the source investigation in Chat', { kind: 'accent' }); } },
      { label: 'Advance phase', icon: 'arrowR', onClick: function () { S.advance(id); U.toast('Advanced to ' + S.getInitiative(id).stage); } },
      { label: 'Reassign', icon: 'team', onClick: function () { U.toast('Reassign ' + esc(it.name)); } },
      { sep: true },
      { label: it.archived ? 'Restore' : 'Archive', icon: 'archive', onClick: function () { S.archive(id); U.toast((it.archived ? 'Restored' : 'Archived') + ' · ' + esc(it.name)); } },
      { label: 'Delete', icon: 'trash', danger: true, onClick: function () { S.remove(id); U.toast('Deleted ' + esc(it.name)); } }
    ]);
  }

  function newInitiativeModal() {
    var members = S.state.members, products = S.state.products;
    /* every picker is our spec dropdown (U.dd → .menu popover), never a native <select> */
    var st = { type: 'Problem', product: products[0] || '', impact: 'High', owner: (members[0] && members[0].id) || 'al' };
    var typeDD = U.dd({ value: st.type, placeholder: 'Type', options: [
        { value: 'Problem', label: 'Problem', dot: 'var(--danger)' },
        { value: 'Opportunity', label: 'Opportunity', dot: 'var(--success)' }
      ], onChange: function (v) { st.type = v; } });
    var productDD = U.dd({ value: st.product, placeholder: 'Product', options: products.map(function (p) { return { value: p, label: p }; }), onChange: function (v) { st.product = v; } });
    var impactDD = U.dd({ value: st.impact, placeholder: 'Impact', options: [
        { value: 'High', label: 'High', dot: 'var(--danger)' },
        { value: 'Medium', label: 'Medium', dot: 'var(--warn)' },
        { value: 'Low', label: 'Low', dot: 'var(--text-3)' }
      ], onChange: function (v) { st.impact = v; } });
    var ownerDD = U.dd({ value: st.owner, placeholder: 'Owner', options: members.map(function (m) { return { value: m.id, label: m.name, avatar: m.name, sub: m.role }; }), onChange: function (v) { st.owner = v; } });
    U.modal({
      eyebrow: 'NEW INITIATIVE', title: 'Frame the problem',
      body:
        '<div class="col gap4">' +
          '<div class="field"><span class="label">Name</span><input class="input" data-ni="name" placeholder="e.g. Checkout abandons on slow networks"></div>' +
          '<div class="row gap3"><div class="field grow"><span class="label">Type</span>' + typeDD + '</div>' +
            '<div class="field grow"><span class="label">Product</span>' + productDD + '</div></div>' +
          '<div class="row gap3"><div class="field grow"><span class="label">Impact</span>' + impactDD + '</div>' +
            '<div class="field grow"><span class="label">Owner</span>' + ownerDD + '</div></div>' +
          '<div class="field"><span class="label">Working problem statement</span><textarea class="textarea" data-ni="problem" rows="3" placeholder="What signal made you open this? The AI will refine it in Identify."></textarea></div>' +
          '<div class="card card--frame" style="padding:11px 13px"><div class="row gap2"><span class="thinking"><i></i><i></i><i></i></span><span class="faint" style="font-size:var(--t-xs)">On submit, Identify will cluster related signals and draft an AI problem statement.</span></div></div>' +
        '</div>',
      foot: [
        U.el('<button class="btn btn--pill" data-close>Cancel</button>'),
        (function () { var b = U.el('<button class="btn btn--accent btn--pill">' + w.icon('plus', 14) + 'Create initiative</button>'); b.addEventListener('click', function () {
          var g = function (k) { var n = U.$('[data-ni="' + k + '"]'); return n ? n.value : ''; };
          var name = g('name').trim() || 'Untitled initiative';
          var it = S.addInitiative({ name: name, type: st.type, product: st.product, impact: st.impact, category: 'Quick fix', owner: st.owner || 'al', assignee: null, problem: g('problem') || 'Working problem statement pending AI refinement.', stage: 'Identify' });
          U.$$('.scrim,.modal').forEach(function (n) { n.remove(); });
          U.toast('Created · ' + name, { kind: 'success' });
          location.hash = '#/initiatives/' + it.id;
        }); return b; })()
      ]
    });
  }

  /* ==================================================== DETAIL ============ */
  var DLS = {}; /* per-initiative phase state: { id: phase } */
  /* open an initiative directly at a given phase (used by Launches → Measure) */
  w.openInitiativeAt = function (id, phase) { DLS[id] = phase; location.hash = '#/initiatives/' + id; };
  /* open a SPECIFIC task's expanded ticket page on an initiative's Act board — so external
     views (e.g. My tasks) land on the exact same ticket UI built here. Injects the task into
     the initiative's Act model if it isn't there yet, then deep-links straight to its page. */
  w.openInitiativeTicket = function (iniId, seed) {
    var it = S.getInitiative(iniId); if (!it || !seed) return false;
    var m = actModel(it), t = findT(m, seed.id);
    if (!t) {
      var wf = m.workflows.find(function (w0) { return w0.type === seed.type; }) || m.workflows[0];
      var ord = orderedStages(wf), stage = (ord[Math.max(0, Math.min(seed.si || 0, ord.length - 1))] || ord[0]).id;
      t = mk({ id: seed.id, title: seed.title, wf: wf.id, stage: stage, who: seed.who || ME, rep: seed.rep || ME, pri: seed.pri || 'P3', est: seed.est || 8, due: seed.due || null, labels: seed.labels || [], desc: seed.desc || '', acceptance: seed.acceptance || '', tech: seed.tech || '', bug: seed.type === 'bug', severity: seed.type === 'bug' ? (seed.severity || 'S2') : null });
      m.tasks.push(t);
    }
    ACT.open = t.id; ACT.board = t.wf; DLS[iniId] = 'Act';
    if (location.hash === '#/initiatives/' + iniId) renderDetail(U.$('#view'), iniId);
    else location.hash = '#/initiatives/' + iniId;
    return true;
  };
  /* shared post-ship graph card — used by an initiative's Measure pane AND the Launches grid */
  w.measureGraphCard = function (g, init, opts) {
    opts = opts || {};
    var col = g.good ? 'var(--success)' : 'var(--danger)';
    /* derive the display unit/scale from the `current` label so hover values read like the card
       (e.g. '$1.42M' on a series in $K, '3.1%', '312ms') instead of the raw series numbers. */
    var last = g.series[g.series.length - 1];
    var m = String(g.current).match(/^([^0-9-]*)(-?[0-9][0-9.,]*)\s*(.*)$/);
    var pre = m ? m[1] : '', num = m ? parseFloat(m[2].replace(/,/g, '')) : last, suf = m ? m[3] : '';
    var scale = (last && num) ? num / last : 1;
    var fmt = function (v) {
      var r = Math.round(v * scale * 100) / 100;
      return pre + (Math.abs(r) >= 1000 ? r.toLocaleString('en-US') : r) + suf;
    };
    var labels = g.series.map(function (v, i) {
      return i === 0 ? 'baseline' : (i === g.series.length - 1 ? 'latest' : 'reading ' + (i + 1));
    });
    return '<div class="lgraph"' + (opts.clickable && init ? ' data-ginit="' + init.id + '"' : '') + '>' +
      '<div class="lgraph__top"><div style="min-width:0">' +
        '<div class="lgraph__metric">' + esc(g.label) + '</div>' +
        (opts.showFrom && init ? '<div class="lgraph__from">' + esc(init.name) + '</div>' : '<div class="lgraph__from mono">shipped ' + esc(g.shipped) + '</div>') +
        '</div><span class="lgraph__delta" style="color:' + col + '">' + esc(g.delta) + '</span></div>' +
      '<div class="lgraph__chart">' + U.spark(g.series, { w: 320, h: 78, color: col, interactive: true, format: fmt, labels: labels }) + '</div>' +
      '<div class="lgraph__foot"><span class="lgraph__base">' + esc(g.baseline) + ' ' + w.icon('arrowR', 11) + ' <b class="strong">' + esc(g.current) + '</b></span>' +
        '<span class="lgraph__tag" style="color:' + col + '"><span class="dot" style="background:' + col + '"></span>' + (g.good ? 'improving' : 'regressing') + '</span></div>' +
    '</div>';
  };
  function renderDetail(root, id) {
    var it = S.getInitiative(id);
    if (!it) { root.innerHTML = '<div class="view__pad"><p class="faint">Initiative not found. <a href="#/initiatives">Back to list</a></p></div>'; return; }
    var phase = DLS[id] || 'Overview';
    var phases = ['Overview', 'Identify', 'Validate', 'Decide', 'Act', 'Measure', 'Files'];

    root.innerHTML =
      '<div class="detail fade-in">' +
        '<div class="dhead">' +
          '<div class="dhead__top">' +
            '<div class="dhead__title">' +
              '<a class="row gap1 faint" href="#/initiatives" style="font-size:var(--t-xs);margin-bottom:2px">' + w.icon('chevLeft', 13) + 'All initiatives</a>' +
              '<div class="dhead__name">' + esc(it.name) + '</div>' +
              specStrip(it) +
            '</div>' +
            '<div class="dhead__stats">' +
              '<div class="dstat dstat--link" data-drill="signals" title="Open these signals in Data"><span class="dstat__l">Signals ' + w.icon('arrowR', 10) + '</span><span class="dstat__v">' + it.signals + '</span></div>' +
              '<div class="dstat"><span class="dstat__l">Confidence</span><span class="dstat__v" style="color:var(--accent)">' + it.conf.toFixed(2) + '</span></div>' +
              '<div class="dstat"><span class="dstat__l">Phase</span><span class="dstat__v" style="font-size:13px;align-self:flex-start;margin-top:3px">' + U.ladder(it.stageIdx, 5, true) + '</span></div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="dbody" data-pane></div>' +
      '</div>';

    renderPane(U.$('[data-pane]', root), it, phase);
    U.$('[data-drill]', root) && U.$('[data-drill]', root).addEventListener('click', function () { w.openDataFor && w.openDataFor({ label: it.name, count: it.signals, type: 'signals' }); });
    var so = U.$('[data-setowner]', root); if (so) so.addEventListener('click', function () {
      U.menu(this, S.state.members.map(function (mem) { return { label: mem.name, sub: mem.role, avatar: mem.name, selected: mem.id === it.owner, onClick: function () { it.owner = mem.id; U.toast('Owner → ' + mem.name.split(' ')[0], { kind: 'accent' }); renderDetail(root, id); } }; }), { search: true, placeholder: 'Set owner…' });
    });
  }
  var DETAIL_PHASES = ['Overview', 'Identify', 'Validate', 'Decide', 'Act', 'Measure', 'Files'];

  function renderPane(box, it, phase) {
    var fn = ({ Overview: paneOverview, Identify: paneIdentify, Validate: paneValidate, Decide: paneDecide, Act: paneAct, Measure: paneMeasure, Files: paneFiles })[phase] || paneOverview;
    box.innerHTML = fn(it);
    box.classList.add('fade-in');
    /* Act board fills the viewport so it owns its own scroll; other panes scroll normally */
    var main = U.$('.main');
    if (main) main.classList.toggle('act-fill', phase === 'Act');
    (PANEWIRE[phase] || function () {})(box, it);
    drillWire(box, it);
  }
  var PANEWIRE = {};

  /* --- Overview --- */
  function stat(label, val, mod) { return '<div class="col gap1"><span class="metric__label">' + label + '</span><span class="metric__value ' + (mod ? 'metric__value--' + mod : '') + '" style="font-size:23px">' + val + '</span></div>'; }
  /* in-system clickable helpers — reuse the dashboard kpi() row + the existing .dstat--link affordance */
  function drillAttr(ctx) { return "data-drillctx='" + JSON.stringify(ctx).replace(/'/g, '&#39;') + "'"; }
  function delta(txt, bad) { var dir = /^\s*[-−↓]/.test(txt) ? 'arrowDn' : 'arrowUp'; return '<span class="delta delta--' + (bad ? 'down' : 'up') + '">' + w.icon(dir, 11) + txt + '</span>'; }
  function kpiLink(l, v, ctx, mod, sub) { return '<div class="kpi' + (ctx ? ' kpi--link' : '') + '"' + (ctx ? ' ' + drillAttr(ctx) : '') + '><span class="kpi__l">' + l + (ctx ? ' ' + w.icon('arrowR', 10) : '') + '</span><span class="kpi__v ' + (mod ? 'kpi__v--' + mod : '') + '">' + v + '</span>' + (sub || '') + '</div>'; }
  function lstat(label, val, ctx, mod) { return '<div class="col gap1 lstat" ' + drillAttr(ctx) + '><span class="metric__label">' + label + ' ' + w.icon('arrowR', 10) + '</span><span class="metric__value ' + (mod ? 'metric__value--' + mod : '') + '" style="font-size:23px">' + val + '</span></div>'; }
  function drillWire(box, it) {
    U.$$('[data-drillctx]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var ctx; try { ctx = JSON.parse(this.getAttribute('data-drillctx')); } catch (_) { return; } w.openDataFor && w.openDataFor(ctx); }); });
    U.$$('[data-scraped]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); scrapedDrawer(it); }); });
    U.$$('[data-href]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); location.hash = this.getAttribute('data-href'); }); });
  }
  function scrapedDrawer(it) {
    var e = it._metrics.external;
    U.drawer({ eyebrow: 'EXTERNAL · WEB SCRAPING', title: e.label + ' · ' + e.value, wide: true, body:
      '<p class="faint" style="font-size:var(--t-xs);margin-bottom:8px;line-height:1.6">Harvested from public web sources by the scraping agents. <b class="strong">' + esc(e.delta) + '</b>. Each mention links out to its source.</p>' +
      e.scraped.map(function (m) { return '<a class="extrow" href="' + m.url + '" target="_blank" rel="noopener">' + U.brandLogo(m.site, 20) + '<div class="extrow__main"><div class="extrow__top"><span class="strong" style="font-size:var(--t-sm)">' + esc(m.handle) + '</span><span class="extrow__when">' + m.when + ' ago</span></div><div class="extrow__txt">' + esc(m.text) + '</div></div><span class="extrow__go">' + w.icon('arrowR', 13) + '</span></a>'; }).join('') +
      '<button class="btn btn--sm" style="margin-top:14px" data-scrapeddata>See all ' + e.value + ' in Data ' + w.icon('arrowR', 12) + '</button>',
      onMount: function (d, close) { var b = U.$('[data-scrapeddata]', d); if (b) b.addEventListener('click', function () { close(); w.openDataFor(e.drill); }); } });
  }
  function paneOverview(it) {
    var cur = it._sol.find(function (s) { return s.current; });
    var anchored = it._hyp.filter(function (h) { return h.anchored; }).length;
    var M = it._metrics, ns = M.northstar, corrN = validateData(it).corr.length;
    return '<div class="fade-in">' +
      /* metric row — reuses the dashboard .kpis component (flat, hairline-divided). One orange hero = north star. */
      '<div class="kpis kpis--hero" style="margin-bottom:22px">' +
        kpiLink('North star · ' + ns.label, ns.value, ns.drill, 'accent', delta(ns.delta, ns.bad)) +
        M.internal.slice(0, 3).map(function (m) { return kpiLink(m.label, m.value, m.drill, '', delta(m.delta, m.bad)); }).join('') +
        '<div class="kpi kpi--link" data-scraped><span class="kpi__l">' + esc(M.external.label) + ' ' + w.icon('arrowR', 10) + '</span><span class="kpi__v">' + M.external.value + '</span>' + delta(M.external.delta, true) + '</div>' +
      '</div>' +
      '<div class="detail-grid"><div class="col" style="gap:0">' +
        '<div class="block-card">' +
        bblock('THE PROBLEM', 'What we\'re solving', '<p class="lead">' + esc(it.problem) + '</p>') +
        bblock('CURRENT DIRECTION', 'Working solution',
          '<div class="hcard hcard--current"><div class="row between"><div class="hcard__t">' + esc(cur.t) + '</div><span class="chip chip--accent chip--mono">CURRENT</span></div>' +
          '<div class="row gap3 faint" style="font-size:var(--t-xs)"><span>Effort ' + cur.effort + '</span><span>·</span><span>targets ' + esc(cur.impact.metric) + '</span><span>·</span><span>' + cur.impact.current + ' → ' + cur.impact.target + '</span></div></div>') +
        bblock('NEXT BEST ACTIONS', 'What to do now',
          ['Clear the blocked tasks in Act', 'Confirm the anchored hypothesis with one more source', 'Assign an owner to the open Decide candidate'].map(function (a, i) {
            return '<div class="row gap3" style="padding:9px 0;border-bottom:1px solid var(--hairline)"><span class="num faint" style="font-size:var(--t-xs)">0' + (i + 1) + '</span><span style="font-size:var(--t-sm);color:var(--text)">' + a + '</span></div>';
          }).join('')) +
        '</div>' +
        '<div class="row gap2" style="margin-top:14px"><button class="btn btn--accent btn--pill" data-goto="Act">Open the Act board ' + w.icon('arrowR', 14) + '</button><button class="btn btn--pill" data-goto="Validate">Review validation</button></div>' +
      '</div>' +
      '<div class="drail">' +
        '<div class="drail-card">' +
        '<div class="drail__card"><span class="eyebrow">THE FLOW SO FAR</span><div class="statgrid">' +
          lstat('Revenue at risk', '$2.3M', { label: it.name, count: it.signals, type: 'signals' }) +
          lstat('Signals', it.signals, { label: it.name + ' signals', count: it.signals, type: 'signals' }) +
          lstat('Hypotheses', it._hyp.length, { label: 'Hypotheses', count: it._hyp.length, type: 'entity' }) +
          lstat('Relationships', corrN, { label: 'Relationships', count: corrN, type: 'metric' }) +
          lstat('Solutions', it._sol.length, { label: 'Solution candidates', count: it._sol.length, type: 'entity' }) +
          lstat('Tasks in Act', actModel(it).tasks.filter(function (t) { return !t.canceled; }).length, { label: 'Act tasks', count: actModel(it).tasks.length, type: 'document' }) + '</div></div>' +
        '<div class="drail__card" style="text-align:center"><span class="eyebrow">CONFIDENCE</span>' + U.gauge(it.conf, { size: 150, stroke: 9, label: 'GROUNDED' }) + '<div class="faint" style="font-size:var(--t-xs);margin-top:4px">' + anchored + ' of ' + it._hyp.length + ' hypotheses anchored</div></div>' +
        '<div class="drail__card"><span class="eyebrow">TEAM</span>' +
          [['Owner', it.owner], ['Assignee', it.assignee]].filter(function (r) { return r[1]; }).map(function (r) { return '<div class="tk__row person-row" data-person="' + r[1] + '" style="padding:6px 4px;margin:0 -4px;cursor:pointer"><span class="tk__k">' + r[0] + '</span><span class="row gap2">' + U.avatar(S.member(r[1]).name, { cls: 'avatar--sm' }) + '<span style="font-size:var(--t-sm)">' + esc(S.member(r[1]).name) + '</span></span></div>'; }).join('') + '</div>' +
        '<div class="drail__card"><span class="eyebrow">RECENT</span>' +
          [['accent', 'Advanced to ' + it.stage, '2h'], ['', 'Hypothesis anchored', '5h'], ['', 'New signal cluster', '1d']].map(function (a) { return '<div class="row gap2 rlink" data-href="#/activity" style="padding:6px 4px;margin:0 -4px"><span class="dot ' + (a[0] ? 'dot--' + a[0] : '') + '" style="margin-top:6px"></span><div style="font-size:var(--t-xs);color:var(--text-2)">' + a[1] + '<div class="mono faint" style="font-size:9px">' + a[2] + ' ago</div></div><span class="rlink__a" style="margin-left:auto;align-self:center">' + w.icon('arrowR', 11) + '</span></div>'; }).join('') + '</div>' +
        '</div>' +
      '</div></div></div>';
  }
  PANEWIRE.Overview = function (box, it) { U.$$('[data-goto]', box).forEach(function (b) { b.addEventListener('click', function () { DLS[it.id] = this.getAttribute('data-goto'); renderDetail(U.$('#view'), it.id); }); }); };

  /* --- Identify --- */
  var IST = { phase: 'pre', kind: 'solution' }; /* Identify: phase = pre|post initiative creation · post nested by kind (solution → Validate · statement stays) */
  function clusterCard(it, c) {
    var i = it._clusters.indexOf(c);
    var sevCol = c.severity === 'High' ? 'danger' : c.severity === 'Medium' ? 'warn' : 'text-3';
    return '<div class="cluster" data-cluster="' + i + '" style="gap:11px">' +
      '<div class="cluster__head" style="align-items:flex-start"><div class="col gap1"><span class="cluster__t">' + (c.related ? '<span class="dot dot--accent"></span>' : '<span class="dot"></span>') + esc(c.title) + '</span>' +
        '<span class="ini-name__m">' + esc(c.signals) + '</span></div>' +
        '<div class="row gap2 none">' + (c.kind === 'statement'
          ? '<span class="chip chip--mono" style="color:var(--text-3)" title="Stays in Identify as context">' + w.icon('eye', 11) + ' STATEMENT</span>'
          : '<span class="chip chip--mono" style="color:var(--text-strong);border-color:var(--frame)" title="Moves to Validate as a linked signal">' + w.icon('arrowR', 11) + ' TO VALIDATE</span>') +
        '<span class="chip chip--mono" style="color:var(--' + sevCol + ');border-color:var(--' + sevCol + ')"><span class="dot dot--' + (sevCol === 'text-3' ? '' : sevCol) + '"></span>' + c.severity.toUpperCase() + '</span></div></div>' +
      '<div class="row between" style="border-top:1px solid var(--hairline);padding-top:10px">' +
        '<div class="row gap5"><div class="col gap1"><span class="metric__label">Records</span><span class="num strong">' + c.count + '</span></div>' +
        '<div class="col gap1"><span class="metric__label">Frequency</span><span class="num strong">' + c.freq + '</span></div>' +
        '<div class="col gap1"><span class="metric__label">Trend</span><span class="num strong" style="color:var(--danger)">' + c.trend + '</span></div>' +
        '<div class="col gap1"><span class="metric__label">First → last</span><span class="num strong" style="font-size:var(--t-xs)">' + c.first + ' → ' + c.last + '</span></div></div>' +
        '<div class="row gap3"><span class="cluster__bars" title="7-day trend">' + c.bars.map(function (b) { return '<i style="height:' + (b + 3) + 'px"></i>'; }).join('') + '</span>' +
        '<button class="btn btn--sm" data-viewall="' + i + '">View records ' + w.icon('arrowR', 12) + '</button></div></div></div>';
  }
  /* A labelled box holding a stacked cluster list (one box, hairline dividers). */
  function clusterBox(it, title, sub, list, seg) {
    return '<div class="block block--box" style="margin-bottom:18px">' +
      '<div class="block__head"><h3>' + title + '</h3><span class="tab__count">' + list.length + '</span>' +
        (seg || '') +
        (sub ? '<span class="grow"></span><span class="faint" style="font-size:var(--t-xs)">' + sub + '</span>' : '') + '</div>' +
      (list.length
        ? '<div class="cluster-list">' + list.map(function (c) { return clusterCard(it, c); }).join('') + '</div>'
        : '<p class="faint" style="font-size:var(--t-xs);margin:0">No clusters in this group yet.</p>') +
      '</div>';
  }
  function paneIdentify(it) {
    var mix = [['Sentry', 42], ['Stripe', 31], ['Support', 18], ['Datadog', 9]];
    var sols = it._clusters.filter(function (c) { return c.kind !== 'statement'; });
    var stmts = it._clusters.filter(function (c) { return c.kind === 'statement'; });
    var isPre = IST.phase !== 'post';
    /* Top toggle: signals from before the initiative existed vs. those captured after it was created. */
    var phaseSeg = '<div class="block__head"><h3>Signal clusters</h3><span class="tab__count">' + it._clusters.length + '</span><span class="grow"></span><span class="seg">' +
      '<button class="seg__item ' + (isPre ? 'seg__item--active' : '') + '" data-iphase="pre">Pre-initiative creation</button>' +
      '<button class="seg__item ' + (!isPre ? 'seg__item--active' : '') + '" data-iphase="post">Post-initiative creation</button></span></div>';

    var body;
    if (isPre) {
      /* Pre-initiative: the raw clusters Atmos formed before this initiative existed — one flat bar list. */
      body = phaseSeg +
        '<p class="faint" style="font-size:var(--t-xs);margin:-6px 0 14px;line-height:1.5">Signals Atmos clustered <b class="strong">before this initiative was created</b> — the evidence that surfaced the problem.</p>' +
        '<div class="cluster-list">' + it._clusters.map(function (c) { return clusterCard(it, c); }).join('') + '</div>';
    } else {
      /* Post-initiative: nested solution|statement toggle, each split into Related / Other signal-cluster boxes. */
      var isSol = IST.kind !== 'statement';
      var active = isSol ? sols : stmts;
      var related = active.filter(function (c) { return c.related; });
      var other = active.filter(function (c) { return !c.related; });
      var kindSeg = '<span class="seg">' +
        '<button class="seg__item ' + (isSol ? 'seg__item--active' : '') + '" data-ikind="solution">Solutions &amp; tasks</button>' +
        '<button class="seg__item ' + (!isSol ? 'seg__item--active' : '') + '" data-ikind="statement">Statements</button></span>';
      body = phaseSeg +
        '<p class="faint" style="font-size:var(--t-xs);margin:-6px 0 14px;line-height:1.5">' + (isSol
          ? 'Actionable clusters captured after creation. These <b class="strong">move to Validate</b> as signals you score against hypotheses.'
          : 'Qualitative claims and sentiment captured after creation. These <b class="strong">stay in Identify</b> as context — they don’t become scored signals.') + '</p>' +
        clusterBox(it, 'Related signal clusters', 'tie back to this initiative', related, kindSeg) +
        clusterBox(it, 'Non-related signal clusters', 'newly surfaced, not yet linked', other, kindSeg);
    }
    return '<div class="detail-grid"><div class="col" style="gap:0">' +
      '<div class="ai-statement"><div class="row gap2" style="margin-bottom:8px"><span class="eyebrow">AI PROBLEM STATEMENT</span><span class="thinking"><i></i><i></i><i></i></span></div>' +
      '<p class="lead" style="color:var(--text)">' + esc(it.problem) + '</p>' +
      '<div class="row gap2" style="margin-top:10px"><span class="chip chip--mono">SYNTHESIZED FROM ' + it.signals + ' SIGNALS</span><span class="chip chip--mono">4 SOURCES</span></div></div>' +
      body + '</div>' +
      '<div class="drail"><div class="drail-card">' +
        '<div class="drail__card"><span class="eyebrow">SIGNAL SUMMARY</span><div class="statgrid">' + lstat('Captured', it.signals, { label: it.name, count: it.signals, type: 'signals' }) + lstat('Clusters', it._clusters.length, { label: 'Signal clusters', count: it._clusters.length, type: 'signal' }) + lstat('→ Validate', sols.length, { label: 'Solution/task clusters', count: sols.length, type: 'signal' }) + lstat('Statements', stmts.length, { label: 'Statement clusters', count: stmts.length, type: 'signal' }) + '</div></div>' +
        '<div class="drail__card"><span class="eyebrow">SOURCE MIX</span>' + mix.map(function (m, i) { return '<div class="rlink" ' + drillAttr({ label: m[0] + ' signals', count: Math.round(it.signals * m[1] / 100), type: 'signal' }) + ' style="padding:6px 4px;margin:0 -4px"><div class="row between" style="font-size:var(--t-xs);color:var(--text-2);margin-bottom:3px"><span class="row gap2">' + U.brandLogo(m[0], 14) + m[0] + '</span><span class="row gap1"><span class="mono">' + m[1] + '%</span><span class="rlink__a">' + w.icon('arrowR', 10) + '</span></span></div><div class="bar"><div class="bar__fill" style="width:' + m[1] + '%;background:' + (i === 0 ? 'var(--accent)' : 'var(--fill-2)') + '"></div></div></div>'; }).join('') + '</div>' +
        '<div class="drail__card"><div class="row gap2"><span class="thinking"><i></i><i></i><i></i></span><span class="faint" style="font-size:var(--t-xs)">Atmos clusters every new signal into a <b class="strong">solution/task</b> or a <b class="strong">statement</b>. Only solution/task clusters flow to Validate as signals.</span></div></div>' +
      '</div></div></div>';
  }
  PANEWIRE.Identify = function (box, it) {
    U.$$('[data-viewall]', box).forEach(function (b) { b.addEventListener('click', function () { recordsDrawer(it, it._clusters[+this.getAttribute('data-viewall')]); }); });
    U.$$('[data-iphase]', box).forEach(function (b) { b.addEventListener('click', function () { IST.phase = this.getAttribute('data-iphase'); renderPane(U.$('[data-pane]'), it, 'Identify'); }); });
    U.$$('[data-ikind]', box).forEach(function (b) { b.addEventListener('click', function () { IST.kind = this.getAttribute('data-ikind'); renderPane(U.$('[data-pane]'), it, 'Identify'); }); });
  };
  function recordsDrawer(it, cluster) {
    var recs = []; for (var i = 0; i < 8; i++) recs.push({ id: 'SIG-' + (4120 + i), src: ['Sentry', 'Stripe', 'Support', 'Datadog'][i % 4], t: cluster.title + ' — instance ' + (i + 1), when: (i + 1) + 'h' });
    U.drawer({
      eyebrow: 'CLUSTER · ' + cluster.count + ' RECORDS', title: cluster.title, wide: true,
      body: '<table class="tbl"><thead><tr><th>ID</th><th>Source</th><th>Detail</th><th>When</th></tr></thead><tbody>' +
        recs.map(function (r) { return '<tr><td class="mono faint" style="font-size:var(--t-xs)">' + r.id + '</td><td><span class="status"><span class="dot dot--info"></span>' + r.src + '</span></td><td style="font-size:var(--t-sm)">' + esc(r.t) + '</td><td class="mono faint" style="font-size:var(--t-xs)">' + r.when + ' ago</td></tr>'; }).join('') +
        '</tbody></table><div class="row between" style="margin-top:14px"><span class="faint" style="font-size:var(--t-xs)">Showing 8 of ' + cluster.count + '</span><div class="row gap2"><button class="btn btn--sm">Prev</button><button class="btn btn--sm">Next</button></div></div>'
    });
  }

  /* --- Validate (redesigned: hypothesis list → per-hypothesis page) --- */
  var VST = { open: null, openCorr: {}, evOpen: {}, evTab: {} }; /* null = list · {hyp:i} · {graph:1} · openCorr = expanded links · evOpen = evidence box per hyp · evTab = supporting|counter per phase */
  function validateData(it) {
    if (it._val) return it._val;
    it._val = {
      corr: [
        { a: 'Coupon validator cold-start', b: 'Burst load window', r: 8.2, src: 'Datadog · Sentry', records: 184, when: '2h', phase: 'post',
          why: 'Every p99 spike lands inside a scale-from-zero burst — the first request to a cold validator instance eats the cold-start, then latency settles. The two move together across 184 records with no lag.',
          mech: 'strengthens', mechHyp: 'Coupon validator cold-start under burst', attached: [
          { type: 'meeting', mid: 'mt1', label: 'Checkout incident review', when: '3h' },
          { type: 'transcript', label: 'Eng standup — “validators cold-start under burst”', by: 'ng', when: '2d' },
          { type: 'message', label: '#checkout-incident: p99 spikes at scale-from-zero', by: 'sl', when: '1d' },
          { type: 'statement', label: 'Datadog: 812ms p99 during the 14:02 burst', by: 'system', when: '2h' },
          { type: 'file', label: 'Coupon load test results.csv', by: 'sl', when: '5h' } ] },
        { a: 'Tax API jitter', b: 'p99 latency spike', r: 6.4, src: 'Datadog APM', records: 96, when: '4h', phase: 'pre',
          why: 'Tax-API p99 and checkout p99 rise in the same windows, concentrated on mobile. The relationship is real but partial — some spikes have no matching tax jitter, so it explains part of the latency, not all of it.',
          mech: 'supports a rival', mechHyp: 'Tax API jitter on mobile', attached: [
          { type: 'meeting', mid: 'mt3', label: 'Stripe dunning deep-dive', when: '1d' },
          { type: 'transcript', label: 'Dunning deep-dive — tax API jitter noted', by: 'jm', when: '1d' },
          { type: 'statement', label: 'Datadog APM: tax p99 1.2s during spikes', by: 'system', when: '4h' },
          { type: 'message', label: '#eng: tax service flaky on mobile', by: 'ng', when: '3h' } ] },
        { a: 'Apple Pay sheet dismissed', b: 'Session resume', r: 4.1, src: 'Mobile RUM', records: 62, when: '40m', phase: 'post',
          why: 'Dismiss rate ticks up around session-resume, but the timing overlap is loose and the volume is low. Directional only — likely a separate minor issue rather than a driver of the checkout failures.',
          mech: 'side-finding', mechHyp: null, attached: [
          { type: 'message', label: 'Session replay: token dropped on resume', by: 'pk', when: '6h' },
          { type: 'statement', label: 'Mobile RUM: Apple Pay dismiss rate +12%', by: 'system', when: '40m' } ] },
        { a: 'CDN region', b: 'Failure timing', r: 1.2, src: 'Edge logs', records: 14, when: '1d', phase: 'pre',
          why: 'Failures are spread evenly across regions — no edge node or geography over-indexes during the incident windows. This rules out a CDN/regional cause rather than supporting one.',
          mech: 'weakens', mechHyp: 'Regional / CDN routing fault', attached: [
          { type: 'statement', label: 'Edge logs: no regional link with failures', by: 'system', when: '1d' } ] },
        { a: 'Fraud rules', b: 'Decline codes', r: 0.8, src: 'Stripe', records: 9, when: '1d', phase: 'pre',
          why: 'Decline-code mix is flat across the whole window — fraud-rule rejections don’t spike when checkout fails. The two are effectively independent, so this counters a fraud-engine hypothesis.',
          mech: 'weakens', mechHyp: 'Fraud-rule false declines', attached: [
          { type: 'statement', label: 'Stripe: declines flat across the window', by: 'system', when: '1d' } ] }
      ],
      /* many-to-many: a signal index can appear under several hypotheses (shared) */
      link: { 0: { for: [0, 1], against: [3] }, 1: { for: [1, 2], against: [4] }, 2: { for: [2], against: [] } }
    };
    return it._val;
  }
  function corrShared(it, ci) { var L = validateData(it).link, n = 0; Object.keys(L).forEach(function (k) { if (L[k].for.indexOf(ci) > -1) n++; }); return n; }
  function paneValidate(it) {
    if (VST.open && VST.open.graph) return validateGraphPage(it);
    if (VST.open && VST.open.hyp === 'unrelated') return unrelatedPage(it);
    if (VST.open && VST.open.hyp != null) return hypothesisPage(it, VST.open.hyp);
    return hypothesisList(it);
  }
  function hypothesisList(it) {
    var anchored = it._hyp.filter(function (h) { return h.anchored; }).length;
    return '<div class="block__head"><h3 style="font-size:var(--t-subtitle)">Hypotheses</h3><span class="tab__count">' + it._hyp.length + '</span>' +
      '<span class="grow"></span><span class="faint" style="font-size:var(--t-xs);margin-right:8px">' + anchored + ' anchored</span>' +
      '<button class="btn btn--sm" data-vgraph>' + w.icon('share', 13) + 'Signal graph</button>' +
      '<button class="btn btn--sm" data-addhyp>' + w.icon('plus', 13) + 'Add</button></div>' +
      '<p class="faint" style="font-size:var(--t-xs);margin:-4px 0 14px">Each hypothesis is a possible cause. Open one to see the signals that support or contradict it.</p>' +
      '<div class="hyplist">' + it._hyp.map(function (h, i) {
        var L = validateData(it).link[i] || { for: [], against: [] };
        return '<div class="hyprow" data-hyp="' + i + '">' +
          '<span class="hyprow__rank">' + (h.anchored ? w.icon('star', 15) : ('H' + (i + 1))) + '</span>' +
          '<div class="hyprow__main"><div class="hyprow__t">' + esc(h.t) + '</div>' +
            '<div class="hyprow__m"><span class="ent-code">' + hypCode(i) + '</span>' + (h.anchored ? '<span class="chip chip--accent chip--mono">ANCHORED</span>' : '') + '<span>' + L.for.length + ' supporting</span><span>·</span><span>' + L.against.length + ' against</span></div></div>' +
          '<div class="hyprow__bar"><span class="metric__label" style="display:block;margin-bottom:3px">confidence</span><div class="bar"><div class="bar__fill" style="width:' + (h.conf * 100) + '%"></div></div></div>' +
          '<div class="hyprow__score"><span class="ini-conf__n ' + confCls(h.conf) + '" style="font-size:20px">' + h.conf.toFixed(2) + '</span><span class="metric__label">R ' + (h.conf * 10).toFixed(1) + '</span></div>' +
          '<span class="hyprow__chev">' + w.icon('chevRight', 16) + '</span></div>';
      }).join('') +
      '<div class="hyprow" data-hyp="unrelated" style="background:var(--bg-elev)"><span class="hyprow__rank">' + w.icon('inbox', 15) + '</span>' +
        '<div class="hyprow__main"><div class="hyprow__t" style="color:var(--text-2)">Unrelated post-initiative proposed solution</div><div class="hyprow__m"><span>' + unrelatedSignals(it).length + ' signals</span><span>·</span><span>don’t map to any hypothesis yet</span></div></div>' +
        '<div class="hyprow__bar"></div><div class="hyprow__score"><span class="num strong" style="font-size:20px;color:var(--text-3)">' + unrelatedSignals(it).length + '</span><span class="metric__label">unsorted</span></div>' +
        '<span class="hyprow__chev">' + w.icon('chevRight', 16) + '</span></div>' +
      '</div>';
  }
  function unrelatedSignals(it) {
    if (it._unrel) return it._unrel;
    it._unrel = [
      { source: 'chat', label: 'Wishlist save fails intermittently', when: '2h' },
      { source: 'page', label: 'Search latency complaint (EU)', when: '5h' },
      { source: 'transcript', label: 'PM asked about gift-card flow', when: '1d' }
    ];
    return it._unrel;
  }
  function unrelatedPage(it) {
    return '<div class="fade-in"><button class="btn btn--sm btn--ghost" data-vback style="margin-bottom:14px;padding-left:6px">' + w.icon('chevLeft', 14) + 'All hypotheses</button>' +
      '<div class="block__head"><h3 style="font-size:var(--t-subtitle)">Unrelated post-initiative proposed solution</h3><span class="tab__count">' + unrelatedSignals(it).length + '</span><span class="grow"></span><span class="chip chip--mono"><span class="dot"></span>UNSORTED</span></div>' +
      '<p class="faint" style="font-size:var(--t-xs);margin:-4px 0 14px">Captured signals the agent could not map to a hypothesis. Create a task from one, or dismiss it as noise.</p>' +
      '<table class="tbl"><thead><tr><th>Signal</th><th>Source</th><th>When</th><th></th></tr></thead><tbody>' +
      unrelatedSignals(it).map(function (s, i) { return '<tr><td><span class="strong" style="font-size:var(--t-sm)">' + esc(s.label) + '</span></td><td><span class="status" style="font-size:var(--t-xs)">' + (SRC_ICON[s.source] || '📄') + ' ' + s.source + '</span></td><td class="mono faint" style="font-size:var(--t-xs)">' + s.when + ' ago</td>' +
        '<td class="td-right"><button class="btn btn--sm" data-task="' + i + '">' + w.icon('arrowR', 13) + 'Move to Decide</button> <button class="btn btn--sm btn--ghost" data-dismiss="' + i + '">Dismiss</button></td></tr>'; }).join('') + '</tbody></table></div>';
  }
  var BAND = { high: ['var(--success)', 'Likely'], mid: ['var(--warn)', 'Possible'], low: ['var(--text-3)', 'Unlikely'] };
  var WORTH = { green: ['worth it', 'var(--success)'], yellow: ['maybe', 'var(--warn)'], grey: ['neutral', 'var(--text-3)'], red: ['not worth it', 'var(--danger)'] };
  var REL = { aligns: ['aligns', 'var(--success)'], contradicts: ['contradicts', 'var(--danger)'], neither: ['related', 'var(--text-3)'] };
  var SRC_ICON = { chat: '💬', transcript: '🎙️', meeting: '🎙️', file: '📄', page: '📃' };
  function hypothesisPage(it, i) {
    var h = it._hyp[i], L = validateData(it).link[i] || { for: [], against: [] };
    var band = BAND[h.band] || BAND.mid;
    var aligned = it._sol.filter(function (s) { return s.hyp === i; });
    return '<div class="fade-in">' +
      '<button class="btn btn--sm btn--ghost" data-vback style="margin-bottom:14px;padding-left:6px">' + w.icon('chevLeft', 14) + 'All hypotheses</button>' +
      '<div class="detail-grid">' +
        '<div class="col" style="gap:0">' +
          '<div class="detail-hero">' +
            '<div class="row gap2" style="margin-bottom:11px"><span class="chip chip--mono ent-chip">' + hypCode(i) + '</span>' +
              '<span class="chip chip--mono" style="color:' + band[0] + ';border-color:' + band[0] + '"><span class="dot" style="background:' + band[0] + '"></span>' + esc(h.status.toUpperCase()) + '</span>' +
              (h.anchored ? '<span class="chip chip--accent chip--mono">ANCHORED</span>' : '') +
              '<span class="chip chip--mono">FROM ' + esc(h.origin.toUpperCase()) + '</span></div>' +
            '<h2 style="font-size:23px;line-height:1.3">' + esc(h.t) + '</h2></div>' +
          '<div class="block-card">' +
          bblock('PROPOSED MECHANISM', '', '<div class="chain">' + h.chain.map(function (c, ci) { return (ci ? '<span class="chain__arrow">' + w.icon('arrowR', 13) + '</span>' : '') + '<span class="chain__node">' + esc(c) + '</span>'; }).join('') + '</div>' +
            '<p class="hyp-mech-why">' + esc(h.rationale) + '</p>') +
          evidenceBox(it, i, L) +
          bblock('PROPOSE NEW SOLUTION POST INITIATIVE', '',
            (aligned.length ? '<div class="col gap2">' + aligned.map(function (s) { var si = it._sol.indexOf(s); return '<div class="hcard" style="cursor:pointer" data-openssol="' + si + '"><div class="row between"><div class="hcard__t" style="font-size:var(--t-sm)">' + esc(s.t) + '</div><span class="status none" style="font-size:var(--t-xs)"><span class="dot dot--success"></span>aligns</span></div><div class="ini-name__m">Effort ' + s.effort + ' · ' + s.signals + ' signals · verdict ' + s.verdict + '</div>' +
              '<div class="sol-why"><div class="sol-why__row"><span class="metric__label">SOURCE</span><span class="sol-why__tx">' + esc(s.srcLabel || ('Originated from ' + s.origin)) + '</span></div>' +
              '<div class="sol-why__row"><span class="metric__label">WHY IT ALIGNS</span><span class="sol-why__tx">' + esc(s.aligns || ('Maps to ' + esc(h.t) + '.')) + '</span></div></div></div>'; }).join('') + '</div>' : '<p class="faint" style="font-size:var(--t-xs)">No solution maps to this hypothesis yet.</p>')) +
          '</div>' +
        '</div>' +
        '<div class="drail">' +
          '<div class="drail-card">' +
          '<div class="drail__card" style="text-align:center"><span class="eyebrow">CONFIDENCE</span>' + U.gauge(h.conf, { size: 150, stroke: 9, label: 'R / 10', display: (h.conf * 10).toFixed(1) }) +
            '<div class="faint" style="font-size:var(--t-xs);margin-top:2px">base ' + Math.round(h.conf * 100 - 8) + ' + boost 8 · threshold 60</div></div>' +
          '<div class="drail__card"><span class="eyebrow">CONFIDENCE FACTORS</span>' + h.factors.map(function (f) { var hot = f[0] === 'Counter-evidence'; return '<div class="rlink" ' + drillAttr({ label: f[0], count: f[1], type: 'metric' }) + ' style="margin:9px -4px 0;padding:5px 4px"><div class="row between" style="font-size:var(--t-xs);color:var(--text-2);margin-bottom:3px"><span>' + f[0] + '</span><span class="row gap1"><span class="mono">' + f[1] + '/10</span><span class="rlink__a">' + w.icon('arrowR', 10) + '</span></span></div><div class="bar"><div class="bar__fill" style="width:' + (f[1] * 10) + '%;background:' + (hot ? 'var(--warn)' : f[1] >= 7 ? 'var(--accent)' : 'var(--fill-2)') + '"></div></div></div>'; }).join('') + '</div>' +
          '<div class="drail__card"><span class="eyebrow">EVIDENCE</span><div class="statgrid">' + lstat('Supporting', h.evidence, { label: 'Supporting evidence', count: h.evidence, type: 'signal' }) + lstat('Against', h.counter, { label: 'Counter-evidence', count: h.counter, type: 'signal' }) + lstat('Signals', h.signals, { label: 'Hypothesis signals', count: h.signals, type: 'signal' }) + lstat('Sources', 4, { label: 'Sources', count: 4, type: 'document' }) + '</div></div>' +
          '</div>' +
          '<button class="btn btn--pill btn--lg ' + (h.anchored ? 'btn--accent' : 'btn--primary') + '" data-anchorpage="' + i + '" style="width:100%;justify-content:center">' + (h.anchored ? w.icon('check', 14) + 'Anchored' : 'Anchor this hypothesis') + '</button>' +
        '</div>' +
      '</div></div>';
  }
  /* attached evidence — the source items that compose a post-initiative signal (clusters that moved from Identify) */
  var ATT_TAG = { meeting: 'MEETING', transcript: 'TRANSCRIPT', message: 'MESSAGE', statement: 'STATEMENT', file: 'FILE' };
  function findMtg(mid) { return (S.state.meetings || []).find(function (x) { return x.id === mid; }); }
  function attMeta(a) {
    if (a.type === 'meeting') { var mt = findMtg(a.mid); return mt ? mt.who.length + ' attendees · ' + mt.dur : a.when; }
    return a.by === 'system' ? 'Atmos · ' + a.when : esc(S.member(a.by).name) + ' · ' + a.when;
  }
  function attLead(a) {
    if (a.type === 'meeting') { var mt = findMtg(a.mid); return '<span class="att-mtg-av">' + (mt ? mt.who.slice(0, 2).map(function (id) { return U.avatar(S.member(id).name, { cls: 'avatar--sm' }); }).join('') : '🎙️') + '</span>'; }
    if (a.type === 'file') { var ext = (a.label.split('.').pop() || 'txt').toLowerCase(); return U.fileBadge(ext, 22); }
    if (a.by && a.by !== 'system') return U.avatar(S.member(a.by).name, { cls: 'avatar--sm' });
    var b = /datadog/i.test(a.label) ? 'datadog' : /stripe/i.test(a.label) ? 'stripe' : /apple|rum/i.test(a.label) ? 'apple' : /edge|cdn/i.test(a.label) ? 'cloudflare' : 'datadog';
    return U.brandLogo(b, 22);
  }
  function attRow(a, ci, ai) {
    return '<div class="att-row" data-att="' + ci + '_' + ai + '">' +
      '<span class="att-row__lead">' + attLead(a) + '</span>' +
      '<span class="att-row__t">' + esc(a.label) + '</span>' +
      '<span class="att-row__tag">' + ATT_TAG[a.type] + '</span>' +
      '<span class="att-row__by">' + attMeta(a) + '</span>' +
      '<span class="att-row__go">' + w.icon('chevRight', 13) + '</span></div>';
  }
  function attBody(a, c) {
    var who = a.by !== 'system' ? S.member(a.by) : null;
    if (a.type === 'message') {
      return '<div class="att-detail"><div class="att-bubble">' +
        '<div class="att-bubble__head">' + U.avatar(who.name, { cls: 'avatar--sm' }) + '<span class="strong">' + esc(who.name) + '</span><span class="att-bubble__ch">#checkout-incident</span><span class="att-bubble__time">' + a.when + ' ago</span></div>' +
        '<div class="att-bubble__txt">' + esc(a.label) + '. Repro is consistent when traffic scales from zero — the first request eats the cold-start. Trace attached in thread.</div></div>' +
        '<button class="btn btn--sm btn--ghost" data-livechat>' + w.icon('users', 13) + 'Open in Live chat</button></div>';
    }
    if (a.type === 'transcript') {
      var sp = who ? who.name : 'Speaker';
      var turns = [[sp, a.label + '.'], ['Alberto Ruiz', 'So it only shows up under burst — not steady load?'], [sp, 'Right. Steady state is fine. It’s the scale-from-zero window that hurts.']];
      return '<div class="att-detail"><div class="att-script">' + turns.map(function (t) { return '<div class="att-turn"><span class="att-turn__sp">' + esc(t[0]) + '</span><span class="att-turn__tx">' + esc(t[1]) + '</span></div>'; }).join('') + '</div>' +
        '<button class="btn btn--sm btn--ghost" data-openfile="' + esc(a.label) + '.txt">' + w.icon('file', 13) + 'Open full transcript</button></div>';
    }
    var src = /datadog/i.test(a.label) ? 'Datadog' : /stripe/i.test(a.label) ? 'Stripe' : /rum|apple/i.test(a.label) ? 'Mobile RUM' : /edge|cdn/i.test(a.label) ? 'Edge logs' : c.src;
    return '<div class="att-detail"><div class="att-state">' +
      '<div class="att-state__row"><span class="att-state__k">Statement</span><span class="strong">' + esc(a.label) + '</span></div>' +
      '<div class="att-state__row"><span class="att-state__k">Source</span><span class="row gap2">' + U.brandLogo(src.split(' ')[0].toLowerCase()) + '<span>' + esc(src) + '</span></span></div>' +
      '<div class="att-state__row"><span class="att-state__k">Observed</span><span class="num">' + a.when + ' ago · across ' + c.records + ' records</span></div></div>' +
      '<button class="btn btn--sm btn--ghost" data-opendata>' + w.icon('grid', 13) + 'See in Data</button></div>';
  }
  function meetingDrawer(mid) {
    var mt = findMtg(mid); if (!mt) return;
    var capDrill = function (label) { return "data-capdrill='" + JSON.stringify({ label: label, count: mt.signals || 1, type: 'signal' }).replace(/'/g, '&#39;') + "'"; };
    U.drawer({ eyebrow: 'MEETING · ' + mt.when + ' · ' + mt.dur, title: mt.title, wide: true, body:
      '<div class="mtg"><div class="mtg__att">' + mt.who.map(function (id) { var m = S.member(id); return '<span class="mtg__person">' + U.avatar(m.name, { cls: 'avatar--sm' }) + '<span>' + esc(m.name) + '</span></span>'; }).join('') +
        '<span class="grow"></span>' + (mt.signals ? '<span class="chip chip--mono"><span class="dot dot--accent"></span>' + mt.signals + ' SIGNALS CAPTURED</span>' : '') + '</div>' +
        ((mt.captured && mt.captured.length) ? '<div class="mtg__sec"><span class="eyebrow">CAPTURED FROM THIS MEETING · ' + mt.captured.length + '</span><div class="col gap2" style="margin-top:9px">' +
          mt.captured.map(function (cp) { return '<button class="mtg__cap" ' + capDrill(cp.label) + '>' + w.icon('node', 13) + '<span class="mtg__cap-t">' + esc(cp.label) + '</span><span class="mtg__cap-by">' + esc(S.member(cp.by).name) + '</span>' + w.icon('arrowR', 12) + '</button>'; }).join('') + '</div></div>' : '') +
        '<div class="mtg__sec"><span class="eyebrow">TRANSCRIPT</span><div class="mtg__script">' +
          (mt.transcript || []).map(function (t) { var m = S.member(t.who); return '<div class="mtg__turn">' + U.avatar(m.name, { cls: 'avatar--sm' }) + '<div class="mtg__turn-b"><div class="mtg__turn-sp">' + esc(m.name) + '</div><div class="mtg__turn-tx">' + esc(t.t) + '</div></div></div>'; }).join('') + '</div></div>' +
        '<button class="btn btn--sm" style="margin-top:4px" data-mtfile>' + w.icon('file', 13) + 'Open full transcript</button></div>',
      onMount: function (d, close) {
        U.$$('[data-capdrill]', d).forEach(function (b) { b.addEventListener('click', function () { var ctx; try { ctx = JSON.parse(this.getAttribute('data-capdrill')); } catch (_) { return; } close(); w.openDataFor && w.openDataFor(ctx); }); });
        var f = U.$('[data-mtfile]', d); if (f) f.addEventListener('click', function () { U.fileViewer({ name: mt.title + ' — transcript.txt', ext: 'txt' }); });
      } });
  }
  function corrAttOpen(it, ci, ai) {
    var c = validateData(it).corr[ci], a = (c.attached || [])[ai]; if (!a) return;
    if (a.type === 'meeting') { meetingDrawer(a.mid); return; }
    if (a.type === 'file') { U.fileViewer({ name: a.label, ext: (a.label.split('.').pop() || 'csv').toLowerCase(), by: a.by !== 'system' ? S.member(a.by).name : 'Atmos' }); return; }
    U.drawer({ eyebrow: (ATT_TAG[a.type] || 'EVIDENCE') + ' · ' + c.a + ' ↔ ' + c.b, title: a.label, body: attBody(a, c), onMount: function (d, close) {
      var f = U.$('[data-openfile]', d); if (f) f.addEventListener('click', function () { U.fileViewer({ name: f.getAttribute('data-openfile'), ext: 'txt' }); });
      var od = U.$('[data-opendata]', d); if (od) od.addEventListener('click', function () { close(); w.openDataFor && w.openDataFor({ label: c.a, count: c.records, type: 'records' }); });
      var lc = U.$('[data-livechat]', d); if (lc) lc.addEventListener('click', function () { close(); location.hash = '#/livechat'; });
    } });
  }
  /* Evidence box: one expandable card · two phase sections (pre/post initiative) · each with a supporting|counter toggle */
  function evPhaseIdx(it, indices, phase) {
    var corr = validateData(it).corr;
    return indices.filter(function (ci) { return (corr[ci].phase || 'post') === phase; });
  }
  function evSection(it, i, L, phase, label, sub) {
    var forIdx = evPhaseIdx(it, L.for, phase), agIdx = evPhaseIdx(it, L.against, phase);
    if (!forIdx.length && !agIdx.length)
      return '<div class="ev-sec"><div class="ev-sec__head"><span class="eyebrow">' + label + '</span><span class="ev-sec__sub">' + sub + '</span></div>' +
        '<p class="ev-note" style="margin-top:9px">No ' + (phase === 'pre' ? 'pre-initiative' : 'post-initiative') + ' signals map to this hypothesis yet.</p></div>';
    var tab = VST.evTab[i + '_' + phase] || 'for';
    if (tab === 'against' && !agIdx.length) tab = 'for';
    if (tab === 'for' && !forIdx.length) tab = 'against';
    var active = tab === 'against' ? agIdx : forIdx;
    return '<div class="ev-sec">' +
      '<div class="ev-sec__head"><span class="eyebrow">' + label + '</span><span class="ev-sec__sub">' + sub + '</span><span class="grow"></span>' +
        '<span class="seg seg--box ev-seg">' +
          '<button class="seg__item ' + (tab === 'for' ? 'seg__item--active' : '') + '" data-evtab="' + i + '_' + phase + '_for">Supporting evidence<span class="ev-seg__n">' + forIdx.length + '</span></button>' +
          '<button class="seg__item ' + (tab === 'against' ? 'seg__item--active' : '') + '" data-evtab="' + i + '_' + phase + '_against">Counter-evidence<span class="ev-seg__n">' + agIdx.length + '</span></button>' +
        '</span></div>' +
      corrTable(it, active, i, tab === 'against' ? 'against' : 'for') + '</div>';
  }
  function evidenceBox(it, i, L) {
    var total = L.for.length + L.against.length, open = VST.evOpen[i] !== false;
    return '<div class="block block--box ev-block">' +
      '<div class="block__head ev-block__head" data-evtoggle="' + i + '">' +
        '<div class="col gap1"><span class="eyebrow">EVIDENCE</span></div>' +
        '<span class="grow"></span><span class="chip chip--mono">' + total + ' LINKED</span>' +
        '<span class="ev-block__chev ' + (open ? 'open' : '') + '">' + w.icon('chevDown', 16) + '</span></div>' +
      '<div class="ev-block__body"' + (open ? '' : ' hidden') + '>' +
        evSection(it, i, L, 'pre', 'Pre-initiative evidence', 'captured before the initiative existed') +
        evSection(it, i, L, 'post', 'Post-initiative evidence', 'captured after the initiative was created') +
        '<p class="ev-note">A signal can back more than one hypothesis — those are tagged <b class="strong">SHARED</b> and repeated under each. Unlinking recomputes confidence.</p>' +
      '</div></div>';
  }
  function corrTable(it, indices, hypIdx, kind) {
    var corr = validateData(it).corr;
    if (!indices.length) return '<p class="faint" style="font-size:var(--t-xs)">None linked yet.</p>';
    return '<div class="col gap2">' + indices.map(function (ci) {
      var c = corr[ci], shared = corrShared(it, ci);
      var col = kind === 'against' ? 'var(--danger)' : (c.r >= 5 ? 'var(--accent)' : c.r >= 2 ? 'var(--warn)' : 'var(--text-3)');
      var rej = c.rejected, att = c.attached || [], open = VST.openCorr[hypIdx + '_' + ci];
      var counter = kind === 'against';
      var band = c.r >= 8 ? { k: 'strong', c: 'var(--accent)', t: 'Strong relationship · safe to anchor' } : c.r >= 5 ? { k: 'moderate', c: 'var(--warn)', t: 'Moderate relationship · corroborate before anchoring' } : { k: 'weak', c: 'var(--text-3)', t: 'Weak signal · directional only' };
      if (counter || rej) band = { k: 'counter', c: 'var(--danger)', t: 'Counter-evidence · lowers confidence for this hypothesis' };
      var relLbl = (counter || rej) ? 'Why it counts against' : 'How they relate';
      return '<div class="corr-item open ' + (rej ? 'corr-item--rej ' : '') + '">' +
        '<div class="corr-item__att">' +
          att.map(function (a, ai) { return attRow(a, ci, ai); }).join('') + '</div>' +
        '</div>';
    }).join('') + '</div>';
  }
  function validateGraphPage(it) {
    var legend = [['Entities', 'var(--accent)'], ['Live signals', 'var(--info)'], ['KG nodes', 'var(--success)']].map(function (l) { return '<span class="status" style="font-size:var(--t-xs)"><span class="dot" style="background:' + l[1] + '"></span>' + l[0] + '</span>'; }).join('');
    return '<div class="fade-in"><button class="btn btn--sm btn--ghost" data-vback style="margin-bottom:14px;padding-left:6px">' + w.icon('chevLeft', 14) + 'All hypotheses</button>' +
      '<div class="block__head"><div class="col gap1"><span class="eyebrow">KNOWLEDGE GRAPH</span><h3>How this problem is grounded</h3></div><span class="grow"></span><div class="row gap4" style="flex-wrap:wrap">' + legend + '</div></div>' +
      signalGraph(it) + '</div>';
  }
  PANEWIRE.Validate = function (box, it) {
    function repane() { renderPane(U.$('[data-pane]'), it, 'Validate'); }
    U.$$('[data-hyp]', box).forEach(function (r) { r.addEventListener('click', function () { var v = this.getAttribute('data-hyp'); VST.open = { hyp: v === 'unrelated' ? 'unrelated' : +v }; repane(); }); });
    U.$$('[data-task]', box).forEach(function (b) { b.addEventListener('click', function () { var idx = +this.getAttribute('data-task'); var sig = it._unrel[idx]; it._unrel.splice(idx, 1); incoming(it).push({ id: 'UR' + idx + '_' + sig.source, source: sig.source, label: sig.label, relation: 'unrelated', worth: 'green', why: 'Promoted from an unrelated signal. It maps to no existing hypothesis, so it enters Decide as a brand-new solution candidate to triage.' }); U.toast('Task created from “' + sig.label.slice(0, 28) + '…” · sent to Decide', { kind: 'accent' }); repane(); }); });
    U.$$('[data-dismiss]', box).forEach(function (b) { b.addEventListener('click', function () { it._unrel.splice(+this.getAttribute('data-dismiss'), 1); U.toast('Dismissed as noise'); repane(); }); });
    U.$('[data-vgraph]', box) && U.$('[data-vgraph]', box).addEventListener('click', function () { VST.open = { graph: 1 }; repane(); });
    U.$('[data-vback]', box) && U.$('[data-vback]', box).addEventListener('click', function () { VST.open = null; repane(); });
    U.$('[data-addhyp]', box) && U.$('[data-addhyp]', box).addEventListener('click', function () { U.toast('Add a hypothesis'); });
    U.$$('[data-anchorpage]', box).forEach(function (b) { b.addEventListener('click', function () { var idx = +this.getAttribute('data-anchorpage'); var was = it._hyp[idx].anchored; it._hyp.forEach(function (x) { x.anchored = false; }); it._hyp[idx].anchored = !was; U.toast(it._hyp[idx].anchored ? 'Anchored · this drives Decide' : 'Unanchored', { kind: 'accent' }); renderDetail(U.$('#view'), it.id); }); });
    U.$$('[data-linkcorr]', box).forEach(function (b) { b.addEventListener('click', function () { U.toast('Pick a signal to link as evidence'); }); });
    U.$$('[data-openssol]', box).forEach(function (b) { b.addEventListener('click', function () { DST2.sol = +this.getAttribute('data-openssol'); DLS[it.id] = 'Decide'; renderDetail(U.$('#view'), it.id); }); });
    U.$$('[data-unlink]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var p = this.getAttribute('data-unlink').split('_'), hi = +p[0], ci = +p[1], L = validateData(it).link[hi]; ['for', 'against'].forEach(function (k) { var x = L[k].indexOf(ci); if (x > -1) L[k].splice(x, 1); }); U.toast('Unlinked · confidence recomputed'); repane(); }); });
    U.$$('[data-corexp]', box).forEach(function (h) { h.addEventListener('click', function (e) { if (e.target.closest('[data-unlink]')) return; var k = this.getAttribute('data-corexp'); VST.openCorr[k] = !VST.openCorr[k]; this.parentNode.classList.toggle('open', VST.openCorr[k]); }); });
    U.$$('[data-evtoggle]', box).forEach(function (h) { h.addEventListener('click', function () { var i = +this.getAttribute('data-evtoggle'); VST.evOpen[i] = VST.evOpen[i] === false; repane(); }); });
    U.$$('[data-evtab]', box).forEach(function (b) { b.addEventListener('click', function () { var p = this.getAttribute('data-evtab').split('_'); VST.evTab[p[0] + '_' + p[1]] = p[2]; repane(); }); });
    U.$$('[data-att]', box).forEach(function (r) { r.addEventListener('click', function (e) { e.stopPropagation(); var p = this.getAttribute('data-att').split('_'); corrAttOpen(it, +p[0], +p[1]); }); });
    wireGraph(box);
  };
  function signalGraph(it) {
    var W = 880, H = 480, cx = W / 2, cy = H / 2;
    var col = { core: 'var(--ink-panel)', entity: 'var(--accent)', signal: 'var(--info)', kg: 'var(--success)' };
    var groups = {
      entity: ['Coupon validator', 'Tax API', 'Edge cache'],
      signal: ['Burst load', 'p99 latency', 'Apple Pay drop'],
      kg: ['Session resume', 'Cart token']
    };
    var rings = { entity: { rx: 188, ry: 100 }, signal: { rx: 312, ry: 162 }, kg: { rx: 402, ry: 196 } };
    var nodes = [{ id: 'core', label: 'Problem', kind: 'core', x: cx, y: cy, r: 34 }], byId = { core: nodes[0] };
    Object.keys(groups).forEach(function (k, gi) {
      var arr = groups[k], rg = rings[k];
      arr.forEach(function (label, i) {
        var a = (i / arr.length) * Math.PI * 2 + gi * 0.8 - Math.PI / 2;
        var n = { id: k[0] + i, label: label, kind: k, x: cx + Math.cos(a) * rg.rx, y: cy + Math.sin(a) * rg.ry, r: 17 };
        nodes.push(n); byId[n.id] = n;
      });
    });
    var edgeDefs = nodes.slice(1).map(function (n) { return { from: 'core', to: n.id, strong: n.kind === 'entity' }; })
      .concat([['e0', 's0'], ['e1', 's1'], ['s2', 'k0'], ['e2', 's1'], ['k1', 's2'], ['e0', 'k0']].map(function (e) { return { from: e[0], to: e[1], strong: false }; }));
    var guides = Object.keys(rings).map(function (k) { var rg = rings[k]; return '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rg.rx + '" ry="' + rg.ry + '" fill="none" stroke="var(--hairline)" stroke-width="1" opacity=".45"/>'; }).join('');
    var edges = edgeDefs.map(function (e) { var a = byId[e.from], b = byId[e.to]; if (!a || !b) return ''; return '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="' + (e.strong ? 'color-mix(in srgb, var(--accent) 32%, var(--hairline))' : 'var(--hairline)') + '" stroke-width="' + (e.strong ? 1.8 : 1.3) + '" data-from="' + e.from + '" data-to="' + e.to + '"/>'; }).join('');
    var circles = nodes.map(function (n) {
      var c = col[n.kind];
      if (n.kind === 'core') return '<g class="gnode" data-node="core" style="cursor:pointer"><circle cx="' + n.x + '" cy="' + n.y + '" r="' + n.r + '" fill="' + c + '"/><text x="' + n.x + '" y="' + (n.y + 4) + '" text-anchor="middle" font-family="var(--mono)" font-size="11" font-weight="500" fill="#fff">Problem</text></g>';
      return '<g class="gnode" data-node="' + n.id + '" style="cursor:pointer">' +
        '<circle cx="' + n.x + '" cy="' + n.y + '" r="' + n.r + '" fill="color-mix(in srgb, ' + c + ' 13%, var(--over))" stroke="' + c + '" stroke-width="1.7"/>' +
        '<circle cx="' + n.x + '" cy="' + n.y + '" r="3.2" fill="' + c + '"/>' +
        '<text x="' + n.x + '" y="' + (n.y + n.r + 14) + '" text-anchor="middle" font-family="var(--mono)" font-size="10" fill="var(--text-2)">' + esc(n.label) + '</text></g>';
    }).join('');
    return '<div class="cgraph-card"><svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" data-cgraph>' + guides + edges + circles + '</svg>' +
      '<div class="cgraph-foot"><span class="mono faint" style="font-size:var(--t-xs)">' + nodes.length + ' nodes · ' + edgeDefs.length + ' edges · avg grounding <b class="strong" style="color:var(--accent)">0.63</b></span>' +
      '<span class="faint" style="font-size:var(--t-xs);margin-left:auto">Click a node to trace its path back to the problem</span></div></div>';
  }
  function wireGraph(box) {
    var svg = U.$('[data-cgraph]', box); if (!svg) return;
    function reset() { U.$$('line', svg).forEach(function (l) { l.style.stroke = ''; l.setAttribute('stroke-width', l.getAttribute('data-from') === 'core' ? '1.3' : '1.3'); l.style.opacity = '1'; }); U.$$('.gnode', svg).forEach(function (g) { g.style.opacity = '1'; }); }
    U.$$('.gnode', svg).forEach(function (g) {
      g.addEventListener('click', function () {
        var id = this.getAttribute('data-node');
        if (id === 'core') { reset(); return; }
        var nbr = {}; nbr[id] = 1;
        U.$$('line', svg).forEach(function (l) {
          var on = l.getAttribute('data-from') === id || l.getAttribute('data-to') === id;
          if (on) { nbr[l.getAttribute('data-from')] = 1; nbr[l.getAttribute('data-to')] = 1; }
          l.setAttribute('stroke', on ? 'var(--accent)' : 'var(--hairline)');
          l.setAttribute('stroke-width', on ? '2.4' : '1.2');
          l.style.opacity = on ? '1' : '.35';
        });
        U.$$('.gnode', svg).forEach(function (gg) { var nid = gg.getAttribute('data-node'); gg.style.opacity = (nbr[nid] || nid === 'core') ? '1' : '.3'; });
      });
    });
  }

  /* --- Decide (redesigned: candidate list → per-solution page) --- */
  var EFFORT_W = { S: 1, M: 2, L: 3 };
  var DST2 = { sol: null, openSig: {}, openTask: {}, openAlign: {}, alignFilter: 'all' };
  /* incoming signals to route into solutions (the Validate → Decide bridge) */
  function incoming(it) {
    if (it._incoming) return it._incoming;
    it._incoming = [
      { id: 'IS1', source: 'transcript', label: 'Edge-cache cut p99 to 240ms in staging', relation: 'aligns', worth: 'green', corr: 0, why: 'This directly measures the fix the anchored hypothesis predicts — p99 fell from 810ms to 240ms once the rule set was edge-cached. It’s in-production evidence, so it’s worth turning into a task on the current solution.' },
      { id: 'IS2', source: 'chat', label: 'A few users still see slow checkout off-peak', relation: 'neither', worth: 'red', corr: 2, why: 'Off-peak slowness doesn’t line up with the burst-load window the hypothesis blames, so it neither confirms nor refutes it. Low volume and likely a separate minor issue — review before acting.' },
      { id: 'IS3', source: 'meeting', label: 'Tax timeout is the real driver on mobile', relation: 'contradicts', worth: 'green', otherHyp: 1, corr: 1, why: 'This points at the tax API, not the coupon validator, so it contradicts the anchored hypothesis. But it cleanly supports the “tax jitter” hypothesis — so it belongs on that solution instead.' },
      { id: 'IS4', source: 'page', label: 'Desktop has a separate failure path entirely', relation: 'contradicts', worth: 'green', why: 'Desktop failures follow a different path with no shared entity to any current hypothesis. It’s real and worth pursuing, but it fits none of the existing solutions — so it warrants a brand-new one.' },
      { id: 'IS5', source: 'chat', label: 'Refund-webhook race — probably noise', relation: 'contradicts', worth: 'red', why: 'Webhook retries spiked but don’t correlate with the failure timing, so it contradicts every current hypothesis and the evidence is weak. If pursued it would be a new, low-priority solution.' }
    ];
    return it._incoming;
  }
  function pendingFor(it, solIdx) { return incoming(it).filter(function (sig) { var rt = routeSig(it, sig); return rt.target !== 'new' && it._sol.indexOf(rt.sol) === solIdx; }); }
  function pendingNew(it) { return incoming(it).filter(function (sig) { return routeSig(it, sig).target === 'new'; }); }
  /* the decision tree: relation (+ aligns-other) → target solution; worth = green/red verdict */
  function routeSig(it, sig) {
    if (sig.relation === 'aligns' || sig.relation === 'neither') return { target: 'current', sol: it._sol.find(function (s) { return s.current; }) || it._sol[0], label: 'current solution' };
    if (sig.otherHyp != null) { var other = it._sol.find(function (s) { return s.hyp === sig.otherHyp; }) || it._sol[1]; return { target: 'other', sol: other, label: 'another solution' }; }
    return { target: 'new', label: 'a new solution' };
  }
  function routeCard(it, sig, hideTarget) {
    var wv = WORTH[sig.worth] || WORTH.grey, rl = REL[sig.relation] || REL.neither, rt = routeSig(it, sig);
    var tcol = rt.target === 'current' ? 'var(--accent)' : rt.target === 'other' ? 'var(--info)' : 'var(--success)';
    return '<div class="route-card" data-rc="' + sig.id + '">' +
      '<div class="route-card__head" data-rcexp="' + sig.id + '"><span class="route-card__src">' + (SRC_ICON[sig.source] || '📄') + '</span>' +
        '<div class="grow" style="min-width:0"><div class="route-card__t">' + esc(sig.label) + '</div>' +
          '<div class="route-card__meta"><span style="color:' + rl[1] + '">' + rl[0] + '</span><span class="route-card__dot">·</span><span style="color:' + wv[1] + '">' + wv[0] + '</span>' +
          (hideTarget ? '' : '<span class="route-card__arrow">' + w.icon('arrowR', 12) + '</span><span style="color:' + tcol + ';font-weight:500">' + rt.label + '</span>') + '</div></div>' +
        '<span class="route-card__exp">' + w.icon('chevDown', 14) + '</span></div>' +
      '<div class="route-card__why" style="display:none">' + esc(sig.why) + '</div>' +
      '<div class="route-card__act"><button class="btn btn--sm btn--accent" data-accept="' + sig.id + '">' + w.icon('check', 13) + 'Accept · create task</button><button class="btn btn--sm btn--ghost" data-reject="' + sig.id + '">Reject</button>' +
        '<span class="route-card__rec">' + (sig.worth === 'green' ? 'recommended' : 'review first') + '</span></div></div>';
  }
  function paneDecide(it) {
    if (DST2.sol != null) return solutionPage(it, DST2.sol);
    return solutionList(it);
  }
  /* hypothesis↔solution alignment: the highest-confidence hypothesis, and the tag a
     solution carries for the hypothesis it aligns to (ANCHORED · HYP-n when anchored). */
  function topHypIdx(it) { var b = 0, bc = -1; it._hyp.forEach(function (h, i) { if (h.conf > bc) { bc = h.conf; b = i; } }); return b; }
  function alignChip(it, s, topTag) {
    if (s.hyp == null) return '<span class="chip chip--mono">UNALIGNED</span>';
    var h = it._hyp[s.hyp]; if (!h) return '';
    return '<span class="chip chip--mono' + (h.anchored ? ' chip--accent' : '') + '">' + (h.anchored ? 'ANCHORED · ' : 'ALIGNS · ') + hypCode(s.hyp) + '</span>' +
      (topTag && s.hyp === topHypIdx(it) ? '<span class="chip chip--mono chip--ok">TOP CONFIDENCE</span>' : '');
  }
  /* per-row expandable section: this solution scored against every hypothesis, anchored
     sorted first, the aligned one highlighted, and a filter to prioritize anchored. */
  function solAlignSection(it, s, i) {
    var top = topHypIdx(it), filt = DST2.alignFilter || 'all';
    var idx = it._hyp.map(function (_, k) { return k; });
    idx.sort(function (a, b) { var aa = it._hyp[a].anchored ? 1 : 0, ba = it._hyp[b].anchored ? 1 : 0; if (aa !== ba) return ba - aa; return it._hyp[b].conf - it._hyp[a].conf; });
    if (filt === 'anchored') idx = idx.filter(function (k) { return it._hyp[k].anchored; });
    var rows = idx.map(function (k) {
      var h = it._hyp[k], aligned = s.hyp === k;
      var tags = (h.anchored ? '<span class="chip chip--accent chip--mono">ANCHORED · ' + hypCode(k) + '</span>' : '<span class="chip chip--mono">' + hypCode(k) + '</span>') +
        (k === top ? '<span class="chip chip--mono chip--ok">TOP CONFIDENCE</span>' : '') +
        (aligned ? '<span class="chip chip--mono chip--active">ALIGNED</span>' : '');
      return '<div class="hcard' + (aligned ? ' hcard--current' : '') + '" style="cursor:default;gap:8px">' +
        '<div class="row gap2 wrap">' + tags + '<span class="grow"></span><span class="chip chip--mono">' + h.conf.toFixed(2) + '</span></div>' +
        '<div class="hcard__t" style="font-size:var(--t-sm)">' + esc(h.t) + '</div>' +
        '<p class="faint" style="font-size:var(--t-xs);line-height:1.5;margin:0">' + (aligned ? '<b class="strong" style="color:var(--accent)">This solution is aligned to this hypothesis.</b> ' : '') + esc(h.rationale || '') + '</p>' +
        '</div>';
    }).join('') || '<p class="faint" style="font-size:var(--t-xs)">No anchored hypothesis to show — switch the filter to “All”.</p>';
    return '<div class="row between wrap gap2" style="margin-bottom:11px">' +
        '<div style="min-width:0"><span class="eyebrow" style="display:block">HYPOTHESIS ALIGNMENT</span><span class="faint" style="font-size:var(--t-xs)">Every hypothesis this solution is scored against — the aligned one is highlighted.</span></div>' +
        '<div class="seg seg--box">' + [['all', 'All'], ['anchored', 'Anchored only']].map(function (f) { return '<button class="seg__item' + (filt === f[0] ? ' seg__item--active' : '') + '" data-alignfilt="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div>' +
      '</div>' +
      '<div class="col gap2">' + rows + '</div>';
  }
  function solBlock(it, s, i) {
    var ef = EFFORT_W[s.effort] || 2, im = s.verdict === 'worth it' ? 3 : 2;
    var pend = pendingFor(it, i), open = DST2.openSig['s' + i], aopen = DST2.openAlign['a' + i];
    var added = (s._psignals || []).length;
    return '<div class="sol-block">' +
      '<div class="sol-block__head">' +
        '<span class="hyprow__rank" data-sol="' + i + '">' + (s.current ? w.icon('star', 15) : (i + 1)) + '</span>' +
        '<div class="grow" data-sol="' + i + '" style="cursor:pointer;min-width:0"><div class="hyprow__t">' + esc(s.t) + '</div><div class="hyprow__m"><span class="ent-code">' + solCode(i) + '</span>' + (s.current ? '<span class="chip chip--accent chip--mono">CURRENT</span>' : '') + alignChip(it, s, true) + '<span>Effort ' + s.effort + '</span><span>·</span><span class="status"><span class="dot ' + (s.verdict === 'worth it' ? 'dot--success' : 'dot--warn') + '"></span>' + s.verdict + '</span>' + (added ? '<span>·</span><span style="color:var(--success)">' + added + ' added</span>' : '') + '</div></div>' +
        (pend.length ? '<button class="btn btn--sm sol-block__toggle ' + (open ? 'open' : '') + '" data-soltoggle="s' + i + '"><span class="dot dot--accent"></span>' + pend.length + ' to review ' + w.icon('chevDown', 13) + '</button>' : '') +
        '<button class="btn btn--sm sol-block__toggle ' + (aopen ? 'open' : '') + '" data-aligntog="a' + i + '">' + w.icon('layers', 13) + 'Alignment ' + w.icon('chevDown', 13) + '</button>' +
        '<span class="hyprow__chev" data-sol="' + i + '" style="cursor:pointer">' + w.icon('chevRight', 16) + '</span></div>' +
      (pend.length ? '<div class="sol-block__sigs" style="' + (open ? '' : 'display:none') + '"><div class="sig-grid">' + pend.map(function (sig) { return routeCard(it, sig, true); }).join('') + '</div></div>' : '') +
      (aopen ? '<div class="sol-block__sigs" style="padding-top:13px">' + solAlignSection(it, s, i) + '</div>' : '') +
      '</div>';
  }
  function solutionList(it) {
    var newp = pendingNew(it);
    return '<div class="block__head"><h3 style="font-size:var(--t-subtitle)">Solution candidates</h3><span class="tab__count">' + it._sol.length + '</span></div>' +
      '<div class="sol-list">' + it._sol.map(function (s, i) { return solBlock(it, s, i); }).join('') + '</div>' +
      (newp.length ? '<div class="block__head" style="margin-top:26px"><h3 style="font-size:var(--t-subtitle)">Proposed new solutions</h3><span class="tab__count">' + newp.length + '</span></div>' +
        '<p class="faint" style="font-size:var(--t-xs);margin:-4px 0 14px">Signals that contradict every current hypothesis. Accept one to spin it up as a real solution; reject to mark it rejected in Validate.</p>' +
        '<div class="sol-list">' + newp.map(function (sig) { var open = DST2.openSig['n' + sig.id];
          return '<div class="sol-block sol-block--new"><div class="sol-block__head" data-newtoggle="n' + sig.id + '" style="cursor:pointer">' +
            '<span class="hyprow__rank">' + w.icon('plus', 14) + '</span>' +
            '<div class="grow" style="min-width:0"><div class="hyprow__t">New solution · ' + esc(sig.label) + '</div><div class="hyprow__m"><span class="chip chip--mono">NEW</span><span>contradicts every hypothesis</span></div></div>' +
            '<span class="sol-block__toggle ' + (open ? 'open' : '') + '">' + w.icon('chevDown', 14) + '</span></div>' +
            '<div class="sol-block__sigs" style="' + (open ? '' : 'display:none') + '"><div class="sig-grid">' + routeCard(it, sig, true) + '</div></div></div>';
        }).join('') + '</div>' : '');
  }
  var FLOW_LABEL = { tech: 'Tech', design: 'Design', nontech: 'Non-tech' };
  function solEstimate(s) {
    var plan = s.plan || [], dd = plan.reduce(function (a, t) { return a + (t.devDays || 0); }, 0);
    var team = (s.team || []).reduce(function (a, r) { return a + r.count; }, 0) || 1;
    var mx = plan.reduce(function (a, t) { return Math.max(a, t.devDays || 0); }, 0);
    return { devDays: dd, team: team, weeks: Math.max(1, Math.ceil(Math.max(mx, dd / team) / 5)) };
  }
  function trow(si, ti, t, isP) {
    var key = si + '_' + (isP ? 'p' : '') + ti, open = DST2.openTask[key], who = t.who ? S.member(t.who) : null;
    return '<div class="xrow' + (open ? ' open' : '') + '"><div class="xrow__head" data-xtask="' + key + '"><span class="xrow__exp">' + w.icon('chevDown', 14) + '</span>' +
      '<span class="xrow__name">' + esc(t.name || t.label) + (isP ? ' <span class="chip chip--mono" style="color:var(--accent);border-color:var(--accent-line)">POST-INITIATIVE SIGNAL</span>' : '') + '</span>' +
      '<span class="xrow__meta">' + (who ? U.avatar(who.name, { cls: 'avatar--sm' }) : '') + (t.flow ? '<span class="role-pill">' + (FLOW_LABEL[t.flow] || t.flow) + '</span>' : '') + '<span class="xrow__dd">' + (t.devDays != null ? t.devDays + 'd' : 'effort ' + (t.effort || 'S')) + '</span></span></div>' +
      '<div class="xrow__body"><p class="xrow__means">' + esc(t.means || 'A follow-up task this solution adds to Act.') + '</p>' +
        (t.subs && t.subs.length ? t.subs.map(function (x) { return '<div class="xrow__sub">' + w.icon('check', 12) + '<span>' + esc(x) + '</span></div>'; }).join('') : '') +
        '<button class="btn btn--sm btn--accent" data-openact="' + si + '-' + (isP ? 'p' : 't') + '-' + ti + '" style="margin-top:13px">Open full ticket in Act ' + w.icon('arrowR', 12) + '</button>' +
        '</div></div>';
  }
  function solutionPage(it, i) {
    var s = it._sol[i], hyp = it._hyp[s.hyp] || it._hyp.find(function (h) { return h.anchored; }) || it._hyp[0];
    var im = s.impact || {}, est = solEstimate(s);
    return '<div class="fade-in">' +
      '<button class="btn btn--sm btn--ghost" data-dback style="margin-bottom:14px;padding-left:6px">' + w.icon('chevLeft', 14) + 'All candidates</button>' +
      '<div class="detail-grid"><div class="col" style="gap:0;min-width:0">' +
        '<div class="detail-hero">' +
          '<div class="row gap2" style="margin-bottom:11px"><span class="chip chip--mono ent-chip">' + solCode(i) + '</span>' + (s.current ? '<span class="chip chip--accent chip--mono">CURRENT</span>' : '<span class="chip chip--mono">CANDIDATE</span>') + '<span class="chip chip--mono">EFFORT ' + s.effort + '</span><span class="status" style="font-size:var(--t-xs)"><span class="dot ' + (s.verdict === 'worth it' ? 'dot--success' : 'dot--warn') + '"></span>' + s.verdict + '</span></div>' +
          '<h2 style="font-size:24px;line-height:1.3;margin-bottom:13px">' + esc(s.t) + '</h2>' +
          '<p class="lead" style="margin-bottom:0">' + esc(s.detail) + '</p></div>' +
        '<div class="block-card">' +
        (im.metric ? bblock((im.northstar ? 'NORTH STAR · ' : '') + 'WHAT WE’RE TARGETING', im.metric,
          '<div class="kpis">' + kpiLink('Current', im.current, null) + kpiLink('Target', im.target, im.drill, 'accent') + kpiLink('Expected lift', im.lift, null) + kpiLink('Confidence', im.conf.toFixed(2), null) + '</div>' +
          '<p class="faint" style="font-size:var(--t-xs);margin-top:10px;line-height:1.5">≈ <b class="strong">' + esc(im.dollars) + '</b> recovered' + (im.window ? ' · ' + esc(im.window) : '') + '</p>') : '') +
        bblock('THE IMPACT', 'What changes if we ship this',
          ((s.secondary && s.secondary.length) ? s.secondary.map(function (x) { return '<div class="tk__row" style="padding:9px 0;border-bottom:1px solid var(--hairline)"><span class="tk__k" style="font-size:var(--t-sm)">' + esc(x.label) + '</span><span class="row gap2" style="font-size:var(--t-sm)"><span class="faint">' + esc(x.from) + '</span>' + w.icon('arrowR', 12) + '<span class="strong">' + esc(x.to) + '</span></span></div>'; }).join('') : '') +
          '<p style="font-size:var(--t-body);line-height:1.7;color:var(--text);margin-top:14px">' + esc(s.outcome || '') + '</p>') +
        bblock('HOW IT WORKS', '', '<p style="font-size:var(--t-body);line-height:1.7;color:var(--text)">' + esc(s.how || s.detail) + '</p>') +
        ((s.risks && s.risks.length) ? bblock('RISKS & DEPENDENCIES', '', s.risks.map(function (r) { return '<div class="row gap2" style="padding:7px 0;font-size:var(--t-sm);color:var(--text-2);line-height:1.5">' + w.icon('flag', 13) + '<span>' + esc(r) + '</span></div>'; }).join('')) : '') +
        '</div>' +
        '<div class="block-card">' +
        bblock('WHAT IT TAKES', 'The team, the effort, and every task this creates in Act',
          '<div class="kpis">' + kpiLink('Team', est.team + ' people', null) + kpiLink('Effort', est.devDays + ' dev-days', null) + kpiLink('Timeline', '≈' + est.weeks + 'w', null) + '</div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:16px;margin:14px 0 22px">' + (s.team || []).map(function (r) { return '<span class="status" style="font-size:var(--t-xs)">' + (r.who || []).slice(0, r.count).map(function (id) { return U.avatar(S.member(id).name, { cls: 'avatar--sm' }); }).join('') + '<span class="faint" style="margin-left:3px">' + r.count + ' ' + esc(r.role) + '</span></span>'; }).join('') + '</div>' +
          '<div class="block__head" style="margin-bottom:2px"><span class="eyebrow">TASKS CREATED IN ACT</span><span class="tab__count">' + ((s.plan || []).length + (s._psignals || []).length) + '</span><span class="grow"></span><span class="faint" style="font-size:9px">expand any for detail</span></div>' +
          '<div class="col" style="gap:0;border-top:1px solid var(--hairline)">' + (s.plan || []).map(function (t, ti) { return trow(i, ti, t, false); }).join('') + (s._psignals || []).map(function (t, ti) { return trow(i, ti, t, true); }).join('') + '</div>') +
        '</div>' +
      '</div>' +
      '<div class="drail">' +
        '<div class="drail-card">' +
        '<div class="drail__card"><span class="eyebrow">AT A GLANCE</span><div class="statgrid">' + lstat('Effort', s.effort, { label: s.t, count: est.devDays, type: 'document' }) + lstat('Supporting', s.signals, { label: s.t + ' signals', count: s.signals, type: 'signal' }) + lstat('Dev-days', est.devDays, { label: 'Act tasks', count: (s.plan || []).length, type: 'document' }) + lstat('Team', est.team, { label: 'Team', count: est.team, type: 'entity' }) + '</div></div>' +
        '<div class="drail__card"><span class="eyebrow">ADDRESSES HYPOTHESIS</span><div class="rlink" data-gohyp="' + (s.hyp != null ? s.hyp : 0) + '" style="padding:8px 4px;margin:6px -4px 0"><div class="hcard__t" style="font-size:var(--t-sm);margin-bottom:8px">' + esc(hyp.t) + '</div><span class="row gap2"><span class="chip chip--accent chip--mono">' + (hyp.anchored ? 'ANCHORED · ' : '') + hyp.conf.toFixed(2) + '</span><span class="rlink__a">' + w.icon('arrowR', 12) + '</span></span></div></div>' +
        '</div>' +
        '<div class="drail__card"><span class="eyebrow">ACTIONS</span><div class="col gap2" style="margin-top:10px">' +
          (s.current ? '<button class="btn btn--accent btn--pill" data-toact style="justify-content:center">Move to Act ' + w.icon('arrowR', 13) + '</button>' : '<button class="btn btn--primary btn--pill" data-makecurpage="' + i + '" style="justify-content:center">Make current</button>') +
          '<button class="btn btn--pill" data-addact style="justify-content:center">Add tasks to Act</button></div></div>' +
      '</div></div></div>';
  }
  PANEWIRE.Decide = function (box, it) {
    function repane() { renderPane(U.$('[data-pane]'), it, 'Decide'); }
    U.$$('[data-sol]', box).forEach(function (r) { r.addEventListener('click', function () { DST2.sol = +this.getAttribute('data-sol'); repane(); }); });
    U.$('[data-dback]', box) && U.$('[data-dback]', box).addEventListener('click', function () { DST2.sol = null; repane(); });
    U.$$('[data-makecurpage]', box).forEach(function (b) { b.addEventListener('click', function () { var idx = +this.getAttribute('data-makecurpage'); it._sol.forEach(function (s, j) { s.current = j === idx; }); U.toast('Set as current solution', { kind: 'success' }); repane(); }); });
    U.$$('[data-aligntog]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var k = this.getAttribute('data-aligntog'); DST2.openAlign[k] = !DST2.openAlign[k]; repane(); }); });
    U.$$('[data-alignfilt]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); DST2.alignFilter = this.getAttribute('data-alignfilt'); repane(); }); });
    U.$('[data-addact]', box) && U.$('[data-addact]', box).addEventListener('click', function () { U.toast('Added candidate tasks to Act', { kind: 'accent' }); });
    U.$$('[data-soltoggle]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var k = this.getAttribute('data-soltoggle'); DST2.openSig[k] = !DST2.openSig[k]; repane(); }); });
    U.$$('[data-newtoggle]', box).forEach(function (b) { b.addEventListener('click', function () { var k = this.getAttribute('data-newtoggle'); DST2.openSig[k] = !DST2.openSig[k]; repane(); }); });
    U.$$('[data-rcexp]', box).forEach(function (h) { h.addEventListener('click', function () { var card = this.parentElement; var why = card.querySelector('.route-card__why'); var open = why.style.display !== 'none'; why.style.display = open ? 'none' : 'block'; card.classList.toggle('open', !open); }); });
    U.$$('[data-accept]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); acceptSig(it, this.getAttribute('data-accept')); repane(); }); });
    U.$$('[data-reject]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); rejectSig(it, this.getAttribute('data-reject')); repane(); }); });
    U.$$('[data-toact]', box).forEach(function (b) { b.addEventListener('click', function () { DLS[it.id] = 'Act'; renderDetail(U.$('#view'), it.id); }); });
    U.$$('[data-xtask]', box).forEach(function (h) { h.addEventListener('click', function () { var k = this.getAttribute('data-xtask'); DST2.openTask[k] = !DST2.openTask[k]; this.parentNode.classList.toggle('open', DST2.openTask[k]); }); });
    U.$$('[data-openact]', box).forEach(function (b) { b.addEventListener('click', function (e) {
      e.stopPropagation();
      var p = this.getAttribute('data-openact').split('-'), s = it._sol[+p[0]]; if (!s) return;
      var isP = p[1] === 'p', t = (isP ? (s._psignals || []) : (s.plan || []))[+p[2]]; if (!t) return;
      /* These plan rows describe tasks the solution will create in Act. On first open we
         materialize the real Act ticket (cached on _actId so re-opening lands on the same
         one, not a duplicate), seeded with the row's owner/detail, then deep-link to its
         expanded ticket page — the exact same UI the board opens. */
      var m = actModel(it), type = t.flow || 'tech';
      if (!t._actId) t._actId = nextId(m, prefixForType(type));
      w.openInitiativeTicket(it.id, {
        id: t._actId, title: t.name || t.label, type: type, who: t.who || null,
        est: (t.devDays != null ? t.devDays * 8 : 8),
        desc: t.means || '',
        acceptance: (t.subs || []).map(function (x) { return '• ' + x; }).join('\n')
      });
    }); });
    U.$$('[data-gohyp]', box).forEach(function (b) { b.addEventListener('click', function () { VST.open = { hyp: +this.getAttribute('data-gohyp') }; DLS[it.id] = 'Validate'; renderDetail(U.$('#view'), it.id); }); });
  };
  function acceptSig(it, id) {
    var sig = incoming(it).find(function (s) { return s.id === id; }); if (!sig) return;
    var rt = routeSig(it, sig);
    it._incoming = incoming(it).filter(function (s) { return s.id !== id; });
    var task = { label: sig.label, tag: 'post-initiative signal', effort: 'S' };
    if (rt.target === 'new') { it._sol.push({ t: sig.label, current: false, effort: 'M', signals: 1, verdict: sig.worth === 'green' ? 'worth it' : 'maybe', hyp: null, origin: 'signal', detail: 'Proposed from a signal that contradicts every current hypothesis.', how: 'Scoped from the originating signal once validated.', outcome: 'TBD — needs its own hypothesis and evidence.', _psignals: [task] }); U.toast('Spun up a new solution', { kind: 'success' }); }
    else { rt.sol._psignals = (rt.sol._psignals || []); rt.sol._psignals.push(task); U.toast('Accepted → task added to “' + rt.sol.t.slice(0, 22) + '…”', { kind: 'success' }); }
  }
  function rejectSig(it, id) {
    var sig = incoming(it).find(function (s) { return s.id === id; }); if (!sig) return;
    it._incoming = incoming(it).filter(function (s) { return s.id !== id; });
    if (sig.corr != null) { validateData(it).corr[sig.corr].rejected = true; U.toast('Rejected · marked rejected in Validate', { kind: 'danger' }); }
    else U.toast('Signal rejected', { kind: 'danger' });
  }

  /* ============================================================================
     ACT — execution board (v3). Tickets that ship.
       • Board (one big sharp board) + List + Table
       • Typed tickets; PRODUCT-level branching workflows (state machine, arrows)
       • Rich tickets: AI overview, description, acceptance criteria, technical
         details, ATTACHMENTS, assignee-only SUB-TASKS, and a DEVELOPMENT panel
         that AUTO-ROUTES tech/bug tickets from git + CI events
       • Manual "New task" / "New bug" popups with all fields
     ========================================================================== */

  var TYPE = {
    tech:    { label: 'Engineering', short: 'Tech',     color: '#3b6ea5' },
    design:  { label: 'Design',      short: 'Design',   color: '#7c5cc4' },
    nontech: { label: 'Non-tech',    short: 'Non-tech', color: '#2f8e7a' },
    bug:     { label: 'Bug',         short: 'Bug',      color: '#c0432f' },
    custom:  { label: 'Custom',      short: 'Custom',   color: '#b8791f' }
  };
  var PRIO = { P1: { label: 'Urgent', color: 'var(--danger)' }, P2: { label: 'High', color: 'var(--warn)' }, P3: { label: 'Medium', color: '#3b6ea5' }, P4: { label: 'Low', color: 'var(--text-3)' } };
  var SEV = { S1: 'P1', S2: 'P2', S3: 'P3', S4: 'P4' };
  var SEVLBL = { S1: 'Critical', S2: 'Major', S3: 'Minor', S4: 'Trivial' };
  var CAT = { todo: '#9a948c', active: 'var(--accent)', done: 'var(--success)' };
  var GROUPS = { wf: 'Workflow', who: 'Assignee', pri: 'Priority', none: 'None' };
  var TEAM = ['al', 'ng', 'pk', 'jm', 'sl', 'dh'];
  var ME = 'al'; /* signed-in account — only the assignee may add sub-tasks */
  var ATT_SAMPLES = [['repro.png', 'png', '248 KB'], ['stacktrace.txt', 'txt', '12 KB'], ['spec.pdf', 'pdf', '1.2 MB'], ['metrics.csv', 'csv', '64 KB'], ['mock.fig', 'fig', '3.1 MB'], ['payload.json', 'json', '8 KB']];

  var ACT = { view: 'board', board: null, open: null, group: 'wf', f: { wf: '', who: '', pri: '', metric: '' }, q: '' };
  var SID = 1000, WID = 1000, FDID = 0;
  function newSid() { return 'st' + (SID++); }
  function newWfId(wfs) { var id; do { id = 'wf' + (WID++); } while (wfs.some(function (x) { return x.id === id; })); return id; }
  function idNum(id) { return parseInt(String(id).replace(/\D/g, ''), 10) || 0; }
  function slug(id, title) { return (id + '-' + title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 46); }

  function memName(id) { var x = S.member(id); return x ? x.name : (id === 'Atmos' ? 'Atmos · auto' : id); }
  function av(id, cls) { return U.avatar(memName(id), { cls: cls || 'avatar--sm' }); }

  /* ---- assignment match score ----
     Every ticket-assignment picker ranks people by how well they fit THIS ticket.
     Deterministic 1–99 blend of: role↔work-type fit (primary), current open-task
     load (availability), familiarity with the ticket's workflow, and presence. */
  var ROLE_FIT = {
    tech:    { Eng: 96, Data: 80, PM: 58, Design: 46 },
    bug:     { Eng: 95, Data: 74, PM: 54, Design: 44 },
    design:  { Design: 96, PM: 66, Eng: 54, Data: 48 },
    nontech: { PM: 93, Design: 72, Data: 68, Eng: 60 },
    custom:  { PM: 82, Eng: 80, Design: 78, Data: 78 }
  };
  function openLoad(m, id) { return (m.tasks || []).filter(function (t) { return !t.canceled && !t.sub && t.who === id && !isDone(m, t); }).length; }
  function matchScore(ctx, id) {
    var mem = S.member(id) || {};
    var fit = ROLE_FIT[ctx.type] || ROLE_FIT.custom;
    var base = fit[mem.role] != null ? fit[mem.role] : 60;
    var avail = Math.max(-12, 6 - openLoad(ctx.m, id) * 3);          /* lighter load → more available */
    var fam = (ctx.m.tasks || []).some(function (t) { return t.who === id && t.wf === ctx.wf && !t.canceled; }) ? 6 : 0;
    var pres = ({ online: 3, away: 0, dnd: -3, offline: -5 })[mem.pres] || 0;
    var urg = ctx.pri === 'P1' ? Math.round((base - 60) * 0.12) : 0;  /* urgent leans harder on specialists */
    return Math.max(1, Math.min(99, Math.round(base + avail + fam + pres + urg)));
  }
  function scoreBand(s) { return s >= 78 ? 'hi' : s >= 60 ? 'mid' : 'lo'; }
  /* People list for a ticket-assignment picker. Pass `ctx` ({ m, type, pri, wf }) to
     score each person against the ticket and sort best-match first (default order). */
  function memberOpts(cb, ctx) {
    var list = TEAM.map(function (id) {
      var o = { label: memName(id), sub: (S.member(id) || {}).role || '', avatar: memName(id), onClick: function () { cb(id); } };
      if (ctx) { o.score = matchScore(ctx, id); o.scoreBand = scoreBand(o.score); }
      return o;
    });
    if (ctx) list.sort(function (a, b) { return b.score - a.score || a.label.localeCompare(b.label); });
    return list;
  }
  function clip(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  /* ---- workflows (PRODUCT-scoped registry; branching state machine) ---- */
  function stg(id, name, cat) { return { id: id, name: name, cat: cat, next: [] }; }
  function lin(stages) { for (var i = 0; i < stages.length - 1; i++) stages[i].next = [stages[i + 1].id]; return stages; }
  function defaultWorkflows() {
    return [
      { id: 'eng', name: 'Engineering', type: 'tech', icon: 'layers', desc: 'Code work — branch to merge, gated by review and QA.', stages: lin([stg('backlog', 'Backlog', 'todo'), stg('progress', 'In Progress', 'active'), stg('review', 'In Review', 'active'), stg('qa', 'QA', 'active'), stg('done', 'Done', 'done')]) },
      { id: 'design', name: 'Design', type: 'design', icon: 'spark', desc: 'Design work — explore, review, approve, hand off.', stages: lin([stg('backlog', 'Backlog', 'todo'), stg('designing', 'Designing', 'active'), stg('review', 'Review', 'active'), stg('approved', 'Approved', 'active'), stg('done', 'Done', 'done')]) },
      { id: 'content', name: 'Content', type: 'nontech', icon: 'file', desc: 'Docs, comms and other non-engineering deliverables.', stages: lin([stg('todo', 'To Do', 'todo'), stg('draft', 'Drafting', 'active'), stg('review', 'Review', 'active'), stg('published', 'Published', 'done')]) },
      { id: 'bug', name: 'Bug triage', type: 'bug', icon: 'flag', desc: 'Defects — triage, investigate, fix, verify.', stages: lin([stg('triage', 'Triage', 'todo'), stg('investigating', 'Investigating', 'active'), stg('fixing', 'Fixing', 'active'), stg('verifying', 'Verifying', 'active'), stg('closed', 'Closed', 'done')]) },
      { id: 'cust', name: 'Custom workflow', type: 'custom', icon: 'node', desc: 'Branching flow — Intake fans out to Review or Fast-track, both land at Done.', stages: (function () { var s = [stg('intake', 'Intake', 'todo'), stg('review', 'Review', 'active'), stg('fast', 'Fast-track', 'active'), stg('done', 'Done', 'done')]; s[0].next = ['review', 'fast']; s[1].next = ['done']; s[2].next = ['done']; return s; })() }
    ];
  }
  function templateLibrary() {
    return [
      { id: 'launch', name: 'Marketing launch', type: 'nontech', icon: 'rocket', desc: 'GTM / launch checklist.', stages: lin([stg('planned', 'Planned', 'todo'), stg('progress', 'In Progress', 'active'), stg('review', 'Review', 'active'), stg('scheduled', 'Scheduled', 'active'), stg('live', 'Live', 'done')]) },
      { id: 'research', name: 'Research', type: 'custom', icon: 'eye', desc: 'Discovery, interviews and synthesis.', stages: lin([stg('queued', 'Queued', 'todo'), stg('running', 'Running', 'active'), stg('synthesis', 'Synthesis', 'active'), stg('shared', 'Shared', 'done')]) },
      { id: 'data', name: 'Data / Analytics', type: 'tech', icon: 'chart', desc: 'Instrumentation, models and dashboards.', stages: lin([stg('backlog', 'Backlog', 'todo'), stg('building', 'Building', 'active'), stg('validating', 'Validating', 'active'), stg('shipped', 'Shipped', 'done')]) },
      { id: 'ops', name: 'Ops / Approvals', type: 'nontech', icon: 'check', desc: 'Cross-functional approvals & rollout.', stages: lin([stg('requested', 'Requested', 'todo'), stg('inreview', 'In Review', 'active'), stg('approved', 'Approved', 'active'), stg('done', 'Done', 'done')]) }
    ];
  }
  /* OFFICIAL, company-published workflows — vetted standards any team can adopt as-is */
  function officialWorkflows() {
    return [
      { id: 'off-ivda', name: 'Atmos IVDA', type: 'custom', icon: 'target', desc: 'The canonical Identify → Validate → Decide → Act flow Atmos is built around. Recommended for every initiative.', stages: lin([stg('identify', 'Identify', 'todo'), stg('validate', 'Validate', 'active'), stg('decide', 'Decide', 'active'), stg('act', 'Act', 'active'), stg('shipped', 'Shipped', 'done')]) },
      { id: 'off-eng', name: 'Engineering · review-gated', type: 'tech', icon: 'layers', desc: 'The company-standard engineering flow with mandatory code-review and QA gates before merge.', stages: lin([stg('backlog', 'Backlog', 'todo'), stg('progress', 'In Progress', 'active'), stg('review', 'In Review', 'active'), stg('qa', 'QA', 'active'), stg('done', 'Done', 'done')]) },
      { id: 'off-incident', name: 'Incident response', type: 'bug', icon: 'flag', desc: 'Official on-call playbook — detect, mitigate, resolve, then a required post-mortem.', stages: lin([stg('detected', 'Detected', 'todo'), stg('mitigating', 'Mitigating', 'active'), stg('resolved', 'Resolved', 'active'), stg('postmortem', 'Post-mortem', 'done')]) },
      { id: 'off-experiment', name: 'Experiment', type: 'custom', icon: 'spark', desc: 'Run a controlled experiment end-to-end with a ship/drop decision gate after analysis.', stages: (function () { var s = [stg('design', 'Design', 'todo'), stg('running', 'Running', 'active'), stg('analysis', 'Analysis', 'active'), stg('ship', 'Ship', 'done'), stg('drop', 'Drop', 'done')]; s[0].next = ['running']; s[1].next = ['analysis']; s[2].next = ['ship', 'drop']; return s; })() },
      { id: 'off-gtm', name: 'Go-to-market', type: 'nontech', icon: 'rocket', desc: 'Official launch flow with marketing and comms sign-off before going live.', stages: lin([stg('planned', 'Planned', 'todo'), stg('build', 'Build', 'active'), stg('signoff', 'Sign-off', 'active'), stg('scheduled', 'Scheduled', 'active'), stg('live', 'Live', 'done')]) }
    ];
  }
  w.ACTWF = w.ACTWF || {};
  function productWorkflows(product) { product = product || '_'; if (!w.ACTWF[product]) w.ACTWF[product] = defaultWorkflows(); return w.ACTWF[product]; }

  /* ---- tasks ---- */
  function mk(o) { return { id: o.id, title: o.title, wf: o.wf, stage: o.stage, who: o.who, reporter: o.rep || o.who, pri: o.pri || 'P3', est: o.est || 8, due: o.due || null, labels: o.labels || [], blockedBy: o.blk ? [o.blk] : [], parent: o.parent || null, bug: !!o.bug, severity: o.severity || null, desc: o.desc || '', acceptance: o.acceptance || '', tech: o.tech || '', overview: o.overview || '', attachments: o.attachments || [], branch: o.branch || null, pr: o.pr || null, comments: [], canceled: false, sub: !!o.sub }; }
  function seedTasks() {
    return [
      mk({ id: 'ENG-1', title: 'Edge cache for coupon rules', wf: 'eng', stage: 'review', who: 'ng', rep: 'al', pri: 'P1', est: 18, due: 'Jul 4', labels: ['caching'], acceptance: 'Coupon validation p95 < 40ms at 4× burst; cache hit-rate > 95%; zero stale coupons.', tech: 'Edge KV cache keyed by coupon+region, 60s TTL, single-flight stampede lock on miss.', branch: 'eng-1-edge-cache-coupon-rules', pr: { num: 1287, state: 'open' } }),
      mk({ id: 'ENG-2', title: 'Pre-warm validator pool', wf: 'eng', stage: 'progress', who: 'sl', rep: 'al', pri: 'P1', est: 24, due: 'Jul 7', branch: 'eng-2-pre-warm-validator-pool' }),
      mk({ id: 'ENG-3', title: 'Async tax recompute', wf: 'eng', stage: 'backlog', who: 'ng', rep: 'al', pri: 'P2', est: 30, blk: 'ENG-2' }),
      mk({ id: 'ENG-4', title: 'Connection pool tuning', wf: 'eng', stage: 'progress', who: 'jm', rep: 'sl', pri: 'P2', est: 12 }),
      mk({ id: 'ENG-5', title: 'Load test @ 4x burst', wf: 'eng', stage: 'backlog', who: 'sl', rep: 'al', pri: 'P3', est: 12, blk: 'ENG-3' }),
      mk({ id: 'ENG-6', title: 'Rollout dashboards + alerts', wf: 'eng', stage: 'qa', who: 'jm', rep: 'al', pri: 'P2', est: 16, branch: 'eng-6-rollout-dashboards', pr: { num: 1290, state: 'merged' } }),
      mk({ id: 'ENG-7', title: 'Idempotent webhook retries', wf: 'eng', stage: 'done', who: 'ng', rep: 'al', pri: 'P1', est: 14, branch: 'eng-7-idempotent-webhook-retries', pr: { num: 1271, state: 'merged' } }),
      mk({ id: 'DES-1', title: 'Confirmation screen polish', wf: 'design', stage: 'review', who: 'pk', rep: 'pk', pri: 'P2', est: 10, labels: ['checkout'], attachments: [['confirm-v3.fig', 'fig', '2.4 MB', 'pk']].map(function (a) { return { name: a[0], ext: a[1], size: a[2], by: a[3] }; }) }),
      mk({ id: 'DES-2', title: 'Error-state redlines', wf: 'design', stage: 'designing', who: 'pk', rep: 'al', pri: 'P3', est: 8 }),
      mk({ id: 'DES-3', title: 'Promo badge component', wf: 'design', stage: 'approved', who: 'pk', rep: 'pk', pri: 'P3', est: 6 }),
      mk({ id: 'DOC-1', title: 'Migration guide + changelog', wf: 'content', stage: 'draft', who: 'al', rep: 'al', pri: 'P3', est: 12 }),
      mk({ id: 'DOC-2', title: 'Customer comms email', wf: 'content', stage: 'todo', who: 'dh', rep: 'al', pri: 'P4', est: 6 }),
      mk({ id: 'DOC-3', title: 'API reference refresh', wf: 'content', stage: 'published', who: 'al', rep: 'al', pri: 'P3', est: 10 }),
      mk({ id: 'BUG-1', title: 'Regression: tax rounding off by 1¢', wf: 'bug', stage: 'investigating', who: 'ng', rep: 'Atmos', pri: 'P1', est: 8, bug: true, severity: 'S1', parent: 'ENG-1', tech: 'Rounding uses float arithmetic; switch to integer cents before applying tax.', attachments: [['stacktrace.txt', 'txt', '12 KB', 'Atmos'], ['repro.har', 'json', '88 KB', 'ng']].map(function (a) { return { name: a[0], ext: a[1], size: a[2], by: a[3] }; }) }),
      mk({ id: 'BUG-2', title: 'Coupon stacking allowed twice', wf: 'bug', stage: 'triage', who: 'sl', rep: 'jm', pri: 'P2', est: 6, bug: true, severity: 'S2' })
    ];
  }
  function actModel(it) { if (!it._act || !it._act.tasks) it._act = { tasks: seedTasks() }; it._act.workflows = productWorkflows(it.product || '_'); return it._act; }

  function wfById(m, id) { return m.workflows.find(function (w0) { return w0.id === id; }); }
  function wfOf(m, t) { return wfById(m, t.wf) || m.workflows[0]; }
  function stagesOf(m, t) { return wfOf(m, t).stages; }
  function stageOf(m, t) { var s = stagesOf(m, t); return s.find(function (x) { return x.id === t.stage; }) || s[0]; }
  function typeOf(m, t) { return wfOf(m, t).type; }
  function isTechy(m, t) { var ty = typeOf(m, t); return ty === 'tech' || ty === 'bug' || t.bug; }
  function isDone(m, t) { return stageOf(m, t).cat === 'done'; }
  function isOpen(m, t) { return !t.canceled && !isDone(m, t); }
  function findT(m, id) { return m.tasks.find(function (x) { return x.id === id; }); }
  function blockedNow(m, t) { return (t.blockedBy || []).some(function (b) { var bt = findT(m, b); return bt && isOpen(m, bt); }); }
  function setStage(m, t, sid) { t.stage = sid; }
  function setStageIdx(m, t, i) { var ord = orderedStages(wfOf(m, t)); t.stage = ord[Math.max(0, Math.min(i, ord.length - 1))].id; }
  function prefixForType(type) { return ({ tech: 'ENG', design: 'DES', nontech: 'DOC', bug: 'BUG', custom: 'TSK' })[type] || 'TSK'; }
  function nextId(m, prefix) { var n = 1, re = new RegExp('^' + prefix + '-(\\d+)$'); m.tasks.forEach(function (t) { var mt = String(t.id).match(re); if (mt) n = Math.max(n, (+mt[1]) + 1); }); return prefix + '-' + n; }
  function fileBug(it, parent) {
    var m = actModel(it), bugWf = m.workflows.find(function (w0) { return w0.type === 'bug'; }) || m.workflows[0];
    var b = mk({ id: nextId(m, 'BUG'), title: 'Regression in ' + parent.title.toLowerCase(), wf: bugWf.id, stage: bugWf.stages[0].id, who: parent.who, rep: 'Atmos', pri: 'P1', severity: 'S1', est: 6, bug: true, parent: parent.id });
    var pi = m.tasks.indexOf(parent); m.tasks.splice(pi + 1, 0, b);
    if (parent.blockedBy.indexOf(b.id) < 0) parent.blockedBy.push(b.id);
    return b;
  }
  function wfRanks(wf) { var stages = wf.stages, rank = {}; function dfs(id, seen) { if (rank[id] != null) return rank[id]; if (seen[id]) return 0; seen[id] = 1; var r = 0; stages.forEach(function (p) { if ((p.next || []).indexOf(id) > -1) r = Math.max(r, dfs(p.id, seen) + 1); }); seen[id] = 0; rank[id] = r; return r; } stages.forEach(function (s) { dfs(s.id, {}); }); return rank; }
  function orderedStages(wf) { var rank = wfRanks(wf), idx = {}; wf.stages.forEach(function (s, i) { idx[s.id] = i; }); return wf.stages.slice().sort(function (a, b) { return (rank[a.id] - rank[b.id]) || (idx[a.id] - idx[b.id]); }); }
  function nextStages(wf, sid) { var s = wf.stages.find(function (x) { return x.id === sid; }); if (!s) return []; return (s.next || []).map(function (n) { return wf.stages.find(function (x) { return x.id === n; }); }).filter(Boolean); }

  function counts(m) {
    var open = m.tasks.filter(function (t) { return !t.canceled; });
    var done = open.filter(function (t) { return isDone(m, t); }).length;
    var active = open.filter(function (t) { return isOpen(m, t) && stageOf(m, t).cat === 'active'; }).length;
    var blocked = open.filter(function (t) { return isOpen(m, t) && blockedNow(m, t); }).length;
    var bugs = open.filter(function (t) { return t.bug && isOpen(m, t); }).length;
    return { total: open.length, done: done, active: active, blocked: blocked, bugs: bugs, pct: open.length ? Math.round(done / open.length * 100) : 0 };
  }
  /* metric filters — each maps a KPI tile to the predicate behind its count, so clicking a tile shows exactly that list */
  var METRICS = {
    active: { label: 'In progress', test: function (m, t) { return isOpen(m, t) && stageOf(m, t).cat === 'active'; } },
    blocked: { label: 'Blocked', test: function (m, t) { return isOpen(m, t) && blockedNow(m, t); } },
    bugs: { label: 'Open bugs', test: function (m, t) { return t.bug && isOpen(m, t); } },
    done: { label: 'Done', test: function (m, t) { return isDone(m, t); } }
  };
  function visibleTasks(m, skipWf) {
    var q = (ACT.q || '').toLowerCase(), met = METRICS[ACT.f.metric];
    return m.tasks.filter(function (t) {
      if (t.canceled || t.sub) return false;
      if (!skipWf && ACT.f.wf && t.wf !== ACT.f.wf) return false;
      if (ACT.f.who && t.who !== ACT.f.who) return false;
      if (ACT.f.pri && t.pri !== ACT.f.pri) return false;
      if (met && !met.test(m, t)) return false;
      if (q && t.title.toLowerCase().indexOf(q) < 0 && t.id.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  /* ---- atoms ---- */
  function typeChip(type) { var ty = TYPE[type] || TYPE.custom; return '<span class="tchip" style="--tc:' + ty.color + '">' + ty.short + '</span>'; }
  function prioTag(p) { var pr = PRIO[p] || PRIO.P3; return '<span class="prio" title="Priority · ' + pr.label + '"><span class="prio__dot" style="background:' + pr.color + '"></span>' + p + '</span>'; }
  function stagePill(st) { return '<span class="spill"><span class="spill__dot" style="background:' + CAT[st.cat] + '"></span>' + esc(st.name) + '</span>'; }
  var KPI_COLOR = { total: 'var(--accent)', active: 'var(--info)', blocked: 'var(--warn)', bugs: 'var(--danger)', done: 'var(--success)' };
  function kpiCell(key, l, v) {
    var on = key !== 'total' && ACT.f.metric === key;
    var tip = key === 'total' ? 'Show all tasks in a list' : 'Show ' + l.toLowerCase() + ' in a list';
    return '<button type="button" class="actx-kpi actx-kpi--btn' + (on ? ' is-on' : '') + '" data-kpi="' + key + '" style="--kc:' + (KPI_COLOR[key] || 'var(--text-strong)') + '" title="' + tip + '"><div class="actx-kpi__l">' + l + '</div><div class="actx-kpi__v">' + v + '</div></button>';
  }
  function aiOverview(o) { return (o.bug ? 'Regression report. ' : '') + 'This ' + (o.typeLabel || 'task').toLowerCase() + ' — “' + (o.title || 'untitled') + '” — supports the “' + o.initiative + '” initiative' + (o.product ? ' in ' + o.product : '') + '. ' + (o.bug ? 'Reproduce the failure, isolate the regressing change, fix and verify; closing it rolls up to the parent task.' : 'Scope: deliver the change end-to-end on the ' + o.wfName + ' workflow. Define “done” by the acceptance criteria below, keep the estimate honest, and link a branch so the board tracks it automatically.'); }

  /* ---- flow diagram (states + branching arrows) ---- */
  function flowDiagram(wf) {
    var stages = wf.stages; if (!stages.length) return '<div class="fd-empty faint">No states yet</div>';
    var rank = wfRanks(wf), cols = {};
    stages.forEach(function (s) { var r = rank[s.id] || 0; (cols[r] = cols[r] || []).push(s); });
    var ranks = Object.keys(cols).map(Number).sort(function (a, b) { return a - b; });
    var NW = 120, NH = 30, GX = 44, GY = 13, pos = {}, maxRows = 0;
    ranks.forEach(function (r, ci) { cols[r].forEach(function (s, ri) { pos[s.id] = { x: ci * (NW + GX), y: ri * (NH + GY) }; }); maxRows = Math.max(maxRows, cols[r].length); });
    var W = ranks.length * (NW + GX) - GX, H = Math.max(NH, maxRows * (NH + GY) - GY), id = 'fd' + (++FDID);
    var lines = '';
    stages.forEach(function (s) { (s.next || []).forEach(function (n) { var a = pos[s.id], b = pos[n]; if (!a || !b) return; var x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x - 1, y2 = b.y + NH / 2, mx = (x1 + x2) / 2; lines += '<path d="M' + x1 + ' ' + y1 + ' C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2 + '" class="fd-arrow" marker-end="url(#' + id + ')"/>'; }); });
    var nodes = stages.map(function (s) { var p = pos[s.id]; return '<g transform="translate(' + p.x + ',' + p.y + ')"><rect class="fd-node" width="' + NW + '" height="' + NH + '"/><circle cx="12" cy="' + (NH / 2) + '" r="4" fill="' + CAT[s.cat] + '"/><text x="23" y="' + (NH / 2 + 3.6) + '" class="fd-tx">' + esc(clip(s.name, 14)) + '</text></g>'; }).join('');
    return '<svg class="fd" viewBox="-1 -1 ' + (W + 3) + ' ' + (H + 3) + '" width="' + (W + 2) + '" height="' + (H + 2) + '"><defs><marker id="' + id + '" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8z" class="fd-head"/></marker></defs>' + lines + nodes + '</svg>';
  }

  /* ============================== RENDER ============================== */
  function paneAct(it) {
    if (ACT.open) return ticketPage(it, ACT.open);
    var m = actModel(it);
    if (!ACT.board || !wfById(m, ACT.board)) ACT.board = m.workflows[0] && m.workflows[0].id;
    var c = counts(m);
    var body = ACT.view === 'list' ? listView(it, m) : ACT.view === 'table' ? tableView(it, m) : boardView(it, m);
    return '<div class="actx fade-in">' + actHead(it, m, c) + '<div class="actx-body" data-actbody>' + body + '</div></div>';
  }
  function anyFilter() { return !!(ACT.f.wf || ACT.f.who || ACT.f.pri || ACT.f.metric || ACT.q); }
  function filterBtn(m, key, label) {
    if (key === 'wf' && ACT.view === 'board') { var sel = wfById(m, ACT.board) || m.workflows[0]; return '<button class="actx-fbtn is-sel" data-filter="wf">' + typeChip(sel.type) + esc(sel.name) + w.icon('chevDown', 10) + '</button>'; }
    var v = ACT.f[key], on = !!v, txt = label;
    if (on) txt = key === 'who' ? memName(v).split(' ')[0] : key === 'wf' ? ((wfById(m, v) || {}).name || v) : ((PRIO[v] || {}).label || v);
    return '<button class="actx-fbtn ' + (on ? 'is-on' : '') + '" data-filter="' + key + '">' + esc(txt) + w.icon('chevDown', 10) + '</button>';
  }
  function actHead(it, m, c) {
    var allDone = c.total > 0 && c.done === c.total;
    return '<div class="actx-head">' +
      '<div class="actx-top">' +
        '<div class="actx-views">' +
          '<button class="actx-seg ' + (ACT.view === 'board' ? 'is-on' : '') + '" data-view="board">' + w.icon('grid', 13) + 'Board</button>' +
          '<button class="actx-seg ' + (ACT.view === 'list' ? 'is-on' : '') + '" data-view="list">' + w.icon('card', 13) + 'List</button>' +
          '<button class="actx-seg ' + (ACT.view === 'table' ? 'is-on' : '') + '" data-view="table">' + w.icon('db', 13) + 'Table</button>' +
        '</div>' +
        '<div class="actx-filters">' + filterBtn(m, 'wf', 'Workflow') + filterBtn(m, 'who', 'Assignee') + filterBtn(m, 'pri', 'Priority') +
          (METRICS[ACT.f.metric] ? '<button class="actx-fbtn is-on" data-filter="metric">' + w.icon('filter', 11) + esc(METRICS[ACT.f.metric].label) + w.icon('chevDown', 10) + '</button>' : '') +
          (ACT.view === 'list' ? '<button class="actx-fbtn" data-group>' + w.icon('layers', 12) + 'Group: ' + (GROUPS[ACT.group] || 'Workflow') + w.icon('chevDown', 10) + '</button>' : '') +
          (anyFilter() ? '<button class="actx-fbtn actx-fbtn--clear" data-fclear>' + w.icon('x', 11) + 'Clear</button>' : '') +
        '</div>' +
        '<div class="actx-search">' + w.icon('search', 13) + '<input data-search placeholder="Search tasks…" value="' + esc(ACT.q) + '"></div>' +
        '<div class="actx-actions">' +
          '<button class="btn btn--sm" data-newbug>' + w.icon('flag', 13) + 'New bug</button>' +
          '<button class="btn btn--sm btn--accent" data-newtask>' + w.icon('plus', 13) + 'New task</button>' +
          '<button class="btn btn--sm btn--primary btn--pill" ' + (allDone ? '' : 'disabled') + ' data-ship>' + w.icon('rocket', 14) + 'Ship it</button>' +
        '</div>' +
      '</div>' +
      '<div class="actx-kpis">' +
        kpiCell('total', 'Tasks', c.total) + kpiCell('active', 'In progress', c.active) + kpiCell('blocked', 'Blocked', c.blocked) +
        kpiCell('bugs', 'Open bugs', c.bugs) + kpiCell('done', 'Done', c.done + ' / ' + c.total) +
        '<div class="actx-kpi actx-kpi--prog"><div class="actx-kpi__l">Completion</div><div class="actx-progwrap"><div class="actx-prog"><span style="width:' + c.pct + '%"></span></div><span class="actx-kpi__pct">' + c.pct + '%</span></div></div>' +
      '</div>' +
    '</div>';
  }

  /* ---- BOARD ---- */
  function boardView(it, m) {
    var sel = wfById(m, ACT.board) || m.workflows[0];
    if (!sel) return emptyState();
    var stages = orderedStages(sel), vis = visibleTasks(m, true).filter(function (t) { return t.wf === sel.id; });
    var cols = stages.map(function (st) {
      var items = vis.filter(function (t) { return t.stage === st.id; });
      return '<div class="kb-col"><div class="kb-col__h"><span class="kb-col__t"><span class="spill__dot" style="background:' + CAT[st.cat] + '"></span>' + esc(st.name) + '</span><span class="kb-col__n">' + items.length + '</span></div>' +
        '<div class="kb-col__body" data-drop="' + st.id + '">' + items.map(function (t) { return card(m, t); }).join('') + '<button class="kb-add" data-addcard="' + st.id + '">' + w.icon('plus', 12) + 'Add</button></div></div>';
    }).join('');
    return '<div class="kb-cap"><span class="kb-cap__l">WORKFLOW</span>' + typeChip(sel.type) + '<span class="kb-cap__n">' + esc(sel.name) + '</span><span class="faint" style="font-size:10px">states flow left → right</span><span class="grow"></span><button class="kb-cap__edit" data-gowf>' + w.icon('settings', 12) + 'Customize in ' + esc(it.product || 'product') + w.icon('arrowR', 11) + '</button></div>' +
      '<div class="kb"><div class="kb-cols">' + cols + '</div></div>';
  }
  function card(m, t) {
    var bl = blockedNow(m, t), nch = m.tasks.filter(function (x) { return x.parent === t.id && !x.canceled; }).length;
    return '<div class="kb-card" draggable="true" data-card="' + t.id + '">' +
      '<div class="kb-card__top"><span class="kb-card__id">' + t.id + '</span>' + typeChip(typeOf(m, t)) + (t.bug ? '<span class="kb-flag" title="Bug">' + w.icon('flag', 10) + '</span>' : '') + (bl ? '<span class="kb-block" title="Blocked">' + w.icon('link', 10) + '</span>' : '') + ((t.attachments || []).length ? '<span class="kb-att" title="' + t.attachments.length + ' attachment(s)">' + w.icon('upload', 10) + '</span>' : '') + '</div>' +
      '<div class="kb-card__t">' + esc(t.title) + '</div>' +
      ((t.labels || []).length ? '<div class="kb-card__labels">' + t.labels.map(function (l) { return '<span class="lbl">' + esc(l) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="kb-card__foot">' + prioTag(t.pri) + '<span class="kb-card__est">' + t.est + 'h</span>' + (nch ? '<span class="kb-card__sub">' + w.icon('node', 10) + nch + '</span>' : '') + '<span class="grow"></span>' + av(t.who, 'avatar--xs') + '</div>' +
    '</div>';
  }

  /* ---- LIST ---- */
  function listView(it, m) {
    var ts = visibleTasks(m);
    if (!ts.length) return emptyState();
    var groups;
    if (ACT.group === 'none') groups = [['All tasks', ts, {}]];
    else if (ACT.group === 'who') { var byw = {}; ts.forEach(function (t) { (byw[t.who] = byw[t.who] || []).push(t); }); groups = TEAM.filter(function (id) { return byw[id]; }).map(function (id) { return [memName(id), byw[id], { who: id }]; }); }
    else if (ACT.group === 'pri') groups = ['P1', 'P2', 'P3', 'P4'].map(function (p) { return [PRIO[p].label, ts.filter(function (t) { return t.pri === p; }), { pri: p }]; }).filter(function (g) { return g[1].length; });
    else groups = m.workflows.map(function (w0) { return [w0.name, ts.filter(function (t) { return t.wf === w0.id; }), { wf: w0 }]; }).filter(function (g) { return g[1].length; });
    var head = '<div class="lst-head"><span class="lst-c-title">Task</span><span class="lst-c-as">Assignee</span><span class="lst-c-pri">Priority</span><span class="lst-c-st">Stage</span><span class="lst-c-est">Est</span><span class="lst-c-due">Due</span></div>';
    var body = groups.map(function (g) {
      var meta = g[2] || {}, dot = meta.wf ? (TYPE[meta.wf.type] || TYPE.custom).color : '', doneN = g[1].filter(function (t) { return isDone(m, t); }).length;
      return '<div class="lst-group"><div class="lst-group__h">' + (dot ? '<span class="lst-group__dot" style="background:' + dot + '"></span>' : '') + '<span class="lst-group__t">' + esc(g[0]) + '</span>' + (meta.wf ? typeChip(meta.wf.type) : '') + '<span class="lst-group__n">' + g[1].length + '</span><span class="lst-group__pct faint mono">' + doneN + '/' + g[1].length + ' done</span></div>' + g[1].map(function (t) { return listRow(m, t); }).join('') + '</div>';
    }).join('');
    return '<div class="lst">' + head + body + '</div>';
  }
  function listRow(m, t) {
    var bl = blockedNow(m, t);
    return '<div class="lst-row" data-open="' + t.id + '">' +
      '<span class="lst-c-title"><span class="lst-id">' + t.id + '</span>' + typeChip(typeOf(m, t)) + '<span class="lst-title' + (isDone(m, t) ? ' lst-title--done' : '') + '">' + (t.bug ? '<span class="kb-flag">' + w.icon('flag', 10) + '</span> ' : '') + esc(t.title) + '</span>' + (bl ? '<span class="lst-blk" title="Blocked">' + w.icon('link', 11) + '</span>' : '') + (t.labels || []).map(function (l) { return '<span class="lbl">' + esc(l) + '</span>'; }).join('') + '</span>' +
      '<span class="lst-c-as">' + av(t.who, 'avatar--xs') + '<span class="lst-as__n">' + esc(memName(t.who).split(' ')[0]) + '</span></span>' +
      '<span class="lst-c-pri">' + prioTag(t.pri) + '</span><span class="lst-c-st">' + stagePill(stageOf(m, t)) + '</span><span class="lst-c-est mono">' + t.est + 'h</span><span class="lst-c-due mono">' + (t.due || '—') + '</span>' +
    '</div>';
  }

  /* ---- TABLE ---- */
  function tableView(it, m) {
    var ts = visibleTasks(m);
    if (!ts.length) return emptyState();
    return '<div class="atbl"><table><thead><tr><th>ID</th><th>Task</th><th>Type</th><th>Assignee</th><th>Priority</th><th>Stage</th><th class="ar">Est</th><th class="ar">Due</th></tr></thead><tbody>' +
      ts.map(function (t) { return '<tr data-open="' + t.id + '"><td class="mono atbl-id">' + t.id + '</td><td class="atbl-t">' + (t.bug ? '<span class="kb-flag">' + w.icon('flag', 10) + '</span> ' : '') + '<span class="' + (isDone(m, t) ? 'lst-title--done' : '') + '">' + esc(t.title) + '</span></td><td>' + typeChip(typeOf(m, t)) + '</td><td><span class="row gap1">' + av(t.who, 'avatar--xs') + '<span style="font-size:11.5px">' + esc(memName(t.who).split(' ')[0]) + '</span></span></td><td>' + prioTag(t.pri) + '</td><td>' + stagePill(stageOf(m, t)) + '</td><td class="ar mono">' + t.est + 'h</td><td class="ar mono">' + (t.due || '—') + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
  }
  function emptyState() { return '<div class="actx-empty"><div class="actx-empty__i">' + w.icon('search', 22) + '</div><h3>Nothing here yet</h3><p class="muted">No tasks match — adjust filters, clear the search, or add a task.</p></div>'; }

  /* ---- TICKET PAGE ---- */
  function defaultDesc(it, m, t) {
    if (t.bug) { var p = t.parent ? findT(m, t.parent) : null; return 'Auto-filed regression' + (p ? ' under ' + p.title : '') + '. Reproduce, fix and verify — closing it rolls up to the parent task.'; }
    return 'Part of the “' + it.name + '” initiative. ' + ((TYPE[typeOf(m, t)] || {}).label || '') + ' work, tracked on the ' + wfOf(m, t).name + ' workflow.';
  }
  function attachmentsHtml(t) {
    return '<div class="tkt-sec"><div class="row between" style="align-items:center"><div class="eyebrow">ATTACHMENTS' + ((t.attachments || []).length ? ' · ' + t.attachments.length : '') + '</div><button class="btn btn--sm btn--ghost" data-addatt>' + w.icon('upload', 12) + 'Add attachment</button></div>' +
      ((t.attachments || []).length ? '<div class="tkt-atts">' + t.attachments.map(function (a, i) { return '<div class="tkt-att" data-att="' + i + '">' + U.fileBadge(a.ext, 22) + '<span class="tkt-att__n">' + esc(a.name) + '</span><span class="tkt-att__m mono">' + esc(a.size || '') + (a.by ? ' · ' + esc(memName(a.by).split(' ')[0]) : '') + '</span>' + w.icon('arrowR', 12) + '</div>'; }).join('') + '</div>' : '<p class="faint" style="font-size:var(--t-xs);margin-top:7px">No attachments — add a screenshot, log, spec or mockup.</p>') + '</div>';
  }
  /* Compact dev block for the right-side meta box: label-over-value rows
     (Branch / Pull request / Checks) plus the contextual auto-routing action.
     The full auto-routing explainer was intentionally dropped here. */
  function devMeta(it, m, t) {
    var wf = wfOf(m, t), ord = orderedStages(wf), br = t.branch || slug(t.id, t.title);
    var prNum = t.pr ? t.pr.num : (1200 + idNum(t.id)), merged = t.pr && t.pr.state === 'merged', open = t.pr && t.pr.state === 'open';
    var sBranch = t.branch ? '<span class="dev-chip dev-chip--wrap"><span class="dev-chip__dot" style="background:var(--accent)"></span>' + esc(t.branch) + '</span>' : '<span class="faint">not linked</span>';
    var sPr = t.pr ? '<span class="dev-chip"><span class="dev-chip__dot" style="background:' + (merged ? 'var(--success)' : 'var(--accent)') + '"></span>#' + prNum + ' · ' + t.pr.state + '</span>' : '<span class="faint">none</span>';
    var sChecks = merged ? '<span class="dev-ok">' + w.icon('check', 11) + 'CI + Sentry · passing</span>' : (t.pr ? '<span class="faint">queued on merge</span>' : '<span class="faint">—</span>');
    var done = isDone(m, t), acts;
    if (done) acts = '<span class="dev-done">' + w.icon('check', 13) + 'Shipped — closed</span>';
    else if (!t.branch) acts = '<button class="btn btn--sm btn--primary" data-dev="branch" style="justify-content:center">' + w.icon('node', 13) + 'Link branch</button><button class="btn btn--sm btn--ghost" data-copybranch="' + esc(br) + '" style="justify-content:center">' + w.icon('copy', 12) + 'Copy name</button>';
    else if (!t.pr) acts = '<button class="btn btn--sm btn--primary" data-dev="pr" style="justify-content:center">' + w.icon('link', 13) + 'Open pull request</button>';
    else if (open) acts = '<button class="btn btn--sm btn--primary" data-dev="merge" style="justify-content:center">' + w.icon('check', 13) + 'Merge PR</button>';
    else acts = '<button class="btn btn--sm btn--primary" data-dev="pass" style="justify-content:center">' + w.icon('check', 13) + 'QA pass → ' + esc(ord[ord.length - 1].name) + '</button><button class="btn btn--sm btn--danger" data-dev="fail" style="justify-content:center">' + w.icon('flag', 13) + 'QA fail · file bug</button>';
    return '<div class="tkt-props tkt-props--dev" style="margin-top:12px"><div class="tkt-props__h">Development</div>' +
      '<div class="dev-meta">' +
        '<div class="dev-meta__row"><span class="dev-meta__k">' + w.icon('node', 12) + 'Branch</span><span class="dev-meta__v">' + sBranch + '</span></div>' +
        '<div class="dev-meta__row"><span class="dev-meta__k">' + w.icon('link', 12) + 'Pull request</span><span class="dev-meta__v">' + sPr + '</span></div>' +
        '<div class="dev-meta__row"><span class="dev-meta__k">' + w.icon('check', 12) + 'Checks</span><span class="dev-meta__v">' + sChecks + '</span></div>' +
      '</div>' +
      '<div class="tkt-acts" style="margin:0;padding:12px 14px;border-top:1px solid var(--border)">' + acts + '</div>' +
      '</div>';
  }
  function subtasksHtml(m, t) {
    var children = m.tasks.filter(function (x) { return x.parent === t.id; });
    var canSub = t.who === ME;
    return '<div class="tkt-sec"><div class="row between" style="align-items:center"><div class="eyebrow">SUB-TASKS &amp; BUGS' + (children.length ? ' · ' + children.length : '') + '</div><span class="row gap1">' +
      (canSub ? '<button class="btn btn--sm btn--ghost" data-addsub>' + w.icon('plus', 12) + 'Add sub-task</button>' : '') +
      '<button class="btn btn--sm btn--ghost" data-filebug>' + w.icon('flag', 12) + 'File a bug</button></span></div>' +
      (children.length ? children.map(function (c) { return '<div class="tkt-sub" data-open="' + c.id + '">' + (c.bug ? '<span class="kb-flag">' + w.icon('flag', 11) + '</span>' : '<span class="tkt-sub__ic">' + w.icon('node', 11) + '</span>') + '<span class="grow">' + esc(c.title) + '</span>' + av(c.who, 'avatar--xs') + '<span class="mono faint" style="font-size:9px">' + esc(stageOf(m, c).name) + '</span>' + w.icon('chevRight', 13) + '</div>'; }).join('') : '<p class="faint" style="font-size:var(--t-xs);margin-top:7px">No sub-tasks yet.</p>') +
      '<p class="faint" style="font-size:9px;margin-top:7px">' + (canSub ? 'Only the assignee (you) can add sub-tasks — everyone can see them.' : 'Only the assignee (' + esc(memName(t.who).split(' ')[0]) + ') can add sub-tasks. Anyone can file a bug.') + '</p></div>';
  }
  function activity(m, t) {
    var first = '<div class="tkt-act"><span class="tkt-act__a">' + av(t.who) + '</span><div class="tkt-act__b"><b class="strong">' + esc(memName(t.who).split(' ')[0]) + '</b> ' + (t.bug ? 'On it — looks like a rounding edge under burst load.' : 'Picked this up, the estimate looks about right.') + '<div class="mono faint" style="font-size:9px;margin-top:2px">2h ago</div></div></div>';
    var cmts = (t.comments || []).map(function (c) { return '<div class="tkt-act"><span class="tkt-act__a">' + U.avatar('You', { cls: 'avatar--sm' }) + '</span><div class="tkt-act__b"><b class="strong">You</b> ' + esc(c) + '<div class="mono faint" style="font-size:9px;margin-top:2px">just now</div></div></div>'; }).join('');
    return first + cmts + '<div class="tkt-cbar"><input class="tkt-input grow" data-comment placeholder="Add a comment…"><button class="btn btn--sm btn--accent" data-csend>' + w.icon('share', 12) + 'Send</button></div>';
  }
  function richSec(eyebrow, key, val, ph, actBtn) {
    return '<div class="tkt-sec"><div class="row between" style="align-items:center"><div class="eyebrow">' + eyebrow + '</div>' + (actBtn || '') + '</div><textarea class="tkt-desc" data-rich="' + key + '" placeholder="' + ph + '">' + esc(val || '') + '</textarea></div>';
  }
  function ticketPage(it, tid) {
    var m = actModel(it), t = findT(m, tid);
    if (!t) { ACT.open = null; return paneAct(it); }
    var wfo = wfOf(m, t), st = stageOf(m, t), nexts = nextStages(wfo, t.stage), techy = isTechy(m, t);
    var parent = t.parent ? findT(m, t.parent) : null;
    var blockers = (t.blockedBy || []).map(function (b) { return findT(m, b); }).filter(Boolean);
    var openBlockers = blockers.filter(function (b) { return isOpen(m, b); });
    var pr = PRIO[t.pri] || PRIO.P3;
    function prop(icon, label, val) { return '<div class="tkt-prop"><span class="tkt-prop__k">' + w.icon(icon, 13) + label + '</span><span class="tkt-prop__v">' + val + '</span></div>'; }
    var ovBtn = '<button class="btn btn--sm btn--ghost" data-genai>' + w.icon('spark', 12) + (t.overview ? 'Regenerate' : 'Generate with AI') + '</button>';
    return '<div class="tkt fade-in">' +
      '<div class="tkt-bar"><button class="btn btn--sm btn--ghost" data-back style="padding-left:6px">' + w.icon('chevLeft', 14) + (ACT.view === 'list' ? 'List' : ACT.view === 'table' ? 'Table' : 'Board') + '</button>' +
        '<span class="mono faint" style="font-size:var(--t-xs)">' + (t.bug ? 'BUG' : t.sub ? 'SUB-TASK' : 'TASK') + ' · ' + t.id + '</span>' + typeChip(wfo.type) + '<span class="role-pill">' + esc(wfo.name) + '</span>' +
        (t.bug && t.severity ? '<span class="chip chip--mono" style="color:var(--danger);border-color:var(--danger)">' + t.severity + ' · ' + SEVLBL[t.severity] + '</span>' : '') +
        (parent ? '<span class="faint" style="font-size:var(--t-xs)">under <span class="chip chip--mono">' + parent.id + '</span></span>' : '') +
        '<span class="grow"></span>' + (isOpen(m, t) ? '' : '<span class="chip chip--mono" style="color:var(--success);border-color:var(--success)">DONE</span>') + '</div>' +
      '<input class="tkt-title" data-title value="' + esc(t.title) + '">' +
      '<div class="tkt-grid"><div class="tkt-main">' +
        (openBlockers.length ? '<div class="tkt-banner">' + w.icon('link', 14) + '<div>Blocked by ' + openBlockers.map(function (b) { return '<b class="strong">' + b.id + '</b> · ' + esc(b.title); }).join(', ') + '</div></div>' : '') +
        '<div class="tkt-card">' +
          richSec('OVERVIEW · AI', 'overview', t.overview, 'Generate an AI overview, or write your own…', ovBtn) +
          richSec('DESCRIPTION', 'desc', t.desc || defaultDesc(it, m, t), 'Add a description…', '') +
          richSec('ACCEPTANCE CRITERIA', 'acceptance', t.acceptance, 'When is this done? List the criteria…', '') +
          (techy ? richSec('TECHNICAL DETAILS', 'tech', t.tech, 'Approach, design notes, risks…', '') : '') +
          attachmentsHtml(t) +
        '</div>' +
        '<div class="tkt-card">' + subtasksHtml(m, t) + '</div>' +
        '<div class="tkt-activity"><div class="eyebrow">ACTIVITY</div>' + activity(m, t) + '</div>' +
      '</div>' +
      '<aside class="tkt-side"><div class="tkt-props"><div class="tkt-props__h">Details</div>' +
        prop('check', 'Stage', '<button class="tkt-edit" data-stagemenu><span class="spill__dot" style="background:' + CAT[st.cat] + '"></span>' + esc(st.name) + w.icon('chevDown', 11) + '</button>') +
        prop('users', 'Assignee', '<button class="tkt-edit" data-assign>' + av(t.who) + '<span>' + esc(memName(t.who)) + '</span>' + w.icon('chevDown', 11) + '</button>') +
        prop('edit', 'Reporter', t.reporter === 'Atmos' ? '<span class="faint" style="font-size:var(--t-sm)">Atmos · auto</span>' : '<span class="row gap2">' + av(t.reporter) + '<span style="font-size:var(--t-sm)">' + esc(memName(t.reporter)) + '</span></span>') +
        prop('layers', 'Workflow · type', '<button class="tkt-edit" data-wfmenu>' + typeChip(wfo.type) + '<span style="font-size:var(--t-sm)">' + esc(wfo.name) + '</span>' + w.icon('chevDown', 11) + '</button>') +
        prop('flag', 'Priority', '<button class="tkt-edit" data-primenu><span class="prio__dot" style="background:' + pr.color + '"></span>' + t.pri + ' · ' + pr.label + w.icon('chevDown', 11) + '</button>') +
        prop('clock', 'Estimate', '<span class="row gap1"><input class="tkt-input" data-est value="' + t.est + '" style="width:54px">h</span>') +
        prop('calendar', 'Due', '<button class="tkt-edit" data-due>' + (t.due ? esc(t.due) : '<span class="faint" style="font-size:var(--t-sm)">Set date</span>') + w.icon('chevDown', 11) + '</button>') +
        prop('link', 'Blocked by', '<button class="tkt-edit" data-blockmenu>' + (blockers.length ? blockers.map(function (b) { return '<span class="chip chip--mono">' + b.id + '</span>'; }).join(' ') : '<span class="faint" style="font-size:var(--t-sm)">None</span>') + w.icon('chevDown', 11) + '</button>') +
        prop('star', 'Labels', '<button class="tkt-edit" data-labels>' + ((t.labels || []).length ? t.labels.map(function (l) { return '<span class="lbl">' + esc(l) + '</span>'; }).join('') : '<span class="faint" style="font-size:var(--t-sm)">Add</span>') + '</button>') +
      '</div>' +
      (techy ? devMeta(it, m, t) : '') +
      '<div class="tkt-acts">' +
        (nexts.length ? '<button class="btn btn--sm btn--primary" data-advance style="justify-content:center">' + w.icon('arrowR', 13) + (nexts.length > 1 ? 'Advance…' : 'Move to ' + esc(nexts[0].name)) + '</button>' : '<button class="btn btn--sm" disabled style="justify-content:center">' + w.icon('check', 13) + 'Final state</button>') +
        (isOpen(m, t) ? '<button class="btn btn--sm btn--ghost" data-cancel style="justify-content:center">Cancel task</button>' : '<button class="btn btn--sm btn--ghost" data-reopen style="justify-content:center">Reopen</button>') +
      '</div></aside></div></div>';
  }

  /* ---- CREATE MODAL (Task / Bug, with all fields + attachments) ---- */
  function attachMenu(anchor, onPick) { U.menu(anchor, ATT_SAMPLES.map(function (a) { return { label: a[0], sub: a[2], icon: 'file', onClick: function () { onPick({ name: a[0], ext: a[1], size: a[2], by: ME }); } }; }), { placeholder: 'Attach a file…' }); }
  function createModal(it, opts) {
    opts = opts || {}; var m = actModel(it);
    var bugWf = (m.workflows.find(function (w0) { return w0.type === 'bug'; }) || m.workflows[0]).id;
    var d = { mode: opts.mode || 'task', title: '', wf: (opts.mode === 'bug' ? bugWf : (wfById(m, ACT.board) ? ACT.board : m.workflows[0].id)), who: it.owner || 'al', owner: it.owner || 'al', pri: 'P3', severity: 'S2', est: 8, due: null, blockedBy: [], desc: '', acceptance: '', tech: '', overview: '', attachments: [], parent: opts.parent || null };
    function wfo() { return wfById(m, d.mode === 'bug' ? bugWf : d.wf) || m.workflows[0]; }
    function body() {
      var wf = wfo(), techy = d.mode === 'bug' || wf.type === 'tech';
      return '<div class="ntm">' +
        '<div class="ntm-seg"><button class="' + (d.mode === 'task' ? 'is-on' : '') + '" data-mode="task">' + w.icon('check', 12) + 'Task</button><button class="' + (d.mode === 'bug' ? 'is-on' : '') + '" data-mode="bug">' + w.icon('flag', 12) + 'Bug</button></div>' +
        '<div class="ntm-f"><span class="ntm-k">Title</span><input class="input" data-nt-title placeholder="' + (d.mode === 'bug' ? 'What broke?' : 'What needs doing?') + '" value="' + esc(d.title) + '"></div>' +
        '<div class="ntm-grid">' +
          (d.mode === 'bug'
            ? '<div class="ntm-f"><span class="ntm-k">Severity</span><button class="ntm-pick" data-nt-sev><span class="prio__dot" style="background:' + PRIO[SEV[d.severity]].color + '"></span><span>' + d.severity + ' · ' + SEVLBL[d.severity] + '</span>' + w.icon('chevDown', 12) + '</button></div>'
            : '<div class="ntm-f"><span class="ntm-k">Type · workflow</span><button class="ntm-pick" data-nt-wf>' + typeChip(wf.type) + '<span>' + esc(wf.name) + '</span>' + w.icon('chevDown', 12) + '</button></div>') +
          '<div class="ntm-f"><span class="ntm-k">Assignee</span><button class="ntm-pick" data-nt-who>' + av(d.who) + '<span>' + esc(memName(d.who)) + '</span>' + w.icon('chevDown', 12) + '</button></div>' +
          (d.mode === 'bug'
            ? '<div class="ntm-f"><span class="ntm-k">Under task (optional)</span><button class="ntm-pick" data-nt-parent><span>' + (d.parent ? esc(d.parent) : 'None') + '</span>' + w.icon('chevDown', 12) + '</button></div>'
            : '<div class="ntm-f"><span class="ntm-k">Priority</span><button class="ntm-pick" data-nt-pri><span class="prio__dot" style="background:' + PRIO[d.pri].color + '"></span><span>' + d.pri + ' · ' + PRIO[d.pri].label + '</span>' + w.icon('chevDown', 12) + '</button></div>') +
          '<div class="ntm-f"><span class="ntm-k">Owner <span class="ntm-opt">optional</span></span><button class="ntm-pick" data-nt-owner>' + av(d.owner) + '<span>' + esc(memName(d.owner)) + '</span>' + w.icon('chevDown', 12) + '</button></div>' +
          '<div class="ntm-f"><span class="ntm-k">Due date <span class="ntm-opt">optional</span></span><button class="ntm-pick" data-nt-due>' + w.icon('calendar', 13) + '<span' + (d.due ? '' : ' class="faint"') + '>' + (d.due ? esc(d.due) : 'No date') + '</span>' + w.icon('chevDown', 12) + '</button></div>' +
          '<div class="ntm-f"><span class="ntm-k">Estimate</span><span class="row gap1"><input class="input" data-nt-est value="' + d.est + '" style="width:74px">h</span></div>' +
        '</div>' +
        '<div class="ntm-f"><span class="ntm-k">Blocked by <span class="ntm-opt">optional</span></span><button class="ntm-pick ntm-pick--full" data-nt-blk>' + w.icon('link', 13) + '<span' + (d.blockedBy.length ? '' : ' class="faint"') + '>' + (d.blockedBy.length ? d.blockedBy.map(function (b) { var bt = findT(m, b); return bt ? bt.id + ' · ' + esc(bt.title) : esc(b); }).join(', ') : 'Nothing — not blocked') + '</span>' + w.icon('chevDown', 12) + '</button></div>' +
        '<div class="ntm-f"><span class="ntm-k row between">Overview · AI <button class="ntm-ai" data-nt-genai>' + w.icon('spark', 12) + 'Generate</button></span><textarea class="input ntm-ta" data-nt-overview placeholder="AI overview or your own…">' + esc(d.overview) + '</textarea></div>' +
        '<div class="ntm-f"><span class="ntm-k">Description</span><textarea class="input ntm-ta" data-nt-desc placeholder="Context, problem, goal…">' + esc(d.desc) + '</textarea></div>' +
        '<div class="ntm-f"><span class="ntm-k">Acceptance criteria</span><textarea class="input ntm-ta" data-nt-acceptance placeholder="When is this done?">' + esc(d.acceptance) + '</textarea></div>' +
        (techy ? '<div class="ntm-f"><span class="ntm-k">Technical details</span><textarea class="input ntm-ta" data-nt-tech placeholder="Approach, design, risks…">' + esc(d.tech) + '</textarea></div>' : '') +
        '<div class="ntm-f"><span class="ntm-k row between">Attachments <button class="ntm-ai" data-nt-addatt>' + w.icon('upload', 12) + 'Add file</button></span>' + (d.attachments.length ? '<div class="tkt-atts">' + d.attachments.map(function (a, i) { return '<div class="tkt-att"><span style="flex:none">' + U.fileBadge(a.ext, 20) + '</span><span class="tkt-att__n">' + esc(a.name) + '</span><span class="tkt-att__m mono">' + esc(a.size) + '</span><button class="tkt-att__x" data-nt-rmatt="' + i + '">' + w.icon('x', 11) + '</button></div>'; }).join('') + '</div>' : '<p class="faint" style="font-size:var(--t-xs)">None yet.</p>') + '</div>' +
        '<p class="faint" style="font-size:var(--t-xs);line-height:1.5">Starts in <b class="strong">' + esc(orderedStages(wf)[0].name) + '</b> on the ' + esc(wf.name) + ' workflow.</p>' +
      '</div>';
    }
    U.modal({ eyebrow: 'ACT · NEW ' + (d.mode === 'bug' ? 'BUG' : 'TASK'), title: d.mode === 'bug' ? 'File a bug' : 'Create a task', body: body(),
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), U.el('<button class="btn btn--accent btn--pill" data-create>' + w.icon('check', 13) + 'Create</button>')],
      onMount: function (node, close) {
        /* Roomier popup: wider so the field grid + textareas breathe, and a flex
           column capped at the viewport so the whole form fits without scrolling
           on a normal screen — head + Create button stay pinned, body only
           scrolls as a last resort on short screens. */
        node.style.width = '720px'; node.style.maxWidth = 'calc(100vw - 40px)';
        node.style.display = 'flex'; node.style.flexDirection = 'column';
        node.style.maxHeight = 'calc(100vh - 40px)';
        var bodyEl = U.$('.modal__body', node);
        bodyEl.style.flex = '1 1 auto'; bodyEl.style.minHeight = '0'; bodyEl.style.overflow = 'auto';
        function rerender() { bodyEl.innerHTML = body(); wire(); }
        function wire() {
          U.$$('[data-mode]', node).forEach(function (b) { b.addEventListener('click', function () { d.mode = this.getAttribute('data-mode'); rerender(); }); });
          var ti = U.$('[data-nt-title]', node); if (ti) ti.addEventListener('input', function () { d.title = this.value; });
          var es = U.$('[data-nt-est]', node); if (es) es.addEventListener('change', function () { d.est = Math.max(1, parseInt(this.value) || d.est); });
          ['overview', 'desc', 'acceptance', 'tech'].forEach(function (k) { var e = U.$('[data-nt-' + k + ']', node); if (e) e.addEventListener('change', function () { d[k] = this.value; }); });
          var pw = U.$('[data-nt-wf]', node); if (pw) pw.addEventListener('click', function () { U.menu(this, m.workflows.map(function (w0) { return { label: w0.name, sub: (TYPE[w0.type] || TYPE.custom).short, dot: (TYPE[w0.type] || TYPE.custom).color, selected: w0.id === d.wf, onClick: function () { d.wf = w0.id; rerender(); } }; }).concat([{ sep: true }, { label: 'Customize workflows…', icon: 'settings', onClick: function () { close(); workflowManager(it.product, function () { renderDetail(U.$('#view'), it.id); }); } }])); });
          var psev = U.$('[data-nt-sev]', node); if (psev) psev.addEventListener('click', function () { U.menu(this, ['S1', 'S2', 'S3', 'S4'].map(function (s) { return { label: s + ' · ' + SEVLBL[s], dot: PRIO[SEV[s]].color, selected: s === d.severity, onClick: function () { d.severity = s; rerender(); } }; })); });
          var pp = U.$('[data-nt-parent]', node); if (pp) pp.addEventListener('click', function () { var items = [{ label: 'None', selected: !d.parent, onClick: function () { d.parent = null; rerender(); } }, { sep: true }]; m.tasks.forEach(function (o) { if (!o.canceled && !o.bug) items.push({ label: o.title, sub: o.id, selected: d.parent === o.id, onClick: function () { d.parent = o.id; rerender(); } }); }); U.menu(this, items, { search: true, placeholder: 'Under task…' }); });
          var pa = U.$('[data-nt-who]', node); if (pa) pa.addEventListener('click', function () { var wf = wfo(); U.menu(this, memberOpts(function (id) { d.who = id; rerender(); }, { m: m, type: d.mode === 'bug' ? 'bug' : wf.type, pri: d.pri, wf: wf.id }), { search: true }); });
          var pown = U.$('[data-nt-owner]', node); if (pown) pown.addEventListener('click', function () { U.menu(this, S.state.members.map(function (mem) { return { label: mem.name, sub: mem.role, avatar: mem.name, selected: mem.id === d.owner, onClick: function () { d.owner = mem.id; rerender(); } }; }), { search: true, placeholder: 'Set owner…' }); });
          var pdue = U.$('[data-nt-due]', node); if (pdue) pdue.addEventListener('click', function () { U.datePicker(this, { value: d.due, onPick: function (v) { d.due = v; rerender(); } }); });
          var pblk = U.$('[data-nt-blk]', node); if (pblk) pblk.addEventListener('click', function () { var items = [{ label: 'Nothing — not blocked', selected: !d.blockedBy.length, onClick: function () { d.blockedBy = []; rerender(); } }, { sep: true }]; m.tasks.forEach(function (o) { if (!o.canceled && o.id !== d.parent) items.push({ label: o.title, sub: o.id, icon: 'flag', selected: d.blockedBy.indexOf(o.id) > -1, onClick: function () { var i = d.blockedBy.indexOf(o.id); if (i > -1) d.blockedBy.splice(i, 1); else d.blockedBy.push(o.id); rerender(); } }); }); U.menu(this, items, { search: true, placeholder: 'Block on…' }); });
          var ppr = U.$('[data-nt-pri]', node); if (ppr) ppr.addEventListener('click', function () { U.menu(this, ['P1', 'P2', 'P3', 'P4'].map(function (p) { return { label: p + ' · ' + PRIO[p].label, dot: PRIO[p].color, selected: p === d.pri, onClick: function () { d.pri = p; rerender(); } }; })); });
          var ga = U.$('[data-nt-genai]', node); if (ga) ga.addEventListener('click', function () { d.overview = aiOverview({ title: d.title, typeLabel: (TYPE[wfo().type] || {}).label, wfName: wfo().name, initiative: it.name, product: it.product, bug: d.mode === 'bug' }); rerender(); });
          var ad = U.$('[data-nt-addatt]', node); if (ad) ad.addEventListener('click', function () { attachMenu(this, function (a) { d.attachments.push(a); rerender(); }); });
          U.$$('[data-nt-rmatt]', node).forEach(function (b) { b.addEventListener('click', function () { d.attachments.splice(+this.getAttribute('data-nt-rmatt'), 1); rerender(); }); });
        }
        wire();
        var cr = U.$('[data-create]', node); if (cr) cr.addEventListener('click', function () {
          var bug = d.mode === 'bug', wf = wfo();
          var t = mk({ id: nextId(m, prefixForType(bug ? 'bug' : wf.type)), title: d.title.trim() || (bug ? 'Untitled bug' : 'Untitled task'), wf: wf.id, stage: orderedStages(wf)[0].id, who: d.who, rep: d.owner || it.owner || d.who, pri: bug ? SEV[d.severity] : d.pri, severity: bug ? d.severity : null, est: d.est, due: d.due, bug: bug, parent: bug ? d.parent : null, desc: d.desc, acceptance: d.acceptance, tech: d.tech, overview: d.overview, attachments: d.attachments.slice() });
          t.blockedBy = (d.blockedBy || []).filter(function (b) { return b !== t.id; });
          if (bug && d.parent) { var p = findT(m, d.parent); if (p && p.blockedBy.indexOf(t.id) < 0) p.blockedBy.push(t.id); }
          m.tasks.push(t); close(); if (!bug) ACT.board = wf.id; ACT.open = t.id; renderDetail(U.$('#view'), it.id); U.toast(t.id + ' created', { kind: 'success' });
        });
      }
    });
  }

  /* ---- ADD SUB-TASK MODAL (minimal: heading + description + attachments, nothing else) ---- */
  function subtaskModal(it, parent) {
    var m = actModel(it);
    var d = { title: '', desc: '', attachments: [] };
    function body() {
      return '<div class="ntm">' +
        '<div class="ntm-f"><span class="ntm-k">Heading</span><input class="input" data-st-title placeholder="What needs doing?" value="' + esc(d.title) + '"></div>' +
        '<div class="ntm-f"><span class="ntm-k">Description</span><textarea class="input ntm-ta" data-st-desc placeholder="Add text…">' + esc(d.desc) + '</textarea></div>' +
        '<div class="ntm-f"><span class="ntm-k row between">Attachments <button class="ntm-ai" data-st-addatt>' + w.icon('upload', 12) + 'Add attachment</button></span>' + (d.attachments.length ? '<div class="tkt-atts">' + d.attachments.map(function (a, i) { return '<div class="tkt-att"><span style="flex:none">' + U.fileBadge(a.ext, 20) + '</span><span class="tkt-att__n">' + esc(a.name) + '</span><span class="tkt-att__m mono">' + esc(a.size) + '</span><button class="tkt-att__x" data-st-rmatt="' + i + '">' + w.icon('x', 11) + '</button></div>'; }).join('') + '</div>' : '<p class="faint" style="font-size:var(--t-xs)">None yet.</p>') + '</div>' +
      '</div>';
    }
    U.modal({ eyebrow: 'ACT · NEW SUB-TASK', title: 'Add a sub-task', body: body(),
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), U.el('<button class="btn btn--accent btn--pill" data-create>' + w.icon('check', 13) + 'Add sub-task</button>')],
      onMount: function (node, close) {
        node.style.width = '520px'; node.style.maxWidth = 'calc(100vw - 40px)';
        var bodyEl = U.$('.modal__body', node);
        function rerender() { bodyEl.innerHTML = body(); wire(); }
        function wire() {
          var ti = U.$('[data-st-title]', node); if (ti) ti.addEventListener('input', function () { d.title = this.value; });
          var de = U.$('[data-st-desc]', node); if (de) de.addEventListener('change', function () { d.desc = this.value; });
          var ad = U.$('[data-st-addatt]', node); if (ad) ad.addEventListener('click', function () { attachMenu(this, function (a) { d.attachments.push(a); rerender(); }); });
          U.$$('[data-st-rmatt]', node).forEach(function (b) { b.addEventListener('click', function () { d.attachments.splice(+this.getAttribute('data-st-rmatt'), 1); rerender(); }); });
        }
        wire();
        var tf = U.$('[data-st-title]', node); if (tf) tf.focus();
        var cr = U.$('[data-create]', node); if (cr) cr.addEventListener('click', function () {
          var titleEl = U.$('[data-st-title]', node), descEl = U.$('[data-st-desc]', node);
          var title = (titleEl ? titleEl.value : d.title).trim(), desc = descEl ? descEl.value : d.desc;
          var wf = wfOf(m, parent);
          var s = mk({ id: nextId(m, prefixForType(wf.type)), title: title || 'New sub-task', wf: wf.id, stage: orderedStages(wf)[0].id, who: ME, rep: ME, pri: parent.pri, est: 4, parent: parent.id, sub: true, desc: desc, attachments: d.attachments.slice() });
          m.tasks.push(s); close(); ACT.open = s.id; renderDetail(U.$('#view'), it.id); U.toast(s.id + ' sub-task created — visible to all', { kind: 'accent' });
        });
      }
    });
  }

  /* ---- WORKFLOW MANAGER (product-scoped; branching) ---- */
  function usedCount(product, wfid) { var n = 0; S.state.initiatives.forEach(function (it) { if ((it.product || '_') === product && it._act && it._act.tasks) it._act.tasks.forEach(function (t) { if (t.wf === wfid && !t.canceled) n++; }); }); return n; }
  function reassignStage(product, wfid, from, to) { S.state.initiatives.forEach(function (it) { if ((it.product || '_') === product && it._act && it._act.tasks) it._act.tasks.forEach(function (t) { if (t.wf === wfid && t.stage === from) t.stage = to; }); }); }
  function wfmBody(product) {
    var wfs = productWorkflows(product);
    return '<p class="wfm__intro">Workflows for <b class="strong">' + esc(product) + '</b> — every initiative in this product runs on them. Build each flow visually: <b class="strong">drag a state</b> to move it, <b class="strong">drag the ● handle</b> on its right edge onto another state to connect them, and <b class="strong">click a line</b> to remove it. A state can branch to multiple next states.</p>' +
      '<div class="wfm-list">' + wfs.map(function (wf) {
        var used = usedCount(product, wf.id);
        return '<div class="wfm-row">' +
          '<div class="wfm-row__h"><span class="wfm-ic">' + w.icon(wf.icon || 'node', 16) + '</span><input class="wfm-name" data-wf-name="' + wf.id + '" value="' + esc(wf.name) + '">' +
            '<span class="wfm-type">' + ['tech', 'design', 'nontech', 'bug', 'custom'].map(function (tk) { return '<button class="' + (wf.type === tk ? 'is-on' : '') + '" data-wf-type="' + wf.id + '" data-type="' + tk + '">' + TYPE[tk].short + '</button>'; }).join('') + '</span>' +
            '<span class="faint mono" style="font-size:10px;white-space:nowrap">' + used + ' task' + (used === 1 ? '' : 's') + '</span>' +
            '<span class="wfm-row__acts"><button class="btn btn--icon btn--ghost btn--sm" data-wf-dup="' + wf.id + '" title="Duplicate">' + w.icon('copy', 13) + '</button><button class="btn btn--icon btn--ghost btn--sm" data-wf-del="' + wf.id + '" title="Delete">' + w.icon('trash', 13) + '</button></span></div>' +
          '<div class="wfm-canvas" data-wfc="' + wf.id + '"></div>' +
        '</div>';
      }).join('') + '</div>' +
      '<div class="wfm-foot"><button class="btn btn--sm" data-wf-tpl>' + w.icon('plus', 13) + 'Add from template' + w.icon('chevDown', 10) + '</button><button class="btn btn--sm" data-wf-new>' + w.icon('plus', 13) + 'New blank workflow</button></div>';
  }

  /* ---------- interactive node-graph editor for ONE workflow (drag to move, drag handle to connect) ---------- */
  var WFC_NW = 152, WFC_NH = 46, WFC_PAD = 18;
  function seedLayout(wf) {
    if (!wf.stages.some(function (s) { return s.x == null || s.y == null; })) return;
    var rank = wfRanks(wf), cols = {}, GX = 78, GY = 22;
    wf.stages.forEach(function (s) { var r = rank[s.id] || 0; (cols[r] = cols[r] || []).push(s); });
    Object.keys(cols).map(Number).sort(function (a, b) { return a - b; }).forEach(function (r, ci) {
      cols[r].forEach(function (s, ri) { if (s.x == null) s.x = WFC_PAD + ci * (WFC_NW + GX); if (s.y == null) s.y = WFC_PAD + ri * (WFC_NH + GY); });
    });
    wf.stages.forEach(function (s, i) { if (s.x == null) s.x = WFC_PAD + i * 26; if (s.y == null) s.y = WFC_PAD + i * 26; });
  }
  function mountFlowEditor(host, wf, product, onChange) {
    var NW = WFC_NW, NH = WFC_NH, PAD = WFC_PAD, MID = 'wfc' + (++FDID);
    seedLayout(wf);
    host.innerHTML =
      '<button class="wfc-add" type="button">' + w.icon('plus', 12) + 'Add state</button>' +
      '<svg class="wfc-svg"><defs><marker id="' + MID + '" markerWidth="9" markerHeight="9" refX="8" refY="4" orient="auto"><path d="M0 0L9 4L0 8z" class="fd-head"/></marker></defs><g class="wfc-links"></g><path class="wfc-temp" style="display:none"></path></svg>' +
      '<div class="wfc-nodes"></div>';
    var svg = U.$('.wfc-svg', host), linksG = U.$('.wfc-links', host), temp = U.$('.wfc-temp', host), nodesEl = U.$('.wfc-nodes', host);
    function st(id) { return wf.stages.find(function (x) { return x.id === id; }); }
    function pOut(s) { return { x: s.x + NW, y: s.y + NH / 2 }; }
    function pIn(s) { return { x: s.x, y: s.y + NH / 2 }; }
    function curve(a, b) { var mx = (a.x + b.x) / 2; return 'M' + a.x + ' ' + a.y + ' C' + mx + ' ' + a.y + ' ' + mx + ' ' + b.y + ' ' + b.x + ' ' + b.y; }
    function relPt(e) { var r = host.getBoundingClientRect(); return { x: e.clientX - r.left + host.scrollLeft, y: e.clientY - r.top + host.scrollTop }; }
    function size() {
      var mX = 0, mY = 0; wf.stages.forEach(function (s) { mX = Math.max(mX, s.x + NW); mY = Math.max(mY, s.y + NH); });
      var W = mX + PAD, H = Math.max(190, mY + PAD);
      svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      nodesEl.style.width = W + 'px'; nodesEl.style.height = H + 'px';
    }
    function drawLinks() {
      var h = '';
      wf.stages.forEach(function (s) { (s.next || []).forEach(function (n) { var t = st(n); if (!t) return; var d = curve(pOut(s), pIn(t)); h += '<path class="wfc-link" d="' + d + '" marker-end="url(#' + MID + ')"></path><path class="wfc-link-hit" data-link="' + s.id + '|' + n + '" d="' + d + '"><title>Click to remove</title></path>'; }); });
      linksG.innerHTML = h;
      U.$$('.wfc-link-hit', linksG).forEach(function (p) { p.addEventListener('click', function () { var q = this.getAttribute('data-link').split('|'), s = st(q[0]); if (s) { s.next = (s.next || []).filter(function (x) { return x !== q[1]; }); refresh(); } }); });
    }
    function nodeHTML(s) {
      return '<div class="wfc-node" data-node="' + s.id + '" style="left:' + s.x + 'px;top:' + s.y + 'px;width:' + NW + 'px;height:' + NH + 'px">' +
        '<button class="wfc-node__dot" data-ndot="' + s.id + '" style="background:' + CAT[s.cat] + '" title="State type"></button>' +
        '<input class="wfc-node__name" data-nname="' + s.id + '" value="' + esc(s.name) + '">' +
        '<button class="wfc-node__del" data-ndel="' + s.id + '" title="Remove state">' + w.icon('x', 12) + '</button>' +
        '<span class="wfc-port wfc-port--in"></span>' +
        '<span class="wfc-port wfc-port--out" data-nout="' + s.id + '" title="Drag to connect"></span>' +
      '</div>';
    }
    function drawNodes() { nodesEl.innerHTML = wf.stages.map(nodeHTML).join(''); wireNodes(); }
    function refresh() { size(); drawNodes(); drawLinks(); if (onChange) onChange(); }
    function wireNodes() {
      U.$$('[data-nname]', nodesEl).forEach(function (inp) {
        inp.addEventListener('mousedown', function (e) { e.stopPropagation(); });
        inp.addEventListener('change', function () { var s = st(this.getAttribute('data-nname')); if (s) { s.name = this.value.trim() || s.name; if (onChange) onChange(); } });
      });
      U.$$('[data-ndot]', nodesEl).forEach(function (b) { b.addEventListener('mousedown', function (e) { e.stopPropagation(); }); b.addEventListener('click', function (e) { e.stopPropagation(); var s = st(this.getAttribute('data-ndot')); if (!s) return; U.menu(this, ['todo', 'active', 'done'].map(function (cc) { return { label: cc.charAt(0).toUpperCase() + cc.slice(1), dot: CAT[cc], selected: s.cat === cc, onClick: function () { s.cat = cc; refresh(); } }; })); }); });
      U.$$('[data-ndel]', nodesEl).forEach(function (b) { b.addEventListener('mousedown', function (e) { e.stopPropagation(); }); b.addEventListener('click', function (e) { e.stopPropagation(); var id = this.getAttribute('data-ndel'); if (wf.stages.length <= 2) { U.toast('A workflow needs at least 2 states'); return; } var idx = wf.stages.findIndex(function (x) { return x.id === id; }); var to = wf.stages[idx - 1] || wf.stages[idx + 1]; reassignStage(product, wf.id, id, to.id); wf.stages.forEach(function (x) { x.next = (x.next || []).filter(function (n) { return n !== id; }); }); wf.stages.splice(idx, 1); refresh(); }); });
      U.$$('.wfc-node', nodesEl).forEach(function (el) { el.addEventListener('mousedown', function (e) { if (e.target.closest('.wfc-port, .wfc-node__del, .wfc-node__name, .wfc-node__dot')) return; nodeDrag(el, st(el.getAttribute('data-node')), e); }); });
      U.$$('[data-nout]', nodesEl).forEach(function (port) { port.addEventListener('mousedown', function (e) { e.preventDefault(); e.stopPropagation(); connectDrag(st(this.getAttribute('data-nout')), e); }); });
    }
    function nodeDrag(el, s, e) {
      if (!s) return; e.preventDefault();
      var start = relPt(e), ox = s.x, oy = s.y;
      el.classList.add('is-drag');
      function mm(ev) { var p = relPt(ev); s.x = Math.max(0, ox + (p.x - start.x)); s.y = Math.max(0, oy + (p.y - start.y)); el.style.left = s.x + 'px'; el.style.top = s.y + 'px'; drawLinks(); }
      function mu() { document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu); el.classList.remove('is-drag'); size(); }
      document.addEventListener('mousemove', mm); document.addEventListener('mouseup', mu);
    }
    function connectDrag(s, e) {
      if (!s) return; var a = pOut(s); temp.style.display = '';
      function mm(ev) { temp.setAttribute('d', curve(a, relPt(ev))); }
      function mu(ev) {
        document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu);
        temp.style.display = 'none'; temp.removeAttribute('d');
        var el = document.elementFromPoint(ev.clientX, ev.clientY), node = el && el.closest && el.closest('.wfc-node');
        if (node) { var tid = node.getAttribute('data-node'); if (tid && tid !== s.id) { s.next = s.next || []; if (s.next.indexOf(tid) < 0) { s.next.push(tid); refresh(); return; } } }
      }
      document.addEventListener('mousemove', mm); document.addEventListener('mouseup', mu);
    }
    U.$('.wfc-add', host).addEventListener('click', function () { var ny = PAD; wf.stages.forEach(function (s) { ny = Math.max(ny, s.y + NH + 16); }); var ns = stg(newSid(), 'New state', 'active'); ns.x = PAD; ns.y = ny; wf.stages.push(ns); refresh(); host.scrollTop = host.scrollHeight; });
    size(); drawNodes(); drawLinks();
  }

  /* reusable inline workflow editor — used by the modal below AND by product Settings → Workflows */
  w.actWorkflowEditor = function (host, product, onChange) {
        product = product || '_';
        var wfs = productWorkflows(product);
        function wfg(id) { return wfs.find(function (x) { return x.id === id; }); }
        function stOf(wf, sid) { return wf && wf.stages.find(function (x) { return x.id === sid; }); }
        function commit() { host.innerHTML = wfmBody(product); wire(); if (onChange) onChange(); }
        function wire() {
          U.$$('[data-wf-name]', host).forEach(function (inp) { inp.addEventListener('change', function () { var wf = wfg(this.getAttribute('data-wf-name')); if (wf) { wf.name = this.value.trim() || wf.name; commit(); } }); });
          U.$$('[data-wf-type]', host).forEach(function (b) { b.addEventListener('click', function () { var wf = wfg(this.getAttribute('data-wf-type')); if (wf) { wf.type = this.getAttribute('data-type'); commit(); } }); });
          U.$$('[data-wfc]', host).forEach(function (el) { var wf = wfg(el.getAttribute('data-wfc')); if (wf) mountFlowEditor(el, wf, product, function () { if (onChange) onChange(); }); });
          U.$$('[data-wf-dup]', host).forEach(function (b) { b.addEventListener('click', function () { var wf = wfg(this.getAttribute('data-wf-dup')), map = {}; var copy = { id: newWfId(wfs), name: wf.name + ' copy', type: wf.type, icon: wf.icon, desc: wf.desc, stages: wf.stages.map(function (s) { var ns = stg(newSid(), s.name, s.cat); ns.x = (s.x != null ? s.x + 18 : null); ns.y = (s.y != null ? s.y + 18 : null); map[s.id] = ns.id; return ns; }) }; copy.stages.forEach(function (ns, i) { ns.next = (wf.stages[i].next || []).map(function (n) { return map[n]; }).filter(Boolean); }); wfs.push(copy); commit(); }); });
          U.$$('[data-wf-del]', host).forEach(function (b) { b.addEventListener('click', function () { var id = this.getAttribute('data-wf-del'); if (wfs.length <= 1) { U.toast('Keep at least one workflow'); return; } var u = usedCount(product, id); if (u) { U.toast(u + ' task' + (u === 1 ? '' : 's') + ' use this — move them first', { kind: 'danger' }); return; } var i = wfs.findIndex(function (x) { return x.id === id; }); wfs.splice(i, 1); commit(); }); });
          var tpl = U.$('[data-wf-tpl]', host); if (tpl) tpl.addEventListener('click', function () { U.menu(this, templateLibrary().map(function (tp) { return { label: tp.name, sub: (TYPE[tp.type] || TYPE.custom).short, icon: tp.icon, onClick: function () { var map = {}; var nw = { id: newWfId(wfs), name: tp.name, type: tp.type, icon: tp.icon, desc: tp.desc, stages: tp.stages.map(function (s) { var ns = stg(newSid(), s.name, s.cat); map[s.id] = ns.id; return ns; }) }; nw.stages.forEach(function (ns, i) { ns.next = (tp.stages[i].next || []).map(function (n) { return map[n]; }).filter(Boolean); }); wfs.push(nw); U.toast(tp.name + ' added', { kind: 'success' }); commit(); } }; })); });
          var nb = U.$('[data-wf-new]', host); if (nb) nb.addEventListener('click', function () { var a = stg(newSid(), 'To Do', 'todo'), b2 = stg(newSid(), 'In Progress', 'active'), c = stg(newSid(), 'Done', 'done'); a.next = [b2.id]; b2.next = [c.id]; wfs.push({ id: newWfId(wfs), name: 'Custom workflow', type: 'custom', icon: 'node', desc: 'A custom flow.', stages: [a, b2, c] }); commit(); });
        }
        commit();
  };
  function workflowManager(product, onChange) {
    U.modal({ eyebrow: 'PRODUCT · WORKFLOWS', title: 'Workflows · ' + (product || '_'), body: '<div data-wfm></div>',
      foot: [U.el('<button class="btn btn--accent btn--pill" data-close>Done</button>')],
      onMount: function (node) { node.style.width = '820px'; node.style.maxWidth = '95vw'; w.actWorkflowEditor(U.$('[data-wfm]', node), product, onChange); }
    });
  }

  /* product-page hooks */
  w.actWorkflowsHtml = function (product) { var wfs = productWorkflows(product); return '<div class="pwf-list">' + wfs.map(function (wf) { return '<div class="pwf-card"><div class="pwf-card__h"><span class="wfm-ic">' + w.icon(wf.icon || 'node', 15) + '</span><span class="pwf-card__n">' + esc(wf.name) + '</span>' + typeChip(wf.type) + '<span class="grow"></span><span class="faint mono" style="font-size:10px">' + wf.stages.length + ' states</span></div><div class="pwf-card__d">' + flowDiagram(wf) + '</div></div>'; }).join('') + '</div>'; };
  w.actWorkflowCount = function (product) { return productWorkflows(product).length; };
  w.openProductWorkflows = function (product, onChange) { workflowManager(product, onChange); };
  /* inline "Templates" sub-page for product Settings → Workflows */
  w.actWorkflowTemplates = function (host, product, onChange) {
    product = product || '_';
    var wfs = productWorkflows(product), TPL = templateLibrary();
    function add(tp) {
      var map = {}, nw = { id: newWfId(wfs), name: tp.name, type: tp.type, icon: tp.icon, desc: tp.desc, stages: tp.stages.map(function (s) { var ns = stg(newSid(), s.name, s.cat); map[s.id] = ns.id; return ns; }) };
      nw.stages.forEach(function (ns, i) { ns.next = (tp.stages[i].next || []).map(function (n) { return map[n]; }).filter(Boolean); });
      wfs.push(nw); U.toast(tp.name + ' added to ' + product, { kind: 'success' }); if (onChange) onChange();
    }
    host.innerHTML = '<p class="wfm__intro">Starter workflows you can drop into <b class="strong">' + esc(product) + '</b> — each is copied in as a fully editable flow.</p>' +
      '<div class="pwf-list">' + TPL.map(function (tp, i) {
        return '<div class="pwf-card"><div class="pwf-card__h"><span class="wfm-ic">' + w.icon(tp.icon || 'node', 15) + '</span><span class="pwf-card__n">' + esc(tp.name) + '</span>' + typeChip(tp.type) + '<span class="grow"></span><button class="btn btn--sm" data-tpl-add="' + i + '">' + w.icon('plus', 12) + 'Add</button></div>' +
          '<p class="faint" style="font-size:var(--t-xs);margin:8px 0 2px;line-height:1.5">' + esc(tp.desc) + '</p>' +
          '<div class="pwf-card__d">' + flowDiagram(tp) + '</div></div>';
      }).join('') + '</div>';
    U.$$('[data-tpl-add]', host).forEach(function (b) { b.addEventListener('click', function () { add(TPL[+this.getAttribute('data-tpl-add')]); }); });
  };
  /* inline "Official" sub-page — company-published workflows for product Settings → Workflows */
  w.actWorkflowOfficial = function (host, product, onChange) {
    product = product || '_';
    var wfs = productWorkflows(product), LIB = officialWorkflows();
    var company = (S.state && S.state.workspace) || 'your company';
    function add(tp) {
      var map = {}, nw = { id: newWfId(wfs), name: tp.name, type: tp.type, icon: tp.icon, desc: tp.desc, stages: tp.stages.map(function (s) { var ns = stg(newSid(), s.name, s.cat); map[s.id] = ns.id; return ns; }) };
      nw.stages.forEach(function (ns, i) { ns.next = (tp.stages[i].next || []).map(function (n) { return map[n]; }).filter(Boolean); });
      wfs.push(nw); U.toast(tp.name + ' adopted in ' + product, { kind: 'success' }); if (onChange) onChange();
    }
    host.innerHTML = '<p class="wfm__intro">Workflows <b class="strong">officially published by ' + esc(company) + '</b> — vetted, company-standard flows any team can adopt as-is. Add one and it becomes a fully editable copy in this product.</p>' +
      '<div class="pwf-list">' + LIB.map(function (tp, i) {
        return '<div class="pwf-card pwf-card--official"><div class="pwf-card__h"><span class="wfm-ic">' + w.icon(tp.icon || 'node', 15) + '</span><span class="pwf-card__n">' + esc(tp.name) + '</span><span class="wfo-badge">' + w.icon('check', 10) + 'Official</span><span class="grow"></span><button class="btn btn--sm" data-off-add="' + i + '">' + w.icon('plus', 12) + 'Use</button></div>' +
          '<p class="faint" style="font-size:var(--t-xs);margin:8px 0 2px;line-height:1.5">' + esc(tp.desc) + '</p>' +
          '<div class="pwf-card__d">' + flowDiagram(tp) + '</div></div>';
      }).join('') + '</div>';
    U.$$('[data-off-add]', host).forEach(function (b) { b.addEventListener('click', function () { add(LIB[+this.getAttribute('data-off-add')]); }); });
  };

  /* ============================== WIRING ============================== */
  PANEWIRE.Act = function (box, it) {
    if (ACT.open) { wireTicket(box, it); return; }
    var m = actModel(it);
    function rr() { renderDetail(U.$('#view'), it.id); }
    function repaint() { box.innerHTML = paneAct(it); PANEWIRE.Act(box, it); }
    function openWF() { workflowManager(it.product, function () { renderDetail(U.$('#view'), it.id); }); }
    U.$$('[data-view]', box).forEach(function (b) { b.addEventListener('click', function () { ACT.view = this.getAttribute('data-view'); repaint(); }); });
    U.$$('[data-kpi]', box).forEach(function (b) { b.addEventListener('click', function () {
      var k = this.getAttribute('data-kpi'), nm = (k === 'total' || ACT.f.metric === k) ? '' : k;
      ACT.view = 'list'; ACT.f = { wf: '', who: '', pri: '', metric: nm }; ACT.q = ''; repaint();
    }); });
    U.$$('[data-filter]', box).forEach(function (b) { b.addEventListener('click', function () {
      var key = this.getAttribute('data-filter');
      if (key === 'metric') {
        var om = [{ label: 'All tasks', selected: !ACT.f.metric, onClick: function () { ACT.f.metric = ''; repaint(); } }, { sep: true }];
        ['active', 'blocked', 'bugs', 'done'].forEach(function (mk2) { om.push({ label: METRICS[mk2].label, selected: ACT.f.metric === mk2, onClick: function () { ACT.f.metric = mk2; repaint(); } }); });
        U.menu(this, om); return;
      }
      if (key === 'wf') {
        var opts;
        if (ACT.view === 'board') { opts = m.workflows.map(function (w0) { var n = m.tasks.filter(function (t) { return !t.canceled && !t.sub && t.wf === w0.id; }).length; return { label: w0.name, sub: n + '', dot: (TYPE[w0.type] || TYPE.custom).color, selected: ACT.board === w0.id, onClick: function () { ACT.board = w0.id; repaint(); } }; }); }
        else { opts = [{ label: 'All workflows', selected: !ACT.f.wf, onClick: function () { ACT.f.wf = ''; repaint(); } }, { sep: true }].concat(m.workflows.map(function (w0) { var n = m.tasks.filter(function (t) { return !t.canceled && !t.sub && t.wf === w0.id; }).length; return { label: w0.name, sub: n + '', dot: (TYPE[w0.type] || TYPE.custom).color, selected: ACT.f.wf === w0.id, onClick: function () { ACT.f.wf = w0.id; repaint(); } }; })); }
        opts.push({ sep: true }); opts.push({ label: 'Customize workflows…', icon: 'settings', onClick: openWF });
        U.menu(this, opts); return;
      }
      var o2 = [{ label: 'All ' + (key === 'who' ? 'assignees' : 'priorities'), selected: !ACT.f[key], onClick: function () { ACT.f[key] = ''; repaint(); } }, { sep: true }];
      if (key === 'who') TEAM.forEach(function (id) { o2.push({ label: memName(id), avatar: memName(id), selected: ACT.f.who === id, onClick: function () { ACT.f.who = id; repaint(); } }); });
      else ['P1', 'P2', 'P3', 'P4'].forEach(function (p) { o2.push({ label: p + ' · ' + PRIO[p].label, dot: PRIO[p].color, selected: ACT.f.pri === p, onClick: function () { ACT.f.pri = p; repaint(); } }); });
      U.menu(this, o2, key === 'who' ? { search: true } : {});
    }); });
    var gb = U.$('[data-group]', box); if (gb) gb.addEventListener('click', function () { U.menu(this, Object.keys(GROUPS).map(function (k) { return { label: GROUPS[k], selected: ACT.group === k, onClick: function () { ACT.group = k; repaint(); } }; })); });
    var fc = U.$('[data-fclear]', box); if (fc) fc.addEventListener('click', function () { ACT.f = { wf: '', who: '', pri: '', metric: '' }; ACT.q = ''; repaint(); });
    var si = U.$('[data-search]', box); if (si) si.addEventListener('input', function () { ACT.q = this.value; var b = U.$('[data-actbody]', box); if (b) { b.innerHTML = ACT.view === 'list' ? listView(it, m) : ACT.view === 'table' ? tableView(it, m) : boardView(it, m); bindBody(); } });
    var ntb = U.$('[data-newtask]', box); if (ntb) ntb.addEventListener('click', function () { createModal(it, { mode: 'task' }); });
    var nbb = U.$('[data-newbug]', box); if (nbb) nbb.addEventListener('click', function () { createModal(it, { mode: 'bug' }); });
    var sh = U.$('[data-ship]', box); if (sh) sh.addEventListener('click', function () { U.toast('🚀 Shipped — launch created from this initiative', { kind: 'success' }); });
    function quickAdd(stageId) { var sel = wfById(m, ACT.board) || m.workflows[0]; var t = mk({ id: nextId(m, prefixForType(sel.type)), title: 'New task', wf: sel.id, stage: stageId, who: it.owner || 'al', rep: it.owner || 'al', pri: 'P3', est: 8 }); m.tasks.push(t); ACT.open = t.id; rr(); U.toast(t.id + ' created — add the details', { kind: 'accent' }); }
    function bindBody() {
      var gw = U.$('[data-gowf]', box); if (gw) gw.addEventListener('click', openWF);
      U.$$('[data-open]', box).forEach(function (r) { r.addEventListener('click', function () { ACT.open = this.getAttribute('data-open'); rr(); }); });
      U.$$('[data-addcard]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); quickAdd(this.getAttribute('data-addcard')); }); });
      var dragId = null;
      U.$$('[data-card]', box).forEach(function (cardEl) {
        cardEl.addEventListener('click', function (e) { if (e.target.closest('button')) return; ACT.open = this.getAttribute('data-card'); rr(); });
        cardEl.addEventListener('dragstart', function (e) { dragId = this.getAttribute('data-card'); this.classList.add('is-drag'); try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; } catch (_) {} });
        cardEl.addEventListener('dragend', function () { this.classList.remove('is-drag'); dragId = null; U.$$('.kb-col__body.is-over', box).forEach(function (z) { z.classList.remove('is-over'); }); });
      });
      U.$$('[data-drop]', box).forEach(function (zone) {
        zone.addEventListener('dragover', function (e) { e.preventDefault(); try { e.dataTransfer.dropEffect = 'move'; } catch (_) {} this.classList.add('is-over'); });
        zone.addEventListener('dragleave', function () { this.classList.remove('is-over'); });
        zone.addEventListener('drop', function (e) { e.preventDefault(); this.classList.remove('is-over'); var sid = this.getAttribute('data-drop'); var t = dragId && findT(m, dragId); if (t && t.stage !== sid) { setStage(m, t, sid); U.toast(t.id + ' → ' + stageOf(m, t).name, { kind: 'success' }); repaint(); } });
      });
    }
    bindBody();
  };

  function wireTicket(box, it) {
    var m = actModel(it), t = findT(m, ACT.open);
    if (!t) { ACT.open = null; renderDetail(U.$('#view'), it.id); return; }
    function rr() { renderDetail(U.$('#view'), it.id); }
    function on(sel, ev, fn) { var e = U.$(sel, box); if (e) e.addEventListener(ev, fn); }
    on('[data-back]', 'click', function () { ACT.open = null; rr(); });
    on('[data-title]', 'change', function () { t.title = this.value.trim() || t.title; U.toast('Renamed'); });
    U.$$('[data-rich]', box).forEach(function (e) { e.addEventListener('change', function () { t[this.getAttribute('data-rich')] = this.value; }); });
    on('[data-genai]', 'click', function () { t.overview = aiOverview({ title: t.title, typeLabel: (TYPE[typeOf(m, t)] || {}).label, wfName: wfOf(m, t).name, initiative: it.name, product: it.product, bug: t.bug }); U.toast('AI overview generated', { kind: 'accent' }); rr(); });
    on('[data-stagemenu]', 'click', function () { U.menu(this, stagesOf(m, t).map(function (s) { return { label: s.name, dot: CAT[s.cat], selected: s.id === t.stage, onClick: function () { setStage(m, t, s.id); U.toast(t.id + ' → ' + s.name, { kind: 'success' }); rr(); } }; })); });
    on('[data-advance]', 'click', function () { var nx = nextStages(wfOf(m, t), t.stage); if (!nx.length) return; if (nx.length === 1) { setStage(m, t, nx[0].id); U.toast(t.id + ' → ' + nx[0].name, { kind: 'success' }); rr(); } else { U.menu(this, nx.map(function (s) { return { label: 'Move to ' + s.name, dot: CAT[s.cat], onClick: function () { setStage(m, t, s.id); U.toast(t.id + ' → ' + s.name, { kind: 'success' }); rr(); } }; })); } });
    on('[data-assign]', 'click', function () { U.menu(this, memberOpts(function (id) { t.who = id; U.toast('Assigned to ' + memName(id).split(' ')[0], { kind: 'accent' }); rr(); }, { m: m, type: t.bug ? 'bug' : typeOf(m, t), pri: t.pri, wf: t.wf }), { search: true }); });
    on('[data-wfmenu]', 'click', function () { var items = m.workflows.map(function (w0) { return { label: w0.name, sub: (TYPE[w0.type] || TYPE.custom).short, dot: (TYPE[w0.type] || TYPE.custom).color, selected: w0.id === t.wf, onClick: function () { t.wf = w0.id; if (!w0.stages.find(function (s) { return s.id === t.stage; })) t.stage = orderedStages(w0)[0].id; U.toast('Moved to ' + w0.name, { kind: 'accent' }); rr(); } }; }); items.push({ sep: true }); items.push({ label: 'Customize workflows…', icon: 'settings', onClick: function () { workflowManager(it.product, rr); } }); U.menu(this, items); });
    on('[data-primenu]', 'click', function () { U.menu(this, ['P1', 'P2', 'P3', 'P4'].map(function (p) { return { label: p + ' · ' + PRIO[p].label, dot: PRIO[p].color, selected: p === t.pri, onClick: function () { t.pri = p; rr(); } }; })); });
    on('[data-est]', 'change', function () { t.est = Math.max(1, parseInt(this.value) || t.est); U.toast('Estimate updated'); rr(); });
    on('[data-due]', 'click', function () { U.datePicker(this, { value: t.due, onPick: function (v) { t.due = v; U.toast(v ? 'Due ' + v : 'Due date cleared', { kind: v ? 'accent' : undefined }); rr(); } }); });
    on('[data-blockmenu]', 'click', function () { var items = [{ label: 'None — clear blockers', selected: !(t.blockedBy || []).length, onClick: function () { t.blockedBy = []; U.toast('Blockers cleared'); rr(); } }, { sep: true }]; m.tasks.forEach(function (o) { if (o.id !== t.id && !o.canceled) items.push({ label: o.title, sub: o.id, selected: (t.blockedBy || []).indexOf(o.id) > -1, icon: 'flag', onClick: function () { t.blockedBy = [o.id]; U.toast('Blocked by ' + o.id, { kind: 'accent' }); rr(); } }); }); U.menu(this, items, { search: true, placeholder: 'Block on…' }); });
    on('[data-labels]', 'click', function () { var items = ['checkout', 'caching', 'mobile', 'billing', 'infra', 'copy', 'a11y'].map(function (l) { return { label: l, selected: (t.labels || []).indexOf(l) > -1, onClick: function () { t.labels = t.labels || []; var i = t.labels.indexOf(l); if (i > -1) t.labels.splice(i, 1); else t.labels.push(l); rr(); } }; }); U.menu(this, items, { search: true, placeholder: 'Toggle label…' }); });
    /* attachments */
    var ab = U.$('[data-addatt]', box); if (ab) ab.addEventListener('click', function () { attachMenu(this, function (a) { t.attachments = t.attachments || []; t.attachments.push(a); U.toast('Attached ' + a.name, { kind: 'accent' }); rr(); }); });
    U.$$('[data-att]', box).forEach(function (el) { el.addEventListener('click', function () { var a = t.attachments[+this.getAttribute('data-att')]; if (a) U.fileViewer({ name: a.name, ext: a.ext, size: a.size, by: a.by ? memName(a.by) : '' }); }); });
    /* development auto-routing */
    U.$$('[data-dev]', box).forEach(function (db) { db.addEventListener('click', function () {
      var ev = this.getAttribute('data-dev'), ord = orderedStages(wfOf(m, t));
      if (ev === 'branch') { t.branch = slug(t.id, t.title); setStageIdx(m, t, 1); U.toast('Branch linked · push detected → ' + stageOf(m, t).name, { kind: 'accent' }); }
      else if (ev === 'pr') { if (!t.branch) t.branch = slug(t.id, t.title); t.pr = { num: 1200 + idNum(t.id), state: 'open' }; setStageIdx(m, t, 2); U.toast('PR #' + t.pr.num + ' opened → ' + stageOf(m, t).name, { kind: 'accent' }); }
      else if (ev === 'merge') { t.pr.state = 'merged'; setStageIdx(m, t, ord.length - 2); U.toast('Merged · CI + Sentry green → ' + stageOf(m, t).name + ' (verify)', { kind: 'success' }); }
      else if (ev === 'pass') { setStageIdx(m, t, ord.length - 1); U.toast(t.id + ' verified → ' + stageOf(m, t).name, { kind: 'success' }); }
      else if (ev === 'fail') { var b = fileBug(it, t); setStageIdx(m, t, ord.length - 2); U.toast('QA failed · bug ' + b.id + ' auto-filed → bounced to ' + stageOf(m, t).name, { kind: 'danger' }); ACT.open = b.id; }
      rr();
    }); });
    on('[data-copybranch]', 'click', function () { var v = this.getAttribute('data-copybranch'); try { navigator.clipboard.writeText(v); } catch (_) {} U.toast('Copied ' + v); });
    /* sub-tasks + bugs */
    on('[data-addsub]', 'click', function () { if (t.who !== ME) { U.toast('Only the assignee can add sub-tasks'); return; } subtaskModal(it, t); });
    on('[data-filebug]', 'click', function () { createModal(it, { mode: 'bug', parent: t.id }); });
    on('[data-cancel]', 'click', function () { t.canceled = true; U.toast(t.id + ' canceled'); ACT.open = t.parent || null; rr(); });
    on('[data-reopen]', 'click', function () { t.canceled = false; if (isDone(m, t)) t.stage = orderedStages(wfOf(m, t))[0].id; U.toast(t.id + ' reopened', { kind: 'accent' }); rr(); });
    U.$$('[data-open]', box).forEach(function (r) { r.addEventListener('click', function () { ACT.open = this.getAttribute('data-open'); rr(); }); });
    var cmt = U.$('[data-comment]', box);
    function send() { var v = cmt && cmt.value.trim(); if (!v) return; t.comments = t.comments || []; t.comments.push(v); U.toast('Comment added'); rr(); }
    on('[data-csend]', 'click', send);
    if (cmt) cmt.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  }


  /* --- Measure --- */
  function paneMeasure(it) {
    var graphs = it._measure || [], nBad = graphs.filter(function (g) { return !g.good; }).length;
    return '<div class="detail-grid"><div class="col" style="gap:0">' +
      '<div class="block__head"><div class="col gap1"><span class="eyebrow">POST-SHIP</span><h3>Outcome graphs</h3></div><span class="grow"></span><span class="tab__count">' + graphs.length + '</span></div>' +
      '<p class="faint" style="font-size:var(--t-xs);margin:-6px 0 16px">The metrics this initiative set out to move, tracked since ship. These same graphs roll up into <a href="#/launches" style="color:var(--text-2)">Launches</a>.</p>' +
      (graphs.length ? '<div class="lgrid">' + graphs.map(function (g) { return w.measureGraphCard(g, it, {}); }).join('') + '</div>' : '<p class="faint">No post-ship metrics yet — this initiative hasn’t shipped.</p>') +
      '</div>' +
      '<div class="drail drail-card">' +
        '<div class="drail__card"><span class="eyebrow">TARGET vs ACTUAL</span>' +
          [['Failure rate', '−63%', '−50% goal', true], ['Revenue recovered', '$1.4M', '$1.0M goal', true], ['Time to ship', '24d', '21d plan', false]].map(function (r) { return '<div class="tk__row rlink" ' + drillAttr({ label: r[0], count: 1, type: 'metric' }) + ' style="padding:7px 4px;margin:0 -4px;border-bottom:1px solid var(--hairline)"><div class="col"><span style="font-size:var(--t-sm);color:var(--text)">' + r[0] + '</span><span class="mono faint" style="font-size:9px">' + r[2] + '</span></div><span class="row gap1"><span class="num strong" style="color:' + (r[3] ? 'var(--success)' : 'var(--warn)') + '">' + r[1] + '</span><span class="rlink__a">' + w.icon('arrowR', 10) + '</span></span></div>'; }).join('') + '</div>' +
        '<div class="drail__card"><span class="eyebrow">VERDICT</span><div class="row gap2"><span class="dot ' + (nBad ? 'dot--warn' : 'dot--success') + '" style="margin-top:5px"></span><span style="font-size:var(--t-sm);color:var(--text-2)">' + (nBad ? nBad + ' metric' + (nBad > 1 ? 's' : '') + ' regressing — hold before closing.' : 'Goals met. Holding for one more cycle before closing.') + '</span></div></div>' +
      '</div></div>';
  }

  /* --- Files --- */
  function paneFiles(it) {
    var byType = {}; it.files.forEach(function (f) { byType[f.kind] = (byType[f.kind] || 0) + 1; });
    return '<div class="detail-grid"><div class="col" style="gap:0">' +
      '<div class="block__head"><h3>Files</h3><span class="tab__count">' + it.files.length + '</span></div>' +
      '<div class="card card--frame" data-drop style="padding:26px;text-align:center;cursor:pointer;margin-bottom:16px"><div class="empty__icon" style="margin:0 auto 10px">' + w.icon('upload', 20) + '</div>' +
      '<div class="strong">Drop files or click to upload</div><p class="faint" style="font-size:var(--t-xs);margin-top:4px">Read via PP-OCRv5 · judged as fresh evidence against open hypotheses</p></div>' +
      '<div class="col gap2">' + it.files.map(function (f, i) {
        return '<div class="row between fl-row" data-fopen="' + i + '" style="padding:11px 8px;cursor:pointer' + (i < it.files.length - 1 ? ';border-bottom:1px solid var(--hairline)' : '') + '"><div class="row gap3">' + U.fileBadge(f.kind, 32) + '<div class="col"><span class="strong" style="font-size:var(--t-sm)">' + esc(f.name) + '</span><span class="mono faint" style="font-size:var(--t-xs)">' + f.kind.toUpperCase() + ' · ' + f.size + ' · ' + esc(S.member(f.by).name) + '</span></div></div>' +
          '<button class="btn btn--icon btn--ghost btn--sm">' + w.icon('arrowR', 15) + '</button></div>';
      }).join('') + '</div></div>' +
      '<div class="drail drail-card" style="margin-top:31px">' +
        '<div class="drail__card"><span class="eyebrow">STORAGE</span><div class="statgrid">' + lstat('Files', it.files.length, { label: 'Files', count: it.files.length, type: 'document' }) + lstat('Size', '1.7MB', { label: 'Files', count: it.files.length, type: 'document' }) + '</div></div>' +
        '<div class="drail__card"><span class="eyebrow">EVIDENCE STATUS</span><div class="row gap2" style="padding:5px 0"><span class="dot dot--success"></span><span style="font-size:var(--t-xs);color:var(--text-2)">All files OCR-read &amp; judged against open hypotheses</span></div></div>' +
      '</div></div>';
  }
  PANEWIRE.Files = function (box, it) {
    U.$('[data-drop]', box) && U.$('[data-drop]', box).addEventListener('click', function () { it.files.unshift({ name: 'Uploaded evidence ' + (it.files.length + 1) + '.pdf', kind: 'pdf', size: '420 KB', by: 'al' }); U.toast('Uploaded · OCR read + judged as fresh evidence', { kind: 'success' }); renderDetail(U.$('#view'), it.id); });
    U.$$('[data-fopen]', box).forEach(function (r) { r.addEventListener('click', function () { var f = it.files[+this.getAttribute('data-fopen')]; U.fileViewer({ name: f.name, kind: f.kind, size: f.size, by: S.member(f.by).name }); }); });
  };

  /* ---------- shared bits ---------- */
  function block(eyebrow, title, body, boxed) {
    return '<div class="block' + (boxed ? ' block--box' : '') + '"><div class="block__head"><div class="col gap1"><span class="eyebrow">' + eyebrow + '</span>' + (title ? '<h3>' + esc(title) + '</h3>' : '') + '</div></div>' + body + '</div>';
  }
  function bblock(eyebrow, title, body) { return block(eyebrow, title, body, true); }

  /* ---------- secondary sidebar ---------- */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.initiatives = function (el, arg) {
    if (arg) return subnavDetail(el, arg);
    return subnavList(el);
  };
  function subnavList(el) {
    var act = S.state.initiatives.filter(function (i) { return !i.archived; });
    var mine = act.filter(function (i) { return i.owner === 'al'; }).length;
    var needs = act.filter(function (i) { return i.conf < .5; }).length;
    var stale = act.filter(function (i) { return i.stale; }).length;
    var arch = S.state.initiatives.filter(function (i) { return i.archived; }).length;
    var preset = LS.archived ? 'archived' : LS.staleOnly ? 'stale' : LS.needsVal ? 'needs' : LS.owner === 'al' ? 'mine' : 'all';
    var views = [
      { k: 'all', icon: 'star', label: 'All initiatives', badge: act.length },
      { k: 'mine', icon: 'team', label: 'My initiatives', badge: mine },
      { k: 'needs', icon: 'target', label: 'Needs validation', badge: needs, accent: needs > 0 },
      { k: 'stale', icon: 'clock', label: 'Stale', badge: stale },
      { k: 'archived', icon: 'archive', label: 'Archived', badge: arch }
    ];
    el.innerHTML = U.subnavShell({
      sub: 'PRODUCT OPS', title: 'Initiatives',
      actions: '<button class="btn btn--icon btn--ghost btn--sm" data-newini title="New initiative">' + w.icon('plus', 15) + '</button>',
      body: '<div class="subnav__group">Views</div>' +
        views.map(function (v) { return U.subItem({ icon: v.icon, label: v.label, badge: v.badge, badgeAccent: v.accent, active: preset === v.k, attr: ' data-view2="' + v.k + '"' }); }).join('') +
        '<div class="subnav__group">By stage</div>' +
        S.STAGES.map(function (st) {
          var n = act.filter(function (i) { return i.stage === st; }).length;
          return U.subItem({ label: st, meta: '', badge: n, active: LS.stage === st, attr: ' data-stage2="' + st + '"' });
        }).join('')
    });
    U.$$('[data-newini]', el).forEach(function (b) { b.addEventListener('click', newInitiativeModal); });
    U.$$('[data-view2]', el).forEach(function (b) { b.addEventListener('click', function () {
      var k = this.getAttribute('data-view2');
      LS.owner = LS.staleOnly = LS.needsVal = ''; LS.archived = false; LS.staleOnly = false; LS.needsVal = false; LS.stage = '';
      if (k === 'mine') LS.owner = 'al'; else if (k === 'needs') LS.needsVal = true; else if (k === 'stale') LS.staleOnly = true; else if (k === 'archived') LS.archived = true;
      w.ATMOS_REMOUNT();
    }); });
    U.$$('[data-stage2]', el).forEach(function (b) { b.addEventListener('click', function () { LS.stage = LS.stage === this.getAttribute('data-stage2') ? '' : this.getAttribute('data-stage2'); w.ATMOS_REMOUNT(); }); });
  }
  var PHASE_ICON = { Overview: 'home', Identify: 'target', Validate: 'share', Decide: 'spark', Act: 'rocket', Measure: 'chart', Files: 'file' };
  function subnavDetail(el, id) {
    var it = S.getInitiative(id); if (!it) { el.innerHTML = U.subnavShell({ title: 'Initiative', body: '' }); return; }
    var phase = DLS[id] || 'Overview';
    function row(p) {
      var si = S.STAGES.indexOf(p);
      var done = si > -1 && si < it.stageIdx;
      var current = si > -1 && si === it.stageIdx;
      var ind = done ? '<span class="subitem__check">' + w.icon('check', 12) + '</span>' : (current ? '<span class="dot dot--accent" title="Current phase"></span>' : '');
      return '<div class="subitem ' + (p === phase ? 'subitem--active' : '') + '" data-phase="' + p + '"><span class="subitem__icon">' + w.icon(PHASE_ICON[p], 16) + '</span>' +
        '<span class="subitem__main"><span class="subitem__t">' + esc(p) + '</span></span>' + ind + '</div>';
    }
    el.innerHTML = U.subnavShell({
      sub: 'INITIATIVE', title: it.name,
      actions: '<a class="btn btn--icon btn--ghost btn--sm" href="#/initiatives" title="All initiatives">' + w.icon('chevLeft', 15) + '</a>',
      body: '<div class="subnav__group">Workspace</div>' + row('Overview') +
        '<div class="subnav__group">Workflow</div>' + ['Identify', 'Validate', 'Decide', 'Act', 'Measure'].map(row).join('') +
        '<div class="subnav__group">Attachments</div>' + row('Files'),
      foot: '<div class="row between"><span class="status" style="font-size:var(--t-xs)"><span class="dot' + (it.conf >= .7 ? ' dot--accent' : '') + '"></span>conf ' + it.conf.toFixed(2) + '</span><span class="mono faint" style="font-size:9px">' + it.signals + ' signals</span></div>'
    });
    U.$$('[data-phase]', el).forEach(function (b) { b.addEventListener('click', function () {
      DLS[id] = this.getAttribute('data-phase');
      renderPane(U.$('[data-pane]'), it, DLS[id]);
      U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-phase') === DLS[id]); });
    }); });
  }

  /* ---------- entry ---------- */
  w.openNewInitiative = newInitiativeModal;
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.initiatives = function (root, arg) { if (arg) renderDetail(root, arg); else renderList(root); };
})(window);
