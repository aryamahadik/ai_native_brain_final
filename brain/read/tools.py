"""The graph toolbox — what the investigator (R8) reasons WITH. Every tool is pure,
read-only ML/graph work (no LLM inside); the reasoner calls them, cheap code executes.

  • timeline(nodes)      — sort signals by their REAL event time (parsed at query time)
                           → "what came first?" the causal-ordering signal that turns
                           correlation into a defensible direction.
  • find_path(A, B)      — trust-weighted shortest path → the literal evidence chain that
                           links two things (e.g. a commit to a failed charge via v2.2.1v).
  • compare(A, B)        — the entities/links two nodes share.
  • expand_node(id)      — full text + facts + structured fields, on demand (progressive
                           disclosure — the reasoner pulls detail only when it needs it).
  • explore_topic(q)     — re-seed by MEANING (embedding), not by path → the escape hatch
                           for relevant nodes that have no edge yet (disconnected events).
  • neighbors / rank_relevant — indexed lookup / PPR.

Causality is never asserted here — these just expose grounded structure + timing; the
reasoner forms the hypothesis and the answer gate checks it.
"""
from .. import embedder
from . import ppr as ppr_mod


def timeline(kg, node_ids, limit=40):
    """Signals among node_ids that have a real timestamp, oldest→newest (deduped)."""
    rows = []
    seen = set()
    for nid in node_ids:
        if nid in seen or not kg.is_signal(nid):
            continue
        seen.add(nid)
        ts = kg.signal_timestamp(nid)
        if ts is None:
            continue
        s = kg.signals.get(nid, {})
        rows.append({"id": nid, "ts": ts, "iso": ts.isoformat(),
                     "integration": s.get("integration"), "stream": s.get("stream"),
                     "label": kg.label(nid)})
    rows.sort(key=lambda r: r["ts"])
    return rows[:limit]


def find_path(kg, a, b, max_hops=6):
    """Trust-weighted shortest path A→B over the data graph. Returns the hop list or None."""
    import networkx as nx
    G = kg.g
    if a not in G or b not in G or a == b:
        return None
    try:
        path = nx.shortest_path(G, a, b, weight="cost")
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        return None
    if len(path) - 1 > max_hops:
        return None
    hops = []
    for u, v in zip(path, path[1:]):
        et, span = None, None
        best = -1.0
        for nbr, e in kg.neighbors(u):
            if nbr == v:
                from .graph import edge_trust
                tr = edge_trust(e.get("edge_type", ""))
                if tr > best:
                    best, et, span = tr, e.get("edge_type"), e.get("evidence_span")
        hops.append({"from": u, "from_label": kg.label(u), "edge": et,
                     "evidence_span": span, "to": v, "to_label": kg.label(v)})
    return {"path": path, "hops": hops, "length": len(path) - 1}


def compare(kg, a, b):
    """Entities/nodes both A and B connect to (their common ground)."""
    na = {nbr for nbr, _ in kg.neighbors(a)}
    nb = {nbr for nbr, _ in kg.neighbors(b)}
    shared = na & nb
    return [{"id": s, "label": kg.label(s), "type": kg.node_type(s),
             "entity_type": (kg.get(s) or {}).get("entity_type")}
            for s in shared]


def expand_node(kg, nid):
    """Full detail for one node (progressive disclosure)."""
    n = kg.get(nid) or {}
    out = {"id": nid, "type": n.get("node_type"), "label": kg.label(nid),
           "facts": [f"{f.get('predicate','').replace('_',' ')} {f.get('value')}"
                     for f in (kg.facts.get(nid) or [])][:12]}
    if kg.is_signal(nid):
        s = kg.signals.get(nid, {})
        out["integration"] = s.get("integration")
        out["stream"] = s.get("stream")
        out["text"] = (s.get("normalized_text") or "").strip()[:1200]
        ts = kg.signal_timestamp(nid)
        out["timestamp"] = ts.isoformat() if ts else None
    elif n.get("node_type") == "entity":
        out["entity_type"] = n.get("entity_type")
        out["source_count"] = n.get("source_count")
    return out


def explore_topic(kg, query, k=20, restrict=None):
    """Re-seed by MEANING — embed the query/hint, pull the nearest entities+signals by
    cosine, then PPR from them. The disconnected-evidence escape hatch."""
    qv = embedder.embed([query])[0]
    ents = kg.topk_entities(qv, k=k)
    sigs = kg.topk_signals(qv, k=k, restrict=restrict)
    seeds = {}
    for nid, c in ents + sigs:
        seeds[nid] = max(seeds.get(nid, 0.0), max(0.0, c))
    ranked = ppr_mod.run_ppr(kg, seeds, k)
    return [{"id": nid, "label": kg.label(nid), "score": round(s, 4),
             "type": kg.node_type(nid)} for nid, s in ranked]


def neighbors(kg, nid, edge_type=None, limit=20):
    et = [edge_type] if isinstance(edge_type, str) else edge_type
    out = []
    for nbr, e in kg.neighbors(nid, et):
        out.append({"id": nbr, "label": kg.label(nbr), "edge": e.get("edge_type"),
                    "type": kg.node_type(nbr)})
        if len(out) >= limit:
            break
    return out


def rank_relevant(kg, seeds, top_n=50):
    return ppr_mod.run_ppr(kg, seeds, top_n)


if __name__ == "__main__":
    from . import graph, scope as scope_mod, ppr as ppr_mod2, score as score_mod, jury as jury_mod, reduce as reduce_mod
    kg = graph.load()
    q = "why are checkouts dropping?"
    subs = ["What recent deploy touched checkout?", "What is the error signature?", "Who is impacted?", "When did it start?"]
    sc = scope_mod.scope(kg, q, subs)
    hyps = scope_mod.prelim_hypotheses(q, subs, [t["label"] for t in sc["topics"]], [a["label"] for a in sc["anchors"]["entities"]])
    pool, _ = ppr_mod2.ppr_recall(kg, sc)
    ids = [n for n, _ in pool]
    ml = score_mod.score_nodes(q, sc["query_emb"], ids, kg)
    jr = jury_mod.judge(kg, ids, q, hyps)
    out = reduce_mod.reduce(jr, ml, kg, hyps)
    surv = [s["id"] for s in out["survivors"]]
    print("TIMELINE of the evidence (oldest→newest):")
    for r in timeline(kg, surv)[:12]:
        print(f"  {r['iso'][:19]}  [{r['integration']}]  {r['label'][:48]}")
    # find a path between the two strongest survivors
    if len(surv) >= 2:
        p = find_path(kg, surv[0], surv[1])
        print(f"\nPATH {kg.label(surv[0])[:30]} → {kg.label(surv[1])[:30]}:")
        if p:
            for h in p["hops"]:
                print(f"  --{h['edge']}--> {h['to_label'][:40]}")
