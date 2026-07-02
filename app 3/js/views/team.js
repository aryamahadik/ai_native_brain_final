/* TEAM — members, roles & permissions. Subnav = role filters; main = members table. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var TT = { filter: 'all', q: '' };
  var EXTRA = { al: { email: 'alberto@acme.co', perm: 'Owner', last: 'now', pres: 'online' }, ng: { email: 'nadia@acme.co', perm: 'Admin', last: '4m', pres: 'online' }, pk: { email: 'priya@acme.co', perm: 'Member', last: '1h', pres: 'away' }, jm: { email: 'james@acme.co', perm: 'Member', last: '3h', pres: 'dnd' }, sl: { email: 'sofia@acme.co', perm: 'Admin', last: '20m', pres: 'online' }, dh: { email: 'derek@acme.co', perm: 'Member', last: '2d', pres: 'offline' } };
  var PENDING = [{ email: 'lena@acme.co', role: 'Design', when: '2d' }, { email: 'omar@acme.co', role: 'Eng', when: '5d' }];

  function members() { var q = TT.q.trim().toLowerCase(); return S.state.members.filter(function (m) { var e = EXTRA[m.id]; if (TT.filter === 'admin') { if (['Owner', 'Admin'].indexOf(e.perm) < 0) return false; } else if (TT.filter !== 'all' && m.role.toLowerCase() !== TT.filter) return false; if (q && (m.name + ' ' + e.email + ' ' + m.role + ' ' + e.perm).toLowerCase().indexOf(q) < 0) return false; return true; }); }
  function render(root) {
    root.innerHTML =
      '<div class="view__pad view__pad--wide">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">WORKSPACE</div><h1>Team</h1></div>' +
          '<button class="btn btn--accent btn--pill" data-invite>' + w.icon('plus', 14) + 'Invite member</button></div>' +
        '<div class="kpis" style="margin-bottom:18px">' +
          '<div class="kpi"><span class="kpi__l">Members</span><span class="kpi__v">' + String(S.state.members.length).padStart(2, '0') + '</span></div>' +
          '<div class="kpi"><span class="kpi__l">Admins</span><span class="kpi__v">03</span></div>' +
          '<div class="kpi"><span class="kpi__l">Pending invites</span><span class="kpi__v">' + String(PENDING.length).padStart(2, '0') + '</span></div>' +
          '<div class="kpi"><span class="kpi__l">Seats used</span><span class="kpi__v">6 <span style="font-size:14px;color:var(--text-3)">/ 8</span></span></div>' +
        '</div>' +
        '<div class="card card--pad row between" style="margin-bottom:16px;align-items:center">' +
          '<div class="col gap1"><span class="eyebrow">PLAN</span><span class="strong" style="font-size:var(--t-subtitle)">Growth · 8 seats</span><span class="faint" style="font-size:var(--t-xs)">Unlimited initiatives, SSO, and audit log included.</span></div>' +
          '<div class="col gap2" style="align-items:flex-end"><div class="row gap1">' + Array.from({ length: 8 }, function (_, i) { return '<span style="width:16px;height:6px;border-radius:3px;display:inline-block;background:' + (i < 6 ? 'var(--accent)' : 'var(--fill-2)') + '"></span>'; }).join('') + '</div><span class="faint mono" style="font-size:var(--t-xs)">6 of 8 seats used</span></div>' +
        '</div>' +
        (TT.filter === 'pending' ? pendingTable() :
        '<div class="search" style="width:280px;margin-bottom:12px">' + w.icon('search', 14) + '<input class="input" data-tq placeholder="Search members…" value="' + esc(TT.q) + '"></div>' +
        (members().length ? '' : '<div class="empty" style="padding:32px;text-align:center;color:var(--text-3);font-size:var(--t-sm)">No members match “' + esc(TT.q) + '”.</div>') +
        (members().length ?
        '<table class="tbl tbl--card"><thead><tr><th>Member</th><th>Role</th><th>Permission</th><th>Status</th><th>Last active</th><th></th></tr></thead><tbody>' +
          members().map(function (m) { var e = EXTRA[m.id];
            return '<tr><td><div class="row gap3 person-row" data-person="' + m.id + '" style="cursor:pointer">' + U.avatar(m.name, {}) + '<div class="col"><span class="strong" style="font-size:var(--t-sm)">' + esc(m.name) + '</span><span class="mono faint" style="font-size:var(--t-micro)">' + esc(e.email) + '</span></div></div></td>' +
              '<td><span class="role-pill">' + esc(m.role) + '</span></td>' +
              '<td><span style="font-size:var(--t-sm);color:var(--text-2)">' + esc(e.perm) + '</span></td>' +
              '<td><span class="status" style="font-size:var(--t-xs)"><span class="pres pres--' + e.pres + '"></span>' + e.pres + '</span></td>' +
              '<td class="mono faint" style="font-size:var(--t-xs)">' + esc(e.last) + (e.last === 'now' ? '' : ' ago') + '</td>' +
              '<td class="td-right"><button class="btn btn--icon btn--ghost btn--sm" data-mmenu="' + m.id + '">' + w.icon('dots', 15) + '</button></td></tr>';
          }).join('') + '</tbody></table>' : '')) +
      '</div>';
    U.$('[data-invite]', root) && U.$('[data-invite]', root).addEventListener('click', inviteModal);
    var tq = U.$('[data-tq]', root); if (tq) tq.addEventListener('input', function () { TT.q = this.value; render(root); var n = U.$('[data-tq]', root); if (n) { n.focus(); n.setSelectionRange(TT.q.length, TT.q.length); } });
    U.$$('[data-mmenu]', root).forEach(function (b) { b.addEventListener('click', function () { var id = this.getAttribute('data-mmenu'); U.menu(this, [{ label: 'Change role', icon: 'team' }, { label: 'Change permission', icon: 'settings' }, { sep: true }, { label: 'Remove from workspace', icon: 'trash', danger: true, onClick: function () { U.toast('Removed ' + S.member(id).name); } }]); }); });
  }
  function pendingTable() {
    return '<table class="tbl"><thead><tr><th>Email</th><th>Invited as</th><th>Sent</th><th></th></tr></thead><tbody>' + PENDING.map(function (p) {
      return '<tr><td class="mono" style="font-size:var(--t-sm);color:var(--text-2)">' + esc(p.email) + '</td><td><span class="role-pill">' + esc(p.role) + '</span></td><td class="mono faint" style="font-size:var(--t-xs)">' + p.when + ' ago</td><td class="td-right"><button class="btn btn--sm">Resend</button> <button class="btn btn--sm btn--ghost">Revoke</button></td></tr>';
    }).join('') + '</tbody></table>';
  }
  function inviteModal() {
    /* role + permission use our spec dropdown (U.dd → .menu popover), never a native <select> */
    var inv = { role: 'PM', perm: 'Member' };
    var roleDD = U.dd({ value: inv.role, placeholder: 'Role', options: ['PM', 'Eng', 'Design', 'Data'].map(function (r) { return { value: r, label: r }; }), onChange: function (v) { inv.role = v; } });
    var permDD = U.dd({ value: inv.perm, placeholder: 'Permission', options: [{ value: 'Member', label: 'Member' }, { value: 'Admin', label: 'Admin' }], onChange: function (v) { inv.perm = v; } });
    U.modal({ eyebrow: 'INVITE', title: 'Add a teammate', body:
      '<div class="col gap4"><div class="field"><span class="label">Work email</span><input class="input" placeholder="name@acme.co"></div>' +
      '<div class="row gap3"><div class="field grow"><span class="label">Role</span>' + roleDD + '</div><div class="field grow"><span class="label">Permission</span>' + permDD + '</div></div></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), (function () { var b = U.el('<button class="btn btn--accent btn--pill">Send invite</button>'); b.addEventListener('click', function () { U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); U.toast('Invite sent', { kind: 'success' }); }); return b; })()] });
  }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.team = function (el) {
    var f = [['all', 'users', 'All members', S.state.members.length], ['admin', 'settings', 'Admins', 3], ['eng', 'bolt', 'Engineering', 2], ['pm', 'star', 'Product', 2], ['design', 'spark', 'Design', 1], ['pending', 'clock', 'Pending invites', PENDING.length]];
    el.innerHTML = U.subnavShell({ sub: 'WORKSPACE', title: 'Team',
      actions: '<button class="btn btn--icon btn--ghost btn--sm" data-invite title="Invite">' + w.icon('plus', 15) + '</button>',
      body: '<div class="subnav__group">Filter</div>' + f.map(function (x) { return U.subItem({ icon: x[1], label: x[2], badge: x[3], active: TT.filter === x[0], attr: ' data-f="' + x[0] + '"' }); }).join('') });
    U.$$('[data-f]', el).forEach(function (b) { b.addEventListener('click', function () { TT.filter = this.getAttribute('data-f'); w.VIEWS.team(U.$('#view')); U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-f') === TT.filter); }); }); });
    U.$('[data-invite]', el) && U.$('[data-invite]', el).addEventListener('click', inviteModal);
  };
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.team = render;
})(window);
