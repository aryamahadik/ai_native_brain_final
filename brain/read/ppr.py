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

import re

from .. import config
from . import embed_client as embedder   # warm-worker embedding (falls back to local); §investigation-slowness fix
from . import graph


# Query-language scaffolding is not evidence. These are deliberately generic words,
# not product/domain terms: every remaining token comes from the user's own question.
_LEXICAL_STOP = frozenset("""
the a an and or of to in on for with without why how what when where which who whom whose is are was
were be been being do does did done has have had our my your their its this that these those from at by
as it they them we you i not no yes tell explain investigate investigation issue issues problem problems
happening happened cause causes caused reason reasons about into over under more less than all any data
""".split())


def _query_terms(query):
    """Meaningful literal terms for a rank-only lexical lane.

    This is not a rules-based router and it never admits evidence. It simply gives a
    direct text-unit mention a chance to be ranked alongside PPR, which otherwise
    favors high-degree graph neighborhoods over a precise record.
    """
    out, seen = [], set()
    for token in re.findall(r"[a-z0-9][a-z0-9._-]*", str(query or "").lower()):
        token = token.strip("._-")
        if len(token) < 3 or token in _LEXICAL_STOP or token in seen:
            continue
        seen.add(token)
        out.append(token)
    return out[:12]


def _signal_text(kg, sid):
    s = kg.signals.get(sid) or {}
    return " ".join(str(x) for x in (
        s.get("normalized_text") or "", s.get("embed_text") or "", kg.label(sid) or ""
    ) if x).lower()


def _lexical_rank(kg, candidates, query):
    """Rank candidate signal records by literal query-term coverage.

    Coverage is preferred over raw term-frequency, so a long boilerplate record cannot
    win merely by repeating one generic word. This is intentionally bounded to the
    already-built recall universe; it adds no corpus-wide scan at laptop scale.
    """
    terms = _query_terms(query)
    if not terms:
        return []
    phrase = " ".join(terms)
    scored = []
    for sid in sorted(set(candidates or [])):
        if not kg.is_signal(sid):
            continue
        text = _signal_text(kg, sid)
        if not text:
            continue
        hits = sum(bool(re.search(rf"(?<![a-z0-9]){re.escape(t)}(?![a-z0-9])", text)) for t in terms)
        if not hits:
            continue
        # A full ordered phrase is a small tie-breaker, never an admission bypass.
        score = hits / len(terms) + (0.15 if len(terms) > 1 and phrase in text else 0.0)
        scored.append((sid, score))
    return sorted(scored, key=lambda x: (-x[1], x[0]))


def _semantic_rank(kg, candidates, qvec):
    ranked = []
    for sid in sorted(set(candidates or [])):
        if kg.is_signal(sid):
            ranked.append((sid, kg.cosine_to(qvec, sid)))
    return sorted(ranked, key=lambda x: (-x[1], x[0]))


def _priority_reserves(kg, qvec, priority_integrations):
    """Top semantic signals from each dynamically selected integration.

    This is a coverage *candidate* reserve only. A weak source record still fails the
    same deterministic score/jury/NLI gates as every other candidate.
    """
    out = []
    per = max(0, int(config.RECALL_PRIORITY_RESERVE_PER_INTEGRATION))
    if not per:
        return out
    for integration in dict.fromkeys(priority_integrations or []):
        ids = kg.signals_for_integration(integration)
        for sid, cosine in kg.topk_signals(qvec, k=per, restrict=ids):
            if cosine >= config.RECALL_PRIORITY_RESERVE_MIN_COSINE:
                out.append((sid, integration, cosine))
    return out


def _rrf_add(scores, ranked, weight):
    k = max(1, int(config.RECALL_RRF_K))
    for rank, (nid, _score) in enumerate(ranked, start=1):
        scores[nid] = scores.get(nid, 0.0) + float(weight) / (k + rank)


