"""act.calendar_sync — the task ⇆ calendar bridge + per-person availability/overlap.

The headline Act feature: when a task is ASSIGNED to someone, its scheduled window is mirrored onto THAT
person's calendar as a BUSY block (no consent needed); the assigner can see that person's OVERLAP times
(calendar events ∪ assigned Act tasks), so a PM sees who is double-booked and why work is blocked.

Two public entry points:
  · mirror_task_event(task)      — idempotent create/update/delete of the assignee's busy calendar event
  · person_availability(uid, …)  — the person's full commitment timeline + computed CONFLICT windows

Loop-safe by construction: the mirrored event carries `from_task`, so it is read-only in the calendar and
is NEVER edited back into the task — the task is always the single writer. Fail-open everywhere (a calendar
read/write error never breaks an assignment or the scheduler).
"""
from datetime import datetime

from . import store, availability

MIRROR_COLOR = "#ff6300"            # Vernais accent — task blocks read as one colour on a calendar


# ── datetime helpers (calevents uses ISO 'YYYY-MM-DDTHH:MM:SS' or date-only 'YYYY-MM-DD') ───────────
def _parse(s):
    s = (s or "").strip()
    if not s:
        return None
    try:
        if "T" in s:
            return datetime.fromisoformat(s.replace("Z", "")[:19])
        return datetime.fromisoformat(s[:10])           # date-only → midnight
    except Exception:
        try:
            return datetime.strptime(s[:10], "%Y-%m-%d")
        except Exception:
            return None


def _iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S") if dt else ""


def _overlap(a_from, a_to, b_from, b_to):
    """True iff [a_from,a_to) intersects [b_from,b_to) (half-open; touching ≠ overlap)."""
    return a_from < b_to and b_from < a_to


# ── task → assignee calendar mirror (idempotent) ────────────────────────────────────────────────────
def _task_window(task):
    s = task.get("sched") or {}
    start = (s.get("planned_starts_at") or s.get("starts_at") or "").strip()
    end = (s.get("planned_ends_at") or s.get("ends_at") or "").strip()
    return start, end


def mirror_task_event(task, target=None):
    """Mirror a task's scheduled window onto its assignee's calendar as a BUSY block. Idempotent on
    `task.calendar_event_id`: creates once, updates in place on re-schedule/re-assign, deletes when the
    task loses its assignee/window or is done/canceled. Returns the calendar event id ('' if none).
    NEVER raises (assignment must not fail on a calendar hiccup). The caller persists the returned id
    back onto the task (so the link is stable)."""
    try:
        from calevents import store as cal
    except Exception:
        return task.get("calendar_event_id") or ""
    assignee = task.get("assignee") if isinstance(task.get("assignee"), dict) else {}
    start, end = _task_window(task)
    eid = (task.get("calendar_event_id") or "").strip()
    gone = (not assignee.get("id")) or (not start) or (not end) or task.get("status") in ("done", "canceled")
    if gone:
        if eid:
            try:
                cal.delete_event(eid, target=target)
            except Exception:
                pass
        return ""
    data = {
        "id": eid or None,
        "title": f"▸ {task.get('title','')[:120]}",          # ▸ task marker
        "start": start, "end": end,
        "busy": True, "out_of_office": False,
        "color": MIRROR_COLOR,
        "guests": [{"user_id": assignee.get("id", ""), "name": assignee.get("name", ""),
                    "email": assignee.get("email", ""), "role": "required"}],
        "initiative_id": task.get("initiative_id", ""),
        "description": f"Auto-synced from Act task {task.get('task_ref','')}. Read-only — edit the task in Act.",
        "from_task": task["id"],                                 # loop-guard marker (calevents stores + honours it)
    }
    try:
        if eid and cal.get_event(eid, target=target):
            cal.update_event(eid, data, target=target)
            return eid
        ev = cal.create_event(data, target=target)
        return (ev or {}).get("id", "") or ""
    except Exception:
        return eid


def _admin_sees_all():
    """The workspace's admin calendar-visibility switch — ONE definition, imported lazily from
    `calevents.store` so the two calendar surfaces can never drift apart or disagree about who an
    admin is. Fails closed if it is unreachable."""
    try:
        from calevents.store import _admin_sees_all as _f
        return _f()
    except Exception:
        return False


# ── per-person availability + overlap ───────────────────────────────────────────────────────────────
def _person_calendar_intervals(uid, target, viewer=None):
    """Busy calendar blocks for one person (meetings, events, OOO) — NOT counting that person's own
    task-mirror events (those are surfaced as `task` intervals from the task model, never doubled).

    SECOND LEAK, closed here. This is a raw SELECT against `calendar_events` — it does NOT go through
    `calevents.list_events`, so the redaction that protects the calendar grid never applied to it,
    and it happily returned one person's meeting TITLES to whoever asked for their availability.
    `viewer` is the person ASKING; a title is only included when they are on the event too. With no
    viewer (the workspace over-allocation sweep, which only counts overlaps) everything reads Busy.

    The admin switch (Settings → Members & permissions → Calendar privacy) relaxes it here too. It has
    to: a toggle that reveals titles in the calendar grid but leaves this timeline saying "Busy" would
    be one feature behaving two ways. Resolved once, and only for a real `viewer` — the sweep has no
    caller to be an admin."""
    see_all = bool(viewer) and _admin_sees_all()
    out = []
    try:
        rows = availability._http_query(
            f"SELECT id,title,starts_at,ends_at,all_day,busy,out_of_office,organizer,guests,from_task "
            f"FROM calendar_events LIMIT {availability._CAP}", target)
    except Exception:
        rows = _cal_query(target)
    for ev in rows or []:
        if (ev.get("from_task") or "").strip():
            continue                                            # skip task-mirror events (counted via the task)
        if not (ev.get("busy", True) or ev.get("out_of_office")):
            continue
        if uid not in availability._ev_person_ids(ev):
            continue
        s, e = (ev.get("starts_at") or "").strip(), (ev.get("ends_at") or "").strip()
        if not s:
            continue
        aud = availability._ev_person_ids(ev)
        shared = see_all or (bool(viewer) and str(viewer) in {str(x) for x in aud})
        out.append({"from": s, "to": e or s, "kind": "ooo" if ev.get("out_of_office") else "event",
                    # the id goes too: it is a handle onto an event whose content is not theirs
                    "title": (ev.get("title") or "(busy)") if shared else "Busy",
                    "event_id": ev.get("id") if shared else ""})
    return out


