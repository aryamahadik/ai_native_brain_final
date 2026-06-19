"""initiatives.store — ArcadeDB CRUD for per-workspace Initiatives.

An Initiative is created from a completed investigation ("Generate initiative" in chat). It is BOUND
to the product the investigation was run for, OWNED by the user who ran the query, and every field is
DERIVED from the real investigation result — nothing seeded. Per-workspace isolation via the
auth.context contextvar (active_db), exactly like products.store / activity.store.

Storage: ArcadeDB DOCUMENT type `initiatives` (no index — small per workspace). create = INSERT CONTENT
(stores nested tc/owner/source/snapshot objects natively); update = UPDATE … SET with NEUTRAL param
names. The `type` field is stored in column `kind` to avoid ArcadeDB's reserved `@type`.
"""
import os
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = (os.environ.get("ARCADEDB_USER", "root"), os.environ.get("ARCADEDB_PASSWORD", "playwithdata"))

try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None

_TYPE = "initiatives"

# Controlled vocab (matches the frontend). A new investigation-born initiative starts at 'discovered'.
TYPES = ("problem", "opportunity")
CATEGORIES = ("quick_fix", "cost_saving", "quality", "growth", "compliance")
IMPACTS = ("high", "medium", "low")
STAGES = ("discovered", "measured", "validated", "decided", "acting", "launched")
CONFIDENCE = ("none", "low", "medium", "high")
_CONF_PCT = {"high": 85, "medium": 65, "low": 45, "none": 30}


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


def _arcade(sql, params, target, kind="query"):
    body = {"command": sql, "language": "sql"}
    if params:
        body["params"] = params
    verb = "command" if kind == "command" else "query"
    r = httpx.post(f"{ARCADE_URL}/api/v1/{verb}/{target}", json=body, auth=ARCADE_AUTH, timeout=20)
    r.raise_for_status()
    return r.json().get("result", [])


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
            print("[initiatives] ensure_schema failed:", e)
    return target


