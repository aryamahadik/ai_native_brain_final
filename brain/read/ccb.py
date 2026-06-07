"""ccb.py — R8.6 CAUSAL CHAIN BUILDER (Phase 4).

Turns the GROUNDED graph artifacts (verified graph_chains + the derived event clock) into an
ORDERED, CITED cause→effect chain backing the primary hypothesis — DERIVED at query time,
NEVER stored (the §5/§7 firewall: only grounded pieces live in the KG; causality is a
query-time hypothesis). Three bands:

  ML ASSEMBLES (deterministic — no hallucination in link selection): every step is a real hop
  from a verified chain or a bound-subgraph edge, ORDERED by the derived event clock (cause
  precedes effect), each classified HARD (an asserted edge: REFERENCES / SHARED_ENTITY / REL_ /
  MENTIONS) vs CORRELATIONAL (TEMPORAL_NEAR / SIMILAR_TO — "correlates with", not "caused"),
  with a per-link confidence from edge trust.

  AI CITES (Mistral, gated, constrained): labels each step's MECHANISM in plain English + the
  one-line causal story — but only over the grounded stations it is handed (it can name no
  node/edge that isn't there). No LLM / no keys → deterministic relation labels.

  FIREWALL: the overall causal confidence is CAPPED at "medium" unless a step is a literal
  REFERENCES edge (the text itself asserts the link); counter-evidence (from the debate +
  the primary hypothesis's against-points) rides alongside, never hidden.

build(kg, query, pack, bound, reduced, r8, debate_out, event_scan) -> dict | None
"""
from .. import config
from . import graph as graph_mod, llm

_RELATION = {
    "REFERENCES": "references", "SHARED_ENTITY": "shares an entity with",
    "MENTIONS": "mentions", "SIMILAR_TO": "is similar to",
    "TEMPORAL_NEAR": "occurs close in time to",
}
_HARD_FLOOR = 0.7   # edge_trust ≥ this → an asserted ("hard") link; below → correlational


def _relation_label(edge):
    e = (edge or "").strip()
    if e.upper().startswith("REL_"):
        return e[4:].replace("_", " ").strip().lower() or "relates to"
    return _RELATION.get(e.upper(), "links to")


_ASSERTED_REL = {"causes", "caused_by", "fixes", "fixed_in", "blocks", "depends_on"}


def _kind(edge):
    """A link is 'hard' (ASSERTED) ONLY when the text literally asserts the relationship — a
    REFERENCES edge ("fixed in commit abc") or an extracted causal REL_ predicate. SHARED_ENTITY
    / MENTIONS / TEMPORAL_NEAR / SIMILAR_TO are CORRELATIONAL — they co-occur, they don't assert
    cause. (Audit #3: stop labeling a shared-entity link "asserted".) Flag-off → legacy
    trust-based split, byte-identical."""
    if not (config.TRAVERSAL_V2 and config.CAUSAL_RELEVANCE):
        return "hard" if graph_mod.edge_trust(edge) >= _HARD_FLOOR else "correlational"
    e = (edge or "").strip().upper()
    if e == "REFERENCES":
        return "hard"
    if e.startswith("REL_") and e[4:].lower() in _ASSERTED_REL:
        return "hard"
    return "correlational"


# ── WS1: relevance-weighted edge score (fixes the flat-trust 0.90>0.70 misrank) ──
import math as _math


def _endpoint_rel(kg, frm, to, query_emb):
    """Query-relevance of the WEAKEST endpoint (a chain is only as relevant as its least-
    relevant node) — cosine→[0,1]. 1.0 when unknown so an edge with no embeddings isn't
    penalized below its type_trust. Using the MIN (not mean) keeps a shared relevant endpoint
    from masking an off-query one."""
    if query_emb is None:
        return 1.0
    cs = [kg.cosine_to(query_emb, n) for n in (frm, to)]
    cs = [max(0.0, c) for c in cs if c is not None]
    return min(cs) if cs else 1.0


def _hub_factor(kg, frm, to):
    """Down-weight a link glued by a HIGH-DEGREE (generic) entity endpoint — but only the
    structural part; a relevant hub (promo-code) is rescued by its endpoint_relevance. Uses the
    O(1) adjacency degree. HUB_FLOOR..1.0."""
    if not config.CAUSAL_HUB_PENALTY:
        return 1.0
    degs = [len((getattr(kg, "adj", {}) or {}).get(n, []))
            for n in (frm, to) if (kg.get(n) or {}).get("node_type") == "entity"]
    if not degs:
        return 1.0
    floor = config.CAUSAL_HUB_FLOOR
    return floor + (1.0 - floor) / _math.log(_math.e + max(degs))


