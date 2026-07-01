/* INBOX — notification center. Subnav = folders (per kind); main = list + reading pane.
   Each notification kind has its own reading-pane template via the TYPES registry:
   a tailored opening header (medallion + meta) + a kind-specific hero card + kind-specific
   actions. Keep the kind list in sync with the INBOX data in data.js. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc, icon = w.icon;
  var IST = { folder: 'all', selected: null, q: '' };

  /* ---- notification taxonomy: one entry per kind the system emits ---- */
  var TYPES = {
    meeting:     { icon: 'calendar', label: 'Meeting',     tint: 'neutral', folder: 'Captured',  hero: meetingHero,     actions: meetingActions },
    mention:     { icon: 'team',     label: 'Mention',     tint: 'neutral', folder: 'Captured',  hero: mentionHero,     actions: mentionActions },
    signal:      { icon: 'target',   label: 'Signal',      tint: 'accent',  folder: 'Intelligence', hero: signalHero,   actions: signalActions },
    decision:    { icon: 'check',    label: 'Decision',    tint: 'accent',  folder: 'Intelligence', hero: decisionHero, actions: decisionActions },
    task:        { icon: 'flag',     label: 'Act task',    tint: 'warn',    folder: 'Work',      hero: taskHero,        actions: taskActions },
    launch:      { icon: 'rocket',   label: 'Launch',      tint: 'success', folder: 'Work',      hero: launchHero,      actions: launchActions },
    integration: { icon: 'plug',     label: 'Integration', tint: 'danger',  folder: 'System',    hero: integrationHero, actions: integrationActions },
    digest:      { icon: 'inbox',    label: 'Digest',      tint: 'neutral', folder: 'System',    hero: digestHero,      actions: digestActions }
  };
  function T(kind) { return TYPES[kind] || TYPES.meeting; }

  /* ---- folders (subnav) ---- */
  function matches(i, f) {
    if (f === 'all') return true;
    if (f === 'unread') return i.unread;
    return i.kind === f;
  }
  function items() {
    var q = (IST.q || '').trim().toLowerCase();
    return S.state.inbox.filter(function (i) {
      if (!matches(i, IST.folder)) return false;
      if (!q) return true;
      return ((i.title || '') + ' ' + (i.body || '') + ' ' + (i.from || '') + ' ' + (i.code || '')).toLowerCase().indexOf(q) >= 0;
    });
  }

  var FOLDERS = [
    { k: 'all', icon: 'inbox', label: 'All' },
    { k: 'unread', icon: 'spark', label: 'Unread' },
    { k: 'sep' },
    { k: 'meeting', icon: 'calendar', label: 'Meetings' },
    { k: 'mention', icon: 'team', label: 'Mentions' },
    { k: 'signal', icon: 'target', label: 'Signals' },
    { k: 'decision', icon: 'check', label: 'Decisions' },
    { k: 'task', icon: 'flag', label: 'Act tasks' },
    { k: 'launch', icon: 'rocket', label: 'Launches' },
    { k: 'integration', icon: 'plug', label: 'Integrations' },
    { k: 'digest', icon: 'inbox', label: 'Digests' }
  ];
  function folderLabel() { var f = FOLDERS.filter(function (x) { return x.k === IST.folder; })[0]; return f ? f.label : 'All'; }

  /* ================= LIST ================= */
  function render(root) {
    var list = items();
    var unread = S.state.inbox.filter(function (i) { return i.unread; }).length;
    if ((!IST.selected || !S.state.inbox.some(function (i) { return i.id === IST.selected; })) && list.length) IST.selected = list[0].id;
    root.innerHTML =
      '<div class="split inbox-split">' +
        '<div class="inbox-list-col">' +
          '<div class="row between inbox-list-col__head">' +
            '<div class="col gap1"><span class="eyebrow">' + esc(folderLabel().toUpperCase()) + '</span>' +
              '<h2 style="font-size:17px" class="row gap2" >Inbox' + (unread ? '<span class="ntag ntag--accent" style="font-size:var(--t-2xs)">' + unread + '</span>' : '') + '</h2></div>' +
            '<button class="btn btn--sm" data-readall' + (unread ? '' : ' disabled') + '>' + icon('check', 13) + 'Mark all read</button></div>' +
          '<div class="inbox-list-col__search"><span class="input input--sm row gap2" style="align-items:center">' + icon('search', 13) +
            '<input data-search placeholder="Search inbox" value="' + esc(IST.q || '') + '" style="border:0;background:none;outline:none;flex:1;color:inherit;font:inherit"></span></div>' +
          '<div data-list class="inbox-list-col__scroll">' + (list.length ? list.map(itemRow).join('') : emptyList()) + '</div></div>' +
        '<div class="split__main nread-wrap"><div data-reading class="nread-col">' +
          readingPane(S.state.inbox.find(function (i) { return i.id === IST.selected; })) + '</div></div>' +
      '</div>';
    wire(root);
  }
  function emptyList() { return '<div class="empty" style="padding:48px 24px"><div class="empty__icon">' + icon('inbox', 20) + '</div><p>Nothing in ' + esc(folderLabel().toLowerCase()) + '.</p></div>'; }

  function itemRow(i) {
    var t = T(i.kind);
    return '<div class="swipe" data-swipe="' + i.id + '">' +
      '<div class="swipe__bg swipe__bg--archive">' + icon('archive', 16) + '<span>Archive</span></div>' +
      '<div class="swipe__bg swipe__bg--delete"><span>Delete</span>' + icon('trash', 16) + '</div>' +
      '<div class="inbox-item ' + (i.unread ? 'inbox-item--unread' : '') + ' ' + (i.id === IST.selected ? 'inbox-item--active' : '') + '" data-sel="' + i.id + '">' +
      '<span class="inbox-item__icon nmedal nmedal--' + t.tint + '">' + icon(t.icon, 15) + '</span>' +
      '<div class="inbox-item__body">' +
        '<div class="inbox-item__top">' + (i.unread ? '<span class="dot dot--accent"></span>' : '') +
          '<span class="ntag ntag--' + t.tint + '">' + esc(t.label) + '</span>' +
          '<span class="inbox-item__when">' + esc(i.when) + '</span></div>' +
        '<div class="inbox-item__t" style="margin-top:3px">' + esc(i.title) + '</div>' +
        '<div class="inbox-item__sub">' + esc(i.body) + '</div></div></div></div>';
  }

  /* ================= READING PANE ================= */
  function readingPane(i) {
    if (!i) return '<div class="empty"><div class="empty__icon">' + icon('inbox', 22) + '</div><h3 style="font-size:16px">Inbox zero</h3><p>Nothing selected in this folder.</p></div>';
    var t = T(i.kind), init = i.initiative ? S.getInitiative(i.initiative) : null;
    return '<div class="fade-in nread">' +
      notifHeader(i, t) +
      (t.hero ? t.hero(i, init) : '') +
      (init ? routedCard(init) : '') +
      tagRow(i) +
      actionBar(i, t) +
      '</div>';
  }

  /* the OPENING template — shared shell, type-tinted medallion + clean meta line */
  function notifHeader(i, t) {
    var ent = i.code ? '<span class="ent-code">' + esc(i.code) + '</span>' : '';
    var src = sourceLead(i);
    return '<div class="nhead">' +
      '<span class="nhead__medal nmedal nmedal--' + t.tint + '">' + icon(t.icon, 20) + '</span>' +
      '<div class="nhead__main">' +
        '<div class="row gap2" style="align-items:center"><span class="eyebrow">' + esc(t.label.toUpperCase()) + '</span>' + ent +
          '<span class="faint mono" style="font-size:var(--t-2xs)">' + esc(i.when) + ' ago</span></div>' +
        '<h1 class="nhead__title">' + esc(i.title) + '</h1>' +
        '<div class="row gap2 nhead__src">' + src + '<span class="faint" style="font-size:var(--t-xs)">' + esc(i.body) + '</span></div>' +
      '</div></div>';
  }
  function sourceLead(i) {
    var from = i.from || 'Atmos';
    if (i.who) return U.avatar(memberName(i.who) || from) ;
    if (/^(atmos|integrations|calendar)/i.test(from)) {
      if (i.tool) return U.brandLogo(i.tool, 18);
      return '<span class="nmedal nmedal--xs nmedal--neutral">' + icon('spark', 12) + '</span>';
    }
    return U.avatar(from);
  }
  function memberName(who) { var m = (S.state.members || []).filter(function (x) { return x.id === who; })[0]; return m ? m.name : null; }

  function routedCard(init) {
    return '<div class="card card--fill card--pad nrouted"><div class="row between">' +
      '<div class="col gap1"><span class="eyebrow">ROUTED TO INITIATIVE</span>' +
        '<span class="strong">' + (w.iniCode ? '<span class="ent-code">' + w.iniCode(init) + '</span> ' : '') + esc(init.name) + '</span></div>' +
      '<a class="btn btn--pill" href="#/initiatives/' + init.id + '">Open ' + icon('arrowR', 13) + '</a></div></div>';
  }
  function tagRow(i) {
    if (!i.tags || !i.tags.length) return '';
    return '<div class="row gap2 nread__tags">' + i.tags.map(function (tg) { return '<span class="chip chip--mono">' + esc(tg).toUpperCase() + '</span>'; }).join('') + '</div>';
  }
  function actionBar(i, t) {
    var acts = t.actions ? t.actions(i) : '<button class="btn btn--accent btn--pill" data-reply>Reply</button>';
    return '<div class="nread__foot">' + acts + '</div>' +
      '<div class="nread__hint faint">Swipe a message in the list ← archive · → delete</div>';
  }

  /* ================= PER-KIND HERO CARDS ================= */
  function statTriplet(rows) {
    return '<div class="row gap5 nstats">' + rows.map(function (r, k) {
      return (k ? '<div class="vline" style="height:38px"></div>' : '') +
        '<div class="col gap1"><span class="metric__label">' + esc(r.label) + '</span>' +
        '<span class="metric__value ' + (r.accent ? 'metric__value--accent' : '') + '" style="font-size:24px">' + esc(String(r.v)) + '</span></div>';
    }).join('') + '</div>';
  }

  function meetingHero(i) {
    var m = i.meta || { dur: '—', actions: 0, signals: 0, decisions: 0 };
    var its = (i.actionItems || []).map(function (a) {
      return '<div class="nrow"><span class="nrow__lead">' + U.avatar(memberName(a.who) || 'A') + '</span>' +
        '<span class="nrow__t">' + esc(a.t) + '</span>' +
        (a.routed ? '<span class="chip chip--mono chip--ok">ROUTED</span>' : '<span class="chip chip--mono">OPEN</span>') + '</div>';
    }).join('');
    return '<div class="card card--pad nhero">' +
      '<div class="row between" style="margin-bottom:12px"><span class="eyebrow">CAPTURED FROM MEETING</span>' +
        '<span class="status" style="font-size:var(--t-xs)">' + icon('clock', 13) + esc(m.dur) + '</span></div>' +
      statTriplet([{ label: 'Action items', v: m.actions }, { label: 'Signals', v: m.signals, accent: true }, { label: 'Decisions', v: m.decisions }]) +
      (its ? '<div class="nlist" style="margin-top:14px">' + its + '</div>' : '') + '</div>';
  }
  function meetingActions() {
    return '<button class="btn btn--accent btn--pill" data-open="meeting">' + icon('file', 13) + 'Open summary</button>' +
      '<button class="btn btn--pill" data-act="transcript">Transcript</button>' +
      '<button class="btn btn--pill" data-act="recording">' + icon('eye', 13) + 'Recording</button>';
  }

  function mentionHero(i) {
    return '<div class="card card--pad nhero nquote">' +
      '<div class="row gap2" style="margin-bottom:8px">' + U.avatar(memberName(i.who) || i.from) +
        '<div class="col gap1" style="gap:1px"><span class="strong" style="font-size:var(--t-sm)">' + esc(i.from) + '</span>' +
        '<span class="faint mono" style="font-size:var(--t-2xs)">in #' + esc(i.thread || 'thread') + ' · ' + esc(i.when) + ' ago</span></div></div>' +
      '<p class="nquote__body">' + esc(i.quote || i.body) + '</p></div>';
  }
  function mentionActions(i) {
    return '<button class="btn btn--accent btn--pill" data-reply>' + icon('share', 13) + 'Reply</button>' +
      '<a class="btn btn--pill" href="#/livechat">Open in Live chat ' + icon('arrowR', 13) + '</a>';
  }

  function signalHero(i) {
    var conf = i.conf != null ? i.conf : 0.7, ready = i.ready;
    return '<div class="card card--pad nhero row gap5" style="align-items:center">' +
      U.gauge(conf, { size: 120, label: 'CONFIDENCE', display: conf.toFixed(2) }) +
      '<div class="col gap2" style="flex:1">' +
        '<div class="col gap1"><span class="eyebrow">THRESHOLD</span>' +
          '<span class="strong">Crossed ' + (i.threshold != null ? i.threshold.toFixed(2) : '0.70') + ' — now ' + conf.toFixed(2) + '</span></div>' +
        (i.solution ? '<div class="col gap1"><span class="eyebrow">SUBJECT</span><span>' + esc(i.solution) + '</span></div>' : '') +
        (ready ? '<span class="pill-flag pill-flag--accent">' + icon('check', 12) + 'Decision-ready</span>' : '') +
      '</div></div>';
  }
  function signalActions(i) {
    var id = i.initiative;
    return '<button class="btn btn--accent btn--pill" data-goto="' + (id || '') + '|Validate">Review evidence ' + icon('arrowR', 13) + '</button>' +
      '<button class="btn btn--pill" data-snooze>Snooze</button>';
  }

  function decisionHero(i) {
    var conf = i.conf != null ? i.conf : 0.75;
    return '<div class="card card--pad nhero">' +
      '<div class="row between" style="margin-bottom:12px"><span class="eyebrow">RECOMMENDED SOLUTION</span>' +
        '<span class="chip chip--mono">' + (i.options || 1) + ' CANDIDATES SCORED</span></div>' +
      '<div class="row between" style="align-items:center">' +
        '<div class="col gap1"><span class="strong" style="font-size:16px">' + esc(i.solution || '—') + '</span>' +
          '<span class="faint" style="font-size:var(--t-xs)">Clears the decision bar — approve to generate Act tasks.</span></div>' +
        '<div class="col gap1" style="align-items:flex-end;flex:none"><span class="metric__value metric__value--accent" style="font-size:30px">' + conf.toFixed(2) + '</span>' +
          '<span class="metric__label">CONFIDENCE</span></div></div></div>';
  }
  function decisionActions(i) {
    var id = i.initiative;
    return '<button class="btn btn--accent btn--pill" data-decide="approve">' + icon('check', 13) + 'Approve & plan</button>' +
      '<button class="btn btn--pill" data-goto="' + (id || '') + '|Decide">Compare candidates</button>';
  }

  function taskHero(i) {
    var b = i.blocker;
    return '<div class="card card--pad nhero ' + (i.atrisk ? 'nhero--risk' : '') + '">' +
      (i.atrisk ? '<div class="nbanner nbanner--risk">' + icon('flag', 13) + 'At risk — scheduled finish is past the committed date.</div>' : '') +
      '<div class="nprops">' +
        propRow('Status', '<span class="status-pill">' + esc(i.status || '—') + '</span>') +
        propRow('Assignee', U.avatar(memberName(i.assignee) || 'A', { cls: 'avatar--xs' }) + ' <span>' + esc(memberName(i.assignee) || i.assignee || '—') + '</span>') +
        propRow('Due', '<span class="mono">' + esc(i.due || '—') + '</span>') +
        (b ? propRow('Blocked by', '<span class="ent-code">' + esc(b.code) + '</span> <span>' + esc(b.name) + '</span> <span class="faint mono" style="font-size:var(--t-2xs)">· ' + esc(memberName(b.who) || b.who) + '</span>', true) : '') +
      '</div></div>';
  }
  function propRow(k, v, danger) {
    return '<div class="nprop ' + (danger ? 'nprop--danger' : '') + '"><span class="nprop__k">' + esc(k) + '</span><span class="nprop__v row gap1" style="align-items:center">' + v + '</span></div>';
  }
  function taskActions(i) {
    var id = i.initiative;
    return '<button class="btn btn--accent btn--pill" data-goto="' + (id || '') + '|Act">Open ticket ' + icon('arrowR', 13) + '</button>' +
      '<a class="btn btn--pill" href="#/tasks">My tasks</a>';
  }

  function launchHero(i) {
    var good = i.good, col = good ? 'var(--success)' : 'var(--danger)';
    return '<div class="card card--pad nhero">' +
      '<div class="row between" style="margin-bottom:10px"><span class="eyebrow">POST-SHIP METRIC</span>' +
        '<span class="pill-flag" style="color:' + col + ';background:color-mix(in srgb,' + col + ' 14%,transparent)">' +
          icon(good ? 'arrowUp' : 'arrowDn', 12) + (good ? 'Improving' : 'Regressing') + '</span></div>' +
      '<div class="row between" style="align-items:flex-end">' +
        '<div class="col gap1"><span class="strong" style="font-size:15px">' + esc(i.metric || 'Metric') + '</span>' +
          '<span class="metric__value" style="font-size:28px;color:' + col + '">' + esc(i.delta || '') + '</span></div>' +
        '<div style="flex:none">' + U.spark(i.series || [1, 2, 3], { w: 180, h: 48, color: col }) + '</div></div></div>';
  }
  function launchActions(i) {
    var id = i.initiative;
    return '<button class="btn btn--accent btn--pill" data-goto="' + (id || '') + '|Measure">Open in Measure ' + icon('arrowR', 13) + '</button>' +
      '<a class="btn btn--pill" href="#/launches">All launches</a>';
  }

  function integrationHero(i) {
    var st = i.status || 'error';
    var map = { error: { c: 'var(--danger)', t: 'Disconnected' }, auth: { c: 'var(--warn)', t: 'Needs re-auth' }, synced: { c: 'var(--success)', t: 'Healthy' } };
    var s = map[st] || map.error;
    return '<div class="card card--pad nhero row gap2" style="align-items:center">' +
      '<span class="nlogo">' + U.brandLogo(i.tool || 'Datadog', 30) + '</span>' +
      '<div class="col gap1" style="flex:1"><div class="row gap2" style="align-items:center"><span class="strong">' + esc(i.tool || 'Integration') + '</span>' +
        '<span class="pill-flag" style="color:' + s.c + ';background:color-mix(in srgb,' + s.c + ' 14%,transparent)"><span class="dot" style="background:' + s.c + '"></span>' + s.t + '</span></div>' +
        '<span class="faint" style="font-size:var(--t-xs)">' + esc(i.detail || '') + '</span></div></div>';
  }
  function integrationActions(i) {
    return '<button class="btn btn--accent btn--pill" data-act="reconnect">' + icon('plug', 13) + 'Reconnect</button>' +
      '<a class="btn btn--pill" href="#/integrations">Manage integrations</a>';
  }

  function digestHero(i) {
    var rows = (i.stats || []).map(function (s) {
      return '<a class="nrow nrow--link" href="' + esc(s.route || '#') + '">' +
        '<span class="metric__value ' + (s.accent ? 'metric__value--accent' : '') + '" style="font-size:22px;min-width:34px;text-align:right">' + esc(String(s.n)) + '</span>' +
        '<span class="nrow__t">' + esc(s.label) + '</span>' + icon('arrowR', 13) + '</a>';
    }).join('');
    return '<div class="card card--pad nhero"><div class="row between" style="margin-bottom:6px">' +
      '<span class="eyebrow">SINCE YOU WERE AWAY</span></div><div class="nlist">' + rows + '</div></div>';
  }
  function digestActions() {
    return '<a class="btn btn--accent btn--pill" href="#/dashboard">Open dashboard ' + icon('arrowR', 13) + '</a>' +
      '<button class="btn btn--pill" data-readall2>Mark all read</button>';
  }

  /* ================= INTERACTIONS ================= */
  function select(root, id) { IST.selected = id; var it = S.state.inbox.find(function (x) { return x.id === id; }); if (it) it.unread = false; render(root); refreshSub(); }
  function doSwipe(root, id, action) {
    var i = S.state.inbox.findIndex(function (x) { return x.id === id; }); if (i < 0) return;
    var it = S.state.inbox[i];
    S.state.inbox.splice(i, 1);
    if (IST.selected === id) IST.selected = (items()[0] || {}).id || null;
    U.toast((action === 'archive' ? 'Archived' : 'Deleted') + ' · ' + it.title, { kind: action === 'archive' ? 'success' : 'danger' });
    render(root); refreshSub();
  }
  function wire(root) {
    var z = (parseFloat(getComputedStyle(U.$('.app')).zoom) || 1);
    U.$$('[data-swipe]', root).forEach(function (sw) {
      var item = U.$('.inbox-item', sw), bgA = U.$('.swipe__bg--archive', sw), bgD = U.$('.swipe__bg--delete', sw);
      var id = sw.getAttribute('data-swipe'), startX = 0, dx = 0, dragging = false, TH = 92;
      item.addEventListener('pointerdown', function (e) { startX = e.clientX; dx = 0; dragging = true; item.style.transition = 'none'; try { item.setPointerCapture(e.pointerId); } catch (x) {} });
      item.addEventListener('pointermove', function (e) { if (!dragging) return; dx = (e.clientX - startX) / z; item.style.transform = 'translateX(' + dx + 'px)'; var a = Math.min(1, Math.abs(dx) / TH); if (dx < 0) { bgA.style.opacity = a; bgD.style.opacity = 0; } else { bgD.style.opacity = a; bgA.style.opacity = 0; } });
      function end() { if (!dragging) return; dragging = false; item.style.transition = ''; if (Math.abs(dx) < 6) { select(root, id); return; } if (dx < -TH) { item.style.transform = 'translateX(-110%)'; setTimeout(function () { doSwipe(root, id, 'archive'); }, 130); } else if (dx > TH) { item.style.transform = 'translateX(110%)'; setTimeout(function () { doSwipe(root, id, 'delete'); }, 130); } else { item.style.transform = 'translateX(0)'; bgA.style.opacity = 0; bgD.style.opacity = 0; } }
      item.addEventListener('pointerup', end); item.addEventListener('pointercancel', end);
    });
    function markAll() { S.state.inbox.forEach(function (i) { i.unread = false; }); U.toast('All marked read', { kind: 'success' }); render(root); refreshSub(); }
    var sb = U.$('[data-search]', root);
    if (sb) sb.addEventListener('input', function () {
      var v = this.value; IST.q = v; render(root);
      var s = U.$('[data-search]', root); if (s) { s.focus(); try { s.setSelectionRange(v.length, v.length); } catch (e) {} }
    });
    var ra = U.$('[data-readall]', root); ra && ra.addEventListener('click', markAll);
    var ra2 = U.$('[data-readall2]', root); ra2 && ra2.addEventListener('click', markAll);
    U.$$('[data-goto]', root).forEach(function (b) { b.addEventListener('click', function () { var p = this.getAttribute('data-goto').split('|'); if (p[0] && w.openInitiativeAt) w.openInitiativeAt(p[0], p[1]); }); });
    var sn = U.$('[data-snooze]', root); sn && sn.addEventListener('click', function () { U.toast('Snoozed until tomorrow'); });
    var rp = U.$('[data-reply]', root); rp && rp.addEventListener('click', function () { U.toast('Reply (prototype)'); });
    U.$$('[data-act]', root).forEach(function (b) { b.addEventListener('click', function () { U.toast(this.getAttribute('data-act') + ' (prototype)'); }); });
    var dc = U.$('[data-decide]', root); dc && dc.addEventListener('click', function () { U.toast('Approved · spinning up Act tasks', { kind: 'success' }); });
    var om = U.$('[data-open="meeting"]', root); om && om.addEventListener('click', function () { U.toast('Opening meeting summary (prototype)'); });
  }
  function refreshSub() { var el = U.$('#subnav'); if (el && w.SUBNAV.inbox) w.SUBNAV.inbox(el); }

  /* ================= SUBNAV ================= */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.inbox = function (el) {
    var all = S.state.inbox;
    function count(k) { return k === 'all' ? all.length : k === 'unread' ? all.filter(function (i) { return i.unread; }).length : all.filter(function (i) { return i.kind === k; }).length; }
    var body = FOLDERS.map(function (f) {
      if (f.k === 'sep') return '<div class="subnav__group">Categories</div>';
      var n = count(f.k);
      return U.subItem({ icon: f.icon, label: f.label, badge: n, badgeAccent: f.k === 'unread' && n > 0, active: IST.folder === f.k, attr: ' data-folder="' + f.k + '"' });
    }).join('');
    el.innerHTML = U.subnavShell({ sub: 'NOTIFICATIONS', title: 'Inbox', body: '<div class="subnav__group">Views</div>' + body });
    U.$$('[data-folder]', el).forEach(function (b) {
      b.addEventListener('click', function () {
        IST.folder = this.getAttribute('data-folder'); IST.selected = null;
        w.VIEWS.inbox(U.$('#view'));
        U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-folder') === IST.folder); });
      });
    });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.inbox = render;
})(window);
