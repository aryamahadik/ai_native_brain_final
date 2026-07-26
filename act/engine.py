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

from . import store, flows, scheduler, availability, workflow_resolve

try:
    from . import sentry_gate
except Exception:  # pragma: no cover — brain.arcade unavailable → the real-Sentry gate degrades to the manual seam
    sentry_gate = None

try:
    from . import sentry_push
except Exception:  # pragma: no cover
    sentry_push = None

try:
    from auth import context as _authctx
except Exception:  # pragma: no cover
    _authctx = None

import threading

ACT_SENTRY_WATCH_HOURS = int(os.environ.get("ACT_SENTRY_WATCH_HOURS", "24"))
_CAND_CAP = int(os.environ.get("ACT_SENTRY_CANDIDATES_CAP", "12"))

# per-task scan serialization: the poller tick and the on-demand /sentry-check endpoint (or two rapid
# clicks) can scan the SAME task concurrently; without this both could read the gate before either
# persists, both decide the same fingerprint is "fresh", and both file a duplicate bug. One lock per tid.
_scan_locks = {}
_scan_locks_guard = threading.Lock()


def _scan_lock(tid):
    with _scan_locks_guard:
        lk = _scan_locks.get(tid)
        if lk is None:
            lk = _scan_locks[tid] = threading.Lock()
        return lk


# ── closed-child invariant helpers ───────────────────────────────────────────────
def _is_closed(t):
    return t.get("status_cat") == "done" or t.get("status") == "done" or "canceled" in (t.get("cross_flags") or [])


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
    prev_sentry = (task.get("gate") or {}).get("sentry") or {}
    g = store._empty_gate()
    now = store._now()
    g["entered_at"] = now
    g["window_until"] = scheduler._fmt((scheduler._parse(now)) + timedelta(hours=ACT_SENTRY_WATCH_HOURS))
    g["ci"]["state"] = "unknown" if not (task.get("git") or {}).get("ci_available") else "pending"
    g["sentry"]["state"] = "watching"
    # the soak window is anchored to the actual deploy: the PR-merge time if known, else gate-entry now.
    g["sentry"]["merged_at"] = (task.get("git") or {}).get("merged_at") or now
    # CARRY the already-filed fingerprints across a re-entry (ripple-up after a fix) so the SAME logical error
    # is never auto-filed twice on this task — it will still SURFACE for review, just not spawn a duplicate bug.
    g["sentry"]["filed_fingerprints"] = list(prev_sentry.get("filed_fingerprints") or [])
    g["qa"]["required"] = _qa_required(task)
    task["gate"] = g
    # OPTIONAL (flag-gated OFF): register the merged branch commits with Sentry (set_commits) so Sentry can
    # compute its own suspect-commits. The gate's read-side commit match works without this — best-effort.
    if sentry_push is not None:
        try:
            rec = sentry_push.push_release_commits(task)
            if rec.get("ok"):
                g["sentry"]["commits_pushed"] = rec
        except Exception:
            pass


def _qa_required(task):
    """The human QA gate appears only if a QA role exists. v1: OPEN SEAM — default off (no dedicated QA role
    in the catalog yet). The verify endpoint can still drive a manual Pass/Fail."""
    return bool((task.get("gate") or {}).get("qa", {}).get("required"))


# ── transition (the single chokepoint) ───────────────────────────────────────────
def _wf_for(task, workflow=None):
    """The workflow governing `task`. The internal engine recursion (ripple / verify / bounce) only ever
    fires for built-in TECH tasks, so the flow-derived built-in is the correct default there and preserves
    the existing behavior byte-for-byte; a user-driven transition passes the RESOLVED product workflow."""
    if workflow is not None:
        return workflow
    return flows.builtin_workflow(task.get("flow") or "tech")


