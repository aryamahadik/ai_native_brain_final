"""reconcile.py — WS9a deterministic post-synthesis consistency reconciler (Phase 7a).

Honest caveats only — never fabricates, never changes a grounded number. Catches the internal
contradictions the audit flagged — currently the "connected chain I can walk" claim when the
bounded subgraph actually splits into >1 cluster (audit #6a). Pure code, no LLM, never raises.

  check(bound) -> {"components": int, "caveats": [str, ...]}
"""


def _components(nodes, edges):
    """Connected-component count of the bounded subgraph via union-find (deterministic). `nodes`
    may be ids or node dicts; `edges` are {from,to} dicts."""
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        root = x
        while parent[root] != root:
            root = parent[root]
        while parent[x] != root:        # path-compress
            parent[x], x = root, parent[x]
        return root

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    nodeset = set()
    for n in (nodes or []):
        nid = n.get("id") if isinstance(n, dict) else n
        if nid:
            nodeset.add(nid)
            find(nid)
    for e in (edges or []):
        if isinstance(e, dict) and e.get("from") and e.get("to"):
            # only union endpoints that are part of the node set (defensive)
            if e["from"] in parent and e["to"] in parent:
                union(e["from"], e["to"])
    return len({find(n) for n in nodeset}) if nodeset else 0


def _cos(a, b):
    try:
        import numpy as np
        va, vb = np.asarray(a, "float32"), np.asarray(b, "float32")
        d = float(np.linalg.norm(va) * np.linalg.norm(vb)) or 1.0
        return float(np.dot(va, vb)) / d
    except Exception:
        return 0.0


def reconcile_coverage(subq_gaps, answer_text, facts_ledger, embed_fn, floor=0.5):
    """WS9b (audit #5) — a flagged sub-question gap is CLEARED if the FINAL answer actually
    addresses it: (a) the facts ledger has the data (count / onset / $), or (b) the answer text
    semantically covers it (cosine ≥ floor). Stops the "flag a gap then answer it" contradiction.
    Returns {still_open:[...], cleared:[...]}. Embeds the answer + gap labels once; never raises."""
    gaps = list(subq_gaps or [])
    if not gaps:
        return {"still_open": [], "cleared": []}
    labels = [str(g.get("label") or "") for g in gaps]
    ans_vec, gap_vecs = None, [None] * len(labels)
    try:
        batch = embed_fn([answer_text or ""] + labels)
        ans_vec, gap_vecs = batch[0], list(batch[1:])
    except Exception:
        pass
    led = facts_ledger or {}
    has_count = bool((led.get("telemetry") or {}).get("distinct_actors")
                     or (led.get("telemetry") or {}).get("failure_actor_count"))
    has_onset = bool(led.get("timeline_span"))
    has_money = led.get("money_at_risk") is not None
    still, cleared = [], []
    for i, g in enumerate(gaps):
        q = labels[i].lower()
        gv = gap_vecs[i] if i < len(gap_vecs) else None
        addressed = (
            (any(w in q for w in ("how many", "count", "number", "which customer", "affected", "who")) and has_count)
            or (any(w in q for w in ("when", "begin", "start", "onset", "first", "timeline")) and has_onset)
            or (any(w in q for w in ("$", "revenue", "cost", "money", "dollar")) and has_money)
            or (ans_vec is not None and gv is not None and _cos(ans_vec, gv) >= floor)
        )
        (cleared if addressed else still).append(g)
    return {"still_open": still, "cleared": cleared}


def check(bound):
    """Deterministic consistency caveats for the bounded subgraph. Never raises."""
    out = {"components": 0, "caveats": []}
    try:
        b = bound or {}
        comps = _components(b.get("nodes") or [], b.get("edges") or [])
        out["components"] = comps
        if comps > 1:
            out["caveats"].append(
                f"the grounded evidence spans {comps} disconnected clusters — links across "
                f"clusters are weaker than links within one (not a single connected chain)."
            )
    except Exception:
        pass
    return out
