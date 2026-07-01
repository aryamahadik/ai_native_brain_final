/* REPORTS — downloadable cited-synthesis reports, as a list of rows. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var RST = { filter: 'all', q: '' };
  var REPORTS = [
    { id: 'r1', title: 'Q3 checkout reliability review', conf: 7.4, by: 'al', when: 'Today · 14:20', size: '1.2 MB', kind: 'pdf', cat: 'reliability' },
    { id: 'r2', title: 'Involuntary churn root-cause', conf: 6.2, by: 'jm', when: 'Yesterday', size: '880 KB', kind: 'pdf', cat: 'growth' },
    { id: 'r3', title: 'SOC-2 control-gap assessment', conf: 8.1, by: 'sl', when: '3d ago', size: '2.0 MB', kind: 'pdf', cat: 'compliance' },
    { id: 'r4', title: 'Mobile activation funnel teardown', conf: 5.6, by: 'pk', when: '5d ago', size: '1.5 MB', kind: 'pdf', cat: 'growth' },
    { id: 'r5', title: 'Stripe dunning experiment readout', conf: 7.0, by: 'jm', when: '1w ago', size: '640 KB', kind: 'pdf', cat: 'growth' },
    { id: 'r6', title: 'Cart API latency post-mortem', conf: 6.8, by: 'ng', when: '2w ago', size: '910 KB', kind: 'pdf', cat: 'reliability' }
  ];
  function list() { var q = RST.q.trim().toLowerCase(); return REPORTS.filter(function (r) { if (RST.filter !== 'all' && r.cat !== RST.filter) return false; if (q && (r.title + ' ' + r.cat + ' ' + S.member(r.by).name).toLowerCase().indexOf(q) < 0) return false; return true; }); }
  function confCls(c) { return c >= 7 ? 'ini-conf__n--ready' : c < 5 ? 'ini-conf__n--low' : ''; }

  /* Re-synthesise a single report against the latest underlying data and update its row in place. */
  function regenerate(id, root) {
    var r = REPORTS.find(function (x) { return x.id === id; });
    if (!r || r.busy) return;
    r.busy = true;
    var tr = U.$('[data-open="' + id + '"]', root);
    var btn = U.$('[data-regen="' + id + '"]', root);
    if (tr) tr.classList.add('is-regen');
    if (btn) { btn.disabled = true; btn.title = 'Regenerating…'; btn.innerHTML = '<span class="spin" style="display:inline-flex">' + w.icon('refresh', 13) + '</span>'; }
    U.toast('Regenerating “' + r.title + '” against latest data…');
    setTimeout(function () {
      r.busy = false;
      r.when = 'Just now';
      r.fresh = true;
      // fresh evidence shifts confidence — drift toward the stronger end and round to one decimal
      r.conf = Math.min(9.8, Math.round((r.conf + (9 - r.conf) * 0.35) * 10) / 10);
      render(root);
      U.toast('“' + r.title + '” regenerated · confidence ' + r.conf.toFixed(1) + '/10', { kind: 'accent' });
    }, 1300);
  }

  function render(root) {
    var rows = list();
    root.innerHTML =
      '<div class="view__pad view__pad--wide">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">SYNTHESIS</div><h1>Reports</h1>' +
          '<div class="phead__sub"><span class="num">' + REPORTS.length + '</span><span>reports</span><span>·</span><span>cited &amp; downloadable</span></div></div>' +
          '<button class="btn btn--accent btn--pill" data-new>' + w.icon('spark', 14) + 'New report</button></div>' +
        '<div class="search" style="width:300px;margin-bottom:12px">' + w.icon('search', 14) + '<input class="input" data-rq placeholder="Search reports…" value="' + esc(RST.q) + '"></div>' +
        (rows.length ? '' : '<div class="empty" style="padding:32px;text-align:center;color:var(--text-3);font-size:var(--t-sm)">No reports match “' + esc(RST.q) + '”.</div>') +
        (rows.length ?
        '<table class="tbl tbl--card"><thead><tr><th>Report</th><th>Confidence</th><th>Author</th><th>Generated</th><th class="td-right">Size</th><th></th></tr></thead><tbody>' +
          rows.map(function (r) {
            return '<tr data-open="' + r.id + '" style="cursor:pointer"><td><div class="row gap3">' + U.fileBadge(r.kind, 30) + '<div class="col"><span class="strong" style="font-size:var(--t-sm)">' + esc(r.title) + '</span><span class="mono faint" style="font-size:var(--t-micro)">' + esc(r.cat).toUpperCase() + ' · ' + r.kind.toUpperCase() + '</span></div></div></td>' +
              '<td><span class="ini-conf"><span class="ini-conf__n ' + confCls(r.conf) + '">' + r.conf.toFixed(1) + '</span><span class="faint mono" style="font-size:9px">R/10</span></span></td>' +
              '<td><span class="row gap2">' + U.avatar(S.member(r.by).name, { cls: 'avatar--sm' }) + '<span style="font-size:var(--t-xs);color:var(--text-2)">' + esc(S.member(r.by).name.split(' ')[0]) + '</span></span></td>' +
              '<td class="mono faint" style="font-size:var(--t-xs)">' + esc(r.when) + (r.fresh ? ' <span class="chip chip--mono chip--accent" style="font-size:9px;padding:1px 5px">UPDATED</span>' : '') + '</td>' +
              '<td class="td-right td-num muted">' + r.size + '</td>' +
              '<td class="td-right"><div class="row gap1" style="justify-content:flex-end"><button class="btn btn--icon btn--ghost btn--sm" data-regen="' + r.id + '" title="Regenerate from latest data">' + w.icon('refresh', 13) + '</button><button class="btn btn--sm" data-dl="' + r.id + '">' + w.icon('upload', 13) + 'Download</button><button class="btn btn--icon btn--ghost btn--sm" data-more="' + r.id + '">' + w.icon('dots', 15) + '</button></div></td></tr>';
          }).join('') + '</tbody></table>' : '') + '</div>';
    var rq = U.$('[data-rq]', root); if (rq) rq.addEventListener('input', function () { RST.q = this.value; render(root); var n = U.$('[data-rq]', root); if (n) { n.focus(); n.setSelectionRange(RST.q.length, RST.q.length); } });
    U.$$('[data-open]', root).forEach(function (tr) { tr.addEventListener('click', function (e) { if (e.target.closest('[data-dl],[data-more]')) return; var r = REPORTS.find(function (x) { return x.id === this.getAttribute('data-open'); }.bind(this)); U.fileViewer({ name: r.title + '.pdf', kind: 'pdf', size: r.size, by: S.member(r.by).name }); }); });
    U.$$('[data-dl]', root).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var r = REPORTS.find(function (x) { return x.id === this.getAttribute('data-dl'); }.bind(this)); U.toast('Downloading ' + r.title + '.pdf', { kind: 'accent' }); }); });
    U.$$('[data-regen]', root).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); regenerate(this.getAttribute('data-regen'), root); }); });
    U.$$('[data-more]', root).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var id = this.getAttribute('data-more'); U.menu(this, [{ label: 'Open', icon: 'eye' }, { label: 'Download PDF', icon: 'upload' }, { label: 'Regenerate from latest', icon: 'refresh', onClick: function () { regenerate(id, root); } }, { sep: true }, { label: 'Delete', icon: 'trash', danger: true }]); }); });
    U.$('[data-new]', root) && U.$('[data-new]', root).addEventListener('click', function () { w.openNewReport && w.openNewReport(); });
  }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.reports = function (el) {
    var cats = [['all', 'chart', 'All reports', REPORTS.length], ['reliability', 'bolt', 'Reliability', REPORTS.filter(function (r) { return r.cat === 'reliability'; }).length], ['growth', 'rocket', 'Growth', REPORTS.filter(function (r) { return r.cat === 'growth'; }).length], ['compliance', 'settings', 'Compliance', REPORTS.filter(function (r) { return r.cat === 'compliance'; }).length]];
    el.innerHTML = U.subnavShell({ sub: 'SYNTHESIS', title: 'Reports',
      actions: '<button class="btn btn--icon btn--ghost btn--sm" title="New report" data-new-report>' + w.icon('plus', 15) + '</button>',
      body: '<div class="subnav__group">Topics</div>' + cats.map(function (c) { return U.subItem({ icon: c[1], label: c[2], badge: c[3], active: RST.filter === c[0], attr: ' data-cat="' + c[0] + '"' }); }).join('') });
    U.$('[data-new-report]', el) && U.$('[data-new-report]', el).addEventListener('click', function () { w.openNewReport && w.openNewReport(); });
    U.$$('[data-cat]', el).forEach(function (b) { b.addEventListener('click', function () { RST.filter = this.getAttribute('data-cat'); w.VIEWS.reports(U.$('#view')); U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-cat') === RST.filter); }); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.reports = render;
})(window);
