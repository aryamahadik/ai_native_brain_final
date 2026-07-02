/* ACTIVITY LOG — immutable, timestamped. Subnav = filters; main = grouped timeline. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var AT = { filter: 'all', q: '' };
  var LOG = [
    { day: 'Today', items: [
      { who: 'ng', verb: 'shipped', what: 'Edge cache for coupon rules', kind: 'ship', when: '09:42' },
      { who: 'al', verb: 'advanced', what: '“Promo-code failures” to Act', kind: 'update', when: '09:21' },
      { who: 'sl', verb: 'anchored', what: 'a hypothesis on “SOC-2 audit log gaps”', kind: 'update', when: '08:58' },
      { who: 'system', verb: 'connected', what: 'Amberline source', kind: 'create', when: '08:30' }
    ] },
    { day: 'Yesterday', items: [
      { who: 'jm', verb: 'created', what: '“Reduce Stripe involuntary churn”', kind: 'create', when: '16:10' },
      { who: 'pk', verb: 'commented', what: 'on “Mobile sign-up drop”', kind: 'update', when: '14:22' },
      { who: 'al', verb: 'archived', what: '“Legacy coupon engine deprecation”', kind: 'delete', when: '11:05' }
    ] },
    { day: 'Mon 22 Jun', items: [
      { who: 'sl', verb: 'verified', what: 'task gate on “Async tax recompute”', kind: 'ship', when: '15:40' },
      { who: 'system', verb: 'flagged', what: '3 covenants for review', kind: 'update', when: '10:12' }
    ] }
  ];
  var KIND = { create: ['success', 'plus'], update: ['accent', 'edit'], ship: ['accent', 'rocket'], delete: ['danger', 'archive'] };

  function render(root) {
    var rows = [], q = AT.q.trim().toLowerCase();
    var people = {}, total = 0;
    LOG.forEach(function (g) { g.items.forEach(function (i) { total++; if (i.who !== 'system') people[i.who] = 1; }); });
    var pCount = Object.keys(people).length;
    var last = (LOG[0] && LOG[0].items[0]) ? (LOG[0].day + ' · ' + LOG[0].items[0].when) : '—';
    LOG.forEach(function (g) { g.items.forEach(function (i) {
      var pass = AT.filter === 'all' || i.kind === AT.filter || (AT.filter === 'system' && i.who === 'system');
      if (pass && q) { var who = i.who === 'system' ? 'atmos system' : S.member(i.who).name; pass = (who + ' ' + i.verb + ' ' + i.what + ' ' + i.kind).toLowerCase().indexOf(q) > -1; }
      if (pass) rows.push(Object.assign({ day: g.day }, i));
    }); });
    root.innerHTML =
      '<div class="view__pad view__pad--wide" style="padding-left:0;padding-right:0">' +
        '<div class="phead" style="padding:0 30px"><div class="phead__title"><div class="eyebrow">AUDIT</div><h1>Activity log</h1><div class="phead__sub"><span class="num">' + rows.length + '</span><span>events</span><span>·</span><span>immutable · timestamped</span></div></div>' +
          '<div class="row gap2"><button class="btn btn--icon btn--ghost" data-refresh title="Refresh">' + w.icon('refresh', 15) + '</button><button class="btn" data-export>' + w.icon('upload', 14) + 'Export log</button></div></div>' +
        '<div style="padding:0 30px"><div class="row gap5" style="margin-bottom:12px">' +
          '<div class="col gap1"><span class="metric__label">Events</span><span class="metric__value" style="font-size:20px">' + total + '</span></div>' +
          '<div class="vline" style="height:30px"></div><div class="col gap1"><span class="metric__label">People</span><span class="metric__value" style="font-size:20px">' + pCount + '</span></div>' +
          '<div class="vline" style="height:30px"></div><div class="col gap1"><span class="metric__label">Last activity</span><span class="strong mono" style="font-size:var(--t-sm)">' + esc(last) + '</span></div></div>' +
          '<div class="search" style="width:320px;margin-bottom:12px;position:relative">' + w.icon('search', 14) + '<input class="input" data-aq placeholder="Search activity…" value="' + esc(AT.q) + '">' + (AT.q ? '<button class="btn btn--icon btn--ghost btn--sm" data-aqclear title="Clear search">' + w.icon('x', 12) + '</button>' : '') + '</div></div>' +
        (rows.length ? '' : '<div class="empty" style="padding:32px 30px;color:var(--text-3);font-size:var(--t-sm)">No activity matches “' + esc(AT.q) + '”.</div>') +
        (rows.length ?
        '<div style="padding:0 30px"><table class="tbl tbl--card"><thead><tr><th style="width:48px"></th><th>Actor</th><th>Action</th><th>Type</th><th class="td-right">When</th></tr></thead><tbody>' +
        rows.map(function (i, idx) {
          var k = KIND[i.kind];
          return '<tr data-row="' + idx + '" style="cursor:pointer"><td><span class="empty__icon" style="width:28px;height:28px;border-style:solid;border-radius:0;color:var(--' + k[0] + ')">' + w.icon(k[1], 13) + '</span></td>' +
            '<td style="width:170px">' + (i.who === 'system' ? '<span class="status" style="font-size:var(--t-sm)"><span class="brand__mark" style="width:20px;height:20px;border-radius:5px"><i style="width:8px;height:8px"></i></span>Atmos</span>' : '<span class="row gap2">' + U.avatar(S.member(i.who).name, { cls: 'avatar--sm' }) + '<span style="font-size:var(--t-sm);color:var(--text)">' + esc(S.member(i.who).name) + '</span></span>') + '</td>' +
            '<td><span class="muted" style="font-size:var(--t-sm)">' + esc(i.verb) + '</span> <span style="font-size:var(--t-sm);color:var(--text)">' + esc(i.what) + '</span></td>' +
            '<td><span class="role-pill">' + i.kind + '</span></td>' +
            '<td class="td-right mono faint" style="font-size:var(--t-xs);width:130px;white-space:nowrap">' + esc(i.day) + ' · ' + i.when + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '') +
      '</div>';
    U.$('[data-export]', root) && U.$('[data-export]', root).addEventListener('click', function () { U.toast('Exported activity log'); });
    U.$('[data-refresh]', root) && U.$('[data-refresh]', root).addEventListener('click', function () { render(root); U.toast('Activity refreshed', { kind: 'success' }); });
    U.$('[data-aqclear]', root) && U.$('[data-aqclear]', root).addEventListener('click', function () { AT.q = ''; render(root); var n = U.$('[data-aq]', root); if (n) n.focus(); });
    var aq = U.$('[data-aq]', root); if (aq) aq.addEventListener('input', function () { AT.q = this.value; render(root); var n = U.$('[data-aq]', root); if (n) { n.focus(); n.setSelectionRange(AT.q.length, AT.q.length); } });
    U.$$('[data-row]', root).forEach(function (tr) { tr.addEventListener('click', function () { openDetail(rows[+this.getAttribute('data-row')]); }); });
  }

  function openDetail(i) {
    if (!i) return;
    var k = KIND[i.kind];
    var actor = i.who === 'system'
      ? '<span class="status"><span class="brand__mark" style="width:22px;height:22px;border-radius:5px"><i style="width:9px;height:9px"></i></span>Atmos</span>'
      : '<span class="row gap2">' + U.avatar(S.member(i.who).name, {}) + '<span style="color:var(--text)">' + esc(S.member(i.who).name) + '</span></span>';
    function field(label, val) {
      return '<div style="display:flex;flex-direction:column;gap:4px;padding:12px 0;border-bottom:1px solid var(--line)">' +
        '<div class="eyebrow">' + label + '</div><div style="font-size:var(--t-sm);color:var(--text)">' + val + '</div></div>';
    }
    U.drawer({
      eyebrow: 'AUDIT EVENT',
      title: i.verb.charAt(0).toUpperCase() + i.verb.slice(1) + ' · ' + i.kind,
      body:
        '<div class="row gap2" style="align-items:center;padding-bottom:12px;border-bottom:1px solid var(--line)">' +
          '<span class="empty__icon" style="width:36px;height:36px;border-style:solid;border-radius:0;color:var(--' + k[0] + ')">' + w.icon(k[1], 16) + '</span>' +
          '<div style="font-size:15px;letter-spacing:-.01em;color:var(--text-strong)">' + esc(i.what) + '</div></div>' +
        field('Actor', actor) +
        field('Action', '<span class="muted">' + esc(i.verb) + '</span> ' + esc(i.what)) +
        field('Type', '<span class="role-pill">' + i.kind + '</span>') +
        field('When', '<span class="mono">' + esc(i.day) + ' · ' + i.when + '</span>') +
        '<div style="padding-top:16px;color:var(--faint);font-size:var(--t-xs)">This entry is immutable and permanently timestamped.</div>'
    });
  }
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.activity = function (el) {
    var f = [['all', 'activity', 'All activity'], ['create', 'plus', 'Created'], ['update', 'edit', 'Updated'], ['ship', 'rocket', 'Shipped'], ['delete', 'archive', 'Archived'], ['system', 'spark', 'System']];
    el.innerHTML = U.subnavShell({ sub: 'AUDIT', title: 'Activity',
      body: '<div class="subnav__group">Filter by type</div>' + f.map(function (x) { return U.subItem({ icon: x[1], label: x[2], active: AT.filter === x[0], attr: ' data-f="' + x[0] + '"' }); }).join('') });
    U.$$('[data-f]', el).forEach(function (b) { b.addEventListener('click', function () { AT.filter = this.getAttribute('data-f'); w.VIEWS.activity(U.$('#view')); U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-f') === AT.filter); }); }); });
  };
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.activity = render;
})(window);
