/* Atmos app shell — sidebar (MasterPanel) + topbar + hash router. */
(function (w) {
  var U = w.UI, S = w.Store;

  /* ---------- responsive density (scale-to-fit) ----------
     Every page's max-widths were composed for a laptop-width canvas (~DESIGN_W css
     px at 0.8). On a wider monitor that same fixed canvas would either jam content
     to one side or float it in the middle, leaving half the screen empty. So in AUTO
     mode we scale the WHOLE app by zoom = viewportWidth / DESIGN_W: the effective css
     layout width stays constant, so a big monitor renders the exact laptop layout —
     just physically larger. No new gutters, no tiny UI. Laptops (≤ DESIGN_W) stay at
     0.8, identical to before. Topbar cycles Auto → 80 → 90 → 100 → Auto. */
  var DESIGN_W = 1800;            // 1440px laptop ÷ 0.8 — the width the app was drawn for
  function autoZoom() {
    var px = w.innerWidth || DESIGN_W;
    var z = px / DESIGN_W;
    if (z < 0.8) z = 0.8;         // laptops & smaller: unchanged
    if (z > 1.6) z = 1.6;         // cap so ultra-wide doesn't blow the UI up
    return Math.round(z * 100) / 100;
  }
  function zoomLabel() { return S.state.zoomAuto ? 'Auto' : Math.round(S.state.zoom * 100) + '%'; }
  function applyZoom(app) { app.style.zoom = S.state.zoom; app.style.setProperty('--zoom', S.state.zoom); }

  var NAV = [
    { title: 'Pinned', items: [
      { id: 'chat', label: 'Chat', icon: 'spark' },
      { id: 'dashboard', label: 'Dashboard', icon: 'home' },
      { id: 'tasks', label: 'My tasks', icon: 'check' },
      { id: 'inbox', label: 'Inbox', icon: 'inbox', badge: 3 }
    ]},
    { title: 'Work', items: [
      { id: 'products', label: 'Products', icon: 'grid' },
      { id: 'initiatives', label: 'Initiatives', icon: 'star' },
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

  /* Resolve a route arg (usually a raw id like "i1") to a human label for the crumb. */
  function crumbArgLabel(section, arg) {
    if (!arg) return '';
    if (section === 'initiatives' && S.getInitiative) {
      var it = S.getInitiative(arg);
      if (it && it.name) return it.name;
    }
    /* prettify slug-style args ("promo-rules" → "Promo rules"); leave bare ids untouched */
    if (/[a-z0-9]+[-_][a-z0-9]/i.test(arg)) {
      return arg.replace(/[-_]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    }
    return arg;
  }

  function renderTopbar(active, arg) {
    /* Breadcrumb segments are real hash links — clicking a parent routes there via the
       existing hashchange router. Parent crumbs are muted links; the current page is bold. */
    var sep = w.icon('chevRight', 14);
    var segs = ['<a class="crumb__link" href="#/dashboard">' + U.esc(S.state.workspace) + '</a>'];
    if (arg) {
      segs.push('<a class="crumb__link" href="#/' + active + '">' + labelFor(active) + '</a>');
      segs.push('<b data-crumbarg>' + U.esc(crumbArgLabel(active, arg)) + '</b>');
    } else {
      segs.push('<b>' + labelFor(active) + '</b>');
    }
    var crumb = '<div class="crumb">' + segs.join(sep) + '</div>';
    return '<header class="topbar">' + crumb +
      '<div class="topbar__spacer"></div>' +
      '<div class="cmd" data-cmd>' + w.icon('search', 14) + '<span>Search or jump to…</span><kbd>⌘K</kbd></div>' +
      '<button class="btn btn--icon btn--ghost" data-quickadd title="Quick add">' + w.icon('plus', 16) + '</button>' +
      '<button class="btn btn--icon btn--ghost" data-bell title="Notifications" style="position:relative">' + w.icon('bell', 16) + '<span class="dot dot--accent" style="position:absolute;top:5px;right:5px"></span></button>' +
      '<button class="btn btn--sm" data-density title="Display density (Auto adapts to screen size)">' + zoomLabel() + '</button>' +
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
    app.setAttribute('data-route', r.section);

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
      /* cycle Auto → 80 → 90 → 100 → Auto */
      if (S.state.zoomAuto) { S.state.zoomAuto = false; S.state.zoom = 0.8; }
      else {
        var steps = [0.8, 0.9, 1.0]; var i = steps.indexOf(S.state.zoom);
        if (i === -1 || i === steps.length - 1) { S.state.zoomAuto = true; S.state.zoom = autoZoom(); }
        else { S.state.zoom = steps[i + 1]; }
      }
      applyZoom(app); this.textContent = zoomLabel();
      try { localStorage.setItem('atmos-zoom-mode', S.state.zoomAuto ? 'auto' : String(S.state.zoom)); } catch (e) {}
    });
    U.$('[data-cmd]', app).addEventListener('click', function () { U.toast('Command palette — ⌘K (not wired in this prototype)'); });
    U.$('[data-quickadd]', app).addEventListener('click', function (e) {
      U.menu(this, [
        { label: 'New initiative', icon: 'star', onClick: newInitiativeFlow },
        { label: 'New page', icon: 'file', onClick: function () { location.hash = '#/pages'; U.toast('New page — start typing', { kind: 'accent' }); } },
        { label: 'New report', icon: 'chart', onClick: newReportFlow }
      ]);
    });
    U.$('[data-bell]', app).addEventListener('click', function () { location.hash = '#/inbox'; });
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
  w.openNewReport = newReportFlow;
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

  /* ---------- accent color theme ----------
     The whole UI is driven by a single accent (orange by default). The picker in
     Settings → Appearance swaps ONLY that accent — every other surface, text and
     semantic colour is untouched. We override the accent CSS variables inline on
     <html>, which wins over both the light and dark token blocks, and derive the
     supporting tints (accent-2 / -weak / -line / on-accent) from the chosen hue so
     hovers, focus rings and chips all stay in key. */
  var ACCENT_KEY = 'atmos-accent';
  var ACCENT_VARS = ['--accent', '--accent-2', '--accent-weak', '--accent-line', '--on-accent'];
  /* a broad palette of plain-English colours; first entry is the built-in default */
  var ACCENT_COLORS = [
    { name: 'Orange', hex: '#ff6300', def: true },
    { name: 'Amber', hex: '#f59e0b' }, { name: 'Gold', hex: '#d4a017' },
    { name: 'Yellow', hex: '#eab308' }, { name: 'Lime', hex: '#84cc16' },
    { name: 'Green', hex: '#22a55a' }, { name: 'Emerald', hex: '#10b981' },
    { name: 'Teal', hex: '#14b8a6' }, { name: 'Cyan', hex: '#06b6d4' },
    { name: 'Sky', hex: '#0ea5e9' }, { name: 'Blue', hex: '#2f74e0' },
    { name: 'Indigo', hex: '#4f46e5' }, { name: 'Violet', hex: '#7c3aed' },
    { name: 'Purple', hex: '#9333ea' }, { name: 'Magenta', hex: '#c026d3' },
    { name: 'Pink', hex: '#ec4899' }, { name: 'Rose', hex: '#f43f5e' },
    { name: 'Red', hex: '#e23b2e' }, { name: 'Crimson', hex: '#c0223a' },
    { name: 'Maroon', hex: '#9b2c2c' }, { name: 'Brown', hex: '#92592f' },
    { name: 'Coral', hex: '#fb6f57' }, { name: 'Salmon', hex: '#f4836b' },
    { name: 'Olive', hex: '#7a801f' }, { name: 'Forest', hex: '#1f7a44' },
    { name: 'Mint', hex: '#3ec9a0' }, { name: 'Turquoise', hex: '#1ab7b0' },
    { name: 'Navy', hex: '#27428a' }, { name: 'Slate', hex: '#5a6b85' },
    { name: 'Steel', hex: '#5f7a9b' }, { name: 'Plum', hex: '#7e417a' },
    { name: 'Lavender', hex: '#9b87de' }, { name: 'Fuchsia', hex: '#d220a8' },
    { name: 'Charcoal', hex: '#3c3a37' }
  ];
  function hexToRgb(hex) {
    hex = String(hex).replace('#', '');
    if (hex.length === 3) hex = hex.split('').map(function (c) { return c + c; }).join('');
    var n = parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function applyAccent(hex) {
    var el = document.documentElement;
    if (!hex || hex.toLowerCase() === ACCENT_COLORS[0].hex) {
      ACCENT_VARS.forEach(function (p) { el.style.removeProperty(p); });  // back to default orange tokens
      return;
    }
    var rgb = hexToRgb(hex);
    var lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
    var on = lum > 150 ? '#1b1815' : '#ffffff';
    var lighter = rgb.map(function (c) { return Math.round(c + (255 - c) * 0.22); });
    el.style.setProperty('--accent', hex);
    el.style.setProperty('--accent-2', 'rgb(' + lighter.join(',') + ')');
    el.style.setProperty('--accent-weak', 'rgba(' + rgb.join(',') + ',.13)');
    el.style.setProperty('--accent-line', 'rgba(' + rgb.join(',') + ',.30)');
    el.style.setProperty('--on-accent', on);
  }
  function currentAccent() {
    try { return localStorage.getItem(ACCENT_KEY) || ACCENT_COLORS[0].hex; } catch (e) { return ACCENT_COLORS[0].hex; }
  }
  function setAccent(hex) {
    applyAccent(hex);
    try { localStorage.setItem(ACCENT_KEY, hex); } catch (e) {}
  }
  w.AccentTheme = { COLORS: ACCENT_COLORS, apply: applyAccent, set: setAccent, current: currentAccent };

  /* boot */
  function boot() {
    try {
      var t = localStorage.getItem('atmos-theme'); if (t) S.state.theme = t;
      var zm = localStorage.getItem('atmos-zoom-mode');
      if (zm && zm !== 'auto') { var z = parseFloat(zm); if (z) { S.state.zoomAuto = false; S.state.zoom = z; } }
    } catch (e) {}
    if (S.state.zoomAuto) S.state.zoom = autoZoom();
    document.documentElement.setAttribute('data-theme', S.state.theme);
    applyAccent(currentAccent());
    var app = U.el('<div class="app"></div>'); applyZoom(app);
    document.body.appendChild(app);

    /* keep AUTO density in sync as the window/monitor changes */
    w.addEventListener('resize', function () {
      if (!S.state.zoomAuto) return;
      var z = autoZoom(); if (z === S.state.zoom) return;
      S.state.zoom = z; applyZoom(app);
      var btn = U.$('[data-density]', app); if (btn) btn.textContent = zoomLabel();
    });
    if (!location.hash) location.hash = '#/initiatives';
    mount();
    w.addEventListener('hashchange', mount);
    S.subscribe(function () { /* re-render current view in place */ var r = route(); var view = U.$('#view'); if (view) { var fn = (w.VIEWS && w.VIEWS[r.section]) || w.VIEWS.placeholder; fn(view, r.arg); } });
    window.addEventListener('keydown', function (e) { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); U.toast('Command palette (prototype)'); } });
  }
  w.ATMOS_REMOUNT = mount;
  w.ATMOS_BOOT = boot;
})(window);
