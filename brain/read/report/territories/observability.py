"""territories/observability.py — observability territory panel.

OWNER: obs agent. Gated on error_tools (datadog/sentry) ∩ scope.

Builds the "Symptom / telemetry" panel off REAL fields of ``result.events``:
  1. an ANNOTATED LINE of failure volume over time — ONLY when ≥3 distinct
     timestamps are bucketable from ``events.sample_failures[].time`` (the O1
     honesty gate); ``ctx.deploy_markers`` ride along as annotation overlays.
  2. a top-errors horizontal bar from ``events.top_errors`` ([{message,count}]).
  3. a version-cohort failure_pct bar from ``events.version_breakdown``.
When the time-series can't be grounded (fewer than 3 bucketable timestamps) the
panel still emits top_errors + cohort PLUS a prose reason note explaining the
omission — never a fabricated series.

Grounded only (O1): every value traces to a field of ``result.events``; the panel
returns ``None`` when error tools aren't scoped or there's nothing to draw.
Deterministic — no LLM / network / randomness. Shapes built via contract helpers;
chart type chosen by ``pick_viz``.
"""

from .. import contract
from ..viz_select import pick_viz

# Error tools whose presence in scope gates this panel (per the brief).
_ERROR_TOOLS = ("datadog", "sentry")

# Minimum distinct day-buckets required before we draw a time-series (O1 honesty).
_MIN_BUCKETS = 3


def _num(v):
    """Coerce v to a number if it cleanly is one, else None. None/bool-safe."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    return None


def _cite_for_number(result, *numbers):
    """Return the FIRST evidence_chain cite whose claim literally contains EVERY one
    of `numbers` (stringified), else None.

    The same grounded citation rule the impact/kpis builders use: a chart is only
    annotated with a citation when the exact figure it shows appears verbatim in a
    verified claim — never a guessed reference. (e.g. top-error count 62 → E5;
    cohort "95.7% of 188" → E4.)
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


def _day_bucket(iso):
    """The YYYY-MM-DD day key of an ISO timestamp, or None if not bucketable.

    Pure string slice — we only need a stable day key, not a parsed datetime, so
    this never depends on tz handling and never raises. A value without a usable
    date prefix (None / empty / non-date) yields None and is skipped.
    """
    if not iso or not isinstance(iso, str):
        return None
    s = iso.strip()
    if len(s) < 10:
        return None
    day = s[:10]
    # Cheap shape check: "YYYY-MM-DD".
    if day[4] != "-" or day[7] != "-":
        return None
    if not (day[:4].isdigit() and day[5:7].isdigit() and day[8:10].isdigit()):
        return None
    return day


def _failure_buckets(events):
    """Group ``sample_failures`` into ordered (day, count) buckets.

    Returns a list of {"t": "YYYY-MM-DD", "value": int}, sorted by day. Only rows
    whose ``time`` is a real bucketable timestamp contribute; everything else is
    dropped (so the count of distinct buckets is an honest gate).
    """
    counts = {}
    for s in contract.safe(events.get("sample_failures")):
        if not isinstance(s, dict):
            continue
        day = _day_bucket(s.get("time"))
        if day is None:
            continue
        counts[day] = counts.get(day, 0) + 1
    return [{"t": d, "value": counts[d]} for d in sorted(counts)]


def _time_series_block(events, ctx):
    """An annotated-line chart of failure volume over time, or None if < 3 buckets.

    The series is built straight from ``sample_failures[].time`` day-buckets;
    ``ctx.deploy_markers`` (change-tool timeline events) become annotation overlays
    on the x-axis. Returns None when the data can't honestly support a trend.
    """
    buckets = _failure_buckets(events)
    if len(buckets) < _MIN_BUCKETS:
        return None

    # Deploy markers: only the ones that carry a real timestamp + label.
    annotations = []
    for m in contract.safe((ctx or {}).get("deploy_markers")):
        if not isinstance(m, dict):
            continue
        at = m.get("at")
        if not at:
            continue
        annotations.append({"at": at, "label": contract._clean(m.get("label")) or "deploy"})

    primary, alts = pick_viz(
        "[time,value]", "trend", "observability",
        n_series=1, cardinality=len(buckets),
    )
    if primary is None:
        return None

    return contract.chart_block(
        "obs-failure-trend",
        type=primary,
        alternatives=alts,
        data_shape="[time,value]",
        title="Failure volume over time",
        reason="Sampled checkout failures bucketed by day, with deploy markers overlaid.",
        data={"series": buckets},
        encoding={
            "x": "t",
            "y": "value",
            "color": None,
            "annotations": annotations,
        },
        territory="observability",
        layer=2,
    )


