"""act.store — ArcadeDB CRUD for the ACT phase (Jira-like execution under an Initiative).

The ACT phase turns a DECIDED initiative's CHOSEN SOLUTION into scheduled, executable work:
  Initiative → Task → Sub-bug (recursive, unlimited depth), three rigid flows (Tech/Non-tech/Design),
  a self-computing Gantt, and an auto-bug loop.

Per-workspace isolation via the auth.context contextvar (active_db), exactly like initiatives.store /
activity.store. Storage = ArcadeDB DOCUMENT types (NO index — small per workspace; reads scan+sort):
  - act_meta     : one row per initiative (the Act initiative-level state: priority/label/version,
                   target_date/timebox, plan_status, rollup, the snapshot of the chosen SOLUTION).
  - act_tasks    : tasks, sub-tasks AND sub-bugs (one recursive type; parent_id links a child to
                   its parent). kind='task' (top level) | 'subtask' (a breakdown of a parent, only
                   meaningful with a parent_id) | 'subbug' (a bug — universal, may sit anywhere).
  - act_comments : comments per task (incl. engine-posted system comments).

Persistence: create/update = full-document **DELETE+INSERT CONTENT** under a lock. INSERT CONTENT stores
nested objects/lists natively and — unlike `UPDATE … SET col=:p` — has ZERO reserved-word / param-name
landmines (no SET identifiers at all). We never name a column `type`/`order`/`start`/`end` (use
kind/position/starts_at/ends_at). NEVER mutate the initiatives doc except the single `stage` flip.

The incoming real-world data wire (git/PR/Sentry → auto-states + auto-bug) is an OPEN SEAM — see
act/autostate.py. The chosen SOLUTION that flows in from Decide is read here and will become "more
structured" later; act/drafting.py consumes it.
"""
import os
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx

from brain import arcade   # pooled, keep-alive, retrying ArcadeDB client (see _arcade)
from dotenv import load_dotenv

from security.db_creds import get_arcade_auth

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = get_arcade_auth()

try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None

T_META = "act_meta"
T_TASKS = "act_tasks"
T_COMMENTS = "act_comments"
_INIT = "initiatives"

# ── controlled vocab (mirrors act/flows.py) ──────────────────────────────────────
FLOWS = ("tech", "nontech", "design")
PRIORITIES = ("low", "medium", "high", "critical")


def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:
        return None


def _active_user():
    try:
        return _ws_context.active_user() if _ws_context else None
    except Exception:
        return None


def _active_workspace_id():
    try:
        return (_ws_context.active_workspace_id() if _ws_context else "") or ""
    except Exception:
        return ""


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _seq():
    return int(datetime.now(timezone.utc).timestamp() * 1_000_000)


def _arcade(sql, params, target, kind="query"):
    """One DB round-trip, through brain.arcade's POOLED keep-alive client.

    This used to be a bare `httpx.post(...)`, which opens a NEW TCP connection + HTTP Basic auth
    handshake for EVERY query and throws it away. brain/arcade.py's own header already documents that
    trap ("the old per-call httpx.post opened and tore down a TCP connection on EVERY call (~50ms
    wasted/call)") — that module was fixed long ago; these per-package copies never were. MEASURED, same
    query/same DB, bare vs pooled: 1 thread 48ms -> 2ms, 8 threads 869ms -> 34ms, 32 threads 4036ms ->
    59ms (69x). The handshakes pile up under concurrency, which is why a page-load burst of API calls
    crawled while each endpoint was fast on its own.
    Drop-in: `_post` returns `j.get("result", [])` — byte-identical to the old `r.json().get(...)` — and
    every caller here catches bare Exception, so ArcadeError vs HTTPStatusError changes nothing. Also
    inherits the transient-conflict retry for free."""
    return (arcade.command_on(target, sql, params) if kind == "command"
            else arcade.query_on(target, sql, params))


_ready = set()
_lock = threading.Lock()
_write_lock = threading.Lock()   # serialize DELETE+INSERT upserts (no unique index → emulate)


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        ok = True
        for t in (T_META, T_TASKS, T_COMMENTS):
            try:
                _arcade(f"CREATE DOCUMENT TYPE {t} IF NOT EXISTS", None, target, kind="command")
            except Exception as e:
                ok = False
                print(f"[act] ensure_schema {t} failed:", e)
        if ok:
            _ready.add(target)   # cache only on FULL success (a transient is retried next call)
    return target


# ── people helpers (mirror initiatives.store) ────────────────────────────────────
def _initials(name):
    parts = (name or "?").strip().split()
    s = ((parts[0][:1] if parts else "") + (parts[1][:1] if len(parts) > 1 else "")).upper()
    return s or "?"


def owner_fields():
    u = _active_user() or {}
    name = (u.get("name") or "").strip()
    email = (u.get("email") or "").strip()
    display = name or (email.split("@")[0] if email else "Someone")
    return {"id": u.get("id") or u.get("user_id") or "", "name": display, "email": email,
            "initials": _initials(display), "avatar": u.get("avatar") or ""}


# per-task label list caps — a ticket carries a handful of tags, never an unbounded blob.
MAX_LABELS = 20
MAX_LABEL_LEN = 40


def norm_labels(v):
    """Sanitise an incoming per-task label list: strings only, whitespace-collapsed, length-capped and
    de-duplicated (first-seen order kept, so the ticket rail's toggle order survives a round-trip).
    Deliberately NOT restricted to a fixed vocabulary — the rail's pool is a suggestion list, and a
    team-specific label typed elsewhere must still persist."""
    out = []
    for x in (v if isinstance(v, list) else []):
        if not isinstance(x, str):
            continue
        s = " ".join(x.split())[:MAX_LABEL_LEN]
        if s and s not in out:
            out.append(s)
        if len(out) >= MAX_LABELS:
            break
    return out


