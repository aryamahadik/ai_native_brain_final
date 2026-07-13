"""One-time, fail-closed ownership migration for pre-isolation connections.

Early local installs stored integration connections without ``workspace_id``.
That was tolerable with one global data store, but a per-workspace KG must never
continue resolving those rows as a shared fallback.  When there is exactly one
workspace, ownership is unambiguous and we can claim the rows automatically.
With two or more workspaces the function deliberately does nothing; a platform
administrator must perform an explicit audited migration instead.
"""
from datetime import datetime, timezone
import os

from brain import arcade

from . import db

AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")


def _now():
    return datetime.now(timezone.utc).isoformat()


def claim_if_single_workspace():
    """Bind all unscoped legacy connections to the sole workspace, or no-op.

    Returns an auditable summary and never exposes credential material.  This is
    idempotent: once a row is bound it is no longer selected on future startups.
    """
    try:
        workspaces = arcade.query_on(AUTH_DB, "SELECT id FROM workspaces LIMIT 2") or []
    except Exception as exc:
        return {"claimed": 0, "skipped": "workspace_lookup_failed", "error": str(exc)[:160]}
    if len(workspaces) != 1 or not workspaces[0].get("id"):
        return {"claimed": 0, "skipped": "workspace_count_not_one", "workspace_count": len(workspaces)}
    workspace_id = workspaces[0]["id"]
    try:
        legacy = db.q("SELECT id FROM connections WHERE workspace_id IS NULL") or []
    except Exception as exc:
        return {"claimed": 0, "skipped": "connection_lookup_failed", "error": str(exc)[:160]}
    ids = [r.get("id") for r in legacy if r.get("id")]
    if not ids:
        return {"claimed": 0, "workspace_id": workspace_id, "skipped": "none"}
    try:
        db.cmd("UPDATE connections SET workspace_id=:w, legacy_claimed_at=:t, "
               "legacy_claim_reason='single_workspace_migration', updated_at=:t "
               "WHERE id IN :ids AND workspace_id IS NULL",
               {"w": workspace_id, "t": _now(), "ids": ids})
    except Exception as exc:
        return {"claimed": 0, "workspace_id": workspace_id, "skipped": "claim_failed",
                "error": str(exc)[:160]}
    return {"claimed": len(ids), "workspace_id": workspace_id}
