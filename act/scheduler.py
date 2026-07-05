"""act.scheduler — the SELF-COMPUTING GANTT engine (pure, deterministic, no LLM).

Differentiator #2. Turns (dev_hours + dependencies + working-calendar + per-person workload + OOO/festival)
into start/end dates AND a COLOR-STATE per bar. Same inputs → same output.

Color-state machine (every color is a state; every slip names its cause):
  green   trailing  — early finish/start
  red     trailing  — overrun / extended hours / regression bounce (grows right; dependents slide)
  blue              — slip window (expected vs real start)
  red_blocked  lead — waiting on a blocker (names blocker+owner; CLEARS on unblock)
  red_contention lead — assignee stuck on another task (names the tickets; PERMANENT/sticky)
  split             — blocked + contention at once → two vertical stripes
  orange            — OOO / weekend / festival (pushes remaining hours forward)

Pure module: no DB. act/api_routes.py reads tasks via store, calls schedule(), persists the result.
"""
import os
from datetime import datetime, timedelta, time, date

WORK_DAY_HOURS = int(os.environ.get("ACT_WORK_DAY_HOURS", "8"))
WORK_START_MIN = int(os.environ.get("ACT_WORK_START_MIN", "540"))   # 09:00
WORK_END_MIN = WORK_START_MIN + WORK_DAY_HOURS * 60                  # 17:00
RUNNING = {"in_progress", "in_review", "merged", "verifying"}


# ── datetime helpers (timezone-naive UTC, matching the stored "%Y-%m-%dT%H:%M:%S") ──
def _parse(s):
    if isinstance(s, datetime):
        return s
    if not s or not isinstance(s, str):
        return None
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[:19] if "T" in s or " " in s else s[:10], fmt)
        except ValueError:
            continue
    return None


