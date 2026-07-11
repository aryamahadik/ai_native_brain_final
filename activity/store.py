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
    body = {"command": sql, "language": "sql"}
    if params:
        body["params"] = params
    verb = "command" if kind == "command" else "query"
    r = httpx.post(f"{ARCADE_URL}/api/v1/{verb}/{target}", json=body, auth=ARCADE_AUTH, timeout=20)
    r.raise_for_status()
    return r.json().get("result", [])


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

    visibility ∈ {workspace (default, everyone in the workspace), restricted (only the `audience`
    user-ids — e.g. a meeting-transcript event, visible only to the meeting's attendees)}."""
    if not ACTIVITY_ENABLED:
        return
    try:
        target = db or _active_db() or ARCADE_DB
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
            "visibility": visibility if visibility in ("workspace", "restricted") else "workspace",
            "audience": [str(x) for x in audience][:300] if isinstance(audience, list) else [],
        }
        row.update(_actor_fields(actor))
        threading.Thread(target=_insert, args=(target, row), daemon=True).start()
    except Exception as e:
        print("[activity] record failed:", e)


def record_for(db, action, **kw):
    """Record an event into a SPECIFIC workspace DB (e.g. log 'workspace created' into the brand-new
    workspace's own log, not the one that was active when the request started)."""
    kw["db"] = db
    record(action, **kw)


# ── read (for GET /api/activity) ──────────────────────────────────────────────
def recent(*, limit=50, offset=0, category=None, q=None, target=None):
    """Return the active workspace's recent events (newest first) + the per-category counts for the
    filter rail. Best-effort: any DB hiccup → empty result, never an exception."""
    target = ensure_schema(target)
    limit = max(1, min(int(limit or 50), _READ_CAP))
    offset = max(0, int(offset or 0))

    # who is asking → restricted events (meeting transcripts) are visible ONLY to their audience
    try:
        u = _active_user() or {}
        uid = str(u.get("id") or u.get("user_id") or "")
    except Exception:
        uid = ""

    def _can_see(r):
        if (r.get("visibility") or "workspace") != "restricted":
            return True
        if not uid:                                  # can't identify the caller → FAIL CLOSED: a restricted
            return False                             # event (meeting transcript) must not leak to an
                                                     # unresolved/unauthenticated reader.
        return uid in [str(x) for x in (r.get("audience") or [])]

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
        # fetch a wider window then filter restricted-not-visible in Python (restricted events are rare —
        # only meeting transcripts — and the per-workspace log is small + capped); +1 signals another page
        fetch = min(_READ_CAP, (limit + 1) * 2 + 10)
        rows = _arcade(
            f"SELECT FROM {_TYPE}{clause} ORDER BY seq DESC SKIP :skip LIMIT :lim",
            {**params, "skip": offset, "lim": fetch}, target)
        vis = [r for r in rows if _can_see(r)]
        has_more = len(rows) >= fetch or len(vis) > limit
        events = [_shape(r) for r in vis[:limit]]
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
        "actor": {"id": r.get("actor_id"), "name": r.get("actor_name"), "email": r.get("actor_email"), "avatar": r.get("actor_avatar") or ""},
        "category": r.get("category") or "other",
        "action": r.get("action"),
        "title": r.get("title"),
        "detail": r.get("detail") or "",
        "target": {"type": r.get("target_type") or "", "id": r.get("target_id") or "",
                   "label": r.get("target_label") or ""},
        "meta": meta or {},
    }
