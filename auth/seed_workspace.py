"""auth/seed_workspace.py — give a brand-new workspace its starter dataset.

WHY
---
A workspace created today is genuinely empty: no signals, no graph, so Data, the Graph explorer,
Investigations and every initiative surface have nothing to show. Loading a template dataset by
hand (`simulate.deploy_prod`) is a one-off an operator has to remember, per workspace, forever.
This makes it part of provisioning.

WHAT IT DOES AND DOES NOT DO
----------------------------
* Loads a portable `integration_raw` JSONL into the NEW workspace's own KG database. Raw rows only:
  the brain builds `signal_clean` / `kg_nodes` / topics from them, and pre-loading derived tables
  would bake in a graph the workspace never actually computed.
* It does NOT run the brain. Building the KG takes minutes and must not sit inside a signup
  request; the workspace is created and usable immediately, and the build is triggered separately
  (the auto-pipeline daemon will pick the rows up, or an operator runs `brain.run_all`).
* It never fails workspace creation. A workspace with no starter data is a mildly empty workspace;
  a workspace that failed to be created is a broken signup. Seeding is strictly best-effort.

WHY THE SAME raw_ids ARE SAFE IN EVERY WORKSPACE
-----------------------------------------------
`integration_raw.raw_id` is uniquely indexed PER DATABASE, and every workspace has its own. Two
workspaces holding the same raw_id are two rows in two databases, which is exactly the isolation
model the rest of the platform relies on. The derived `signal_id` is `uuid5(raw_id)` and therefore
also identical across workspaces — again fine, and deliberately so: it makes a workspace's graph
reproducible from its raw rows.

OFF BY DEFAULT. Set `WORKSPACE_SEED_FILE` to a readable JSONL to turn it on.
"""
from __future__ import annotations

import json
import os
import threading

SEED_FILE = os.environ.get("WORKSPACE_SEED_FILE", "").strip()
SEED_ENABLED = os.environ.get("WORKSPACE_SEED", "1") not in ("0", "false", "False", "")
SEED_BATCH = max(20, int(os.environ.get("WORKSPACE_SEED_BATCH", "150")))
# A seed file is operator-supplied; this is the guard against pointing it at something enormous.
SEED_MAX_ROWS = int(os.environ.get("WORKSPACE_SEED_MAX_ROWS", "50000"))


def available():
    """Is seeding configured and the file actually readable? Cheap enough to call per signup."""
    return bool(SEED_ENABLED and SEED_FILE and os.path.isfile(SEED_FILE))


def _rows():
    out = []
    with open(SEED_FILE, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                out.append(json.loads(line))
            except Exception:                                         # noqa: BLE001
                continue                    # a malformed line is skipped, never fatal
            if len(out) >= SEED_MAX_ROWS:
                break
    return out


def seed(kg_db_name, *, blocking=False):
    """Load the seed file into `kg_db_name`.integration_raw. Returns {loaded, skipped} or {}.

    Idempotent: rows whose raw_id is already present are skipped, so a re-run (or a retry after a
    partial failure) tops the workspace up instead of colliding with the unique index — the exact
    failure mode that made the manual import fall over.
    """
    if not available() or not kg_db_name:
        return {}

    def _run():
        from brain import arcade
        try:
            rows = _rows()
            if not rows:
                return {}
            have = set()
            skip = 0
            while True:
                got = arcade.query_on(kg_db_name,
                                      f"SELECT raw_id FROM integration_raw SKIP {skip} LIMIT 5000") or []
                if not got:
                    break
                have |= {str(x.get("raw_id")) for x in got}
                skip += 5000
            todo = [r for r in rows if str(r.get("raw_id") or "") and str(r["raw_id"]) not in have]
            loaded, buf = 0, []

            def _flush(chunk):
                nonlocal loaded
                if not chunk:
                    return
                try:
                    arcade.script_on(kg_db_name, ";\n".join(chunk))
                    loaded += len(chunk)
                except Exception:                                     # noqa: BLE001
                    # One bad row must not cost the batch — same reasoning as the manual loader.
                    for stmt in chunk:
                        try:
                            arcade.script_on(kg_db_name, stmt)
                            loaded += 1
                        except Exception:                             # noqa: BLE001
                            pass

            for r in todo:
                buf.append(arcade.content_insert_sql("integration_raw", r))
                if len(buf) >= SEED_BATCH:
                    _flush(buf); buf = []
            _flush(buf)
            print(f"[seed] {kg_db_name}: loaded {loaded} row(s), "
                  f"skipped {len(rows) - len(todo)} already present", flush=True)
            return {"loaded": loaded, "skipped": len(rows) - len(todo)}
        except Exception as e:                                        # noqa: BLE001
            # A failed seed must never fail the signup that triggered it.
            print(f"[seed] {kg_db_name} failed (non-fatal): {type(e).__name__}: {e}", flush=True)
            return {}

    if blocking:
        return _run() or {}
    threading.Thread(target=_run, name=f"seed-{kg_db_name}", daemon=True).start()
    return {"started": True}
