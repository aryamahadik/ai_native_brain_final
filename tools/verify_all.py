"""Run every correctness gate for the write-path scale work, in one command.

    python3 -m tools.verify_all                 # fast gates (no torch models)
    python3 -m tools.verify_all --full          # + semantic dedup + a full scratch pipeline run

Each gate proves a specific change did not alter the pipeline's OUTPUT — the project's
no-hallucination doctrine (CLAUDE.md §7) means a speedup that changes the graph is a
regression, not an optimization. Exit code is non-zero if any gate fails.
"""
import argparse
import math
import subprocess
import sys

import numpy as np


def _run(mod, *args):
    r = subprocess.run([sys.executable, "-m", mod, *args], capture_output=True, text=True)
    body = "\n".join(l for l in (r.stdout or "").splitlines() if "WARNING" not in l)
    return r.returncode == 0, body


def gate_transport_cap():
    """arcade.query() must return EVERY row, not ArcadeDB's silent 20,000-row default."""
    from brain import arcade
    checks = [
        ("candidate_triples", "SELECT triple_id FROM candidate_triples",
         "SELECT count(*) as c FROM candidate_triples"),
        ("kg_edges", "SELECT edge_id FROM kg_edges", "SELECT count(*) as c FROM kg_edges"),
        ("entity_resolution_map", "SELECT mention_id FROM entity_resolution_map",
         "SELECT count(*) as c FROM entity_resolution_map"),
    ]
    lines, ok = [], True
    for label, sel, cnt in checks:
        got, truth = len(arcade.query(sel)), arcade.count(cnt)
        ok &= (got == truth)
        lines.append(f"    {label:<24} {got:>7} / {truth:>7} "
                     f"{'OK' if got == truth else 'TRUNCATED'}")
    bounded = len(arcade.query("SELECT triple_id FROM candidate_triples", row_limit=25))
    ok &= (bounded == 25)
    lines.append(f"    explicit row_limit=25    {bounded:>7} / {25:>7} "
                 f"{'OK' if bounded == 25 else 'BROKEN'}")
    return ok, "\n".join(lines)


def gate_retry_classification():
    """A retryable ArcadeDB error must retry; a genuine SQL error must fail fast."""
    from brain import arcade
    cases = [
        ("Concurrent modification on page PageId(x). Please retry the operation", True),
        ("DuplicatedKeyException on key x", True),
        ("record 42 was modified", True),
        ("Error on parsing query: mismatched input ','", False),
        ("Type 'foo' not found", False),
    ]
    lines, ok = [], True
    for msg, want in cases:
        got = bool(arcade._TRANSIENT_CONFLICT.search(msg))
        ok &= (got == want)
        lines.append(f"    {'retry ' if want else 'fail  '} {'OK' if got == want else 'WRONG'}"
                     f"  {msg[:58]}")
    return ok, "\n".join(lines)


def gate_normalize_vec():
    """numpy _normalize_vec must be element-identical to the old pure-Python one."""
    from brain.stage2_embed import _normalize_vec

    def old(vec):
        n = math.sqrt(sum(float(x) * float(x) for x in vec)) or 1.0
        return [round(float(x) / n, 6) for x in vec]

    rng = np.random.default_rng(3)
    bad = sum(1 for _ in range(400)
              if old(v := rng.normal(size=768).astype("float32")) != _normalize_vec(v))
    zero_ok = old([0.0] * 768) == _normalize_vec([0.0] * 768)
    tiny_ok = old([1e-9] * 768) == _normalize_vec([1e-9] * 768)
    ok = not bad and zero_ok and tiny_ok
    return ok, (f"    400 random vectors  {400 - bad}/400 identical\n"
                f"    zero vector         {'OK' if zero_ok else 'DIFFERS'}\n"
                f"    denormal vector     {'OK' if tiny_ok else 'DIFFERS'}")


