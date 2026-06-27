/* ============================================================================
   MY TASKS — the real per-person queue, ACROSS every initiative.
   A person owns ONE ranked queue spanning all their initiatives. The engine lays
   it on the calendar; a task is feasible if it finishes before ITS initiative's
   deadline. Bugs auto-insert at the top (no negotiation). "AI best rank" reorders
   (earliest-deadline-first) to land the most INITIATIVE deadlines on time.
   ========================================================================== */
(function (w) {
  var U = w.UI, S = w.Store, esc = U.esc;
  var TS = { person: 'al', ini: '' };  /* person is fixed to the signed-in account (Alberto Ruiz) — this is MY tasks, not everyone's */

  /* ---- calendar (mirrors the Act engine) ---- */
  var HPD = 6, TODAY = 8, WK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var OOO = { pk: [10] }, FEST = [16];
  function isWknd(d) { var m = ((d % 7) + 7) % 7; return m === 5 || m === 6; }
  function nonWork(d, who) { return isWknd(d) || FEST.indexOf(d) > -1 || ((OOO[who] || []).indexOf(d) > -1); }
  function nextWork(d, who) { var x = d, g = 0; while (nonWork(x, who) && g++ < 160) x++; return x; }
  function wdays(h) { return Math.max(1, Math.ceil((h || 12) / HPD)); }
  function layEnd(start, n, who) { var day = start, placed = 0, g = 0; while (placed < n && g++ < 400) { if (!nonWork(day, who)) placed++; day++; } return day; }
  function dayLabel(d) { return WK[((d % 7) + 7) % 7] + ' · D' + d; }
  function mem(id) { return S.member(id) || { name: id, role: '' }; }

  /* ---- cross-initiative task pool (4 initiatives, distinct deadlines) ---- */
  /* `id` points each fabricated bucket at the matching REAL initiative so a task row opens its actual Act board */
  var INIS = { A: { name: 'Promo-code failures', code: 'INI-1', deadline: 20, id: 'i1' }, B: { name: 'Checkout latency', code: 'INI-2', deadline: 15, id: 'i4' }, C: { name: 'Mobile onboarding', code: 'INI-3', deadline: 24, id: 'i2' }, D: { name: 'Billing migration', code: 'INI-4', deadline: 18, id: 'i3' } };
  var POOL;
  function pool() {
    if (POOL) return POOL;
    function t(id, name, ini, who, devH, rank, o) { o = o || {}; return { id: id, name: name, ini: ini, deadline: INIS[ini].deadline, who: who, devH: devH, rank: rank, status: o.status || 'To Do', bug: !!o.bug, flow: o.flow || 'tech' }; }
    POOL = [
      /* Alberto — the current user, spread across A/C/D */
      t('A-2', 'Pre-warm validator pool', 'A', 'al', 24, 1, { status: 'In Progress' }),
      t('C-1', 'Onboarding skip-logic', 'C', 'al', 18, 2),
      t('D-3', 'Invoice backfill job', 'D', 'al', 16, 3),
      t('B-9', 'Regression: tax rounding', 'B', 'al', 8, 0, { bug: true }),
      t('A-7', 'Migration changelog', 'A', 'al', 12, 4, { flow: 'nontech' }),
      /* Nadia */
      t('A-1', 'Edge cache for coupons', 'A', 'ng', 18, 1, { status: 'Verifying' }),
      t('A-3', 'Async tax recompute', 'A', 'ng', 30, 2),
      t('B-2', 'Query plan rewrite', 'B', 'ng', 20, 3),
      /* Sofia */
      t('A-4', 'Mobile token persistence', 'A', 'sl', 20, 1),
      t('C-2', 'Push-permission primer', 'C', 'sl', 14, 2),
      /* James */
      t('B-1', 'Connection pool tuning', 'B', 'jm', 12, 1, { status: 'In Progress' }),
      t('A-5', 'Load test @ 4x burst', 'A', 'jm', 12, 2),
      t('A-8', 'Rollout dashboards', 'A', 'jm', 16, 3),
      /* Priya */
      t('A-6', 'Migration guide', 'A', 'pk', 24, 1, { status: 'In Progress', flow: 'nontech' }),
      t('C-3', 'Confirmation polish', 'C', 'pk', 10, 2, { flow: 'design' }),
      t('D-1', 'Billing UI states', 'D', 'pk', 18, 3, { flow: 'design' }),
      /* Derek */
      t('D-2', 'Dunning emails', 'D', 'dh', 14, 1),
      t('B-3', 'Cache invalidation', 'B', 'dh', 10, 2)
    ];
    return POOL;
  }
  function schedule(person) {
    var q = pool().filter(function (t) { return t.who === person && t.status !== 'Done'; }).slice();
    q.sort(function (a, b) { return ((a.bug ? 0 : 1) - (b.bug ? 0 : 1)) || (a.rank - b.rank) || (a.id > b.id ? 1 : -1); });
    var cursor = nextWork(TODAY, person);
    q.forEach(function (t) { var start = nextWork(cursor, person); var end = layEnd(start, wdays(t.devH), person); t._start = start; t._end = end; t._feasible = end <= t.deadline; t._late = Math.max(0, end - t.deadline); cursor = end; });
    return q;
  }
  function aiRank(person) {
    var q = pool().filter(function (t) { return t.who === person && t.status !== 'Done' && !t.bug; });
    q.slice().sort(function (a, b) { return (a.deadline - b.deadline) || (a.id > b.id ? 1 : -1); }).forEach(function (t, i) { t.rank = i + 1; });
  }
  function rerank(person, id, dir) {
    var q = schedule(person).filter(function (t) { return !t.bug; });
    var t = q.find(function (x) { return x.id === id; }); if (!t) return;
    var i = q.indexOf(t), j = i + dir; if (j < 0 || j >= q.length) return;
    var other = q[j], r = t.rank; t.rank = other.rank; other.rank = r; if (t.rank === other.rank) other.rank += dir;
  }
  /* how many initiatives have ALL of this person's tasks landing on time */
  function iniVerdict(person) {
    var q = schedule(person), byIni = {};
    q.forEach(function (t) { (byIni[t.ini] = byIni[t.ini] || []).push(t); });
    var total = Object.keys(byIni).length, ok = 0;
    Object.keys(byIni).forEach(function (k) { if (byIni[k].every(function (t) { return t._feasible; })) ok++; });
    return { total: total, ok: ok, risk: q.filter(function (t) { return !t._feasible; }).length, count: q.length };
  }

  /* ---- render ---- */
  function kpi(label, val, tone) {
    return '<div class="kpi"><span class="kpi__l">' + label + '</span><span class="kpi__v"' + (tone ? ' style="color:' + tone + '"' : '') + '>' + val + '</span></div>';
  }
  function render(root) {
    var qAll = schedule(TS.person), v = iniVerdict(TS.person), m = mem(TS.person);
    var q = TS.ini ? qAll.filter(function (t) { return t.ini === TS.ini; }) : qAll;
    var onTime = qAll.filter(function (t) { return t._feasible; }).length;
    root.innerHTML =
      '<div class="view__pad view__pad--wide fade-in">' +
        '<div class="phead"><div class="phead__title"><div class="eyebrow">PER-PERSON QUEUE · ALL INITIATIVES</div><h1>My tasks</h1>' +
          '<div class="phead__sub">' + U.avatar(m.name, { cls: 'avatar--sm' }) + '<span class="strong">' + esc(m.name) + '</span><span>·</span><span class="num">' + v.count + '</span><span>tasks across</span><span class="num">' + v.total + '</span><span>initiatives</span></div></div>' +
          '<div class="row gap2"><button class="btn btn--sm btn--accent" data-airank>' + w.icon('bolt', 13) + 'AI best rank</button></div>' +
        '</div>' +
        '<div class="kpis" style="margin-top:4px">' +
          kpi('Open tasks', v.count) +
          kpi('Land on time', onTime) +
          kpi('At risk', v.risk, v.risk ? 'var(--danger)' : '') +
          kpi('Initiatives on track', v.ok + '<span class="faint" style="font-size:18px;letter-spacing:0"> / ' + v.total + '</span>') +
        '</div>' +
        (v.risk
          ? '<div class="tqx-note tqx-note--bad" style="margin-top:18px">' + w.icon('flag', 14) + '<span><b>' + v.risk + ' task' + (v.risk > 1 ? 's' : '') + ' miss their initiative deadline.</b> ' + v.ok + ' of ' + v.total + ' initiatives still fully on track — <span class="mono">AI best rank</span> reorders to land the most.</span></div>'
          : '<div class="tqx-note tqx-note--ok" style="margin-top:18px">' + w.icon('check', 14) + '<span><b>All ' + v.count + ' tasks land on time</b> — every initiative deadline met.</span></div>') +
        '<table class="tbl taskq" style="margin-top:16px">' +
          '<thead><tr><th class="tqx-rkcell">#</th><th>Task</th><th style="width:184px">Initiative · deadline</th><th style="width:140px">Scheduled</th><th style="width:124px;text-align:right">Lands</th></tr></thead>' +
          '<tbody>' + q.map(function (t) { return taskRow(t, qAll.indexOf(t), qAll.length); }).join('') + '</tbody>' +
        '</table>' +
        '<p class="faint" style="font-size:var(--t-xs);margin-top:14px">This is ' + esc(m.name.split(' ')[0]) + '’s real queue across every initiative — hover a row and reorder with ▲▼ to see the trade-off, or let <b>AI best rank</b> sequence it to hit the most initiative deadlines. Bugs (flagged) auto-pin to the top — no negotiation.</p>' +
      '</div>';
    wire(root);
  }
  function taskRow(t, i, n) {
    var ini = INIS[t.ini];
    var cls = t.bug ? 'is-bug' : (t._feasible ? '' : 'is-late');
    return '<tr class="' + cls + '" data-trow="' + t.id + '">' +
      '<td class="tqx-rkcell"><div class="tqx-rk">' +
        (t.bug
          ? '<span class="tqx-flag">' + w.icon('flag', 13) + '</span>'
          : '<span class="tqx-rk__n">' + (i + 1) + '</span><span class="tqx-mv"><button class="tqx-mvb" data-tup="' + t.id + '" ' + (i <= 1 ? 'disabled' : '') + '>▲</button><button class="tqx-mvb" data-tdn="' + t.id + '" ' + (i === n - 1 ? 'disabled' : '') + '>▼</button></span>') +
      '</div></td>' +
      '<td><div class="tqx-task"><span class="tqx-id">' + t.id + '</span><span class="tqx-nm">' + esc(t.name) + '</span><span class="tqx-flow">' + t.flow + '</span></div></td>' +
      '<td><span class="tqx-ini"><span class="chip chip--mono">' + ini.code + '</span><span class="mono faint" style="font-size:10.5px">D' + ini.deadline + '</span></span></td>' +
      '<td><span class="tqx-sch">D' + t._start + ' → D' + t._end + '</span></td>' +
      '<td style="text-align:right"><span class="tqx-v tqx-v--' + (t._feasible ? 'ok' : 'bad') + '"><span class="tqx-v__dot"></span>' + (t._feasible ? 'On time' : '+' + t._late + 'd late') + '</span></td>' +
    '</tr>';
  }
  function wire(root) {
    U.$('[data-airank]', root) && U.$('[data-airank]', root).addEventListener('click', function () { aiRank(TS.person); var v = iniVerdict(TS.person); render(root); U.toast(v.risk ? 'AI best rank · ' + v.ok + '/' + v.total + ' initiatives on track (min total slip)' : 'AI best rank · all initiatives on time', { kind: v.risk ? 'accent' : 'success' }); });
    U.$$('[data-tup]', root).forEach(function (b) { b.addEventListener('click', function () { rerank(TS.person, this.getAttribute('data-tup'), -1); render(root); }); });
    U.$$('[data-tdn]', root).forEach(function (b) { b.addEventListener('click', function () { rerank(TS.person, this.getAttribute('data-tdn'), 1); render(root); }); });
    U.$$('[data-trow]', root).forEach(function (r) { r.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      var id = this.getAttribute('data-trow');
      var t = pool().find(function (x) { return x.id === id; });
      var ini = t && INIS[t.ini];
      if (ini && ini.id && w.openInitiativeAt) { w.openInitiativeAt(ini.id, 'Act'); }
      else { U.toast(id + ' — open in its initiative’s Act board', { kind: 'accent' }); }
    }); });
  }

  /* ---- contextual subnav = people switcher ---- */
  w.SUBNAV = w.SUBNAV || {};
  w.SUBNAV.tasks = function (el) {
    var qAll = schedule(TS.person), inis = {}; qAll.forEach(function (t) { inis[t.ini] = (inis[t.ini] || 0) + 1; });
    function item(k, label, n, active) { return '<div class="subitem ' + (active ? 'subitem--active' : '') + '" data-tini="' + k + '"><span class="subitem__icon">' + w.icon('star', 16) + '</span><span class="subitem__main"><span class="subitem__t">' + esc(label) + '</span></span>' + (n != null ? '<span class="badge">' + n + '</span>' : '') + '</div>'; }
    el.innerHTML = U.subnavShell({
      sub: 'MINE', title: mem(TS.person).name.split(' ')[0] + '\u2019s tasks',
      body: '<div class="subnav__group">By initiative</div>' + item('', 'All initiatives', qAll.length, TS.ini === '') + Object.keys(inis).sort().map(function (k) { return item(k, INIS[k].name, inis[k], TS.ini === k); }).join('')
    });
    U.$$('[data-tini]', el).forEach(function (b) { b.addEventListener('click', function () { TS.ini = this.getAttribute('data-tini'); w.ATMOS_REMOUNT(); }); });
  };

  w.VIEWS = w.VIEWS || {};
  w.VIEWS.tasks = function (root) { render(root); };
})(window);
