"""act.gantt_v7 — the v7 Gantt RENDER MODEL (ACT-SCHEDULING-RULES-v7 §4/§8).

Converts the date-based schedule (act.scheduler) into the v7 VISUAL contract: ONE absolute CALENDAR
day-index frame (D0 = timebox start), one row per task, per-day SEGMENTS coalesced into the bar states:
  doing (blue work) · risk (solid red, work at/past the committed deadline or overrun-to-today) ·
  saved (solid green, realized early) · spare (dotted green, projected buffer) · ooo (orange
  weekend/festival/OOO). Deterministic + PURE (no DB). Drives `components/act/GanttView.js`.

FIX (S1/S2/S3): everything is reconstructed on ONE calendar day-index axis. The committed deadline
(base_day), the work ladder, done_day and today_day are all derived by walking THAT axis and counting
working cells against weekend day-indices, so working-vs-calendar-day mixing can never drift segments
off real dates or run the trailing green past the deadline tick.

S3 KEY DECOUPLING — the committed deadline and the projected work span are TWO DIFFERENT quantities:
  • base_day   = committed deadline, from the IMMUTABLE AI estimate (devH_ai → on_time_days). Frozen,
                 independent of how the work is actually going.
  • work_days  = projected/actual span, from the scheduler's planned_ends_at (which already encodes
                 _eff_hours / actual_hours). Ahead → work ends BEFORE base_day → dotted-green SPARE to
                 the tick. Behind → work runs PAST base_day → solid-red RISK.
Reading them from the same on_time_days made work_end == base_day always and killed the spare branch.
(The stored task-level `committedBase` field is NOT used here: it is a day-index, not a sched date, and
is never populated by any code path — always "" — so it cannot drive base_day. devH_ai is the real
immutable source.)
"""
import math
from datetime import timedelta

from .scheduler import _parse, WORK_DAY_HOURS, _is_closed, _next_working_start, _now_dt


def _eff_devh(t):
    """The committed-deadline math uses the IMMUTABLE AI estimate (devH_ai); padding the human-editable
    dev_hours buys no fake buffer (§3.3/§10.7). Falls back to dev_hours when devH_ai isn't set yet."""
    try:
        ai = float(t.get("devH_ai") or 0)
    except (TypeError, ValueError):
        ai = 0
    if ai > 0:
        return ai
    try:
        return float(t.get("dev_hours") or 0)
    except (TypeError, ValueError):
        return 0


def _is_wknd(d):
    return d.weekday() >= 5


def _coalesce(day_kinds):
    """[(day_index, kind)] → [[kind, span_days]] runs, in order."""
    segs = []
    for di, kind in day_kinds:
        if segs and segs[-1][0] == kind:
            segs[-1][1] += 1
        else:
            segs.append([kind, 1])
    return segs


