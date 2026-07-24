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
    for t in WIPE_DOCS + WIPE_VERTICES:
        before = _count(db, t)
        if before == 0:
            continue
        verb = "DELETE VERTEX FROM" if t in WIPE_VERTICES else "DELETE FROM"
        for _ in range(2000):
            if _count(db, t) == 0:
                break
            try:
                arcade.command_on(db, f"{verb} `{t}` LIMIT 5000")
            except Exception:
                try:
                    arcade.command_on(db, f"{verb} `{t}`")
                except Exception:
                    break
        print(f"[wipe] {t:24} {before:>7} → {_count(db, t)}")
    for t in RESET_STATUS:
        try:
            arcade.command_on(db, f"DELETE FROM `{t}`")
        except Exception:
            pass


def load(db: str, path: str, batch: int = 150):
    rows = [json.loads(line) for line in open(path) if line.strip()]
    if not rows:
        raise SystemExit(f"{path} has no rows.")
    print(f"[load] inserting {len(rows)} rows into {db}.integration_raw …")
    buf, done, t0 = [], 0, time.time()
    for r in rows:
        buf.append(arcade.content_insert_sql("integration_raw", r))
        if len(buf) >= batch:
            arcade.script_on(db, ";\n".join(buf)); done += len(buf); buf = []
            if done % 3000 == 0:
                print(f"   … {done}/{len(rows)}")
    if buf:
        arcade.script_on(db, ";\n".join(buf)); done += len(buf)
    print(f"[load] inserted {done} rows in {time.time()-t0:.1f}s")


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
    print("\n=== 2/4 wipe ===");    wipe(kg)
    print("\n=== 3/4 load ===");    load(kg, args.file)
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
