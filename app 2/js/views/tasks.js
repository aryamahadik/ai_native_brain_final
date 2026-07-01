/* ============================================================================
   MY TASKS — the signed-in person's work ACROSS every initiative, LIVE.
   ----------------------------------------------------------------------------
   This is the per-person queue mapped END-TO-END onto the real Act backend
   (app2_backend.py). It is NOT a static list: it fetches `/api/act/mine`, which
   aggregates every live task in the workspace, filters to the tasks assigned to
   ME (Alberto · 'al'), and subscribes to the Act SSE stream — so the moment a
   task is created, reassigned, or moved in ANY initiative's Act board, it shows
   up (or updates) here automatically.

   Same surface as an initiative's Act board (Board · List · Table, KPI strip,
   filter chips, type/priority/stage atoms — all the global .actx-/.kb-/.lst-/
   .atbl classes in act.css). The distinguishing element is the Initiative
   column/chip. Clicking any task DEEP-LINKS straight into that task's ticket
   page on its initiative's real Act board, where the work gets done. Dragging a
   card between stage columns PATCHes the backend, so the move is real.
   ========================================================================== */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var ME = 'al';                         /* signed-in account — this is MY tasks */

  /* view/filter state (persists across re-renders) */
  var TS = { view: 'board', group: 'phase', f: { ini: '', type: '', pri: '', metric: '' }, q: '' };
  /* live data + connection state */
  var DATA = null, ROOT = null, ES = null, LOADING = false, LOADERR = false;

  /* ---------------------------------------------------------------- api */
  function jget(u) { return fetch(u).then(function (r) { return r.json(); }); }
  function jsend(method, u, body) {
    return fetch(u, { method: method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(function (r) { return r.json(); });
  }
  function fetchMine(cb) {
    jget('/api/act/mine?assignee=' + encodeURIComponent(ME))
      .then(function (d) { DATA = d; LOADERR = false; if (cb) cb(); })
      .catch(function (e) { console.error('[mytasks] load', e); LOADERR = true; if (cb) cb(); });
  }
  /* one SSE connection: every Act mutation (from here, from an Act board, from
     another tab) refetches the aggregate and repaints — the "live" in live queue. */
  function connectSSE() {
    if (ES) return;
    try {
      ES = new EventSource('/api/act/stream');
      ES.addEventListener('change', function () { fetchMine(refreshChrome); });
      ES.onerror = function () { /* browser auto-reconnects */ };
    } catch (e) { /* SSE unavailable — mutations still refetch explicitly */ }
  }
  function refreshChrome() {
    if (ROOT && document.body.contains(ROOT) && (location.hash || '').indexOf('tasks') > -1) render(ROOT);
    var sn = document.getElementById('subnav');
    if (sn && w.SUBNAV.tasks && (location.hash || '').indexOf('tasks') > -1) { try { w.SUBNAV.tasks(sn); } catch (e) {} }
  }

  /* ---- atoms (mirror the Act board's TYPE / PRIO so the look is identical) ---- */
  var TYPE = {
    tech:    { label: 'Engineering', short: 'Tech',     color: '#3b6ea5' },
    design:  { label: 'Design',      short: 'Design',   color: '#7c5cc4' },
    nontech: { label: 'Non-tech',    short: 'Non-tech', color: '#2f8e7a' },
    bug:     { label: 'Bug',         short: 'Bug',      color: '#c0432f' },
    custom:  { label: 'Custom',      short: 'Custom',   color: '#b8791f' }
  };
  var PRIO = { P1: { label: 'Urgent', color: 'var(--danger)' }, P2: { label: 'High', color: 'var(--warn)' }, P3: { label: 'Medium', color: '#3b6ea5' }, P4: { label: 'Low', color: 'var(--text-3)' } };
  /* universal phases = the board's four columns (stages flow left → right, like Act) */
  var PHASE = {
    todo:     { key: 'todo',     label: 'To Do',       color: '#9a948c' },
    progress: { key: 'progress', label: 'In Progress', color: 'var(--accent)' },
    review:   { key: 'review',   label: 'In Review',   color: 'var(--info)' },
    done:     { key: 'done',     label: 'Done',        color: 'var(--success)' }
  };
  var PHASE_ORDER = ['todo', 'progress', 'review', 'done'];
  var GROUPS = { phase: 'Stage', ini: 'Initiative', type: 'Type', pri: 'Priority' };
  /* an ACTIVE stage whose name reads like a gate/hand-off is "In Review"; every
     other active stage is "In Progress". Word-boundary matched so "de-SIGN-ing"
     doesn't get misread as a sign-off. todo/done come from the stage category. */
  var REVIEW_RX = /\b(review|reviews|qa|approv\w*|verif\w*|validat\w*|sign[- ]?off|staging|scheduled|testing|accepted|uat)\b/i;

  /* stable per-initiative colours (fall back to a palette for unknown ids) */
  var INI_COLORS = { i1: '#5b8266', i2: '#4a7a9c', i3: '#9c7b4a', i4: '#a8576e', i5: '#6a5b9c', i6: '#4a9c8a', i7: '#a86a4a' };
  var INI_PALETTE = ['#5b8266', '#a8576e', '#4a7a9c', '#9c7b4a', '#6a5b9c', '#4a9c8a', '#a86a4a', '#7a7a4a'];

  /* ---------------------------------------------------------------- model (all derived from DATA) */
  function allTasks() { return (DATA && DATA.tasks) || []; }
  function byId(id) { return allTasks().find(function (t) { return t.id === id; }); }
  function pool() { return allTasks().filter(function (t) { return t.assignee === ME; }); }
  function wfListFor(ini) { return (DATA && DATA.workflows && DATA.workflows[ini]) || []; }
  function wfOf(t) { var l = wfListFor(t.ini); return l.find(function (x) { return x.id === t.wf; }) || l[0] || null; }
  function typeOf(t) { var wf = wfOf(t); return (wf && wf.type) || t.type || 'tech'; }
  function stagesOf(t) { var wf = wfOf(t); return (wf && wf.stages) || []; }
  function stageObj(t) { var s = stagesOf(t); return s.find(function (x) { return x.id === t.stage; }) || s[0] || { name: '', cat: 'todo' }; }
  function stageName(t) { return stageObj(t).name || ''; }
  function phaseOf(t) { var s = stageObj(t); if (!s) return 'todo'; if (s.cat === 'todo') return 'todo'; if (s.cat === 'done') return 'done'; return REVIEW_RX.test(s.name || '') ? 'review' : 'progress'; }
  function isDone(t) { return phaseOf(t) === 'done'; }
  function isBug(t) { return !!t.bug || typeOf(t) === 'bug'; }
  function blockedNow(t) { return (t.blockedBy || []).some(function (b) { var bt = byId(b); return bt && !bt.canceled && phaseOf(bt) !== 'done'; }); }
  function meName() { var p = ((DATA && DATA.people) || []).find(function (x) { return x.id === ME; }); return (p && p.name) || (S.member && S.member(ME) && S.member(ME).name) || 'Me'; }

  /* stage ordering (DFS over next-pointers; falls back to declared order) — used
     to pick a concrete stage id when a card is dragged into a phase column. */
  function wfRanks(wf) { var stages = wf.stages, rank = {}; function dfs(id, seen) { if (rank[id] != null) return rank[id]; if (seen[id]) return 0; seen[id] = 1; var r = 0; stages.forEach(function (p) { if ((p.next || []).indexOf(id) > -1) r = Math.max(r, dfs(p.id, seen) + 1); }); seen[id] = 0; rank[id] = r; return r; } stages.forEach(function (s) { dfs(s.id, {}); }); return rank; }
  function orderedStages(wf) { var rank = wfRanks(wf), idx = {}; wf.stages.forEach(function (s, i) { idx[s.id] = i; }); return wf.stages.slice().sort(function (a, b) { return (rank[a.id] - rank[b.id]) || (idx[a.id] - idx[b.id]); }); }
  function stageForPhase(wf, phase) {
    var ord = orderedStages(wf);
    if (phase === 'todo') { return (ord.find(function (x) { return x.cat === 'todo'; }) || ord[0]).id; }
    if (phase === 'done') { return (ord.slice().reverse().find(function (x) { return x.cat === 'done'; }) || ord[ord.length - 1]).id; }
    var active = ord.filter(function (x) { return x.cat === 'active'; });
    if (phase === 'review') { return (active.filter(function (x) { return REVIEW_RX.test(x.name || ''); }).pop() || active[active.length - 1] || ord.find(function (x) { return x.cat !== 'todo'; }) || ord[0]).id; }
    return (active.find(function (x) { return !REVIEW_RX.test(x.name || ''); }) || active[0] || ord.find(function (x) { return x.cat === 'active'; }) || ord[0]).id;
  }

  /* ---- initiatives present in MY tasks, ordered like the app, coded INI-N ---- */
  function iniInfo(id) {
    var it = (S.getInitiative && S.getInitiative(id)) || {};
    var all = ((S.state && S.state.initiatives) || []).filter(function (x) { return !x.archived; });
    var idx = all.findIndex ? all.findIndex(function (x) { return x.id === id; }) : -1;
    var code = 'INI-' + (idx >= 0 ? idx + 1 : ((id || '').replace(/\D/g, '') || '?'));
    var color = INI_COLORS[id] || INI_PALETTE[(idx >= 0 ? idx : 0) % INI_PALETTE.length];
    return { id: id, code: code, name: it.name || id, color: color };
  }
  function iniList() {
    var present = []; pool().forEach(function (t) { if (t.ini && present.indexOf(t.ini) < 0) present.push(t.ini); });
    var order = ((S.state && S.state.initiatives) || []).map(function (x) { return x.id; });
    present.sort(function (a, b) { var ia = order.indexOf(a); var ib = order.indexOf(b); if (ia < 0) ia = 99; if (ib < 0) ib = 99; return ia - ib; });
    return present.map(iniInfo);
  }

  /* ---- atoms ---- */
  function typeChip(type) { var ty = TYPE[type] || TYPE.tech; return '<span class="tchip" style="--tc:' + ty.color + '">' + ty.short + '</span>'; }
  function prioTag(p) { var pr = PRIO[p] || PRIO.P3; return '<span class="prio" title="Priority · ' + pr.label + '"><span class="prio__dot" style="background:' + pr.color + '"></span>' + p + '</span>'; }
  function stagePill(t) { var ph = phaseOf(t); return '<span class="spill"><span class="spill__dot" style="background:' + PHASE[ph].color + '"></span>' + esc(stageName(t) || PHASE[ph].label) + '</span>'; }
  function iniChip(id, full) { var x = iniInfo(id); return '<span class="spill" title="' + esc(x.code + ' · ' + x.name) + '"><span class="spill__dot" style="background:' + x.color + '"></span>' + x.code + (full ? ' · ' + esc(x.name) : '') + '</span>'; }

  var KPI_COLOR = { total: 'var(--accent)', progress: 'var(--accent)', review: 'var(--info)', bugs: 'var(--danger)', done: 'var(--success)' };
  function kpiCell(key, l, v) {
    var on = key !== 'total' && TS.f.metric === key;
    return '<button type="button" class="actx-kpi actx-kpi--btn' + (on ? ' is-on' : '') + '" data-kpi="' + key + '" style="--kc:' + (KPI_COLOR[key] || 'var(--text-strong)') + '" title="Show ' + esc(l.toLowerCase()) + ' in a list"><div class="actx-kpi__l">' + l + '</div><div class="actx-kpi__v">' + v + '</div></button>';
  }

  /* ---- filters / counts ---- */
  var METRICS = {
    progress: { label: 'In progress', test: function (t) { return phaseOf(t) === 'progress'; } },
    review:   { label: 'In review',   test: function (t) { return phaseOf(t) === 'review'; } },
    bugs:     { label: 'Open bugs',   test: function (t) { return isBug(t) && !isDone(t); } },
    done:     { label: 'Done',        test: function (t) { return isDone(t); } }
  };
  function visible() {
    var q = (TS.q || '').toLowerCase(), met = METRICS[TS.f.metric];
    return pool().filter(function (t) {
      if (TS.f.ini && t.ini !== TS.f.ini) return false;
      if (TS.f.type && typeOf(t) !== TS.f.type) return false;
      if (TS.f.pri && t.pri !== TS.f.pri) return false;
      if (met && !met.test(t)) return false;
      if (q && (t.title || '').toLowerCase().indexOf(q) < 0 && (t.id || '').toLowerCase().indexOf(q) < 0) return false;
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
      bugs: n(function (t) { return isBug(t) && !isDone(t); }),
      pct: total ? Math.round(done / total * 100) : 0
    };
  }
  function cmp(a, b) {
    return (PHASE_ORDER.indexOf(phaseOf(a)) - PHASE_ORDER.indexOf(phaseOf(b))) ||
      ((a.pri || 'P4') > (b.pri || 'P4') ? 1 : (a.pri || 'P4') < (b.pri || 'P4') ? -1 : 0) || (a.id > b.id ? 1 : -1);
  }

  /* ============================== RENDER ============================== */
  function render(root) {
    ROOT = root;
    if (!DATA) { LOADERR ? renderError(root) : renderLoading(root); return; }
    var c = counts(), inis = iniList();
    var body = TS.view === 'list' ? listView() : TS.view === 'table' ? tableView() : boardView();
    root.innerHTML =
      '<div class="view__pad view__pad--wide fade-in">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">PER-PERSON QUEUE · ALL INITIATIVES</div><h1>My tasks</h1>' +
          '<div class="phead__sub">' + U.avatar(meName(), { cls: 'avatar--sm' }) + '<span class="strong">' + esc(meName()) + '</span><span>·</span><span class="num">' + c.total + '</span><span>tasks across</span><span class="num">' + inis.length + '</span><span>initiative' + (inis.length === 1 ? '' : 's') + '</span></div></div></div>' +
        head(c) +
        '<div class="actx-body--page" data-body>' + body + '</div>' +
        '<p class="mt-foot">This is ' + esc(meName().split(' ')[0]) + '’s live queue across every initiative, on the same board as Act. Switch <b>Board · List · Table</b>, regroup, or filter — every task carries its <b>initiative</b>. Open any task to act on it in its initiative’s board; drag a card to move its stage for real.</p>' +
      '</div>';
    wire(root);
  }
  function renderLoading(root) {
    root.innerHTML = '<div class="view__pad view__pad--wide fade-in"><div class="phead"><div class="phead__title"><div class="eyebrow">PER-PERSON QUEUE · ALL INITIATIVES</div><h1>My tasks</h1></div></div>' +
      '<div class="ax-loading"><span class="ax-spin"></span><span>Loading your tasks…</span></div></div>';
  }
  function renderError(root) {
    root.innerHTML = '<div class="view__pad view__pad--wide fade-in"><div class="phead"><div class="phead__title"><div class="eyebrow">PER-PERSON QUEUE · ALL INITIATIVES</div><h1>My tasks</h1></div></div>' +
      '<div class="ax-loading ax-loading--err"><div class="ax-empty__i">' + w.icon('flag', 20) + '</div><h3>Can’t reach the Act backend</h3><p class="muted">Run <code>python3 app2_backend.py</code> from the repo root (it serves the app + Act API on :8802), then retry.</p><button class="btn btn--sm btn--accent" data-retry>' + w.icon('refresh', 13) + 'Retry</button></div></div>';
    var r = U.$('[data-retry]', root); if (r) r.addEventListener('click', function () { LOADERR = false; renderLoading(root); fetchMine(function () { render(root); }); });
  }

  function anyFilter() { return !!(TS.f.ini || TS.f.type || TS.f.pri || TS.f.metric || TS.q); }
  function fbtn(key, label) {
    var v = TS.f[key], on = !!v, txt = label;
    if (on) txt = key === 'ini' ? iniInfo(v).code : key === 'type' ? (TYPE[v] || {}).label || v : (PRIO[v] || {}).label || v;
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
    if (TS.group === 'ini') return iniList().map(function (x) { return { id: x.id, head: iniChip(x.id, true), items: ts.filter(function (t) { return t.ini === x.id; }) }; });
    if (TS.group === 'type') return Object.keys(TYPE).map(function (k) { return { id: k, head: typeChip(k) + '<span class="kb-col__t">' + esc(TYPE[k].label) + '</span>', items: ts.filter(function (t) { return typeOf(t) === k; }) }; }).filter(function (c) { return c.items.length; });
    if (TS.group === 'pri') return ['P1', 'P2', 'P3', 'P4'].map(function (p) { return { id: p, head: '<span class="kb-col__t"><span class="spill__dot" style="background:' + PRIO[p].color + '"></span>' + p + ' · ' + PRIO[p].label + '</span>', items: ts.filter(function (t) { return t.pri === p; }) }; }).filter(function (c) { return c.items.length; });
    /* default: stage phases (drop-enabled) */
    return PHASE_ORDER.map(function (k) { return { id: k, drop: true, head: '<span class="kb-col__t"><span class="spill__dot" style="background:' + PHASE[k].color + '"></span>' + PHASE[k].label + '</span>', items: ts.filter(function (t) { return phaseOf(t) === k; }) }; });
  }
  function boardView() {
    var ts = visible();
    if (!ts.length) return emptyState();
    var byPhase = TS.group === 'phase';
    var cols = boardCols().map(function (col) {
      var items = col.items.slice().sort(cmp);
      return '<div class="kb-col"><div class="kb-col__h">' + (col.head.indexOf('kb-col__t') < 0 ? '<span class="kb-col__t">' + col.head + '</span>' : col.head) + '<span class="kb-col__n">' + items.length + '</span></div>' +
        '<div class="kb-col__body"' + (col.drop ? ' data-drop="' + col.id + '"' : '') + '>' + (items.map(function (t) { return card(t, byPhase); }).join('') || '<div class="kb-empty faint">' + (col.drop ? 'Drop here' : 'None') + '</div>') + '</div></div>';
    }).join('');
    var cap = TS.group === 'phase'
      ? '<span class="faint" style="font-size:10px">stages flow left → right · drag to move</span>'
      : '<span class="faint" style="font-size:10px">grouped by ' + esc((GROUPS[TS.group] || '').toLowerCase()) + '</span>';
    return '<div class="kb-cap"><span class="kb-cap__l">BOARD</span><span class="kb-cap__n">' + esc(GROUPS[TS.group] || 'Stage') + '</span>' + cap + '</div>' +
      '<div class="kb"><div class="kb-cols">' + cols + '</div></div>';
  }
  function card(t, byPhase) {
    return '<div class="kb-card"' + (byPhase ? ' draggable="true"' : '') + ' data-card="' + t.id + '">' +
      '<div class="kb-card__top"><span class="kb-card__id">' + t.id + '</span>' + typeChip(typeOf(t)) + (isBug(t) ? '<span class="kb-flag" title="Bug">' + w.icon('flag', 10) + '</span>' : '') + (blockedNow(t) ? '<span class="kb-block" title="Blocked">' + w.icon('link', 10) + '</span>' : '') +
        (TS.group !== 'ini' ? '<span class="grow"></span>' + iniChip(t.ini) : '') + '</div>' +
      '<div class="kb-card__t' + (isDone(t) ? ' lst-title--done' : '') + '">' + esc(t.title) + '</div>' +
      ((t.labels || []).length ? '<div class="kb-card__labels">' + t.labels.map(function (l) { return '<span class="lbl">' + esc(l) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="kb-card__foot">' + prioTag(t.pri) + '<span class="kb-card__est">' + (t.est || 0) + 'h</span><span class="grow"></span>' + (byPhase ? '<span class="kb-card__due mono">' + esc(t.due || '—') + '</span>' : stagePill(t)) + '</div>' +
    '</div>';
  }

  /* ---- LIST ---- */
  function listView() {
    var ts = visible();
    if (!ts.length) return emptyState();
    var groups;
    if (TS.group === 'ini') groups = iniList().map(function (x) { return [iniChip(x.id, true), ts.filter(function (t) { return t.ini === x.id; }), x.color]; }).filter(function (g) { return g[1].length; });
    else if (TS.group === 'type') groups = Object.keys(TYPE).map(function (k) { return [typeChip(k) + ' ' + TYPE[k].label, ts.filter(function (t) { return typeOf(t) === k; }), TYPE[k].color]; }).filter(function (g) { return g[1].length; });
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
      '<span class="lst-c-title"><span class="lst-id">' + t.id + '</span>' + typeChip(typeOf(t)) + '<span class="lst-title' + (isDone(t) ? ' lst-title--done' : '') + '">' + (isBug(t) ? '<span class="kb-flag">' + w.icon('flag', 10) + '</span> ' : '') + esc(t.title) + '</span>' + (blockedNow(t) ? '<span class="lst-blk" title="Blocked">' + w.icon('link', 11) + '</span>' : '') + (t.labels || []).map(function (l) { return '<span class="lbl">' + esc(l) + '</span>'; }).join('') + '</span>' +
      '<span class="lst-c-as">' + iniChip(t.ini) + '</span>' +
      '<span class="lst-c-pri">' + prioTag(t.pri) + '</span><span class="lst-c-st">' + stagePill(t) + '</span><span class="lst-c-est mono">' + (t.est || 0) + 'h</span><span class="lst-c-due mono">' + esc(t.due || '—') + '</span>' +
    '</div>';
  }

  /* ---- TABLE ---- */
  function tableView() {
    var ts = visible().slice().sort(cmp);
    if (!ts.length) return emptyState();
    return '<div class="atbl"><table><thead><tr><th>ID</th><th>Task</th><th>Initiative</th><th>Type</th><th>Priority</th><th>Stage</th><th class="ar">Est</th><th class="ar">Due</th></tr></thead><tbody>' +
      ts.map(function (t) { return '<tr data-open="' + t.id + '"><td class="mono atbl-id">' + t.id + '</td><td class="atbl-t">' + (isBug(t) ? '<span class="kb-flag">' + w.icon('flag', 10) + '</span> ' : '') + '<span class="' + (isDone(t) ? 'lst-title--done' : '') + '">' + esc(t.title) + '</span></td><td>' + iniChip(t.ini) + '</td><td>' + typeChip(typeOf(t)) + '</td><td>' + prioTag(t.pri) + '</td><td>' + stagePill(t) + '</td><td class="ar mono">' + (t.est || 0) + 'h</td><td class="ar mono">' + esc(t.due || '—') + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
  }
  function emptyState() {
    if (!pool().length) return '<div class="actx-empty"><div class="actx-empty__i">' + w.icon('check', 22) + '</div><h3>No tasks assigned to you</h3><p class="muted">Nothing is on your plate yet. Open an initiative’s <b>Act</b> board and assign yourself a task — it will appear here instantly.</p></div>';
    return '<div class="actx-empty"><div class="actx-empty__i">' + w.icon('search', 22) + '</div><h3>Nothing here</h3><p class="muted">No tasks match — adjust filters or clear the search.</p></div>';
  }

  /* ============================== ACTIONS ============================== */
  /* Open the clicked task's EXPANDED TICKET PAGE — the real one on its initiative's
     Act board. The task already exists in the backend, so openInitiativeTicket's
     get-or-create resolves it by id and deep-links straight to its ticket page. */
  function openTicket(id) {
    var t = byId(id); if (!t) { U.toast('Task not found — it may have moved', { kind: 'warn' }); return; }
    var seed = { id: t.id, seedKey: t.seedKey || t.id, title: t.title, type: typeOf(t), pri: t.pri, est: t.est, due: t.due, labels: t.labels || [], who: t.assignee, rep: t.reporter, desc: t.desc, overview: t.overview, acceptance: t.acceptance, tech: t.tech, severity: t.severity };
    if (w.openInitiativeTicket && w.openInitiativeTicket(t.ini, seed)) return;
    if (w.openInitiativeAt) w.openInitiativeAt(t.ini, 'Act');
    else U.toast((id || '') + ' — open in its initiative’s Act board', { kind: 'accent' });
  }
  /* Drag a card to another phase column → move the task's stage for REAL. */
  function movePhase(id, phase) {
    var t = byId(id); if (!t || phaseOf(t) === phase) return;
    var wf = wfOf(t); if (!wf) return;
    var sid = stageForPhase(wf, phase);
    t.stage = sid;                                   /* optimistic — snappy UI */
    if (ROOT) render(ROOT);
    U.toast(t.id + ' → ' + PHASE[phase].label, { kind: 'success' });
    jsend('PATCH', '/api/act/tasks/' + t.id, { stage: sid, _actor: 'You' }).then(function () { fetchMine(refreshChrome); }).catch(function () { fetchMine(refreshChrome); });
  }

  /* ============================== WIRING ============================== */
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
      if (key === 'ini') opts = [{ label: 'All initiatives', selected: !TS.f.ini, onClick: function () { TS.f.ini = ''; repaint(); } }, { sep: true }].concat(iniList().map(function (x) { var n = pool().filter(function (t) { return t.ini === x.id; }).length; return { label: x.code + ' · ' + x.name, sub: n + '', dot: x.color, selected: TS.f.ini === x.id, onClick: function () { TS.f.ini = x.id; repaint(); } }; }));
      else if (key === 'type') opts = [{ label: 'All types', selected: !TS.f.type, onClick: function () { TS.f.type = ''; repaint(); } }, { sep: true }].concat(Object.keys(TYPE).map(function (k) { var n = pool().filter(function (t) { return typeOf(t) === k; }).length; return { label: TYPE[k].label, sub: n + '', dot: TYPE[k].color, selected: TS.f.type === k, onClick: function () { TS.f.type = k; repaint(); } }; }).filter(function (o) { return o.sub !== '0'; }));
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
        zone.addEventListener('drop', function (e) { e.preventDefault(); this.classList.remove('is-over'); var ph = this.getAttribute('data-drop'); if (dragId) movePhase(dragId, ph); });
      });
    }
  }

  /* ---- contextual subnav = initiative filter (live counts) ---- */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.tasks = function (el) {
    var inis = iniList(), total = pool().length;
    function item(id, label, n, active, color) { return '<div class="subitem ' + (active ? 'subitem--active' : '') + '" data-tini="' + (id || '') + '"><span class="subitem__icon">' + (id ? '<span class="spill__dot" style="display:block;width:9px;height:9px;background:' + color + '"></span>' : w.icon('star', 16)) + '</span><span class="subitem__main"><span class="subitem__t">' + esc(label) + '</span></span>' + (n != null ? '<span class="subitem__badge">' + n + '</span>' : '') + '</div>'; }
    el.innerHTML = U.subnavShell({
      sub: 'MINE', title: meName().split(' ')[0] + '’s tasks',
      body: '<div class="subnav__group">By initiative</div>' + item('', 'All initiatives', total, TS.f.ini === '', '') +
        inis.map(function (x) { return item(x.id, x.code + ' · ' + x.name, pool().filter(function (t) { return t.ini === x.id; }).length, TS.f.ini === x.id, x.color); }).join('')
    });
    U.$$('[data-tini]', el).forEach(function (b) { b.addEventListener('click', function () { TS.f.ini = this.getAttribute('data-tini'); if (ROOT && document.body.contains(ROOT)) render(ROOT); w.SUBNAV.tasks(el); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.tasks = function (root) {
    ROOT = root; connectSSE();
    if (DATA) { render(root); return; }
    if (LOADERR) { renderError(root); return; }
    renderLoading(root);
    if (!LOADING) { LOADING = true; fetchMine(function () { LOADING = false; if (ROOT && document.body.contains(ROOT) && (location.hash || '').indexOf('tasks') > -1) { render(ROOT); var sn = document.getElementById('subnav'); if (sn && w.SUBNAV.tasks) { try { w.SUBNAV.tasks(sn); } catch (e) {} } } }); }
  };
})(window);
