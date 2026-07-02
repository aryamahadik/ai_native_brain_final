/* HELP & DOCS — a real documentation experience.
   Three columns: nav tree (subnav) → article with rich blocks → "on this page" rail.
   Block renderer supports headings (anchored), prose w/ inline code, callouts,
   code blocks (copy + light highlight), steps, API param tables, lists, cols, quotes. */
(function (w) {
  var U = w.UI, esc = U.esc;
  var HT = { sel: 'introduction', q: '' };

  /* ── content model ──────────────────────────────────────────── */
  var CATS = [
    { id: 'start', icon: 'rocket', label: 'Getting started', items: ['introduction', 'quickstart'] },
    { id: 'concepts', icon: 'target', label: 'Core concepts', items: ['workflow', 'confidence', 'hypotheses'] },
    { id: 'sources', icon: 'layers', label: 'Sources & data', items: ['connecting', 'sync'] },
    { id: 'api', icon: 'bolt', label: 'API & webhooks', items: ['auth', 'initiatives-api', 'webhooks'] },
    { id: 'billing', icon: 'card', label: 'Billing', items: ['usage'] }
  ];

  var DOCS = {
    introduction: { cat: 'Getting started', title: 'Introduction', updated: 'Jun 24', read: '4 min',
      lede: 'Atmos turns the raw signal from your tools into grounded, decision-ready initiatives. This is the map of how the pieces fit together.',
      blocks: [
        ['p', 'Atmos connects to the places your customers, your data, and your team already talk — support tickets, calls, scrapes, warehouses — and clusters that noise into candidate **problems**. Each problem becomes an initiative you can move through a single, opinionated workflow until it is ready to act on.'],
        ['callout', 'accent', 'New here? The fastest path is the [[quickstart|Quickstart]] — connect one source and watch your first initiative form in under five minutes.'],
        ['h2', 'How it fits together'],
        ['p', 'Three layers do the work. Sources bring signal in, the workflow grounds it, and the API lets you wire the result into the rest of your stack.'],
        ['steps', [
          ['Connect a source', 'Point Atmos at a tool or dataset. Signals start flowing within minutes — see [[connecting|Connecting a source]].'],
          ['Let it cluster', 'Incoming signals are grouped into candidate initiatives. Open one to begin grounding it.'],
          ['Run the workflow', 'Move the initiative through Identify → Validate → Decide → Act. Confidence rises as evidence accumulates.'],
          ['Act with confidence', 'At a confidence of 0.70 the initiative turns decision-ready and routes into Act.']
        ]],
        ['h2', 'Core concepts'],
        ['cols', [
          ['Initiative', 'The unit of work in Atmos — a candidate problem moving through the IVDA workflow toward a decision.'],
          ['Signal', 'A single piece of evidence (a ticket, a call moment, a row) attached to one or more initiatives.'],
          ['Confidence', 'A grounding score from 0 to 1 across an initiative’s hypotheses. Decision-ready at ≥ 0.70.'],
          ['Hypothesis', 'A proposed explanation for the problem, anchored once evidence supports it.']
        ]],
        ['h2', 'Where to go next'],
        ['list', [
          'Read [[workflow|The IVDA workflow]] to understand each phase.',
          'Learn what the [[confidence|confidence score]] actually measures.',
          'Wire Atmos into your stack with the [[auth|API]].'
        ]]
      ] },

    quickstart: { cat: 'Getting started', title: 'Quickstart', updated: 'Jun 24', read: '5 min',
      lede: 'Connect a source, watch an initiative form, and ground it to decision-ready — end to end, in about five minutes.',
      blocks: [
        ['callout', 'info', 'You’ll need a workspace and at least one connectable tool. No API key is required for this walkthrough.'],
        ['h2', 'Connect your first source'],
        ['steps', [
          ['Open Sources', 'From the sidebar, go to Data → Sources and choose Add source.'],
          ['Pick a connector', 'Select a tool (e.g. Zendesk) or paste a URL pattern for a web scrape.'],
          ['Authorize & schedule', 'Grant access and set a sync schedule. The first sync starts immediately.']
        ]],
        ['h2', 'Watch an initiative form'],
        ['p', 'As signals land, Atmos clusters them. Within a minute or two you’ll see candidate initiatives appear under **Initiatives** with a starting confidence score.'],
        ['callout', 'tip', 'Sort by confidence to find the initiatives closest to decision-ready first.'],
        ['h2', 'Ground it to decision-ready'],
        ['steps', [
          ['Identify', 'Confirm the cluster is a real problem and not noise.'],
          ['Validate', 'Anchor the hypothesis you believe explains it; supporting and counter-evidence tables fill in.'],
          ['Decide', 'Review the generated solution candidates and pick one.'],
          ['Act', 'Atmos opens the work in the Act cockpit once confidence clears 0.70.']
        ]],
        ['p', 'That’s the full loop. Everything after this is depth — read [[workflow|the workflow]] next.']
      ] },

    workflow: { cat: 'Core concepts', title: 'The IVDA workflow', updated: 'Jun 20', read: '6 min',
      lede: 'Every initiative moves through four phases — Identify, Validate, Decide, Act. The workflow is opinionated on purpose: it forces grounding before action.',
      blocks: [
        ['h2', 'Identify'],
        ['p', 'Atmos clusters incoming signals into a candidate problem. In Identify you confirm the cluster is real — checking severity, frequency, trend, and the first-to-last span of the signal.'],
        ['h2', 'Validate'],
        ['p', 'You propose hypotheses and anchor the one you believe explains the problem. Each hypothesis accumulates **supporting** and **counter** evidence, drawn as correlation tables. Correlations are many-to-many — one correlation can back several hypotheses and is tagged `SHARED ×N` where it repeats.'],
        ['callout', 'info', 'Only an anchored hypothesis drives the solution candidates generated in Decide.'],
        ['h2', 'Decide'],
        ['p', 'Atmos generates solution candidates from the anchored hypothesis. Each candidate carries attached signals, an impact estimate, and the tasks it would create in Act.'],
        ['h2', 'Act'],
        ['p', 'The chosen solution opens in the Act cockpit — a ticket panel beside a Gantt with a full color-state machine. A break never reaches Done with an open child; the schedule re-verifies first.'],
        ['quote', 'Grounding before action. The workflow refuses to let an ungrounded initiative reach Act.']
      ] },

    confidence: { cat: 'Core concepts', title: 'Confidence scoring', updated: 'Jun 18', read: '4 min',
      lede: 'Confidence is a single number from 0 to 1 that tells you how grounded an initiative is. It turns decision-ready at 0.70.',
      blocks: [
        ['p', 'The score is a weighted roll-up across an initiative’s hypotheses and their evidence. It is deliberately conservative — it rises only when independent signals agree.'],
        ['h2', 'What goes into it'],
        ['p', 'Five factors are scored out of 10 and combined:'],
        ['params', [
          ['signal_volume', 'factor', false, 'How much evidence is attached. More independent signals raise the floor.'],
          ['cross_tool', 'factor', false, 'Whether the same finding shows up across different sources.'],
          ['temporal', 'factor', false, 'Whether evidence aligns in time with the problem.'],
          ['entity', 'factor', false, 'How well signals ground to real entities (accounts, regions, builds).'],
          ['counter', 'factor', false, 'Counter-evidence pulls the score down — by design.']
        ]],
        ['callout', 'accent', 'At a confidence of **0.70** the initiative turns orange and is marked decision-ready. Below that, Act stays locked.'],
        ['h2', 'Reading the gauge'],
        ['p', 'The half-gauge in an initiative’s rail shows the base score plus any boost from a strongly anchored hypothesis. A grey arc is exploratory; an orange arc is decision-ready.']
      ] },

    hypotheses: { cat: 'Core concepts', title: 'Hypotheses & evidence', updated: 'Jun 18', read: '5 min',
      lede: 'A hypothesis is a proposed explanation for a problem. Evidence either supports it or argues against it — and the same correlation can do both across different hypotheses.',
      blocks: [
        ['h2', 'Anchoring'],
        ['p', 'In Validate you anchor the hypothesis you believe explains the problem. Anchoring is a commitment: it drives the solution candidates in Decide and weights the confidence roll-up.'],
        ['h2', 'Supporting vs counter evidence'],
        ['p', 'Each hypothesis page shows two correlation tables — supporting and counter. A correlation can appear under several hypotheses; where it does, it’s tagged `SHARED ×N` so you never double-count it.'],
        ['callout', 'tip', 'A strong hypothesis isn’t the one with the most supporting evidence — it’s the one whose counter-evidence is weakest.'],
        ['h2', 'Worth verdicts'],
        ['p', 'Attached signals carry a worth verdict — worth-it, maybe, neutral, or not-worth-it — and a relation: aligns, contradicts, or related. The verdict colors the signal card so you can scan a page and see where the weight sits.']
      ] },

    connecting: { cat: 'Sources & data', title: 'Connecting a source', updated: 'Jun 15', read: '4 min',
      lede: 'Sources are how signal enters Atmos. Connect a tool, a warehouse, or a web scrape, set a schedule, and let it sync.',
      blocks: [
        ['h2', 'Connector types'],
        ['list', [
          '**Tools** — support desks, call platforms, product analytics (OAuth).',
          '**Warehouses** — Postgres, BigQuery, Snowflake (read-only credentials).',
          '**Web scrapes** — a URL pattern plus a crawl schedule.'
        ]],
        ['h2', 'Add a web scrape'],
        ['steps', [
          ['Define the pattern', 'Give a URL pattern, e.g. a docs site or a review page.'],
          ['Set a schedule', 'Hourly, daily, or weekly. The first run starts on save.'],
          ['Map fields', 'Tell Atmos which parts of the page become signal fields.']
        ]],
        ['callout', 'info', 'Once connected, the source runs the sync lifecycle on every schedule tick — see [[sync|the sync lifecycle]].']
      ] },

    sync: { cat: 'Sources & data', title: 'The sync lifecycle', updated: 'Jun 15', read: '3 min',
      lede: 'Every sync moves through five deterministic stages. You can watch any source progress through them in real time.',
      blocks: [
        ['p', 'The lifecycle is the same for every connector, so a stuck sync is always diagnosable by which stage it’s in.'],
        ['steps', [
          ['Queued', 'The sync is scheduled and waiting for a worker.'],
          ['Extracting', 'Raw records are pulled from the source.'],
          ['Transforming', 'Records are normalized into Atmos signal fields.'],
          ['Loading', 'Signals are written and attached to candidate initiatives.'],
          ['Synced', 'The run is complete; the next run is scheduled.']
        ]],
        ['callout', 'warn', 'A sync stuck in **Extracting** usually means an auth token expired. Re-authorize the source to clear it.']
      ] },

    auth: { cat: 'API & webhooks', title: 'Authentication', updated: 'Jun 22', read: '3 min',
      lede: 'The Atmos API uses bearer tokens. Create a key in Settings, pass it as an Authorization header, and you’re in.',
      blocks: [
        ['h2', 'Create a key'],
        ['p', 'Go to **Settings → API keys** and create a key. Live keys are prefixed `atmos_live_`; test keys are prefixed `atmos_test_`. Treat them like passwords — they’re shown once.'],
        ['h2', 'Make a request'],
        ['p', 'Pass the key as a bearer token on every request. All endpoints are under `https://api.atmos.io/v1`.'],
        ['code', 'bash', 'curl https://api.atmos.io/v1/initiatives \\\n  -H "Authorization: Bearer atmos_live_xxx" \\\n  -H "Content-Type: application/json"'],
        ['callout', 'warn', 'Never embed a live key in client-side code. Use a server-side proxy or a test key for anything that ships to a browser.'],
        ['h2', 'A successful response'],
        ['code', 'json', '{\n  "object": "list",\n  "data": [\n    { "id": "init_8fK2", "title": "Promo-code failures", "confidence": 0.74 }\n  ],\n  "has_more": false\n}']
      ] },

    'initiatives-api': { cat: 'API & webhooks', title: 'Initiatives API', updated: 'Jun 22', read: '5 min',
      lede: 'Read, filter, and create initiatives programmatically. Every field you see in the app is available over the API.',
      blocks: [
        ['h2', 'List initiatives'],
        ['code', 'http', 'GET /v1/initiatives'],
        ['p', 'Returns a paginated list. Filter with the query parameters below.'],
        ['params', [
          ['phase', 'string', false, 'One of identify, validate, decide, act. Filters by current phase.'],
          ['min_confidence', 'number', false, 'Only return initiatives at or above this confidence (0–1).'],
          ['limit', 'integer', false, 'Page size, 1–100. Defaults to 25.'],
          ['starting_after', 'string', false, 'Cursor — the id of the last object on the previous page.']
        ]],
        ['h2', 'Create an initiative'],
        ['code', 'http', 'POST /v1/initiatives'],
        ['params', [
          ['title', 'string', true, 'Human-readable name for the initiative.'],
          ['source_id', 'string', true, 'The source whose signals seed this initiative.'],
          ['hypothesis', 'string', false, 'An optional starting hypothesis to anchor.']
        ]],
        ['code', 'bash', 'curl https://api.atmos.io/v1/initiatives \\\n  -H "Authorization: Bearer atmos_live_xxx" \\\n  -d title="Checkout latency spike" \\\n  -d source_id="src_92a"'],
        ['callout', 'info', 'Creating an initiative over the API starts it in **Identify** — the same as one Atmos clusters on its own.']
      ] },

    webhooks: { cat: 'API & webhooks', title: 'Webhooks', updated: 'Jun 22', read: '4 min',
      lede: 'Subscribe to events and Atmos will POST them to your endpoint as they happen — no polling required.',
      blocks: [
        ['h2', 'Events'],
        ['params', [
          ['initiative.created', 'event', false, 'A new initiative was clustered or created via the API.'],
          ['initiative.decision_ready', 'event', false, 'An initiative crossed confidence 0.70.'],
          ['source.sync_failed', 'event', false, 'A source sync errored mid-lifecycle.']
        ]],
        ['h2', 'The payload'],
        ['code', 'json', '{\n  "id": "evt_3kQ",\n  "type": "initiative.decision_ready",\n  "data": {\n    "id": "init_8fK2",\n    "confidence": 0.71\n  }\n}'],
        ['h2', 'Verify the signature'],
        ['p', 'Every delivery is signed with your endpoint’s secret in the `Atmos-Signature` header. Compute an HMAC-SHA256 of the raw body and compare — reject anything that doesn’t match.'],
        ['callout', 'warn', 'Always verify the signature before trusting a webhook. An unverified endpoint is a spoofing risk.']
      ] },

    usage: { cat: 'Billing', title: 'Seats & usage', updated: 'Jun 10', read: '3 min',
      lede: 'Plans are priced on two things: how many people use Atmos, and how much signal flows through it.',
      blocks: [
        ['h2', 'What counts'],
        ['list', [
          '**Seats** — each member with workspace access.',
          '**Signal volume** — total signals ingested across all sources per cycle.'
        ]],
        ['p', 'Both meters live in **Billing → Usage this cycle**. Bars stay neutral until you cross 80% of an allowance, then turn amber.'],
        ['callout', 'tip', 'Pause low-value sources before a renewal to keep signal volume under your plan’s ceiling.'],
        ['p', 'Need a custom volume or SSO? [[#|Contact sales]] from the Billing page.']
      ] }
  };

  /* flat order for prev/next */
  var ORDER = CATS.reduce(function (a, c) { return a.concat(c.items); }, []);
  function doc(id) { return DOCS[id] || DOCS.introduction; }
  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''); }

  /* ── inline + block rendering ──────────────────────────────── */
  function inline(s) {
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, function (_, c) { return '<code class="dx-ic">' + c + '</code>'; });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, function (_, id, lbl) { return '<a class="dx-xref" data-go="' + esc(id) + '">' + lbl + '</a>'; });
    return s;
  }
  var KW = /\b(curl|const|let|var|function|return|await|async|import|from|export|new|if|else|true|false|null|GET|POST|PUT|DELETE|Bearer)\b/;
  function highlight(code) {
    var re = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(#[^\n]*|\/\/[^\n]*)|\b(curl|const|let|var|function|return|await|async|import|from|export|new|if|else|true|false|null|GET|POST|PUT|DELETE|Bearer)\b|\b(\d+(?:\.\d+)?)\b/g;
    var out = '', last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      var cls = m[1] ? 'tok-s' : m[2] ? 'tok-c' : m[3] ? 'tok-k' : 'tok-n';
      out += '<span class="' + cls + '">' + esc(m[0]) + '</span>';
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }
  function blockHtml(b) {
    var t = b[0];
    if (t === 'h2') return '<h2 id="' + slug(b[1]) + '">' + esc(b[1]) + '<span class="dx-anchor" data-anchor="' + slug(b[1]) + '">' + w.icon('link', 13) + '</span></h2>';
    if (t === 'h3') return '<h3>' + esc(b[1]) + '</h3>';
    if (t === 'p') return '<p>' + inline(b[1]) + '</p>';
    if (t === 'quote') return '<div class="doc__quote">' + inline(b[1]) + '</div>';
    if (t === 'list') return '<ul class="dx-list">' + b[1].map(function (i) { return '<li>' + inline(i) + '</li>'; }).join('') + '</ul>';
    if (t === 'cols') return '<div class="doc__cols">' + b[1].map(function (c) { return '<div><div class="strong" style="font-size:var(--t-sm);margin-bottom:4px">' + esc(c[0]) + '</div><p style="font-size:var(--t-body);margin:0;color:var(--text-2);line-height:1.6">' + inline(c[1]) + '</p></div>'; }).join('') + '</div>';
    if (t === 'callout') {
      var kinds = { info: ['ℹ️', ''], tip: ['💡', ''], warn: ['⚠️', ' style="background:var(--warn-weak);border-color:color-mix(in srgb,var(--warn) 30%,transparent)"'], accent: ['◆', ' style="background:var(--accent-weak);border-color:var(--accent-line)"'] };
      var k = kinds[b[1]] || kinds.info;
      return '<div class="callout"' + k[1] + '><span class="callout__i">' + k[0] + '</span><span>' + inline(b[2]) + '</span></div>';
    }
    if (t === 'steps') return '<div class="dx-steps">' + b[1].map(function (s) { return '<div class="dx-step"><div class="dx-step__t">' + inline(s[0]) + '</div><div class="dx-step__d">' + inline(s[1]) + '</div></div>'; }).join('') + '</div>';
    if (t === 'params') return '<table class="dx-params"><thead><tr><th style="width:36%">Field</th><th>Description</th></tr></thead><tbody>' +
      b[1].map(function (p) { return '<tr><td><span class="dx-pname">' + esc(p[0]) + '</span>' + (p[2] ? '<span class="dx-req">required</span>' : '') + '<span class="dx-ptype">' + esc(p[1]) + '</span></td><td>' + inline(p[3]) + '</td></tr>'; }).join('') + '</tbody></table>';
    if (t === 'code') return '<div class="dx-code"><div class="dx-code__bar"><span class="dx-code__lang">' + esc(b[1]) + '</span><button class="dx-code__copy" data-copy>' + w.icon('copy', 12) + 'Copy</button></div><pre><code>' + highlight(b[2]) + '</code></pre></div>';
    return '';
  }

  /* ── view ───────────────────────────────────────────────────── */
  function render(root) {
    var d = doc(HT.sel);
    var heads = d.blocks.filter(function (b) { return b[0] === 'h2'; }).map(function (b) { return { id: slug(b[1]), label: b[1] }; });
    var idx = ORDER.indexOf(HT.sel);
    var prev = idx > 0 ? doc(ORDER[idx - 1]) : null, prevId = idx > 0 ? ORDER[idx - 1] : null;
    var next = idx < ORDER.length - 1 ? doc(ORDER[idx + 1]) : null, nextId = idx < ORDER.length - 1 ? ORDER[idx + 1] : null;

    root.innerHTML =
      '<div class="view__pad view__pad--wide" style="padding-top:20px">' +
        '<div class="dx-grid">' +
          '<article class="dx fade-in">' +
            '<div class="dx-bc"><span class="dx-bc__c">Docs</span><span class="dx-bc__sep">' + w.icon('chevRight', 11) + '</span><span class="dx-bc__c">' + esc(d.cat) + '</span></div>' +
            '<h1>' + esc(d.title) + '</h1>' +
            '<p class="dx-lede">' + inline(d.lede) + '</p>' +
            '<div class="dx-meta"><span class="row">' + w.icon('clock', 12) + esc(d.read) + ' read</span><span class="row">' + w.icon('refresh', 12) + 'Updated ' + esc(d.updated) + '</span></div>' +
            d.blocks.map(blockHtml).join('') +
            '<div class="dx-helpful"><span>Was this page helpful?</span>' +
              '<button class="btn btn--sm" data-help="1">' + w.icon('check', 13) + 'Yes</button>' +
              '<button class="btn btn--sm" data-help="0">No</button></div>' +
            '<div class="dx-pager">' +
              (prev ? '<div class="dx-pagecard" data-go="' + prevId + '"><span class="dx-pagecard__l">' + w.icon('chevLeft', 11) + 'Previous</span><span class="dx-pagecard__t">' + esc(prev.title) + '</span></div>' : '<span></span>') +
              (next ? '<div class="dx-pagecard dx-pagecard--next" data-go="' + nextId + '"><span class="dx-pagecard__l">Next' + w.icon('chevRight', 11) + '</span><span class="dx-pagecard__t">' + esc(next.title) + '</span></div>' : '<span></span>') +
            '</div>' +
          '</article>' +

          '<aside class="dx-rail">' +
            (heads.length ? '<div class="dx-toc"><div class="dx-toc__h">On this page</div>' +
              heads.map(function (h) { return '<a data-toc="' + h.id + '">' + esc(h.label) + '</a>'; }).join('') + '</div>' : '') +
            '<div class="drail__card"><div class="strong" style="margin-bottom:4px">Still stuck?</div>' +
              '<p class="faint" style="font-size:var(--t-xs);margin-bottom:12px;line-height:1.5">Ask Atmos, or reach a human — we reply in under an hour.</p>' +
              '<button class="btn btn--accent btn--pill" data-ask style="width:100%;justify-content:center">' + w.icon('spark', 14) + 'Ask Atmos</button>' +
              '<button class="btn btn--pill" data-contact style="width:100%;justify-content:center;margin-top:8px">Contact support</button></div>' +
          '</aside>' +
        '</div>' +
      '</div>';

    wireDoc(root);
    wireToc(root, heads);
  }

  function go(id) { HT.sel = id; var v = U.$('#view'); render(v); var main = v.closest('.main') || U.$('.main'); if (main) main.scrollTop = 0; refreshSub(); }

  function wireDoc(root) {
    U.$$('[data-go]', root).forEach(function (n) { n.addEventListener('click', function () { var id = this.getAttribute('data-go'); if (DOCS[id]) go(id); else U.toast('Coming soon'); }); });
    U.$$('[data-copy]', root).forEach(function (b) { b.addEventListener('click', function () {
      var code = this.closest('.dx-code').querySelector('code').innerText;
      try { navigator.clipboard.writeText(code); } catch (e) {}
      var self = this; self.innerHTML = w.icon('check', 12) + 'Copied'; setTimeout(function () { self.innerHTML = w.icon('copy', 12) + 'Copy'; }, 1400);
    }); });
    U.$$('[data-anchor]', root).forEach(function (a) { a.addEventListener('click', function () { var el = U.$('#' + this.getAttribute('data-anchor'), root); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); });
    U.$$('[data-help]', root).forEach(function (b) { b.addEventListener('click', function () { U.toast(this.getAttribute('data-help') === '1' ? 'Thanks — glad it helped.' : 'Thanks — we’ll improve this page.', { kind: 'accent' }); }); });
    var ask = U.$('[data-ask]', root); if (ask) ask.addEventListener('click', function () { location.hash = '#/chat'; });
    var ct = U.$('[data-contact]', root); if (ct) ct.addEventListener('click', function () { U.toast('Support chat opened'); });
  }

  /* scroll-spy for the on-this-page rail */
  var SCROLL_EL = null, SCROLL_FN = null;
  function wireToc(root, heads) {
    var main = root.closest('.main') || U.$('.main');
    if (SCROLL_EL && SCROLL_FN) { SCROLL_EL.removeEventListener('scroll', SCROLL_FN); }
    if (!main || !heads.length) { SCROLL_EL = null; SCROLL_FN = null; return; }
    var links = U.$$('.dx-toc a', root);
    links.forEach(function (a) { a.addEventListener('click', function () { var el = U.$('#' + this.getAttribute('data-toc'), root); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); });
    function spy() {
      if (!root.isConnected) { main.removeEventListener('scroll', SCROLL_FN); return; }
      var mt = main.getBoundingClientRect().top, cur = heads[0].id;
      heads.forEach(function (h) { var el = U.$('#' + h.id, root); if (el && el.getBoundingClientRect().top - mt <= 110) cur = h.id; });
      links.forEach(function (a) { a.classList.toggle('dx-toc--on', a.getAttribute('data-toc') === cur); });
    }
    SCROLL_EL = main; SCROLL_FN = function () { window.requestAnimationFrame(spy); };
    main.addEventListener('scroll', SCROLL_FN); spy();
  }

  function refreshSub() { var el = U.$('#subnav'); if (el && w.SUBNAV.help) w.SUBNAV.help(el); }

  /* ── subnav: docs nav tree + search ─────────────────────────── */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.help = function (el) {
    var q = HT.q.trim().toLowerCase();
    function match(id) { var d = DOCS[id]; return !q || (d.title + ' ' + d.lede).toLowerCase().indexOf(q) > -1; }
    var tree = CATS.map(function (c) {
      var items = c.items.filter(match);
      if (!items.length) return '';
      return '<div class="dx-nav__cat">' + w.icon(c.icon, 13) + c.label + '<span class="tab__count" style="margin-left:auto">' + items.length + '</span></div>' +
        items.map(function (id) { var d = DOCS[id]; return U.subItem({ icon: 'file', label: d.title, active: HT.sel === id, attr: ' data-doc="' + id + '"' }); }).join('');
    }).join('');
    if (!tree) tree = '<div class="empty" style="padding:24px 8px"><p class="faint" style="font-size:var(--t-sm)">No pages match “' + esc(HT.q) + '”.</p></div>';

    el.innerHTML = U.subnavShell({ sub: 'DOCUMENTATION', title: 'Help & docs',
      body: '<div class="search" style="margin:4px 4px 6px;position:relative"><span style="position:absolute;left:9px;top:8px;color:var(--text-3)">' + w.icon('search', 13) + '</span><input class="input" data-q placeholder="Search docs…" value="' + esc(HT.q) + '" style="height:30px;padding-left:28px"></div>' + tree });

    var qi = U.$('[data-q]', el);
    if (qi) qi.addEventListener('input', function () { HT.q = this.value; w.SUBNAV.help(el); var n = U.$('[data-q]', el); n.focus(); n.setSelectionRange(n.value.length, n.value.length); });
    U.$$('[data-doc]', el).forEach(function (b) { b.addEventListener('click', function () { go(this.getAttribute('data-doc')); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.help = render;
})(window);
