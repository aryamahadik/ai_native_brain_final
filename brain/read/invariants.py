"""invariants.py — structural-invariant assertions for Traversal V2 (Phase 0, foundation).

The redesign's core safety guarantee — "the AI never SELECTS a node; ML does" — is made a
CHECKABLE property here, alongside no-fabricated-nodes, plan-grounding, and coverage asserts.

Every check is a NO-OP unless config.READ_TEST_MODE is on (production has zero overhead;
eval/CI turns it on). A check NEVER changes outputs — it only raises InvariantError when an
invariant is violated. These helpers are shipped now as the foundation so every later V2
stage (Phase 1+) asserts against them from day one; today nothing calls them at runtime
(TRAVERSAL_V2=0), but `python3 -m brain.read.invariants` self-tests them.
"""
from .. import config


class InvariantError(AssertionError):
    """A Traversal-V2 structural invariant was violated (only raised under TEST_MODE)."""


def enabled():
    return bool(getattr(config, "READ_TEST_MODE", False))


def check(cond, msg, **ctx):
    """Assert `cond` only when TEST_MODE is on. Returns bool(cond) either way."""
    if enabled() and not cond:
        detail = " | " + ", ".join(f"{k}={v}" for k, v in ctx.items()) if ctx else ""
        raise InvariantError(msg + detail)
    return bool(cond)


def assert_ml_only_selection(survivor_ids, candidate_ids, stage="reduce"):
    """THE guarantee: every survivor came from the ML-gathered candidate pool — the LLM
    never injected a node. `all(survivor ∈ pool)`."""
    if not enabled():
        return True
    pool = set(candidate_ids or [])
    leaked = [s for s in (survivor_ids or []) if s not in pool]
    return check(not leaked,
                 f"[{stage}] {len(leaked)} survivor(s) not in the ML candidate pool — "
                 "a node was selected outside ML",
                 leaked=leaked[:8])


def assert_nodes_exist(node_ids, kg, where="result"):
    """No fabricated node_ids — every referenced node exists in the loaded KG."""
    if not enabled():
        return True
    have = getattr(kg, "nodes", {}) or {}
    missing = [n for n in (node_ids or []) if n not in have]
    return check(not missing,
                 f"[{where}] {len(missing)} referenced node_id(s) are not in the KG",
                 missing=missing[:8])


def assert_program_grounded(program, menu, where="verify"):
    """Post-condition of the P4 firewall: every edge family a verified TraversalProgram
    names is live in the menu (REL_* allowed). Phase 2 calls this; defined now so the
    contract exists from the start. Lenient on non-edge tokens (full check lands in P4)."""
    if not enabled() or not program or not menu:
        return True
    live = set(menu.get("edge_families", {}) or {})
    pseudo = {"SEED"}   # non-edge gather primitives (integration seed) — not graph edges
    bad = []
    for cl in (program.get("clauses") or []):
        for tok in str(cl.get("via") or "").replace("|", " ").split():
            fam = tok.split("->")[0].split("*")[0].strip().lstrip("<-")
            if (fam and fam.isupper() and fam not in live and fam not in pseudo
                    and not fam.startswith("REL_")):
                bad.append(fam)
    return check(not bad, f"[{where}] program names dead edge families", bad=sorted(set(bad))[:8])


def assert_coverage(ledger, where="coverage"):
    """Coverage ledger has no SILENT gap: any uncovered required source/pivot must be
    recorded in `ledger.gaps` (visible), never dropped quietly. Phase 1 calls this."""
    if not enabled() or not ledger:
        return True
    gaps = ledger.get("gaps") if isinstance(ledger, dict) else getattr(ledger, "gaps", None)
    # The invariant is structural: a ledger exists and its `gaps` field is a list (a
    # missing `gaps` key means a coverage gap could go unrecorded).
    return check(isinstance(gaps, list),
                 f"[{where}] coverage ledger missing an explicit `gaps` list (a gap could go silent)")


def _selftest():
    """Exercise the invariants under TEST_MODE (call: python3 -m brain.read.invariants)."""
    import os
    os.environ["READ_TEST_MODE"] = "1"
    # reload the flag (config read it at import; force the check to see TEST_MODE on)
    config.READ_TEST_MODE = True

    class _KG:
        nodes = {"a": {}, "b": {}}

    ok = []
    ok.append(("ml_only pass", assert_ml_only_selection(["a", "b"], ["a", "b", "c"])))
    try:
        assert_ml_only_selection(["a", "z"], ["a", "b"]); ok.append(("ml_only catch", False))
    except InvariantError:
        ok.append(("ml_only catch", True))
    ok.append(("nodes_exist pass", assert_nodes_exist(["a"], _KG())))
    try:
        assert_nodes_exist(["a", "zzz"], _KG()); ok.append(("nodes_exist catch", False))
    except InvariantError:
        ok.append(("nodes_exist catch", True))
    ok.append(("program_grounded pass",
               assert_program_grounded({"clauses": [{"via": "MENTIONS->x | REL_has_event->y"}]},
                                       {"edge_families": {"MENTIONS": 1}})))
    try:
        assert_program_grounded({"clauses": [{"via": "REFERENCES->x"}]},
                                {"edge_families": {"MENTIONS": 1}}); ok.append(("program catch", False))
    except InvariantError:
        ok.append(("program catch", True))
    ok.append(("coverage pass", assert_coverage({"gaps": []})))
    try:
        assert_coverage({"diversity_ok": True}); ok.append(("coverage catch", False))
    except InvariantError:
        ok.append(("coverage catch", True))

    passed = sum(1 for _, v in ok if v)
    for name, v in ok:
        print(f"  {'PASS' if v else 'FAIL'}  {name}")
    print(f"\n{passed}/{len(ok)} invariant self-tests passed.")
    return passed == len(ok)


if __name__ == "__main__":
    import sys
    sys.exit(0 if _selftest() else 1)
