"""R10.5 — Investigation visualizations (deterministic, grounded).

Builds an interactive viz spec from REAL investigation artifacts — timeline, graph chains,
telemetry, bounded subgraph, hypotheses. No image generation; the frontend renders these as
code-built interactive charts/graphs. Which panels appear is rule-selected from what data
exists for THIS query (accurate > LLM guessing).
"""
from .. import config


def _clean(s, n=56):
    s = str(s or "").replace("**", "").strip()
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "…"


def _timeline_events(kg, rows, limit=24):
    out = []
    for r in rows[:limit]:
        if not r.get("time") or r["time"] in ("time-unknown", None):
            continue
        nid = r.get("id")
        n = kg.get(nid) or {} if nid else {}
        out.append({
            "id": nid,
            "time": r["time"],
            "label": _clean(r.get("label") or ""),
            "source": r.get("source") or n.get("integration") or "?",
            "ref": r.get("ref"),
            "integration": n.get("integration"),
        })
    return out


def _chains_to_graph(chains, kg, pack):
    ref_to_id = pack.get("ref_to_id") or {}
    id_to_ref = {v: k for k, v in ref_to_id.items()}
    nodes, links, seen_l = {}, [], set()
    for chain in chains or []:
        for h in chain.get("hops") or []:
            fr, to = h.get("from"), h.get("to")
            if not fr or not to:
                continue
            for nid in (fr, to):
                if nid in nodes:
                    continue
                n = kg.get(nid) or {}
                nodes[nid] = {
                    "id": nid,
                    "label": _clean(kg.label(nid), 44),
                    "integration": n.get("integration"),
                    "node_type": n.get("node_type"),
                    "ref": id_to_ref.get(nid),
                }
            key = (fr, to, h.get("edge"))
            if key in seen_l:
                continue
            seen_l.add(key)
            links.append({
                "source": fr,
                "target": to,
                "type": h.get("edge") or "link",
                "label": _clean(h.get("evidence_span") or "", 72),
            })
    return list(nodes.values()), links


def _chains_to_blocks(chains, kg, pack):
    """Ordered blocks + labeled edges for SVG block diagram."""
    id_to_ref = {v: k for k, v in (pack.get("ref_to_id") or {}).items()}
    block_order, block_map, edges = [], {}, []
    seen_edge = set()
    for chain in chains or []:
        for h in chain.get("hops") or []:
            fr, to = h.get("from"), h.get("to")
            for nid in (fr, to):
                if not nid or nid in block_map:
                    continue
                n = kg.get(nid) or {}
                ts = kg.signal_timestamp(nid) if kg.is_signal(nid) else None
                block_map[nid] = {
                    "id": nid,
                    "label": _clean(kg.label(nid), 48),
                    "integration": n.get("integration"),
                    "node_type": n.get("node_type"),
                    "ref": id_to_ref.get(nid),
                    "time": ts.isoformat()[:19] if ts else None,
                }
                block_order.append(nid)
            if fr and to:
                key = (fr, to, h.get("edge"))
                if key not in seen_edge:
                    seen_edge.add(key)
                    edges.append({
                        "from": fr, "to": to,
                        "type": h.get("edge") or "link",
                        "label": _clean(h.get("evidence_span") or "", 56),
                    })
    blocks = [block_map[nid] for nid in block_order if nid in block_map]
    return blocks, edges


def _subgraph_viz_data(subgraph):
    nodes = []
    for n in subgraph.get("nodes") or []:
        nodes.append({
            "id": n.get("id"),
            "label": _clean(n.get("label") or "", 44),
            "integration": n.get("integration"),
            "node_type": n.get("node_type"),
        })
    links = []
    for e in subgraph.get("edges") or []:
        fr, to = e.get("from"), e.get("to")
        if not fr or not to:
            continue
        links.append({
            "source": fr,
            "target": to,
            "type": e.get("type") or e.get("predicate") or "link",
            "label": _clean(e.get("evidence_span") or "", 72),
        })
    return nodes, links


