"""DB access for the auth layer — the global `atmos_auth` database + ArcadeDB admin.

`atmos_auth` is a THIRD global database (besides `atmos` and `atmos_kg`) so that users,
sessions and workspace membership survive workspace switches and never live inside a
per-workspace DB. All reads/writes go through brain.arcade's pooled, retrying client.

This module also wraps the ArcadeDB server-level admin API (CREATE/DROP/LIST DATABASE) used by
workspace provisioning — that endpoint is `/api/v1/server` with NO `/{db}` suffix.
"""
import contextlib
import contextvars
import json
import os

import httpx

from brain import arcade
from brain import config as bconfig

# The global auth/membership DB.
AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")
# The global landing DB (connections / integration catalog live here — shared across workspaces).
GLOBAL_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
GLOBAL_KG_DB = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")


# ── request-scoped read snapshot ─────────────────────────────────────────────
# Building ONE session payload re-read the same rows over and over. Measured on /api/auth/me — the
# single request the boot loading screen waits on — 35 sequential round-trips of which only 13 were
# distinct: the same user row 9 times, the same company row 6, the same subscription 5, the same
# workspace 4. Each one is a separate HTTP call to ArcadeDB, so the payload cost ~4x what its own
# data required, and it is all on the critical path to first paint.
#
# Collapsing them is not a semantic change: those reads are all meant to be ONE snapshot of the
# account taken at one instant, which is what the calling code already believes it is doing. The
# memo is therefore deliberately NOT a TTL cache — it is active only inside an explicit
# `with snapshot():` block and lives in a contextvar, so concurrent requests never share one and
# nothing is retained after the block ends. There is no cross-request staleness window to reason
# about, which matters because the gate ladder keys on user.email_verified / code_verified /
# onboarded: a stale read there would strand someone on a verification screen they had passed.
_snapshot: contextvars.ContextVar = contextvars.ContextVar("auth_db_snapshot", default=None)


@contextlib.contextmanager
def snapshot():
    """Collapse identical atmos_auth READS inside this block to one round-trip each."""
    token = _snapshot.set({})
    try:
        yield
    finally:
        _snapshot.reset(token)


def _copy_rows(rows):
    """Hand each caller its own rows so one caller mutating a row can't be seen by the next.
    These are flat scalar records, so a per-row shallow copy is enough and stays cheap."""
    if not isinstance(rows, list):
        return rows
    return [dict(r) if isinstance(r, dict) else r for r in rows]


# ── atmos_auth access ────────────────────────────────────────────────────────
def aq(sql, params=None):
    """Read from atmos_auth."""
    cache = _snapshot.get()
    if cache is None:
        return arcade.query_on(AUTH_DB, sql, params)
    try:
        key = (sql, json.dumps(params, sort_keys=True, default=str) if params else None)
    except Exception:
        return arcade.query_on(AUTH_DB, sql, params)   # unhashable params: just read
    if key not in cache:
        cache[key] = arcade.query_on(AUTH_DB, sql, params)
    return _copy_rows(cache[key])


def ac(sql, params=None):
    """Mutate atmos_auth."""
    cache = _snapshot.get()
    if cache is not None:
        cache.clear()      # a write inside the block must not be shadowed by a read taken before it
    return arcade.command_on(AUTH_DB, sql, params)


# ── ArcadeDB server-level admin (CREATE / DROP / LIST DATABASE) ───────────────
def _server_command(command):
    """POST a server-level command (e.g. 'create database X'). Returns parsed JSON."""
    url = f"{bconfig.ARCADE_URL}/api/v1/server"
    r = httpx.post(url, json={"command": command}, auth=bconfig.ARCADE_AUTH, timeout=120)
    if r.status_code >= 400:
        raise arcade.ArcadeError(f"ArcadeDB server HTTP {r.status_code}: {r.text[:300]}\nCMD: {command}")
    try:
        return r.json()
    except Exception:
        return {}


def list_databases():
    """All database names on the ArcadeDB server."""
    url = f"{bconfig.ARCADE_URL}/api/v1/databases"
    r = httpx.get(url, auth=bconfig.ARCADE_AUTH, timeout=30)
    r.raise_for_status()
    return r.json().get("result", []) or []


def database_exists(name):
    return name in set(list_databases())


def create_database(name):
    """Create an empty database if absent. Returns True if it created one."""
    if database_exists(name):
        return False
    _server_command(f"create database {name}")
    return True


def drop_database(name):
    """Drop a database if present. Returns True if it dropped one. USE WITH CARE."""
    if not database_exists(name):
        return False
    _server_command(f"drop database {name}")
    return True
