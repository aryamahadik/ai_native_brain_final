"""territories/eng.py — engineering & change ("What changed") territory panel.

OWNER: eng agent (added in the R12 redesign pass). Gated on
``change_tools ∩ scope`` (jira / linear / github / gitlab that actually shipped a
change in this investigation).

The "What changed" panel is the engineering half of the incident spine (spec §7,
Engineering & Change): it shows the code/work-item activity on the change tools —
WHEN it happened (on the shared clock, with deploy markers) and WHAT KIND of change
it was (commit vs PR vs issue vs release). It is the grounded counterpart to the
observability "symptom" panel: symptom on one side, change on the other, both pinned
to the same deploy marker.

Grounding (O1) — every value traces to a real field of ``result``:
  • The CHANGE signals are the subgraph signal nodes whose integration is a change
    tool (``result.subgraph.nodes``), unioned with the change-tool rows of
    ``result.timeline`` (deduped by node id). Nothing is counted that the
    investigation did not surface.
  • "First change" / the time axis come ONLY from change signals that carry a real
    timestamp (from ``result.timeline``). No timestamp → that signal is not placed
    on the time axis (but still counts in the by-stream breakdown).
  • ``ctx.deploy_markers`` (the change-tool timeline events the composer already
    derived) ride along as annotation overlays on the time-series.

Emits (each only when its data exists):
  • a kpi_row — total change signals, # change tools, first-change date.
  • a [category,value] chart — change volume BY STREAM (commits / PRs / issues …).
  • a [time,value] chart — cumulative change volume over time, with deploy markers.

Deterministic: no LLM / network / randomness. All shapes via contract helpers; charts
via pick_viz(territory="eng"). Returns the list of blocks, or None when the gate is
open but there is genuinely nothing grounded to show (e.g. a change tool is scoped but
surfaced no signal — honest no-data).
"""

from datetime import datetime, date

from ..contract import block, chart_block, conf_from_result, fmt_dt, kpi, safe, _clean
from ..viz_select import pick_viz

# The change / work-item tools this panel speaks for (the brief's change_tools set).
# The GATE intersects the plan's change_tools with scope; this set is the safety net
# for classifying a signal's integration as "change" when reading nodes/timeline.
_CHANGE_TOOLS = ("jira", "linear", "github", "gitlab")


def _integration_of(source):
    """The integration half of an "integration/stream" string. '' when absent."""
    if not source or not isinstance(source, str):
        return ""
    return source.split("/", 1)[0].strip()


def _stream_of(source):
    """The stream half of an "integration/stream" string. None when absent."""
    if not source or not isinstance(source, str) or "/" not in source:
        return None
    stream = source.split("/", 1)[1].strip()
    return stream or None


def _sort_key(iso):
    """A total order over ISO8601 timestamps that never raises (parseable first)."""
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


def _has_time(t):
    """True when `t` is a non-empty timestamp value (not None / blank string)."""
    if t is None:
        return False
    if isinstance(t, str):
        return bool(t.strip())
    return True


