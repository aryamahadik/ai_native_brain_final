/* Atmos UI runtime — DOM helpers, overlays, and hand-rolled SVG instruments. */
(function (w) {
  /* ---------- tiny DOM helpers ---------- */
  function el(html) { var t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  var appRoot = function () { return $('.app') || document.body; };

  /* ---------- toast ---------- */
  function toast(msg, opts) {
    opts = opts || {};
    var wrap = $('.toast-wrap'); if (!wrap) { wrap = el('<div class="toast-wrap"></div>'); appRoot().appendChild(wrap); }
    var dotCls = opts.kind ? 'dot--' + opts.kind : 'dot--accent';
    var t = el('<div class="toast"><span class="dot ' + dotCls + '"></span><span>' + esc(msg) + '</span></div>');
    wrap.appendChild(t);
    setTimeout(function () { t.style.transition = 'opacity .3s, transform .3s'; t.style.opacity = '0'; t.style.transform = 'translateY(8px)'; setTimeout(function () { t.remove(); }, 320); }, opts.ms || 2400);
  }

  /* ---------- modal ---------- */
  function closeOverlays(sel) { $$(sel).forEach(function (n) { n.remove(); }); }
  function modal(o) {
    o = o || {};
    closeOverlays('.scrim,.modal');
    var scrim = el('<div class="scrim"></div>');
    var m = el(
      '<div class="modal" role="dialog">' +
        '<div class="modal__head"><div><div class="eyebrow eyebrow--accent" style="margin-bottom:6px">' + esc(o.eyebrow || 'ATMOS') + '</div><h2 style="font-size:21px">' + esc(o.title || '') + '</h2></div>' +
        '<button class="btn btn--icon btn--ghost" data-close>' + w.icon('x', 16) + '</button></div>' +
        '<div class="modal__body">' + (o.body || '') + '</div>' +
        '<div class="modal__foot"></div>' +
      '</div>');
    (o.foot || []).forEach(function (b) { $('.modal__foot', m).appendChild(b); });
    if (!o.foot || !o.foot.length) $('.modal__foot', m).remove();
    /* Mount on <body>, NOT .app: .app has `zoom`, which resolves `position:fixed`
       against the zoomed coordinate space and pulls centered overlays toward the
       top-left (the content/"hero" region) instead of the true viewport center.
       Mounting on <body> and zooming the modal itself keeps its containing block =
       the real viewport, so the CSS `left:50%; top:50%` centers on the WHOLE page.
       The scrim stays unzoomed so `inset:0` covers the full viewport. */
    var appZoom = parseFloat(getComputedStyle(appRoot()).zoom) || 1;
    m.style.zoom = appZoom;
    document.body.appendChild(scrim); document.body.appendChild(m);
    function close() { scrim.remove(); m.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    scrim.addEventListener('click', close);
    $$('[data-close]', m).forEach(function (b) { b.addEventListener('click', close); });
    if (o.onMount) o.onMount(m, close);
    return { node: m, close: close };
  }

  /* ---------- drawer ---------- */
  function drawer(o) {
    o = o || {};
    closeOverlays('.scrim--drawer,.drawer');
    var scrim = el('<div class="scrim scrim--drawer"></div>');
    var d = el(
      '<div class="drawer ' + (o.wide ? 'drawer--wide' : '') + '" role="dialog">' +
        '<div class="drawer__head"><div>' + (o.eyebrow ? '<div class="eyebrow" style="margin-bottom:5px">' + esc(o.eyebrow) + '</div>' : '') +
        '<div style="font-size:16px;font-weight:500;letter-spacing:-.02em;color:var(--text-strong)">' + esc(o.title || '') + '</div></div>' +
        '<button class="btn btn--icon btn--ghost" data-close>' + w.icon('x', 16) + '</button></div>' +
        '<div class="drawer__body">' + (o.body || '') + '</div>' +
      '</div>');
    /* Mount on <body>, NOT .app: .app has `zoom`, which makes `position:fixed; right:0`
       resolve against the zoomed coordinate space and pushes the drawer off-screen.
       Match the app's density by zooming the drawer itself (an element's own zoom keeps
       its containing block = the real viewport, so right:0 lands at the viewport edge). */
    d.style.zoom = parseFloat(getComputedStyle(appRoot()).zoom) || 1;
    document.body.appendChild(scrim); document.body.appendChild(d);
    function close() { d.style.transition = 'transform .26s var(--ease)'; d.style.transform = 'translateX(100%)'; scrim.remove(); setTimeout(function () { d.remove(); }, 260); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    scrim.addEventListener('click', close);
    $$('[data-close]', d).forEach(function (b) { b.addEventListener('click', close); });
    if (o.onMount) o.onMount(d, close);
    return { node: d, close: close };
  }

  /* leading visual for a menu / dropdown option — avatar (people) ▸ brand logo
     (tools & sources) ▸ colored dot (status/priority) ▸ glyph icon, in that order */
  function itemVisual(it) {
    if (!it) return '';
    if (it.avatar) return avatar(it.avatar, { cls: 'avatar--sm' });
    if (it.brand) return brandLogo(it.brand, 16);
    if (it.dot) return '<span class="menu__dot" style="background:' + it.dot + '"></span>';
    if (it.icon) return w.icon(it.icon, 14);
    return '';
  }

  /* ---------- context menu ---------- */
  function menu(anchor, items, opts) {
    opts = opts || {};
    closeOverlays('.menu,.menu-scrim');
    var rect = anchor.getBoundingClientRect();
    var z = (parseFloat(getComputedStyle(appRoot()).zoom) || 1);
    var scored = items.some(function (it) { return it && it.score != null; });
    var m = el('<div class="menu' + (opts.search ? ' menu--search' : '') + (scored ? ' menu--scored' : '') + '"></div>');
    var search = null, list = m;
    if (opts.search) {
      var sb = el('<div class="menu__search">' + w.icon('search', 13) + '<input class="menu__sinput" placeholder="' + esc(opts.placeholder || 'Search…') + '"></div>');
      m.appendChild(sb); search = sb.querySelector('input');
      list = el('<div class="menu__list"></div>'); m.appendChild(list);
    }
    items.forEach(function (it) {
      if (it.sep) { list.appendChild(el('<div class="menu__sep"></div>')); return; }
      var score = (it.score != null)
        ? '<span class="menu__item-score menu__item-score--' + (it.scoreBand || 'mid') + '" title="' + it.score + '% match for this ticket">' +
            '<span class="bar bar--thin menu__item-score-bar"><span class="bar__fill" style="width:' + it.score + '%"></span></span>' +
            '<span class="menu__item-score-n">' + it.score + '<span class="menu__item-score-pct">%</span></span></span>'
        : '';
      var trail = (it.sub ? '<span class="menu__item-sub">' + esc(it.sub) + '</span>' : '') + score +
        (it.selected ? '<span class="menu__item-ck">' + w.icon('check', 14) + '</span>' : '');
      var mi = el('<div class="menu__item ' + (it.danger ? 'menu__item--danger ' : '') + (it.selected ? 'menu__item--on' : '') + '" data-lbl="' + esc((it.label + ' ' + (it.sub || '')).toLowerCase()) + '">' +
        itemVisual(it) +
        '<span class="menu__item-t">' + esc(it.label) + '</span>' + trail + '</div>');
      mi.addEventListener('click', function () { close(); it.onClick && it.onClick(); });
      list.appendChild(mi);
    });
    /* Mount on <body>, NOT .app: .app's `zoom` makes it a stacking context, which
       traps anything inside it BELOW body-level overlays (modals at --z-modal,
       drawers at --z-drawer) no matter how high its own z-index is. A dropdown
       opened from inside a modal must paint ABOVE that modal, so mount it where the
       modal lives and zoom the menu itself to match the app's density (same trick
       modal()/drawer() use). Scrim + menu sit just above --z-modal to clear any
       open modal/drawer while staying below toasts (--z-toast). */
    var sc = el('<div class="menu-scrim" style="position:fixed;inset:0;z-index:calc(var(--z-modal) + 1)"></div>');
    m.style.zoom = z;
    m.style.zIndex = 'calc(var(--z-modal) + 2)';
    document.body.appendChild(sc); document.body.appendChild(m);
    /* position relative to the menu's own zoom (offsetWidth/Height are in the menu's
       unzoomed space; rect & viewport are screen px, so divide them by z to match) */
    m.style.left = (rect.left / z) + 'px';
    m.style.top = ((rect.bottom + 4) / z) + 'px';
    var mw = m.offsetWidth, mh = m.offsetHeight;
    var vw = window.innerWidth / z, vh = window.innerHeight / z;
    if (rect.left / z + mw > vw - 8) m.style.left = (rect.right / z - mw) + 'px';
    /* flip upward when the menu would spill past the bottom of the viewport
       (e.g. the model/lane pickers sitting on the chat composer at screen bottom) */
    if ((rect.bottom + 4) / z + mh > vh - 8) {
      var up = (rect.top - 4) / z - mh;
      m.style.top = Math.max(8, up) + 'px';
    }
    function close() { m.remove(); sc.remove(); }
    sc.addEventListener('click', close);
    if (search) {
      search.addEventListener('input', function () {
        var q = this.value.toLowerCase();
        $$('.menu__item', list).forEach(function (mi) { mi.style.display = mi.getAttribute('data-lbl').indexOf(q) > -1 ? '' : 'none'; });
      });
      setTimeout(function () { search.focus(); }, 20);
    }
    return { close: close };
  }

  /* calendar date picker — a month-grid dropdown anchored to a button.
     Sharp corners + scrim + zoom mirror menu(); onPick(label) receives a "MMM D"
     string (with the year appended when it isn't the current year), or null when
     the date is cleared. opts.value seeds the selected day + visible month. */
  var CAL_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var CAL_DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  function fmtDue(d) { var s = CAL_MON[d.getMonth()] + ' ' + d.getDate(); return d.getFullYear() === new Date().getFullYear() ? s : s + ', ' + d.getFullYear(); }
  function parseDue(label) { if (!label) return null; var t = Date.parse(/\d{4}/.test(label) ? label : label + ' ' + new Date().getFullYear()); return isNaN(t) ? null : new Date(t); }
  function sameDay(a, b) { return a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function datePicker(anchor, opts) {
    opts = opts || {};
    closeOverlays('.menu,.menu-scrim,.cal,.cal-scrim');
    var sel = parseDue(opts.value), today = new Date(); today.setHours(0, 0, 0, 0);
    var seed = sel || today, view = new Date(seed.getFullYear(), seed.getMonth(), 1);
    var z = (parseFloat(getComputedStyle(appRoot()).zoom) || 1);
    var sc = el('<div class="cal-scrim" style="position:fixed;inset:0;z-index:calc(var(--z-modal) + 1)"></div>');
    var cal = el('<div class="cal"></div>');
    cal.style.zoom = z; cal.style.zIndex = 'calc(var(--z-modal) + 2)';
    function pick(d) { close(); opts.onPick && opts.onPick(fmtDue(d)); }
    function close() { cal.remove(); sc.remove(); }
    function render() {
      var y = view.getFullYear(), mo = view.getMonth();
      var start = new Date(y, mo, 1).getDay(), days = new Date(y, mo + 1, 0).getDate(), cells = '';
      for (var i = 0; i < start; i++) cells += '<button class="cal__d cal__d--out" tabindex="-1"></button>';
      for (var dn = 1; dn <= days; dn++) {
        var dd = new Date(y, mo, dn);
        cells += '<button class="cal__d' + (sameDay(dd, sel) ? ' is-sel' : '') + (sameDay(dd, today) ? ' is-today' : '') + '" data-d="' + dn + '">' + dn + '</button>';
      }
      cal.innerHTML =
        '<div class="cal__head"><button class="cal__nav" data-prev>' + w.icon('chevLeft', 15) + '</button>' +
          '<span class="cal__title">' + CAL_MON[mo] + ' ' + y + '</span>' +
          '<button class="cal__nav" data-next>' + w.icon('chevRight', 15) + '</button></div>' +
        '<div class="cal__dow">' + CAL_DOW.map(function (d) { return '<span>' + d + '</span>'; }).join('') + '</div>' +
        '<div class="cal__grid">' + cells + '</div>' +
        '<div class="cal__foot"><button class="cal__quick" data-today>Today</button>' +
          (opts.allowClear !== false ? '<button class="cal__quick cal__quick--clear" data-clear>Clear</button>' : '') + '</div>';
      $('[data-prev]', cal).addEventListener('click', function () { view.setMonth(view.getMonth() - 1); render(); });
      $('[data-next]', cal).addEventListener('click', function () { view.setMonth(view.getMonth() + 1); render(); });
      $('[data-today]', cal).addEventListener('click', function () { pick(new Date()); });
      var cb = $('[data-clear]', cal); if (cb) cb.addEventListener('click', function () { close(); opts.onPick && opts.onPick(null); });
      $$('[data-d]', cal).forEach(function (b) { b.addEventListener('click', function () { pick(new Date(view.getFullYear(), view.getMonth(), +this.getAttribute('data-d'))); }); });
    }
    document.body.appendChild(sc); document.body.appendChild(cal); render();
    var rect = anchor.getBoundingClientRect();
    cal.style.left = (rect.left / z) + 'px'; cal.style.top = ((rect.bottom + 4) / z) + 'px';
    var cw = cal.offsetWidth, ch = cal.offsetHeight, vw = window.innerWidth / z, vh = window.innerHeight / z;
    if (rect.left / z + cw > vw - 8) cal.style.left = Math.max(8, rect.right / z - cw) + 'px';
    if ((rect.bottom + 4) / z + ch > vh - 8) cal.style.top = Math.max(8, (rect.top - 4) / z - ch) + 'px';
    sc.addEventListener('click', close);
    return { close: close };
  }

  /* person popover — sharp-corner detail card anchored to a clicked person.
     NEVER navigates; clicking a person opens this in place. */
  var PRES_LABEL = { online: 'Active now', away: 'Away', dnd: 'Do not disturb', offline: 'Offline' };
  function pres(id) { var k = ['online', 'online', 'away', 'dnd', 'online', 'offline']; var s = 0; for (var i = 0; i < (id || '').length; i++) s += id.charCodeAt(i); return k[s % k.length]; }
  function personEmail(m) { return (m.email || (m.name || 'user').toLowerCase().split(/\s+/).join('.') + '@acme.co'); }
  function personCard(anchor, member) {
    var m = (typeof member === 'string') ? (w.Store && w.Store.member(member)) : member;
    if (!m) return;
    closeOverlays('.menu,.menu-scrim,.pcard,.pcard-scrim');
    var p = m.pres || pres(m.id || m.name), email = personEmail(m);
    var rows = [
      ['mail', email],
      ['team', (m.role || 'Member') + (m.perm ? ' · ' + m.perm : '')],
      ['clock', PRES_LABEL[p] + (m.last && m.last !== 'now' ? ' · seen ' + m.last + ' ago' : '')]
    ];
    if (m.tz) rows.push(['globe', m.tz]);
    var card = el('<div class="pcard">' +
      '<div class="pcard__top">' + avatar(m.name, { cls: 'avatar--lg' }) +
        '<div class="pcard__id"><div class="pcard__name">' + esc(m.name) + '</div>' +
        (m.title ? '<div class="pcard__title">' + esc(m.title) + '</div>' : '') +
        '<div class="pcard__pres"><span class="pres pres--' + p + '"></span>' + PRES_LABEL[p] + '</div></div></div>' +
      '<div class="pcard__rows">' + rows.map(function (r) {
        return '<div class="pcard__row">' + w.icon(r[0], 13) + '<span>' + esc(r[1]) + '</span></div>';
      }).join('') + '</div>' +
      '<div class="pcard__foot">' +
        '<button class="btn btn--sm btn--accent grow" data-pc-msg>' + w.icon('spark', 13) + 'Message</button>' +
        '<button class="btn btn--icon btn--ghost btn--sm" data-pc-mail title="Copy email">' + w.icon('mail', 14) + '</button>' +
      '</div></div>');
    var rect = anchor.getBoundingClientRect();
    var z = (parseFloat(getComputedStyle(appRoot()).zoom) || 1);
    var sc = el('<div class="pcard-scrim" style="position:fixed;inset:0;z-index:299"></div>');
    appRoot().appendChild(sc); appRoot().appendChild(card);
    card.style.left = (rect.left / z) + 'px';
    card.style.top = ((rect.bottom + 6) / z) + 'px';
    var cw = card.offsetWidth, ch = card.offsetHeight;
    var vw = window.innerWidth / z, vh = window.innerHeight / z;
    if (rect.left / z + cw > vw - 8) card.style.left = Math.max(8, rect.right / z - cw) + 'px';
    if ((rect.bottom + 6) / z + ch > vh - 8) card.style.top = Math.max(8, (rect.top - 6) / z - ch) + 'px';
    function close() { card.remove(); sc.remove(); }
    sc.addEventListener('click', close);
    var msg = $('[data-pc-msg]', card); if (msg) msg.addEventListener('click', function () { close(); toast('Message ' + (m.name || '').split(' ')[0], { kind: 'accent' }); });
    var ml = $('[data-pc-mail]', card); if (ml) ml.addEventListener('click', function () { try { navigator.clipboard.writeText(email); } catch (e) {} close(); toast('Email copied', { kind: 'success' }); });
    return { close: close };
  }

  /* GLOBAL: clicking ANY person — avatar or name — anywhere opens their profile card.
     One delegated capture-phase listener so it works for every view without per-view wiring,
     and beats row-level navigation handlers (clicking an avatar shows the person, not the row). */
  var personClicksBound = false;
  function bindPersonClicks() {
    if (personClicksBound) return; personClicksBound = true;
    document.addEventListener('click', function (e) {
      /* don't hijack menu items, the card's own buttons, or the account/workspace chrome */
      if (e.target.closest('.menu, .pcard, .pcard-scrim, [data-acct], [data-ws]')) return;
      var node = e.target.closest('[data-person], [data-pname]');
      if (!node) return;
      var S = w.Store; if (!S) return;
      var m = node.hasAttribute('data-person') ? S.member(node.getAttribute('data-person'))
            : S.memberByName(node.getAttribute('data-pname'));
      if (!m) return;
      e.preventDefault(); e.stopPropagation();
      personCard(node, m);
    }, true);
  }
  bindPersonClicks();

  /* ============ SVG instruments ============ */

  /* half-gauge (confidence) — value 0..1 */
  function gauge(value, opts) {
    opts = opts || {};
    var size = opts.size || 132, sw = opts.stroke || 9, r = (size - sw) / 2, cx = size / 2, cy = size / 2;
    var circ = Math.PI * r; /* semicircle length */
    var v = clamp(value, 0, 1);
    var col = opts.color || (v >= .66 ? 'var(--accent)' : v >= .4 ? 'var(--warn)' : 'var(--text-3)');
    var arc = 'M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy;
    var h = Math.ceil(size / 2) + sw;
    var label = opts.label || 'CONFIDENCE';
    var disp = opts.display != null ? opts.display : v.toFixed(2);
    return '<div class="gauge" style="width:' + size + 'px">' +
      '<svg width="' + size + '" height="' + h + '" viewBox="0 0 ' + size + ' ' + h + '">' +
      '<path d="' + arc + '" fill="none" stroke="var(--fill-2)" stroke-width="' + sw + '" stroke-linecap="round"/>' +
      '<path d="' + arc + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" ' +
      'stroke-dasharray="' + circ + '" stroke-dashoffset="' + (circ * (1 - v)) + '" style="transition:stroke-dashoffset .6s var(--ease)"/>' +
      '</svg>' +
      '<div class="gauge__num" style="top:auto;bottom:2px;transform:translateX(-50%)"><div class="gauge__v">' + disp + '</div><div class="gauge__l">' + esc(label) + '</div></div>' +
      '</div>';
  }

  /* progress ring — value 0..1 */
  function ring(value, opts) {
    opts = opts || {};
    var size = opts.size || 38, sw = opts.stroke || 4, r = (size - sw) / 2, c = size / 2, circ = 2 * Math.PI * r;
    var v = clamp(value, 0, 1);
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" style="transform:rotate(-90deg)">' +
      '<circle cx="' + c + '" cy="' + c + '" r="' + r + '" fill="none" stroke="var(--fill-2)" stroke-width="' + sw + '"/>' +
      '<circle cx="' + c + '" cy="' + c + '" r="' + r + '" fill="none" stroke="var(--accent)" stroke-width="' + sw + '" stroke-linecap="round" ' +
      'stroke-dasharray="' + circ + '" stroke-dashoffset="' + (circ * (1 - v)) + '" style="transition:stroke-dashoffset .5s var(--ease)"/></svg>';
  }

  /* mini bar sparkline */
  function bars(values, opts) {
    opts = opts || {};
    var w_ = opts.w || 4, gap = opts.gap || 3, h = opts.h || 24, hi = opts.highlight;
    var max = Math.max.apply(null, values.concat([1]));
    var out = '<div style="display:flex;align-items:flex-end;gap:' + gap + 'px;height:' + h + 'px">';
    values.forEach(function (val, i) {
      var bh = Math.max(2, (val / max) * h);
      var isHi = hi != null ? i >= values.length - hi : false;
      out += '<i style="width:' + w_ + 'px;height:' + bh + 'px;border-radius:1px;background:' + (isHi ? 'var(--accent)' : 'var(--fill-2)') + '"></i>';
    });
    return out + '</div>';
  }

  /* line sparkline. opts.interactive adds a hover crosshair + dot + tooltip that tracks
     the line: moving across the chart reveals the value at each point ("section") of the graph. */
  function spark(values, opts) {
    opts = opts || {};
    var W = opts.w || 90, H = opts.h || 26, max = Math.max.apply(null, values), min = Math.min.apply(null, values);
    var rng = (max - min) || 1;
    var coords = values.map(function (v, i) {
      var x = values.length > 1 ? (i / (values.length - 1) * W) : W / 2;
      var y = H - ((v - min) / rng) * (H - 3) - 1.5;
      return { x: x, y: y };
    });
    var pts = coords.map(function (c) { return c.x.toFixed(1) + ',' + c.y.toFixed(1); }).join(' ');
    var color = opts.color || 'var(--accent)';
    var svg = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" fill="none">' +
      '<polyline points="' + pts + '" stroke="' + color + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (!opts.interactive) return svg;
    /* per-point payload (fractions of the box) read by the shared hover handler */
    var fmt = opts.format || function (v) { return String(v); };
    var pdata = values.map(function (v, i) {
      return { x: +(coords[i].x / W).toFixed(4), y: +(coords[i].y / H).toFixed(4),
        v: fmt(v, i), l: (opts.labels && opts.labels[i]) || ((i + 1) + ' / ' + values.length) };
    });
    bindSpark();
    return '<div class="spark" data-spark=\'' + esc(JSON.stringify(pdata)) + '\'>' + svg +
      '<span class="spark__cross"></span>' +
      '<span class="spark__dot" style="background:' + color + '"></span>' +
      '<span class="spark__tip"></span></div>';
  }

  /* one delegated handler drives every interactive spark on the page */
  var sparkBound = false;
  function bindSpark() {
    if (sparkBound) return; sparkBound = true;
    document.addEventListener('mousemove', function (e) {
      var sp = e.target.closest && e.target.closest('.spark[data-spark]');
      if (sp) sparkMove(sp, e.clientX);
    });
    document.addEventListener('mouseout', function (e) {
      var sp = e.target.closest && e.target.closest('.spark[data-spark]');
      if (sp && !sp.contains(e.relatedTarget)) sp.classList.remove('spark--on');
    });
  }
  function sparkMove(sp, clientX) {
    var data = sp.__spark || (sp.__spark = JSON.parse(sp.getAttribute('data-spark')));
    if (!data || !data.length) return;
    var rect = sp.getBoundingClientRect();
    var frac = clamp((clientX - rect.left) / rect.width, 0, 1);
    var idx = 0, best = Infinity;
    for (var i = 0; i < data.length; i++) { var d = Math.abs(data[i].x - frac); if (d < best) { best = d; idx = i; } }
    var p = data[idx], left = (p.x * 100) + '%';
    sp.classList.add('spark--on');
    var cross = sp.querySelector('.spark__cross'), dot = sp.querySelector('.spark__dot'), tip = sp.querySelector('.spark__tip');
    cross.style.left = left;
    dot.style.left = left; dot.style.top = (p.y * 100) + '%';
    tip.style.left = left; tip.style.top = (p.y * 100) + '%';
    tip.innerHTML = '<b>' + esc(p.v) + '</b><span>' + esc(p.l) + '</span>';
  }

  /* deterministic step ladder html */
  function ladder(done, total, current) {
    var out = '<span class="ladder ' + ' ">';
    for (var i = 0; i < total; i++) {
      var cls = i < done ? 'ladder__seg--done' : (i === done && current ? 'ladder__seg--current' : '');
      out += '<span class="ladder__seg ' + cls + '"></span>';
    }
    return out + '</span>';
  }

  /* avatar */
  var AV_COLORS = ['#d0673f', '#3f7fd0', '#2f9e63', '#9a5cb8', '#c1435a', '#cf8f2b', '#0e9488', '#7c5cff'];
  function avColor(name) { var s = 0; for (var i = 0; i < (name || '').length; i++) s += name.charCodeAt(i); return AV_COLORS[s % AV_COLORS.length]; }
  function initials(name) { var p = (name || '?').trim().split(/\s+/); return ((p[0] || '')[0] || '' + (p[1] ? p[1][0] : '')).toUpperCase() + (p[1] ? p[1][0].toUpperCase() : ''); }
  /* cartoon circle avatar (illustrated, friendly) with colored-initials fallback */
  function avatar(name, opts) {
    opts = opts || {};
    var col = avColor(name);
    var seed = encodeURIComponent(name || '?');
    var url = 'https://api.dicebear.com/9.x/micah/svg?seed=' + seed + '&backgroundColor=' + col.replace('#', '') + '&radius=50';
    return '<span class="avatar ' + (opts.cls || '') + '" style="background:' + col + '" title="' + esc(name) + '" data-pname="' + esc(name) + '">' +
      '<img class="avatar__img" src="' + url + '" alt="" loading="lazy" onerror="this.remove()">' +
      '<span class="avatar__ini">' + esc(initials(name)) + '</span></span>';
  }

  /* real colored brand / tool / site logo via favicon service, with letter fallback */
  var DOMAINS = { slack: 'slack.com', jira: 'atlassian.com', github: 'github.com', linear: 'linear.app', figma: 'figma.com', pagerduty: 'pagerduty.com', snowflake: 'snowflake.com', stripe: 'stripe.com', sentry: 'sentry.io', zendesk: 'zendesk.com', notion: 'notion.so', datadog: 'datadoghq.com', mixpanel: 'mixpanel.com', 'google calendar': 'calendar.google.com', gcal: 'calendar.google.com', airbyte: 'airbyte.com' };
  function domainFor(k) { var key = (k || '').toLowerCase().trim(); if (DOMAINS[key]) return DOMAINS[key]; if (key.indexOf('.') > -1) return key.replace(/^https?:\/\//, '').split('/')[0]; return key.replace(/\s+/g, '') + '.com'; }
  function brandLogo(name, size) {
    var s = size || 18, d = domainFor(name);
    return '<span class="brandlogo" style="width:' + s + 'px;height:' + s + 'px" title="' + esc(name) + '">' +
      '<img src="https://www.google.com/s2/favicons?domain=' + d + '&sz=64" width="' + s + '" height="' + s + '" alt="" loading="lazy" onerror="this.remove()">' +
      '<span class="brandlogo__f">' + esc((name || '?').trim()[0].toUpperCase()) + '</span></span>';
  }

  /* colored file-type badge */
  var FILECOL = { pdf: '#e0443d', csv: '#1f9d57', xls: '#1f9d57', xlsx: '#1f9d57', doc: '#2f6bff', docx: '#2f6bff', ppt: '#d0673f', key: '#d0673f', png: '#9a5cb8', jpg: '#9a5cb8', jpeg: '#9a5cb8', fig: '#cf3f93', zip: '#c77d12', json: '#0e9488', txt: '#6c665e', md: '#6c665e' };
  function fileBadge(ext, size) {
    var s = size || 30, e = (ext || '?').toLowerCase(), c = FILECOL[e] || '#6c665e';
    return '<span class="filebadge" style="width:' + s + 'px;height:' + s + 'px;background:' + c + '"><span>' + esc(e.toUpperCase().slice(0, 4)) + '</span></span>';
  }

  /* consistent custom dropdown (styled like the + menu, NOT a native select).
     Each option may carry avatar / brand / dot / icon — the leading visual shows
     both in the open menu and on the trigger for the current selection.
     A search box appears for longer lists (or when opts.search is forced). */
  var DD = {}, ddSeq = 0, ddBound = false;
  function ddLead(opts, op) {
    var v = itemVisual(op);
    if (v) return '<span class="dd__lead">' + v + '</span>';
    if (opts.icon) return '<span class="dd__lead"><span class="dd__i">' + w.icon(opts.icon, 14) + '</span></span>';
    return '<span class="dd__lead"></span>';
  }
  function dd(opts) {
    var id = 'dd' + (++ddSeq); DD[id] = opts;
    var cur = opts.options.filter(function (o) { return o.value === opts.value; })[0];
    if (!ddBound) { ddBound = true; document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-dd]'); if (!b) return; var o = DD[b.getAttribute('data-dd')]; if (!o) return;
      var useSearch = o.search != null ? o.search : o.options.length >= 6;
      menu(b, o.options.map(function (op) {
        return { label: op.label, sub: op.sub, avatar: op.avatar, brand: op.brand, dot: op.dot, icon: op.icon, selected: op.value === o.value,
          onClick: function () { o.value = op.value; var v = b.querySelector('.dd__v'); if (v) v.textContent = op.label; var ld = b.querySelector('.dd__lead'); if (ld) ld.outerHTML = ddLead(o, op); b.classList.toggle('dd--set', op.value !== '' && op.value != null); o.onChange && o.onChange(op.value); } };
      }), { search: useSearch, placeholder: o.searchPlaceholder || ('Search ' + String(o.placeholder || 'options').toLowerCase() + '…') });
    }); }
    var isSet = opts.value !== '' && opts.value != null;
    return '<button class="dd ' + (opts.sm ? 'dd--sm ' : '') + (isSet ? 'dd--set' : '') + (opts.cls ? ' ' + opts.cls : '') + '" data-dd="' + id + '"' + (opts.width ? ' style="min-width:' + opts.width + 'px"' : '') + '>' +
      ddLead(opts, cur) +
      '<span class="dd__v">' + esc(cur ? cur.label : (opts.placeholder || 'Select')) + '</span>' + w.icon('chevDown', 13) + '</button>';
  }

  /* full-screen file viewer — any file type opens neatly here */
  function filePreview(name, ext) {
    var TABLE = ['csv', 'xls', 'xlsx'], IMG = ['png', 'jpg', 'jpeg', 'fig'], CODE = ['json', 'md', 'txt'];
    if (TABLE.indexOf(ext) > -1) {
      var cols = ['id', 'source', 'metric', 'value', 'ts'];
      var rows = []; for (var r = 0; r < 14; r++) rows.push(['SIG-' + (4120 + r), ['Stripe', 'Sentry', 'Datadog'][r % 3], ['p99_ms', 'fail_rate', 'retries'][r % 3], (120 + r * 13), '14:0' + (r % 9)]);
      return '<div class="fv-page" style="width:min(880px,100%);padding:0">' +
        '<table class="tbl"><thead><tr>' + cols.map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function (row) { return '<tr>' + row.map(function (c, i) { return '<td' + (i ? ' class="mono"' : ' class="mono faint"') + ' style="font-size:var(--t-xs)">' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    }
    if (IMG.indexOf(ext) > -1) {
      return '<div class="fv-img"><div class="fv-img__inner">' + w.icon('eye', 30) + '<div class="mono faint" style="margin-top:8px;font-size:var(--t-xs)">' + esc(name) + '</div></div></div>';
    }
    if (CODE.indexOf(ext) > -1) {
      return '<div class="fv-page" style="font-family:var(--mono);font-size:var(--t-xs);line-height:1.7;color:var(--text-2);white-space:pre-wrap">{\n  "initiative": "promo-code-failures",\n  "confidence": 0.74,\n  "hypotheses": 3,\n  "sources": ["stripe", "sentry", "zendesk", "notion"]\n}</div>';
    }
    /* pdf / doc / default → a paginated document */
    var paras = ['This document was read by Atmos (PP-OCRv5) and judged as fresh evidence against the open hypotheses for this initiative.', 'The extracted passages are linked to the knowledge graph, so every claim in a report can trace back to the exact line here.', 'Coupon validation p99 reached 812ms during the 14:02 burst; 38% of mobile sessions exceeded the checkout budget. The cold-start penalty disappears once the rule set is edge-cached.'];
    return [0, 1].map(function (pg) {
      return '<div class="fv-page"><div class="eyebrow" style="margin-bottom:18px">' + esc(name) + ' · PAGE ' + (pg + 1) + '</div>' +
        '<h2 style="font-size:20px;margin-bottom:14px">' + (pg === 0 ? esc(name.replace(/\.[a-z]+$/i, '')) : 'Detail') + '</h2>' +
        paras.map(function (p) { return '<p style="font-size:var(--t-body);line-height:1.8;color:var(--text);margin-bottom:14px">' + esc(p) + '</p>'; }).join('') +
        (pg === 0 ? '<div class="hairline" style="margin:20px 0"></div><div class="mono faint" style="font-size:var(--t-xs)">§ continues on page 2</div>' : '') + '</div>';
    }).join('');
  }
  function fileViewer(file) {
    closeOverlays('.fileviewer');
    file = file || {}; var name = file.name || 'file', ext = (file.ext || file.kind || name.split('.').pop() || 'file').toLowerCase();
    var fv = el('<div class="fileviewer">' +
      '<div class="fileviewer__bar">' + fileBadge(ext, 26) +
      '<div class="fileviewer__meta"><div class="fileviewer__name">' + esc(name) + '</div><div class="fileviewer__sub">' + esc(ext.toUpperCase()) + (file.size ? ' · ' + esc(file.size) : '') + (file.by ? ' · ' + esc(file.by) : '') + '</div></div>' +
      '<span class="grow"></span><button class="btn btn--sm" data-dl>' + w.icon('upload', 13) + 'Download</button><button class="btn btn--sm">' + w.icon('share', 13) + 'Share</button>' +
      '<button class="btn btn--icon btn--ghost btn--sm" data-close>' + w.icon('x', 16) + '</button></div>' +
      '<div class="fileviewer__stage">' + filePreview(name, ext) + '</div></div>');
    appRoot().appendChild(fv);
    function close() { fv.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    $$('[data-close]', fv).forEach(function (b) { b.addEventListener('click', close); });
    $('[data-dl]', fv) && $('[data-dl]', fv).addEventListener('click', function () { toast('Downloading ' + name); });
    return { close: close };
  }

  /* contextual secondary-sidebar shell */
  function subnavShell(o) {
    o = o || {};
    return '<div class="subnav__head"><div class="subnav__title">' +
      (o.sub ? '<span class="subnav__sub">' + esc(o.sub) + '</span>' : '') +
      '<span class="subnav__t">' + esc(o.title || '') + '</span></div>' + (o.actions || '') + '</div>' +
      '<div class="subnav__body">' + (o.body || '') + '</div>' +
      (o.foot ? '<div class="subnav__foot">' + o.foot + '</div>' : '');
  }
  function subItem(o) {
    return '<div class="subitem ' + (o.active ? 'subitem--active' : '') + '"' + (o.attr || '') + '>' +
      (o.avatar ? '<span class="subitem__icon">' + avatar(o.avatar, { cls: 'avatar--sm' }) + '</span>' :
        o.icon ? '<span class="subitem__icon">' + w.icon(o.icon, 16) + '</span>' : '') +
      '<span class="subitem__main"><span class="subitem__t">' + esc(o.label) + '</span>' + (o.meta ? '<span class="subitem__meta">' + esc(o.meta) + '</span>' : '') + '</span>' +
      (o.badge != null ? '<span class="subitem__badge ' + (o.badgeAccent ? 'subitem__badge--accent' : '') + '">' + o.badge + '</span>' : '') + '</div>';
  }

  w.UI = { el: el, $: $, $$: $$, esc: esc, clamp: clamp, toast: toast, modal: modal, drawer: drawer, menu: menu, datePicker: datePicker, personCard: personCard, gauge: gauge, ring: ring, bars: bars, spark: spark, ladder: ladder, avatar: avatar, avColor: avColor, initials: initials, brandLogo: brandLogo, fileBadge: fileBadge, fileViewer: fileViewer, dd: dd, subnavShell: subnavShell, subItem: subItem };
})(window);
