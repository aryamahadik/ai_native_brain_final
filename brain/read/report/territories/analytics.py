"""territories/analytics.py — analytics (user-impact) territory panel.

OWNER: analytics agent.

Gated on behavioral TELEMETRY tools (amplitude / mixpanel / posthog) ∩ the scoped
tools for THIS investigation. When none of those are in scope the panel does not
render (returns None) — there is no user-behavior data to speak for.

Two grounded blocks, both built ONLY from real fields of ``result.events``:

1. **Conversion funnel** — the ordered customer journey view→add→checkout→success,
   reconstructed by mapping each ``events.by_event_name`` key to a canonical stage and
   summing the real counts. Emitted as a ``[stage,count]`` funnel ONLY when an ordered
   step sequence is actually derivable (≥2 of the canonical stages present, in order).
   When the events don't form an ordered ladder, it degrades to a plain stage **bar**
   carrying the caption "ordered steps unavailable" (O1) — never a faked funnel.
2. **Version cohort** — the good-vs-bad release split from ``events.version_breakdown``
   (the version with the lowest failure rate vs the one with the highest), so the panel
   shows the behavioral cohort that regressed. Only rendered when two distinct versions
   with real counts exist.

Grounded only (O1): every number traces to ``result.events``; no value is invented and
any block whose data is missing simply doesn't render. Deterministic — no LLM, no
network, no randomness. All shapes built via ``contract`` helpers; chart types chosen
through ``pick_viz``.
"""

from .. import contract
from ..viz_select import pick_viz
from .... import config

# The behavioral-telemetry tools this panel speaks for. stripe is grouped under
# telemetry_tools upstream but it is a payments source (the finance panel's job),
# so the analytics gate keys on the three product-analytics tools only.
_TELEMETRY = ("amplitude", "mixpanel", "posthog")

# Canonical conversion stages in funnel order. Each stage carries the substrings we
# match (lowercased) against an ``events.by_event_name`` key. Order is the funnel order
# (top of funnel → conversion); a key is assigned to the FIRST stage it matches so more
# specific stages (checkout/success) are tested before the broad "view".
_STAGES = (
    ("view", "Product views", ("product_view", "page_view", "view", "viewed", "browse")),
    ("add", "Added to cart", ("add_to_cart", "add to cart", "addtocart", "cart")),
    ("checkout", "Reached checkout", ("checkout", "begin_checkout", "initiate")),
    ("success", "Completed purchase",
     ("purchase", "charge.succeeded", "charge_succeeded", "order_completed",
      "order completed", "payment_succeeded", "succeeded", "completed")),
)


