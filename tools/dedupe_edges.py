"""Remove duplicate kg_edges rows — the same (from_node_id, to_node_id, edge_type) stored N times.

WHY THIS EXISTS. MEASURED on atmos_kg, 2026-08-02: 111,047 edge rows collapse to 70,534 distinct
(from,to,type) triples — **36.5% of the edge table is redundant**. It is not evenly spread:

    TOPIC_AFFINITY  44,006 rows over  4,200 pairs   (10.48x)   <- 39,806 of the 40,513 removable
    HAS_TOPIC       13,317 rows over 12,747 pairs   ( 1.04x)
    MENTIONS        26,794 rows over 26,657 pairs   ( 1.01x)
    everything else                                 ( 1.00x)

and inside TOPIC_AFFINITY it is concentrated in 134 sources that carry ~293 copies each — 133
entities and one umbrella, **zero signals**.

THE CAUSE, and why this is a data migration rather than a code fix. `stage4_online.run()` guards
against re-adding with

    affinity_linked = _edge_source_ids("TOPIC_AFFINITY", "signal")

which resolves only sources whose node_type is `signal`. An ENTITY that already had an affinity
edge was therefore never in the guard set and was re-added on every pass — ~293 passes at the
120 s auto-pipeline interval is about ten hours of polling. The CURRENT code no longer does this
(`--dry-run` reports affinity_assigned 0 / entity_affinity_assigned 0 on a graph where 4,200 pairs
already exist), so this tool cleans up historical debris; it does not paper over a live bug.

WHICH COPY SURVIVES. Duplicates are NOT always identical — 582 of 842 duplicated groups differ in
`score` and 615 differ in `method`, because the batch writer (`semantic_nearest`) and the online
writer (`semantic_nearest_online`) can both emit for the same pair against different topic
centroids. The rule is therefore explicit and deterministic:

    most recent `valid_from`  ->  highest `score`  ->  lowest `edge_id`

Most-recent first because a later row was computed against the current centroids; score as the
tie-break because it is the evidence the read path actually consumes; edge_id last so the choice is
stable run-to-run and a re-run is a no-op.

SAFETY. Default is --dry-run. A real run first writes every row it is about to delete to a JSON
restore file, so the migration is reversible.

    python3 -m tools.dedupe_edges                 # report only
    python3 -m tools.dedupe_edges --apply         # delete, after dumping a restore file
    python3 -m tools.dedupe_edges --apply --db ws_foo_kg
"""
import argparse
import json
import os
import sys
import time
from collections import defaultdict

from brain import arcade, config

RESTORE_DIR = os.path.expanduser("~/.cache/atmos_kg/edge_dedupe")


def _sort_key(row):
    """Survivor ranking. Sorts DESCENDING, so the first element after sort is the keeper."""
    return (str(row.get("valid_from") or ""),          # most recent wins
            float(row.get("score") or 0.0),            # then strongest evidence
            # edge_id inverted so that, after a descending sort, the LOWEST id wins the final tie
            # and the choice is stable across runs.
            tuple(-ord(c) for c in str(row.get("edge_id") or "")))


def plan(db):
    rows = arcade.query_on(db,
        "SELECT edge_id, from_node_id AS f, to_node_id AS t, edge_type AS e, "
        "score, method, status, valid_from FROM kg_edges")
    groups = defaultdict(list)
    for r in rows:
        if r.get("f") and r.get("t") and r.get("e"):
            groups[(r["f"], r["t"], r["e"])].append(r)

    doomed, by_type = [], defaultdict(int)
    for key, members in groups.items():
        if len(members) < 2:
            continue
        members.sort(key=_sort_key, reverse=True)
        for loser in members[1:]:
            doomed.append(loser)
            by_type[key[2]] += 1
    return rows, groups, doomed, by_type