def _top_errors_block(events, result=None):
    """A horizontal-bar chart of the most frequent errors, or None.

    Reads ``events.top_errors`` = [{message, count}]; keeps only rows with a real
    positive count. Shape ``[entity,value]`` (ranking) → h-bar via pick_viz. Cites
    the evidence claim for the leading error count when that exact number appears
    verbatim in a verified claim (e.g. 62 → E5) — grounded, never guessed.
    """
    rows = []
    for e in contract.safe(events.get("top_errors")):
        if not isinstance(e, dict):
            continue
        msg = contract._clean(e.get("message"))
        cnt = _num(e.get("count"))
        if not msg or cnt is None or cnt <= 0:
            continue
        rows.append({"label": msg, "value": cnt})
    if not rows:
        return None

    primary, alts = pick_viz(
        "[entity,value]", "ranking", "observability",
        n_series=1, cardinality=len(rows),
    )
    if primary is None:
        return None

    # Grounded citation: the top error's count, only if it matches a claim verbatim.
    cite = _cite_for_number(result or {}, rows[0]["value"]) if rows else None

    return contract.chart_block(
        "obs-top-errors",
        type=primary,
        alternatives=alts,
        data_shape="[entity,value]",
        title="Top errors",
        reason="The error messages that occurred most often across the analyzed events.",
        data={"rows": rows},
        encoding={"x": "value", "y": "label", "color": None},
        territory="observability",
        citations=[cite] if cite else None,
        layer=2,
    )


def _cohort_block(events, result=None):
    """A bar of failure_pct per version cohort, or None.

    Reads ``events.version_breakdown``; keeps cohorts that carry a numeric
    ``failure_pct`` and a real (non-empty) version label. Surfaces the supporting
    totals so the percentage is auditable, not floating. Shape
    ``[version,outcome,count]`` (comparison) → grouped/bar via pick_viz. Cites the
    cohort evidence claim for the worst release when its failure_pct + version-total
    both appear verbatim in a claim (e.g. "95.7% of 188" → E4) — grounded only.
    """
    rows = []
    for v in contract.safe(events.get("version_breakdown")):
        if not isinstance(v, dict):
            continue
        ver = contract._clean(v.get("version"))
        pct = _num(v.get("failure_pct"))
        if not ver or pct is None:
            continue
        row = {
            "version": ver,
            "failure_pct": pct,
            "failures": _num(v.get("failure")),
            "total": _num(v.get("total")),
            "classified_total": _num(v.get("classified_total")),
        }
        rows.append(row)
    if not rows:
        return None

    primary, alts = pick_viz(
        "[version,outcome,count]", "comparison", "observability",
        n_series=1, cardinality=len(rows),
    )
    if primary is None:
        return None

    # Grounded citation: the worst cohort's failure_pct + version-tagged total, only
    # when both appear verbatim in a verified claim (the fixture's "95.7% of 188" → E4).
    cite = None
    worst = max(rows, key=lambda r: (r["failure_pct"] if r["failure_pct"] is not None else -1.0))
    if worst.get("failure_pct"):
        cite = _cite_for_number(result or {}, worst.get("failure_pct"), worst.get("total"))

    return contract.chart_block(
        "obs-version-cohort",
        type=primary,
        alternatives=alts,
        data_shape="[version,outcome,count]",
        title="Failure rate by release",
        reason="Failure percentage split by version cohort isolates the regressing release.",
        data={"rows": rows},
        encoding={"x": "version", "y": "failure_pct", "color": "version"},
        territory="observability",
        citations=[cite] if cite else None,
        layer=2,
    )


def build(result, ctx):
    """Return the observability territory panel dict, or None.

    Gate: at least one of error_tools (datadog/sentry) must be in
    ``ctx.scoped_tools``. Returns ``{title, blocks, territory}`` with whatever
    grounded blocks could be built (time-series + top_errors + cohort), or None
    when the panel isn't gated in or there's no grounded data at all.
    """
    result = result or {}
    ctx = ctx or {}
    scoped = ctx.get("scoped_tools") or set()

    # Gate: error_tools ∩ scope. Prefer the plan's declared error_tools, but the
    # canonical datadog/sentry set is the floor so the panel still gates correctly
    # if the plan omitted them.
    plan = result.get("integration_plan") or {}
    error_tools = set(contract.safe(plan.get("error_tools"))) | set(_ERROR_TOOLS)
    if not (error_tools & set(scoped)):
        return None

    events = result.get("events") or {}

    blocks = []

    # 1) Time-series (O1: only with ≥3 bucketable timestamps).
    ts = _time_series_block(events, ctx)
    if ts is not None:
        blocks.append(ts)

    # 2) Top errors h-bar.
    te = _top_errors_block(events, result)
    if te is not None:
        blocks.append(te)

    # 3) Version cohort failure_pct.
    co = _cohort_block(events, result)
    if co is not None:
        blocks.append(co)

    # O1 honesty note: if we could NOT draw a time-series, say why instead of faking
    # one. Only worth emitting when there's other grounded content to anchor it.
    if ts is None and blocks:
        n = len(_failure_buckets(events))
        blocks.append(contract.block(
            "obs-no-timeseries", "prose",
            title="No reliable time-series",
            reason="Honest gap note — the sampled failures lack enough timestamps to chart over time.",
            text=(
                f"A failure-volume trend was not drawn: only {n} day(s) of sampled "
                f"failures carry a timestamp, below the {_MIN_BUCKETS} needed to chart "
                "a reliable series. Top errors and the per-release failure rate below "
                "are shown instead."
            ),
            layer=2,
        ))

    if not blocks:
        return None

    return {
        "title": "Symptom / telemetry",
        "blocks": blocks,
        "territory": "observability",
    }
