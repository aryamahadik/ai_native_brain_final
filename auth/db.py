"""DB access for the auth layer — the global `atmos_auth` database + ArcadeDB admin.

`atmos_auth` is a THIRD global database (besides `atmos` and `atmos_kg`) so that users,
sessions and workspace membership survive workspace switches and never live inside a
per-workspace DB. All reads/writes go through brain.arcade's pooled, retrying client.

This module also wraps the ArcadeDB server-level admin API (CREATE/DROP/LIST DATABASE) used by
workspace provisioning — that endpoint is `/api/v1/server` with NO `/{db}` suffix.
"""
import os

import httpx

from brain import arcade
from brain import config as bconfig

# The global auth/membership DB.
AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")
# The global landing DB (connections / integration catalog live here — shared across workspaces).
GLOBAL_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
GLOBAL_KG_DB = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")


# ── atmos_auth access ────────────────────────────────────────────────────────
def aq(sql, params=None):
    """Read from atmos_auth."""
    return arcade.query_on(AUTH_DB, sql, params)


def ac(sql, params=None):
    """Mutate atmos_auth."""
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
