"""territories/voice.py — voice-of-customer territory panel.

OWNER: voice agent. Built, deterministic, grounded-only (O1/O8).

The "Customer voice" panel: how loudly — and from when — customers and internal
responders were reporting the problem across the SUPPORT / messaging tools. Gated on
``voice_tools ∩ scope`` (zendesk / intercom / slack / teams that actually contributed).

Grounding (O1) — every value traces to a real field of ``result``:
  • The voice SIGNALS are the subgraph signal nodes whose integration is a voice tool
    (``result.subgraph.nodes``), unioned with the voice rows of ``result.timeline``
    (deduped by node id). Nothing is counted that the investigation did not surface.
  • ``events.by_source`` is consulted too — its rows are real source counts — but on a
    checkout/telemetry investigation it carries NO voice source, so it only contributes
    when a voice tool genuinely emitted analytics events.
  • "First user report" = the earliest voice signal that carries a real timestamp
    (from ``result.timeline``). No timestamp → no first-report claim.

Emits (each only when its data exists):
  • a kpi_row — total voice signals, # contributing sources, first-report date.
  • a [category,value] chart — message/ticket volume BY SOURCE (per integration/stream).
  • a [time,value] chart — cumulative voice-signal volume over time (timed events only).

Deterministic: no LLM / network / randomness. All shapes via contract helpers; charts
via pick_viz(territory="voice"). Returns the list of blocks, or None when the gate is
open but there is genuinely nothing grounded to show.
"""

from datetime import datetime, date

from ..contract import block, chart_block, conf_from_result, fmt_dt, kpi, safe
from ..viz_select import pick_viz

# The support / messaging tools this panel speaks for (the brief's voice_tools set).
# The GATE intersects the plan's voice_tools with scope; this set is the safety net
# for classifying a signal's integration as "voice" when reading nodes/timeline.
_VOICE_TOOLS = ("zendesk", "intercom", "slack", "teams")


