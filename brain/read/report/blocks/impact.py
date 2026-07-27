"""blocks/impact.py — impact charts from result.events.

OWNER: impact agent. Emits a LIST of grounded chart Blocks straight off
`result.events`, each one a different cut of the measured event data:

  1. version cohort  — version_breakdown → failure-vs-success grouped/stacked bars
                        per version, the BAD version flagged (the cohort split).
  2. outcome split   — by_outcome → failure/success/neutral donut.
  3. top events      — by_event_name → top ~8 horizontal bars (ranked).
  4. top errors      — top_errors  → horizontal bars / table.

Grounded only (O1): every value in every series traces to a field of
`result.events`. Empty-source cuts are SKIPPED (no chart on no data); the whole
builder returns None when events carries none of version_breakdown /
by_event_name / top_errors. Citations are attached only when a surfaced number
literally matches an evidence_chain claim. Deterministic — no LLM / network /
randomness. All chart shapes built via contract.chart_block + viz_select.pick_viz.
"""

from .. import contract
from ..viz_select import pick_viz

# How many event-name bars to surface (the brief's "top ~8").
_TOP_EVENTS = 8


def _num(v):
    """Coerce v to a number if it cleanly is one, else None. None-safe, never raises."""
    if isinstance(v, bool):  # bools are ints in Python; never count True/False
        return None
    if isinstance(v, (int, float)):
        return v
    return None


def _cite_for_number(result, *numbers):
    """Return the FIRST evidence_chain cite whose claim literally contains every one
    of `numbers` (stringified), else None.

    Mirrors the grounded citation rule used in kpis.py: a chart is only annotated
    with a citation when the exact figure it shows appears verbatim in a verified
    claim — never a guessed reference.
    """
    wanted = [str(n) for n in numbers if n is not None]
    if not wanted:
        return None
    for e in contract.safe(result.get("evidence_chain")):
        if not isinstance(e, dict):
            continue
        cite = e.get("cite")
        if not cite:
            continue
        claim = str(e.get("claim", ""))
        if all(w in claim for w in wanted):
            return str(cite)
    return None


def _version_cohort(result, events):
    """Grouped/stacked bars of failure vs success per version (the cohort split).

    Series shape "[version,outcome,count]" — one (version, outcome, count) triple
    per cell, taken straight from version_breakdown's `failure`/`success` integers.
    The worst version (highest grounded failure_pct, tie-broken by raw failures) is
    flagged in `encoding.highlight` so the frontend can call it out. Returns None if
    version_breakdown is empty or no row carries a real failure/success count.
    """
    rows = contract.safe(events.get("version_breakdown"))
    if not rows:
        return None

    series = []          # [version, outcome, count]
    versions = []        # ordered version labels actually plotted
    worst = None         # (failure_pct, failures, version)
    for r in rows:
        if not isinstance(r, dict):
            continue
        version = r.get("version")
        fail = _num(r.get("failure"))
        succ = _num(r.get("success"))
        if version is None or (fail is None and succ is None):
            continue
        vlabel = str(version)
        versions.append(vlabel)
        if fail is not None:
            series.append([vlabel, "failure", fail])
        if succ is not None:
            series.append([vlabel, "success", succ])
        # Track the worst version by grounded failure_pct (then raw failures).
        fpct = _num(r.get("failure_pct"))
        key = (fpct if fpct is not None else -1.0, fail if fail is not None else -1)
        if fail and (worst is None or key > worst[:2]):
            worst = (key[0], key[1], vlabel)

    # A chart of ONE data point is not a comparison — a grouped bar with a single release, a
    # donut that is one 100%% ring, a bar chart with one bar. It carries no information the
    # surrounding prose doesn't already state, and in a shipped report it reads as broken. The
    # rest of this pipeline already refuses at <2 (`_sec_source_mix`, the measure trend,
    # `charts_svg._line`, the timeline, the causal chain); these three were the exceptions.
    if len(series) < 2:
        return None

    bad_version = worst[2] if worst else None
    # Cite E4 only when the worst version's grounded failure_pct + version-tagged
    # total both appear in a claim (the fixture's "95.7% of 188 …" → E4).
    cite = None
    if bad_version:
        bad_row = next(
            (r for r in rows if isinstance(r, dict) and str(r.get("version")) == bad_version),
            None,
        )
        if bad_row is not None:
            cite = _cite_for_number(
                result, _num(bad_row.get("failure_pct")), _num(bad_row.get("total"))
            )

    primary, alts = pick_viz(
        "[version,outcome,count]", "comparison", None,
        n_series=2, cardinality=len(versions),
    )
    if primary is None:
        return None

    reason = "Failure vs success per release version — the cohort split"
    if bad_version:
        reason += f"; {bad_version} carries the failures"

    return contract.chart_block(
        "impact_version_cohort",
        type=primary,
        alternatives=alts,
        data_shape="[version,outcome,count]",
        data={"series": series, "versions": versions},
        title="Failures by release version",
        reason=reason + ".",
        encoding={
            "x": "version",
            "y": "count",
            "color": "outcome",
            "highlight": bad_version,
        },
        territory="analytics",
        citations=[cite] if cite else None,
        layer=2,
    )


