"""act.engine — flow transitions, the Verifying gate, and the AUTO-BUG LOOP (differentiator #1).

Invariant: NOTHING reaches Done with an open child. Enforced at the single `transition()` chokepoint.

Auto-bug loop: a regression (Sentry-fire / QA-Fail / human-filed) → a sub-bug auto-files under the exact
task, auto-assigned to whoever shipped it → the parent BOUNCES out of Verifying (red-trailing) → the bug is a
full Tech task that can spawn its own sub-bugs (ripple DOWN). Closing the last child re-enters the parent's
own Verifying with a FRESH gate (ripple UP) — never jumps to Done.

This module DOES touch the store + scheduler (it creates tasks and recomputes the Gantt). It runs inside a
request context, so store calls resolve the workspace DB from the contextvar automatically.
"""
import os
from datetime import timedelta

from . import store, flows, scheduler, availability

ACT_SENTRY_WATCH_HOURS = int(os.environ.get("ACT_SENTRY_WATCH_HOURS", "24"))


# ── closed-child invariant helpers ───────────────────────────────────────────────
def _is_closed(t):
    return t.get("status") == "done" or "canceled" in (t.get("cross_flags") or [])


def open_children(task, all_tasks):
    return [t for t in all_tasks if t.get("parent_id") == task["id"] and not _is_closed(t)]


def has_open_child(task, all_tasks):
    return bool(open_children(task, all_tasks))


def _log(task, state, actor, auto, evidence=None):
    task.setdefault("state_log", []).append({
        "state": state, "at": store._now(),
        "source": "auto" if auto else "manual",
        "actor": (actor or {}).get("name") if isinstance(actor, dict) else (actor or "system"),
        "evidence": evidence or "",
    })


def _open_gate(task):
    g = store._empty_gate()
    now = store._now()
    g["entered_at"] = now
    g["window_until"] = scheduler._fmt((scheduler._parse(now)) + timedelta(hours=ACT_SENTRY_WATCH_HOURS))
    g["ci"]["state"] = "unknown" if not (task.get("git") or {}).get("ci_available") else "pending"
    g["sentry"]["state"] = "watching"
    g["qa"]["required"] = _qa_required(task)
    task["gate"] = g


def _qa_required(task):
    """The human QA gate appears only if a QA role exists. v1: OPEN SEAM — default off (no dedicated QA role
    in the catalog yet). The verify endpoint can still drive a manual Pass/Fail."""
    return bool((task.get("gate") or {}).get("qa", {}).get("required"))


# ── transition (the single chokepoint) ───────────────────────────────────────────
def transition(task, to, *, actor=None, auto=False, all_tasks=None, force=False):
    all_tasks = all_tasks if all_tasks is not None else store.list_tasks(task["initiative_id"])
    flow, frm = task["flow"], task["status"]

    if to == "done" and has_open_child(task, all_tasks):
        return (False, task, [{"kind": "blocked_by_child", "reason": "Open child bug must close first"}])

    if to == "canceled":
        flags = [f for f in (task.get("cross_flags") or []) if f != "canceled"] + ["canceled"]
        task["cross_flags"] = flags
        _log(task, "canceled", actor, auto)
        return (True, task, [{"kind": "canceled"}])

    if not force and not flows.is_legal(flow, frm, to):
        return (False, task, [{"kind": "illegal",
                               "reason": f"{flows.STATUS_LABEL.get(frm, frm)} → {flows.STATUS_LABEL.get(to, to)} "
                                         f"is not allowed for a {flow} task"}])

    now = store._now()
    task["status"] = to
    sched = task.setdefault("sched", store._empty_sched())
    if frm == "todo" and to == "in_progress" and not sched.get("actual_start"):
        sched["actual_start"] = now
    if to == "done":
        sched["actual_end"] = now
        if not task.get("actual_hours"):
            task["actual_hours"] = task.get("dev_hours") or 0
    if frm == "verifying" and to == "in_progress":
        task.setdefault("gate", store._empty_gate())["bounced"] = True
    if to == "verifying":
        _open_gate(task)
    _log(task, to, actor, auto)
    return (True, task, [{"kind": "transition", "to": to}])


# ── high-level orchestration (load → transition → persist → ripple → recompute) ──
def apply_transition(tid, to, *, actor=None, auto=False):
    task = store.get_task(tid)
    if not task:
        return None, [{"kind": "not_found"}]
    all_tasks = store.list_tasks(task["initiative_id"])
    ok, task, events = transition(task, to, actor=actor, auto=auto, all_tasks=all_tasks)
    if not ok:
        return task, events
    store.persist_task(task)
    if to in ("done", "canceled") or "canceled" in (task.get("cross_flags") or []):
        _ripple_up(task)
    recompute(task["initiative_id"])
    return store.get_task(tid), events