def transition(task, to, *, actor=None, auto=False, all_tasks=None, force=False, workflow=None):
    all_tasks = all_tasks if all_tasks is not None else store.list_tasks(task["initiative_id"])
    wf = _wf_for(task, workflow)
    frm = task["status"]
    done_states = flows.wf_done_states(wf)

    if to in done_states and has_open_child(task, all_tasks):
        return (False, task, [{"kind": "blocked_by_child", "reason": "Open child bug must close first"}])

    if to == "canceled":
        flags = [f for f in (task.get("cross_flags") or []) if f != "canceled"] + ["canceled"]
        task["cross_flags"] = flags
        _log(task, "canceled", actor, auto)
        return (True, task, [{"kind": "canceled"}])

    if not force and not flows.wf_is_legal(wf, frm, to):
        return (False, task, [{"kind": "illegal",
                               "reason": f"{flows.wf_status_label(wf, frm)} → {flows.wf_status_label(wf, to)} "
                                         f"is not an allowed move on this workflow"}])

    # A MANUAL move off the canceled state REOPENS the ticket. Nothing anywhere in act/ ever removed
    # the 'canceled' cross-flag once set, so it was PERMANENT: TaskDrawer renders the Stage pill as
    # `canceled ? 'Canceled' : stLabel(t.status)`, meaning every later stage pick transitioned the
    # underlying status successfully while the Details panel still read "Canceled" — a literal,
    # deterministic "the stage is not changing", and the rail's Reopen button was a visual no-op.
    # It also kept engine._is_closed/isTaskClosed counting the ticket as closed, so a live task could
    # be silently shipped past.
    # Placed AFTER the legality check so a REJECTED move never hands back a task whose flag was
    # stripped in memory but never persisted (apply_transition returns the unpersisted task on
    # failure and act_transition ships it to the client as r.task). Gated on `not auto` so git /
    # Sentry / ripple automation can never resurrect a ticket the PM deliberately canceled.
    if not auto and "canceled" in (task.get("cross_flags") or []):
        task["cross_flags"] = [f for f in task["cross_flags"] if f != "canceled"]
        _log(task, "reopened", actor, auto)

    now = store._now()
    frm_role, to_role = flows.wf_role(wf, frm), flows.wf_role(wf, to)
    task["status"] = to
    _st = flows.wf_state(wf, to)
    task["status_cat"] = (_st.get("cat") if _st else None) or ("done" if to in done_states else "active")
    sched = task.setdefault("sched", store._empty_sched())
    # leaving the START state for real work → stamp actual_start (once)
    if frm_role == "start" and to_role not in ("start", "done") and not sched.get("actual_start"):
        sched["actual_start"] = now
    if to in done_states:
        sched["actual_end"] = now
        if not task.get("actual_hours"):
            task["actual_hours"] = task.get("dev_hours") or 0
    # a bounce OUT of the verifying gate back into active work
    if frm_role == "verifying" and to_role in ("active", "review", "merged"):
        task.setdefault("gate", store._empty_gate())["bounced"] = True
    # entering the verifying gate opens a fresh soak window (only workflows that HAVE a verifying role)
    if to_role == "verifying":
        _open_gate(task)
    _log(task, to, actor, auto)
    return (True, task, [{"kind": "transition", "to": to}])


# ── high-level orchestration (load → transition → persist → ripple → recompute) ──
def apply_transition(tid, to, *, actor=None, auto=False, workflow=None, force=False):
    task = store.get_task(tid)
    if not task:
        return None, [{"kind": "not_found"}]
    wf = workflow if workflow is not None else workflow_resolve.resolve_for_task(task)
    all_tasks = store.list_tasks(task["initiative_id"])
    # force=True skips the legality check (a manual override / "skip the dev flow" — the closed-child
    # invariant is STILL enforced inside transition(), so you can't skip past an open bug).
    ok, task, events = transition(task, to, actor=actor, auto=auto, all_tasks=all_tasks, workflow=wf, force=force)
    if not ok:
        return task, events
    store.persist_task(task)
    # The calendar mirror is owned by the task lifecycle, not the calendar UI.  Closing/canceling a task
    # therefore removes its busy block immediately, including automatic Verifying → Done transitions.
    try:
        from . import calendar_sync
        mirrored = calendar_sync.mirror_task_event(task)
        if (task.get("calendar_event_id") or "") != mirrored:
            task["calendar_event_id"] = mirrored
            store.persist_task(task)
    except Exception:
        pass  # calendar is deliberately fail-open; a task transition must remain durable
    if to in flows.wf_done_states(wf) or to == "canceled" or "canceled" in (task.get("cross_flags") or []):
        _ripple_up(task)
    recompute(task["initiative_id"])
    _advance_initiative_to_measure_if_complete(task["initiative_id"])
    return store.get_task(tid), events