def _impact_viz_data(events):
    s = events
    outcomes = []
    if s.get("failure_events"):
        outcomes.append({"key": "fail", "label": "Failed", "value": s["failure_events"]})
    if s.get("success_events"):
        outcomes.append({"key": "success", "label": "Succeeded", "value": s["success_events"]})
    if s.get("neutral_events"):
        outcomes.append({"key": "neutral", "label": "Neutral", "value": s["neutral_events"]})
    return {
        "total_events": s.get("total_events", 0),
        "distinct_actors": s.get("distinct_actors", 0),
        "failure_actor_count": s.get("failure_actor_count", 0),
        "outcomes": outcomes,
        "by_version": (s.get("version_breakdown") or [])[:6],
        "by_event_name": (s.get("by_event_name") or [])[:8],
        "top_errors": (s.get("top_errors") or [])[:6],
        "sample_failures": (s.get("sample_failures") or [])[:6],
    }


def _hypothesis_viz_data(hypotheses, result):
    primary = None
    for h in hypotheses or []:
        if h.get("id") == result.get("primary"):
            primary = h.get("id")
            break
    items = []
    for h in hypotheses or []:
        items.append({
            "id": h.get("id"),
            "statement": _clean(h.get("statement") or "", 120),
            "assessment": h.get("assessment") or "possible",
            "is_primary": h.get("id") == primary,
        })
    return {
        "items": items,
        "root_cause": _clean(result.get("root_cause") or "", 160),
        "confidence": result.get("confidence"),
    }


def _query_context(query):
    q = (query or "").lower()
    return {
        "checkout": any(w in q for w in ("checkout", "cart", "promo", "payment", "stripe")),
        "deploy": any(w in q for w in ("deploy", "release", "version", "rollback")),
        "quality": any(w in q for w in ("dtf", "print", "quality", "defect", "failure")),
        "incident": any(w in q for w in ("issue", "issues", "problem", "bug", "error", "down", "drop")),
    }


def plan_visualizations(kg, query, evidence_pack, result):
    """Return ordered list of viz panels grounded in this investigation's data."""
    ctx = _query_context(query)
    pack = evidence_pack or {}
    vizs = []

    timeline_rows = pack.get("timeline") or result.get("timeline") or []
    tl_events = _timeline_events(kg, timeline_rows)
    if len(tl_events) >= 2:
        reason = "Multiple timestamped records — a timeline clarifies cause-before-effect."
        if ctx["deploy"]:
            reason = "Deploy/release signals with timestamps — walk the sequence visually."
        vizs.append({
            "id": "timeline",
            "type": "timeline",
            "title": "Timeline — what happened when",
            "reason": reason,
            "data": {"events": tl_events},
        })

    chains = pack.get("graph_chains") or []
    flow_nodes, flow_links = _chains_to_graph(chains, kg, pack)
    flow_blocks, flow_edges = _chains_to_blocks(chains, kg, pack)
    if flow_blocks and flow_edges:
        vizs.append({
            "id": "causal_flow",
            "type": "flow",
            "title": "Causal chain — how records link",
            "reason": "Grounded graph paths connect deploy → symptom → user impact.",
            "data": {
                "blocks": flow_blocks,
                "edges": flow_edges,
                "nodes": flow_nodes,
                "links": flow_links,
            },
        })

    events = result.get("events")
    if events and events.get("total_events"):
        title = "Measured impact"
        if ctx["checkout"]:
            title = "Checkout impact (telemetry)"
        elif ctx["quality"]:
            title = "Production impact (scoped telemetry)"
        vizs.append({
            "id": "impact",
            "type": "impact",
            "title": title,
            "reason": "Real event counts from scoped telemetry — not estimates.",
            "data": _impact_viz_data(events),
        })

    subgraph = result.get("subgraph") or {}
    sg_nodes, sg_links = _subgraph_viz_data(subgraph)
    if len(sg_nodes) >= 3 and sg_links:
        vizs.append({
            "id": "evidence_graph",
            "type": "graph",
            "title": "Evidence network",
            "reason": f"{len(sg_nodes)} grounded records and how they connect in the KG.",
            "data": {"nodes": sg_nodes, "links": sg_links},
        })

    hyps = result.get("hypotheses") or []
    if len(hyps) >= 2:
        vizs.append({
            "id": "hypotheses",
            "type": "hypotheses",
            "title": "Theories tested",
            "reason": "Competing explanations the jury scored — one wins, others ruled out.",
            "data": _hypothesis_viz_data(hyps, {
                "root_cause": result.get("root_cause"),
                "confidence": result.get("confidence"),
                "primary": result.get("primary"),
            }),
        })

    # Cap panels so the chat stays readable
    cap = getattr(config, "VIZ_MAX_PANELS", 5)
    return vizs[:cap]
