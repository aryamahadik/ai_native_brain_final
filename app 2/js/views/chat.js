/* ============================================================================
   CHAT — AI workspace. The centerpiece is the agentic REASONING TIMELINE:
   every tool the agent invokes renders as a consistent step, one after another.
   ========================================================================== */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var CHATST = { lane: 'auto', model: 'Opus 4.8', srcOpen: true, tq: '' };
  var LANES = [
    { k: 'auto', label: 'Auto', icon: 'spark', desc: 'Atmos routes to the best lane' },
    { k: 'chat', label: 'Chat', icon: 'spark', desc: 'Answer from model knowledge — no tools' },
    { k: 'lookup', label: 'Lookup', icon: 'db', desc: 'A count or slice over connected data' },
    { k: 'web', label: 'Web', icon: 'search', desc: 'Live external facts — web search + read page' },
    { k: 'investigate', label: 'Investigate', icon: 'share', desc: 'Deep root-cause over the knowledge graph' }
  ];
  var MODELS = ['Opus 4.8', 'Sonnet 4.6', 'Haiku 4.5'];
  function laneOf(k) { return LANES.find(function (l) { return l.k === k; }) || LANES[0]; }

  /* ---------- reasoning timeline ----------
     The SAME step rail renders every task the agent performs. Each step carries a
     `kind` that maps to a premium glyph + a backend-true label; the kind also decides
     which inline affordances render (badge / code chip / source favicons / scope
     choices / inline widget / confirm gate). This is the live vocabulary mirrored
     from the tech-map: a specific tool/lane streams its own special steps. */
  var KIND = {
    route:         { icon: 'share',   name: 'router' },
    reason:        { icon: 'spark',   name: 'reasoning' },
    lk_understand: { icon: 'filter',  name: '_understand' },
    lk_search:     { icon: 'search',  name: 'search_records' },
    lk_count:      { icon: 'chart',   name: 'count' },
    web_query:     { icon: 'search',  name: 'web_search' },
    web_sources:   { icon: 'layers',  name: 'sources' },
    web_read:      { icon: 'file',    name: 'read_page' },
    web_factcheck: { icon: 'check',   name: 'fact_check' },
    deep_plan:     { icon: 'layers',  name: 'plan' },
    deep_finding:  { icon: 'spark',   name: 'finding' },
    code_search:   { icon: 'search',  name: 'grep' },
    code_read:     { icon: 'file',    name: 'read' },
    code_bash:     { icon: 'bolt',    name: 'run_bash' },
    code_clone:    { icon: 'arrowDn', name: 'clone_repo' },
    code_trace:    { icon: 'share',   name: 'trace' },
    rjr:           { icon: 'share',   name: 'rjr_stage' },
    agent:         { icon: 'bolt',    name: 'tool_call' },
    scrape_search: { icon: 'search',  name: 'scrape_search' },
    scrape_target: { icon: 'file',    name: 'target' },
    scrape_confirm:{ icon: 'globe',   name: 'confirm_gate' },
    memory_recall: { icon: 'refresh', name: 'memory_search' },
    memory_write:  { icon: 'archive', name: 'memory_write' },
    file_ocr:      { icon: 'file',    name: 'ocr_extract' },
    widget:        { icon: 'grid',    name: 'show_widget' },
    elicit:        { icon: 'help',    name: 'ask_user_input' },
    skill:         { icon: 'file',    name: 'read_skill' },
    selfcheck:     { icon: 'refresh', name: 'self_verify' },
    error:         { icon: 'flag',    name: 'tool_error' }
  };
  function toolMeta(k) { return S.TOOLS[k] || { name: k, icon: 'spark', label: k }; }
  function badgesHtml(b) {
    if (!b) return '';
    return (Array.isArray(b) ? b : [b]).map(function (x) {
      return '<span class="tbadge' + (x.tone ? ' tbadge--' + x.tone : '') + '">' + esc(x.txt) + '</span>';
    }).join('');
  }
  function chipHtml(c) {
    return '<span class="tcode">' + (c.dot ? '<span class="tcode__dot" style="background:' + esc(c.dot) + '"></span>' : '') + esc(c.txt) + '</span>';
  }
  function favicon(dom) { return 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(dom) + '&sz=64'; }
  /* ----- legacy step output (chips/results/findings) ----- */
  function stepOut(s) {
    if (s.chips) return '<div class="tstep__out"><div class="tchip-row">' + s.chips.map(function (c) { return '<span class="tchip">' + esc(c) + '</span>'; }).join('') + '</div></div>';
    if (s.results) return '<div class="tstep__out">' + s.results.map(function (r) { return '<div class="tres">' + w.icon('link', 13) + '<span>' + esc(r.t) + '</span><span class="tres__d">' + esc(r.d) + '</span></div>'; }).join('') + '</div>';
    if (s.findings) return '<div class="tstep__out">' + s.findings.map(function (f) { return '<div class="tfind"><span class="dot" style="margin-top:5px"></span><span>' + esc(f) + '</span></div>'; }).join('') + '</div>';
    return '';
  }
  /* ===== step-specific output visualizers — each step kind gets its OWN way of
     showing its result (a web search → a result list; a grep → file matches; a
     count → a stat block; an OCR → page blocks; …). Driven by step.out = {type, …} ===== */
  function roHead(icon, label) { return '<div class="ro__h">' + w.icon(icon, 12) + '<span>' + esc(label) + '</span></div>'; }
  function outBox(o) {
    switch (o.type) {
      case 'results': // web search → a box listing every site found
        return '<div class="ro ro-results">' + (o.label ? roHead('search', o.label) : '') +
          o.items.map(function (r) { return '<div class="ro-result"><img class="ro-fav" src="' + favicon(r.dom) + '" alt="" loading="lazy">' +
            '<span class="ro-result__t">' + esc(r.title) + '</span><span class="ro-result__u">' + esc(r.dom) + '</span></div>'; }).join('') + '</div>';
      case 'page': // read_page → the closed page + grounded excerpt
        return '<div class="ro ro-page"><div class="ro-page__h"><img class="ro-fav" src="' + favicon(o.dom) + '" alt="">' + esc(o.title || o.dom) + '<span class="ro-page__u">' + esc(o.dom) + '</span></div><p class="ro-page__q">“' + esc(o.quote) + '”</p></div>';
      case 'filters': // _understand → structured key=value predicates
        return '<div class="ro ro-filters">' + o.items.map(function (f) { return '<span class="ro-filter"><b>' + esc(f.k) + '</b>' + esc(f.v) + '</span>'; }).join('') + '</div>';
      case 'count': // count → a single grounded stat
        return '<div class="ro ro-count"><b>' + esc(o.v) + '</b><span>' + esc(o.l) + '</span>' + (o.note ? '<em>' + esc(o.note) + '</em>' : '') + '</div>';
      case 'recall': // memory/conversation search → recalled snippets
        return '<div class="ro ro-recall">' + o.items.map(function (m) { return '<div class="ro-msg"><span class="ro-msg__who">' + esc(m.who) + '</span><span class="ro-msg__t">' + esc(m.t) + '</span><span class="ro-msg__meta">' + esc(m.meta) + '</span></div>'; }).join('') + '</div>';
      case 'matches': // grep → file:line matches with snippet
        return '<div class="ro ro-matches">' + o.items.map(function (m) { return '<div class="ro-match"><span class="ro-match__f">' + (m.dot ? '<span class="tcode__dot" style="background:' + esc(m.dot) + '"></span>' : '') + esc(m.file) + '</span><code class="ro-match__c">' + esc(m.snip) + '</code></div>'; }).join('') + '</div>';
      case 'code': // read → a code region with line numbers
        return '<div class="ro ro-code"><div class="ro-code__h">' + (o.dot ? '<span class="tcode__dot" style="background:' + esc(o.dot) + '"></span>' : '') + esc(o.file) + '</div><pre class="ro-code__b">' + o.lines.map(function (l) { return '<span class="ro-code__ln">' + esc(l.n) + '</span>' + esc(l.t) + (l.hi ? '' : ''); }).join('\n') + '</pre></div>';
      case 'bash': // run_bash → a terminal block
        return '<div class="ro ro-bash"><div class="ro-bash__cmd"><span class="ro-bash__p">$</span>' + esc(o.cmd) + '</div>' + (o.out ? '<div class="ro-bash__out">' + o.out.map(esc).join('<br>') + '</div>' : '') + (o.exit != null ? '<div class="ro-bash__exit">exit ' + esc(o.exit) + '</div>' : '') + '</div>';
      case 'repo': // clone_repo → a repo card
        return '<div class="ro ro-repo">' + w.icon('share', 14) + '<span class="ro-repo__n">' + esc(o.name) + '</span><span class="ro-repo__m">' + esc(o.meta) + '</span></div>';
      case 'tree': // trace → callers/callees
        return '<div class="ro ro-tree">' + o.items.map(function (t) { return '<div class="ro-tree__row">' + w.icon('arrowR', 12) + '<code>' + esc(t) + '</code></div>'; }).join('') + '</div>';
      case 'plan': // deep plan → numbered sub-questions
        return '<ol class="ro ro-plan">' + o.items.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ol>';
      case 'finding': // a grounded finding with its evidence
        return '<div class="ro ro-finding">' + w.icon('star', 13) + '<div><div class="ro-finding__t">' + esc(o.t) + '</div>' + (o.src ? '<div class="ro-finding__s">' + esc(o.src) + '</div>' : '') + '</div></div>';
      case 'ocr': // OCR → extracted page blocks preview
        return '<div class="ro ro-ocr">' + roHead('file', o.label || 'Extracted blocks') + '<div class="ro-ocr__pages">' + o.pages.map(function (pg) { return '<div class="ro-ocr__pg">' + pg.map(function (wd) { return '<i style="width:' + wd + '%"></i>'; }).join('') + '</div>'; }).join('') + '</div></div>';
      case 'bars': // breakdown → horizontal bar list
        return '<div class="ro ro-barlist">' + (o.label ? roHead('chart', o.label) : '') + o.items.map(function (b) { return '<div class="ro-bar"><span>' + esc(b.l) + '</span><i style="width:' + b.pct + '%"></i><b>' + esc(b.v) + '</b></div>'; }).join('') + '</div>';
      case 'funnel': // PPR recall → node reduction
        return '<div class="ro ro-funnel"><span class="ro-funnel__a">' + esc(o.from) + '</span>' + w.icon('arrowR', 14) + '<span class="ro-funnel__b">' + esc(o.to) + '</span><span class="ro-funnel__l">' + esc(o.l || 'nodes kept') + '</span></div>';
      case 'hyps': // hypotheses → ranked list with confidence
        return '<div class="ro ro-hyps">' + o.items.map(function (h, idx) { return '<div class="ro-hyp"><span class="ro-hyp__n">' + (idx + 1) + '</span><span class="ro-hyp__t">' + esc(h.t) + '</span><span class="ro-hyp__c ro-hyp__c--' + esc(h.tone || 'muted') + '">' + esc(h.c) + '</span></div>'; }).join('') + '</div>';
      case 'claims': // fact-check → claim verdicts
        return '<div class="ro ro-claims">' + o.items.map(function (c) { return '<div class="ro-claim ro-claim--' + (c.ok ? 'ok' : 'hedge') + '">' + w.icon(c.ok ? 'check' : 'flag', 12) + '<span>' + esc(c.t) + '</span></div>'; }).join('') + '</div>';
      case 'checks': // self-verify → a checklist
        return '<div class="ro ro-checks">' + o.items.map(function (c) { return '<div class="ro-check">' + w.icon('check', 12) + '<span>' + esc(c) + '</span></div>'; }).join('') + '</div>';
      case 'candidates': // scrape search → candidate URLs
        return '<div class="ro ro-results">' + o.items.map(function (r) { return '<div class="ro-result"><img class="ro-fav" src="' + favicon(r.dom) + '" alt="">' + '<span class="ro-result__t">' + esc(r.title) + '</span><span class="ro-result__u">' + esc(r.dom) + '</span></div>'; }).join('') + '</div>';
      case 'fact': // memory_write → the saved fact card
        return '<div class="ro ro-fact">' + w.icon('archive', 13) + '<div><div class="ro-fact__k">' + esc(o.k) + '</div><div class="ro-fact__v">' + esc(o.v) + '</div></div></div>';
      case 'err': // tool error → a degraded panel
        return '<div class="ro ro-err">' + w.icon('flag', 13) + '<div><div class="ro-err__m">' + esc(o.msg) + '</div>' + (o.note ? '<div class="ro-err__n">' + esc(o.note) + '</div>' : '') + '</div></div>';
    }
    return '';
  }
  /* ----- kind-driven step output (sources / scope choices / inline widget / typed out) ----- */
  function kindOut(s) {
    var out = '';
    if (s.srcs) out += '<div class="tsrcs">' + s.srcs.map(function (r) {
      return '<span class="tsrc"><img class="tsrc__fav" src="' + favicon(r.dom) + '" alt="" loading="lazy">' + esc(r.dom) + '</span>';
    }).join('') + '</div>';
    if (s.choices) out += s.choices.map(function (g) {
      return '<div class="tchoices">' + g.map(function (c) { return '<span class="tchoice' + (c.sel ? ' tchoice--sel' : '') + '">' + esc(c.label) + '</span>'; }).join('') + '</div>';
    }).join('');
    if (s.widget) {
      var wd = s.widget;
      out += '<div class="twidget"><div class="twidget__h">' + w.icon('grid', 12) + esc(wd.title) + '</div>' +
        (wd.kpis ? '<div class="tkpis">' + wd.kpis.map(function (k) { return '<div class="tkpi"><b>' + esc(k.v) + '</b><span>' + esc(k.l) + '</span></div>'; }).join('') + '</div>' : '') +
        (wd.bars ? '<div class="tbars">' + wd.bars.map(function (b) { return '<div class="tbar"><span>' + esc(b.l) + '</span><i style="width:' + b.pct + '%"></i><b>' + esc(b.v) + '</b></div>'; }).join('') + '</div>' : '') +
      '</div>';
    }
    if (s.out) out += outBox(s.out);
    return out;
  }
  function stepHtml(s, state, enter) {
    /* legacy steps (no kind) keep the original card exactly */
    if (!s.kind) {
      var tm = toolMeta(s.tool);
      var lcls = state === 'run' ? 'tstep--run' : state === 'done' ? 'tstep--done' : '';
      if (enter) lcls += ' tstep--enter';
      return '<div class="tstep ' + lcls + '" data-step>' +
        '<div class="tstep__rail"><span class="tstep__dot">' + (state === 'run' ? '<span class="tspin"></span>' : w.icon(tm.icon, 13)) + '</span><span class="tstep__line"></span></div>' +
        '<div class="tstep__body"><div class="tstep__top"><span class="tstep__name">' + esc(s.label) + '</span><span class="tstep__tool">' + esc(tm.name) + '</span>' +
          '<span class="tstep__ms">' + (state === 'run' ? '<span class="thinking"><i></i><i></i><i></i></span>' : (s.ms ? (s.ms / 1000).toFixed(1) + 's' : '')) + '</span></div>' +
        '<div class="tstep__detail">' + esc(s.detail) + '</div>' + (state === 'done' ? stepOut(s) : '') + '</div></div>';
    }
    var st = s.state || state || 'done';
    var k = KIND[s.kind] || { icon: 'spark', name: s.kind };
    var soft = (s.kind === 'reason' || s.kind === 'skill');
    var cls = ['tstep', 'tstep--' + (st === 'run' ? 'run' : st === 'err' ? 'err' : st === 'wait' ? 'wait' : 'done')];
    if (soft) cls.push('tstep--reason');
    if (enter) cls.push('tstep--enter');
    var dot = st === 'run' ? '<span class="tspin"></span>' : w.icon(k.icon, 13);
    var ms = st === 'run' ? '<span class="thinking"><i></i><i></i><i></i></span>' : (s.ms ? (s.ms / 1000).toFixed(1) + 's' : '');
    var name = esc(s.t) + (s.chip ? ' ' + chipHtml(s.chip) : '') + (s.sub ? ' <span class="tstep__sub">— ' + esc(s.sub) + '</span>' : '');
    var detail = s.d ? '<div class="tstep__detail">' + esc(s.d) + '</div>' : '';
    return '<div class="' + cls.join(' ') + '" data-step>' +
      '<div class="tstep__rail"><span class="tstep__dot">' + dot + '</span><span class="tstep__line"></span></div>' +
      '<div class="tstep__body"><div class="tstep__top"><span class="tstep__name">' + name + '</span>' +
        '<span class="tstep__tool">' + esc(k.name) + '</span>' + badgesHtml(s.badge) +
        (s.confirm ? '<span class="tconfirm">' + w.icon('clock', 11) + esc(s.confirm) + '</span>' : '') +
        '<span class="tstep__ms">' + ms + '</span></div>' + detail +
        (st === 'done' || st === 'err' || st === 'wait' ? kindOut(s) : '') + '</div></div>';
  }
  function routeHtml(r) { return '<div class="trace__route">' + w.icon('share', 13) + '<span>' + esc(r.t) + (r.d ? ' <span class="trace__route-d">' + esc(r.d) + '</span>' : '') + '</span></div>'; }
  function traceHtml(trace, opts) {
    opts = opts || {};
    var route = null, steps = trace.filter(function (s) { if (s.kind === 'route') { route = s; return false; } return true; });
    var total = steps.reduce(function (a, s) { return a + (s.ms || 0); }, 0);
    var open = opts.open !== false, live = opts.live;
    return '<div class="trace' + (live ? ' trace--live' : '') + '" data-trace>' +
      '<div class="trace__head" data-tracehead><span class="trace__logo">' + w.icon('spark', 15) + '</span>' +
        '<span class="trace__title">' + (live ? (opts.liveLabel || 'Reasoning') : 'Reasoned across ' + steps.length + ' steps') + '</span>' +
        (live ? '<span class="thinking"><i></i><i></i><i></i></span>' : '') +
        '<span class="trace__meta">' + (live ? 'LIVE' : (total / 1000).toFixed(1) + 'S · ' + steps.length + ' STEPS') + '</span>' + w.icon('chevDown', 14) + '</div>' +
      '<div class="trace__body" data-tracebody style="' + (open ? '' : 'display:none') + '">' +
        (route ? routeHtml(route) : '') +
        steps.map(function (s) { return stepHtml(s, s.state || 'done', open); }).join('') + '</div></div>';
  }

  function messageHtml(msg) {
    if (msg.role === 'user') return '<div class="msg msg--user">' +
      (msg.attach ? '<div class="msg__attach">' + w.icon('file', 14) + esc(msg.attach.name) + '<span class="msg__attach-sz">· ' + esc(msg.attach.size) + '</span></div>' : '') +
      '<div class="msg__bubble">' + esc(msg.text) + '</div></div>';
    /* paused demo turns (confirm-first / scoping) keep the trace LIVE and skip the answer */
    if (msg.paused) return '<div class="msg msg--ai">' +
      '<div class="msg__who"><span class="msg__avatar"><i></i></span><span class="msg__name">Atmos</span></div>' +
      traceHtml(msg.trace, { open: true, live: true, liveLabel: msg.liveLabel }) + '</div>';
    var ans = (msg.answer || '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[(\d+)\]/g, '<span class="cite" data-cite="$1">$1</span>');
    return '<div class="msg msg--ai">' +
      '<div class="msg__who"><span class="msg__avatar"><i></i></span><span class="msg__name">Atmos</span></div>' +
      (msg.trace ? traceHtml(msg.trace, { open: msg.open === true }) : '') +
      '<div class="msg__answer">' + ans + '</div>' +
      '<div class="msg__actions">' + [['copy', 'Copy'], ['regen', 'Regenerate'], ['up', 'Good'], ['down', 'Bad']].map(function (a) { return '<button class="btn btn--icon btn--ghost btn--sm" data-act="' + a[0] + '" title="' + a[1] + '">' + w.icon(a[0] === 'copy' ? 'file' : a[0] === 'regen' ? 'spark' : a[0] === 'up' ? 'arrowUp' : 'arrowDn', 14) + '</button>'; }).join('') + '</div>' +
      '</div>';
  }

  /* ---------- right rail: context & provenance ---------- */
  function railSec(title, chipHtml, bodyHtml) {
    return '<details class="rail-sec" open>' +
      '<summary class="rail-sec__h">' +
        '<span class="rail-sec__hl"><span class="rail-sec__caret">' + w.icon('chevDown', 13) + '</span><span class="eyebrow">' + title + '</span></span>' +
        (chipHtml || '') +
      '</summary>' +
      '<div class="rail-sec__body">' + bodyHtml + '</div>' +
    '</details>';
  }
  function railHtml(thread) {
    var lastAns = null; (thread.messages || []).forEach(function (m) { if (m.role === 'assistant') lastAns = m; });
    return '<aside class="split__rail" id="chatrail">' +
      '<div class="rail-top"><span class="eyebrow">CONTEXT</span>' +
        '<button class="btn btn--icon btn--ghost btn--sm" data-railtoggle title="Collapse panel">' + w.icon('chevRight', 15) + '</button></div>' +
      railSec('CONNECTED SOURCES', '<span class="chip chip--mono">4</span>',
        [['Stripe', '2m'], ['Sentry', '5m'], ['Zendesk', '12m'], ['Notion', '1h']].map(function (s) {
          return '<div class="src-row" data-source="' + esc(s[0]) + '" title="Open ' + esc(s[0]) + ' nodes in Data" style="display:flex;align-items:center;gap:8px;padding:6px 4px;margin:0 -4px;border-radius:var(--r-sm);cursor:pointer">' + U.brandLogo(s[0], 18) + '<span style="font-size:var(--t-xs);color:var(--text)">' + s[0] + '</span><span class="status none" style="margin-left:auto;font-size:9px"><span class="dot dot--success"></span>' + s[1] + '</span>' + w.icon('arrowR', 12) + '</div>';
        }).join('')) +
      (lastAns && lastAns.cites ? railSec('PROVENANCE', '<span class="chip chip--mono">' + lastAns.cites.length + '</span>',
        lastAns.cites.map(function (c) { return '<div class="tres" data-fileopen="' + esc(c.src) + '" style="margin-bottom:6px;cursor:pointer">' + U.fileBadge(c.src.split('.').pop(), 22) + '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(c.src) + '</span><span class="tres__d">' + esc(c.loc) + '</span></div>'; }).join('')) : '') +
      railSec('SUGGESTED FOLLOW-UPS', '',
        ['Draft remediation for Amberline §7.2', 'Which initiative owns each fix?', 'Compare to last quarter’s review'].map(function (q) {
          return '<div class="suggest__card" data-ask="' + esc(q) + '" style="margin-bottom:8px"><div class="row gap2" style="font-size:var(--t-xs);color:var(--text-2)">' + w.icon('arrowR', 13) + esc(q) + '</div></div>';
        }).join('')) +
      '</aside>';
  }

  function render(root, arg) {
    var thread = S.thread(arg) || S.state.threads[0];
    var hasMsgs = thread.messages && thread.messages.length;
    root.innerHTML =
      '<div class="chat">' +
        '<div class="chat__main">' +
          '<button class="btn btn--icon btn--ghost btn--sm rail-reopen" data-railreopen title="Show context panel">' + w.icon('chevLeft', 15) + '</button>' +
          '<div class="chat__scroll" id="chatscroll"><div class="chat__col" id="chatcol">' +
            (hasMsgs ? thread.messages.map(messageHtml).join('') : emptyChat()) +
          '</div></div>' +
          '<div class="chat__composer"><div class="composer">' +
            '<div class="composer__box"><textarea id="composer" rows="1" placeholder="Ask across every connected source…"></textarea>' +
              '<div class="composer__bar">' +
                '<button class="btn btn--icon btn--ghost btn--sm" data-attach title="Attach">' + w.icon('plus', 15) + '</button>' +
                '<button class="btn btn--sm" data-lane>' + w.icon(laneOf(CHATST.lane).icon, 13) + laneOf(CHATST.lane).label + w.icon('chevDown', 12) + '</button>' +
                '<button class="btn btn--sm btn--ghost" data-model>' + CHATST.model + w.icon('chevDown', 12) + '</button>' +
                '<span class="grow"></span>' +
                '<button class="btn btn--sm btn--ghost" data-geninit title="Generate an initiative from this conversation">' + w.icon('star', 13) + 'Generate initiative</button>' +
                '<button class="btn btn--icon btn--accent btn--sm" id="send">' + w.icon('arrowUp', 15) + '</button>' +
              '</div></div>' +
          '</div></div>' +
        '</div>' + railHtml(thread) +
      '</div>';
    wire(root, thread);
    /* the showcase thread auto-plays ONE long trace containing every reasoning step */
    if (thread.autodemo) {
      var col = U.$('#chatcol', root), scroll = U.$('#chatscroll', root);
      setTimeout(function () { streamReasoning(megaTrace(), MEGA_ANSWER, col, scroll, { liveLabel: 'Reasoning — every step' }); }, 380);
    }
  }
  function emptyChat() {
    return '<div style="padding-top:8vh"><div class="row gap3" style="margin-bottom:6px"><span class="msg__avatar" style="width:30px;height:30px"><i style="width:12px;height:12px"></i></span><h2 style="font-size:22px">Ask Atmos anything</h2></div>' +
      '<p class="lead" style="margin-bottom:4px">Every answer reasons across your connected sources and traces back to provenance.</p>' +
      '<div class="suggest">' + [
        ['Any clauses in our vendor contracts that conflict with our standard terms?', 'web_search · read · analyze'],
        ['What drove the Q3 churn spike?', 'brain · analyze · reason'],
        ['Summarize open SOC-2 control gaps', 'read · synthesize'],
        ['Which initiatives are decision-ready?', 'brain · compute']
      ].map(function (s) { return '<div class="suggest__card" data-ask="' + esc(s[0]) + '"><div style="font-size:var(--t-sm);color:var(--text);font-weight:500;line-height:1.4">' + esc(s[0]) + '</div><div class="tstep__tool" style="margin-top:7px">' + esc(s[1]) + '</div></div>'; }).join('') + '</div></div>';
  }

  function wire(root, thread) {
    var col = U.$('#chatcol', root), scroll = U.$('#chatscroll', root), ta = U.$('#composer', root);
    function grow() { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; }
    ta && ta.addEventListener('input', grow);
    ta && ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    U.$('#send', root) && U.$('#send', root).addEventListener('click', send);
    U.$$('[data-ask]', root).forEach(function (c) { c.addEventListener('click', function () { ta.value = this.getAttribute('data-ask'); grow(); send(); }); });
    col.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('[data-act]'); if (!a) return; var k = a.getAttribute('data-act'); U.toast(k === 'copy' ? 'Answer copied' : k === 'regen' ? 'Regenerating…' : k === 'up' ? 'Thanks for the feedback' : 'Noted — we’ll improve'); });
    U.$$('[data-tracehead]', root).forEach(bindTrace);
    U.$$('[data-cite]', root).forEach(function (c) { c.addEventListener('click', function () { citePanel(this.getAttribute('data-cite'), thread); }); });
    U.$$('[data-fileopen]', root).forEach(function (c) { c.addEventListener('click', function () { var n = this.getAttribute('data-fileopen'); U.fileViewer({ name: n, ext: n.split('.').pop() }); }); });
    U.$$('[data-source]', root).forEach(function (c) { c.addEventListener('click', function () { var n = this.getAttribute('data-source'); if (w.openDataSource) w.openDataSource(n); else location.hash = '#/data'; }); });
    U.$('[data-attach]', root) && U.$('[data-attach]', root).addEventListener('click', function () {
      U.menu(this, [{ label: 'Upload a file', icon: 'upload', onClick: function () { U.toast('Upload — OCR + judged as evidence'); } }, { label: 'Add from a source', icon: 'layers', onClick: function () { U.toast('Pick a connected source'); } }, { label: 'Paste a link', icon: 'link', onClick: function () { U.toast('Paste a URL to read'); } }]);
    });
    U.$('[data-lane]', root) && U.$('[data-lane]', root).addEventListener('click', function () {
      var btn = this;
      U.menu(this, LANES.map(function (l) { return { label: l.label + ' — ' + l.desc, icon: l.icon, onClick: function () { CHATST.lane = l.k; btn.innerHTML = w.icon(l.icon, 13) + l.label + w.icon('chevDown', 12); U.toast('Lane · ' + l.label); } }; }));
    });
    U.$('[data-model]', root) && U.$('[data-model]', root).addEventListener('click', function () {
      var btn = this;
      U.menu(this, MODELS.map(function (m) { return { label: m, icon: m === CHATST.model ? 'check' : 'spark', onClick: function () { CHATST.model = m; btn.innerHTML = m + w.icon('chevDown', 12); U.toast('Model · ' + m); } }; }));
    });
    U.$('[data-geninit]', root) && U.$('[data-geninit]', root).addEventListener('click', function () { U.toast('Generating initiative from this conversation → POST /api/initiatives', { kind: 'accent' }); setTimeout(function () { location.hash = '#/initiatives'; }, 800); });

    var chatEl = root.querySelector('.chat');
    U.$('[data-railtoggle]', root) && U.$('[data-railtoggle]', root).addEventListener('click', function () { chatEl && chatEl.classList.add('rail-collapsed'); });
    U.$('[data-railreopen]', root) && U.$('[data-railreopen]', root).addEventListener('click', function () { chatEl && chatEl.classList.remove('rail-collapsed'); });

    function send() {
      var q = (ta.value || '').trim(); if (!q) return; ta.value = ''; grow();
      if (U.$('.suggest', col) || !thread.messages.length) col.innerHTML = '';
      col.insertAdjacentHTML('beforeend', '<div class="msg msg--user"><div class="msg__bubble">' + esc(q) + '</div></div>');
      runReasoning(q, col, scroll);
      scroll.scrollTop = scroll.scrollHeight;
    }
  }
  function bindTrace(head) {
    head.addEventListener('click', function () {
      var body = this.parentElement.querySelector('[data-tracebody]');
      body.style.display = body.style.display === 'none' ? '' : 'none';
    });
  }

  /* THE showcase: one long trace that exercises every step kind, badge, chip,
     source row, widget, scope choice, confirm gate, and error/wait/done state —
     in real use the backend decides which of these stream; here they all do. */
  function megaTrace() {
    return [
      { kind: 'route', t: 'Auto-router → full agentic loop', d: 'A causal "why" that spans data, code and the web — escalate past a simple lookup and chain every tool.' },
      { kind: 'reason', t: 'Decomposing the request and choosing tools to reach for…', d: 'Need a current count, the deploy history, the offending code path, and external corroboration — sequence them.', ms: 700 },
      { kind: 'skill', t: 'read_skill · investigation_playbook.md', badge: { txt: 'loaded', tone: 'muted' }, d: 'Loaded the on-demand playbook body; until used, only its name + trigger cost tokens.', ms: 500 },
      { kind: 'lk_understand', t: 'Parsed filters', d: 'Deterministic _understand pass turns the natural-language ask into structured query predicates.', ms: 520,
        out: { type: 'filters', items: [{ k: 'integration', v: 'stripe' }, { k: 'status', v: 'open' }, { k: 'window', v: 'QTD' }, { k: 'group_by', v: 'reason_code' }] } },
      { kind: 'lk_search', t: 'search_records · stripe', badge: { txt: '1,204 scanned', tone: 'muted' }, d: 'Scanned the in-memory KG for matching dispute records before counting.', ms: 1140 },
      { kind: 'lk_count', t: 'count(*) where status=open', badge: { txt: '47' }, d: 'The grounded number, returned straight from the graph.', ms: 680,
        out: { type: 'count', v: '47', l: 'open Stripe disputes', note: '12 past evidence window' } },
      { kind: 'memory_recall', t: 'conversation_search · "prior dispute count"', badge: { txt: '6 msgs · 2 threads', tone: 'muted' }, d: 'Semantic recall over past chats to compare against the figure we cited last week.', ms: 900,
        out: { type: 'recall', items: [
          { who: 'Alberto', t: 'Disputes were at 39 open last Thursday…', meta: '#dispute-ops · 6d' },
          { who: 'Atmos', t: 'Pinned: dunning retry change shipped Mon', meta: '#dispute-ops · 5d' }] } },
      { kind: 'web_query', t: 'searching · "Stripe dispute evidence window 2026"', d: 'SearXNG query for the current policy — internal data can\'t confirm an external deadline.', ms: 1200 },
      { kind: 'web_sources', t: 'found sources', badge: { txt: '8', tone: 'muted' }, d: 'The de-duplicated result set the answer can ground to — every site returned.', ms: 900,
        out: { type: 'results', label: '8 results', items: [
          { title: 'Disputes and evidence — Stripe Docs', dom: 'stripe.com' },
          { title: 'Card networks tighten chargeback windows', dom: 'reuters.com' },
          { title: 'Payment services review 2026', dom: 'ec.europa.eu' },
          { title: 'Visa dispute rules (VCR) summary', dom: 'visa.com' }] } },
      { kind: 'web_read', t: 'read_page', chip: { txt: 'stripe.com/docs/disputes' }, d: 'Opened the canonical doc and grounded the deadline claim to its exact text.', ms: 1300,
        out: { type: 'page', dom: 'stripe.com', title: 'Disputes and evidence', quote: 'You typically have 7–21 days to submit evidence depending on the card network and dispute reason.' } },
      { kind: 'web_factcheck', t: 'fact-check vs sources', badge: [{ txt: '3 verified', tone: 'good' }, { txt: '1 hedge', tone: 'warn' }], d: 'Compared each draft claim to the gathered sources before keeping it.', ms: 760,
        out: { type: 'claims', items: [
          { t: '7–21 day evidence window by network', ok: true },
          { t: '47 disputes currently open (internal)', ok: true },
          { t: 'Windows shortened in 2026', ok: false }] } },
      { kind: 'deep_plan', t: 'plan · 5 sub-questions', d: 'Fanned the investigation into independent sub-questions answered in parallel.', ms: 820,
        out: { type: 'plan', items: ['What changed at the spike onset?', 'How far did the blast radius reach?', 'Which initiative owns the fix?', 'Is there a clean rollback?', 'What\'s the remediation timeline?'] } },
      { kind: 'deep_finding', t: 'finding · the v2.2.1V deploy correlates with the spike', d: 'Decline timestamps line up within 90s of the 09:14 deploy.', ms: 700,
        out: { type: 'finding', t: 'Declines begin 09:15:24, ~90s after the v2.2.1V rollout — strongest single signal.', src: 'sentry · release v2.2.1V' } },
      { kind: 'code_clone', t: 'clone_repo', chip: { txt: 'github.com/acme/checkout' }, badge: { txt: 'depth 1', tone: 'muted' }, d: 'Shallow-cloned the service repo so we can read the build that shipped.', ms: 1400,
        out: { type: 'repo', name: 'acme/checkout', meta: 'main · 1 commit · 3.2 MB' } },
      { kind: 'code_search', t: 'Grep', chip: { txt: 'tokenize_card', dot: '#3776ab' }, badge: { txt: '4 matches', tone: 'muted' }, d: 'Located the card-tokenizer call sites changed in that release.', ms: 700,
        out: { type: 'matches', items: [
          { file: 'checkout/tokenizer.py:88', dot: '#3776ab', snip: 'PAN_RE = re.compile(r"^\\d{15,16}$")' },
          { file: 'checkout/gateway.py:204', dot: '#3776ab', snip: 'tok = tokenize_card(pan, exp)' }] } },
      { kind: 'code_read', t: 'Read', chip: { txt: 'checkout/tokenizer.py:88', dot: '#3776ab' }, d: 'A regex narrowed the accepted PAN format, rejecting valid 14-digit cards.', ms: 900,
        out: { type: 'code', file: 'checkout/tokenizer.py', dot: '#3776ab', lines: [
          { n: 86, t: 'def tokenize_card(pan, exp):' },
          { n: 87, t: '    pan = pan.replace(" ", "")' },
          { n: 88, t: '    PAN_RE = re.compile(r"^\\d{15,16}$")  # ← was 13,19' },
          { n: 89, t: '    if not PAN_RE.match(pan):' },
          { n: 90, t: '        raise InvalidCard(pan)' }] } },
      { kind: 'code_bash', t: 'run_bash', chip: { txt: 'pytest -k tokenizer' }, badge: { txt: 'exit 0', tone: 'muted' }, d: 'Reproduced locally; the regression test fails on the pre-fix commit.', ms: 1100,
        out: { type: 'bash', cmd: 'pytest -k tokenizer -q', out: ['F.  [100%]', 'test_amex_14_digit FAILED — InvalidCard raised'], exit: 1 } },
      { kind: 'code_trace', t: 'trace · callers of tokenize_card()', badge: { txt: '3', tone: 'muted' }, d: 'Walked the symbol graph to confirm the blast radius across the checkout path.', ms: 800,
        out: { type: 'tree', items: ['gateway.charge() → tokenize_card()', 'retry.replay() → tokenize_card()', 'webhook.verify() → tokenize_card()'] } },
      { kind: 'selfcheck', t: 'self-verify · right symbol, or first name match?', badge: { txt: 'confirmed', tone: 'good' }, d: 'Reflexion round — verified this is the live code path, not a same-named helper.', ms: 600,
        out: { type: 'checks', items: ['Symbol resolves to the imported module', 'Call site is on the live charge path', 'Change present in the shipped commit'] } },
      { kind: 'rjr', t: 'R4 PPR recall → jury', badge: { txt: '200 → 18', tone: 'muted' }, d: 'Personalized-PageRank pulled candidates; the Node-Jury kept the grounded ones.', ms: 2200,
        out: { type: 'funnel', from: '200', to: '18', l: 'nodes kept by jury' } },
      { kind: 'rjr', t: 'R8 hypothesize', badge: { txt: '3 causes', tone: 'muted' }, d: 'Generated competing causal hypotheses over the bounded evidence subgraph.', ms: 1700,
        out: { type: 'hyps', items: [
          { t: 'v2.2.1V tokenizer regression', c: '0.86', tone: 'good' },
          { t: 'Processor-side BIN outage', c: '0.41', tone: 'warn' },
          { t: 'Fraud-rule false positives', c: '0.22', tone: 'muted' }] } },
      { kind: 'agent', t: 'R9 PM ⚔ Engineer debate', badge: { txt: 'high', tone: 'good' }, d: 'Adversarial debate scored the deploy-regression hypothesis highest-confidence.', ms: 1400 },
      { kind: 'file_ocr', t: 'PP-OCRv5 extract · incident_report.pdf', badge: { txt: '41 blocks', tone: 'muted' }, d: 'Extracted the on-call PDF into Notion-like blocks; raw bytes are never stored.', ms: 1500,
        out: { type: 'ocr', label: 'incident_report.pdf · 3 pages', pages: [[90, 60, 80, 40], [70, 85, 50, 65], [55, 75, 45, 30]] } },
      { kind: 'agent', t: 'kg_breakdown · zendesk by status, 7d', badge: { txt: '312 tickets', tone: 'good' }, d: 'Pulled the support-load slice that frames the customer impact.', ms: 1200,
        out: { type: 'bars', label: 'Tickets by category · 7d', items: [
          { l: 'Billing', pct: 72, v: '96' }, { l: 'Auth', pct: 54, v: '71' }, { l: 'Sync', pct: 38, v: '50' }, { l: 'Other', pct: 22, v: '29' }] } },
      { kind: 'widget', t: 'show_widget', sub: 'spec(kpis + bars)', d: 'Rendered a structured spec inline — KPIs plus a per-category bar breakdown.', ms: 900, widget: {
        title: 'Support load · last 7 days',
        kpis: [{ v: '312', l: 'opened' }, { v: '284', l: 'resolved' }, { v: '4.2h', l: 'median TTR' }],
        bars: [{ l: 'Billing', pct: 72, v: '96' }, { l: 'Auth', pct: 54, v: '71' }, { l: 'Sync', pct: 38, v: '50' }] } },
      { kind: 'scrape_search', t: 'web_scrape_search · "acme pricing"', badge: { txt: '3 candidates', tone: 'muted' }, d: 'Found candidate pages to crawl for the competitor tier comparison.', ms: 900,
        out: { type: 'candidates', items: [
          { title: 'Pricing — Acme', dom: 'acme.com' }, { title: 'Acme plans & pricing', dom: 'acme.com' }, { title: 'Acme vs alternatives', dom: 'g2.com' }] } },
      { kind: 'scrape_target', t: 'target', chip: { txt: 'acme.com/pricing' }, d: 'Selected the single page to crawl once the user confirms.', ms: 400 },
      { kind: 'scrape_confirm', t: 'Confirm before crawling', confirm: 'confirm-first gate', state: 'wait', d: 'A scrape can never start in the same turn it searched — it pauses for an explicit go-ahead.', ms: 500 },
      { kind: 'elicit', t: 'ask_user_input · scope', confirm: 'awaiting choice', state: 'wait', d: '"Churn" is ambiguous — pick a segment + window rather than letting me guess.',
        choices: [
          [{ label: 'Enterprise', sel: true }, { label: 'SMB' }, { label: 'All accounts' }],
          [{ label: 'This month' }, { label: 'Last 90 days', sel: true }, { label: 'YTD' }] ], ms: 600 },
      { kind: 'agent', t: 'kg_count · salesforce', badge: { txt: '[TOOL ERROR]', tone: 'bad' }, state: 'err', d: 'The Salesforce data worker timed out — surfaced visibly instead of being hidden.', ms: 1200,
        out: { type: 'err', msg: 'kg_count · salesforce — worker unreachable (504)', note: 'No fallback figure invented; the count is left out of the answer.' } },
      { kind: 'reason', t: 'Tool failed — per the number protocol I won\'t guess; routing around it.', d: 'Drop the Salesforce figure from the answer rather than fabricate a count.', ms: 500 },
      { kind: 'memory_write', t: 'memory_write · deploy_policy', badge: { txt: 'saved', tone: 'good' }, d: 'Persisted the rollback decision so later turns honor it without re-deriving.', ms: 700,
        out: { type: 'fact', k: 'deploy_policy', v: 'Prod deploys frozen until the SOC-2 audit clears; flag any deploy ask against it.' } },
      { kind: 'web_factcheck', t: 'R11 NLI gate', badge: { txt: 'all claims grounded', tone: 'good' }, d: 'DeBERTa-NLI gate — every sentence entails its cited evidence before release.', ms: 900,
        out: { type: 'checks', items: ['Primary cause sentence ⊨ sentry release evidence', 'Dispute window sentence ⊨ stripe.com doc', 'Disputes count ⊨ KG count(47)'] } }
    ];
  }
  var MEGA_ANSWER = 'Primary cause: the **v2.2.1V** deploy at 09:14 shipped a tokenizer regression — card declines (and **47** open Stripe disputes downstream) trace to that build [1]. I verified it in `checkout/tokenizer.py:88`, corroborated the dispute window on Stripe’s docs, and grounded every claim through the NLI gate [2]. One tool (Salesforce) was down, so I left that figure out rather than guess.';

  /* simulate a fresh agentic run, streaming the SELECTED lane's special steps one by one */
  function runReasoning(q, col, scroll) {
    var lane = resolveLane(q, CHATST.lane);
    streamReasoning(pickSteps(q, lane), answerFor(q, lane), col, scroll);
  }
  /* core streamer — plays ANY trace step-by-step (run spinner → settled state),
     keeps the logo spinning while live, then types the answer. Each step settles to
     its own state (done / wait / err) so every node colour + animation is exercised. */
  function streamReasoning(trace, answer, col, scroll, opts) {
    opts = opts || {};
    var route = null, steps = trace.filter(function (s) { if (s.kind === 'route') { route = s; return false; } return true; });
    var wrap = U.el('<div class="msg msg--ai"><div class="msg__who"><span class="msg__avatar"><i></i></span><span class="msg__name">Atmos</span></div>' +
      '<div class="trace trace--live" data-trace><div class="trace__head" data-tracehead><span class="trace__logo">' + w.icon('spark', 15) + '</span><span class="trace__title">' + (opts.liveLabel || 'Reasoning') + '</span><span class="thinking"><i></i><i></i><i></i></span><span class="trace__meta">LIVE</span>' + w.icon('chevDown', 14) + '</div><div class="trace__body" data-tracebody></div></div>' +
      '<div class="msg__answer" data-answer></div></div>');
    col.appendChild(wrap);
    var body = wrap.querySelector('[data-tracebody]');
    if (route) body.insertAdjacentHTML('beforeend', routeHtml(route));
    bindTrace(wrap.querySelector('[data-tracehead]'));
    var i = 0, rendered = route ? 1 : 0;
    function next() {
      /* settle the previous step IN PLACE (no enter class → no re-animation, no flicker) */
      if (i > 0) { var prev = body.children[rendered + i - 1]; var ps = steps[i - 1]; prev.outerHTML = stepHtml(ps, ps.state || 'done', false); }
      if (i >= steps.length) { finish(); return; }
      /* the new step animates in once, then shows the round buffer on the rail */
      body.insertAdjacentHTML('beforeend', stepHtml(steps[i], 'run', true));
      scroll.scrollTop = scroll.scrollHeight;
      i++;
      setTimeout(next, 540 + Math.round((steps[i - 1] ? steps[i - 1].ms : 600) / 4));
    }
    function finish() {
      var trc = wrap.querySelector('[data-trace]'); trc.classList.remove('trace--live');
      var head = wrap.querySelector('[data-tracehead]');
      head.querySelector('.trace__title').textContent = 'Reasoned across ' + steps.length + ' steps';
      var th = head.querySelector('.thinking'); if (th) th.remove();
      head.querySelector('.trace__meta').textContent = (steps.reduce(function (a, s) { return a + (s.ms || 0); }, 0) / 1000).toFixed(1) + 'S · ' + steps.length + ' STEPS';
      typeOut(wrap.querySelector('[data-answer]'), answer, scroll);
    }
    next();
  }
  function typeOut(elm, html, scroll) {
    elm.innerHTML = ''; var i = 0; var plain = html;
    (function step() {
      i += Math.max(2, Math.round(plain.length / 60));
      elm.innerHTML = plain.slice(0, i).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[(\d+)\]/g, '<span class="cite">$1</span>');
      scroll.scrollTop = scroll.scrollHeight;
      if (i < plain.length) setTimeout(step, 26);
    })();
  }
  /* router: the explicit composer lane wins; Auto reads the question's intent */
  function resolveLane(q, lane) {
    if (lane && lane !== 'auto') return lane;
    if (/\bwhy\b|caus|spike|root[- ]?cause|regress|declin|incident|went wrong/i.test(q)) return 'investigate';
    if (/dashboard|breakdown|visuali|chart of|give me a board/i.test(q)) return 'dashboard';
    if (/last week|we (decide|land|agree|chose)|earlier|previously|what did we/i.test(q)) return 'recall';
    if (/\bremember\b|note that|from now on|treat .* as/i.test(q)) return 'memory';
    if (/how many|count|number of|\bopen\b|disputes|tickets|\bbugs\b|total/i.test(q)) return 'lookup';
    if (/latest|news|today|on the web|market|competitor|pricing|announce|release notes/i.test(q)) return 'web';
    return 'chat';
  }
  function shortq(q) { return q.replace(/[?."]/g, '').split(/\s+/).slice(0, 5).join(' ').toLowerCase(); }
  /* each lane streams its OWN backend-true reasoning steps (mirrors the tech-map vocabulary) */
  function pickSteps(q, lane) {
    var FLOWS = {
      chat: function () { return [
        { kind: 'route', t: 'Answerable from grounded context — no tools needed.' },
        { kind: 'reason', t: 'Pulling the relevant pinned spans for this thread…', d: 'A follow-up about a prior decision — answer from grounded memory rather than recompute.', ms: 900 }
      ]; },
      lookup: function () { return [
        { kind: 'route', t: 'Standalone count over your data → fast lookup, no investigation.' },
        { kind: 'lk_understand', t: 'Parsed filters', sub: 'integration=stripe · status=open', d: 'Deterministic _understand pass turns the question into structured query predicates.', ms: 520 },
        { kind: 'lk_search', t: 'search_records · stripe', badge: { txt: '1,204 scanned', tone: 'muted' }, d: 'Scanned the in-memory KG for matching records before counting.', ms: 1140 },
        { kind: 'lk_count', t: 'count(*) where status=open', badge: { txt: '47' }, d: 'The grounded number returned straight from the graph — no model guessing.', ms: 680 }
      ]; },
      web: function () { return [
        { kind: 'web_query', t: 'searching · "' + shortq(q) + '"', d: 'Live SearXNG search — the answer needs current external facts, not internal data.', ms: 1200 },
        { kind: 'web_sources', t: 'found sources', badge: { txt: '8', tone: 'muted' }, srcs: [{ dom: 'reuters.com' }, { dom: 'bloomberg.com' }, { dom: 'ec.europa.eu' }], d: 'De-duplicated result set, ranked by domain authority and recency.', ms: 900 },
        { kind: 'web_read', t: 'read_page', chip: { txt: 'ec.europa.eu' }, d: 'Opened the primary source and grounded the key claim to its exact text.', ms: 1400 },
        { kind: 'web_read', t: 'read_page', chip: { txt: 'reuters.com' }, d: 'Cross-read a second outlet to corroborate before drafting.', ms: 1250 },
        { kind: 'web_factcheck', t: 'fact-check vs sources', badge: [{ txt: '3 verified', tone: 'good' }, { txt: '1 hedge', tone: 'warn' }], d: 'Checked every draft claim against the gathered pages; softened one over-confident line.', ms: 760 }
      ]; },
      investigate: function () { return [
        { kind: 'route', t: 'Genuine causal "why" → escalate to the deep RJR investigator.' },
        { kind: 'rjr', t: 'R1 decompose', badge: { txt: '4 sub-qs', tone: 'muted' }, d: 'Split the question into independently-answerable sub-questions.', ms: 1600 },
        { kind: 'rjr', t: 'R4 PPR recall → jury', badge: { txt: '200 → 18', tone: 'muted' }, d: 'Personalized-PageRank recalled 200 nodes; the Node-Jury kept the 18 grounded ones.', ms: 2400 },
        { kind: 'rjr', t: 'R8 hypothesize', badge: { txt: '3 causes', tone: 'muted' }, d: 'Generated competing causal hypotheses over the bounded evidence subgraph.', ms: 1900 },
        { kind: 'agent', t: 'R9 PM ⚔ Engineer debate', badge: { txt: 'high', tone: 'good' }, d: 'Adversarial debate scored the leading hypothesis as high-confidence.', ms: 1500 },
        { kind: 'web_factcheck', t: 'R11 NLI gate', badge: { txt: 'all claims grounded', tone: 'good' }, d: 'DeBERTa-NLI gate — every sentence entails its cited evidence before release.', ms: 900 }
      ]; },
      dashboard: function () { return [
        { kind: 'agent', t: 'kg_breakdown · zendesk by status, 7d', badge: { txt: '312 tickets', tone: 'good' }, d: 'Pulled the grouped support-load slice that backs the dashboard.', ms: 1200 },
        { kind: 'widget', t: 'show_widget', sub: 'spec(kpis + bars)', d: 'Rendered a structured spec inline — KPIs plus a per-category bar breakdown.', ms: 900, widget: {
          title: 'Support load · last 7 days',
          kpis: [{ v: '312', l: 'opened' }, { v: '284', l: 'resolved' }, { v: '4.2h', l: 'median TTR' }],
          bars: [{ l: 'Billing', pct: 72, v: '96' }, { l: 'Auth', pct: 54, v: '71' }, { l: 'Sync', pct: 38, v: '50' }]
        } }
      ]; },
      memory: function () { return [
        { kind: 'reason', t: 'A standing policy — persist it so later turns honor it.', d: 'This is a durable instruction, not a one-off — write it to memory.', ms: 600 },
        { kind: 'memory_write', t: 'memory_write · deploy_policy', badge: { txt: 'saved', tone: 'good' }, d: 'The only write the chat lane performs — later turns recall it automatically.', ms: 700 }
      ]; },
      recall: function () { return [
        { kind: 'route', t: 'Cross-thread follow-up → recall the decision, don\'t re-decide it.' },
        { kind: 'memory_recall', t: 'conversation_search · "' + shortq(q) + '"', badge: { txt: '6 msgs · 2 threads', tone: 'muted' }, d: 'Semantic recall across prior chats finds where the decision was made.', ms: 1100 },
        { kind: 'reason', t: 'Decision is pinned in thread #482 (Thu).', d: 'Surface the pinned outcome verbatim instead of reconstructing it.', ms: 500 }
      ]; }
    };
    return (FLOWS[lane] || FLOWS.chat)();
  }
  function answerFor(q, lane) {
    var A = {
      lookup: '**47** open Stripe disputes right now — 12 are past the evidence-submission window [1].',
      web: 'GPAI obligations apply **Aug 2025**; high-risk rules phase in by **Aug 2026** [1]. I softened one over-confident date during fact-check.',
      investigate: 'Primary cause: the **v2.2.1V** deploy at 09:14 shipped a tokenizer regression — card declines led by that build version [1]. The “Reduce Stripe involuntary churn” initiative already owns the rollback [2].',
      dashboard: '**312** opened vs **284** resolved this week — billing is the top driver. Live dashboard is above.',
      memory: 'Noted — I’ll treat **prod deploys as frozen** until the SOC-2 audit clears, and flag any deploy ask against it.',
      recall: 'You chose a **token-bucket** at the gateway (1k req/min/key), Redis-backed, with a 429 + `Retry-After` — decided Thu in thread #482.',
      chat: 'We rolled checkout back to `v2.1.9` after the `v2.2.1V` deploy spiked card-decline errors — that decision is pinned for this thread [1].'
    };
    if (/soc|gap|control/i.test(q)) return 'Four SOC-2 control gaps are open. The most material is **CC7 audit logging** — several privileged actions aren’t captured in the immutable log [1]. Two are owned by the “SOC-2 audit log gaps” initiative; the other two need an owner before Friday [2].';
    if (/churn/i.test(q)) return 'The Q3 churn spike was **74% involuntary** — failed card charges rather than cancellations [1]. Retry timing and missing pre-dunning notices explain most of it; the “Reduce Stripe involuntary churn” initiative is already in Decide [2].';
    return A[lane] || A.chat;
  }
  function citePanel(n, thread) {
    var lastAns = null; (thread.messages || []).forEach(function (m) { if (m.role === 'assistant') lastAns = m; });
    var c = lastAns && lastAns.cites ? lastAns.cites.find(function (x) { return String(x.n) === String(n); }) : null;
    U.drawer({ eyebrow: 'CITATION [' + n + ']', title: c ? c.src : 'Source ' + n, body:
      '<div class="col gap4"><div class="card card--fill card--pad"><div class="eyebrow" style="margin-bottom:8px">EXTRACTED PASSAGE · ' + (c ? esc(c.loc) : '') + '</div>' +
      '<p style="font-size:var(--t-sm);line-height:1.6;color:var(--text)">“…liability of the Provider shall not exceed the fees paid in the preceding three (3) months…”</p></div>' +
      '<div class="status"><span class="dot dot--success"></span>Grounded · matched to standard-terms floor</div>' +
      '<button class="btn btn--pill">Open in Data ' + w.icon('arrowR', 13) + '</button></div>' });
  }

  /* ---------- seed: a gallery thread that shows EVERY task the chat performs ----------
     One conversation, one Q&A per tool/lane — the same step rail, each with its own
     special steps + inline affordances (badges, code chips, source favicons, scope
     choices, inline widget, confirm-first gate, tool-error). Expanded by default so
     the reasoning vocabulary is visible at a glance. */
  (function seedGallery() {
    if (!S.state.threads.some(function (t) { return t.id === 'cg'; })) {
      S.state.threads.unshift({
        id: 'cg', title: 'Everything Atmos can do', when: 'now', pinned: true,
        messages: [
          { role: 'user', text: 'How many Stripe disputes are still open?' },
          { role: 'assistant', open: true, answer: '**47** open Stripe disputes — 12 are past the evidence-submission window.', trace: [
            { kind: 'route', t: 'Standalone count over your data → fast lookup (no investigation).' },
            { kind: 'lk_understand', t: 'Parsed filters', sub: 'integration=stripe · status=open', ms: 520 },
            { kind: 'lk_search', t: 'search_records · stripe', badge: { txt: '1,204 scanned', tone: 'muted' }, ms: 1140 },
            { kind: 'lk_count', t: 'count(*) where status=open', badge: { txt: '47' }, ms: 680 } ] },

          { role: 'user', text: 'What\'s the latest on the EU AI Act enforcement timeline?' },
          { role: 'assistant', open: true, answer: 'GPAI obligations apply **Aug 2025**; high-risk rules phase in by **Aug 2026** — fact-check softened one over-confident date.', trace: [
            { kind: 'web_query', t: 'searching · "EU AI Act enforcement dates"', ms: 1200 },
            { kind: 'web_sources', t: 'found sources', badge: { txt: '8', tone: 'muted' }, srcs: [{ dom: 'ec.europa.eu' }, { dom: 'reuters.com' }, { dom: 'politico.eu' }], ms: 900 },
            { kind: 'web_read', t: 'read_page', chip: { txt: 'digital-strategy.ec.europa.eu' }, ms: 1400 },
            { kind: 'web_read', t: 'read_page', chip: { txt: 'reuters.com' }, ms: 1250 },
            { kind: 'web_factcheck', t: 'fact-check vs sources', badge: [{ txt: '3 verified', tone: 'good' }, { txt: '1 hedge', tone: 'warn' }], ms: 760 } ] },

          { role: 'user', text: 'Why did card declines spike Tuesday morning?' },
          { role: 'assistant', open: true, answer: 'Primary cause: the `v2.2.1V` deploy at 09:14 shipped a tokenizer regression — declines led by that build version.', trace: [
            { kind: 'route', t: 'Genuine causal "why" → escalate to the deep RJR investigator.' },
            { kind: 'rjr', t: 'R1 decompose', badge: { txt: '4 sub-qs', tone: 'muted' }, ms: 1600 },
            { kind: 'rjr', t: 'R4 PPR recall → jury', badge: { txt: '200 → 18', tone: 'muted' }, ms: 2400 },
            { kind: 'rjr', t: 'R8 hypothesize', badge: { txt: '3 causes', tone: 'muted' }, ms: 1900 },
            { kind: 'agent', t: 'R9 PM ⚔ Engineer debate', badge: { txt: 'high', tone: 'good' }, ms: 1500 },
            { kind: 'web_factcheck', t: 'R11 NLI gate', badge: { txt: 'all claims grounded', tone: 'good' }, ms: 900 } ] },

          { role: 'user', text: 'Give me a dashboard of this week\'s support load.' },
          { role: 'assistant', open: true, answer: '**312** opened vs **284** resolved — billing is the top driver. Live dashboard above.', trace: [
            { kind: 'agent', t: 'kg_breakdown · zendesk by status, 7d', badge: { txt: '312 tickets', tone: 'good' }, ms: 1200 },
            { kind: 'widget', t: 'show_widget', sub: 'spec(kpis + bars)', ms: 900, widget: {
              title: 'Support load · last 7 days',
              kpis: [{ v: '312', l: 'opened' }, { v: '284', l: 'resolved' }, { v: '4.2h', l: 'median TTR' }],
              bars: [{ l: 'Billing', pct: 72, v: '96' }, { l: 'Auth', pct: 54, v: '71' }, { l: 'Sync', pct: 38, v: '50' }] } } ] },

          { role: 'user', text: 'Where do we mint the LiveKit access token?' },
          { role: 'assistant', open: true, answer: '`meetings/livekit.py:42` — `access_token()` signs a PyJWT HS256 grant; called from the join + webhook paths.', trace: [
            { kind: 'code_search', t: 'Grep', chip: { txt: 'access_token', dot: '#3776ab' }, badge: { txt: '3 matches', tone: 'muted' }, ms: 700 },
            { kind: 'code_read', t: 'Read', chip: { txt: 'meetings/livekit.py:42', dot: '#3776ab' }, ms: 900 },
            { kind: 'code_trace', t: 'trace · callers of access_token()', badge: { txt: '2', tone: 'muted' }, ms: 800 },
            { kind: 'selfcheck', t: 'self-verify · the right symbol, not the first name match?', badge: { txt: 'confirmed', tone: 'good' }, ms: 600 } ] },

          { role: 'user', attach: { name: 'invoice_Q2.pdf', size: '412 KB' }, text: 'What\'s the total on this, and is it past due?' },
          { role: 'assistant', open: true, answer: 'Total is **$48,200**, due `2026-06-15` — **11 days past due** as of today.', trace: [
            { kind: 'file_ocr', t: 'PP-OCRv5 extract · 3 pages', badge: { txt: '41 blocks', tone: 'muted' }, ms: 1500 },
            { kind: 'reason', t: 'Reading the totals row + the due-date field.', ms: 700 } ] },

          { role: 'user', text: 'Remember that prod deploys are frozen until the SOC-2 audit clears.' },
          { role: 'assistant', open: true, answer: 'Noted — I\'ll treat **prod deploys as frozen** until the SOC-2 audit clears, and flag any deploy ask against it.', trace: [
            { kind: 'reason', t: 'A standing policy — persist it so later turns honor it.', ms: 600 },
            { kind: 'memory_write', t: 'memory_write · deploy_policy', badge: { txt: 'saved', tone: 'good' }, ms: 700 } ] },

          { role: 'user', text: 'Scrape Acme\'s pricing page and break down the tiers.' },
          { role: 'assistant', open: true, paused: true, liveLabel: 'Waiting for your OK to crawl…', trace: [
            { kind: 'route', t: 'Live crawl of an external site → scrape lane, gated behind explicit confirm.' },
            { kind: 'scrape_search', t: 'web_scrape_search · "acme pricing"', badge: { txt: '3 candidates', tone: 'muted' }, ms: 900 },
            { kind: 'scrape_target', t: 'target', chip: { txt: 'acme.com/pricing' }, ms: 400 },
            { kind: 'scrape_confirm', t: 'Confirm before crawling', confirm: 'confirm-first gate', state: 'wait' } ] },

          { role: 'user', text: 'Pull the churn numbers.' },
          { role: 'assistant', open: true, paused: true, liveLabel: 'Need a little scope…', trace: [
            { kind: 'reason', t: '"Churn" is ambiguous — which segment + window? Ask rather than guess.', ms: 500 },
            { kind: 'elicit', t: 'ask_user_input · scope', confirm: 'awaiting choice', state: 'wait',
              choices: [
                [{ label: 'Enterprise', sel: true }, { label: 'SMB' }, { label: 'All accounts' }],
                [{ label: 'This month' }, { label: 'Last 90 days', sel: true }, { label: 'YTD' }] ] } ] },

          { role: 'user', text: 'How many Salesforce leads converted this quarter?' },
          { role: 'assistant', open: true, answer: 'I couldn\'t reach the Salesforce data just now, so I can\'t give a grounded count — never invents a number when a tool is down. Retry in a moment and I\'ll pull it.', trace: [
            { kind: 'lk_understand', t: 'Parsed filters', sub: 'integration=salesforce · status=converted · window=QTD', ms: 520 },
            { kind: 'agent', t: 'kg_count · salesforce', badge: { txt: '[TOOL ERROR] worker unreachable', tone: 'bad' }, state: 'err', ms: 1200 },
            { kind: 'reason', t: 'Tool failed — per the number protocol I won\'t guess a figure.', ms: 500 } ] }
        ]
      });
    }
    /* the live showcase — lands first so opening Chat auto-plays the full step set */
    if (!S.state.threads.some(function (t) { return t.id === 'cgall'; })) {
      S.state.threads.unshift({
        id: 'cgall', title: 'Every reasoning step (live)', when: 'now', pinned: true, autodemo: true,
        messages: [{ role: 'user', text: 'Investigate the Tuesday card-decline spike — use whatever it takes.' }]
      });
    }
  })();

  /* ---------- subnav: thread history ---------- */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.chat = function (el, arg) {
    var cur = arg || S.state.threads[0].id;
    var q = (CHATST.tq || '').trim().toLowerCase();
    function previewOf(t) { var msgs = t.messages || [], last = msgs[msgs.length - 1]; return last ? (last.role === 'user' ? last.text : (last.answer || '').replace(/\*\*/g, '').replace(/\[\d+\]/g, '')) : 'New conversation'; }
    function hit(t) { return !q || (t.title + ' ' + previewOf(t)).toLowerCase().indexOf(q) > -1; }
    var pinned = S.state.threads.filter(function (t) { return t.pinned && hit(t); });
    var recent = S.state.threads.filter(function (t) { return !t.pinned && hit(t); });
    function row(t) {
      var prev = previewOf(t);
      return '<div class="chatthread-wrap" style="position:relative">' +
        '<a class="chatthread ' + (t.id === cur ? 'chatthread--active' : '') + '" href="#/chat/' + t.id + '">' +
        '<div class="chatthread__b"><div class="chatthread__top"><span class="chatthread__t">' + esc(t.title) + '</span><span class="chatthread__time">' + esc(t.when) + '</span></div>' +
        '<div class="chatthread__prev">' + esc(prev.slice(0, 72)) + '</div></div></a>' +
        '<button class="btn btn--icon btn--ghost btn--sm" data-tmenu="' + t.id + '" title="Options" style="position:absolute;right:5px;top:5px">' + w.icon('dots', 14) + '</button></div>';
    }
    var anyHit = pinned.length || recent.length;
    el.innerHTML = U.subnavShell({
      sub: 'AI WORKSPACE', title: 'Chat',
      actions: '<a class="btn btn--icon btn--ghost btn--sm" href="#/chat" title="New thread">' + w.icon('plus', 15) + '</a>',
      body: '<div class="search" style="margin:4px 4px 8px;position:relative">' + w.icon('search', 13) + '<input class="input" data-tq placeholder="Search chats…" value="' + esc(CHATST.tq || '') + '">' + (CHATST.tq ? '<button class="btn btn--icon btn--ghost btn--sm" data-tqclear title="Clear">' + w.icon('x', 12) + '</button>' : '') + '</div>' +
        (anyHit ? ((pinned.length ? '<div class="subnav__group">Pinned</div>' + pinned.map(row).join('') : '') +
          (recent.length ? '<div class="subnav__group">Recent</div>' + recent.map(row).join('') : ''))
          : '<div class="empty" style="padding:24px 8px"><p class="faint" style="font-size:var(--t-sm)">No chats match “' + esc(CHATST.tq) + '”.</p></div>')
    });
    var tq = U.$('[data-tq]', el); if (tq) tq.addEventListener('input', function () { CHATST.tq = this.value; w.SUBNAV.chat(el, arg); var n = U.$('[data-tq]', el); if (n) { n.focus(); try { n.setSelectionRange(n.value.length, n.value.length); } catch (e) {} } });
    var tqc = U.$('[data-tqclear]', el); if (tqc) tqc.addEventListener('click', function () { CHATST.tq = ''; w.SUBNAV.chat(el, arg); var n = U.$('[data-tq]', el); if (n) n.focus(); });
    U.$$('[data-tmenu]', el).forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        var id = this.getAttribute('data-tmenu');
        U.menu(this, [
          { label: 'Rename', icon: 'edit', onClick: function () { renameThread(el, arg, id); } },
          { sep: true },
          { label: 'Delete', icon: 'trash', danger: true, onClick: function () { deleteThread(el, arg, cur, id); } }
        ]);
      });
    });
  };
  function renameThread(el, arg, id) {
    var t = S.state.threads.filter(function (x) { return x.id === id; })[0]; if (!t) return;
    U.modal({ eyebrow: 'RENAME', title: 'Rename chat',
      body: '<div class="field"><span class="label">Title</span><input class="input" data-rn value="' + esc(t.title) + '"></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), (function () { var b = U.el('<button class="btn btn--accent btn--pill">Save</button>'); b.addEventListener('click', function () { var i = U.$('[data-rn]'); if (i && i.value.trim()) t.title = i.value.trim(); U.$$('.scrim,.modal').forEach(function (n) { n.remove(); }); w.SUBNAV.chat(el, arg); U.toast('Renamed', { kind: 'success' }); }); return b; })()],
      onMount: function (m) { var i = U.$('[data-rn]', m); if (i) { i.focus(); i.select(); } } });
  }
  function deleteThread(el, arg, cur, id) {
    var idx = S.state.threads.findIndex(function (x) { return x.id === id; }); if (idx < 0) return;
    S.state.threads.splice(idx, 1);
    U.toast('Chat deleted', { kind: 'danger' });
    if (cur === id) { location.hash = '#/chat' + (S.state.threads[0] ? '/' + S.state.threads[0].id : ''); }
    else { w.SUBNAV.chat(el, arg); }
  }

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.chat = render;
})(window);
