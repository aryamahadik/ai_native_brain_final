"""territories/finance.py — finance ("$ impact") territory panel.

OWNER: finance agent. Gated on 'stripe' scoped AND a real charge/amount/$ field
present in ``result.events`` (``sample_failures`` rows or ``by_source`` entries).

Builds the money story off REAL fields of ``result.events`` only:
  1. FAILED-CHARGE $ BARS — sum of failed-charge AMOUNTS grouped by decline
     reason, drawn ONLY when stripe failure rows carry a real numeric money
     amount (``amount`` / ``amount_usd`` / ``amount_cents`` / ``value`` …). The
     ``[category,value]`` shape → bar via ``pick_viz``.
  2. DECLINE BREAKDOWN — the same grouping surfaced as a part-to-whole donut/bar
     of dollars declined per reason (interchangeable with the bars).
  3. MRR WATERFALL — emitted ONLY when subscription-MOVEMENT fields exist
     (new / expansion / contraction / churn / reactivation, or an explicit
     ``mrr`` delta). None of those on the fixture → no waterfall; if other $
     content rendered, an honest prose note says why it was omitted.

Grounded only (O1): every value traces to a numeric field of ``result.events``;
event COUNTS (e.g. ``by_source`` ``count`` for ``stripe/charges``) are NOT money
and never become a "$ impact" series — money must come from an explicit
amount-bearing field. The panel returns ``None`` when stripe isn't scoped or no
dollar fields exist (the expected result on the checkout fixture — a "$ impact"
panel built from charge *counts* would be fabricated). Deterministic — no LLM /
network / randomness. Shapes via contract helpers; chart type via ``pick_viz``.
"""

from .. import contract
from ..viz_select import pick_viz

# The integration this territory speaks for.
_STRIPE = "stripe"

# Field names that carry a REAL money amount on a charge/failure/source row.
# Ordered by preference; ``*_cents`` is divided to dollars (see ``_amount``).
_AMOUNT_FIELDS = (
    "amount_usd", "amount_dollars", "amount",
    "value_usd", "value", "net", "gross", "revenue", "total_amount",
    "amount_cents", "amount_in_cents", "value_cents",
)

# Sub-keys treated as subscription-MOVEMENT dollars for the MRR waterfall. A
# waterfall is only honest when at least one of these movement buckets exists.
_MRR_MOVE_FIELDS = (
    "new", "new_mrr", "expansion", "expansion_mrr", "contraction",
    "contraction_mrr", "churn", "churned", "churn_mrr", "reactivation",
    "reactivation_mrr", "downgrade", "upgrade",
)
_MRR_CONTAINER_KEYS = ("mrr_movements", "mrr_movement", "subscription_movements",
                       "mrr", "mrr_waterfall", "subscriptions")