def _temporal_factor(kg, frm, to):
    """Cause-before-effect bonus; slight penalty if the 'effect' precedes the 'cause'; neutral
    when a timestamp is unknown (never penalize missing data)."""
    ta = kg.signal_timestamp(frm) if kg.is_signal(frm) else None
    tb = kg.signal_timestamp(to) if kg.is_signal(to) else None
    if ta and tb:
        return 1.0 if ta <= tb else 0.85
    return 1.0


def _edge_score(kg, frm, to, edge, query_emb):
    """Composite causal-link score — query-RELEVANCE is the dominant factor, edge type is a
    gentle modifier, and the hub penalty fires ONLY for an OFF-query generic hub (so a relevant
    hub like promo-code is never demoted). Flag-off (or no query_emb) → raw type_trust (today)."""
    base = graph_mod.edge_trust(edge)
    if not (config.TRAVERSAL_V2 and config.CAUSAL_RELEVANCE) or query_emb is None:
        return base
    rel = _endpoint_rel(kg, frm, to, query_emb)                 # weakest endpoint, [0,1]
    rf = config.CAUSAL_REL_FLOOR
    rel_term = rf + (1.0 - rf) * rel                            # relevance DOMINATES
    type_term = 0.6 + 0.4 * base                                # type_trust = gentle modifier (0.6–1.0)
    hub = _hub_factor(kg, frm, to) if (config.CAUSAL_HUB_PENALTY and rel < 0.40) else 1.0
    return round(rel_term * type_term * hub * _temporal_factor(kg, frm, to), 4)


def _clock(pack):
    """id → {time, ref, label, source} from the derived timeline (then facts as fallback)."""
    idx = {}
    for r in (pack.get("timeline") or []):
        if isinstance(r, dict) and r.get("id"):
            idx[r["id"]] = {"time": r.get("time"), "ref": r.get("ref"),
                            "label": r.get("label"), "source": r.get("source")}
    for f in (pack.get("facts") or []):
        if isinstance(f, dict) and f.get("id") and f["id"] not in idx:
            idx[f["id"]] = {"time": f.get("time"), "ref": f.get("ref"),
                            "label": f.get("label"), "source": f.get("source")}
    return idx


def _brief(kg, nid, clock):
    info = clock.get(nid) or {}
    t = info.get("time")
    if not t and kg.is_signal(nid):
        ts = kg.signal_timestamp(nid)
        t = ts.isoformat()[:19] if ts else None
    return {"id": nid, "ref": info.get("ref"),
            "label": (kg.label(nid) or info.get("label") or "")[:90],
            "integration": (kg.get(nid) or {}).get("integration"), "time": t}


def _collect_links(kg, pack, bound, query_emb):
    """Grounded links: verified graph_chains hops + bound edges WITHIN the chain's nodes (so
    a 200-edge SHARED_ENTITY hub never explodes). If there are no chains, fall back to the
    top-SCORE bound edges. Every link is copied verbatim — never invented. Each link carries a
    relevance-weighted `score` (WS1) used for ranking + confidence; `trust` kept for reference."""
    links, seen, chain_nodes = [], set(), set()

    def add(frm, to, edge, span):
        if not frm or not to or frm == to:
            return
        key = (frm, to, (edge or ""))
        if key in seen:
            return
        seen.add(key)
        links.append({"from": frm, "to": to, "edge": edge,
                      "evidence_span": (str(span)[:160] or None) if span else None,
                      "trust": graph_mod.edge_trust(edge), "kind": _kind(edge),
                      "score": _edge_score(kg, frm, to, edge, query_emb)})

    for ch in (pack.get("graph_chains") or []):
        for h in (ch.get("hops") or []):
            if isinstance(h, dict):
                chain_nodes.add(h.get("from"))
                chain_nodes.add(h.get("to"))
                add(h.get("from"), h.get("to"), h.get("edge"), h.get("evidence_span"))

    bedges = [e for e in (bound.get("edges") or []) if isinstance(e, dict)]
    if chain_nodes:
        for e in bedges:
            if e.get("from") in chain_nodes and e.get("to") in chain_nodes:
                add(e.get("from"), e.get("to"), e.get("type") or e.get("predicate"),
                    e.get("evidence_span"))
    else:
        # no curated chains — take the strongest grounded bound edges (by relevance score).
        scored = sorted(bedges, key=lambda x: -_edge_score(
            kg, x.get("from"), x.get("to"), x.get("type") or x.get("predicate"), query_emb))[:12]
        for e in scored:
            add(e.get("from"), e.get("to"), e.get("type") or e.get("predicate"),
                e.get("evidence_span"))
    return links


