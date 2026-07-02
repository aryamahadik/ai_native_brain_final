/* DASHBOARD — single Overview board (no secondary sidebar, no alternate boards). */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var DST = { range: '7d', actq: '' };

  var THROUGHPUT = [[42, 18], [48, 20], [40, 22], [55, 19], [62, 24], [70, 22], [83, 26], [96, 28]];
  var ACTIVITY = [
    { dot: 'success', t: 'Q3 review passed all checks', when: '2m' },
    { dot: 'accent', t: 'Amberline source connected', when: '22m' },
    { dot: 'warn', t: '3 covenants flagged for review', when: '1h' },
    { dot: 'success', t: '“Expand Mixpanel” crossed 0.80 confidence', when: '2h' },
    { dot: '', t: 'Vintage 2021 dataset archived', when: '4h' },
    { dot: 'accent', t: 'Edge cache shipped to staging', when: '5h' }
  ];

  function render(root) {
    root.innerHTML = '<div class="view__pad view__pad--wide">' + header() + overviewBoard() + '</div>';
    wire(root);
  }
  function header() {
    return '<div class="phead"><div class="phead__title"><div class="eyebrow">MON 24 JUN · 6 PIPELINES LIVE</div><h1>Good morning, Alberto</h1></div>' +
      '<div class="row gap2"><span class="seg seg--box">' + ['7d', '30d', 'QTD'].map(function (r) { return '<button class="seg__item ' + (DST.range === r ? 'seg__item--active' : '') + '" data-range="' + r + '">' + r + '</button>'; }).join('') + '</span>' +
      '<button class="btn btn--icon btn--ghost" data-refresh title="Refresh">' + w.icon('refresh', 15) + '</button>' +
      '<button class="btn btn--accent btn--pill" data-newrun>' + w.icon('plus', 14) + 'New run</button></div></div>';
  }
  function kpi(l, v, mod, sub) { return '<div class="kpi"><span class="kpi__l">' + l + '</span><span class="kpi__v ' + (mod ? 'kpi__v--' + mod : '') + '">' + v + '</span>' + (sub || '') + '</div>'; }
  function panel(title, body) { return '<div class="card card--pad"><div class="block__head"><h3>' + esc(title) + '</h3></div>' + body + '</div>'; }

  /* ---------- OVERVIEW ---------- */
  function overviewBoard() {
    var maxT = 124;
    return '<div class="kpis">' +
        kpi('Signals today', '1.2M', 'accent', '<span class="delta delta--up">' + w.icon('arrowUp', 11) + '18.4%</span>') +
        kpi('Active runs', '06', '', '<span class="status"><span class="dot dot--accent"></span>live</span>') +
        kpi('Confidence', '0.78', '', '<span class="delta delta--up">' + w.icon('arrowUp', 11) + '0.04</span>') +
        kpi('Escalations', '27', '', '<span class="delta delta--down">' + w.icon('arrowDn', 11) + '3.2%</span>') +
        kpi('Decision-ready', '02', '', '<span class="faint mono">of 6</span>') +
      '</div>' +
      '<div class="dash-grid">' +
        '<div class="card card--pad"><div class="row between"><div class="block__head"><h3>Throughput</h3></div>' +
          '<div class="row gap3"><span class="status"><span class="dot dot--accent"></span>processed</span><span class="status"><span class="dot"></span>baseline</span></div></div>' +
          '<div class="barchart">' + THROUGHPUT.map(function (c, i) { return '<div class="barchart__col"><div class="barchart__stack"><div class="barchart__seg"></div><div class="barchart__seg"></div></div><span class="barchart__x">W' + (i + 1) + '</span></div>'; }).join('') + '</div></div>' +
        '<div class="card card--pad"><div class="row between"><div class="block__head"><h3>Recent activity</h3></div>' +
          '<div class="search"><span>' + w.icon('search', 13) + '</span><input class="input" data-actq placeholder="Filter activity…" value="' + esc(DST.actq || '') + '"></div></div>' +
          (function () { var q = (DST.actq || '').toLowerCase(); var fa = ACTIVITY.filter(function (a) { return !q || a.t.toLowerCase().indexOf(q) >= 0; }); return fa.length ? fa.map(function (a) { return '<div class="actfeed__row"><span class="dot ' + (a.dot ? 'dot--' + a.dot : '') + '"></span><div class="grow"><div>' + esc(a.t) + '</div><div class="actfeed__when">' + a.when + ' ago</div></div></div>'; }).join('') : '<p class="faint">No matching activity.</p>'; })() + '</div></div>' +
      '<div class="dash-grid">' +
        panel('Decision-ready initiatives', S.state.initiatives.filter(function (i) { return i.conf >= .7 && !i.archived; }).slice(0, 3).map(function (i) { return '<a class="row between" href="#/initiatives/' + i.id + '"><span>' + esc(i.name) + '</span><span class="ini-conf__n ini-conf__n--ready">' + i.conf.toFixed(2) + '</span></a>'; }).join('')) +
        panel('Source sync health', ['Stripe', 'Sentry', 'Zendesk', 'Notion'].map(function (s, i) { return '<div class="row between"><span class="row gap2">' + U.brandLogo(s, 16) + s + '</span><span class="status"><span class="dot dot--' + (i === 3 ? 'warn' : 'success') + '"></span>' + (i === 3 ? 'syncing' : 'healthy') + '</span></div>'; }).join('')) +
        panel('Where time goes', '<div>' + ['Validate 38%', 'Act 31%', 'Identify 18%', 'Decide 13%'].map(function (s, i) { var pct = [38, 31, 18, 13][i]; return '<div><div class="row between"><span>' + s.split(' ')[0] + '</span><span class="mono">' + pct + '%</span></div><div class="bar"><div class="bar__fill"></div></div></div>'; }).join('') + '</div>') +
      '</div>';
  }

  function wire(root) {
    U.$$('[data-range]', root).forEach(function (b) { b.addEventListener('click', function () { DST.range = this.getAttribute('data-range'); render(root); }); });
    U.$('[data-newrun]', root) && U.$('[data-newrun]', root).addEventListener('click', function () { U.toast('New run queued', { kind: 'accent' }); });
    U.$('[data-refresh]', root) && U.$('[data-refresh]', root).addEventListener('click', function () { render(root); U.toast('Dashboard refreshed', { kind: 'success' }); });
    U.$('[data-actq]', root) && U.$('[data-actq]', root).addEventListener('input', function () { DST.actq = this.value; render(root); var i = U.$('[data-actq]', root); if (i) { i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (e) {} } });
  }

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.dashboard = render;
})(window);