def _num(v):
    """Coerce ``v`` to a number if it cleanly is one, else None. None/bool-safe."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    if isinstance(v, str):
        s = v.strip().replace(",", "")
        # Strip a single leading currency symbol so "$49.00" parses.
        if s[:1] in "$€£":
            s = s[1:].strip()
        if not s:
            return None
        try:
            return float(s) if ("." in s or "e" in s.lower()) else int(s)
        except Exception:
            return None
    return None


def _amount(row):
    """The money amount of a charge/failure row in DOLLARS, or None.

    Reads the first present field from ``_AMOUNT_FIELDS``; a ``*_cents`` field is
    converted to dollars. Only a clean positive number counts — a 0 / negative /
    missing / non-numeric amount yields None so it can't seed a fake bar.
    """
    if not isinstance(row, dict):
        return None
    for f in _AMOUNT_FIELDS:
        if f not in row:
            continue
        n = _num(row.get(f))
        if n is None or n <= 0:
            continue
        if f.endswith("cents"):
            n = n / 100.0
        return round(float(n), 2)
    return None


def _is_stripe_money_row(row):
    """True iff ``row`` is a stripe row that carries a real money amount."""
    if not isinstance(row, dict):
        return False
    if row.get("integration") != _STRIPE:
        return False
    return _amount(row) is not None


def _decline_reason(row):
    """The decline/failure reason label for a stripe charge row.

    Prefers the explicit ``error`` field (the decline message); falls back to a
    ``decline_reason``/``failure_reason``/``failure_code`` field. Cleaned; '' →
    a stable "Unspecified" bucket so amounts are never silently dropped.
    """
    for f in ("error", "decline_reason", "failure_reason", "failure_message",
              "failure_code", "outcome_reason"):
        lbl = contract._clean(row.get(f))
        if lbl:
            return lbl
    return "Unspecified"


def _failed_charge_rows(events):
    """All stripe failure rows that carry a real money amount.

    Source: ``events.sample_failures`` (the only per-row failure list in the
    contract). Each survivor contributes its dollar amount + decline reason. A
    row without a numeric amount is dropped (O1 — counts are not money).
    """
    out = []
    for r in contract.safe(events.get("sample_failures")):
        if not _is_stripe_money_row(r):
            continue
        amt = _amount(r)
        out.append({"reason": _decline_reason(r), "amount": amt})
    return out


def _by_source_stripe_money(events):
    """Stripe ``by_source`` rows that carry a money amount (NOT the event count).

    ``by_source`` rows are normally ``{key,count,pct}`` — ``count`` is an event
    count, never dollars. This only fires if a row additionally carries a real
    amount field (a richer future fixture); otherwise returns [] and the panel
    falls back to ``sample_failures`` (or to None).
    """
    out = []
    for r in contract.safe(events.get("by_source")):
        if not isinstance(r, dict):
            continue
        key = contract._clean(r.get("key"))
        if not key.startswith(_STRIPE + "/"):
            continue
        amt = _amount(r)
        if amt is None:
            continue
        out.append({"label": key, "amount": amt})
    return out


def _mrr_movements(events):
    """Subscription-MOVEMENT dollar buckets, or [] if none exist.

    Looks for an explicit movements container (``mrr_movements`` /
    ``subscription_movements`` / ``mrr`` …) holding signed dollar deltas keyed by
    movement type. Returns a list of {"label", "amount"} (sign preserved) ONLY
    when at least one real movement bucket is found — the honesty gate for the
    waterfall. The checkout fixture has none → [].
    """
    rows = []
    for ck in _MRR_CONTAINER_KEYS:
        cont = events.get(ck)
        if isinstance(cont, dict):
            for f in _MRR_MOVE_FIELDS:
                if f in cont:
                    n = _num(cont.get(f))
                    if n is not None and n != 0:
                        rows.append({"label": f.replace("_mrr", "").replace("_", " ").strip(),
                                     "amount": round(float(n), 2)})
        elif isinstance(cont, list):
            for item in cont:
                if not isinstance(item, dict):
                    continue
                lbl = contract._clean(item.get("type") or item.get("label")
                                      or item.get("movement") or item.get("name"))
                amt = _num(item.get("amount") if item.get("amount") is not None
                           else item.get("mrr") if item.get("mrr") is not None
                           else item.get("value"))
                if lbl and amt is not None and amt != 0:
                    rows.append({"label": lbl, "amount": round(float(amt), 2)})
    return rows


def _decline_breakdown_block(failed_rows):
    """A bar of failed-charge DOLLARS grouped by decline reason, or None.

    ``failed_rows`` = [{reason, amount}] already grounded to real money amounts.
    Aggregates dollars per reason (order-stable: highest dollars first, then
    label) and surfaces the per-reason charge count alongside the dollar total so
    the bar is auditable. Shape ``[category,value]`` → bar via ``pick_viz``.
    """
    if not failed_rows:
        return None

    agg = {}          # reason -> [dollars, count]
    order = []        # first-seen order for deterministic tie-breaks
    for r in failed_rows:
        reason = r["reason"]
        if reason not in agg:
            agg[reason] = [0.0, 0]
            order.append(reason)
        agg[reason][0] += r["amount"]
        agg[reason][1] += 1

    rows = [
        {"label": reason, "value": round(agg[reason][0], 2), "count": agg[reason][1]}
        for reason in order
    ]
    # Deterministic ranking: biggest dollar impact first, then label A→Z.
    rows.sort(key=lambda x: (-x["value"], x["label"]))

    total = round(sum(x["value"] for x in rows), 2)
    n_charges = sum(x["count"] for x in rows)

    primary, alts = pick_viz(
        "[category,value]", "composition", _STRIPE,
        n_series=1, cardinality=len(rows),
    )
    if primary is None:
        return None

    return contract.chart_block(
        "fin-failed-charges",
        type=primary,
        alternatives=alts,
        data_shape="[category,value]",
        title="Failed-charge $ by decline reason",
        reason=(
            f"${total:,.2f} across {n_charges} failed charge(s), grouped by the "
            "decline reason on each stripe charge."
        ),
        data={"rows": rows, "total": total, "unit": "USD"},
        encoding={"x": "value", "y": "label", "color": "label"},
        territory=_STRIPE,
        layer=2,
    )


def _decline_breakdown_from_money(money):
    """Failed-charge $ by decline reason from the FULL money rollup (events.money) — accurate
    totals over ALL failed charges (cents already converted to dollars upstream), not just the
    8 sampled failures. Preferred over _decline_breakdown_block when events.money is present."""
    failed = (money or {}).get("failed") or {}
    rows = [
        {"label": (r.get("reason") or "Unspecified"),
         "value": round(float(r.get("amount") or 0), 2), "count": int(r.get("count") or 0)}
        for r in contract.safe(failed.get("by_reason"))
        if isinstance(r, dict) and _num(r.get("amount"))
    ]
    if not rows:
        return None
    rows.sort(key=lambda x: (-x["value"], x["label"]))
    total = round(float(failed.get("total") or sum(x["value"] for x in rows)), 2)
    n_charges = int(failed.get("count") or sum(x["count"] for x in rows))
    cur = (money or {}).get("currency", "USD")

    primary, alts = pick_viz("[category,value]", "composition", _STRIPE,
                             n_series=1, cardinality=len(rows))
    if primary is None:
        return None
    return contract.chart_block(
        "fin-failed-charges",
        type=primary,
        alternatives=alts,
        data_shape="[category,value]",
        title="Failed-charge $ by decline reason",
        reason=(f"${total:,.2f} at risk across {n_charges} failed charge(s), grouped by the "
                "decline reason on each stripe charge."),
        data={"rows": rows, "total": total, "unit": cur, "n_charges": n_charges},
        encoding={"x": "value", "y": "label", "color": "label"},
        territory=_STRIPE,
        layer=2,
    )


def _source_money_block(source_rows):
    """A bar of stripe $ per source stream, or None (only if amounts exist)."""
    if not source_rows:
        return None
    rows = [{"label": r["label"], "value": r["amount"]} for r in source_rows]
    rows.sort(key=lambda x: (-x["value"], x["label"]))
    total = round(sum(x["value"] for x in rows), 2)

    primary, alts = pick_viz(
        "[category,value]", "composition", _STRIPE,
        n_series=1, cardinality=len(rows),
    )
    if primary is None:
        return None

    return contract.chart_block(
        "fin-source-money",
        type=primary,
        alternatives=alts,
        data_shape="[category,value]",
        title="Charge $ by stripe stream",
        reason=f"${total:,.2f} in charges grouped by stripe source stream.",
        data={"rows": rows, "total": total, "unit": "USD"},
        encoding={"x": "value", "y": "label", "color": "label"},
        territory=_STRIPE,
        layer=2,
    )


def _mrr_waterfall_block(moves):
    """An MRR waterfall of subscription movements, or None if none exist.

    ``moves`` = [{label, amount}] signed dollar deltas. Territory override
    (finance + composition → waterfall) supplies the chart type. Returns None
    when there are no movements (the fixture case) — never an empty waterfall.
    """
    if not moves:
        return None

    net = round(sum(m["amount"] for m in moves), 2)
    primary, alts = pick_viz(
        "[parent,child,value]", "composition", _STRIPE,
        n_series=1, cardinality=len(moves),
    )
    if primary is None:
        return None

    return contract.chart_block(
        "fin-mrr-waterfall",
        type=primary,
        alternatives=alts,
        data_shape="[parent,child,value]",
        title="MRR movement",
        reason=f"Subscription MRR movements; net ${net:,.2f}.",
        data={"steps": moves, "net": net, "unit": "USD"},
        encoding={"x": "label", "y": "amount", "color": "label"},
        territory=_STRIPE,
        layer=2,
    )


def build(result, ctx):
    """Return the finance ("$ impact") territory panel dict, or None.

    Gate (both required): ``stripe`` is in ``ctx.scoped_tools`` (or the plan's
    integrations) AND a real money amount is present on a stripe failure/source
    row in ``result.events``. Returns ``{title, blocks, territory}`` with the
    grounded $ blocks (failed-charge bars / decline breakdown / — when
    subscription movements exist — an MRR waterfall), or ``None`` when stripe
    isn't scoped or there are no dollar fields (the checkout-fixture case).
    """
    result = result or {}
    ctx = ctx or {}
    events = result.get("events") or {}

    # --- Gate part 1: stripe scoped. -------------------------------------
    scoped = set(ctx.get("scoped_tools") or set())
    if _STRIPE not in scoped:
        # Fall back to the plan's own integration list (the panel is correct even
        # if ctx was assembled without stripe in scoped_tools).
        plan = result.get("integration_plan") or {}
        plan_ints = {
            contract._clean(i.get("integration"))
            for i in contract.safe(plan.get("integrations"))
            if isinstance(i, dict)
        }
        plan_ints |= set(contract.safe(plan.get("telemetry_tools")))
        if _STRIPE not in plan_ints:
            return None

    # --- Gate part 2: real $ amount fields present. ----------------------
    # Money must come from an explicit amount field — event COUNTS (by_source
    # count / by_event_name count for stripe/charges) are NOT dollars (O1).
    money = events.get("money") or {}          # Phase 3: the full derived $ rollup
    failed_rows = _failed_charge_rows(events)
    source_rows = _by_source_stripe_money(events)
    moves = _mrr_movements(events)

    money_has_failed = bool((money.get("failed") or {}).get("by_reason"))
    if not failed_rows and not source_rows and not moves and not money_has_failed:
        # Stripe is scoped, but the events carry no charge/amount/$ field — the
        # expected outcome on the checkout fixture. Do NOT fabricate a "$ impact"
        # panel from charge counts.
        return None

    blocks = []

    # 1) Failed-charge $ bars / decline breakdown (primary money story). Prefer the FULL
    #    money rollup (all failed charges, dollars) over the 8-row sample fallback.
    db = _decline_breakdown_from_money(money) or _decline_breakdown_block(failed_rows)
    if db is not None:
        blocks.append(db)

    # 2) Per-stream charge $ (only when by_source carries real amounts).
    sb = _source_money_block(source_rows)
    if sb is not None:
        blocks.append(sb)

    # 3) MRR waterfall — only with real subscription movements.
    wf = _mrr_waterfall_block(moves)
    if wf is not None:
        blocks.append(wf)
    elif blocks:
        # Honest gap note: $ content rendered but no subscription movements found,
        # so no MRR waterfall is shown (rather than inventing one).
        blocks.append(contract.block(
            "fin-no-mrr", "prose",
            title="No MRR waterfall",
            reason="Honest gap note — no subscription-movement dollars in the data.",
            text=(
                "No MRR waterfall is shown: the analyzed stripe data contains no "
                "subscription movements (new / expansion / contraction / churn), "
                "only the failed-charge amounts above."
            ),
            layer=2,
        ))

    if not blocks:
        return None

    return {
        "title": "$ impact",
        "blocks": blocks,
        "territory": _STRIPE,
    }