def _cal_query(target):
    import os, httpx
    from security.db_creds import get_arcade_auth
    url = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
    try:
        return httpx.post(f"{url}/api/v1/query/{target}",
                          json={"command": "SELECT id,title,starts_at,ends_at,all_day,busy,out_of_office,"
                                           "organizer,guests,from_task FROM calendar_events LIMIT 4000",
                                "language": "sql"}, auth=get_arcade_auth(), timeout=15).json().get("result", [])
    except Exception:
        return []


def _person_task_intervals(uid, target):
    """Scheduled windows of every open Act task assigned to one person (cross-initiative)."""
    out = []
    try:
        tasks = store.list_workspace_tasks(target)
    except Exception:
        tasks = []
    for t in tasks or []:
        a = t.get("assignee") if isinstance(t.get("assignee"), dict) else {}
        if a.get("id") != uid or t.get("status") in ("done", "canceled"):
            continue
        s = t.get("sched") or {}
        st = (s.get("planned_starts_at") or s.get("starts_at") or "").strip()
        en = (s.get("planned_ends_at") or s.get("ends_at") or "").strip()
        if not st or not en:
            continue
        out.append({"from": st, "to": en, "kind": "task", "task_id": t.get("id"),
                    "task_ref": t.get("task_ref"), "initiative_id": t.get("initiative_id"),
                    "title": t.get("title") or "(task)", "status": t.get("status")})
    return out


def _conflicts(intervals):
    """Pairwise time-window collisions among a person's intervals → the OVER-ALLOCATION windows. Each
    conflict names the two colliding items so the PM sees exactly what overlaps what."""
    parsed = []
    for iv in intervals:
        a, b = _parse(iv.get("from")), _parse(iv.get("to"))
        if a and b and b > a:
            parsed.append((a, b, iv))
    parsed.sort(key=lambda x: x[0])
    conflicts = []
    for i in range(len(parsed)):
        ai, bi, ivi = parsed[i]
        for j in range(i + 1, len(parsed)):
            aj, bj, ivj = parsed[j]
            if aj >= bi:
                break                                            # sorted by start → no later one can overlap i
            if _overlap(ai, bi, aj, bj):
                conflicts.append({
                    "from": _iso(max(ai, aj)), "to": _iso(min(bi, bj)),
                    "a": {"kind": ivi.get("kind"), "title": ivi.get("title"),
                          "task_id": ivi.get("task_id"), "task_ref": ivi.get("task_ref")},
                    "b": {"kind": ivj.get("kind"), "title": ivj.get("title"),
                          "task_id": ivj.get("task_id"), "task_ref": ivj.get("task_ref")},
                })
    return conflicts


def person_availability(uid, from_iso=None, to_iso=None, target=None, viewer=None):
    """The full commitment timeline for one person + the conflict (over-allocation) windows. Powers the
    assigner overlay and the Gantt over-allocation badge. Fail-open → empty timeline."""
    target = target or availability._active_db()
    cal_iv = _person_calendar_intervals(uid, target, viewer=viewer)
    task_iv = _person_task_intervals(uid, target)
    intervals = cal_iv + task_iv
    # window filter (inclusive of any interval that touches [from,to])
    wf, wt = _parse(from_iso), _parse(to_iso)
    if wf or wt:
        kept = []
        for iv in intervals:
            a, b = _parse(iv.get("from")), _parse(iv.get("to"))
            if not a:
                continue
            b = b or a
            if (wt and a > wt) or (wf and b < wf):
                continue
            kept.append(iv)
        intervals = kept
    conflicts = _conflicts(intervals)
    return {
        "uid": uid,
        "intervals": sorted(intervals, key=lambda iv: iv.get("from") or ""),
        "conflicts": conflicts,
        "busy_count": len(intervals),
        "conflict_count": len(conflicts),
        "overallocated": bool(conflicts),
    }


def workspace_overallocation(target=None):
    """{uid: conflict_count} across every person who owns ≥1 open task — drives the Gantt avatar
    over-allocation badges in one cheap pass."""
    target = target or availability._active_db()
    try:
        tasks = store.list_workspace_tasks(target)
    except Exception:
        return {}
    uids = {(t.get("assignee") or {}).get("id") for t in (tasks or [])
            if isinstance(t.get("assignee"), dict) and (t.get("assignee") or {}).get("id")
            and t.get("status") not in ("done", "canceled")}
    out = {}
    for uid in uids:
        if not uid:
            continue
        av = person_availability(uid, target=target)
        if av["conflict_count"]:
            out[uid] = av["conflict_count"]
    return out