def _ripple_up(task):
    """Closure ripples UP: when the last child closes, the Tech parent re-enters its OWN Verifying (fresh gate),
    never jumping to Done."""
    pid = task.get("parent_id")
    if not pid:
        return
    parent = store.get_task(pid)
    if not parent:
        return
    all_tasks = store.list_tasks(parent["initiative_id"])
    if has_open_child(parent, all_tasks):
        return
    if parent["flow"] == "tech" and parent["status"] in ("in_progress", "verifying"):
        ok, parent, _ = transition(parent, "verifying", actor="system", auto=True,
                                   all_tasks=all_tasks, force=True)   # force: in_progress→verifying re-entry
        _open_gate(parent)
        store.add_comment(parent["id"], "✅ Last child closed — re-entering Verifying (fresh gate).",
                          system=True, initiative_id=parent["initiative_id"])
        store.persist_task(parent)
        _ripple_up(parent)


# ── the Verifying gate ───────────────────────────────────────────────────────────
def evaluate_verify(task, all_tasks=None):
    """Returns one of: noop · bounce_ci · bounce_bug · hold · hold_open_child · done."""
    all_tasks = all_tasks if all_tasks is not None else store.list_tasks(task["initiative_id"])
    g = task.get("gate") or store._empty_gate()
    if task["status"] != "verifying":
        return "noop"
    if g["ci"]["state"] == "fail":
        return "bounce_ci"                      # bounce, NO auto-bug
    if g["sentry"]["state"] == "fired":
        return "bounce_bug"
    if g["qa"]["required"] and g["qa"]["result"] == "fail":
        return "bounce_bug"
    # the Sentry watch window: 'watching' becomes 'clean' once the window has elapsed (the poll/seam confirms it)
    sentry_ok = g["sentry"]["state"] == "clean"
    if g["sentry"]["state"] == "watching":
        wu = scheduler._parse(g.get("window_until"))
        if wu and scheduler._now_dt() >= wu:
            sentry_ok = True
            g["sentry"]["state"] = "clean"
    ci_ok = g["ci"]["state"] in ("pass", "unknown")
    human_ok = (not g["qa"]["required"]) or g["qa"]["result"] == "pass"
    if ci_ok and sentry_ok and human_ok:
        if has_open_child(task, all_tasks):
            return "hold_open_child"
        return "done"
    return "hold"


def run_verify(tid, *, ci=None, sentry=None, qa_result=None, tester=None, actor=None):
    """Drive the gate (the verify endpoint / the incoming-data seam calls this). Optional inputs let the
    front-end or the autostate intake set CI / Sentry / QA. Resolves the gate and applies the outcome."""
    task = store.get_task(tid)
    if not task or task["status"] != "verifying":
        return task, "noop"
    g = task.setdefault("gate", store._empty_gate())
    if ci in ("pass", "fail", "pending", "unknown"):
        g["ci"]["state"] = ci; g["ci"]["checked_at"] = store._now()
    if sentry in ("clean", "fired", "watching"):
        g["sentry"]["state"] = sentry
        if sentry == "fired":
            g["sentry"]["fired_at"] = store._now()
    if qa_result in ("pass", "fail"):
        g["qa"]["required"] = True
        g["qa"]["result"] = qa_result
        g["qa"]["tester"] = store.norm_person(tester) if tester else (actor or {})
        g["qa"]["at"] = store._now()
    store.persist_task(task)

    outcome = evaluate_verify(task)
    if outcome == "done":
        fresh, _ = apply_transition(tid, "done", actor=actor, auto=True)
        return fresh, "done"
    if outcome == "bounce_ci":
        store.add_comment(tid, "⚠️ CI failed — bouncing to In Progress (no sub-bug filed).",
                          system=True, initiative_id=task["initiative_id"])
        fresh, _ = apply_transition(tid, "in_progress", actor="system", auto=True)
        return fresh, "bounce_ci"
    if outcome == "bounce_bug":
        src = "QA Fail" if (g["qa"]["result"] == "fail") else "Sentry"
        bug, parent = file_bug_and_bounce(tid, source=src,
                                          evidence={"reason": f"{src} during the verify window",
                                                    "tie": g["sentry"].get("tie", "none")}, actor=actor)
        return parent, "bounce_bug"
    store.persist_task(task)   # persist the window-elapsed 'clean' flip if it happened
    return store.get_task(tid), outcome


# ── auto-bug loop ────────────────────────────────────────────────────────────────
def _bug_title(source, evidence):
    base = (evidence or {}).get("title") or f"Regression from {source}"
    return base[:200]


def _bug_body(evidence):
    e = evidence or {}
    lines = [e.get("reason") or "A regression was detected on this task."]
    if e.get("tie") and e.get("tie") != "commit":
        lines.append("_Time-correlated, not commit-confirmed._")
    if e.get("issue_url"):
        lines.append(f"Source: {e['issue_url']}")
    return "\n\n".join(lines)[:4000]


def _bug_hours(parent):
    return max(1, round(float(parent.get("dev_hours") or 4) * 0.35))


