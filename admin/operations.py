"""Read-only, secret-safe operational health for the platform console.

This deliberately exposes only the minimum useful signal to a platform administrator:
whether the auth, application, and graph stores can answer a harmless query, a compact brain
run state, and coarse host pressure.  It never returns database names, credentials, stack traces,
or environment values.  A failed probe is represented as ``degraded`` rather than leaking an
implementation error into the browser.
"""
from __future__ import annotations

import os
import shutil
import time
from datetime import datetime, timezone

from auth import db

_STARTED_AT = time.time()


def _utc_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _probe(name, fn):
    try:
        fn()
        return {"name": name, "status": "healthy"}
    except Exception:
        # Error text can contain statements, paths, or connection metadata.  It belongs in
        # protected server logs, not a browser response.
        return {"name": name, "status": "degraded"}


def _brain_state():
    """Return only a small status summary if the global KG exposes brain_status."""
    try:
        from brain import arcade
        rows = arcade.query_on(
            db.GLOBAL_KG_DB,
            "SELECT status, started_at, finished_at, stage, updated_at FROM brain_status "
            "ORDER BY updated_at DESC LIMIT 1",
        ) or []
        row = rows[0] if rows else {}
        return {
            "status": row.get("status") or "idle",
            "stage": row.get("stage") or None,
            "updated_at": row.get("updated_at") or row.get("finished_at") or row.get("started_at") or None,
        }
    except Exception:
        # The table is optional in early installations.  An unavailable run monitor must never
        # make a healthy account/admin console look broken.
        return {"status": "unavailable", "stage": None, "updated_at": None}


def snapshot():
    """A coarse, browser-safe health snapshot for ``GET /api/admin/operations``."""
    components = [
        _probe("Identity store", lambda: db.aq("SELECT 1 AS ok LIMIT 1")),
    ]
    try:
        from brain import arcade
        components.append(_probe("Application store", lambda: arcade.query_on(db.GLOBAL_DB, "SELECT 1 AS ok LIMIT 1")))
        components.append(_probe("Knowledge graph", lambda: arcade.query_on(db.GLOBAL_KG_DB, "SELECT 1 AS ok LIMIT 1")))
    except Exception:
        components.extend([
            {"name": "Application store", "status": "degraded"},
            {"name": "Knowledge graph", "status": "degraded"},
        ])

    disk = None
    try:
        usage = shutil.disk_usage(os.getcwd())
        disk = {"used_percent": round((usage.used / usage.total) * 100, 1)} if usage.total else None
    except Exception:
        pass
    load = None
    try:
        load = round(float(os.getloadavg()[0]), 2)
    except Exception:
        pass

    degraded = any(c["status"] != "healthy" for c in components)
    return {
        "status": "degraded" if degraded else "healthy",
        "refreshed_at": _utc_now(),
        "uptime_seconds": max(0, int(time.time() - _STARTED_AT)),
        "components": components,
        "runtime": {"load_1m": load, "disk_used_percent": (disk or {}).get("used_percent")},
        "brain": _brain_state(),
    }
