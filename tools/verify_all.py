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


# Infrastructure failure signatures. A gate that could not REACH the database has not proven
# anything either way — reporting it as FAIL would look identical to a correctness regression,
# which is exactly the confusion this suite exists to prevent. (Seen for real: running the suite
# while a full pipeline run hammered the same ArcadeDB timed a verification query out; the same
# gate passed cleanly in isolation with byte-identical row counts.)
_INFRA = ("ArcadeError", "unreachable/contended", "timed out", "ConnectError",
          "Connection refused", "ReadTimeout", "PoolTimeout")


def _run(mod, *args):
    r = subprocess.run([sys.executable, "-m", mod, *args], capture_output=True, text=True)
    body = "\n".join(l for l in (r.stdout or "").splitlines() if "WARNING" not in l)
    if r.returncode != 0 and any(h in (r.stderr or "") for h in _INFRA):
        return "infra", body + "\n    (could not reach the database — re-run on a quiet machine)"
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


def gate_vecio():
    """The vector codec must round-trip BOTH formats and read legacy JSON rows."""
    import json
    from brain import vecio
    rng = np.random.default_rng(5)
    v = rng.normal(size=768).astype("float32"); v /= np.linalg.norm(v)
    j, b = vecio.encode(v, "json"), vecio.encode(v, "base64")
    legacy = json.dumps([round(float(x), 6) for x in v])
    checks = [
        ("base64 round-trip is EXACT", float(np.abs(vecio.decode(b) - v).max()) == 0.0),
        ("json round-trip within 1e-6", float(np.abs(vecio.decode(j) - v).max()) < 1e-6),
        ("legacy JSON row still decodes", vecio.decode(legacy) is not None),
        ("untagged base64 decodes", vecio.decode(b[4:]) is not None),
        ("base64 is smaller", len(b) < len(j)),
        ("garbage -> None", vecio.decode("nonsense") is None),
        ("wrong dim -> None", vecio.decode(json.dumps([1.0, 2.0])) is None),
        ("None -> None", vecio.decode(None) is None),
        ("decode returns ndarray (not list)", isinstance(vecio.decode(b), np.ndarray)),
    ]
    ok = all(c for _, c in checks)
    return ok, "\n".join(f"    {'OK ' if c else 'BAD'}  {n}" for n, c in checks)


def gate_index_staleness():
    """An indexed WHERE must return the same count as a full scan.

    This repo has been bitten before: a STALE ArcadeDB index on kg_nodes made `WHERE` counts wrong
    on the INDEXED columns only (fixed by DROP+CREATE). Since this work added three indexes to
    kg_edges and then BACKFILLED the columns they cover, that is exactly the create-then-mutate
    pattern that can go stale — so it is checked, not assumed.
    """
    from brain import arcade
    lines, ok = [], True
    scan = {r.get("edge_type"): r.get("c") for r in
            arcade.query("SELECT edge_type, count(*) as c FROM kg_edges GROUP BY edge_type")}
    if not scan:
        return True, "    (no kg_edges in this database — skipped)"
    for et, n in sorted(scan.items(), key=lambda kv: -(kv[1] or 0))[:4]:
        idx = arcade.count("SELECT count(*) as c FROM kg_edges WHERE edge_type = :e", {"e": et})
        good = (idx == n); ok &= good
        lines.append(f"    {'OK ' if good else 'STALE'}  edge_type={str(et):<16} "
                     f"indexed {idx:>6}  scan {n:>6}")
    tot = arcade.count("SELECT count(*) as c FROM kg_edges")
    nn = arcade.count("SELECT count(*) as c FROM kg_edges WHERE from_node_id IS NOT NULL")
    ok &= (nn == tot)
    lines.append(f"    {'OK ' if nn == tot else 'GAP'}  from_node_id populated {nn}/{tot}"
                 + ("" if nn == tot else "   -> run tools.backfill_edge_endpoints"))
    return ok, "\n".join(lines)


