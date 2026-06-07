"""blocks/kpis.py — kpi_row block from result.events (+ failed-$ if stripe scoped).

OWNER: kpis agent. Builds ONE kpi_row block of grounded headline tiles straight off
`result.events`: total events, failed events (with the failure %), distinct actors, and
how many distinct actors hit a failure (+ success/neutral when present). When stripe is
in scope AND the sampled failures carry a real dollar figure, a "$ at risk" tile is added
— summed only from values that literally appear in the data, never invented.

Grounded only (O1): every tile value traces to a field of `result.events`. Deterministic,
no LLM / network / randomness. Shapes built via contract.kpi() / contract.block().
Returns None when `events.total_events` is falsy (the section gate has nothing to show).
"""

from .. import contract

# Fields a sampled failure might carry a money figure under (descending preference).
# Only used when 'stripe' is scoped; absent on this fixture → no $ tile (correctly).
_MONEY_FIELDS = ("amount_usd", "amount", "usd", "value", "revenue", "dollars")


def _num(v):
    """Coerce v to a number if it cleanly is one, else None. None-safe, never raises."""
    if isinstance(v, bool):  # bools are ints in Python; never treat True/False as money/count
        return None
    if isinstance(v, (int, float)):
        return v
    return None


def _failure_pct(events):
    """The grounded failure percentage for the delta on the failure tile, or None.

    Prefers events.by_outcome's literal 'failure' pct (already computed upstream). Falls
    back to failure_events/total_events ONLY when both are present numbers. Never guesses.
    """
    for row in contract.safe(events.get("by_outcome")):
        if isinstance(row, dict) and str(row.get("key", "")).lower() == "failure":
            pct = _num(row.get("pct"))
            if pct is not None:
                return pct
    total = _num(events.get("total_events"))
    fail = _num(events.get("failure_events"))
    if total and fail is not None:
        return round(fail / total * 100, 1)
    return None


def _stripe_scoped(ctx, result):
    """True if stripe is in scope — via ctx.scoped_tools OR the plan's integrations (mirrors
    finance.py, so the $ tile fires even when ctx was assembled without stripe in scope)."""
    if "stripe" in ((ctx or {}).get("scoped_tools") or set()):
        return True
    plan = (result or {}).get("integration_plan") or {}
    plan_ints = {contract._clean(i.get("integration"))
                 for i in contract.safe(plan.get("integrations")) if isinstance(i, dict)}
    plan_ints |= set(contract.safe(plan.get("telemetry_tools")))
    return "stripe" in plan_ints


def _dollars_at_risk(events, ctx, result=None):
    """Failed-charge dollars at risk — ONLY when stripe is scoped. Returns a number (>0) or
    None.

    Phase 3: prefers the full derived money rollup (events.money — all failed charges, cents
    already converted to dollars). Falls back to summing amount fields on the sampled failures.
    Never renders on invented data — None when no real dollar value exists.
    """
    if not _stripe_scoped(ctx, result):
        return None
    # Preferred: the grounded full rollup (accurate over ALL failed charges).
    money = events.get("money") or {}
    at_risk = _num((money.get("failed") or {}).get("total"))
    if at_risk is None:
        at_risk = _num(money.get("at_risk_total"))
    if at_risk and at_risk > 0:
        return round(at_risk, 2)
    # Fallback: sum amount-bearing sampled failures.
    total = 0.0
    found = False
    for s in contract.safe(events.get("sample_failures")):
        if not isinstance(s, dict):
            continue
        for f in _MONEY_FIELDS:
            amt = _num(s.get(f))
            if amt is not None:
                total += amt
                found = True
                break
    return round(total, 2) if found and total else None


def build(result, ctx):
    """Return a kpi_row Block | None (None when there are no events to count)."""
    result = result or {}
    events = result.get("events") or {}

    total = _num(events.get("total_events"))
    dollars = _dollars_at_risk(events, ctx, result)

    # Gate: nothing to show unless we have a real event count (or a real $ figure).
    if not total and not dollars:
        return None

    kpis = []
    if total:
        kpis.append(contract.kpi("Events analyzed", total, intent="neutral"))

    fail = _num(events.get("failure_events"))
    if fail is not None:
        fp = _failure_pct(events)
        kpis.append(contract.kpi(
            "Failed events", fail,
            delta=(f"{fp}%" if fp is not None else None), intent="bad",
        ))

    success = _num(events.get("success_events"))
    if success is not None:
        kpis.append(contract.kpi("Successful events", success, intent="good"))

    neutral = _num(events.get("neutral_events"))
    if neutral is not None:
        kpis.append(contract.kpi("Neutral events", neutral, intent="neutral"))

    actors = _num(events.get("distinct_actors"))
    if actors is not None:
        kpis.append(contract.kpi("Distinct actors", actors, intent="neutral"))

    fail_actors = _num(events.get("failure_actor_count"))
    if fail_actors is not None:
        kpis.append(contract.kpi("Actors hitting a failure", fail_actors, intent="bad"))

    if dollars is not None:
        kpis.append(contract.kpi("$ at risk", dollars, unit="$", intent="bad"))

    if not kpis:
        return None

    # Cite E2 ("164 distinct users experienced a failed checkout event") only when the
    # failure_actor_count we surfaced literally matches that evidence claim's number.
    citations = []
    if fail_actors is not None:
        for e in contract.safe(result.get("evidence_chain")):
            if not isinstance(e, dict):
                continue
            cite = e.get("cite")
            if cite and str(fail_actors) in str(e.get("claim", "")):
                citations.append(str(cite))
                break

    return contract.block(
        "kpis", "kpi_row",
        title="Impact at a glance",
        reason="Headline counts of the analyzed events — how many failed, who was hit.",
        citations=citations,
        layer=1,
        kpis=kpis,
    )
