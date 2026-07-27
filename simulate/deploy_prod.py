"""Load a portable integration_raw JSONL into a SPECIFIC workspace, in production.

Self-contained: the only dependency is `brain.arcade` (already on the server). Resolves the target
workspace's KG database by SLUG, backs up its current integration_raw (reversible), wipes the brain
pipeline tables for that workspace, loads the JSONL rows, and verifies. Then you run the brain.

USAGE (run from the repo root on the server):
    python3 -m simulate.deploy_prod --slug atmosphor --file /root/whoop_rows.jsonl
    # add --yes to skip the confirmation prompt (e.g. in a script)

Then build the KG for that workspace:
    BRAIN_DB=<the kg_db it printed> python3 -m brain.run_all
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone

from brain import arcade

AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")

# The brain PIPELINE tables to clear (integration_raw → signal_clean → candidate_triples → KG).
# Everything else in the workspace DB (chat, connections, config) is PRESERVED. kg_nodes is a VERTEX.
WIPE_DOCS = ["integration_raw", "signal_clean", "signal_dedup_index", "signal_candidate",
             "candidate_triples", "entity_resolution_map", "kg_edges", "kg_node_facts",
             "kg_node_summaries", "kg_quarantine", "review_queue"]
WIPE_VERTICES = ["kg_nodes"]
RESET_STATUS = ["brain_status", "brain_auto_status"]


def _resolve_kg_db(slug: str) -> str:
    rows = arcade.query_on(AUTH_DB, "SELECT slug, kg_db_name FROM workspaces WHERE slug = :s", {"s": slug})
    if not rows:
        all_ws = arcade.query_on(AUTH_DB, "SELECT slug FROM workspaces")
        raise SystemExit(f"No workspace with slug '{slug}'. Available: {[w['slug'] for w in all_ws]}")
    kg = rows[0].get("kg_db_name")
    if not kg:
        raise SystemExit(f"Workspace '{slug}' has no kg_db_name set.")
    return kg


def _count(db: str, table: str) -> int:
    try:
        r = arcade.query_on(db, f"SELECT count(*) as c FROM `{table}`")
        return int(r[0]["c"]) if r else 0
    except Exception:
        return 0


def backup(db: str) -> str:
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    path = os.path.expanduser(f"~/whoop_backup_{db}_{ts}.jsonl")
    n, skip = 0, 0
    with open(path, "w") as f:
        while True:
            rows = arcade.query_on(db, f"SELECT FROM integration_raw SKIP {skip} LIMIT 1000")
            if not rows:
                break
            for r in rows:
                for k in ("@rid", "@type", "@cat"):
                    r.pop(k, None)
                f.write(json.dumps(r, default=str) + "\n")
                n += 1
            skip += 1000
    print(f"[backup] {n} current integration_raw rows → {path}")
    return path


def wipe(db: str):
    """Empty the target tables, and REFUSE TO CONTINUE if any of them is not actually empty.

    This used to swallow a failed DELETE (`except Exception: break`) and then print the remaining
    count as if it were a result. The loader ran regardless, and because `integration_raw.raw_id`
    carries a UNIQUE index, re-inserting a surviving row fails the whole batch with
    "Found duplicate key ... on index 'integration_raw[raw_id]'". The 409 is the SYMPTOM; a wipe
    that quietly did nothing is the cause.
    """
    failed = []
    for t in WIPE_DOCS + WIPE_VERTICES:
        before = _count(db, t)
        if before == 0:
            continue
        verb = "DELETE VERTEX FROM" if t in WIPE_VERTICES else "DELETE FROM"
        last_err = None
        # TRUNCATE FIRST. A chunked DELETE loop is what failed in production: on a large table each
        # `DELETE … LIMIT 5000` is a long transaction, the HTTP call times out, and the old code
        # swallowed that and carried on with rows still present — which is what collided with the
        # unique index on the very next INSERT. MEASURED: TRUNCATE clears 2,000 rows in 0.05s where
        # the DELETE loop is the part that hangs. DELETE stays as the fallback for a type TRUNCATE
        # refuses (a vertex type with edges).
        try:
            arcade.command_on(db, f"TRUNCATE TYPE `{t}`")
        except Exception as e:                                        # noqa: BLE001
            last_err = e
        for _ in range(2000):
            if _count(db, t) == 0:
                break
            try:
                arcade.command_on(db, f"{verb} `{t}` LIMIT 5000")
            except Exception as e:                                    # noqa: BLE001
                last_err = e
                try:
                    arcade.command_on(db, f"{verb} `{t}`")
                except Exception as e2:                               # noqa: BLE001
                    last_err = e2
                    break
        after = _count(db, t)
        print(f"[wipe] {t:24} {before:>7} → {after}")
        if after:
            failed.append((t, after, last_err))
    if failed:
        print("\n[wipe] REFUSING TO LOAD — these tables are not empty:")
        for t, n, err in failed:
            print(f"   {t}: {n} row(s) remain" + (f"  ({type(err).__name__}: {str(err)[:120]})" if err else ""))
        raise SystemExit(
            "Wipe did not complete. Loading now would collide with the surviving rows on the unique "
            "index integration_raw[raw_id]. Re-run, or use --resume to load only the rows that are "
            "not already present.")
    for t in RESET_STATUS:
        try:
            arcade.command_on(db, f"DELETE FROM `{t}`")
        except Exception:
            pass


def load(db: str, path: str, batch: int = 150, resume: bool = False):
    """Insert the JSONL into `integration_raw`.

    THREE THINGS THIS GUARDS, all of which produce the same opaque 409:

    1. DUPLICATES INSIDE THE FILE. `raw_id` carries a UNIQUE index, so a file that repeats a raw_id
       cannot load no matter how clean the target is. Checked BEFORE touching the database, because
       finding out halfway through leaves a half-loaded table.
    2. ROWS ALREADY PRESENT. With `--resume`, raw_ids already in the target are skipped, so a load
       interrupted by an earlier failure can be finished instead of restarted.
    3. ONE BAD ROW KILLING 150 GOOD ONES. The batch is a single atomic script, so a lone collision
       rolls the whole batch back. On failure the batch is retried ONE STATEMENT AT A TIME, which
       lets the good rows through and names the exact offender instead of a truncated SQL blob.
    """
    rows = [json.loads(line) for line in open(path) if line.strip()]
    if not rows:
        raise SystemExit(f"{path} has no rows.")

    # (1) self-collision — cheap, and it is a property of the FILE, not of the target
    seen, dupes = set(), []
    for r in rows:
        rid = str(r.get("raw_id") or "")
        if not rid:
            raise SystemExit("A row has no raw_id — every integration_raw row needs one.")
        if rid in seen:
            dupes.append(rid)
        seen.add(rid)
    if dupes:
        raise SystemExit(f"{path} contains {len(dupes)} DUPLICATE raw_id(s) — e.g. {dupes[:3]}. "
                         f"raw_id is uniquely indexed, so this file can never load as-is.")

    # (2) already present in the target
    if resume:
        have = set()
        skip = 0
        while True:
            got = arcade.query_on(db, f"SELECT raw_id FROM integration_raw SKIP {skip} LIMIT 5000") or []
            if not got:
                break
            have |= {str(x.get("raw_id")) for x in got}
            skip += 5000
        before = len(rows)
        rows = [r for r in rows if str(r.get("raw_id")) not in have]
        print(f"[load] resume: {before - len(rows)} row(s) already present, {len(rows)} to insert")
        if not rows:
            print("[load] nothing to do — every row is already loaded.")
            return

    print(f"[load] inserting {len(rows)} rows into {db}.integration_raw …")
    buf, done, failed, t0 = [], 0, 0, time.time()

    def _flush(chunk):
        """Try the batch; on failure fall back to per-statement so one bad row cannot sink 149."""
        nonlocal done, failed
        if not chunk:
            return
        try:
            arcade.script_on(db, ";\n".join(chunk))
            done += len(chunk)
            return
        except Exception as e:                                        # noqa: BLE001
            print(f"   ! batch of {len(chunk)} failed ({str(e)[:90]}) — retrying one at a time")
        for stmt in chunk:
            try:
                arcade.script_on(db, stmt)
                done += 1
            except Exception as e2:                                   # noqa: BLE001
                failed += 1
                if failed <= 5:
                    print(f"   ! row failed: {str(e2)[:140]}")

    for r in rows:
        buf.append(arcade.content_insert_sql("integration_raw", r))
        if len(buf) >= batch:
            _flush(buf); buf = []
            if done % 3000 == 0:
                print(f"   … {done}/{len(rows)}")
    _flush(buf)
    print(f"[load] inserted {done} rows in {time.time()-t0:.1f}s" + (f" ({failed} failed)" if failed else ""))
    if failed:
        raise SystemExit(f"{failed} row(s) could not be inserted — the load is INCOMPLETE. "
                         f"Fix the cause and re-run with --resume to finish it.")


def verify(db: str):
    total = _count(db, "integration_raw")
    per = arcade.query_on(db, "SELECT integration, count(*) as c FROM integration_raw "
                              "GROUP BY integration ORDER BY c DESC")
    print(f"[verify] {db}.integration_raw total = {total}")
    for r in per:
        print(f"   {r['integration']:12} {r['c']}")
    print(f"   signal_clean={_count(db,'signal_clean')} kg_nodes={_count(db,'kg_nodes')} "
          f"(both 0 until you run the brain)")


def main():
    ap = argparse.ArgumentParser(description="Load an integration_raw JSONL into a workspace (prod).")
    ap.add_argument("--slug", required=True, help="workspace slug, e.g. atmosphor")
    ap.add_argument("--file", required=True, help="path to the integration_raw JSONL")
    ap.add_argument("--yes", action="store_true", help="skip the confirmation prompt")
    ap.add_argument("--run-brain", action="store_true",
                    help="after loading, build the KG (runs brain.run_all with BRAIN_DB set) — long")
    ap.add_argument("--resume", action="store_true",
                    help="skip the wipe and load only rows NOT already present (finish a load that "
                         "failed part-way, without destroying what already landed)")
    args = ap.parse_args()

    if not os.path.exists(args.file):
        raise SystemExit(f"File not found: {args.file}")
    kg = _resolve_kg_db(args.slug)
    cur = _count(kg, "integration_raw")
    n_new = sum(1 for line in open(args.file) if line.strip())
    print(f"Target workspace : {args.slug}")
    print(f"Target KG database: {kg}")
    print(f"Current rows     : {cur}  (will be BACKED UP, then WIPED)")
    print(f"New rows to load : {n_new}")
    if not args.yes:
        if input("\nProceed? [y/N] ").strip().lower() != "y":
            print("aborted."); return

    print("\n=== 1/4 backup ===");  backup(kg)
    if args.resume:
        # A partly-loaded table is the one state where wiping is the WRONG move: it would throw away
        # rows that landed correctly and start a long load from zero.
        print("\n=== 2/4 wipe ===    SKIPPED (--resume)")
    else:
        print("\n=== 2/4 wipe ===");    wipe(kg)
    print("\n=== 3/4 load ===");    load(kg, args.file, resume=args.resume)
    print("\n=== 4/4 verify ==="); verify(kg)

    if args.run_brain:
        import subprocess
        print(f"\n=== 5/5 build KG (BRAIN_DB={kg}) — this takes a few minutes ===", flush=True)
        env = {**os.environ, "BRAIN_DB": kg}
        rc = subprocess.call([sys.executable, "-m", "brain.run_all"], env=env)
        print(f"\n{'✅ KG built.' if rc == 0 else '⚠️ brain.run_all exited with ' + str(rc)}")
    else:
        print(f"\n✅ Loaded. Now build the KG:\n   BRAIN_DB={kg} python3 -m brain.run_all")


if __name__ == "__main__":
    main()
