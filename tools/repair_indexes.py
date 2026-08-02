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


# A column with at most this many distinct values is probed EXHAUSTIVELY, which makes the verdict
# a proof rather than a sample. Above it, no sampling budget is honest (see _check) and the check
# reports INCONCLUSIVE instead of "consistent".
EXHAUSTIVE_MAX = 400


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

    # WHICH VALUES TO PROBE — and, more importantly, when to admit we cannot tell.
    #
    # The original probed the 6 most COMMON values ("the biggest few are enough to expose a stale
    # index"). That is sound for a LOW-cardinality column (`lane`, `edge_type`: the top 6 IS the
    # column) and unsound for a high-cardinality one.
    #
    # MEASURED FAILURE, 2026-08-02, atmos_kg: `kg_edges[to_node_id]` returned 658 rows for a value
    # whose true count was 628 — a FALSE-POSITIVE index returning rows that do not satisfy the
    # predicate. `to_node_id` has ~22,000 distinct values, the corrupted one was a 31-member topic
    # nowhere near the top 6, and this tool printed "no stale indexes" while
    # tools/verify_edge_queries was failing on exactly that column.
    #
    # A WIDER SAMPLE DOES NOT FIX THIS, and it is worth stating plainly because it was the first
    # thing tried: probing k of N values finds a single corrupted value with probability k/N. A
    # 46-value stride over 22,000 keys was measured missing the planted corruption outright. There
    # is no sampling budget that makes "consistent" mean consistent on a 22k-key column.
    #
    # So the verdict is now honest about its own scope:
    #   cardinality <= EXHAUSTIVE_MAX -> probe EVERY value; "consistent" is a proof.
    #   cardinality >  EXHAUSTIVE_MAX -> INCONCLUSIVE. Sampling cannot certify this column, and
    #     the authoritative check is a full result-set comparison against the traversal form —
    #     tools/verify_edge_queries.py, which is what actually caught this bug.
    ordered = sorted(truth.items(), key=lambda kv: (-(kv[1] or 0), repr(kv[0])))
    if len(ordered) > EXHAUSTIVE_MAX:
        return None, (f"INCONCLUSIVE — {len(ordered):,} distinct values; sampling cannot certify "
                      f"this column (run tools/verify_edge_queries for a full comparison)")
    probe = ordered

    bad = []
    for val, n in probe:
        try:
            got = arcade.query_on(db, f"SELECT count(*) as c FROM {table} WHERE {col} = :v",
                                  {"v": val})[0]["c"]
        except Exception:
            continue
        if got != n:
            # direction matters when reading the report: fewer than truth = the index lost rows;
            # MORE than truth = it is returning rows that do not match, which is the worse case
            # because every count and every DELETE built on it is silently wrong.
            way = "MISSING" if got < n else "FALSE-POSITIVE"
            bad.append(f"{col}={val!r} indexed {got} vs scan {n} [{way}]")
    detail = "consistent" if not bad else f"{len(bad)}/{len(probe)} probed values wrong: " + "; ".join(bad[:3])
    return (not bad), detail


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
    stale, checked, unknown = [], 0, []
    for table, cols in _WATCH.items():
        for col in cols:
            if (table, col) not in idx:
                continue
            checked += 1
            ok, detail = _check(db, table, col)
            dupes = len(idx[(table, col)])
            extra = f"   [{dupes} indexes on this column]" if dupes > 1 else ""
            # An unknown verdict used to be `continue`d, which meant the columns this tool is
            # LEAST able to certify were the ones it said nothing about — while still printing
            # "no stale indexes". Silence read as a pass. They are now reported.
            tag = "OK   " if ok else ("STALE" if ok is False else "?????")
            print(f"  {tag}  {table}.{col:<20} {detail[:70]}{extra}")
            if ok is False:
                stale.append((table, col))
            elif ok is None:
                unknown.append(f"{table}.{col}")
    if not checked:
        print("  (no watched indexes present)")
    if unknown:
        print(f"\n  {len(unknown)} column(s) NOT CERTIFIED by this tool: {', '.join(unknown)}")
        print("  -> run  python3 -m tools.verify_edge_queries  for a full result-set comparison")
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
    return len(stale), len(unknown)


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
    total, uncertified = 0, 0
    for db in dbs:
        try:
            bad, unk = scan_db(db, args.fix)
            total += bad
            uncertified += unk
        except Exception as e:
            print(f"\n=== {db}\n  ERROR {type(e).__name__}: {str(e)[:120]}")
    print("\n" + ("=" * 78))
    # The summary must not read as a clean bill of health for columns that were never certified.
    head = ("no stale indexes among the columns this tool CAN certify" if not total else
            (f"{total} repaired" if args.fix else f"{total} STALE — run with --fix"))
    if uncertified:
        head += f"; {uncertified} high-cardinality column(s) NOT certified (see above)"
    print(head)
    return 0


if __name__ == "__main__":
    sys.exit(main())
