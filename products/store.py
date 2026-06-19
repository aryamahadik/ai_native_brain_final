"""products.store — ArcadeDB CRUD for per-workspace Products.

A product is the CONTAINER that owns everything done for it in the platform (its
investigations, web scrapes and — later — initiatives drop their data into it, so the
product can be tracked over time). It is stored per workspace: every read/write targets
the ACTIVE workspace's DB via the auth.context contextvar, falling back to the global
`atmos` when unscoped — exactly the pattern activity.store uses.

`integrations` is the per-integration COVERAGE MAP — {slug: 'enabled'|'disabled'} for the
integrations a product has been ADDED to. A slug NOT in the map = not added. 'enabled' = its
data feeds this product's investigation KG traversal; 'disabled' = added but paused (won't
feed); removing un-adds it. (The map is persisted here; the investigation enforces it when the
product-scoped investigation flow is wired.) A new product starts EMPTY (added to nothing) —
opt-in: you add it per integration from the integration's Products tab (or the product's
Coverage tab).

Self-contained (loads .env so import order vs server.py never matters). No index — the
table is tiny (a handful of products per workspace), so reads scan+sort. UPSERT is
emulated DELETE-then-INSERT is not needed: create = INSERT CONTENT (stores the map
natively), update/toggle = UPDATE … SET with NEUTRAL param names (`:pname`/`:pdesc` —
ArcadeDB misparses a placeholder literally named `:name`/`:desc`).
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

# Per-workspace isolation: read the active workspace's DB + id from the auth contextvar.
try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None

_TYPE = "products"

# The 18-integration catalog (slugs) — the universe of coverage toggles. Mirrors the
# frontend INTEGRATIONS list and the ingest catalog; kept here so the default coverage map
# is grounded server-side and a stray slug from a client can't widen it.
ALL_INTEGRATIONS = [
    "stripe", "github", "gitlab", "figma", "notion", "linear", "intercom", "sentry",
    "jira", "confluence", "zendesk", "amplitude", "posthog", "mixpanel", "datadog",
    "slack", "teams", "gdrive",
]
_STATUSES = ("active", "planning", "paused")


def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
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


# ── schema (idempotent, tracked per target DB; no index) ──────────────────────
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
            print("[products] ensure_schema failed:", e)
    return target


# ── helpers ───────────────────────────────────────────────────────────────────
_INT_STATUSES = ("enabled", "disabled")


def _norm_integrations(raw):
    """Normalize the product↔integration map to {slug: 'enabled'|'disabled'} for ADDED integrations
    only. A slug NOT present = not added (opt-in; a new product starts empty). 'enabled' = added and
    feeds the product's investigation KG traversal; 'disabled' = added but paused (won't feed). Legacy
    bools are accepted (True→'enabled', False/absent→not added). Unknown slugs / invalid statuses are
    dropped."""
    out = {}
    if isinstance(raw, dict):
        for s, v in raw.items():
            if s not in ALL_INTEGRATIONS:
                continue
            if v in _INT_STATUSES:
                out[s] = v
            elif v is True:
                out[s] = "enabled"
            # False / None / 'removed' / anything else → not added
    return out


def _clean_status(s):
    return s if s in _STATUSES else "planning"


def _shape(r):
    # {slug: 'enabled'|'disabled'} for ADDED integrations only; absent slug = not added
    integrations = _norm_integrations(r.get("integrations"))
    return {
        "id": r.get("id"),
        "name": r.get("name") or "",
        "area": r.get("area") or "",
        "color": r.get("color") or "#1863dc",
        "status": r.get("status") or "planning",
        "owner": r.get("owner") or "",
        "description": r.get("description") or "",
        "integrations": integrations,
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
    }


# ── CRUD ────────────────────────────────────────────────────────────────────────
def list_products(target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} ORDER BY created_at DESC", None, target)
        return [_shape(r) for r in rows]
    except Exception as e:
        print("[products] list failed:", e)
        return []


def get_product(pid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} WHERE id=:id LIMIT 1", {"id": pid}, target)
        return _shape(rows[0]) if rows else None
    except Exception as e:
        print("[products] get failed:", e)
        return None


def create_product(data, target=None):
    target = ensure_schema(target)
    now = _now()
    doc = {
        "id": data.get("id") or f"p_{uuid.uuid4().hex[:12]}",
        "workspace_id": _active_workspace_id(),
        "name": (data.get("name") or "").strip()[:160] or "Untitled product",
        "area": (data.get("area") or "").strip()[:120],
        "color": (data.get("color") or "#1863dc").strip()[:16] or "#1863dc",
        "status": _clean_status(data.get("status")),
        "owner": (data.get("owner") or "").strip()[:160],
        "description": (data.get("description") or "").strip()[:2000],
        "integrations": _norm_integrations(data.get("integrations")),
        "created_at": now,
        "updated_at": now,
    }
    _arcade(f"INSERT INTO {_TYPE} CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape(doc)


def update_product(pid, data, target=None):
    """Update a product's META fields only (name/area/color/status/owner/description). Coverage is
    changed via set_integration so a meta edit never clobbers the toggle map. Returns the fresh
    product, or None if it doesn't exist."""
    target = ensure_schema(target)
    existing = get_product(pid, target)
    if not existing:
        return None
    params = {
        "pname": (data.get("name") or "").strip()[:160] or existing["name"],
        "parea": (data.get("area") or "").strip()[:120],
        "pcolor": (data.get("color") or existing["color"]).strip()[:16] or "#1863dc",
        "pstatus": _clean_status(data.get("status")),
        "powner": (data.get("owner") or "").strip()[:160],
        "pdesc": (data.get("description") or "").strip()[:2000],
        "pup": _now(),
        "id": pid,
    }
    try:
        _arcade(
            f"UPDATE {_TYPE} SET name=:pname, area=:parea, color=:pcolor, status=:pstatus, "
            f"owner=:powner, description=:pdesc, updated_at=:pup WHERE id=:id",
            params, target, kind="command",
        )
    except Exception as e:
        print("[products] update failed:", e)
        return existing
    return get_product(pid, target)


def set_integration(pid, slug, status, target=None):
    """Add / enable / disable / remove ONE integration for a product.
    status ∈ {'enabled','disabled','removed'}:
      · 'enabled'  — added; its data feeds this product's investigation KG traversal
      · 'disabled' — added but paused (stays in the product's list, won't feed)
      · 'removed'  — un-added (back to the picker; you'd add it again)
    Returns the fresh product, or None if missing. Invalid status / unknown slug → no-op."""
    target = ensure_schema(target)
    existing = get_product(pid, target)
    if not existing or slug not in ALL_INTEGRATIONS:
        return existing
    cov = dict(existing.get("integrations") or {})
    if status == "removed":
        cov.pop(slug, None)
    elif status in _INT_STATUSES:
        cov[slug] = status
    else:
        return existing
    cov = _norm_integrations(cov)
    try:
        _arcade(
            f"UPDATE {_TYPE} SET integrations=:pint, updated_at=:pup WHERE id=:id",
            {"pint": cov, "pup": _now(), "id": pid}, target, kind="command",
        )
    except Exception as e:
        print("[products] set_integration failed:", e)
        return existing
    return get_product(pid, target)


def delete_product(pid, target=None):
    target = ensure_schema(target)
    try:
        _arcade(f"DELETE FROM {_TYPE} WHERE id=:id", {"id": pid}, target, kind="command")
        return True
    except Exception as e:
        print("[products] delete failed:", e)
        return False
