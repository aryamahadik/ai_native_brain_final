"""Trusted background scheduler for configured integration delta syncs.

The UI already persists ``connections.auto_sync_interval``.  This worker makes
that setting real without borrowing a browser/session context:

* it resolves each connection's workspace and KG database from ``atmos_auth``;
* it passes both identities into :func:`ingest.engine.sync_connection`, which
  verifies the connection/workspace pairing before any source data is written;
* it runs one bounded sync at a time (appropriate for a Mac-sized deployment),
  then asks the incremental Brain worker to drain only actual changes.

No schedule is enabled by default on a connection (``off``), so starting this
daemon never makes surprise external API calls.  Set ``INGEST_AUTO_SYNC_ENABLED=0``
to disable the daemon entirely for maintenance.
"""
import os
import threading
import time
from datetime import datetime, timedelta, timezone

from brain import arcade

from . import db, engine

AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")
ENABLED = os.environ.get("INGEST_AUTO_SYNC_ENABLED", "1") not in ("0", "false", "False", "")
POLL_SEC = max(30, int(os.environ.get("INGEST_AUTO_SYNC_POLL_SEC", "60")))
MAX_PER_TICK = max(1, int(os.environ.get("INGEST_AUTO_SYNC_MAX_PER_TICK", "1")))

_INTERVALS = {
    "15m": timedelta(minutes=15),
    "1h": timedelta(hours=1),
    "6h": timedelta(hours=6),
    "24h": timedelta(hours=24),
}
_started = False
_start_lock = threading.Lock()
_running_ids = set()
_running_lock = threading.Lock()


def _now():
    return datetime.now(timezone.utc)


def _parse_time(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def _truthy(value):
    return value is True or (isinstance(value, str) and value.strip().lower() in {"1", "true", "yes", "on"})


def _due(row, now):
    interval = _INTERVALS.get(str(row.get("auto_sync_interval") or "off"))
    if not interval or _truthy(row.get("paused")):
        return False
    previous = _parse_time(row.get("last_auto_sync_at") or row.get("last_sync_at"))
    return previous is None or now >= previous + interval


def _workspace_targets():
    """Map trusted workspace IDs to their immutable KG DB names and owners.

    Returning ``None`` indicates a registry failure.  The caller then skips the
    tick rather than guessing a global database — a deliberate tenant-isolation
    fail-closed behavior.
    """
    try:
        rows = arcade.query_on(AUTH_DB, "SELECT id, kg_db_name, owner_id FROM workspaces") or []
    except Exception as exc:
        print("[ingest-auto] workspace lookup failed; skipping tick:", exc, flush=True)
        return None
    return {r.get("id"): {"kg_db": r.get("kg_db_name"), "owner_id": r.get("owner_id")}
            for r in rows if r.get("id") and r.get("kg_db_name")}


def _connections():
    try:
        return db.q("SELECT id, integration_slug, workspace_id, auto_sync_interval, paused, "
                    "last_sync_at, last_auto_sync_at FROM connections") or []
    except Exception as exc:
        print("[ingest-auto] connection lookup failed; skipping tick:", exc, flush=True)
        return []


def _mark(connection_id, **fields):
    if not fields:
        return
    params = {"id": connection_id}
    sets = []
    for key, value in fields.items():
        bind = f"v_{key}"
        sets.append(f"{key}=:{bind}")
        params[bind] = value
    try:
        db.cmd(f"UPDATE connections SET {', '.join(sets)} WHERE id=:id", params)
    except Exception as exc:
        print("[ingest-auto] could not update sync receipt:", exc, flush=True)


def _meter_delta(owner_id, workspace_id, count):
    """Scheduled syncs count the same real ingestion units as manual syncs."""
    if not owner_id or not workspace_id or count <= 0:
        return
    try:
        from billing import store as billing_store
        billing_store.record_usage(owner_id, workspace_id, "signals", count)
    except Exception as exc:
        print("[ingest-auto] usage meter skipped:", exc, flush=True)


def _run_one(row, target):
    cid = row.get("id")
    if not cid:
        return False
    with _running_lock:
        if cid in _running_ids:
            return False
        _running_ids.add(cid)
    try:
        _mark(cid, last_auto_sync_attempt_at=_now().isoformat())
        kg_db = target["kg_db"]
        result = engine.sync_connection(
            str(row.get("integration_slug") or ""), dry_run=False, connection_id=cid,
            target_kg_db=kg_db, expected_workspace_id=row.get("workspace_id"),
        )
        changed = int(result.get("records_added") or 0) + int(result.get("records_changed") or 0)
        if result.get("ok") and changed:
            _meter_delta(target.get("owner_id"), row.get("workspace_id"), changed)
            try:
                from brain import auto_pipeline
                queued = bool(auto_pipeline.trigger(kg_db))
            except Exception as exc:  # syncing remains complete; the daemon sweep retries pipeline work
                queued = False
                print("[ingest-auto] incremental trigger failed:", exc, flush=True)
            _mark(cid, last_auto_sync_at=_now().isoformat(), last_auto_sync_status="completed",
                  last_auto_sync_changes=changed, last_auto_pipeline_queued=queued)
        elif result.get("ok"):
            _mark(cid, last_auto_sync_at=_now().isoformat(), last_auto_sync_status="no_change",
                  last_auto_sync_changes=0, last_auto_pipeline_queued=False)
        else:
            _mark(cid, last_auto_sync_at=_now().isoformat(), last_auto_sync_status="failed",
                  last_auto_sync_error=str(result.get("error") or "sync failed")[:300])
        return bool(result.get("ok"))
    except Exception as exc:  # noqa: BLE001 — a future tick must still run
        _mark(cid, last_auto_sync_at=_now().isoformat(), last_auto_sync_status="failed",
              last_auto_sync_error=f"{type(exc).__name__}: {exc}"[:300])
        print("[ingest-auto] sync failed for", cid, ":", exc, flush=True)
        return False
    finally:
        with _running_lock:
            _running_ids.discard(cid)


def tick():
    """Run at most ``MAX_PER_TICK`` due, workspace-verified connection syncs."""
    targets = _workspace_targets()
    if targets is None:
        return 0
    now, started = _now(), 0
    for row in _connections():
        if started >= MAX_PER_TICK or not _due(row, now):
            continue
        workspace_id = row.get("workspace_id")
        target = targets.get(workspace_id)
        if not target:
            # Legacy/global connection rows have no tenant binding.  They are
            # intentionally not auto-synced when auth is enabled; an owner can
            # reconnect them in a workspace, avoiding a silent cross-tenant write.
            continue
        if _run_one(row, target):
            started += 1
    return started


def loop():
    while True:
        try:
            n = tick()
            if n:
                print(f"[ingest-auto] started {n} scheduled delta sync(s)", flush=True)
        except Exception as exc:  # pragma: no cover
            print("[ingest-auto] loop error:", exc, flush=True)
        time.sleep(POLL_SEC)


def start():
    """Start the scheduler once.  Safe to call from FastAPI startup repeatedly."""
    global _started
    if not ENABLED:
        print("[ingest-auto] disabled (INGEST_AUTO_SYNC_ENABLED=0)", flush=True)
        return
    with _start_lock:
        if _started:
            return
        _started = True
        threading.Thread(target=loop, name="ingest-auto-sync", daemon=True).start()
        print(f"[ingest-auto] started (every {POLL_SEC}s; max {MAX_PER_TICK}/tick)", flush=True)
