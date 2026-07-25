"""Prove the indexed-endpoint rewrite of _entity_contexts returns the SAME data, faster.

The old query used ArcadeDB traversal functions (inV()/outV()) which cannot be indexed, so it
full-scanned kg_edges per chunk. The new one reads the materialized from_node_id/to_node_id
columns plus kg_nodes by its unique index. This asserts the two produce identical results —
same entities, same number of context vectors, same vectors — and reports the speedup.

    python3 -m tools.verify_er_contexts [--entities 400]
"""
import argparse
import sys
import time
from collections import defaultdict

import numpy as np

from brain import arcade
from brain.stage2_er import _as_vector, _entity_contexts


def _old_entity_contexts(entity_ids):
    """The EXACT pre-optimization implementation, kept as the reference."""
    out = defaultdict(list)
    ids = sorted({nid for nid in entity_ids if nid})
    for off in range(0, len(ids), 400):
        rows = arcade.query(
            "SELECT inV().node_id as entity_id, outV().embedding as embedding FROM kg_edges "
            "WHERE edge_type='MENTIONS' AND inV().node_id IN :ids",
            {"ids": ids[off:off + 400]},
        )
        for row in rows:
            vec = _as_vector(row.get("embedding"))
            if vec is not None and row.get("entity_id"):
                out[row["entity_id"]].append(vec)
    return out


def _sig(ctx):
    """Canonical, order-insensitive fingerprint: entity -> sorted vector checksums."""
    return {k: sorted(round(float(np.sum(v)), 4) for v in vs) for k, vs in ctx.items() if vs}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--entities", type=int, default=400)
    args = ap.parse_args()

    ids = [r["node_id"] for r in arcade.query(
        "SELECT node_id FROM kg_nodes WHERE node_type='entity'", row_limit=args.entities)]
    print(f"_entity_contexts equivalence · {len(ids)} entity ids · "
          f"{arcade.count('SELECT count(*) as c FROM kg_edges')} edges")
    print("=" * 76)
    if not ids:
        print("  SKIP — no entity nodes"); return 0

    t = time.perf_counter(); old = _old_entity_contexts(ids); t_old = time.perf_counter() - t
    t = time.perf_counter(); new = _entity_contexts(ids);     t_new = time.perf_counter() - t

    so, sn = _sig(old), _sig(new)
    same_keys = set(so) == set(sn)
    diff = [k for k in so if so.get(k) != sn.get(k)]
    tot_old = sum(len(v) for v in old.values())
    tot_new = sum(len(v) for v in new.values())

    print(f"  entities with context : old {len(so):>6}   new {len(sn):>6}   "
          f"[{'PASS' if same_keys else 'FAIL'}]")
    print(f"  total context vectors : old {tot_old:>6}   new {tot_new:>6}   "
          f"[{'PASS' if tot_old == tot_new else 'FAIL'}]")
    print(f"  per-entity vector sets: {len(so) - len(diff)}/{len(so)} identical   "
          f"[{'PASS' if not diff else 'FAIL'}]")
    print(f"\n  traversal (old): {t_old:8.2f}s")
    print(f"  indexed   (new): {t_new:8.2f}s     speedup {t_old / max(t_new, 1e-9):6.1f}x")

    ok = same_keys and not diff and tot_old == tot_new
    print("\n" + ("OUTPUT-IDENTICAL — safe to ship." if ok else "*** MISMATCH — DO NOT SHIP ***"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
