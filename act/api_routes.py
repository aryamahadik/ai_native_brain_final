"""act.api_routes — REST endpoints for the ACT phase. register(app) mounts everything under /api/act/*.

Workspace-scoped via the same ASGI AuthMiddleware contextvar as the rest of the app (store/engine resolve the
active DB automatically). All mutations are POST/DELETE (no PATCH — CORS). Best-effort activity logging.

The incoming-data wire is OPEN: /api/act/hooks/{kind} feeds act.autostate.apply_event(...) — ready for a future
git/Sentry producer (poll/webhook); for now it's driveable manually (also how the auto-bug loop is demoed).
"""
from fastapi import HTTPException
from pydantic import BaseModel

from . import store, engine, scheduler, flows, drafting, people, autostate, availability

try:
    from auth import context as actx
except Exception:  # pragma: no cover
    actx = None

try:
    import activity
except Exception:
    activity = None


def _me():
    try:
        return (actx.active_user() if actx else {}) or {}
    except Exception:
        return {}


def _log(action, **kw):
    if activity:
        try:
            activity.record(action, category="initiative", **kw)
        except Exception:
            pass


def _cascade(iid, meta):
    """Re-stamp the read-only priority/label/version mirror onto every child task (initiative is source of truth)."""
    for t in store.list_tasks(iid):
        changed = False
        for k in ("priority", "label", "version"):
            if t.get(k) != meta.get(k):
                t[k] = meta.get(k); changed = True
        if changed:
            store.persist_task(t)


# ── pydantic bodies ───────────────────────────────────────────────────────────────
class MetaIn(BaseModel):
    priority: str | None = None
    label: str | None = None
    version: str | None = None
    target_date: str | None = None
    timebox: dict | None = None


class TaskIn(BaseModel):
    title: str | None = None
    description: str | None = None
    flow: str | None = None
    parent_id: str | None = None
    kind: str | None = None
    assignee: dict | None = None
    dev_hours: float | None = None
    dev_hours_meta: dict | None = None
    blocked_by: list | None = None
    cross_flags: list | None = None
    rationale: str | None = None
    position: float | None = None


class BulkTasksIn(BaseModel):
    tasks: list = []


class TransitionIn(BaseModel):
    to: str = ""


class BlockedByIn(BaseModel):
    blocked_by: list = []


class VerifyIn(BaseModel):
    ci: str | None = None
    sentry: str | None = None
    qa_result: str | None = None
    tester: dict | None = None


class BugIn(BaseModel):
    title: str | None = ""
    reason: str | None = ""
    issue_url: str | None = ""


class CommentIn(BaseModel):
    body: str = ""


class RankIn(BaseModel):
    task: dict = {}
    members: list = []


class HookIn(BaseModel):
    kind: str = ""
    payload: dict = {}


class ApproveProposalIn(BaseModel):
    title: str | None = None       # optional owner edits before approving
    flow: str | None = None
    dev_hours: float | None = None


class SolutionTaskIn(BaseModel):
    solution_id: str | None = None   # the Decide solution the attachment belongs to (context)
    signal_id: str | None = None     # the ATTACHED signal/cluster to push into Act (idempotency key)
    statement: str | None = None     # the task title (the attachment's text)
    detail: str | None = None


def _proposals(iid, it=None, sol=None, tasks=None, meta=None):
    """New-signal → proposed-task proposals: signals ATTACHED to the chosen solution that don't yet have a task
    (and weren't dismissed). The AI drafts each + dedups against existing tasks. The user approves before any
    task is created."""
    it = it or store.read_initiative(iid) or {}
    sol = sol if sol is not None else store.chosen_solution(iid)
    if not sol:
        return []
    tasks = tasks if tasks is not None else store.list_tasks(iid)
    meta = meta if meta is not None else (store.get_meta(iid) or {})
    tasked = {t.get("from_signal_id") for t in tasks if t.get("from_signal_id")}
    dismissed = set(meta.get("dismissed_signals") or [])
    existing = [{"title": t.get("title"), "ref": t.get("task_ref")} for t in tasks]
    out = []
    for a in (sol.get("attachments") or []):
        sid = a.get("signal_id")
        if not sid or sid in tasked or sid in dismissed:
            continue
        draft = drafting.draft_from_signal(it, sol, a)
        out.append({"signal_id": sid, "label": a.get("label") or "", "worth": a.get("worth") or "",
                    "worth_score": a.get("worth_score"), "source": a.get("source") or "",
                    "proposed": draft, "duplicate_of": drafting.is_duplicate(draft["title"], existing)})
    return out