def norm_person(p):
    if not isinstance(p, dict):
        return {}
    name = (p.get("name") or "").strip()
    email = (p.get("email") or "").strip()
    pid = (p.get("id") or p.get("user_id") or "").strip()
    if not (name or email or pid):
        return {}
    display = name or (email.split("@")[0] if email else "Someone")
    return {"id": pid, "name": display, "email": email, "initials": _initials(display),
            "avatar": p.get("avatar") or ""}


def _fresh_avatars(rows, keys=("assignee", "reporter", "author")):
    """Resolve every embedded person's avatar to the CURRENT `users.avatar` at READ time, so a task
    or comment never renders the avatar its assignee/reporter/author had WHEN THE ROW WAS WRITTEN.
    Act stamps a person's avatar onto the task/comment (owner_fields/norm_person), which then goes
    stale the moment that user changes their avatar — this is the read-side fix (auth/avatars.py),
    correct by construction and applied at the store's serialization boundary so every route,
    the dashboard and My-tasks all show the live face. Best-effort: never raises, and an id that
    can't be resolved keeps its stored snapshot (better than blanking a face)."""
    try:
        from auth import avatars as _av
        _av.refresh_people(rows, keys=keys)
        # `reaction_people` is a {user_id: {id,name,avatar}} MAP on a comment, not a standard person
        # key, so refresh_people can't reach it — resolve by id directly. `people_for` (not the
        # avatar-only `avatars_for`) because the NAME goes stale here too: this map is what names the
        # reactors in the chip's hover title, and it is only rewritten when that same person toggles
        # a reaction again. Same query, same cache — avatars_for is derived from people_for.
        maps = [r["reaction_people"] for r in (rows if isinstance(rows, (list, tuple)) else [rows])
                if isinstance(r, dict) and isinstance(r.get("reaction_people"), dict)]
        if maps:
            ids = {str(uid) for m in maps for uid in m.keys() if uid}
            live = _av.people_for(ids) if ids else {}
            for m in maps:
                for uid, person in m.items():
                    fresh = live.get(str(uid))
                    if not fresh or not isinstance(person, dict):
                        continue
                    # non-empty only, so an unresolvable or avatar-less user keeps its snapshot
                    if fresh.get("avatar"):
                        person["avatar"] = fresh["avatar"]
                    if fresh.get("name"):
                        person["name"] = fresh["name"]
    except Exception:                                                # noqa: BLE001
        pass
    return rows


# ── reading the initiative (the Decide handoff: the CHOSEN SOLUTION) ──────────────
def read_initiative(iid, target=None):
    """Read the initiative doc fields Act needs (READ-ONLY; never written except the stage flip).
    Returns {id,name,stage,category,impact,problem_statement,snapshot,current_solution_id,
    solutions_src,clusters} or None."""
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT id,name,stage,category,impact,problem_statement,snapshot,"
                       f"current_solution_id,selected_solution_ids,solutions_src,clusters,confidence_pct,"
                       f"source_mix,hypotheses_src,tc,signals_total "
                       f"FROM {_INIT} WHERE id=:id LIMIT 1", {"id": iid}, target)
    except Exception as e:
        print("[act] read_initiative failed:", e)
        return None
    if not rows:
        return None
    r = rows[0]
    return {
        "id": r.get("id"), "name": r.get("name") or "", "stage": r.get("stage") or "identify",
        "category": r.get("category") or "quality", "impact": r.get("impact") or "medium",
        # `or 0` collapsed "never assessed" into "measured at 0%" — a manual initiative (no
        # investigation behind it) has confidence_pct=None by design, and an Act card must not
        # render that as a hard 0%. Preserve the distinction; only a REAL 0 stays 0.
        "confidence_pct": (r.get("confidence_pct")
                           if r.get("confidence_pct") is not None else None),
        "problem_statement": r.get("problem_statement") if isinstance(r.get("problem_statement"), dict) else {},
        "snapshot": r.get("snapshot") if isinstance(r.get("snapshot"), dict) else {},
        "current_solution_id": r.get("current_solution_id") or "",
        "selected_solution_ids": r.get("selected_solution_ids") if isinstance(r.get("selected_solution_ids"), list) else [],
        "solutions_src": r.get("solutions_src") if isinstance(r.get("solutions_src"), list) else [],
        "clusters": r.get("clusters") if isinstance(r.get("clusters"), list) else [],
        # aggregated investigation METADATA (never raw rows) for the decompose LLM
        "source_mix": r.get("source_mix") if isinstance(r.get("source_mix"), list) else [],
        "hypotheses_src": r.get("hypotheses_src") if isinstance(r.get("hypotheses_src"), list) else [],
        "tc": r.get("tc") if isinstance(r.get("tc"), dict) else {},
        "signals_total": r.get("signals_total") or 0,
    }


def chosen_solution(iid, target=None):
    """The DECIDE handoff: the PM-picked current solution, or the first solution, or None. Returns
    {id,statement,detail,attachments} — the structured 'solution' data Act plans against (OPEN SEAM:
    this shape will get richer; Act reads whatever is here)."""
    it = read_initiative(iid, target)
    if not it:
        return None
    src = it.get("solutions_src") or []
    cur = it.get("current_solution_id") or ""
    pick = None
    if cur:
        pick = next((s for s in src if isinstance(s, dict) and s.get("id") == cur), None)
    if pick is None and src:
        pick = next((s for s in src if isinstance(s, dict)), None)
    if not isinstance(pick, dict):
        return None
    return {
        "id": pick.get("id") or "", "statement": (pick.get("statement") or "").strip(),
        "detail": (pick.get("detail") or "").strip(),
        "origin": pick.get("origin") or "default",
        "attachments": pick.get("attachments") if isinstance(pick.get("attachments"), list) else [],
    }


