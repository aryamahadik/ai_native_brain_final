"""act.poller — the background soak clock for the Sentry verifying gate.

The gate opens a watch window when a task merges, but nothing re-evaluates it over time on its own — a
task could otherwise sit in Verifying forever (the window elapses but no user clicks Recheck). This
daemon is that clock: every ACT_SENTRY_POLL_SEC it sweeps EVERY workspace's Verifying tech tasks and
runs the same `engine.run_sentry_scan` the on-demand endpoint runs — attributing ingested Sentry
errors to the merged change, auto-filing a bug for a strong regression, and advancing a clean, elapsed
window to Done.

Runs on ONE daemon thread spawned from server.py's startup hook (mirrors `_finalize_sweep_loop`). A
fresh thread does NOT inherit request contextvars, so each workspace iteration re-binds the active DBs
via `auth.context.set_active(...)` (exactly the `_spawn_code_analysis` pattern) and resets after. Soak
state lives on the DB gate (not this thread), so a `reload=True` respawn resumes cleanly. Best-effort:
NEVER raises out of the loop.
"""
import os
import time
import threading
from datetime import datetime, timezone

from . import store, engine

try:
    from auth import context as _authctx
except Exception:  # pragma: no cover
    _authctx = None

try:
    from brain import arcade as _arcade
except Exception:  # pragma: no cover
    _arcade = None

POLL_SEC = int(os.environ.get("ACT_SENTRY_POLL_SEC", "300"))
MIN_RESCAN_SEC = int(os.environ.get("ACT_SENTRY_MIN_RESCAN_SEC", "240"))
ENABLED = os.environ.get("ACT_SENTRY_POLL_ENABLED", "1") not in ("0", "false", "False", "")
MAX_TASKS_PER_WS = int(os.environ.get("ACT_SENTRY_POLL_MAX_TASKS", "500"))
_AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")

_started = False
_start_lock = threading.Lock()


def _now_epoch():
    return datetime.now(timezone.utc).timestamp()


def _parse_epoch(iso):
    try:
        s = str(iso).strip().replace("Z", "+00:00")
        if not s:
            return None
        dt = datetime.fromisoformat(s[:26] if "+" not in s[:26] else s[:32])
        return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp()
    except Exception:
        return None


def _enumerate_workspaces():
    """[{id, db, kg_db}] from the global auth DB. Returns [] for the GENUINE single-user/auth-off case
    (no workspace rows) → the caller scans the global default DB pair. Returns None on a query FAILURE
    (transient auth-DB error) so the caller SKIPS this tick rather than mis-scanning the global DB while
    real per-workspace data is temporarily unreachable."""
    if not _arcade:
        return []
    try:
        rows = _arcade.query_on(_AUTH_DB, "SELECT id, db_name, kg_db_name FROM workspaces LIMIT 5000")
    except Exception as e:
        print("[act-sentry-poll] workspace enumeration failed (skipping tick):", e)
        return None
    out = []
    for r in rows or []:
        if r.get("db_name") and r.get("kg_db_name"):
            out.append({"id": r.get("id"), "db": r.get("db_name"), "kg_db": r.get("kg_db_name")})
    return out


def _scan_workspace():
    """Scan the CURRENTLY-BOUND workspace's Verifying tech tasks (context already set by the caller)."""
    try:
        tasks = store.list_workspace_tasks()
    except Exception as e:
        print("[act-sentry-poll] list tasks failed:", e)
        return 0
    now = _now_epoch()
    n = 0
    for t in tasks[:MAX_TASKS_PER_WS]:
        if t.get("flow") != "tech" or t.get("status") != "verifying":
            continue
        sg = (t.get("gate") or {}).get("sentry") or {}
        # throttle: skip a task scanned within MIN_RESCAN_SEC (avoid re-reading the KG every tick)
        last = _parse_epoch(sg.get("scanned_at"))
        if last and (now - last) < MIN_RESCAN_SEC:
            continue
        try:
            engine.run_sentry_scan(t.get("id"))
            n += 1
        except Exception as e:
            print("[act-sentry-poll] scan", t.get("id"), "failed:", e)
    return n


def _tick():
    workspaces = _enumerate_workspaces()
    if workspaces is None:
        return 0                       # enumeration failed → skip this tick (don't mis-scan the global DB)
    if not workspaces:
        # genuine single-user / auth-off → scan the global default DB pair (contextvars None → atmos/atmos_kg)
        return _scan_workspace()
    total = 0
    for ws in workspaces:
        try:
            if _authctx:
                _authctx.set_active(ws.get("db"), ws.get("kg_db"), ws.get("id"), None)
            total += _scan_workspace()
        except Exception as e:
            print("[act-sentry-poll] workspace", ws.get("id"), "failed:", e)
        finally:
            if _authctx:
                _authctx.reset_active()
    return total


def soak_loop():
    import time as _t
    while True:
        try:
            n = _tick()
            if n:
                print(f"[act-sentry-poll] scanned {n} verifying task(s)", flush=True)
        except Exception as e:
            print("[act-sentry-poll] loop error:", e, flush=True)
        _t.sleep(max(30, POLL_SEC))


def start():
    """Spawn the soak loop once (idempotent). Called from the server startup hook."""
    global _started
    if not ENABLED:
        print("[act-sentry-poll] disabled (ACT_SENTRY_POLL_ENABLED=0)")
        return
    with _start_lock:
        if _started:
            return
        _started = True
        threading.Thread(target=soak_loop, name="act-sentry-poll", daemon=True).start()
        print(f"[act-sentry-poll] started (every {POLL_SEC}s, min-rescan {MIN_RESCAN_SEC}s)")
