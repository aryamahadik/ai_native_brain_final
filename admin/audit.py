"""Immutable admin audit trail — every back-office action, who did it, to whom, before/after, why.

SOC2/GDPR posture: append-only (never updated/deleted from the app), records the actor admin, the
target, a human title + detail, a structured before/after diff, an optional reason code, and the
request IP/UA. Reads are newest-first, paginated, filterable. Best-effort writes that NEVER raise
into a request path (a failed audit insert must not block the action — but we log it loudly).
"""
import json
import time
import uuid
from datetime import datetime, timezone

from auth import db

_TYPE = "admin_audit"
_READ_CAP = 1000

# SOC2 accountability: a MISSING audit event for one of these high-value categories is an
# accountability gap, so a lost write for them is surfaced as a distinct, greppable ALERT (a
# metric/alert hook can trip on it) rather than a quiet log line. (user/billing/platform cover
# every sensitive mutation in routes.py; `admin` is defensive for an un-categorized admin.* action.)
_SENSITIVE_CATEGORIES = {"user", "admin", "billing", "platform"}


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _insert(row):
    db.ac(
        f"INSERT INTO {_TYPE} SET id=:id, ts=:ts, seq=:seq, actor_id=:actor_id, "
        "actor_name=:actor_name, actor_email=:actor_email, actor_role=:actor_role, "
        "category=:category, action=:action, title=:title, detail=:detail, "
        "target_type=:target_type, target_id=:target_id, target_label=:target_label, "
        "before_json=:before_json, after_json=:after_json, reason=:reason, ip=:ip, ua=:ua, "
        "success=:success",
        row,
    )


def record(action, *, actor=None, target_type=None, target_id=None, target_label=None,
           title=None, detail=None, before=None, after=None, reason=None, category=None,
           ip=None, ua=None, ok=True):
    """Append one audit event. actor = the admin user dict {id,name,email,admin_role}."""
    a = actor or {}
    cat = category or (action or "").split(".", 1)[0] or "other"
    row = {
        "id": str(uuid.uuid4()),
        "ts": _now(),
        "seq": int(time.time() * 1_000_000),
        "actor_id": a.get("id") or "",
        "actor_name": a.get("name") or (a.get("email") or "").split("@")[0] or "admin",
        "actor_email": a.get("email") or "",
        "actor_role": a.get("admin_role") or "",
        "category": cat,
        "action": action or "event",
        "title": (title or action or "Admin action")[:240],
        "detail": (detail or "")[:1000],
        "target_type": target_type or "",
        "target_id": target_id or "",
        "target_label": (target_label or "")[:240],
        # NB: `before`/`after`/`ok` are ArcadeDB reserved keywords — a SET clause named after one
        # ("before=:before") misparses ("mismatched input ','", like the :name/:desc gotcha). Store
        # under neutral column names.
        "before_json": json.dumps(before)[:4000] if before is not None else None,
        "after_json": json.dumps(after)[:4000] if after is not None else None,
        "reason": (reason or "")[:500],
        "ip": (ip or "")[:64],
        "ua": (ua or "")[:300],
        "success": bool(ok),
    }
    try:
        _insert(row)
        return row["id"]
    except Exception as e:
        # A failed insert can mean the type/index isn't provisioned yet — ensure it and retry once so
        # a first-write / transient error doesn't silently drop the event (also covers startup races).
        try:
            from admin.schema import ensure_admin_schema
            ensure_admin_schema()
            _insert(row)
            return row["id"]
        except Exception as e2:
            e = e2
        # Best-effort contract: NEVER raise into the request path. But a LOST audit event for a
        # sensitive mutation is a SOC2 accountability gap, so make it DETECTABLE — emit a distinct,
        # greppable ALERT the monitoring/alerting layer can trip on (vs a quiet, easily-missed log).
        if cat in _SENSITIVE_CATEGORIES:
            print(f"[admin.audit][ALERT] sensitive audit LOST cat={cat} action={action!r} "
                  f"actor={row['actor_id']!r} target={row['target_id']!r}: {e}")
        else:
            print("[admin.audit] record failed:", e)
        return None


def _shape(r):
    def _load(v):
        if isinstance(v, str):
            try:
                return json.loads(v)
            except Exception:
                return None
        return v
    return {
        "id": r.get("id"),
        "ts": r.get("ts"),
        "actor": {"id": r.get("actor_id"), "name": r.get("actor_name"),
                  "email": r.get("actor_email"), "role": r.get("actor_role")},
        "category": r.get("category") or "other",
        "action": r.get("action"),
        "title": r.get("title"),
        "detail": r.get("detail") or "",
        "target": {"type": r.get("target_type") or "", "id": r.get("target_id") or "",
                   "label": r.get("target_label") or ""},
        "before": _load(r.get("before_json")),
        "after": _load(r.get("after_json")),
        "reason": r.get("reason") or "",
        "ip": r.get("ip") or "",
        "ok": bool(r.get("success", True)),
    }


def recent(*, limit=50, offset=0, category=None, q=None, target_id=None, actor_id=None):
    """Newest-first, paginated audit feed + per-category counts for the filter rail."""
    limit = max(1, min(int(limit or 50), _READ_CAP))
    offset = max(0, int(offset or 0))
    where, params = [], {}
    if category and category != "all":
        where.append("category = :cat"); params["cat"] = category
    if target_id:
        where.append("target_id = :tid"); params["tid"] = target_id
    if actor_id:
        where.append("actor_id = :aid"); params["aid"] = actor_id
    term = (q or "").strip()
    if term:
        params["q"] = f"%{term}%"
        where.append("(title LIKE :q OR detail LIKE :q OR actor_name LIKE :q OR target_label LIKE :q OR reason LIKE :q)")
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    events, counts, has_more = [], {}, False
    try:
        rows = db.aq(f"SELECT FROM {_TYPE}{clause} ORDER BY seq DESC SKIP :skip LIMIT :lim",
                     {**params, "skip": offset, "lim": limit + 1}) or []
        has_more = len(rows) > limit
        events = [_shape(r) for r in rows[:limit]]
        # LIVE NAME + AVATAR. `actor_name`/`actor_avatar` are snapshots taken when the action was
        # recorded, so an admin who has since renamed showed their OLD identity on every historical
        # row. This refreshes only the DISPLAY on the way out — the append-only stored row is
        # untouched, so the SOC 2 posture is unchanged. Same call activity/store.py makes for the
        # identically-shaped workspace feed; this module was simply never wired to it.
        try:
            from auth import avatars as _av
            _av.refresh_people(events, keys=("actor",))
        except Exception as _e:                                       # noqa: BLE001
            print("[admin.audit] identity refresh skipped:", _e)
    except Exception as e:
        print("[admin.audit] recent failed:", e)
    try:
        for r in db.aq(f"SELECT category, count(*) as c FROM {_TYPE} GROUP BY category") or []:
            if r.get("category"):
                counts[r["category"]] = int(r.get("c") or 0)
    except Exception:
        pass
    return {"events": events, "has_more": has_more, "counts": counts, "total": sum(counts.values())}
