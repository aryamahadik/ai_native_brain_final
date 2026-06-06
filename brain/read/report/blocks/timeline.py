"""blocks/timeline.py — timeline block (date-first) from result.timeline[].

OWNER: timeline agent. Built, deterministic, grounded-only (O1/O8).

Reads result.timeline[] (timed events {ref,time,source,label,id}), keeps only the
events that carry a parseable timestamp, sorts them oldest→newest, and formats each
date DATE-FIRST via contract.fmt_dt (per D2). The narrative is pivoted on three
GROUNDED anchors, each traceable to a real field of `result`:

  • FIRST SIGNAL — the earliest timed event.
  • CHANGE/DEPLOY — the first timed event whose integration ∈ change_tools
    (result.integration_plan.change_tools — the tools that ship code, e.g. github).
  • IMPACT — the first observed failure event. Timeline rows carry no outcome flag,
    so "failure" is grounded two ways, strongest first: (1) the row's id matches a
    known failure in events.sample_failures; else (2) the row comes from an error /
    monitoring tool (result.integration_plan.error_tools — datadog/sentry), whose
    first observation is the first surfaced impact.

ctx.deploy_markers (change-tool events, {at,label}) ride along as encoding
annotations on the companion chart so the deploy line overlays the curve.

Returns a [timeline_block, chart_block] list (the chart is the same [time,value]
series rendered as an annotated line). Gate: needs ≥2 timed events, else None — and
NEVER invents a row, a time, or a pivot it cannot point at.
"""

from datetime import datetime, date

from ..contract import block, chart_block, conf_from_result, fmt_dt, safe
from ..viz_select import pick_viz


# ── grounded helpers ─────────────────────────────────────────────────────────

def _integration_of(source):
    """The integration half of a "integration/stream" source string. '' if absent."""
    if not source or not isinstance(source, str):
        return ""
    return source.split("/", 1)[0].strip()


def _sort_key(iso):
    """A total order over ISO8601 strings that never raises.

    Parsed datetimes sort by real instant; anything unparseable falls back to its
    string form so the sort stays deterministic (and after any real timestamp).
    """
    if isinstance(iso, datetime):
        return (0, iso.isoformat())
    if isinstance(iso, date):
        return (0, datetime(iso.year, iso.month, iso.day).isoformat())
    s = str(iso).strip()
    norm = s.replace("Z", "+00:00").replace("T", " ").strip()
    for parser in (
        lambda v: datetime.fromisoformat(v),
        lambda v: datetime.strptime(v, "%Y-%m-%d %H:%M:%S"),
        lambda v: datetime.strptime(v, "%Y-%m-%d %H:%M"),
        lambda v: datetime.strptime(v, "%Y-%m-%d"),
    ):
        try:
            return (0, parser(norm).isoformat())
        except Exception:
            continue
    return (1, s)  # unparseable strings sort last, deterministically


