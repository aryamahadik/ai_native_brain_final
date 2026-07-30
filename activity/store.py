"""activity.store — ArcadeDB client + schema + record/read for the workspace Activity Log.

Self-contained (loads .env so import order vs server.py never matters). Every write targets the
ACTIVE workspace's DB (auth.context contextvar), falling back to global atmos when unscoped.
"""
import os
import json
import time
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx

from brain import arcade   # pooled, keep-alive, retrying ArcadeDB client (see _arcade)
from dotenv import load_dotenv

from security.db_creds import get_arcade_auth

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# ── ArcadeDB (chat DB) — same connection the rest of the app uses ─────────────
ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = get_arcade_auth()  # fail-closed creds (no hardcoded default)

# Per-workspace isolation: read the active workspace's DB + signed-in user from the auth contextvar.
try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover — activity is best-effort
    _ws_context = None

ACTIVITY_ENABLED = os.environ.get("ACTIVITY_LOG_ENABLED", "1") != "0"
_TYPE = "activity_events"
_READ_CAP = int(os.environ.get("ACTIVITY_READ_CAP", "500"))   # max events returned in one page
# Visibility is evaluated in Python so it can enforce per-viewer/private audiences without relying
# on a fragile database array query. This cap bounds the scan for a workspace's human audit feed.
_VISIBILITY_SCAN_CAP = max(100, min(int(os.environ.get("ACTIVITY_VISIBILITY_SCAN_CAP", "20000")), 200000))

# action prefix → category (so callers can pass just an action and get a sane category for free).
CATEGORY_OF = {
    "chat": "chat",
    "investigation": "investigation",
    "scrape": "scrape",
    "brain": "data",
    "integration": "integration",
    "workspace": "workspace",
    "team": "team",
    "account": "account",
    "act": "initiative",
}

# Only these are safe to treat as shared collaboration records. Every unlisted action defaults to
# private-to-actor; adding a new feature can therefore never accidentally make account, data, chat,
# automation, file, or configuration details visible to every workspace member.
_PUBLIC_ACTIONS = frozenset({
    "product.created", "product.deleted",
    "initiative.created", "initiative.deleted", "initiative.signal_deleted",
    "initiative.owner_reassigned", "initiative.reporter_reassigned",
    "initiative.metric_locked", "initiative.metric_status",
    "initiative.hypothesis_anchored", "initiative.hypothesis_unanchored",
    "initiative.hypothesis_removed", "initiative.solution_removed",
    "initiative.solution_attachment_removed", "initiative.solution_signal_moved",
    "initiative.solution_selected", "initiative.solution_deselected",
    "initiative.evidence_marked", "initiative.evidence_unmarked",
    "initiative.solution_cluster_marked", "initiative.solution_cluster_unmarked",
    "initiative.file_attached", "initiative.file_removed",
    "report.generated", "report.regenerated",
})

# Configuration/control-plane changes stay available to the owner and team-management delegates,
# but never to ordinary members. Account events are intentionally NOT here: a manager must not see
# another person's login, password, email, session, or profile activity.
_MANAGEMENT_PREFIXES = ("workspace.", "team.", "integration.", "brain.", "scrape.", "data.", "codebase.")


def _id_list(value):
    """Return normalized audience ids from an Arcade list or legacy serialized JSON."""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except Exception:
            value = []
    return [str(item) for item in value] if isinstance(value, list) else []


def _policy_visibility(action, meta=None):
    """Least-privilege baseline for an action, independent of caller-supplied visibility.

    ``page.*`` is public only when the event contains an explicit public page receipt. This prevents
    a private/restricted page title from leaking through the workspace-wide activity feed. Unknown
    future actions default to private, which is the safe direction for a multi-tenant product.
    """
    action = str(action or "")
    meta = meta if isinstance(meta, dict) else {}
    if action in _PUBLIC_ACTIONS:
        return "workspace"
    if action.startswith("page."):
        return "workspace" if meta.get("page_visibility") == "public" else "private"
    if action.startswith(_MANAGEMENT_PREFIXES):
        return "management"
    return "private"


def _stored_meta(row):
    meta = (row or {}).get("meta")
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except Exception:
            meta = {}
    return meta if isinstance(meta, dict) else {}


def _effective_visibility(row):
    """Resolve a row's visibility while retroactively hardening legacy workspace-wide records.

    Before this policy, account and control-plane actions were stored as ``workspace``. We never
    trust that legacy default: an action's safe policy wins unless it was explicitly recorded as
    restricted/private/management. This fixes old login/logout leaks without rewriting the audit DB.
    """
    requested = str((row or {}).get("visibility") or "workspace").lower()
    if requested in ("restricted", "private", "management"):
        return requested
    return _policy_visibility((row or {}).get("action"), _stored_meta(row))


