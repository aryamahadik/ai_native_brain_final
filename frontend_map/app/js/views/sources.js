/* SOURCES & SCRAPES — connectors + sync lifecycle (Airbyte-style). */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var SST = { filter: 'all' };
  var SOURCES = [
    { id: 'stripe', name: 'Stripe', cat: 'Billing', status: 'healthy', schedule: 'every 5m', records: '128k', last: '2m', stage: 4 },
    { id: 'sentry', name: 'Sentry', cat: 'Errors', status: 'healthy', schedule: 'every 5m', records: '54k', last: '5m', stage: 4 },
    { id: 'zendesk', name: 'Zendesk', cat: 'Support', status: 'syncing', schedule: 'every 15m', records: '31k', last: 'now', stage: 2 },
    { id: 'notion', name: 'Notion', cat: 'Docs', status: 'syncing', schedule: 'hourly', records: '4.2k', last: 'now', stage: 1 },
    { id: 'datadog', name: 'Datadog', cat: 'APM', status: 'healthy', schedule: 'every 10m', records: '92k', last: '8m', stage: 4 },
    { id: 'mixpanel', name: 'Mixpanel', cat: 'Analytics', status: 'error', schedule: 'hourly', records: '18k', last: '3h', stage: 0 },
    { id: 'web1', name: 'competitor-pricing.com', cat: 'Web scrape', status: 'healthy', schedule: 'daily', records: '1.1k', last: '6h', stage: 4 },
    { id: 'gh', name: 'GitHub', cat: 'Code', status: 'healthy', schedule: 'on push', records: '7.3k', last: '12m', stage: 4 }
  ];
  var STAGES = ['Queued', 'Extracting', 'Transforming', 'Loading', 'Synced'];
  var STC = { healthy: ['success', 'Synced'], syncing: ['accent', 'Syncing'], error: ['danger', 'Error'] };

  function list() { return SOURCES.filter(function (s) { return SST.filter === 'all' || s.status === SST.filter; }); }
  function render(root) {
    root.innerHTML =
      '<div class="view__pad" style="max-width:1100px">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">INGESTION</div><h1>Sources &amp; scrapes</h1>' +
          '<div class="phead__sub"><span class="status"><span class="dot dot--success"></span>' + SOURCES.filter(function (s) { return s.status === 'healthy'; }).length + ' healthy</span><span>·</span><span class="status"><span class="dot dot--accent"></span>' + SOURCES.filter(function (s) { return s.status === 'syncing'; }).length + ' syncing</span><span>·</span><span class="status"><span class="dot dot--danger"></span>' + SOURCES.filter(function (s) { return s.status === 'error'; }).length + ' error</span></div></div>' +
          '<button class="btn btn--accent btn--pill" data-connect>' + w.icon('plus', 14) + 'Connect source</button></div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' +
          list().map(function (s) {
            var st = STC[s.status];
            return '<div class="card card--pad" data-src="' + s.id + '" style="cursor:pointer">' +
              '<div class="row between" style="margin-bottom:12px"><div class="row gap3">' + U.brandLogo(s.name, 36) +
              '<div class="col gap1"><span class="strong">' + esc(s.name) + '</span><span class="mono faint" style="font-size:var(--t-micro)">' + esc(s.cat).toUpperCase() + '</span></div></div>' +
              '<span class="status" style="font-size:var(--t-xs)"><span class="dot dot--' + st[0] + '"></span>' + st[1] + '</span></div>' +
              '<div class="ladder" style="margin-bottom:10px">' + STAGES.map(function (_, i) { return '<span class="ladder__seg ' + (i < s.stage ? 'ladder__seg--done' : i === s.stage && s.status !== 'error' ? 'ladder__seg--current' : '') + '" style="width:100%;flex:1' + (i === s.stage && s.status === 'error' ? ';background:var(--danger)' : '') + '"></span>'; }).join('') + '</div>' +
              '<div class="row between faint" style="font-size:var(--t-xs)"><span class="mono">' + (s.status === 'error' ? 'auth expired' : STAGES[s.stage]) + '</span><span class="mono">' + s.records + ' records · ' + s.last + ' ago</span></div></div>';
          }).join('') + '</div></div>';
    U.$$('[data-src]', root).forEach(function (c) { c.addEventListener('click', function () { srcDrawer(SOURCES.find(function (s) { return s.id === this.getAttribute('data-src'); }.bind(this))); }); });
    U.$('[data-connect]', root) && U.$('[data-connect]', root).addEventListener('click', function () { U.toast('Connect a new source (prototype)'); });
  }
  function srcDrawer(s) {
    if (!s) return; var st = STC[s.status];
    U.drawer({ eyebrow: 'SOURCE · ' + esc(s.cat).toUpperCase(), title: s.name, body:
      '<div class="col gap4"><div class="row between"><span class="status"><span class="dot dot--' + st[0] + '"></span>' + st[1] + '</span><span class="mono faint" style="font-size:var(--t-xs)">' + s.schedule + '</span></div>' +
      '<div class="field"><span class="label">Sync lifecycle</span><div class="steprail" style="padding:0">' + STAGES.map(function (st2, i) {
        var done = i < s.stage, cur = i === s.stage && s.status !== 'error', err = i === s.stage && s.status === 'error';
        return '<div class="step ' + (done ? 'step--done' : '') + ' ' + (cur ? 'step--current' : '') + '"><div class="step__rail"><span class="step__dot"' + (err ? ' style="border-color:var(--danger);color:var(--danger)"' : '') + '>' + (done ? w.icon('check', 11) : (i + 1)) + '</span>' + (i < STAGES.length - 1 ? '<span class="step__line"></span>' : '') + '</div><div class="step__body"><div class="step__t">' + st2 + '</div></div></div>';
      }).join('') + '</div></div>' +
      (s.status === 'error' ? '<div class="cockpit-banner">' + w.icon('flag', 14) + 'Auth token expired — reconnect to resume.</div><button class="btn btn--accent btn--pill">Reconnect</button>' : '<div class="row gap5"><div class="col gap1"><span class="metric__label">Records</span><span class="metric__value" style="font-size:24px">' + s.records + '</span></div><div class="vline" style="height:38px"></div><div class="col gap1"><span class="metric__label">Last sync</span><span class="metric__value" style="font-size:24px">' + s.last + '</span></div></div><button class="btn btn--pill" data-sync>' + w.icon('bolt', 14) + 'Sync now</button>') +
      '</div>', onMount: function (n) { U.$('[data-sync]', n) && U.$('[data-sync]', n).addEventListener('click', function () { U.toast('Sync triggered', { kind: 'accent' }); }); } });
  }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.sources = function (el) {
    var f = [['all', 'layers', 'All sources', SOURCES.length], ['healthy', 'check', 'Healthy', SOURCES.filter(function (s) { return s.status === 'healthy'; }).length], ['syncing', 'bolt', 'Syncing', SOURCES.filter(function (s) { return s.status === 'syncing'; }).length], ['error', 'flag', 'Needs attention', SOURCES.filter(function (s) { return s.status === 'error'; }).length]];
    el.innerHTML = U.subnavShell({ sub: 'INGESTION', title: 'Sources',
      actions: '<button class="btn btn--icon btn--ghost btn--sm" data-connect title="Connect">' + w.icon('plus', 15) + '</button>',
      body: '<div class="subnav__group">Status</div>' + f.map(function (x) { return U.subItem({ icon: x[1], label: x[2], badge: x[3], badgeAccent: x[0] === 'error' && x[3] > 0, active: SST.filter === x[0], attr: ' data-f="' + x[0] + '"' }); }).join('') });
    U.$$('[data-f]', el).forEach(function (b) { b.addEventListener('click', function () { SST.filter = this.getAttribute('data-f'); w.VIEWS.sources(U.$('#view')); U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-f') === SST.filter); }); }); });
    U.$('[data-connect]', el) && U.$('[data-connect]', el).addEventListener('click', function () { U.toast('Connect a new source'); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.sources = render;
})(window);
