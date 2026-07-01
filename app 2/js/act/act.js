/* ============================================================================
   ACT — the live execution cockpit  (v4, backend-backed + people/time centric)
   ----------------------------------------------------------------------------
   A complete rewrite of the Act section. Tasks, people (the workspace roster)
   and TIME ALLOCATIONS live in a real backend (app2_backend.py) and stream over
   SSE, so the board is live, persistent and shared across tabs. Four views:

     • Board    — kanban by workflow stage (drag to move)
     • People   — one lane per teammate: live presence + capacity bar + tasks
                  (drag a task onto a person to reassign)
     • Schedule — a week grid where you assign a task's HOURS to a person/day;
                  over-allocation lights up; blocks mirror onto the Calendar
     • Table    — dense sortable list

   Adding a person here adds them to the workspace (roster + everywhere). Every
   number is real and recomputed server-side. Nothing is hardcoded per render.
   ========================================================================== */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc, icon = w.icon;

  /* ---------------------------------------------------------------- constants */
  var TYPE = {
    tech:    { label: 'Engineering', short: 'Eng',      color: '#3b6ea5' },
    design:  { label: 'Design',      short: 'Design',   color: '#7c5cc4' },
    nontech: { label: 'Non-tech',    short: 'Non-tech', color: '#2f8e7a' },
    bug:     { label: 'Bug',         short: 'Bug',      color: '#c0432f' },
    custom:  { label: 'Custom',      short: 'Custom',   color: '#b8791f' }
  };
  var PRIO = { P1: { label: 'Urgent', color: 'var(--danger)' }, P2: { label: 'High', color: 'var(--warn)' }, P3: { label: 'Medium', color: '#3b6ea5' }, P4: { label: 'Low', color: 'var(--text-3)' } };
  var SEV = { S1: 'P1', S2: 'P2', S3: 'P3', S4: 'P4' };
  var SEVLBL = { S1: 'Critical', S2: 'Major', S3: 'Minor', S4: 'Trivial' };
  var CAT = { todo: '#9a948c', active: 'var(--accent)', done: 'var(--success)' };
  var PRES = { online: '#2f8e5e', away: '#b8791f', dnd: '#c0432f', offline: '#9a948c' };
  var GROUPS = { wf: 'Workflow', who: 'Assignee', pri: 'Priority', none: 'None' };
  var METRICS = {
    active:  { label: 'In progress', test: function (t) { return isOpen(t) && stageOf(t).cat === 'active'; } },
    blocked: { label: 'Blocked',     test: function (t) { return isOpen(t) && blockedNow(t); } },
    bugs:    { label: 'Open bugs',   test: function (t) { return t.bug && isOpen(t); } },
    done:    { label: 'Done',        test: function (t) { return isDone(t); } }
  };
  var ROLE_FIT = {
    tech:   { Eng: 96, Data: 80, PM: 58, Design: 46 }, bug: { Eng: 95, Data: 74, PM: 54, Design: 44 },
    design: { Design: 96, PM: 66, Eng: 54, Data: 48 }, nontech: { PM: 93, Design: 72, Data: 68, Eng: 60 },
    custom: { PM: 82, Eng: 80, Design: 78, Data: 78 }
  };
  var LABELS = ['checkout', 'caching', 'mobile', 'billing', 'infra', 'copy', 'a11y', 'perf'];
  var ME = 'al';

  /* ---------------------------------------------------------------- state */
  var CACHE = {};           // ini -> backend state payload
  var WF = {};              // product -> workflows[] (client structure; resets on reload, like the old board)
  var ACT = { view: 'board', board: null, open: null, group: 'wf', f: { wf: '', who: '', pri: '', metric: '' }, q: '', assignOpen: false, assignFor: null, assignSel: null };
  var CUR = { ini: null, product: '_' };
  var ES = null, WID = 2000, SID = 3000, LOAD_ERR = {}, LOADING = {};

  /* ---------------------------------------------------------------- api */
  function jget(u) { return fetch(u).then(function (r) { return r.json(); }); }
  function jsend(method, u, body) {
    return fetch(u, { method: method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(function (r) { return r.json(); });
  }
  function load(ini, product, cb) {
    jget('/api/act/state?ini=' + encodeURIComponent(ini) + '&product=' + encodeURIComponent(product || '_'))
      .then(function (st) { LOAD_ERR[ini] = false; CACHE[ini] = st; reconcileRoster(st.people); rebuildBridge(ini, st); if (cb) cb(st); })
      .catch(function (e) { console.error('[act] load', e); LOAD_ERR[ini] = true; if (cb) cb(null); });
  }
  function reload(cb) { load(CUR.ini, CUR.product, cb); }

  /* push backend roster into the app's member store so the WHOLE app (Team,
     Calendar, pickers) sees people added here — the "sync with real people". */
  function reconcileRoster(people) {
    if (!people) return;
    var byId = {}; S.state.members.forEach(function (m) { byId[m.id] = m; });
    people.forEach(function (p) {
      if (p.active === false) return;
      if (byId[p.id]) { var m = byId[p.id]; m.pres = p.pres || m.pres; m.role = p.role || m.role; m.name = p.name || m.name; }
      else S.state.members.push({ id: p.id, name: p.name, role: p.role || 'Eng', title: p.title || '', email: p.email || (p.id + '@acme.co'), perm: p.perm || 'Member', pres: p.pres || 'online', last: 'now', tz: '' });
    });
  }

  function connectSSE() {
    if (ES) return;
    try {
      ES = new EventSource('/api/act/stream');
      ES.addEventListener('change', function () { if (CUR.ini) reload(function () { repaint(); }); });
      ES.onerror = function () { /* browser auto-reconnects */ };
    } catch (e) { /* SSE unavailable — mutations still refetch explicitly */ }
  }

  /* ---------------------------------------------------------------- accessors (on CACHE[CUR.ini]) */
  function st() { return CACHE[CUR.ini] || { people: [], tasks: [], allocations: [], capacity: {}, week: { days: [] } }; }
  function wfsFor(product) { product = product || '_'; if (!WF[product]) WF[product] = defaultWorkflows(); return WF[product]; }
  function wfs() { return wfsFor(CUR.product); }
  function wfById(id) { return wfs().find(function (x) { return x.id === id; }); }
  function wfOf(t) { return wfById(t.wf) || wfs()[0]; }
  function stagesOf(t) { return wfOf(t).stages; }
  function stageOf(t) { var s = stagesOf(t); return s.find(function (x) { return x.id === t.stage; }) || s[0]; }
  function typeOf(t) { return wfOf(t).type; }
  function isTechy(t) { var ty = typeOf(t); return ty === 'tech' || ty === 'bug' || t.bug; }
  function isDone(t) { return stageOf(t).cat === 'done'; }
  function isOpen(t) { return !t.canceled && !isDone(t); }
  function tasksAll() { return st().tasks || []; }
  function findT(id) { return tasksAll().find(function (x) { return x.id === id; }); }
  function blockedNow(t) { return (t.blockedBy || []).some(function (b) { var bt = findT(b); return bt && isOpen(bt); }); }
  function people(all) { return (st().people || []).filter(function (p) { return all || p.active !== false; }); }
  function person(id) { return (st().people || []).find(function (p) { return p.id === id; }) || S.member(id); }
  function memName(id) { var x = person(id); return x ? x.name : (id === 'Atmos' ? 'Atmos · auto' : id || 'Unassigned'); }
  function allocs() { return st().allocations || []; }
  function allocsFor(taskId) { return allocs().filter(function (a) { return a.taskId === taskId; }); }
  function taskHours(taskId) { return allocsFor(taskId).reduce(function (n, a) { return n + (+a.hours || 0); }, 0); }
  function cap(pid) { return (st().capacity || {})[pid] || { capacity: (person(pid) || {}).capacity || 32, iniHours: 0, totalHours: 0, byDay: {} }; }
  function week() { return st().week || { days: [] }; }

  function nextStages(wf, sid) { var s = wf.stages.find(function (x) { return x.id === sid; }); if (!s) return []; return (s.next || []).map(function (n) { return wf.stages.find(function (x) { return x.id === n; }); }).filter(Boolean); }
  function wfRanks(wf) { var stages = wf.stages, rank = {}; function dfs(id, seen) { if (rank[id] != null) return rank[id]; if (seen[id]) return 0; seen[id] = 1; var r = 0; stages.forEach(function (p) { if ((p.next || []).indexOf(id) > -1) r = Math.max(r, dfs(p.id, seen) + 1); }); seen[id] = 0; rank[id] = r; return r; } stages.forEach(function (s) { dfs(s.id, {}); }); return rank; }
  function orderedStages(wf) { var rank = wfRanks(wf), idx = {}; wf.stages.forEach(function (s, i) { idx[s.id] = i; }); return wf.stages.slice().sort(function (a, b) { return (rank[a.id] - rank[b.id]) || (idx[a.id] - idx[b.id]); }); }

  function visibleTasks(skipWf) {
    var q = (ACT.q || '').toLowerCase(), met = METRICS[ACT.f.metric];
    return tasksAll().filter(function (t) {
      if (t.canceled || t.sub) return false;
      if (!skipWf && ACT.f.wf && t.wf !== ACT.f.wf) return false;
      if (ACT.f.who && t.assignee !== ACT.f.who) return false;
      if (ACT.f.pri && t.pri !== ACT.f.pri) return false;
      if (met && !met.test(t)) return false;
      if (q && t.title.toLowerCase().indexOf(q) < 0 && t.id.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function counts() {
    var open = tasksAll().filter(function (t) { return !t.canceled && !t.sub; });
    var done = open.filter(isDone).length;
    return {
      total: open.length, done: done,
      active: open.filter(function (t) { return isOpen(t) && stageOf(t).cat === 'active'; }).length,
      blocked: open.filter(function (t) { return isOpen(t) && blockedNow(t); }).length,
      bugs: open.filter(function (t) { return t.bug && isOpen(t); }).length,
      pct: open.length ? Math.round(done / open.length * 100) : 0
    };
  }
  function weekLoad() {
    var alloc = 0, capT = 0;
    people().forEach(function (p) { var c = cap(p.id); alloc += c.totalHours; capT += c.capacity; });
    return { alloc: alloc, cap: capT, pct: capT ? Math.round(alloc / capT * 100) : 0 };
  }

  /* ---------------------------------------------------------------- workflows (client structure) */
  function stg(id, name, cat) { return { id: id, name: name, cat: cat, next: [] }; }
  function lin(stages) { for (var i = 0; i < stages.length - 1; i++) stages[i].next = [stages[i + 1].id]; return stages; }
  function defaultWorkflows() {
    return [
      { id: 'eng', name: 'Engineering', type: 'tech', icon: 'layers', desc: 'Code work — branch to merge, gated by review and QA.', stages: lin([stg('backlog', 'Backlog', 'todo'), stg('progress', 'In Progress', 'active'), stg('review', 'In Review', 'active'), stg('qa', 'QA', 'active'), stg('done', 'Done', 'done')]) },
      { id: 'design', name: 'Design', type: 'design', icon: 'spark', desc: 'Design work — explore, review, approve, hand off.', stages: lin([stg('backlog', 'Backlog', 'todo'), stg('designing', 'Designing', 'active'), stg('review', 'Review', 'active'), stg('approved', 'Approved', 'active'), stg('done', 'Done', 'done')]) },
      { id: 'content', name: 'Content', type: 'nontech', icon: 'file', desc: 'Docs, comms and other non-engineering deliverables.', stages: lin([stg('todo', 'To Do', 'todo'), stg('draft', 'Drafting', 'active'), stg('review', 'Review', 'active'), stg('published', 'Published', 'done')]) },
      { id: 'bug', name: 'Bug triage', type: 'bug', icon: 'flag', desc: 'Defects — triage, investigate, fix, verify.', stages: lin([stg('triage', 'Triage', 'todo'), stg('investigating', 'Investigating', 'active'), stg('fixing', 'Fixing', 'active'), stg('verifying', 'Verifying', 'active'), stg('closed', 'Closed', 'done')]) },
      { id: 'cust', name: 'Custom workflow', type: 'custom', icon: 'node', desc: 'Branching flow — Intake fans out to Review or Fast-track, both land at Done.', stages: (function () { var s = [stg('intake', 'Intake', 'todo'), stg('review', 'Review', 'active'), stg('fast', 'Fast-track', 'active'), stg('done', 'Done', 'done')]; s[0].next = ['review', 'fast']; s[1].next = ['done']; s[2].next = ['done']; return s; })() }
    ];
  }
  function templateLibrary() {
    return [
      { id: 'launch', name: 'Marketing launch', type: 'nontech', icon: 'rocket', desc: 'GTM / launch checklist.', stages: lin([stg('planned', 'Planned', 'todo'), stg('progress', 'In Progress', 'active'), stg('review', 'Review', 'active'), stg('scheduled', 'Scheduled', 'active'), stg('live', 'Live', 'done')]) },
      { id: 'research', name: 'Research', type: 'custom', icon: 'eye', desc: 'Discovery, interviews and synthesis.', stages: lin([stg('queued', 'Queued', 'todo'), stg('running', 'Running', 'active'), stg('synthesis', 'Synthesis', 'active'), stg('shared', 'Shared', 'done')]) },
      { id: 'data', name: 'Data / Analytics', type: 'tech', icon: 'chart', desc: 'Instrumentation, models and dashboards.', stages: lin([stg('backlog', 'Backlog', 'todo'), stg('building', 'Building', 'active'), stg('validating', 'Validating', 'active'), stg('shipped', 'Shipped', 'done')]) },
      { id: 'ops', name: 'Ops / Approvals', type: 'nontech', icon: 'check', desc: 'Cross-functional approvals & rollout.', stages: lin([stg('requested', 'Requested', 'todo'), stg('inreview', 'In Review', 'active'), stg('approved', 'Approved', 'active'), stg('done', 'Done', 'done')]) }
    ];
  }
  function officialWorkflows() {
    return [
      { id: 'off-ivda', name: 'Atmos IVDA', type: 'custom', icon: 'target', desc: 'The canonical Identify → Validate → Decide → Act flow Atmos is built around.', stages: lin([stg('identify', 'Identify', 'todo'), stg('validate', 'Validate', 'active'), stg('decide', 'Decide', 'active'), stg('act', 'Act', 'active'), stg('shipped', 'Shipped', 'done')]) },
      { id: 'off-eng', name: 'Engineering · review-gated', type: 'tech', icon: 'layers', desc: 'Company-standard engineering flow with mandatory review and QA gates.', stages: lin([stg('backlog', 'Backlog', 'todo'), stg('progress', 'In Progress', 'active'), stg('review', 'In Review', 'active'), stg('qa', 'QA', 'active'), stg('done', 'Done', 'done')]) },
      { id: 'off-incident', name: 'Incident response', type: 'bug', icon: 'flag', desc: 'Official on-call playbook — detect, mitigate, resolve, post-mortem.', stages: lin([stg('detected', 'Detected', 'todo'), stg('mitigating', 'Mitigating', 'active'), stg('resolved', 'Resolved', 'active'), stg('postmortem', 'Post-mortem', 'done')]) },
      { id: 'off-gtm', name: 'Go-to-market', type: 'nontech', icon: 'rocket', desc: 'Official launch flow with marketing & comms sign-off before going live.', stages: lin([stg('planned', 'Planned', 'todo'), stg('build', 'Build', 'active'), stg('signoff', 'Sign-off', 'active'), stg('scheduled', 'Scheduled', 'active'), stg('live', 'Live', 'done')]) }
    ];
  }
  function newSid() { return 'st' + (SID++); }
  function newWfId() { var id; do { id = 'wf' + (WID++); } while (wfs().some(function (x) { return x.id === id; })); return id; }
  function usedCount(product, wfid) { var n = 0; var arr = WF[product] ? tasksUsingWf(wfid) : 0; return arr; }
  function tasksUsingWf(wfid) { var n = 0; Object.keys(CACHE).forEach(function (k) { (CACHE[k].tasks || []).forEach(function (t) { if (t.wf === wfid && !t.canceled) n++; }); }); return n; }

  /* ---------------------------------------------------------------- atoms */
  function typeChip(type) { var ty = TYPE[type] || TYPE.custom; return '<span class="ax-tchip" style="--tc:' + ty.color + '">' + ty.short + '</span>'; }
  function prioTag(p) { var pr = PRIO[p] || PRIO.P3; return '<span class="ax-prio" title="Priority · ' + pr.label + '"><span class="ax-prio__dot" style="background:' + pr.color + '"></span>' + p + '</span>'; }
  function stagePill(s) { return '<span class="ax-spill"><span class="ax-dot" style="background:' + CAT[s.cat] + '"></span>' + esc(s.name) + '</span>'; }
  function av(id, size) {
    var p = person(id), nm = p ? p.name : (id || 'Unassigned'), pres = (p && p.pres) || 'offline';
    if (!id) return '<span class="ax-av ax-av--none" title="Unassigned">' + icon('users', 12) + '</span>';
    return '<span class="ax-av" title="' + esc(nm) + (p && p.pres ? ' · ' + p.pres : '') + '">' + U.avatar(nm, { cls: 'avatar--' + (size || 'sm') }) + '<i class="ax-pres" style="background:' + (PRES[pres] || PRES.offline) + '"></i></span>';
  }
  function clip(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function fmtDay(iso) { try { var d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString(undefined, { weekday: 'short' }) + ' ' + d.getDate(); } catch (e) { return iso; } }
  function dayName(iso) { try { return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short' }); } catch (e) { return iso; } }

  /* assignment fit score (role↔type + availability + presence) */
  function matchScore(type, pid) {
    var mem = person(pid) || {}, fit = ROLE_FIT[type] || ROLE_FIT.custom;
    var base = fit[mem.role] != null ? fit[mem.role] : 60;
    var open = tasksAll().filter(function (t) { return !t.canceled && !t.sub && t.assignee === pid && isOpen(t); }).length;
    var avail = Math.max(-12, 6 - open * 3);
    var c = cap(pid), room = c.capacity ? Math.max(-8, Math.round((1 - c.totalHours / c.capacity) * 8)) : 0;
    var pres = ({ online: 3, away: 0, dnd: -3, offline: -5 })[mem.pres] || 0;
    return Math.max(1, Math.min(99, Math.round(base + avail + room + pres)));
  }
  function scoreBand(s) { return s >= 78 ? 'hi' : s >= 60 ? 'mid' : 'lo'; }
  function memberOpts(cb, type) {
    var list = people().map(function (p) {
      var sc = matchScore(type || 'custom', p.id);
      return { label: p.name, sub: (p.role || '') + ' · ' + Math.round(cap(p.id).totalHours) + 'h/' + cap(p.id).capacity + 'h', avatar: p.name, score: sc, scoreBand: scoreBand(sc), onClick: function () { cb(p.id); } };
    });
    list.sort(function (a, b) { return b.score - a.score || a.label.localeCompare(b.label); });
    return list;
  }

  /* ============================== ENTRY ============================== */
  w.ActSection = {
    pane: function (it) { CUR.ini = it.id; CUR.product = it.product || '_'; return renderRoot(it); },
    wire: function (box, it) {
      CUR.ini = it.id; CUR.product = it.product || '_';
      connectSSE();
      if (!CACHE[it.id]) {
        if (!LOADING[it.id]) { LOADING[it.id] = true; load(it.id, it.product, function () { LOADING[it.id] = false; repaint(); }); }
        bindShell(box, it); return;
      }
      bindRoot(box, it);
    },
    taskCount: function (iniId) { var s = CACHE[iniId]; if (!s) return { open: 0, total: 0 }; var open = s.tasks.filter(function (t) { return !t.canceled && !t.sub; }); return { open: open.length, total: open.length }; }
  };
  function currentIt() { return S.getInitiative(CUR.ini); }
  function repaint() {
    var box = U.$('[data-pane]');
    if (!box || !box.querySelector('[data-ax-root]')) return;   // Act not currently visible
    var it = currentIt(); if (!it) return;
    box.innerHTML = renderRoot(it);
    if (CACHE[it.id]) bindRoot(box, it); else bindShell(box, it);
  }
  /* loading / backend-unreachable shell (before the board data has arrived) */
  function bindShell(box, it) {
    var r = U.$('[data-axretry]', box);
    if (r) r.addEventListener('click', function () { LOAD_ERR[it.id] = false; LOADING[it.id] = true; box.innerHTML = renderRoot(it); bindShell(box, it); load(it.id, it.product, function () { LOADING[it.id] = false; repaint(); }); });
  }
  function shellInner() {
    if (LOAD_ERR[CUR.ini]) return '<div class="ax-loading ax-loading--err"><div class="ax-empty__i">' + icon('flag', 20) + '</div><h3>Can’t reach the Act backend</h3><p class="muted">Run <code>python3 app2_backend.py</code> from the repo root (it serves the app + Act API on :8802), then retry.</p><button class="btn btn--sm btn--accent" data-axretry>' + icon('refresh', 13) + 'Retry</button></div>';
    return '<div class="ax-loading"><span class="ax-spin"></span><span>Loading the board…</span></div>';
  }

  /* ============================== RENDER ============================== */
  function renderRoot(it) {
    if (!CACHE[it.id]) return '<div class="ax" data-ax-root>' + shellInner() + '</div>';
    if (ACT.open && findT(ACT.open)) return '<div class="ax" data-ax-root>' + ticketHtml(it, ACT.open) + '</div>';
    if (ACT.open) ACT.open = null;
    if (!ACT.board || !wfById(ACT.board)) ACT.board = (wfs()[0] || {}).id;
    var body = ACT.view === 'people' ? peopleHtml() : ACT.view === 'schedule' ? scheduleHtml() : ACT.view === 'table' ? tableHtml() : ACT.view === 'list' ? listHtml() : boardHtml(it);
    return '<div class="ax" data-ax-root>' + headHtml(it) + '<div class="ax-body" data-axbody>' + body + '</div></div>';
  }

  function anyFilter() { return !!(ACT.f.wf || ACT.f.who || ACT.f.pri || ACT.f.metric || ACT.q); }
  var VIEWS = [['board', 'grid', 'Board'], ['people', 'team', 'People'], ['schedule', 'calendar', 'Schedule'], ['table', 'db', 'Table']];
  var KPI_COLOR = { total: 'var(--accent)', active: 'var(--info)', blocked: 'var(--warn)', bugs: 'var(--danger)', done: 'var(--success)', load: 'var(--accent)' };

  function headHtml(it) {
    var c = counts(), wl = weekLoad(), allDone = c.total > 0 && c.done === c.total;
    var online = people().filter(function (p) { return p.pres === 'online'; }).length;
    var top = '<div class="ax-top">' +
      '<div class="ax-seg">' + VIEWS.map(function (v) { return '<button class="ax-seg__b ' + (ACT.view === v[0] ? 'is-on' : '') + '" data-view="' + v[0] + '">' + icon(v[1], 13) + v[2] + '</button>'; }).join('') + '</div>' +
      '<div class="ax-filters">' +
        (ACT.view === 'board' ? '<button class="ax-fbtn is-sel" data-filter="wf">' + typeChip((wfById(ACT.board) || {}).type) + esc((wfById(ACT.board) || {}).name || 'Workflow') + icon('chevDown', 10) + '</button>' : filterBtn('wf', 'Workflow')) +
        filterBtn('who', 'Assignee') + filterBtn('pri', 'Priority') +
        (METRICS[ACT.f.metric] ? '<button class="ax-fbtn is-on" data-filter="metric">' + icon('filter', 11) + esc(METRICS[ACT.f.metric].label) + icon('chevDown', 10) + '</button>' : '') +
        (anyFilter() ? '<button class="ax-fbtn ax-fbtn--clear" data-fclear>' + icon('x', 11) + 'Clear</button>' : '') +
      '</div>' +
      '<div class="ax-search">' + icon('search', 13) + '<input data-search placeholder="Search tasks…" value="' + esc(ACT.q) + '"></div>' +
      '<div class="ax-live" title="Live — changes stream in from every teammate"><span class="ax-live__dot"></span>Live · ' + online + ' online</div>' +
      '<div class="ax-actions">' +
        '<button class="btn btn--sm" data-addperson>' + icon('team', 13) + 'Add person</button>' +
        '<button class="btn btn--sm" data-newbug>' + icon('flag', 13) + 'New bug</button>' +
        '<button class="btn btn--sm btn--accent" data-newtask>' + icon('plus', 13) + 'New task</button>' +
        '<button class="btn btn--sm btn--primary btn--pill" ' + (allDone ? '' : 'disabled') + ' data-ship>' + icon('rocket', 14) + 'Ship it</button>' +
      '</div>' +
    '</div>';
    var kpis = '<div class="ax-kpis">' +
      kpi('total', 'Tasks', c.total) + kpi('active', 'In progress', c.active) + kpi('blocked', 'Blocked', c.blocked) +
      kpi('bugs', 'Open bugs', c.bugs) + kpi('done', 'Done', c.done + ' / ' + c.total) +
      '<div class="ax-kpi ax-kpi--load" title="Scheduled hours vs team capacity this week"><div class="ax-kpi__l">This week</div>' +
        '<div class="ax-loadwrap"><div class="ax-prog ' + (wl.pct > 100 ? 'is-over' : '') + '"><span style="width:' + Math.min(100, wl.pct) + '%"></span></div><span class="ax-kpi__pct">' + Math.round(wl.alloc) + '/' + wl.cap + 'h</span></div></div>' +
    '</div>';
    return '<div class="ax-head">' + top + kpis + '</div>';
  }
  function kpi(key, l, v) {
    var on = key !== 'total' && ACT.f.metric === key;
    return '<button type="button" class="ax-kpi ax-kpi--btn' + (on ? ' is-on' : '') + '" data-kpi="' + key + '" style="--kc:' + (KPI_COLOR[key] || 'var(--text-strong)') + '"><div class="ax-kpi__l">' + l + '</div><div class="ax-kpi__v">' + v + '</div></button>';
  }
  function filterBtn(key, label) {
    var v = ACT.f[key], on = !!v, txt = label;
    if (on) txt = key === 'who' ? memName(v).split(' ')[0] : key === 'wf' ? ((wfById(v) || {}).name || v) : ((PRIO[v] || {}).label || v);
    return '<button class="ax-fbtn ' + (on ? 'is-on' : '') + '" data-filter="' + key + '">' + esc(txt) + icon('chevDown', 10) + '</button>';
  }

  /* ---------------- BOARD ---------------- */
  function boardHtml(it) {
    var sel = wfById(ACT.board) || wfs()[0];
    if (!sel) return empty();
    var stages = orderedStages(sel), vis = visibleTasks(true).filter(function (t) { return t.wf === sel.id; });
    var cols = stages.map(function (s) {
      var items = vis.filter(function (t) { return t.stage === s.id; });
      return '<div class="ax-col"><div class="ax-col__h"><span class="ax-col__t"><span class="ax-dot" style="background:' + CAT[s.cat] + '"></span>' + esc(s.name) + '</span><span class="ax-col__n">' + items.length + '</span></div>' +
        '<div class="ax-col__body" data-drop="' + s.id + '">' + items.map(card).join('') + '<button class="ax-add" data-addcard="' + s.id + '">' + icon('plus', 12) + 'Add</button></div></div>';
    }).join('');
    return '<div class="ax-cap"><span class="ax-cap__l">WORKFLOW</span>' + typeChip(sel.type) + '<span class="ax-cap__n">' + esc(sel.name) + '</span><span class="faint" style="font-size:10px">states flow left → right</span><span class="grow"></span><button class="ax-cap__edit" data-gowf>' + icon('settings', 12) + 'Customize' + icon('arrowR', 11) + '</button></div>' +
      '<div class="ax-board"><div class="ax-cols">' + cols + '</div></div>';
  }
  function card(t) {
    var bl = blockedNow(t), nch = tasksAll().filter(function (x) { return x.parent === t.id && !x.canceled; }).length, hrs = taskHours(t.id);
    return '<div class="ax-card" draggable="true" data-card="' + t.id + '">' +
      '<div class="ax-card__top"><span class="ax-card__id">' + t.id + '</span>' + typeChip(typeOf(t)) + (t.bug ? '<span class="ax-flag" title="Bug">' + icon('flag', 10) + '</span>' : '') + (bl ? '<span class="ax-blk" title="Blocked">' + icon('link', 10) + '</span>' : '') + '</div>' +
      '<div class="ax-card__t">' + esc(t.title) + '</div>' +
      ((t.labels || []).length ? '<div class="ax-card__labels">' + t.labels.map(function (l) { return '<span class="ax-lbl">' + esc(l) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="ax-card__foot">' + prioTag(t.pri) + '<span class="ax-est">' + t.est + 'h</span>' + (hrs ? '<span class="ax-sched" title="' + hrs + 'h scheduled">' + icon('clock', 10) + hrs + 'h</span>' : '') + (nch ? '<span class="ax-sub">' + icon('node', 10) + nch + '</span>' : '') + '<span class="grow"></span>' + av(t.assignee, 'xs') + '</div>' +
    '</div>';
  }

  /* ---------------- PEOPLE (capacity + reassign by drag) ---------------- */
  function peopleHtml() {
    var vis = visibleTasks(false), unassigned = vis.filter(function (t) { return !t.assignee && isOpen(t); });
    var lanes = people().map(function (p) {
      var mine = vis.filter(function (t) { return t.assignee === p.id; });
      var open = mine.filter(isOpen), blocked = open.filter(blockedNow).length;
      var c = cap(p.id), pct = c.capacity ? Math.round(c.totalHours / c.capacity * 100) : 0;
      var band = pct > 100 ? 'over' : pct >= 80 ? 'high' : 'ok';
      return '<div class="ax-lane" data-lane="' + p.id + '">' +
        '<div class="ax-lane__head">' +
          '<div class="ax-lane__who">' + av(p.id, 'md') + '<div class="ax-lane__meta"><span class="ax-lane__name">' + esc(p.name) + '</span><span class="ax-lane__role">' + esc(p.role || '') + (p.title ? ' · ' + esc(p.title) : '') + '</span></div></div>' +
          '<div class="ax-lane__cap ax-lane__cap--' + band + '"><div class="ax-lane__capbar"><span style="width:' + Math.min(100, pct) + '%"></span></div><span class="ax-lane__capn">' + Math.round(c.totalHours) + '<span class="faint">/' + c.capacity + 'h</span></span></div>' +
          '<div class="ax-lane__stats"><span title="Open tasks">' + open.length + ' open</span>' + (blocked ? '<span class="ax-lane__blk" title="Blocked">' + blocked + ' blocked</span>' : '') + '</div>' +
          '<button class="btn btn--icon btn--ghost btn--sm" data-laneadd="' + p.id + '" title="Assign / schedule for ' + esc(p.name.split(' ')[0]) + '">' + icon('plus', 14) + '</button>' +
        '</div>' +
        '<div class="ax-lane__body" data-lanedrop="' + p.id + '">' +
          (open.length ? open.map(function (t) { return chip(t); }).join('') : '<span class="ax-lane__empty">No open tasks — drag one here to assign</span>') +
        '</div></div>';
    }).join('');
    var un = '<div class="ax-lane ax-lane--un" data-lane=""><div class="ax-lane__head"><div class="ax-lane__who">' + av(null, 'md') + '<div class="ax-lane__meta"><span class="ax-lane__name">Unassigned</span><span class="ax-lane__role">Needs an owner</span></div></div><div class="grow"></div><div class="ax-lane__stats"><span>' + unassigned.length + ' waiting</span></div></div>' +
      '<div class="ax-lane__body" data-lanedrop=""><div class="ax-lane__unrow">' + (unassigned.length ? unassigned.map(function (t) { return chip(t); }).join('') : '<span class="ax-lane__empty">Everything is assigned 🎉</span>') + '</div></div></div>';
    return '<div class="ax-people">' + un + lanes + '</div>';
  }
  function chip(t) {
    var bl = blockedNow(t), hrs = taskHours(t.id);
    return '<div class="ax-chip" draggable="true" data-chip="' + t.id + '" title="' + esc(t.title) + '">' +
      '<span class="ax-chip__dot" style="background:' + CAT[stageOf(t).cat] + '"></span>' +
      '<span class="ax-chip__id">' + t.id + '</span>' + typeChip(typeOf(t)) +
      '<span class="ax-chip__t">' + esc(clip(t.title, 34)) + '</span>' +
      (t.bug ? '<span class="ax-flag">' + icon('flag', 10) + '</span>' : '') + (bl ? '<span class="ax-blk">' + icon('link', 10) + '</span>' : '') +
      '<span class="grow"></span>' + prioTag(t.pri) + '<span class="ax-chip__est">' + (hrs ? hrs + '/' : '') + t.est + 'h</span>' +
    '</div>';
  }

  /* ---------------- SCHEDULE (assign TIME to person × day) ---------------- */
  function scheduleHtml() {
    var days = (week().days || []).slice(0, 5);
    if (!days.length) return empty();
    var ppl = people().filter(function (p) { return !ACT.f.who || p.id === ACT.f.who; });
    var head = '<div class="ax-sch__row ax-sch__row--head"><div class="ax-sch__name">Team</div>' + days.map(function (d) { return '<div class="ax-sch__day' + (d === st().today ? ' is-today' : '') + '">' + dayName(d) + '<span class="faint">' + fmtDay(d).split(' ')[1] + '</span></div>'; }).join('') + '<div class="ax-sch__wk">Week</div></div>';
    var rows = ppl.map(function (p) {
      var c = cap(p.id), perDay = Math.max(1, Math.round(c.capacity / 5));
      var cells = days.map(function (d) {
        var al = allocs().filter(function (a) { return a.personId === p.id && a.date === d; });
        var tot = al.reduce(function (n, a) { return n + (+a.hours || 0); }, 0);
        var over = tot > perDay;
        return '<div class="ax-sch__cell' + (over ? ' is-over' : '') + '" data-cell="' + p.id + '|' + d + '">' +
          al.map(function (a) { var t = findT(a.taskId); return '<div class="ax-tblk" data-alloc="' + a.id + '" style="--tc:' + (TYPE[t ? typeOf(t) : 'custom'] || TYPE.custom).color + '"><span class="ax-tblk__h">' + a.hours + 'h</span><span class="ax-tblk__t">' + esc(t ? clip(t.title, 16) : a.taskId) + '</span></div>'; }).join('') +
          '<button class="ax-sch__addcell" data-schadd="' + p.id + '|' + d + '" title="Schedule time">' + icon('plus', 11) + '</button>' +
          (tot ? '<span class="ax-sch__celltot">' + tot + '/' + perDay + 'h</span>' : '') +
        '</div>';
      }).join('');
      var pct = c.capacity ? Math.round(c.totalHours / c.capacity * 100) : 0, band = pct > 100 ? 'over' : pct >= 80 ? 'high' : 'ok';
      return '<div class="ax-sch__row"><div class="ax-sch__name">' + av(p.id, 'sm') + '<div class="col"><span class="ax-sch__pn">' + esc(p.name.split(' ')[0]) + '</span><span class="faint mono" style="font-size:9px">' + esc(p.role || '') + '</span></div></div>' + cells + '<div class="ax-sch__wk ax-sch__wk--' + band + '">' + Math.round(c.totalHours) + '<span class="faint">/' + c.capacity + '</span></div></div>';
    }).join('');
    return '<div class="ax-sch"><div class="ax-sch__hint">' + icon('clock', 12) + 'Click <b>+</b> in a cell to schedule a task\'s hours for that person and day. Over-allocated days turn red — and every block mirrors onto their <b>Calendar</b>.</div>' + head + rows + '</div>';
  }

  /* ---------------- TABLE / LIST ---------------- */
  function tableHtml() {
    var ts = visibleTasks(false);
    if (!ts.length) return empty();
    return '<div class="ax-tbl"><table><thead><tr><th>ID</th><th>Task</th><th>Type</th><th>Assignee</th><th>Priority</th><th>Stage</th><th class="ar">Est</th><th class="ar">Sched</th><th class="ar">Due</th></tr></thead><tbody>' +
      ts.map(function (t) { var hrs = taskHours(t.id); return '<tr data-open="' + t.id + '"><td class="mono ax-tbl__id">' + t.id + '</td><td class="ax-tbl__t">' + (t.bug ? '<span class="ax-flag">' + icon('flag', 10) + '</span> ' : '') + '<span class="' + (isDone(t) ? 'ax-done' : '') + '">' + esc(t.title) + '</span></td><td>' + typeChip(typeOf(t)) + '</td><td><span class="row gap1">' + av(t.assignee, 'xs') + '<span style="font-size:11.5px">' + esc(memName(t.assignee).split(' ')[0]) + '</span></span></td><td>' + prioTag(t.pri) + '</td><td>' + stagePill(stageOf(t)) + '</td><td class="ar mono">' + t.est + 'h</td><td class="ar mono">' + (hrs ? hrs + 'h' : '—') + '</td><td class="ar mono">' + (t.due || '—') + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
  }
  function listHtml() {
    var ts = visibleTasks(false);
    if (!ts.length) return empty();
    var groups;
    if (ACT.group === 'none') groups = [['All tasks', ts, {}]];
    else if (ACT.group === 'who') { var byw = {}; ts.forEach(function (t) { (byw[t.assignee || ''] = byw[t.assignee || ''] || []).push(t); }); groups = people().filter(function (p) { return byw[p.id]; }).map(function (p) { return [p.name, byw[p.id], { who: p.id }]; }); if (byw['']) groups.push(['Unassigned', byw[''], {}]); }
    else if (ACT.group === 'pri') groups = ['P1', 'P2', 'P3', 'P4'].map(function (p) { return [PRIO[p].label, ts.filter(function (t) { return t.pri === p; }), { pri: p }]; }).filter(function (g) { return g[1].length; });
    else groups = wfs().map(function (w0) { return [w0.name, ts.filter(function (t) { return t.wf === w0.id; }), { wf: w0 }]; }).filter(function (g) { return g[1].length; });
    var head = '<div class="ax-lst__head"><span class="ax-c-title">Task</span><span class="ax-c-as">Assignee</span><span class="ax-c-pri">Priority</span><span class="ax-c-st">Stage</span><span class="ax-c-est">Est</span><span class="ax-c-due">Due</span></div>';
    var body = groups.map(function (g) {
      var meta = g[2] || {}, dot = meta.wf ? (TYPE[meta.wf.type] || TYPE.custom).color : '', doneN = g[1].filter(isDone).length;
      return '<div class="ax-lst__group"><div class="ax-lst__gh">' + (dot ? '<span class="ax-dot" style="background:' + dot + '"></span>' : '') + '<span class="ax-lst__gt">' + esc(g[0]) + '</span>' + (meta.wf ? typeChip(meta.wf.type) : '') + '<span class="ax-lst__gn">' + g[1].length + '</span><span class="faint mono" style="font-size:10px">' + doneN + '/' + g[1].length + ' done</span></div>' + g[1].map(listRow).join('') + '</div>';
    }).join('');
    return '<div class="ax-lst">' + head + body + '</div>';
  }
  function listRow(t) {
    var bl = blockedNow(t);
    return '<div class="ax-lst__row" data-open="' + t.id + '">' +
      '<span class="ax-c-title"><span class="ax-lst__id">' + t.id + '</span>' + typeChip(typeOf(t)) + '<span class="ax-lst__t' + (isDone(t) ? ' ax-done' : '') + '">' + (t.bug ? '<span class="ax-flag">' + icon('flag', 10) + '</span> ' : '') + esc(t.title) + '</span>' + (bl ? '<span class="ax-blk">' + icon('link', 11) + '</span>' : '') + '</span>' +
      '<span class="ax-c-as">' + av(t.assignee, 'xs') + '<span>' + esc(memName(t.assignee).split(' ')[0]) + '</span></span>' +
      '<span class="ax-c-pri">' + prioTag(t.pri) + '</span><span class="ax-c-st">' + stagePill(stageOf(t)) + '</span><span class="ax-c-est mono">' + t.est + 'h</span><span class="ax-c-due mono">' + (t.due || '—') + '</span>' +
    '</div>';
  }
  function empty() { return '<div class="ax-empty"><div class="ax-empty__i">' + icon('search', 22) + '</div><h3>Nothing here yet</h3><p class="muted">No tasks match — adjust filters, clear search, or add a task.</p></div>'; }

  /* ---------------- TICKET PAGE ---------------- */
  function defaultDesc(it, t) {
    if (t.bug) { var p = t.parent ? findT(t.parent) : null; return 'Auto-filed regression' + (p ? ' under ' + p.title : '') + '. Reproduce, fix and verify.'; }
    return 'Part of the “' + it.name + '” initiative. ' + ((TYPE[typeOf(t)] || {}).label || '') + ' work, tracked on the ' + wfOf(t).name + ' workflow.';
  }
  function aiOverview(o) { return (o.bug ? 'Regression report. ' : '') + 'This ' + (o.typeLabel || 'task').toLowerCase() + ' — “' + (o.title || 'untitled') + '” — supports the “' + o.initiative + '” initiative' + (o.product ? ' in ' + o.product : '') + '. ' + (o.bug ? 'Reproduce the failure, isolate the regressing change, fix and verify.' : 'Deliver the change end-to-end on the ' + o.wfName + ' workflow. Define “done” by the acceptance criteria, keep the estimate honest.'); }
  function richSec(eyebrow, key, val, ph, actBtn) {
    return '<div class="ax-sec"><div class="row between" style="align-items:center"><div class="eyebrow">' + eyebrow + '</div>' + (actBtn || '') + '</div><textarea class="ax-desc" data-rich="' + key + '" placeholder="' + ph + '">' + esc(val || '') + '</textarea></div>';
  }
  function ticketHtml(it, tid) {
    var t = findT(tid); if (!t) { ACT.open = null; return headHtml(it) + '<div class="ax-body">' + boardHtml(it) + '</div>'; }
    var wfo = wfOf(t), s = stageOf(t), nexts = nextStages(wfo, t.stage), techy = isTechy(t);
    var parent = t.parent ? findT(t.parent) : null;
    var blockers = (t.blockedBy || []).map(findT).filter(Boolean), openB = blockers.filter(isOpen);
    var pr = PRIO[t.pri] || PRIO.P3, myAl = allocsFor(t.id), sched = taskHours(t.id);
    function prop(ic, label, val) { return '<div class="ax-prop"><span class="ax-prop__k">' + icon(ic, 13) + label + '</span><span class="ax-prop__v">' + val + '</span></div>'; }
    var ovBtn = '<button class="btn btn--sm btn--ghost" data-genai>' + icon('spark', 12) + (t.overview ? 'Regenerate' : 'Generate with AI') + '</button>';
    var subs = tasksAll().filter(function (x) { return x.parent === t.id && !x.canceled; });
    return '<div class="ax-tkt fade-in">' +
      '<div class="ax-tkt__bar"><button class="btn btn--sm btn--ghost" data-back style="padding-left:6px">' + icon('chevLeft', 14) + (ACT.view === 'people' ? 'People' : ACT.view === 'schedule' ? 'Schedule' : ACT.view === 'table' ? 'Table' : 'Board') + '</button>' +
        '<span class="mono faint" style="font-size:var(--t-xs)">' + (t.bug ? 'BUG' : t.sub ? 'SUB-TASK' : 'TASK') + ' · ' + t.id + '</span>' + typeChip(wfo.type) + '<span class="ax-role-pill">' + esc(wfo.name) + '</span>' +
        (t.bug && t.severity ? '<span class="ax-chip2" style="color:var(--danger);border-color:var(--danger)">' + t.severity + ' · ' + SEVLBL[t.severity] + '</span>' : '') +
        (parent ? '<span class="faint" style="font-size:var(--t-xs)">under <span class="ax-chip2">' + parent.id + '</span></span>' : '') +
        '<span class="grow"></span>' + (isOpen(t) ? '' : '<span class="ax-chip2" style="color:var(--success);border-color:var(--success)">DONE</span>') + '</div>' +
      '<input class="ax-tkt__title" data-title value="' + esc(t.title) + '">' +
      '<div class="ax-tkt__grid"><div class="ax-tkt__main">' +
        (openB.length ? '<div class="ax-banner">' + icon('link', 14) + '<div>Blocked by ' + openB.map(function (b) { return '<b class="strong">' + b.id + '</b> · ' + esc(b.title); }).join(', ') + '</div></div>' : '') +
        '<div class="ax-tkt__card">' +
          richSec('OVERVIEW · AI', 'overview', t.overview, 'Generate an AI overview, or write your own…', ovBtn) +
          richSec('DESCRIPTION', 'desc', t.desc || defaultDesc(it, t), 'Add a description…', '') +
          richSec('ACCEPTANCE CRITERIA', 'acceptance', t.acceptance, 'When is this done? List the criteria…', '') +
          (techy ? richSec('TECHNICAL DETAILS', 'tech', t.tech, 'Approach, design notes, risks…', '') : '') +
        '</div>' +
        '<div class="ax-tkt__card">' + subsHtml(t, subs) + '</div>' +
        '<div class="ax-tkt__act"><div class="eyebrow">ACTIVITY</div>' + activityHtml(t) + '</div>' +
      '</div>' +
      '<aside class="ax-tkt__side"><div class="ax-props"><div class="ax-props__h">Details</div>' +
        prop('check', 'Stage', '<button class="ax-edit" data-stagemenu><span class="ax-dot" style="background:' + CAT[s.cat] + '"></span>' + esc(s.name) + icon('chevDown', 11) + '</button>') +
        prop('users', 'Assignee', '<button class="ax-edit' + (ACT.assignOpen && ACT.assignFor === t.id ? ' is-active' : '') + '" data-assign>' + av(t.assignee, 'xs') + '<span>' + esc(memName(t.assignee)) + '</span>' + icon('chevDown', 11) + '</button>') +
        prop('edit', 'Reporter', t.reporter === 'Atmos' ? '<span class="faint" style="font-size:var(--t-sm)">Atmos · auto</span>' : '<span class="row gap2">' + av(t.reporter, 'xs') + '<span style="font-size:var(--t-sm)">' + esc(memName(t.reporter)) + '</span></span>') +
        prop('layers', 'Workflow', '<button class="ax-edit" data-wfmenu>' + typeChip(wfo.type) + '<span style="font-size:var(--t-sm)">' + esc(wfo.name) + '</span>' + icon('chevDown', 11) + '</button>') +
        prop('flag', 'Priority', '<button class="ax-edit" data-primenu><span class="ax-prio__dot" style="background:' + pr.color + '"></span>' + t.pri + ' · ' + pr.label + icon('chevDown', 11) + '</button>') +
        prop('clock', 'Estimate', '<span class="row gap1"><input class="ax-inp" data-est value="' + t.est + '" style="width:54px">h</span>') +
        prop('calendar', 'Due', '<button class="ax-edit" data-due>' + (t.due ? esc(t.due) : '<span class="faint" style="font-size:var(--t-sm)">Set date</span>') + icon('chevDown', 11) + '</button>') +
        prop('link', 'Blocked by', '<button class="ax-edit" data-blockmenu>' + (blockers.length ? blockers.map(function (b) { return '<span class="ax-chip2">' + b.id + '</span>'; }).join(' ') : '<span class="faint" style="font-size:var(--t-sm)">None</span>') + icon('chevDown', 11) + '</button>') +
        prop('star', 'Labels', '<button class="ax-edit" data-labels>' + ((t.labels || []).length ? t.labels.map(function (l) { return '<span class="ax-lbl">' + esc(l) + '</span>'; }).join('') : '<span class="faint" style="font-size:var(--t-sm)">Add</span>') + '</button>') +
      '</div>' +
      (ACT.assignOpen && ACT.assignFor === t.id ? assignInline(it, t) : '') +
      (techy ? devMeta(it, t) : '') +
      schedPanel(t, myAl, sched) +
      '<div class="ax-tkt__acts">' +
        (nexts.length ? '<button class="btn btn--sm btn--primary" data-advance style="justify-content:center">' + icon('arrowR', 13) + (nexts.length > 1 ? 'Advance…' : 'Move to ' + esc(nexts[0].name)) + '</button>' : '<button class="btn btn--sm" disabled style="justify-content:center">' + icon('check', 13) + 'Final state</button>') +
        (isOpen(t) ? '<button class="btn btn--sm btn--ghost" data-cancel style="justify-content:center">Cancel task</button>' : '<button class="btn btn--sm btn--ghost" data-reopen style="justify-content:center">Reopen</button>') +
      '</div></aside></div></div>';
  }
  function schedPanel(t, al, sched) {
    return '<div class="ax-props" style="margin-top:12px"><div class="ax-props__h row between">Scheduled time <button class="ax-mini" data-schedthis>' + icon('plus', 11) + 'Add</button></div>' +
      '<div class="ax-schlist">' + (al.length ? al.slice().sort(function (a, b) { return (a.date || '').localeCompare(b.date || ''); }).map(function (a) { return '<div class="ax-schrow"><span class="ax-dot" style="background:var(--accent)"></span><span class="ax-schrow__d">' + fmtDay(a.date) + '</span><span class="ax-schrow__p">' + esc(memName(a.personId).split(' ')[0]) + '</span><span class="grow"></span><span class="mono">' + a.hours + 'h</span><button class="ax-schrow__x" data-schdel="' + a.id + '">' + icon('x', 11) + '</button></div>'; }).join('') : '<p class="faint" style="font-size:var(--t-xs);padding:4px 0">No time booked. Add hours to put this on someone\'s week + calendar.</p>') + '</div>' +
      '<div class="ax-schfoot"><span class="faint">Booked</span><b>' + sched + 'h</b><span class="faint">of ' + t.est + 'h est</span></div></div>';
  }
  function subsHtml(t, subs) {
    var canSub = t.assignee === ME;
    return '<div class="ax-sec"><div class="row between" style="align-items:center"><div class="eyebrow">SUB-TASKS &amp; BUGS' + (subs.length ? ' · ' + subs.length : '') + '</div><span class="row gap1">' +
      (canSub ? '<button class="btn btn--sm btn--ghost" data-addsub>' + icon('plus', 12) + 'Add sub-task</button>' : '') +
      '<button class="btn btn--sm btn--ghost" data-filebug>' + icon('flag', 12) + 'File a bug</button></span></div>' +
      (subs.length ? subs.map(function (c) { return '<div class="ax-sub" data-open="' + c.id + '">' + (c.bug ? '<span class="ax-flag">' + icon('flag', 11) + '</span>' : '<span class="ax-sub__ic">' + icon('node', 11) + '</span>') + '<span class="grow">' + esc(c.title) + '</span>' + av(c.assignee, 'xs') + '<span class="mono faint" style="font-size:9px">' + esc(stageOf(c).name) + '</span>' + icon('chevRight', 13) + '</div>'; }).join('') : '<p class="faint" style="font-size:var(--t-xs);margin-top:7px">No sub-tasks yet.</p>') + '</div>';
  }
  function activityHtml(t) {
    var cmts = (t.comments || []).map(function (c) { return '<div class="ax-cmt"><span class="ax-cmt__a">' + av(c.by, 'sm') + '</span><div class="ax-cmt__b"><b class="strong">' + esc(memName(c.by).split(' ')[0]) + '</b> ' + esc(c.text) + '<div class="mono faint" style="font-size:9px;margin-top:2px">just now</div></div></div>'; }).join('');
    var first = '<div class="ax-cmt"><span class="ax-cmt__a">' + av(t.assignee, 'sm') + '</span><div class="ax-cmt__b"><b class="strong">' + esc(memName(t.assignee).split(' ')[0]) + '</b> ' + (t.bug ? 'On it — looks like an edge case under load.' : 'Picked this up, the estimate looks about right.') + '<div class="mono faint" style="font-size:9px;margin-top:2px">2h ago</div></div></div>';
    return first + cmts + '<div class="ax-cbar"><input class="ax-inp grow" data-comment placeholder="Add a comment…"><button class="btn btn--sm btn--accent" data-csend>' + icon('share', 12) + 'Send</button></div>';
  }

  /* ============================== WIRING ============================== */
  function bindRoot(box, it) {
    CUR.ini = it.id; CUR.product = it.product || '_';
    if (ACT.open && findT(ACT.open)) { bindTicket(box, it); return; }
    function openWF() { workflowManager(CUR.product, function () { repaint(); }); }
    U.$$('[data-view]', box).forEach(function (b) { b.addEventListener('click', function () { ACT.view = this.getAttribute('data-view'); repaint(); }); });
    U.$$('[data-kpi]', box).forEach(function (b) { b.addEventListener('click', function () {
      var k = this.getAttribute('data-kpi');
      if (k === 'load') { ACT.view = 'people'; repaint(); return; }
      var nm = (k === 'total' || ACT.f.metric === k) ? '' : k;
      if (ACT.view === 'board' || ACT.view === 'schedule') ACT.view = 'table';
      ACT.f = { wf: '', who: '', pri: '', metric: nm }; ACT.q = ''; repaint();
    }); });
    U.$$('[data-filter]', box).forEach(function (b) { b.addEventListener('click', function () { filterMenu(this, this.getAttribute('data-filter'), openWF); }); });
    var fc = U.$('[data-fclear]', box); if (fc) fc.addEventListener('click', function () { ACT.f = { wf: '', who: '', pri: '', metric: '' }; ACT.q = ''; repaint(); });
    var si = U.$('[data-search]', box); if (si) si.addEventListener('input', function () { ACT.q = this.value; var b2 = U.$('[data-axbody]', box); if (b2) { b2.innerHTML = bodyFor(it); bindBody(box, it); } });
    var ap = U.$('[data-addperson]', box); if (ap) ap.addEventListener('click', function () { addPersonModal(); });
    var nt = U.$('[data-newtask]', box); if (nt) nt.addEventListener('click', function () { createModal(it, { mode: 'task' }); });
    var nb = U.$('[data-newbug]', box); if (nb) nb.addEventListener('click', function () { createModal(it, { mode: 'bug' }); });
    var sh = U.$('[data-ship]', box); if (sh) sh.addEventListener('click', function () { U.toast('🚀 Shipped — launch created from this initiative', { kind: 'success' }); });
    bindBody(box, it);
  }
  function bodyFor(it) { return ACT.view === 'people' ? peopleHtml() : ACT.view === 'schedule' ? scheduleHtml() : ACT.view === 'table' ? tableHtml() : ACT.view === 'list' ? listHtml() : boardHtml(it); }

  function filterMenu(anchor, key, openWF) {
    if (key === 'metric') {
      var om = [{ label: 'All tasks', selected: !ACT.f.metric, onClick: function () { ACT.f.metric = ''; repaint(); } }, { sep: true }];
      ['active', 'blocked', 'bugs', 'done'].forEach(function (mk) { om.push({ label: METRICS[mk].label, selected: ACT.f.metric === mk, onClick: function () { ACT.f.metric = mk; repaint(); } }); });
      U.menu(anchor, om); return;
    }
    if (key === 'wf') {
      var opts;
      if (ACT.view === 'board') opts = wfs().map(function (w0) { var n = tasksAll().filter(function (t) { return !t.canceled && !t.sub && t.wf === w0.id; }).length; return { label: w0.name, sub: n + '', dot: (TYPE[w0.type] || TYPE.custom).color, selected: ACT.board === w0.id, onClick: function () { ACT.board = w0.id; repaint(); } }; });
      else opts = [{ label: 'All workflows', selected: !ACT.f.wf, onClick: function () { ACT.f.wf = ''; repaint(); } }, { sep: true }].concat(wfs().map(function (w0) { var n = tasksAll().filter(function (t) { return !t.canceled && !t.sub && t.wf === w0.id; }).length; return { label: w0.name, sub: n + '', dot: (TYPE[w0.type] || TYPE.custom).color, selected: ACT.f.wf === w0.id, onClick: function () { ACT.f.wf = w0.id; repaint(); } }; }));
      opts.push({ sep: true }); opts.push({ label: 'Customize workflows…', icon: 'settings', onClick: openWF });
      U.menu(anchor, opts); return;
    }
    var o2 = [{ label: 'All ' + (key === 'who' ? 'assignees' : 'priorities'), selected: !ACT.f[key], onClick: function () { ACT.f[key] = ''; repaint(); } }, { sep: true }];
    if (key === 'who') people().forEach(function (p) { o2.push({ label: p.name, avatar: p.name, selected: ACT.f.who === p.id, onClick: function () { ACT.f.who = p.id; repaint(); } }); });
    else ['P1', 'P2', 'P3', 'P4'].forEach(function (p) { o2.push({ label: p + ' · ' + PRIO[p].label, dot: PRIO[p].color, selected: ACT.f.pri === p, onClick: function () { ACT.f.pri = p; repaint(); } }); });
    U.menu(anchor, o2, key === 'who' ? { search: true } : {});
  }

  var DRAG = null;
  function bindBody(box, it) {
    var gw = U.$('[data-gowf]', box); if (gw) gw.addEventListener('click', function () { workflowManager(CUR.product, function () { repaint(); }); });
    U.$$('[data-open]', box).forEach(function (r) { r.addEventListener('click', function () { ACT.open = this.getAttribute('data-open'); repaint(); }); });
    U.$$('[data-addcard]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); quickAdd(it, this.getAttribute('data-addcard')); }); });
    /* board cards */
    U.$$('[data-card]', box).forEach(function (el) {
      el.addEventListener('click', function (e) { if (e.target.closest('button')) return; ACT.open = this.getAttribute('data-card'); repaint(); });
      el.addEventListener('dragstart', function (e) { DRAG = { type: 'card', id: this.getAttribute('data-card') }; this.classList.add('is-drag'); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', DRAG.id); } catch (_) {} });
      el.addEventListener('dragend', function () { this.classList.remove('is-drag'); DRAG = null; U.$$('.is-over', box).forEach(function (z) { z.classList.remove('is-over'); }); });
    });
    U.$$('[data-drop]', box).forEach(function (z) {
      z.addEventListener('dragover', function (e) { e.preventDefault(); this.classList.add('is-over'); });
      z.addEventListener('dragleave', function () { this.classList.remove('is-over'); });
      z.addEventListener('drop', function (e) { e.preventDefault(); this.classList.remove('is-over'); var sid = this.getAttribute('data-drop'); if (DRAG && DRAG.type === 'card') { var t = findT(DRAG.id); if (t && t.stage !== sid) moveTask(t, sid); } });
    });
    /* people chips + reassign lanes */
    U.$$('[data-chip]', box).forEach(function (el) {
      el.addEventListener('click', function (e) { if (e.target.closest('button')) return; ACT.open = this.getAttribute('data-chip'); repaint(); });
      el.addEventListener('dragstart', function (e) { DRAG = { type: 'chip', id: this.getAttribute('data-chip') }; this.classList.add('is-drag'); try { e.dataTransfer.effectAllowed = 'move'; } catch (_) {} });
      el.addEventListener('dragend', function () { this.classList.remove('is-drag'); DRAG = null; U.$$('.is-over', box).forEach(function (z) { z.classList.remove('is-over'); }); });
    });
    U.$$('[data-lanedrop]', box).forEach(function (z) {
      z.addEventListener('dragover', function (e) { e.preventDefault(); this.closest('[data-lane]').classList.add('is-over'); });
      z.addEventListener('dragleave', function () { var l = this.closest('[data-lane]'); if (l) l.classList.remove('is-over'); });
      z.addEventListener('drop', function (e) { e.preventDefault(); var l = this.closest('[data-lane]'); if (l) l.classList.remove('is-over'); var pid = this.getAttribute('data-lanedrop'); if (DRAG && DRAG.type === 'chip') { var t = findT(DRAG.id); if (t && t.assignee !== pid) reassign(t, pid); } });
    });
    U.$$('[data-laneadd]', box).forEach(function (b) { b.addEventListener('click', function () { assignTimeModal({ personId: this.getAttribute('data-laneadd') }); }); });
    /* schedule cells */
    U.$$('[data-schadd]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var q = this.getAttribute('data-schadd').split('|'); assignTimeModal({ personId: q[0], date: q[1] }); }); });
    U.$$('[data-cell]', box).forEach(function (c) { c.addEventListener('click', function (e) { if (e.target.closest('[data-alloc],[data-schadd]')) return; var q = this.getAttribute('data-cell').split('|'); assignTimeModal({ personId: q[0], date: q[1] }); }); });
    U.$$('[data-alloc]', box).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var id = this.getAttribute('data-alloc'), a = allocs().find(function (x) { return x.id === id; }); if (!a) return; U.menu(this, [{ label: 'Open ' + a.taskId, icon: 'arrowR', onClick: function () { ACT.open = a.taskId; repaint(); } }, { sep: true }, { label: 'Remove this time block', icon: 'trash', danger: true, onClick: function () { delAlloc(id); } }]); }); });
  }

  /* ---------------- mutations ---------------- */
  function moveTask(t, sid) { jsend('PATCH', '/api/act/tasks/' + t.id, { stage: sid, _actor: 'You' }).then(function () { reload(function () { repaint(); }); U.toast(t.id + ' → ' + (wfOf(t).stages.find(function (x) { return x.id === sid; }) || {}).name, { kind: 'success' }); }); }
  function reassign(t, pid) { jsend('PATCH', '/api/act/tasks/' + t.id, { assignee: pid || null, _actor: 'You' }).then(function () { reload(function () { repaint(); }); U.toast(pid ? 'Reassigned to ' + memName(pid).split(' ')[0] : 'Unassigned', { kind: 'accent' }); }); }
  function quickAdd(it, stageId) {
    var sel = wfById(ACT.board) || wfs()[0];
    jsend('POST', '/api/act/tasks', { ini: it.id, title: 'New task', type: sel.type, wf: sel.id, stage: stageId, assignee: it.owner || 'al', reporter: it.owner || 'al', pri: 'P3', est: 8 })
      .then(function (r) { reload(function () { if (r && r.task) { ACT.open = r.task.id; } repaint(); }); U.toast((r && r.task ? r.task.id : 'Task') + ' created — add the details', { kind: 'accent' }); });
  }
  function delAlloc(id) { jsend('DELETE', '/api/act/allocations/' + id).then(function () { reload(function () { repaint(); }); U.toast('Time block removed'); }); }

  /* ---------------- ticket wiring ---------------- */
  function bindTicket(box, it) {
    var t = findT(ACT.open); if (!t) { ACT.open = null; repaint(); return; }
    function patch(fields, msg, kind) { jsend('PATCH', '/api/act/tasks/' + t.id, fields).then(function () { reload(function () { repaint(); }); if (msg) U.toast(msg, kind ? { kind: kind } : undefined); }); }
    function on(sel, ev, fn) { var e = U.$(sel, box); if (e) e.addEventListener(ev, fn); }
    on('[data-back]', 'click', function () { ACT.open = null; ACT.assignOpen = false; repaint(); });
    on('[data-title]', 'change', function () { patch({ title: this.value.trim() || t.title }, 'Renamed'); });
    U.$$('[data-rich]', box).forEach(function (e) { e.addEventListener('change', function () { var f = {}; f[this.getAttribute('data-rich')] = this.value; patch(f); }); });
    on('[data-genai]', 'click', function () { patch({ overview: aiOverview({ title: t.title, typeLabel: (TYPE[typeOf(t)] || {}).label, wfName: wfOf(t).name, initiative: it.name, product: it.product, bug: t.bug }) }, 'AI overview generated', 'accent'); });
    on('[data-stagemenu]', 'click', function () { U.menu(this, stagesOf(t).map(function (s) { return { label: s.name, dot: CAT[s.cat], selected: s.id === t.stage, onClick: function () { patch({ stage: s.id, _actor: 'You' }, t.id + ' → ' + s.name, 'success'); } }; })); });
    on('[data-advance]', 'click', function () { var nx = nextStages(wfOf(t), t.stage); if (!nx.length) return; if (nx.length === 1) patch({ stage: nx[0].id, _actor: 'You' }, t.id + ' → ' + nx[0].name, 'success'); else U.menu(this, nx.map(function (s) { return { label: 'Move to ' + s.name, dot: CAT[s.cat], onClick: function () { patch({ stage: s.id, _actor: 'You' }, t.id + ' → ' + s.name, 'success'); } }; })); });
    on('[data-assign]', 'click', function () {
      var open = ACT.assignOpen && ACT.assignFor === t.id;
      ACT.assignOpen = !open; ACT.assignFor = t.id;
      if (ACT.assignOpen) ACT.assignSel = t.assignee || bestFitId(t);
      repaint();
    });
    U.$$('[data-asg]', box).forEach(function (r) { r.addEventListener('click', function () { ACT.assignSel = this.getAttribute('data-asg'); repaint(); }); });
    U.$$('[data-asgpick]', box).forEach(function (b) { b.addEventListener('click', function () { var pid = this.getAttribute('data-asgpick'); ACT.assignOpen = false; jsend('PATCH', '/api/act/tasks/' + t.id, { assignee: pid, _actor: 'You' }).then(function () { reload(function () { repaint(); }); U.toast('Assigned to ' + memName(pid).split(' ')[0], { kind: 'accent' }); }); }); });
    on('[data-asgclose]', 'click', function () { ACT.assignOpen = false; repaint(); });
    U.$$('[data-dev]', box).forEach(function (db) { db.addEventListener('click', function () {
      var ev = this.getAttribute('data-dev'), ord = orderedStages(wfOf(t));
      function stageAt(i) { return ord[Math.max(0, Math.min(i, ord.length - 1))].id; }
      if (ev === 'branch') patch({ branch: slug(t.id, t.title), stage: stageAt(1) }, 'Branch linked · push detected → ' + ord[Math.min(1, ord.length - 1)].name, 'accent');
      else if (ev === 'pr') patch({ branch: t.branch || slug(t.id, t.title), pr: { num: 1200 + idNum(t.id), state: 'open' }, stage: stageAt(2) }, 'PR #' + (1200 + idNum(t.id)) + ' opened', 'accent');
      else if (ev === 'merge') patch({ pr: { num: (t.pr ? t.pr.num : 1200 + idNum(t.id)), state: 'merged' }, stage: stageAt(ord.length - 2) }, 'Merged · CI + Sentry green', 'success');
      else if (ev === 'pass') patch({ stage: stageAt(ord.length - 1) }, t.id + ' verified → ' + ord[ord.length - 1].name, 'success');
      else if (ev === 'fail') { var wfb = wfs().find(function (w0) { return w0.type === 'bug'; }) || wfs()[0]; jsend('POST', '/api/act/tasks', { ini: it.id, title: 'Regression in ' + t.title.toLowerCase(), type: 'bug', wf: wfb.id, stage: orderedStages(wfb)[0].id, assignee: t.assignee, reporter: 'Atmos', pri: 'P1', severity: 'S1', est: 6, bug: true, parent: t.id }).then(function (r) { jsend('PATCH', '/api/act/tasks/' + t.id, { stage: stageAt(ord.length - 2), blockedBy: (t.blockedBy || []).concat(r && r.task ? [r.task.id] : []) }).then(function () { if (r && r.task) ACT.open = r.task.id; reload(function () { repaint(); }); U.toast('QA failed · bug ' + (r && r.task ? r.task.id : '') + ' auto-filed', { kind: 'danger' }); }); }); }
    }); });
    on('[data-copybranch]', 'click', function () { var v = this.getAttribute('data-copybranch'); try { navigator.clipboard.writeText(v); } catch (_) {} U.toast('Copied ' + v); });
    on('[data-wfmenu]', 'click', function () { var items = wfs().map(function (w0) { return { label: w0.name, sub: (TYPE[w0.type] || TYPE.custom).short, dot: (TYPE[w0.type] || TYPE.custom).color, selected: w0.id === t.wf, onClick: function () { var stage = w0.stages.find(function (s) { return s.id === t.stage; }) ? t.stage : orderedStages(w0)[0].id; patch({ wf: w0.id, stage: stage }, 'Moved to ' + w0.name, 'accent'); } }; }); items.push({ sep: true }); items.push({ label: 'Customize workflows…', icon: 'settings', onClick: function () { workflowManager(CUR.product, function () { repaint(); }); } }); U.menu(this, items); });
    on('[data-primenu]', 'click', function () { U.menu(this, ['P1', 'P2', 'P3', 'P4'].map(function (p) { return { label: p + ' · ' + PRIO[p].label, dot: PRIO[p].color, selected: p === t.pri, onClick: function () { patch({ pri: p }); } }; })); });
    on('[data-est]', 'change', function () { patch({ est: Math.max(1, parseInt(this.value) || t.est) }, 'Estimate updated'); });
    on('[data-due]', 'click', function () { U.datePicker(this, { value: t.due, onPick: function (v) { patch({ due: v }, v ? 'Due ' + v : 'Due date cleared', v ? 'accent' : undefined); } }); });
    on('[data-blockmenu]', 'click', function () { var items = [{ label: 'None — clear blockers', selected: !(t.blockedBy || []).length, onClick: function () { patch({ blockedBy: [] }, 'Blockers cleared'); } }, { sep: true }]; tasksAll().forEach(function (o) { if (o.id !== t.id && !o.canceled) items.push({ label: o.title, sub: o.id, selected: (t.blockedBy || []).indexOf(o.id) > -1, icon: 'flag', onClick: function () { patch({ blockedBy: [o.id] }, 'Blocked by ' + o.id, 'accent'); } }); }); U.menu(this, items, { search: true, placeholder: 'Block on…' }); });
    on('[data-labels]', 'click', function () { var items = LABELS.map(function (l) { return { label: l, selected: (t.labels || []).indexOf(l) > -1, onClick: function () { var labs = (t.labels || []).slice(), i = labs.indexOf(l); if (i > -1) labs.splice(i, 1); else labs.push(l); patch({ labels: labs }); } }; }); U.menu(this, items, { search: true, placeholder: 'Toggle label…' }); });
    on('[data-addsub]', 'click', function () { if (t.assignee !== ME) { U.toast('Only the assignee can add sub-tasks'); return; } subtaskModal(it, t); });
    on('[data-filebug]', 'click', function () { createModal(it, { mode: 'bug', parent: t.id }); });
    on('[data-cancel]', 'click', function () { jsend('DELETE', '/api/act/tasks/' + t.id).then(function () { ACT.open = t.parent || null; reload(function () { repaint(); }); U.toast(t.id + ' canceled'); }); });
    on('[data-reopen]', 'click', function () { var stage = isDone(t) ? orderedStages(wfOf(t))[0].id : t.stage; patch({ canceled: false, stage: stage }, t.id + ' reopened', 'accent'); });
    U.$$('[data-open]', box).forEach(function (r) { r.addEventListener('click', function () { ACT.open = this.getAttribute('data-open'); repaint(); }); });
    /* schedule panel */
    on('[data-schedthis]', 'click', function () { assignTimeModal({ taskId: t.id, personId: t.assignee }); });
    U.$$('[data-schdel]', box).forEach(function (b) { b.addEventListener('click', function () { delAlloc(this.getAttribute('data-schdel')); }); });
    /* comments */
    var cmt = U.$('[data-comment]', box);
    function send() { var v = cmt && cmt.value.trim(); if (!v) return; jsend('POST', '/api/act/tasks/' + t.id + '/comment', { text: v, by: ME }).then(function () { reload(function () { repaint(); }); U.toast('Comment added'); }); }
    on('[data-csend]', 'click', send);
    if (cmt) cmt.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  }

  /* ============================== MODALS ============================== */
  function addPersonModal() {
    var d = { name: '', role: 'Eng', title: '', email: '', capacity: 32 };
    function body() {
      return '<div class="ax-form">' +
        '<div class="ax-f"><span class="ax-k">Full name</span><input class="input" data-ap-name placeholder="e.g. Jordan Fields" value="' + esc(d.name) + '"></div>' +
        '<div class="ax-grid2">' +
          '<div class="ax-f"><span class="ax-k">Role</span><button class="ax-pick" data-ap-role><span>' + esc(d.role) + '</span>' + icon('chevDown', 12) + '</button></div>' +
          '<div class="ax-f"><span class="ax-k">Weekly capacity</span><span class="row gap1"><input class="input" data-ap-cap value="' + d.capacity + '" style="width:80px">h</span></div>' +
        '</div>' +
        '<div class="ax-f"><span class="ax-k">Title <span class="ax-opt">optional</span></span><input class="input" data-ap-title placeholder="e.g. Senior Engineer" value="' + esc(d.title) + '"></div>' +
        '<div class="ax-f"><span class="ax-k">Email <span class="ax-opt">optional</span></span><input class="input" data-ap-email placeholder="name@acme.co" value="' + esc(d.email) + '"></div>' +
        '<p class="faint" style="font-size:var(--t-xs);line-height:1.5">They join the <b class="strong">workspace roster</b> — visible in Team, the Calendar and every assignment picker across the app.</p>' +
      '</div>';
    }
    U.modal({ eyebrow: 'ACT · WORKSPACE', title: 'Add a person', body: body(),
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), U.el('<button class="btn btn--accent btn--pill" data-create>' + icon('check', 13) + 'Add to workspace</button>')],
      onMount: function (node, close) {
        node.style.width = '520px';
        function rerender() { U.$('.modal__body', node).innerHTML = body(); wire(); }
        function wire() {
          var n = U.$('[data-ap-name]', node); if (n) n.addEventListener('input', function () { d.name = this.value; }); if (n) n.focus();
          var ti = U.$('[data-ap-title]', node); if (ti) ti.addEventListener('input', function () { d.title = this.value; });
          var em = U.$('[data-ap-email]', node); if (em) em.addEventListener('input', function () { d.email = this.value; });
          var cp = U.$('[data-ap-cap]', node); if (cp) cp.addEventListener('change', function () { d.capacity = Math.max(1, parseInt(this.value) || 32); });
          var rp = U.$('[data-ap-role]', node); if (rp) rp.addEventListener('click', function () { U.menu(this, ['PM', 'Eng', 'Design', 'Data', 'Marketing', 'Ops'].map(function (r) { return { label: r, selected: r === d.role, onClick: function () { d.role = r; rerender(); } }; })); });
        }
        wire();
        U.$('[data-create]', node).addEventListener('click', function () {
          if (!d.name.trim()) { U.toast('Give them a name', { kind: 'warn' }); return; }
          jsend('POST', '/api/act/people', d).then(function (r) {
            if (r && r.person) { reconcileRoster([r.person]); S.emit && S.emit(); }
            reload(function () { ACT.view = 'people'; repaint(); });
            close(); U.toast(d.name.split(' ')[0] + ' added to the workspace', { kind: 'success' });
          });
        });
      }
    });
  }

  function assignTimeModal(pre) {
    pre = pre || {};
    var days = (week().days || []).slice(0, 5);
    var d = { taskId: pre.taskId || '', personId: pre.personId || '', date: pre.date || (days[0] || st().today), hours: 4, startHour: 9, note: '' };
    var openTasks = tasksAll().filter(function (t) { return !t.canceled && !t.sub && isOpen(t); });
    if (!d.taskId && d.personId) { var mine = openTasks.filter(function (t) { return t.assignee === d.personId; }); if (mine[0]) d.taskId = mine[0].id; }
    function tOf() { return findT(d.taskId); }
    function body() {
      var t = tOf();
      return '<div class="ax-form">' +
        '<div class="ax-f"><span class="ax-k">Task</span><button class="ax-pick ax-pick--full" data-at-task>' + (t ? typeChip(typeOf(t)) + '<span>' + t.id + ' · ' + esc(clip(t.title, 40)) + '</span>' : '<span class="faint">Pick a task…</span>') + icon('chevDown', 12) + '</button></div>' +
        '<div class="ax-grid2">' +
          '<div class="ax-f"><span class="ax-k">Person</span><button class="ax-pick" data-at-who>' + (d.personId ? av(d.personId, 'xs') + '<span>' + esc(memName(d.personId)) + '</span>' : '<span class="faint">Pick…</span>') + icon('chevDown', 12) + '</button></div>' +
          '<div class="ax-f"><span class="ax-k">Day</span><button class="ax-pick" data-at-day><span>' + fmtDay(d.date) + '</span>' + icon('chevDown', 12) + '</button></div>' +
        '</div>' +
        '<div class="ax-grid2">' +
          '<div class="ax-f"><span class="ax-k">Hours</span><span class="row gap1"><input class="input" data-at-hours value="' + d.hours + '" style="width:80px">h</span></div>' +
          '<div class="ax-f"><span class="ax-k">Start hour</span><span class="row gap1"><input class="input" data-at-start value="' + d.startHour + '" style="width:80px">:00</span></div>' +
        '</div>' +
        (d.personId ? capacityHint(d.personId, d.date, d.hours) : '') +
        '<p class="faint" style="font-size:var(--t-xs);line-height:1.5">This books <b class="strong">' + d.hours + 'h</b> on their week and drops a matching block onto their <b class="strong">Calendar</b>.</p>' +
      '</div>';
    }
    function capacityHint(pid, date, hrs) {
      var c = cap(pid), perDay = Math.max(1, Math.round(c.capacity / 5)), dayNow = (c.byDay || {})[date] || 0, after = dayNow + (+hrs || 0);
      var over = after > perDay, weekAfter = c.totalHours + (+hrs || 0);
      return '<div class="ax-caphint ' + (over ? 'is-over' : '') + '">' + icon(over ? 'flag' : 'check', 12) + '<span>' + esc(memName(pid).split(' ')[0]) + ' · ' + dayName(date) + ': <b>' + after + 'h</b>/' + perDay + 'h day' + (over ? ' — over capacity' : '') + ' · week ' + Math.round(weekAfter) + 'h/' + c.capacity + 'h</span></div>';
    }
    U.modal({ eyebrow: 'ACT · SCHEDULE TIME', title: 'Assign time', body: body(),
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), U.el('<button class="btn btn--accent btn--pill" data-create>' + icon('clock', 13) + 'Book time</button>')],
      onMount: function (node, close) {
        node.style.width = '560px';
        function rerender() { U.$('.modal__body', node).innerHTML = body(); wire(); }
        function wire() {
          var pt = U.$('[data-at-task]', node); if (pt) pt.addEventListener('click', function () { U.menu(this, openTasks.map(function (t) { return { label: t.id + ' · ' + t.title, sub: memName(t.assignee).split(' ')[0], dot: (TYPE[typeOf(t)] || TYPE.custom).color, selected: t.id === d.taskId, onClick: function () { d.taskId = t.id; if (!d.personId && t.assignee) d.personId = t.assignee; rerender(); } }; }), { search: true, placeholder: 'Find a task…' }); });
          var pw = U.$('[data-at-who]', node); if (pw) pw.addEventListener('click', function () { U.menu(this, people().map(function (p) { return { label: p.name, sub: p.role + ' · ' + Math.round(cap(p.id).totalHours) + '/' + cap(p.id).capacity + 'h', avatar: p.name, selected: p.id === d.personId, onClick: function () { d.personId = p.id; rerender(); } }; }), { search: true }); });
          var pd = U.$('[data-at-day]', node); if (pd) pd.addEventListener('click', function () { U.menu(this, days.map(function (dd) { return { label: fmtDay(dd), selected: dd === d.date, onClick: function () { d.date = dd; rerender(); } }; })); });
          var hh = U.$('[data-at-hours]', node); if (hh) hh.addEventListener('input', function () { d.hours = Math.max(0.5, parseFloat(this.value) || 1); var hint = U.$('.ax-caphint', node); if (d.personId) rerender(); });
          var sh = U.$('[data-at-start]', node); if (sh) sh.addEventListener('change', function () { d.startHour = Math.max(0, Math.min(22, parseInt(this.value) || 9)); });
        }
        wire();
        U.$('[data-create]', node).addEventListener('click', function () {
          if (!d.taskId || !d.personId) { U.toast('Pick a task and a person', { kind: 'warn' }); return; }
          jsend('POST', '/api/act/allocations', { taskId: d.taskId, personId: d.personId, ini: CUR.ini, date: d.date, hours: d.hours, startHour: d.startHour, note: d.note })
            .then(function (r) {
              if (r && r.allocation) mirrorToCalendar(r.allocation);
              reload(function () { repaint(); });
              close(); U.toast(d.hours + 'h booked for ' + memName(d.personId).split(' ')[0] + ' · ' + dayName(d.date), { kind: 'success' });
            });
        });
      }
    });
  }

  /* mirror an Act time block onto the app calendar (so "their data" reflects it).
     The authoritative rebuild happens in rebuildBridge() on every load/reload; this
     is just an immediate optimistic push so the calendar reflects it without waiting. */
  function mirrorToCalendar(a) {
    try {
      var t = findT(a.taskId), ty = t ? typeOf(t) : 'custom';
      (BRIDGE[a.ini] = BRIDGE[a.ini] || []).push({ id: 'ax-' + a.id, taskId: a.taskId, personId: a.personId, ini: a.ini, date: a.date, startHour: (a.startHour != null ? a.startHour : 9), hours: a.hours, title: 'Act · ' + (t ? t.id + ' ' + clip(t.title, 28) : a.taskId), color: (TYPE[ty] || TYPE.custom).color });
      if (typeof w.ATMOS_onActSchedule === 'function') w.ATMOS_onActSchedule(a);
    } catch (e) {}
  }

  /* ---------------- ASSIGN panel (fit score → schedule overlap → assign) ---------------- */
  function idNum(id) { return parseInt(String(id).replace(/\D/g, ''), 10) || 0; }
  function slug(id, title) { return (id + '-' + title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 46); }
  function fitDetail(type, pid) {
    var mem = person(pid) || {}, fitTbl = ROLE_FIT[type] || ROLE_FIT.custom;
    var base = fitTbl[mem.role] != null ? fitTbl[mem.role] : 60;
    var open = tasksAll().filter(function (t) { return !t.canceled && !t.sub && t.assignee === pid && isOpen(t); }).length;
    var c = cap(pid), pctLoad = c.capacity ? c.totalHours / c.capacity : 0, score = matchScore(type, pid);
    var band = score >= 78 ? 'Strong fit' : score >= 60 ? 'Good fit' : 'Stretch';
    var roleWord = base >= 90 ? 'strong role match' : base >= 70 ? 'good role match' : base >= 55 ? 'partial match' : 'role stretch';
    var loadWord = pctLoad > 1 ? 'over capacity' : pctLoad >= 0.8 ? 'heavy load' : pctLoad >= 0.4 ? 'moderate load' : 'light load';
    return { score: score, band: band, open: open, cap: c, reason: (mem.role || '—') + ' · ' + roleWord + ' · ' + loadWord + ' (' + open + ' open)' };
  }
  function scheduleVert(pid, addHours) {
    var c = cap(pid), days = (week().days || []).slice(0, 5), perDay = Math.max(1, Math.round(c.capacity / 5)), fullDays = 0;
    var rows = days.map(function (d) {
      var al = allocs().filter(function (a) { return a.personId === pid && a.date === d; });
      var tot = al.reduce(function (n, a) { return n + (+a.hours || 0); }, 0), over = tot > perDay;
      if (tot >= perDay) fullDays++;
      var pct = perDay ? Math.min(100, Math.round(tot / perDay * 100)) : 0;
      return '<div class="ax-asgv-row' + (over ? ' is-over' : '') + (d === st().today ? ' is-today' : '') + '"><span class="ax-asgv-d">' + dayName(d) + '</span><span class="ax-asgv-bar"><span style="width:' + pct + '%"></span></span><span class="ax-asgv-h">' + tot + '/' + perDay + 'h</span></div>';
    }).join('');
    var after = c.totalHours + (+addHours || 0), overWeek = after > c.capacity;
    return '<div class="ax-asgv"><div class="ax-asgv-h2">' + icon('calendar', 11) + 'Their week · scheduled time</div>' + rows +
      '<div class="ax-asgv-note ' + (overWeek || fullDays ? 'is-over' : '') + '">' + icon(overWeek || fullDays ? 'flag' : 'check', 11) + '<span>Booking ~<b>' + (+addHours || 0) + 'h</b> → <b>' + Math.round(after) + 'h</b>/' + c.capacity + 'h this week' + (overWeek ? ' · over capacity' : fullDays ? ' · ' + fullDays + ' day' + (fullDays > 1 ? 's' : '') + ' full' : ' · within capacity') + '.</span></div></div>';
  }
  function bestFitId(t) {
    var type = t.bug ? 'bug' : typeOf(t);
    var r = people().map(function (p) { return { p: p, s: matchScore(type, p.id) }; }).sort(function (a, b) { return b.s - a.s; });
    return t.assignee || (r[0] && r[0].p.id) || null;
  }
  /* Assignment lives INLINE in the ticket side panel (no modal): fit ranking →
     click a person → preview their week + overlap → assign. */
  function assignInline(it, t) {
    var type = t.bug ? 'bug' : typeOf(t);
    var ranked = people().map(function (p) { return { p: p, f: fitDetail(type, p.id) }; }).sort(function (a, b) { return b.f.score - a.f.score || a.p.name.localeCompare(b.p.name); });
    var sel = ACT.assignSel || t.assignee || (ranked[0] && ranked[0].p.id) || null;
    var rows = ranked.map(function (e) {
      var p = e.p, f = e.f, on = p.id === sel;
      return '<button type="button" class="ax-asgi-row' + (on ? ' is-sel' : '') + '" data-asg="' + p.id + '">' + av(p.id, 'xs') +
        '<span class="ax-asgi-n">' + esc(p.name.split(' ')[0]) + (p.id === t.assignee ? '<i class="ax-asgi-cur">now</i>' : '') + '</span>' +
        '<span class="ax-asgi-bar ax-asgi-bar--' + scoreBand(f.score) + '"><span style="width:' + f.score + '%"></span></span>' +
        '<span class="ax-asgi-pct">' + f.score + '%</span></button>';
    }).join('');
    var selP = person(sel), selF = sel ? fitDetail(type, sel) : null;
    var detail = selP ? '<div class="ax-asgi-detail"><div class="ax-asgi-who">' + av(sel, 'sm') + '<div class="col" style="min-width:0"><span class="ax-asgi-name">' + esc(selP.name) + '</span><span class="ax-asgi-reason">' + esc(selF.reason) + '</span></div><span class="ax-asgi-fit ax-asgi-fit--' + scoreBand(selF.score) + '">' + selF.score + '% fit</span></div>' +
      scheduleVert(sel, t.est) +
      '<button class="btn btn--sm btn--accent ax-asgi-pick" data-asgpick="' + sel + '">' + icon('check', 13) + (sel === t.assignee ? 'Keep ' + esc(selP.name.split(' ')[0]) : 'Assign to ' + esc(selP.name.split(' ')[0])) + '</button></div>' : '';
    return '<div class="ax-props ax-asgi" style="margin-top:12px"><div class="ax-props__h row between"><span>Assign · best fit</span><button type="button" class="ax-asgi-x" data-asgclose title="Close">' + icon('x', 12) + '</button></div>' +
      '<p class="ax-asgi-intro">Ranked by role match, availability &amp; load. Pick someone to preview their week + overlap.</p>' +
      '<div class="ax-asgi-list">' + rows + '</div>' + detail + '</div>';
  }

  /* ---------------- DEVELOPMENT panel (branch → PR → merge → QA, techy tasks) ---------------- */
  function devMeta(it, t) {
    var wf = wfOf(t), ord = orderedStages(wf), br = t.branch || slug(t.id, t.title);
    var prNum = t.pr ? t.pr.num : (1200 + idNum(t.id)), merged = t.pr && t.pr.state === 'merged', prOpen = t.pr && t.pr.state === 'open';
    var sBranch = t.branch ? '<span class="ax-dev-chip"><span class="ax-dev-chip__dot" style="background:var(--accent)"></span>' + esc(t.branch) + '</span>' : '<span class="faint">not linked</span>';
    var sPr = t.pr ? '<span class="ax-dev-chip"><span class="ax-dev-chip__dot" style="background:' + (merged ? 'var(--success)' : 'var(--accent)') + '"></span>#' + prNum + ' · ' + t.pr.state + '</span>' : '<span class="faint">none</span>';
    var sChecks = merged ? '<span class="ax-dev-ok">' + icon('check', 11) + 'CI + Sentry · passing</span>' : (t.pr ? '<span class="faint">queued on merge</span>' : '<span class="faint">—</span>');
    var done = isDone(t), acts;
    if (done) acts = '<span class="ax-dev-done">' + icon('check', 13) + 'Shipped — closed</span>';
    else if (!t.branch) acts = '<button class="btn btn--sm btn--primary" data-dev="branch" style="justify-content:center">' + icon('node', 13) + 'Link branch</button><button class="btn btn--sm btn--ghost" data-copybranch="' + esc(br) + '" style="justify-content:center">' + icon('copy', 12) + 'Copy name</button>';
    else if (!t.pr) acts = '<button class="btn btn--sm btn--primary" data-dev="pr" style="justify-content:center">' + icon('link', 13) + 'Open pull request</button>';
    else if (prOpen) acts = '<button class="btn btn--sm btn--primary" data-dev="merge" style="justify-content:center">' + icon('check', 13) + 'Merge PR</button>';
    else acts = '<button class="btn btn--sm btn--primary" data-dev="pass" style="justify-content:center">' + icon('check', 13) + 'QA pass → ' + esc(ord[ord.length - 1].name) + '</button><button class="btn btn--sm btn--danger" data-dev="fail" style="justify-content:center">' + icon('flag', 13) + 'QA fail · file bug</button>';
    return '<div class="ax-props ax-dev" style="margin-top:12px"><div class="ax-props__h">Development</div>' +
      '<div class="ax-dev-row"><span class="ax-dev-row__k">' + icon('node', 12) + 'Branch</span><span class="ax-dev-row__v">' + sBranch + '</span></div>' +
      '<div class="ax-dev-row"><span class="ax-dev-row__k">' + icon('link', 12) + 'Pull request</span><span class="ax-dev-row__v">' + sPr + '</span></div>' +
      '<div class="ax-dev-row"><span class="ax-dev-row__k">' + icon('check', 12) + 'Checks</span><span class="ax-dev-row__v">' + sChecks + '</span></div>' +
      '<div class="ax-dev-acts">' + acts + '</div></div>';
  }

  /* ---------------- create task / bug modal ---------------- */
  function createModal(it, opts) {
    opts = opts || {};
    var bugWf = (wfs().find(function (w0) { return w0.type === 'bug'; }) || wfs()[0]).id;
    var d = { mode: opts.mode || 'task', title: '', wf: (opts.mode === 'bug' ? bugWf : (wfById(ACT.board) ? ACT.board : wfs()[0].id)), who: it.owner || 'al', owner: it.owner || 'al', pri: 'P3', severity: 'S2', est: 8, due: null, blockedBy: [], desc: '', acceptance: '', tech: '', overview: '', parent: opts.parent || null };
    function wfo() { return wfById(d.mode === 'bug' ? bugWf : d.wf) || wfs()[0]; }
    function body() {
      var wf = wfo(), techy = d.mode === 'bug' || wf.type === 'tech';
      return '<div class="ax-form">' +
        '<div class="ax-seg2"><button class="' + (d.mode === 'task' ? 'is-on' : '') + '" data-mode="task">' + icon('check', 12) + 'Task</button><button class="' + (d.mode === 'bug' ? 'is-on' : '') + '" data-mode="bug">' + icon('flag', 12) + 'Bug</button></div>' +
        '<div class="ax-f"><span class="ax-k">Title</span><input class="input" data-nt-title placeholder="' + (d.mode === 'bug' ? 'What broke?' : 'What needs doing?') + '" value="' + esc(d.title) + '"></div>' +
        '<div class="ax-grid2">' +
          (d.mode === 'bug'
            ? '<div class="ax-f"><span class="ax-k">Severity</span><button class="ax-pick" data-nt-sev><span class="ax-prio__dot" style="background:' + PRIO[SEV[d.severity]].color + '"></span><span>' + d.severity + ' · ' + SEVLBL[d.severity] + '</span>' + icon('chevDown', 12) + '</button></div>'
            : '<div class="ax-f"><span class="ax-k">Type · workflow</span><button class="ax-pick" data-nt-wf>' + typeChip(wf.type) + '<span>' + esc(wf.name) + '</span>' + icon('chevDown', 12) + '</button></div>') +
          '<div class="ax-f"><span class="ax-k">Assignee</span><button class="ax-pick" data-nt-who>' + av(d.who, 'xs') + '<span>' + esc(memName(d.who)) + '</span>' + icon('chevDown', 12) + '</button></div>' +
          (d.mode === 'bug'
            ? '<div class="ax-f"><span class="ax-k">Under task <span class="ax-opt">optional</span></span><button class="ax-pick" data-nt-parent><span>' + (d.parent ? esc(d.parent) : 'None') + '</span>' + icon('chevDown', 12) + '</button></div>'
            : '<div class="ax-f"><span class="ax-k">Priority</span><button class="ax-pick" data-nt-pri><span class="ax-prio__dot" style="background:' + PRIO[d.pri].color + '"></span><span>' + d.pri + ' · ' + PRIO[d.pri].label + '</span>' + icon('chevDown', 12) + '</button></div>') +
          '<div class="ax-f"><span class="ax-k">Estimate</span><span class="row gap1"><input class="input" data-nt-est value="' + d.est + '" style="width:74px">h</span></div>' +
          '<div class="ax-f"><span class="ax-k">Due <span class="ax-opt">optional</span></span><button class="ax-pick" data-nt-due>' + icon('calendar', 13) + '<span' + (d.due ? '' : ' class="faint"') + '>' + (d.due ? esc(d.due) : 'No date') + '</span>' + icon('chevDown', 12) + '</button></div>' +
        '</div>' +
        '<div class="ax-f"><span class="ax-k row between">Overview · AI <button class="ax-mini" data-nt-genai>' + icon('spark', 12) + 'Generate</button></span><textarea class="input ax-ta" data-nt-overview placeholder="AI overview or your own…">' + esc(d.overview) + '</textarea></div>' +
        '<div class="ax-f"><span class="ax-k">Description</span><textarea class="input ax-ta" data-nt-desc placeholder="Context, problem, goal…">' + esc(d.desc) + '</textarea></div>' +
        '<div class="ax-f"><span class="ax-k">Acceptance criteria</span><textarea class="input ax-ta" data-nt-acceptance placeholder="When is this done?">' + esc(d.acceptance) + '</textarea></div>' +
        (techy ? '<div class="ax-f"><span class="ax-k">Technical details</span><textarea class="input ax-ta" data-nt-tech placeholder="Approach, design, risks…">' + esc(d.tech) + '</textarea></div>' : '') +
        '<p class="faint" style="font-size:var(--t-xs)">Starts in <b class="strong">' + esc(orderedStages(wf)[0].name) + '</b> on the ' + esc(wf.name) + ' workflow.</p>' +
      '</div>';
    }
    U.modal({ eyebrow: 'ACT · NEW ' + (d.mode === 'bug' ? 'BUG' : 'TASK'), title: d.mode === 'bug' ? 'File a bug' : 'Create a task', body: body(),
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), U.el('<button class="btn btn--accent btn--pill" data-create>' + icon('check', 13) + 'Create</button>')],
      onMount: function (node, close) {
        node.style.width = '680px'; node.style.maxWidth = 'calc(100vw - 40px)'; node.style.display = 'flex'; node.style.flexDirection = 'column'; node.style.maxHeight = 'calc(100vh - 40px)';
        var be = U.$('.modal__body', node); be.style.flex = '1 1 auto'; be.style.minHeight = '0'; be.style.overflow = 'auto';
        function rerender() { be.innerHTML = body(); wire(); }
        function wire() {
          U.$$('[data-mode]', node).forEach(function (b) { b.addEventListener('click', function () { d.mode = this.getAttribute('data-mode'); rerender(); }); });
          var ti = U.$('[data-nt-title]', node); if (ti) ti.addEventListener('input', function () { d.title = this.value; });
          var es = U.$('[data-nt-est]', node); if (es) es.addEventListener('change', function () { d.est = Math.max(1, parseInt(this.value) || d.est); });
          ['overview', 'desc', 'acceptance', 'tech'].forEach(function (k) { var e = U.$('[data-nt-' + k + ']', node); if (e) e.addEventListener('change', function () { d[k] = this.value; }); });
          var pw = U.$('[data-nt-wf]', node); if (pw) pw.addEventListener('click', function () { U.menu(this, wfs().map(function (w0) { return { label: w0.name, sub: (TYPE[w0.type] || TYPE.custom).short, dot: (TYPE[w0.type] || TYPE.custom).color, selected: w0.id === d.wf, onClick: function () { d.wf = w0.id; rerender(); } }; })); });
          var ps = U.$('[data-nt-sev]', node); if (ps) ps.addEventListener('click', function () { U.menu(this, ['S1', 'S2', 'S3', 'S4'].map(function (s) { return { label: s + ' · ' + SEVLBL[s], dot: PRIO[SEV[s]].color, selected: s === d.severity, onClick: function () { d.severity = s; rerender(); } }; })); });
          var pp = U.$('[data-nt-parent]', node); if (pp) pp.addEventListener('click', function () { var items = [{ label: 'None', selected: !d.parent, onClick: function () { d.parent = null; rerender(); } }, { sep: true }]; tasksAll().forEach(function (o) { if (!o.canceled && !o.bug) items.push({ label: o.title, sub: o.id, selected: d.parent === o.id, onClick: function () { d.parent = o.id; rerender(); } }); }); U.menu(this, items, { search: true, placeholder: 'Under task…' }); });
          var pa = U.$('[data-nt-who]', node); if (pa) pa.addEventListener('click', function () { U.menu(this, memberOpts(function (id) { d.who = id; rerender(); }, d.mode === 'bug' ? 'bug' : wfo().type), { search: true }); });
          var pdue = U.$('[data-nt-due]', node); if (pdue) pdue.addEventListener('click', function () { U.datePicker(this, { value: d.due, onPick: function (v) { d.due = v; rerender(); } }); });
          var ppr = U.$('[data-nt-pri]', node); if (ppr) ppr.addEventListener('click', function () { U.menu(this, ['P1', 'P2', 'P3', 'P4'].map(function (p) { return { label: p + ' · ' + PRIO[p].label, dot: PRIO[p].color, selected: p === d.pri, onClick: function () { d.pri = p; rerender(); } }; })); });
          var ga = U.$('[data-nt-genai]', node); if (ga) ga.addEventListener('click', function () { d.overview = aiOverview({ title: d.title, typeLabel: (TYPE[wfo().type] || {}).label, wfName: wfo().name, initiative: it.name, product: it.product, bug: d.mode === 'bug' }); rerender(); });
        }
        wire();
        U.$('[data-create]', node).addEventListener('click', function () {
          var bug = d.mode === 'bug', wf = wfo();
          var payload = { ini: it.id, title: d.title.trim() || (bug ? 'Untitled bug' : 'Untitled task'), type: wf.type, wf: wf.id, stage: orderedStages(wf)[0].id, assignee: d.who, reporter: d.owner || it.owner || d.who, pri: bug ? SEV[d.severity] : d.pri, severity: bug ? d.severity : null, est: d.est, due: d.due, bug: bug, parent: bug ? d.parent : null, desc: d.desc, acceptance: d.acceptance, tech: d.tech, overview: d.overview, blockedBy: d.blockedBy };
          jsend('POST', '/api/act/tasks', payload).then(function (r) { close(); reload(function () { if (r && r.task) { ACT.open = r.task.id; if (!bug) ACT.board = wf.id; } repaint(); }); U.toast((r && r.task ? r.task.id : 'Task') + ' created', { kind: 'success' }); });
        });
      }
    });
  }

  function subtaskModal(it, parent) {
    var d = { title: '', desc: '' };
    U.modal({ eyebrow: 'ACT · NEW SUB-TASK', title: 'Add a sub-task',
      body: '<div class="ax-form"><div class="ax-f"><span class="ax-k">Heading</span><input class="input" data-st-title placeholder="What needs doing?"></div><div class="ax-f"><span class="ax-k">Description</span><textarea class="input ax-ta" data-st-desc placeholder="Add text…"></textarea></div></div>',
      foot: [U.el('<button class="btn btn--pill" data-close>Cancel</button>'), U.el('<button class="btn btn--accent btn--pill" data-create>' + icon('check', 13) + 'Add sub-task</button>')],
      onMount: function (node, close) {
        node.style.width = '520px'; var tf = U.$('[data-st-title]', node); if (tf) tf.focus();
        U.$('[data-create]', node).addEventListener('click', function () {
          var wf = wfOf(parent), title = (U.$('[data-st-title]', node).value || '').trim() || 'New sub-task', desc = U.$('[data-st-desc]', node).value || '';
          jsend('POST', '/api/act/tasks', { ini: it.id, title: title, type: wf.type, wf: wf.id, stage: orderedStages(wf)[0].id, assignee: ME, reporter: ME, pri: parent.pri, est: 4, parent: parent.id, sub: true, desc: desc })
            .then(function (r) { close(); reload(function () { if (r && r.task) ACT.open = r.task.id; repaint(); }); U.toast((r && r.task ? r.task.id : 'Sub-task') + ' created — visible to all', { kind: 'accent' }); });
        });
      }
    });
  }

  /* ============================== WORKFLOW MANAGER (product-scoped, client) ============================== */
  function flowDiagram(wf) {
    var stages = wf.stages; if (!stages.length) return '<div class="ax-fd-empty faint">No states yet</div>';
    var rank = wfRanks(wf), cols = {};
    stages.forEach(function (s) { var r = rank[s.id] || 0; (cols[r] = cols[r] || []).push(s); });
    var ranks = Object.keys(cols).map(Number).sort(function (a, b) { return a - b; });
    var NW = 120, NH = 30, GX = 44, GY = 13, pos = {}, maxRows = 0, id = 'axfd' + (WID++);
    ranks.forEach(function (r, ci) { cols[r].forEach(function (s, ri) { pos[s.id] = { x: ci * (NW + GX), y: ri * (NH + GY) }; }); maxRows = Math.max(maxRows, cols[r].length); });
    var W = ranks.length * (NW + GX) - GX, H = Math.max(NH, maxRows * (NH + GY) - GY), lines = '';
    stages.forEach(function (s) { (s.next || []).forEach(function (n) { var a = pos[s.id], b = pos[n]; if (!a || !b) return; var x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x - 1, y2 = b.y + NH / 2, mx = (x1 + x2) / 2; lines += '<path d="M' + x1 + ' ' + y1 + ' C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2 + '" class="ax-fd-arrow" marker-end="url(#' + id + ')"/>'; }); });
    var nodes = stages.map(function (s) { var p = pos[s.id]; return '<g transform="translate(' + p.x + ',' + p.y + ')"><rect class="ax-fd-node" width="' + NW + '" height="' + NH + '"/><circle cx="12" cy="' + (NH / 2) + '" r="4" fill="' + CAT[s.cat] + '"/><text x="23" y="' + (NH / 2 + 3.6) + '" class="ax-fd-tx">' + esc(clip(s.name, 14)) + '</text></g>'; }).join('');
    return '<svg class="ax-fd" viewBox="-1 -1 ' + (W + 3) + ' ' + (H + 3) + '" width="' + (W + 2) + '" height="' + (H + 2) + '"><defs><marker id="' + id + '" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8z" class="ax-fd-head"/></marker></defs>' + lines + nodes + '</svg>';
  }
  function wfmBody(product) {
    var arr = wfsFor(product);
    return '<p class="ax-wfm__intro">Workflows for <b class="strong">' + esc(product) + '</b> — every initiative in this product runs on them. Rename a state inline, recolor its dot, and use <b>+ Add state</b> / <b>New workflow</b> below.</p>' +
      '<div class="ax-wfm-list">' + arr.map(function (wf) {
        var used = tasksUsingWf(wf.id);
        return '<div class="ax-wfm-row"><div class="ax-wfm-row__h"><span class="ax-wfm-ic">' + icon(wf.icon || 'node', 16) + '</span><input class="ax-wfm-name" data-wf-name="' + wf.id + '" value="' + esc(wf.name) + '">' +
          '<span class="ax-wfm-type">' + ['tech', 'design', 'nontech', 'bug', 'custom'].map(function (tk) { return '<button class="' + (wf.type === tk ? 'is-on' : '') + '" data-wf-type="' + wf.id + '" data-type="' + tk + '">' + TYPE[tk].short + '</button>'; }).join('') + '</span>' +
          '<span class="faint mono" style="font-size:10px;white-space:nowrap">' + used + ' task' + (used === 1 ? '' : 's') + '</span>' +
          '<span class="ax-wfm-row__acts"><button class="btn btn--icon btn--ghost btn--sm" data-wf-dup="' + wf.id + '" title="Duplicate">' + icon('copy', 13) + '</button><button class="btn btn--icon btn--ghost btn--sm" data-wf-del="' + wf.id + '" title="Delete">' + icon('trash', 13) + '</button></span></div>' +
          '<div class="ax-wfm-stages">' + wf.stages.map(function (s) { return '<span class="ax-wfm-stg"><button class="ax-wfm-stg__dot" data-sdot="' + wf.id + '|' + s.id + '" style="background:' + CAT[s.cat] + '"></button><input class="ax-wfm-stg__n" data-sname="' + wf.id + '|' + s.id + '" value="' + esc(s.name) + '"><button class="ax-wfm-stg__x" data-sdel="' + wf.id + '|' + s.id + '">' + icon('x', 10) + '</button></span>'; }).join('') + '<button class="ax-wfm-addstg" data-saddstg="' + wf.id + '">' + icon('plus', 11) + 'Add state</button></div>' +
        '</div>';
      }).join('') + '</div>' +
      '<div class="ax-wfm-foot"><button class="btn btn--sm" data-wf-tpl>' + icon('plus', 13) + 'Add from template' + icon('chevDown', 10) + '</button><button class="btn btn--sm" data-wf-new>' + icon('plus', 13) + 'New workflow</button></div>';
  }
  w.actWorkflowEditor = function (host, product, onChange) {
    product = product || '_';
    var arr = wfsFor(product);
    function wfg(id) { return arr.find(function (x) { return x.id === id; }); }
    function commit() { host.innerHTML = wfmBody(product); wire(); if (onChange) onChange(); }
    function wire() {
      U.$$('[data-wf-name]', host).forEach(function (inp) { inp.addEventListener('change', function () { var wf = wfg(this.getAttribute('data-wf-name')); if (wf) { wf.name = this.value.trim() || wf.name; commit(); } }); });
      U.$$('[data-wf-type]', host).forEach(function (b) { b.addEventListener('click', function () { var wf = wfg(this.getAttribute('data-wf-type')); if (wf) { wf.type = this.getAttribute('data-type'); commit(); } }); });
      U.$$('[data-sname]', host).forEach(function (inp) { inp.addEventListener('change', function () { var q = this.getAttribute('data-sname').split('|'), wf = wfg(q[0]); if (wf) { var s = wf.stages.find(function (x) { return x.id === q[1]; }); if (s) { s.name = this.value.trim() || s.name; if (onChange) onChange(); } } }); });
      U.$$('[data-sdot]', host).forEach(function (b) { b.addEventListener('click', function () { var q = this.getAttribute('data-sdot').split('|'), wf = wfg(q[0]), s = wf && wf.stages.find(function (x) { return x.id === q[1]; }); if (!s) return; U.menu(this, ['todo', 'active', 'done'].map(function (cc) { return { label: cc.charAt(0).toUpperCase() + cc.slice(1), dot: CAT[cc], selected: s.cat === cc, onClick: function () { s.cat = cc; commit(); } }; })); }); });
      U.$$('[data-sdel]', host).forEach(function (b) { b.addEventListener('click', function () { var q = this.getAttribute('data-sdel').split('|'), wf = wfg(q[0]); if (!wf) return; if (wf.stages.length <= 2) { U.toast('A workflow needs at least 2 states'); return; } var idx = wf.stages.findIndex(function (x) { return x.id === q[1]; }); wf.stages.forEach(function (x) { x.next = (x.next || []).filter(function (n) { return n !== q[1]; }); }); wf.stages.splice(idx, 1); relink(wf); commit(); }); });
      U.$$('[data-saddstg]', host).forEach(function (b) { b.addEventListener('click', function () { var wf = wfg(this.getAttribute('data-saddstg')); if (!wf) return; var ns = stg(newSid(), 'New state', 'active'); wf.stages.splice(wf.stages.length - 1, 0, ns); relink(wf); commit(); }); });
      U.$$('[data-wf-dup]', host).forEach(function (b) { b.addEventListener('click', function () { var wf = wfg(this.getAttribute('data-wf-dup')), map = {}; var copy = { id: newWfId(), name: wf.name + ' copy', type: wf.type, icon: wf.icon, desc: wf.desc, stages: wf.stages.map(function (s) { var ns = stg(newSid(), s.name, s.cat); map[s.id] = ns.id; return ns; }) }; copy.stages.forEach(function (ns, i) { ns.next = (wf.stages[i].next || []).map(function (n) { return map[n]; }).filter(Boolean); }); arr.push(copy); commit(); }); });
      U.$$('[data-wf-del]', host).forEach(function (b) { b.addEventListener('click', function () { var id = this.getAttribute('data-wf-del'); if (arr.length <= 1) { U.toast('Keep at least one workflow'); return; } var u = tasksUsingWf(id); if (u) { U.toast(u + ' task' + (u === 1 ? '' : 's') + ' use this — move them first', { kind: 'danger' }); return; } var i = arr.findIndex(function (x) { return x.id === id; }); arr.splice(i, 1); commit(); }); });
      var tpl = U.$('[data-wf-tpl]', host); if (tpl) tpl.addEventListener('click', function () { U.menu(this, templateLibrary().map(function (tp) { return { label: tp.name, sub: (TYPE[tp.type] || TYPE.custom).short, icon: tp.icon, onClick: function () { addFrom(tp); commit(); U.toast(tp.name + ' added', { kind: 'success' }); } }; })); });
      var nb = U.$('[data-wf-new]', host); if (nb) nb.addEventListener('click', function () { var a = stg(newSid(), 'To Do', 'todo'), b2 = stg(newSid(), 'In Progress', 'active'), c = stg(newSid(), 'Done', 'done'); a.next = [b2.id]; b2.next = [c.id]; arr.push({ id: newWfId(), name: 'Custom workflow', type: 'custom', icon: 'node', desc: 'A custom flow.', stages: [a, b2, c] }); commit(); });
    }
    function relink(wf) { lin(wf.stages); }
    function addFrom(tp) { var map = {}, nw = { id: newWfId(), name: tp.name, type: tp.type, icon: tp.icon, desc: tp.desc, stages: tp.stages.map(function (s) { var ns = stg(newSid(), s.name, s.cat); map[s.id] = ns.id; return ns; }) }; nw.stages.forEach(function (ns, i) { ns.next = (tp.stages[i].next || []).map(function (n) { return map[n]; }).filter(Boolean); }); arr.push(nw); }
    commit();
  };
  function workflowManager(product, onChange) {
    U.modal({ eyebrow: 'PRODUCT · WORKFLOWS', title: 'Workflows · ' + (product || '_'), body: '<div data-wfm></div>',
      foot: [U.el('<button class="btn btn--accent btn--pill" data-close>Done</button>')],
      onMount: function (node) { node.style.width = '760px'; node.style.maxWidth = '95vw'; w.actWorkflowEditor(U.$('[data-wfm]', node), product, onChange); }
    });
  }

  /* ============================== CROSS-VIEW EXPORTS ============================== */
  /* calendar bridge — Act time blocks, exposed as calendar events so scheduled
     work shows on the app Calendar (and each person's lane). Rebuilt per-ini on load. */
  var BRIDGE = {};
  function pad2(n) { n = Math.floor(n); return (n < 10 ? '0' : '') + n; }
  function isoDT(date, hourFloat) { var h = Math.max(0, Math.min(23.983, hourFloat)); return date + 'T' + pad2(h) + ':' + pad2(Math.round((h - Math.floor(h)) * 60)) + ':00'; }
  function rebuildBridge(ini, s) {
    var product = (S.getInitiative(ini) || {}).product || '_';
    BRIDGE[ini] = (s.allocations || []).map(function (a) {
      var t = (s.tasks || []).find(function (x) { return x.id === a.taskId; });
      var ty = t ? ((wfsFor(product).find(function (w0) { return w0.id === t.wf; }) || {}).type || 'custom') : 'custom';
      return { id: 'ax-' + a.id, taskId: a.taskId, personId: a.personId, ini: ini, date: a.date, startHour: (a.startHour != null ? a.startHour : 9), hours: a.hours, title: 'Act · ' + (t ? t.id + ' ' + clip(t.title, 28) : a.taskId), color: (TYPE[ty] || TYPE.custom).color };
    });
  }
  w.ActBridge = {
    blocks: function () { var out = []; Object.keys(BRIDGE).forEach(function (k) { out = out.concat(BRIDGE[k]); }); return out; },
    calendarEvents: function () {
      return w.ActBridge.blocks().map(function (e) {
        return { id: e.id, title: e.title, start: isoDT(e.date, e.startHour), end: isoDT(e.date, e.startHour + (+e.hours || 1)), color: e.color, busy: true, _act: true, _actTask: e.taskId, _actIni: e.ini,
          organizer: { id: e.personId === 'al' ? 'me' : e.personId, name: memName(e.personId), email: '' }, guests: [], rsvps: {}, description: 'Scheduled in the Act board — manage it there.' };
      });
    }
  };

  w.openInitiativeAt = function (id, phase) { if (w.setInitiativePhase) w.setInitiativePhase(id, phase); location.hash = '#/initiatives/' + id; };

  w.openInitiativeTicket = function (iniId, seed) {
    var it = S.getInitiative(iniId); if (!it || !seed) return false;
    CUR.ini = iniId; CUR.product = it.product || '_';
    function go(task) { ACT.open = task.id; ACT.board = task.wf; if (w.setInitiativePhase) w.setInitiativePhase(iniId, 'Act'); if (location.hash === '#/initiatives/' + iniId) { repaint(); } else location.hash = '#/initiatives/' + iniId; }
    var type = seed.type || 'tech', wf = wfsFor(it.product || '_').find(function (w0) { return w0.type === type; }) || wfsFor(it.product || '_')[0];
    var ord = orderedStages(wf), stage = (ord[Math.max(0, Math.min(seed.si || 0, ord.length - 1))] || ord[0]).id;
    var payload = { ini: iniId, id: seed.id, seedKey: seed.seedKey || seed.id, title: seed.title, type: wf.type, wf: wf.id, stage: stage, assignee: seed.who || null, reporter: seed.rep || seed.who || null, pri: seed.pri || 'P3', est: seed.est || 8, due: seed.due || null, desc: seed.desc || '', acceptance: seed.acceptance || '', tech: seed.tech || '', bug: type === 'bug', severity: type === 'bug' ? (seed.severity || 'S2') : null };
    function ensure() { jsend('POST', '/api/act/tasks/ensure', payload).then(function (r) { load(iniId, it.product, function () { if (r && r.task) go(r.task); }); }); }
    if (CACHE[iniId]) ensure(); else load(iniId, it.product, ensure);
    return true;
  };

  /* product-page hooks (Products → Workflows tab) */
  w.actWorkflowsHtml = function (product) { var arr = wfsFor(product); return '<div class="ax-pwf-list">' + arr.map(function (wf) { return '<div class="ax-pwf-card"><div class="ax-pwf-card__h"><span class="ax-wfm-ic">' + icon(wf.icon || 'node', 15) + '</span><span class="ax-pwf-card__n">' + esc(wf.name) + '</span>' + typeChip(wf.type) + '<span class="grow"></span><span class="faint mono" style="font-size:10px">' + wf.stages.length + ' states</span></div><div class="ax-pwf-card__d">' + flowDiagram(wf) + '</div></div>'; }).join('') + '</div>'; };
  w.actWorkflowCount = function (product) { return wfsFor(product).length; };
  w.openProductWorkflows = function (product, onChange) { workflowManager(product, onChange); };
  w.actWorkflowTemplates = function (host, product, onChange) {
    product = product || '_'; var arr = wfsFor(product), TPL = templateLibrary();
    function add(tp) { var map = {}, nw = { id: newWfId(), name: tp.name, type: tp.type, icon: tp.icon, desc: tp.desc, stages: tp.stages.map(function (s) { var ns = stg(newSid(), s.name, s.cat); map[s.id] = ns.id; return ns; }) }; nw.stages.forEach(function (ns, i) { ns.next = (tp.stages[i].next || []).map(function (n) { return map[n]; }).filter(Boolean); }); arr.push(nw); U.toast(tp.name + ' added to ' + product, { kind: 'success' }); if (onChange) onChange(); }
    host.innerHTML = '<p class="ax-wfm__intro">Starter workflows you can drop into <b class="strong">' + esc(product) + '</b> — each is copied in as a fully editable flow.</p>' +
      '<div class="ax-pwf-list">' + TPL.map(function (tp, i) { return '<div class="ax-pwf-card"><div class="ax-pwf-card__h"><span class="ax-wfm-ic">' + icon(tp.icon || 'node', 15) + '</span><span class="ax-pwf-card__n">' + esc(tp.name) + '</span>' + typeChip(tp.type) + '<span class="grow"></span><button class="btn btn--sm" data-tpl-add="' + i + '">' + icon('plus', 12) + 'Add</button></div><p class="faint" style="font-size:var(--t-xs);margin:8px 0 2px;line-height:1.5">' + esc(tp.desc) + '</p><div class="ax-pwf-card__d">' + flowDiagram(tp) + '</div></div>'; }).join('') + '</div>';
    U.$$('[data-tpl-add]', host).forEach(function (b) { b.addEventListener('click', function () { add(TPL[+this.getAttribute('data-tpl-add')]); }); });
  };
  w.actWorkflowOfficial = function (host, product, onChange) {
    product = product || '_'; var arr = wfsFor(product), LIB = officialWorkflows(), company = (S.state && S.state.workspace) || 'your company';
    function add(tp) { var map = {}, nw = { id: newWfId(), name: tp.name, type: tp.type, icon: tp.icon, desc: tp.desc, stages: tp.stages.map(function (s) { var ns = stg(newSid(), s.name, s.cat); map[s.id] = ns.id; return ns; }) }; nw.stages.forEach(function (ns, i) { ns.next = (tp.stages[i].next || []).map(function (n) { return map[n]; }).filter(Boolean); }); arr.push(nw); U.toast(tp.name + ' adopted in ' + product, { kind: 'success' }); if (onChange) onChange(); }
    host.innerHTML = '<p class="ax-wfm__intro">Workflows <b class="strong">officially published by ' + esc(company) + '</b> — vetted, company-standard flows any team can adopt. Add one and it becomes a fully editable copy.</p>' +
      '<div class="ax-pwf-list">' + LIB.map(function (tp, i) { return '<div class="ax-pwf-card ax-pwf-card--official"><div class="ax-pwf-card__h"><span class="ax-wfm-ic">' + icon(tp.icon || 'node', 15) + '</span><span class="ax-pwf-card__n">' + esc(tp.name) + '</span><span class="ax-wfo-badge">' + icon('check', 10) + 'Official</span><span class="grow"></span><button class="btn btn--sm" data-off-add="' + i + '">' + icon('plus', 12) + 'Use</button></div><p class="faint" style="font-size:var(--t-xs);margin:8px 0 2px;line-height:1.5">' + esc(tp.desc) + '</p><div class="ax-pwf-card__d">' + flowDiagram(tp) + '</div></div>'; }).join('') + '</div>';
    U.$$('[data-off-add]', host).forEach(function (b) { b.addEventListener('click', function () { add(LIB[+this.getAttribute('data-off-add')]); }); });
  };
})(window);
