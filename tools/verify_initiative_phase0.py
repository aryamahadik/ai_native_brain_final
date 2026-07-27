"""Phase 0 gate — the investigation→initiative CONTRACT and the two new belt tools.

Pure: no LLM, no live DB, no network. Run it before shipping any change to
`brain/read/agentic/*` or `brain/read/external_signals.py`.

    python3 -m tools.verify_initiative_phase0

Each gate exists because the corresponding defect ALREADY SHIPPED once and failed silently —
nothing raised, the data was simply absent or wrong downstream.
"""
from __future__ import annotations

import inspect
import json
import re
import sys

FAILS = []
CHECKS = [0]


def check(name, cond, detail=""):
    CHECKS[0] += 1
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  FAIL {name} {detail}")
        FAILS.append(name)


def g1_belt():
    """The belt is 17 tools and the count is consistent in all three places that hardcode it.
    `tools.py` asserts it at import, so a mismatch there crashes the module rather than degrading."""
    print("G1 — tool belt registration")
    from brain.read.agentic import tools, prompt
    check("TOOL_NAMES has 17 entries", len(tools.TOOL_NAMES) == 17, f"got {len(tools.TOOL_NAMES)}")
    for n in ("search_web_signals", "derive_metrics"):
        check(f"{n} in TOOL_NAMES", n in tools.TOOL_NAMES)
        src = inspect.getsource(tools.register_all)
        check(f"{n} has a handler", f"_h_{n}" in src)
        check(f"{n} is registered", f'registry.register(\n        "{n}"' in src or f'"{n}",' in src)
    p = prompt.assemble(None)
    check("prompt says 17-tool belt", "17-tool belt" in p)
    for n in ("search_web_signals", "derive_metrics"):
        check(f"prompt teaches {n}", n in p)


def g2_watchdog_nesting():
    """A tool's watchdog must be >= the budgets it CONTAINS. This codebase has shipped the inverse
    five times, each failing by discarding finished work (CLAUDE.md §0ba/§0bc)."""
    print("G2 — budget nesting")
    from brain.read.agentic import tools
    floor = tools._metric_tool_floor()
    got = tools._TOOL_WATCHDOG_SEC.get("derive_metrics")
    check("derive_metrics watchdog is set", isinstance(got, int) and got > 0, f"got {got!r}")
    check("derive_metrics watchdog >= its derived floor", got >= floor, f"{got} < {floor}")
    fin = tools._TOOL_WATCHDOG_SEC.get("finish_investigation")
    check("finish watchdog still >= synth runway", fin and fin > 400, f"got {fin}")


def g3_spec_shape():
    """Every generated spec must be in metric.py's CANONICAL nested shape.

    THE BUG THIS CATCHES: a flat `{integration, numerator_events}` spec makes `_spec_identity`
    return the SAME identity for every candidate, so the dedup silently collapses the pool to one
    entry per (type, direction) and whole integrations vanish. Nothing raises."""
    print("G3 — metric spec shape + dedup identity")
    from brain.read.agentic import metrics_kernel as mk
    menu = _fake_menu()
    cands = mk.enumerate_pool_candidates(menu)
    check("candidates generated", len(cands) >= 8, f"got {len(cands)}")
    check("both integrations present",
          {c["numerator"]["integration"] for c in cands} == {"stripe", "mixpanel"})
    for c in cands:
        check_shape = ("numerator" in c and isinstance(c["numerator"], dict)
                       and "integration" in c["numerator"] and "events" in c["numerator"])
        if not check_shape:
            check("every spec uses the nested shape", False, json.dumps(c)[:120])
            return
    check("every spec uses the nested shape", True)
    ids = [mk._cid(c) for c in cands]
    check("all candidate ids distinct (no dedup collision)", len(set(ids)) == len(ids),
          f"{len(ids)} specs -> {len(set(ids))} ids")
    check("numerator is a subset of denominator by construction",
          all(set(c["numerator"]["events"]) <= set(c["denominator"]["events"])
              for c in cands if c.get("denominator")))


