"""coverage.py — builds the `coverage` dict (lit / dimmed chips + trust_line).

OWNER: coverage agent. The 18-tool coverage strip: which connected sources actually
CONTRIBUTED to this investigation (lit chips) vs which stayed silent (dimmed chips),
plus the honest trust line "Based on data from N of 18 connected sources."

GROUNDED ONLY (O1): every value traces to a real field of `result` —
- a source counts as CONTRIBUTED iff it has `scope_signals > 0` in
  `integration_plan.integrations[]`, OR appears as a node integration in
  `subgraph.nodes[]`, OR shows up as the `integration` of an `events.by_source` key.
- `count` (records) prefers `scope_signals`; else the # of subgraph nodes for that
  integration; else the summed `events.by_source` count for its `integration/stream` keys.
- `streams` / `reasons` come straight from `integration_plan` when present, else are
  derived (grounded) from the subgraph / events keys that named the integration.
Nothing is invented. `empty` = the 18 fixed integrations minus `contributed`.

Deterministic: no LLM, no network, no randomness. Pure dict/list code over `result`.
"""

from .contract import safe

# The 18 connected sources, fixed order for the coverage strip (per AGENT_BRIEF).
FIXED_INTEGRATIONS = (
    "jira", "linear", "github", "gitlab", "zendesk", "intercom",
    "slack", "teams", "notion", "confluence", "figma", "gdrive",
    "stripe", "amplitude", "mixpanel", "posthog", "datadog", "sentry",
)
_FIXED_SET = set(FIXED_INTEGRATIONS)


def _coerce_int(value):
    """Best-effort non-negative int; None/garbage → 0. Never raises."""
    if value is None:
        return 0
    try:
        n = int(value)
    except (TypeError, ValueError):
        try:
            n = int(float(value))
        except (TypeError, ValueError):
            return 0
    return n if n > 0 else 0


def _plan_index(result):
    """integration -> its integration_plan entry (only valid, known integrations)."""
    plan = (result or {}).get("integration_plan") or {}
    out = {}
    for entry in safe(plan.get("integrations")):
        if not isinstance(entry, dict):
            continue
        name = entry.get("integration")
        if isinstance(name, str) and name in _FIXED_SET:
            out[name] = entry
    return out


def _subgraph_index(result):
    """integration -> {"count": #nodes, "streams": sorted set} from subgraph.nodes."""
    nodes = ((result or {}).get("subgraph") or {}).get("nodes")
    counts, streams = {}, {}
    for node in safe(nodes):
        if not isinstance(node, dict):
            continue
        name = node.get("integration")
        # Drop nulls / unknowns (e.g. the entity nodes with no integration).
        if not isinstance(name, str) or name not in _FIXED_SET:
            continue
        counts[name] = counts.get(name, 0) + 1
        stream = node.get("stream")
        if isinstance(stream, str) and stream:
            streams.setdefault(name, set()).add(stream)
    return {n: {"count": c, "streams": sorted(streams.get(n, set()))}
            for n, c in counts.items()}


def _events_source_index(result):
    """integration -> {"count": summed, "streams": sorted} from events.by_source.

    Each by_source row has key "integration/stream" + a count. We split on the FIRST
    '/' so a stream that itself contains '/' is preserved.
    """
    rows = ((result or {}).get("events") or {}).get("by_source")
    counts, streams = {}, {}
    for row in safe(rows):
        if not isinstance(row, dict):
            continue
        key = row.get("key")
        if not isinstance(key, str) or "/" not in key:
            continue
        name, stream = key.split("/", 1)
        if name not in _FIXED_SET:
            continue
        counts[name] = counts.get(name, 0) + _coerce_int(row.get("count"))
        if stream:
            streams.setdefault(name, set()).add(stream)
    return {n: {"count": c, "streams": sorted(streams.get(n, set()))}
            for n, c in counts.items()}


def build_coverage(result) -> dict:
    """Return the coverage dict: {total_tools, contributed[], empty[], trust_line}.

    Grounded only. A source is CONTRIBUTED iff it has scope_signals>0 in the plan, or
    appears in subgraph.nodes, or in events.by_source. Always returns a valid dict
    (the strip renders even on a sparse result); per-source fields degrade to grounded
    defaults rather than fabricating.
    """
    result = result or {}
    plan = _plan_index(result)
    sub = _subgraph_index(result)
    evt = _events_source_index(result)

    # Union of every grounded contributor, gated on real evidence:
    #   - plan entries only count when scope_signals > 0 (a 0-signal plan row is a
    #     candidate the investigation chose NOT to draw from → stays dimmed).
    #   - any subgraph node / events source is a real contribution.
    contributors = set(sub) | set(evt)
    for name, entry in plan.items():
        if _coerce_int(entry.get("scope_signals")) > 0:
            contributors.add(name)

    contributed = []
    # Emit in the fixed strip order so output is deterministic + UI-stable.
    for name in FIXED_INTEGRATIONS:
        if name not in contributors:
            continue
        entry = plan.get(name)
        scope_signals = _coerce_int(entry.get("scope_signals")) if entry else 0

        # count: prefer scope_signals; else subgraph node count; else events count.
        if scope_signals > 0:
            count = scope_signals
        elif name in sub:
            count = sub[name]["count"]
        else:
            count = evt.get(name, {}).get("count", 0)

        # streams: plan's declared streams win (richest); else what the subgraph /
        # events actually named for this integration. All grounded.
        streams = []
        if entry and entry.get("streams"):
            streams = [s for s in safe(entry.get("streams")) if isinstance(s, str)]
        elif name in sub and sub[name]["streams"]:
            streams = sub[name]["streams"]
        elif name in evt and evt[name]["streams"]:
            # Re-attach the integration prefix so the chip reads "github/commits".
            streams = [f"{name}/{s}" for s in evt[name]["streams"]]

        # reasons: the plan's scored reasons when present; else a grounded count note
        # so a subgraph/events-only contributor still explains WHY it's lit.
        reasons = []
        if entry and entry.get("reasons"):
            reasons = [r for r in safe(entry.get("reasons")) if isinstance(r, str)]
        elif name in sub:
            n = sub[name]["count"]
            reasons = [f"{n} node{'s' if n != 1 else ''} in retrieved subgraph"]
        elif name in evt:
            n = evt[name]["count"]
            reasons = [f"{n} event{'s' if n != 1 else ''} in scope"]

        contributed.append({
            "integration": name,
            "count": count,
            "streams": streams,
            "reasons": reasons,
        })

    contributed_names = {c["integration"] for c in contributed}
    empty = [name for name in FIXED_INTEGRATIONS if name not in contributed_names]

    return {
        "total_tools": len(FIXED_INTEGRATIONS),
        "contributed": contributed,
        "empty": empty,
        "trust_line": (
            f"Based on data from {len(contributed)} of "
            f"{len(FIXED_INTEGRATIONS)} connected sources."
        ),
    }
