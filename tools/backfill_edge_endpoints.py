"""One-time migration: materialize kg_edges.from_node_id / to_node_id on EXISTING edges.

New edges get these columns at CREATE time (brain/stage3_kg.py::_edge_stmt and the two other
CREATE EDGE sites). Edges written before that change have only the internal @out/@in RIDs, so
any query using the new indexed columns would miss them. This backfills them.

It reads the endpoints ONCE via the traversal functions (the slow path, unavoidable here — it is
the only way to recover them) and writes the scalars back in batches keyed on the indexed
`edge_id`. Idempotent: only edges WHERE from_node_id IS NULL are touched, so re-running is a
no-op and an interrupted run simply resumes.

    python3 -m tools.backfill_edge_endpoints                 # current BRAIN_DB
    python3 -m tools.backfill_edge_endpoints --db atmos_kg
    python3 -m tools.backfill_edge_endpoints --all-workspaces
    python3 -m tools.backfill_edge_endpoints --db atmos_kg --verify-only
"""
import argparse
import sys
import time

from brain import arcade, config


def _workspace_dbs():
    """Every per-workspace KG database, from the global auth DB."""
    out = []
    try:
        for r in arcade.query_on("atmos_auth", "SELECT kg_db_name FROM workspaces"):
            if r.get("kg_db_name"):
                out.append(r["kg_db_name"])
    except Exception as e:
        print(f"  (could not enumerate workspaces: {e})")
    return out


def backfill(db, batch=500, verify_only=False):
    total = arcade.count_on(db, "SELECT count(*) as c FROM kg_edges") \
        if hasattr(arcade, "count_on") else \
        int((arcade.query_on(db, "SELECT count(*) as c FROM kg_edges") or [{}])[0].get("c") or 0)
    if not total:
        print(f"  {db:<24} no kg_edges — skipped")
        return 0, 0

    missing = int((arcade.query_on(
        db, "SELECT count(*) as c FROM kg_edges WHERE from_node_id IS NULL") or [{}])[0].get("c") or 0)
    print(f"  {db:<24} {total:>7} edges · {missing:>7} missing endpoints")
    if verify_only or not missing:
        return total, missing

    # Ensure the columns + indexes exist before writing.
    for ddl in ("CREATE PROPERTY kg_edges.from_node_id IF NOT EXISTS STRING",
                "CREATE PROPERTY kg_edges.to_node_id IF NOT EXISTS STRING",
                "CREATE INDEX IF NOT EXISTS ON kg_edges (from_node_id) NOTUNIQUE",
                "CREATE INDEX IF NOT EXISTS ON kg_edges (to_node_id) NOTUNIQUE",
                "CREATE INDEX IF NOT EXISTS ON kg_edges (edge_type) NOTUNIQUE"):
        try:
            arcade.command_on(db, ddl)
        except Exception:
            pass

    t0 = time.perf_counter()
    # ONE traversal read of everything still missing. This is the slow query shape we are
    # eliminating — we pay it exactly once, here.
    rows = arcade.query_on(
        db, "SELECT edge_id, outV().node_id as f, inV().node_id as t FROM kg_edges "
            "WHERE from_node_id IS NULL")
    print(f"    read {len(rows)} endpoint pairs in {time.perf_counter() - t0:.1f}s")

    written = skipped = 0
    bw = arcade.BatchWriter(batch_size=batch, tolerant=True)
    # BatchWriter targets config.ARCADE_DB; when backfilling another DB use direct commands.
    direct = (db != config.ARCADE_DB)
    for r in rows:
        eid, f, t = r.get("edge_id"), r.get("f"), r.get("t")
        if not eid or not f or not t:
            skipped += 1
            continue
        sql = "UPDATE kg_edges SET from_node_id=:f, to_node_id=:t WHERE edge_id=:e"
        p = {"f": f, "t": t, "e": eid}
        if direct:
            arcade.command_on(db, sql, p)
        else:
            bw.add(sql, p)
        written += 1
    if not direct:
        bw.flush()
    print(f"    backfilled {written} edges ({skipped} skipped: dangling endpoint) "
          f"in {time.perf_counter() - t0:.1f}s")

    left = int((arcade.query_on(
        db, "SELECT count(*) as c FROM kg_edges WHERE from_node_id IS NULL") or [{}])[0].get("c") or 0)
    print(f"    remaining without endpoints: {left}"
          + ("  (dangling edges — endpoint node deleted)" if left else "  OK"))
    return total, left


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=None)
    ap.add_argument("--all-workspaces", action="store_true")
    ap.add_argument("--verify-only", action="store_true")
    ap.add_argument("--batch", type=int, default=500)
    args = ap.parse_args()

    dbs = []
    if args.all_workspaces:
        dbs = sorted(set(_workspace_dbs() + ["atmos_kg"]))
    else:
        dbs = [args.db or config.ARCADE_DB]

    print("backfill kg_edges endpoint columns")
    print("=" * 66)
    for db in dbs:
        try:
            backfill(db, args.batch, args.verify_only)
        except Exception as e:
            print(f"  {db:<24} ERROR {type(e).__name__}: {str(e)[:120]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
