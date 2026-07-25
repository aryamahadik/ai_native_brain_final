"""Prove the shared-permutation / update_batch MinHash rewrite is OUTPUT-IDENTICAL.

The optimization in brain/minhash_stage.py (a process-wide `_PERM` array + `update_batch`
instead of a per-record permutation regeneration + a per-shingle `update()` loop) is worth
~250x on the constructor and ~3.7x on hashing. That is only acceptable if the signatures —
and therefore every dedup verdict — are bit-for-bit what the old code produced.

This asserts three things on REAL corpus text (not synthetic strings):
  1. hashvalues are byte-identical (np.array_equal) for every sampled record
  2. pairwise jaccard() is EXACTLY equal (the value the LSH threshold is compared against)
  3. the full assign_near_dups verdict map over a real scope is identical

Run:  python3 -m tools.verify_minhash_equivalence [--samples 800]
"""
import argparse
import sys

import numpy as np
from datasketch import MinHash

from brain import arcade, minhash_stage, normalize


def _old_build(shingle_set):
    """The EXACT pre-optimization implementation, kept here as the reference."""
    m = MinHash(num_perm=minhash_stage.NUM_PERM)      # regenerates its own permutations
    for s in shingle_set:
        m.update(s.encode("utf-8"))
    return m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--samples", type=int, default=800)
    args = ap.parse_args()

    print("MinHash equivalence — old (per-record perms + update loop) vs new (shared + batch)")
    print("=" * 80)

    # STRATIFY BY (integration, stream). integration_raw is stored grouped by integration, so a
    # bare `LIMIT n` returns one tool's records only — on this corpus the first 3,000 rows are all
    # structured amplitude/events with ZERO shingles, which would silently "prove" nothing.
    per_scope = max(4, args.samples // 40)
    scope_rows = arcade.query(
        "SELECT integration, stream, count(*) as c FROM integration_raw GROUP BY integration, stream")
    rows = []
    for s in scope_rows:
        rows += arcade.query(
            "SELECT raw_id, integration, stream, external_id, payload FROM integration_raw "
            "WHERE integration = :i AND stream = :s ORDER BY raw_id ASC",
            {"i": s.get("integration"), "s": s.get("stream")}, row_limit=per_scope)
    texts = []
    for r in rows:
        t = normalize.normalized_text(r.get("payload"))
        sh = minhash_stage.shingles(t)
        if sh:
            texts.append((r["raw_id"], sh, r))
    print(f"  sampled {len(rows)} raw rows across {len(scope_rows)} (integration, stream) scopes "
          f"-> {len(texts)} with >=1 shingle\n")
    if not texts:
        print("  SKIP — no text-bearing rows"); return 0

    # 1 · byte-identical signatures
    bad_sig = 0
    for _rid, sh, _r in texts:
        if not np.array_equal(_old_build(sh).hashvalues, minhash_stage.build_minhash(sh).hashvalues):
            bad_sig += 1
    print(f"  [{'PASS' if not bad_sig else 'FAIL'}] signatures byte-identical: "
          f"{len(texts) - bad_sig}/{len(texts)}")

    # 2 · identical jaccard (what the threshold actually compares)
    bad_j, pairs = 0, 0
    for i in range(0, min(len(texts), 200) - 1):
        o1, o2 = _old_build(texts[i][1]), _old_build(texts[i + 1][1])
        n1, n2 = minhash_stage.build_minhash(texts[i][1]), minhash_stage.build_minhash(texts[i + 1][1])
        pairs += 1
        if o1.jaccard(o2) != n1.jaccard(n2):
            bad_j += 1
    print(f"  [{'PASS' if not bad_j else 'FAIL'}] pairwise jaccard exactly equal: "
          f"{pairs - bad_j}/{pairs} pairs")

    # 3 · identical verdicts over the largest real scope, at BOTH stage thresholds
    scopes = {}
    for rid, sh, r in texts:
        scopes.setdefault((r.get("integration"), r.get("stream")), []).append((rid, sh, r))
    scope_key, members = max(scopes.items(), key=lambda kv: len(kv[1]))
    print(f"\n  largest scope: {scope_key[0]}/{scope_key[1]} ({len(members)} records)")

    verdict_fail = 0
    for threshold in (0.90, 0.70):
        old_items, new_items = [], []
        for order, (rid, sh, r) in enumerate(members):
            ext = str(r.get("external_id")) if r.get("external_id") not in (None, "") else None
            old_items.append({"key": rid, "order": order, "minhash": _old_build(sh),
                              "has_text": True, "preexisting_survivor": False, "ext": ext})
            new_items.append({"key": rid, "order": order, "minhash": minhash_stage.build_minhash(sh),
                              "has_text": True, "preexisting_survivor": False, "ext": ext})
        ov = minhash_stage.assign_near_dups(old_items, threshold)
        nv = minhash_stage.assign_near_dups(new_items, threshold)
        same = (ov == nv)
        if not same:
            verdict_fail += 1
        dups = sum(1 for v in nv.values() if v[0] == "dup")
        print(f"  [{'PASS' if same else 'FAIL'}] verdict map identical @theta={threshold} "
              f"({len(nv)} records, {dups} dups)")

    ok = not (bad_sig or bad_j or verdict_fail)
    print("\n" + ("OUTPUT-IDENTICAL — safe to ship." if ok else "*** MISMATCH — DO NOT SHIP ***"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