def build(result, ctx):
    """Return [Block] | Block | None — the "What changed" engineering territory panel.

    Grounded-only: every count/date traces to a field of `result`. Returns None when
    no change tool is in scope, or when nothing change-grounded survives (O1).
    """
    result = result or {}
    ctx = ctx or {}

    plan = result.get("integration_plan") or {}
    scoped = ctx.get("scoped_tools") or set()

    # ── GATE: change_tools ∩ scope ───────────────────────────────────────────
    # Only the change/work-item tools the investigation actually planned for AND
    # that are in scope. No change tool here → this territory does not exist (None).
    plan_change = set(t for t in safe(plan.get("change_tools")) if t)
    gated_tools = plan_change & set(scoped)
    if not gated_tools:
        return None

    # ── collect the grounded CHANGE signals ──────────────────────────────────
    # Source 1: subgraph signal nodes from a change tool (they carry integration/
    # stream). Source 2: the change rows of the timeline (they carry the timestamp).
    # Dedup by node id; a signal in both is ONE signal.
    change_signals = {}   # id -> {"id","integration","stream","source","time","ref"}

    sub = result.get("subgraph") or {}
    for n in safe(sub.get("nodes")):
        if not isinstance(n, dict) or n.get("type") != "signal":
            continue
        integ = n.get("integration")
        # Honor the GATE — only signals from a tool that is both a change tool AND
        # in scope (so a github query doesn't pull a jira node that isn't scoped).
        if integ not in gated_tools:
            continue
        nid = n.get("id")
        if not nid:
            continue
        stream = n.get("stream")
        change_signals[nid] = {
            "id": nid,
            "integration": integ,
            "stream": stream,
            "source": f"{integ}/{stream}" if stream else integ,
            "time": None,   # subgraph nodes carry no clock; filled from timeline below
            "ref": None,
        }

    for e in safe(result.get("timeline")):
        if not isinstance(e, dict):
            continue
        integ = _integration_of(e.get("source"))
        if integ not in gated_tools:
            continue
        eid = e.get("id")
        rec = change_signals.get(eid) if eid else None
        if rec is None:
            rec = {
                "id": eid,
                "integration": integ,
                "stream": _stream_of(e.get("source")),
                "source": e.get("source") or integ,
                "time": None,
                "ref": None,
            }
            # Stable key even when id is missing, so a real timed change isn't lost.
            key = eid or f"tl::{e.get('source')}::{e.get('time')}"
            change_signals[key] = rec
        if _has_time(e.get("time")):
            rec["time"] = e.get("time")
        if e.get("ref"):
            rec["ref"] = e.get("ref")

    if not change_signals:
        # Gate open (a change tool is scoped) but no change signal surfaced — honest
        # no-data (O1). The coverage strip still shows the tool; this panel doesn't.
        return None

    signals = list(change_signals.values())

    # ── by-stream breakdown (grounded counts per change stream) ──────────────
    # Count distinct change signals per "integration/stream". This is the real
    # commit / PR / issue / release volume the investigation pulled.
    from collections import Counter
    src_counter = Counter()
    for s in signals:
        src_counter[s["source"]] += 1
    by_stream = [
        {"source": src, "integration": _integration_of(src),
         "stream": _stream_of(src) or src, "count": cnt}
        for src, cnt in sorted(src_counter.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    total_changes = sum(r["count"] for r in by_stream)

    # ── first change = earliest TIMED change signal ──────────────────────────
    timed = [s for s in signals if _has_time(s.get("time"))]
    timed.sort(key=lambda s: _sort_key(s.get("time")))
    first_change = timed[0] if timed else None

    # Citations: any real F#/E# ref carried by a change signal (deterministic order).
    citations = []
    seen = set()
    for s in sorted(signals, key=lambda x: _sort_key(x.get("time"))):
        ref = s.get("ref")
        if ref and ref not in seen:
            seen.add(ref)
            citations.append(str(ref))

    conf = conf_from_result(result)
    provenance = sorted({r["integration"] for r in by_stream if r["integration"]})
    blocks = []

    # ── 1) KPI row — grounded headline of the change activity ─────────────────
    kpis = [kpi("Change records", total_changes, intent="neutral")]
    n_tools = len({r["integration"] for r in by_stream if r["integration"]})
    if n_tools > 0:
        kpis.append(kpi("Change tools", n_tools, intent="neutral"))
    if first_change is not None:
        kpis.append(kpi(
            "First change",
            fmt_dt(first_change.get("time")),
            unit=first_change.get("integration"),
            intent="neutral",
        ))
    blocks.append(block(
        "eng-kpis", "kpi_row",
        title="What changed",
        reason="How many code/work-item changes the investigation pulled from the "
               "change tools in scope, across how many tools, and when the first landed.",
        citations=citations,
        confidence=conf,
        layer=2,
        kpis=kpis,
    ))

    # ── 2) volume BY STREAM — [category,value] breakdown ─────────────────────
    if by_stream:
        cardinality = len(by_stream)
        primary, alts = pick_viz(
            "[category,value]", "breakdown", "eng",
            n_series=1, cardinality=cardinality,
        )
        if not primary:
            primary, alts = "bar", ["column", "lollipop", "donut", "table"]
        blocks.append(chart_block(
            "eng-by-stream",
            type=primary,
            data={
                "series": by_stream,
                "x_label": "Change stream",
                "y_label": "Records",
            },
            data_shape="[category,value]",
            title="Changes by type",
            reason="Commit / PR / issue / release volume per change stream — what kind "
                   "of change activity dominated.",
            alternatives=alts,
            encoding={"x": "stream", "y": "count", "color": "integration"},
            territory="eng",
            citations=citations,
            confidence=conf,
            layer=2,
        ))

    # ── 3) volume OVER TIME — [time,value] cumulative change curve ────────────
    # Only change signals that carry a real timestamp can sit on a time axis. Need
    # ≥2 timed points for a meaningful curve, else the by-stream view stands.
    if len(timed) >= 2:
        series = []
        for i, s in enumerate(timed, start=1):
            series.append({
                "time": s.get("time"),
                "value": i,                 # cumulative count of change records
                "source": s.get("source"),
                "integration": s.get("integration"),
                "ref": s.get("ref"),
            })
        primary, alts = pick_viz(
            "[time,value]", "trend", "eng",
            n_series=1, cardinality=len(series),
        )
        if not primary:
            primary, alts = "line", ["area", "step", "column", "annotated_line"]

        # Deploy markers (change-tool events) overlay the curve so the deploy line
        # sits on the change activity. [] → no annotation.
        annotations = []
        for m in safe(ctx.get("deploy_markers")):
            if not isinstance(m, dict):
                continue
            at = m.get("at")
            if not _has_time(at):
                continue
            annotations.append({"at": at, "label": _clean(m.get("label")) or "deploy"})

        blocks.append(chart_block(
            "eng-over-time",
            type=primary,
            data={
                "series": series,
                "y_label": "Change records (cumulative)",
            },
            data_shape="[time,value]",
            title="When the changes landed",
            reason="Cumulative code/work-item changes over time, with the deploy marked — "
                   "the change side of the incident timeline.",
            alternatives=alts,
            encoding={
                "x": "time", "y": "value", "color": "integration",
                "annotations": annotations,
            },
            territory="eng",
            citations=citations,
            confidence=conf,
            layer=2,
        ))

    if not blocks:
        return None
    return blocks
