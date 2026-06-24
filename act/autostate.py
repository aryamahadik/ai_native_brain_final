"""act.autostate — the INCOMING-DATA SEAM (git branch/PR/merge + Sentry → Tech auto-states + auto-bug).

KEPT OPEN, NOT YET WIRED to a live poll/webhook (per the build directive). This module is the pure REDUCER
that a future producer feeds. The /api/act/hooks/* endpoints already call straight into apply_event(...), so
the wire is ready end-to-end — there is just no automatic producer yet (a branch push / PR / Sentry alert can
be POSTed manually to drive it, which is how the demo + tests exercise the loop).

Mapping: a real-world event names a task by its `task_ref` (act-xxxxx embedded in the branch name / PR title /
commit message). We scan the workspace's Tech tasks for that ref (exact first; nothing fuzzy auto-binds —
ambiguous matches are left for human Triage). Then we apply the matching transition or file an auto-bug.
"""
import os
import re

from . import store, engine

ACT_TASKREF_RX = re.compile(r"act-([0-9a-f]{5})", re.I)


def match_task(text, target=None):
    """Find the Tech task whose task_ref appears in `text` (branch/PR/commit). Exact only; None if 0 or >1."""
    if not text:
        return None
    refs = {("act-" + m.group(1).lower()) for m in ACT_TASKREF_RX.finditer(text)}
    if not refs:
        return None
    tasks = [t for t in store.list_workspace_tasks(target)
             if t.get("flow") == "tech" and t.get("task_ref") in refs]
    return tasks[0] if len(tasks) == 1 else None


def apply_event(kind, payload, *, target=None, actor=None):
    """The reducer. kind ∈ {branch, pr_open, pr_merge, sentry, ci}. payload carries the git/Sentry fields +
    a `ref` text to match the task. Returns {ok, action, task_id?} — receipt-carrying, never raises."""
    payload = payload or {}
    ref_text = " ".join(str(payload.get(k) or "") for k in ("ref", "branch", "title", "message", "head_branch"))
    task = match_task(ref_text, target)
    if not task and payload.get("task_id"):
        task = store.get_task(payload["task_id"], target)
    if not task:
        return {"ok": False, "action": "no_match", "reason": "no task_ref matched"}

    tid = task["id"]
    git = task.get("git") or store._empty_git()

    if kind == "branch":
        git.update({"branch": payload.get("branch") or payload.get("ref") or "",
                    "integration": payload.get("integration") or git.get("integration") or "github",
                    "repo": payload.get("repo") or git.get("repo")})
        task["git"] = git; store.persist_task(task)
        if task["status"] == "todo":
            fresh, _ = engine.apply_transition(tid, "in_progress", actor="system", auto=True)
            return {"ok": True, "action": "in_progress", "task_id": tid}
        return {"ok": True, "action": "git_attached", "task_id": tid}

    if kind == "pr_open":
        git.update({"pr_url": payload.get("pr_url") or "", "pr_number": payload.get("pr_number") or 0,
                    "pr_state": "open", "reviewers": payload.get("reviewers") or git.get("reviewers") or []})
        task["git"] = git; store.persist_task(task)
        if task["status"] == "in_progress":
            fresh, _ = engine.apply_transition(tid, "in_review", actor="system", auto=True)
            store.add_comment(tid, "🔁 PR opened — reviewers notified.", system=True,
                              initiative_id=task["initiative_id"])
            return {"ok": True, "action": "in_review", "task_id": tid}
        return {"ok": True, "action": "pr_attached", "task_id": tid}

    if kind == "pr_merge":
        git.update({"pr_state": "merged", "merge_sha": payload.get("merge_sha") or "",
                    "merged_at": payload.get("merged_at") or store._now(),
                    "ci_available": bool(payload.get("ci_available"))})
        task["git"] = git; store.persist_task(task)
        if task["status"] == "in_review":
            engine.apply_transition(tid, "merged", actor="system", auto=True)
            # the engine opens Verifying on merge
            engine.apply_transition(tid, "verifying", actor="system", auto=True)
            return {"ok": True, "action": "verifying", "task_id": tid}
        return {"ok": True, "action": "merge_attached", "task_id": tid}

    if kind == "ci":
        state = payload.get("state") if payload.get("state") in ("pass", "fail", "pending") else "pending"
        fresh, outcome = engine.run_verify(tid, ci=state, actor=actor)
        return {"ok": True, "action": outcome, "task_id": tid}

    if kind == "sentry":
        fresh, outcome = engine.run_verify(tid, sentry="fired", actor=actor) if task["status"] == "verifying" \
            else (None, None)
        if outcome == "bounce_bug":
            return {"ok": True, "action": "auto_bug", "task_id": tid}
        # not in verifying → file a bug directly against the task
        bug, parent = engine.file_bug_and_bounce(tid, source="Sentry",
                                                 evidence={"reason": payload.get("title") or "Sentry error",
                                                           "issue_url": payload.get("issue_url") or "",
                                                           "tie": payload.get("tie") or "time"}, actor=actor)
        return {"ok": True, "action": "auto_bug", "task_id": tid, "bug_id": (bug or {}).get("id")}

    return {"ok": False, "action": "unknown_kind"}
