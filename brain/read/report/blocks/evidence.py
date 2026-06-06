"""blocks/evidence.py — evidence_table block from result.evidence_chain (+ entailment icon).

OWNER: evidence agent.

Reads `result.evidence_chain[]` — each item is
`{claim, cite:"F#"|"E#", node_id, entailed:bool, nli_score:float, timestamp:ISO}` — and
renders ONE `evidence_table` Block: one row per cited claim, with the source integration
(resolved from the subgraph node when the node_id is present there, else null), a date-first
timestamp, an entailment icon, and the raw nli_score.

Grounding (O1): every value traces to a field of `result`. A row is emitted only for a claim
that carries a real citation ref (`cite`) — the ref is the row's identity and its registry
pointer; a claim with no ref can't be cited or anchored, so it is dropped. The whole block
returns None when not a single citable row survives. Deterministic: pure dict/list work, no
LLM, no network, no randomness, no clock — `fmt_dt` is the only formatter and it never raises.

The `entail_icon` ternary (per the build task):
  - "confirms"     when the claim is NLI-entailed by its cited source (`entailed` truthy)
  - "correlates"   when not entailed but `nli_score` clears the investigation's relevance floor
  - "insufficient" otherwise (low / missing score)
The floor is read from `result.events.relevance_floor` (the same gate the investigation used);
it falls back to 0.0 only if that field is absent so the band stays grounded in `result`.
"""

from ..contract import block, fmt_dt, safe, conf_from_result

# Note: pick_viz lives in ..viz_select and is imported where a builder emits chart blocks.
# This builder emits a TABLE (no chart), so it is intentionally not imported here.


# Column metadata for the evidence_table (drives the frontend header + cell typing).
_COLUMNS = [
    {"key": "ref", "label": "Ref", "type": "ref"},
    {"key": "claim", "label": "Claim", "type": "text"},
    {"key": "integration", "label": "Source", "type": "integration"},
    {"key": "timestamp", "label": "When", "type": "date"},
    {"key": "entail_icon", "label": "Check", "type": "icon"},
    {"key": "nli_score", "label": "Score", "type": "score"},
]


def _entail_icon(entailed, nli_score, floor):
    """confirms (entailed) | correlates (score ≥ floor) | insufficient (otherwise)."""
    if entailed:
        return "confirms"
    if nli_score is not None:
        try:
            if float(nli_score) >= float(floor):
                return "correlates"
        except (TypeError, ValueError):
            pass
    return "insufficient"


def build(result, ctx):
    """Return an evidence_table Block, or None when there are no citable evidence rows."""
    result = result or {}
    chain = safe(result.get("evidence_chain"))
    if not chain:
        return None

    # Resolve integration from the subgraph node by node_id (only when that node exists there).
    subgraph = result.get("subgraph") or {}
    node_integration = {}
    for n in safe(subgraph.get("nodes")):
        if isinstance(n, dict) and n.get("id"):
            node_integration[n["id"]] = n.get("integration")

    # The relevance floor the investigation used; grounded in result.events, else neutral 0.0.
    events = result.get("events") or {}
    floor = events.get("relevance_floor")
    if not isinstance(floor, (int, float)):
        floor = 0.0

    rows = []
    citations = []
    for item in chain:
        if not isinstance(item, dict):
            continue
        ref = item.get("cite")
        # A claim with no citation ref has no registry anchor → cannot be a cited row.
        if not ref:
            continue
        ref = str(ref)

        node_id = item.get("node_id")
        # Integration only when the node_id actually resolves in the subgraph (else null).
        integration = node_integration.get(node_id) if node_id else None

        ts = item.get("timestamp")
        when = fmt_dt(ts) if ts else None

        nli = item.get("nli_score")
        nli_val = None
        if isinstance(nli, (int, float)):
            nli_val = round(float(nli), 3)

        entailed = bool(item.get("entailed"))

        rows.append({
            "ref": ref,
            "claim": item.get("claim") or "",
            "node_id": node_id,
            "integration": integration,
            "timestamp": when or None,
            "entail_icon": _entail_icon(entailed, nli_val, floor),
            "nli_score": nli_val,
        })
        citations.append(ref)

    # O1: no grounded rows → no block.
    if not rows:
        return None

    return block(
        "evidence-table", "evidence_table",
        title="Evidence",
        reason="Each cited claim is shown with its source and entailment check.",
        citations=citations,
        confidence=conf_from_result(result),
        layer=2,
        rows=rows,
        columns=_COLUMNS,
    )
