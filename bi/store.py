"""bi.store — saved charts and dashboards, kept IN the active workspace's own database.

THAT PLACEMENT *IS* THE ISOLATION. `bi_charts` and `bi_dashboards` are created in the database the
`auth.context` contextvar resolves to (the same routing memory/store.py and pages/store.py use), so
"list my charts" is physically scoped: another workspace's chart id is not in this database, `get()`
returns None, and the route 404s before it can run anybody's query. There is no per-row workspace
filter to forget, because there is no shared table to filter.

Both the chart SPEC and the dashboard LAYOUT are stored as JSON **strings**. That is the house
pattern for nested structures on ArcadeDB (`signal_clean.structured_fields`, `page_sheets.workbook`)
— an embedded map invites schema inference on keys that are user-defined, and a string round-trips
byte-identically.

No indexes (project rule, CLAUDE.md §0h) — a workspace holds tens of these, not millions.
"""
from __future__ import annotations

import json
import os
import threading
import uuid
from datetime import datetime, timezone

from brain import arcade

try:
    from auth import context as _ws_context
except Exception:                                    # pragma: no cover
    _ws_context = None

ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
_CHARTS = "bi_charts"
_DASH = "bi_dashboards"
MAX_SPEC_BYTES = int(os.environ.get("BI_MAX_SPEC_BYTES", str(256 * 1024)))
_ready: set[str] = set()
_lock = threading.Lock()


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def active_db() -> str:
    """Charts live in the workspace's PRIMARY database (alongside pages/products), while the DATA
    they query lives in its KG database. Two different databases on purpose: definitions are product
    content, the graph is analytics."""
    try:
        return (_ws_context.active_db() if _ws_context else None) or ARCADE_DB
    except Exception:                                # noqa: BLE001
        return ARCADE_DB


def _user() -> dict:
    try:
        u = (_ws_context.active_user() if _ws_context else None) or {}
    except Exception:                                # noqa: BLE001
        u = {}
    return {"id": u.get("id") or u.get("user_id") or "",
            "name": u.get("name") or u.get("email") or ""}


def ensure_schema(target: str | None = None) -> str:
    target = target or active_db()
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        try:
            for t in (_CHARTS, _DASH):
                arcade.command_on(target, f"CREATE DOCUMENT TYPE {t} IF NOT EXISTS", None)
            _ready.add(target)
        except Exception as e:                       # pragma: no cover
            print("[bi.store] ensure_schema failed:", e)
    return target


def _dumps(obj, what: str) -> str:
    s = json.dumps(obj or {}, ensure_ascii=False, separators=(",", ":"))
    if len(s.encode("utf-8")) > MAX_SPEC_BYTES:
        raise ValueError(f"{what} is too large")
    return s


def _loads(raw):
    if isinstance(raw, (dict, list)):
        return raw
    if not isinstance(raw, str) or not raw.strip():
        return {}
    try:
        return json.loads(raw)
    except Exception:                                # noqa: BLE001
        return {}


# ── charts ────────────────────────────────────────────────────────────────────────────────────
def _shape_chart(r: dict) -> dict:
    return {"id": r.get("id") or "", "title": r.get("title") or "Untitled",
            "chart_type": r.get("chart_type") or "bar",
            "spec": _loads(r.get("spec")),
            "created_at": r.get("created_at") or "", "updated_at": r.get("updated_at") or "",
            "created_by": r.get("created_by") or {}}


def list_charts(target: str | None = None) -> list[dict]:
    target = ensure_schema(target)
    try:
        rows = arcade.query_on(
            target, f"SELECT id, title, chart_type, spec, created_at, updated_at, created_by "
                    f"FROM {_CHARTS} ORDER BY updated_at DESC", None) or []
    except Exception as e:                           # noqa: BLE001
        print("[bi.store] list_charts failed:", e)
        return []
    return [_shape_chart(r) for r in rows]


def get_chart(cid: str, target: str | None = None) -> dict | None:
    target = ensure_schema(target)
    try:
        rows = arcade.query_on(
            target, f"SELECT id, title, chart_type, spec, created_at, updated_at, created_by "
                    f"FROM {_CHARTS} WHERE id = :cid LIMIT 1", {"cid": cid}) or []
    except Exception as e:                           # noqa: BLE001
        print("[bi.store] get_chart failed:", e)
        return None
    return _shape_chart(rows[0]) if rows else None


def save_chart(title: str, chart_type: str, spec: dict, cid: str | None = None,
               target: str | None = None) -> dict:
    target = ensure_schema(target)
    now = _now()
    payload = _dumps(spec, "chart definition")
    if cid:
        existing = get_chart(cid, target)
        if not existing:
            raise LookupError("chart not found")
        # NEUTRAL PARAM NAMES. A placeholder literally called `:name` before a comma misparses on
        # ArcadeDB, and `:desc` collides with the DESC keyword (CLAUDE.md §0z) — hence :bititle etc.
        arcade.command_on(
            target,
            f"UPDATE {_CHARTS} SET title=:bititle, chart_type=:bitype, spec=:bispec, "
            f"updated_at=:biup WHERE id=:cid",
            {"bititle": str(title or existing["title"])[:200], "bitype": str(chart_type or "bar")[:40],
             "bispec": payload, "biup": now, "cid": cid})
        return get_chart(cid, target) or existing
    doc = {"id": f"chart_{uuid.uuid4().hex[:14]}", "title": str(title or "Untitled")[:200],
           "chart_type": str(chart_type or "bar")[:40], "spec": payload,
           "workspace_id": (_ws_context.active_workspace_id() if _ws_context else "") or "",
           "created_at": now, "updated_at": now, "created_by": _user()}
    arcade.command_on(target, f"INSERT INTO {_CHARTS} CONTENT :doc", {"doc": doc})
    return _shape_chart(doc)


