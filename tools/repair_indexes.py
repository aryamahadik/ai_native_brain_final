"""Detect and repair STALE ArcadeDB indexes — the failure mode that silently breaks a run.

WHAT A STALE INDEX LOOKS LIKE
-----------------------------
An index stops reflecting the data it covers. Queries that use it return WRONG counts, while a
full scan (GROUP BY) returns the truth. Nothing errors. MEASURED on the live DB, 2026-07-25:

    SELECT lane, count(*) FROM candidate_triples GROUP BY lane   -> S: 7139, H-header: 2786
    SELECT count(*) FROM candidate_triples WHERE lane = 'S'      -> 0        <-- the index

That made `stage2_s.reset()` ("DELETE ... WHERE lane='S' OR lane='H-header'") match nothing and
then time out, failing the whole pipeline at §2.S with a misleading "ArcadeDB unreachable".
It is the SECOND time this project has hit it — CLAUDE.md records the same thing on kg_nodes.
Root cause seen here: TWO indexes on the same column, one an auto-named leftover
(`candidate_triples_0_3973377932608` alongside `candidate_triples[lane]`).

The repair is DROP + CREATE. It is safe: an index is derived data, and rebuilding it cannot
change a single row.

    python3 -m tools.repair_indexes                    # report only (default: safe)
    python3 -m tools.repair_indexes --fix              # repair what is stale
    python3 -m tools.repair_indexes --fix --all-workspaces
"""
import argparse
import sys
import time

from brain import arcade, config

# Tables whose indexed columns the WRITE PATH filters on. A stale index here breaks a run.
_WATCH = {
    "candidate_triples": ("lane", "status", "predicate", "subject_type", "object_type"),
    "signal_clean": ("route", "integration", "stream"),
    "signal_dedup_index": ("integration", "stream", "first_seen_raw_id"),
    "kg_nodes": ("node_type", "entity_type"),
    "kg_edges": ("edge_type", "from_node_id", "to_node_id"),
    "integration_raw": ("pipeline_status", "integration", "stream"),
}


def _indexes(db):
    out = {}
    # NOTE: `SELECT ... unique ...` is a SQL SYNTAX ERROR — `unique` is an ArcadeDB reserved
    # word (same trap as `before`/`after`/`desc`, CLAUDE.md §0z/§0ab). Select the whole row and
    # read the field from the dict instead.
    for r in arcade.query_on(db, "SELECT FROM schema:indexes"):
        tn, nm = r.get("typeName"), r.get("name")
        cols = []
        for p in (r.get("properties") or []):
            cols += [str(x) for x in p] if isinstance(p, list) else [str(p)]
        if tn and nm and len(cols) == 1:
            out.setdefault((tn, cols[0]), []).append({"name": nm, "unique": bool(r.get("unique"))})
    return out


def _check(db, table, col, verbose=True):
    """Compare indexed equality counts against GROUP BY truth. Returns (ok, detail)."""
    try:
        # NO BACKTICKS: ArcadeDB returns a backticked column as the literal escaped string with
        # a None value ({'\\`lane\\`': None}) instead of the column, which silently made every
        # check report "no data". Watched columns are plain identifiers, so bare names are fine.
        truth = {r.get(col): r.get("c") for r in
                 arcade.query_on(db, f"SELECT {col}, count(*) as c FROM {table} GROUP BY {col}")}
    except Exception as e:
        return None, f"scan failed ({type(e).__name__})"
    truth = {k: v for k, v in truth.items() if k is not None}
    if not truth:
        return None, "no data"
    bad = []
    # cap the probe: the biggest few values are enough to expose a stale index
    for val, n in sorted(truth.items(), key=lambda kv: -(kv[1] or 0))[:6]:
        try:
            got = arcade.query_on(db, f"SELECT count(*) as c FROM {table} WHERE {col} = :v",
                                  {"v": val})[0]["c"]
        except Exception:
            continue
        if got != n:
            bad.append(f"{col}={val!r} indexed {got} vs scan {n}")
    return (not bad), ("; ".join(bad) if bad else "consistent")


def repair(db, table, col):
    """DROP + CREATE every single-column index on (table, col). Safe: indexes are derived data."""
    names = [i["name"] for i in _indexes(db).get((table, col), [])]
    uniq = any(i["unique"] for i in _indexes(db).get((table, col), []))
    for n in names:
        try:
            arcade.command_on(db, f"DROP INDEX `{n}`")
        except Exception as e:
            print(f"      drop {n} failed: {str(e)[:90]}")
    kind = "UNIQUE" if uniq else "NOTUNIQUE"
    t = time.perf_counter()
    try:
        arcade.command_on(db, f"CREATE INDEX IF NOT EXISTS ON {table} ({col}) {kind}")
    except Exception as e:
        return False, f"rebuild failed: {str(e)[:120]}"
    return True, f"rebuilt {kind} in {time.perf_counter() - t:.1f}s (dropped {len(names)})"


def scan_db(db, fix=False):
    print(f"\n=== {db}")
    idx = _indexes(db)
    stale, checked = [], 0
    for table, cols in _WATCH.items():
        for col in cols:
            if (table, col) not in idx:
                continue
            checked += 1
            ok, detail = _check(db, table, col)
            if ok is None:
                continue
            dupes = len(idx[(table, col)])
            tag = "OK   " if ok else "STALE"
            extra = f"   [{dupes} indexes on this column]" if dupes > 1 else ""
            print(f"  {tag}  {table}.{col:<20} {detail[:70]}{extra}")
            if not ok:
                stale.append((table, col))
    if not checked:
        print("  (no watched indexes present)")
    if stale and fix:
        print(f"\n  repairing {len(stale)} stale index(es)...")
        for table, col in stale:
            ok, msg = repair(db, table, col)
            after, detail = _check(db, table, col)
            print(f"    {'FIXED' if (ok and after) else 'FAILED'}  {table}.{col:<20} {msg}"
                  f"  -> {detail[:50]}")
    elif stale:
        print(f"\n  {len(stale)} STALE — re-run with --fix to repair "
              f"(drop+create; cannot change any row)")
    return len(stale)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=None)
    ap.add_argument("--all-workspaces", action="store_true")
    ap.add_argument("--fix", action="store_true")
    args = ap.parse_args()

    dbs = [args.db or config.ARCADE_DB]
    if args.all_workspaces:
        # Every database on the server that carries the write-path tables — not just those
        # registered in atmos_auth (a workspace row can be missing while its DB is very much live).
        import httpx
        from security.db_creds import get_arcade_auth
        dbs = ["atmos_kg"]
        try:
            all_dbs = httpx.get(f"{config.ARCADE_URL}/api/v1/databases",
                                auth=get_arcade_auth(), timeout=60).json().get("result", [])
            dbs += [d for d in all_dbs if d.endswith("_kg") or d == "atmos_kg"]
        except Exception as e:
            print(f"(could not list databases: {e})")
        dbs = sorted(set(dbs))

    print("ArcadeDB stale-index check" + ("  [--fix ON]" if args.fix else "  (report only)"))
    print("=" * 78)
    total = 0
    for db in dbs:
        try:
            total += scan_db(db, args.fix)
        except Exception as e:
            print(f"\n=== {db}\n  ERROR {type(e).__name__}: {str(e)[:120]}")
    print("\n" + ("=" * 78))
    print("no stale indexes" if not total else
          (f"{total} repaired" if args.fix else f"{total} STALE — run with --fix"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
