/* ============================================================================
   MY TASKS — the signed-in person's work ACROSS every initiative.
   Same surface as an initiative's Act board (Board · List · Table, KPI strip,
   filter chips, type/priority/stage atoms — all the global .actx-/.kb-/.lst-/
   .atbl classes in act.css), but the data scope is ONE person spanning ALL
   their initiatives. The distinguishing element is the Initiative column/chip.
   No scheduling, no ranking — clicking any task opens it in its initiative's
   real Act board, where the work actually gets done.
   ========================================================================== */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var ME = 'al'; /* signed-in account — this is MY tasks */
  var TS = { view: 'board', group: 'phase', f: { ini: '', type: '', pri: '', metric: '' }, q: '' };

  /* ---- atoms (mirror the Act board's TYPE / PRIO so the look is identical) ---- */
  var TYPE = {
    tech:    { label: 'Engineering', short: 'Tech',     color: '#3b6ea5' },
    design:  { label: 'Design',      short: 'Design',   color: '#7c5cc4' },
    nontech: { label: 'Non-tech',    short: 'Non-tech', color: '#2f8e7a' },
    bug:     { label: 'Bug',         short: 'Bug',      color: '#c0432f' }
  };
  var PRIO = { P1: { label: 'Urgent', color: 'var(--danger)' }, P2: { label: 'High', color: 'var(--warn)' }, P3: { label: 'Medium', color: '#3b6ea5' }, P4: { label: 'Low', color: 'var(--text-3)' } };
  /* universal phases = the board's default columns (stages flow left → right, like Act) */
  var PHASE = {
    todo:     { key: 'todo',     label: 'To Do',       color: '#9a948c' },
    progress: { key: 'progress', label: 'In Progress', color: 'var(--accent)' },
    review:   { key: 'review',   label: 'In Review',   color: 'var(--info)' },
    done:     { key: 'done',     label: 'Done',        color: 'var(--success)' }
  };
  var PHASE_ORDER = ['todo', 'progress', 'review', 'done'];
  var GROUPS = { phase: 'Stage', ini: 'Initiative', type: 'Type', pri: 'Priority' };

  /* ---- per-type stage ladders (a task's stage = ladder[type][si]) ---- */
  function st(name, phase) { return { name: name, phase: phase }; }
  var LADDERS = {
    tech:    [st('Backlog', 'todo'), st('In Progress', 'progress'), st('In Review', 'review'), st('QA', 'review'), st('Done', 'done')],
    design:  [st('Backlog', 'todo'), st('Designing', 'progress'), st('Review', 'review'), st('Approved', 'review'), st('Done', 'done')],
    nontech: [st('To Do', 'todo'), st('Drafting', 'progress'), st('Review', 'review'), st('Published', 'done')],
    bug:     [st('Triage', 'todo'), st('Investigating', 'progress'), st('Fixing', 'progress'), st('Verifying', 'review'), st('Closed', 'done')]
  };

  /* ---- initiatives (each points at a REAL initiative so a row opens its Act board) ---- */
  var INIS = {
    A: { code: 'INI-1', name: 'Promo-code failures', id: 'i1', color: '#5b8266' },
    B: { code: 'INI-2', name: 'Checkout latency',    id: 'i4', color: '#a8576e' },
    C: { code: 'INI-3', name: 'Mobile onboarding',   id: 'i2', color: '#4a7a9c' },
    D: { code: 'INI-4', name: 'Billing migration',   id: 'i3', color: '#9c7b4a' }
  };
  var INI_ORDER = ['A', 'B', 'C', 'D'];

  /* ---- Alberto's real cross-initiative task pool ---- */
  var TASKS;
  function pool() {
    if (TASKS) return TASKS;
    function t(id, title, ini, type, si, pri, est, due, o) {
      o = o || {};
      return { id: id, title: title, ini: ini, type: type, si: si, pri: pri, est: est, due: due, bug: type === 'bug', labels: o.labels || [], blocked: !!o.blocked };
    }
    TASKS = [
      /* INI-1 · Promo-code failures */
      t('A-2', 'Pre-warm validator pool', 'A', 'tech', 1, 'P1', 24, 'Jul 7', { labels: ['perf'] }),
      t('A-4', 'Coupon fuzz tests', 'A', 'tech', 0, 'P3', 10, 'Jul 13'),
      t('A-7', 'Migration changelog', 'A', 'nontech', 1, 'P3', 12, 'Jul 11'),
      t('A-9', 'Promo telemetry events', 'A', 'tech', 4, 'P2', 8, 'Jul 1'),
      /* INI-2 · Checkout latency */
      t('B-9', 'Regression: tax rounding', 'B', 'bug', 1, 'P1', 8, 'Jul 3', { labels: ['checkout'] }),
      t('B-4', 'Latency budget dashboard', 'B', 'tech', 2, 'P2', 10, 'Jul 5'),
      t('B-7', 'Connection reuse audit', 'B', 'bug', 4, 'P2', 6, 'Jun 28'),
      /* INI-3 · Mobile onboarding */
      t('C-1', 'Onboarding skip-logic', 'C', 'tech', 0, 'P2', 18, 'Jul 14'),
      t('C-5', 'Primer copy polish', 'C', 'design', 1, 'P3', 6, 'Jul 12'),
      t('C-8', 'Push-permission QA', 'C', 'tech', 3, 'P3', 8, 'Jul 9', { blocked: true }),
      t('C-2', 'Empty-state illustrations', 'C', 'design', 0, 'P4', 8, 'Jul 16'),
      /* INI-4 · Billing migration */
      t('D-3', 'Invoice backfill job', 'D', 'tech', 1, 'P1', 16, 'Jul 8'),
      t('D-6', 'Dunning email copy', 'D', 'nontech', 2, 'P3', 6, 'Jul 10'),
      t('D-2', 'Billing states redlines', 'D', 'design', 3, 'P2', 10, 'Jul 6'),
      t('D-8', 'Refund ledger reconcile', 'D', 'tech', 0, 'P2', 14, 'Jul 15', { blocked: true })
    ];
    return TASKS;
  }

  /* ---- model helpers ---- */
  function stageOf(t) { var L = LADDERS[t.type]; return L[Math.max(0, Math.min(t.si, L.length - 1))]; }
  function phaseOf(t) { return stageOf(t).phase; }
  function isDone(t) { return phaseOf(t) === 'done'; }
  function setPhase(t, ph) { var L = LADDERS[t.type]; for (var i = 0; i < L.length; i++) { if (L[i].phase === ph) { t.si = i; return; } } }
  function findT(id) { return pool().find(function (t) { return t.id === id; }); }
  function mem(id) { return S.member(id) || { name: id, role: '' }; }

  var METRICS = {
    progress: { label: 'In progress', test: function (t) { return phaseOf(t) === 'progress'; } },
    review:   { label: 'In review',   test: function (t) { return phaseOf(t) === 'review'; } },
    bugs:     { label: 'Open bugs',   test: function (t) { return t.bug && !isDone(t); } },
    done:     { label: 'Done',        test: function (t) { return isDone(t); } }
  };
  function visible() {
    var q = (TS.q || '').toLowerCase(), met = METRICS[TS.f.metric];
    return pool().filter(function (t) {
      if (TS.f.ini && t.ini !== TS.f.ini) return false;
      if (TS.f.type && t.type !== TS.f.type) return false;
      if (TS.f.pri && t.pri !== TS.f.pri) return false;
      if (met && !met.test(t)) return false;
      if (q && t.title.toLowerCase().indexOf(q) < 0 && t.id.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function counts() {
    var all = pool();
    function n(f) { return all.filter(f).length; }
    var total = all.length, done = n(isDone);
    return {
      total: total, done: done,
      progress: n(function (t) { return phaseOf(t) === 'progress'; }),
      review: n(function (t) { return phaseOf(t) === 'review'; }),
      bugs: n(function (t) { return t.bug && !isDone(t); }),
      pct: total ? Math.round(done / total * 100) : 0
    };
  }
  function cmp(a, b) {
    return (PHASE_ORDER.indexOf(phaseOf(a)) - PHASE_ORDER.indexOf(phaseOf(b))) ||
      (a.pri > b.pri ? 1 : a.pri < b.pri ? -1 : 0) || (a.id > b.id ? 1 : -1);
  }

  /* ---- atoms ---- */
  function typeChip(type) { var ty = TYPE[type] || TYPE.tech; return '<span class="tchip" style="--tc:' + ty.color + '">' + ty.short + '</span>'; }
  function prioTag(p) { var pr = PRIO[p] || PRIO.P3; return '<span class="prio" title="Priority · ' + pr.label + '"><span class="prio__dot" style="background:' + pr.color + '"></span>' + p + '</span>'; }
  function stagePill(t) { var s = stageOf(t); return '<span class="spill"><span class="spill__dot" style="background:' + PHASE[s.phase].color + '"></span>' + esc(s.name) + '</span>'; }
  function iniChip(key, full) { var x = INIS[key]; return '<span class="spill" title="' + esc(x.code + ' · ' + x.name) + '"><span class="spill__dot" style="background:' + x.color + '"></span>' + x.code + (full ? ' · ' + esc(x.name) : '') + '</span>'; }

  var KPI_COLOR = { total: 'var(--accent)', progress: 'var(--accent)', review: 'var(--info)', bugs: 'var(--danger)', done: 'var(--success)' };
  function kpiCell(key, l, v) {
    var on = key !== 'total' && TS.f.metric === key;
    return '<button type="button" class="actx-kpi actx-kpi--btn' + (on ? ' is-on' : '') + '" data-kpi="' + key + '" style="--kc:' + (KPI_COLOR[key] || 'var(--text-strong)') + '" title="Show ' + esc(l.toLowerCase()) + ' in a list"><div class="actx-kpi__l">' + l + '</div><div class="actx-kpi__v">' + v + '</div></button>';
  }

  /* ============================== RENDER ============================== */
  function render(root) {
    var c = counts(), m = mem(ME), iniCount = INI_ORDER.length;
    var body = TS.view === 'list' ? listView() : TS.view === 'table' ? tableView() : boardView();
    root.innerHTML =
      '<div class="view__pad view__pad--wide fade-in">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">PER-PERSON QUEUE · ALL INITIATIVES</div><h1>My tasks</h1>' +
          '<div class="phead__sub">' + U.avatar(m.name, { cls: 'avatar--sm' }) + '<span class="strong">' + esc(m.name) + '</span><span>·</span><span class="num">' + c.total + '</span><span>tasks across</span><span class="num">' + iniCount + '</span><span>initiatives</span></div></div></div>' +
        head(c) +
        '<div class="actx-body--page" data-body>' + body + '</div>' +
        '<p class="mt-foot">This is ' + esc(m.name.split(' ')[0]) + '’s queue across every initiative, on the same board as Act. Switch <b>Board · List · Table</b>, regroup, or filter — every task carries its <b>initiative</b>. Open any task to act on it in its initiative’s board.</p>' +
      '</div>';
    wire(root);
  }
  function anyFilter() { return !!(TS.f.ini || TS.f.type || TS.f.pri || TS.f.metric || TS.q); }
  function fbtn(key, label) {
    var v = TS.f[key], on = !!v, txt = label;
    if (on) txt = key === 'ini' ? INIS[v].code : key === 'type' ? TYPE[v].label : (PRIO[v] || {}).label || v;
    return '<button class="actx-fbtn ' + (on ? 'is-on' : '') + '" data-filter="' + key + '">' + esc(txt) + w.icon('chevDown', 10) + '</button>';
  }
  function head(c) {
    return '<div class="mt-head">' +
      '<div class="actx-top">' +
        '<div class="actx-views">' +
          '<button class="actx-seg ' + (TS.view === 'board' ? 'is-on' : '') + '" data-view="board">' + w.icon('grid', 13) + 'Board</button>' +
          '<button class="actx-seg ' + (TS.view === 'list' ? 'is-on' : '') + '" data-view="list">' + w.icon('card', 13) + 'List</button>' +
          '<button class="actx-seg ' + (TS.view === 'table' ? 'is-on' : '') + '" data-view="table">' + w.icon('db', 13) + 'Table</button>' +
        '</div>' +
        '<div class="actx-filters">' + fbtn('ini', 'Initiative') + fbtn('type', 'Type') + fbtn('pri', 'Priority') +
          (METRICS[TS.f.metric] ? '<button class="actx-fbtn is-on" data-filter="metric">' + w.icon('filter', 11) + esc(METRICS[TS.f.metric].label) + w.icon('chevDown', 10) + '</button>' : '') +
          '<button class="actx-fbtn" data-group>' + w.icon('layers', 12) + 'Group: ' + (GROUPS[TS.group] || 'Stage') + w.icon('chevDown', 10) + '</button>' +
          (anyFilter() ? '<button class="actx-fbtn actx-fbtn--clear" data-fclear>' + w.icon('x', 11) + 'Clear</button>' : '') +
        '</div>' +
        '<div class="actx-search">' + w.icon('search', 13) + '<input data-search placeholder="Search tasks…" value="' + esc(TS.q) + '"></div>' +
      '</div>' +
      '<div class="actx-kpis">' +
        kpiCell('total', 'Tasks', c.total) + kpiCell('progress', 'In progress', c.progress) + kpiCell('review', 'In review', c.review) +
        kpiCell('bugs', 'Open bugs', c.bugs) + kpiCell('done', 'Done', c.done + ' / ' + c.total) +
        '<div class="actx-kpi actx-kpi--prog" style="flex:none;max-width:240px"><div class="actx-kpi__l">Completion</div><div class="actx-progwrap"><div class="actx-prog"><span style="width:' + c.pct + '%"></span></div><span class="actx-kpi__pct">' + c.pct + '%</span></div></div>' +
      '</div>' +
    '</div>';
  }

  /* ---- BOARD (columns = the current group; default = stage, like Act) ---- */
  function boardCols() {
    var ts = visible();
    if (TS.group === 'ini') return INI_ORDER.map(function (k) { return { id: k, head: iniChip(k, true), items: ts.filter(function (t) { return t.ini === k; }) }; });
    if (TS.group === 'type') return Object.keys(TYPE).map(function (k) { return { id: k, head: typeChip(k) + '<span class="kb-col__t">' + esc(TYPE[k].label) + '</span>', items: ts.filter(function (t) { return t.type === k; }) }; }).filter(function (c) { return c.items.length; });
    if (TS.group === 'pri') return ['P1', 'P2', 'P3', 'P4'].map(function (p) { return { id: p, head: '<span class="kb-col__t"><span class="spill__dot" style="background:' + PRIO[p].color + '"></span>' + p + ' · ' + PRIO[p].label + '</span>', items: ts.filter(function (t) { return t.pri === p; }) }; }).filter(function (c) { return c.items.length; });
    /* default: stage phases */
    return PHASE_ORDER.map(function (k) { return { id: k, drop: true, head: '<span class="kb-col__t"><span class="spill__dot" style="background:' + PHASE[k].color + '"></span>' + PHASE[k].label + '</span>', items: ts.filter(function (t) { return phaseOf(t) === k; }) }; });
  }
  function boardView() {
    var ts = visible();
    if (!ts.length) return emptyState();
    var byPhase = TS.group === 'phase';
    var cols = boardCols().map(function (col) {
      var items = col.items.slice().sort(cmp);
      return '<div class="kb-col"><div class="kb-col__h">' + (col.head.indexOf('kb-col__t') < 0 ? '<span class="kb-col__t">' + col.head + '</span>' : col.head) + '<span class="kb-col__n">' + items.length + '</span></div>' +
        '<div class="kb-col__body"' + (col.drop ? ' data-drop="' + col.id + '"' : '') + '>' + (items.map(function (t) { return card(t, byPhase); }).join('') || '<div class="kb-empty faint">—</div>') + '</div></div>';
    }).join('');
    var cap = TS.group === 'phase'
      ? '<span class="faint" style="font-size:10px">stages flow left → right</span>'
      : '<span class="faint" style="font-size:10px">grouped by ' + esc((GROUPS[TS.group] || '').toLowerCase()) + '</span>';
    return '<div class="kb-cap"><span class="kb-cap__l">BOARD</span><span class="kb-cap__n">' + esc(GROUPS[TS.group] || 'Stage') + '</span>' + cap + '</div>' +
      '<div class="kb"><div class="kb-cols">' + cols + '</div></div>';
  }
  function card(t, byPhase) {
    return '<div class="kb-card"' + (byPhase ? ' draggable="true"' : '') + ' data-card="' + t.id + '">' +
      '<div class="kb-card__top"><span class="kb-card__id">' + t.id + '</span>' + typeChip(t.type) + (t.bug ? '<span class="kb-flag" title="Bug">' + w.icon('flag', 10) + '</span>' : '') + (t.blocked ? '<span class="kb-block" title="Blocked">' + w.icon('link', 10) + '</span>' : '') +
        (TS.group !== 'ini' ? '<span class="grow"></span>' + iniChip(t.ini) : '') + '</div>' +
      '<div class="kb-card__t' + (isDone(t) ? ' lst-title--done' : '') + '">' + esc(t.title) + '</div>' +
      ((t.labels || []).length ? '<div class="kb-card__labels">' + t.labels.map(function (l) { return '<span class="lbl">' + esc(l) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="kb-card__foot">' + prioTag(t.pri) + '<span class="kb-card__est">' + t.est + 'h</span><span class="grow"></span>' + (byPhase ? '<span class="kb-card__due mono">' + esc(t.due || '—') + '</span>' : stagePill(t)) + '</div>' +
    '</div>';
  }

  /* ---- LIST ---- */
  function listView() {
    var ts = visible();
    if (!ts.length) return emptyState();
    var groups;
    if (TS.group === 'ini') groups = INI_ORDER.map(function (k) { return [iniChip(k, true), ts.filter(function (t) { return t.ini === k; }), INIS[k].color]; }).filter(function (g) { return g[1].length; });
    else if (TS.group === 'type') groups = Object.keys(TYPE).map(function (k) { return [typeChip(k) + ' ' + TYPE[k].label, ts.filter(function (t) { return t.type === k; }), TYPE[k].color]; }).filter(function (g) { return g[1].length; });
    else if (TS.group === 'pri') groups = ['P1', 'P2', 'P3', 'P4'].map(function (p) { return [PRIO[p].label, ts.filter(function (t) { return t.pri === p; }), PRIO[p].color]; }).filter(function (g) { return g[1].length; });
    else groups = PHASE_ORDER.map(function (k) { return [PHASE[k].label, ts.filter(function (t) { return phaseOf(t) === k; }), PHASE[k].color]; }).filter(function (g) { return g[1].length; });
    var head = '<div class="lst-head"><span class="lst-c-title">Task</span><span class="lst-c-as">Initiative</span><span class="lst-c-pri">Priority</span><span class="lst-c-st">Stage</span><span class="lst-c-est">Est</span><span class="lst-c-due">Due</span></div>';
    var body = groups.map(function (g) {
      var rows = g[1].slice().sort(cmp), doneN = rows.filter(isDone).length;
      return '<div class="lst-group"><div class="lst-group__h"><span class="lst-group__dot" style="background:' + g[2] + '"></span><span class="lst-group__t">' + g[0] + '</span><span class="lst-group__n">' + rows.length + '</span><span class="lst-group__pct faint mono">' + doneN + '/' + rows.length + ' done</span></div>' + rows.map(listRow).join('') + '</div>';
    }).join('');
    return '<div class="lst">' + head + body + '</div>';
  }
  function listRow(t) {
    return '<div class="lst-row" data-open="' + t.id + '">' +
      '<span class="lst-c-title"><span class="lst-id">' + t.id + '</span>' + typeChip(t.type) + '<span class="lst-title' + (isDone(t) ? ' lst-title--done' : '') + '">' + (t.bug ? '<span class="kb-flag">' + w.icon('flag', 10) + '</span> ' : '') + esc(t.title) + '</span>' + (t.blocked ? '<span class="lst-blk" title="Blocked">' + w.icon('link', 11) + '</span>' : '') + (t.labels || []).map(function (l) { return '<span class="lbl">' + esc(l) + '</span>'; }).join('') + '</span>' +
      '<span class="lst-c-as">' + iniChip(t.ini) + '</span>' +
      '<span class="lst-c-pri">' + prioTag(t.pri) + '</span><span class="lst-c-st">' + stagePill(t) + '</span><span class="lst-c-est mono">' + t.est + 'h</span><span class="lst-c-due mono">' + esc(t.due || '—') + '</span>' +
    '</div>';
  }

  /* ---- TABLE ---- */
  function tableView() {
    var ts = visible().slice().sort(cmp);
    if (!ts.length) return emptyState();
    return '<div class="atbl"><table><thead><tr><th>ID</th><th>Task</th><th>Initiative</th><th>Type</th><th>Priority</th><th>Stage</th><th class="ar">Est</th><th class="ar">Due</th></tr></thead><tbody>' +
      ts.map(function (t) { return '<tr data-open="' + t.id + '"><td class="mono atbl-id">' + t.id + '</td><td class="atbl-t">' + (t.bug ? '<span class="kb-flag">' + w.icon('flag', 10) + '</span> ' : '') + '<span class="' + (isDone(t) ? 'lst-title--done' : '') + '">' + esc(t.title) + '</span></td><td>' + iniChip(t.ini) + '</td><td>' + typeChip(t.type) + '</td><td>' + prioTag(t.pri) + '</td><td>' + stagePill(t) + '</td><td class="ar mono">' + t.est + 'h</td><td class="ar mono">' + esc(t.due || '—') + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
  }
  function emptyState() { return '<div class="actx-empty"><div class="actx-empty__i">' + w.icon('search', 22) + '</div><h3>Nothing here</h3><p class="muted">No tasks match — adjust filters or clear the search.</p></div>'; }

  /* ============================== WIRING ============================== */
  /* Open the clicked task's EXPANDED TICKET PAGE — the real one built on the initiative's
     Act board (same UI as Act). We hand the task to initiatives.js, which injects it into
     that initiative's Act model (if absent) and deep-links straight to its ticket page. */
  function openTicket(id) {
    var t = findT(id), x = t && INIS[t.ini];
    if (x && x.id && w.openInitiativeTicket && w.openInitiativeTicket(x.id, { id: t.id, title: t.title, type: t.type, si: t.si, pri: t.pri, est: t.est, due: t.due, labels: t.labels })) return;
    if (x && x.id && w.openInitiativeAt) w.openInitiativeAt(x.id, 'Act');
    else U.toast((id || '') + ' — open in its initiative’s Act board', { kind: 'accent' });
  }
  function wire(root) {
    function repaint() { render(root); }
    function repaintBody() { var b = U.$('[data-body]', root); if (b) { b.innerHTML = TS.view === 'list' ? listView() : TS.view === 'table' ? tableView() : boardView(); bindBody(); } }
    U.$$('[data-view]', root).forEach(function (b) { b.addEventListener('click', function () { TS.view = this.getAttribute('data-view'); repaint(); }); });
    U.$$('[data-kpi]', root).forEach(function (b) { b.addEventListener('click', function () {
      var k = this.getAttribute('data-kpi'); TS.f.metric = (k === 'total' || TS.f.metric === k) ? '' : k; TS.view = 'list'; repaint();
    }); });
    U.$$('[data-filter]', root).forEach(function (b) { b.addEventListener('click', function () {
      var key = this.getAttribute('data-filter');
      if (key === 'metric') { var om = [{ label: 'All tasks', selected: !TS.f.metric, onClick: function () { TS.f.metric = ''; repaint(); } }, { sep: true }]; ['progress', 'review', 'bugs', 'done'].forEach(function (mk) { om.push({ label: METRICS[mk].label, selected: TS.f.metric === mk, onClick: function () { TS.f.metric = mk; repaint(); } }); }); U.menu(this, om); return; }
      var opts;
      if (key === 'ini') opts = [{ label: 'All initiatives', selected: !TS.f.ini, onClick: function () { TS.f.ini = ''; repaint(); } }, { sep: true }].concat(INI_ORDER.map(function (k) { var n = pool().filter(function (t) { return t.ini === k; }).length; return { label: INIS[k].code + ' · ' + INIS[k].name, sub: n + '', dot: INIS[k].color, selected: TS.f.ini === k, onClick: function () { TS.f.ini = k; repaint(); } }; }));
      else if (key === 'type') opts = [{ label: 'All types', selected: !TS.f.type, onClick: function () { TS.f.type = ''; repaint(); } }, { sep: true }].concat(Object.keys(TYPE).map(function (k) { var n = pool().filter(function (t) { return t.type === k; }).length; return { label: TYPE[k].label, sub: n + '', dot: TYPE[k].color, selected: TS.f.type === k, onClick: function () { TS.f.type = k; repaint(); } }; }));
      else opts = [{ label: 'All priorities', selected: !TS.f.pri, onClick: function () { TS.f.pri = ''; repaint(); } }, { sep: true }].concat(['P1', 'P2', 'P3', 'P4'].map(function (p) { return { label: p + ' · ' + PRIO[p].label, dot: PRIO[p].color, selected: TS.f.pri === p, onClick: function () { TS.f.pri = p; repaint(); } }; }));
      U.menu(this, opts);
    }); });
    var gb = U.$('[data-group]', root); if (gb) gb.addEventListener('click', function () { U.menu(this, Object.keys(GROUPS).map(function (k) { return { label: GROUPS[k], selected: TS.group === k, onClick: function () { TS.group = k; repaint(); } }; })); });
    var fc = U.$('[data-fclear]', root); if (fc) fc.addEventListener('click', function () { TS.f = { ini: '', type: '', pri: '', metric: '' }; TS.q = ''; repaint(); });
    var si = U.$('[data-search]', root); if (si) si.addEventListener('input', function () { TS.q = this.value; repaintBody(); });
    bindBody();
    function bindBody() {
      U.$$('[data-open]', root).forEach(function (r) { r.addEventListener('click', function () { openTicket(this.getAttribute('data-open')); }); });
      var dragId = null;
      U.$$('[data-card]', root).forEach(function (el) {
        el.addEventListener('click', function (e) { if (e.target.closest('button')) return; openTicket(this.getAttribute('data-card')); });
        el.addEventListener('dragstart', function (e) { dragId = this.getAttribute('data-card'); this.classList.add('is-drag'); try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; } catch (_) {} });
        el.addEventListener('dragend', function () { this.classList.remove('is-drag'); dragId = null; U.$$('.kb-col__body.is-over', root).forEach(function (z) { z.classList.remove('is-over'); }); });
      });
      U.$$('[data-drop]', root).forEach(function (zone) {
        zone.addEventListener('dragover', function (e) { e.preventDefault(); try { e.dataTransfer.dropEffect = 'move'; } catch (_) {} this.classList.add('is-over'); });
        zone.addEventListener('dragleave', function () { this.classList.remove('is-over'); });
        zone.addEventListener('drop', function (e) { e.preventDefault(); this.classList.remove('is-over'); var ph = this.getAttribute('data-drop'), t = dragId && findT(dragId); if (t && phaseOf(t) !== ph) { setPhase(t, ph); U.toast(t.id + ' → ' + stageOf(t).name, { kind: 'success' }); repaint(); } });
      });
    }
  }

  /* ---- contextual subnav = initiative filter ---- */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.tasks = function (el) {
    function item(k, label, n, active) { return '<div class="subitem ' + (active ? 'subitem--active' : '') + '" data-tini="' + k + '"><span class="subitem__icon">' + (k ? '<span class="spill__dot" style="display:block;width:9px;height:9px;background:' + INIS[k].color + '">' + '</span>' : w.icon('star', 16)) + '</span><span class="subitem__main"><span class="subitem__t">' + esc(label) + '</span></span>' + (n != null ? '<span class="subitem__badge">' + n + '</span>' : '') + '</div>'; }
    el.innerHTML = U.subnavShell({
      sub: 'MINE', title: mem(ME).name.split(' ')[0] + '’s tasks',
      body: '<div class="subnav__group">By initiative</div>' + item('', 'All initiatives', pool().length, TS.f.ini === '') +
        INI_ORDER.map(function (k) { return item(k, INIS[k].code + ' · ' + INIS[k].name, pool().filter(function (t) { return t.ini === k; }).length, TS.f.ini === k); }).join('')
    });
    U.$$('[data-tini]', el).forEach(function (b) { b.addEventListener('click', function () { TS.f.ini = this.getAttribute('data-tini'); w.ATMOS_REMOUNT(); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.tasks = function (root) { render(root); };
})(window);