def g4_determinism():
    """Same menu -> same pool, in the same order. The pool is persisted onto an initiative, so an
    unstable tail would read as phantom drift later."""
    print("G4 — determinism")
    from brain.read.agentic import metrics_kernel as mk
    menu = _fake_menu()
    a = [mk._cid(c) for c in mk.enumerate_pool_candidates(menu)]
    b = [mk._cid(c) for c in mk.enumerate_pool_candidates(menu)]
    check("pool membership+order is reproducible", a == b)
    ir = {k: i for i, k in enumerate(menu)}
    s1 = sorted(mk.enumerate_pool_candidates(menu), key=lambda c: mk._rank_key(c, menu, ir))
    s2 = sorted(mk.enumerate_pool_candidates(menu), key=lambda c: mk._rank_key(c, menu, ir))
    check("rank order is total + reproducible", [mk._cid(x) for x in s1] == [mk._cid(x) for x in s2])
    check("rank_key never raises on any candidate",
          all(isinstance(mk._rank_key(c, menu, ir), tuple) for c in s1))


def g5_compute_chain():
    """The generated specs must actually drive metric.py's real compute/suitability/assemble chain
    — a spec that only LOOKS right is worthless."""
    print("G5 — compute chain interop")
    from brain.read.agentic import metrics_kernel as mk
    M = mk.metric_mod
    menu = _fake_menu()
    cands = mk.enumerate_pool_candidates(menu)
    ir = {k: i for i, k in enumerate(menu)}
    cands.sort(key=lambda c: mk._rank_key(c, menu, ir))
    spec = cands[0]
    comp = M._compute(spec, menu, None)
    check("_compute returns a value", comp is not None and comp.get("value") is not None)
    check("_computed_ok accepts it", M._computed_ok(comp))
    # mixpanel success rate = (33+30) / (33+30+62) = 63/125 = 0.504
    check("computed value is arithmetically right", abs((comp or {}).get("value", 0) - 0.504) < 1e-6,
          f"got {(comp or {}).get('value')}")
    suit = M._suitability(spec, comp, None)
    asm = M._assemble(spec, comp, None, list(menu), suit, mk._cid(spec), "sig")
    check("_assemble produces metric_name key", "metric_name" in asm)
    check("_assemble carries a reproducible recipe",
          bool((asm.get("numerator") or {}).get("recipe")))
    check("_sample_size returns an int (not the raw dict)",
          isinstance(mk._sample_size(spec, menu), int))


def g6_result_contract():
    """The keys the initiative builder reads must be EMITTED by the finish kernel.

    `events` and `subgraph` were read by 14 and 7 call sites respectively and emitted by none —
    so every chat-created initiative silently derived zero events and an empty source mix."""
    print("G6 — result contract")
    from brain.read.agentic import tools
    src = inspect.getsource(tools)
    for key in ('"events"', '"event_signal_ids"', '"graph_chains"', '"metric_pool"',
                '"facts"', '"ref_to_id"', '"ref_meta"', '"external_signals"'):
        check(f"finish kernel emits {key}", f'result[{key}]' in src or f'{key}:' in src)
    check("kernel auto-runs the web scan", "kernel_web_scan" in src)
    check("web ids union into _node_ids", '_ext["_node_ids"] = sorted(set(_prev) | set(_wids))' in src)


def g7_external_cap():
    """The scraped-signal id list must be sized to the CORPUS, not to the rendered quote list.
    At the old `max(max_quotes*4, 60)` a 600-row crawl contributed 60 signals to Identify and
    silently dropped the rest."""
    print("G7 — external signal cap")
    from brain.read import external_signals as es
    src = inspect.getsource(es.external_scan)
    check("_node_ids uses the corpus-scale cap", "node_ids[:_NODE_IDS_MAX]" in src)
    # Match the CODE, not the prose. The comment beside the fix deliberately quotes the OLD
    # expression to explain what changed, so a naive substring check flags its own explanation —
    # a false failure is as bad as a missed one, because it trains you to ignore the gate.
    code_only = "\n".join(ln.split("#", 1)[0] for ln in src.splitlines())
    check("no quote-scale slice remains in code", "max_quotes * 4" not in code_only)
    check("cap is >= 1000", es._NODE_IDS_MAX >= 1000, f"got {es._NODE_IDS_MAX}")
    check("truncation is reported", "node_ids_capped" in src and "node_ids_total" in src)