def _integration_of(source):
    """The integration half of an "integration/stream" string. '' when absent."""
    if not source or not isinstance(source, str):
        return ""
    return source.split("/", 1)[0].strip()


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
    """Return [Block] | Block | None. The Customer-voice territory panel.

    Grounded-only: every count/date traces to a field of `result`. Returns None when
    no voice tool is in scope, or when nothing voice-grounded survives (O1).
    """
    result = result or {}
    ctx = ctx or {}

    plan = result.get("integration_plan") or {}
    scoped = ctx.get("scoped_tools") or set()

    # ── GATE: voice_tools ∩ scope ────────────────────────────────────────────
    # Only the support/messaging tools the investigation actually planned for AND
    # that are in scope. No voice tool here → this territory does not exist (None).
    plan_voice = set(t for t in safe(plan.get("voice_tools")) if t)
    gated_tools = plan_voice & set(scoped)
    if not gated_tools:
        return None

    # ── collect the grounded voice SIGNALS ───────────────────────────────────
    # Source 1: subgraph signal nodes from a voice tool (richest — they carry the
    # integration/stream). Source 2: the voice rows of the timeline (they carry the
    # timestamp). Dedup by node id; a signal that appears in both is ONE signal.
    voice_signals = {}   # id -> {"id","integration","stream","source","time"}

    sub = result.get("subgraph") or {}
    for n in safe(sub.get("nodes")):
        if not isinstance(n, dict) or n.get("type") != "signal":
            continue
        integ = n.get("integration")
        if integ not in _VOICE_TOOLS:
            continue
        nid = n.get("id")
        if not nid:
            continue
        stream = n.get("stream")
        voice_signals[nid] = {
            "id": nid,
            "integration": integ,
            "stream": stream,
            "source": f"{integ}/{stream}" if stream else integ,
            "time": None,   # subgraph nodes carry no clock; filled from timeline below
        }

    for e in safe(result.get("timeline")):
        if not isinstance(e, dict):
            continue
        integ = _integration_of(e.get("source"))
        if integ not in _VOICE_TOOLS:
            continue
        eid = e.get("id")
        rec = voice_signals.get(eid) if eid else None
        if rec is None:
            rec = {
                "id": eid,
                "integration": integ,
                "stream": (e.get("source") or "").split("/", 1)[1]
                if isinstance(e.get("source"), str) and "/" in e.get("source") else None,
                "source": e.get("source") or integ,
                "time": None,
            }
            # Only index it if it has a usable identity (id) OR at least a source —
            # keep a stable synthetic key when id is missing so we don't lose a real
            # timed report.
            key = eid or f"tl::{e.get('source')}::{e.get('time')}"
            voice_signals[key] = rec
        # The timeline row carries the timestamp the node lacked.
        if _has_time(e.get("time")):
            rec["time"] = e.get("time")
        if e.get("ref"):
            rec["ref"] = e.get("ref")

    if not voice_signals:
        # Gate was open (a voice tool is scoped) but the assembled investigation
        # surfaced no voice signal — honest no-data (O1).
        return None

    signals = list(voice_signals.values())

    # ── by-source breakdown (grounded counts per voice source) ───────────────
    # Count distinct voice signals per "integration/stream". This is the real
    # ticket/message volume the investigation pulled from each support channel.
    from collections import Counter
    src_counter = Counter()
    for s in signals:
        src_counter[s["source"]] += 1

    # events.by_source rows are real source counts too — fold in any VOICE source
    # the analytics layer reported that we did not already see as a signal node,
    # so a voice tool that emitted analytics events still shows its volume. (None
    # on this fixture; purely additive when present.)
    events = result.get("events") or {}
    for row in safe(events.get("by_source")):
        if not isinstance(row, dict):
            continue
        key = row.get("key")
        if not key or _integration_of(key) not in _VOICE_TOOLS:
            continue
        if key in src_counter:
            continue  # already counted via signal nodes — don't double-count
        cnt = row.get("count")
        if isinstance(cnt, (int, float)) and not isinstance(cnt, bool) and cnt > 0:
            src_counter[key] = int(cnt)

    by_source = [
        {"source": src, "integration": _integration_of(src), "count": cnt}
        for src, cnt in sorted(src_counter.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    total_signals = sum(r["count"] for r in by_source)

    # ── first user report = earliest TIMED voice signal ──────────────────────
    timed = [s for s in signals if _has_time(s.get("time"))]
    timed.sort(key=lambda s: _sort_key(s.get("time")))
    first_report = timed[0] if timed else None

    # Citations: any real F#/E# ref carried by a voice signal (deterministic order).
    citations = []
    seen = set()
    for s in sorted(signals, key=lambda x: _sort_key(x.get("time"))):
        ref = s.get("ref")
        if ref and ref not in seen:
            seen.add(ref)
            citations.append(str(ref))

    conf = conf_from_result(result)
    provenance = sorted({r["integration"] for r in by_source if r["integration"]})
    blocks = []

    # ── 1) KPI row — grounded headline of the customer voice ─────────────────
    kpis = [kpi("Customer signals", total_signals, intent="bad")]
    if len(by_source) > 0:
        kpis.append(kpi("Channels reporting", len(by_source), intent="neutral"))
    if first_report is not None:
        kpis.append(kpi(
            "First report",
            fmt_dt(first_report.get("time")),
            unit=first_report.get("integration"),
            intent="warn",
        ))
    blocks.append(block(
        "voice-kpis", "kpi_row",
        title="Customer voice",
        reason="How many customer/responder signals the investigation pulled from the "
               "support channels, across how many tools, and when they first spoke up.",
        citations=citations,
        confidence=conf,
        layer=2,
        kpis=kpis,
    ))

    # ── 2) volume BY SOURCE — [category,value] breakdown ─────────────────────
    if by_source:
        cardinality = len(by_source)
        primary, alts = pick_viz(
            "[category,value]", "breakdown", "voice",
            n_series=1, cardinality=cardinality,
        )
        if not primary:
            # Renderable-only fallback (no treemap — the frontend has no renderer for it).
            primary, alts = "bar", ["column", "lollipop", "donut", "table"]
        blocks.append(chart_block(
            "voice-by-source",
            type=primary,
            data={
                "series": by_source,
                "x_label": "Support channel",
                "y_label": "Signals",
            },
            data_shape="[category,value]",
            title="Where customers spoke up",
            reason="Ticket and message volume per support channel — which tool carried "
                   "the most customer reports.",
            alternatives=alts,
            encoding={"x": "source", "y": "count", "color": "integration"},
            territory="voice",
            citations=citations,
            confidence=conf,
            layer=2,
        ))

    # ── 3) volume OVER TIME — [time,value] cumulative voice-signal curve ──────
    # Only the voice signals that carry a real timestamp can sit on a time axis.
    # Need ≥2 timed points for a meaningful curve, else the by-source view stands.
    if len(timed) >= 2:
        series = []
        for i, s in enumerate(timed, start=1):
            series.append({
                "time": s.get("time"),
                "value": i,                 # cumulative count of voice signals
                "source": s.get("source"),
                "integration": s.get("integration"),
                "ref": s.get("ref"),
            })
        primary, alts = pick_viz(
            "[time,value]", "trend", "voice",
            n_series=1, cardinality=len(series),
        )
        if not primary:
            primary, alts = "line", ["area", "step", "column", "annotated_line"]

        # Deploy markers (change-tool events) overlay the curve so the rise in
        # customer chatter is visible against the deploy. [] → no annotation.
        annotations = []
        for m in safe(ctx.get("deploy_markers")):
            if not isinstance(m, dict):
                continue
            at = m.get("at")
            if not _has_time(at):
                continue
            annotations.append({"at": at, "label": m.get("label")})

        blocks.append(chart_block(
            "voice-over-time",
            type=primary,
            data={
                "series": series,
                "y_label": "Customer signals (cumulative)",
            },
            data_shape="[time,value]",
            title="When customers reported it",
            reason="Cumulative customer/responder signals over time — how the voice of "
                   "the customer rose around the change.",
            alternatives=alts,
            encoding={
                "x": "time", "y": "value", "color": "integration",
                "annotations": annotations,
            },
            territory="voice",
            citations=citations,
            confidence=conf,
            layer=2,
        ))

    if not blocks:
        return None
    return blocks