def _outcome_donut(result, events):
    """Failure / success / neutral donut from by_outcome.

    Series shape "[category,value]" — (outcome, count) per slice. Returns None when
    by_outcome is empty or no row carries a real count.
    """
    rows = contract.safe(events.get("by_outcome"))
    if not rows:
        return None

    series = []  # [category, value]
    for r in rows:
        if not isinstance(r, dict):
            continue
        key = r.get("key")
        count = _num(r.get("count"))
        if key is None or count is None:
            continue
        series.append([str(key), count])

    # A chart of ONE data point is not a comparison — a grouped bar with a single release, a
    # donut that is one 100%% ring, a bar chart with one bar. It carries no information the
    # surrounding prose doesn't already state, and in a shipped report it reads as broken. The
    # rest of this pipeline already refuses at <2 (`_sec_source_mix`, the measure trend,
    # `charts_svg._line`, the timeline, the causal chain); these three were the exceptions.
    if len(series) < 2:
        return None

    primary, alts = pick_viz(
        "[category,value]", "breakdown", None, cardinality=len(series),
    )
    if primary is None:
        return None

    # Cite E2 only when the surfaced failure count matches the "164 … failed" claim?
    # by_outcome carries event counts (193 failures), not the actor figure E2 names,
    # so no citation is derivable here without inventing the link — leave it bare.
    return contract.chart_block(
        "impact_outcome_split",
        type=primary,
        alternatives=alts,
        data_shape="[category,value]",
        data={"series": series},
        title="Outcome split",
        reason="Share of analyzed events that failed, succeeded, or were neutral.",
        encoding={"x": "category", "y": "value", "color": "category"},
        layer=2,
    )


def _top_events(result, events):
    """Top ~8 event names by count, descending, as horizontal bars.

    Series shape "[entity,value]" — (event_name, count). Sorted by count desc (stable
    on ties by original order) and capped at _TOP_EVENTS. Returns None when
    by_event_name is empty or no row carries a real count.
    """
    rows = contract.safe(events.get("by_event_name"))
    if not rows:
        return None

    cleaned = []  # (count, [name, count])
    for r in rows:
        if not isinstance(r, dict):
            continue
        key = r.get("key")
        count = _num(r.get("count"))
        if key is None or count is None:
            continue
        cleaned.append((count, [str(key), count]))

    # A chart of ONE data point is not a comparison — a grouped bar with a single release, a
    # donut that is one 100%% ring, a bar chart with one bar. It carries no information the
    # surrounding prose doesn't already state, and in a shipped report it reads as broken. The
    # rest of this pipeline already refuses at <2 (`_sec_source_mix`, the measure trend,
    # `charts_svg._line`, the timeline, the causal chain); these three were the exceptions.
    if len(cleaned) < 2:
        return None

    # Descending by count; Python's sort is stable so equal counts keep source order.
    cleaned.sort(key=lambda c: c[0], reverse=True)
    series = [pair for _, pair in cleaned[:_TOP_EVENTS]]

    primary, alts = pick_viz(
        "[entity,value]", "ranking", None, cardinality=len(series),
    )
    if primary is None:
        return None

    return contract.chart_block(
        "impact_top_events",
        type=primary,
        alternatives=alts,
        data_shape="[entity,value]",
        data={"series": series},
        title="Most frequent events",
        reason="The event types that dominate the analyzed window, most frequent first.",
        encoding={"x": "value", "y": "entity", "orientation": "horizontal"},
        layer=2,
    )


def _top_errors(result, events):
    """Top error messages by count as horizontal bars (with a table alternative).

    Series shape "[entity,value]" — (message, count), descending. Returns None when
    top_errors is empty or no row carries a real count.
    """
    rows = contract.safe(events.get("top_errors"))
    if not rows:
        return None

    cleaned = []  # (count, [message, count])
    for r in rows:
        if not isinstance(r, dict):
            continue
        msg = r.get("message")
        count = _num(r.get("count"))
        if msg is None or count is None:
            continue
        cleaned.append((count, [str(msg), count]))

    if not cleaned:
        return None

    cleaned.sort(key=lambda c: c[0], reverse=True)
    series = [pair for _, pair in cleaned]

    # Cite E5 only when the top error's count matches the "appeared 62 times" claim.
    top_msg, top_count = series[0][0], series[0][1]
    cite = _cite_for_number(result, top_count)

    primary, alts = pick_viz(
        "[entity,value]", "ranking", None, cardinality=len(series),
    )
    if primary is None:
        return None

    return contract.chart_block(
        "impact_top_errors",
        type=primary,
        alternatives=alts,
        data_shape="[entity,value]",
        data={"series": series},
        title="Top errors",
        reason=f"The errors thrown during the failures — {top_msg} leads.",
        encoding={"x": "value", "y": "entity", "orientation": "horizontal"},
        territory="observability",
        citations=[cite] if cite else None,
        layer=2,
    )


def build(result, ctx):
    """Return a LIST of chart Blocks | None.

    None when `events` carries none of version_breakdown / by_event_name /
    top_errors (the section gate has nothing to draw). Otherwise emits every cut
    whose source field actually has data; empty-source cuts are silently skipped.
    """
    result = result or {}
    events = result.get("events") or {}

    # Section gate (mirrors AGENT_BRIEF §"impact"): at least one of these must exist.
    has_any = (
        contract.safe(events.get("version_breakdown"))
        or contract.safe(events.get("by_event_name"))
        or contract.safe(events.get("top_errors"))
    )
    if not has_any:
        return None

    blocks = [
        _version_cohort(result, events),
        _outcome_donut(result, events),
        _top_events(result, events),
        _top_errors(result, events),
    ]
    blocks = [b for b in blocks if b is not None]
    return blocks or None
