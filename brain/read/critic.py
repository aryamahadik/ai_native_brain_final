"""Completeness critic (Phase 6) — bounded grounded coverage repair.

After the bounded survivor set is built, check which anchor ENTITY or priority INTEGRATION
has ZERO representation among the survivors, pull candidates for those gaps via the recall
lenses, and run them through the SAME jury→reduce gate (ml ≥ floor AND consensus AND span) —
so anything the critic adds is fully grounded, never fabricated. Purely ADDITIVE: it can
only surface more grounded evidence, never change a confident answer. The per-round and
total candidate budgets make it safe for a 20–24 GB laptop-scale deployment. Frontier-
fidelity is respected (integration pulls stay within scope ∪ the named tool; entities are
always allowed as cross-tool glue).
"""
from .. import config
from . import jury, reduce as reduce_mod, score, lookup_tools


def coverage_gaps(kg, survivors, scope, int_plan):
    """Anchor entities / priority integrations with no survivor representation."""
    surv_ids = {s["id"] for s in survivors}
    surv_ints = {(kg.get(s["id"]) or {}).get("integration") for s in survivors} - {None}
    gaps = []
    for e in (scope.get("anchors", {}).get("entities") or [])[:8]:
        eid = e.get("id")
        if eid and not ({n for n, _x in kg.neighbors(eid)} & surv_ids):
            gaps.append({"kind": "entity", "id": eid, "label": e.get("label")})
    for p in (int_plan.get("integrations") or [])[:5]:
        ix = p.get("integration")
        if ix and ix not in surv_ints:
            gaps.append({"kind": "integration", "id": ix, "label": ix})
    return gaps


def _gap_candidates(kg, query, gap, scope, exclude):
    """Pull grounded candidates for one gap via the recall lenses (no LLM)."""
    if gap["kind"] == "entity":
        # signals mentioning the uncovered anchor entity (entities are cross-tool glue —
        # always allowed past scope, mirroring frontier fidelity at ppr.py)
        out = [n for n, _e in kg.neighbors(gap["id"]) if kg.is_signal(n) and n not in exclude]
    else:  # integration gap — semantic search restricted to that tool
        r = lookup_tools.search_records(kg, integrations=[gap["id"]], semantic_query=query,
                                        sort="relevance", limit=config.CRITIC_GAP_PULL_K)
        out = [rec["id"] for rec in r["records"] if rec["id"] not in exclude]
    return out[:config.CRITIC_GAP_PULL_K]


def fill_gaps(kg, query, survivors, hyps, ml, scope, int_plan, on_round=None):
    """Loop-until-dry: pull gap candidates → score → prefilter → jury → reduce, keep fresh
    grounded survivors. Returns {added, rounds, gaps_remaining}."""
    seen = {s["id"] for s in survivors}
    added, rounds, dry = [], 0, 0
    # A gap can fan out across up to eight anchors plus five integrations.  Do not
    # multiply that by the per-gap pull cap: one bounded repair pass is enough to
    # test coverage, while a second broad jury would cost latency without improving
    # the evidence standard.
    candidate_budget = max(0, config.CRITIC_MAX_CANDIDATES)
    while rounds < config.CRITIC_MAX_ROUNDS and dry < config.CRITIC_STOP_DRY_ROUNDS:
        rounds += 1
        gaps = coverage_gaps(kg, survivors + added, scope, int_plan)
        if not gaps:
            break
        cand = []
        for g in gaps:
            if len(cand) >= candidate_budget:
                break
            pulled = _gap_candidates(kg, query, g, scope, seen)
            cand.extend(pulled[:max(0, candidate_budget - len(cand))])
        cand = [c for c in dict.fromkeys(cand) if c not in seen]
        if not cand:
            dry += 1
            if on_round:
                on_round(rounds)
            continue
        new_ml = score.score_nodes(query, scope["query_emb"], cand, kg)
        ml.update(new_ml)
        cand = [c for c in cand if new_ml.get(c, 0.0) >= config.JURY_SCORE_FLOOR]
        if not cand:
            dry += 1
            if on_round:
                on_round(rounds)
            continue
        red = reduce_mod.reduce(jury.judge(kg, cand, query, hyps), ml, kg, hyps)
        fresh = [s for s in red["survivors"] if s["id"] not in seen]
        if fresh:
            added.extend(fresh)
            seen.update(s["id"] for s in fresh)
            dry = 0
        else:
            dry += 1
        if on_round:
            on_round(rounds)
    return {"added": added, "rounds": rounds,
            "gaps_remaining": coverage_gaps(kg, survivors + added, scope, int_plan)}
