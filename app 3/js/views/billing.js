/* BILLING — one calm, sectioned full-width page (NO subnav).
   Pricing model = 4 tiers with metered overage. Signals are a pure monthly
   allowance: once you exceed it, an optional pay-as-you-go toggle either keeps
   processing (metered, with an optional cap) or stops at the allowance — the
   allowance resets on the 1st. Storage can still be topped up. Plus plan / period. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc, icon = w.icon;

  /* ---- pricing model (from the tier sheet) ---- */
  var TIERS = [
    { key: 'starter', name: 'Starter', price: 299, seats: 1, signals: 10, storage: 250, sigOver: 50, stoOver: 0.25, sso: false, sla: 'Best effort', support: 'In-app · 24h', csm: null, multiYr: false, blurb: 'For individuals getting started' },
    { key: 'growth', name: 'Growth', price: 999, seats: 50, signals: 100, storage: 500, sigOver: 40, stoOver: 0.25, sso: false, sla: '99%', support: 'Priority · 6h', csm: null, multiYr: false, popular: true, blurb: 'For scaling diligence teams' },
    { key: 'build', name: 'Build', price: 3999, seats: 100, signals: 500, storage: 1500, sigOver: 30, stoOver: null, sso: false, sla: '99.5%', support: 'Priority + CSM', csm: 'Dedicated', multiYr: true, blurb: 'For large, multi-team operations' },
    { key: 'enterprise', name: 'Enterprise', price: 14999, seats: null, signals: 2000, storage: 4000, sigOver: 20, stoOver: null, sso: true, sla: '99.9% + credits', support: '24/7 custom', csm: 'TAM', multiYr: true, addon: true, blurb: 'For regulated enterprises at scale' }
  ];
  var BY = {}; TIERS.forEach(function (t) { BY[t.key] = t; });

  /* ---- seat model: two per-user seat types, billed monthly, capped per plan ---- */
  var SEAT_TYPES = [
    { key: 'member', name: 'Member', rate: 50, desc: 'Collaborate on initiatives, chat, data and reports' },
    { key: 'max', name: 'Max user', rate: 200, desc: 'Full admin — workflows, API, SSO, unlimited exports' }
  ];
  var SEAT_RATE = {}, SEAT_NAME = {}; SEAT_TYPES.forEach(function (s) { SEAT_RATE[s.key] = s.rate; SEAT_NAME[s.key] = s.name; });

  /* the account's actual seats — a list of people, each holding one paid seat */
  var SEATS = [
    { name: 'Alberto Ruiz', email: 'alberto@acme.co', type: 'max', you: true },
    { name: 'María López', email: 'maria@acme.co', type: 'max' },
    { name: 'Tom Becker', email: 'tom@acme.co', type: 'member' },
    { name: 'Priya Nair', email: 'priya@acme.co', type: 'member' },
    { name: 'Sofia Rossi', email: 'sofia@acme.co', type: 'member' },
    { name: 'James Park', email: 'james@acme.co', type: 'member' }
  ];
  function seatTotal() { return SEATS.length; }
  function seatCost() { return SEATS.reduce(function (s, p) { return s + SEAT_RATE[p.type]; }, 0); }
  function seatCounts() { var c = { member: 0, max: 0 }; SEATS.forEach(function (p) { c[p.type]++; }); return c; }

  /* ---- current account state ---- */
  var CUR = 'growth';                 /* current tier */
  var SCHEDULED = null;               /* pending downgrade: { key, date } — applies next cycle */
  var USE = { seats: 6, signals: 108, storage: 462 };  /* signals=M, storage=GB */
  /* signals: {payg:bool, cap:N|null} — payg off = stop at the monthly allowance, no overage;
     payg on = keep processing past it (metered), optionally capped at N total signals/cycle.
     storage: {mode:'payg',alert:N|null} | {mode:'limit',cap:N} — cumulative, unchanged. */
  var LIMITS = { signals: { payg: true, cap: null }, storage: { mode: 'payg', alert: null } };
  var TOPUP = { signals: 0, storage: 0 };       /* extra allowance bought this cycle (M / GB) — raises effective included */
  var TOPUP_COST = { signals: 0, storage: 0 };  /* one-off charge for the packs above — shown on the estimate */
  function inclOf(res) { return BY[CUR][res] + TOPUP[res]; }   /* effective included = plan base + top-ups this cycle */
  /* everything bills on the 1st of the month — all seats + plan renew together */
  var RENEW = 'Jul 1, 2026', RENEW_SHORT = 'Jul 1';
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

  /* ---- mid-cycle proration rule ----
     Everything renews on the 1st. Upgrades / added seats apply immediately:
     • change AFTER the 10th → the amount you pay now also covers next month, so it
       won't appear again on the 1st ("you've paid for next month").
     • change ON/BEFORE the 10th → billed for the current month only; the 1st bills
       next month as normal.
     Downgrades / revokes always take effect on the 1st. */
  var TODAY = { day: 30, label: 'Jun 30' };            /* prototype "today" — after the 10th */
  function afterCutoff() { return TODAY.day > 10; }
  function proHint(rate) {
    return afterCutoff()
      ? 'pay ' + money(rate) + ' now — free on your ' + RENEW_SHORT + ' bill'
      : money(rate) + '/mo, prorated for this month';
  }
  function proExplain() {
    return '<div class="seat-info"><div class="seat-info__h">' + icon('clock', 13) + 'How mid-cycle changes are billed</div>' +
      '<p>Upgrades and new seats apply <b>immediately</b>. Pay <b>after the 10th</b> (like today, ' + TODAY.label + ') and the prorated charge also covers next month — it won’t appear again on your ' + RENEW_SHORT + ' invoice. <b>On or before the 10th</b>, it’s billed for the current month only, then normal billing resumes on the 1st. Downgrades and revokes always take effect on the 1st.</p></div>';
  }

  /* ---- estimate the upcoming invoice ---- */
  function estimate() {
    var t = BY[CUR], pf = periodFactor();
    var platform = t.price * pf;
    /* signals overage is only billed while pay-as-you-go is on, and only up to
       the optional cap; with it off, processing stops at the allowance (no overage). */
    var inclS = inclOf('signals'), Ls = LIMITS.signals;
    var ceil = Ls.payg ? (Ls.cap != null ? Math.min(USE.signals, Ls.cap) : USE.signals) : inclS;
    var sigOverM = Math.max(0, ceil - inclS);
    var sigOver = sigOverM * t.sigOver;
    var stoOverG = Math.max(0, USE.storage - inclOf('storage'));
    var stoOver = t.stoOver != null ? stoOverG * t.stoOver : 0;
    var seats = seatCost();
    var topup = TOPUP_COST.storage;   /* signals are allowance-only now — storage is the only top-up */
    var subtotal = platform + seats + sigOver + stoOver + topup;
    var vat = subtotal * 0.21;
    return { t: t, platform: platform, seats: seats, sigOverM: sigOverM, sigOver: sigOver, stoOverG: stoOverG, stoOver: stoOver, topupSto: TOPUP_COST.storage, subtotal: subtotal, vat: vat, total: subtotal + vat };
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

  /* ---------- PLAN (hero card) ---------- */
  function planSection() {
    var t = BY[CUR], annual = BT.period === 'annual';
    var eff = t.price * periodFactor();
    var save = t.price * 12 * 0.15;
    var specs = [
      ['Seats', t.seats == null ? 'Unlimited' : t.seats],
      ['Signals', t.signals + 'M'],
      ['Storage', t.storage + ' GB'],
      ['SLA', t.sla]
    ];
    return '<div class="bill__plan bill__box bill__box--flush">' +
        '<div class="bill__plan-head">' +
          '<div class="bill__plan-id">' +
            '<div class="row gap2"><span class="eyebrow">CURRENT PLAN</span>' +
              (t.popular ? '<span class="bill__pop">Popular</span>' : '') + '</div>' +
            '<div class="row gap2" style="align-items:center;margin-top:9px"><span class="bill__tier">' + t.name + '</span>' +
              '<span class="status bill__active"><span class="dot dot--success"></span>Active</span></div>' +
            '<span class="bill__tagline">' + t.blurb + '</span>' +
          '</div>' +
          '<div class="bill__plan-price">' +
            '<div class="bill__price"><span class="bill__price-v">' + money(eff) + '</span><span class="bill__price-u">/ mo</span></div>' +
            '<span class="mono faint" style="font-size:var(--t-2xs)">' + (annual ? 'billed annually' : 'billed monthly · USD') + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="bill__specs">' + specs.map(function (s) {
          return '<div class="bill__spec"><span class="bill__spec-l">' + s[0] + '</span><span class="bill__spec-v num">' + s[1] + '</span></div>';
        }).join('') + '</div>' +
        (SCHEDULED ? '<div class="bill__sched">' + icon('clock', 13) +
          '<span>Scheduled — changes to <b>' + BY[SCHEDULED.key].name + '</b> on ' + SCHEDULED.date + '</span>' +
          '<span class="grow"></span><button class="btn btn--sm btn--ghost" data-cancelsched>Cancel change</button></div>' : '') +
        '<div class="bill__plan-foot">' +
          '<div class="seg seg--box bill__period">' +
            '<button class="seg__item ' + (!annual ? 'seg__item--active' : '') + '" data-period="monthly">Monthly</button>' +
            '<button class="seg__item ' + (annual ? 'seg__item--active' : '') + '" data-period="annual">Annual <span class="bill__save">−15%</span></button>' +
          '</div>' +
          '<span class="bill__renew mono faint">' + (annual ? 'Save ' + money(save) + '/yr' : 'Renews ' + RENEW) + '</span>' +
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
        '<span class="mono faint" style="font-size:var(--t-xs)">Signals reset ' + RENEW_SHORT + ' · storage is cumulative</span></div>' +
      '<div class="bill__caps">' +
        cap({ label: 'Signals', used: USE.signals, incl: inclOf('signals'), unit: 'M', rate: t.sigOver, rateUnit: 'M', action: 'Overage', act: 'addsig', period: 'monthly' }) +
        cap({ label: 'Storage', used: USE.storage, incl: inclOf('storage'), added: TOPUP.storage, unit: 'GB', rate: t.stoOver, rateUnit: 'GB', action: t.stoOver != null ? 'Add storage' : 'Raise limit', act: 'addsto', period: 'alltime' }) +
        cap({ label: 'Seats', used: seatTotal(), incl: t.seats, unit: '', rate: null, action: 'Manage seats', act: 'seats', period: 'monthly',
          sub: seatCounts().member + ' Members · ' + seatCounts().max + ' Max users · ' + money(seatCost()) + '/mo' }) +
      '</div></div>';
  }
  /* signals = allowance-only card: the foot reflects the pay-as-you-go toggle
     and its optional cap; nothing to "add", so the action opens overage settings. */
  function signalCapCard(o) {
    var L = LIMITS.signals, incl = o.incl, rate = o.rate, used = o.used, reset = ' · resets ' + RENEW_SHORT;
    /* processed = what actually gets served this cycle under the current policy */
    var processed = L.payg ? (L.cap != null ? Math.min(used, L.cap) : used) : incl;
    var over = processed > incl;
    var pct = Math.min(100, incl ? processed / incl * 100 : 0);
    var state = over ? 'over' : pct > 85 ? 'warn' : 'ok';
    var col = over ? 'var(--danger)' : pct > 85 ? 'var(--warn)' : 'var(--text-strong)';
    var capNote = (L.payg && L.cap != null) ? ' · cap ' + L.cap + 'M' : '';
    var foot;
    if (!L.payg) {
      foot = used > incl
        ? '<span class="bill__cap-sub">reached allowance — new signals paused · pay-as-you-go off' + reset + '</span>'
        : '<span>' + Math.round(pct) + '% used</span><span class="bill__cap-sub">stops at ' + incl + 'M when exceeded · pay-as-you-go off' + reset + '</span>';
    } else if (over) {
      foot = '<span class="bill__over-tag">' + (processed - incl) + 'M over · +' + money((processed - incl) * rate) + '</span>' +
        '<span class="bill__cap-sub">pay-as-you-go $' + rate + '/M' + capNote + reset + '</span>';
    } else {
      foot = '<span>' + Math.round(pct) + '% used</span><span class="bill__cap-sub">pay-as-you-go $' + rate + '/M when exceeded' + capNote + reset + '</span>';
    }
    return '<div class="bill__cap bill__cap--' + state + '">' +
      '<div class="bill__cap-head"><span class="bill__cap-lead"><span class="bill__cap-label">' + o.label + '</span><span class="bill__cap-tag">monthly</span></span>' +
        '<span class="num bill__cap-num" style="color:' + col + '">' + processed + ' / ' + incl + ' M</span></div>' +
      '<div class="usage-bar' + (over ? ' usage-bar--over' : '') + '"><div class="usage-bar__fill" style="width:' + pct + '%;background:' + col + '"></div></div>' +
      '<div class="bill__cap-foot"><span class="bill__cap-cap mono">' + foot + '</span>' +
        '<button class="btn btn--sm btn--ghost" data-cap="addsig">' + icon('bolt', 12) + o.action + '</button></div>' +
    '</div>';
  }
  function cap(o) {
    if (o.act === 'addsig') return signalCapCard(o);
    var unlimited = o.incl == null;
    var pct = unlimited ? 6 : Math.min(100, o.used / o.incl * 100);
    var over = !unlimited && o.used > o.incl;
    var state = over ? 'over' : pct > 85 ? 'warn' : 'ok';
    var barCol = over ? 'var(--danger)' : pct > 85 ? 'var(--warn)' : 'var(--text-strong)';
    var numCol = over ? 'var(--danger)' : pct > 85 ? 'var(--warn)' : 'var(--text-strong)';
    var right = unlimited ? o.used + ' used' : (o.used + ' / ' + o.incl + (o.unit ? ' ' + o.unit : ' seats'));
    var res = o.act === 'addsig' ? 'signals' : o.act === 'addsto' ? 'storage' : null;
    var L = res ? LIMITS[res] : null;                     /* overage policy now set inside the Add popup; reflected inline here */
    var addedNote = o.added ? '+' + o.added + (o.unit ? ' ' + o.unit : '') + ' added · ' : '';
    var alertNote = (L && L.alert != null) ? ' · alert ' + L.alert + (o.unit ? ' ' + o.unit : '') : '';
    /* signals reset on the 1st; storage is cumulative and never resets */
    var periodTag = o.period === 'alltime' ? '<span class="bill__cap-tag bill__cap-tag--all">all-time</span>'
                  : o.period === 'monthly' ? '<span class="bill__cap-tag">monthly</span>' : '';
    var resetNote = o.period === 'monthly' ? ' · resets ' + RENEW_SHORT
                  : o.period === 'alltime' ? ' · never resets' : '';
    var cap;
    if (over) {
      var overAmt = (o.used - o.incl);
      var capNote = (L && L.mode === 'limit') ? ' · cap ' + L.cap + (o.unit ? ' ' + o.unit : '') : alertNote;
      cap = '<span class="bill__over-tag">' + overAmt + (o.unit ? ' ' + o.unit : '') + ' over · +' + money(overAmt * o.rate) + '</span>' +
        '<span class="bill__cap-sub">' + addedNote + 'pay-as-you-go $' + o.rate + '/' + o.rateUnit + capNote + resetNote + '</span>';
    } else if (o.rate != null) {
      var overTxt = (L && L.mode === 'limit')
        ? (L.cap > o.incl ? 'pay-as-you-go $' + o.rate + '/' + o.rateUnit + ' · capped at ' + L.cap + (o.unit ? ' ' + o.unit : '')
                          : 'capped at ' + L.cap + (o.unit ? ' ' + o.unit : '') + ' · no overage')
        : 'extra at $' + o.rate + '/' + o.rateUnit + alertNote + resetNote;
      cap = '<span>' + Math.round(pct) + '% used</span><span class="bill__cap-sub">' + addedNote + overTxt + '</span>';
    } else if (o.sub) {
      cap = '<span>' + o.sub + '</span>';
    } else if (unlimited) {
      cap = '<span>Unlimited on this plan</span>';
    } else {
      cap = '<span>' + Math.round(pct) + '% of ' + o.incl + ' included</span>';
    }
    return '<div class="bill__cap bill__cap--' + state + '">' +
      '<div class="bill__cap-head"><span class="bill__cap-lead"><span class="bill__cap-label">' + o.label + '</span>' + periodTag + '</span>' +
        '<span class="num bill__cap-num" style="color:' + numCol + '">' + right + '</span></div>' +
      '<div class="usage-bar' + (over ? ' usage-bar--over' : '') + '"><div class="usage-bar__fill" style="width:' + pct + '%;background:' + barCol + '"></div></div>' +
      '<div class="bill__cap-foot"><span class="bill__cap-cap mono">' + cap + '</span>' +
        '<button class="btn btn--sm btn--ghost" data-cap="' + o.act + '">' + icon(o.act === 'seats' ? 'team' : 'plus', 12) + o.action + '</button></div>' +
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
    /* the bill = subscription for the UPCOMING month (in advance) + last month's usage (in arrears) */
    var lines = '<div class="bill__line-grp">Upcoming month · in advance</div>';
    lines += '<div class="bill__line"><span>Platform · ' + e.t.name + (BT.period === 'annual' ? ' · annual' : '') + '</span><span class="num">' + money(e.platform) + '</span></div>';
    lines += '<div class="bill__line"><span>Team seats · ' + seatCounts().member + ' Member + ' + seatCounts().max + ' Max</span><span class="num">' + money(e.seats) + '</span></div>';
    var usage = '';
    if (e.sigOver > 0) usage += '<div class="bill__line bill__line--over"><span>Signal overage · ' + e.sigOverM + 'M × $' + e.t.sigOver + '</span><span class="num">+' + money(e.sigOver) + '</span></div>';
    if (e.stoOver > 0) usage += '<div class="bill__line bill__line--over"><span>Storage overage · ' + e.stoOverG + 'GB × $' + e.t.stoOver + '</span><span class="num">+' + money(e.stoOver) + '</span></div>';
    if (e.topupSto > 0) usage += '<div class="bill__line"><span>Storage packs · one-off</span><span class="num">+' + money(e.topupSto) + '</span></div>';
    if (usage) lines += '<div class="bill__line-grp">Last month’s usage · in arrears</div>' + usage;
    lines += '<div class="bill__line bill__line--muted"><span>VAT (21%)</span><span class="num">' + money(e.vat) + '</span></div>';
    return '<div class="bill__box bill__est">' +
      '<span class="eyebrow">ESTIMATED NEXT INVOICE</span>' +
      '<div class="bill__lines">' + lines + '</div>' +
      '<div class="bill__total"><div class="col gap1"><span class="bill__total-l">Total due ' + RENEW_SHORT + '</span>' +
        '<span class="mono faint" style="font-size:var(--t-2xs)">' + (BT.period === 'annual' ? 'next annual cycle' : 'billed on the 1st · estimate') + '</span></div>' +
        '<span class="num bill__total-v">' + money(e.total) + '</span></div>' +
      '<p class="bill__note">On the <b>1st</b> you’re charged platform + seats for the upcoming month, plus last month’s signal &amp; storage overage.</p>' +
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
    on('[data-cancelsched]', function () { SCHEDULED = null; U.toast('Scheduled change cancelled', { kind: 'success' }); render(root); });
    on('[data-history]', function () { location.hash = '#/billing/invoices'; });
    on('[data-update]', updatePayment); on('[data-editdetails]', editDetails);
    U.$$('[data-cap]', root).forEach(function (b) { b.addEventListener('click', function () {
      var k = this.getAttribute('data-cap');
      if (k === 'addsig') signalOverage(); else if (k === 'addsto') addStorage(); else manageSeats();
    }); });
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
             : (SCHEDULED && SCHEDULED.key === t.key
                 ? '<span class="bill__cmp-cur" style="color:var(--warn)">From ' + RENEW_SHORT + '</span>'
                 : '<button class="btn btn--sm ' + (t.price > BY[CUR].price ? 'btn--primary' : '') + '" data-pick="' + t.key + '">' + (t.price > BY[CUR].price ? 'Upgrade' : 'Downgrade') + '</button>')) +
      '</th>';
    }).join('') + '</tr>';
    var body = ROWS.map(function (r) {
      return '<tr><th class="bill__cmp-row">' + r[0] + '</th>' + TIERS.map(function (t) {
        return '<td class="bill__cmp-td' + (t.key === CUR ? ' bill__cmp-td--cur' : '') + '">' + r[1](t) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    var m = U.modal({ eyebrow: 'PLANS', title: 'Compare plans',
      body: '<div class="bill__cmp"><table class="bill__cmp-tbl"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
        '<p class="bill__note mono faint">Prices shown ' + (annual ? 'with annual prepay (−15%)' : 'billed monthly') + ' · billed on the 1st. Upgrades apply immediately; downgrades take effect on your next renewal, ' + RENEW + '.</p>',
      onMount: function (node, close) {
        U.$$('[data-pick]', node).forEach(function (b) { b.addEventListener('click', function () {
          var k = this.getAttribute('data-pick'); close(); changePlan(k);
        }); });
      } });
    if (m && m.node) m.node.classList.add('modal--wide');
  }

  /* ---------- change plan — upgrade now, downgrade at next renewal (the 1st) ---------- */
  function changePlan(k) {
    if (k === CUR) return;
    if (BY[k].price > BY[CUR].price) {           /* upgrade — effective immediately */
      SCHEDULED = null; CUR = k;
      U.toast('Upgraded to ' + BY[k].name + ' — effective immediately', { kind: 'success' });
    } else {                                      /* downgrade — effective next cycle */
      SCHEDULED = { key: k, date: RENEW };
      U.toast('Downgrade to ' + BY[k].name + ' scheduled for ' + RENEW, { kind: 'accent' });
    }
    render(U.$('#view'));
  }

  /* ---------- shared overage control, folded INTO the Add popups (no separate
     button): ONE pay-as-you-go block that explains metered overage and takes an
     OPTIONAL cap — blank = keep serving, a number = pause there with nothing beyond. */
  function capHint(res, cap, incl, rate, unit) {
    var c = parseInt(String(cap).replace(/[^0-9]/g, ''), 10);
    if (isNaN(c)) return 'No cap — overage keeps billing at $' + rate + ' / ' + unit + ' at cycle close.';
    var over = Math.max(0, c - incl);
    return over > 0
      ? 'Pauses new ' + res + ' at ' + c + ' ' + unit + ' — up to ' + money(over * rate) + ' overage, then nothing beyond.'
      : 'Pauses new ' + res + ' at ' + c + ' ' + unit + ' — inside your allowance, so no overage at all.';
  }
  function overageOptions(res) {
    var t = BY[CUR], L = LIMITS[res];
    var unit = res === 'signals' ? 'M' : 'GB', rate = res === 'signals' ? t.sigOver : t.stoOver, incl = inclOf(res);
    var capVal = L.mode === 'limit' ? L.cap : '';   /* blank = uncapped pay-as-you-go */
    var isSig = res === 'signals';
    var paygDesc = isSig
      ? 'Keep processing past the allowance — overage bills at <b>$' + rate + ' / ' + unit + '</b> at cycle close and the quota <b>resets ' + RENEW_SHORT + '</b>.'
      : 'Keep storing past the allowance — storage is <b>cumulative</b>, so you’re billed <b>$' + rate + ' / ' + unit + '</b> for the extra GB every month until you free it up.';
    return '<div class="bill__ov-head">When ' + res + ' pass the included ' + incl + ' ' + unit + (isSig ? ' this month' : ' (all-time)') + '</div>' +
      '<div class="bill__ov-panel">' +
        '<span class="bill__ov-title choice__t">Pay-as-you-go <span class="bill__rate mono">$' + rate + ' / ' + unit + '</span></span>' +
        '<p class="bill__ov-desc">' + paygDesc + ' Add an optional cap to stop there instead — we pause new ' + res + ' at the cap, with no charges beyond it.</p>' +
        '<label class="bill__ov-cap"><span class="label">Cap ' + res + ' at</span>' +
          '<input class="input bill__limval" value="' + capVal + '" placeholder="No cap" inputmode="numeric">' +
          '<span class="mono faint">' + unit + (isSig ? ' / cycle' : ' total') + '</span></label>' +
        '<span class="bill__ov-hint mono faint" data-caphint>' + capHint(res, capVal, incl, rate, unit) + '</span>' +
      '</div>';
  }
  function wireOverage(node, res) {
    var t = BY[CUR], rate = res === 'signals' ? t.sigOver : t.stoOver, unit = res === 'signals' ? 'M' : 'GB', incl = inclOf(res);
    var name = res === 'signals' ? 'sig' : 'sto';
    var cap = node.querySelector('.bill__limval'), hnt = node.querySelector('[data-caphint]');
    if (cap) cap.addEventListener('input', function () {
      if (hnt) hnt.textContent = capHint(res, cap.value, incl, rate, unit);
    });
    /* packs (one-off) and the cap (ongoing policy) are independent — let a checked
       pack radio be clicked again to deselect it, so you can end on "no pack". */
    node.querySelectorAll('input[name=' + name + ']').forEach(function (r) {
      r.addEventListener('mousedown', function () { r._pre = r.checked; });
      r.addEventListener('click', function () { if (r._pre) r.checked = false; });
    });
  }
  /* read the cap input on save, write LIMITS[res], return a short label for the toast */
  function applyOverage(res) {
    var incl = inclOf(res), unit = res === 'signals' ? 'M' : 'GB';
    var el = document.querySelector('.bill__limval');
    var raw = el ? String(el.value).trim() : '';
    var c = parseInt(raw.replace(/[^0-9]/g, ''), 10);
    if (raw !== '' && !isNaN(c)) {
      LIMITS[res] = { mode: 'limit', cap: c };
      return 'pay-as-you-go, capped at ' + c + ' ' + unit;
    }
    LIMITS[res] = { mode: 'payg', alert: null };
    return 'pay-as-you-go, no cap';
  }

  /* ---------- signal overage: a single pay-as-you-go toggle + optional cap.
     No packs / add-ons — signals are a monthly allowance that resets on the 1st.
     Off  → processing stops at the allowance, nothing billed beyond it.
     On   → overage bills at $rate/M; an optional cap pauses new signals there. */
  function signalOverage() {
    var t = BY[CUR], incl = inclOf('signals'), rate = t.sigOver, L = LIMITS.signals;
    var over = USE.signals > incl;
    U.modal({ eyebrow: 'SIGNALS', title: 'Signal overage',
      body: '<p class="bill__lead">You’ve used <b>' + USE.signals + 'M</b> of your <b>' + incl + 'M</b> monthly allowance' +
          (over ? ' — <b>' + (USE.signals - incl) + 'M over</b>.' : '.') + ' The allowance <b>resets ' + RENEW_SHORT + '</b>.</p>' +
        '<div class="col gap3">' +
          '<label class="choice choice--radio"><input type="checkbox" data-payg' + (L.payg ? ' checked' : '') + '><span class="choice__rb"></span>' +
            '<span class="choice__b"><span class="choice__t">Pay-as-you-go overage <span class="bill__rate mono">$' + rate + ' / M</span></span>' +
              '<span class="choice__d">Keep processing signals past the ' + incl + 'M allowance — billed at $' + rate + ' / M at cycle close. Turn this off to stop at the allowance with no overage charges.</span></span></label>' +
          '<div class="bill__payg-cap col gap1" data-paygcap' + (L.payg ? '' : ' hidden') + '>' +
            '<label class="bill__ov-cap"><span class="label">Cap signals at</span>' +
              '<input class="input bill__limval" value="' + (L.cap != null ? L.cap : '') + '" placeholder="No cap" inputmode="numeric">' +
              '<span class="mono faint">M / cycle</span></label>' +
            '<span class="bill__ov-hint mono faint" data-caphint>' + capHint('signals', (L.cap != null ? L.cap : ''), incl, rate, 'M') + '</span>' +
          '</div>' +
        '</div>' +
        '<p class="bill__note mono faint">Need a lot more? Upgrade to ' + (CUR === 'enterprise' ? 'a custom plan' : BY[nextTier()].name) + ' for ' + BY[nextTier()].signals + 'M included.</p>',
      onMount: function (node) {
        var tog = node.querySelector('[data-payg]'), capBox = node.querySelector('[data-paygcap]');
        var capIn = node.querySelector('.bill__limval'), hnt = node.querySelector('[data-caphint]');
        if (tog) tog.addEventListener('change', function () { if (capBox) capBox.hidden = !tog.checked; });
        if (capIn) capIn.addEventListener('input', function () { if (hnt) hnt.textContent = capHint('signals', capIn.value, incl, rate, 'M'); });
      },
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary('Save', function () {
        var on = !!(document.querySelector('[data-payg]') || {}).checked;
        var el = document.querySelector('.bill__limval'), raw = el ? String(el.value).trim() : '';
        var c = parseInt(raw.replace(/[^0-9]/g, ''), 10);
        LIMITS.signals = on ? { payg: true, cap: (raw !== '' && !isNaN(c)) ? c : null } : { payg: false, cap: null };
        var label = on ? ('pay-as-you-go' + (LIMITS.signals.cap != null ? ', capped at ' + LIMITS.signals.cap + 'M' : ', no cap'))
                       : 'overage off — stops at ' + incl + 'M';
        closeModals(); U.toast('Signals · ' + label, { kind: 'success' }); render(U.$('#view'));
      })] });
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
    var stoIncl = inclOf('storage');
    /* single 250 GB add-on pack — offered only until it's been bought this cycle.
       Once used (TOPUP.storage > 0) it disappears and only pay-as-you-go remains. */
    var packUsed = TOPUP.storage > 0;
    var packs = packUsed ? [] : [
      ['g250', 'Add 250 GB', money(250 * t.stoOver) + ' one-time · permanent capacity']
    ];
    U.modal({ eyebrow: 'STORAGE', title: 'Add storage',
      body: '<p class="bill__lead">You’ve used <b>' + USE.storage + ' GB</b> of ' + stoIncl + ' GB included. Storage is <b>cumulative</b> — it never resets.</p>' +
        '<div class="col gap2">' +
          packs.map(function (o) {
            return '<label class="choice choice--radio"><input type="radio" name="sto" value="' + o[0] + '"><span class="choice__rb"></span>' +
              '<span class="choice__b"><span class="choice__t">' + o[1] + '</span><span class="choice__d">' + o[2] + '</span></span></label>';
          }).join('') +
          overageOptions('storage') +
        '</div>',
      onMount: function (node) { wireOverage(node, 'storage'); },
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), primary('Save', function () {
        var v = (document.querySelector('input[name=sto]:checked') || {}).value, parts = [];
        if (v === 'g250') { TOPUP.storage += 250; TOPUP_COST.storage += 250 * t.stoOver; parts.push('+250 GB pack'); }
        parts.push(applyOverage('storage'));   /* the cap policy always applies, pack or not */
        closeModals(); U.toast('Storage · ' + parts.join(' · '), { kind: 'success' }); render(U.$('#view'));
      })] });
  }
  function nextTier() { var i = TIERS.findIndex(function (t) { return t.key === CUR; }); return TIERS[Math.min(TIERS.length - 1, i + 1)].key; }

  /* ---------- manage seats — a live list of the people holding each paid seat.
     Add = invite by email (Member/Max). Remove = revoke a person's seat.
     Everything renews on the 1st; at the plan cap you upgrade or pay per extra seat. */
  function manageSeats() {
    var t = BY[CUR], cap = t.seats;                 /* null = unlimited */
    var draft = SEATS.map(function (p) { return { name: p.name, email: p.email, type: p.type, you: p.you }; });
    var invite = { open: false, email: '', type: 'member' };
    var q = '';                                      /* seat search query (filters the list only) */

    function total() { return draft.length; }
    function cost() { return draft.reduce(function (s, p) { return s + SEAT_RATE[p.type]; }, 0); }
    function atCap() { return cap != null && total() >= cap; }
    function nameFromEmail(e) { var h = (e.split('@')[0] || '').replace(/[._-]+/g, ' ').trim(); return h ? h.replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : e; }

    function body() {
      var tot = total(), unlimited = cap == null;
      var pct = unlimited ? 8 : Math.min(100, tot / cap * 100);
      var over = !unlimited && tot > cap, near = !unlimited && !over && pct >= 90;
      var barCol = over ? 'var(--danger)' : near ? 'var(--warn)' : 'var(--text-strong)';
      var left = unlimited ? '∞' : Math.max(0, cap - tot);

      var head = '<div class="seat-cap">' +
          '<div class="seat-cap__head"><span class="seat-cap__l">Seats in use</span>' +
            '<span class="num seat-cap__n"' + (over ? ' style="color:var(--danger)"' : near ? ' style="color:var(--warn)"' : '') + '>' + tot + ' / ' + (unlimited ? 'Unlimited' : cap) + '</span></div>' +
          '<div class="usage-bar' + (over ? ' usage-bar--over' : '') + '"><div class="usage-bar__fill" style="width:' + pct + '%;background:' + barCol + '"></div></div>' +
          '<div class="seat-cap__foot mono">' + (unlimited ? 'No seat limit on ' + t.name : (over ? (tot - cap) + ' over your plan limit — billed as extra seats' : left + ' of ' + cap + ' seats available on ' + t.name)) + '</div>' +
        '</div>';

      /* at / over cap → prominent upgrade-or-pay banner */
      var banner = '';
      if (atCap()) {
        var np = nextTier(), upName = BY[np].name, upCap = BY[np].seats == null ? 'unlimited' : BY[np].seats + ' seats';
        banner = '<div class="seat-banner"><span class="seat-banner__i">' + icon('bolt', 15) + '</span>' +
          '<div class="col gap1"><span class="seat-banner__t">You’ve reached the ' + cap + '-seat limit on ' + t.name + '</span>' +
            '<span class="seat-banner__d">Upgrade to ' + upName + ' for ' + upCap + ', or keep adding seats beyond your plan at the same per-user rate.</span></div>' +
          '<button class="btn btn--sm btn--primary" data-seatupgrade>Upgrade plan</button></div>';
      }

      /* search over the seat list (does not affect counts / cost) */
      var search = '<div class="search seat-search">' + icon('search', 14) +
        '<input class="input" placeholder="Search seats by name or email" value="' + esc(q) + '" data-seatsearch></div>';

      /* one row per person = one paid seat; click the type pill to switch tier, × to revoke.
         The owner ("you") is always a Max user — that seat's type is locked. */
      var rows = draft.map(function (p, i) {
        var over2 = !unlimited && (i + 1) > cap;   /* this seat sits beyond the plan cap */
        var pill = p.you
          ? '<span class="seat-pill seat-pill--' + p.type + ' seat-pill--locked" title="Owners are always Max users">' + SEAT_NAME[p.type] + ' · $' + SEAT_RATE[p.type] + '</span>'
          : '<button class="seat-pill seat-pill--' + p.type + '" data-typetoggle="' + i + '" title="Switch seat type">' + SEAT_NAME[p.type] + ' · $' + SEAT_RATE[p.type] + '</button>';
        return '<div class="seat-person' + (over2 ? ' seat-person--extra' : '') + '" data-search="' + esc((p.name + ' ' + p.email).toLowerCase()) + '">' +
          U.avatar(p.name, { cls: 'avatar--sm' }) +
          '<div class="seat-person__id"><span class="seat-person__name">' + esc(p.name) +
            (p.you ? '<span class="seat-person__you">You</span>' : '') +
            (over2 ? '<span class="seat-person__extra">Extra seat</span>' : '') + '</span>' +
            '<span class="seat-person__email mono">' + esc(p.email) + '</span></div>' +
          pill +
          (p.you ? '<span class="seat-person__lock" title="Owner seat">' + icon('settings', 13) + '</span>'
                 : '<button class="seat-person__x" data-revoke="' + i + '" title="Revoke seat">' + icon('x', 14) + '</button>') +
        '</div>';
      }).join('') + '<div class="seat-empty" data-seatempty hidden>No seats match “<span data-seatq></span>”.</div>';

      /* invite-by-email row */
      var inviteBlock = invite.open
        ? '<div class="seat-invite">' +
            '<input class="input seat-invite__email" placeholder="name@company.com" value="' + esc(invite.email) + '" data-inviteemail>' +
            '<div class="seg seg--box seat-invite__seg" data-invitetype>' +
              SEAT_TYPES.map(function (s) { return '<button type="button" class="seg__item ' + (invite.type === s.key ? 'seg__item--active' : '') + '" data-itype="' + s.key + '">' + s.name + '</button>'; }).join('') +
            '</div>' +
            '<button class="btn btn--sm btn--primary" data-invitesend>Send invite</button>' +
            '<button class="btn btn--sm btn--ghost" data-invitecancel>' + icon('x', 13) + '</button>' +
          '</div>'
        : '<button class="seat-add" data-inviteopen>' + icon('plus', 14) + 'Invite teammate by email</button>';

      return '<p class="bill__lead">Each teammate holds one paid seat, billed monthly. Add a seat by inviting an email; remove a seat by revoking a person. Your plan allows up to <b>' + (cap == null ? 'unlimited' : cap) + '</b> seats.</p>' +
        head + banner + search +
        '<div class="seat-list">' + rows + '</div>' +
        inviteBlock +
        '<div class="seat-total"><span class="seat-total__l">Monthly seat cost</span><span class="num seat-total__v">' + money(cost()) + '</span></div>' +
        proExplain();
    }

    var m = U.modal({ eyebrow: 'SEATS', title: 'Manage seats', body: '<div data-seatwrap>' + body() + '</div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'),
        primary('Save changes', function () {
          SEATS = draft.map(function (p) { return { name: p.name, email: p.email, type: p.type, you: p.you }; });
          USE.seats = total();
          closeModals(); U.toast('Seats updated · ' + money(cost()) + '/mo', { kind: 'success' }); render(U.$('#view'));
        })] });
    if (m && m.node) m.node.classList.add('modal--seats');

    function redraw() { var w2 = U.$('[data-seatwrap]', m.node); if (w2) { w2.innerHTML = body(); wireBody(); } }
    function applyFilter() {
      var query = q.trim().toLowerCase(), shown = 0;
      U.$$('.seat-person', m.node).forEach(function (row) {
        var hit = !query || (row.getAttribute('data-search') || '').indexOf(query) > -1;
        row.style.display = hit ? '' : 'none'; if (hit) shown++;
      });
      var empty = U.$('[data-seatempty]', m.node); if (empty) { empty.hidden = !(query && shown === 0); var qs = U.$('[data-seatq]', m.node); if (qs) qs.textContent = q.trim(); }
    }
    function wireBody() {
      /* live search — filter in place (no redraw) so the input keeps focus */
      var sb = U.$('[data-seatsearch]', m.node); if (sb) sb.addEventListener('input', function () { q = this.value; applyFilter(); });
      /* revoke a person's seat */
      U.$$('[data-revoke]', m.node).forEach(function (b) { b.addEventListener('click', function () {
        var i = parseInt(this.getAttribute('data-revoke'), 10); draft.splice(i, 1); redraw();
      }); });
      /* toggle a person's seat type (Member <-> Max) */
      U.$$('[data-typetoggle]', m.node).forEach(function (b) { b.addEventListener('click', function () {
        var i = parseInt(this.getAttribute('data-typetoggle'), 10); draft[i].type = draft[i].type === 'member' ? 'max' : 'member'; redraw();
      }); });
      /* open the invite form */
      var io = U.$('[data-inviteopen]', m.node); if (io) io.addEventListener('click', function () { invite.open = true; redraw(); var f = U.$('[data-inviteemail]', m.node); if (f) f.focus(); });
      var ic = U.$('[data-invitecancel]', m.node); if (ic) ic.addEventListener('click', function () { invite.open = false; invite.email = ''; redraw(); });
      var ie = U.$('[data-inviteemail]', m.node); if (ie) ie.addEventListener('input', function () { invite.email = this.value; });
      U.$$('[data-invitetype] [data-itype]', m.node).forEach(function (b) { b.addEventListener('click', function () {
        invite.type = this.getAttribute('data-itype');
        U.$$('[data-invitetype] [data-itype]', m.node).forEach(function (x) { x.classList.toggle('seg__item--active', x === b); });
      }); });
      var isend = U.$('[data-invitesend]', m.node); if (isend) isend.addEventListener('click', function () {
        var email = (invite.email || '').trim();
        if (!/.+@.+\..+/.test(email)) { U.toast('Enter a valid email address', { kind: 'danger' }); return; }
        if (draft.some(function (p) { return p.email.toLowerCase() === email.toLowerCase(); })) { U.toast('That person already has a seat', { kind: 'accent' }); return; }
        var rate = SEAT_RATE[invite.type];
        draft.push({ name: nameFromEmail(email), email: email, type: invite.type });
        if (atCap()) U.toast('Added beyond your plan limit — extra seat, ' + proHint(rate), { kind: 'accent' });
        else U.toast(nameFromEmail(email).split(' ')[0] + ' invited · ' + proHint(rate), { kind: 'success' });
        invite.open = false; invite.email = ''; invite.type = 'member'; redraw();
      });
      /* at-cap upgrade path */
      var up = U.$('[data-seatupgrade]', m.node); if (up) up.addEventListener('click', function () { closeModals(); comparePlans(); });
      applyFilter();   /* re-apply the active query after any redraw */
    }
    wireBody();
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
