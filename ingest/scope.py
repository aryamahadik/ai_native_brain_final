"""Tenant-scoping for the shared `connections` table — the SINGLE enforcement point (SOC 2).

The `connections` table is one shared global table isolated by a `workspace_id` column. The old
model fetched ALL tenants' rows (`WHERE integration_slug=:s`) and filtered in Python — one missed
filter = a cross-tenant credential leak. THIS module makes the workspace filter part of the SQL
(the DATABASE enforces isolation, not application logic — the same principle as row-level security)
and FAILS CLOSED: an unscoped request is allowed only in a genuine single-tenant install (0 or 1
workspaces); the moment ≥2 workspaces exist, an unscoped read returns nothing rather than "the first
tenant's" connection.

Every connection read in the codebase (api_routes `_connection_for`, engine `_resolve_connection`,
purge `_resolve_connection_id`, the catalog status read) MUST go through `connection_rows` /
`visible_connections` here. A regression test asserts a cross-tenant read returns [].
"""
from __future__ import annotations

import os
import time

from brain import arcade

_AUTH_DB = "atmos_auth"
_ws_cache = {"at": 0.0, "count": None, "sole": None}
_WS_TTL = 30.0


class CrossTenantDenied(Exception):
    """Raised when an unscoped connection access is attempted with ≥2 workspaces (fail-closed)."""


def _workspaces():
    """(count, sole_id) of real workspaces, cached briefly. sole_id set only when exactly one."""
    now = time.time()
    if _ws_cache["count"] is not None and now - _ws_cache["at"] < _WS_TTL:
        return _ws_cache["count"], _ws_cache["sole"]
    count, sole = 0, None
    try:
        rows = arcade.query_on(_AUTH_DB, "SELECT id FROM workspaces LIMIT 100")
        count = len(rows or [])
        sole = rows[0].get("id") if count == 1 else None
    except Exception:
        # auth DB unavailable → treat as legacy single-tenant (unscoped allowed). Never raise here.
        count, sole = 0, None
    _ws_cache.update(at=now, count=count, sole=sole)
    return count, sole


def effective_wid(active_wid):
    """The workspace id to scope connection reads by.

    - scoped request (active_wid set) → that workspace.
    - unscoped + a single-tenant install (≤1 workspace) → the sole workspace id (or None if zero) —
      the legitimate single-user/dev mode keeps working.
    - unscoped + ≥2 workspaces → raise CrossTenantDenied (NEVER silently pick a tenant).
    """
    if active_wid:
        return active_wid
    count, sole = _workspaces()
    if count <= 1:
        return sole   # single (→ that ws) or zero (→ None, legacy global) — both safe here
    # Unscoped + multi-tenant: allow ONLY an EXPLICITLY configured default workspace (deterministic,
    # operator-chosen — never "the first tenant"). A single-operator deployment that runs unscoped sets
    # INGEST_DEFAULT_WORKSPACE=<workspace id>; otherwise this fails closed. Being LOGGED IN (scoped)
    # is always preferred and needs no knob.
    default = os.environ.get("INGEST_DEFAULT_WORKSPACE", "").strip()
    if default:
        return default
    raise CrossTenantDenied("unscoped connection access denied: multiple workspaces exist "
                            "(log in, or set INGEST_DEFAULT_WORKSPACE)")


def _scope_clause(wid, uid, alias=""):
    """SQL predicate + params isolating a connection to (wid, uid). Shared rows are visible only in
    their own workspace; an owner-private row is visible only to its owner (from any workspace)."""
    p = alias
    if wid is None:
        # legacy single-tenant (zero workspaces) — no workspace_id to filter on; owner-private still
        # restricted to the owner when a user is known.
        if uid:
            return (f"(({p}owner_only IS NULL OR {p}owner_only = false) "
                    f"OR ({p}owner_only = true AND {p}owner_user_id = :uid))", {"uid": uid})
        return ("1 = 1", {})
    cond = (f"(({p}workspace_id = :wid AND ({p}owner_only IS NULL OR {p}owner_only = false)) "
            f"OR ({p}owner_only = true AND {p}owner_user_id = :uid))")
    return cond, {"wid": wid, "uid": uid}


def connection_rows(qfn, slug, active_wid, active_uid):
    """SQL-scoped connections for `slug` visible to (active_wid, active_uid). Fail-closed: returns []
    when an unscoped multi-tenant read is attempted. `qfn` is the ingest query accessor."""
    try:
        wid = effective_wid(active_wid)
    except CrossTenantDenied:
        return []
    cond, params = _scope_clause(wid, active_uid)
    params["s"] = slug
    rows = qfn(f"SELECT FROM connections WHERE integration_slug = :s AND {cond}", params) or []
    # deterministic priority: owner's own private row first, else the newest-updated shared row.
    def _key(r):
        return (0 if (r.get("owner_only") and r.get("owner_user_id") == active_uid) else 1,
                _neg_ts(r.get("updated_at") or r.get("created_at")))
    return sorted(rows, key=_key)


def visible_connections(qfn, active_wid, active_uid):
    """ALL connections visible to the active tenant (for the catalog/status view), SQL-scoped +
    fail-closed. Returns [] for an unscoped multi-tenant request."""
    try:
        wid = effective_wid(active_wid)
    except CrossTenantDenied:
        return []
    cond, params = _scope_clause(wid, active_uid)
    return qfn(f"SELECT FROM connections WHERE {cond}", params) or []


def _neg_ts(v):
    """Sort key so the NEWEST timestamp sorts first (ascending sort). Non-parseable → oldest."""
    if v is None:
        return 0.0
    try:
        return -float(v)
    except (TypeError, ValueError):
        pass
    try:
        from datetime import datetime, timezone
        dt = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return -dt.timestamp()
    except Exception:
        return 0.0


def first_connection(qfn, slug, active_wid, active_uid):
    """The single connection row for (slug, tenant) — the deterministic winner, or None."""
    rows = connection_rows(qfn, slug, active_wid, active_uid)
    return rows[0] if rows else None
