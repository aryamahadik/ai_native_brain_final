"""R4/R6 — Recall by Personalized PageRank, and the consensus frontier.

R4 RECALL — for each sub-question independently, run Personalized PageRank from that
sub-question's anchor seeds over the trust-weighted data graph (hub-penalty already
baked into edge weights in graph.py). PPR proposes candidates by STRUCTURE — who's
connected to the seeds — in one cheap deterministic pass (no LLM). Per-sub-question
rankings are merged (a node relevant to several sub-questions floats up) into a single
~200-node candidate pool.

This is the proven cheap-execution layer (HippoRAG 2). Its known weakness — ~50% of
its failures come from this step ranking by connectivity, blind to meaning — is exactly
what the Node-Jury (R5) fixes next.

R6 FRONTIER — after the jury filters, expand from the SURVIVORS along their edges
(weighted by each survivor's relevance × edge trust), optionally nudged toward where
the jurors' `suggest_next` hints point (consensus, not one greedy walker). The new
frontier nodes seed the next PPR wave. Escapes local optima; recovers nodes the first
recall missed.

Everything here is deterministic given the graph + seeds.
"""
import numpy as np

from .. import config, embedder
from . import graph


def run_ppr(kg, seeds, top_n):
    """Personalized PageRank from `seeds` (node→weight). Returns [(node_id, score)]."""
    import networkx as nx
    G = kg.g
    pers = {n: float(w) for n, w in (seeds or {}).items() if n in G and w and w > 0}
    if not pers or sum(pers.values()) <= 0:
        # no usable seeds in the data graph → degrade to the seeds themselves
        return sorted(((n, float(w)) for n, w in (seeds or {}).items() if w),
                      key=lambda x: -x[1])[:top_n]
    try:
        pr = nx.pagerank(G, alpha=config.PPR_ALPHA, personalization=pers,
                         weight="weight", max_iter=300, tol=1.0e-7)
    except nx.PowerIterationFailedConvergence:
        return sorted(pers.items(), key=lambda x: -x[1])[:top_n]
    return sorted(pr.items(), key=lambda x: -x[1])[:top_n]


def ppr_recall(kg, scope, top_n=None):
    """Run PPR per sub-question and merge into one candidate pool.

    Returns (pool, per_subq_top) where pool = [(node_id, merged_score)] of length
    ≤ top_n, and per_subq_top is a small per-sub-question preview for observability."""
    top_n = top_n or config.PPR_TOP_N
    agg = {}
    per_preview = []
    for sq in scope["per_subq"]:
        ranked = run_ppr(kg, sq["seeds"], top_n)
        mx = max((s for _, s in ranked), default=0.0) or 1.0
        for nid, s in ranked:
            agg[nid] = agg.get(nid, 0.0) + (s / mx)   # per-subq normalized, then summed
        per_preview.append({
            "q": sq["q"],
            "top": [{"id": nid, "label": kg.label(nid), "score": round(s, 4)}
                    for nid, s in ranked[:6]],
        })
    # make sure the literal anchors are in the pool even if PPR ranked them low
    for nid, w in (scope.get("seeds") or {}).items():
        if nid in kg.g and nid not in agg:
            agg[nid] = 0.0
    pool = sorted(agg.items(), key=lambda x: -x[1])[:top_n]
    # WIDE recall (Phases 2-3): also make the lens-universe signals eligible jury candidates,
    # at score 0.0 (rank-neutral — the cosine prefilter + reduce gate decide). Strict ADD:
    # flag-off skips this, so the pool is the exact [:top_n] slice as today.
    if config.RECALL_WIDE:
        univ = (scope or {}).get("recall_universe") or set()
        have = {nid for nid, _ in pool}
        pool = pool + [(nid, 0.0) for nid in sorted(univ) if nid in kg.g and nid not in have]
    return pool, per_preview


def frontier(kg, survivors, suggest_next=None, exclude=None, k=None, allowed_signals=None):
    """R6 — consensus expansion from the jury survivors.

    survivors: list of dicts with at least {id, ml_score}. Returns a seed dict
    {node_id: weight} of the top-k frontier nodes NOT already seen (in `exclude`).
    If `allowed_signals` is given, frontier SIGNAL nodes outside it are skipped (entities
    are always allowed — they're the cross-tool glue) so expansion stays within the
    entered topics and can't drift into an off-topic narrative."""
    k = k or config.FRONTIER_TOP_K
    exclude = exclude or set()
    score = {}
    for s in survivors:
        sid = s.get("id")
        rel = float(s.get("ml_score", 0.5) or 0.5)
        for nbr, e in kg.neighbors(sid):
            if nbr in exclude or nbr == sid:
                continue
            if allowed_signals is not None and kg.is_signal(nbr) and nbr not in allowed_signals:
                continue   # frontier fidelity — don't leave the relevant topic communities
            score[nbr] = score.get(nbr, 0.0) + rel * graph.edge_trust(e.get("edge_type", ""))
    if not score:
        return {}

    # soft semantic nudge toward where the jurors said to look next (consensus hints)
    hints = [h for h in (suggest_next or []) if isinstance(h, str) and h.strip()]
    if hints:
        try:
            hv = embedder.embed([" ; ".join(hints[:20])])[0]
            for nid in list(score.keys()):
                score[nid] += 0.3 * max(0.0, kg.cosine_to(hv, nid))
        except Exception:
            pass

    top = sorted(score.items(), key=lambda x: -x[1])[:k]
    mx = top[0][1] if top else 1.0
    return {nid: (sc / mx) for nid, sc in top}   # normalized → blends with cosine seeds


if __name__ == "__main__":
    from . import scope as scope_mod
    kg = graph.load()
    sc = scope_mod.scope(kg, "why are checkouts dropping?",
                         ["What recent deploy touched checkout?", "What is the error signature?",
                          "Who is impacted and how many?", "When did it start?"])
    pool, per = ppr_recall(kg, sc)
    print(f"candidate pool: {len(pool)} nodes\n")
    print("TOP 15 merged candidates:")
    for nid, s in pool[:15]:
        n = kg.get(nid)
        tag = n.get("entity_type") or n.get("node_type")
        print(f"  {s:.3f}  [{tag:8s}] {kg.label(nid)[:60]}")
    # node-type mix of the pool
    from collections import Counter
    mix = Counter(kg.node_type(nid) for nid, _ in pool)
    print("\npool node-type mix:", dict(mix))