def selected_solutions(iid, target=None):
    """The Decide → Act MULTI-SELECT handoff: the FULL list of solutions the PM chose to carry into Act
    (each will become its own task group). Falls back to [chosen_solution] so a single-select or legacy
    initiative behaves exactly as before. The PRIMARY (current) solution is always first. Returns a list
    of {id,statement,detail,origin,attachments}."""
    it = read_initiative(iid, target)
    if not it:
        return []
    src = it.get("solutions_src") or []
    by_id = {str(s.get("id")): s for s in src if isinstance(s, dict) and s.get("id")}
    cur = str(it.get("current_solution_id") or "")
    ordered_ids = []
    for sid in [cur, *[str(x) for x in (it.get("selected_solution_ids") or [])]]:
        if sid and sid in by_id and sid not in ordered_ids:
            ordered_ids.append(sid)
    if not ordered_ids:                       # nothing explicitly selected → single chosen fallback
        one = chosen_solution(iid, target)
        return [one] if one else []
    out = []
    for sid in ordered_ids:
        pick = by_id[sid]
        out.append({
            "id": pick.get("id") or "", "statement": (pick.get("statement") or "").strip(),
            "detail": (pick.get("detail") or "").strip(),
            "origin": pick.get("origin") or "default",
            "attachments": pick.get("attachments") if isinstance(pick.get("attachments"), list) else [],
        })
    return out


def set_initiative_stage(iid, stage, target=None):
    """Advance the initiative's working stage and reopen its portfolio lifecycle.

    Measure is a working phase, not a shipment claim. Entering it after Act therefore remains `in_progress` until
    the Measure baseline is explicitly locked; returning to Act likewise reopens a previously shipped/rolled-back
    item rather than preserving a stale outcome badge.
    """
    target = ensure_schema(target)
    if stage not in ("decide", "act", "measure"):
        return False
    try:
        current = read_initiative(iid, target)
        order = {"identify": 0, "validate": 1, "decide": 2, "act": 3, "measure": 4}
        current_stage = (current or {}).get("stage") or "identify"
        # An async retry or a late task event must never regress a completed/Measured initiative or reopen
        # its shipped/rolled-back lifecycle badge.
        if order.get(stage, -1) <= order.get(current_stage, 0):
            return bool(current)
        _arcade(f"UPDATE {_INIT} SET stage=:ps, lifecycle_status=:pl, updated_at=:pu WHERE id=:id",
                {"ps": stage, "pl": "in_progress", "pu": _now(), "id": iid}, target, kind="command")
        return True
    except Exception as e:
        print("[act] set_initiative_stage failed:", e)
        return False


def ship_measure(iid, target=None):
    """SHIP → MONITOR handoff. On the Act 'Ship it' click, ENSURE the initiative's Measure metric is
    LOCKED (it is auto-locked at investigation/creation, but an OLDER initiative or one whose metric was
    not yet derivable then may not be). Status stays 'tracking' — shipping to Measure STARTS continuous
    monitoring (the daemon reads while stage=measure and status∉{paused,rolled_back}); the terminal
    Done/Rollback decision is the PM's later call in the Measure tab, NOT this handoff. Writes measure
    directly (same table + auth context as set_initiative_stage, so a user with launch perms but not
    manage_products isn't blocked by the initiatives-store role gate). Best-effort — never blocks the
    Ship. Returns True when a lock is in place afterwards (monitoring is now armed)."""
    target = ensure_schema(target)
    try:
        from initiatives import store as _ist
        it = _ist.get_initiative(iid, target, detail=True)
        if not it:
            return False
        measure = it.get("measure") if isinstance(it.get("measure"), dict) else {}
        if not measure.get("locked"):
            tm = it.get("tracking_metric") if isinstance(it.get("tracking_metric"), dict) else {}
            measure = _ist._build_measure_lock(tm, _now())  # {} when nothing lockable
            if not measure.get("locked"):
                return False
        # ARM THE SCHEDULE AT SHIP. Locking alone does not start monitoring: the daemon skips an
        # initiative whose `next_due_at` is unset, and the value is deliberately NOT armed at lock
        # time (an initiative can sit locked in Decide/Act for days before it ships, and readings
        # taken before the fix went out measure nothing). Ship is the moment tracking begins.
        measure = dict(measure)
        measure["status"] = "tracking"
        measure["shipped_at"] = _now()
        measure.setdefault("interval", getattr(_ist, "_MEASURE_DEFAULT_INTERVAL", "1h"))
        # Due IMMEDIATELY, so the first reading is taken on the next sweep instead of leaving the
        # growth series empty for a full interval after Ship — the PM ships and then sees nothing.
        measure["next_due_at"] = _now()
        _arcade(f"UPDATE {_INIT} SET measure=:pm, updated_at=:pu WHERE id=:id",
                {"pm": measure, "pu": _now(), "id": iid}, target, kind="command")
        return True
    except Exception as e:
        print("[act] ship_measure failed:", e)
        return False


# ── act_meta (one per initiative) ────────────────────────────────────────────────
def _meta_id(iid):
    return f"actm_{iid}"


