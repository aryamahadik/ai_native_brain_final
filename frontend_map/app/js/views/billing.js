/* BILLING — one calm, sectioned full-width page (NO subnav).
   Pricing model = 4 tiers with metered overage; the page lets you buy extra
   signals / storage (top-up or pay-as-you-go) and change plan / period. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc, icon = w.icon;

  /* ---- pricing model (from the tier sheet) ---- */
  var TIERS = [
    { key: 'starter', name: 'Starter', price: 299, seats: 1, signals: 10, storage: 250, sigOver: 50, stoOver: 0.25, sso: false, sla: 'Best effort', support: 'In-app · 24h', csm: null, multiYr: false },
    { key: 'growth', name: 'Growth', price: 999, seats: 50, signals: 100, storage: 500, sigOver: 40, stoOver: 0.25, sso: false, sla: '99%', support: 'Priority · 6h', csm: null, multiYr: false, popular: true },
    { key: 'build', name: 'Build', price: 3999, seats: 100, signals: 500, storage: 1500, sigOver: 30, stoOver: null, sso: false, sla: '99.5%', support: 'Priority + CSM', csm: 'Dedicated', multiYr: true },
    { key: 'enterprise', name: 'Enterprise', price: 14999, seats: null, signals: 2000, storage: 4000, sigOver: 20, stoOver: null, sso: true, sla: '99.9% + credits', support: '24/7 custom', csm: 'TAM', multiYr: true, addon: true }
  ];
  var BY = {}; TIERS.forEach(function (t) { BY[t.key] = t; });

  /* ---- current account state ---- */
  var CUR = 'growth';                 /* current tier */
  var USE = { seats: 6, signals: 108, storage: 462 };  /* signals=M, storage=GB */
  var LIMITS = { signals: { mode: 'auto' }, storage: { mode: 'auto' } };  /* per-resource: auto | {mode:'limit',cap} */
  var RENEW = 'Jul 24, 2026', RENEW_SHORT = 'Jul 24';
  var BT = { period: 'monthly' };     /* monthly | annual */

  var INVOICES = [
    ['Jun 1, 2026', 'Growth · monthly + signal overage', '$1,479', 'paid', 'INV-2026-006'],
    ['May 1, 2026', 'Growth · monthly', '$999', 'paid', 'INV-2026-005'],
    ['Apr 1, 2026', 'Growth · monthly', '$999', 'paid', 'INV-2026-004'],
    ['Mar 1, 2026', 'Growth · monthly + storage overage', '$1,061', 'paid', 'INV-2026-003'],
    ['Feb 1, 2026', 'Growth · monthly', '$999', 'paid', 'INV-2026-002']
  ];

  /* ---- money helpers ---- */
  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function periodFactor() { return BT.period === 'annual' ? 0.85 : 1; }

  /* ---- estimate the upcoming invoice ---- */
  function estimate() {
    var t = BY[CUR], pf = periodFactor();
    var platform = t.price * pf;
    var sigOverM = Math.max(0, USE.signals - t.signals);
    var sigOver = sigOverM * t.sigOver;
    var stoOverG = Math.max(0, USE.storage - t.storage);
    var stoOver = t.stoOver != null ? stoOverG * t.stoOver : 0;
    var subtotal = platform + sigOver + stoOver;
    var vat = subtotal * 0.21;
    return { t: t, platform: platform, sigOverM: sigOverM, sigOver: sigOver, stoOverG: stoOverG, stoOver: stoOver, subtotal: subtotal, vat: vat, total: subtotal + vat };
  }

  function render(root, arg) {
    if (arg === 'invoices') return renderInvoices(root);
    var t = BY[CUR];
    root.innerHTML =
      '<div class="view__pad bill bill--center">' +
        '<div class="phead">' +
          '<div class="phead__title"><div class="eyebrow">ACCOUNT</div><h1>Billing</h1>' +
            '<div class="phead__sub"><span class="status"><span class="dot dot--success"></span>Account in good standing</span>' +
              '<span class="faint">·</span><span class="mono faint">' + t.name + ' plan · billed in USD</span></div></div>' +
          '<button class="btn btn--ghost" data-history>' + icon('file', 13) + 'Invoices</button>' +
        '</div>' +

        '<div class="bill__stack">' +
          planSection() + usageSection() + estimateCard() + payCard() +
        '</div>' +
      '</div>';
    wire(root);
  }

  function invoiceTotal() { return INVOICES.reduce(function (s, i) { return s + Number(i[2].replace(/[^0-9.]/g, '')); }, 0); }

  /* ---------- PLAN ---------- */
  function planSection() {
    var t = BY[CUR], annual = BT.period === 'annual';
    var eff = t.price * periodFactor();
    var save = t.price * 12 * 0.15;
    var incl = (t.seats == null ? 'Unlimited' : t.seats) + ' seats · ' + t.signals + 'M signals · ' + t.storage + ' GB';
    return '<div class="bill__plan bill__box bill__box--flush">' +
        '<div class="bill__plan-main">' +
          '<div class="col gap1">' +
            '<div class="row gap2" style="align-items:baseline"><span class="bill__tier">' + t.name + '</span>' +
              '<span class="status" style="font-size:var(--t-xs)"><span class="dot dot--success"></span>Active</span></div>' +
            '<span class="mono faint" style="font-size:var(--t-xs)">' + incl + '</span>' +
          '</div>' +
          '<div class="bill__price"><span class="bill__price-v">' + money(eff) + '</span><span class="bill__price-u">/ mo</span></div>' +
        '</div>' +
        '<div class="bill__plan-foot">' +
          '<div class="seg seg--box bill__period">' +
            '<button class="seg__item ' + (!annual ? 'seg__item--active' : '') + '" data-period="monthly">Monthly</button>' +
            '<button class="seg__item ' + (annual ? 'seg__item--active' : '') + '" data-period="annual">Annual <span class="bill__save">−15%</span></button>' +
          '</div>' +
          '<span class="bill__renew mono faint">' + (annual ? 'Billed annually · save ' + money(save) + '/yr' : 'Renews ' + RENEW) + '</span>' +
          '<span class="grow"></span>' +
          '<button class="btn btn--sm btn--ghost" data-compare>Compare plans</button>' +
          '<button class="btn btn--sm btn--primary" data-change>Change plan</button>' +
        '</div>' +
      '</div>';
  }

  /* ---------- USAGE & CAPACITY (with buy-extra actions) ---------- */
  function usageSection() {
    var t = BY[CUR];
    return '<div class="bill__box">' +
      '<div class="bill__box-head"><span class="eyebrow">USAGE &amp; CAPACITY</span><span class="grow"></span>' +
        '<span class="mono faint" style="font-size:var(--t-xs)">Cycle resets ' + RENEW_SHORT + '</span></div>' +
      '<div class="bill__caps">' +
        cap({ label: 'Signals', used: USE.signals, incl: t.signals, unit: 'M', rate: t.sigOver, rateUnit: 'M', action: 'Add signals', act: 'addsig' }) +
        cap({ label: 'Storage', used: USE.storage, incl: t.storage, unit: 'GB', rate: t.stoOver, rateUnit: 'GB', action: t.stoOver != null ? 'Add storage' : 'Raise limit', act: 'addsto' }) +
        cap({ label: 'Seats', used: USE.seats, incl: t.seats, unit: '', rate: null, action: 'Manage seats', act: 'seats' }) +
      '</div></div>';
  }
  function cap(o) {
    var unlimited = o.incl == null;
    var pct = unlimited ? 6 : Math.min(100, o.used / o.incl * 100);
    var over = !unlimited && o.used > o.incl;
    var col = over ? 'var(--danger)' : pct > 85 ? 'var(--warn)' : 'var(--text-strong)';
    var right = unlimited ? o.used + ' used' : (o.used + (o.unit ? '' : '') + ' / ' + o.incl + (o.unit ? ' ' + o.unit : '') + (o.unit ? '' : ' seats'));
    var cap;
    if (over) {
      var overAmt = (o.used - o.incl);
      cap = '<span style="color:var(--danger)">' + overAmt + (o.unit ? ' ' + o.unit : '') + ' over · billed at $' + o.rate + '/' + o.rateUnit + ' (+' + money(overAmt * o.rate) + ')</span>';
    } else if (o.rate != null) {
      cap = Math.round(pct) + '% used · extra at $' + o.rate + '/' + o.rateUnit;
    } else if (unlimited) {
      cap = 'Unlimited on this plan';
    } else {
      cap = Math.round(pct) + '% of ' + o.incl + ' included';
    }
    var res = o.act === 'addsig' ? 'signals' : o.act === 'addsto' ? 'storage' : null;
    var limitCtl = '';
    if (res) {
      var L = LIMITS[res], lbl = L.mode === 'limit' ? 'Limit ' + L.cap + (o.unit ? ' ' + o.unit : '') : 'Auto-scale';
      limitCtl = '<button class="btn btn--sm btn--ghost bill__mode' + (L.mode === 'limit' ? ' bill__mode--on' : '') + '" data-limit="' + res + '" title="Usage limit">' + icon('bolt', 12) + lbl + '</button>';
    }
    return '<div class="bill__cap">' +
      '<div class="bill__cap-head"><span class="bill__cap-label">' + o.label + '</span>' +
        '<span class="num bill__cap-num" style="color:' + col + '">' + right + '</span></div>' +
      '<div class="usage-bar"><div class="usage-bar__fill" style="width:' + pct + '%;background:' + (over ? 'var(--danger)' : pct > 85 ? 'var(--warn)' : 'var(--text-strong)') + '"></div></div>' +
      '<div class="bill__cap-foot"><span class="bill__cap-cap mono">' + cap + '</span>' +
        '<span class="row gap2">' + limitCtl +
          '<button class="btn btn--sm btn--ghost" data-cap="' + o.act + '">' + icon(o.act === 'seats' ? 'team' : 'plus', 12) + o.action + '</button></span></div>' +
    '</div>';
  }

  /* dedicated full-bleed invoices page (#/billing/invoices) */
  function renderInvoices(root) {
    root.innerHTML =
      '<div class="view__pad view__pad--wide bill" style="padding-left:0;padding-right:0">' +
        '<div class="phead" style="padding:0 30px;align-items:flex-end">' +
          '<div class="phead__title">' +
            '<button class="bill__back" data-back>' + icon('chevLeft', 13) + 'Billing</button>' +
            '<h1>Invoices</h1>' +
            '<div class="phead__sub"><span class="num">' + INVOICES.length + '</span><span>invoices</span><span>·</span>' +
              '<span class="num">' + money(invoiceTotal()) + '</span><span>billed</span></div></div>' +
          '<button class="btn" data-allinv>' + icon('upload', 14) + 'Export all</button>' +
        '</div>' +
        '<table class="tbl tbl--flush bill__inv"><thead><tr>' +
          '<th>Invoice</th><th>Date</th><th>Description</th><th>Amount</th><th>Status</th><th class="td-right">Receipt</th>' +
        '</tr></thead><tbody>' +
          INVOICES.map(function (i) {
            return '<tr>' +
              '<td><span class="mono" style="color:var(--text-strong)">' + i[4] + '</span></td>' +
              '<td class="mono faint" style="font-size:var(--t-xs)">' + i[0] + '</td>' +
              '<td style="color:var(--text-2)">' + i[1] + '</td>' +
              '<td class="num" style="color:var(--text-strong)">' + i[2] + '</td>' +
              '<td><span class="status"><span class="dot dot--success"></span>' + i[3] + '</span></td>' +
              '<td class="td-right"><button class="btn btn--sm btn--ghost" data-pdf="' + i[4] + '">' + icon('upload', 12) + 'PDF</button></td>' +
            '</tr>';
          }).join('') +
        '</tbody></table>' +
      '</div>';
    var back = U.$('[data-back]', root); if (back) back.addEventListener('click', function () { location.hash = '#/billing'; });
    var ex = U.$('[data-allinv]', root); if (ex) ex.addEventListener('click', function () { U.toast('Exported all invoices', { kind: 'success' }); });
    U.$$('[data-pdf]', root).forEach(function (b) { b.addEventListener('click', function () {
      U.fileViewer({ name: this.getAttribute('data-pdf') + '.pdf', ext: 'pdf', size: '84 KB', by: 'Atmos Billing' });
    }); });
  }

  /* ---------- RAIL: estimated invoice ---------- */
  function estimateCard() {
    var e = estimate();
    var lines = '<div class="bill__line"><span>Platform · ' + e.t.name + (BT.period === 'annual' ? ' · annual' : '') + '</span><span class="num">' + money(e.platform) + '</span></div>';
    if (e.sigOver > 0) lines += '<div class="bill__line bill__line--over"><span>Signal overage · ' + e.sigOverM + 'M × $' + e.t.sigOver + '</span><span class="num">+' + money(e.sigOver) + '</span></div>';
    if (e.stoOver > 0) lines += '<div class="bill__line bill__line--over"><span>Storage overage · ' + e.stoOverG + 'GB × $' + e.t.stoOver + '</span><span class="num">+' + money(e.stoOver) + '</span></div>';
    lines += '<div class="bill__line bill__line--muted"><span>VAT (21%)</span><span class="num">' + money(e.vat) + '</span></div>';
    return '<div class="bill__box bill__est">' +
      '<span class="eyebrow">ESTIMATED NEXT INVOICE</span>' +
      '<div class="bill__lines">' + lines + '</div>' +
      '<div class="bill__total"><div class="col gap1"><span class="bill__total-l">Total due ' + RENEW_SHORT + '</span>' +
        '<span class="mono faint" style="font-size:var(--t-2xs)">' + (BT.period === 'annual' ? 'next annual cycle' : 'estimate · final at cycle close') + '</span></div>' +
        '<span class="num bill__total-v">' + money(e.total) + '</span></div>' +
      '<button class="btn btn--sm bill__cap-wide" data-spendcap>' + icon('bolt', 12) + 'Set spending cap</button>' +
    '</div>';
  }

  /* ---------- RAIL: payment + billing ---------- */
  function payCard() {
    var rows = [['Billed to', 'Acme Capital'], ['Email', 'billing@acme.co'], ['Tax ID', 'EU372 9981 22'], ['Address', 'Gran Vía 28, Madrid, ES']];
    return '<div class="bill__box">' +
      '<div class="row between"><span class="eyebrow">PAYMENT METHOD</span><button class="btn btn--sm btn--ghost" data-update>Update</button></div>' +
      '<div class="bill__pay"><span class="bill__card-mark">VISA</span>' +
        '<div class="col gap1"><span class="strong" style="font-size:var(--t-sm)">Visa ···· 4242</span>' +
          '<span class="mono faint" style="font-size:var(--t-xs)">Expires 08 / 27</span></div></div>' +
      '<div class="bill__hr"></div>' +
      '<div class="row between"><span class="eyebrow">BILLING DETAILS</span><button class="btn btn--sm btn--ghost" data-editdetails>Edit</button></div>' +
      '<div class="bill__details">' + rows.map(function (r) {
        return '<div class="bill__detail-row"><span class="bill__detail-l">' + r[0] + '</span><span class="bill__detail-v">' + esc(r[1]) + '</span></div>';
      }).join('') + '</div>' +
    '</div>';
  }

  /* ---------- wiring ---------- */
  function wire(root) {
    var on = function (sel, fn) { var b = U.$(sel, root); if (b) b.addEventListener('click', fn); };
    U.$$('[data-period]', root).forEach(function (b) { b.addEventListener('click', function () { BT.period = this.getAttribute('data-period'); render(root); }); });
    on('[data-change]', comparePlans); on('[data-compare]', comparePlans);
    on('[data-history]', function () { location.hash = '#/billing/invoices'; });
    on('[data-update]', updatePayment); on('[data-editdetails]', editDetails);
    on('[data-spendcap]', spendCap);
    U.$$('[data-cap]', root).forEach(function (b) { b.addEventListener('click', function () {
      var k = this.getAttribute('data-cap');
      if (k === 'addsig') addSignals(); else if (k === 'addsto') addStorage(); else { location.hash = '#/team'; }
    }); });
    U.$$('[data-limit]', root).forEach(function (b) { b.addEventListener('click', function () { setLimit(this.getAttribute('data-limit')); }); });
  }

  function closeModals() { U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); }
  function primary(label, fn) { var b = U.el('<button class="btn btn--accent btn--pill">' + label + '</button>'); b.addEventListener('click', fn); return b; }

  /* ---------- compare plans — premium pricing table popup ---------- */
  function comparePlans() {
    var annual = BT.period === 'annual';
    var yes = '<span class="bill__cmp-yes">' + icon('check', 13) + '</span>', no = '<span class="bill__cmp-no">—</span>';
    var ROWS = [
      ['Seats', function (t) { return t.seats == null ? 'Unlimited' : t.seats; }],
      ['Signals included', function (t) { return t.signals + 'M <span class="bill__cmp-u">/mo</span>'; }],
      ['Signal overage', function (t) { return '$' + t.sigOver + ' <span class="bill__cmp-u">/M</span>'; }],
      ['Storage included', function (t) { return t.storage + ' GB'; }],
      ['Storage overage', function (t) { return t.stoOver != null ? '$' + t.stoOver + ' <span class="bill__cmp-u">/GB</span>' : 'Hard cap'; }],
      ['SSO / SCIM', function (t) { return t.sso ? yes : no; }],
      ['SLA', function (t) { return t.sla; }],
      ['Support', function (t) { return t.support; }],
      ['Dedicated CSM', function (t) { return t.csm ? t.csm : no; }],
      ['Annual prepay', function () { return '−15%'; }],
      ['Multi-year', function (t) { return t.multiYr ? '−20% <span class="bill__cmp-u">2yr</span>' : no; }],
      ['Premium add-on', function (t) { return t.addon ? '12% <span class="bill__cmp-u">$300</span>' : no; }]
    ];
    var head = '<tr><th class="bill__cmp-corner"></th>' + TIERS.map(function (t) {
      var cur = t.key === CUR, eff = t.price * (annual ? 0.85 : 1);
      return '<th class="bill__cmp-th' + (cur ? ' bill__cmp-th--cur' : '') + '">' +
        (t.popular ? '<span class="bill__cmp-tag">Popular</span>' : '<span class="bill__cmp-tag bill__cmp-tag--ghost"></span>') +
        '<span class="bill__cmp-name">' + t.name + '</span>' +
        '<span class="bill__cmp-price"><span class="num">' + money(eff) + '</span><span class="bill__cmp-u">/mo</span></span>' +
        (cur ? '<span class="bill__cmp-cur">Current plan</span>'
             : '<button class="btn btn--sm ' + (t.price > BY[CUR].price ? 'btn--primary' : '') + '" data-pick="' + t.key + '">' + (t.price > BY[CUR].price ? 'Upgrade' : 'Switch') + '</button>') +
      '</th>';
    }).join('') + '</tr>';
    var body = ROWS.map(function (r) {
      return '<tr><th class="bill__cmp-row">' + r[0] + '</th>' + TIERS.map(function (t) {
        return '<td class="bill__cmp-td' + (t.key === CUR ? ' bill__cmp-td--cur' : '') + '">' + r[1](t) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    var m = U.modal({ eyebrow: 'PLANS', title: 'Compare plans',
      body: '<div class="bill__cmp"><table class="bill__cmp-tbl"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
        '<p class="bill__note mono faint">Prices shown ' + (annual ? 'with annual prepay (−15%)' : 'billed monthly') + ' · overage is metered and billed at cycle close.</p>',
      onMount: function (node, close) {
        U.$$('[data-pick]', node).forEach(function (b) { b.addEventListener('click', function () {
          var k = this.getAttribute('data-pick'); close();
          if (k !== CUR) { CUR = k; U.toast('Switched to ' + BY[k].name, { kind: 'success' }); render(U.$('#view')); }
        }); });
      } });
    if (m && m.node) m.node.classList.add('modal--wide');
  }

  /* ---------- usage limit / auto per resource ---------- */
  function setLimit(res) {
    var t = BY[CUR], L = LIMITS[res];
    var isSig = res === 'signals', unit = isSig ? 'M' : 'GB', rate = isSig ? t.sigOver : t.stoOver, incl = isSig ? t.signals : t.storage;
    var capVal = L.mode === 'limit' ? L.cap : incl;
    var autoNote = rate != null ? 'keep serving and bill overage at $' + rate + ' / ' + unit + ' automatically' : 'use the full included allowance (no paid overage on this plan)';
    U.modal({ eyebrow: res.toUpperCase(), title: (isSig ? 'Signal' : 'Storage') + ' usage limit',
      body: '<p class="bill__lead">Choose what happens when ' + res + ' reach the included <b>' + incl + ' ' + unit + '</b>.</p>' +
        '<div class="col gap2">' +
          '<label class="choice choice--radio"><input type="radio" name="lim" value="auto"' + (L.mode !== 'limit' ? ' checked' : '') + '><span class="choice__rb"></span>' +
            '<span class="choice__b"><span class="choice__t">Auto-scale</span><span class="choice__d">' + autoNote + '</span></span></label>' +
          '<label class="choice choice--radio"><input type="radio" name="lim" value="limit"' + (L.mode === 'limit' ? ' checked' : '') + '><span class="choice__rb"></span>' +
            '<span class="choice__b"><span class="choice__t">Set a hard limit</span><span class="choice__d">Pause new ' + res + ' once this cap is reached — no overage charges.</span>' +
              '<span class="row gap2" style="margin-top:8px;align-items:center"><input class="input bill__limval" style="width:120px" value="' + capVal + '"><span class="mono faint" style="font-size:var(--t-xs)">' + unit + ' / cycle</span></span></span></label>' +
        '</div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary('Save', function () {
        var mode = (document.querySelector('input[name=lim]:checked') || {}).value || 'auto';
        if (mode === 'limit') { var v = parseInt((document.querySelector('.bill__limval') || {}).value, 10); LIMITS[res] = { mode: 'limit', cap: isNaN(v) ? incl : v }; }
        else LIMITS[res] = { mode: 'auto' };
        closeModals(); U.toast((isSig ? 'Signal' : 'Storage') + ' limit ' + (mode === 'limit' ? 'set' : 'set to auto-scale'), { kind: 'success' }); render(U.$('#view'));
      })] });
  }

  /* ---------- buy extra signals ---------- */
  function addSignals() {
    var t = BY[CUR];
    var opts = [
      ['pack50', 'Add 50M signal pack', money(50 * t.sigOver) + ' one-off · raises this cycle’s allowance'],
      ['pack100', 'Add 100M signal pack', money(100 * t.sigOver) + ' one-off'],
      ['payg', 'Pay-as-you-go overage', '$' + t.sigOver + ' / M above ' + t.signals + 'M · billed at cycle close']
    ];
    U.modal({ eyebrow: 'SIGNALS', title: 'Add signal capacity',
      body: '<p class="bill__lead">You’ve used <b>' + USE.signals + 'M</b> of ' + t.signals + 'M included' + (USE.signals > t.signals ? ' — ' + (USE.signals - t.signals) + 'M over.' : '.') + '</p>' +
        '<div class="col gap2">' + opts.map(function (o, i) {
          return '<label class="choice choice--radio"><input type="radio" name="sig" value="' + o[0] + '"' + (i === 0 ? ' checked' : '') + '><span class="choice__rb"></span>' +
            '<span class="choice__b"><span class="choice__t">' + o[1] + '</span><span class="choice__d">' + o[2] + '</span></span></label>';
        }).join('') + '<p class="bill__note mono faint">Need a lot more? Upgrade to ' + (CUR === 'enterprise' ? 'a custom plan' : BY[nextTier()].name) + ' for ' + BY[nextTier()].signals + 'M included.</p></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary('Add capacity', function () { closeModals(); U.toast('Signal capacity added', { kind: 'success' }); })] });
  }

  /* ---------- buy extra storage (or raise hard cap) ---------- */
  function addStorage() {
    var t = BY[CUR];
    if (t.stoOver == null) {
      U.modal({ eyebrow: 'STORAGE', title: 'Raise storage limit',
        body: '<p class="bill__lead">' + t.name + ' includes a hard cap of <b>' + t.storage + ' GB</b>. Higher limits are arranged with our team.</p>',
        foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary(icon('mail', 14) + 'Contact sales', function () { closeModals(); U.toast('We’ll reach out about higher limits', { kind: 'accent' }); })] });
      return;
    }
    var opts = [
      ['g100', 'Add 100 GB', money(100 * t.stoOver) + ' / mo'],
      ['g250', 'Add 250 GB', money(250 * t.stoOver) + ' / mo'],
      ['payg', 'Pay-as-you-go overage', '$' + t.stoOver + ' / GB above ' + t.storage + ' GB']
    ];
    U.modal({ eyebrow: 'STORAGE', title: 'Add storage',
      body: '<p class="bill__lead">You’ve used <b>' + USE.storage + ' GB</b> of ' + t.storage + ' GB included.</p>' +
        '<div class="col gap2">' + opts.map(function (o, i) {
          return '<label class="choice choice--radio"><input type="radio" name="sto" value="' + o[0] + '"' + (i === 0 ? ' checked' : '') + '><span class="choice__rb"></span>' +
            '<span class="choice__b"><span class="choice__t">' + o[1] + '</span><span class="choice__d">' + o[2] + '</span></span></label>';
        }).join('') + '</div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary('Add storage', function () { closeModals(); U.toast('Storage added', { kind: 'success' }); })] });
  }
  function nextTier() { var i = TIERS.findIndex(function (t) { return t.key === CUR; }); return TIERS[Math.min(TIERS.length - 1, i + 1)].key; }

  /* ---------- spend cap ---------- */
  function spendCap() {
    U.modal({ eyebrow: 'SPEND', title: 'Set a spending cap',
      body: '<p class="bill__lead">Pause metered overage once your monthly bill reaches a limit, and get alerts on the way there.</p>' +
        '<div class="col gap4"><div class="field"><span class="label">Monthly cap (USD)</span><input class="input" value="2,000"></div>' +
        '<label class="choice choice--radio"><input type="checkbox" checked><span class="choice__rb"></span><span class="choice__b"><span class="choice__t">Alert me at 80% and 100%</span><span class="choice__d">Email billing@acme.co</span></span></label></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary('Save cap', function () { closeModals(); U.toast('Spending cap saved', { kind: 'success' }); })] });
  }

  function updatePayment() {
    U.modal({ eyebrow: 'PAYMENT', title: 'Update payment method',
      body: '<div class="col gap4"><div class="field"><span class="label">Card number</span><input class="input" placeholder="1234 5678 9012 3456"></div>' +
        '<div class="row gap3"><div class="field grow"><span class="label">Expiry</span><input class="input" placeholder="MM / YY"></div><div class="field grow"><span class="label">CVC</span><input class="input" placeholder="123"></div></div>' +
        '<div class="field"><span class="label">Name on card</span><input class="input" placeholder="Alberto Ruiz"></div></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary('Save card', function () { closeModals(); U.toast('Payment method saved', { kind: 'success' }); })] });
  }
  function editDetails() {
    U.modal({ eyebrow: 'BILLING', title: 'Billing details',
      body: '<div class="col gap4"><div class="field"><span class="label">Company</span><input class="input" value="Acme Capital"></div>' +
        '<div class="field"><span class="label">Billing email</span><input class="input" value="billing@acme.co"></div>' +
        '<div class="field"><span class="label">Tax ID</span><input class="input" value="EU372 9981 22"></div>' +
        '<div class="field"><span class="label">Address</span><input class="input" value="Gran Vía 28, Madrid, ES"></div></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary('Save details', function () { closeModals(); U.toast('Billing details saved', { kind: 'success' }); })] });
  }

  if (w.SUBNAV) delete w.SUBNAV.billing;   /* NO subnav for billing */
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.billing = render;
})(window);
