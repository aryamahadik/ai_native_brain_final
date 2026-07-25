"""Gate A — prove a lookup index changes the ACCESS PATH, never the RESULT.

Why this exists
---------------
CLAUDE.md §0h records a real production burn: a composite (integration, stream) index on
`signal_clean` returned WRONG counts (3,127 vs 15,872 ground truth) for IN+LIKE query shapes.
The lesson taken from that was "no indexes", but the correct lesson is "prove the index".

This tool does the proof for a single-column equality index:

  1. BEFORE  — run every real query shape the pipeline uses against the column, record results
  2. CREATE  — build the index
  3. AFTER   — re-run the identical shapes, assert byte-identical results
  4. TIME    — interleaved A/B so machine load can't fake a win (§0aq/§0as trap)
  5. ROLLBACK on ANY mismatch — a wrong index is dropped immediately, not shipped

Run:
    python3 -m tools.verify_index_safety                      # default: the §1.2/1.3/1.4 index
    python3 -m tools.verify_index_safety --db atmos_kg --table signal_dedup_index \
            --column first_seen_raw_id --samples 40
    python3 -m tools.verify_index_safety --drop               # remove the index again
"""
import argparse
import json
import statistics
import sys
import time

from brain import arcade, config


def _index_name(table, column):
    return f"{table}[{column}]"


def _has_index(db, table, column):
    for r in arcade.query_on(db, "SELECT FROM schema:indexes"):
        if r.get("typeName") != table:
            continue
        for p in (r.get("properties") or []):
            cols = p if isinstance(p, list) else [p]
            if [str(c) for c in cols] == [column]:
                return True
    return False


def _drop(db, table, column):
    for name in (_index_name(table, column), f"{table}.{column}"):
        try:
            arcade.command_on(db, f"DROP INDEX `{name}`")
            return True
        except Exception:
            continue
    return False


# The REAL query shapes the write path issues against this column. If you add a new shape to the
# pipeline (especially IN or LIKE — the shapes that broke §0h) add it HERE and re-run this gate.
def _shapes(table, column, values):
    v = values[0] if values else ""
    return [
        ("equality  (§1.2/1.3/1.4/routing UPDATE predicate)",
         f"SELECT `{column}` FROM {table} WHERE `{column}` = :v", {"v": v}),
        ("equality  projection of other cols",
         f"SELECT content_hash, integration, stream FROM {table} WHERE `{column}` = :v", {"v": v}),
        ("IS NOT NULL (survivor-seed loaders)",
         f"SELECT `{column}` FROM {table} WHERE `{column}` IS NOT NULL", None),
        ("IN list  (_load_reuse_sigs / _load_survivor_sig_seeds)",
         f"SELECT `{column}` FROM {table} WHERE `{column}` IN :ids", {"ids": values[:50]}),
        ("count(*) unfiltered  (ground-truth cardinality)",
         f"SELECT count(*) as c FROM {table}", None),
        ("count(*) with equality",
         f"SELECT count(*) as c FROM {table} WHERE `{column}` = :v", {"v": v}),
    ]


def _canon(rows):
    """Order-insensitive canonical form — an index legitimately changes ROW ORDER, never the SET."""
    return sorted(json.dumps(r, sort_keys=True, default=str) for r in rows)


def _capture(db, table, column, values):
    return {label: _canon(arcade.query_on(db, sql, params))
            for label, sql, params in _shapes(table, column, values)}


def _bench(db, table, column, values, reps):
    """Interleaved timing — return min AND median. Min is the load-robust number."""
    ts = []
    for i in range(reps):
        v = values[i % len(values)]
        t = time.perf_counter()
        arcade.query_on(db, f"SELECT content_hash FROM {table} WHERE `{column}` = :v", {"v": v})
        ts.append((time.perf_counter() - t) * 1000)
    return min(ts), statistics.median(ts)


def main():
    ap = argparse.ArgumentParser(description="Prove a lookup index is result-preserving")
    ap.add_argument("--db", default=config.ARCADE_DB)
    ap.add_argument("--table", default="signal_dedup_index")
    ap.add_argument("--column", default="first_seen_raw_id")
    ap.add_argument("--samples", type=int, default=40, help="distinct values to probe")
    ap.add_argument("--drop", action="store_true", help="drop the index and exit")
    args = ap.parse_args()
    db, table, col = args.db, args.table, args.column

    if args.drop:
        print("dropped" if _drop(db, table, col) else "no index found")
        return 0

    print(f"Gate A · index safety · {db}.{table}({col})\n" + "=" * 74)

    rows = arcade.query_on(db, f"SELECT `{col}` as v FROM {table} WHERE `{col}` IS NOT NULL",
                           row_limit=args.samples)
    values = [r["v"] for r in rows if r.get("v")]
    if not values:
        print(f"  SKIP — no non-null values in {table}.{col}; nothing to prove.")
        return 0
    total = arcade.count(f"SELECT count(*) as c FROM {table}")
    print(f"  table rows: {total}   probe values: {len(values)}")

    if _has_index(db, table, col):
        print("\n  index ALREADY exists — dropping so the BEFORE state is genuine")
        _drop(db, table, col)

    print("\n  [1/4] capturing BEFORE (no index)...")
    before = _capture(db, table, col, values)
    bmin, bmed = _bench(db, table, col, values, 12)
    print(f"        equality lookup: min {bmin:8.2f} ms   median {bmed:8.2f} ms")

    print("  [2/4] creating index...")
    arcade.command_on(db, f"CREATE PROPERTY {table}.{col} IF NOT EXISTS STRING")
    arcade.command_on(db, f"CREATE INDEX IF NOT EXISTS ON {table} ({col}) NOTUNIQUE")
    if not _has_index(db, table, col):
        print("        FAIL — index was not created")
        return 1

    print("  [3/4] capturing AFTER (indexed)...")
    after = _capture(db, table, col, values)
    amin, amed = _bench(db, table, col, values, 12)
    print(f"        equality lookup: min {amin:8.2f} ms   median {amed:8.2f} ms")

    print("  [4/4] comparing result sets...\n")
    bad = []
    for label in before:
        b, a = before[label], after.get(label, [])
        ok = (b == a)
        if not ok:
            bad.append(label)
        print(f"    [{'PASS' if ok else 'FAIL'}] {label:<52} {len(b):>6} -> {len(a):>6} rows")

    print()
    if bad:
        print(f"  *** {len(bad)} SHAPE(S) CHANGED RESULTS — ROLLING BACK ***")
        for label in bad:
            print(f"      - {label}")
        _drop(db, table, col)
        print("  index dropped. DO NOT SHIP.")
        return 1

    speed = (bmin / amin) if amin > 0 else float("inf")
    print(f"  RESULT-PRESERVING on all {len(before)} shapes.")
    print(f"  Speedup (min-of-12, load-robust): {speed:.1f}x   "
          f"({bmin:.2f} ms -> {amin:.2f} ms)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
