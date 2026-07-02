/* INTEGRATIONS — connect apps + per-connection workspace.
   Catalog (subnav = categories) → click a card → rich detail workspace with tabs:
   Overview · Events · Field mapping · Products · Webhooks · Logs · Permissions · Settings.
   Ported from integrations.html (kept faithful) onto Atmos components. */
(function (w) {
  var U = w.UI, esc = U.esc;
  function ic(n, s) { return w.icon(n, s || 15); }
  /* reference→app icon map (app has no sync/play/pause/pulse glyphs) */
  var I = { sync: 'bolt', play: 'bolt', pause: 'clock', pulse: 'activity', doc: 'file', plug: 'plug', bolt: 'bolt', link: 'link', check: 'check', plus: 'plus', search: 'search', arrow: 'arrowR' };

  /* ---------- catalog data (18 integrations) ---------- */
  function mk(slug, name, category, description, auth_type, stream_count, raw_count, streamNames, connected) {
    return { slug: slug, name: name, category: category, description: description, auth_type: auth_type,
      stream_count: stream_count, raw_count: raw_count, has_credentials: connected !== false,
      status: connected !== false ? 'connected' : 'not_connected', streamNames: streamNames };
  }
  var APPS = [
    mk('amplitude', 'Amplitude', 'Analytics', 'Product analytics events, charts & cohorts.', 'api_key', 4, 28100, ['events', 'users', 'cohorts', 'charts']),
    mk('mixpanel', 'Mixpanel', 'Analytics', 'Behavioral event tracking & funnels.', 'api_secret_key', 5, 31250, ['events', 'engage', 'funnels', 'retention', 'annotations']),
    mk('posthog', 'PostHog', 'Analytics', 'Product analytics, session replay, persons.', 'api_key', 4, 15400, ['events', 'persons', 'cohorts', 'feature_flags']),
    mk('github', 'GitHub', 'Dev', 'Repos, commits, issues & pull requests.', 'pat', 6, 9870, ['repos', 'commits', 'issues', 'pull_requests', 'releases', 'workflow_runs']),
    mk('gitlab', 'GitLab', 'Dev', 'Projects, merge requests, pipelines.', 'pat', 5, 4120, ['projects', 'merge_requests', 'pipelines', 'commits', 'issues'], false),
    mk('jira', 'Jira', 'Issue Tracking', 'Issues, sprints, boards & worklogs.', 'basic_token', 5, 11260, ['issues', 'sprints', 'boards', 'projects', 'worklogs']),
    mk('linear', 'Linear', 'Issue Tracking', 'Issues, cycles, projects & teams.', 'api_key', 4, 3340, ['issues', 'cycles', 'projects', 'teams']),
    mk('sentry', 'Sentry', 'Observability', 'Error & performance monitoring.', 'pat', 3, 8160, ['issues', 'events', 'releases']),
    mk('datadog', 'Datadog', 'Observability', 'Metrics, monitors, SLOs & logs.', 'api_app_key', 5, 21900, ['monitors', 'slos', 'events', 'metrics', 'dashboards']),
    mk('stripe', 'Stripe', 'Payments', 'Charges, customers, subscriptions & invoices.', 'api_secret_key', 6, 12480, ['charges', 'customers', 'subscriptions', 'invoices', 'refunds', 'disputes']),
    mk('zendesk', 'Zendesk', 'Support', 'Support tickets, users & metrics.', 'basic_token', 5, 7430, ['tickets', 'ticket_metrics', 'users', 'organizations', 'satisfaction_ratings']),
    mk('intercom', 'Intercom', 'Support', 'Conversations, contacts & companies.', 'pat', 4, 6210, ['conversations', 'contacts', 'companies', 'tickets'], false),
    mk('slack', 'Slack', 'Collaboration', 'Messages, channels & users.', 'oauth2', 5, 18640, ['messages', 'channels', 'users', 'reactions', 'files']),
    mk('notion', 'Notion', 'Collaboration', 'Pages, databases & blocks.', 'pat', 3, 2980, ['pages', 'databases', 'blocks']),
    mk('confluence', 'Confluence', 'Collaboration', 'Spaces, pages & comments.', 'basic_token', 4, 3760, ['spaces', 'pages', 'comments', 'attachments'], false),
    mk('figma', 'Figma', 'Design', 'Files, comments & components.', 'pat', 3, 1540, ['files', 'comments', 'components']),
    mk('salesforce', 'Salesforce', 'CRM', 'Accounts, opportunities, leads & cases.', 'oauth2', 6, 9120, ['accounts', 'opportunities', 'leads', 'contacts', 'cases', 'tasks'], false),
    mk('hubspot', 'HubSpot', 'CRM', 'Contacts, deals, companies & tickets.', 'api_key', 5, 8470, ['contacts', 'deals', 'companies', 'tickets', 'engagements'])
  ];
  var CAT_ORDER = ['Analytics', 'Dev', 'Issue Tracking', 'Observability', 'Payments', 'Support', 'Collaboration', 'Design', 'CRM'];

  var AUTH_FIELDS = {
    api_key: [{ key: 'api_key', label: 'API key', secret: true, placeholder: 'sk_...' }],
    api_secret_key: [{ key: 'secret_key', label: 'Secret key', secret: true, placeholder: 'sk_live_...' }],
    pat: [{ key: 'access_token', label: 'Personal access token', secret: true, placeholder: 'ghp_...' }],
    basic_token: [{ key: 'email', label: 'Account email', secret: false, placeholder: 'you@company.com' }, { key: 'api_token', label: 'API token', secret: true }],
    oauth2: [{ key: 'client_id', label: 'Client ID', secret: false }, { key: 'client_secret', label: 'Client secret', secret: true }],
    api_app_key: [{ key: 'api_key', label: 'API key', secret: true }, { key: 'app_key', label: 'Application key', secret: true }]
  };
  var AUTH_LABEL = { api_key: 'API key', api_secret_key: 'API secret key', pat: 'Personal access token', basic_token: 'Basic (email + token)', oauth2: 'OAuth 2.0', api_app_key: 'API + app key' };
  var API_BASE = { stripe: 'https://api.stripe.com/v1', github: 'https://api.github.com', jira: 'https://acme.atlassian.net/rest/api/3', slack: 'https://slack.com/api', datadog: 'https://api.datadoghq.com/api/v1' };

  var SETUP_DOCS = {
    stripe: { tagline: 'Connect your Stripe account to sync charges, customers & subscriptions.',
      steps: ['Open the Stripe Dashboard → Developers → API keys.', 'Create a restricted key with read access to Charges, Customers, Subscriptions.', 'Paste the secret key below — it never leaves this connection.'],
      fieldHelp: { secret_key: 'Starts with sk_live_ (or sk_test_ for test mode).' }, note: 'Use a restricted read-only key — never your default secret key.', setupUrl: 'https://dashboard.stripe.com/apikeys' },
    github: { tagline: 'Sync repos, commits, issues & PRs from your org.',
      steps: ['GitHub → Settings → Developer settings → Personal access tokens (fine-grained).', 'Grant repo, issues and pull-request read scopes.', 'Paste the token below.'],
      fieldHelp: { access_token: 'Fine-grained PAT starting with github_pat_ or classic ghp_.' }, setupUrl: 'https://github.com/settings/tokens' },
    jira: { tagline: 'Sync issues, sprints and boards from your Jira site.',
      steps: ['Atlassian → Account settings → Security → API tokens → Create.', 'Use the email of the account that owns the token.', 'Paste both below.'],
      fieldHelp: { email: 'The Atlassian account email tied to the token.', api_token: 'Created at id.atlassian.com/manage/api-tokens.' }, setupUrl: 'https://id.atlassian.com/manage/api-tokens' }
  };

  /* ---------- per-stream field schemas ---------- */
  function f(name, type, fill_rate, opts) { var o = { name: name, type: type, fill_rate: fill_rate }; opts = opts || {}; for (var k in opts) o[k] = opts[k]; return o; }
  var STREAM_FIELDS = {
    charges: [f('amount', 'number', 1.0), f('currency', 'string', 1.0), f('status', 'string', 1.0), f('paid', 'boolean', 1.0),
      f('customer', 'object', 0.97, { children: [f('id', 'string', 0.97), f('email', 'string', 0.91), f('name', 'string', 0.74)] }),
      f('payment_method_details', 'object', 0.96, { children: [f('type', 'string', 0.96), f('card', 'object', 0.93, { children: [f('brand', 'string', 0.93), f('last4', 'string', 0.93)] })] }),
      f('metadata', 'object', 0.55, { seen_in_data: false, children: [f('order_id', 'string', 0.40), f('promo_code', 'string', 0.22)] }),
      f('description', 'string', 0.61), f('refunded', 'boolean', 1.0)],
    issues: [f('key', 'string', 1.0), f('summary', 'string', 1.0), f('status', 'string', 1.0), f('priority', 'string', 0.96),
      f('assignee', 'object', 0.71, { children: [f('displayName', 'string', 0.71), f('emailAddress', 'string', 0.34)] }),
      f('labels', 'array', 0.58, { element: { type: 'string', children: [] } }), f('resolution', 'string', 0.43), f('story_points', 'number', 0.29, { seen_in_data: false })],
    events: [f('event_name', 'string', 1.0), f('user_id', 'string', 0.97), f('session_id', 'string', 0.88),
      f('properties', 'object', 0.92, { children: [f('platform', 'string', 0.92), f('app_version', 'string', 0.86), f('country', 'string', 0.71)] }),
      f('amount', 'number', 0.31), f('insert_id', 'string', 1.0)],
    tickets: [f('subject', 'string', 1.0), f('status', 'string', 1.0), f('priority', 'string', 0.82),
      f('requester', 'object', 0.99, { children: [f('id', 'string', 0.99), f('email', 'string', 0.95)] }),
      f('tags', 'array', 0.66, { element: { type: 'string', children: [] } }), f('satisfaction_rating', 'string', 0.18, { seen_in_data: false })],
    commits: [f('sha', 'string', 1.0, { is_id: true }), f('message', 'string', 1.0), f('author', 'object', 0.98, { children: [f('name', 'string', 0.98), f('email', 'string', 0.93)] }), f('files_changed', 'number', 0.81), f('additions', 'number', 0.81), f('deletions', 'number', 0.81)],
    messages: [f('text', 'string', 0.93), f('channel', 'string', 1.0), f('user', 'string', 0.99), f('ts', 'string', 1.0, { is_cursor: true }), f('reactions', 'array', 0.34, { element: { type: 'object', children: [f('name', 'string', 0.34), f('count', 'number', 0.34)] } })]
  };
  var EDGE_CASES = {
    charges: ['amount is in the smallest currency unit (cents) — divide by 100 for USD.', 'metadata.promo_code is documented but only ~22% populated.', 'disputes are a separate stream, not nested.'],
    issues: ['key is the stable external id; id changes on project move.', 'story_points is documented in the schema but absent from sampled data.', 'custom fields appear as customfield_NNNNN.'],
    events: ['insert_id dedups re-sent events.', 'properties is a free-form bag — projected as dot-paths.', 'amount only on Purchase / charge events.']
  };
  function stamp(field, prefix) { field.path = prefix ? prefix + '.' + field.name : field.name; (field.children || []).forEach(function (c) { stamp(c, field.path); }); if (field.element && field.element.children) field.element.children.forEach(function (c) { stamp(c, field.path); }); }
  function countPaths(fields) { var n = 0; (function walk(arr) { arr.forEach(function (x) { n++; if (x.children) walk(x.children); if (x.element && x.element.children) walk(x.element.children); }); })(fields); return n; }
  function streamSchema(slug, stream, records) {
    var base = [f('id', 'string', 1.0, { is_id: true }), f('created_at', 'datetime', 0.99, { is_cursor: true })];
    var extra = STREAM_FIELDS[stream] || [f('name', 'string', 0.94), f('status', 'string', 0.88), f('updated_at', 'datetime', 0.97)];
    var fields = base.concat(extra);
    fields.forEach(function (x) { stamp(x, ''); });
    return { stream: stream, display_name: titleCase(stream.replace(/_/g, ' ')), fields: fields,
      discovered_count: countPaths(fields) - 1, documented_unseen_count: 1, total_records: records, curated_field_count: countPaths(fields),
      edge_cases: EDGE_CASES[stream] || ['Cursor field advances on every sync; deletes are not captured (append-only).', 'Nested objects are flattened with dot-paths when projected.'] };
  }

  /* ---------- products ---------- */
  var PRODUCTS = [
    { id: 'p1', name: 'Checkout', area: 'Commerce', color: '#1863dc' },
    { id: 'p2', name: 'Mobile App', area: 'Growth', color: '#1d7a48' },
    { id: 'p3', name: 'Billing', area: 'Revenue', color: '#7856ff' },
    { id: 'p4', name: 'Onboarding', area: 'Activation', color: '#ff7a59' }
  ];
  var PRODUCT_COVERAGE = {
    stripe: { p1: 'enabled', p3: 'enabled' }, jira: { p1: 'enabled' }, sentry: { p1: 'enabled', p2: 'disabled' },
    amplitude: { p2: 'enabled', p4: 'enabled' }, mixpanel: { p1: 'enabled', p2: 'enabled' }
  };

  /* ---------- util ---------- */
  function fmt(n) { return n == null ? '…' : n.toLocaleString(); }
  function titleCase(s) { return (s || '').replace(/(^|[\s_-])\w/g, function (m) { return m.toUpperCase(); }).replace(/[_-]/g, ' ').trim(); }
  function dateShort(iso) { if (!iso) return '—'; return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  function dateTime(iso) { if (!iso) return '—'; return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function isConnected(it) { return it.has_credentials || it.status === 'connected'; }
  function catRank(c) { var i = CAT_ORDER.indexOf(c || ''); return i === -1 ? 99 : i; }
  function app(slug) { return APPS.filter(function (a) { return a.slug === slug; })[0]; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ============================================================================
     STATE
     ============================================================================ */
  var IT = { cat: 'all' };
  var D = {}; /* active detail working state */
  var DETAIL_TABS = ['Overview', 'Events', 'Field mapping', 'Products', 'Webhooks', 'Logs', 'Permissions', 'Settings'];
  var TAB_ICON = { Overview: 'home', Events: 'activity', 'Field mapping': 'link', Products: 'layers', Webhooks: 'bolt', Logs: 'file', Permissions: 'eye', Settings: 'settings' };
  var TAB_BLURB = {
    Events: 'Live event stream and recent ingested records for this connection.',
    Webhooks: 'Inbound webhooks and delivery history for real-time sync.',
    Logs: 'Detailed sync and API request logs.',
    Permissions: 'OAuth scopes and access this connection holds.',
    Settings: 'Connection name, sync behaviour and advanced options.'
  };

  function mockRuns(slug, n) {
    n = n || 10; var out = [], now = Date.now();
    for (var i = 0; i < n; i++) {
      var dayAgo = i * 1.3 + Math.random() * 0.5, fail = Math.random() < 0.12;
      out.push({ id: slug + '-r' + i, status: fail ? 'failed' : 'success', records_total: fail ? 0 : Math.round(200 + Math.random() * 1400), dry_run: i % 5 === 3, started_at: new Date(now - dayAgo * 86400000).toISOString() });
    }
    return out;
  }
  function buildDetail(slug) {
    var it = app(slug);
    var names = it.streamNames || ['records'];
    var streams = names.map(function (st, i) {
      var recs = i === 0 ? Math.round(it.raw_count * 0.5) : Math.round(it.raw_count * (0.4 / Math.max(1, names.length - 1)));
      return { stream: st, display_name: titleCase(st), total_records: recs, curated_field_count: (STREAM_FIELDS[st] ? STREAM_FIELDS[st].length + 2 : 5),
        default_selected: i < 3, endpoint: '/' + st, selection: { enabled: i < 3, selected_fields: null } };
    });
    return {
      name: it.name, slug: slug, category: it.category, dlt_source: it.slug,
      api_base_url: API_BASE[slug] || ('https://api.' + slug + '.com/v1'),
      auth_type: it.auth_type, auth_fields: AUTH_FIELDS[it.auth_type] || AUTH_FIELDS.api_key,
      docs_url: 'https://docs.' + slug + '.com',
      description: it.description + ' This connection syncs the selected streams into integration_raw, where the brain dedups, embeds and routes them.',
      streams: streams,
      connection: { has_credentials: it.has_credentials, status: it.status,
        last_sync_at: it.has_credentials ? new Date(Date.now() - Math.random() * 8 * 3600e3).toISOString() : null,
        last_test_at: it.has_credentials ? new Date(Date.now() - Math.random() * 30 * 3600e3).toISOString() : null,
        last_test_status: it.has_credentials ? 'live' : null },
      runs: it.has_credentials ? mockRuns(slug) : [],
      _eventsToday: it.has_credentials ? Math.round(40 + Math.random() * 900) : 0,
      _uptime: it.has_credentials ? 99.4 + Math.random() * 0.55 : null
    };
  }

  function root() { return U.$('#view'); }

  /* ============================================================================
     CATALOG
     ============================================================================ */
  function catalogStats() {
    return {
      connected: APPS.filter(isConnected).length,
      records: APPS.reduce(function (a, i) { return a + (i.raw_count || 0); }, 0),
      streams: APPS.reduce(function (a, i) { return a + (i.stream_count || 0); }, 0),
      total: APPS.length
    };
  }
  function visible() {
    return APPS.filter(function (a) {
      if (IT.cat === 'all') return true;
      if (IT.cat === 'connected') return isConnected(a);
      return (a.category || '').toLowerCase() === IT.cat;
    });
  }
  function groupByCategory(list) {
    var byCat = {};
    list.forEach(function (it) { var c = it.category || 'Other'; (byCat[c] = byCat[c] || []).push(it); });
    return Object.keys(byCat).sort(function (a, b) { return catRank(a) - catRank(b); }).map(function (k) { return [k, byCat[k]]; });
  }

  function renderCatalog() {
    var r = root(); if (!r) return;
    var st = catalogStats();
    var groups = groupByCategory(visible());
    var html = '<div class="view__pad view__pad--wide fade-in" style="max-width:1100px">' +
      '<div class="phead"><div class="phead__title"><div class="eyebrow">SETUP</div><h1>Integrations</h1>' +
        '<div class="phead__sub"><span class="status"><span class="dot dot--success"></span><b class="strong">' + st.connected + '</b>/' + st.total + ' connected</span><span>·</span><span><b class="strong">' + fmt(st.records) + '</b> records</span><span>·</span><span><b class="strong">' + st.streams + '</b> streams</span></div></div>' +
        '<div class="row gap2"><button class="btn" data-syncall>' + ic(I.sync, 14) + 'Sync all</button>' +
          '<button class="btn btn--accent btn--pill" data-add>' + ic('plus', 14) + 'Add integration</button></div></div>';

    groups.forEach(function (g) {
      var cat = g[0], rows = g[1];
      html += '<div class="block"><div class="block__head row between" style="margin-bottom:14px"><div class="eyebrow">' + esc(cat) + '</div><span class="chip chip--mono">' + rows.length + '</span></div>' +
        '<div class="ig-grid">' + rows.map(cardHtml).join('') + '</div></div>';
    });
    html += '</div>';
    r.innerHTML = html;

    U.$('[data-syncall]', r) && U.$('[data-syncall]', r).addEventListener('click', syncAll);
    U.$('[data-add]', r) && U.$('[data-add]', r).addEventListener('click', openPicker);
    U.$$('[data-slug]', r).forEach(function (c) { c.addEventListener('click', function () { openDetail(this.getAttribute('data-slug')); }); });
  }
  function cardHtml(it) {
    var conn = isConnected(it);
    return '<div class="card card--pad ig-card" data-slug="' + it.slug + '" tabindex="0">' +
      '<div class="row between" style="margin-bottom:10px"><div class="row gap3">' + U.brandLogo(it.name, 38) +
        '<div class="col gap1"><span class="strong">' + esc(it.name) + '</span><span class="mono faint" style="font-size:var(--t-micro)">' + esc(it.category).toUpperCase() + '</span></div></div>' +
        (conn ? '<span class="ig-tick" title="Connected">' + ic('check', 13) + '</span>' : '<span class="ig-plus" title="Not connected">+</span>') + '</div>' +
      '<p class="faint" style="font-size:var(--t-sm);line-height:1.5;margin-bottom:12px;min-height:38px">' + esc(it.description) + '</p>' +
      '<div class="row between" style="border-top:1px solid var(--hairline);padding-top:10px"><span class="mono faint" style="font-size:var(--t-micro)">' + it.stream_count + ' streams · ' + fmt(it.raw_count) + ' rows</span>' +
        '<span class="ig-cta ' + (conn ? 'ig-cta--manage' : '') + '">' + (conn ? 'Manage' : 'Connect') + ' ' + ic('arrowR', 11) + '</span></div></div>';
  }

  var syncingAll = false;
  function syncAll() {
    if (syncingAll) return;
    var connected = APPS.filter(isConnected); syncingAll = true;
    var records = 0;
    (function step(n) {
      if (n >= connected.length) { syncingAll = false; U.toast('Synced ' + connected.length + '/' + connected.length + ' · ' + fmt(records) + ' records', { kind: 'success' }); return; }
      U.toast('Syncing ' + connected[n].name + '… (' + (n + 1) + '/' + connected.length + ')');
      records += Math.round(200 + Math.random() * 900);
      setTimeout(function () { step(n + 1); }, 320);
    })(0);
  }

  /* ---------- add-integration picker ---------- */
  function openPicker() {
    var m = U.modal({ eyebrow: 'CATALOG', title: 'Add an integration', body: '<div data-pickbody></div>' });
    var q = '';
    function paint() {
      var ql = q.toLowerCase();
      var matches = APPS.filter(function (it) { return !ql || it.name.toLowerCase().indexOf(ql) > -1 || it.category.toLowerCase().indexOf(ql) > -1 || it.slug.indexOf(ql) > -1; });
      var groups = groupByCategory(matches);
      var body = '<div class="search" style="margin-bottom:12px;position:relative">' + ic('search', 14) + '<input class="input" data-pq placeholder="Search ' + APPS.length + ' integrations…" value="' + esc(q) + '">' + (q ? '<button class="btn btn--icon btn--ghost btn--sm" data-pclear title="Clear search">' + ic('x', 12) + '</button>' : '') + '</div>';
      body += matches.length === 0 ? '<p class="faint" style="padding:14px 2px">No integrations match “' + esc(q) + '”.</p>' :
        groups.map(function (g) {
          return '<div class="eyebrow" style="margin:14px 0 6px">' + esc(g[0]) + '</div>' + g[1].map(function (it) {
            return '<div class="ig-prow" data-pick="' + it.slug + '">' + U.brandLogo(it.name, 30) +
              '<div class="col gap1" style="flex:1;min-width:0"><span class="strong" style="font-size:var(--t-sm)">' + esc(it.name) + '</span><span class="faint" style="font-size:var(--t-xs)">' + esc(it.description) + '</span></div>' +
              (isConnected(it) ? '<span class="status" style="font-size:var(--t-xs)">' + ic('check', 12) + 'Connected</span>' : '<span class="ig-cta">Connect ' + ic('arrowR', 12) + '</span>') + '</div>';
          }).join('');
        }).join('');
      U.$('[data-pickbody]', m.node).innerHTML = body;
      var inp = U.$('[data-pq]', m.node); if (inp) { inp.addEventListener('input', function () { q = this.value; paint(); U.$('[data-pq]', m.node).focus(); }); }
      var pclr = U.$('[data-pclear]', m.node); if (pclr) pclr.addEventListener('click', function () { q = ''; paint(); var i = U.$('[data-pq]', m.node); if (i) i.focus(); });
      U.$$('[data-pick]', m.node).forEach(function (b) { b.addEventListener('click', function () { var s = this.getAttribute('data-pick'); m.close(); openDetail(s); }); });
    }
    paint();
    setTimeout(function () { var i = U.$('[data-pq]', m.node); if (i) i.focus(); }, 30);
  }

  /* ============================================================================
     DETAIL workspace
     ============================================================================ */
  function openDetail(slug) {
    IT.openSlug = slug;
    D = buildDetail(slug);
    D.tab = 'Overview';
    D.active = (D.streams.filter(function (s) { return s.total_records > 0; })[0] || D.streams[0]).stream;
    D.sel = {}; D.streams.forEach(function (s) { D.sel[s.stream] = { enabled: s.selection.enabled, selected_fields: s.selection.selected_fields }; });
    D.interval = 'off'; D.paused = false; D.menuOpen = false; D.syncing = false; D.testing = false; D.saved = ''; D.fq = ''; D.fopen = {};
    renderDetail();
  }
  function backToCatalog() { IT.openSlug = null; renderCatalog(); refreshSub(); }

  function renderDetail() {
    var r = root(); if (!r) return;
    var c = D.connection, connected = isConnected({ has_credentials: c.has_credentials, status: c.status });
    var totalRecords = D.streams.reduce(function (a, s) { return a + (s.total_records || 0); }, 0);
    var enabledCount = Object.keys(D.sel).filter(function (k) { return D.sel[k].enabled; }).length;
    var endpoint = (D.streams.filter(function (s) { return s.endpoint; })[0] || {}).endpoint || '';

    var actions;
    if (!connected) {
      actions = '<button class="btn btn--sm btn--accent" data-act="connect">' + ic('plug', 14) + 'Connect</button>' +
        '<button class="btn btn--sm" data-act="guide">Setup guide</button>';
    } else {
      actions = '<button class="btn btn--sm btn--accent" data-act="sync">' + ic(I.play, 14) + (D.syncing ? 'Syncing…' : 'Sync now') + '</button>' +
        '<button class="btn btn--sm" data-act="test"' + (c.has_credentials ? '' : ' disabled') + '>' + ic(I.pulse, 14) + (D.testing ? 'Testing…' : 'Test sync') + '</button>' +
        '<button class="btn btn--sm ' + (D.paused ? 'btn--on' : '') + '" data-act="pause">' + ic(I.pause, 14) + (D.paused ? 'Resume' : 'Pause') + '</button>' +
        '<button class="btn btn--sm btn--icon" data-act="menu" title="More actions">' + ic('dots', 16) + '</button>' +
        '<button class="btn btn--sm btn--ghost ig-danger" data-act="disconnect">Disconnect</button>';
    }

    var metaChips = '<span class="chip chip--mono">' + (AUTH_LABEL[D.auth_type] || titleCase(D.auth_type)) + '</span>' +
      '<span class="chip chip--mono">' + D.streams.length + ' streams</span>' +
      (endpoint ? '<span class="chip chip--mono">' + esc(D.dlt_source) + esc(endpoint) + '</span>' : '');

    var header = '<div class="dhead">' +
      '<div class="row between" style="margin-bottom:16px;gap:14px;flex-wrap:wrap">' +
        '<a class="ig-back" data-back>' + ic('chevLeft', 13) + 'All integrations</a>' +
        '<div class="ig-actions">' + actions + '</div></div>' +
      '<div class="dhead__top"><div class="dhead__title">' +
        '<div class="eyebrow">' + esc(D.category).toUpperCase() + '</div>' +
        '<div class="row gap3" style="align-items:center">' + U.brandLogo(D.name, 42) +
          '<span class="dhead__name">' + esc(D.name) + '</span>' +
          '<span class="status-pill ' + (connected ? 'status-pill--ok' : 'status-pill--off') + '"><span class="dot ' + (connected ? 'dot--success' : '') + '"></span>' + (connected ? 'Healthy' : 'Not connected') + '</span></div>' +
        '<div class="dhead__meta"><span class="mono faint" style="font-size:var(--t-xs)">' + esc(D.api_base_url) + '</span>' + metaChips + '</div>' +
      '</div>' +
      '<div class="dhead__stats">' +
        dstat('Records', fmt(totalRecords), 'accent') +
        dstat('Streams', enabledCount + ' / ' + D.streams.length) +
        dstat('Uptime 30d', D._uptime == null ? '—' : D._uptime.toFixed(1) + '%') +
      '</div></div></div>';

    var pane;
    if (D.tab === 'Overview') pane = overviewPane(c, totalRecords, enabledCount, endpoint, connected);
    else if (D.tab === 'Field mapping') pane = fieldMapPane();
    else if (D.tab === 'Products') pane = productsPane();
    else pane = '<div class="empty"><div class="empty__icon">' + ic('file', 22) + '</div><div class="strong">' + D.tab + '</div><p class="faint" style="max-width:340px;margin:6px auto 0;font-size:var(--t-sm)">' + (TAB_BLURB[D.tab] || '') + '</p><span class="chip chip--mono" style="margin-top:12px">Coming soon</span></div>';

    r.innerHTML = '<div class="detail fade-in">' + header + '<div class="dbody">' + pane + '</div></div>';
    refreshSub();
    wireDetail(connected);
  }

  /* ---------- overview ---------- */
  function dstat(k, v, mod) {
    return '<div class="dstat"><span class="dstat__l">' + k + '</span><span class="dstat__v"' + (mod === 'accent' ? ' style="color:var(--accent)"' : '') + '>' + v + '</span></div>';
  }
  function kpi(k, v, sub, mod) {
    return '<div class="kpi"><span class="kpi__l">' + k + '</span><span class="kpi__v ' + (mod ? 'kpi__v--' + mod : '') + '">' + v + '</span>' + (sub ? '<span class="faint" style="font-size:var(--t-micro)">' + sub + '</span>' : '') + '</div>';
  }
  function tkProp(k, v, meta) {
    return '<div class="tk-prop"><span class="tk-prop__k">' + k + '</span><span class="tk-prop__v">' + v + (meta ? '<span class="faint" style="font-size:var(--t-micro)">' + meta + '</span>' : '') + '</span></div>';
  }
  function railRow(icon, label, attr) {
    return '<' + (attr.indexOf('href') > -1 ? 'a' : 'button') + ' class="ig-rail" ' + attr + '>' + ic(icon, 14) + '<span>' + label + '</span>' + ic('arrowR', 12) + '</' + (attr.indexOf('href') > -1 ? 'a' : 'button') + '>';
  }
  function overviewPane(c, totalRecords, enabledCount, endpoint, connected) {
    var eventsToday = D._eventsToday;
    var freq = U.dd({ value: D.interval, sm: true, width: 132, placeholder: 'Manual', options: [['off', 'Manual'], ['15m', 'Every 15 min'], ['1h', 'Every hour'], ['6h', 'Every 6 hours'], ['24h', 'Daily']].map(function (o) { return { value: o[0], label: o[1] }; }), onChange: function (v) { D.interval = v; U.toast('Auto-sync updated'); } });
    return '<div class="detail-grid"><div class="col ig-pagecard" style="gap:0;min-width:0">' +
        /* live ops metrics — single hairline-framed row, no per-tile boxes */
        '<div class="kpis" style="margin-bottom:4px">' +
          kpi('Last sync', dateShort(c.last_sync_at), c.last_sync_at ? dateTime(c.last_sync_at) : 'never synced') +
          kpi('Events today', fmt(eventsToday), 'ingested', 'accent') +
          kpi('Latency p95', connected ? (120 + Math.round(Math.random() * 180)) + 'ms' : '—', 'response time') +
          kpi('Sync state', D.paused ? 'Paused' : 'Live', connected ? 'auto-sync ' + (D.interval === 'off' ? 'manual' : D.interval) : 'not connected') +
        '</div>' +
        '<div class="block"><div class="block__head"><div class="eyebrow">ABOUT THIS CONNECTION</div></div>' +
          '<p class="faint" style="font-size:var(--t-sm);line-height:1.65;margin-bottom:14px;max-width:640px">' + esc(D.description) + '</p>' +
          '<div class="tk-props">' +
            tkProp('Account', '<span class="mono">' + esc(D.api_base_url) + '</span>') +
            tkProp('DLT endpoint', '<span class="mono">' + esc(D.dlt_source) + esc(endpoint || '') + '</span>') +
            tkProp('Auth', (AUTH_LABEL[D.auth_type] || titleCase(D.auth_type)), c.has_credentials ? 'Installed' : 'Not installed') +
            tkProp('Last test', c.last_test_status ? (c.last_test_status === 'live' ? '<span class="status"><span class="dot dot--success"></span>Live</span>' : 'Failed') : '—', c.last_test_at ? dateShort(c.last_test_at) : '') +
            tkProp('Streams', '<b class="strong">' + enabledCount + '</b> of ' + D.streams.length + ' enabled', fmt(totalRecords) + ' records') +
            tkProp('Plan', catalogStats().connected + ' of ∞ integrations') +
          '</div></div>' +
        '<div class="block"><div class="block__head row between"><div class="eyebrow">SYNC ACTIVITY · 14D</div>' +
          '<div class="row gap2">' + freq + '<span class="status-pill ' + (D.paused ? '' : 'status-pill--ok') + '" style="font-size:var(--t-xs)">' + ic('bolt', 11) + (D.paused ? 'Paused' : 'Live') + '</span></div></div>' +
          syncChart(D.runs) + '</div>' +
        '<div class="block"><div class="block__head"><div class="eyebrow">RECENT ACTIVITY</div></div>' + activityList(D.runs) + '</div>' +
      '</div>' +
      '<div class="drail drail--boxed">' +
        '<div class="drail__card"><span class="eyebrow">QUICK ACTIONS</span>' +
          railRow(I.pulse, 'Send test event', 'data-rail="test"' + (c.has_credentials ? '' : ' disabled')) +
          railRow('link', 'Edit field mapping', 'data-rail="fields"') +
          railRow('bolt', 'Sync now', 'data-rail="sync"') +
          railRow(I.pulse, 'Live event stream', 'data-rail="logs"') +
        '</div>' +
        '<div class="drail__card"><span class="eyebrow">PRODUCT ACCESS</span>' +
          '<div class="tk-prop" style="min-height:34px"><span class="tk-prop__k"><span class="dot dot--accent"></span>' + esc(D.name) + '</span><span class="tk-prop__v mono">' + fmt(totalRecords) + '</span></div>' +
        '</div>' +
        '<div class="drail__card"><span class="eyebrow">DOCUMENTATION</span>' +
          railRow('file', 'Setup guide', 'href="' + D.docs_url + '" target="_blank" rel="noreferrer"') +
          railRow('file', 'Field reference', 'data-rail="fields"') +
          railRow('file', 'Troubleshooting', 'href="' + D.docs_url + '" target="_blank" rel="noreferrer"') +
          railRow('file', 'API reference', 'href="' + D.docs_url + '" target="_blank" rel="noreferrer"') +
        '</div>' +
      '</div></div>';
  }
  function syncChart(runs) {
    var days = 14, now = Date.now(), buckets = [];
    for (var i = days - 1; i >= 0; i--) buckets.push({ d: new Date(now - i * 86400000), total: 0, fail: false });
    (runs || []).forEach(function (rn) {
      var t = new Date(rn.started_at).getTime();
      var idx = days - 1 - Math.floor((now - t) / 86400000);
      if (idx >= 0 && idx < days) { buckets[idx].total += rn.records_total || 0; if (rn.status === 'failed') buckets[idx].fail = true; }
    });
    var max = Math.max.apply(null, [1].concat(buckets.map(function (b) { return b.total; })));
    var bars = buckets.map(function (b) {
      var h = Math.round((b.total / max) * 100), cls = b.fail ? 'ig-bar--fail' : b.total === 0 ? 'ig-bar--none' : '';
      return '<div class="ig-bar ' + cls + '" style="height:' + (b.total === 0 ? 6 : Math.max(h, 4)) + '%" title="' + dateShort(b.d.toISOString()) + ' · ' + fmt(b.total) + ' rows' + (b.fail ? ' · failed' : '') + '"></div>';
    }).join('');
    return '<div class="ig-chart"><div class="ig-chart__bars">' + bars + '</div><div class="row between mono faint" style="font-size:var(--t-micro);margin-top:6px"><span>' + dateShort(buckets[0].d.toISOString()) + '</span><span>' + dateShort(buckets[days - 1].d.toISOString()) + '</span></div></div>';
  }
  function activityList(runs) {
    if (!runs || !runs.length) return '<p class="faint" style="font-size:var(--t-sm)">No sync runs yet — hit “Sync now” to pull data.</p>';
    return runs.slice(0, 6).map(function (rn) {
      var ok = rn.status !== 'failed';
      return '<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--hairline)"><span class="row gap2" style="font-size:var(--t-sm)"><span class="dot ' + (ok ? 'dot--success' : 'dot--danger') + '"></span><b class="strong">' + rn.status + '</b> · ' + fmt(rn.records_total || 0) + ' loaded' + (rn.dry_run ? ' · dry run' : '') + '</span><span class="mono faint" style="font-size:var(--t-micro)">' + dateTime(rn.started_at) + '</span></div>';
    }).join('');
  }

  /* ---------- field mapping ---------- */
  function collectPaths(field, acc) { acc.push(field.path); (field.children || []).forEach(function (c) { collectPaths(c, acc); }); if (field.element && field.element.children) field.element.children.forEach(function (c) { collectPaths(c, acc); }); return acc; }
  function allPaths(fields) { var acc = []; fields.forEach(function (x) { collectPaths(x, acc); }); return acc; }
  function currentSchema() { var st = D.streams.filter(function (s) { return s.stream === D.active; })[0]; return streamSchema(IT.openSlug, D.active, (st && st.total_records) || 0); }
  function selectedSet() { var schema = currentSchema(), every = allPaths(schema.fields), val = D.sel[D.active].selected_fields; return new Set(val == null ? every : val); }
  function fieldByPath(fields, path) {
    for (var i = 0; i < fields.length; i++) { var fl = fields[i]; if (fl.path === path) return fl; if (fl.children) { var r = fieldByPath(fl.children, path); if (r) return r; } if (fl.element && fl.element.children) { var r2 = fieldByPath(fl.element.children, path); if (r2) return r2; } }
    return null;
  }
  function fillBar(rate) {
    var pct = Math.round((rate || 0) * 100), cls = pct === 0 ? 'ig-fill--zero' : pct < 40 ? 'ig-fill--low' : '';
    return '<span class="ig-fill ' + cls + '" title="' + pct + '% populated"><i style="width:' + Math.max(pct, 3) + '%"></i></span>';
  }
  function checkBox(state, path, turnOn) {
    var inner = state === 'on' ? ic('check', 11) : state === 'partial' ? '<span class="ig-check__dash"></span>' : '';
    return '<span class="ig-check ' + (state === 'on' ? 'ig-check--on' : state === 'partial' ? 'ig-check--part' : '') + '" data-check="' + esc(path) + '" data-on="' + (turnOn ? 1 : 0) + '" role="checkbox" tabindex="0">' + inner + '</span>';
  }
  function fieldRow(field, depth, selected, forceOpen) {
    var kids = field.children || (field.element && field.element.children) || [];
    var hasKids = kids.length > 0;
    var descendants = hasKids ? collectPaths(field, []) : [field.path];
    var selCount = descendants.filter(function (p) { return selected.has(p); }).length;
    var state = selCount === 0 ? 'off' : selCount === descendants.length ? 'on' : 'partial';
    var q = (D.fq || '').toLowerCase();
    var matches = !q || field.name.toLowerCase().indexOf(q) > -1 || (field.description || '').toLowerCase().indexOf(q) > -1 || descendants.some(function (p) { return p.toLowerCase().indexOf(q) > -1; });
    if (!matches) return '';
    var open = forceOpen || (D.fopen[field.path] !== undefined ? D.fopen[field.path] : depth < 1);
    var html = '<div class="ig-field" style="padding-left:' + (10 + depth * 18) + 'px">' +
      checkBox(state, field.path, state !== 'on') +
      '<span class="ig-field__main">' +
        (hasKids ? '<span class="ig-twirl ' + (open ? 'ig-twirl--open' : '') + '" data-twirl="' + esc(field.path) + '">' + ic('chevRight', 11) + '</span>' : '<span style="width:14px;flex:none"></span>') +
        '<span class="ig-fname ' + (field.seen_in_data === false ? 'faint' : '') + '">' + esc(field.name) + '</span>' +
        '<span class="ig-ftype">' + field.type + (field.element ? '[]' : '') + '</span>' +
        (field.description ? '<span class="faint" style="font-size:var(--t-xs)">— ' + esc(field.description) + '</span>' : '') +
      '</span>' +
      '<span class="ig-fmeta">' +
        (field.is_id ? '<span class="chip chip--mono">id</span>' : '') +
        (field.is_cursor ? '<span class="chip chip--mono">cursor</span>' : '') +
        (field.seen_in_data === false ? '<span class="chip chip--mono" title="Documented but not seen in sampled data">doc</span>' : fillBar(field.fill_rate)) +
      '</span></div>';
    if (hasKids && open) kids.forEach(function (c) { html += fieldRow(c, depth + 1, selected, forceOpen); });
    return html;
  }
  function fieldSelector() {
    var schema = currentSchema(), fields = schema.fields, every = allPaths(fields);
    if (!fields.length) return '<p class="faint" style="padding:14px">No fields discovered.</p>';
    var sel = selectedSet(), selCount = every.filter(function (p) { return sel.has(p); }).length;
    var rows = ''; fields.forEach(function (fl) { rows += fieldRow(fl, 0, sel, !!D.fq); });
    return '<div class="ig-fp__head"><div><div class="strong">' + esc(schema.display_name) + '</div>' +
        '<div class="faint" style="font-size:var(--t-xs)"><b class="strong">' + selCount + '</b> of ' + every.length + ' fields selected · ' + schema.discovered_count + ' seen · ' + schema.documented_unseen_count + ' documented · ' + schema.total_records.toLocaleString() + ' records</div></div>' +
      '<div class="row gap2"><div class="search" style="width:160px">' + ic('search', 13) + '<input class="input" data-fsearch placeholder="Search fields…" value="' + esc(D.fq) + '"></div>' +
        '<button class="btn btn--sm btn--ghost" data-selall>All</button><button class="btn btn--sm btn--ghost" data-selnone>None</button></div></div>' +
      '<div class="ig-fp__body">' + rows + '</div>' +
      (schema.edge_cases && schema.edge_cases.length ? '<details class="ig-notes"><summary>' + schema.edge_cases.length + ' edge cases & gotchas for this stream</summary><ul>' + schema.edge_cases.slice(0, 12).map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></details>' : '');
  }
  function fieldMapPane() {
    var streams = D.streams.map(function (st) {
      var s = D.sel[st.stream] || {}, selFields = s.selected_fields;
      return '<div class="ig-stream ' + (D.active === st.stream ? 'ig-stream--on' : '') + '" data-stream="' + st.stream + '" tabindex="0">' +
        '<button class="ig-toggle ' + (s.enabled ? 'ig-toggle--on' : '') + '" data-toggle="' + st.stream + '" aria-pressed="' + !!s.enabled + '"></button>' +
        '<div class="col gap1" style="flex:1;min-width:0"><span class="strong" style="font-size:var(--t-sm)">' + esc(st.display_name) + '</span>' +
          '<span class="faint" style="font-size:var(--t-micro)">' + (st.total_records ? fmt(st.total_records) + ' records · ' + st.curated_field_count + ' fields' : st.curated_field_count + ' fields · not synced') + '</span></div>' +
        (s.enabled ? '<span class="chip chip--mono">' + (selFields == null ? 'all' : selFields.length) + '</span>' : '') + '</div>';
    }).join('');
    var cur = D.sel[D.active] || {};
    return '<div class="ig-fm">' +
      '<aside class="ig-fm__rail"><div class="ig-fm__head"><span class="eyebrow">STREAMS</span><span class="chip chip--mono">' + D.streams.length + '</span></div><div class="ig-fm__streams">' + streams + '</div></aside>' +
      '<section class="ig-fm__main">' + fieldSelector() +
        '<div class="ig-syncbar"><div class="faint" style="font-size:var(--t-xs)"><b class="strong">' + titleCase(D.active) + '</b> · ' + (cur.enabled ? 'enabled' : 'disabled') + ' · ' + (cur.selected_fields == null ? 'all fields' : cur.selected_fields.length + ' fields') +
          (D.saved ? '<span class="ig-saved">' + (D.saved === 'saving' ? 'Saving…' : '✓ Saved') + '</span>' : '') + '</div>' +
          '<button class="btn btn--sm btn--accent" data-fmsync>' + (D.syncing ? 'Syncing…' : 'Sync now') + '</button></div></section></div>';
  }
  function flashSaved() { D.saved = 'saving'; setTimeout(function () { D.saved = 'saved'; var b = U.$('.ig-saved'); if (b) b.textContent = '✓ Saved'; }, 300); }
  function onToggleField(path, turnOn) {
    var schema = currentSchema(), field = fieldByPath(schema.fields, path), sel = selectedSet();
    collectPaths(field, []).forEach(function (p) { turnOn ? sel.add(p) : sel.delete(p); });
    var every = allPaths(schema.fields), arr = []; sel.forEach(function (x) { arr.push(x); });
    D.sel[D.active].selected_fields = (arr.length === every.length) ? null : arr;
    flashSaved(); renderDetail();
  }

  /* ---------- products ---------- */
  function productsPane() {
    var cov = PRODUCT_COVERAGE[IT.openSlug] || {};
    var added = PRODUCTS.filter(function (p) { return cov[p.id]; });
    var body;
    if (!added.length) {
      body = '<div class="empty"><div class="empty__icon">' + ic('file', 22) + '</div><div class="strong">No products added</div><p class="faint" style="font-size:var(--t-sm);margin-top:6px">Add a product so ' + esc(D.name) + '’s data feeds its investigations.</p></div>';
    } else {
      body = '<div class="ig-pa-list">' + added.map(function (p) {
        var on = cov[p.id] === 'enabled';
        return '<div class="ig-pa ' + (on ? '' : 'ig-pa--off') + '"><span class="ig-pa__sw" style="background:' + p.color + '">' + U.initials(p.name) + '</span>' +
          '<div class="col gap1" style="flex:1;min-width:0"><span class="strong" style="font-size:var(--t-sm)">' + esc(p.name) + '</span><span class="faint" style="font-size:var(--t-micro)">' + (on ? esc(D.name) + ' feeds this product' : 'Disabled — ' + esc(D.name) + ' paused') + '</span></div>' +
          '<button class="ig-toggle ' + (on ? 'ig-toggle--on' : '') + '" data-prodtoggle="' + p.id + '"></button>' +
          '<button class="btn btn--icon btn--ghost btn--sm" data-proddel="' + p.id + '" title="Remove">' + ic('x', 14) + '</button></div>';
      }).join('') + '</div>';
    }
    return '<div class="block" style="margin-bottom:0">' +
      '<div class="block__head row between"><div class="eyebrow">PRODUCTS FED</div>' +
        '<div class="row gap2"><span class="chip chip--mono">' + added.length + ' added</span><button class="btn btn--sm btn--accent" data-addprod>' + ic('plus', 13) + 'Add product</button></div></div>' +
      '<p class="faint" style="font-size:var(--t-sm);max-width:560px;line-height:1.6;margin-bottom:14px">The products ' + esc(D.name) + ' feeds. Enable a product and its investigations pull from ' + esc(D.name) + '; disable to pause it, or remove it from this integration.</p>' +
      body + '</div>';
  }
  function openProductPicker() {
    var cov = PRODUCT_COVERAGE[IT.openSlug] || (PRODUCT_COVERAGE[IT.openSlug] = {});
    var m = U.modal({ eyebrow: 'PRODUCTS', title: 'Add a product', body: '<div data-ppbody></div>' });
    var q = '', draft = '';
    function paint() {
      var ql = q.toLowerCase();
      var list = PRODUCTS.filter(function (p) { return !ql || p.name.toLowerCase().indexOf(ql) > -1 || (p.area || '').toLowerCase().indexOf(ql) > -1; });
      var body = '<div class="row gap2" style="margin-bottom:10px"><input class="input grow ig-input" data-pdraft placeholder="Create a new product…" value="' + esc(draft) + '"><button class="btn btn--sm btn--accent" data-pcreate' + (draft.trim() ? '' : ' disabled') + '>Create</button></div>' +
        '<div class="search" style="margin-bottom:12px;position:relative">' + ic('search', 14) + '<input class="input" data-pq placeholder="Search your products…" value="' + esc(q) + '">' + (q ? '<button class="btn btn--icon btn--ghost btn--sm" data-pqclear title="Clear search">' + ic('x', 12) + '</button>' : '') + '</div>';
      body += list.length === 0 ? '<p class="faint" style="padding:10px 2px">No products match “' + esc(q) + '”.</p>' :
        list.map(function (p) {
          var added = !!cov[p.id];
          return '<div class="ig-prow" data-prod="' + p.id + '"' + (added ? ' style="opacity:.5"' : '') + '><span class="ig-pa__sw" style="background:' + p.color + '">' + U.initials(p.name) + '</span>' +
            '<div class="col gap1" style="flex:1;min-width:0"><span class="strong" style="font-size:var(--t-sm)">' + esc(p.name) + '</span><span class="faint" style="font-size:var(--t-xs)">' + esc(p.area || 'No area') + '</span></div>' +
            (added ? '<span class="status" style="font-size:var(--t-xs)">' + ic('check', 12) + 'Added</span>' : '<span class="ig-cta">Add ' + ic('plus', 12) + '</span>') + '</div>';
        }).join('');
      U.$('[data-ppbody]', m.node).innerHTML = body;
      var pq = U.$('[data-pq]', m.node); if (pq) pq.addEventListener('input', function () { q = this.value; paint(); U.$('[data-pq]', m.node).focus(); });
      var pqc = U.$('[data-pqclear]', m.node); if (pqc) pqc.addEventListener('click', function () { q = ''; paint(); var i = U.$('[data-pq]', m.node); if (i) i.focus(); });
      var pd = U.$('[data-pdraft]', m.node); if (pd) pd.addEventListener('input', function () { draft = this.value; paint(); U.$('[data-pdraft]', m.node).focus(); });
      var pc = U.$('[data-pcreate]', m.node); if (pc) pc.addEventListener('click', function () { if (!draft.trim()) return; var np = { id: 'p' + (PRODUCTS.length + 1), name: draft.trim(), area: 'New', color: '#1863dc' }; PRODUCTS.push(np); cov[np.id] = 'enabled'; m.close(); U.toast('Product created & added', { kind: 'success' }); renderDetail(); });
      U.$$('[data-prod]', m.node).forEach(function (b) { b.addEventListener('click', function () { var id = this.getAttribute('data-prod'); if (cov[id]) return; cov[id] = 'enabled'; m.close(); U.toast('Product added', { kind: 'success' }); renderDetail(); }); });
    }
    paint();
  }

  /* ============================================================================
     WIRING
     ============================================================================ */
  function wireDetail(connected) {
    var r = root();
    U.$('[data-back]', r).addEventListener('click', backToCatalog);

    U.$$('[data-act]', r).forEach(function (b) {
      b.addEventListener('click', function () {
        var a = this.getAttribute('data-act');
        if (a === 'connect' || a === 'guide') openConnectModal();
        else if (a === 'test') doTest();
        else if (a === 'sync') doSync();
        else if (a === 'pause') { D.paused = !D.paused; U.toast(D.paused ? 'Auto-sync paused' : 'Auto-sync resumed'); renderDetail(); }
        else if (a === 'disconnect') confirmDialog('disconnect');
        else if (a === 'menu') overflowMenu(this);
      });
    });

    if (D.tab === 'Overview') {
      U.$$('[data-rail]', r).forEach(function (b) { b.addEventListener('click', function () { var x = this.getAttribute('data-rail'); if (x === 'test') doTest(); else if (x === 'sync') doSync(); else if (x === 'fields') { D.tab = 'Field mapping'; renderDetail(); } else if (x === 'logs') { D.tab = 'Logs'; renderDetail(); } }); });
    }
    if (D.tab === 'Field mapping') wireFieldMap();
    if (D.tab === 'Products') wireProducts();
  }
  function overflowMenu(anchor) {
    U.menu(anchor, [
      { label: 'Edit credentials', icon: 'edit', onClick: openConnectModal },
      { label: 'Edit field mapping', icon: 'link', onClick: function () { D.tab = 'Field mapping'; renderDetail(); } },
      { label: 'Purge synced data', icon: 'trash', danger: true, onClick: function () { confirmDialog('purge'); } }
    ]);
  }
  function wireFieldMap() {
    var r = root();
    U.$$('[data-stream]', r).forEach(function (row) {
      row.addEventListener('click', function (e) { if (e.target.closest('[data-toggle]')) return; D.active = this.getAttribute('data-stream'); D.fq = ''; renderDetail(); });
    });
    U.$$('[data-toggle]', r).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var st = this.getAttribute('data-toggle'); D.sel[st].enabled = !D.sel[st].enabled; flashSaved(); renderDetail(); }); });
    var fs = U.$('[data-fsearch]', r); if (fs) fs.addEventListener('input', function () { D.fq = this.value; renderDetail(); var n = U.$('[data-fsearch]', root()); if (n) { n.focus(); n.setSelectionRange(D.fq.length, D.fq.length); } });
    var sa = U.$('[data-selall]', r); if (sa) sa.addEventListener('click', function () { D.sel[D.active].selected_fields = null; flashSaved(); renderDetail(); });
    var sn = U.$('[data-selnone]', r); if (sn) sn.addEventListener('click', function () { D.sel[D.active].selected_fields = []; flashSaved(); renderDetail(); });
    U.$$('[data-check]', r).forEach(function (c) { c.addEventListener('click', function (e) { e.stopPropagation(); onToggleField(this.getAttribute('data-check'), this.getAttribute('data-on') === '1'); }); });
    U.$$('[data-twirl]', r).forEach(function (t) { t.addEventListener('click', function () { var p = this.getAttribute('data-twirl'); D.fopen[p] = !(D.fopen[p] !== undefined ? D.fopen[p] : true); renderDetail(); }); });
    var ms = U.$('[data-fmsync]', r); if (ms) ms.addEventListener('click', doSync);
  }
  function wireProducts() {
    var r = root();
    var cov = PRODUCT_COVERAGE[IT.openSlug] || (PRODUCT_COVERAGE[IT.openSlug] = {});
    U.$$('[data-prodtoggle]', r).forEach(function (b) { b.addEventListener('click', function () { var id = this.getAttribute('data-prodtoggle'); cov[id] = cov[id] === 'enabled' ? 'disabled' : 'enabled'; U.toast(cov[id] === 'enabled' ? 'Product enabled' : 'Product paused'); renderDetail(); }); });
    U.$$('[data-proddel]', r).forEach(function (b) { b.addEventListener('click', function () { delete cov[this.getAttribute('data-proddel')]; U.toast('Removed from product'); renderDetail(); }); });
    var ap = U.$('[data-addprod]', r); if (ap) ap.addEventListener('click', openProductPicker);
  }

  /* ---------- detail actions ---------- */
  function doTest() {
    if (D.testing) return;
    D.testing = true; renderDetail();
    sleep(700).then(function () { D.testing = false; D.connection.last_test_at = new Date().toISOString(); D.connection.last_test_status = 'live'; renderDetail(); U.toast('Live ✓ — connection ok', { kind: 'success' }); });
  }
  function doSync() {
    if (D.syncing) return;
    D.syncing = true; renderDetail();
    sleep(900).then(function () {
      var records = Math.round(300 + Math.random() * 1500), streamsSynced = Object.keys(D.sel).filter(function (k) { return D.sel[k].enabled; }).length;
      D.syncing = false; D.connection.last_sync_at = new Date().toISOString();
      D.runs.unshift({ id: 'new' + Date.now(), status: 'success', records_total: records, dry_run: false, started_at: new Date().toISOString() });
      renderDetail(); U.toast('Synced ' + fmt(records) + ' records across ' + streamsSynced + ' streams · live', { kind: 'success' });
    });
  }

  /* ---------- connect modal ---------- */
  function openConnectModal() {
    var fields = D.auth_fields || AUTH_FIELDS.api_key, doc = SETUP_DOCS[IT.openSlug];
    var vals = {}; fields.forEach(function (fl) { vals[fl.key] = ''; });
    var guideOpen = true;
    var m = U.modal({ eyebrow: 'CONNECT', title: 'Connect ' + D.name, body: '<div data-cbody></div>',
      foot: [(doc && doc.setupUrl ? U.el('<a class="rlink" href="' + doc.setupUrl + '" target="_blank" rel="noreferrer" style="margin-right:auto;align-self:center;font-size:var(--t-xs)">Open setup page ↗</a>') : U.el('<span style="margin-right:auto"></span>')), U.el('<button class="btn btn--pill" data-close>Cancel</button>'), (function () { var b = U.el('<button class="btn btn--accent btn--pill" data-csubmit disabled>' + ic('plug', 13) + 'Connect</button>'); b.addEventListener('click', submit); return b; })()] });
    function submit() {
      var any = false; for (var k in vals) if (vals[k].trim()) any = true; if (!any) return;
      m.close();
      var it = app(IT.openSlug); it.has_credentials = true; it.status = 'connected';
      D.connection.has_credentials = true; D.connection.status = 'connected';
      U.toast('Connected ✓ — now test or sync', { kind: 'success' }); renderDetail(); refreshSub();
    }
    function paint() {
      var html = '<p class="faint" style="font-size:var(--t-sm);line-height:1.5;margin-bottom:14px">' + ((doc && doc.tagline) || ('Enter your ' + (AUTH_LABEL[D.auth_type] || '').toLowerCase() + ' credentials.')) + ' They’re stored on the connection and used to sync.</p>';
      if (doc) {
        html += '<div class="ig-guide"><button class="ig-guide__head" data-guidetoggle><span class="ig-twirl ' + (guideOpen ? 'ig-twirl--open' : '') + '">' + ic('chevRight', 12) + '</span>How to get these credentials' +
          (doc.setupUrl ? '<a href="' + doc.setupUrl + '" target="_blank" rel="noreferrer" class="rlink" style="margin-left:auto" data-stop>Open setup page ↗</a>' : '') + '</button>' +
          (guideOpen ? '<ol class="ig-guide__steps">' + (doc.steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' + (doc.note ? '<div class="callout callout--accent" style="margin-top:8px">⚠️ ' + esc(doc.note) + '</div>' : '') : '') + '</div>';
      }
      html += '<form data-cform style="margin-top:14px">' + fields.map(function (fl, i) {
        return '<label class="col gap1" style="margin-bottom:12px"><span class="row gap2" style="font-size:var(--t-xs);color:var(--text-2)">' + esc(fl.label || fl.key) + (fl.secret ? '<span class="chip chip--mono">secret</span>' : '') + '</span>' +
          '<input class="input ig-input" type="' + (fl.secret ? 'password' : 'text') + '" placeholder="' + esc(fl.placeholder || '') + '" autocomplete="off" data-field="' + fl.key + '"' + (i === 0 ? ' data-first' : '') + ' value="' + esc(vals[fl.key] || '') + '">' +
          (doc && doc.fieldHelp && doc.fieldHelp[fl.key] ? '<span class="faint" style="font-size:var(--t-xs)">' + esc(doc.fieldHelp[fl.key]) + '</span>' : '') + '</label>';
      }).join('') + '</form>';
      U.$('[data-cbody]', m.node).innerHTML = html;
      var gt = U.$('[data-guidetoggle]', m.node); if (gt) gt.addEventListener('click', function (e) { if (e.target.closest('[data-stop]')) return; guideOpen = !guideOpen; paint(); });
      U.$$('[data-field]', m.node).forEach(function (inp) {
        inp.addEventListener('input', function () { vals[this.getAttribute('data-field')] = this.value; var any = false; for (var k in vals) if (vals[k].trim()) any = true; U.$('[data-csubmit]', m.node).disabled = !any; });
      });
      var fc = U.$('[data-cform]', m.node); if (fc) fc.addEventListener('submit', function (e) { e.preventDefault(); submit(); });
      var ff = U.$('[data-first]', m.node); if (ff) ff.focus();
    }
    paint();
  }

  /* ---------- confirm dialog ---------- */
  function confirmDialog(kind) {
    var cfg = kind === 'disconnect'
      ? { title: 'Disconnect ' + D.name + '?', body: 'This removes the connection and its stream selections. Synced data is not deleted — use Purge for that.', label: 'Disconnect', danger: false }
      : { title: 'Purge ' + D.name + ' data?', body: 'Deletes all of this integration’s synced records and knowledge-graph data. The connection (and credentials) stays — you can re-sync to pull fresh data.', label: 'Purge data', danger: true };
    var go = U.el('<button class="btn btn--pill ' + (cfg.danger ? 'btn--danger' : 'btn--accent') + '">' + cfg.label + '</button>');
    var m = U.modal({ eyebrow: 'CONFIRM', title: cfg.title, body: '<p class="faint" style="font-size:var(--t-sm);line-height:1.6">' + cfg.body + '</p>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), go] });
    go.addEventListener('click', function () {
      m.close();
      if (kind === 'disconnect') {
        var it = app(IT.openSlug); it.has_credentials = false; it.status = 'not_connected';
        D.connection.has_credentials = false; D.connection.status = 'not_connected';
        U.toast('Disconnected'); renderDetail(); refreshSub();
      } else {
        var total = D.streams.reduce(function (a, s) { return a + (s.total_records || 0); }, 0);
        D.streams.forEach(function (s) { s.total_records = 0; }); D.runs = [];
        U.toast('Purged ' + fmt(total) + ' records — connection kept'); renderDetail();
      }
    });
  }

  /* ============================================================================
     SUBNAV + ENTRY
     ============================================================================ */
  function refreshSub() { var el = U.$('#subnav'); if (el && w.SUBNAV.integrations) w.SUBNAV.integrations(el); }
  function render() { if (IT.openSlug) renderDetail(); else renderCatalog(); }

  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.integrations = function (el) {
    /* open connection → sidebar becomes the per-connection tab nav */
    if (IT.openSlug) { subnavDetail(el); return; }
    var cats = [['all', 'grid', 'All', APPS.length], ['connected', 'check', 'Connected', APPS.filter(isConnected).length]];
    CAT_ORDER.forEach(function (c) { var n = APPS.filter(function (a) { return a.category === c; }).length; if (n) cats.push([c.toLowerCase(), 'layers', c, n]); });
    el.innerHTML = U.subnavShell({ sub: 'SETUP', title: 'Integrations',
      body: '<div class="subnav__group">Categories</div>' + cats.map(function (c) { return U.subItem({ icon: c[1], label: c[2], badge: c[3], active: IT.cat === c[0], attr: ' data-cat="' + c[0] + '"' }); }).join('') });
    U.$$('[data-cat]', el).forEach(function (b) { b.addEventListener('click', function () { IT.cat = this.getAttribute('data-cat'); IT.openSlug = null; renderCatalog(); U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-cat') === IT.cat); }); }); });
  };
  function subnavDetail(el) {
    var it = app(IT.openSlug) || {};
    el.innerHTML = U.subnavShell({ sub: 'SETUP', title: it.name || 'Integration',
      body: '<div class="subitem subitem--back" data-back-sub>' + w.icon('chevLeft', 16) + '<span class="subitem__main"><span class="subitem__t">All integrations</span></span></div>' +
        '<div class="subnav__group">Connection</div>' +
        DETAIL_TABS.map(function (t) { return U.subItem({ icon: TAB_ICON[t] || 'file', label: t, active: D.tab === t, attr: ' data-tab="' + t + '"' }); }).join('') });
    U.$('[data-back-sub]', el).addEventListener('click', backToCatalog);
    U.$$('[data-tab]', el).forEach(function (b) { b.addEventListener('click', function () { D.tab = this.getAttribute('data-tab'); D.menuOpen = false; renderDetail(); U.$$('.subitem', el).forEach(function (s) { s.classList.toggle('subitem--active', s.getAttribute('data-tab') === D.tab); }); }); });
  }
  w.VIEWS = w.VIEWS || {};
  w.VIEWS.integrations = render;
})(window);