def _cockpit(iid):
    it = store.read_initiative(iid)
    if not it:
        return None
    meta = store.get_meta(iid)
    tasks = store.list_tasks(iid)
    sol = store.chosen_solution(iid)
    rollup = (meta or {}).get("rollup") or {}
    person_ids = [(t.get("assignee") or {}).get("id") for t in tasks if (t.get("assignee") or {}).get("id")]
    warn = availability.region_warning(person_ids) if tasks else ""
    # proposals panel was removed from the Act UI — pushing a signal to Act is now an explicit per-attachment
    # "Add to Act" button in Decide. The /proposals endpoints remain (dormant) but the cockpit doesn't compute them.
    return {
        "ok": True,
        "initiative": {"id": it["id"], "name": it["name"], "stage": it["stage"],
                       "confidence_pct": it.get("confidence_pct")},
        "meta": meta, "tasks": tasks, "solution": sol, "rollup": rollup,
        "flows": flows.flow_spec(), "region_warning": warn, "proposals": [],
        "started": bool(meta),
    }


def register(app):
    # ── cockpit + lifecycle ──────────────────────────────────────────────────────
    @app.get("/api/act/{iid}")
    def act_cockpit(iid: str):
        c = _cockpit(iid)
        if not c:
            return {"ok": False, "error": "not_found"}
        return c

    @app.post("/api/act/{iid}/start")
    def act_start(iid: str):
        it = store.read_initiative(iid)
        if not it:
            return {"ok": False, "error": "not_found"}
        sol = store.chosen_solution(iid)
        existing = store.get_meta(iid) or {}
        prio = existing.get("priority") or ({"high": "high", "medium": "medium", "low": "low"}.get(it["impact"], "medium"))
        label = existing.get("label") or (it.get("category") or "").replace("_", " ")
        meta = store.upsert_meta(iid, {
            "current_solution_id": (sol or {}).get("id") or "",
            "solution": sol or {}, "priority": prio, "label": label, "plan_status": "building",
        })
        store.set_initiative_stage(iid, "act")
        _log("act.started", title=f"Started Act on “{it['name']}”", target_type="initiative", target_id=iid)
        return {"ok": True, "meta": meta, "solution": sol}

    @app.post("/api/act/{iid}/meta")
    def act_set_meta(iid: str, req: MetaIn):
        patch = {k: v for k, v in req.dict().items() if v is not None}
        if "priority" in patch and patch["priority"] not in store.PRIORITIES:
            patch.pop("priority")
        meta = store.upsert_meta(iid, patch)
        _cascade(iid, meta)
        engine.recompute(iid)
        _log("act.meta_set", title="Updated plan settings", target_type="initiative", target_id=iid)
        return {"ok": True, "meta": store.get_meta(iid)}

    @app.post("/api/act/{iid}/launch")
    def act_launch(iid: str):
        tasks = store.list_tasks(iid)
        open_t = [t for t in tasks if not (t.get("status") == "done" or "canceled" in (t.get("cross_flags") or []))]
        open_bugs = [t for t in tasks if t.get("kind") == "subbug"
                     and not (t.get("status") == "done" or "canceled" in (t.get("cross_flags") or []))]
        if open_t or open_bugs:
            return {"ok": False, "error": "not_complete",
                    "open_tasks": len(open_t), "open_bugs": len(open_bugs)}
        store.set_initiative_stage(iid, "measure")
        store.upsert_meta(iid, {"plan_status": "shipped"})
        _log("act.launched", title="Shipped — moved to Measure", target_type="initiative", target_id=iid)
        return {"ok": True, "stage": "measure"}

    # ── build sequence ───────────────────────────────────────────────────────────
    @app.post("/api/act/{iid}/draft-tasks")
    def act_draft(iid: str):
        it = store.read_initiative(iid)
        if not it:
            return {"ok": False, "error": "not_found"}
        sol = store.chosen_solution(iid)
        return {"ok": True, **drafting.draft_tasks(it, sol)}

    @app.get("/api/act/{iid}/tasks")
    def act_list_tasks(iid: str):
        return {"ok": True, "tasks": store.list_tasks(iid)}

    # ── new-signal proposals (a signal attached to the chosen solution during Act → a proposed task) ──
    @app.get("/api/act/{iid}/proposals")
    def act_proposals(iid: str):
        return {"ok": True, "proposals": _proposals(iid)}

    @app.post("/api/act/{iid}/proposals/{sid}/approve")
    def act_approve_proposal(iid: str, sid: str, req: ApproveProposalIn):
        # find the live proposal for this signal (re-derive so it's fresh + still un-tasked)
        prop = next((p for p in _proposals(iid) if p["signal_id"] == sid), None)
        if not prop:
            return {"ok": False, "error": "no_proposal"}
        meta = store.get_meta(iid) or store.upsert_meta(iid, {})
        d = prop["proposed"]
        fields = {
            "title": (req.title or d["title"]), "flow": (req.flow if req.flow in store.FLOWS else d["flow"]),
            "dev_hours": req.dev_hours if req.dev_hours is not None else d["dev_hours"],
            "dev_hours_meta": d.get("dev_hours_meta") or {}, "rationale": d.get("rationale") or "",
            "from_signal_id": sid,
            "priority": meta.get("priority"), "label": meta.get("label"), "version": meta.get("version"),
        }
        task = store.create_task(iid, fields)
        engine.recompute(iid)
        _log("act.proposal_approved", title=f"Approved a new-signal task: {fields['title'][:60]}",
             target_type="initiative", target_id=iid)
        return {"ok": bool(task), "task": task, "tasks": store.list_tasks(iid)}

    @app.post("/api/act/{iid}/solution-task")
    def act_solution_task(iid: str, req: SolutionTaskIn):
        """Push a DECIDE solution straight into the running Act as a new task (the 'Add to Act' button on the
        Decide solution card). Idempotent per solution — clicking twice never duplicates."""
        it = store.read_initiative(iid)
        if not it:
            return {"ok": False, "error": "not_found"}
        sol = store.chosen_solution(iid) or {}
        # the idempotency / from_signal key = the ATTACHED signal (preferred) else the solution
        sid = (req.signal_id or req.solution_id or sol.get("id") or "S").strip()
        statement = (req.statement or sol.get("statement") or it.get("name") or "").strip()
        if not statement:
            return {"ok": False, "error": "empty"}
        # idempotent: this exact solution already pushed → return the existing task, don't duplicate
        existing = next((t for t in store.list_tasks(iid) if t.get("from_signal_id") == sid), None)
        if existing:
            return {"ok": True, "task": existing, "already": True}
        meta = store.get_meta(iid) or store.upsert_meta(iid, {
            "current_solution_id": sid, "solution": sol,
            "priority": {"high": "high", "medium": "medium", "low": "low"}.get(it.get("impact"), "medium"),
            "label": (it.get("category") or "").replace("_", " ")})
        draft = drafting.draft_from_signal(it, sol, {"signal_id": sid, "label": statement,
                                                     "detail": req.detail or sol.get("detail")})
        task = store.create_task(iid, {**draft, "from_signal_id": sid, "priority": meta.get("priority"),
                                       "label": meta.get("label"), "version": meta.get("version")})
        store.set_initiative_stage(iid, "act")
        engine.recompute(iid)
        _log("act.solution_task_added", title=f"Added solution as an Act task: {statement[:60]}",
             target_type="initiative", target_id=iid)
        return {"ok": bool(task), "task": task}

    @app.post("/api/act/{iid}/proposals/{sid}/dismiss")
    def act_dismiss_proposal(iid: str, sid: str):
        meta = store.get_meta(iid) or store.upsert_meta(iid, {})
        dn = [d for d in (meta.get("dismissed_signals") or []) if isinstance(d, str)]
        if sid not in dn:
            dn.append(sid)
        store.upsert_meta(iid, {"dismissed_signals": dn})
        _log("act.proposal_dismissed", title="Dismissed a new-signal proposal", target_type="initiative", target_id=iid)
        return {"ok": True, "proposals": _proposals(iid)}

    @app.post("/api/act/{iid}/tasks")
    def act_create_tasks(iid: str, req: BulkTasksIn):
        meta = store.get_meta(iid) or store.upsert_meta(iid, {})
        rows = []
        for r in (req.tasks or []):
            r = dict(r)
            for k in ("priority", "label", "version"):   # cascade mirror at create (read-only thereafter)
                r[k] = meta.get(k)
            rows.append(r)
        created = store.bulk_create(iid, rows)
        store.upsert_meta(iid, {"plan_status": "building", "build_step": 2})
        engine.recompute(iid)
        _log("act.tasks_created", title=f"Added {len(created)} task(s)", target_type="initiative", target_id=iid)
        return {"ok": True, "tasks": store.list_tasks(iid), "created": len(created)}

    @app.post("/api/act/tasks/{tid}")
    def act_update_task(tid: str, req: TaskIn):
        t = store.get_task(tid)
        if not t:
            return {"ok": False, "error": "not_found"}
        patch = req.dict()
        # WHITELIST — priority/label/version are read-only cascades (never writable on a task)
        if patch.get("title") is not None:
            t["title"] = patch["title"].strip()[:240]
        if patch.get("description") is not None:
            t["description"] = patch["description"][:6000]
        if patch.get("flow") in store.FLOWS and t["kind"] != "subbug":
            t["flow"] = patch["flow"]      # a sub-bug is always Tech
        if patch.get("assignee") is not None:
            t["assignee"] = store.norm_person(patch["assignee"])
        if patch.get("dev_hours") is not None:
            t["dev_hours"] = store._num(patch["dev_hours"], t.get("dev_hours") or 0)
            meta = (t.get("dev_hours_meta") or {})
            meta["overridden"] = True
            t["dev_hours_meta"] = meta
        if isinstance(patch.get("dev_hours_meta"), dict):
            t["dev_hours_meta"] = patch["dev_hours_meta"]
        if isinstance(patch.get("cross_flags"), list):
            t["cross_flags"] = [f for f in patch["cross_flags"] if f in flows.CROSS_FLAGS]
        if patch.get("rationale") is not None:
            t["rationale"] = patch["rationale"][:600]
        if patch.get("position") is not None:
            t["position"] = patch["position"]
        store.persist_task(t)
        engine.recompute(t["initiative_id"])
        return {"ok": True, "task": store.get_task(tid)}

    @app.delete("/api/act/tasks/{tid}")
    def act_delete_task(tid: str):
        t = store.get_task(tid)
        if not t:
            return {"ok": False, "error": "not_found"}
        iid = t["initiative_id"]
        ok = store.delete_task(tid)
        engine.recompute(iid)
        _log("act.task_deleted", title="Deleted a task", target_type="initiative", target_id=iid)
        return {"ok": ok, "tasks": store.list_tasks(iid)}

    @app.post("/api/act/tasks/{tid}/blocked-by")
    def act_set_blocked(tid: str, req: BlockedByIn):
        t = store.get_task(tid)
        if not t:
            return {"ok": False, "error": "not_found"}
        t["blocked_by"] = [b for b in (req.blocked_by or []) if isinstance(b, str) and b != tid]
        store.persist_task(t)
        engine.recompute(t["initiative_id"])
        return {"ok": True, "task": store.get_task(tid)}

    @app.post("/api/act/tasks/{tid}/transition")
    def act_transition(tid: str, req: TransitionIn):
        fresh, events = engine.apply_transition(tid, req.to, actor=_me(), auto=False)
        ok = not any(e.get("kind") in ("illegal", "blocked_by_child", "not_found") for e in (events or []))
        _log("act.status_changed", title=f"Moved a task to {flows.STATUS_LABEL.get(req.to, req.to)}",
             target_type="initiative", target_id=(fresh or {}).get("initiative_id", ""))
        return {"ok": ok, "task": fresh, "events": events}

    @app.post("/api/act/tasks/{tid}/verify")
    def act_verify(tid: str, req: VerifyIn):
        fresh, outcome = engine.run_verify(tid, ci=req.ci, sentry=req.sentry,
                                           qa_result=req.qa_result, tester=req.tester, actor=_me())
        return {"ok": True, "task": fresh, "outcome": outcome}

    @app.post("/api/act/tasks/{tid}/bug")
    def act_manual_bug(tid: str, req: BugIn):
        bug, parent = engine.file_bug_and_bounce(
            tid, source="Human", actor=_me(),
            evidence={"title": req.title or "", "reason": req.reason or "Reported by a teammate",
                      "issue_url": req.issue_url or "", "tie": "none"})
        if not bug:
            return {"ok": False, "error": "not_found"}
        _log("act.bug_filed", title="Filed a bug", target_type="initiative",
             target_id=(parent or {}).get("initiative_id", ""))
        return {"ok": True, "bug": bug, "parent": parent}

    # ── comments ──────────────────────────────────────────────────────────────────
    @app.get("/api/act/tasks/{tid}/comments")
    def act_list_comments(tid: str):
        return {"ok": True, "comments": store.list_comments(tid)}

    @app.post("/api/act/tasks/{tid}/comments")
    def act_add_comment(tid: str, req: CommentIn):
        t = store.get_task(tid)
        if not t:
            return {"ok": False, "error": "not_found"}
        c = store.add_comment(tid, req.body, system=False, initiative_id=t["initiative_id"])
        return {"ok": bool(c), "comment": c}

    # ── people / scheduling ───────────────────────────────────────────────────────
    @app.post("/api/act/{iid}/rank-people")
    def act_rank(iid: str, req: RankIn):
        return {"ok": True, **people.rank_people(req.members or [], req.task or {})}

    @app.get("/api/act/people/{uid}/earliest-start")
    def act_earliest(uid: str, hours: float = 0):
        return {"ok": True, "earliest": people.earliest_start(uid, hours)}

    @app.post("/api/act/{iid}/schedule")
    def act_schedule(iid: str):
        tasks, rl = engine.recompute(iid)
        store.upsert_meta(iid, {"plan_status": "scheduled", "build_step": 7})
        _log("act.scheduled", title="Computed the schedule", target_type="initiative", target_id=iid)
        return {"ok": True, "tasks": tasks, "rollup": rl}

    @app.get("/api/act/{iid}/gantt")
    def act_gantt(iid: str):
        meta = store.get_meta(iid) or {}
        tasks = store.list_tasks(iid)
        person_ids = [(t.get("assignee") or {}).get("id") for t in tasks if (t.get("assignee") or {}).get("id")]
        return {"ok": True, "tasks": tasks, "rollup": meta.get("rollup") or {},
                "meta": meta, "region_warning": availability.region_warning(person_ids) if tasks else ""}

    # ── triage (loose, unrouted bugs only) ────────────────────────────────────────
    @app.get("/api/act/triage")
    def act_triage():
        loose = [t for t in store.list_workspace_tasks()
                 if t.get("kind") == "subbug" and not (t.get("parent_id") or "")
                 and "canceled" not in (t.get("cross_flags") or [])]
        return {"ok": True, "bugs": loose}

    # ── incoming-data SEAM (open; no automatic producer yet) ──────────────────────
    @app.post("/api/act/hooks")
    def act_hook(req: HookIn):
        return autostate.apply_event(req.kind, req.payload or {}, actor=_me())