def selftest():
    """Prove the survivor rule is a DETERMINISTIC TOTAL ORDER — needs no database.

    Idempotence cannot be demonstrated on an already-clean graph: with zero duplicates left there
    is nothing for the rule to choose between, so "re-run removes 0 rows" proves nothing about the
    rule itself. The property that actually makes a re-run a no-op is that the survivor does not
    depend on the order rows came back from the DB, which is not guaranteed between runs.
    """
    import random
    cases = [
        ("most-recent wins", [{"edge_id": "a", "valid_from": "2026-01-01", "score": 0.99},
                              {"edge_id": "b", "valid_from": "2026-08-01", "score": 0.10}], "b"),
        ("score breaks a time tie", [{"edge_id": "a", "valid_from": "2026-08-01", "score": 0.30},
                                     {"edge_id": "b", "valid_from": "2026-08-01", "score": 0.90}], "b"),
        ("edge_id breaks a full tie", [{"edge_id": "zzz", "valid_from": "2026-08-01", "score": 0.5},
                                       {"edge_id": "aaa", "valid_from": "2026-08-01", "score": 0.5}], "aaa"),
        ("null valid_from/score", [{"edge_id": "a", "valid_from": None, "score": None},
                                   {"edge_id": "b", "valid_from": None, "score": 0.1}], "b"),
    ]
    ok = True
    for name, rows, want in cases:
        got = sorted(rows, key=_sort_key, reverse=True)[0]["edge_id"]
        ok &= (got == want)
        print(f"  [{'PASS' if got == want else 'FAIL'}] {name:<28} survivor={got!r}")

    rnd = random.Random(0)
    grp = [{"edge_id": f"e{i}", "valid_from": "2026-08-01" if i % 2 else "2026-07-01",
            "score": round(rnd.random(), 3)} for i in range(12)]
    survivors = {sorted(random.Random(s).sample(grp, len(grp)), key=_sort_key,
                        reverse=True)[0]["edge_id"] for s in range(200)}
    stable = len(survivors) == 1
    ok &= stable
    print(f"  [{'PASS' if stable else 'FAIL'}] permutation-invariant       "
          f"200 orderings -> {len(survivors)} survivor(s)")
    print("\n" + ("survivor rule is a deterministic total order — a re-run is a genuine no-op"
                  if ok else "*** FAIL — a re-run could delete a DIFFERENT row ***"))
    return 0 if ok else 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=None)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--selftest", action="store_true", help="prove the survivor rule; no DB needed")
    args = ap.parse_args()
    if args.selftest:
        return selftest()
    db = args.db or os.environ.get("BRAIN_DB") or config.ARCADE_DB

    print(f"kg_edges de-duplication · {db}   ({'APPLY' if args.apply else 'dry-run'})")
    print("=" * 74)
    rows, groups, doomed, by_type = plan(db)
    print(f"  {len(rows):,} rows -> {len(groups):,} distinct (from,to,type)")
    print(f"  removable: {len(doomed):,}  ({100 * len(doomed) / max(len(rows), 1):.1f}%)\n")
    for e, n in sorted(by_type.items(), key=lambda kv: -kv[1]):
        print(f"    {e:<22} {n:>7,}")
    if not doomed:
        print("\nnothing to do.")
        return 0
    if not args.apply:
        print("\n  dry-run — re-run with --apply to delete (a restore file is written first)")
        return 0

    os.makedirs(RESTORE_DIR, exist_ok=True)
    path = os.path.join(RESTORE_DIR, f"{db}-{int(time.time())}.json")
    with open(path, "w") as fh:
        json.dump(doomed, fh)
    print(f"\n  restore file: {path}  ({len(doomed):,} rows)")

    ids = [d["edge_id"] for d in doomed if d.get("edge_id")]
    done = 0
    for off in range(0, len(ids), 500):
        chunk = ids[off:off + 500]
        arcade.command_on(db, "DELETE FROM kg_edges WHERE edge_id IN :ids", {"ids": chunk})
        done += len(chunk)
        print(f"\r  deleted {done:,}/{len(ids):,}", end="", flush=True)
    print()

    after = arcade.query_on(db, "SELECT count(*) AS c FROM kg_edges")[0]["c"]
    expect = len(rows) - len(doomed)
    print(f"  rows now {after:,}   expected {expect:,}   {'OK' if after == expect else 'MISMATCH'}")
    return 0 if after == expect else 1


if __name__ == "__main__":
    sys.exit(main())