def get_meta(iid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {T_META} WHERE initiative_id=:id LIMIT 1", {"id": iid}, target)
        return rows[0] if rows else None
    except Exception as e:
        print("[act] get_meta failed:", e)
        return None


def upsert_meta(iid, patch, target=None):
    """Create-or-update the Act meta for an initiative (DELETE+INSERT under the write lock). `patch` may
    set: priority, label, version, target_date, timebox, plan_status, build_step, schedule_status, rollup,
    current_solution_id, solution. Returns the fresh meta doc."""
    target = ensure_schema(target)
    with _write_lock:
        existing = get_meta(iid, target) or {}
        now = _now()
        doc = {
            "id": existing.get("id") or _meta_id(iid),
            "workspace_id": existing.get("workspace_id") or _active_workspace_id(),
            "initiative_id": iid,
            "priority": existing.get("priority") or "medium",
            "label": existing.get("label") or "",
            "version": existing.get("version") or "",
            "target_date": existing.get("target_date") or "",
            "timebox": existing.get("timebox") if isinstance(existing.get("timebox"), dict)
                       else {"start": now[:10], "days": int(os.environ.get("ACT_TIMEBOX_DEFAULT_DAYS", "14")),
                             "warn": False, "warn_msg": ""},
            "plan_status": existing.get("plan_status") or "draft",
            "build_step": int(existing.get("build_step") or 0),
            "schedule_status": existing.get("schedule_status") or "on_track",
            "rollup": existing.get("rollup") if isinstance(existing.get("rollup"), dict) else {},
            "current_solution_id": existing.get("current_solution_id") or "",
            "solution": existing.get("solution") if isinstance(existing.get("solution"), dict) else {},
            # the MULTI-SELECT set carried into Act (each becomes its own task group); [] for single-select.
            "selected_solutions": existing.get("selected_solutions") if isinstance(existing.get("selected_solutions"), list) else [],
            # signal_ids the PM dismissed as proposals (so a declined new-signal task isn't re-proposed)
            "dismissed_signals": existing.get("dismissed_signals") if isinstance(existing.get("dismissed_signals"), list) else [],
            # cached AI task plan ({solution_id, tasks, source, note}) so the Move-to-Act draft is NOT recomputed
            # on every window/tab switch — only re-drafted when the chosen solution changes (key mismatch).
            "draft_cache": existing.get("draft_cache") if isinstance(existing.get("draft_cache"), dict) else {},
            "created_at": existing.get("created_at") or now,
            "updated_at": now,
        }
        for k in ("priority", "label", "version", "target_date", "timebox", "plan_status",
                  "build_step", "schedule_status", "rollup", "current_solution_id", "solution",
                  "selected_solutions", "dismissed_signals", "draft_cache"):
            if k in patch and patch[k] is not None:
                doc[k] = patch[k]
        try:
            _arcade(f"DELETE FROM {T_META} WHERE initiative_id=:id", {"id": iid}, target, kind="command")
            _arcade(f"INSERT INTO {T_META} CONTENT :doc", {"doc": doc}, target, kind="command")
        except Exception as e:
            print("[act] upsert_meta failed:", e)
            return existing or doc
        return doc


# ── act_tasks (tasks + sub-bugs) ─────────────────────────────────────────────────
def _new_task_id():
    return "act_" + uuid.uuid4().hex[:12]


def _task_ref(tid):
    return "act-" + tid[-5:]


def _task_human_id(iid, target):
    """Jira-style scoped task id: <initiative IN-code>-T<n> (one per-initiative counter; tasks + sub-bugs
    share it). Empty when the initiative has no code yet (pre-IDs) — falls back to task_ref display."""
    try:
        rows = _arcade(f"SELECT human_id FROM initiatives WHERE id=:id LIMIT 1", {"id": iid}, target)
        code = (rows[0].get("human_id") if rows else "") or ""
        if not code:
            return ""
        from initiatives import store as _ist
        return f"{code}-T{_ist.next_seq(f'task:{iid}', target=target)}"
    except Exception:
        return ""


def new_task_doc(iid, fields, target=None):
    """Build a fully-defaulted task doc from partial `fields` (does NOT persist). Server-derives reporter."""
    tid = fields.get("id") or _new_task_id()
    parent_id = (fields.get("parent_id") or "").strip()
    # KIND — an EXPLICIT kind from the caller wins. This used to be
    #   kind = "subbug" if (kind == "subbug" or parent_id) else "task"
    # which forced EVERY child to 'subbug': the New-sub-task flow already posts kind='subtask'
    # (CreateTaskModal) and got a BUG back every time. A subtask is only meaningful under a parent
    # (it degrades to a plain task without one); a bug is universal, so it keeps its kind either way.
    # A child with NO explicit kind still defaults to 'subbug' — the long-standing behaviour that
    # engine.file_bug_and_bounce and the older create paths rely on.
    k_in = (fields.get("kind") or "").strip()
    if k_in == "subbug":
        kind = "subbug"
    elif k_in == "subtask":
        kind = "subtask" if parent_id else "task"
    elif k_in == "task":
        kind = "task"
    else:
        kind = "subbug" if parent_id else "task"
    flow = fields.get("flow") if fields.get("flow") in FLOWS else ("tech" if kind == "subbug" else "tech")
    now = _now()
    return {
        "id": tid, "workspace_id": _active_workspace_id(), "initiative_id": iid,
        "kind": kind, "parent_id": parent_id, "root_id": fields.get("root_id") or tid,
        "task_ref": _task_ref(tid),
        "title": (fields.get("title") or "Untitled task").strip()[:240],
        "overview": (fields.get("overview") or "").strip()[:3000],
        # A completed code analysis appends a compact, marked evidence section to the task description.  Keep
        # enough room for both the human brief and that durable receipt; API updates preserve the marked section.
        "description": (fields.get("description") or "").strip()[:10000],
        "acceptance": (fields.get("acceptance") or "").strip()[:6000],
        "tech": (fields.get("tech") or "").strip()[:8000],
        "flow": flow,
        # workflow_id = the product workflow this task's board is bound to ("" = resolve by flow→tag at
        # read time; carried explicitly for custom-tag boards + so a tag SWAP can remap this exact task).
        "workflow_id": (fields.get("workflow_id") or "").strip()[:40],
        "status": fields.get("status") or "todo",
        # the status's category band (todo|active|done) — the CAT-ONLY status model. Lets the scheduler +
        # engine detect done/running WITHOUT knowing a custom workflow's arbitrary state ids (a custom Done
        # state is a generated id, not the literal "done"). Kept in sync on every transition + reconcile.
        "status_cat": fields.get("status_cat") or "todo",
        "cross_flags": fields.get("cross_flags") if isinstance(fields.get("cross_flags"), list) else [],
        "priority": fields.get("priority") or "medium",
        "label": fields.get("label") or "",
        "version": fields.get("version") or "",
        # labels = the PER-TASK tag list the ticket rail edits and the board card renders (`t.labels`).
        # Distinct from the `label` above, which is the read-only initiative-level cascade mirror.
        "labels": norm_labels(fields.get("labels")),
        # priority_overridden = this ticket's priority was set BY HAND, so the initiative cascade
        # (_cascade in api_routes) must stop re-stamping it. Same opt-out idiom as dev_hours_meta.overridden.
        "priority_overridden": bool(fields.get("priority_overridden")),
        "reporter": fields.get("reporter") if isinstance(fields.get("reporter"), dict) else owner_fields(),
        "assignee": norm_person(fields.get("assignee")) if fields.get("assignee") else {},
        "dev_hours": _num(fields.get("dev_hours"), 0),
        "dev_hours_meta": fields.get("dev_hours_meta") if isinstance(fields.get("dev_hours_meta"), dict) else {},
        "actual_hours": _num(fields.get("actual_hours"), 0),
        "blocked_by": [b for b in (fields.get("blocked_by") or []) if isinstance(b, str) and b != tid],
        "git": fields.get("git") if isinstance(fields.get("git"), dict) else _empty_git(),
        "gate": fields.get("gate") if isinstance(fields.get("gate"), dict) else _empty_gate(),
        "sched": fields.get("sched") if isinstance(fields.get("sched"), dict) else _empty_sched(),
        "state_log": fields.get("state_log") if isinstance(fields.get("state_log"), list) else [],
        "rationale": (fields.get("rationale") or "").strip()[:600],
        # the signal/attachment this task was born from (a Decide solution attachment that came in DURING Act) —
        # so a proposed task is never re-proposed once created. "" for the original scaffold tasks.
        "from_signal_id": (fields.get("from_signal_id") or "").strip()[:60],
        # the DECIDE SOLUTION this task decomposes (multi-select Act: each selected solution is its own
        # task group). Lets Act ADD a newly-selected solution's tasks incrementally + REMOVE a deselected
        # solution's tasks, instead of wiping the whole board on any change. "" = a legacy/scaffold task.
        "solution_id": (fields.get("solution_id") or "").strip()[:16],
        # True when `solution_id` was DEFAULTED/back-filled rather than observed at creation. This doc
        # is a strict whitelist, so the flag has to be listed here or it is silently dropped and the
        # task becomes auto-deletable by remove_solution_tasks. See act/api_routes._heal_task_solution_ids.
        "solution_id_inferred": bool(fields.get("solution_id_inferred")),
        "solution_label": (fields.get("solution_label") or "").strip()[:140],
        # code-analysis context for a TECHNICAL task (Move/Add to Act): grounded issues + located code (file/line).
        # {} for non-tech & scaffold tasks. status ∈ none|analyzing|done|failed. Stored nested via INSERT CONTENT.
        "code_analysis": fields.get("code_analysis") if isinstance(fields.get("code_analysis"), dict) else {},
        # ── v7 scheduling-engine fields (ACT-SCHEDULING-RULES-v7) ───────────────────────────────────
        # devH_ai = the IMMUTABLE AI hour estimate (committedBase + buffer math read THIS, never the
        # human-editable dev_hours → padding dev_hours yields zero fake buffer, §3.3/§10.7).
        "devH_ai": _num(fields.get("devH_ai"), 0) or _num(fields.get("dev_hours"), 0),
        # committedBase = the immutable promised end (day-index), frozen WRITE-ONCE at first schedule and
        # NEVER recomputed (§3.3). "" until first scheduled.
        "committedBase": fields.get("committedBase") or "",
        "owners": fields.get("owners") if isinstance(fields.get("owners"), list) else [],   # lossless handoff history [{who,gen,fromDay,toDay}]
        "gen": _num(fields.get("gen"), 0),                                                   # reassignment generation
        "rank": fields.get("rank") if isinstance(fields.get("rank"), (int, float)) else None,  # per-person queue rank (null = back)
        "queue_owner": (fields.get("queue_owner") or "").strip(),                            # = assignee.id (the queue this task sits in)
        "earliest_start": (fields.get("earliest_start") or "").strip(),                      # owner-approved "don't start before D" (replaces plan-as-floor)
        "original_done_day": (fields.get("original_done_day") or "").strip(),                # frozen at FIRST valid Done (§9)
        "done_day": (fields.get("done_day") or "").strip(),
        "due": (fields.get("due") or "").strip()[:20],
        # calendar_event_id = the mirrored busy event on the assignee's calendar (act.calendar_sync). "" = none.
        "calendar_event_id": (fields.get("calendar_event_id") or "").strip(),
        "position": fields.get("position") or _seq(),
        "created_at": now, "updated_at": now,
    }


def _num(v, d=0):
    try:
        n = float(v)
        return int(n) if n == int(n) else round(n, 1)
    except (TypeError, ValueError):
        return d


def _empty_git():
    return {"branch": "", "pr_url": "", "pr_number": 0, "pr_state": "", "commit_sha": "",
            "merge_sha": "", "merged_at": "", "reviewers": [], "integration": "", "repo": "",
            "ci_available": False,
            # ── Jira-style Development-panel extension (act/github_dev) — all ADDITIVE + schemaless.
            # repo_full_name is the load-bearing structured "owner/repo" identity; commits[] is what the
            # Sentry gate reads as suspect-commits (commit-confirmed attribution). An old 11-key git dict
            # still loads fine (every reader uses .get with a default).
            "provider": "github", "repo_full_name": "", "base_branch": "", "branch_url": "",
            "commits": [], "pull_requests": [], "dev_synced_at": "", "demo": False,
            "checks": {"failing": 0, "total": 0, "passing": 0, "pending": 0, "url": ""}}


def _empty_gate():
    return {"entered_at": "", "window_until": "",
            "ci": {"state": "unknown", "run_id": "", "checked_at": ""},
            # sentry: the REAL error-watch (act/sentry_gate). `candidates` = medium/weak matched-error cards
            # to surface; `filed_fingerprints` = dedup of already-auto-filed logical issues; `connected` =
            # whether the workspace has ingested Sentry data (None until first scan); anchor_* = the deploy
            # the soak window is pinned to. Schemaless — round-trips through INSERT CONTENT (no reserved-word risk).
            "sentry": {"state": "watching", "issue_url": "", "fired_at": "", "tie": "none",
                       "merged_at": "", "scanned_at": "", "anchor_at": "", "anchor_source": "",
                       "connected": None, "distinct": 0, "candidates": [], "filed_fingerprints": []},
            "qa": {"required": False, "tester": {}, "result": "pending", "at": ""},
            "bounced": False}


def _empty_sched():
    return {"starts_at": "", "ends_at": "", "planned_starts_at": "", "planned_ends_at": "",
            "actual_start": "", "actual_end": "", "color": "neutral", "split": None,
            "cause": None, "contention_seen": None, "lane": 0}


def list_tasks(iid, target=None):
    target = ensure_schema(target)
    try:
        return _fresh_avatars(_arcade(f"SELECT FROM {T_TASKS} WHERE initiative_id=:id ORDER BY position ASC",
                                      {"id": iid}, target))
    except Exception as e:
        print("[act] list_tasks failed:", e)
        return []


_WS_TASK_CAP = int(os.environ.get("ACT_TASKS_CAP", "5000"))


def list_workspace_tasks(target=None):
    """Every Act task in the workspace (bounded) — for cross-initiative workload (earliest-start) + the
    autostate task_ref match + Triage. No index → scan+cap."""
    target = ensure_schema(target)
    try:
        return _fresh_avatars(_arcade(f"SELECT FROM {T_TASKS} LIMIT {_WS_TASK_CAP}", None, target))
    except Exception as e:
        print("[act] list_workspace_tasks failed:", e)
        return []


def get_task(tid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {T_TASKS} WHERE id=:id LIMIT 1", {"id": tid}, target)
        return _fresh_avatars(rows)[0] if rows else None
    except Exception as e:
        print("[act] get_task failed:", e)
        return None


def purge_initiative(iid, target=None):
    """CASCADE for an initiative delete: remove the initiative's whole Act footprint — its tasks,
    their comments, and the act_meta row. Without this a deleted initiative leaves ORPHANED tasks
    that still surface in cross-initiative views (My tasks / triage / workload) under a dead id.
    Returns the number of tasks removed. Best-effort — a failure never blocks the initiative delete."""
    target = ensure_schema(target)
    removed = 0
    try:
        tasks = list_tasks(iid, target)
        # Remove task-owned busy blocks before their source task rows disappear. Calendar events are stored
        # separately, so relying on task deletion alone leaves orphaned meetings on an assignee's calendar.
        clear_initiative_calendar_events(iid, target=target, tasks=tasks)
        with _write_lock:
            for t in tasks:
                tid = t.get("id")
                if not tid:
                    continue
                try:
                    _arcade(f"DELETE FROM {T_COMMENTS} WHERE task_id=:id", {"id": tid}, target, kind="command")
                except Exception:
                    pass
                _arcade(f"DELETE FROM {T_TASKS} WHERE id=:id", {"id": tid}, target, kind="command")
                removed += 1
            try:
                _arcade(f"DELETE FROM {T_META} WHERE initiative_id=:id", {"id": iid}, target, kind="command")
            except Exception:
                pass
    except Exception as e:
        print("[act] purge_initiative failed:", e)
    return removed


def clear_initiative_calendar_events(iid, target=None, tasks=None):
    """Delete every Act-owned calendar mirror for an initiative without altering task history.

    Used for terminal portfolio outcomes (Shipped/Rolled back) and before destructive initiative deletion.
    Clearing the stored id makes a later reopened/re-scheduled task create a fresh, valid mirror instead of
    retaining a stale calendar reference. Best-effort by design: calendar availability cannot block lifecycle
    or deletion writes. Returns the number of mirror ids cleared from task records.
    """
    target = ensure_schema(target)
    rows = tasks if isinstance(tasks, list) else list_tasks(iid, target)
    event_ids = {str(t.get("calendar_event_id") or "").strip() for t in rows} - {""}
    if not event_ids:
        return 0
    try:
        from calevents import store as _calendar_store
        for event_id in event_ids:
            try:
                _calendar_store.delete_event(event_id, target=target)
            except Exception:
                pass
    except Exception:
        pass
    cleared = 0
    for task in rows:
        if not task.get("calendar_event_id"):
            continue
        try:
            task = dict(task)
            task["calendar_event_id"] = ""
            persist_task(task, target)
            cleared += 1
        except Exception:
            pass
    return cleared


def persist_task(task, target=None):
    """Full-document upsert (DELETE by id + INSERT CONTENT) under the write lock. Stores all nested
    objects/lists natively; no SET reserved-word/param landmines."""
    target = ensure_schema(target)
    task = dict(task)
    task["updated_at"] = _now()
    with _write_lock:
        try:
            _arcade(f"DELETE FROM {T_TASKS} WHERE id=:id", {"id": task["id"]}, target, kind="command")
            _arcade(f"INSERT INTO {T_TASKS} CONTENT :doc", {"doc": task}, target, kind="command")
        except Exception as e:
            print("[act] persist_task failed:", e)
            return None
    return task


def persist_many(tasks, target=None):
    """Persist a batch (used by the scheduler to write recomputed sched/colors)."""
    target = ensure_schema(target)
    out = []
    for t in tasks:
        r = persist_task(t, target)
        if r:
            out.append(r)
    return out


# The ONLY task fields act/scheduler.py computes: it mutates `t["sched"]` (planned/actual starts+ends,
# lane) and engine.recompute freezes `earliest_start`. Everything else on the document belongs to the
# user / the engine, and the scheduler must not write it back.
_SCHED_OWNED = ("sched", "earliest_start")


def persist_schedule(iid, tasks, target=None):
    """Persist ONLY the scheduler-owned fields, merged onto a FRESH read of each task.

    WHY THIS EXISTS. engine.recompute() takes a snapshot (`tasks = list_tasks(iid)`), schedules it, then
    called persist_many() — a FULL-DOCUMENT DELETE+INSERT of every task, from that snapshot. recompute
    runs on nearly every task write, so an edit that landed AFTER the snapshot was taken (the ticket
    drawer's rich-text blur-commit firing as you click a rail control is the ordinary case, and any
    second person editing the board is the obvious one) was silently rewritten back to its old value.
    That is the reported "changing one option changes/reverts another".
    Re-reading is ONE extra query for the whole board (list_tasks), and skipping unchanged documents
    means a steady-state recompute now writes NOTHING instead of rewriting every task on every edit."""
    target = ensure_schema(target)
    fresh = {t["id"]: t for t in list_tasks(iid, target) if t.get("id")}
    out = []
    for t in tasks:
        cur = fresh.get(t.get("id"))
        if cur is None:                                  # deleted while we were scheduling
            continue
        changed = False
        for k in _SCHED_OWNED:
            if k in t and cur.get(k) != t[k]:
                cur[k] = t[k]
                changed = True
        out.append(persist_task(cur, target) or cur if changed else cur)
    return out


def create_task(iid, fields, target=None):
    target = ensure_schema(target)
    doc = new_task_doc(iid, fields, target)
    doc["human_id"] = fields.get("human_id") or _task_human_id(iid, target)   # IN-1212-T<n>
    with _write_lock:
        try:
            _arcade(f"INSERT INTO {T_TASKS} CONTENT :doc", {"doc": doc}, target, kind="command")
        except Exception as e:
            print("[act] create_task failed:", e)
            return None
    return doc


def bulk_create(iid, rows, target=None):
    """Create many tasks at once (the build wizard's finalize). Returns the created docs."""
    target = ensure_schema(target)
    out = []
    base = _seq()
    for i, r in enumerate(rows or []):
        r = dict(r)
        r.setdefault("position", base + i)
        doc = create_task(iid, r, target)
        if doc:
            out.append(doc)
    return out


def descendant_ids(tid, all_tasks):
    """Every id in the subtree rooted at tid (BFS; guarded against cycles)."""
    out, seen, frontier = [], {tid}, [tid]
    while frontier:
        nxt = []
        for t in all_tasks:
            if t.get("parent_id") in frontier and t.get("id") not in seen:
                seen.add(t["id"]); out.append(t["id"]); nxt.append(t["id"])
        frontier = nxt
    return out


def delete_task(tid, target=None):
    """Delete a task AND its whole sub-bug subtree + their comments."""
    target = ensure_schema(target)
    t = get_task(tid, target)
    if not t:
        return False
    iid = t.get("initiative_id")
    all_tasks = list_tasks(iid, target)
    ids = [tid] + descendant_ids(tid, all_tasks)
    with _write_lock:
        try:
            for x in ids:
                _arcade(f"DELETE FROM {T_TASKS} WHERE id=:id", {"id": x}, target, kind="command")
                _arcade(f"DELETE FROM {T_COMMENTS} WHERE task_id=:id", {"id": x}, target, kind="command")
        except Exception as e:
            print("[act] delete_task failed:", e)
            return False
    return True


def clear_tasks(iid, target=None):
    """Delete EVERY task (+ its comments) for an initiative. Returns the count removed. Used when the chosen
    solution changes — the previous solution's Act work no longer applies."""
    target = ensure_schema(target)
    ids = [t.get("id") for t in list_tasks(iid, target) if t.get("id")]
    if not ids:
        return 0
    with _write_lock:
        for x in ids:
            try:
                _arcade(f"DELETE FROM {T_TASKS} WHERE id=:id", {"id": x}, target, kind="command")
                _arcade(f"DELETE FROM {T_COMMENTS} WHERE task_id=:id", {"id": x}, target, kind="command")
            except Exception as e:
                print("[act] clear_tasks failed:", e)
    return len(ids)


def reset_act(iid, target=None):
    """Wipe the Act section for an initiative back to a fresh state — clear all tasks AND reset the build state
    on the meta (build step, plan status, rollup, schedule, and the cached AI draft) so the next solution starts
    clean. Keeps the meta row (Act stays 'started') so the new solution shows the build wizard. Returns the
    number of tasks removed. No-op (0) if Act was never started."""
    target = ensure_schema(target)
    if not get_meta(iid, target):
        return 0
    n = clear_tasks(iid, target)
    upsert_meta(iid, {"build_step": 0, "plan_status": "draft", "rollup": {},
                      "schedule_status": "on_track", "draft_cache": {}}, target)
    return n


def remove_solution_tasks(iid, sol_ids, target=None):
    """Delete only the committed Act tasks that belong to the DESELECTED solutions (multi-select Act:
    each solution is its own task group). Keeps every other solution's tasks intact — the incremental
    counterpart to reset_act (which wipes everything). Also drops those solutions from the draft_cache.
    Returns the count removed. No-op when sol_ids is empty."""
    target = ensure_schema(target)
    want = {str(s) for s in (sol_ids or []) if str(s)}
    if not want:
        return 0
    ids = [t.get("id") for t in list_tasks(iid, target)
           # `solution_id_inferred` = the attribution was BACK-FILLED for a task created before the
           # field existed (act/api_routes._heal_task_solution_ids), not observed at creation. It is
           # trustworthy enough to stop a solution being re-planned, but not to delete real work: on a
           # legacy board that spanned two solutions every task was inferred to the primary, so
           # deselecting it would destroy the other solution's tasks as well. Skip them — worst case a
           # few stale tasks remain on the board, which the PM can delete deliberately.
           if t.get("id") and str(t.get("solution_id") or "") in want
           and not t.get("solution_id_inferred")]
    removed = 0
    for x in ids:
        try:
            _arcade(f"DELETE FROM {T_TASKS} WHERE id=:id", {"id": x}, target, kind="command")
            _arcade(f"DELETE FROM {T_COMMENTS} WHERE task_id=:id", {"id": x}, target, kind="command")
            removed += 1
        except Exception as e:                                    # noqa: BLE001
            print("[act] remove_solution_tasks failed:", e)
    # invalidate the cached draft so the next act_draft re-derives against the new solution set
    try:
        meta = get_meta(iid, target) or {}
        if meta:
            upsert_meta(iid, {"draft_cache": {}}, target)
    except Exception:                                             # noqa: BLE001
        pass
    return removed


# ── comments ─────────────────────────────────────────────────────────────────────
def list_comments(tid, target=None):
    target = ensure_schema(target)
    try:
        return _fresh_avatars(_arcade(f"SELECT FROM {T_COMMENTS} WHERE task_id=:id ORDER BY seq ASC", {"id": tid}, target),
                              keys=("author",))
    except Exception as e:
        print("[act] list_comments failed:", e)
        return []


def add_comment(tid, body, *, system=False, author=None, initiative_id="", parent_id=None, target=None):
    target = ensure_schema(target)
    doc = {
        "id": "cmt_" + uuid.uuid4().hex[:12], "workspace_id": _active_workspace_id(),
        "task_id": tid, "initiative_id": initiative_id,
        "author": author if isinstance(author, dict) else ({"id": "system", "name": "Act"} if system else owner_fields()),
        "body": (body or "").strip()[:6000], "system": bool(system),
        "parent_id": (parent_id or "").strip()[:40],
        # emoji -> [user_id, ...]. One map per comment so a reaction is a single-document update
        # (the same DELETE+INSERT upsert every other doc here uses — no unique index needed).
        "reactions": {},
        "seq": _seq(), "created_at": _now(),
    }
    try:
        _arcade(f"INSERT INTO {T_COMMENTS} CONTENT :doc", {"doc": doc}, target, kind="command")
    except Exception as e:
        print("[act] add_comment failed:", e)
        return None
    return doc


def get_comment(cid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {T_COMMENTS} WHERE id=:id LIMIT 1", {"id": cid}, target)
        return rows[0] if rows else None
    except Exception as e:
        print("[act] get_comment failed:", e)
        return None


def toggle_comment_reaction(cid, emoji, user, target=None):
    """Add/remove `user`'s reaction `emoji` on a comment. Returns the fresh comment (or None).

    Toggle is decided by the reactor's OWN id, so a double-click removes only their own vote and two
    people reacting with the same emoji both count. Serialized on the shared write lock because the
    upsert is DELETE+INSERT — two concurrent reactions would otherwise lose one."""
    target = ensure_schema(target)
    emoji = (emoji or "").strip()[:8]
    uid = ((user or {}).get("id") or "").strip()
    if not emoji or not uid:
        return None
    with _write_lock:
        c = get_comment(cid, target)
        if not c:
            return None
        reactions = c.get("reactions") if isinstance(c.get("reactions"), dict) else {}
        reactions = {k: [u for u in (v or []) if u] for k, v in reactions.items()}
        who = list(reactions.get(emoji) or [])
        if uid in who:
            who.remove(uid)
        else:
            if len(who) >= 200:            # a runaway reaction can't grow the doc without bound
                return c
            who.append(uid)
        if who:
            reactions[emoji] = who
        else:
            reactions.pop(emoji, None)     # drop an emoji nobody reacts with (no empty chips)
        if len(reactions) > 24:            # cap DISTINCT emoji per comment
            return c
        c["reactions"] = reactions
        # remember who is behind each id so the UI can name them without a second lookup
        people = c.get("reaction_people") if isinstance(c.get("reaction_people"), dict) else {}
        people[uid] = {"id": uid, "name": (user or {}).get("name") or "",
                       "avatar": (user or {}).get("avatar") or ""}
        c["reaction_people"] = {k: v for k, v in people.items()
                                if any(k in vs for vs in reactions.values())}
        try:
            _arcade(f"DELETE FROM {T_COMMENTS} WHERE id=:id", {"id": cid}, target, kind="command")
            _arcade(f"INSERT INTO {T_COMMENTS} CONTENT :doc", {"doc": c}, target, kind="command")
        except Exception as e:
            print("[act] toggle_comment_reaction failed:", e)
            return None
    return c