def g8_scrape_id_stability():
    """A scraped signal's id must be derived, not random, or every pinned scraped reference dies
    on the next rebuild."""
    print("G8 — scraped signal id stability")
    import uuid
    from brain import ingest_scrape
    from brain.stage1_semantic import _SIGNAL_NS
    src = inspect.getsource(ingest_scrape.ingest_signals) if hasattr(ingest_scrape, "ingest_signals") \
        else inspect.getsource(ingest_scrape)
    check("signal_id is uuid5-derived", "uuid.uuid5(_SIGNAL_NS, raw_id)" in src)
    check("no uuid4 signal_id remains", "signal_id = str(uuid.uuid4())" not in src)
    check("namespace is the shared one", ingest_scrape._SIGNAL_NS == _SIGNAL_NS)
    r = "abc-123"
    check("derivation is stable",
          uuid.uuid5(_SIGNAL_NS, r) == uuid.uuid5(_SIGNAL_NS, r))


def g9_index_repair_preserves_unique():
    """The stale-index repair must not silently DOWNGRADE a unique index — ArcadeDB refuses UPSERT
    without one, so the damage would surface far away and much later."""
    print("G9 — index repair preserves uniqueness")
    from brain import schema
    src = inspect.getsource(schema.repair_stale_indexes)
    check("repair reads the unique flag", 'r.get("unique")' in src)
    check("repair recreates with the right kind", 'kind = "UNIQUE" if was_unique else "NOTUNIQUE"' in src)
    check("kg_nodes.node_type is watched", '("kg_nodes", "node_type")' in src)


def g10_build_stamp():
    """A consumer must be able to tell 'the graph was rebuilt' from 'a record changed underneath a
    stable build'. build_id alone is not enough: an ordinary sync retires revisions with no build."""
    print("G10 — build stamp")
    from brain import build_stamp, run_all, run_incremental
    from ingest import engine
    check("ID_SPACE is set", bool(build_stamp.ID_SPACE))
    check("current() returns {} when unknown (never 'unchanged')",
          "return {}" in inspect.getsource(build_stamp.current))
    check("run_all stamps a build", "build_stamp.start_build" in inspect.getsource(run_all.run_all))
    check("run_all closes the build", "build_stamp.finish_build" in inspect.getsource(run_all.run_all))
    check("run_incremental stamps a build",
          "build_stamp.start_build" in inspect.getsource(run_incremental.run_incremental))
    check("sync bumps content_rev", "bump_content_rev" in inspect.getsource(engine))


def g11_real_shapes():
    """FUNCTIONAL checks against the REAL row/return shapes. Every failure below shipped once and
    was invisible: nothing raised, the feature just produced nothing."""
    print("G11 — real shapes (functional)")
    import types
    from brain.read.agentic import probe, metrics_kernel as mk
    from brain.read import metric as M

    # (a) _scope_and_menu returns (integrations, WINDOW, MENU) — unpacking it as (scope, menu,
    #     window) binds the menu to `window`, so `if not menu:` tests the wrong value and the pool
    #     is empty on every run.
    # `derive_pool` is now a thin never-raises wrapper around `_derive_pool`, so the unpack lives
    # in the body — read both so this keeps testing the code that actually runs.
    src = inspect.getsource(mk.derive_pool) + inspect.getsource(mk._derive_pool)
    check("derive_pool unpacks _scope_and_menu in the right order",
          "scope, window, menu = metric_mod._scope_and_menu" in src)

    # The wrapper's promise is load-bearing: `_relevance_terms` was called with the wrong arity,
    # the docstring said "never raises" with no guard, and the whole pool was lost on 100% of runs
    # while the retired post-answer sidecar quietly became the only source of a metric.
    check("derive_pool actually guards (the docstring is not the guard)",
          "try:" in inspect.getsource(mk.derive_pool)
          and "return _derive_pool(ctx)" in inspect.getsource(mk.derive_pool))

    class _Boom:
        query = "x"
        def __getattr__(self, k): raise RuntimeError("exploding ctx")
    _out = mk.derive_pool(_Boom())
    check("a raising ctx yields a receipt, not an exception",
          isinstance(_out, dict) and _out.get("error") and _out.get("candidates") == [])

    # `_relevance_terms(query, focus_terms)` takes TWO arguments — the original call passed one
    # behind a `hasattr` guard, which proves the NAME exists and nothing about the CALL.
    _terms = mk._external_terms(types.SimpleNamespace(
        query="why are checkouts dropping",
        hypotheses=[{"text": "promo validation errors"}]))
    check("_external_terms calls _relevance_terms with both arguments",
          isinstance(_terms, list) and "checkout" in _terms, str(_terms[:6]))

    # (b) _compute returns each side as a DICT; int() on one raises inside a per-candidate
    #     try/except and silently empties the whole pool.
    menu = _fake_menu()
    spec = mk.enumerate_pool_candidates(menu)[0]
    comp = M._compute(spec, menu, None)
    check("_side_count reads the dict, not int()", isinstance(mk._side_count(comp, "denominator"), int))
    check("_side_count returns the real count", mk._side_count(comp, "denominator") > 0,
          str(mk._side_count(comp, "denominator")))

    # (c) _assemble reads spec["metric_name"]; a spec carrying only `name` makes every formula say
    #     the literal "Tracking metric".
    check("specs carry metric_name for _assemble", bool(spec.get("metric_name")))
    asm = M._assemble(spec, comp, None, list(menu), M._suitability(spec, comp, None), "k", "s")
    check("the formula uses the real metric name, not the placeholder",
          "Tracking metric =" not in str(asm.get("formula")), str(asm.get("formula"))[:80])

    # (d) probe.web_signals must read a REAL kg.signals row (normalized_text / structured_fields),
    #     not label/text/fields/embedding — those are all absent and yield blank results.
    kg = types.SimpleNamespace(nodes={}, signals={
        "s1": {"signal_id": "s1", "integration": "web_scrape",
               "normalized_text": "checkout promo code rejected",
               "structured_fields": {"source_domain": "reddit.com"}},
        "s2": {"signal_id": "s2", "integration": "jira", "normalized_text": "internal"},
    })
    w = probe.web_signals(None, kg, "checkout promo")
    check("web_signals sees only web_scrape rows", w["total"] == 1, str(w["total"]))
    check("web_signals returns real text", bool((w["signals"] or [{}])[0].get("text")))
    check("web_signals returns a real domain",
          (w["signals"] or [{}])[0].get("domain") == "reddit.com")

    # (e) an empty pool must not yield a LOCKABLE metric — assigning that over a real one is how a
    #     working metric becomes unlockable.
    from brain.read import metric_alloc as ma
    from initiatives import store
    empty = ma.allocate({"candidates": [], "external_candidates": []},
                        [{"label": "A", "hyp_ids": []}], {})
    check("an empty pool's placeholder is NOT lockable",
          not store._metric_is_lockable(empty[0]["tracking_metric"]))