def build_render_model(tasks, meta, target_day=None):
    """→ {window_days, today_day, target_day, at_risk_count, weekend_days, festival_days,
    rows:[{id,ref,human_id,name,flow,status,assignee,dev_hours,left_day,segs:[[kind,span]],
    base_day,end_day,at_risk,blocked_by,position}]}. Pure. Row shape UNCHANGED — no new fields."""
    meta = meta or {}          # Act not started yet → get_meta returns None; an empty meta yields an empty
    tasks = tasks or []        # (today-anchored) frame instead of crashing the cockpit with None.get(...).
    box_start = _next_working_start(_parse((meta.get("timebox") or {}).get("start")) or _now_dt())
    base_date = box_start.replace(hour=0, minute=0, second=0, microsecond=0)

    def dindex(dt):
        if not dt:
            return None
        return (dt.replace(hour=0, minute=0, second=0, microsecond=0) - base_date).days

    def is_wknd_day(di):
        """Is calendar day-index di a weekend? (D0 = box_start, any weekday.)"""
        return _is_wknd(base_date + timedelta(days=di))

    def next_working_day(di):
        d, guard = di, 0
        while is_wknd_day(d) and guard < 30:
            d += 1
            guard += 1
        return d

    def lay_working_end(start_di, n):
        """Walk the calendar day-index grid from start_di, place n WORKING cells (skipping weekend
        day-indices), return the EXCLUSIVE calendar day-index after the last working cell. base_day and
        the work ladder share THIS one axis, so they never disagree (kills the S3 axis drift)."""
        n = max(1, int(n))
        d, placed, guard = start_di, 0, 0
        while placed < n and guard < 800:
            if not is_wknd_day(d):
                placed += 1
            d += 1
            guard += 1
        return d

    def count_working_cells(a, b):
        """# of WORKING (non-weekend) day-indices in the half-open [a, b)."""
        if b is None or b <= a:
            return 0
        return sum(1 for d in range(a, b) if not is_wknd_day(d))

    # TODAY as a calendar day-index on the SAME axis (S2 feeds this into the open-task overdue ladder).
    today_day = max(0, (_now_dt().replace(hour=0, minute=0, second=0, microsecond=0) - base_date).days)

    rows = []
    max_day = 0
    for t in tasks:
        s = t.get("sched") or {}
        start = _parse(s.get("planned_starts_at"))
        if not start:
            continue
        # left_day = the real (possibly slipped) start, snapped to a working day-index.
        start_day = next_working_day(max(0, dindex(start)))

        # ── committed deadline (the FROZEN promise) — from the IMMUTABLE AI estimate, NOT the live work.
        # on_time_days = WORKING-day span implied by devH_ai. If devH is missing, fall back to the planned
        # window but COUNT ONLY WEEKDAYS in it (so the unit stays working-days, not raw calendar days).
        devh = _eff_devh(t)
        if devh:
            on_time_days = max(1, math.ceil(devh / max(1, WORK_DAY_HOURS)))
        else:
            pe0 = _parse(s.get("planned_ends_at"))
            on_time_days = max(1, count_working_cells(start_day, dindex(pe0))) if pe0 else 1
        # committedBase tick — on_time_days WORKING cells out from start, on the calendar axis.
        base_day = max(start_day + 1, lay_working_end(start_day, on_time_days))

        done = _is_closed(t) and t.get("status") == "done"
        done_dt = _parse(s.get("actual_end")) or _parse(s.get("ends_at"))
        done_day = dindex(done_dt) if done_dt else None
        if done and done_day is None:                       # closed but no timestamp → freeze at max(start, today)
            done_day = max(start_day, today_day)
        if done and done_day is not None:
            done_day = max(start_day, done_day)

        # ── projected/actual WORK span (the live reality) — from planned_ends_at, which the scheduler
        # derives from _eff_hours (it uses actual_hours for a running/done task). This is what makes the
        # task able to run SHORT (→ spare) or LONG (→ risk) relative to the frozen base_day above. (S3.)
        if not done:
            plan_end = _parse(s.get("planned_ends_at"))
            proj_end_day = dindex(plan_end) if plan_end else None
            if proj_end_day is not None:
                work_days = max(1, count_working_cells(start_day, max(start_day + 1, proj_end_day)))
            else:
                work_days = on_time_days                    # no planned end yet → fall back to the estimate

        # work-cell color BEFORE the deadline (matches the dummy `wt`): done→deep-blue `done`,
        # not-started→light-blue `todo`, running→`doing`. Any cell AT/PAST base_day is red `risk`.
        status = t.get("status") or "todo"
        wt = "done" if done else ("todo" if status == "todo" else "doing")
        cells = []
        if done and done_day is not None:
            # (S1) DONE: freeze the work run at done_day exactly (cells for d in [start_day, done_day)).
            for d in range(start_day, max(start_day, done_day)):
                if is_wknd_day(d):
                    cells.append((d, "ooo"))
                else:
                    cells.append((d, wt if d < base_day else "risk"))
            work_end = max(start_day, done_day)
        else:
            # OPEN: lay exactly work_days WORKING cells from start (weekends emitted as ooo, not counted).
            # `wt if d < base_day else "risk"` paints any overrun PAST the frozen deadline red even
            # before the today-extension — the intended overrun semantics.
            placed, d, guard = 0, start_day, 0
            while placed < work_days and guard < 800:
                if is_wknd_day(d):
                    cells.append((d, "ooo"))
                else:
                    cells.append((d, wt if d < base_day else "risk"))
                    placed += 1
                d += 1
                guard += 1
            work_end = d
            # (S2) extend the red ladder to the TODAY line ONLY when the committed deadline has actually
            # passed (overdue). An on-track open task whose work ends before today but whose deadline is
            # still ahead must NOT be dragged red to today (verifier defect #2). Weekends stay ooo.
            if today_day > work_end and today_day >= base_day:
                for d2 in range(work_end, today_day):
                    cells.append((d2, "ooo" if is_wknd_day(d2) else "risk"))
                work_end = today_day

        # (S1)(S3) TRAILING green, HALF-OPEN to base_day (d < base_day) so it ENDS EXACTLY at the tick and
        # never past it; weekend cells in this trailing region are absorbed as solid green.
        if done and done_day is not None and done_day < base_day:
            for d in range(done_day, base_day):
                cells.append((d, "saved"))            # realized early — solid green, bounded to the tick
        elif (not (done and done_day is not None)) and work_end < base_day:
            for d in range(work_end, base_day):
                cells.append((d, "spare"))            # projected buffer — dotted green, bounded to the tick

        segs = _coalesce(cells)
        end_day = work_end
        # at-risk iff actual/projected work runs at or past the frozen deadline (any risk cell, or work_end
        # past base_day). An on-track open task with only doing+spare is NOT at-risk.
        at_risk = (work_end > base_day) or any(k == "risk" for _, k in cells)

        rows.append({
            "id": t["id"], "ref": t.get("task_ref"), "human_id": t.get("human_id") or "",
            "name": t.get("title") or "Untitled", "flow": t.get("flow") or "tech",
            "status": t.get("status") or "todo",
            "assignee": t.get("assignee") if isinstance(t.get("assignee"), dict) else {},
            "dev_hours": t.get("dev_hours") or 0,
            "left_day": start_day, "segs": segs, "base_day": base_day, "end_day": end_day,
            "at_risk": at_risk, "blocked_by": [b for b in (t.get("blocked_by") or [])],
            "position": t.get("position") or 0,
        })
        max_day = max(max_day, base_day, end_day)

    rows.sort(key=lambda r: (r["left_day"], r["position"]))
    tgt = target_day if isinstance(target_day, int) else None
    if tgt is None:
        tdt = _parse(meta.get("target_date"))
        if tdt:
            tgt = max(0, (tdt.replace(hour=0, minute=0, second=0, microsecond=0) - base_date).days)
    window_days = max(max_day + 3, today_day + 2, (tgt + 2) if tgt else 0, 14)
    weekend_days = [d for d in range(window_days) if _is_wknd(base_date + timedelta(days=d))]
    at_risk_count = sum(1 for r in rows if r["at_risk"])
    return {
        "window_days": window_days, "today_day": today_day, "target_day": tgt,
        "at_risk_count": at_risk_count,
        "weekend_days": weekend_days, "festival_days": [], "rows": rows,
    }
