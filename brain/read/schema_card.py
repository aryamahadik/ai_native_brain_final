"""schema_card.py — P2 "Ground the Menu" for Traversal V2 (Phase 0, foundation).

The deterministic schema slice of the loaded KG that an LLM planner SELECTS FROM — it
cannot invent a node / edge / field that is not here (the hallucination firewall starts
at the menu). Computed ENTIRELY from the in-memory KG (graph.KG) — no new I/O, no LLM,
fully reproducible. PURE READ; never mutates the graph.

Two parts:
  build_static_schema(kg)  — query-INDEPENDENT, cached on the KG (computed once):
      entity_types {type: count}            (the types that EXIST)
      edge_families {edge_type: count}      (the live families)
      edge_families_deferred {fam: present} (REFERENCES/SIMILAR_TO/TEMPORAL_NEAR — so a
                                             planner SEES they are unavailable)
      integration_streams {integration: {stream: count}}   (all 18, every stream)
      field_catalog {"integration·stream": [dotted field paths]}  (what to read; covers
                                             every (integration, stream) — exact, not sampled)
      umbrellas {node_id: {label, member_count, integration_spread}}  (the key planning
                                             signal: which tools each umbrella spans)
  build_menu(kg, query_emb=None, sub_q_embs=None)
      — the static schema + query-DEPENDENT ranking of the 9 umbrellas + top entity hubs
        by cosine. With query_emb=None it ranks by member_count / source_count (for
        static inspection).

Phase 0 ships this module ONLY as foundation — it is NOT wired into the live run until
Phase 2 (gated on config.TRAVERSAL_V2). `python3 -m brain.read.schema_card` prints the
static schema so it is verifiable across all 18 integrations. Robust by design: every
field is defensively read; a malformed / missing structured_fields, an empty umbrella,
a missing embedding, or a None query all degrade gracefully (never raise).
"""
import numpy as np

from .. import config
from . import graph as graph_mod

# The 3 weak edge families intentionally NOT materialized (§3b deferred). Surfaced in the
# menu (present:False) so a planner won't request a dead edge — and so the §3b decision is
# visible as data, not folklore.
_DEFERRED_EDGE_FAMILIES = ("REFERENCES", "SIMILAR_TO", "TEMPORAL_NEAR")


def _flatten_keys(obj, prefix, depth, max_depth, out):
    """Collect dotted field paths from a parsed structured_fields dict, to max_depth.
    We catalog WHICH fields occur (not their values), so a list/scalar records its key
    once; a nested dict recurses one level deeper (captures metadata.checkout_version,
    event_properties.error, commit.message, …). Defensive on any non-dict."""
    if not isinstance(obj, dict):
        return
    for k, v in obj.items():
        key = f"{prefix}{k}"
        out.add(key)
        if isinstance(v, dict) and depth < max_depth:
            _flatten_keys(v, f"{key}.", depth + 1, max_depth, out)


def build_static_schema(kg, force=False):
    """Query-independent schema slice. Cached on the KG object (computed once per load)."""
    cached = getattr(kg, "_schema_card_static", None)
    if cached is not None and not force:
        return cached

    nodes = getattr(kg, "nodes", {}) or {}
    edges = getattr(kg, "edges", []) or []
    signals = getattr(kg, "signals", {}) or {}

    # ── entity types (the live set) ──────────────────────────────────────────────
    entity_types = {}
    for n in nodes.values():
        if n.get("node_type") == "entity":
            et = n.get("entity_type") or "unknown"
            entity_types[et] = entity_types.get(et, 0) + 1

    # ── edge families (live counts + the deferred flags) ─────────────────────────
    edge_families = {}
    for e in edges:
        et = e.get("edge_type") or "unknown"
        edge_families[et] = edge_families.get(et, 0) + 1
    deferred = {f: (f in edge_families) for f in _DEFERRED_EDGE_FAMILIES}

    # ── integration → streams (+ counts) AND the per-(integration,stream) field catalog ─
    max_depth = max(1, int(getattr(config, "SCHEMA_CARD_FIELD_MAX_DEPTH", 2)))
    integration_streams = {}     # integration -> {stream: count}
    _fc_sets = {}                # "integration·stream" -> set(field paths)
    for s in signals.values():
        integ = s.get("integration") or "unknown"
        stream = s.get("stream") or "unknown"
        streams = integration_streams.setdefault(integ, {})
        streams[stream] = streams.get(stream, 0) + 1
        keys = _fc_sets.setdefault(f"{integ}·{stream}", set())
        sf = s.get("structured_fields")
        if isinstance(sf, dict):
            _flatten_keys(sf, "", 1, max_depth, keys)
    field_catalog = {key: sorted(ks) for key, ks in _fc_sets.items()}

    # ── umbrellas: member_count + integration spread (the load-bearing planning signal) ─
    # topic --SUBTOPIC_OF--> umbrella  ;  signal --HAS_TOPIC--> topic.
    topic_parent = {}            # topic_id -> umbrella_id
    for e in edges:
        if e.get("edge_type") == "SUBTOPIC_OF":
            child, parent = e.get("from_id"), e.get("to_id")
            if nodes.get(parent, {}).get("node_type") == "umbrella":
                topic_parent[child] = parent
    umbrellas = {}
    for nid, n in nodes.items():
        if n.get("node_type") == "umbrella":
            umbrellas[nid] = {
                "label": n.get("label"),
                "member_count": int(n.get("member_count") or 0),
                "integration_spread": {},
            }
    for e in edges:
        if e.get("edge_type") != "HAS_TOPIC":
            continue
        sig, topic = e.get("from_id"), e.get("to_id")
        umb = topic_parent.get(topic)
        if umb is None and nodes.get(topic, {}).get("node_type") == "umbrella":
            umb = topic                       # signal attached directly to an umbrella
        if umb is None or umb not in umbrellas:
            continue
        integ = (signals.get(sig, {}) or {}).get("integration") or nodes.get(sig, {}).get("integration")
        if not integ:
            continue
        spread = umbrellas[umb]["integration_spread"]
        spread[integ] = spread.get(integ, 0) + 1

    static = {
        "entity_types": dict(sorted(entity_types.items(), key=lambda kv: -kv[1])),
        "edge_families": dict(sorted(edge_families.items(), key=lambda kv: -kv[1])),
        "edge_families_deferred": deferred,
        "integration_streams": integration_streams,
        "field_catalog": field_catalog,
        "umbrellas": umbrellas,
        "counts": {
            "nodes": len(nodes), "edges": len(edges), "signals": len(signals),
            "integrations": len(integration_streams), "umbrellas": len(umbrellas),
            "entity_types": len(entity_types), "edge_families": len(edge_families),
        },
    }
    try:
        kg._schema_card_static = static
    except Exception:
        pass
    return static