def _fake_menu():
    return {
        "stripe": {"success_events": [{"value": "succeeded", "count": 53, "dim": "status"}],
                   "failure_events": [{"value": "failed", "count": 17, "dim": "status"}],
                   "neutral_events": [], "success_count": 53, "failure_count": 17,
                   "scope_streams": ["charges"], "scope_ids_used": False,
                   "recipe": {"integrations": ["stripe"]}},
        "mixpanel": {"success_events": [{"value": "Purchase", "count": 33, "dim": "event"},
                                        {"value": "Add to Cart", "count": 30, "dim": "event"}],
                     "failure_events": [{"value": "Checkout Failed", "count": 62, "dim": "event"}],
                     "neutral_events": [], "success_count": 63, "failure_count": 62,
                     "scope_streams": ["events"], "scope_ids_used": False,
                     "recipe": {"integrations": ["mixpanel"]}},
    }


def g14_web_signals_population():
    """`web_signals` must read the scraped population from the DB, not from `kg.signals`.

    `kg.signals` is a `_LazyMap` — demand-loaded, so `.items()` yields only what an earlier step
    hydrated. Iterating it as the corpus returned total=0 on every real run while the graph held 7
    web_scrape signal nodes, and nothing raised: it returned its honest-looking "no web_scrape
    signals in this workspace" note. `LazyKG.signals_for_integration` builds its index the same way
    and is inert for the same reason.
    """
    print("G14 — web_signals reads a real population")
    from brain.read.agentic import probe, lazykg

    raw = inspect.getsource(probe.web_signals)
    # Strip comments before asserting on code. The fix is documented in prose that necessarily
    # names both the old expression and `signals_for_integration`, so a substring test over the raw
    # source fails on its own explanation — the same self-referential trap as the mechanism gate.
    src = "\n".join(re.sub(r"#.*$", "", ln) for ln in raw.split("\n"))
    check("queries kg_nodes for the population", "FROM kg_nodes" in src and "web_scrape" in src)
    check("hydrates through the lazy map (its actual purpose)", "kg.signals.get(" in src)
    check("does not use the equally-inert signals_for_integration",
          "signals_for_integration" not in src)
    check("the population cap is declared in the receipt", "population_capped" in src)
    check("the cap is a knob", isinstance(probe.WEB_SIGNALS_MAX_POP, int))
    check("the DB pass is primary (it labels its source)", '"source"] = "db"' in src)
    # The graph pass must remain a FALLBACK, never the primary read — that ordering IS the fix.
    check("the graph pass runs only when the DB pass produced nothing",
          src.index("FROM kg_nodes") < src.index('getattr(kg, "signals"'))

    # Prove the lazy map really does behave that way, so this gate keeps testing the real reason.
    lm = lazykg._LazyMap(lambda k: {"integration": "web_scrape"})
    check("_LazyMap.items() is empty before anything is hydrated", list(lm.items()) == [])
    lm.get("x")
    check("_LazyMap.items() only ever shows what was hydrated", [k for k, _ in lm.items()] == ["x"])