def _fmt(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S") if isinstance(dt, datetime) else ""


def _now_dt():
    return datetime.utcnow().replace(microsecond=0)


def _work_start_on(d):
    return datetime.combine(d, time(WORK_START_MIN // 60, WORK_START_MIN % 60))


def _work_end_on(d):
    return datetime.combine(d, time(WORK_END_MIN // 60, WORK_END_MIN % 60))


def _next_working_start(dt):
    """The first working minute at or after dt (skips weekends + before-09:00 / after-17:00)."""
    cur = dt
    guard = 0
    while guard < 4000:
        guard += 1
        d = cur.date()
        if cur.weekday() >= 5:                       # Sat/Sun → Monday 09:00
            cur = _work_start_on(d + timedelta(days=1)); continue
        ws, we = _work_start_on(d), _work_end_on(d)
        if cur < ws:
            return ws
        if cur >= we:
            cur = _work_start_on(d + timedelta(days=1)); continue
        return cur
    return cur


def advance_hours(start_dt, hours, busy):
    """Place `hours` of work starting at start_dt across working windows (09:00-17:00, Mon-Fri), skipping
    weekends + the person's `busy` intervals [(start,end,kind)]. Returns (end_dt, skipped_spans) where each
    skipped span is (gap_start, gap_end, kind∈{weekend,ooo,festival,off_hours}). Calendar pushes (weekend /
    ooo / festival) drive the ORANGE bar segment."""
    remaining = max(0.0, float(hours or 0)) * 60.0     # minutes
    if remaining <= 0:
        st = _next_working_start(start_dt)
        return st, []
    cur = _next_working_start(start_dt)
    end = cur
    skipped = []
    safety = 0
    while remaining > 0 and safety < 4000:
        safety += 1
        d = cur.date()
        if cur.weekday() >= 5:
            nxt = _next_working_start(_work_start_on(d + timedelta(days=1)))
            skipped.append((cur, nxt, "weekend")); cur = nxt; continue
        ws, we = _work_start_on(d), _work_end_on(d)
        seg_start = max(cur, ws)
        if seg_start >= we:
            cur = _next_working_start(_work_start_on(d + timedelta(days=1))); continue
        day_busy = sorted([(max(_parse(b[0]) or ws, ws), min(_parse(b[1]) or we, we), b[2])
                           for b in busy
                           if (_parse(b[1]) or we) > seg_start and (_parse(b[0]) or ws) < we],
                          key=lambda b: b[0])
        t = seg_start
        for (bs, be, bk) in day_busy:
            if bs > t:
                free = (bs - t).total_seconds() / 60.0
                take = min(free, remaining)
                t = t + timedelta(minutes=take); remaining -= take; end = t
                if remaining <= 0:
                    return end, skipped
            if be > t:
                skipped.append((max(t, bs), be, bk if bk in ("ooo", "festival") else "ooo"))
                t = be
        if remaining > 0 and t < we:
            free = (we - t).total_seconds() / 60.0
            take = min(free, remaining)
            t = t + timedelta(minutes=take); remaining -= take; end = t
            if remaining <= 0:
                return end, skipped
        cur = _next_working_start(_work_start_on(d + timedelta(days=1)))
    return end, skipped


# ── task helpers ─────────────────────────────────────────────────────────────────
# done/running are detected via the CAT band (status_cat ∈ todo|active|done) so a custom workflow whose
# Done/active states have arbitrary ids works too; the literal built-in ids remain a fallback.
def _is_done(t):
    return t.get("status_cat") == "done" or t.get("status") == "done"


def _is_running(t):
    return t.get("status_cat") == "active" or t.get("status") in RUNNING


def _is_closed(t):
    return _is_done(t) or "canceled" in (t.get("cross_flags") or [])


def _eff_hours(t):
    dev = float(t.get("dev_hours") or 0)
    act = float(t.get("actual_hours") or 0)
    if _is_running(t):
        return max(dev, act)         # in-flight grows the bar when it overruns
    if _is_done(t) and act > 0:
        return act
    return dev


def topo_order(tasks):
    by_id = {t["id"]: t for t in tasks}
    indeg = {t["id"]: 0 for t in tasks}
    deps = {t["id"]: [d for d in (t.get("blocked_by") or []) if d in by_id and d != t["id"]] for t in tasks}
    for tid, ds in deps.items():
        indeg[tid] = len(ds)
    # Kahn, ties broken by position (stable, deterministic)
    ready = sorted([t["id"] for t in tasks if indeg[t["id"]] == 0],
                   key=lambda i: by_id[i].get("position") or 0)
    order, seen = [], set()
    while ready:
        cur = ready.pop(0)
        if cur in seen:
            continue
        seen.add(cur); order.append(cur)
        for t in tasks:
            if cur in deps.get(t["id"], []):
                indeg[t["id"]] -= 1
                if indeg[t["id"]] == 0 and t["id"] not in seen:
                    ready.append(t["id"])
        ready.sort(key=lambda i: by_id[i].get("position") or 0)
    # any cycle remainder → append in position order (the cycle's lowest-position edge is effectively dropped)
    for t in sorted(tasks, key=lambda x: x.get("position") or 0):
        if t["id"] not in seen:
            order.append(t["id"]); seen.add(t["id"])
    return order


def _tickets_running_at(person_id, at, by_id, exclude_id):
    out = []
    for t in by_id.values():
        if t["id"] == exclude_id:
            continue
        if (t.get("assignee") or {}).get("id") != person_id:
            continue
        s = t.get("sched") or {}
        ps, pe = _parse(s.get("planned_starts_at")), _parse(s.get("planned_ends_at"))
        if ps and pe and ps <= at < pe and not _is_closed(t):
            out.append(t)
    return out


def compute_color(t, est, end, dep_end, person_free, skipped, by_id):
    sched = t.setdefault("sched", {})
    stripes = []
    # 1. RED LEADING — BLOCKED (waiting). Re-derived each pass → CLEARS on unblock.
    open_blk = [by_id[d] for d in (t.get("blocked_by") or []) if d in by_id and not _is_closed(by_id[d])]
    if t.get("status") == "todo" and open_blk:
        b = open_blk[0]
        stripes.append(("red_blocked", {"kind": "blocked", "blocker_id": b["id"],
                                         "blocker_ref": b.get("task_ref"),
                                         "blocker_owner": (b.get("assignee") or {}).get("name") or "Unassigned"}))
    # 2. RED LEADING — CONTENTION. PERMANENT once seen (sticky persisted state).
    person_id = (t.get("assignee") or {}).get("id")
    contending = bool(person_id) and est > dep_end and person_free > dep_end and \
        abs((est - person_free).total_seconds()) < 60
    if contending and not sched.get("contention_seen"):
        eating = _tickets_running_at(person_id, est, by_id, t["id"])
        sched["contention_seen"] = {"refs": [x.get("task_ref") for x in eating],
                                    "ids": [x["id"] for x in eating], "at": _fmt(est)}
    if sched.get("contention_seen"):
        cs = sched["contention_seen"]
        stripes.append(("red_contention", {"kind": "contention",
                                            "tickets": cs.get("refs") or cs.get("ids") or []}))
    # 3. BLUE — slip window (expected vs real start)
    actual_start = _parse(sched.get("actual_start"))
    if actual_start and actual_start > est:
        stripes.append(("blue", {"kind": "slip", "expected": _fmt(est), "real": _fmt(actual_start)}))
    # 4. RED TRAILING — overrun / extended / regression bounce
    pre_cause = sched.get("cause") or {}
    is_regression = pre_cause.get("kind") == "regression"
    if (float(t.get("actual_hours") or 0) > float(t.get("dev_hours") or 0)) or is_regression:
        stripes.append(("red", {"kind": "regression" if is_regression else "overrun",
                                "child": pre_cause.get("child")}))
    # 5. GREEN TRAILING — early finish
    actual_end = _parse(sched.get("actual_end"))
    if _is_done(t) and actual_end and actual_end < end:
        stripes.append(("green", {"kind": "early"}))
    # 6. ORANGE — OOO / weekend / festival pushed remaining hours forward
    if any(k in ("ooo", "festival", "weekend") for (_, _, k) in skipped):
        spans = [{"from": _fmt(s), "to": _fmt(e), "kind": k}
                 for (s, e, k) in skipped if k in ("ooo", "festival", "weekend")]
        stripes.append(("orange", {"kind": "calendar", "spans": spans[:6]}))

    primary = next((s[1] for s in stripes if s[0] == "red" and s[1].get("kind") == "regression"),
                   stripes[0][1] if stripes else None)
    if not stripes:
        return ("neutral", None, None)
    if len(stripes) == 1:
        return (stripes[0][0], None, stripes[0][1])
    return ("split", [{"rule": s[0], "detail": s[1]} for s in stripes], primary)


def schedule(meta, tasks, people_busy=None):
    """The deterministic scheduler. `meta` = act_meta dict; `tasks` = the initiative's task docs (mutated in
    place — sched filled); `people_busy` = {person_id: [(start,end,kind)]} external calendar/OOO. Returns tasks."""
    people_busy = people_busy or {}
    box_start = _next_working_start(_parse((meta.get("timebox") or {}).get("start")) or _now_dt())
    by_id = {t["id"]: t for t in tasks}
    lane_free, lanes = {}, {}
    for tid in topo_order(tasks):
        t = by_id.get(tid)
        if not t:
            continue
        sched = t.setdefault("sched", {})
        person = t.get("assignee") or {}
        pid = person.get("id") or "__unassigned__"
        busy = people_busy.get(pid, [])
        dep_ends = [_parse((by_id[d].get("sched") or {}).get("planned_ends_at"))
                    for d in (t.get("blocked_by") or []) if d in by_id]
        dep_ends = [e for e in dep_ends if e]
        dep_end = max(dep_ends) if dep_ends else box_start
        person_free = lane_free.get(pid, box_start)
        # earliest_start = the task's COMMITTED floor ("don't start before D"). The engine freezes it write-once
        # from the first computed plan, so a later RE-ASSIGNMENT — which re-lanes the task under a fresh, empty
        # per-person lane (person_free falls back to box_start) — can no longer slide the bar back to D0.
        floor = _parse(t.get("earliest_start")) or box_start
        est = max(dep_end, person_free, box_start, floor)
        real_start = _next_working_start(est)        # align the bar to a working minute
        end, skipped = advance_hours(est, _eff_hours(t), busy)
        sched["planned_starts_at"] = _fmt(real_start)
        sched["planned_ends_at"] = _fmt(end)
        # the rendered bar uses actuals when present (a started/finished task), else the plan
        sched["starts_at"] = sched.get("actual_start") or _fmt(est)
        sched["ends_at"] = sched.get("actual_end") or _fmt(end)
        lane_free[pid] = end
        if pid not in lanes:
            lanes[pid] = len(lanes)
        sched["lane"] = lanes[pid]
        color, split, cause = compute_color(t, est, end, dep_end, person_free, skipped, by_id)
        sched["color"], sched["split"] = color, split
        # don't let compute_color erase an engine-set regression cause
        if (sched.get("cause") or {}).get("kind") != "regression":
            sched["cause"] = cause
    return tasks


def critical_chain(tasks):
    """Walk back from the latest-finishing open task through sched.cause → the sequence that broke the deadline."""
    by_id = {t["id"]: t for t in tasks}
    open_tasks = [t for t in tasks if not _is_closed(t) and (t.get("sched") or {}).get("planned_ends_at")]
    if not open_tasks:
        return []
    cur = max(open_tasks, key=lambda t: _parse(t["sched"]["planned_ends_at"]) or datetime.min)
    chain, seen, guard = [], set(), 0
    while cur and cur["id"] not in seen and guard < 12:
        guard += 1
        seen.add(cur["id"])
        cause = (cur.get("sched") or {}).get("cause") or {}
        chain.append({"id": cur["id"], "ref": cur.get("task_ref"), "title": cur.get("title"),
                      "assignee": (cur.get("assignee") or {}).get("name") or "Unassigned",
                      "assignee_avatar": (cur.get("assignee") or {}).get("avatar") or "",
                      "reason": cause.get("kind") or "latest"})
        nxt = None
        if cause.get("kind") == "blocked" and cause.get("blocker_id") in by_id:
            nxt = by_id[cause["blocker_id"]]
        elif cause.get("kind") == "contention":
            refs = cause.get("tickets") or []
            nxt = next((by_id[i] for i in by_id if by_id[i].get("task_ref") in refs), None)
        elif cause.get("kind") == "regression" and cause.get("child") in by_id:
            nxt = by_id[cause["child"]]
        else:
            # hop to the latest-ending blocker, else stop
            blk = [by_id[d] for d in (cur.get("blocked_by") or []) if d in by_id]
            nxt = max(blk, key=lambda t: _parse((t.get("sched") or {}).get("planned_ends_at")) or datetime.min) if blk else None
        cur = nxt
    chain.reverse()
    return chain


def working_days_span(start, tasks):
    """Working (Mon-Fri) days from the timebox start to the latest planned end across tasks."""
    s = _parse(start) or _now_dt()
    ends = [_parse((t.get("sched") or {}).get("planned_ends_at")) for t in tasks]
    ends = [e for e in ends if e]
    if not ends:
        return 0
    end = max(ends)
    if end <= s:
        return 0
    d, n = s.date(), 0
    while d < end.date():
        if d.weekday() < 5:
            n += 1
        d = d + timedelta(days=1)
    return n


def rollup(meta, tasks):
    ends = [_parse((t.get("sched") or {}).get("planned_ends_at")) for t in tasks]
    ends = [e for e in ends if e]
    box_start = _parse((meta.get("timebox") or {}).get("start")) or _now_dt()
    completion = max(ends) if ends else box_start
    target = _parse(meta.get("target_date"))
    red = bool(target and completion > target)
    box_warn = bool((meta.get("timebox") or {}).get("warn"))
    counts = {}
    for t in tasks:
        s = "canceled" if "canceled" in (t.get("cross_flags") or []) else t.get("status")
        counts[s] = counts.get(s, 0) + 1
    return {
        "computed_completion": _fmt(completion),
        "target_date": meta.get("target_date") or "",
        "state": "red" if red else ("at_risk" if box_warn else "on_track"),
        "overrun_days": max(0, (completion - target).days) if (red and target) else 0,
        "timebox_warn": box_warn,
        "critical_chain": critical_chain(tasks) if red else [],
        "counts": counts,
        "open_bugs": len([t for t in tasks if t.get("kind") == "subbug" and not _is_closed(t)]),
        "total": len(tasks),
    }