def file_auto_bug(parent, *, source, evidence, actor=None):
    """File a sub-bug under `parent`, auto-assigned to who shipped it. Visibility = scoped (assignee + owner)."""
    git = parent.get("git") or {}
    fields = {
        "initiative_id": parent["initiative_id"], "kind": "subbug",
        "parent_id": parent["id"], "root_id": parent.get("root_id") or parent["id"], "flow": "tech",
        "status": "todo", "title": _bug_title(source, evidence), "description": _bug_body(evidence),
        "assignee": parent.get("assignee") or {},
        "priority": parent.get("priority"), "label": parent.get("label"), "version": parent.get("version"),
        "git": {k: git.get(k) for k in ("branch", "pr_url", "integration", "repo", "ci_available")},
        "dev_hours": _bug_hours(parent),
        "dev_hours_meta": {"source": "auto", "n_similar": 0, "confidence": "low",
                           "label": "Auto-estimate (regression)"},
    }
    bug = store.create_task(parent["initiative_id"], fields)
    tie_note = "" if (evidence or {}).get("tie") == "commit" else " (time-correlated, not commit-confirmed)"
    store.add_comment(parent["id"], f"🐞 Auto-bug **{bug['task_ref']}** filed from {source}{tie_note}. "
                                    f"Parent bounced out of Verifying.",
                      system=True, initiative_id=parent["initiative_id"])
    return bug


def bounce_parent(parent, bug, all_tasks):
    if parent["status"] == "verifying":
        _ok, parent, _ = transition(parent, "in_progress", actor="system", auto=True, all_tasks=all_tasks)
    elif parent["status"] == "done":
        _ok, parent, _ = transition(parent, "verifying", actor="system", auto=True, all_tasks=all_tasks)
    sched = parent.setdefault("sched", store._empty_sched())
    sched["color"] = "red"
    sched["cause"] = {"kind": "regression", "child": bug["id"], "child_ref": bug.get("task_ref")}
    parent.setdefault("gate", store._empty_gate())["entered_at"] = ""
    return parent


def file_bug_and_bounce(parent_tid, *, source, evidence, actor=None):
    parent = store.get_task(parent_tid)
    if not parent:
        return None, None
    bug = file_auto_bug(parent, source=source, evidence=evidence, actor=actor)
    all_tasks = store.list_tasks(parent["initiative_id"])           # includes the new bug
    parent = bounce_parent(parent, bug, all_tasks)
    store.persist_task(parent)
    # the open bug drives active work → pull the assignee in
    b = store.get_task(bug["id"])
    if b and b["status"] == "todo":
        ok, b, _ = transition(b, "in_progress", actor="system", auto=False,
                              all_tasks=store.list_tasks(parent["initiative_id"]))
        if ok:
            store.persist_task(b)
    recompute(parent["initiative_id"])
    return store.get_task(bug["id"]), store.get_task(parent_tid)


# ── recompute (scheduler + rollup), the on-write trigger ─────────────────────────
def recompute(iid):
    meta = store.get_meta(iid) or store.upsert_meta(iid, {})
    tasks = store.list_tasks(iid)
    if not tasks:
        store.upsert_meta(iid, {"rollup": scheduler.rollup(meta, []), "schedule_status": "on_track"})
        return [], {}
    person_ids = [(t.get("assignee") or {}).get("id") for t in tasks if (t.get("assignee") or {}).get("id")]
    busy = availability.build_people_busy(person_ids)
    # Freeze each already-placed task's committed start as its floor (write-once) BEFORE scheduling, so a later
    # re-assignment / hours edit can't slide a committed bar back to D0 — the per-person lane resets otherwise
    # (a freshly-assigned person has no prior lane → person_free falls back to box_start = day-index 0). A
    # never-scheduled task (no planned_starts_at yet) has no floor and schedules fresh from deps/queue.
    for t in tasks:
        if not (t.get("earliest_start") or "").strip():
            ps = ((t.get("sched") or {}).get("planned_starts_at") or "").strip()
            if ps:
                t["earliest_start"] = ps
    scheduler.schedule(meta, tasks, busy)
    store.persist_many(tasks)
    # timebox warning — the PLANNED span exceeds the timebox (~2 weeks) → an amber build-time signal, distinct
    # from the computed RED (completion past target). Set before rollup so rollup reads the fresh flag.
    tb = dict(meta.get("timebox") or {})
    span = scheduler.working_days_span(tb.get("start"), tasks)
    warn = span > int(tb.get("days") or 14)
    tb["warn"] = warn
    tb["warn_msg"] = f"Planned to run {span} working days — past the {tb.get('days', 14)}-day timebox." if warn else ""
    meta = store.upsert_meta(iid, {"timebox": tb})
    rl = scheduler.rollup(meta, tasks)
    store.upsert_meta(iid, {"rollup": rl, "schedule_status": rl.get("state", "on_track")})
    return tasks, rl