# ── helpers ───────────────────────────────────────────────────────────────────
def _int(v, d=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return d


def _initials(name):
    parts = (name or "?").strip().split()
    s = ((parts[0][:1] if parts else "") + (parts[1][:1] if len(parts) > 1 else "")).upper()
    return s or "?"


def _owner_fields():
    u = _active_user() or {}
    name = (u.get("name") or "").strip()
    email = (u.get("email") or "").strip()
    display = name or (email.split("@")[0] if email else "Someone")
    return {"id": u.get("id") or u.get("user_id") or "", "name": display, "email": email,
            "initials": _initials(display)}


def _clean(v, allowed, default):
    return v if v in allowed else default


def _product_name(product_id, target):
    if not product_id:
        return None, ""
    try:
        rows = _arcade("SELECT name FROM products WHERE id=:id LIMIT 1", {"id": product_id}, target)
        if rows:
            return product_id, (rows[0].get("name") or "")
    except Exception as e:
        print("[initiatives] product lookup failed:", e)
    return None, ""   # product not found in this workspace → leave unbound rather than fabricate


def _derive(result):
    """Map a real investigation result → the initiative's derived fields. No fabrication: every value
    comes from the result, with documented defaults for the PM-classification fields (type/category/
    stage) that a fresh initiative starts at and the user refines."""
    result = result or {}
    rc = (result.get("root_cause") or "").strip()
    q = (result.get("query") or "").strip()
    name = (rc or q or "Investigation").strip()[:160]
    name = name[:1].upper() + name[1:] if name else name

    conf = _clean(result.get("confidence"), CONFIDENCE, "medium")
    grounding = result.get("grounding") or {}
    pr = grounding.get("pass_rate")
    if isinstance(pr, (int, float)) and 0 <= pr <= 1:
        conf_pct = round(pr * 100)
    else:
        conf_pct = _CONF_PCT.get(conf, 60)

    events = result.get("events") or {}
    stats = result.get("stats") or {}
    ev_total = _int(events.get("total"))
    survivors = _int(stats.get("survivors"))
    candidates = _int(stats.get("candidates"))
    ev_failed = _int(events.get("failed"))
    ev_ok = _int(events.get("succeeded") or events.get("success"))
    signals = ev_total or survivors or candidates or len(result.get("evidence_chain") or [])

    if signals >= 150 or ev_failed >= 100:
        impact = "high"
    elif signals < 30:
        impact = "low"
    else:
        impact = "medium"

    # TC snapshot — a real signal mix: I = grounded internal signals, E = telemetry events measured,
    # C = confidence %. (Labelled I/E/C in the UI; redefinable.)
    tc = {"i": survivors or signals, "e": ev_total, "c": conf_pct}

    hyps = result.get("hypotheses") or []
    primary = ""
    if hyps and isinstance(hyps[0], dict):
        primary = (hyps[0].get("statement") or hyps[0].get("text") or "")[:400]
    bio = events.get("by_integration_outcome") or {}
    integrations = list(bio.keys())[:10] if isinstance(bio, dict) else []

    snapshot = {
        "root_cause": rc[:600], "query": q[:400],
        "events": {"total": ev_total, "succeeded": ev_ok, "failed": ev_failed},
        "primary_hypothesis": primary, "integrations": integrations,
    }
    return {
        "name": name, "kind": "problem", "category": "quality", "impact": impact,
        "stage": "discovered", "signals": signals, "confidence": conf,
        "confidence_pct": conf_pct, "tc": tc, "snapshot": snapshot,
    }


def _shape(r):
    return {
        "id": r.get("id"),
        "product_id": r.get("product_id") or None,
        "product_name": r.get("product_name") or "",
        "name": r.get("name") or "",
        "type": r.get("kind") or "problem",
        "category": r.get("category") or "quality",
        "impact": r.get("impact") or "medium",
        "stage": r.get("stage") or "discovered",
        "signals": _int(r.get("signals")),
        "confidence": r.get("confidence") or "medium",
        "confidence_pct": _int(r.get("confidence_pct")),
        "tc": r.get("tc") if isinstance(r.get("tc"), dict) else {},
        "owner": r.get("owner") if isinstance(r.get("owner"), dict) else {},
        "archived": bool(r.get("archived")),
        "source": r.get("source") if isinstance(r.get("source"), dict) else {},
        "snapshot": r.get("snapshot") if isinstance(r.get("snapshot"), dict) else {},
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
    }


# ── CRUD ────────────────────────────────────────────────────────────────────────
def create_from_investigation(payload, target=None):
    """Create an initiative from a completed investigation. payload = {result, product_id, thread_id,
    message_id}. Owner = the request's signed-in user; product bound (+ validated) from product_id."""
    target = ensure_schema(target)
    result = payload.get("result") or {}
    product_id, product_name = _product_name((payload.get("product_id") or "").strip() or None, target)
    d = _derive(result)
    # an AI-generated title may be supplied by the endpoint; else use the derived name
    name = (payload.get("name") or "").strip()[:160] or d["name"]
    now = _now()
    doc = {
        "id": f"in_{uuid.uuid4().hex[:12]}",
        "workspace_id": _active_workspace_id(),
        "product_id": product_id,
        "product_name": product_name,
        "name": name,
        "kind": d["kind"],
        "category": d["category"],
        "impact": d["impact"],
        "stage": d["stage"],
        "signals": d["signals"],
        "confidence": d["confidence"],
        "confidence_pct": d["confidence_pct"],
        "tc": d["tc"],
        "owner": _owner_fields(),
        "archived": False,
        "source": {
            "thread_id": (payload.get("thread_id") or "")[:120],
            "message_id": (payload.get("message_id") or "")[:120],
            "query": (result.get("query") or "")[:400],
        },
        "snapshot": d["snapshot"],
        "created_at": now,
        "updated_at": now,
    }
    _arcade(f"INSERT INTO {_TYPE} CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape(doc)


def list_initiatives(product_id=None, include_archived=True, target=None):
    target = ensure_schema(target)
    where, params = [], {}
    if product_id:
        where.append("product_id = :pid")
        params["pid"] = product_id
    if not include_archived:
        where.append("(archived IS NULL OR archived = false)")
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    try:
        rows = _arcade(f"SELECT FROM {_TYPE}{clause} ORDER BY updated_at DESC", params or None, target)
        return [_shape(r) for r in rows]
    except Exception as e:
        print("[initiatives] list failed:", e)
        return []


def list_with_counts(product_id=None, target=None):
    """The list + header counts: total ACTIVE, stale (active, not updated in INITIATIVE_STALE_DAYS),
    and archived."""
    items = list_initiatives(product_id=product_id, include_archived=True, target=target)
    stale_days = int(os.environ.get("INITIATIVE_STALE_DAYS", "14"))
    now = datetime.now(timezone.utc)
    stale = archived = active = 0
    for it in items:
        if it.get("archived"):
            archived += 1
            continue
        active += 1
        ts = it.get("updated_at")
        try:
            d = datetime.strptime(ts, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc) if ts else None
        except Exception:
            d = None
        if d and (now - d).days >= stale_days:
            stale += 1
    return {"items": items, "counts": {"total": active, "stale": stale, "archived": archived}}


def get_initiative(iid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} WHERE id=:id LIMIT 1", {"id": iid}, target)
        return _shape(rows[0]) if rows else None
    except Exception as e:
        print("[initiatives] get failed:", e)
        return None


def update_initiative(iid, patch, target=None):
    """Update editable meta only (name/type/category/impact/stage/archived). Returns the fresh row."""
    target = ensure_schema(target)
    existing = get_initiative(iid, target)
    if not existing:
        return None
    sets, params = [], {"id": iid, "pup": _now()}
    if "name" in patch:
        sets.append("name=:pname"); params["pname"] = (patch.get("name") or "").strip()[:160]
    if "type" in patch:
        sets.append("kind=:pkind"); params["pkind"] = _clean(patch.get("type"), TYPES, existing["type"])
    if "category" in patch:
        sets.append("category=:pcat"); params["pcat"] = _clean(patch.get("category"), CATEGORIES, existing["category"])
    if "impact" in patch:
        sets.append("impact=:pimpact"); params["pimpact"] = _clean(patch.get("impact"), IMPACTS, existing["impact"])
    if "stage" in patch:
        sets.append("stage=:pstage"); params["pstage"] = _clean(patch.get("stage"), STAGES, existing["stage"])
    if "archived" in patch:
        sets.append("archived=:parch"); params["parch"] = bool(patch.get("archived"))
    if "product_id" in patch:
        # assign / change / remove the bound product (validated; product_name is re-derived server-side)
        rpid, rname = _product_name((patch.get("product_id") or "").strip() or None, target)
        sets.append("product_id=:ppid"); params["ppid"] = rpid or ""
        sets.append("product_name=:ppname"); params["ppname"] = rname or ""
    if not sets:
        return existing
    sets.append("updated_at=:pup")
    try:
        _arcade(f"UPDATE {_TYPE} SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
    except Exception as e:
        print("[initiatives] update failed:", e)
        return existing
    return get_initiative(iid, target)


def delete_initiative(iid, target=None):
    target = ensure_schema(target)
    try:
        _arcade(f"DELETE FROM {_TYPE} WHERE id=:id", {"id": iid}, target, kind="command")
        return True
    except Exception as e:
        print("[initiatives] delete failed:", e)
        return False
