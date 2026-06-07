"""Detached CLI entry for a connection sync — the ingestion analogue of `brain/run_all.py`.

    python3 -m ingest.run_sync <connection_id> [--mode incremental|backfill] [--dry-run] [--streams a,b]

server.py spawns this detached (like /api/brain/run spawns brain.run_all). It targets the same
ArcadeDB the brain reads (BRAIN_DB, default atmos_kg). Progress is in sync_runs/sync_run_streams,
which the server polls.
"""
import argparse
import json
import sys

from . import engine


def main(argv=None):
    ap = argparse.ArgumentParser(prog="ingest.run_sync")
    ap.add_argument("connection_id")
    ap.add_argument("--mode", default="incremental", choices=["incremental", "backfill"])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--trigger", default="cli")
    ap.add_argument("--streams", default="", help="comma-separated stream names; default = all enabled")
    a = ap.parse_args(argv)
    only = [s.strip() for s in a.streams.split(",") if s.strip()] or None
    try:
        res = engine.sync_connection(a.connection_id, trigger=a.trigger, mode=a.mode,
                                     dry_run=a.dry_run, only_streams=only)
        print(json.dumps(res, indent=2, default=str))
        return 0 if res.get("status") in ("success", "noop", None) or res.get("dry_run") else 1
    except Exception as e:
        print(json.dumps({"status": "error", "error": f"{type(e).__name__}: {e}"}, default=str))
        return 1


if __name__ == "__main__":
    sys.exit(main())
