"""Auto-sync scheduler — honors `connections.schedule`; powers the UI's auto-sync dropdown.

`schedule` grammar (stored on the connections row):
  'manual' | 'off' | None        → never auto-synced
  'every:<n><unit>'              → unit ∈ m|h|d  (e.g. 'every:30m', 'every:6h', 'every:1d')
  'hourly' | 'daily' | 'weekly'  → convenience aliases

A connection is DUE when now - last_sync_at >= the interval. `tick()` finds due connections and
(optionally) spawns the same detached `ingest.run_sync` the manual button uses, so a server-side
background task can drive periodic syncs. Spawning is opt-in so it stays inert under dry-run.
"""
import datetime
import os
import subprocess
import sys

from . import arcade_io

_UNIT_SECONDS = {"m": 60, "h": 3600, "d": 86400, "w": 604800}
_ALIAS = {"hourly": ("h", 1), "daily": ("d", 1), "weekly": ("w", 1)}


def parse_schedule(schedule):
    """Return interval in seconds, or None if not auto-scheduled."""
    if not schedule:
        return None
    s = str(schedule).strip().lower()
    if s in ("manual", "off", "none", ""):
        return None
    if s in _ALIAS:
        unit, n = _ALIAS[s]
        return n * _UNIT_SECONDS[unit]
    if s.startswith("every:"):
        body = s[len("every:"):]
        unit = body[-1]
        if unit in _UNIT_SECONDS and body[:-1].isdigit():
            return int(body[:-1]) * _UNIT_SECONDS[unit]
    return None


def _parse_iso(ts):
    if not ts or ts in ("None",):
        return None
    try:
        return datetime.datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except Exception:
        return None


def is_due(connection, now=None):
    interval = parse_schedule(connection.get("schedule"))
    if interval is None:
        return False
    now = now or datetime.datetime.now(datetime.timezone.utc)
    last = _parse_iso(connection.get("last_sync_at"))
    if last is None:
        return True  # scheduled but never synced
    if last.tzinfo is None:
        last = last.replace(tzinfo=datetime.timezone.utc)
    return (now - last).total_seconds() >= interval


def due_connections(now=None):
    rows = arcade_io.query(
        "SELECT id, integration_slug, schedule, last_sync_at, status FROM connections WHERE status = 'active'")
    return [r for r in rows if r.get("schedule") and is_due(r, now)]


def spawn_sync(connection_id, trigger="schedule"):
    """Spawn the detached run_sync CLI (same as the manual sync path)."""
    return subprocess.Popen(
        [sys.executable, "-u", "-m", "ingest.run_sync", connection_id, "--trigger", trigger],
        cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        env={**os.environ, "BRAIN_DB": os.environ.get("BRAIN_DB", "atmos_kg")},
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


def tick(spawn=False, now=None):
    """Find due connections; if spawn=True, kick a detached sync for each. Returns the due ids."""
    due = due_connections(now)
    ids = [d.get("id") for d in due]
    if spawn:
        for cid in ids:
            try:
                spawn_sync(cid)
            except Exception:
                pass
    return {"due": ids, "count": len(ids), "spawned": bool(spawn)}


if __name__ == "__main__":
    import json
    print(json.dumps(tick(spawn="--spawn" in sys.argv), indent=2))