def delete_chart(cid: str, target: str | None = None) -> bool:
    target = ensure_schema(target)
    try:
        arcade.command_on(target, f"DELETE FROM {_CHARTS} WHERE id = :cid", {"cid": cid})
        # a deleted chart must not linger as a hole in any dashboard
        for d in list_dashboards(target):
            tiles = [t for t in (d.get("layout") or []) if t.get("chart_id") != cid]
            if len(tiles) != len(d.get("layout") or []):
                save_dashboard(d["title"], tiles, d.get("filters"), d["id"], target)
        return True
    except Exception as e:                           # noqa: BLE001
        print("[bi.store] delete_chart failed:", e)
        return False


# ── dashboards ────────────────────────────────────────────────────────────────────────────────
def _shape_dash(r: dict) -> dict:
    layout = _loads(r.get("layout"))
    return {"id": r.get("id") or "", "title": r.get("title") or "Untitled dashboard",
            "layout": layout if isinstance(layout, list) else [],
            "filters": _loads(r.get("filters")) or [],
            "created_at": r.get("created_at") or "", "updated_at": r.get("updated_at") or "",
            "created_by": r.get("created_by") or {}}


def list_dashboards(target: str | None = None) -> list[dict]:
    target = ensure_schema(target)
    try:
        rows = arcade.query_on(
            target, f"SELECT id, title, layout, filters, created_at, updated_at, created_by "
                    f"FROM {_DASH} ORDER BY updated_at DESC", None) or []
    except Exception as e:                           # noqa: BLE001
        print("[bi.store] list_dashboards failed:", e)
        return []
    return [_shape_dash(r) for r in rows]


def get_dashboard(did: str, target: str | None = None) -> dict | None:
    target = ensure_schema(target)
    try:
        rows = arcade.query_on(
            target, f"SELECT id, title, layout, filters, created_at, updated_at, created_by "
                    f"FROM {_DASH} WHERE id = :did LIMIT 1", {"did": did}) or []
    except Exception as e:                           # noqa: BLE001
        print("[bi.store] get_dashboard failed:", e)
        return None
    return _shape_dash(rows[0]) if rows else None


def save_dashboard(title: str, layout: list, filters: list | None = None, did: str | None = None,
                   target: str | None = None) -> dict:
    target = ensure_schema(target)
    now = _now()
    lay = _dumps(layout or [], "dashboard layout")
    flt = _dumps(filters or [], "dashboard filters")
    if did:
        existing = get_dashboard(did, target)
        if not existing:
            raise LookupError("dashboard not found")
        arcade.command_on(
            target,
            f"UPDATE {_DASH} SET title=:bititle, layout=:bilay, filters=:biflt, updated_at=:biup "
            f"WHERE id=:did",
            {"bititle": str(title or existing["title"])[:200], "bilay": lay, "biflt": flt,
             "biup": now, "did": did})
        return get_dashboard(did, target) or existing
    doc = {"id": f"bidash_{uuid.uuid4().hex[:14]}", "title": str(title or "Untitled dashboard")[:200],
           "layout": lay, "filters": flt,
           "workspace_id": (_ws_context.active_workspace_id() if _ws_context else "") or "",
           "created_at": now, "updated_at": now, "created_by": _user()}
    arcade.command_on(target, f"INSERT INTO {_DASH} CONTENT :doc", {"doc": doc})
    return _shape_dash(doc)


def add_chart_to_dashboards(cid: str, dashboard_ids: list[str], span: int = 6,
                            target: str | None = None) -> list[dict]:
    """APPEND one chart as a tile on each named dashboard. Returns the dashboards it landed on.

    Append-only and server-side ON PURPOSE. `save_dashboard` REPLACES the whole layout, so the
    obvious client-side loop (read each dashboard, append, write back) is a read-modify-write race
    across N round-trips: two saves interleaving lose a tile, and any request that omitted `layout`
    used to erase the board outright. Doing it here means one call, one read-modify-write per
    dashboard, inside the same process that owns the write.

    IDEMPOTENT per dashboard: a chart already on a board is left exactly where the user put it,
    keeping its position and size. It also has to be — the UI keys its React tiles on `chart_id`,
    so a duplicate tile would collide.

    ISOLATION is inherited, not re-implemented: `get_dashboard` reads the ACTIVE workspace's own
    database, so an id belonging to another workspace simply is not there and is skipped.
    """
    target = ensure_schema(target)
    try:
        span = max(1, min(int(span or 6), 12))
    except (TypeError, ValueError):
        span = 6
    out: list[dict] = []
    seen: set[str] = set()
    for did in dashboard_ids or []:
        did = str(did or "")
        if not did or did in seen:
            continue
        seen.add(did)
        d = get_dashboard(did, target)
        if not d:
            continue
        layout = [t for t in (d.get("layout") or []) if isinstance(t, dict)]
        if not any(t.get("chart_id") == cid for t in layout):
            layout.append({"chart_id": cid, "span": span})
            try:
                d = save_dashboard(d["title"], layout, d.get("filters"), did, target)
            except (LookupError, ValueError) as e:
                # one unwritable dashboard must not lose the others
                print("[bi.store] add_chart_to_dashboards skipped", did, e)
                continue
        out.append(d)
    return out


def delete_dashboard(did: str, target: str | None = None) -> bool:
    target = ensure_schema(target)
    try:
        arcade.command_on(target, f"DELETE FROM {_DASH} WHERE id = :did", {"did": did})
        return True
    except Exception as e:                           # noqa: BLE001
        print("[bi.store] delete_dashboard failed:", e)
        return False
