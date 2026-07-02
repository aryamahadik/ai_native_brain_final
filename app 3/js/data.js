/* Atmos mock data + a tiny reactive store. No backend — all client state. */
(function (w) {
  var STAGES = ['Identify', 'Validate', 'Decide', 'Act', 'Measure'];
  var STAGE_DOT = { Identify: 'var(--text-3)', Validate: 'var(--info)', Decide: 'var(--warn)', Act: 'var(--accent)', Measure: 'var(--success)' };

  var PRODUCTS = ['Checkout', 'Onboarding', 'Billing', 'Mobile App', 'Cart API', 'Analytics'];
  var MEMBERS = [
    { id: 'al', name: 'Alberto Ruiz', role: 'PM', title: 'Head of Product', email: 'alberto@acme.co', perm: 'Owner', pres: 'online', last: 'now', tz: 'CET · Madrid' },
    { id: 'ng', name: 'Nadia Gomez', role: 'Eng', title: 'Staff Engineer', email: 'nadia@acme.co', perm: 'Admin', pres: 'online', last: '4m', tz: 'PT · San Francisco' },
    { id: 'pk', name: 'Priya Kapoor', role: 'Design', title: 'Product Designer', email: 'priya@acme.co', perm: 'Member', pres: 'away', last: '1h', tz: 'IST · Bangalore' },
    { id: 'jm', name: 'James Mori', role: 'Data', title: 'Data Scientist', email: 'james@acme.co', perm: 'Member', pres: 'dnd', last: '3h', tz: 'JST · Tokyo' },
    { id: 'sl', name: 'Sofia Lindqvist', role: 'Eng', title: 'Engineering Lead', email: 'sofia@acme.co', perm: 'Admin', pres: 'online', last: '20m', tz: 'CET · Stockholm' },
    { id: 'dh', name: 'Derek Hayes', role: 'PM', title: 'Group PM', email: 'derek@acme.co', perm: 'Member', pres: 'offline', last: '2d', tz: 'ET · New York' }
  ];
  function m(id) { return MEMBERS.find(function (x) { return x.id === id; }); }
  function memberByName(name) { return MEMBERS.find(function (x) { return x.name === name; }); }

  function clusters(seed) {
    return [
      { title: 'Coupon validation timeouts', kind: 'solution', related: true, count: 184, bars: [6, 9, 7, 12, 16, 14, 19], signals: 'Sentry · Stripe · Support', severity: 'High', freq: '~26 / day', trend: '+34%', first: '14d ago', last: '12m ago' },
      { title: 'Apple Pay sheet dismissed', kind: 'solution', related: true, count: 96, bars: [4, 5, 8, 6, 9, 11, 8], signals: 'Mobile RUM · Session replay', severity: 'Medium', freq: '~13 / day', trend: '+12%', first: '9d ago', last: '40m ago' },
      { title: 'Tax line recompute jitter', kind: 'solution', related: false, count: 41, bars: [3, 2, 4, 3, 5, 4, 6], signals: 'Datadog APM', severity: 'Low', freq: '~6 / day', trend: '+4%', first: '21d ago', last: '2h ago' },
      { title: 'Users say checkout “feels slow” on mobile', kind: 'statement', related: true, count: 73, bars: [5, 6, 5, 8, 7, 9, 8], signals: 'Support · App reviews · NPS', severity: 'Medium', freq: '~10 / day', trend: '+9%', first: '18d ago', last: '1h ago' },
      { title: 'Promo banner blamed for confusion', kind: 'statement', related: false, count: 28, bars: [2, 3, 2, 4, 3, 3, 5], signals: 'Support · Twitter', severity: 'Low', freq: '~4 / day', trend: '+2%', first: '11d ago', last: '5h ago' }
    ];
  }
  function hypotheses() {
    return [
      { t: 'Coupon service cold-starts exceed the 800ms checkout budget under burst load', conf: .78, anchored: true, evidence: 6, status: 'Likely', band: 'high', counter: 1, signals: 14, origin: 'investigation',
        rationale: 'Strong temporal and shared-entity grounding on the coupon validator across Datadog, Sentry, GitHub and Stripe. Failures cluster exactly where the validator pool scales from zero.',
        chain: ['Burst load', 'validator cold-start', 'exceeds 800ms budget', 'checkout fails'],
        factors: [['Signal volume', 9], ['Cross-tool corroboration', 8], ['Temporal alignment', 7], ['Entity grounding', 9], ['Counter-evidence', 4]] },
      { t: 'Third-party tax API jitter cascades into the payment step on mobile', conf: .52, anchored: false, evidence: 3, status: 'Possible', band: 'mid', counter: 1, signals: 9, origin: 'investigation',
        rationale: 'Moderate correlation between tax-API p99 and payment failures, concentrated on mobile during the same windows.',
        chain: ['Tax API jitter', 'payment step delay', 'mobile timeout'],
        factors: [['Signal volume', 6], ['Cross-tool corroboration', 5], ['Temporal alignment', 6], ['Entity grounding', 5], ['Counter-evidence', 5]] },
      { t: 'Session resumption drops the cart token after backgrounding the app', conf: .34, anchored: false, evidence: 1, status: 'Unlikely', band: 'low', counter: 1, signals: 5, origin: 'hypothesis',
        rationale: 'Weak — only session-replay anecdotes, no cross-tool corroboration yet, and desktop is unaffected.',
        chain: ['App backgrounded', 'session resume', 'cart token lost'],
        factors: [['Signal volume', 3], ['Cross-tool corroboration', 2], ['Temporal alignment', 4], ['Entity grounding', 3], ['Counter-evidence', 6]] }
    ];
  }
  function solutions() {
    return [
      { t: 'Pre-warm coupon validators + cache the rule set at the edge', current: true, effort: 'M', signals: 5, verdict: 'worth it', hyp: 0, origin: 'default',
        detail: 'Keep a warm pool of validators and cache the rule set at the edge so the first request under burst doesn’t pay the cold-start penalty.',
        srcLabel: 'Generated by Atmos from the anchored hypothesis',
        aligns: 'The hypothesis blames coupon-service cold-starts blowing the 800ms budget under burst. Pre-warming validators and edge-caching the rule set removes that cold-start directly — it attacks the exact mechanism the hypothesis names, not a downstream symptom.',
        how: 'Compile the promo rule set and push it to the edge cache, and keep a small always-warm pool of validator instances so the first request in a burst skips the cold start entirely. Invalidate the cache on any rule change.',
        outcome: 'Coupon validation p99 stays under the 800ms checkout budget even under 4× burst load. Expected ≥60% drop in checkout failure rate and ~$1.4M/quarter revenue recovered.',
        impact: { metric: 'Checkout success rate', northstar: true, current: '91.2%', target: '97.0%', lift: '+5.8pp', dollars: '$1.4M / qtr', conf: 0.78, window: 'measured over 14 days post-ship', drill: { label: 'Checkout success rate', count: 427, type: 'metric' } },
        secondary: [ { label: 'Coupon p99 latency', from: '812ms', to: '≤300ms' }, { label: 'Checkout failure rate', from: '8.8%', to: '≤3.5%' } ],
        risks: [ 'Stale edge cache if invalidation lags a rule change', 'Warm pool adds ~$3k/mo infra' ],
        team: [ { role: 'Backend', count: 2, who: ['ng', 'sl'] }, { role: 'SRE', count: 1, who: ['sl'] }, { role: 'QA', count: 1, who: ['jm'] } ],
        plan: [
          { name: 'Edge-cache the coupon rule set', role: 'Backend', who: 'ng', devDays: 6, flow: 'tech', means: 'Compile the promo rule set into a static artifact and push it to the CDN edge so the validator reads it locally instead of cold-calling the rules service on every request.', subs: ['Build the rule-set compiler', 'Wire CDN distribution + signing', 'Read-through fallback to origin on miss'] },
          { name: 'Pre-warm the validator pool', role: 'SRE', who: 'sl', devDays: 4, flow: 'tech', means: 'Keep a small always-warm pool of validator instances so the first request in a burst skips the cold start. Autoscale ahead of predicted bursts.', subs: ['Min-instance floor + warmup probe', 'Predictive scale-up on burst signal'] },
          { name: 'Cache invalidation on rule change', role: 'Backend', who: 'ng', devDays: 3, flow: 'tech', means: 'Any change to a promo rule must purge and re-push the edge artifact within seconds, or checkout could honor a stale rule.', subs: ['Hook rule-save → purge', 'Versioned artifact + staleness alarm'] },
          { name: 'Load test @ 4× burst', role: 'QA', who: 'jm', devDays: 3, flow: 'tech', means: 'Prove p99 holds under 4× the worst observed burst before shipping — the bar the hypothesis sets.', subs: ['Replay the 14:02 burst at 4×', 'Assert p99 ≤ 300ms gate in CI'] }
        ] },
      { t: 'Move tax recompute off the critical path (async confirm)', current: false, effort: 'L', signals: 3, verdict: 'worth it', hyp: 1, origin: 'default',
        detail: 'Decouple the flaky third-party tax call from the payment step by confirming tax asynchronously after authorization.',
        srcLabel: 'Generated by Atmos from the anchored hypothesis',
        aligns: 'The hypothesis is that third-party tax-API jitter cascades into the payment step on mobile. Moving tax recompute off the critical path means a slow or jittery tax call can no longer block payment — it severs the exact cascade the hypothesis describes.',
        how: 'Authorize payment first, then recompute and confirm tax asynchronously. If the tax service is slow or jittery, the checkout no longer blocks on it; a follow-up job reconciles the final amount.',
        outcome: 'The third-party tax API leaves the critical path, so its jitter can’t cascade into payment. Mobile timeouts during tax spikes are eliminated.',
        impact: { metric: 'Mobile checkout timeout rate', northstar: false, current: '4.1%', target: '0.6%', lift: '-3.5pp', dollars: '$0.6M / qtr', conf: 0.62, window: 'measured over 21 days post-ship', drill: { label: 'Mobile timeout rate', count: 96, type: 'metric' } },
        secondary: [ { label: 'Tax API on critical path', from: 'yes', to: 'no' }, { label: 'Payment auth p95', from: '1.4s', to: '≤700ms' } ],
        risks: [ 'Async reconcile must be idempotent or amounts drift', 'Edge case: tax > authorized amount needs re-auth' ],
        team: [ { role: 'Backend', count: 2, who: ['ng', 'sl'] }, { role: 'QA', count: 1, who: ['jm'] } ],
        plan: [
          { name: 'Authorize-first checkout refactor', role: 'Backend', who: 'ng', devDays: 8, flow: 'tech', means: 'Re-order the checkout so the card authorizes before tax is finalized — the structural change that takes tax off the blocking path.', subs: ['Split auth from capture', 'Provisional-amount auth', 'Feature-flag rollout'] },
          { name: 'Async tax reconcile job', role: 'Backend', who: 'sl', devDays: 5, flow: 'tech', means: 'A background job recomputes the real tax after auth and captures the final amount, retrying around tax-service jitter.', subs: ['Reconcile worker + retry/backoff', 'Capture-adjust on final amount'] },
          { name: 'Idempotency + rollback safety', role: 'Backend', who: 'ng', devDays: 4, flow: 'tech', means: 'Guarantee a reconcile can run twice without double-charging, and roll back cleanly if tax exceeds the authorized amount.', subs: ['Idempotency keys', 'Re-auth path for over-amount'] },
          { name: 'Mobile regression suite', role: 'QA', who: 'jm', devDays: 3, flow: 'tech', means: 'Cover the new async states on mobile so the fix doesn’t introduce a worse failure than it removes.', subs: ['State-machine test matrix', 'Chaos-test tax timeouts'] }
        ] },
      { t: 'Persist cart token to secure storage across app lifecycle', current: false, effort: 'S', signals: 2, verdict: 'maybe', hyp: 2, origin: 'signal',
        detail: 'Write the cart token to secure storage so backgrounding the app can’t drop it.',
        srcLabel: 'Spun up from an incoming signal',
        aligns: 'The hypothesis is that session resumption drops the cart token after the app is backgrounded. Persisting the token to OS secure storage and rehydrating it on resume keeps the token alive across the exact lifecycle event the hypothesis points to — though it stays lower-confidence until the session hypothesis is validated.',
        how: 'Persist the cart token to the OS secure storage and rehydrate it on resume, so app lifecycle events (backgrounding, low-memory kills) can’t lose it.',
        outcome: 'Carts survive backgrounding; token-loss failures on mobile are eliminated. Lower-confidence fix — gated on validating the session hypothesis first.',
        impact: { metric: 'Token-loss failure rate', northstar: false, current: '1.2%', target: '0.1%', lift: '-1.1pp', dollars: '$0.3M / qtr', conf: 0.41, window: 'gated on validating the session hypothesis', drill: { label: 'Token-loss failures', count: 62, type: 'signal' } },
        secondary: [ { label: 'Carts surviving background', from: '88%', to: '99.5%' } ],
        risks: [ 'Lower confidence — desktop is unaffected, so this may not be the main cause', 'Secure-storage APIs differ iOS vs Android' ],
        team: [ { role: 'Mobile', count: 1, who: ['pk'] }, { role: 'QA', count: 1, who: ['jm'] } ],
        plan: [
          { name: 'Secure-storage write on token issue', role: 'Mobile', who: 'pk', devDays: 3, flow: 'tech', means: 'Write the cart token to OS secure storage the moment it is issued, so a later background-kill can’t lose it.', subs: ['Keychain / Keystore wrapper', 'Encrypt at rest'] },
          { name: 'Rehydrate on resume', role: 'Mobile', who: 'pk', devDays: 2, flow: 'tech', means: 'On app resume, restore the token before any checkout call so the session continues seamlessly.', subs: ['Lifecycle resume hook', 'Silent re-validate token'] },
          { name: 'Lifecycle test matrix', role: 'QA', who: 'jm', devDays: 2, flow: 'tech', means: 'Exercise background / low-memory-kill / cold-resume across devices to confirm the cart actually survives.', subs: ['Backgrounding + OOM kill cases', 'iOS + Android device grid'] }
        ] }
    ];
  }
  function tasks() {
    return [
      { id: 'T1', name: 'Edge cache for coupon rules', who: 'ng', status: 'done', start: 0, len: 3, dep: [] },
      { id: 'T2', name: 'Pre-warm validator pool', who: 'sl', status: 'doing', start: 2, len: 4, dep: ['T1'] },
      { id: 'T3', name: 'Async tax recompute', who: 'ng', status: 'todo', start: 5, len: 5, dep: ['T2'], blocked: true },
      { id: 'T4', name: 'Mobile token persistence', who: 'jm', status: 'todo', start: 6, len: 4, dep: [] },
      { id: 'T5', name: 'Load test @ 4x burst', who: 'sl', status: 'todo', start: 10, len: 3, dep: ['T2', 'T3'] }
    ];
  }
  /* metrics surfaced on Overview — one north star, the internal metrics that compose it,
     and external signals harvested from web scraping. Every entry carries a `drill` ctx. */
  function metrics() {
    return {
      northstar: { label: 'Checkout success rate', value: '91.2%', target: '97.0%', delta: '-5.8pp to target', bad: true, spark: [96, 95, 95, 94, 93, 92, 91], drill: { label: 'Checkout success rate', count: 427, type: 'metric' } },
      internal: [
        { label: 'Checkout failure rate', value: '8.8%', delta: '+2.1pp', bad: true, spark: [5, 5, 6, 6, 7, 8, 9], drill: { label: 'Checkout failures', count: 184, type: 'signal' } },
        { label: 'Coupon p99 latency', value: '812ms', delta: '+34%', bad: true, spark: [5, 6, 6, 8, 9, 12, 16], drill: { label: 'Coupon p99 latency', count: 96, type: 'metric' } },
        { label: 'Mobile conversion', value: '2.4%', delta: '-0.5pp', bad: true, spark: [3, 3, 3, 3, 3, 3, 2], drill: { label: 'Mobile conversion', count: 73, type: 'metric' } },
        { label: 'Promo redemption', value: '61%', delta: '-9pp', bad: true, spark: [70, 69, 68, 66, 64, 63, 61], drill: { label: 'Promo redemption', count: 142, type: 'metric' } }
      ],
      external: { label: 'Negative web mentions', value: 128, delta: '+41 this week', sources: ['twitter', 'reddit', 'trustpilot'], scraped: [
        { site: 'twitter', handle: '@dani_makes', text: 'promo code just errors out every time on mobile checkout 😤', when: '2h', url: 'https://twitter.com' },
        { site: 'reddit', handle: 'r/shopping', text: '“SAVE20 won’t apply at checkout” — anyone else? Third time this week.', when: '6h', url: 'https://reddit.com' },
        { site: 'trustpilot', handle: '★★ review', text: 'Tried to use a discount code three times, payment kept failing. Gave up.', when: '1d', url: 'https://trustpilot.com' },
        { site: 'reddit', handle: 'r/deals', text: 'Their coupon engine is broken on iOS during sales. Works on desktop.', when: '1d', url: 'https://reddit.com' }
      ], drill: { label: 'Negative web mentions (scraped)', count: 128, type: 'signal' } }
    };
  }

  /* post-ship outcome graphs shown in an initiative's Measure phase. One initiative can have several.
     `good` drives the line color (green=metric moved the right way, red=regressed). Launches aggregates ALL of these. */
  function measureGraphs(id) {
    var G = {
      i1: [
        { id: 'i1a', label: 'Checkout failure rate', series: [8.8, 8.6, 9.0, 7.1, 5.0, 3.9, 3.4, 3.1], baseline: '8.8%', current: '3.1%', delta: '−63%', good: true, shipped: 'W5' },
        { id: 'i1b', label: 'Coupon p99 latency', series: [812, 790, 820, 540, 360, 330, 318, 312], baseline: '812ms', current: '312ms', delta: '−62%', good: true, shipped: 'W5' },
        { id: 'i1c', label: 'Recovered revenue', series: [0, 40, 90, 320, 620, 950, 1240, 1420], baseline: '$0', current: '$1.42M', delta: '+$1.42M', good: true, shipped: 'W5' }
      ],
      i2: [
        { id: 'i2a', label: 'iOS sign-up completion', series: [61, 60, 62, 64, 68, 71, 73, 74], baseline: '61%', current: '74%', delta: '+13pp', good: true, shipped: 'W4' }
      ],
      i3: [
        { id: 'i3a', label: 'Retry recovery rate', series: [22, 23, 24, 28, 31, 33, 34, 36], baseline: '22%', current: '36%', delta: '+14pp', good: true, shipped: 'W6' },
        { id: 'i3b', label: 'Involuntary churn', series: [4.2, 4.3, 4.1, 4.4, 4.3, 4.5, 4.4, 4.5], baseline: '4.2%', current: '4.5%', delta: '+0.3pp', good: false, shipped: 'W6' }
      ],
      i4: [
        { id: 'i4a', label: 'Cart API p99', series: [240, 250, 262, 300, 410, 520, 610, 680], baseline: '240ms', current: '680ms', delta: '+183%', good: false, shipped: 'W4' }
      ],
      i5: [
        { id: 'i5a', label: 'Funnel coverage', series: [54, 58, 63, 69, 74, 79, 83, 86], baseline: '54%', current: '86%', delta: '+32pp', good: true, shipped: 'W2' }
      ],
      i6: [
        { id: 'i6a', label: 'Audit-log coverage', series: [72, 74, 78, 85, 91, 96, 98, 99], baseline: '72%', current: '99%', delta: '+27pp', good: true, shipped: 'W3' }
      ]
    };
    return G[id] || [];
  }

  var INITIATIVES = [
    { id: 'i1', name: 'Promo-code failures at checkout', type: 'Problem', category: 'Quick fix', impact: 'High', product: 'Checkout', stage: 'Act', signals: 427, conf: .74, tc: [14, 9, 5], owner: 'al', assignee: 'ng', updated: '2h', stale: false, archived: false,
      problem: 'A measurable share of checkout sessions fail when a promo code is applied — concentrated on mobile during traffic bursts. Revenue at risk is ~$2.3M/quarter.' },
    { id: 'i2', name: 'Mobile sign-up drop after v2.3', type: 'Problem', category: 'Quality', impact: 'High', product: 'Onboarding', stage: 'Validate', signals: 162, conf: .61, tc: [8, 11, 6], owner: 'pk', assignee: 'sl', updated: '5h', stale: false, archived: false,
      problem: 'Sign-up completion dropped after the v2.3 release, isolated to iOS. The new permission prompt appears to interrupt the verification step.' },
    { id: 'i3', name: 'Reduce Stripe involuntary churn', type: 'Opportunity', category: 'Cost saving', impact: 'Medium', product: 'Billing', stage: 'Decide', signals: 96, conf: .56, tc: [5, 7, 9], owner: 'jm', assignee: null, updated: '1d', stale: false, archived: false,
      problem: 'Failed card charges drive avoidable churn. Smarter retry timing and pre-dunning notices could recover a meaningful fraction.' },
    { id: 'i4', name: 'Datadog latency spike on cart API', type: 'Problem', category: 'Quality', impact: 'Medium', product: 'Cart API', stage: 'Identify', signals: 53, conf: .42, tc: [12, 4, 3], owner: 'al', assignee: 'ng', updated: '3h', stale: true, archived: false,
      problem: 'p99 latency on the cart API has crept up over two weeks. Source not yet isolated — could be a downstream dependency or a noisy-neighbor effect.' },
    { id: 'i5', name: 'Expand Mixpanel funnel coverage', type: 'Opportunity', category: 'Growth', impact: 'Low', product: 'Analytics', stage: 'Measure', signals: 38, conf: .81, tc: [6, 8, 10], owner: 'dh', assignee: 'pk', updated: '2d', stale: false, archived: false,
      problem: 'Instrument the gaps in the activation funnel so future initiatives start from complete signal rather than guesswork.' },
    { id: 'i6', name: 'SOC-2 audit log gaps', type: 'Problem', category: 'Compliance', impact: 'High', product: 'Billing', stage: 'Validate', signals: 64, conf: .66, tc: [9, 5, 7], owner: 'sl', assignee: 'jm', updated: '6h', stale: false, archived: false,
      problem: 'Several privileged actions are not captured in the immutable audit log, creating a gap against SOC-2 CC7 controls ahead of the renewal audit.' },
    { id: 'i7', name: 'Legacy coupon engine deprecation', type: 'Opportunity', category: 'Cost saving', impact: 'Low', product: 'Checkout', stage: 'Identify', signals: 12, conf: .29, tc: [4, 3, 2], owner: 'al', assignee: null, updated: '4d', stale: false, archived: true,
      problem: 'The v1 coupon engine is costly to maintain and overlaps with the new rules service. Candidate for sunset once parity is confirmed.' }
  ];

  /* attach per-initiative detail generators (computed lazily, kept on the object) */
  INITIATIVES.forEach(function (it) {
    it.stageIdx = STAGES.indexOf(it.stage);
    it._clusters = clusters(it.id);
    it._hyp = hypotheses();
    it._sol = solutions();
    it._tasks = tasks();
    it._metrics = metrics();
    it._measure = measureGraphs(it.id);
    it.files = [
      { name: 'Checkout incident timeline.pdf', kind: 'pdf', size: '1.2 MB', by: 'ng' },
      { name: 'Coupon load test results.csv', kind: 'csv', size: '88 KB', by: 'sl' }
    ];
  });

  /* ---------- chat threads + the agentic reasoning trace ---------- */
  var CHAT_THREADS = [
    { id: 'c1', title: 'Vendor contract conflicts', when: '2m', pinned: true,
      messages: [
        { role: 'user', text: 'Any clauses in our vendor contracts that conflict with our standard terms?' },
        { role: 'assistant', answer: 'Three of 1,240 reviewed documents contain conflicting clauses. **Amberline MSA §7.2** caps liability below our standard floor [1]; **Northwind SOW** grants perpetual license where we require term-limited [2]; **Vantage DPA** omits the sub-processor notice window [3]. I’ve flagged all three to the Billing initiative.',
          cites: [{ n: 1, src: 'Amberline_MSA.pdf', loc: '§7.2' }, { n: 2, src: 'Northwind_SOW.pdf', loc: 'p.4' }, { n: 3, src: 'Vantage_DPA.pdf', loc: '§3' }],
          trace: [
            { tool: 'plan', label: 'Plan the approach', detail: 'Decompose into: locate contracts → extract terms → compare to standard → flag deltas', ms: 420 },
            { tool: 'brain', label: 'Search internal brain nodes', detail: 'Matched 1,240 contract docs across 4 sources', chips: ['contracts/MSA', 'contracts/SOW', 'contracts/DPA', 'standard-terms'], ms: 1180 },
            { tool: 'web', label: 'Cross-reference standard terms', detail: 'Pulled the canonical standard-terms template v4', results: [{ t: 'Standard Terms v4 — Legal wiki', d: 'internal' }, { t: 'Liability floor policy', d: 'internal' }], ms: 760 },
            { tool: 'read', label: 'Read 3 candidate documents', detail: 'OCR + clause segmentation on Amberline, Northwind, Vantage', ms: 2240 },
            { tool: 'analyze', label: 'Compare clauses', detail: 'Diffed each clause against the standard floor', findings: ['Amberline §7.2 liability cap < floor', 'Northwind grants perpetual license', 'Vantage missing sub-processor notice'], ms: 1530 },
            { tool: 'reason', label: 'Assess materiality', detail: 'All three are material; Amberline is highest risk given open exposure', ms: 640 },
            { tool: 'synthesize', label: 'Draft the answer', detail: 'Compose with inline citations to source clauses', ms: 880 }
          ] }
      ] },
    { id: 'c2', title: 'Q3 churn drivers', when: '1h', pinned: false, messages: [{ role: 'user', text: 'What drove the Q3 churn spike?' }] },
    { id: 'c3', title: 'SOC-2 control gaps', when: 'Yesterday', pinned: false, messages: [{ role: 'user', text: 'Summarize our open SOC-2 control gaps.' }] },
    { id: 'c4', title: 'Pricing elasticity by segment', when: '2d', pinned: false, messages: [] },
    { id: 'c5', title: 'Onboarding drop-off analysis', when: '4d', pinned: false, messages: [] }
  ];
  /* the toolkit the agent can invoke (the "100 tools" — representative set) */
  var TOOLS = {
    plan:       { name: 'plan',        icon: 'target', label: 'Plan' },
    brain:      { name: 'brain_search', icon: 'share', label: 'Brain search' },
    web:        { name: 'web_search',  icon: 'search', label: 'Web search' },
    read:       { name: 'read_doc',    icon: 'file',   label: 'Read' },
    analyze:    { name: 'analyze',     icon: 'chart',  label: 'Analyze' },
    reason:     { name: 'reason',      icon: 'spark',  label: 'Reason' },
    compute:    { name: 'compute',     icon: 'bolt',   label: 'Compute' },
    synthesize: { name: 'synthesize',  icon: 'edit',   label: 'Synthesize' }
  };

  /* ---------- inbox (notification center) ----------
     Every notification has a `kind` that the system actually emits. Each kind drives
     its own reading-pane template in views/inbox.js (TYPES registry). Shared fields:
     id, kind, title, from, when, unread, body, initiative, tags. Kind-specific fields
     are documented inline. Keep this taxonomy in sync with TYPES in inbox.js. */
  var INBOX = [
    /* MEETING — a captured meeting (notes / action items / signals). meta + actionItems. */
    { id: 'm1', kind: 'meeting', title: 'Checkout incident review', from: 'Nadia Gomez', when: '8m', unread: true,
      body: 'Atmos captured this meeting and routed 2 of 3 action items into the active initiative.',
      initiative: 'i1', tags: ['action items', 'recording'],
      meta: { dur: '52m', actions: 3, signals: 2, decisions: 1 },
      actionItems: [
        { t: 'Edge-cache the promo-rule set + keep a warm validator floor', who: 'ng', routed: true },
        { t: 'Load-test checkout at 4× the worst burst before ship', who: 'sl', routed: true },
        { t: 'Confirm Stripe webhook retry budget with finance', who: 'al', routed: false }
      ] },
    /* MENTION — someone @mentioned or replied to you. thread + quote (the message). */
    { id: 'm2', kind: 'mention', title: 'Sofia mentioned you in SOC-2 audit log gaps', from: 'Sofia Lindqvist', when: '34m', unread: true,
      body: 'You were tagged in a thread that needs an owner decision before Friday.',
      initiative: 'i6', tags: ['mention'], thread: 'soc2-audit', who: 'sl',
      quote: '@alberto can you confirm the CC7 owner before Friday? The immutable-log gap is blocking the readiness sign-off.' },
    /* SIGNAL — a confidence threshold crossed → decision-ready. conf + threshold + ready. */
    { id: 'm4', kind: 'signal', title: 'Confidence crossed the decision threshold', from: 'Atmos', when: '2h', unread: true,
      body: '“Expand Mixpanel funnel coverage” gathered enough corroborated evidence to decide.',
      initiative: 'i5', tags: ['threshold', 'decision-ready'],
      conf: 0.74, threshold: 0.7, ready: true, solution: 'Expand Mixpanel funnel coverage' },
    /* TASK — an Act task assigned / blocked / at-risk on your Gantt. code + status + assignee + due + blocker. */
    { id: 'm7', kind: 'task', title: 'T4 is at risk of missing its deadline', from: 'Atmos · Act', when: '1h', unread: true,
      body: 'A dependency slipped and pushed the scheduled finish past the committed date.',
      initiative: 'i1', tags: ['act', 'at-risk'],
      code: 'T4', status: 'In Progress', assignee: 'ng', due: 'Tue · D9', atrisk: true,
      blocker: { code: 'T2', name: 'Warm validator pool', who: 'sl' } },
    /* DECISION — a solution is ready for your approval / sign-off. solution + conf + options. */
    { id: 'm8', kind: 'decision', title: 'Decision ready: pick a checkout fix', from: 'Atmos', when: '3h', unread: true,
      body: 'Three candidate solutions were scored. The recommended one clears the bar — approve to spin up Act tasks.',
      initiative: 'i1', tags: ['decision', 'approval'],
      solution: 'Edge-cache rule set + warm floor', conf: 0.78, options: 3 },
    /* LAUNCH — a post-ship Measure metric moved. metric + series + delta + good. */
    { id: 'm9', kind: 'launch', title: 'Dunning recovery moved after ship', from: 'Atmos · Measure', when: '4h', unread: false,
      body: 'A metric on a shipped initiative crossed its baseline. Recovery rate is trending the right way.',
      initiative: 'i3', tags: ['measure', 'improving'],
      metric: 'Involuntary-churn recovery', series: [12, 13, 15, 14, 18, 21, 24], delta: '+9.2pt', good: true, unit: '%' },
    /* INTEGRATION — a connected source changed health. tool + status + detail. */
    { id: 'm10', kind: 'integration', title: 'Datadog sync failed', from: 'Integrations', when: '5h', unread: false,
      body: 'The metrics connector stopped returning data. New latency signals are paused until it reconnects.',
      initiative: null, tags: ['integration', 'error'],
      tool: 'Datadog', status: 'error', detail: 'API token expired · last sync 5h ago · 1 initiative affected' },
    /* MEETING (read) */
    { id: 'm5', kind: 'meeting', title: 'Stripe dunning deep-dive', from: 'James Mori', when: '6h', unread: false,
      body: 'Recording and transcript are ready, with 4 captured signals routed for validation.',
      initiative: 'i3', tags: ['recording', 'transcript'],
      meta: { dur: '1h 04m', actions: 2, signals: 4, decisions: 0 },
      actionItems: [
        { t: 'Tune retry timing windows for involuntary churn', who: 'jm', routed: true },
        { t: 'Flag tax-service jitter to the checkout initiative', who: 'al', routed: true }
      ] },
    /* MENTION (read) */
    { id: 'm6', kind: 'mention', title: 'Nadia replied in Datadog latency spike', from: 'Nadia Gomez', when: '7h', unread: false,
      body: 'A follow-up landed on a thread you’re watching.',
      initiative: 'i4', tags: ['discussion'], thread: 'eng', who: 'ng',
      quote: 'Re-ran the trace — it’s the tax API after all, not the validator pool. Reassigning the root cause.' },
    /* DIGEST — the daily rollup. stats[] each {label, n, route}. */
    { id: 'm11', kind: 'digest', title: 'Your daily digest', from: 'Atmos', when: '9h', unread: false,
      body: 'Here’s what moved across your workspace while you were away.',
      initiative: null, tags: ['digest'],
      stats: [
        { label: 'New signals captured', n: 14, route: '#/data' },
        { label: 'Meetings auto-summarised', n: 3, route: '#/calendar' },
        { label: 'Decisions now ready', n: 2, route: '#/initiatives' },
        { label: 'Act tasks at risk', n: 1, route: '#/tasks', accent: true }
      ] }
  ];

  /* ---------- live chat (channels) ---------- */
  var CHANNELS = [
    { id: 'general', name: 'general', kind: 'channel', unread: 0, members: 24, topic: 'Company-wide announcements and chatter.', lastWho: 'dh', last: 'Welcome to the team 👋', when: '2d', photo: 'https://picsum.photos/seed/general-hq/640/240' },
    { id: 'checkout', name: 'checkout-incident', kind: 'channel', unread: 3, members: 8, active: true, topic: 'Live incident room for promo-code checkout failures.', lastWho: 'jm', last: 'Heads up: Stripe webhook retries doubled overnight', when: '09:40', photo: 'https://picsum.photos/seed/checkout-incident/640/240' },
    { id: 'eng', name: 'eng', kind: 'channel', unread: 0, members: 16, topic: 'Engineering coordination, deploys and on-call.', lastWho: 'sl', last: 'Deploy window moved to 4pm', when: '1d', photo: 'https://picsum.photos/seed/eng-deploys/640/240' },
    { id: 'design', name: 'design', kind: 'channel', unread: 1, members: 9, topic: 'Product design crit, specs and Figma links.', lastWho: 'pk', last: 'New checkout mockups in Figma', when: '3h', photo: 'https://picsum.photos/seed/design-crit/640/240' },
    { id: 'random', name: 'random', kind: 'channel', unread: 0, members: 24, topic: 'Non-work chatter. Be excellent to each other.', lastWho: 'ng', last: 'anyone tried the new coffee place?', when: '5h', photo: 'https://picsum.photos/seed/random-coffee/640/240' }
  ];
  var DMS = [
    { id: 'd-ng', name: 'Nadia Gomez', kind: 'dm', who: 'ng', unread: 2, presence: 'online', last: 'async path is 80% there', when: '09:22' },
    { id: 'd-pk', name: 'Priya Kapoor', kind: 'dm', who: 'pk', unread: 0, presence: 'away', last: 'sounds good, will review the specs', when: '1d' },
    { id: 'd-jm', name: 'James Mori', kind: 'dm', who: 'jm', unread: 0, presence: 'dnd', last: 'linking it to the initiative now', when: '2h' }
  ];
  var CHAT_MSGS = {
    checkout: [
      { who: 'ng', t: 'Pushed the edge-cache fix to staging — coupon validation p99 down to 240ms', when: '09:12' },
      { who: 'sl', t: 'Nice. I’ll point the load test at it this afternoon', when: '09:14' },
      { who: 'al', t: 'Can we get the blocked tax-recompute task unblocked first? It’s on the critical chain', when: '09:21' },
      { who: 'ng', t: 'Working it now — async path is 80% there', when: '09:22' },
      { who: 'jm', t: 'Heads up: Stripe webhook retries doubled overnight, might be related', when: '09:40' }
    ]
  };

  /* ---------- calendar + meetings ---------- */
  var EVENTS = [
    { id: 'e1', day: 1, start: 9, len: 1, title: 'Product sync', kind: 'meeting', who: ['al', 'ng', 'pk'] },
    { id: 'e2', day: 1, start: 11, len: 1.5, title: 'Checkout incident review', kind: 'meeting', who: ['ng', 'sl'], live: true },
    { id: 'e3', day: 2, start: 10, len: 1, title: 'Design crit', kind: 'meeting', who: ['pk', 'al'] },
    { id: 'e4', day: 2, start: 14, len: 2, title: 'Focus: Act cockpit', kind: 'focus', who: ['al'] },
    { id: 'e5', day: 3, start: 9.5, len: 0.5, title: 'Standup', kind: 'meeting', who: ['al', 'ng', 'sl', 'jm'] },
    { id: 'e6', day: 3, start: 13, len: 1, title: 'Stripe dunning deep-dive', kind: 'meeting', who: ['jm', 'al'] },
    { id: 'e7', day: 4, start: 11, len: 1, title: '1:1 Nadia', kind: 'meeting', who: ['al', 'ng'] },
    { id: 'e8', day: 5, start: 15, len: 1, title: 'Launch readiness', kind: 'meeting', who: ['al', 'pk', 'dh'] }
  ];
  var MEETINGS = [
    { id: 'mt1', title: 'Checkout incident review', when: 'Today · 11:00', dur: '52m', status: 'live', who: ['ng', 'sl'], actions: 3, signals: 2, initiative: 'i1',
      transcript: [
        { who: 'ng', t: 'We’re seeing checkout failures cluster exactly when the validator pool scales from zero. The first request in a burst eats the cold start.' },
        { who: 'sl', t: 'Confirmed in Datadog — p99 hit 812ms during the 14:02 burst, then settled once the pool was warm.' },
        { who: 'ng', t: 'So steady-state is fine. It’s purely the scale-from-zero window that blows the 800ms budget.' },
        { who: 'sl', t: 'If we edge-cache the rule set and keep a warm floor, the first request skips the cold call entirely.' },
        { who: 'ng', t: 'Agreed. Let’s also load-test at 4× the worst burst before we ship.' }
      ],
      captured: [
        { type: 'statement', label: 'Validators cold-start under burst', by: 'ng' },
        { type: 'statement', label: 'p99 812ms during the 14:02 burst (Datadog)', by: 'sl' }
      ] },
    { id: 'mt2', title: 'Weekly product sync', when: 'Today · 09:00', dur: '48m', status: 'done', who: ['al', 'ng', 'pk'], actions: 6, signals: 0, initiative: null,
      transcript: [ { who: 'al', t: 'Quick round on each initiative — checkout first.' }, { who: 'ng', t: 'Edge-cache work is in progress, load test next week.' } ], captured: [] },
    { id: 'mt3', title: 'Stripe dunning deep-dive', when: 'Yesterday · 13:00', dur: '1h 04m', status: 'done', who: ['jm', 'al'], actions: 2, signals: 4, initiative: 'i3',
      transcript: [ { who: 'jm', t: 'Most involuntary churn is recoverable with smarter retry timing.' }, { who: 'al', t: 'Tax service jitter also shows up here — worth flagging to checkout.' } ],
      captured: [ { type: 'statement', label: 'Tax service flaky on mobile', by: 'jm' } ] },
    { id: 'mt4', title: 'SOC-2 readiness', when: 'Mon · 15:00', dur: '38m', status: 'done', who: ['sl', 'jm'], actions: 4, signals: 1, initiative: 'i6',
      transcript: [ { who: 'sl', t: 'Several privileged actions aren’t hitting the immutable audit log.' } ], captured: [] }
  ];

  /* ---------- store ---------- */
  var subs = [];
  var Store = {
    state: { initiatives: INITIATIVES, products: PRODUCTS, members: MEMBERS, threads: CHAT_THREADS, inbox: INBOX, channels: CHANNELS, dms: DMS, chatMsgs: CHAT_MSGS, events: EVENTS, meetings: MEETINGS, theme: 'light', zoom: 0.8, zoomAuto: true, collapsed: false, workspace: 'Acme Capital' },
    STAGES: STAGES, STAGE_DOT: STAGE_DOT, TOOLS: TOOLS,
    member: m,
    memberByName: memberByName,
    thread: function (id) { return CHAT_THREADS.find(function (x) { return x.id === id; }); },
    subscribe: function (fn) { subs.push(fn); },
    emit: function () { subs.forEach(function (f) { f(); }); },
    getInitiative: function (id) { return INITIATIVES.find(function (x) { return x.id === id; }); },
    addInitiative: function (data) {
      var it = Object.assign({ id: 'i' + (INITIATIVES.length + 1), signals: 0, conf: 0.05, tc: [1, 1, 1], updated: 'now', stale: false, archived: false, stageIdx: 0, _clusters: clusters('n'), _hyp: hypotheses(), _sol: solutions(), _tasks: tasks(), files: [] }, data);
      INITIATIVES.unshift(it); this.emit(); return it;
    },
    addEvent: function (data) {
      var ev = Object.assign({ id: 'ev' + (EVENTS.length + 1) + '_' + Math.floor(Math.random() * 1e4), kind: 'meeting', who: ['al'], len: 1 }, data);
      EVENTS.push(ev); this.emit(); return ev;
    },
    advance: function (id) { var it = this.getInitiative(id); if (it && it.stageIdx < STAGES.length - 1) { it.stageIdx++; it.stage = STAGES[it.stageIdx]; it.updated = 'now'; this.emit(); } },
    archive: function (id) { var it = this.getInitiative(id); if (it) { it.archived = !it.archived; this.emit(); } },
    remove: function (id) { var i = INITIATIVES.findIndex(function (x) { return x.id === id; }); if (i >= 0) { INITIATIVES.splice(i, 1); this.emit(); } }
  };
  w.Store = Store;
})(window);
