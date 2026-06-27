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
      '<h3 style="font-size:16px">Initiative graph</h3><p style="max-width:420px">Relationships across initiatives, signals and entities render here. Open an initiative and visit <b class="strong">Validate</b> to see the live correlation graph.</p>' +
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
      { label: 'Advance phase', icon: 'arrowR', onClick: function () { S.advance(id); U.toast('Advanced to ' + S.getInitiative(id).stage); } },
      { label: 'Reassign', icon: 'team', onClick: function () { U.toast('Reassign ' + esc(it.name)); } },
      { sep: true },
      { label: it.archived ? 'Restore' : 'Archive', icon: 'archive', onClick: function () { S.archive(id); U.toast((it.archived ? 'Restored' : 'Archived') + ' · ' + esc(it.name)); } },
      { label: 'Delete', icon: 'trash', danger: true, onClick: function () { S.remove(id); U.toast('Deleted ' + esc(it.name)); } }
    ]);
  }

  function newInitiativeModal() {
    U.modal({
      eyebrow: 'NEW INITIATIVE', title: 'Frame the problem',
      body:
        '<div class="col gap4">' +
          '<div class="field"><span class="label">Name</span><input class="input" data-ni="name" placeholder="e.g. Checkout abandons on slow networks"></div>' +
          '<div class="row gap3"><div class="field grow"><span class="label">Type</span><select class="select" data-ni="type"><option>Problem</option><option>Opportunity</option></select></div>' +
            '<div class="field grow"><span class="label">Product</span><select class="select" data-ni="product">' + S.state.products.map(function (p) { return '<option>' + esc(p) + '</option>'; }).join('') + '</select></div></div>' +
          '<div class="row gap3"><div class="field grow"><span class="label">Impact</span><select class="select" data-ni="impact"><option>High</option><option>Medium</option><option>Low</option></select></div>' +
            '<div class="field grow"><span class="label">Owner</span><select class="select" data-ni="owner">' + S.state.members.map(function (m) { return '<option value="' + m.id + '">' + esc(m.name) + '</option>'; }).join('') + '</select></div></div>' +
          '<div class="field"><span class="label">Working problem statement</span><textarea class="textarea" data-ni="problem" rows="3" placeholder="What signal made you open this? The AI will refine it in Identify."></textarea></div>' +
          '<div class="card card--frame" style="padding:11px 13px"><div class="row gap2"><span class="thinking"><i></i><i></i><i></i></span><span class="faint" style="font-size:var(--t-xs)">On submit, Identify will cluster related signals and draft an AI problem statement.</span></div></div>' +
        '</div>',
      foot: [
        U.el('<button class="btn btn--pill" data-close>Cancel</button>'),
        (function () { var b = U.el('<button class="btn btn--accent btn--pill">' + w.icon('plus', 14) + 'Create initiative</button>'); b.addEventListener('click', function () {
          var g = function (k) { var n = U.$('[data-ni="' + k + '"]'); return n ? n.value : ''; };
          var name = g('name').trim() || 'Untitled initiative';
          var it = S.addInitiative({ name: name, type: g('type'), product: g('product'), impact: g('impact'), category: 'Quick fix', owner: g('owner') || 'al', assignee: null, problem: g('problem') || 'Working problem statement pending AI refinement.', stage: 'Identify' });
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
              '<div class="dhead__meta">' +
                '<span class="chip chip--mono ent-chip">' + iniCode(it) + '</span>' +
                '<span class="chip chip--mono">' + (it.type === 'Problem' ? '<span class="dot dot--danger"></span>' : '<span class="dot dot--info"></span>') + esc(it.type) + '</span>' +
                '<span class="chip chip--mono">' + esc(it.product) + '</span>' +
                '<span class="chip chip--mono">' + esc(it.impact) + ' impact</span>' +
                '<span class="status">' + U.avatar(S.member(it.owner).name, { cls: 'avatar--sm' }) + '<span class="faint" style="font-size:var(--t-xs)">' + esc(S.member(it.owner).name) + '</span></span>' +
              '</div>' +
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
  }
  var DETAIL_PHASES = ['Overview', 'Identify', 'Validate', 'Decide', 'Act', 'Measure', 'Files'];

  function renderPane(box, it, phase) {
    var fn = ({ Overview: paneOverview, Identify: paneIdentify, Validate: paneValidate, Decide: paneDecide, Act: paneAct, Measure: paneMeasure, Files: paneFiles })[phase] || paneOverview;
    box.innerHTML = fn(it);
    box.classList.add('fade-in');
    /* Act cockpit fills the viewport so the gantt owns the whole bottom; other panes scroll normally */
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
      '<div class="kpis" style="margin-bottom:22px">' +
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
          ['Unblock the critical chain in Act', 'Confirm the anchored hypothesis with one more source', 'Assign an owner to the open Decide candidate'].map(function (a, i) {
            return '<div class="row gap3" style="padding:9px 0;border-bottom:1px solid var(--hairline)"><span class="num faint" style="font-size:var(--t-xs)">0' + (i + 1) + '</span><span style="font-size:var(--t-sm);color:var(--text)">' + a + '</span></div>';
          }).join('')) +
        '</div>' +
        '<div class="row gap2" style="margin-top:14px"><button class="btn btn--accent btn--pill" data-goto="Act">Open the Act cockpit ' + w.icon('arrowR', 14) + '</button><button class="btn btn--pill" data-goto="Validate">Review validation</button></div>' +
      '</div>' +
      '<div class="drail">' +
        '<div class="drail-card">' +
        '<div class="drail__card"><span class="eyebrow">THE FLOW SO FAR</span><div class="statgrid">' +
          lstat('Revenue at risk', '$2.3M', { label: it.name, count: it.signals, type: 'signals' }) +
          lstat('Signals', it.signals, { label: it.name + ' signals', count: it.signals, type: 'signals' }) +
          lstat('Hypotheses', it._hyp.length, { label: 'Hypotheses', count: it._hyp.length, type: 'entity' }) +
          lstat('Correlations', corrN, { label: 'Correlations', count: corrN, type: 'metric' }) +
          lstat('Solutions', it._sol.length, { label: 'Solution candidates', count: it._sol.length, type: 'entity' }) +
          lstat('Tasks in Act', it._tasks.length, { label: 'Act tasks', count: it._tasks.length, type: 'document' }) + '</div></div>' +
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
  var IST = { kind: 'solution' }; /* Identify cluster type filter: solution (→ Validate) · statement (stays) */
  function paneIdentify(it) {
    var mix = [['Sentry', 42], ['Stripe', 31], ['Support', 18], ['Datadog', 9]];
    var sols = it._clusters.filter(function (c) { return c.kind !== 'statement'; });
    var stmts = it._clusters.filter(function (c) { return c.kind === 'statement'; });
    var active = IST.kind === 'statement' ? stmts : sols;
    var isSol = IST.kind !== 'statement';
    return '<div class="detail-grid"><div class="col" style="gap:0">' +
      '<div class="card card--frame" style="padding:15px 17px;margin-bottom:22px"><div class="row gap2" style="margin-bottom:8px"><span class="eyebrow">AI PROBLEM STATEMENT</span><span class="thinking"><i></i><i></i><i></i></span></div>' +
      '<p class="lead" style="color:var(--text)">' + esc(it.problem) + '</p>' +
      '<div class="row gap2" style="margin-top:10px"><span class="chip chip--mono">SYNTHESIZED FROM ' + it.signals + ' SIGNALS</span><span class="chip chip--mono">4 SOURCES</span></div></div>' +
      '<div class="block__head"><h3>Signal clusters</h3><span class="tab__count">' + active.length + '</span><span class="grow"></span><span class="seg">' +
        '<button class="seg__item ' + (isSol ? 'seg__item--active' : '') + '" data-ikind="solution">Solutions &amp; tasks</button>' +
        '<button class="seg__item ' + (!isSol ? 'seg__item--active' : '') + '" data-ikind="statement">Statements</button></span></div>' +
      '<p class="faint" style="font-size:var(--t-xs);margin:-6px 0 14px;line-height:1.5">' + (isSol
        ? 'Actionable clusters that map to a fix. These <b class="strong">move to Validate</b> as the post-initiative correlations you score against hypotheses.'
        : 'Qualitative claims and sentiment. These <b class="strong">stay in Identify</b> as context — they don’t become correlations.') + '</p>' +
      '<div class="cluster-list">' + active.map(function (c) {
        var i = it._clusters.indexOf(c);
        var sevCol = c.severity === 'High' ? 'danger' : c.severity === 'Medium' ? 'warn' : 'text-3';
        return '<div class="cluster" data-cluster="' + i + '" style="gap:11px">' +
          '<div class="cluster__head" style="align-items:flex-start"><div class="col gap1"><span class="cluster__t">' + (c.related ? '<span class="dot dot--accent"></span>' : '<span class="dot"></span>') + esc(c.title) + '</span>' +
            '<span class="ini-name__m">' + esc(c.signals) + '</span></div>' +
            '<div class="row gap2 none">' + (c.kind === 'statement'
              ? '<span class="chip chip--mono" style="color:var(--text-3)" title="Stays in Identify as context">' + w.icon('eye', 11) + ' STATEMENT</span>'
              : '<span class="chip chip--mono" style="color:var(--text-strong);border-color:var(--frame)" title="Moves to Validate as a correlation">' + w.icon('arrowR', 11) + ' TO VALIDATE</span>') +
            '<span class="chip chip--mono" style="color:var(--' + sevCol + ');border-color:var(--' + sevCol + ')"><span class="dot dot--' + (sevCol === 'text-3' ? '' : sevCol) + '"></span>' + c.severity.toUpperCase() + '</span></div></div>' +
          '<div class="row between" style="border-top:1px solid var(--hairline);padding-top:10px">' +
            '<div class="row gap5"><div class="col gap1"><span class="metric__label">Records</span><span class="num strong">' + c.count + '</span></div>' +
            '<div class="col gap1"><span class="metric__label">Frequency</span><span class="num strong">' + c.freq + '</span></div>' +
            '<div class="col gap1"><span class="metric__label">Trend</span><span class="num strong" style="color:var(--danger)">' + c.trend + '</span></div>' +
            '<div class="col gap1"><span class="metric__label">First → last</span><span class="num strong" style="font-size:var(--t-xs)">' + c.first + ' → ' + c.last + '</span></div></div>' +
            '<div class="row gap3"><span class="cluster__bars" title="7-day trend">' + c.bars.map(function (b) { return '<i style="height:' + (b + 3) + 'px"></i>'; }).join('') + '</span>' +
            '<button class="btn btn--sm" data-viewall="' + i + '">View records ' + w.icon('arrowR', 12) + '</button></div></div></div>';
      }).join('') + '</div></div>' +
      '<div class="drail">' +
        '<div class="drail__card"><span class="eyebrow">SIGNAL SUMMARY</span><div class="statgrid">' + lstat('Captured', it.signals, { label: it.name, count: it.signals, type: 'signals' }) + lstat('Clusters', it._clusters.length, { label: 'Signal clusters', count: it._clusters.length, type: 'signal' }) + lstat('→ Validate', sols.length, { label: 'Solution/task clusters', count: sols.length, type: 'signal' }) + lstat('Statements', stmts.length, { label: 'Statement clusters', count: stmts.length, type: 'signal' }) + '</div></div>' +
        '<div class="drail__card"><span class="eyebrow">SOURCE MIX</span>' + mix.map(function (m, i) { return '<div class="rlink" ' + drillAttr({ label: m[0] + ' signals', count: Math.round(it.signals * m[1] / 100), type: 'signal' }) + ' style="padding:6px 4px;margin:0 -4px"><div class="row between" style="font-size:var(--t-xs);color:var(--text-2);margin-bottom:3px"><span class="row gap2">' + U.brandLogo(m[0], 14) + m[0] + '</span><span class="row gap1"><span class="mono">' + m[1] + '%</span><span class="rlink__a">' + w.icon('arrowR', 10) + '</span></span></div><div class="bar"><div class="bar__fill" style="width:' + m[1] + '%;background:' + (i === 0 ? 'var(--accent)' : 'var(--fill-2)') + '"></div></div></div>'; }).join('') + '</div>' +
        '<div class="drail__card"><div class="row gap2"><span class="thinking"><i></i><i></i><i></i></span><span class="faint" style="font-size:var(--t-xs)">Atmos clusters every new signal into a <b class="strong">solution/task</b> or a <b class="strong">statement</b>. Only solution/task clusters flow to Validate as correlations.</span></div></div>' +
      '</div></div>';
  }
  PANEWIRE.Identify = function (box, it) {
    U.$$('[data-viewall]', box).forEach(function (b) { b.addEventListener('click', function () { recordsDrawer(it, it._clusters[+this.getAttribute('data-viewall')]); }); });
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
  var VST = { open: null, openCorr: {} }; /* null = list · {hyp:i} · {graph:1} · openCorr = expanded correlations */
  function validateData(it) {
    if (it._val) return it._val;
    it._val = {
      corr: [
        { a: 'Coupon validator cold-start', b: 'Burst load window', r: 8.2, src: 'Datadog · Sentry', records: 184, when: '2h',
          why: 'Every p99 spike lands inside a scale-from-zero burst — the first request to a cold validator instance eats the cold-start, then latency settles. The two move together across 184 records with no lag.',
          mech: 'strengthens', mechHyp: 'Coupon validator cold-start under burst', attached: [
          { type: 'meeting', mid: 'mt1', label: 'Checkout incident review', when: '3h' },
          { type: 'transcript', label: 'Eng standup — “validators cold-start under burst”', by: 'ng', when: '2d' },
          { type: 'message', label: '#checkout-incident: p99 spikes at scale-from-zero', by: 'sl', when: '1d' },
          { type: 'statement', label: 'Datadog: 812ms p99 during the 14:02 burst', by: 'system', when: '2h' },
          { type: 'file', label: 'Coupon load test results.csv', by: 'sl', when: '5h' } ] },
        { a: 'Tax API jitter', b: 'p99 latency spike', r: 6.4, src: 'Datadog APM', records: 96, when: '4h',
          why: 'Tax-API p99 and checkout p99 rise in the same windows, concentrated on mobile. The correlation is real but partial — some spikes have no matching tax jitter, so it explains part of the latency, not all of it.',
          mech: 'supports a rival', mechHyp: 'Tax API jitter on mobile', attached: [
          { type: 'meeting', mid: 'mt3', label: 'Stripe dunning deep-dive', when: '1d' },
          { type: 'transcript', label: 'Dunning deep-dive — tax API jitter noted', by: 'jm', when: '1d' },
          { type: 'statement', label: 'Datadog APM: tax p99 1.2s during spikes', by: 'system', when: '4h' },
          { type: 'message', label: '#eng: tax service flaky on mobile', by: 'ng', when: '3h' } ] },
        { a: 'Apple Pay sheet dismissed', b: 'Session resume', r: 4.1, src: 'Mobile RUM', records: 62, when: '40m',
          why: 'Dismiss rate ticks up around session-resume, but the timing overlap is loose and the volume is low. Directional only — likely a separate minor issue rather than a driver of the checkout failures.',
          mech: 'side-finding', mechHyp: null, attached: [
          { type: 'message', label: 'Session replay: token dropped on resume', by: 'pk', when: '6h' },
          { type: 'statement', label: 'Mobile RUM: Apple Pay dismiss rate +12%', by: 'system', when: '40m' } ] },
        { a: 'CDN region', b: 'Failure timing', r: 1.2, src: 'Edge logs', records: 14, when: '1d',
          why: 'Failures are spread evenly across regions — no edge node or geography over-indexes during the incident windows. This rules out a CDN/regional cause rather than supporting one.',
          mech: 'weakens', mechHyp: 'Regional / CDN routing fault', attached: [
          { type: 'statement', label: 'Edge logs: no regional correlation with failures', by: 'system', when: '1d' } ] },
        { a: 'Fraud rules', b: 'Decline codes', r: 0.8, src: 'Stripe', records: 9, when: '1d',
          why: 'Decline-code mix is flat across the whole window — fraud-rule rejections don’t spike when checkout fails. The two are effectively independent, so this counters a fraud-engine hypothesis.',
          mech: 'weakens', mechHyp: 'Fraud-rule false declines', attached: [
          { type: 'statement', label: 'Stripe: declines flat across the window', by: 'system', when: '1d' } ] }
      ],
      /* many-to-many: a correlation index can appear under several hypotheses (shared) */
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
      '<button class="btn btn--sm" data-vgraph>' + w.icon('share', 13) + 'Correlation graph</button>' +
      '<button class="btn btn--sm" data-addhyp>' + w.icon('plus', 13) + 'Add</button></div>' +
      '<p class="faint" style="font-size:var(--t-xs);margin:-4px 0 14px">Each hypothesis is a possible cause. Open one to see the correlations that support or contradict it.</p>' +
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
        '<div class="hyprow__main"><div class="hyprow__t" style="color:var(--text-2)">Unrelated signals</div><div class="hyprow__m"><span>' + unrelatedSignals(it).length + ' signals</span><span>·</span><span>don’t map to any hypothesis yet</span></div></div>' +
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
    return '<div class="fade-in" style="max-width:760px"><button class="btn btn--sm btn--ghost" data-vback style="margin-bottom:14px;padding-left:6px">' + w.icon('chevLeft', 14) + 'All hypotheses</button>' +
      '<div class="row gap2" style="margin-bottom:8px"><span class="chip chip--mono"><span class="dot"></span>UNSORTED</span></div>' +
      '<h2 style="font-size:22px;margin-bottom:6px">Unrelated signals</h2>' +
      '<p class="lead" style="margin-bottom:22px">Captured signals the agent could not map to a hypothesis. Assign one to a hypothesis, or dismiss it as noise.</p>' +
      '<table class="tbl"><thead><tr><th>Signal</th><th>Source</th><th>When</th><th></th></tr></thead><tbody>' +
      unrelatedSignals(it).map(function (s, i) { return '<tr><td><span class="strong" style="font-size:var(--t-sm)">' + esc(s.label) + '</span></td><td><span class="status" style="font-size:var(--t-xs)">' + (SRC_ICON[s.source] || '📄') + ' ' + s.source + '</span></td><td class="mono faint" style="font-size:var(--t-xs)">' + s.when + ' ago</td>' +
        '<td class="td-right"><button class="btn btn--sm" data-assign="' + i + '">Assign to hypothesis</button> <button class="btn btn--sm btn--ghost" data-dismiss="' + i + '">Dismiss</button></td></tr>'; }).join('') + '</tbody></table></div>';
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
          bblock('PROPOSED MECHANISM', '', '<div class="chain">' + h.chain.map(function (c, ci) { return (ci ? '<span class="chain__arrow">' + w.icon('arrowR', 13) + '</span>' : '') + '<span class="chain__node">' + esc(c) + '</span>'; }).join('') + '</div>') +
          bblock('WHY WE BELIEVE THIS', '', '<p style="font-size:var(--t-body);line-height:1.7;color:var(--text)">' + esc(h.rationale) + '</p>') +
          bblock('SUPPORTING EVIDENCE', L.for.length + ' correlations', corrTable(it, L.for, i, 'for') + '<p class="faint" style="font-size:var(--t-xs);margin-top:11px;line-height:1.5">A correlation can back more than one hypothesis — those are tagged <b class="strong">SHARED</b> and repeated under each. Unlinking recomputes confidence.</p>') +
          (L.against.length ? bblock('COUNTER-EVIDENCE', L.against.length + ' correlation', corrTable(it, L.against, i, 'against')) : '') +
          bblock('SOLUTION ALIGNMENT', aligned.length + ' aligned · auto-mapped from correlations',
            (aligned.length ? '<div class="col gap2">' + aligned.map(function (s) { var si = it._sol.indexOf(s); return '<div class="hcard" style="cursor:pointer" data-openssol="' + si + '"><div class="row between"><div class="hcard__t" style="font-size:var(--t-sm)">' + esc(s.t) + '</div><span class="status none" style="font-size:var(--t-xs)"><span class="dot dot--success"></span>aligns</span></div><div class="ini-name__m">Effort ' + s.effort + ' · ' + s.signals + ' signals · verdict ' + s.verdict + '</div></div>'; }).join('') + '</div>' : '<p class="faint" style="font-size:var(--t-xs)">No solution maps to this hypothesis yet.</p>')) +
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
  /* attached evidence — the source items that compose a post-initiative correlation (clusters that moved from Identify) */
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
      return '<div class="corr-item ' + (rej ? 'corr-item--rej ' : '') + (open ? 'open' : '') + '">' +
        '<div class="corr-item__head" data-corexp="' + hypIdx + '_' + ci + '">' +
          '<span class="corr-item__exp">' + w.icon('chevDown', 14) + '</span>' +
          '<div class="corr-item__l">' +
            '<div class="corr-item__pair"><span class="strong">' + esc(c.a) + '</span><span class="corr-item__link">' + w.icon('link', 12) + '</span><span class="strong">' + esc(c.b) + '</span>' +
              (rej ? '<span class="corr-item__shared" style="color:var(--danger)"><span class="dot dot--danger"></span>REJECTED</span>' : (shared > 1 ? '<span class="corr-item__shared" title="Also supports ' + (shared - 1) + ' other hypothesis(es)"><span class="dot dot--info"></span>SHARED ×' + shared + '</span>' : '')) + '</div>' +
            '<div class="corr-item__meta">' + c.records + ' records · ' + att.length + ' attached · ' + esc(c.src) + '</div></div>' +
          '<div class="corr-item__r"><div class="col" style="align-items:flex-end;gap:3px"><span class="num strong">R ' + c.r.toFixed(1) + '</span><span class="bar" style="width:72px"><span class="bar__fill" style="width:' + (c.r * 10) + '%;background:' + (rej ? 'var(--text-3)' : col) + '"></span></span></div>' +
          '<button class="btn btn--sm btn--ghost" data-unlink="' + hypIdx + '_' + ci + '">Unlink</button></div>' +
        '</div>' +
        '<div class="corr-item__att">' +
          '<div class="corr-det">' +
            '<div class="corr-det__sec corr-det__sec--wide"><span class="corr-det__k">' + relLbl + '</span><p class="corr-det__v">' + esc(c.why || '—') + '</p></div>' +
            '<div class="corr-det__sec"><span class="corr-det__k">Mechanism</span><p class="corr-det__v">' + (c.mech ? '<b class="strong">' + esc(c.mech) + '</b>' + (c.mechHyp ? ' · ' + esc(c.mechHyp) : '') : '—') + '</p></div>' +
            '<div class="corr-det__sec"><span class="corr-det__k">Signal detail</span><div class="corr-det__rows"><span class="corr-det__row">' + w.icon('grid', 12) + esc(c.src) + ' · ' + c.records + ' records</span><span class="corr-det__row">' + w.icon('clock', 12) + 'Last updated ' + (c.when || 'recently') + ' ago</span></div></div>' +
            '<div class="corr-det__sec"><span class="corr-det__k">Coverage</span><p class="corr-det__v">' + ((counter || rej) ? 'Counter-signal — R measures how strongly the two move <i>together</i>; a low R here is what makes it evidence against.' : 'GLM relationship score <b class="strong">' + c.r.toFixed(1) + '/10</b> — grounded in the signal text vs the problem &amp; hypotheses, not inferred.') + '</p></div>' +
          '</div>' +
          '<div class="corr-det__verdict" style="color:' + band.c + ';border-color:color-mix(in srgb,' + band.c + ' 40%,transparent);background:color-mix(in srgb,' + band.c + ' 10%,transparent)">' + w.icon('check', 13) + band.t + '</div>' +
          '<div class="corr-item__atth"><span class="eyebrow">ATTACHED EVIDENCE · ' + att.length + '</span><span class="faint" style="font-size:var(--t-xs)">messages, transcripts &amp; statements — click any to open</span></div>' +
          att.map(function (a, ai) { return attRow(a, ci, ai); }).join('') + '</div>' +
        '</div>';
    }).join('') + '</div>';
  }
  function validateGraphPage(it) {
    var legend = [['Entities', 'var(--accent)'], ['Live signals', 'var(--info)'], ['KG nodes', 'var(--success)']].map(function (l) { return '<span class="status" style="font-size:var(--t-xs)"><span class="dot" style="background:' + l[1] + '"></span>' + l[0] + '</span>'; }).join('');
    return '<div class="fade-in"><button class="btn btn--sm btn--ghost" data-vback style="margin-bottom:14px;padding-left:6px">' + w.icon('chevLeft', 14) + 'All hypotheses</button>' +
      '<div class="block__head"><div class="col gap1"><span class="eyebrow">KNOWLEDGE GRAPH</span><h3>How this problem is grounded</h3></div><span class="grow"></span><div class="row gap4" style="flex-wrap:wrap">' + legend + '</div></div>' +
      correlationGraph(it) + '</div>';
  }
  PANEWIRE.Validate = function (box, it) {
    function repane() { renderPane(U.$('[data-pane]'), it, 'Validate'); }
    U.$$('[data-hyp]', box).forEach(function (r) { r.addEventListener('click', function () { var v = this.getAttribute('data-hyp'); VST.open = { hyp: v === 'unrelated' ? 'unrelated' : +v }; repane(); }); });
    U.$$('[data-assign]', box).forEach(function (b) { b.addEventListener('click', function () { U.menu(this, it._hyp.map(function (h, hi) { return { label: h.t.slice(0, 38) + '…', icon: 'target', onClick: function () { var idx = +b.getAttribute('data-assign'); it._unrel.splice(idx, 1); U.toast('Assigned to hypothesis ' + (hi + 1) + ' as a correlation', { kind: 'accent' }); repane(); } }; })); }); });
    U.$$('[data-dismiss]', box).forEach(function (b) { b.addEventListener('click', function () { it._unrel.splice(+this.getAttribute('data-dismiss'), 1); U.toast('Dismissed as noise'); repane(); }); });
    U.$('[data-vgraph]', box) && U.$('[data-vgraph]', box).addEventListener('click', function () { VST.open = { graph: 1 }; repane(); });
    U.$('[data-vback]', box) && U.$('[data-vback]', box).addEventListener('click', function () { VST.open = null; repane(); });
    U.$('[data-addhyp]', box) && U.$('[data-addhyp]', box).addEventListener('click', function () { U.toast('Add a hypothesis'); });
    U.$$('[data-anchorpage]', box).forEach(function (b) { b.addEventListener('click', function () { var idx = +this.getAttribute('data-anchorpage'); var was = it._hyp[idx].anchored; it._hyp.forEach(function (x) { x.anchored = false; }); it._hyp[idx].anchored = !was; U.toast(it._hyp[idx].anchored ? 'Anchored · this drives Decide' : 'Unanchored', { kind: 'accent' }); renderDetail(U.$('#view'), it.id); }); });
    U.$$('[data-linkcorr]', box).forEach(function (b) { b.addEventListener('click', function () { U.toast('Pick a correlation to link as evidence'); }); });
    U.$$('[data-openssol]', box).forEach(function (b) { b.addEventListener('click', function () { DST2.sol = +this.getAttribute('data-openssol'); DLS[it.id] = 'Decide'; renderDetail(U.$('#view'), it.id); }); });
    U.$$('[data-unlink]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var p = this.getAttribute('data-unlink').split('_'), hi = +p[0], ci = +p[1], L = validateData(it).link[hi]; ['for', 'against'].forEach(function (k) { var x = L[k].indexOf(ci); if (x > -1) L[k].splice(x, 1); }); U.toast('Unlinked · confidence recomputed'); repane(); }); });
    U.$$('[data-corexp]', box).forEach(function (h) { h.addEventListener('click', function (e) { if (e.target.closest('[data-unlink]')) return; var k = this.getAttribute('data-corexp'); VST.openCorr[k] = !VST.openCorr[k]; this.parentNode.classList.toggle('open', VST.openCorr[k]); }); });
    U.$$('[data-att]', box).forEach(function (r) { r.addEventListener('click', function (e) { e.stopPropagation(); var p = this.getAttribute('data-att').split('_'); corrAttOpen(it, +p[0], +p[1]); }); });
    wireGraph(box);
  };
  function correlationGraph(it) {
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
  var DST2 = { sol: null, openSig: {}, openTask: {} };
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
  function solBlock(it, s, i) {
    var ef = EFFORT_W[s.effort] || 2, im = s.verdict === 'worth it' ? 3 : 2;
    var pend = pendingFor(it, i), open = DST2.openSig['s' + i];
    var added = (s._psignals || []).length;
    return '<div class="sol-block">' +
      '<div class="sol-block__head">' +
        '<span class="hyprow__rank" data-sol="' + i + '">' + (s.current ? w.icon('star', 15) : (i + 1)) + '</span>' +
        '<div class="grow" data-sol="' + i + '" style="cursor:pointer;min-width:0"><div class="hyprow__t">' + esc(s.t) + '</div><div class="hyprow__m"><span class="ent-code">' + solCode(i) + '</span>' + (s.current ? '<span class="chip chip--accent chip--mono">CURRENT</span>' : '') + '<span>Effort ' + s.effort + '</span><span>·</span><span class="status"><span class="dot ' + (s.verdict === 'worth it' ? 'dot--success' : 'dot--warn') + '"></span>' + s.verdict + '</span>' + (added ? '<span>·</span><span style="color:var(--success)">' + added + ' added</span>' : '') + '</div></div>' +
        (pend.length ? '<button class="btn btn--sm sol-block__toggle ' + (open ? 'open' : '') + '" data-soltoggle="s' + i + '"><span class="dot dot--accent"></span>' + pend.length + ' to review ' + w.icon('chevDown', 13) + '</button>' : '') +
        '<span class="hyprow__chev" data-sol="' + i + '" style="cursor:pointer">' + w.icon('chevRight', 16) + '</span></div>' +
      (pend.length ? '<div class="sol-block__sigs" style="' + (open ? '' : 'display:none') + '"><div class="sig-grid">' + pend.map(function (sig) { return routeCard(it, sig, true); }).join('') + '</div></div>' : '') +
      '</div>';
  }
  function solutionList(it) {
    var hyp = it._hyp.find(function (h) { return h.anchored; }) || it._hyp[0];
    var newp = pendingNew(it);
    return '<div class="block__head"><h3 style="font-size:var(--t-subtitle)">Solution candidates</h3><span class="tab__count">' + it._sol.length + '</span><span class="grow"></span><button class="btn btn--sm" data-addcand>' + w.icon('plus', 13) + 'Add candidate</button></div>' +
      '<p class="faint" style="font-size:var(--t-xs);margin:-4px 0 14px">Ways to solve the anchored hypothesis — “' + esc(hyp.t) + '”. Signals from validation are routed here — expand <b class="strong">“to review”</b> to accept (creates a task) or reject. Click a solution for detail.</p>' +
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
        (t.subs && t.subs.length ? t.subs.map(function (x) { return '<div class="xrow__sub">' + w.icon('check', 12) + '<span>' + esc(x) + '</span></div>'; }).join('') : '') + '</div></div>';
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
        bblock('WHAT IT TAKES', 'The team, the effort, and every task this creates in Act',
          '<div class="kpis">' + kpiLink('Team', est.team + ' people', null) + kpiLink('Effort', est.devDays + ' dev-days', null) + kpiLink('Timeline', '≈' + est.weeks + 'w', null) + '</div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:16px;margin:14px 0 22px">' + (s.team || []).map(function (r) { return '<span class="status" style="font-size:var(--t-xs)">' + (r.who || []).slice(0, r.count).map(function (id) { return U.avatar(S.member(id).name, { cls: 'avatar--sm' }); }).join('') + '<span class="faint" style="margin-left:3px">' + r.count + ' ' + esc(r.role) + '</span></span>'; }).join('') + '</div>' +
          '<div class="block__head" style="margin-bottom:2px"><span class="eyebrow">TASKS CREATED IN ACT</span><span class="tab__count">' + ((s.plan || []).length + (s._psignals || []).length) + '</span><span class="grow"></span><span class="faint" style="font-size:9px">expand any for detail</span></div>' +
          '<div class="col" style="gap:0;border-top:1px solid var(--hairline)">' + (s.plan || []).map(function (t, ti) { return trow(i, ti, t, false); }).join('') + (s._psignals || []).map(function (t, ti) { return trow(i, ti, t, true); }).join('') + '</div>') +
        ((s.risks && s.risks.length) ? bblock('RISKS & DEPENDENCIES', '', s.risks.map(function (r) { return '<div class="row gap2" style="padding:7px 0;font-size:var(--t-sm);color:var(--text-2);line-height:1.5">' + w.icon('flag', 13) + '<span>' + esc(r) + '</span></div>'; }).join('')) : '') +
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
    U.$('[data-addcand]', box) && U.$('[data-addcand]', box).addEventListener('click', function () { U.toast('Add a candidate solution'); });
    U.$('[data-addact]', box) && U.$('[data-addact]', box).addEventListener('click', function () { U.toast('Added candidate tasks to Act', { kind: 'accent' }); });
    U.$$('[data-soltoggle]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var k = this.getAttribute('data-soltoggle'); DST2.openSig[k] = !DST2.openSig[k]; repane(); }); });
    U.$$('[data-newtoggle]', box).forEach(function (b) { b.addEventListener('click', function () { var k = this.getAttribute('data-newtoggle'); DST2.openSig[k] = !DST2.openSig[k]; repane(); }); });
    U.$$('[data-rcexp]', box).forEach(function (h) { h.addEventListener('click', function () { var card = this.parentElement; var why = card.querySelector('.route-card__why'); var open = why.style.display !== 'none'; why.style.display = open ? 'none' : 'block'; card.classList.toggle('open', !open); }); });
    U.$$('[data-accept]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); acceptSig(it, this.getAttribute('data-accept')); repane(); }); });
    U.$$('[data-reject]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); rejectSig(it, this.getAttribute('data-reject')); repane(); }); });
    U.$$('[data-toact]', box).forEach(function (b) { b.addEventListener('click', function () { DLS[it.id] = 'Act'; renderDetail(U.$('#view'), it.id); }); });
    U.$$('[data-xtask]', box).forEach(function (h) { h.addEventListener('click', function () { var k = this.getAttribute('data-xtask'); DST2.openTask[k] = !DST2.openTask[k]; this.parentNode.classList.toggle('open', DST2.openTask[k]); }); });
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
     ACT — self-computing schedule (v7 + reprioritization). REBUILT FROM SCRATCH.
     One deterministic compute() (pure over a model so previews/drag clone it),
     one render path, SIX bar states, px-from-day-index geometry (bar + segments
     + deadline tick share ONE frame → gridline-aligned). committedBase is frozen
     from the immutable AI estimate (devH_ai) so padding hours banks no fake buffer.
     Contract: ACT-SCHEDULING-RULES-v7.md.
     ========================================================================== */
  var FLOWS = { tech: ['To Do', 'In Progress', 'In Review', 'Merged', 'Verifying', 'Done'], nontech: ['To Do', 'In Progress', 'Done'], design: ['To Do', 'In Progress', 'In Review', 'Approved', 'Done'] };
  var ACT = { view: 'gantt', gview: '2week', open: null, sel: null, prop: null, newPanel: null, qf: { who: '', status: '', flow: '' } };
  var HPD = 6, TODAY = 8, WIN = 45, GLBL = 184;
  var GVIEW_W = { week: 34, '2week': 21, month: 16 };
  function dw() { return GVIEW_W[ACT.gview] || 21; }
  var WK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var FEST = { 'US-CA': [16] };            /* admin festival calendar, per region (orange, all-hands) */
  var OOO = { pk: [10] };                   /* per-person out-of-office (orange only on that person's bar) */
  var REGION = { ng: 'US-CA', sl: 'US-CA', jm: 'US-CA', pk: 'US-CA', al: 'US-CA', dh: 'US-CA' };
  var SKILL = { tech: ['ng', 'sl', 'jm', 'dh', 'al', 'pk'], design: ['pk', 'dh', 'al', 'sl', 'ng', 'jm'], nontech: ['al', 'pk', 'dh', 'jm', 'sl', 'ng'] };

  /* ---- members (safe) ---- */
  function mem(id) { return S.member(id) || { name: 'Atmos · auto', role: 'system' }; }
  function memName(id) { return mem(id).name; }
  function av(id, cls) { return U.avatar(memName(id), { cls: cls || 'avatar--sm' }); }

  /* ---- two clocks: working days (capacity) vs calendar days (everything shown) ---- */
  function isWknd(d) { var m = ((d % 7) + 7) % 7; return m === 5 || m === 6; }   /* D0 = Monday */
  function regOf(who) { return REGION[who] || null; }
  function isFest(d, who) { var r = regOf(who); return !!(r && FEST[r] && FEST[r].indexOf(d) > -1); }
  function isOOO(d, who) { return (OOO[who] || []).indexOf(d) > -1; }
  function nonWork(d, who) { return isWknd(d) || isFest(d, who) || isOOO(d, who); }
  function nextWork(d, who) { var x = d, g = 0; while (nonWork(x, who) && g++ < 160) x++; return x; }   /* never start on a non-working day */
  function wdays(devH) { return Math.max(1, Math.ceil((devH || 12) / HPD)); }
  function layWork(start, n, who) { var cells = [], day = start, placed = 0, g = 0; while (placed < n && g++ < 400) { if (nonWork(day, who)) cells.push('o'); else { cells.push('w'); placed++; } day++; } return { cells: cells, end: day }; }
  function dayLabel(d) { return WK[((d % 7) + 7) % 7] + ' · D' + d; }
  function idNum(id) { return parseInt(String(id).replace(/\D/g, ''), 10) || 0; }

  /* ---- model ---- */
  function priOf(it) { return it.impact === 'High' ? 'P1' : it.impact === 'Medium' ? 'P2' : 'P3'; }
  function isOpen(t) { return t.status !== 'Done' && t.status !== 'Canceled'; }
  function blockersOf(t) { var s = {}, r = []; (t.dep || []).forEach(function (d) { if (!s[d]) { s[d] = 1; r.push(d); } }); if (t.blockerId && !s[t.blockerId]) r.push(t.blockerId); return r; }
  function mk(id, name, flow, status, who, devH, plan, o) {
    o = o || {};
    return { id: id, name: name, flow: flow, status: status, who: who, reporter: o.rep || who, devH: devH, devH_ai: devH, plan: plan, rank: o.rank || 1, dep: o.blk ? [o.blk] : [], blockerId: o.blk || null, gen: 0, owners: [], doneDay: (o.done != null ? o.done : null), originalDoneDay: (o.done != null ? o.done : null), bug: !!o.bug, parent: o.parent || null, auto: !!o.auto, base: null };
  }
  function seedAct() {
    return { target: 20, tasks: [
      mk('T1', 'Edge cache for coupon rules', 'tech', 'Verifying', 'ng', 18, 1, { rep: 'al', rank: 1 }),
      mk('T2', 'Pre-warm validator pool', 'tech', 'In Progress', 'sl', 24, 2, { rep: 'al', rank: 1 }),
      mk('T3', 'Async tax recompute', 'tech', 'To Do', 'ng', 30, 4, { rep: 'al', blk: 'T2', rank: 2 }),
      mk('T4', 'Mobile token persistence', 'tech', 'To Do', 'sl', 20, 3, { rep: 'jm', rank: 2 }),
      mk('T5', 'Load test @ 4x burst', 'tech', 'To Do', 'jm', 12, 9, { rep: 'al', blk: 'T3', rank: 1 }),
      mk('T6', 'Migration guide + changelog', 'nontech', 'In Progress', 'pk', 24, 4, { rep: 'al', rank: 1 }),
      mk('T7', 'Confirmation screen polish', 'design', 'In Review', 'pk', 10, 6, { rep: 'pk', rank: 2 }),
      mk('T8', 'Rollout dashboards + alerts', 'tech', 'To Do', 'jm', 16, 14, { rep: 'al', blk: 'T5', rank: 2 }),
      mk('T9', 'Docs + API reference refresh', 'nontech', 'Done', 'al', 36, 2, { rep: 'al', done: 8 })
    ] };
  }
  function actModel(it) { if (it._act) return it._act; it._act = seedAct(); compute(it._act); return it._act; }
  function findT(m, id) { return m.tasks.find(function (x) { return x.id === id; }); }
  function cloneModel(m) {
    return { target: m.target, tasks: m.tasks.map(function (t) { var c = {}; for (var k in t) c[k] = t[k]; c.dep = (t.dep || []).slice(); c.owners = (t.owners || []).map(function (o) { var x = {}; for (var j in o) x[j] = o[j]; return x; }); return c; }) };
  }

  /* ---- THE ENGINE — pure over a model ---- */
  function compute(m) {
    var ts = m.tasks, byId = {};
    ts.forEach(function (t) {
      byId[t.id] = t;
      if (t.devH_ai == null) t.devH_ai = t.devH;
      if (t.gen == null) t.gen = 0; if (!t.owners) t.owners = [];
      t._work = wdays(t.devH_ai);
      if (t.base == null && !t.draft) t.base = layWork(nextWork(t.plan, t.who), wdays(t.devH_ai), t.who).end; /* FROZEN, pure, from devH_ai */
      if (t._end == null) t._end = (t.base != null ? t.base : t.plan + t._work);
    });
    for (var pass = 0; pass < ts.length + 4; pass++) {
      var changed = false, groups = {};
      ts.forEach(function (t) { (groups[t.who] = groups[t.who] || []).push(t); });
      Object.keys(groups).forEach(function (p) {
        var q = groups[p].slice().sort(function (a, b) { return (a.rank - b.rank) || (idNum(a.id) - idNum(b.id)); });
        var cursor = 0;   /* capacity pointer; advances to each OPEN task's end → serializes this person's queue (in-progress included) */
        q.forEach(function (t) {
          if (t.draft) { t._start = nextWork(Math.max(t.plan, cursor), t.who); t._end = layWork(t._start, t._work, t.who).end; t._cause = null; t._blk = null; return; }
          var blkEnd = 0, blkTask = null;
          blockersOf(t).forEach(function (bid) { var b = byId[bid]; if (b && !b.draft && isOpen(b)) { var e = b._end != null ? b._end : b.plan + b._work; if (e > blkEnd) { blkEnd = e; blkTask = b; } } });
          var todo = (t.status === 'To Do');
          var floor;
          if (!isOpen(t)) floor = Math.max(t.plan, blkEnd);                         /* Done/Canceled = historical, anchor at plan, NOT serialized */
          else if (todo) floor = Math.max(blkEnd, TODAY, cursor);                   /* not started → today + queue + blocker */
          else floor = Math.max(blkEnd, t.plan, cursor);                            /* running → near plan, still serialized behind earlier-ranked work */
          var start = nextWork(floor, t.who);
          var lay = layWork(start, t._work, t.who);
          var workEnd = lay.end;
          var end = (!isOpen(t) && t.doneDay != null) ? t.doneDay : workEnd;
          var cause = null;
          if (t.gen > 0 && start > t.plan) cause = 'reassign';
          else if (blkTask && blkEnd >= start && blkEnd > t.plan) cause = 'block';
          else if (start > t.plan) cause = (cursor > t.plan && cursor >= start) ? 'cap' : 'late';
          if (t._start !== start || t._end !== end || t._cause !== cause) changed = true;
          t._start = start; t._end = end; t._blk = blkTask; t._cause = cause; t._serCursor = cursor;
          if (isOpen(t)) cursor = Math.max(cursor, workEnd);                        /* serialize this person's next task */
        });
      });
      if (!changed && pass > 0) break;
    }
    ts.forEach(function (t) {
      var base = t.base != null ? t.base : t._end;
      t._feasible = t._end <= base;
      t._lateBy = Math.max(0, t._end - base);
      t.segs = buildSegs(t);
    });
  }
  function recompute(it) { compute(it._act); }

  /* ---- six-state segment builder (calendar cells → coalesced runs) ---- */
  function buildSegs(t) {
    if (t.draft) return [['draft', t._work || wdays(t.devH_ai), {}]];
    var who = t.who, gen = t.gen || 0, plan = t.plan, start = t._start, base = t.base != null ? t.base : t._end;
    var done = (t.status === 'Done'), reassigned = gen > 0 && t.owners.length > 0;
    var wt = done ? 'done' : (t.status === 'To Do' ? 'todo' : 'doing');
    var leftDay = Math.min(plan, start), cells = [], d;
    /* LEAD: leftDay → start */
    if (start > leftDay) {
      if (reassigned) {
        var ow = t.owners[t.owners.length - 1], handoff = ow.toDay != null ? ow.toDay : Math.min(start, TODAY);
        for (d = leftDay; d < start; d++) {
          var rel = d < handoff ? ow.who : who;
          if (nonWork(d, rel)) cells.push(['ooo', {}]);
          else if (d < handoff) cells.push(['prev', { who: ow.who }]);
          else cells.push(['vacant', {}]);
        }
      } else if (t._cause === 'block' && t._blk) {
        for (d = leftDay; d < start; d++) cells.push(nonWork(d, who) ? ['ooo', {}] : ['block', { who: t._blk.who, tk: t._blk.id }]);
      } else {
        for (d = leftDay; d < start; d++) cells.push(nonWork(d, who) ? ['ooo', {}] : ['overdue', { who: who, tk: t._cause === 'cap' && t._serCursor ? null : null }]);
      }
    }
    /* WORK: start → workEnd */
    var workEnd;
    if (done && t.doneDay != null) {
      for (d = start; d < t.doneDay; d++) cells.push(nonWork(d, who) ? ['ooo', {}] : [d < base ? 'done' : 'risk', { who: who, gen: gen }]);
      workEnd = Math.max(start, t.doneDay);
    } else {
      var placed = 0, g = 0; d = start;
      while (placed < t._work && g++ < 400) { if (nonWork(d, who)) cells.push(['ooo', {}]); else { cells.push([d < base ? wt : 'risk', { who: who, gen: gen }]); placed++; } d++; }
      workEnd = d;
    }
    /* TRAILING green: solid SAVED if done early, dotted SPARE if projected under */
    if (done && t.doneDay != null && t.doneDay < base) { for (d = t.doneDay; d < base; d++) cells.push(['saved', {}]); }
    else if (workEnd < base) { for (d = workEnd; d < base; d++) cells.push(['spare', {}]); }
    /* coalesce */
    var segs = [];
    cells.forEach(function (c) { var last = segs[segs.length - 1]; if (last && last[0] === c[0] && (last[2].who || '') === (c[1].who || '') && (last[2].gen || 0) === (c[1].gen || 0)) last[1]++; else segs.push([c[0], 1, c[1] || {}]); });
    return segs;
  }

  /* ---- candidates (skill-ranked; earliest start computed on a CLONE) ---- */
  function candidates(it, t) {
    var order = SKILL[t.flow] || SKILL.tech;
    return order.map(function (id, i) {
      var c = cloneModel(it._act), ct = findT(c, id === t.who ? t.id : t.id);
      ct.who = id; if (id !== t.who) { ct.gen = (ct.gen || 0) + 1; ct.owners = (ct.owners || []).concat([{ who: t.who, gen: t.gen, toDay: TODAY }]); }
      compute(c);
      var r = findT(c, t.id);
      return { id: id, name: memName(id), role: mem(id).role, start: r._start, end: r._end, slip: Math.max(0, r._start - (t._start != null ? t._start : t.plan)), feas: r._feasible, late: r._lateBy, score: Math.max(20, 95 - i * 13), current: id === t.who };
    });
  }
  function reassign(it, t, cid) {
    if (cid !== t.who) { t.owners.push({ who: t.who, gen: t.gen, toDay: Math.min(TODAY, t._end != null ? t._end : t.plan), fromDay: t.plan }); t.gen = (t.gen || 0) + 1; }
    t.who = cid; compute(it._act);
  }
  function setStatus(it, t, s) {
    t.status = s;
    if (s === 'Done') { t.bounced = false; if (t.doneDay == null) t.doneDay = Math.max(TODAY, t._start != null ? t._start : t.plan); if (t.originalDoneDay == null) t.originalDoneDay = t.doneDay; }
    else t.doneDay = null;
    compute(it._act);
  }
  function autoBug(it, parent) {
    var m = actModel(it), n = m.tasks.filter(function (t) { return t.bug; }).length;
    var bug = mk('B' + (n + 1), 'Regression in ' + parent.name.toLowerCase(), 'tech', 'To Do', parent.who, 8, TODAY, { rep: 'Atmos', parent: parent.id });
    bug.auto = true; bug.bug = true;
    var pi = m.tasks.indexOf(parent); m.tasks.splice(pi + 1, 0, bug);
    parent.status = 'Verifying'; parent.bounced = true;                 /* RE-ENTERS its own gate, never In Progress */
    if (parent.dep.indexOf(bug.id) < 0) parent.dep.push(bug.id);        /* bug is a first-class BLOCKER of the parent */
    compute(m); ACT.open = bug.id; ACT.sel = bug.id;
  }

  /* ---- rollup + critical chain (live, never hardcoded) ---- */
  function rollup(it) { var m = actModel(it); var ship = m.tasks.reduce(function (a, t) { return Math.max(a, t._end || 0); }, 0); return { ship: ship, target: m.target, late: ship - m.target }; }
  function criticalChain(it) {
    var ts = actModel(it).tasks, latest = null;
    ts.forEach(function (t) { if (isOpen(t) && (!latest || t._end > latest._end)) latest = t; });
    if (!latest) return '';
    var chain = [], seen = {}, cur = latest, g = 0;
    while (cur && g++ < 12 && !seen[cur.id]) { seen[cur.id] = 1; chain.push(cur.id + (cur._cause === 'block' ? ' blocked' : cur._cause === 'cap' ? ' contention' : cur._lateBy ? ' +' + cur._lateBy + 'd' : '')); cur = cur._blk; }
    return chain.join(' → ');
  }

  /* ============================== RENDER ============================== */
  function paneAct(it) {
    if (ACT.open) return ticketPage(it, ACT.open);
    var m = actModel(it), ts = m.tasks;
    var done = ts.filter(function (t) { return t.status === 'Done'; }).length;
    var risk = ts.filter(function (t) { return isOpen(t) && !t._feasible; }).length;
    var bugs = ts.filter(function (t) { return t.bug && isOpen(t); }).length;
    var allDone = ts.every(function (t) { return !isOpen(t); });
    var rl = rollup(it);
    var pct = ts.length ? Math.round(done / ts.length * 100) : 0;
    var views = [['gantt', 'Gantt'], ['queue', 'Queue'], ['board', 'Board'], ['triage', 'Triage' + (bugs ? ' ' + bugs : '')]];
    /* one consolidated cockpit box: status strip + metric cells + actions — the gantt then takes the whole bottom */
    var sMod = rl.late > 0 ? 'late' : risk ? 'warn' : 'ok';
    var sText = rl.late > 0
      ? '<b>Initiative ships ~' + rl.late + ' day' + (rl.late > 1 ? 's' : '') + ' late.</b> <span class="muted">Critical chain:</span> <span class="mono agc-chain">' + esc(criticalChain(it)) + '</span>'
      : risk
      ? '<b>Ships on target (D' + rl.target + '), but ' + risk + ' task' + (risk > 1 ? 's' : '') + ' breach their own deadline.</b> <span class="muted">Watch:</span> <span class="mono agc-chain">' + esc(criticalChain(it)) + '</span>'
      : '<b>On track</b> <span class="muted">— computed completion D' + rl.ship + ' ≤ target D' + rl.target + '.</span>';
    return '<div class="ag-cockpit-page fade-in">' +
      '<div class="ag-cockpit">' +
        '<div class="agc-status agc-status--' + sMod + '"><span class="agc-status__i">' + w.icon(sMod === 'ok' ? 'check' : 'flag', 14) + '</span><div class="agc-status__t">' + sText + '</div></div>' +
        '<div class="agc-cells">' +
          cell('Done', done + '/' + ts.length, '') +
          cell('At risk', risk, risk ? 'danger' : '') +
          cell('Open bugs', bugs, bugs ? 'danger' : '') +
          cell('Target ship', 'D' + m.target, '') +
          '<div class="agc-cell agc-cell--prog"><span class="agc-ring">' + U.ring(done / ts.length) + '</span><div class="agc-prog"><span class="agc-cell__v">' + pct + '% <span class="agc-prog__u">complete</span></span><span class="agc-cell__sub">' + (bugs ? bugs + ' open bug gates the ship' : allDone ? 'all gates clear' : 'ship gate: no open children') + '</span></div></div>' +
          '<div class="agc-cell agc-cell--ship"><button class="btn btn--accent btn--pill btn--lg" ' + (allDone ? '' : 'disabled') + ' data-agship>' + w.icon('rocket', 15) + 'Ship it</button></div>' +
        '</div>' +
        '<div class="agc-bar">' +
          '<span class="ag-seg">' + views.map(function (v) { return '<button class="ag-seg__b ' + (ACT.view === v[0] ? 'is-on' : '') + '" data-agview="' + v[0] + '">' + v[1] + '</button>'; }).join('') + '</span>' +
          '<span class="grow"></span>' +
          '<button class="btn btn--sm" data-agcompute>' + w.icon('bolt', 13) + 'Compute</button>' +
          '<button class="btn btn--sm btn--accent" data-agadd>' + w.icon('plus', 13) + 'Add task</button>' +
        '</div>' +
      '</div>' +
      '<div class="ag-main" data-agmain>' + actMain(it) + '</div>' +
      '</div>';
  }
  function stat(l, v, col) { return '<div class="ag-stat"><span class="ag-stat__l">' + l + '</span><span class="ag-stat__v"' + (col ? ' style="color:var(--' + col + ')"' : '') + '>' + v + '</span></div>'; }
  function cell(l, v, col) { return '<div class="agc-cell"><span class="agc-cell__l">' + l + '</span><span class="agc-cell__v"' + (col ? ' style="color:var(--' + col + ')"' : '') + '>' + v + '</span></div>'; }
  function actMain(it) {
    if (ACT.newPanel) { var nt = actModel(it).tasks.find(function (x) { return x.id === ACT.newPanel; }); if (nt) return '<div class="ag-split"><div class="ag-split__main">' + ganttView(it) + '</div>' + newTaskPanel(it, nt) + '</div>'; ACT.newPanel = null; }
    if (ACT.view === 'queue') return '<div class="ag-vscroll">' + queueView(it) + '</div>';
    if (ACT.view === 'board') return '<div class="ag-vscroll">' + boardView(it) + '</div>';
    if (ACT.view === 'triage') return '<div class="ag-vscroll">' + triageView(it) + '</div>';
    return ganttView(it);
  }
  /* new ticket fills in a panel BESIDE the gantt; the gray draft bar updates live as you type */
  function newTaskPanel(it, t) {
    var blocker = t.blockerId ? actModel(it).tasks.find(function (x) { return x.id === t.blockerId; }) : null;
    function f(k, v) { return '<div class="ag-ntf"><span class="ag-ntf__k">' + k + '</span>' + v + '</div>'; }
    return '<aside class="ag-ntpanel">' +
      '<div class="ag-ntpanel__h"><span class="agnew" style="position:static">NEW</span><span class="mono faint" style="font-size:9px">' + t.id + '</span><span class="grow"></span><button class="ag-x" data-nt-cancel aria-label="Discard">' + w.icon('x', 14) + '</button></div>' +
      f('Title', '<input class="input" data-nt-title value="' + esc(t.name) + '" style="width:100%">') +
      f('Flow', '<button class="ag-edit" data-nt-flow><span class="role-pill">' + t.flow + '</span>' + w.icon('chevDown', 11) + '</button>') +
      f('Dev hours', '<span class="row gap2"><input class="ag-input" data-nt-devh value="' + t.devH + '"><span class="faint" style="font-size:9px">AI rec ' + t.devH_ai + 'h · ' + wdays(t.devH_ai) + 'd</span></span>') +
      f('Blocked by', '<button class="ag-edit" data-nt-blocker>' + (blocker ? '<span class="chip chip--mono">' + blocker.id + '</span>' : '<span class="faint" style="font-size:var(--t-sm)">None</span>') + w.icon('chevDown', 11) + '</button>') +
      '<div class="ag-ntf"><span class="ag-ntf__k">Assignee · hover to preview the bar in the chart</span><div class="ag-ntcands">' + candidates(it, t).slice(0, 6).map(function (c) { return '<div class="ag-ntcand' + (c.id === t.who ? ' is-sel' : '') + '" data-ntcid="' + c.id + '">' + av(c.id, 'avatar--xs') + '<span class="ag-ntcand__n">' + esc(c.name.split(' ')[0]) + '</span><span class="ag-ntcand__d mono">' + (c.slip ? '+' + c.slip + 'd' : 'now') + '</span></div>'; }).join('') + '</div></div>' +
      f('Due (auto)', '<span class="mono" style="font-size:var(--t-xs);color:var(--text-2)">D' + (t._end != null ? t._end : (t._start || 0) + wdays(t.devH_ai)) + ' · auto from ' + t.devH_ai + 'h (' + wdays(t.devH_ai) + 'd)</span>') +
      '<div class="ag-ntpanel__acts"><button class="btn btn--sm btn--ghost" data-nt-open>' + w.icon('arrowR', 12) + 'Open full ticket</button><button class="btn btn--sm btn--accent" data-nt-create>' + w.icon('check', 13) + 'Create</button></div>' +
      '<p class="faint" style="font-size:9px;line-height:1.45;margin-top:8px">The gray draft bar updates live as you fill this in. Create commits it into the schedule.</p>' +
      '</aside>';
  }

  /* ---- GANTT (px-from-day-index; bar + segments + tick share one frame) ---- */
  function segTip(t, kind, meta) {
    if (kind === 'block') return t.id + ' blocked by ' + meta.tk + ' · ' + memName(meta.who) + ' — clears when ' + meta.tk + ' is Done';
    if (kind === 'overdue') return t.id + ' · overdue — past its promised start (D' + t.plan + ')';
    if (kind === 'prev') return memName(meta.who) + ' — previous owner’s work (handed off)';
    if (kind === 'vacant') return 'Vacant — handoff gap until ' + memName(t.who).split(' ')[0] + ' starts';
    if (kind === 'ooo') return 'Non-working day (weekend / festival / OOO)';
    if (kind === 'risk') return t.id + ' at-risk — work past the committed deadline (D' + t.base + ')';
    if (kind === 'saved') return 'Saved time — finished before the deadline (D' + t.base + ')';
    if (kind === 'spare') return 'Spare — projected to finish under the deadline (D' + t.base + ')';
    return t.id + ' · ' + memName(meta.who || t.who) + ' · ' + t.status + ' · D' + t._start + ' → deadline D' + t.base;
  }
  function barHtml(t) {
    var d_ = dw(), segs = t.segs, leftDay = t.draft ? t._start : Math.min(t.plan, t._start), total = segs.reduce(function (a, s) { return a + s[1]; }, 0), seen = {}, html = '';
    /* ONE avatar per distinct person per bar (not per segment) — keeps the bar clean. Leads carry only a small id tag. */
    segs.forEach(function (s) {
      var kind = s[0], n = s[1], meta = s[2] || {}, wpx = n * d_, inner = '';
      if (kind === 'todo' || kind === 'doing' || kind === 'done' || kind === 'prev' || kind === 'risk') {
        var aw = meta.who || t.who;
        if (wpx >= 15 && !seen[aw]) { inner = '<span class="agseg__av" data-av="1">' + av(aw, 'avatar--xs') + '</span>'; seen[aw] = 1; }
      } else if (kind === 'block') {
        if (wpx >= 20 && meta.tk && !seen['tk:' + meta.tk]) { inner = '<span class="agseg__tk agseg__tk--block">' + esc(meta.tk) + '</span>'; seen['tk:' + meta.tk] = 1; }
      } else if (kind === 'overdue') { if (wpx >= 34 && !seen['late']) { inner = '<span class="agseg__tk agseg__tk--block">late</span>'; seen['late'] = 1; } }
      html += '<span class="agseg agseg--' + kind + '" style="width:' + wpx + 'px" data-kind="' + kind + '" data-who="' + (meta.who || '') + '" data-gen="' + (meta.gen || 0) + '" data-tk="' + (meta.tk || '') + '" title="' + esc(segTip(t, kind, meta)) + '">' + inner + '</span>';
    });
    return '<div class="agbar' + (t.draft ? ' agbar--draft' : '') + '" data-bar="' + t.id + '" style="left:' + (leftDay * d_) + 'px;width:' + (total * d_) + 'px">' + html + '</div>';
  }
  function ganttRowHtml(t) {
    var d_ = dw();
    var tick = (!t.draft && t.base != null) ? '<span class="agtick" style="left:' + (t.base * d_) + 'px" title="Committed deadline · ' + dayLabel(t.base) + '"></span>' : '';
    return '<div class="agrow' + (t.id === ACT.sel ? ' agrow--sel' : '') + (t.draft ? ' agrow--draft' : '') + '" data-row="' + t.id + '">' +
      '<div class="aglbl" style="width:' + GLBL + 'px">' + (t.bug ? '<span class="agflag">' + w.icon('flag', 12) + '</span>' : av(t.who)) + '<span class="aglbl__t' + (t.status === 'Done' ? ' aglbl__t--done' : '') + '">' + esc(t.name) + '</span>' + (t.draft ? '<span class="agnew">NEW</span>' : '') + '</div>' +
      '<div class="agtrack" style="width:' + (WIN * d_) + 'px;background-size:' + d_ + 'px 100%">' + trackBands() + '<span class="agtoday" style="left:' + (TODAY * d_) + 'px"></span>' + tick + barHtml(t) + '</div></div>';
  }
  function trackBands() {
    var d_ = dw(), h = '';
    for (var d = 0; d < WIN; d++) { if (isFest(d, 'ng')) h += '<span class="agband agband--fest" style="left:' + (d * d_) + 'px;width:' + d_ + 'px"></span>'; else if (isWknd(d)) h += '<span class="agband agband--wknd" style="left:' + (d * d_) + 'px;width:' + d_ + 'px"></span>'; }
    return h;
  }
  function ganttView(it) {
    var d_ = dw(), ts = actModel(it).tasks, canvas = GLBL + WIN * d_, days = '';
    for (var d = 0; d < WIN; d++) { var cls = d === TODAY ? 'agday--today' : isFest(d, 'ng') ? 'agday--fest' : isWknd(d) ? 'agday--wknd' : ''; var tip = dayLabel(d) + (isFest(d, 'ng') ? ' · festival' : isWknd(d) ? ' · weekend' : ''); days += '<div class="agday ' + cls + '" style="width:' + d_ + 'px" title="' + esc(tip) + '">D' + d + '</div>'; }
    var zoom = [['week', 'Week'], ['2week', '2 wks'], ['month', 'Month']];
    var head = '<div class="aghead" style="width:' + canvas + 'px"><div class="aghead__lbl" style="width:' + GLBL + 'px">Task · ' + ts.length + '</div><div class="aghead__days">' + days + '</div></div>';
    var rows = ts.map(ganttRowHtml).join('');
    var leg = [['doing', 'Work'], ['block', 'Blocked (named)'], ['vacant', 'Reassign gap'], ['saved', 'Saved'], ['spare', 'Spare'], ['risk', 'At-risk'], ['ooo', 'Weekend / OOO']];
    return '<div class="ag-gtoolbar"><span class="ag-seg ag-seg--sm">' + zoom.map(function (z) { return '<button class="ag-seg__b ' + (ACT.gview === z[0] ? 'is-on' : '') + '" data-agzoom="' + z[0] + '">' + z[1] + '</button>'; }).join('') + '</span><span class="faint" style="font-size:9px;margin-left:10px">scroll → for later dates · ◆ = committed deadline</span></div>' +
      '<div class="ag-scroll"><div class="ag-canvas" style="width:' + canvas + 'px">' + head + rows + '</div></div>' +
      '<div class="ag-legend">' + leg.map(function (l) { return '<span class="ag-leg"><span class="ag-leg__sw agseg--' + l[0] + '"></span>' + l[1] + '</span>'; }).join('') + '<span class="ag-leg"><span class="ag-leg__sw" style="background:var(--text-strong);width:3px"></span>◆ deadline</span></div>';
  }

  /* ---- QUEUE (reprioritization: per-person ranked list + green/red feasibility + ideal-rank) ---- */
  function queueView(it) {
    ACT.qf = ACT.qf || { who: '', status: '', flow: '' };
    var ts = actModel(it).tasks, qf = ACT.qf;
    var rows = ts.filter(function (t) { return (!qf.who || t.who === qf.who) && (!qf.status || t.status === qf.status) && (!qf.flow || t.flow === qf.flow); });
    function fbtn(key, label) { var v = qf[key]; return '<button class="ag-fbtn' + (v ? ' is-on' : '') + '" data-qfilter="' + key + '">' + (v ? (key === 'who' ? esc(memName(v).split(' ')[0]) : v) : label) + w.icon('chevDown', 10) + '</button>'; }
    var active = qf.who || qf.status || qf.flow;
    return '<div class="ag-qbar"><span class="eyebrow">ALL TASKS \u00b7 ' + rows.length + '</span><span class="grow"></span>' + fbtn('who', 'Assignee') + fbtn('status', 'Status') + fbtn('flow', 'Flow') + (active ? '<button class="ag-fbtn ag-fbtn--clear" data-qclear>' + w.icon('x', 11) + 'Clear</button>' : '') + '</div>' +
      '<div class="ag-list"><div class="ag-list__head"><span style="width:44px">ID</span><span class="grow">Task</span><span style="width:120px">Assignee</span><span style="width:78px">Flow</span><span style="width:104px">Status</span><span style="width:116px">Scheduled</span><span style="width:80px;text-align:right">Lands</span></div>' +
        rows.map(function (t) {
          var lands = t.draft ? '\u2014' : (t._feasible || !isOpen(t)) ? '\u2713' : '\u2717 +' + t._lateBy + 'd';
          return '<div class="ag-litem" data-qopen="' + t.id + '"><span class="mono faint" style="width:44px;font-size:10px">' + t.id + '</span>' +
            '<span class="grow ag-litem__t">' + (t.bug ? '<span class="agflag">' + w.icon('flag', 11) + '</span> ' : '') + esc(t.name) + '</span>' +
            '<span style="width:120px;display:flex;align-items:center;gap:6px">' + av(t.who, 'avatar--xs') + '<span style="font-size:11px">' + esc(memName(t.who).split(' ')[0]) + '</span></span>' +
            '<span style="width:78px"><span class="role-pill" style="font-size:9px">' + t.flow + '</span></span>' +
            '<span style="width:104px"><span class="status" style="font-size:11px"><span class="dot' + (t.status === 'Done' ? ' dot--success' : (!t._feasible && isOpen(t) ? ' dot--danger' : '')) + '"></span>' + t.status + '</span></span>' +
            '<span class="mono" style="width:116px;font-size:11px;color:var(--text-2)">' + (t.draft ? 'draft' : 'D' + t._start + ' \u2192 D' + t._end) + '</span>' +
            '<span class="mono" style="width:80px;text-align:right;font-size:10.5px;color:' + (t.draft ? 'var(--text-3)' : (t._feasible || !isOpen(t)) ? 'var(--success)' : 'var(--danger)') + '">' + lands + '</span></div>';
        }).join('') + '</div>' +
      '<p class="faint" style="font-size:var(--t-xs);margin-top:10px">All tasks in this initiative \u2014 filter by assignee, status, or flow. The per-person reprioritization queue lives in <b>My tasks</b> (main sidebar).</p>';
  }

  /* ---- BOARD / TRIAGE ---- */
  function boardView(it) {
    var cols = [['To Do', 'To do'], ['In Progress', 'In progress'], ['In Review', 'In review / gate'], ['Done', 'Done']];
    return '<div class="ag-board">' + cols.map(function (c) {
      var items = actModel(it).tasks.filter(function (t) { return t.status === c[0] || (c[0] === 'In Review' && (t.status === 'Verifying' || t.status === 'Merged' || t.status === 'Approved')); });
      return '<div class="ag-kcol"><div class="ag-kcol__h"><span>' + c[1] + '</span><span class="ag-kcol__n">' + items.length + '</span></div>' +
        items.map(function (t) { return '<div class="ag-kc" data-qopen="' + t.id + '"><div class="ag-kc__t">' + (t.bug ? '<span class="agflag">' + w.icon('flag', 11) + '</span> ' : '') + esc(t.name) + '</div><div class="ag-kc__f"><span class="mono faint" style="font-size:9px">' + t.flow + ' · ' + t.devH + 'h</span>' + av(t.who, 'avatar--xs') + '</div></div>'; }).join('') + '</div>';
    }).join('') + '</div>';
  }
  function triageView(it) {
    var bugs = actModel(it).tasks.filter(function (t) { return t.bug; });
    if (!bugs.length) return '<div class="ag-empty"><div class="ag-empty__i">' + w.icon('check', 22) + '</div><h3>No open bugs</h3><p class="muted">Regressions auto-file here, assigned to whoever shipped the break.</p></div>';
    return '<div class="row gap2" style="margin-bottom:10px"><span class="eyebrow">BUGS ONLY · AUTO-FILED</span></div>' + bugs.map(function (t) {
      var parent = actModel(it).tasks.find(function (x) { return x.id === t.parent; });
      return '<div class="ag-bugcard" data-qopen="' + t.id + '"><div class="row between"><div class="row gap2"><span class="agflag">' + w.icon('flag', 13) + '</span><span class="strong" style="font-size:var(--t-sm)">' + esc(t.name) + '</span></div><span class="status" style="font-size:var(--t-xs)"><span class="dot' + (isOpen(t) ? ' dot--danger' : ' dot--success') + '"></span>' + t.status + '</span></div><div class="ini-name__m" style="margin-top:6px">under ' + (parent ? esc(parent.name) : '?') + ' · auto-assigned ' + esc(memName(t.who)) + '</div></div>';
    }).join('');
  }

  /* ---- TICKET PAGE (Linear-clean full page) ---- */
  function flowLadder(t) {
    var flow = FLOWS[t.flow], cur = flow.indexOf(t.status);
    return '<div class="ag-flow">' + flow.map(function (s, i) { return (i ? '<span class="ag-flow__sep"></span>' : '') + '<button class="ag-flow__s ' + (i < cur ? 'is-done' : i === cur ? 'is-cur' : '') + '" data-setstatus="' + s + '"><span class="ag-flow__dot"></span>' + s + '</button>'; }).join('') + '</div>';
  }
  function ticketPage(it, tid) {
    var ts = actModel(it).tasks, t = ts.find(function (x) { return x.id === tid; });
    if (!t) { ACT.open = null; return '<div class="view__pad"><p class="faint">Ticket not found.</p></div>'; }
    var flow = FLOWS[t.flow], cur = flow.indexOf(t.status), next = flow[cur + 1];
    var children = ts.filter(function (x) { return x.parent === t.id; });
    var atRisk = isOpen(t) && !t._feasible, blocker = t.blockerId ? ts.find(function (x) { return x.id === t.blockerId; }) : null, parent = t.parent ? ts.find(function (x) { return x.id === t.parent; }) : null;
    var stCol = t.status === 'Done' ? 'success' : atRisk ? 'danger' : (t.status === 'To Do' ? 'text-3' : 'accent');
    var pri = priOf(it), priCol = pri === 'P1' ? 'danger' : pri === 'P2' ? 'warn' : 'text-3';
    function prop(icon, label, val) { return '<div class="ag-prop"><span class="ag-prop__k">' + w.icon(icon, 13) + label + '</span><span class="ag-prop__v">' + val + '</span></div>'; }
    return '<div class="fade-in ag-tk">' +
      '<div class="ag-tk__bar"><button class="btn btn--sm btn--ghost" data-tback style="padding-left:6px">' + w.icon('chevLeft', 14) + 'Schedule</button>' +
        '<span class="mono faint" style="font-size:var(--t-xs)">' + (t.bug ? 'BUG · ' : 'TASK · ') + t.id + '</span>' +
        (t.draft ? '<span class="agnew" style="position:static">NEW · DRAFT</span>' : t.bug ? '<span class="chip chip--mono" style="color:var(--danger);border-color:var(--danger)">REGRESSION</span>' : '<span class="role-pill">' + t.flow + '</span>') +
        '<span class="grow"></span>' +
        (t.draft ? '<button class="btn btn--sm btn--accent" data-createtkt>' + w.icon('check', 13) + 'Create ticket</button>' : '') +
      '</div>' +
      '<input class="ag-tk__title" data-title value="' + esc(t.name) + '">' +
      '<div class="ag-tk__grid"><div class="ag-tk__main">' +
        (atRisk ? '<div class="ag-rollup" style="margin:0 0 16px">' + w.icon('flag', 14) + '<div>' + (t.bounced ? 'Bounced out of Verifying by a regression — re-enters its own gate, never jumps to Done.' : (t._cause === 'block' && t._blk ? 'Blocked by ' + t._blk.id + ' · ' + esc(t._blk.name) + ' (' + esc(memName(t._blk.who)) + ').' : t._lateBy ? 'At risk — projected +' + t._lateBy + 'd past the committed deadline (D' + t.base + ').' : 'On plan.')) + '</div></div>' : '') +
        '<div class="ag-tk__card">' +
        '<div class="ag-tk__sec"><div class="eyebrow">FLOW · ' + t.flow.toUpperCase() + ' · click a step to set status</div>' + flowLadder(t) + '</div>' +
        '<div class="ag-tk__sec"><div class="eyebrow">DESCRIPTION</div><p class="muted" style="font-size:var(--t-sm);line-height:1.55">' + (t.bug ? 'Auto-filed regression under ' + esc(parent ? parent.name : 'a task') + '. Carries git context. Reproduce, fix, clear the gate — closure ripples up to the parent, which re-enters its own Verifying.' : 'Part of the ' + esc(it.name) + ' initiative. ' + (t.flow === 'tech' ? 'Advances automatically on branch / PR / merge; gated by Verifying.' : 'Owner advances it through the ' + t.flow + ' flow.')) + '</p></div>' +
        (t.flow === 'tech' && t.status === 'Verifying' ? verifyGate(t) : '') +
        (children.length ? '<div class="ag-tk__sec"><div class="eyebrow">SUB-BUGS · ' + children.length + '</div>' + children.map(function (c) { return '<div class="ag-sub" data-qopen="' + c.id + '"><span class="agflag">' + w.icon('flag', 12) + '</span><span class="grow" style="font-size:var(--t-sm)">' + esc(c.name) + '</span><span class="mono faint" style="font-size:9px">' + c.status + '</span>' + w.icon('chevRight', 13) + '</div>'; }).join('') + '<p class="faint" style="font-size:var(--t-xs);margin-top:7px">Never reaches Done with an open child — closure ripples up.</p></div>' : '') +
        '<div class="ag-tk__sec"><div class="eyebrow">ACTIVITY</div><div class="row gap2" style="margin:10px 0"><span style="flex:none">' + av(t.who) + '</span><div style="font-size:var(--t-sm);color:var(--text-2)"><b class="strong">' + esc(memName(t.who).split(' ')[0]) + '</b> ' + (t.bug ? 'On it — looks like a cache stampede under burst.' : 'Estimate looks right, starting once unblocked.') + '<div class="mono faint" style="font-size:9px;margin-top:2px">2h ago</div></div></div></div>' +
        '</div>' +
      '</div>' +
      '<aside class="ag-tk__side"><div class="ag-props">' +
        prop('check', 'Status', '<button class="ag-edit ag-st--' + stCol + '" data-statusmenu><span class="dot' + (stCol === 'text-3' ? '' : ' dot--' + stCol) + '"></span>' + t.status + w.icon('chevDown', 11) + '</button>') +
        prop('users', 'Assignee', '<button class="ag-edit" data-reassign>' + av(t.who) + '<span>' + esc(memName(t.who)) + '</span>' + w.icon('chevDown', 11) + '</button>') +
        prop('edit', 'Reporter', t.reporter === 'Atmos' ? '<span class="faint" style="font-size:var(--t-sm)">Atmos · auto</span>' : '<span class="row gap2">' + av(t.reporter) + '<span style="font-size:var(--t-sm)">' + esc(memName(t.reporter)) + '</span></span>') +
        prop('layers', 'Flow type', '<button class="ag-edit" data-flowmenu><span class="role-pill">' + t.flow + '</span>' + w.icon('chevDown', 11) + '</button>') +
        prop('flag', 'Priority', '<span class="chip chip--mono" style="color:var(--' + priCol + ');border-color:var(--' + priCol + ')">' + pri + '</span> <span class="faint" style="font-size:9px">inherited</span>') +
        prop('star', 'Label', '<span class="role-pill">' + esc(it.category) + '</span>') +
        prop('clock', 'Estimate', '<input class="ag-input" data-devh value="' + t.devH + '">h <span class="faint" style="font-size:9px">AI ' + t.devH_ai + 'h · ' + wdays(t.devH_ai) + 'd</span>') +
        prop('link', 'Blocked by', '<button class="ag-edit" data-blockermenu>' + (blocker ? '<span class="chip chip--mono">' + blocker.id + '</span>' : '<span class="faint" style="font-size:var(--t-sm)">None</span>') + w.icon('chevDown', 11) + '</button>') +
        prop('calendar', 'Due (auto)', '<span class="mono" style="font-size:var(--t-xs);color:var(--text-2)">D' + t.base + ' · auto from ' + t.devH_ai + 'h</span>') +
        prop('clock', 'Scheduled', '<span class="mono" style="font-size:var(--t-xs);color:' + (t._feasible ? 'var(--text-2)' : 'var(--danger)') + '">D' + t._start + ' → D' + t._end + ' · base D' + t.base + (t._feasible ? '' : ' · +' + t._lateBy + 'd') + '</span>') +
      '</div><div class="ag-tk__acts">' +
        (next ? '<button class="btn btn--sm btn--primary" data-advance style="justify-content:center">' + w.icon('arrowR', 13) + 'Move to ' + next + '</button>' : '') +
        '<button class="btn btn--sm" data-blockermenu style="justify-content:center">' + w.icon('flag', 13) + (t.blockerId ? 'Change blocker' : 'Add blocker') + '</button>' +
        (isOpen(t) ? '<button class="btn btn--sm btn--ghost" data-cancel style="justify-content:center">Cancel ticket</button>' : '') +
      '</div></aside></div></div>';
  }
  function verifyGate(t) {
    return '<div class="ag-tk__sec"><div class="eyebrow">VERIFYING GATE</div>' +
      '<div class="ag-gate"><span class="status" style="font-size:var(--t-xs)"><span class="dot dot--success"></span>Automated · CI + Sentry watch</span><span class="mono" style="font-size:9px;color:var(--success)">PASS</span></div>' +
      '<div class="ag-gate"><span class="status" style="font-size:var(--t-xs)"><span class="dot dot--warn"></span>Human QA</span><span class="row gap1"><button class="btn btn--sm" data-qa="pass">Pass</button><button class="btn btn--sm btn--danger" data-qa="fail">Fail</button></span></div>' +
      '<p class="faint" style="font-size:9px;margin-top:6px">Fail or a Sentry error auto-files a sub-bug to the assignee and bounces this back into Verifying.</p></div>';
  }

  /* ============================== WIRING ============================== */
  PANEWIRE.Act = function (box, it) {
    if (ACT.open) { wireTicket(box, it); return; }
    function rr() { renderDetail(U.$('#view'), it.id); }
    function rerenderMain() { U.$('[data-agmain]', box).innerHTML = actMain(it); bindMain(); }
    U.$$('[data-agview]', box).forEach(function (b) { b.addEventListener('click', function () { if (ACT.newPanel) { var dm = actModel(it); dm.tasks = dm.tasks.filter(function (x) { return x.id !== ACT.newPanel; }); ACT.newPanel = null; compute(dm); } ACT.view = this.getAttribute('data-agview'); rerenderMain(); }); });
    U.$('[data-agcompute]', box) && U.$('[data-agcompute]', box).addEventListener('click', function () { compute(it._act); rr(); U.toast('Recomputed · hours + dependencies + calendars', { kind: 'accent' }); });
    U.$('[data-agadd]', box) && U.$('[data-agadd]', box).addEventListener('click', function () {
      var m = actModel(it), n = m.tasks.filter(function (t) { return !t.bug; }).length + 1;
      var frontier = nextWork(m.tasks.reduce(function (a, t) { return Math.max(a, t._end || 0); }, TODAY), it.owner);
      var nt = mk('T' + n, 'New task', 'tech', 'To Do', it.owner, 12, Math.min(frontier, WIN - 2), { rep: it.owner }); nt.draft = true; nt.rank = 99;
      m.tasks.push(nt); compute(m); ACT.newPanel = nt.id; ACT.sel = nt.id; ACT.view = 'gantt'; ACT.open = null; rr();
      U.toast('Draft ' + nt.id + ' — fill it in beside the chart, then Create', { kind: 'accent' });
    });
    U.$('[data-agship]', box) && U.$('[data-agship]', box).addEventListener('click', function () { U.toast('🚀 Shipped — launch created', { kind: 'success' }); });
    function bindMain() {
      var main = U.$('[data-agmain]', box);
      U.$$('[data-agzoom]', main).forEach(function (b) { b.addEventListener('click', function () { ACT.gview = this.getAttribute('data-agzoom'); rerenderMain(); }); });
      U.$$('[data-qopen]', main).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); ACT.open = this.getAttribute('data-qopen'); ACT.sel = ACT.open; rr(); }); });
      /* queue rerank */
      U.$$('[data-qup]', main).forEach(function (b) { b.addEventListener('click', function () { rerank(it, this.getAttribute('data-qup'), -1); rerenderMain(); }); });
      U.$$('[data-qdn]', main).forEach(function (b) { b.addEventListener('click', function () { rerank(it, this.getAttribute('data-qdn'), 1); rerenderMain(); }); });
      U.$$('[data-agideal]', main).forEach(function (b) { b.addEventListener('click', function () { idealRank(it, this.getAttribute('data-agideal')); rerenderMain(); }); });
      U.$$('[data-qfilter]', main).forEach(function (b) { b.addEventListener('click', function () { var key = this.getAttribute('data-qfilter'), opts = [{ label: 'All', onClick: function () { ACT.qf[key] = ''; rerenderMain(); } }]; if (key === 'who') { var seen = {}; actModel(it).tasks.forEach(function (t) { if (!seen[t.who]) { seen[t.who] = 1; (function (id) { opts.push({ label: memName(id), avatar: memName(id), onClick: function () { ACT.qf.who = id; rerenderMain(); } }); })(t.who); } }); } else if (key === 'status') { ['To Do', 'In Progress', 'In Review', 'Verifying', 'Done'].forEach(function (st) { opts.push({ label: st, onClick: function () { ACT.qf.status = st; rerenderMain(); } }); }); } else { ['tech', 'nontech', 'design'].forEach(function (fl) { opts.push({ label: fl, onClick: function () { ACT.qf.flow = fl; rerenderMain(); } }); }); } U.menu(this, opts, key === 'who' ? { search: true } : {}); }); });
      U.$('[data-qclear]', main) && U.$('[data-qclear]', main).addEventListener('click', function () { ACT.qf = { who: '', status: '', flow: '' }; rerenderMain(); });
      var sc = U.$('.ag-scroll', main); if (sc) sc.scrollLeft = Math.max(0, (TODAY - 2) * dw());
      if (ACT.view === 'gantt' || ACT.newPanel) {
        wireGantt(main, it);
        U.$$('.agrow[data-row]', main).forEach(function (r) { r.addEventListener('click', function (e) { if (e.target.closest('.ag-pop') || e.target.closest('.ag-secpop') || e.target.closest('.agseg__av')) return; ACT.open = this.getAttribute('data-row'); ACT.sel = ACT.open; rr(); }); });
      }
      if (ACT.newPanel) wireNewPanel(main);
    }
    function wireNewPanel(main) {
      var t = actModel(it).tasks.find(function (x) { return x.id === ACT.newPanel; }); if (!t) return;
      function refresh() { compute(it._act); rerenderMain(); }
      var ti = U.$('[data-nt-title]', main); ti && ti.addEventListener('input', function () { t.name = this.value; var lbl = U.$('.agrow[data-row="' + t.id + '"] .aglbl__t', main); if (lbl) lbl.textContent = this.value; });
      var origDraft = null;
      function restoreDraft() { var bar = U.$('.agbar[data-bar="' + t.id + '"]', main); if (bar && origDraft != null) { bar.outerHTML = origDraft; origDraft = null; } }
      function previewDraft(cid) { var bar = U.$('.agbar[data-bar="' + t.id + '"]', main); if (!bar) return; if (origDraft == null) origDraft = bar.outerHTML; var c = cloneModel(it._act), ct = findT(c, t.id); ct.who = cid; ct.draft = false; ct.base = null; compute(c); var r = findT(c, t.id); var d_ = dw(), leftDay = Math.min(r.plan, r._start), total = r.segs.reduce(function (a, s) { return a + s[1]; }, 0); bar.outerHTML = '<div class="agbar agbar--prev" data-bar="' + t.id + '" style="left:' + (leftDay * d_) + 'px;width:' + (total * d_) + 'px">' + r.segs.map(function (s) { return '<span class="agseg agseg--' + s[0] + '" style="width:' + (s[1] * d_) + 'px"></span>'; }).join('') + '<span class="ag-impact ag-impact--' + (r._feasible ? 'ok' : 'bad') + '">starts D' + r._start + ' \u2192 D' + r._end + '</span></div>'; }
      U.$$('[data-ntcid]', main).forEach(function (el) { var cid = el.getAttribute('data-ntcid'); el.addEventListener('mouseenter', function () { previewDraft(cid); }); el.addEventListener('mouseleave', restoreDraft); el.addEventListener('click', function () { t.who = cid; origDraft = null; refresh(); }); });
      U.$('[data-nt-flow]', main) && U.$('[data-nt-flow]', main).addEventListener('click', function () { U.menu(this, [['tech', 'Tech'], ['nontech', 'Non-tech'], ['design', 'Design']].map(function (fl) { return { label: fl[1], onClick: function () { t.flow = fl[0]; refresh(); } }; })); });
      var dh = U.$('[data-nt-devh]', main); dh && dh.addEventListener('change', function () { t.devH = Math.max(2, parseInt(this.value) || t.devH); t.devH_ai = t.devH; t.base = null; refresh(); });
      U.$('[data-nt-blocker]', main) && U.$('[data-nt-blocker]', main).addEventListener('click', function () { var opts = [{ label: 'None', onClick: function () { t.blockerId = null; t.dep = []; refresh(); } }]; actModel(it).tasks.forEach(function (o) { if (o.id !== t.id && !o.draft && !o.bug) opts.push({ label: o.name, sub: o.id, onClick: (function (oid) { return function () { t.blockerId = oid; t.dep = [oid]; refresh(); }; })(o.id) }); }); U.menu(this, opts, { search: true, placeholder: 'Blocked by…' }); });
      U.$('[data-nt-open]', main) && U.$('[data-nt-open]', main).addEventListener('click', function () { ACT.newPanel = null; ACT.open = t.id; rr(); });
      U.$('[data-nt-create]', main) && U.$('[data-nt-create]', main).addEventListener('click', function () { t.draft = false; t.base = null; ACT.newPanel = null; compute(it._act); U.toast(t.id + ' created · scheduled', { kind: 'success' }); rr(); });
      U.$('[data-nt-cancel]', main) && U.$('[data-nt-cancel]', main).addEventListener('click', function () { var m = actModel(it); m.tasks = m.tasks.filter(function (x) { return x.id !== t.id; }); ACT.newPanel = null; compute(it._act); U.toast('Draft discarded'); rr(); });
    }
    bindMain();
  };

  function rerank(it, id, dir) {
    var t = findT(it._act, id); if (!t) return;
    var peers = it._act.tasks.filter(function (x) { return x.who === t.who && isOpen(x) && !x.draft; }).sort(function (a, b) { return (a.rank - b.rank) || (idNum(a.id) - idNum(b.id)); });
    var i = peers.indexOf(t), j = i + dir; if (j < 0 || j >= peers.length) return;
    var other = peers[j], r = t.rank; t.rank = other.rank; other.rank = r;
    if (t.rank === other.rank) { other.rank += dir; }   /* break ties so the swap sticks */
    compute(it._act);
    var bad = it._act.tasks.filter(function (x) { return x.who === t.who && isOpen(x) && !x._feasible; }).length;
    U.toast('Reranked · ' + (bad ? bad + ' now at risk' : 'all still feasible'), { kind: bad ? 'danger' : 'success' });
  }
  function idealRank(it, p) {
    var q = it._act.tasks.filter(function (x) { return x.who === p && isOpen(x) && !x.draft; });
    q.slice().sort(function (a, b) { return (a.base - b.base) || (idNum(a.id) - idNum(b.id)); }).forEach(function (t, i) { t.rank = i + 1; });   /* EDD */
    compute(it._act);
    var worst = q.reduce(function (a, t) { return Math.max(a, t._lateBy); }, 0);
    if (worst === 0) U.toast('Ideal rank · feasible — all ' + q.length + ' ship on time', { kind: 'success' });
    else { var b = q.reduce(function (a, t) { return (!a || t._lateBy > a._lateBy) ? t : a; }, null); U.toast('Ideal rank · best case ' + b.id + ' +' + worst + 'd — ' + memName(p).split(' ')[0] + ' is the bottleneck', { kind: 'danger' }); }
  }

  /* ---- gantt hover: avatar → people popover (clone preview); section → data card ---- */
  function wireGantt(main, it) {
    var canvas = U.$('.ag-canvas', main); if (!canvas) return;
    if (getComputedStyle(main).position === 'static') main.style.position = 'relative';
    var pop = U.el('<div class="ag-pop" style="display:none"></div>'); main.appendChild(pop);
    var sec = U.el('<div class="ag-secpop" style="display:none"></div>'); main.appendChild(sec);
    var hideT, shown = null;
    function clearPrev() { U.$$('.agbar[data-prev]', canvas).forEach(function (b) { b.outerHTML = b.getAttribute('data-prev'); }); }
    function hideAll() { pop.style.display = 'none'; sec.style.display = 'none'; shown = null; clearPrev(); U.$$('.agrow--blk', canvas).forEach(function (r) { r.classList.remove('agrow--blk'); }); }
    function place(el, anchor) {
      el.style.display = 'block';
      var mb = main.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
      var zz = mb.width / (main.offsetWidth || mb.width) || 1, ph = el.offsetHeight;
      var below = (window.innerHeight - ar.bottom) > (ph * zz + 14) || ar.top < (ph * zz + 14);
      el.style.top = (below ? ((ar.bottom - mb.top) / zz - 1) : ((ar.top - mb.top) / zz - ph + 1)) + 'px';
      var leftCss = (ar.left - mb.left) / zz;
      el.style.left = Math.max(GLBL + 6, Math.min(leftCss, main.offsetWidth - el.offsetWidth - 8)) + 'px';
    }
    function preview(t, cid) {
      clearPrev();
      var bar = U.$('[data-bar="' + t.id + '"]', canvas); if (!bar) return;
      var c = cloneModel(it._act), ct = findT(c, t.id); reassign({ _act: c }, ct, cid);
      var d_ = dw(), leftDay = Math.min(ct.plan, ct._start), total = ct.segs.reduce(function (a, s) { return a + s[1]; }, 0);
      var orig = bar.outerHTML;
      var html = '<div class="agbar agbar--prev" data-bar="' + t.id + '" data-prev=\'' + orig.replace(/'/g, '&#39;') + '\' style="left:' + (leftDay * d_) + 'px;width:' + (total * d_) + 'px">' + ct.segs.map(function (s) { return '<span class="agseg agseg--' + s[0] + '" style="width:' + (s[1] * d_) + 'px"></span>'; }).join('') + '<span class="ag-impact ag-impact--' + (ct._feasible ? 'ok' : 'bad') + '">' + (ct._start > t._start ? '+' + (ct._start - t._start) + 'd · ' : '') + 'starts D' + ct._start + (ct._feasible ? '' : ' · +' + ct._lateBy + 'd') + '</span></div>';
      bar.outerHTML = html;
    }
    function showPeople(t, anchor) {
      clearTimeout(hideT); sec.style.display = 'none';
      blockersOf(t).forEach(function (d) { var r = U.$('[data-row="' + d + '"]', canvas); if (r) r.classList.add('agrow--blk'); });
      pop.innerHTML = '<div class="ag-pop__h"><span class="eyebrow">AI-RANKED · ' + t.flow.toUpperCase() + '</span><span class="faint" style="font-size:9px">by skill · hover = preview</span></div>' +
        candidates(it, t).map(function (c) { return '<div class="ag-cand' + (c.current ? ' is-cur' : '') + '" data-cid="' + c.id + '">' + av(c.id) + '<div class="ag-cand__m"><div class="ag-cand__top"><span>' + esc(c.name) + '</span>' + (c.current ? '<span class="ag-cand__cur">current</span>' : '') + '</div><div class="ag-cand__bar"><span style="width:' + c.score + '%"></span></div></div><div class="ag-cand__d"><span class="mono">' + (c.slip ? 'D' + c.start : 'now') + '</span><span class="ag-cand__s ag-cand__s--' + (c.slip ? 'bad' : 'ok') + '">' + (c.slip ? '+' + c.slip + 'd' : 'on time') + '</span></div></div>'; }).join('');
      place(pop, anchor);
      U.$$('.ag-cand', pop).forEach(function (c) {
        c.addEventListener('mouseenter', function () { preview(t, c.getAttribute('data-cid')); });
        c.addEventListener('mouseleave', clearPrev);
        c.addEventListener('click', function () { reassign(it, t, c.getAttribute('data-cid')); hideAll(); U.toast('Reassigned to ' + memName(c.getAttribute('data-cid')).split(' ')[0] + ' · prior owner + handoff kept', { kind: 'accent' }); renderDetail(U.$('#view'), it.id); });
      });
    }
    function showSection(t, meta, anchor) {
      clearTimeout(hideT); pop.style.display = 'none'; clearPrev();
      if (meta.kind === 'block' || meta.kind === 'vacant') blockersOf(t).forEach(function (d) { var r = U.$('[data-row="' + d + '"]', canvas); if (r) r.classList.add('agrow--blk'); });
      var cause = segTip(t, meta.kind, meta), hours = (meta.kind !== 'vacant' && meta.kind !== 'ooo');
      sec.innerHTML = '<div class="ag-secpop__h"><span class="mono faint" style="font-size:9px">' + t.id + '</span> ' + esc(t.name) + '</div><div class="ag-secpop__c">' + esc(cause) + '</div>' +
        (hours ? '<div class="ag-secpop__row"><span class="faint">Dev hours</span><span class="ag-step"><button data-dh="-6">&minus;</button><b>' + t.devH + 'h</b><button data-dh="6">+</button><span class="faint" style="font-size:9px">' + wdays(t.devH) + 'd</span></span></div>' : '') +
        '<div class="ag-secpop__acts"><button class="btn btn--sm" data-secopen>' + w.icon('arrowR', 12) + 'Open ticket</button>' + (hours ? '<button class="btn btn--sm btn--accent" data-proposal>' + w.icon('share', 12) + 'Send proposal</button>' : '') + '</div>';
      place(sec, anchor);
      U.$$('[data-dh]', sec).forEach(function (b) { b.addEventListener('click', function () { t.devH = Math.max(6, (t.devH || 12) + (+this.getAttribute('data-dh'))); compute(it._act); U.$('[data-agmain]', U.$('[data-pane]') || document).innerHTML = actMain(it); PANEWIRE.Act(U.$('[data-pane]'), it); U.toast(t.id + ' → ' + t.devH + 'h (deadline unchanged — measured vs AI ' + t.devH_ai + 'h)', { kind: 'accent' }); }); });
      U.$('[data-proposal]', sec) && U.$('[data-proposal]', sec).addEventListener('click', function () { U.toast('Proposal sent · ' + t.id + ' → ' + t.devH + 'h (' + wdays(t.devH) + 'd)', { kind: 'success' }); });
      U.$('[data-secopen]', sec) && U.$('[data-secopen]', sec).addEventListener('click', function () { ACT.open = t.id; ACT.sel = t.id; renderDetail(U.$('#view'), it.id); });
    }
    U.$$('.agrow', canvas).forEach(function (row) {
      var t = actModel(it).tasks.find(function (x) { return x.id === row.getAttribute('data-row'); }); if (!t || t.draft) return;
      row.addEventListener('mouseover', function (e) {
        var seg = e.target.closest && e.target.closest('.agseg'); if (!seg) return;
        var avEl = e.target.closest && e.target.closest('.agseg__av');
        if (avEl && avEl.getAttribute('data-av') === '1') { var k = 'p' + t.id; if (k === shown) return; shown = k; showPeople(t, seg); return; }
        var meta = { kind: seg.getAttribute('data-kind'), who: seg.getAttribute('data-who'), tk: seg.getAttribute('data-tk'), gen: +(seg.getAttribute('data-gen') || 0) };
        var sk = t.id + ':' + meta.kind; if (sk === shown) return; shown = sk; showSection(t, meta, seg);
      });
      row.addEventListener('mouseleave', function () { hideT = setTimeout(hideAll, 320); });
    });
    [pop, sec].forEach(function (el) { el.addEventListener('mouseenter', function () { clearTimeout(hideT); }); el.addEventListener('mouseleave', function () { hideT = setTimeout(hideAll, 320); }); });
  }

  function wireTicket(box, it) {
    var t = actModel(it).tasks.find(function (x) { return x.id === ACT.open; });
    if (!t) { ACT.open = null; renderDetail(U.$('#view'), it.id); return; }
    function rr() { renderDetail(U.$('#view'), it.id); }
    U.$('[data-tback]', box) && U.$('[data-tback]', box).addEventListener('click', function () { ACT.open = null; rr(); });
    U.$('[data-createtkt]', box) && U.$('[data-createtkt]', box).addEventListener('click', function () { t.draft = false; t.base = null; compute(it._act); U.toast(t.id + ' created · scheduled', { kind: 'success' }); rr(); });
    U.$$('[data-qopen]', box).forEach(function (b) { b.addEventListener('click', function () { ACT.open = this.getAttribute('data-qopen'); ACT.sel = ACT.open; rr(); }); });
    U.$('[data-title]', box) && U.$('[data-title]', box).addEventListener('change', function () { t.name = this.value.trim() || t.name; U.toast('Renamed'); });
    U.$$('[data-statusmenu]', box).forEach(function (b) { b.addEventListener('click', function () { U.menu(this, FLOWS[t.flow].map(function (s) { return { label: s, icon: s === t.status ? 'check' : '', onClick: function () { setStatus(it, t, s); U.toast(t.id + ' → ' + s, { kind: 'success' }); rr(); } }; })); }); });
    U.$$('[data-setstatus]', box).forEach(function (b) { b.addEventListener('click', function () { setStatus(it, t, this.getAttribute('data-setstatus')); rr(); }); });
    U.$('[data-reassign]', box) && U.$('[data-reassign]', box).addEventListener('click', function () {
      var items = candidates(it, t).map(function (c) { return { label: c.name, sub: c.current ? 'current' : (c.slip ? '+' + c.slip + 'd · ' + (c.feas ? 'feasible' : 'breaches') : 'on time'), avatar: c.name, onClick: function () { reassign(it, t, c.id); U.toast('Reassigned to ' + c.name.split(' ')[0], { kind: 'accent' }); rr(); } }; });
      items.push({ sep: true });
      items.push({ label: 'Ask ' + memName(t.who).split(' ')[0] + ' to prioritize this', icon: 'share', onClick: function () { U.toast('Prioritize request sent to ' + memName(t.who).split(' ')[0] + ' · they re-rank, or propose the earliest they can (no forced date)', { kind: 'success' }); } });
      U.menu(this, items, { search: true, placeholder: 'Assign to, or message…' });
    });
    U.$('[data-flowmenu]', box) && U.$('[data-flowmenu]', box).addEventListener('click', function () { U.menu(this, [['tech', 'Tech'], ['nontech', 'Non-tech'], ['design', 'Design']].map(function (f) { return { label: f[1], icon: f[0] === t.flow ? 'check' : '', onClick: function () { t.flow = f[0]; if (FLOWS[f[0]].indexOf(t.status) < 0) t.status = 'To Do'; t.base = null; compute(it._act); U.toast('Flow → ' + f[1]); rr(); } }; })); });
    U.$$('[data-blockermenu]', box).forEach(function (b) { b.addEventListener('click', function () {
      var others = actModel(it).tasks.filter(function (x) { return x.id !== t.id && !x.bug; });
      var items = [{ label: 'None — clear blocker', icon: t.blockerId ? '' : 'check', onClick: function () { t.blockerId = null; t.dep = []; compute(it._act); U.toast('Blocker cleared · dependents recomputed', { kind: 'success' }); rr(); } }, { sep: true }].concat(others.map(function (o) { return { label: o.name, sub: o.id + ' · ' + memName(o.who).split(' ')[0], icon: o.id === t.blockerId ? 'check' : 'flag', onClick: function () { t.blockerId = o.id; t.dep = [o.id]; compute(it._act); U.toast('Blocked by ' + o.id, { kind: 'accent' }); rr(); } }; }));
      U.menu(this, items, { search: true, placeholder: 'Search tickets by name or ID…' });
    }); });
    U.$('[data-devh]', box) && U.$('[data-devh]', box).addEventListener('change', function () { t.devH = Math.max(2, parseInt(this.value) || t.devH); compute(it._act); U.toast('Estimate updated · bar resized (deadline measured vs AI ' + t.devH_ai + 'h)', { kind: 'accent' }); rr(); });
    U.$('[data-advance]', box) && U.$('[data-advance]', box).addEventListener('click', function () { var fl = FLOWS[t.flow], i = fl.indexOf(t.status); if (i < fl.length - 1) { setStatus(it, t, fl[i + 1]); U.toast(t.id + ' → ' + t.status, { kind: 'success' }); rr(); } });
    U.$('[data-cancel]', box) && U.$('[data-cancel]', box).addEventListener('click', function () { t.status = 'Canceled'; compute(it._act); U.toast(t.id + ' canceled · dependents released'); rr(); });
    U.$$('[data-qa]', box).forEach(function (b) { b.addEventListener('click', function () { if (this.getAttribute('data-qa') === 'pass') { setStatus(it, t, 'Done'); U.toast(t.id + ' verified → Done', { kind: 'success' }); } else { autoBug(it, t); U.toast('QA failed · sub-bug auto-filed to ' + memName(t.who).split(' ')[0] + ' · parent re-enters Verifying', { kind: 'danger' }); } rr(); }); });
  }

  /* --- Measure --- */
  function paneMeasure(it) {
    var graphs = it._measure || [], nBad = graphs.filter(function (g) { return !g.good; }).length;
    return '<div class="detail-grid"><div class="col" style="gap:0">' +
      '<div class="block__head"><div class="col gap1"><span class="eyebrow">POST-SHIP</span><h3>Outcome graphs</h3></div><span class="grow"></span><span class="tab__count">' + graphs.length + '</span></div>' +
      '<p class="faint" style="font-size:var(--t-xs);margin:-6px 0 16px">The metrics this initiative set out to move, tracked since ship. These same graphs roll up into <a href="#/launches" style="color:var(--text-2)">Launches</a>.</p>' +
      (graphs.length ? '<div class="lgrid">' + graphs.map(function (g) { return w.measureGraphCard(g, it, {}); }).join('') + '</div>' : '<p class="faint">No post-ship metrics yet — this initiative hasn’t shipped.</p>') +
      '</div>' +
      '<div class="drail">' +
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
        return '<div class="row between card" data-fopen="' + i + '" style="padding:11px 14px;cursor:pointer"><div class="row gap3">' + U.fileBadge(f.kind, 32) + '<div class="col"><span class="strong" style="font-size:var(--t-sm)">' + esc(f.name) + '</span><span class="mono faint" style="font-size:var(--t-xs)">' + f.kind.toUpperCase() + ' · ' + f.size + ' · ' + esc(S.member(f.by).name) + '</span></div></div>' +
          '<button class="btn btn--icon btn--ghost btn--sm">' + w.icon('arrowR', 15) + '</button></div>';
      }).join('') + '</div></div>' +
      '<div class="drail" style="margin-top:31px">' +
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
