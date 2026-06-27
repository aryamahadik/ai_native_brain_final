/* PAGES — Notion-grade docs. Subnav = doc tree; main = rendered document. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var PG = { sel: 'runbook' };
  var TREE = [
    { id: 'runbook', icon: 'file', label: 'Checkout incident runbook', depth: 0 },
    { id: 'postmortem', icon: 'file', label: 'Q3 postmortem', depth: 1 },
    { id: 'standards', icon: 'file', label: 'Engineering standards', depth: 0 },
    { id: 'terms', icon: 'file', label: 'Standard contract terms v4', depth: 1 },
    { id: 'onboarding', icon: 'file', label: 'Team onboarding', depth: 0 }
  ];
  var DOCS = {
    runbook: { title: 'Checkout incident runbook', icon: '🚨', crumb: 'Engineering / Runbooks', by: 'ng', when: '2h', blocks: [
      ['p', 'This runbook covers the first 30 minutes of a checkout reliability incident. It is linked to the live initiative, so signals captured here route automatically.'],
      ['callout', '⚠️', 'If failure rate exceeds 2% for 5 minutes, page the on-call and open an initiative in the Act phase.'],
      ['h2', 'First responders'],
      ['check', 'Confirm the spike in the Throughput dashboard', true], ['check', 'Check coupon validator p99 in Datadog', true], ['check', 'Verify Stripe webhook retry rate', false], ['check', 'Post status in #checkout-incident', false],
      ['h2', 'Known causes'],
      ['cols', [['Most likely', 'Coupon validator cold-starts under burst load. Edge-caching the rule set mitigates it.'], ['Watch for', 'Tax API jitter cascading into the payment step on mobile.']]],
      ['quote', 'A break never reaches Done with an open child — the schedule re-verifies first.'],
      ['toggle', 'Escalation contacts', 'On-call rotation in PagerDuty · #checkout-incident · eng-leads@acme.co. Sev-1 pages the VP after 20 minutes.'],
      ['divider'],
      ['p', 'See the linked Validate graph for grounded correlations between this incident and its root causes.']
    ] },
    terms: { title: 'Standard contract terms v4', icon: '📄', crumb: 'Legal / Templates', by: 'al', when: '5d', blocks: [
      ['h2', 'Liability'], ['p', 'Provider liability shall not be capped below the fees paid in the preceding twelve (12) months. Any vendor MSA capping below this floor must be flagged.'],
      ['callout', '🔎', 'Atmos cross-references every vendor contract against this document during diligence.'],
      ['h2', 'Data processing'], ['p', 'All sub-processors must be disclosed with a 30-day notice window for changes.'],
      ['toggle', 'Revision history', 'v4 added the 12-month liability floor (was 3 months in v3). Approved by Legal on 12 May.']
    ] }
  };

  function doc(id) { return DOCS[id] || DOCS.runbook; }
  function render(root) {
    var d = doc(PG.sel);
    root.innerHTML =
      '<div class="view__pad" style="padding-top:18px">' +
        '<div class="doc fade-in"><div class="row gap2" style="margin-bottom:22px"><span class="mono faint" style="font-size:var(--t-xs)">' + esc(d.crumb) + '</span><span class="grow"></span>' +
          '<span class="status" style="font-size:var(--t-xs)">' + U.avatar(S.member(d.by).name, { cls: 'avatar--sm' }) + 'edited ' + esc(d.when) + ' ago</span>' +
          '<button class="btn btn--sm btn--ghost" data-share>' + w.icon('users', 14) + 'Share</button><button class="btn btn--icon btn--ghost btn--sm">' + w.icon('dots', 15) + '</button></div>' +
          '<div class="doc__icon">' + (d.icon || '📄') + '</div>' +
          '<h1>' + esc(d.title) + '</h1>' +
          '<div class="row gap2" style="margin:8px 0 24px"><a class="chip chip--mono" href="#/initiatives/i1">' + w.icon('link', 11) + 'LINKED · PROMO-CODE FAILURES</a><span class="chip chip--mono">' + d.blocks.length + ' BLOCKS</span></div>' +
          d.blocks.map(blockHtml).join('') +
          '<div class="doc__row" style="margin-top:10px"><div class="row gap2 faint" style="font-size:var(--t-sm);cursor:text"><span style="opacity:.6">' + w.icon('plus', 14) + '</span>Type / for blocks, or just write…</div></div>' +
        '</div></div>';
    U.$$('[data-cb]', root).forEach(function (c) { c.addEventListener('click', function () { var ck = this.querySelector('.check'); var on = ck.classList.toggle('check--on'); ck.innerHTML = on ? w.icon('check', 11) : ''; this.querySelector('.doc__cbtext').style.cssText = on ? 'color:var(--text-3);text-decoration:line-through' : ''; }); });
    U.$('[data-share]', root) && U.$('[data-share]', root).addEventListener('click', function () { U.toast('Share & permissions (prototype)'); });
  }
  function wrap(inner) { return '<div class="doc__row"><span class="doc__handle">' + w.icon('dots', 14) + '</span>' + inner + '</div>'; }
  function blockHtml(b) {
    if (b[0] === 'h2') return wrap('<h2>' + esc(b[1]) + '</h2>');
    if (b[0] === 'callout') return wrap('<div class="callout"><span class="callout__i">' + b[1] + '</span><span>' + esc(b[2]) + '</span></div>');
    if (b[0] === 'quote') return wrap('<div class="doc__quote">' + esc(b[1]) + '</div>');
    if (b[0] === 'divider') return '<hr class="doc__divider">';
    if (b[0] === 'toggle') return wrap('<details class="doc__toggle"><summary>' + w.icon('chevRight', 14) + esc(b[1]) + '</summary><div class="doc__inner">' + esc(b[2]) + '</div></details>');
    if (b[0] === 'cols') return '<div class="doc__cols">' + b[1].map(function (c) { return '<div><div class="strong" style="font-size:var(--t-sm);margin-bottom:4px">' + esc(c[0]) + '</div><p style="font-size:var(--t-body);margin:0;color:var(--text-2)">' + esc(c[1]) + '</p></div>'; }).join('') + '</div>';
    if (b[0] === 'check') return wrap('<div class="doc__cb" data-cb style="cursor:pointer"><span class="check ' + (b[2] ? 'check--on' : '') + '" style="margin-top:3px">' + (b[2] ? w.icon('check', 11) : '') + '</span><span class="doc__cbtext" style="' + (b[2] ? 'color:var(--text-3);text-decoration:line-through' : '') + '">' + esc(b[1]) + '</span></div>');
    return wrap('<p>' + esc(b[1]) + '</p>');
  }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.pages = function (el) {
    el.innerHTML = U.subnavShell({ sub: 'WORKSPACE', title: 'Pages',
      actions: '<button class="btn btn--icon btn--ghost btn--sm" title="New page">' + w.icon('plus', 15) + '</button>',
      body: '<div class="search" style="margin:4px 4px 8px"><span style="position:absolute;left:9px;top:8px;color:var(--text-3)">' + w.icon('search', 13) + '</span><input class="input" placeholder="Search pages…" style="height:30px;padding-left:28px"></div>' +
        TREE.map(function (t) { return '<div class="doctree__item ' + (PG.sel === t.id ? 'doctree__item--active' : '') + '" data-doc="' + t.id + '" style="margin-left:' + (t.depth * 14) + 'px">' + w.icon(t.depth ? 'file' : 'file', 14) + '<span class="subitem__t">' + esc(t.label) + '</span></div>'; }).join('') });
    U.$$('[data-doc]', el).forEach(function (b) { b.addEventListener('click', function () { PG.sel = this.getAttribute('data-doc'); w.VIEWS.pages(U.$('#view')); U.$$('.doctree__item', el).forEach(function (s) { s.classList.toggle('doctree__item--active', s.getAttribute('data-doc') === PG.sel); }); }); });
  };
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.pages = render;
})(window);
