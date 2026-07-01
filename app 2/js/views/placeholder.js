/* Placeholder view — on-brand "designed next" state so every nav route is live. */
(function (w) {
  var U = w.UI;
  var BLURB = {
    chat: 'AI workspace — ask across every connected source; answers trace back to provenance.',
    dashboard: 'The composed system — KPIs, a blueprint chart and a live activity feed.',
    inbox: 'Meeting notification center — captured signals routed to the right initiative.',
    products: 'Product catalog — master/detail workspace mapping products to initiatives.',
    launches: 'Launch tracker — board + self-computing timeline from Decide to Shipped.',
    livechat: 'Real-time team channel — Discord-style presence and threads.',
    pages: 'Notion-grade documentation workspace with linked references.',
    calendar: 'Scheduling workspace — Google-Calendar-style planning around launches.',
    sources: 'Web scraping & ingestion — connect sources, watch the sync lifecycle.',
    data: 'Knowledge-graph node browser — the full validated entity table.',
    graph: 'Validation graph explorer — entities, signals and grounded edges.',
    reports: 'Cited synthesis reports — R/10 confidence, layered breakdowns, provenance.',
    team: 'Members, roles & permissions across the workspace.',
    activity: 'Immutable activity log — every privileged action, timestamped.',
    integrations: 'Airbyte-style connectors — authorize once, signal flows in.',
    billing: 'Plan & usage — seats, signal volume, invoices.',
    settings: 'Sectioned workspace settings with a calm save bar.',
    help: 'Help center — searchable docs and contact.'
  };
  var ICONMAP = { chat: 'spark', dashboard: 'home', inbox: 'inbox', products: 'grid', launches: 'rocket', livechat: 'users', pages: 'file', calendar: 'calendar', sources: 'layers', data: 'db', graph: 'share', reports: 'chart', team: 'team', activity: 'activity', integrations: 'plug', billing: 'card', settings: 'settings', help: 'help' };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.placeholder = function (root) {
    var sec = (location.hash.replace(/^#\/?/, '').split('/')[0]) || 'dashboard';
    root.innerHTML =
      '<div class="view__pad fade-in">' +
        '<div class="phead"><div class="phead__title">' +
          '<div class="eyebrow">' + (w.navLabel ? w.navLabel(sec) : sec).toUpperCase() + '</div>' +
          '<h1>' + U.esc(w.navLabel ? w.navLabel(sec) : sec) + '</h1>' +
        '</div></div>' +
        '<div class="empty" style="border:1px dashed var(--frame);border-radius:10px;padding:72px 24px;">' +
          '<div class="empty__icon" style="width:52px;height:52px">' + w.icon(ICONMAP[sec] || 'grid', 24) + '</div>' +
          '<h3 style="font-size:17px;margin-top:4px">Designed next</h3>' +
          '<p style="max-width:440px;line-height:1.6">' + U.esc(BLURB[sec] || 'This surface is being rebuilt on the Atmosphor design system.') + '</p>' +
          '<div class="row gap2" style="margin-top:8px"><span class="chip chip--mono">ON THE ROADMAP</span>' +
          '<a class="btn btn--pill btn--primary" href="#/initiatives">See the built flagship ' + w.icon('arrowR', 14) + '</a></div>' +
        '</div>' +
      '</div>';
  };
})(window);
