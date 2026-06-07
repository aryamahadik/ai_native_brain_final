"""blocks/causal.py — causal_chain block (swimlane lanes + DAG) from graph_chains + subgraph.

OWNER: causal agent. Built deterministically — NO LLM / network / randomness (O8/P3).

Grounded only (O1): every value here traces to a real field of `result`:
- swimlane LANES = scoped integration tools (ctx.scoped_tools), each carrying the
  subgraph/timeline events on that tool placed on the shared clock (timeline time).
- DAG NODES = {id,label,integration,time} for the entities/signals that appear in the
  curated `graph_chains` hops, enriched with integration/time looked up from the
  `subgraph` nodes + `timeline`. We NEVER invent a node.
- DAG EDGES = the hop edges from `graph_chains` (the curated, verified chains) PLUS any
  `subgraph` edge whose BOTH endpoints are already DAG nodes (so the 200+ SHARED_ENTITY
  edges never explode; only edges that connect the chain's own nodes ride along). We
  NEVER invent an edge — every edge is copied verbatim with its evidence_span+confidence.
- STEPS = ordered hop cards (from -> [edge: evidence_span] -> to) read straight off the
  chains.

Gate (mirrors sections._causal_ok): need ≥1 chain with ≥2 hops OR a subgraph with ≥3
connected nodes; else return None and the section is dropped.

Edge style (per AGENT_BRIEF §9.3):
  REFERENCES / SHARED_ENTITY / REL_* / MENTIONS  → "solid"
  SIMILAR_TO                                      → "dashed"
  TEMPORAL_NEAR                                   → "dotted"
  opacity scales with the edge confidence (0..1; defaults when absent).
"""

from .. import contract as C


# Edge-type → line style (AGENT_BRIEF §9.3). Anything not listed (the grounded REL_<pred>
# relations, MENTIONS) is a hard, asserted edge → solid.
_DASHED = "SIMILAR_TO"
_DOTTED = "TEMPORAL_NEAR"

# Opacity floor/ceiling so a weak (or confidence-less) edge is still faintly visible and a
# strong edge never washes out. Pure mapping from the stored confidence — nothing invented.
_OPACITY_MIN = 0.35
_OPACITY_MAX = 1.0
# Fallback opacity when an edge carries no confidence (e.g. the MENTIONS edges = None).
_OPACITY_DEFAULT = 0.6


def _edge_style(edge_type):
    """Map an edge type to a line style per §9.3. None-safe → 'solid'."""
    t = (edge_type or "").strip().upper()
    if t == _DASHED:
        return "dashed"
    if t == _DOTTED:
        return "dotted"
    # REFERENCES / SHARED_ENTITY / REL_<predicate> / MENTIONS → asserted hard edge.
    return "solid"


def _opacity(conf):
    """Confidence (0..1) → render opacity in [_OPACITY_MIN, _OPACITY_MAX].

    None/invalid → _OPACITY_DEFAULT (so a confidence-less but grounded edge still shows).
    Clamped; deterministic.
    """
    if conf is None:
        return _OPACITY_DEFAULT
    try:
        c = float(conf)
    except (TypeError, ValueError):
        return _OPACITY_DEFAULT
    if c < 0.0:
        c = 0.0
    elif c > 1.0:
        c = 1.0
    return round(_OPACITY_MIN + (_OPACITY_MAX - _OPACITY_MIN) * c, 3)


def _chains_with_two_hops(result):
    """The graph_chains that have ≥2 hops (the curated multi-step chains)."""
    out = []
    for ch in C.safe(result.get("graph_chains")):
        if isinstance(ch, dict) and len(C.safe(ch.get("hops"))) >= 2:
            out.append(ch)
    return out


def _node_index(result):
    """Build id → {label, integration, stream, time, ref, type} from subgraph + timeline.

    subgraph supplies label/integration/stream/type; timeline supplies a real clock time
    (and the F# ref) keyed by the same node id. Both are real result fields — nothing made
    up. graph_chains from_time/to_time are used later as a per-chain time fallback.
    """
    idx = {}
    sub = result.get("subgraph") or {}
    for n in C.safe(sub.get("nodes")):
        if not isinstance(n, dict) or not n.get("id"):
            continue
        idx[n["id"]] = {
            "label": C._clean(n.get("label")),
            "integration": n.get("integration"),
            "stream": n.get("stream"),
            "type": n.get("type"),
            "time": None,
            "ref": None,
        }
    # Overlay the shared clock + F# ref from the timeline (keyed by the same node id).
    for e in C.safe(result.get("timeline")):
        if not isinstance(e, dict) or not e.get("id"):
            continue
        rec = idx.setdefault(e["id"], {
            "label": C._clean(e.get("label")),
            "integration": None,
            "stream": None,
            "type": None,
            "time": None,
            "ref": None,
        })
        if e.get("time") and not rec.get("time"):
            rec["time"] = e.get("time")
        if e.get("ref") and not rec.get("ref"):
            rec["ref"] = e.get("ref")
        # source is "integration/stream" — fill integration/stream if the subgraph lacked it.
        if not rec.get("integration") and e.get("source"):
            head = str(e["source"]).split("/", 1)[0].strip()
            if head and "(" not in head:
                rec["integration"] = head
        if not rec.get("label"):
            rec["label"] = C._clean(e.get("label"))
    return idx


