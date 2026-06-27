/* Atmos app shell — sidebar (MasterPanel) + topbar + hash router. */
(function (w) {
  var U = w.UI, S = w.Store;

  var NAV = [
    { title: 'Pinned', items: [
      { id: 'chat', label: 'Chat', icon: 'spark' },
      { id: 'dashboard', label: 'Dashboard', icon: 'home' },
      { id: 'inbox', label: 'Inbox', icon: 'inbox', badge: 3 }
    ]},
    { title: 'Work', items: [
      { id: 'products', label: 'Products', icon: 'grid' },
      { id: 'initiatives', label: 'Initiatives', icon: 'star' },
      { id: 'tasks', label: 'My tasks', icon: 'check' },
      { id: 'launches', label: 'Launches', icon: 'rocket' },
      { id: 'livechat', label: 'Live chat', icon: 'users' },
      { id: 'pages', label: 'Pages', icon: 'file' },
      { id: 'calendar', label: 'Calendar', icon: 'calendar' }
    ]},
    { title: 'Knowledge', items: [
      { id: 'data', label: 'Data', icon: 'db' },
      { id: 'reports', label: 'Reports', icon: 'chart' }
    ]},
    { title: 'Setup', items: [
      { id: 'team', label: 'Team', icon: 'team' },
      { id: 'activity', label: 'Activity log', icon: 'activity' },
      { id: 'integrations', label: 'Integrations', icon: 'plug' },
      { id: 'billing', label: 'Billing', icon: 'card' },
      { id: 'settings', label: 'Settings', icon: 'settings' },
      { id: 'help', label: 'Help & docs', icon: 'help' }
    ]}
  ];
  w.NAV = NAV;
  function labelFor(id) { var l = id; NAV.forEach(function (g) { g.items.forEach(function (i) { if (i.id === id) l = i.label; }); }); return l; }
  w.navLabel = labelFor;

  function route() {
    var h = location.hash.replace(/^#\/?/, '');
    var parts = h.split('/');
    return { section: parts[0] || 'initiatives', arg: parts[1] || null };
  }

  function renderSidebar(active) {
    var navHtml = NAV.map(function (g) {
      return '<div class="nav-group"><div class="nav-group__title">' + g.title + '</div>' +
        g.items.map(function (it) {
          return '<a class="nav-item ' + (it.id === active ? 'nav-item--active' : '') + '" href="#/' + it.id + '" data-nav="' + it.id + '">' +
            '<span class="nav-item__icon">' + w.icon(it.icon, 16) + '</span>' +
            '<span class="nav-item__label">' + it.label + '</span>' +
            (it.badge ? '<span class="nav-item__badge">' + it.badge + '</span>' : '') + '</a>';
        }).join('') + '</div>';
    }).join('');

    return '<aside class="side">' +
      '<div class="brand"><span class="brand__mark"><i></i></span><span class="brand__name">Atmos</span></div>' +
      '<div class="ws" data-ws><span class="ws__tile" style="background:#1b1815">AC</span>' +
        '<div><div class="ws__name">' + S.state.workspace + '</div><div class="ws__plan">Growth plan</div></div>' +
        '<span class="ws__chev">' + w.icon('chevDown', 14) + '</span></div>' +
      '<nav class="nav">' + navHtml + '</nav>' +
      '<div class="acct" data-acct><span class="acct__av"><span class="avatar avatar--sm" style="background:' + U.avColor('Alberto Ruiz') + '">AR</span><span class="acct__pres"></span></span>' +
        '<div class="acct__meta"><div class="acct__name">Alberto Ruiz</div><div class="acct__status">Online</div></div></div>' +
      '</aside>';
  }

  function renderTopbar(active, arg) {
    var crumb = '<div class="crumb"><b>' + S.state.workspace + '</b>' + w.icon('chevRight', 14) +
      '<span>' + labelFor(active) + '</span>' + (arg ? w.icon('chevRight', 14) + '<b data-crumbarg>' + arg + '</b>' : '') + '</div>';
    var zoomPct = Math.round(S.state.zoom * 100);
    return '<header class="topbar">' + crumb +
      '<div class="topbar__spacer"></div>' +
      '<div class="cmd" data-cmd>' + w.icon('search', 14) + '<span>Search or jump to…</span><kbd>⌘K</kbd></div>' +
      '<button class="btn btn--icon btn--ghost" data-quickadd title="Quick add">' + w.icon('plus', 16) + '</button>' +
      '<button class="btn btn--icon btn--ghost" data-bell title="Notifications" style="position:relative">' + w.icon('bell', 16) + '<span class="dot dot--accent" style="position:absolute;top:5px;right:5px"></span></button>' +
      '<button class="btn btn--sm" data-density title="Display density">' + zoomPct + '%</button>' +
      '<button class="btn btn--icon btn--ghost" data-theme title="Theme">' + w.icon(S.state.theme === 'dark' ? 'sun' : 'moon', 16) + '</button>' +
      '</header>';
  }

  function mount() {
    var r = route();
    var app = U.$('.app');
    /* full-screen routes (no shell chrome) */
    if (r.section === 'auth') {
      app.setAttribute('data-subnav', '0');
      app.innerHTML = '<div class="view" id="view" style="width:100%"></div>';
      (w.VIEWS.auth || w.VIEWS.placeholder)(U.$('#view'));
      return;
    }
    app.innerHTML = renderSidebar(r.section) +
      '<div class="subnav" id="subnav"></div>' +
      '<main class="main">' + renderTopbar(r.section, r.arg) + '<div class="view" id="view"></div></main>';
    app.setAttribute('data-collapsed', S.state.collapsed ? '1' : '0');

    /* contextual secondary sidebar */
    var sub = w.SUBNAV && w.SUBNAV[r.section];
    if (sub) {
      app.setAttribute('data-subnav', '1');
      try { sub(U.$('#subnav'), r.arg); } catch (e) { console.error('subnav', e); app.setAttribute('data-subnav', '0'); }
    } else { app.setAttribute('data-subnav', '0'); }

    var view = U.$('#view');
    var fn = (w.VIEWS && w.VIEWS[r.section]) || w.VIEWS.placeholder;
    try { fn(view, r.arg); } catch (e) { view.innerHTML = '<div class="view__pad"><p class="faint">View error: ' + U.esc(e.message) + '</p></div>'; console.error(e); }

    wire(app);
  }

  function wire(app) {
    U.$('[data-theme]', app).addEventListener('click', function () {
      S.state.theme = S.state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', S.state.theme);
      try { localStorage.setItem('atmos-theme', S.state.theme); } catch (e) {}
      this.innerHTML = w.icon(S.state.theme === 'dark' ? 'sun' : 'moon', 16);
    });
    U.$('[data-density]', app).addEventListener('click', function () {
      var steps = [0.8, 0.9, 1.0]; var i = steps.indexOf(S.state.zoom); S.state.zoom = steps[(i + 1) % steps.length];
      app.style.zoom = S.state.zoom; app.style.setProperty('--zoom', S.state.zoom); this.textContent = Math.round(S.state.zoom * 100) + '%';
      try { localStorage.setItem('atmos-zoom', S.state.zoom); } catch (e) {}
    });
    U.$('[data-cmd]', app).addEventListener('click', function () { U.toast('Command palette — ⌘K (not wired in this prototype)'); });
    U.$('[data-quickadd]', app).addEventListener('click', function (e) {
      U.menu(this, [
        { label: 'New initiative', icon: 'star', onClick: newInitiativeFlow },
        { label: 'New page', icon: 'file', onClick: function () { location.hash = '#/pages'; U.toast('New page — start typing', { kind: 'accent' }); } },
        { label: 'New report', icon: 'chart', onClick: newReportFlow }
      ]);
    });
    U.$('[data-bell]', app).addEventListener('click', function () { U.toast('3 unread notifications', { kind: 'accent' }); });
    U.$('[data-ws]', app).addEventListener('click', function () {
      U.menu(this, [
        { label: 'Acme Capital · Diligence', icon: 'check' },
        { label: 'Northwind Fund', icon: 'grid' }, { sep: true },
        { label: 'Add workspace', icon: 'plus', onClick: function () { U.toast('Create or join a workspace'); } },
        { label: 'Workspace settings', icon: 'settings', onClick: function () { location.hash = '#/settings'; } }
      ]);
    });
    U.$('[data-acct]', app).addEventListener('click', function () {
      U.menu(this, [
        { label: 'Profile & account', icon: 'team', onClick: function () { location.hash = '#/settings'; } },
        { label: 'Set status', icon: 'spark', onClick: function () { U.toast('Presence: Online'); } }, { sep: true },
        { label: 'Sign out', icon: 'arrowR', onClick: function () { location.hash = '#/auth'; } }
      ]);
    });
  }

  /* ---------- quick-add flows ---------- */
  function choiceModal(o) {
    U.modal({ eyebrow: o.eyebrow, title: o.title,
      body: '<div class="col gap2">' + o.choices.map(function (c) {
        return '<button class="choice" data-k="' + c.key + '"><span class="choice__i">' + w.icon(c.icon, 18) + '</span><span class="choice__b"><span class="choice__t">' + c.title + '</span><span class="choice__d">' + c.desc + '</span></span>' + w.icon('arrowR', 15) + '</button>';
      }).join('') + '</div>',
      onMount: function (node, close) { U.$$('[data-k]', node).forEach(function (b) { b.addEventListener('click', function () { close(); o.onPick(this.getAttribute('data-k')); }); }); } });
  }
  function newInitiativeFlow() {
    choiceModal({ eyebrow: 'NEW INITIATIVE', title: 'How do you want to start?', choices: [
      { key: 'ai', icon: 'spark', title: 'With AI', desc: 'Atmos frames the problem with you in Chat' },
      { key: 'manual', icon: 'edit', title: 'Without AI', desc: 'Fill in the initiative yourself' }
    ], onPick: function (k) {
      if (k === 'ai') { location.hash = '#/chat'; U.toast('Frame your initiative with Atmos', { kind: 'accent' }); }
      else { location.hash = '#/initiatives'; setTimeout(function () { w.openNewInitiative && w.openNewInitiative(); }, 140); }
    } });
  }
  function newReportFlow() {
    choiceModal({ eyebrow: 'NEW REPORT', title: 'What is this report about?', choices: [
      { key: 'existing', icon: 'star', title: 'From an existing initiative', desc: 'Overview, tracking, or both' },
      { key: 'new', icon: 'spark', title: 'A new question', desc: 'Ask Atmos in Chat — no initiative needed' }
    ], onPick: function (k) {
      if (k === 'new') { location.hash = '#/chat'; U.toast('Ask your question — Atmos will synthesize a cited report', { kind: 'accent' }); }
      else reportFromInitiative();
    } });
  }
  function reportFromInitiative() {
    var inits = S.state.initiatives.filter(function (i) { return !i.archived; });
    var iniDD = { value: inits[0] ? inits[0].id : '', search: true, placeholder: 'Select initiative', searchPlaceholder: 'Search initiatives…',
      options: inits.map(function (i) { return { value: i.id, label: i.name }; }) };
    U.modal({ eyebrow: 'NEW REPORT', title: 'Report from an initiative',
      body: '<div class="col gap4"><div class="field"><span class="label">Initiative</span>' + U.dd(iniDD) + '</div></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), (function () { var b = U.el('<button class="btn btn--accent btn--pill">' + w.icon('spark', 14) + 'Generate report</button>'); b.addEventListener('click', function () { U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); U.toast('Generating report…', { kind: 'accent' }); setTimeout(function () { location.hash = '#/reports'; }, 800); }); return b; })()] });
  }

  /* boot */
  function boot() {
    try {
      var t = localStorage.getItem('atmos-theme'); if (t) S.state.theme = t;
      var z = parseFloat(localStorage.getItem('atmos-zoom')); if (z) S.state.zoom = z;
    } catch (e) {}
    document.documentElement.setAttribute('data-theme', S.state.theme);
    var app = U.el('<div class="app"></div>'); app.style.zoom = S.state.zoom; app.style.setProperty('--zoom', S.state.zoom);
    document.body.appendChild(app);
    if (!location.hash) location.hash = '#/initiatives';
    mount();
    w.addEventListener('hashchange', mount);
    S.subscribe(function () { /* re-render current view in place */ var r = route(); var view = U.$('#view'); if (view) { var fn = (w.VIEWS && w.VIEWS[r.section]) || w.VIEWS.placeholder; fn(view, r.arg); } });
    window.addEventListener('keydown', function (e) { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); U.toast('Command palette (prototype)'); } });
  }
  w.ATMOS_REMOUNT = mount;
  w.ATMOS_BOOT = boot;
})(window);