def _cos(qvec, emb):
    """Cosine of two L2-normalized vectors (graph stores normalized embeddings)."""
    if qvec is None or emb is None:
        return None
    try:
        return float(np.dot(qvec, emb))
    except Exception:
        return None


def _hubs_from_topk(kg, res, k):
    """Normalize kg.topk_entities(...) output (tuple|dict) → hub dicts."""
    out = []
    for item in (res or [])[:k]:
        eid = cos = None
        if isinstance(item, (tuple, list)) and len(item) >= 2:
            eid, cos = item[0], item[1]
        elif isinstance(item, dict):
            eid = item.get("id") or item.get("node_id")
            cos = item.get("cosine", item.get("score"))
        if not eid:
            continue
        n = kg.nodes.get(eid, {})
        out.append({
            "node_id": eid, "label": n.get("label"), "entity_type": n.get("entity_type"),
            "source_count": int(n.get("source_count") or 0),
            "cosine": (round(float(cos), 3) if cos is not None else None),
        })
    return out


def build_menu(kg, query_emb=None, sub_q_embs=None, k_umbrellas=None, k_hubs=None):
    """The grounded menu: static schema + query-ranked umbrellas + entity hubs."""
    static = build_static_schema(kg)
    k_u = int(k_umbrellas or getattr(config, "SCHEMA_CARD_TOP_UMBRELLAS", 9))
    k_h = int(k_hubs or getattr(config, "SCHEMA_CARD_TOP_HUBS", 12))

    # umbrellas — ranked by cosine to the query if given, else by member_count.
    umb_items = []
    for nid, u in static["umbrellas"].items():
        emb = kg.nodes.get(nid, {}).get("emb")
        cos = _cos(query_emb, emb)
        umb_items.append({
            "node_id": nid, "label": u["label"], "member_count": u["member_count"],
            "integration_spread": u["integration_spread"],
            "cosine": (round(cos, 3) if cos is not None else None),
        })
    if query_emb is not None:
        umb_items.sort(key=lambda x: (x["cosine"] if x["cosine"] is not None else -1.0), reverse=True)
    else:
        umb_items.sort(key=lambda x: x["member_count"], reverse=True)

    # entity hubs — top by cosine (query) else by source_count.
    hubs = []
    if query_emb is not None and hasattr(kg, "topk_entities"):
        try:
            hubs = _hubs_from_topk(kg, kg.topk_entities(query_emb, k=k_h), k_h)
        except Exception:
            hubs = []
    if not hubs:
        ents = [n for n in kg.nodes.values() if n.get("node_type") == "entity"]
        ents.sort(key=lambda n: int(n.get("source_count") or 0), reverse=True)
        hubs = [{"node_id": None, "label": n.get("label"), "entity_type": n.get("entity_type"),
                 "source_count": int(n.get("source_count") or 0), "cosine": None} for n in ents[:k_h]]

    return {
        "umbrellas": umb_items[:k_u],
        "hubs": hubs,
        "entity_types": static["entity_types"],
        "edge_families": static["edge_families"],
        "edge_families_deferred": static["edge_families_deferred"],
        "integration_streams": static["integration_streams"],
        "field_catalog": static["field_catalog"],
        "counts": static["counts"],
    }


def _print_static(s):
    print("counts:", s["counts"])
    print("\nentity_types:", s["entity_types"])
    print("\nedge_families:", s["edge_families"])
    print("edge_families_deferred:", s["edge_families_deferred"])
    print(f"\nintegration_streams ({len(s['integration_streams'])} integrations):")
    for integ in sorted(s["integration_streams"]):
        print(f"  {integ}: {s['integration_streams'][integ]}")
    print(f"\nfield_catalog ({len(s['field_catalog'])} integration·stream pairs):")
    for key in sorted(s["field_catalog"]):
        flds = s["field_catalog"][key]
        print(f"  {key} ({len(flds)} fields): {flds[:12]}{' …' if len(flds) > 12 else ''}")
    print("\numbrellas:")
    for nid, u in s["umbrellas"].items():
        top = dict(sorted(u["integration_spread"].items(), key=lambda kv: -kv[1])[:6])
        print(f"  {u['label']}  members={u['member_count']}  spread={top}")


if __name__ == "__main__":
    kg = graph_mod.load()
    print("=== STATIC SCHEMA CARD (Traversal V2 · Phase 0) ===\n")
    _print_static(build_static_schema(kg))
