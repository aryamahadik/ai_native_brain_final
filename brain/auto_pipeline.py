"""brain.auto_pipeline — the auto-trigger for the incremental write path.

Makes the KG build AUTOMATIC after the workspace has completed its first deliberate full Brain
run. Two mechanisms are available (BRAIN_AUTO_ENABLED, default ON; set it to 0 for maintenance):

  • DAEMON (safety net): every BRAIN_AUTO_POLL_SEC, sweep every workspace's KG DB; for any workspace
    with NEW un-drained signals and no run in flight, spawn `brain.run_incremental` (BRAIN_DB=ws.kg_db)
    so the new data joins the graph on its own — no "Run AI Brain" click.
  • trigger(kg_db) (fast path): call it right after a sync writes new integration_raw rows to fire the
    incremental run immediately for that one workspace (the server's end-of-sync hook uses this).

The manual full-rebuild button (brain.run_all / brain_status) is UNTOUCHED. This never runs the full
rebuild — only the append-only incremental chain. Mirrors act/poller.py: ONE daemon thread from the
server startup hook, enumerates atmos_auth.workspaces, targets each workspace's KG by EXPLICIT db name
(brain.arcade.query_on for the pending check; a BRAIN_DB-env subprocess for the run) — no request
contextvar needed. Guards double-spawn via a per-kg_db throttle + the brain_auto_status/brain_status
running markers. Best-effort: NEVER raises out of the loop.

Runs in the server process (.venv) — brain.arcade is httpx-only (no torch); the spawned run_incremental
uses BRAIN_PYTHON (system python3, has the models).
"""
import json
import os
import subprocess
import sys
import threading
from security.subproc_env import brain_env
from datetime import datetime, timezone
from pathlib import Path

try:
    from . import arcade as _arcade
except Exception:  # pragma: no cover
    _arcade = None

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BRAIN_PYTHON = os.environ.get("BRAIN_PYTHON", "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3")
# Per-user, non-world-writable log (NOT the shared /tmp): the fixed /tmp path let another local user
# harvest pipeline logs/stack traces or pre-plant a symlink to redirect our appended writes. Opened
# 0600 + O_NOFOLLOW in _open_log so we never follow a symlink and never widen perms.
BRAIN_LOG = os.environ.get("BRAIN_LOG",
                           os.path.join(os.path.expanduser("~"), ".cache", "atmos_kg", "brain_run.log"))
_AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")
_KG_DEFAULT = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")

ENABLED = os.environ.get("BRAIN_AUTO_ENABLED", "1") not in ("0", "false", "False", "")
POLL_SEC = int(os.environ.get("BRAIN_AUTO_POLL_SEC", "120"))
MIN_RESCAN_SEC = int(os.environ.get("BRAIN_AUTO_MIN_RESCAN_SEC", "90"))
MAX_WORKSPACES = int(os.environ.get("BRAIN_AUTO_MAX_WORKSPACES", "500"))
# How many workspace incremental runs may be in flight AT ONCE (the cross-workspace parallel worker
# pool). Each run is a subprocess that loads the models (~1GB), so keep it modest; raise on a bigger box.
MAX_CONCURRENT = int(os.environ.get("BRAIN_AUTO_MAX_CONCURRENT", "1"))

_started = False
_start_lock = threading.Lock()
_spawn_lock = threading.Lock()
_last_spawn = {}   # kg_db -> epoch (in-process double-spawn throttle)


def _now_epoch():
    return datetime.now(timezone.utc).timestamp()


def _pid_alive(pid):
    try:
        os.kill(int(pid), 0)
        return True
    except (ProcessLookupError, ValueError, TypeError):
        return False
    except PermissionError:
        return True


def _q(kg_db, sql):
    if not _arcade:
        return []
    try:
        return _arcade.query_on(kg_db, sql) or []
    except Exception:
        return []


def _count(kg_db, sql):
    r = _q(kg_db, sql)
    try:
        return (r[0].get("c") if r else 0) or 0
    except Exception:
        return 0


def pending_count(kg_db):
    """New/un-drained work in a workspace KG (over-count is fine → a harmless no-op subprocess;
    never under-count). Covers dedup entry, direct signal_clean inserts (scrape), mid-cascade triples."""
    raw = _count(kg_db, "SELECT count(*) as c FROM integration_raw WHERE pipeline_status='raw' "
                        "OR pipeline_status='b1_done' OR pipeline_status='b2_done' OR pipeline_status='b3_done'")
    sc = _count(kg_db, "SELECT count(*) as c FROM signal_clean WHERE embedding IS NULL OR route IS NULL "
                       "OR (t_entities_extracted IS NULL AND s_fields_extracted IS NULL)")
    tr = _count(kg_db, "SELECT count(*) as c FROM candidate_triples WHERE status='entities_extracted' "
                       "OR status='relation_extracted' OR status='verified' OR status='resolved'")
    return raw + sc + tr


def _marker_running(kg_db, doc):
    r = _q(kg_db, f"SELECT state FROM {doc} WHERE id='current'")
    if not r:
        return False
    try:
        st = json.loads(r[0].get("state") or "{}")
    except Exception:
        return False
    if not st.get("running"):
        return False
    pid = st.get("pid")
    if pid and not _pid_alive(pid):
        return False   # crashed/stale marker doesn't block
    return True


def _run_in_flight(kg_db):
    # an incremental run OR the manual full rebuild currently writing this workspace's derived tables
    return _marker_running(kg_db, "brain_auto_status") or _marker_running(kg_db, "brain_status")


