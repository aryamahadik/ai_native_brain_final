"""R7 — Bound the evidence to a CONNECTED subgraph (Prize-Collecting Steiner Tree).

The jury produced ~40 grounded survivors, but they're a SET — not a story. R7 turns them
into a connected ~30-50 node subgraph: keep the high-prize survivors as terminals, then
stitch them together along the cheapest (highest-trust) edges, adding only the few
intermediate "Steiner" nodes needed for connectivity (e.g. the shared `v2.2.1v` entity
that links a github commit to a stripe charge). This is what makes the evidence a chain
the reasoner can walk, with 83-99% fewer tokens than dumping the neighborhood (G-Retriever).

We approximate PCST with networkx's Steiner-tree approximation per connected component
(edge cost = 1/trust, set in graph.py). Survivors in different components stay as
disconnected-but-relevant evidence — the architecture keeps them on purpose (surfaced by
meaning, not path; nothing is dropped just because an edge is missing).
"""
from collections import defaultdict

from .. import config


def bound(kg, survivors, max_nodes=None):
    """Return a connected (where possible) subgraph over the survivors.

    {nodes, edges, terminals, steiner_added, components, stats}"""
    import networkx as nx
    from networkx.algorithms.approximation import steiner_tree

    max_nodes = max_nodes or config.SUBGRAPH_MAX_NODES
    G = kg.g
    # Phase 3: the prize honors the JURY, not just cosine — the caller attaches s["prize"]
    # (fused structure+meaning rank + consensus bonus); ml_score remains the standalone fallback.
    prize = {s["id"]: float(s.get("prize") or s.get("ml_score", 0.5) or 0.5)
             for s in survivors}

    # Phase 3: SURVIVORS ARE SACRED — every jury-validated survivor is a terminal; the cap
    # never silently drops one (the old [:max_nodes] slice did, audit-proven binding). The
    # node budget instead governs how many Steiner BRIDGES may join them (floor knob below).
    ordered = sorted(prize, key=lambda n: (-prize[n], n))
    terminals = [n for n in ordered if n in G]
    off_graph = [n for n in ordered if n not in G]   # survivors with no data edges

    # group terminals by connected component (reuse the map cached at KG load time;
    # the component structure only changes when the KG is rewritten, so don't rebuild
    # it on every query)
    comp_id = getattr(kg, "comp_id", None)
    if not comp_id:
        comp_id = {}
        for i, comp in enumerate(nx.connected_components(G)):
            for n in comp:
                comp_id[n] = i
    groups = defaultdict(list)
    for t in terminals:
        groups[comp_id.get(t, -1)].append(t)

    selected = set()
    steiner_added = set()
    for cid, terms in sorted(groups.items(), key=lambda x: -len(x[1])):
        if len(terms) <= 1:
            selected.update(terms)
            continue
        try:
            comp_nodes = [n for n in G if comp_id.get(n) == cid]
            sub = G.subgraph(comp_nodes)
            tree = steiner_tree(sub, terms, weight="cost")
            for n in tree.nodes():
                if n not in terms:
                    steiner_added.add(n)
                selected.add(n)
        except Exception:
            selected.update(terms)   # degrade: keep terminals, skip stitching

    # Phase 3 cap: terminals are never dropped. The bridge budget = max(cap − terminals,
    # BOUND_MIN_BRIDGES). Bridges ranked DETERMINISTICALLY by how much terminal-prize they
    # connect (sum of adjacent selected-terminal prizes; degree then id tie-breaks) — not
    # set-iteration order. Orphan pruning then removes bridges left linking <2 selected
    # nodes, iteratively, so no dangling mid-path stubs survive.
    if len(selected) > max_nodes:
        term_set = set(terminals)
        bridge_budget = max(max_nodes - len(term_set), config.BOUND_MIN_BRIDGES)

        def _bridge_rank(b):
            adj_prize = 0.0
            deg = 0
            for nbr, _e in kg.neighbors(b):
                if nbr in term_set:
                    adj_prize += prize.get(nbr, 0.0)
                    deg += 1
            return (-adj_prize, -deg, b)

        bridges = sorted([b for b in steiner_added if b in selected], key=_bridge_rank)
        keep_bridges = set(bridges[:bridge_budget])
        selected = term_set | keep_bridges
        # orphan pruning: a kept bridge must connect ≥2 selected nodes, else it bridges nothing
        changed = True
        while changed:
            changed = False
            for b in sorted(keep_bridges):
                deg = sum(1 for nbr, _e in kg.neighbors(b) if nbr in selected and nbr != b)
                if deg < 2:
                    keep_bridges.discard(b)
                    selected.discard(b)
                    changed = True
        steiner_added &= selected

    # the actual KG edges among the selected nodes (with type/trust for the reasoner)
    sel = selected
    edges = []
    seen = set()
    for nid in sel:
        for nbr, e in kg.neighbors(nid):
            if nbr in sel:
                key = tuple(sorted((nid, nbr))) + (e.get("edge_type"), e.get("evidence_span"))
                if key in seen:
                    continue
                seen.add(key)
                edges.append({
                    "from": e["from_id"], "to": e["to_id"],
                    "type": e.get("edge_type"), "predicate": e.get("predicate"),
                    "evidence_span": e.get("evidence_span"),
                    "confidence": e.get("confidence"),
                })

    nodes = list(sel) + [n for n in off_graph if n not in sel]
    roles = {}
    for n in nodes:
        roles[n] = ("off_graph" if n in off_graph and n not in sel
                    else "bridge" if n in steiner_added
                    else "terminal")
    return {
        "nodes": nodes,
        "roles": roles,                 # Phase 3: terminal | bridge | off_graph per node
        "edges": edges,
        "terminals": [t for t in terminals if t in sel],
        "steiner_added": sorted(steiner_added),
        "off_graph": off_graph,
        "components": len(groups),
        "stats": {"nodes": len(nodes), "edges": len(edges),
                  "steiner_added": len(steiner_added), "components": len(groups)},
    }


if __name__ == "__main__":
    from . import graph, scope as scope_mod, ppr as ppr_mod, score as score_mod, jury as jury_mod
    kg = graph.load()
    q = "why are checkouts dropping?"
    subs = ["What recent deploy touched checkout?", "What is the error signature?",
            "Who is impacted?", "When did it start?"]
    sc = scope_mod.scope(kg, q, subs)
    hyps = scope_mod.prelim_hypotheses(q, subs, [t["label"] for t in sc["topics"]],
                                       [a["label"] for a in sc["anchors"]["entities"]])
    pool, _ = ppr_mod.ppr_recall(kg, sc)
    ids = [n for n, _ in pool]
    ml = score_mod.score_nodes(q, sc["query_emb"], ids, kg)
    from . import reduce as reduce_mod
    jr = jury_mod.judge(kg, ids, q, hyps)
    out = reduce_mod.reduce(jr, ml, kg, hyps)
    b = bound(kg, out["survivors"])
    print("BOUND:", b["stats"])
    print(f"\nconnected subgraph: {len(b['nodes'])} nodes, {len(b['edges'])} edges, "
          f"{len(b['steiner_added'])} steiner connectors")
    print("\nsample edges (the evidence chain):")
    for e in b["edges"][:14]:
        print(f"  {kg.label(e['from'])[:32]:32s} --{e['type']}--> {kg.label(e['to'])[:32]}")