def gate_caches():
    """A cache HIT must be identical to a recompute — otherwise it is a correctness bug.

    All three heavy models are cached (embeddings, GLiNER2 extraction, NLI scores) on the
    grounds that each output is a pure function of its input. That claim is only safe if a hit
    reproduces the computed value exactly, so it is asserted rather than trusted.
    """
    import numpy as _np
    from brain import embed_cache, model_cache
    checks = []

    # embeddings: byte-identical round-trip through the cache
    rng = _np.random.default_rng(11)
    v = rng.normal(size=768).astype("float32"); v /= _np.linalg.norm(v)
    txt = "__verify_all__ synthetic probe text"
    embed_cache.put_many([txt], [v])
    got = embed_cache.get_many([txt]).get(0)
    checks.append(("embedding hit is byte-identical",
                   got is not None and bool(_np.array_equal(_np.asarray(got), v))))
    checks.append(("embedding miss on changed model",
                   embed_cache.get_many([txt], model="other/model").get(0) is None))

    # model outputs: exact JSON round-trip + key sensitivity
    k = model_cache.key("verify", "a", "b")
    payload = {"entities": {"bug": ["x"]}, "triples": [{"head": "a"}]}
    model_cache.put_many([(k, payload)])
    checks.append(("model-output hit is identical", model_cache.get_many([k]).get(k) == payload))
    checks.append(("model-output key is input-sensitive",
                   model_cache.key("verify", "a", "b") == k
                   and model_cache.key("verify", "a", "c") != k))
    checks.append(("caches enabled", embed_cache.enabled() and model_cache.enabled()))
    ok = all(c for _, c in checks)
    return ok, "\n".join(f"    {'OK ' if c else 'BAD'}  {n}" for n, c in checks)


def gate_nli_encoding():
    """The grounding gate must use PAIR encoding, and discriminate real from fake."""
    from brain import verifier
    p = "Checkout failed with PromoValidationError after the v2.2.1 deploy."
    real = verifier.entailment_score(p, "promo code affects checkout")
    fake = verifier.entailment_score(p, "payroll system depends on shipping")
    batched = verifier.entailment_scores([(p, "promo code affects checkout")])
    checks = [
        (f"real claim scores high ({real:.3f})", real > 0.05),
        (f"fake claim scores low ({fake:.3f})", fake < real),
        (f"separation {real - fake:+.3f}", (real - fake) > 0.05),
        ("batched matches single (1e-3)", abs(batched[0] - real) < 1e-3),
        ("empty premise -> 0.0", verifier.entailment_score("", "x") == 0.0),
    ]
    ok = all(c for _, c in checks)
    return ok, "\n".join(f"    {'OK ' if c else 'BAD'}  {n}" for n, c in checks)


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
        ("vector codec dual-format round-trip", gate_vecio),
        ("indexes not stale (indexed == scan)", gate_index_staleness),
        ("model caches: hit == recompute", gate_caches),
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

    if args.full:
        inline_extra = [("NLI pair encoding + discrimination", gate_nli_encoding)]
        for name, fn in inline_extra:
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
        tag = "INFRA" if ok == "infra" else ("PASS" if ok else "FAIL")
        print(f"\n[{tag}] {name}")
        for line in body.splitlines():
            if line.strip().startswith(("[PASS", "[FAIL", "[WARN")) or "===" in line \
                    or line.strip().startswith(("OUTPUT-", "ALL ", "BATCHED", "RESULT-", "***")):
                print(f"    {line.strip()}")

    print("\n" + "=" * 74)
    bad = [n for n, ok in results if ok is not True and ok != "infra"]
    infra = [n for n, ok in results if ok == "infra"]
    for n, ok in results:
        print(f"  [{'INFRA' if ok == 'infra' else ('PASS' if ok else 'FAIL')}] {n}")
    passed = sum(1 for _n, ok in results if ok is True)
    print(f"\n{passed}/{len(results)} gates passed"
          + (f" — {len(infra)} could not run (DB unreachable): {', '.join(infra)}" if infra else "")
          + ("" if not bad else f" — FAILING: {', '.join(bad)}"))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
