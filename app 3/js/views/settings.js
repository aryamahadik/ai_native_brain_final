/* SETTINGS — premium account surface: sticky account-summary rail + sectioned
   forms + quiet danger zone + a save bar that appears only on change.
   Appearance controls (theme / accent / density) apply live, like the topbar. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc, icon = w.icon;
  var SET = { pane: 'profile', dirty: false };
  var PANES = [
    ['profile', 'team', 'Profile'],
    ['appearance', 'spark', 'Appearance'],
    ['workspace', 'grid', 'Workspace'],
    ['notifications', 'bell', 'Notifications'],
    ['security', 'settings', 'Security'],
    ['api', 'bolt', 'API keys']
  ];
  var ME = { name: 'Alberto Ruiz', role: 'Product Manager', email: 'alberto@acme.co',
    workspace: 'Acme Capital · Diligence', plan: 'Growth', region: 'EU · Frankfurt', since: 'Mar 2024' };
  var DESC = {
    profile: 'Your personal details and regional preferences',
    appearance: 'Theme, accent color and display density',
    workspace: 'Workspace identity, automation and data residency',
    notifications: 'Choose what reaches your inbox',
    security: 'Authentication and the devices signed in',
    api: 'Programmatic access to your workspace'
  };

  /* ------------------------------------------------------------- render ----- */
  function render(root) {
    root.innerHTML =
      '<div class="view__pad set">' +
        '<div class="phead set__head"><div class="phead__title"><div class="eyebrow">WORKSPACE SETTINGS</div>' +
          '<h1>' + paneLabel() + '</h1>' +
          '<div class="phead__sub">' + esc(DESC[SET.pane] || '') + '</div></div></div>' +
        '<div class="set-grid">' +
          '<aside class="set-aside">' + asideCard() + '</aside>' +
          '<div class="set-main" data-pane>' + paneBody() + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="savebar" data-savebar style="transform:translate(-50%,' + (SET.dirty ? '0' : '160%') + ')">' +
        '<span class="savebar__dot"></span><span class="savebar__t">Unsaved changes</span>' +
        '<div class="row gap2"><button class="btn btn--pill" data-cancel>Cancel</button>' +
        '<button class="btn btn--accent btn--pill" data-save>Save changes</button></div></div>';
    wire(root);
  }
  function paneLabel() { var p = PANES.find(function (x) { return x[0] === SET.pane; }); return p ? p[2] : 'Settings'; }

  /* ----------------------------------------------------- account summary ---- */
  function asideCard() {
    return '<div class="set-id">' +
        '<div class="set-id__top">' + U.avatar(ME.name, { cls: 'avatar--xl' }) +
          '<div class="set-id__who"><span class="set-id__name">' + esc(ME.name) + '</span>' +
            '<span class="set-id__role">' + esc(ME.role) + '</span>' +
            '<span class="status set-id__on" style="font-size:var(--t-2xs);margin-top:5px"><span class="dot dot--success"></span>Online</span></div>' +
        '</div>' +
        '<div class="set-id__rows">' +
          metaRow('Email', ME.email, true) +
          metaRow('Workspace', ME.workspace) +
          '<button class="set-id__row set-id__row--link" data-goplan><span class="set-id__l">Plan</span>' +
            '<span class="set-id__v"><span class="set-id__plan">' + esc(ME.plan) + '</span>' + icon('chevRight', 13) + '</span></button>' +
          metaRow('Data region', ME.region, true) +
          metaRow('Member since', ME.since, true) +
        '</div>' +
        '<div class="set-id__sec">' +
          '<span class="set-id__chip"><span class="dot dot--success"></span>2FA on</span>' +
          '<span class="set-id__chip set-id__chip--off">SSO off</span>' +
        '</div>' +
      '</div>';
  }
  function metaRow(l, v, mono) {
    return '<div class="set-id__row"><span class="set-id__l">' + esc(l) + '</span>' +
      '<span class="set-id__v ' + (mono ? 'mono' : '') + '">' + esc(v) + '</span></div>';
  }

  /* ------------------------------------------------------------ sections ---- */
  function section(title, desc, body) {
    return '<div class="set-sec"><div class="set-sec__head"><h3>' + esc(title) + '</h3>' +
      (desc ? '<p class="set-sec__desc">' + esc(desc) + '</p>' : '') + '</div>' + body + '</div>';
  }
  function toggleRow(label, desc, on) {
    return '<div class="set-row"><div class="col gap1"><span class="strong" style="font-size:var(--t-sm)">' + esc(label) + '</span>' +
      '<span class="faint" style="font-size:var(--t-xs)">' + esc(desc) + '</span></div>' +
      '<label class="switch"><input type="checkbox" data-dirty' + (on ? ' checked' : '') + '><span class="switch__track"></span><span class="switch__thumb"></span></label></div>';
  }
  function seg(name, opts, active) {
    return '<div class="seg seg--box set-seg" data-seg="' + name + '">' + opts.map(function (o) {
      return '<button type="button" class="seg__item ' + (String(o.v) === String(active) ? 'seg__item--active' : '') + '" data-val="' + o.v + '">' + o.l + '</button>';
    }).join('') + '</div>';
  }
  function field(label, val, attr) {
    return '<div class="field"><span class="label">' + esc(label) + '</span><input class="input" value="' + esc(val) + '"' + (attr || ' data-dirty') + '></div>';
  }
  function selectField(label, options, attr) {
    return '<div class="field"><span class="label">' + esc(label) + '</span><select class="select"' + (attr || ' data-dirty') + '>' +
      options.map(function (o) { return '<option>' + esc(o) + '</option>'; }).join('') + '</select></div>';
  }

  function colorGrid() {
    var AT = w.AccentTheme, cur = (AT.current() || '').toLowerCase();
    return '<div class="cgrid">' + AT.COLORS.map(function (c) {
      var on = c.hex.toLowerCase() === cur;
      return '<button type="button" class="cswatch' + (on ? ' cswatch--on' : '') + '" data-color="' + c.hex + '" title="' + esc(c.name) + '" aria-pressed="' + on + '">' +
        '<span class="cswatch__dot" style="background:' + c.hex + '">' + (on ? icon('check', 12) : '') + '</span>' +
        '<span class="cswatch__name">' + esc(c.name) + (c.def ? ' <span class="faint">· default</span>' : '') + '</span>' +
      '</button>';
    }).join('') + '</div>';
  }

  /* -------------------------------------------------------------- panes ----- */
  function paneBody() {
    if (SET.pane === 'profile') return (
      section('Identity', 'How you appear across the workspace',
        '<div class="set-photo">' + U.avatar(ME.name, { cls: 'avatar--xl' }) +
          '<div class="col gap1"><button class="btn btn--sm">Change photo</button>' +
            '<span class="faint" style="font-size:var(--t-2xs)">JPG, PNG or GIF · up to 4 MB</span></div></div>' +
        '<div class="set-2col">' + field('Full name', ME.name) + field('Role', ME.role) + '</div>' +
        field('Work email', ME.email)) +
      section('Regional', 'Localization for dates, times and language',
        '<div class="set-2col">' + selectField('Time zone', ['(GMT+01:00) Madrid', '(GMT+00:00) London', '(GMT−5:00) New York']) +
          selectField('Language', ['English (US)', 'English (UK)', 'Español', 'Deutsch']) + '</div>' +
        '<div class="set-2col">' + selectField('Date format', ['31 Jan 2026', 'Jan 31, 2026', '2026-01-31']) +
          selectField('Start of week', ['Monday', 'Sunday']) + '</div>'));

    if (SET.pane === 'appearance') return (
      section('Theme', 'Choose a light or dark surface for the whole product',
        seg('theme', [{ v: 'light', l: 'Light' }, { v: 'dark', l: 'Dark' }], S.state.theme)) +
      section('Accent color', 'One accent color across the product. Only the accent changes — every other surface, text and tone stays exactly the same.',
        colorGrid()) +
      section('Display density', 'Scale the interface to fit your screen. Auto adapts to the window size.',
        seg('density', [{ v: 'auto', l: 'Auto' }, { v: '0.8', l: '80%' }, { v: '0.9', l: '90%' }, { v: '1', l: '100%' }],
          S.state.zoomAuto ? 'auto' : S.state.zoom)));

    if (SET.pane === 'workspace') return (
      section('General', 'How this workspace is identified across the product',
        '<div class="set-2col">' + field('Workspace name', 'Acme Capital · Diligence') +
          selectField('Data region', ['EU · Frankfurt', 'US · Virginia', 'AP · Singapore']) + '</div>' +
        field('Workspace URL', 'acme-diligence', ' data-dirty')) +
      section('Automation', 'Control how much the agents do on their own',
        toggleRow('Autopilot', 'Agents act without manual approval', true) +
        toggleRow('Require citations', 'Every claim must link to a source', false) +
        toggleRow('Auto-archive stale initiatives', 'Archive after 90 days of no activity', false)) +
      dangerZone('Delete workspace', 'Permanently remove this workspace and all of its data.'));

    if (SET.pane === 'notifications') return (
      section('Activity', 'Real-time alerts as work happens',
        toggleRow('Meeting captures', 'Notify when a meeting produces signals', true) +
        toggleRow('Confidence thresholds', 'Notify when an initiative becomes decision-ready', true) +
        toggleRow('Mentions', 'Notify when someone @mentions you', true)) +
      section('Summaries', 'Periodic digests, delivered by email',
        toggleRow('Weekly digest', 'A Monday summary of pipeline movement', false) +
        toggleRow('Monthly report', 'A roll-up of decisions and outcomes', true)));

    if (SET.pane === 'security') return (
      section('Authentication', 'Protect access to the workspace',
        toggleRow('Two-factor authentication', 'Require a second factor at sign-in', true) +
        toggleRow('SSO enforcement', 'Require SSO for all members', false) +
        toggleRow('Idle session timeout', 'Sign out idle sessions after 8 hours', true)) +
      section('Active sessions', 'Devices currently signed in to your account',
        SESSIONS.map(sessionRow).join('') +
        '<button class="btn btn--sm btn--danger" style="margin-top:14px" data-signout>' + icon('bolt', 13) + 'Sign out everywhere</button>'));

    if (SET.pane === 'api') return (
      section('API keys', 'Programmatic access to your workspace',
        KEYS.map(keyRow).join('') +
        '<button class="btn btn--pill" style="margin-top:14px" data-newkey>' + icon('plus', 14) + 'Create key</button>'));

    return '<p class="faint">Pane</p>';
  }

  var SESSIONS = [
    ['MacBook Pro · Chrome', 'Madrid, ES', 'Active now', true],
    ['iPhone 15 · Atmos app', 'Madrid, ES', '2 hours ago', false],
    ['Windows · Edge', 'Lisbon, PT', '3 days ago', false]
  ];
  function sessionRow(s) {
    return '<div class="set-row"><div class="row gap3"><span class="set-dev">' + icon(s[0].indexOf('iPhone') > -1 ? 'card' : 'grid', 15) + '</span>' +
      '<div class="col gap1"><span class="strong" style="font-size:var(--t-sm)">' + esc(s[0]) + '</span>' +
        '<span class="mono faint" style="font-size:var(--t-2xs)">' + esc(s[1]) + ' · ' + esc(s[2]) + '</span></div></div>' +
      (s[3] ? '<span class="set-cur-tag">This device</span>' : '<button class="btn btn--sm btn--ghost" data-revoke-session>Revoke</button>') + '</div>';
  }

  var KEYS = [
    ['Production', 'atmos_live_••••8f2a', 'Created 2 months ago · last used 4h ago'],
    ['Test', 'atmos_test_••••11c0', 'Created 5 days ago · never used']
  ];
  function keyRow(k) {
    return '<div class="set-row"><div class="row gap3"><span class="set-dev">' + icon('bolt', 15) + '</span>' +
      '<div class="col gap1"><span class="strong" style="font-size:var(--t-sm)">' + esc(k[0]) + ' <span class="mono faint" style="font-weight:400">' + esc(k[1]) + '</span></span>' +
        '<span class="faint" style="font-size:var(--t-2xs)">' + esc(k[2]) + '</span></div></div>' +
      '<button class="btn btn--sm btn--danger" data-revoke-key>Revoke</button></div>';
  }

  function dangerZone(title, desc) {
    return '<div class="set-danger"><div class="col gap1"><span class="set-danger__t">' + esc(title) + '</span>' +
      '<span class="faint" style="font-size:var(--t-xs)">' + esc(desc) + '</span></div>' +
      '<button class="btn btn--danger btn--pill" data-danger>Delete</button></div>';
  }

  /* --------------------------------------------------- live appearance ------ */
  function setTheme(t) {
    S.state.theme = t;
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('atmos-theme', t); } catch (e) {}
    var tb = document.querySelector('button[data-theme]'); if (tb) tb.innerHTML = icon(t === 'dark' ? 'sun' : 'moon', 16);
  }
  function setDensity(v) {
    var app = document.querySelector('.app'), db = document.querySelector('[data-density]');
    if (v === 'auto') {
      S.state.zoomAuto = true;
      try { localStorage.setItem('atmos-zoom-mode', 'auto'); } catch (e) {}
      window.dispatchEvent(new Event('resize'));            // shell recomputes + relabels
    } else {
      S.state.zoomAuto = false; S.state.zoom = v;
      if (app) { app.style.zoom = v; app.style.setProperty('--zoom', v); }
      try { localStorage.setItem('atmos-zoom-mode', String(v)); } catch (e) {}
      if (db) db.textContent = Math.round(v * 100) + '%';
    }
  }

  /* -------------------------------------------------------------- wire ------ */
  function wire(root) {
    U.$$('[data-dirty]', root).forEach(function (f) { f.addEventListener('input', mark); f.addEventListener('change', mark); });
    function mark() { if (!SET.dirty) { SET.dirty = true; var sb = U.$('[data-savebar]', root); if (sb) sb.style.transform = 'translate(-50%,0)'; } }

    var saveBtn = U.$('[data-save]', root);
    if (saveBtn) saveBtn.addEventListener('click', function () { SET.dirty = false; U.$('[data-savebar]', root).style.transform = 'translate(-50%,160%)'; U.toast('Settings saved', { kind: 'success' }); });
    var cancelBtn = U.$('[data-cancel]', root);
    if (cancelBtn) cancelBtn.addEventListener('click', function () { SET.dirty = false; render(root); });

    var danger = U.$('[data-danger]', root); if (danger) danger.addEventListener('click', confirmDanger);
    var goplan = U.$('[data-goplan]', root); if (goplan) goplan.addEventListener('click', function () { location.hash = '#/billing'; });
    var newkey = U.$('[data-newkey]', root); if (newkey) newkey.addEventListener('click', createKey);
    var signout = U.$('[data-signout]', root); if (signout) signout.addEventListener('click', function () { U.toast('Signed out of all other sessions', { kind: 'success' }); });
    U.$$('[data-revoke-session]', root).forEach(function (b) { b.addEventListener('click', function () { U.toast('Session revoked', { kind: 'success' }); this.closest('.set-row').style.opacity = '.4'; }); });
    U.$$('[data-revoke-key]', root).forEach(function (b) { b.addEventListener('click', function () { U.toast('API key revoked', { kind: 'danger' }); this.closest('.set-row').style.opacity = '.4'; }); });

    /* accent swatches — live */
    U.$$('[data-color]', root).forEach(function (b) { b.addEventListener('click', function () {
      var hex = this.getAttribute('data-color');
      w.AccentTheme.set(hex);
      U.$$('[data-color]', root).forEach(function (s) {
        var on = s.getAttribute('data-color').toLowerCase() === hex.toLowerCase();
        s.classList.toggle('cswatch--on', on); s.setAttribute('aria-pressed', on);
        var dot = U.$('.cswatch__dot', s); if (dot) dot.innerHTML = on ? icon('check', 12) : '';
      });
      U.toast('Accent color updated', { kind: 'accent' });
    }); });

    /* theme / density segmented controls — live, like the topbar */
    U.$$('.set-seg', root).forEach(function (segEl) {
      var name = segEl.getAttribute('data-seg');
      U.$$('[data-val]', segEl).forEach(function (b) { b.addEventListener('click', function () {
        var val = this.getAttribute('data-val');
        U.$$('[data-val]', segEl).forEach(function (x) { x.classList.remove('seg__item--active'); });
        this.classList.add('seg__item--active');
        if (name === 'theme') setTheme(val);
        else if (name === 'density') setDensity(val === 'auto' ? 'auto' : parseFloat(val));
      }); });
    });
  }

  function createKey() {
    U.modal({ eyebrow: 'API', title: 'Create API key',
      body: '<div class="col gap4"><div class="field"><span class="label">Name</span><input class="input" placeholder="e.g. Production ingest" data-name></div>' +
        '<div class="field"><span class="label">Environment</span><select class="select"><option>Live</option><option>Test</option></select></div>' +
        '<p class="bill__note mono faint">The key is shown once at creation. Store it somewhere safe.</p></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'),
        (function () { var b = U.el('<button class="btn btn--accent btn--pill">Create key</button>'); b.addEventListener('click', function () { U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); U.toast('API key created', { kind: 'success' }); }); return b; })()] });
  }

  function confirmDanger() {
    U.modal({ eyebrow: 'DELETE WORKSPACE', title: 'Delete this workspace?',
      body: '<p class="faint" style="font-size:var(--t-sm);line-height:1.6">This permanently removes the workspace and all of its data. This can\'t be undone. Type <b class="strong">DELETE</b> to confirm.</p><div class="field" style="margin-top:12px"><input class="input" data-confirm placeholder="DELETE" autocomplete="off"></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), (function () { var b = U.el('<button class="btn btn--danger btn--pill" disabled>Delete workspace</button>'); b.addEventListener('click', function () { U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); U.toast('Workspace deletion requested (prototype)', { kind: 'danger' }); }); return b; })()],
      onMount: function (m) { var i = U.$('[data-confirm]', m), btn = U.$('.btn--danger', m); if (i) { i.focus(); i.addEventListener('input', function () { btn.disabled = this.value.trim().toUpperCase() !== 'DELETE'; }); } } });
  }

  /* ------------------------------------------------------------ subnav ------ */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.settings = function (el) {
    el.innerHTML = U.subnavShell({ sub: 'WORKSPACE', title: 'Settings',
      body: '<div class="subnav__group">Settings</div>' + PANES.map(function (p) { return U.subItem({ icon: p[1], label: p[2], active: SET.pane === p[0], attr: ' data-pane="' + p[0] + '"' }); }).join('') });
    U.$$('[data-pane]', el).forEach(function (b) { b.addEventListener('click', function () { SET.pane = this.getAttribute('data-pane'); SET.dirty = false; w.VIEWS.settings(U.$('#view')); U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-pane') === SET.pane); }); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.settings = render;
})(window);