def _hybrid_fuse(kg, scope, ppr_ranked, priority_integrations=None):
    """Fuse trusted graph traversal, semantic text relevance and literal coverage.

    The original PPR pool is retained verbatim as a mandatory base. Additional
    candidates come from the bounded scope/recall universe and from small dynamic
    integration reserves. RRF stabilizes incomparable score scales while retaining a
    receipt explaining which lanes surfaced each record.
    """
    base = list(ppr_ranked)
    base_ids = [nid for nid, _ in base]
    universe = set(scope.get("recall_universe") or scope.get("scope_signal_ids") or set())
    reserves = _priority_reserves(kg, scope.get("query_emb"), priority_integrations)
    all_ids = set(base_ids) | universe | {sid for sid, _ix, _co in reserves}

    # Always retain every structural PPR candidate. Bound only the extra universe
    # tail by meaning, so a cap cannot turn the hybrid path into a PPR regression.
    max_n = max(len(base_ids), int(config.RECALL_HYBRID_MAX_CANDIDATES))
    semantic_all = _semantic_rank(kg, all_ids, scope.get("query_emb"))
    extras = [sid for sid, _ in semantic_all if sid not in set(base_ids)]
    admitted = set(base_ids) | set(extras[:max(0, max_n - len(base_ids))])
    # Small reserves are retained even if their source did not win the global semantic
    # tail; they make source coverage explicit and are still fully gated downstream.
    admitted |= {sid for sid, _ix, _co in reserves}

    semantic = [(sid, score) for sid, score in semantic_all if sid in admitted]
    lexical = _lexical_rank(kg, admitted, scope.get("query") or "")
    ppr = [(sid, score) for sid, score in base if sid in admitted]

    scores = {}
    _rrf_add(scores, ppr, config.RECALL_RRF_PPR_WEIGHT)
    _rrf_add(scores, semantic, config.RECALL_RRF_SEMANTIC_WEIGHT)
    _rrf_add(scores, lexical, config.RECALL_RRF_LEXICAL_WEIGHT)

    # A reserve with no other lane remains in the candidate set and gets a tiny,
    # deterministic rank signal; it can never outrank PPR/semantic evidence solely
    # because it belongs to a planned source.
    for pos, (sid, _integration, _cosine) in enumerate(reserves, start=1):
        if sid in admitted:
            scores[sid] = scores.get(sid, 0.0) + 0.05 / (max(1, config.RECALL_RRF_K) + pos)

    ranked = sorted(scores.items(), key=lambda x: (-x[1], x[0]))
    trace = {
        "mode": "ppr+semantic+lexical-rrf",
        "ppr_candidates": len(base_ids),
        "universe_candidates": len(universe),
        "semantic_ranked": len(semantic),
        "lexical_matches": len(lexical),
        "priority_reserves": len(reserves),
        "final_candidates": len(ranked),
    }
    return ranked, trace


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


def ppr_recall(kg, scope, top_n=None, priority_integrations=None):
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
    pool = sorted(agg.items(), key=lambda x: (-x[1], x[0]))[:top_n]
    # WIDE recall (Phases 2-3): also make the lens-universe signals eligible jury candidates,
    # at score 0.0 (rank-neutral — the cosine prefilter + reduce gate decide). Strict ADD:
    # flag-off skips this, so the pool is the exact [:top_n] slice as today.
    if config.RECALL_WIDE and not getattr(config, "RECALL_HYBRID_FUSION", False):
        univ = (scope or {}).get("recall_universe") or set()
        have = {nid for nid, _ in pool}
        pool = pool + [(nid, 0.0) for nid in sorted(univ) if nid in kg.g and nid not in have]
    # Hybrid traversal is a rank-only super-set. The legacy PPR pool remains a
    # mandatory base, while direct text relevance and integration coverage improve
    # which candidates reach a bounded jury first.
    if getattr(config, "RECALL_HYBRID_FUSION", False):
        pool, trace = _hybrid_fuse(kg, scope, pool, priority_integrations=priority_integrations)
        # A mutable scope carries this receipt to the live investigation timeline
        # without changing the public two-value return contract used by callers.
        scope["hybrid_recall"] = trace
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
