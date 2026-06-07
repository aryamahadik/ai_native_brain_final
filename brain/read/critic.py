"""Completeness critic (Phase 6) — flag-gated coverage loop (config.READ_CRITIC, default off).

After the bounded survivor set is built, check which anchor ENTITY or priority INTEGRATION
has ZERO representation among the survivors, pull candidates for those gaps via the recall
lenses, and run them through the SAME jury→reduce gate (ml ≥ floor AND consensus AND span) —
so anything the critic adds is fully grounded, never fabricated. Loop until K consecutive
rounds add nothing new (loop-until-dry). Purely ADDITIVE: it can only surface more grounded
evidence, never change a confident answer. Frontier-fidelity respected (integration pulls
stay within scope ∪ the named tool; entities are always allowed as cross-tool glue).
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


def _subq_embs(scope):
    """Embed the sub-questions once (cached on scope). Cheap — the embedder is already loaded
    by R2/R3 scope. Returns a list aligned with scope['sub_questions'] (or [] on failure)."""
    cached = scope.get("_subq_embs")
    if cached is not None:
        return cached
    subs = scope.get("sub_questions") or []
    embs = []
    if subs:
        try:
            from .. import embedder
            embs = list(embedder.embed(subs))
        except Exception:
            embs = []
    scope["_subq_embs"] = embs
    return embs


def subquestion_gaps(kg, survivors, scope):
    """Phase 6 — sub-questions with NO grounded survivor addressing them (best survivor cosine
    < floor): the angles the answer would otherwise SKIP (anti-overfit to the easy ones). The
    gap carries its embedding for the candidate pull (stripped before it leaves the loop)."""
    subs = scope.get("sub_questions") or []
    embs = _subq_embs(scope)
    if not subs or len(embs) != len(subs):
        return []
    surv_ids = [s["id"] for s in survivors]
    gaps = []
    for i, (q, e) in enumerate(zip(subs, embs)):
        best = 0.0
        for sid in surv_ids:
            c = kg.cosine_to(e, sid) or 0.0
            if c > best:
                best = c
        if best < config.SUBQ_COVERAGE_COSINE:
            gaps.append({"kind": "subquestion", "id": f"subq{i}", "label": q,
                         "emb": e, "best": round(best, 3)})
    return gaps


def _gap_candidates(kg, query, gap, scope, exclude):
    """Pull grounded candidates for one gap via the recall lenses (no LLM)."""
    if gap["kind"] == "entity":
        # signals mentioning the uncovered anchor entity (entities are cross-tool glue —
        # always allowed past scope, mirroring frontier fidelity at ppr.py)
        out = [n for n, _e in kg.neighbors(gap["id"]) if kg.is_signal(n) and n not in exclude]
    elif gap["kind"] == "subquestion":
        # semantic search for the unanswered sub-question, RESTRICTED to the entered scope
        # (frontier fidelity — re-query can't drift out of the topics) and the coverage floor.
        restrict = set(scope.get("scope_signal_ids") or []) or None
        ranked = kg.topk_signals(gap["emb"], k=config.SUBQ_GAP_TOPK, restrict=restrict)
        out = [sid for sid, c in ranked
               if c >= config.SUBQ_COVERAGE_COSINE and sid not in exclude]
    else:  # integration gap — semantic search restricted to that tool
        r = lookup_tools.search_records(kg, integrations=[gap["id"]], semantic_query=query,
                                        sort="relevance", limit=config.CRITIC_GAP_PULL_K)
        out = [rec["id"] for rec in r["records"] if rec["id"] not in exclude]
    return out[:config.CRITIC_GAP_PULL_K]


def _all_gaps(kg, survivors, scope, int_plan):
    """Entity + priority-integration gaps, PLUS (Phase 6) per-sub-question gaps when adaptive
    re-query is on."""
    gaps = coverage_gaps(kg, survivors, scope, int_plan)
    if config.ADAPTIVE_REQUERY:
        gaps += subquestion_gaps(kg, survivors, scope)
    return gaps


def _clean_gap(g):
    """Strip the (numpy) embedding so a gap is JSON-safe for the SSE stream / frontend."""
    return {k: v for k, v in g.items() if k != "emb"}


def fill_gaps(kg, query, survivors, hyps, ml, scope, int_plan, on_round=None):
    """Loop-until-dry: pull gap candidates (uncovered entity/integration + unanswered
    sub-question) → score → prefilter → jury → reduce, keep fresh grounded survivors.
    Anti-overfit: bounded rounds + stop-when-dry. Returns {added, rounds, gaps_remaining}."""
    seen = {s["id"] for s in survivors}
    added, rounds, dry = [], 0, 0
    while rounds < config.CRITIC_MAX_ROUNDS and dry < config.CRITIC_STOP_DRY_ROUNDS:
        rounds += 1
        gaps = _all_gaps(kg, survivors + added, scope, int_plan)
        if not gaps:
            break
        cand = []
        for g in gaps:
            cand.extend(_gap_candidates(kg, query, g, scope, seen))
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
    remaining = [_clean_gap(g) for g in _all_gaps(kg, survivors + added, scope, int_plan)]
    return {"added": added, "rounds": rounds, "gaps_remaining": remaining,
            "subquestion_gaps": [g for g in remaining if g.get("kind") == "subquestion"]}