def _advance_initiative_to_measure_if_complete(iid):
    """Complete the Act → Measure hand-off only after every surviving task is closed.

    This is checked after the child-to-parent ripple has settled, so a parent returning to Verifying keeps the
    initiative in Act.  A canceled task counts as closed; an empty Act board does not invent a completion.
    """
    try:
        tasks = store.list_tasks(iid)
        if tasks and all(_is_closed(t) for t in tasks):
            store.set_initiative_stage(iid, "measure")
    except Exception:
        pass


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

    # the verifying gate is a BUILT-IN tech system feature (todo→…→verifying→done + bounce-to-in_progress).
    # Its internal transitions must use the built-in tech flow, NOT the PM's possibly-edited product workflow
    # (which could have renamed/removed those states and would then reject the bounce/complete, stranding the
    # task in verifying). This also avoids a product DB lookup on every poller tick.
    gwf = flows.builtin_workflow(task.get("flow") or "tech")
    outcome = evaluate_verify(task)
    if outcome == "done":
        fresh, _ = apply_transition(tid, "done", actor=actor, auto=True, workflow=gwf)
        return fresh, "done"
    if outcome == "bounce_ci":
        store.add_comment(tid, "⚠️ CI failed — bouncing to In Progress (no sub-bug filed).",
                          system=True, initiative_id=task["initiative_id"])
        fresh, _ = apply_transition(tid, "in_progress", actor="system", auto=True, workflow=gwf)
        return fresh, "bounce_ci"
    if outcome == "bounce_bug":
        src = "QA Fail" if (g["qa"]["result"] == "fail") else "Sentry"
        bug, parent = file_bug_and_bounce(tid, source=src,
                                          evidence={"reason": f"{src} during the verify window",
                                                    "tie": g["sentry"].get("tie", "none")}, actor=actor)
        return parent, "bounce_bug"
    store.persist_task(task)   # persist the window-elapsed 'clean' flip if it happened
    return store.get_task(tid), outcome


# ── the REAL-Sentry scan (poller + on-demand endpoint call this) ─────────────────
_CARD_FIELDS = ("signal_id", "signal_ids", "fingerprint", "short_id", "tier", "score", "title", "culprit",
                "count", "total_count", "user_count", "occurrences", "status", "substatus", "level",
                "unhandled", "regressed", "first_seen", "project", "permalink", "matched_keys", "tie",
                "capped_reason", "already_filed")


def _card(rec):
    """Trim a scorer receipt to the fields the UI renders (keeps the persisted gate doc small)."""
    c = {k: rec.get(k) for k in _CARD_FIELDS if k in rec}
    if isinstance(c.get("signal_ids"), list):
        c["signal_ids"] = c["signal_ids"][:8]      # a traceable sample, not the whole (capped-50) list
    return c


def record_filed_fingerprint(tid, fp):
    """Add a fingerprint to a task's Sentry filed-ledger so a later auto-scan won't re-file the SAME logical
    issue. Called when a human files a bug from a matched-error card (a medium card that could later score
    into strong). Serialized with the scan lock so it can't race a concurrent scan's ledger write."""
    fp = (fp or "").strip()
    if not fp:
        return
    with _scan_lock(tid):
        t = store.get_task(tid)
        if not t:
            return
        sg = t.setdefault("gate", store._empty_gate()).setdefault("sentry", {})
        filed = sg.get("filed_fingerprints") or []
        if fp not in filed:
            filed.append(fp)
            sg["filed_fingerprints"] = filed
            store.persist_task(t)