def _order_steps(kg, links, clock):
    """Order links into a time-respecting cause→effect sequence (untimed sort last), cap to
    CAUSAL_MAX_STEPS, materialize node briefs + relation/cites. Confidence + tie-break use the
    relevance-weighted SCORE (WS1), so a relevant link outranks an irrelevant high-trust one."""
    def tkey(nid):
        b = _brief(kg, nid, clock)
        return b["time"] or "9999-99-99"

    # WS1+ (audit #3b): drop clearly OFF-QUERY links BEFORE time-ordering, so an unrelated early
    # event (the April inventory event) can't lead the chain. Keep links ≥ MIN_SCORE AND
    # ≥ REL_FRACTION × the top link's score; never empty the chain (fall back to the top 2).
    if config.TRAVERSAL_V2 and config.CAUSAL_RELEVANCE and links:
        top = max(l.get("score", l["trust"]) for l in links)
        floor = max(config.CAUSAL_MIN_SCORE, config.CAUSAL_REL_FRACTION * top)
        kept = [l for l in links if l.get("score", l["trust"]) >= floor]
        links = kept if len(kept) >= 2 else sorted(
            links, key=lambda l: -l.get("score", l["trust"]))[:max(2, len(kept))]

    links = sorted(links, key=lambda l: (tkey(l["from"]), tkey(l["to"]), -l.get("score", l["trust"])))
    steps = []
    for i, l in enumerate(links[: int(getattr(config, "CAUSAL_MAX_STEPS", 8))]):
        a, b = _brief(kg, l["from"], clock), _brief(kg, l["to"], clock)
        cites = [r for r in (a.get("ref"), b.get("ref")) if r]
        steps.append({
            "order": i,
            "from": a, "to": b,
            "edge": l["edge"], "relation": _relation_label(l["edge"]),
            "kind": l["kind"], "confidence": round(float(l.get("score", l["trust"])), 2),
            "trust": round(float(l["trust"]), 2),
            "evidence_span": l["evidence_span"],
            "mechanism": None,                # filled by the AI pass (or left None)
            "cites": cites,
        })
    return steps


def _counter_evidence(r8, debate_out):
    """Grounded counter-points: the debate's counter_evidence + the primary hypothesis's
    against-points. De-duplicated, capped. Never hidden — a causal story shows what fights it."""
    out, seen = [], set()
    for c in (debate_out.get("counter_evidence") or []):
        s = str(c).strip()
        if s and s.lower() not in seen:
            seen.add(s.lower())
            out.append({"note": s, "source": "debate"})
    prim = next((h for h in (r8.get("hypotheses") or []) if h.get("id") == r8.get("primary")), None)
    for a in ((prim or {}).get("evidence_against") or []):
        s = str(a).strip()
        if s and s.lower() not in seen:
            seen.add(s.lower())
            out.append({"note": s, "source": "hypothesis"})
    return out[:6]


def _ai_mechanisms(query, steps, primary_statement):
    """Mistral labels each step's MECHANISM + a one-line story, constrained to the given
    grounded steps (indices only). Returns (story, {idx: mechanism}). Falls back to ({}, {})
    so the deterministic relation labels stand if the LLM is unavailable."""
    if not (config.CAUSAL_AI_MECHANISM and llm.have_keys()) or not steps:
        return None, {}
    lines = []
    for s in steps:
        lines.append(f'{s["order"]}: [{s["from"]["label"]}] --{s["edge"] or "link"}--> '
                     f'[{s["to"]["label"]}]' + (f' "{s["evidence_span"]}"' if s["evidence_span"] else ""))
    sys = ("You explain a CAUSAL chain that has ALREADY been assembled from a knowledge graph. "
           "You may ONLY describe the steps given by index — never invent a node, edge, number, "
           "or step, and never add a step that isn't listed. For each step write a short "
           "plain-English MECHANISM (how the left side leads to / relates to the right side), and "
           "one overall one-sentence STORY grounded only in these steps. Match the wording to the "
           "edge: a 'fixes'/'caused_by'/'references' edge may state the relationship directly; a "
           "shared-entity link means the two records 'both involve <that entity>' (NOT that one "
           "caused the other); a time/similarity link 'correlates with' — never assert cause for "
           "those.")
    user = (f"QUESTION: {query}\nWORKING HYPOTHESIS: {primary_statement}\n\nSTEPS:\n"
            + "\n".join(lines) +
            '\n\nReturn JSON: {"story":"...","mechanisms":{"0":"...","1":"..."}}')
    # causal mechanism labels feed the causal-chain artifact → deterministic REASON_MODEL.
    out = llm.complete_safe(user, model=config.REASON_MODEL, system=sys, json_mode=True,
                            max_tokens=600, default=None)
    if not isinstance(out, dict):
        return None, {}
    mech = {}
    for k, v in (out.get("mechanisms") or {}).items():
        try:
            mech[int(k)] = str(v)[:240]
        except (TypeError, ValueError):
            continue
    story = out.get("story")
    return (str(story)[:300] if story else None), mech


