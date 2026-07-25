"""Prove every rewritten kg_edges query returns the SAME rows as the traversal version.

Five hot write-path queries were changed from ArcadeDB traversal functions (inV()/outV(), which
cannot use an index -> full edge scan + per-edge vertex dereference) to the materialized,
indexed from_node_id/to_node_id columns. This runs BOTH forms against the live graph and asserts
set-equality, then reports the speedup.

Requires the endpoint columns to be populated:  python3 -m tools.backfill_edge_endpoints

    python3 -m tools.verify_edge_queries [--db atmos_kg]
"""
import argparse
import sys
import time

from brain import arcade, config


def _pairs(rows, a, b):
    return {(r.get(a), r.get(b)) for r in rows if r.get(a) or r.get(b)}


def _ids(rows, k):
    return {r.get(k) for r in rows if r.get(k)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=config.ARCADE_DB)
    args = ap.parse_args()
    db = args.db

    def q(sql, params=None):
        return arcade.query_on(db, sql, params)

    total = int((q("SELECT count(*) as c FROM kg_edges") or [{}])[0].get("c") or 0)
    print(f"kg_edges query equivalence · {db} · {total} edges")
    print("=" * 78)
    if not total:
        print("  SKIP — no edges in this database"); return 0

    nulls = int((q("SELECT count(*) as c FROM kg_edges WHERE from_node_id IS NULL")
                 or [{}])[0].get("c") or 0)
    if nulls:
        print(f"  *** {nulls} edges have no from_node_id — run tools.backfill_edge_endpoints first")
        return 1

    ent_ids = [r["node_id"] for r in q("SELECT node_id FROM kg_nodes WHERE node_type='entity'")][:400]
    sig_ids = [r["node_id"] for r in q("SELECT node_id FROM kg_nodes WHERE node_type='signal'")][:400]

    cases = [
        ("stage3._shared_pairs_already_written",
         "SELECT outV().node_id as a, inV().node_id as b FROM kg_edges WHERE edge_type='SHARED_ENTITY'", None,
         "SELECT from_node_id as a, to_node_id as b FROM kg_edges WHERE edge_type='SHARED_ENTITY'", None,
         ("a", "b")),
        ("stage3._historical_mentions (endpoints)",
         "SELECT outV().node_id as sid, inV().node_id as entity_id FROM kg_edges "
         "WHERE edge_type='MENTIONS' AND inV().node_id IN :ids", {"ids": ent_ids},
         "SELECT from_node_id as sid, to_node_id as entity_id FROM kg_edges "
         "WHERE edge_type='MENTIONS' AND to_node_id IN :ids", {"ids": ent_ids},
         ("sid", "entity_id")),
        ("stage4_topics MENTIONS map",
         "SELECT outV().node_id as sig, inV().node_id as ent FROM kg_edges WHERE edge_type='MENTIONS'", None,
         "SELECT from_node_id as sig, to_node_id as ent FROM kg_edges WHERE edge_type='MENTIONS'", None,
         ("sig", "ent")),
        ("stage4_online._topiced_signal_ids",
         "SELECT outV().node_id AS sid FROM kg_edges WHERE edge_type='HAS_TOPIC'", None,
         "SELECT from_node_id AS sid FROM kg_edges WHERE edge_type='HAS_TOPIC'", None,
         ("sid",)),
        ("stage4_online._entity_topic_votes",
         "SELECT outV().node_id as sid, inV().node_id as entity_id FROM kg_edges "
         "WHERE edge_type='MENTIONS' AND outV().node_id IN :ids", {"ids": sig_ids},
         "SELECT from_node_id as sid, to_node_id as entity_id FROM kg_edges "
         "WHERE edge_type='MENTIONS' AND from_node_id IN :ids", {"ids": sig_ids},
         ("sid", "entity_id")),
    ]

    failures = 0
    for label, osql, op, nsql, np_, keys in cases:
        t = time.perf_counter(); old = q(osql, op); t_old = time.perf_counter() - t
        t = time.perf_counter(); new = q(nsql, np_); t_new = time.perf_counter() - t
        so = _pairs(old, *keys) if len(keys) == 2 else _ids(old, keys[0])
        sn = _pairs(new, *keys) if len(keys) == 2 else _ids(new, keys[0])
        ok = so == sn
        failures += (not ok)
        speed = t_old / max(t_new, 1e-9)
        print(f"  [{'PASS' if ok else 'FAIL'}] {label:<42} {len(so):>6} rows  "
              f"{t_old:6.2f}s -> {t_new:5.2f}s  ({speed:5.1f}x)")
        if not ok:
            print(f"         only-old {len(so - sn)}   only-new {len(sn - so)}")

    # _member_count uses an equality predicate rather than a set
    tids = [r["node_id"] for r in q("SELECT node_id FROM kg_nodes WHERE node_type='topic'")][:25]
    mism = 0
    for tid in tids:
        a = (q("SELECT count(*) AS c FROM kg_edges WHERE edge_type='HAS_TOPIC' AND inV().node_id = :t",
               {"t": tid}) or [{}])[0].get("c") or 0
        b = (q("SELECT count(*) AS c FROM kg_edges WHERE edge_type='HAS_TOPIC' AND to_node_id = :t",
               {"t": tid}) or [{}])[0].get("c") or 0
        mism += (a != b)
    failures += (mism > 0)
    print(f"  [{'PASS' if not mism else 'FAIL'}] stage4_online._member_count               "
          f"{len(tids)} topics, {mism} mismatched")

    print("\n" + ("ALL QUERIES EQUIVALENT — safe to ship."
                  if not failures else "*** MISMATCH — DO NOT SHIP ***"))
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