def _bootstrap_complete(kg_db):
    """Whether this workspace has a trustworthy full-graph baseline.

    Initial onboarding intentionally remains: Sync snapshot → user reviews scope →
    Run AI Brain (full build).  Automatically running an append-only worker before
    that would leave the topic hierarchy in its online-only state.  Older completed
    full-run receipts are recognized from their final topic stage, so enabling the
    automation does not require users to rebuild an existing workspace.
    """
    rows = _q(kg_db, "SELECT state FROM brain_status WHERE id='current'")
    if not rows:
        return False
    try:
        state = json.loads(rows[0].get("state") or "{}")
    except Exception:
        return False
    if state.get("running") or state.get("error"):
        return False
    if state.get("mode") == "full" and state.get("initialized") is True:
        return True
    # Backward-compatible completed full-run receipt from before the explicit
    # initialized flag was introduced.
    stages = {s.get("id"): s.get("status") for s in (state.get("stages") or []) if isinstance(s, dict)}
    return stages.get("reset") == "done" and stages.get("4_topics") == "done"


def _open_log():
    """Append-open BRAIN_LOG with restrictive perms (0600) and refusing to follow a symlink
    (O_NOFOLLOW) — defeats the classic shared-/tmp symlink-redirect + log-harvest attack. Ensures
    the parent dir exists (0700). Falls back to os.devnull if the log can't be safely opened."""
    d = os.path.dirname(BRAIN_LOG) or "."
    try:
        os.makedirs(d, mode=0o700, exist_ok=True)
        flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0)
        return os.fdopen(os.open(BRAIN_LOG, flags, 0o600), "ab")
    except Exception:                                                # noqa: BLE001
        return open(os.devnull, "ab")


def _spawn_incremental(kg_db):
    try:
        logf = _open_log()
        subprocess.Popen([BRAIN_PYTHON, "-u", "-m", "brain.run_incremental"],
                         cwd=str(PROJECT_ROOT), stdout=logf, stderr=logf,
                         start_new_session=True, env=brain_env({"BRAIN_DB": kg_db}))
        print(f"[brain-auto] incremental spawned → BRAIN_DB={kg_db}", flush=True)
        return True
    except Exception as e:                                            # noqa: BLE001
        print("[brain-auto] spawn failed:", e, flush=True)
        return False


def trigger(kg_db, force=False):
    """Fire an incremental run for ONE workspace KG if warranted (the end-of-sync fast path AND the
    daemon both call this). Guards: in-process throttle + the running markers + a pending check.
    Returns True if it spawned. Respects ENABLED unless force=True (an explicit manual trigger)."""
    if not (ENABLED or force):
        return False
    if not kg_db:
        kg_db = _KG_DEFAULT
    if not force and not _bootstrap_complete(kg_db):
        return False
    now = _now_epoch()
    with _spawn_lock:
        last = _last_spawn.get(kg_db, 0)
        if not force and (now - last) < MIN_RESCAN_SEC:
            return False
    if _run_in_flight(kg_db):
        return False
    if pending_count(kg_db) <= 0:
        return False
    ok = _spawn_incremental(kg_db)
    if ok:
        with _spawn_lock:
            _last_spawn[kg_db] = now
    return ok


def _enumerate_kg_dbs():
    """Workspace KG db names from the auth DB. [] = single-user/auth-off → the global default pair.
    None = enumeration FAILED → skip the tick (don't mis-target the global DB)."""
    if not _arcade:
        return []
    try:
        rows = _arcade.query_on(_AUTH_DB, f"SELECT kg_db_name FROM workspaces LIMIT {MAX_WORKSPACES}")
    except Exception as e:
        print("[brain-auto] workspace enumeration failed (skipping tick):", e, flush=True)
        return None
    return [r.get("kg_db_name") for r in (rows or []) if r.get("kg_db_name")]


def _tick():
    kgs = _enumerate_kg_dbs()
    if kgs is None:
        return 0
    if not kgs:
        kgs = [_KG_DEFAULT]      # single-user / auth-off
    # bound the cross-workspace parallel worker pool: count what's already running, then spawn only
    # up to MAX_CONCURRENT total (each run loads the models, so this caps RAM/GPU pressure).
    inflight = sum(1 for kg in kgs if _marker_running(kg, "brain_auto_status"))
    n = 0
    for kg_db in kgs:
        if inflight >= MAX_CONCURRENT:
            break
        try:
            if trigger(kg_db):
                n += 1
                inflight += 1
        except Exception as e:
            print("[brain-auto]", kg_db, "failed:", e, flush=True)
    return n


def soak_loop():
    import time as _t
    while True:
        try:
            n = _tick()
            if n:
                print(f"[brain-auto] triggered {n} incremental run(s)", flush=True)
        except Exception as e:
            print("[brain-auto] loop error:", e, flush=True)
        _t.sleep(max(30, POLL_SEC))


def start():
    """Spawn the daemon once (idempotent). Called from the server startup hook."""
    global _started
    if not ENABLED:
        print("[brain-auto] disabled (BRAIN_AUTO_ENABLED=0)")
        return
    with _start_lock:
        if _started:
            return
        _started = True
        threading.Thread(target=soak_loop, name="brain-auto", daemon=True).start()
        print(f"[brain-auto] started (every {POLL_SEC}s, min-rescan {MIN_RESCAN_SEC}s)")
