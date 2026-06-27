/* SETTINGS — local nav (subnav) + sectioned forms + quiet danger zone + save bar. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var SET = { pane: 'profile', dirty: false };
  var PANES = [['profile', 'team', 'Profile'], ['workspace', 'grid', 'Workspace'], ['notifications', 'bell', 'Notifications'], ['security', 'settings', 'Security'], ['api', 'bolt', 'API keys']];

  function render(root) {
    root.innerHTML =
      '<div class="view__pad" style="max-width:720px;margin:0 auto">' +
        '<div class="phead" style="margin-bottom:8px"><div class="phead__title"><div class="eyebrow">' + paneLabel().toUpperCase() + '</div><h1>' + paneLabel() + '</h1></div></div>' +
        '<div data-pane>' + paneBody() + '</div>' +
      '</div>' +
      '<div class="savebar" data-savebar style="' + (SET.dirty ? '' : 'transform:translateY(120%)') + '"><span class="faint" style="font-size:var(--t-xs)">Unsaved changes</span><div class="row gap2"><button class="btn btn--pill" data-cancel>Cancel</button><button class="btn btn--accent btn--pill" data-save>Save changes</button></div></div>';
    wire(root);
  }
  function paneLabel() { var p = PANES.find(function (x) { return x[0] === SET.pane; }); return p ? p[2] : 'Settings'; }

  function section(title, desc, body) {
    return '<div class="set-sec"><div class="set-sec__head"><h3 style="font-size:var(--t-subtitle)">' + esc(title) + '</h3>' + (desc ? '<p class="faint" style="font-size:var(--t-sm);margin-top:3px">' + esc(desc) + '</p>' : '') + '</div>' + body + '</div>';
  }
  function toggleRow(label, desc, on) {
    return '<div class="set-row"><div class="col gap1"><span class="strong" style="font-size:var(--t-sm)">' + esc(label) + '</span><span class="faint" style="font-size:var(--t-xs)">' + esc(desc) + '</span></div>' +
      '<label class="switch"><input type="checkbox" data-dirty' + (on ? ' checked' : '') + '><span class="switch__track"></span><span class="switch__thumb"></span></label></div>';
  }
  function paneBody() {
    if (SET.pane === 'profile') return section('Identity', 'How you appear across the workspace',
      '<div class="row gap4" style="align-items:center;margin-bottom:16px">' + U.avatar('Alberto Ruiz', { cls: 'avatar--lg' }) + '<button class="btn btn--sm">Change photo</button></div>' +
      '<div class="row gap3"><div class="field grow"><span class="label">Full name</span><input class="input" value="Alberto Ruiz" data-dirty></div><div class="field grow"><span class="label">Role</span><input class="input" value="Product Manager" data-dirty></div></div>' +
      '<div class="field" style="margin-top:12px"><span class="label">Work email</span><input class="input" value="alberto@acme.co" data-dirty></div>');
    if (SET.pane === 'workspace') return section('General', 'How this workspace is identified across the product',
      '<div class="row gap3"><div class="field grow"><span class="label">Workspace name</span><input class="input" value="Acme Capital · Diligence" data-dirty></div><div class="field grow"><span class="label">Data region</span><select class="select" data-dirty><option>EU · Frankfurt</option><option>US · Virginia</option></select></div></div>') +
      section('Automation', 'Control how much the agents do on their own', toggleRow('Autopilot', 'Agents act without manual approval', true) + toggleRow('Require citations', 'Every claim must link to a source', false)) +
      dangerZone('Delete workspace', 'Permanently remove this workspace and all its data.');
    if (SET.pane === 'security') return section('Authentication', 'Protect access to the workspace', toggleRow('Two-factor authentication', 'Require a second factor at sign-in', true) + toggleRow('SSO enforcement', 'Require SSO for all members', false) + toggleRow('Session timeout', 'Sign out idle sessions after 8h', true));
    if (SET.pane === 'api') return section('API keys', 'Programmatic access to your workspace',
      ['atmos_live_••••8f2a · created 2mo', 'atmos_test_••••11c0 · created 5d'].map(function (k) { return '<div class="set-row"><div class="row gap3"><span class="empty__icon" style="width:30px;height:30px;border-style:solid">' + w.icon('bolt', 14) + '</span><span class="mono" style="font-size:var(--t-xs);color:var(--text-2)">' + k + '</span></div><button class="btn btn--sm btn--danger">Revoke</button></div>'; }).join('') +
      '<button class="btn btn--pill" style="margin-top:14px">' + w.icon('plus', 14) + 'Create key</button>');
    if (SET.pane === 'notifications') return section('Notifications', 'What reaches your inbox', toggleRow('Meeting captures', 'Notify when a meeting produces signals', true) + toggleRow('Confidence thresholds', 'Notify when an initiative becomes decision-ready', true) + toggleRow('Mentions', 'Notify when someone @mentions you', true) + toggleRow('Weekly digest', 'A Monday summary of pipeline movement', false));
    return '<p class="faint">Pane</p>';
  }
  function dangerZone(title, desc) {
    return '<div class="card card--danger card--pad" style="margin-top:8px"><div class="row between"><div class="col gap1"><span class="strong" style="color:var(--danger)">' + esc(title) + '</span><span class="faint" style="font-size:var(--t-xs)">' + esc(desc) + '</span></div><button class="btn btn--danger btn--pill" data-danger>Delete</button></div></div>';
  }
  function wire(root) {
    U.$$('[data-dirty]', root).forEach(function (f) { f.addEventListener('input', mark); f.addEventListener('change', mark); });
    function mark() { if (!SET.dirty) { SET.dirty = true; var sb = U.$('[data-savebar]', root); if (sb) sb.style.transform = ''; } }
    U.$('[data-save]', root) && U.$('[data-save]', root).addEventListener('click', function () { SET.dirty = false; U.$('[data-savebar]', root).style.transform = 'translateY(120%)'; U.toast('Settings saved', { kind: 'success' }); });
    U.$('[data-cancel]', root) && U.$('[data-cancel]', root).addEventListener('click', function () { SET.dirty = false; render(root); });
    U.$('[data-danger]', root) && U.$('[data-danger]', root).addEventListener('click', function () { U.toast('Type the workspace name to confirm (prototype)', { kind: 'danger' }); });
  }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.settings = function (el) {
    el.innerHTML = U.subnavShell({ sub: 'WORKSPACE', title: 'Settings',
      body: '<div class="subnav__group">Settings</div>' + PANES.map(function (p) { return U.subItem({ icon: p[1], label: p[2], active: SET.pane === p[0], attr: ' data-pane="' + p[0] + '"' }); }).join('') });
    U.$$('[data-pane]', el).forEach(function (b) { b.addEventListener('click', function () { SET.pane = this.getAttribute('data-pane'); SET.dirty = false; w.VIEWS.settings(U.$('#view')); U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-pane') === SET.pane); }); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.settings = render;
})(window);
