/* LIVE CHAT — Slack, but premium. Channels + DMs · reactions · typing · live feed. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var LCT = { channel: 'checkout', railOpen: true };
  var liveTimer = null;
  /* reactions keyed by message index in the checkout thread */
  var REACTS = { 0: [['🎯', 2, false], ['🔥', 1, false]], 3: [['👍', 3, true]], 4: [['👀', 2, false]] };

  /* channel profile photo — landscape image cover-cropped into a square thumb, # fallback */
  function chPhoto(ch, size) {
    var s = size || 30;
    if (!ch.photo) return '<span class="lc-row__hash" style="width:' + s + 'px;height:' + s + 'px">#</span>';
    return '<span class="lc-chphoto" style="width:' + s + 'px;height:' + s + 'px" title="' + esc(ch.name) + '">' +
      '<img src="' + esc(ch.photo) + '" alt="" loading="lazy" onerror="this.parentNode.innerHTML=\'#\'">' +
      '</span>';
  }

  function render(root, arg) {
    if (arg) LCT.channel = arg;
    if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
    var ch = S.state.channels.concat(S.state.dms).find(function (c) { return c.id === LCT.channel; }) || S.state.channels[1];
    var msgs = (S.state.chatMsgs[ch.id] || S.state.chatMsgs.checkout).slice();
    var unreadFrom = Math.max(0, msgs.length - 2);
    var online = S.state.members.length - 1;
    var facepile = ch.kind === 'channel'
      ? '<span class="lc__faces avatar-stack" title="' + online + ' online">' + S.state.members.slice(0, 5).map(function (m) { return U.avatar(m.name, { cls: 'avatar--sm' }); }).join('') + '</span>'
      : '';
    root.innerHTML =
      '<div class="lc">' +
        '<div class="lc__main">' +
          '<div class="lc__head">' + (ch.kind === 'dm' ? U.avatar(ch.name, { cls: 'avatar--sm' }) : chPhoto(ch, 30)) +
            '<button class="lc__title" data-togglerail title="Toggle details">' + esc(ch.name) + w.icon('chevDown', 13) + '</button>' +
            (ch.kind === 'channel' ? '<span class="status none" style="font-size:var(--t-xs)"><span class="pres pres--online"></span>' + online + ' online</span>' : '<span class="status none" style="font-size:var(--t-xs)"><span class="pres pres--' + ch.presence + '"></span>' + ch.presence + '</span>') +
            '<span class="grow"></span>' + facepile + '<button class="btn btn--icon btn--ghost btn--sm" data-pin>' + w.icon('star', 15) + '</button><button class="btn btn--icon btn--ghost btn--sm" data-search title="Search this conversation">' + w.icon('search', 15) + '</button></div>' +
          '<div class="lc__scroll" id="lcscroll">' +
            '<div class="lc__intro">' + (ch.kind === 'dm' ? U.avatar(ch.name, { cls: 'avatar--lg' }) : chPhoto(ch, 38)) +
              '<h3 class="lc__intro-t">' + (ch.kind === 'dm' ? '' : '# ') + esc(ch.name) + '</h3>' +
              '<p class="lc__intro-p">' + esc(ch.topic || 'The start of your conversation. Captured signals and chatter live here.') + '</p>' +
              (ch.kind === 'channel' ? '<div class="lc__intro-meta"><span class="lc__faces avatar-stack">' + S.state.members.slice(0, 4).map(function (m) { return U.avatar(m.name, { cls: 'avatar--xs' }); }).join('') + '</span><span class="faint" style="font-size:var(--t-xs)">' + (ch.members || 6) + ' members · created Jun 2</span></div>' : '') +
            '</div>' +
            msgs.map(function (m, i) {
              var prev = msgs[i - 1];
              var grouped = i !== unreadFrom && prev && prev.who === m.who;
              return (i === unreadFrom ? '<div class="lc__divider"><span>New</span></div>' : '') + msgRow(m, i, grouped);
            }).join('') +
          '</div>' +
          '<div class="lc__typing" id="lctyping" style="display:none"></div>' +
          '<div class="lc__composer"><div class="composer__box" style="border-radius:var(--r)"><textarea id="lcinput" rows="1" placeholder="Message #' + esc(ch.name) + '"></textarea>' +
            '<div class="composer__bar"><button class="btn btn--icon btn--ghost btn--sm" title="Attach">' + w.icon('plus', 14) + '</button><button class="btn btn--icon btn--ghost btn--sm" title="Mention">' + w.icon('team', 14) + '</button><button class="btn btn--sm btn--ghost" data-capture>' + w.icon('spark', 13) + 'Capture as signal</button><span class="grow"></span><span class="faint mono" style="font-size:9px">⏎ send</span><button class="btn btn--icon btn--accent btn--sm" id="lcsend">' + w.icon('arrowUp', 15) + '</button></div></div></div>' +
        '</div>' +
        (LCT.railOpen ? railPanel(ch) : '') +
      '</div>';
    var sc = U.$('#lcscroll', root); if (sc) sc.scrollTop = sc.scrollHeight;
    wire(root, ch);
    scheduleLive(root, ch);
  }

  function msgRow(m, i, grouped) {
    var who = S.member(m.who) || { name: m.who };
    var col = U.avColor(who.name);
    var reacts = (m.reactions || REACTS[i] || []);
    return '<div class="lc__msg' + (grouped ? ' lc__msg--grouped' : '') + '" data-i="' + i + '">' +
      '<div class="lc__gutter">' + (grouped ? '<span class="lc__gtime">' + esc(m.when) + '</span>' : U.avatar(who.name, { cls: 'avatar--md' })) + '</div>' +
      '<div class="grow">' + (grouped ? '' : '<div class="lc__mwho"><span class="lc__mname" style="color:' + col + '">' + esc(who.name) + '</span><span class="lc__mtime">' + esc(m.when) + '</span></div>') +
      '<div class="lc__mtext">' + esc(m.t) + '</div>' +
      (reacts.length ? '<div class="reacts">' + reacts.map(function (r) { return '<button class="react ' + (r[2] ? 'react--me' : '') + '" data-react>' + r[0] + ' <b>' + r[1] + '</b></button>'; }).join('') + '<button class="react react--add" data-react>' + w.icon('plus', 11) + '</button></div>' : '') +
      '</div>' +
      '<div class="lc__actions"><button class="btn btn--icon btn--ghost btn--sm" data-emoji title="React">🙂</button><button class="btn btn--icon btn--ghost btn--sm" data-reply title="Reply">' + w.icon('share', 14) + '</button><button class="btn btn--icon btn--ghost btn--sm" data-msgmenu title="More">' + w.icon('dots', 14) + '</button></div>' +
      '</div>';
  }

  /* ---- right details panel (Slack-style, collapsible sections) ---- */
  var SHARED = {
    checkout: [['pdf', 'Incident runbook.pdf', 'Nadia · 2d'], ['pdf', 'Root-cause writeup.pdf', 'Alberto · 4h'], ['docx', 'Postmortem draft.docx', 'Sofia · 1d'], ['png', 'p99-trace.png', 'Datadog · 6h'], ['png', 'validator-dashboard.png', 'Nadia · 1d'], ['csv', 'load-test-results.csv', 'Sofia · 5h'], ['xlsx', 'error-rates.xlsx', 'James · 2d']],
    design: [['fig', 'checkout-mockups.fig', 'Priya · 1d'], ['fig', 'components-v2.fig', 'Priya · 3d'], ['png', 'flow-v3.png', 'Priya · 3h'], ['pdf', 'design-spec.pdf', 'Priya · 2d']]
  };
  function sharedFor(ch) { return SHARED[ch.id] || (ch.kind === 'dm' ? [['fig', 'checkout-mockups.fig', 'Priya · 1d'], ['pdf', '1-1 notes.pdf', 'You · 3d'], ['png', 'screenshot.png', 'You · 1d']] : SHARED.checkout.slice(0, 4)); }
  var CAT_ORDER = ['Documents', 'Images', 'Spreadsheets', 'Design', 'Data', 'Other'];
  function catOf(ext) {
    ext = (ext || '').toLowerCase();
    if (/^(pdf|docx?|txt|md|rtf|pages|key|pptx?)$/.test(ext)) return 'Documents';
    if (/^(png|jpe?g|gif|svg|webp|heic)$/.test(ext)) return 'Images';
    if (/^(csv|xlsx?|tsv|numbers)$/.test(ext)) return 'Spreadsheets';
    if (/^(fig|sketch|ai|xd|psd)$/.test(ext)) return 'Design';
    if (/^(json|zip|log|sql|yaml|yml)$/.test(ext)) return 'Data';
    return 'Other';
  }
  function fileRow(f) { return '<div class="lc-file" data-sfile="' + esc(f[1]) + '">' + U.fileBadge(f[0], 20) + '<div class="lc-file__main"><div class="lc-file__name">' + esc(f[1]) + '</div><div class="lc-file__meta">' + esc(f[2]) + '</div></div>' + w.icon('arrowR', 12) + '</div>'; }
  function sharedSection(ch) {
    var groups = {};
    sharedFor(ch).forEach(function (f) { var c = catOf(f[0]); (groups[c] = groups[c] || []).push(f); });
    return CAT_ORDER.filter(function (c) { return groups[c]; }).map(function (c) {
      return '<div class="lc-fcat"><span class="lc-fcat__t">' + c + '</span><span class="lc-fcat__n">' + groups[c].length + '</span></div>' + groups[c].map(fileRow).join('');
    }).join('');
  }
  function acc(title, count, body, open) {
    return '<details class="rail-sec lc-acc"' + (open ? ' open' : '') + '><summary class="rail-sec__h lc-acc__h"><span class="eyebrow">' + title + '</span><span class="row gap2">' + (count != null ? '<span class="chip chip--mono">' + count + '</span>' : '') + '<span class="lc-acc__chev">' + w.icon('chevDown', 13) + '</span></span></summary><div class="lc-acc__body">' + body + '</div></details>';
  }
  function railPanel(ch) {
    var pres = ['online', 'online', 'away', 'dnd', 'online', 'offline'];
    var addNote = '<div class="lc-rule">' + w.icon('users', 12) + '<span>Who can add — <b class="strong">channels:</b> admins only · <b class="strong">group chats:</b> anyone.</span></div>';
    var addBtn = '<button class="lc-add" data-addmember><span class="lc-add__ic">' + w.icon('plus', 14) + '</span>Add ' + (ch.kind === 'dm' ? 'people to a group' : 'member') + '</button>';
    var pinned = '<div class="lc-file" data-pinfile="Incident runbook.pdf">' + U.fileBadge('pdf', 20) + '<div class="lc-file__main"><div class="lc-file__name">Incident runbook</div><div class="lc-file__meta">pinned by Alberto</div></div>' + w.icon('arrowR', 12) + '</div>' +
      '<div class="lc-pin" data-pinmsg><span class="lc-pin__q">“</span><div style="min-width:0"><div class="lc-pin__t">p99 down to 240ms after edge cache in staging</div><div class="lc-file__meta">Nadia · 09:12</div></div></div>';
    var head, intro, peopleSec;
    if (ch.kind === 'channel') {
      head = '<div class="lc-rail__head"><div class="lc-rail__title">' + chPhoto(ch, 26) + '<div style="min-width:0"><div class="strong" style="font-size:var(--t-sm)">' + esc(ch.name) + '</div><div class="faint" style="font-size:9px">' + (ch.members || 6) + ' members</div></div></div><button class="btn btn--icon btn--ghost btn--sm" data-closerail title="Close">' + w.icon('x', 15) + '</button></div>';
      var banner = ch.photo ? '<div class="lc-rail__banner"><img src="' + esc(ch.photo) + '" alt="" loading="lazy" onerror="this.parentNode.remove()"></div>' : '';
      intro = banner + acc('ABOUT', null, '<p class="lc-about">' + esc(ch.topic || '') + '</p><div class="lc-about__row"><span class="faint">Created</span><span>Jun 2 · Alberto</span></div><div class="lc-about__row"><span class="faint">Linked</span><a href="#/initiatives/i1" style="color:var(--accent)">Promo-code failures</a></div>', true);
      peopleSec = acc('MEMBERS', ch.members || 6, addNote + addBtn + '<div class="lc-mem-list">' + S.state.members.map(function (m, idx) { return '<div class="lc-mem person-row" data-person="' + m.id + '" data-pres="' + pres[idx % pres.length] + '" style="cursor:pointer">' + U.avatar(m.name, { cls: 'avatar--sm' }) + '<div class="lc-mem__main"><div class="lc-mem__name">' + esc(m.name) + (idx === 0 ? ' <span class="lc-mem__admin">admin</span>' : '') + '</div><div class="lc-file__meta">' + esc(m.role) + '</div></div><span class="pres pres--' + pres[idx % pres.length] + '"></span></div>'; }).join('') + '</div>', true);
    } else {
      var mem = S.member(ch.who) || { name: ch.name, role: '' };
      head = '<div class="lc-rail__head"><div class="strong" style="font-size:var(--t-sm)">Profile</div><button class="btn btn--icon btn--ghost btn--sm" data-closerail title="Close">' + w.icon('x', 15) + '</button></div>';
      intro = '<div class="rail-sec lc-prof">' + U.avatar(mem.name, { cls: 'avatar--lg' }) + '<div class="lc-prof__name">' + esc(mem.name) + '</div><div class="status center" style="font-size:var(--t-xs);margin-top:3px"><span class="pres pres--' + ch.presence + '"></span>' + ch.presence + '</div>' +
        '<div class="lc-prof__meta"><div class="lc-about__row"><span class="faint">Role</span><span>' + esc(mem.role) + '</span></div><div class="lc-about__row"><span class="faint">Local time</span><span>9:41 AM</span></div></div>' +
        '<button class="btn btn--sm btn--pill" style="margin-top:12px;width:100%;justify-content:center">View full profile</button></div>';
      peopleSec = acc('ADD PEOPLE', null, addNote + addBtn, false);
    }
    return '<aside class="split__rail lc-rail">' + head + intro + peopleSec +
      acc('PINNED', 2, pinned, false) +
      acc('SHARED FILES', sharedFor(ch).length, sharedSection(ch), false) + '</aside>';
  }

  function scheduleLive(root, ch) {
    liveTimer = setTimeout(function () {
      var sc = U.$('#lcscroll', root); var typing = U.$('#lctyping', root); if (!sc || !document.body.contains(sc)) return;
      var who = S.member('jm');
      typing.style.display = 'flex'; typing.innerHTML = U.avatar(who.name, { cls: 'avatar--sm' }) + '<span class="faint" style="font-size:var(--t-xs)">' + esc(who.name.split(' ')[0]) + ' is typing</span><span class="thinking"><i></i><i></i><i></i></span>';
      setTimeout(function () {
        if (!document.body.contains(sc)) return;
        typing.style.display = 'none'; typing.innerHTML = '';
        sc.insertAdjacentHTML('beforeend', msgRow({ who: 'jm', t: 'Confirmed — the webhook retries line up with the coupon p99 spikes. Linking it to the initiative.', when: 'now' }, 99));
        sc.scrollTop = sc.scrollHeight; bindMsgs(root);
        U.toast('New message in #' + ch.name, { kind: 'accent', ms: 1600 });
      }, 1900);
    }, 3600);
  }

  function bindMsgs(root) {
    U.$$('[data-react]', root).forEach(function (b) { if (b.__b) return; b.__b = 1; b.addEventListener('click', function () {
      if (this.classList.contains('react--add')) { U.toast('Pick a reaction'); return; }
      var bold = this.querySelector('b'); if (!bold) { U.toast('👍'); return; }
      var n = parseInt(bold.textContent) || 0; var me = this.classList.toggle('react--me'); bold.textContent = me ? n + 1 : n - 1;
    }); });
    U.$$('[data-emoji]', root).forEach(function (b) { if (b.__b) return; b.__b = 1; b.addEventListener('click', function () { U.toast('Reacted 👍'); }); });
    U.$$('[data-reply]', root).forEach(function (b) { if (b.__b) return; b.__b = 1; b.addEventListener('click', function () { var ta = U.$('#lcinput', root); var who = this.closest('.lc__msg').querySelector('.lc__mname'); if (ta) { ta.focus(); ta.value = (who ? '@' + who.textContent.split(' ')[0] + ' ' : '') + ta.value; } U.toast('Replying in thread'); }); });
    U.$$('[data-msgmenu]', root).forEach(function (b) { if (b.__b) return; b.__b = 1; b.addEventListener('click', function () {
      var msg = this.closest('.lc__msg'), txtEl = msg && msg.querySelector('.lc__mtext'), txt = txtEl ? txtEl.textContent : '';
      U.menu(this, [
        { label: 'Copy text', icon: 'copy', onClick: function () { try { navigator.clipboard.writeText(txt); } catch (e) {} U.toast('Copied message'); } },
        { label: 'Pin message', icon: 'star', onClick: function () { U.toast('Pinned message'); } },
        { sep: true },
        { label: 'Delete message', icon: 'trash', danger: true, onClick: function () { if (msg) msg.remove(); U.toast('Message deleted', { kind: 'danger' }); } }
      ]);
    }); });
  }

  function wire(root, ch) {
    var ta = U.$('#lcinput', root), sc = U.$('#lcscroll', root);
    function send() { var v = (ta.value || '').trim(); if (!v) return; ta.value = ''; ta.style.height = ''; sc.insertAdjacentHTML('beforeend', msgRow({ who: 'al', t: v, when: 'now' }, 98)); sc.scrollTop = sc.scrollHeight; bindMsgs(root); }
    ta && ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    /* auto-grow + focus the textarea when clicking anywhere in the box */
    ta && ta.addEventListener('input', function () { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 200) + 'px'; });
    var box = ta && ta.closest('.composer__box');
    box && box.addEventListener('mousedown', function (e) { if (e.target !== ta && !e.target.closest('button')) { e.preventDefault(); ta.focus(); } });
    U.$('#lcsend', root) && U.$('#lcsend', root).addEventListener('click', send);
    U.$('[data-pin]', root) && U.$('[data-pin]', root).addEventListener('click', function () { U.toast('Pinned channel'); });
    wireSearch(root);
    U.$('[data-capture]', root) && U.$('[data-capture]', root).addEventListener('click', function () { U.toast('Thread captured as a signal → routed to the initiative', { kind: 'accent' }); });
    U.$('[data-togglerail]', root) && U.$('[data-togglerail]', root).addEventListener('click', function () { LCT.railOpen = !LCT.railOpen; render(U.$('#view') || root, ch.id); });
    U.$('[data-closerail]', root) && U.$('[data-closerail]', root).addEventListener('click', function () { LCT.railOpen = false; render(U.$('#view') || root, ch.id); });
    U.$$('[data-pinfile],[data-sfile]', root).forEach(function (p) { p.addEventListener('click', function () { var n = this.getAttribute('data-pinfile') || this.getAttribute('data-sfile'); U.fileViewer({ name: n, ext: n.split('.').pop() }); }); });
    U.$('[data-pinmsg]', root) && U.$('[data-pinmsg]', root).addEventListener('click', function () { U.toast('Jump to pinned message'); });
    U.$$('[data-addmember]', root).forEach(function (b) { b.addEventListener('click', function () {
      U.menu(this, S.state.members.slice(1).map(function (m) { return { label: m.name, avatar: m.name, sub: m.role, onClick: function () { U.toast('Invited ' + m.name.split(' ')[0] + (ch.kind === 'channel' ? ' to #' + ch.name : ' to the group'), { kind: 'accent' }); } }; }), { search: true, placeholder: 'Add a member…' });
    }); });
    bindMsgs(root);
  }

  /* ---- in-thread search: reveal a bar that filters + highlights the open conversation ---- */
  function highlight(text, q) {
    var out = '', low = text.toLowerCase(), ql = q.toLowerCase(), pos = 0, idx;
    while ((idx = low.indexOf(ql, pos)) > -1) {
      out += esc(text.slice(pos, idx)) + '<mark class="lc__hit">' + esc(text.slice(idx, idx + q.length)) + '</mark>';
      pos = idx + q.length;
    }
    return out + esc(text.slice(pos));
  }
  function filterThread(root, q) {
    var has = !!q.trim(), matches = 0;
    var intro = U.$('.lc__intro', root); if (intro) intro.style.display = has ? 'none' : '';
    U.$$('.lc__divider', root).forEach(function (d) { d.style.display = has ? 'none' : ''; });
    U.$$('.lc__msg', root).forEach(function (row) {
      var t = row.querySelector('.lc__mtext'); if (!t) return;
      if (t.__orig == null) t.__orig = t.textContent;
      if (!has) { t.textContent = t.__orig; row.style.display = ''; return; }
      if (t.__orig.toLowerCase().indexOf(q.toLowerCase()) > -1) { matches++; row.style.display = ''; t.innerHTML = highlight(t.__orig, q); }
      else { t.textContent = t.__orig; row.style.display = 'none'; }
    });
    return matches;
  }
  function wireSearch(root) {
    var btn = U.$('[data-search]', root); if (!btn) return;
    btn.addEventListener('click', function () {
      var head = U.$('.lc__head', root);
      var existing = U.$('.lc__search', root);
      if (existing) { existing.querySelector('.lc__search-in').focus(); return; }
      btn.classList.add('btn--on');
      var bar = U.el('<div class="lc__search"><span class="lc__search-ic">' + w.icon('search', 14) + '</span>' +
        '<input class="lc__search-in" placeholder="Search this conversation…">' +
        '<span class="lc__search-count faint mono"></span>' +
        '<button class="btn btn--icon btn--ghost btn--sm lc__search-x" title="Close search">' + w.icon('x', 14) + '</button></div>');
      head.insertAdjacentElement('afterend', bar);
      var input = bar.querySelector('.lc__search-in'), count = bar.querySelector('.lc__search-count');
      function close() { filterThread(root, ''); bar.remove(); btn.classList.remove('btn--on'); }
      function apply() { var q = input.value.trim(); var n = filterThread(root, q); count.textContent = q ? (n + (n === 1 ? ' result' : ' results')) : ''; }
      input.addEventListener('input', apply);
      input.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
      bar.querySelector('.lc__search-x').addEventListener('click', close);
      setTimeout(function () { input.focus(); }, 20);
    });
  }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.livechat = function (el, arg) {
    var cur = arg || LCT.channel;
    function row(c) {
      var unread = !!c.unread;
      var av = c.kind === 'dm'
        ? '<span class="lc-row__av">' + U.avatar(c.name, { cls: 'avatar--sm' }) + '<span class="lc-row__pres pres pres--' + c.presence + '"></span></span>'
        : (c.photo
          ? '<span class="lc-row__av lc-chphoto"><img src="' + esc(c.photo) + '" alt="" loading="lazy" onerror="this.parentNode.innerHTML=\'#\';this.parentNode.className=\'lc-row__av lc-row__hash\'"></span>'
          : '<span class="lc-row__av lc-row__hash">#</span>');
      var who = c.lastWho ? (S.member(c.lastWho) || {}).name : (c.kind === 'dm' ? c.name : '');
      var pre = (c.kind === 'channel' && who) ? esc(who.split(' ')[0]) + ': ' : '';
      return '<a class="lc-row ' + (c.id === cur ? 'lc-row--active' : '') + (unread ? ' lc-row--unread' : '') + '" href="#/livechat/' + c.id + '">' + av +
        '<span class="lc-row__main"><span class="lc-row__top"><span class="lc-row__name">' + esc(c.name) + '</span><span class="lc-row__time">' + esc(c.when || '') + '</span></span>' +
        '<span class="lc-row__last">' + pre + esc(c.last || 'No messages yet') + '</span></span>' +
        (unread ? '<span class="lc-row__badge">' + c.unread + '</span>' : '') + '</a>';
    }
    el.classList.add('subnav--lc');
    el.innerHTML = U.subnavShell({ sub: 'TEAM', title: 'Live chat',
      actions: '<button class="btn btn--icon btn--ghost btn--sm" title="New message">' + w.icon('plus', 15) + '</button>',
      body: '<div class="subnav__group">Channels</div>' + S.state.channels.map(row).join('') + '<div class="subnav__group">Direct messages</div>' + S.state.dms.map(row).join('') });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.livechat = render;
})(window);
