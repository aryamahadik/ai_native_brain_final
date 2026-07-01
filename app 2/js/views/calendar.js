/* CALENDAR — a full Google-Calendar surface ported from the calendar.html page map.
   Left panel (Create + mini-month + Meet-with / inline scheduler) renders into the
   app subnav; the toolbar + Month/Week/Day grid + popovers render into #view.
   Flow: Create → inline scheduler (time, guests, availability + AI times, video
   meeting, color, reminders) → Save → event lands on the grid → open it → Join →
   the meeting-room overlay (mic / cam / share / record / chat / leave). */
(function (w) {
  var U = w.UI, S = w.Store;

  /* ===================== constants ===================== */
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var WEEKDAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /* Muted, premium category palette — desaturated tones that read calm at full
     bleed, dark enough for ink-on-tint event blocks, never rainbow noise. */
  var EVENT_COLORS = [
    { name: 'Steel', hex: '#3b6390' }, { name: 'Sage', hex: '#4f7d5e' }, { name: 'Plum', hex: '#6f5388' },
    { name: 'Rose', hex: '#b06a64' }, { name: 'Ochre', hex: '#a9842f' }, { name: 'Clay', hex: '#b56a3d' },
    { name: 'Teal', hex: '#2f6f86' }, { name: 'Graphite', hex: '#5c5852' }, { name: 'Basil', hex: '#3f7349' },
    { name: 'Brick', hex: '#a8443a' }];
  var HOUR_PX = 48;
  var pad2 = function (n) { return String(n).padStart(2, '0'); };
  var startOfDay = function (d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  var addDays = function (d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); };
  var addMonths = function (d, n) { return new Date(d.getFullYear(), d.getMonth() + n, d.getDate()); };
  var startOfWeek = function (d) { return addDays(startOfDay(d), -d.getDay()); };
  var startOfMonth = function (d) { return new Date(d.getFullYear(), d.getMonth(), 1); };
  var sameDay = function (a, b) { return !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); };
  var dateKey = function (d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  function fmtTime(d) { var h = d.getHours(); var m = d.getMinutes(); var ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12; return m ? (h + ':' + pad2(m) + ' ' + ap) : (h + ' ' + ap); }
  function fmtTimeRange(s, e) { return fmtTime(s) + ' – ' + fmtTime(e); }
  function esc(s) { return U.esc(s == null ? '' : String(s)); }
  function toast(msg, opts) { opts = opts || {}; U.toast(msg, { kind: opts.type === 'error' ? 'danger' : (opts.type || '') }); }

  /* ===================== members (from the shared store) ===================== */
  var APP = S.state.members;
  var MEMBERS = [{ id: 'me', name: 'You', email: 'you@acme.co', is_me: true, c: '#3b6390' }].concat(
    APP.map(function (m, i) { return { id: m.id, name: m.name, email: m.email || (m.id + '@acme.co'), c: EVENT_COLORS[(i + 1) % EVENT_COLORS.length].hex }; }));
  var ME = MEMBERS[0];
  /* "You" everywhere in the UI (host chip, legend), but the real account name in
     generated text like auto meeting titles — matches Profile & account. */
  var MY_NAME = 'Alberto Ruiz';
  function initials(n) { return (n || '?').split(' ').map(function (w2) { return w2[0]; }).join('').slice(0, 2).toUpperCase(); }

  /* ===================== state ===================== */
  var cursor = new Date();
  var view = 'day';
  var nextId = 100;
  var T = startOfDay(new Date());
  function at(dayOff, h, m) { var d = addDays(T, dayOff); return dateKey(d) + 'T' + pad2(h) + ':' + pad2(m || 0) + ':00'; }
  function allDayAt(dayOff) { return dateKey(addDays(T, dayOff)); }

  /* seed events (Atmos content; guest ids map to real workspace members) */
  var EVENTS = [
    { id: 1, title: 'Checkout funnel sync', start: at(0, 9, 30), end: at(0, 10, 30), color: '#3b6390', is_meeting: true,
      organizer: { id: 'me', name: 'You', email: 'you@acme.co' },
      guests: [{ user_id: 'ng', name: 'Nadia Gomez', email: 'nadia@acme.co', role: 'required' }, { user_id: 'pk', name: 'Priya Kapoor', email: 'priya@acme.co', role: 'guest' }],
      rsvps: { ng: 'accepted', pk: 'maybe' }, location: 'Meet · Atmos room', description: 'Walk through the v2.2.1 promo-code regression.',
      notifications: [{ method: 'notification', minutes: 30 }], meeting_state: 'scheduled', initiative_name: 'Checkout reliability' },
    { id: 2, title: 'Sentry triage — PromoValidationError', start: at(0, 11, 0), end: at(0, 11, 45), color: '#b56a3d',
      organizer: { id: 'me', name: 'You' }, guests: [], rsvps: {}, description: '62 failed charges traced to SAVE20.' },
    { id: 3, title: 'Stripe disputes review', start: at(0, 14, 0), end: at(0, 15, 0), color: '#6f5388',
      organizer: { id: 'pk', name: 'Priya Kapoor', email: 'priya@acme.co' }, guests: [{ user_id: 'me', name: 'You', email: 'you@acme.co', role: 'required' }], rsvps: { me: 'pending' },
      is_meeting: true, meeting_state: 'scheduled', location: 'Zoom' },
    { id: 4, title: 'Focus time', start: at(0, 16, 0), end: at(0, 17, 30), color: '#6f5388', organizer: { id: 'me', name: 'You' }, guests: [], rsvps: {}, busy: true },
    { id: 5, title: 'Datadog alerting workshop', start: at(1, 10, 0), end: at(1, 12, 0), color: '#2f6f86', is_meeting: true,
      organizer: { id: 'me', name: 'You' }, guests: [{ user_id: 'jm', name: 'James Mori', email: 'james@acme.co', role: 'guest' }, { user_id: 'sl', name: 'Sofia Lindqvist', email: 'sofia@acme.co', role: 'guest' }],
      rsvps: { jm: 'accepted', sl: 'accepted' }, meeting_state: 'scheduled',
      proposals: [{ id: 'p1', by: 'jm', by_name: 'James Mori', start: at(1, 13, 0), end: at(1, 15, 0), status: 'pending' }] },
    { id: 6, title: 'Out of office', start: allDayAt(2), end: allDayAt(2), color: '#a8443a', all_day: true, organizer: { id: 'me', name: 'You' }, guests: [], rsvps: {}, out_of_office: true },
    { id: 7, title: 'Jira sprint planning', start: at(2, 9, 0), end: at(2, 10, 30), color: '#4f7d5e', is_meeting: true,
      organizer: { id: 'me', name: 'You' }, guests: [{ user_id: 'ng', name: 'Nadia Gomez', email: 'nadia@acme.co', role: 'required' }, { user_id: 'dh', name: 'Derek Hayes', email: 'derek@acme.co', role: 'guest' }],
      rsvps: { ng: 'accepted', dh: 'declined' }, meeting_state: 'scheduled' },
    { id: 8, title: 'Zendesk escalations standup', start: at(-1, 9, 0), end: at(-1, 9, 30), color: '#2f6f86', organizer: { id: 'me', name: 'You' }, guests: [], rsvps: {} },
    { id: 9, title: 'GitHub release cut — v2.2.2', start: at(3, 15, 0), end: at(3, 16, 0), color: '#3f7349', organizer: { id: 'me', name: 'You' }, guests: [], rsvps: {} },
    { id: 10, title: 'Amplitude dashboard review', start: at(4, 11, 0), end: at(4, 12, 0), color: '#a9842f', is_meeting: true,
      organizer: { id: 'me', name: 'You' }, guests: [{ user_id: 'sl', name: 'Sofia Lindqvist', email: 'sofia@acme.co', role: 'guest' }], rsvps: { sl: 'accepted' }, meeting_state: 'scheduled' }
  ];

  var overlayPeople = [];
  var scheduling = null;
  var schedStart = null, schedEnd = null;
  var createMenuOpen = false;
  var miniView = startOfMonth(cursor);
  var availDate = null;
  var escBound = false;
  var notifDocBound = false;

  /* host elements */
  function $(id) { return document.getElementById(id); }
  function qsa(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  /* ===================== occurrences ===================== */
  function parseDT(s) { if (!s) return null; if (s.length <= 10) return new Date(s + 'T00:00:00'); return new Date(s); }
  function eventOwnedBy(ev, uid) { return !!uid && (String((ev.organizer || {}).id || '') === String(uid) || (Array.isArray(ev.guests) && ev.guests.some(function (g) { return String((g || {}).user_id || '') === String(uid); }))); }
  function rsvpStateFor(o, userId) {
    if (!userId) return 'organizer'; var uid = String(userId); var org = String((o.organizer || {}).id || '');
    if (org === uid) return 'organizer';
    var amGuest = Array.isArray(o.guests) && o.guests.some(function (g) { return String((g || {}).user_id || '') === uid; });
    if (amGuest) { var s = (o.rsvps || {})[uid]; return (s === 'accepted' || s === 'declined' || s === 'maybe') ? s : 'pending'; }
    var hasMG = Array.isArray(o.guests) && o.guests.some(function (g) { return g && g.user_id; });
    return (!org && hasMG) ? 'pending' : 'organizer';
  }
  function myRsvp(o) { return rsvpStateFor(o, ME.id); }
  function occurrencesIn(list, start, end) {
    return list.map(function (e) { return Object.assign({}, e, { _start: parseDT(e.start), _end: parseDT(e.end) || parseDT(e.start), allDay: !!e.all_day }); })
      .filter(function (o) { return o._end >= start && o._start < end; });
  }
  function rangeOf() {
    if (view === 'month') { var gs = startOfWeek(startOfMonth(cursor)); return { start: gs, end: addDays(gs, 42) }; }
    if (view === 'week') { var ws = startOfWeek(cursor); return { start: ws, end: addDays(ws, 7) }; }
    var ds = startOfDay(cursor); return { start: ds, end: addDays(ds, 1) };
  }
  /* Act-scheduled time blocks surfaced as read-only calendar events (see js/act/act.js) */
  function actCalEvents() { try { return (window.ActBridge && window.ActBridge.calendarEvents && window.ActBridge.calendarEvents()) || []; } catch (e) { return []; } }
  function allCalEvents() { return EVENTS.concat(actCalEvents()); }
  function myEvents() { return allCalEvents().filter(function (e) { return eventOwnedBy(e, ME.id) || !(e.organizer && e.organizer.id); }); }
  function visiblePeople() { return overlayPeople.filter(function (p) { return p.visible !== false; }); }
  function taggedOccurrences(rg) {
    var mine = occurrencesIn(myEvents(), rg.start, rg.end);
    var all = occurrencesIn(allCalEvents(), rg.start, rg.end);
    var comparing = visiblePeople().length > 0;
    var meColor = EVENT_COLORS[0].hex;
    var mineKeys = new Set(mine.map(function (o) { return o.id; }));
    var out = mine.map(function (o) {
      var rsvp = myRsvp(o);
      return Object.assign({}, o, { _owner: { id: 'me', name: 'You', isMe: true }, _color: comparing ? meColor : o.color, _rsvp: rsvp, _mine: rsvp === 'organizer', _tkey: o.id + '__me' });
    });
    visiblePeople().forEach(function (p) {
      all.forEach(function (o) {
        if (eventOwnedBy(o, p.id) && !mineKeys.has(o.id)) {
          out.push(Object.assign({}, o, { _owner: p, _color: p.color, _rsvp: rsvpStateFor(o, p.id), _tkey: o.id + '__' + p.id }));
        }
      });
    });
    return out;
  }
  function layoutDay(items) {
    var evs = items.slice().sort(function (a, b) { return a._start - b._start || b._end - a._end; });
    var out = []; var cluster = [], clusterEnd = 0;
    var flush = function () { var cols = []; cluster.forEach(function (e) { var placed = false; for (var c = 0; c < cols.length; c++) { if (cols[c] <= e._start) { e._col = c; cols[c] = e._end; placed = true; break; } } if (!placed) { e._col = cols.length; cols.push(e._end); } }); var n = cols.length; cluster.forEach(function (e) { e._cols = n; out.push(e); }); cluster = []; clusterEnd = 0; };
    evs.forEach(function (e) { if (cluster.length && e._start >= clusterEnd) flush(); cluster.push(e); clusterEnd = Math.max(clusterEnd, e._end); });
    flush(); return out;
  }

  /* ===================== header / mini-month ===================== */
  function headerLabel() {
    if (view === 'month') return MONTHS[cursor.getMonth()] + ' ' + cursor.getFullYear();
    if (view === 'day') return WEEKDAYS_FULL[cursor.getDay()] + ', ' + MONTHS[cursor.getMonth()] + ' ' + cursor.getDate() + ', ' + cursor.getFullYear();
    var ws = startOfWeek(cursor), we = addDays(ws, 6);
    if (ws.getMonth() === we.getMonth()) return MONTHS[ws.getMonth()] + ' ' + ws.getDate() + ' – ' + we.getDate() + ', ' + ws.getFullYear();
    return MONTHS_SHORT[ws.getMonth()] + ' ' + ws.getDate() + ' – ' + MONTHS_SHORT[we.getMonth()] + ' ' + we.getDate() + ', ' + we.getFullYear();
  }
  function renderMiniMonth() {
    var host = $('miniMonth'); if (!host) return;
    var y = miniView.getFullYear(), m = miniView.getMonth();
    var first = new Date(y, m, 1).getDay();
    var cells = Array.from({ length: 42 }, function (_, i) { return new Date(y, m, 1 - first + i); });
    var today = new Date(); var rg = rangeOf();
    var inRange = function (d) { return startOfDay(d) >= startOfDay(rg.start) && startOfDay(d) < startOfDay(rg.end); };
    var h = '<div class="cal-mini-hd"><span class="cal-mini-title">' + MONTHS[m] + ' ' + y + '</span>' +
      '<div class="cal-mini-nav">' +
        '<button type="button" class="cal-iconbtn cal-mini-arrow" data-mini="-1" aria-label="Previous month">' + chev('l') + '</button>' +
        '<button type="button" class="cal-iconbtn cal-mini-arrow" data-mini="1" aria-label="Next month">' + chev('r') + '</button>' +
      '</div></div>' +
      '<div class="cal-mini-dow">' + WEEKDAYS.map(function (d) { return '<span>' + d[0] + '</span>'; }).join('') + '</div>' +
      '<div class="cal-mini-grid">';
    cells.forEach(function (d) {
      var cls = ['cal-mini-cell'];
      if (d.getMonth() !== m) cls.push('out');
      if (sameDay(d, cursor)) cls.push('sel');
      if (sameDay(d, today)) cls.push('today');
      if (inRange(d)) cls.push('inrange');
      h += '<button type="button" class="' + cls.join(' ') + '" data-md="' + dateKey(d) + '">' + d.getDate() + '</button>';
    });
    h += '</div>';
    host.innerHTML = h;
    host.querySelectorAll('[data-mini]').forEach(function (b) { b.onclick = function () { miniView = addMonths(miniView, +b.getAttribute('data-mini')); renderMiniMonth(); }; });
    host.querySelectorAll('[data-md]').forEach(function (b) { b.onclick = function () {
      var d = parseDT(b.getAttribute('data-md'));
      if (scheduling && schedStart) { /* while creating, the mini-month sets the event's date */
        var delta = Math.round((startOfDay(d) - startOfDay(schedStart)) / 86400000);
        schedStart = addDays(schedStart, delta); schedEnd = addDays(schedEnd, delta); availDate = startOfDay(schedStart); cursor = startOfDay(schedStart);
      } else { cursor = d; }
      renderAll();
    }; });
  }
  function chev(dir) {
    var p = dir === 'l' ? 'M10 3 5 8l5 5' : (dir === 'd' ? 'M3 6l5 5 5-5' : 'M6 3l5 5-5 5');
    return '<svg class="cal-chev cal-chev--' + dir + '" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + p + '"/></svg>';
  }

  /* ===================== Meet with / scheduler side ===================== */
  function renderSideBody() {
    var host = $('sideBody'); if (!host) return;
    syncSidebarWidth();
    if (scheduling) { host.innerHTML = renderScheduler(); bindScheduler(); bindGuestsBlock(); bindAvailability(); return; }
    var h = '<div class="cal-mw-hd"><span class="cal-mw-title">Meet with</span><span style="font-size:10px;color:var(--ink-4)">' + overlayPeople.length + '/8</span></div>' +
      '<div class="cal-mw-search"><input class="input" id="mwSearch" placeholder="Search people…"></div>' +
      '<div class="cal-mw-list" id="mwList"></div>';
    host.innerHTML = h;
    renderMeetList('');
    var s = $('mwSearch'); if (s) s.oninput = function (e) { renderMeetList(e.target.value); };
  }
  function renderMeetList(q) {
    var list = $('mwList'); if (!list) return;
    var ql = (q || '').trim().toLowerCase();
    var h = '';
    overlayPeople.forEach(function (p) {
      h += '<div class="cal-mw-row added" title="' + esc(p.email) + '">' +
        '<button type="button" class="cal-mw-eye" data-eye="' + p.id + '" title="Show / hide overlay">' + (p.visible === false ? eyeOff() : eyeOn()) + '</button>' +
        '<span class="cal-mw-av" style="background:' + p.color + '">' + initials(p.name) + '</span>' +
        '<span class="cal-mw-dot" style="background:' + p.color + '"></span>' +
        '<div class="cal-mw-info"><div class="cal-mw-nm">' + esc(p.name) + '</div><div class="cal-mw-em">' + esc(p.email) + '</div></div>' +
        '<button type="button" class="cal-mw-x" data-rm="' + p.id + '" title="Remove">×</button></div>';
    });
    /* don't dump the whole roster — only surface candidates once you start typing */
    if (ql) {
      var rows = MEMBERS.filter(function (m) { return !m.is_me && !overlayPeople.some(function (p) { return p.id === m.id; }); })
        .filter(function (m) { return m.name.toLowerCase().indexOf(ql) >= 0 || m.email.toLowerCase().indexOf(ql) >= 0; });
      if (!rows.length) h += '<div class="cal-mw-empty">No people match “' + esc(q) + '”</div>';
      rows.forEach(function (m) {
        h += '<div class="cal-mw-row" title="' + esc(m.email) + '">' +
          '<span class="cal-mw-av" style="background:' + m.c + '">' + initials(m.name) + '</span>' +
          '<div class="cal-mw-info"><div class="cal-mw-nm">' + esc(m.name) + '</div><div class="cal-mw-em">' + esc(m.email) + '</div></div>' +
          '<button type="button" class="cal-mw-add" data-add="' + m.id + '" title="Compare this calendar">+</button></div>';
      });
    } else if (!overlayPeople.length) {
      h += '<div class="cal-mw-empty">Search a teammate to overlay their calendar next to yours.</div>';
    }
    list.innerHTML = h;
    list.querySelectorAll('[data-add]').forEach(function (b) { b.onclick = function () { addPerson(b.getAttribute('data-add')); }; });
    list.querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { overlayPeople = overlayPeople.filter(function (p) { return p.id !== b.getAttribute('data-rm'); }); renderAll(); }; });
    list.querySelectorAll('[data-eye]').forEach(function (b) { b.onclick = function () { var p = overlayPeople.find(function (x) { return x.id === b.getAttribute('data-eye'); }); if (p) p.visible = p.visible === false; renderAll(); }; });
  }
  function eyeOn() { return '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5Z"/><circle cx="10" cy="10" r="2"/></svg>'; }
  function eyeOff() { return '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l12 12M8 5.5A8.6 8.6 0 0 1 10 5c5 0 8 5 8 5a13 13 0 0 1-2 2.3M6 6.7C3.6 8 2 10 2 10s3 5 8 5a8 8 0 0 0 2-.25"/></svg>'; }
  function addPerson(id) {
    if (overlayPeople.some(function (p) { return p.id === id; })) return;
    if (overlayPeople.length >= 8) { toast('You can compare up to 8 calendars at once.', { type: 'info' }); return; }
    var m = MEMBERS.find(function (x) { return x.id === id; });
    var used = new Set([EVENT_COLORS[0].hex].concat(overlayPeople.map(function (p) { return p.color; })));
    var color = (EVENT_COLORS.find(function (c) { return !used.has(c.hex); }) || EVENT_COLORS[(overlayPeople.length + 1) % EVENT_COLORS.length]).hex;
    overlayPeople.push({ id: m.id, name: m.name, email: m.email, role: 'guest', visible: true, color: color });
    /* picking a teammate from "Meet with" drops straight into the create-event
       scheduler with them pre-invited — every option is revealed (overlayPeople
       length > 0), so there's no separate Create click. If we're already in the
       scheduler (in-form guest search), just add them and keep the form. */
    if (!scheduling) { openScheduler('meeting'); return; }
    syncAutoTitle();
    renderAll();
  }
  /* a 1:1 names itself "You / <person>"; the moment it grows past one guest the
     auto heading is cleared so the user titles the group meeting themselves.
     Never clobbers a title the user has hand-typed. */
  function syncAutoTitle() {
    var ev = scheduling; if (!ev) return;
    if (ev._title && ev._title !== ev._autoTitle) return;
    if (overlayPeople.length === 1) {
      ev._autoTitle = MY_NAME + ' / ' + overlayPeople[0].name;
      ev._title = ev._autoTitle;
    } else {
      ev._autoTitle = '';
      ev._title = '';
    }
  }

  /* ===================== legend ===================== */
  function renderLegend() {
    var host = $('legendBar'); if (!host) return;
    var vp = visiblePeople();
    if (!vp.length) { host.innerHTML = ''; return; }
    var h = '<div class="cal-legend"><span class="cal-legend-lbl">Comparing</span>' +
      '<span class="cal-legend-chip"><span class="cal-av" style="width:18px;height:18px;background:' + ME.c + ';font-size:9px">' + initials(ME.name) + '</span><span>You</span></span>';
    vp.forEach(function (p) { h += '<span class="cal-legend-chip" title="' + esc(p.email) + '"><span class="cal-legend-dot" style="background:' + p.color + '"></span><span class="cal-av" style="width:18px;height:18px;background:' + p.color + ';font-size:9px">' + initials(p.name) + '</span><span>' + esc(p.name) + '</span></span>'; });
    h += '</div>'; host.innerHTML = h;
  }

  /* ===================== grid ===================== */
  function renderGrid() {
    var host = $('gridHost'); if (!host) return;
    if (view === 'month') renderMonth(host); else renderTimeGrid(host);
  }
  function renderMonth(host) {
    var rg = rangeOf(); var tag = taggedOccurrences(rg);
    var comparing = visiblePeople().length > 0;
    var gs = startOfWeek(startOfMonth(cursor)); var month = cursor.getMonth();
    var byDay = new Map();
    tag.forEach(function (o) { var k = dateKey(o._start); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(o); });
    byDay.forEach(function (a) { a.sort(function (x, y) { return (y.allDay - x.allDay) || (x._start - y._start); }); });
    var cap = comparing ? 4 : 3; var today = new Date();
    var cells = Array.from({ length: 42 }, function (_, i) { return addDays(gs, i); });
    var h = '<div class="cal-month"><div class="cal-month-dow">' + WEEKDAYS.map(function (d) { return '<div class="cal-dow">' + d + '</div>'; }).join('') + '</div><div class="cal-month-grid">';
    cells.forEach(function (d) {
      var items = byDay.get(dateKey(d)) || []; var out = d.getMonth() !== month; var isToday = sameDay(d, today);
      var shown = items.slice(0, cap);
      h += '<div class="cal-cell' + (out ? ' out' : '') + '" data-slot="' + dateKey(d) + '"><div class="cal-cell-hd"><span class="cal-cell-num' + (isToday ? ' today' : '') + '">' + d.getDate() + '</span></div><div class="cal-cell-evs">';
      shown.forEach(function (o) { h += monthChip(o, comparing); });
      if (items.length > cap) h += '<button type="button" class="cal-more" data-more="' + dateKey(d) + '">+' + (items.length - cap) + ' more</button>';
      h += '</div></div>';
    });
    h += '</div></div>'; host.innerHTML = h;
    host.querySelectorAll('.cal-cell').forEach(function (c) { c.onclick = function () { var d = parseDT(c.getAttribute('data-slot')); openScheduler('event', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0)); }; });
    host.querySelectorAll('[data-ev]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); openDetail(findOcc(b.getAttribute('data-ev'))); }; });
    host.querySelectorAll('[data-more]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); var k = b.getAttribute('data-more'); openDayPopover(parseDT(k), (byDay.get(k) || [])); }; });
  }
  function monthChip(o, comparing) {
    var rsvpCls = o._rsvp && o._rsvp !== 'organizer' && o._rsvp !== 'accepted' ? ' cal-chip--' + o._rsvp : '';
    if (o.allDay) {
      return '<button type="button" class="cal-chip allday' + rsvpCls + '" data-ev="' + o._tkey + '" style="--evc:' + o._color + '" title="' + esc(o.title) + '">' + (comparing && o._owner && !o._owner.isMe ? '<span class="cal-av" style="width:14px;height:14px;background:' + o._color + ';font-size:8px">' + initials(o._owner.name) + '</span>' : '') + '<span class="cal-chip-title">' + esc(o.title) + '</span></button>';
    }
    return '<button type="button" class="cal-chip' + rsvpCls + '" data-ev="' + o._tkey + '" title="' + esc(o.title) + (o._owner && !o._owner.isMe ? ' · ' + esc(o._owner.name) : '') + '"><span class="cal-chip-dot" style="background:' + o._color + '"></span>' + (comparing && o._owner && !o._owner.isMe ? '<span class="cal-av" style="width:14px;height:14px;background:' + o._color + ';font-size:8px">' + initials(o._owner.name) + '</span>' : '') + '<span class="cal-chip-time">' + fmtTime(o._start) + '</span><span class="cal-chip-title">' + esc(o.title) + '</span></button>';
  }
  function findOcc(tkey) { var rg = rangeOf(); return taggedOccurrences(rg).find(function (o) { return o._tkey === tkey; }); }

  function renderTimeGrid(host) {
    var rg = rangeOf();
    var comparing = visiblePeople().length > 0;
    var teamsMode = view === 'day' && visiblePeople().length > 0;
    var days = view === 'day' ? [startOfDay(cursor)] : Array.from({ length: 7 }, function (_, i) { return addDays(startOfWeek(cursor), i); });
    var tag = taggedOccurrences(rg);
    var meLane = { id: 'me', name: 'You', color: EVENT_COLORS[0].hex, isMe: true };
    var columns = teamsMode ? [meLane].concat(visiblePeople()) : days.map(function (d) { return { day: d }; });
    var allOcc = occurrencesIn(allCalEvents(), rg.start, rg.end);
    var today = new Date();
    var colCount = columns.length;
    var cols = 'var(--gutter) repeat(' + colCount + ',1fr)';
    var cls = 'cal-tg'; if (view === 'day') cls += ' cal-tg--day'; if (teamsMode) cls += ' cal-tg--teams';
    var colTimed = function (col) {
      if (teamsMode) {
        var blocks = allOcc.filter(function (o) { return !o.allDay && eventOwnedBy(o, col.id) && sameDay(startOfDay(o._start), cursor); });
        return layoutDay(blocks.map(function (o) { var r = rsvpStateFor(o, col.id); return Object.assign({}, o, { _color: col.color, _owner: col, _rsvp: r, _mine: !!col.isMe && r === 'organizer', _tkey: o.id + '__' + col.id }); }));
      }
      return layoutDay(tag.filter(function (o) { return !o.allDay && sameDay(startOfDay(o._start), col.day); }));
    };
    /* single-day view: the toolbar already names the day in full ("Monday, June 29,
       2026"), so the per-column date pill is redundant — drop the header row there.
       Week view (7 columns) and teams overlay (per-person headers) still need it. */
    var head = '';
    if (!(view === 'day' && !teamsMode)) {
      head = '<div class="cal-tg-head" style="grid-template-columns:' + cols + '"><div class="cal-tg-gutter"></div>';
      columns.forEach(function (col) {
        if (teamsMode) {
          head += '<div class="cal-tg-dayhd cal-tg-teamhd"><span class="cal-av" style="width:26px;height:26px;background:' + col.color + ';font-size:11px">' + initials(col.name) + '</span><span class="cal-tg-team-name" style="color:' + col.color + '">' + esc(col.name) + '</span></div>';
        } else {
          head += '<div class="cal-tg-dayhd' + (sameDay(col.day, today) ? ' today' : '') + '" data-dayhd="' + dateKey(col.day) + '"><span class="cal-tg-dow">' + WEEKDAYS[col.day.getDay()] + '</span><span class="cal-tg-date">' + col.day.getDate() + '</span></div>';
        }
      });
      head += '</div>';
    }
    var allday = '<div class="cal-tg-allday" style="grid-template-columns:' + cols + '"><div class="cal-tg-gutter cal-tg-allday-lbl">all-day</div>';
    columns.forEach(function (col) {
      var cd = teamsMode ? cursor : col.day;
      var items;
      if (teamsMode) items = allOcc.filter(function (o) { return o.allDay && eventOwnedBy(o, col.id); }).map(function (o) { return Object.assign({}, o, { _color: col.color, _owner: col, _tkey: o.id + '__' + col.id }); });
      else items = tag.filter(function (o) { return o.allDay; });
      items = items.filter(function (o) { return startOfDay(o._start) <= startOfDay(cd) && startOfDay(o._end) >= startOfDay(cd); });
      allday += '<div class="cal-tg-allday-cell" data-allday="' + dateKey(cd) + '">';
      items.forEach(function (o) { allday += '<button type="button" class="cal-chip allday" data-ev="' + o._tkey + '" style="--evc:' + (o._color || o.color) + '" title="' + esc(o.title) + '"><span class="cal-chip-title">' + esc(o.title) + '</span></button>'; });
      allday += '</div>';
    });
    allday += '</div>';
    var now = new Date(); var nowMins = now.getHours() * 60 + now.getMinutes();
    var body = '<div class="cal-tg-scroll"><div class="cal-tg-body" style="height:' + (24 * HOUR_PX) + 'px;grid-template-columns:' + cols + '">';
    body += '<div class="cal-tg-gutter cal-tg-hours">';
    for (var hh = 0; hh < 24; hh++) { body += '<div class="cal-tg-hour" style="height:' + HOUR_PX + 'px"><span>' + (hh === 0 ? '' : ((hh % 12) || 12) + ' ' + (hh < 12 ? 'AM' : 'PM')) + '</span></div>'; }
    body += '</div>';
    columns.forEach(function (col) {
      var dayItems = colTimed(col);
      var showProposed = scheduling && schedStart && schedEnd && sameDay(startOfDay(schedStart), teamsMode ? cursor : col.day);
      body += '<div class="cal-tg-col" data-col="' + (teamsMode ? 'team' : dateKey(col.day)) + '">';
      for (var h2 = 0; h2 < 24; h2++) body += '<div class="cal-tg-line" style="top:' + (h2 * HOUR_PX) + 'px"></div>';
      dayItems.forEach(function (o) {
        var g = blockGeom(o); var wd = 100 / (o._cols || 1);
        var otherOwner = comparing && !teamsMode && o._owner && !o._owner.isMe;
        var evcls = 'cal-tg-ev'; if (otherOwner) evcls += ' cal-tg-ev--other'; if (o._mine) evcls += ' cal-tg-ev--drag';
        if (o._rsvp && o._rsvp !== 'organizer' && o._rsvp !== 'accepted') evcls += ' cal-tg-ev--' + o._rsvp;
        body += '<button type="button" class="' + evcls + '" data-ev="' + o._tkey + '" title="' + esc(o.title) + ' · ' + fmtTimeRange(o._start, o._end) + '" style="top:' + g.top + 'px;height:' + g.height + 'px;left:calc(' + ((o._col || 0) * wd) + '% + 2px);width:calc(' + wd + '% - 4px);--evc:' + (o._color || o.color) + '">' +
          '<span class="cal-tg-ev-row">' + (otherOwner && g.height > 26 ? '<span class="cal-av" style="width:15px;height:15px;background:' + o._color + ';font-size:8px">' + initials(o._owner.name) + '</span>' : '') + '<span class="cal-tg-ev-title">' + esc(o.title) + '</span></span>' +
          (g.height > 30 ? '<span class="cal-tg-ev-time">' + fmtTimeRange(o._start, o._end) + '</span>' : '') + '</button>';
      });
      if (showProposed) {
        var sMin = schedStart.getHours() * 60 + schedStart.getMinutes();
        var eMin = Math.max(sMin + 15, schedEnd.getHours() * 60 + schedEnd.getMinutes());
        body += '<div class="cal-tg-proposed" style="top:' + ((sMin / 60) * HOUR_PX) + 'px;height:' + (((eMin - sMin) / 60) * HOUR_PX) + 'px"><span>New event</span></div>';
      }
      if ((teamsMode ? sameDay(cursor, today) : sameDay(col.day, today))) {
        body += '<div class="cal-tg-now" style="top:' + ((nowMins / 60) * HOUR_PX) + 'px"><span class="cal-tg-now-dot"></span></div>';
      }
      body += '</div>';
    });
    body += '</div></div>';
    var styleVar = teamsMode ? ' style="--cal-cols:' + colCount + '"' : '';
    host.innerHTML = '<div class="' + cls + '"' + styleVar + '>' + head + allday + body + '</div>';
    var sc = host.querySelector('.cal-tg-scroll'); if (sc) sc.scrollTop = 7.5 * HOUR_PX;
    host.querySelectorAll('[data-ev]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); openDetail(findOccFlex(b.getAttribute('data-ev'))); }; });
    host.querySelectorAll('[data-dayhd]').forEach(function (hd) { hd.onclick = function () { var d = parseDT(hd.getAttribute('data-dayhd')); openScheduler('event', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0)); }; });
    host.querySelectorAll('.cal-tg-col').forEach(function (c) {
      var pick = function (e) {
        var rect = c.getBoundingClientRect(); var z = (parseFloat(getComputedStyle(U.$('.app')).zoom) || 1);
        var y = (e.clientY - rect.top) / z;
        var mins = Math.max(0, Math.min(1410, Math.round((y / HOUR_PX) * 60 / 15) * 15));
        var colv = c.getAttribute('data-col'); var day = colv === 'team' ? cursor : parseDT(colv);
        onSlot(day, mins);
      };
      c.ondblclick = function (e) { if (scheduling) return; pick(e); };
      c.onclick = function (e) { if (!scheduling) return; pick(e); };
    });
    host.querySelectorAll('[data-allday]').forEach(function (c) { c.onclick = function () { var d = parseDT(c.getAttribute('data-allday')); if (!scheduling) openScheduler('ooo', startOfDay(d)); }; });
  }
  function blockGeom(o) {
    var sMin = o._start.getHours() * 60 + o._start.getMinutes();
    var dayDelta = Math.round((startOfDay(o._end) - startOfDay(o._start)) / 86400000);
    var eMin = Math.max(sMin + 20, o._end.getHours() * 60 + o._end.getMinutes() + dayDelta * 1440);
    return { top: (sMin / 60) * HOUR_PX, height: Math.max(18, ((eMin - sMin) / 60) * HOUR_PX - 2) };
  }
  function findOccFlex(tkey) {
    var rg = rangeOf(); var tag = taggedOccurrences(rg);
    var o = tag.find(function (x) { return x._tkey === tkey; });
    if (o) return o;
    var id = Number(tkey.split('__')[0]);
    var ev = EVENTS.find(function (e) { return e.id === id; });
    return ev ? Object.assign({}, ev, { _start: parseDT(ev.start), _end: parseDT(ev.end), allDay: !!ev.all_day }) : null;
  }

  /* ===================== scheduler form ===================== */
  function openScheduler(kind, startDate) {
    var base = startDate ? new Date(startDate) : new Date(cursor.getFullYear(), cursor.getMonth(), view === 'month' ? new Date().getDate() : cursor.getDate(), 9, 0);
    var s = new Date(base); var e = new Date(s.getTime() + 3600000);
    var PRESETS = { event: {}, meeting: { is_meeting: true }, focus: { title: 'Focus time', color: '#6f5388', busy: true }, ooo: { title: 'Out of office', color: '#a8443a', busy: true, all_day: true, out_of_office: true } };
    scheduling = Object.assign({ __new: true, is_meeting: false, color: EVENT_COLORS[0].hex, recurrence: 'none', busy: true, all_day: false, notifications: [{ method: 'notification', minutes: 30 }] }, PRESETS[kind] || {});
    scheduling._title = scheduling.title || '';
    scheduling._allDay = !!scheduling.all_day;
    scheduling._color = scheduling.color || EVENT_COLORS[0].hex;
    scheduling._recurrence = 'none';
    scheduling._location = ''; scheduling._description = ''; scheduling._busy = 'busy';
    scheduling._isMeeting = !!scheduling.is_meeting; scheduling._initiativeIds = [];
    scheduling._notifs = [{ n: 30, unit: 'minutes' }];
    scheduling._kind = (kind && PRESETS[kind]) ? kind : 'event';
    scheduling._showMore = false;
    scheduling._autoDecline = true; /* OOO: auto-decline invites, on by default */
    schedStart = s; schedEnd = e;
    if (startDate) cursor = startOfDay(startDate);
    if (view === 'month') view = 'day';
    syncAutoTitle();
    renderAll();
  }
  function openEdit(occ) {
    scheduling = Object.assign({}, occ, { id: occ.id });
    scheduling._title = occ.title || '';
    scheduling._allDay = !!occ.all_day;
    scheduling._color = occ.color || EVENT_COLORS[0].hex;
    scheduling._recurrence = occ.recurrence || 'none';
    scheduling._location = occ.location || '';
    scheduling._description = occ.description || '';
    scheduling._busy = occ.busy === false ? 'free' : 'busy';
    scheduling._isMeeting = !!occ.is_meeting;
    scheduling._initiativeIds = occ.initiative_ids ? occ.initiative_ids.slice() : (occ.initiative_id ? [occ.initiative_id] : []);
    scheduling._kind = occ.out_of_office ? 'ooo' : (occ.is_meeting ? 'meeting' : (occ.busy && !occ.is_meeting && /focus/i.test(occ.title || '') ? 'focus' : 'event'));
    scheduling._showMore = true;
    scheduling._autoDecline = occ.auto_decline !== false;
    scheduling._notifs = (occ.notifications && occ.notifications.length ? occ.notifications : [{ minutes: 30 }]).map(function (n) { return { n: n.minutes || 30, unit: 'minutes' }; });
    schedStart = occ._start || parseDT(occ.start) || new Date();
    schedEnd = occ._end || parseDT(occ.end) || new Date(schedStart.getTime() + 3600000);
    overlayPeople = guestsToPeople(occ.guests);
    cursor = startOfDay(schedStart);
    closePopover(); renderAll();
  }
  function guestsToPeople(guests) {
    return (guests || []).filter(function (g) { return g.user_id; }).map(function (g, i) {
      var m = MEMBERS.find(function (mm) { return mm.id === String(g.user_id); });
      return { id: String(g.user_id), name: g.name || (m && m.name) || g.email, email: g.email || (m && m.email) || '', role: g.role || 'guest', visible: true, color: EVENT_COLORS[(i + 1) % EVENT_COLORS.length].hex };
    });
  }
  function closeScheduler() { scheduling = null; schedStart = null; schedEnd = null; renderAll(); }
  function onSlot(day, mins) {
    if (scheduling) {
      var dur = Math.max(900000, (schedEnd ? schedEnd.getTime() : 0) - (schedStart ? schedStart.getTime() : 0)) || 3600000;
      schedStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(mins / 60), mins % 60);
      schedEnd = new Date(schedStart.getTime() + dur);
      renderAll();
    } else {
      openScheduler('event', new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(mins / 60), mins % 60));
    }
  }
  var TIME_OPTS = Array.from({ length: 96 }, function (_, i) { var h = Math.floor(i / 4), mn = (i % 4) * 15; return { v: pad2(h) + ':' + pad2(mn), l: fmtTime(new Date(2000, 0, 1, h, mn)) }; });
  function timeVal(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function ico(path) { return '<svg class="cal-ev-ico" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + path + '</svg>'; }
  var ICO_VIDEO = '<rect x="3" y="6" width="9.5" height="8" rx="1.6"/><path d="M12.5 9l4-2.2v6.4l-4-2.2Z"/>';
  var ICO_LOC = '<path d="M10 18s6-5.3 6-10A6 6 0 0 0 4 8c0 4.7 6 10 6 10Z"/><circle cx="10" cy="8" r="2.2"/>';
  var ICO_COLOR = '<circle cx="10" cy="10" r="7"/>';
  var ICO_BELL = '<path d="M5.5 8a4.5 4.5 0 0 1 9 0c0 4 1.7 5.2 1.7 5.2H3.8S5.5 12 5.5 8Z"/><path d="M8.4 16a1.8 1.8 0 0 0 3.2 0"/>';
  var ICO_LINES = '<path d="M3.5 6h13M3.5 10h13M3.5 14h9"/>';
  var ICO_FOCUS = '<circle cx="10" cy="10" r="6.5"/><circle cx="10" cy="10" r="2.5"/>';
  var ICO_OOO = '<path d="M3.5 9.5 10 4l6.5 5.5"/><path d="M5.5 9v7h9V9"/><path d="M8.5 16v-4h3v4"/>';
  /* each kind shows a tailored field set — Event/Meeting are collaborative (guests,
     initiatives, video); Focus time + Out of office are personal blocks (no guests). */
  function renderScheduler() {
    var ev = scheduling; var isNew = !ev.id; var kind = ev._kind || 'event';
    var dateLbl = WEEKDAYS[schedStart.getDay()] + ', ' + MONTHS_SHORT[schedStart.getMonth()] + ' ' + schedStart.getDate();
    var KIND_LBL = { event: 'event', meeting: 'meeting', focus: 'focus time', ooo: 'out of office' };
    /* all selectors use our spec dropdown (UI.dd → .menu popover), never native <select> */
    var startDD = U.dd({ value: timeVal(schedStart), sm: true, cls: 'cal-tdd', placeholder: 'Start',
      options: TIME_OPTS.map(function (o) { return { value: o.v, label: o.l }; }),
      onChange: function (v) { var p = v.split(':').map(Number); var dur = schedEnd - schedStart; schedStart = new Date(schedStart.getFullYear(), schedStart.getMonth(), schedStart.getDate(), p[0], p[1]); schedEnd = new Date(schedStart.getTime() + Math.max(0, dur)); renderGrid(); } });
    var endDD = U.dd({ value: timeVal(schedEnd), sm: true, cls: 'cal-tdd', placeholder: 'End',
      options: TIME_OPTS.map(function (o) { return { value: o.v, label: o.l }; }),
      onChange: function (v) { var p = v.split(':').map(Number); var ne = new Date(schedEnd.getFullYear(), schedEnd.getMonth(), schedEnd.getDate(), p[0], p[1]); if (ne <= schedStart) ne = new Date(schedStart.getTime() + 900000); schedEnd = ne; renderGrid(); } });
    var repeatDD = U.dd({ value: ev._recurrence, sm: true, cls: 'cal-grow-dd', placeholder: 'Does not repeat',
      options: [['none', 'Does not repeat'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']].map(function (o) { return { value: o[0], label: o[1] }; }),
      onChange: function (v) { ev._recurrence = v; } });
    var colorDD = U.dd({ value: ev._color, sm: true, cls: 'cal-grow-dd', placeholder: 'Color',
      options: EVENT_COLORS.map(function (c) { return { value: c.hex, label: c.name, dot: c.hex }; }),
      onChange: function (v) { ev._color = v; renderSideBody(); renderGrid(); } });
    var busyDD = U.dd({ value: ev._busy, sm: true, cls: 'cal-grow-dd', options: [{ value: 'busy', label: 'Busy' }, { value: 'free', label: 'Free' }], onChange: function (v) { ev._busy = v; } });
    /* reusable field rows */
    var locationRow = '<div class="cal-sched-field">' + ico(ICO_LOC) + '<input class="cal-field-input" id="schLoc" placeholder="Add location" value="' + esc(ev._location) + '"></div>';
    var colorBusyRow = '<div class="cal-sched-field">' + ico(ICO_COLOR) + '<div class="cal-meta-row">' + colorDD + busyDD + '</div></div>';
    var colorOnlyRow = '<div class="cal-sched-field">' + ico(ICO_COLOR) + '<div class="cal-meta-row">' + colorDD + '</div></div>';
    var notifRow = '<div class="cal-sched-field cal-field--top">' + ico(ICO_BELL) + '<div class="cal-notifwrap"><button type="button" class="cal-pillbtn cal-notif-btn" id="schNotifBtn">' + notifSummary() + chev('d') + '</button><div class="cal-notif-drop hidden" id="schNotifPop">' + renderNotifPop() + '</div></div></div>';
    var descRow = '<div class="cal-sched-field cal-field--top">' + ico(ICO_LINES) + '<textarea class="cal-desc" id="schDesc" placeholder="Add description">' + esc(ev._description) + '</textarea></div>';
    var videoRow = '<div class="cal-sched-field">' + ico(ICO_VIDEO) +
      '<div class="cal-meet-block"><label class="cal-check cal-meet-toggle"><input type="checkbox" id="schMeeting"' + (ev._isMeeting ? ' checked' : '') + '><span>Video meeting</span></label>' +
      (ev._isMeeting ? '<div class="cal-meet-panel">' + (!isNew ? '<button type="button" class="cal-meet-join" id="schJoin">' + joinIcon() + 'Join meeting now</button>' : '<div class="cal-meet-note">An Atmos Meet link is added when you save. Guests get the join link.</div>') + '</div>' : '') +
      '</div></div>';
    var ICO_EVENT = '<rect x="3.5" y="4.5" width="13" height="12" rx="1.5"/><path d="M3.5 8h13M7 2.8v3M13 2.8v3"/>';
    var kindIco = kind === 'focus' ? ICO_FOCUS : (kind === 'ooo' ? ICO_OOO : (kind === 'meeting' ? ICO_VIDEO : ICO_EVENT));
    var h = '<div class="cal-sched cal-sched--' + kind + '">' +
      '<div class="cal-sched-top"><span class="cal-sched-kind">' + ico(kindIco) + (isNew ? 'New ' : 'Edit ') + (KIND_LBL[kind] || 'event') + '</span><span style="position:relative;display:inline-flex"><button type="button" class="cal-pillbtn cal-sched-date" id="schDate">' + dateLbl + chev('d') + '</button></span></div>' +
      '<input class="cal-sched-title" id="schTitle" placeholder="' + (kind === 'ooo' ? 'Out of office' : (kind === 'focus' ? 'Focus time' : 'Add title')) + '" value="' + esc(ev._title) + '">' +
      '<div class="cal-sched-field"><span class="cal-sched-accent" style="background:' + ev._color + '"></span>' +
        '<div class="cal-sched-when">' +
        (!ev._allDay ? '<div class="cal-sched-times">' + startDD + '<span class="cal-when-to">to</span>' + endDD + '</div>' : '<div class="cal-allday-flag">All day · ' + dateLbl + '</div>') +
        '</div></div>' +
      '<div class="cal-sched-opts"><label class="cal-check"><input type="checkbox" id="schAllDay"' + (ev._allDay ? ' checked' : '') + '><span>All day</span></label>' + repeatDD + '</div>';

    if (kind === 'focus') {
      h += '<div class="cal-sched-note">Focus time blocks your calendar so teammates see you as busy. No guests.</div>' +
        '<div class="cal-sched-div"></div>' + colorOnlyRow + notifRow;
    } else if (kind === 'ooo') {
      h += '<div class="cal-sched-div"></div>' +
        '<label class="cal-toggle-row" for="schAutoDecline"><span class="cal-toggle-txt"><span class="cal-toggle-ttl">Automatically decline invitations</span><span class="cal-toggle-sub">People who invite you will see you\'re out and get an auto-reply.</span></span><span class="cal-switch"><input type="checkbox" id="schAutoDecline"' + (ev._autoDecline ? ' checked' : '') + '><span class="cal-switch-track"></span></span></label>' +
        (ev._autoDecline ? '<div class="cal-sched-field cal-field--top">' + ico(ICO_LINES) + '<textarea class="cal-desc" id="schDesc" placeholder="Auto-decline message (optional)">' + esc(ev._description) + '</textarea></div>' : '');
    } else {
      h += renderInitiativeField();
      h += renderGuestsBlock();
      if (overlayPeople.length > 0) h += renderSuggestedTimes();
      if (kind === 'meeting') h += videoRow; /* video is core to a meeting */
      /* progressive disclosure: the rest of the options appear once a guest is added
         (or when editing). Until then, a fresh event stays lean. */
      var showMore = ev._showMore || overlayPeople.length > 0 || !isNew;
      if (showMore) {
        h += '<div class="cal-sched-div"></div>' +
          (kind === 'event' ? videoRow : '') + locationRow + colorBusyRow + notifRow + descRow;
      } else {
        h += '<button type="button" class="cal-morebtn" id="schMore">More options' + chev('d') + '</button>';
      }
    }
    h += '<div class="cal-sched-footer">' + (!isNew ? '<button type="button" class="cal-btn-ghost cal-btn-danger" id="schDelete">Delete</button>' : '') + '<span class="cal-sched-footer-sp"></span>' +
        '<button type="button" class="cal-btn-ghost" id="schCancel">Cancel</button><button type="button" class="cal-btn-primary" id="schSave">Save</button></div>' +
    '</div>';
    return h;
  }
  function joinIcon() { return '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="9.5" height="8" rx="1.6"/><path d="M12.5 9l4-2.2v6.4l-4-2.2Z"/></svg>'; }

  /* the three people of an initiative: owner, assignee, reporter (reporter derived) */
  function reporterFor(it) {
    var pool = APP.map(function (m) { return m.id; }).filter(function (id) { return id !== it.owner && id !== it.assignee; });
    if (!pool.length) return it.owner;
    return pool[it.id.charCodeAt(it.id.length - 1) % pool.length];
  }
  function rolePeople(it) {
    var arr = [{ role: 'Owner', id: it.owner }, { role: 'Assignee', id: it.assignee }, { role: 'Reporter', id: reporterFor(it) }];
    var seen = {};
    return arr.filter(function (r) { if (!r.id || seen[r.id]) return false; seen[r.id] = 1; return MEMBERS.some(function (m) { return m.id === r.id; }); });
  }
  var ICO_STAR = '<path d="M10 3l1.8 3.7 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4L4.2 7.3l4-.6L10 3Z"/>';
  var ICO_PEOPLE = '<circle cx="7.5" cy="7" r="2.4"/><path d="M3.5 16c0-2.4 1.8-4 4-4s4 1.6 4 4"/><path d="M13 5.6a2.4 2.4 0 0 1 0 4.6M16.5 16c0-2-1.1-3.4-2.6-3.9"/>';
  var ICO_PLUS = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>';
  var ICO_CHECK = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>';
  /* MULTI-initiative: pick one and it drops into the list below as its own people box;
     the selector resets to "Add another initiative…" so you can stack several. Each box's
     + adds that person as a guest → their calendar overlays beside mine on the right. */
  function renderInitiativeField() {
    var ev = scheduling; var added = ev._initiativeIds || [];
    var inis = S.state.initiatives.filter(function (i) { return !i.archived && added.indexOf(i.id) < 0; }).slice(0, 12);
    var dd = U.dd({ value: '', cls: 'cal-grow-dd', placeholder: added.length ? 'Add another initiative…' : 'Link to initiative…', search: true, searchPlaceholder: 'Search initiatives…',
      options: inis.map(function (i) { return { value: i.id, label: i.name }; }),
      onChange: function (v) { if (v) { ev._initiativeIds.push(v); renderSideBody(); } } });
    var boxes = added.map(function (id) {
      var it = S.getInitiative(id); if (!it) return '';
      var roles = rolePeople(it);
      return '<div class="cal-initbox"><div class="cal-initbox-hd">' + esc(it.name) + '<button type="button" class="cal-initbox-x" data-initrm="' + id + '" aria-label="Remove initiative">×</button></div>' +
        roles.map(function (r) {
          var mb = MEMBERS.find(function (m) { return m.id === r.id; }) || {};
          var isAdded = overlayPeople.some(function (p) { return p.id === r.id; });
          return '<button type="button" class="cal-initrow' + (isAdded ? ' added' : '') + '" data-grole="' + r.id + '">' +
            '<span class="cal-av" style="width:26px;height:26px;font-size:9px;background:' + (mb.c || '#888') + '">' + initials(mb.name || r.id) + '</span>' +
            '<span class="cal-initrow-info"><span class="cal-initrow-nm">' + esc(mb.name || r.id) + '</span><span class="cal-initrow-rl">' + r.role + '</span></span>' +
            '<span class="cal-initrow-add">' + (isAdded ? ICO_CHECK : ICO_PLUS) + '</span></button>';
        }).join('') + '</div>';
    }).join('');
    return '<div class="cal-sched-field cal-field--top">' + ico(ICO_STAR) + '<div class="cal-initwrap">' + dd + boxes + '</div></div>';
  }
  function renderGuestsBlock() {
    var ev = scheduling;
    var hostChip = '<span class="cal-gchip cal-gchip--host"><span class="cal-av" style="width:20px;height:20px;font-size:9px;background:' + ME.c + '">' + initials(ME.name) + '</span>You<span class="cal-gtag">host</span></span>';
    var guestChips = overlayPeople.map(function (p) {
      return '<span class="cal-gchip"><span class="cal-av" style="width:20px;height:20px;font-size:9px;background:' + p.color + '">' + initials(p.name) + '</span>' + esc(p.name.split(' ')[0]) + '<button type="button" class="cal-gchip-x" data-grm="' + p.id + '" aria-label="Remove">×</button></span>';
    }).join('');
    return '<div class="cal-guests">' +
      '<div class="cal-guests-lbl">Guests <span>' + overlayPeople.length + ' invited</span></div>' +
      '<div class="cal-guest-chips">' + hostChip + guestChips + '</div>' +
      '<div class="cal-gsearch"><input class="cal-gsearch-in" id="gSearch" placeholder="Search people to invite…" autocomplete="off"><div class="cal-gresults hidden" id="gResults"></div></div>' +
      '</div>';
  }
  /* recommend-on-type only — never dump the whole roster on focus */
  function renderGuestResults(q) {
    var res = $('gResults'); if (!res) return;
    var ql = (q || '').trim().toLowerCase();
    if (!ql) { res.classList.add('hidden'); res.innerHTML = ''; return; }
    var avail = MEMBERS.filter(function (m) { return !m.is_me && !overlayPeople.some(function (p) { return p.id === m.id; }); })
      .filter(function (m) { return m.name.toLowerCase().indexOf(ql) >= 0 || m.email.toLowerCase().indexOf(ql) >= 0; });
    if (!avail.length) { res.innerHTML = '<div class="cal-gempty">No matches</div>'; res.classList.remove('hidden'); return; }
    res.innerHTML = avail.slice(0, 6).map(function (m) { return '<button type="button" class="cal-gresult" data-gadd="' + m.id + '"><span class="cal-av" style="width:24px;height:24px;font-size:9px;background:' + m.c + '">' + initials(m.name) + '</span><span><div>' + esc(m.name) + '</div><div class="cal-gresult-em">' + esc(m.email) + '</div></span></button>'; }).join('');
    res.classList.remove('hidden');
    qsa('#gResults [data-gadd]').forEach(function (b) { b.onmousedown = function (e) { e.preventDefault(); addGuest(b.getAttribute('data-gadd')); }; });
  }
  function bindGuestsBlock() {
    if (!scheduling) return;
    qsa('[data-grm]').forEach(function (b) { b.onclick = function () { overlayPeople = overlayPeople.filter(function (p) { return p.id !== b.getAttribute('data-grm'); }); syncAutoTitle(); renderAll(); }; });
    qsa('[data-grole]').forEach(function (b) { b.onclick = function () { addGuest(b.getAttribute('data-grole')); }; });
    qsa('[data-initrm]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); var id = b.getAttribute('data-initrm'); scheduling._initiativeIds = scheduling._initiativeIds.filter(function (x) { return x !== id; }); renderSideBody(); }; });
    var inp = $('gSearch');
    if (inp) {
      inp.oninput = function () { renderGuestResults(inp.value); };
      inp.onblur = function () { setTimeout(function () { if ($('gResults')) $('gResults').classList.add('hidden'); }, 160); };
    }
  }
  /* add a guest → reveal all options, overlay their calendar (Day view, side-by-side) */
  function addGuest(id) { if (scheduling) scheduling._showMore = true; if (view !== 'day') view = 'day'; addPerson(id); }
  /* reminders live in a small popover — the form row shows only a compact summary */
  function notifSummary() {
    var ns = scheduling._notifs || [];
    if (!ns.length) return 'No reminder';
    if (ns.length === 1) { var n = ns[0]; return n.n + ' ' + (n.unit === 'minutes' ? 'min' : n.unit) + ' before'; }
    return ns.length + ' reminders';
  }
  function syncNotifBtn() { var b = $('schNotifBtn'); if (b) b.innerHTML = notifSummary() + chev('d'); }
  function renderNotifPop() {
    return '<div class="cal-notif-poplist">' + scheduling._notifs.map(function (n, i) {
      var unitDD = U.dd({ value: n.unit, sm: true, cls: 'cal-notif-unit', options: [{ value: 'minutes', label: 'min' }, { value: 'hours', label: 'hours' }, { value: 'days', label: 'days' }], onChange: function (v) { scheduling._notifs[i].unit = v; syncNotifBtn(); } });
      return '<div class="cal-notif-row"><input class="cal-notif-num" type="number" min="0" value="' + n.n + '" data-notif="' + i + '">' + unitDD + '<span class="cal-notif-before">before</span><button type="button" class="cal-mini-x" data-notifrm="' + i + '" aria-label="Remove">×</button></div>';
    }).join('') + '</div><button type="button" class="cal-addbtn" id="schAddNotif">+ Add reminder</button>';
  }
  function bindNotifs() {
    qsa('#schNotifPop [data-notif]').forEach(function (inp) { inp.oninput = function (e) { scheduling._notifs[+inp.getAttribute('data-notif')].n = Math.max(0, +e.target.value || 0); syncNotifBtn(); }; });
    qsa('#schNotifPop [data-notifrm]').forEach(function (b) { b.onclick = function () { scheduling._notifs.splice(+b.getAttribute('data-notifrm'), 1); if (!scheduling._notifs.length) scheduling._notifs = [{ n: 10, unit: 'minutes' }]; $('schNotifPop').innerHTML = renderNotifPop(); bindNotifs(); syncNotifBtn(); }; });
    if ($('schAddNotif')) $('schAddNotif').onclick = function () { scheduling._notifs.push({ n: 10, unit: 'minutes' }); $('schNotifPop').innerHTML = renderNotifPop(); bindNotifs(); syncNotifBtn(); };
  }
  function bindScheduler() {
    var ev = scheduling; if (!ev) return;
    if ($('schTitle')) $('schTitle').oninput = function (e) { ev._title = e.target.value; };
    if ($('schAllDay')) $('schAllDay').onchange = function (e) { ev._allDay = e.target.checked; renderSideBody(); };
    if ($('schMeeting')) $('schMeeting').onchange = function (e) { ev._isMeeting = e.target.checked; renderSideBody(); };
    if ($('schJoin')) $('schJoin').onclick = function () { openMeetingRoom(ev); };
    if ($('schLoc')) $('schLoc').oninput = function (e) { ev._location = e.target.value; };
    if ($('schDesc')) $('schDesc').oninput = function (e) { ev._description = e.target.value; };
    if ($('schAutoDecline')) $('schAutoDecline').onchange = function (e) { ev._autoDecline = e.target.checked; renderSideBody(); };
    if ($('schMore')) $('schMore').onclick = function () { ev._showMore = true; renderSideBody(); };
    if ($('schDate')) $('schDate').onclick = function () { openDatePopover($('schDate')); };
    /* reminders are an inline drop section (not a floating popup) — just toggle it */
    if ($('schNotifBtn')) $('schNotifBtn').onclick = function () { var p = $('schNotifPop'); if (p) p.classList.toggle('hidden'); };
    bindNotifs();
    if ($('schCancel')) $('schCancel').onclick = closeScheduler;
    if ($('schSave')) $('schSave').onclick = saveScheduler;
    if ($('schDelete')) $('schDelete').onclick = function () { deleteEvent(ev.id); };
    var t = $('schTitle'); if (t && !ev._showMore && !overlayPeople.length) t.focus();
  }
  function saveScheduler() {
    var ev = scheduling;
    if (ev._isMeeting && overlayPeople.length === 0) { toast('Add at least one guest to schedule a meeting.', { type: 'error' }); var gi = $('gSearch'); if (gi) gi.focus(); return; }
    var UNIT = { minutes: 1, hours: 60, days: 1440 };
    var payload = {
      title: (ev._title || '').trim() || '(no title)',
      start: ev._allDay ? dateKey(schedStart) : (dateKey(schedStart) + 'T' + pad2(schedStart.getHours()) + ':' + pad2(schedStart.getMinutes()) + ':00'),
      end: ev._allDay ? dateKey(schedEnd) : (dateKey(schedEnd) + 'T' + pad2(schedEnd.getHours()) + ':' + pad2(schedEnd.getMinutes()) + ':00'),
      all_day: ev._allDay, color: ev._color, location: (ev._location || '').trim(), description: ev._description,
      busy: ev._busy === 'busy', recurrence: ev._recurrence, is_meeting: ev._isMeeting,
      out_of_office: ev._kind === 'ooo', auto_decline: ev._kind === 'ooo' ? !!ev._autoDecline : undefined, initiative_ids: (ev._initiativeIds || []).slice(),
      guests: overlayPeople.map(function (p) { return { user_id: p.id, name: p.name, email: p.email, role: p.role || 'guest' }; }),
      rsvps: {}, organizer: { id: 'me', name: 'You', email: 'you@acme.co' },
      notifications: ev._notifs.map(function (n) { return { method: 'notification', minutes: Math.round(n.n * UNIT[n.unit]) }; })
    };
    if (ev.id) {
      var i = EVENTS.findIndex(function (x) { return x.id === ev.id; });
      if (i >= 0) EVENTS[i] = Object.assign({}, EVENTS[i], payload, { id: ev.id });
      toast('Event updated', { type: 'success' });
    } else {
      payload.id = nextId++; EVENTS.push(payload);
      toast(payload.is_meeting ? 'Meeting scheduled' : 'Event created', { type: 'success' });
    }
    closeScheduler();
  }
  function deleteEvent(id) {
    EVENTS = EVENTS.filter(function (e) { return e.id !== id; });
    scheduling = null; schedStart = null; schedEnd = null; closePopover();
    toast('Event deleted', { type: 'success' }); renderAll();
  }

  /* ===================== suggested times (AI) ===================== */
  /* a plain selectable list — sharp-corner rows, a radio bullet in front of each of
     the three options; pick one to set the slot. (No availability bar.) */
  function renderSuggestedTimes() {
    var curS = timeVal(schedStart), curE = timeVal(schedEnd);
    var sugg = [{ s: [10, 30], e: [11, 30], r: 'Everyone free' }, { s: [13, 0], e: [14, 0], r: 'Everyone free' }, { s: [15, 30], e: [16, 30], r: '1 tentative' }];
    var rows = sugg.map(function (s) {
      var sv = pad2(s.s[0]) + ':' + pad2(s.s[1]), evv = pad2(s.e[0]) + ':' + pad2(s.e[1]);
      var sel = sv === curS && evv === curE;
      var lbl = fmtTime(new Date(2000, 0, 1, s.s[0], s.s[1])) + ' – ' + fmtTime(new Date(2000, 0, 1, s.e[0], s.e[1]));
      return '<button type="button" class="cal-sugg-row' + (sel ? ' sel' : '') + '" data-sh="' + s.s[0] + '" data-sm="' + s.s[1] + '" data-eh="' + s.e[0] + '" data-em="' + s.e[1] + '">' +
        '<span class="cal-sugg-bullet"></span><span class="cal-sugg-time">' + lbl + '</span><span class="cal-sugg-reason">' + s.r + '</span></button>';
    }).join('');
    return '<div class="cal-sched-sugg"><div class="cal-sugg-hd">Suggested times<span>everyone\'s availability</span></div><div class="cal-sugg-list">' + rows + '</div></div>';
  }
  function bindAvailability() {
    if (!scheduling) return;
    qsa('.cal-sugg-row').forEach(function (b) {
      b.onclick = function () {
        var sh = +b.getAttribute('data-sh'), sm = +b.getAttribute('data-sm'), eh = +b.getAttribute('data-eh'), em = +b.getAttribute('data-em');
        var base = startOfDay(schedStart);
        schedStart = new Date(base.getFullYear(), base.getMonth(), base.getDate(), sh, sm);
        schedEnd = new Date(base.getFullYear(), base.getMonth(), base.getDate(), eh, em);
        cursor = startOfDay(schedStart);
        renderAll();
      };
    });
  }

  /* ===================== date popover ===================== */
  function openDatePopover(anchor) {
    closeAnyPopover();
    var dview = startOfMonth(schedStart);
    var render = function () {
      var y = dview.getFullYear(), m = dview.getMonth();
      var first = new Date(y, m, 1).getDay();
      var cells = Array.from({ length: 42 }, function (_, i) { return new Date(y, m, 1 - first + i); });
      var today = new Date();
      var h = '<div class="cal-pop cal-datepop" id="datePop" style="position:absolute;z-index:300;width:240px" role="dialog">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px"><button type="button" class="cal-iconbtn" data-dm="-1">' + chev('l') + '</button><span style="font-family:var(--font-display);font-weight:600;font-size:13px;color:var(--ink)">' + MONTHS[m] + ' ' + y + '</span><button type="button" class="cal-iconbtn" data-dm="1">' + chev('r') + '</button></div>' +
        '<div class="cal-mini-dow">' + WEEKDAYS.map(function (d) { return '<span>' + d[0] + '</span>'; }).join('') + '</div><div class="cal-mini-grid">';
      cells.forEach(function (d) { var cls = ['cal-mini-cell']; if (d.getMonth() !== m) cls.push('out'); if (sameDay(d, schedStart)) cls.push('sel'); if (sameDay(d, today)) cls.push('today'); h += '<button type="button" class="' + cls.join(' ') + '" data-pick="' + dateKey(d) + '">' + d.getDate() + '</button>'; });
      h += '</div></div>';
      var existing = $('datePop'); if (existing) existing.remove();
      anchor.parentElement.insertAdjacentHTML('beforeend', h);
      var pop = $('datePop'); pop.style.top = '38px'; pop.style.left = '0';
      pop.querySelectorAll('[data-dm]').forEach(function (b) { b.onclick = function () { dview = addMonths(dview, +b.getAttribute('data-dm')); render(); }; });
      pop.querySelectorAll('[data-pick]').forEach(function (b) { b.onclick = function () { var d = parseDT(b.getAttribute('data-pick')); var delta = Math.round((startOfDay(d) - startOfDay(schedStart)) / 86400000); schedStart = addDays(schedStart, delta); schedEnd = addDays(schedEnd, delta); cursor = startOfDay(schedStart); pop.remove(); renderAll(); }; });
    };
    render();
    setTimeout(function () { var close = function (e) { var p = $('datePop'); if (p && !p.contains(e.target) && e.target !== anchor) { p.remove(); document.removeEventListener('mousedown', close); } }; document.addEventListener('mousedown', close); }, 0);
  }
  function closeAnyPopover() { var p = $('datePop'); if (p) p.remove(); }

  /* ===================== event card popover ===================== */
  function openDetail(occ) {
    if (!occ) return;
    if (occ._act) { toast('“' + occ.title + '” is scheduled in the Act board — open the initiative’s Act board to change it.', { type: 'info' }); return; }
    scheduling = null; renderSideBody(); renderEventCard(occ);
  }
  function closePopover() { var p = $('popoverHost'); if (p) p.innerHTML = ''; }
  /* The popover host renders full-screen, flex-centered scrims (event card, day list,
     meeting room). It's authored inside the calendar view, which lives under .app's
     `zoom` — and `position:fixed` resolves against the zoomed space, pulling those
     centered overlays toward the top-left instead of the true page center. Re-parent
     the host to <body> and give it its own zoom: an element's own zoom keeps its
     containing block = the real viewport, so the scrims center on the WHOLE page. */
  function popHost() {
    var p = $('popoverHost'); if (!p) return p;
    if (p.parentElement !== document.body) {
      p.style.zoom = parseFloat(getComputedStyle(U.$('.app')).zoom) || 1;
      document.body.appendChild(p);
    }
    return p;
  }
  function renderEventCard(occ) {
    var me = 'me';
    var s = occ._start || parseDT(occ.start); var e = occ._end || parseDT(occ.end) || s;
    var org = String((occ.organizer || {}).id || '');
    var hasMG = Array.isArray(occ.guests) && occ.guests.some(function (g) { return g.user_id; });
    var amOrg = org === me || (!org && !hasMG);
    var amGuest = Array.isArray(occ.guests) && occ.guests.some(function (g) { return String(g.user_id) === me; });
    var rsvps = occ.rsvps || {};
    var raw = rsvps[me];
    var myStatus = amOrg ? 'accepted' : ((raw === 'accepted' || raw === 'declined' || raw === 'maybe') ? raw : 'pending');
    var dateLabel = s ? (WEEKDAYS_FULL[s.getDay()] + ', ' + MONTHS[s.getMonth()] + ' ' + s.getDate()) : '';
    var timeLabel = occ.all_day ? 'All day' : (s && e ? (fmtTime(s) + ' – ' + fmtTime(e)) : '');
    var ended = occ.meeting_state === 'ended';
    var canJoin = occ.is_meeting && !ended && (amOrg || myStatus === 'accepted' || myStatus === 'maybe');
    var mustRespond = occ.is_meeting && amGuest && !amOrg && myStatus === 'pending';
    var pendingProps = (occ.proposals || []).filter(function (p) { return p && p.status === 'pending'; });
    var canPropose = occ.is_meeting && amGuest && !amOrg && !occ.all_day && (!occ.recurrence || occ.recurrence === 'none');
    var byId = new Map(MEMBERS.map(function (m) { return [m.id, m]; }));
    var seen = new Set(); var att = [];
    if (org) { att.push({ id: org, name: (occ.organizer || {}).name || (occ.organizer || {}).email, email: (occ.organizer || {}).email, role: 'organizer' }); seen.add(org); }
    (occ.guests || []).forEach(function (g) { var uid = String(g.user_id || ''); if (!uid || seen.has(uid)) return; seen.add(uid); att.push({ id: uid, name: g.name || (byId.get(uid) || {}).name || g.email, email: g.email, role: g.role === 'required' ? 'required' : 'guest' }); });
    var statusOf = function (a) { return a.role === 'organizer' ? 'accepted' : (rsvps[a.id] || 'pending'); };
    var counts = {}; att.forEach(function (a) { var st = statusOf(a); counts[st] = (counts[st] || 0) + 1; });
    var BADGE = { accepted: { d: 'M4 8.5l2.5 2.5L12 5', bg: 'var(--success)' }, declined: { d: 'M5 5l6 6M11 5l-6 6', bg: 'var(--danger)' }, maybe: { d: 'M6 6a2 2 0 1 1 2.6 1.9c-.6.2-.6.6-.6 1.1M8 12h.01', bg: 'var(--warn)' } };
    var fmtProp = function (p) { var ps = parseDT(p.start); var pe = parseDT(p.end); return WEEKDAYS[ps.getDay()] + ', ' + MONTHS_SHORT[ps.getMonth()] + ' ' + ps.getDate() + ' · ' + fmtTime(ps) + (pe ? ' – ' + fmtTime(pe) : ''); };

    var h = '<div class="cal-evpop-scrim" id="evScrim"><div class="cal-evpop" role="dialog">' +
      '<div class="cal-evpop-top">' +
        (amOrg ? '<div class="cal-evpop-acts"><button type="button" class="cal-iconbtn" id="evEdit" aria-label="Edit"><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4l3 3M4 16l1-3 8-8 2 2-8 8-3 1Z"/></svg></button><button type="button" class="cal-iconbtn" id="evDelete" aria-label="Delete"><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6h11M8 6V4.6h4V6M6 6l.7 9h6.6L15 6"/></svg></button></div>' : '<span class="cal-evpop-kind">' + (amGuest ? 'Invitation' : 'Event') + '</span>') +
        '<button type="button" class="cal-iconbtn" id="evClose" aria-label="Close"><svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg></button>' +
      '</div><div class="cal-evpop-body">' +
        '<div class="cal-evpop-title"><span class="cal-dot" style="background:' + occ.color + '"></span><h3>' + esc(occ.title || '(no title)') + '</h3></div>' +
        '<div class="cal-evpop-time">' + dateLabel + '<br>' + timeLabel + '</div>';
    if (canJoin) h += '<button type="button" class="cal-meet-join" id="evJoin">' + joinIcon() + (occ.meeting_state === 'live' ? 'Join now' : 'Join meeting') + '</button>';
    else if (mustRespond) h += '<div class="cal-evpop-hint">Respond <b>Yes</b> below to get the join link when it\'s time.</div>';
    if (amOrg && pendingProps.length) {
      h += '<div class="cal-prop-block"><div class="cal-prop-hd">Proposed times</div><div class="cal-prop-tip">Open one in the calendar to see it against everyone\'s schedule — then accept or decline there.</div>';
      pendingProps.forEach(function (p) { h += '<div class="cal-prop-card"><div class="cal-prop-info"><span class="cal-prop-by">' + esc(p.by_name || 'A guest') + ' proposed</span><span class="cal-prop-when">' + fmtProp(p) + '</span></div><button type="button" class="cal-prop-view" data-accept="' + p.id + '"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="13" height="12" rx="2"/><path d="M3.5 8h13M7 2.5v3M13 2.5v3"/></svg>Accept</button></div>'; });
      h += '</div>';
    }
    if (amGuest && !amOrg) {
      h += '<div class="cal-rsvp"><span class="cal-rsvp-q">Going?</span><div class="cal-rsvp-btns">';
      [['accepted', 'Yes'], ['declined', 'No'], ['maybe', 'Maybe']].forEach(function (p) { h += '<button type="button" class="cal-rsvp-btn' + (myStatus === p[0] ? ' on ' + p[0] : '') + '" data-rsvp="' + p[0] + '">' + p[1] + '</button>'; });
      h += '</div></div>';
    }
    if (canPropose) h += '<div class="cal-prop-block"><button type="button" class="cal-prop-open" id="evPropose"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="13" height="12" rx="2"/><path d="M3.5 8h13M7 2.5v3M13 2.5v3M10 10.5v3M8.5 12h3"/></svg>Propose a new time</button></div>';
    if (occ.location) h += '<div class="cal-sched-readrow"><span class="cal-sched-readlbl">Location</span><span>' + esc(occ.location) + '</span></div>';
    if (att.length) {
      h += '<div class="cal-guests-block"><div class="cal-guests-sum">' + att.length + ' guest' + (att.length > 1 ? 's' : '') + ((counts.accepted || counts.declined || counts.maybe) ? ' · ' + (counts.accepted || 0) + ' yes' + (counts.declined ? ' · ' + counts.declined + ' no' : '') + (counts.maybe ? ' · ' + counts.maybe + ' maybe' : '') : '') + '</div>';
      att.forEach(function (a) { var b = BADGE[statusOf(a)]; var mm = byId.get(a.id) || {}; h += '<div class="cal-guest-line"><span class="cal-guest-av-wrap"><span class="cal-av" style="width:24px;height:24px;background:' + (mm.c || '#888') + ';font-size:10px">' + initials(a.name) + '</span>' + (b ? '<span class="cal-guest-badge" style="background:' + b.bg + '"><svg viewBox="0 0 16 16" width="9" height="9" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="' + b.d + '"/></svg></span>' : '') + '</span><span class="cal-guest-info"><span class="cal-guest-nm">' + esc(a.name || a.email) + (a.id === me ? ' (you)' : '') + '</span><span class="cal-guest-rl">' + (a.role === 'organizer' ? 'Organizer' : (a.role === 'required' ? 'Required' : 'Optional')) + '</span></span></div>'; });
      h += '</div>';
    }
    if (occ.description) h += '<div class="cal-sched-readrow"><span class="cal-sched-readlbl">Notes</span><span style="white-space:pre-wrap">' + esc(occ.description) + '</span></div>';
    if (occ.notifications && occ.notifications.length) h += '<div class="cal-sched-readrow"><span class="cal-sched-readlbl">Reminder</span><span>' + occ.notifications.map(function (n) { return n.minutes + ' min before'; }).join(' · ') + '</span></div>';
    if ((occ.organizer || {}).name) h += '<div class="cal-sched-readrow"><span class="cal-sched-readlbl">Calendar</span><span>' + esc(occ.organizer.name) + '</span></div>';
    h += '</div></div></div>';
    popHost().innerHTML = h;
    $('evScrim').onmousedown = function (e) { if (e.target === e.currentTarget) closePopover(); };
    $('evClose').onclick = closePopover;
    if ($('evEdit')) $('evEdit').onclick = function () { closePopover(); openEdit(occ); };
    if ($('evDelete')) $('evDelete').onclick = function () { closePopover(); deleteEvent(occ.id); };
    if ($('evJoin')) $('evJoin').onclick = function () { closePopover(); openMeetingRoom(occ); };
    if ($('evPropose')) $('evPropose').onclick = function () { toast('Compose proposal opened on the grid', { type: 'info' }); closePopover(); };
    qsa('[data-rsvp]').forEach(function (b) { b.onclick = function () { var ev = EVENTS.find(function (x) { return x.id === occ.id; }); if (ev) { ev.rsvps = ev.rsvps || {}; ev.rsvps[me] = b.getAttribute('data-rsvp'); } toast('Response saved', { type: 'success' }); renderEventCard(Object.assign({}, occ, { rsvps: ev.rsvps })); renderAll(); }; });
    qsa('[data-accept]').forEach(function (b) { b.onclick = function () { var ev = EVENTS.find(function (x) { return x.id === occ.id; }); if (ev && ev.proposals) { var p = ev.proposals.find(function (x) { return x.id === b.getAttribute('data-accept'); }); if (p) { ev.start = p.start; ev.end = p.end; p.status = 'accepted'; } } toast('Meeting time updated — everyone notified', { type: 'success' }); closePopover(); renderAll(); }; });
  }

  /* ===================== day popover ===================== */
  function openDayPopover(date, items) {
    var h = '<div class="cal-daypop-scrim" id="dayScrim"><div class="cal-daypop" role="dialog">' +
      '<div class="cal-daypop-hd"><div><div class="cal-daypop-dow">' + WEEKDAYS_FULL[date.getDay()] + '</div><div class="cal-daypop-num">' + MONTHS_SHORT[date.getMonth()] + ' ' + date.getDate() + '</div></div><button type="button" class="cal-iconbtn" id="dayClose" aria-label="Close"><svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg></button></div>' +
      '<div class="cal-daypop-list">';
    items.forEach(function (o) { h += '<button type="button" class="cal-daypop-row" data-day-ev="' + o._tkey + '"><span class="cal-daypop-dot" style="background:' + o._color + '"></span><span class="cal-daypop-time">' + (o.allDay ? 'all-day' : fmtTime(o._start)) + '</span><span class="cal-daypop-ttl">' + esc(o.title || '(no title)') + '</span></button>'; });
    h += '</div></div></div>';
    popHost().innerHTML = h;
    $('dayScrim').onmousedown = function (e) { if (e.target === e.currentTarget) closePopover(); };
    $('dayClose').onclick = closePopover;
    qsa('[data-day-ev]').forEach(function (b) { b.onclick = function () { var o = items.find(function (x) { return x._tkey === b.getAttribute('data-day-ev'); }); closePopover(); openDetail(o); }; });
  }

  /* ===================== meeting room ===================== */
  function openMeetingRoom(occ) {
    var tiles = [{ name: 'You', self: true }].concat((occ.guests || []).map(function (g) { return { name: g.name || g.email }; }));
    if (tiles.length < 2) tiles.push({ name: 'Priya Kapoor' });
    var micOn = true, camOn = true, sharing = false, chatOpen = false, handUp = false, rec = false;
    var draw = function () {
      var grid = '<div class="mtg-grid n' + Math.min(tiles.length, 9) + '">';
      tiles.forEach(function (t, i) { grid += '<div class="mtg-tile' + (i === 1 ? ' speaking' : '') + '"><div class="mtg-tile-avatar">' + ((t.name[0] || '?').toUpperCase()) + '</div><div class="mtg-tile-bar"><span class="mtg-tile-name">' + esc(t.name) + (t.self ? ' (you)' : '') + '</span></div></div>'; });
      grid += '</div>';
      var h = '<div class="mtg-overlay" id="mtgOverlay" role="dialog"><div class="mtg-window">' +
        '<header class="mtg-head"><span class="mtg-title">' + esc(occ.title || 'Meeting') + '</span>' + (rec ? '<span class="mtg-recpill"><span class="mtg-recdot"></span> Recording</span>' : '') + '<span class="mtg-count">' + tiles.length + ' in call</span><button class="mtg-x" id="mtgX" aria-label="Leave">✕</button></header>' +
        '<div class="mtg-body"><div class="mtg-stage">' + grid + '</div></div>' +
        '<footer class="mtg-bar">' +
          '<button class="mtg-ctrl' + (micOn ? '' : ' off') + '" id="mMic" title="' + (micOn ? 'Mute' : 'Unmute') + '">' + (micOn ? '🎤' : '🚫') + '</button>' +
          '<button class="mtg-ctrl' + (camOn ? '' : ' off') + '" id="mCam" title="' + (camOn ? 'Camera off' : 'Camera on') + '">' + (camOn ? '📷' : '📵') + '</button>' +
          '<button class="mtg-ctrl' + (sharing ? ' on' : '') + '" id="mShare" title="Share screen">🖥</button>' +
          '<span class="mtg-bar-div"></span>' +
          '<button class="mtg-ctrl" id="mReact" title="Reactions">😀</button>' +
          '<button class="mtg-ctrl' + (handUp ? ' on' : '') + '" id="mHand" title="Raise hand">✋</button>' +
          '<button class="mtg-ctrl' + (rec ? ' on' : '') + '" id="mRec" title="Record transcript">⏺</button>' +
          '<button class="mtg-ctrl' + (chatOpen ? ' on' : '') + '" id="mChat" title="Chat">💬</button>' +
          '<span class="mtg-bar-sp"></span>' +
          '<button class="mtg-end" id="mEnd" title="End for everyone">End for all</button>' +
          '<button class="mtg-leave" id="mLeave">Leave</button>' +
        '</footer></div></div>';
      popHost().innerHTML = h;
      var close = function () { closePopover(); toast('Left the meeting', { type: 'info' }); };
      $('mtgX').onclick = close; $('mLeave').onclick = close; $('mEnd').onclick = function () { closePopover(); toast('Meeting ended for everyone', { type: 'info' }); };
      $('mMic').onclick = function () { micOn = !micOn; draw(); }; $('mCam').onclick = function () { camOn = !camOn; draw(); };
      $('mShare').onclick = function () { sharing = !sharing; draw(); }; $('mHand').onclick = function () { handUp = !handUp; draw(); };
      $('mRec').onclick = function () { rec = !rec; draw(); }; $('mChat').onclick = function () { chatOpen = !chatOpen; draw(); };
      $('mReact').onclick = function () { toast('👍 reaction sent', { type: 'info' }); };
    };
    draw();
  }

  /* ===================== top-level render ===================== */
  function setActiveView() { qsa('.cal-viewseg-btn').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === view); }); }
  /* the calendar subnav stays the normal width like every other section; it only
     widens to fit the scheduler when you're actively creating or comparing people. */
  function syncSidebarWidth() {
    var sn = document.querySelector('.subnav--cal');
    if (sn) sn.classList.toggle('subnav--cal-wide', !!(scheduling || overlayPeople.length));
  }
  function renderAll() {
    var rl = $('rangeLabel'); if (rl) rl.textContent = headerLabel();
    setActiveView();
    syncSidebarWidth();
    renderMiniMonth();
    renderSideBody();
    renderLegend();
    renderGrid();
  }

  /* ===================== mount: subnav (left panel) ===================== */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.calendar = function (el) {
    el.classList.add('subnav--cal');
    el.innerHTML =
      '<div class="cal-side calx" id="calSide">' +
        '<div class="cal-side-section"><div class="cal-create-wrap" id="createWrap">' +
          '<button type="button" class="cal-create cal-create--full" id="createBtn"><svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M9 4v10M4 9h10"/></svg>Create</button>' +
          '<button type="button" class="cal-create-caret" id="createCaret" aria-label="Create options"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6l4 4 4-4"/></svg></button>' +
          '<div class="cal-pop cal-create-menu hidden" id="createMenu" role="menu">' +
            '<button type="button" data-kind="event"><span class="cal-create-ico" style="background:#3b6390"></span>Event</button>' +
            '<button type="button" data-kind="meeting"><span class="cal-create-ico" style="background:#2f6f86"></span>Video meeting</button>' +
            '<button type="button" data-kind="focus"><span class="cal-create-ico" style="background:#6f5388"></span>Focus time</button>' +
            '<button type="button" data-kind="ooo"><span class="cal-create-ico" style="background:#a8443a"></span>Out of office</button>' +
          '</div></div></div>' +
        '<div class="cal-side-section"><div class="cal-mini" id="miniMonth"></div></div>' +
        '<div class="cal-side-section cal-side-grow" id="sideBody"></div>' +
      '</div>';
    $('createBtn').onclick = function () { openScheduler('event'); };
    $('createCaret').onclick = function (e) { e.stopPropagation(); createMenuOpen = !createMenuOpen; $('createMenu').classList.toggle('hidden', !createMenuOpen); };
    qsa('#createMenu [data-kind]').forEach(function (b) { b.onclick = function () { $('createMenu').classList.add('hidden'); createMenuOpen = false; openScheduler(b.getAttribute('data-kind')); }; });
    document.addEventListener('mousedown', function (e) { var wrp = $('createWrap'); if (createMenuOpen && wrp && !wrp.contains(e.target)) { createMenuOpen = false; var cm = $('createMenu'); if (cm) cm.classList.add('hidden'); } });
    renderMiniMonth();
    renderSideBody();
  };

  /* ===================== mount: view (toolbar + surface) ===================== */
  function render(root) {
    root.innerHTML =
      '<div class="calx calx-cal">' +
        '<div class="cal-toolbar">' +
          '<button type="button" class="cal-today" id="todayBtn">Today</button>' +
          '<div class="cal-nav"><button type="button" class="cal-iconbtn" id="navPrev" aria-label="Previous">' + chev('l') + '</button><button type="button" class="cal-iconbtn" id="navNext" aria-label="Next">' + chev('r') + '</button></div>' +
          '<span class="cal-range" id="rangeLabel">—</span>' +
          '<span class="cal-toolbar-sp"></span>' +
          '<button type="button" class="cal-bell" id="bellBtn" aria-label="Invites" title="Invites & RSVP updates"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 8a4.5 4.5 0 0 1 9 0c0 4 1.7 5.2 1.7 5.2H3.8S5.5 12 5.5 8Z"/><path d="M8.4 16a1.8 1.8 0 0 0 3.2 0"/></svg><span class="cal-bell-dot"></span></button>' +
          '<div class="cal-viewseg" id="viewSeg"><button type="button" class="cal-viewseg-btn" data-view="month">Month</button><button type="button" class="cal-viewseg-btn" data-view="week">Week</button><button type="button" class="cal-viewseg-btn on" data-view="day">Day</button></div>' +
        '</div>' +
        '<div class="cal-surface"><div id="legendBar"></div><div id="gridHost" style="flex:1 1 auto;min-height:0;display:flex;flex-direction:column"></div></div>' +
        '<div id="popoverHost"></div>' +
      '</div>';
    $('todayBtn').onclick = function () { cursor = new Date(); miniView = startOfMonth(cursor); renderAll(); };
    $('navPrev').onclick = function () { cursor = view === 'month' ? addMonths(cursor, -1) : addDays(cursor, view === 'week' ? -7 : -1); renderAll(); };
    $('navNext').onclick = function () { cursor = view === 'month' ? addMonths(cursor, 1) : addDays(cursor, view === 'week' ? 7 : 1); renderAll(); };
    qsa('.cal-viewseg-btn').forEach(function (b) { b.onclick = function () { view = b.getAttribute('data-view'); renderAll(); }; });
    $('bellBtn').onclick = function () { var inv = EVENTS.find(function (e) { return e.organizer && e.organizer.id !== 'me' && (e.guests || []).some(function (g) { return g.user_id === 'me'; }); }); if (inv) { cursor = startOfDay(parseDT(inv.start)); openDetail(Object.assign({}, inv, { _start: parseDT(inv.start), _end: parseDT(inv.end) })); renderAll(); } else toast('No new invites', { type: 'info' }); };
    if (!escBound) { document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePopover(); }); escBound = true; }
    /* range label + legend + grid (mini-month & sideBody were rendered by the subnav) */
    var rl = $('rangeLabel'); if (rl) rl.textContent = headerLabel();
    setActiveView();
    renderLegend();
    renderGrid();
  }

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.calendar = render;
})(window);