def _collect_dag(chains, node_idx, result):
    """From the ≥2-hop chains, build the DAG node list + edge list.

    Nodes: every hop endpoint, enriched via node_idx. Each chain also lends its from_time/
    to_time as a fallback clock for its first/last node when the timeline had none.
    Edges: (1) the hop edges (verbatim — the curated chains); then (2) any subgraph edge
    whose BOTH endpoints are already DAG nodes, copied verbatim. Deduped on
    (from,to,edge,evidence_span). Order is stable (insertion order).
    """
    node_ids = []          # preserves first-seen order
    seen_nodes = set()
    node_time = {}         # id → resolved time (chain fallback fills gaps)
    node_label = {}        # id → best label (hop label is a good fallback)

    edges = []
    seen_edges = set()

    def _remember_node(nid, label_hint):
        if not nid:
            return
        if nid not in seen_nodes:
            seen_nodes.add(nid)
            node_ids.append(nid)
        if label_hint and not node_label.get(nid):
            node_label[nid] = C._clean(label_hint)

    def _remember_edge(frm, to, etype, span, conf):
        if not frm or not to:
            return
        key = (frm, to, (etype or ""), (span or ""))
        if key in seen_edges:
            return
        seen_edges.add(key)
        edges.append({
            "from": frm,
            "to": to,
            "edge": etype,
            "evidence_span": C._clean(span) or None,
            "confidence": (round(float(conf), 3)
                           if isinstance(conf, (int, float)) else None),
            "style": _edge_style(etype),
            "opacity": _opacity(conf),
        })

    for ch in chains:
        hops = C.safe(ch.get("hops"))
        for h in hops:
            if not isinstance(h, dict):
                continue
            _remember_node(h.get("from"), h.get("from_label"))
            _remember_node(h.get("to"), h.get("to_label"))
            _remember_edge(h.get("from"), h.get("to"),
                           h.get("edge"), h.get("evidence_span"), None)
        # Chain endpoint times as a fallback clock for first/last hop node.
        if hops:
            first = hops[0].get("from") if isinstance(hops[0], dict) else None
            last = hops[-1].get("to") if isinstance(hops[-1], dict) else None
            if first and ch.get("from_time"):
                node_time.setdefault(first, ch.get("from_time"))
            if last and ch.get("to_time"):
                node_time.setdefault(last, ch.get("to_time"))

    # (2) subgraph edges that connect two DAG nodes (no explosion — only intra-DAG edges).
    sub = result.get("subgraph") or {}
    for e in C.safe(sub.get("edges")):
        if not isinstance(e, dict):
            continue
        frm, to = e.get("from"), e.get("to")
        if frm in seen_nodes and to in seen_nodes:
            _remember_edge(frm, to, e.get("type"),
                           e.get("evidence_span"), e.get("confidence"))

    # Materialize the node objects, grounded: label/integration from index, time from
    # timeline first then the chain fallback.
    nodes = []
    for nid in node_ids:
        info = node_idx.get(nid, {})
        label = info.get("label") or node_label.get(nid) or ""
        time = info.get("time") or node_time.get(nid)
        nodes.append({
            "id": nid,
            "label": label,
            "integration": info.get("integration"),
            "time": time,
            "type": info.get("type"),
            "ref": info.get("ref"),
        })
    return nodes, edges


def _swimlane(nodes, ctx):
    """Group the DAG nodes into lanes by their (scoped) integration, on the shared clock.

    A lane = one scoped tool that actually owns ≥1 DAG node. Lane events are sorted by
    time (timed events first, in chronological order; untimed events kept after, stable).
    Nodes without an integration (resolved entities like a person/version) go to no lane —
    they live only in the DAG, never in an invented lane.
    """
    scoped = ctx.get("scoped_tools") or set()
    lanes_map = {}   # integration → [event, ...]
    order = []       # integration first-seen order (stable, deterministic)
    for n in nodes:
        integ = n.get("integration")
        if not integ:
            continue
        # Honor scope when we have one; if scoped_tools is empty, fall back to any
        # integration the node actually carries (still grounded in the subgraph).
        if scoped and integ not in scoped:
            continue
        if integ not in lanes_map:
            lanes_map[integ] = []
            order.append(integ)
        lanes_map[integ].append({
            "id": n["id"],
            "label": n.get("label") or "",
            "time": n.get("time"),
            "time_label": C.fmt_dt(n.get("time")) if n.get("time") else None,
            "ref": n.get("ref"),
        })

    lanes = []
    for integ in order:
        evs = lanes_map[integ]
        # Chronological: timed events ascending by ISO string (ISO sorts lexicographically),
        # untimed kept after in stable order.
        timed = sorted((e for e in evs if e.get("time")), key=lambda e: e["time"])
        untimed = [e for e in evs if not e.get("time")]
        lanes.append({
            "integration": integ,
            "events": timed + untimed,
        })
    return lanes