def g15_kernel_web_scan_is_gated():
    """The kernel's web-signal union feeds `_node_ids`, the ONLY channel by which a scraped signal
    reaches an initiative's clustering substrate — so it MUST pass the same relevance gate
    `external_scan` uses, and must fail CLOSED.

    Measured: a WHOOP wrist-sensor crawl against "why are checkouts dropping" — external_scan
    correctly said skipped=off_topic and this block then overrode it with present=True and the raw
    ids. It was harmless only while the scan was silently returning nothing.
    """
    print("G15 — the kernel web scan is relevance-gated")
    from brain.read.agentic import tools as T
    from brain.read import external_signals as es

    src = inspect.getsource(T.register_all) if hasattr(T, "register_all") else inspect.getsource(T)
    check("the union is gated by relevant_rows", "relevant_rows(" in src)
    check("it fails CLOSED when the gate is unusable", "admitting nothing" in src)
    check("total reports what was ADMITTED, not the corpus size",
          'len(_ext["_node_ids"])' in src)
    check("the receipt separates corpus size from admitted count",
          '"corpus_total"' in src and '"admitted"' in src)

    # The gate itself must actually discriminate — on real terms, not a stub.
    rows = [{"signal_id": "a", "text": "checkout failed with a declined card", "fields": {}},
            {"signal_id": "b", "text": "checkout conversion dropped after the release", "fields": {}},
            {"signal_id": "c", "text": "the wrist strap slips down during workouts", "fields": {}},
            {"signal_id": "d", "text": "promo code rejected at checkout", "fields": {}}]
    keep = {r["signal_id"] for r in es.relevant_rows(rows, "why are checkouts dropping", [])}
    check("on-topic rows are admitted", {"a", "b", "d"} <= keep, str(sorted(keep)))
    check("the off-topic row is dropped", "c" not in keep, str(sorted(keep)))
    check("no query terms => nothing to filter on => all rows pass",
          len(es.relevant_rows(rows, "", [])) == len(rows))


def g12_replay_cache():
    """The `_count_replay` memo must be OUTPUT-IDENTICAL, workspace-keyed, and bounded.

    `classify_events` depends only on (integration, streams, window); `values` is applied
    afterwards as pure arithmetic. Deriving a pool called it twice per candidate — a MEASURED
    120.8s for 20 scans that returned 2 distinct results, sitting in front of the answer. A
    cache is only safe if it cannot answer one workspace's question with another's data.
    """
    from brain.read import metric as M

    # (a) the key separates workspaces — the tenant boundary is a contextvar, not a row filter
    import os as _os
    _old = _os.environ.get("BRAIN_DB")
    try:
        _os.environ["BRAIN_DB"] = "ws_a_kg"
        k_a = M._replay_cache_key("stripe", ["charges"], {"after": "2026-01-01"})
        _os.environ["BRAIN_DB"] = "ws_b_kg"
        k_b = M._replay_cache_key("stripe", ["charges"], {"after": "2026-01-01"})
    finally:
        if _old is None:
            _os.environ.pop("BRAIN_DB", None)
        else:
            _os.environ["BRAIN_DB"] = _old
    check("replay cache key separates workspaces", k_a != k_b)

    # (b) the key ignores `values` (they are arithmetic) but respects streams + window
    base = M._replay_cache_key("stripe", ["charges"], {"after": "2026-01-01"})
    check("key respects streams", base != M._replay_cache_key("stripe", ["refunds"], {"after": "2026-01-01"}))
    check("key respects window", base != M._replay_cache_key("stripe", ["charges"], {"after": "2026-06-01"}))
    check("key is order-insensitive on streams",
          M._replay_cache_key("s", ["a", "b"], {}) == M._replay_cache_key("s", ["b", "a"], {}))

    # (c) OUTPUT IDENTITY + the call collapse, against a stub that counts scans
    calls = [0]
    real = M.et.classify_events
    M.et.classify_events = lambda *a, **k: (
        calls.__setitem__(0, calls[0] + 1) or
        {"buckets": {"success": [{"value": "paid", "count": 7}],
                     "failure": [{"value": "failed", "count": 3}],
                     "neutral": []}})
    try:
        M._REPLAY_CACHE.clear()
        a1 = M._count_replay("stripe", ["charges"], ["paid"], {})
        a2 = M._count_replay("stripe", ["charges"], ["failed"], {})
        a3 = M._count_replay("stripe", ["charges"], ["paid", "failed"], {})
        check("memo collapses same-filter scans", calls[0] == 1, f"{calls[0]} scan(s)")
        check("per-value arithmetic still differs per call",
              (a1["count"], a2["count"], a3["count"]) == (7, 3, 10),
              str((a1["count"], a2["count"], a3["count"])))
        # a cache HIT must not reference `oc` — that was a NameError waiting for the second call
        check("cache hit reports capped without touching the raw response",
              a2.get("capped") is False and a3.get("capped") is False)
        M._REPLAY_CACHE.clear()
        calls[0] = 0
        b1 = M._count_replay("stripe", ["charges"], ["paid"], {})
        check("uncached and cached results are identical", a1 == b1)
    finally:
        M.et.classify_events = real
        M._REPLAY_CACHE.clear()

    check("cache is bounded", isinstance(M._REPLAY_CACHE_MAX, int) and M._REPLAY_CACHE_MAX > 0)


