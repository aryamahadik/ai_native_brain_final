"""R10.5 — Investigation visualizations (deterministic, grounded).

Builds an interactive viz spec from REAL investigation artifacts — timeline, graph chains,
telemetry, bounded subgraph, hypotheses. No image generation; the frontend renders these as
code-built interactive charts/graphs. Which panels appear is rule-selected from what data
exists for THIS query (accurate > LLM guessing).
"""
from .. import config
from . import casefile


def _clean(s, n=56):
    s = casefile.strip_md(s)        # the ONE markdown sanitizer (Phase 1 / FIX 4)
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "…"


def _timeline_events(kg, rows, limit=24, ref_to_id=None):
    out = []
    for r in rows[:limit]:
        if not r.get("time") or r["time"] in ("time-unknown", None):
            continue
        # pack timeline rows carry ref but no node id — recover it so rows are clickable
        nid = r.get("id") or (ref_to_id or {}).get(r.get("ref"))
        n = kg.get(nid) or {} if nid else {}
        out.append({
            "id": nid,
            "time": r["time"],
            "label": _clean(r.get("label") or "", 90),
            "source": r.get("source") or n.get("integration") or "?",
            "ref": r.get("ref"),
            "tag": r.get("tag"),                 # reasoner classification (Phase 1 / FIX 1)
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
        # Phase 1 / FIX 3: the verdict shown in widgets is the narrative-derived root_cause
        # (One Brain) — sanitized but NOT truncated to a fragment (was 160 chars, cut mid-
        # sentence). 500 matches the contract's verdict cap.
        "items": items,
        "root_cause": _clean(result.get("root_cause") or "", 500),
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


_PANEL_PROGRESS = {
    "timeline": "Plotting the event timeline",
    "flow": "Drawing the causal flow",
    "impact": "Charting scoped telemetry",
    "graph": "Mapping the evidence network",
    "hypotheses": "Laying out competing theories",
}

_PANEL_NOUN = {
    "timeline": "an event timeline",
    "flow": "a causal flow diagram",
    "impact": "impact metrics from telemetry",
    "graph": "an evidence network map",
    "hypotheses": "a theories board",
}


def preview_panels(kg, query, evidence_pack, result):
    """Fast scan — which viz panels will be built (no heavy data)."""
    ctx = _query_context(query)
    pack = evidence_pack or {}
    planned = []

    timeline_rows = pack.get("timeline") or result.get("timeline") or []
    # Plan from the SAME rows the builder renders (the reasoner's cited contract rows) —
    # gating on raw pack['timeline'] skipped the panel on runs where the cited facts were
    # outside the oldest-40 cap (the "vanishing timeline"). Contract rows always render.
    _rows, _fc = casefile.contract_timeline_rows(pack, result.get("case_file"))
    if not _fc:
        _rows, _fc = casefile.select_timeline(timeline_rows, result.get("case_file"))
    _plan_rows = _rows or timeline_rows
    if len(_timeline_events(kg, _plan_rows, ref_to_id=pack.get("ref_to_id"))) >= (1 if _fc else 2):
        planned.append({"type": "timeline", "label": "Timeline", "progress": _PANEL_PROGRESS["timeline"]})

    # 'flow' (Causal chain) chart removed by request — not planned, not built.
    events = result.get("events")
    if events and events.get("total_events"):
        planned.append({"type": "impact", "label": "Metrics", "progress": _PANEL_PROGRESS["impact"]})

    subgraph = result.get("subgraph") or {}
    sg_nodes, sg_links = _subgraph_viz_data(subgraph)
    if len(sg_nodes) >= 3 and sg_links:
        planned.append({"type": "graph", "label": "Network", "progress": _PANEL_PROGRESS["graph"]})

    hyps = result.get("hypotheses") or []
    if len(hyps) >= 2:
        planned.append({"type": "hypotheses", "label": "Theories", "progress": _PANEL_PROGRESS["hypotheses"]})

    cap = getattr(config, "VIZ_MAX_PANELS", 5)
    return planned[:cap]


def opening_cot(query, planned):
    """Claude-style reasoning before building charts."""
    if not planned:
        return ("The written case file covers this well — I don't need extra charts for "
                "this particular question.")
    ctx = _query_context(query)
    if ctx["checkout"]:
        hook = ("I've traced the checkout failure — let me put together a few graphs so "
                "the sequence and impact are easier to follow.")
    elif ctx["quality"]:
        hook = ("I've mapped the production issues — let me build a few views to make "
                "the pattern clearer.")
    else:
        hook = ("I have a solid read on this — let me make some graphs for better understanding.")

    nouns = [_PANEL_NOUN.get(p["type"], p["label"].lower()) for p in planned]
    if len(nouns) == 1:
        plan = f"I'll start with {nouns[0]}."
    elif len(nouns) == 2:
        plan = f"I'll build {nouns[0]} and {nouns[1]}."
    else:
        plan = "I'll build " + ", ".join(nouns[:-1]) + f", and {nouns[-1]}."

    return f"{hook} {plan}"


def progress_cot(opening, step_label, done, total):
    """Live step line while each chart is assembled."""
    return f"{opening}\n\n→ **{step_label}** ({done}/{total})"


def step_running_cot(opening, tool, step_label, step, total):
    """Claude Code-style tool invocation line."""
    return f"{opening}\n\n→ **{tool}** — {step_label} ({step}/{total})"


def step_done_cot(step_label, panel):
    if panel:
        return f"✓ {step_label} — assembled from grounded evidence."
    return f"✓ {step_label} — skipped (not enough scoped data)."


def done_cot(panels):
    if not panels:
        return "No charts needed — the narrative answer is enough on its own."
    names = [_PANEL_NOUN.get(p.get("type"), p.get("type", "chart")) for p in panels]
    if len(names) == 1:
        return f"Done — {names[0]} is ready below the answer."
    return f"Done — {len(names)} views ready ({', '.join(names)}). They'll appear below the answer."


_STAGE_FOR_TYPE = {
    "timeline": {
        "stage": "viz_timeline", "title": "Building timeline view", "icon": "clock",
        "tool": "create_timeline", "progress": _PANEL_PROGRESS["timeline"],
    },
    "flow": {
        "stage": "viz_flow", "title": "Building causal flow", "icon": "flow",
        "tool": "create_flow", "progress": _PANEL_PROGRESS["flow"],
    },
    "impact": {
        "stage": "viz_impact", "title": "Charting impact metrics", "icon": "chart-bar",
        "tool": "create_metrics", "progress": _PANEL_PROGRESS["impact"],
    },
    "graph": {
        "stage": "viz_graph", "title": "Mapping evidence network", "icon": "network",
        "tool": "create_graph", "progress": _PANEL_PROGRESS["graph"],
    },
    "hypotheses": {
        "stage": "viz_theories", "title": "Laying out competing theories", "icon": "lightbulb",
        "tool": "create_theories", "progress": _PANEL_PROGRESS["hypotheses"],
    },
}


def _build_panel(panel_type, kg, query, pack, result):
    """Build one viz panel from investigation artifacts (deterministic)."""
    ctx = _query_context(query)
    if panel_type == "timeline":
        timeline_rows = pack.get("timeline") or result.get("timeline") or []
        # Phase 1 / FIX 1 — One Brain: rows come from the REASONER's own citations.
        # Primary: built directly from the cited refs' facts (own timestamps — immune to
        # the oldest-first cap on pack['timeline']). Secondary: filter pack rows by the
        # contract. Fallback: all rows, so the panel never vanishes.
        cfd = result.get("case_file")
        sel_rows, from_contract = casefile.contract_timeline_rows(pack, cfd)
        if not from_contract:
            sel_rows, from_contract = casefile.select_timeline(timeline_rows, cfd)
        tl_events = _timeline_events(kg, sel_rows, ref_to_id=pack.get("ref_to_id"))
        # Contract rows are the reasoner's own role-tagged citations — always render them;
        # only the no-contract fallback keeps the ≥2 floor (a 1-row uncited table is noise).
        if len(tl_events) < (1 if from_contract else 2):
            return None
        reason = "Multiple timestamped records — a timeline clarifies cause-before-effect."
        if from_contract:
            reason = "The records the answer actually cites, in time order — tagged by their role."
        elif ctx["deploy"]:
            reason = "Deploy/release signals with timestamps — walk the sequence visually."
        return {
            "id": "timeline", "type": "timeline",
            "title": "Timeline — what happened when", "reason": reason,
            "data": {"events": tl_events, "from_contract": from_contract},
        }
    if panel_type == "flow":
        chains = pack.get("graph_chains") or []
        flow_nodes, flow_links = _chains_to_graph(chains, kg, pack)
        flow_blocks, flow_edges = _chains_to_blocks(chains, kg, pack)
        if not (flow_blocks and flow_edges):
            return None
        return {
            "id": "causal_flow", "type": "flow",
            "title": "Causal chain — how records link",
            "reason": "Grounded graph paths connect deploy → symptom → user impact.",
            "data": {"blocks": flow_blocks, "edges": flow_edges,
                     "nodes": flow_nodes, "links": flow_links},
        }
    if panel_type == "impact":
        events = result.get("events")
        if not (events and events.get("total_events")):
            return None
        title = "Measured impact"
        if ctx["checkout"]:
            title = "Checkout impact (telemetry)"
        elif ctx["quality"]:
            title = "Production impact (scoped telemetry)"
        return {
            "id": "impact", "type": "impact", "title": title,
            "reason": "Real event counts from scoped telemetry — not estimates.",
            "data": _impact_viz_data(events),
        }
    if panel_type == "graph":
        subgraph = result.get("subgraph") or {}
        sg_nodes, sg_links = _subgraph_viz_data(subgraph)
        if len(sg_nodes) < 3 or not sg_links:
            return None
        return {
            "id": "evidence_graph", "type": "graph",
            "title": "Evidence network",
            "reason": f"{len(sg_nodes)} grounded records and how they connect in the KG.",
            "data": {"nodes": sg_nodes, "links": sg_links},
        }
    if panel_type == "hypotheses":
        hyps = result.get("hypotheses") or []
        if len(hyps) < 2:
            return None
        return {
            "id": "hypotheses", "type": "hypotheses",
            "title": "Theories tested",
            "reason": "Competing explanations the jury scored — one wins, others ruled out.",
            "data": _hypothesis_viz_data(hyps, {
                "root_cause": result.get("root_cause"),
                "confidence": result.get("confidence"),
                "primary": result.get("primary"),
            }),
        }
    return None


_CHART_DESC = {
    "timeline": "a chronological timeline of the key timestamped records — what happened when",
    "impact": "the measured telemetry impact — failure/success counts, per-version failure rate, top errors",
    "flow": "the causal-chain diagram — how the records connect (change → symptom → impact)",
    "graph": "the evidence network — the grounded records and how they link in the graph",
    "hypotheses": "the competing theories that were tested and which one won",
}


def chart_menu(kg, query, pack, bound, hypotheses, events):
    """GROUNDED charts available for THIS investigation (data-presence gated). Returns
    [{ref, title, desc}] — the menu the LLM picks from. The chart DATA is built later by
    _build_panel, never by the LLM (no fabrication)."""
    pack = pack or {}
    menu = []
    if len(_timeline_events(kg, pack.get("timeline") or [])) >= 2:
        menu.append({"ref": "timeline", "title": "Timeline", "desc": _CHART_DESC["timeline"]})
    if events and events.get("total_events"):
        menu.append({"ref": "impact", "title": "Measured impact", "desc": _CHART_DESC["impact"]})
    # 'flow' (Causal chain) chart removed by request — never offered to the LLM, never built.
    # Graph gate matches the BUILDER's gate (nodes ≥3 AND edges exist) so the model is never
    # offered a [[CHART:graph]] the builder then refuses (Phase 1 / FIX 2). The final
    # enforcement is in investigate_all: unbuilt markers are stripped from the answer.
    if len((bound or {}).get("nodes") or []) >= 3 and (bound or {}).get("edges"):
        menu.append({"ref": "graph", "title": "Evidence network", "desc": _CHART_DESC["graph"]})
    if len(hypotheses or []) >= 2:
        menu.append({"ref": "hypotheses", "title": "Theories tested", "desc": _CHART_DESC["hypotheses"]})
    return menu


def build_all_visualizations(kg, query, evidence_pack, result, on_stage=None):
    """Build viz panels one at a time, emitting a live stage event per tool step."""
    pack = evidence_pack or {}
    planned = preview_panels(kg, query, pack, result)
    opening = opening_cot(query, planned)
    visualizations = []
    total = max(len(planned), 1)

    if on_stage:
        on_stage("viz_plan", "running", opening, {"planned": planned, "tool": "plan_visuals"})

    if not planned:
        if on_stage:
            on_stage("viz_plan", "done", opening, {"planned": []})
            on_stage("viz_ready", "done", done_cot([]), {"visualizations": []})
        return []

    if on_stage:
        on_stage("viz_plan", "done", opening, {"planned": planned})

    for i, p in enumerate(planned):
        ptype = p["type"]
        meta = _STAGE_FOR_TYPE.get(ptype, {})
        stage_key = meta.get("stage", f"viz_{ptype}")
        step_label = p.get("progress") or meta.get("progress", ptype)
        tool = meta.get("tool", f"create_{ptype}")
        if on_stage:
            on_stage(
                stage_key, "running",
                step_running_cot(opening, tool, step_label, i + 1, total),
                {"panel_type": ptype, "tool": tool},
            )
        panel = _build_panel(ptype, kg, query, pack, result)
        if panel:
            visualizations.append(panel)
        if on_stage:
            on_stage(
                stage_key, "done",
                step_done_cot(step_label, panel),
                {"panel": {"type": ptype, "title": (panel or {}).get("title")}},
            )

    cap = getattr(config, "VIZ_MAX_PANELS", 5)
    visualizations = visualizations[:cap]
    if on_stage:
        on_stage(
            "viz_ready", "done", done_cot(visualizations),
            {"visualizations": [{"id": v.get("id"), "type": v.get("type"),
                                 "title": v.get("title")} for v in visualizations]},
        )
    return visualizations


def plan_visualizations(kg, query, evidence_pack, result, on_progress=None):
    """Return ordered list of viz panels grounded in this investigation's data."""
    ctx = _query_context(query)
    pack = evidence_pack or {}
    vizs = []
    steps = []

    def tick(label):
        steps.append(label)
        if on_progress:
            on_progress(len(steps), max(len(steps) + 2, 6))

    timeline_rows = pack.get("timeline") or result.get("timeline") or []
    tl_events = _timeline_events(kg, timeline_rows)
    if len(tl_events) >= 2:
        tick("timeline")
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
        tick("flow")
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
        tick("impact")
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
        tick("graph")
        vizs.append({
            "id": "evidence_graph",
            "type": "graph",
            "title": "Evidence network",
            "reason": f"{len(sg_nodes)} grounded records and how they connect in the KG.",
            "data": {"nodes": sg_nodes, "links": sg_links},
        })

    hyps = result.get("hypotheses") or []
    if len(hyps) >= 2:
        tick("hypotheses")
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