def _steps(chains):
    """Ordered hop cards: from -> [edge: evidence_span] -> to, read off the chains.

    Each step is a grounded triple straight from a hop. Includes the chain's F# refs and
    a one-line human text for the card. No invention.
    """
    steps = []
    for ci, ch in enumerate(chains):
        for hi, h in enumerate(C.safe(ch.get("hops"))):
            if not isinstance(h, dict):
                continue
            edge = h.get("edge") or ""
            span = C._clean(h.get("evidence_span")) or None
            steps.append({
                "chain": ci,
                "hop": hi,
                "from": h.get("from"),
                "from_label": C._clean(h.get("from_label")),
                "edge": edge,
                "evidence_span": span,
                "to": h.get("to"),
                "to_label": C._clean(h.get("to_label")),
                "style": _edge_style(edge),
            })
    return steps


def _citations(chains, nodes):
    """The F#/E# refs touched by the chains/nodes (for the block's citation chips)."""
    cites = []
    seen = set()

    def _add(ref):
        if ref and ref not in seen:
            seen.add(ref)
            cites.append(ref)

    for ch in chains:
        _add(ch.get("from_ref"))
        _add(ch.get("to_ref"))
    for n in nodes:
        _add(n.get("ref"))
    return cites


def build(result, ctx):
    """Return a causal_chain Block, or None when the graph data isn't there.

    Block payload (kind=="causal_chain"):
      lanes:   swimlane [{integration, events:[{id,label,time,time_label,ref}]}]
      dag:     {nodes:[{id,label,integration,time,...}], edges:[{from,to,edge,
               evidence_span,confidence,style,opacity}]}
      steps:   ordered hop cards [{from,from_label,edge,evidence_span,to,to_label,style}]
    """
    result = result or {}
    ctx = ctx or {}

    chains = _chains_with_two_hops(result)

    node_idx = _node_index(result)
    nodes, edges = _collect_dag(chains, node_idx, result)

    # Gate (mirror sections._causal_ok): ≥1 chain with ≥2 hops, OR ≥3 connected DAG nodes
    # (a node is "connected" iff it is an endpoint of some DAG edge). If neither holds with
    # the curated chains, fall back to the raw subgraph connectivity check so the gate is
    # identical to the section's.
    connected = set()
    for e in edges:
        connected.add(e["from"])
        connected.add(e["to"])

    has_chain = len(chains) >= 1
    has_subgraph = len(connected) >= 3

    if not (has_chain or has_subgraph):
        # Last-resort: honor the exact section gate against the raw subgraph (≥3 connected
        # nodes there even if no curated chain reached them). If that also fails → None.
        sub = result.get("subgraph") or {}
        raw_connected = set()
        for e in C.safe(sub.get("edges")):
            if not isinstance(e, dict):
                continue
            if e.get("from"):
                raw_connected.add(e["from"])
            if e.get("to"):
                raw_connected.add(e["to"])
        if len(raw_connected) < 3:
            return None
        # We have a connected subgraph but no curated chains/edges to draw — nothing
        # grounded to render in a causal DAG → None (honest; another section covers it).
        return None

    if not nodes:
        return None

    lanes = _swimlane(nodes, ctx)
    steps = _steps(chains)
    cites = _citations(chains, nodes)

    dag = {"nodes": nodes, "edges": edges}

    reason = ("Tracing the verified edges from the change to the failures — every link is "
              "an edge in the evidence graph with its source span.")

    # Phase 4: attach the ordered, cited cause→effect NARRATIVE (ccb) when present — the DAG
    # shows WHO connects, the narrative tells the cause→effect STORY (mechanism per link +
    # hard/correlational + capped confidence + counter-evidence). Additive; grounded.
    narrative = result.get("causal_chain") if isinstance(result.get("causal_chain"), dict) else None

    return C.block(
        "causal_chain", "causal_chain",
        title="How it connects",
        reason=reason,
        citations=cites,
        confidence=ctx.get("conf"),     # the case confidence dict {level,score,why} (frontend footer)
        layer=2,
        lanes=lanes,
        dag=dag,
        steps=steps,
        narrative=narrative,            # ccb cause→effect story (its own capped string conf inside)
    )