def g13_naming_is_bounded():
    """Naming has a deterministic fallback, so it must never be able to hold up the answer.

    `NAME_TIMEOUT` is PER-ATTEMPT and `complete()` walks a 3-model chain with retries — MEASURED
    ~190s spent on cosmetic labels in front of the user's answer. Same nesting rule as everywhere
    else in this system: when two limits govern one operation, the outer one must contain it.
    """
    import time as _t
    import types
    from brain.read.agentic import metrics_kernel as mk
    check("a total naming budget exists", isinstance(mk.NAME_TOTAL_BUDGET_SEC, float))
    check("the total budget contains at least one attempt",
          mk.NAME_TOTAL_BUDGET_SEC >= mk.NAME_TIMEOUT,
          f"budget={mk.NAME_TOTAL_BUDGET_SEC} attempt={mk.NAME_TIMEOUT}")

    # overrunning returns {} (deterministic names) instead of raising or blocking
    _orig = mk._name_and_rank
    mk._name_and_rank = lambda *a, **k: _t.sleep(30)
    try:
        t0 = _t.time()
        out = mk._named_within_deadline(types.SimpleNamespace(query="q", root_cause_hint=""), [], 1.0)
        dt = _t.time() - t0
    finally:
        mk._name_and_rank = _orig
    check("naming overrun degrades to deterministic names", out == {})
    check("naming overrun does not block past its budget", dt < 5.0, f"{dt:.1f}s")

    # reasoning is explicitly OFF for this call — the product pin raises everything else to max
    src = inspect.getsource(mk._name_and_rank)
    check("naming asks for reasoning_effort=none", 'reasoning_effort="none"' in src)
    check("naming passes the user turn as a string, not a messages list",
          "[{\"role\": \"system\"" not in src and "system=_NAME_SYSTEM" in src)


def main():
    print("=" * 72)
    print("Phase 0 verification — investigation contract + web/metric tools")
    print("=" * 72)
    for fn in (g1_belt, g2_watchdog_nesting, g3_spec_shape, g4_determinism, g5_compute_chain,
               g6_result_contract, g7_external_cap, g8_scrape_id_stability,
               g9_index_repair_preserves_unique, g10_build_stamp, g11_real_shapes,
               g12_replay_cache, g13_naming_is_bounded, g14_web_signals_population,
               g15_kernel_web_scan_is_gated):
        try:
            fn()
        except Exception as e:                                        # noqa: BLE001
            FAILS.append(f"{fn.__name__} raised")
            print(f"  FAIL {fn.__name__} raised {type(e).__name__}: {e}")
    print("=" * 72)
    print(f"{CHECKS[0]} checks, {len(FAILS)} failed")
    if FAILS:
        for f in FAILS:
            print("   -", f)
        return 1
    print("ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