def build(result, ctx):
    """Return [timeline_block, chart_block] | timeline_block | None.

    Grounded-only: every emitted value traces to a field of `result`. Returns None
    when there are fewer than 2 timed events (the section's gate).
    """
    result = result or {}
    ctx = ctx or {}

    raw_timeline = safe(result.get("timeline"))

    # Keep only events with a non-empty timestamp (entity/agent-found rows carry
    # time=None — they are real but NOT timed, so they cannot sit on a time axis).
    timed = []
    for e in raw_timeline:
        if not isinstance(e, dict):
            continue
        t = e.get("time")
        if t is None or (isinstance(t, str) and not t.strip()):
            continue
        timed.append(e)

    # Gate: need ≥2 timed events to draw a timeline (O1 — no data → None).
    if len(timed) < 2:
        return None

    # Oldest → newest (deterministic).
    timed_sorted = sorted(timed, key=lambda e: _sort_key(e.get("time")))

    # ── grounded pivots (each traces to a real field of result) ──────────────
    plan = result.get("integration_plan") or {}
    change_tools = set(safe(plan.get("change_tools")))
    error_tools = set(safe(plan.get("error_tools")))

    # Known failure event ids (strongest IMPACT grounding).
    events = result.get("events") or {}
    failure_ids = {
        s.get("id")
        for s in safe(events.get("sample_failures"))
        if isinstance(s, dict) and s.get("id")
    }

    # FIRST SIGNAL = earliest timed event.
    first_signal_id = timed_sorted[0].get("id")

    # CHANGE/DEPLOY = first timed event from a change tool (e.g. github).
    change_pivot_id = None
    if change_tools:
        for e in timed_sorted:
            if _integration_of(e.get("source")) in change_tools:
                change_pivot_id = e.get("id")
                break

    # IMPACT = first observed failure: a row whose id is a known failure, else the
    # first row from an error/monitoring tool. Both are grounded in result.
    impact_pivot_id = None
    if failure_ids:
        for e in timed_sorted:
            if e.get("id") in failure_ids:
                impact_pivot_id = e.get("id")
                break
    if impact_pivot_id is None and error_tools:
        for e in timed_sorted:
            if _integration_of(e.get("source")) in error_tools:
                impact_pivot_id = e.get("id")
                break

    # Map id → list of pivot roles. ONE event can play several roles at once — the
    # earliest signal is often ALSO the first deploy — so FIRST SIGNAL is never lost
    # to a same-id CHANGE/IMPACT (it would be, in an id→single-role dict).
    pivot_roles = {}   # id -> [roles] in canonical order
    for pid, role in (
        (first_signal_id, "first_signal"),
        (change_pivot_id, "change"),
        (impact_pivot_id, "impact"),
    ):
        if pid is None:                       # drop any pivot we could not ground
            continue
        pivot_roles.setdefault(pid, [])
        if role not in pivot_roles[pid]:
            pivot_roles[pid].append(role)

    # ── build the event rows (every value from the source event) ─────────────
    events_out = []
    citations = []
    seen_cites = set()
    for e in timed_sorted:
        eid = e.get("id")
        source = e.get("source")
        ref = e.get("ref")
        roles = pivot_roles.get(eid, [])
        events_out.append({
            "id": eid,
            "time": e.get("time"),
            "date_label": fmt_dt(e.get("time")),   # date-first (D2)
            "source": source,
            "label": e.get("label"),
            "ref": ref,
            "integration": _integration_of(source),
            "is_pivot": bool(roles),
            "pivot": roles[0] if roles else None,    # primary role (first_signal|change|impact)
            "pivot_roles": roles,                    # all roles this event plays
        })
        if ref and ref not in seen_cites:           # only real F#/E# refs become citations
            seen_cites.add(ref)
            citations.append(str(ref))

    span_first = events_out[0]["date_label"]
    span_last = events_out[-1]["date_label"]

    # ── deploy markers → annotations (from ctx; [] when none) ────────────────
    deploy_markers = []
    for m in safe(ctx.get("deploy_markers")):
        if not isinstance(m, dict):
            continue
        at = m.get("at")
        if at is None or (isinstance(at, str) and not at.strip()):
            continue
        deploy_markers.append({"at": at, "label": m.get("label")})

    # Pivot anchors restated as a compact, grounded summary — one row per ROLE in
    # canonical order, so FIRST SIGNAL / CHANGE / IMPACT each appear even when two
    # roles land on the same event.
    _by_id = {ev["id"]: ev for ev in events_out}
    pivots_summary = []
    for pid, role in (
        (first_signal_id, "first_signal"),
        (change_pivot_id, "change"),
        (impact_pivot_id, "impact"),
    ):
        if pid is None:
            continue
        ev = _by_id.get(pid, {})
        pivots_summary.append({
            "kind": role,
            "id": pid,
            "ref": ev.get("ref"),
            "source": ev.get("source"),
            "date_label": ev.get("date_label", ""),
        })

    conf = conf_from_result(result)

    timeline_block = block(
        "timeline_events",
        "timeline",
        title="Incident timeline",
        reason="The timed signals across tools, oldest to newest, "
               "pivoting on first signal, the deploy, and first impact.",
        citations=citations,
        confidence=conf,
        layer=1,
        events=events_out,
        pivots=pivots_summary,
        annotations=deploy_markers,
        data_shape="[time,value]",
        span={"from": span_first, "to": span_last,
              "count": len(events_out)},
    )

    # ── companion chart (same [time,value] series; annotated line) ───────────
    # cardinality = # of timed points; pick_viz may override, else grounded default.
    primary, alts = pick_viz(
        "[time,value]", "neutral", "context",
        n_series=1, cardinality=len(events_out),
    )
    if not primary:
        primary, alts = "annotated_line", ["line", "area", "step", "column"]

    # Series: a real event per point (time = the axis, value = +1 cumulative count of
    # observed events). Value is GROUNDED — it is the running count of real timeline
    # rows, never a fabricated metric.
    series = []
    for i, ev in enumerate(events_out, start=1):
        series.append({
            "time": ev["time"],
            "value": i,                # cumulative observed-event count
            "label": ev["label"],
            "source": ev["source"],
            "ref": ev["ref"],
            "is_pivot": ev["is_pivot"],
            "pivot": ev["pivot"],
            "pivot_roles": ev["pivot_roles"],
        })

    encoding = {
        "x": "time",
        "y": "value",
        "color": "source",
        "annotations": deploy_markers,   # deploy lines overlay the curve
    }

    chart = chart_block(
        "timeline_chart",
        type=primary,
        data={"series": series, "y_label": "Observed events (cumulative)"},
        data_shape="[time,value]",
        title="Event volume over time",
        reason="Cumulative count of the timed signals, with the deploy marked, "
               "so the rise in activity around the change is visible.",
        alternatives=alts,
        encoding=encoding,
        territory=None,
        citations=citations,
        confidence=conf,
        layer=2,
    )

    return [timeline_block, chart]
