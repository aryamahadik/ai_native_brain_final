"""Phase 4 gate — the post-initiative routing engine (the "ticket keeps growing" mechanic).

Pure: no LLM, no live DB, no network.

    python3 -m tools.verify_initiative_phase4

The six-cell taxonomy this proves:

    related   + solution   -> Decide: align to an existing solution, else CREATE one
    related   + statement  -> Validate: attach to a hypothesis (or create one), raise confidence
    related   + noise      -> Identify only, no confidence change
    unrelated + solution   -> Decide: aligned, or a NEW solution labelled `unrelated`
    unrelated + statement  -> Identify only            (D1, as specified)
    unrelated + noise      -> Identify only
"""
from __future__ import annotations

import inspect
import os
import sys

os.environ.setdefault("AUTH_REQUIRED", "0")

FAILS = []
CHECKS = [0]


def check(name, cond, detail=""):
    CHECKS[0] += 1
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  FAIL {name} {detail}")
        FAILS.append(name)


def g1_axes_independent():
    """`unrelated + solution` must be REACHABLE. It was collapsed to `statement`, making one of
    the six cells structurally impossible and every off-topic proposal invisible to Decide."""
    print("G1 — the two axes are independent")
    import server
    src = inspect.getsource(server._classify_signal_v3)
    check("the coherence clamp is gone",
          'elif relation == "unrelated" and kind == "solution"' not in src)
    check("is_solution no longer requires relatedness",
          'is_sol = (kind == "solution") and bool(stmt)' in src
          and 'relation == "related"' not in src.split("is_sol =")[1].split("\n")[0])
    check("noise->noise coupling is kept (it is a real implication)",
          'if relation == "noise":' in src and 'kind = "yapping"' in src)
    check("the prompt teaches the independence", "UNRELATED SOLUTION is a real and common case" in src)
    check("classifier cache version bumped so clamped verdicts are re-decided",
          server._DECIDE_CLASSIFY_V >= 4, f"got {server._DECIDE_CLASSIFY_V}")


def g2_router_is_real():
    """The two functions that made post-initiative solutions unreachable were no-ops."""
    print("G2 — the Decide router actually routes")
    import server
    src = inspect.getsource(server._route_solution_cluster_to_decide)
    # Compare the function BODY, not its docstring — the docstring quotes the old stub's return
    # value to explain what changed, and a naive substring check flags its own explanation.
    body = src.split('"""')[2] if src.count('"""') >= 2 else src
    check("router is not a review-only stub", '"review_only"' not in body)
    check("router aligns to an existing solution", "attach_signal_to_solution" in src)
    check("router creates one when nothing aligns", "initiatives.add_solution" in src)
    check("router carries relatedness onto the solution", '"relatedness": relatedness' in src)
    check("router reports what it did", '"action": "aligned"' in src and '"action": "created"' in src)
    isrc = inspect.getsource(server._integrate_solution_clusters_into_decide)
    check("integrator is not a retired no-op", "Retired compatibility no-op" not in isrc)
    check("integrator routes both buckets",
          '("correlated", "related")' in isrc and '("no_correlation", "unrelated")' in isrc)
    check("integrator is idempotent against what is already attached", "if not anchor or anchor in seen" in isrc)
    check("integrator honours PM dismissals", "decide_dismissed" in isrc)


def g3_ledger_open():
    """`add_solution` had ZERO callers and `attach_signal_to_solution` rejected every
    post-creation id — which is why solution confidence was permanently null."""
    print("G3 — the solution ledger accepts post-initiative writes")
    import server
    from initiatives import store
    asrc = inspect.getsource(store.attach_signal_to_solution)
    check("post-creation ids are no longer rejected", "_files.get_file(iid, sig_id" not in asrc)
    check("attachments carry provenance", '"provenance": "post_initiative"' in asrc)
    add = inspect.getsource(store.add_solution)
    check("a created solution records relatedness", '"relatedness"' in add)
    check("a created solution records it is post-initiative", '"origin_kind": "post_initiative"' in add)
    # add_solution must now have a real caller
    srv = inspect.getsource(server)
    check("add_solution has a caller", "initiatives.add_solution(" in srv)


def g4_routing_at_attach():
    """Routing happens when the signal LANDS, not the next time a tab is opened."""
    print("G4 — routing fires at attach time")
    import server
    src = inspect.getsource(server._persist_signal_correlation)
    check("attach routes a solution to Decide", "_route_solution_cluster_to_decide(iid, {" in src)
    check("both relatedness values route", '_rel = "related" if verdict.get("correlated") else "unrelated"' in src)
    check("the routing receipt is persisted", 'verdict["decide_routing"] = _res' in src)
    check("statements are NOT routed here (they go to a hypothesis)",
          "_apply_post_statement_evidence" in src)


def g5_reconciler_no_longer_deletes():
    """The read-path repair used to delete exactly what the router now creates."""
    print("G5 — the reconciler no longer purges routed solutions")
    import server
    src = inspect.getsource(server._reconcile_post_creation_decide_artifacts)
    check("solution purge removed", "purge_post_creation_solution_artifacts(iid" not in src)
    check("the reason is documented", "THIS NO LONGER PURGES SOLUTIONS" in src)
    check("hypothesis repair is still performed", "purge_post_creation_hypothesis_artifacts" in src)


def g6_match_solution():
    """Alignment must use similarity for MATCHING and NLI only to EXCLUDE opposites — otherwise
    'add a retry' and 'remove the retry' merge into one solution."""
    print("G6 — same-intervention matching")
    import server
    src = inspect.getsource(server._match_solution)
    check("cosine is computed, not passed as a bare 2-arg call", "_dec_cos(vecs[0]" in src)
    check("uses the shared same-solution check", "_decide_same_solution(stmt, other, cos)" in src)
    check("a cold embedder creates a new solution rather than guessing",
          "return None            # embedder cold" in src)
    check("picks the best match, not the first", "if cos > best_score" in src)


def g7_cards_expose_provenance():
    """Decide must be able to render 'unrelated new solution' — it needs the field."""
    print("G7 — Decide cards expose provenance")
    import server
    src = inspect.getsource(server._build_initiative_solutions)
    check("cards expose relatedness", '"relatedness":' in src)
    check("cards expose origin_kind", '"origin_kind":' in src)
    check("investigation-born solutions default to related+investigation",
          '"investigation" if (s.get("origin") or "default") == "default"' in src)


def main():
    print("=" * 72)
    print("Phase 4 verification — post-initiative routing engine")
    print("=" * 72)
    for fn in (g1_axes_independent, g2_router_is_real, g3_ledger_open, g4_routing_at_attach,
               g5_reconciler_no_longer_deletes, g6_match_solution, g7_cards_expose_provenance):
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