def _viewer(viewer=None):
    """Resolve the caller and whether they may read management-only workspace activity."""
    ctx = viewer if isinstance(viewer, dict) else {}
    user = ctx.get("user") if isinstance(ctx.get("user"), dict) else (_active_user() or {})
    uid = str(ctx.get("user_id") or user.get("id") or user.get("user_id") or "")
    wid = str(ctx.get("workspace_id") or (_ws_context.active_workspace_id() if _ws_context else "") or "")
    management = False
    if uid and wid:
        try:
            from iam import authz
            from iam import core
            management = bool(core.is_platform_admin(user) or authz.is_workspace_owner(uid, wid) or
                              authz.can_member(uid, wid, "team.manage"))
        except Exception:
            # Never turn an authorization lookup hiccup into a sensitive-event disclosure.
            management = False
    return {"id": uid, "management": management}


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


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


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


# ── schema (idempotent, tracked per target DB; no index — reads scan+sort) ────
_ready = set()
_lock = threading.Lock()


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        try:
            _arcade(f"CREATE DOCUMENT TYPE {_TYPE} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:
            print("[activity] ensure_schema failed:", e)
    return target


def _category(action, override):
    if override:
        return override
    head = (action or "").split(".", 1)[0]
    return CATEGORY_OF.get(head, head or "other")


def _actor_fields(actor):
    """actor may be a user dict {id,name,email}, or None → resolve from the request context."""
    a = actor if isinstance(actor, dict) else (_active_user() or {})
    name = (a.get("name") or "").strip()
    email = (a.get("email") or "").strip()
    return {
        "actor_id": a.get("id") or a.get("user_id") or "",
        "actor_name": name or (email.split("@")[0] if email else "Someone"),
        "actor_email": email,
        "actor_avatar": a.get("avatar") or "",
    }


def _insert(target, row):
    """The actual write — runs on a daemon thread. Ensures schema then INSERTs. Best-effort."""
    try:
        ensure_schema(target)
        cols = ("id=:id, ts=:ts, seq=:seq, actor_id=:actor_id, actor_name=:actor_name, "
                "actor_email=:actor_email, actor_avatar=:actor_avatar, category=:category, action=:action, title=:title, "
                "detail=:detail, target_type=:target_type, target_id=:target_id, "
                "target_label=:target_label, meta=:meta, workspace_id=:workspace_id, "
                "visibility=:visibility, audience=:audience")
        _arcade(f"INSERT INTO {_TYPE} SET {cols}", row, target, kind="command")
    except Exception as e:
        print("[activity] insert failed:", e)


def record(action, *, title=None, detail=None, category=None, actor=None,
           target_type=None, target_id=None, target_label=None, meta=None, db=None,
           workspace_id=None, visibility=None, audience=None):
    """Record one activity event. FIRE-AND-FORGET — resolves actor + target DB in the caller's
    request context (so contextvars are read while set), then inserts on a daemon thread. Never
    raises into the request path.

    visibility is constrained by the action's least-privilege policy: public collaboration events
    may be ``workspace``; ``restricted`` is audience-only; ``private`` is actor-only; and
    ``management`` is owner/team-manager-only. A caller cannot widen a sensitive action to the
    workspace feed simply by passing ``visibility='workspace'``."""
    if not ACTIVITY_ENABLED:
        return
    try:
        target = db or _active_db() or ARCADE_DB
        actor_fields = _actor_fields(actor)
        safe_default = _policy_visibility(action, meta)
        requested = str(visibility or "").lower()
        if requested == "restricted":
            resolved_visibility = "restricted"
        elif requested in ("private", "management"):
            resolved_visibility = requested
        else:
            # ``workspace`` is honored only when the action itself is classified public.
            resolved_visibility = safe_default
        resolved_audience = _id_list(audience)
        if resolved_visibility == "private" and not resolved_audience and actor_fields.get("actor_id"):
            resolved_audience = [str(actor_fields["actor_id"])]
        row = {
            "id": str(uuid.uuid4()),
            "ts": _now(),
            "seq": int(time.time() * 1_000_000),   # microsecond order key (no index needed)
            "category": _category(action, category),
            "action": action or "event",
            "title": (title or action or "Activity")[:200],
            "detail": (detail or "")[:600],
            "target_type": target_type or "",
            "target_id": target_id or "",
            "target_label": (target_label or "")[:200],
            "meta": json.dumps(meta or {}),
            "workspace_id": workspace_id or (_ws_context.active_workspace_id() if _ws_context else "") or "",
            "visibility": resolved_visibility,
            "audience": resolved_audience[:300],
        }
        row.update(actor_fields)
        threading.Thread(target=_insert, args=(target, row), daemon=True).start()
    except Exception as e:
        print("[activity] record failed:", e)


def record_for(db, action, **kw):
    """Record an event into a SPECIFIC workspace DB (e.g. log 'workspace created' into the brand-new
    workspace's own log, not the one that was active when the request started)."""
    kw["db"] = db
    record(action, **kw)


# ── read (for GET /api/activity) ──────────────────────────────────────────────
def recent(*, limit=50, offset=0, category=None, q=None, target=None, viewer=None):
    """Return the active workspace's recent events (newest first) + the per-category counts for the
    filter rail. Best-effort: any DB hiccup → empty result, never an exception."""
    target = ensure_schema(target)
    limit = max(1, min(int(limit or 50), _READ_CAP))
    offset = max(0, int(offset or 0))

    viewer_info = _viewer(viewer)
    uid = viewer_info["id"]

    def _can_see(r):
        visibility = _effective_visibility(r)
        audience = _id_list((r or {}).get("audience"))
        actor_id = str((r or {}).get("actor_id") or "")
        if visibility == "workspace":
            return bool(uid)                         # endpoint permission/membership is checked by the route
        if visibility == "restricted":
            return bool(uid) and uid in audience
        if visibility == "private":
            return bool(uid) and (uid == actor_id or uid in audience)
        if visibility == "management":
            return bool(uid) and bool(viewer_info["management"])
        return False                                  # unknown visibility fails closed

    where, params = [], {}
    if category and category != "all":
        where.append("category = :cat")
        params["cat"] = category
    term = (q or "").strip()
    if term:
        params["q"] = f"%{term}%"
        where.append("(title LIKE :q OR detail LIKE :q OR actor_name LIKE :q OR target_label LIKE :q)")
    clause = (" WHERE " + " AND ".join(where)) if where else ""

    events, counts = [], {}
    try:
        # Filter first, then page the *visible* list. Applying SQL SKIP before private/management
        # filtering causes skipped hidden rows to distort pagination and can reveal their existence
        # through ``has_more``. The bounded scan is a deliberate safety/performance trade-off.
        rows = _arcade(
            f"SELECT FROM {_TYPE}{clause} ORDER BY seq DESC LIMIT :lim",
            {**params, "lim": _VISIBILITY_SCAN_CAP}, target)
        vis = [r for r in rows if _can_see(r)]
        window = vis[offset:offset + limit + 1]
        has_more = len(window) > limit
        events = [_shape(r) for r in window[:limit]]
        # LIVE NAME + AVATAR. Both are snapshots taken when the event was written, so an actor who
        # has since renamed or changed their avatar showed their OLD identity on every historical
        # row. Resolve from `users` on the way out — one batched, cached lookup for the whole page.
        # `actor` is a NESTED person dict, so refresh_people rewrites both fields.
        try:
            from auth import avatars as _av
            _av.refresh_people(events, keys=("actor",))
        except Exception as _e:                                       # noqa: BLE001
            print("[activity] identity refresh skipped:", _e)
    except Exception as e:
        print("[activity] recent failed:", e)
        has_more = False
    try:
        # counts must respect the SAME per-user visibility as the events list — otherwise a non-attendee's
        # rail badge / total would leak the EXISTENCE of a restricted meeting-transcript event. Restricted
        # rows are rare + the per-workspace log is small (capped), so count the visible rows in Python.
        for r in _arcade(f"SELECT category, visibility, audience FROM {_TYPE} LIMIT 200000", None, target):
            if not _can_see(r):
                continue
            cat = r.get("category")
            if cat:
                counts[cat] = counts.get(cat, 0) + 1
    except Exception:
        pass
    return {"events": events, "has_more": has_more, "counts": counts, "total": sum(counts.values())}


def _shape(r):
    meta = r.get("meta")
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except Exception:
            meta = {}
    return {
        "id": r.get("id"),
        "ts": r.get("ts"),
        # A display name/avatar is sufficient for a public collaboration receipt. Do not return a
        # teammate's sign-in email through the activity API (even when the event itself is public).
        "actor": {"id": r.get("actor_id"), "name": r.get("actor_name"), "email": "", "avatar": r.get("actor_avatar") or ""},
        "category": r.get("category") or "other",
        "action": r.get("action"),
        "title": r.get("title"),
        "detail": r.get("detail") or "",
        "target": {"type": r.get("target_type") or "", "id": r.get("target_id") or "",
                   "label": r.get("target_label") or ""},
        "meta": meta or {},
    }