def gate_vecindex():
    """_VecIndex (matmul) must reproduce the old dot-product loop exactly, ties included."""
    from brain.stage2_er import _VecIndex

    def old(pairs, v):
        best_nid, best = None, 0.0
        for nid2, v2 in pairs:
            sim = float(np.dot(v, v2))
            if sim > best:
                best, best_nid = sim, nid2
        return best_nid, best

    rng = np.random.default_rng(7)
    fails = 0
    for trial in range(200):
        n = int(rng.integers(1, 50))
        M = rng.normal(size=(n, 768)).astype("float32")
        M /= np.linalg.norm(M, axis=1, keepdims=True)
        pairs = [(f"e{i}", M[i]) for i in range(n)]
        ix = _VecIndex()
        for i, vv in pairs:
            ix.append(i, vv)
        v = M[int(rng.integers(0, n))] if trial % 3 else rng.normal(size=768).astype("float32")
        a, b = old(pairs, v)
        c, e = ix.best(v)
        fails += (a != c or abs(b - e) > 1e-5)

    tv = np.ones(768, dtype="float32"); tv /= np.linalg.norm(tv)
    ix = _VecIndex(); ix.append("first", tv); ix.append("second", tv.copy())
    tie_ok = ix.best(tv)[0] == "first"
    ixn = _VecIndex(); ixn.append("a", -tv)
    neg_ok = ixn.best(tv) == (None, 0.0)
    ok = not fails and tie_ok and neg_ok
    return ok, (f"    200 random trials   {200 - fails}/200 identical\n"
                f"    tie -> first entry  {'OK' if tie_ok else 'DIFFERS'}\n"
                f"    all-negative case   {'OK' if neg_ok else 'DIFFERS'}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true",
                    help="also run the semantic-dedup drain gate (loads EmbeddingGemma)")
    args = ap.parse_args()

    print("WRITE-PATH VERIFICATION SUITE")
    print("=" * 74)

    inline = [
        ("transport cap removed (20k truncation)", gate_transport_cap),
        ("transient-error retry classification", gate_retry_classification),
        ("_normalize_vec numpy == python", gate_normalize_vec),
        ("_VecIndex matmul == dot loop", gate_vecindex),
    ]
    results = []
    for name, fn in inline:
        try:
            ok, detail = fn()
        except Exception as e:
            ok, detail = False, f"    ERROR {type(e).__name__}: {str(e)[:120]}"
        results.append((name, ok))
        print(f"\n[{'PASS' if ok else 'FAIL'}] {name}")
        print(detail)

    sub = [
        ("minhash shared-perms == per-record perms",
         ("tools.verify_minhash_equivalence", "--samples", "2000")),
        ("index is result-preserving (Gate A)", ("tools.verify_index_safety",)),
        ("kg_edges indexed queries == traversal", ("tools.verify_edge_queries",)),
        ("_entity_contexts rewrite == traversal", ("tools.verify_er_contexts",)),
        ("batched dedup == single batch (Gate B)",
         ("tools.verify_drain_equivalence", "--rows", "1200", "--batch", "200")
         + (("--with-semantic",) if args.full else ())),
    ]
    for name, cmd in sub:
        ok, body = _run(*cmd)
        results.append((name, ok))
        print(f"\n[{'PASS' if ok else 'FAIL'}] {name}")
        for line in body.splitlines():
            if line.strip().startswith(("[PASS", "[FAIL", "[WARN")) or "===" in line \
                    or line.strip().startswith(("OUTPUT-", "ALL ", "BATCHED", "RESULT-", "***")):
                print(f"    {line.strip()}")

    print("\n" + "=" * 74)
    bad = [n for n, ok in results if not ok]
    for n, ok in results:
        print(f"  [{'PASS' if ok else 'FAIL'}] {n}")
    print(f"\n{len(results) - len(bad)}/{len(results)} gates passed"
          + ("" if not bad else f" — FAILING: {', '.join(bad)}"))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