def _num(v):
    """Coerce v to a real number, else None. Bools are not numbers. Never raises."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    return None


def _scoped_telemetry(ctx):
    """The telemetry tools (amplitude/mixpanel/posthog) actually in scope, ordered."""
    scoped = (ctx or {}).get("scoped_tools") or set()
    return [t for t in _TELEMETRY if t in scoped]


def _stage_for(name):
    """Return the canonical stage id for an event-name key, or None if it matches none.

    Tests stages in funnel order but, because the broad "view" cues sit first, walks the
    MOST-SPECIFIC stages first (success → checkout → add → view) so e.g. "product_view"
    lands on view while "checkout" never gets stolen by a generic cue.
    """
    key = str(name or "").strip().lower()
    if not key:
        return None
    for sid, _label, cues in reversed(_STAGES):
        for cue in cues:
            if cue in key:
                return sid
    return None


def _funnel_stages(events):
    """Aggregate by_event_name into the canonical ordered stages that have real data.

    Returns a list of {stage, label, count, sources:[event keys]} in funnel order,
    keeping only stages with count > 0. Every count is a sum of real by_event_name
    counts — nothing synthesized.
    """
    sums = {sid: 0 for sid, _l, _c in _STAGES}
    srcs = {sid: [] for sid, _l, _c in _STAGES}
    labels = {sid: lbl for sid, lbl, _c in _STAGES}
    for row in contract.safe(events.get("by_event_name")):
        if not isinstance(row, dict):
            continue
        sid = _stage_for(row.get("key"))
        if sid is None:
            continue
        cnt = _num(row.get("count"))
        if cnt is None or cnt <= 0:
            continue
        sums[sid] += cnt
        srcs[sid].append(str(row.get("key")))
    out = []
    for sid, _lbl, _c in _STAGES:
        if sums[sid] > 0:
            out.append({
                "stage": sid,
                "label": labels[sid],
                "count": sums[sid],
                "sources": srcs[sid],
            })
    return out


def _ordered_sequence(stages):
    """True iff the surviving stages form a derivable ORDERED funnel sequence.

    Requires ≥2 canonical stages present. The stages list already comes back in funnel
    order, so "ordered" here means we recovered at least a view/add/checkout/success
    ladder of ≥2 rungs — enough to draw a funnel rather than an unordered bar.
    """
    return len(stages) >= 2


def _is_monotonic(stages):
    """True iff stage counts are monotonically NON-INCREASING in funnel order — the physical
    invariant of a real conversion funnel (each step ≤ the one before it; you can't reach
    checkout more than you viewed). Raw event volumes that violate this (a later stage > an
    earlier one — the 166>52 bug) are NOT a sequential funnel and must not be drawn as one.
    """
    counts = [s["count"] for s in stages]
    return all(counts[i] >= counts[i + 1] for i in range(len(counts) - 1))


def _funnel_block(events, citations):
    """The conversion-funnel (or fallback stage-bar) chart block, or None.

    O1 fallback: if an ordered step sequence can't be derived from the event names, emit
    a [category,value] stage BAR with the caption "ordered steps unavailable" instead of
    pretending the stages are a funnel.
    """
    stages = _funnel_stages(events)
    if not stages:
        return None

    series = [[s["label"], s["count"]] for s in stages]

    # A funnel is only honest when the counts monotonically DECREASE down the stages. Under
    # the Phase-3 gate, non-monotonic raw volumes (a later stage exceeding an earlier one)
    # degrade to a magnitude bar instead of an impossible funnel (the 166>52 fix).
    monotonic = (not (config.TRAVERSAL_V2 and config.FUNNEL_MONOTONIC_GATE)
                 or _is_monotonic(stages))

    if _ordered_sequence(stages) and monotonic:
        primary, alts = pick_viz("[stage,count]", "flow", "analytics",
                                  cardinality=len(stages))
        if primary is None:
            return None
        return contract.chart_block(
            "analytics-funnel",
            type=primary,
            alternatives=alts,
            data_shape="[stage,count]",
            data={
                "stages": series,
                "steps": [s["stage"] for s in stages],
                "labels": [s["label"] for s in stages],
                "counts": [s["count"] for s in stages],
            },
            encoding={"x": "stage", "y": "count"},
            territory="analytics",
            title="Checkout conversion funnel",
            reason="Ordered customer journey (view → add → checkout → purchase) from "
                   "telemetry event counts, to see where users drop off.",
            citations=citations,
            layer=2,
        )

    # Fallback: magnitude stage bar. Caption explains WHY it isn't a funnel — either the
    # ordered ladder couldn't be recovered (O1) or the counts aren't monotonic (Phase-3).
    if not _ordered_sequence(stages):
        caption = "ordered steps unavailable"
        why = "the ordered step sequence couldn't be derived from the event names"
    else:
        caption = "event volumes — not a sequential funnel"
        why = ("the stage counts aren't monotonically decreasing (a later stage exceeds an "
               "earlier one), so these are raw event volumes, not a sequential conversion funnel")
    primary, alts = pick_viz("[category,value]", "ranking", "analytics",
                             cardinality=len(stages))
    if primary is None:
        primary = "bar"
        alts = []
    return contract.chart_block(
        "analytics-stages",
        type=primary,
        alternatives=alts,
        data_shape="[category,value]",
        data={
            "stages": series,
            "caption": caption,
        },
        encoding={"x": "stage", "y": "count"},
        territory="analytics",
        title="Checkout event volume by stage",
        reason=f"Event counts per checkout stage; {why}, so shown as a magnitude bar "
               "rather than a conversion funnel.",
        citations=citations,
        layer=2,
    )


def _cohort_block(events, citations):
    """The good-vs-bad version cohort chart block from version_breakdown, or None.

    Picks the version with the LOWEST failure rate (the healthy cohort) and the one with
    the HIGHEST (the regressed cohort), and plots failure vs success counts per version.
    Returns None unless two distinct versions with real counts exist.
    """
    rows = []
    for vb in contract.safe(events.get("version_breakdown")):
        if not isinstance(vb, dict):
            continue
        ver = vb.get("version")
        fpct = _num(vb.get("failure_pct"))
        total = _num(vb.get("total"))
        if not ver or fpct is None or total is None:
            continue
        rows.append({
            "version": str(ver),
            "failure_pct": fpct,
            "total": total,
            "failure": _num(vb.get("failure")),
            "success": _num(vb.get("success")),
            "neutral": _num(vb.get("neutral")),
        })
    if len(rows) < 2:
        return None

    # Deterministic ordering: failure_pct asc, then version label asc for stable ties.
    rows.sort(key=lambda r: (r["failure_pct"], r["version"]))
    good = rows[0]
    bad = rows[-1]
    if good["version"] == bad["version"]:
        return None

    # Build the [version,outcome,count] cohort series from real counts only.
    cells = []
    for r in (good, bad):
        for outcome in ("failure", "success", "neutral"):
            c = r.get(outcome)
            if c is not None:
                cells.append([r["version"], outcome, c])
    if not cells:
        return None

    primary, alts = pick_viz("[version,outcome,count]", "comparison", "analytics",
                             cardinality=2)
    if primary is None:
        return None

    return contract.chart_block(
        "analytics-cohort",
        type=primary,
        alternatives=alts,
        data_shape="[version,outcome,count]",
        data={
            "cells": cells,
            "good_version": good["version"],
            "bad_version": bad["version"],
            "good_failure_pct": good["failure_pct"],
            "bad_failure_pct": bad["failure_pct"],
        },
        encoding={"x": "version", "y": "count", "color": "outcome"},
        territory="analytics",
        title="Conversion by release cohort",
        reason=("Behavioral outcomes split by release: %s (%.1f%% fail) vs %s (%.1f%% "
                "fail) — the cohort that regressed."
                % (good["version"], good["failure_pct"],
                   bad["version"], bad["failure_pct"])),
        citations=citations,
        layer=2,
    )


def build(result, ctx):
    """Return the analytics territory panel section dict, or None.

    None when the panel is ungated (no telemetry tool in scope) or has no grounded
    blocks (no usable event data). Otherwise a Section titled "User impact" carrying the
    conversion funnel (or its O1 stage-bar fallback) plus the version cohort.
    """
    result = result or {}
    telemetry = _scoped_telemetry(ctx)
    if not telemetry:
        return None  # gate: no behavioral telemetry tool in scope.

    events = result.get("events") or {}
    if not events:
        return None

    # Cite the cohort evidence (E4: "v2.2.1v failed 95.7% of 188 version-tagged events")
    # only when that exact 95.7 figure is present in version_breakdown — keeps it grounded.
    citations = []
    vpcts = {
        round(_num(vb.get("failure_pct")), 1)
        for vb in contract.safe(events.get("version_breakdown"))
        if isinstance(vb, dict) and _num(vb.get("failure_pct")) is not None
    }
    for e in contract.safe(result.get("evidence_chain")):
        if not isinstance(e, dict):
            continue
        cite = e.get("cite")
        if not cite:
            continue
        claim = str(e.get("claim", ""))
        if any(("%.1f" % p) in claim for p in vpcts):
            citations.append(str(cite))
            break

    blocks = []
    funnel = _funnel_block(events, citations)
    if funnel is not None:
        blocks.append(funnel)
    cohort = _cohort_block(events, citations)
    if cohort is not None:
        blocks.append(cohort)

    if not blocks:
        return None

    return contract.section(
        "analytics", "territory",
        "User impact",
        blocks,
        reason=("Behavioral telemetry (%s) is in scope, so the user-impact panel shows "
                "the conversion funnel and the release cohort that regressed."
                % ", ".join(telemetry)),
        layer=2,
        territory="analytics",
        provenance=telemetry,
        confidence=contract.conf_from_result(result),
    )