def _ai_verify_links(query, steps, primary_statement):
    """WS3 — classify each chain link causal | correlational | coincidental (one batched, cheap
    router-model call). DROP coincidental (the unrelated shared-entity link); promote to 'causal'
    ONLY when the edge is literal-text (REFERENCES / causal REL_) — a shared-entity link can never
    be upgraded to cause. No keys / LLM fail / empty result → steps unchanged (never empties)."""
    if not (config.TRAVERSAL_V2 and config.CAUSAL_VERIFY and llm.have_keys()) or not steps:
        return steps
    subset = steps[: int(getattr(config, "CAUSAL_VERIFY_MAX", 8))]
    lines = [f'{s["order"]}: [{s["from"]["label"]}] --{s["edge"] or "link"}--> '
             f'[{s["to"]["label"]}]' + (f' "{s["evidence_span"]}"' if s["evidence_span"] else "")
             for s in subset]
    sys = ("Classify each link's relationship FOR THIS QUESTION as exactly causal, correlational, "
           "or coincidental. 'causal' = the evidence literally states cause / fix / dependency; "
           "'coincidental' = only a generic shared entity, unrelated to the question; otherwise "
           "'correlational'. Default to correlational (or coincidental) when unsure — never invent cause.")
    user = (f"QUESTION: {query}\nWORKING HYPOTHESIS: {primary_statement}\n\nLINKS:\n"
            + "\n".join(lines) +
            '\n\nReturn JSON {"verdicts":{"0":"causal|correlational|coincidental", ...}}')
    out = llm.complete_safe(user, model=config.READ_ROUTER_MODEL, system=sys, json_mode=True,
                            max_tokens=400, default=None)
    verdicts = (out or {}).get("verdicts") if isinstance(out, dict) else None
    if not verdicts:
        return steps
    kept = []
    for s in steps:
        v = str(verdicts.get(str(s["order"]), "")).strip().lower()
        if v == "coincidental":
            continue                                   # drop the unrelated link
        if v == "causal" and s.get("kind") == "hard":  # promote ONLY with a literal-text edge
            s["verified"] = "causal"
        elif v in ("causal", "correlational"):
            s["kind"], s["verified"] = "correlational", "correlational"
        else:
            s["verified"] = None
        kept.append(s)
    kept = kept or steps                               # never empty the chain
    for i, s in enumerate(kept):
        s["order"] = i
    return kept


def _cap_confidence(steps, debate_out):
    """Overall causal confidence — the debate verdict, CAPPED at 'medium' unless a step is a
    literal REFERENCES edge (the text itself asserts the link). Matches the §0d firewall."""
    conf = (debate_out.get("confidence") or "medium").strip().lower()
    has_reference = any((s.get("edge") or "").upper() == "REFERENCES" for s in steps)
    if conf == "high" and not has_reference:
        conf = "medium"
    return conf


def build(kg, query, pack, bound, reduced, r8, debate_out, event_scan=None, query_emb=None):
    """Assemble the ordered, cited cause→effect chain, or None when there's nothing grounded
    to connect (honest — another section carries the answer). query_emb (WS1) reweights links
    by query-relevance so a relevant link outranks an irrelevant high-trust one."""
    pack, bound, r8, debate_out = pack or {}, bound or {}, r8 or {}, debate_out or {}
    clock = _clock(pack)
    links = _collect_links(kg, pack, bound, query_emb)
    if not links:
        return None
    steps = _order_steps(kg, links, clock)
    if len(steps) < 1:
        return None

    primary = next((h for h in (r8.get("hypotheses") or []) if h.get("id") == r8.get("primary")),
                   (r8.get("hypotheses") or [{}])[0] if r8.get("hypotheses") else {})
    steps = _ai_verify_links(query, steps, primary.get("statement", ""))   # WS3: drop coincidental
    if not steps:
        return None
    story, mech = _ai_mechanisms(query, steps, primary.get("statement", ""))
    for s in steps:
        if s["order"] in mech:
            s["mechanism"] = mech[s["order"]]

    hard = sum(1 for s in steps if s["kind"] == "hard")
    return {
        "hypothesis": primary.get("statement", ""),
        "story": story,
        "confidence": _cap_confidence(steps, debate_out),
        "steps": steps,
        "counter_evidence": _counter_evidence(r8, debate_out),
        "stats": {"steps": len(steps), "hard": hard, "correlational": len(steps) - hard,
                  "verified": sum(1 for s in steps if s.get("verified"))},
        "derived_at_query_time": True,
    }
