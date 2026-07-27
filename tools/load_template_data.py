"""Load the shared template dataset into ANY workspace — replace-in-place, safe to re-run.

    python3 -m tools.load_template_data --slug yc_demo
    python3 -m tools.load_template_data --slug yc_demo --build      # …and build the KG after
    python3 -m tools.load_template_data --all                       # every workspace on the platform
    python3 -m tools.load_template_data --slug yc_demo --dry-run

ON THE SERVER USE THE VENV INTERPRETER — bare `python3` has no dependencies installed:
    /root/atmosphor/venv/bin/python -m tools.load_template_data --slug yc_demo --build

WHAT IT DOES
------------
REPLACE, not append. Every run TRUNCATEs the workspace's brain-pipeline tables and loads the
template fresh, so the same command is correct the first time and every time after. That is the
whole point: the duplicate-key failure came from loading on TOP of rows that were still there, and
a replace cannot produce it.

WHY TRUNCATE AND NOT A DELETE LOOP
----------------------------------
On a large table a chunked `DELETE … LIMIT` is a long transaction whose HTTP call times out; the
previous importer swallowed that and loaded anyway, leaving the survivors to collide with the unique
index on `integration_raw.raw_id`. MEASURED: TRUNCATE clears 2,000 rows in 0.05s. DELETE remains the
fallback only for a type TRUNCATE refuses.

WHAT IT DOES NOT TOUCH
----------------------
Only the brain pipeline (raw -> signals -> triples -> graph). Chat, connections, initiatives, pages,
calendar, inbox and workspace settings are left exactly as they are — reloading a demo dataset must
not wipe someone's actual work.

THE SAME TEMPLATE IN EVERY WORKSPACE IS SAFE by construction: `integration_raw.raw_id` is uniquely
indexed PER DATABASE and every workspace has its own, so identical ids across workspaces are
different rows in different databases — the same isolation model the rest of the platform uses.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

os.environ.setdefault("AUTH_REQUIRED", "0")

AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")
DEFAULT_FILE = os.environ.get(
    "WORKSPACE_SEED_FILE", os.path.expanduser("~/.cache/atmos_kg/whoop_sim_rows.jsonl"))

# The brain PIPELINE only. Everything else in the workspace is preserved.
PIPELINE_DOCS = ["integration_raw", "signal_clean", "signal_dedup_index", "signal_candidate",
                 "candidate_triples", "entity_resolution_map", "kg_edges", "kg_node_facts",
                 "kg_node_summaries", "kg_quarantine", "review_queue"]
PIPELINE_VERTICES = ["kg_nodes"]
RESET_STATUS = ["brain_status", "brain_auto_status"]


def _count(db, t):
    from brain import arcade
    try:
        r = arcade.query_on(db, f"SELECT count(*) AS c FROM `{t}`")
        return int((r or [{}])[0].get("c") or 0)
    except Exception:                                                 # noqa: BLE001
        return 0


def _workspaces(slug=None):
    from brain import arcade
    rows = arcade.query_on(AUTH_DB, "SELECT slug, name, kg_db_name FROM workspaces") or []
    out = [(str(r.get("slug")), str(r.get("kg_db_name") or ""), str(r.get("name") or ""))
           for r in rows if r.get("kg_db_name")]
    if slug:
        out = [w for w in out if w[0] == slug]
        if not out:
            have = [str(r.get("slug")) for r in rows]
            raise SystemExit(f"No workspace with slug '{slug}'. Available: {have}")
    return out


def wipe_pipeline(kg_db):
    """TRUNCATE the pipeline tables. Returns [] on success, or the tables that would not clear."""
    from brain import arcade
    stubborn = []
    for t in PIPELINE_DOCS + PIPELINE_VERTICES:
        if _count(kg_db, t) == 0:
            continue
        try:
            arcade.command_on(kg_db, f"TRUNCATE TYPE `{t}`")
        except Exception:                                             # noqa: BLE001
            verb = "DELETE VERTEX FROM" if t in PIPELINE_VERTICES else "DELETE FROM"
            for _ in range(500):
                if _count(kg_db, t) == 0:
                    break
                try:
                    arcade.command_on(kg_db, f"{verb} `{t}` LIMIT 5000")
                except Exception:                                     # noqa: BLE001
                    break
        if _count(kg_db, t):
            stubborn.append((t, _count(kg_db, t)))
    for t in RESET_STATUS:
        try:
            arcade.command_on(kg_db, f"DELETE FROM `{t}`")
        except Exception:                                             # noqa: BLE001
            pass
    return stubborn


def load_rows(kg_db, rows, batch=150):
    from brain import arcade
    buf, done, failed = [], 0, 0

    def _flush(chunk):
        nonlocal done, failed
        if not chunk:
            return
        try:
            arcade.script_on(kg_db, ";\n".join(chunk))
            done += len(chunk)
            return
        except Exception as e:                                        # noqa: BLE001
            print(f"      ! batch of {len(chunk)} failed ({str(e)[:80]}) — retrying singly")
        for stmt in chunk:
            try:
                arcade.script_on(kg_db, stmt)
                done += 1
            except Exception:                                         # noqa: BLE001
                failed += 1

    for r in rows:
        buf.append(arcade.content_insert_sql("integration_raw", r))
        if len(buf) >= batch:
            _flush(buf); buf = []
    _flush(buf)
    return done, failed


def read_template(path):
    if not os.path.isfile(path):
        raise SystemExit(
            f"Template file not found: {path}\n"
            f"It is GENERATED, not committed. Either copy it from a machine that has it:\n"
            f"   scp ~/.cache/atmos_kg/whoop_sim_rows.jsonl <host>:{path}\n"
            f"or regenerate it here:  python3 -m simulate.gen\n"
            f"(prefer copying — regenerating produces different raw_ids)")
    rows, seen, dupes = [], set(), 0
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                r = json.loads(line)
            except Exception:                                         # noqa: BLE001
                continue
            rid = str(r.get("raw_id") or "")
            if not rid:
                raise SystemExit("A template row has no raw_id — every integration_raw row needs one.")
            if rid in seen:
                dupes += 1
                continue                    # a repeat inside the file can never load; drop it
            seen.add(rid)
            rows.append(r)
    if dupes:
        print(f"[template] note: {dupes} duplicate raw_id(s) in the file were dropped")
    return rows


def main():
    ap = argparse.ArgumentParser(description="Load the shared template dataset into a workspace.")
    ap.add_argument("--slug", help="workspace slug, e.g. yc_demo")
    ap.add_argument("--all", action="store_true", help="every workspace on the platform")
    ap.add_argument("--file", default=DEFAULT_FILE)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--build", action="store_true",
                    help="after loading, build the KG for that workspace (minutes)")
    args = ap.parse_args()
    if not args.slug and not args.all:
        raise SystemExit("Pass --slug <workspace> or --all")

    rows = read_template(args.file)
    targets = _workspaces(None if args.all else args.slug)
    print("=" * 68)
    print(f"template: {args.file}  ({len(rows)} rows)")
    print(f"targets : {', '.join(s for s, _k, _n in targets)}")
    print("=" * 68)
    if args.dry_run:
        for slug, kg, _n in targets:
            print(f"  {slug:16s} kg={kg:22s} currently {_count(kg,'integration_raw')} raw rows "
                  f"→ would REPLACE with {len(rows)}")
        return 0

    rc = 0
    for slug, kg, _name in targets:
        t0 = time.time()
        before = _count(kg, "integration_raw")
        print(f"\n  {slug} ({kg}) — {before} raw rows before")
        stubborn = wipe_pipeline(kg)
        if stubborn:
            print(f"    ! could not clear: {stubborn} — SKIPPING this workspace rather than "
                  f"loading on top of it")
            rc = 1
            continue
        done, failed = load_rows(kg, rows)
        print(f"    loaded {done}/{len(rows)} rows in {time.time()-t0:.1f}s"
              + (f"  ({failed} FAILED)" if failed else ""))
        if failed:
            rc = 1
        if args.build:
            import subprocess
            py = os.environ.get("BRAIN_PYTHON") or sys.executable
            print(f"    building the KG (BRAIN_DB={kg}) — this takes minutes …", flush=True)
            env = {**os.environ, "BRAIN_DB": kg}
            p = subprocess.run([py, "-m", "brain.run_all"], env=env,
                               cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
            if p.returncode:
                print(f"    ! brain build exited {p.returncode}")
                rc = 1
    print("\nDone." + ("" if rc == 0 else "  (with errors — see above)"))
    return rc


if __name__ == "__main__":
    sys.exit(main())