def run_sentry_scan(tid, *, actor=None):
    """Attribute ingested Sentry errors to this task's merged change and drive the gate. READ-ONLY on the
    Sentry corpus (workspace KG); WRITES only the gate + any auto-filed sub-bug. Returns (task, outcome)
    where outcome ∈ {noop, error, no_match, reviewed, bounce_bug, done, hold, ...}. The poller and the
    on-demand endpoint both call this; it reuses the existing auto-bug loop for filing/bouncing. The whole
    read→evaluate→write is serialized per task (a poller tick + an on-demand click can't double-file)."""
    with _scan_lock(tid):
        task = store.get_task(tid)
        if not task or task.get("flow") != "tech" or task.get("status") != "verifying":
            return task, "noop"
        kg_db = None
        try:
            kg_db = _authctx.active_kg_db() if _authctx else None
        except Exception:
            kg_db = None
        if sentry_gate is None:
            return task, "noop"
        g = task.setdefault("gate", store._empty_gate())
        sg = g.setdefault("sentry", {})
        filed = set(sg.get("filed_fingerprints") or [])
        try:
            res = sentry_gate.evaluate_task(kg_db, task, filed_fingerprints=filed)
        except Exception as e:                                    # never let a scan raise into the caller
            print("[act.sentry_gate] scan failed for", tid, ":", e)
            return task, "error"

        sg["connected"] = res.get("sentry_connected")
        sg["scanned_at"] = store._now()
        sg["anchor_at"] = res.get("anchor_at") or ""
        sg["anchor_source"] = res.get("anchor_source") or ""
        sg["distinct"] = res.get("distinct", 0)

        # evaluate_task already EXCLUDED already-filed fingerprints from `file` (before the cap) and routed
        # them + medium + overflow into `review`, so `file` is exactly the fresh strong issues to auto-file.
        fresh_strong = [r for r in res.get("file", []) if r.get("fingerprint") not in filed]  # belt+suspenders
        cands = [_card(r) for r in (res.get("review", []) + res.get("possible", []))]
        sg["candidates"] = cands[:_CAND_CAP]

        if not fresh_strong:
            store.persist_task(task)
            # no NEW regression → let a clean, elapsed soak window advance the task to Done.
            fresh, outcome = run_verify(tid, actor=actor)
            if outcome in ("noop", "hold") and res.get("review"):
                return fresh, "reviewed"          # nothing filed, but there are cards to look at
            return fresh, (outcome if outcome != "noop" else "no_match")

        # a genuine, not-yet-filed regression → mark the gate fired, record the fingerprints (so a
        # concurrent/subsequent scan can't re-file), then file ONE sub-bug per distinct strong issue.
        first = fresh_strong[0]
        sg["state"] = "fired"
        sg["fired_at"] = store._now()
        sg["issue_url"] = first.get("permalink") or ""
        sg["tie"] = first.get("tie") or "time"
        for r in fresh_strong:
            filed.add(r.get("fingerprint"))
        sg["filed_fingerprints"] = list(filed)
        store.persist_task(task)

        for r in fresh_strong:
            ev = {"title": r.get("title") or "Regression detected", "tie": r.get("tie") or "time",
                  "reason": "Detected by the Sentry verifying gate.", "issue_url": r.get("permalink") or "",
                  "sentry": _card(r)}
            _bug, _parent = file_bug_and_bounce(tid, source="Sentry", evidence=ev, actor=actor)
    return store.get_task(tid), "bounce_bug"


# ── auto-bug loop ────────────────────────────────────────────────────────────────
def _bug_title(source, evidence):
    base = (evidence or {}).get("title") or f"Regression from {source}"
    return base[:200]


_TIE_NOTE = {"commit": "Confirmed by the deploy commit.",
             "release": "Matched to this task's release.",
             "reference": "The error text names this task's change.",
             "time": "Appeared inside the post-deploy watch window (time-correlated, not commit-confirmed).",
             "none": ""}


def _bug_body(evidence):
    e = evidence or {}
    s = e.get("sentry") or {}
    if s:                                                       # rich Sentry-gate receipt
        conf = (s.get("tier") or "").capitalize() or "Detected"
        lines = [f"**Detected by the Sentry verifying gate — {conf} confidence "
                 f"(score {s.get('score')}).**"]
        head = f"`{s.get('culprit')}`" if s.get("culprit") else ""
        stats = " · ".join(x for x in [
            f"{s.get('total_count') or s.get('count')} events",
            (f"{s.get('user_count')} users affected" if s.get("user_count") else ""),
            (f"{s.get('occurrences')} occurrences" if (s.get("occurrences") or 0) > 1 else ""),
            (f"first seen {s.get('first_seen')}" if s.get("first_seen") else ""),
        ] if x)
        if head or stats:
            lines.append(" — ".join(x for x in [head, stats] if x))
        meta = " · ".join(x for x in [
            (f"Project: {s.get('project')}" if s.get("project") else ""),
            (f"Status: {s.get('status')}" if s.get("status") else ""),
            ("Unhandled" if s.get("unhandled") else ""),
            ("Regression" if s.get("regressed") else ""),
        ] if x)
        if meta:
            lines.append(meta)
        note = _TIE_NOTE.get(e.get("tie") or "none", "")
        if note:
            lines.append(f"_{note}_")
        if s.get("matched_keys"):
            lines.append("Attribution signals: " + ", ".join(s["matched_keys"]))
        if e.get("issue_url"):
            lines.append(f"[View in Sentry]({e['issue_url']})")
        return "\n\n".join(lines)[:4000]
    # legacy / manual / QA-fail shape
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
    # Write ONLY the scheduler's own fields onto a fresh read — persist_many() rewrote every task's
    # WHOLE document from the pre-schedule snapshot above, silently reverting any edit that landed in
    # between (see store.persist_schedule). It also skips unchanged tasks, so a steady-state recompute
    # no longer rewrites the entire board on every single field edit.
    store.persist_schedule(iid, tasks)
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
