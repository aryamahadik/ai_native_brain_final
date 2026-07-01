/* DATA — Knowledge surface. Two sections:
   • Nodes   — validated knowledge-graph node table (subnav: node types + connected Sources filter).
   • Scrapes — log of EXTERNAL INTERNET web-scraping jobs: which site, who ran it, when, pages
               crawled, records, status, + the extracted data table (subnav: Targets filter).
   Connected TOOLS (Stripe/Sentry/…) are "sources" and live in Integrations, NOT here.
   This whole surface is read-only information about what was ingested. */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var TYPECOL = { entity: 'var(--accent)', signal: 'var(--info)', document: 'var(--success)', metric: 'var(--warn)' };
  var TYPES = [['entity', 'Entity', 'var(--accent)'], ['signal', 'Signal', 'var(--info)'], ['document', 'Document', 'var(--success)'], ['metric', 'Metric', 'var(--warn)']];
  var SRC = ['Stripe', 'Sentry', 'Zendesk', 'Notion', 'Datadog', 'Mixpanel', 'GitHub', 'Linear'];
  var STATUS = [['validated', 'Validated', 'var(--success)'], ['review', 'Needs review', 'var(--warn)'], ['stale', 'Stale', 'var(--danger)'], ['draft', 'Draft', 'var(--text-2)']];
  var STATUSMAP = { validated: STATUS[0], review: STATUS[1], stale: STATUS[2], draft: STATUS[3] };
  var STEWARDS = ['Alberto Ruiz', 'Mara Lin', 'Priya Rao', 'Devon Park'];
  var DOMAINS = ['Revenue', 'Reliability', 'Compliance', 'Product'];
  var TAGS = ['checkout', 'billing', 'payments', 'security', 'infra', 'compliance', 'growth', 'data'];
  var LANG = ['English', 'Spanish', 'German'];
  var NODES = (function () {
    var labels = ['Coupon validator', 'Tax API', 'Checkout session', 'Apple Pay sheet', 'Cart token', 'Dunning policy', 'Promo rule set', 'Burst load window', 'p99 latency', 'Refund webhook', 'SOC-2 CC7 control', 'Audit log writer', 'Session resume', 'Edge cache', 'Retry scheduler', 'Sub-processor list', 'Funnel step 3', 'Card decline code', 'Vendor MSA', 'Standard terms v4'];
    return labels.map(function (l, i) {
      var uh = 1 + (i * 37) % 600;
      return {
        id: 'KG-' + (2200 + i), label: l, type: TYPES[i % 4][0],
        source: SRC[i % SRC.length], conf: +(0.4 + (i % 6) * 0.1).toFixed(2),
        conns: 3 + (i * 7) % 22, uh: uh, updated: uh < 24 ? uh + 'h' : Math.round(uh / 24) + 'd',
        status: STATUS[i % STATUS.length][0], steward: STEWARDS[i % STEWARDS.length],
        domain: DOMAINS[(i * 3) % DOMAINS.length], lang: LANG[(i * 2) % LANG.length],
        tags: [TAGS[i % TAGS.length], TAGS[(i * 5 + 2) % TAGS.length]].filter(function (v, ix, a) { return a.indexOf(v) === ix; }),
        pii: (i % 4) === 0, docs: (i % 3), verified: (i % 5) !== 0
      };
    });
  })();
  function bConf(n) { return n.conf >= 0.7 ? 'high' : n.conf < 0.5 ? 'low' : 'med'; }
  function bConns(n) { return n.conns >= 15 ? 'hub' : n.conns >= 5 ? 'conn' : 'sparse'; }
  function bFresh(n) { return n.uh < 24 ? 'today' : n.uh < 168 ? 'week' : 'old'; }
  /* ---- the filter rail: every facet we can derive, multi-select ---- */
  var FILTERS = [
    { key: 'type', title: 'Node type', opts: TYPES.map(function (t) { return [t[0], t[1]]; }), pred: function (n, v) { return n.type === v; }, dot: function (v) { return TYPECOL[v]; } },
    { key: 'status', title: 'Status', opts: STATUS.map(function (s) { return [s[0], s[1]]; }), pred: function (n, v) { return n.status === v; }, dot: function (v) { return STATUSMAP[v][2]; } },
    { key: 'source', title: 'Source', opts: SRC.map(function (s) { return [s, s]; }), pred: function (n, v) { return n.source === v; }, icon: 'layers' },
    { key: 'conf', title: 'Confidence', opts: [['high', 'High · ≥ 0.70'], ['med', 'Medium · 0.50–0.69'], ['low', 'Low · < 0.50']], pred: function (n, v) { return bConf(n) === v; } },
    { key: 'conns', title: 'Connectivity', opts: [['hub', 'Hub · 15+'], ['conn', 'Connected · 5–14'], ['sparse', 'Sparse · < 5']], pred: function (n, v) { return bConns(n) === v; } },
    { key: 'fresh', title: 'Freshness', opts: [['today', 'Updated today'], ['week', 'This week'], ['old', 'Older']], pred: function (n, v) { return bFresh(n) === v; } },
    { key: 'domain', title: 'Domain', opts: DOMAINS.map(function (d) { return [d, d]; }), pred: function (n, v) { return n.domain === v; } },
    { key: 'steward', title: 'Steward', opts: STEWARDS.map(function (s) { return [s, s]; }), pred: function (n, v) { return n.steward === v; }, icon: 'team' },
    { key: 'tags', title: 'Tags', opts: TAGS.map(function (t) { return [t, t]; }), pred: function (n, v) { return n.tags.indexOf(v) >= 0; } },
    { key: 'lang', title: 'Language', opts: LANG.map(function (x) { return [x, x]; }), pred: function (n, v) { return n.lang === v; } },
    { key: 'flags', title: 'Flags', opts: [['pii', 'Contains PII'], ['docs', 'Has source docs'], ['verified', 'Verified']], pred: function (n, v) { return v === 'pii' ? n.pii : v === 'docs' ? n.docs > 0 : n.verified; } }
  ];
  var EMPTY_F = {}; FILTERS.forEach(function (F) { EMPTY_F[F.key] = []; });
  var DT = { tab: 'nodes', viz: 'table', q: '', target: '', sel: null, sort: 'name', f: JSON.parse(JSON.stringify(EMPTY_F)) };
  var DCTX = null;
  function clearFilters() { DT.f = JSON.parse(JSON.stringify(EMPTY_F)); DT.q = ''; }
  function activeFilterCount() { var c = 0; FILTERS.forEach(function (F) { c += DT.f[F.key].length; }); return c; }
  w.openDataFor = function (ctx) { DCTX = ctx; DT.tab = 'nodes'; clearFilters(); location.hash = '#/data'; };
  /* open the Data table scoped to a single connected source (used from chat) */
  w.openDataSource = function (name) { DT.tab = 'nodes'; clearFilters(); DT.f.source = [name]; DCTX = { label: name, type: 'source' }; location.hash = '#/data'; };

  /* ---- SCRAPES = external internet web-scraping jobs (NOT connector syncs — those are
     "sources" and live in Integrations). A scrape crawls an outside website on a schedule
     or on demand; the log records the target, who ran it, when, and the data it extracted. ---- */
  var STAGES = ['Queued', 'Crawling', 'Parsing', 'Extracting', 'Stored'];
  /* extracted-data samples, keyed by scrape scope — the "data in a table" half */
  var EXTRACTS = {
    pricing: { cols: ['Plan', 'Price', 'Billing', 'Δ vs last'], rows: [['Starter', '$0', '—', '—'], ['Team', '$24/seat', 'monthly', '+$4'], ['Business', '$59/seat', 'monthly', '—'], ['Enterprise', 'Custom', '—', '—']] },
    reviews: { cols: ['Rating', 'Title', 'Author', 'Date'], rows: [['★★★★★', '“Saved our launch”', 'pm_dana', 'Jun 18'], ['★★☆☆☆', '“Slow on big boards”', 'ops_lee', 'Jun 16'], ['★★★★☆', '“Great Gantt”', 'founder_kit', 'Jun 14'], ['★☆☆☆☆', '“Billing confusion”', 'admin_rae', 'Jun 12']] },
    changelog: { cols: ['Version', 'Title', 'Type', 'Date'], rows: [['v4.2', 'AI task estimates', 'Feature', 'Jun 20'], ['v4.1', 'SSO for Teams', 'Security', 'Jun 11'], ['v4.0', 'New Gantt engine', 'Major', 'May 30']] },
    mentions: { cols: ['Thread', 'Sentiment', 'Points', 'When'], rows: [['“Best PM tool in 2026?”', 'Mixed', '142', '2h'], ['“Switching off Rival”', 'Positive', '88', '5h'], ['“Pricing got worse”', 'Negative', '61', '9h']] },
    jobs: { cols: ['Role', 'Team', 'Location', 'Posted'], rows: [['Staff ML Engineer', 'AI', 'Remote', 'Jun 22'], ['PMM, Competitive', 'Marketing', 'NYC', 'Jun 19'], ['Head of Pricing', 'Finance', 'SF', 'Jun 15']] },
    company: { cols: ['Field', 'Value'], rows: [['Total raised', '$140M'], ['Last round', 'Series C · Apr 2026'], ['Headcount', '~480'], ['Investors', 'Accel, ICONIQ']] }
  };
  var SCRAPES = [
    { id: 'SCR-318', target: 'competitor-pricing.com', url: 'https://competitor-pricing.com/plans', scope: 'Pricing & plans', ex: 'pricing', by: 'Schedule · daily', when: '6h', dur: '41s', pages: 12, rows: 86, status: 'ok', stage: 5 },
    { id: 'SCR-317', target: 'g2.com', url: 'https://g2.com/products/northwind-rival/reviews', scope: 'Customer reviews', ex: 'reviews', by: 'Schedule · weekly', when: '1d', dur: '2m 18s', pages: 34, rows: 612, status: 'ok', stage: 5 },
    { id: 'SCR-316', target: 'news.ycombinator.com', url: 'https://news.ycombinator.com  (q=acme OR rival)', scope: 'Brand & category mentions', ex: 'mentions', by: 'Schedule · hourly', when: 'now', dur: '—', pages: 6, rows: 0, status: 'running', stage: 1 },
    { id: 'SCR-315', target: 'rival-app.com', url: 'https://rival-app.com/changelog', scope: 'Product changelog', ex: 'changelog', by: 'Schedule · daily', when: '4h', dur: '12s', pages: 9, rows: 47, status: 'ok', stage: 5 },
    { id: 'SCR-314', target: 'apps.apple.com', url: 'https://apps.apple.com/us/app/rival/reviews', scope: 'App Store reviews', ex: 'reviews', by: 'Schedule · daily', when: '3h', dur: '—', pages: 25, rows: 0, status: 'error', stage: 1 },
    { id: 'SCR-313', target: 'reddit.com', url: 'https://reddit.com/r/projectmanagement', scope: 'Category discussion', ex: 'mentions', by: 'Alberto Ruiz', when: '5h', dur: '1m 04s', pages: 18, rows: 134, status: 'ok', stage: 5 },
    { id: 'SCR-312', target: 'crunchbase.com', url: 'https://crunchbase.com/organization/northwind-rival', scope: 'Company & funding', ex: 'company', by: 'Schedule · weekly', when: '2d', dur: '9s', pages: 4, rows: 22, status: 'ok', stage: 5 },
    { id: 'SCR-311', target: 'linkedin.com', url: 'https://linkedin.com/jobs  (Northwind Rival)', scope: 'Hiring signals', ex: 'jobs', by: 'Schedule · daily', when: '7h', dur: '1m 40s', pages: 30, rows: 210, status: 'ok', stage: 5 },
    { id: 'SCR-310', target: 'trustpilot.com', url: 'https://trustpilot.com/review/rival.com', scope: 'Trust reviews', ex: 'reviews', by: 'Mara Lin', when: '1d', dur: '38s', pages: 11, rows: 156, status: 'ok', stage: 5 }
  ];
  var SCST = { ok: ['success', 'Complete'], running: ['accent', 'Crawling'], error: ['danger', 'Blocked'] };
  function scrapeTargets() { var seen = {}, out = []; SCRAPES.forEach(function (r) { if (!seen[r.target]) { seen[r.target] = 1; out.push(r.target); } }); return out; }

  /* a node passes if it satisfies every active group (OR within a group, AND across groups) + search */
  function passes(n, exceptKey) {
    for (var i = 0; i < FILTERS.length; i++) {
      var F = FILTERS[i]; if (F.key === exceptKey) continue;
      var sel = DT.f[F.key]; if (!sel || !sel.length) continue;
      var hit = false; for (var j = 0; j < sel.length; j++) { if (F.pred(n, sel[j])) { hit = true; break; } }
      if (!hit) return false;
    }
    if (DT.q && (n.label + ' ' + n.id + ' ' + n.tags.join(' ') + ' ' + n.steward).toLowerCase().indexOf(DT.q.toLowerCase()) < 0) return false;
    return true;
  }
  function rows() {
    var list = NODES.filter(function (n) { return passes(n, null); });
    var s = DT.sort || 'name';
    return list.sort(function (a, b) {
      if (s === 'conns') return b.conns - a.conns;
      if (s === 'conf') return b.conf - a.conf;
      return String(a.label).localeCompare(String(b.label));
    });
  }
  /* count for a facet option = nodes that match it AND every OTHER active group (live faceting) */
  function facetCount(F, v) { var c = 0; for (var i = 0; i < NODES.length; i++) { if (passes(NODES[i], F.key) && F.pred(NODES[i], v)) c++; } return c; }
  function toggleFilter(key, v) { var a = DT.f[key], i = a.indexOf(v); if (i < 0) a.push(v); else a.splice(i, 1); }
  function labelFor(key, v) { var F = FILTERS.find(function (x) { return x.key === key; }); if (!F) return v; var o = F.opts.find(function (x) { return x[0] === v; }); return o ? o[1] : v; }
  /* removable chips for every active filter value (shown above the table) */
  function activeChips() {
    var out = [];
    FILTERS.forEach(function (F) { DT.f[F.key].forEach(function (v) { out.push('<span class="chip chip--mono" data-rmf="' + F.key + '" data-rmv="' + esc(v) + '" style="cursor:pointer;display:inline-flex;align-items:center;gap:6px" title="Remove filter"><span style="display:inline-flex;width:15px;height:15px;align-items:center;justify-content:center">' + optVisual(F, v) + '</span>' + esc(labelFor(F.key, v)) + ' <b style="cursor:pointer">✕</b></span>'); }); });
    return out.join('');
  }
  function scrapeRows() { return SCRAPES.filter(function (r) { if (DT.target && r.target !== DT.target) return false; if (DT.q && (r.target + r.id + r.by + r.scope).toLowerCase().indexOf(DT.q.toLowerCase()) < 0) return false; return true; }); }

  function seg() {
    return '<span class="seg seg--box">' +
      '<button class="seg__item ' + (DT.tab === 'nodes' ? 'seg__item--active' : '') + '" data-tab="nodes">' + w.icon('db', 13) + 'Nodes <span class="seg__n">' + NODES.length + '</span></button>' +
      '<button class="seg__item ' + (DT.tab === 'scrapes' ? 'seg__item--active' : '') + '" data-tab="scrapes">' + w.icon('globe', 13) + 'Scrapes <span class="seg__n">' + SCRAPES.length + '</span></button>' +
      '</span>';
  }

  /* Table vs Validation graph — both draw from the same filtered rows() */
  function vizToggle() {
    return '<span class="seg seg--box" style="margin-right:2px">' +
      '<button class="seg__item ' + (DT.viz === 'table' ? 'seg__item--active' : '') + '" data-viz="table">' + w.icon('grid', 13) + 'Table</button>' +
      '<button class="seg__item ' + (DT.viz === 'graph' ? 'seg__item--active' : '') + '" data-viz="graph">' + w.icon('share', 13) + 'Validation graph</button>' +
      '</span>';
  }
  /* ---- shared force-graph engine (used by both Nodes and Scrapes validation graphs) ---- */
  function gClusters(N, keyOf, weightOf) {
    var groups = {}; N.forEach(function (n) { var k = keyOf(n) || '·'; (groups[k] = groups[k] || []).push(n); });
    var links = [], hubs = [];
    Object.keys(groups).forEach(function (k) { var g = groups[k]; var hub = g.reduce(function (a, b) { return weightOf(b) > weightOf(a) ? b : a; }, g[0]); hubs.push(hub); g.forEach(function (n) { if (n.id !== hub.id) links.push({ s: n, t: hub, rel: 'shared' }); }); });
    hubs.sort(function (a, b) { return weightOf(b) - weightOf(a); });
    for (var h = 1; h < hubs.length; h++) links.push({ s: hubs[h], t: hubs[0], rel: 'backbone' });
    return links;
  }
  function gLayout(N, links, W, H, rad) {
    for (var it = 0; it < 320; it++) {
      for (var a = 0; a < N.length; a++) { for (var b = a + 1; b < N.length; b++) { var p = N[a], q = N[b], dx = p.x - q.x, dy = p.y - q.y, d2 = dx * dx + dy * dy || 1, d = Math.sqrt(d2), rep = 5200 / d2, fx = dx / d * rep, fy = dy / d * rep; p.vx += fx; p.vy += fy; q.vx -= fx; q.vy -= fy; var md = rad(p) + rad(q) + 10; if (d < md) { var pu = (md - d) * 0.5; p.vx += dx / d * pu; p.vy += dy / d * pu; q.vx -= dx / d * pu; q.vy -= dy / d * pu; } } }
      links.forEach(function (l) { var dx = l.t.x - l.s.x, dy = l.t.y - l.s.y, d = Math.sqrt(dx * dx + dy * dy) || 1, tg = l.rel === 'backbone' ? 180 : 86, f = (d - tg) * 0.04; l.s.vx += dx / d * f; l.s.vy += dy / d * f; l.t.vx -= dx / d * f; l.t.vy -= dy / d * f; });
      N.forEach(function (n) { n.vx += (W / 2 - n.x) * 0.009; n.vy += (H / 2 - n.y) * 0.009; n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy; n.x = Math.max(70, Math.min(W - 70, n.x)); n.y = Math.max(40, Math.min(H - 40, n.y)); });
    }
  }
  function gEdges(links) { return links.map(function (l) { return '<line x1="' + l.s.x.toFixed(1) + '" y1="' + l.s.y.toFixed(1) + '" x2="' + l.t.x.toFixed(1) + '" y2="' + l.t.y.toFixed(1) + '" stroke="' + (l.rel === 'backbone' ? 'var(--accent)' : 'var(--hairline)') + '" stroke-width="' + (l.rel === 'backbone' ? 1.6 : 1.2) + '" stroke-opacity="' + (l.rel === 'backbone' ? .5 : 1) + '"/>'; }).join(''); }
  /* node rendered as its real identity (tool logo / site favicon / avatar) inside a colored ring */
  function gGlyph(n, r, ring, innerHtml, attr, title) {
    var d = (r * 2).toFixed(1), fx = (n.x - r).toFixed(1), fy = (n.y - r).toFixed(1);
    return '<g class="gnode" ' + attr + ' style="cursor:pointer">' +
      '<circle cx="' + n.x.toFixed(1) + '" cy="' + n.y.toFixed(1) + '" r="' + (r + 1.5).toFixed(1) + '" fill="var(--bg)" stroke="' + ring + '" stroke-width="2.4"><title>' + title + '</title></circle>' +
      '<foreignObject x="' + fx + '" y="' + fy + '" width="' + d + '" height="' + d + '" style="pointer-events:none"><div xmlns="http://www.w3.org/1999/xhtml" style="width:' + d + 'px;height:' + d + 'px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--bg)">' + innerHtml + '</div></foreignObject>' +
      '<text x="' + n.x.toFixed(1) + '" y="' + (n.y + r + 12).toFixed(1) + '" text-anchor="middle" font-family="var(--mono)" font-size="9" fill="var(--text-2)">' + esc(n.label.length > 22 ? n.label.slice(0, 21) + '…' : n.label) + '</text></g>';
  }
  function gShell(W, H, inner, legend, caption) {
    return '<div style="position:relative;margin-top:2px;border:1px solid var(--hairline);border-radius:var(--r-lg);overflow:hidden;background:radial-gradient(circle at 50% 42%,color-mix(in srgb,var(--accent) 5%,transparent),transparent 60%),var(--bg-elev)">' +
      '<svg width="100%" viewBox="0 0 ' + W + ' ' + H + '" style="display:block;height:auto;max-height:calc(var(--vh100) - 320px);min-height:360px">' + inner + '</svg>' +
      '<div class="row gap4" style="position:absolute;left:14px;bottom:12px;padding:6px 12px;border-radius:var(--r-pill);background:color-mix(in srgb,var(--bg) 84%,transparent);border:1px solid var(--hairline)">' + legend + '<span class="faint mono" style="font-size:var(--t-micro)">' + caption + '</span></div></div>';
  }
  function gEmpty(msg, hint) { return '<div class="empty" style="padding:60px 12px"><div class="empty__icon">' + w.icon('share', 22) + '</div><p>' + msg + '</p><p class="faint" style="font-size:var(--t-xs)">' + hint + '</p></div>'; }

  /* NODES validation graph — clustered by source, colored by type, sized by connections */
  function nodeRadius(n) { return 7 + Math.min(18, (n.conns || 1) * 0.6); }
  function nodesGraph(list) {
    if (!list.length) return gEmpty('No nodes match these filters.', 'The graph shares the table’s type, source &amp; search filters — clear one to see nodes.');
    var W = 1000, H = 540;
    var N = list.map(function (n, i) { var a = (i / list.length) * Math.PI * 2; return { id: n.id, label: n.label, type: n.type, source: n.source, conns: n.conns, x: W / 2 + Math.cos(a) * 200, y: H / 2 + Math.sin(a) * 200, vx: 0, vy: 0 }; });
    var links = gClusters(N, function (n) { return n.source; }, function (n) { return n.conns; });
    gLayout(N, links, W, H, nodeRadius);
    var circles = N.map(function (n) { var ty = TYPES.find(function (t) { return t[0] === n.type; }), r = nodeRadius(n); return gGlyph(n, r, ty[2], U.brandLogo(n.source, Math.round(r * 1.6)), 'data-node="' + n.id + '"', esc(n.label) + ' · ' + ty[1] + ' · ' + n.source + ' · ' + n.conns + ' connections'); }).join('');
    var legend = TYPES.map(function (t) { return '<span class="status" style="font-size:var(--t-micro)"><span class="dot" style="background:' + t[2] + '"></span>' + t[1] + '</span>'; }).join('');
    return gShell(W, H, gEdges(links) + circles, legend, 'size = connections · edges = shared source');
  }

  /* SCRAPES validation graph — clustered by scope, colored by status, sized by records pulled */
  function scrapeRadius(n) { return 8 + Math.min(18, Math.sqrt(n.recs || 1) * 0.9); }
  function scrapesGraph(list) {
    if (!list.length) return gEmpty('No scrapes match this filter.', 'The graph shares the Targets filter &amp; search — clear them to see every crawl.');
    var W = 1000, H = 540;
    var N = list.map(function (r, i) { var a = (i / list.length) * Math.PI * 2; return { id: r.id, label: r.target, scope: r.scope, status: r.status, recs: r.rows, pages: r.pages, x: W / 2 + Math.cos(a) * 200, y: H / 2 + Math.sin(a) * 200, vx: 0, vy: 0 }; });
    var links = gClusters(N, function (n) { return n.scope; }, function (n) { return n.recs; });
    gLayout(N, links, W, H, scrapeRadius);
    var circles = N.map(function (n) { var col = 'var(--' + (SCST[n.status] ? SCST[n.status][0] : 'accent') + ')', r = scrapeRadius(n); return gGlyph(n, r, col, U.brandLogo(n.label, Math.round(r * 1.6)), 'data-run="' + n.id + '"', esc(n.label) + ' · ' + esc(n.scope) + ' · ' + (n.recs ? n.recs.toLocaleString() + ' records' : 'no records yet')); }).join('');
    var legend = [['success', 'Complete'], ['accent', 'Crawling'], ['danger', 'Blocked']].map(function (s) { return '<span class="status" style="font-size:var(--t-micro)"><span class="dot" style="background:var(--' + s[0] + ')"></span>' + s[1] + '</span>'; }).join('');
    return gShell(W, H, gEdges(links) + circles, legend, 'size = records · edges = shared scope');
  }

  function render(root) {
    if (DT.tab === 'scrapes') return renderScrapes(root);
    var list = rows();
    root.innerHTML =
      '<div class="view__pad view__pad--wide" style="padding-bottom:0">' +
        (DCTX ? '<div class="ctxbar"><span class="row gap2">' + w.icon(DCTX.type === 'source' ? 'layers' : 'filter', 14) + '<span class="faint" style="font-size:var(--t-xs)">' + (DCTX.type === 'source' ? 'Pulled from' : 'Filtered from') + '</span> <b class="strong">' + esc(DCTX.label) + '</b><span class="chip chip--mono">' + (DCTX.count || list.length) + ' ' + (DCTX.type === 'source' ? 'NODES' : (DCTX.type || 'nodes').toUpperCase()) + '</span></span>' +
          '<span class="row gap2"><button class="btn btn--sm btn--accent" data-seegraph>' + w.icon('share', 13) + 'See in graph</button><button class="btn btn--sm btn--ghost" data-clearctx>Clear</button></span></div>' : '') +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">KNOWLEDGE GRAPH</div><h1>Data</h1>' +
          '<div class="phead__sub"><span class="num">' + NODES.length + '</span><span>validated nodes</span><span>·</span><span>' + SRC.length + ' sources</span></div></div>' +
          '<div class="row gap2"><button class="btn">' + w.icon('upload', 14) + 'Export</button></div></div>' +
        '<div class="filterbar">' + vizToggle() +
          '<div class="search grow" style="max-width:300px;position:relative">' + w.icon('search', 14) + '<input class="input" data-q placeholder="Search nodes, tags, steward…" value="' + esc(DT.q) + '">' + (DT.q ? '<button class="btn btn--icon btn--ghost btn--sm" data-qclear title="Clear search" style="margin-left:-4px">' + w.icon('x', 12) + '</button>' : '') + '</div>' +
          (activeFilterCount() ? '<button class="btn btn--sm btn--ghost" data-clearf2 style="white-space:nowrap">' + w.icon('x', 12) + 'Clear ' + activeFilterCount() + '</button>' : '') +
          (DT.viz === 'graph' ? '' : '<div class="row gap2" style="align-items:center"><span class="faint" style="font-size:var(--t-xs)">Sort</span>' + U.dd({ value: DT.sort || 'name', sm: true, options: [{ value: 'name', label: 'Name (A–Z)' }, { value: 'conns', label: 'Most connected' }, { value: 'conf', label: 'Highest confidence' }], onChange: function (v) { DT.sort = v; render(root); }, width: 168 }) + '</div>') +
          '<span class="faint mono" style="font-size:var(--t-xs);margin-left:auto">' + list.length + ' of ' + NODES.length + (DT.viz === 'graph' ? ' · graph' : '') + '</span></div>' +
          (activeFilterCount() ? '<div class="row gap2" style="flex-wrap:wrap;margin:0 0 8px">' + activeChips() + '</div>' : '') +
        (DT.viz === 'graph' ? nodesGraph(list) :
        !list.length ? '<div class="empty" style="padding:60px 12px;text-align:center"><div class="empty__icon">' + w.icon('db', 22) + '</div><p>' + ((activeFilterCount() || DT.q) ? 'No nodes match these filters.' : 'No knowledge-graph data yet.') + '</p><p class="faint" style="font-size:var(--t-xs)">' + ((activeFilterCount() || DT.q) ? 'Try clearing a filter or the search.' : 'Connect integrations to populate the graph.') + '</p></div>' :
        '<table class="tbl" style="margin-top:2px"><thead><tr><th>Node</th><th>Type</th><th>Status</th><th>Source</th><th>Domain</th><th>Steward</th><th>Connections</th><th>Confidence</th><th>Updated</th></tr></thead><tbody>' +
          list.map(function (n) {
            var ty = TYPES.find(function (t) { return t[0] === n.type; }), st = STATUSMAP[n.status];
            return '<tr data-node="' + n.id + '"><td><div class="ini-name"><span class="ini-name__t" style="font-size:var(--t-sm)">' + esc(n.label) + '</span><span class="mono faint" style="font-size:var(--t-micro)">' + n.id + (n.pii ? ' · PII' : '') + '</span></div></td>' +
              '<td><span class="status" style="font-size:var(--t-xs)"><span class="dot" style="background:' + ty[2] + '"></span>' + ty[1] + '</span></td>' +
              '<td><span class="status" style="font-size:var(--t-xs)"><span class="dot" style="background:' + st[2] + '"></span>' + st[1] + '</span></td>' +
              '<td><span class="row gap2" style="font-size:var(--t-xs)">' + U.brandLogo(n.source, 16) + '<span class="muted">' + n.source + '</span></span></td>' +
              '<td><span class="row gap2 muted" style="font-size:var(--t-xs)">' + fIcon(DOMAINICON[n.domain]) + n.domain + '</span></td>' +
              '<td><span class="row gap2" style="font-size:var(--t-xs)">' + U.avatar(n.steward, { cls: 'avatar--sm' }) + '<span class="muted">' + esc(n.steward) + '</span></span></td>' +
              '<td class="td-num muted">' + n.conns + '</td>' +
              '<td><div class="ini-conf"><span class="ini-conf__n ' + (n.conf >= .7 ? 'ini-conf__n--ready' : n.conf < .5 ? 'ini-conf__n--low' : '') + '" style="font-size:13px">' + n.conf.toFixed(2) + '</span><span class="bar" style="width:40px"><span class="bar__fill" style="width:' + n.conf * 100 + '%"></span></span></div></td>' +
              '<td class="mono faint" style="font-size:var(--t-xs)">' + n.updated + ' ago</td></tr>';
          }).join('') + '</tbody></table>') + '</div>';
    U.$$('[data-viz]', root).forEach(function (b) { b.addEventListener('click', function () { DT.viz = this.getAttribute('data-viz'); render(root); }); });
    U.$$('.gnode', root).forEach(function (g) { g.addEventListener('click', function () { nodeDrawer(NODES.find(function (n) { return n.id === g.getAttribute('data-node'); })); }); });
    U.$('[data-seegraph]', root) && U.$('[data-seegraph]', root).addEventListener('click', function () { DT.viz = 'graph'; render(root); });
    U.$('[data-clearctx]', root) && U.$('[data-clearctx]', root).addEventListener('click', function () { DCTX = null; clearFilters(); render(root); refreshSub(); });
    U.$('[data-clearf2]', root) && U.$('[data-clearf2]', root).addEventListener('click', function () { clearFilters(); DCTX = null; render(root); refreshSub(); });
    U.$$('[data-rmf]', root).forEach(function (b) { b.addEventListener('click', function () { toggleFilter(this.getAttribute('data-rmf'), this.getAttribute('data-rmv')); DCTX = null; render(root); refreshSub(); }); });
    U.$('[data-q]', root) && U.$('[data-q]', root).addEventListener('input', function () { DT.q = this.value; render(root); U.$('[data-q]', root).focus(); });
    U.$('[data-qclear]', root) && U.$('[data-qclear]', root).addEventListener('click', function () { DT.q = ''; render(root); var q = U.$('[data-q]', root); if (q) q.focus(); });
    U.$$('tr[data-node]', root).forEach(function (r) { r.addEventListener('click', function () { nodeDrawer(NODES.find(function (n) { return n.id === this.getAttribute('data-node'); }.bind(this))); }); });
    wireTabs(root);
  }

  function renderScrapes(root) {
    var list = scrapeRows();
    var ok = SCRAPES.filter(function (r) { return r.status === 'ok'; }).length,
        run = SCRAPES.filter(function (r) { return r.status === 'running'; }).length,
        err = SCRAPES.filter(function (r) { return r.status === 'error'; }).length;
    root.innerHTML =
      '<div class="view__pad view__pad--wide" style="padding-bottom:0">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">WEB SCRAPES</div><h1>Data</h1>' +
          '<div class="phead__sub"><span class="status"><span class="dot dot--success"></span>' + ok + ' complete</span><span>·</span><span class="status"><span class="dot dot--accent"></span>' + run + ' crawling</span><span>·</span><span class="status"><span class="dot dot--danger"></span>' + err + ' blocked</span></div></div>' +
          '<div class="row gap2"><button class="btn btn--accent btn--pill" data-newscrape>' + w.icon('plus', 14) + 'New scrape</button></div></div>' +
        '<div class="filterbar">' + vizToggle() +
          '<div class="search grow" style="max-width:300px">' + w.icon('search', 14) + '<input class="input" data-q placeholder="Search scrapes…" value="' + esc(DT.q) + '"></div>' +
          (DT.target ? '<span class="chip chip--mono" data-tgtchip>' + w.icon('globe', 12) + esc(DT.target) + ' <b style="cursor:pointer">✕</b></span>' : '') +
          '<span class="faint" style="font-size:var(--t-xs);margin-left:auto">External web crawls — connected tools are <a href="#/integrations" class="link">sources in Integrations</a></span></div>' +
        (DT.viz === 'graph' ? scrapesGraph(list) :
        '<table class="tbl" style="margin-top:2px"><thead><tr><th>Scrape</th><th>URL</th><th>Run by</th><th>Pages</th><th>Records</th><th>Status</th><th>When</th></tr></thead><tbody>' +
          list.map(function (r) {
            var st = SCST[r.status];
            return '<tr data-run="' + r.id + '"><td><span class="row gap2">' + U.brandLogo(r.target, 18) + '<span class="ini-name"><span class="ini-name__t" style="font-size:var(--t-sm)">' + esc(r.target) + '</span><span class="mono faint" style="font-size:var(--t-micro)">' + esc(r.scope).toUpperCase() + ' · ' + r.id + '</span></span></span></td>' +
              '<td class="mono muted" style="font-size:var(--t-xs);max-width:230px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(r.url.trim()) + '</td>' +
              '<td class="muted" style="font-size:var(--t-xs)">' + esc(r.by) + '</td>' +
              '<td class="td-num mono muted">' + r.pages + '</td>' +
              '<td class="td-num mono">' + (r.rows ? r.rows.toLocaleString() : '—') + '</td>' +
              '<td><span class="status" style="font-size:var(--t-xs)"><span class="dot dot--' + st[0] + '"></span>' + st[1] + '</span></td>' +
              '<td class="mono faint" style="font-size:var(--t-xs)">' + (r.when === 'now' ? 'now' : r.when + ' ago') + '</td></tr>';
          }).join('') + '</tbody></table>') + '</div>';
    U.$$('[data-viz]', root).forEach(function (b) { b.addEventListener('click', function () { DT.viz = this.getAttribute('data-viz'); renderScrapes(root); }); });
    U.$('[data-q]', root) && U.$('[data-q]', root).addEventListener('input', function () { DT.q = this.value; renderScrapes(root); U.$('[data-q]', root).focus(); });
    U.$('[data-tgtchip]', root) && U.$('[data-tgtchip]', root).addEventListener('click', function () { DT.target = ''; renderScrapes(root); refreshSub(); });
    U.$('[data-newscrape]', root) && U.$('[data-newscrape]', root).addEventListener('click', function () { U.toast('New web scrape — paste a URL + schedule (prototype)', { kind: 'accent' }); });
    U.$$('[data-run]', root).forEach(function (tr) { tr.addEventListener('click', function () { runDrawer(SCRAPES.find(function (r) { return r.id === this.getAttribute('data-run'); }.bind(this))); }); });
    wireTabs(root);
  }

  function wireTabs(root) {
    U.$$('[data-tab]', root).forEach(function (b) { b.addEventListener('click', function () { DT.tab = this.getAttribute('data-tab'); render(root); }); });
  }

  function runDrawer(r) {
    if (!r) return; var st = SCST[r.status];
    var ex = EXTRACTS[r.ex] || { cols: ['Field', 'Value'], rows: [] };
    var extractTable = '<table class="tbl tbl--mini"><thead><tr>' + ex.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      ex.rows.map(function (row) { return '<tr>' + row.map(function (cell, ci) { return '<td style="font-size:var(--t-xs)' + (ci === 0 ? '' : ';color:var(--text-2)') + '">' + esc(cell) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    U.drawer({ eyebrow: 'WEB SCRAPE · ' + r.id, title: r.target, body:
      '<div class="col gap4"><div class="row between"><span class="status"><span class="dot dot--' + st[0] + '"></span>' + st[1] + '</span><span class="mono faint" style="font-size:var(--t-xs)">' + esc(r.scope) + ' · ' + (r.when === 'now' ? 'now' : r.when + ' ago') + '</span></div>' +
      '<div class="field"><span class="label">Target URL</span><a class="tres" href="' + esc(r.url.trim()) + '" target="_blank" rel="noreferrer">' + w.icon('globe', 13) + '<span class="mono" style="font-size:var(--t-xs);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(r.url.trim()) + '</span><span class="tres__d">open</span></a></div>' +
      '<div class="row gap5"><div class="col gap1"><span class="metric__label">Run by</span><span class="strong" style="font-size:var(--t-sm)">' + esc(r.by) + '</span></div></div>' +
      '<div class="row gap5"><div class="col gap1"><span class="metric__label">Pages crawled</span><span class="metric__value" style="font-size:24px">' + r.pages + '</span></div><div class="vline" style="height:38px"></div><div class="col gap1"><span class="metric__label">Records</span><span class="metric__value" style="font-size:24px">' + (r.rows ? r.rows.toLocaleString() : '—') + '</span></div><div class="vline" style="height:38px"></div><div class="col gap1"><span class="metric__label">Duration</span><span class="metric__value" style="font-size:24px">' + r.dur + '</span></div></div>' +
      '<div class="field"><span class="label">Scrape lifecycle</span><div class="steprail" style="padding:0">' + STAGES.map(function (st2, i) {
        var done = i < r.stage, cur = i === r.stage && r.status !== 'error', err = i === r.stage && r.status === 'error';
        return '<div class="step ' + (done ? 'step--done' : '') + ' ' + (cur ? 'step--current' : '') + '"><div class="step__rail"><span class="step__dot"' + (err ? ' style="border-color:var(--danger);color:var(--danger)"' : '') + '>' + (done ? w.icon('check', 11) : (i + 1)) + '</span>' + (i < STAGES.length - 1 ? '<span class="step__line"></span>' : '') + '</div><div class="step__body"><div class="step__t">' + st2 + '</div></div></div>';
      }).join('') + '</div></div>' +
      (r.status === 'error' ? '<div class="cockpit-banner">' + w.icon('flag', 14) + 'Blocked — the site returned 403 / bot-protection. Retry with a slower rate or a proxy.</div><button class="btn btn--accent btn--pill" data-retry>' + w.icon('bolt', 14) + 'Retry scrape</button>' :
        '<div class="field"><span class="label">Extracted data' + (r.rows ? ' · ' + r.rows.toLocaleString() + ' records' : '') + '</span>' + extractTable +
        '<button class="btn btn--pill btn--sm" data-fullextract style="margin-top:8px">' + w.icon('arrowR', 13) + 'Open full extract</button></div>') +
      '</div>', onMount: function (n) {
        U.$('[data-fullextract]', n) && U.$('[data-fullextract]', n).addEventListener('click', function () { U.toast('Opening extract for ' + r.target + ' (' + (r.rows || 0).toLocaleString() + ' records)', { kind: 'accent' }); });
        U.$('[data-retry]', n) && U.$('[data-retry]', n).addEventListener('click', function () { U.toast('Re-queued ' + r.target + ' at a slower crawl rate', { kind: 'accent' }); });
      } });
  }

  function nodeDrawer(n) {
    if (!n) return; var ty = TYPES.find(function (t) { return t[0] === n.type; });
    U.drawer({ eyebrow: ty[1].toUpperCase() + ' · ' + n.id, title: n.label, body:
      '<div class="col gap4"><div class="row gap5"><div class="col gap1"><span class="metric__label">Confidence</span><span class="metric__value metric__value--accent" style="font-size:26px">' + n.conf.toFixed(2) + '</span></div><div class="vline" style="height:40px"></div><div class="col gap1"><span class="metric__label">Connections</span><span class="metric__value" style="font-size:26px">' + n.conns + '</span></div></div>' +
      '<div class="field"><span class="label">Grounded in</span><div class="col gap2"><div class="tres">' + w.icon('layers', 13) + '<span>' + n.source + '</span><span class="tres__d">live</span></div><div class="tres">' + w.icon('file', 13) + '<span>3 source documents</span><span class="tres__d">OCR</span></div></div></div>' +
      '<div class="field"><span class="label">Neighbors</span><div class="tchip-row">' + ['Checkout session', 'Burst load', 'p99 latency', 'Tax API'].map(function (x) { return '<span class="tchip">' + x + '</span>'; }).join('') + '</div></div>' +
      '<details class="field"><summary class="label" style="cursor:pointer;list-style:revert">Raw payload</summary><pre class="mono" style="font-size:var(--t-micro);white-space:pre-wrap;background:var(--fill-2);padding:10px;border-radius:var(--r-md);overflow:auto;margin-top:6px">' + esc(JSON.stringify({ id: n.id, label: n.label, type: n.type, status: n.status, source: n.source, domain: n.domain, steward: n.steward, connections: n.conns, confidence: n.conf, updated: n.updated, pii: !!n.pii }, null, 2)) + '</pre></details>' +
      '<button class="btn btn--pill" data-opengraph>Open in validation graph ' + w.icon('arrowR', 13) + '</button></div>',
      onMount: function (m) { U.$('[data-opengraph]', m) && U.$('[data-opengraph]', m).addEventListener('click', function () { U.$$('.scrim,.drawer').forEach(function (x) { x.remove(); }); DT.tab = 'nodes'; DT.viz = 'graph'; render(U.$('#view')); refreshSub(); }); } });
  }

  function refreshSub() { var el = U.$('#subnav'); if (el && w.SUBNAV.data) w.SUBNAV.data(el); }

  /* every filter option gets its own identity: tool logo · person avatar · site favicon · colored icon */
  function fIcon(name, color) { return '<span style="color:' + (color || 'var(--ink-3)') + ';display:inline-flex">' + w.icon(name, 15) + '</span>'; }
  var TYPEICON = { entity: 'node', signal: 'activity', document: 'file', metric: 'chart' };
  var STATUSICON = { validated: 'check', review: 'eye', stale: 'clock', draft: 'edit' };
  var DOMAINICON = { Revenue: 'card', Reliability: 'activity', Compliance: 'flag', Product: 'grid' };
  var CONFCOL = { high: 'var(--success)', med: 'var(--warn)', low: 'var(--danger)' };
  var FLAGICON = { pii: 'eye', docs: 'file', verified: 'check' };
  var VIS = {
    type: function (v) { return fIcon(TYPEICON[v], TYPECOL[v]); },
    status: function (v) { return fIcon(STATUSICON[v], STATUSMAP[v][2]); },
    source: function (v) { return U.brandLogo(v, 16); },
    steward: function (v) { return U.avatar(v, { cls: 'avatar--sm' }); },
    conf: function (v) { return fIcon('target', CONFCOL[v]); },
    conns: function () { return fIcon('share'); },
    fresh: function () { return fIcon('clock'); },
    domain: function (v) { return fIcon(DOMAINICON[v]); },
    tags: function (v) { return '<span class="dot" style="background:' + U.avColor(v) + '"></span>'; },
    lang: function () { return fIcon('globe'); },
    flags: function (v) { return fIcon(FLAGICON[v]); }
  };
  function optVisual(F, v) { return VIS[F.key] ? VIS[F.key](v) : (F.dot ? '<span class="dot" style="background:' + F.dot(v) + '"></span>' : F.icon ? fIcon(F.icon) : ''); }
  /* one multi-select filter row: identity visual · label · live count, checked when active */
  function fopt(F, v, lbl, count, on) {
    return '<div class="subitem ' + (on ? 'subitem--active' : '') + '" data-f="' + F.key + '" data-v="' + esc(v) + '" style="cursor:pointer">' +
      '<span style="width:22px;display:inline-flex;align-items:center;justify-content:center;flex:none;margin-right:8px">' + optVisual(F, v) + '</span>' +
      '<span class="subitem__main"><span class="subitem__t">' + esc(lbl) + '</span></span>' +
      (on ? '<span class="subitem__icon" style="color:var(--accent)">' + w.icon('check', 13) + '</span>' : '') +
      '<span class="subitem__badge ' + (on ? 'subitem__badge--accent' : '') + '">' + count + '</span></div>';
  }
  function filterRail() {
    var active = activeFilterCount();
    var head = '<div class="subnav__group" style="display:flex;justify-content:space-between;align-items:center">' +
      '<span>Filters' + (active ? ' · ' + active + ' on' : '') + '</span>' +
      (active ? '<button class="link" data-clearf style="font-size:var(--t-xs);font-weight:600">Clear all</button>' : '') + '</div>';
    var groups = FILTERS.map(function (F) {
      var sel = DT.f[F.key];
      var opts = F.opts.map(function (o) { return [o[0], o[1], facetCount(F, o[0])]; })
        .filter(function (o) { return o[2] > 0 || sel.indexOf(o[0]) >= 0; });
      if (!opts.length) return '';
      var title = '<div class="subnav__group" style="font-size:var(--t-micro);opacity:.85">' + F.title + (sel.length ? ' <span class="faint" style="font-weight:400">· ' + sel.length + '</span>' : '') + '</div>';
      return title + opts.map(function (o) { return fopt(F, o[0], o[1], o[2], sel.indexOf(o[0]) >= 0); }).join('');
    }).join('');
    return head + groups;
  }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.data = function (el) {
    var facets;
    if (DT.tab === 'nodes') {
      facets = filterRail();
    } else {
      /* Scrapes: filter by the external website crawled */
      facets = '<div class="subnav__group">Targets <span class="faint" style="font-weight:400">· filter</span></div>' +
        U.subItem({ icon: 'grid', label: 'All targets', badge: SCRAPES.length, active: !DT.target, attr: ' data-tgt=""' }) +
        scrapeTargets().map(function (t) {
          var on = DT.target === t;
          return '<div class="subitem ' + (on ? 'subitem--active' : '') + '" data-tgt="' + esc(t) + '" style="cursor:pointer">' +
            '<span style="width:22px;display:inline-flex;align-items:center;justify-content:center;flex:none;margin-right:8px">' + U.brandLogo(t, 16) + '</span>' +
            '<span class="subitem__main"><span class="subitem__t">' + esc(t) + '</span></span>' +
            '<span class="subitem__badge ' + (on ? 'subitem__badge--accent' : '') + '">' + SCRAPES.filter(function (r) { return r.target === t; }).length + '</span></div>';
        }).join('');
    }
    el.innerHTML = U.subnavShell({ sub: 'KNOWLEDGE', title: 'Data',
      body:
        '<div class="subnav__group">Section</div>' +
        U.subItem({ icon: 'db', label: 'Nodes', badge: NODES.length, active: DT.tab === 'nodes', attr: ' data-sec="nodes"' }) +
        U.subItem({ icon: 'globe', label: 'Scrapes', badge: SCRAPES.length, active: DT.tab === 'scrapes', attr: ' data-sec="scrapes"' }) +
        facets });
    U.$$('[data-sec]', el).forEach(function (b) { b.addEventListener('click', function () { DT.tab = this.getAttribute('data-sec'); DT.target = ''; DCTX = null; render(U.$('#view')); w.SUBNAV.data(el); }); });
    U.$$('[data-f]', el).forEach(function (b) { b.addEventListener('click', function () { toggleFilter(this.getAttribute('data-f'), this.getAttribute('data-v')); DCTX = null; render(U.$('#view')); w.SUBNAV.data(el); }); });
    U.$('[data-clearf]', el) && U.$('[data-clearf]', el).addEventListener('click', function () { clearFilters(); DCTX = null; render(U.$('#view')); w.SUBNAV.data(el); });
    U.$$('[data-tgt]', el).forEach(function (b) { b.addEventListener('click', function () { DT.target = this.getAttribute('data-tgt'); renderScrapes(U.$('#view')); w.SUBNAV.data(el); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.data = render;
})(window);
